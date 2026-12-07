import type { MemoryItem, MemoryScope } from '@avc/contracts';
import { cosine, type SearchEmbeddingProvider } from '@avc/providers';
import type { MemoryRepository } from '../../repositories/types.ts';

/**
 * Vector side of memory search. Vectors are derived data: computed locally
 * from each statement, stored next to it, and recomputed when the statement
 * or the model changes. If the model can't load, search falls back to keywords.
 */
export class MemorySearchIndex {
  private syncing: Promise<void> | null = null;

  constructor(
    private readonly memories: MemoryRepository,
    readonly embeddings: SearchEmbeddingProvider | null,
  ) {}

  /** Computes missing vectors in the background (batches of 32). */
  sync(): Promise<void> {
    if (!this.embeddings) return Promise.resolve();
    this.syncing ??= (async () => {
      const provider = this.embeddings!;
      try {
        for (;;) {
          const batch = this.memories.needingEmbedding(provider.model, 32);
          if (batch.length === 0) break;
          const vectors = await provider.embed(batch.map((m) => m.statement));
          batch.forEach((m, i) => this.memories.saveEmbedding(m.id, provider.model, m.statement, vectors[i]!));
        }
      } finally {
        this.syncing = null;
      }
    })();
    return this.syncing;
  }

  /**
   * Similarity of the query to each memory in these scopes (0–1), or an empty
   * map when vectors aren't available yet.
   */
  async similarities(scopes: MemoryScope[], query: string): Promise<Map<string, number>> {
    const scores = new Map<string, number>();
    if (!this.embeddings || !query.trim()) return scores;
    // Never make a reply wait for the model download or a big re-index: use what is ready now.
    void this.sync().catch(() => undefined);
    if (!this.embeddings.isReady()) return scores;
    try {
      const q = await this.embeddings.embedQuery(query);
      for (const { id, vector } of this.memories.embeddings(scopes, this.embeddings.model)) {
        scores.set(id, Math.max(0, cosine(q, vector)));
      }
    } catch {
      // Model not available (offline first run, load error): keyword search still works.
    }
    return scores;
  }
}

export type { MemoryItem };
