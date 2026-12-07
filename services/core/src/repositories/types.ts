/**
 * Data access interfaces. Business logic depends only on these, never on SQLite.
 * Today they're implemented with SQLite (./sqlite); a Postgres implementation can
 * be added later for cloud hosting without changing any module that uses them.
 */
import type {
  AppSettings,
  Character,
  CharacterCard,
  Conversation,
  ConversationMode,
  MemoryCategory,
  MemoryItem,
  MemoryScope,
  Message,
  MessageRole,
  MessageStatus,
  UsageRecord,
  UserProfile,
} from '@avc/contracts';

export interface CharacterRepository {
  list(): Character[];
  get(id: string): Character | null;
  create(card: CharacterCard, id?: string): Character;
  update(id: string, card: CharacterCard): Character | null;
  /** Soft delete: hides the character but keeps history recoverable. */
  remove(id: string): boolean;
  /** Includes soft-deleted rows; used by export. */
  listAllForExport(): Character[];
  insertRaw(character: Character): void;
}

export interface ConversationRepository {
  create(input: { characterId: string; mode: ConversationMode; title: string }): Conversation;
  get(id: string): Conversation | null;
  listByCharacter(characterId: string, limit?: number): Conversation[];
  end(id: string, summary?: string | null): Conversation | null;
  rename(id: string, title: string): void;
  touch(id: string): void;

  addMessage(input: {
    conversationId: string;
    role: MessageRole;
    content: string;
    status?: MessageStatus;
    model?: string | null;
  }): Message;
  updateMessage(id: string, patch: { content?: string; status?: MessageStatus }): Message | null;
  listMessages(conversationId: string): Message[];
  /** The most recent `limit` messages, oldest first. */
  recentMessages(conversationId: string, limit: number): Message[];
  searchMessages(query: string, limit?: number): Array<Message & { characterId: string }>;

  listAllForExport(): { conversations: Conversation[]; messages: Message[] };
  insertRaw(conversations: Conversation[], messages: Message[]): void;

  /** Messages after `afterId` (all if null), oldest first. */
  messagesAfter(conversationId: string, afterId: string | null, limit: number): Message[];
  /** The `limit` messages up to and including `throughId`, oldest first (context for background work). */
  messagesBefore(conversationId: string, beforeId: string, limit: number): Message[];
  getMessages(ids: string[]): Message[];
  /** Background work progress: the last message id each job has read. */
  cursors(id: string): { memory: string | null; summary: string | null };
  setMemoryCursor(id: string, messageId: string): void;
  setSummary(id: string, summary: string, throughMessageId: string): void;
  stats(characterId: string): { firstStartedAt: string | null; conversations: number; messages: number };
}

export interface MemoryRepository {
  /** Active memories visible to one character: shared + that character's own. */
  listForCharacter(characterId: string): MemoryItem[];
  listByScope(scope: MemoryScope, includeInactive?: boolean): MemoryItem[];
  get(id: string): MemoryItem | null;
  create(input: {
    scope: MemoryScope;
    category: MemoryCategory;
    statement: string;
    importance?: number;
    pinned?: boolean;
    sourceMessageIds?: string[];
  }): MemoryItem;
  update(
    id: string,
    patch: { scope?: MemoryScope; category?: MemoryCategory; statement?: string; importance?: number; pinned?: boolean },
  ): MemoryItem | null;
  /** Correction: keeps history by marking the old item superseded. */
  supersede(id: string, newStatement: string, sourceMessageIds?: string[]): MemoryItem | null;
  /** Closes a follow-up thread: inactive, no successor, with the messages that resolved it added to its sources. */
  resolve(id: string, sourceMessageIds: string[]): MemoryItem | null;
  /** Permanent removal, including its search index entry. */
  remove(id: string): boolean;
  search(scopes: MemoryScope[], query: string, limit?: number): MemoryItem[];
  markUsed(ids: string[]): void;

  /** Stored vectors for active memories in these scopes, computed by `model`. */
  embeddings(scopes: MemoryScope[], model: string): Array<{ id: string; vector: Float32Array }>;
  saveEmbedding(id: string, model: string, statement: string, vector: Float32Array): void;
  /** Active memories whose vector is missing or was computed from an older statement or model. */
  needingEmbedding(model: string, limit: number): MemoryItem[];

  listAllForExport(): MemoryItem[];
  insertRaw(items: MemoryItem[]): void;
}

export interface UsageRepository {
  record(input: Omit<UsageRecord, 'id' | 'createdAt'>): UsageRecord;
  /** Totals for a calendar month in UTC, "YYYY-MM". */
  monthTotals(month: string): { costUsd: number; inputTokens: number; outputTokens: number; replies: number };
  listAllForExport(): UsageRecord[];
  insertRaw(records: UsageRecord[]): void;
}

export interface SettingsRepository {
  getProfile(): UserProfile;
  setProfile(profile: UserProfile): UserProfile;
  getSettings(): AppSettings;
  setSettings(settings: AppSettings): AppSettings;
}

export interface Repositories {
  characters: CharacterRepository;
  conversations: ConversationRepository;
  memories: MemoryRepository;
  usage: UsageRepository;
  settings: SettingsRepository;
  /** Runs `fn` atomically across repositories. */
  transaction<T>(fn: () => T): T;
  /** Deletes every row (used by "replace" import). */
  wipeAll(): void;
}
