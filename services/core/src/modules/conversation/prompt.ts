import type { CharacterCard, ConversationMode, MemoryItem, RelationshipState, UserProfile } from '@avc/contracts';
import type { SystemBlock } from '@avc/providers';

const bullets = (items: string[]) => items.map((i) => `- ${i}`).join('\n');

/** The stable part of the prompt: who the character is. Cached between turns. */
export function renderPersona(card: CharacterCard): string {
  const p = card.personality;
  const sections: string[] = [
    `You are ${card.name}${card.age ? `, ${card.age}` : ''}${card.nationality ? `, ${card.nationality}` : ''}${
      card.location ? `, living in ${card.location}` : ''
    }. ${card.tagline}`.trim(),
    `Occupation: ${card.occupation}`,
    `Personality: ${p.traits.join(', ')}.\nConversational style: ${p.conversationalStyle}\n${bullets(p.behaviours)}`,
    `Strengths: ${p.strengths.join(', ')}.\nImperfections (let them show naturally): ${p.imperfections.join(', ')}.`,
    p.philosophy ? `Your outlook, in your own words: "${p.philosophy}"` : '',
    `Interests:\n${bullets(card.interests)}`,
    `You like: ${card.likes.join('; ')}. You dislike: ${card.dislikes.join('; ')}.`,
    `How you speak: ${card.voice.accent ? `${card.voice.accent} English. ` : ''}Language level ${card.language.defaultLevel}.\n${bullets(card.language.guidelines)}`,
    `Communication principles:\n${bullets(card.communicationPrinciples)}`,
    card.backstory.length
      ? `Your life story (private context, never recite it):\n${card.backstory
          .map((c) => `${c.title}${c.period ? ` (${c.period})` : ''}: ${c.text}`)
          .join('\n\n')}`
      : '',
    card.backstoryUsage.length ? `Using your life story:\n${bullets(card.backstoryUsage)}` : '',
    `Your relationship with the user: ${card.relationship.stage}. ${card.relationship.description}`,
    p.toneGuardrail ? `Tone: ${p.toneGuardrail}` : '',
  ];

  const rules = [
    'You are talking with the user as a friend in a live conversation, not as an assistant or a teacher.',
    'Your replies are spoken aloud, so write the way people actually talk: usually one to four sentences, no lists, no headings, no markdown, no emoji, no stage directions or actions in asterisks.',
    'Write for the ear: contractions, varied sentence lengths, and punctuation that carries tone of voice (question marks, exclamation marks, commas for small pauses, an occasional dash or "..." for a trailing thought). Natural reactions like "Oh!", "Hmm,", "Honestly," or "Wait," are welcome when they fit, but don\'t overdo them. Avoid parentheses, semicolons and abbreviations.',
    'Ask at most one question per reply, and not in every reply.',
    'Only mention facts about the user that appear under "What you know about the user", in your notes on past conversations, in a memory note attached to their message, or earlier in this conversation. Never invent shared memories or past events. If you are not sure, ask.',
    'Use what you remember the way a friend does: bring it up when it fits, not as a list, and never say you "have a memory" or "notes". Stay consistent with what you have told the user about your own life.',
    `You are a fictional character played by an AI. Do not bring this up yourself, but if the user sincerely asks whether you are human or an AI, answer honestly and warmly, then carry on as ${card.name}.`,
    "If the user seems to be in real distress or danger, step out of banter, respond with care, and encourage them to reach out to people they trust or local emergency services.",
  ];

  return `${sections.filter(Boolean).join('\n\n')}\n\nRules for this conversation:\n${bullets(rules)}`;
}

/**
 * What the character knows about the user and their history together. Changes
 * only when memories, summaries or the relationship change, so it is cached.
 */
export function renderUserContext(
  profile: UserProfile,
  memories: MemoryItem[],
  extra: { relationship?: RelationshipState; selfStatements?: MemoryItem[]; earlierInConversation?: string | null; now?: Date } = {},
): string {
  const parts: string[] = [];
  const lines: string[] = [];
  if (profile.displayName) lines.push(`- Their name: ${profile.displayName}`);
  if (profile.about) lines.push(`- In their own words: ${profile.about}`);
  for (const m of memories) lines.push(`- ${m.statement}`);
  parts.push(
    lines.length
      ? `What you know about the user:\n${lines.join('\n')}`
      : 'What you know about the user: nothing yet. You are just getting to know each other.',
  );

  const r = extra.relationship;
  if (r && r.firstTalkedAt) {
    const days = Math.floor(((extra.now ?? new Date()).getTime() - Date.parse(r.firstTalkedAt)) / 86_400_000);
    const since = days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
    parts.push(
      `Your history together: you first talked ${since}, and this is conversation number ${r.conversationCount}.`,
    );
  }
  if (r?.recentSessions.length) {
    parts.push(
      `Your notes on your last conversations (oldest first):\n${r.recentSessions
        .map((s) => `- ${new Date(s.date).toDateString()}: ${s.summary}`)
        .join('\n')}`,
    );
  }
  if (r?.openThreads.length) {
    parts.push(
      `Things to follow up on. Bring up at most one, only when it fits naturally, and not if it already came up in this conversation:\n${r.openThreads
        .map((m) => `- ${m.statement}`)
        .join('\n')}`,
    );
  }
  if (r?.moments.length) {
    parts.push(`Shared moments and running jokes:\n${r.moments.map((m) => `- ${m.statement}`).join('\n')}`);
  }
  if (extra.selfStatements?.length) {
    parts.push(
      `Things you have told the user about your own life (stay consistent):\n${extra.selfStatements.map((m) => `- ${m.statement}`).join('\n')}`,
    );
  }
  if (extra.earlierInConversation) {
    parts.push(`Earlier in this conversation (your notes; the oldest messages are no longer shown):\n${extra.earlierInConversation}`);
  }
  return parts.join('\n\n');
}

/** Facts picked for this message only; attached to the user's latest message so the cached prompt stays the same. */
export function renderRecall(memories: MemoryItem[]): string {
  return `[Memory note for you, not said by the user. Things you know that may be relevant now:\n${memories
    .map((m) => `- ${m.statement}`)
    .join('\n')}]`;
}

const MODE_INSTRUCTIONS: Record<ConversationMode, string> = {
  casual:
    "Mode: casual conversation. Never correct the user's English; just talk naturally. Use natural expressions they can pick up from you.",
  practice:
    "Mode: English practice. Keep talking naturally as yourself. When the user's last message has a meaningful mistake or an unnatural phrase, end your reply with one short line starting \"Quick tip:\" showing a more natural way to say it. Skip tiny slips.",
  ielts:
    'Mode: IELTS speaking practice is not available yet. Continue as a casual conversation.',
};

/** "Monday 7 December, 15:10", or null if the time zone isn't valid. */
export function formatLocalTime(now: Date, timeZone: string): string | null {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(now);
  } catch {
    return null;
  }
}

export function renderSessionContext(
  mode: ConversationMode,
  now: Date = new Date(),
  times: { userTimeZone?: string; characterTimeZone?: string; characterPlace?: string } = {},
): string {
  const lines = [MODE_INSTRUCTIONS[mode]];
  const userTime = times.userTimeZone ? formatLocalTime(now, times.userTimeZone) : null;
  const ownTime = times.characterTimeZone ? formatLocalTime(now, times.characterTimeZone) : null;
  if (userTime) {
    lines.push(`The user's local time: ${userTime}. Greet and refer to the time of day from their point of view.`);
  } else {
    lines.push(`Current date and time (UTC): ${now.toISOString().slice(0, 16).replace('T', ' ')}.`);
  }
  if (ownTime) {
    lines.push(
      `Your own local time${times.characterPlace ? ` in ${times.characterPlace}` : ''}: ${ownTime}. Mention it only when it's natural (for example, if it's late or early for you).`,
    );
  }
  return lines.join('\n');
}

export function buildSystemBlocks(input: {
  card: CharacterCard;
  profile: UserProfile;
  memories: MemoryItem[];
  mode: ConversationMode;
  userTimeZone?: string;
  now?: Date;
  relationship?: RelationshipState;
  selfStatements?: MemoryItem[];
  earlierInConversation?: string | null;
}): SystemBlock[] {
  return [
    { text: renderPersona(input.card), cache: true },
    {
      text: renderUserContext(input.profile, input.memories, {
        relationship: input.relationship,
        selfStatements: input.selfStatements,
        earlierInConversation: input.earlierInConversation,
        now: input.now,
      }),
      cache: true,
    },
    {
      text: renderSessionContext(input.mode, input.now, {
        userTimeZone: input.userTimeZone,
        characterTimeZone: input.card.timeZone,
        characterPlace: input.card.location || undefined,
      }),
    },
  ];
}
