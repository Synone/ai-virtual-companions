import { completeChat, type LLMProvider } from '@avc/providers';
import type { Repositories } from '../../repositories/types.ts';
import { recordUsage } from './usage.ts';

/** Messages summarised per model call. */
const BATCH = 60;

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

    let summary = conversation.summary;
    let cursor = repos.conversations.cursors(conversationId).summary;
    let changed = false;
    for (;;) {
      if (options.signal?.aborted) break;
      const batch = repos.conversations
        .messagesAfter(conversationId, cursor, BATCH)
        .filter((m) => m.status !== 'error' && m.content.trim());
      if (batch.length < (options.minNew ?? 4) && !(changed && batch.length > 0)) break;

      const model = this.deps.model();
      const { text, usage } = await completeChat(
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
          maxTokens: 350,
          temperature: 0,
        },
        options.signal,
      );
      recordUsage(repos, llm, model, usage, 'memory');
      const next = text.trim();
      if (!next) break;
      summary = next;
      cursor = batch.at(-1)!.id;
      repos.conversations.setSummary(conversationId, summary, cursor);
      changed = true;
      if (batch.length < BATCH) break;
    }
    return changed ? summary : null;
  }
}

function summaryInstructions(name: string): string {
  return `You keep ${name}'s private notes about her conversations with the user, her friend. Update the summary with the new messages.

Write it as ${name}'s own notes in the second person ("You talked about…", "They told you…", "You promised to…"), at most 120 words, plain prose with no lists or headings. Keep what matters for the friendship: topics, news the user shared, how they seemed to feel, plans, questions left open, promises either of you made, and any running joke. Drop small talk. Stay factual: no guesses about the user beyond what they said.

Reply with the updated summary only.`;
}
