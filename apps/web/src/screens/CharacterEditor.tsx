import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { KNOWN_MODELS, type CharacterCard } from '@avc/contracts';
import { api } from '../api.ts';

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
  voice: { description: '', accent: '', ttsVoice: '' },
  language: { defaultLevel: 'B2-C1', guidelines: [] },
  communicationPrinciples: [],
  learningBehaviour: [],
  appearance: {},
  backstory: [],
  backstoryUsage: [],
  relationship: { stage: 'new friend', description: '' },
};

/**
 * Basic character editor: the common fields as a form, and the complete
 * profile as JSON for everything else (personality, backstory, voice...).
 */
export function CharacterEditorScreen() {
  const { characterId } = useParams();
  const navigate = useNavigate();
  const [card, setCard] = useState<CharacterCard>(EMPTY_CARD);
  const [json, setJson] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!characterId) {
      setJson(JSON.stringify(EMPTY_CARD, null, 2));
      return;
    }
    api
      .character(characterId)
      .then((c) => {
        setCard(c.card);
        setJson(JSON.stringify(c.card, null, 2));
      })
      .catch((e: Error) => setError(e.message));
  }, [characterId]);

  function updateField<K extends keyof CharacterCard>(key: K, value: CharacterCard[K]) {
    const next = { ...card, [key]: value };
    setCard(next);
    setJson(JSON.stringify(next, null, 2));
  }

  function applyJson(text: string) {
    setJson(text);
    try {
      setCard(JSON.parse(text) as CharacterCard);
      setError(null);
    } catch {
      setError('The JSON has a syntax error; fix it before saving.');
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const saved = characterId ? await api.updateCharacter(characterId, card) : await api.createCharacter(card);
      navigate(`/talk/${saved.id}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!characterId) return;
    if (!confirm(`Delete ${card.name}? Conversations stay in your exported data, but the companion disappears.`)) return;
    await api.deleteCharacter(characterId);
    navigate('/');
  }

  return (
    <section className="page narrow">
      <header className="page-head">
        <h1>{characterId ? `Edit ${card.name}` : 'New companion'}</h1>
      </header>
      <form className="form" onSubmit={save}>
        <div className="grid-2">
          <label>
            Name
            <input value={card.name} onChange={(e) => updateField('name', e.target.value)} required />
          </label>
          <label>
            Age
            <input
              type="number"
              min={1}
              value={card.age ?? ''}
              onChange={(e) => updateField('age', e.target.value ? Number(e.target.value) : undefined)}
            />
          </label>
          <label>
            Gender
            <input value={card.gender} onChange={(e) => updateField('gender', e.target.value)} />
          </label>
          <label>
            Nationality
            <input value={card.nationality} onChange={(e) => updateField('nationality', e.target.value)} />
          </label>
          <label>
            Lives in
            <input value={card.location} onChange={(e) => updateField('location', e.target.value)} />
          </label>
          <label>
            Model
            <select
              value={card.model ?? ''}
              onChange={(e) => updateField('model', e.target.value || undefined)}
            >
              <option value="">App default</option>
              {KNOWN_MODELS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Tagline
          <input value={card.tagline} onChange={(e) => updateField('tagline', e.target.value)} />
        </label>
        <label>
          Occupation
          <input value={card.occupation} onChange={(e) => updateField('occupation', e.target.value)} />
        </label>
        <label>
          Portrait image URL (optional)
          <input
            value={card.portrait ?? ''}
            placeholder="/portraits/elena.png or https://…"
            onChange={(e) => updateField('portrait', e.target.value || undefined)}
          />
        </label>
        <details>
          <summary>Full profile (personality, backstory, voice…) as JSON</summary>
          <textarea className="code" value={json} onChange={(e) => applyJson(e.target.value)} rows={24} spellCheck={false} />
        </details>
        {error && <div className="banner error">{error}</div>}
        <div className="row">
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
