// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3593: the group holds its target on level road at a steady effort. The
 * rides and the measures are `holds-target.ts`; the numbers are the
 * diagnosis's acceptance numbers (the issue, 2026-12-01), each of which the
 * code before it fails.
 *
 * Each ride is ridden a part at a time, as `marked-rides-testing.ts` rides
 * the pass marks, so no case runs long under the coverage run.
 */

import { describe, expect, it } from 'vitest';

import { PART_SECONDS } from './marked-rides-testing';
import {
  coastingAt,
  cruiseShareAfterRegroup,
  HOLDS_TARGET_MOST_SECONDS,
  measureHolds,
  rideHoldsOn,
  riderAverageMph,
  startHoldsRide,
  steadyAt,
  type Effort,
  type HoldsRide,
} from './holds-target';

const PARTS = Array.from(
  { length: Math.ceil(HOLDS_TARGET_MOST_SECONDS / PART_SECONDS) },
  (_, index) => (index + 1) * PART_SECONDS,
);

/** A ride at `effort`, ridden in parts by `it.each(PARTS)`, then read whole. */
function ridden(effort: Effort): () => HoldsRide {
  let ride: HoldsRide | undefined;
  const riding = (): HoldsRide => (ride ??= startHoldsRide(effort));
  it.each(PARTS)('rides to %i s', (until) => {
    rideHoldsOn(riding(), until);
    expect(riding().step).toBeGreaterThan(0);
  });
  return () => {
    const going = riding();
    rideHoldsOn(going, Number.POSITIVE_INFINITY);
    return going;
  };
}

describe('the flat after one climb, a steady 150 W — #3593', () => {
  const ride = ridden(steadyAt(150));

  it('has the front at or over the target, not under it', () => {
    const measured = measureHolds(ride().rows);
    expect(measured.frontMeanMph).toBeGreaterThanOrEqual(19.9);
    expect(measured.under19Share).toBeLessThanOrEqual(0.05);
  });

  it('does not swing: no more than 2 mph in any 10 s, and no jump in the speed asked', () => {
    const measured = measureHolds(ride().rows);
    expect(measured.mostChangeIn10sMph).toBeLessThanOrEqual(2);
    expect(measured.askedJumps).toBe(0);
  });

  it('asks at least 92 % of the plan’s speed with the rider inside 15 m', () => {
    expect(measureHolds(ride().rows).leastAskedShareInside15m).toBeGreaterThanOrEqual(0.92);
  });

  it('leaves the cruise share whole after the climb’s regroup: a climb says nothing of the flat', () => {
    expect(cruiseShareAfterRegroup(ride().rows)).toBe(1);
  });

  it('makes up some of the climb: the whole ride’s average is 19.3 mph or more, where it was 18.7', () => {
    // Measured 19.4. The diagnosis aimed at 19.5, which the make-up alone does not
    // reach: the rest is the line riding the rider's own speed through their fades on
    // the front, which stands (ADR 0101's Amendments, the #3593 entry, item 5).
    expect(riderAverageMph(ride().rows)).toBeGreaterThanOrEqual(19.3);
  });
});

describe('the flat after one climb, 150 W coasting 4 s a minute — #3593', () => {
  const ride = ridden(coastingAt(150));

  it('keeps the front near the target: a short ease in the draft does not slow the line', () => {
    const measured = measureHolds(ride().rows);
    expect(measured.frontMeanMph).toBeGreaterThanOrEqual(19.3);
    expect(measured.under19Share).toBeLessThanOrEqual(0.25);
    expect(measured.askedJumps).toBe(0);
  });

  it('leaves the cruise share whole after the climb’s regroup', () => {
    expect(cruiseShareAfterRegroup(ride().rows)).toBe(1);
  });
});

describe('the flat after one climb, a steady 180 W — #3593', () => {
  const ride = ridden(steadyAt(180));

  it('is not counted off the front while it rides in the line', () => {
    expect(measureHolds(ride().rows).offFrontShare).toBeLessThanOrEqual(0.05);
  });

  it('has the front at or over the target, and never a share cut', () => {
    const measured = measureHolds(ride().rows);
    expect(measured.frontMeanMph).toBeGreaterThanOrEqual(19.9);
    expect(measured.under19Share).toBe(0);
    expect(measured.leastCruiseShare).toBe(1);
  });
});
