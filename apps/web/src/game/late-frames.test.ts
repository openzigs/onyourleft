// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The realistic ladder steps down when a ride stutters, and comes back when it
 * can — #4933.
 *
 * Every series here is made up: a few numbers with the shape of a stretch that
 * was measured, never a recording. `late-frames.ts` has what the recordings
 * themselves did, played back through the same function. The series go through
 * `quality.ts` §`nextWorldQuality`, the one a ride's loop calls, from the state
 * a ride starts in.
 */

import { describe, expect, it } from 'vitest';

import { forbiddenInTheTree, plantedOver, seamViolations } from './cannot-reach-trainer-testing';
import {
  FIRST_CLIMB_WAIT_MS,
  LATE_BLOCKS_IN_WINDOW,
  LATE_BLOCK_FRAMES,
  LATE_FRAMES_IN_WINDOW,
  LATE_FRAMES_WHEN_SMOOTH,
  LATE_WINDOW_FRAMES,
  LONGEST_CLIMB_WAIT_MS,
  MEAN_MS_WHEN_SMOOTH,
} from './late-frames';
import {
  ARRIVING_REALISTIC_QUALITY,
  FRAME_MS_REDUCE_ABOVE,
  INITIAL_QUALITY,
  QUALITY_LADDER,
  REALISTIC_FLOOR,
  REALISTIC_LADDER,
  SUSTAINED_SAMPLES,
  nextQuality,
  nextWorldQuality,
  realisticWorldArrived,
  worldRung,
  type QualityState,
  type StepRule,
  type WorldQualityState,
} from './quality';

const VSYNC = 1000 / 60;

/** `seconds` of frames, each asked for by its place in the series. */
function seconds(length: number, frameAt: (at: number) => number): number[] {
  const out: number[] = [];
  for (let ms = 0, at = 0; ms < length * 1000; at += 1) {
    const frame = frameAt(at);
    out.push(frame);
    ms += frame;
  }
  return out;
}

/** The heavy stretch's shape: 36 to 38 a second, one frame in ten late, some for six refreshes. */
const heavy = (at: number): number => {
  const place = at % 30;
  if (place === 7) return 6 * VSYNC;
  if (place === 16 || place === 25) return 3 * VSYNC;
  return place % 3 === 0 ? 2 * VSYNC : VSYNC;
};
/** The dense town's: 52 to 55 a second, a frame in ten at 30, one in 160 late. */
const town = (at: number): number => {
  if (at % 160 === 80) return 3 * VSYNC;
  return at % 10 === 0 ? 2 * VSYNC : VSYNC;
};
const smooth = (): number => VSYNC;
/**
 * The whole loop's, away from its heavy stretch: the town's frames, and every
 * 45 seconds a burst of eight late ones inside three seconds. One in a hundred
 * late over all, and never a minute without a window that is not smooth.
 */
const loop = (at: number): number => {
  const place = (at % 2450) - 1200;
  return place >= 0 && place < 160 && place % 20 === 10 ? 3 * VSYNC : town(at);
};
/** The bare heavy stretch's: one frame in 33 late, but for ten seconds or so in each minute. */
const bare = (at: number): number =>
  at % 3300 < 2700 && at % 33 === 16 ? 3 * VSYNC : at % 5 === 0 ? 2 * VSYNC : VSYNC;

interface Move {
  readonly at: number;
  readonly from: number;
  readonly to: number;
  readonly rule: StepRule | undefined;
}

/** Rides a series from a ride's own start, and says every move the ladder made. */
function ride(
  frames: Iterable<number>,
  from: WorldQualityState = realisticWorldArrived(ARRIVING_REALISTIC_QUALITY),
): { readonly moves: readonly Move[]; readonly state: WorldQualityState } {
  let state = from;
  let ms = 0;
  const moves: Move[] = [];
  for (const frameMs of frames) {
    ms += frameMs;
    const next = nextWorldQuality(state, { frameMs });
    if (next.quality.level !== state.quality.level || next.realistic !== state.realistic) {
      moves.push({
        at: ms / 1000,
        from: state.quality.level,
        to: next.quality.level,
        rule: next.steppedBy,
      });
    }
    state = next;
  }
  return { moves, state };
}

/** The moves of a ride on a device that draws `top` on the top rung and `below` on every rung under it. */
function rideDevice(
  length: number,
  top: (at: number, second: number) => number,
  below: (at: number, second: number) => number,
): readonly Move[] {
  let state = realisticWorldArrived(ARRIVING_REALISTIC_QUALITY);
  let ms = 0;
  const moves: Move[] = [];
  for (let at = 0; ms < length * 1000; at += 1) {
    const frameMs = (state.quality.level === 0 ? top : below)(at, ms / 1000);
    ms += frameMs;
    const next = nextWorldQuality(state, { frameMs });
    const [from, to] = [state.quality.level, next.quality.level];
    if (from !== to) moves.push({ at: ms / 1000, from, to, rule: next.steppedBy });
    state = next;
  }
  return moves;
}

describe('a ride that stutters steps down — #4933', () => {
  it('has series with the shapes that were measured', () => {
    const share = (frames: readonly number[]): number =>
      frames.filter((ms) => ms > FRAME_MS_REDUCE_ABOVE).length / frames.length;
    const mean = (frames: readonly number[]): number =>
      frames.reduce((sum, ms) => sum + ms, 0) / frames.length;
    const stretch = seconds(60, heavy);
    expect(share(stretch)).toBeCloseTo(0.1, 2);
    expect(mean(stretch)).toBeLessThan(FRAME_MS_REDUCE_ABOVE);
    expect(1000 / mean(stretch)).toBeGreaterThan(35);
    expect(1000 / mean(stretch)).toBeLessThan(41);
    expect(share(seconds(60, town))).toBeCloseTo(1 / 160, 3);
    expect(share(seconds(660, loop))).toBeCloseTo(0.01, 2);
    expect(share(seconds(660, bare))).toBeGreaterThan(0.02);
    expect(share(seconds(660, bare))).toBeLessThan(0.03);
  });

  it('softens the picture within a few seconds of riding into the heavy stretch, and one rung only', () => {
    const before = seconds(100, town);
    const { moves } = ride([...before, ...seconds(8, heavy)]);
    const entered = before.reduce((sum, ms) => sum + ms, 0) / 1000;
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ from: 0, to: 1, rule: 'late-share' });
    expect((moves[0]?.at ?? Infinity) - entered).toBeLessThan(6);
  });

  it('never would on the slow run alone: the same minutes leave the stylised ladder, which has only that, where it was', () => {
    let state: QualityState = INITIAL_QUALITY;
    for (const frameMs of seconds(120, heavy)) state = nextQuality(state, { frameMs });
    expect(state.level).toBe(0);
    const stylised = ride(seconds(120, heavy), { realistic: false, quality: INITIAL_QUALITY });
    expect(stylised.moves).toEqual([]);
    expect(worldRung(stylised.state)).toBe(QUALITY_LADDER[0]);
  });

  it('gives up no tree, building or light at that step: the same rung drawn softer, and the camera’s work', () => {
    const { state } = ride(seconds(12, heavy));
    const top = REALISTIC_LADDER[0];
    const drawn = worldRung(state);
    expect(state.quality.level).toBe(1);
    expect(drawn.renderScale).toBeLessThan(top?.renderScale ?? 0);
    expect({
      ...drawn,
      renderScale: top?.renderScale,
      capture: true,
      presence: true,
      label: top?.label,
    }).toEqual(top);
  });

  it('goes on down one rung at a time while the frames stay late, a whole window apart, and holds the last realistic one', () => {
    const { moves, state } = ride(seconds(180, heavy));
    expect(moves.map(({ from, to, rule }) => [from, to, rule])).toEqual(
      REALISTIC_LADDER.slice(1).map((_, at) => [at, at + 1, 'late-share']),
    );
    const window = seconds(60, heavy)
      .slice(0, LATE_WINDOW_FRAMES)
      .reduce((sum, ms) => sum + ms, 0);
    moves.slice(1).forEach((move, at) => {
      expect(move.at - (moves[at]?.at ?? 0)).toBeGreaterThan((window / 1000) * 0.95);
    });
    // The rider chose this world, and a stutter does not take them out of it.
    expect(state.realistic).toBe(true);
    expect(worldRung(state)).toBe(REALISTIC_FLOOR);
  });

  it('steps on the slow run as it did, thirty frames, and leaves the realistic world on that alone', () => {
    const start = realisticWorldArrived(ARRIVING_REALISTIC_QUALITY);
    const slow = (count: number): number[] => Array.from({ length: count }, () => 60);
    const once = ride(slow(SUSTAINED_SAMPLES * 2), start);
    expect(once.moves.map(({ to, rule }) => [to, rule])).toEqual([[1, 'slow-run']]);
    const left = ride(slow(SUSTAINED_SAMPLES * (REALISTIC_LADDER.length + 1)), start);
    expect(left.state).toEqual({ realistic: false, quality: INITIAL_QUALITY });
  });

  it('starts the count again after a slow-run step, so the frames that made it make no second one', () => {
    // A late frame in each of the window's last four blocks, too few to step on.
    const before = Array.from({ length: LATE_WINDOW_FRAMES }, (_, at) =>
      at >= LATE_WINDOW_FRAMES - 4 * LATE_BLOCK_FRAMES && at % LATE_BLOCK_FRAMES === 9 ? 50 : VSYNC,
    );
    // Slow for the thirty that step it down, and for one frame fewer than thirty again.
    const slow = Array.from({ length: 2 * SUSTAINED_SAMPLES - 1 }, () => 60);
    const after = Array.from({ length: LATE_WINDOW_FRAMES }, () => VSYNC);
    // Non-vacuity: uncut, those late frames are over both of the share's marks.
    expect(SUSTAINED_SAMPLES).toBe(LATE_BLOCK_FRAMES);
    expect(4 + 2).toBeGreaterThanOrEqual(LATE_BLOCKS_IN_WINDOW);
    expect(slow.length).toBeGreaterThan(LATE_FRAMES_IN_WINDOW);
    const start: WorldQualityState = { realistic: true, quality: INITIAL_QUALITY };
    const { moves } = ride([...before, ...slow, ...after], start);
    expect(moves.map(({ to, rule }) => [to, rule])).toEqual([[1, 'slow-run']]);
  });

  it('leaves the slow run alone on the last rung, where a stutter has no rung to give up', () => {
    // Nine blocks of stutter and half a one, then a slow run across the window's end.
    const stutter = Array.from({ length: LATE_WINDOW_FRAMES - LATE_BLOCK_FRAMES / 2 }, (_, at) =>
      at % 15 === 7 ? 50 : VSYNC,
    );
    const slow = Array.from({ length: SUSTAINED_SAMPLES }, () => 60);
    const last = REALISTIC_LADDER.length - 1;
    const from = (level: number): WorldQualityState => ({
      realistic: true,
      quality: { ...INITIAL_QUALITY, level: level as QualityState['level'] },
    });
    // Non-vacuity: a rung higher, the window's end is a step for the stutter.
    expect(ride([...stutter, ...slow], from(last - 1)).moves).toMatchObject([
      { to: last, rule: 'late-share' },
    ]);
    // On the last one the thirtieth slow frame leaves the world, and not one later.
    expect(ride([...stutter, ...slow.slice(1)], from(last)).state.realistic).toBe(true);
    expect(ride([...stutter, ...slow], from(last)).state.realistic).toBe(false);
  });

  it('counts exactly its limit: one late frame fewer, or one block fewer, and it does not step', () => {
    /** One window, `late` late frames dealt over `blocks` of its blocks. */
    const window = (late: number, blocks: number): number[] => {
      const frames = Array.from({ length: LATE_WINDOW_FRAMES }, () => VSYNC);
      for (let at = 0; at < late; at += 1) {
        frames[(at % blocks) * LATE_BLOCK_FRAMES + 2 * Math.floor(at / blocks)] = 50;
      }
      return frames;
    };
    const fed = (late: number, blocks: number): number =>
      ride(window(late, blocks), { realistic: true, quality: INITIAL_QUALITY }).moves.length;
    expect(fed(LATE_FRAMES_IN_WINDOW, LATE_BLOCKS_IN_WINDOW)).toBe(1);
    expect(fed(LATE_FRAMES_IN_WINDOW - 1, LATE_BLOCKS_IN_WINDOW)).toBe(0);
    expect(fed(LATE_FRAMES_IN_WINDOW, LATE_BLOCKS_IN_WINDOW - 1)).toBe(0);
  });
});

describe('what does not step it down — #4933', () => {
  it('not the dense town, for twenty minutes', () => {
    const { moves } = ride(seconds(1200, town));
    expect(moves).toEqual([]);
  });

  it('not one long frame alone, however long', () => {
    for (const long of [120, 400, 990]) {
      const { moves } = ride([...seconds(30, smooth), long, ...seconds(30, smooth)]);
      expect(moves, String(long)).toEqual([]);
    }
  });

  it('not a loading hitch: a second and a half of late frames together, in a ride that is otherwise the town', () => {
    const hitch = Array.from({ length: SUSTAINED_SAMPLES - 1 }, () => 50);
    // Non-vacuity: enough late frames for the share, were they spread out.
    expect(hitch.length).toBeGreaterThan(LATE_FRAMES_IN_WINDOW);
    const { moves } = ride([...seconds(30, town), ...hitch, ...seconds(30, town)]);
    expect(moves).toEqual([]);
  });

  it('not the first seconds of a ride, half their frames late', () => {
    const start = seconds(3, (at) => (at % 2 === 0 ? 3 * VSYNC : VSYNC));
    expect(start.filter((ms) => ms > FRAME_MS_REDUCE_ABOVE).length).toBeGreaterThan(
      LATE_FRAMES_IN_WINDOW,
    );
    const { moves } = ride([...start, ...seconds(60, town)]);
    expect(moves).toEqual([]);
  });

  it('not a return from the background, nor the late frames either side of it added together', () => {
    // Four blocks of stutter, the app put away for a while, and four more.
    const some = Array.from({ length: LATE_BLOCK_FRAMES * 4 }, (_, at) => heavy(at));
    const { moves } = ride([
      ...seconds(30, smooth),
      ...some,
      95_000,
      ...some,
      ...seconds(60, smooth),
    ]);
    expect(moves).toEqual([]);
    // The control: the same frames without the gap are a stutter.
    const together = ride([...seconds(30, smooth), ...some, ...some, ...seconds(8, smooth)]);
    expect(together.moves).toHaveLength(1);
  });
});

describe('a ride gets its quality back, and does not swing — #4933', () => {
  it('climbs after the heavy stretch, a rung at a time and a minute or more apart, to the top', () => {
    const { moves, state } = ride([
      ...seconds(30, town),
      ...seconds(20, heavy),
      ...seconds(300, town),
    ]);
    const downs = moves.filter((move) => move.to > move.from);
    const ups = moves.filter((move) => move.to < move.from);
    expect(downs.length).toBeGreaterThan(0);
    expect(ups).toHaveLength(downs.length);
    expect(ups.every((move) => move.from - move.to === 1 && move.rule === undefined)).toBe(true);
    expect(state.quality.level).toBe(0);
    ups.forEach((move) => {
      const before = moves[moves.indexOf(move) - 1];
      expect(move.at - (before?.at ?? 0)).toBeGreaterThan(FIRST_CLIMB_WAIT_MS / 1000);
    });
  });

  it('asks for room: frames that are never late but miss every other refresh are no reason to climb', () => {
    const down = ride(seconds(12, heavy)).state;
    expect(down.quality.level).toBe(1);
    // 25 ms a frame, a little under the heavy stretch's mean, and none late.
    const held = ride(
      seconds(300, (at) => (at % 2 === 0 ? VSYNC : 2 * VSYNC)),
      down,
    );
    expect(held.moves).toEqual([]);
    // And a 50 Hz display, whose every frame is 20 ms, does climb.
    expect(MEAN_MS_WHEN_SMOOTH).toBeGreaterThan(20);
    expect(
      ride(
        seconds(70, () => 20),
        down,
      ).moves.map(({ to }) => to),
    ).toEqual([0]);
  });

  it('climbs on the rest of the loop, whose bursts of late frames never leave a whole minute smooth', () => {
    const before = seconds(20, heavy);
    const entered = before.reduce((sum, ms) => sum + ms, 0) / 1000;
    const { moves, state } = ride([...before, ...seconds(660, loop)]);
    const downs = moves.filter((move) => move.to > move.from);
    const ups = moves.filter((move) => move.to < move.from);
    // Non-vacuity: it had more than one rung to give back, and the loop itself takes none.
    expect(downs.length).toBeGreaterThan(1);
    expect(downs.every((move) => move.at < entered + 1)).toBe(true);
    expect(ups).toHaveLength(downs.length);
    expect(state.quality.level).toBe(0);
    expect((ups[0]?.at ?? Infinity) - entered).toBeLessThan(150);
    // Non-vacuity: the loop's bursts are what a minute without a break would refuse.
    const frames = seconds(660, loop);
    const late = frames.map((ms) => (ms > FRAME_MS_REDUCE_ABOVE ? 1 : 0));
    let longest = 0;
    let run = 0;
    for (let at = LATE_WINDOW_FRAMES; at <= frames.length; at += LATE_BLOCK_FRAMES) {
      const count = late
        .slice(at - LATE_WINDOW_FRAMES, at)
        .reduce<number>((sum, one) => sum + one, 0);
      run =
        count > LATE_FRAMES_WHEN_SMOOTH
          ? 0
          : run + frames.slice(at - LATE_BLOCK_FRAMES, at).reduce((sum, ms) => sum + ms, 0);
      longest = Math.max(longest, run);
    }
    expect(longest).toBeGreaterThan(0);
    expect(longest).toBeLessThan(FIRST_CLIMB_WAIT_MS);
  });

  it('climbs at 46 frames a second with one frame in sixty late, as the runs that never step down are drawn', () => {
    const fair = seconds(120, (at) => {
      if (at % 60 === 30) return 3 * VSYNC;
      return at % 15 < 4 ? 2 * VSYNC : VSYNC;
    });
    const window = fair.slice(0, LATE_WINDOW_FRAMES);
    expect(window.filter((ms) => ms > FRAME_MS_REDUCE_ABOVE)).toHaveLength(5);
    expect(window.reduce((sum, ms) => sum + ms, 0) / window.length).toBeGreaterThan(21.2);
    expect(ride(fair, ride(seconds(12, heavy)).state).moves.map(({ to }) => to)).toEqual([0]);
  });

  it('does not climb where the ride is rough for most of each minute, however long it goes on', () => {
    // Ten smooth seconds first, so no late frame of the heavy stretch is still in the window.
    const down = ride([...seconds(12, heavy), ...seconds(10, smooth)]).state;
    expect(down.quality.level).toBe(1);
    expect(ride(seconds(1200, bare), down).moves).toEqual([]);
  });

  it('takes off for a burst what a smooth stretch of its length would have added, and no more', () => {
    const down = ride(seconds(12, heavy)).state;
    const climbedAt = (burst: number): number => {
      const late = Array.from({ length: burst }, () => 50);
      const { moves } = ride([...seconds(40, smooth), ...late, ...seconds(100, smooth)], down);
      expect(moves.map(({ to }) => to)).toEqual([0]);
      return moves[0]?.at ?? Infinity;
    };
    const window = (LATE_WINDOW_FRAMES * VSYNC) / 1000;
    // Few enough late frames for a smooth window cost nothing.
    const without = climbedAt(LATE_FRAMES_WHEN_SMOOTH);
    expect(without).toBeLessThan(FIRST_CLIMB_WAIT_MS / 1000 + window + 1);
    // One more, and the window's own length is lost twice: not added, and taken off.
    const cost = climbedAt(LATE_FRAMES_WHEN_SMOOTH + 1) - without;
    expect(cost).toBeGreaterThan(2 * window - 1);
    expect(cost).toBeLessThan(2 * window + 1.5);
  });

  it('starts the minute again after a return from the background, whose length is no part of it', () => {
    const down = ride(seconds(12, heavy)).state;
    const { moves } = ride([...seconds(50, smooth), 90_000, ...seconds(50, smooth)], down);
    expect(moves).toEqual([]);
  });

  it('steps down and up less and less often on a ride whose top rung never holds, and never twice in a minute', () => {
    const moves = rideDevice(3600, heavy, smooth);
    const ups = moves.filter((move) => move.to < move.from).map((move) => move.at);
    // An hour: 1, 2, 4 and then 8 minutes apart, so a handful and not sixty.
    expect(ups.length).toBeGreaterThan(5);
    expect(ups.length).toBeLessThan(12);
    const gaps = ups.slice(1).map((at, index) => at - (ups[index] ?? 0));
    for (const gap of gaps) expect(gap).toBeGreaterThan(FIRST_CLIMB_WAIT_MS / 1000);
    expect(gaps[0]).toBeGreaterThan((2 * FIRST_CLIMB_WAIT_MS) / 1000);
    expect(Math.max(...gaps)).toBeGreaterThan(LONGEST_CLIMB_WAIT_MS / 1000);
    expect(Math.max(...gaps)).toBeLessThan((LONGEST_CLIMB_WAIT_MS / 1000) * 1.1);
    // It never went further than the rung that was smooth.
    expect(Math.max(...moves.map((move) => move.to))).toBe(1);
  });

  /** Uneven, never a step: nine late frames in every 300, so no window of it is smooth. */
  const uneven = (at: number): number => (at % 33 === 16 ? 3 * VSYNC : town(at));
  /** How long the next climb takes, smooth, after one that `then` was ridden on until it was lost. */
  const nextClimbAfter = (then: readonly number[]): number => {
    const top = ride([...seconds(12, heavy), ...seconds(70, smooth)]);
    expect(top.moves.map(({ to }) => to)).toEqual([1, 0]);
    let { state } = top;
    for (const frameMs of then) {
      if (state.quality.level === 0) state = nextWorldQuality(state, { frameMs });
    }
    expect(state.quality.level).toBe(1);
    const again = ride(seconds(150, smooth), state);
    expect(again.moves.map(({ to }) => to)).toEqual([0]);
    return again.moves[0]?.at ?? Infinity;
  };

  it('does not call a climb held for the time it lasted: a climb is kept by smooth riding, as it is earned', () => {
    // Ninety seconds on the top rung, longer than the minute waited for, and few of them smooth.
    const lasted = [...seconds(90, uneven), ...seconds(8, heavy)];
    expect(nextClimbAfter(lasted)).toBeGreaterThan((2 * FIRST_CLIMB_WAIT_MS) / 1000);
  });

  it('doubles the wait for a climb a slow run ended, as for one a stutter did', () => {
    const slow = Array.from({ length: SUSTAINED_SAMPLES }, () => 60);
    expect(nextClimbAfter([...seconds(50, smooth), ...slow])).toBeGreaterThan(
      (2 * FIRST_CLIMB_WAIT_MS) / 1000,
    );
  });

  it('keeps a climb that held as one, through a rough stretch or a return from the background after it', () => {
    const held = seconds(80, smooth);
    for (const [name, after] of [
      ['rough', seconds(90, uneven)],
      ['away', [90_000, ...seconds(10, smooth)]],
    ] as const) {
      const next = nextClimbAfter([...held, ...after, ...seconds(8, heavy)]);
      expect(next, name).toBeLessThan(75);
    }
  });

  /** After a climb that was lost to a stutter at once, so the next waits for two minutes; at rung `level`. */
  const lostOnce = (level: 1 | 3): WorldQualityState => {
    // Ten smooth seconds between two stutters, so each takes its own rung and no more.
    const { moves, state } = ride([
      ...seconds(9, heavy),
      ...seconds(10, smooth),
      ...seconds(9, heavy),
      ...seconds(70, smooth),
      ...seconds(9, heavy),
      ...seconds(10, smooth),
    ]);
    expect(moves.map(({ to }) => to)).toEqual([1, 2, 1, 2]);
    return { ...state, quality: { ...state.quality, level } };
  };

  it('waits a minute for a rung again, and not two, once a climb that waited for two has held', () => {
    const { moves } = ride(seconds(330, smooth), lostOnce(3));
    expect(moves.map(({ to }) => to)).toEqual([2, 1, 0]);
    const [first = 0, second = 0, third = Infinity] = moves.map(({ at }) => at);
    // Two minutes for the climb, and two more for it to hold.
    expect(first).toBeGreaterThan((2 * FIRST_CLIMB_WAIT_MS) / 1000 - 10);
    expect(second - first).toBeGreaterThan((2 * FIRST_CLIMB_WAIT_MS) / 1000);
    expect(third - second).toBeGreaterThan(FIRST_CLIMB_WAIT_MS / 1000);
    expect(third - second).toBeLessThan(75);
  });

  it('asks a climb that waited for two minutes to hold for two, not one', () => {
    // The climb after the lost one, itself lost after eighty smooth seconds.
    const { moves, state } = ride(
      [...seconds(125, smooth), ...seconds(77, smooth), ...seconds(8, heavy)],
      // One rung down, so the climb is to the top and none follows it.
      lostOnce(1),
    );
    expect(moves.map(({ to }) => to)).toEqual([0, 1]);
    const again = ride(seconds(260, smooth), state).moves;
    expect(again.map(({ to }) => to)).toEqual([0]);
    expect(again[0]?.at).toBeGreaterThan((4 * FIRST_CLIMB_WAIT_MS) / 1000);
  });

  it('gives a rung back on fewer and fewer laps of a loop that is never smooth long enough to keep it', () => {
    /** Under three minutes: ninety seconds fair, sixty uneven, and a stutter. */
    const lap = [...seconds(90, town), ...seconds(60, uneven), ...seconds(8, heavy)];
    let { state } = ride(seconds(20, heavy));
    const climbs: number[] = [];
    for (let at = 0; at < 9; at += 1) {
      const lapped = ride(lap, state);
      climbs.push(lapped.moves.filter((move) => move.to < move.from).length);
      state = lapped.state;
    }
    // Each climb outlasts a minute, and judged by the clock there was one on every lap.
    expect(climbs[0]).toBe(1);
    const all = climbs.reduce((sum, one) => sum + one, 0);
    expect(all).toBeGreaterThan(1);
    expect(all).toBeLessThan(4);
  });

  it('waits a minute again once a climb has held: an early heavy stretch does not cost a later one its quality', () => {
    // Heavy for the first five minutes and for ten seconds at the half hour.
    const heavyThen = (at: number, second: number): number =>
      second < 300 || (second > 1800 && second < 1810) ? heavy(at) : smooth();
    const moves = rideDevice(2100, heavyThen, smooth);
    const late = moves.filter((move) => move.at > 1800);
    expect(late.map(({ to }) => to)).toEqual([1, 0]);
    expect((late[1]?.at ?? 0) - (late[0]?.at ?? 0)).toBeLessThan(75);
  });
});

describe('an hour of riding, on a device that draws less work sooner — #4933', () => {
  const MINUTE = 60;

  /**
   * Rides `length` seconds of a device whose frames are the heavy stretch's
   * where `load` is over what the rung it is on has given up, and the town's
   * where it is not. A recording cannot do this: it never gets cheaper.
   */
  function rideLoaded(
    length: number,
    load: (second: number) => number,
  ): { readonly moves: readonly Move[]; readonly state: WorldQualityState } {
    let state = realisticWorldArrived(ARRIVING_REALISTIC_QUALITY);
    let ms = 0;
    const moves: Move[] = [];
    for (let at = 0; ms < length * 1000; at += 1) {
      const frameMs = (load(ms / 1000) > state.quality.level ? heavy : town)(at);
      ms += frameMs;
      const next = nextWorldQuality(state, { frameMs });
      const [from, to] = [state.quality.level, next.quality.level];
      if (from !== to) moves.push({ at: ms / 1000, from, to, rule: next.steppedBy });
      state = next;
    }
    return { moves, state };
  }

  it('gives up one rung at a time as a device gets hot, no more than it needs, and keeps the realistic world', () => {
    // Hotter by one rung every quarter of an hour, from the tenth minute on.
    const load = (second: number): number => Math.max(0, (second / MINUTE - 10) / 15 + 1e-6);
    const { moves, state } = rideLoaded(60 * MINUTE, load);
    expect(state.realistic).toBe(true);
    // At the end it needs the fourth, and it is on it, or back from trying the third.
    expect(Math.ceil(load(60 * MINUTE))).toBe(4);
    expect(state.quality.level).toBeGreaterThanOrEqual(3);
    for (const [index, { at, from, to, rule }] of moves.entries()) {
      expect(Math.abs(to - from)).toBe(1);
      // Sharpness, then scenery: never past the rung that is smooth at the time.
      expect(to).toBeLessThanOrEqual(Math.ceil(load(at)));
      if (to > from) expect(rule).toBe('late-share');
      else expect(at - (moves[index - 1]?.at ?? 0)).toBeGreaterThan(FIRST_CLIMB_WAIT_MS / 1000);
    }
    // Each new rung comes within seconds of being needed.
    for (const rung of [1, 2, 3, 4]) {
      const needed = (10 + 15 * (rung - 1)) * MINUTE;
      const first = moves.find(({ to }) => to === rung)?.at ?? Infinity;
      expect(first - needed, String(rung)).toBeGreaterThan(0);
      expect(first - needed, String(rung)).toBeLessThan(15);
    }
    // A handful of climbs tried and lost in the hour, and not one a minute.
    expect(moves.filter(({ to, from }) => to < from).length).toBeLessThan(12);
  });

  it('gives every rung back once the device has cooled', () => {
    const { moves, state } = rideLoaded(60 * MINUTE, (second) => (second < 20 * MINUTE ? 3 : 0));
    expect(Math.max(...moves.map(({ to }) => to))).toBe(3);
    expect(state.quality.level).toBe(0);
  });

  it('does not step for one long frame at every re-plan, ten seconds apart, for an hour', () => {
    const replans = seconds(60 * MINUTE, (at) => (at % 600 === 300 ? 250 : VSYNC));
    expect(replans.filter((ms) => ms === 250).length).toBeGreaterThan(300);
    expect(ride(replans).moves).toEqual([]);
  });

  it('does not step for a phone put away every two minutes, with late frames as it goes and as it comes back', () => {
    // Four blocks of stutter each side of the gap: together they would step it.
    const late = Array.from({ length: LATE_BLOCK_FRAMES * 4 }, (_, at) => heavy(at));
    const away = Array.from({ length: 20 }, () => [
      ...seconds(120, town),
      ...late,
      45_000,
      ...late,
    ]);
    expect(ride(away.flat()).moves).toEqual([]);
  });
});

describe('the ladder and the trainer — #4933', () => {
  const LADDER = 'apps/web/src/game/late-frames.ts';
  const ROOTS = [LADDER, 'apps/web/src/game/quality.ts'];

  it('reaches no module that commands a trainer, so a step changes the picture and nothing else', () => {
    expect(seamViolations(ROOTS, forbiddenInTheTree())).toEqual([]);
    // The control: an import planted in the ladder is found.
    const planted = plantedOver({
      [LADDER]:
        "import { createGradientSession } from './gradient';\nvoid createGradientSession;\n",
    });
    expect(seamViolations([LADDER], forbiddenInTheTree(), planted)).not.toEqual([]);
  });
});
