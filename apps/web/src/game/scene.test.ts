// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Where the three markers go, and where the camera looks.
 *
 * This is the half of the renderer that jsdom can check. `three-renderer.ts`
 * turns the result into pixels and the browser gate checks that it can; nothing
 * about *placement* needs a GL context, so none of it is deferred there.
 */

import { describe, expect, it } from 'vitest';

import { SIMULATED_DEVELOPMENT_METRES, simulatedCrankAngle } from './bicycle';
import { CAMERA_BEHIND_METRES, CAMERA_TARGET_AHEAD_METRES } from './camera';
import { gapAgainst } from './hud/fields';
import type { RiderMarker, SceneFrame } from './port';
import { qualitySettings } from './quality';
import { SCATTER_KINDS, SCATTER_MAX_ITEMS, STRUCTURE_KINDS, type ScatterItem } from './scatter';
import { STRUCTURE_MAX_ITEMS } from './settlements';
import { easedPlace, GIVE_BACK_SHARE } from './bend-easing';
import { racingLine } from './racing-line';
import { circuitRoute, hairpinRoute, northRoute } from './route-fixtures-testing';
import {
  cameraPose,
  drawnRiderDistance,
  ghostFinished,
  placedRiders,
  sceneFrame,
  type RemoteRiderInput,
  type SceneInput,
} from './scene';
import { VIEW_AHEAD_METRES, VIEW_BEHIND_METRES, corridorOrigin, roadCorridor } from './terrain';
import {
  GameSimulation,
  MAXIMUM_STEPS_PER_ADVANCE,
  SIMULATION_STEP_SECONDS,
  atStartLine,
  type GameState,
  type SimulationSetup,
} from './simulation';
import {
  altitudeMetres,
  buildGhostTrack,
  degreesCelsius,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  gradeAt,
  gradePercent,
  kilograms,
  metres,
  metresPerSecond,
  pacerGap,
  routeProfile,
  seconds,
  watts,
  type RoutePoint,
} from '@onyourleft/domain';
import { airDensityKilogramsPerCubicMetre } from '@onyourleft/physics';

function straightRoute(): SimulationSetup {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 200; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(index * 0.2),
    });
  }
  return {
    profile: routeProfile(points),
    conditions: {
      totalMass: kilograms(80),
      airDensityKilogramsPerCubicMetre: airDensityKilogramsPerCubicMetre(
        altitudeMetres(0),
        degreesCelsius(15),
      ),
    },
  };
}

/**
 * A square loop, so an odometer past `totalDistance` has somewhere to wrap to.
 *
 * ⚠️ **The fixture this file did not have, and #253 is what that cost.** Every
 * route fixture in the pacer work is point-to-point — `routeProfile` defaults
 * `loop` to `false` — so the wrap the corridor and the odometers disagree about
 * was exercised nowhere, and the bot and the rider collapsed onto one point from
 * lap two of a real loop onward. Four hundred metres a side is long enough that
 * a hundred metres of separation is unambiguous and short enough that lap two
 * arrives in one test.
 */
function loopRoute(): SimulationSetup {
  const side = 400;
  const spacing = 10;
  const corners: [number, number][] = [
    [0, 0],
    [0, side],
    [side, side],
    [side, 0],
  ];
  const perDegreeLongitude = 111_320 * Math.cos((51.5 * Math.PI) / 180);
  const points: RoutePoint[] = [];
  for (let leg = 0; leg < corners.length; leg += 1) {
    const from = corners[leg] as [number, number];
    const to = corners[(leg + 1) % corners.length] as [number, number];
    const steps = side / spacing;
    for (let step = 0; step < steps; step += 1) {
      points.push({
        position: geographicPosition(
          degreesLatitude(51.5 + (from[0] + ((to[0] - from[0]) * step) / steps) / 111_320),
          degreesLongitude(
            -0.12 + (from[1] + ((to[1] - from[1]) * step) / steps) / perDegreeLongitude,
          ),
        ),
        elevation: altitudeMetres(0),
      });
    }
  }
  return {
    profile: routeProfile(points, { loop: true }),
    conditions: {
      totalMass: kilograms(80),
      airDensityKilogramsPerCubicMetre: airDensityKilogramsPerCubicMetre(
        altitudeMetres(0),
        degreesCelsius(15),
      ),
    },
  };
}

const GHOST = buildGhostTrack({
  elapsedSeconds: [0, 10, 20, 30, 40],
  distanceMetres: [0, 60, 130, 210, 300],
});

describe('the frame carries every rider that is in play', () => {
  it('always places the rider', () => {
    const setup = straightRoute();
    const frame = sceneFrame({
      profile: setup.profile,
      origin: corridorOrigin(setup.profile),
      state: atStartLine(setup.profile),
    });

    expect(frame.markers.map((marker) => marker.kind)).toEqual(['rider']);
  });

  it('places the bot and the ghost when both are chosen', () => {
    const setup = straightRoute();
    const frame = sceneFrame({
      profile: setup.profile,
      origin: corridorOrigin(setup.profile),
      state: atStartLine(setup.profile),
      botDistance: 120,
      ghost: GHOST,
    });

    expect(frame.markers.map((marker) => marker.kind).sort()).toEqual(['bot', 'ghost', 'rider']);
  });

  it('omits the ghost entirely when the rider has no previous attempt', () => {
    // #93's fourth criterion: no ghost rather than an empty one sitting on the
    // start line pretending to be a rider.
    const setup = straightRoute();
    const frame = sceneFrame({
      profile: setup.profile,
      origin: corridorOrigin(setup.profile),
      state: atStartLine(setup.profile),
      ghost: undefined,
    });

    expect(frame.markers.some((marker) => marker.kind === 'ghost')).toBe(false);
  });

  describe('#2839 — which body each rider is drawn as', () => {
    const framed = (over: Partial<Parameters<typeof sceneFrame>[0]>) => {
      const setup = straightRoute();
      return sceneFrame({
        profile: setup.profile,
        origin: corridorOrigin(setup.profile),
        state: atStartLine(setup.profile),
        ...over,
      });
    };
    const bodyOf = (frame: ReturnType<typeof sceneFrame>, kind: string): unknown =>
      frame.markers.find((marker) => marker.kind === kind)?.body;

    it('carries the rider’s own choice on the rider and on their ghost, and the pacer’s on the pacer', () => {
      const frame = framed({
        riderBody: 'female',
        botBody: 'male',
        botDistance: 120,
        ghost: GHOST,
      });

      expect(bodyOf(frame, 'rider')).toBe('female');
      expect(bodyOf(frame, 'ghost')).toBe('female');
      expect(bodyOf(frame, 'bot')).toBe('male');
    });

    it('never lends the rider’s body to the pacer, or the pacer’s to the rider', () => {
      const frame = framed({ botBody: 'female', botDistance: 120, ghost: GHOST });

      expect(bodyOf(frame, 'bot')).toBe('female');
      expect(frame.markers.find((marker) => marker.kind === 'rider')).not.toHaveProperty('body');
      expect(frame.markers.find((marker) => marker.kind === 'ghost')).not.toHaveProperty('body');
    });

    it('carries each race bot’s and each remote rider’s own body, and none where none was given', () => {
      const frame = framed({
        raceBots: [
          { distanceMetres: 30, speedMetresPerSecond: 8, lateralMetres: 1.75, body: 'female' },
          { distanceMetres: 40, speedMetresPerSecond: 8, lateralMetres: -1.75, body: 'male' },
          { distanceMetres: 50, speedMetresPerSecond: 8, lateralMetres: 0 },
        ],
        remoteRiders: [
          { riderId: 1, distanceMetres: 60, speedMetresPerSecond: 8, body: 'female' },
          { riderId: 2, distanceMetres: 70, speedMetresPerSecond: 8 },
        ],
      });
      const bodies = (kind: string): unknown[] =>
        frame.markers
          .filter((marker) => marker.kind === kind)
          .sort((a, b) => a.z - b.z)
          .map((marker) => marker.body);

      expect(bodies('bot')).toEqual(['female', 'male', undefined]);
      expect(bodies('remote')).toEqual(['female', undefined]);
    });

    it('adds nothing to a frame whose ride chose nobody’s body: every marker is as it was', () => {
      const frame = framed({ botDistance: 120, ghost: GHOST });

      for (const marker of frame.markers) expect(marker).not.toHaveProperty('body');
    });
  });

  it('#3214 — carries each race bot’s skin tone to its marker, and none where none was given', () => {
    const setup = straightRoute();
    const frame = sceneFrame({
      profile: setup.profile,
      origin: corridorOrigin(setup.profile),
      state: atStartLine(setup.profile),
      botDistance: 120,
      raceBots: [
        { distanceMetres: 30, speedMetresPerSecond: 8, lateralMetres: 1.75, skin: 3 },
        { distanceMetres: 40, speedMetresPerSecond: 8, lateralMetres: -1.75, skin: 0 },
        { distanceMetres: 50, speedMetresPerSecond: 8, lateralMetres: 0 },
      ],
    });
    const racers = frame.markers
      .filter((marker) => marker.racer === true)
      .sort((a, b) => a.z - b.z);

    expect(racers.map((marker) => marker.skin)).toEqual([3, 0, undefined]);
    expect(racers[2]).not.toHaveProperty('skin');
    // The pacer and the rider were given none.
    for (const marker of frame.markers.filter((each) => each.racer !== true)) {
      expect(marker, marker.kind).not.toHaveProperty('skin');
    }
  });

  it('gives every marker a finite position', () => {
    const setup = straightRoute();
    const frame = sceneFrame({
      profile: setup.profile,
      origin: corridorOrigin(setup.profile),
      state: atStartLine(setup.profile),
      botDistance: 5_000,
      ghost: GHOST,
    });

    for (const marker of frame.markers) {
      expect(Number.isFinite(marker.x)).toBe(true);
      expect(Number.isFinite(marker.y)).toBe(true);
      expect(Number.isFinite(marker.z)).toBe(true);
    }
  });
});

/**
 * A ride `t` seconds in, with nothing stalled.
 *
 * ⚠️ **Both clocks, set to the same number, and that is the point** — #254.
 * `elapsed` is the wall clock and `ridden` is what was actually integrated, and
 * on an ordinary ride they are equal. A fixture that set only one of them would
 * be asserting against a state the simulation cannot produce.
 */
function atRaceTime(base: GameState, atSeconds: number): GameState {
  return { ...base, elapsed: seconds(atSeconds), ridden: seconds(atSeconds) };
}

describe('the ghost is raced, not merely replayed alongside', () => {
  it('moves the ghost to where it was at this point in the race', () => {
    const setup = straightRoute();
    const origin = corridorOrigin(setup.profile);
    const simulation = new GameSimulation(setup);
    simulation.advanceTo(0, { power: watts(200), live: true });

    const early = sceneFrame({
      profile: setup.profile,
      origin,
      state: atRaceTime(simulation.state, 5),
      ghost: GHOST,
    });
    const later = sceneFrame({
      profile: setup.profile,
      origin,
      state: atRaceTime(simulation.state, 30),
      ghost: GHOST,
    });

    const earlyGhost = early.markers.find((marker) => marker.kind === 'ghost');
    const laterGhost = later.markers.find((marker) => marker.kind === 'ghost');
    // The ghost covered ground between the two moments, so its marker moved.
    expect(laterGhost?.z).toBeGreaterThan(earlyGhost?.z ?? 0);
  });

  it('leaves the ghost at its finishing distance rather than removing it', () => {
    const setup = straightRoute();
    const state = atRaceTime(atStartLine(setup.profile), 600);
    const frame = sceneFrame({
      profile: setup.profile,
      origin: corridorOrigin(setup.profile),
      state,
      ghost: GHOST,
    });

    expect(frame.markers.some((marker) => marker.kind === 'ghost')).toBe(true);
    expect(ghostFinished(GHOST, state)).toBe(true);
  });
});

/**
 * The seam #254 was, driven end to end — a real {@link GameSimulation} stalled
 * for five minutes, and a real {@link sceneFrame} built from what it says.
 *
 * ⚠️ **Nothing below could be caught one file at a time, which is why it
 * shipped.** `ghostDistanceAt` is right, {@link MAXIMUM_STEPS_PER_ADVANCE} is
 * right, and crediting the whole outstanding amount to the clock is right. The
 * defect was only in how they met, so the fixture has to be a simulation that
 * has actually stalled rather than a hand-written state.
 */
describe('a stall does not hand the ghost road the rider never rode (#254)', () => {
  const PEDALLING = { power: watts(200), live: true };

  /** Five minutes backgrounded, from one `advanceTo` to the next. */
  function stalledRide(setup: SimulationSetup): GameSimulation {
    const simulation = new GameSimulation(setup);
    simulation.advanceTo(0, PEDALLING);
    simulation.advanceTo(300_000, PEDALLING);
    return simulation;
  }

  /** The same ride, never backgrounded, run for the seconds the bound allows. */
  function unstalledRide(setup: SimulationSetup): GameSimulation {
    const simulation = new GameSimulation(setup);
    simulation.advanceTo(0, PEDALLING);
    const boundMs = MAXIMUM_STEPS_PER_ADVANCE * SIMULATION_STEP_SECONDS * 1000;
    for (let nowMs = 250; nowMs <= boundMs; nowMs += 250) {
      simulation.advanceTo(nowMs, PEDALLING);
    }
    return simulation;
  }

  function ghostMarker(setup: SimulationSetup, state: GameState): RiderMarker | undefined {
    return sceneFrame({
      profile: setup.profile,
      origin: corridorOrigin(setup.profile),
      state,
      ghost: GHOST,
    }).markers.find((marker) => marker.kind === 'ghost');
  }

  it('leaves the ghost where an unstalled ride of the same ridden time leaves it', () => {
    const setup = straightRoute();
    const stalled = stalledRide(setup);
    const smooth = unstalledRide(setup);

    // The two rides differ on the wall clock by the whole stall…
    expect(stalled.state.elapsed).toBeGreaterThan(smooth.state.elapsed + 280);
    // …and agree exactly on the road, which is #91's decoupling holding.
    expect(stalled.state.ridden).toBe(smooth.state.ridden);
    expect(stalled.state.ride.distance).toBe(smooth.state.ride.distance);

    // So the ghost is in the same place too, which is the criterion.
    expect(ghostMarker(setup, stalled.state)).toEqual(ghostMarker(setup, smooth.state));
  });

  it('does not place the ghost where the wall clock would have put it', () => {
    const setup = straightRoute();
    const stalled = stalledRide(setup);

    // The state the defect produced: the racing clock carrying the whole stall.
    // Asserting the difference is what stops the test above passing vacuously —
    // two markers can agree because both are clamped to the same corridor end.
    const onTheWallClock = { ...stalled.state, ridden: stalled.state.elapsed };

    expect(ghostMarker(setup, stalled.state)).not.toEqual(ghostMarker(setup, onTheWallClock));
  });

  it('does not declare the attempt finished on time the rider never rode', () => {
    const setup = straightRoute();
    const stalled = stalledRide(setup);

    // GHOST lasts 40 s. Five minutes of wall clock is past that; ten seconds of
    // riding is not, and the rider is still racing it.
    expect(stalled.state.elapsed).toBeGreaterThan(GHOST.totalTime);
    expect(stalled.state.ridden).toBeLessThan(GHOST.totalTime);
    expect(ghostFinished(GHOST, stalled.state)).toBe(false);
  });
});

describe('the chase camera', () => {
  it('faces the way the road goes', () => {
    const setup = straightRoute();
    const frame = sceneFrame({
      profile: setup.profile,
      origin: corridorOrigin(setup.profile),
      state: atStartLine(setup.profile),
    });

    // The route runs due north, so the heading is +z and not -z.
    expect(frame.camera.headingZ).toBeGreaterThan(0.9);
    expect(Math.abs(frame.camera.headingX)).toBeLessThan(0.1);
  });

  /**
   * #424. `camera.ts` §`cameraRig` pitches the camera by two road heights, and
   * this is the only place they are produced. `straightRoute` climbs at a
   * steady 2 %, so both have a known value.
   */
  it('reads the road’s height under the camera and at the look-ahead', () => {
    const setup = straightRoute();
    const start = atStartLine(setup.profile);
    const { camera } = sceneFrame({
      profile: setup.profile,
      origin: corridorOrigin(setup.profile),
      state: { ...start, ride: { ...start.ride, distance: metres(1_000) } },
    });

    // ⚠️ Both directions, and against the grade rather than against each
    // other: a pose that carried `y` for both would satisfy "finite" and hold
    // the camera level over every hill for ever.
    expect(camera.eyeRoadY - camera.y).toBeCloseTo(-0.02 * CAMERA_BEHIND_METRES, 2);
    expect(camera.targetRoadY - camera.y).toBeCloseTo(0.02 * CAMERA_TARGET_AHEAD_METRES, 2);
  });

  it('clamps the height under the camera at the start line, where there is no road behind', () => {
    const setup = straightRoute();
    const { camera } = sceneFrame({
      profile: setup.profile,
      origin: corridorOrigin(setup.profile),
      state: atStartLine(setup.profile),
    });

    // To the centimetre: the profile is smoothed, so the first point and the
    // rider on it differ by about a millimetre.
    expect(camera.eyeRoadY).toBeCloseTo(camera.y, 2);
    // The look-ahead is not clamped here, so the two are not simply both `y`.
    expect(camera.targetRoadY).toBeGreaterThan(camera.y + 0.4);
  });

  it('faces the way the road goes on a route that does not run north', () => {
    // ⚠️ **The test above passes for the wrong reason and cannot notice.** Its
    // fixture runs due north, which is also the arbitrary heading `cameraPose`
    // falls back to when it has no next point to take a direction from — so a
    // camera that had given up and a camera that had read the road were
    // indistinguishable in it.
    //
    // They were not the same thing. Before #253 every corridor point behind a
    // point-to-point route's start clamped to a route distance of nought, so
    // the search for the rider's own odometer stopped at the FIRST of them and
    // `centre[index + 1]` was the identical clamped point. A rider on an
    // east-running route was given a camera looking north — sideways at the
    // road — for the first sixty metres of every ride. Matching on the
    // unwrapped odometer picks the point the rider is actually at, and its
    // neighbour is a real one.
    const perDegreeLongitude = 111_320 * Math.cos((51.5 * Math.PI) / 180);
    const points: RoutePoint[] = [];
    for (let index = 0; index <= 200; index += 1) {
      points.push({
        position: geographicPosition(
          degreesLatitude(51.5),
          degreesLongitude(-0.12 + (index * 10) / perDegreeLongitude),
        ),
        elevation: altitudeMetres(0),
      });
    }
    const profile = routeProfile(points);

    const frame = sceneFrame({
      profile,
      origin: corridorOrigin(profile),
      state: atStartLine(profile),
    });

    // East is `−x` since #583 (`terrain.ts` §`localGroundPosition`).
    expect(frame.camera.headingX).toBeLessThan(-0.9);
    expect(Math.abs(frame.camera.headingZ)).toBeLessThan(0.1);
  });

  it('never produces a degenerate heading, which renders as a black screen', () => {
    // A corridor of one point has no next point to take a direction from. `three`
    // resolves a zero-length look-at to NaN and draws nothing.
    const setup = straightRoute();
    const corridor = {
      centre: [{ x: 0, y: 0, z: 0, distance: 0, along: 0 }],
      vertices: new Float32Array(6),
      colours: new Float32Array(6),
      indices: new Uint32Array(0),
      quadCount: 0,
      retraced: new Uint8Array(1),
    };
    const pose = cameraPose(corridor, 0, 0);

    expect(Number.isFinite(pose.headingX)).toBe(true);
    expect(Number.isFinite(pose.headingZ)).toBe(true);
    expect(Math.hypot(pose.headingX, pose.headingZ)).toBeCloseTo(1, 6);
    expect(setup.profile.totalDistance).toBeGreaterThan(0);
  });
});

describe('a loop, once the rider has been round once (#253)', () => {
  /** Where a marker of a kind ended up, in the corridor's local metres. */
  function placed(frame: SceneFrame, kind: RiderMarker['kind']): readonly [number, number] {
    const marker = frame.markers.find((each) => each.kind === kind);
    expect(marker).toBeDefined();
    return [marker?.x ?? Number.NaN, marker?.z ?? Number.NaN];
  }

  /** How far apart two placements are, on the ground. */
  function apart(a: readonly [number, number], b: readonly [number, number]): number {
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
  }

  /** The rider `odometer` metres in, with a bot a hundred metres up the road. */
  function frameAt(setup: SimulationSetup, odometer: number): SceneFrame {
    const base = atStartLine(setup.profile);
    return sceneFrame({
      profile: setup.profile,
      origin: corridorOrigin(setup.profile),
      state: { ...base, ride: { ...base.ride, distance: metres(odometer) } },
      botDistance: odometer + 100,
    });
  }

  it('draws the rider and the bot in two places, not one', () => {
    // ⚠️ The defect in one assertion. Both odometers are unwrapped and every
    // corridor point's route distance was wrapped, so from lap two onward every
    // point compared smaller than the value being searched for and BOTH markers
    // landed on the corridor's far end — two riders, one place, for the rest of
    // the ride.
    const setup = loopRoute();
    const total: number = setup.profile.totalDistance;

    const frame = frameAt(setup, total + 200);

    const between = apart(placed(frame, 'rider'), placed(frame, 'bot'));
    expect(between).toBeGreaterThan(50);
    expect(between).toBeLessThan(150);
  });

  it('draws them where lap one drew them, because a loop comes back round', () => {
    const setup = loopRoute();
    const total: number = setup.profile.totalDistance;

    const lapOne = frameAt(setup, 200);
    const lapTwo = frameAt(setup, total + 200);

    expect(apart(placed(lapOne, 'rider'), placed(lapTwo, 'rider'))).toBeLessThan(1);
    expect(apart(placed(lapOne, 'bot'), placed(lapTwo, 'bot'))).toBeLessThan(1);
    // And the camera goes with them, rather than being left at the far end of
    // the corridor looking at road the rider is nowhere near. It is placed by
    // the same lookup, so it failed in the same way and is fixed by the same
    // line — which is exactly why it is asserted here rather than assumed.
    expect(
      Math.hypot(lapOne.camera.x - lapTwo.camera.x, lapOne.camera.z - lapTwo.camera.z),
    ).toBeLessThan(1);
  });

  it('leaves the odometers unwrapped, so the HUD still reads a lap as a lap', () => {
    // ⚠️ #253's second acceptance criterion, and the same bug facing the other
    // way: wrapping the odometer would place the markers correctly and make a
    // bot about to lap the rider read as level with them. `pacer/gap.ts`'s
    // header argues the whole case; this is the assertion that stops the fix
    // being applied on the wrong side of the seam, in the package that would
    // apply it.
    const setup = loopRoute();
    const total: number = setup.profile.totalDistance;
    const base = atStartLine(setup.profile);
    const state = { ...base, ride: { ...base.ride, distance: metres(200) } };

    const gap = pacerGap(gapAgainst(state, 200 + total));

    expect(gap.metres).toBeCloseTo(total, 6);
  });
});

describe('the frame carries the scenery for the road it drew', () => {
  function frameAt(
    setup: SimulationSetup,
    odometer: number,
    scatterItems?: number,
    structureItems?: number,
  ): SceneFrame {
    const base = atStartLine(setup.profile);
    return sceneFrame({
      profile: setup.profile,
      origin: corridorOrigin(setup.profile),
      state: { ...base, ride: { ...base.ride, distance: metres(odometer) } },
      ...(scatterItems === undefined ? {} : { scatterItems }),
      ...(structureItems === undefined ? {} : { structureItems }),
    });
  }

  /**
   * The frame's natural scenery — what `scatter.ts` placed — without the
   * structures `settlements.ts` puts in front of it since #460. The budget
   * assertions below are about the scatter budget, and a structure is on a
   * budget of its own.
   */
  function natural(frame: SceneFrame): readonly ScatterItem[] {
    return frame.scatter.filter((item) => (SCATTER_KINDS as readonly string[]).includes(item.kind));
  }

  /** The structures a frame carries, which lead it — #460. */
  function built(frame: SceneFrame): readonly ScatterItem[] {
    return frame.scatter.filter((item) =>
      (STRUCTURE_KINDS as readonly string[]).includes(item.kind),
    );
  }

  /** Where a frame's scatter sits along the route: the fixture runs north. */
  function reach(frame: SceneFrame): { readonly nearest: number; readonly furthest: number } {
    const zs = frame.scatter.map((item) => item.z);
    return { nearest: Math.min(...zs), furthest: Math.max(...zs) };
  }

  it('places scenery beside a road that has some', () => {
    // ⚠️ The whole point of asserting this in `scene.ts` rather than only in
    // `scatter.test.ts`: a `sceneFrame` that carried `scatter: []` would leave
    // every assertion in that file green and put nothing on screen. #240 names
    // that defect shape for this epic and `port.ts` repeats it.
    const setup = straightRoute();

    expect(frameAt(setup, 0).scatter.length).toBeGreaterThan(0);
  });

  it('never hands the renderer more than the budget', () => {
    const setup = straightRoute();

    expect(natural(frameAt(setup, 600)).length).toBeLessThanOrEqual(SCATTER_MAX_ITEMS);
    // And since #460, the structures on their own budget.
    expect(built(frameAt(setup, 600)).length).toBeLessThanOrEqual(STRUCTURE_MAX_ITEMS);
  });

  it('puts the structures first and on their own budget — #460', () => {
    // The belt spends its budget in frame order, so a structure that came after
    // the scenery could be the one a full belt dropped: a house lost to a tree
    // on the far side of the fog. And the rung's structure budget is spent here,
    // where the placing is, for #245's reason.
    const profile = lakeValleyFarmland();
    const setup = { ...straightRoute(), profile };
    const frame = frameAt(setup, 1_200);
    const kinds = frame.scatter.map((item) =>
      (STRUCTURE_KINDS as readonly string[]).includes(item.kind) ? 'built' : 'natural',
    );
    expect(kinds.indexOf('natural')).toBeGreaterThan(kinds.lastIndexOf('built'));
    expect(built(frame).length).toBeGreaterThan(10);
    expect(built(frameAt(setup, 1_200, undefined, 10)).length).toBe(10);
  });

  it('spends the rung\u2019s budget rather than the target rung\u2019s \u2014 #245', () => {
    // ⚠️ **This is where a throttling phone actually saves the work**, and it is
    // a different saving from the one `ScatterBelt.setBudget` makes with the
    // same number: the items are not *placed*, so the sort over three hundred
    // candidates does not run on the thread GATT notifications arrive on. A
    // rung applied only in the renderer leaves that cost exactly where it was.
    const setup = straightRoute();
    const floor = qualitySettings(4).scatterItems;

    const atTheTop = natural(frameAt(setup, 600)).length;
    const atTheFloor = natural(frameAt(setup, 600, floor)).length;

    // ⚠️ **At most the floor, where it used to be exactly the floor — #460.**
    // The budget is spent on placing, and then the scenery that stands in a
    // village's gardens is taken out (`settlements.ts` §`clearOfBuildings`),
    // so a frame beside houses carries a few fewer than it placed. The rung is
    // still what bounds it, and still binds: nowhere near the top rung's count.
    expect(atTheFloor).toBeLessThanOrEqual(floor);
    // ⚠️ And fewer again since #4833: what a frame ahead has no room for is not
    // drawn in this one either (`scatter.ts` §`SteadyBudget`). 48 of 60 here.
    expect(atTheFloor).toBeGreaterThan(floor * 0.75);
    // Non-vacuity: the top rung has to be carrying more than the floor allows,
    // or this fixture is too sparse for the budget to bind and the assertion
    // above is about a route rather than about a rung.
    expect(atTheTop).toBeGreaterThan(floor);
  });

  it('carries the target rung\u2019s budget when no rung is named \u2014 #245', () => {
    // `atStartLine` and the browser harness build frames with no quality state
    // behind them. Absent has to mean "as much as this program ever draws"
    // rather than "none", or a harness page would render an empty verge and a
    // reviewer would read it as the world being broken.
    const setup = straightRoute();

    expect(frameAt(setup, 600).scatter.length).toBe(
      frameAt(setup, 600, qualitySettings(0).scatterItems, qualitySettings(0).structureItems)
        .scatter.length,
    );
  });

  it('covers the corridor it built and not some other stretch of road', () => {
    // The span is taken from the corridor's own first and last points, so the
    // scenery moves with the rider by construction. A frame 600 m up the road
    // that still carried the start line's trees would be a world that scrolled
    // without moving.
    const setup = straightRoute();
    const atStart = reach(frameAt(setup, 0));
    const alongTheWay = reach(frameAt(setup, 600));

    expect(atStart.furthest).toBeLessThan(VIEW_AHEAD_METRES + 20);
    expect(alongTheWay.nearest).toBeGreaterThan(600 - VIEW_BEHIND_METRES - 20);
    expect(alongTheWay.furthest).toBeLessThan(600 + VIEW_AHEAD_METRES + 20);
  });

  it('gives one place one world, however many times it is asked', () => {
    const setup = straightRoute();

    expect(frameAt(setup, 600).scatter).toEqual(frameAt(setup, 600).scatter);
  });

  it('brings the same scenery back round on lap two of a loop', () => {
    // The seam, through the frame: a rider rejoining a loop rides past the
    // trees they rode past on lap one. #243's own criterion is asserted on
    // `scatterAt`; this is the one that says `scene.ts` passes it odometers it
    // can wrap rather than something it has already wrapped itself.
    const setup = loopRoute();
    const total: number = setup.profile.totalDistance;

    const lapOne = frameAt(setup, 200).scatter;
    const lapTwo = frameAt(setup, total + 200).scatter;

    expect(lapOne.length).toBeGreaterThan(0);
    expect(lapTwo.length).toBe(lapOne.length);
    expect(lapTwo.map((item) => item.kind)).toEqual(lapOne.map((item) => item.kind));
    for (let index = 0; index < lapOne.length; index += 1) {
      const one = lapOne[index] as ScatterItem;
      const two = lapTwo[index] as ScatterItem;
      expect(Math.hypot(one.x - two.x, one.z - two.z)).toBeLessThan(1);
    }
  });
});

/**
 * A marker slides along the road rather than snapping to a corridor point —
 * #323.
 *
 * ⚠️ **The other half of "the world steps rather than moves", and the half
 * that decides whether interpolating the *simulation* is visible at all.**
 * `markerAt` placed a marker at the corridor point nearest its distance, so a
 * bot or a ghost moved in whole corridor points — about ten metres at a
 * route's nominal grid. Handing it a distance interpolated between two
 * simulation steps, a centimetre at a time, would have changed nothing on
 * screen for a second at a time and then jumped: the interpolation would have
 * been computed, tested, green, and thrown away by the next function down.
 * That is this repository's own named defect shape (`port.ts`, #240) reached
 * from inside `game/`.
 *
 * The rider's own marker was the exception, and it is why this was hard to
 * see: the corridor is *built* from the rider's distance, so a point lands on
 * the rider by construction and only the bot and the ghost were coarse.
 */
describe('a marker slides along the road rather than snapping to a corridor point — #323', () => {
  const setup = straightRoute();
  const origin = corridorOrigin(setup.profile);

  /** A frame with the rider at 100 m and the bot wherever it is asked for. */
  function botAt(distance: number): RiderMarker {
    const base = atStartLine(setup.profile);
    const frame = sceneFrame({
      profile: setup.profile,
      origin,
      state: { ...base, ride: { ...base.ride, distance: metres(100) } },
      botDistance: distance,
    });
    const marker = frame.markers.find((each) => each.kind === 'bot');
    expect(marker).toBeDefined();
    return marker as RiderMarker;
  }

  it('moves the bot for a step far smaller than the corridor’s own spacing', () => {
    // Two metres, against a corridor sampled every ten. Snapping to the
    // nearest point puts both in exactly the same place.
    const from = botAt(200);
    const to = botAt(202);

    const moved = Math.hypot(to.x - from.x, to.z - from.z);
    expect(moved).toBeGreaterThan(1.9);
    expect(moved).toBeLessThan(2.1);
  });

  it('places it in proportion between the two points either side', () => {
    const before = botAt(200);
    const after = botAt(210);
    const between = botAt(205);

    expect(between.z).toBeCloseTo((before.z + after.z) / 2, 3);
    expect(between.x).toBeCloseTo((before.x + after.x) / 2, 3);
  });

  it('anchors the camera on the rider, not on the corridor point nearest them', () => {
    // ⚠️ **Sub-step, and a test is the only thing that says which of the two it
    // is.** The corridor is built *from* the rider's distance, so the point
    // before them sits at a FIXED offset — it moves one-for-one with the rider
    // and a camera placed on it is just as smooth. It is simply in the wrong
    // place, by up to one corridor step, and nothing about motion can see
    // that. `cameraPose` returning the interpolated position rather than the
    // point it follows is what this pins.
    const base = atStartLine(setup.profile);
    const frame = sceneFrame({
      profile: setup.profile,
      origin,
      state: { ...base, ride: { ...base.ride, distance: metres(107.3) } },
      // ⚠️ The rider BESIDE the road on `racingLine` — a Delivery round's, a
      // lap race's — whose camera stands straight back along the road. Since
      // #2422 an ordinary ride's eye stands on the drawn path behind the
      // rider, and `bend-easing.test.ts` holds that camera on its rider.
      uneased: true,
    });
    const rider = frame.markers.find((each) => each.kind === 'rider');

    expect(frame.camera.x).toBeCloseTo(rider?.x ?? Number.NaN, 6);
    expect(frame.camera.y).toBeCloseTo(rider?.y ?? Number.NaN, 6);
    expect(frame.camera.z).toBeCloseTo(rider?.z ?? Number.NaN, 6);
  });

  it('keeps a heading at the corridor’s far end, where the position stops moving', () => {
    // ⚠️ The degenerate-heading case, reached from the direction interpolation
    // opens: at the far end the placement clamps, so a heading measured from
    // the *interpolated* point to the next one is zero-length and falls
    // through to the arbitrary north below — a camera that swings sideways for
    // a rider at the end of a point-to-point route. Measuring it between the
    // two corridor points either side cannot become degenerate that way.
    const perDegreeLongitude = 111_320 * Math.cos((51.5 * Math.PI) / 180);
    const points: RoutePoint[] = [];
    for (let index = 0; index <= 200; index += 1) {
      points.push({
        position: geographicPosition(
          degreesLatitude(51.5),
          degreesLongitude(-0.12 + (index * 10) / perDegreeLongitude),
        ),
        elevation: altitudeMetres(0),
      });
    }
    const profile = routeProfile(points);
    const corridor = roadCorridor(profile, corridorOrigin(profile), 100);
    const farEnd = corridor.centre[corridor.centre.length - 1];

    const pose = cameraPose(corridor, (farEnd?.along ?? 0) + 50, 0);

    // The route runs due east, and so does the camera at its far end — `−x`
    // since #583.
    expect(pose.headingX).toBeLessThan(-0.9);
    expect(Math.abs(pose.headingZ)).toBeLessThan(0.1);
  });

  it('still clamps a bot beyond the corridor to its far end rather than extrapolating', () => {
    // `markerAt`'s own promise, unchanged: a rider far enough ahead to be
    // outside the built corridor is drawn at its far end rather than floating
    // in space beyond it, and the exact gap is the HUD's job.
    const beyond = botAt(5_000);
    const further = botAt(50_000);

    // ⚠️ **Position by position rather than whole marker, since #368.** The two
    // are drawn at the same place and their cranks are at different angles,
    // because a crank angle is taken from the odometer the clamp discarded —
    // which is the point of `scene.ts` §`pedalling` and is asserted there.
    expect([beyond.x, beyond.y, beyond.z]).toEqual([further.x, further.y, further.z]);
    expect([beyond.headingX, beyond.headingZ]).toEqual([further.headingX, further.headingZ]);
    const base = atStartLine(setup.profile);
    const frame = sceneFrame({
      profile: setup.profile,
      origin,
      state: { ...base, ride: { ...base.ride, distance: metres(100) } },
    });
    const farEnd = frame.corridor.centre[frame.corridor.centre.length - 1];
    expect(beyond.z).toBeCloseTo(farEnd?.z ?? Number.NaN, 6);
  });
});

/**
 * Every marker says which way it is facing, and the rider says where its cranks
 * are — #349.
 *
 * ⚠️ **All three are bicycles since #368**, and this note used to say the bot
 * and the ghost were *"still a cone and an octahedron, both of which look the
 * same from every side"*. A reviewer who remembers that is reading the old
 * file: every marker now has a front, and a bicycle sideways on the road is the
 * most obviously wrong thing this frame could carry.
 */
describe('a marker that has a front — #349', () => {
  it('gives every marker the heading of the road at its own distance', () => {
    const setup = loopRoute();
    const frame = sceneFrame({
      profile: setup.profile,
      origin: corridorOrigin(setup.profile),
      state: atStartLine(setup.profile),
      // ⚠️ **The rider just short of the first corner of a square loop and the
      // bot just past it**, so the two are on perpendicular sides — the one
      // case where reading the camera's heading instead of the road's at each
      // marker gives an answer that is not merely imprecise but ninety degrees
      // wrong. Both are inside the built corridor, so neither is clamped.
      riderDistance: 380,
      botDistance: 420,
      // ⚠️ The riders BESIDE the road on `racingLine`, which face their own
      // road segment. Since #2422 an ordinary ride's riders face along the
      // drawn path, which rounds this corner a few metres early;
      // `bend-easing.test.ts` holds a marker's facing to that path.
      uneased: true,
    });

    const rider = frame.markers.find((each) => each.kind === 'rider');
    const bot = frame.markers.find((each) => each.kind === 'bot');
    expect(rider).toBeDefined();
    expect(bot).toBeDefined();
    for (const marker of frame.markers) {
      expect(Math.hypot(marker.headingX, marker.headingZ)).toBeCloseTo(1, 9);
    }
    // The rider faces the ROAD at its own distance: the tangent of the
    // corridor segment it is on, read here from the frame's own corridor.
    // ⚠️ To within a degree, not exactly, since #1995: a marker points from
    // its rear wheel to its front wheel, a bicycle's length of road, which
    // near a corner spans more than the one segment the road's heading is read
    // from. Until #1994 this compared the rider with the camera, because the
    // camera's heading WAS that tangent; it no longer is (below).
    const angle = (
      a: { headingX: number; headingZ: number } | undefined,
      b: { headingX: number; headingZ: number },
    ): number =>
      Math.acos(Math.min(1, (a?.headingX ?? 0) * b.headingX + (a?.headingZ ?? 0) * b.headingZ));
    const centre = frame.corridor.centre;
    let nearest = 0;
    for (let index = 1; index < centre.length; index += 1) {
      const here = centre[index];
      const best = centre[nearest];
      if (
        here !== undefined &&
        best !== undefined &&
        Math.hypot(here.x - (rider?.x ?? 0), here.z - (rider?.z ?? 0)) <
          Math.hypot(best.x - (rider?.x ?? 0), best.z - (rider?.z ?? 0))
      ) {
        nearest = index;
      }
    }
    const before = centre[nearest - 1];
    const after = centre[nearest + 1];
    expect(before).toBeDefined();
    expect(after).toBeDefined();
    const roadDx = (after?.x ?? 0) - (before?.x ?? 0);
    const roadDz = (after?.z ?? 0) - (before?.z ?? 0);
    const road = {
      headingX: roadDx / Math.hypot(roadDx, roadDz),
      headingZ: roadDz / Math.hypot(roadDx, roadDz),
    };
    expect(angle(rider, road)).toBeLessThan((1 * Math.PI) / 180);
    // ⚠️ **The rider no longer faces the way the camera does — #1994.** Until
    // then both were the road's tangent at the rider; the camera now looks at
    // the road up the route, which here is round the corner, so it is turned
    // from the rider's heading TOWARD the bot's side of the corner.
    const cross = (a: { headingX: number; headingZ: number } | undefined, b: typeof a): number =>
      (a?.headingX ?? 0) * (b?.headingZ ?? 0) - (a?.headingZ ?? 0) * (b?.headingX ?? 0);
    expect(Math.abs(cross(rider, frame.camera))).toBeGreaterThan(0.1);
    expect(Math.sign(cross(rider, frame.camera))).toBe(Math.sign(cross(rider, bot)));
    // The bot is round the corner and faces ninety degrees away.
    const between =
      (rider?.headingX ?? 0) * (bot?.headingX ?? 0) + (rider?.headingZ ?? 0) * (bot?.headingZ ?? 0);
    expect(between).toBeLessThan(0.2);
  });

  it("takes the rider's crank angle from the caller and nobody else's — #368", () => {
    // ⚠️ **This used to assert that the bot and the ghost carried none, and a
    // reviewer who remembers that is reading the old file.** All three pedal
    // since #368; what is still true is that only the rider's angle comes from
    // outside this file, because only the rider has a cadence to integrate.
    const setup = straightRoute();
    const frame = sceneFrame({
      profile: setup.profile,
      origin: corridorOrigin(setup.profile),
      state: atStartLine(setup.profile),
      botDistance: 120,
      ghost: GHOST,
      crankAngle: 2.5,
    });

    expect(frame.markers.find((each) => each.kind === 'rider')?.crankAngle).toBe(2.5);
    for (const marker of frame.markers.filter((each) => each.kind !== 'rider')) {
      expect(marker.crankAngle).toBeTypeOf('number');
      expect(marker.crankAngle).not.toBe(2.5);
    }
  });

  it("turns a simulated rider's cranks from its own odometer — #368", () => {
    // ⚠️ **From the odometer and not from the clamped position**, which is the
    // one way this could be wrong and still look right: `markerAt` clamps a bot
    // far up the road to the corridor's far end, so cranks taken from where it
    // is drawn would freeze the moment it passed the horizon — a claim that a
    // bot beyond the view has stopped pedalling.
    const setup = straightRoute();
    const origin = corridorOrigin(setup.profile);
    const state = atStartLine(setup.profile);
    const botAt = (distance: number) =>
      sceneFrame({ profile: setup.profile, origin, state, botDistance: distance }).markers.find(
        (each) => each.kind === 'bot',
      );

    // Half a development apart, so the two angles differ by π.
    const near = botAt(60);
    const alsoNear = botAt(60 + SIMULATED_DEVELOPMENT_METRES / 2);

    expect(near?.crankAngle).toBe(simulatedCrankAngle(60));
    expect(Math.abs((alsoNear?.crankAngle ?? 0) - (near?.crankAngle ?? 0))).toBeCloseTo(Math.PI, 6);

    // And past the corridor's end, where the two markers are drawn at the same
    // place and the cranks must not be.
    const beyond = botAt(5_000);
    const further = botAt(5_000 + SIMULATED_DEVELOPMENT_METRES / 4);

    expect(beyond?.z).toBeCloseTo(further?.z ?? Number.NaN, 6);
    expect(beyond?.crankAngle).not.toBe(further?.crankAngle);
  });

  it("stops a simulated rider's cranks when it stops — #368", () => {
    // The honesty half, and it falls out of the derivation rather than being
    // enforced: a bot that has not moved has not turned its cranks.
    const setup = straightRoute();
    const origin = corridorOrigin(setup.profile);
    const state = atStartLine(setup.profile);
    const angleAt = (distance: number) =>
      sceneFrame({ profile: setup.profile, origin, state, botDistance: distance }).markers.find(
        (each) => each.kind === 'bot',
      )?.crankAngle;

    expect(angleAt(90)).toBe(angleAt(90));
    expect(angleAt(0)).toBe(0);
  });

  it('leaves the cranks unsaid when the caller has no answer', () => {
    // `atStartLine` and the browser harness build frames with no ride behind
    // them, exactly as they do for the interpolated distance.
    const setup = straightRoute();
    const frame = sceneFrame({
      profile: setup.profile,
      origin: corridorOrigin(setup.profile),
      state: atStartLine(setup.profile),
    });

    expect(frame.markers[0]?.crankAngle).toBeUndefined();
    expect('crankAngle' in (frame.markers[0] ?? {})).toBe(false);
  });
});

/**
 * Level farmland with a village's worth of room on it — #460's own fixture for
 * the frame's ordering: 3 km of dead-level road at 40 m, low and dry.
 */
function lakeValleyFarmland() {
  return northRoute(3_000, () => 40);
}

describe('other real riders on the road — #783', () => {
  const setup = straightRoute();
  const frameWith = (
    remote: readonly { riderId: number; distanceMetres: number; speedMetresPerSecond: number }[],
  ) =>
    sceneFrame({
      profile: setup.profile,
      origin: corridorOrigin(setup.profile),
      state: {
        ...atStartLine(setup.profile),
        ride: { ...atStartLine(setup.profile).ride, distance: metres(400) },
      },
      remoteRiders: remote,
    });

  it('places each as a remote marker, after the rider, and none past the road it built', () => {
    const frame = frameWith([
      { riderId: 3, distanceMetres: 420, speedMetresPerSecond: 9 },
      { riderId: 8, distanceMetres: 380, speedMetresPerSecond: 9 },
      { riderId: 9, distanceMetres: 1_900, speedMetresPerSecond: 9 },
    ]);
    expect(frame.markers.map((marker) => marker.kind)).toEqual(['rider', 'remote', 'remote']);
  });

  it('turns their cranks from their own odometer, never an invented cadence', () => {
    const frame = frameWith([{ riderId: 3, distanceMetres: 437.5, speedMetresPerSecond: 9 }]);
    const remote = frame.markers.find((marker) => marker.kind === 'remote');
    expect(remote?.crankAngle).toBeCloseTo(simulatedCrankAngle(437.5), 9);
    const still = frameWith([{ riderId: 3, distanceMetres: 437.5, speedMetresPerSecond: 0 }]);
    expect(still.markers.find((marker) => marker.kind === 'remote')?.pedalling).toBe(0);
  });

  it('keeps two level remote riders apart, each on its own side', () => {
    const frame = frameWith([
      { riderId: 4, distanceMetres: 450, speedMetresPerSecond: 9 },
      { riderId: 5, distanceMetres: 450, speedMetresPerSecond: 9 },
    ]);
    const [a, b] = frame.markers.filter((marker) => marker.kind === 'remote');
    expect(Math.hypot((a?.x ?? 0) - (b?.x ?? 0), (a?.z ?? 0) - (b?.z ?? 0))).toBeGreaterThan(1);
  });

  it('carries the name the room gave a rider to their marker, and none to one it did not', () => {
    const frame = sceneFrame({
      profile: setup.profile,
      origin: corridorOrigin(setup.profile),
      state: {
        ...atStartLine(setup.profile),
        ride: { ...atStartLine(setup.profile).ride, distance: metres(400) },
      },
      remoteRiders: [
        {
          riderId: 3,
          distanceMetres: 420,
          speedMetresPerSecond: 9,
          label: 'Bea Ng',
          followed: true,
        },
        { riderId: 8, distanceMetres: 430, speedMetresPerSecond: 9 },
      ],
    });
    const [named, unnamed] = frame.markers.filter((marker) => marker.kind === 'remote');
    expect(named?.label).toBe('Bea Ng');
    // The followed flag rides along with the name, and only on the followed one.
    expect(named?.followed).toBe(true);
    expect('followed' in (unnamed ?? {})).toBe(false);
    expect('label' in (unnamed ?? {})).toBe(false);
    expect('label' in (frame.markers[0] ?? {})).toBe(false);
  });
});

describe('a lap race’s bots on the road — #1902', () => {
  const setup = straightRoute();
  const RIDER = 400;
  const input = (extra: Partial<SceneInput>): SceneInput => ({
    profile: setup.profile,
    origin: corridorOrigin(setup.profile),
    state: {
      ...atStartLine(setup.profile),
      ride: { ...atStartLine(setup.profile).ride, distance: metres(RIDER) },
    },
    ...extra,
  });
  const HIT = { glow: 0.8, scale: 1, spin: 0 } as const;

  it('draws each as a bot marker, after the rider, and none past the road it built', () => {
    const frame = sceneFrame(
      input({
        raceBots: [
          { distanceMetres: 430, speedMetresPerSecond: 9, lateralMetres: -1.75 },
          { distanceMetres: 380, speedMetresPerSecond: 9, lateralMetres: 0 },
          { distanceMetres: 1_900, speedMetresPerSecond: 9, lateralMetres: 1.75 },
        ],
      }),
    );
    expect(frame.markers.map((marker) => marker.kind)).toEqual(['rider', 'bot', 'bot']);
  });

  it('draws a bot on every frame it is in view, from far ahead until it is behind the camera (#2455)', () => {
    // #2455's check: the owner saw the field vanish once the rider led. A bot
    // in front of the camera's eye is drawn on every frame, wherever it is on
    // the road the frame built; it leaves the frame only once it is behind the
    // eye, where the forward-looking chase camera shows nothing.
    const eye = RIDER - CAMERA_BEHIND_METRES;
    const built = sceneFrame(input({})).corridor;
    const first = built.centre[0]?.along ?? Number.NaN;
    let drawnBehindEye = 0;
    // #2571: a metre a step, where it was a quarter: this case took 1.8 s under
    // coverage on a fast machine and the nightly's slowest runner is about 2.9
    // times slower (#1688), against Vitest's 5 s. A bot that left the frame did so
    // over a stretch of road, not a quarter metre of it.
    for (let distanceMetres = RIDER + 120; distanceMetres >= first - 10; distanceMetres -= 1) {
      const frame = sceneFrame(
        input({ raceBots: [{ distanceMetres, speedMetresPerSecond: 9, lateralMetres: 1.75 }] }),
      );
      const bots = frame.markers.filter((marker) => marker.racer === true);
      if (distanceMetres >= eye) {
        expect(bots, `a bot at ${String(distanceMetres)} m`).toHaveLength(1);
      }
      if (distanceMetres < eye && bots.length === 1) drawnBehindEye += 1;
      if (distanceMetres < first) expect(bots, `a bot at ${String(distanceMetres)} m`).toEqual([]);
    }
    // Behind the eye it is still placed for as long as the road runs back, out of sight.
    expect(drawnBehindEye).toBeGreaterThan(0);
  });

  it('marks a race’s bots as racers and the pacer as none, for the realistic world’s split (#1971)', () => {
    const frame = sceneFrame(
      input({
        botDistance: 420,
        raceBots: [{ distanceMetres: 430, speedMetresPerSecond: 9, lateralMetres: -1.75 }],
      }),
    );
    expect(frame.markers.map((marker) => [marker.kind, marker.racer])).toEqual([
      ['rider', undefined],
      ['bot', undefined],
      ['bot', true],
    ]);
  });

  it('says who each of the other riders is, a room’s and a race’s, and names nobody else — #5003', () => {
    // What `rider-detail.ts` holds a body by: a marker that said nothing would
    // flick between two bodies as it did before, and nothing else would show it.
    const drawn = (...order: readonly number[]) =>
      sceneFrame(
        input({
          botDistance: 420,
          ghost: GHOST,
          remoteRiders: order.map((riderId) => ({
            riderId,
            distanceMetres: RIDER + riderId,
            speedMetresPerSecond: 9,
          })),
          raceBots: order.map((each) => ({
            id: `bot-${String(each)}`,
            distanceMetres: RIDER + each,
            speedMetresPerSecond: 9,
            lateralMetres: 1.75,
          })),
        }),
      ).markers;
    for (const order of [
      [10, 20, 30],
      [30, 10, 20],
    ]) {
      const markers = drawn(...order);
      const named = (kind: RiderMarker['kind'], racer?: true) =>
        markers
          .filter((marker) => marker.kind === kind && marker.racer === racer)
          .map((marker) => [marker.who, Math.round(marker.z - (markers[0]?.z ?? 0))]);
      // By who they are, wherever they come in the frame's list: each at their own place.
      expect(new Map(named('remote') as [number, number][])).toEqual(
        new Map([10, 20, 30].map((each) => [each, each])),
      );
      expect(new Map(named('bot', true) as [string, number][])).toEqual(
        new Map([10, 20, 30].map((each) => [`bot-${String(each)}`, each])),
      );
      expect([...named('rider'), ...named('bot'), ...named('ghost')].map(([who]) => who)).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
    }
  });

  it('draws a bot in its lane away from the rider, its cranks turned from its own odometer', () => {
    const lanes = [-1.75, 0, 1.75];
    const placed = (bots: SceneInput['raceBots']) => {
      const made = input({ raceBots: bots });
      return placedRiders(made, sceneFrame(made).corridor);
    };
    const far = placed(
      lanes.map((lateralMetres, index) => ({
        distanceMetres: 440 + 20 * index,
        speedMetresPerSecond: 9,
        lateralMetres,
      })),
    );
    expect(far.slice(1).map((rider) => rider.lateral)).toEqual(lanes);
    expect(far[1]?.marker.crankAngle).toBeCloseTo(simulatedCrankAngle(440), 9);
    const stopped = placed([{ distanceMetres: 440, speedMetresPerSecond: 0, lateralMetres: 0 }]);
    expect(stopped[1]?.marker.pedalling).toBe(0);
  });

  it('moves a bot level with the rider aside of them, never inside them, and never off the road', () => {
    for (const lateralMetres of [-1.75, 0, 1.75]) {
      for (const steeredLateral of [undefined, -1.75, 0, 1.75]) {
        const made = input({
          steeredLateral,
          raceBots: [{ distanceMetres: RIDER, speedMetresPerSecond: 9, lateralMetres }],
        });
        const [rider, bot] = placedRiders(made, sceneFrame(made).corridor);
        const label = `lane ${lateralMetres}, steered ${String(steeredLateral)}`;
        const apart = Math.abs((bot?.lateral ?? 0) - (rider?.lateral ?? 0));
        expect(apart, label).toBeGreaterThanOrEqual(1.2 - 1e-9);
        expect(Math.abs(bot?.lateral ?? 0), label).toBeLessThanOrEqual(3.2);
      }
    }
  });

  it('moves a bot continuously as the rider steers across its lane, never jumping across them', () => {
    // #1963: the corridor is the road at the rider's distance, which neither the steering nor the
    // bots change, so it is built once. Building the whole scene for each of these 1,203 placings
    // timed out under the nightly coverage report; `placedRiders` is what is under test.
    const corridor = sceneFrame(input({})).corridor;
    for (const lateralMetres of [-1.75, 0, 1.75]) {
      let before: number | undefined;
      for (let step = -200; step <= 200; step += 1) {
        const made = input({
          steeredLateral: step / 100,
          raceBots: [{ distanceMetres: RIDER, speedMetresPerSecond: 9, lateralMetres }],
        });
        const bot = placedRiders(made, corridor)[1]?.lateral ?? 0;
        if (before !== undefined) {
          expect(
            Math.abs(bot - before),
            `lane ${lateralMetres}, steered ${step / 100}`,
          ).toBeLessThan(0.1);
        }
        before = bot;
      }
    }
  });

  it('carries each racer’s hit effect to its own marker, and none to a racer nothing hit', () => {
    const frame = sceneFrame(
      input({
        riderHit: HIT,
        raceBots: [
          { distanceMetres: 430, speedMetresPerSecond: 9, lateralMetres: 0, hit: HIT },
          { distanceMetres: 450, speedMetresPerSecond: 9, lateralMetres: 0 },
        ],
      }),
    );
    expect(frame.markers.map((marker) => marker.hit)).toEqual([HIT, HIT, undefined]);
    expect('hit' in (frame.markers[2] ?? {})).toBe(false);
    const ordinary = sceneFrame(input({}));
    expect('hit' in (ordinary.markers[0] ?? {})).toBe(false);
  });
});

describe('a lap race’s bots a lap apart on a loop — #2516', () => {
  // A loop of about 502 m, longer than the 460 m corridor, so a bot stands on it once at most.
  const loop = circuitRoute(80);
  const lap = loop.totalDistance as number;
  const RIDER = 300;
  const input = (riderAt: number, raceBots: SceneInput['raceBots']): SceneInput => ({
    profile: loop,
    origin: corridorOrigin(loop),
    state: {
      ...atStartLine(loop),
      ride: { ...atStartLine(loop).ride, distance: metres(riderAt) },
    },
    raceBots,
  });
  const racersAt = (riderAt: number, distanceMetres: number): readonly RiderMarker[] =>
    sceneFrame(
      input(riderAt, [{ distanceMetres, speedMetresPerSecond: 7, lateralMetres: 1.75 }]),
    ).markers.filter((marker) => marker.racer === true);

  it('draws a bot a lap down or a lap up where it stands on the road, its cranks from its own odometer', () => {
    const [own] = racersAt(RIDER, RIDER + 30);
    expect(own).toBeDefined();
    for (const distanceMetres of [RIDER + 30 - lap, RIDER + 30 + lap, RIDER + 30 + 2 * lap]) {
      const racers = racersAt(RIDER, distanceMetres);
      const label = `a bot ${String(Math.round((distanceMetres - RIDER - 30) / lap))} laps apart`;
      expect(racers, label).toHaveLength(1);
      expect(racers[0]?.x, label).toBeCloseTo(own?.x ?? Number.NaN, 6);
      expect(racers[0]?.z, label).toBeCloseTo(own?.z ?? Number.NaN, 6);
      // Its cranks turn from its own odometer, so a lap's move never jumps them.
      expect(racers[0]?.crankAngle, label).toBeCloseTo(simulatedCrankAngle(distanceMetres), 9);
    }
  });

  it('still draws no bot off the road the frame built, on whichever lap', () => {
    const built = sceneFrame(input(RIDER, [])).corridor.centre;
    const reach = (built.at(-1)?.along ?? Number.NaN) - RIDER;
    // Beyond the road's far end and short of the stretch behind, a lap round.
    const off = RIDER + (reach + lap - VIEW_BEHIND_METRES) / 2;
    expect(off - RIDER).toBeGreaterThan(reach);
    for (const distanceMetres of [off, off - lap, off + lap]) {
      expect(racersAt(RIDER, distanceMetres), String(distanceMetres)).toEqual([]);
    }
  });

  it('draws a bot a few centimetres short of the line at a race’s start, never throwing', () => {
    // A bot is drawn back from its newest step along its speed, so on the
    // first steps it could stand behind the line: a negative odometer.
    // `lapRaceDrawing` holds it at nought since #2544; the scene must not
    // throw on one handed in all the same.
    expect(racersAt(0, -0.01)).toHaveLength(1);
  });
});

describe('a room’s riders a lap apart on a loop — #2529', () => {
  // #2516's loop: about 502 m, longer than the 460 m corridor, so a rider stands on it once at most.
  const loop = circuitRoute(80);
  const lap = loop.totalDistance as number;
  const RIDER = 300;
  const input = (remoteRiders: readonly RemoteRiderInput[]): SceneInput => ({
    profile: loop,
    origin: corridorOrigin(loop),
    state: {
      ...atStartLine(loop),
      ride: { ...atStartLine(loop).ride, distance: metres(RIDER) },
    },
    remoteRiders,
  });
  // Read back as `sceneFrame` makes them: `placedRiders` on the frame's own corridor.
  const remotesAt = (distanceMetres: number, label?: string): readonly RiderMarker[] => {
    const scene = input([
      {
        riderId: 3,
        distanceMetres,
        speedMetresPerSecond: 9,
        ...(label === undefined ? {} : { label }),
      },
    ]);
    return placedRiders(scene, sceneFrame(scene).corridor)
      .map((placed) => placed.marker)
      .filter((marker) => marker.kind === 'remote');
  };

  it('draws a rider a lap down or a lap up where they stand on the road, their cranks from their own odometer', () => {
    const [own] = remotesAt(RIDER + 30);
    expect(own).toBeDefined();
    for (const distanceMetres of [RIDER + 30 - lap, RIDER + 30 + lap, RIDER + 30 + 2 * lap]) {
      const remotes = remotesAt(distanceMetres, 'Bea Ng');
      const label = `a rider ${String(Math.round((distanceMetres - RIDER - 30) / lap))} laps apart`;
      expect(remotes, label).toHaveLength(1);
      expect(remotes[0]?.x, label).toBeCloseTo(own?.x ?? Number.NaN, 6);
      expect(remotes[0]?.z, label).toBeCloseTo(own?.z ?? Number.NaN, 6);
      expect(remotes[0]?.label, label).toBe('Bea Ng');
      // Their cranks turn from their own odometer, so a lap's move never jumps them.
      expect(remotes[0]?.crankAngle, label).toBeCloseTo(simulatedCrankAngle(distanceMetres), 9);
    }
  });

  it('draws one a lap up just behind the rider and one a lap down just ahead as if on the rider’s lap', () => {
    // Close enough to the rider that the drawn order (#2427) blends their lags
    // with the standing rider's, and fast enough round the bend to lag by their
    // own easing: ordered by the raw odometer, a lap off, each is drawn by its own lag.
    const at = (behind: number, ahead: number): readonly RiderMarker[] =>
      sceneFrame(
        input([
          { riderId: 3, distanceMetres: behind, speedMetresPerSecond: 22 },
          { riderId: 4, distanceMetres: ahead, speedMetresPerSecond: 22 },
        ]),
      ).markers.filter((marker) => marker.kind === 'remote');
    const own = at(RIDER - 5, RIDER + 5);
    const lapped = at(RIDER - 5 + lap, RIDER + 5 - lap);
    expect(own).toHaveLength(2);
    expect(lapped).toHaveLength(2);
    own.forEach((marker, index) => {
      expect(lapped[index]?.x, String(index)).toBeCloseTo(marker.x, 6);
      expect(lapped[index]?.z, String(index)).toBeCloseTo(marker.z, 6);
    });
  });

  it('still draws no rider off the road the frame built, on whichever lap', () => {
    const built = sceneFrame(input([])).corridor.centre;
    const reach = (built.at(-1)?.along ?? Number.NaN) - RIDER;
    // Beyond the road's far end and short of the stretch behind, a lap round.
    const off = RIDER + (reach + lap - VIEW_BEHIND_METRES) / 2;
    expect(off - RIDER).toBeGreaterThan(reach);
    for (const distanceMetres of [off, off - lap, off + lap]) {
      expect(remotesAt(distanceMetres), String(distanceMetres)).toEqual([]);
    }
  });

  it('moves nobody by a lap on a road that is not a loop', () => {
    const road = northRoute(2_000, () => 10);
    const frame = sceneFrame({
      profile: road,
      origin: corridorOrigin(road),
      state: { ...atStartLine(road), ride: { ...atStartLine(road).ride, distance: metres(RIDER) } },
      // As far ahead as a lap of a loop as long as the road: no lap to be on.
      remoteRiders: [{ riderId: 3, distanceMetres: RIDER + 30 + 2_000, speedMetresPerSecond: 9 }],
    });
    expect(frame.markers.map((marker) => marker.kind)).toEqual(['rider']);
  });
});

/**
 * What each rider is doing reaches its marker — #1999: the inputs its drawn
 * position on the bicycle is chosen from (`posture.ts`). ⚠️ `RiderMarker.riding`
 * is optional the UNSAFE way round (absent draws the hoods), so this reads it
 * back off every kind of marker `sceneFrame` builds.
 */
describe('what each rider is doing, for the position it is drawn in — #1999', () => {
  const climb = hairpinRoute(20);
  const origin = corridorOrigin(climb);
  const start = atStartLine(climb);
  const ridingAt = (frame: SceneFrame, kind: RiderMarker['kind']) =>
    frame.markers.find((marker) => marker.kind === kind)?.riding;

  it('gives the rider their cadence, live power, grade and speed, and the pacer its own', () => {
    const state: GameState = {
      ...start,
      ride: { speed: metresPerSecond(6), distance: metres(200) },
      grade: gradePercent(4),
      input: { ...start.input, power: watts(320), live: true },
      ridden: seconds(20),
      bot: {
        state: { speed: metresPerSecond(5), distance: metres(230) },
        distanceOnRoute: metres(230),
        grade: gradePercent(4),
        power: watts(180),
      },
    };
    const frame = sceneFrame({
      profile: climb,
      origin,
      state,
      cadence: 62,
      botDistance: 230,
      ghost: GHOST,
      remoteRiders: [{ riderId: 3, distanceMetres: 220, speedMetresPerSecond: 7 }],
    });
    expect(ridingAt(frame, 'rider')).toEqual({ cadence: 62, power: 320, grade: 4, speed: 6 });
    expect(ridingAt(frame, 'bot')).toEqual({ cadence: undefined, power: 180, grade: 4, speed: 5 });
    // The ghost and a room's rider have their speed and the route's grade.
    for (const kind of ['ghost', 'remote'] as const) {
      const riding = ridingAt(frame, kind);
      expect(riding?.cadence, kind).toBeUndefined();
      expect(riding?.power, kind).toBeUndefined();
      expect(riding?.speed, kind).toBeGreaterThan(0);
      expect(riding?.grade, kind).toBeCloseTo(gradeAt(climb, metres(200)), 6);
    }
  });

  it('gives a rider whose power reading has dropped no power, which is not a power of nought', () => {
    const state: GameState = {
      ...start,
      ride: { speed: metresPerSecond(6), distance: metres(200) },
      input: { ...start.input, power: watts(0), live: false },
    };
    const frame = sceneFrame({ profile: climb, origin, state });
    expect(ridingAt(frame, 'rider')?.power).toBeUndefined();
    expect(ridingAt(frame, 'rider')?.cadence).toBeUndefined();
  });

  it('gives the rider their own speed, not the drawn one hurrying out of a bend', () => {
    // The owner fed 55 km/h in and the marker said about 63: 55 × 1.15, the
    // drawn rider giving a hairpin's lag back (`bend-easing.ts`). Found here
    // rather than typed: the first place past the hairpin where it does.
    const own = 55 / 3.6;
    const line = racingLine(climb);
    let past = Number.NaN;
    for (let at = 0; at < 1_500 && Number.isNaN(past); at += 1) {
      if (easedPlace(line, at, own).speed > own * (1 + GIVE_BACK_SHARE / 2)) past = at;
    }
    expect(past).not.toBeNaN();
    const input: SceneInput = {
      profile: climb,
      origin,
      state: {
        ...start,
        ride: { speed: metresPerSecond(own), distance: metres(past) },
        grade: gradePercent(-5),
      },
    };
    // Non-vacuity: the rider IS drawn behind their odometer, catching up.
    expect(drawnRiderDistance(input)).toBeLessThan(past);
    expect(ridingAt(sceneFrame(input), 'rider')?.speed).toBe(own);
  });

  it('gives the pacer and a room’s rider their own speeds too', () => {
    const own = 15;
    const line = racingLine(climb);
    let past = Number.NaN;
    for (let at = 0; at < 1_500 && Number.isNaN(past); at += 1) {
      if (easedPlace(line, at, own).speed > own * (1 + GIVE_BACK_SHARE / 2)) past = at;
    }
    expect(past).not.toBeNaN();
    const frame = sceneFrame({
      profile: climb,
      origin,
      state: {
        ...start,
        ride: { speed: metresPerSecond(own), distance: metres(past) },
        bot: {
          state: { speed: metresPerSecond(own), distance: metres(past) },
          distanceOnRoute: metres(past),
          grade: gradePercent(-5),
          power: watts(180),
        },
      },
      botDistance: past,
      remoteRiders: [{ riderId: 3, distanceMetres: past, speedMetresPerSecond: own }],
    });
    expect(ridingAt(frame, 'bot')?.speed).toBe(own);
    expect(ridingAt(frame, 'remote')?.speed).toBe(own);
  });

  it('gives the ghost its own replayed speed too — #2148', () => {
    // Refs #2148: the ghost's `ownSpeed` set back to its drawn speed passed
    // every test. A ghost that rode `own` m/s throughout, `ridden` seconds in,
    // is at the first place past the hairpin where the drawn one hurries.
    const own = 15;
    const line = racingLine(climb);
    let past = Number.NaN;
    for (let at = 0; at < 1_500 && Number.isNaN(past); at += 1) {
      if (easedPlace(line, at, own).speed > own * (1 + GIVE_BACK_SHARE / 2)) past = at;
    }
    expect(past).not.toBeNaN();
    const span = (2 * past) / own;
    const ghost = buildGhostTrack({
      elapsedSeconds: [0, span],
      distanceMetres: [0, own * span],
    });
    const frame = sceneFrame({
      profile: climb,
      origin,
      state: {
        ...start,
        ride: { speed: metresPerSecond(own), distance: metres(past) },
        ridden: seconds(past / own),
      },
      ghost,
    });
    expect(ridingAt(frame, 'ghost')?.speed).toBeCloseTo(own, 9);
  });

  it('gives a lap race’s bots their speed and grade', () => {
    const frame = sceneFrame({
      profile: climb,
      origin,
      state: { ...start, ride: { speed: metresPerSecond(6), distance: metres(200) } },
      raceBots: [{ distanceMetres: 230, speedMetresPerSecond: 8, lateralMetres: 1 }],
    });
    expect(ridingAt(frame, 'bot')).toEqual({
      cadence: undefined,
      power: undefined,
      grade: gradeAt(climb, metres(230)),
      speed: 8,
    });
  });
});
