import type { ChatStreamEvent, Message, UsageRecord } from '@avc/contracts';
import { computeCostUsd, type ChatMessage, type LLMProvider, type TokenUsage } from '@avc/providers';
import type { Repositories } from '../../repositories/types.ts';
import type { MemoryRetriever } from '../memory/retriever.ts';
import { relationshipState, selfStatements } from '../memory/relationship.ts';
import { buildSystemBlocks, renderRecall } from './prompt.ts';

export class ConversationNotFoundError extends Error {}
export class SpendingCapReachedError extends Error {}

export interface EngineDeps {
  repos: Repositories;
  llm: LLMProvider;
  retriever: MemoryRetriever;
  defaultModel: string;
  maxReplyTokens?: number;
  /** Called after each reply that was stored (background memory work hooks in here). */
  onTurnComplete?: (conversationId: string, context: { timeZone?: string }) => void;
}

/**
 * The hub of each turn: stores the user's message, assembles persona + memories
 * + recent history, streams the reply from the LLM provider, and stores the
 * result and its cost. Interruptions (an aborted signal) keep the partial reply.
 */
export class ConversationEngine {
  constructor(private readonly deps: EngineDeps) {}

  async *reply(
    conversationId: string,
    userText: string,
    signal?: AbortSignal,
    context: { timeZone?: string } = {},
  ): AsyncGenerator<ChatStreamEvent> {
    const { repos, llm, retriever } = this.deps;
    const conversation = repos.conversations.get(conversationId);
    if (!conversation) throw new ConversationNotFoundError('Conversation not found.');
    const character = repos.characters.get(conversation.characterId);
    if (!character) throw new ConversationNotFoundError('Character not found.');

    const settings = repos.settings.getSettings();
    if (llm.name !== 'fake' && settings.monthlyCapUsd > 0) {
      const spent = repos.usage.monthTotals(currentMonth()).costUsd;
      if (spent >= settings.monthlyCapUsd) {
        throw new SpendingCapReachedError(
          `This month's spending cap of $${settings.monthlyCapUsd.toFixed(2)} has been reached. Raise it in Settings to keep talking.`,
        );
      }
    }

    const userMessage = repos.conversations.addMessage({ conversationId, role: 'user', content: userText });
    if (conversation.title === NEW_CONVERSATION_TITLE) {
      repos.conversations.rename(conversationId, titleFrom(userText));
    }
    yield { type: 'user_message', message: userMessage };

    const model = character.card.model ?? settings.defaultModel ?? this.deps.defaultModel;
    const { core, relevant } = await retriever.retrieve(character.id, userText);
    const window = repos.conversations.recentMessages(conversationId, settings.recentMessageWindow + 1);
    const trimmed = window.length > settings.recentMessageWindow;
    const history = toChatHistory(trimmed ? window.slice(1) : window);
    if (relevant.length && history.at(-1)?.role === 'user') {
      const last = history.at(-1)!;
      last.content = `${renderRecall(relevant)}\n\n${last.content}`;
    }
    const memories = [...core, ...relevant];

    let text = '';
    let usage: TokenUsage | null = null;
    let failure: string | null = null;

    try {
      const stream = llm.streamChat(
        {
          model,
          system: buildSystemBlocks({
            card: character.card,
            profile: repos.settings.getProfile(),
            memories: core,
            mode: conversation.mode,
            userTimeZone: context.timeZone,
            relationship: relationshipState(repos, character, conversationId),
            selfStatements: selfStatements(repos, character.id),
            earlierInConversation: trimmed ? conversation.summary : null,
          }),
          messages: history,
          cacheHistoryThrough: history.length >= 2 ? history.length - 2 : undefined,
          maxTokens: this.deps.maxReplyTokens ?? 1200,
        },
        signal,
      );
      for await (const chunk of stream) {
        if (chunk.type === 'text') {
          text += chunk.text;
          yield { type: 'delta', text: chunk.text };
        } else {
          usage = chunk.usage;
          if (chunk.stopReason === 'refusal') {
            failure = text.trim()
              ? null
              : "Claude declined to answer that one (its safety check stepped in). Try saying it another way.";
          } else if (chunk.stopReason === 'max_tokens' && !text.trim()) {
            failure = 'The reply ran out of space before any text. Try again.';
          }
        }
      }
    } catch (error) {
      if (!signal?.aborted) failure = describeError(error);
    }

    const interrupted = signal?.aborted === true;
    const status = failure ? 'error' : interrupted ? 'interrupted' : 'complete';
    let assistant: Message | null = null;
    if (text.trim().length > 0 || status === 'complete') {
      assistant = repos.conversations.addMessage({
        conversationId,
        role: 'assistant',
        content: text.trim(),
        status,
        model,
      });
    }
    repos.conversations.touch(conversationId);
    if (memories.length) repos.memories.markUsed(memories.map((m) => m.id));

    let usageRecord: UsageRecord | null = null;
    if (usage) {
      usageRecord = repos.usage.record({
        messageId: assistant?.id ?? null,
        provider: llm.name,
        model,
        purpose: 'reply',
        ...usage,
        costUsd: llm.name === 'fake' ? 0 : computeCostUsd(model, usage),
      });
    }

    if (assistant && !failure) this.deps.onTurnComplete?.(conversationId, context);

    if (failure) {
      yield { type: 'error', error: failure };
    } else if (assistant) {
      yield { type: 'done', message: assistant, usage: usageRecord };
    }
  }
}

/**
 * Converts stored messages into the alternating user/assistant history the API
 * expects: skips failed or empty replies, merges consecutive same-role messages,
 * and makes sure the history starts with the user.
 */
export function toChatHistory(messages: Message[]): ChatMessage[] {
  const history: ChatMessage[] = [];
  for (const m of messages) {
    if (m.status === 'error' || m.content.trim() === '') continue;
    const content = m.status === 'interrupted' ? `${m.content} [the user interrupted here]` : m.content;
    const last = history.at(-1);
    if (last && last.role === m.role) last.content += `\n\n${content}`;
    else history.push({ role: m.role, content });
  }
  while (history[0]?.role === 'assistant') history.shift();
  return history;
}

export const currentMonth = (date = new Date()) => date.toISOString().slice(0, 7);

export const NEW_CONVERSATION_TITLE = 'New conversation';

function titleFrom(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > 60 ? `${oneLine.slice(0, 57)}…` : oneLine;
}

function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/401|authentication|api key/i.test(message)) {
    return 'Claude rejected the API key. Check ANTHROPIC_API_KEY in your .env file.';
  }
  if (/429|rate/i.test(message)) return 'Claude is rate-limiting requests right now. Try again in a moment.';
  if (/ENOTFOUND|ECONNREFUSED|network|fetch failed/i.test(message)) {
    return 'Could not reach Claude. Check your internet connection.';
  }
  return `The reply failed: ${message}`;
}
