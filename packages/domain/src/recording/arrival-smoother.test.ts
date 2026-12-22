// SPDX-License-Identifier: Apache-2.0

/**
 * #4129: readings placed on their sensor's own clock rather than on the
 * instant the app received them.
 *
 * Every stream here is **synthetic**: a sensor notifying at a fixed period,
 * delivered after a delay drawn from a seeded generator. No ride, file or value
 * from a real recording is used (the issue's third criterion).
 *
 * The acceptance case drives the real recording session and the real
 * threshold estimate, and reads the result back out of `series()`, so what it
 * asserts is what a saved ride would hold and what the estimate would be given.
 */

import { describe, expect, it } from 'vitest';

import { estimateThreshold } from '../analysis/threshold-estimate';
import { seconds, unixSeconds, watts, type UnixSeconds, type Watts } from '../quantities';

import {
  createArrivalSmoother,
  DEFAULT_MAX_LAG_SECONDS,
  DEFAULT_RESET_AFTER_SECONDS,
} from './arrival-smoother';
import { createRecordingSession } from './session';

const T0 = 1_700_000_000;

/** A seeded generator in [0, 1), so every stream is the same on every run. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
}

interface Notification {
  /** When the sensor sent it, in seconds from `T0`. */
  readonly sent: number;
  /** When the app received it, in seconds from `T0`. */
  readonly arrived: number;
}

/**
 * A sensor notifying every `period` seconds for `count` notifications,
 * each delivered after a delay in `[0, maxDelay)`.
 *
 * A delay that varies by most of a second is what bunches two deliveries into
 * one second and leaves the next one empty: the shape #3831 read off the ride
 * of 2026-12-06. Deliveries stay in order, as a GATT link delivers them.
 */
function stream(options: {
  readonly seed: number;
  readonly count: number;
  readonly period?: number;
  readonly maxDelay?: number;
  /** Where in its second the sensor sends; drawn from the seed when absent. */
  readonly phase?: number;
  readonly lose?: (index: number) => boolean;
}): Notification[] {
  const random = generator(options.seed);
  const period = options.period ?? 1;
  const maxDelay = options.maxDelay ?? 0.95;
  const drawn = random();
  const phase = options.phase ?? drawn;
  const out: Notification[] = [];
  let previous = -Infinity;
  for (let index = 0; index < options.count; index += 1) {
    const sent = phase + index * period;
    const arrived = Math.max(previous, sent + random() * maxDelay);
    previous = arrived;
    if (options.lose?.(index) !== true) {
      out.push({ sent, arrived });
    }
  }
  return out;
}

function at(offset: number): UnixSeconds {
  return unixSeconds(T0 + offset);
}

/** A ramp: five minutes easy, then twenty one-minute steps of 20 W. */
const WARM_UP_SECONDS = 300;
const RAMP_SECONDS = 1_200;
function rampWatts(second: number): Watts {
  if (second < WARM_UP_SECONDS) {
    return watts(120);
  }
  return watts(150 + 20 * Math.floor((second - WARM_UP_SECONDS) / 60));
}

/**
 * Records the ramp through the real session, the readings stamped by `stamp`,
 * with the session's clock ticking every whole second as the ride controller
 * does. Returns the power the session holds.
 */
function recordRamp(
  notifications: readonly Notification[],
  stamp: (arrived: UnixSeconds) => UnixSeconds,
): readonly (Watts | undefined)[] {
  const session = createRecordingSession<{ power: Watts }>({
    id: 'ramp',
    sampleInterval: seconds(1),
  });
  session.start(at(0));
  let tick = 1;
  for (const notification of notifications) {
    while (tick <= notification.arrived) {
      session.advanceTo(at(tick));
      tick += 1;
    }
    const outcome = session.observe({
      channel: 'power',
      value: rampWatts(Math.floor(notification.sent)),
      at: stamp(at(notification.arrived)),
    });
    expect(outcome).toBe('recorded');
  }
  session.stop(at(tick));
  return session.series().channels.power ?? [];
}

function emptySeconds(power: readonly (Watts | undefined)[], from: number, to: number): number {
  let empty = 0;
  for (let second = from; second < to; second += 1) {
    if (power[second] === undefined) {
      empty += 1;
    }
  }
  return empty;
}

describe('a 1 Hz stream delivered late and bunched (#4129)', () => {
  const effortStartsAt = WARM_UP_SECONDS;
  const effortEndsAt = WARM_UP_SECONDS + RAMP_SECONDS;
  // Sent half way through each second, so that about half the deliveries
  // cross into the next one: two readings bunch into one second, and the
  // second after it is empty, about one time in four.
  const notifications = stream({ seed: 4129, count: effortEndsAt + 5, phase: 0.5 });

  it('leaves about one second in four empty when stamped on arrival, and the ramp is refused', () => {
    // The control: this is the defect, reproduced. Without it the case below
    // could pass against a stream that never had a hole.
    const power = recordRamp(notifications, (arrived) => arrived);
    const empty = emptySeconds(power, effortStartsAt, effortEndsAt);
    expect(empty / RAMP_SECONDS).toBeGreaterThan(0.2);
    expect(empty / RAMP_SECONDS).toBeLessThan(0.35);
    for (let minute = effortStartsAt; minute < effortEndsAt; minute += 60) {
      expect(emptySeconds(power, minute, minute + 60)).toBeGreaterThan(0);
    }
    const estimate = estimateThreshold('ramp', { power, effortStartsAt, effortEndsAt });
    expect(estimate.kind).toBe('refused');
    expect(estimate.kind === 'refused' && estimate.why).toBe('power-dropout');
  });

  it('leaves no second of the effort empty when placed on the sensor clock, and the ramp gives an estimate', () => {
    const smoother = createArrivalSmoother();
    const power = recordRamp(notifications, (arrived) => smoother.place('trainer/power', arrived));
    // Every minute of the effort whole, not merely one of them: no minute of
    // the ramp is refused for the delivery.
    for (let minute = effortStartsAt; minute < effortEndsAt; minute += 60) {
      expect(emptySeconds(power, minute, minute + 60), `minute from ${String(minute)} s`).toBe(0);
    }
    const estimate = estimateThreshold('ramp', { power, effortStartsAt, effortEndsAt });
    expect(estimate.kind).toBe('estimate');
    // The best minute is the last step's, 150 + 20 × 19 W, so each reading
    // stayed in its own step rather than being moved into a neighbouring one.
    expect(estimate.kind === 'estimate' && estimate.basis).toBe(530);
  });
});

describe('where a reading is placed', () => {
  it('never later than it arrived, never more than the maximum lag before, and always after the last', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      for (const period of [0.25, 0.5, 1, 1.02]) {
        const smoother = createArrivalSmoother();
        let previous = -Infinity;
        for (const { arrived } of stream({ seed, count: 600, period })) {
          const placed = smoother.place('sensor', at(arrived));
          expect(placed).toBeLessThanOrEqual(at(arrived));
          expect(placed).toBeGreaterThanOrEqual(at(arrived) - DEFAULT_MAX_LAG_SECONDS);
          expect(placed).toBeGreaterThanOrEqual(previous);
          previous = placed;
        }
      }
    }
  });

  it('stays close to when the sensor sent each reading', () => {
    // The clock is held to the earliest arrivals, so once it has a window of
    // them a reading lands just after it was sent: not before it, as a clock
    // that had sunk below the arrivals would put it, and not as late as the
    // delay that arrival stamping would have kept.
    for (let seed = 1; seed <= 20; seed += 1) {
      const smoother = createArrivalSmoother();
      stream({ seed, count: 900, maxDelay: 0.6 }).forEach(({ sent, arrived }, index) => {
        const offset = smoother.place('sensor', at(arrived)) - T0 - sent;
        if (index >= 128) {
          expect(Math.abs(offset), `seed ${String(seed)}, reading ${String(index)}`).toBeLessThan(
            0.2,
          );
        }
      });
    }
  });

  it('leaves fewer than one second in a hundred empty, wherever in its second the sensor sends', () => {
    let placedEmpty = 0;
    let arrivedEmpty = 0;
    let seconds = 0;
    for (let tenth = 0; tenth < 10; tenth += 1) {
      const smoother = createArrivalSmoother();
      const placed = new Set<number>();
      const arrived = new Set<number>();
      for (const notification of stream({ seed: 100 + tenth, count: 1_200, phase: tenth / 10 })) {
        arrived.add(Math.floor(notification.arrived));
        placed.add(Math.floor(smoother.place('sensor', at(notification.arrived)) - T0));
      }
      for (let second = 60; second < 1_190; second += 1) {
        seconds += 1;
        placedEmpty += placed.has(second) ? 0 : 1;
        arrivedEmpty += arrived.has(second) ? 0 : 1;
      }
    }
    expect(arrivedEmpty / seconds).toBeGreaterThan(0.1);
    expect(placedEmpty / seconds).toBeLessThan(0.01);
  });

  it('invents nothing: a notification lost on the way leaves its second empty', () => {
    const smoother = createArrivalSmoother();
    const lost = new Set([200, 400, 401]);
    const notifications = stream({ seed: 7, count: 600, phase: 0.5, lose: (i) => lost.has(i) });
    const power = recordRamp(notifications, (arrived) => smoother.place('sensor', arrived));
    // From the second minute, once the clock has a window of arrivals: the
    // seconds whose notification was lost are empty, and every other is not.
    for (let second = 64; second < 600; second += 1) {
      expect(power[second] === undefined, `second ${String(second)}`).toBe(lost.has(second));
    }
  });

  it('places the first reading of a source at its arrival', () => {
    const smoother = createArrivalSmoother();
    expect(smoother.place('sensor', at(12.34))).toBe(at(12.34));
  });

  it('keeps each source on its own clock', () => {
    // Two sensors at the same rate and different phases, interleaved. Placed
    // under one name they would be one stream at twice the rate.
    const smoother = createArrivalSmoother();
    const trainer = stream({ seed: 21, count: 300 });
    const strap = stream({ seed: 22, count: 300 });
    const alone = createArrivalSmoother();
    for (let index = 0; index < 300; index += 1) {
      const a = trainer[index];
      const b = strap[index];
      if (a === undefined || b === undefined) {
        throw new Error('streams are the same length');
      }
      smoother.place('strap', at(b.arrived));
      expect(smoother.place('trainer', at(a.arrived))).toBe(alone.place('trainer', at(a.arrived)));
    }
  });

  it('starts a source again after a silence, and after its clock steps back', () => {
    // A reconnect after a dropout, and a device clock corrected backwards: in
    // both, what came before says nothing about where the next reading
    // belongs, so the source carries on exactly as a new one would.
    for (const resumeAt of [600 + DEFAULT_RESET_AFTER_SECONDS + 0.5, 300]) {
      const smoother = createArrivalSmoother();
      for (const { arrived } of stream({ seed: 31, count: 600 })) {
        smoother.place('sensor', at(arrived));
      }
      const fresh = createArrivalSmoother();
      for (const { arrived } of stream({ seed: 32, count: 200 })) {
        const instant = at(resumeAt + arrived);
        expect(smoother.place('sensor', instant)).toBe(fresh.place('sensor', instant));
      }
    }
  });

  it('is arrival stamping exactly when the maximum lag is zero', () => {
    const smoother = createArrivalSmoother({ maxLagSeconds: 0 });
    for (const { arrived } of stream({ seed: 41, count: 200 })) {
      expect(smoother.place('sensor', at(arrived))).toBe(at(arrived));
    }
  });

  it('refuses an option it cannot honour', () => {
    expect(() => createArrivalSmoother({ maxLagSeconds: -1 })).toThrow(RangeError);
    expect(() => createArrivalSmoother({ maxLagSeconds: Number.NaN })).toThrow(RangeError);
    expect(() => createArrivalSmoother({ resetAfterSeconds: 0 })).toThrow(RangeError);
    expect(() => createArrivalSmoother({ resetAfterSeconds: Infinity })).toThrow(RangeError);
  });
});
