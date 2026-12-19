// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The *Before you start* step's numbers — #3684: every time from the
 * template's own seconds, the number a test is ridden against in the issue's
 * order, and which starting points are the app's own (#3771's review).
 */

import {
  kilograms,
  RAMP_TEST,
  seconds,
  TWENTY_MINUTE_TEST,
  watts,
  type ThresholdTest,
} from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { bannedWordIn } from '../../privacy/no-medical-wording';
import {
  aboutMinutes,
  linkStartingPoint,
  riddenAgainst,
  timeText,
  type RiddenAgainstInput,
} from './before-you-start';
import * as TEXT from './text';

const NO_THRESHOLD: RiddenAgainstInput = {
  riding: 'now-and-then',
  typed: undefined,
  threshold: undefined,
  mass: undefined,
  fromHistory: undefined,
  read: true,
  readFailed: false,
  ridingIsTheRiders: true,
  typedIsTheRiders: false,
};

/** The ramp with its warm-up `minutes` long, and nothing else changed. */
function rampWithWarmUp(minutes: number): ThresholdTest['template'] {
  const [warmUp] = RAMP_TEST.template.warmUp;
  if (warmUp?.kind !== 'ramp') throw new Error('the ramp’s warm-up is not a ramp');
  return {
    ...RAMP_TEST.template,
    warmUp: [{ ...warmUp, seconds: seconds(minutes * 60) }],
  };
}

describe('the step’s Time, from the template’s own seconds — #3684 rule 4', () => {
  it('says the ramp’s warm-up, its steps for most riders, and the whole, about', () => {
    expect(timeText('ramp', RAMP_TEST.template)).toBe(
      'About 30 minutes: an 8-minute warm-up, 12 to 15 minutes of steps for most riders, then ' +
        'a cool-down.',
    );
  });

  it('follows a change to the ramp’s warm-up', () => {
    expect(timeText('ramp', rampWithWarmUp(10))).toBe(
      'About 35 minutes: a 10-minute warm-up, 12 to 15 minutes of steps for most riders, then ' +
        'a cool-down.',
    );
    expect(timeText('ramp', rampWithWarmUp(11))).toContain('an 11-minute warm-up');
  });

  it('says one length, the headings’ and the Time’s alike — owner’s ruling on #3797', () => {
    // The ramp's 42 minutes as written are every step to 24; most riders
    // stop after 12 to 15 of them, and the warm-up and cool-down are counted.
    expect(aboutMinutes('ramp', RAMP_TEST.template)).toBe(30);
    expect(aboutMinutes('ramp', rampWithWarmUp(10))).toBe(35);
    expect(aboutMinutes('twenty-minute', TWENTY_MINUTE_TEST.template)).toBe(65);
    for (const [test, template] of [
      ['ramp', RAMP_TEST.template],
      ['ramp', rampWithWarmUp(10)],
      ['twenty-minute', TWENTY_MINUTE_TEST.template],
    ] as const) {
      expect(timeText(test, template)).toMatch(
        new RegExp(`^About ${String(aboutMinutes(test, template))} minutes: `),
      );
    }
  });

  it('says the 20-minute test’s hard minutes and effort from its blocks', () => {
    // #3686's template: a 36-minute warm-up with three one-minute openers at
    // 105 % and five hard minutes ridden free, the 20 minutes, a 10-minute
    // cool-down: 66 minutes, about 65.
    expect(timeText('twenty-minute', TWENTY_MINUTE_TEST.template)).toBe(
      'About 65 minutes: a warm-up with 8 hard minutes in it, 20 minutes at your own pace, then ' +
        'a cool-down.',
    );
    const fiveHard: ThresholdTest['template'] = {
      ...TWENTY_MINUTE_TEST.template,
      warmUp: [
        ...TWENTY_MINUTE_TEST.template.warmUp,
        { kind: 'steady', seconds: seconds(120), target: 1.1 as never, label: 'Hard' },
      ],
    };
    expect(timeText('twenty-minute', fiveHard)).toContain('a warm-up with 10 hard minutes in it');
  });
});

describe('the number a test is ridden against — #3684 rule 1', () => {
  it('is the rider’s own threshold when set, with no starting point and no `from`', () => {
    const numbers = riddenAgainst({ ...NO_THRESHOLD, threshold: watts(250) });
    expect(numbers.against).toBe(250);
    expect(numbers.showsStartingPoint).toBe(false);
    expect(numbers.rideFrom).toBeUndefined();
  });

  it('is the domain’s starting point with none set: from the mass and the answer', () => {
    const numbers = riddenAgainst({ ...NO_THRESHOLD, mass: kilograms(75) });
    expect(numbers.startingPoint).toEqual({ kind: 'starting-point', watts: 150, from: 'mass' });
    expect(numbers.against).toBe(150);
    expect(numbers.rideFrom).toBe(150);
    expect(numbers.showsStartingPoint).toBe(true);
    expect(numbers.appOwn).toBe(true);
  });

  it('is the rides’ estimate before the mass', () => {
    const numbers = riddenAgainst({
      ...NO_THRESHOLD,
      mass: kilograms(75),
      fromHistory: watts(228),
    });
    expect(numbers.startingPoint).toMatchObject({ watts: 230, from: 'history' });
  });

  it('is what was typed, before even the rider’s own threshold', () => {
    const numbers = riddenAgainst({ ...NO_THRESHOLD, threshold: watts(250), typed: '165' });
    expect(numbers.startingPoint).toMatchObject({ watts: 165, from: 'typed' });
    expect(numbers.against).toBe(165);
    expect(numbers.rideFrom).toBe(165);
    expect(numbers.showsStartingPoint).toBe(true);
  });

  it('refuses a typed number out of bounds with the domain’s reason, and sends none', () => {
    for (const typed of ['600', '40', '-5', '1e3']) {
      const numbers = riddenAgainst({ ...NO_THRESHOLD, typed, typedIsTheRiders: true });
      expect(numbers.refused, typed).toBe(
        'A starting point must be a number of watts from 50 to 500 W.',
      );
      expect(numbers.rideFrom, typed).toBeUndefined();
      expect(numbers.startingPoint, typed).toBeUndefined();
      expect(numbers.showsStartingPoint, typed).toBe(true);
    }
    // 500 is in bounds: never clamped from 600, and never refused itself.
    expect(riddenAgainst({ ...NO_THRESHOLD, typed: '500' }).rideFrom).toBe(500);
  });

  it('knows nothing until the record is read', () => {
    const numbers = riddenAgainst({ ...NO_THRESHOLD, read: false, mass: kilograms(75) });
    expect(numbers.against).toBeUndefined();
    expect(numbers.rideFrom).toBeUndefined();
    expect(numbers.showsStartingPoint).toBe(false);
  });
});

describe('which starting point is the app’s own — #3771’s review, kept on the step', () => {
  it('a worked-out one only when the riding answer was pressed here and the record was read', () => {
    const big = { ...NO_THRESHOLD, riding: 'trains-or-races' as const, mass: kilograms(100) };
    expect(riddenAgainst(big)).toMatchObject({ rideFrom: 300, appOwn: true });
    // From a link's answer: the link's number, never over 200 W.
    expect(riddenAgainst({ ...big, ridingIsTheRiders: false })).toMatchObject({
      rideFrom: 200,
      appOwn: false,
    });
    // From a record that could not be read: the link's number too.
    expect(riddenAgainst({ ...big, readFailed: true })).toMatchObject({
      rideFrom: 200,
      appOwn: false,
    });
  });

  it('a typed one only when typed here, with the record read', () => {
    const typed = { ...NO_THRESHOLD, typed: '300' };
    expect(riddenAgainst({ ...typed, typedIsTheRiders: true }).appOwn).toBe(true);
    expect(riddenAgainst(typed).appOwn).toBe(false);
    expect(riddenAgainst({ ...typed, typedIsTheRiders: true, readFailed: true }).appOwn).toBe(
      false,
    );
  });

  it('a link’s skips each source over 200 W rather than clamping it', () => {
    expect(linkStartingPoint('trains-or-races', kilograms(100), watts(260))).toMatchObject({
      watts: 200,
      from: 'answer',
    });
    expect(linkStartingPoint('trains-or-races', kilograms(60), watts(260))).toMatchObject({
      watts: 180,
      from: 'mass',
    });
  });
});

describe('the step’s wording — #3684', () => {
  const step = [
    TEXT.FEELS.ramp,
    TEXT.FEELS['twenty-minute'],
    TEXT.TRAINER.ramp,
    TEXT.TRAINER['twenty-minute'],
    ...TEXT.READY_LIST,
    TEXT.CALIBRATION,
    TEXT.LOWER_IS_SAFER,
    TEXT.CAUTION,
    TEXT.STOP_LINE,
    TEXT.startingPointText(watts(150), 'mass'),
    TEXT.startingPointText(watts(150), 'typed', 'twenty-minute'),
    TEXT.beforeYouStartHeading('ramp'),
    timeText('ramp', RAMP_TEST.template),
    timeText('twenty-minute', TWENTY_MINUTE_TEST.template),
  ];

  it.each(step)('“%s” makes no claim and carries no banned word', (text) => {
    expect(bannedWordIn(text)).toBeUndefined();
    expect(text).not.toMatch(/\bvalidat/i);
    expect(text).not.toMatch(/\baccura/i);
    expect(text).not.toMatch(/\bsafe\w*\b.*\bheart\b|\bheart\b.*\bsafe/i);
    expect(text).not.toMatch(/\bprevent/i);
    expect(text).not.toMatch(/reduces? the risk/i);
  });

  it('says the caution and the stop line word for word as the owner approved them (#3676, 2026-12-03)', () => {
    expect(TEXT.CAUTION).toBe(
      'A threshold test is as hard as you can ride. If you are not sure that riding that hard is right for you, ask a doctor before you try it.',
    );
    expect(TEXT.STOP_LINE).toBe(
      'Stop at once if you feel pain in your chest, feel faint or dizzy, or feel unwell in any way that is not ordinary hard breathing. Stopping is always fine: no estimate is made and nothing is lost.',
    );
  });

  it('names no trainer maker in the calibration advice', () => {
    expect(TEXT.CALIBRATION).not.toMatch(/Wahoo|Garmin|Tacx|Elite|Saris|Kickr|Wattbike/i);
  });

  it('says where each starting point came from', () => {
    expect(TEXT.startingPointText(watts(150), 'mass')).toBe(
      '150 W, from your answers and your weight. It sizes the warm-up and the steps. It is not ' +
        'saved as your threshold.',
    );
    expect(TEXT.startingPointText(watts(230), 'history')).toContain('230 W, from your rides.');
    expect(TEXT.startingPointText(watts(160), 'answer')).toContain('160 W, from your answers.');
    expect(TEXT.startingPointText(watts(165), 'typed')).toContain('165 W, the number you typed.');
  });
});
