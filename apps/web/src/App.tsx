import { useEffect, useState } from 'react';
import { NavLink, Route, Routes } from 'react-router-dom';
import type { SystemStatus } from '@avc/contracts';
import { api } from './api.ts';
import { CompanionsScreen } from './screens/Companions.tsx';
import { TalkScreen } from './screens/Talk.tsx';
import { CharacterEditorScreen } from './screens/CharacterEditor.tsx';
import { MemoryScreen } from './screens/Memory.tsx';
import { ProfileScreen } from './screens/Profile.tsx';
import { HistoryScreen } from './screens/History.tsx';
import { SettingsScreen } from './screens/Settings.tsx';

export function App() {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    api
      .status()
      .then(setStatus)
      .catch(() => setOffline(true));
  }, []);

  return (
    <div className="shell">
      <nav className="rail" aria-label="Main">
        <div className="brand" title="AI Virtual Companions">
          <span className="brand-mark" aria-hidden />
        </div>
        <NavLink to="/" end>Companions</NavLink>
        <NavLink to="/memory">Memory</NavLink>
        <NavLink to="/profile">You</NavLink>
        <NavLink to="/history">History</NavLink>
        <NavLink to="/settings">Settings</NavLink>
        <div className="rail-foot">
          {status && !status.llmReady && <span className="pill warn">No API key</span>}
          {status?.llmProvider === 'fake' && <span className="pill">Offline mode</span>}
        </div>
      </nav>
      <main className="stage">
        {offline && (
          <div className="banner error">
            Can't reach the local backend. Start it with <code>npm run dev</code> in the project folder.
          </div>
        )}
        <Routes>
          <Route path="/" element={<CompanionsScreen />} />
          <Route path="/talk/:characterId" element={<TalkScreen />} />
          <Route path="/companions/new" element={<CharacterEditorScreen />} />
          <Route path="/companions/:characterId/edit" element={<CharacterEditorScreen />} />
          <Route path="/memory" element={<MemoryScreen />} />
          <Route path="/profile" element={<ProfileScreen />} />
          <Route path="/history" element={<HistoryScreen />} />
          <Route path="/settings" element={<SettingsScreen status={status} />} />
        </Routes>
      </main>
    </div>
  );
}
