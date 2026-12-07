import type { Character, MemoryItem, RelationshipState } from '@avc/contracts';
import type { Repositories } from '../../repositories/types.ts';

/** How a character's relationship with the user stands: built from conversations and memories. */
export function relationshipState(repos: Repositories, character: Character, currentConversationId?: string): RelationshipState {
  const stats = repos.conversations.stats(character.id);
  const own = repos.memories.listByScope(`character:${character.id}`);
  const byNewest = (a: MemoryItem, b: MemoryItem) => b.createdAt.localeCompare(a.createdAt);
  const recentSessions = repos.conversations
    .listByCharacter(character.id, 8)
    .filter((c) => c.id !== currentConversationId && c.summary)
    .slice(0, 3)
    .reverse()
    .map((c) => ({ conversationId: c.id, title: c.title, summary: c.summary!, date: c.updatedAt }));
  return {
    characterId: character.id,
    stage: character.card.relationship.stage,
    firstTalkedAt: stats.firstStartedAt,
    conversationCount: stats.conversations,
    messageCount: stats.messages,
    openThreads: own.filter((m) => m.category === 'thread').sort(byNewest).slice(0, 8),
    moments: own.filter((m) => m.category === 'moment').sort(byNewest).slice(0, 8),
    recentSessions,
  };
}

/** Things the character said about her own life, newest first. */
export function selfStatements(repos: Repositories, characterId: string, limit = 12): MemoryItem[] {
  return repos.memories
    .listByScope(`character:${characterId}`)
    .filter((m) => m.category === 'self')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}
