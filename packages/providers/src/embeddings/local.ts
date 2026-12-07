import type { EmbeddingProvider } from '../tts/types.ts';

export type EmbeddingState = 'idle' | 'loading' | 'ready' | 'error';

/** The embedding model has to know whether it is embedding a search query or a stored passage. */
export interface SearchEmbeddingProvider extends EmbeddingProvider {
  /** Identifies the vectors this provider makes, so stored vectors from another model are recomputed. */
  readonly model: string;
  /** False while the model is still downloading or loading. */
  isReady(): boolean;
  embedQuery(text: string): Promise<Float32Array>;
}

export interface LocalEmbeddingOptions {
  cacheDir: string;
  /** Injected in tests. */
  loader?: () => Promise<(texts: string[]) => Promise<Float32Array[]>>;
}

/** BGE small (English, 384 dimensions, MIT). The INT8 file is about 34 MB. */
const MODEL_ID = 'Xenova/bge-small-en-v1.5';
/** BGE's recommended prefix for queries (stored passages get none). */
const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';

/**
 * Sentence embeddings on the CPU through Transformers.js / ONNX Runtime,
 * downloaded once into `cacheDir`. Used for memory search; nothing leaves the computer.
 */
export class LocalEmbeddingProvider implements SearchEmbeddingProvider {
  readonly name = 'local';
  readonly model = `${MODEL_ID}:q8`;
  readonly dimensions = 384;
  state: EmbeddingState = 'idle';
  progress: number | null = null;
  error: string | null = null;
  private pipeline: Promise<(texts: string[]) => Promise<Float32Array[]>> | null = null;

  constructor(private readonly options: LocalEmbeddingOptions) {}

  isReady(): boolean {
    return this.state === 'ready';
  }

  warmUp(): void {
    void this.load().catch(() => undefined);
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const run = await this.load();
    return run(texts);
  }

  async embedQuery(text: string): Promise<Float32Array> {
    const [vector] = await this.embed([QUERY_PREFIX + text]);
    return vector!;
  }

  private load() {
    if (!this.pipeline) {
      this.state = 'loading';
      this.error = null;
      const pending = (this.options.loader ?? (() => this.loadModel()))().then(
        (run) => {
          if (this.pipeline === pending) {
            this.state = 'ready';
            this.progress = 100;
          }
          return run;
        },
        (error: unknown) => {
          if (this.pipeline === pending) {
            this.state = 'error';
            this.error = error instanceof Error ? error.message : String(error);
            this.pipeline = null;
          }
          throw error;
        },
      );
      this.pipeline = pending;
    }
    return this.pipeline;
  }

  private async loadModel() {
    const transformers = await import('@huggingface/transformers');
    transformers.env.cacheDir = this.options.cacheDir;
    const files = new Map<string, { loaded: number; total: number }>();
    const extractor = await transformers.pipeline('feature-extraction', MODEL_ID, {
      dtype: 'q8',
      device: 'cpu',
      progress_callback: ((info: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (info.status === 'progress' && info.file && info.total) {
          files.set(info.file, { loaded: info.loaded ?? 0, total: info.total });
          let loaded = 0;
          let total = 0;
          for (const f of files.values()) {
            loaded += f.loaded;
            total += f.total;
          }
          if (total > 0) this.progress = Math.round((loaded / total) * 100);
        }
      }) as never,
    });
    return async (texts: string[]) => {
      const output = await extractor(texts, { pooling: 'cls', normalize: true });
      const [rows, dims] = output.dims as [number, number];
      const data = output.data as Float32Array;
      return Array.from({ length: rows }, (_, i) => data.slice(i * dims, (i + 1) * dims));
    };
  }
}

/**
 * Offline stand-in for tests and TTS-free setups: hashed bag of words, so texts
 * sharing words get similar vectors. Deterministic and instant.
 */
export class FakeEmbeddingProvider implements SearchEmbeddingProvider {
  readonly name = 'fake';
  readonly model = 'fake-hash-64';
  readonly dimensions = 64;

  isReady(): boolean {
    return true;
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    return texts.map((t) => hashVector(t, this.dimensions));
  }

  async embedQuery(text: string): Promise<Float32Array> {
    return hashVector(text, this.dimensions);
  }
}

function hashVector(text: string, dims: number): Float32Array {
  const v = new Float32Array(dims);
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (word.length < 3) continue;
    let h = 2166136261;
    for (const ch of word.replace(/s$/, '')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    v[Math.abs(h) % dims]! += 1;
  }
  const norm = Math.hypot(...v) || 1;
  for (let i = 0; i < dims; i++) v[i]! /= norm;
  return v;
}

/** Cosine similarity of two normalized vectors. */
export function cosine(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i]! * b[i]!;
  return dot;
}
