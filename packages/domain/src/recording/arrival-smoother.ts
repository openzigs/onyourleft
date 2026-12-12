// SPDX-License-Identifier: Apache-2.0

/**
 * Places each sensor reading on its sensor's own clock rather than on the
 * instant the app happened to receive it (#4129).
 *
 * ## Why arrival time leaves holes
 *
 * The recording session writes a reading to the slot of its own instant, last
 * write wins (`session.ts` §`observe`). A reading's instant is when the app
 * **received** the notification (`@onyourleft/sensors`' `MeasurementEnvelope.at`),
 * not when the sensor sent it. A sensor that notifies about once a second has
 * its notifications delivered late by varying amounts — a busy main thread, the
 * native bridge, the radio's connection interval — and two of them stamped
 * inside the same second leave the next second empty. With a delay that varies
 * by up to a second, about one second in four is empty: one minute of a ramp
 * test never has every second, and the threshold estimate refuses it (#3831).
 *
 * ## What this does
 *
 * Per source, it keeps a clock that ticks at the source's own period and is
 * held to the **earliest** arrivals. A delivery delay is never negative, so the
 * earliest arrivals are the ones closest to when the sensor really sent; a
 * notification that came in late is placed where its predecessor plus one
 * period says it belongs, and one that came in earlier than that re-anchors the
 * clock. The period is the mean interval over the last {@link WINDOW}
 * arrivals, which is close to exact because the delays telescope out of it;
 * a clock that has sat behind every arrival for a whole window is moved up to
 * the nearest of them.
 *
 * - **Nothing is invented.** One reading in is one reading out, at one instant;
 *   a slot no notification belongs to stays empty (owner decision D3, #3835).
 * - **Nothing moves forward.** A reading is placed at its arrival or earlier,
 *   so it can never reach a slot the timeline has not entered, and the
 *   session's future tolerance is not loosened by it.
 * - **Nothing moves far.** A reading is placed at most
 *   {@link DEFAULT_MAX_LAG_SECONDS} before it arrived, which is inside the
 *   session's late tolerance (`DEFAULT_LATE_TOLERANCE_SECONDS`), so a placed
 *   reading is never refused as `late` that an arrival-stamped one would not
 *   have been.
 * - **One source's instants only ever increase**, so two readings from it never
 *   share a slot unless they really were less than one slot apart.
 *
 * A source's first minute is placed close to its arrival: until the window
 * holds enough arrivals, the period is not known well enough to move a
 * reading by. A ride's warm-up covers it.
 *
 * There is no clock here, as in the rest of `recording/`: every instant is a
 * parameter, so the whole thing is a pure function of the arrivals it is shown.
 *
 * ## Why not the notification's own event-time counter
 *
 * The owner's ruling on #4129 allows either. A sub-second counter is in
 * Cycling Power's optional crank and wheel data only; FTMS Indoor Bike Data,
 * which a trainer's power, cadence and speed arrive on, carries at most an
 * optional elapsed time in whole seconds, and a heart-rate strap carries no
 * time at all — and the strap lost seconds on the same ride. An arrival
 * smoother covers every source the same way and needs nothing from the device.
 */

import { unixSeconds, type UnixSeconds } from '../quantities';

/**
 * The furthest before its arrival a reading may be placed, in seconds.
 *
 * One second: a delivery delay of up to a second is the shape #3831 measured,
 * and a lag any larger would let a reading cross more than one slot of a 1 Hz
 * grid. It is half the session's late tolerance, so a placed reading is still
 * in an open slot.
 */
export const DEFAULT_MAX_LAG_SECONDS = 1;

/**
 * How long a source may be silent before its clock starts again, in seconds.
 *
 * A sensor that went quiet for this long has dropped out, been reconnected or
 * been paused, and its old phase says nothing about its new one.
 */
export const DEFAULT_RESET_AFTER_SECONDS = 5;

/**
 * How many readings a source's period and its earliest arrivals are taken over.
 *
 * About a minute of a 1 Hz sensor. The period's error is the difference of two
 * delivery delays divided by this, so a longer window is a steadier clock; a
 * shorter one follows a sensor that changes its rate sooner. Chosen against a
 * simulated 1 Hz stream with a delay of up to a second (`arrival-smoother.test.ts`).
 */
const WINDOW = 64;

/** @see createArrivalSmoother */
export interface ArrivalSmootherOptions {
  /** @see DEFAULT_MAX_LAG_SECONDS */
  readonly maxLagSeconds?: number;
  /** @see DEFAULT_RESET_AFTER_SECONDS */
  readonly resetAfterSeconds?: number;
}

/** Places readings from several sources, each on its own clock. */
export interface ArrivalSmoother {
  /**
   * Where a reading that arrived at `at` from `source` belongs.
   *
   * `source` names one stream of notifications: one capability of one device.
   * Two streams under one name would be averaged into one period that is
   * neither's. Never later than `at`, never more than the maximum lag before it.
   */
  place(source: string, at: UnixSeconds): UnixSeconds;
}

interface SourceClock {
  /** The last arrivals, oldest first, at most {@link WINDOW} of them. */
  readonly arrivals: number[];
  /** How far before its arrival each of the last {@link WINDOW} readings was placed. */
  readonly lags: number[];
  /** Where the last reading was placed. */
  placed: number;
}

/**
 * Creates a smoother with no history. Every source's first reading is placed
 * at its arrival.
 *
 * @throws {RangeError} if an option is not a finite non-negative number.
 */
export function createArrivalSmoother(options: ArrivalSmootherOptions = {}): ArrivalSmoother {
  const maxLag = options.maxLagSeconds ?? DEFAULT_MAX_LAG_SECONDS;
  const resetAfter = options.resetAfterSeconds ?? DEFAULT_RESET_AFTER_SECONDS;
  if (!(Number.isFinite(maxLag) && maxLag >= 0)) {
    throw new RangeError('maxLagSeconds must be zero or more');
  }
  if (!(Number.isFinite(resetAfter) && resetAfter > 0)) {
    throw new RangeError('resetAfterSeconds must be positive');
  }

  const clocks = new Map<string, SourceClock>();

  return {
    place(source: string, at: UnixSeconds): UnixSeconds {
      const clock = clocks.get(source);
      const last = clock?.arrivals.at(-1);
      if (clock === undefined || last === undefined || at < last || at - last > resetAfter) {
        // First reading, a clock stepped backwards, or a source back from
        // silence: nothing before this says where it belongs.
        clocks.set(source, { arrivals: [at], lags: [0], placed: at });
        return at;
      }
      // The mean interval of the arrivals *before* this one. Leaving this
      // one's own delay out of it is what keeps the clock from following it.
      const period =
        clock.arrivals.length > 1
          ? (last - (clock.arrivals[0] ?? last)) / (clock.arrivals.length - 1)
          : at - last;
      const since = at - clock.placed;
      let placed: number = at;
      if (period > 0) {
        // One period after the last reading, or more if notifications were
        // lost on the way: the fewest that leave this one no further than the
        // maximum lag behind its arrival. Counting from the lag rather than
        // rounding `since / period` is what keeps one very late delivery from
        // reading as a lost notification and moving the clock a period ahead.
        const periods = Math.max(1, Math.ceil((since - maxLag) / period));
        // Sooner than the clock expected, it is placed at its arrival: that
        // delivery was quicker than the ones the clock was held to, so it is
        // the better anchor.
        placed = Math.min(at, clock.placed + periods * period);
      }
      clock.arrivals.push(at);
      if (clock.arrivals.length > WINDOW) {
        clock.arrivals.shift();
      }
      clock.lags.push(at - placed);
      if (clock.lags.length > WINDOW) {
        clock.lags.shift();
      }
      // The period is an estimate, and one that reads a little short lets the
      // clock sink below the earliest arrivals with nothing above to lift it:
      // a reading placed before its sensor sent it can take the slot before
      // its own. When no reading in a whole window was placed at its arrival,
      // the clock is moved up to the nearest of them.
      const behind = clock.lags.length === WINDOW ? Math.min(...clock.lags) : 0;
      if (behind > 0) {
        placed += behind;
        for (let index = 0; index < clock.lags.length; index += 1) {
          clock.lags[index] = (clock.lags[index] ?? behind) - behind;
        }
      }
      // Never after its arrival, which the arithmetic above already holds to
      // and floating point, on instants near 1.7e9, does not always.
      placed = Math.min(placed, at);
      clock.placed = placed;
      return unixSeconds(placed);
    },
  };
}
