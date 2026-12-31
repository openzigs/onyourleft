// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #5003, ridden: a group ride and a lap race as the game rides and draws
 * them, and how often another rider changes body over each. The rule itself is
 * held by `rider-detail.test.ts`; this holds what it does with a pack that
 * moves as the packs of the two rides do, seen through the camera each has.
 *
 * Both controls are the rule before, over the very same frames
 * (`rider-detail-testing.ts` §`nearestTwo`).
 *
 * ⚠️ **Twenty frames a second of ride time**, a third of a screen's: a frame
 * here is a step of the ride, and what a dissolve moves in one is three times
 * what a rider is shown.
 */

import { kilograms, metres, metresPerSecond, seconds } from '@onyourleft/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { inParts } from '../testing/in-parts';

import { rideOn, startRide } from '../../tools/group-ride-harness/ride';

import { riddenFrame } from './chase-camera-testing';
import { groupRideDrawing } from './group-ride/ride-group';
import {
  lapRaceBotConditions,
  lapRaceDrawing,
  LAP_RACE_TICK_SECONDS,
  startLapRaceRide,
  stepLapRaceRide,
} from './lap-race/ride-race';
import type { RiderMarker } from './port';
import { REALISTIC_REMOTE_RIDERS } from './realistic-budget';
import { DISSOLVE_SECONDS } from './rider-detail';
import { BodyWatch, nearestTwo, windingRoute } from './rider-detail-testing';
import { DEFAULT_RIDING_POSITION, rideConditionsFor } from './rider';
import { circuitRoute } from './route-fixtures-testing';
import { atStartLine, SIMULATION_STEP_SECONDS } from './simulation';
import { corridorOrigin } from './terrain';

/**
 * How long each is ridden, in minutes, by several cases of five seconds. The
 * group needs the four: in two, no rider in view changes body, and a change in
 * one frame would pass.
 */
const GROUP_MINUTES = 4;
const RACE_MINUTES = 2;
/** The cases the race is ridden in. */
const RACE_PARTS = 4;

/** How many changes of body a minute, how many of those in view, and how many of those in one frame. */
const aMinute = (
  watch: BodyWatch,
  minutes: number,
): { readonly changes: number; readonly seen: number; readonly pops: number } => ({
  changes: watch.changes.length / minutes,
  seen: watch.changes.filter((change) => change.seen).length / minutes,
  pops: watch.changes.filter((change) => change.inOneFrame > 0.5).length / minutes,
});

/**
 * Every rider but the rider, the pacer and the ghost says who they are, and no
 * two the same. Asked on every frame, so it is counted here and expected once.
 */
function named(markers: readonly RiderMarker[], others: number): boolean {
  const names = markers.filter((marker) => marker.racer === true).map((marker) => marker.who);
  return names.length === others && !names.includes(undefined) && new Set(names).size === others;
}

function report(ride: string, minutes: number, before: BodyWatch, after: BodyWatch): void {
  const line = (watch: BodyWatch): string => {
    const { changes, seen, pops } = aMinute(watch, minutes);
    const far = watch.changes.map((change) => change.metres).sort((a, b) => a - b);
    const middle = far[Math.floor(far.length / 2)]?.toFixed(1) ?? 'none';
    return `${changes.toFixed(1)} changes a minute, ${seen.toFixed(1)} in view and ${pops.toFixed(1)} in one frame, half within ${middle} m`;
  };
  console.log(`#5003 ${ride}: ${line(before)}; now ${line(after)}`);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('another rider keeps their body on a real ride — #5003', () => {
  function* groupOfFive() {
    const profile = windingRoute(4_000);
    const origin = corridorOrigin(profile);
    const start = atStartLine(profile);
    const ride = startRide({ rider: 'steady', course: { name: 'flat', profile }, bots: 4 });
    const [before, after] = [new BodyWatch(nearestTwo), new BodyWatch()];
    const fronts = new Set<string>();
    let unnamed = 0;
    let minutes = 0;
    for (let at = SIMULATION_STEP_SECONDS; at < GROUP_MINUTES * 60; at += SIMULATION_STEP_SECONDS) {
      if (at >= (minutes + 1) * 60) {
        minutes += 1;
        yield;
      }
      if (rideOn(ride, at - 1e-9)) throw new Error('the ride ended early');
      const along = ride.rider.distanceM;
      const drawing = groupRideDrawing(ride.session, along, 0);
      const { markers, camera } = riddenFrame({
        profile,
        origin,
        groupRide: true,
        state: {
          ...start,
          ridden: seconds(at),
          ride: { distance: metres(along), speed: metresPerSecond(ride.rider.speedMps) },
        },
        riderDistance: along,
        steeredLateral: drawing.steeredLateral,
        steeredSway: drawing.steeringSpeed,
        raceBots: drawing.raceBots,
      });
      if (!named(markers, 4)) unnamed += 1;
      const furthest = [...drawing.raceBots].sort((a, b) => b.distanceMetres - a.distanceMetres)[0];
      fronts.add(furthest?.id ?? '');
      before.see(markers, camera, true);
      after.see(markers, camera, true);
    }
    return { before, after, unnamed, fronts };
  }

  // A case a minute, for time (#5173): one ride, each step from the one before.
  const group = inParts(groupOfFive);
  it.each(Array.from({ length: GROUP_MINUTES - 1 }, (_, minute) => minute + 1))(
    'rides in a group of five, minute %d',
    (minute) => {
      group.to(minute);
    },
  );

  it('in a group of five, through its changes of the front', () => {
    const { before, after, unnamed, fronts } = group.end();
    report('group of five', GROUP_MINUTES, before, after);
    expect(unnamed).toBe(0);
    // The group really changed its order.
    expect(fronts.size).toBeGreaterThan(2);
    expect(aMinute(before, GROUP_MINUTES).pops).toBeGreaterThan(5);
    expect(aMinute(after, GROUP_MINUTES).changes).toBeLessThan(2.5);
    // A rider in view did change, so the next line has something to hold.
    expect(aMinute(after, GROUP_MINUTES).seen).toBeGreaterThan(0);
    expect(aMinute(after, GROUP_MINUTES).pops).toBe(0);
    expect(after.mostInOneFrame).toBeLessThanOrEqual(
      SIMULATION_STEP_SECONDS / DISSOLVE_SECONDS + 1e-6,
    );
    expect(after.mostRealistic).toBe(REALISTIC_REMOTE_RIDERS);
    // And a detailed body is spent on a rider nobody can see less often.
    expect(after.wasted).toBeLessThan(before.wasted);
  });

  function* raceOfEight() {
    vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation((into) => {
      (into as Uint32Array)[0] = 2;
      return into;
    });
    const profile = circuitRoute(160);
    const origin = corridorOrigin(profile);
    const start = atStartLine(profile);
    let ride = startLapRaceRide({
      choice: { laps: 10, bots: 7, tier: 'steady', itemsOn: true },
      profile,
      conditions: lapRaceBotConditions(
        profile,
        rideConditionsFor(kilograms(70), DEFAULT_RIDING_POSITION),
      ),
      riderDistance: 0,
      lineOffset: 0,
      storage: undefined,
    });
    if (ride === undefined) throw new Error('no race');
    const [before, after] = [new BodyWatch(nearestTwo), new BodyWatch()];
    let unnamed = 0;
    let fewest = Infinity;
    let along = 0;
    let speed = 0;
    let parts = 0;
    for (let at = LAP_RACE_TICK_SECONDS; at < RACE_MINUTES * 60; at += LAP_RACE_TICK_SECONDS) {
      if (at >= ((parts + 1) * RACE_MINUTES * 60) / RACE_PARTS) {
        parts += 1;
        yield;
      }
      // The rider rides with the pack: at the middle bot's speed, now ahead of it and now behind.
      const pack = lapRaceDrawing(ride, along, 0, false);
      const places = pack.raceBots.map((bot) => bot.distanceMetres).sort((a, b) => a - b);
      const speeds = pack.raceBots.map((bot) => bot.speedMetresPerSecond).sort((a, b) => a - b);
      const off = (places[3] ?? along) - pack.riderDistance + 6 * Math.sin(at / 20);
      speed += (Math.max(0, (speeds[3] ?? 0) + off * 0.15) - speed) * 0.1;
      along += speed * LAP_RACE_TICK_SECONDS;
      ride = stepLapRaceRide(ride, { ticks: 1, along });
      const drawing = lapRaceDrawing(ride, along, 0, false);
      const { markers, camera } = riddenFrame({
        profile,
        origin,
        state: {
          ...start,
          ridden: seconds(at),
          ride: { distance: metres(along), speed: metresPerSecond(speed) },
        },
        riderDistance: drawing.riderDistance,
        steeredLateral: drawing.steeredLateral,
        steeredSway: drawing.steeringSpeed,
        raceBots: drawing.raceBots,
      });
      const others = markers.filter((marker) => marker.racer === true).length;
      fewest = Math.min(fewest, others);
      if (!named(markers, others)) unnamed += 1;
      before.see(markers, camera, false);
      after.see(markers, camera, false);
    }
    return { before, after, unnamed, fewest };
  }

  // In parts too, for time (#5173).
  const race = inParts(raceOfEight);
  it.each(Array.from({ length: RACE_PARTS - 1 }, (_, part) => part + 1))(
    'rides in a lap race of eight, part %d',
    (part) => {
      race.to(part);
    },
  );

  it('in a lap race of eight, though the bots pass and are passed', () => {
    const { before, after, unnamed, fewest } = race.end();
    report('lap race of eight', RACE_MINUTES, before, after);
    expect(fewest).toBeGreaterThan(3);
    expect(unnamed).toBe(0);
    expect(aMinute(before, RACE_MINUTES).pops).toBeGreaterThan(3);
    // A race's riders do pass out of the frame, and what is left is that.
    expect(aMinute(after, RACE_MINUTES).changes).toBeLessThan(
      aMinute(before, RACE_MINUTES).changes,
    );
    expect(aMinute(after, RACE_MINUTES).pops).toBe(0);
    expect(after.mostInOneFrame).toBeLessThanOrEqual(
      LAP_RACE_TICK_SECONDS / DISSOLVE_SECONDS + 1e-6,
    );
    expect(after.mostRealistic).toBe(REALISTIC_REMOTE_RIDERS);
    expect(after.wasted).toBeLessThan(before.wasted / 2);
  });
});
