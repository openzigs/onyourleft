// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Every sentence the Find your threshold screen says — #3683, under the epic
 * #3675. ⚠️ DRAFT wording, for the owner's approval on the pull request.
 *
 * One file, so `text.test.ts` can read every string the screen shows and
 * hold it to the rules: no load-metric mark and not the three-letter name
 * (`docs/agents/scope-and-ip.md` §6, ADR 0048 D-12), none of ADR 0048's
 * banned words (`privacy/no-medical-wording.ts`), and no claim of being
 * validated or accurate (ADR 0030 R6).
 */

import type { RidingLately, ThresholdTestKind, Watts } from '@onyourleft/domain';

/** The three questions' answers, as the address spells them. */
export type Paced = 'well' | 'faded' | 'no';
export type TimeToday = 'half-hour' | 'hour';

export const INTRO =
  'Your threshold power is the hardest effort you could hold for most of an hour. Workout ' +
  'targets and power zones are worked out from it.';

export function yoursIsSetText(power: Watts): string {
  return `Yours is set to ${String(power)} W.`;
}

export const QUESTIONS_HEADING = 'Three questions';

export const RIDING_QUESTION = 'How much have you ridden in the last three months?';
export const RIDING_CHOICES: readonly (readonly [RidingLately, string])[] = [
  ['new-or-returning', 'New to it, or back after a long break'],
  ['now-and-then', 'Now and then'],
  ['most-weeks', 'Most weeks'],
  ['trains-or-races', 'I train or race'],
];

export const PACED_QUESTION =
  'Have you ridden hard for 20 minutes without a break, at a pace you chose yourself?';
export const PACED_CHOICES: readonly (readonly [Paced, string])[] = [
  ['well', 'Yes, and I paced it well'],
  ['faded', 'Yes, but I faded or held back'],
  ['no', 'No'],
];

export const TIME_QUESTION = 'How much time do you have today?';
export const TIME_CHOICES: readonly (readonly [TimeToday, string])[] = [
  ['half-hour', 'About half an hour'],
  ['hour', 'An hour or more'],
];

export const SUGGESTION_HEADING = 'Our suggestion';

/**
 * A test's name and length, as its heading says them. `minutes` is
 * `before-you-start.ts` §`aboutMinutes`, from the template's own seconds,
 * the same number the *Before you start* step's Time says (owner's ruling on
 * #3797, 2026-12-06: the two had drifted apart).
 */
export function testTitle(test: ThresholdTestKind, minutes: number): string {
  return `${TEST_NAMES[test]} · about ${String(minutes)} minutes`;
}

export function otherTitle(test: ThresholdTestKind, minutes: number): string {
  return `Or: ${testTitle(test, minutes)}`;
}

export const RAMP_REASONS: readonly string[] = [
  'It needs no pacing: the test sets the effort and you ride until you cannot hold it.',
  'It is short: about half an hour with the cool-down.',
  'Pacing 20 hard minutes takes practice, and a badly paced test gives a poor estimate.',
];

export const TWENTY_MINUTE_REASONS: readonly string[] = [
  'You have paced a hard 20 minutes before, which is what this test needs.',
  'It repeats well from one test to the next when you pace it the same way.',
  'It takes about an hour.',
];

/** The note on the ramp when it is the other test. */
export const RAMP_OTHER_NOTE =
  'Short, and no pacing. It can read high if short efforts are your strength, and low if they ' +
  'are not.';

/** The note on the 20-minute test when it is the other test, and offered. */
export const TWENTY_MINUTE_OTHER_NOTE =
  'Closer to how threshold is ridden, if you can pace it. A fast start spoils it.';

/** The note on the 20-minute test when it cannot be offered. */
export const TWENTY_MINUTE_NOT_OFFERED_NOTE =
  'The 20-minute test needs the trainer to hold no target during the effort, and the trainer ' +
  'paired now cannot be asked to do that, so it is not offered.';

/** The suggestion's one primary: to the *Before you start* step for the suggested test (#3684). */
export const NEXT_BEFORE_YOU_START = 'Next: before you start';
/** The other test's secondary: to the *Before you start* step for it. */
export const CHOOSE_OTHER = 'Choose this test instead';
/** The *Before you start* step's one primary: a link to the Ride screen's address for the test. */
export const GO_TO_RIDE = 'Go to the Ride screen';
/** Said once under that primary: the Ride screen is where the trainer is paired and the ride starts. */
export const ON_THE_RIDE_SCREEN =
  'On the Ride screen, pair your trainer if it is not paired, then press Start.';

export const HISTORY_HEADING = 'From your rides';

export function setFromHistoryText(power: Watts): string {
  return `Set ${String(power)} W as my threshold`;
}

export const KNOW_HEADING = 'I know my number';
export const KNOW_LINK = 'Set it on the Analysis screen';

/**
 * The Workouts screen's threshold card, in the screen's header — #3838, Owner
 * decision D4 of 2026-12-06: "Find your threshold" for a rider with none set,
 * "Test my threshold" for one with a threshold, and the threshold beside it.
 * It replaced #3683's "No threshold? Find it" and #3721's "Retest your
 * threshold", which were beside the built-in list's caption and, for a rider
 * with a threshold, there only under the tests filter. The two link texts are
 * the owner's; the two facts are DRAFT wording for the owner.
 */
export const CARD_FIND_LINK = 'Find your threshold';
export const CARD_TEST_LINK = 'Test my threshold';
export const CARD_NONE_SET = 'No threshold set';

export function cardThresholdText(power: Watts): string {
  return `Threshold ${String(power)} W`;
}

/** The Ride screen's workout panel, under its no-threshold sentence. */
export const FIND_YOURS_BEFORE = 'Don’t know it?';

// ── Before you start — #3684 ────────────────────────────────────────────────
// ⚠️ DRAFT wording, for the owner's approval on the pull request, except the
// caution and the stop line, which are the owner's (#3676, 2026-12-03). The
// step's times are `before-you-start.ts`'s, from the templates' own seconds.

/** A test's name, as the step's heading says it. */
export const TEST_NAMES: Readonly<Record<ThresholdTestKind, string>> = {
  ramp: 'Ramp test',
  'twenty-minute': '20-minute test',
};

export function beforeYouStartHeading(test: ThresholdTestKind): string {
  return `Before you start: ${TEST_NAMES[test]}`;
}

/** The definition list's three terms, in order. */
export const TIME_TERM = 'Time';
export const FEELS_TERM = 'How it feels';
export const TRAINER_TERM = 'The trainer';

/** How each test feels. */
export const FEELS: Readonly<Record<ThresholdTestKind, string>> = {
  ramp:
    'Easy for the first several minutes, hard by the end, and very hard for the last two. ' +
    'That is the test working.',
  'twenty-minute':
    'Hard from the start, and it does not get easier. Pick an effort you could hold for all ' +
    'twenty minutes, not the first five.',
};

/**
 * What the trainer does during each test: about the test, not the device, so
 * the step reads no pairing state. The 20-minute test's is true only once
 * #3686 makes its effort a free ride, which is why the step is drawn for that
 * test only when it is offered (`recommend.ts` §`Context`).
 */
export const TRAINER: Readonly<Record<ThresholdTestKind, string>> = {
  ramp:
    'It sets the resistance for you during the warm-up and the steps. It is released the ' +
    'moment you stop.',
  'twenty-minute':
    'It sets the resistance during the warm-up. During the 20 minutes it holds no target: you ' +
    'change gear to set the effort.',
};

export const READY_HEADING = 'Are you ready?';
/** A list, not checkboxes: nothing is gated on it. */
export const READY_LIST: readonly string[] = [
  'You are rested: no hard ride yesterday.',
  'You have eaten in the last few hours and have a drink within reach.',
  'A fan is on, and the room is cool.',
  'Your bike and trainer are set up the way they usually are.',
];

export const CALIBRATION_HEADING = 'Calibration';
/** Until #3690 changes it. Names no trainer maker and no maker's app. */
export const CALIBRATION =
  "This app does not run your trainer's calibration. If your trainer has one in its maker's " +
  'app, run it after ten minutes of riding, then come back.';

/**
 * The owner's ruling on #3797, 2026-12-06: "Where the test starts", so the
 * watts under it are not read as the rider's threshold before the test.
 */
export const STARTING_POINT_HEADING = 'Where the test starts';

/** Where a starting point came from, in words (`startingPoint`'s `from`). */
export const STARTING_POINT_FROM: Readonly<
  Record<'typed' | 'history' | 'mass' | 'answer', string>
> = {
  typed: 'the number you typed',
  history: 'from your rides',
  mass: 'from your answers and your weight',
  answer: 'from your answers',
};

/** The starting point, where it came from, what it sizes, and that it is not saved. */
export function startingPointText(
  power: Watts,
  from: keyof typeof STARTING_POINT_FROM,
  test: ThresholdTestKind = 'ramp',
): string {
  const sizes = test === 'ramp' ? 'the warm-up and the steps' : 'the warm-up and the openers';
  return (
    `${String(power)} W, ${STARTING_POINT_FROM[from]}. It sizes ${sizes}. It is not saved as ` +
    'your threshold.'
  );
}

/** What the Advanced row holds: lower case, no full stop (`design/AdvancedOptions.tsx`). */
export const CHANGE_STARTING_POINT = 'change the starting point';
export const STARTING_POINT_LABEL = 'Starting point (W)';
export const LOWER_IS_SAFER =
  'Lower is safer: a low starting point only makes the test a little longer.';

export const CAUTION_HEADING = 'Before a hard effort';
/** The caution, word for word as the owner approved it on #3676 (question 1), 2026-12-03. */
export const CAUTION =
  'A threshold test is as hard as you can ride. If you are not sure that riding that hard is ' +
  'right for you, ask a doctor before you try it.';
/**
 * When to stop, word for word as the owner approved it on #3676 (question 2),
 * 2026-12-03: on this step only, never during the ride and on no other screen.
 */
export const STOP_LINE =
  'Stop at once if you feel pain in your chest, feel faint or dizzy, or feel unwell in any way ' +
  'that is not ordinary hard breathing. Stopping is always fine: no estimate is made and ' +
  'nothing is lost.';

export const BACK_TO_QUESTIONS = 'Back to the questions';
