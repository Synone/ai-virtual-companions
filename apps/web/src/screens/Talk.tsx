import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useParams } from 'react-router-dom';
import type { Character, Conversation, Message } from '@avc/contracts';
import { api, streamMessage } from '../api.ts';
import { Portrait, type PortraitState } from '../components/Portrait.tsx';

interface DraftReply {
  text: string;
}

export function TalkScreen() {
  const { characterId = '' } = useParams();
  const [character, setCharacter] = useState<Character | null>(null);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState<DraftReply | null>(null);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<PortraitState>('idle');
  const abortRef = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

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
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [characterId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, draft]);

  async function openConversation(id: string) {
    const data = await api.conversation(id);
    setConversation(data.conversation);
    setMessages(data.messages);
  }

  async function newConversation() {
    const c = await api.createConversation(characterId);
    setConversations((list) => [c, ...list]);
    setConversation(c);
    setMessages([]);
    return c;
  }

  const send = useCallback(
    async (text: string) => {
      setError(null);
      const conv = conversation ?? (await newConversation());
      const controller = new AbortController();
      abortRef.current = controller;
      setState('thinking');
      setDraft({ text: '' });
      try {
        await streamMessage(
          conv.id,
          text,
          (event) => {
            if (event.type === 'user_message') setMessages((m) => [...m, event.message]);
            if (event.type === 'delta') {
              setState('speaking');
              setDraft((d) => ({ text: (d?.text ?? '') + event.text }));
            }
            if (event.type === 'done') {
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
        setState('idle');
        abortRef.current = null;
        api.conversations(characterId).then(setConversations).catch(() => undefined);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [conversation, characterId],
  );

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || abortRef.current) return;
    setInput('');
    void send(text);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) onSubmit(e);
  }

  const busy = draft !== null;
  const name = character?.card.name ?? '';

  return (
    <section className="talk">
      <aside className="talk-character">
        {character && <Portrait name={name} image={character.card.portrait} state={state} />}
        <h1>{name}</h1>
        <p className="muted">{character?.card.tagline}</p>
        <p className="state-label">{stateLabel(state, name)}</p>

        <div className="conversation-list">
          <div className="row spread">
            <h2>Conversations</h2>
            <button className="button small ghost" onClick={() => void newConversation()} disabled={busy}>
              New
            </button>
          </div>
          <ul>
            {conversations.map((c) => (
              <li key={c.id}>
                <button
                  className={`link ${c.id === conversation?.id ? 'active' : ''}`}
                  onClick={() => void openConversation(c.id)}
                  disabled={busy}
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
          {messages.length === 0 && !draft && (
            <p className="empty muted">Say hello to {name || 'your companion'}. Casual mode: no corrections, just talk.</p>
          )}
          {messages.map((m) => (
            <div key={m.id} className={`bubble ${m.role} ${m.status}`}>
              {m.content}
              {m.status === 'interrupted' && <span className="tag">interrupted</span>}
            </div>
          ))}
          {draft && (
            <div className="bubble assistant pending">
              {draft.text || <span className="typing" aria-label={`${name} is thinking`} />}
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
          {busy ? (
            <button type="button" className="button ghost" onClick={() => abortRef.current?.abort()}>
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
