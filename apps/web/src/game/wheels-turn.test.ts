// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The bicycles' wheels turn by the road that passes under them — #4944.
 *
 * What is held here, in jsdom: how far each kind of rider's wheels have turned
 * on the frames `sceneFrame` builds, along a road, round a lap, through a bend
 * and across an open-world view laid again; which vertices of the realistic
 * bicycle turn about which hub; and the order the shader turns them in. That
 * the belt hands each instance its marker's angle is
 * `realistic-textures.test.ts` §"#4944", and that the spokes move on the
 * screen is the nightly browser gate's.
 */

import { describe, expect, it } from 'vitest';

import { buildGhostTrack, metres, metresPerSecond, seconds } from '@onyourleft/domain';

import { RIDER_BICYCLE_PARTS, WHEEL_RADIUS, wheelAngle } from './bicycle';
import type { RiderMarker } from './port';
import { circuitRoute, hairpinRoute, northRoute } from './route-fixtures-testing';
import { drawnRiderDistance, placedRiders, type SceneInput } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin, roadCorridor } from './terrain';
import { realisticBicycleMeshes } from './three-renderer';

const TURN = 2 * Math.PI;

/** How far a wheel went from `before` to `after`, metres, forward or back by less than half a turn. */
function rolled(before: number | undefined, after: number | undefined): number {
  const by = ((((after ?? Number.NaN) - (before ?? Number.NaN)) % TURN) + TURN) % TURN;
  return (by > Math.PI ? by - TURN : by) * WHEEL_RADIUS;
}

/** One frame's riders, placed without the scenery. */
function markersAt(input: SceneInput): readonly RiderMarker[] {
  const corridor = roadCorridor(input.profile, input.origin, drawnRiderDistance(input));
  return placedRiders(input, corridor).map((placed) => placed.marker);
}

/** A ride on `profile` with the rider at `distance`, at `speed`, `ridden` seconds in. */
function ride(
  profile: SceneInput['profile'],
  distance: number,
  extra: Partial<SceneInput> = {},
  speed = 9,
  ridden = 60,
): SceneInput {
  const start = atStartLine(profile);
  return {
    profile,
    origin: corridorOrigin(profile),
    state: {
      ...start,
      ride: { distance: metres(distance), speed: metresPerSecond(speed) },
      ridden: seconds(ridden),
    },
    ...extra,
  };
}

/** Steady at 9 m/s, a sample a second. */
const GHOST = buildGhostTrack({
  elapsedSeconds: Array.from({ length: 200 }, (_, index) => index),
  distanceMetres: Array.from({ length: 200 }, (_, index) => index * 9),
});

describe('how far a wheel has turned — #4944', () => {
  it('is the distance over its own radius, both wheels’, in one turn’s range however long the ride', () => {
    expect(wheelAngle(0)).toBe(0);
    expect(wheelAngle(WHEEL_RADIUS)).toBeCloseTo(1, 12);
    expect(wheelAngle(WHEEL_RADIUS * TURN * 1.25)).toBeCloseTo(TURN / 4, 9);
    for (const distance of [-12, 1, 250_000]) {
      expect(wheelAngle(distance)).toBeGreaterThanOrEqual(0);
      expect(wheelAngle(distance)).toBeLessThan(TURN);
    }
    expect(wheelAngle(Number.NaN)).toBe(0);
    const wheels = RIDER_BICYCLE_PARTS.filter((part) => part.solid.shape === 'ring');
    expect(wheels.map((part) => part.name)).toEqual(['rear wheel', 'front wheel']);
    for (const { solid, y } of wheels) {
      if (solid.shape !== 'ring') throw new Error('a wheel is a ring');
      expect(solid.radius + solid.thickness).toBeCloseTo(WHEEL_RADIUS, 12);
      expect(y).toBe(WHEEL_RADIUS);
    }
  });

  it('is said of every kind of rider a frame draws, each by how far THAT rider has ridden', () => {
    const profile = northRoute(2_000, () => 0);
    const markers = markersAt(
      ride(profile, 400, {
        botDistance: 431.3,
        ghost: GHOST,
        remoteRiders: [{ riderId: 3, distanceMetres: 452.9, speedMetresPerSecond: 9 }],
      }),
    );
    expect(markers.map((marker) => [marker.kind, marker.wheelAngle])).toEqual([
      ['rider', wheelAngle(400)],
      ['bot', wheelAngle(431.3)],
      ['ghost', wheelAngle(540)],
      ['remote', wheelAngle(452.9)],
    ]);
    const [, racer] = markersAt(
      ride(profile, 400, {
        raceBots: [{ distanceMetres: 420.7, speedMetresPerSecond: 9, lateralMetres: 1 }],
      }),
    );
    expect(racer?.racer).toBe(true);
    expect(racer?.wheelAngle).toBe(wheelAngle(420.7));
  });

  it('stands still while the rider does, however long the ride’s clock runs', () => {
    const profile = northRoute(2_000, () => 0);
    const standing = (ridden: number) => markersAt(ride(profile, 400, {}, 0, ridden))[0];
    expect(standing(60)?.wheelAngle).toBe(wheelAngle(400));
    expect(standing(95)?.wheelAngle).toBe(standing(60)?.wheelAngle);
  });

  it('rolls on across the line of a lap without a jump, the rider’s and everyone else’s', () => {
    // A loop longer than the corridor, whose length is no whole number of the wheel's turns.
    const loop = circuitRoute(80);
    const lap: number = loop.totalDistance;
    const step = 0.25;
    expect(Math.abs(rolled(0, wheelAngle(lap)))).toBeGreaterThan(0.1);
    // As the rider crosses the line, and as the corridor's start and its far end do.
    for (const from of [lap - 3, lap + 50, 2 * lap - 40]) {
      const others = (at: number) => ({
        room: markersAt(
          ride(loop, at, {
            botDistance: at + 6,
            remoteRiders: [
              { riderId: 3, distanceMetres: at + 14 - lap, speedMetresPerSecond: 9 },
              { riderId: 4, distanceMetres: at + 22 + lap, speedMetresPerSecond: 9 },
            ],
          }),
        ),
        race: markersAt(
          ride(loop, at, {
            raceBots: [
              { distanceMetres: at + 14 - lap, speedMetresPerSecond: 9, lateralMetres: 1 },
            ],
          }),
        ),
      });
      let before = others(from);
      expect(before.room.map((marker) => marker.kind)).toEqual([
        'rider',
        'bot',
        'remote',
        'remote',
      ]);
      expect(before.race.map((marker) => marker.kind)).toEqual(['rider', 'bot']);
      // One a lap down or up is drawn on the rider's lap (#2516, #2529), and its
      // wheels are still where ITS ride has them, not a lap's worth away.
      for (const [marker, distance] of [
        [before.room[2], from + 14 - lap],
        [before.room[3], from + 22 + lap],
        [before.race[1], from + 14 - lap],
      ] as const) {
        expect(rolled(wheelAngle(distance), marker?.wheelAngle)).toBeCloseTo(0, 6);
      }
      for (let at = from + step; at < from + 30; at += step) {
        const after = others(at);
        for (const mode of ['room', 'race'] as const) {
          for (const [index, marker] of after[mode].entries()) {
            expect(
              rolled(before[mode][index]?.wheelAngle, marker.wheelAngle),
              `${mode} ${marker.kind} ${String(index)} at ${String(at)}`,
            ).toBeCloseTo(step, 6);
          }
        }
        before = after;
      }
    }
  });

  it('rolls by the road that passes under the bicycle AS DRAWN, eased off through a bend', () => {
    // A hairpin the drawn rider slows into (#1998): their place lags the
    // odometer, and wheels turned by the odometer would slip on the road.
    const profile = hairpinRoute(20);
    const at = (distance: number) => ride(profile, distance, {}, 14);
    let slowest = Number.POSITIVE_INFINITY;
    for (let distance = 300; distance < 520; distance += 0.5) {
      const [before, after] = [at(distance), at(distance + 0.5)];
      const drawn = drawnRiderDistance(after) - drawnRiderDistance(before);
      slowest = Math.min(slowest, drawn);
      expect(
        rolled(markersAt(before)[0]?.wheelAngle, markersAt(after)[0]?.wheelAngle),
        `at ${String(distance)}`,
      ).toBeCloseTo(drawn, 6);
    }
    // The control: somewhere in it the bicycle is drawn well short of the odometer's step.
    expect(slowest).toBeLessThan(0.4);
  });

  it('does not jump where an open-world view is laid again from further along the ride', () => {
    const profile = northRoute(2_000, () => 0);
    const markers = (startsAt: number) =>
      markersAt(
        ride(profile, 700 - startsAt, { profileStartsAt: startsAt, botDistance: 712 - startsAt }),
      ).map((marker) => marker.wheelAngle ?? Number.NaN);
    const [rider, bot] = markers(137.4);
    expect(rider).toBeCloseTo(markers(0)[0] ?? Number.NaN, 9);
    expect(bot).toBeCloseTo(markers(0)[1] ?? Number.NaN, 9);
    expect(rider).toBeCloseTo(wheelAngle(700), 9);
  });
});

describe('the realistic bicycle’s wheels — #4944', () => {
  const texture = (): never =>
    ({ image: { width: 512, height: 512 }, dispose: () => undefined }) as never;
  const bicycle = realisticBicycleMeshes(
    {
      rubberNormal: texture(),
      metalNormal: texture(),
      metalRoughness: texture(),
      paintRoughness: texture(),
    },
    2,
  );
  const [rear, front] = RIDER_BICYCLE_PARTS.filter((part) => part.solid.shape === 'ring');

  it('mark the tyre, the rim, the hub and the spokes of each with its own hub, and nothing else', () => {
    for (const name of ['rubber', 'metal'] as const) {
      const { geometry } = bicycle[name];
      const position = geometry.getAttribute('position');
      const hub = geometry.getAttribute('oylWheelHub');
      const steer = geometry.getAttribute('oylSteer');
      const found = new Map<number, number>();
      for (let at = 0; at < position.count; at += 1) {
        const z = hub.getX(at);
        found.set(z, (found.get(z) ?? 0) + 1);
        const wheel = [rear, front].find((each) => Math.fround(each?.z ?? 0) === z);
        if (wheel === undefined) {
          expect(z).toBe(0);
          // Rubber that is no tyre: the bar, the hoods, the post and the saddle, above both wheels.
          expect(position.getY(at)).toBeGreaterThan(2 * WHEEL_RADIUS);
          continue;
        }
        expect(
          Math.hypot(position.getY(at) - wheel.y, position.getZ(at) - wheel.z),
        ).toBeLessThanOrEqual(WHEEL_RADIUS + 1e-6);
        // The front one turns with the bars as well, and the rear one does not.
        expect(steer.getX(at)).toBe(wheel === front ? 1 : 0);
      }
      const each = found.get(Math.fround(rear?.z ?? 0)) ?? 0;
      expect(each, name).toBeGreaterThan(100);
      expect(found.get(Math.fround(front?.z ?? 0)), name).toBe(each);
      // The metal is wheels and nothing else.
      expect(found.has(0), name).toBe(name === 'rubber');
    }
    // The paint has no wheel in it, and the cranks turn by their own matrix.
    for (const { geometry } of [bicycle.frame, bicycle.cranks]) {
      expect(geometry.hasAttribute('oylWheelHub')).toBe(false);
    }
  });

  it('are turned about their axle in the shader, and only then steered', () => {
    const compiled = (material: unknown): string => {
      const shader = {
        vertexShader:
          '#include <common>\n#include <fog_pars_vertex>\nvoid main() {\n#include <beginnormal_vertex>\n#include <begin_vertex>\n#include <color_vertex>\n#include <project_vertex>\n#include <fog_vertex>\n}',
        fragmentShader:
          '#include <common>\n#include <fog_pars_fragment>\nvoid main() {\n#include <clipping_planes_fragment>\n#include <map_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <emissivemap_fragment>\n#include <lights_fragment_end>\n#include <opaque_fragment>\n#include <fog_fragment>\n}',
        uniforms: {},
      };
      (material as { onBeforeCompile: (shader: object, renderer: object) => void }).onBeforeCompile(
        shader,
        {},
      );
      return shader.vertexShader;
    };
    for (const name of ['rubber', 'metal'] as const) {
      const vertex = compiled(bicycle[name].material);
      expect(vertex).toContain('attribute vec3 oylRiderInstance;');
      expect(vertex).toContain('attribute float oylWheelHub;');
      // `+Y` toward `+Z`: the top of a wheel goes the way the bicycle does.
      expect(vertex).toContain('float c = cos(oylRiderInstance.z);');
      expect(vertex).toContain('float s = sin(oylRiderInstance.z);');
      expect(vertex).toContain('return vec3(v.x, v.y * c - v.z * s, v.y * s + v.z * c);');
      expect(vertex).toContain(`vec3 oylAxle = vec3(0.0, ${String(WHEEL_RADIUS)}, oylWheelHub);`);
      for (const [turned, steered] of [
        ['objectNormal = oylRolled(objectNormal)', 'objectNormal = oylTurned(objectNormal'],
        ['transformed = oylAxle + oylRolled(transformed - oylAxle)', 'oylTurned(transformed - '],
      ] as const) {
        expect(vertex, turned).toContain(turned);
        expect(vertex.indexOf(turned), turned).toBeLessThan(vertex.indexOf(steered));
      }
    }
    // The paint, which holds no wheel, is given nothing to turn.
    expect(compiled(bicycle.frame.material)).not.toContain('oylRolled');
    // And a program that turns wheels is never handed to a material that does not.
    const key = (material: unknown): string =>
      (material as { customProgramCacheKey: () => string }).customProgramCacheKey();
    expect(key(bicycle.metal.material)).not.toBe(key(bicycle.frame.material));
  });
});
