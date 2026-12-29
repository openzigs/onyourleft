// SPDX-License-Identifier: Apache-2.0

/**
 * The records this store holds, in their **in-memory** form: quantities carry
 * their unit from `@onyourleft/domain`, ids carry their entity from `ids.ts`.
 *
 * `persisted.ts` holds the corresponding on-disk shapes and the two functions
 * that convert between them. They are separate types on purpose — see the note
 * at the top of that file.
 *
 * What is **not** here, and why:
 *
 * - **No stream data.** Not a sample array, not a `Blob`, not a channel. #27
 *   owns stream storage and ADR 0005 section F is explicit that raw per-sample
 *   rows are never stored (~57,600 rows for a two-hour ride, ~25x the size of
 *   the object shape). A list row in #62 must never load one, and the cheapest
 *   way to guarantee that is for this package's records not to contain any.
 * - **No `startLatitude`/`startLongitude` pair.** ADR 0004 "Constraints this
 *   places on other work", item 1, forbids a stored position-derived summary
 *   field that a list query selects: it is a home address in a field that every
 *   list render touches. `hasPosition` carries the one bit #62 actually needs.
 * - **No devices and no gear.** #26's description lists them; this issue's
 *   scope is athletes, activities and laps. They are additive object stores in
 *   a later schema version and nothing here forecloses them.
 */

import { unixSeconds } from '@onyourleft/domain';
import type {
  BeatsPerMinute,
  CueCorrectionKind,
  DegreesBearing,
  EffortVisibility,
  RouteProfile,
  ElevationSource,
  GradePercent,
  GroupRideKind,
  Kilocalories,
  Kilograms,
  CueLevel,
  LapRaceModelRecord,
  LinePhase,
  Metres,
  PacerDecisionRecord,
  ReplanRecord,
  RevolutionsPerMinute,
  RiderRole,
  Seconds,
  SegmentSport,
  SegmentVisibility,
  ThresholdTestKind,
  UnixSeconds,
  Watts,
  Wind,
  GeographicPosition,
  Workout,
  WorkoutBlock,
  WorkoutGoals,
} from '@onyourleft/domain';

import type {
  ActivityId,
  AthleteId,
  CameraFrameId,
  LapId,
  PrivacyZoneId,
  RecordingSessionId,
  SegmentEffortId,
  SegmentId,
  RouteId,
  WorkoutId,
} from './ids';
import type { BicyclePaint } from './bicycle-paint';
import type { KitColour } from './kit-colour';
import type { RiderBody } from './rider-body';
import type { NewStreamSet } from './streams';
import type { UnitSystem } from './unit-system';
import type { Visibility } from './visibility';

/**
 * A compile-time assertion that this package's {@link Visibility} and
 * `@onyourleft/domain`'s `SegmentVisibility` are **the same three values**.
 *
 * Two visibility vocabularies in one program is how a `followers` segment ends
 * up rendered by a check written for a two-state enum. The domain package
 * cannot import this one — the dependency points the other way — so the two
 * unions are declared twice and this is what stops them drifting. Widening
 * either without the other makes the line below a type error.
 *
 * ⚠️ **The assignment must be in BOTH directions.** One direction only proves
 * containment, and a `SegmentVisibility` that had dropped a value would still
 * satisfy it.
 */
type VisibilitiesAgree = [
  SegmentVisibility extends Visibility ? true : never,
  Visibility extends SegmentVisibility ? true : never,
];
const visibilitiesAgree: VisibilitiesAgree = [true, true];
void visibilitiesAgree;

/**
 * What a stored calorie estimate was worked out from (#2433). `'power'` and
 * `'heart-rate'` are `@onyourleft/domain`'s `CaloriesBasis`; `'file'` is
 * reserved for a figure an imported file states itself (#2435, #2436).
 */
export type ActivityCaloriesBasis = 'power' | 'heart-rate' | 'file';

/** Every {@link ActivityCaloriesBasis}, for the decoder. */
export const ACTIVITY_CALORIES_BASES: readonly ActivityCaloriesBasis[] = [
  'power',
  'heart-rate',
  'file',
];

/** @see ActivityRecord.calories */
export interface ActivityCalories {
  readonly energy: Kilocalories;
  readonly basis: ActivityCaloriesBasis;
}

/**
 * The sex whose coefficients a heart-rate calorie estimate uses — #2432. Two
 * words because Keytel et al. 2005 fits two equations; *Not set* is the field
 * being absent, never a third value.
 */
export type CalorieSex = 'female' | 'male';

/**
 * The stored sex, or `undefined` for anything else (#2432).
 *
 * An unrecognised value on disk reads as unset rather than a
 * `StoreDecodeError`, for `unit-system.ts`' reason: a hand-edited row decides
 * only whether a heart-rate ride shows a calorie figure, which is not worth
 * taking a rider's library away over, and unset shows none.
 */
export function parseCalorieSex(value: unknown): CalorieSex | undefined {
  return value === 'female' || value === 'male' ? value : undefined;
}

/**
 * How the rider's threshold power was last set — #3689: typed into the
 * Analysis form, accepted from a ramp test's or a 20-minute test's estimate,
 * or accepted from the estimate their recent rides give (#3683).
 */
export type ThresholdPowerSource = 'typed' | 'ramp-test' | 'twenty-minute-test' | 'from-rides';

/** Every {@link ThresholdPowerSource}, in the order the type names them. */
export const THRESHOLD_POWER_SOURCES: readonly ThresholdPowerSource[] = [
  'typed',
  'ramp-test',
  'twenty-minute-test',
  'from-rides',
];

/** How and when the rider's threshold power was set — #3689. */
export interface ThresholdPowerSetBy {
  readonly how: ThresholdPowerSource;
  /** The instant it was written, from the caller's clock: this package reads none. */
  readonly at: UnixSeconds;
}

/**
 * The stored {@link ThresholdPowerSetBy}, or `undefined` for anything else
 * (#3689). An unrecognised value on disk reads as unset rather than a
 * `StoreDecodeError`, for {@link parseCalorieSex}' reason: it decides only
 * whether the Analysis screen says when the threshold was set, which is not
 * worth taking a rider's library away over, and unset says nothing.
 */
export function parseThresholdPowerSetBy(value: unknown): ThresholdPowerSetBy | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { how, at } = value as { readonly how?: unknown; readonly at?: unknown };
  if (!THRESHOLD_POWER_SOURCES.includes(how as ThresholdPowerSource)) return undefined;
  if (typeof at !== 'number' || !Number.isFinite(at)) return undefined;
  return { how: how as ThresholdPowerSource, at: unixSeconds(at) };
}

/**
 * Whether a value can be a stored {@link AthleteRecord.birthYear}: a whole
 * number (#2432). The plausible range — not in the future, not more than 120
 * years back — needs today's date, which this package does not read, so the
 * screen that takes the entry checks it.
 */
export function isBirthYear(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/**
 * The owner of the data on this device.
 *
 * Not an account: Phase 1 has no accounts and no server (owner decision D6).
 * The `ATHLETE` entity survives from #4's model because it is the thing
 * activities belong to and the thing a cross-athlete query must filter on —
 * which is exactly as true with one local athlete as with a million, and is
 * what makes the two-athlete fixtures in the tests meaningful rather than
 * theatrical.
 */
export interface AthleteRecord {
  readonly id: AthleteId;
  readonly displayName: string;
  readonly createdAt: UnixSeconds;

  /**
   * The athlete's threshold power, from which every power zone is derived
   * (#78) and on which #76's load metrics will rest.
   *
   * ⚠️ **Optional, and that is what keeps this off the migration path.** An
   * absent field reads back as `undefined` from a row written before it
   * existed, and the reader substitutes `DEFAULT_THRESHOLD_POWER` — so an
   * existing database needs no data transform, no schema version and no
   * `.upgrade()` hook. That is the same reason versions 1-4 needed no record
   * migrations: every change so far has been additive.
   *
   * A **required** field here would have been different, and worth knowing
   * before someone tries it: it would need the first entry in
   * `SCHEMA_MIGRATIONS` — which is empty — *and* the Dexie `.upgrade()`
   * wiring, which does not exist. `upgradeWith` in `migrations.ts` is written
   * and is never called from `ActivityStore`. Making a field required is
   * therefore a change to the store's core with real risk to real databases,
   * and it should be its own piece of work rather than a side effect of a
   * feature that only needs a number.
   */
  readonly thresholdPower?: Watts;

  /**
   * How and when {@link thresholdPower} was set (#3689): typed, from a test,
   * or from the rider's rides, and the instant it was written. The Analysis
   * screen says it under the threshold, and says once it is more than eight
   * weeks old that a fresh test keeps workout targets right.
   *
   * Optional, so it stays off the migration path for the reason
   * `thresholdPower` gives above: a row written before #3689 reads back with
   * none, which is "not known", and nothing substitutes a default. Only
   * `setAthleteThresholds` writes it, and it never describes a power other
   * than the one beside it: a power changed without one clears it, and a
   * power cleared clears it.
   *
   * ⚠️ **On this device only**, as {@link calorieSex} is: nothing that is
   * sent to an instance or a model reads it; the one place it leaves is the
   * rider's own account export.
   */
  readonly thresholdPowerSetBy?: ThresholdPowerSetBy;

  /** The athlete's threshold heart rate. Optional for the reason above. */
  readonly thresholdHeartRate?: BeatsPerMinute;

  /**
   * The athlete's recorded mass — what a weight-bucketed ranking would use.
   *
   * Optional, so it stays off the migration path for the reason above.
   *
   * ⚠️ **A ranking must not read this.** It is the *current* value, and #66's
   * eighth criterion is that an effort's bucket is fixed when the effort is
   * made: a rider who loses six kilograms this year did not thereby ride last
   * year's climb in a different weight class. The value a board reads lives on
   * `SegmentEffortRecord.attributes`, copied at creation. This field is only
   * ever the *source* of that copy.
   */
  readonly mass?: Kilograms;

  /**
   * The sex whose coefficients the heart-rate calorie estimate uses (#2432):
   * Keytel et al. 2005 fits one equation for men and one for women, and with
   * neither chosen a ride with heart rate and no power has no calorie figure.
   *
   * Optional, so it stays off the migration path for the reason
   * `thresholdPower` gives above: a row written before #2432 reads back with
   * none, which is a rider who has not said, and nothing substitutes a default.
   *
   * ⚠️ **On this device only.** Nothing that is sent to an instance or a model
   * reads it; the one place it leaves is the rider's own account export.
   */
  readonly calorieSex?: CalorieSex;

  /**
   * The year the rider was born, for the heart-rate calorie estimate's age
   * (#2432): the age for a ride is the ride's start year minus this. A year
   * rather than an age, which goes stale, or a date of birth, which identifies
   * a person far better than an estimate needs.
   *
   * Optional for the reason `thresholdPower` gives above, and on this device
   * only, as {@link AthleteRecord.calorieSex} is.
   */
  readonly birthYear?: number;

  /**
   * Which units this athlete reads their numbers in (#238).
   *
   * Optional, so it stays off the migration path for the reason
   * `thresholdPower` gives above: a row written before #238 reads back with no
   * setting, and the one place that substitutes a default is
   * `apps/web/src/units/`.
   *
   * ⚠️ **Nothing this record describes changes when this field does.**
   * `distance` stays metres, an effort's frozen `riderMass` stays kilograms,
   * and an exported file is untouched. It is a **presentation** preference and
   * the conversion happens at the last moment before a string; see
   * `unit-system.ts` and ADR 0020.
   *
   * On the athlete rather than on the device, per ADR 0020 D-2, which is what
   * makes it travel with the account export (#35) and survive an
   * erase-and-reimport. The consequence to hold onto is that a rider with a
   * tablet on the turbo and a phone on the road gets the **same** units on
   * both; that is the intended behaviour of an athlete-scoped setting and not
   * a defect to be worked around with a device override.
   */
  readonly units?: UnitSystem;

  /**
   * The main colour of this athlete's kit in the trainer game (#623).
   *
   * Optional, so it stays off the migration path for the reason
   * `thresholdPower` gives above: a row written before #623 reads back with no
   * choice, and the one place that substitutes the house colour is
   * `apps/web/src/game/bicycle.ts` §`riderKitFor`.
   *
   * ⚠️ **A key into a fixed palette, never a colour** — `kit-colour.ts` says
   * why — and on the athlete rather than the device, for ADR 0020 D-2's reason
   * `units` gives above: it is the rider's own appearance, not a property of
   * the machine drawing it.
   */
  readonly kitColour?: KitColour;

  /**
   * The paint of this athlete's bicycle in the realistic world (#5046).
   *
   * Optional, so it stays off the migration path for the reason
   * `thresholdPower` gives above, and on the athlete for {@link kitColour}'s
   * reason. ⚠️ **A key, never a colour** — `bicycle-paint.ts`. The one place
   * that substitutes the default for a rider who never chose is
   * `apps/web/src/game/realistic-assets.ts` §`bicycleSchemeFor`.
   */
  readonly bicyclePaint?: BicyclePaint;

  /**
   * Which rider the trainer game draws for this athlete (#2839).
   *
   * Optional, so it stays off the migration path for the reason
   * `thresholdPower` gives above: a row written before #2839 reads back with
   * no choice, and the one place that substitutes the default is
   * `apps/web/src/game/rider-body.ts` §`riderBodyFor`.
   *
   * ⚠️ **One half of the rider's one Female / Male choice** (the owner's
   * ruling of 2026-11-20): `setAthleteRider` writes it and {@link calorieSex}
   * together. A row written before the ruling may hold one without the other,
   * so read the choice through `rider-body.ts` §`riderChoiceOf`, never this
   * field alone. It is on the athlete rather than the device for
   * {@link kitColour}'s reason.
   */
  readonly riderBody?: RiderBody;

  /**
   * The rider's own words that are always masked before anything is sent to
   * a hosted model (#839) — a street, a town, a family member's name.
   *
   * Optional, so it stays off the migration path for the reason
   * `thresholdPower` gives above: a row written before #839 reads back with no
   * list, which is an empty one. `masked-words.ts` says what an entry may be
   * and why the list is on the athlete and not in the account export.
   */
  readonly maskedWords?: readonly string[];
}

/** One recorded or imported ride. */
export interface ActivityRecord {
  readonly id: ActivityId;
  /** The owning athlete. Every read of this record filters on it. */
  readonly athleteId: AthleteId;
  readonly name: string;

  /**
   * The absolute instant the ride started, as seconds since the Unix epoch.
   *
   * Stored **beside** `startedAtTimeZone`, never instead of it. #26: "A ride's
   * local start time matters to the rider and its absolute instant matters to
   * ordering, and conflating them breaks both." This field is the ordering
   * half.
   */
  readonly startedAt: UnixSeconds;

  /**
   * The IANA time zone the ride started in — `'Europe/London'`, `'UTC'`.
   *
   * An identifier rather than a signed offset, for two reasons. It survives
   * DST, which a stored offset does not: the same zone is +00:00 in January and
   * +01:00 in July, and a ride re-rendered from an offset shows the wrong local
   * time half the year. And it needs no unit — `@onyourleft/domain` has no
   * signed-duration quantity, and a UTC offset cannot be `Seconds`, which is
   * non-negative by construction. Rather than invent a bare number for a
   * quantity, this field is not a quantity at all. Browsers report it from
   * `Intl.DateTimeFormat().resolvedOptions().timeZone`.
   */
  readonly startedAtTimeZone: string;

  /**
   * Wall-clock duration from start to finish, pauses included.
   *
   * Distinct from `movingTime` and both are stored. #26: deriving one from the
   * other later is impossible because the pause information is gone.
   */
  readonly elapsedTime: Seconds;

  /** Duration excluding pauses. See `elapsedTime`. */
  readonly movingTime: Seconds;

  readonly distance: Metres;

  /** ADR 0004 decision A. Always present; `private` when unspecified. */
  readonly visibility: Visibility;

  /**
   * Whether the activity has **any** position samples at all.
   *
   * `false` is a first-class, ordinary value, not a degraded one: it is the
   * indoor trainer case, which is half this product and the common case in the
   * Phase 1 local milestone. Nothing in this package requires a position, and
   * `false` here must never mean "incomplete".
   *
   * One bit, not a coordinate. #62 needs to know whether to render a map
   * thumbnail without loading a stream; it does not need to know where.
   */
  readonly hasPosition: boolean;

  /**
   * The saved route (#89) this ride was ridden on, when it was ridden on one.
   *
   * Optional, and absent for every ride recorded before #93 as well as for every
   * free ride — so this is additive and needs no record migration, per
   * `README.md` §"An optional field is not a migration". What version 9 *does*
   * add is the `[athleteId+routeId]` index over it, because the one query that
   * reads this field must not be able to run without an athlete: see
   * `schema.ts` §`activityByAthleteAndRoute`.
   *
   * ⚠️ **This is a link, not a copy, and the asymmetry is deliberate.**
   * `RouteRecord` stores its whole computed profile because a route's profile is
   * the route (see §`RouteRecord`). A ride stores only the id, because the two
   * answer different questions: the route says what the road is, the ride says
   * what happened on it. If the route is later edited, this ride\'s ghost would
   * be a replay over a road that changed — which is why
   * `domain/ghost/replay.ts` replays **recorded distance against recorded
   * time** and never re-derives a position from the route\'s geometry. The link
   * is for finding the attempt, not for reconstructing it.
   *
   * ⚠️ Nothing cascades from here. Deleting a route does **not** delete or
   * rewrite the rides ridden on it: the ride happened, and a dangling id simply
   * means no ghost is offered. `deleteRoute` is unchanged, and a ghost lookup
   * that finds a route id it cannot resolve returns no attempts rather than
   * throwing.
   */
  readonly routeId?: RouteId;
  readonly averagePower?: Watts;

  /**
   * The ride's calorie estimate, worked out **once, when it was saved or
   * imported** (#2433), and the basis it rests on.
   *
   * Stored rather than worked out on read for `averagePower`'s reason: the
   * samples are in hand at save, and a list must not decode streams. Stored
   * also **freezes** the rider's weight and age at the ride, so a later change
   * in Settings does not rewrite last year's rides — the same rule
   * `FrozenEffortAttributes` keeps for a segment board.
   *
   * Optional, so it stays off the migration path for the reason
   * `AthleteRecord.thresholdPower` gives: a ride saved before #2433, and a ride
   * with neither power nor a heart-rate estimate, has none — a dash on screen,
   * never `0 kcal`.
   */
  readonly calories?: ActivityCalories;

  /**
   * The **threshold-independent** half of this ride's load (#77).
   *
   * `packages/domain`'s `analysis/load.ts` computes a ride's load from two
   * things: an effort-weighted power (or heart rate), which needs every sample
   * and is expensive, and the athlete's current threshold, which is one
   * division. These fields carry the expensive half, so a chart over a thousand
   * rides can be drawn from `listActivitySummaries` alone — #77's seventh
   * criterion forbids loading stream data to draw it, and decoding a thousand
   * power channels is exactly what that criterion is about.
   *
   * ⚠️ **The load itself is deliberately NOT stored.** It depends on the
   * threshold, and since #76 a rider can change theirs — so a stored load would
   * be silently stale across the whole history the moment they did, and nothing
   * would say so. Storing the part that does not move and deriving the part
   * that does is what keeps the chart and the ride screen agreeing.
   *
   * ⚠️ **At most one of the two is set**, and which one says what basis was
   * used: power where the ride has it, heart rate where it does not. That
   * mirrors `apps/web/src/analysis/load.ts`'s `loadFrom`, where the ordering is
   * a decision rather than a fallback chain's accident — heart rate lags an
   * effort and saturates. One field per basis rather than one number plus a
   * label is what stops a bpm being read as watts; `streams.ts` states the same
   * rule for the same reason.
   *
   * ⚠️ **"At most one" holds for what the client WRITES, not for every row**
   * (#1070). A row written before #1070 with `effortWeightedPower: 0` — a
   * power channel that read nought throughout — and then backfilled from heart
   * rate holds both: the stale 0 and the heart-rate figure, because a summary
   * is merged into the row. The client reads a 0 W here as absent, so the
   * heart rate is the basis; `apps/web/src/analysis/summary.ts` §"This file
   * owns one invariant" is that rule. This store neither enforces nor repairs
   * it, and round-trips both fields as written.
   *
   * Optional, so this is additive and needs no migration — see `README.md`
   * §"An optional field is not a migration".
   */
  readonly effortWeightedPower?: Watts;

  /**
   * @see effortWeightedPower — set only when the ride has no power basis: no
   * power channel, or (since #1070) one whose weighted power rounds to 0 W, in
   * which case a backfilled row may still hold that stale 0 beside this.
   */
  readonly effortWeightedHeartRate?: BeatsPerMinute;

  /**
   * How long the basis channel actually reported, which is what a load is
   * proportional to.
   *
   * Not `movingTime`. A ride that lost a third of its trace produces a load a
   * third light, and `analysis/load.ts` records why that is reported rather
   * than corrected: inventing the missing third is the fabrication the gap rule
   * exists to prevent.
   *
   * ⚠️ **`0` with no basis beside it is a marker, not a measurement** (#1084):
   * the client found nothing a load could be worked out from — too short, or
   * no usable power or heart rate — and says so rather than leaving the field
   * absent, which reads as a ride nobody has worked out yet.
   * `apps/web/src/analysis/summary.ts` §`NO_LOAD_TO_WORK_OUT` owns the rule;
   * this store round-trips it as written, and no migration was needed.
   */
  readonly loadCoveredTime?: Seconds;

  /**
   * The immutable original file, if one exists — its local storage key and the
   * SHA-256 of its bytes, lowercase hex.
   *
   * The file itself is #27's; this is the reference to it. The hash is what
   * #37 deduplicates on, which is why `schema.ts` indexes it. Absent for a ride
   * recorded live that has not been encoded to FIT yet (#45, #29).
   */
  readonly originalFile?: OriginalFileReference;

  /**
   * Whether the rider has said this ride **may be raced** as a ghost by another
   * rider (#793, ADR 0021 D-5.1, ADR 0039 D-2.1).
   *
   * ⚠️ **Its own record, and never the share setting.** `visibility` says who
   * may SEE a ride; this says whether a stranger may RACE it, and ADR 0021
   * D-5.1 is explicit that sharing a ride is not consent to being raced. A
   * cross-rider ghost read that consulted `visibility` instead of this is the
   * finding ADR 0039 D-4.6 names.
   *
   * **`false` unless the rider turned it on**, per ride, and revocable: the
   * ride detail view is the one place it is set (`setActivityMayBeRaced`). It
   * is required rather than optional so "off" is a stored fact on every row,
   * which is why version 15 is a record migration
   * (`migrations.ts` §`ACTIVITY_MAY_BE_RACED`) rather than an optional field.
   *
   * ⚠️ **A `true` here does not make the ride a ghost.** Nothing in this
   * build offers another rider's ride as one — #331 does that, after the
   * consent-scoped store test (`activity-store.race-consent.test.ts`) has
   * merged, and a ride whose privacy-zone trim touches the raced route is
   * still refused.
   */
  readonly mayBeRaced: boolean;

  /**
   * What the rider's badges (#947) need to know about this ride that its
   * other fields do not say — or absent where nothing has worked it out yet.
   *
   * ⚠️ **Present means "worked out", even when every member is absent**: a
   * ride with no altitude and no power that has been looked at carries `{}`,
   * so a backfill can tell it from one nobody has read yet and does not decode
   * it again. @see RideFacts
   *
   * Optional, so this is additive and needs no migration — `README.md`
   * §"An optional field is not a migration" — and a ride written before #947
   * reads as one nothing has worked out, which is what it is.
   */
  readonly rideFacts?: RideFacts;

  readonly createdAt: UnixSeconds;
}

/**
 * The facts about one ride a badge (#947) is earned from, beyond what the
 * activity row already holds (its distance, moving time, start and route).
 *
 * Two kinds, and the difference matters to anyone reading them back:
 *
 * - **derived from the samples** — {@link ascent} and {@link bestPower}. Worked
 *   out again from the stream set at any time, which is what a backfill does
 *   for a ride saved before #947;
 * - **known only while riding** — {@link workoutFinished} and
 *   {@link ghostRaced}. Written by the ride that knew them, and by nothing
 *   else: a ride saved before #947, or brought in from a file, does not say,
 *   and nothing can find out afterwards.
 *
 * ⚠️ **Not a badge.** Nothing here says what was earned: badges are derived
 * from these and the rest of the row at read time (`apps/web/src/progress/`),
 * so deleting a ride takes away what it earned and nothing is left to go
 * stale.
 */
export interface RideFacts {
  /**
   * Total ascent from the ride's own altitude readings, accumulated by run
   * (`@onyourleft/domain` §`recordedAscent`). **Absent — never zero — where
   * the ride recorded no elevation**: an indoor ride did not climb nought
   * metres, it climbed nothing anybody measured.
   */
  readonly ascent?: Metres;
  /**
   * The ride's best average power over the durations the badges read, one
   * entry per duration the ride covered with power. Absent where the ride had
   * no power; an entry is absent for a duration no unbroken window covered.
   */
  readonly bestPower?: readonly { readonly duration: Seconds; readonly power: Watts }[];
  /** `true` when a structured workout was ridden to its end on this ride. */
  readonly workoutFinished?: boolean;
  /** `true` when this ride raced the rider's own ghost and the race settled. */
  readonly ghostRaced?: boolean;
  /**
   * Every re-plan decision made during this ride, oldest first — #1244,
   * ADR 0048 D-6 P9 (the owner's Q8: *"accepted and refused moves kept with
   * the ride"*): the move, the rule that decided, and the time, and a move
   * that was accepted and then not ridden. Known only while riding, like
   * {@link workoutFinished}. Absent for a ride with none.
   *
   * Each is one of `@onyourleft/domain` §`ReplanRecord`'s shapes and is read
   * back through `readReplanRecord`, which reads a record whole or not at
   * all. It holds a move and a reason from two closed lists, and no text.
   *
   * ⚠️ **A record that does not read is dropped, never the ride.** On the way
   * in and on the way out the store keeps each record that reads, skips one
   * that does not, and counts it in {@link replansDropped}. A ride is never
   * refused, and never unreadable, for its audit trail (#1244's review).
   */
  readonly replans?: readonly ReplanRecord[];
  /**
   * How many of this ride's re-plan records could not be kept or read back:
   * written by a build that knew a move this one does not, or edited by
   * hand. Absent when none was. A count and nothing of the records.
   */
  readonly replansDropped?: number;
  /**
   * The private races this ride was ridden in, in the order they ended, each
   * as its room told this device — #785, the owner's ruling of 2026-10-14:
   * *"a ride in a room always records, and the race result is stored with
   * that ride on the device"*. Known only while riding, like
   * {@link workoutFinished}. Absent for a ride in no race.
   *
   * A LIST because one recording can carry two game rides, each in a race
   * (#1360's review, N3): the second is kept beside the first, never in its
   * place.
   *
   * ⚠️ **A race that does not read is dropped, never the ride**, on the way in
   * and on the way out, as for {@link replans}. @see RoomRaceFact
   */
  readonly races?: readonly RoomRaceFact[];
  /**
   * The blocks of each structured workout ridden on this ride, in the order
   * they came up — #1319. One entry per block of the plan, including the ones
   * never reached, so the ride's page can say what was ridden of each.
   * Known only while riding, like {@link workoutFinished}. Absent for a ride
   * with no workout under a recording.
   *
   * ⚠️ **A list that does not read is dropped whole, never the ride**, as a
   * recording's laps are: a block is numbered by where it stands, so a list
   * with one entry taken out would call the third block the second.
   * @see WorkoutBlockFact
   */
  readonly workoutBlocks?: readonly WorkoutBlockFact[];
  /**
   * The threshold power the ride's first workout was ridden against — #3670:
   * the one the trainer was sent each block's share of, that day. A block's
   * target is a share and its result is watts, and this is what joins them;
   * the rider's threshold today is not it, since #76 it can change. Absent on
   * every ride saved before it was kept, and on a ride with no workout.
   *
   * ⚠️ **Optional and tolerant, so not a migration**: anything but a finite,
   * positive whole number of watts reads as absent, and never costs the ride
   * or its {@link workoutBlocks}. @see workoutThresholdOf
   */
  readonly workoutThreshold?: Watts;
  /**
   * The races with AI bots this ride was ridden in, in the order they ended —
   * #2710, ADR 0071 D-4.4: each one's seed, bot-code version, decision log and
   * the rider's own input at every race tick, so the race replays under the
   * version it was ridden with. Known only while riding, like
   * {@link workoutFinished}; absent for a ride with none. Stays on this device:
   * no sync rule sends it (D-11, *"Not decided here"*).
   *
   * ⚠️ **A record that does not read is dropped, never the ride**, on the way
   * in and on the way out, as for {@link races}. Since schema version 22.
   */
  readonly lapRaces?: readonly LapRaceModelRecord[];
  /**
   * `true` when the rider rode at least the drafted share of this ride's
   * distance in the bot pacer's or their own ghost's draft — #2451, ADR 0066
   * D-5.3 and D-5.6. Known only while riding, like {@link workoutFinished};
   * absent for a ride that was not drafted, and for one brought in from a file.
   */
  readonly drafted?: boolean;
  /**
   * When, on the recording's own clock, the rider was in that draft — #2451,
   * ADR 0066 D-5.2: what marks a segment effort found in this ride, by the
   * share of the effort's own distance ridden inside these spans. Oldest
   * first. Absent for a ride with none.
   *
   * ⚠️ **A list that does not read is dropped whole, never the ride**, as
   * {@link workoutBlocks} is. @see DraftSpan
   */
  readonly draftSpans?: readonly DraftSpan[];
  /**
   * The draft strength this ride was ridden at in a room — #4591, the owner's
   * ruling of 2026-12-20: *"a saved ride notes the draft strength ridden (the
   * range, if it changed)"*. The lowest and the highest strength in force
   * while the ride was recording: a race's is the room's and the two are
   * equal, a group ride's is the rider's own and they differ once the rider
   * moved it. Known only while riding, like {@link drafted}; absent for a
   * ride in no room, in a room with drafting off, and for one recovered after
   * a crash.
   *
   * ⚠️ **A fact that does not read is dropped, never the ride**, as
   * {@link draftSpans} is. @see DraftStrengthFact
   */
  readonly draftStrength?: DraftStrengthFact;
  /**
   * The AI pacer's decision log for this ride — #2712, ADR 0072 D-5: every
   * ask, oldest first, with the seconds ridden it was asked and answered at
   * and what became of it — since #2835 (ADR 0083 D-5) each one a decision of
   * the device's, with the direction ridden, the rule that set it, where the
   * rider was against the pacer and a word for what became of the line —
   * and the pacer-code version it was ridden under
   * (`@onyourleft/domain` §`MODEL_PACER_CODE_VERSION`), with the pacer's
   * W/kg, the route, the air and position, and the game ride's start on the
   * recording's clock (#2712's review): the whole of what the pacer did, so
   * the pacer replays from it (§`pacerDirectionAt`). Known only while riding, like
   * {@link workoutFinished}; absent for a ride with no AI pacer.
   *
   * It holds numbers and words from closed lists and no text: **the
   * lines of feedback the rider was shown are not kept.** The instance keeps
   * no copy (ADR 0036 D-3 (c)).
   *
   * ⚠️ **A log that does not read is dropped whole, never the ride**, as
   * {@link draftSpans} is: a decision missing from the middle would replay a
   * different pacer.
   */
  readonly pacerModel?: PacerModelFact;
  /**
   * `true` when some of this ride was ridden in the trainer game's open world
   * — #3088, the owner's ruling of 2026-11-25. Known only while riding, like
   * {@link drafted}, and kept by the recording's checkpoint too, so a ride
   * recovered after a crash still says so. Absent for every other ride, and
   * for one brought in from a file.
   *
   * ⚠️ **A ride carrying it is matched against no segment**
   * (`apps/web/src/segments/backfill.ts`): its positions are the streets the
   * game drew under a simulated rider, not where a bicycle was, so its
   * efforts never become personal bests or reach a shared board. A ride
   * without it is matched exactly as before.
   */
  readonly openWorld?: boolean;
  /**
   * The AI group ride this ride was ridden in — #3303, epic #3296, ADR 0101:
   * the line's seed, the average the rider chose, the size of the group, the
   * rules' version and the line's log, so the ride page can say what happened
   * (#3310) and the line replays under the rules it was ridden with. Known
   * only while riding, like {@link drafted}; absent for every other ride, and
   * for one brought in from a file or recovered after a crash. It stays on
   * this device: no sync rule sends it.
   *
   * Optional, so it stays off the migration path for the reason above: a ride
   * saved before #3303 reads back with the field absent.
   *
   * ⚠️ **A fact that does not read is dropped whole, never the ride**, as
   * {@link pacerModel} is: an entry missing from the middle of the log would
   * be a different ride.
   */
  readonly groupRide?: GroupRideFact;
  /**
   * The threshold test this ride was ridden as — #3834, Owner decision D2:
   * which test, where its blocks begin in {@link workoutBlocks}, and the
   * number it was ridden against, so the ride's page works out the same
   * estimate the Ride screen offered, from this ride's own blocks and power.
   * Known only while riding, like {@link drafted}; absent for every other
   * ride, and for one brought in from a file or recovered after a crash.
   *
   * Optional, so it stays off the migration path: a ride saved before #3834
   * reads back with the field absent, and its page offers no estimate.
   *
   * ⚠️ **A fact that does not read is dropped whole, never the ride**, as
   * {@link groupRide} is. @see ThresholdTestFact
   */
  readonly thresholdTest?: ThresholdTestFact;
}

/**
 * What a ride kept of the threshold test it was ridden as — #3834. Words from
 * a closed list and numbers, and no text.
 */
export interface ThresholdTestFact {
  /** Which test (`@onyourleft/domain` §`THRESHOLD_TESTS`). */
  readonly test: ThresholdTestKind;
  /**
   * Where the test's own rows begin in {@link RideFacts.workoutBlocks}: after
   * those of any workout ridden earlier in the same recording. A whole number,
   * nought or more.
   */
  readonly firstBlock: number;
  /**
   * The threshold the test was ridden against, in watts — its targets are
   * shares of it, so a ramp's steps have a size. Absent where the ride did
   * not say.
   */
  readonly thresholdWatts?: number;
  /** What {@link thresholdWatts} was: the rider's own threshold, or a starting point (#3682). */
  readonly against?: 'own' | 'starting-point';
}

/** The most entries a group ride's log holds: {@link GroupRideFact.log}. */
export const GROUP_RIDE_LOG_MOST = 5_000;

/**
 * One entry of a group ride's log: what the line was doing and where the
 * rider stood in it, from `at` until the next entry. Words from closed lists
 * and numbers, and no text.
 */
export interface GroupRideLogEntry {
  /** Seconds of the group ride ridden when this began, from nought: @see GroupRideFact.startedAt */
  readonly at: number;
  /** The line's phase (`@onyourleft/domain` §`LINE_PHASES`). */
  readonly phase: LinePhase;
  /** The rider's role in the line (`@onyourleft/domain` §`RIDER_ROLES`), `dropped` (#3420) included. */
  readonly role: RiderRole;
  /**
   * The group's speed then, metres a second: the plan's on the road under the
   * front, or the eased speed while the line held for the rider or was paced
   * to them (ADR 0101's amendment of 2026-11-27).
   */
  readonly groupSpeed: number;
}

/** Every press a group ride keeps. @see GroupRidePress */
export const GROUP_RIDE_PRESSES = [
  'pull-off',
  'sit-in',
  'sit-out',
  'pull-length',
  'slower',
  'faster',
  'chosen-speed',
] as const;

/** The presses that change the group's target (#3424, #3486), each kept with the target it set. */
export const GROUP_RIDE_TARGET_PRESSES = ['slower', 'faster', 'chosen-speed'] as const;

/** The least and the most a kept pull length may be, seconds: a decision window, and an hour. */
export const GROUP_RIDE_PULL_SECONDS_LEAST = 1;
export const GROUP_RIDE_PULL_SECONDS_MOST = 3_600;

/**
 * One thing the rider told the group (#3307, ADR 0101 D-3.7): a pull-off
 * press that was taken, so one made on the front, or the sit-in choice
 * turned on (`sit-in`) or off (`sit-out`). A word from a closed list and a
 * time, and no text.
 *
 * **`pull-length`** (#3631): the rider changed how long their pull is, and
 * `seconds` is the length they chose, from then on. It is on that press and
 * on no other. ⚠️ Nothing replays a kept ride yet: the presses are kept so
 * that a replay could hand the line what it was ridden with, and one would
 * have to know that a press kept at a ride time is taken by the rotation at
 * its **next** decision window. The
 * ride offers 10 s to 2 min in steps of 10 s (`apps/web`
 * §`group-ride/rider-input.ts`); what is kept is held only to
 * {@link GROUP_RIDE_PULL_SECONDS_LEAST} – {@link GROUP_RIDE_PULL_SECONDS_MOST},
 * so a later build may offer other lengths without a fact going unread.
 *
 * **`slower` and `faster`** (#3424, rules version 18): the rider changed the
 * group's target average by a step, and `targetSpeed` is the target it set,
 * metres a second, the average from `at` on (on a loop, of each lap). The
 * plan for it is solved off the ride's thread, from the rider's odometer at
 * `at`, and the group rode it from `takenAt`, the first tick after it was
 * solved: a replay needs both. Only a press the group took is kept: one
 * refused at the end of the group's range, or overtaken by a newer press
 * before it was solved, changed nothing.
 *
 * **`chosen-speed`** (#3486, rules version 27): not a press the rider made,
 * but the end of a first-ride walkthrough ridden to its end, which hands the
 * ride to the speed the rider chose in the setup. Kept as `slower` and
 * `faster` are, with the target it set and when it was taken, for the same
 * reason: the plan for it is solved off the ride's thread.
 */
export type GroupRidePress =
  | {
      /** Seconds of the group ride ridden when it was made, from nought. */
      readonly at: number;
      readonly press: Exclude<
        (typeof GROUP_RIDE_PRESSES)[number],
        'pull-length' | (typeof GROUP_RIDE_TARGET_PRESSES)[number]
      >;
    }
  | {
      readonly at: number;
      readonly press: (typeof GROUP_RIDE_TARGET_PRESSES)[number];
      /** The target average it set, metres a second. */
      readonly targetSpeed: number;
      /** Seconds of the group ride ridden when the group took the new plan: never before {@link at}. */
      readonly takenAt: number;
    }
  | {
      readonly at: number;
      readonly press: 'pull-length';
      /** The pull length chosen, seconds. */
      readonly seconds: number;
    };

/**
 * One correction the rider's cue selector returned (#3383, ADR 0101 D-5.6):
 * said as a cue, or kept as a quiet mark on the role strip in place of a
 * third of the same in a row. A word from a closed list, a time and a flag,
 * and no text.
 */
export interface GroupRideCorrection {
  /** Seconds of the group ride ridden when it was returned, from nought, on the log's clock. */
  readonly at: number;
  /** Which correction (`@onyourleft/domain` §`CUE_CORRECTION_KINDS`). */
  readonly kind: CueCorrectionKind;
  /** `true` for a quiet mark, which was not said; `false` for a cue that was. */
  readonly quiet: boolean;
}

/** @see RideFacts.groupRide */
export interface GroupRideFact {
  /** The rules it was ridden under (`@onyourleft/domain` §`GROUP_RIDE_CODE_VERSION`). */
  readonly version: number;
  /**
   * The kind of ride (#3420, `@onyourleft/domain` §`GROUP_RIDE_KINDS`).
   * **Absent, the ride was `no-drop`**: every ride kept before #3420 was, and
   * a no-drop ride is kept without it, so every saved ride reads as it did. A
   * kind that is not one of the list does not read, and the fact is dropped
   * whole, as any other part that does not read.
   */
  readonly kind?: GroupRideKind;
  /** The line's seed: every draw the line made came from it. */
  readonly seed: number;
  /**
   * The recording's elapsed seconds when the group's clock read nought:
   * about nought when the recording began at the press, and less than nought
   * when it began part-way through the group ride.
   *
   * ⚠️ **Only near the start is a log entry's `at` plus this where it falls
   * on the saved ride's timeline** (#3310, from PR #3364's delta review): the
   * recording's elapsed time counts every second, and the group's clock only
   * the simulation steps that ran, so the two part after a HUD pause or a
   * long stall. A duration in the group ride is read on the group's clock
   * alone, to {@link ridden}.
   */
  readonly startedAt: number;
  /**
   * Seconds of the group ride ridden when it was last kept, on the group's
   * own clock as the log's `at` is: where the last log entry ends (#3310).
   * Never before the last entry's `at`. Absent from a fact kept before #3310,
   * whose last entry is read to the recording's end instead.
   */
  readonly ridden?: number;
  /**
   * Metres the rider rode with the group, on the group's own clock: from
   * where it read nought to {@link ridden} (#3449). The debrief's average
   * ridden is this over {@link ridden}, so riding on alone past a finish is
   * not counted in it. Never below nought. Absent from a fact kept before
   * #3449, whose average is read from the whole ride's totals instead.
   */
  readonly riddenDistance?: number;
  /**
   * The average speed the rider chose for the whole ride, metres a second
   * (ADR 0101 D-2.1): the one at the start. A `slower` or `faster` press in
   * {@link presses} sets another from its time on (#3424).
   */
  readonly targetSpeed: number;
  /** How many bots rode in the line beside the rider. */
  readonly bots: number;
  /**
   * The line's log, oldest first: an entry each time the line's phase or the
   * rider's role changed, the first at the start. At most
   * {@link GROUP_RIDE_LOG_MOST} entries.
   */
  readonly log: readonly GroupRideLogEntry[];
  /**
   * `true` when the ride had more changes than the log holds, more presses
   * than {@link presses} does, or more corrections than {@link corrections}
   * does, and the rest were not kept.
   */
  readonly logCut?: true;
  /**
   * What the rider told the group, oldest first (#3307): what the line
   * decided depends on these as well as on the seed, so a ride is replayed
   * with them. At most {@link GROUP_RIDE_LOG_MOST}. Absent for a ride in
   * which the rider pressed nothing, and for every ride kept under rules
   * version 1, which had no press.
   */
  readonly presses?: readonly GroupRidePress[];
  /**
   * `true` when the ride was the first-ride walkthrough (#3425): one slow
   * rotation, three bots and a rider's pull of its own
   * (`@onyourleft/domain` §`RotationSetup.riderPullMs`), each step explained
   * before it happens. Under rules version 3 that is all a replay needs
   * beside {@link seed} and {@link presses}: the walkthrough's group speed is
   * {@link targetSpeed}. Absent for every other ride.
   */
  readonly walkthrough?: true;
  /**
   * The rider's pull the line was set up with, seconds (#3700, the setup's
   * *Your pull*): what the rotation asked of the rider's first turn, before
   * any `pull-length` press in {@link presses}. **Absent, it was the
   * rotation's own 30 s** (`@onyourleft/domain` §`ROTATION_RIDER_PULL_MS`),
   * as on every ride kept before it, or the walkthrough's own, which
   * {@link walkthrough} says. Between {@link GROUP_RIDE_PULL_SECONDS_LEAST}
   * and {@link GROUP_RIDE_PULL_SECONDS_MOST}: one that is not does not read,
   * and the fact is dropped whole, as a bad press is, since the line replays
   * from it.
   */
  readonly riderPullSeconds?: number;
  /**
   * Every correction said and every quiet mark kept, oldest first (#3383),
   * so the debrief can count them. At most {@link GROUP_RIDE_LOG_MOST}; past
   * that, {@link logCut}. Kept, **empty when there was none**, by every ride
   * since #3383; **absent** only from a fact kept before it, whose
   * corrections are not known — never read as none.
   */
  readonly corrections?: readonly GroupRideCorrection[];
  /**
   * The coaching level the rider chose at setup (#3422, `@onyourleft/domain`
   * §`CUE_LEVELS`). **Absent reads as `learn`**: every ride kept before levels
   * existed was coached at it. A level this build does not name is left out,
   * and the rest of the fact is kept: the cues are not what the line replays.
   */
  readonly level?: CueLevel;
  /**
   * When `learn` faded to `remind`, seconds of the group ride from nought as
   * {@link GroupRideLogEntry.at} is (#3422). Absent for a ride that never
   * faded, and for every ride kept before levels existed; left out on a level
   * other than `learn`, which never fades.
   */
  readonly fadedAt?: number;
}

/**
 * @see RideFacts.pacerModel
 *
 * The log, and what replaying it needs beside the log (#2712's review): the
 * pacer's W/kg, the road, and the air and position the pacer is ridden in,
 * and where the directed game ride began on the recording's clock. Every
 * field is required but {@link wind}: a log missing any of them does not
 * replay, and is dropped whole.
 */
export interface PacerModelFact {
  readonly version: number;
  readonly decisions: readonly PacerDecisionRecord[];
  /**
   * The pacer's advertised W/kg, the rider's choice (`@onyourleft/domain`
   * §`BotPacerPlan.intensityWattsPerKilogram`). Its mass is the code's
   * `BOT_MASS_KILOGRAMS`, fixed under {@link version}.
   */
  readonly pacerWPerKg: number;
  /**
   * Where the directed game ride began, on the recording's own clock — the
   * clock its samples and `draftSpans` are stamped by: the instant its
   * seconds ridden (`askedAtS`, `arrivedAtS`) count from. A decision's
   * instant in the recording is this plus its seconds ridden.
   */
  readonly startedAt: UnixSeconds;
  /**
   * The route the game ride was ridden on (`RidableRoute.id`): a saved
   * route's id or a built-in's, never a position. The pacer's grade is read
   * off this route's profile.
   */
  readonly routeId: string;
  /**
   * The riding position the game ride was ridden in. The pacer's drag area is
   * the rider's position's (`apps/web` §`rideConditionsFor`), so it moves the
   * pacer's speed and with it where on the road each decision lands.
   */
  readonly position: PacerRidingPosition;
  /** The wind the game ride was ridden in; absent for still air, as `SimulationSetup.wind` is. */
  readonly wind?: Wind;
}

/** `@onyourleft/physics` §`RidingPosition`, which this package does not depend on. */
export type PacerRidingPosition = 'upright' | 'hoods' | 'drops';

/**
 * One stretch of a ride the rider spent in the draft — #2451. Two instants on
 * the recording's clock, the clock its samples are stamped by: the span
 * begins when the in-draft state of ADR 0066 D-5.6 begins, and ends when it
 * ends. `to` is never before `from`.
 */
export interface DraftSpan {
  readonly from: UnixSeconds;
  readonly to: UnixSeconds;
}

/**
 * The draft strength a ride in a room was ridden at — #4591: the lowest and
 * the highest in force while it was recording, each a whole percent from 0
 * (no draft) to 100 (the draft model's own), `minimumPercent` never above
 * `maximumPercent`. Equal when the strength never changed.
 */
export interface DraftStrengthFact {
  readonly minimumPercent: number;
  readonly maximumPercent: number;
}

/**
 * What became of one block of a structured workout on a ride — #1319.
 *
 * - `ridden`: the block was ridden from its start to its end.
 * - `cut-short`: the block was begun and not finished — the workout was ended
 *   in it, the recording ended or died in it, or the recording began after it
 *   had started. Its figures are over what was ridden of it.
 * - `skipped`: the workout ended before this block came up, or the rider
 *   started the workout after it (#3616).
 */
export type WorkoutBlockOutcome = 'ridden' | 'cut-short' | 'skipped';

/** The outcomes, in one list for a reader that checks one. */
export const WORKOUT_BLOCK_OUTCOMES: readonly WorkoutBlockOutcome[] = [
  'ridden',
  'cut-short',
  'skipped',
];

/**
 * One block of a workout as the ride's page lists it — #1319.
 *
 * The block itself is kept as the plan said it when it came up (a re-plan
 * changes the blocks after the one being ridden, never that one), so its
 * target is said by `@onyourleft/domain` §`workoutBlockText` from the block,
 * a share of threshold and never watts.
 *
 * ⚠️ **The figures are worked out once, when the ride is saved**, from the
 * samples the save writes and by the rule a lap's are (`apps/web`
 * §`recording/laps.ts`): the mean and the highest of the readings that exist
 * between the block's two marks. Each is absent where nothing measured it.
 */
export type WorkoutBlockFact =
  | {
      readonly outcome: 'ridden' | 'cut-short';
      readonly block: WorkoutBlock;
      /**
       * The stall rescue eased the trainer at some point in the block (#441).
       * Present only as `true`: such a block is not a block ridden badly.
       */
      readonly eased?: true;
      /**
       * #3616: the rider started the workout in this block, this many seconds
       * into its plan — a step they picked, *Skip warm-up*, or a time. Present
       * only on that block, and only for a start after the plan's beginning;
       * the blocks before it are `skipped`.
       */
      readonly startOffset?: Seconds;
      readonly startedAt: UnixSeconds;
      readonly elapsedTime: Seconds;
      readonly movingTime: Seconds;
      readonly averagePower?: Watts;
      readonly maxPower?: Watts;
      readonly averageHeartRate?: BeatsPerMinute;
      readonly maxHeartRate?: BeatsPerMinute;
      readonly averageCadence?: RevolutionsPerMinute;
    }
  | { readonly outcome: 'skipped'; readonly block: WorkoutBlock };

/**
 * A race, as its room told the device that rode it — #785. The room's own
 * word (its `finish` message, ADR 0028 D-2: the room's order is the one that
 * counts), never a place this device worked out.
 *
 * ⚠️ **No other rider is in it.** A place and a count, and nothing of anybody
 * else — not a name, not a time, not a power — so the device copy holds this
 * rider's result and only theirs; every rider's result, with names and
 * flags, is the instance's, shown to the race's riders only (#785, Q2).
 *
 * What it can say, and nothing else reads:
 *
 * - `place` and `finishers`: the room's order was heard, and this rider is in it.
 * - `finishers` alone (`place: null`): the order was heard, and this rider is
 *   not in it — they did not finish, in the room's word.
 * - neither, with `crossedTheLine: true`: the rider crossed the line on this
 *   device and ended their ride before the room's order came (#1360's review,
 *   N2). The room sends no place before its `finish`; but its standings
 *   (#1347) say who is across, so — #1364 — `placeAcross` and `across` say
 *   where this rider was among the riders already across, when the room's
 *   standings had them across. Never a place in the room's order.
 * - neither, and no `crossedTheLine`: the rider left while the race ran.
 */
export interface RoomRaceFact {
  /** The room's id on the instance, as the client takes one (1–128 of `A–Z a–z 0–9 _ -`). */
  readonly roomId: string;
  /**
   * This rider's place in the room's finish order, 1 for the winner — or
   * `null` when they are not in it: they did not finish, or the device never
   * heard the order because the rider left before the room said it was over.
   */
  readonly place: number | null;
  /**
   * How many riders the room's finish order holds — or `null` when the
   * device never heard it (the rider left the race before it was over).
   */
  readonly finishers: number | null;
  /**
   * `true` only when the order was NOT heard (`finishers: null`) and the rider
   * crossed the line on this device before ending their ride. Absent otherwise:
   * once the order is heard, it is the room's word on who finished.
   */
  readonly crossedTheLine?: true;
  /**
   * This rider's place among the riders the room's standings had across the
   * line when the ride ended, 1 for the first across — #1364. Only with
   * `crossedTheLine`, and only with {@link across}; absent where the room's
   * standings did not have this rider across. The ROOM's word (its
   * `FLAG_FINISHED` and its order, ADR 0028 D-2), never this device's own.
   */
  readonly placeAcross?: number;
  /** How many riders the room's standings had across the line then, this rider among them (#1364). */
  readonly across?: number;
}

/** @see {@link ActivityRecord.originalFile} */
export interface OriginalFileReference {
  readonly key: string;
  /** SHA-256 of the file's bytes, lowercase hex, 64 characters. */
  readonly sha256: string;
}

/**
 * One segment (#64) — a named stretch of road with a direction, against which
 * efforts are timed.
 *
 * The shape is `@onyourleft/domain`'s `Segment` with this package's branded
 * ids substituted. The geometry, the endpoint model, the minimum length and the
 * two constraints that bind them are all stated there, in
 * `segment/segment.ts`; this type is where they are persisted.
 *
 * ⚠️ **There is no reference to the activity a segment was created from, and
 * that absence is #64's second acceptance criterion.** The criterion reads:
 * *"The created segment's geometry is a **copy**, not a reference into the
 * source activity: deleting the source activity leaves the segment intact …
 * The failure prevented is a leaderboard that evaporates when one rider tidies
 * their history."*
 *
 * A stored `sourceActivityId` would satisfy the letter of that and invite the
 * breach: the next contributor to write a cascade sees a foreign key and
 * cascades it, and `deleteActivity` already cascades laps, streams and signed
 * records for good reasons. A reference that must never be followed is worse
 * than no reference, so there is none, and `activity-store.test.ts` asserts
 * that deleting an activity leaves its segments untouched. Provenance is
 * carried by {@link createdBy}, which is what #64's field table asks for —
 * "Ownership, and moderation".
 *
 * ⚠️ **No OSM identifier belongs on this record** — no way id, no node id, no
 * edge id — per [ADR 0012](../../../docs/adr/0012-data-licence.md) D-1. Adding
 * one converts the whole segment corpus into an ODbL Derivative Database, and
 * it would arrive looking like a matcher optimisation. D-3 says where such data
 * goes instead: its own object store, licensed ODbL, beside a segment record
 * that keeps its own-trace geometry.
 */
export interface SegmentRecord {
  readonly id: SegmentId;
  /** The athlete who created it. Every read of this record filters on it. */
  readonly createdBy: AthleteId;
  readonly name: string;
  readonly sport: SegmentSport;

  /**
   * The path, in the direction of travel — a copy of a span of the creator's
   * own recorded activity, never a reference into it.
   */
  readonly geometry: readonly GeographicPosition[];

  readonly start: SegmentEndpointRecord;
  readonly end: SegmentEndpointRecord;

  /** Travels with the segment, so retuning the default cannot re-decide it. */
  readonly bearingToleranceDegrees: number;

  /** Length along {@link geometry}, not the straight line end to end. */
  readonly distance: Metres;

  /** Absent when the source carried no altitude. **Not zero** — see below. */
  readonly elevationGain?: Metres;
  readonly averageGrade?: GradePercent;
  readonly maximumGrade?: GradePercent;

  /**
   * Where the elevation numbers came from, and at what resolution.
   *
   * #64: "Two segments compared with different DEMs are not comparable." Both
   * are stored so a reader can see that before comparing, and
   * `elevationSource: 'none'` is why the three fields above are optional: an
   * unmeasured climb must not read as a flat road.
   */
  readonly elevationSource: ElevationSource;
  readonly elevationResolutionMetres?: number;

  /**
   * ADR 0004's default is `private`, and #64's fourth criterion makes one case
   * unconditional: a segment whose endpoints fall inside a privacy zone cannot
   * be created `public`, because a public segment start is a published address.
   * This package does not enforce that — it has no view of what a "start" means
   * to a rider — and `apps/web/src/segments/create.ts` does, before it calls
   * `putSegment`.
   */
  readonly visibility: SegmentVisibility;

  /**
   * When the segment was created.
   *
   * #64: "Efforts before a segment existed must be excludable from
   * rolling-window rankings. Backfilling them silently changes what a '90-day'
   * board means." Stored so that exclusion is expressible; #68 decides whether
   * to apply it.
   */
  readonly createdAt: UnixSeconds;
}

/** One end of a segment. @see SegmentRecord */
export interface SegmentEndpointRecord {
  readonly position: GeographicPosition;
  /** The direction of travel through this endpoint, true rather than magnetic. */
  readonly bearing: DegreesBearing;
  /** How close a sample must be to count as having reached it. */
  readonly radius: Metres;
}

/** One lap within an activity. */
export interface LapRecord {
  readonly id: LapId;
  readonly activityId: ActivityId;
  /**
   * Denormalised from the owning activity, deliberately.
   *
   * It is the scoping column: without it, `listLaps` would have to read the
   * activity to learn whose laps these are, and a caller that skipped that step
   * would return another athlete's laps from an activity id alone. Denormalising
   * it makes the athlete-scoped index possible and makes the scoped query the
   * easy one to write. `putLap` copies it from the parent rather than trusting
   * the caller, so the two cannot disagree.
   */
  readonly athleteId: AthleteId;
  /** Zero-based position within the activity. A count, not a quantity. */
  readonly ordinal: number;
  readonly startedAt: UnixSeconds;
  readonly elapsedTime: Seconds;
  readonly movingTime: Seconds;
  readonly distance: Metres;
  readonly averagePower?: Watts;
  /**
   * #1312: the rest of what a lap states, each absent where nothing measured
   * it — a ride with no strap has no heart rate, and nought would say the
   * rider's heart stopped. All optional, so a lap written before #1312 (and a
   * lap a later lap button writes with fewer figures) is already valid.
   *
   * Average speed is not here: it is {@link distance} over {@link movingTime},
   * and a stored copy could disagree with the two it is made of.
   */
  /** The highest power reading of the lap. */
  readonly maxPower?: Watts;
  readonly averageHeartRate?: BeatsPerMinute;
  /** The highest heart-rate reading of the lap. */
  readonly maxHeartRate?: BeatsPerMinute;
  readonly averageCadence?: RevolutionsPerMinute;
  /** Metres climbed in the lap. */
  readonly ascent?: Metres;
  /**
   * The rider stopped part-way through this lap — #1312. Present only as
   * `true`: a part lap is shown as one and is never compared with a whole lap,
   * which would read as a slow lap. Absent on every whole lap.
   */
  readonly partial?: true;
}

/**
 * A local-only privacy zone — ADR 0004 decision B, and the "local-only
 * privacy-zone table" item 1 of that ADR's constraints requires of #26.
 *
 * **This record never leaves the device.** It is not exported, not synced, and
 * not federated: a zone definition is a home address stated precisely, so
 * publishing the zones is strictly worse than publishing the tracks they hide.
 * Phase 3 (#7) strips before upload; nothing in Phase 1 uploads anything.
 */
export interface PrivacyZoneRecord {
  readonly id: PrivacyZoneId;
  readonly athleteId: AthleteId;
  readonly centre: GeographicPosition;
  readonly radius: Metres;
  /** The athlete's own label — "home", "work". Never rendered off-device. */
  readonly label: string;
  readonly createdAt: UnixSeconds;
}

/** ADR 0004 decision B: 500 m, proposed to the athlete rather than applied. */
export const DEFAULT_PRIVACY_ZONE_RADIUS_METRES = 500;

/**
 * What `putActivity` accepts: an `ActivityRecord` with `visibility` optional,
 * because ADR 0004's default is applied here rather than demanded of callers —
 * and, since #793, `mayBeRaced` optional for the same reason: its default,
 * off, is applied by the store.
 *
 * Everything else is required. A default for a duration or a distance would be
 * a guess written into the athlete's data.
 */
export type NewActivity = Omit<ActivityRecord, 'visibility' | 'mayBeRaced'> & {
  readonly visibility?: Visibility;
  /** Off unless given — {@link ActivityRecord.mayBeRaced}. */
  readonly mayBeRaced?: boolean;
};

/**
 * What `putLap` accepts. `athleteId` is **absent**, not optional: it is copied
 * from the owning activity inside the same transaction, so a caller cannot file
 * a lap under an athlete who does not own the activity.
 */
export type NewLap = Omit<LapRecord, 'athleteId'>;

/**
 * What `putFinishedRide` accepts (#1326): a ride the rider has just finished,
 * whole — the activity, the samples behind it and its laps, written in **one**
 * transaction so that a ride is in the library whole or not at all.
 *
 * The stream set and every lap must name `activity` — its id, and for the
 * streams its athlete too. The store refuses a ride whose parts disagree
 * rather than filing a part under some other ride.
 */
export interface NewFinishedRide {
  readonly activity: NewActivity;
  readonly streams: NewStreamSet;
  /** In the order they were ridden. Usually none. */
  readonly laps: readonly NewLap[];
  /**
   * The checkpoint this ride was recorded into, when there is one. Its
   * `savedAs` is set to `activity.id` **in the same transaction**, so there is
   * no moment at which the ride is in the library and its checkpoint still
   * reads as a finished ride nobody saved — the moment a crash used to turn
   * into the same ride offered for saving a second time.
   *
   * A checkpoint this athlete does not have is not an error: a ride whose
   * checkpoint never reached the disk is still a ride, and refusing it would
   * lose the only copy left, the one in memory.
   */
  readonly recordingSession?: RecordingSessionId | undefined;
}

/**
 * The projection `listActivitySummaries` returns — #26's revision block and
 * #62 both require a "summaries-only read that never loads stream data for a
 * list row".
 *
 * Today that is guaranteed twice over: this type omits `originalFile`, and no
 * record in this package holds stream bytes in the first place. The type exists
 * anyway, because #27 adds blob references to the activity record and the list
 * path must already have a shape that cannot carry them.
 *
 * ⚠️ **Nor does it carry `mayBeRaced`** (#793): no list row reads the consent,
 * and the one screen that does — the ride's own page — reads the whole ride.
 */
export type ActivitySummary = Omit<ActivityRecord, 'originalFile' | 'mayBeRaced'>;

/**
 * A ride in Recently deleted — #1431.
 *
 * Deleting a ride moves it here rather than destroying it, and it is held for
 * thirty days (`schema.ts` §`RECENTLY_DELETED_SECONDS`) so a ride deleted by
 * mistake can be brought back with its samples, laps and note. While it is
 * here it is in no other read: not the library, not a total, not the export,
 * not a sync, not a race and not a segment board.
 */
export interface RecentlyDeletedRide {
  readonly id: ActivityId;
  readonly athleteId: AthleteId;
  /** When the rider deleted it. */
  readonly deletedAt: UnixSeconds;
  /** When it is removed for good, unless it is brought back first. */
  readonly removedAt: UnixSeconds;
  /** The ride as the library showed it — a summary, never its streams. */
  readonly summary: ActivitySummary;
}

/**
 * What bringing a ride back did — #1431.
 *
 * - `restored`: it is in the library again.
 * - `missing`: there is no such ride in this athlete's Recently deleted — it
 *   was removed for good, its thirty days ran out, or it is not theirs (the
 *   three are deliberately one answer).
 * - `already-there`: the library already holds this ride — the same id, or
 *   the same original file imported again since — so bringing it back would
 *   make a second copy. Nothing changed.
 */
export type RestoreOutcome = 'restored' | 'missing' | 'already-there';

// --- #66: efforts, and the sweep that finds them ----------------------------

/**
 * One timed traversal of one segment, found in one activity.
 *
 * ⚠️ **The id is derived, not minted** — `@onyourleft/domain`'s `effortId`
 * builds it from `segmentId`, `activityId` and `startedAt`, so an effort keeps
 * the same identity when the ride is matched again. Anything holding a
 * reference to one depends on that.
 *
 * ⚠️ **It is NOT what makes re-matching idempotent**, which is the plausible
 * and wrong reading. That comes from `putActivityEfforts` replacing the
 * activity's whole set; a store with random ids passes the three-runs test
 * anyway, which `testing/fakes.ts` found by staying green. `schema.ts` has the
 * long version.
 *
 * ⚠️ **No reference to a stream, and no geometry.** An effort is two indices'
 * worth of information about an activity that is already stored; copying the
 * traversed coordinates here would double the storage and give a shared board
 * a second place to leak a position from.
 */
export interface SegmentEffortRecord {
  readonly id: SegmentEffortId;
  /** The owning athlete. Every read of this record filters on it. */
  readonly athleteId: AthleteId;
  readonly segmentId: SegmentId;
  /** The activity it was found in. Cascades when that activity is deleted. */
  readonly activityId: ActivityId;

  readonly startedAt: UnixSeconds;
  /**
   * The traversal time, from two **recorded** timestamps.
   *
   * Indexed as the last component of `[athleteId+segmentId+elapsed]`, so a
   * personal best is the first row of an index lookup rather than a sort.
   */
  readonly elapsed: Seconds;
  /** How far the ride strayed from the segment. Kept so a match is auditable. */
  readonly deviation: Metres;

  /**
   * ⚠️ **Three states, never a boolean.** `private-match` is an effort the
   * athlete should see and a leaderboard row that would publish their home
   * address; a two-state field forces a choice between losing their history and
   * publishing where they live. `@onyourleft/domain`'s `countsTowardPersonalBest`
   * and `countsOnSharedBoard` are the two readers, and they disagree about
   * exactly this value.
   */
  readonly visibility: EffortVisibility;

  /**
   * What the athlete looked like **when the effort was made**.
   *
   * ⚠️ Copied at creation and never retro-migrated (#66). Nothing may replace a
   * value here with a lookup against `AthleteRecord` — that produces a board
   * which looks right and quietly rewrites history whenever somebody edits
   * their profile, and no test of a single ranking catches it.
   */
  readonly attributes: FrozenEffortAttributes;

  /**
   * `true` when the rider rode at least the drafted share of this effort's
   * distance in a pacer's or their own ghost's draft — #2451, ADR 0066 D-5.2.
   * Kept in the rider's own history and shown with its mark; never offered to
   * an instance's board. Absent for an effort that was not drafted. Optional,
   * so no migration.
   */
  readonly drafted?: boolean;
}

/** The frozen copy. Mirrors `@onyourleft/domain`'s `FrozenAttributes`. */
export interface FrozenEffortAttributes {
  readonly riderMass?: Kilograms;
}

/**
 * How far a backfill sweep has got, so killing it mid-run does not start over.
 *
 * #66's fifth criterion: backfilling a new segment across a thousand stored
 * activities is a background job with progress, not a request, and it must be
 * resumable.
 *
 * ⚠️ **This is an optimisation, not the correctness mechanism.** What makes a
 * resumed run produce the same effort count as a clean one is the derived
 * effort id, not this row. A lost checkpoint costs time and cannot corrupt
 * anything — keep that property if you change this.
 */
export interface MatchCheckpointRecord {
  /** One sweep at a time per athlete, which is why this is the key. */
  readonly athleteId: AthleteId;
  /**
   * The `startedAt` of the last activity swept, exclusive of nothing.
   *
   * Activities are swept in `startedAt` order, so this plus `lastActivityId`
   * says exactly where to resume. Storing the *instant* rather than an offset
   * means an activity imported mid-sweep does not shift the cursor under it.
   *
   * ⚠️ **Both fields, always — and until #293 only this one was read.** The
   * sweep resumed from the instant alone against a strictly-exclusive bound,
   * so two rides sharing a second straddled a page boundary and the second was
   * never swept. `activity-store.ts` §`afterActivityId` is the half that was
   * designed here and had no consumer.
   */
  readonly lastStartedAt: UnixSeconds;
  /** @see MatchCheckpointRecord.lastStartedAt — the tie-break, not decoration. */
  readonly lastActivityId: ActivityId;
  /** How many activities the sweep has covered. For the progress the issue asks for. */
  readonly swept: number;
  readonly updatedAt: UnixSeconds;
}

// --- Routes (#89) ------------------------------------------------------------

/**
 * A saved route: a line somebody intends to ride, and its profile.
 *
 * ## Why the whole profile is stored, and not just the points it was built from
 *
 * The profile is the expensive half — a resample, a median filter and a
 * least-squares slope per grid point — and #90 reads a gradient from it at 1 Hz
 * while #91 draws the same grid. Recomputing that on every open would put the
 * work between "the rider pressed start" and "the trainer felt right".
 *
 * The reason it is *safe* to store, which is the more interesting half: **the
 * profile depends on nothing but the file it came from.** Compare
 * `ActivityRecord.effortWeightedPower`, which deliberately stores *half* a load
 * because the other half depends on the athlete's threshold and would go stale
 * the day they changed it. Nothing about a route depends on an athlete setting,
 * so there is no staleness to design around. The one thing that can change a
 * stored profile's numbers is this program's own smoothing windows, and that is
 * a deliberate act with a migration attached rather than a value drifting.
 *
 * ⚠️ **No OSM identifier belongs on this record**, per
 * [ADR 0012](../../../docs/adr/0012-data-licence.md) D-1 and for the reason
 * `SegmentRecord` states: a way id would convert the route corpus into an ODbL
 * Derivative Database, and it would arrive looking like a rendering
 * optimisation. A route imported from a file carries the file's geometry and
 * nothing about the road network it was planned on.
 */
/**
 * A saved structured workout — #14.
 *
 * ⚠️ **This is the only record in the store whose contents become a command to
 * a trainer.** A ride's samples are a report of something that happened; a
 * route is a line to look at. A workout's blocks are turned into
 * `setTargetPower` writes against a machine applying physical resistance to
 * somebody pedalling, which CLAUDE.md section 6 puts in the safety class. That
 * is why the read path in `persisted.ts` puts a decoded workout back through
 * `validateWorkout` rather than trusting the row: a corrupted or hand-edited
 * IndexedDB entry must produce a `StoreDecodeError`, not a setpoint.
 *
 * ⚠️ **The blocks are stored, not the timeline.** `expandWorkout` is cheap and
 * deterministic, and a stored expansion would be the second copy that goes
 * stale — `records.ts`'s own argument for why a ride stores half a load rather
 * than a whole one. It is also the opposite call from `RouteRecord`, which
 * stores its whole computed profile; the difference is that a profile is
 * derived from source data the store does not keep, and a timeline is derived
 * from the blocks in the row beside it.
 */
export interface WorkoutRecord {
  readonly id: WorkoutId;
  /** The athlete who saved it. Every read of this record filters on it. */
  readonly createdBy: AthleteId;
  /** What the rider calls it. The workout's own `name` is the same string. */
  readonly name: string;
  /** The blocks, exactly as `validateWorkout` accepts them. */
  readonly workout: Workout;
  readonly createdAt: UnixSeconds;
  /**
   * When this workout was last written. The optimistic-concurrency token, and
   * it means here exactly what `RouteRecord.updatedAt` means — including that
   * `packages/store` does not enforce it, because what to tell the rider is a
   * product decision.
   */
  readonly updatedAt: UnixSeconds;
}

/** Where a route's heights came from. @see RouteRecord.elevation */
export interface RouteElevationRecord {
  /** As the operator names it, e.g. `'Copernicus DEM GLO-30'`. */
  readonly dataset: string;
  /** The dataset's own grid spacing — not the interval it was sampled at. */
  readonly resolution: Metres;
  /** The uniform spacing the profile was built from. #72 requires it stated. */
  readonly interval: Metres;
  /**
   * How much of the route the dataset had no height for.
   *
   * Zero means the profile is a measurement all the way along; anything else
   * means the ascent was computed across interpolated ground and is a floor.
   */
  readonly missing: Metres;
}

export interface RouteRecord {
  readonly id: RouteId;
  /** The athlete who saved it. Every read of this record filters on it. */
  readonly createdBy: AthleteId;
  /**
   * What the rider calls it.
   *
   * Required here where the GPX importer's is optional: a file may carry no
   * name, and choosing what to call it is the rider's, not the codec's.
   */
  readonly name: string;
  readonly profile: RouteProfile;
  /**
   * Which elevation dataset the profile's heights came from, when it is known.
   *
   * ⚠️ **Optional, so it is not a migration** — this store's README §"An
   * optional field is not a migration" is the rule, and a route saved before
   * this field existed reads back with it absent. No schema version moved.
   *
   * ⚠️ **And an absent value is NOT substituted with a default.** #72's first
   * criterion is that *"two routes computed from different DEMs must never be
   * compared as if they were comparable, and without the field nobody can
   * tell"* — so "we do not know what this came from" has to stay tellable from
   * "it came from GLO-30". Naming a plausible dataset here would destroy
   * exactly the distinction the field exists to make. `visibility` above is
   * substituted and this is not, and the difference is that a route predating
   * sharing has one honest reading and a route predating this field does not.
   *
   * It is absent for a route imported from a GPX file, whose heights came from
   * whatever wrote the file, and present for one planned in the builder, where
   * this program asked a named dataset. ADR 0010 D-5 also makes it a licence
   * matter: the Copernicus notice travels with adapted data, so the name has to
   * survive as far as the export.
   */
  readonly elevation?: RouteElevationRecord | undefined;
  /**
   * The rider's fastest lap of this loop in a lap race on this device, moving
   * time — #2319, ADR 0060's amendment of 2026-11-26. Written only by
   * `ActivityStore.recordBestLap`, which keeps the faster of the two.
   *
   * **A lap time and nothing else**: no place, no bot, no race (ADR 0060
   * D-12.2 stands). On the route, so it goes where the route goes: in the
   * export's manifest with it, erased with it and with the rider, and never
   * synced, as no route is. A rename keeps it; a new line for the route is a
   * different lap, and `routing/route-edit.ts` §`replaceRouteLine` drops it.
   *
   * ⚠️ **Optional, so it is not a migration** (README §"An optional field is
   * not a migration"): a route saved before #2319, or never raced, reads back
   * with it absent, and absent is "no lap yet", never a lap of nought.
   */
  readonly bestLap?: Seconds | undefined;
  /**
   * ADR 0004 decision A's default applies here too, and it matters more.
   *
   * #73 puts it plainly: *"An activity trace can be truncated at both ends
   * after the fact. A route is a plan, and its endpoints are usually the
   * athlete's front door — that is the entire point of a route. There is no
   * 'hide the first 200 m' that leaves a usable route."* A ride that starts at
   * home can be trimmed and still be a ride; a route that starts at home and is
   * trimmed is no longer the route.
   *
   * So this reuses `visibility.ts` rather than declaring a second enum: same
   * three values, same default, same refusal to coerce an unrecognised one.
   */
  readonly visibility: Visibility;
  readonly createdAt: UnixSeconds;
  /**
   * When this route was last written. The optimistic-concurrency token.
   *
   * #73's second criterion asks that editing a route not silently overwrite one
   * *"that is currently open elsewhere"*. With no server there is no lock to
   * take, so the check is this: an editor reads a route, keeps the `updatedAt`
   * it read, and hands it back on save. A value that no longer matches means
   * somebody else wrote in between — a second tab, or the same rider on the
   * other side of a sync — and the save is refused rather than applied over
   * the top.
   *
   * ⚠️ **`packages/store` deliberately does not enforce it.** The refusal is a
   * product decision — what to tell the rider, whether to offer a merge — and
   * it lives in `apps/web/src/routes/save.ts`. This field is the fact the
   * decision rests on, which is the same division `visibility` has.
   */
  readonly updatedAt: UnixSeconds;
}

/**
 * One still picture this device kept from a ride — #384,
 * [ADR 0029](../../../docs/adr/0029-camera-imagery-as-a-data-class.md) D-1 and
 * D-2.
 *
 * ## The default is that this record does not exist
 *
 * D-2, which the owner ratified on 2026-09-23:
 *
 * > The default is that a frame is destroyed as soon as the analysis that
 * > consumed it has produced its result, and never written to durable storage
 * > at all. A rider may turn on *"keep the frames from this ride"* for **one
 * > ride at a time**; the switch does not persist across rides, and there is no
 * > global "always keep".
 *
 * So an ordinary device has **no rows in this table**, and that is not an empty
 * state to design around — it is the state D-2 chose, and D-11 rests on it:
 * *"the ordinary state of a shared device is one with no frames on it at all."*
 *
 * ## It is its own record and never a column on another
 *
 * D-1, and the third of its three reasons is the operative one: *"a shared rule
 * is a rule that gets widened by accident."* A frame that rode inside a
 * `StreamSet` would inherit five behaviours nobody chose for it — the
 * recorder's writes, the detail view's reads, the chart downsampler, the FIT
 * exporter and the account export — and each is a path ADR 0029 forbids.
 *
 * ## Two sources, and only a snapshot names a ride (#1063)
 *
 * ⚠️ **Until schema version 21 this record had no `activityId`**, and a
 * reviewer who remembers this paragraph saying *"there is deliberately no
 * `activityId`"* is reading the old file. There was nothing to put in one: an
 * `ActivityRecord` exists only once a ride has been saved, and #384's kept
 * frame is captured while the rider is on the bike.
 *
 * [ADR 0044](../../../docs/adr/0044-side-camera-live-view-and-snapshot.md) D-3
 * adds the second source this table holds, a **snapshot**: one still the rider
 * pressed *Save snapshot* for, on the side camera's live view. A snapshot is
 * held in the tab's memory until its ride is saved and written only after that
 * (`apps/web/src/camera/snapshot-keeper.ts`), so it **always** names a ride the
 * store holds, and {@link CameraFrameRecord.source} says which kind a row is:
 *
 * | `source` | `activityId` | `outline` |
 * |---|---|---|
 * | `'kept'` — #384's per-ride keep | `null`: the gap above still stands for it | `null` |
 * | `'snapshot'` — #1063 | the ride it was taken in, required | the outline it was shown with, or `null` |
 *
 * What that buys, for a snapshot only: D-2's *"deleting the activity deletes
 * its frames in the same transaction"* is TRUE (`deleteActivity`'s cascade),
 * and a ride's page can read its snapshots through `listRideSnapshots`, which
 * takes the owner first. A kept frame's deletion with its ride is still
 * vacuous, for the old reason.
 *
 * ⚠️ **The join is the ride and nothing finer** (ADR 0044 D-3): no offset into
 * the ride, no reading, no lap. `capturedAt` is kept because the export's file
 * name uses it, and nothing reads it against the ride's streams.
 *
 * ## What is NOT on this record, and each absence is a decision
 *
 * - **No file name, no path, no object URL.** ADR 0029 D-8 forbids a locator in
 *   any message, and the cheapest way to keep that true for every future caller
 *   is for there to be nothing here to put in one.
 * - **No position, no heart rate, no ride name.** A frame is not activity data
 *   (D-1) and joining it to any would make it so.
 * - **No thumbnail.** D-11: a kept frame must not be reachable from a list, a
 *   row or a default render, and a thumbnail column is what a list renders.
 */
export interface CameraFrameRecord {
  readonly id: CameraFrameId;
  /** The athlete who took it. **Every read of this record filters on it.** */
  readonly athleteId: AthleteId;
  readonly capturedAt: UnixSeconds;
  /**
   * `image/jpeg`, always, because the encoder is fixed.
   *
   * Stored rather than assumed so that a row written by a future adapter with a
   * different encoder is readable rather than mis-decoded — and so that a
   * reader can tell what it has without sniffing bytes.
   */
  readonly mediaType: string;
  readonly width: number;
  readonly height: number;
  /**
   * The picture.
   *
   * ⚠️ **Already stripped of every scrap of metadata when it arrives, and this
   * package is not what strips it.** ADR 0029 D-9 puts that at capture, inside
   * `apps/web/src/camera/frame.ts`, because it is the only placement where the
   * property holds for every consumer — *"including ones written later by
   * somebody who never reads this ADR"*. What this package must not do is
   * re-encode, resize or "tidy" these bytes on the way in or out:
   * `testing/fakes.ts` §`survivingFrameStoreFactory` is the fake for the
   * neighbouring failure, and `assertCameraFrameRoundTrip` compares **byte for
   * byte** for this one.
   *
   * ⚠️ **And `privacy/boundaries.ts` cannot see inside it.** `coordinatesIn`
   * walks a JavaScript structure for finite numeric `latitude`/`longitude`; a
   * GPS IFD is bytes, so a boundary declared over a payload holding one of
   * these is green for a reason unrelated to the picture.
   */
  readonly bytes: Uint8Array;
  /** Which of the two kinds this row is — see the table in the module note. */
  readonly source: CameraFrameSource;
  /**
   * The ride a snapshot was taken in; `null` for a kept frame, which has no
   * ride to name. `putCameraFrame` refuses a snapshot whose ride this athlete
   * does not hold, and a kept frame that names one.
   */
  readonly activityId: ActivityId | null;
  /**
   * The pose outline a snapshot was SHOWN with — ADR 0044 D-3: *"stored as
   * numbers and drawn when shown"*, never burned into {@link bytes}. `null`
   * when the model found nobody in that picture, and always `null` for a kept
   * frame. Landmarks only: **no angle, no length and no difference** is stored
   * with it.
   */
  readonly outline: CameraFrameOutlineRecord | null;
}

/** The two kinds of picture this device keeps. @see CameraFrameRecord */
export type CameraFrameSource = 'kept' | 'snapshot';

/** Every {@link CameraFrameSource}, so a decoder can refuse one it does not know. */
export const CAMERA_FRAME_SOURCES: readonly CameraFrameSource[] = ['kept', 'snapshot'];

/**
 * The outline a snapshot was shown with: the near side's landmarks as shares
 * of the picture, and the picture's shape — the numbers
 * {@link FramingReferenceRecord} keeps, for the same reason (#1063).
 */
export interface CameraFrameOutlineRecord {
  /** The picture's width divided by its height. */
  readonly aspect: number;
  readonly landmarks: readonly FramingLandmarkRecord[];
}

/**
 * One landmark of a {@link FramingReferenceRecord}: a name and where it was in
 * the picture, as a share of the picture's width and height — #528.
 */
export interface FramingLandmarkRecord {
  /**
   * Which point of the body this is, in the pose model's own vocabulary
   * (`'hip'`, `'knee'` …). A string rather than a closed union because this
   * package does not know which model the client runs;
   * `apps/web/src/camera/framing.ts` is what refuses a name it does not know.
   */
  readonly name: string;
  /** 0 is the left edge of the picture and 1 the right. */
  readonly x: number;
  /** 0 is the top edge of the picture and 1 the bottom. */
  readonly y: number;
}

/**
 * Where the rider was in the side camera's picture in their last session —
 * #528,
 * [ADR 0033](../../../docs/adr/0033-side-camera-link.md) D-7.
 *
 * ## It is numbers, and it is not a picture
 *
 * D-7, which replaced #528's own criterion that *"the stored reference is a
 * picture of the rider"*:
 *
 * > The reference is the image-plane positions and scale of the landmarks the
 * > pose model reports, plus the frame's dimensions. It is enough to draw a
 * > ghost outline and to test placement against a tolerance. It is **not** a
 * > photograph.
 *
 * So there is no byte array on this record and there must never be one: a
 * photographic reference kept from session to session would be the *"always
 * keep"* ADR 0029 D-2 refuses in terms. The owner's ruling on #527 is the
 * other half — *"no picture is ever stored on the tablet"*.
 *
 * ## ⚠️ It is still the athlete's, and it is still derived from a picture
 *
 * Numbers read off a photograph of a person are *"everything derived from
 * one"* in ADR 0029 D-4's line, so this record goes with an erase
 * (`deleteAthlete`'s cascade, and `apps/web/src/transfer/erase-device.ts`
 * §`ERASE_REMOVES` names it) and travels in the account export (ADR 0004 E),
 * exactly like a kept frame.
 *
 * ## One per athlete, and the newest wins
 *
 * Keyed on `athleteId` and nothing else. The owner's ruling is a reference
 * *"from the rider's last session"*, not a history of them, so a put replaces
 * the row and there is no list to page. A store that kept the FIRST reference
 * ever written would compare every later session against a placement the rider
 * abandoned months ago; `testing/fakes.ts` §`firstReferenceStoreFactory` is the
 * store built to fail exactly there.
 *
 * ⚠️ **Written since #530**, by the tablet's analysis at the end of each
 * side-camera session that saw enough of the rider
 * (`apps/web/src/camera/side-analysis.ts`). ⚠️ **Since #388 only a session
 * whose framing check PASSED, or a first session with nothing to check
 * against, moves it forward** — the owner's ruling of 2026-09-26. #530 had
 * every session replace it, which let a tripod that crept a little each time
 * reset the baseline it was checked against; a reader who remembers "a session
 * whose check said the camera had moved still becomes the next reference" is
 * reading the old file. `side-analysis.ts` §`REFERENCE_MOVES_ON` is the rule.
 */
export interface FramingReferenceRecord {
  /** Whose reference this is. It is also the primary key. */
  readonly athleteId: AthleteId;
  /**
   * The picture's width divided by its height.
   *
   * ⚠️ Stored because `x` and `y` are shares of the picture: two pictures of
   * different shapes put the same point at different shares, so a reference is
   * only comparable with a picture of the same shape.
   */
  readonly aspect: number;
  readonly landmarks: readonly FramingLandmarkRecord[];
  /**
   * Whether the framing check passed in the session these numbers came from —
   * [#530](https://github.com/openzigs/onyourleft/issues/530), ADR 0033 D-7:
   * *"Whether the check passed is stored with the session's numbers. That
   * record is what the report reads when it decides whether a cross-session
   * sentence is permitted."*
   *
   * On the same row as the placement, and written in the same put, so the
   * verdict and the numbers it is about cannot describe two different
   * sessions. See {@link FramingCheckRecord} for the four values.
   *
   * ⚠️ **Optional, and absent means "not recorded", which a reader must treat
   * as NOT passed.** README §"An optional field is not a migration": a row
   * written before #530 has no verdict, and no schema version is needed to
   * read it. Only `'matches'` permits a cross-session sentence; every other
   * value, and the absence, gives within-session differences only.
   */
  readonly check?: FramingCheckRecord;
}

/**
 * The framing check's outcome in one session — ADR 0033 D-7.
 *
 * - `matches` — the check ran against the reference stored before this
 *   session and passed. The only value that permits a cross-session sentence.
 * - `differs` — it ran and did not pass: the camera moved, or the check could
 *   not establish that it had not.
 * - `no-reference` — there was nothing to check against (a first session, or
 *   a reference this build could not read).
 * - `not-checked` — there was a reference, and the session ended before the
 *   check had enough pictures of the rider, or before the reference was read.
 *
 * ⚠️ **"Passed" is against the reference stored before the session**, and
 * since #530 that is always the previous session's placement (the owner's
 * *"last session"*), so it is a statement about two consecutive sessions and
 * not about the first one ever filmed.
 */
export type FramingCheckRecord = 'matches' | 'differs' | 'no-reference' | 'not-checked';

/** Every {@link FramingCheckRecord}, for a decoder that refuses anything else. */
export const FRAMING_CHECK_RECORDS: readonly FramingCheckRecord[] = [
  'matches',
  'differs',
  'no-reference',
  'not-checked',
];

/**
 * What the side camera's post-ride report said about one ride — #388,
 * [ADR 0030](../../../docs/adr/0030-what-the-app-may-say-about-a-body.md) and
 * [ADR 0033](../../../docs/adr/0033-side-camera-link.md) D-6.
 *
 * ## Sentences, and nothing they were made from
 *
 * The owner's ruling on #388 (2026-09-26): *"when a side-camera session ends,
 * the report's sentences are saved with that ride. No pictures and no pose
 * points, only the rendered observations."* So this record is words: no byte
 * array, no landmark, no angle and no number of any kind. The pose numbers the
 * sentences were read from stay in the tablet's memory and are gone when the
 * app closes, exactly as they were before #388.
 *
 * ## It belongs to a ride, and goes with it
 *
 * Keyed on the activity, with every read scoped to the athlete as well. It is
 * derived from pictures of a person (ADR 0029 D-4's *"everything derived from
 * one"*), so it goes with `deleteActivity` and with `deleteAthlete`, is named
 * in `apps/web/src/transfer/erase-device.ts` §`ERASE_REMOVES`, and travels in
 * the account export (ADR 0004 E).
 *
 * ## One per ride, and the newest wins
 *
 * A second session during the same ride replaces the first report rather than
 * adding one: the report is about the ride, and two reports on one ride page
 * would be a list a rider has to reconcile.
 *
 * ⚠️ **This package does not check the wording.** Every sentence here was
 * written by `apps/web/src/camera/side-report-wording.ts`, which is the one
 * vocabulary file ADR 0030 D-8 asks for; the detail view renders only
 * sentences that file can produce. What this package checks is the shape and
 * the bounds, so a hand-edited row cannot hand the view a page of text.
 *
 * ## Since schema version 13 it may also carry numbers — the pose summary
 *
 * ⚠️ **"No number of any kind" above was true at version 12 and is not since
 * #800**, and a reviewer who remembers it is reading the old record. The
 * owner's ruling 1 on #795 (2026-09-28): keep a pose summary with the ride,
 * **differences only** — erasable, exported and listed in the policy. It is
 * {@link SideCameraReportRecord.pose}, and what it may hold is
 * {@link SideSessionSummaryRecord}. The amendment to ADR 0033 D-6 that ruling
 * makes is #796's.
 */
export interface SideCameraReportRecord {
  /** The ride this report is about. It is also the primary key. */
  readonly activityId: ActivityId;
  /** Whose ride. **Every read of this record filters on it.** */
  readonly athleteId: AthleteId;
  /**
   * The one sentence that says what was compared, or why nothing could be —
   * always present, always rendered.
   */
  readonly summary: string;
  /**
   * The observations, each one sentence, each worded as a possibility. Empty
   * when nothing changed enough to mention, or nothing could be compared —
   * which the summary then says in words.
   */
  readonly observations: readonly string[];
  /**
   * The session's pose summary, differences only — or `null` when none was
   * kept (#800).
   *
   * ⚠️ **Required and nullable, not optional, on purpose.** README
   * §"An optional field is not a migration" is the easy path and it is the
   * wrong one here: an optional field lets a writer that rebuilds the record
   * from the fields it knows (`setAthleteThresholds` erasing `mass`, #238)
   * drop the summary with every check green. A required field makes forgetting
   * it a compile error. `null` is "this report keeps no pose summary", which
   * is what every report written before version 13 becomes on upgrade
   * (`migrations.ts` §`SIDE_REPORT_POSE_SUMMARY`).
   */
  readonly pose: SideSessionSummaryRecord | null;
}

/**
 * The five sagittal kinds a side-camera session compares — #388's owner list
 * (torso, knee at the bottom of the stroke, elbow, head fore and aft, fore and
 * aft on the saddle) — and the only keys a {@link SideSessionSummaryRecord}'s
 * `differences` may have. Nothing across the rider: ADR 0030 D-4.
 */
export const SIDE_SESSION_KINDS = ['torso', 'knee', 'elbow', 'head', 'saddle'] as const;

/** One of {@link SIDE_SESSION_KINDS}. */
export type SideSessionKind = (typeof SIDE_SESSION_KINDS)[number];

/** Which model read the session's poses: the tablet's own, or the rider's computer (#553). */
export type SideSessionSourceRecord = 'tablet' | 'computer';

/** Every {@link SideSessionSourceRecord}, for a decoder that refuses anything else. */
export const SIDE_SESSION_SOURCES: readonly SideSessionSourceRecord[] = ['tablet', 'computer'];

/**
 * What a side-camera session measured, reduced to **differences** — #800, the
 * owner's ruling 1 on #795.
 *
 * ⚠️ **Late minus early, per sagittal kind, and never a per-third absolute
 * value.** A kind that was not compared is **absent**, never `0`: a zero says
 * "compared, and nothing moved", which is a different claim. The unit is
 * whatever the client measured the kind in; this package checks only that a
 * difference is a finite number and that its key is one of
 * {@link SIDE_SESSION_KINDS}.
 *
 * ⚠️ **No time, and no alignment to the ride.** ADR 0033 D-3: pose numbers are
 * never aligned to a moment in the ride, so this is one summary per session
 * and carries no timestamp.
 */
export interface SideSessionSummaryRecord {
  readonly differences: Readonly<Partial<Record<SideSessionKind, number>>>;
  /** Pictures in which a rider was posed. A non-negative whole number. */
  readonly posed: number;
  /** Pictures in which no rider was found. A non-negative whole number. */
  readonly noRider: number;
  /** Pictures the model could not read. A non-negative whole number. */
  readonly unreadable: number;
  readonly source: SideSessionSourceRecord;
}

/**
 * Where a ride's write-up was written: the rider's own computer, a model on
 * the rider's key, or — since #1102 (ADR 0046 D-1) — the rider's instance,
 * with the model on its own machine (`instance-local`) or a hosted service it
 * sends to (`instance-hosted`). The values are the job's `source` (#1095).
 */
export type RideWriteUpSourceRecord = 'computer' | 'hosted' | 'instance-local' | 'instance-hosted';

/** Every {@link RideWriteUpSourceRecord}, for a decoder that refuses anything else. */
export const RIDE_WRITE_UP_SOURCES: readonly RideWriteUpSourceRecord[] = [
  'computer',
  'hosted',
  'instance-local',
  'instance-hosted',
];

/**
 * A model's write-up of one ride, as it passed the runtime screen — #800,
 * epic #795.
 *
 * ## One per ride, and the newest replaces it
 *
 * The owner's ruling 7 on #795: *"a new analysis replaces the saved one"*.
 * Keyed on the activity, so a second put for the same ride replaces the row
 * rather than adding one — the key says it, not a rule a writer has to
 * remember.
 *
 * ## What it deliberately does not carry
 *
 * ⚠️ **No model name, no address, no key and no raw reply.** ADR 0031 D-3/D-4:
 * no vendor is named or defaulted, and a stored address or key is a hole in
 * the account export. `toPersistedRideWriteUp` writes the fields below and
 * nothing else, so a caller that spread a richer object in still puts none of
 * it on disk.
 *
 * ## The text is untrusted, and this package checks its shape
 *
 * ADR 0029 D-8: model output is untrusted input. The wording is screened by
 * the client before it is kept (#798); what this package holds it to is plain
 * text — no control character but a newline, and at most
 * `MAXIMUM_WRITE_UP_CHARACTERS` — so a hand-edited row is refused on the way
 * out exactly as a bad record is on the way in.
 */
export interface RideWriteUpRecord {
  /** The ride this write-up is about. It is also the primary key. */
  readonly activityId: ActivityId;
  /** Whose ride. **Every read of this record filters on it.** */
  readonly athleteId: AthleteId;
  /** The screened write-up, plain text. */
  readonly text: string;
  /** Which of the app's templates produced it, and which version of that template. */
  readonly templateId: string;
  readonly templateVersion: string;
  readonly source: RideWriteUpSourceRecord;
  /** Whether the side camera's pose summary was part of what the model was sent. */
  readonly includedPose: boolean;
  /**
   * The template's sections that are not in the text because their step
   * failed — zero-based, distinct, ascending. Empty when nothing was left out.
   */
  readonly missingSections: readonly number[];
  readonly writtenAt: UnixSeconds;
  /**
   * The instance's id of the job that wrote it (#1741): 32 lowercase hex, and
   * only on a write-up an instance wrote. The ride's page asks that instance
   * what the job sent a hosted service with it. Absent on every write-up saved
   * before #1741 and on one the device wrote itself.
   */
  readonly instanceJobId?: string;
}

/**
 * What one thing of a ride's was, on this device AND on the athlete's
 * instance, the last time the two agreed — #776, and #893's review (B1, B2).
 *
 * `activity` is a ride, keyed by its signed file's content hash (64 lowercase
 * hex); `write-up`, `side-camera-report` and `note` are keyed by the ride's own
 * id; `goal` and `document` (#836) by the rider text's own key
 * (`rider-text.ts`).
 * `race-consent` (#793) is a ride's "may be raced" consent, keyed by the
 * ride's own id, its digests those of `{"mayBeRaced":true}` or `…false}`: a
 * base is what stops a device that still says "yes" putting a consent back
 * after another device revoked it.
 */
export type SyncBaseKind =
  | 'activity'
  | 'write-up'
  | 'side-camera-report'
  | 'race-consent'
  | 'goal'
  | 'note'
  | 'document'
  /** A saved workout (#1100), keyed by its own id. */
  | 'workout'
  /** The rider's typed workout goals (#1237), keyed `goals`: one per athlete. */
  | 'workout-goal'
  /** A ride's re-plan record (#1315), keyed by the ride's own id, like a write-up. */
  | 'replan-record';

/** Every {@link SyncBaseKind}, in the order a sync visits them. */
export const SYNC_BASE_KINDS: readonly SyncBaseKind[] = [
  'activity',
  'write-up',
  'side-camera-report',
  'race-consent',
  'goal',
  'note',
  'document',
  'workout',
  'workout-goal',
  'replan-record',
];

/**
 * The kinds that belong to no ride (#836): the rider's goals and their
 * documents, since #1100 their saved workouts, and since #1237 their typed
 * workout goals. Their sync base row names no ride — `activityId` is `null`.
 */
export const RIDERLESS_SYNC_BASE_KINDS: readonly SyncBaseKind[] = [
  'goal',
  'document',
  'workout',
  'workout-goal',
];

/**
 * The **sync base**: what this device and its instance agreed on at the last
 * sync, one row per ride and per item of a ride — #776, after #893's review.
 *
 * ## Why a sync needs it
 *
 * Two copies that differ say nothing about which of them changed. Without a
 * base a sync cannot tell "the rider replaced this write-up here" from "another
 * device replaced it there", nor "the rider deleted this ride here" from "this
 * device has never had it" — and both mistakes are the instance winning over a
 * device that is canonical (ADR 0036 D-3). With one, each side's change is its
 * copy against the base: a local change is pushed, a remote change on an
 * unchanged local copy is pulled.
 *
 * ## ⚠️ It outlives the ride, on purpose
 *
 * `deleteActivity` does **not** remove a ride's base row. That row is the
 * device's record of the deletion: a ride the base says was synced and the
 * device no longer holds was deleted HERE, so the next sync deletes it on the
 * instance rather than pulling it back. `deleteAthlete` removes every row, as
 * it removes everything else of the athlete's — an erased device is a fresh
 * device, which pulls rather than deletes.
 *
 * ## What it holds, and what it does not
 *
 * Two digests — never a body, a coordinate, a name or a time. The digest the
 * device computes of its own copy and the one the instance's manifest names
 * are kept apart, because a pulled item stored and read back need not
 * serialise to the bytes it was sent in.
 */
export interface SyncBaseRecord {
  /** Whose. **Every read and delete of this record filters on it.** */
  readonly athleteId: AthleteId;
  readonly kind: SyncBaseKind;
  /** A ride's content hash for `activity`; the ride's id for an item. */
  readonly key: string;
  /**
   * The ride this row is about — for an item of a ride (a write-up, a
   * side-camera report, a note), the same as `key`. `null` for a goal or a
   * document (#836), which belong to no ride.
   */
  readonly activityId: ActivityId | null;
  /** SHA-256 of this device's copy at the last sync, lowercase hex. */
  readonly localDigest: string;
  /** The digest the instance's manifest named at the last sync, lowercase hex. */
  readonly remoteDigest: string;
}

/**
 * The three kinds of text a rider writes or adds for the analysis agent's
 * history — #836, ADR 0040 D-1 and D-2. The names are the instance's sync
 * kinds, so a row and the item it syncs as are one word.
 */
export type RiderTextKind = 'goal' | 'note' | 'document';

/** Every {@link RiderTextKind}. */
export const RIDER_TEXT_KINDS: readonly RiderTextKind[] = ['goal', 'note', 'document'];

/**
 * Something the rider wrote or added for the ride analysis to look back on
 * (#836): their **goals** (one per rider), a **note** on one ride (one per
 * ride), or a **document** such as a training plan (as many as
 * `rider-text.ts` §`MAXIMUM_RIDER_DOCUMENTS`).
 *
 * ## The device copy is canonical (ADR 0036 D-3, ADR 0040 D-1)
 *
 * Every one of them is kept HERE first and synced to the rider's instance,
 * which cuts it into passages for its history index. A document is never
 * added on the instance: a text held only there would make the instance the
 * only place a rider's data is.
 *
 * ## What it holds
 *
 * Plain text — a document is plain text or Markdown, never a PDF or a
 * picture (#836, #799) — with no control character but a tab or a newline,
 * within the length `rider-text.ts` gives its kind. **Free text**: it can name
 * anything, which is why every validation message names the field and never
 * the value, and why it is in the account export as the rider's own data
 * (ADR 0040 D-10).
 */
export interface RiderTextRecord {
  /** Whose. **Every read and delete of this record filters on it.** */
  readonly athleteId: AthleteId;
  readonly kind: RiderTextKind;
  /**
   * `goals` for the goals; the ride's activity id for a note (the ride must be
   * the athlete's); the document's own id for a document.
   */
  readonly key: string;
  /** A document's name — its file name, as the rider chose it. Absent on a goal and a note. */
  readonly name?: string;
  readonly text: string;
  /** When it was last saved on this device. */
  readonly savedAt: UnixSeconds;
}

/**
 * One of the athlete's OTHER devices' public keys, admitted on THIS device —
 * #898, the owner's decision 4 of 2026-09-30: a pulled record's key is checked
 * against the athlete's own keys **rather than trusting the instance**.
 *
 * ## Why it is kept here
 *
 * The instance's device list (`GET /v1/auth/devices`) comes from the same
 * server that serves the record, so a compromised instance that forged a
 * record would list the forging key too. A key is therefore trusted for a
 * pulled record only if it was admitted on THIS device — never because the
 * instance named it. This device's own key is trusted without a row: it is
 * `deviceKeys`' own, and a sync reads it from there.
 *
 * ## What it holds
 *
 * A public key — 64 lowercase hex, as a signed record carries it — and when
 * it was admitted. Public keys identify, they do not sign, so nothing here is
 * secret; but a row is still the athlete's, and an erase takes every one.
 */
export interface TrustedDeviceKeyRecord {
  /** Whose. **Every read of this record filters on it.** */
  readonly athleteId: AthleteId;
  /** The raw 32-byte public key, as 64 lowercase hex. */
  readonly publicKey: string;
  /** When it was admitted on this device. */
  readonly admittedAt: UnixSeconds;
}

/**
 * The rider's typed workout goals — #1236, ADR 0048 D-10 (the owner's Q9). One
 * row per athlete, replaced whole on every save.
 *
 * ⚠️ **Not #836's free-text goals** (`RiderTextRecord`, kind `goal`), which
 * the analysis agent reads and which never set a bound. These do: a
 * heart-rate hold or a re-plan during the ride stays inside them. So they are
 * checked by `@onyourleft/domain` §`readWorkoutGoals` on the way in **and** on
 * the way out, and a row that fails reads back as no goals with a fault —
 * never as part of a goal.
 */
export interface WorkoutGoalsRecord {
  /** Whose. **Every read of this record names it** — it is the primary key. */
  readonly athleteId: AthleteId;
  /** What the rider chose. Every field optional; an absent one is no goal. */
  readonly goals: WorkoutGoals;
  /** When they were last saved on this device. */
  readonly savedAt: UnixSeconds;
}

/**
 * What a read of the athlete's workout goals found: nothing saved, the goals,
 * or a row that is not goals and the one reason why. A fault holds **no**
 * goals, so nothing downstream can bound a ride with half of one.
 */
export type WorkoutGoalsRead =
  | { readonly status: 'none' }
  | { readonly status: 'kept'; readonly record: WorkoutGoalsRecord }
  | { readonly status: 'fault'; readonly fault: string };

/** Why a tile of a world corridor holds what it holds — #1545, ADR 0054 D-2, D-6. */
export type WorldCorridorTileState =
  'covered' | 'refused' | 'privacy-zone' | 'outside-archive' | 'over-cap';

/**
 * The map features in one route's corridor, read once from the basemap archive
 * — #1545, ADR 0054 D-3. One row per **(owner, route)**, keyed by both.
 *
 * ⚠️ **ODbL 1.0, not Apache-2.0.** This package's *code* is Apache-2.0; the
 * *data* in this record is a Derivative Database of OpenStreetMap (ADR 0054
 * D-3.2), which is why it is its own store and never fields on
 * {@link RouteRecord} (ADR 0012 D-3.1). What it holds, in ADR 0054 D-3.3's one
 * sentence: building footprint polygons with `kind`, `height` and
 * `min_height`, and each one's POI class, a shop, a café or a fuel station
 * (#2975, proposed); land-use polygons with `kind` and, on a pitch, its `sport`
 * (#2688, proposed); water polygons; water lines
 * with `kind`, a river, a stream, a canal (#2659, proposed), a ditch or a
 * drain (#2974, proposed); footway lines
 * with `kind` and `kind_detail`; street lines with `kind`, `kind_detail`,
 * whether each is a bridge or a tunnel and, where the glyph atlas can paint
 * it, the street's mapped name (#3245, ADR 0100); railway lines
 * with `kind_detail` and whether each is a bridge or a tunnel (#2660,
 * proposed); place points with
 * `kind`, `kind_detail` and `population_rank` (ADR 0055 D-6.1, #1632); and
 * which tiles were read and
 * when — no OSM identifier, no address, and no name but a street's.
 *
 * ⚠️ **It never leaves the device** (ADR 0054 D-3.5): no account export, no
 * sync, no instance call. That is the only thing keeping ODbL §4.4
 * share-alike from engaging, so a change that sends any of it anywhere is a
 * change to that ADR. It is a cache: the route keeps its own geometry, so the
 * row can be dropped and read again with nothing of the rider's lost.
 *
 * ⚠️ **Location data** (ADR 0054 D-6.6): no error, log or message may carry a
 * feature, a coordinate or a tile's x/y.
 */
export interface WorldCorridorRecord {
  /** Whose. **Every read of this record names it** — it leads the key. */
  readonly owner: AthleteId;
  /** The route the corridor is around. Deleting the route deletes this row. */
  readonly routeId: RouteId;
  /** SHA-256 of the route's positions as stored, so an edited route is read again. */
  readonly routeDigest: string;
  /** The archive URL and its header etag (or the header's own digest when there is no etag). */
  readonly archive: { readonly url: string; readonly identity: string };
  /** Bumped when #1539's decode, or the fields it keeps, change. */
  readonly readerVersion: number;
  /** How far either side of the route's line the corridor reaches. */
  readonly halfWidthMetres: number;
  /** ISO-8601, the device's clock, when it was read. */
  readonly readAt: string;
  /** The tiles asked for, and per tile: covered, or why not. */
  readonly tiles: readonly {
    readonly x: number;
    readonly y: number;
    readonly state: WorldCorridorTileState;
  }[];
  /**
   * The decoded features in the corridor frame, packed by #1539. Opaque here;
   * at most {@link WORLD_CORRIDOR_FEATURES_LIMIT_BYTES}, and a larger one is
   * refused at the write rather than truncated.
   */
  readonly features: Blob;
  /** What the data is licensed under. The only value there is. */
  readonly licence: 'ODbL-1.0';
}

/**
 * The largest `features` blob a world corridor may hold: **16 MiB** (#1545),
 * the issue's bound for a 600-tile corridor.
 */
export const WORLD_CORRIDOR_FEATURES_LIMIT_BYTES = 16 * 1024 * 1024;

/**
 * The map features of one block an open-world ride read — #2891, ADR 0090
 * D-6. A block is one z14 tile of the archive's grid, read as its four z15
 * tiles. One row per **(owner, block)**, keyed by both, so a second ride in
 * the same place reads it here and asks the archive nothing for it (D-6.7).
 *
 * ⚠️ **ODbL 1.0, not Apache-2.0**, exactly as {@link WorldCorridorRecord}
 * (ADR 0090 D-6.3): the decoded features and never the raw tile bytes, which
 * carry the addresses and other names the decoder drops. A street's own name
 * is kept, in {@link RiddenBlockRecord.streets} alone (ADR 0098).
 *
 * ⚠️ **It never leaves the device** (D-6.4): no account export, no sync, no
 * instance call. It is a cache: dropping a row costs a re-read and nothing of
 * the rider's (D-6.6).
 *
 * ⚠️ **Location data**: which blocks a rider has ridden says where they ride.
 * Every read takes the owner, and no error, log or message may carry a block,
 * a tile or a coordinate.
 */
export interface RiddenBlockRecord {
  /** Whose. **Every read of this record names it** — it leads the key. */
  readonly owner: AthleteId;
  /** The block, as `y × 2^14 + x` on the z14 grid. */
  readonly block: number;
  /** The archive URL it was read from, and its identity then. */
  readonly archive: { readonly url: string; readonly identity: string };
  /** The reader's `CORRIDOR_READER_VERSION` when it was read: another is read again. */
  readonly readerVersion: number;
  /** ISO-8601, the device's clock, when it was read. */
  readonly readAt: string;
  /**
   * ISO-8601, the device's clock, when a ride last held it. The least
   * recently ridden go first when the owner's blocks pass
   * {@link RIDDEN_BLOCKS_LIMIT} (D-6.5).
   */
  readonly riddenAt: string;
  /** Its four z15 tiles, and per tile: covered, or why not. */
  readonly tiles: readonly {
    readonly x: number;
    readonly y: number;
    readonly state: WorldCorridorTileState;
  }[];
  /**
   * The decoded features, packed by the app, about the block's own corner
   * (its frame is fixed to the grid, so a block serves any ride). Opaque
   * here; with {@link streets}, at most {@link RIDDEN_BLOCK_FEATURES_LIMIT_BYTES}.
   */
  readonly features: Blob;
  /**
   * Each of its tiles' streets with their road fields and their names, packed
   * by the app, for the open-world street graph, which is built a tile at a
   * time, and for the names on the road and in the junction prompt. Opaque
   * here. ⚠️ **The one store that holds a street's name** (ADR 0098, in part
   * superseding ADR 0096 D-1.4): it is never logged, sent or exported, and
   * goes with the athlete.
   */
  readonly streets: Blob;
  /** What the data is licensed under. The only value there is. */
  readonly licence: 'ODbL-1.0';
}

/**
 * The most blocks one owner's cache keeps: **256** (#2891, ADR 0090 D-6.5).
 *
 * ⚠️ **Owed to a tablet measurement.** D-6.5 sets the ceiling from a
 * measurement of a block's decoded size on the tablet, which #2882 and #2910
 * take and which did not exist when this was written. 256 blocks is about
 * 30 km × 30 km of riding at 40° N, and at {@link RIDDEN_BLOCK_FEATURES_LIMIT_BYTES}
 * a block it bounds the store at 1 GiB in the worst case; the measurement
 * replaces the number, never the rule.
 */
export const RIDDEN_BLOCKS_LIMIT = 256;

/**
 * The most one ridden block's `features` and `streets` blobs may hold
 * together: **4 MiB**, a quarter of a 600-tile corridor's
 * {@link WORLD_CORRIDOR_FEATURES_LIMIT_BYTES} for four tiles. ⚠️ Owed to the same measurement as {@link RIDDEN_BLOCKS_LIMIT}.
 */
export const RIDDEN_BLOCK_FEATURES_LIMIT_BYTES = 4 * 1024 * 1024;
