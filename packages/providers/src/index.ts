export * from './llm/types.ts';
export { ClaudeProvider } from './llm/claude.ts';
export type { ClaudeProviderOptions } from './llm/claude.ts';
export { FakeProvider } from './llm/fake.ts';
export type { FakeProviderOptions } from './llm/fake.ts';
export * from './pricing.ts';
export * from './tts/types.ts';
export { LocalTTSProvider, floatWav } from './tts/local.ts';
export type {
  BenchmarkResult,
  LocalVoiceDtype,
  LocalVoiceEngine,
  LocalVoiceLoader,
  LocalVoiceState,
  LocalVoiceTuning,
} from './tts/local.ts';
export { KokoroProvider, DEFAULT_KOKORO_TUNING } from './tts/kokoro.ts';
export type { KokoroProviderOptions } from './tts/kokoro.ts';
export { PocketProvider, DEFAULT_POCKET_TUNING, readPocketVoiceNames } from './tts/pocket/index.ts';
export type { PocketProviderOptions } from './tts/pocket/index.ts';
export { FakeTTSProvider } from './tts/fake.ts';

/** Kept for older imports: these were the Kokoro-specific names. */
export type { LocalVoiceTuning as KokoroTuning, LocalVoiceDtype as KokoroDtype } from './tts/local.ts';
export { LocalEmbeddingProvider, FakeEmbeddingProvider, cosine } from './embeddings/local.ts';
export type { EmbeddingState, LocalEmbeddingOptions, SearchEmbeddingProvider } from './embeddings/local.ts';
