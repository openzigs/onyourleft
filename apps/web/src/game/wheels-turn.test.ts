// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The bicycles' wheels turn by the road that passes under them — #4944.
 *
 * What is held here, in jsdom: how far each kind of rider's wheels have turned
 * on the frames `sceneFrame` builds, along a road, round a lap, through a bend
 * and across an open-world view laid again; which vertices of the realistic
 * bicycle turn about which hub; and what the shader turns them by. That
 * the belt hands each instance its marker's angle is
 * `realistic-textures.test.ts` §"#4944", and that the spokes move on the
 * screen is the nightly browser gate's.
 */

import { describe, expect, it } from 'vitest';

import { buildGhostTrack, metres, metresPerSecond, seconds } from '@onyourleft/domain';

import {
  AERO_BIKE_PAINT,
  AERO_BIKE_PARTS,
  AERO_CRANK_REST_RADIANS,
  AERO_FRONT_HUB_Z,
  AERO_REAR_HUB_Z,
  AERO_RING_TEETH,
  aeroBikePart,
  jockeyRatio,
  DISC_BLURRED_GREY,
  SPOKE_HAZE_GREY,
  SWEPT_COVER_GLSL,
  type AeroBikePart,
} from './aero-bike';
import { committedBicycle } from './aero-bike-testing';
import {
  CRANK_AXIS_Y,
  CRANK_AXIS_Z,
  RIDER_BICYCLE_PARTS,
  WHEEL_RADIUS,
  wheelAngle,
} from './bicycle';
import type { RiderMarker } from './port';
import { circuitRoute, hairpinRoute, northRoute } from './route-fixtures-testing';
import { drawnRiderDistance, placedRiders, type SceneInput } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin, roadCorridor } from './terrain';
import * as renderer from './three-renderer';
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

describe('the realistic bicycle’s moving parts — #4944, #5037', () => {
  /** The shader a material hands three, through every hook it carries. */
  const compiled = (material: unknown): { vertex: string; fragment: string } => {
    const shader = {
      vertexShader:
        '#include <common>\n#include <fog_pars_vertex>\nvoid main() {\n#include <uv_vertex>\n#include <beginnormal_vertex>\n#include <begin_vertex>\n#include <color_vertex>\n#include <project_vertex>\n#include <fog_vertex>\n}',
      fragmentShader:
        '#include <common>\n#include <fog_pars_fragment>\nvoid main() {\n#include <clipping_planes_fragment>\n#include <map_fragment>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <metalnessmap_fragment>\n#include <normal_fragment_maps>\n#include <emissivemap_fragment>\n#include <lights_fragment_end>\n#include <opaque_fragment>\n#include <fog_fragment>\n}',
      uniforms: {},
    };
    (material as { onBeforeCompile: (shader: object, renderer: object) => void }).onBeforeCompile(
      shader,
      {},
    );
    return { vertex: shader.vertexShader, fragment: shader.fragmentShader };
  };
  const number = (value: number): string =>
    Number.isInteger(value) ? `${String(value)}.0` : String(value);
  const middle = (y: number, z: number): string =>
    `vec3(${[0, y, z].map((value) => value.toFixed(9)).join(', ')})`;

  it('are told what they move with by the model, each wheel’s of its own hub', async () => {
    const { shapes } = await committedBicycle(renderer);
    for (const level of ['near', 'mid'] as const) {
      const { paint, parts } = shapes[level];
      const position = parts.getAttribute('position');
      const part = parts.getAttribute('oylBicyclePart');
      const fan = parts.getAttribute('oylSpokeFan');
      const found = new Set<string>();
      for (let at = 0; at < position.count; at += 1) {
        const name = AERO_BIKE_PARTS[part.getX(at)] ?? 'none';
        found.add(name);
        const hub = name.endsWith('R') ? AERO_REAR_HUB_Z : AERO_FRONT_HUB_Z;
        if (/^(wheel|spokes)/.test(name)) {
          expect(
            Math.hypot(position.getY(at) - WHEEL_RADIUS, position.getZ(at) - hub),
            name,
          ).toBeLessThanOrEqual(WHEEL_RADIUS + 1e-3);
        }
        // Only a spoke spreads.
        if (!name.startsWith('spokes')) expect(fan.getX(at), name).toBe(0);
      }
      // Every part that moves is in it, and nothing it does not know.
      expect(found, level).toEqual(new Set(AERO_BIKE_PARTS));
      // The paint has no wheel in it and is told only what steers.
      expect(paint.hasAttribute('oylBicyclePart')).toBe(false);
      expect(paint.hasAttribute('oylSteer')).toBe(true);
    }
  });

  it('are moved in the shader as `aero-bike.ts` says, a wheel about its axle and only then steered', async () => {
    const bicycle = await committedBicycle(renderer);
    const { near, mid } = realisticBicycleMeshes(bicycle, 2);
    const { vertex, fragment } = compiled(near.parts.material);
    // `+Y` toward `+Z`: the top of a wheel goes the way the bicycle does.
    expect(vertex).toContain('return vec3(v.x, v.y * c - v.z * s, v.y * s + v.z * c);');
    const [upper, lower] = bicycle.shapes.jockeys;
    const branch = (parts: readonly AeroBikePart[]): string =>
      `if (${parts.map((part) => `oylPart == ${String(aeroBikePart(part))}`).join(' || ')}) {`;
    for (const [parts, about, angle] of [
      [['wheelR', 'spokesR'], middle(WHEEL_RADIUS, AERO_REAR_HUB_Z), 'wheel'],
      [['wheelF', 'spokesF'], middle(WHEEL_RADIUS, AERO_FRONT_HUB_Z), 'wheel'],
      [['crank'], middle(CRANK_AXIS_Y, CRANK_AXIS_Z), 'crank'],
      [['jockey0'], middle(...upper), `crank * ${number(jockeyRatio(0))}`],
      [['jockey1'], middle(...lower), `crank * ${number(jockeyRatio(1))}`],
    ] as const) {
      expect(vertex, parts.join()).toContain(
        `${branch(parts)}\n    v = ${about} * p + oylAbout(v - ${about} * p, ${angle});`,
      );
    }
    expect(vertex).toContain(`oylRiderInstance.w + ${number(AERO_CRANK_REST_RADIANS)};`);
    const steers = vertex.indexOf(branch(['steer', 'wheelF', 'spokesF']));
    expect(steers).toBeGreaterThan(vertex.indexOf(branch(['wheelF', 'spokesF'])));
    // The normal turns with the vertex, and both before the instance places them.
    expect(vertex).toContain('objectNormal = oylMoved(objectNormal, 0.0);');
    expect(vertex).toContain('transformed = oylMoved(transformed, 1.0);');
    // The chain's picture slides, by the two links the model says it repeats by.
    expect(vertex).toContain(
      `oylUv += vec2(${bicycle.shapes.chainShift.map((each) => each.toFixed(9)).join(', ')}) * (1.0 - fract(pairs));`,
    );
    expect(vertex).toContain(
      `float pairs = oylRiderInstance.w * ${number(AERO_RING_TEETH / (4 * Math.PI))};`,
    );
    expect(vertex).toMatch(/#define uv oylUv\n#include <uv_vertex>\n#undef uv/);
    // Where a place is on its wheel, before the wheel turns it.
    const onWheel = vertex.indexOf(
      'vOylOnWheel = vec4(transformed.x, transformed.yz - (oylFront ?',
    );
    expect(onWheel).toBeGreaterThan(0);
    expect(onWheel).toBeLessThan(vertex.indexOf('transformed = oylMoved(transformed, 1.0);'));
    const wheels = (['wheelR', 'wheelF', 'spokesR', 'spokesF'] as const)
      .map((part) => `oylPart == ${String(aeroBikePart(part))}`)
      .join(' || ');
    expect(vertex).toContain(`vOylWheelBlur = ${wheels} ? oylBicycleStroke.z : 0.0;`);
    // It is drawn in all of its pixels unblurred, and at the full blur in its cover.
    expect(fragment).toContain(SWEPT_COVER_GLSL);
    expect(fragment).toMatch(
      /if \(oylCover < 1\.0 && fract\(.*gl_FragCoord.* >= oylCover \/ \(oylCover \+ \(1\.0 - oylCover\) \* vOylWheelBlur\)\) discard;/,
    );
    // The disc's holes run into its steel, and the blades into a haze that is not metal.
    expect(fragment).toContain(
      `diffuseColor.rgb = mix(mix(diffuseColor.rgb, vec3(${number(DISC_BLURRED_GREY)}), oylHoles), vec3(${number(SPOKE_HAZE_GREY)}), oylHaze);`,
    );
    expect(fragment).toMatch(
      /#include <metalnessmap_fragment>\n {2}metalnessFactor \*= 1\.0 - oylHaze;/,
    );

    // The paint, which holds no wheel, is given nothing to turn but the bars.
    const paint = compiled(near.paint.material).vertex;
    expect(paint).not.toContain('oylMoved');
    expect(paint).toContain('oylTurned(transformed - ');
    // Under a tint its base colour is the tint, and its panels their own: a
    // tint that multiplied the deep green would be black.
    const repainted = compiled(near.paint.material).fragment;
    const { panel } = AERO_BIKE_PAINT[bicycle.scheme];
    expect(repainted).toContain(
      `diffuseColor.rgb = mix(vColor.rgb, vec3(${panel.map((each) => each.toFixed(9)).join(', ')}), oylPanel);`,
    );
    // One pair of programs for both levels, and not one program for the two.
    expect(mid.paint.material).toBe(near.paint.material);
    expect(mid.parts.material).toBe(near.parts.material);
    const key = (material: unknown): string =>
      (material as { customProgramCacheKey: () => string }).customProgramCacheKey();
    expect(key(near.parts.material)).not.toBe(key(near.paint.material));
  });
});
