// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The capture build's scripted group-ride room — #4937, for the demo film's
 * group ride (#4717): a room inside the page, held on no instance, whose other
 * riders are a scene's script ({@link CaptureRoomRider}). Nobody is in it, and
 * a group ride's room names nobody, so the HUD calls them by their seats.
 *
 * ## What is scripted, and what is the app's own
 *
 * The script says how far up or down the road from the rider each of the
 * others is, second by second, and from which second they are in the room. The
 * rest is what a room gives a rider: the capture's rider is ridden at the power
 * the ride reports, by the game's own simulation, and the draft on every one
 * of them is `@onyourleft/physics` §`fieldDraftFactors` over where they all
 * are, at the strength the rider set. So the *Draft* reading on the HUD is the
 * one those gaps give, and never a number somebody typed.
 *
 * ⚠️ **One thing is kinder than a real room.** A real one sends its riders once
 * a second, and the app carries them on between two frames and eases what the
 * next one corrects (`net/snapshots.ts`); this one has them at every instant,
 * so there is nothing to correct.
 *
 * ## ⚠️ In the capture build and no other
 *
 * {@link captureRoom} answers `undefined` before it reads anything in a build
 * whose Vite mode is not `capture-scene.ts` §`CAPTURE_MODE`, and the bundler
 * then drops the rest of this module. `tools/capture/capture-stays-out.ts`
 * fails a product build that carries {@link CAPTURE_ROOM_ID}, which the room
 * cannot do without. No request is made here, and nothing is sent: a capture
 * ride is a simulated ride, with no trainer and no recording.
 */

import { draftAtStrength, fieldDraftFactors, type RidingPosition } from '@onyourleft/physics';
import { kilograms, watts, type RouteProfile } from '@onyourleft/domain';
import { FRAME_INTERVAL_MS, REPORT_INTERVAL_MS } from '@onyourleft/protocol';

import { DEFAULT_RIDER_MASS_KILOGRAMS } from '../athlete/mass';
import type { RoomConnection, RoomJoin, RoomPort } from '../net/room-port';
import type { EnteredRoom, RoomsPort } from '../net/rooms-port';
import { eased } from './capture-film';
import {
  CAPTURE_MODE,
  type CaptureRoomRider,
  type CaptureRoomScene,
  type CaptureScene,
} from './capture-scene';
import { rideConditionsFor } from './rider';
import { GameSimulation } from './simulation';

/**
 * The room's id. Also the mark a build that carries this module is found by
 * (`tools/capture/capture-stays-out.ts` §`CAPTURE_ROOM_MARK`, which mirrors its start).
 */
export const CAPTURE_ROOM_ID = 'oyl-capture-room:ride';

/** The capture rider's own seat. A scripted rider is never given it. */
export const CAPTURE_ROOM_OWN_SEAT = 0;

/** How the whole room rides, as every room's maker chooses for it. */
const POSITION: RidingPosition = 'hoods';

/** The two ports `GameView` reaches a room through. */
export interface CaptureRoom {
  readonly rooms: RoomsPort;
  readonly room: RoomPort;
}

/**
 * How far ahead of the capture's rider `rider` is at `second` of the ride,
 * metres, or `undefined` before they are in the room. From one key to the next
 * they leave one place at rest beside the rider and come to rest in the other.
 */
export function roomGapAt(rider: CaptureRoomRider, second: number): number | undefined {
  const { keys } = rider;
  const first = keys[0];
  if (first === undefined || second < first.second) return undefined;
  let before = first;
  for (const key of keys) {
    if (key.second > second) {
      const share = (second - before.second) / (key.second - before.second);
      return before.metres + (key.metres - before.metres) * eased('in-out', share);
    }
    before = key;
  }
  return before.metres;
}

/** How fast that gap grows, metres a second: over a twentieth of one, which is one step of the ride. */
function roomGapSpeed(rider: CaptureRoomRider, second: number): number {
  const now = roomGapAt(rider, second);
  const next = roomGapAt(rider, second + 0.05);
  return now === undefined || next === undefined ? 0 : (next - now) / 0.05;
}

/** What the room says as it lets the rider in: a group ride that drafts, as #787 and #4591 have one. */
const JOINED = {
  kind: 'joined',
  riderId: CAPTURE_ROOM_OWN_SEAT,
  config: {
    kind: 'ride',
    ridingPosition: POSITION,
    reportIntervalMs: REPORT_INTERVAL_MS,
    frameIntervalMs: FRAME_INTERVAL_MS,
    drafting: 'on',
    draftStrengthPercent: 100,
  },
} as const satisfies ReturnType<RoomConnection['status']>;

/** One of the riders, where the room has them. */
interface OnTheRoad {
  readonly seat: number;
  readonly metres: number;
  readonly speed: number;
}

/** One ride in the room, from the join to the leave. */
class CaptureRoomRide implements RoomConnection {
  readonly #scene: CaptureRoomScene;
  readonly #now: () => number;
  readonly #join: RoomJoin;
  readonly #ride: GameSimulation;
  #startedAtMs: number | undefined;
  #atMs = 0;
  #strength: number;
  #left = false;
  /** Everybody on the road, the rider first, and each one's draft multiplier at full strength. */
  #field: OnTheRoad[] = [];
  #drafts: number[] = [];

  constructor(options: {
    readonly scene: CaptureRoomScene;
    readonly startMetres: number | undefined;
    readonly profile: RouteProfile;
    readonly join: RoomJoin;
    readonly now: () => number;
  }) {
    this.#scene = options.scene;
    this.#now = options.now;
    this.#join = options.join;
    this.#strength = options.join.draftStrengthPercent ?? 100;
    this.#ride = new GameSimulation({
      profile: options.profile,
      conditions: rideConditionsFor(
        // The panel lets nobody into a room without a weight, so it is theirs.
        kilograms(options.join.declaredMassKilograms ?? DEFAULT_RIDER_MASS_KILOGRAMS),
        POSITION,
      ),
      startMetres: options.startMetres,
    });
  }

  /** Ride everybody on to now. Asked for by every reading, and does its work once an instant. */
  #catchUp(): void {
    const at = this.#now();
    if (this.#startedAtMs !== undefined && at === this.#atMs) return;
    this.#startedAtMs ??= at;
    this.#atMs = at;
    this.#ride.draftWith(this.#factor());
    const power = this.#join.sample().powerWatts;
    this.#ride.advanceTo(at, { power: watts(power ?? 0), live: power !== undefined });
    // Where the ride draws them, between two of its steps, so that the others move as smoothly.
    const metres = this.#ride.drawnAt(at).riderDistance;
    const { speed } = this.#ride.state.ride;
    const second = (at - this.#startedAtMs) / 1000;
    this.#field = [{ seat: CAPTURE_ROOM_OWN_SEAT, metres, speed }];
    for (const rider of this.#scene.riders) {
      const gap = roomGapAt(rider, second);
      if (gap === undefined) continue;
      this.#field.push({
        seat: rider.seat,
        metres: metres + gap,
        speed: Math.max(0, speed + roomGapSpeed(rider, second)),
      });
    }
    this.#drafts = fieldDraftFactors(this.#field.map((each) => each.metres));
  }

  /** The rider's multiplier where the field stood when it was last ridden on. */
  #factor(): number {
    return draftAtStrength(this.#drafts[0] ?? 1, this.#strength / 100);
  }

  /** One of them at `localMs`: from where they are now, at the speed they have. */
  #drawn(index: number, localMs: number): ReturnType<RoomConnection['others']>[number] {
    const each = this.#field[index] as OnTheRoad;
    const own = index === 0;
    const factor = own ? this.#factor() : (this.#drafts[index] ?? 1);
    return {
      riderId: each.seat,
      distanceMetres: each.metres + (each.speed * (localMs - this.#atMs)) / 1000,
      speedMetresPerSecond: each.speed,
      flags: 0,
      draftPercent: Math.round((1 - factor) * 100),
    };
  }

  status(): ReturnType<RoomConnection['status']> {
    return this.#left ? { kind: 'left' } : JOINED;
  }

  others(localMs: number): ReturnType<RoomConnection['others']> {
    this.#catchUp();
    return this.#field.slice(1).map((_, index) => this.#drawn(index + 1, localMs));
  }

  ownAt(localMs: number): number {
    this.#catchUp();
    return this.#drawn(0, localMs).distanceMetres;
  }

  own(): ReturnType<RoomConnection['own']> {
    this.#catchUp();
    return { rider: this.#drawn(0, this.#atMs), atLocalMs: this.#atMs };
  }

  draftFactor(): number {
    this.#catchUp();
    return this.#factor();
  }

  draftStrength(): ReturnType<RoomConnection['draftStrength']> {
    return { percent: this.#strength, adjustable: true };
  }

  setDraftStrength(percent: number): void {
    this.#strength = percent;
  }

  leave(): void {
    this.#left = true;
  }

  // A group ride has no race, no standings, no items and no lanes, and nobody here to report.
  race(): ReturnType<RoomConnection['race']> {
    return { kind: 'not-a-race' };
  }
  standings(): undefined {
    return undefined;
  }
  lapRace(): undefined {
    return undefined;
  }
  useItem(): undefined {
    return undefined;
  }
  changeLane(): undefined {
    return undefined;
  }
  report(): ReturnType<RoomConnection['report']> {
    return Promise.resolve({ kind: 'refused' });
  }
}

/**
 * The room `scene` is ridden in, on the first of `routes`, or `undefined` —
 * always, outside the capture build. ⚠️ The mode is read inline and first, as
 * `capture-scene.ts` §`captureSceneFromHash` reads it.
 *
 * It is joined from the room panel by a code, as a rider joins a friend's
 * ride; any code does. Everything else the panel can ask is refused.
 */
export function captureRoom(
  scene: CaptureScene | undefined,
  routes: () => Promise<readonly { readonly profile: RouteProfile }[]>,
  now: () => number,
): CaptureRoom | undefined {
  if (import.meta.env.MODE !== CAPTURE_MODE) return undefined;
  const scripted = scene?.room;
  if (scripted === undefined) return undefined;
  let entered: EnteredRoom | undefined;
  const refused = { kind: 'refused', reason: 'instance-refused' } as const;
  const no = (): Promise<typeof refused> => Promise.resolve(refused);
  return {
    rooms: {
      join: async () => {
        const profile = (await routes())[0]?.profile;
        if (profile === undefined) return refused;
        entered = {
          roomId: CAPTURE_ROOM_ID,
          kind: 'group',
          ridingPosition: POSITION,
          drafting: true,
          draftStrengthPercent: 100,
          madeIt: false,
          // #4962: named for a built-in route, as #4590's rooms name theirs,
          // so the ride has that route's own scenery and says its credit.
          builtInCourse: scene?.route?.id,
          profile,
          routeSha256: '0'.repeat(64),
        };
        return { kind: 'joined', room: entered };
      },
      create: no,
      listPublic: no,
      joinPublic: no,
      start: no,
      results: no,
      blockRider: no,
      noticePage: () => undefined,
    },
    room: {
      join: (join) => {
        if (entered === undefined) throw new Error('capture: a room is joined from its panel');
        return new CaptureRoomRide({
          scene: scripted,
          startMetres: scene?.startMetres,
          profile: entered.profile,
          join,
          now,
        });
      },
    },
  };
}
