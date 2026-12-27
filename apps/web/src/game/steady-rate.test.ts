// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The realistic ladder on a ride held at a steady 30 — #5006.
 *
 * A display, 60 Hz unless a test says, played through the pacer and `quality.ts`
 * §`nextWorldQuality`, as `GameView`'s loop feeds one from the other. The maintainer's figures for a
 * smooth ride (#4637) are measured here on the pictures, as the rider sees them,
 * and not on what the ladder was told: 99 of 100 no more than 33.4 ms after the
 * one before, and none over 67.
 *
 * Every series is made up, as `late-frames.test.ts`' are.
 */

import { describe, expect, it } from 'vitest';

import { FramePacer } from './frame-pacer';
import { FIRST_CLIMB_WAIT_MS, LATE_WINDOW_FRAMES } from './late-frames';
import {
  FRAME_MS_REDUCE_ABOVE,
  INITIAL_REALISTIC_QUALITY,
  nextWorldQuality,
  TARGET_FRAMES_PER_SECOND,
  worldRung,
  type StepRule,
  type WorldQualityState,
} from './quality';

/**
 * What a picture costs, in refreshes: to its next animation frame, and from the
 * last refresh it skips to the one after it. Those it skips before that are one each.
 */
type Cost = readonly [drawn: number, skipped: number];
const LIGHT: Cost = [1, 1];

interface Played {
  readonly state: WorldQualityState;
  /** Each move of the ladder: when, in ms, to which level, and by which rule down. */
  readonly moves: readonly {
    readonly at: number;
    readonly level: number;
    readonly rule: StepRule | undefined;
  }[];
  /** How long each picture stood, in ms. */
  readonly stood: readonly number[];
}

/** `seconds` of a held ride whose `picture`-th picture costs what `cost` says. */
function play(
  seconds: number,
  cost: (picture: number) => Cost,
  from: WorldQualityState = INITIAL_REALISTIC_QUALITY,
  hertz = 60,
): Played {
  const lastSkipped = Math.round(hertz / TARGET_FRAMES_PER_SECOND) - 1;
  const pacer = new FramePacer();
  const moves: { at: number; level: number; rule: StepRule | undefined }[] = [];
  const stood: number[] = [];
  let state = from;
  let at = 0;
  let pictures = 0;
  let skipped = 0;
  let last: number | undefined;
  while (at < seconds * 1_000) {
    const { draw, frameMs, stoodMs, late } = pacer.frame(
      1_000 + at,
      worldRung(state).frameCap,
      TARGET_FRAMES_PER_SECOND,
    );
    if (frameMs !== undefined) {
      const next = nextWorldQuality(state, { frameMs, stoodMs, late });
      if (next.quality.level !== state.quality.level) {
        moves.push({ at, level: next.quality.level, rule: next.steppedBy });
      }
      state = next;
    }
    if (draw) {
      if (last !== undefined) stood.push(at - last);
      last = at;
      pictures += 1;
    }
    skipped = draw ? 0 : skipped + 1;
    const [drawn, held] = cost(pictures);
    at += ((draw ? drawn : skipped === lastSkipped ? held : 1) * 1_000) / hertz;
  }
  return { state, moves, stood };
}

/** The maintainer's figures: the share of pictures within 33.4 ms, and the longest. */
const within = ({ stood }: Played): number =>
  stood.filter((ms) => ms <= 33.4).length / stood.length;
const longest = ({ stood }: Played): number => Math.max(...stood);

/** One rung down, with nothing counted since. */
const STEPPED_DOWN: WorldQualityState = {
  ...INITIAL_REALISTIC_QUALITY,
  quality: { level: 1, pressure: 0 },
};

describe('the ladder on a ride held at 30 — #5006', () => {
  it('does not step down a ride that meets the maintainer’s figures, however heavy its frames', () => {
    const rides: Record<string, (picture: number) => Cost> = {
      'an easy ride': () => LIGHT,
      'every frame taking both its refreshes': () => [2, 1],
      'one picture in 120 a refresh late': (picture) => (picture % 120 === 60 ? [3, 1] : [2, 1]),
      'the same, late on the skipped refresh': (picture) => (picture % 120 === 60 ? [1, 2] : LIGHT),
    };
    for (const [name, cost] of Object.entries(rides)) {
      const ride = play(600, cost);
      expect(within(ride), name).toBeGreaterThanOrEqual(0.99);
      expect(longest(ride), name).toBeLessThanOrEqual(67);
      expect(ride.moves, name).toEqual([]);
      // And it is 30 that was held.
      expect(ride.stood.length / 600, name).toBeCloseTo(30, 0);
    }
  });

  it('steps down one that stutters, whichever of its two refreshes comes late', () => {
    for (const late of [
      [3, 1],
      [1, 2],
    ] as const) {
      const ride = play(20, (picture) => (picture % 12 === 6 ? late : LIGHT));
      expect(within(ride)).toBeLessThan(0.99);
      expect(ride.moves[0]).toMatchObject({ level: 1, rule: 'late-share' });
      // Its first full window: ten seconds and the late pictures' own.
      expect(ride.moves[0]?.at).toBeLessThan(12_000);
    }
  });

  it('never climbs on a frame that looks cheap because its picture was held: the next is late', () => {
    const ride = play(600, (picture) => (picture % 12 === 6 ? [1, 2] : LIGHT), STEPPED_DOWN);
    expect(ride.moves.every((move) => move.rule !== undefined)).toBe(true);
    // Every animation frame after a drawn one was on time: that gap alone says smooth.
    expect(longest(ride)).toBeGreaterThan(FRAME_MS_REDUCE_ABOVE);
  });

  it('never climbs on it at 90, 120 or 144 Hz either, where a picture a refresh late stands under 45 ms', () => {
    const TWO_DOWN: WorldQualityState = {
      ...INITIAL_REALISTIC_QUALITY,
      quality: { level: 2, pressure: 0 },
    };
    for (const hertz of [90, 120, 144]) {
      for (const every of [1, 6, 12]) {
        const cost = (picture: number): Cost => (picture % every === 0 ? [1, 2] : LIGHT);
        const ride = play(200, cost, TWO_DOWN, hertz);
        const named = `one in ${String(every)} late at ${String(hertz)} Hz`;
        expect(within(ride), named).toBeLessThan(0.99);
        expect(ride.moves.length, named).toBeGreaterThan(0);
        expect(
          ride.moves.every((move) => move.rule !== undefined),
          named,
        ).toBe(true);
        // It is a stutter, which costs detail and never the realistic world.
        expect(ride.state.realistic, named).toBe(true);
      }
    }
  });

  it('does not read a picture on time as late on a display 30 does not divide', () => {
    // At 40 Hz a picture on time stands for one refresh or two, and two are 50 ms.
    const slow = play(200, () => LIGHT, STEPPED_DOWN, 40);
    expect(longest(slow)).toBeGreaterThan(FRAME_MS_REDUCE_ABOVE);
    expect(slow.moves).toEqual([]);
    // And an easy ride is still given its rung back on any other.
    for (const hertz of [50, 60, 75, 90, 100, 120, 144]) {
      const ride = play(100, () => LIGHT, STEPPED_DOWN, hertz);
      expect(
        ride.moves.map(({ level, rule }) => ({ level, rule })),
        String(hertz),
      ).toEqual([{ level: 0, rule: undefined }]);
    }
  });

  it('steps down one that stutters among frames that need both their refreshes', () => {
    // So few gaps are one refresh that the refresh is read as two.
    const ride = play(20, (picture) => (picture % 10 === 6 ? [1, 2] : [2, 1]));
    expect(ride.moves[0]).toMatchObject({ level: 1, rule: 'late-share' });
  });

  it('does not climb where each frame needs both its refreshes: there is no room in them', () => {
    const ride = play(600, () => [2, 1], STEPPED_DOWN);
    expect(within(ride)).toBe(1);
    expect(ride.moves).toEqual([]);
  });

  it('gives a rung back after a minute RIDDEN smoothly, not a minute of frames, which is two', () => {
    const ride = play(100, () => LIGHT, STEPPED_DOWN);
    expect(ride.moves).toHaveLength(1);
    const climbed = ride.moves[0];
    expect(climbed).toMatchObject({ level: 0, rule: undefined });
    // The first window has to fill before any of it is smooth.
    const window = (LATE_WINDOW_FRAMES * 1_000) / TARGET_FRAMES_PER_SECOND;
    expect(climbed?.at).toBeGreaterThan(FIRST_CLIMB_WAIT_MS);
    expect(climbed?.at).toBeLessThan(FIRST_CLIMB_WAIT_MS + window + 1_000);
  });

  it('starts the count again after a return from the background, on either refresh', () => {
    for (const away of [
      [600, 1],
      [1, 600],
    ] as const) {
      const cost = (picture: number): Cost =>
        picture === 290 ? away : picture % 12 === 6 && picture < 300 ? [3, 1] : LIGHT;
      expect(play(40, cost).moves).toEqual([]);
    }
  });
});
