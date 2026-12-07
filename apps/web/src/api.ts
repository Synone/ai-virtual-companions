import type {
  AppSettings,
  Character,
  CharacterCard,
  ChatStreamEvent,
  Conversation,
  ConversationMode,
  MemoryActivity,
  MemoryCategory,
  MemoryItem,
  MemoryScope,
  MemorySource,
  RelationshipState,
  Message,
  SystemStatus,
  UsageSummary,
  UserProfile,
  VoiceEngine,
  VoiceList,
  VoiceStatus,
} from '@avc/contracts';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      message = (await res.json()).error ?? message;
    } catch {
      /* not JSON */
    }
    throw new ApiError(message, res.status);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

export const api = {
  status: () => request<SystemStatus>('GET', '/api/status'),

  characters: () => request<Character[]>('GET', '/api/characters'),
  character: (id: string) => request<Character>('GET', `/api/characters/${id}`),
  createCharacter: (card: CharacterCard) => request<Character>('POST', '/api/characters', card),
  updateCharacter: (id: string, card: CharacterCard) => request<Character>('PUT', `/api/characters/${id}`, card),
  deleteCharacter: (id: string) => request<void>('DELETE', `/api/characters/${id}`),

  conversations: (characterId: string) => request<Conversation[]>('GET', `/api/characters/${characterId}/conversations`),
  createConversation: (characterId: string, mode: ConversationMode = 'casual') =>
    request<Conversation>('POST', '/api/conversations', { characterId, mode }),
  conversation: (id: string) =>
    request<{ conversation: Conversation; messages: Message[] }>('GET', `/api/conversations/${id}`),

  searchHistory: (q: string) =>
    request<Array<Message & { characterId: string }>>('GET', `/api/history/search?q=${encodeURIComponent(q)}`),

  memories: (scope: MemoryScope, includeInactive = false) =>
    request<MemoryItem[]>('GET', `/api/memories?scope=${encodeURIComponent(scope)}&includeInactive=${includeInactive}`),
  createMemory: (input: { scope: MemoryScope; category: MemoryCategory; statement: string; importance?: number }) =>
    request<MemoryItem>('POST', '/api/memories', input),
  updateMemory: (id: string, patch: Partial<Pick<MemoryItem, 'scope' | 'category' | 'statement' | 'importance' | 'pinned'>>) =>
    request<MemoryItem>('PATCH', `/api/memories/${id}`, patch),
  correctMemory: (id: string, statement: string) =>
    request<MemoryItem>('POST', `/api/memories/${id}/correct`, { statement }),
  deleteMemory: (id: string) => request<void>('DELETE', `/api/memories/${id}`),
  memorySources: (id: string) => request<MemorySource[]>('GET', `/api/memories/${id}/sources`),
  memoryActivity: () => request<MemoryActivity>('GET', '/api/memory/activity'),
  relationship: (characterId: string) => request<RelationshipState>('GET', `/api/characters/${characterId}/relationship`),
  learnFromHistory: (characterId: string) => request<MemoryActivity>('POST', `/api/characters/${characterId}/learn`),

  profile: () => request<UserProfile>('GET', '/api/profile'),
  saveProfile: (profile: UserProfile) => request<UserProfile>('PUT', '/api/profile', profile),
  settings: () => request<AppSettings>('GET', '/api/settings'),
  saveSettings: (settings: AppSettings) => request<AppSettings>('PUT', '/api/settings', settings),
  usage: () => request<UsageSummary>('GET', '/api/usage'),

  backups: () => request<Array<{ name: string; sizeBytes: number; createdAt: string }>>('GET', '/api/data/backups'),
  createBackup: () => request<{ name: string }>('POST', '/api/data/backups'),
  importData: (bundle: unknown) => request<{ imported: Record<string, number> }>('POST', '/api/data/import', bundle),
  voiceStatus: (engine: VoiceEngine = 'kokoro') => request<VoiceStatus>('GET', `/api/voice/status?engine=${engine}`),
  /** Starts loading an engine in the background (Pocket TTS downloads on first use). */
  voiceWarmup: (engine: VoiceEngine) => request<VoiceStatus>('POST', '/api/voice/warmup', { engine }),
  voices: () => request<VoiceList[]>('GET', '/api/voice/voices'),
  exportUrl: '/api/data/export',
};

/**
 * Sends a message and calls `onEvent` for each streamed event.
 * Aborting `signal` interrupts the reply; the server keeps the partial text.
 */
export async function streamMessage(
  conversationId: string,
  content: string,
  onEvent: (event: ChatStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const res = await fetch(`/api/conversations/${conversationId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, timeZone }),
    signal,
  });
  if (!res.ok || !res.body) {
    let message = `${res.status} ${res.statusText}`;
    try {
      message = (await res.json()).error ?? message;
    } catch {
      /* not JSON */
    }
    throw new ApiError(message, res.status);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary: number;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const chunk = buffer.slice(0, boundary).trim();
        buffer = buffer.slice(boundary + 2);
        if (chunk.startsWith('data: ')) onEvent(JSON.parse(chunk.slice(6)) as ChatStreamEvent);
      }
    }
  } catch (error) {
    if ((error as Error).name !== 'AbortError') throw error;
  }
}
