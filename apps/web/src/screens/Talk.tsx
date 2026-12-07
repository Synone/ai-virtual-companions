import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useParams } from 'react-router-dom';
import { DEFAULT_VOICE, voiceEngineOf, type Character, type Conversation, type Message, type VoiceStatus } from '@avc/contracts';
import { api, streamMessage } from '../api.ts';
import { Portrait, type PortraitState } from '../components/Portrait.tsx';
import { VoicePlayer } from '../voice/player.ts';
import { SentenceSplitter, splitSentences } from '../voice/sentences.ts';

const VOICE_PREF_KEY = 'avc.voiceOn';

function readVoicePref(): boolean {
  try {
    return localStorage.getItem(VOICE_PREF_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function TalkScreen() {
  const { characterId = '' } = useParams();
  const [character, setCharacter] = useState<Character | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [level, setLevel] = useState(0);
  const [voiceOn, setVoiceOn] = useState(readVoicePref);
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const player = useMemo(
    () =>
      new VoicePlayer({
        onSpeakingChange: setSpeaking,
        onLevel: setLevel,
        onError: setVoiceError,
      }),
    [],
  );

  const voiceId = character?.card.voice.ttsVoice || DEFAULT_VOICE;
  const voiceSpeed = character?.card.voice.speed ?? 1;
  const voiceEngine = voiceEngineOf(voiceId);
  const voiceUsable = voiceOn && voiceStatus?.enabled !== false;

  // Load the character and its most recent conversation.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [c, list] = await Promise.all([api.character(characterId), api.conversations(characterId)]);
        if (cancelled) return;
        setCharacter(c);
        setConversations(list);
        if (list[0]) await openConversation(list[0].id);
      } catch (e) {
        setError((e as Error).message);
      }
    })();
    return () => {
      cancelled = true;
      abortRef.current?.abort();
      player.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [characterId]);

  // Load this character's voice engine and watch it until it's ready (the first use downloads the model).
  useEffect(() => {
    if (!voiceOn || !character) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    void api.voiceWarmup(voiceEngine).catch(() => undefined);
    const poll = async () => {
      try {
        const status = await api.voiceStatus(voiceEngine);
        if (stopped) return;
        setVoiceStatus(status);
        if (status.state === 'loading' || status.state === 'idle') timer = setTimeout(poll, 1500);
      } catch {
        /* backend restarting; try again shortly */
        if (!stopped) timer = setTimeout(poll, 3000);
      }
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [voiceOn, voiceEngine, character]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, draft]);

  async function openConversation(id: string) {
    player.stop();
    const data = await api.conversation(id);
    setConversation(data.conversation);
    setMessages(data.messages);
  }

  async function newConversation() {
    player.stop();
    const c = await api.createConversation(characterId);
    setConversations((list) => [c, ...list]);
    setConversation(c);
    setMessages([]);
    return c;
  }

  function toggleVoice() {
    const next = !voiceOn;
    setVoiceOn(next);
    try {
      localStorage.setItem(VOICE_PREF_KEY, next ? 'on' : 'off');
    } catch {
      /* private mode */
    }
    if (!next) player.stop();
    else {
      player.unlock();
      player.resetErrors();
      setVoiceError(null);
    }
  }

  function replay(text: string) {
    player.unlock();
    player.stop();
    for (const sentence of splitSentences(text)) player.say(sentence, voiceId, voiceSpeed);
  }

  const send = useCallback(
    async (text: string) => {
      setError(null);
      // Talking over the character stops her, like in a real conversation.
      player.stop();
      if (voiceUsable) player.unlock();
      const conv = conversation ?? (await newConversation());
      const controller = new AbortController();
      abortRef.current = controller;
      const splitter = new SentenceSplitter();
      const speak = (sentence: string) => {
        if (voiceUsable) player.say(sentence, voiceId, voiceSpeed);
      };
      setGenerating(true);
      setDraft('');
      try {
        await streamMessage(
          conv.id,
          text,
          (event) => {
            if (event.type === 'user_message') setMessages((m) => [...m, event.message]);
            if (event.type === 'delta') {
              setDraft((d) => (d ?? '') + event.text);
              splitter.push(event.text).forEach(speak);
            }
            if (event.type === 'done') {
              const rest = splitter.flush();
              if (rest) speak(rest);
              setMessages((m) => [...m, event.message]);
              setDraft(null);
            }
            if (event.type === 'error') setError(event.error);
          },
          controller.signal,
        );
      } catch (e) {
        setError((e as Error).message);
      } finally {
        if (controller.signal.aborted) {
          // The server kept the partial reply; reload to show it exactly as stored.
          await openConversation(conv.id).catch(() => undefined);
        }
        setDraft(null);
        setGenerating(false);
        abortRef.current = null;
        api.conversations(characterId).then(setConversations).catch(() => undefined);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [conversation, characterId, voiceUsable, voiceId, voiceSpeed],
  );

  function stopAll() {
    abortRef.current?.abort();
    player.stop();
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || generating) return;
    setInput('');
    void send(text);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) onSubmit(e);
  }

  const name = character?.card.name ?? '';
  const portraitState: PortraitState = speaking ? 'speaking' : generating ? (draft ? 'speaking' : 'thinking') : 'idle';
  const loadingVoice = voiceOn && (voiceStatus?.state === 'loading' || voiceStatus?.state === 'idle');

  return (
    <section className="talk">
      <aside className="talk-character">
        {character && (
          <Portrait
            name={name}
            image={character.card.portrait}
            state={portraitState}
            level={voiceUsable && speaking ? level : undefined}
          />
        )}
        <h1>{name}</h1>
        <p className="muted">{character?.card.tagline}</p>
        <p className="state-label">{stateLabel(portraitState, name)}</p>

        <div className="voice-row">
          <button className={`button small ghost ${voiceOn ? 'on' : ''}`} onClick={toggleVoice} aria-pressed={voiceOn}>
            {voiceOn ? 'Voice on' : 'Voice off'}
          </button>
          {speaking && (
            <button className="button small ghost" onClick={() => player.stop()}>
              Stop talking
            </button>
          )}
        </div>
        {loadingVoice && (
          <div className="voice-note">
            Preparing {name}'s voice
            {voiceStatus?.progress != null && voiceStatus.progress < 100
              ? ` (first time only, downloading ${voiceStatus.progress}%)`
              : '…'}
            {voiceStatus?.progress != null && (
              <div className="progress">
                <span style={{ width: `${voiceStatus.progress}%` }} />
              </div>
            )}
          </div>
        )}
        {voiceOn && voiceStatus?.state === 'error' && (
          <p className="voice-note">Voice unavailable: {voiceStatus.error}. Text still works.</p>
        )}
        {voiceOn && voiceStatus?.state === 'disabled' && (
          <p className="voice-note">Voice is turned off in .env (TTS_ENABLED=false).</p>
        )}
        {voiceError && voiceStatus?.state !== 'error' && <p className="voice-note">Voice problem: {voiceError}</p>}

        <div className="conversation-list">
          <div className="row spread">
            <h2>Conversations</h2>
            <button className="button small ghost" onClick={() => void newConversation()} disabled={generating}>
              New
            </button>
          </div>
          <ul>
            {conversations.map((c) => (
              <li key={c.id}>
                <button
                  className={`link ${c.id === conversation?.id ? 'active' : ''}`}
                  onClick={() => void openConversation(c.id)}
                  disabled={generating}
                >
                  <span>{c.title}</span>
                  <time>{new Date(c.updatedAt).toLocaleDateString()}</time>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </aside>

      <div className="talk-main">
        <div className="messages" aria-live="polite">
          {messages.length === 0 && draft === null && (
            <p className="empty muted">Say hello to {name || 'your companion'}. Casual mode: no corrections, just talk.</p>
          )}
          {messages.map((m) => (
            <div key={m.id} className={`bubble ${m.role} ${m.status}`}>
              {m.content}
              {m.status === 'interrupted' && <span className="tag">interrupted</span>}
              {m.role === 'assistant' && voiceUsable && m.content && (
                <button className="replay" onClick={() => replay(m.content)} title="Hear this again">
                  ▶ play
                </button>
              )}
            </div>
          ))}
          {draft !== null && (
            <div className="bubble assistant pending">
              {draft || <span className="typing" aria-label={`${name} is thinking`} />}
            </div>
          )}
          <div ref={endRef} />
        </div>

        {error && <div className="banner error">{error}</div>}

        <form className="composer" onSubmit={onSubmit}>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={`Message ${name}…`}
            rows={2}
            maxLength={8000}
            aria-label="Your message"
          />
          {generating || (speaking && !input.trim()) ? (
            <button type="button" className="button ghost" onClick={stopAll}>
              Stop
            </button>
          ) : (
            <button type="submit" className="button" disabled={!input.trim()}>
              Send
            </button>
          )}
        </form>
      </div>
    </section>
  );
}

function stateLabel(state: PortraitState, name: string) {
  switch (state) {
    case 'thinking':
      return `${name} is thinking…`;
    case 'speaking':
      return `${name} is talking`;
    case 'listening':
      return `${name} is listening`;
    default:
      return '';
  }
}
