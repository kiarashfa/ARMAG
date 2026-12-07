// What this app saves to the cloud and how a cloud copy is merged in: My Armory. The cloud file
// is the armory's own backup format (lib/storage/armory.ts), so it can also be read by hand.
// The merge rule is in lib/storage/armory-sync.ts. Loaded on demand with the cloud code.

import { armoryStore, parseArmory, toBackup } from '../storage/armory.ts';
import { ARMORY_REPLACED_EVENT, describeMerge, mergeArmory } from '../storage/armory-sync.ts';
import { CloudError } from './errors.ts';
import type { CloudAdapter } from './types.ts';

const readLocal = () => {
  const { value } = armoryStore.read();
  return value;
};

/** The summary is the text for the visitor: "2 new arms, 1 updated". */
export const adapter: CloudAdapter<string> = {
  exportText() {
    const state = readLocal();
    return state ? toBackup(state) : null;
  },
  importText(text, mode) {
    let remote;
    try {
      remote = parseArmory(JSON.parse(text));
    } catch {
      remote = null;
    }
    if (!remote) throw new CloudError('unreadable', { params: { reason: 'not an armory' } });

    const local = mode === 'replace' ? null : readLocal();
    const merged = mergeArmory(local, remote, Date.now());
    const outcome = armoryStore.write(merged.state);
    if (outcome !== 'ok') throw new CloudError('storage');
    dispatchEvent(new CustomEvent(ARMORY_REPLACED_EVENT));
    const imported =
      mode === 'replace'
        ? `${merged.state.entries.length} ${merged.state.entries.length === 1 ? 'arm' : 'arms'}`
        : describeMerge(merged);
    return { imported, localAhead: merged.localAhead };
  },
};
