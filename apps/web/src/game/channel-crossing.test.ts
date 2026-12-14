// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A mapped drain beside the road, its water drawn, and where it meets a
 * river's crossing — #4348.
 *
 * Found while building #3595's fixtures (PR #4347): a drain the waterways
 * place as a channel, which a placement keeps off by {@link onOpenWater}, was
 * reported as not drawn; and nearing a bridge a drain's water stood 0.45 m and
 * then 0.93 m above the drawn ground, because a channel's water follows the
 * road while a crossing's banks fall from the road to its bed.
 *
 * Every fixture is arithmetic beside a straight level test road, as #3595's
 * are: a residential town from 500 to 1 500 m, ±150 m, a river's line
 * crossing under the road at 1 002 m, and drains mapped as their lines 9.5 m
 * out. No OpenStreetMap data, no tile, and nothing here is a real place. Each
 * case is read back through what a ride draws — `sceneFrame` handed the
 * ride's mask, corridor and town, as `GameView` hands them — with the drawn
 * heights read off the triangles by an oracle written here, not asked of
 * `landform.ts` or `waterways.ts`.
 */

import { describe, expect, it } from 'vitest';

import { metres } from '@onyourleft/domain';
import type { WaterLineFeature } from '@onyourleft/map-features';

import { footprintPlans, mappedTown } from './footprint-buildings';
import { besideRoad, landBeside, ringBeside } from './footprint-fixtures-testing';
import { landClassMask } from './land-class';
import { northRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin } from './terrain';
import {
  CHANNEL_BANK_METRES,
  CHANNEL_DRAPE_METRES,
  STREAM_SURFACE_HALF_WIDTH_METRES,
  onOpenWater,
  waterways,
  type Lake,
} from './waterways';
import type { WorldCorridor } from './world-data/corridor';

/** A level road 3 km north, 10 m up: no valley, so no invented water at all. */
const LEVEL = northRoute(3_000, () => 10);
const ORIGIN = corridorOrigin(LEVEL);
const SEED = scatterSeed(LEVEL);

/** Where the river crosses under the road. */
const BRIDGE = 1_002;

/** How far out each drain's line is mapped, in metres. */
const DRAIN = 9.5;

/** How far the drawn water may stand over the drawn ground beside it, past the drape. */
const TOLERANCE = 0.02;

const TOWN = landBeside(LEVEL, ORIGIN, 'landuse', 'residential', 500, 1_500, -150, 150);

function waterLine(
  kind: WaterLineFeature['kind'],
  pairs: readonly (readonly [number, number])[],
): WaterLineFeature {
  return { kind, line: ringBeside(LEVEL, ORIGIN, pairs) };
}

const RIVER_LINE = waterLine('river', [
  [BRIDGE, -300],
  [BRIDGE, 300],
]);

/** A drain `lateral` out from `from` to `to`. */
function drain(lateral: number, from: number, to: number): WaterLineFeature {
  return waterLine('drain', [
    [from, lateral],
    [to, lateral],
  ]);
}

function corridorOf(waterLines: readonly WaterLineFeature[]): WorldCorridor {
  return {
    routeId: 'channel-crossing',
    origin: ORIGIN,
    covered: () => true,
    coveredBoxes: [{ minX: -3_000, maxX: 3_000, minZ: -1_000, maxZ: 9_000 }],
    landUse: [TOWN],
    buildings: [],
    paths: [],
    streets: [],
    waterLines,
  };
}

/** The ride's frame with the rider at `odometer`, as `GameView` asks for it. */
function frameAt(odometer: number, corridor: WorldCorridor): ReturnType<typeof sceneFrame> {
  const land = landClassMask(corridor);
  const start = atStartLine(LEVEL);
  return sceneFrame({
    profile: LEVEL,
    origin: ORIGIN,
    state: { ...start, ride: { ...start.ride, distance: metres(odometer) } },
    worldCorridor: corridor,
    landClass: land,
    mappedTown: mappedTown(corridor, footprintPlans(corridor, land, LEVEL, ORIGIN).plans),
  });
}

/**
 * The height of the highest triangle of `vertices` and `indices` over
 * `(x, z)`, or `NaN` where none is: what is drawn on top there.
 */
function drawnTop(
  vertices: ArrayLike<number>,
  indices: ArrayLike<number>,
  x: number,
  z: number,
): number {
  let top = Number.NaN;
  for (let at = 0; at + 2 < indices.length; at += 3) {
    const a = (indices[at] as number) * 3;
    const b = (indices[at + 1] as number) * 3;
    const c = (indices[at + 2] as number) * 3;
    const [ax, az, bx, bz, cx, cz] = [
      vertices[a] as number,
      vertices[a + 2] as number,
      vertices[b] as number,
      vertices[b + 2] as number,
      vertices[c] as number,
      vertices[c + 2] as number,
    ];
    const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(det) < 1e-9) continue;
    const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
    const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
    const w = 1 - u - v;
    if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
    const y =
      u * (vertices[a + 1] as number) +
      v * (vertices[b + 1] as number) +
      w * (vertices[c + 1] as number);
    top = Number.isNaN(top) ? y : Math.max(top, y);
  }
  return top;
}

/** The drawn water's and the drawn ground's heights `lateral` out at `along`, read at once. */
function drawnAt(
  frame: ReturnType<typeof sceneFrame>,
  along: number,
  lateral: number,
): { readonly water: number; readonly ground: number } {
  const [x, z] = besideRoad(LEVEL, ORIGIN, along, lateral);
  const { vertices, indices } = frame.water.surface;
  const ground = frame.terrain.mesh;
  return {
    water: drawnTop(vertices, indices, x, z),
    ground: drawnTop(ground.vertices, ground.indices, x, z),
  };
}

/** Whether the frame draws water showing over its ground `lateral` out at `along`. */
function wetAt(frame: ReturnType<typeof sceneFrame>, along: number, lateral: number): boolean {
  const { water, ground } = drawnAt(frame, along, lateral);
  return !Number.isNaN(water) && !(water <= ground);
}

/** Every whole metre of road the frame's corridor draws. */
function alongsOf(frame: ReturnType<typeof sceneFrame>): number[] {
  const centre = frame.corridor.centre;
  const first = Math.ceil(centre[0]?.along ?? 0);
  const last = Math.floor(centre[centre.length - 1]?.along ?? 0);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => first + index);
}

function drainsOf(corridor: WorldCorridor): readonly Lake[] {
  return waterways(LEVEL, SEED, landClassMask(corridor)).lakes.filter(
    (lake) => lake.channel === 'drain',
  );
}

describe('a mapped drain that waterways places as a channel has water drawn in it — #4348', () => {
  for (const side of [1, -1] as const) {
    const lateral = DRAIN * side;
    const corridor = corridorOf([RIVER_LINE, drain(lateral, 600, 900)]);
    const ways = waterways(LEVEL, SEED, landClassMask(corridor));
    const frame = frameAt(750, corridor);
    const placed = drainsOf(corridor);
    const wet = [700, 750, 800].flatMap((along) =>
      [lateral * 0.97, lateral, lateral * 1.03].map((across) => wetAt(frame, along, across)),
    );
    const open = [700, 750, 800].map((along) => onOpenWater(ways, LEVEL, along, lateral));
    // The control, read before the next frame reuses the surface's buffers.
    const dry = frameAt(750, corridorOf([RIVER_LINE]));
    const dryWet = [700, 750, 800].map((along) => wetAt(dry, along, lateral));

    it(`places it ${side === 1 ? 'right' : 'left'} of the road, 9 to 10 m out, as #3595's fixture does`, () => {
      expect(placed).toHaveLength(1);
      expect(placed[0]).toMatchObject({ side, near: 9, far: 10 });
      expect(placed[0]?.from).toBeLessThan(700);
      expect(placed[0]?.to).toBeGreaterThan(800);
    });

    it('draws its water over the drawn ground, between its shores, with the rider at 750 m', () => {
      expect(wet).toEqual(wet.map(() => true));
      // And `onOpenWater`, which a placement keeps off, says water there too.
      expect(open).toEqual([true, true, true]);
    });

    it('control: the same town with no drain draws no water there', () => {
      expect(dryWet).toEqual([false, false, false]);
    });
  }

  it('draws both of two drains, one each side of the road, with the rider at 802 m', () => {
    const corridor = corridorOf([RIVER_LINE, drain(DRAIN, 600, 1_400), drain(-DRAIN, 600, 1_400)]);
    const frame = frameAt(802, corridor);
    for (const lateral of [DRAIN, -DRAIN]) {
      const wet = [760, 800, 850, 900, 950].map((along) => wetAt(frame, along, lateral));
      expect(wet).toEqual([true, true, true, true, true]);
    }
  });

  it('draws no drain’s water anywhere `onOpenWater` says there is none', () => {
    // The direction a placement depends on: what is drawn, it keeps off.
    const corridor = corridorOf([RIVER_LINE, drain(DRAIN, 600, 1_400), drain(-DRAIN, 600, 1_400)]);
    const ways = waterways(LEVEL, SEED, landClassMask(corridor));
    let drawn = 0;
    for (const odometer of [750, 802, 1_000]) {
      const frame = frameAt(odometer, corridor);
      for (const along of alongsOf(frame)) {
        for (const lateral of [9.2, 9.5, 9.8, -9.2, -9.5, -9.8]) {
          if (!wetAt(frame, along, lateral)) continue;
          drawn += 1;
          expect({ along, lateral, open: onOpenWater(ways, LEVEL, along, lateral) }).toEqual({
            along,
            lateral,
            open: true,
          });
        }
      }
    }
    expect(drawn).toBeGreaterThan(1_000);
  });
});

describe('a channel’s water never stands above the ground at a crossing’s banks — #4348', () => {
  const corridor = corridorOf([RIVER_LINE, drain(DRAIN, 600, 1_400), drain(-DRAIN, 600, 1_400)]);
  const ways = waterways(LEVEL, SEED, landClassMask(corridor));
  const crossing = ways.crossings[0];
  const stream = (crossing?.waterElevation ?? Number.NaN) - ORIGIN.elevation;

  it('bridges the river, with a drain either side of the road', () => {
    expect(ways.crossings.map((each) => each.distance)).toEqual([expect.closeTo(BRIDGE, 3)]);
    expect([...new Set(drainsOf(corridor).map((lake) => lake.side))].sort()).toEqual([-1, 1]);
  });

  it('ends each drain at the top of the crossing’s bank, and begins it again past the far one', () => {
    for (const side of [1, -1]) {
      const drains = drainsOf(corridor).filter((lake) => lake.side === side);
      const before = drains.find((lake) => lake.to < BRIDGE);
      const after = drains.find((lake) => lake.from > BRIDGE);
      // Within one sample of the bank's top, 10 m: the channel is not cut short.
      expect(before?.to).toBeLessThanOrEqual(BRIDGE - CHANNEL_BANK_METRES);
      expect(before?.to).toBeGreaterThan(BRIDGE - CHANNEL_BANK_METRES - 11);
      expect(after?.from).toBeGreaterThanOrEqual(BRIDGE + CHANNEL_BANK_METRES);
      expect(after?.from).toBeLessThan(BRIDGE + CHANNEL_BANK_METRES + 11);
    }
    // The control: with no river each side is one drain, the whole way.
    const unbroken = drainsOf(corridorOf([drain(DRAIN, 600, 1_400), drain(-DRAIN, 600, 1_400)]));
    expect(unbroken).toHaveLength(2);
    for (const lake of unbroken) {
      expect(lake.from).toBeLessThan(620);
      expect(lake.to).toBeGreaterThan(1_380);
    }
  });

  for (const odometer of [802, 900, 1_000]) {
    it(`stands no water above the drawn ground beside the road, the rider at ${String(odometer)} m`, () => {
      const frame = frameAt(odometer, corridor);
      const raised: string[] = [];
      let checked = 0;
      let nearBridge = 0;
      for (const along of alongsOf(frame)) {
        // Out past each drain's far shore, where #4348 saw the surface run on.
        for (let across = 8; across <= 12; across += 0.25) {
          for (const lateral of [across, -across]) {
            const { water, ground } = drawnAt(frame, along, lateral);
            if (Number.isNaN(water)) continue;
            checked += 1;
            if (Math.abs(along - BRIDGE) < 60) nearBridge += 1;
            // Over the stream's own surface, nothing stands above it: no
            // drain's sheet floating over the river under the bridge.
            const allowed =
              Math.abs(along - BRIDGE) <= STREAM_SURFACE_HALF_WIDTH_METRES + 0.5
                ? stream + TOLERANCE
                : ground + CHANNEL_DRAPE_METRES + TOLERANCE;
            if (water > allowed) {
              raised.push(
                `${String(along)} m, ${lateral.toFixed(2)} out: ${(water - allowed).toFixed(2)} m`,
              );
            }
          }
        }
      }
      expect(raised).toEqual([]);
      // Non-vacuity: the drains and the stream are drawn, near the bridge too.
      expect(checked).toBeGreaterThan(500);
      expect(nearBridge).toBeGreaterThan(50);
    });
  }
});
