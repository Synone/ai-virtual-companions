import { LocalTTSProvider, type LocalVoiceLoader, type LocalVoiceTuning } from './local.ts';

export interface KokoroProviderOptions {
  /** Where the model files are cached after the first download. */
  cacheDir: string;
  tuning?: Partial<LocalVoiceTuning>;
  /** Injected in tests; defaults to downloading/loading the real model. */
  loader?: LocalVoiceLoader;
}

const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';
/** fp32 (~310 MB) was 2.3x faster than q8 (~90 MB) on a Core Ultra 7 165U. */
export const DEFAULT_KOKORO_TUNING: LocalVoiceTuning = { dtype: 'fp32', threads: 0 };

/**
 * Kokoro-82M (Apache 2.0) through kokoro-js and ONNX Runtime on the CPU.
 * The model downloads once from Hugging Face into `cacheDir`.
 */
export class KokoroProvider extends LocalTTSProvider {
  constructor(options: KokoroProviderOptions) {
    super(
      'kokoro',
      options.loader ?? ((tuning, onProgress) => loadKokoro(options.cacheDir, tuning, onProgress)),
      { ...DEFAULT_KOKORO_TUNING, ...options.tuning },
      'bf_emma',
    );
  }
}

async function loadKokoro(cacheDir: string, tuning: LocalVoiceTuning, onProgress: (percent: number) => void) {
  const transformers = await import('@huggingface/transformers');
  transformers.env.cacheDir = cacheDir;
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
    generate: (text: string, { voice, speed }: { voice: string; speed: number }) =>
      tts.generate(text, { voice: voice as never, speed }),
    listVoices: () => Object.keys(tts.voices),
    dispose: async () => {
      await (model as { dispose?: () => Promise<unknown> }).dispose?.();
    },
  };
}
