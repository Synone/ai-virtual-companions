import Anthropic from '@anthropic-ai/sdk';
import type { ChatChunk, ChatRequest, LLMProvider, TokenUsage } from './types.ts';

export interface ClaudeProviderOptions {
  apiKey: string | undefined;
  /** Injected for tests; defaults to the official SDK client. */
  client?: Pick<Anthropic, 'messages'>;
}

/**
 * Claude via the Anthropic Messages API, with streaming and prompt caching.
 * Docs: https://platform.claude.com/docs
 */
export class ClaudeProvider implements LLMProvider {
  readonly name = 'claude';
  private readonly client: Pick<Anthropic, 'messages'> | null;

  constructor(options: ClaudeProviderOptions) {
    if (options.client) {
      this.client = options.client;
    } else if (options.apiKey) {
      this.client = new Anthropic({ apiKey: options.apiKey });
    } else {
      this.client = null;
    }
  }

  isReady(): boolean {
    return this.client !== null;
  }

  async *streamChat(request: ChatRequest, signal?: AbortSignal): AsyncIterable<ChatChunk> {
    if (!this.client) {
      throw new Error('Claude is not configured: set ANTHROPIC_API_KEY in your .env file.');
    }

    const system = request.system.map((block, index) => {
      const isLastCacheable =
        block.cache && !request.system.slice(index + 1).some((b) => b.cache);
      return {
        type: 'text' as const,
        text: block.text,
        ...(isLastCacheable ? { cache_control: { type: 'ephemeral' as const } } : {}),
      };
    });

    const messages = request.messages.map((message, index) => {
      if (request.cacheHistoryThrough === index) {
        return {
          role: message.role,
          content: [
            { type: 'text' as const, text: message.content, cache_control: { type: 'ephemeral' as const } },
          ],
        };
      }
      return { role: message.role, content: message.content };
    });

    const stream = this.client.messages.stream(
      {
        model: request.model,
        max_tokens: request.maxTokens,
        ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
        system,
        messages,
      },
      { signal },
    );

    for await (const event of stream) {
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        yield { type: 'text', text: event.delta.text };
      }
    }

    const final = await stream.finalMessage();
    const usage: TokenUsage = {
      inputTokens: final.usage.input_tokens ?? 0,
      outputTokens: final.usage.output_tokens ?? 0,
      cacheReadTokens: final.usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: final.usage.cache_creation_input_tokens ?? 0,
    };
    yield { type: 'done', usage, stopReason: final.stop_reason ?? null };
  }
}
