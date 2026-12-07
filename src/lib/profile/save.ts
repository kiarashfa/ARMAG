/**
 * The save: the one file that holds everything of the visitor's, which is what cloud save keeps
 * and what "Download save file" gives. ARMAG has no accounts, so this file is the key: open it
 * (or connect the cloud that holds it) on another device and the profile and the armory are back.
 *
 *   { kind: 'armag-save', version: 1, savedAt, profile, armory }
 *
 * `parseSave` also reads a bare armory backup (what My Armory's backup button wrote before there
 * was a profile), so no file the site ever gave out stops opening.
 *
 * Pure functions: the stores and the cloud code call these. The merge rule for the armory is in
 * `lib/storage/armory-sync.ts`; the profile's rule is the simple one: the newer profile wins.
 */
import { parseArmory } from '../storage/armory.ts';
import { describeMerge, mergeArmory } from '../storage/armory-sync.ts';
import type { ArmoryState } from '../../schemas/armory.ts';
import { cleanProfile, type Profile } from './profile.ts';

export const SAVE_KIND = 'armag-save';
export const SAVE_VERSION = 1;
/** The largest save file this page will open (bytes). Armories are a few KB; this is a guard. */
export const MAX_SAVE_BYTES = 8 * 1024 * 1024;

export interface SaveData {
  profile: Profile | null;
  armory: ArmoryState | null;
}

export const EMPTY_SAVE: SaveData = { profile: null, armory: null };

/** True when there is anything of the visitor's here (a profile, or an armory with entries). */
export const hasWork = (save: SaveData): boolean =>
  !!save.profile || (save.armory?.entries.length ?? 0) > 0;

export function buildSave(save: SaveData, now: Date = new Date()): string {
  return JSON.stringify(
    {
      kind: SAVE_KIND,
      version: SAVE_VERSION,
      savedAt: now.toISOString(),
      profile: save.profile,
      armory: save.armory,
    },
    null,
    2,
  );
}

export type ParsedSave = ({ ok: true; legacy: boolean } & SaveData) | { ok: false; reason: string };

export function parseSave(text: string): ParsedSave {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'That file is not an ARMAG save file.' };
  }
  if (typeof raw !== 'object' || raw === null) {
    return { ok: false, reason: 'That file is not an ARMAG save file.' };
  }
  const file = raw as Record<string, unknown>;

  if (file['kind'] === SAVE_KIND) {
    if (file['version'] !== SAVE_VERSION) {
      return { ok: false, reason: 'That save file was made by a different version of ARMAG.' };
    }
    const armory = file['armory'] == null ? null : parseArmory(file['armory']);
    if (file['armory'] != null && !armory) {
      return { ok: false, reason: 'The armory in that save file could not be read.' };
    }
    return { ok: true, legacy: false, profile: cleanProfile(file['profile']), armory };
  }

  // An older armory backup: the armory on its own.
  const armory = parseArmory(raw);
  if (armory) return { ok: true, legacy: true, profile: null, armory };
  return { ok: false, reason: 'That file is not an ARMAG save file.' };
}

export interface SaveMerge extends SaveData {
  /** What came in, for the visitor ("2 new arms and your profile"), or null when nothing did. */
  summary: string | null;
  /** This side holds something the other side lacks, so the result is worth uploading. */
  localAhead: boolean;
  /** Arms that did not fit in 50 bays. */
  overflow: number;
}

/**
 * Brings the cloud's (or a file's) save into this browser's. Nothing is lost: the armories are
 * merged arm by arm, and the newer profile wins (the other one is only replaced, never mixed).
 * `now` stamps arms that had to move to another bay.
 */
export function mergeSave(local: SaveData, remote: SaveData, now: number): SaveMerge {
  let profile = local.profile;
  let profileCameIn = false;
  if (remote.profile && (!local.profile || remote.profile.updatedAt > local.profile.updatedAt)) {
    profile = remote.profile;
    profileCameIn = true;
  }
  const profileAhead =
    !!local.profile && (!remote.profile || local.profile.updatedAt > remote.profile.updatedAt);

  let armory = local.armory;
  let armoryText: string | null = null;
  let armoryAhead = false;
  let overflow = 0;
  if (remote.armory) {
    const merged = mergeArmory(local.armory, remote.armory, now);
    armory = merged.state;
    armoryText = describeMerge(merged);
    armoryAhead = merged.localAhead;
    overflow = merged.overflow;
  } else if (local.armory) {
    armoryAhead = true;
  }

  const parts = [armoryText, profileCameIn ? 'your profile' : null].filter(Boolean);
  return {
    profile,
    armory,
    summary: parts.length > 0 ? parts.join(' and ') : null,
    localAhead: profileAhead || armoryAhead,
    overflow,
  };
}
