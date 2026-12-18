// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #2388 — a light ride notice: what it says, when it is held back, how long
 * it stays, and where it ranks in the HUD's one region.
 */

import { describe, expect, it } from 'vitest';

import { ALWAYS_SPOKEN, PRIORITY } from './announce';
import {
  RIDE_NOTICE_SECONDS,
  RIDE_NOTICE_TEXT,
  rideNoticeHeld,
  rideNoticeOn,
  streakNotice,
} from './ride-notice';

describe('a riding streak’s notice — #2388', () => {
  it('says the weeks in a row from two on, and nothing under that or with nothing read', () => {
    expect(streakNotice(undefined)).toBeUndefined();
    expect(streakNotice(0)).toBeUndefined();
    expect(streakNotice(1)).toBeUndefined();
    expect(streakNotice(2)?.text).toBe('2 weeks in a row with a ride. Keep it going.');
    expect(streakNotice(Number.NaN)).toBeUndefined();
    expect(streakNotice(3)).toEqual({
      label: RIDE_NOTICE_TEXT.streakLabel,
      text: '3 weeks in a row with a ride. Keep it going.',
    });
  });
});

describe('when a ride notice is held back — #2388', () => {
  it('is held in a race and while Lock is on, and not otherwise', () => {
    expect(rideNoticeHeld({ racing: false, locked: false })).toBe(false);
    expect(rideNoticeHeld({ racing: true, locked: false })).toBe(true);
    expect(rideNoticeHeld({ racing: false, locked: true })).toBe(true);
  });
});

describe('how long a ride notice stays — #2388', () => {
  it('is on from its start for a fixed time of ride, and then gone', () => {
    expect(rideNoticeOn(30, 29.9)).toBe(false);
    expect(rideNoticeOn(30, 30)).toBe(true);
    expect(rideNoticeOn(30, 30 + RIDE_NOTICE_SECONDS - 0.01)).toBe(true);
    expect(rideNoticeOn(30, 30 + RIDE_NOTICE_SECONDS)).toBe(false);
  });
});

describe('a ride notice in the HUD’s one region — #2388', () => {
  it('is the lowest event, below the pacer’s line and above every reading, and never said with announcements off', () => {
    expect(PRIORITY.indexOf('ride-notice')).toBe(PRIORITY.indexOf('pacer-say') + 1);
    expect(PRIORITY.indexOf('ride-notice')).toBeLessThan(PRIORITY.indexOf('power-off-target'));
    expect(ALWAYS_SPOKEN).not.toContain('ride-notice');
  });
});
