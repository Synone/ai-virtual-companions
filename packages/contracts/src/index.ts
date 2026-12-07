/**
 * Shared contracts between the web UI and the core backend.
 * Everything that crosses the HTTP boundary (or goes into an export file)
 * is defined here once, as a Zod schema plus its inferred TypeScript type.
 */
import { z } from 'zod';

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

export const Id = z.string().min(1);
export const IsoDate = z.string().datetime({ offset: true });

export const ConversationMode = z.enum(['casual', 'practice', 'ielts']);
export type ConversationMode = z.infer<typeof ConversationMode>;

export const ModelId = z.string().min(1);
export const KNOWN_MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-5'] as const;

// ---------------------------------------------------------------------------
// Characters
// ---------------------------------------------------------------------------

export const BackstoryChapter = z.object({
  title: z.string(),
  period: z.string().optional(),
  text: z.string(),
});
export type BackstoryChapter = z.infer<typeof BackstoryChapter>;

/** The full description of a character. Stored as JSON so new fields need no migration. */
export const CharacterCard = z.object({
  name: z.string().min(1),
  gender: z.string().default(''),
  age: z.number().int().positive().optional(),
  tagline: z.string().default(''),
  nationality: z.string().default(''),
  location: z.string().default(''),
  occupation: z.string().default(''),
  archetype: z.string().default(''),
  personality: z.object({
    traits: z.array(z.string()).default([]),
    conversationalStyle: z.string().default(''),
    behaviours: z.array(z.string()).default([]),
    strengths: z.array(z.string()).default([]),
    imperfections: z.array(z.string()).default([]),
    philosophy: z.string().default(''),
    toneGuardrail: z.string().default(''),
  }),
  interests: z.array(z.string()).default([]),
  likes: z.array(z.string()).default([]),
  dislikes: z.array(z.string()).default([]),
  voice: z.object({
    description: z.string().default(''),
    accent: z.string().default(''),
    /** Voice id for the local TTS engine (Kokoro), e.g. "bf_emma". Used from Phase 2. */
    ttsVoice: z.string().default(''),
  }),
  language: z.object({
    defaultLevel: z.string().default('B2-C1'),
    guidelines: z.array(z.string()).default([]),
  }),
  communicationPrinciples: z.array(z.string()).default([]),
  learningBehaviour: z.array(z.string()).default([]),
  appearance: z.record(z.string(), z.string()).default({}),
  backstory: z.array(BackstoryChapter).default([]),
  backstoryUsage: z.array(z.string()).default([]),
  relationship: z.object({
    stage: z.string().default('new friend'),
    description: z.string().default(''),
  }),
  /** Optional per-character model override. */
  model: ModelId.optional(),
  portrait: z.string().optional(),
});
export type CharacterCard = z.infer<typeof CharacterCard>;
export type CharacterCardInput = z.input<typeof CharacterCard>;

export const Character = z.object({
  id: Id,
  card: CharacterCard,
  createdAt: IsoDate,
  updatedAt: IsoDate,
  /** Set when the character was deleted (kept so history stays intact). */
  deletedAt: IsoDate.nullable().optional(),
});
export type Character = z.infer<typeof Character>;

// ---------------------------------------------------------------------------
// Conversations and messages
// ---------------------------------------------------------------------------

export const Conversation = z.object({
  id: Id,
  characterId: Id,
  mode: ConversationMode,
  title: z.string(),
  summary: z.string().nullable(),
  startedAt: IsoDate,
  updatedAt: IsoDate,
  endedAt: IsoDate.nullable(),
});
export type Conversation = z.infer<typeof Conversation>;

export const MessageRole = z.enum(['user', 'assistant']);
export type MessageRole = z.infer<typeof MessageRole>;

export const MessageStatus = z.enum(['complete', 'interrupted', 'error']);
export type MessageStatus = z.infer<typeof MessageStatus>;

export const Message = z.object({
  id: Id,
  conversationId: Id,
  role: MessageRole,
  content: z.string(),
  status: MessageStatus,
  model: z.string().nullable(),
  createdAt: IsoDate,
});
export type Message = z.infer<typeof Message>;

export const SendMessageRequest = z.object({
  content: z.string().trim().min(1).max(8000),
});

export const CreateConversationRequest = z.object({
  characterId: Id,
  mode: ConversationMode.default('casual'),
});

/** Events streamed to the UI while a reply is generated (server-sent events). */
export type ChatStreamEvent =
  | { type: 'user_message'; message: Message }
  | { type: 'delta'; text: string }
  | { type: 'done'; message: Message; usage: UsageRecord | null }
  | { type: 'error'; error: string };

// ---------------------------------------------------------------------------
// Memory
// ---------------------------------------------------------------------------

/** "shared" = visible to every character; "character:<id>" = private to one character. */
export const MemoryScope = z.union([z.literal('shared'), z.string().regex(/^character:.+$/)]);
export type MemoryScope = z.infer<typeof MemoryScope>;

export const MemoryStatus = z.enum(['active', 'superseded', 'deleted']);
export type MemoryStatus = z.infer<typeof MemoryStatus>;

export const MEMORY_CATEGORIES = [
  'background',
  'work',
  'family',
  'relationships',
  'hobbies',
  'goals',
  'preferences',
  'events',
  'english',
  'other',
] as const;
export const MemoryCategory = z.enum(MEMORY_CATEGORIES);
export type MemoryCategory = z.infer<typeof MemoryCategory>;

export const MemoryItem = z.object({
  id: Id,
  scope: MemoryScope,
  category: MemoryCategory,
  statement: z.string().min(1),
  sourceMessageIds: z.array(Id),
  importance: z.number().int().min(1).max(5),
  status: MemoryStatus,
  supersedesId: Id.nullable(),
  pinned: z.boolean(),
  createdAt: IsoDate,
  updatedAt: IsoDate,
  lastUsedAt: IsoDate.nullable(),
});
export type MemoryItem = z.infer<typeof MemoryItem>;

export const CreateMemoryRequest = z.object({
  scope: MemoryScope,
  category: MemoryCategory.default('other'),
  statement: z.string().trim().min(1).max(500),
  importance: z.number().int().min(1).max(5).default(3),
  pinned: z.boolean().default(false),
  sourceMessageIds: z.array(Id).default([]),
});

export const UpdateMemoryRequest = z.object({
  category: MemoryCategory.optional(),
  statement: z.string().trim().min(1).max(500).optional(),
  importance: z.number().int().min(1).max(5).optional(),
  pinned: z.boolean().optional(),
});

// ---------------------------------------------------------------------------
// Profile, settings, usage
// ---------------------------------------------------------------------------

export const UserProfile = z.object({
  displayName: z.string().max(80).default(''),
  about: z.string().max(2000).default(''),
});
export type UserProfile = z.infer<typeof UserProfile>;

export const AppSettings = z.object({
  defaultModel: ModelId.default('claude-haiku-5-5'),
  /** Monthly spend cap in USD. 0 = no cap. */
  monthlyCapUsd: z.number().min(0).default(5),
  /** Max number of recent messages sent verbatim with each turn. */
  recentMessageWindow: z.number().int().min(4).max(60).default(20),
});
export type AppSettings = z.infer<typeof AppSettings>;

export const UsageRecord = z.object({
  id: Id,
  messageId: Id.nullable(),
  provider: z.string(),
  model: z.string(),
  purpose: z.enum(['reply', 'memory', 'coaching', 'other']),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  cacheReadTokens: z.number().int().min(0),
  cacheWriteTokens: z.number().int().min(0),
  costUsd: z.number().min(0),
  createdAt: IsoDate,
});
export type UsageRecord = z.infer<typeof UsageRecord>;

export const UsageSummary = z.object({
  month: z.string(),
  costUsd: z.number(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  replies: z.number(),
  capUsd: z.number(),
  capReached: z.boolean(),
});
export type UsageSummary = z.infer<typeof UsageSummary>;

export const SystemStatus = z.object({
  appVersion: z.string(),
  schemaVersion: z.number(),
  llmProvider: z.string(),
  llmReady: z.boolean(),
  dataDir: z.string(),
});
export type SystemStatus = z.infer<typeof SystemStatus>;

// ---------------------------------------------------------------------------
// Export / import bundle
// ---------------------------------------------------------------------------

export const EXPORT_FORMAT = 'avc-export';
export const EXPORT_FORMAT_VERSION = 1;

export const ExportManifest = z.object({
  format: z.literal(EXPORT_FORMAT),
  formatVersion: z.number().int(),
  appVersion: z.string(),
  schemaVersion: z.number().int(),
  exportedAt: IsoDate,
  counts: z.record(z.string(), z.number().int()),
  /** SHA-256 of the JSON-serialised `data` field, to detect corruption. */
  checksum: z.string(),
});

export const ExportData = z.object({
  characters: z.array(Character),
  conversations: z.array(Conversation),
  messages: z.array(Message),
  memories: z.array(MemoryItem),
  usage: z.array(UsageRecord),
  profile: UserProfile,
  settings: AppSettings,
});
export type ExportData = z.infer<typeof ExportData>;

export const ExportBundle = z.object({
  manifest: ExportManifest,
  data: ExportData,
});
export type ExportBundle = z.infer<typeof ExportBundle>;
