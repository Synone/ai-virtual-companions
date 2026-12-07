import type { MemoryActivity } from '@avc/contracts';
import type { LLMProvider } from '@avc/providers';
import type { Repositories } from '../../repositories/types.ts';
import { MemoryExtractor, type ExtractionResult } from './extractor.ts';
import type { MemorySearchIndex } from './search.ts';
import { SessionSummarizer } from './summarizer.ts';
import { overSpendingCap } from './usage.ts';

export interface MemoryWorkerOptions {
  repos: Repositories;
  llm: LLMProvider;
  index: MemorySearchIndex | null;
  /** Summarise a conversation this long after its last message (ms). */
  idleSummaryMs?: number;
  /** Roll the summary of a running conversation every this many new messages. */
  rollingSummaryEvery?: number;
}

/**
 * Runs memory work in the background, one job at a time, after the reply has
 * been sent (so it never slows a conversation down):
 *  - after each turn: extract memories from the new messages;
 *  - every ~16 messages, and when a conversation goes quiet or a new one starts:
 *    update the conversation's summary;
 *  - on request: read past conversations ("learn from past conversations").
 * It pauses when the monthly spending cap is reached and records failures for the UI.
 */
export class MemoryWorker {
  readonly extractor: MemoryExtractor;
  readonly summarizer: SessionSummarizer;
  private queue: Promise<unknown> = Promise.resolve();
  private pending = 0;
  private lastError: string | null = null;
  private lastRunAt: string | null = null;
  private idleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly idleSummaryMs: number;
  private readonly rollingEvery: number;

  constructor(private readonly options: MemoryWorkerOptions) {
    const model = () => options.repos.settings.getSettings().memoryModel;
    this.extractor = new MemoryExtractor({ repos: options.repos, llm: options.llm, model });
    this.summarizer = new SessionSummarizer({ repos: options.repos, llm: options.llm, model });
    this.idleSummaryMs = options.idleSummaryMs ?? 10 * 60_000;
    this.rollingEvery = options.rollingSummaryEvery ?? 16;
  }

  private get enabled(): boolean {
    return this.options.repos.settings.getSettings().autoMemory;
  }

  /** Call after each finished reply. */
  afterTurn(conversationId: string, context: { timeZone?: string } = {}): Promise<ExtractionResult | null> {
    if (!this.enabled) return Promise.resolve(null);
    this.scheduleIdleSummary(conversationId);
    return this.enqueue(async () => {
      const result = await this.extractor.process(conversationId, { timeZone: context.timeZone });
      await this.summarizer.summarize(conversationId, { minNew: this.rollingEvery });
      if (result.added.length || result.updated.length) void this.options.index?.sync().catch(() => undefined);
      return result;
    });
  }

  /** Call when a new conversation starts: the character's earlier conversations get their final summary. */
  conversationStarted(characterId: string, newConversationId: string): Promise<void> {
    if (!this.enabled) return Promise.resolve();
    const others = this.options.repos.conversations
      .listByCharacter(characterId, 5)
      .filter((c) => c.id !== newConversationId);
    return this.enqueue(async () => {
      for (const c of others) {
        await this.extractor.process(c.id);
        await this.summarizer.summarize(c.id, { minNew: 2 });
      }
    }).then(() => undefined);
  }

  /**
   * Reads every conversation with this character that memory hasn't read yet, from the
   * beginning (`again`: re-reads all of them; known facts are skipped). Runs even if
   * automatic memory is off.
   */
  learnFromHistory(characterId: string, options: { again?: boolean } = {}): Promise<ExtractionResult> {
    const conversations = this.options.repos.conversations.listByCharacter(characterId, 500).reverse();
    return this.enqueue(async () => {
      const total: ExtractionResult = { added: [], updated: [], resolved: [], read: 0, dropped: [] };
      for (const c of conversations) {
        const fromStart = this.options.repos.conversations.cursors(c.id).memory === null;
        const r = await this.extractor.process(c.id, { fromStart, again: options.again });
        total.added.push(...r.added);
        total.updated.push(...r.updated);
        total.resolved.push(...r.resolved);
        total.dropped.push(...r.dropped);
        total.read += r.read;
        await this.summarizer.summarize(c.id, { minNew: 2 });
      }
      void this.options.index?.sync().catch(() => undefined);
      return total;
    });
  }

  activity(): MemoryActivity {
    const embeddings = this.options.index?.embeddings as
      | { state?: MemoryActivity['search']['state']; progress?: number | null; error?: string | null }
      | null
      | undefined;
    return {
      autoMemory: this.enabled,
      search: embeddings
        ? { state: embeddings.state ?? 'ready', progress: embeddings.progress ?? null, error: embeddings.error ?? null }
        : { state: 'disabled', progress: null, error: null },
      pending: this.pending,
      lastError: this.lastError,
      lastRunAt: this.lastRunAt,
    };
  }

  /** Resolves when all queued work has finished (used by tests and shutdown). */
  idle(): Promise<void> {
    return this.queue.then(() => undefined);
  }

  stop(): void {
    for (const t of this.idleTimers.values()) clearTimeout(t);
    this.idleTimers.clear();
  }

  private scheduleIdleSummary(conversationId: string) {
    clearTimeout(this.idleTimers.get(conversationId));
    const timer = setTimeout(() => {
      this.idleTimers.delete(conversationId);
      if (this.enabled) void this.enqueue(() => this.summarizer.summarize(conversationId, { minNew: 2 }));
    }, this.idleSummaryMs);
    timer.unref?.();
    this.idleTimers.set(conversationId, timer);
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    this.pending++;
    const run = this.queue.then(async () => {
      try {
        if (overSpendingCap(this.options.repos, this.options.llm)) {
          throw new Error("Memory paused: this month's spending cap has been reached.");
        }
        const result = await job();
        this.lastError = null;
        return result;
      } catch (error) {
        this.lastError = error instanceof Error ? error.message : String(error);
        throw error;
      } finally {
        this.pending--;
        this.lastRunAt = new Date().toISOString();
      }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}
