import { describe, expect, it } from 'vitest';
import { ClaudeProvider, FakeProvider, computeCostUsd, type ChatChunk } from '../src/index.ts';

async function collect(iter: AsyncIterable<ChatChunk>) {
  const chunks: ChatChunk[] = [];
  for await (const c of iter) chunks.push(c);
  return chunks;
}

describe('computeCostUsd', () => {
  it('prices Haiku 5.5 tokens including cache reads and writes', () => {
    const cost = computeCostUsd('claude-haiku-5-5', {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      cacheReadTokens: 1_000_000,
      cacheWriteTokens: 1_000_000,
    });
    expect(cost).toBeCloseTo(0.1 + 0.5 + 0.01 + 0.125, 6);
  });

  it('returns 0 for unknown models', () => {
    expect(
      computeCostUsd('fake', { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 }),
    ).toBe(0);
  });
});

describe('FakeProvider', () => {
  it('streams the reply and finishes with usage', async () => {
    const provider = new FakeProvider({ reply: 'Hello there, friend.' });
    const chunks = await collect(
      provider.streamChat({ model: 'x', system: [], messages: [{ role: 'user', content: 'hi' }], maxTokens: 10 }),
    );
    const text = chunks.filter((c) => c.type === 'text').map((c) => (c as { text: string }).text).join('');
    expect(text).toBe('Hello there, friend.');
    expect(chunks.at(-1)?.type).toBe('done');
  });

  it('stops early when aborted', async () => {
    const controller = new AbortController();
    const provider = new FakeProvider({ reply: 'one two three four five' });
    const seen: string[] = [];
    for await (const c of provider.streamChat(
      { model: 'x', system: [], messages: [], maxTokens: 10 },
      controller.signal,
    )) {
      if (c.type === 'text') {
        seen.push(c.text);
        if (seen.length === 2) controller.abort();
      }
    }
    expect(seen.join('')).toBe('one ');
  });
});

describe('ClaudeProvider', () => {
  it('is not ready without an API key', () => {
    expect(new ClaudeProvider({ apiKey: undefined }).isReady()).toBe(false);
  });

  it('sends cache breakpoints and maps the stream and usage', async () => {
    let captured: any;
    const fakeClient = {
      messages: {
        stream(params: any) {
          captured = params;
          const events = [
            { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi ' } },
            { type: 'content_block_delta', delta: { type: 'text_delta', text: 'you.' } },
          ];
          return {
            async *[Symbol.asyncIterator]() {
              yield* events;
            },
            async finalMessage() {
              return {
                stop_reason: 'end_turn',
                usage: {
                  input_tokens: 12,
                  output_tokens: 3,
                  cache_read_input_tokens: 100,
                  cache_creation_input_tokens: 5,
                },
              };
            },
          };
        },
      },
    } as any;

    const provider = new ClaudeProvider({ apiKey: undefined, client: fakeClient });
    const chunks = await collect(
      provider.streamChat({
        model: 'claude-haiku-5-5',
        system: [
          { text: 'persona', cache: true },
          { text: 'dynamic context' },
        ],
        messages: [
          { role: 'user', content: 'a' },
          { role: 'assistant', content: 'b' },
          { role: 'user', content: 'c' },
        ],
        cacheHistoryThrough: 1,
        maxTokens: 100,
      }),
    );

    expect(captured.system[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(captured.system[1].cache_control).toBeUndefined();
    expect(captured.messages[1].content[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(captured.messages[2].content).toBe('c');
    expect(chunks.map((c) => (c.type === 'text' ? c.text : '')).join('')).toBe('Hi you.');
    expect(chunks.at(-1)).toEqual({
      type: 'done',
      stopReason: 'end_turn',
      usage: { inputTokens: 12, outputTokens: 3, cacheReadTokens: 100, cacheWriteTokens: 5 },
    });
  });
});
