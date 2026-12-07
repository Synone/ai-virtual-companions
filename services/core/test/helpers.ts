import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { FakeProvider, type ChatRequest, type LLMProvider } from '@avc/providers';
import { buildApp } from '../src/app.ts';
import { openDatabase } from '../src/db/connection.ts';
import { migrate } from '../src/db/migrations.ts';
import { createSqliteRepositories } from '../src/repositories/sqlite/index.ts';
import { seedDefaultCharacters } from '../src/modules/characters/index.ts';

export function tempDir(prefix = 'avc-test-') {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

export function memoryDb() {
  const db = openDatabase(':memory:');
  migrate(db);
  return { db, repos: createSqliteRepositories(db) };
}

export function testApp(llm: LLMProvider = new FakeProvider({ reply: 'Lovely to meet you.' })) {
  const { db, repos } = memoryDb();
  seedDefaultCharacters(repos);
  const backupDir = tempDir('avc-backups-');
  const app = buildApp({
    db,
    repos,
    llm,
    appVersion: 'test',
    defaultModel: 'claude-haiku-5-5',
    dataDir: ':memory:',
    backupDir,
  });
  return { app, db, repos, backupDir };
}

/** Parses a server-sent-events body into its JSON events. */
export function parseSse(body: string) {
  return body
    .split('\n\n')
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.startsWith('data: '))
    .map((chunk) => JSON.parse(chunk.slice(6)));
}

/** True for a character reply (not a background memory or summary request). */
export function isReplyRequest(request: ChatRequest): boolean {
  return !/^You (maintain the long-term memory|keep .*private notes)/.test(request.system[0]?.text ?? '');
}
