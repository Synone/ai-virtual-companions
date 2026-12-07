import { describe, expect, it } from 'vitest';
import { FakeEmbeddingProvider, FakeProvider, type ChatRequest } from '@avc/providers';
import { buildApp } from '../src/app.ts';
import { ELENA_ID, seedDefaultCharacters } from '../src/modules/characters/index.ts';
import { HybridMemoryRetriever } from '../src/modules/memory/retriever.ts';
import { MemorySearchIndex } from '../src/modules/memory/search.ts';
import { isReplyRequest, memoryDb, tempDir } from './helpers.ts';

const ELENA_SCOPE = `character:${ELENA_ID}` as const;

/**
 * A fake Claude that answers chat turns with "ok", memory requests with the
 * next queued JSON, and summary requests with a fixed note.
 */
function scriptedLlm(memoryReplies: string[] = []) {
  const requests: ChatRequest[] = [];
  const llm = new FakeProvider({
    reply: (req) => {
      requests.push(req);
      const system = req.system[0]?.text ?? '';
      if (system.startsWith('You maintain the long-term memory')) return memoryReplies.shift() ?? '{"ops":[]}';
      if (system.startsWith('You keep')) return 'You talked about jazz and their sister Mai.';
      return 'ok';
    },
  });
  const memoryPrompts = () =>
    requests.filter((r) => r.system[0]!.text.startsWith('You maintain')).map((r) => r.messages[0]!.content);
  const replyRequests = () => requests.filter(isReplyRequest);
  return { llm, requests, memoryPrompts, replyRequests };
}

function setup(memoryReplies: string[] = [], options: { rollingSummaryEvery?: number } = {}) {
  const { db, repos } = memoryDb();
  seedDefaultCharacters(repos);
  const fake = scriptedLlm(memoryReplies);
  const app = buildApp({
    db,
    repos,
    llm: fake.llm,
    embeddings: new FakeEmbeddingProvider(),
    memoryOptions: { idleSummaryMs: 60_000, ...options },
    appVersion: 'test',
    defaultModel: 'claude-haiku-5-5',
    dataDir: ':memory:',
    backupDir: tempDir(),
  });
  const start = async () =>
    (await app.inject({ method: 'POST', url: '/api/conversations', payload: { characterId: ELENA_ID } })).json().id as string;
  const say = async (conversationId: string, content: string) => {
    await app.inject({ method: 'POST', url: `/api/conversations/${conversationId}/messages`, payload: { content } });
    await app.memoryWorker.idle();
  };
  return { app, repos, start, say, ...fake };
}

describe('automatic memory', () => {
  it('saves sourced facts and drops proposals that cite the wrong speaker or nothing', async () => {
    const ops = JSON.stringify({
      ops: [
        { action: 'add', category: 'family', statement: 'The user has a younger sister named Mai.', importance: 4, source: 'U1' },
        { action: 'add', category: 'work', statement: 'The user is a nurse.', source: 'A1' }, // Elena said it, not the user
        { action: 'add', category: 'hobbies', statement: 'The user plays chess.', source: 'U7' }, // no such message
        { action: 'add', category: 'self', statement: 'Elena said her flatmate is moving out in January.', source: 'A1' },
        { action: 'add', category: 'thread', statement: "Ask how Mai's exams went.", source: 'U1' },
        { action: 'add', category: 'self', statement: 'Elena is from Mars.', source: 'U1' }, // self must come from Elena
      ],
    });
    const { repos, start, say } = setup([`Sure! ${ops}`]);
    const id = await start();
    await say(id, 'My little sister Mai has exams next week.');

    const saved = repos.memories.listByScope(ELENA_SCOPE);
    expect(saved.map((m) => m.statement).sort()).toEqual([
      "Ask how Mai's exams went.",
      'Elena said her flatmate is moving out in January.',
      'The user has a younger sister named Mai.',
    ]);
    const userMessage = repos.conversations.listMessages(id).find((m) => m.role === 'user')!;
    const assistant = repos.conversations.listMessages(id).find((m) => m.role === 'assistant')!;
    expect(saved.find((m) => m.category === 'family')!.sourceMessageIds).toEqual([userMessage.id]);
    expect(saved.find((m) => m.category === 'self')!.sourceMessageIds).toEqual([assistant.id]);
    expect(repos.memories.listByScope('shared')).toEqual([]); // the shared profile is never written automatically
  });

  it('reads only new messages, supersedes corrections and resolves threads', async () => {
    const { repos, start, say, memoryPrompts } = setup([
      JSON.stringify({
        ops: [
          { action: 'add', category: 'work', statement: 'The user works at a bank.', source: 'U1' },
          { action: 'add', category: 'thread', statement: 'Ask how the interview on Friday went.', source: 'U1' },
        ],
      }),
      JSON.stringify({
        ops: [
          { action: 'update', ref: 'M1', statement: 'The user works at a hospital.', source: 'U1' },
          { action: 'resolve', ref: 'M2', source: 'U1' },
        ],
      }),
    ]);
    const id = await start();
    await say(id, 'I work at a bank and have an interview on Friday.');
    await say(id, 'Actually I moved to a hospital, and the interview went great!');

    const prompts = memoryPrompts();
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('U1');
    expect(prompts[1]).not.toMatch(/U1 \([^)]*\) User: I work at a bank/); // the first turn is context now, not new
    const active = repos.memories.listByScope(ELENA_SCOPE);
    expect(active.map((m) => m.statement)).toEqual(['The user works at a hospital.']);
    const all = repos.memories.listByScope(ELENA_SCOPE, true);
    const thread = all.find((m) => m.category === 'thread')!;
    expect(thread.status).toBe('superseded');
    expect(thread.sourceMessageIds).toHaveLength(2); // the message that raised it and the one that resolved it
    expect(all.find((m) => m.statement === 'The user works at a bank.')!.status).toBe('superseded');
  });

  it('skips unreadable output without getting stuck, and records memory costs', async () => {
    const { repos, start, say, memoryPrompts } = setup(['I cannot do that.']);
    const id = await start();
    await say(id, 'Hello there.');
    await say(id, 'I love jazz.');
    expect(memoryPrompts()).toHaveLength(2);
    const newPart = memoryPrompts()[1]!.split('NEW messages')[1]!;
    expect(newPart).not.toContain('Hello there'); // the unreadable batch was skipped, not resent
    expect(newPart).toContain('I love jazz');
    expect(repos.conversations.cursors(id).memory).not.toBeNull();
    expect(repos.usage.listAllForExport().filter((u) => u.purpose === 'memory')).toHaveLength(2);
  });

  it('does nothing when automatic memory is turned off', async () => {
    const { app, repos, start, say, memoryPrompts } = setup();
    const settings = (await app.inject({ method: 'GET', url: '/api/settings' })).json();
    await app.inject({ method: 'PUT', url: '/api/settings', payload: { ...settings, autoMemory: false } });
    const id = await start();
    await say(id, 'I have a cat called Miso.');
    expect(memoryPrompts()).toHaveLength(0);
    expect(repos.conversations.cursors(id).memory).toBeNull();
  });

  it('learns from past conversations from the beginning, once', async () => {
    const { app, repos, start, say, memoryPrompts } = setup();
    const settings = (await app.inject({ method: 'GET', url: '/api/settings' })).json();
    await app.inject({ method: 'PUT', url: '/api/settings', payload: { ...settings, autoMemory: false } });
    const id = await start();
    for (let i = 0; i < 5; i++) await say(id, `Message number ${i}`);
    await app.inject({ method: 'PUT', url: '/api/settings', payload: { ...settings, autoMemory: true } });

    const res = await app.inject({ method: 'POST', url: `/api/characters/${ELENA_ID}/learn` });
    expect(res.statusCode).toBe(202);
    await app.memoryWorker.idle();
    expect(memoryPrompts()).toHaveLength(1);
    expect(memoryPrompts()[0]).toContain('Message number 0');
    expect(repos.conversations.get(id)!.summary).toContain('jazz');
    expect(repos.conversations.cursors(id).summary).toMatch(/^v2:/);

    await app.inject({ method: 'POST', url: `/api/characters/${ELENA_ID}/learn` });
    await app.memoryWorker.idle();
    expect(memoryPrompts()).toHaveLength(1); // nothing new to read

    await app.inject({ method: 'POST', url: `/api/characters/${ELENA_ID}/learn`, payload: { again: true } });
    await app.memoryWorker.idle();
    expect(memoryPrompts()).toHaveLength(2); // read again from the start
    expect(memoryPrompts()[1]).toContain('Message number 0');
  });

  it('shows where a memory came from', async () => {
    const { app, repos, start, say } = setup([
      JSON.stringify({ ops: [{ action: 'add', category: 'hobbies', statement: 'The user plays the guitar.', source: 'U1' }] }),
    ]);
    const id = await start();
    await say(id, 'I just started playing the guitar!');
    const item = repos.memories.listByScope(ELENA_SCOPE)[0]!;
    const sources = (await app.inject({ method: 'GET', url: `/api/memories/${item.id}/sources` })).json();
    expect(sources).toMatchObject([{ role: 'user', content: 'I just started playing the guitar!', conversationId: id }]);
  });

  it('can move a private fact to the shared profile', async () => {
    const { app, repos } = setup();
    const item = repos.memories.create({ scope: ELENA_SCOPE, category: 'work', statement: 'The user is a nurse.' });
    const moved = (await app.inject({ method: 'PATCH', url: `/api/memories/${item.id}`, payload: { scope: 'shared' } })).json();
    expect(moved.scope).toBe('shared');
  });
});

describe('episodic memory and relationship', () => {
  it('summarises the last conversation when a new one starts and remembers it next time', async () => {
    const { app, start, say, replyRequests } = setup();
    const first = await start();
    await say(first, 'We should talk about jazz more.');
    await say(first, 'My sister Mai says hi.');
    const second = await start();
    await app.memoryWorker.idle();

    const relationship = (await app.inject({ method: 'GET', url: `/api/characters/${ELENA_ID}/relationship` })).json();
    expect(relationship.conversationCount).toBe(1); // the new conversation has no messages yet
    expect(relationship.recentSessions).toHaveLength(1);
    expect(relationship.recentSessions[0].summary).toContain('jazz');

    await say(second, 'Hi again!');
    const system = replyRequests().at(-1)!.system.map((b) => b.text).join('\n');
    expect(system).toContain('Your notes on your last conversations');
    expect(system).toContain('You talked about jazz');
    expect(system).toContain('this is conversation number 2');
  });

  it('puts open threads, shared moments and the character’s own statements in context', async () => {
    const { repos, start, say, replyRequests } = setup();
    repos.memories.create({ scope: ELENA_SCOPE, category: 'thread', statement: 'Ask how the driving test went.' });
    repos.memories.create({ scope: ELENA_SCOPE, category: 'moment', statement: 'They joke that Elena’s plants are her children.' });
    repos.memories.create({ scope: ELENA_SCOPE, category: 'self', statement: 'Elena said she is learning to bake bread.' });
    const id = await start();
    await say(id, 'Hey!');
    const system = replyRequests()[0]!.system.map((b) => b.text).join('\n');
    expect(system).toContain('Things to follow up on');
    expect(system).toContain('Ask how the driving test went.');
    expect(system).toContain('plants are her children');
    expect(system).toContain('learning to bake bread');
  });
});

describe('hybrid retrieval', () => {
  it('keeps everything while it fits, then picks what is relevant to the message', async () => {
    const { repos } = memoryDb();
    seedDefaultCharacters(repos);
    const index = new MemorySearchIndex(repos.memories, new FakeEmbeddingProvider());
    const filler = Array.from({ length: 30 }, (_, i) => `The user once visited town number ${i} on a rainy afternoon trip.`);
    for (const statement of filler) repos.memories.create({ scope: ELENA_SCOPE, category: 'events', statement, importance: 2 });
    repos.memories.create({ scope: ELENA_SCOPE, category: 'hobbies', statement: 'The user plays bass guitar in a band.', importance: 2 });
    repos.memories.create({ scope: 'character:another', category: 'hobbies', statement: 'The user plays guitar secretly.', importance: 5 });
    repos.memories.create({ scope: 'shared', category: 'background', statement: 'The user lives in Da Nang.', importance: 5 });

    const roomy = await new HybridMemoryRetriever(repos.memories, index, { budgetChars: 100_000 }).retrieve(ELENA_ID, 'hello');
    expect(roomy.relevant).toEqual([]);
    expect(roomy.core).toHaveLength(32);

    const tight = await new HybridMemoryRetriever(repos.memories, index, { budgetChars: 600 }).retrieve(ELENA_ID, 'How is your guitar band going?');
    const statements = [...tight.core, ...tight.relevant].map((m) => m.statement);
    expect(tight.core.map((m) => m.statement)).toEqual(['The user lives in Da Nang.']); // important facts stay in the stable core
    expect(tight.relevant[0]!.statement).toBe('The user plays bass guitar in a band.');
    expect(statements).not.toContain('The user plays guitar secretly.'); // another character's memory
  });

  it('attaches per-message recall to the latest user message, not the cached prompt', async () => {
    const { repos, start, say, replyRequests } = setup();
    for (let i = 0; i < 120; i++) {
      repos.memories.create({ scope: ELENA_SCOPE, category: 'events', statement: `The user once visited town number ${i} on a rainy afternoon trip with friends.`, importance: 2 });
    }
    repos.memories.create({ scope: ELENA_SCOPE, category: 'hobbies', statement: 'The user plays bass guitar in a band.', importance: 2 });
    const id = await start();
    await say(id, 'My guitar band has a gig tonight!');
    const request = replyRequests()[0]!;
    const last = request.messages.at(-1)!.content;
    expect(last.startsWith('[Memory note')).toBe(true);
    expect(last).toContain('bass guitar');
    expect(last.endsWith('My guitar band has a gig tonight!')).toBe(true);
  });
});

describe('summary versions', () => {
  it('rewrites summaries made with older instructions from the start', async () => {
    const { app, repos, start, say } = setup();
    const id = await start();
    await say(id, 'One.');
    await say(id, 'Two.');
    const last = repos.conversations.listMessages(id).at(-1)!;
    repos.conversations.setSummary(id, 'Old style: I said hello.', last.id); // unversioned = version 1
    await app.memoryWorker.summarizer.summarize(id, { minNew: 2 });
    expect(repos.conversations.get(id)!.summary).toBe('You talked about jazz and their sister Mai.');
    expect(repos.conversations.cursors(id).summary).toBe(`v2:${last.id}`);
  });
});

