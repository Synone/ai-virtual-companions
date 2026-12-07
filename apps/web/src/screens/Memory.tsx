import { useEffect, useState } from 'react';
import type { Character } from '@avc/contracts';
import { api } from '../api.ts';
import { MemoryList } from '../components/MemoryList.tsx';

export function MemoryScreen() {
  const [characters, setCharacters] = useState<Character[]>([]);
  const [selected, setSelected] = useState<string>('shared');

  useEffect(() => {
    api.characters().then(setCharacters).catch(() => undefined);
  }, []);

  const scope = selected === 'shared' ? 'shared' : `character:${selected}`;
  const who = characters.find((c) => c.id === selected)?.card.name;

  return (
    <section className="page narrow">
      <header className="page-head">
        <h1>Memory</h1>
      </header>
      <p className="muted">
        Shared memories are visible to every companion. Each companion also has private memories that others can't see.
        In Phase 3, companions will propose memories from your conversations automatically; for now you can add them here.
      </p>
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
      <MemoryList
        key={scope}
        scope={scope}
        emptyText={selected === 'shared' ? 'No shared memories yet.' : `${who ?? 'This companion'} has no private memories yet.`}
      />
    </section>
  );
}
