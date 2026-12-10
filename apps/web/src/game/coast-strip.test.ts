// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The strip between a coast road and its sea or beach — #2754: where the map
 * has the shore or the beach at the road, the realistic world drew grass for
 * metres to tens of metres before it.
 *
 * Every fixture is arithmetic beside a straight test road: no OpenStreetMap
 * data, no tile, and nothing here is a real place. The public places each
 * cause was measured at are in the PR, never the owner's route. Each case is
 * read back through what a ride draws — `sceneFrame` handed the ride's mask
 * and corridor, as `GameView` hands them: its water surface, its ground mesh
 * and what the ground is made of, its scenery, and `footprintPlans` as
 * `GameView` calls it.
 */

import { describe, expect, it } from 'vitest';

import { elevationAt, metres, type RouteProfile } from '@onyourleft/domain';
import type { LandUseFeature } from '@onyourleft/map-features';

import {
  besideRoad,
  buildingBeside,
  landBeside,
  rectangleBeside,
  ringBeside,
} from './footprint-fixtures-testing';
import { footprintPlans } from './footprint-buildings';
import { CAMERA_ABOVE_METRES } from './camera';
import { BARE_SURFACES, landClassMask, type LandClassMask } from './land-class';
import { TERRAIN_COLUMN_OFFSETS, terrainHeightAt } from './landform';
import { northRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { anchorScenery } from './scenery-anchor';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin } from './terrain';
import {
  LAKE_BELOW_ROAD_METRES,
  LAKE_DEPTH_METRES,
  LAKE_MIN_LENGTH_METRES,
  MAPPED_LAKE_FAR_METRES,
  MAPPED_LAKE_MIN_PIECE_METRES,
  MAPPED_LAKE_NEAR_METRES,
  MAPPED_STRIP_METRES,
  MAPPED_STRIP_RELEASE_METRES,
  waterShaping,
  waterways,
} from './waterways';
import type { WorldCorridor } from './world-data/corridor';

/** A level road 3 km north, 10 m up: no valley, so no invented water at all. */
const LEVEL = northRoute(3_000, () => 10);
const ORIGIN = corridorOrigin(LEVEL);

/** A corridor over {@link LEVEL}'s ground, one covered box, holding what it is given. */
function corridorOf(
  landUse: readonly LandUseFeature[],
  extra: Partial<WorldCorridor> = {},
): WorldCorridor {
  return {
    routeId: 'coast-strip',
    origin: ORIGIN,
    covered: () => true,
    coveredBoxes: [{ minX: -3_000, maxX: 3_000, minZ: -1_000, maxZ: 9_000 }],
    landUse,
    buildings: [],
    paths: [],
    streets: [],
    ...extra,
  };
}

function frameAt(profile: RouteProfile, odometer: number, land: LandClassMask) {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(odometer) } },
    landClass: land,
  });
}

/**
 * The height of the highest triangle of `vertices` and `indices` over
 * `(x, z)`, or `NaN` where none is: what is drawn on top there. Written out
 * here rather than asked of `landform.ts`, so the oracle is not the code.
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

/**
 * Where a rider at `along` first sees water on the road's right, in metres
 * from the centreline: the first point, in quarter metres from the road's
 * edge, where the drawn water stands over the drawn ground. `Infinity` if
 * none does within 150 m.
 */
function waterSeenFrom(land: LandClassMask, along: number): number {
  const frame = frameAt(LEVEL, along, land);
  const water = frame.water.surface;
  const ground = frame.terrain.mesh;
  for (let lateral = 3.5; lateral <= 150; lateral += 0.25) {
    const [x, z] = besideRoad(LEVEL, ORIGIN, along, lateral);
    const surface = drawnTop(water.vertices, water.indices, x, z);
    if (surface > drawnTop(ground.vertices, ground.indices, x, z)) return lateral;
  }
  return Number.POSITIVE_INFINITY;
}

/** The sea on the road's right, from `from` to `to`, its shore `near` out and on to 240 m. */
function seaBeside(from: number, to: number, near: number): LandUseFeature {
  return landBeside(LEVEL, ORIGIN, 'water', 'ocean', from, to, near, 240);
}

describe('#2754 the drawn sea starts where the map’s shore is', () => {
  it('follows a shore that wanders away from the road, sample by sample', () => {
    // A coast running away from the road: the shore 15 m out at 800 m and
    // 135 m out at 2 000 m, 1 m in every 10. Until #2754 its shore wandered
    // past the 20 m a run allowed every 200 m, each run was shorter than a
    // lake's 300 m, and no sea was drawn beside it at all.
    const shore = (along: number): number => 15 + (along - 800) / 10;
    const land = landClassMask(
      corridorOf([
        {
          layer: 'water',
          kind: 'ocean',
          rings: [
            ringBeside(LEVEL, ORIGIN, [
              [800, shore(800)],
              [2_000, shore(2_000)],
              [2_000, 240],
              [800, 240],
            ]),
          ],
        },
      ]),
    );
    // Out to 95 m at 1 600 m, inside the 150 m `waterSeenFrom` looks over.
    for (const along of [950, 1_150, 1_400, 1_600]) {
      // Within a metre and a half of the map's shore, either way: the mask's
      // cells are 5 m, and the shore is taken halfway between the last dry
      // step out and the first wet one, not at the wet one.
      expect(
        Math.abs(waterSeenFrom(land, along) - shore(along)),
        `at ${String(along)}`,
      ).toBeLessThan(1.5);
    }
  });

  it('brings the sea to the road where the map has it there, and leaves the road edge whole', () => {
    // The map's shore 6 m from the centreline: 2.5 m past the road's edge.
    // Until #2754 a mapped lake's shore was held 16 m out, so the water was
    // first seen 14 m out and the 10 m between was drawn as grass.
    const land = landClassMask(corridorOf([seaBeside(800, 1_600, 6)]));
    for (const along of [1_000, 1_200, 1_400]) {
      expect(waterSeenFrom(land, along), `at ${String(along)}`).toBeLessThanOrEqual(6.5);
      // And its bank climbs to the road by the road's edge rather than
      // cutting into it: the ground at the edge stands where the road does.
      const ground = frameAt(LEVEL, along, land).terrain.mesh;
      const [x, z] = besideRoad(LEVEL, ORIGIN, along, 3.6);
      expect(drawnTop(ground.vertices, ground.indices, x, z)).toBeGreaterThan(-0.1);
    }
  });

  it('holds the near shore at the ground’s third column, the verge’s band its bank', () => {
    expect(MAPPED_LAKE_NEAR_METRES).toBe(TERRAIN_COLUMN_OFFSETS[2]);
  });

  it('reaches the map’s shore within a few metres of each end of its water', () => {
    // An invented lake narrows over 80 m at each end, and until #2754 a mapped
    // lake did too: 30 m in, the sea was drawn some 70 m back from its shore.
    const land = landClassMask(corridorOf([seaBeside(800, 1_600, 15)]));
    for (const along of [835, 1_565]) {
      expect(waterSeenFrom(land, along), `at ${String(along)}`).toBeLessThan(20);
    }
  });

  it('takes out one stray sample of the shore, and keeps a cove two wide', () => {
    // The shore 15 m out, but for a dry notch 8 m along at 1 000 m, one
    // sample's worth, where the water starts 80 m out; and a cove 60 m along
    // at 1 300 m where it starts 50 m out.
    const land = landClassMask(
      corridorOf([
        seaBeside(800, 996, 15),
        seaBeside(996, 1_004, 80),
        seaBeside(1_004, 1_270, 15),
        seaBeside(1_270, 1_330, 50),
        seaBeside(1_330, 1_600, 15),
      ]),
    );
    expect(waterSeenFrom(land, 1_000)).toBeLessThan(20);
    expect(Math.abs(waterSeenFrom(land, 1_300) - 50)).toBeLessThan(5);
  });
});

describe('#4065 the sea beyond a strip of land beside the road', () => {
  /**
   * The shape measured where #4065 was seen, as arithmetic: the map's sea
   * from 100 m out on the road's right, running on past the ground's last
   * column; and a road 10 m up that falls 5.5 m to 4.5 m 500 m on, beside
   * the same sea. Until #4065 the sea was drawn from 100 to 240 m out only,
   * a bank and the ground's own relief past it; and at one level, 0.8 m under
   * its whole run's lowest road, so 6.3 m under the road at 1 000 m, behind
   * land at the road's height to 14 m from the shore. The camera looked over
   * that land at the far bank and the hills past it: grass to the horizon.
   */
  const FALLING = northRoute(3_000, (along) =>
    along <= 1_500 ? 10 : along >= 2_000 ? 4.5 : 10 - (along - 1_500) * 0.011,
  );
  const FALLING_ORIGIN = corridorOrigin(FALLING);
  const land = landClassMask({
    ...corridorOf([landBeside(FALLING, FALLING_ORIGIN, 'water', 'ocean', 400, 2_600, 100, 600)]),
    origin: FALLING_ORIGIN,
  });
  const ALONG = 1_000;
  /**
   * The drawn ground's and water's heights out from the road at {@link ALONG}.
   * Built in each case, never once for the block: a frame lends buffers the
   * next frame built reuses (`waterways.ts` §`WaterSurface.lease`).
   */
  function drawnBeside(): {
    groundAt: (lateral: number) => number;
    waterAt: (lateral: number) => number;
  } {
    const frame = frameAt(FALLING, ALONG, land);
    const water = frame.water.surface;
    const ground = frame.terrain.mesh;
    const at = (lateral: number) => besideRoad(FALLING, FALLING_ORIGIN, ALONG, lateral);
    return {
      groundAt: (lateral) => drawnTop(ground.vertices, ground.indices, ...at(lateral)),
      waterAt: (lateral) => drawnTop(water.vertices, water.indices, ...at(lateral)),
    };
  }

  it('draws the sea out to the ground’s last column where the map has it running on', () => {
    const { groundAt, waterAt } = drawnBeside();
    for (const lateral of [130, 200, 260, 300, 380, 415]) {
      const top = groundAt(lateral);
      expect(waterAt(lateral), `${String(lateral)} m out`).toBeGreaterThan(
        Number.isNaN(top) ? Number.NEGATIVE_INFINITY : top,
      );
    }
  });

  it('holds the furthest a mapped shore is drawn at the ground’s last column', () => {
    expect(MAPPED_LAKE_FAR_METRES).toBe(TERRAIN_COLUMN_OFFSETS[TERRAIN_COLUMN_OFFSETS.length - 1]);
  });

  it('holds the sea under the road beside it, not under a lower road 500 m on', () => {
    const { groundAt, waterAt } = drawnBeside();
    const road = groundAt(3.6);
    for (const lateral of [130, 300]) {
      expect(road - waterAt(lateral), `${String(lateral)} m out`).toBeCloseTo(
        LAKE_BELOW_ROAD_METRES,
        1,
      );
    }
  });

  it('lays the sea’s bed its own depth under its water there, not under the lower road’s', () => {
    const { groundAt, waterAt } = drawnBeside();
    // The ground's own columns, 200 and 300 m out, where the drawn bed is the shaped bed.
    for (const lateral of [200, 300]) {
      expect(waterAt(lateral) - groundAt(lateral), `${String(lateral)} m out`).toBeCloseTo(
        LAKE_DEPTH_METRES,
        1,
      );
    }
  });

  it('lets the chase camera see the sea over the land between, from 150 m out', () => {
    // The camera's height over the road's edge, looking out at the water 150,
    // 250 and 400 m out: no drawn ground stands across a line of sight.
    const { groundAt, waterAt } = drawnBeside();
    const eye = groundAt(3.6) + CAMERA_ABOVE_METRES;
    for (const target of [150, 250, 400]) {
      const surface = waterAt(target);
      for (let lateral = 4; lateral < target; lateral += 0.5) {
        const sight = eye + ((surface - eye) * lateral) / target;
        expect(
          groundAt(lateral),
          `${String(lateral)} m out, looking ${String(target)} m out`,
        ).toBeLessThan(sight);
      }
    }
  });

  it('wets the ground by the water drawn beside it, not by the sea’s lowest level', () => {
    // The level the ground's wetness is measured from, past the shore: the
    // water as drawn at ALONG, 6.3 m over where the run's lowest road puts it.
    const ways = waterways(FALLING, 1, land);
    const { groundAt, waterAt } = drawnBeside();
    const road = groundAt(3.6);
    for (const lateral of [130, 300]) {
      const shaping = waterShaping(ways, FALLING, FALLING_ORIGIN, ALONG, lateral, road);
      expect(shaping.shore, `${String(lateral)} m out`).toBeGreaterThan(0);
      expect(shaping.level, `${String(lateral)} m out`).toBeCloseTo(waterAt(lateral), 1);
    }
  });

  it('keeps the road’s edge at the road’s height', () => {
    expect(drawnBeside().groundAt(3.6)).toBeGreaterThan(-0.1);
  });
});

describe('#2754 a beach inside a park or a town is a beach', () => {
  /** A park or a town from the road's edge out to 200 m, and a beach inside it from 20 to 90 m. */
  function beachInside(kind: string, extra: readonly LandUseFeature[] = []): LandUseFeature[] {
    return [
      landBeside(LEVEL, ORIGIN, 'landuse', kind, 600, 1_800, 4, 200),
      landBeside(LEVEL, ORIGIN, 'landuse', 'beach', 800, 1_600, 20, 90),
      ...extra,
    ];
  }

  it('classes the beach as sand whichever is painted first, and a pier across it as paved', () => {
    for (const kind of ['park', 'residential', 'grass', 'nature_reserve']) {
      for (const order of [0, 1]) {
        const features = beachInside(kind, [
          landBeside(LEVEL, ORIGIN, 'landuse', 'pier', 1_300, 1_310, 20, 90),
        ]);
        const land = landClassMask(corridorOf(order === 0 ? features : features.reverse()));
        const [x, z] = besideRoad(LEVEL, ORIGIN, 1_100, 50);
        expect(land.classAt(x, z), `${kind}, order ${String(order)}`).toBe('bare');
        expect(land.bareSurfaceAt(x, z)).toBe('sand');
        const [px, pz] = besideRoad(LEVEL, ORIGIN, 1_305, 50);
        expect(land.bareSurfaceAt(px, pz)).toBe('paved');
        // The park or town round it keeps its own class.
        const [ox, oz] = besideRoad(LEVEL, ORIGIN, 1_100, 150);
        expect(land.classAt(ox, oz)).not.toBe('bare');
      }
    }
  });

  it('draws the ground on a beach inside a park as sand, with no park tree on it', () => {
    const land = landClassMask(corridorOf(beachInside('park')));
    const frame = frameAt(LEVEL, 1_200, land);
    const { fields, surfaces } = frame.terrain.mesh;
    const sand = BARE_SURFACES.indexOf('sand') + 1;
    let onBeach = 0;
    for (let at = 0; at * 2 < fields.length; at += 1) {
      const along = fields[at * 2] as number;
      const lateral = fields[at * 2 + 1] as number;
      if (along < 1_000 || along > 1_400 || lateral < 30 || lateral > 80) continue;
      onBeach += 1;
      expect(surfaces[at], `at ${String(along)}, ${String(lateral)}`).toBe(sand);
    }
    expect(onBeach).toBeGreaterThan(20);
    // The road runs north up `z` from the origin, its right toward `-x`.
    const [rightX, aheadZ] = besideRoad(LEVEL, ORIGIN, 1_200, 50);
    expect(rightX).toBeCloseTo(-50, 3);
    expect(Math.abs(aheadZ - 1_200)).toBeLessThan(2);
    // A mask cell in from the beach's edges.
    const planted = frame.scatter.filter(
      (item) => item.z > 800 && item.z < 1_600 && -item.x > 25 && -item.x < 85,
    );
    expect(planted).toEqual([]);
    // The control: the park between the road and the beach is planted, so the
    // filter above reads something.
    const inPark = frame.scatter.filter(
      (item) => item.z > 800 && item.z < 1_600 && -item.x > 5 && -item.x < 18,
    );
    expect(inPark.length).toBeGreaterThan(0);
  });

  it('still drops a mapped building on a beach inside a park, and keeps one in a town', () => {
    // ADR 0054 D-5.2: never in a park, whatever else is true. A beach inside
    // one reads as sand since #2754, and is still inside the park.
    const house = buildingBeside(LEVEL, ORIGIN, [rectangleBeside(1_200, 50, 10, 8)], 6);
    const plansIn = (kind: string) => {
      const corridor = corridorOf(beachInside(kind), { buildings: [house] });
      return footprintPlans(corridor, landClassMask(corridor), LEVEL, ORIGIN);
    };
    const park = plansIn('park');
    expect(park.plans).toEqual([]);
    expect(park.verdicts['on-excluded-land']).toBe(1);
    expect(plansIn('residential').plans).toHaveLength(1);
  });
});

describe('#4065 the map’s water beside the way home from a turning point', () => {
  /**
   * The shape measured on the owner's tablet where #4065 was seen, as
   * arithmetic (the place is not named, and no coordinate of it is here).
   * On the road's right, the bay's open water 6 m from the road for 110 m,
   * between wetland for 290 m before it and 60 m after, all out to 115 m. On
   * its left, the sea from 180 m out, on past the ground's last column.
   *
   * Until #4065 none of it was drawn. A change between open water and
   * wetland ended a run of the map's water, and each piece was under a lake's
   * 300 m (`LAKE_MIN_LENGTH_METRES`), so all three were dropped: grass and a
   * fence beside the road where the minimap draws the bay. And water that
   * began more than 100 m from the road's edge was not looked for, so the
   * ground's own relief stood on the sea, hills of grass up to 13 m high.
   */
  const BAY_FROM = 1_090;
  const BAY_TO = 1_200;
  function wayHome(bayTo = BAY_TO): LandClassMask {
    return landClassMask(
      corridorOf([
        landBeside(LEVEL, ORIGIN, 'landuse', 'wetland', 800, BAY_FROM, 6, 115),
        landBeside(LEVEL, ORIGIN, 'water', 'water', BAY_FROM, bayTo, 6, 115),
        landBeside(LEVEL, ORIGIN, 'landuse', 'wetland', bayTo, bayTo + 60, 6, 115),
        landBeside(LEVEL, ORIGIN, 'water', 'ocean', 600, 1_800, -180, -600),
      ]),
    );
  }
  const WAY_HOME = wayHome();

  /** What is drawn on top `lateral` out from the road at `along`, with the rider there. */
  function onTop(land: LandClassMask, along: number, laterals: readonly number[]) {
    const frame = frameAt(LEVEL, along, land);
    const water = frame.water.surface;
    const ground = frame.terrain.mesh;
    return laterals.map((lateral) => {
      const [x, z] = besideRoad(LEVEL, ORIGIN, along, lateral);
      const surface = drawnTop(water.vertices, water.indices, x, z);
      const top = drawnTop(ground.vertices, ground.indices, x, z);
      return { lateral, water: surface > top, surface, ground: top };
    });
  }

  it('draws the bay’s open water beside the road between the wetland either side of it', () => {
    for (const along of [1_120, 1_145, 1_170]) {
      for (const { lateral, water } of onTop(WAY_HOME, along, [8, 12, 30, 60, 100])) {
        expect(water, `at ${String(along)}, ${String(lateral)} m out`).toBe(true);
      }
    }
  });

  it('judges the run by its whole length, so one piece alone that short is still too short', () => {
    // The same bay with nothing either side of it: 110 m of water, no lake.
    const alone = landClassMask(
      corridorOf([landBeside(LEVEL, ORIGIN, 'water', 'water', BAY_FROM, BAY_TO, 6, 115)]),
    );
    expect(BAY_TO - BAY_FROM).toBeLessThan(LAKE_MIN_LENGTH_METRES);
    expect(waterways(LEVEL, 1, alone).lakes).toEqual([]);
    // And a piece shorter than its two tapers is not drawn on its own.
    const sliver = wayHome(BAY_FROM + MAPPED_LAKE_MIN_PIECE_METRES / 2);
    expect(waterways(LEVEL, 1, sliver).lakes.filter((lake) => lake.side === 1)).toEqual([]);
  });

  it('draws one lake there, the open water, and leaves the wetland pieces as they were', () => {
    // A wetland piece is drawn only where it is a lake's length on its own,
    // as before #4065: each one drawn adds to every frame's work, within
    // `MAXIMUM_WATERWAYS`, and the minimap draws a wetland as land.
    const right = waterways(LEVEL, 1, WAY_HOME).lakes.filter((lake) => lake.side === 1);
    expect(right).toHaveLength(1);
    expect(right[0]?.wetland).toBeUndefined();
    expect(Math.abs((right[0]?.from ?? 0) - BAY_FROM)).toBeLessThanOrEqual(10);
    expect(Math.abs((right[0]?.to ?? 0) - BAY_TO)).toBeLessThanOrEqual(10);
  });

  it('draws the sea that begins 180 m out on the other side, to the ground’s last column', () => {
    for (const along of [1_000, 1_150, 1_300]) {
      for (const { lateral, water } of onTop(WAY_HOME, along, [-190, -250, -320, -415])) {
        expect(water, `at ${String(along)}, ${String(-lateral)} m out on the left`).toBe(true);
      }
    }
  });

  it('stands no hill on the map’s sea: the ground under it is under the road', () => {
    for (const along of [1_000, 1_150, 1_300]) {
      const road = onTop(WAY_HOME, along, [3.6])[0]?.ground ?? Number.NaN;
      for (const { lateral, ground } of onTop(WAY_HOME, along, [-200, -260, -340, -415])) {
        expect(ground, `at ${String(along)}, ${String(-lateral)} m out on the left`).toBeLessThan(
          road,
        );
      }
    }
  });

  /**
   * Further along the way home: wetland from 16 m out, too short to be a
   * lake by itself, with the sea behind it from 250 m. The mapped lakes take
   * the first water out from the road, so no lake is drawn on that sea; until
   * #4065 the ground's relief stood 16 to 19 m high on it.
   */
  const BEHIND = landClassMask(
    corridorOf([
      landBeside(LEVEL, ORIGIN, 'landuse', 'wetland', 900, 1_100, 16, 120),
      landBeside(LEVEL, ORIGIN, 'water', 'ocean', 600, 1_800, 250, 600),
    ]),
  );

  it('stands no hill on the sea behind a nearer wetland, where no lake is drawn', () => {
    // The precondition: the sea is a lake before and after the wetland, and
    // nothing is drawn on it beside the wetland.
    const right = waterways(LEVEL, 1, BEHIND).lakes.filter((lake) => lake.side === 1);
    expect(right.filter((lake) => lake.to > 900 && lake.from < 1_100)).toEqual([]);
    // At the ground's own columns on the water (`TERRAIN_COLUMN_OFFSETS`):
    // between one there and one on land the drawn ground is a slope between them.
    for (let along = 920; along <= 1_080; along += 20) {
      const road = onTop(BEHIND, along, [3.6])[0]?.ground ?? Number.NaN;
      for (const { lateral, ground } of onTop(BEHIND, along, [27, 60, 90, 300, 360, 415])) {
        expect(ground, `at ${String(along)}, ${String(lateral)} m out`).toBeLessThanOrEqual(
          road + 0.01,
        );
      }
    }
  });

  it('stands a thing on the map’s water where the drawn ground is', () => {
    const seed = scatterSeed(LEVEL);
    for (const along of [950, 1_000, 1_050]) {
      const frame = frameAt(LEVEL, along, BEHIND).terrain.mesh;
      for (const lateral of [60, 270, 300, 340]) {
        const [x, z] = besideRoad(LEVEL, ORIGIN, along, lateral);
        expect(
          terrainHeightAt(LEVEL, ORIGIN, seed, along, lateral, BEHIND),
          `at ${String(along)}, ${String(lateral)} m out`,
        ).toBeCloseTo(drawnTop(frame.vertices, frame.indices, x, z), 1);
      }
    }
  });
  it('leaves an open-world view’s place relief on the map’s water, as terrainHeightAt does', () => {
    // An open-world view keys its relief to its place (`anchorScenery`), whose
    // hills are not the route's: the mask's water takes none of them down,
    // and the mesh agrees with `terrainHeightAt`, whose anchored branch
    // returns before any mask is asked.
    const open = northRoute(3_000, () => 10);
    anchorScenery(open, { seed: scatterSeed(open), origin: 0 });
    const originOpen = corridorOrigin(open);
    const sea = landClassMask(
      corridorOf([
        landBeside(open, originOpen, 'landuse', 'wetland', 900, 1_100, 16, 120),
        landBeside(open, originOpen, 'water', 'ocean', 600, 1_800, 250, 600),
        landBeside(open, originOpen, 'landuse', 'wetland', 900, 1_100, -16, -120),
        landBeside(open, originOpen, 'water', 'ocean', 600, 1_800, -250, -600),
      ]),
    );
    const start = atStartLine(open);
    const meshAt = (along: number) => {
      const state = { ...start, ride: { ...start.ride, distance: metres(along) } };
      return sceneFrame({ profile: open, origin: originOpen, state, landClass: sea }).terrain.mesh;
    };
    let rises = 0;
    for (const along of [900, 1_000, 1_100]) {
      const mesh = meshAt(along);
      const road = drawnTop(
        mesh.vertices,
        mesh.indices,
        ...besideRoad(open, originOpen, along, 3.6),
      );
      for (const lateral of [-415, -360, -300, 300, 360, 415]) {
        const [x, z] = besideRoad(open, originOpen, along, lateral);
        const top = drawnTop(mesh.vertices, mesh.indices, x, z);
        if (top > road + 0.5) rises += 1;
        expect(
          terrainHeightAt(open, originOpen, scatterSeed(open), along, lateral, sea),
          `at ${String(along)}, ${String(lateral)} m out`,
        ).toBeCloseTo(top, 1);
      }
    }
    // The case is not empty: the place's relief does rise over this water.
    expect(rises).toBeGreaterThan(0);
  });
});

describe('#4072 the strip of land between a coast road and its sea', () => {
  /**
   * The shape measured where #4072 was seen, as arithmetic: a town on a strip
   * 80 m wide between the road and the sea, and a road falling 1 in 100, so
   * the sea, under the lowest road within 100 m of it, lies 1.8 m under the
   * road beside it. Until #4072 the strip was drawn at the road's height out
   * to one bank short of the shore, and the chase camera, 2 m over the road,
   * saw the land and the far sea, not the sea from its shore: the first 30 m
   * of water were under its line of sight to the strip's edge.
   */
  const SHORE = 80;
  const SLOPING = northRoute(3_000, (along) => 40 - along * 0.01);
  const SLOPING_ORIGIN = corridorOrigin(SLOPING);
  const TOWN_STRIP = landClassMask({
    ...corridorOf([
      landBeside(SLOPING, SLOPING_ORIGIN, 'landuse', 'residential', 400, 2_600, 4, SHORE),
      landBeside(SLOPING, SLOPING_ORIGIN, 'water', 'ocean', 400, 2_600, SHORE, 600),
    ]),
    origin: SLOPING_ORIGIN,
  });
  const ALONG = 1_200;

  /** The drawn ground's and water's heights out on the right at `along`, a frame of their own. */
  function drawnAt(
    profile: RouteProfile,
    land: LandClassMask,
    along: number,
  ): { groundAt: (lateral: number) => number; waterAt: (lateral: number) => number } {
    const origin = corridorOrigin(profile);
    const frame = frameAt(profile, along, land);
    const water = frame.water.surface;
    const ground = frame.terrain.mesh;
    const at = (lateral: number) => besideRoad(profile, origin, along, lateral);
    return {
      groundAt: (lateral) => drawnTop(ground.vertices, ground.indices, ...at(lateral)),
      waterAt: (lateral) => drawnTop(water.vertices, water.indices, ...at(lateral)),
    };
  }

  it('lets the chase camera see the sea from its shore, over the town between', () => {
    const { groundAt, waterAt } = drawnAt(SLOPING, TOWN_STRIP, ALONG);
    const road = groundAt(3.6);
    const eye = road + CAMERA_ABOVE_METRES;
    // The precondition: the sea lies more than the level road's 0.8 m under this road.
    expect(road - waterAt(SHORE + 3)).toBeGreaterThan(1.5);
    for (const target of [SHORE + 3, SHORE + 10, 120, 200]) {
      const surface = waterAt(target);
      expect(surface, `the sea drawn ${String(target)} m out`).toBeGreaterThan(groundAt(target));
      for (let lateral = 4; lateral < target; lateral += 0.5) {
        const sight = eye + ((surface - eye) * (lateral - 3.6)) / (target - 3.6);
        expect(
          groundAt(lateral),
          `${String(lateral)} m out, looking ${String(target)} m out`,
        ).toBeLessThan(sight);
      }
    }
  });

  it('falls no lower than the sea on the strip, and keeps the road’s edge at the road', () => {
    const { groundAt, waterAt } = drawnAt(SLOPING, TOWN_STRIP, ALONG);
    const road = groundAt(3.6);
    const sea = waterAt(SHORE + 3);
    expect(road).toBeCloseTo(elevationAt(SLOPING, ALONG) - SLOPING_ORIGIN.elevation, 1);
    // The ground's own columns on the strip (`TERRAIN_COLUMN_OFFSETS`), short
    // of the bank: it falls from the road towards the sea and stays over it.
    let last = road;
    for (const lateral of [18, 27, 40, 60]) {
      const ground = groundAt(lateral);
      expect(ground, `${String(lateral)} m out`).toBeLessThan(last);
      expect(ground, `${String(lateral)} m out`).toBeGreaterThan(sea);
      last = ground;
    }
  });

  it('stands a thing on the strip where the drawn ground is', () => {
    const seed = scatterSeed(SLOPING);
    const { groundAt } = drawnAt(SLOPING, TOWN_STRIP, ALONG);
    for (const lateral of [18, 27, 40, 60]) {
      expect(
        terrainHeightAt(SLOPING, SLOPING_ORIGIN, seed, ALONG, lateral, TOWN_STRIP),
        `${String(lateral)} m out`,
      ).toBeCloseTo(groundAt(lateral), 1);
    }
  });

  it('puts no fall on the land before a wetland, which has no open water to see', () => {
    const marsh = landClassMask({
      ...corridorOf([
        landBeside(SLOPING, SLOPING_ORIGIN, 'landuse', 'wetland', 400, 2_600, SHORE, 600),
      ]),
      origin: SLOPING_ORIGIN,
    });
    const ways = waterways(SLOPING, 1, marsh);
    // The precondition: the wetland is drawn, as a lake of its own.
    expect(ways.lakes.some((lake) => lake.wetland === true)).toBe(true);
    const road = elevationAt(SLOPING, ALONG) - SLOPING_ORIGIN.elevation;
    for (const lateral of [27, 40, 60]) {
      // Its bank's ceiling only, released this far from the wetland's edge.
      const { ceiling } = waterShaping(ways, SLOPING, SLOPING_ORIGIN, ALONG, lateral, road);
      expect(ceiling, `${String(lateral)} m out`).toBeGreaterThan(road);
    }
    // The control: before the sea at the same place, the strip's ceiling falls under the road.
    const sea = waterways(SLOPING, 1, TOWN_STRIP);
    for (const lateral of [27, 40, 60]) {
      const { ceiling } = waterShaping(sea, SLOPING, SLOPING_ORIGIN, ALONG, lateral, road);
      expect(ceiling, `${String(lateral)} m out`).toBeLessThan(road);
    }
  });

  it('lets the fall go before a sea further out, whose land keeps its relief', () => {
    // A sea from 250 m out, past `MAPPED_STRIP_METRES` and its release: the
    // land before it rises where the relief rises, as before #4072.
    const far = 250;
    expect(far - 3.5).toBeGreaterThan(MAPPED_STRIP_METRES + MAPPED_STRIP_RELEASE_METRES);
    const land = landClassMask(
      corridorOf([landBeside(LEVEL, ORIGIN, 'water', 'ocean', 400, 2_600, far, 600)]),
    );
    // The precondition: the sea there is drawn, as a lake beside the land.
    expect(waterways(LEVEL, 1, land).lakes.some((lake) => lake.side === 1)).toBe(true);
    let rises = 0;
    for (const along of [900, 1_100, 1_300, 1_500]) {
      const { groundAt } = drawnAt(LEVEL, land, along);
      const road = groundAt(3.6);
      for (const lateral of [60, 90, 135]) {
        if (groundAt(lateral) > road + 0.5) rises += 1;
      }
    }
    expect(rises).toBeGreaterThan(0);
  });
});
