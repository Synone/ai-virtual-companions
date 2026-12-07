import { useEffect, useState, type FormEvent } from 'react';
import { MEMORY_CATEGORIES, type MemoryCategory, type MemoryItem, type MemoryScope } from '@avc/contracts';
import { api } from '../api.ts';

/** Inspect, add, edit, correct, pin and delete the memories in one scope. */
export function MemoryList({ scope, emptyText }: { scope: MemoryScope; emptyText: string }) {
  const [items, setItems] = useState<MemoryItem[]>([]);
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
  }, [scope, showHistory]);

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
      <label className="check">
        <input type="checkbox" checked={showHistory} onChange={(e) => setShowHistory(e.target.checked)} /> Show corrected (older) versions
      </label>
      {error && <div className="banner error">{error}</div>}
      {items.length === 0 && <p className="muted">{emptyText}</p>}
      <ul>
        {items.map((item) => (
          <li key={item.id} className={`memory ${item.status}`}>
            <span className="cat">{item.category}</span>
            {editing === item.id ? (
              <input value={editText} onChange={(e) => setEditText(e.target.value)} autoFocus />
            ) : (
              <span className="statement">
                {item.statement}
                {item.status === 'superseded' && <span className="tag">corrected</span>}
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
