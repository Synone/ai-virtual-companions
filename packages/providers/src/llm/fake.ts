import type { ChatChunk, ChatRequest, LLMProvider } from './types.ts';

export interface FakeProviderOptions {
  /** Fixed reply, or a function of the request. Defaults to an echo-style reply. */
  reply?: string | ((request: ChatRequest) => string);
  /** Delay between streamed words in ms (0 in tests). */
  delayMs?: number;
}

/**
 * A free, offline provider for development and tests. It streams a canned
 * reply word by word and reports token usage roughly like a real model.
 */
export class FakeProvider implements LLMProvider {
  readonly name: string = 'fake';
  constructor(private readonly options: FakeProviderOptions = {}) {}

  isReady(): boolean {
    return true;
  }

  async *streamChat(request: ChatRequest, signal?: AbortSignal): AsyncIterable<ChatChunk> {
    const reply = this.buildReply(request);
    const words = reply.split(/(\s+)/).filter((w) => w.length > 0);
    for (const word of words) {
      if (signal?.aborted) break;
      if (this.options.delayMs) await sleep(this.options.delayMs);
      yield { type: 'text', text: word };
    }
    const inputChars =
      request.system.reduce((n, b) => n + b.text.length, 0) +
      request.messages.reduce((n, m) => n + m.content.length, 0);
    yield {
      type: 'done',
      usage: {
        inputTokens: Math.ceil(inputChars / 4),
        outputTokens: Math.ceil(reply.length / 4),
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      stopReason: signal?.aborted ? 'aborted' : 'end_turn',
    };
  }

  private buildReply(request: ChatRequest): string {
    const { reply } = this.options;
    if (typeof reply === 'function') return reply(request);
    if (typeof reply === 'string') return reply;
    const last = request.messages.at(-1)?.content ?? '';
    return (
      `(Offline test mode, no API key set.) You said: "${truncate(last, 120)}". ` +
      'Add your Anthropic API key to .env to talk to the real character.'
    );
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
