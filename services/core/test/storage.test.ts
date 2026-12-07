import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CharacterCard } from '@avc/contracts';
import { openDatabase } from '../src/db/connection.ts';
import { LATEST_SCHEMA_VERSION, getSchemaVersion, migrate } from '../src/db/migrations.ts';
import { createSqliteRepositories } from '../src/repositories/sqlite/index.ts';
import { createBackup, listBackups, recoverIfCorrupt, restoreBackup } from '../src/modules/data/backup.ts';
import { exportBundle, importBundle, ImportError } from '../src/modules/data/exportImport.ts';
import { seedDefaultCharacters, ELENA_ID } from '../src/modules/characters/index.ts';
import { createDailyBackupIfMissing } from '../src/bootstrap.ts';
import { memoryDb, tempDir } from './helpers.ts';

describe('migrations', () => {
  it('brings a fresh database to the latest version and is idempotent', () => {
    const db = openDatabase(':memory:');
    const first = migrate(db);
    expect(first.from).toBe(0);
    expect(first.to).toBe(LATEST_SCHEMA_VERSION);
    expect(migrate(db).applied).toEqual([]);
  });

  it('refuses a database from a newer app version', () => {
    const db = openDatabase(':memory:');
    db.pragma(`user_version = ${LATEST_SCHEMA_VERSION + 1}`);
    expect(() => migrate(db)).toThrow(/newer|only knows/);
  });

  it('calls the backup hook only when migrations are pending', () => {
    const db = openDatabase(':memory:');
    let calls = 0;
    migrate(db, () => calls++);
    migrate(db, () => calls++);
    expect(calls).toBe(1);
  });
});

describe('characters', () => {
  it('seeds Elena once with her British voice', () => {
    const { repos } = memoryDb();
    expect(seedDefaultCharacters(repos)).toBe(true);
    expect(seedDefaultCharacters(repos)).toBe(false);
    const elena = repos.characters.get(ELENA_ID)!;
    expect(elena.card.name).toBe('Elena');
    expect(elena.card.nationality).toBe('British');
    expect(elena.card.relationship.stage).toBe('new friend');
    expect(elena.card.backstory.length).toBe(5);
  });

  it('soft-deletes but keeps the row for export', () => {
    const { repos } = memoryDb();
    const c = repos.characters.create(CharacterCard.parse({ name: 'Sam', personality: {}, voice: {}, language: {}, relationship: {} }));
    expect(repos.characters.remove(c.id)).toBe(true);
    expect(repos.characters.get(c.id)).toBeNull();
    expect(repos.characters.listAllForExport()[0]?.deletedAt).toBeTruthy();
  });
});

describe('conversations', () => {
  it('keeps messages in send order and returns a recent window oldest-first', () => {
    const { repos } = memoryDb();
    seedDefaultCharacters(repos);
    const conv = repos.conversations.create({ characterId: ELENA_ID, mode: 'casual', title: 't' });
    for (let i = 0; i < 6; i++) {
      repos.conversations.addMessage({ conversationId: conv.id, role: i % 2 ? 'assistant' : 'user', content: `m${i}` });
    }
    expect(repos.conversations.listMessages(conv.id).map((m) => m.content)).toEqual(['m0', 'm1', 'm2', 'm3', 'm4', 'm5']);
    expect(repos.conversations.recentMessages(conv.id, 3).map((m) => m.content)).toEqual(['m3', 'm4', 'm5']);
    expect(repos.conversations.searchMessages('m4')).toHaveLength(1);
  });
});

describe('memories', () => {
  it('isolates character scopes and shares the shared scope', () => {
    const { repos } = memoryDb();
    repos.memories.create({ scope: 'shared', category: 'work', statement: 'Works as a software engineer' });
    repos.memories.create({ scope: 'character:a', category: 'events', statement: 'Told A about the trip to Hue' });
    repos.memories.create({ scope: 'character:b', category: 'events', statement: 'Told B a secret' });
    const forA = repos.memories.listForCharacter('a').map((m) => m.statement);
    expect(forA).toContain('Works as a software engineer');
    expect(forA).toContain('Told A about the trip to Hue');
    expect(forA).not.toContain('Told B a secret');
    expect(repos.memories.search(['shared', 'character:a'], 'secret')).toHaveLength(0);
    expect(repos.memories.search(['shared', 'character:a'], 'engineer')).toHaveLength(1);
  });

  it('supersedes corrections and keeps history', () => {
    const { repos } = memoryDb();
    const old = repos.memories.create({ scope: 'shared', category: 'work', statement: 'Works at a bank' });
    const next = repos.memories.supersede(old.id, 'Works at a startup')!;
    expect(next.supersedesId).toBe(old.id);
    expect(repos.memories.get(old.id)?.status).toBe('superseded');
    expect(repos.memories.listByScope('shared').map((m) => m.statement)).toEqual(['Works at a startup']);
    expect(repos.memories.listByScope('shared', true)).toHaveLength(2);
    expect(repos.memories.search(['shared'], 'startup')).toHaveLength(1);
  });

  it('removes permanently, including from search', () => {
    const { repos } = memoryDb();
    const m = repos.memories.create({ scope: 'shared', category: 'hobbies', statement: 'Plays badminton' });
    expect(repos.memories.remove(m.id)).toBe(true);
    expect(repos.memories.search(['shared'], 'badminton')).toHaveLength(0);
  });
});

describe('export and import', () => {
  it('round-trips everything and rejects tampered files', () => {
    const { repos, db } = memoryDb();
    seedDefaultCharacters(repos);
    const conv = repos.conversations.create({ characterId: ELENA_ID, mode: 'casual', title: 'Hello' });
    const msg = repos.conversations.addMessage({ conversationId: conv.id, role: 'user', content: 'Hi Elena' });
    const old = repos.memories.create({ scope: 'shared', category: 'work', statement: 'Old fact', sourceMessageIds: [msg.id] });
    repos.memories.supersede(old.id, 'New fact');
    repos.settings.setProfile({ displayName: 'Sony', about: '' });

    const bundle = exportBundle(repos, { appVersion: 't', schemaVersion: getSchemaVersion(db) });
    expect(bundle.manifest.counts).toMatchObject({ characters: 1, conversations: 1, messages: 1, memories: 2 });

    const target = memoryDb();
    importBundle(target.repos, JSON.parse(JSON.stringify(bundle)));
    const again = exportBundle(target.repos, { appVersion: 't', schemaVersion: 1 });
    expect(again.data).toEqual(bundle.data);
    expect(target.repos.settings.getProfile().displayName).toBe('Sony');

    const tampered = JSON.parse(JSON.stringify(bundle));
    tampered.data.messages[0].content = 'changed';
    expect(() => importBundle(target.repos, tampered)).toThrow(ImportError);
    expect(() => importBundle(target.repos, { nope: true })).toThrow(ImportError);
  });
});

describe('backups', () => {
  it('creates, lists, restores and recovers from corruption', async () => {
    const dir = tempDir();
    const backupDir = path.join(dir, 'backups');
    const dbFile = path.join(dir, 'app.db');
    const { mkdirSync, writeFileSync } = await import('node:fs');
    mkdirSync(backupDir);

    const db = openDatabase(dbFile);
    migrate(db);
    const repos = createSqliteRepositories(db);
    seedDefaultCharacters(repos);
    const backup = createBackup(db, backupDir, 'test');
    expect(createDailyBackupIfMissing(db, backupDir)).toBe(true);
    expect(createDailyBackupIfMissing(db, backupDir)).toBe(false);
    expect(listBackups(backupDir)).toHaveLength(2);

    repos.characters.remove(ELENA_ID);
    db.close();

    restoreBackup(backup.file, dbFile);
    expect(existsSync(`${dbFile}.before-restore`)).toBe(true);
    const restored = openDatabase(dbFile);
    expect(createSqliteRepositories(restored).characters.get(ELENA_ID)?.card.name).toBe('Elena');
    restored.close();

    writeFileSync(dbFile, 'this is not a database');
    const note = recoverIfCorrupt(dbFile, backupDir);
    expect(note).toMatch(/restored/);
    const recovered = openDatabase(dbFile);
    expect(createSqliteRepositories(recovered).characters.list()).toHaveLength(1);
    recovered.close();
  });
});
