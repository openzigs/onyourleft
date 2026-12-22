// SPDX-License-Identifier: Apache-2.0

/**
 * **A group ride is kept with its ride** — #3303, epic #3296, ADR 0101.
 * `RideFacts.groupRide` through the real store on a fresh connection, written
 * by `putActivity` and read by `getActivity` (the ride's page, where #3310's
 * debrief reads it), by its rider only.
 *
 * A fact that does not read is dropped whole — never the ride — because an
 * entry missing from the middle of the log would be a different ride. A ride
 * saved before the field existed reads back with it absent.
 */

import Dexie from 'dexie';
import { afterEach, describe, expect, it } from 'vitest';

import { groupRideOf } from './persisted';
import {
  GROUP_RIDE_LOG_MOST,
  GROUP_RIDE_PULL_SECONDS_LEAST,
  GROUP_RIDE_PULL_SECONDS_MOST,
  type GroupRideFact,
} from './records';
import { SCHEMA_VERSIONS, TABLE } from './schema';
import {
  ATHLETE_A,
  ATHLETE_B,
  createStoreHarness,
  rideFor,
  seedAthletes,
  type StoreHarness,
} from './testing';

let harness: StoreHarness | undefined;

afterEach(async () => {
  await harness?.destroy();
  harness = undefined;
});

async function opened(): Promise<StoreHarness> {
  const open = createStoreHarness();
  harness = open;
  await seedAthletes(open);
  return open;
}

async function behindTheStore<T>(
  databaseName: string,
  use: (raw: Dexie) => Promise<T>,
): Promise<T> {
  const raw = new Dexie(databaseName);
  SCHEMA_VERSIONS.forEach((stores, index) => {
    raw.version(index + 1).stores(stores);
  });
  try {
    return await use(raw);
  } finally {
    raw.close();
  }
}

const FACT: GroupRideFact = {
  version: 1,
  seed: 4_021_337,
  startedAt: 2.5,
  targetSpeed: 30 / 3.6,
  bots: 5,
  log: [
    { at: 0, phase: 'forming', role: 'last-wheel', groupSpeed: 0 },
    { at: 14, phase: 'steady', role: 'last-wheel', groupSpeed: 8.3 },
    { at: 14, phase: 'steady', role: 'in-line', groupSpeed: 8.3 },
    { at: 96.5, phase: 'waiting', role: 'off-the-back', groupSpeed: 4.1 },
  ],
};

const first = FACT.log[0];
const second = FACT.log[1];

/** Facts that do not read: each is {@link FACT} with one thing wrong. */
const BAD: readonly unknown[] = [
  null,
  'a group ride',
  { ...FACT, version: 0 },
  { ...FACT, version: 1.5 },
  { ...FACT, seed: -1 },
  { ...FACT, seed: 'seven' },
  // The review of PR #3364: a fact with no start offset cannot be lined up with its recording.
  Object.fromEntries(Object.entries(FACT).filter(([key]) => key !== 'startedAt')),
  { ...FACT, startedAt: Number.NaN },
  { ...FACT, startedAt: Number.POSITIVE_INFINITY },
  { ...FACT, startedAt: '2.5' },
  { ...FACT, targetSpeed: 0 },
  { ...FACT, targetSpeed: Number.NaN },
  { ...FACT, bots: 0 },
  { ...FACT, bots: 8 },
  { ...FACT, bots: 4.5 },
  { ...FACT, log: [] },
  { ...FACT, log: 'a log' },
  { ...FACT, log: [first, null] },
  { ...FACT, log: [first, { ...second, at: -1 }] },
  { ...FACT, log: [second, first] },
  { ...FACT, log: [first, { ...second, phase: 'sprinting' }] },
  { ...FACT, log: [first, { ...second, role: 'leader' }] },
  { ...FACT, log: [first, { ...second, groupSpeed: -1 }] },
  { ...FACT, log: [first, { ...second, groupSpeed: '8.3' }] },
  { ...FACT, log: Array.from({ length: GROUP_RIDE_LOG_MOST + 1 }, () => first) },
  // #3307: the rider's presses, which the line replays from.
  { ...FACT, presses: 'a press' },
  { ...FACT, presses: [null] },
  { ...FACT, presses: [{ at: 20, press: 'attack' }] },
  { ...FACT, presses: [{ at: -1, press: 'pull-off' }] },
  { ...FACT, presses: [{ at: '20', press: 'pull-off' }] },
  {
    ...FACT,
    presses: [
      { at: 20, press: 'sit-in' },
      { at: 19, press: 'sit-out' },
    ],
  },
  {
    ...FACT,
    presses: Array.from({ length: GROUP_RIDE_LOG_MOST + 1 }, () => ({ at: 1, press: 'pull-off' })),
  },
  // #3631: a pull length the rider chose, which the line replays from: its seconds, in range.
  { ...FACT, presses: [{ at: 20, press: 'pull-length' }] },
  { ...FACT, presses: [{ at: 20, press: 'pull-length', seconds: '40' }] },
  { ...FACT, presses: [{ at: 20, press: 'pull-length', seconds: Number.NaN }] },
  { ...FACT, presses: [{ at: 20, press: 'pull-length', seconds: 0 }] },
  { ...FACT, presses: [{ at: 20, press: 'pull-length', seconds: -40 }] },
  { ...FACT, presses: [{ at: 20, press: 'pull-length', seconds: 3_601 }] },
  // And no other press carries any.
  { ...FACT, presses: [{ at: 20, press: 'pull-off', seconds: 40 }] },
  // #3424: a change of the target, which the line replays from: the target it
  // set, above nought, and when it was taken, never before it was pressed.
  { ...FACT, presses: [{ at: 20, press: 'faster', takenAt: 21 }] },
  { ...FACT, presses: [{ at: 20, press: 'faster', targetSpeed: '9', takenAt: 21 }] },
  { ...FACT, presses: [{ at: 20, press: 'slower', targetSpeed: 0, takenAt: 21 }] },
  { ...FACT, presses: [{ at: 20, press: 'slower', targetSpeed: Number.NaN, takenAt: 21 }] },
  { ...FACT, presses: [{ at: 20, press: 'faster', targetSpeed: 9 }] },
  { ...FACT, presses: [{ at: 20, press: 'faster', targetSpeed: 9, takenAt: 19.5 }] },
  { ...FACT, presses: [{ at: 20, press: 'faster', targetSpeed: 9, takenAt: '21' }] },
  { ...FACT, presses: [{ at: 20, press: 'faster', targetSpeed: 9, takenAt: 21, seconds: 30 }] },
  // #3486: the walkthrough's hand-off is a target press: its target and when it was taken.
  { ...FACT, presses: [{ at: 20, press: 'chosen-speed' }] },
  { ...FACT, presses: [{ at: 20, press: 'chosen-speed', targetSpeed: 9 }] },
  { ...FACT, presses: [{ at: 20, press: 'chosen-speed', targetSpeed: 9, takenAt: 19 }] },
  // And no other press carries either.
  { ...FACT, presses: [{ at: 20, press: 'pull-off', targetSpeed: 9 }] },
  { ...FACT, presses: [{ at: 20, press: 'sit-in', takenAt: 21 }] },
  { ...FACT, presses: [{ at: 20, press: 'pull-length', seconds: 40, targetSpeed: 9 }] },
  // #3420: a kind of ride from outside the list, or not a word.
  { ...FACT, kind: 'race' },
  { ...FACT, kind: 'Drop' },
  { ...FACT, kind: 1 },
  { ...FACT, kind: null },
  // #3425: the walkthrough's mark, which the line replays from too.
  { ...FACT, walkthrough: false },
  { ...FACT, walkthrough: 'yes' },
  { ...FACT, walkthrough: 1 },
  // #3700: the pull the line was set up with, which the line replays from too.
  { ...FACT, riderPullSeconds: 0 },
  { ...FACT, riderPullSeconds: 3_601 },
  { ...FACT, riderPullSeconds: '60' },
  { ...FACT, riderPullSeconds: null },
  { ...FACT, riderPullSeconds: Number.NaN },
];

/**
 * #3383: facts whose corrections do not read. Held through the reader the
 * store reads with on the way in and out, each one, and the first through the
 * store both ways: the planted loop above is a store round trip a case.
 */
const BAD_CORRECTIONS: readonly unknown[] = [
  { ...FACT, corrections: 'a correction' },
  { ...FACT, corrections: [null] },
  { ...FACT, corrections: [{ at: 20, kind: 'go-harder', quiet: false }] },
  { ...FACT, corrections: [{ at: -1, kind: 'close-gap', quiet: false }] },
  { ...FACT, corrections: [{ at: '20', kind: 'close-gap', quiet: false }] },
  { ...FACT, corrections: [{ at: 20, kind: 'close-gap' }] },
  { ...FACT, corrections: [{ at: 20, kind: 'close-gap', quiet: 'yes' }] },
  {
    ...FACT,
    corrections: [
      { at: 40, kind: 'close-gap', quiet: false },
      { at: 20, kind: 'surging', quiet: false },
    ],
  },
  {
    ...FACT,
    corrections: Array.from({ length: GROUP_RIDE_LOG_MOST + 1 }, () => ({
      at: 1,
      kind: 'close-gap',
      quiet: true,
    })),
  },
];

/** What is wrong with `bad`, short enough to read in a failure. */
const said = (bad: unknown): string => JSON.stringify(bad)?.slice(0, 200) ?? String(bad);

describe('the group ride kept with its ride — #3303', () => {
  it('is written by putActivity and read back on a fresh connection, by its rider only', async () => {
    const open = await opened();
    const ride = rideFor(ATHLETE_A, { rideFacts: { drafted: true, groupRide: FACT } });
    const read = await open.roundTrip(
      async (store) => store.putActivity(ride),
      async (store) => ({
        mine: await store.getActivity(ATHLETE_A, ride.id),
        theirs: await store.getActivity(ATHLETE_B, ride.id),
        listed: await store.listActivitySummaries(ATHLETE_A),
      }),
    );
    expect(read.mine?.rideFacts).toStrictEqual({ drafted: true, groupRide: FACT });
    expect(read.theirs).toBeUndefined();
    // The history's "Drafted" mark reads this, for a group ride as for any other.
    expect(read.listed.find((each) => each.id === ride.id)?.rideFacts?.drafted).toBe(true);
  });

  it('keeps where the group began on the recording, below nought too — the review of PR #3364', async () => {
    const open = await opened();
    // A recording begun 40 s into the group ride: its log begins before the recording does.
    const late: GroupRideFact = { ...FACT, startedAt: -40.25 };
    const ride = rideFor(ATHLETE_A, { rideFacts: { groupRide: late } });
    const read = await open.roundTrip(
      async (store) => store.putActivity(ride),
      async (store) => store.getActivity(ATHLETE_A, ride.id),
    );
    expect(read?.rideFacts?.groupRide?.startedAt).toBe(-40.25);
    expect(read?.rideFacts?.groupRide).toStrictEqual(late);
  });

  it('keeps where the last entry ends on the group’s clock, from its start on — #3310', async () => {
    const open = await opened();
    const ended: GroupRideFact = { ...FACT, ridden: 180.5 };
    // A ride that ended the moment its last entry began.
    const atOnce: GroupRideFact = { ...FACT, ridden: 96.5 };
    const ride = rideFor(ATHLETE_A, { rideFacts: { groupRide: ended } });
    const other = rideFor(ATHLETE_A, { rideFacts: { groupRide: atOnce } });
    const read = await open.roundTrip(
      async (store) => {
        await store.putActivity(ride);
        await store.putActivity(other);
      },
      async (store) => ({
        ended: await store.getActivity(ATHLETE_A, ride.id),
        atOnce: await store.getActivity(ATHLETE_A, other.id),
      }),
    );
    expect(read.ended?.rideFacts?.groupRide).toStrictEqual(ended);
    expect(read.atOnce?.rideFacts?.groupRide).toStrictEqual(atOnce);
  });

  it('leaves out a fact whose end does not read, and keeps the ride — #3310', async () => {
    const open = await opened();
    // Ended before its last entry began: a log that ran backwards.
    const ride = rideFor(ATHLETE_A, {
      rideFacts: { drafted: true, groupRide: { ...FACT, ridden: 96 } },
    });
    await open.write(async (store) => store.putActivity(ride));
    const read = await open.read((store) => store.getActivity(ATHLETE_A, ride.id));
    expect(read?.id).toBe(ride.id);
    expect(read?.rideFacts).toStrictEqual({ drafted: true });
    // The reader the store reads with on the way in and out, over every way it is wrong.
    for (const ridden of [Number.NaN, Number.POSITIVE_INFINITY, '120', 96, null]) {
      expect(groupRideOf({ ...FACT, ridden }), String(ridden)).toBeUndefined();
    }
    expect(groupRideOf({ ...FACT, ridden: 96.5 })).toStrictEqual({ ...FACT, ridden: 96.5 });
    expect(groupRideOf(FACT)).toStrictEqual(FACT);
  });

  it('keeps the metres ridden with the group, nought included — #3449', async () => {
    const open = await opened();
    const ended: GroupRideFact = { ...FACT, ridden: 180.5, riddenDistance: 1_444.25 };
    const still: GroupRideFact = { ...FACT, ridden: 96.5, riddenDistance: 0 };
    const ride = rideFor(ATHLETE_A, { rideFacts: { groupRide: ended } });
    const other = rideFor(ATHLETE_A, { rideFacts: { groupRide: still } });
    const read = await open.roundTrip(
      async (store) => {
        await store.putActivity(ride);
        await store.putActivity(other);
      },
      async (store) => ({
        ended: await store.getActivity(ATHLETE_A, ride.id),
        still: await store.getActivity(ATHLETE_A, other.id),
      }),
    );
    expect(read.ended?.rideFacts?.groupRide?.riddenDistance).toBe(1_444.25);
    expect(read.ended?.rideFacts?.groupRide).toStrictEqual(ended);
    expect(read.still?.rideFacts?.groupRide).toStrictEqual(still);
  });

  it('leaves out a fact whose metres ridden do not read, and keeps the ride — #3449', async () => {
    const open = await opened();
    const ride = rideFor(ATHLETE_A, {
      rideFacts: { drafted: true, groupRide: { ...FACT, ridden: 180, riddenDistance: -1 } },
    });
    await open.write(async (store) => store.putActivity(ride));
    const read = await open.read((store) => store.getActivity(ATHLETE_A, ride.id));
    expect(read?.id).toBe(ride.id);
    expect(read?.rideFacts).toStrictEqual({ drafted: true });
    for (const riddenDistance of [Number.NaN, Number.POSITIVE_INFINITY, '120', -0.5, null]) {
      expect(
        groupRideOf({ ...FACT, ridden: 180, riddenDistance }),
        String(riddenDistance),
      ).toBeUndefined();
    }
    // A fact kept before #3449 has none, and reads with none.
    expect(groupRideOf({ ...FACT, ridden: 180 })).not.toHaveProperty('riddenDistance');
  });

  it('keeps a log that was cut short, and says so', async () => {
    const open = await opened();
    const cut: GroupRideFact = { ...FACT, logCut: true };
    const ride = rideFor(ATHLETE_A, { rideFacts: { groupRide: cut } });
    const read = await open.roundTrip(
      async (store) => store.putActivity(ride),
      async (store) => store.getActivity(ATHLETE_A, ride.id),
    );
    expect(read?.rideFacts?.groupRide).toStrictEqual(cut);
  });

  it('keeps what the rider told the group, in order, and reads none as no field (#3307)', async () => {
    const open = await opened();
    const pressed: GroupRideFact = {
      ...FACT,
      version: 2,
      presses: [
        { at: 12, press: 'sit-in' },
        { at: 40.5, press: 'sit-out' },
        { at: 71, press: 'pull-off' },
        { at: 71, press: 'sit-in' },
      ],
    };
    const ride = rideFor(ATHLETE_A, { rideFacts: { groupRide: pressed } });
    const none = rideFor(ATHLETE_A, { rideFacts: { groupRide: { ...FACT, presses: [] } } });
    const read = await open.roundTrip(
      async (store) => {
        await store.putActivity(ride);
        await store.putActivity(none);
      },
      async (store) => ({
        pressed: await store.getActivity(ATHLETE_A, ride.id),
        none: await store.getActivity(ATHLETE_A, none.id),
      }),
    );
    expect(read.pressed?.rideFacts?.groupRide).toStrictEqual(pressed);
    expect(read.none?.rideFacts?.groupRide).toStrictEqual(FACT);
  });

  it('keeps each Slower and Faster press with the target it set and when it was taken, in order among the others, on a fresh connection; a ride with none reads none (#3424)', async () => {
    const open = await opened();
    const changed: GroupRideFact = {
      ...FACT,
      version: 18,
      presses: [
        { at: 12, press: 'faster', targetSpeed: 8.611, takenAt: 12.25 },
        { at: 12.1, press: 'sit-in' },
        { at: 40, press: 'faster', targetSpeed: 8.889, takenAt: 41.5 },
        { at: 71, press: 'pull-off' },
        { at: 90, press: 'slower', targetSpeed: 8.611, takenAt: 90 },
      ],
    };
    const plain: GroupRideFact = {
      ...FACT,
      version: 18,
      presses: [
        { at: 71, press: 'pull-off' },
        { at: 90, press: 'pull-length', seconds: 40 },
      ],
    };
    const ride = rideFor(ATHLETE_A, { rideFacts: { groupRide: changed } });
    const other = rideFor(ATHLETE_A, { rideFacts: { groupRide: plain } });
    const read = await open.roundTrip(
      async (store) => {
        await store.putActivity(ride);
        await store.putActivity(other);
      },
      async (store) => ({
        changed: await store.getActivity(ATHLETE_A, ride.id),
        plain: await store.getActivity(ATHLETE_A, other.id),
      }),
    );
    expect(read.changed?.rideFacts?.groupRide).toStrictEqual(changed);
    expect(read.plain?.rideFacts?.groupRide).toStrictEqual(plain);
    expect(
      read.plain?.rideFacts?.groupRide?.presses?.some(
        (each) => each.press === 'slower' || each.press === 'faster',
      ),
    ).toBe(false);
  });

  it('keeps the speed a walkthrough handed the ride to with its target and when it was taken, on a fresh connection (#3486)', async () => {
    const open = await opened();
    const handedOn: GroupRideFact = {
      ...FACT,
      version: 27,
      bots: 3,
      walkthrough: true,
      presses: [
        { at: 41, press: 'pull-off' },
        { at: 52.5, press: 'chosen-speed', targetSpeed: 8.333, takenAt: 52.75 },
        { at: 80, press: 'faster', targetSpeed: 8.611, takenAt: 80.25 },
      ],
    };
    const ride = rideFor(ATHLETE_A, { rideFacts: { groupRide: handedOn } });
    const read = await open.roundTrip(
      async (store) => store.putActivity(ride),
      async (store) => store.getActivity(ATHLETE_A, ride.id),
    );
    expect(read?.rideFacts?.groupRide).toStrictEqual(handedOn);
  });

  it('keeps each pull length the rider chose with its seconds, among the other presses (#3631)', async () => {
    const open = await opened();
    const chosen: GroupRideFact = {
      ...FACT,
      version: 16,
      presses: [
        { at: 12, press: 'pull-length', seconds: 40 },
        { at: 12.5, press: 'pull-length', seconds: 50 },
        { at: 71, press: 'pull-off' },
        { at: 90, press: 'pull-length', seconds: 10 },
        { at: 95, press: 'sit-in' },
        { at: 140, press: 'pull-length', seconds: 120 },
      ],
    };
    const ride = rideFor(ATHLETE_A, { rideFacts: { groupRide: chosen } });
    const read = await open.roundTrip(
      async (store) => {
        await store.putActivity(ride);
      },
      async (store) => store.getActivity(ATHLETE_A, ride.id),
    );
    expect(read?.rideFacts?.groupRide).toStrictEqual(chosen);
    // The bounds themselves are kept: a window's second, and an hour.
    const edges: GroupRideFact = {
      ...FACT,
      presses: [
        { at: 1, press: 'pull-length', seconds: GROUP_RIDE_PULL_SECONDS_LEAST },
        { at: 2, press: 'pull-length', seconds: GROUP_RIDE_PULL_SECONDS_MOST },
      ],
    };
    const edge = rideFor(ATHLETE_A, { rideFacts: { groupRide: edges } });
    const kept = await open.roundTrip(
      async (store) => {
        await store.putActivity(edge);
      },
      async (store) => store.getActivity(ATHLETE_A, edge.id),
    );
    expect(kept?.rideFacts?.groupRide).toStrictEqual(edges);
  });

  it('keeps a drop ride with its kind and its dropped entries, read on a fresh connection (#3420)', async () => {
    const open = await opened();
    const drop: GroupRideFact = {
      ...FACT,
      version: 3,
      kind: 'drop',
      log: [
        ...FACT.log.slice(0, 3),
        { at: 60, phase: 'steady', role: 'off-the-back', groupSpeed: 8.3 },
        { at: 70, phase: 'steady', role: 'dropped', groupSpeed: 8.3 },
        { at: 104.5, phase: 'steady', role: 'last-wheel', groupSpeed: 8.3 },
      ],
      ridden: 130,
    };
    const ride = rideFor(ATHLETE_A, { rideFacts: { groupRide: drop } });
    const read = await open.roundTrip(
      async (store) => store.putActivity(ride),
      async (store) => store.getActivity(ATHLETE_A, ride.id),
    );
    expect(read?.rideFacts?.groupRide).toStrictEqual(drop);
    expect(read?.rideFacts?.groupRide?.kind).toBe('drop');
    expect(read?.rideFacts?.groupRide?.log.map((entry) => entry.role)).toContain('dropped');
    // A no-drop ride kept before #3420 has no kind: read as it was written.
    expect(groupRideOf(FACT)).not.toHaveProperty('kind');
    expect(groupRideOf({ ...FACT, kind: 'no-drop' })).toStrictEqual({ ...FACT, kind: 'no-drop' });
    // #3421: a soft drop is one of the list.
    expect(groupRideOf({ ...FACT, kind: 'soft-drop' })).toStrictEqual({
      ...FACT,
      kind: 'soft-drop',
    });
  });

  it('keeps that the ride was the first-ride walkthrough, and reads none as no field (#3425)', async () => {
    const open = await opened();
    const walked: GroupRideFact = { ...FACT, version: 3, bots: 3, walkthrough: true };
    const ride = rideFor(ATHLETE_A, { rideFacts: { groupRide: walked } });
    const other = rideFor(ATHLETE_A, { rideFacts: { groupRide: FACT } });
    const read = await open.roundTrip(
      async (store) => {
        await store.putActivity(ride);
        await store.putActivity(other);
      },
      async (store) => ({
        walked: await store.getActivity(ATHLETE_A, ride.id),
        other: await store.getActivity(ATHLETE_A, other.id),
        theirs: await store.getActivity(ATHLETE_B, ride.id),
      }),
    );
    expect(read.walked?.rideFacts?.groupRide).toStrictEqual(walked);
    expect(read.other?.rideFacts?.groupRide).toStrictEqual(FACT);
    expect(read.other?.rideFacts?.groupRide).not.toHaveProperty('walkthrough');
    expect(read.theirs).toBeUndefined();
  });

  it('keeps the pull the line was set up with, on a fresh connection, and reads none as no field (#3700)', async () => {
    const open = await opened();
    const set: GroupRideFact = { ...FACT, version: 24, riderPullSeconds: 60 };
    const ride = rideFor(ATHLETE_A, { rideFacts: { groupRide: set } });
    const other = rideFor(ATHLETE_A, { rideFacts: { groupRide: FACT } });
    const read = await open.roundTrip(
      async (store) => {
        await store.putActivity(ride);
        await store.putActivity(other);
      },
      async (store) => ({
        set: await store.getActivity(ATHLETE_A, ride.id),
        other: await store.getActivity(ATHLETE_A, other.id),
        theirs: await store.getActivity(ATHLETE_B, ride.id),
      }),
    );
    expect(read.set?.rideFacts?.groupRide).toStrictEqual(set);
    expect(read.set?.rideFacts?.groupRide?.riderPullSeconds).toBe(60);
    expect(read.other?.rideFacts?.groupRide).toStrictEqual(FACT);
    expect(read.other?.rideFacts?.groupRide).not.toHaveProperty('riderPullSeconds');
    expect(read.theirs).toBeUndefined();
  });

  it('keeps each correction and quiet mark in order, and none as none — #3383', async () => {
    const open = await opened();
    const corrected: GroupRideFact = {
      ...FACT,
      version: 2,
      corrections: [
        { at: 24, kind: 'close-gap', quiet: false },
        { at: 44, kind: 'close-gap', quiet: false },
        { at: 64, kind: 'close-gap', quiet: true },
        { at: 84, kind: 'surging', quiet: false },
        { at: 84, kind: 'close-gap', quiet: false },
      ],
    };
    const ride = rideFor(ATHLETE_A, { rideFacts: { groupRide: corrected } });
    const none = rideFor(ATHLETE_A, { rideFacts: { groupRide: { ...FACT, corrections: [] } } });
    const read = await open.roundTrip(
      async (store) => {
        await store.putActivity(ride);
        await store.putActivity(none);
      },
      async (store) => ({
        corrected: await store.getActivity(ATHLETE_A, ride.id),
        none: await store.getActivity(ATHLETE_A, none.id),
        theirs: await store.getActivity(ATHLETE_B, ride.id),
      }),
    );
    expect(read.corrected?.rideFacts?.groupRide).toStrictEqual(corrected);
    // An empty list says there were none, and is kept: unlike presses, absent is not none.
    expect(read.none?.rideFacts?.groupRide).toStrictEqual({ ...FACT, corrections: [] });
    expect(read.theirs).toBeUndefined();
  });

  it('leaves out a fact whose corrections do not read, both ways, and keeps the ride — #3383', async () => {
    for (const bad of BAD_CORRECTIONS) expect(groupRideOf(bad), said(bad)).toBeUndefined();
    const open = await opened();
    const [bad] = BAD_CORRECTIONS;
    const ride = rideFor(ATHLETE_A, { rideFacts: { drafted: true, groupRide: bad as never } });
    await open.write(async (store) => store.putActivity(ride));
    expect(
      (await open.read((store) => store.getActivity(ATHLETE_A, ride.id)))?.rideFacts,
    ).toStrictEqual({
      drafted: true,
    });
    const planted = rideFor(ATHLETE_A, { rideFacts: { drafted: true, groupRide: FACT } });
    await open.write(async (store) => store.putActivity(planted));
    await open.discard();
    await behindTheStore(open.databaseName, async (raw) => {
      const table = raw.table<Record<string, unknown>, string>(TABLE.activities);
      const row = await table.get(planted.id);
      await table.put({ ...row, rideFacts: { drafted: true, groupRide: BAD_CORRECTIONS.at(-2) } });
    });
    const read = await open.read((store) => store.getActivity(ATHLETE_A, planted.id));
    expect(read?.id).toBe(planted.id);
    expect(read?.rideFacts).toStrictEqual({ drafted: true });
  });

  it('reads a fact kept before its corrections were, with them absent and not none — #3383', async () => {
    const open = await opened();
    const ride = rideFor(ATHLETE_A, {
      rideFacts: {
        groupRide: { ...FACT, corrections: [{ at: 24, kind: 'surging', quiet: false }] },
      },
    });
    await open.write(async (store) => store.putActivity(ride));
    await open.discard();
    // The row as a build before #3383 wrote it: the same group ride, with no such key.
    await behindTheStore(open.databaseName, async (raw) => {
      const table = raw.table<Record<string, unknown>, string>(TABLE.activities);
      const row = await table.get(ride.id);
      await table.put({ ...row, rideFacts: { groupRide: FACT } });
    });
    const read = await open.read((store) => store.getActivity(ATHLETE_A, ride.id));
    expect(read?.rideFacts?.groupRide).toStrictEqual(FACT);
    expect(read?.rideFacts?.groupRide).not.toHaveProperty('corrections');
  });

  it('keeps a walkthrough mark and its corrections together, each read back (#3425, #3383)', async () => {
    const open = await opened();
    const both: GroupRideFact = {
      ...FACT,
      version: 3,
      bots: 3,
      walkthrough: true,
      corrections: [{ at: 24, kind: 'close-gap', quiet: false }],
    };
    const ride = rideFor(ATHLETE_A, { rideFacts: { groupRide: both } });
    const read = await open.roundTrip(
      async (store) => {
        await store.putActivity(ride);
      },
      async (store) => store.getActivity(ATHLETE_A, ride.id),
    );
    expect(read?.rideFacts?.groupRide).toStrictEqual(both);
  });

  it('reads a ride saved before the field existed, with the field absent', async () => {
    const open = await opened();
    const ride = rideFor(ATHLETE_A, { rideFacts: { drafted: true, groupRide: FACT } });
    await open.write(async (store) => store.putActivity(ride));
    await open.discard();
    // The row as a build before #3303 wrote it: the same ride, with no such key.
    await behindTheStore(open.databaseName, async (raw) => {
      const table = raw.table<Record<string, unknown>, string>(TABLE.activities);
      const row = await table.get(ride.id);
      await table.put({ ...row, rideFacts: { drafted: true } });
    });
    const read = await open.read((store) => store.getActivity(ATHLETE_A, ride.id));
    expect(read?.id).toBe(ride.id);
    expect(read?.rideFacts).toStrictEqual({ drafted: true });
    expect(read?.rideFacts).not.toHaveProperty('groupRide');
  });

  it('leaves a fact that does not read out on the way IN, and keeps the ride', async () => {
    const open = await opened();
    for (const bad of BAD) {
      const ride = rideFor(ATHLETE_A, { rideFacts: { drafted: true, groupRide: bad as never } });
      await open.write(async (store) => store.putActivity(ride));
      const read = await open.read((store) => store.getActivity(ATHLETE_A, ride.id));
      expect(read?.id, said(bad)).toBe(ride.id);
      expect(read?.rideFacts, said(bad)).toStrictEqual({ drafted: true });
    }
  });

  it('drops a planted fact that does not read on the way OUT, never the ride', async () => {
    // One ride a planted fact, but one connection a step, not three a fact
    // (#4074): every ride is written, then every fact planted behind the store,
    // then every ride read back on a fresh connection.
    const open = await opened();
    const rides = BAD.map((planted) => ({
      planted,
      ride: rideFor(ATHLETE_A, { rideFacts: { drafted: true, groupRide: FACT } }),
    }));
    await open.write(async (store) => {
      for (const { ride } of rides) {
        await store.putActivity(ride);
      }
    });
    await open.discard();
    await behindTheStore(open.databaseName, async (raw) => {
      const table = raw.table<Record<string, unknown>, string>(TABLE.activities);
      const rows = await table.bulkGet(rides.map(({ ride }) => ride.id));
      await table.bulkPut(
        rows.map((row, index) => ({
          ...row,
          rideFacts: { drafted: true, groupRide: rides[index]?.planted },
        })),
      );
    });
    const reads = await open.read(async (store) =>
      Promise.all(rides.map(async ({ ride }) => store.getActivity(ATHLETE_A, ride.id))),
    );
    rides.forEach(({ planted, ride }, index) => {
      const read = reads[index];
      expect(read?.id, said(planted)).toBe(ride.id);
      expect(read?.rideFacts, said(planted)).toStrictEqual({ drafted: true });
    });
  });

  it('keeps the coaching level chosen and the instant learn faded, on a fresh connection (#3422)', async () => {
    const open = await opened();
    const faded: GroupRideFact = { ...FACT, version: 2, level: 'learn', fadedAt: 612.5 };
    const quiet: GroupRideFact = { ...FACT, version: 2, level: 'quiet' };
    const rides = [faded, quiet].map((groupRide) =>
      rideFor(ATHLETE_A, { rideFacts: { groupRide } }),
    );
    const read = await open.roundTrip(
      async (store) => {
        for (const ride of rides) await store.putActivity(ride);
      },
      async (store) => Promise.all(rides.map((ride) => store.getActivity(ATHLETE_A, ride.id))),
    );
    expect(read[0]?.rideFacts?.groupRide).toStrictEqual(faded);
    expect(read[0]?.rideFacts?.groupRide?.level).toBe('learn');
    expect(read[0]?.rideFacts?.groupRide?.fadedAt).toBe(612.5);
    expect(read[1]?.rideFacts?.groupRide).toStrictEqual(quiet);
    expect(read[1]?.rideFacts?.groupRide).not.toHaveProperty('fadedAt');
  });

  it('reads a group ride saved before levels existed with both absent: learn, no fade (#3422)', async () => {
    const open = await opened();
    const ride = rideFor(ATHLETE_A, {
      rideFacts: { groupRide: { ...FACT, level: 'remind', fadedAt: 3 } },
    });
    await open.write(async (store) => store.putActivity(ride));
    await open.discard();
    // The row as a build before #3422 wrote it: the same fact, with neither key.
    await behindTheStore(open.databaseName, async (raw) => {
      const table = raw.table<Record<string, unknown>, string>(TABLE.activities);
      const row = await table.get(ride.id);
      await table.put({ ...row, rideFacts: { groupRide: FACT } });
    });
    const read = await open.read((store) => store.getActivity(ATHLETE_A, ride.id));
    expect(read?.rideFacts?.groupRide).toStrictEqual(FACT);
    expect(read?.rideFacts?.groupRide).not.toHaveProperty('level');
    expect(read?.rideFacts?.groupRide).not.toHaveProperty('fadedAt');
  });

  it('leaves out a level it does not name, or a fade that does not read, and keeps the rest (#3422)', async () => {
    const open = await opened();
    for (const [planted, kept] of [
      [{ ...FACT, level: 'loud' }, FACT],
      [
        { ...FACT, level: 7, fadedAt: 10 },
        { ...FACT, fadedAt: 10 },
      ],
      [
        { ...FACT, level: 'learn', fadedAt: Number.NaN },
        { ...FACT, level: 'learn' },
      ],
      [
        { ...FACT, level: 'learn', fadedAt: -1 },
        { ...FACT, level: 'learn' },
      ],
      [
        { ...FACT, level: 'learn', fadedAt: '10' },
        { ...FACT, level: 'learn' },
      ],
      // Only learn fades.
      [
        { ...FACT, level: 'quiet', fadedAt: 10 },
        { ...FACT, level: 'quiet' },
      ],
    ] as const) {
      const ride = rideFor(ATHLETE_A, { rideFacts: { groupRide: FACT } });
      await open.write(async (store) => store.putActivity(ride));
      await open.discard();
      await behindTheStore(open.databaseName, async (raw) => {
        const table = raw.table<Record<string, unknown>, string>(TABLE.activities);
        const row = await table.get(ride.id);
        await table.put({ ...row, rideFacts: { groupRide: planted } });
      });
      const read = await open.read((store) => store.getActivity(ATHLETE_A, ride.id));
      expect(read?.rideFacts?.groupRide, said(planted)).toStrictEqual(kept);
    }
  });

  it('keeps a drop ride’s kind with every other field together: level, fade, corrections, distance, presses and target (#3420 with #3422, #3383, #3449)', async () => {
    const open = await opened();
    const every: GroupRideFact = {
      ...FACT,
      version: 4,
      kind: 'drop',
      ridden: 130,
      riddenDistance: 1_040.5,
      targetSpeed: 32 / 3.6,
      log: [
        ...FACT.log.slice(0, 3),
        { at: 60, phase: 'steady', role: 'off-the-back', groupSpeed: 8.3 },
        { at: 70, phase: 'steady', role: 'dropped', groupSpeed: 8.3 },
        { at: 104.5, phase: 'steady', role: 'last-wheel', groupSpeed: 8.3 },
      ],
      presses: [{ at: 30, press: 'pull-off' }],
      level: 'learn',
      fadedAt: 90.5,
      corrections: [
        { at: 24, kind: 'surging', quiet: false },
        { at: 50, kind: 'close-gap', quiet: true },
      ],
    };
    const ride = rideFor(ATHLETE_A, { rideFacts: { groupRide: every } });
    const read = await open.roundTrip(
      async (store) => store.putActivity(ride),
      async (store) => store.getActivity(ATHLETE_A, ride.id),
    );
    const kept = read?.rideFacts?.groupRide;
    expect(kept).toStrictEqual(every);
    expect(kept?.kind).toBe('drop');
    expect(kept?.level).toBe('learn');
    expect(kept?.fadedAt).toBe(90.5);
    expect(kept?.riddenDistance).toBe(1_040.5);
    expect(kept?.targetSpeed).toBe(32 / 3.6);
    expect(kept?.presses).toStrictEqual([{ at: 30, press: 'pull-off' }]);
    expect(kept?.corrections).toHaveLength(2);
  });

  it('keeps only the fact’s own fields', async () => {
    const open = await opened();
    const planted = {
      ...FACT,
      planted: 'x',
      log: FACT.log.map((entry) => ({ ...entry, planted: 'x' })),
      corrections: [{ at: 24, kind: 'surging' as const, quiet: true, planted: 'x' }],
    };
    const ride = rideFor(ATHLETE_A, { rideFacts: { groupRide: planted } });
    await open.write(async (store) => store.putActivity(ride));
    const read = await open.read((store) => store.getActivity(ATHLETE_A, ride.id));
    expect(read?.rideFacts?.groupRide).toStrictEqual({
      ...FACT,
      corrections: [{ at: 24, kind: 'surging', quiet: true }],
    });
  });
});
