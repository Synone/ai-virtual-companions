/**
 * The LLM provider contract. The conversation engine only ever talks to this
 * interface, so swapping Claude models (or vendors) never touches app logic.
 */

export interface SystemBlock {
  text: string;
  /**
   * Mark stable blocks (persona, long-lived memories) as cacheable so repeated
   * turns are billed at the much cheaper cache-hit rate.
   */
  cache?: boolean;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  model: string;
  system: SystemBlock[];
  messages: ChatMessage[];
  /**
   * Output limit. On Claude 5.5 models it includes any thinking, so leave room:
   * a small limit can end the response before any text.
   */
  maxTokens: number;
  /**
   * How much the model may think before answering (Claude 5.5 "effort").
   * Defaults to "low": conversation and extraction don't need deliberate reasoning,
   * and less thinking means faster replies and lower cost.
   */
  effort?: 'low' | 'medium' | 'high';
  /**
   * Index into `messages` after which the history is stable and can be cached.
   * Usually the second-to-last message.
   */
  cacheHistoryThrough?: number;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export type ChatChunk =
  | { type: 'text'; text: string }
  | { type: 'done'; usage: TokenUsage; stopReason: string | null };

export interface LLMProvider {
  /** Short identifier stored with usage records, e.g. "claude" or "fake". */
  readonly name: string;
  /** False when the provider can't be used (for example, no API key). */
  isReady(): boolean;
  /** Streams the reply. Aborting the signal stops generation (used for interruptions). */
  streamChat(request: ChatRequest, signal?: AbortSignal): AsyncIterable<ChatChunk>;
}

export const emptyUsage = (): TokenUsage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
});

/** Runs a request to completion and returns the whole text (for background jobs). */
export async function completeChat(
  llm: LLMProvider,
  request: ChatRequest,
  signal?: AbortSignal,
): Promise<{ text: string; usage: TokenUsage; stopReason: string | null }> {
  let text = '';
  let usage = emptyUsage();
  let stopReason: string | null = null;
  for await (const chunk of llm.streamChat(request, signal)) {
    if (chunk.type === 'text') text += chunk.text;
    else {
      usage = chunk.usage;
      stopReason = chunk.stopReason;
    }
  }
  return { text, usage, stopReason };
}
