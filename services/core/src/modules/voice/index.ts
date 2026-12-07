/**
 * Real-Time Voice module.
 *  - Phase 2: the character speaks (local Kokoro TTS via the TTSProvider interface).
 *  - Phase 4: the user speaks (local speech recognition via STTProvider), with
 *    voice activity detection, turn-taking and interruption.
 * The conversation engine already supports interruption through AbortSignal,
 * which is what the voice session will use when the user talks over the character.
 */
import type { VoiceStatus } from '@avc/contracts';
import type { KokoroProvider, TTSProvider } from '@avc/providers';

export type { STTProvider, TTSProvider, SpeechChunk, TranscriptEvent } from '@avc/providers';

export type VoiceSessionState = 'idle' | 'listening' | 'thinking' | 'speaking';

/**
 * Makes written text sound right when spoken: drops stage directions
 * (*smiles*), markdown symbols, emoji and URLs, and tidies whitespace.
 */
export function cleanForSpeech(text: string): string {
  return text
    .replace(/\*\*([^*\n]+)\*\*/g, '$1') // **bold** keeps its words
    .replace(/__([^_\n]+)__/g, '$1')
    .replace(/\*[^*\n]{1,80}\*/g, ' ') // *actions* are dropped
    .replace(/https?:\/\/\S+/g, ' a link ')
    .replace(/[#*_`>~|]/g, ' ')
    .replace(/\p{Extended_Pictographic}️?/gu, ' ')
    .replace(/\s+([,.!?;:])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Reports the TTS engine's state in a shape the UI can show. */
export function voiceStatus(tts: TTSProvider | null): VoiceStatus {
  if (!tts) return { enabled: false, state: 'disabled', progress: null, error: null };
  const kokoro = tts as Partial<KokoroProvider>;
  return {
    enabled: true,
    state: kokoro.state ?? (tts.isReady() ? 'ready' : 'idle'),
    progress: kokoro.progress ?? null,
    error: kokoro.error ?? null,
  };
}
