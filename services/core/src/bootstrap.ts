import { existsSync } from 'node:fs';
import { ClaudeProvider, FakeProvider, FakeTTSProvider, KokoroProvider, LocalEmbeddingProvider, PocketProvider, type LLMProvider, type SearchEmbeddingProvider, type TTSProvider } from '@avc/providers';
import type { CoreConfig } from './config.ts';
import { openDatabase, type Db } from './db/connection.ts';
import { migrate } from './db/migrations.ts';
import { createSqliteRepositories } from './repositories/sqlite/index.ts';
import type { Repositories } from './repositories/types.ts';
import { createBackup, listBackups, recoverIfCorrupt } from './modules/data/backup.ts';
import { seedDefaultCharacters, upgradeSeededCharacters } from './modules/characters/index.ts';
import { VoiceRouter } from './modules/voice/router.ts';

export interface Runtime {
  db: Db;
  repos: Repositories;
  llm: LLMProvider;
  /** Local text-to-speech, or null when turned off. */
  tts: TTSProvider | null;
  /** Local embeddings for memory search, or null for keyword search only. */
  embeddings: SearchEmbeddingProvider | null;
  /** Human-readable startup notes, printed to the console. */
  notes: string[];
}

/** Opens (and if needed repairs, migrates and seeds) the local database. */
export function bootstrap(config: CoreConfig): Runtime {
  const notes: string[] = [];
  const recovery = recoverIfCorrupt(config.dbFile, config.backupDir);
  if (recovery) notes.push(recovery);

  const existed = existsSync(config.dbFile);
  const db = openDatabase(config.dbFile);
  const result = migrate(db, (fromVersion) => {
    if (existed && fromVersion > 0) createBackup(db, config.backupDir, `before-v${fromVersion + 1}`);
  });
  if (result.applied.length) notes.push(`Database schema ${result.from} → ${result.to}`);

  const repos = createSqliteRepositories(db);
  if (seedDefaultCharacters(repos)) notes.push('Created the first companion: Elena');
  const upgraded = upgradeSeededCharacters(repos);
  if (upgraded.length) notes.push(`Updated built-in profile: ${upgraded.join(', ')}`);

  try {
    if (createDailyBackupIfMissing(db, config.backupDir)) notes.push('Daily backup saved');
  } catch (error) {
    notes.push(`Daily backup failed: ${(error as Error).message}`);
  }

  const llm: LLMProvider =
    config.llmProvider === 'claude'
      ? new ClaudeProvider({ apiKey: config.anthropicApiKey })
      : new FakeProvider({ delayMs: 25 });
  if (config.llmProvider === 'claude' && !config.anthropicApiKey) {
    notes.push('LLM_PROVIDER is "claude" but ANTHROPIC_API_KEY is empty: replies will fail until you add it.');
  }
  if (config.llmProvider === 'fake') notes.push('Offline test mode (no API key): replies are canned.');

  let tts: TTSProvider | null = null;
  if (config.ttsEnabled && config.ttsProvider === 'fake') {
    tts = new VoiceRouter({ kokoro: new FakeTTSProvider(), pocket: new FakeTTSProvider() });
    notes.push('Voice: test tones (TTS_PROVIDER=fake)');
  } else if (config.ttsEnabled) {
    const settings = repos.settings.getSettings();
    const kokoro = new KokoroProvider({
      cacheDir: config.modelsDir,
      tuning: { dtype: settings.voiceDtype, threads: settings.voiceThreads },
    });
    kokoro.warmUp(); // load now (first run downloads ~310 MB) so the first reply can speak
    // Pocket TTS loads (and on first use downloads ~125 MB) only when a character uses one of its voices.
    const pocket = new PocketProvider({
      cacheDir: config.modelsDir,
      tuning: { dtype: settings.pocketDtype, threads: settings.pocketThreads },
    });
    tts = new VoiceRouter({ kokoro, pocket });
    notes.push('Voice: loading Kokoro (the first start downloads the model, about 310 MB)');
  }

  let embeddings: SearchEmbeddingProvider | null = null;
  if (config.memorySearch === 'local') {
    const local = new LocalEmbeddingProvider({ cacheDir: config.modelsDir });
    local.warmUp(); // first start downloads ~34 MB
    embeddings = local;
  } else {
    notes.push('Memory search: keywords only (MEMORY_SEARCH=keyword)');
  }

  return { db, repos, llm, tts, embeddings, notes };
}

/** One automatic snapshot per calendar day (UTC). Returns true if it made one. */
export function createDailyBackupIfMissing(db: Db, backupDir: string, now = new Date()): boolean {
  const today = now.toISOString().slice(0, 10);
  const exists = listBackups(backupDir).some((b) => b.name.includes(today) && b.name.endsWith('-daily.db'));
  if (exists) return false;
  createBackup(db, backupDir, 'daily');
  return true;
}
