// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #91's fourth acceptance criterion: *"a test asserts the reduction path is
 * exercised"*.
 *
 * The reduction path is code that only runs on a hot phone. Nothing in this
 * repository's environment can produce one — jsdom has no thermal API and the CI
 * runner has no thermal state worth reading — so the only way that criterion is
 * dischargeable at all is for the policy to be a pure function that can be
 * handed a hot measurement. That is what this file does.
 *
 * ⚠️ What it does **not** discharge is #91's third criterion, the 60-minute
 * measured run on the device floor. No test can: that needs the hardware. It is
 * recorded as outstanding in `apps/web/src/game/README.md` and in the pull
 * request rather than quietly counted as covered here.
 */

import { describe, expect, it } from 'vitest';

import {
  ALL_SCENERY,
  ARRIVING_REALISTIC_QUALITY,
  DISPLAY_RATE,
  FRAME_MS_REDUCE_ABOVE,
  HIGH_DEVICE_PIXEL_RATIO,
  HIGH_DPR_WEBKIT_RENDER_SCALE,
  INITIAL_QUALITY,
  INITIAL_REALISTIC_QUALITY,
  QUALITY_LADDER,
  REALISTIC_FLOOR,
  REALISTIC_LADDER,
  REALISTIC_SETTLING_SAMPLES,
  RENDER_SCALE_STORAGE_KEY,
  RIDER_SHADOW_MAP_RUNG,
  RIDER_SHADOW_MAP_STORAGE_KEY,
  SHADOW_MAP_OFF,
  SUSTAINED_SAMPLES,
  TARGET_FRAMES_PER_SECOND,
  capRenderScale,
  frameTimeHot,
  keepsShadowMap,
  nextQuality,
  nextWorldQuality,
  qualitySettings,
  readRenderScaleCap,
  readShadowMapChoice,
  realisticWorldArrived,
  rungFor,
  startingRenderScaleCap,
  worldRung,
  type QualityLevel,
  type QualitySample,
  type QualitySettings,
  type QualityState,
  type StepRule,
  type WorldQualityState,
} from './quality';
import { FIRST_CLIMB_WAIT_MS, LATE_WINDOW_FRAMES } from './late-frames';
import { TERRAIN_BANDS, TERRAIN_COLUMN_OFFSETS } from './landform';
import { MAXIMUM_SCENERY_VARIANTS } from './scenery-models';
import { REALISTIC_STRUCTURE_ITEMS } from './realistic-budget';
import { STRUCTURE_MAX_ITEMS } from './settlements';
import { SCATTER_MAX_ITEMS } from './scatter';

/** Feeds the same measurement `count` times, as a sustained condition would. */
function sustain(state: QualityState, sample: QualitySample, count: number): QualityState {
  let current = state;
  for (let index = 0; index < count; index += 1) {
    current = nextQuality(current, sample);
  }
  return current;
}

const HOT: QualitySample = { frameMs: FRAME_MS_REDUCE_ABOVE + 5 };
/** The realistic floor's level: how many sustained runs from the top reach it — #3282. */
const LAST_REALISTIC = REALISTIC_LADDER.length - 1;
/** How many sustained runs of hot frames take a ride from the realistic top out of realism. */
const LEAVES_REALISM = REALISTIC_LADDER.length;
const COOL: QualitySample = { frameMs: 20 };
/** How many of those a realistic ride climbs one rung on: the wait, and the window it starts from — #4933. */
const CLIMBS_A_RUNG = FIRST_CLIMB_WAIT_MS / COOL.frameMs + LATE_WINDOW_FRAMES;
// Between the restore and reduce thresholds: argues for nothing.
const STEADY: QualitySample = { frameMs: 33 };

/**
 * A sample as the ladder used to be fed it, with Android's thermal forecast —
 * #2289's owner ruling: the ladder decides on frame time alone, so the forecast
 * must change nothing. Cast because `QualitySample` no longer has the field.
 */
const withForecast = (frameMs: number, thermalHeadroom: number): QualitySample =>
  ({ frameMs, thermalHeadroom }) as QualitySample;

describe('the reduction path', () => {
  it('drops a level once frame time has been over the limit for long enough', () => {
    const reduced = sustain(INITIAL_QUALITY, HOT, SUSTAINED_SAMPLES);

    expect(reduced.level).toBe(1);
    expect(qualitySettings(reduced.level).renderScale).toBeLessThan(1);
  });

  it('reduces resolution before it reduces frame rate', () => {
    // #91 quotes Google naming both parameters; the order is this repository's
    // choice and is stated in `quality.ts`. Since #482 the first step down
    // keeps the display's rate outright, and the second caps at #91's 30.
    const first = qualitySettings(1);
    const second = qualitySettings(2);
    const third = qualitySettings(3);

    expect(first.renderScale).toBeLessThan(1);
    expect(first.frameCap).toBe(DISPLAY_RATE);
    expect(second.frameCap).toBe(TARGET_FRAMES_PER_SECOND);
    expect(third.frameCap).toBeLessThan(TARGET_FRAMES_PER_SECOND);
  });

  it('walks all the way down under sustained slow frames, and stops at the bottom', () => {
    let state = INITIAL_QUALITY;
    for (let rung = 0; rung < QUALITY_LADDER.length + 3; rung += 1) {
      state = sustain(state, HOT, SUSTAINED_SAMPLES);
    }

    expect(state.level).toBe(QUALITY_LADDER.length - 1);
    expect(qualitySettings(state.level).label).toBe('minimum');
  });

  it('needs each rung to be earned separately rather than falling through', () => {
    // One sustained run must move one level, not several.
    const once = sustain(INITIAL_QUALITY, HOT, SUSTAINED_SAMPLES);

    expect(once.level).toBe(1);
  });

  it('reduces on frame time alone', () => {
    const slow: QualitySample = { frameMs: FRAME_MS_REDUCE_ABOVE + 10 };
    const reduced = sustain(INITIAL_QUALITY, slow, SUSTAINED_SAMPLES);

    expect(reduced.level).toBe(1);
  });

  it('ignores a hot thermal forecast: comfortable frames keep the rung — #2289', () => {
    // The owner's 2026-11-06 ruling. The Pixel 8's forecast passed 0.85 while its
    // frames ran at 59-60 fps, and the forecast took the ride off its world.
    for (const forecast of [0.86, 0.95, 1, Number.NaN]) {
      const unchanged = sustain(INITIAL_QUALITY, withForecast(20, forecast), SUSTAINED_SAMPLES * 3);

      expect(unchanged.level).toBe(0);
    }
  });
});

describe('the policy does not react to noise', () => {
  it('ignores a single hot frame', () => {
    const state = nextQuality(INITIAL_QUALITY, HOT);

    expect(state.level).toBe(0);
  });

  it('ignores a burst shorter than the sustained window', () => {
    const state = sustain(INITIAL_QUALITY, HOT, SUSTAINED_SAMPLES - 1);

    expect(state.level).toBe(0);
  });

  it('lets pressure decay when the measurement stops arguing either way', () => {
    // Nearly enough to reduce, then a long steady stretch. The renderer must not
    // be one hot frame from a reduction an hour later.
    let state = sustain(INITIAL_QUALITY, HOT, SUSTAINED_SAMPLES - 1);
    state = sustain(state, STEADY, SUSTAINED_SAMPLES);

    expect(state.pressure).toBe(0);

    state = nextQuality(state, HOT);
    expect(state.level).toBe(0);
  });
});

describe('a ride at 25 frames a second — #4709', () => {
  /** A 60 Hz display's frames: shown after one, two or three refreshes. */
  const REFRESH_MS = 1000 / 60;
  const ON_TIME: QualitySample = { frameMs: REFRESH_MS };
  const AT_THIRTY: QualitySample = { frameMs: 2 * REFRESH_MS };
  const AT_TWENTY: QualitySample = { frameMs: 3 * REFRESH_MS };

  /**
   * A minute of frames on the realistic ladder, after its settling window:
   * `late` of every `of` shown after three refreshes, and the rest `between`.
   */
  function minuteOf(late: number, of: number, between = AT_THIRTY): WorldQualityState {
    let state = realisticWorldArrived(INITIAL_REALISTIC_QUALITY);
    for (let frame = 0; frame < REALISTIC_SETTLING_SAMPLES; frame += 1) {
      state = nextWorldQuality(state, AT_THIRTY);
    }
    for (let frame = 0; frame < 25 * 60; frame += 1) {
      state = nextWorldQuality(state, frame % of < late ? AT_TWENTY : between);
    }
    return state;
  }

  /** The rules that stepped the same minute down, in order. */
  function rulesIn(late: number, of: number, between = AT_THIRTY): readonly StepRule[] {
    let state: WorldQualityState = INITIAL_REALISTIC_QUALITY;
    const rules: StepRule[] = [];
    for (let frame = 0; frame < 25 * 60; frame += 1) {
      state = nextWorldQuality(state, frame % of < late ? AT_TWENTY : between);
      if (state.steppedBy !== undefined) rules.push(state.steppedBy);
    }
    return rules;
  }

  it('never steps on the slow run at 25 a second, half its frames late, and since #4933 does on their share', () => {
    // 33.3 ms and 50 ms frames in turn: 41.7 ms a frame, 24 a second. #4709's
    // minute: the slow run never holds more than one frame's pressure.
    const stylised = Array.from({ length: 25 * 60 }).reduce<QualityState>(
      (state, _, frame) => nextQuality(state, frame % 2 < 1 ? AT_TWENTY : AT_THIRTY),
      INITIAL_QUALITY,
    );
    expect(stylised.level).toBe(0);
    expect(stylised.pressure).toBeLessThanOrEqual(1);

    expect(new Set(rulesIn(1, 2))).toEqual(new Set(['late-share']));
    expect(minuteOf(1, 2).realistic).toBe(true);
    expect(minuteOf(1, 2).quality.level).toBeGreaterThan(0);
  });

  it('is the same with two frames in five late, the most the tablet read', () => {
    // 43 % of the frames over 33.4 ms in the slow minute: fewer hot than not.
    expect(new Set(rulesIn(2, 5))).toEqual(new Set(['late-share']));
  });

  it('steps down once more of its frames are late than not, and at a steady 20 a second', () => {
    // Two late in three: one more of pressure every three frames.
    expect(minuteOf(2, 3).quality.level).toBeGreaterThan(0);
    expect(minuteOf(1, 1).quality.level).toBeGreaterThan(0);
  });

  it('never steps on the slow run where one frame in thirty is shown on time, however many are late', () => {
    expect(new Set(rulesIn(SUSTAINED_SAMPLES - 1, SUSTAINED_SAMPLES, ON_TIME))).toEqual(
      new Set(['late-share']),
    );
  });

  it('starts its count again at one frame shown on time', () => {
    let state: QualityState = sustain(INITIAL_QUALITY, AT_TWENTY, SUSTAINED_SAMPLES - 1);
    expect(state.pressure).toBe(SUSTAINED_SAMPLES - 1);
    state = nextQuality(state, ON_TIME);
    expect(state.pressure).toBe(-1);
    expect(state.level).toBe(0);
  });

  it('does not read a rung capped at 30 as hot', () => {
    // Why the threshold cannot simply come down to the floor's 33.4 ms.
    expect(frameTimeHot(AT_THIRTY)).toBe(false);
    expect(frameTimeHot(AT_TWENTY)).toBe(true);
  });
});

describe('recovery, and the hysteresis that stops it oscillating', () => {
  it('restores a level once the phone is properly cool again', () => {
    const reduced = sustain(INITIAL_QUALITY, HOT, SUSTAINED_SAMPLES);
    const restored = sustain(reduced, COOL, SUSTAINED_SAMPLES);

    expect(reduced.level).toBe(1);
    expect(restored.level).toBe(0);
  });

  it('does not restore merely because frames stopped getting worse', () => {
    // The workload must drop BELOW the sustainable level to recover, not back to
    // it. A frame time between the two thresholds is exactly that case, and
    // restoring here is what would oscillate.
    const reduced = sustain(INITIAL_QUALITY, HOT, SUSTAINED_SAMPLES);
    const held = sustain(reduced, STEADY, SUSTAINED_SAMPLES * 2);

    expect(held.level).toBe(1);
  });

  it('restores on comfortable frames whatever the thermal forecast says — #2289', () => {
    // Before the owner's ruling a high forecast kept the ladder going down on
    // comfortable frames. Frame time alone decides now, both ways.
    const reduced = sustain(INITIAL_QUALITY, HOT, SUSTAINED_SAMPLES);
    const restored = sustain(reduced, withForecast(20, 0.9), SUSTAINED_SAMPLES);

    expect(reduced.level).toBe(1);
    expect(restored.level).toBe(0);
  });

  it('never climbs above the top rung, which draws at the display’s rate — #476', () => {
    // The owner's ruling (2026-09-22): the top rung is uncapped at the
    // display's own rate, and a cold phone finds nothing above it.
    const state = sustain(INITIAL_QUALITY, COOL, SUSTAINED_SAMPLES * 5);

    expect(state.level).toBe(0);
    expect(qualitySettings(state.level).frameCap).toBe(DISPLAY_RATE);
  });

  it('caps only the three rungs below the display-rate pair, at 30, 24 and 20 — #476, #482', () => {
    expect(QUALITY_LADDER.map((rung) => rung.frameCap)).toEqual([
      DISPLAY_RATE,
      DISPLAY_RATE,
      30,
      24,
      20,
    ]);
    expect(qualitySettings(2).frameCap).toBe(TARGET_FRAMES_PER_SECOND);
  });
});

describe('the ladder itself', () => {
  it('gets monotonically cheaper', () => {
    for (let rung = 1; rung < QUALITY_LADDER.length; rung += 1) {
      const previous = QUALITY_LADDER[rung - 1] as (typeof QUALITY_LADDER)[number];
      const current = QUALITY_LADDER[rung] as (typeof QUALITY_LADDER)[number];
      expect(current.renderScale).toBeLessThanOrEqual(previous.renderScale);
      expect(current.frameCap).toBeLessThanOrEqual(previous.frameCap);
      // And strictly cheaper in at least one of the two, or the rung is a no-op.
      expect(
        current.renderScale < previous.renderScale || current.frameCap < previous.frameCap,
      ).toBe(true);
    }
  });

  it('names every rung, so a diagnostic can say which one a ride ran at', () => {
    for (const rung of QUALITY_LADDER) {
      expect(rung.label.length).toBeGreaterThan(0);
    }
  });

  it('never gives the shading back as it gets cooler — #286', () => {
    // The third thing a rung can give up, and the first that is not a number,
    // so `gets monotonically cheaper` above cannot see it. Once a rung has
    // dropped the light direction no cooler rung may have it again, or the
    // ladder would buy back the most expensive thing on it on the way down.
    let dropped = false;
    for (const rung of QUALITY_LADDER) {
      if (rung.shading === 'flat') {
        dropped = true;
      }
      expect(rung.shading === 'lit' && dropped).toBe(false);
    }
  });

  it('keeps the light direction until the very last rung — #286', () => {
    // ⚠️ **Two halves, and the second is what stops this passing vacuously.**
    // A ladder that was flat all the way down would satisfy the monotone rule
    // above and would ship the unlit world #286 exists to replace; a ladder
    // that was lit all the way down would satisfy it too and would leave the
    // floor device no way out. So: the target rung is lit, the floor rung is
    // not, and there is exactly one of each condition.
    const first = QUALITY_LADDER[0] as (typeof QUALITY_LADDER)[number];
    const last = QUALITY_LADDER[QUALITY_LADDER.length - 1] as (typeof QUALITY_LADDER)[number];

    expect(first.shading).toBe('lit');
    expect(last.shading).toBe('flat');
    expect(QUALITY_LADDER.filter((rung) => rung.shading === 'flat')).toHaveLength(1);
  });
});

describe('the scenery budget is a rung on the ladder — #245', () => {
  /** Every rung, in order, as the settings a renderer would be handed. */
  const rungs = QUALITY_LADDER.map((_, level) => qualitySettings(level as QualityLevel));

  it('gives every rung a budget, and never a bigger one as the phone gets hotter', () => {
    // #245's first criterion. A ladder where a hotter rung asks for *more*
    // scenery is not a ladder, and nothing else in this file could see it:
    // `gets monotonically cheaper` above reads only the two numbers that
    // existed before #245.
    for (const rung of rungs) {
      expect(Number.isFinite(rung.scatterItems)).toBe(true);
    }
    for (let rung = 1; rung < rungs.length; rung += 1) {
      const previous = rungs[rung - 1] as (typeof rungs)[number];
      const current = rungs[rung] as (typeof rungs)[number];
      expect(current.scatterItems).toBeLessThanOrEqual(previous.scatterItems);
    }
  });

  it('starts at `scatter.ts`’s own figure and ends above zero', () => {
    // ⚠️ **Non-vacuity, and the half that stops the monotone rule above passing
    // over a flat ladder.** A ladder holding 240 at every rung satisfies
    // "never bigger", and would be #245 not implemented. A ladder holding zero
    // at the floor satisfies it too, and would ship an empty verge to the
    // riders least able to tell a hot phone from a broken one — which is the
    // one thing `QualitySettings.scatterItems` says the floor must not do.
    const top = rungs[0] as (typeof rungs)[number];
    const floor = rungs[rungs.length - 1] as (typeof rungs)[number];

    expect(top.scatterItems).toBe(SCATTER_MAX_ITEMS);
    expect(floor.scatterItems).toBeGreaterThan(0);
    expect(floor.scatterItems).toBeLessThan(top.scatterItems);
  });

  it('sheds scenery before it sheds frame rate — FR-4', () => {
    // ⚠️ **Walked with `nextQuality` rather than read off the table**, because
    // the claim is about the order a throttling phone arrives at the rungs in,
    // not about the order they are written down in. A ladder whose entries were
    // right and whose walk skipped a rung would pass the table version of this.
    let state = INITIAL_QUALITY;
    const full = qualitySettings(state.level).scatterItems;
    let firstFrameRateDrop: number | undefined;

    for (let step = 0; step < QUALITY_LADDER.length; step += 1) {
      state = sustain(state, HOT, SUSTAINED_SAMPLES);
      const settings = qualitySettings(state.level);
      // "Frame rate given up" is a cap below the display's rate — #482, and
      // `quality.ts` §`QUALITY_LADDER` "What frame rate given up means".
      if (settings.frameCap < DISPLAY_RATE && firstFrameRateDrop === undefined) {
        firstFrameRateDrop = settings.scatterItems;
      }
    }

    expect(firstFrameRateDrop).toBeDefined();
    expect(firstFrameRateDrop).toBeLessThan(full);
    // And the first rung down gave up scenery without giving up a frame: it
    // still draws at the display's rate (#482).
    expect(qualitySettings(1).frameCap).toBe(DISPLAY_RATE);
    expect(qualitySettings(1).scatterItems).toBeLessThan(full);
  });

  it('does not change the budget on every sample when the phone hovers', () => {
    // #245's third criterion. ⚠️ A flickering scenery budget is worse than a
    // flickering resolution, because items appear and vanish rather than the
    // whole world softening — so the hysteresis has to hold with the new
    // dimension on it, not merely with the two it was written for.
    const above = FRAME_MS_REDUCE_ABOVE + 5;
    const below = 20;
    let state = INITIAL_QUALITY;
    const seen: number[] = [qualitySettings(state.level).scatterItems];

    for (let sample = 0; sample < SUSTAINED_SAMPLES * 8; sample += 1) {
      state = nextQuality(state, { frameMs: sample % 2 === 0 ? above : below });
      seen.push(qualitySettings(state.level).scatterItems);
    }

    const changes = seen.filter((items, at) => at > 0 && items !== seen[at - 1]).length;
    expect(changes).toBe(0);
    expect(new Set(seen).size).toBe(1);
  });

  it('is not merely a budget that never moves', () => {
    // ⚠️ The control for the test above, and without it that assertion is
    // satisfied by a ladder whose budget is constant. The *same* signal, held
    // rather than alternated, has to move it.
    const held = sustain(
      INITIAL_QUALITY,
      { frameMs: FRAME_MS_REDUCE_ABOVE + 5 },
      SUSTAINED_SAMPLES,
    );

    expect(qualitySettings(held.level).scatterItems).toBeLessThan(
      qualitySettings(INITIAL_QUALITY.level).scatterItems,
    );
  });

  it('leaves the budget at full when the forecast is hot or NaN and the frames are fine', () => {
    // #245's fourth criterion, narrowed by #2289: the forecast is not read at
    // all, so neither a NaN nor a hot one thins the scenery.
    let unchanged = sustain(INITIAL_QUALITY, withForecast(20, Number.NaN), SUSTAINED_SAMPLES * 3);
    unchanged = sustain(unchanged, withForecast(20, 0.99), SUSTAINED_SAMPLES * 3);

    expect(qualitySettings(unchanged.level).scatterItems).toBe(SCATTER_MAX_ITEMS);
  });
});

/**
 * How many distinct shapes the scenery may take, per rung — #367.
 *
 * ⚠️ **The one thing on this ladder whose cost is paid in draw calls**, which
 * is #240's NFR-2's first term. `scatterItems` decides how many instances are
 * submitted; this decides how many meshes they are spread over.
 */
describe('the scenery gives up its variety before it gives up its items — #367', () => {
  it('draws every shape the pack gives a kind at the target rung', () => {
    // The ceiling is `scenery-models.ts`'s own constant rather than a copy of
    // it, for the reason the top rung takes `SCATTER_MAX_ITEMS`.
    expect(qualitySettings(0).sceneryVariants).toBe(MAXIMUM_SCENERY_VARIANTS);
  });

  it('never falls below one, which is a shape rather than none', () => {
    // ⚠️ `ScatterBelt` takes an item's variant modulo this, so a zero would be
    // a division by zero and a world with nothing standing beside the road.
    for (const level of [0, 1, 2, 3, 4] as const) {
      expect(qualitySettings(level).sceneryVariants).toBeGreaterThanOrEqual(1);
      expect(Number.isInteger(qualitySettings(level).sceneryVariants)).toBe(true);
    }
  });

  it('gives one up on the same rung as the first scenery step, never before it', () => {
    // The ordering argument, as a property of the ladder rather than as prose:
    // the first rung that draws fewer shapes is the first rung that draws fewer
    // items, and neither happens at the target.
    const variants = QUALITY_LADDER.map((rung) => rung.sceneryVariants);
    const items = QUALITY_LADDER.map((rung) => rung.scatterItems);
    const firstDrop = (values: readonly number[]) =>
      values.findIndex((value, at) => at > 0 && value < (values[at - 1] ?? value));

    expect(firstDrop(variants)).toBe(firstDrop(items));
    expect(firstDrop(variants)).toBe(1);
  });

  it('never goes back up as the ladder goes down', () => {
    // A rung that restored a shape on the way down would be a hotter phone
    // drawing more meshes, which is the ladder failing at its one job.
    for (let level = 1; level < QUALITY_LADDER.length; level += 1) {
      expect(QUALITY_LADDER[level]?.sceneryVariants ?? 0).toBeLessThanOrEqual(
        QUALITY_LADDER[level - 1]?.sceneryVariants ?? 0,
      );
    }
    expect(QUALITY_LADDER[QUALITY_LADDER.length - 1]?.sceneryVariants).toBe(1);
  });
});

describe('the ground beyond the road is a rung on the ladder — #458', () => {
  it('draws every band at the target, and never more as the phone gets hotter', () => {
    expect(qualitySettings(0).terrainBands).toBe(TERRAIN_BANDS);
    for (let level = 1; level < QUALITY_LADDER.length; level += 1) {
      expect(QUALITY_LADDER[level]?.terrainBands ?? 0).toBeLessThanOrEqual(
        QUALITY_LADDER[level - 1]?.terrainBands ?? 0,
      );
    }
  });

  it('gives the far ground up with the first scenery step, and never the road’s edge', () => {
    // The ordering argument `QualitySettings.terrainBands` makes, as a
    // property: the first rung to draw less ground is the first to draw less
    // scenery. And the floor keeps the verge and the relief beside the road —
    // every band out to 90 m — because the first two are the road's own edge,
    // and a rung that dropped them would open a crack under the tarmac.
    const bands = QUALITY_LADDER.map((rung) => rung.terrainBands);
    const items = QUALITY_LADDER.map((rung) => rung.scatterItems);
    const firstDrop = (values: readonly number[]) =>
      values.findIndex((value, at) => at > 0 && value < (values[at - 1] ?? value));
    expect(firstDrop(bands)).toBe(firstDrop(items));
    for (const rung of QUALITY_LADDER) {
      expect(Number.isInteger(rung.terrainBands)).toBe(true);
      expect(TERRAIN_COLUMN_OFFSETS[rung.terrainBands] ?? 0).toBeGreaterThanOrEqual(90);
    }
  });
});

describe('the water shader is a rung on the ladder — #459', () => {
  it('shades water at the target only, and gives it up before any frame rate', () => {
    expect(qualitySettings(0).water).toBe('shaded');
    const firstFlat = QUALITY_LADDER.findIndex((rung) => rung.water === 'flat');
    // Below the display's rate, which is what "frame rate given up" means
    // since #482 — between #476 and #482 it had to be read as "below 30".
    const firstSlower = QUALITY_LADDER.findIndex((rung) => rung.frameCap < DISPLAY_RATE);
    expect(firstFlat).toBeGreaterThan(0);
    expect(firstFlat).toBeLessThan(firstSlower);
    // Never back on as the ladder goes down.
    for (let level = firstFlat; level < QUALITY_LADDER.length; level += 1) {
      expect(QUALITY_LADDER[level]?.water).toBe('flat');
    }
  });
});

describe('the structures are a rung on the ladder — #460', () => {
  it('carries every structure at the target, fewer down the ladder, and never none', () => {
    expect(qualitySettings(0).structureItems).toBe(STRUCTURE_MAX_ITEMS);
    const built = QUALITY_LADDER.map((rung) => rung.structureItems);
    const items = QUALITY_LADDER.map((rung) => rung.scatterItems);
    const firstDrop = (values: readonly number[]) =>
      values.findIndex((value, at) => at > 0 && value < (values[at - 1] ?? value));
    // With the scenery, on its argument: the far end of the view goes first.
    expect(firstDrop(built)).toBe(firstDrop(items));
    for (let level = 1; level < QUALITY_LADDER.length; level += 1) {
      expect(built[level] ?? 0).toBeLessThanOrEqual(built[level - 1] ?? 0);
    }
    expect(Math.min(...built)).toBeGreaterThan(0);
  });
});

describe('the surface detail is a rung on the ladder — #425', () => {
  it('draws it at the target only, and drops it before any frame rate', () => {
    // #425: "a throttling phone drops textures before it drops frame rate".
    expect(qualitySettings(0).surfaceDetail).toBe(true);
    const firstPlain = QUALITY_LADDER.findIndex((rung) => !rung.surfaceDetail);
    // Below the display's rate — #482. @see DISPLAY_RATE
    const firstSlower = QUALITY_LADDER.findIndex((rung) => rung.frameCap < DISPLAY_RATE);
    expect(firstPlain).toBeGreaterThan(0);
    expect(firstPlain).toBeLessThan(firstSlower);
    for (let level = firstPlain; level < QUALITY_LADDER.length; level += 1) {
      expect(QUALITY_LADDER[level]?.surfaceDetail).toBe(false);
    }
  });
});

describe('the riders’ shadows on the ladder — #426', () => {
  it('grounds the riders with a contact shadow on EVERY rung, the floor included', () => {
    expect(QUALITY_LADDER.map((rung) => rung.riderShadows)).toEqual(
      QUALITY_LADDER.map(() => 'contact'),
    );
  });

  it('puts the shadow map on no rung of the ladder — the ladder never reaches it by itself', () => {
    // From level 0, a device running cool for as long as you like stays at 0,
    // and 0 has no shadow map: a ride that has lost the map does not get it
    // back from the ladder, which is what makes the drop one-way (#547).
    const cool = sustain(INITIAL_QUALITY, { frameMs: 5 }, 1_000);
    expect(cool.level).toBe(0);
    expect(rungFor(cool.level, false).riderShadows).toBe('contact');
  });

  it('is where a stylised ride starts on a device that said nothing — #547', () => {
    // The owner's ruling: "use bike shaped shadow over blob". A device with
    // nothing stored, and a device with no storage at all, start on the map.
    const nothingStored = { getItem: () => null };
    expect(rungFor(INITIAL_QUALITY.level, readShadowMapChoice(nothingStored))).toBe(
      RIDER_SHADOW_MAP_RUNG,
    );
    expect(rungFor(INITIAL_QUALITY.level, readShadowMapChoice(undefined))).toBe(
      RIDER_SHADOW_MAP_RUNG,
    );
  });

  it('is the full rung with one field changed, so a measurement of it is of the map alone', () => {
    const { riderShadows, label, ...rest } = RIDER_SHADOW_MAP_RUNG;
    const {
      riderShadows: top,
      label: topLabel,
      ...full
    } = QUALITY_LADDER[0] as never as typeof RIDER_SHADOW_MAP_RUNG;
    expect(riderShadows).toBe('map');
    expect(top).toBe('contact');
    expect(label).not.toBe(topLabel);
    expect(rest).toEqual(full);
  });

  it('is given to a device that asked, at level 0 only, and taken away by the first step down', () => {
    expect(rungFor(0, true)).toBe(RIDER_SHADOW_MAP_RUNG);
    expect(rungFor(0, false)).toBe(qualitySettings(0));
    for (const level of [1, 2, 3, 4] as const) {
      expect(rungFor(level, true)).toBe(qualitySettings(level));
    }
  });

  it('stays given up for the rest of the ride once the ladder has stepped down — the latch', () => {
    // A device that asked, cooling and heating in turn: 0 → 1 → 0 → 1 → 0.
    // Without the latch the rung is re-entered on every return to 0, and each
    // entry rebuilds shader programs mid-ride (#448's review).
    let state: QualityState = INITIAL_QUALITY;
    let wanted = true;
    const drawn: string[] = [];
    for (const frameMs of [5, FRAME_MS_REDUCE_ABOVE + 10, 5, FRAME_MS_REDUCE_ABOVE + 10, 5]) {
      state = sustain(state, { frameMs }, SUSTAINED_SAMPLES);
      wanted = keepsShadowMap(wanted, state.level);
      drawn.push(`${String(state.level)}:${rungFor(state.level, wanted).riderShadows}`);
    }
    expect(drawn).toEqual(['0:map', '1:contact', '0:contact', '1:contact', '0:contact']);
    // And nothing but the latch's own input brings it back: a new ride re-reads
    // the device's choice, which is `true` again.
    expect(keepsShadowMap(true, 0)).toBe(true);
    expect(keepsShadowMap(false, 0)).toBe(false);
  });

  it('reads the choice off this device: only "off" turns it off, and a failure to read is the default — #547', () => {
    const storing = (value: string | null) => ({ getItem: () => value });
    expect(readShadowMapChoice(storing(SHADOW_MAP_OFF))).toBe(false);
    // The value Part T4 used to set to ask for it is the default again.
    expect(readShadowMapChoice(storing('on'))).toBe(true);
    expect(readShadowMapChoice(storing(null))).toBe(true);
    expect(readShadowMapChoice(storing('Off'))).toBe(true);
    expect(readShadowMapChoice(undefined)).toBe(true);
    expect(
      readShadowMapChoice({
        getItem: () => {
          throw new Error('blocked');
        },
      }),
    ).toBe(true);
    expect(RIDER_SHADOW_MAP_STORAGE_KEY).toBe('oyl.game.riderShadowMap');
    expect(SHADOW_MAP_OFF).toBe('off');
  });
});

describe('the realistic world is a ladder above the stylised one — ADR 0026 D-3', () => {
  /** Feeds the same measurement `count` times to the two-ladder policy. */
  function sustainWorld(
    state: WorldQualityState,
    sample: QualitySample,
    count: number,
  ): WorldQualityState {
    let current = state;
    for (let index = 0; index < count; index += 1) {
      current = nextWorldQuality(current, sample);
    }
    return current;
  }

  it('draws the stylised world on every rung of the stylised ladder, and nowhere else', () => {
    for (const rung of QUALITY_LADDER) expect(rung.world, rung.label).toBe('stylised');
    expect(RIDER_SHADOW_MAP_RUNG.world).toBe('stylised');
    for (const rung of REALISTIC_LADDER) expect(rung.world, rung.label).toBe('realistic');
  });

  it('is the stylised target with the world swapped, so its cost is the world alone', () => {
    const [top] = REALISTIC_LADDER;
    // …but the structures, #506 (@see REALISTIC_STRUCTURE_ITEMS), the
    // people, #1541, which only the realistic world draws (`people.test.ts`),
    // and since #4682 the shade worked out on the device, which only it reads.
    expect({
      ...top,
      world: 'stylised',
      label: '',
      structureItems: 0,
      people: 0,
      deviceShade: false,
    }).toEqual({
      ...QUALITY_LADDER[0],
      label: '',
      structureItems: 0,
    });
  });

  it('samples its photographs one mip coarser on its floor rung only, and no stylised rung is biased — #619', () => {
    // Lever 2: a hot tablet sheds texture bandwidth before it sheds the world —
    // on the floor since #3282, its second rung before.
    expect(REALISTIC_LADDER.map((rung) => rung.textureLodBias)).toEqual([0, 0, 0, 0, 0, 1]);
    // No stylised rung carries a bias, so none can move a stylised pixel
    // through it — the browser gate also renders one with the bias forced on.
    for (const rung of [...QUALITY_LADDER, RIDER_SHADOW_MAP_RUNG]) {
      expect(rung.textureLodBias, rung.label).toBe(0);
    }
  });

  it('carries fewer structures than the stylised rungs it copies, on every rung — #506', () => {
    // Since #500 a realistic building costs up to 640 triangles, and the
    // stylised top's 240 of them put the worst realistic frame about half as
    // heavy again as `REALISTIC_FRAME_TRIANGLES` allows —
    // `realistic-budget.test.ts` §"structures included" is the sum.
    const fewest = Math.min(...QUALITY_LADDER.map((rung) => rung.structureItems));
    for (const rung of REALISTIC_LADDER) {
      expect(rung.structureItems, rung.label).toBe(REALISTIC_STRUCTURE_ITEMS);
      expect(rung.structureItems, rung.label).toBeLessThan(fewest);
    }
  });

  it('reduces within itself before the world is given up, and never lowers the frame cap', () => {
    const reduced = sustainWorld(INITIAL_REALISTIC_QUALITY, HOT, SUSTAINED_SAMPLES);
    expect(reduced.realistic).toBe(true);
    expect(worldRung(reduced)).toBe(REALISTIC_LADDER[1]);
    for (const rung of REALISTIC_LADDER) {
      expect(rung.frameCap, rung.label).toBe(QUALITY_LADDER[0]?.frameCap);
    }
    // The floor is cheaper than the realistic target by the stylised ladder's first step.
    expect(REALISTIC_FLOOR.renderScale).toBeLessThan(REALISTIC_LADDER[0]?.renderScale ?? 0);
    expect(REALISTIC_FLOOR.scatterItems).toBeLessThan(REALISTIC_LADDER[0]?.scatterItems ?? 0);
  });

  it('steps from its floor to the TOP of the stylised ladder — every kind at once', () => {
    const floor = sustainWorld(INITIAL_REALISTIC_QUALITY, HOT, SUSTAINED_SAMPLES * LAST_REALISTIC);
    expect(worldRung(floor)).toBe(REALISTIC_FLOOR);
    const left = sustainWorld(floor, HOT, SUSTAINED_SAMPLES);
    expect(left).toEqual({ realistic: false, quality: INITIAL_QUALITY });
    expect(worldRung(left)).toBe(QUALITY_LADDER[0]);
    expect(worldRung(left).world).toBe('stylised');
  });

  it('never re-enters realism once it has left it, however cool the device gets — the latch', () => {
    const left = sustainWorld(INITIAL_REALISTIC_QUALITY, HOT, SUSTAINED_SAMPLES * LEAVES_REALISM);
    expect(left.realistic).toBe(false);
    const cooled = sustainWorld(left, COOL, SUSTAINED_SAMPLES * 10);
    expect(cooled.realistic).toBe(false);
    expect(worldRung(cooled)).toBe(QUALITY_LADDER[0]);
  });

  it('climbs back within the realistic ladder once it has been smooth for a minute, and not in half a second as the stylised one does — #4933', () => {
    const reduced = sustainWorld(INITIAL_REALISTIC_QUALITY, HOT, SUSTAINED_SAMPLES);
    expect(sustainWorld(reduced, COOL, SUSTAINED_SAMPLES).quality.level).toBe(1);
    expect(sustainWorld(reduced, COOL, FIRST_CLIMB_WAIT_MS / COOL.frameMs).quality.level).toBe(1);
    const cooled = sustainWorld(reduced, COOL, CLIMBS_A_RUNG);
    expect(cooled).toMatchObject({ realistic: true, quality: INITIAL_QUALITY });
  });

  it('moves on the stylised ladder exactly as `nextQuality` does once realism is left', () => {
    const stylised: WorldQualityState = { realistic: false, quality: INITIAL_QUALITY };
    const moved = sustainWorld(stylised, HOT, SUSTAINED_SAMPLES * 3);
    expect(moved.quality).toEqual(sustain(INITIAL_QUALITY, HOT, SUSTAINED_SAMPLES * 3));
  });

  it('is never reached from a stylised start, however cool the device', () => {
    const stylised: WorldQualityState = { realistic: false, quality: INITIAL_QUALITY };
    expect(sustainWorld(stylised, COOL, SUSTAINED_SAMPLES * 10).realistic).toBe(false);
  });
});

describe('a Delivery round holds the realistic world — #2513', () => {
  function sustainHeld(
    state: WorldQualityState,
    sample: QualitySample,
    count: number,
    hold: boolean,
  ): WorldQualityState {
    let current = state;
    for (let index = 0; index < count; index += 1) {
      current = nextWorldQuality(current, sample, hold);
    }
    return current;
  }

  it('steps down within realism and holds its floor, however long the frames stay slow', () => {
    const held = sustainHeld(INITIAL_REALISTIC_QUALITY, HOT, SUSTAINED_SAMPLES * 20, true);
    expect(held.realistic).toBe(true);
    expect(held.quality.level).toBe(REALISTIC_LADDER.length - 1);
    expect(worldRung(held)).toBe(REALISTIC_LADDER.at(-1));
  });

  it('steps down exactly as an ordinary ride does until the floor', () => {
    const almost = sustainHeld(INITIAL_REALISTIC_QUALITY, HOT, SUSTAINED_SAMPLES - 1, true);
    expect(almost).toEqual(
      sustainHeld(INITIAL_REALISTIC_QUALITY, HOT, SUSTAINED_SAMPLES - 1, false),
    );
    expect(nextWorldQuality(almost, HOT, true).quality.level).toBe(1);
  });

  it('climbs back from the floor when the frames are comfortable again', () => {
    const held = sustainHeld(
      INITIAL_REALISTIC_QUALITY,
      HOT,
      SUSTAINED_SAMPLES * LAST_REALISTIC,
      true,
    );
    expect(worldRung(held)).toBe(REALISTIC_FLOOR);
    const cooled = sustainHeld(held, COOL, CLIMBS_A_RUNG * LAST_REALISTIC, true);
    expect(cooled).toMatchObject({ realistic: true, quality: { level: 0 } });
  });

  it('leaves for the stylised top on the same frames without the hold — the control', () => {
    const left = sustainHeld(
      INITIAL_REALISTIC_QUALITY,
      HOT,
      SUSTAINED_SAMPLES * LEAVES_REALISM,
      false,
    );
    expect(left).toEqual({ realistic: false, quality: INITIAL_QUALITY });
  });

  it('does not bring a ride that already left back into realism', () => {
    const stylised: WorldQualityState = { realistic: false, quality: INITIAL_QUALITY };
    expect(sustainHeld(stylised, COOL, SUSTAINED_SAMPLES * 10, true).realistic).toBe(false);
  });
});

describe('the realistic ladder waits for its world — #2289', () => {
  function sustainWorld(
    state: WorldQualityState,
    sample: QualitySample,
    count: number,
  ): WorldQualityState {
    let current = state;
    for (let index = 0; index < count; index += 1) {
      current = nextWorldQuality(current, sample);
    }
    return current;
  }

  it('is not fed at all while the realistic world is arriving, however long and however hot', () => {
    const waited = sustainWorld(ARRIVING_REALISTIC_QUALITY, HOT, SUSTAINED_SAMPLES * 20);
    expect(waited).toEqual(ARRIVING_REALISTIC_QUALITY);
    expect(worldRung(waited)).toBe(REALISTIC_LADDER[0]);
  });

  it('ignores the settling window once the world is here, then is fed as before', () => {
    const arrived = realisticWorldArrived(ARRIVING_REALISTIC_QUALITY);
    expect(arrived.settling).toBe(REALISTIC_SETTLING_SAMPLES);
    const settled = sustainWorld(arrived, HOT, REALISTIC_SETTLING_SAMPLES);
    // Nothing moved, not even the pressure: the window is not a head start.
    expect(settled).toEqual({ ...INITIAL_REALISTIC_QUALITY, settling: 0 });
    // A whole run after it, less one sample: still the top.
    const almost = sustainWorld(settled, HOT, SUSTAINED_SAMPLES - 1);
    expect(almost.quality.level).toBe(0);
    expect(nextWorldQuality(almost, HOT).quality.level).toBe(1);
  });

  it('leaves for the stylised top exactly as before once settled — the thresholds are not raised', () => {
    const settled = sustainWorld(
      realisticWorldArrived(ARRIVING_REALISTIC_QUALITY),
      HOT,
      REALISTIC_SETTLING_SAMPLES,
    );
    const left = sustainWorld(settled, HOT, SUSTAINED_SAMPLES * LEAVES_REALISM);
    expect(left).toEqual({ realistic: false, quality: INITIAL_QUALITY });
    expect(REALISTIC_SETTLING_SAMPLES).toBe(SUSTAINED_SAMPLES);
    expect(FRAME_MS_REDUCE_ABOVE).toBe(45);
    expect(SUSTAINED_SAMPLES).toBe(30);
  });

  it('leaves a stylised state alone when the world arrives after the ride left realism', () => {
    const stylised: WorldQualityState = { realistic: false, quality: { level: 2, pressure: 4 } };
    expect(realisticWorldArrived(stylised)).toBe(stylised);
  });

  it('keeps a realistic ride whose forecast reads 0.99 throughout while its frames run at 17 ms — the owner’s ruling', () => {
    // The Pixel 8's ride of 2026-11-06, as the shell used to report it: frames at
    // 60 fps and a forecast past 0.85. Heat is not an input; Android throttles
    // the device itself.
    const settled = sustainWorld(
      realisticWorldArrived(ARRIVING_REALISTIC_QUALITY),
      withForecast(17, 0.99),
      REALISTIC_SETTLING_SAMPLES,
    );
    const ridden = sustainWorld(settled, withForecast(17, 0.99), SUSTAINED_SAMPLES * 40);
    expect(ridden.realistic).toBe(true);
    expect(ridden.quality.level).toBe(0);
  });

  it('still steps a genuinely slow realistic world down, and out, on frame time', () => {
    const settled = sustainWorld(
      realisticWorldArrived(ARRIVING_REALISTIC_QUALITY),
      { frameMs: 17 },
      REALISTIC_SETTLING_SAMPLES,
    );
    const slow: QualitySample = { frameMs: FRAME_MS_REDUCE_ABOVE + 1 };
    const once = sustainWorld(settled, slow, SUSTAINED_SAMPLES);
    expect(once.realistic).toBe(true);
    expect(once.quality.level).toBe(1);
    expect(sustainWorld(once, slow, SUSTAINED_SAMPLES * LAST_REALISTIC)).toEqual({
      realistic: false,
      quality: INITIAL_QUALITY,
    });
  });

  it('names its hot signal as the ladder reads it', () => {
    expect(frameTimeHot({ frameMs: FRAME_MS_REDUCE_ABOVE + 0.1 })).toBe(true);
    expect(frameTimeHot({ frameMs: FRAME_MS_REDUCE_ABOVE })).toBe(false);
  });
});

/**
 * The owner's ruling — #482: *"I want the extra 60 fps step."* A warming
 * device sheds resolution and scenery AT the display's rate first, and only
 * then caps 30 → 24 → 20. @see QUALITY_LADDER §"The owner's rulings"
 */
describe('the extra display-rate step — the owner’s ruling, #482', () => {
  /** Every rung a device arrives at, in order, walked from the target under sustained heat. */
  function heatWalk(): QualitySettings[] {
    let state = INITIAL_QUALITY;
    const seen = [qualitySettings(state.level)];
    for (let step = 0; step < QUALITY_LADDER.length + 2; step += 1) {
      state = sustain(state, HOT, SUSTAINED_SAMPLES);
      const rung = qualitySettings(state.level);
      if (rung !== seen[seen.length - 1]) seen.push(rung);
    }
    return seen;
  }

  it('walks full → reduced at the display’s rate → 30 → 24 → 20, one rung per sustained run', () => {
    // Walked with `nextQuality`, not read off the table: the claim is about the
    // order a warming device arrives at the rungs in.
    const walk = heatWalk();
    expect(walk.map((rung) => rung.frameCap)).toEqual([DISPLAY_RATE, DISPLAY_RATE, 30, 24, 20]);
    const [full, first] = walk;
    // The first step down sheds resolution and scenery and keeps every frame.
    expect(first?.renderScale).toBeLessThan(full?.renderScale ?? 0);
    expect(first?.scatterItems).toBeLessThan(full?.scatterItems ?? 0);
    expect(first?.structureItems).toBeLessThan(full?.structureItems ?? 0);
    expect(first?.frameCap).toBe(full?.frameCap);
  });

  it('makes the first capped rung a frame-rate step and nothing else', () => {
    // ⚠️ The non-vacuity half. A 30 fps rung that also cut resolution again
    // would satisfy the walk above and put two visible reductions back into
    // one step, which is what the ruling took apart.
    const firstCapped = QUALITY_LADDER.findIndex((rung) => rung.frameCap < DISPLAY_RATE);
    expect(firstCapped).toBe(2);
    const capped = QUALITY_LADDER[firstCapped] as QualitySettings;
    const above = QUALITY_LADDER[firstCapped - 1] as QualitySettings;
    expect(capped.frameCap).toBe(TARGET_FRAMES_PER_SECOND);
    expect(above.frameCap).toBe(DISPLAY_RATE);
    expect({ ...capped, frameCap: above.frameCap, label: '' }).toEqual({ ...above, label: '' });
    expect(capped.label).not.toBe(above.label);
  });

  it('gives every rung a cap the pacer can honour: the display’s rate, or a positive number', () => {
    // #481's review, finding 3: a mistyped cap must be a red test here rather
    // than a rung that quietly draws at the display's rate. @see frame-pacer.ts
    for (const rung of [...QUALITY_LADDER, ...REALISTIC_LADDER, RIDER_SHADOW_MAP_RUNG]) {
      const honoured =
        rung.frameCap === DISPLAY_RATE || (Number.isFinite(rung.frameCap) && rung.frameCap > 0);
      expect(honoured, rung.label).toBe(true);
    }
  });

  it('works the shade out on the device on the realistic top rung and the one that only softens — #4682, #4933', () => {
    // Given up with the first of the world: no rung below those two bakes it,
    // on either ladder, so a stylised ride never does (ADR 0117 D-5.5).
    expect(REALISTIC_LADDER.map((rung) => rung.deviceShade)).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
    for (const rung of [...QUALITY_LADDER, RIDER_SHADOW_MAP_RUNG]) {
      expect(rung.deviceShade, rung.label).toBe(false);
    }
  });

  it('keeps D-3: the realistic ladder runs from stylised 0 to stylised 1 with the world swapped, and realism goes two steps before any frame rate', () => {
    // #3282: the top and the floor are the stylised rungs 0 and 1 with the
    // world swapped. The structures apart — #506 — the texture bias — #619 —
    // the people — #1541 — the shade worked out on the device — #4682 — and
    // what the rungs between shed — #3282, #4933 — each asserted on its own
    // (`quality-rungs.test.ts`).
    const asStylised = (rung: QualitySettings): QualitySettings => ({
      ...rung,
      world: 'stylised',
      label: '',
      structureItems: 0,
      textureLodBias: 0,
      people: 0,
      deviceShade: false,
      scenery: ALL_SCENERY,
      nearestTrees: 'full',
      mappedBuildingReach: 0,
    });
    const stylisedAs = (rung: QualitySettings | undefined): QualitySettings => ({
      ...(rung as QualitySettings),
      label: '',
      structureItems: 0,
      textureLodBias: 0,
      people: 0,
      mappedBuildingReach: 0,
    });
    expect(asStylised(REALISTIC_LADDER[0] as QualitySettings)).toEqual(
      stylisedAs(QUALITY_LADDER[0]),
    );
    expect(asStylised(REALISTIC_FLOOR)).toEqual({
      ...stylisedAs(QUALITY_LADDER[1]),
      // #3282: capture and presence go at rung 1, which the floor carries down.
      capture: false,
      presence: false,
    });
    let state: WorldQualityState = INITIAL_REALISTIC_QUALITY;
    const walk = [worldRung(state)];
    for (let step = 0; step < REALISTIC_LADDER.length + QUALITY_LADDER.length + 2; step += 1) {
      for (let sample = 0; sample < SUSTAINED_SAMPLES; sample += 1) {
        state = nextWorldQuality(state, HOT);
      }
      const rung = worldRung(state);
      if (rung !== walk[walk.length - 1]) walk.push(rung);
    }
    expect(walk.map((rung) => `${rung.world}:${String(rung.frameCap)}`)).toEqual([
      'realistic:Infinity',
      'realistic:Infinity',
      'realistic:Infinity',
      'realistic:Infinity',
      'realistic:Infinity',
      'realistic:Infinity',
      'stylised:Infinity',
      'stylised:Infinity',
      'stylised:30',
      'stylised:24',
      'stylised:20',
    ]);
    const leftRealism = walk.findIndex((rung) => rung.world === 'stylised');
    const firstCapped = walk.findIndex((rung) => rung.frameCap < DISPLAY_RATE);
    expect(firstCapped - leftRealism).toBe(2);
  });
  /**
   * #382 — capture goes before the world does.
   *
   * ⚠️ **Stated over the ladder rather than over a rung index**, so it survives
   * a rung being retuned. What is asserted is an ORDER between two derived
   * indices, and both are computed from the ladder itself: the first rung that
   * refuses a capture, and the first rung that gives up anything about the
   * world. `quality.ts` §`QualitySettings.capture` argues why the two are equal
   * rather than strictly ordered, and why a rung of its own was rejected.
   */
  it('#382 — no rung degrades the world while capture is still allowed', () => {
    const top = QUALITY_LADDER[0] as QualitySettings;
    /** Anything about the world that is worse than the target rung's. */
    const worldReduced = (rung: QualitySettings): boolean =>
      rung.renderScale < top.renderScale ||
      rung.scatterItems < top.scatterItems ||
      rung.sceneryVariants < top.sceneryVariants ||
      rung.terrainBands < top.terrainBands ||
      rung.structureItems < top.structureItems ||
      rung.surfaceDetail !== top.surfaceDetail ||
      rung.water !== top.water ||
      rung.shading !== top.shading;

    const firstWithoutCapture = QUALITY_LADDER.findIndex((rung) => !rung.capture);
    const firstDegraded = QUALITY_LADDER.findIndex(worldReduced);
    const firstCapped = QUALITY_LADDER.findIndex((rung) => rung.frameCap < DISPLAY_RATE);

    // The population, asserted: a ladder where nothing is ever given up would
    // make both comparisons below vacuously true.
    expect(firstWithoutCapture).toBeGreaterThanOrEqual(0);
    expect(firstDegraded).toBeGreaterThan(0);
    expect(firstCapped).toBeGreaterThan(0);

    expect(
      firstWithoutCapture,
      'the world is degraded on a rung that still permits a capture',
    ).toBeLessThanOrEqual(firstDegraded);
    // Strictly before the frame rate, which #245 FR-4's own ordering already
    // puts after the scenery.
    expect(firstWithoutCapture).toBeLessThan(firstCapped);
  });

  it('#382 — the top rung is the only one that permits a capture', () => {
    expect(QUALITY_LADDER.map((rung) => rung.capture)).toStrictEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
    // The shadow-map rung is level 0 with one field changed, so it must agree
    // with level 0 here too — a rider who asked for shadows has not asked to
    // stop taking pictures.
    expect(RIDER_SHADOW_MAP_RUNG.capture).toBe(true);
  });

  /**
   * #390 — presence checking goes before the world does. The same derived
   * ordering as #382's above, over the same notion of "the world reduced".
   */
  it('#390 — no rung degrades the world while presence checking is still allowed', () => {
    const top = QUALITY_LADDER[0] as QualitySettings;
    const worldReduced = (rung: QualitySettings): boolean =>
      rung.renderScale < top.renderScale ||
      rung.scatterItems < top.scatterItems ||
      rung.sceneryVariants < top.sceneryVariants ||
      rung.terrainBands < top.terrainBands ||
      rung.structureItems < top.structureItems ||
      rung.surfaceDetail !== top.surfaceDetail ||
      rung.water !== top.water ||
      rung.shading !== top.shading;
    const firstWithout = QUALITY_LADDER.findIndex((rung) => !rung.presence);
    const firstDegraded = QUALITY_LADDER.findIndex(worldReduced);
    const firstCapped = QUALITY_LADDER.findIndex((rung) => rung.frameCap < DISPLAY_RATE);
    // The population: a ladder that never withdrew presence would make both
    // comparisons below true of nothing.
    expect(firstWithout).toBeGreaterThanOrEqual(0);
    expect(firstDegraded).toBeGreaterThan(0);
    expect(firstWithout).toBeLessThanOrEqual(firstDegraded);
    expect(firstWithout).toBeLessThan(firstCapped);
    // And once withdrawn it stays withdrawn down the ladder: a phone getting
    // hotter does not start checking again.
    expect(QUALITY_LADDER.slice(firstWithout).every((rung) => !rung.presence)).toBe(true);
    expect(QUALITY_LADDER[0]?.presence).toBe(true);
    expect(RIDER_SHADOW_MAP_RUNG.presence).toBe(true);
    // The realistic ladder withdraws it on its first step down, with the
    // sharpness (#4933), and never gives it back inside realism.
    expect(REALISTIC_LADDER.map((rung) => rung.presence)).toStrictEqual([
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
  });
});

describe('a render-scale ceiling a device stores for a measurement — #3358', () => {
  const storing = (value: string | null) => ({ getItem: () => value });

  it('reads a number in (0, 1] off this device, and anything else is no ceiling', () => {
    expect(RENDER_SCALE_STORAGE_KEY).toBe('oyl.game.renderScale');
    expect(readRenderScaleCap(storing('0.83'))).toBe(0.83);
    expect(readRenderScaleCap(storing('0.67'))).toBe(0.67);
    expect(readRenderScaleCap(storing(' 0.5 '))).toBe(0.5);
    expect(readRenderScaleCap(storing('1'))).toBe(1);
    // A stray value must neither blur the world nor ask it for more pixels.
    for (const stray of [null, '', '  ', 'off', '0', '-0.5', '1.5', 'NaN', 'Infinity']) {
      expect(readRenderScaleCap(storing(stray))).toBeUndefined();
    }
    expect(readRenderScaleCap(undefined)).toBeUndefined();
    expect(
      readRenderScaleCap({
        getItem: () => {
          throw new Error('blocked');
        },
      }),
    ).toBeUndefined();
  });

  it('holds a rung to the ceiling, and leaves a rung at or under it as the ladder says', () => {
    const full = qualitySettings(0);
    const capped = capRenderScale(full, 0.67);
    expect(capped.renderScale).toBe(0.67);
    // Only the render scale: every other figure on the rung is the ladder's.
    expect({ ...capped, renderScale: full.renderScale }).toEqual(full);
    // A ceiling, not a multiplier: level 1 (0.83) under a 0.83 ceiling is 0.83,
    // and the floor rung (0.5) under a 0.67 ceiling is still 0.5.
    expect(capRenderScale(qualitySettings(1), 0.83)).toBe(qualitySettings(1));
    expect(capRenderScale(qualitySettings(1), 0.67).renderScale).toBe(0.67);
    expect(capRenderScale(qualitySettings(4), 0.67)).toBe(qualitySettings(4));
    // No ceiling is the rung itself, the same object.
    expect(capRenderScale(full, undefined)).toBe(full);
    expect(capRenderScale(REALISTIC_LADDER[0] as QualitySettings, 0.83).renderScale).toBe(0.83);
  });
});

describe('an iPhone or iPad starts at render scale 0.67 — the owner’s ruling, #3401', () => {
  const storing = (value: string | null) => ({ getItem: () => value });
  const nothing = storing(null);
  const ipad = { shell: 'ios', devicePixelRatio: 2 } as const;

  it('is 0.67 from a pixel ratio of 2, in the iOS app and nowhere else', () => {
    expect(HIGH_DPR_WEBKIT_RENDER_SCALE).toBe(0.67);
    expect(HIGH_DEVICE_PIXEL_RATIO).toBe(2);
    expect(startingRenderScaleCap(nothing, ipad)).toBe(0.67);
    expect(startingRenderScaleCap(nothing, { shell: 'ios', devicePixelRatio: 3 })).toBe(0.67);
    expect(startingRenderScaleCap(undefined, ipad)).toBe(0.67);
    // Not high-DPR: drawn as the ladder says.
    expect(
      startingRenderScaleCap(nothing, { shell: 'ios', devicePixelRatio: 1.5 }),
    ).toBeUndefined();
    // The Android tablet holds 59 fps at 1 (#3358): no ceiling, at any ratio.
    expect(
      startingRenderScaleCap(nothing, { shell: 'android', devicePixelRatio: 2 }),
    ).toBeUndefined();
    expect(
      startingRenderScaleCap(nothing, { shell: 'android', devicePixelRatio: 3 }),
    ).toBeUndefined();
    // A browser, a Mac's Safari included, is not what was measured.
    expect(
      startingRenderScaleCap(nothing, { shell: undefined, devicePixelRatio: 2 }),
    ).toBeUndefined();
  });

  it('gives way to a ceiling this device stored, "1" included, and not to a stray value', () => {
    expect(startingRenderScaleCap(storing('0.83'), ipad)).toBe(0.83);
    // The owner’s comparison ride: the ladder’s own rungs on the iPad again.
    expect(startingRenderScaleCap(storing('1'), ipad)).toBe(1);
    expect(capRenderScale(qualitySettings(0), startingRenderScaleCap(storing('1'), ipad))).toBe(
      qualitySettings(0),
    );
    for (const stray of ['', 'off', '0', '1.5']) {
      expect(startingRenderScaleCap(storing(stray), ipad)).toBe(0.67);
    }
    // The #3358 measuring key still works on every other device.
    expect(startingRenderScaleCap(storing('0.83'), { shell: 'android', devicePixelRatio: 2 })).toBe(
      0.83,
    );
  });

  it('is a ceiling the ladder walks under, not a rung it climbs out of', () => {
    const cap = startingRenderScaleCap(nothing, ipad);
    // Level 0 keeps everything but its pixels …
    const top = capRenderScale(qualitySettings(0), cap);
    expect(top.renderScale).toBe(0.67);
    expect({ ...top, renderScale: 1 }).toEqual(qualitySettings(0));
    // … the steps down shed what they shed, under it …
    expect(QUALITY_LADDER.map((rung) => capRenderScale(rung, cap).renderScale)).toEqual([
      0.67, 0.67, 0.67, 0.67, 0.5,
    ]);
    expect(capRenderScale(REALISTIC_LADDER[0] as QualitySettings, cap).renderScale).toBe(0.67);
    // … and a cool 17 ms frame climbing the ladder back to level 0 is still 0.67.
    let state = nextQuality(INITIAL_QUALITY, { frameMs: FRAME_MS_REDUCE_ABOVE + 10 });
    for (let sample = 0; sample < SUSTAINED_SAMPLES; sample += 1) {
      state = nextQuality(state, { frameMs: FRAME_MS_REDUCE_ABOVE + 10 });
    }
    expect(state.level).toBe(1);
    for (let sample = 0; sample < SUSTAINED_SAMPLES; sample += 1) {
      state = nextQuality(state, { frameMs: 17 });
    }
    expect(state.level).toBe(0);
    expect(capRenderScale(qualitySettings(state.level), cap).renderScale).toBe(0.67);
  });
});
