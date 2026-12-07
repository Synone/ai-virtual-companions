import { LocalTTSProvider, type LocalVoiceLoader, type LocalVoiceTuning } from '../local.ts';
import { loadPocketEngine, readPocketVoiceNames, type PocketEngineOptions } from './engine.ts';

export { readPocketVoiceNames };

export interface PocketProviderOptions extends Omit<PocketEngineOptions, 'fetchImpl'> {
  tuning?: Partial<LocalVoiceTuning>;
  /** Injected in tests; defaults to downloading/loading the real model. */
  loader?: LocalVoiceLoader;
}

/** Pocket TTS is designed to run on two CPU cores; INT8 models (~120 MB). */
export const DEFAULT_POCKET_TUNING: LocalVoiceTuning = { dtype: 'q8', threads: 2 };

/**
 * Kyutai Pocket TTS (100M parameters, CPU, natural intonation). Voices are
 * named by Kyutai's built-in voice ids, e.g. "alba" or "anna".
 */
export class PocketProvider extends LocalTTSProvider {
  constructor(private readonly options: PocketProviderOptions) {
    super(
      'pocket',
      options.loader ?? ((tuning, onProgress) => loadPocketEngine(options, tuning, onProgress)),
      { ...DEFAULT_POCKET_TUNING, ...options.tuning },
      'alba',
    );
  }

  /** Built-in voice names, without loading the model (null before the first download). */
  voiceNames(): string[] | null {
    return readPocketVoiceNames(this.options.cacheDir, this.options.language);
  }
}
