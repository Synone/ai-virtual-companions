import { useEffect, useState } from 'react';
import type { Character, MemoryActivity, RelationshipState } from '@avc/contracts';
import { api } from '../api.ts';
import { MemoryList } from '../components/MemoryList.tsx';

export function MemoryScreen() {
  const [characters, setCharacters] = useState<Character[]>([]);
  const [selected, setSelected] = useState<string>('shared');
  const [relationship, setRelationship] = useState<RelationshipState | null>(null);
  const [activity, setActivity] = useState<MemoryActivity | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [learning, setLearning] = useState(false);

  useEffect(() => {
    api.characters().then(setCharacters).catch(() => undefined);
    api.memoryActivity().then(setActivity).catch(() => undefined);
  }, []);

  useEffect(() => {
    setRelationship(null);
    if (selected !== 'shared') api.relationship(selected).then(setRelationship).catch(() => undefined);
  }, [selected, reloadKey]);

  // While background memory work runs, refresh the list as it finishes.
  useEffect(() => {
    if (!learning && !(activity && activity.pending > 0)) return;
    const timer = setTimeout(async () => {
      const next = await api.memoryActivity().catch(() => null);
      if (!next) return;
      setActivity(next);
      if (next.pending === 0) {
        setLearning(false);
        setReloadKey((k) => k + 1);
      }
    }, 2000);
    return () => clearTimeout(timer);
  }, [learning, activity]);

  const scope = selected === 'shared' ? 'shared' : `character:${selected}`;
  const who = characters.find((c) => c.id === selected)?.card.name;

  async function learn() {
    if (selected === 'shared') return;
    setLearning(true);
    setActivity(await api.learnFromHistory(selected).catch(() => null));
  }

  return (
    <section className="page narrow">
      <header className="page-head">
        <h1>Memory</h1>
      </header>
      <p className="muted">
        Companions remember what you tell them: after each reply, a small model reads the new messages and saves lasting facts,
        each linked to the message it came from. Facts stay private to one companion unless you share them. The shared profile is
        visible to every companion and only changes when you edit it.
      </p>
      <MemoryStatus activity={activity} />
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={selected === 'shared'} onClick={() => setSelected('shared')}>
          Shared profile
        </button>
        {characters.map((c) => (
          <button key={c.id} role="tab" aria-selected={selected === c.id} onClick={() => setSelected(c.id)}>
            {c.card.name}'s memories
          </button>
        ))}
      </div>

      {relationship && who && <RelationshipPanel state={relationship} name={who} />}
      {selected !== 'shared' && (
        <div className="row">
          <button className="button small ghost" disabled={learning} onClick={() => void learn()}>
            {learning ? 'Reading past conversations…' : 'Learn from past conversations'}
          </button>
          <span className="muted small">
            Reads conversations {who ?? 'this companion'} hasn't read for memories yet. Uses Claude Haiku (about $0.001 per conversation).
          </span>
        </div>
      )}

      <MemoryList
        key={scope}
        scope={scope}
        characterName={selected === 'shared' ? undefined : who}
        reloadKey={reloadKey}
        emptyText={selected === 'shared' ? 'No shared memories yet.' : `${who ?? 'This companion'} has no private memories yet.`}
      />
    </section>
  );
}

function MemoryStatus({ activity }: { activity: MemoryActivity | null }) {
  if (!activity) return null;
  const search = activity.search;
  const searchText =
    search.state === 'ready'
      ? 'ready'
      : search.state === 'loading'
        ? `getting ready${search.progress != null && search.progress < 100 ? ` (downloading ${search.progress}%, first time only)` : '…'}`
        : search.state === 'error'
          ? `keywords only (${search.error})`
          : search.state === 'disabled'
            ? 'keywords only'
            : 'starting…';
  return (
    <p className="muted small">
      Automatic memory: {activity.autoMemory ? 'on' : 'off (turn it on in Settings)'} · Memory search: {searchText}
      {activity.pending > 0 && ` · working (${activity.pending})…`}
      {activity.lastError && <span className="voice-note"> · Last problem: {activity.lastError}</span>}
    </p>
  );
}

function RelationshipPanel({ state, name }: { state: RelationshipState; name: string }) {
  const since = state.firstTalkedAt ? new Date(state.firstTalkedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : null;
  return (
    <div className="relationship">
      <h2>You and {name}</h2>
      <p className="muted small">
        {state.stage.charAt(0).toUpperCase() + state.stage.slice(1)}
        {since ? ` · first talked ${since} · ${state.conversationCount} conversation${state.conversationCount === 1 ? '' : 's'}, ${state.messageCount} messages` : ' · you haven’t talked yet'}
      </p>
      {state.openThreads.length > 0 && (
        <>
          <strong className="small">{name} wants to follow up on</strong>
          <ul className="small">
            {state.openThreads.map((t) => (
              <li key={t.id}>{t.statement}</li>
            ))}
          </ul>
        </>
      )}
      {state.recentSessions.length > 0 && (
        <details>
          <summary className="small">{name}'s notes on your recent conversations</summary>
          <ul className="small">
            {state.recentSessions.map((s) => (
              <li key={s.conversationId}>
                <span className="muted">{new Date(s.date).toLocaleDateString()} · {s.title}:</span> {s.summary}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
