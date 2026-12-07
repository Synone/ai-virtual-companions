import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Character } from '@avc/contracts';
import { api } from '../api.ts';
import { Portrait } from '../components/Portrait.tsx';

export function CompanionsScreen() {
  const [characters, setCharacters] = useState<Character[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.characters().then(setCharacters).catch((e: Error) => setError(e.message));
  }, []);

  return (
    <section className="page">
      <header className="page-head">
        <h1>Who do you want to talk to?</h1>
        <Link className="button ghost" to="/companions/new">
          New companion
        </Link>
      </header>
      {error && <div className="banner error">{error}</div>}
      <div className="companion-grid">
        {characters?.map((c) => (
          <article key={c.id} className="companion-card">
            <Portrait name={c.card.name} image={c.card.portrait} size="small" />
            <div className="companion-info">
              <h2>{c.card.name}</h2>
              <p className="muted">{c.card.tagline}</p>
              <p className="meta">
                {[c.card.age, c.card.nationality, c.card.location].filter(Boolean).join(' · ')}
              </p>
              <p className="meta">Relationship: {c.card.relationship.stage}</p>
              <div className="row">
                <Link className="button" to={`/talk/${c.id}`}>
                  Talk to {c.card.name}
                </Link>
                <Link className="button ghost" to={`/companions/${c.id}/edit`}>
                  Edit
                </Link>
              </div>
            </div>
          </article>
        ))}
        {characters?.length === 0 && <p className="muted">No companions yet. Create one to get started.</p>}
      </div>
    </section>
  );
}
