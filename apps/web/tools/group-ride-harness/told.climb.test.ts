// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3443, from the whole-feature review of 2026-11-28: on a climb the rider was
 * never told to pull off, because the rotation held its asks with the changes
 * it starts, and a rider who waits to be told pulled for the whole climb
 * (882 s of {@link LONG_CLIMB_COURSE}), the HUD's countdown at 0 all the way.
 *
 * The `presses-when-told` rider rides the long climb with the issue's line of
 * six, five bots: they reach the front in the 300 m before the climb, where
 * no change starts. They are held to #3443's mark (`marks.ts`
 * §`PULLS_WHEN_TOLD`), and the strip's countdown never sits at 0 for longer
 * than the grace. Ridden {@link PART_SECONDS} at a time, as the marks are.
 */

import { ROTATION_RIDER_GRACE_MS, ROTATION_CLIMB_HOLD_METRES } from '@onyourleft/domain';
import { courseOf } from '@onyourleft/domain/group-ride-testing';
import { describe, expect, it } from 'vitest';

import { LONG_CLIMB_COURSE } from './courses';
import { markLine } from './main';
import { PART_SECONDS } from './marked-rides-testing';
import { holds, PULLS_WHEN_TOLD, type MarkResult } from './marks';
import { groupOf, HARNESS_TICK_SECONDS, recordOf, rideOn, startRide } from './ride';
import { scoreRide } from './score';

/** The issue's line of six: five bots and the rider. */
const LINE_OF_SIX_BOTS = 5;

/** Where the climb starts and where it crests, odometer metres. */
const CLIMB_FROM_M = 2_000;
const CREST_M = 8_000;

describe('a rider who presses only when told, on a long climb — #3443', () => {
  const ride = startRide({
    rider: 'presses-when-told',
    course: { name: 'climb', profile: courseOf(LONG_CLIMB_COURSE) },
    bots: LINE_OF_SIX_BOTS,
  });
  /** Where the rider's pull's time was up in each of their turns, odometer metres. */
  const upAtM: number[] = [];
  /** Where each `pull-off` cue was selected, odometer metres. */
  const toldAtM: number[] = [];
  let zeroFromMs: number | null = null;
  let longestZeroMs = 0;
  let lastCue = ride.session.cue;

  /** One tick at a time, so the countdown and the cue are read as the HUD reads them. */
  const rideTo = (untilSeconds: number): void => {
    while (ride.step * HARNESS_TICK_SECONDS < untilSeconds) {
      if (rideOn(ride, (ride.step + 1) * HARNESS_TICK_SECONDS)) return;
      const { session } = ride;
      if (session.cue !== lastCue && session.cue?.kind === 'pull-off') {
        toldAtM.push(ride.rider.distanceM);
      }
      lastCue = session.cue;
      if (groupOf(session).strip.pullLeftSeconds === 0) {
        if (zeroFromMs === null) upAtM.push(ride.rider.distanceM);
        zeroFromMs ??= session.state.atMs;
        longestZeroMs = Math.max(longestZeroMs, session.state.atMs - zeroFromMs);
      } else {
        zeroFromMs = null;
      }
    }
  };

  const cut = ride.mostTicks * HARNESS_TICK_SECONDS;
  const parts = Array.from(
    { length: Math.ceil(cut / PART_SECONDS) },
    (_, index) => (index + 1) * PART_SECONDS,
  );

  it.each(parts)('rides to %i s', (until) => {
    rideTo(until);
    expect(ride.step).toBeGreaterThan(0);
  });

  it('has the pull’s time up in the 300 m before the climb or on it, where no change starts: the case is ridden', () => {
    expect(
      upAtM.some((at) => at >= CLIMB_FROM_M - ROTATION_CLIMB_HOLD_METRES && at < CREST_M),
    ).toBe(true);
  });

  it('is told to pull off on the climb, and holds the mark on the longest turn', () => {
    expect(toldAtM.some((at) => at >= CLIMB_FROM_M && at < CREST_M)).toBe(true);
    const scored = PULLS_WHEN_TOLD.scored(scoreRide(recordOf(ride)));
    const result: MarkResult = {
      mark: PULLS_WHEN_TOLD.mark,
      rider: PULLS_WHEN_TOLD.rider,
      course: 'climb',
      scored,
      least: null,
      most: PULLS_WHEN_TOLD.most ?? null,
      passed: holds(PULLS_WHEN_TOLD, scored),
      awaits: null,
    };
    // The line the command prints, so a red case says the mark and why.
    expect(result.passed ? [] : [markLine(result)]).toEqual([]);
  });

  it('never leaves the countdown at 0 s for longer than the grace', () => {
    expect(longestZeroMs).toBeLessThanOrEqual(ROTATION_RIDER_GRACE_MS);
  });
});
