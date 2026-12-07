import { CharacterCard } from '@avc/contracts';
import type { Repositories } from '../../repositories/types.ts';
import { ELENA_ID, elenaCard } from './seed/elena.ts';

/** Creates Elena on first run, so the app opens with a companion ready to talk. */
export function seedDefaultCharacters(repos: Repositories): boolean {
  if (repos.characters.listAllForExport().length > 0) return false;
  repos.characters.create(CharacterCard.parse(elenaCard), ELENA_ID);
  return true;
}

/**
 * Fills in fields added to the built-in characters after they were first saved
 * (for example Elena's time zone in Phase 2). Only fills gaps; never overwrites
 * anything the user has edited. Returns the names of characters it updated.
 */
export function upgradeSeededCharacters(repos: Repositories): string[] {
  const elena = repos.characters.get(ELENA_ID);
  if (!elena) return [];
  const seed = CharacterCard.parse(elenaCard);
  let changed = false;
  const card = structuredClone(elena.card);
  if (!card.timeZone && seed.timeZone) {
    card.timeZone = seed.timeZone;
    changed = true;
  }
  if (!card.voice.ttsVoice && seed.voice.ttsVoice) {
    card.voice.ttsVoice = seed.voice.ttsVoice;
    changed = true;
  }
  if (!changed) return [];
  repos.characters.update(ELENA_ID, card);
  return [card.name];
}

export { ELENA_ID };
