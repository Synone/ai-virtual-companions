/**
 * Real-Time Voice module.
 *  - Phase 2: the character speaks (local Kokoro TTS via the TTSProvider interface).
 *  - Phase 4: the user speaks (local speech recognition via STTProvider), with
 *    voice activity detection, turn-taking and interruption.
 * The conversation engine already supports interruption through AbortSignal,
 * which is what the voice session will use when the user talks over the character.
 */
export type { STTProvider, TTSProvider, SpeechChunk, TranscriptEvent } from '@avc/providers';

export type VoiceSessionState = 'idle' | 'listening' | 'thinking' | 'speaking';
