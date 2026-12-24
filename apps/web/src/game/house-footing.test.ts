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

import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { metres, type RouteProfile } from '@onyourleft/domain';

import { CAMERA_TARGET_AHEAD_METRES } from './camera';
import {
  HOUSE_CUT_METRES,
  HOUSE_FOOTING_METRES,
  withHouseFooting,
  type FootedGeometry,
} from './house-footing';
import { footedOver, footingCorners } from './house-footing-testing';
import { HOUSE_MODELS, VILLAGE_HOUSE_MODELS } from './house-models';
import { groundHeightReader } from './landform';
import { readGlb } from './model-bytes-testing';
import type { CameraPose, SceneFrame } from './port';
import { houseModelFile } from './realistic-assets';
import { accessorValues } from './realistic-bytes-testing';
import { REALISTIC_STRUCTURE_ITEMS } from './realistic-budget';
import {
  hillRoute,
  longRollingRoute,
  steepValleyRoute,
  valleyRoute,
  windingRoute,
} from './route-fixtures-testing';
import { scatterSeed, type ScatterItem } from './scatter';
import { sceneFrame } from './scene';
import { groundedFootprintOf, STRUCTURE_FOOTPRINTS, structuresAt } from './settlements';
import { atStartLine } from './simulation';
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
   * ground; a floor under it, facing down; and a wall 1 m up that touches
   * no ground. Each vertex its own texture coordinate.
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
      [0, 0, -2],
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

  it('carries a wall’s foot straight down, facing the way the wall faces, in the texture at its foot', () => {
    const footed = withHouseFooting(wall, 2);
    // One edge on the ground under a wall: two triangles. The floor's three
    // corners are all on the ground and the raised wall's none: neither is a foot.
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
    // Each vertex wears the texture of the foot it hangs under: of the
    // wall's vertex at (0,0) or at (4,0), and no other.
    const atFoot = [0, 1].map((vertex) => [wall.uv[vertex * 2], wall.uv[vertex * 2 + 1]]);
    for (let vertex = 12; vertex < 18; vertex += 1) {
      const x = footed.position[vertex * 3] as number;
      expect([footed.uv[vertex * 2], footed.uv[vertex * 2 + 1]]).toEqual(atFoot[x === 0 ? 0 : 1]);
    }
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
    // By default, as far as a model's footing reaches.
    expect(
      Math.min(...Array.from(withHouseFooting(wall).position).filter((_, at) => at % 3 === 1)),
    ).toBe(-HOUSE_FOOTING_METRES);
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
      expect(lowest, model.id).toBeCloseTo(-HOUSE_FOOTING_METRES, 2);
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
} {
  const outline = groundedFootprintOf(item);
  if (outline?.cut === undefined) throw new Error('not a house model on a footing');
  return { ...outline, cut: outline.cut };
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
      depth: HOUSE_FOOTING_METRES,
      cut: HOUSE_CUT_METRES,
    });
    // The same object every time: nothing is made a frame for it.
    expect(groundedFootprintOf(item)).toBe(groundedFootprintOf({ ...item, x: 5 }));
    const kind: ScatterItem = { ...item, x: 1 };
    delete (kind as { house?: number }).house;
    expect(groundedFootprintOf(kind)?.cut).toBeUndefined();
    expect(groundedFootprintOf(kind)?.x).toBe(STRUCTURE_FOOTPRINTS.building.x);
    // A model that is not one of the set stands on the ground under its point, as before.
    expect(groundedFootprintOf({ ...item, house: 999 })).toBeUndefined();
  });

  it('restated: level on the lowest ground while that buries no corner past the cut, then the cut under the highest, and left out past the footing', () => {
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
    // …and 2.4 m is past what the cut and the footing hold between them.
    expect(footedOver(rising(0.12), piece, outline)?.floor).toBeUndefined();
    expect(footedOver(rising(-0.12), piece, outline)?.floor).toBeUndefined();
    // A corner over no ground is no evidence; a point over none is no place.
    const edged = (x: number, z: number): number => (z < -10 ? Number.NaN : rising(0.05)(x, z));
    expect(footedOver(edged, piece, outline)?.floor).toBeCloseTo(10 - 0.2, 9);
    expect(footedOver(() => Number.NaN, piece, outline)).toBeUndefined();
  });

  it.each(ROUTES)(
    'on %s: every model’s floor is where the rule puts it on the ground that frame draws, no corner over air',
    (_name, route) => {
      const profile = route();
      const origin = corridorOrigin(profile);
      const planned = structuresAt(
        profile,
        origin,
        scatterSeed(profile),
        0,
        profile.totalDistance,
        {
          maxItems: 100_000,
          riderMetres: 0,
        },
      ).filter((item) => item.house !== undefined);
      expect(planned.length).toBeGreaterThan(5);
      const key = (item: { readonly x: number; readonly z: number }): string =>
        `${item.x.toFixed(3)}:${item.z.toFixed(3)}`;
      let stood = 0;
      let onFooting = 0;
      let cutIn = 0;
      let leftOut = 0;
      let deepest = 0;
      for (let along = 0; along <= profile.totalDistance; along += 50) {
        const frame = frameAt(profile, along);
        const ground = groundHeightReader(frame.terrain.mesh);
        const drawn = new Map(
          frame.scatter.filter((item) => item.house !== undefined).map((item) => [key(item), item]),
        );
        for (const item of drawn.values()) {
          const outline = outlineOf(item);
          const expected = footedOver(ground, item, outline);
          // Where the rule puts it…
          expect(expected?.floor, `${item.kind} at ${String(along)}`).toBeDefined();
          expect(item.y, `${item.kind} at ${String(along)}`).toBeCloseTo(expected?.floor ?? NaN, 9);
          // …which is: no corner's ground further under its floor than its
          // footing reaches, and none further over it than the cut.
          let under = 0;
          let over = 0;
          for (const [x, z] of footingCorners(item, outline)) {
            const height = ground(x, z);
            if (Number.isNaN(height)) continue;
            under = Math.max(under, item.y - height);
            over = Math.max(over, height - item.y);
          }
          expect(under, `${item.kind} at ${String(along)}`).toBeLessThanOrEqual(
            HOUSE_FOOTING_METRES,
          );
          expect(over, `${item.kind} at ${String(along)}`).toBeLessThanOrEqual(
            HOUSE_CUT_METRES + 1e-9,
          );
          stood += 1;
          if (under > 0.3) onFooting += 1;
          if (over > 0.05) cutIn += 1;
          deepest = Math.max(deepest, under);
        }
        // And a planned model the frame has ground under and the rule leaves
        // out is not drawn: on a footing that did not reach, or at all.
        for (const item of planned) {
          const outline = outlineOf(item);
          const expected = footedOver(ground, item, outline);
          if (expected === undefined || expected.floor !== undefined) continue;
          expect(drawn.has(key(item)), `${item.kind} at ${String(along)}`).toBe(false);
          leftOut += 1;
        }
      }
      expect(stood).toBeGreaterThan(50);
      // The control: this route has sloping plots. Before #4775 a model stood
      // on the ground under its point, with up to 2.5 m of air under a corner.
      expect(onFooting).toBeGreaterThan(5);
      expect(deepest).toBeGreaterThan(0.8);
      // Nearly every planned model is drawn: one left out is a plot whose
      // drawn ground is steeper than the ground it was planned on.
      expect(leftOut).toBeLessThan(stood / 10);
      expect(cutIn).toBeGreaterThan(0);
      if (process.env['OYL_4775_CENSUS'] !== undefined) {
        appendFileSync(process.env['OYL_4775_CENSUS'], `${_name}: planned models ${String(planned.length)}; frames x models stood ${String(stood)}, on more than 0.3 m of footing ${String(onFooting)}, cut in more than 0.05 m ${String(cutIn)}, left out by the frame ${String(leftOut)}, deepest footing ${deepest.toFixed(2)} m\n`);
      }
    },
  );
});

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

  it('writes the shipped model and then its footing, 2 m under the plot’s floor, in the one mesh', () => {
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
    const footed = withHouseFooting(geometry);
    expect(belt.mesh.geometry.drawRange.count).toBe(footed.triangles * 3);
    expect(belt.stats.triangles).toBe(footed.triangles);
    const position = belt.mesh.geometry.getAttribute('position').array;
    const heights = (from: number, to: number): number[] =>
      Array.from({ length: to - from }, (_, at) => position[(from + at) * 3 + 1] as number);
    // The model stands on the plot's floor…
    expect(Math.min(...heights(0, geometry.triangles * 3))).toBeCloseTo(plot.y, 4);
    // …and its footing hangs from that floor to 2 m under it.
    const under = heights(geometry.triangles * 3, footed.triangles * 3);
    expect(Math.max(...under)).toBeCloseTo(plot.y, 2);
    expect(Math.min(...under)).toBeCloseTo(plot.y - HOUSE_FOOTING_METRES, 2);
    // Under the model's own length back from its front, 4.5 m nearer the road than the plot.
    const xs = Array.from(
      { length: (footed.triangles - geometry.triangles) * 3 },
      (_, at) => position[(geometry.triangles * 3 + at) * 3] as number,
    );
    const front = STRUCTURE_FOOTPRINTS.building.front;
    expect(Math.min(...xs)).toBeGreaterThan(plot.x - front - 0.5);
    expect(Math.max(...xs)).toBeLessThan(plot.x - front + model.length + 0.5);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(model.length - 2.5);
  });
});
