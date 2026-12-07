import { POCKET_VOICE_PREFIX, voiceEngineOf, type VoiceEngine } from '@avc/contracts';
import type { SpeechChunk, TTSProvider } from '@avc/providers';

/**
 * Sends each voice id to its engine: "pocket:alba" → Pocket TTS (as "alba"),
 * anything else → Kokoro. Engines that are not configured report an error.
 */
export class VoiceRouter implements TTSProvider {
  readonly name = 'router';

  constructor(readonly engines: Partial<Record<VoiceEngine, TTSProvider>>) {}

  engine(engine: VoiceEngine): TTSProvider | null {
    return this.engines[engine] ?? null;
  }

  isReady(): boolean {
    return Object.values(this.engines).some((e) => e?.isReady());
  }

  async *synthesize(text: string, voice: string, signal?: AbortSignal, speed?: number): AsyncIterable<SpeechChunk> {
    const kind = voiceEngineOf(voice);
    const engine = this.engines[kind];
    if (!engine) throw new Error(`The ${kind} voice engine is not available.`);
    const id = kind === 'pocket' ? voice.slice(POCKET_VOICE_PREFIX.length) : voice;
    yield* engine.synthesize(text, id, signal, speed);
  }
}
