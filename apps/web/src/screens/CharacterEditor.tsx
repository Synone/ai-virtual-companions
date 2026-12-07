import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  DEFAULT_VOICE,
  KNOWN_MODELS,
  VOICE_OPTIONS,
  voiceEngineOf,
  type BackstoryChapter,
  type CharacterCard,
  type VoiceList,
  type VoiceStatus,
} from '@avc/contracts';
import { api } from '../api.ts';
import { VoicePlayer } from '../voice/player.ts';

const EMPTY_CARD: CharacterCard = {
  name: '',
  gender: '',
  tagline: '',
  nationality: '',
  location: '',
  occupation: '',
  archetype: '',
  personality: {
    traits: [],
    conversationalStyle: '',
    behaviours: [],
    strengths: [],
    imperfections: [],
    philosophy: '',
    toneGuardrail: '',
  },
  interests: [],
  likes: [],
  dislikes: [],
  voice: { description: '', accent: '', ttsVoice: DEFAULT_VOICE, speed: 1 },
  language: { defaultLevel: 'B2-C1', guidelines: [] },
  communicationPrinciples: [],
  learningBehaviour: [],
  appearance: {},
  backstory: [],
  backstoryUsage: [],
  relationship: { stage: 'new friend', description: '' },
};

/** Removes blank list lines and empty optional fields before saving. */
function tidy(card: CharacterCard): CharacterCard {
  const lines = (list: string[]) => list.map((s) => s.trim()).filter(Boolean);
  return {
    ...card,
    name: card.name.trim(),
    personality: {
      ...card.personality,
      traits: lines(card.personality.traits),
      behaviours: lines(card.personality.behaviours),
      strengths: lines(card.personality.strengths),
      imperfections: lines(card.personality.imperfections),
    },
    interests: lines(card.interests),
    likes: lines(card.likes),
    dislikes: lines(card.dislikes),
    language: { ...card.language, guidelines: lines(card.language.guidelines) },
    communicationPrinciples: lines(card.communicationPrinciples),
    learningBehaviour: lines(card.learningBehaviour),
    backstory: card.backstory.filter((c) => c.title.trim() || c.text.trim()),
    backstoryUsage: lines(card.backstoryUsage),
    timeZone: card.timeZone?.trim() || undefined,
    portrait: card.portrait?.trim() || undefined,
  };
}

export function CharacterEditorScreen() {
  const { characterId } = useParams();
  const navigate = useNavigate();
  const [card, setCard] = useState<CharacterCard>(EMPTY_CARD);
  const [json, setJson] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const player = useMemo(() => new VoicePlayer({ onError: setVoiceError }), []);
  const [pocketVoices, setPocketVoices] = useState<VoiceList['voices']>([]);
  const [engineStatus, setEngineStatus] = useState<VoiceStatus | null>(null);
  const selectedVoice = card.voice.ttsVoice || DEFAULT_VOICE;
  const selectedEngine = voiceEngineOf(selectedVoice);

  const loadPocketVoices = () =>
    api
      .voices()
      .then((lists) => setPocketVoices(lists.find((l) => l.engine === 'pocket')?.voices ?? []))
      .catch(() => undefined);
  useEffect(() => {
    void loadPocketVoices();
  }, []);

  // Picking a Pocket TTS voice starts loading it (the first time downloads ~125 MB) and shows progress.
  useEffect(() => {
    if (selectedEngine !== 'pocket') {
      setEngineStatus(null);
      return;
    }
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const status = await api.voiceStatus('pocket');
        if (stopped) return;
        setEngineStatus(status);
        if (status.state === 'loading' || status.state === 'idle') timer = setTimeout(poll, 1500);
        else if (status.state === 'ready') void loadPocketVoices();
      } catch {
        if (!stopped) timer = setTimeout(poll, 3000);
      }
    };
    void api.voiceWarmup('pocket').catch(() => undefined).then(poll);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [selectedEngine]);

  useEffect(() => {
    if (!characterId) return;
    api
      .character(characterId)
      .then((c) => setCard(c.card))
      .catch((e: Error) => setError(e.message));
    return () => player.stop();
  }, [characterId, player]);

  const set = (patch: Partial<CharacterCard>) => setCard((c) => ({ ...c, ...patch }));
  const setPersonality = (patch: Partial<CharacterCard['personality']>) =>
    setCard((c) => ({ ...c, personality: { ...c.personality, ...patch } }));
  const setVoice = (patch: Partial<CharacterCard['voice']>) => setCard((c) => ({ ...c, voice: { ...c.voice, ...patch } }));

  function preview() {
    setVoiceError(null);
    player.resetErrors();
    player.unlock();
    player.stop();
    const name = card.name.trim() || 'your new companion';
    player.say(`Hi, I'm ${name}. It's lovely to finally talk to you.`, card.voice.ttsVoice || DEFAULT_VOICE, card.voice.speed);
  }

  function setChapter(index: number, patch: Partial<BackstoryChapter>) {
    setCard((c) => ({ ...c, backstory: c.backstory.map((ch, i) => (i === index ? { ...ch, ...patch } : ch)) }));
  }

  function moveChapter(index: number, delta: number) {
    setCard((c) => {
      const list = [...c.backstory];
      const target = index + delta;
      if (target < 0 || target >= list.length) return c;
      [list[index], list[target]] = [list[target]!, list[index]!];
      return { ...c, backstory: list };
    });
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      let toSave = tidy(card);
      if (json !== null) toSave = tidy(JSON.parse(json) as CharacterCard);
      const saved = characterId ? await api.updateCharacter(characterId, toSave) : await api.createCharacter(toSave);
      navigate(`/talk/${saved.id}`);
    } catch (err) {
      setError(err instanceof SyntaxError ? 'The advanced JSON has a syntax error.' : (err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!characterId) return;
    if (!confirm(`Delete ${card.name}? Their conversations stay in your exported data, but the companion disappears.`)) return;
    await api.deleteCharacter(characterId);
    navigate('/');
  }

  return (
    <section className="page narrow">
      <header className="page-head">
        <h1>{characterId ? `Edit ${card.name}` : 'New companion'}</h1>
      </header>
      <form className="form" onSubmit={save}>
        <Section title="Who they are">
          <div className="grid-2">
            <Field label="Name">
              <input value={card.name} onChange={(e) => set({ name: e.target.value })} required />
            </Field>
            <Field label="Age">
              <input
                type="number"
                min={1}
                value={card.age ?? ''}
                onChange={(e) => set({ age: e.target.value ? Number(e.target.value) : undefined })}
              />
            </Field>
            <Field label="Gender">
              <input value={card.gender} onChange={(e) => set({ gender: e.target.value })} />
            </Field>
            <Field label="Nationality">
              <input value={card.nationality} onChange={(e) => set({ nationality: e.target.value })} />
            </Field>
            <Field label="Lives in">
              <input value={card.location} onChange={(e) => set({ location: e.target.value })} />
            </Field>
            <Field label="Time zone (e.g. Europe/London)">
              <input value={card.timeZone ?? ''} onChange={(e) => set({ timeZone: e.target.value })} placeholder="Europe/London" />
            </Field>
          </div>
          <Field label="Tagline">
            <input value={card.tagline} onChange={(e) => set({ tagline: e.target.value })} />
          </Field>
          <Field label="Occupation">
            <input value={card.occupation} onChange={(e) => set({ occupation: e.target.value })} />
          </Field>
          <div className="grid-2">
            <Field label="Archetype">
              <input value={card.archetype} onChange={(e) => set({ archetype: e.target.value })} />
            </Field>
            <Field label="Claude model">
              <select value={card.model ?? ''} onChange={(e) => set({ model: e.target.value || undefined })}>
                <option value="">App default</option>
                {KNOWN_MODELS.map((m) => (
                  <option key={m} value={m}>
                    {m === 'claude-haiku-5-5' ? 'Claude Haiku 5.5 (budget)' : 'Claude Sonnet 5.5 (richer)'}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Portrait image URL (optional)">
            <input value={card.portrait ?? ''} placeholder="https://… or /portraits/name.png" onChange={(e) => set({ portrait: e.target.value })} />
          </Field>
        </Section>

        <Section title="Voice and language">
          <div className="grid-2">
            <Field label="Voice">
              <select value={selectedVoice} onChange={(e) => setVoice({ ttsVoice: e.target.value })}>
                {(['British', 'American'] as const).map((accent) => (
                  <optgroup key={accent} label={`Kokoro · ${accent} English`}>
                    {VOICE_OPTIONS.filter((v) => v.accent === accent).map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} ({v.gender.toLowerCase()}, quality {v.grade})
                      </option>
                    ))}
                  </optgroup>
                ))}
                {pocketVoices.length > 0 && (
                  <optgroup label="Pocket TTS · more natural intonation">
                    {pocketVoices.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </Field>
            <Field label={`Speaking speed: ${card.voice.speed.toFixed(2)}×`}>
              <div className="range-row">
                <input
                  type="range"
                  min={0.7}
                  max={1.3}
                  step={0.05}
                  value={card.voice.speed}
                  onChange={(e) => setVoice({ speed: Number(e.target.value) })}
                />
                <button type="button" className="button small ghost" onClick={preview}>
                  Preview
                </button>
              </div>
            </Field>
          </div>
          {selectedEngine === 'pocket' && engineStatus && engineStatus.state !== 'ready' && (
            <p className="voice-note">
              {engineStatus.state === 'error'
                ? `Pocket TTS could not load: ${engineStatus.error}`
                : `Getting Pocket TTS ready${engineStatus.progress != null && engineStatus.progress < 100 ? ` (first time only, downloading ${engineStatus.progress}%)` : '…'}`}
            </p>
          )}
          {selectedEngine === 'pocket' && <p className="meta">Pocket TTS ignores the speed slider. Voices by Kyutai (CC-BY-4.0).</p>}
          {voiceError && <p className="voice-note">Voice problem: {voiceError}</p>}
          <Field label="Accent, in words (for the character's own sense of how they speak)">
            <input value={card.voice.accent} onChange={(e) => setVoice({ accent: e.target.value })} />
          </Field>
          <Field label="How the voice should sound">
            <textarea rows={2} value={card.voice.description} onChange={(e) => setVoice({ description: e.target.value })} />
          </Field>
          <div className="grid-2">
            <Field label="Default English level">
              <input
                value={card.language.defaultLevel}
                onChange={(e) => setCard((c) => ({ ...c, language: { ...c.language, defaultLevel: e.target.value } }))}
              />
            </Field>
          </div>
          <ListField
            label="Language guidelines (one per line)"
            value={card.language.guidelines}
            onChange={(guidelines) => setCard((c) => ({ ...c, language: { ...c.language, guidelines } }))}
          />
        </Section>

        <Section title="Personality">
          <Field label="Traits (comma-separated)">
            <input
              value={card.personality.traits.join(', ')}
              onChange={(e) => setPersonality({ traits: e.target.value.split(',').map((s) => s.trimStart()) })}
            />
          </Field>
          <Field label="Conversational style">
            <textarea rows={2} value={card.personality.conversationalStyle} onChange={(e) => setPersonality({ conversationalStyle: e.target.value })} />
          </Field>
          <ListField label="Typical behaviour (one per line)" value={card.personality.behaviours} onChange={(behaviours) => setPersonality({ behaviours })} />
          <div className="grid-2">
            <ListField label="Strengths" value={card.personality.strengths} onChange={(strengths) => setPersonality({ strengths })} />
            <ListField label="Imperfections" value={card.personality.imperfections} onChange={(imperfections) => setPersonality({ imperfections })} />
          </div>
          <Field label="Outlook on life, in their own words">
            <textarea rows={2} value={card.personality.philosophy} onChange={(e) => setPersonality({ philosophy: e.target.value })} />
          </Field>
          <Field label="Tone guardrail">
            <input value={card.personality.toneGuardrail} onChange={(e) => setPersonality({ toneGuardrail: e.target.value })} />
          </Field>
        </Section>

        <Section title="Interests and tastes">
          <ListField label="Interests (one per line)" value={card.interests} onChange={(interests) => set({ interests })} />
          <div className="grid-2">
            <ListField label="Likes" value={card.likes} onChange={(likes) => set({ likes })} />
            <ListField label="Dislikes" value={card.dislikes} onChange={(dislikes) => set({ dislikes })} />
          </div>
        </Section>

        <Section title="Life story" hint="The character never recites this; it shapes what they say and is revealed gradually.">
          {card.backstory.map((chapter, i) => (
            <div className="chapter" key={i}>
              <div className="grid-2">
                <Field label="Chapter title">
                  <input value={chapter.title} onChange={(e) => setChapter(i, { title: e.target.value })} />
                </Field>
                <Field label="Period (e.g. 18–22)">
                  <input value={chapter.period ?? ''} onChange={(e) => setChapter(i, { period: e.target.value || undefined })} />
                </Field>
              </div>
              <Field label="What happened">
                <textarea rows={4} value={chapter.text} onChange={(e) => setChapter(i, { text: e.target.value })} />
              </Field>
              <div className="row">
                <button type="button" className="button small ghost" onClick={() => moveChapter(i, -1)} disabled={i === 0}>
                  Move up
                </button>
                <button type="button" className="button small ghost" onClick={() => moveChapter(i, 1)} disabled={i === card.backstory.length - 1}>
                  Move down
                </button>
                <button
                  type="button"
                  className="button small ghost danger"
                  onClick={() => setCard((c) => ({ ...c, backstory: c.backstory.filter((_, j) => j !== i) }))}
                >
                  Remove chapter
                </button>
              </div>
            </div>
          ))}
          <div className="row">
            <button
              type="button"
              className="button small ghost"
              onClick={() => setCard((c) => ({ ...c, backstory: [...c.backstory, { title: '', text: '' }] }))}
            >
              Add chapter
            </button>
          </div>
          <ListField label="How the story shows up in conversation (one per line)" value={card.backstoryUsage} onChange={(backstoryUsage) => set({ backstoryUsage })} />
        </Section>

        <Section title="How they talk with you">
          <ListField label="Communication principles (one per line)" value={card.communicationPrinciples} onChange={(communicationPrinciples) => set({ communicationPrinciples })} />
          <ListField label="English-learning behaviour (one per line)" value={card.learningBehaviour} onChange={(learningBehaviour) => set({ learningBehaviour })} />
          <div className="grid-2">
            <Field label="Relationship stage">
              <input
                value={card.relationship.stage}
                onChange={(e) => setCard((c) => ({ ...c, relationship: { ...c.relationship, stage: e.target.value } }))}
              />
            </Field>
          </div>
          <Field label="About your relationship">
            <textarea
              rows={2}
              value={card.relationship.description}
              onChange={(e) => setCard((c) => ({ ...c, relationship: { ...c.relationship, description: e.target.value } }))}
            />
          </Field>
        </Section>

        <Section title="Appearance" hint="Used for the portrait and the 3D model later. One “part: description” per line.">
          <textarea
            rows={6}
            value={Object.entries(card.appearance)
              .map(([k, v]) => `${k}: ${v}`)
              .join('\n')}
            onChange={(e) =>
              set({
                appearance: Object.fromEntries(
                  e.target.value
                    .split('\n')
                    .map((line) => {
                      const at = line.indexOf(':');
                      return at === -1 ? [line.trim(), ''] : [line.slice(0, at).trim(), line.slice(at + 1).trim()];
                    })
                    .filter(([k]) => k),
                ),
              })
            }
          />
        </Section>

        <details
          onToggle={(e) => setJson((e.target as HTMLDetailsElement).open ? JSON.stringify(card, null, 2) : null)}
        >
          <summary>Advanced: edit the whole profile as JSON</summary>
          {json !== null && (
            <>
              <p className="muted small">While this is open, Save uses the JSON below instead of the form.</p>
              <textarea className="code" value={json} onChange={(e) => setJson(e.target.value)} rows={24} spellCheck={false} />
            </>
          )}
        </details>

        {error && <div className="banner error">{error}</div>}
        <div className="row sticky-actions">
          <button className="button" type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </button>
          {characterId && (
            <button className="button danger ghost" type="button" onClick={() => void remove()}>
              Delete companion
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset className="editor-section form">
      <h2>{title}</h2>
      {hint && <p className="hint">{hint}</p>}
      {children}
    </fieldset>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label>
      {label}
      {children}
    </label>
  );
}

function ListField({ label, value, onChange }: { label: string; value: string[]; onChange: (lines: string[]) => void }) {
  return (
    <Field label={label}>
      <textarea rows={Math.min(8, Math.max(3, value.length + 1))} value={value.join('\n')} onChange={(e) => onChange(e.target.value.split('\n'))} />
    </Field>
  );
}
