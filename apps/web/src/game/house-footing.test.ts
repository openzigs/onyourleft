// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A village's house model on a sloping plot — #4775: a level floor, the
 * uphill side cut a little into the ground, the downhill side on a footing
 * that reaches it, and no corner over air.
 *
 * Held three ways: the footing's own triangles (`house-footing.ts`), on a
 * made-up wall and on every shipped model; where a frame stands each model,
 * against the ground that frame draws, on the five made-up routes the issue
 * measured; and what the belt writes for the GPU.
 */

import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { metres, type RouteProfile } from '@onyourleft/domain';

import { BUILT_KINDS, DOOR_FLIGHT_METRES, FOUNDATION_METRES, HOUSE_BASE_METRES } from './buildings';
import { CAMERA_TARGET_AHEAD_METRES } from './camera';
import {
  HOUSE_CUT_BEHIND_METRES,
  HOUSE_CUT_METRES,
  HOUSE_DOOR_FOOTING_METRES,
  HOUSE_FOOTING_METRES,
  BASE_UV_FROM,
  HOUSE_DOOR_RISE_METRES,
  withHouseFooting,
  type FootedGeometry,
} from './house-footing';
import { footedOver, footingCorners, smallerOf } from './house-footing-testing';
import { HOUSE_MODELS, MAIN_STREET_MODEL, VILLAGE_HOUSE_MODELS } from './house-models';
import { groundHeightReader, standingOnGround } from './landform';
import { readGlb } from './model-bytes-testing';
import type { CameraPose, SceneFrame } from './port';
import { houseModelFile } from './realistic-assets';
import { accessorValues } from './realistic-bytes-testing';
import { REALISTIC_STRUCTURE_ITEMS } from './realistic-budget';
import {
  hillRoute,
  longRollingRoute,
  northRoute,
  steepValleyRoute,
  valleyRoute,
  windingRoute,
} from './route-fixtures-testing';
import { scatterSeed, type ScatterItem } from './scatter';
import { sceneFrame } from './scene';
import {
  footingOnWay,
  groundedFootprintOf,
  MODEL_PLOT_MARGIN_METRES,
  STRUCTURE_FOOTPRINTS,
  structuresAt,
} from './settlements';
import { atStartLine } from './simulation';
import { DOOR_PATH_LIFT_METRES } from './streets';
import { corridorOrigin } from './terrain';
import { VillageHouseBelt, type RealisticHouses } from './three-renderer';

const SHIPPED = fileURLToPath(new URL('../../public/realistic/', import.meta.url));

/** A committed house model as the belt copies one: its one primitive's triangles, not indexed. */
function shipped(file: string): FootedGeometry {
  const glb = readGlb(join(SHIPPED, file));
  const json = glb.json as unknown as Parameters<typeof accessorValues>[0] & {
    readonly meshes: readonly {
      readonly primitives: readonly {
        readonly indices?: number;
        readonly attributes: Readonly<Record<string, number>>;
      }[];
    }[];
  };
  const primitive = json.meshes[0]?.primitives[0];
  if (primitive === undefined) throw new Error(`${file}: no primitive`);
  const of = (name: string): Float64Array => {
    const accessor = primitive.attributes[name];
    if (accessor === undefined) throw new Error(`${file}: no ${name}`);
    return accessorValues(json, glb.binary, accessor).values;
  };
  const positions = of('POSITION');
  const normals = of('NORMAL');
  const uvs = of('TEXCOORD_0');
  const order =
    primitive.indices === undefined
      ? Array.from({ length: positions.length / 3 }, (_, at) => at)
      : Array.from(accessorValues(json, glb.binary, primitive.indices).values);
  const position = new Float32Array(order.length * 3);
  const normal = new Float32Array(order.length * 3);
  const uv = new Float32Array(order.length * 2);
  order.forEach((vertex, at) => {
    for (let axis = 0; axis < 3; axis += 1) {
      position[at * 3 + axis] = positions[vertex * 3 + axis] as number;
      normal[at * 3 + axis] = normals[vertex * 3 + axis] as number;
    }
    uv[at * 2] = uvs[vertex * 2] as number;
    uv[at * 2 + 1] = uvs[vertex * 2 + 1] as number;
  });
  return { position, normal, uv, triangles: order.length / 3 };
}

/** One triangle's three corners. */
function triangleAt(geometry: FootedGeometry, triangle: number): readonly number[][] {
  return [0, 1, 2].map((corner) =>
    Array.from(
      geometry.position.subarray((triangle * 3 + corner) * 3, (triangle * 3 + corner) * 3 + 3),
    ),
  );
}

/** A triangle's own facing, from its winding. */
function facing(corners: readonly number[][]): readonly [number, number, number] {
  const [a, b, c] = corners as [number[], number[], number[]];
  const u = [0, 1, 2].map((axis) => (b[axis] as number) - (a[axis] as number));
  const v = [0, 1, 2].map((axis) => (c[axis] as number) - (a[axis] as number));
  const cross: [number, number, number] = [
    (u[1] as number) * (v[2] as number) - (u[2] as number) * (v[1] as number),
    (u[2] as number) * (v[0] as number) - (u[0] as number) * (v[2] as number),
    (u[0] as number) * (v[1] as number) - (u[1] as number) * (v[0] as number),
  ];
  const length = Math.hypot(...cross) || 1;
  return [cross[0] / length, cross[1] / length, cross[2] / length];
}

describe('the footing under a house model — #4775', () => {
  /**
   * A wall 4 m long and 3 m high facing +Z, two triangles, its foot on the
   * ground; a floor behind it, facing down, one edge on the ground and its
   * third corner a step up; and a wall 1 m up that touches no ground. Each
   * vertex its own texture coordinate.
   */
  const wall: FootedGeometry = (() => {
    const corners = [
      // The wall: (0,0) → (4,0) → (4,3), and (0,0) → (4,3) → (0,3).
      [0, 0, 0],
      [4, 0, 0],
      [4, 3, 0],
      [0, 0, 0],
      [4, 3, 0],
      [0, 3, 0],
      // The floor, facing down.
      [0, 0, 0],
      [0, 0.3, -2],
      [4, 0, 0],
      // A wall that starts a metre up.
      [0, 1, -2],
      [4, 4, -2],
      [4, 1, -2],
    ];
    const normals = [
      [0, 0, 1],
      [0, 0, 1],
      [0, 0, 1],
      [0, 0, 1],
      [0, 0, 1],
      [0, 0, 1],
      [0, -1, 0],
      [0, -1, 0],
      [0, -1, 0],
      [0, 0, -1],
      [0, 0, -1],
      [0, 0, -1],
    ];
    return {
      position: Float32Array.from(corners.flat()),
      normal: Float32Array.from(normals.flat()),
      uv: Float32Array.from(corners.flatMap((_, at) => [at / 16, 1 - at / 16])),
      triangles: 4,
    };
  })();

  it('carries a wall’s foot straight down, facing the way the wall faces, in metres of stone', () => {
    const footed = withHouseFooting(wall, 2);
    // One edge on the ground under a wall: two triangles. The floor has an
    // edge on the ground too and faces down, and the raised wall touches no
    // ground: neither is a wall's foot.
    expect(footed.triangles).toBe(wall.triangles + 2);
    // The model's own triangles first, untouched.
    expect(Array.from(footed.position.subarray(0, 36))).toEqual(Array.from(wall.position));
    expect(Array.from(footed.normal.subarray(0, 36))).toEqual(Array.from(wall.normal));
    expect(Array.from(footed.uv.subarray(0, 24))).toEqual(Array.from(wall.uv));
    const added = [4, 5].flatMap((triangle) => triangleAt(footed, triangle));
    // From the wall's foot to 2 m under it, under the whole of its 4 m.
    expect(added.map(([, y]) => y).sort()).toEqual([-2, -2, -2, 0, 0, 0]);
    expect(Math.min(...added.map(([x]) => x as number))).toBe(0);
    expect(Math.max(...added.map(([x]) => x as number))).toBe(4);
    for (const [, , z] of added) expect(z).toBe(0);
    // Both face +Z by their winding, as the wall does, and say so in their normals.
    for (const triangle of [4, 5]) {
      expect(facing(triangleAt(footed, triangle))[2]).toBeCloseTo(1, 6);
      expect(facing(triangleAt(wall, 0))[2]).toBeCloseTo(1, 6);
    }
    expect(Array.from(footed.normal.subarray(36))).toEqual(
      Array.from({ length: 6 }, () => [0, 0, 1]).flat(),
    );
    // Each vertex says where it is along the wall and up it, in metres, and
    // that it is no place in the atlas: the walls above keep theirs.
    for (let vertex = 12; vertex < 18; vertex += 1) {
      const [x, y] = [footed.position[vertex * 3], footed.position[vertex * 3 + 1]];
      expect(footed.uv[vertex * 2]).toBeGreaterThan(BASE_UV_FROM);
      expect(footed.uv[vertex * 2 + 1]).toBe(y);
      const first = 12;
      expect((footed.uv[vertex * 2] as number) - (footed.uv[first * 2] as number)).toBe(
        (x as number) - (footed.position[first * 3] as number),
      );
    }
    expect(Math.max(...wall.uv)).toBeLessThan(BASE_UV_FROM);
  });

  it('reaches as far as it is asked to, and adds nothing to a model with no foot or for no depth', () => {
    const deep = withHouseFooting(wall, 3.5);
    expect(
      Math.min(...Array.from(deep.position.subarray(36)).filter((_, at) => at % 3 === 1)),
    ).toBe(-3.5);
    expect(withHouseFooting(wall, 0)).toBe(wall);
    const raised: FootedGeometry = {
      position: wall.position.subarray(27),
      normal: wall.normal.subarray(27),
      uv: wall.uv.subarray(18),
      triangles: 1,
    };
    expect(withHouseFooting(raised)).toBe(raised);
    // By default, as far as every village house's base reaches.
    expect(
      Math.min(...Array.from(withHouseFooting(wall).position).filter((_, at) => at % 3 === 1)),
    ).toBe(-HOUSE_BASE_METRES);
  });

  it('carries every village model’s own steps on down its base, a step at a time, to the ground a door may stand over', () => {
    for (const index of VILLAGE_HOUSE_MODELS) {
      const model = HOUSE_MODELS[index] as (typeof HOUSE_MODELS)[number];
      const geometry = shipped(houseModelFile(model.id));
      const plain = withHouseFooting(geometry);
      const stepped = withHouseFooting(geometry, undefined, true);
      const added = Array.from({ length: stepped.triangles - plain.triangles }, (_, at) =>
        triangleAt(stepped, plain.triangles + at),
      );
      // 12 treads, 11 risers and the last to the foot of the base, and two faces a
      // side: a flight, or a duplex's two.
      const flights = added.length / (2 * (12 + 12 + 4));
      expect([1, 2], model.id).toContain(flights);
      // From the foot of the steps the model has, the furthest out it stands on the ground.
      let own = -Infinity;
      for (let vertex = 0; vertex < geometry.triangles * 3; vertex += 1) {
        if (Math.abs(geometry.position[vertex * 3 + 1] as number) > 0.02) continue;
        own = Math.max(own, geometry.position[vertex * 3] as number);
      }
      const level = added.filter((triangle) => facing(triangle)[1] > 0.99);
      const treads = [...new Set(level.map(([a]) => (a?.[1] as number).toFixed(3)))].map(Number);
      expect(treads.length, model.id).toBe(12);
      // The first is a doorstep under the floor, each next one step down, the last a
      // step over the lowest ground a door may stand over.
      const down = [0, ...treads.sort((a, b) => b - a), -HOUSE_DOOR_RISE_METRES];
      for (let step = 1; step < down.length; step += 1) {
        const rise = (down[step - 1] as number) - (down[step] as number);
        expect(rise, model.id).toBeGreaterThan(0.04);
        expect(rise, model.id).toBeLessThan(0.201);
      }
      const outs = level.flat().map(([x]) => x as number);
      expect(Math.min(...outs), model.id).toBeCloseTo(own, 1);
      expect(Math.max(...outs) - Math.min(...outs), model.id).toBeCloseTo(DOOR_FLIGHT_METRES, 4);
      // As wide as those steps, and every face wound the way its normal says.
      const across = level.flat().map(([, , z]) => z as number);
      expect(Math.max(...across) - Math.min(...across), model.id).toBeGreaterThan(1);
      added.forEach((triangle, at) => {
        const [nx, ny, nz] = facing(triangle);
        const vertex = (plain.triangles + at) * 9;
        const says = Array.from(stepped.normal.subarray(vertex, vertex + 3));
        const dot = nx * (says[0] ?? 0) + ny * (says[1] ?? 0) + nz * (says[2] ?? 0);
        expect(dot, model.id).toBeGreaterThan(0.99);
      });
    }
  });

  it('runs round the whole outline of every shipped model, porch and steps included, for a few dozen triangles', () => {
    for (const model of HOUSE_MODELS) {
      const geometry = shipped(houseModelFile(model.id));
      expect(geometry.triangles, model.id).toBe(model.triangles);
      const footed = withHouseFooting(geometry);
      const added = footed.triangles - geometry.triangles;
      // Two triangles an edge; never a twentieth of the model.
      expect(added, model.id).toBeGreaterThanOrEqual(20);
      expect(added % 2, model.id).toBe(0);
      expect(added, model.id).toBeLessThan(model.triangles / 20);
      let outline = 0;
      const extent = [Infinity, -Infinity, Infinity, -Infinity];
      let lowest = 0;
      for (let triangle = geometry.triangles; triangle < footed.triangles; triangle += 2) {
        const [a, b, c] = triangleAt(footed, triangle) as [number[], number[], number[]];
        // Upright: its facing has no rise.
        expect(Math.abs(facing([a, b, c])[1]), model.id).toBeLessThan(1e-6);
        outline += Math.hypot(
          (a[0] as number) - (b[0] as number),
          (a[2] as number) - (b[2] as number),
        );
        for (const [x, y, z] of [a, b, c] as [number, number, number][]) {
          extent[0] = Math.min(extent[0] as number, x);
          extent[1] = Math.max(extent[1] as number, x);
          extent[2] = Math.min(extent[2] as number, z);
          extent[3] = Math.max(extent[3] as number, z);
          lowest = Math.min(lowest, y);
        }
      }
      expect(lowest, model.id).toBeCloseTo(-HOUSE_BASE_METRES, 2);
      // Its whole length and its whole depth, to within a porch's overhang…
      expect((extent[1] as number) - (extent[0] as number), model.id).toBeGreaterThan(
        model.length - 2.5,
      );
      expect((extent[3] as number) - (extent[2] as number), model.id).toBeGreaterThan(
        model.depth - 1.5,
      );
      // …and at least three quarters of the way round its box.
      expect(outline, model.id).toBeGreaterThan(0.75 * 2 * (model.length + model.depth));
    }
  });
});

const ROUTES: readonly (readonly [string, () => RouteProfile])[] = [
  ['hillRoute()', hillRoute],
  ['steepValleyRoute()', () => steepValleyRoute()],
  ['windingRoute(2000)', () => windingRoute(2_000)],
  ['longRollingRoute(6000)', () => longRollingRoute(6_000)],
  ['valleyRoute()', valleyRoute],
];

function frameAt(profile: RouteProfile, along: number): SceneFrame {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(along) } },
  });
}

/** A model's outline on its plot: `settlements.ts` §`groundedFootprintOf`'s, with its cut. */
function outlineOf(item: ScatterItem): {
  x: number;
  back: number;
  front: number;
  depth: number;
  cut: number;
  cutBehind: number;
} {
  const outline = groundedFootprintOf(item);
  if (outline?.cut === undefined) throw new Error('not a house model on a footing');
  return { ...outline, cut: outline.cut, cutBehind: outline.cutBehind ?? outline.cut };
}

describe('where a frame stands a village’s house models — #4775', () => {
  it('gives a plot’s model its own outline, the footing’s reach and the cut, and a house drawn as its kind its foundation', () => {
    const house = VILLAGE_HOUSE_MODELS[0] as number;
    const item: ScatterItem = {
      kind: 'building',
      x: 0,
      y: 0,
      z: 0,
      rotation: 0,
      scale: 1,
      variant: 0,
      house,
    };
    const model = HOUSE_MODELS[house];
    if (model === undefined) throw new Error('no model');
    const front = STRUCTURE_FOOTPRINTS.building.front;
    expect(groundedFootprintOf(item)).toEqual({
      x: model.depth / 2,
      back: front - model.length,
      front,
      depth: HOUSE_BASE_METRES,
      cut: HOUSE_CUT_METRES,
      // A house: its ground floor is raised, and the ground behind may reach it.
      cutBehind: HOUSE_CUT_BEHIND_METRES,
    });
    // A shop's floor is on the ground: a doorstep all round.
    expect(HOUSE_MODELS[MAIN_STREET_MODEL]?.use).toBe('commercial');
    expect(
      groundedFootprintOf({ ...item, kind: 'shop-row', house: MAIN_STREET_MODEL })?.cutBehind,
    ).toBe(HOUSE_CUT_METRES);
    // The same object every time: nothing is made a frame for it.
    expect(groundedFootprintOf(item)).toBe(groundedFootprintOf({ ...item, x: 5 }));
    const kind: ScatterItem = { ...item, x: 1 };
    delete (kind as { house?: number }).house;
    expect(groundedFootprintOf(kind)?.cut).toBeUndefined();
    expect(groundedFootprintOf(kind)?.x).toBe(STRUCTURE_FOOTPRINTS.building.x);
    // A model that is not one of the set stands on the ground under its point, as before.
    expect(groundedFootprintOf({ ...item, house: 999 })).toBeUndefined();
  });

  it('and gives every building along a way out with no model one on its own outline, the church’s and a farm’s too — #4928', () => {
    const item = { kind: 'church', x: 0, y: 0, z: 0, rotation: 0, scale: 1, variant: 0 } as const;
    for (const kind of BUILT_KINDS) {
      expect(footingOnWay({ ...item, kind }), kind).toEqual({
        ...STRUCTURE_FOOTPRINTS[kind],
        depth: HOUSE_BASE_METRES,
        cut: HOUSE_CUT_METRES,
        // The 9 m house has windows low in its back wall, and a barn a door.
        cutBehind:
          kind === 'building' || kind === 'barn' ? HOUSE_CUT_METRES : HOUSE_CUT_BEHIND_METRES,
      });
      // The control: along the road ridden it is stood as it was planned.
      expect(groundedFootprintOf({ ...item, kind }), kind).toEqual({
        ...STRUCTURE_FOOTPRINTS[kind],
        depth: FOUNDATION_METRES,
      });
    }
    // In another building's place it is left out where it was as planned.
    expect(footingOnWay(item, true)).toEqual({
      ...footingOnWay(item),
      fall: 2 * FOUNDATION_METRES,
    });
    // A model has the footing it has anywhere, and a field's hedge none.
    const house = { ...item, kind: 'building', house: 0 } as const;
    expect(footingOnWay(house)).toBe(groundedFootprintOf(house));
    expect(footingOnWay({ ...item, kind: 'hedge' })).toBeUndefined();
  });

  it('holds 2 m of planned footing on a base of 4 m, a doorstep of cut at the door end, 0.9 m behind a house, and a plan to 0.6 m under a door and 0.3 m short of the footing', () => {
    expect(HOUSE_FOOTING_METRES).toBe(2);
    expect(HOUSE_BASE_METRES).toBe(4);
    expect(HOUSE_DOOR_RISE_METRES).toBeCloseTo(2.45, 9);
    expect(HOUSE_CUT_METRES).toBe(0.3);
    expect(HOUSE_CUT_BEHIND_METRES).toBe(0.9);
    expect(HOUSE_DOOR_FOOTING_METRES).toBe(0.6);
    expect(MODEL_PLOT_MARGIN_METRES).toBe(0.3);
  });

  it('cuts a house in behind no further than under its raised floor: every shipped house’s porch deck is over that', () => {
    for (const model of HOUSE_MODELS) {
      if (model.use !== 'residential') continue;
      const { position, triangles } = shipped(houseModelFile(model.id));
      // The level, upward faces between a doorstep and a storey up, by height
      // to the decimetre: the largest is the porch's deck, at the ground floor.
      const levels = new Map<number, number>();
      for (let triangle = 0; triangle < triangles; triangle += 1) {
        const at = (corner: number, axis: number): number =>
          position[(triangle * 3 + corner) * 3 + axis] as number;
        const ux = at(1, 0) - at(0, 0);
        const uz = at(1, 2) - at(0, 2);
        const wx = at(2, 0) - at(0, 0);
        const wz = at(2, 2) - at(0, 2);
        const heights = [at(0, 1), at(1, 1), at(2, 1)];
        const low = Math.min(...heights);
        if (Math.max(...heights) - low > 0.01 || low < 0.1 || low > 2.2) continue;
        // Upward: a triangle's own winding, counter-clockwise seen from above.
        const up = (uz * wx - ux * wz) / 2;
        if (up <= 0) continue;
        const level = Math.round(low * 10) / 10;
        levels.set(level, (levels.get(level) ?? 0) + up);
      }
      const [deck, area] = [...levels].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
      expect(area, model.id).toBeGreaterThan(10);
      expect(deck, model.id).toBeGreaterThanOrEqual(HOUSE_CUT_BEHIND_METRES + 0.1);
    }
  });

  it('stands a model whose corners are all past the edge of the drawn ground on the ground under its point', () => {
    const frame = frameAt(hillRoute(), 100);
    const ground = groundHeightReader(frame.terrain.mesh);
    const item: ScatterItem = {
      kind: 'building',
      x: 12,
      y: 0,
      z: 150,
      rotation: 0,
      scale: 1,
      variant: 0,
    };
    const vast = {
      x: 5_000,
      back: -5_000,
      front: 5_000,
      depth: HOUSE_BASE_METRES,
      cut: HOUSE_CUT_METRES,
    };
    expect(footingCorners(item, vast).every(([x, z]) => Number.isNaN(ground(x, z)))).toBe(true);
    const [stood] = standingOnGround([item], frame.terrain.mesh, () => vast);
    expect(stood?.y).toBe(ground(item.x, item.z));
    expect(Number.isFinite(stood?.y)).toBe(true);
  });

  it('restated: level on the lowest ground while that buries no corner past the cut, then the cut under the highest, and never past its footing’s reach', () => {
    const outline = { x: 3, back: -16, front: 4, depth: 2, cut: 0.3 };
    const piece = { x: 0, z: 0, rotation: 0 };
    // Ground rising `slope` for a metre toward the back (−Z).
    const rising =
      (slope: number) =>
      (_x: number, z: number): number =>
        10 - z * slope;
    expect(footedOver(rising(0), piece, outline)?.floor).toBe(10);
    // 0.2 m of fall under it: on its lowest ground, the back 0.2 m in.
    expect(footedOver(rising(0.01), piece, outline)?.floor).toBeCloseTo(10 - 0.04, 9);
    // 1 m: 0.3 m under its highest, the front on 0.7 m of footing.
    expect(footedOver(rising(0.05), piece, outline)?.floor).toBeCloseTo(10 + 0.8 - 0.3, 9);
    // 2.2 m, on 1.9 m of footing, and falling the other way is the same…
    expect(footedOver(rising(0.11), piece, outline)?.floor).toBeCloseTo(10 + 1.76 - 0.3, 9);
    expect(footedOver(rising(-0.11), piece, outline)?.floor).toBeCloseTo(10 + 0.44 - 0.3, 9);
    // …and past what the cut and the footing hold between them (2.4 m,
    // 4 m), its footing still reaches the lowest ground: the uphill side is
    // cut in deeper, and no corner is over air.
    expect(footedOver(rising(0.12), piece, outline)?.floor).toBeCloseTo(10 - 0.48 + 2, 9);
    expect(footedOver(rising(-0.12), piece, outline)?.floor).toBeCloseTo(10 - 1.92 + 2, 9);
    expect(footedOver(rising(0.2), piece, outline)?.floor).toBeCloseTo(10 - 0.8 + 2, 9);
    // A HOUSE, cut in behind as far as under its raised floor: ground rising
    // 1 m behind it leaves its door 0.1 m up, not 0.7 m; 2.2 m, 1.3 m and
    // not 1.9 m. Ground falling behind it is the door's doorstep, as before.
    const house = { ...outline, cutBehind: 0.9 };
    expect(footedOver(rising(0.05), piece, house)?.floor).toBeCloseTo(10 + 0.8 - 0.9, 9);
    expect(footedOver(rising(0.11), piece, house)?.floor).toBeCloseTo(10 + 1.76 - 0.9, 9);
    expect(footedOver(rising(-0.05), piece, house)?.floor).toBeCloseTo(10 + 0.2 - 0.3, 9);
    expect(footedOver(rising(-0.05), piece, outline)?.floor).toBeCloseTo(10 + 0.2 - 0.3, 9);
    // A corner over no ground is no evidence; a point over none is no place.
    const edged = (x: number, z: number): number => (z < -10 ? Number.NaN : rising(0.05)(x, z));
    expect(footedOver(edged, piece, outline)?.floor).toBeCloseTo(10 - 0.2, 9);
    expect(footedOver(() => Number.NaN, piece, outline)).toBeUndefined();
  });

  it('stands a model on ground far steeper than any plan gives it with its footing on the lowest, and never leaves it out', () => {
    // A made-up 40 % climb from 300 m to 900 m, and a model laid ALONG it,
    // 12 m off the road: 8 m of fall under its 20 m. No plan puts one there
    // (`settlements-variety.test.ts`); a frame may, where the ground it
    // draws is not the ground a plot was planned on.
    const profile = northRoute(1_400, (along) =>
      along <= 300 ? 0 : along <= 900 ? (along - 300) * 0.4 : 240,
    );
    const frame = frameAt(profile, 560);
    const ground = groundHeightReader(frame.terrain.mesh);
    const house = VILLAGE_HOUSE_MODELS[0] as number;
    const steep: ScatterItem = {
      kind: 'building',
      x: 12,
      y: 0,
      z: 620,
      rotation: 0,
      scale: 1,
      variant: 0,
      house,
    };
    const gentle: ScatterItem = { ...steep, z: 150 };
    const [stoodSteep, ...rest] = standingOnGround(
      [steep],
      frame.terrain.mesh,
      groundedFootprintOf,
    );
    expect(rest).toEqual([]);
    if (stoodSteep === undefined) throw new Error('left out');
    const outline = outlineOf(steep);
    const read = footingCorners(steep, outline).map(([x, z]) => ground(x, z));
    expect(read.every((height) => !Number.isNaN(height))).toBe(true);
    const lowest = Math.min(...read);
    // The control: the ground falls further under it than its cut and footing hold.
    expect(Math.max(...read) - lowest).toBeGreaterThan(HOUSE_BASE_METRES + 1);
    // Its footing's foot is on the lowest ground under it: no corner over air…
    expect(stoodSteep.y).toBeCloseTo(lowest + HOUSE_BASE_METRES, 9);
    expect(stoodSteep.y).toBeCloseTo(footedOver(ground, steep, outline)?.floor ?? NaN, 9);
    // …and beside the level road before the climb the same model stands
    // within both: nothing under it past its cut, none of it past its footing.
    const level = frameAt(profile, 100);
    const [stoodGentle] = standingOnGround([gentle], level.terrain.mesh, groundedFootprintOf);
    if (stoodGentle === undefined) throw new Error('left out');
    const under = groundHeightReader(level.terrain.mesh);
    const flat = footingCorners(gentle, outline).map(([x, z]) => under(x, z));
    expect(Math.max(...flat) - Math.min(...flat)).toBeLessThan(
      HOUSE_CUT_METRES + HOUSE_FOOTING_METRES,
    );
    expect(stoodGentle.y).toBeCloseTo(footedOver(under, gentle, outline)?.floor ?? NaN, 9);
    expect(Math.max(...flat.slice(2)) - stoodGentle.y).toBeLessThanOrEqual(HOUSE_CUT_METRES + 1e-9);
    expect(Math.max(...flat.slice(0, 2)) - stoodGentle.y).toBeLessThanOrEqual(
      HOUSE_CUT_BEHIND_METRES + 1e-9,
    );
    expect(stoodGentle.y - Math.min(...flat)).toBeLessThan(HOUSE_FOOTING_METRES);
  });

  it('reaches no further down at the door than the smaller house’s own foundation — #4810', () => {
    // Either may be drawn on the same floor (`settlements.ts` §`footingHolds`).
    expect(HOUSE_DOOR_FOOTING_METRES).toBeLessThanOrEqual(FOUNDATION_METRES);
  });

  it.each(ROUTES)(
    'on %s: every model’s floor is where the rule puts it on the drawn ground, at one height all ride, no corner over air',
    (name, route) => {
      const { planned, stood, onFooting, deepest, cutIn, inReach, leftOut } = sweep(name, route);
      expect(planned).toBeGreaterThan(4);
      expect(stood).toBeGreaterThan(40);
      // The control: this route has sloping plots. Before #4775 a model stood
      // on the ground under its point, with up to 2.5 m of air under a corner.
      expect(onFooting).toBeGreaterThan(5);
      expect(deepest).toBeGreaterThan(0.5);
      expect(cutIn).toBeGreaterThan(0);
      // Every planned model with ground under it is drawn: none is left out for
      // its ground, but one plot that another leg's ground lies over from
      // further back, which is empty the whole pass (#4810, `house-steps.test.ts`).
      expect(inReach).toBeGreaterThan(40);
      expect(leftOut).toBe(name === 'windingRoute(2000)' ? 1 : 0);
    },
  );

  it('meets the front path of every plot that has one, within a doorstep down and the door’s footing up — #4810', () => {
    // A village draws no drive: a path from the pavement is all that leads to
    // a door (`streets.ts` §`doorPathOf`), laid on the ground and not the floor.
    const all = ROUTES.flatMap(([name, route]) => sweep(name, route).pathSteps);
    expect(all.length).toBeGreaterThan(200);
    // Down: the door's end is no more than its cut in the ground, and the path lies on that.
    expect(Math.min(...all)).toBeGreaterThanOrEqual(
      -(HOUSE_CUT_METRES + DOOR_PATH_LIFT_METRES + SETTLED_WITHIN_METRES),
    );
    // Up: 0.49 m at most, and not one sighting in ten over a doorstep.
    expect(Math.max(...all)).toBeLessThan(HOUSE_DOOR_FOOTING_METRES);
    expect(all.filter((step) => step > HOUSE_CUT_METRES).length / all.length).toBeLessThan(0.1);
  });

  it('on valleyRoute(), whose plots rise behind them: a house is cut in behind past a doorstep, and its door stays near the ground', () => {
    const { stood, cutBehind, doorHighest, risingBehind } = sweep('valleyRoute()', valleyRoute);
    // The control: most of what stands here has the ground over its floor
    // behind it, by more than a door end may have.
    expect(risingBehind).toBeGreaterThan(stood / 2);
    expect(cutBehind).toBeGreaterThan(stood / 4);
    // Planned to no more than 0.6 m under its door end, on the planned
    // ground; over the ground a frame draws it was 0.59 m at most (2026-12-24).
    expect(doorHighest).toBeLessThan(HOUSE_DOOR_FOOTING_METRES + MODEL_PLOT_MARGIN_METRES);
  });
});

/**
 * How far from where the rule puts it on ONE frame's ground a floor may be —
 * #4810: **0.1**, metres. It has one height a pass, off the road's ground
 * (`settled-ground.ts`), and each frame's triangles lie a little over or under
 * that: 0.07 m was the most over these five routes (2026-12-26).
 */
const SETTLED_WITHIN_METRES = 0.1;

/** What {@link sweep} counted on a route, over a frame every 50 m. */
interface Sweep {
  /** The models the route's plan stands. */
  readonly planned: number;
  /** Models drawn, a frame at a time: all of them, those with more than 0.3 m of footing under a corner, and the most. */
  readonly stood: number;
  readonly onFooting: number;
  readonly deepest: number;
  /** Those with a corner in the ground, and with a BACK corner in it past a door end's cut. */
  readonly cutIn: number;
  readonly cutBehind: number;
  /** Those whose ground is higher behind than in front by more than a door end's cut. */
  readonly risingBehind: number;
  /** The most footing under a door end. */
  readonly doorHighest: number;
  /** Sightings of planned models with drawn ground and scenery round them, and how many plots of those were not drawn. */
  readonly inReach: number;
  readonly leftOut: number;
  /** How far each house's floor is over the end of the front path at its door, below it negative. */
  readonly pathSteps: readonly number[];
}

const SWEEPS = new Map<string, Sweep>();

/**
 * Rides `route` a frame every 50 m and holds every model each frame draws to
 * the rule, over the ground that frame draws: its floor where
 * `house-footing-testing.ts` §`footedOver` puts it, no corner's ground
 * further under it than its footing reaches, its front no further in the
 * ground than its cut and its back than its cut behind.
 */
function sweep(name: string, route: () => RouteProfile): Sweep {
  const known = SWEEPS.get(name);
  if (known !== undefined) return known;
  const profile = route();
  const planned = structuresAt(
    profile,
    corridorOrigin(profile),
    scatterSeed(profile),
    0,
    profile.totalDistance,
    { maxItems: 100_000, riderMetres: 0 },
  ).filter((item) => item.house !== undefined);
  const key = (item: { readonly x: number; readonly z: number }): string =>
    `${item.x.toFixed(3)}:${item.z.toFixed(3)}`;
  const counts = {
    stood: 0,
    onFooting: 0,
    deepest: 0,
    cutIn: 0,
    cutBehind: 0,
    risingBehind: 0,
    doorHighest: 0,
    inReach: 0,
  };
  const floors = new Map<string, number>();
  const pathSteps: number[] = [];
  const leftOut = new Set<string>();
  for (let along = 0; along <= profile.totalDistance; along += 50) {
    const frame = frameAt(profile, along);
    const ground = groundHeightReader(frame.terrain.mesh);
    const drawn = new Map(
      frame.scatter.filter((item) => item.house !== undefined).map((item) => [key(item), item]),
    );
    for (const item of drawn.values()) {
      const where = `${item.kind} at ${String(along)}`;
      const outline = outlineOf(item);
      // Where the rule puts it, to a triangle's width…
      const off = Math.abs(item.y - (footedOver(ground, item, outline)?.floor ?? NaN));
      expect(off, where).toBeLessThanOrEqual(SETTLED_WITHIN_METRES);
      // …and at the height the frame before had it at (#4810)…
      const had = floors.get(key(item)) ?? item.y;
      floors.set(key(item), item.y);
      expect(item.y, where).toBe(had);
      // …which is: no corner's ground further under its floor than its
      // footing reaches, and, on these routes, where no frame draws a plot
      // steeper than it was planned, none further over it than its end's cut.
      const heights = footingCorners(item, outline).map(([x, z]) => ground(x, z));
      const over = (corners: readonly number[]): number =>
        Math.max(0, ...corners.filter((height) => !Number.isNaN(height)).map((h) => h - item.y));
      const under = (corners: readonly number[]): number =>
        Math.max(0, ...corners.filter((height) => !Number.isNaN(height)).map((h) => item.y - h));
      expect(under(heights), where).toBeLessThanOrEqual(HOUSE_FOOTING_METRES);
      expect(over(heights.slice(2)), where).toBeLessThanOrEqual(
        outline.cut + SETTLED_WITHIN_METRES,
      );
      expect(over(heights.slice(0, 2)), where).toBeLessThanOrEqual(
        outline.cutBehind + SETTLED_WITHIN_METRES,
      );
      // #4810: and the smaller house, which a frame may draw there instead,
      // stands at the same floor with no corner of its own over air.
      const kind = smallerOf(item);
      const smaller = groundedFootprintOf(kind);
      if (smaller === undefined) throw new Error('no outline');
      const itsOwn = footingCorners(kind, { ...smaller, cut: 0 }).map(([x, z]) => ground(x, z));
      expect(under(itsOwn), where).toBeLessThanOrEqual(smaller.depth + 0.01);
      counts.stood += 1;
      for (const { walk } of frame.streets.flatMap((street) => street.doorPaths)) {
        const [x, y, z] = walk.slice(-3) as unknown as [number, number, number];
        // The path's end is at the door of the plot's kind, 3 to 5 m before its point.
        if (Math.hypot(x - item.x, z - item.z) < 6) pathSteps.push(item.y - y);
      }
      if (under(heights) > 0.3) counts.onFooting += 1;
      if (over(heights) > 0.05) counts.cutIn += 1;
      if (over(heights.slice(0, 2)) > outline.cut + 0.05) counts.cutBehind += 1;
      if (over(heights.slice(0, 2)) - over(heights.slice(2)) > outline.cut)
        counts.risingBehind += 1;
      counts.deepest = Math.max(counts.deepest, under(heights));
      counts.doorHighest = Math.max(counts.doorHighest, under(heights.slice(2)));
    }
    // And every planned model the frame has ground under and scenery round is drawn.
    for (const item of planned) {
      if (Number.isNaN(ground(item.x, item.z))) continue;
      if (!frame.scatter.some((each) => Math.hypot(each.x - item.x, each.z - item.z) < 30)) {
        continue;
      }
      counts.inReach += 1;
      if (!drawn.has(key(item))) leftOut.add(key(item));
    }
  }
  const result = { planned: planned.length, ...counts, leftOut: leftOut.size, pathSteps };
  SWEEPS.set(name, result);
  return result;
}

describe('what the belt draws under a model — #4775', () => {
  const POSE: CameraPose = {
    x: 0,
    y: 0,
    z: 0,
    headingX: 0,
    headingZ: 1,
    eyeRoadY: 0,
    targetRoadY: 0,
    targetAheadMetres: CAMERA_TARGET_AHEAD_METRES,
  };
  const made: VillageHouseBelt[] = [];
  afterEach(() => {
    for (const belt of made.splice(0)) belt.dispose();
  });

  it('writes the shipped model and then its base and its steps, 4 m under the plot’s floor, in the one mesh', () => {
    const index = VILLAGE_HOUSE_MODELS[0] as number;
    const model = HOUSE_MODELS[index];
    if (model === undefined) throw new Error('no model');
    const geometry = shipped(houseModelFile(model.id));
    const houses: RealisticHouses = {
      models: HOUSE_MODELS.map((_each, at) =>
        at === index
          ? geometry
          : {
              position: new Float32Array(9),
              normal: new Float32Array(9),
              uv: new Float32Array(6),
              triangles: 1,
            },
      ),
      atlas: { image: { width: 4, height: 4 }, dispose: () => undefined } as never,
      triangles: HOUSE_MODELS.map((each) => each.triangles),
    };
    const belt = new VillageHouseBelt(houses);
    made.push(belt);
    const plot: ScatterItem = {
      kind: 'building',
      x: 15,
      y: 7,
      z: 30,
      rotation: Math.atan2(-1, 0),
      scale: 1,
      variant: 0,
      house: index,
    };
    expect(belt.update([plot], POSE, REALISTIC_STRUCTURE_ITEMS)).toEqual([]);
    const footed = withHouseFooting(geometry, undefined, true);
    expect(belt.mesh.geometry.drawRange.count).toBe(footed.triangles * 3);
    expect(belt.stats.triangles).toBe(footed.triangles);
    const position = belt.mesh.geometry.getAttribute('position').array;
    const heights = (from: number, to: number): number[] =>
      Array.from({ length: to - from }, (_, at) => position[(from + at) * 3 + 1] as number);
    // The model stands on the plot's floor…
    expect(Math.min(...heights(0, geometry.triangles * 3))).toBeCloseTo(plot.y, 4);
    // …and its footing hangs from that floor to 4 m under it.
    const under = heights(geometry.triangles * 3, footed.triangles * 3);
    expect(Math.max(...under)).toBeCloseTo(plot.y, 2);
    expect(Math.min(...under)).toBeCloseTo(plot.y - HOUSE_BASE_METRES, 2);
    // Under the model's own length back from its front, 4.5 m nearer the road than
    // the plot, and its steps out before that.
    const xs = Array.from(
      { length: (footed.triangles - geometry.triangles) * 3 },
      (_, at) => position[(geometry.triangles * 3 + at) * 3] as number,
    );
    const front = STRUCTURE_FOOTPRINTS.building.front;
    expect(Math.min(...xs)).toBeCloseTo(plot.x - front - DOOR_FLIGHT_METRES, 1);
    expect(Math.max(...xs)).toBeLessThan(plot.x - front + model.length + 0.5);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(model.length - 2.5);
  });
});
