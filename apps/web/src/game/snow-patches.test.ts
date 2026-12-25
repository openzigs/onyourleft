// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Part snow in patches — #4759: how much of the ground is white, that the
 * patches hold still, and that the GLSL the ground is drawn by is the
 * arithmetic the plants beside the road are told by. That the drawn ground IS
 * white where this says is `game.browser.spec.ts` §"#4759" (nightly).
 */

import { describe, expect, it } from 'vitest';

import { metres } from '@onyourleft/domain';

import { atStartLine } from './simulation';
import { GlslProgram } from './glsl-program-testing';
import { glslFunction } from './glsl-testing';
import { COVER_BAND_METRES } from './ground-cover';
import { RELIEF_CLEAR_METRES, TERRAIN_COLUMN_OFFSETS, type TerrainMesh } from './landform';
import { rollingRoute } from './route-fixtures-testing';
import { sceneFrame } from './scene';
import {
  groundHollows,
  markHollows,
  SNOW_BROKEN_GONE_METRES,
  SNOW_BROKEN_SCALE,
  SNOW_HOLLOW_LENGTH,
  SNOW_HOLLOW_METRES,
  SNOW_LIE_METRES,
  SNOW_LYING_GLSL,
  SNOW_NOISE_REACH,
  SNOW_NOISE_SHARES,
  SNOW_PATCH_GLSL,
  SNOW_PATCH_GONE_METRES,
  SNOW_PATCH_MAIN,
  SNOW_PATCH_PARS,
  SNOW_SHADE_TOWARD,
  SNOW_SIGHT_GLSL,
  SNOW_SIGHT_PARS,
  SNOW_SIGHT_VERTEX,
  snowEven,
  snowIsPatchy,
  snowLie,
  snowLine,
  snowLyingAt,
  snowNoise,
  snowNoiseScore,
  snowPatch,
  snowScore,
} from './snow-patches';
import { SURFACE_NOISE_CELLS, SURFACE_NOISE_GLSL, surfaceNoiseTable } from './surface-noise';
import { corridorOrigin } from './terrain';
import { worldStyle } from './world';

const COLUMNS = TERRAIN_COLUMN_OFFSETS.length;

/** Every place of a square `side` metres across, `step` apart, its corner at `x`, `z`. */
function* places(x: number, z: number, side: number, step: number): Generator<[number, number]> {
  for (let across = 0; across < side; across += step) {
    for (let up = 0; up < side; up += step) yield [x + across, z + up];
  }
}

/** Where the noise is read for each of its two scales at a place: 0.045 a metre turned by 37°, and 0.19 by 16° the other way. */
function readAt(x: number, z: number): [[number, number], [number, number]] {
  return [
    [0.036 * x - 0.027 * z, 0.027 * x + 0.036 * z],
    [0.1824 * x + 0.0532 * z, -0.0532 * x + 0.1824 * z],
  ];
}

/** The noise's two scales at a place, each read as the program reads it. */
function scales(x: number, z: number): [number, number] {
  const [large, broken] = readAt(x, z);
  return [snowNoise(...large), snowNoise(...broken)];
}

/** GLSL's `smoothstep`. */
function smooth(from: number, to: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, each) => sum + each, 0) / values.length;
}

describe('how much of level ground is white', () => {
  it('is the cover asked for, near the route’s start and as far as 80 km from it', () => {
    for (const corner of [-1_500, 18_000, 40_000, 80_000]) {
      const square = [...places(corner, corner, 3_000, 17)];
      for (const cover of [0.05, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95]) {
        const share = mean(square.map(([x, z]) => snowLyingAt(x, z, cover)));
        expect(Math.abs(share - cover), `${String(cover)} at ${String(corner)}`).toBeLessThan(0.04);
      }
    }
  });

  it('is patches and not a wash: most places are white or bare, with some of each in any 150 m of road', () => {
    for (const cover of [0.25, 0.5]) {
      const lying = [...places(0, 0, 2_000, 11)].map(([x, z]) => snowLyingAt(x, z, cover));
      const white = lying.filter((each) => each > 0.95).length / lying.length;
      const bare = lying.filter((each) => each < 0.05).length / lying.length;
      expect(white).toBeGreaterThan(0.6 * cover);
      expect(bare).toBeGreaterThan(0.6 * (1 - cover));
      expect(white + bare).toBeGreaterThan(0.7);
    }
    // Along a road, 20 m either side of it, at half cover.
    let mixed = 0;
    for (let road = 0; road < 100; road += 1) {
      const beside: number[] = [];
      for (let along = 0; along < 150; along += 5) {
        for (const lateral of [-20, -8, 8, 20])
          beside.push(snowLyingAt(5_000 + lateral, road * 150 + along, 0.5));
      }
      if (Math.max(...beside) > 0.95 && Math.min(...beside) < 0.05) mixed += 1;
    }
    expect(mixed).toBeGreaterThan(95);
  });

  it('runs no edge straight along the frame’s axes, as roads and the crests beside them do — #4837', () => {
    // An edge between a line and the one 4 m from it, for 30 m together or
    // more. Off a lattice laid along the axes there were 87 of them here, up
    // to 50 m, and one along the top of a bank was a white strip.
    let straight = 0;
    let edges = 0;
    for (let line = 0; line < 1_500; line += 4) {
      for (const at of [
        (along: number, off: number) => snowLyingAt(along, line + off, 0.5) > 0.5,
        (along: number, off: number) => snowLyingAt(line + off, along, 0.5) > 0.5,
      ]) {
        let run = 0;
        for (let along = 0; along <= 1_500; along += 2) {
          if (at(along, 0) !== at(along, 4)) {
            run += 2;
            edges += 1;
          } else {
            if (run >= 30) straight += 1;
            run = 0;
          }
        }
      }
    }
    expect(edges).toBeGreaterThan(50_000);
    expect(straight).toBeLessThan(20);
  });

  it('has a soft edge: no place changes by half within 10 cm', () => {
    let steepest = 0;
    let soft = 0;
    for (let x = 0; x < 2_000; x += 0.1) {
      const here = snowLyingAt(x, 77, 0.5);
      steepest = Math.max(steepest, Math.abs(snowLyingAt(x + 0.1, 77, 0.5) - here));
      if (here > 0.1 && here < 0.9) soft += 1;
    }
    expect(steepest).toBeLessThan(1 / 2);
    expect(soft).toBeGreaterThan(100);
  });

  it('does not repeat: no shift of up to 2.4 km lays the patches over themselves', () => {
    const square = [...places(0, 0, 400, 13)];
    const own = square.map(([x, z]) => snowLyingAt(x, z, 0.5));
    let closest = 0;
    const shifts = Array.from({ length: 118 }, (_, at) => 60 + at * 20).flatMap((shift) => [
      [shift, 0] as const,
      [0, shift] as const,
      [shift, shift] as const,
    ]);
    // And 1 347 m along its own lattice, where the noise's finer scale comes round by itself (`noise-corners.ts`).
    const round = SURFACE_NOISE_CELLS / 0.19;
    for (const [dx, dz] of [...shifts, [round * 0.96, round * 0.28] as const]) {
      const alike = square.filter(
        ([x, z], at) => Math.abs(snowLyingAt(x + dx, z + dz, 0.5) - (own[at] as number)) < 0.5,
      ).length;
      closest = Math.max(closest, alike / square.length);
    }
    // Two unlike patterns of half and half agree by chance on half; the pattern on itself on all.
    expect(closest).toBeLessThan(0.75);
  });

  it('grows: a place white under some snow is white under more, and none and all are none and all', () => {
    for (const [x, z] of places(-300, 900, 200, 23)) {
      let before = 0;
      for (let cover = 0; cover <= 1; cover += 0.05) {
        const lying = snowLyingAt(x, z, cover);
        expect(lying).toBeGreaterThanOrEqual(before - 1e-12);
        before = lying;
      }
      expect(snowLyingAt(x, z, 0)).toBe(0);
      expect(snowLyingAt(x, z, 1)).toBe(1);
      // The last of it goes and the last bare patch closes with no jump.
      expect(snowLyingAt(x, z, 0.0005)).toBe(0);
      expect(snowLyingAt(x, z, 0.9995)).toBe(1);
    }
    expect([0, 1e-6, 0.5, 1 - 1e-6, 1].map(snowIsPatchy)).toEqual([false, true, true, true, false]);
  });

  it('comes down to the even cover where a pixel is wider than a patch, with the same share white on the way', () => {
    const square = [...places(0, 0, 2_000, 19)];
    for (const cover of [0.25, 0.5, 0.75]) {
      const line = snowLine(cover);
      const [, gone] = SNOW_PATCH_GONE_METRES;
      expect(snowPatch(0.1, line, gone, cover)).toBeCloseTo(cover, 12);
      expect(snowPatch(0.9, line, gone + 50, cover)).toBeCloseTo(cover, 12);
      for (const pixel of [0.5, 2.5, 6, 12, 20]) {
        const broken = smooth(...SNOW_BROKEN_GONE_METRES, pixel);
        const share = mean(
          square.map(([x, z]) => snowPatch(snowScore(...scales(x, z), broken), line, pixel, cover)),
        );
        expect(Math.abs(share - cover), `${String(cover)} at ${String(pixel)} m`).toBeLessThan(
          0.07,
        );
      }
    }
  });

  it('lets the scale that breaks a patch up go before a pixel is as wide as one of its own, and no sooner than it is lost to sight — #4837', () => {
    const [from, gone] = SNOW_BROKEN_GONE_METRES;
    const patch = 1 / SNOW_BROKEN_SCALE;
    expect(gone).toBeLessThan(patch);
    expect(gone).toBeGreaterThan(patch / 2);
    expect(from).toBeGreaterThan(patch / 5);
    expect(from).toBeLessThan(gone);
  });
});

describe('the lie of the land', () => {
  const SUN = worldStyle(rollingRoute()).sun;

  it('keeps snow on the slopes the world’s sun leaves in shade, and in hollows', () => {
    // Straight away from the sun the world is lit by, and a unit long.
    const [x, z] = SNOW_SHADE_TOWARD;
    expect(Math.hypot(x, z)).toBeCloseTo(1, 12);
    expect((x * SUN.x + z * SUN.z) / Math.hypot(SUN.x, SUN.z)).toBeCloseTo(-1, 12);

    const square = [...places(0, 0, 1_500, 17)];
    const share = (shaded: number, hollow: number): number =>
      mean(
        square.map(([px, pz]) =>
          snowPatch(snowNoiseScore(px, pz) - snowLie(shaded, hollow, 60), snowLine(0.5), 0, 0.5),
        ),
      );
    // A 10° slope's normal leans 0.17 out of the upright.
    expect(share(0.17, 0)).toBeGreaterThan(0.62);
    expect(share(-0.17, 0)).toBeLessThan(0.38);
    expect(share(0, 1)).toBeGreaterThan(0.7);
    expect(share(0, -1)).toBeLessThan(0.3);
  });

  it('is nothing beside the road, out past the last plant that stands there', () => {
    const [from, whole] = SNOW_LIE_METRES;
    expect(from).toBe(RELIEF_CLEAR_METRES);
    // `COVER_BAND_METRES` is from the road's edge, 3.5 m from its centre.
    expect(3.5 + COVER_BAND_METRES[1]).toBeLessThanOrEqual(from);
    expect(snowLie(1, 1, from)).toBe(0);
    expect(snowLie(1, 1, whole)).toBeCloseTo(snowLie(1, 1, 400), 12);
    expect(snowLie(1, 1, whole)).toBeGreaterThan(0.5);
  });
});

/** A straight road's ground, a row every 10 m, its height at an offset and a distance given. */
function groundOf(
  rows: number,
  height: (lateral: number, along: number) => number,
): Pick<TerrainMesh, 'vertices' | 'fields' | 'rows'> {
  const vertices = new Float32Array(rows * 2 * COLUMNS * 3);
  const fields = new Float32Array(rows * 2 * COLUMNS * 2);
  for (let row = 0; row < rows; row += 1) {
    for (let side = 0; side < 2; side += 1) {
      TERRAIN_COLUMN_OFFSETS.forEach((offset, column) => {
        const lateral = side === 0 ? offset : -offset;
        const at = row * 2 * COLUMNS + side * COLUMNS + column;
        vertices.set([lateral, height(lateral, row * 10), row * 10], at * 3);
        fields.set([row * 10, lateral], at * 2);
      });
    }
  }
  return { vertices, fields, rows };
}

describe('hollows', () => {
  const ROWS = 30;
  const read = (height: (lateral: number, along: number) => number): Float32Array => {
    const into = new Float32Array(ROWS * 2 * COLUMNS).fill(9);
    groundHollows(groundOf(ROWS, height), into);
    return into;
  };
  const at = (row: number, side: number, column: number): number =>
    row * 2 * COLUMNS + side * COLUMNS + column;
  const SIXTY = TERRAIN_COLUMN_OFFSETS.indexOf(60);

  it('are where the ground lies below the ground about it, and crests where it stands above', () => {
    // A slope is neither, however steep, and nor is level ground.
    for (const each of read((lateral, along) => 0.2 * lateral - 0.1 * along))
      expect(each).toBeCloseTo(0, 4);
    // A trough 60 m out on the right, and a ridge 60 m out on the left.
    const trough = read(
      (lateral) =>
        (lateral > 0 ? -1 : 1) * 2 * Math.max(0, 1 - Math.abs(Math.abs(lateral) - 60) / 30),
    );
    expect(trough[at(15, 0, SIXTY)]).toBeCloseTo(2 / SNOW_HOLLOW_METRES, 5);
    expect(trough[at(15, 1, SIXTY)]).toBeCloseTo(-2 / SNOW_HOLLOW_METRES, 5);
    // Never past a full one.
    const deep = read((lateral) => -90 * Math.max(0, 1 - Math.abs(Math.abs(lateral) - 60) / 30));
    expect(deep[at(15, 0, SIXTY)]).toBe(1);
  });

  it('are none beside the road, nor at the ground’s own ends', () => {
    const bowl = read((lateral) => 0.01 * lateral * lateral);
    for (
      let column = 0;
      (TERRAIN_COLUMN_OFFSETS[column] as number) <= SNOW_LIE_METRES[0];
      column += 1
    )
      expect(bowl[at(15, 0, column)]).toBe(0);
    expect(bowl[at(15, 0, COLUMNS - 1)]).toBe(0);
    // And some between, so the noughts are the edges' and not the function's.
    expect(bowl[at(15, 0, SIXTY)]).toBe(1);
  });

  it('are handed to the ground’s program as its normals’ lengths, which way they point unmoved', () => {
    const normals = Float32Array.of(0, 1, 0, 0.6, 0.8, 0, 0, 0.8, 0.6);
    markHollows(normals, Float32Array.of(0, 1, -0.5), 3);
    const length = (vertex: number): number =>
      Math.hypot(...normals.subarray(vertex * 3, vertex * 3 + 3));
    // As the vertex shader reads it back.
    const hollow = (vertex: number): number => (length(vertex) - 1) / SNOW_HOLLOW_LENGTH;
    expect(hollow(0)).toBe(0);
    expect(hollow(1)).toBeCloseTo(1, 6);
    expect(hollow(2)).toBeCloseTo(-0.5, 6);
    expect((normals[3] as number) / length(1)).toBeCloseTo(0.6, 6);
    expect((normals[8] as number) / length(2)).toBeCloseTo(0.6, 6);
  });
});

describe('over a ride through hills', () => {
  const profile = rollingRoute();
  const origin = corridorOrigin(profile);
  const start = atStartLine(profile);
  /** The ground's rows, each with where along the ride it is, and its lie's take off the score at every column. */
  const liesAt = (distance: number) => {
    const { mesh } = sceneFrame({
      profile,
      origin,
      state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
    }).terrain;
    const hollows = new Float32Array(mesh.rows * 2 * COLUMNS);
    groundHollows(mesh, hollows);
    const [sx, sz] = SNOW_SHADE_TOWARD;
    return Array.from({ length: mesh.rows }, (_, row) => ({
      along: mesh.fields[row * 2 * COLUMNS * 2] as number,
      vertices: Array.from({ length: 2 * COLUMNS }, (__, column) => {
        const at = row * 2 * COLUMNS + column;
        return {
          x: mesh.vertices[at * 3] as number,
          z: mesh.vertices[at * 3 + 2] as number,
          lateral: mesh.fields[at * 2 + 1] as number,
          lie: snowLie(
            (mesh.normals[at * 3] as number) * sx + (mesh.normals[at * 3 + 2] as number) * sz,
            hollows[at] as number,
            Math.abs(mesh.fields[at * 2 + 1] as number),
          ),
        };
      }),
    }));
  };

  it('lays about the cover asked for on the drawn ground, shaded side and sunny side together', () => {
    for (const cover of [0.25, 0.5, 0.75]) {
      const lying: number[] = [];
      for (let distance = 200; distance < profile.totalDistance - 200; distance += 150) {
        for (const { vertices } of liesAt(distance))
          for (const { x, z, lie } of vertices)
            lying.push(snowPatch(snowNoiseScore(x, z) - lie, snowLine(cover), 0, cover));
      }
      expect(lying.length).toBeGreaterThan(5_000);
      expect(Math.abs(mean(lying) - cover), String(cover)).toBeLessThan(0.08);
    }
  });

  it('does not move a patch as the rider moves: the lie of one place changes by less than an edge', () => {
    // The noise is asked where a place is and cannot move. The lie is read off
    // the drawn ground, whose rows slide with the rider: so it is read at the
    // same distances along the road from rides 3 m apart.
    let widest = 0;
    let compared = 0;
    const between = (rows: ReturnType<typeof liesAt>, along: number, column: number) => {
      const next = rows.findIndex((row) => row.along > along);
      const [low, high] = [rows[next - 1], rows[next]];
      if (low === undefined || high === undefined) return undefined;
      const share = (along - low.along) / (high.along - low.along);
      const [from, to] = [low.vertices[column], high.vertices[column]];
      if (from === undefined || to === undefined) return undefined;
      return {
        lateral: from.lateral + (to.lateral - from.lateral) * share,
        lie: from.lie + (to.lie - from.lie) * share,
      };
    };
    const first = liesAt(600);
    for (const moved of [603, 606, 609]) {
      const then = liesAt(moved);
      for (let along = 660; along < 900; along += 7) {
        for (let column = 0; column < 2 * COLUMNS; column += 1) {
          const a = between(first, along, column);
          const b = between(then, along, column);
          if (a === undefined || b === undefined) continue;
          // On a bend's inside a column is drawn nearer the road from one frame
          // to the next: another place. And past 135 m the ground itself is
          // redrawn as its rows slide, 30 cm and more, and its light with it.
          if (Math.abs(a.lateral - b.lateral) > 0.1 || Math.abs(a.lateral) > 136) continue;
          widest = Math.max(widest, Math.abs(a.lie - b.lie));
          compared += 1;
        }
      }
    }
    expect(compared).toBeGreaterThan(1_000);
    // `SNOW_EDGE_SOFT`, half an edge. It reads 0.018.
    expect(widest).toBeLessThan(0.035);
  });
});

describe('the ground’s program and the plants’ arithmetic are one', () => {
  const sight = (name: string) => glslFunction(SNOW_SIGHT_GLSL, name);

  it('whitens a place by the vertex’s weights as the twins do by its score', () => {
    const weight = sight('oylSnowWeight');
    const edge = sight('oylSnowEdge');
    const brokenGone = sight('oylSnowBrokenGone');
    const patchGone = sight('oylSnowGone');
    const sharpness = sight('oylSnowSharp');
    const lie = sight('oylSnowLie');
    const patch = glslFunction(SNOW_PATCH_GLSL, 'oylSnowPatch');
    const seen = new Set<number>();
    for (const cover of [0.2, 0.5, 0.85]) {
      for (const pixel of [0, 0.02, 0.5, 3, 7, 12, 30]) {
        for (const [x, z] of places(40, -700, 60, 7)) {
          const [large, broken] = scales(x, z);
          const gone = brokenGone(pixel) as number;
          const [ofLarge, ofBroken] = SNOW_NOISE_SHARES;
          const sharp = sharpness(pixel, patchGone(pixel)) as number;
          // As `SNOW_SIGHT_VERTEX` puts them together.
          const weights = [
            weight(ofLarge, 1 + (SNOW_NOISE_REACH - 1) * gone, sharp),
            weight(ofBroken, 1 - gone, sharp),
          ] as [number, number];
          const leans = lie(0.1, -0.4, 25) as number;
          expect(leans).toBeCloseTo(snowLie(0.1, -0.4, 25), 12);
          const drawn = patch(
            large * weights[0] +
              broken * weights[1] +
              (edge(
                snowLine(cover),
                leans,
                snowEven(cover),
                patchGone(pixel),
                sharp,
                weights[0] + weights[1],
              ) as number),
          ) as number;
          const score = snowScore(large, broken, gone);
          expect(drawn).toBeCloseTo(snowPatch(score - leans, snowLine(cover), pixel, cover), 9);
          seen.add(Math.round(drawn * 10));
        }
      }
    }
    // White, bare and between: not one answer compared with itself.
    expect(seen.size).toBe(11);
  });

  it('puts the even cover where the edge says it, on every cover', () => {
    for (const cover of [0.01, 0.25, 0.5, 0.75, 0.99])
      expect(smooth(0, 1, snowEven(cover))).toBeCloseTo(cover, 12);
  });

  it('reads the noise once at each scale, where the twin does, and hands it to the vertex’s weights in their order', () => {
    expect(SNOW_PATCH_MAIN.split('oylNoise(')).toHaveLength(3);
    expect(SNOW_PATCH_MAIN).toContain(
      'dot(vec3(oylNoise(vec2(dot(vOylGround.xz, vec2(0.036, -0.027)), dot(vOylGround.xz, vec2(0.027, 0.036)))), oylNoise(vec2(dot(vOylGround.xz, vec2(0.1824, 0.0532)), dot(vOylGround.xz, vec2(-0.0532, 0.1824)))), 1.0), vOylSnowEdge)',
    );
    for (const [x, z] of [
      [12.5, -340],
      [-9_000, 4_321],
    ] as const)
      expect(snowNoiseScore(x, z)).toBeCloseTo(snowScore(...scales(x, z), 0), 12);
  });

  it('is told the noise the ground reads off its table, however far down the route', () => {
    // Red, as the texture unit answers `oylNoise`: linear between the texels'
    // middles, repeating, at the place the program's own text asks for.
    const table = surfaceNoiseTable();
    const coordinate = new GlslProgram(
      SURFACE_NOISE_GLSL.slice(
        SURFACE_NOISE_GLSL.indexOf('float oylNoise('),
        SURFACE_NOISE_GLSL.indexOf('float oylGrassMacro('),
      )
        .replace('float oylNoise(', 'vec2 oylNoise(')
        .replace(/textureLod\(oylNoiseTable, (.+), 0\.0\)\.r;/, '$1;'),
    );
    const cells = SURFACE_NOISE_CELLS;
    const wrap = (n: number): number => ((n % cells) + cells) % cells;
    const texel = (column: number, row: number): number =>
      (table[(wrap(row) * cells + wrap(column)) * 4] as number) / 255;
    const read = (x: number, y: number): number => {
      const [s, t] = (coordinate.call('oylNoise', [x, y]) as [number, number]).map(
        (each) => each * cells - 0.5,
      ) as [number, number];
      const [i, j] = [Math.floor(s), Math.floor(t)];
      const row = (at: number): number => texel(i, at) * (1 - (s - i)) + texel(i + 1, at) * (s - i);
      return row(j) * (1 - (t - j)) + row(j + 1) * (t - j);
    };
    let past = 0;
    for (const corner of [0, 900, 1_300, 3_500, -20_000, 80_000]) {
      for (const [x, z] of places(corner - 40, corner / 2, 250, 31)) {
        for (const at of readAt(x, z)) {
          expect(snowNoise(...at), `${String(x)}, ${String(z)}`).toBeCloseTo(read(...at), 6);
          if (Math.abs(at[0]) > cells / 2) past += 1;
        }
      }
    }
    // Most of them past the last corner the table has once.
    expect(past).toBeGreaterThan(300);
  });

  /** One of `SNOW_PATCHES`' blocks, its own statements, as the body of a function that returns `answer`. */
  const block = (text: string, parameters: string, answer: string): string =>
    `vec3 drawn(${parameters}) {\n${text
      .replace('#ifdef SNOW_PATCHES', '')
      .replace('#endif', '')
      // The evaluator has no matrices: the ground's is where it stands and no turn.
      .replaceAll('mat3(modelMatrix) * normal', 'normal')
      .replaceAll('(modelMatrix * vec4(position, 1.0)).xyz', '(position + standing)')
      .replaceAll('diffuseColor.rgb', 'diffuseColor')
      .replaceAll('.rgb', '')
      .replaceAll(/\.g\b/g, '.y')}\nreturn ${answer};\n}`;

  it('puts a vertex’s own lean, hollow, offset and distance into the edge, as the twins do', () => {
    const program = new GlslProgram(
      `${SNOW_SIGHT_GLSL}\n${block(
        `vec3 vOylSnowEdge = vec3(0.0);${SNOW_SIGHT_VERTEX}`,
        'vec3 normal, vec3 position, vec3 standing, vec2 fields, vec3 cameraPosition, float oylSnowLine, float oylSnowPixel, float oylSnowEven',
        'vOylSnowEdge',
      )}`,
    );
    const cover = 0.4;
    const camera = [3, 12, -5] as const;
    const standing = [1, 2, -3] as const;
    const across = 0.0014;
    const pixels: number[] = [];
    const lies: number[] = [];
    for (const facing of [
      [0, 1, 0],
      [0.17, 0.98, 0.06],
      [-0.12, 0.98, 0.15],
      [0.5, 0.8, -0.3],
    ]) {
      const long = Math.hypot(...facing);
      const [nx, ny, nz] = facing.map((each) => each / long) as [number, number, number];
      for (const hollow of [-0.8, 0, 0.6]) {
        // Either side of the road, a long way along it: a lateral is not its distance.
        for (const lateral of [5, -20, 60, -200]) {
          for (const ahead of [10, 150, 900]) {
            // The normal as `markHollows` leaves it.
            const normal = Float32Array.of(nx, ny, nz);
            markHollows(normal, Float32Array.of(hollow), 1);
            const position = [lateral, -4, ahead];
            const weights = program.call(
              'drawn',
              [...normal],
              position,
              standing,
              [7_777, lateral],
              camera,
              snowLine(cover),
              across,
              snowEven(cover),
            ) as [number, number, number];
            const sight = position.map(
              (each, axis) => each + (standing[axis] as number) - (camera[axis] as number),
            ) as [number, number, number];
            const away = Math.hypot(...sight);
            const cosine = Math.abs(nx * sight[0] + ny * sight[1] + nz * sight[2]) / away;
            const pixel = (across * away) / Math.max(cosine, 0.01);
            const lie = snowLie(
              nx * SNOW_SHADE_TOWARD[0] + nz * SNOW_SHADE_TOWARD[1],
              hollow,
              Math.abs(lateral),
            );
            pixels.push(pixel);
            lies.push(lie);
            for (const [large, broken] of [
              [0.3, 0.7],
              [0.62, 0.35],
            ] as const) {
              const edge = large * weights[0] + broken * weights[1] + weights[2];
              const score = snowScore(large, broken, smooth(...SNOW_BROKEN_GONE_METRES, pixel));
              expect(smooth(0, 1, edge)).toBeCloseTo(
                snowPatch(score - lie, snowLine(cover), pixel, cover),
                5,
              );
            }
          }
        }
      }
    }
    // Near and far, and leaning both ways: not one case many times over.
    expect(Math.min(...pixels)).toBeLessThan(0.1);
    expect(Math.max(...pixels)).toBeGreaterThan(SNOW_PATCH_GONE_METRES[1]);
    expect(Math.min(...lies)).toBeLessThan(-0.1);
    expect(Math.max(...lies)).toBeGreaterThan(0.1);
  });

  it('makes of a place’s snow its colour, its share of the frame’s, its share of the light and its tint', () => {
    // Any two numbers of a place will do for the noise here; which scales it is asked at is held above.
    const noise = (x: number, z: number): number => (Math.abs(x * 0.7 + z * 0.3) * 1.7) % 1;
    const cover = 0.4;
    const bare = [0.1, 0.2, 0.05];
    const white = [0.8, 0.85, 0.9];
    const tint = [0.7, 0.9, 1.3];
    const answer = (of: string) => {
      const program = new GlslProgram(
        `float oylNoise(vec2 p) { return fract(abs(p.x * 0.7 + p.y * 0.3) * 1.7); }
${SNOW_PATCH_GLSL}
${block(
  `float oylSnowHere = 0.0; float oylSnowShare = 1.0; float oylSnowLit = 0.0; vec3 oylGroundTint = vec3(1.0);${SNOW_PATCH_MAIN}`,
  'vec3 vOylGround, vec3 vOylSnowEdge, vec3 diffuseColor, vec3 vColor, float oylSnowOver, vec3 oylBareGround, vec3 oylSnowGround',
  of,
)}`,
      );
      return (x: number, z: number): readonly number[] =>
        program.call(
          'drawn',
          [x, 40, z],
          [-2, -1.5, 2.2],
          [9, 9, 9],
          tint,
          1 / cover,
          bare,
          white,
        ) as readonly number[];
    };
    const [colour, shares, tinted] = [
      answer('diffuseColor'),
      answer('vec3(oylSnowHere, oylSnowShare, oylSnowLit)'),
      answer('oylGroundTint'),
    ];
    const seen = new Set<number>();
    for (const [x, z] of places(10, 300, 60, 7)) {
      const here = smooth(
        0,
        1,
        -2 * noise(...readAt(x, z)[0]) - 1.5 * noise(...readAt(x, z)[1]) + 2.2,
      );
      seen.add(Math.round(here * 4));
      const drawn = colour(x, z);
      const [whole, share, lit] = shares(x, z) as [number, number, number];
      expect(whole).toBeCloseTo(here, 9);
      // The frame's own snow times it is what lies here.
      expect(share * cover).toBeCloseTo(here, 9);
      [0, 1, 2].forEach((channel) => {
        const [under, snow] = [bare[channel] as number, white[channel] as number];
        expect(drawn[channel]).toBeCloseTo(under * (1 - here) + snow * here, 9);
        expect(tinted(x, z)[channel]).toBeCloseTo((tint[channel] as number) * (1 - here) + here, 9);
      });
      expect(lit).toBeCloseTo(((white[1] as number) * here) / (drawn[1] as number), 9);
    }
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it('lays on a hedge’s top what lies on the ground at the same place — #4837', () => {
    // Any noise will do, the same to both; where each scale is asked is `readAt`'s.
    const noise = (x: number, y: number): number => (Math.abs(x * 0.7 + y * 0.3) * 1.7) % 1;
    const program = new GlslProgram(
      `float oylNoise(vec2 p) { return fract(abs(p.x * 0.7 + p.y * 0.3) * 1.7); }\n${SNOW_PATCH_GLSL}\n${SNOW_LYING_GLSL}`,
    );
    const seen = new Set<number>();
    for (const cover of [0.25, 0.5, 0.75]) {
      for (const [x, z] of places(-40, 700, 60, 7)) {
        const [large, broken] = readAt(x, z);
        const score = snowScore(noise(...large), noise(...broken), 0);
        const lying = program.call('oylSnowLyingAt', [x, z], snowLine(cover)) as number;
        expect(lying).toBeCloseTo(snowPatch(score, snowLine(cover), 0, cover), 4);
        seen.add(Math.round(lying * 4));
      }
    }
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it('asks nothing where snow does not lie in patches: every answer is the frame’s own', () => {
    const off = SNOW_PATCH_PARS.slice(SNOW_PATCH_PARS.indexOf('#else'));
    expect(off.match(/#define .*/g)).toEqual([
      '#define oylSnowHere oylGroundSnow',
      '#define oylSnowShare 1.0',
      '#define oylSnowLit oylGroundSnow',
      '#define oylGroundTint vColor.rgb',
    ]);
    for (const text of [SNOW_PATCH_PARS, SNOW_SIGHT_PARS, SNOW_SIGHT_VERTEX, SNOW_PATCH_MAIN])
      expect(text.trim().startsWith('#ifdef SNOW_PATCHES')).toBe(true);
  });
});
