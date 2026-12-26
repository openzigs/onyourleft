// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #2700: mapped bare ground drawn in its own colour, not the grass's.
 *
 * #2662 classed a beach as `bare`, so nothing grows on it and no field is
 * fenced across it, but the ground under it was still drawn in the world's
 * one grass colour. Since #2700 the mask keeps what bare ground is made of
 * (`land-class.ts` §`BARE_SURFACE_OF_KIND`), `landform.ts` writes it for
 * every vertex of the ground, and `three-renderer.ts` §`TerrainBelt` folds
 * each surface's colour into the colours it uploads.
 *
 * The beach is read back through the path the renderer draws: `sceneFrame`
 * with the ride's mask, then the renderer's own `TerrainBelt`, then the
 * `color` attribute a GPU would be handed — times the material's colour, which
 * is what the shader multiplies it by. Its control is the covered `other`
 * ground beside it, drawn exactly as before. **No OpenStreetMap data and no
 * real place**: rectangles from arithmetic.
 */

import { describe, expect, it } from 'vitest';

import { metres, type RouteProfile } from '@onyourleft/domain';
import type { Box, LandUseFeature } from '@onyourleft/map-features';

import { retainedFrame } from './frame-testing';
import {
  BARE_SURFACE_OF_KIND,
  LAND_CLASS_OF_KIND,
  landClassMask,
  NO_LAND_CLASS,
  type BareSurface,
  type LandClassMask,
} from './land-class';
import { TERRAIN_COLUMN_OFFSETS } from './landform';
import { circuitRoute, northRoute, outAndBackRoute, rollingRoute } from './route-fixtures-testing';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { landUseCorridor } from './testing/land-use-fixtures';
import { corridorOrigin } from './terrain';
import { TerrainBelt } from './three-renderer';
import { BARE_SURFACE_COLOURS, bareSurfaceColourIn, groundColourIn, worldStyle } from './world';
import type { WorldCorridor } from './world-data/corridor';

/** A level 6 km road due north: local `z` is distance along, `x` is across. */
const ROUTE = northRoute(6_000, () => 10);
/** The middle 2 km, covered, 1 km either side of the road. */
const MIDDLE: Box = { minX: -1_000, maxX: 1_000, minZ: 2_000, maxZ: 4_000 };
/** A beach on the right of the road, and bare rock on its left, the length of the covered stretch. */
const BEACH: Box = { minX: 40, maxX: 200, minZ: 2_000, maxZ: 4_000 };
const ROCK: Box = { minX: -200, maxX: -40, minZ: 2_000, maxZ: 4_000 };

function rectangle(kind: string, box: Box): LandUseFeature {
  return {
    layer: 'landuse',
    kind,
    rings: [
      Float32Array.of(
        box.minX,
        box.minZ,
        box.maxX,
        box.minZ,
        box.maxX,
        box.maxZ,
        box.minX,
        box.maxZ,
      ),
    ],
  };
}

function corridorOf(landUse: readonly LandUseFeature[], box: Box = MIDDLE): WorldCorridor {
  return {
    routeId: 'bare-ground-fixture',
    origin: { latitude: 51.5, longitude: -0.12, elevation: 0 },
    covered: (x, z) => x >= box.minX && x < box.maxX && z >= box.minZ && z < box.maxZ,
    coveredBoxes: [box],
    landUse,
    buildings: [],
    paths: [],
    streets: [],
  };
}

/** sRGB to linear, the conversion three's `Color.setHex` makes for the shader. */
function linear(hex: number): readonly [number, number, number] {
  return [16, 8, 0].map((shift) => {
    const c = ((hex >> shift) & 0xff) / 255;
    return c < 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as unknown as readonly [number, number, number];
}

/** The frame at `at` metres (3 km of {@link ROUTE} by default), with the ride's mask. */
function frameAt(land: LandClassMask, profile: RouteProfile = ROUTE, at = 3_000) {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(at) } },
    landClass: land,
  });
}

/** Well inside `box`, a cell clear of its edges, so no 5 m cell there is half another's. */
function within(box: Box, x: number, z: number, margin = 6): boolean {
  return (
    x > box.minX + margin && x < box.maxX - margin && z > box.minZ + margin && z < box.maxZ - margin
  );
}

/**
 * Every vertex of the frame's ground, with the colour the renderer drew it in
 * — the uploaded `color` attribute times the material's colour, linear — and
 * the share of it that is the mottle and wet margin `landform.ts` wrote.
 */
function drawn(
  land: LandClassMask,
  snowCover = 0,
  groundColour = worldStyle(ROUTE).groundColour,
  frame = frameAt(land),
  bare?: number,
): {
  readonly vertices: readonly {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    /** The drawn colour over the mesh's own colour: what the surface made of the ground's. */
    readonly surface: readonly [number, number, number];
    readonly uploaded: readonly [number, number, number];
    readonly built: readonly [number, number, number];
    /** The uploaded normal's length. */
    readonly length: number;
  }[];
  readonly ground: readonly [number, number, number];
} {
  const mesh = frame.terrain.mesh;
  const belt = new TerrainBelt();
  belt.update(mesh, groundColour, snowCover, bare);
  const normal = belt.mesh.geometry.getAttribute('normal').array as Float32Array;
  const colour = belt.mesh.geometry.getAttribute('color').array as Float32Array;
  const ground = linear(groundColour);
  const vertices = [];
  for (let at = 0; at * 3 < mesh.vertices.length; at += 1) {
    const built = [0, 1, 2].map((c) => mesh.colours[at * 3 + c] as number) as unknown as readonly [
      number,
      number,
      number,
    ];
    const uploaded = [0, 1, 2].map((c) => colour[at * 3 + c] as number) as unknown as readonly [
      number,
      number,
      number,
    ];
    vertices.push({
      x: mesh.vertices[at * 3] as number,
      y: mesh.vertices[at * 3 + 1] as number,
      z: mesh.vertices[at * 3 + 2] as number,
      surface: [0, 1, 2].map(
        (c) => ((uploaded[c] as number) / (built[c] as number)) * (ground[c] as number),
      ) as unknown as readonly [number, number, number],
      uploaded,
      built,
      length: Math.hypot(...normal.subarray(at * 3, at * 3 + 3)),
    });
  }
  return { vertices, ground };
}

function expectColour(
  actual: readonly [number, number, number],
  expected: readonly [number, number, number],
  label: string,
): void {
  for (let c = 0; c < 3; c += 1) {
    expect(actual[c], `${label}, channel ${String(c)}`).toBeCloseTo(expected[c] as number, 4);
  }
}

describe('#2700 what bare ground is made of, through landClassMask', () => {
  it('reads each bare kind as its own surface, and every other kind as none', () => {
    const expected: Record<string, BareSurface | undefined> = {
      beach: 'sand',
      sand: 'sand',
      bare_rock: 'stone',
      glacier: 'ice',
      runway: 'paved',
      taxiway: 'paved',
      platform: 'paved',
      pier: 'paved',
      aerodrome: 'earth',
      dam: 'earth',
      // Not bare: no surface, so drawn as the ground always was.
      farmland: undefined,
      residential: undefined,
      grassland: undefined,
    };
    const fixture = landUseCorridor(Object.keys(expected));
    const land = landClassMask(fixture.corridor);
    for (const [kind, surface] of Object.entries(expected)) {
      const [x, z] = fixture.centreOf(kind);
      expect(land.bareSurfaceAt(x, z), kind).toBe(surface);
      // The class is what #2662 made it: one code a surface moves no precedence.
      expect(land.classAt(x, z) === 'bare', kind).toBe(surface !== undefined);
    }
    expect(NO_LAND_CLASS.bareSurfaceAt(0, 0)).toBeUndefined();
  });

  it('names every bare kind’s surface beside its rule (ADR 0054 D-5.1)', () => {
    const bare = Object.keys(LAND_CLASS_OF_KIND).filter((k) => LAND_CLASS_OF_KIND[k] === 'bare');
    expect(Object.keys(BARE_SURFACE_OF_KIND).sort()).toEqual(bare.sort());
  });

  it('paves a runway drawn over its airfield, whichever polygon comes first', () => {
    const airfield: Box = { minX: 0, maxX: 300, minZ: 0, maxZ: 300 };
    const strip: Box = { minX: 100, maxX: 200, minZ: 100, maxZ: 200 };
    for (const features of [
      [rectangle('aerodrome', airfield), rectangle('runway', strip)],
      [rectangle('runway', strip), rectangle('aerodrome', airfield)],
    ]) {
      const land = landClassMask(corridorOf(features, airfield));
      expect(land.bareSurfaceAt(150, 150)).toBe('paved');
      expect(land.bareSurfaceAt(50, 50)).toBe('earth');
    }
  });

  it('paves a pier drawn across a beach, whichever polygon comes first', () => {
    const shore: Box = { minX: 0, maxX: 300, minZ: 0, maxZ: 300 };
    const pier: Box = { minX: 100, maxX: 200, minZ: 100, maxZ: 200 };
    for (const features of [
      [rectangle('beach', shore), rectangle('pier', pier)],
      [rectangle('pier', pier), rectangle('beach', shore)],
    ]) {
      const land = landClassMask(corridorOf(features, shore));
      expect(land.bareSurfaceAt(150, 150)).toBe('paved');
      expect(land.bareSurfaceAt(50, 50)).toBe('sand');
    }
  });

  it('keeps built-up land over bare ground: an airport’s terminal is not paved over', () => {
    const airfield: Box = { minX: 0, maxX: 300, minZ: 0, maxZ: 300 };
    const terminal: Box = { minX: 100, maxX: 200, minZ: 100, maxZ: 200 };
    const land = landClassMask(
      corridorOf([rectangle('commercial', terminal), rectangle('runway', airfield)], airfield),
    );
    expect(land.classAt(150, 150)).toBe('built-up');
    expect(land.bareSurfaceAt(150, 150)).toBeUndefined();
  });
});

describe('#2700 a beach drawn as sand, through the renderer’s own ground', () => {
  const land = landClassMask(corridorOf([rectangle('beach', BEACH), rectangle('bare_rock', ROCK)]));

  it('draws every vertex on the beach in the sand’s colour, and on the rock in the stone’s', () => {
    const { vertices } = drawn(land);
    const sand = linear(BARE_SURFACE_COLOURS.sand);
    const stone = linear(BARE_SURFACE_COLOURS.stone);
    const onBeach = vertices.filter((v) => within(BEACH, v.x, v.z));
    const onRock = vertices.filter((v) => within(ROCK, v.x, v.z));
    // The frame reaches the beach and the rock, both sides, near and far.
    expect(onBeach.length).toBeGreaterThan(100);
    expect(onRock.length).toBeGreaterThan(100);
    for (const v of onBeach) expectColour(v.surface, sand, `beach at ${String(v.x)}`);
    for (const v of onRock) expectColour(v.surface, stone, `rock at ${String(v.x)}`);
  });

  it('draws the covered ground beside them as before, and a ride with no mask to the bit', () => {
    const { vertices, ground } = drawn(land);
    const other = vertices.filter(
      (v) =>
        v.z > MIDDLE.minZ + 6 &&
        v.z < MIDDLE.maxZ - 6 &&
        (v.x > BEACH.maxX + 6 || v.x < ROCK.minX - 6 || Math.abs(v.x) < BEACH.minX - 6),
    );
    expect(other.length).toBeGreaterThan(10);
    for (const v of other) expectColour(v.surface, ground, `other at ${String(v.x)}`);
    // No mask: what is uploaded is what `landform.ts` built, exactly.
    for (const v of drawn(NO_LAND_CLASS).vertices) expect(v.uploaded).toEqual(v.built);
  });

  it('lays the ground’s own snow over the beach, as over the fields beside it', () => {
    // Under a full cover the world's ground is the snow, and so is the sand.
    const snow = bareSurfaceColourIn('earth', 1);
    expect(bareSurfaceColourIn('sand', 1)).toBe(snow);
    const { vertices, ground } = drawn(land, 1, snow);
    const onBeach = vertices.filter((v) => within(BEACH, v.x, v.z));
    expect(onBeach.length).toBeGreaterThan(100);
    for (const v of onBeach) expectColour(v.surface, ground, `snowy beach at ${String(v.x)}`);
    // And part-way, part-way: between the sand and the snow.
    expect(bareSurfaceColourIn('sand', 0)).toBe(BARE_SURFACE_COLOURS.sand);
    const half = bareSurfaceColourIn('sand', 0.5);
    expect(half).not.toBe(BARE_SURFACE_COLOURS.sand);
    expect(half).not.toBe(snow);
    // And what the renderer uploads there is that colour, read back through the belt.
    const partway = drawn(land, 0.5, snow);
    const halfBeach = partway.vertices.filter((v) => within(BEACH, v.x, v.z));
    expect(halfBeach.length).toBeGreaterThan(100);
    for (const v of halfBeach)
      expectColour(v.surface, linear(half), `half-snowy beach at ${String(v.x)}`);
  });

  it('tints the beach as under no snow where the ground’s program lays the snow itself, in patches — #4759', () => {
    const bareColour = worldStyle(ROUTE).snow.bareColour;
    const snowed = groundColourIn(worldStyle(ROUTE), 0.5);
    const patchy = drawn(land, 0.5, snowed, frameAt(land), bareColour);
    const summer = drawn(land, 0, bareColour);
    expect(patchy.vertices.length).toBe(summer.vertices.length);
    patchy.vertices.forEach((each, at) =>
      expect(each.uploaded).toEqual(summer.vertices[at]?.uploaded),
    );
    // Not the tint of half a cover, which is what it is handed beside it.
    const half = drawn(land, 0.5, snowed);
    expect(
      half.vertices.some((each, at) => each.uploaded[2] !== patchy.vertices[at]?.uploaded[2]),
    ).toBe(true);
  });

  it('hands the program its hollows only where snow lies in patches, and one switch of it with them — #4759', () => {
    const hills = rollingRoute();
    const lengths = (bare: number | undefined): number[] =>
      drawn(NO_LAND_CLASS, 0.5, 0x778866, frameAt(NO_LAND_CLASS, hills, 900), bare).vertices.map(
        (each) => each.length,
      );
    for (const each of lengths(undefined)) expect(each).toBeCloseTo(1, 5);
    const marked = lengths(0x557744);
    expect(Math.max(...marked)).toBeGreaterThan(1.2);
    expect(Math.min(...marked)).toBeLessThan(0.8);
    expect(Math.min(...marked)).toBeGreaterThan(0.59);

    const belt = new TerrainBelt();
    const material = new TerrainBelt().mesh.material as unknown as {
      defines?: Record<string, string>;
      version: number;
    };
    belt.setPhotographic(material as unknown as Parameters<TerrainBelt['setPhotographic']>[0]);
    const mesh = frameAt(land).terrain.mesh;
    const compiled: [boolean, number][] = [];
    for (const bare of [undefined, 0x557744, 0x557744, undefined, undefined]) {
      belt.update(mesh, 0x557744, 0.5, bare);
      compiled.push([Object.hasOwn(material.defines ?? {}, 'SNOW_PATCHES'), material.version]);
    }
    // One program built as the patches come and one as they go; none on a frame like the last.
    const from = compiled[0]?.[1] ?? Number.NaN;
    expect(compiled).toEqual([
      [false, from],
      [true, from + 1],
      [true, from + 1],
      [false, from + 2],
      [false, from + 2],
    ]);
  });

  it('draws the ground round a turning point on a beach as sand too', () => {
    // #1996's out-and-back: the rows round the turn are written by
    // `retracedGround`, not the main pass, and the other pass's rows are sunk.
    const outAndBack = outAndBackRoute();
    const everywhere: Box = { minX: -3_000, maxX: 3_000, minZ: -3_000, maxZ: 3_000 };
    const beach = landClassMask(corridorOf([rectangle('beach', everywhere)], everywhere));
    const frame = frameAt(beach, outAndBack, outAndBack.totalDistance / 2 - 12);
    // Non-vacuity: this frame holds both passes, so it has a turning point.
    expect(frame.corridor.retraced.includes(1)).toBe(true);
    const lowest = Math.min(...frame.corridor.centre.map((point) => point.y));
    const sand = linear(BARE_SURFACE_COLOURS.sand);
    const { vertices } = drawn(beach, 0, worldStyle(outAndBack).groundColour, frame);
    // Every vertex drawn, which is every one not sunk out of sight under its road.
    const shown = vertices.filter((v) => v.y > lowest - 100);
    expect(shown.length).toBeGreaterThan(100);
    for (const v of shown) expectColour(v.surface, sand, `turn at ${String(v.x)}, ${String(v.z)}`);
  });

  it('leaves the mesh’s lent colours as built, and a retained frame keeps its surfaces', () => {
    const frame = frameAt(land);
    const before = frame.terrain.mesh.colours.slice();
    new TerrainBelt().update(frame.terrain.mesh, worldStyle(ROUTE).groundColour);
    expect(frame.terrain.mesh.colours).toEqual(before);
    const kept = retainedFrame(frame).terrain.mesh;
    expect(kept.surfaces).not.toBe(frame.terrain.mesh.surfaces);
    expect(kept.surfaces).toEqual(frame.terrain.mesh.surfaces);
    expect(kept.surfaces.some((byte) => byte !== 0)).toBe(true);
  });
});

describe('#4922 a patch of bare ground too small for the ground’s columns is not drawn over a hill', () => {
  /** A square patch 45 m across, a ball field's infield, its middle `lateral` out on the right. */
  const patch = (lateral: number, long = 45): Box => ({
    minX: lateral - 22.5,
    maxX: lateral + 22.5,
    minZ: 3_200 - long / 2,
    maxZ: 3_200 + long / 2,
  });
  /** The colours, once each, drawn on the vertices inside `box`, in the frame at 3 km. */
  const coloursOn = (
    kind: string,
    box: Box,
    margin = 6,
  ): readonly (readonly [number, number, number])[] => {
    const mask = landClassMask(corridorOf([rectangle(kind, box)]));
    const on = drawn(mask).vertices.filter((v) => within(box, v.x, v.z, margin));
    // Non-vacuity: the ground has vertices there, and the map says bare.
    expect(on.length).toBeGreaterThan(2);
    for (const v of on) expect(mask.classAt(v.x, v.z)).toBe('bare');
    return on.map((v) => v.surface);
  };
  const GRASS = linear(worldStyle(ROUTE).groundColour);
  const SAND = linear(BARE_SURFACE_COLOURS.sand);

  it('draws an infield as sand to 90 m out, where the columns hold it, and as grass from 135', () => {
    for (const lateral of [40, 60, 90]) {
      for (const each of coloursOn('sand', patch(lateral))) {
        expectColour(each, SAND, `infield ${String(lateral)} m out`);
      }
    }
    for (const lateral of [135, 200, 300]) {
      for (const each of coloursOn('sand', patch(lateral))) {
        expectColour(each, GRASS, `infield ${String(lateral)} m out`);
      }
    }
  });

  it('draws a beach no wider than the infield as sand still, for its length', () => {
    for (const each of coloursOn('beach', patch(200, 1_600))) {
      expectColour(each, SAND, 'a long beach 200 m out');
    }
  });

  it('draws a long thin beach, a dam and a pier as sand, earth and paving still, however far out — #4925', () => {
    for (const [kind, surface, wide, long] of [
      ['beach', 'sand', 15, 400],
      ['dam', 'earth', 12, 400],
      ['pier', 'paved', 15, 200],
    ] as const) {
      for (const lateral of [135, 200, 300]) {
        const strip = {
          ...patch(lateral, long),
          minX: lateral - wide / 2,
          maxX: lateral + wide / 2,
        };
        for (const each of coloursOn(kind, strip, 1)) {
          expectColour(
            each,
            linear(BARE_SURFACE_COLOURS[surface]),
            `${kind} ${String(lateral)} m out`,
          );
        }
      }
    }
    // One as thin and no longer than the columns are apart is no shoreline.
    const short = { ...patch(200, 60), minX: 195, maxX: 205 };
    for (const each of coloursOn('beach', short, 1)) expectColour(each, GRASS, 'a short strip');
  });

  it('draws a patch lying across two columns at the nearer, and not at the farther', () => {
    const across = { ...patch(0, 35), minX: 83, maxX: 142 };
    const on = drawn(landClassMask(corridorOf([rectangle('sand', across)]))).vertices.filter((v) =>
      within(across, v.x, v.z),
    );
    const near = on.filter((v) => v.x < 112);
    const far = on.filter((v) => v.x > 112);
    expect(near.length).toBeGreaterThan(0);
    expect(far.length).toBeGreaterThan(0);
    for (const v of near) expectColour(v.surface, SAND, 'at 90 m');
    for (const v of far) expectColour(v.surface, GRASS, 'at 135 m');
  });

  it('draws mapped rock as it was, however small the outcrop and wherever it is', () => {
    const stone = linear(BARE_SURFACE_COLOURS.stone);
    for (const lateral of [90, 135, 200, 300]) {
      for (const each of coloursOn('bare_rock', patch(lateral))) {
        expectColour(each, stone, `outcrop ${String(lateral)} m out`);
      }
    }
  });

  it('takes the columns a bend has drawn onto one point as one column', () => {
    const everywhere: Box = { minX: -1_000, maxX: 1_000, minZ: -1_000, maxZ: 1_000 };
    // Infields 25 m across with 10 m of grass between them, all over a circuit
    // whose inside is folded short of its centre: 162 m in, 27 m from the
    // column before, where they are drawn, and 189 m in, 54 m from it, where not.
    const infields: LandUseFeature[] = [];
    for (let minX = -490; minX < 450; minX += 35) {
      for (let minZ = -490; minZ < 450; minZ += 35) {
        infields.push(rectangle('sand', { minX, maxX: minX + 25, minZ, maxZ: minZ + 25 }));
      }
    }
    const mask = landClassMask(corridorOf(infields, everywhere));
    const columns = TERRAIN_COLUMN_OFFSETS.length;
    for (const [radius, holds] of [
      [180, true],
      [210, false],
    ] as const) {
      const { mesh } = frameAt(mask, circuitRoute(radius), 300).terrain;
      const at = (side: number, column: number): string => {
        const vertex = (side * columns + column) * 3;
        return `${String(mesh.vertices[vertex])},${String(mesh.vertices[vertex + 2])}`;
      };
      let folded = 0;
      for (let side = 0; side < mesh.rows * 2; side += 1) {
        const end = at(side, columns - 1);
        const onIt = TERRAIN_COLUMN_OFFSETS.map((_, column) => column).filter(
          (column) => at(side, column) === end,
        );
        const vertex = (side * columns + columns - 1) * 3;
        const x = mesh.vertices[vertex] as number;
        const z = mesh.vertices[vertex + 2] as number;
        // The fold is let in and out over a few rows at the frame's ends: not those.
        const out = Math.abs(mesh.fields[(side * columns + columns - 1) * 2 + 1] as number);
        if (onIt.length < 2 || out < 0.88 * radius || out > 0.91 * radius) continue;
        if (mask.bareSurfaceAt(x, z) !== 'sand') continue;
        folded += 1;
        for (const column of onIt) {
          expect(mesh.surfaces[side * columns + column] !== 0, `${String(radius)} m`).toBe(holds);
        }
      }
      expect(folded).toBeGreaterThan(5);
    }
  });
});
