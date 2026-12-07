import type { MemoryItem } from '@avc/contracts';
import type { MemoryRepository } from '../../repositories/types.ts';

export interface MemoryRetriever {
  /** Memories to include in this turn for this character, within a size budget. */
  retrieve(characterId: string, query: string): MemoryItem[];
}

/**
 * Phase 1 retriever: pinned items, then keyword matches for the current message,
 * then the most important and recent items, within a character budget.
 * Scope is enforced by the repository: a character only ever sees shared
 * memories and its own. Phase 3 adds vector search and LLM-based extraction.
 */
export class SimpleMemoryRetriever implements MemoryRetriever {
  constructor(
    private readonly memories: MemoryRepository,
    private readonly budgetChars = 6000,
  ) {}

  retrieve(characterId: string, query: string): MemoryItem[] {
    const visible = this.memories.listForCharacter(characterId);
    const keywordHits = this.memories.search(['shared', `character:${characterId}`], query, 15);

    const ordered: MemoryItem[] = [];
    const seen = new Set<string>();
    const push = (item: MemoryItem) => {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        ordered.push(item);
      }
    };
    visible.filter((m) => m.pinned).forEach(push);
    keywordHits.forEach(push);
    visible.forEach(push); // already sorted by importance, then recency

    const selected: MemoryItem[] = [];
    let used = 0;
    for (const item of ordered) {
      const cost = item.statement.length + 20;
      if (used + cost > this.budgetChars) break;
      selected.push(item);
      used += cost;
    }
    return selected;
  }
}
