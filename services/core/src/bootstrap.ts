import { existsSync } from 'node:fs';
import { ClaudeProvider, FakeProvider, type LLMProvider } from '@avc/providers';
import type { CoreConfig } from './config.ts';
import { openDatabase, type Db } from './db/connection.ts';
import { migrate } from './db/migrations.ts';
import { createSqliteRepositories } from './repositories/sqlite/index.ts';
import type { Repositories } from './repositories/types.ts';
import { createBackup, listBackups, recoverIfCorrupt } from './modules/data/backup.ts';
import { seedDefaultCharacters } from './modules/characters/index.ts';

export interface Runtime {
  db: Db;
  repos: Repositories;
  llm: LLMProvider;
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

  return { db, repos, llm, notes };
}

/** One automatic snapshot per calendar day (UTC). Returns true if it made one. */
export function createDailyBackupIfMissing(db: Db, backupDir: string, now = new Date()): boolean {
  const today = now.toISOString().slice(0, 10);
  const exists = listBackups(backupDir).some((b) => b.name.includes(today) && b.name.endsWith('-daily.db'));
  if (exists) return false;
  createBackup(db, backupDir, 'daily');
  return true;
}
