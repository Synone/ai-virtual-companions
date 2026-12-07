import { describe, expect, it } from 'vitest';
import { CharacterCard } from '@avc/contracts';
import { FakeProvider, KokoroProvider, PocketProvider, type ChatRequest, type TTSProvider } from '@avc/providers';
import { buildApp } from '../src/app.ts';
import { cleanForSpeech, VoiceRouter } from '../src/modules/voice/index.ts';
import { renderSessionContext } from '../src/modules/conversation/prompt.ts';
import { ELENA_ID, seedDefaultCharacters, upgradeSeededCharacters } from '../src/modules/characters/index.ts';
import { elenaCard } from '../src/modules/characters/seed/elena.ts';
import { isReplyRequest, memoryDb, tempDir, testApp } from './helpers.ts';

function fakeKokoro(onGenerate?: (text: string, voice: string) => void) {
  return new KokoroProvider({
    cacheDir: '/unused',
    loader: async (_tuning, onProgress) => {
      onProgress(100);
      return {
        generate: async (text, { voice }) => {
          onGenerate?.(text, voice);
          const wav = new Uint8Array([82, 73, 70, 70, ...new TextEncoder().encode(text)]);
          return { toWav: () => wav.buffer, sampling_rate: 24000 };
        },
      };
    },
  });
}

function fakePocket(onGenerate?: (text: string, voice: string) => void) {
  return new PocketProvider({
    cacheDir: '/unused-pocket',
    loader: async () => ({
      generate: async (text, { voice }) => {
        onGenerate?.(text, voice);
        return { toWav: () => new Uint8Array([82, 73, 70, 70]).buffer, sampling_rate: 24000 };
      },
    }),
  });
}

function appWithVoice(tts: TTSProvider | null) {
  const { db, repos } = memoryDb();
  seedDefaultCharacters(repos);
  return buildApp({
    db,
    repos,
    llm: new FakeProvider({ reply: 'ok' }),
    tts,
    appVersion: 'test',
    defaultModel: 'claude-haiku-5-5',
    dataDir: ':memory:',
    backupDir: tempDir(),
  });
}

describe('voice API', () => {
  it('speaks cleaned text and returns a WAV file', async () => {
    const spoken: string[] = [];
    const app = appWithVoice(fakeKokoro((text, voice) => spoken.push(`${voice}:${text}`)));
    const res = await app.inject({
      method: 'POST',
      url: '/api/voice/speak',
      payload: { text: '*laughs* Honestly? **Best** café in London 😄', voice: 'bf_emma' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('audio/wav');
    expect(res.rawPayload.subarray(0, 4).toString()).toBe('RIFF');
    expect(spoken).toEqual(['bf_emma:Honestly? Best café in London']);
  });

  it('reports status and refuses unknown voices', async () => {
    const tts = fakeKokoro();
    const app = appWithVoice(tts);
    expect((await app.inject({ method: 'GET', url: '/api/voice/status' })).json().state).toBe('idle');
    tts.warmUp();
    await new Promise((r) => setTimeout(r, 0));
    expect((await app.inject({ method: 'GET', url: '/api/voice/status' })).json()).toMatchObject({ state: 'ready', progress: 100 });
    const bad = await app.inject({ method: 'POST', url: '/api/voice/speak', payload: { text: 'hi', voice: 'xx_nobody' } });
    expect(bad.statusCode).toBe(400);
  });

  it('says clearly when voice is turned off or the model fails', async () => {
    const off = appWithVoice(null);
    expect((await off.inject({ method: 'GET', url: '/api/voice/status' })).json().state).toBe('disabled');
    expect((await off.inject({ method: 'POST', url: '/api/voice/speak', payload: { text: 'hi', voice: 'bf_emma' } })).statusCode).toBe(503);

    const broken = new KokoroProvider({ cacheDir: '/x', loader: async () => { throw new Error('download blocked'); } });
    const app = appWithVoice(broken);
    const res = await app.inject({ method: 'POST', url: '/api/voice/speak', payload: { text: 'hi', voice: 'bf_emma' } });
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toMatch(/download blocked/);
  });
});

describe('cleanForSpeech', () => {
  it('removes stage directions, markdown, emoji and URLs', () => {
    expect(cleanForSpeech('*sips coffee* See https://example.com — _really_ good!! 🎉')).toBe(
      'See a link — really good!!',
    );
    expect(cleanForSpeech('   ')).toBe('');
  });
});

describe('local time', () => {
  const now = new Date('2026-12-07T08:10:00Z');

  it("uses the user's time zone and the character's own", () => {
    const text = renderSessionContext('casual', now, {
      userTimeZone: 'Asia/Saigon',
      characterTimeZone: 'Europe/London',
      characterPlace: 'London',
    });
    expect(text).toContain("The user's local time: Monday 7 December at 15:10");
    expect(text).toContain('Your own local time in London: Monday 7 December at 08:10');
  });

  it('falls back to UTC for a missing or invalid zone', () => {
    expect(renderSessionContext('casual', now, { userTimeZone: 'Not/AZone' })).toContain('(UTC): 2026-12-07 08:10');
  });

  it('sends the user time zone from the chat request into the prompt', async () => {
    let captured: ChatRequest | null = null;
    const { app } = testApp(new FakeProvider({ reply: (r) => (isReplyRequest(r) && (captured = r), 'ok') }));
    const conv = (await app.inject({ method: 'POST', url: '/api/conversations', payload: { characterId: ELENA_ID } })).json();
    await app.inject({
      method: 'POST',
      url: `/api/conversations/${conv.id}/messages`,
      payload: { content: 'Hi!', timeZone: 'Asia/Saigon' },
    });
    const session = captured!.system.at(-1)!.text;
    expect(session).toContain("The user's local time");
    expect(session).toContain('Your own local time in London');
  });
});

describe('upgrading the built-in Elena', () => {
  it('adds the time zone to an Elena saved before Phase 2, keeping user edits', () => {
    const { repos } = memoryDb();
    const old = CharacterCard.parse({ ...elenaCard, timeZone: undefined, tagline: 'My own tagline' });
    repos.characters.create(old, ELENA_ID);
    expect(upgradeSeededCharacters(repos)).toEqual(['Elena']);
    const card = repos.characters.get(ELENA_ID)!.card;
    expect(card.timeZone).toBe('Europe/London');
    expect(card.tagline).toBe('My own tagline');
    expect(upgradeSeededCharacters(repos)).toEqual([]);
  });
});

describe('two voice engines', () => {
  it('routes pocket: voices to Pocket TTS and the rest to Kokoro', async () => {
    const spoken: string[] = [];
    const app = appWithVoice(
      new VoiceRouter({
        kokoro: fakeKokoro((t, v) => spoken.push(`kokoro/${v}:${t}`)),
        pocket: fakePocket((t, v) => spoken.push(`pocket/${v}:${t}`)),
      }),
    );
    for (const voice of ['bf_emma', 'pocket:alba']) {
      const res = await app.inject({ method: 'POST', url: '/api/voice/speak', payload: { text: 'Hi there.', voice } });
      expect(res.statusCode).toBe(200);
    }
    expect(spoken).toEqual(['kokoro/bf_emma:Hi there.', 'pocket/alba:Hi there.']);
    const bad = await app.inject({ method: 'POST', url: '/api/voice/speak', payload: { text: 'hi', voice: 'pocket:../x' } });
    expect(bad.statusCode).toBe(400);
  });

  it('lists both engines and reports, warms up and benchmarks each one', async () => {
    const app = appWithVoice(new VoiceRouter({ kokoro: fakeKokoro(), pocket: fakePocket() }));
    const lists = (await app.inject({ method: 'GET', url: '/api/voice/voices' })).json();
    expect(lists.map((l: { engine: string }) => l.engine)).toEqual(['kokoro', 'pocket']);
    expect(lists[1].voices[0]).toEqual({ id: 'pocket:alba', name: 'Alba' });

    expect((await app.inject({ method: 'GET', url: '/api/voice/status?engine=pocket' })).json().state).toBe('idle');
    await app.inject({ method: 'POST', url: '/api/voice/warmup', payload: { engine: 'pocket' } });
    await new Promise((r) => setTimeout(r, 10));
    expect((await app.inject({ method: 'GET', url: '/api/voice/status?engine=pocket' })).json().state).toBe('ready');

    const bench = await app.inject({
      method: 'POST',
      url: '/api/voice/benchmark',
      payload: { engine: 'pocket', candidates: [{ dtype: 'q8', threads: 2 }] },
    });
    expect(bench.json()).toMatchObject({ engine: 'pocket', current: { dtype: 'q8', threads: 2 } });
  });

  it('says so when a character uses an engine that is not set up', async () => {
    const app = appWithVoice(new VoiceRouter({ kokoro: fakeKokoro() }));
    const res = await app.inject({ method: 'POST', url: '/api/voice/speak', payload: { text: 'hi', voice: 'pocket:alba' } });
    expect(res.statusCode).toBe(503);
    expect(res.json().error).toMatch(/pocket voice engine is not available/);
  });
});

