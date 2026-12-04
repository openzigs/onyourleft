// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Guiding a rider through a threshold test's effort — #3685, under the epic
 * #3675. Pure: the time left, a **pace guide** for the self-paced 20-minute
 * effort, and a short fixed list of **time cues**. The Ride screen shows all
 * three (`ride/WorkoutPanel.tsx`); `ride/RideAnnouncer.tsx` offers the spoken
 * cues to the screen's one announcer as `test-cue`.
 *
 * ## The cue list, and the owner's ruling on it
 *
 * The owner's ruling on #3676 question 3 (2026-12-03, "all as recommended",
 * ADR 0048's amendment of that date): a `test-cue` may be spoken during the
 * effort, above threshold power, if it says **facts about the test only**
 * (time gone, time left, that a step is half done), from a fixed list, at
 * most one a minute, ranked below every safety kind, with announcements ON
 * only, and shown on the screen too. It may not name the body or a heart
 * rate, and no heart-rate reading may choose it.
 *
 * So every spoken cue below is cut to its fact, as the ruling's comment on
 * #3685 suggests ("Five minutes done.", "Five minutes left.", "Last minute.").
 * The one cue that is not a time fact, `twenty-fast-start`, is chosen by a
 * power reading. It is **shown and never spoken** (`spoken: false`) until the
 * owner rules on it as spoken wording; its text is listed in the pull request.
 *
 * ## A pace guide is not a target
 *
 * The 20-minute effort is ridden at the rider's own pace: the trainer is sent
 * no target for it (#3686). The guide is a band to pace by, never a target:
 * none of its words says "Target" or "ERG". For the first five minutes it is
 * 100 to 105 % of the number the test is ridden against; after that it is the
 * rider's own average so far, ± 3 %: "hold what you have been holding".
 *
 * ## A gap is not a zero
 *
 * `effortPower` is one reading a second, with `undefined` for a second that
 * had none (a dropped sensor). The average is over the covered seconds only.
 */

import type { ThresholdTestKind } from '@onyourleft/domain';

/** The ramp's steps are a minute long (`library/test.ts` §`RAMP_STEP_SECONDS`). */
const RAMP_STEP_SECONDS = 60;
/** `ramp-half-step` is said from this step on: earlier steps are not yet hard. */
export const HALF_STEP_FROM_STEP = 10;
/** The pace guide is the starting band for this long, then the rider's own average. */
export const STARTING_BAND_SECONDS = 300;
/** No average is given on fewer covered seconds than this. */
export const AVERAGE_MINIMUM_SECONDS = 30;
/** The starting band: 100 % to 105 % of the number the test is ridden against. */
const STARTING_LOW_SHARE = 1;
const STARTING_HIGH_SHARE = 1.05;
/** After five minutes: the rider's own average so far, ± 3 %. */
const AVERAGE_SHARE = 0.03;
/** `twenty-fast-start`: the last 60 s above this share of `against`… */
const FAST_START_SHARE = 1.1;
/** …judged from 1:00 to 3:00 of the effort, once. */
const FAST_START_FROM = 60;
const FAST_START_UNTIL = 180;
/** The span the fast start is judged over, in seconds. */
const FAST_START_SPAN = 60;
/** No cue in the last this-many seconds of the twenty minutes. */
const QUIET_AT_THE_END_SECONDS = 30;
/** A cue stays on the screen this long, or until the next. */
export const CUE_SHOWN_SECONDS = 10;

export interface TestGuidanceInput {
  readonly test: ThresholdTestKind;
  readonly stage: 'warm-up' | 'effort' | 'cool-down';
  /** Seconds into the effort; 0 outside it. */
  readonly effortElapsedSeconds: number;
  /** 1200 for the 20-minute test; the ramp's written length. */
  readonly effortLengthSeconds: number;
  /** Watts the test is ridden against: the rider's own threshold or a starting point. */
  readonly against: number;
  /** One reading a second since the effort began; `undefined` is a gap. */
  readonly effortPower: readonly (number | undefined)[];
  readonly rampStep?: { readonly number: number; readonly secondsIn: number } | undefined;
  /**
   * Seconds since the effort ended, in the cool-down — #3685: `effort-over`
   * is due at its second 0. `undefined` outside the cool-down.
   */
  readonly coolDownElapsedSeconds?: number | undefined;
  /**
   * Whether `against` is good enough to judge a start by. `false` when the
   * test is ridden from a starting point that came from the rider's answers
   * alone: then `twenty-fast-start` is never used. Absent means `true`.
   */
  readonly judgeStart?: boolean | undefined;
}

export interface PaceGuide {
  /** Whole watts. */
  readonly low: number;
  readonly high: number;
  /** Over covered seconds only; `undefined` under 30 s of data. */
  readonly averageSoFar: number | undefined;
  readonly basis: 'starting' | 'your-average';
}

export type TestCueId =
  | 'ramp-start'
  | 'ramp-half-step'
  | 'twenty-start'
  | 'twenty-5'
  | 'twenty-10'
  | 'twenty-15'
  | 'twenty-19'
  | 'twenty-fast-start'
  | 'effort-over';

export interface TestCue {
  readonly id: TestCueId;
  readonly text: string;
  /**
   * Whether it may be offered to the announcer. Every time fact is; the fast
   * start, which a power reading chooses, is shown only (the module note).
   */
  readonly spoken: boolean;
}

export interface TestGuidance {
  /** In the effort; `undefined` for the ramp, which has no set end. */
  readonly timeLeftSeconds: number | undefined;
  /** The 20-minute effort only. */
  readonly pace: PaceGuide | undefined;
  /** The cue due THIS second, if any. */
  readonly cue: TestCue | undefined;
}

/** The fixed list. Every spoken text is a fact about the test (the module note). */
export const TEST_CUES: Readonly<Record<TestCueId, TestCue>> = {
  'ramp-start': { id: 'ramp-start', text: 'The ramp starts now.', spoken: true },
  'ramp-half-step': { id: 'ramp-half-step', text: 'Half a step done.', spoken: true },
  'twenty-start': {
    id: 'twenty-start',
    text: 'Twenty minutes start now, at your pace.',
    spoken: true,
  },
  'twenty-5': { id: 'twenty-5', text: 'Five minutes done.', spoken: true },
  'twenty-10': { id: 'twenty-10', text: 'Halfway.', spoken: true },
  'twenty-15': { id: 'twenty-15', text: 'Five minutes left.', spoken: true },
  'twenty-19': { id: 'twenty-19', text: 'Last minute.', spoken: true },
  'twenty-fast-start': {
    id: 'twenty-fast-start',
    text: 'A fast start. Ease a little to finish.',
    spoken: false,
  },
  'effort-over': { id: 'effort-over', text: 'The test is over.', spoken: true },
};

/** The twenty-minute test's time cues, by the effort second each is due at. */
const TWENTY_AT: readonly (readonly [number, TestCueId])[] = [
  [0, 'twenty-start'],
  [300, 'twenty-5'],
  [600, 'twenty-10'],
  [900, 'twenty-15'],
  [1140, 'twenty-19'],
];

/** The mean of the covered readings, or `undefined` with none. */
function covered(readings: readonly (number | undefined)[]): {
  readonly mean: number | undefined;
  readonly count: number;
} {
  let sum = 0;
  let count = 0;
  for (const reading of readings) {
    if (reading !== undefined && Number.isFinite(reading)) {
      sum += reading;
      count += 1;
    }
  }
  return { mean: count === 0 ? undefined : sum / count, count };
}

/** The rider's average over the effort so far, whole watts; under 30 s of data, none. */
export function averageSoFar(effortPower: readonly (number | undefined)[]): number | undefined {
  const { mean, count } = covered(effortPower);
  return mean === undefined || count < AVERAGE_MINIMUM_SECONDS ? undefined : Math.round(mean);
}

function paceGuide(input: TestGuidanceInput, second: number): PaceGuide {
  const average = averageSoFar(input.effortPower.slice(0, second + 1));
  if (second < STARTING_BAND_SECONDS || average === undefined) {
    return {
      low: Math.round(STARTING_LOW_SHARE * input.against),
      high: Math.round(STARTING_HIGH_SHARE * input.against),
      averageSoFar: average,
      basis: 'starting',
    };
  }
  return {
    low: Math.round(average * (1 - AVERAGE_SHARE)),
    high: Math.round(average * (1 + AVERAGE_SHARE)),
    averageSoFar: average,
    basis: 'your-average',
  };
}

/** Whether the start is fast at effort second `second`: the last 60 s above 110 %. */
function fastAt(input: TestGuidanceInput, second: number): boolean {
  const span = input.effortPower.slice(Math.max(0, second + 1 - FAST_START_SPAN), second + 1);
  const { mean } = covered(span);
  return mean !== undefined && mean > FAST_START_SHARE * input.against;
}

/** The twenty-minute effort's cue due at `second`, if any. */
function twentyCue(input: TestGuidanceInput, second: number): TestCueId | undefined {
  if (second > input.effortLengthSeconds - QUIET_AT_THE_END_SECONDS) {
    return undefined;
  }
  const timed = TWENTY_AT.find(([at]) => at === second);
  if (timed !== undefined) {
    return timed[1];
  }
  // Once: at the first second from 1:00 to 3:00 at which the start is fast.
  if (
    input.judgeStart !== false &&
    second >= FAST_START_FROM &&
    second <= FAST_START_UNTIL &&
    fastAt(input, second)
  ) {
    for (let earlier = FAST_START_FROM; earlier < second; earlier += 1) {
      if (fastAt(input, earlier)) {
        return undefined;
      }
    }
    return 'twenty-fast-start';
  }
  return undefined;
}

/** The ramp effort's cue due at `second`, if any. */
function rampCue(second: number): TestCueId | undefined {
  if (second === 0) {
    return 'ramp-start';
  }
  const step = Math.floor(second / RAMP_STEP_SECONDS) + 1;
  return step >= HALF_STEP_FROM_STEP && second % RAMP_STEP_SECONDS === RAMP_STEP_SECONDS / 2
    ? 'ramp-half-step'
    : undefined;
}

/** What the screen shows and offers for this second of a test. Pure. */
export function testGuidance(input: TestGuidanceInput): TestGuidance {
  if (input.stage === 'cool-down') {
    const cue =
      input.coolDownElapsedSeconds !== undefined && Math.floor(input.coolDownElapsedSeconds) === 0
        ? TEST_CUES['effort-over']
        : undefined;
    return { timeLeftSeconds: undefined, pace: undefined, cue };
  }
  if (input.stage !== 'effort') {
    return { timeLeftSeconds: undefined, pace: undefined, cue: undefined };
  }
  const second = Math.max(0, Math.floor(input.effortElapsedSeconds));
  if (input.test === 'ramp') {
    const id = rampCue(second);
    return {
      timeLeftSeconds: undefined,
      pace: undefined,
      cue: id === undefined ? undefined : TEST_CUES[id],
    };
  }
  const id = twentyCue(input, second);
  return {
    timeLeftSeconds: Math.max(0, input.effortLengthSeconds - input.effortElapsedSeconds),
    pace: paceGuide(input, second),
    cue: id === undefined ? undefined : TEST_CUES[id],
  };
}

/** A cue on the screen, and the second of the test it was due at. */
export interface ShownCue {
  readonly cue: TestCue;
  /**
   * Which second it was due at, as a key that tells two cues of one id apart
   * (the ramp's half-step, once a minute): `effort:570`, `cool-down:0`.
   */
  readonly key: string;
  /**
   * Whole seconds between the cue's due second and the one now (0 to
   * {@link CUE_SHOWN_SECONDS} minus 1): lets a caller place the cue on its own
   * clock at the second it was due, not at the render that first saw it.
   */
  readonly secondsAgo: number;
}

/**
 * The cue on the screen now: the latest one due in the last
 * {@link CUE_SHOWN_SECONDS}, so it stays for 10 s or until the next. Read
 * back from {@link testGuidance} second by second, so a tick that skipped a
 * whole second does not lose a cue, and a screen opened again mid-test shows
 * what it would have shown.
 */
export function shownCue(input: TestGuidanceInput): ShownCue | undefined {
  const inCoolDown = input.stage === 'cool-down';
  const now = Math.floor(
    inCoolDown ? (input.coolDownElapsedSeconds ?? Number.NaN) : input.effortElapsedSeconds,
  );
  if (!Number.isFinite(now) || input.stage === 'warm-up') {
    return undefined;
  }
  for (let second = now; second > now - CUE_SHOWN_SECONDS && second >= 0; second -= 1) {
    const { cue } = testGuidance(
      inCoolDown
        ? { ...input, coolDownElapsedSeconds: second }
        : {
            ...input,
            effortElapsedSeconds: second,
            effortPower: input.effortPower.slice(0, second + 1),
          },
    );
    if (cue !== undefined) {
      return { cue, key: `${input.stage}:${String(second)}`, secondsAgo: now - second };
    }
  }
  return undefined;
}

/** The ramp's step being ridden, from the effort's clock: step 1 is its first minute. */
export function rampStepAt(effortElapsedSeconds: number): {
  readonly number: number;
  readonly secondsIn: number;
} {
  const second = Math.max(0, Math.floor(effortElapsedSeconds));
  return {
    number: Math.floor(second / RAMP_STEP_SECONDS) + 1,
    secondsIn: second % RAMP_STEP_SECONDS,
  };
}

/** The pace guide in words — #3685 (DRAFT). Never "Target", never "ERG". */
export function paceGuideWords(
  pace: PaceGuide,
  smoothed: number | undefined,
): { readonly line: string; readonly under: string } {
  const parts = [
    `Pace guide ${String(pace.low)}–${String(pace.high)} W`,
    pace.averageSoFar === undefined
      ? undefined
      : `your average so far ${String(pace.averageSoFar)} W`,
    smoothed === undefined ? undefined : `3 s power ${String(smoothed)} W`,
  ].filter((part): part is string => part !== undefined);
  return {
    line: parts.join(' · '),
    under:
      pace.basis === 'starting'
        ? 'A guide from your starting point, not a target. Go by feel if it is wrong for you.'
        : 'Your average so far. Hold it, or lift it if you can.',
  };
}
