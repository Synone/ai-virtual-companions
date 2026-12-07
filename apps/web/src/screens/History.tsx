import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { Character, Message } from '@avc/contracts';
import { api } from '../api.ts';

export function HistoryScreen() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Array<Message & { characterId: string }> | null>(null);
  const [characters, setCharacters] = useState<Record<string, Character>>({});

  useEffect(() => {
    api
      .characters()
      .then((list) => setCharacters(Object.fromEntries(list.map((c) => [c.id, c]))))
      .catch(() => undefined);
  }, []);

  async function search(e: FormEvent) {
    e.preventDefault();
    if (query.trim()) setResults(await api.searchHistory(query.trim()));
  }

  return (
    <section className="page narrow">
      <header className="page-head">
        <h1>Conversation history</h1>
      </header>
      <form className="row" onSubmit={search}>
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search everything you've talked about" />
        <button className="button" type="submit">
          Search
        </button>
      </form>
      {results?.length === 0 && <p className="muted">Nothing found.</p>}
      <ul className="results">
        {results?.map((m) => {
          const name = characters[m.characterId]?.card.name ?? 'Companion';
          return (
            <li key={m.id}>
              <div className="meta">
                {m.role === 'user' ? 'You' : name} · {new Date(m.createdAt).toLocaleString()} ·{' '}
                <Link to={`/talk/${m.characterId}`}>open {name}</Link>
              </div>
              <p>{m.content}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
