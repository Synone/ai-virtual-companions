import { describe, expect, it } from 'vitest';
import type { ChatRequest, LLMProvider } from '@avc/providers';
import { FakeProvider } from '@avc/providers';
import { ELENA_ID } from '../src/modules/characters/index.ts';
import { toChatHistory } from '../src/modules/conversation/engine.ts';
import { renderPersona } from '../src/modules/conversation/prompt.ts';
import { parseSse, testApp, isReplyRequest } from './helpers.ts';

async function startConversation(app: Awaited<ReturnType<typeof testApp>>['app']) {
  const res = await app.inject({ method: 'POST', url: '/api/conversations', payload: { characterId: ELENA_ID } });
  expect(res.statusCode).toBe(201);
  return res.json().id as string;
}

describe('chat API', () => {
  it('streams a reply, stores both messages and records usage', async () => {
    const { app, repos } = testApp();
    const id = await startConversation(app);

    const res = await app.inject({
      method: 'POST',
      url: `/api/conversations/${id}/messages`,
      payload: { content: 'Hi Elena, I just moved to a new flat.' },
    });
    expect(res.statusCode).toBe(200);
    const events = parseSse(res.body);
    expect(events[0].type).toBe('user_message');
    expect(events.filter((e) => e.type === 'delta').map((e) => e.text).join('')).toBe('Lovely to meet you.');
    expect(events.at(-1).type).toBe('done');

    const stored = repos.conversations.listMessages(id);
    expect(stored.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(repos.conversations.get(id)?.title).toBe('Hi Elena, I just moved to a new flat.');
    expect(repos.usage.monthTotals(new Date().toISOString().slice(0, 7)).replies).toBe(1);
  });

  it('gives the character only shared memories and its own', async () => {
    let captured: ChatRequest | null = null;
    const spy = new FakeProvider({
      reply: (req) => {
        if (isReplyRequest(req)) captured = req;
        return 'ok';
      },
    });
    const { app, repos } = testApp(spy);
    repos.memories.create({ scope: 'shared', category: 'work', statement: 'Works as a data analyst' });
    repos.memories.create({ scope: `character:${ELENA_ID}`, category: 'events', statement: 'Promised to send Elena a jazz playlist' });
    repos.memories.create({ scope: 'character:someone-else', category: 'events', statement: 'Private thing for another character' });
    const id = await startConversation(app);
    await app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload: { content: 'Hello!' } });

    const systemText = captured!.system.map((b) => b.text).join('\n');
    expect(systemText).toContain('Works as a data analyst');
    expect(systemText).toContain('jazz playlist');
    expect(systemText).not.toContain('Private thing for another character');
    expect(captured!.system[0]!.cache).toBe(true);
  });

  it('blocks paid replies once the monthly cap is reached', async () => {
    class PaidFake extends FakeProvider {
      override readonly name = 'claude';
    }
    const paid: LLMProvider = new PaidFake({ reply: 'x' });
    const { app, repos } = testApp(paid);
    repos.settings.setSettings({ ...repos.settings.getSettings(), monthlyCapUsd: 0.01 });
    repos.usage.record({
      messageId: null,
      provider: 'claude',
      model: 'claude-haiku-5-5',
      purpose: 'reply',
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costUsd: 0.02,
    });
    const id = await startConversation(app);
    const res = await app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload: { content: 'Hi' } });
    expect(res.statusCode).toBe(402);
    expect(repos.conversations.listMessages(id)).toHaveLength(0);
  });

  it('rejects empty messages and unknown conversations', async () => {
    const { app } = testApp();
    const id = await startConversation(app);
    expect((await app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload: { content: '  ' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/conversations/nope/messages', payload: { content: 'hi' } })).statusCode).toBe(404);
  });
});

describe('memory API', () => {
  it('creates, edits, corrects and deletes memories', async () => {
    const { app } = testApp();
    const created = (
      await app.inject({ method: 'POST', url: '/api/memories', payload: { scope: 'shared', category: 'hobbies', statement: 'Likes running' } })
    ).json();
    const edited = (
      await app.inject({ method: 'PATCH', url: `/api/memories/${created.id}`, payload: { pinned: true } })
    ).json();
    expect(edited.pinned).toBe(true);
    const corrected = (
      await app.inject({ method: 'POST', url: `/api/memories/${created.id}/correct`, payload: { statement: 'Likes cycling' } })
    ).json();
    expect(corrected.supersedesId).toBe(created.id);
    const list = (await app.inject({ method: 'GET', url: '/api/memories?scope=shared' })).json();
    expect(list.map((m: { statement: string }) => m.statement)).toEqual(['Likes cycling']);
    expect((await app.inject({ method: 'DELETE', url: `/api/memories/${corrected.id}` })).statusCode).toBe(204);
  });
});

describe('data API', () => {
  it('exports and re-imports through HTTP, with a backup first', async () => {
    const { app, backupDir } = testApp();
    const exported = (await app.inject({ method: 'GET', url: '/api/data/export' })).json();
    const res = await app.inject({ method: 'POST', url: '/api/data/import', payload: exported });
    expect(res.statusCode).toBe(200);
    expect(res.json().imported.characters).toBe(1);
    const backups = (await app.inject({ method: 'GET', url: '/api/data/backups' })).json();
    expect(backups[0].name).toMatch(/before-import/);
    void backupDir;
  });
});

describe('prompt and history', () => {
  it('persona includes identity, honesty and spoken-style rules', () => {
    const { repos } = testApp();
    const persona = renderPersona(repos.characters.get(ELENA_ID)!.card);
    expect(persona).toContain('You are Elena, 28, British, living in London');
    expect(persona).toMatch(/answer honestly/);
    expect(persona).toMatch(/no markdown/);
  });

  it('builds alternating history, skipping failed replies', () => {
    const base = { conversationId: 'c', model: null, createdAt: new Date().toISOString() };
    const history = toChatHistory([
      { ...base, id: '0', role: 'assistant', content: 'stray', status: 'complete' },
      { ...base, id: '1', role: 'user', content: 'a', status: 'complete' },
      { ...base, id: '2', role: 'assistant', content: '', status: 'error' },
      { ...base, id: '3', role: 'user', content: 'b', status: 'complete' },
      { ...base, id: '4', role: 'assistant', content: 'half', status: 'interrupted' },
    ]);
    expect(history).toEqual([
      { role: 'user', content: 'a\n\nb' },
      { role: 'assistant', content: 'half [the user interrupted here]' },
    ]);
  });
});

describe('stop reasons', () => {
  it('reports a refusal with no text as an error instead of an empty reply', async () => {
    const refusing = {
      name: 'refusing',
      isReady: () => true,
      async *streamChat() {
        yield {
          type: 'done' as const,
          usage: { inputTokens: 10, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
          stopReason: 'refusal',
        };
      },
    };
    const { app, repos } = testApp(refusing);
    const id = await startConversation(app);
    const res = await app.inject({ method: 'POST', url: `/api/conversations/${id}/messages`, payload: { content: 'Hi' } });
    const events = parseSse(res.body);
    expect(events.at(-1)).toMatchObject({ type: 'error' });
    expect(events.at(-1).error).toMatch(/declined/);
    expect(repos.conversations.listMessages(id).map((m) => m.role)).toEqual(['user']);
  });
});
