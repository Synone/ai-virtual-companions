import type { SpeechChunk, TTSProvider } from './types.ts';

/** The subset of kokoro-js that this provider uses (lets tests inject a fake). */
export interface KokoroEngine {
  generate(
    text: string,
    options: { voice: string; speed: number },
  ): Promise<{ toWav(): ArrayBuffer; sampling_rate: number }>;
}

export type KokoroState = 'idle' | 'loading' | 'ready' | 'error';

export interface KokoroProviderOptions {
  /** Where the model files are cached after the first download. */
  cacheDir: string;
  /** Model precision. q8 (~90 MB) is the best size/quality trade-off on a CPU. */
  dtype?: 'fp32' | 'fp16' | 'q8' | 'q4' | 'q4f16';
  /** Injected in tests; defaults to downloading/loading the real model. */
  loader?: (onProgress: (percent: number) => void) => Promise<KokoroEngine>;
}

const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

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
  state: KokoroState = 'idle';
  progress: number | null = null;
  error: string | null = null;

  constructor(private readonly options: KokoroProviderOptions) {}

  isReady(): boolean {
    return this.state === 'ready';
  }

  /** Starts loading (and if needed downloading) the model without waiting for it. */
  warmUp(): void {
    void this.load().catch(() => undefined);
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

  private load(): Promise<KokoroEngine> {
    if (!this.engine) {
      this.state = 'loading';
      this.error = null;
      const loader = this.options.loader ?? ((onProgress) => this.loadRealModel(onProgress));
      this.engine = loader((percent) => {
        this.progress = Math.round(percent);
      }).then(
        (engine) => {
          this.state = 'ready';
          this.progress = 100;
          return engine;
        },
        (error: unknown) => {
          this.state = 'error';
          this.error = error instanceof Error ? error.message : String(error);
          this.engine = null; // allow a retry later
          throw error;
        },
      );
    }
    return this.engine;
  }

  private async loadRealModel(onProgress: (percent: number) => void): Promise<KokoroEngine> {
    const { env } = await import('@huggingface/transformers');
    env.cacheDir = this.options.cacheDir;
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

    const tts = await KokoroTTS.from_pretrained(MODEL_ID, {
      dtype: this.options.dtype ?? 'q8',
      device: 'cpu',
      progress_callback: progressCallback as never,
    });
    return {
      generate: (text, { voice, speed }) => tts.generate(text, { voice: voice as never, speed }),
    };
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }
}
