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
    /** Local voice id: a Kokoro voice such as "bf_emma" (see VOICE_OPTIONS) or a Pocket TTS voice such as "pocket:alba". */
    ttsVoice: z.string().default(''),
    /** Speaking speed, 1 = normal. */
    speed: z.number().min(0.5).max(1.5).default(1),
  }),
  /** IANA time zone where the character lives, e.g. "Europe/London". */
  timeZone: z.string().optional(),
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
  /** The user's IANA time zone from the browser, so the character knows their local time. */
  timeZone: z.string().max(64).optional(),
});

// ---------------------------------------------------------------------------
// Voice (local text-to-speech)
// ---------------------------------------------------------------------------

export interface VoiceOption {
  id: string;
  name: string;
  accent: 'British' | 'American';
  gender: 'Female' | 'Male';
  /** Quality grade published with the Kokoro model (A best). */
  grade: string;
}

/** Kokoro-82M v1.0 English voices, best-rated first within each group. */
export const VOICE_OPTIONS: VoiceOption[] = [
  { id: 'bf_emma', name: 'Emma', accent: 'British', gender: 'Female', grade: 'B-' },
  { id: 'bf_isabella', name: 'Isabella', accent: 'British', gender: 'Female', grade: 'C' },
  { id: 'bf_alice', name: 'Alice', accent: 'British', gender: 'Female', grade: 'D' },
  { id: 'bf_lily', name: 'Lily', accent: 'British', gender: 'Female', grade: 'D' },
  { id: 'bm_george', name: 'George', accent: 'British', gender: 'Male', grade: 'C' },
  { id: 'bm_fable', name: 'Fable', accent: 'British', gender: 'Male', grade: 'C' },
  { id: 'bm_lewis', name: 'Lewis', accent: 'British', gender: 'Male', grade: 'D+' },
  { id: 'bm_daniel', name: 'Daniel', accent: 'British', gender: 'Male', grade: 'D' },
  { id: 'af_heart', name: 'Heart', accent: 'American', gender: 'Female', grade: 'A' },
  { id: 'af_bella', name: 'Bella', accent: 'American', gender: 'Female', grade: 'A-' },
  { id: 'af_nicole', name: 'Nicole', accent: 'American', gender: 'Female', grade: 'B-' },
  { id: 'af_aoede', name: 'Aoede', accent: 'American', gender: 'Female', grade: 'C+' },
  { id: 'af_kore', name: 'Kore', accent: 'American', gender: 'Female', grade: 'C+' },
  { id: 'af_sarah', name: 'Sarah', accent: 'American', gender: 'Female', grade: 'C+' },
  { id: 'am_fenrir', name: 'Fenrir', accent: 'American', gender: 'Male', grade: 'C+' },
  { id: 'am_michael', name: 'Michael', accent: 'American', gender: 'Male', grade: 'C+' },
  { id: 'am_puck', name: 'Puck', accent: 'American', gender: 'Male', grade: 'C+' },
];
export const DEFAULT_VOICE = 'bf_emma';

/** Local voice engines. Kokoro is fast and clear; Pocket TTS (Kyutai) has more natural intonation. */
export const VoiceEngine = z.enum(['kokoro', 'pocket']);
export type VoiceEngine = z.infer<typeof VoiceEngine>;

/** Pocket TTS voice ids carry this prefix ("pocket:alba"); bare ids are Kokoro voices. */
export const POCKET_VOICE_PREFIX = 'pocket:';

export function voiceEngineOf(voiceId: string): VoiceEngine {
  return voiceId.startsWith(POCKET_VOICE_PREFIX) ? 'pocket' : 'kokoro';
}

export function isKnownVoiceId(voiceId: string): boolean {
  return voiceEngineOf(voiceId) === 'pocket'
    ? /^[a-z0-9_-]{1,64}$/i.test(voiceId.slice(POCKET_VOICE_PREFIX.length))
    : VOICE_OPTIONS.some((o) => o.id === voiceId);
}

export const SpeakRequest = z.object({
  text: z.string().trim().min(1).max(1000),
  voice: z.string().refine(isKnownVoiceId, 'Unknown voice'),
  speed: z.number().min(0.5).max(1.5).default(1),
});

/** Voices one engine offers, for the character editor. */
export const VoiceList = z.object({
  engine: VoiceEngine,
  voices: z.array(z.object({ id: z.string(), name: z.string(), accent: z.string().optional(), gender: z.string().optional(), grade: z.string().optional() })),
});
export type VoiceList = z.infer<typeof VoiceList>;

export const VoiceBenchmarkRequest = z.object({
  engine: VoiceEngine.default('kokoro'),
  candidates: z
    .array(
      z.object({
        dtype: z.enum(['fp32', 'fp16', 'q8', 'q4', 'q4f16']),
        threads: z.number().int().min(0).max(32),
      }),
    )
    .min(1)
    .max(8),
});

export const VoiceStatus = z.object({
  enabled: z.boolean(),
  /** idle = not loaded yet; loading = downloading or starting the model. */
  state: z.enum(['disabled', 'idle', 'loading', 'ready', 'error']),
  /** 0–100 while the model downloads for the first time. */
  progress: z.number().nullable(),
  error: z.string().nullable(),
});
export type VoiceStatus = z.infer<typeof VoiceStatus>;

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
  /** Something the character said about her own life that she must stay consistent with. */
  'self',
  /** Something to follow up on later ("Ask how the interview went"). Superseded = resolved. */
  'thread',
  /** A shared moment or running joke between the user and the character. */
  'moment',
] as const;
/** Categories that describe the relationship rather than facts about the user. */
export const RELATIONSHIP_CATEGORIES = ['self', 'thread', 'moment'] as const;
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
  /** Move a fact between a character's private memory and the shared profile. */
  scope: MemoryScope.optional(),
  category: MemoryCategory.optional(),
  statement: z.string().trim().min(1).max(500).optional(),
  importance: z.number().int().min(1).max(5).optional(),
  pinned: z.boolean().optional(),
});

// ---------------------------------------------------------------------------
// Profile, settings, usage
// ---------------------------------------------------------------------------

/** Where a memory came from: the messages it cites, with the conversation they belong to. */
export const MemorySource = z.object({
  messageId: Id,
  conversationId: Id,
  conversationTitle: z.string(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  createdAt: IsoDate,
});
export type MemorySource = z.infer<typeof MemorySource>;

/** How a character's relationship with the user stands. */
export const RelationshipState = z.object({
  characterId: Id,
  stage: z.string(),
  firstTalkedAt: IsoDate.nullable(),
  conversationCount: z.number().int(),
  messageCount: z.number().int(),
  openThreads: z.array(MemoryItem),
  moments: z.array(MemoryItem),
  recentSessions: z.array(z.object({ conversationId: Id, title: z.string(), summary: z.string(), date: IsoDate })),
});
export type RelationshipState = z.infer<typeof RelationshipState>;

/** Background memory work, for the UI. */
export const MemoryActivity = z.object({
  autoMemory: z.boolean(),
  /** Local embedding model used for memory search. */
  search: z.object({ state: z.enum(['disabled', 'idle', 'loading', 'ready', 'error']), progress: z.number().nullable(), error: z.string().nullable() }),
  pending: z.number().int(),
  lastError: z.string().nullable(),
  lastRunAt: IsoDate.nullable(),
});
export type MemoryActivity = z.infer<typeof MemoryActivity>;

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
  /** Voice model precision; which is fastest depends on the CPU (see /api/voice/benchmark). */
  voiceDtype: z.enum(['fp32', 'fp16', 'q8', 'q4', 'q4f16']).default('fp32'),
  /** CPU threads for the voice model. 0 = automatic. */
  voiceThreads: z.number().int().min(0).max(32).default(0),
  /** Pocket TTS precision: q8 = INT8 models (~125 MB, default), fp32 = full precision (larger). */
  pocketDtype: z.enum(['q8', 'fp32']).default('q8'),
  /** CPU threads for Pocket TTS. It is designed for two cores. 0 = automatic. */
  pocketThreads: z.number().int().min(0).max(32).default(2),
  /** Companions save what you tell them automatically (Claude Haiku reads each new turn). */
  autoMemory: z.boolean().default(true),
  /** Model for background memory work: extraction and conversation summaries. */
  memoryModel: ModelId.default('claude-haiku-5-5'),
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
