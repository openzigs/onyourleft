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
import { NO_LAND_CLASS, landClassMask } from './land-class';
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
  MAXIMUM_WATERWAYS,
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
 * #3397: a surface's triangles, filed by the {@link CELL_METRES} squares of
 * the plan their box (and a margin) overlaps, so a height read looks only at
 * the triangles that can be over the point. {@link drawnTop} read every
 * triangle of the ground and of the water for each point, and
 * {@link raisedIn} reads some 14 000 points a frame: 5 of this file's 6.7 s
 * on a laptop, and four of its cases past their 5 s under coverage on CI
 * (nightly runs 50027648927 and 50039942605).
 */
interface FiledSurface {
  readonly vertices: ArrayLike<number>;
  readonly indices: ArrayLike<number>;
  /** Each square's triangles, as the index of their first corner in `indices`, by {@link cellKey}. */
  readonly cells: ReadonlyMap<string, readonly number[]>;
  /** Triangles whose box is not a finite number: read for every point. */
  readonly everywhere: readonly number[];
}

/** The side of a {@link FiledSurface}'s squares, in metres. */
const CELL_METRES = 4;

const cellKey = (column: number, row: number): string => `${String(column)},${String(row)}`;

/**
 * Files `vertices` and `indices` by square. A triangle is filed in every
 * square its box overlaps, widened by a hundred-thousandth of the box's
 * longest side: {@link drawnTop} takes a point up to a millionth of a
 * triangle's height outside it as inside, and no further, so no triangle it
 * would have read is left out of the square the point is in.
 */
function filed(vertices: ArrayLike<number>, indices: ArrayLike<number>): FiledSurface {
  const cells = new Map<string, number[]>();
  const everywhere: number[] = [];
  for (let at = 0; at + 2 < indices.length; at += 3) {
    const xs: number[] = [];
    const zs: number[] = [];
    for (const corner of [at, at + 1, at + 2]) {
      const vertex = (indices[corner] as number) * 3;
      xs.push(vertices[vertex] as number);
      zs.push(vertices[vertex + 2] as number);
    }
    const [minX, maxX, minZ, maxZ] = [
      Math.min(...xs),
      Math.max(...xs),
      Math.min(...zs),
      Math.max(...zs),
    ];
    const margin = Math.max(maxX - minX, maxZ - minZ) * 1e-5 + 1e-9;
    if (![minX, maxX, minZ, maxZ, margin].every(Number.isFinite)) {
      everywhere.push(at);
      continue;
    }
    for (
      let column = Math.floor((minX - margin) / CELL_METRES);
      column <= Math.floor((maxX + margin) / CELL_METRES);
      column += 1
    ) {
      for (
        let row = Math.floor((minZ - margin) / CELL_METRES);
        row <= Math.floor((maxZ + margin) / CELL_METRES);
        row += 1
      ) {
        const key = cellKey(column, row);
        const filedHere = cells.get(key);
        if (filedHere === undefined) cells.set(key, [at]);
        else filedHere.push(at);
      }
    }
  }
  return { vertices, indices, cells, everywhere };
}

/**
 * Each frame's ground and water, filed when a case first reads a height off
 * it. A frame's buffers are lent (`frame-testing.ts`), so this is read only
 * while the frame is the last one built, as every case here reads a frame.
 */
const filedFrames = new WeakMap<
  ReturnType<typeof sceneFrame>,
  { readonly water: FiledSurface; readonly ground: FiledSurface }
>();

/**
 * The height of the highest triangle of `surface` over `(x, z)`, or `NaN`
 * where none is: what is drawn on top there.
 */
function drawnTop(surface: FiledSurface, x: number, z: number): number {
  const { vertices, indices } = surface;
  let top = Number.NaN;
  const near =
    surface.cells.get(cellKey(Math.floor(x / CELL_METRES), Math.floor(z / CELL_METRES))) ?? [];
  // In the order the triangles are drawn, as every triangle was read: only a
  // height that is not a number makes the order matter.
  const read =
    surface.everywhere.length === 0
      ? near
      : [...near, ...surface.everywhere].sort((first, second) => first - second);
  for (const at of read) {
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
  let surfaces = filedFrames.get(frame);
  if (surfaces === undefined) {
    surfaces = {
      water: filed(frame.water.surface.vertices, frame.water.surface.indices),
      ground: filed(frame.terrain.mesh.vertices, frame.terrain.mesh.indices),
    };
    filedFrames.set(frame, surfaces);
  }
  return {
    water: drawnTop(surfaces.water, x, z),
    ground: drawnTop(surfaces.ground, x, z),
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

  it('with a drain down each side, more pieces than the waterways’ bound, keeps each side’s nearest', () => {
    // The review's probe: the same drain on the right too, so 82 pieces for
    // 64 places. Cut in the order found, the right kept all 41 to 7.9 km and
    // the left lost everything past about 3.5 km.
    const both: WorldCorridor = {
      ...corridor,
      waterLines: [
        ...(corridor.waterLines ?? []),
        line('drain', [
          [100, DRAIN],
          [7_900, DRAIN],
        ]),
      ],
    };
    const found = waterways(LONG, scatterSeed(LONG), landClassMask(both));
    const pieces = found.lakes.filter((lake) => lake.channel === 'drain');
    expect(pieces).toHaveLength(MAXIMUM_WATERWAYS);
    const reach = (side: 1 | -1): number =>
      Math.max(...pieces.filter((lake) => lake.side === side).map((lake) => lake.to));
    // Each side reaches the same stretch, within one, and no further.
    expect(Math.abs(reach(1) - reach(-1))).toBeLessThanOrEqual(150);
    // Read back as a placement reads it: both sides wet in every stretch up to there.
    const kept = Math.min(reach(1), reach(-1));
    const stretches = rivers.slice(1).filter((at) => at - 75 < kept);
    expect(stretches.length).toBeGreaterThanOrEqual(MAXIMUM_WATERWAYS / 2 - 1);
    for (const lateral of [DRAIN, -DRAIN]) {
      expect(stretches.map((at) => onOpenWater(found, LONG, at - 75, lateral))).toEqual(
        stretches.map(() => true),
      );
    }
  });

  it('leaves invented lakes the room they had, and the channels theirs', () => {
    // A valley floor 40 km long first, which the map does not reach: more
    // invented lakes than the channels left room for before #4348. Then the
    // two drains and the rivers beside a level road the map covers, past it:
    // more pieces than the waterways' bound. Each keeps what it had, half.
    const VALLEY = 41_000;
    const route = northRoute(VALLEY + 8_000, (along) => {
      if (along <= 300) return 30;
      if (along <= 600) return 30 - ((along - 300) / 300) * 30;
      if (along <= 40_000) return 0;
      return Math.min(30, ((along - 40_000) / 300) * 30);
    });
    const unmapped = waterways(route, scatterSeed(route), NO_LAND_CLASS).lakes;
    expect(unmapped.length).toBeGreaterThan(MAXIMUM_WATERWAYS - MAXIMUM_CHANNELS);
    const routeOrigin = corridorOrigin(route);
    const beside = (
      kind: WaterLineFeature['kind'],
      pairs: readonly (readonly [number, number])[],
    ): WaterLineFeature => ({
      kind,
      line: ringBeside(
        route,
        routeOrigin,
        pairs.map(([along, lateral]) => [VALLEY + along, lateral] as const),
      ),
    });
    const [, mapStart] = besideRoad(route, routeOrigin, VALLEY - 100, 0);
    const mapped: WorldCorridor = {
      ...corridorOf([]),
      origin: routeOrigin,
      landUse: [],
      covered: (_x, z) => z >= mapStart,
      coveredBoxes: [{ minX: -3_000, maxX: 3_000, minZ: mapStart, maxZ: mapStart + 9_000 }],
      waterLines: [
        beside('drain', [
          [100, -DRAIN],
          [7_900, -DRAIN],
        ]),
        beside('drain', [
          [100, DRAIN],
          [7_900, DRAIN],
        ]),
        ...rivers.map((at) =>
          beside('river', [
            [at, -300],
            [at, 300],
          ]),
        ),
      ],
    };
    const lakes = waterways(route, scatterSeed(route), landClassMask(mapped)).lakes;
    const invented = lakes.filter((lake) => lake.channel === undefined);
    expect(invented).toHaveLength(MAXIMUM_WATERWAYS - MAXIMUM_CHANNELS);
    expect(invented.every((lake) => lake.to < VALLEY)).toBe(true);
    expect(lakes.filter((lake) => lake.channel === 'drain')).toHaveLength(MAXIMUM_CHANNELS);
  });
});

describe('a channel goes on past a crossing only as the same channel — #4348', () => {
  /**
   * A level road 6 km north. Short separate drains down its left side from
   * 100 m, each 60 m long and 100 m apart, use up `fill` of the
   * {@link MAXIMUM_CHANNELS} the route counts; then each case's lines from
   * 4 km, beside a river's line under the road at 4 402 m (its banks 4 372 to
   * 4 432 m). With 31 used, the drain reaching the bank is the last counted,
   * so whatever comes past the bank is drawn only if it is that drain's piece.
   */
  const ROAD = northRoute(6_000, () => 10);
  const ROAD_ORIGIN = corridorOrigin(ROAD);
  const RIVER = 4_402;
  const line = (
    kind: WaterLineFeature['kind'],
    lateral: number,
    from: number,
    to: number,
  ): WaterLineFeature => ({
    kind,
    line: ringBeside(ROAD, ROAD_ORIGIN, [
      [from, lateral],
      [to, lateral],
    ]),
  });
  const river = (at: number): WaterLineFeature => ({
    kind: 'river',
    line: ringBeside(ROAD, ROAD_ORIGIN, [
      [at, -300],
      [at, 300],
    ]),
  });
  /** The route's channels with `fill` short drains first, then `lines`. */
  function channelsWith(fill: number, lines: readonly WaterLineFeature[]): readonly Lake[] {
    const fillers = Array.from({ length: fill }, (_, index) =>
      line('drain', -DRAIN, 100 + index * 100, 160 + index * 100),
    );
    const corridor: WorldCorridor = {
      ...corridorOf([]),
      origin: ROAD_ORIGIN,
      landUse: [],
      waterLines: [...fillers, ...lines],
    };
    return waterways(ROAD, scatterSeed(ROAD), landClassMask(corridor)).lakes.filter(
      (lake) => lake.channel !== undefined,
    );
  }
  const before = (lakes: readonly Lake[]): readonly Lake[] =>
    lakes.filter((lake) => lake.from >= 3_900 && lake.to < RIVER);
  const past = (lakes: readonly Lake[]): readonly Lake[] =>
    lakes.filter((lake) => lake.from > RIVER);

  it('control: a drain on past the bank, the last one counted, keeps its far piece', () => {
    const lakes = channelsWith(MAXIMUM_CHANNELS - 1, [
      line('drain', -DRAIN, 4_000, 5_000),
      river(RIVER),
    ]);
    expect(before(lakes)).toHaveLength(1);
    expect(past(lakes)).toMatchObject([{ channel: 'drain', side: -1 }]);
  });

  it('counts afresh a drain past the bank 12 m further out, so the bound drops it', () => {
    // Its own line from inside the bank on, beyond CHANNEL_JUMP_METRES of the first.
    const lakes = channelsWith(MAXIMUM_CHANNELS - 1, [
      line('drain', -DRAIN, 4_000, 4_410),
      line('drain', -(DRAIN + 12), 4_395, 5_000),
      river(RIVER),
    ]);
    expect(before(lakes)).toHaveLength(1);
    expect(past(lakes)).toEqual([]);
  });

  it('counts afresh a ditch past the bank in the drain’s place, so the bound drops it', () => {
    const lakes = channelsWith(MAXIMUM_CHANNELS - 1, [
      line('drain', -DRAIN, 4_000, 4_410),
      line('ditch', -DRAIN, 4_395, 5_000),
      river(RIVER),
    ]);
    expect(before(lakes)).toHaveLength(1);
    expect(past(lakes)).toEqual([]);
  });

  it('carries nothing when the line on the bank is another kind', () => {
    // A ditch nearer the road from 5 m before the bank's top (the road's
    // samples are about 10 m apart, the last open one about 4 362 m) to its
    // middle: the drain's run ends on a ditch's bank, so the drain past it
    // is a new channel.
    const lakes = channelsWith(MAXIMUM_CHANNELS - 1, [
      line('drain', -DRAIN, 4_000, 5_000),
      line('ditch', -7, RIVER - CHANNEL_BANK_METRES - 5, RIVER),
      river(RIVER),
    ]);
    // The drain ran up to the last sample before the bank, not ended by the ditch earlier.
    expect(before(lakes)).toMatchObject([{ channel: 'drain' }]);
    expect(before(lakes)[0]?.to).toBeGreaterThan(RIVER - CHANNEL_BANK_METRES - 11);
    expect(past(lakes)).toEqual([]);
  });

  it('carries a drain on through a piece too short to draw between two banks', () => {
    // A second river 95 m on: between the banks only 4 432 to 4 467 m is open,
    // shorter than a channel is drawn; the piece past both is still the drain's.
    const lakes = channelsWith(MAXIMUM_CHANNELS - 1, [
      line('drain', -DRAIN, 4_000, 5_000),
      river(RIVER),
      river(RIVER + 95),
    ]);
    expect(before(lakes)).toHaveLength(1);
    expect(lakes.filter((lake) => lake.from > RIVER && lake.to < RIVER + 95)).toEqual([]);
    expect(lakes.filter((lake) => lake.from > RIVER + 95)).toMatchObject([
      { channel: 'drain', side: -1 },
    ]);
  });

  it('carries nothing from a drain past the bound: its piece past the bank is dropped too', () => {
    const lakes = channelsWith(MAXIMUM_CHANNELS, [
      line('drain', -DRAIN, 4_000, 5_000),
      river(RIVER),
    ]);
    expect(lakes).toHaveLength(MAXIMUM_CHANNELS);
    expect(before(lakes)).toEqual([]);
    expect(past(lakes)).toEqual([]);
  });
});
