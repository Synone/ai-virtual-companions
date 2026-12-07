import type { SpeechChunk, TTSProvider } from './types.ts';

/** The subset of kokoro-js that this provider uses (lets tests inject a fake). */
export interface KokoroEngine {
  generate(
    text: string,
    options: { voice: string; speed: number },
  ): Promise<{ toWav(): ArrayBuffer; sampling_rate: number }>;
  dispose?(): Promise<void>;
}

export type KokoroState = 'idle' | 'loading' | 'ready' | 'error';
export type KokoroDtype = 'fp32' | 'fp16' | 'q8' | 'q4' | 'q4f16';

export interface KokoroTuning {
  /** Model precision. fp32 (~310 MB) was 2.3x faster than q8 (~90 MB) on a Core Ultra 7 165U. */
  dtype: KokoroDtype;
  /** CPU threads for one synthesis. 0 = let ONNX Runtime decide. */
  threads: number;
}

export interface KokoroProviderOptions {
  /** Where the model files are cached after the first download. */
  cacheDir: string;
  tuning?: Partial<KokoroTuning>;
  /** Injected in tests; defaults to downloading/loading the real model. */
  loader?: (tuning: KokoroTuning, onProgress: (percent: number) => void) => Promise<KokoroEngine>;
}

export interface BenchmarkResult extends KokoroTuning {
  loadMs: number;
  /** Synthesis time divided by audio length, after a warm-up sentence. Below 1 = faster than real time. */
  realTimeFactor: number;
  firstSentenceMs: number;
  error?: string;
}

const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
export const DEFAULT_KOKORO_TUNING: KokoroTuning = { dtype: 'fp32', threads: 0 };

/**
 * Local text-to-speech with Kokoro-82M (Apache 2.0). Runs on the CPU through
 * ONNX Runtime; nothing leaves the computer. The model downloads once from
 * Hugging Face on first use and is cached in `cacheDir`.
 *
 * Requests are processed one at a time so several sentences don't fight over
 * the CPU; callers get them back in the order they asked.
 */
export class KokoroProvider implements TTSProvider {
  readonly name = 'kokoro';
  private engine: Promise<KokoroEngine> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private tuningValue: KokoroTuning;
  state: KokoroState = 'idle';
  progress: number | null = null;
  error: string | null = null;

  constructor(private readonly options: KokoroProviderOptions) {
    this.tuningValue = { ...DEFAULT_KOKORO_TUNING, ...options.tuning };
  }

  get tuning(): KokoroTuning {
    return { ...this.tuningValue };
  }

  isReady(): boolean {
    return this.state === 'ready';
  }

  /** Starts loading (and if needed downloading) the model without waiting for it. */
  warmUp(): void {
    void this.load().catch(() => undefined);
  }

  /** Switches precision or thread count; the model reloads in the background. */
  async retune(tuning: Partial<KokoroTuning>): Promise<void> {
    const next = { ...this.tuningValue, ...tuning };
    if (next.dtype === this.tuningValue.dtype && next.threads === this.tuningValue.threads) return;
    this.tuningValue = next;
    const old = this.engine;
    this.engine = null;
    this.state = 'idle';
    this.progress = null;
    await this.serialize(async () => {
      const engine = await old?.catch(() => null);
      await engine?.dispose?.();
    });
    this.warmUp();
  }

  async *synthesize(text: string, voice: string, signal?: AbortSignal, speed = 1): AsyncIterable<SpeechChunk> {
    const engine = await this.load();
    const audio = await this.serialize(async () => {
      if (signal?.aborted) return null;
      return engine.generate(text, { voice, speed });
    });
    if (!audio || signal?.aborted) return;
    yield { audio: new Uint8Array(audio.toWav()), format: 'wav', sampleRate: audio.sampling_rate };
  }

  /**
   * Measures speed for several settings on this computer, one after another,
   * each with its own temporary copy of the model. Used to pick the fastest.
   */
  async benchmark(candidates: KokoroTuning[], voice = 'bf_emma'): Promise<BenchmarkResult[]> {
    const sentences = [
      'Hello! Good timing, actually.',
      "I've just sat down with a flat white and a stack of papers I'm pretending to read, so you've rescued me.",
      'Tell me something good that happened this week.',
    ];
    const results: BenchmarkResult[] = [];
    for (const tuning of candidates) {
      results.push(
        await this.serialize(async () => {
          const started = Date.now();
          let engine: KokoroEngine | null = null;
          try {
            engine = await this.loader()(tuning, () => undefined);
            const loadMs = Date.now() - started;
            let first = Date.now();
            await engine.generate(sentences[0]!, { voice, speed: 1 }); // warm-up
            const firstSentenceMs = Date.now() - first;
            let synth = 0;
            let audioSec = 0;
            for (const text of sentences.slice(1)) {
              first = Date.now();
              const audio = await engine.generate(text, { voice, speed: 1 });
              synth += Date.now() - first;
              audioSec += audioSeconds(audio);
            }
            return { ...tuning, loadMs, firstSentenceMs, realTimeFactor: round(synth / 1000 / audioSec) };
          } catch (error) {
            return { ...tuning, loadMs: Date.now() - started, firstSentenceMs: 0, realTimeFactor: 0, error: String(error) };
          } finally {
            await engine?.dispose?.().catch(() => undefined);
          }
        }),
      );
    }
    return results;
  }

  private loader() {
    return this.options.loader ?? ((tuning: KokoroTuning, onProgress: (p: number) => void) => this.loadRealModel(tuning, onProgress));
  }

  private load(): Promise<KokoroEngine> {
    if (!this.engine) {
      this.state = 'loading';
      this.error = null;
      const tuning = this.tuning;
      const pending = this.loader()(tuning, (percent) => {
        this.progress = Math.round(percent);
      }).then(
        (engine) => {
          if (this.engine === pending) {
            this.state = 'ready';
            this.progress = 100;
          }
          return engine;
        },
        (error: unknown) => {
          if (this.engine === pending) {
            this.state = 'error';
            this.error = error instanceof Error ? error.message : String(error);
            this.engine = null; // allow a retry later
          }
          throw error;
        },
      );
      this.engine = pending;
    }
    return this.engine;
  }

  private async loadRealModel(tuning: KokoroTuning, onProgress: (percent: number) => void): Promise<KokoroEngine> {
    const transformers = await import('@huggingface/transformers');
    transformers.env.cacheDir = this.options.cacheDir;
    const { KokoroTTS } = await import('kokoro-js');

    // Track download progress across all model files.
    const files = new Map<string, { loaded: number; total: number }>();
    const progressCallback = (info: { status: string; file?: string; loaded?: number; total?: number }) => {
      if (info.status === 'progress' && info.file && info.total) {
        files.set(info.file, { loaded: info.loaded ?? 0, total: info.total });
        let loaded = 0;
        let total = 0;
        for (const f of files.values()) {
          loaded += f.loaded;
          total += f.total;
        }
        if (total > 0) onProgress((loaded / total) * 100);
      }
    };

    const [model, tokenizer] = await Promise.all([
      transformers.StyleTextToSpeech2Model.from_pretrained(MODEL_ID, {
        dtype: tuning.dtype,
        device: 'cpu',
        progress_callback: progressCallback as never,
        session_options: {
          graphOptimizationLevel: 'all',
          ...(tuning.threads > 0 ? { intraOpNumThreads: tuning.threads, interOpNumThreads: 1 } : {}),
        },
      }),
      transformers.AutoTokenizer.from_pretrained(MODEL_ID, { progress_callback: progressCallback as never }),
    ]);
    const tts = new KokoroTTS(model as never, tokenizer);
    return {
      generate: (text, { voice, speed }) => tts.generate(text, { voice: voice as never, speed }),
      dispose: async () => {
        await (model as { dispose?: () => Promise<unknown> }).dispose?.();
      },
    };
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }
}

function audioSeconds(audio: { toWav(): ArrayBuffer; sampling_rate: number }): number {
  // RawAudio.toWav() writes mono 32-bit float samples after a 44-byte header.
  return (audio.toWav().byteLength - 44) / 4 / audio.sampling_rate;
}

const round = (n: number) => Math.round(n * 100) / 100;
