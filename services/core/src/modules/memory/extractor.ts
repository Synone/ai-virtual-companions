import { z } from 'zod';
import { MEMORY_CATEGORIES, type Character, type MemoryCategory, type MemoryItem, type Message } from '@avc/contracts';
import { completeChat, type LLMProvider } from '@avc/providers';
import type { Repositories } from '../../repositories/types.ts';
import { recordUsage } from './usage.ts';

/** Messages read per model call. */
const BATCH = 24;
/** Earlier messages shown for context only (they can't be cited). */
const CONTEXT = 4;
/** A conversation memory has never read starts from its last few messages (use backfill for the rest). */
const FIRST_READ = 6;

export interface ExtractionResult {
  added: MemoryItem[];
  updated: MemoryItem[];
  resolved: MemoryItem[];
  /** Messages read (the cursor moved past them). */
  read: number;
  /** Proposals dropped by validation, with the reason (for tests and debugging). */
  dropped: string[];
}

export interface ExtractorDeps {
  repos: Repositories;
  llm: LLMProvider;
  model: () => string;
}

/** What the model may propose. Anything else is dropped. */
const Op = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('add'),
    category: z.enum(MEMORY_CATEGORIES),
    statement: z.string().trim().min(3).max(300),
    importance: z.coerce.number().int().min(1).max(5).catch(3),
    source: z.union([z.string(), z.array(z.string())]),
  }),
  z.object({
    action: z.literal('update'),
    ref: z.string(),
    statement: z.string().trim().min(3).max(300),
    source: z.union([z.string(), z.array(z.string())]),
  }),
  z.object({
    action: z.literal('resolve'),
    ref: z.string(),
    source: z.union([z.string(), z.array(z.string())]),
  }),
]);
type Op = z.infer<typeof Op>;

/**
 * The write path of memory: reads new messages after each turn and saves
 * what is worth remembering, each item citing the messages it came from.
 *
 * Guards against invented memories:
 *  - every proposal must cite a new message, or it is dropped;
 *  - facts about the user must cite the user's own words;
 *  - things the character said about herself are stored as hers ("self");
 *  - new items go to the character's private scope; the shared profile is read-only here;
 *  - corrections supersede the old item, so its history stays visible.
 */
export class MemoryExtractor {
  constructor(private readonly deps: ExtractorDeps) {}

  /**
   * Reads everything new in a conversation (in batches). `fromStart` reads the whole
   * history of a conversation never read before; `again` re-reads one that was.
   */
  async process(
    conversationId: string,
    options: { fromStart?: boolean; again?: boolean; timeZone?: string; signal?: AbortSignal } = {},
  ): Promise<ExtractionResult> {
    const { repos } = this.deps;
    const total: ExtractionResult = { added: [], updated: [], resolved: [], read: 0, dropped: [] };
    const conversation = repos.conversations.get(conversationId);
    if (!conversation) return total;
    const character = repos.characters.get(conversation.characterId);
    if (!character) return total;

    let cursor = options.again ? null : repos.conversations.cursors(conversationId).memory;
    if (options.again) options = { ...options, fromStart: true };
    if (cursor === null && !options.fromStart) {
      const all = repos.conversations.recentMessages(conversationId, FIRST_READ + 1);
      cursor = all.length > FIRST_READ ? all[0]!.id : null;
    }

    for (;;) {
      if (options.signal?.aborted) break;
      let batch = repos.conversations.messagesAfter(conversationId, cursor, BATCH);
      // Leave a trailing user message without a reply for next time (the reply may still be coming).
      while (batch.at(-1)?.role === 'user') batch = batch.slice(0, -1);
      if (batch.length === 0) break;
      const last = batch.at(-1)!;
      const readable = batch.filter((m) => m.status !== 'error' && m.content.trim());

      if (readable.some((m) => m.role === 'user')) {
        try {
          const result = await this.extractBatch(character, conversationId, readable, options);
          total.added.push(...result.added);
          total.updated.push(...result.updated);
          total.resolved.push(...result.resolved);
          total.dropped.push(...result.dropped);
        } catch (error) {
          // Unreadable output is skipped (retrying the same batch would fail the same way);
          // API errors propagate so the batch is retried after the next turn.
          if (!(error instanceof MemoryOutputError)) throw error;
          total.dropped.push(error.message);
        }
      }
      repos.conversations.setMemoryCursor(conversationId, last.id);
      cursor = last.id;
      total.read += batch.length;
      if (batch.length < BATCH) break;
    }
    return total;
  }

  private async extractBatch(
    character: Character,
    conversationId: string,
    batch: Message[],
    options: { timeZone?: string; signal?: AbortSignal },
  ): Promise<Omit<ExtractionResult, 'read'>> {
    const { repos, llm } = this.deps;
    const scope = `character:${character.id}` as const;
    // Oldest first, by id (UUIDv7 sorts by creation time): references stay stable.
    const own = repos.memories.listByScope(scope).sort((x, y) => x.id.localeCompare(y.id));
    const shared = repos.memories.listByScope('shared');
    const context = repos.conversations
      .messagesBefore(conversationId, batch[0]!.id, CONTEXT + 1)
      .filter((m) => m.id !== batch[0]!.id && m.status !== 'error');

    // Short references keep the prompt small and stop the model inventing ids.
    const refs = new Map<string, Message>();
    let u = 0;
    let a = 0;
    const label = (m: Message) => {
      const ref = m.role === 'user' ? `U${++u}` : `A${++a}`;
      refs.set(ref, m);
      return ref;
    };
    const memRefs = new Map<string, MemoryItem>();
    own.forEach((m, i) => memRefs.set(`M${i + 1}`, m));

    const name = character.card.name;
    const when = (m: Message) => formatWhen(m.createdAt, options.timeZone);
    const prompt = [
      `Existing memories you may update or resolve (${name}'s private memory):`,
      own.length ? own.map((m, i) => `M${i + 1} [${m.category}] ${m.statement}`).join('\n') : '(none)',
      '',
      'Shared profile (already known; never repeat or change these):',
      shared.length ? shared.map((m) => `- ${m.statement}`).join('\n') : '(none)',
      '',
      context.length ? `Earlier messages, for context only (do not cite):\n${context.map((m) => `${m.role === 'user' ? 'User' : name}: ${m.content}`).join('\n')}\n` : '',
      'NEW messages (cite these by their label):',
      ...batch.map((m) => `${label(m)} (${when(m)}) ${m.role === 'user' ? 'User' : name}: ${m.content}`),
    ].join('\n');

    const model = this.deps.model();
    const { text, usage, stopReason } = await completeChat(
      llm,
      {
        model,
        system: [{ text: extractionInstructions(character), cache: true }],
        messages: [{ role: 'user', content: prompt }],
        maxTokens: 2500,
      },
      options.signal,
    );
    recordUsage(repos, llm, model, usage, 'memory');
    if (stopReason === 'refusal') throw new MemoryOutputError('The memory model declined to read this part of the conversation.');

    const dropped: string[] = [];
    const ops = parseOps(text, dropped);
    const added: MemoryItem[] = [];
    const updated: MemoryItem[] = [];
    const resolved: MemoryItem[] = [];
    const known = new Set([...own, ...shared].map((m) => normalize(m.statement)));

    const sourcesOf = (op: Op, category: MemoryCategory): string[] | null => {
      const labels = (Array.isArray(op.source) ? op.source : op.source.split(/[,\s]+/)).map((s) => s.trim().toUpperCase()).filter(Boolean);
      const messages = labels.map((l) => refs.get(l));
      if (messages.length === 0 || messages.some((m) => !m)) return null;
      const roles = new Set(messages.map((m) => m!.role));
      // Facts about the user only from the user's words; the character's own facts only from hers.
      if (category === 'self' && roles.has('user')) return null;
      if (category !== 'self' && category !== 'thread' && category !== 'moment' && roles.has('assistant')) return null;
      return messages.map((m) => m!.id);
    };

    repos.transaction(() => {
      for (const op of ops) {
        if (op.action === 'add') {
          const sources = sourcesOf(op, op.category);
          if (!sources) {
            dropped.push(`add without a valid source: ${op.statement}`);
            continue;
          }
          if (known.has(normalize(op.statement))) {
            dropped.push(`duplicate: ${op.statement}`);
            continue;
          }
          known.add(normalize(op.statement));
          added.push(
            repos.memories.create({
              scope,
              category: op.category,
              statement: op.statement,
              importance: op.importance,
              sourceMessageIds: sources,
            }),
          );
        } else {
          const target = memRefs.get(op.ref.trim().toUpperCase());
          if (!target || target.status !== 'active') {
            dropped.push(`${op.action} of unknown memory ${op.ref}`);
            continue;
          }
          const sources = sourcesOf(op, target.category);
          if (!sources) {
            dropped.push(`${op.action} without a valid source: ${op.ref}`);
            continue;
          }
          if (op.action === 'resolve') {
            if (target.category !== 'thread') {
              dropped.push(`resolve of a non-thread memory ${op.ref}`);
              continue;
            }
            const done = repos.memories.resolve(target.id, sources);
            if (done) resolved.push(done);
          } else {
            if (normalize(op.statement) === normalize(target.statement)) continue;
            const next = repos.memories.supersede(target.id, op.statement, sources);
            if (next) updated.push(next);
          }
          target.status = 'superseded'; // a second op on the same item in this batch is ignored
        }
      }
    });
    return { added, updated, resolved, dropped };
  }
}

function parseOps(text: string, dropped: string[]): Op[] {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) throw new MemoryOutputError('The memory model did not return JSON.');
  let raw: unknown;
  try {
    raw = JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new MemoryOutputError('The memory model returned malformed JSON.');
  }
  const list = (raw as { ops?: unknown }).ops;
  if (!Array.isArray(list)) return [];
  const ops: Op[] = [];
  for (const item of list.slice(0, 12)) {
    const parsed = Op.safeParse(item);
    if (parsed.success) ops.push(parsed.data);
    else dropped.push(`invalid proposal: ${JSON.stringify(item).slice(0, 120)}`);
  }
  return ops;
}

export class MemoryOutputError extends Error {}

const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function formatWhen(iso: string, timeZone?: string): string {
  const options: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false };
  try {
    return new Intl.DateTimeFormat('en-GB', { ...options, timeZone: timeZone ?? 'UTC' }).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(new Date(iso));
  }
}

function extractionInstructions(character: Character): string {
  const name = character.card.name;
  const card = character.card;
  const basics = [
    card.age ? `Age: ${card.age}` : '',
    card.nationality ? `Nationality: ${card.nationality}` : '',
    card.location ? `Lives in: ${card.location}` : '',
    card.occupation ? `Occupation: ${card.occupation}` : '',
    card.interests.length ? `Interests: ${card.interests.join('; ')}` : '',
    card.likes.length ? `Likes: ${card.likes.join('; ')}` : '',
    card.dislikes.length ? `Dislikes: ${card.dislikes.join('; ')}` : '',
  ].filter(Boolean);
  const story = [...basics, ...card.backstory.map((c) => `${c.title}: ${c.text}`)].join('\n');
  return `You maintain the long-term memory of ${name}, an AI companion character who chats with the user as a friend. After each exchange, decide what ${name} should remember for future conversations. Most exchanges contain nothing new; then return no operations.

Operations (JSON):
- {"action":"add","category":"<category>","statement":"<one fact>","importance":1-5,"source":"U1"}
- {"action":"update","ref":"M3","statement":"<corrected fact>","source":"U2"} when the user corrects or changes something in an existing memory.
- {"action":"resolve","ref":"M5","source":"U1"} when a follow-up thread (category thread) has been answered, for example the user said how the interview went.

Categories:
- About the user (source must be the user's own U message): background, work, family, relationships, hobbies, goals, preferences, events, english (their English learning: goals, difficulties, words they asked about), other.
- thread: something ${name} should follow up on later, phrased as a reminder to her, e.g. "Ask how the job interview on Friday 11 December went". Use for upcoming events, plans and ongoing problems. Source U or A.
- moment: a shared joke, nickname or meaningful moment between them, briefly. Source U or A.
- self: something ${name} said about her own life that is NOT already in her life story and that she must stay consistent with, e.g. "${name} said her flatmate is moving out in January". Source must be her own A message.

Rules:
- Only record what the user actually said. Never infer, guess or generalise ("likes hiking" from one hike is fine to record as the hike, not as a passion). Never record what ${name} assumed about the user.
- Durable things only: people in their life (with names), work and study, where they live, plans, goals, preferences, important events, health or life changes they chose to share. Skip greetings, small talk, passing moods and anything only true today unless it is an event worth following up (then a thread).
- One atomic fact per statement, written in the third person about "the user" (e.g. "The user has a younger sister named Mai who studies in Hanoi."). Convert relative dates ("next Friday") into absolute dates using the message timestamps.
- Do not repeat anything already in the existing memories or the shared profile. If something changed, update the existing memory instead of adding a new one.
- Never store passwords, card or account numbers, or government ID numbers.
- importance: 5 core identity or major life facts; 4 important people, work, goals; 3 typical facts; 2 minor preferences; 1 trivia.
- Every operation must cite the NEW message(s) it comes from by label. Never cite earlier context messages.

Respond with JSON only, no other text: {"ops":[...]} (an empty list when there is nothing to remember).

${name}'s profile and life story (already known, never store any of it as "self"):
${story || '(none written)'}`;
}
