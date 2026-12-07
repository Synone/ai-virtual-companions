import type { Db } from './connection.ts';

/**
 * Versioned schema migrations. Rules:
 *  - Never edit a migration that has shipped; add a new one.
 *  - The schema version lives in PRAGMA user_version.
 *  - The app refuses to open a database newer than it understands.
 *  - Ids are UUIDv7 text and timestamps are UTC ISO strings, so data can move
 *    to Postgres (or any cloud store) later without conversion.
 */
export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial schema',
    sql: /* sql */ `
      CREATE TABLE characters (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        card        TEXT NOT NULL,           -- JSON CharacterCard
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL,
        deleted_at  TEXT
      );

      CREATE TABLE conversations (
        id            TEXT PRIMARY KEY,
        character_id  TEXT NOT NULL REFERENCES characters(id),
        mode          TEXT NOT NULL CHECK (mode IN ('casual','practice','ielts')),
        title         TEXT NOT NULL,
        summary       TEXT,
        started_at    TEXT NOT NULL,
        updated_at    TEXT NOT NULL,
        ended_at      TEXT,
        deleted_at    TEXT
      );
      CREATE INDEX conversations_character ON conversations(character_id, updated_at);

      CREATE TABLE messages (
        id               TEXT PRIMARY KEY,
        conversation_id  TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role             TEXT NOT NULL CHECK (role IN ('user','assistant')),
        content          TEXT NOT NULL,
        status           TEXT NOT NULL CHECK (status IN ('complete','interrupted','error')),
        model            TEXT,
        created_at       TEXT NOT NULL,
        updated_at       TEXT NOT NULL,
        deleted_at       TEXT
      );
      CREATE INDEX messages_conversation ON messages(conversation_id, created_at);

      CREATE TABLE memories (
        id                  TEXT PRIMARY KEY,
        scope               TEXT NOT NULL,     -- 'shared' or 'character:<id>'
        category            TEXT NOT NULL,
        statement           TEXT NOT NULL,
        source_message_ids  TEXT NOT NULL DEFAULT '[]',  -- JSON array
        importance          INTEGER NOT NULL DEFAULT 3 CHECK (importance BETWEEN 1 AND 5),
        status              TEXT NOT NULL CHECK (status IN ('active','superseded','deleted')),
        supersedes_id       TEXT REFERENCES memories(id) ON DELETE SET NULL,
        pinned              INTEGER NOT NULL DEFAULT 0,
        created_at          TEXT NOT NULL,
        updated_at          TEXT NOT NULL,
        last_used_at        TEXT
      );
      CREATE INDEX memories_scope ON memories(scope, status);

      -- Keyword search over memories (vector search is added in Phase 3).
      CREATE VIRTUAL TABLE memories_fts USING fts5(statement, content='memories', content_rowid='rowid');
      CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
        INSERT INTO memories_fts(rowid, statement) VALUES (new.rowid, new.statement);
      END;
      CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN
        INSERT INTO memories_fts(memories_fts, rowid, statement) VALUES ('delete', old.rowid, old.statement);
      END;
      CREATE TRIGGER memories_au AFTER UPDATE OF statement ON memories BEGIN
        INSERT INTO memories_fts(memories_fts, rowid, statement) VALUES ('delete', old.rowid, old.statement);
        INSERT INTO memories_fts(rowid, statement) VALUES (new.rowid, new.statement);
      END;

      CREATE TABLE usage (
        id                  TEXT PRIMARY KEY,
        message_id          TEXT REFERENCES messages(id) ON DELETE SET NULL,
        provider            TEXT NOT NULL,
        model               TEXT NOT NULL,
        purpose             TEXT NOT NULL,
        input_tokens        INTEGER NOT NULL,
        output_tokens       INTEGER NOT NULL,
        cache_read_tokens   INTEGER NOT NULL,
        cache_write_tokens  INTEGER NOT NULL,
        cost_usd            REAL NOT NULL,
        created_at          TEXT NOT NULL
      );
      CREATE INDEX usage_created ON usage(created_at);

      -- Small key/value store for the user profile and app settings.
      CREATE TABLE kv (
        key         TEXT PRIMARY KEY,
        value       TEXT NOT NULL,           -- JSON
        updated_at  TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: 'automatic memory: cursors and embeddings',
    sql: /* sql */ `
      -- How far background work has read each conversation (a message id; ids sort by time).
      ALTER TABLE conversations ADD COLUMN memory_cursor TEXT;
      ALTER TABLE conversations ADD COLUMN summary_cursor TEXT;

      -- Derived data: vectors for memory search. Rebuilt from statements whenever missing or stale.
      CREATE TABLE memory_embeddings (
        memory_id  TEXT PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE,
        model      TEXT NOT NULL,
        statement  TEXT NOT NULL,       -- the statement the vector was computed from
        vector     BLOB NOT NULL        -- little-endian float32
      );
    `,
  },
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS.at(-1)!.version;

export function getSchemaVersion(db: Db): number {
  return db.pragma('user_version', { simple: true }) as number;
}

export interface MigrationResult {
  from: number;
  to: number;
  applied: string[];
}

/**
 * Applies pending migrations, each in its own transaction.
 * `beforeMigrate` runs once, only if something will change (used to take a backup).
 */
export function migrate(db: Db, beforeMigrate?: (fromVersion: number) => void): MigrationResult {
  const from = getSchemaVersion(db);
  if (from > LATEST_SCHEMA_VERSION) {
    throw new Error(
      `This database uses schema version ${from}, but this app only knows up to ${LATEST_SCHEMA_VERSION}. ` +
        'Update the app before opening this data.',
    );
  }
  const pending = MIGRATIONS.filter((m) => m.version > from);
  if (pending.length > 0 && beforeMigrate) beforeMigrate(from);

  const applied: string[] = [];
  for (const migration of pending) {
    db.transaction(() => {
      db.exec(migration.sql);
      db.pragma(`user_version = ${migration.version}`);
    })();
    applied.push(`${migration.version}: ${migration.name}`);
  }
  return { from, to: getSchemaVersion(db), applied };
}
