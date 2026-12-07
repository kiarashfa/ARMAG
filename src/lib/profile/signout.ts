/**
 * Signing out of this browser: removes the profile and the armory from it (for example on a
 * shared computer). With a cloud save connected, what is waiting is saved first, and if that
 * fails nothing is removed. The cloud copy is never touched, so any device can sign in again.
 */
import { cloudConfig } from '../cloud/config.ts';
import { cloudState, PROVIDERS, unsaved } from '../cloud/state.ts';
import { armoryStore } from '../storage/armory.ts';
import { compareTrayStore } from '../storage/index.ts';
import { ARMORY_REPLACED_EVENT } from '../storage/armory-sync.ts';
import { clearProfile } from './profile.ts';

export async function signOut(): Promise<void> {
  const cloud = cloudState();
  if (cloud) {
    const { disconnect, sync } = await import('../cloud/index.ts');
    const where = PROVIDERS[cloud.provider];
    try {
      if (unsaved(cloud) || cloud.problem) await sync({ interactive: true });
    } catch {
      throw new Error(`Could not save to ${where} first, so nothing was removed.`);
    }
    if (unsaved()) throw new Error(`Could not save to ${where} first, so nothing was removed.`);
    await disconnect();
  }
  armoryStore.clear();
  compareTrayStore.clear();
  clearProfile();
  for (const key of [cloudConfig.keys.changed, cloudConfig.keys.pkce]) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Storage blocked: there was nothing kept in it.
    }
  }
  dispatchEvent(new CustomEvent(ARMORY_REPLACED_EVENT));
}
