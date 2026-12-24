// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3105: an open-world ride draws the map's real water, and its bridges as
 * decks over it.
 *
 * One synthetic block, every number this file's own and none a place: a
 * street ridden north, a river 60 m across that it crosses on a mapped
 * bridge, a second street beside it that crosses the same river on a bridge of
 * its own, a mapped tunnel further on, and ground with two valleys in it — one
 * 150 m short of the river and one more than a kilometre from it — so that the
 * view's own heights invent a stream at each (`waterways.ts`
 * §`findWaterways`).
 *
 * The tiles are planned as the worker plans them (`tile-planner.ts`
 * §`tilePlanWorkerCore`, and cloned as a transfer would), the mask is the one
 * the session hands the road (`water-mask.ts`), and what is asserted is read
 * off the frame the scene builds: the water's own triangles, the belt's
 * boxes, the side roads. Each case has a control with the change taken away.
 */

import {
  elevationAt,
  metres,
  RollingRoute,
  type RollingEdge,
  type RouteProfile,
} from '@onyourleft/domain';
import { graphOf, placeAt, streetThrough } from '@onyourleft/domain/rolling-testing';
import {
  columnAtLongitude,
  NO_ROAD_FIELDS,
  rowAtLatitude,
  type DecodedStreetFeature,
  type LandUseFeature,
  type StreetGrade,
  type TileId,
  type WaterLineFeature,
} from '@onyourleft/map-features';
import { beforeAll, describe, expect, it } from 'vitest';

import { NO_LAND_CLASS, type LandClassMask } from '../land-class';
import { HORIZON_SEGMENTS } from '../landform';
import { NEARBY_STREETS_PER_FRAME } from '../nearby-streets';
import {
  PORTAL_CLEAR_METRES,
  riddenSpanParts,
  riddenSpans,
  SPAN_MIN_METRES,
  SPAN_PIECE_METRES,
  SPAN_SAMPLE_METRES,
  type RiddenSpan,
} from '../mapped-spans';
import { standingOnSideRoads } from '../parapet-mouths-testing';
import type { SceneFrame } from '../port';
import { REALISTIC_STRUCTURE_ITEMS } from '../realistic-budget';
import { scatterSeed } from '../scatter';
import { sceneFrame } from '../scene';
import { atStartLine } from '../simulation';
import {
  corridorOrigin,
  drawnRoadPosition,
  drawProfileIn,
  roadCorridor,
  localGroundPosition,
  ROAD_WIDTH_METRES,
} from '../terrain';
import {
  BRIDGE_CLEARANCE_METRES,
  BRIDGE_HALF_SPAN_METRES,
  MAXIMUM_BRIDGE_PARTS,
  PARAPET_HEIGHT_METRES,
  PARAPET_THICKNESS_METRES,
  PIER_SPACING_METRES,
  PIER_WIDTH_METRES,
  STREAM_HALF_WIDTH_METRES,
  WATER_UNDER_ROAD_MAX_METRES,
  inWater,
  onOpenWater,
  waterNearRoute,
  waterShaping,
  waterways,
  type BridgePart,
} from '../waterways';
import type { WorldCorridor } from '../world-data/corridor';
import { OpenWorldRoad } from './road';
import { openWorldStreetCorridor } from './street-corridor';
import {
  TILE_LAND_CELL_METRES,
  tilePlanBuffers,
  type TileBlockFeatures,
  type TilePlan,
} from './tile-plan';
import { tilePlanWorkerCore } from './tile-planner';
import { REAL_WATER_BUFFER_METRES, WATER_BUFFER_CELL_METRES, WaterMaskKeeper } from './water-mask';

const FRAME = { latitude: 40, longitude: -105, elevation: 0 };
/** Where the ridden street starts, metres north of the frame's origin. */
const START_NORTH = -1_300;
/** The junction the ridden street ends at. */
const JUNCTION_NORTH = 900;
/** The river's banks, metres north. */
const RIVER = { south: 300, north: 360 };
/** The mapped bridge: over the river and 50 m of the land either side of it. */
const BRIDGE = { south: 250, north: 410 };
/** The mapped tunnel. */
const TUNNEL = { south: 500, north: 580 };
/** The second street, metres east of the ridden one. */
const SIDE_EAST = 120;
/** The valley beside the river, and the one far from it. */
const NEAR_VALLEY = 150;
const FAR_VALLEY = -900;

/** Two valleys, each a floor the road climbs 15 m out of within 300 m either way. */
const valleys = (_east: number, north: number): number =>
  Math.min(15, 0.05 * Math.min(Math.abs(north - NEAR_VALLEY), Math.abs(north - FAR_VALLEY)));

const local = (east: number, north: number) => localGroundPosition(FRAME, placeAt(east, north));

function edge(id: string, from: string, to: string, stops: [number, number][]): RollingEdge {
  return { id, from, to, points: streetThrough(stops, valleys), roadClass: 1 };
}

function rolling(): RollingRoute {
  // A stop every 50 m: a synthetic street takes its heights at its stops.
  const stops: [number, number][] = [];
  for (let north = START_NORTH; north <= JUNCTION_NORTH; north += 50) stops.push([0, north]);
  const start = edge('s', 'start', 'j', stops);
  return new RollingRoute(
    graphOf([
      start,
      edge('n', 'j', 'north', [
        [0, JUNCTION_NORTH],
        [0, JUNCTION_NORTH + 800],
      ]),
      edge('e', 'j', 'east', [
        [0, JUNCTION_NORTH],
        [800, JUNCTION_NORTH],
      ]),
      edge('w', 'j', 'west', [
        [0, JUNCTION_NORTH],
        [-800, JUNCTION_NORTH],
      ]),
    ]),
    start,
  );
}

function street(stops: [number, number][], grade: StreetGrade = 'ground'): DecodedStreetFeature {
  return {
    ...NO_ROAD_FIELDS,
    kind: 'minor_road',
    kindDetail: 'residential',
    grade,
    line: Float32Array.from(stops.flatMap(([e, n]) => [local(e, n).x, local(e, n).z])),
  };
}

const tileOf = (east: number, north: number): TileId => {
  const at = placeAt(east, north);
  return {
    z: 15,
    x: Math.floor(columnAtLongitude(at.longitude)),
    y: Math.floor(rowAtLatitude(at.latitude)),
  };
};

/** Every tile under the fixture, each once. */
function tilesUnder(): TileId[] {
  const tiles = new Map<string, TileId>();
  for (let east = -600; east <= 600; east += 200) {
    for (let north = START_NORTH - 100; north <= JUNCTION_NORTH + 900; north += 200) {
      const tile = tileOf(east, north);
      tiles.set(`${String(tile.x)}/${String(tile.y)}`, tile);
    }
  }
  return [...tiles.values()];
}

interface Fixture {
  /** How the second street's stretch over the river is graded. */
  readonly sideGrade?: StreetGrade;
  /** The river's north bank, for a wider river; and its bridge's end. */
  readonly riverNorth?: number;
  /** No water polygon and no water line: the map with no river on it. */
  readonly dry?: boolean;
  /** #4821: more streets on the ground, each as its places east and north. */
  readonly more?: readonly [number, number][][];
}

function blockOf(fixture: Fixture = {}): TileBlockFeatures {
  const riverNorth = fixture.riverNorth ?? RIVER.north;
  const bridgeNorth = riverNorth + (BRIDGE.north - RIVER.north);
  const shift = riverNorth - RIVER.north;
  const streets: DecodedStreetFeature[] = [
    street([
      [0, START_NORTH],
      [0, BRIDGE.south],
    ]),
    street(
      [
        [0, BRIDGE.south],
        [0, bridgeNorth],
      ],
      'bridge',
    ),
    street([
      [0, bridgeNorth],
      [0, TUNNEL.south + shift],
    ]),
    street(
      [
        [0, TUNNEL.south + shift],
        [0, TUNNEL.north + shift],
      ],
      'tunnel',
    ),
    street([
      [0, TUNNEL.north + shift],
      [0, JUNCTION_NORTH + 800],
    ]),
    street([
      [SIDE_EAST, -200],
      [SIDE_EAST, BRIDGE.south],
    ]),
    street(
      [
        [SIDE_EAST, BRIDGE.south],
        [SIDE_EAST, bridgeNorth],
      ],
      fixture.sideGrade ?? 'bridge',
    ),
    street([
      [SIDE_EAST, bridgeNorth],
      [SIDE_EAST, 800],
    ]),
    ...(fixture.more ?? []).map((stops) => street(stops)),
  ];
  const corners = [
    local(-600, RIVER.south),
    local(600, RIVER.south),
    local(600, riverNorth),
    local(-600, riverNorth),
  ];
  const river: LandUseFeature = {
    layer: 'water',
    kind: 'river',
    rings: [Float32Array.from(corners.flatMap((corner) => [corner.x, corner.z]))],
  };
  const middle = (RIVER.south + riverNorth) / 2;
  const line: WaterLineFeature = {
    kind: 'river',
    line: Float32Array.from(
      [local(-600, middle), local(600, middle)].flatMap((point) => [point.x, point.z]),
    ),
  };
  return {
    buildings: [],
    landUse: fixture.dry === true ? [] : [river],
    waterLines: fixture.dry === true ? [] : [line],
    tiles: tilesUnder().map((tile, index) => ({ tile, streets: index === 0 ? streets : [] })),
  };
}

/**
 * The block's tiles — all of them, or `only` those — planned as the worker
 * plans each and cloned as a transfer is.
 */
function plansOf(block: TileBlockFeatures, only?: readonly TileId[]): TilePlan[] {
  const core = tilePlanWorkerCore();
  core.handle({ kind: 'frame', frame: FRAME });
  core.handle({ kind: 'hold', block: 'b', features: block });
  const asked = block.tiles.filter(
    ({ tile }) => only?.some((each) => each.x === tile.x && each.y === tile.y) ?? true,
  );
  return asked.map(({ tile }, id) => {
    const answer = core.handle({ kind: 'plan', id, block: 'b', tile, detail: 'full' });
    if (answer?.reply.kind !== 'plan') throw new Error('a tile was not planned');
    return structuredClone(answer.reply.plan, { transfer: answer.transfer });
  });
}

interface World {
  readonly block: TileBlockFeatures;
  readonly plans: readonly TilePlan[];
  readonly corridor: WorldCorridor;
  readonly land: LandClassMask | undefined;
  readonly profile: RouteProfile;
}

function worldOf(fixture: Fixture = {}): World {
  const block = blockOf(fixture);
  const plans = plansOf(block);
  const corridor = openWorldStreetCorridor(FRAME, [block]);
  const land = new WaterMaskKeeper().of(plans);
  const road = new OpenWorldRoad(rolling(), {
    frame: FRAME,
    streets: () => corridor,
    water: () => land,
  });
  return { block, plans, corridor, land, profile: road.view.profile };
}

/** The view's distance of a place `north` on the ridden street. */
const alongOf = (north: number): number => north - START_NORTH;

/** What a test reads of a frame, copied out: the water's buffers are lent (`waterways.ts`). */
interface Seen {
  /** Every water vertex drawn, `x, y, z`. */
  readonly water: readonly (readonly [number, number, number])[];
  readonly waterTriangles: number;
  readonly bridges: readonly BridgePart[];
  readonly sideRoads: SceneFrame['sideRoads'];
}

/** The frame of a rider at `north` on the ridden street. */
function frameOf(
  world: World,
  north: number,
  land: LandClassMask | undefined = world.land,
): SceneFrame {
  const { profile } = world;
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(alongOf(north)) } },
    worldCorridor: world.corridor,
    landClass: land,
    structureItems: REALISTIC_STRUCTURE_ITEMS,
  });
}

function see(world: World, north: number, land: LandClassMask | undefined = world.land): Seen {
  const frame = frameOf(world, north, land);
  const { vertices, indices } = frame.water.surface;
  const used = new Set<number>(indices);
  return {
    water: [...used].map((vertex) => [
      vertices[vertex * 3] as number,
      vertices[vertex * 3 + 1] as number,
      vertices[vertex * 3 + 2] as number,
    ]),
    waterTriangles: indices.length / 3,
    bridges: [...frame.water.bridges],
    sideRoads: frame.sideRoads,
  };
}

/** The frame's `x` (metres WEST) and `z` (north) of a place. */
const xOf = (east: number): number => local(east, 0).x;
const zOf = (north: number): number => local(0, north).z;

const stone = (parts: readonly BridgePart[]): BridgePart[] =>
  parts.filter((part) => part.finish === undefined);
const parapets = (parts: readonly BridgePart[]): BridgePart[] =>
  stone(parts).filter((part) => part.width === PARAPET_THICKNESS_METRES);
const northOf = (part: { z: number }): number => part.z - zOf(0);
const between = (value: number, from: number, to: number): boolean => value >= from && value <= to;
/** Each place, every 4 m from `from` to `to` north, that none of `parts` reaches along the road. */
function gaps(parts: readonly BridgePart[], from: number, to: number): number[] {
  const open: number[] = [];
  for (let north = from; north <= to; north += 4) {
    if (!parts.some((part) => Math.abs(northOf(part) - north) <= part.length / 2 + 0.5)) {
      open.push(north);
    }
  }
  return open;
}

let world: World;
let wide: World;
let dry: World;
let groundSide: World;

beforeAll(() => {
  world = worldOf();
  wide = worldOf({ riverNorth: RIVER.south + 250 });
  dry = worldOf({ dry: true });
  groundSide = worldOf({ sideGrade: 'ground' });
});

describe('the tiles hold the real water — #3105', () => {
  it('plans the river’s water line in each tile it crosses, carries it across a transfer, and reads it once', () => {
    const holders = world.plans.filter((plan) => plan.water.count > 0);
    // The line runs 600 m either side of the street, across the tile the street
    // is in and the one east of it, and through no other.
    const crossed = [tileOf(0, 330), tileOf(600, 330)];
    expect(crossed[0]).not.toStrictEqual(crossed[1]);
    expect(holders.map((plan) => [plan.tile.x, plan.tile.y]).sort()).toStrictEqual(
      crossed.map((tile) => [tile.x, tile.y]).sort(),
    );
    for (const holder of holders) {
      expect(holder.water.lines).toHaveLength(4);
      // The line is the block's own, float for float.
      expect([...holder.water.lines]).toStrictEqual([...(world.block.waterLines?.[0]?.line ?? [])]);
      // And its buffers are among the ones a worker transfers.
      const buffers = tilePlanBuffers(holder);
      for (const array of [holder.water.kinds, holder.water.lineStarts, holder.water.lines]) {
        expect(buffers).toContain(array.buffer);
      }
    }
    // Two tiles hold it and the mask reads it once.
    expect(world.land?.waterLines).toHaveLength(1);
  });

  it('holds a stream with no polygon in the route’s tile alone, whichever tile its line starts in', () => {
    // A stream the map draws as a line and nothing else, across the street at
    // the river's place. Its line starts in the tile east of the street's and
    // ends in the one west of it, so no vertex of it is in the street's tile:
    // the copy a tile is handed of a line that enters from a neighbour.
    const ends = [local(600, 330), local(-700, 330)];
    const stream: WaterLineFeature = {
      kind: 'stream',
      line: Float32Array.from(ends.flatMap((point) => [point.x, point.z])),
    };
    const routeTile = tileOf(0, 330);
    for (const [east] of [[600], [-700]] as const) {
      expect(tileOf(east, 330)).not.toStrictEqual(routeTile);
    }
    const block = { ...blockOf({ dry: true }), waterLines: [stream] };
    // Only the tile the route crosses is planned, as `tiles-ahead.ts` asks.
    const [plan, ...others] = plansOf(block, [routeTile]);
    expect(others).toStrictEqual([]);
    expect(plan?.water.count).toBe(1);
    expect(plan?.land.classes.includes(1)).toBe(false);
    const land = new WaterMaskKeeper().of(plan === undefined ? [] : [plan]);
    expect(land).toBeDefined();
    if (land === undefined) return;
    expect(land.waterLines.map((line) => line.kind)).toStrictEqual(['stream']);
    // The stream is a crossing of the road, where the map draws it.
    const profile = dry.profile;
    const norths = waterways(profile, scatterSeed(profile), land).crossings.map(
      (crossing) => crossing.distance + START_NORTH,
    );
    expect(norths.filter((north) => Math.abs(north - 330) < 10)).toHaveLength(1);
    // And its buffer keeps the near valley's invented stream off it.
    const at = local(0, 330);
    expect(land.covered(at.x, at.z)).toBe(true);
    expect(norths.some((north) => Math.abs(north - NEAR_VALLEY) < 20)).toBe(false);
    // Control: the tile with no stream through it holds none, and is no mask.
    const south = tileOf(0, START_NORTH);
    expect(south).not.toStrictEqual(routeTile);
    const [dryPlan] = plansOf(block, [south]);
    expect(dryPlan?.water.count).toBe(0);
    expect(new WaterMaskKeeper().of(dryPlan === undefined ? [] : [dryPlan])).toBeUndefined();
  });

  it('holds a line that cuts a tile’s corner, and not one that passes the corner by', () => {
    const routeTile = tileOf(0, 330);
    const [bare] = plansOf(blockOf({ dry: true }), [routeTile]);
    if (bare === undefined) throw new Error('the tile was not planned');
    const { minX, minZ } = bare.box;
    const held = (ends: [number, number, number, number]): number | undefined =>
      plansOf(
        {
          ...blockOf({ dry: true }),
          waterLines: [{ kind: 'stream', line: Float32Array.from(ends) }],
        },
        [routeTile],
      )[0]?.water.count;
    // Across the corner, 100 m into the tile on each edge: neither end in the tile.
    expect(held([minX - 100, minZ + 200, minX + 200, minZ - 100])).toBe(1);
    // The same slope 300 m further out: the line's box overlaps the tile's, the line misses it.
    expect(held([minX - 200, minZ + 100, minX + 100, minZ - 200])).toBe(0);
    // A coordinate that is no number is no stretch of a line.
    expect(held([minX - 100, minZ + 200, Number.NaN, minZ - 100])).toBe(0);
  });

  it('answers water on the river, nothing else anywhere, and covered only in the river’s buffer', () => {
    const land = world.land;
    expect(land).toBeDefined();
    if (land === undefined) return;
    const onRiver = local(0, 330);
    expect(land.classAt(onRiver.x, onRiver.z)).toBe('water');
    expect(land.wetlandAt(onRiver.x, onRiver.z)).toBe(false);
    // Off the river the mask says nothing, whatever the tile's land holds.
    for (const north of [0, 200, 500, 1_000]) {
      const at = local(40, north);
      expect(land.classAt(at.x, at.z)).toBe('unknown');
    }
    expect(land.waterLines.map((line) => line.kind)).toStrictEqual(['river']);
    expect(land.bytes).toBeGreaterThan(0);
    // The buffer: within 200 m of a bank, and not a buffer and two cells past it.
    for (const north of [RIVER.south - 150, RIVER.north + 150, 330]) {
      const at = local(0, north);
      expect(land.covered(at.x, at.z)).toBe(true);
    }
    const past = REAL_WATER_BUFFER_METRES + 2 * WATER_BUFFER_CELL_METRES;
    for (const north of [RIVER.south - past, RIVER.north + past, FAR_VALLEY]) {
      const at = local(0, north);
      expect(land.covered(at.x, at.z)).toBe(false);
    }
  });

  it('marks a mapped wetland as wetland, and cuts no crossing through it', () => {
    const corners = [local(-600, 300), local(600, 300), local(600, 360), local(-600, 360)];
    const marsh: LandUseFeature = {
      layer: 'landuse',
      kind: 'wetland',
      rings: [Float32Array.from(corners.flatMap((corner) => [corner.x, corner.z]))],
    };
    const land = new WaterMaskKeeper().of(plansOf({ ...blockOf({ dry: true }), landUse: [marsh] }));
    expect(land).toBeDefined();
    if (land === undefined) return;
    const at = local(0, 330);
    expect(land.classAt(at.x, at.z)).toBe('water');
    expect(land.wetlandAt(at.x, at.z)).toBe(true);
    // Wet ground, not a river: the road is not bridged over it.
    const profile = dry.profile;
    expect(
      waterways(profile, scatterSeed(profile), land).crossings.filter(
        (crossing) => crossing.halfWidth !== undefined,
      ),
    ).toStrictEqual([]);
    // Control: the same polygon as open water is a crossing.
    const open = new WaterMaskKeeper().of(
      plansOf({
        ...blockOf({ dry: true }),
        landUse: [{ ...marsh, layer: 'water', kind: 'river' }],
      }),
    );
    expect(
      waterways(profile, scatterSeed(profile), open ?? NO_LAND_CLASS).crossings.filter(
        (crossing) => crossing.halfWidth !== undefined,
      ),
    ).toHaveLength(1);
  });

  /** The crossings of the dry world's road widened to the open water of `bands`, each a river across it. */
  const riversOver = (bands: readonly (readonly [number, number])[]) => {
    const landUse = bands.map(([south, north]): LandUseFeature => {
      const corners = [
        local(-600, south),
        local(600, south),
        local(600, north),
        local(-600, north),
      ];
      return {
        layer: 'water',
        kind: 'river',
        rings: [Float32Array.from(corners.flatMap((corner) => [corner.x, corner.z]))],
      };
    });
    const land = new WaterMaskKeeper().of(plansOf({ ...blockOf({ dry: true }), landUse }));
    const profile = dry.profile;
    return waterways(profile, scatterSeed(profile), land ?? NO_LAND_CLASS).crossings.filter(
      (crossing) => crossing.halfWidth !== undefined,
    );
  };

  it('makes a river with an island in it one crossing, and two rivers apart two', () => {
    // Two channels of 30 m with 30 m of land between them: one river, bank to far bank.
    const island = riversOver([
      [300, 330],
      [360, 390],
    ]);
    expect(island).toHaveLength(1);
    expect(Math.abs((island[0]?.distance ?? 0) + START_NORTH - 345)).toBeLessThan(10);
    expect(island[0]?.halfWidth).toBeGreaterThan(40);
    // Control: the same two channels 200 m apart are two rivers.
    expect(
      riversOver([
        [300, 330],
        [530, 560],
      ]),
    ).toHaveLength(2);
  });

  it('leaves water wider than a lake’s least length to the lakes', () => {
    expect(riversOver([[300, 300 + WATER_UNDER_ROAD_MAX_METRES + 100]])).toStrictEqual([]);
    // Control: a river 100 m under the cap is a crossing.
    expect(riversOver([[300, 300 + WATER_UNDER_ROAD_MAX_METRES - 100]])).toHaveLength(1);
  });

  it('leaves water under the centre line and on one side of the road to the lakes', () => {
    // A shore the map draws a few metres over the road: water from 600 m west to 2 m east of it.
    const corners = [local(-600, 300), local(2, 300), local(2, 360), local(-600, 360)];
    const shore: LandUseFeature = {
      layer: 'water',
      kind: 'ocean',
      rings: [Float32Array.from(corners.flatMap((corner) => [corner.x, corner.z]))],
    };
    const land = new WaterMaskKeeper().of(plansOf({ ...blockOf({ dry: true }), landUse: [shore] }));
    expect(land).toBeDefined();
    if (land === undefined) return;
    // Control: the mask does hold water under the centre line there.
    expect(land.classAt(local(0, 330).x, local(0, 330).z)).toBe('water');
    expect(land.classAt(local(12, 330).x, local(12, 330).z)).toBe('unknown');
    const profile = dry.profile;
    expect(
      waterways(profile, scatterSeed(profile), land).crossings.filter(
        (crossing) => crossing.halfWidth !== undefined,
      ),
    ).toStrictEqual([]);
  });

  it('is no mask at all where no tile holds water', () => {
    expect(dry.land).toBeUndefined();
    expect(new WaterMaskKeeper().of([])).toBeUndefined();
  });

  it('keeps one mask until a tile that holds water is planned or let go', () => {
    const keeper = new WaterMaskKeeper();
    const wet = world.plans.filter((plan) => plan.water.count > 0 || plan.land.classes.includes(1));
    const parched = world.plans.filter((plan) => !wet.includes(plan));
    expect(wet.length).toBeGreaterThan(0);
    expect(parched.length).toBeGreaterThan(0);
    expect(keeper.of(parched)).toBeUndefined();
    const first = keeper.of([...parched, ...wet]);
    expect(first).toBeDefined();
    // A tile with no water planned or let go: the same object.
    expect(keeper.of(wet)).toBe(first);
    expect(keeper.of([...wet].reverse())).toBe(first);
    // A tile that holds water let go: another mask, or none.
    const fewer = keeper.of(wet.slice(1));
    expect(fewer).not.toBe(first);
    expect(keeper.of([])).toBeUndefined();
  });
});

describe('an open-world ride draws a real river and the bridge over it — #3105', () => {
  it('rides the fixture’s street where the fixture says it is', () => {
    const origin = corridorOrigin(world.profile);
    for (const north of [BRIDGE.south, 330, TUNNEL.north]) {
      const at = drawnRoadPosition(world.profile, origin, alongOf(north));
      expect(Math.abs(at.x - xOf(0))).toBeLessThan(0.5);
      expect(Math.abs(at.z - zOf(north))).toBeLessThan(0.5);
    }
  });

  it('makes the river one crossing as wide as its water, and no invented stream in its buffer', () => {
    const { profile, land } = world;
    if (land === undefined) throw new Error('no water mask');
    const seed = scatterSeed(profile);
    // Control: with no map, the view's own heights invent a stream at each valley.
    const invented = waterways(profile, seed, NO_LAND_CLASS).crossings;
    const inventedNorths = invented.map((crossing) => crossing.distance + START_NORTH);
    expect(inventedNorths.some((north) => Math.abs(north - NEAR_VALLEY) < 20)).toBe(true);
    expect(inventedNorths.some((north) => Math.abs(north - FAR_VALLEY) < 20)).toBe(true);
    expect(invented.every((crossing) => crossing.halfWidth === undefined)).toBe(true);

    const mapped = waterways(profile, seed, land).crossings;
    const norths = mapped.map((crossing) => crossing.distance + START_NORTH);
    // The river: one crossing, at its middle, half as wide as its water.
    const rivers = mapped.filter((crossing) => crossing.halfWidth !== undefined);
    expect(rivers).toHaveLength(1);
    const [river] = rivers as [(typeof mapped)[number]];
    expect(Math.abs(river.distance + START_NORTH - 330)).toBeLessThan(10);
    expect(river.halfWidth).toBeGreaterThan(20);
    expect(river.halfWidth).toBeLessThan(45);
    // No invented stream within the river's buffer: the near valley's is gone.
    for (const north of norths) {
      const realRiver = Math.abs(north - 330) < 10;
      const inBuffer = between(
        north,
        RIVER.south - REAL_WATER_BUFFER_METRES,
        RIVER.north + REAL_WATER_BUFFER_METRES,
      );
      expect(realRiver || !inBuffer).toBe(true);
    }
    // The far valley's, a kilometre from any real water, is the ride's as before.
    expect(norths.some((north) => Math.abs(north - FAR_VALLEY) < 20)).toBe(true);
  });

  it('draws the river’s water under the road, bank to bank, where none was drawn', () => {
    const origin = corridorOrigin(world.profile);
    const roadY = (north: number): number =>
      drawnRoadHeight(world.profile, alongOf(north)) - origin.elevation;
    const seen = see(world, 200);
    const inRiver = seen.water.filter(
      ([x, , z]) => Math.abs(x - xOf(0)) < 30 && between(z - zOf(0), RIVER.south, RIVER.north),
    );
    expect(inRiver.length).toBeGreaterThan(0);
    // Below the deck: the water lies a bridge's clearance under the road.
    for (const [, y] of inRiver) {
      expect(y).toBeLessThan(roadY(330) - BRIDGE_CLEARANCE_METRES + 0.5);
    }
    // Bank to bank: water reaches both banks, as a stream's eight metres would not.
    const drawnNorths = seen.water
      .filter(([x]) => Math.abs(x - xOf(0)) < 30)
      .map(([, , z]) => z - zOf(0));
    expect(Math.min(...drawnNorths)).toBeLessThanOrEqual(RIVER.south);
    expect(Math.max(...drawnNorths)).toBeGreaterThanOrEqual(RIVER.north);
    // Control: the same frame with no water mask draws no water on the river.
    const bare = see(world, 200, NO_LAND_CLASS);
    expect(
      bare.water.filter(([, , z]) => between(z - zOf(0), RIVER.south, RIVER.north)),
    ).toStrictEqual([]);
  });

  it('draws the ridden road over it as a bridge deck: parapets along the whole mapped span', () => {
    const seen = see(world, 200);
    const beside = parapets(seen.bridges).filter(
      (part) => Math.abs(Math.abs(part.x - xOf(0)) - ROAD_WIDTH_METRES / 2) < 1,
    );
    // Both edges of the road, and from one end of the mapped bridge to the other.
    for (const side of [1, -1]) {
      const edgeParts = beside.filter((part) => Math.sign(part.x - xOf(0)) === side);
      const reach = edgeParts.flatMap((part) => [
        northOf(part) - part.length / 2,
        northOf(part) + part.length / 2,
      ]);
      expect(Math.min(...reach)).toBeLessThanOrEqual(BRIDGE.south + SPAN_SAMPLE_METRES);
      expect(Math.max(...reach)).toBeGreaterThanOrEqual(BRIDGE.north - SPAN_SAMPLE_METRES);
      // With no gap: the river's own bridge in the middle, the mapped span's either end.
      expect(
        gaps(edgeParts, BRIDGE.south + SPAN_SAMPLE_METRES, BRIDGE.north - SPAN_SAMPLE_METRES),
      ).toStrictEqual([]);
    }
    // A slab under the deck over the water: a box as wide as the road and its parapets.
    const slabs = stone(seen.bridges).filter(
      (part) =>
        Math.abs(part.width - (ROAD_WIDTH_METRES + PARAPET_THICKNESS_METRES * 2)) < 1e-6 &&
        between(northOf(part), RIVER.south, RIVER.north),
    );
    expect(slabs.length).toBeGreaterThan(0);
    // Control: no mask and no mapped bridge on the corridor, and nothing stands at the river.
    const flatCorridor: World = {
      ...world,
      corridor: openWorldStreetCorridor(FRAME, [
        { ...world.block, tiles: world.block.tiles.map((each) => ({ ...each, streets: [] })) },
      ]),
    };
    const bare = see(flatCorridor, 200, NO_LAND_CLASS);
    expect(
      bare.bridges.filter((part) => between(northOf(part), BRIDGE.south, BRIDGE.north)),
    ).toStrictEqual([]);
  });

  it('finds the ridden road’s mapped bridge and tunnel as spans of the view', () => {
    const spans = riddenSpans(world.corridor, world.profile, corridorOrigin(world.profile));
    const norths = spans.map((span) => ({
      grade: span.grade,
      from: span.from + START_NORTH,
      to: span.to + START_NORTH,
    }));
    const near = (span: (typeof norths)[number], stretch: { south: number; north: number }) =>
      Math.abs(span.from - stretch.south) <= SPAN_SAMPLE_METRES &&
      Math.abs(span.to - stretch.north) <= SPAN_SAMPLE_METRES;
    expect(norths.filter((span) => span.grade === 'bridge')).toHaveLength(1);
    expect(norths.filter((span) => span.grade === 'tunnel')).toHaveLength(1);
    expect(near(norths.find((span) => span.grade === 'bridge') as never, BRIDGE)).toBe(true);
    expect(near(norths.find((span) => span.grade === 'tunnel') as never, TUNNEL)).toBe(true);
    // The second street's bridge, 120 m off and parallel, is not the road's.
    const sideOnly: RiddenSpan[] = [
      ...riddenSpans(
        openWorldStreetCorridor(FRAME, [
          {
            ...world.block,
            tiles: world.block.tiles.map((each, index) => ({
              ...each,
              streets:
                index === 0
                  ? [
                      street(
                        [
                          [SIDE_EAST, BRIDGE.south],
                          [SIDE_EAST, BRIDGE.north],
                        ],
                        'bridge',
                      ),
                      // And a bridge that crosses the road at 45° is an overpass, not the
                      // road: it is within the tolerance of the road for 11 m of it.
                      street(
                        [
                          [-100, 0],
                          [100, 200],
                        ],
                        'bridge',
                      ),
                    ]
                  : [],
            })),
          },
        ]),
        world.profile,
        corridorOrigin(world.profile),
      ),
    ];
    expect(sideOnly).toStrictEqual([]);
  });

  it('takes no stretch shorter than a span’s least length for a bridge', () => {
    const spansOf = (length: number): readonly RiddenSpan[] =>
      riddenSpans(
        openWorldStreetCorridor(FRAME, [
          {
            ...world.block,
            tiles: world.block.tiles.map((each, index) => ({
              ...each,
              streets:
                index === 0
                  ? [
                      street(
                        [
                          [0, 0],
                          [0, length],
                        ],
                        'bridge',
                      ),
                    ]
                  : [],
            })),
          },
        ]),
        world.profile,
        corridorOrigin(world.profile),
      );
    // One sample short of the least: a culvert's worth of bridge tag.
    expect(spansOf(SPAN_MIN_METRES - SPAN_SAMPLE_METRES)).toStrictEqual([]);
    // Control: the same street three times the least is a span.
    expect(spansOf(SPAN_MIN_METRES * 3)).toHaveLength(1);
  });

  it('spends a short budget on the parapets nearest the rider', () => {
    const { profile } = world;
    const origin = corridorOrigin(profile);
    // The rider 20 m short of the mapped bridge's far end, and the bridge alone: no water.
    const rider = alongOf(BRIDGE.north - 20);
    // A corridor that reaches back over the whole span, so every piece is in it.
    const corridor = roadCorridor(profile, origin, rider, { behindMetres: 200 });
    const span: RiddenSpan = {
      from: alongOf(BRIDGE.south),
      to: alongOf(BRIDGE.north),
      grade: 'bridge',
    };
    const none = { crossings: [], lakes: [] };
    const all = riddenSpanParts(profile, origin, corridor, [span], none, rider, 1_000);
    // Control: with room for them all, parapets stand at the span's near end too.
    expect(all.some((part) => northOf(part) < BRIDGE.south + 2 * SPAN_PIECE_METRES)).toBe(true);
    const room = 2;
    expect(all.length).toBeGreaterThan(room);
    const few = riddenSpanParts(profile, origin, corridor, [span], none, rider, room);
    expect(few.length).toBeGreaterThan(0);
    expect(few.length).toBeLessThanOrEqual(room);
    for (const part of few) {
      expect(Math.abs(northOf(part) - (BRIDGE.north - 20))).toBeLessThanOrEqual(SPAN_PIECE_METRES);
    }
  });

  it('draws a portal at each mouth of the ridden road’s tunnel', () => {
    const seen = see(world, TUNNEL.south - 80);
    const concrete = seen.bridges.filter((part) => part.finish === 'concrete');
    for (const mouth of [TUNNEL.south, TUNNEL.north]) {
      const at = concrete.filter((part) => Math.abs(northOf(part) - mouth) <= SPAN_SAMPLE_METRES);
      // Two jambs clear of the carriageway and a lintel over it.
      const jambs = at.filter((part) => part.height === PORTAL_CLEAR_METRES);
      expect(jambs).toHaveLength(2);
      for (const jamb of jambs) {
        expect(Math.abs(jamb.x - xOf(0)) - jamb.width / 2).toBeGreaterThanOrEqual(
          ROAD_WIDTH_METRES / 2,
        );
      }
      const lintels = at.filter((part) => part.height !== PORTAL_CLEAR_METRES);
      expect(lintels).toHaveLength(1);
      const [lintel] = lintels as [BridgePart];
      const roadY = drawnRoadHeight(world.profile, alongOf(mouth));
      expect(lintel.y - lintel.height / 2 - roadY).toBeCloseTo(PORTAL_CLEAR_METRES, 3);
      expect(lintel.width).toBeGreaterThan(ROAD_WIDTH_METRES);
    }
  });
});

describe('a side street on a bridge is drawn as a deck, not dropped — #3105', () => {
  /** The side roads' drawn segments on the second street between the river's banks. */
  const overRiver = (seen: Seen): number =>
    seen.sideRoads.flatMap((road) => {
      const found: number[] = [];
      for (let at = 0; at + 3 < road.segments.length; at += 4) {
        const x = ((road.segments[at] as number) + (road.segments[at + 2] as number)) / 2;
        const z = ((road.segments[at + 1] as number) + (road.segments[at + 3] as number)) / 2;
        if (Math.abs(x - xOf(SIDE_EAST)) < 1 && between(z - zOf(0), RIVER.south, RIVER.north)) {
          found.push(z);
        }
      }
      return found;
    }).length;

  it('draws the bridge’s road across the river, with a parapet along each edge', () => {
    const seen = see(world, 200);
    // 60 m of river at 4 m a station: the deck is whole across it.
    expect(overRiver(seen)).toBeGreaterThanOrEqual(12);
    const decks = seen.sideRoads.filter((road) => road.deck === true);
    expect(decks.length).toBeGreaterThan(0);
    for (const deck of decks) expect(deck.mesh.indices.length).toBeGreaterThan(0);
    // A parapet along each edge, between the banks.
    const beside = parapets(seen.bridges).filter(
      (part) =>
        Math.abs(part.x - xOf(SIDE_EAST)) < 6 && between(northOf(part), RIVER.south, RIVER.north),
    );
    expect(beside.some((part) => part.x > xOf(SIDE_EAST))).toBe(true);
    expect(beside.some((part) => part.x < xOf(SIDE_EAST))).toBe(true);
    // And every deck is at the level of the road it is drawn beside, over the water too.
    const river = waterways(
      world.profile,
      scatterSeed(world.profile),
      world.land ?? NO_LAND_CLASS,
    ).crossings.find((crossing) => crossing.halfWidth !== undefined);
    expect(river).toBeDefined();
    let overWater = 0;
    for (const deck of decks) {
      const { positions } = deck.mesh;
      for (let at = 0; at + 2 < positions.length; at += 3) {
        const north = (positions[at + 2] as number) - zOf(0);
        const height = positions[at + 1] as number;
        const road = elevationAt(world.profile, alongOf(north));
        expect(Math.abs(height - road)).toBeLessThan(0.5);
        if (between(north, RIVER.south, RIVER.north)) {
          overWater += 1;
          expect(height).toBeGreaterThan((river?.waterElevation ?? 0) + 1);
        }
      }
    }
    expect(overWater).toBeGreaterThan(0);
  });

  it('is what the street lacked: the same stretch mapped on the ground stops at the water', () => {
    const seen = see(groundSide, 200);
    expect(overRiver(seen)).toBe(0);
    expect(seen.sideRoads.filter((road) => road.deck === true)).toStrictEqual([]);
  });
});

describe('a route ride on the same map, on a profile that is not anchored — #3105, #4451', () => {
  /**
   * The open world's own view, corridor and mask, on a copy of the profile
   * that is drawn in the same frame and anchored to no ride: what `scene.ts`,
   * `waterways.ts` and `nearby-streets.ts` take for a route.
   */
  let route: World;

  beforeAll(() => {
    const profile = { ...world.profile };
    drawProfileIn(profile, FRAME);
    route = { ...world, profile };
  });

  it('is the same road over the same river', () => {
    const origin = corridorOrigin(route.profile);
    const at = drawnRoadPosition(route.profile, origin, alongOf(330));
    expect(Math.abs(at.x - xOf(0))).toBeLessThan(0.5);
    expect(Math.abs(at.z - zOf(330))).toBeLessThan(0.5);
    expect(world.land?.classAt(at.x, at.z)).toBe('water');
  });

  it('crosses the river at its water line alone, at a stream’s width', () => {
    const land = route.land ?? NO_LAND_CLASS;
    const crossings = waterways(route.profile, scatterSeed(route.profile), land).crossings;
    // The line's crossing is there, and no crossing is widened to the water.
    const atRiver = crossings.filter(
      (crossing) => Math.abs(crossing.distance + START_NORTH - 330) < 10,
    );
    expect(atRiver).toHaveLength(1);
    expect(crossings.filter((crossing) => crossing.halfWidth !== undefined)).toStrictEqual([]);
    // Control: the anchored profile's river is widened.
    expect(
      waterways(world.profile, scatterSeed(world.profile), land).crossings.filter(
        (crossing) => crossing.halfWidth !== undefined,
      ),
    ).toHaveLength(1);
  });

  it('stands the mapped span’s parapets along both edges of the road, and no portal at the tunnel — #4451', () => {
    const seen = see(route, 200);
    const beside = parapets(seen.bridges).filter(
      (part) => Math.abs(Math.abs(part.x - xOf(0)) - ROAD_WIDTH_METRES / 2) < 1,
    );
    // From one end of the mapped bridge to the other, on both edges: the
    // stream's own bridge at the river's middle and the span's either side.
    for (const side of [1, -1]) {
      const edgeParts = beside.filter((part) => Math.sign(part.x - xOf(0)) === side);
      expect(
        gaps(edgeParts, BRIDGE.south + SPAN_SAMPLE_METRES, BRIDGE.north - SPAN_SAMPLE_METRES),
      ).toStrictEqual([]);
    }
    // No portal: a route's ground is its own heights, and no hill is over its tunnel.
    for (const north of [200, TUNNEL.south - 80]) {
      expect(see(route, north).bridges.filter((part) => part.finish === 'concrete')).toStrictEqual(
        [],
      );
    }
    // Control: the anchored profile's frame, from the same place, has a portal.
    const anchored = see(world, TUNNEL.south - 80);
    expect(anchored.bridges.filter((part) => part.finish === 'concrete').length).toBeGreaterThan(0);
    // Control: the same route on a map with no bridge has the stream's bridge
    // alone, and the span's ends bare.
    const flatCorridor: World = {
      ...route,
      corridor: openWorldStreetCorridor(FRAME, [
        { ...route.block, tiles: route.block.tiles.map((each) => ({ ...each, streets: [] })) },
      ]),
    };
    const bare = parapets(see(flatCorridor, 200).bridges);
    expect(
      gaps(bare, BRIDGE.south + SPAN_SAMPLE_METRES, BRIDGE.north - SPAN_SAMPLE_METRES).length,
    ).toBeGreaterThan(0);
  });

  it('draws no side street’s bridge as a deck', () => {
    const seen = see(route, 200);
    expect(seen.sideRoads.filter((road) => road.deck === true)).toStrictEqual([]);
    // Control: the anchored profile's frame draws one.
    expect(see(world, 200).sideRoads.filter((road) => road.deck === true).length).toBeGreaterThan(
      0,
    );
  });
});

describe('a street joins the ridden street on its bridge — #4821', () => {
  /** Where it joins: on the bridge, on the land before the river. */
  const JOINS = 262;
  const parapetsAt = (seen: Seen, side: 1 | -1): BridgePart[] =>
    // `x` is metres west.
    parapets(seen.bridges).filter(
      (part) => Math.abs(part.x) < 10 && Math.sign(part.x - xOf(0)) === -side,
    );

  it('is drawn, with the wall open at its mouth and standing either side and across the road', () => {
    const joined = worldOf({
      more: [
        [
          [0, JOINS],
          [100, JOINS],
        ],
      ],
    });
    for (const north of [BRIDGE.south - 60, BRIDGE.south - 20, JOINS - 4]) {
      const seen = see(joined, north);
      const mouth = seen.sideRoads.filter((road) => road.junction.source === 'mapped');
      expect(mouth).toHaveLength(1);
      expect(standingOnSideRoads(frameOf(joined, north), mouth)).toStrictEqual([]);
      const east = parapetsAt(seen, 1);
      expect(gaps(east, BRIDGE.south + 2, JOINS - 5)).toStrictEqual([]);
      expect(gaps(east, JOINS - 1, JOINS + 1)).not.toStrictEqual([]);
      expect(gaps(east, JOINS + 6, BRIDGE.north - 2)).toStrictEqual([]);
      expect(gaps(parapetsAt(seen, -1), BRIDGE.south + 2, BRIDGE.north - 2)).toStrictEqual([]);
      // Control: with no street there, nothing is open.
      const plain = see(world, north);
      expect(gaps(parapetsAt(plain, 1), BRIDGE.south + 2, BRIDGE.north - 2)).toStrictEqual([]);
    }
  });
});

describe('the budgets hold on a long bridge — #3105', () => {
  it('spans a 250 m river inside the belt’s boxes, and in a stream’s own triangles', () => {
    const { profile, land } = wide;
    if (land === undefined) throw new Error('no water mask');
    const river = waterways(profile, scatterSeed(profile), land).crossings.find(
      (crossing) => crossing.halfWidth !== undefined,
    );
    expect(river?.halfWidth).toBeGreaterThan(110);
    expect(river?.halfWidth).toBeLessThan(140);
    // The ground is cut and nothing stands for the river's whole width: 100 m
    // from its middle, where a stream's channel has long since let go.
    const ways = waterways(profile, scatterSeed(profile), land);
    const origin = corridorOrigin(profile);
    for (const north of [RIVER.south + 20, RIVER.south + 230]) {
      const along = alongOf(north);
      expect(inWater(ways, profile, along, 40)).toBe(true);
      expect(onOpenWater(ways, profile, along, 40)).toBe(true);
      expect(waterNearRoute(ways, profile, along)).toBe(true);
      const road = elevationAt(profile, along) - origin.elevation;
      const shaping = waterShaping(ways, profile, origin, along, 40, road);
      // The bed: under the water, which is a bridge's clearance under the road's middle.
      expect(shaping.ceiling).toBeLessThan((river?.waterElevation ?? 0) - origin.elevation);
    }
    // Control: the same places beside the stream-wide crossing of the narrow river's
    // world are dry ground, 100 m and more from its middle.
    const narrow = waterways(
      world.profile,
      scatterSeed(world.profile),
      world.land ?? NO_LAND_CLASS,
    );
    expect(inWater(narrow, world.profile, alongOf(RIVER.south + 230), 40)).toBe(false);
    const streamTriangles = see(world, 200).waterTriangles;
    for (const north of [100, 200, 300, 425, 520]) {
      const seen = see(wide, north);
      expect(seen.bridges.length).toBeLessThanOrEqual(MAXIMUM_BRIDGE_PARTS);
      expect(stone(seen.bridges).length).toBeLessThanOrEqual(MAXIMUM_BRIDGE_PARTS);
      expect(seen.sideRoads.length).toBeLessThanOrEqual(NEARBY_STREETS_PER_FRAME + 8);
      // The river's water is the strip a stream's is, stretched: not a triangle more.
      expect(seen.waterTriangles).toBeLessThanOrEqual(streamTriangles);
    }
    // And its parapets run from bank to bank on both edges.
    const seen = see(wide, 300);
    const beside = parapets(seen.bridges).filter(
      (part) => Math.abs(Math.abs(part.x - xOf(0)) - ROAD_WIDTH_METRES / 2) < 1,
    );
    const reach = beside.flatMap((part) => [
      northOf(part) - part.length / 2,
      northOf(part) + part.length / 2,
    ]);
    expect(Math.min(...reach)).toBeLessThanOrEqual(RIVER.south);
    expect(Math.max(...reach)).toBeGreaterThanOrEqual(RIVER.south + 250);
    // With no gap on either edge, and a slab under the deck all the way over the water.
    for (const side of [1, -1]) {
      const edgeParts = beside.filter((part) => Math.sign(part.x - xOf(0)) === side);
      expect(gaps(edgeParts, RIVER.south, RIVER.south + 250)).toStrictEqual([]);
    }
    const slabs = stone(seen.bridges).filter(
      (part) => Math.abs(part.width - (ROAD_WIDTH_METRES + PARAPET_THICKNESS_METRES * 2)) < 1e-6,
    );
    expect(gaps(slabs, RIVER.south, RIVER.south + 250 - TILE_LAND_CELL_METRES.full)).toStrictEqual(
      [],
    );
    // A stream's bridge is 24 m; this one is the river's width and its abutments'.
    expect(Math.max(...reach) - Math.min(...reach)).toBeGreaterThan(
      2 * BRIDGE_HALF_SPAN_METRES + 250 - 2 * STREAM_HALF_WIDTH_METRES - 20,
    );
  });

  it('stands the long bridge on piers in the river, and a route ride’s stream bridge on none — #4452', () => {
    const piers = (parts: readonly BridgePart[]): BridgePart[] =>
      stone(parts).filter((part) => part.width === PIER_WIDTH_METRES);
    // The 250 m river: its deck is the water's width and a stream's banks,
    // and its piers stand at the ends of equal bays of about 24 m.
    const river = waterways(
      wide.profile,
      scatterSeed(wide.profile),
      wide.land ?? NO_LAND_CLASS,
    ).crossings.find((crossing) => crossing.halfWidth !== undefined);
    const deck = 2 * (BRIDGE_HALF_SPAN_METRES + (river?.halfWidth ?? 0) - STREAM_HALF_WIDTH_METRES);
    expect(deck).toBeGreaterThan(230);
    const bays = Math.round(deck / PIER_SPACING_METRES);
    // From the approach, where a rider sees them: the bank 300 m short of the river's middle.
    const seen = see(wide, 0);
    const found = piers(seen.bridges).sort((a, b) => a.z - b.z);
    // One at the end of every bay but the last, less any where this road,
    // which climbs out of a valley across the river, is down at the water.
    expect(found.length).toBeGreaterThanOrEqual(bays - 3);
    expect(found.length).toBeLessThanOrEqual(bays - 1);
    for (const [index, pier] of found.entries()) {
      // Under the ridden road, and in the water between the river's banks.
      expect(Math.abs(pier.x - xOf(0))).toBeLessThan(0.5);
      expect(between(northOf(pier), RIVER.south, RIVER.south + 250)).toBe(true);
      const next = found[index + 1];
      if (next !== undefined) {
        expect(next.z - pier.z).toBeCloseTo(deck / bays, 1);
      }
      if (pier.height <= 0) {
        throw new Error('a pier with no height');
      }
    }
    expect(seen.bridges.length).toBeLessThanOrEqual(MAXIMUM_BRIDGE_PARTS);
    // LAST of all the belt's boxes: after the deck and its ends (72 boxes),
    // the mapped span's parapets beside the road and the side streets'
    // decks, so a pier takes only the boxes those leave.
    const tail = seen.bridges.slice(seen.bridges.length - found.length);
    expect(piers(tail)).toHaveLength(found.length);
    expect(piers(seen.bridges.slice(0, seen.bridges.length - found.length))).toStrictEqual([]);
    // Non-vacuity: a side street's deck is in this view, and the box before
    // the first pier is its parapet (`sideDeckParts`: a wall of the bare height).
    const before = seen.bridges[seen.bridges.length - found.length - 1];
    expect(before?.width).toBe(PARAPET_THICKNESS_METRES);
    expect(before?.height).toBe(PARAPET_HEIGHT_METRES);
    // ⚠️ And on the deck, where the side street's deck beside it and the
    // roads crossing fill the belt, those have every box and no pier has one:
    // a rider on the deck cannot see a pier under it. Half-way on, the piers
    // have the four boxes that are left.
    const onDeck = see(wide, 300);
    expect(onDeck.bridges).toHaveLength(MAXIMUM_BRIDGE_PARTS);
    expect(piers(onDeck.bridges)).toStrictEqual([]);
    const sideWalls = (parts: readonly BridgePart[]): number =>
      parts.filter(
        (part) => part.width === PARAPET_THICKNESS_METRES && part.height === PARAPET_HEIGHT_METRES,
      ).length;
    expect(sideWalls(onDeck.bridges)).toBeGreaterThan(0);
    const partFull = see(wide, 100);
    expect(partFull.bridges).toHaveLength(MAXIMUM_BRIDGE_PARTS);
    expect(piers(partFull.bridges).length).toBeGreaterThan(0);
    expect(piers(partFull.bridges).length).toBeLessThan(found.length);
    // The 60 m river's deck is 76 m: two piers, a third of the way along
    // each, seen from the approach.
    expect(piers(see(world, 100).bridges)).toHaveLength(2);
    // A route ride crosses the same river at a stream's width: its 24 m bridge has none.
    const profile = { ...world.profile };
    drawProfileIn(profile, FRAME);
    const route = see({ ...world, profile }, 200);
    expect(stone(route.bridges).length).toBeGreaterThan(0);
    expect(piers(route.bridges)).toStrictEqual([]);
  });
});

/** The road's height at a view distance, in the profile's own datum. */
function drawnRoadHeight(profile: RouteProfile, along: number): number {
  return elevationAt(profile, along);
}

describe('an open-world ride’s river is no sea on its horizon — #4065', () => {
  /** The horizon's sea shares with the rider `north`, read off the frame the scene builds. */
  function seaAt(world: World, north: number): number[] {
    const { profile } = world;
    const start = atStartLine(profile);
    const frame = sceneFrame({
      profile,
      origin: corridorOrigin(profile),
      state: { ...start, ride: { ...start.ride, distance: metres(alongOf(north)) } },
      worldCorridor: world.corridor,
      landClass: world.land,
      structureItems: REALISTIC_STRUCTURE_ITEMS,
    });
    return [...frame.terrain.horizon.sea];
  }

  it('keeps the hills past a river 60 m across, whose far bank this mask calls unknown', () => {
    const world = worldOf();
    // The rider 300 m short of the river: every line north crosses it, and
    // the land past it reads `unknown` on an open-world ride's mask.
    const shares = seaAt(world, 0);
    expect(shares).toHaveLength(HORIZON_SEGMENTS);
    // A line that crosses 60 m of river at a slant, past the ground's edge,
    // holds six points of it in 35 at the most.
    expect(Math.max(...shares)).toBeLessThan(0.25);
  });

  it('still counts the water its tiles hold: a river 700 m across is open water to the north', () => {
    const world = worldOf({ riverNorth: RIVER.south + 700 });
    const shares = seaAt(world, 0);
    expect(Math.max(...shares)).toBeGreaterThan(0.5);
    // And none of it behind the rider, where there is no water at all.
    expect(Math.min(...shares)).toBe(0);
  });
});
