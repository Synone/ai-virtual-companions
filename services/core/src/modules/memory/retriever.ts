import { RELATIONSHIP_CATEGORIES, type MemoryItem, type MemoryScope } from '@avc/contracts';
import type { MemoryRepository } from '../../repositories/types.ts';
import type { MemorySearchIndex } from './search.ts';

export interface RetrievedMemories {
  /**
   * Always in context and stable between turns (so the prompt cache holds):
   * pinned and most important facts, or every fact while they all fit.
   */
  core: MemoryItem[];
  /** Picked for this message when there are more facts than fit; empty otherwise. */
  relevant: MemoryItem[];
}

export interface MemoryRetriever {
  /** Facts about the user for this turn, for this character only, within a size budget. */
  retrieve(characterId: string, query: string): Promise<RetrievedMemories>;
}

export interface RetrieverOptions {
  /** Characters of memory text per turn (~4 characters per token; 6000 ≈ 1,500 tokens). */
  budgetChars?: number;
  /** Share of the budget for the stable core once facts no longer all fit. */
  coreShare?: number;
}

const isFact = (m: MemoryItem) => !(RELATIONSHIP_CATEGORIES as readonly string[]).includes(m.category);
const cost = (m: MemoryItem) => m.statement.length + 20;

/**
 * Hybrid retrieval (vector similarity + keyword match + importance + recency).
 * Scope is enforced by the repository: a character only ever sees the shared
 * profile and its own memories. Relationship items (threads, moments, the
 * character's own statements) are handled by the relationship block instead.
 */
export class HybridMemoryRetriever implements MemoryRetriever {
  private readonly budget: number;
  private readonly coreShare: number;

  constructor(
    private readonly memories: MemoryRepository,
    private readonly index: MemorySearchIndex | null,
    options: RetrieverOptions = {},
  ) {
    this.budget = options.budgetChars ?? 6000;
    this.coreShare = options.coreShare ?? 0.6;
  }

  async retrieve(characterId: string, query: string): Promise<RetrievedMemories> {
    const facts = this.memories.listForCharacter(characterId).filter(isFact);
    const total = facts.reduce((n, m) => n + cost(m), 0);
    if (total <= this.budget) return { core: facts, relevant: [] };

    // Stable core: pinned first, then importance, then the oldest (so it rarely changes).
    const core = take(
      [...facts].sort(
        (a, b) => Number(b.pinned) - Number(a.pinned) || b.importance - a.importance || a.createdAt.localeCompare(b.createdAt),
      ),
      this.budget * this.coreShare,
      (m) => m.pinned || m.importance >= 4,
    );
    const inCore = new Set(core.map((m) => m.id));
    const rest = facts.filter((m) => !inCore.has(m.id));

    const scopes: MemoryScope[] = ['shared', `character:${characterId}`];
    const similarity = this.index ? await this.index.similarities(scopes, query) : new Map<string, number>();
    const keywordHits = this.memories.search(scopes, query, 30);
    const keywordRank = new Map(keywordHits.map((m, i) => [m.id, 1 - i / Math.max(1, keywordHits.length)]));
    const now = Date.now();
    const score = (m: MemoryItem) => {
      const ageDays = (now - Date.parse(m.lastUsedAt ?? m.updatedAt)) / 86_400_000;
      return (
        0.55 * (similarity.get(m.id) ?? 0) +
        0.25 * (keywordRank.get(m.id) ?? 0) +
        0.12 * (m.importance / 5) +
        0.08 * Math.exp(-ageDays / 30)
      );
    };
    const relevant = take(
      rest.map((m) => ({ m, s: score(m) })).sort((a, b) => b.s - a.s).map((x) => x.m),
      this.budget - core.reduce((n, m) => n + cost(m), 0),
    );
    return { core, relevant };
  }
}

/** Takes items in order while they fit, stopping at the first item that doesn't qualify. */
function take(items: MemoryItem[], budget: number, qualifies: (m: MemoryItem) => boolean = () => true): MemoryItem[] {
  const out: MemoryItem[] = [];
  let used = 0;
  for (const m of items) {
    if (!qualifies(m)) break;
    if (used + cost(m) > budget) continue;
    out.push(m);
    used += cost(m);
  }
  return out;
}
