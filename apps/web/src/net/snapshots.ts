// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Where the room has every rider now** — #782, and since #4957 one instant
 * for all of them.
 *
 * A room sends the whole field once a second (ADR 0037 D-4: fan-out at 1 Hz),
 * so between two frames nobody is told where anybody is. Every rider in the
 * newest frame, **this device's own included**, is carried forward along the
 * route from where that frame put them, at the speed it gave them, to the
 * instant asked for. `game/room-ride.ts` then draws each of the others as far
 * from this rider as the room has them, and smooths what a new frame corrects.
 *
 * ## ⚠️ What this replaced, and why — #4957
 *
 * Until then the others were drawn between the two frames either side of an
 * instant **a second and a half ago**, so that nobody was ever drawn where the
 * room had not put them. The rider themselves is drawn now, and the draft is
 * worked out from the newest frame. Looked at in a real room on 2026-12-26
 * (two browsers on one instance, 32 km/h, one 2 m behind the other): the rider
 * behind read *In the draft* on every frame, and the wheel they were on was
 * drawn 6 m BEHIND them on every frame. A gap between one rider drawn now and
 * another drawn a second and a half ago is a gap nobody has.
 *
 * ⚠️ **So a rider can be drawn, for up to a frame, where the room then says
 * they were not**: one who brakes is carried on at the speed they had. The next
 * frame says so, and the correction is eased and never backwards
 * (`game/room-ride.ts` §`EASE_MS`). They are carried along the ROUTE, so a
 * bend, a turnaround or the end of a loop is ridden and never cut.
 *
 * ## The room's clock, on this device
 *
 * A frame carries its `tick`, and the room ticks every `frameIntervalMs`, so a
 * frame describes the room's instant `tick × frameIntervalMs`. What this
 * device knows is when each frame ARRIVED; the difference is the offset
 * between the two clocks plus the network's delay. The smallest such
 * difference over the recent frames ({@link OFFSET_WINDOW_FRAMES}) is the
 * least-delayed frame's, and it is the offset used — so a frame that arrives
 * late is read as an OLDER frame, its riders carried that much further, and
 * never pulls the whole picture later with it.
 *
 * ## Nobody rides on alone
 *
 * Nobody is carried further than {@link CARRY_LIMIT_FRAMES} past the newest
 * frame: when the room goes quiet they stop, until it speaks again. A rider
 * whose own link drops is not that case: the room coasts them, and its frames
 * say so. Nor is a rider across a race's line, whom the room leaves where they
 * crossed with the speed they had: {@link SnapshotBuffer.stand}.
 */

import type { Frame } from '@onyourleft/protocol';

/**
 * How far past the newest frame a rider is carried, in frame intervals:
 * **2.5** — 2 500 ms at the default 1 Hz fan-out.
 *
 * One interval is the wait for the next frame; the second is for one frame that
 * never came; the half is room for the one after it to be late (spike 0007 §9
 * measured a fan-out wait of 274 ms median at 2 Hz ingest).
 *
 * ⚠️ Longer on purpose than the 1.5 the old delay was. At 1.5, one lost frame
 * stops everybody for half a second while this rider rides on, which at
 * 32 km/h puts a wheel 2 m ahead behind them: the very fault of #4957, and
 * `game/room-drawn-gap.test.ts` §"a lost frame" goes red on it.
 */
export const CARRY_LIMIT_FRAMES = 2.5;

/** How many recent frames the clock offset is the minimum of. */
export const OFFSET_WINDOW_FRAMES = 10;

/** One other rider, where to draw them. */
export interface DrawnRemoteRider {
  readonly riderId: number;
  /** Along the route, in metres — the room's odometer, never a coordinate. */
  readonly distanceMetres: number;
  readonly speedMetresPerSecond: number;
  /** `@onyourleft/protocol`'s flags, as the room last sent them. */
  readonly flags: number;
  /**
   * The share of their aerodynamic drag the room's draft removed on the tick
   * this describes, in percent (#787) — the room's word, never this client's.
   */
  readonly draftPercent: number;
}

interface HeldFrame {
  /** The room's instant this frame describes, in the room's milliseconds. */
  readonly roomMs: number;
  readonly riders: ReadonlyMap<number, DrawnRemoteRider>;
}

/** The newest frame a room sent, and where its riders are at any instant on this device. */
export class SnapshotBuffer {
  readonly #frameIntervalMs: number;
  #newest: HeldFrame | undefined;
  readonly #offsets: number[] = [];
  #standing: ReadonlySet<number> = new Set();

  constructor(frameIntervalMs: number) {
    this.#frameIntervalMs = frameIntervalMs;
  }

  /** How far past the newest frame anybody is carried, in milliseconds. @see CARRY_LIMIT_FRAMES */
  get carryLimitMs(): number {
    return this.#frameIntervalMs * CARRY_LIMIT_FRAMES;
  }

  /** A frame that arrived at `receivedAtMs` on this device's clock. */
  push(frame: Frame, receivedAtMs: number): void {
    const roomMs = frame.tick * this.#frameIntervalMs;
    // A frame that is not newer than the newest is a duplicate or a straggler.
    if (this.#newest !== undefined && roomMs <= this.#newest.roomMs) return;
    const riders = new Map<number, DrawnRemoteRider>();
    for (const rider of frame.riders) {
      riders.set(rider.riderId, {
        riderId: rider.riderId,
        distanceMetres: rider.decimetres / 10,
        speedMetresPerSecond: rider.centimetresPerSecond / 100,
        flags: rider.flags,
        draftPercent: rider.draftPercent,
      });
    }
    this.#newest = { roomMs, riders };
    this.#offsets.push(receivedAtMs - roomMs);
    if (this.#offsets.length > OFFSET_WINDOW_FRAMES) this.#offsets.shift();
  }

  /**
   * The riders the room has stopped riding: across a race's line, where a
   * frame goes on saying the distance and the speed they crossed at. They are
   * carried nowhere. The whole set each time, from the race's standings.
   */
  stand(riderIds: ReadonlySet<number>): void {
    this.#standing = riderIds;
  }

  /** The room's instant a local instant corresponds to, or `undefined` before the first frame. */
  roomTimeAt(localMs: number): number | undefined {
    if (this.#offsets.length === 0) return undefined;
    return localMs - Math.min(...this.#offsets);
  }

  /** The local instant a room instant corresponds to, or `undefined` before the first frame. */
  localTimeOf(roomMs: number): number | undefined {
    if (this.#offsets.length === 0) return undefined;
    return roomMs + Math.min(...this.#offsets);
  }

  /**
   * Every rider in the newest frame, where the room held them on that tick —
   * one instant for all of them (#787: what a draft is predicted from).
   */
  newestRiders(): readonly DrawnRemoteRider[] {
    return this.#newest === undefined ? [] : [...this.#newest.riders.values()];
  }

  /** The newest frame's entry for one rider, and the room's instant it describes. */
  newest(
    riderId: number,
  ): { readonly rider: DrawnRemoteRider; readonly roomMs: number } | undefined {
    const frame = this.#newest;
    const rider = frame?.riders.get(riderId);
    return frame === undefined || rider === undefined ? undefined : { rider, roomMs: frame.roomMs };
  }

  /**
   * Every rider in the newest frame, carried to `localMs`: no further than
   * {@link carryLimitMs}, and a rider who {@link stand}s nowhere.
   */
  at(localMs: number): readonly DrawnRemoteRider[] {
    const age = this.#ageAt(localMs);
    if (age === undefined) return [];
    return this.newestRiders().map((rider) => ({
      ...rider,
      distanceMetres: this.#carried(rider, age),
    }));
  }

  /**
   * Where {@link at} has `riderId` at `localMs`, in metres, while the room is
   * riding them as far as this device can tell: in the newest frame, not
   * {@link stand}ing, and that frame no older than anybody is carried.
   * `undefined` otherwise.
   */
  riddenTo(riderId: number, localMs: number): number | undefined {
    const age = this.#ageAt(localMs);
    const rider = this.#newest?.riders.get(riderId);
    if (age === undefined || rider === undefined) return undefined;
    if (age > this.carryLimitMs || this.#standing.has(riderId)) return undefined;
    return this.#carried(rider, age);
  }

  #carried(rider: DrawnRemoteRider, ageMs: number): number {
    if (this.#standing.has(rider.riderId)) return rider.distanceMetres;
    const seconds = Math.min(ageMs, this.carryLimitMs) / 1000;
    return rider.distanceMetres + rider.speedMetresPerSecond * seconds;
  }

  /** How long before `localMs` the newest frame's instant was; below nought for one still to come. */
  #ageAt(localMs: number): number | undefined {
    const room = this.roomTimeAt(localMs);
    return room === undefined || this.#newest === undefined
      ? undefined
      : room - this.#newest.roomMs;
  }
}
