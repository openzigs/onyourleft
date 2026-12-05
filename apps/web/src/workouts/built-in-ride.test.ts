// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  beatsPerMinute,
  BUILT_IN_WORKOUTS,
  seconds,
  STARTING_POINT_TYPED_MAXIMUM,
  STARTING_POINT_TYPED_MINIMUM,
  tailorWorkout,
  unixSeconds,
  validateProposal,
  loadPlan,
  planWorkout,
  watts,
  type PlanMove,
  type PlanState,
  type Workout,
  type WorkoutTemplate,
} from '@onyourleft/domain';
import { athleteId, workoutId } from '@onyourleft/store';
import { ATHLETE_A, createStoreHarness, seedAthletes } from '@onyourleft/store/testing';
import { beforeAll, describe, expect, it } from 'vitest';

import { matchHash } from '../shell/routes';
import {
  BUILT_IN_RIDE_PREFIX,
  builtInRideFromQuery,
  hrefForRidingBuiltIn,
  offeredWorkout,
  STARTING_POINT_NOT_A_TEST,
  STARTING_POINT_OUT_OF_RANGE,
  STARTING_POINT_LINK_MAXIMUM_WITHOUT_THRESHOLD,
  startingPointAboveCeiling,
} from './built-in-ride';
import { EMPTY_TAILOR_DRAFT } from './tailor';

const OWNER = athleteId('athlete-a');

function template(id: string): WorkoutTemplate {
  const found = BUILT_IN_WORKOUTS.find((each) => each.id === id);
  if (found === undefined) throw new Error(`no built-in ${id}`);
  return found;
}

const SWEET_SPOT = template('sweet-spot-3x12');
const CHOSEN = { ...EMPTY_TAILOR_DRAFT, length: '45', intensity: '-5' };

describe('Ride it’s address — #2306', () => {
  it('is the Ride screen, with the built-in and every choice that is not its own', () => {
    expect(hrefForRidingBuiltIn(SWEET_SPOT, CHOSEN)).toBe(
      '#/ride?workout=built-in%3Asweet-spot-3x12&length=45&intensity=-5',
    );
    expect(hrefForRidingBuiltIn(SWEET_SPOT, EMPTY_TAILOR_DRAFT)).toBe(
      '#/ride?workout=built-in%3Asweet-spot-3x12',
    );
    expect(
      hrefForRidingBuiltIn(SWEET_SPOT, { ...EMPTY_TAILOR_DRAFT, repeats: '5', recovery: '180' }),
    ).toBe('#/ride?workout=built-in%3Asweet-spot-3x12&repeats=5&recovery=180');
    // The pane opens with the template's own repeats and recovery in their boxes
    // (#2305, the ruling of 2026-11-07): those are not choices to carry either.
    expect(
      hrefForRidingBuiltIn(SWEET_SPOT, { ...EMPTY_TAILOR_DRAFT, repeats: '3', recovery: '240' }),
    ).toBe('#/ride?workout=built-in%3Asweet-spot-3x12');
  });

  it('is read back by the router as the Ride route, and its query as the same choices', () => {
    const match = matchHash(hrefForRidingBuiltIn(SWEET_SPOT, CHOSEN));
    expect(match.route.id).toBe('ride');
    expect(builtInRideFromQuery(match.query)).toEqual({ template: SWEET_SPOT, draft: CHOSEN });
  });

  it('asks for nothing with no query, or an id that names no built-in', () => {
    expect(builtInRideFromQuery(undefined)).toBeUndefined();
    expect(builtInRideFromQuery('')).toBeUndefined();
    expect(builtInRideFromQuery('workout=workout-4f1c')).toBeUndefined();
    expect(builtInRideFromQuery('workout=built-in%3Ano-such-workout')).toBeUndefined();
    expect(builtInRideFromQuery('length=45')).toBeUndefined();
  });
});

describe('the workout offered on the Ride screen — #2306', () => {
  it('is tailorWorkout’s, as an in-memory record whose id is the built-in’s and no saved one’s', () => {
    const outcome = offeredWorkout(
      { template: SWEET_SPOT, draft: CHOSEN },
      OWNER,
      undefined,
      1_800,
      undefined,
    );
    if (outcome.status !== 'offered') throw new Error(outcome.message);
    const tailored = tailorWorkout(SWEET_SPOT, { targetMinutes: 45, intensityPercent: -5 });
    expect(outcome.record.workout.blocks).toStrictEqual(tailored.blocks);
    expect(outcome.record.id).toBe(`${BUILT_IN_RIDE_PREFIX}sweet-spot-3x12`);
    expect(outcome.record.id.startsWith('workout-')).toBe(false);
    // The owner's ruling of 2026-11-07 (a): the Ride screen says the length beside the name.
    expect(outcome.record.name).toBe('Sweet spot, three by twelve (−5%)');
    expect(outcome.record.workout.name).toBe(outcome.record.name);
    expect(outcome.record.createdBy).toBe(OWNER);
  });

  it('turns a heart-rate zone hold into a range from the rider’s own threshold heart rate', () => {
    const hold = template('endurance-heart-rate');
    const outcome = offeredWorkout(
      { template: hold, draft: EMPTY_TAILOR_DRAFT },
      OWNER,
      170,
      1_800,
      undefined,
    );
    if (outcome.status !== 'offered') throw new Error(outcome.message);
    expect(outcome.record.workout.blocks).toStrictEqual(
      tailorWorkout(hold, { thresholdHeartRate: 170 }).blocks,
    );
  });

  it('is refused, in the domain’s words, for choices an address typed by hand', () => {
    expect(
      offeredWorkout(
        { template: SWEET_SPOT, draft: { ...EMPTY_TAILOR_DRAFT, intensity: '40' } },
        OWNER,
        undefined,
        1_800,
        undefined,
      ),
    ).toEqual({
      status: 'refused',
      name: 'Sweet spot, three by twelve',
      message:
        'The intensity of "Sweet spot, three by twelve" can be set from −25% to +10%; you asked for +40%.',
    });
  });
});

/*
 * A tailored built-in is an ordinary workout: a re-plan (#1242, ADR 0048) is
 * accepted or refused against it exactly as against the same blocks saved.
 * Every move below is decided twice, once on each plan, and the two answers
 * must be the same — accepted with the same blocks after, or refused by the
 * same rule.
 */
describe('a re-plan decides a tailored built-in as it decides the same blocks saved — #2306', () => {
  // The ridden side: what the address makes. The saved side is made the other
  // way round — `tailorWorkout` called as *Save a copy* calls it, written to
  // the real store and read back by `listWorkouts` on a fresh connection — so
  // the two share no code but the domain's own, and a ridden workout that
  // differed from the previewed one (its choices dropped, its blocks changed)
  // would be decided differently below.
  const offered = offeredWorkout(
    { template: SWEET_SPOT, draft: CHOSEN },
    ATHLETE_A,
    undefined,
    0,
    undefined,
  );
  if (offered.status !== 'offered') throw new Error('not offered');
  const tailored = offered.record.workout;
  let saved: Workout = { name: 'unset', blocks: [] };

  beforeAll(async () => {
    const harness = createStoreHarness();
    try {
      await seedAthletes(harness);
      await harness.write((store) =>
        store.putWorkout({
          id: workoutId('workout-copy'),
          createdBy: ATHLETE_A,
          name: 'Saved copy',
          workout: {
            ...tailorWorkout(SWEET_SPOT, { targetMinutes: 45, intensityPercent: -5 }),
            name: 'Saved copy',
          },
          createdAt: unixSeconds(1),
          updatedAt: unixSeconds(1),
        }),
      );
      const listed = await harness.read((store) => store.listWorkouts(ATHLETE_A));
      const copy = listed.find((record) => record.id === 'workout-copy');
      if (copy === undefined) throw new Error('the copy was not read back');
      saved = copy.workout;
    } finally {
      await harness.destroy();
    }
  });

  function stateFor(workout: Workout): PlanState {
    return {
      plan: loadPlan(workout),
      position: seconds(100),
      summary: { seq: 7, sentAt: seconds(1000) },
      enabled: true,
      paused: false,
      rescue: false,
      control: true,
      heartRatePaired: true,
      library: [{ id: 'workout-other', workout: saved }],
    };
  }

  // Moves as an agent sends them: data, decoded by the validator, so one of
  // them can be out of its vocabulary (a 50 % scale is no allowed step).
  const MOVES: readonly (PlanMove | { readonly kind: string; readonly percent: number })[] = [
    { kind: 'extend-block', block: 0, minutes: 2 },
    { kind: 'extend-block', block: 1, minutes: 2 },
    { kind: 'shorten-block', block: 1, minutes: 5 },
    { kind: 'shorten-block', block: 2, minutes: 1 },
    { kind: 'scale-remaining-intervals', percent: -10 },
    { kind: 'scale-remaining-intervals', percent: 5 },
    { kind: 'scale-remaining-intervals', percent: 50 },
    { kind: 'move-hold-range', block: 1, bpm: -3 },
    { kind: 'swap-next-block', workoutId: 'workout-other', blockIndex: 0 },
    { kind: 'end-main-set' },
  ];

  function decide(workout: Workout, move: unknown) {
    const result = validateProposal(
      { revision: 0, summarySeq: 7, move, reason: 'on-plan' },
      stateFor(workout),
      {},
      {
        thresholdPower: watts(250),
        thresholdHeartRate: beatsPerMinute(165),
        assumed: { power: false, heartRate: false },
      },
      { minimum: watts(0), maximum: watts(1000) },
      seconds(1030),
    );
    return result.ok
      ? { ok: true, blocks: planWorkout(result.plan).blocks }
      : { ok: false, rule: result.rule };
  }

  it.each(MOVES.map((move) => [move.kind, move] as const))('%s', (_, move) => {
    expect(decide(tailored, move)).toEqual(decide(saved, move));
  });

  it('accepts some of those moves and refuses others, so the comparison compares something', () => {
    const answers = MOVES.map((move) => decide(tailored, move).ok);
    expect(answers).toContain(true);
    expect(answers).toContain(false);
  });
});

describe('a threshold test’s starting point in the address — #3682', () => {
  const RAMP = template('ramp-test');
  const offer = (query: string, thresholdPower?: number) => {
    const ride = builtInRideFromQuery(query);
    if (ride === undefined) throw new Error('the address asks for no built-in');
    return offeredWorkout(ride, OWNER, undefined, 1_800_000_000, thresholdPower);
  };
  const queryOf = (href: string): string => matchHash(href).query ?? '';

  it('is carried by Ride it’s address and read back as the test’s starting point', () => {
    const href = hrefForRidingBuiltIn(RAMP, EMPTY_TAILOR_DRAFT, watts(150));
    expect(href).toContain('from=150');
    const offered = offer(queryOf(href));
    expect(offered.status).toBe('offered');
    expect(offered.status === 'offered' ? offered.startingPoint : undefined).toBe(150);
  });

  it('is absent when the address gives none', () => {
    const offered = offer(queryOf(hrefForRidingBuiltIn(RAMP, EMPTY_TAILOR_DRAFT)));
    expect(offered.status === 'offered' ? offered.startingPoint : 'refused').toBeUndefined();
  });

  it('is refused on a workout that is not a test, never ignored', () => {
    const offered = offer('workout=built-in%3Asweet-spot-3x12&from=150');
    expect(offered).toEqual({
      status: 'refused',
      name: SWEET_SPOT.name,
      message: STARTING_POINT_NOT_A_TEST,
    });
  });

  it('is refused out of range or not a whole number of watts, never clamped', () => {
    for (const from of ['49', '501', 'abc', '150.5', '', '-150', '1e2', ' 150']) {
      const offered = offer(`workout=built-in%3Aramp-test&from=${encodeURIComponent(from)}`);
      expect(offered, `from=${from}`).toEqual({
        status: 'refused',
        name: RAMP.name,
        message: STARTING_POINT_OUT_OF_RANGE,
      });
    }
    // The bounds themselves are in range: they are #3678's, not restated. A
    // rider whose threshold puts the link ceiling above both.
    for (const from of [STARTING_POINT_TYPED_MINIMUM, STARTING_POINT_TYPED_MAXIMUM]) {
      const offered = offer(`workout=built-in%3Aramp-test&from=${String(from)}`, 460);
      expect(offered.status === 'offered' ? offered.startingPoint : undefined).toBe(from);
    }
  });

  describe('a link’s starting point has a ceiling: the owner’s trainer-safety ruling of 2026-12-04', () => {
    const ramp = (from: number) => `workout=built-in%3Aramp-test&from=${String(from)}`;
    const startsFrom = (offered: ReturnType<typeof offer>) =>
      offered.status === 'offered' ? offered.startingPoint : offered.message;

    it('with a threshold: up to 110 % of it is offered, one watt more is refused, never clamped', () => {
      for (const [threshold, ceiling] of [
        [250, 275],
        [200, 220],
        [70, 77],
        [237, 260],
      ] as const) {
        expect(startsFrom(offer(ramp(ceiling), threshold)), `${String(threshold)} W`).toBe(ceiling);
        expect(offer(ramp(ceiling + 1), threshold), `${String(threshold)} W`).toEqual({
          status: 'refused',
          name: RAMP.name,
          message: startingPointAboveCeiling(threshold),
        });
      }
      expect(startingPointAboveCeiling(250)).toBe(
        'A starting point from a link can be at most 275 W, a tenth above your threshold of ' +
          '250 W, so this one is not used.',
      );
    });

    it('with no threshold: up to 200 W is offered, 201 W is refused, never clamped', () => {
      expect(startsFrom(offer(ramp(STARTING_POINT_LINK_MAXIMUM_WITHOUT_THRESHOLD)))).toBe(200);
      expect(offer(ramp(201))).toEqual({
        status: 'refused',
        name: RAMP.name,
        message: startingPointAboveCeiling(undefined),
      });
      expect(startingPointAboveCeiling(undefined)).toBe(
        'A starting point from a link can be at most 200 W while no threshold is set, so this ' +
          'one is not used.',
      );
    });

    it('is the rider’s own: 300 W is refused for a 250 W rider and offered to a 300 W one', () => {
      expect(offer(ramp(300), 250).status).toBe('refused');
      expect(startsFrom(offer(ramp(300), 300))).toBe(300);
    });
  });
});
