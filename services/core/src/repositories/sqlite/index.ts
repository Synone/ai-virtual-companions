import {
  AppSettings,
  CharacterCard,
  UserProfile,
  type Character,
  type Conversation,
  type MemoryItem,
  type MemoryScope,
  type Message,
  type UsageRecord,
} from '@avc/contracts';
import type { Db } from '../../db/connection.ts';
import { monotonicNow, nowIso, uuidv7 } from '../../lib/ids.ts';
import type {
  CharacterRepository,
  ConversationRepository,
  MemoryRepository,
  Repositories,
  SettingsRepository,
  UsageRepository,
} from '../types.ts';

// ---------------------------------------------------------------------------
// Row mappers
// ---------------------------------------------------------------------------

type Row = Record<string, any>;

const toCharacter = (r: any): Character => ({
  id: r.id,
  card: CharacterCard.parse(JSON.parse(r.card)),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  ...(r.deleted_at ? { deletedAt: r.deleted_at } : {}),
});

const toConversation = (r: any): Conversation => ({
  id: r.id,
  characterId: r.character_id,
  mode: r.mode,
  title: r.title,
  summary: r.summary ?? null,
  startedAt: r.started_at,
  updatedAt: r.updated_at,
  endedAt: r.ended_at ?? null,
});

const toMessage = (r: any): Message => ({
  id: r.id,
  conversationId: r.conversation_id,
  role: r.role,
  content: r.content,
  status: r.status,
  model: r.model ?? null,
  createdAt: r.created_at,
});

const toMemory = (r: any): MemoryItem => ({
  id: r.id,
  scope: r.scope,
  category: r.category,
  statement: r.statement,
  sourceMessageIds: JSON.parse(r.source_message_ids),
  importance: r.importance,
  status: r.status,
  supersedesId: r.supersedes_id ?? null,
  pinned: r.pinned === 1,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  lastUsedAt: r.last_used_at ?? null,
});

const toUsage = (r: any): UsageRecord => ({
  id: r.id,
  messageId: r.message_id ?? null,
  provider: r.provider,
  model: r.model,
  purpose: r.purpose,
  inputTokens: r.input_tokens,
  outputTokens: r.output_tokens,
  cacheReadTokens: r.cache_read_tokens,
  cacheWriteTokens: r.cache_write_tokens,
  costUsd: r.cost_usd,
  createdAt: r.created_at,
});

// ---------------------------------------------------------------------------
// Characters
// ---------------------------------------------------------------------------

function characterRepository(db: Db): CharacterRepository {
  return {
    list: () =>
      db.prepare('SELECT * FROM characters WHERE deleted_at IS NULL ORDER BY created_at').all().map(toCharacter),
    get: (id) => {
      const row = db.prepare('SELECT * FROM characters WHERE id = ? AND deleted_at IS NULL').get(id) as Row | undefined;
      return row ? toCharacter(row) : null;
    },
    create: (card, id = uuidv7()) => {
      const now = nowIso();
      const parsed = CharacterCard.parse(card);
      db.prepare(
        'INSERT INTO characters (id, name, card, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      ).run(id, parsed.name, JSON.stringify(parsed), now, now);
      return { id, card: parsed, createdAt: now, updatedAt: now };
    },
    update: (id, card) => {
      const parsed = CharacterCard.parse(card);
      const now = nowIso();
      const info = db
        .prepare('UPDATE characters SET name = ?, card = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL')
        .run(parsed.name, JSON.stringify(parsed), now, id);
      if (info.changes === 0) return null;
      return toCharacter(db.prepare('SELECT * FROM characters WHERE id = ?').get(id) as Row);
    },
    remove: (id) => {
      const now = nowIso();
      return (
        db
          .prepare('UPDATE characters SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL')
          .run(now, now, id).changes > 0
      );
    },
    listAllForExport: () => db.prepare('SELECT * FROM characters ORDER BY created_at').all().map(toCharacter),
    insertRaw: (c) => {
      db.prepare(
        'INSERT INTO characters (id, name, card, created_at, updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(c.id, c.card.name, JSON.stringify(c.card), c.createdAt, c.updatedAt, c.deletedAt ?? null);
    },
  };
}

// ---------------------------------------------------------------------------
// Conversations and messages
// ---------------------------------------------------------------------------

function conversationRepository(db: Db): ConversationRepository {
  const getConversation = (id: string) => {
    const row = db.prepare('SELECT * FROM conversations WHERE id = ? AND deleted_at IS NULL').get(id) as Row | undefined;
    return row ? toConversation(row) : null;
  };
  const insertMessage = db.prepare(
    `INSERT INTO messages (id, conversation_id, role, content, status, model, created_at, updated_at)
     VALUES (@id, @conversationId, @role, @content, @status, @model, @createdAt, @createdAt)`,
  );

  return {
    create: ({ characterId, mode, title }) => {
      const id = uuidv7();
      const now = nowIso();
      db.prepare(
        `INSERT INTO conversations (id, character_id, mode, title, started_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(id, characterId, mode, title, now, now);
      return getConversation(id)!;
    },
    get: getConversation,
    listByCharacter: (characterId, limit = 50) =>
      db
        .prepare(
          `SELECT * FROM conversations WHERE character_id = ? AND deleted_at IS NULL
           ORDER BY updated_at DESC LIMIT ?`,
        )
        .all(characterId, limit)
        .map(toConversation),
    end: (id, summary = null) => {
      const now = nowIso();
      db.prepare(
        'UPDATE conversations SET ended_at = COALESCE(ended_at, ?), summary = COALESCE(?, summary), updated_at = ? WHERE id = ?',
      ).run(now, summary, now, id);
      return getConversation(id);
    },
    rename: (id, title) => {
      db.prepare('UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?').run(title, nowIso(), id);
    },
    touch: (id) => {
      db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(nowIso(), id);
    },
    addMessage: ({ conversationId, role, content, status = 'complete', model = null }) => {
      // Strictly increasing timestamps keep ordering stable even within one millisecond.
      const ts = monotonicNow();
      const message: Message = {
        id: uuidv7(ts),
        conversationId,
        role,
        content,
        status,
        model,
        createdAt: new Date(ts).toISOString(),
      };
      insertMessage.run(message);
      return message;
    },
    updateMessage: (id, patch) => {
      const current = db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Row | undefined;
      if (!current) return null;
      db.prepare('UPDATE messages SET content = ?, status = ?, updated_at = ? WHERE id = ?').run(
        patch.content ?? current.content,
        patch.status ?? current.status,
        nowIso(),
        id,
      );
      return toMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Row);
    },
    listMessages: (conversationId) =>
      db
        .prepare(
          'SELECT * FROM messages WHERE conversation_id = ? AND deleted_at IS NULL ORDER BY created_at, id',
        )
        .all(conversationId)
        .map(toMessage),
    recentMessages: (conversationId, limit) =>
      db
        .prepare(
          `SELECT * FROM (
             SELECT * FROM messages WHERE conversation_id = ? AND deleted_at IS NULL
             ORDER BY created_at DESC, id DESC LIMIT ?
           ) ORDER BY created_at, id`,
        )
        .all(conversationId, limit)
        .map(toMessage),
    searchMessages: (query, limit = 50) => {
      const pattern = `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      return db
        .prepare(
          `SELECT m.*, c.character_id FROM messages m
           JOIN conversations c ON c.id = m.conversation_id
           WHERE m.deleted_at IS NULL AND c.deleted_at IS NULL AND m.content LIKE ? ESCAPE '\\'
           ORDER BY m.created_at DESC LIMIT ?`,
        )
        .all(pattern, limit)
        .map((r) => ({ ...toMessage(r as Row), characterId: (r as Row).character_id }));
    },
    listAllForExport: () => ({
      conversations: db.prepare('SELECT * FROM conversations ORDER BY started_at').all().map(toConversation),
      messages: db.prepare('SELECT * FROM messages ORDER BY created_at, id').all().map(toMessage),
    }),
    insertRaw: (conversations, messages) => {
      const insConv = db.prepare(
        `INSERT INTO conversations (id, character_id, mode, title, summary, started_at, updated_at, ended_at)
         VALUES (@id, @characterId, @mode, @title, @summary, @startedAt, @updatedAt, @endedAt)`,
      );
      for (const c of conversations) insConv.run(c);
      for (const m of messages) insertMessage.run(m);
    },
    messagesAfter: (conversationId, afterId, limit) =>
      db
        .prepare(
          `SELECT * FROM messages WHERE conversation_id = ? AND deleted_at IS NULL AND (? IS NULL OR id > ?)
           ORDER BY created_at, id LIMIT ?`,
        )
        .all(conversationId, afterId, afterId, limit)
        .map(toMessage),
    messagesBefore: (conversationId, beforeId, limit) =>
      db
        .prepare(
          `SELECT * FROM (
             SELECT * FROM messages WHERE conversation_id = ? AND deleted_at IS NULL AND id <= ?
             ORDER BY created_at DESC, id DESC LIMIT ?
           ) ORDER BY created_at, id`,
        )
        .all(conversationId, beforeId, limit)
        .map(toMessage),
    getMessages: (ids) => {
      if (ids.length === 0) return [];
      return db
        .prepare(`SELECT * FROM messages WHERE id IN (${ids.map(() => '?').join(', ')}) ORDER BY created_at, id`)
        .all(...ids)
        .map(toMessage);
    },
    cursors: (id) => {
      const row = db.prepare('SELECT memory_cursor, summary_cursor FROM conversations WHERE id = ?').get(id) as Row | undefined;
      return { memory: row?.memory_cursor ?? null, summary: row?.summary_cursor ?? null };
    },
    setMemoryCursor: (id, messageId) => {
      db.prepare('UPDATE conversations SET memory_cursor = ? WHERE id = ?').run(messageId, id);
    },
    setSummary: (id, summary, throughMessageId) => {
      db.prepare('UPDATE conversations SET summary = ?, summary_cursor = ? WHERE id = ?').run(summary, throughMessageId, id);
    },
    stats: (characterId) => {
      const row = db
        .prepare(
          `SELECT MIN(c.started_at) AS first, COUNT(DISTINCT c.id) AS conversations, COUNT(m.id) AS messages
           FROM conversations c JOIN messages m ON m.conversation_id = c.id AND m.deleted_at IS NULL
           WHERE c.character_id = ? AND c.deleted_at IS NULL`,
        )
        .get(characterId) as Row;
      return { firstStartedAt: row.first ?? null, conversations: row.conversations, messages: row.messages };
    },
  };
}

// ---------------------------------------------------------------------------
// Memories
// ---------------------------------------------------------------------------

function memoryRepository(db: Db): MemoryRepository {
  const get = (id: string) => {
    const row = db.prepare('SELECT * FROM memories WHERE id = ?').get(id) as Row | undefined;
    return row ? toMemory(row) : null;
  };
  const insert = db.prepare(
    `INSERT INTO memories (id, scope, category, statement, source_message_ids, importance, status,
                           supersedes_id, pinned, created_at, updated_at, last_used_at)
     VALUES (@id, @scope, @category, @statement, @sourceMessageIds, @importance, @status,
             @supersedesId, @pinned, @createdAt, @updatedAt, @lastUsedAt)`,
  );
  const insertItem = (item: MemoryItem) =>
    insert.run({ ...item, sourceMessageIds: JSON.stringify(item.sourceMessageIds), pinned: item.pinned ? 1 : 0 });

  return {
    listForCharacter: (characterId) =>
      db
        .prepare(
          `SELECT * FROM memories WHERE status = 'active' AND scope IN ('shared', ?)
           ORDER BY pinned DESC, importance DESC, updated_at DESC`,
        )
        .all(`character:${characterId}`)
        .map(toMemory),
    listByScope: (scope, includeInactive = false) =>
      db
        .prepare(
          `SELECT * FROM memories WHERE scope = ? ${includeInactive ? '' : "AND status = 'active'"}
           ORDER BY pinned DESC, updated_at DESC`,
        )
        .all(scope)
        .map(toMemory),
    get,
    create: ({ scope, category, statement, importance = 3, pinned = false, sourceMessageIds = [] }) => {
      // Strictly increasing ids, so memories sort in the order they were made.
      const ts = monotonicNow();
      const now = new Date(ts).toISOString();
      const item: MemoryItem = {
        id: uuidv7(ts),
        scope,
        category,
        statement,
        sourceMessageIds,
        importance,
        status: 'active',
        supersedesId: null,
        pinned,
        createdAt: now,
        updatedAt: now,
        lastUsedAt: null,
      };
      insertItem(item);
      return item;
    },
    update: (id, patch) => {
      const current = get(id);
      if (!current) return null;
      db.prepare(
        'UPDATE memories SET scope = ?, category = ?, statement = ?, importance = ?, pinned = ?, updated_at = ? WHERE id = ?',
      ).run(
        patch.scope ?? current.scope,
        patch.category ?? current.category,
        patch.statement ?? current.statement,
        patch.importance ?? current.importance,
        (patch.pinned ?? current.pinned) ? 1 : 0,
        nowIso(),
        id,
      );
      return get(id);
    },
    supersede: (id, newStatement, sourceMessageIds = []) => {
      const current = get(id);
      if (!current || current.status !== 'active') return null;
      return db.transaction(() => {
        const ts = monotonicNow();
        const now = new Date(ts).toISOString();
        db.prepare("UPDATE memories SET status = 'superseded', updated_at = ? WHERE id = ?").run(now, id);
        const item: MemoryItem = {
          ...current,
          id: uuidv7(ts),
          statement: newStatement,
          sourceMessageIds,
          status: 'active',
          supersedesId: id,
          createdAt: now,
          updatedAt: now,
          lastUsedAt: null,
        };
        insertItem(item);
        return item;
      })();
    },
    resolve: (id, sourceMessageIds) => {
      const current = get(id);
      if (!current || current.status !== 'active') return null;
      const sources = [...new Set([...current.sourceMessageIds, ...sourceMessageIds])];
      db.prepare("UPDATE memories SET status = 'superseded', source_message_ids = ?, updated_at = ? WHERE id = ?").run(
        JSON.stringify(sources),
        nowIso(),
        id,
      );
      return get(id);
    },
    remove: (id) =>
      db.transaction(() => {
        // Detach any newer versions so their history link doesn't dangle.
        db.prepare('UPDATE memories SET supersedes_id = NULL WHERE supersedes_id = ?').run(id);
        return db.prepare('DELETE FROM memories WHERE id = ?').run(id).changes > 0;
      })(),
    search: (scopes, query, limit = 20) => {
      const terms = query
        .toLowerCase()
        .match(/[\p{L}\p{N}]+/gu)
        ?.filter((t) => t.length > 1)
        .map((t) => `"${t}"`)
        .join(' OR ');
      if (!terms || scopes.length === 0) return [];
      const placeholders = scopes.map(() => '?').join(', ');
      return db
        .prepare(
          `SELECT m.* FROM memories_fts f JOIN memories m ON m.rowid = f.rowid
           WHERE memories_fts MATCH ? AND m.status = 'active' AND m.scope IN (${placeholders})
           ORDER BY bm25(memories_fts) LIMIT ?`,
        )
        .all(terms, ...scopes, limit)
        .map(toMemory);
    },
    markUsed: (ids) => {
      const stmt = db.prepare('UPDATE memories SET last_used_at = ? WHERE id = ?');
      const now = nowIso();
      db.transaction(() => ids.forEach((id) => stmt.run(now, id)))();
    },
    embeddings: (scopes, model) => {
      if (scopes.length === 0) return [];
      return db
        .prepare(
          `SELECT e.memory_id, e.vector FROM memory_embeddings e JOIN memories m ON m.id = e.memory_id
           WHERE m.status = 'active' AND e.model = ? AND e.statement = m.statement
             AND m.scope IN (${scopes.map(() => '?').join(', ')})`,
        )
        .all(model, ...scopes)
        .map((r) => {
          const buf = (r as Row).vector as Buffer;
          const copy = new Uint8Array(buf).buffer; // aligned copy
          return { id: (r as Row).memory_id as string, vector: new Float32Array(copy) };
        });
    },
    saveEmbedding: (id, model, statement, vector) => {
      db.prepare(
        `INSERT INTO memory_embeddings (memory_id, model, statement, vector) VALUES (?, ?, ?, ?)
         ON CONFLICT(memory_id) DO UPDATE SET model = excluded.model, statement = excluded.statement, vector = excluded.vector`,
      ).run(id, model, statement, Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength));
    },
    needingEmbedding: (model, limit) =>
      db
        .prepare(
          `SELECT m.* FROM memories m LEFT JOIN memory_embeddings e ON e.memory_id = m.id
           WHERE m.status = 'active' AND (e.memory_id IS NULL OR e.model != ? OR e.statement != m.statement)
           ORDER BY m.created_at LIMIT ?`,
        )
        .all(model, limit)
        .map(toMemory),
    listAllForExport: () => db.prepare('SELECT * FROM memories ORDER BY created_at').all().map(toMemory),
    insertRaw: (items) => {
      // Insert in creation order so supersedes_id references already exist.
      [...items].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).forEach(insertItem);
    },
  };
}

// ---------------------------------------------------------------------------
// Usage
// ---------------------------------------------------------------------------

function usageRepository(db: Db): UsageRepository {
  const insert = db.prepare(
    `INSERT INTO usage (id, message_id, provider, model, purpose, input_tokens, output_tokens,
                        cache_read_tokens, cache_write_tokens, cost_usd, created_at)
     VALUES (@id, @messageId, @provider, @model, @purpose, @inputTokens, @outputTokens,
             @cacheReadTokens, @cacheWriteTokens, @costUsd, @createdAt)`,
  );
  return {
    record: (input) => {
      const record: UsageRecord = { ...input, id: uuidv7(), createdAt: nowIso() };
      insert.run(record);
      return record;
    },
    monthTotals: (month) => {
      const row = db
        .prepare(
          `SELECT COALESCE(SUM(cost_usd), 0) AS cost, COALESCE(SUM(input_tokens + cache_read_tokens + cache_write_tokens), 0) AS input,
                  COALESCE(SUM(output_tokens), 0) AS output, SUM(CASE WHEN purpose = 'reply' THEN 1 ELSE 0 END) AS replies
           FROM usage WHERE substr(created_at, 1, 7) = ?`,
        )
        .get(month) as Row;
      return { costUsd: row.cost, inputTokens: row.input, outputTokens: row.output, replies: row.replies ?? 0 };
    },
    listAllForExport: () => db.prepare('SELECT * FROM usage ORDER BY created_at').all().map(toUsage),
    insertRaw: (records) => records.forEach((r) => insert.run(r)),
  };
}

// ---------------------------------------------------------------------------
// Profile and settings (key/value)
// ---------------------------------------------------------------------------

function settingsRepository(db: Db): SettingsRepository {
  const read = (key: string): unknown => {
    const row = db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as Row | undefined;
    return row ? JSON.parse(row.value) : {};
  };
  const write = (key: string, value: unknown) => {
    db.prepare(
      `INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(key, JSON.stringify(value), nowIso());
  };
  return {
    getProfile: () => UserProfile.parse(read('profile')),
    setProfile: (profile) => {
      const parsed = UserProfile.parse(profile);
      write('profile', parsed);
      return parsed;
    },
    getSettings: () => AppSettings.parse(read('settings')),
    setSettings: (settings) => {
      const parsed = AppSettings.parse(settings);
      write('settings', parsed);
      return parsed;
    },
  };
}

// ---------------------------------------------------------------------------

export function createSqliteRepositories(db: Db): Repositories {
  return {
    characters: characterRepository(db),
    conversations: conversationRepository(db),
    memories: memoryRepository(db),
    usage: usageRepository(db),
    settings: settingsRepository(db),
    transaction: (fn) => db.transaction(fn)(),
    wipeAll: () => {
      // Children first because of foreign keys.
      db.exec(`
        DELETE FROM usage;
        DELETE FROM messages;
        DELETE FROM conversations;
        UPDATE memories SET supersedes_id = NULL;
        DELETE FROM memory_embeddings;
        DELETE FROM memories;
        DELETE FROM characters;
        DELETE FROM kv;
      `);
    },
  };
}

export type { MemoryScope };
