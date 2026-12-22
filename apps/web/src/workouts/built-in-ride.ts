// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Riding a tailored built-in without saving it — #2306, under the library
 * epic #2295 (the owner's ruling 3: *ride it without saving*).
 *
 * ## The address carries the choices, not the workout
 *
 * *Ride it* on the tailor pane is a link to the Ride screen with the
 * template's id and the rider's choices in its query —
 * `#/ride?workout=built-in%3Asweet-spot-3x12&length=45&intensity=-5`. The Ride
 * screen makes the workout again from them with `tailorWorkout`, through the
 * same `tailor.ts` the pane used, so the workout ridden is the one previewed,
 * a reload or Back keeps it, and nothing is held in memory between two
 * screens or written anywhere.
 *
 * ## One start path
 *
 * What comes out is an ordinary `WorkoutRecord`, held in memory and never
 * written to the workouts store, which the Ride screen's `WorkoutPanel`
 * offers beside the saved ones. Its *Ride* goes to `RideController
 * .rideWorkout` (#3616), and through it to `startWorkout`, exactly as a saved
 * workout's does: the same threshold guard, the same heart-rate hold context,
 * the same re-plan and start choices. Nothing here reaches the trainer.
 *
 * ## Its identity
 *
 * {@link BUILT_IN_RIDE_PREFIX} and the template's id: never a saved workout's
 * (those are `workout-` and a UUID). Nothing after the ride looks a workout up
 * by id — a ride's page lists the blocks the recording kept
 * (`@onyourleft/store` §`RecordedWorkoutBlock`), each with its own target — so
 * an id with no stored row loses nothing.
 */

import {
  BUILT_IN_WORKOUTS,
  STARTING_POINT_TYPED_MAXIMUM,
  STARTING_POINT_TYPED_MINIMUM,
  unixSeconds,
  watts,
  type Watts,
  type WorkoutTemplate,
} from '@onyourleft/domain';
import { workoutId, type AthleteId, type WorkoutRecord } from '@onyourleft/store';

import { hrefFor, routeById } from '../shell/routes';
import { BUILT_IN_ID_PREFIX } from './built-in';
import {
  EMPTY_TAILOR_DRAFT,
  initialTailorDraft,
  rideName,
  tailorFromDraft,
  tailorOffer,
  type TailorDraft,
} from './tailor';
import { thresholdTestRidden } from './threshold-test-result';

/** The id a ridden built-in carries: `built-in:sweet-spot-3x12`. */
export const BUILT_IN_RIDE_PREFIX = BUILT_IN_ID_PREFIX;

/** The query keys, in the Ride screen's address. */
const KEYS = {
  workout: 'workout',
  length: 'length',
  intensity: 'intensity',
  repeats: 'repeats',
  recovery: 'recovery',
  from: 'from',
} as const;

/**
 * *Ride it*'s address: the Ride screen, with the template and every choice
 * that is not the template's own. Only valid choices are put here — the
 * pane's last valid ones — but the Ride screen tailors them again anyway.
 */
export function hrefForRidingBuiltIn(
  template: WorkoutTemplate,
  draft: TailorDraft,
  from?: Watts,
): string {
  const params = new URLSearchParams();
  params.set(KEYS.workout, `${BUILT_IN_RIDE_PREFIX}${template.id}`);
  // The pane opens with the template's repeats and recovery in their boxes
  // (#2305, the ruling of 2026-11-07): those are the template's own, too.
  const own = initialTailorDraft(tailorOffer(template));
  for (const key of ['length', 'intensity', 'repeats', 'recovery'] as const) {
    const value = draft[key].trim();
    if (value !== '' && value !== EMPTY_TAILOR_DRAFT[key] && value !== own[key]) {
      params.set(KEYS[key], value);
    }
  }
  // #3682: a threshold test's starting point, in whole watts.
  if (from !== undefined) {
    params.set(KEYS.from, String(from));
  }
  return `${hrefFor(routeById('ride'))}?${params.toString()}`;
}

/** A built-in and the choices an address made of it. */
export interface BuiltInRide {
  readonly template: WorkoutTemplate;
  readonly draft: TailorDraft;
  /**
   * The address's `from`, as written — #3682: a threshold test's starting
   * point. Checked by {@link offeredWorkout}, which refuses it on any other
   * workout and out of range; never ignored and never clamped.
   */
  readonly from?: string | undefined;
}

/**
 * The built-in and choices in the Ride screen's query, or `undefined` for
 * none. Total: an id that names no built-in is no workout, never an error.
 */
export function builtInRideFromQuery(query: string | undefined): BuiltInRide | undefined {
  if (query === undefined || query === '') return undefined;
  const params = new URLSearchParams(query);
  const id = params.get(KEYS.workout);
  if (id === null || !id.startsWith(BUILT_IN_RIDE_PREFIX)) return undefined;
  const template = BUILT_IN_WORKOUTS.find((each) => `${BUILT_IN_RIDE_PREFIX}${each.id}` === id);
  if (template === undefined) return undefined;
  const choice = (key: keyof typeof KEYS): string | undefined => params.get(KEYS[key]) ?? undefined;
  return {
    template,
    draft: {
      length: choice('length') ?? EMPTY_TAILOR_DRAFT.length,
      intensity: choice('intensity') ?? EMPTY_TAILOR_DRAFT.intensity,
      repeats: choice('repeats') ?? EMPTY_TAILOR_DRAFT.repeats,
      recovery: choice('recovery') ?? EMPTY_TAILOR_DRAFT.recovery,
    },
    ...(params.has(KEYS.from) ? { from: params.get(KEYS.from) ?? '' } : {}),
  };
}

export type OfferedWorkout =
  | {
      readonly status: 'offered';
      readonly record: WorkoutRecord;
      /**
       * #3682: the starting point the address carries, for a threshold test
       * only. The test is ridden against it, and it is never saved as the
       * rider's threshold.
       */
      readonly startingPoint?: Watts | undefined;
      /** Never: a built-in ridden this way is not saved (`saved-ride.ts` §`SavedRideOffer`). */
      readonly saved?: undefined;
    }
  | { readonly status: 'refused'; readonly name: string; readonly message: string };

/**
 * The workout the address asks for, as the in-memory record the Ride screen
 * offers, or the domain's refusal of the choices in it (an address typed by
 * hand can hold any).
 *
 * @param thresholdHeartRate the rider's own, which turns a heart-rate zone
 * hold into a range in beats per minute, as on the tailor pane.
 * @param thresholdPower the rider's own threshold power, or `undefined` when
 * none is set: the ceiling on the address's starting point is read from it
 * ({@link startingPointIn}). Required, so no caller can forget it and get a
 * ceiling that is not the rider's. {@link THRESHOLD_UNREADABLE} when the
 * record could not be read (#3746), which refuses a link's starting point.
 * @param by who chose the address's starting point (#3746). `'link'` unless
 * the history entry the app made says otherwise ({@link startingPointBy}).
 */
export function offeredWorkout(
  ride: BuiltInRide,
  owner: AthleteId,
  thresholdHeartRate: number | undefined,
  now: number,
  thresholdPower: number | undefined | typeof THRESHOLD_UNREADABLE,
  by: StartingPointBy = 'link',
): OfferedWorkout {
  const from = startingPointIn(ride, thresholdPower, by);
  if (from.kind === 'refused') {
    return { status: 'refused', name: ride.template.name, message: from.message };
  }
  // #3686: a test ridden from a starting point is offered as it is ridden —
  // the 20-minute test's openers self-paced — so the screen draws, and the
  // ride records, the blocks the trainer is sent.
  const template =
    from.watts === undefined
      ? ride.template
      : (thresholdTestRidden(`${BUILT_IN_RIDE_PREFIX}${ride.template.id}`, 'starting-point')
          ?.template ?? ride.template);
  const outcome = tailorFromDraft(template, ride.draft, thresholdHeartRate);
  if (outcome.status === 'refused') {
    return { status: 'refused', name: ride.template.name, message: outcome.message };
  }
  // Without its length: the Ride screen says that beside the name (the ruling of 2026-11-07 (a)).
  const name = rideName(ride.template, ride.draft);
  const at = unixSeconds(Math.floor(now));
  return {
    status: 'offered',
    record: {
      id: workoutId(`${BUILT_IN_RIDE_PREFIX}${ride.template.id}`),
      createdBy: owner,
      name,
      workout: { ...outcome.workout, name },
      createdAt: at,
      updatedAt: at,
    },
    ...(from.watts === undefined ? {} : { startingPoint: from.watts }),
  };
}

/** Said when an address gives a starting point to a workout that is not a threshold test. */
export const STARTING_POINT_NOT_A_TEST =
  'A starting point is for a threshold test only. Every other workout is ridden from your own threshold.';

/** Said when an address's starting point is not a whole number of watts in range. */
export const STARTING_POINT_OUT_OF_RANGE =
  `A starting point is a whole number of watts from ${String(STARTING_POINT_TYPED_MINIMUM)} ` +
  `to ${String(STARTING_POINT_TYPED_MAXIMUM)}.`;

/**
 * The most an address's starting point may be, as a share of the rider's own
 * threshold power — the owner's trainer-safety ruling of 2026-12-04 on #3714.
 */
export const STARTING_POINT_LINK_SHARE_OF_THRESHOLD = 1.1;

/**
 * Watts: the most an address's starting point may be while the rider has no
 * threshold set — the same ruling's safe default.
 */
export const STARTING_POINT_LINK_MAXIMUM_WITHOUT_THRESHOLD = 200;

/** The most an address may start this rider's test from, in whole watts. */
function linkCeiling(thresholdPower: number | undefined): number {
  return thresholdPower === undefined
    ? STARTING_POINT_LINK_MAXIMUM_WITHOUT_THRESHOLD
    : // Whole watts, never above the share: 110 % of 237 W is 260.7, so 260.
      Math.floor(thresholdPower * STARTING_POINT_LINK_SHARE_OF_THRESHOLD);
}

/**
 * #3746: the rider's threshold power could not be read. Given to
 * {@link offeredWorkout} in place of a threshold, it refuses a link's starting
 * point (fail closed): the ceiling is the rider's own, and an unknown
 * threshold is not "none set".
 */
export const THRESHOLD_UNREADABLE = 'unreadable';

/** Said when a link's starting point cannot be checked, because the threshold could not be read. ⚠️ DRAFT wording. */
export const STARTING_POINT_THRESHOLD_UNREADABLE =
  'Your threshold power could not be read, so a starting point from a link cannot be checked ' +
  'against it and is not used.';

/**
 * Who chose an address's starting point — #3746. `'link'` is any address: a
 * shared link, one made by another page, one typed. `'app'` is a starting
 * point this app worked out for the rider ({@link rideFromAppStartingPoint}),
 * which the link ceiling does not hold back. Only the history entry the app
 * made says `'app'` ({@link startingPointBy}); an address cannot.
 */
export type StartingPointBy = 'link' | 'app';

/** Said when an address's starting point is over the ceiling for this rider. ⚠️ DRAFT wording. */
export function startingPointAboveCeiling(thresholdPower: number | undefined): string {
  return thresholdPower === undefined
    ? `A starting point from a link can be at most ${String(STARTING_POINT_LINK_MAXIMUM_WITHOUT_THRESHOLD)} W ` +
        'while no threshold is set, so this one is not used.'
    : `A starting point from a link can be at most ${String(linkCeiling(thresholdPower))} W, ` +
        `a tenth above your threshold of ${String(Math.round(thresholdPower))} W, so this one is not used.`;
}

/**
 * The address's starting point — #3682. Read for a template whose `category`
 * is `'test'` only, and only as a whole number of watts from
 * `STARTING_POINT_TYPED_MINIMUM` to `_MAXIMUM` (#3678). Anything else is a
 * refusal with a sentence that says why, through the refused-address path:
 * a starting point on another workout, or one out of range, would be a
 * made-up number on a trainer if it were ignored or clamped.
 *
 * ⚠️ Trainer safety (the owner's ruling of 2026-12-04): an address is any
 * link — shared, or made by another page — and its `from` overrides even the
 * rider's own threshold. So one above 110 % of the rider's threshold, or with
 * no threshold above 200 W, is **refused, never clamped**: a clamp would put a
 * number on the trainer that neither the rider nor the link chose. While the
 * rider's threshold could not be read, a link's starting point is refused
 * outright (#3746): unknown is not "none set".
 *
 * A starting point the app works out itself (`lowerStartingPoint`, the Find
 * your threshold screen) is written to the address too, and the ruling leaves
 * it unaffected: with `by` `'app'` and no threshold set it is held to the
 * typed bounds only; with one set, to a link's ceiling (#3771's review). That
 * `by` comes from the history entry the app made, never from the address
 * (#3746, {@link startingPointBy}).
 */
function startingPointIn(
  ride: BuiltInRide,
  thresholdPower: number | undefined | typeof THRESHOLD_UNREADABLE,
  by: StartingPointBy,
):
  | { readonly kind: 'none'; readonly watts?: undefined }
  | { readonly kind: 'given'; readonly watts: Watts }
  | { readonly kind: 'refused'; readonly message: string } {
  if (ride.from === undefined) {
    return { kind: 'none' };
  }
  if (ride.template.category !== 'test') {
    return { kind: 'refused', message: STARTING_POINT_NOT_A_TEST };
  }
  const value = /^\d+$/.test(ride.from) ? Number(ride.from) : Number.NaN;
  if (
    !Number.isInteger(value) ||
    value < STARTING_POINT_TYPED_MINIMUM ||
    value > STARTING_POINT_TYPED_MAXIMUM
  ) {
    return { kind: 'refused', message: STARTING_POINT_OUT_OF_RANGE };
  }
  // #3746: the app's own starting point is under the typed bounds above and
  // nothing else here; the ceiling and the read are for a link's. #3771's
  // review: only while the rider has no threshold. The mark outlives a reload
  // and Back, so once one is set the entry is held to the ceiling a link's
  // is, 110 % of it. A threshold that cannot be read is not "one set": an old
  // mark reloaded then is still exempt, by choice, as #3746 leaves the app's
  // own unaffected by a failed read and *Start again lower* needs it.
  if (by === 'app' && typeof thresholdPower !== 'number') {
    return { kind: 'given', watts: watts(value) };
  }
  if (thresholdPower === THRESHOLD_UNREADABLE) {
    return { kind: 'refused', message: STARTING_POINT_THRESHOLD_UNREADABLE };
  }
  if (value > linkCeiling(thresholdPower)) {
    return { kind: 'refused', message: startingPointAboveCeiling(thresholdPower) };
  }
  return { kind: 'given', watts: watts(value) };
}

/**
 * The key in `history.state` under which the app marks the starting point of
 * the entry it made as its own — #3746.
 */
const APP_STARTING_POINT_STATE = 'oylAppStartingPoint';

/**
 * Open the Ride screen on `template` from a starting point the APP worked out
 * for the rider — #3746. *Start again lower* (`lowerStartingPoint`) goes this
 * way, and the Find your threshold screen (#3683) is to; a link never can.
 *
 * The address carries `from` as any link's does, so the address is still the
 * state, and Back and a reload still work. The history entry the navigation
 * makes is marked as the app's, with the test and the number, and
 * {@link startingPointBy} reads that mark back.
 *
 * ⚠️ Why the mark is in `history.state` and not the address: a query key or a
 * hash flag can be written into any link, which would give a crafted link the
 * same exemption. `history.state` is set only by script running in this page,
 * and a navigation to an address (a link followed, an address typed) makes a
 * new entry whose state is `null`.
 */
export function rideFromAppStartingPoint(
  template: WorkoutTemplate,
  draft: TailorDraft,
  from: Watts,
): void {
  globalThis.location.hash = hrefForRidingBuiltIn(template, draft, from);
  // The new entry, before its `hashchange` reaches the router: that event is
  // queued, and this runs first.
  const state: unknown = globalThis.history.state;
  globalThis.history.replaceState(
    {
      ...(typeof state === 'object' && state !== null ? state : {}),
      [APP_STARTING_POINT_STATE]: {
        workout: `${BUILT_IN_RIDE_PREFIX}${template.id}`,
        from: String(from),
      },
    },
    '',
  );
}

/**
 * Who chose `ride`'s starting point — #3746: `'app'` only when `state`, the
 * current entry's `history.state`, carries the mark
 * {@link rideFromAppStartingPoint} left for this very test and number, and
 * `'link'` for everything else: no mark, a mark for another test or another
 * number, and anything malformed.
 */
export function startingPointBy(ride: BuiltInRide, state: unknown): StartingPointBy {
  if (ride.from === undefined || typeof state !== 'object' || state === null) return 'link';
  const mark: unknown = (state as Record<string, unknown>)[APP_STARTING_POINT_STATE];
  if (typeof mark !== 'object' || mark === null) return 'link';
  const { workout, from } = mark as Record<string, unknown>;
  return workout === `${BUILT_IN_RIDE_PREFIX}${ride.template.id}` && from === ride.from
    ? 'app'
    : 'link';
}
