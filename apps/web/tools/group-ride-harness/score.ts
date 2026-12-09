// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3309's harness: **a ride's scores**, from its record (`ride.ts`). Pure:
 * the same record gives the same scores. Every score is a number, `null`
 * where the ride has none to give (an average for a ride cut before the
 * finish), and rounded ({@link SCORE_DECIMALS}) so the file and the table
 * read alike.
 *
 * The issue's five:
 *
 * - **cohesion**: the share of decision windows with every gap of the line
 *   inside {@link COHESION_BAND_METRES};
 * - **rotations**: how many times the front of the line changed, and the
 *   rider's own turns on it;
 * - **cues a minute**, and the corrections among them, said or kept as a
 *   quiet mark;
 * - **beyond the reach**: seconds the rider spent further than the draft's
 *   reach behind the nearest member ahead;
 * - **the average made**: the group's over the course against the one asked.
 *
 * And the four of the owner's note on #3309 (2026-11-28):
 *
 * 1. after a rejoin, how far the rider slips in the next
 *    {@link REJOIN_WATCH_SECONDS}, while the gap's long mean settles;
 * 2. at a crawl (the group under {@link CRAWL_MPS}), how often every gap is
 *    still inside the band;
 * 3. how often `past-front` is said or marked, a minute;
 * 4. the least and the most the group's speed is while it rotates.
 *
 * And the six of the owner's ride of 2026-11-29 (#3502):
 *
 * - **role flips a minute**: a role held for less than {@link FLICKER_SECONDS}
 *   between two spells of the same other role (last wheel, *ahead*, last
 *   wheel), which is what the owner saw dozens of times;
 * - **time `off-the-front`**, and how many spells of it;
 * - **turns out of order**: a bot new to the front who was not on the old
 *   front's wheel at the window before, so a rider passed over for the front
 *   is a turn out of order. Not the line's order as it set off, and never the
 *   rider (#3498, the owner's ruling of 2026-11-29): the rider's seat follows
 *   the road, so a rider who rides up the line has the front when they ride
 *   past it, out of the order the line set off in, and nobody is passed over;
 * - **the place agreeing**: the share of windows where *In line* reads the
 *   place the rider is drawn in;
 * - **the longest change after a press**, until the line is steady again;
 * - **passes through**: a bot from behind the rider to ahead of them while
 *   the rider holds their place (`ride.ts` §`holdsTheirPlace`).
 *
 * And #3499's: **the front's drag**, the most the line's bots ride over the
 * group's speed through one of the rider's turns on the front, on the mean.
 */

import {
  CUE_CORRECTION_KINDS,
  NO_DROP_GAPPED_METRES,
  ROTATION_RIDER_WHEEL_BAND_METRES,
  type CueCorrectionKind,
  type RiderRole,
} from '@onyourleft/domain';
import { DRAFT_REACH_METRES } from '@onyourleft/physics';

import { GROUP_RIDE_RIDER_ID } from '../../src/game/group-ride/ride-group';

import type { RideRecord, RoleChange, WindowSample } from './ride';

/** The band every gap of a cohesive line is inside, metres: the rider's wheel band, **5 m**. */
export const COHESION_BAND_METRES = ROTATION_RIDER_WHEEL_BAND_METRES;

/**
 * How long after a rejoin a slip is watched, seconds: **120 s**. Until #3593
 * the time constant of the gap's long mean in `no-drop.ts`, which that issue
 * removed with the remembered pace it fed; the watch is kept as it was.
 */
export const REJOIN_WATCH_SECONDS = 120;

/** A group under this speed is at a crawl, m/s: the owner's note (2), **2.5 m/s**. */
export const CRAWL_MPS = 2.5;

/**
 * A role held for less than this between two spells of one other role is a
 * flip, seconds: **5**, the owner's "within 1–5 s" (#3498).
 */
export const FLICKER_SECONDS = 5;

/** Decimal places a score keeps. */
export const SCORE_DECIMALS = 3;

/** A ride's scores. */
export interface RideScore {
  /** Ride time to the rider's finish, or to where the ride was cut, minutes. */
  readonly minutes: number;
  /** Whether the rider reached the finish. */
  readonly finished: boolean;
  readonly cohesion: number;
  readonly rotations: number;
  readonly riderPulls: number;
  /** The rider's longest unbroken time on the front, seconds. */
  readonly riderLongestPullSeconds: number;
  readonly presses: number;
  readonly cuesPerMinute: number;
  /** Corrections said or kept as a quiet mark, by kind. */
  readonly corrections: Readonly<Record<CueCorrectionKind, number>>;
  /** Every correction said or marked, all kinds. */
  readonly correctionsAll: number;
  readonly beyondReachSeconds: number;
  readonly longestBeyondReachSeconds: number;
  /** The group's average over the course, km/h: its first member to the finish. */
  readonly groupAverageKmh: number | null;
  readonly riderAverageKmh: number | null;
  /** The group's average against the one asked, percent: under 0 is slower. */
  readonly averageOffPercent: number | null;
  /** How far the rider was behind the nearest member ahead as they finished, metres. */
  readonly finishBehindM: number | null;
  readonly rejoins: number;
  /** The furthest the rider was behind in the {@link REJOIN_WATCH_SECONDS} after any rejoin, metres. */
  readonly afterRejoinMostBehindM: number;
  /** Seconds the rider was further back than gapped in those windows. */
  readonly afterRejoinGappedSeconds: number;
  readonly crawlSeconds: number;
  /** Cohesion at a crawl; `null` with no crawl. */
  readonly crawlCohesion: number | null;
  readonly pastFrontPerMinute: number;
  /** The least and most the group's speed was while it rotated (not forming, waiting or regrouping), km/h. */
  readonly groupSpeedLeastKmh: number;
  readonly groupSpeedMostKmh: number;
  /** Role flips a minute (#3502). @see FLICKER_SECONDS */
  readonly roleFlipsPerMinute: number;
  /** Windows the rider was `off-the-front`, seconds. */
  readonly offFrontSeconds: number;
  /** How many spells of `off-the-front` the rider had. */
  readonly offFrontSpells: number;
  /** Changes of the front to a bot that was not on the old front's wheel at the window before. */
  readonly turnsOutOfOrder: number;
  /** The share of windows where *In line* reads the place the rider is drawn in. */
  readonly placeAgreement: number;
  /** The longest a change took after a press, seconds; 0 with no press. */
  readonly longestChangeSeconds: number;
  /** Bots through the rider while they held their place. */
  readonly passesThrough: number;
  /**
   * The most the line's bots rode over the group's speed through one of the
   * rider's turns on the front, on the mean, km/h; 0 with no turn there
   * (#3499): how far a rider on the front drags the plan. @see frontDragOf
   */
  readonly frontDragKmh: number;
  /**
   * The longest the strip showed the rider's pull while a bot of the line
   * was drawn ahead of them, seconds (#3622). @see WindowSample.pullBehind
   */
  readonly pullBehindMostSeconds: number;
  /**
   * The longest the rider was drawn on a wheel with none of its shelter,
   * seconds (#3622). @see WindowSample.exposedOnWheel
   */
  readonly exposedOnWheelMostSeconds: number;
}

const rounded = (value: number): number => {
  const scale = 10 ** SCORE_DECIMALS;
  const out = Math.round(value * scale) / scale;
  return Object.is(out, -0) ? 0 : out;
};

const roundedOrNull = (value: number | null): number | null =>
  value === null ? null : rounded(value);

const ADRIFT: readonly RiderRole[] = ['gapped', 'off-the-back'];

/** The longest run of consecutive windows that `test` holds for, in windows. */
function longestRun(
  windows: readonly WindowSample[],
  test: (each: WindowSample) => boolean,
): number {
  let longest = 0;
  let run = 0;
  for (const each of windows) {
    run = test(each) ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  return longest;
}

/** The seconds of each rejoin: a window off the wheel and the next one back on it. */
export function rejoinsOf(windows: readonly WindowSample[]): readonly number[] {
  const at: number[] = [];
  for (let index = 1; index < windows.length; index += 1) {
    const before = windows[index - 1] as WindowSample;
    const now = windows[index] as WindowSample;
    if (ADRIFT.includes(before.role) && !ADRIFT.includes(now.role)) at.push(now.seconds);
  }
  return at;
}

/** How many flips `roles` has: a role held under {@link FLICKER_SECONDS} between spells of one other. */
export function flipsOf(roles: readonly RoleChange[]): number {
  let flips = 0;
  for (let index = 1; index + 1 < roles.length; index += 1) {
    const before = roles[index - 1] as RoleChange;
    const held = roles[index] as RoleChange;
    const after = roles[index + 1] as RoleChange;
    if (after.role === before.role && after.seconds - held.seconds < FLICKER_SECONDS) flips += 1;
  }
  return flips;
}

/**
 * The most the line rode over the group's speed through one of the rider's
 * turns on the front, km/h: for each run of windows `on-front`, the line's
 * mean speed less the group's mean speed; 0 with no turn there (#3499).
 */
export function frontDragOf(windows: readonly WindowSample[]): number {
  let most = 0;
  let line = 0;
  let group = 0;
  let count = 0;
  for (const each of [...windows, undefined]) {
    if (each?.role === 'on-front') {
      line += each.lineSpeedMps;
      group += each.groupSpeedMps;
      count += 1;
    } else if (count > 0) {
      most = Math.max(most, ((line - group) / count) * 3.6);
      line = 0;
      group = 0;
      count = 0;
    }
  }
  return most;
}

/** `record` scored. */
export function scoreRide(record: RideRecord): RideScore {
  const { windows } = record;
  const count = Math.max(1, windows.length);
  const endSeconds = record.riderFinishSeconds ?? windows.at(-1)?.seconds ?? 0;
  const minutes = endSeconds / 60;
  const perMinute = (value: number): number => (minutes > 0 ? value / minutes : 0);
  const inBand = (each: WindowSample): boolean => each.widestGapM <= COHESION_BAND_METRES;

  let rotations = 0;
  let riderPulls = 0;
  // A turn out of order is a bot new to the front that was not on the old front's wheel at the
  // window before. The rider's own riding up the line is never one (#3498).
  let turnsOutOfOrder = 0;
  for (let index = 1; index < windows.length; index += 1) {
    const before = windows[index - 1] as WindowSample;
    const now = windows[index] as WindowSample;
    if (now.front !== before.front) {
      rotations += 1;
      if (now.front === GROUP_RIDE_RIDER_ID) riderPulls += 1;
      if (now.front !== before.second && now.front !== GROUP_RIDE_RIDER_ID) turnsOutOfOrder += 1;
    }
  }
  if (windows[0]?.front === GROUP_RIDE_RIDER_ID) riderPulls += 1;

  const corrections = Object.fromEntries(
    CUE_CORRECTION_KINDS.map((kind) => [
      kind,
      record.cues.filter((each) => each.kind === kind).length + record.marks[kind],
    ]),
  ) as Record<CueCorrectionKind, number>;
  const correctionsAll = CUE_CORRECTION_KINDS.reduce((sum, kind) => sum + corrections[kind], 0);

  const beyond = (each: WindowSample): boolean => each.behindM > DRAFT_REACH_METRES;

  const groupAverageMps =
    record.groupFinishSeconds === null ? null : record.courseMetres / record.groupFinishSeconds;
  const riderAverageMps =
    record.riderFinishSeconds === null ? null : record.courseMetres / record.riderFinishSeconds;
  const targetMps = record.targetKmh / 3.6;

  const rejoins = rejoinsOf(windows);
  const watched = windows.filter((each) =>
    rejoins.some((at) => each.seconds > at && each.seconds <= at + REJOIN_WATCH_SECONDS),
  );

  const crawl = windows.filter((each) => each.groupSpeedMps < CRAWL_MPS);
  const rotating = windows.filter(
    (each) => each.phase === 'steady' || each.phase === 'changing' || each.phase === 'latching',
  );
  const speeds = (rotating.length > 0 ? rotating : windows).map((each) => each.groupSpeedMps * 3.6);

  return {
    minutes: rounded(minutes),
    finished: record.riderFinishSeconds !== null,
    cohesion: rounded(windows.filter(inBand).length / count),
    rotations,
    riderPulls,
    riderLongestPullSeconds: longestRun(windows, (each) => each.role === 'on-front'),
    presses: record.presses,
    cuesPerMinute: rounded(perMinute(record.cues.length)),
    corrections,
    correctionsAll,
    beyondReachSeconds: windows.filter(beyond).length,
    longestBeyondReachSeconds: longestRun(windows, beyond),
    groupAverageKmh: roundedOrNull(groupAverageMps === null ? null : groupAverageMps * 3.6),
    riderAverageKmh: roundedOrNull(riderAverageMps === null ? null : riderAverageMps * 3.6),
    averageOffPercent: roundedOrNull(
      groupAverageMps === null ? null : ((groupAverageMps - targetMps) / targetMps) * 100,
    ),
    finishBehindM: roundedOrNull(record.finishBehindM),
    rejoins: rejoins.length,
    afterRejoinMostBehindM: rounded(Math.max(0, ...watched.map((each) => each.behindM))),
    afterRejoinGappedSeconds: watched.filter((each) => each.behindM > NO_DROP_GAPPED_METRES).length,
    crawlSeconds: crawl.length,
    crawlCohesion: crawl.length === 0 ? null : rounded(crawl.filter(inBand).length / crawl.length),
    pastFrontPerMinute: rounded(perMinute(corrections['past-front'])),
    groupSpeedLeastKmh: speeds.length === 0 ? 0 : rounded(Math.min(...speeds)),
    groupSpeedMostKmh: speeds.length === 0 ? 0 : rounded(Math.max(...speeds)),
    roleFlipsPerMinute: rounded(perMinute(flipsOf(record.roles))),
    offFrontSeconds: windows.filter((each) => each.role === 'off-the-front').length,
    offFrontSpells: record.roles.filter((each) => each.role === 'off-the-front').length,
    turnsOutOfOrder,
    placeAgreement: rounded(
      windows.filter((each) => each.shownPlace === each.drawnPlace).length / count,
    ),
    longestChangeSeconds: rounded(Math.max(0, ...record.changeSeconds)),
    passesThrough: record.passesThrough,
    frontDragKmh: rounded(frontDragOf(windows)),
    pullBehindMostSeconds: longestRun(windows, (each) => each.pullBehind),
    exposedOnWheelMostSeconds: longestRun(windows, (each) => each.exposedOnWheel),
  };
}
