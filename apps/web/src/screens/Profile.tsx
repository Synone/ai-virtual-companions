import { useEffect, useState, type FormEvent } from 'react';
import type { UserProfile } from '@avc/contracts';
import { api } from '../api.ts';
import { MemoryList } from '../components/MemoryList.tsx';

export function ProfileScreen() {
  const [profile, setProfile] = useState<UserProfile>({ displayName: '', about: '' });
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api.profile().then(setProfile).catch(() => undefined);
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    setProfile(await api.saveProfile(profile));
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  return (
    <section className="page narrow">
      <header className="page-head">
        <h1>About you</h1>
      </header>
      <p className="muted">Everything on this page is shared with all your companions.</p>
      <form className="form" onSubmit={save}>
        <label>
          What should companions call you?
          <input
            value={profile.displayName}
            maxLength={80}
            onChange={(e) => setProfile({ ...profile, displayName: e.target.value })}
          />
        </label>
        <label>
          A few lines about yourself
          <textarea
            rows={4}
            maxLength={2000}
            value={profile.about}
            onChange={(e) => setProfile({ ...profile, about: e.target.value })}
            placeholder="Work, family, what you're into, what you're working towards…"
          />
        </label>
        <div className="row">
          <button className="button" type="submit">
            Save
          </button>
          {saved && <span className="muted">Saved</span>}
        </div>
      </form>
      <h2>Shared facts</h2>
      <MemoryList scope="shared" emptyText="No shared facts yet." />
    </section>
  );
}
