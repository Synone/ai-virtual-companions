import { CharacterCard } from '@avc/contracts';
import type { Repositories } from '../../repositories/types.ts';
import { ELENA_ID, elenaCard } from './seed/elena.ts';

/** Creates Elena on first run, so the app opens with a companion ready to talk. */
export function seedDefaultCharacters(repos: Repositories): boolean {
  if (repos.characters.listAllForExport().length > 0) return false;
  repos.characters.create(CharacterCard.parse(elenaCard), ELENA_ID);
  return true;
}

export { ELENA_ID };
