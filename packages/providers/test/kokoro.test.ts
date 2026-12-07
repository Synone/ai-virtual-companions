import { describe, expect, it } from 'vitest';
import { KokoroProvider, type SpeechChunk } from '../src/index.ts';

async function collect(iter: AsyncIterable<SpeechChunk>) {
  const out: SpeechChunk[] = [];
  for await (const c of iter) out.push(c);
  return out;
}

describe('KokoroProvider', () => {
  it('loads once, reports progress, and returns WAV audio', async () => {
    let loads = 0;
    const tts = new KokoroProvider({
      cacheDir: '/x',
      loader: async (onProgress) => {
        loads++;
        onProgress(42.4);
        return { generate: async (t) => ({ toWav: () => new TextEncoder().encode(t).buffer, sampling_rate: 24000 }) };
      },
    });
    expect(tts.state).toBe('idle');
    const [a] = await collect(tts.synthesize('Hello', 'bf_emma'));
    await collect(tts.synthesize('Again', 'bf_emma'));
    expect(loads).toBe(1);
    expect(tts.isReady()).toBe(true);
    expect(tts.progress).toBe(100);
    expect(a!.format).toBe('wav');
    expect(new TextDecoder().decode(a!.audio)).toBe('Hello');
  });

  it('runs one synthesis at a time, in request order', async () => {
    const order: string[] = [];
    let active = 0;
    const tts = new KokoroProvider({
      cacheDir: '/x',
      loader: async () => ({
        generate: async (t) => {
          active++;
          expect(active).toBe(1);
          await new Promise((r) => setTimeout(r, t === 'first' ? 20 : 1));
          order.push(t);
          active--;
          return { toWav: () => new ArrayBuffer(4), sampling_rate: 24000 };
        },
      }),
    });
    await Promise.all([collect(tts.synthesize('first', 'v')), collect(tts.synthesize('second', 'v'))]);
    expect(order).toEqual(['first', 'second']);
  });

  it('skips work that was cancelled while waiting', async () => {
    const generated: string[] = [];
    const tts = new KokoroProvider({
      cacheDir: '/x',
      loader: async () => ({
        generate: async (t) => {
          generated.push(t);
          return { toWav: () => new ArrayBuffer(4), sampling_rate: 24000 };
        },
      }),
    });
    const controller = new AbortController();
    controller.abort();
    expect(await collect(tts.synthesize('never', 'v', controller.signal))).toEqual([]);
    expect(generated).toEqual([]);
  });

  it('records a load failure and allows a retry', async () => {
    let attempt = 0;
    const tts = new KokoroProvider({
      cacheDir: '/x',
      loader: async () => {
        attempt++;
        if (attempt === 1) throw new Error('offline');
        return { generate: async () => ({ toWav: () => new ArrayBuffer(4), sampling_rate: 24000 }) };
      },
    });
    await expect(collect(tts.synthesize('a', 'v'))).rejects.toThrow('offline');
    expect(tts.state).toBe('error');
    expect(tts.error).toBe('offline');
    expect(await collect(tts.synthesize('a', 'v'))).toHaveLength(1);
    expect(tts.state).toBe('ready');
  });
});
