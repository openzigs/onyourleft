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

import { beforeAll, describe, expect, it } from 'vitest';

import { metres, type RouteProfile } from '@onyourleft/domain';
import type { WaterLineFeature } from '@onyourleft/map-features';

import { footprintPlans, mappedTown } from './footprint-buildings';
import { besideRoad, landBeside, ringBeside } from './footprint-fixtures-testing';
import { landClassMask } from './land-class';
import { northRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { anchorScenery, elevationBand } from './scenery-anchor';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin } from './terrain';
import {
  CHANNEL_BANK_METRES,
  CHANNEL_DRAPE_METRES,
  MAXIMUM_CHANNELS,
  STREAM_SURFACE_HALF_WIDTH_METRES,
  crossingWiden,
  onOpenWater,
  waterways,
  type Crossing,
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
function frameAt(
  odometer: number,
  corridor: WorldCorridor,
  profile: RouteProfile = LEVEL,
): ReturnType<typeof sceneFrame> {
  const land = landClassMask(corridor);
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: ORIGIN,
    state: { ...start, ride: { ...start.ride, distance: metres(odometer) } },
    worldCorridor: corridor,
    landClass: land,
    mappedTown: mappedTown(corridor, footprintPlans(corridor, land, profile, ORIGIN).plans),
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

function drainsOf(corridor: WorldCorridor, profile: RouteProfile = LEVEL): readonly Lake[] {
  return waterways(profile, scatterSeed(profile), landClassMask(corridor)).lakes.filter(
    (lake) => lake.channel === 'drain',
  );
}

/**
 * Every place 8 to 12 m out either side of the road `frame` draws water
 * standing above what it may — over the ground, its drape; over the stream
 * within `overStream` of the crossing at `bridge`, the stream's own surface —
 * and how many places were read, all told and within 60 m of the bridge's banks.
 */
function raisedIn(
  frame: ReturnType<typeof sceneFrame>,
  bridge: number,
  overStream: number,
  stream: number,
): { readonly raised: readonly string[]; readonly checked: number; readonly nearBridge: number } {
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
        if (Math.abs(along - bridge) < overStream + 44) nearBridge += 1;
        // Over the stream's own surface, nothing stands above it: no
        // drain's sheet floating over the river under the bridge.
        const allowed =
          Math.abs(along - bridge) <= overStream + 0.5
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
  return { raised, checked, nearBridge };
}

describe('a mapped drain that waterways places as a channel has water drawn in it — #4348', () => {
  for (const side of [1, -1] as const) {
    const lateral = DRAIN * side;
    let placed: readonly Lake[] = [];
    let wet: boolean[] = [];
    let open: boolean[] = [];
    let dryWet: boolean[] = [];
    // In a hook, not at collection: a throw fails a named test, and `-t` skips the work.
    beforeAll(() => {
      const corridor = corridorOf([RIVER_LINE, drain(lateral, 600, 900)]);
      const ways = waterways(LEVEL, SEED, landClassMask(corridor));
      const frame = frameAt(750, corridor);
      placed = drainsOf(corridor);
      wet = [700, 750, 800].flatMap((along) =>
        [lateral * 0.97, lateral, lateral * 1.03].map((across) => wetAt(frame, along, across)),
      );
      open = [700, 750, 800].map((along) => onOpenWater(ways, LEVEL, along, lateral));
      // The control, read before the next frame reuses the surface's buffers.
      const dry = frameAt(750, corridorOf([RIVER_LINE]));
      dryWet = [700, 750, 800].map((along) => wetAt(dry, along, lateral));
    });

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
  let ways: ReturnType<typeof waterways>;
  let stream = Number.NaN;
  beforeAll(() => {
    ways = waterways(LEVEL, SEED, landClassMask(corridor));
    stream = (ways.crossings[0]?.waterElevation ?? Number.NaN) - ORIGIN.elevation;
  });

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
      const { raised, checked, nearBridge } = raisedIn(
        frameAt(odometer, corridor),
        BRIDGE,
        STREAM_SURFACE_HALF_WIDTH_METRES,
        stream,
      );
      expect(raised).toEqual([]);
      // Non-vacuity: the drains and the stream are drawn, near the bridge too.
      expect(checked).toBeGreaterThan(500);
      expect(nearBridge).toBeGreaterThan(50);
    });
  }
});

describe('a channel ends at the banks of a crossing the map gives a width — #4348, #3105', () => {
  /**
   * The same level road, its scenery anchored as an open-world view's is, so
   * the water the map draws under the road is a crossing at its own width
   * (`waterUnderRoad`): a 40 m river's polygon from 982 to 1 022 m, and no line.
   */
  const WIDE = northRoute(3_000, () => 10);
  const corridor: WorldCorridor = {
    ...corridorOf([drain(DRAIN, 600, 1_400), drain(-DRAIN, 600, 1_400)]),
    landUse: [TOWN, landBeside(LEVEL, ORIGIN, 'water', 'water', 982, 1_022, -300, 300)],
  };
  let crossing: Crossing | undefined;
  beforeAll(() => {
    anchorScenery(WIDE, { seed: SEED, origin: 0, band: elevationBand(WIDE) });
    crossing = waterways(WIDE, scatterSeed(WIDE), landClassMask(corridor)).crossings[0];
  });

  it('bridges the river at its mapped width, wider than a stream’s', () => {
    expect(crossing?.distance).toBeCloseTo(1_002, -1);
    expect(crossingWiden(crossing ?? { distance: 0, waterElevation: 0 })).toBeGreaterThan(10);
  });

  it('ends each drain at the top of the widened bank, and begins it again past the far one', () => {
    const middle = crossing?.distance ?? Number.NaN;
    // The bank's top: the bank's length past the mapped water's own edge.
    const bank =
      crossingWiden(crossing ?? { distance: 0, waterElevation: 0 }) + CHANNEL_BANK_METRES;
    for (const side of [1, -1]) {
      const drains = drainsOf(corridor, WIDE).filter((lake) => lake.side === side);
      expect(drains).toHaveLength(2);
      const before = drains.find((lake) => lake.to < middle);
      const after = drains.find((lake) => lake.from > middle);
      expect(before?.to).toBeLessThanOrEqual(middle - bank);
      expect(before?.to).toBeGreaterThan(middle - bank - 11);
      expect(after?.from).toBeGreaterThanOrEqual(middle + bank);
      expect(after?.from).toBeLessThan(middle + bank + 11);
    }
  });

  it('stands no water above the drawn ground beside the road, the rider at the bridge', () => {
    const widen = crossingWiden(crossing ?? { distance: 0, waterElevation: 0 });
    const { raised, checked, nearBridge } = raisedIn(
      frameAt(1_000, corridor, WIDE),
      crossing?.distance ?? Number.NaN,
      STREAM_SURFACE_HALF_WIDTH_METRES + widen,
      (crossing?.waterElevation ?? Number.NaN) - ORIGIN.elevation,
    );
    expect(raised).toEqual([]);
    expect(checked).toBeGreaterThan(500);
    expect(nearBridge).toBeGreaterThan(50);
  });
});

describe('a drain past more crossings than the channels’ bound keeps its water — #4348', () => {
  /**
   * A level road 8 km north, one drain down its left side from 100 to 7 900 m,
   * and a river's line under the road every 150 m from 200 m: more crossings
   * than {@link MAXIMUM_CHANNELS}, so the drain is cut into more pieces than
   * that. Each piece is the one channel's, and none is dropped.
   */
  const LONG = northRoute(8_000, () => 10);
  const LONG_ORIGIN = corridorOrigin(LONG);
  const RIVERS = MAXIMUM_CHANNELS + 8;
  const rivers = Array.from({ length: RIVERS }, (_, index) => 200 + index * 150);
  const line = (
    kind: WaterLineFeature['kind'],
    pairs: readonly (readonly [number, number])[],
  ): WaterLineFeature => ({ kind, line: ringBeside(LONG, LONG_ORIGIN, pairs) });
  const riverLines = rivers.map((at) =>
    line('river', [
      [at, -300],
      [at, 300],
    ]),
  );
  const corridor: WorldCorridor = {
    ...corridorOf([]),
    origin: LONG_ORIGIN,
    landUse: [],
    waterLines: [
      line('drain', [
        [100, -DRAIN],
        [7_900, -DRAIN],
      ]),
      ...riverLines,
    ],
  };
  let ways: ReturnType<typeof waterways>;
  beforeAll(() => {
    ways = waterways(LONG, scatterSeed(LONG), landClassMask(corridor));
  });

  it('bridges every river', () => {
    expect(ways.crossings).toHaveLength(RIVERS);
  });

  it('draws the drain between every two crossings, and past the last', () => {
    const pieces = ways.lakes.filter((lake) => lake.channel === 'drain');
    expect(pieces).toHaveLength(RIVERS + 1);
    // Read back as a placement reads it: open water beside the road in every
    // stretch between two bridges, the last stretch too.
    const stretches = [...rivers.slice(1), 7_900].map((at) => at - 75);
    expect(stretches.map((along) => onOpenWater(ways, LONG, along, -DRAIN))).toEqual(
      stretches.map(() => true),
    );
  });

  it('control: as many separate drains, each ending at a bank, still count one each', () => {
    // Each its own line, from 100 m before a crossing into its near bank, and
    // none past it: the bound still holds, at the nearest first.
    const separate: WorldCorridor = {
      ...corridor,
      waterLines: [
        ...rivers.map((at) =>
          line('drain', [
            [at - 100, -DRAIN],
            [at - 5, -DRAIN],
          ]),
        ),
        ...riverLines,
      ],
    };
    const drains = waterways(LONG, scatterSeed(LONG), landClassMask(separate)).lakes.filter(
      (lake) => lake.channel === 'drain',
    );
    expect(drains).toHaveLength(MAXIMUM_CHANNELS);
    expect(Math.max(...drains.map((lake) => lake.to))).toBeLessThan(rivers[MAXIMUM_CHANNELS] ?? 0);
  });
});
