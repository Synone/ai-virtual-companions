import { completeChat, type LLMProvider } from '@avc/providers';
import type { Repositories } from '../../repositories/types.ts';
import { recordUsage } from './usage.ts';

/** Messages summarised per model call. */
const BATCH = 60;
/**
 * Bump when the instructions change: summaries made with an older version are
 * rewritten from the start the next time the conversation is summarised.
 */
const SUMMARY_VERSION = 2;

export interface SummarizerDeps {
  repos: Repositories;
  llm: LLMProvider;
  model: () => string;
}

/**
 * Episodic memory: a short, rolling summary of each conversation, written from
 * the character's point of view. Used for "last time we talked about…" and to
 * keep long conversations coherent once early messages leave the prompt window.
 */
export class SessionSummarizer {
  constructor(private readonly deps: SummarizerDeps) {}

  /**
   * Updates the summary when at least `minNew` messages arrived since the last one.
   * Returns the new summary, or null when nothing changed.
   */
  async summarize(conversationId: string, options: { minNew?: number; signal?: AbortSignal } = {}): Promise<string | null> {
    const { repos, llm } = this.deps;
    const conversation = repos.conversations.get(conversationId);
    if (!conversation) return null;
    const character = repos.characters.get(conversation.characterId);
    if (!character) return null;
    const name = character.card.name;

    const stored = parseCursor(repos.conversations.cursors(conversationId).summary);
    const current = stored.version === SUMMARY_VERSION;
    let summary = current ? conversation.summary : null;
    let cursor = current ? stored.messageId : null;
    let changed = false;
    for (;;) {
      if (options.signal?.aborted) break;
      const batch = repos.conversations
        .messagesAfter(conversationId, cursor, BATCH)
        .filter((m) => m.status !== 'error' && m.content.trim());
      if (batch.length < (options.minNew ?? 4) && !(changed && batch.length > 0)) break;

      const model = this.deps.model();
      const { text, usage, stopReason } = await completeChat(
        llm,
        {
          model,
          system: [{ text: summaryInstructions(name), cache: true }],
          messages: [
            {
              role: 'user',
              content: [
                summary ? `Summary so far:\n${summary}\n` : 'There is no summary yet.\n',
                `New messages (${new Date(batch[0]!.createdAt).toDateString()}):`,
                ...batch.map((m) => `${m.role === 'user' ? 'User' : name}: ${m.content}`),
              ].join('\n'),
            },
          ],
          maxTokens: 1200,
        },
        options.signal,
      );
      recordUsage(repos, llm, model, usage, 'memory');
      const next = text.trim();
      // A refusal or an empty answer leaves the previous notes in place; the cursor stays, so it is retried later.
      if (!next || stopReason === 'refusal') break;
      summary = next;
      cursor = batch.at(-1)!.id;
      repos.conversations.setSummary(conversationId, summary, `v${SUMMARY_VERSION}:${cursor}`);
      changed = true;
      if (batch.length < BATCH) break;
    }
    return changed ? summary : null;
  }
}

/** Cursors are stored as "v2:<message id>"; older, unversioned ones count as version 1. */
function parseCursor(raw: string | null): { version: number; messageId: string | null } {
  if (!raw) return { version: SUMMARY_VERSION, messageId: null };
  const match = /^v(\d+):(.+)$/.exec(raw);
  return match ? { version: Number(match[1]), messageId: match[2]! } : { version: 1, messageId: raw };
}

function summaryInstructions(name: string): string {
  return `You keep ${name}'s private notes about her conversations with the user, her friend. Update the notes with the new messages.

Point of view: the notes are written to ${name}. Call ${name} "you" and call the user "they" (or by their name if they have said it). Never write "I". Example: "You talked about rainy evenings in London. They said it is warm and sunny where they live, and you told them about your favourite café near Columbia Road. They seemed relaxed and curious."

Keep what matters for the friendship: topics, news they shared, how they seemed to feel, plans, questions left open, promises either of you made, and any running joke. Drop small talk and details of your own descriptions. Stay factual: nothing about them beyond what they said.

At most 100 words of plain prose in complete sentences, no lists or headings. Reply with the updated notes only.`;
}
