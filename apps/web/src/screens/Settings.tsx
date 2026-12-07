import { useEffect, useRef, useState, type FormEvent } from 'react';
import { KNOWN_MODELS, type AppSettings, type SystemStatus, type UsageSummary, type VoiceStatus } from '@avc/contracts';
import { api } from '../api.ts';

export function SettingsScreen({ status }: { status: SystemStatus | null }) {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [backups, setBackups] = useState<Array<{ name: string; sizeBytes: number; createdAt: string }>>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [voice, setVoice] = useState<VoiceStatus | null>(null);
  const [pocket, setPocket] = useState<VoiceStatus | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const refresh = () => {
    api.settings().then(setSettings).catch(() => undefined);
    api.usage().then(setUsage).catch(() => undefined);
    api.backups().then(setBackups).catch(() => undefined);
    api.voiceStatus('kokoro').then(setVoice).catch(() => undefined);
    api.voiceStatus('pocket').then(setPocket).catch(() => undefined);
  };
  useEffect(refresh, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setSettings(await api.saveSettings(settings));
    setMessage('Settings saved.');
    refresh();
  }

  async function backupNow() {
    const b = await api.createBackup();
    setMessage(`Backup saved: ${b.name}`);
    refresh();
  }

  async function importFile(file: File) {
    if (!confirm('Importing replaces ALL current data with the file’s contents. A backup is taken first. Continue?')) return;
    try {
      const result = await api.importData(JSON.parse(await file.text()));
      setMessage(`Imported ${Object.entries(result.imported).map(([k, v]) => `${v} ${k}`).join(', ')}.`);
      refresh();
    } catch (e) {
      setMessage(`Import failed: ${(e as Error).message}`);
    }
  }

  return (
    <section className="page narrow">
      <header className="page-head">
        <h1>Settings</h1>
      </header>
      {message && <div className="banner">{message}</div>}

      <h2>Conversation</h2>
      {settings && (
        <form className="form" onSubmit={save}>
          <div className="grid-2">
            <label>
              Default model
              <select value={settings.defaultModel} onChange={(e) => setSettings({ ...settings, defaultModel: e.target.value })}>
                {KNOWN_MODELS.map((m) => (
                  <option key={m} value={m}>
                    {m === 'claude-haiku-5-5' ? 'Claude Haiku 5.5 (budget)' : 'Claude Sonnet 5.5 (richer)'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Monthly spending cap (USD, 0 = none)
              <input
                type="number"
                min={0}
                step={0.5}
                value={settings.monthlyCapUsd}
                onChange={(e) => setSettings({ ...settings, monthlyCapUsd: Number(e.target.value) })}
              />
            </label>
            <label>
              Recent messages sent each turn
              <input
                type="number"
                min={4}
                max={60}
                value={settings.recentMessageWindow}
                onChange={(e) => setSettings({ ...settings, recentMessageWindow: Number(e.target.value) })}
              />
            </label>
            <label>
              Model for memory work
              <select value={settings.memoryModel} onChange={(e) => setSettings({ ...settings, memoryModel: e.target.value })}>
                {KNOWN_MODELS.map((m) => (
                  <option key={m} value={m}>
                    {m === 'claude-haiku-5-5' ? 'Claude Haiku 5.5 (recommended, ~$0.05 per hour of talk)' : 'Claude Sonnet 5.5 (about 20x the cost)'}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={settings.autoMemory}
              onChange={(e) => setSettings({ ...settings, autoMemory: e.target.checked })}
            />
            Automatic memory: companions save what you tell them after each reply (see the Memory screen)
          </label>
          <button className="button" type="submit">
            Save settings
          </button>
        </form>
      )}

      <h2>Usage this month</h2>
      {usage && (
        <div className="stats">
          <div>
            <strong>${usage.costUsd.toFixed(3)}</strong>
            <span>spent{usage.capUsd > 0 ? ` of $${usage.capUsd.toFixed(2)} cap` : ''}</span>
          </div>
          <div>
            <strong>{usage.replies}</strong>
            <span>replies</span>
          </div>
          <div>
            <strong>{(usage.inputTokens / 1000).toFixed(1)}k / {(usage.outputTokens / 1000).toFixed(1)}k</strong>
            <span>tokens in / out</span>
          </div>
        </div>
      )}
      {usage?.capReached && <div className="banner error">The monthly cap is reached. Raise it above to keep talking.</div>}

      <h2>Your data</h2>
      <p className="muted">
        Everything is stored on this computer{status ? ` in ${status.dataDir}` : ''}. A backup is taken automatically each day and before
        imports or upgrades.
      </p>
      <div className="row">
        <button className="button" onClick={() => void backupNow()}>
          Back up now
        </button>
        <a className="button ghost" href={api.exportUrl} download>
          Export everything (JSON)
        </a>
        <button className="button ghost" onClick={() => fileRef.current?.click()}>
          Import…
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void importFile(file);
            e.target.value = '';
          }}
        />
      </div>
      <ul className="backups">
        {backups.slice(0, 8).map((b) => (
          <li key={b.name}>
            <code>{b.name}</code> <span className="muted">{(b.sizeBytes / 1024).toFixed(0)} KB</span>
          </li>
        ))}
      </ul>
      <p className="muted small">To restore a backup, stop the app and run <code>npm run restore</code>.</p>

      <h2>Voice</h2>
      <p className="muted small">
        <strong>Kokoro</strong> (fast, clear): {describeVoice(voice)}
      </p>
      <p className="muted small">
        <strong>Pocket TTS</strong> (more natural intonation, by Kyutai): {describeVoice(pocket, 'Loads the first time a companion uses one of its voices (about 125 MB download).')}
      </p>
      <p className="muted small">Each companion's voice and speed are set in their profile (Companions → Edit).</p>

      <h2>System</h2>
      {status && (
        <p className="muted small">
          App {status.appVersion} · schema v{status.schemaVersion} · AI: {status.llmProvider}
          {status.llmReady ? '' : ' (not configured: add ANTHROPIC_API_KEY to .env)'}
        </p>
      )}
    </section>
  );
}

function describeVoice(status: VoiceStatus | null, idleText = 'Starting…'): string {
  if (status === null) return 'Checking…';
  switch (status.state) {
    case 'disabled':
      return 'Turned off (TTS_ENABLED=false in .env).';
    case 'ready':
      return 'Ready, running on this computer (free, private).';
    case 'idle':
      return idleText;
    case 'loading':
      return `Loading${status.progress != null && status.progress < 100 ? ` (downloading ${status.progress}%, first time only)` : '…'}`;
    case 'error':
      return `Could not load: ${status.error}`;
  }
}

