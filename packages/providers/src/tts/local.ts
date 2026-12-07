import type { SpeechChunk, TTSProvider } from './types.ts';

/** What a local voice model must offer (real engines, or fakes in tests). */
export interface LocalVoiceEngine {
  generate(
    text: string,
    options: { voice: string; speed: number; signal?: AbortSignal },
  ): Promise<{ toWav(): ArrayBuffer; sampling_rate: number }>;
  /** Voices this engine can speak with, when it can list them. */
  listVoices?(): string[];
  dispose?(): Promise<void>;
}

export type LocalVoiceState = 'idle' | 'loading' | 'ready' | 'error';
export type LocalVoiceDtype = 'fp32' | 'fp16' | 'q8' | 'q4' | 'q4f16';

export interface LocalVoiceTuning {
  /** Model precision. What is fastest depends on the CPU, so it is measured with benchmark(). */
  dtype: LocalVoiceDtype;
  /** CPU threads for one synthesis. 0 = let ONNX Runtime decide. */
  threads: number;
}

export type LocalVoiceLoader = (
  tuning: LocalVoiceTuning,
  onProgress: (percent: number) => void,
) => Promise<LocalVoiceEngine>;

export interface BenchmarkResult extends LocalVoiceTuning {
  loadMs: number;
  /** Synthesis time divided by audio length, after a warm-up sentence. Below 1 = faster than real time. */
  realTimeFactor: number;
  firstSentenceMs: number;
  error?: string;
}

/**
 * A voice model that runs on this computer (Kokoro, Pocket TTS…). Handles
 * loading with download progress, one-at-a-time synthesis in request order,
 * cancellation, switching precision/threads at runtime, and benchmarking.
 */
export class LocalTTSProvider implements TTSProvider {
  private engine: Promise<LocalVoiceEngine> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private tuningValue: LocalVoiceTuning;
  state: LocalVoiceState = 'idle';
  progress: number | null = null;
  error: string | null = null;

  constructor(
    readonly name: string,
    private readonly loader: LocalVoiceLoader,
    tuning: LocalVoiceTuning,
    /** Voice used by benchmark() when none is given. */
    private readonly defaultVoice: string,
  ) {
    this.tuningValue = { ...tuning };
  }

  get tuning(): LocalVoiceTuning {
    return { ...this.tuningValue };
  }

  isReady(): boolean {
    return this.state === 'ready';
  }

  /** Starts loading (and if needed downloading) the model without waiting for it. */
  warmUp(): void {
    void this.load().catch(() => undefined);
  }

  /** Voices the loaded engine reports (loads the model first). */
  async listVoices(): Promise<string[]> {
    const engine = await this.load();
    return engine.listVoices?.() ?? [];
  }

  /** Switches precision or thread count; a loaded model reloads in the background. */
  async retune(tuning: Partial<LocalVoiceTuning>): Promise<void> {
    const next = { ...this.tuningValue, ...tuning };
    if (next.dtype === this.tuningValue.dtype && next.threads === this.tuningValue.threads) return;
    this.tuningValue = next;
    const old = this.engine;
    const wasLoaded = old !== null;
    this.engine = null;
    this.state = 'idle';
    this.progress = null;
    await this.serialize(async () => {
      const engine = await old?.catch(() => null);
      await engine?.dispose?.();
    });
    if (wasLoaded) this.warmUp();
  }

  async *synthesize(text: string, voice: string, signal?: AbortSignal, speed = 1): AsyncIterable<SpeechChunk> {
    const engine = await this.load();
    const audio = await this.serialize(async () => {
      if (signal?.aborted) return null;
      return engine.generate(text, { voice, speed, signal });
    });
    if (!audio || signal?.aborted) return;
    yield { audio: new Uint8Array(audio.toWav()), format: 'wav', sampleRate: audio.sampling_rate };
  }

  /**
   * Measures speed for several settings on this computer, one after another,
   * each with its own temporary copy of the model. Used to pick the fastest.
   */
  async benchmark(candidates: LocalVoiceTuning[], voice = this.defaultVoice): Promise<BenchmarkResult[]> {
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
          let engine: LocalVoiceEngine | null = null;
          try {
            engine = await this.loader(tuning, () => undefined);
            const loadMs = Date.now() - started;
            let t = Date.now();
            await engine.generate(sentences[0]!, { voice, speed: 1 }); // warm-up
            const firstSentenceMs = Date.now() - t;
            let synth = 0;
            let audioSec = 0;
            for (const text of sentences.slice(1)) {
              t = Date.now();
              const audio = await engine.generate(text, { voice, speed: 1 });
              synth += Date.now() - t;
              audioSec += wavSeconds(audio);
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

  private load(): Promise<LocalVoiceEngine> {
    if (!this.engine) {
      this.state = 'loading';
      this.error = null;
      const pending = this.loader(this.tuning, (percent) => {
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

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }
}

/** Mono 32-bit float WAV (the format RawAudio.toWav() produces too). */
export function floatWav(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 4);
  const view = new DataView(buffer);
  const text = (offset: number, s: string) => [...s].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 4, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 3, true); // IEEE float
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 32, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 4, true);
  new Float32Array(buffer, 44).set(samples);
  return buffer;
}

function wavSeconds(audio: { toWav(): ArrayBuffer; sampling_rate: number }): number {
  // Mono 32-bit float samples after a 44-byte header.
  return (audio.toWav().byteLength - 44) / 4 / audio.sampling_rate;
}

const round = (n: number) => Math.round(n * 100) / 100;
