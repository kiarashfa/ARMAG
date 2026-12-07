/**
 * What cloud save promises about the armory: nothing is lost when two devices
 * meet, and an arm emptied on one device stays emptied.
 */
import { strict as assert } from 'node:assert';
import test from 'node:test';

import { type ArmoryEntry, type ArmoryState } from '../../schemas/armory.ts';
import { describeMerge, mergeArmory, stampChange } from './armory-sync.ts';

const arm = (uid: string, slot: number, extra: Partial<ArmoryEntry> = {}): ArmoryEntry => ({
  uid,
  gunRef: `gun-${uid}`,
  slot,
  addedAt: '2026-01-01',
  ...extra,
});

const armory = (entries: ArmoryEntry[], extra: Partial<ArmoryState> = {}): ArmoryState => ({
  version: 1,
  capacity: 10,
  units: 'metric',
  entries,
  ...extra,
});

const uids = (state: ArmoryState) => state.entries.map((entry) => entry.uid);

test('an arm only one device has is kept', () => {
  const merged = mergeArmory(armory([arm('a', 0)]), armory([arm('b', 1)]), 100);
  assert.deepEqual(uids(merged.state), ['a', 'b']);
  assert.equal(merged.added, 1);
  assert.equal(merged.localAhead, true);
});

test('with no armory here, the cloud one comes in whole and nothing is ahead', () => {
  const remote = armory([arm('a', 0), arm('b', 4)]);
  const merged = mergeArmory(null, remote, 100);
  assert.deepEqual(uids(merged.state), ['a', 'b']);
  assert.equal(merged.added, 2);
  assert.equal(merged.localAhead, false);
  assert.equal(describeMerge(merged), '2 new arms');
});

test('the later edit of the same arm wins, either way round', () => {
  const older = arm('a', 0, { nickname: 'old', changedAt: 10 });
  const newer = arm('a', 0, { nickname: 'new', changedAt: 20 });
  assert.equal(
    mergeArmory(armory([older]), armory([newer]), 100).state.entries[0]?.nickname,
    'new',
  );
  assert.equal(
    mergeArmory(armory([newer]), armory([older]), 100).state.entries[0]?.nickname,
    'new',
  );
  assert.equal(mergeArmory(armory([older]), armory([newer]), 100).updated, 1);
});

test('a tie goes to this device', () => {
  const mine = arm('a', 0, { nickname: 'mine', changedAt: 10 });
  const theirs = arm('a', 0, { nickname: 'theirs', changedAt: 10 });
  assert.equal(
    mergeArmory(armory([mine]), armory([theirs]), 100).state.entries[0]?.nickname,
    'mine',
  );
});

test('an arm emptied on the other device stays emptied here', () => {
  const mine = armory([arm('a', 0, { changedAt: 10 }), arm('b', 1, { changedAt: 10 })]);
  const theirs = armory([arm('b', 1, { changedAt: 10 })], { removed: [{ uid: 'a', at: 50 }] });
  const merged = mergeArmory(mine, theirs, 100);
  assert.deepEqual(uids(merged.state), ['b']);
  assert.equal(merged.removed, 1);
  assert.deepEqual(merged.state.removed, [{ uid: 'a', at: 50 }]);
});

test('an arm emptied here is not brought back by the cloud copy', () => {
  const mine = armory([], { removed: [{ uid: 'a', at: 50 }] });
  const theirs = armory([arm('a', 0, { changedAt: 10 })]);
  assert.deepEqual(uids(mergeArmory(mine, theirs, 100).state), []);
});

test('an arm edited after it was emptied elsewhere is kept', () => {
  const mine = armory([arm('a', 0, { nickname: 'edited', changedAt: 90 })]);
  const theirs = armory([], { removed: [{ uid: 'a', at: 50 }] });
  const merged = mergeArmory(mine, theirs, 100);
  assert.deepEqual(uids(merged.state), ['a']);
  assert.deepEqual(merged.state.removed ?? [], []);
});

test('an arm from before cloud save (no stamp) loses to a deletion', () => {
  const merged = mergeArmory(
    armory([arm('a', 0)]),
    armory([], { removed: [{ uid: 'a', at: 5 }] }),
    100,
  );
  assert.deepEqual(uids(merged.state), []);
});

test('two arms in the same bay both survive: the lower uid keeps it, the other moves', () => {
  const merged = mergeArmory(armory([arm('b', 2)]), armory([arm('a', 2)]), 100);
  assert.deepEqual(
    merged.state.entries.map((entry) => [entry.uid, entry.slot]),
    [
      ['b', 0],
      ['a', 2],
    ],
  );
  // The move is stamped, so it travels to the other device too.
  assert.equal(merged.state.entries.find((entry) => entry.uid === 'b')?.changedAt, 100);
});

test('the armory grows when the union does not fit', () => {
  const ten = Array.from({ length: 10 }, (_, i) => arm(`m${i}`, i));
  const more = Array.from({ length: 3 }, (_, i) => arm(`t${i}`, i));
  const merged = mergeArmory(armory(ten), armory(more), 100);
  assert.equal(merged.state.capacity, 20);
  assert.equal(merged.state.entries.length, 13);
  assert.equal(merged.overflow, 0);
});

test('more arms than the largest armory holds are counted, not hidden', () => {
  const fifty = Array.from({ length: 50 }, (_, i) => arm(`m${i}`, i));
  const merged = mergeArmory(
    armory(fifty, { capacity: 50 }),
    armory([arm('x1', 0), arm('x2', 1)], { capacity: 50 }),
    100,
  );
  assert.equal(merged.state.entries.length, 50);
  assert.equal(merged.overflow, 2);
});

test('capacity and units follow the later choice; with no choice the larger capacity stays', () => {
  const mine = armory([], { capacity: 10, units: 'metric', stamps: { capacity: 5, units: 5 } });
  const theirs = armory([], { capacity: 20, units: 'imperial', stamps: { capacity: 9, units: 3 } });
  const merged = mergeArmory(mine, theirs, 100).state;
  assert.equal(merged.capacity, 20);
  assert.equal(merged.units, 'metric');
  assert.deepEqual(mergeArmory(armory([]), armory([], { capacity: 50 }), 100).state.capacity, 50);
});

test('merging the same armory twice changes nothing and is not ahead', () => {
  const state = armory([arm('a', 0, { changedAt: 10 }), arm('b', 3, { changedAt: 20 })], {
    removed: [{ uid: 'z', at: 5 }],
  });
  const merged = mergeArmory(state, structuredClone(state), 100);
  assert.deepEqual(merged.state, state);
  assert.equal(merged.localAhead, false);
  assert.equal(describeMerge(merged), null);
});

test('merging is the same from both sides once both have merged', () => {
  const a = armory([arm('a', 0, { changedAt: 10 }), arm('c', 2, { changedAt: 10 })]);
  const b = armory([arm('b', 0, { changedAt: 20 })], { removed: [{ uid: 'c', at: 30 }] });
  const first = mergeArmory(a, b, 100).state;
  const second = mergeArmory(b, a, 100).state;
  assert.deepEqual(uids(first).sort(), uids(second).sort());
  assert.deepEqual(first.removed, second.removed);
});

test('stampChange stamps what changed, tombstones what was emptied and leaves the rest', () => {
  const before = armory([arm('a', 0, { changedAt: 10 }), arm('b', 1, { changedAt: 10 })]);
  const after = armory([
    arm('a', 0, { changedAt: 10 }),
    arm('b', 1, { changedAt: 10, nickname: 'x' }),
  ]);
  const stamped = stampChange(before, after, 200);
  assert.equal(stamped.entries[0]?.changedAt, 10);
  assert.equal(stamped.entries[1]?.changedAt, 200);

  const emptied = stampChange(before, armory([arm('a', 0, { changedAt: 10 })]), 300);
  assert.deepEqual(emptied.removed, [{ uid: 'b', at: 300 }]);
});

test('stampChange leaves an untouched old arm without a stamp and notes capacity and unit changes', () => {
  const before = armory([arm('a', 0)]);
  const stamped = stampChange(before, { ...before, capacity: 20, units: 'imperial' }, 400);
  assert.equal(stamped.entries[0]?.changedAt, undefined);
  assert.deepEqual(stamped.stamps, { capacity: 400, units: 400 });
  assert.equal(stampChange(null, before, 400).stamps, undefined);
});

test('the first write of an arm stamps it', () => {
  const stamped = stampChange(armory([]), armory([arm('a', 0)]), 500);
  assert.equal(stamped.entries[0]?.changedAt, 500);
});
