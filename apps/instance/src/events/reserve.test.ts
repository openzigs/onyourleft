// SPDX-License-Identifier: AGPL-3.0-or-later

/** What events may keep back (#5131, ADR 0128 D-1.8), by the figures the decision gives. */

import { describe, expect, it } from 'vitest';

import { plannedEnd } from './plan.ts';
import { halfOf, KEPT_BACK_SECONDS, passesHalfOf, type KeptBack } from './reserve.ts';

const HOUR = 3_600;
const at = (startsAt: number, seats: number, endsAt = startsAt + HOUR): KeptBack => ({
  startsAt,
  endsAt,
  seats,
});
/** The hosted instance's two ceilings. */
const HOSTED = { rooms: 30, seated: 150 };

describe('at most half of either ceiling', () => {
  it('lets two of 37 overlap, and not two of 50', () => {
    expect(passesHalfOf(at(0, 37), [at(0, 37)], HOSTED)).toBeUndefined();
    expect(passesHalfOf(at(0, 50), [at(0, 50)], HOSTED)).toBe('seats');
    expect(passesHalfOf(at(0, 50), [], HOSTED)).toBeUndefined();
    expect(passesHalfOf(at(0, 38), [at(0, 37)], HOSTED)).toBeUndefined();
    expect(passesHalfOf(at(0, 38), [at(0, 38)], HOSTED)).toBe('seats');
  });

  it('counts from 30 minutes before a start until the planned end, either way round', () => {
    const first = at(0, 50);
    const touching = at(HOUR + KEPT_BACK_SECONDS, 50);
    const early = at(HOUR + KEPT_BACK_SECONDS - 1, 50);
    expect(passesHalfOf(touching, [first], HOSTED)).toBeUndefined();
    expect(passesHalfOf(first, [touching], HOSTED)).toBeUndefined();
    expect(passesHalfOf(early, [first], HOSTED)).toBe('seats');
    expect(passesHalfOf(first, [early], HOSTED)).toBe('seats');
  });

  it('looks at each moment, and not at everything that touches the event', () => {
    // Two of 37 that never meet, and one that overlaps both.
    const others = [at(0, 37), at(2 * HOUR, 37)];
    expect(passesHalfOf(at(HOUR, 38, 3 * HOUR), others, HOSTED)).toBeUndefined();
    expect(passesHalfOf(at(HOUR, 39, 3 * HOUR), others, HOSTED)).toBe('seats');
  });

  it('counts rooms the same way, and nothing where the operator set no ceiling', () => {
    const others = [at(0, 20), at(0, 20)];
    expect(passesHalfOf(at(0, 20), others, { rooms: 6 })).toBeUndefined();
    expect(passesHalfOf(at(0, 20), others, { rooms: 5 })).toBe('rooms');
    expect(passesHalfOf(at(0, 20), others, {})).toBeUndefined();
    expect(halfOf(151)).toBe(75);
  });

  it('holds an event in laps for its longest time: about four hours for 40 km', () => {
    const end = plannedEnd(0, { laps: 10, minutes: null }, 4_000);
    expect(end).toBe(4 * HOUR);
    const long = at(0, 50, end);
    expect(passesHalfOf(at(4 * HOUR, 50), [long], HOSTED)).toBe('seats');
    expect(passesHalfOf(at(4 * HOUR + KEPT_BACK_SECONDS, 50), [long], HOSTED)).toBeUndefined();
  });
});
