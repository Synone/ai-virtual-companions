/**
 * Speech contracts. Implementations arrive in later phases:
 *  - TTSProvider: Kokoro-82M running locally (Phase 2).
 *  - STTProvider: Moonshine or Whisper/OpenVINO in a local Python service (Phase 4).
 * They are defined now so the rest of the system is built against stable interfaces.
 */

export interface WordTiming {
  word: string;
  startMs: number;
  endMs: number;
}

export interface SpeechChunk {
  /** 16-bit PCM or encoded audio, depending on `format`. */
  audio: Uint8Array;
  format: 'pcm16' | 'wav' | 'mp3';
  sampleRate: number;
  /** Word timings for lip sync, when the engine provides them. */
  words?: WordTiming[];
}

export interface TTSProvider {
  readonly name: string;
  isReady(): boolean;
  /** Synthesise one sentence (or short passage) in the given voice. Speed 1 = normal. */
  synthesize(text: string, voice: string, signal?: AbortSignal, speed?: number): AsyncIterable<SpeechChunk>;
}

export type TranscriptEvent =
  | { type: 'partial'; text: string }
  | { type: 'final'; text: string; raw: string }
  | { type: 'speech_start' }
  | { type: 'speech_end' };

export interface STTProvider {
  readonly name: string;
  isReady(): boolean;
  /** Feed 16 kHz mono PCM frames; receive partial and final transcripts. */
  transcribe(frames: AsyncIterable<Int16Array>, signal?: AbortSignal): AsyncIterable<TranscriptEvent>;
}

export interface EmbeddingProvider {
  readonly name: string;
  readonly dimensions: number;
  embed(texts: string[]): Promise<Float32Array[]>;
}
