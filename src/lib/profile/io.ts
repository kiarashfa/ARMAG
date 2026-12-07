/**
 * Reads and writes the save (profile and armory) in this browser. The glue between the pure save
 * functions (`save.ts`) and the stores; the cloud adapter and the profile page both use it.
 */
import { markChanged } from '../cloud/state.ts';
import { armoryStore } from '../storage/armory.ts';
import { ARMORY_REPLACED_EVENT } from '../storage/armory-sync.ts';
import { PROFILE_EVENT, profileStore, readProfile } from './profile.ts';
import type { SaveData } from './save.ts';

export const readLocalSave = (): SaveData => ({
  profile: readProfile(),
  armory: armoryStore.read().value,
});

/**
 * Writes a save into this browser. `changed: false` is for what the cloud just brought in (it
 * must not look like a new change); a visitor's own action passes `true`. Returns false when the
 * browser refused to store it.
 */
export function writeLocalSave(save: SaveData, { changed }: { changed: boolean }): boolean {
  if (save.armory && armoryStore.write(save.armory) !== 'ok') return false;
  if (save.profile && profileStore.write(save.profile) !== 'ok') return false;
  dispatchEvent(new CustomEvent(ARMORY_REPLACED_EVENT));
  dispatchEvent(new CustomEvent(PROFILE_EVENT));
  if (changed) markChanged();
  return true;
}
