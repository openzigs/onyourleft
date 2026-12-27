// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4937: the capture build's scripted room, and the two scripts it was built
 * beside, ridden on the road each has by the game's own simulation. That
 * a ride in the room is the one the screen shows is `capture-room-wiring.test.tsx`'s.
 */

import { kilograms, metres, watts, type RouteProfile } from '@onyourleft/domain';
import { draftAtStrength, fieldDraftFactors } from '@onyourleft/physics';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { CAPTURE_RIDER_KILOGRAMS } from '../../tools/capture/capture-args';
import type { RoomConnection } from '../net/room-port';
import { alongRoad } from './capture-film';
import { captureRoom, roomGapAt } from './capture-room';
import { CAPTURE_MODE, CAPTURE_SCENES, captureReadingAt, type CaptureScene } from './capture-scene';
import { pacerChoice } from './pacer-choice';
import { loadBuiltInPresets } from './presets/presets';
import { rideConditionsFor } from './rider';
import { CARRIAGEWAY_HALF_METRES } from './road-wear';
import { sceneFrame } from './scene';
import { atStartLine, GameSimulation } from './simulation';
import { corridorOrigin } from './terrain';

const GROUP = CAPTURE_SCENES['group-ride'] as CaptureScene;
const PACER = CAPTURE_SCENES['pacer-gap'] as CaptureScene;

/** The road both scripts are ridden on since #4962. */
let profile: RouteProfile;

beforeAll(async () => {
  expect(PACER.route?.id).toBe(GROUP.route?.id);
  const found = (await loadBuiltInPresets()).find((card) => card.route.id === GROUP.route?.id);
  if (found === undefined) throw new Error('the scenes’ route is not one the app has');
  profile = found.route.profile;
});

beforeEach(() => {
  vi.stubEnv('MODE', CAPTURE_MODE);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

/** A ride in the scene's room at `strength`, its clock moved on by {@link to}, thirty frames a second. */
async function inTheRoom(strength: number): Promise<{
  readonly room: RoomConnection;
  readonly to: (second: number) => void;
}> {
  let now = 5_000;
  const ports = captureRoom(
    GROUP,
    () => Promise.resolve([{ profile }]),
    () => now,
  );
  // #4962: named for the course it is on, as a real room is, for its scenery and its credit.
  expect(await ports?.rooms.join('ANY')).toMatchObject({
    kind: 'joined',
    room: { builtInCourse: 'preset:central-park' },
  });
  const room = ports?.room.join({
    roomId: 'any',
    routeSha256: undefined,
    draftStrengthPercent: strength,
    declaredMassKilograms: CAPTURE_RIDER_KILOGRAMS,
    sample: () => ({
      powerWatts: watts(captureReadingAt(GROUP, (now - 5_000) / 1000).watts),
      cadenceRpm: undefined,
    }),
  });
  if (room === undefined) throw new Error('no room');
  room.own();
  return {
    room,
    to: (second) => {
      while (now < 5_000 + second * 1000 - 1e-6) {
        now += 1000 / 30;
        room.own();
      }
    },
  };
}

/** Where everybody else is from the rider, by seat, to the centimetre. */
function gaps(room: RoomConnection): Record<number, number> {
  const { rider, atLocalMs } = room.own() ?? {};
  const own = rider?.distanceMetres ?? Number.NaN;
  return Object.fromEntries(
    room
      .others(atLocalMs ?? Number.NaN)
      .map((each) => [each.riderId, Math.round((each.distanceMetres - own) * 100) / 100]),
  );
}

describe('the scripted room — #4937', () => {
  it('is in the capture tool’s build, for a scene that has one, and nowhere else', () => {
    const routes = (): Promise<never[]> => Promise.resolve([]);
    expect(captureRoom(GROUP, routes, () => 0)).toBeDefined();
    expect(captureRoom(CAPTURE_SCENES['route-hud'], routes, () => 0)).toBeUndefined();
    expect(captureRoom(undefined, routes, () => 0)).toBeUndefined();
    vi.stubEnv('MODE', 'production');
    expect(captureRoom(GROUP, routes, () => 0)).toBeUndefined();
  });

  it('moves a rider from one place to the next smoothly, and has them in it from their first', () => {
    const rider = {
      seat: 1,
      keys: [
        { second: 10, metres: -20 },
        { second: 20, metres: -4 },
      ],
    };
    expect(roomGapAt(rider, 9.99)).toBeUndefined();
    expect(roomGapAt(rider, 10)).toBe(-20);
    expect(roomGapAt(rider, 15)).toBe(-12);
    expect(roomGapAt(rider, 11)).toBeLessThan(-19);
    expect(roomGapAt(rider, 90)).toBe(-4);
  });

  it('has two join, the line ride together, and the one on the front pull off to its back', async () => {
    const { room, to } = await inTheRoom(70);
    expect(room.status()).toMatchObject({
      kind: 'joined',
      config: { kind: 'ride', drafting: 'on' },
    });
    to(15);
    expect(gaps(room)).toEqual({ 1: 27.5, 2: 25, 4: 22.5 });
    to(41);
    // Both have joined, and everybody is on a wheel.
    expect(gaps(room)).toEqual({ 1: 7.5, 2: 5, 4: 2.5, 6: -2.5, 8: -5 });
    to(55);
    expect(gaps(room)).toEqual({ 1: -7.5, 2: 5, 4: 2.5, 6: -2.5, 8: -5 });
  });

  it('keeps the rider in the middle of the group, once there is one, and everybody on the tarmac — #4971', async () => {
    const { room, to } = await inTheRoom(70);
    const start = atStartLine(profile);
    /** The film's own shot of it, `scripts/film.ts` §`group-ride`: every half second. */
    for (let second = 15; second <= 57; second += 0.5) {
      to(second);
      const others = Object.values(gaps(room));
      if (second >= 37) {
        const ahead = others.filter((gap) => gap > 0).length;
        expect([2, 3], `ahead at ${String(second)} s`).toContain(ahead);
        expect(others.length - ahead).toBeGreaterThanOrEqual(2);
      }
      const { rider, atLocalMs = 0 } = room.own() ?? {};
      const along = rider?.distanceMetres ?? Number.NaN;
      const { corridor, markers } = sceneFrame({
        profile,
        origin: corridorOrigin(profile),
        state: { ...start, ride: { ...start.ride, distance: metres(along) } },
        remoteRiders: room.others(atLocalMs),
      });
      expect(markers).toHaveLength(others.length + 1);
      for (const marker of markers) {
        const { across } = alongRoad(corridor, marker, along);
        // On a straight the app draws one who comes back past the others 2.42 m
        // out, 0.93 m short of the paint: the nearest anybody comes to it.
        expect(
          Math.abs(across),
          `${marker.kind} across the road at ${String(second)} s`,
        ).toBeLessThan(CARRIAGEWAY_HALF_METRES - 0.9);
      }
    }
  });

  it('rides towards the blue half of the clear sky, and over no lap line — #4977', async () => {
    const { room, to } = await inTheRoom(70);
    const start = atStartLine(profile);
    for (let second = 15; second <= 57; second += 1) {
      to(second);
      const along = room.own()?.rider.distanceMetres ?? Number.NaN;
      // A lap begun part of the way round is a false one on the screen.
      expect(along, `along the lap at ${String(second)} s`).toBeLessThan(profile.totalDistance);
      const { markers } = sceneFrame({
        profile,
        origin: corridorOrigin(profile),
        state: { ...start, ride: { ...start.ride, distance: metres(along) } },
      });
      const rider = markers.find((marker) => marker.kind === 'rider');
      // By the compass: the world's x runs west and its z north.
      const { headingX = Number.NaN, headingZ = Number.NaN } = rider ?? {};
      const bearing = (Math.atan2(-headingX, headingZ) * 180) / Math.PI;
      // The sky's photograph is blue from about 30° west of north to 45° east of it.
      expect(bearing, `heading at ${String(second)} s`).toBeGreaterThan(-30);
      expect(bearing, `heading at ${String(second)} s`).toBeLessThan(45);
    }
  });

  it('has everybody where they were a moment ago, asked for that moment — #4957', async () => {
    const { room, to } = await inTheRoom(70);
    to(41);
    const now = room.own()?.atLocalMs ?? Number.NaN;
    const speed = room.own()?.rider.speedMetresPerSecond ?? Number.NaN;
    const [before, after] = [now - 100, now].map((at) => [
      room.ownAt(at) ?? Number.NaN,
      ...room.others(at).map((each) => each.distanceMetres),
    ]) as [number[], number[]];
    expect(after).toHaveLength(6);
    expect(speed).toBeGreaterThan(5);
    after.forEach((metres, index) => {
      expect(metres - (before[index] as number)).toBeCloseTo(speed / 10, 3);
    });
  });

  it('rides its rider at the power the ride reports, and on no draft as the app’s own ride does — #4961', async () => {
    const { room, to } = await inTheRoom(0);
    const alone = new GameSimulation({
      profile,
      conditions: rideConditionsFor(kilograms(CAPTURE_RIDER_KILOGRAMS), 'hoods'),
      startMetres: GROUP.startMetres,
    });
    const started = room.own()?.atLocalMs ?? Number.NaN;
    alone.advanceTo(started, { power: watts(0), live: true });
    for (let frame = 1; frame <= 57 * 30; frame += 1) {
      to(frame / 30);
      const now = room.own()?.atLocalMs ?? Number.NaN;
      const { watts: power } = captureReadingAt(GROUP, (now - started) / 1000);
      alone.advanceTo(now, { power: watts(power), live: true });
    }
    const own = room.own()?.rider;
    expect(own?.distanceMetres).toBeCloseTo(alone.state.ride.distance, 0);
    expect(own?.speedMetresPerSecond).toBeCloseTo(alone.state.ride.speed, 3);
    // And in the draft of the others, on the same power, further.
    const drafted = await inTheRoom(100);
    drafted.to(57);
    expect(drafted.room.own()?.rider.distanceMetres).toBeGreaterThan(
      (own?.distanceMetres ?? Number.NaN) + 10,
    );
  });

  it('gives each of the others the speed they are seen to move at, coming up and dropping back too — #4961', async () => {
    const { room, to } = await inTheRoom(70);
    const now = (): number => room.own()?.atLocalMs ?? Number.NaN;
    /** The most any of them has been faster or slower than the rider. */
    let most = 0;
    for (let second = 1; second <= 57; second += 1) {
      to(second);
      const [at, own] = [now(), room.own()?.rider.speedMetresPerSecond ?? Number.NaN];
      const before = room.others(at);
      to(second + 0.1);
      const after = new Map(room.others(now()).map((each) => [each.riderId, each.distanceMetres]));
      for (const { riderId, distanceMetres, speedMetresPerSecond } of before) {
        const moved = (after.get(riderId) ?? Number.NaN) - distanceMetres;
        expect(
          Math.abs(speedMetresPerSecond - (1000 * moved) / (now() - at)),
          `seat ${String(riderId)} at ${String(second)} s`,
        ).toBeLessThan(0.2);
        most = Math.max(most, Math.abs(speedMetresPerSecond - own));
      }
    }
    // Not that of the rider: somebody was a good deal faster or slower.
    expect(most).toBeGreaterThan(1);
  });

  it('gives the rider the draft of where everybody is, at the strength they set', async () => {
    const full = await inTheRoom(100);
    const set = await inTheRoom(70);
    for (const second of [15, 41, 55]) {
      full.to(second);
      set.to(second);
      const behind = Object.values(gaps(full.room));
      const [k] = fieldDraftFactors([0, ...behind]) as [number];
      expect(full.room.draftFactor()).toBeCloseTo(k, 3);
      expect(set.room.draftFactor()).toBeCloseTo(draftAtStrength(k, 0.7), 3);
      expect(set.room.own()?.rider.draftPercent).toBe(
        Math.round(100 * (1 - set.room.draftFactor())),
      );
    }
    // And one who moves the strength on the ride is ridden at that.
    set.room.setDraftStrength(0);
    expect(set.room.draftFactor()).toBe(1);
    expect(set.room.draftStrength()).toEqual({ percent: 0, adjustable: true });
  });

  it('has a draft that moves: little on the way up, most in the line, less with one wheel fewer', async () => {
    const { room, to } = await inTheRoom(70);
    const reads = [15, 24, 41, 55].map((second) => {
      to(second);
      return room.own()?.rider.draftPercent ?? Number.NaN;
    });
    const [far, near, line, second] = reads as [number, number, number, number];
    expect(near).toBeGreaterThan(far + 10);
    expect(line).toBeGreaterThanOrEqual(near);
    expect(second).toBeLessThan(line - 2);
    expect(second).toBeGreaterThan(far + 10);
  });

  it('is left, and says so', async () => {
    const { room } = await inTheRoom(100);
    room.leave();
    expect(room.status()).toEqual({ kind: 'left' });
  });
});

describe('the pacer’s script — #4937', () => {
  it('holds the pace set on the picker, loses it by a gap the HUD can say, and is back beside it', () => {
    // As the picker has it after its presses: the scene's own, and a tenth for each.
    const chosen = (PACER.pacer?.wattsPerKilogram ?? 0) + (PACER.setup?.times ?? 0) / 10;
    expect(chosen).toBeCloseTo(3.2, 9);
    const ride = new GameSimulation({
      profile,
      conditions: rideConditionsFor(kilograms(CAPTURE_RIDER_KILOGRAMS)),
      pacer: pacerChoice(true, String(chosen)).plan,
      soloDraft: {},
    });
    const ahead: number[] = [];
    for (let frame = 0; frame <= 60 * 30; frame += 1) {
      const second = frame / 30;
      ride.advanceTo(second * 1000, {
        power: watts(captureReadingAt(PACER, second).watts),
        live: true,
      });
      const { bot, ride: own } = ride.state;
      if (frame % 30 === 0) ahead.push((bot?.state.distance ?? Number.NaN) - own.distance);
    }
    // Held, from where the shot opens until the legs go.
    expect(Math.max(...ahead.slice(14, 21).map(Math.abs))).toBeLessThan(1.5);
    // Lost: two seconds and more of road.
    expect(Math.max(...ahead)).toBeGreaterThan(20);
    expect(ahead.indexOf(Math.max(...ahead))).toBeGreaterThan(36);
    // And back.
    expect(Math.abs(ahead[60] as number)).toBeLessThan(3);
  });
});
