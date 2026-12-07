import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { z, ZodError } from 'zod';
import {
  AppSettings,
  CharacterCard,
  CreateConversationRequest,
  CreateMemoryRequest,
  MemoryScope,
  SendMessageRequest,
  SpeakRequest,
  UpdateMemoryRequest,
  VoiceBenchmarkRequest,
  VoiceEngine,
  VOICE_OPTIONS,
  POCKET_VOICE_PREFIX,
  voiceEngineOf,
  type VoiceList,
  UserProfile,
  type ChatStreamEvent,
  type SystemStatus,
  type UsageSummary,
} from '@avc/contracts';
import { LocalTTSProvider, PocketProvider, type LLMProvider, type TTSProvider } from '@avc/providers';
import { cleanForSpeech, voiceStatus, VoiceRouter } from './modules/voice/index.ts';
import type { Db } from './db/connection.ts';
import { getSchemaVersion } from './db/migrations.ts';
import type { Repositories } from './repositories/types.ts';
import {
  ConversationEngine,
  ConversationNotFoundError,
  NEW_CONVERSATION_TITLE,
  SpendingCapReachedError,
  currentMonth,
} from './modules/conversation/engine.ts';
import { SimpleMemoryRetriever } from './modules/memory/retriever.ts';
import { createBackup, listBackups } from './modules/data/backup.ts';
import { exportBundle, importBundle, ImportError } from './modules/data/exportImport.ts';

export interface AppDeps {
  db: Db;
  repos: Repositories;
  llm: LLMProvider;
  tts?: TTSProvider | null;
  appVersion: string;
  defaultModel: string;
  dataDir: string;
  backupDir: string;
  logger?: boolean;
}

const IdParams = z.object({ id: z.string().min(1) });

export function buildApp(deps: AppDeps): FastifyInstance {
  const { repos, llm } = deps;
  const app = Fastify({ logger: deps.logger ?? false, bodyLimit: 50 * 1024 * 1024 });
  const engine = new ConversationEngine({
    repos,
    llm,
    retriever: new SimpleMemoryRetriever(repos.memories),
    defaultModel: deps.defaultModel,
  });

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({ error: 'Invalid request', details: error.issues });
    }
    if (error instanceof ImportError) return reply.status(400).send({ error: error.message });
    if (error instanceof ConversationNotFoundError) return reply.status(404).send({ error: error.message });
    if (error instanceof SpendingCapReachedError) return reply.status(402).send({ error: error.message });
    app.log.error(error);
    const statusCode = (error as { statusCode?: number }).statusCode ?? 500;
    return reply.status(statusCode).send({ error: (error as Error).message ?? 'Unexpected error' });
  });

  const notFound = (reply: FastifyReply, what: string) => reply.status(404).send({ error: `${what} not found` });

  // -------------------------------------------------------------------------
  // System
  // -------------------------------------------------------------------------

  app.get('/api/status', async (): Promise<SystemStatus> => ({
    appVersion: deps.appVersion,
    schemaVersion: getSchemaVersion(deps.db),
    llmProvider: llm.name,
    llmReady: llm.isReady(),
    dataDir: deps.dataDir,
  }));

  // -------------------------------------------------------------------------
  // Characters
  // -------------------------------------------------------------------------

  app.get('/api/characters', async () => repos.characters.list());

  app.get('/api/characters/:id', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    return repos.characters.get(id) ?? notFound(reply, 'Character');
  });

  app.post('/api/characters', async (request, reply) => {
    const card = CharacterCard.parse(request.body);
    return reply.status(201).send(repos.characters.create(card));
  });

  app.put('/api/characters/:id', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const card = CharacterCard.parse(request.body);
    return repos.characters.update(id, card) ?? notFound(reply, 'Character');
  });

  app.delete('/api/characters/:id', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    return repos.characters.remove(id) ? reply.status(204).send() : notFound(reply, 'Character');
  });

  // -------------------------------------------------------------------------
  // Conversations
  // -------------------------------------------------------------------------

  app.get('/api/characters/:id/conversations', async (request) => {
    const { id } = IdParams.parse(request.params);
    return repos.conversations.listByCharacter(id);
  });

  app.post('/api/conversations', async (request, reply) => {
    const body = CreateConversationRequest.parse(request.body);
    if (!repos.characters.get(body.characterId)) return notFound(reply, 'Character');
    const conversation = repos.conversations.create({ ...body, title: NEW_CONVERSATION_TITLE });
    return reply.status(201).send(conversation);
  });

  app.get('/api/conversations/:id', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const conversation = repos.conversations.get(id);
    if (!conversation) return notFound(reply, 'Conversation');
    return { conversation, messages: repos.conversations.listMessages(id) };
  });

  app.post('/api/conversations/:id/end', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    return repos.conversations.end(id) ?? notFound(reply, 'Conversation');
  });

  /**
   * Sends a message and streams the reply as server-sent events.
   * Closing the connection interrupts the reply (the partial text is kept).
   */
  app.post('/api/conversations/:id/messages', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const { content, timeZone } = SendMessageRequest.parse(request.body);
    const controller = new AbortController();

    // Validate up front so errors return normal JSON, not a broken stream.
    if (!repos.conversations.get(id)) return notFound(reply, 'Conversation');
    const generator = engine.reply(id, content, controller.signal, { timeZone });
    const first = await generator.next(); // throws cap or not-found errors before streaming starts

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    let finished = false;
    res.on('close', () => {
      if (!finished) controller.abort();
    });
    const send = (event: ChatStreamEvent) => res.write(`data: ${JSON.stringify(event)}\n\n`);

    try {
      if (!first.done) send(first.value);
      for await (const event of generator) send(event);
    } catch (error) {
      send({ type: 'error', error: (error as Error).message });
    } finally {
      finished = true;
      res.end();
    }
  });

  // -------------------------------------------------------------------------
  // Voice (local text-to-speech)
  // -------------------------------------------------------------------------

  /** One engine (kokoro or pocket); a plain provider passed in tests counts as Kokoro. */
  const ttsEngine = (engine: VoiceEngine): TTSProvider | null => {
    const tts = deps.tts ?? null;
    if (tts instanceof VoiceRouter) return tts.engine(engine);
    return engine === 'kokoro' ? tts : null;
  };
  const engineQuery = z.object({ engine: VoiceEngine.default('kokoro') });

  app.get('/api/voice/status', async (request) => voiceStatus(ttsEngine(engineQuery.parse(request.query).engine)));

  /** Starts loading an engine (Pocket TTS downloads ~125 MB the first time) without waiting. */
  app.post('/api/voice/warmup', async (request) => {
    const engine = ttsEngine(engineQuery.parse(request.body ?? {}).engine);
    if (engine instanceof LocalTTSProvider) engine.warmUp();
    return voiceStatus(engine);
  });

  /** Voices of every engine, for the character editor. */
  app.get('/api/voice/voices', async (): Promise<VoiceList[]> => {
    const lists: VoiceList[] = [{ engine: 'kokoro', voices: VOICE_OPTIONS }];
    const pocket = ttsEngine('pocket');
    if (pocket) {
      const names = pocket instanceof PocketProvider ? (pocket.voiceNames() ?? POCKET_FALLBACK_VOICES) : POCKET_FALLBACK_VOICES;
      lists.push({
        engine: 'pocket',
        voices: names.map((n) => ({ id: POCKET_VOICE_PREFIX + n, name: n.charAt(0).toUpperCase() + n.slice(1).replace(/_/g, ' ') })),
      });
    }
    return lists;
  });

  /**
   * Measures voice speed for several precision/thread settings on this computer.
   * Takes a while (each candidate loads its own copy of the model).
   */
  app.post('/api/voice/benchmark', async (request, reply) => {
    const { engine, candidates } = VoiceBenchmarkRequest.parse(request.body);
    const tts = ttsEngine(engine);
    if (!(tts instanceof LocalTTSProvider)) {
      return reply.status(409).send({ error: `Benchmarking needs the local ${engine} voice engine.` });
    }
    return { engine, current: tts.tuning, results: await tts.benchmark(candidates) };
  });

  /** Speaks one sentence (or a short passage) and returns it as a WAV file. */
  app.post('/api/voice/speak', async (request, reply) => {
    const tts = deps.tts;
    if (!tts) return reply.status(503).send({ error: 'Voice is turned off (TTS_ENABLED=false).' });
    const body = SpeakRequest.parse(request.body);
    const text = cleanForSpeech(body.text);
    if (!text) return reply.status(204).send();

    const controller = new AbortController();
    // The browser dropping the request (user pressed Stop) cancels synthesis.
    reply.raw.on('close', () => {
      if (!reply.raw.writableFinished) controller.abort();
    });
    try {
      const parts: Uint8Array[] = [];
      for await (const chunk of tts.synthesize(text, body.voice, controller.signal, body.speed)) parts.push(chunk.audio);
      if (parts.length === 0) return reply.status(204).send();
      return reply
        .header('Content-Type', 'audio/wav')
        .header('Cache-Control', 'no-store')
        .send(Buffer.concat(parts));
    } catch (error) {
      const status = voiceStatus(ttsEngine(voiceEngineOf(body.voice)));
      return reply.status(503).send({
        error:
          status.state === 'error'
            ? `The voice model could not load: ${status.error}`
            : `Speech failed: ${(error as Error).message}`,
      });
    }
  });

  // -------------------------------------------------------------------------
  // History
  // -------------------------------------------------------------------------

  app.get('/api/history/search', async (request) => {
    const { q } = z.object({ q: z.string().trim().min(1).max(200) }).parse(request.query);
    return repos.conversations.searchMessages(q);
  });

  // -------------------------------------------------------------------------
  // Memories
  // -------------------------------------------------------------------------

  app.get('/api/memories', async (request) => {
    const query = z
      .object({ scope: MemoryScope, includeInactive: z.enum(['true', 'false']).optional() })
      .parse(request.query);
    return repos.memories.listByScope(query.scope, query.includeInactive === 'true');
  });

  app.post('/api/memories', async (request, reply) => {
    const body = CreateMemoryRequest.parse(request.body);
    return reply.status(201).send(repos.memories.create(body));
  });

  app.patch('/api/memories/:id', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const patch = UpdateMemoryRequest.parse(request.body);
    return repos.memories.update(id, patch) ?? notFound(reply, 'Memory');
  });

  app.post('/api/memories/:id/correct', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    const { statement } = z.object({ statement: z.string().trim().min(1).max(500) }).parse(request.body);
    return repos.memories.supersede(id, statement) ?? notFound(reply, 'Active memory');
  });

  app.delete('/api/memories/:id', async (request, reply) => {
    const { id } = IdParams.parse(request.params);
    return repos.memories.remove(id) ? reply.status(204).send() : notFound(reply, 'Memory');
  });

  // -------------------------------------------------------------------------
  // Profile, settings, usage
  // -------------------------------------------------------------------------

  app.get('/api/profile', async () => repos.settings.getProfile());
  app.put('/api/profile', async (request) => repos.settings.setProfile(UserProfile.parse(request.body)));

  app.get('/api/settings', async () => repos.settings.getSettings());
  app.put('/api/settings', async (request) => {
    const saved = repos.settings.setSettings(AppSettings.parse(request.body));
    // Voice tuning applies immediately: the model reloads in the background.
    const kokoro = ttsEngine('kokoro');
    if (kokoro instanceof LocalTTSProvider) void kokoro.retune({ dtype: saved.voiceDtype, threads: saved.voiceThreads });
    const pocket = ttsEngine('pocket');
    if (pocket instanceof LocalTTSProvider) void pocket.retune({ dtype: saved.pocketDtype, threads: saved.pocketThreads });
    return saved;
  });

  app.get('/api/usage', async (): Promise<UsageSummary> => {
    const month = currentMonth();
    const totals = repos.usage.monthTotals(month);
    const cap = repos.settings.getSettings().monthlyCapUsd;
    return { month, ...totals, capUsd: cap, capReached: cap > 0 && totals.costUsd >= cap };
  });

  // -------------------------------------------------------------------------
  // Data: backups, export, import
  // -------------------------------------------------------------------------

  app.get('/api/data/backups', async () =>
    listBackups(deps.backupDir).map(({ name, sizeBytes, createdAt }) => ({ name, sizeBytes, createdAt })),
  );

  app.post('/api/data/backups', async (_request, reply) => {
    const { name, sizeBytes, createdAt } = createBackup(deps.db, deps.backupDir, 'manual');
    return reply.status(201).send({ name, sizeBytes, createdAt });
  });

  app.get('/api/data/export', async (_request, reply) => {
    const bundle = exportBundle(repos, { appVersion: deps.appVersion, schemaVersion: getSchemaVersion(deps.db) });
    const date = bundle.manifest.exportedAt.slice(0, 10);
    return reply
      .header('Content-Disposition', `attachment; filename="ai-companions-export-${date}.json"`)
      .send(bundle);
  });

  app.post('/api/data/import', async (request) => {
    createBackup(deps.db, deps.backupDir, 'before-import');
    return { imported: importBundle(repos, request.body) };
  });

  return app;
}

/** Kyutai's built-in Pocket TTS voices, shown until the model bundle has been downloaded. */
const POCKET_FALLBACK_VOICES = ['alba', 'marius', 'javert', 'jean', 'fantine', 'cosette', 'eponine', 'azelma'];
