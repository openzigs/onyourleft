// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The frame cap, applied — #476. @see frame-pacer.ts
 */

import { describe, expect, it } from 'vitest';

import { FramePacer, INVALID_CAP_READ_AS, honouredCap, type PacedFrame } from './frame-pacer';
import {
  DISPLAY_RATE,
  FRAME_MS_REDUCE_ABOVE,
  FRAME_MS_RESTORE_BELOW,
  QUALITY_LADDER,
  SUSTAINED_SAMPLES,
} from './quality';

const VSYNC_MS = 1000 / 60;

/** `seconds` of a 60 Hz display under one cap, with a jitter of up to ±0.4 ms. */
function ride(
  cap: number,
  seconds: number,
  cost: (drawn: boolean) => number = () => 0,
): PacedFrame[] {
  const pacer = new FramePacer();
  const frames: PacedFrame[] = [];
  let at = 1_000;
  for (let vsync = 0; vsync < seconds * 60; vsync += 1) {
    const jitter = ((vsync * 7919) % 9) / 10 - 0.4;
    const frame = pacer.frame(at + jitter, cap);
    frames.push(frame);
    // A drawn frame that costs more than a vsync delays the next animation frame.
    at += Math.ceil(Math.max(VSYNC_MS, cost(frame.draw)) / VSYNC_MS) * VSYNC_MS;
  }
  return frames;
}

const drawn = (frames: readonly PacedFrame[]): number => frames.filter((each) => each.draw).length;

describe('the frame cap, applied — #476', () => {
  it('draws every animation frame at the display’s rate, and never more', () => {
    expect(drawn(ride(DISPLAY_RATE, 10))).toBe(600);
  });

  it('draws 30, 24 and 20 a second on a 60 Hz display', () => {
    expect(drawn(ride(30, 10))).toBe(300);
    // Carried forward from when each was due: two and three vsyncs alternate.
    // Measured from the last draw instead, this would be 200 — 20 fps.
    expect(drawn(ride(24, 10))).toBeGreaterThanOrEqual(239);
    expect(drawn(ride(24, 10))).toBeLessThanOrEqual(241);
    expect(drawn(ride(20, 10))).toBe(200);
  });

  it('draws what each rung of the ladder caps it at, and each capped rung draws fewer', () => {
    // #482: the top two rungs both draw at the display's rate.
    const counts = QUALITY_LADDER.map((rung) => drawn(ride(rung.frameCap, 10)));
    expect(counts).toEqual([600, 600, 300, expect.any(Number) as number, 200]);
    for (let level = 2; level < counts.length; level += 1) {
      expect(counts[level] ?? 0, QUALITY_LADDER[level]?.label).toBeLessThan(counts[level - 1] ?? 0);
    }
  });

  it('does not catch up with a burst after a stall', () => {
    const pacer = new FramePacer();
    expect(pacer.frame(0, 30).draw).toBe(true);
    expect(pacer.frame(33.4, 30).draw).toBe(true);
    // Half a second of nothing, then the display resumes.
    expect(pacer.frame(533.4, 30).draw).toBe(true);
    expect(pacer.frame(550, 30).draw).toBe(false);
    expect(pacer.frame(566.7, 30).draw).toBe(true);
  });

  it('follows a change of cap on the next frame', () => {
    const pacer = new FramePacer();
    let at = 0;
    const next = (cap: number): boolean => {
      at += VSYNC_MS;
      return pacer.frame(at, cap).draw;
    };
    expect([next(DISPLAY_RATE), next(DISPLAY_RATE), next(DISPLAY_RATE)]).toEqual([
      true,
      true,
      true,
    ]);
    expect([next(20), next(20), next(20), next(20)]).toEqual([true, false, false, true]);
    expect([next(DISPLAY_RATE), next(DISPLAY_RATE)]).toEqual([true, true]);
  });
});

/**
 * How many refreshes apart the drawn frames are, over `seconds` of a display
 * that refreshes every `refresh` ms.
 *
 * `start` is where between two refreshes the pacer's first frame falls, as a
 * share of one, and `wobble` how far each timestamp may be from its refresh:
 * 0.1 ms, which is what an animation frame's own was measured at. `whole`
 * rounds each timestamp down to a millisecond, which is what WebKit hands out.
 */
function spacing(
  cap: number,
  refresh: number,
  { seconds = 20, start = 0, wobble = 0.1, whole = false } = {},
): number[] {
  const pacer = new FramePacer();
  const stamp = (at: number): number => (whole ? Math.floor(at) : at);
  pacer.frame(stamp(1_000 - (1 - start) * refresh), cap);
  const gaps: number[] = [];
  let last: number | undefined;
  for (let index = 0; index * refresh < seconds * 1_000; index += 1) {
    const off = (((index * 7919) % 9) / 4 - 1) * wobble;
    if (!pacer.frame(stamp(1_000 + index * refresh + off), cap).draw) continue;
    if (last !== undefined) gaps.push(index - last);
    last = index;
  }
  return gaps;
}

/** The furthest any gap is from the one before it, in refreshes. */
const unevenness = (gaps: readonly number[]): number =>
  Math.max(...gaps.slice(1).map((gap, index) => Math.abs(gap - (gaps[index] ?? gap))));

const STARTS = Array.from({ length: 40 }, (_, index) => index / 40);

describe('the spacing of the frames drawn, not only their number — #4955', () => {
  it('draws every second refresh at 30 on a 60 Hz display, wherever the schedule starts', () => {
    for (const start of STARTS) {
      expect(new Set(spacing(30, VSYNC_MS, { start })), String(start)).toEqual(new Set([2]));
    }
  });

  it('never puts two gaps beside each other that differ by more than a refresh, at 60, 90 and 120 Hz', () => {
    for (const hertz of [60, 90, 120]) {
      for (const cap of [30, 24, 20]) {
        for (const start of STARTS) {
          const gaps = spacing(cap, 1_000 / hertz, { start });
          const named = `${String(cap)} on ${String(hertz)} Hz from ${String(start)}`;
          expect(unevenness(gaps), named).toBeLessThanOrEqual(1);
          // And the rate is still the cap's.
          const mean = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
          expect(Math.abs(mean - hertz / cap), named).toBeLessThan(0.02);
        }
      }
    }
  });

  it('draws 24 on a 60 Hz display two and three refreshes apart in turn', () => {
    const gaps = spacing(24, VSYNC_MS);
    gaps.slice(2).forEach((gap, index) => {
      expect(gap + (gaps[index + 1] ?? 0)).toBe(5);
    });
  });

  it('does not alternate on a display a little faster or slower than its rate', () => {
    // A minute each, so a display 0.01 Hz out would drift through the limit.
    for (const hertz of [59, 59.9, 59.94, 59.99, 60.01, 60.1, 60.3, 61]) {
      const even = (cap: number, rate: number): Set<number> =>
        new Set(spacing(cap, 1_000 / rate, { seconds: 60, start: 0.5 }));
      expect(even(30, hertz), String(hertz)).toEqual(new Set([2]));
      expect(even(20, hertz), String(hertz)).toEqual(new Set([3]));
      expect(even(24, hertz * 2), String(hertz * 2)).toEqual(new Set([5]));
      expect(even(20, hertz * 2), String(hertz * 2)).toEqual(new Set([6]));
      const uneven = spacing(24, 1_000 / hertz, { seconds: 60, start: 0.5 });
      expect(unevenness(uneven), String(hertz)).toBeLessThanOrEqual(1);
    }
  });

  it('is as even where timestamps are whole milliseconds, as WebKit’s are', () => {
    // A 60 Hz refresh is then gaps of 16 and 17 ms, and only their mean is it.
    for (const hertz of [59.94, 60, 60.05]) {
      for (const [cap, rate, apart] of [
        [30, hertz, 2],
        [20, hertz, 3],
        [30, hertz * 2, 4],
        [24, hertz * 2, 5],
        [20, hertz * 2, 6],
      ] as const) {
        for (const start of [0, 0.25, 0.5, 0.75]) {
          const gaps = spacing(cap, 1_000 / rate, { start, whole: true });
          const named = `${String(cap)} on ${String(rate)} Hz from ${String(start)}`;
          expect(new Set(gaps), named).toEqual(new Set([apart]));
        }
      }
    }
  });

  it('is even again at once after a frame that held the display up', () => {
    const pacer = new FramePacer();
    const drawnOn: number[] = [];
    for (let refresh = 0; refresh < 60; refresh += 1) {
      // The frame drawn on refresh 30 keeps the next two from arriving.
      if (refresh === 31 || refresh === 32) continue;
      if (pacer.frame(refresh * VSYNC_MS, 30).draw) drawnOn.push(refresh);
    }
    const gaps = drawnOn.slice(1).map((refresh, index) => refresh - (drawnOn[index] ?? 0));
    expect(gaps.filter((gap) => gap !== 2)).toEqual([3]);
  });

  it('draws no burst after a stall at 24 on a 60 Hz display either', () => {
    const pacer = new FramePacer();
    const drawnOn: number[] = [];
    for (let refresh = 0; refresh < 120; refresh += 1) {
      // Half a second in which no animation frame arrives.
      if (refresh > 30 && refresh < 60) continue;
      if (pacer.frame(refresh * VSYNC_MS, 24).draw) drawnOn.push(refresh);
    }
    const after = drawnOn.filter((refresh) => refresh >= 60);
    const gaps = after.slice(1).map((refresh, index) => refresh - (after[index] ?? 0));
    expect(new Set(gaps)).toEqual(new Set([2, 3]));
  });

  it('follows a display that changes its rate during the ride', () => {
    const pacer = new FramePacer();
    let at = 0;
    const drawnAt = (refresh: number, count: number): number[] => {
      const times: number[] = [];
      for (let index = 0; index < count; index += 1) {
        at += refresh;
        if (pacer.frame(at, 30).draw) times.push(at);
      }
      return times
        .slice(1)
        .map((time, index) => Math.round((time - (times[index] ?? 0)) / refresh));
    };
    expect(new Set(drawnAt(1_000 / 60, 120))).toEqual(new Set([2]));
    // Within a second of the change, and for good.
    expect(new Set(drawnAt(1_000 / 120, 240).slice(30))).toEqual(new Set([4]));
    expect(new Set(drawnAt(1_000 / 60, 120).slice(30))).toEqual(new Set([2]));
  });
});

describe('what the ladder is told under a cap — #476', () => {
  it('reports nothing after a skipped frame, so a skipped frame never reads as a fast one', () => {
    const frames = ride(30, 2);
    frames.forEach((frame, index) => {
      const previous = frames[index - 1];
      if (previous === undefined || !previous.draw) expect(frame.frameMs).toBeUndefined();
      else expect(frame.frameMs).toBeDefined();
    });
  });

  it('reads a cheap frame as cheap under every cap, not as the cap itself', () => {
    // 20 fps is 50 ms between drawn frames — over the reduce threshold. What is
    // sampled is the gap that FOLLOWS a drawn frame, which is a vsync.
    for (const cap of [DISPLAY_RATE, 30, 24, 20]) {
      const samples = ride(cap, 2)
        .map((frame) => frame.frameMs)
        .filter((ms): ms is number => ms !== undefined);
      expect(samples.length).toBeGreaterThan(30);
      expect(Math.max(...samples), String(cap)).toBeLessThan(FRAME_MS_RESTORE_BELOW);
    }
  });

  it('reads an expensive drawn frame as expensive under every cap', () => {
    // A drawn frame that holds the thread for 60 ms, whatever the cap.
    for (const cap of [DISPLAY_RATE, 30, 24, 20]) {
      const samples = ride(cap, 3, (drew) => (drew ? 60 : 0))
        .map((frame) => frame.frameMs)
        .filter((ms): ms is number => ms !== undefined);
      expect(samples.length).toBeGreaterThan(10);
      expect(Math.min(...samples), String(cap)).toBeGreaterThan(FRAME_MS_REDUCE_ABOVE);
    }
  });
});

describe('a cap that is not a frame rate fails closed — #482', () => {
  it('reads 0, a negative number, NaN and −∞ as the floor rung’s cap, not as uncapped', () => {
    // #481's review, finding 3: these all used to draw every animation frame.
    const floor = QUALITY_LADDER[QUALITY_LADDER.length - 1]?.frameCap;
    expect(INVALID_CAP_READ_AS).toBe(floor);
    expect(INVALID_CAP_READ_AS).toBe(20);
    for (const cap of [0, -0, -5, Number.NaN, Number.NEGATIVE_INFINITY]) {
      expect(honouredCap(cap), String(cap)).toBe(INVALID_CAP_READ_AS);
      expect(drawn(ride(cap, 10)), String(cap)).toBe(drawn(ride(INVALID_CAP_READ_AS, 10)));
    }
    expect(drawn(ride(Number.NaN, 10))).toBe(200);
  });

  it('leaves every cap that is a frame rate as it is', () => {
    expect(honouredCap(DISPLAY_RATE)).toBe(DISPLAY_RATE);
    for (const rung of QUALITY_LADDER) expect(honouredCap(rung.frameCap)).toBe(rung.frameCap);
    expect(honouredCap(0.5)).toBe(0.5);
  });

  it('rests on the ladder holding a finite cap at all, which is asserted rather than assumed — #485', () => {
    // ⚠️ #484's review, finding 2: "fails closed" is a property of this
    // ladder rather than of the expression. `Math.min()` over an empty list is
    // `Infinity`, and `Infinity` IS `DISPLAY_RATE` — so a ladder whose every
    // rung drew at the display's rate would make the invalid-cap fallback mean
    // "uncapped" and fail OPEN again, by the arithmetic that was meant to close
    // it. The top two rungs are already `DISPLAY_RATE` (#482); this is what
    // makes the day the last finite one leaves a red build rather than a hot
    // device drawing every frame.
    expect(Number.isFinite(INVALID_CAP_READ_AS)).toBe(true);
    expect(QUALITY_LADDER.some((rung) => Number.isFinite(rung.frameCap))).toBe(true);
    // And the fallback is not the thing it exists to avoid.
    expect(INVALID_CAP_READ_AS).not.toBe(DISPLAY_RATE);
  });
});

describe('how long the ladder takes to react, rung by rung — #482', () => {
  it('takes SUSTAINED_SAMPLES drawn frames, which is 0.5, 0.5, 1.0, 1.25 and 1.5 s on a 60 Hz display', () => {
    // #481's review, finding 2, and `quality.ts` §`SUSTAINED_SAMPLES` is the
    // decision: the window is a count of DRAWN frames, so it lengthens as the
    // cap falls. This pins the table written there.
    const seconds = QUALITY_LADDER.map((rung) => {
      const frames = ride(rung.frameCap, 5);
      let samples = 0;
      const vsyncs = frames.findIndex((frame) => {
        if (frame.frameMs !== undefined) samples += 1;
        return samples === SUSTAINED_SAMPLES;
      });
      return (vsyncs + 1) / 60;
    });
    const expected = [0.5, 0.5, 1.0, 1.25, 1.5];
    seconds.forEach((measured, level) => {
      // Within two vsyncs: the first sample needs a drawn frame before it.
      expect(
        Math.abs(measured - (expected[level] ?? 0)),
        QUALITY_LADDER[level]?.label,
      ).toBeLessThan(2.5 / 60);
    });
  });
});

describe('a ride held below its rung — #5006', () => {
  /** What each refresh of a held 60 Hz ride is told, over the gaps between its animation frames. */
  const told = (gaps: readonly number[], cap = DISPLAY_RATE, heldTo = 30): PacedFrame[] => {
    const pacer = new FramePacer();
    let at = 1_000;
    // Its first second, all on time, so the refresh is known.
    for (let index = 0; index < 60; index += 1) pacer.frame((at += VSYNC_MS), cap, heldTo);
    return gaps.map((refreshes) => pacer.frame((at += refreshes * VSYNC_MS), cap, heldTo));
  };
  const samples = (frames: readonly PacedFrame[]): (number | undefined)[] =>
    frames.map(({ frameMs }) =>
      frameMs === undefined ? undefined : Math.round(frameMs / VSYNC_MS),
    );

  it('is drawn at the lower of the two rates: 30 on a rung that asks for more, and the rung’s own 24 or 20', () => {
    const drawnAt = (cap: number, heldTo?: number): number => {
      const pacer = new FramePacer();
      let count = 0;
      for (let refresh = 0; refresh < 600; refresh += 1) {
        if (pacer.frame(1_000 + refresh * VSYNC_MS, cap, heldTo).draw) count += 1;
      }
      return count;
    };
    expect(drawnAt(DISPLAY_RATE, 30)).toBe(300);
    expect(drawnAt(60, 30)).toBe(300);
    for (const cap of [30, 24, 20]) expect(drawnAt(cap, 30), String(cap)).toBe(drawnAt(cap));
    expect(drawnAt(DISPLAY_RATE, DISPLAY_RATE)).toBe(600);
    // A cap that is not a frame rate is still the floor's, held or not.
    expect(drawnAt(Number.NaN, 30)).toBe(drawnAt(INVALID_CAP_READ_AS));
  });

  it('is told once a picture, when the next is drawn: how long the frame took, never the 33 ms it was held for', () => {
    const frames = told([1, 1, 1, 1]);
    expect(frames.map((each) => each.draw)).toEqual([true, false, true, false]);
    expect(samples(frames)).toEqual([1, undefined, 1, undefined]);
    // A frame that took both refreshes leaves none to skip, and says two.
    expect(samples(told([1, 2, 2]))).toEqual([1, 2, 2]);
    expect(frames[0]?.stoodMs).toBeCloseTo(2 * VSYNC_MS, 6);
  });

  it('is told a picture stood too long where the skipped refresh after it is the one that came late', () => {
    // Drawn, skipped on time, and the next picture a refresh late: three for the picture.
    const frames = told([1, 1, 2, 1, 1]);
    expect(frames.map((each) => each.draw)).toEqual([true, false, true, false, true]);
    expect(samples(frames)).toEqual([1, undefined, 3, undefined, 1]);
    expect(frames[2]?.frameMs).toBeGreaterThan(FRAME_MS_REDUCE_ABOVE);
  });

  it('is told a picture was late on a 90 Hz display, though it stood under 45 ms', () => {
    const refresh = 1_000 / 90;
    const pacer = new FramePacer();
    let at = 1_000;
    const next = (refreshes: number): PacedFrame =>
      pacer.frame((at += refreshes * refresh), DISPLAY_RATE, 30);
    for (let index = 0; index < 90; index += 1) next(1);
    // The 91st is drawn, every third being so from the first.
    expect(next(1).draw).toBe(true);
    // On time: three refreshes. Then four, the drawn frame's own gap two of them.
    expect([next(1), next(1), next(1)].map((each) => each.late)).toEqual([
      undefined,
      undefined,
      false,
    ]);
    expect(next(2).draw).toBe(false);
    const late = next(2);
    expect(late).toMatchObject({ draw: true, late: true });
    expect(late.frameMs).toBeCloseTo(4 * refresh, 6);
    expect(late.frameMs).toBeLessThan(FRAME_MS_REDUCE_ABOVE);
  });

  it('is told what it always was on a rung that is already as slow, and after a hold that has ended', () => {
    const gaps = [1, 1, 2, 1, 1, 3, 1];
    expect(told(gaps, 24, 30)).toEqual(told(gaps, 24, DISPLAY_RATE));
    expect(told(gaps, 30, 30)).toEqual(told(gaps, 30, DISPLAY_RATE));
    const pacer = new FramePacer();
    for (let index = 0; index < 60; index += 1) pacer.frame(index * VSYNC_MS, DISPLAY_RATE, 30);
    expect(pacer.frame(60 * VSYNC_MS, DISPLAY_RATE).draw).toBe(true);
    const next = pacer.frame(61 * VSYNC_MS, DISPLAY_RATE);
    expect(next.draw).toBe(true);
    expect(next.frameMs).toBeCloseTo(VSYNC_MS, 6);
    expect(next.stoodMs).toBeUndefined();
  });
});
