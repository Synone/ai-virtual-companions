import { useEffect, useState, type FormEvent } from 'react';
import { MEMORY_CATEGORIES, RELATIONSHIP_CATEGORIES, type MemoryCategory, type MemoryItem, type MemoryScope, type MemorySource } from '@avc/contracts';
import { api } from '../api.ts';

const isRelationship = (c: MemoryCategory) => (RELATIONSHIP_CATEGORIES as readonly string[]).includes(c);

/** Inspect, add, edit, correct, pin, share and delete the memories in one scope, with where each came from. */
export function MemoryList({
  scope,
  emptyText,
  characterName,
  reloadKey = 0,
}: {
  scope: MemoryScope;
  emptyText: string;
  /** Set for a character's private memory: enables "Share" and names her own statements. */
  characterName?: string;
  /** Changing it reloads the list (e.g. after background memory work). */
  reloadKey?: number;
}) {
  const [items, setItems] = useState<MemoryItem[]>([]);
  const [filter, setFilter] = useState<'all' | 'user' | 'relationship'>('all');
  const [sources, setSources] = useState<Record<string, MemorySource[] | 'loading'>>({});
  const [showHistory, setShowHistory] = useState(false);
  const [statement, setStatement] = useState('');
  const [category, setCategory] = useState<MemoryCategory>('other');
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    api
      .memories(scope, showHistory)
      .then(setItems)
      .catch((e: Error) => setError(e.message));

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, showHistory, reloadKey]);

  const label = (c: MemoryCategory) =>
    c === 'self' ? `${characterName ?? 'Companion'} said` : c === 'thread' ? 'follow-up' : c;
  const visible = items.filter((m) =>
    filter === 'all' ? true : filter === 'relationship' ? isRelationship(m.category) : !isRelationship(m.category),
  );

  async function toggleSources(item: MemoryItem) {
    if (sources[item.id]) {
      setSources(({ [item.id]: _, ...rest }) => rest);
      return;
    }
    setSources((s) => ({ ...s, [item.id]: 'loading' }));
    const list = await api.memorySources(item.id).catch(() => []);
    setSources((s) => ({ ...s, [item.id]: list }));
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!statement.trim()) return;
    await api.createMemory({ scope, category, statement: statement.trim() });
    setStatement('');
    void load();
  }

  async function saveCorrection(item: MemoryItem) {
    if (editText.trim() && editText.trim() !== item.statement) await api.correctMemory(item.id, editText.trim());
    setEditing(null);
    void load();
  }

  return (
    <div className="memory-list">
      <form className="row add-memory" onSubmit={add}>
        <select value={category} onChange={(e) => setCategory(e.target.value as MemoryCategory)} aria-label="Category">
          {MEMORY_CATEGORIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <input value={statement} onChange={(e) => setStatement(e.target.value)} placeholder="Add a fact, e.g. “Has a younger brother who studies law”" />
        <button className="button" type="submit">
          Add
        </button>
      </form>
      <div className="row memory-filters">
        {characterName && (
          <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} aria-label="Show">
            <option value="all">Everything</option>
            <option value="user">Facts about you</option>
            <option value="relationship">Follow-ups, moments, what {characterName} said</option>
          </select>
        )}
        <label className="check">
          <input type="checkbox" checked={showHistory} onChange={(e) => setShowHistory(e.target.checked)} /> Show corrected and resolved
        </label>
      </div>
      {error && <div className="banner error">{error}</div>}
      {visible.length === 0 && <p className="muted">{emptyText}</p>}
      <ul>
        {visible.map((item) => (
          <li key={item.id} className={`memory ${item.status}`}>
            <span className="cat">{label(item.category)}</span>
            {editing === item.id ? (
              <input value={editText} onChange={(e) => setEditText(e.target.value)} autoFocus />
            ) : (
              <span className="statement">
                {item.statement}
                {item.status === 'superseded' && <span className="tag">{item.category === 'thread' ? 'resolved' : 'corrected'}</span>}
                {item.sourceMessageIds.length > 0 && (
                  <button className="tag tag-button" title="Show the messages this came from" onClick={() => void toggleSources(item)}>
                    {sources[item.id] ? 'hide source' : 'source'}
                  </button>
                )}
                {sources[item.id] && (
                  <span className="sources">
                    {sources[item.id] === 'loading'
                      ? 'Loading…'
                      : (sources[item.id] as MemorySource[]).map((src) => (
                          <span key={src.messageId} className="source">
                            <span className="muted">
                              {src.role === 'user' ? 'You' : (characterName ?? 'Companion')}, {new Date(src.createdAt).toLocaleDateString()}:
                            </span>{' '}
                            “{src.content.length > 220 ? `${src.content.slice(0, 217)}…` : src.content}”
                          </span>
                        ))}
                  </span>
                )}
              </span>
            )}
            {item.status === 'active' && (
              <span className="actions">
                {editing === item.id ? (
                  <>
                    <button className="button small" onClick={() => void saveCorrection(item)}>
                      Save
                    </button>
                    <button className="button small ghost" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className={`button small ghost ${item.pinned ? 'on' : ''}`}
                      title="Pinned memories are always included"
                      onClick={() => void api.updateMemory(item.id, { pinned: !item.pinned }).then(load)}
                    >
                      {item.pinned ? 'Pinned' : 'Pin'}
                    </button>
                    {characterName && !isRelationship(item.category) && (
                      <button
                        className="button small ghost"
                        title="Move to the shared profile, so every companion knows it"
                        onClick={() => void api.updateMemory(item.id, { scope: 'shared' }).then(load)}
                      >
                        Share
                      </button>
                    )}
                    <button
                      className="button small ghost"
                      onClick={() => {
                        setEditing(item.id);
                        setEditText(item.statement);
                      }}
                    >
                      Correct
                    </button>
                    <button
                      className="button small ghost danger"
                      onClick={() => {
                        if (confirm('Delete this memory permanently?')) void api.deleteMemory(item.id).then(load);
                      }}
                    >
                      Delete
                    </button>
                  </>
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
