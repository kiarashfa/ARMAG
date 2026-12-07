/**
 * How My Armory travels between devices through cloud save.
 *
 * Pure functions, no browser and no network: `lib/cloud/adapter.ts` is the thin
 * layer that reads and writes the store and calls these.
 *
 * ── The rule: nothing is lost, and a deletion stays deleted ───────────────
 * Two devices edit the same armory while apart. When they meet, the result must
 * hold everything either of them did:
 *
 *  - An entry is identified by its `uid`. One side only: it is kept (unless the
 *    other side emptied it on purpose, see below).
 *  - An entry on both sides: the copy with the later `changedAt` wins. A tie goes
 *    to this device. An entry written before this feature has no `changedAt` and
 *    counts as 0, so any real edit beats it.
 *  - Emptying a bay writes a tombstone `{ uid, at }` into `removed`. A merge drops
 *    an entry whose tombstone is at least as new as the entry itself, so the
 *    other device does not bring it back. An entry edited after it was emptied
 *    elsewhere stays: the later action wins either way.
 *  - Two different arms in the same bay: the lower uid keeps it, the other moves
 *    to the lowest free bay, and is stamped so the move travels too.
 *  - Capacity and units follow whichever side chose them last; when neither
 *    side ever did, the larger capacity is kept so no bay is lost.
 *
 * The one place something can still be left out: 50 bays is the largest armory,
 * so a union of more than 50 arms cannot all be held. `overflow` says how many.
 */
import { ARMORY_CAPACITIES, type ArmoryEntry, type ArmoryState } from '../../schemas/armory.ts';

/** Fired on the window after the cloud changed the armory, so an open armory page shows it. */
export const ARMORY_REPLACED_EVENT = 'armag:armory-replaced';

type Tombstone = { uid: string; at: number };

/** How many tombstones a save keeps. A bound, not a time limit: an old one is never dropped for age. */
export const MAX_TOMBSTONES = 500;

const at = (entry: ArmoryEntry): number => entry.changedAt ?? 0;

/** An entry with nothing that only describes when it was last touched. */
const content = (entry: ArmoryEntry): string => {
  const { changedAt: _ignored, ...rest } = entry;
  return JSON.stringify(rest);
};

/** The tombstones of two lists in one: the latest `at` per uid, newest first, capped. */
function unionTombstones(...lists: (readonly Tombstone[] | undefined)[]): Tombstone[] {
  const latest = new Map<string, number>();
  for (const list of lists)
    for (const { uid, at: when } of list ?? [])
      latest.set(uid, Math.max(latest.get(uid) ?? 0, when));
  return [...latest]
    .map(([uid, when]) => ({ uid, at: when }))
    .sort((a, b) => b.at - a.at || (a.uid < b.uid ? -1 : 1))
    .slice(0, MAX_TOMBSTONES);
}

/**
 * Marks what this write changed, so a later merge knows who edited what and when.
 * `previous` is the armory as it was before the write (null when there was none).
 */
export function stampChange(
  previous: ArmoryState | null,
  next: ArmoryState,
  now: number,
): ArmoryState {
  const before = new Map((previous?.entries ?? []).map((entry) => [entry.uid, entry]));
  const kept = new Set(next.entries.map((entry) => entry.uid));

  const entries = next.entries.map((entry) => {
    const old = before.get(entry.uid);
    // Unchanged content keeps its stamp (it may have none, from before this feature).
    const changedAt =
      old && content(old) === content(entry) ? (old.changedAt ?? entry.changedAt) : now;
    return changedAt === undefined ? stripStamp(entry) : { ...entry, changedAt };
  });
  const emptied = [...before.keys()]
    .filter((uid) => !kept.has(uid))
    .map((uid) => ({ uid, at: now }));
  const removed = unionTombstones(previous?.removed, next.removed, emptied).filter(
    (tomb) =>
      !kept.has(tomb.uid) || tomb.at > (entries.find((e) => e.uid === tomb.uid)?.changedAt ?? 0),
  );

  const stamps = { ...previous?.stamps, ...next.stamps };
  if (previous && previous.capacity !== next.capacity) stamps.capacity = now;
  if (previous && previous.units !== next.units) stamps.units = now;

  return {
    ...next,
    entries,
    ...(removed.length > 0 ? { removed } : {}),
    ...(Object.keys(stamps).length > 0 ? { stamps } : {}),
  };
}

function stripStamp(entry: ArmoryEntry): ArmoryEntry {
  const { changedAt: _ignored, ...rest } = entry;
  return rest;
}

export interface MergeResult {
  state: ArmoryState;
  /** Arms that came in from the other side. */
  added: number;
  /** Arms whose other-side copy replaced this side's. */
  updated: number;
  /** Arms the other side emptied. */
  removed: number;
  /** Arms that did not fit in 50 bays and were left out. */
  overflow: number;
  /** This side holds something the other side lacks (so the result is worth uploading). */
  localAhead: boolean;
}

const bayCount = (n: number): ArmoryState['capacity'] =>
  ARMORY_CAPACITIES.find((size) => size >= n) ?? 50;

/** JSON with sorted keys, so two equal values compare equal whatever order they were built in. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object)
      .filter((key) => object[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(object[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

/** The armory as text-comparable data, so two states can be told equal. */
function canonical(state: ArmoryState): string {
  return stable({
    capacity: state.capacity,
    units: state.units,
    stamps: { capacity: state.stamps?.capacity ?? 0, units: state.stamps?.units ?? 0 },
    entries: [...state.entries].sort((a, b) => (a.uid < b.uid ? -1 : 1)),
    removed: [...(state.removed ?? [])].sort((a, b) => (a.uid < b.uid ? -1 : 1)),
  });
}

/**
 * Merges the cloud's armory into this device's. `local` is null when this browser
 * has none yet. `now` stamps entries that had to move to another bay.
 */
export function mergeArmory(
  local: ArmoryState | null,
  remote: ArmoryState,
  now: number,
): MergeResult {
  const mine = local ?? { ...remote, entries: [], removed: [], stamps: undefined };
  const tombstones = unionTombstones(mine.removed, remote.removed);
  const dead = new Map(tombstones.map((tomb) => [tomb.uid, tomb.at]));

  const own = new Map(mine.entries.map((entry) => [entry.uid, entry]));
  const theirs = new Map(remote.entries.map((entry) => [entry.uid, entry]));

  let added = 0;
  let updated = 0;
  const alive: ArmoryEntry[] = [];
  for (const uid of new Set([...own.keys(), ...theirs.keys()])) {
    const a = own.get(uid);
    const b = theirs.get(uid);
    const winner = a && b ? (at(b) > at(a) ? b : a) : (a ?? b)!;
    const emptiedAt = dead.get(uid);
    if (emptiedAt !== undefined && emptiedAt >= at(winner)) continue;
    if (!a) added += 1;
    else if (winner === b && content(a) !== content(b!)) updated += 1;
    alive.push(winner);
  }
  const removed = [...own.keys()].filter((uid) => !alive.some((entry) => entry.uid === uid)).length;

  // Capacity and units: the later choice, and with no choice on record the larger.
  const mc = mine.stamps?.capacity ?? 0;
  const rc = remote.stamps?.capacity ?? 0;
  let capacity: ArmoryState['capacity'] =
    rc > mc
      ? remote.capacity
      : mc > rc
        ? mine.capacity
        : mine.capacity >= remote.capacity
          ? mine.capacity
          : remote.capacity;
  const mu = mine.stamps?.units ?? 0;
  const ru = remote.stamps?.units ?? 0;
  const units = ru > mu ? remote.units : mine.units;
  const stamps = { capacity: Math.max(mc, rc), units: Math.max(mu, ru) };

  // Every arm needs a bay: grow the armory when the choice made is too small.
  const needed = bayCount(alive.length);
  if (needed > capacity) capacity = needed;

  // Bays: the lower uid keeps a contested bay, the other waits for the lowest free one.
  alive.sort((a, b) => a.slot - b.slot || (a.uid < b.uid ? -1 : 1));
  const taken = new Set<number>();
  const placed: ArmoryEntry[] = [];
  const waiting: ArmoryEntry[] = [];
  for (const entry of alive) {
    if (entry.slot < capacity && !taken.has(entry.slot)) {
      taken.add(entry.slot);
      placed.push(entry);
    } else waiting.push(entry);
  }
  let overflow = 0;
  let free = 0;
  for (const entry of waiting) {
    while (taken.has(free)) free += 1;
    if (free >= capacity) {
      overflow += 1;
      continue;
    }
    taken.add(free);
    placed.push({ ...entry, slot: free, changedAt: now });
  }
  placed.sort((a, b) => a.slot - b.slot);

  const live = new Set(placed.map((entry) => entry.uid));
  const kept = tombstones.filter(
    (tomb) =>
      !live.has(tomb.uid) || tomb.at > (placed.find((e) => e.uid === tomb.uid)?.changedAt ?? 0),
  );
  const state: ArmoryState = {
    version: mine.version,
    capacity,
    entries: placed,
    units,
    ...(mine.updatedAt || remote.updatedAt
      ? { updatedAt: [mine.updatedAt, remote.updatedAt].filter(Boolean).sort().pop() as string }
      : {}),
    ...(kept.length > 0 ? { removed: kept } : {}),
    ...(stamps.capacity > 0 || stamps.units > 0 ? { stamps } : {}),
  };
  return {
    state,
    added,
    updated,
    removed,
    overflow,
    localAhead: canonical(state) !== canonical(remote),
  };
}

/** "2 new arms, 1 updated" for the visitor, or null when nothing came in. */
export function describeMerge(result: MergeResult): string | null {
  const parts: string[] = [];
  if (result.added) parts.push(`${result.added} new ${result.added === 1 ? 'arm' : 'arms'}`);
  if (result.updated) parts.push(`${result.updated} updated`);
  if (result.removed) parts.push(`${result.removed} removed`);
  return parts.length > 0 ? parts.join(', ') : null;
}
