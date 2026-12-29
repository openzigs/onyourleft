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
  AERO_SWEPT,
  DISC_BLURRED,
  movedBikePoint,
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
import { GlslProgram } from './glsl-program-testing';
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
        '#include <common>\n#include <fog_pars_fragment>\nvoid main() {\n#include <clipping_planes_fragment>\n#include <map_fragment>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <metalnessmap_fragment>\n#include <normal_fragment_maps>\n#include <emissivemap_fragment>\n#include <lights_fragment_end>\n#include <aomap_fragment>\n#include <opaque_fragment>\n#include <fog_fragment>\n}',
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
    const { vertex } = compiled(near.parts.material);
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

  /** The shipped text between two marks of a spliced shader. */
  const between = (text: string, from: string, to: string): string => {
    const start = text.indexOf(from);
    const end = text.indexOf(to, start);
    if (start < 0 || end < start) throw new Error(`the shader has no ${from}`);
    return text.slice(start, end);
  };

  it('are put by the shader, run, where `movedBikePoint` puts them, and each piece told what the blur does to it — #5037', async () => {
    const { shapes } = await committedBicycle(renderer);
    const { vertex } = compiled(
      realisticBicycleMeshes(await committedBicycle(renderer), 2).near.parts.material,
    );
    const moves = between(vertex, 'vec3 oylTurned(', '#include <fog_pars_vertex>');
    const places = between(vertex, 'vOylSwept = ', '#include <color_vertex>');
    const motion = {
      steer: 0.31,
      wheel: 1.1,
      crank: 0.7,
      pedals: [0.2, -0.3] as [number, number],
    };
    const blur = 0.75;
    // The attributes of one vertex are constants of the program it is run by.
    const programs = new Map<string, GlslProgram>();
    const programOf = (part: number, swept: number): GlslProgram => {
      const key = `${String(part)},${String(swept)}`;
      const built =
        programs.get(key) ??
        new GlslProgram(`
const vec4 oylRiderInstance = vec4(${number(motion.steer)}, 0.4, ${number(motion.wheel)}, ${number(motion.crank)});
const vec3 oylBicycleStroke = vec3(${number(motion.pedals[0])}, ${number(motion.pedals[1])}, ${number(blur)});
const float oylBicyclePart = ${number(part)};
const float oylBicycleSwept = ${number(swept)};
vec3 cross(vec3 a, vec3 b) {
  return vec3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
}
${moves.replace('bool left', 'float left')}
vec3 placed(vec3 transformed) {
  vec2 vOylSwept = vec2(0.0);
  float vOylRiderFade = 0.0;
  ${places}
  return transformed;
}
vec3 told(vec3 transformed) {
  vec2 vOylSwept = vec2(0.0);
  float vOylRiderFade = 0.0;
  ${places}
  return vec3(vOylSwept, vOylRiderFade);
}`);
      programs.set(key, built);
      return built;
    };
    const wrong: string[] = [];
    const ran = new Set<string>();
    for (const level of ['near', 'mid'] as const) {
      const { parts } = shapes[level];
      const [position, part, swept] = ['position', 'oylBicyclePart', 'oylBicycleSwept'].map(
        (name) => parts.getAttribute(name),
      ) as [
        ReturnType<typeof parts.getAttribute>,
        ReturnType<typeof parts.getAttribute>,
        ReturnType<typeof parts.getAttribute>,
      ];
      for (let at = 0; at < position.count; at += 1) {
        const [kind, mark] = [part.getX(at), swept.getX(at)];
        const name = AERO_BIKE_PARTS[kind] ?? 'frame';
        // Every corner of a wheel, and enough of the rest.
        if (!/^(wheel|spokes)/.test(name) && at % 7 !== 0) continue;
        const from = { x: position.getX(at), y: position.getY(at), z: position.getZ(at) };
        const program = programOf(kind, mark);
        const [x, y, z] = program.call('placed', [from.x, from.y, from.z]) as number[];
        const to = movedBikePoint(name, from, motion, shapes.jockeys);
        const told = program.call('told', [from.x, from.y, from.z]) as number[];
        ran.add(`${name} ${String(mark)}`);
        const off = Math.hypot((x ?? 9) - to.x, (y ?? 9) - to.y, (z ?? 9) - to.z);
        const expected = [
          mark === AERO_SWEPT.gone ? blur : 0,
          mark === AERO_SWEPT.ring ? blur : 0,
          0.4,
        ];
        if (off > 1e-6 || told.some((each, index) => each !== expected[index])) {
          wrong.push(`${level} ${name} ${String(mark)}: ${String(off)} m, ${told.join()}`);
        }
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    for (const end of ['R', 'F']) {
      for (const each of [`wheel${end} 0`, `wheel${end} 1`, `wheel${end} 2`, `spokes${end} 1`]) {
        expect(ran).toContain(each);
      }
    }
  });

  it('lose what a fast wheel sweeps away, a share of its pixels as it blurs and all of it at the full blur, and run a disc into one steel — #5037', async () => {
    const { near } = realisticBicycleMeshes(await committedBicycle(renderer), 2);
    const { fragment } = compiled(near.parts.material);
    const lineWith = (text: string): string => {
      const lines = fragment.split('\n').filter((line) => line.includes(text));
      expect(lines, text).toHaveLength(1);
      return lines[0] ?? '';
    };
    const program = new GlslProgram(`
float gone(vec4 gl_FragCoord, vec2 vOylSwept) {
  ${lineWith('vOylSwept.x').replace('discard;', 'return 1.0;')}
  return 0.0;
}
vec3 surface(vec4 diffuseColor, float roughnessFactor, float metalnessFactor, vec2 vOylSwept) {
  ${lineWith('diffuseColor.rgb = mix(diffuseColor.rgb').replace('diffuseColor.rgb =', 'vec3 painted =')}
  ${lineWith('roughnessFactor = ')}
  ${lineWith('metalnessFactor = ')}
  return vec3(painted.r, roughnessFactor, metalnessFactor);
}`);
    const litBy = (kind: string): GlslProgram =>
      new GlslProgram(
        `
float lit(float before, float occlusion, vec2 vOylSwept) {
  float light = before;
  ${between(fragment, `vec3 oylOpen${kind} = `, ';').replace('vec3', 'float')};
  light *= occlusion;
  ${between(fragment, `reflectedLight.indirect${kind} = mix(`, ';')};
  return light;
}`.replaceAll(`reflectedLight.indirect${kind}`, 'light'),
      );
    // The light a baked occlusion of nought takes off a hole is given back on a blurred disc.
    for (const kind of ['Diffuse', 'Specular']) {
      const run = litBy(kind);
      expect(run.call('lit', 0.8, 0, [0, 0])).toBe(0);
      expect(run.call('lit', 0.8, 0, [1, 0])).toBe(0);
      expect(run.call('lit', 0.8, 0, [0, 1])).toBe(0.8);
    }
    const share = (swept: readonly [number, number]): number => {
      let gone = 0;
      for (let x = 0; x < 60; x += 1) {
        for (let y = 0; y < 60; y += 1) {
          gone += program.call('gone', [x + 0.5, y + 0.5, 0, 1], swept) as number;
        }
      }
      return gone / 3_600;
    };
    expect(share([0, 0])).toBe(0);
    expect(share([0.4, 0])).toBeCloseTo(0.4, 1);
    expect(share([1, 0])).toBe(1);
    // A disc is never thinned: it is steel all the way round.
    expect(share([0, 1])).toBe(0);
    const { grey, roughness, metalness } = DISC_BLURRED;
    // A hole's surface and the steel's, as the maps have them, are one at the full blur.
    for (const [colour, rough, metal] of [
      [0.02, 0.9, 0],
      [0.55, 0.3, 1],
    ] as const) {
      const run = (swept: readonly [number, number]): number[] =>
        program.call('surface', [colour, colour, colour, 1], rough, metal, swept) as number[];
      expect(run([1, 0])).toEqual([colour, rough, metal]);
      for (const [index, each] of run([0, 1]).entries()) {
        expect(each).toBeCloseTo([grey, roughness, metalness][index] ?? Number.NaN, 12);
      }
    }
    // Each after the map it overrides.
    for (const [chunk, text] of [
      ['map_fragment', 'diffuseColor.rgb = mix(diffuseColor.rgb'],
      ['roughnessmap_fragment', 'roughnessFactor = '],
      ['metalnessmap_fragment', 'metalnessFactor = '],
    ] as const) {
      expect(fragment.indexOf(text)).toBeGreaterThan(fragment.indexOf(`#include <${chunk}>`));
    }
  });
});
