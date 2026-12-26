// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a realistic ride records about its ladder — #2289. Fed the same states
 * `quality.ts` §`nextWorldQuality` produces, so a record that disagrees with
 * the ladder is a red test here, not a confusing line on the owner's screen.
 * `realistic-choice.test.tsx` reads the record back through `GameView` and
 * the device's storage.
 */

import { describe, expect, it } from 'vitest';

import { FIRST_CLIMB_WAIT_MS, LATE_WINDOW_FRAMES } from './late-frames';
import {
  ARRIVING_REALISTIC_QUALITY,
  FRAME_MS_REDUCE_ABOVE,
  INITIAL_QUALITY,
  REALISTIC_LADDER,
  REALISTIC_SETTLING_SAMPLES,
  SUSTAINED_SAMPLES,
  nextWorldQuality,
  realisticWorldArrived,
  type QualitySample,
  type WorldQualityState,
} from './quality';
import type { RealisticWorldReport } from './realistic-report';
import { RealisticWatch } from './realistic-watch';

/** Feeds `samples` through the ladder and the watch, as `GameView`'s loop does. */
function ride(
  watch: RealisticWatch,
  start: WorldQualityState,
  samples: readonly QualitySample[],
  secondsPerSample = 0.05,
): { readonly state: WorldQualityState; readonly reports: RealisticWorldReport[] } {
  let state = start;
  const reports: RealisticWorldReport[] = [];
  samples.forEach((sample, index) => {
    const next = nextWorldQuality(state, sample);
    const report = watch.observe(state, next, sample, (index + 1) * secondsPerSample);
    if (report !== undefined) reports.push(report);
    state = next;
  });
  return { state, reports };
}

const times = (count: number, sample: QualitySample): QualitySample[] =>
  Array.from({ length: count }, () => sample);

const SLOW: QualitySample = { frameMs: FRAME_MS_REDUCE_ABOVE + 15 };
const COMFORTABLE: QualitySample = { frameMs: 16 };
// Comfortable frames and a hot thermal forecast, as the owner's Pixel 8 gave them.
const WARM = { frameMs: 20, thermalHeadroom: 0.97 } as QualitySample;

describe('a realistic ride’s record — #2289', () => {
  it('records nothing while the world is arriving, nor for a stylised ride', () => {
    const arriving = ride(new RealisticWatch(), ARRIVING_REALISTIC_QUALITY, times(200, SLOW));
    expect(arriving.reports).toEqual([]);
    const stylised = ride(
      new RealisticWatch(),
      { realistic: false, quality: INITIAL_QUALITY },
      times(200, SLOW),
    );
    expect(stylised.reports).toEqual([]);
  });

  it('records what the settling window cost once, when it ends', () => {
    const swap = [
      { frameMs: 400 },
      { frameMs: 120 },
      ...times(REALISTIC_SETTLING_SAMPLES - 2, COMFORTABLE),
    ];
    const { reports } = ride(
      new RealisticWatch(),
      realisticWorldArrived(ARRIVING_REALISTIC_QUALITY),
      [...swap, ...times(100, COMFORTABLE)],
    );
    expect(reports).toEqual([
      {
        frameMsLimit: FRAME_MS_REDUCE_ABOVE,
        settling: { frames: REALISTIC_SETTLING_SAMPLES, slow: 2, worstMs: 400 },
        steps: [],
      },
    ]);
  });

  it('records each step down and the leaving, on frame time, with the window’s readings', () => {
    const settled = { ...realisticWorldArrived(ARRIVING_REALISTIC_QUALITY), settling: 0 };
    const fast = { frameMs: 50 };
    // The first run mixes two frame times, for a median that is not either end.
    const first = [...times(10, fast), ...times(SUSTAINED_SAMPLES - 10, { frameMs: 70 })];
    // #3282: then one slow run for each realistic rung below the top, the last leaving.
    const { state, reports } = ride(new RealisticWatch(), settled, [
      ...first,
      ...times(SUSTAINED_SAMPLES * (REALISTIC_LADDER.length - 1), SLOW),
    ]);
    expect(state.realistic).toBe(false);
    expect(reports).toHaveLength(REALISTIC_LADDER.length);
    const steps = reports.at(-1)?.steps ?? [];
    expect(steps.map((step) => [step.rung, step.left])).toEqual(
      REALISTIC_LADDER.map((_, rung) => [rung, rung === REALISTIC_LADDER.length - 1]),
    );
    const down = steps[0];
    const left = steps.at(-1);
    expect(down).toEqual({
      rung: 0,
      rule: 'slow-run',
      left: false,
      rideSeconds: SUSTAINED_SAMPLES * 0.05,
      frames: SUSTAINED_SAMPLES,
      overFrameMs: SUSTAINED_SAMPLES,
      medianMs: 70,
      worstMs: 70,
    });
    // The ladder's pressure starts again on a step, so the window is the last run.
    expect(left).toMatchObject({
      rung: REALISTIC_LADDER.length - 1,
      rule: 'slow-run',
      left: true,
      frames: SUSTAINED_SAMPLES,
      medianMs: SLOW.frameMs,
    });
    expect(reports.at(-1)).not.toHaveProperty('settling');
  });

  it('records nothing for a hot thermal forecast: the ladder does not read it — #2289', () => {
    const settled = { ...ARRIVING_REALISTIC_QUALITY, settling: 0 };
    const { state, reports } = ride(
      new RealisticWatch(),
      settled,
      times(SUSTAINED_SAMPLES * 4, WARM),
    );
    expect(state).toMatchObject({ realistic: true, quality: { level: 0 } });
    expect(reports).toEqual([]);
  });

  it('reads at most one decision window, though pressure built over more samples', () => {
    const settled = { ...ARRIVING_REALISTIC_QUALITY, settling: 0 };
    // A neutral sample decays the pressure by one rather than clearing it, so
    // this run takes more than thirty samples to step.
    const neutral: QualitySample = { frameMs: 35 };
    const run = [...times(20, SLOW), neutral, neutral, ...times(SUSTAINED_SAMPLES - 18, SLOW)];
    const { reports } = ride(new RealisticWatch(), settled, run);
    const step = reports.at(-1)?.steps[0];
    expect(run.length).toBeGreaterThan(SUSTAINED_SAMPLES);
    expect(step?.frames).toBe(SUSTAINED_SAMPLES);
    expect(step?.overFrameMs).toBe(SUSTAINED_SAMPLES - 2);
  });

  it('records no step for a climb back up, and reads only the run that stepped after it', () => {
    const settled = { ...ARRIVING_REALISTIC_QUALITY, settling: 0 };
    const { state, reports } = ride(new RealisticWatch(), settled, [
      ...times(SUSTAINED_SAMPLES, SLOW),
      // #4933: a minute and a window of smooth frames, which is what a climb waits for.
      ...times(LATE_WINDOW_FRAMES + FIRST_CLIMB_WAIT_MS / COMFORTABLE.frameMs, COMFORTABLE),
      ...times(SUSTAINED_SAMPLES, SLOW),
    ]);
    expect(state).toMatchObject({ realistic: true, quality: { level: 1 } });
    expect(reports).toHaveLength(2);
    const [first, second] = reports.at(-1)?.steps ?? [];
    expect(first?.rung).toBe(0);
    // Only slow samples: none of the comfortable ones before the climb.
    expect(second).toMatchObject({ rung: 0, frames: SUSTAINED_SAMPLES, medianMs: SLOW.frameMs });
  });

  it('records a step for stuttering as that rule’s, with the window it read — #4933', () => {
    const settled = { ...ARRIVING_REALISTIC_QUALITY, settling: 0 };
    // One frame in ten late, never two together: the slow run never starts.
    const stutter = Array.from({ length: LATE_WINDOW_FRAMES }, (_, at) =>
      at % 10 === 4 ? { frameMs: at === 4 ? 84 : 50 } : { frameMs: 20 },
    );
    const { state, reports } = ride(new RealisticWatch(), settled, stutter);
    expect(state.quality.level).toBe(1);
    expect(reports).toHaveLength(1);
    expect(reports[0]?.steps).toEqual([
      {
        rung: 0,
        rule: 'late-share',
        left: false,
        rideSeconds: LATE_WINDOW_FRAMES * 0.05,
        frames: LATE_WINDOW_FRAMES,
        overFrameMs: LATE_WINDOW_FRAMES / 10,
        medianMs: 20,
        worstMs: 84,
      },
    ]);
  });
});
