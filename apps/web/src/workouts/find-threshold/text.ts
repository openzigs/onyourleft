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

/** A test's name and length, as its heading says them. */
export const TEST_TITLES: Readonly<Record<ThresholdTestKind, string>> = {
  ramp: 'Ramp test · about 30 minutes',
  'twenty-minute': '20-minute test · about an hour',
};

export function otherTitle(test: ThresholdTestKind): string {
  return `Or: ${TEST_TITLES[test]}`;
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
  'The 20-minute test needs the trainer to hold no target during the effort. This app cannot ' +
  'do that yet, so it is not offered.';

/**
 * The suggestion's one primary. ⚠️ Until #3684 adds the *Before you start*
 * step it goes straight to the Ride screen, so it says that, not "Next".
 */
export const GO_TO_RIDE = 'Go to the Ride screen';
export const CHOOSE_OTHER = 'Choose this test instead';
/** Said once under the primary: the Ride screen is where the trainer is paired and the ride starts. */
export const ON_THE_RIDE_SCREEN =
  'On the Ride screen, pair your trainer if it is not paired, then press Ride.';

export const HISTORY_HEADING = 'From your rides';

export function setFromHistoryText(power: Watts): string {
  return `Set ${String(power)} W as my threshold`;
}

export const KNOW_HEADING = 'I know my number';
export const KNOW_LINK = 'Set it on the Analysis screen';

/**
 * Beside the Workouts screen's built-in list caption, for a rider with no
 * threshold, and the link in it: one short line (owner ruling 2026-12-05 on
 * #3721), so the list's first workout is not pushed down.
 */
export const FIND_IT_BEFORE = 'No threshold?';
export const FIND_IT_LINK = 'Find it';

/**
 * In the same place, for a rider WITH a threshold while the list is filtered
 * to tests: their way back in to choose a test (owner ruling 2026-12-05 on
 * #3721). Draft wording for the owner.
 */
export const RETEST_LINK = 'Retest your threshold';

/** The Ride screen's workout panel, under its no-threshold sentence. */
export const FIND_YOURS_BEFORE = 'Don’t know it?';
