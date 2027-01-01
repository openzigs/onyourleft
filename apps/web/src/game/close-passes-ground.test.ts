// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4357: what stands beside the road, measured against the ground the frame
 * DRAWS (`landform.ts` §`groundHeightsUnder`) where the route passes close
 * twice — #4349's tight hairpins, `switchbacks()` (20 m hairpins, 150 m
 * legs, 6 %) and `hairpinRoute(20)` (4 %), and #4350's doubled-back 11 %
 * descent. Each thing here was read beside the nearest stretch of the whole
 * route (`road-grid.ts` §`nearestOnDrawnRoad`), which on these fixtures can
 * be another pass the frame does not draw.
 *
 * Every town here is arithmetic: residential land everywhere, a mapped house
 * either side every 25 m, a pool either side every 20 m. No OpenStreetMap
 * data, and nothing is a real place.
 */

import { describe, expect, it } from 'vitest';

import { distanceOnRoute, elevationAt, metres, type RouteProfile } from '@onyourleft/domain';
import type { BuildingFeature, LandUseFeature, StreetFeature } from '@onyourleft/map-features';

import {
  ARM_OFF_GROUND_METRES,
  armsOnTheDrawnRoad,
  SIDE_ROAD_LIFT_METRES,
  SIDE_ROAD_SINK_METRES,
  sideRoadsAt,
  type SideRoad,
} from './cross-streets';
import {
  buildingBeside,
  rectangleBeside,
  ringBeside,
  streetBeside,
} from './footprint-fixtures-testing';
import { footprintPlans, mappedTown } from './footprint-buildings';
import { landClassMask, type LandClassMask } from './land-class';
import { groundHeightReader, type TerrainMesh } from './landform';
import { mappedBuildingsOf, type MappedBuildings } from './mapped-buildings';
import {
  POOL_STAND_MAX_METRES,
  POOL_WATER_CLEAR_METRES,
  POOL_WATER_LIFT_METRES,
  poolProbes,
  poolsInView,
} from './mapped-pools';
import { climbLoop, fallLoop, switchbacks } from './road-signs-fixtures-testing';
import { doubledBackDescentRoute, hairpinRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { corridorOrigin, type CorridorOrigin } from './terrain';
import { layOnDrawnGround, NEARBY_STREET_GROUND_HOLD_METRES } from './nearby-streets';
import { nearestOnDrawnRoad } from './road-grid';
import {
  KERB_HEIGHT_METRES,
  onTheDrawnRoad,
  onCutTail,
  PAVEMENT_OFF_GROUND_METRES,
  TAIL_CUT_METRES,
  type VillageStreet,
} from './streets';
import { POOL_WATER_SHORE } from './waterways';
import { inParts } from '../testing/in-parts';
import type { WorldCorridor } from './world-data/corridor';

interface Fixture {
  readonly name: string;
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly corridor: WorldCorridor;
  readonly land: LandClassMask;
  readonly buildings: MappedBuildings;
  readonly town: ReturnType<typeof mappedTown>;
  readonly seed: number;
  /** How far apart the frames are ridden, metres. */
  readonly step: number;
  /** How far it is ridden, metres: to its end unless told — a loop past its lap's seam. */
  readonly until: number;
}

function fixtureOf(
  name: string,
  profile: RouteProfile,
  step: number,
  /** A residential street across the route every 70 m, and a city centre's pavements throughout. */
  streets = false,
  until = profile.totalDistance - 20,
): Fixture {
  const origin = corridorOrigin(profile);
  const total = profile.totalDistance;
  const landUse: LandUseFeature[] = [
    {
      layer: 'landuse',
      kind: 'residential',
      rings: [Float32Array.of(-3_000, -3_000, 3_000, -3_000, 3_000, 3_000, -3_000, 3_000)],
    },
  ];
  for (let along = 15; along < total - 15; along += 20) {
    for (const side of [1, -1]) {
      landUse.push({
        layer: 'water',
        kind: 'swimming_pool',
        rings: [ringBeside(profile, origin, rectangleBeside(along, side * 22, 6, 3))],
      });
    }
  }
  const houses: BuildingFeature[] = [];
  for (let along = 30; along < total - 30; along += 25) {
    for (const side of [1, -1]) {
      houses.push(buildingBeside(profile, origin, [rectangleBeside(along, side * 14, 9, 8)], 7));
    }
  }
  let corridor: WorldCorridor = {
    routeId: `close-passes-${name}`,
    origin,
    covered: () => true,
    coveredBoxes: [{ minX: -3_000, maxX: 3_000, minZ: -3_000, maxZ: 3_000 }],
    landUse,
    buildings: houses,
    paths: [],
    streets: [],
  };
  if (streets) {
    const across: StreetFeature[] = [];
    for (let along = 35; along < total - 35; along += 70) {
      across.push(
        streetBeside(
          profile,
          origin,
          [
            [along, -60],
            [along, 0],
            [along, 60],
          ],
          'residential',
        ),
      );
    }
    corridor = { ...corridor, routeId: `${corridor.routeId}-streets`, streets: across };
  }
  const land = landClassMask(corridor);
  const { plans } = footprintPlans(corridor, land, profile, origin);
  const town = mappedTown(corridor, plans);
  return {
    name,
    profile,
    origin,
    corridor,
    land,
    buildings: mappedBuildingsOf(plans),
    town: streets ? { ...town, urban: { classAt: () => 'city-centre' as const } } : town,
    seed: scatterSeed(profile),
    step,
    until,
  };
}

const FIXTURES: readonly Fixture[] = [
  fixtureOf('switchbacks()', switchbacks(), 40),
  fixtureOf('hairpinRoute(20)', hairpinRoute(20), 40),
  fixtureOf('the doubled-back descent', doubledBackDescentRoute(), 100),
];

function frameOf(fixture: Fixture, at: number, people = 0): ReturnType<typeof sceneFrame> {
  const start = atStartLine(fixture.profile);
  return sceneFrame({
    profile: fixture.profile,
    origin: fixture.origin,
    state: { ...start, ride: { ...start.ride, distance: metres(at) } },
    worldCorridor: fixture.corridor,
    landClass: fixture.land,
    mappedBuildings: fixture.buildings,
    mappedTown: fixture.town,
    ...(people > 0 ? { people } : {}),
  });
}

/** Whether an item is within 60 m of the camera and in front of it, inside the widest view. */
function besideAndInView(
  camera: ReturnType<typeof sceneFrame>['camera'],
  item: { readonly x: number; readonly z: number },
): boolean {
  const [dx, dz] = [item.x - camera.x, item.z - camera.z];
  const ahead = dx * camera.headingX + dz * camera.headingZ;
  const across = dz * camera.headingX - dx * camera.headingZ;
  return Math.hypot(dx, dz) < 60 && ahead > 0 && Math.abs(across) < 1.15 * ahead;
}

/** Every frame of `fixture`, a step apart. */
function* framesOf(
  fixture: Fixture,
  step = fixture.step,
): Generator<ReturnType<typeof sceneFrame>> {
  for (let at = 20; at < fixture.until; at += step) {
    yield frameOf(fixture, at);
  }
}

describe('the mapped pools on the drawn ground where the route passes close twice — #4357', () => {
  for (const fixture of FIXTURES) {
    it(`lays every pool’s water its lift over the highest drawn ground under its footprint, on ${fixture.name}`, () => {
      let pools = 0;
      for (const frame of framesOf(fixture)) {
        const ground = groundHeightReader(frame.terrain.mesh);
        const drawn = poolsInView(
          // A corridor of its own each frame, so every pool here is laid by
          // this frame and none is kept from the frame 40 m before.
          { ...fixture.corridor },
          fixture.profile,
          fixture.origin,
          fixture.seed,
          fixture.land,
          frame.camera.x,
          frame.camera.z,
          frame.terrain.mesh,
        );
        for (const pool of drawn) {
          const probes = poolProbes(pool.ring, pool.outer);
          let high = Number.NEGATIVE_INFINITY;
          let low = Number.POSITIVE_INFINITY;
          for (let at = 0; at < probes.length; at += 2) {
            const under = ground(probes[at] as number, probes[at + 1] as number);
            // None is drawn with any point of it off the drawn ground.
            expect(Number.isNaN(under)).toBe(false);
            high = Math.max(high, under);
            low = Math.min(low, under);
          }
          expect(pool.water - high).toBeCloseTo(POOL_WATER_LIFT_METRES, 4);
          expect(pool.foot).toBeLessThan(low);
          // And none a tower: its coping no more than a storey over the lowest.
          expect(pool.edge - low).toBeLessThanOrEqual(POOL_STAND_MAX_METRES + 1e-4);
          // Its skirt stands at the coping's OUTER edge, so that is where it
          // must reach the ground: the corners, and the middle of each side.
          // Read under the outline's points alone, 22 m off it on switchbacks().
          const points = pool.outer.length / 2;
          for (let point = 0; point < points; point += 1) {
            const next = (point + 1) % points;
            const x = pool.outer[point * 2] as number;
            const z = pool.outer[point * 2 + 1] as number;
            expect(pool.foot).toBeLessThan(ground(x, z));
            const middle = ground(
              (x + (pool.outer[next * 2] as number)) / 2,
              (z + (pool.outer[next * 2 + 1] as number)) / 2,
            );
            expect(pool.foot).toBeLessThan(middle);
            expect(pool.edge).toBeGreaterThan(middle);
          }
          pools += 1;
        }
      }
      expect(pools).toBeGreaterThan(300);
    });

    it(`buries no pool’s water under the drawn ground in the frame the renderer draws, on ${fixture.name}`, () => {
      // Read back from the frame's own water mesh, the pools' water marked.
      // Before #4357: 33 m under on hairpinRoute(20), 25.8 m on switchbacks(),
      // 285 m on the doubled-back descent.
      let points = 0;
      for (const frame of framesOf(fixture)) {
        const ground = groundHeightReader(frame.terrain.mesh);
        const { shore, vertices } = frame.water.surface;
        for (let at = 0; at < shore.length; at += 1) {
          if (shore[at] !== POOL_WATER_SHORE) continue;
          const under = ground(vertices[at * 3] as number, vertices[at * 3 + 2] as number);
          if (Number.isNaN(under)) continue;
          // Kept or laid again, never under the ground and never in it.
          expect((vertices[at * 3 + 1] as number) - under).toBeGreaterThanOrEqual(
            POOL_WATER_CLEAR_METRES - 1e-4,
          );
          points += 1;
        }
      }
      expect(points).toBeGreaterThan(1_000);
    });
  }

  it('hands the same surface again while the drawn ground under the pool holds', () => {
    const fixture = FIXTURES[1] as Fixture;
    const frame = frameOf(fixture, 300);
    const ask = () =>
      poolsInView(
        fixture.corridor,
        fixture.profile,
        fixture.origin,
        fixture.seed,
        fixture.land,
        frame.camera.x,
        frame.camera.z,
        frame.terrain.mesh,
      );
    const first = ask();
    expect(first.length).toBeGreaterThan(5);
    const again = ask();
    again.forEach((pool, at) => expect(pool).toBe(first[at]));
  });

  it('draws no pool where no ground is drawn under it', () => {
    const fixture = FIXTURES[1] as Fixture;
    const frame = frameOf(fixture, 300);
    // A ground of one row draws nothing under any point.
    const bare = { ...frame.terrain.mesh, rows: 1 };
    const drawn = poolsInView(
      fixture.corridor,
      fixture.profile,
      fixture.origin,
      fixture.seed,
      fixture.land,
      frame.camera.x,
      frame.camera.z,
      bare,
    );
    expect(drawn).toEqual([]);
    // CONTROL: with no ground handed, the pools near the nearest stretch, as before.
    const old = poolsInView(
      fixture.corridor,
      fixture.profile,
      fixture.origin,
      fixture.seed,
      fixture.land,
      frame.camera.x,
      frame.camera.z,
    );
    expect(old.length).toBeGreaterThan(5);
  });
});

describe('measured, not changed — #4357', () => {
  for (const fixture of FIXTURES) {
    it(`stands the town and garden trees a rider is beside on the drawn ground, on ${fixture.name}`, () => {
      // Every one in every frame, until #4907: following each frame's ground,
      // a tree between two legs rose and sank with it. It has one height for
      // each pass now, the ground's as the rider comes up to it
      // (`settled-ground.ts`), so where a frame draws the other leg's sheet
      // there it is off that. Measured within 60 m and in front of the camera,
      // more than 0.3 m off, on switchbacks(), whose ground between two legs is
      // drawn at two heights up to 17 m apart: 736 of 10 802 sightings a frame
      // a metre, and 736 of 10 805 since #4982, which stood its rows still.
      // Twice as often as the other cases: 40 m apart, either is a few
      // sightings from the bound by where the frames fall.
      let trees = 0;
      let off = 0;
      for (const frame of framesOf(fixture, fixture.step / 2)) {
        const ground = groundHeightReader(frame.terrain.mesh);
        for (const item of frame.scatter) {
          if (item.setting !== 'garden' && item.setting !== 'street') continue;
          if (!besideAndInView(frame.camera, item)) continue;
          if (Math.abs(item.y - ground(item.x, item.z)) > 0.3) off += 1;
          trees += 1;
        }
      }
      expect(trees).toBeGreaterThan(100);
      expect(off / trees).toBeLessThan(0.07);
    });

    it(`lays no village door path, which needs a road under 3 %, on ${fixture.name}`, () => {
      // A door path is a procedural village's (`streets.ts` §`doorPathOf`),
      // and a village stands only where the road is under
      // `scatter.ts` §`SETTLEMENT_GRADE_PERCENT`: these fixtures climb 6 %,
      // 4 % and 11 %, so none has a door path to measure.
      for (const frame of framesOf(fixture)) {
        for (const street of frame.streets ?? []) expect(street.doorPaths).toEqual([]);
      }
    });
  }
});

/**
 * The junction arms and the city centre's pavements, measured on the same
 * three routes with a residential street across the route every 70 m and a
 * city centre's pavements throughout — #4357's items #4435 left. Each frame's
 * numbers are read while its ground is the one drawn (the mesh is lent) and
 * kept; every test below reads them.
 */
interface Measured {
  /** Arm vertices past the ramp (all of the ground's height): each one's height over the drawn ground. */
  readonly onGround: number[];
  /** Arm vertices on the ramp: how far outside the span from the road's height to the ground's. */
  readonly rampOutside: number[];
  /** Each drawn junction's distance past the far end of the road the frame draws, metres. */
  readonly junctionPast: number[];
  /** Pavement vertices in view on the kerb's line: over their own road's height. */
  readonly kerbOverRoad: number[];
  /** Pavement vertices in view beside the road the frame draws: over the drawn ground. */
  readonly besideDrawnRoad: number[];
  /** Every pavement vertex in view off the kerb's line, wherever: over the drawn ground. */
  readonly anywhere: number[];
  /** Every street tree in view: over the drawn ground. */
  readonly streetTrees: number[];
  /** Every arm vertex in view, mouth and ramp too: over the drawn ground. */
  readonly armOver: number[];
  /** Pavement vertices in view beside a stretch past the far end of the drawn road: over the drawn ground. */
  readonly pastFarEnd: number[];
  /** Pavement vertices in view beside a stretch behind the drawn road's near end: over the drawn ground. */
  readonly behindNearEnd: number[];
  /** Street trees in view beside a stretch behind the drawn road's near end: over the drawn ground. */
  readonly treesBehind: number[];
  /** How many times each street came into the frames' lists, a lap at a time on a loop. */
  readonly shown: Map<VillageStreet, number>;
}

/**
 * `switchbacks()` descending — the review of #4357: the same plan, and each
 * leg just ridden is above the rider, so what stands at an undrawn leg's
 * height is in the air over the drawn ground, not under it.
 */
const DESCENDING = fixtureOf(
  'switchbacks() descending',
  switchbacks({ descending: true }),
  20,
  true,
);

/** `climbLoop()` for a lap and a half, so every frame near its seam holds two laps. */
const LOOP = fixtureOf('climbLoop()', climbLoop(), 20, true, climbLoop().totalDistance * 1.5);

const STREET_FIXTURES: readonly Fixture[] = [
  fixtureOf('switchbacks()', switchbacks(), 20, true),
  DESCENDING,
  fixtureOf('hairpinRoute(20)', hairpinRoute(20), 20, true),
  fixtureOf('the doubled-back descent', doubledBackDescentRoute(), 50, true),
];

/** How far either side of the ride camera's heading it sees, as a cosine: 60°. */
const IN_VIEW_COSINE = Math.cos(Math.PI / 3);

interface BesideRoad {
  readonly road: number;
  readonly lateral: number;
  readonly along: number;
}

/**
 * {@link roadBeside}'s answers, by place, for each fixture — #4701. A street
 * and an arm keep their places in plan from frame to frame and only their
 * heights are laid again, so nearly every vertex a frame reads was read on the
 * frame before; and the answer reads the route alone, which does not change.
 */
const besideOf = new Map<Fixture, Map<number, Map<number, BesideRoad | undefined>>>();

/** The road's own height at the point of the route nearest `(x, z)`, and how far out from it. */
function roadBeside(fixture: Fixture, x: number, z: number): BesideRoad | undefined {
  const places = besideOf.get(fixture) ?? new Map<number, Map<number, BesideRoad | undefined>>();
  besideOf.set(fixture, places);
  const column = places.get(x) ?? new Map<number, BesideRoad | undefined>();
  places.set(x, column);
  if (!column.has(z)) column.set(z, readRoadBeside(fixture, x, z));
  return column.get(z);
}

function readRoadBeside(fixture: Fixture, x: number, z: number): BesideRoad | undefined {
  const near = nearestOnDrawnRoad(fixture.profile, fixture.origin, x, z, 40);
  if (near === undefined) return undefined;
  return {
    road:
      elevationAt(fixture.profile, distanceOnRoute(fixture.profile, near.along)) -
      fixture.origin.elevation,
    lateral: near.lateral,
    along: near.along,
  };
}

const measuredOf = new Map<Fixture, Measured>();

function measured(fixture: Fixture): Measured {
  const known = measuredOf.get(fixture);
  if (known !== undefined) return known;
  const out: Measured = {
    onGround: [],
    rampOutside: [],
    junctionPast: [],
    kerbOverRoad: [],
    besideDrawnRoad: [],
    anywhere: [],
    streetTrees: [],
    armOver: [],
    pastFarEnd: [],
    behindNearEnd: [],
    treesBehind: [],
    shown: new Map(),
  };
  let last: ReadonlySet<VillageStreet> = new Set();
  for (const frame of framesOf(fixture)) {
    const held = new Set(frame.streets);
    for (const street of held) {
      if (!last.has(street)) out.shown.set(street, (out.shown.get(street) ?? 0) + 1);
    }
    last = held;
    const ground = groundHeightReader(frame.terrain.mesh);
    const from = (frame.corridor.centre[0] as { along: number }).along;
    const to = (frame.corridor.centre[frame.corridor.centre.length - 1] as { along: number }).along;
    // Where the stretch of the route at `along` is in this frame: on the road
    // it draws, past its far end or behind its near end — round the lap on a loop.
    const total: number = fixture.profile.totalDistance;
    const round = (gap: number): number =>
      fixture.profile.loop ? ((gap % total) + total) % total : gap;
    const stretchOf = (along: number): 'drawn' | 'past' | 'behind' => {
      const ahead = round(along - from);
      if (ahead >= 0 && ahead <= to - from) return 'drawn';
      if (!fixture.profile.loop) return along > to ? 'past' : 'behind';
      return round(along - to) <= round(from - along) ? 'past' : 'behind';
    };
    const { camera } = frame;
    const inView = (x: number, z: number): boolean => {
      const dx = x - camera.x;
      const dz = z - camera.z;
      const gap = Math.hypot(dx, dz);
      return gap < 1 || (dx * camera.headingX + dz * camera.headingZ) / gap >= IN_VIEW_COSINE;
    };
    for (const road of frame.sideRoads) {
      const shares = road.laid?.shares;
      if (shares === undefined) continue;
      out.junctionPast.push(road.junction.along - to);
      const p = road.mesh.positions;
      for (let vertex = 0; vertex < shares.length; vertex += 1) {
        const x = p[vertex * 3] as number;
        const y = p[vertex * 3 + 1] as number;
        const z = p[vertex * 3 + 2] as number;
        const under = ground(x, z);
        if (Number.isNaN(under)) continue;
        // Against the drawn ground alone, whatever road is nearest: the
        // ramp's oracle below reads the nearest stretch as the builder does.
        if (inView(x, z)) out.armOver.push(y - under);
        if ((shares[vertex] as number) > 0.999) {
          out.onGround.push(y - under);
          continue;
        }
        const beside = roadBeside(fixture, x, z);
        if (beside === undefined) continue;
        const low = Math.min(beside.road, under) - SIDE_ROAD_SINK_METRES;
        const high = Math.max(beside.road, under) + SIDE_ROAD_LIFT_METRES + 0.02;
        out.rampOutside.push(Math.max(0, low - y, y - high));
      }
    }
    for (const street of frame.streets) {
      const p = street.pavement.positions;
      for (let vertex = 0; vertex < p.length / 3; vertex += 1) {
        const x = p[vertex * 3] as number;
        const y = p[vertex * 3 + 1] as number;
        const z = p[vertex * 3 + 2] as number;
        if (!inView(x, z)) continue;
        const under = ground(x, z);
        if (Number.isNaN(under)) continue;
        const beside = roadBeside(fixture, x, z);
        if (beside === undefined) continue;
        // On the kerb's line the frame draws the road's edge, not the ground:
        // the ground there may be another pass's, under the road.
        if (Math.abs(beside.lateral) < 3.6) {
          out.kerbOverRoad.push(y - beside.road);
          continue;
        }
        out.anywhere.push(y - under);
        const where = stretchOf(beside.along);
        if (where === 'drawn') out.besideDrawnRoad.push(y - under);
        else if (where === 'past') out.pastFarEnd.push(y - under);
        else out.behindNearEnd.push(y - under);
      }
    }
    for (const item of frame.scatter) {
      if (item.setting !== 'street' || !inView(item.x, item.z)) continue;
      const under = ground(item.x, item.z);
      if (Number.isNaN(under)) continue;
      const beside = roadBeside(fixture, item.x, item.z);
      const behind = beside !== undefined && stretchOf(beside.along) === 'behind';
      (behind ? out.treesBehind : out.streetTrees).push(item.y - under);
    }
  }
  measuredOf.set(fixture, out);
  return out;
}

const lowest = (values: readonly number[]): number =>
  values.reduce((least, value) => Math.min(least, value), Number.POSITIVE_INFINITY);
const highest = (values: readonly number[]): number =>
  values.reduce((most, value) => Math.max(most, value), Number.NEGATIVE_INFINITY);

describe('the junction arms on the drawn ground where the route passes close twice — #4357', () => {
  for (const fixture of STREET_FIXTURES) {
    it(`lays every arm past its ramp at its lift over the drawn ground, or its sink under it, on ${fixture.name}`, () => {
      // Before #4357, read beside the nearest stretch of the whole route:
      // −36.8 to +80.9 m on switchbacks(), −31.7 to +31.8 m on hairpinRoute(20),
      // −22.4 to +34.5 m on the doubled-back descent.
      const { onGround } = measured(fixture);
      expect(onGround.length).toBeGreaterThan(20_000);
      const hold = NEARBY_STREET_GROUND_HOLD_METRES + 1e-3;
      // A skirt's foot 5 cm under, the fade's end its sink under, paint 1.2 cm over the lift.
      expect(lowest(onGround)).toBeGreaterThanOrEqual(-SIDE_ROAD_SINK_METRES - hold);
      expect(highest(onGround)).toBeLessThanOrEqual(SIDE_ROAD_LIFT_METRES + 0.012 + hold);
      // And its far end goes under the ground, as it fades (#1993).
      expect(lowest(onGround)).toBeLessThan(-SIDE_ROAD_SINK_METRES + hold);
    });

    it(`ramps every arm from its road’s height to the drawn ground, on ${fixture.name}`, () => {
      const { rampOutside } = measured(fixture);
      expect(rampOutside.length).toBeGreaterThan(2_000);
      expect(highest(rampOutside)).toBeLessThanOrEqual(NEARBY_STREET_GROUND_HOLD_METRES + 1e-3);
    });

    it(`draws no junction past the far end of the road the frame draws, on ${fixture.name}`, () => {
      // Before #4357: up to 60 m past, its mouth over another pass's ground —
      // 33.8 m over it, 55 m from the camera, on switchbacks().
      const { junctionPast } = measured(fixture);
      expect(junctionPast.length).toBeGreaterThan(100);
      expect(highest(junctionPast)).toBeLessThanOrEqual(0);
    });
  }

  it('leaves an arm with no drawn ground under any vertex as it stands', () => {
    const fixture = STREET_FIXTURES[1] as Fixture;
    const frame = frameOf(fixture, 300);
    const arm = frame.sideRoads.find((road) => road.laid?.shares !== undefined) as SideRoad;
    expect(arm).toBeDefined();
    const before = Float32Array.from(arm.mesh.positions);
    // A ground of one row draws nothing under any point.
    const bare: TerrainMesh = { ...frame.terrain.mesh, rows: 1 };
    layOnDrawnGround([arm], bare);
    expect(arm.mesh.positions).toEqual(before);
  });

  it('meets the road at the road’s height whatever the ground under the mouth', () => {
    const fixture = STREET_FIXTURES[2] as Fixture;
    const frame = frameOf(fixture, 600);
    const arms = sideRoadsAt(
      fixture.profile,
      fixture.origin,
      fixture.seed,
      540,
      1_000,
      600,
      [],
      fixture.land,
    ).concat(frame.sideRoads.filter((road) => road.laid?.shares !== undefined));
    let mouths = 0;
    for (const arm of arms) {
      const shares = arm.laid?.shares;
      if (shares === undefined) continue;
      // Ground 40 m over the road everywhere: a vertex on the carriageway keeps the road's height.
      const raised: TerrainMesh = {
        ...frame.terrain.mesh,
        vertices: frame.terrain.mesh.vertices.map((value, at) =>
          at % 3 === 1 ? value + 40 : value,
        ),
      };
      layOnDrawnGround([arm], raised);
      const p = arm.mesh.positions;
      for (let vertex = 0; vertex < shares.length; vertex += 1) {
        if ((shares[vertex] as number) !== 0) continue;
        const beside = roadBeside(fixture, p[vertex * 3] as number, p[vertex * 3 + 2] as number);
        if (beside === undefined) continue;
        expect((p[vertex * 3 + 1] as number) - beside.road).toBeLessThan(0.2);
        mouths += 1;
      }
      layOnDrawnGround([arm], frame.terrain.mesh);
    }
    expect(mouths).toBeGreaterThan(4);
  });
});

describe('the pavements on the drawn ground where the route passes close twice — #4357', () => {
  for (const fixture of STREET_FIXTURES) {
    it(`stands every pavement in view at its kerb on its road, on ${fixture.name}`, () => {
      const { kerbOverRoad } = measured(fixture);
      expect(kerbOverRoad.length).toBeGreaterThan(20_000);
      expect(lowest(kerbOverRoad)).toBeGreaterThan(-0.05);
      expect(highest(kerbOverRoad)).toBeLessThan(KERB_HEIGHT_METRES + 0.05);
    });

    it(`stands every pavement in view over the ground drawn beside its road, on ${fixture.name}`, () => {
      // Its back face reaches 0.2 m under the road. Up to 3.05 m over is the
      // drawn ground's own fall beside the road on switchbacks(), where it
      // drops toward the leg below from the road's edge (2.9 m 7 m out, with
      // nothing on it); a pavement is level across, as on any road.
      // Before #4357: 16.7 m over, 1 m short of the drawn road's far end.
      const { besideDrawnRoad } = measured(fixture);
      expect(besideDrawnRoad.length).toBeGreaterThan(20_000);
      expect(lowest(besideDrawnRoad)).toBeGreaterThan(-0.4);
      expect(highest(besideDrawnRoad)).toBeLessThan(3.1);
    });

    it(`stands no pavement in view over another pass’s ground past the drawn road’s far end, on ${fixture.name}`, () => {
      // Before #4357: 26.6 m over at 51 m from the camera on switchbacks(),
      // 14.5 m at 37 m on hairpinRoute(20). Under it, behind the rider, the
      // ground hides it (−13.7 m on switchbacks()), and that piece is kept:
      // taking it off would take the pavement beside the rider.
      const { anywhere, pastFarEnd, behindNearEnd, streetTrees } = measured(fixture);
      expect(anywhere.length).toBeGreaterThan(40_000);
      // The review of #4357: beside a stretch past the far end, held to the
      // rule's own bound and not to the 3.05 m left beside the drawn road.
      // (None is left in view at all on these fixtures; 26.6 m before.)
      expect(highest(pastFarEnd)).toBeLessThan(PAVEMENT_OFF_GROUND_METRES);
      if (fixture !== DESCENDING) {
        // Behind the near end a piece is kept, and on a climb it is under the ground.
        expect(highest(behindNearEnd)).toBeLessThanOrEqual(0);
        expect(highest(anywhere)).toBeLessThan(3.1);
      }
      // And no street tree on such a piece: 18.4 m over on switchbacks() before.
      // Descending, a tree on its pavement stands 1.98 m over the ground that
      // falls away beside the drawn road, as the pavement's edge does (2.87 m).
      expect(highest(streetTrees)).toBeLessThan(fixture === DESCENDING ? 3.1 : 1);
    });
  }

  it('hands the same list back where no street reaches off the drawn ground', () => {
    // The descent at 300 m: a piece reaches past the far end, over no ground.
    const fixture = STREET_FIXTURES[2] as Fixture;
    const frame = frameOf(fixture, 300);
    const streets: readonly VillageStreet[] = frame.streets;
    expect(streets.length).toBeGreaterThan(2);
    const to = (frame.corridor.centre[frame.corridor.centre.length - 1] as { along: number }).along;
    expect(onTheDrawnRoad(streets, fixture.profile, fixture.origin, to, frame.terrain.mesh)).toBe(
      streets,
    );
    // CONTROL: the drawn ground 5 m higher takes every street reaching the end off.
    const raised: TerrainMesh = {
      ...frame.terrain.mesh,
      vertices: frame.terrain.mesh.vertices.map((value, at) => (at % 3 === 1 ? value + 5 : value)),
    };
    const kept = onTheDrawnRoad(streets, fixture.profile, fixture.origin, to, raised);
    expect(kept.length).toBeLessThan(streets.length);
    for (const street of kept) expect(street.to).toBeLessThan(to - 10);
    expect(PAVEMENT_OFF_GROUND_METRES).toBeLessThan(5);
  });
});

describe('the review of #4357: descending, a loop, and a metre at a time', () => {
  for (const fixture of [...STREET_FIXTURES, LOOP]) {
    it(`holds no arm in view off the drawn ground by a road the frame does not draw, on ${fixture.name}`, () => {
      // Every arm vertex in view, mouth and ramp too, against the drawn
      // ground alone. Before: a junction behind the near end stood with its
      // mouth 9.95 m over it on switchbacks() descending, 59 m from the
      // camera, and 9.39 m under it climbing. Up to 1.14 m over is a ramp
      // beside its own drawn road, where the ground falls away from the edge.
      const { armOver } = measured(fixture);
      expect(armOver.length).toBeGreaterThan(40_000);
      expect(highest(armOver)).toBeLessThan(ARM_OFF_GROUND_METRES + 0.5);
      expect(lowest(armOver)).toBeGreaterThan(
        -SIDE_ROAD_SINK_METRES - NEARBY_STREET_GROUND_HOLD_METRES - 1e-3,
      );
    });
  }

  it.each([DESCENDING, LOOP])(
    'stands no pavement in view in the air behind the drawn road’s near end, on $name',
    (fixture) => {
      // #4560. Before, descending: 5.5 to 14.2 m over the drawn ground, at 1 m
      // and more of every one; its street trees stood there too.
      const { behindNearEnd, treesBehind } = measured(fixture);
      expect(highest(behindNearEnd)).toBeLessThanOrEqual(PAVEMENT_OFF_GROUND_METRES);
      expect(highest(treesBehind)).toBeLessThanOrEqual(PAVEMENT_OFF_GROUND_METRES);
    },
  );

  /** A frame of the descent with a street in it whose tail is cut. */
  interface CutFrame {
    readonly frame: ReturnType<typeof frameOf>;
    readonly from: number;
    readonly cut: readonly VillageStreet[];
  }
  /** How much of the descent one case rides, metres. */
  const PART_METRES = 200;
  /**
   * The descent ridden once for the cases below, a frame every 2 m: those with
   * a street whose tail is cut, and the most any pavement behind the near end
   * is over the drawn ground. In parts, because each case rode it all and ran
   * past a test's 5 s under coverage.
   */
  const descent = inParts(function* (): Generator<
    undefined,
    { readonly frames: readonly CutFrame[]; readonly over: number; readonly read: number },
    undefined
  > {
    const frames: CutFrame[] = [];
    let over = Number.NEGATIVE_INFINITY;
    let read = 0;
    for (let at = 20; at < DESCENDING.until; at += 2) {
      if (at > 20 && (at - 20) % PART_METRES === 0) yield;
      const frame = frameOf(DESCENDING, at, 40);
      const from = (frame.corridor.centre[0] as { along: number }).along;
      const cut = frame.streets.filter((street) => street.cutAt !== undefined);
      if (cut.length > 0) frames.push({ frame, from, cut });
      const ground = groundHeightReader(frame.terrain.mesh);
      for (const street of frame.streets) {
        if (street.from >= from) continue;
        const { positions } = street.pavement;
        for (let vertex = 0; vertex < positions.length; vertex += 3) {
          const [x, y, z] = [0, 1, 2].map((axis) => positions[vertex + axis] as number) as [
            number,
            number,
            number,
          ];
          const beside = roadBeside(DESCENDING, x, z);
          if (beside === undefined || beside.along >= from) continue;
          const under = ground(x, z);
          if (Number.isNaN(under)) continue;
          read += 1;
          over = Math.max(over, y - under);
        }
      }
    }
    return { frames, over, read };
  });
  const cutFrames = (): readonly CutFrame[] => descent.end().frames;

  it.each(
    Array.from(
      { length: Math.ceil((DESCENDING.until - 20) / PART_METRES) - 1 },
      (_, part) => part + 1,
    ),
  )('rides the descent for the cases after it, part %i', (part) => {
    descent.to(part);
  });

  it('leaves no corner of a pavement in the air behind the near end, a frame every 2 m', () => {
    // The pavement's outer edge is what stands highest over ground that falls
    // away from the road, so it is asked as well as the line people walk on.
    const { over, read } = descent.end();
    expect(read).toBeGreaterThan(1_000);
    expect(over).toBeLessThanOrEqual(PAVEMENT_OFF_GROUND_METRES);
  });

  /** Each face of a pavement as its corners and the way it looks. */
  const facesOf = ({ pavement }: VillageStreet): Set<string> => {
    const faces = new Set<string>();
    for (let face = 0; face * 12 < pavement.positions.length; face += 1) {
      faces.add(
        [pavement.positions, pavement.normals]
          .map((numbers) => numbers.slice(face * 12, face * 12 + 12).join())
          .join('|'),
      );
    }
    return faces;
  };

  it('cuts a tail and nothing else: the pavement from the cut on is the whole street’s', () => {
    const frames = cutFrames();
    expect(frames.length).toBeGreaterThan(50);
    const seen = new Set<VillageStreet>();
    for (const { from, cut } of frames) {
      for (const street of cut) {
        const cutAt = street.cutAt as number;
        // Behind the near end, which is 60 m behind the rider, but for one step.
        expect(cutAt).toBeLessThanOrEqual(from + TAIL_CUT_METRES);
        if (seen.has(street)) continue;
        seen.add(street);
        const whole = street.whole as VillageStreet;
        // At whole steps of 12 m, so that it moves on once in so much riding.
        expect(
          Math.abs(Math.round((cutAt - whole.from) / 12) * 12 - (cutAt - whole.from)),
        ).toBeLessThan(1e-6);
        const before = facesOf(whole);
        // Three faces between every two sections kept, and the two ends of each
        // strip, of which the near one of a strip cut through is the one new face.
        let most = 0;
        let strips = 0;
        for (const alongs of whole.walkAlongs) {
          const kept = alongs.filter((along) => along >= cutAt).length;
          if (kept < 2) continue;
          most += (kept - 1) * 3 + 2;
          if (kept < alongs.length) strips += 1;
        }
        const faces = [...facesOf(street)];
        expect(faces).toHaveLength(most);
        expect(faces.filter((face) => !before.has(face))).toHaveLength(strips);
        // And what stood on the tail is gone with it, and nothing else is.
        const { furniture, doorPaths } = street;
        expect(furniture).toEqual(whole.furniture.filter(({ x, z }) => !onCutTail(street, x, z)));
        expect(doorPaths.every(({ along }) => along >= cutAt)).toBe(true);
      }
    }
  });

  it('closes the near end of a cut pavement, facing back along the road', () => {
    const street = cutFrames()[0]?.cut[0] as VillageStreet;
    const { positions, normals, indices } = street.pavement;
    const run = street.walkAlongs.findIndex(
      (alongs) => (alongs[0] as number) < (street.cutAt as number),
    );
    const first = (street.walkAlongs[run] as Float64Array).findIndex(
      (along) => along >= (street.cutAt as number),
    );
    const walk = street.walks[run] as Float32Array;
    const back = [0, 2].map(
      (axis) => (walk[(first - 1) * 3 + axis] as number) - (walk[first * 3 + axis] as number),
    ) as [number, number];
    // Its corners are within the pavement's width of the walk's point at the cut.
    const ends: number[] = [];
    for (let face = 0; face * 4 < positions.length / 3; face += 1) {
      const corners = [0, 1, 2, 3].map((corner) => face * 4 + corner);
      const at = corners.every(
        (corner) =>
          Math.abs(
            ((positions[corner * 3] as number) - (walk[first * 3] as number)) * back[0] +
              ((positions[corner * 3 + 2] as number) - (walk[first * 3 + 2] as number)) * back[1],
          ) <
            0.05 * Math.hypot(...back) &&
          Math.hypot(
            (positions[corner * 3] as number) - (walk[first * 3] as number),
            (positions[corner * 3 + 2] as number) - (walk[first * 3 + 2] as number),
          ) < 4,
      );
      if (at) ends.push(face);
    }
    expect(ends).toHaveLength(1);
    const end = (ends[0] as number) * 4;
    const towards = (nx: number, nz: number): number =>
      (nx * back[0] + nz * back[1]) / Math.hypot(...back) / (Math.hypot(nx, nz) || 1);
    expect(towards(normals[end * 3] as number, normals[end * 3 + 2] as number)).toBeGreaterThan(
      0.99,
    );
    // And wound to be seen from there.
    const [a, b, c] = [0, 1, 2].map((each) => {
      const corner = indices[(ends[0] as number) * 6 + each] as number;
      return [0, 1, 2].map((axis) => positions[corner * 3 + axis] as number);
    }) as [number[], number[], number[]];
    const side = (p: number[], q: number[]): number[] =>
      p.map((value, axis) => value - (q[axis] as number));
    const [e, f] = [side(b, a), side(c, a)] as [number[], number[]];
    const nx = (e[1] as number) * (f[2] as number) - (e[2] as number) * (f[1] as number);
    const nz = (e[0] as number) * (f[1] as number) - (e[1] as number) * (f[0] as number);
    expect(towards(nx, nz)).toBeGreaterThan(0.99);
  });

  it('cuts a street once in a step of riding, so the pavements’ mesh is not built every frame', () => {
    const cuts = new Map<VillageStreet, Set<VillageStreet>>();
    for (const { cut } of cutFrames()) {
      for (const street of cut) {
        const whole = street.whole as VillageStreet;
        cuts.set(whole, (cuts.get(whole) ?? new Set()).add(street));
      }
    }
    expect(cuts.size).toBeGreaterThan(3);
    for (const [whole, made] of cuts) {
      const ats = [...made].map((street) => street.cutAt as number);
      expect(made.size).toBeLessThanOrEqual(Math.ceil((whole.to - whole.from) / 10));
      // Only ever further on.
      ats.forEach((at, each) => {
        if (each > 0)
          expect(at - (ats[each - 1] as number)).toBeGreaterThanOrEqual(TAIL_CUT_METRES);
      });
    }
  });

  it('cuts the same tails on a loop’s second lap as on its first', () => {
    // A street a frame holds is the first lap's, whichever lap the rider is on.
    const profile = fallLoop();
    const total: number = profile.totalDistance;
    const fixture = fixtureOf('fallLoop()', profile, 6, true, total * 2);
    const tails = (lap: number): (readonly number[])[] => {
      const found: (readonly number[])[] = [];
      // From where they are all ahead, as every lap comes to them: a tail stays
      // cut until its street is.
      frameOf(fixture, lap * total + 200);
      for (let at = lap * total + 400; at < lap * total + 700; at += 6) {
        const { streets } = frameOf(fixture, at);
        found.push(streets.flatMap(({ cutAt }) => (cutAt === undefined ? [] : [cutAt])));
      }
      return found;
    };
    const first = tails(0);
    expect(first.filter((cut) => cut.length > 0).length).toBeGreaterThan(5);
    expect(tails(1)).toEqual(first);
  });

  it('leaves nobody and no tree on a tail that is cut off', () => {
    let people = 0;
    for (const { frame, cut } of cutFrames()) {
      for (const person of [...(frame.people?.near ?? []), ...(frame.people?.far ?? [])]) {
        if (person.on !== 'pavement' && person.on !== 'bench') continue;
        people += 1;
        expect(cut.some((street) => onCutTail(street, person.x, person.z, 2))).toBe(false);
      }
      for (const item of frame.scatter) {
        if (item.setting !== 'street') continue;
        expect(cut.some((street) => onCutTail(street, item.x, item.z, 4))).toBe(false);
      }
    }
    expect(people).toBeGreaterThan(100);
  });

  it('keeps a tail that the ground drawn over it hides, climbing', () => {
    const fixture = STREET_FIXTURES[0] as Fixture;
    let hidden = 0;
    for (const frame of framesOf(fixture)) {
      const ground = groundHeightReader(frame.terrain.mesh);
      const from = (frame.corridor.centre[0] as { along: number }).along;
      for (const street of frame.streets) {
        street.walks.forEach((walk, run) => {
          (street.walkAlongs[run] as Float64Array).forEach((along, point) => {
            const [x, y, z] = walk.subarray(point * 3, point * 3 + 3) as unknown as number[];
            const under = ground(x as number, z as number);
            if (along >= from || !(under - (y as number) > PAVEMENT_OFF_GROUND_METRES)) return;
            if (along >= (street.cutAt ?? 0)) hidden += 1;
          });
        });
      }
    }
    expect(hidden).toBeGreaterThan(500);
  });

  /** Every frame's streets, a metre apart, from `from` to `to`. */
  const ridden = (fixture: Fixture, from: number, to: number): ReadonlySet<VillageStreet>[] => {
    const frames: ReadonlySet<VillageStreet>[] = [];
    for (let at = from; at <= to; at += 1) frames.push(new Set(frameOf(fixture, at).streets));
    return frames;
  };
  /** How many times each street came into `frames`' lists after the first frame. */
  const arrivals = (frames: readonly ReadonlySet<VillageStreet>[]): Map<VillageStreet, number> => {
    const count = new Map<VillageStreet, number>();
    frames.forEach((held, at) => {
      if (at === 0) return;
      const last = frames[at - 1] as ReadonlySet<VillageStreet>;
      for (const street of held) {
        if (!last.has(street)) count.set(street, (count.get(street) ?? 0) + 1);
      }
    });
    return count;
  };

  it.each([
    [370, 500],
    [1_270, 1_310],
  ] as const)(
    'takes a pavement piece off at most once as the far end passes it, from %d m to %d m',
    (from, to) => {
      // Before: the piece from 768 to 864 m was shown, off, shown, off, shown,
      // off, shown between 446 and 483 m, and the last piece 11 times between
      // 1 279 and 1 299 m — the pavements' mesh built again at every turn.
      const fixture = STREET_FIXTURES[0] as Fixture;
      const frames = ridden(fixture, from, to);
      const count = arrivals(frames);
      expect(count.size).toBeGreaterThan(0);
      for (const times of count.values()) expect(times).toBe(1);
      // CONTROL: and a piece the far end is in was held back in some frame.
      const end = (at: number): number =>
        (frameOf(fixture, at).corridor.centre.at(-1) as { along: number }).along;
      const [arrived] = [...count.keys()] as [VillageStreet];
      const first = frames.findIndex((held) => held.has(arrived));
      expect(end(from + first)).toBeGreaterThan(arrived.from + 30);
    },
  );

  /**
   * The loop's first lap from 240 m to 400 m, a metre at a time, ridden by the
   * case that reads it alone and kept for the one that holds the second lap to
   * it (#4701: one case rode both). ⚠️ Each lap is ridden straight through:
   * what a frame takes off hangs on the frame before it.
   */
  let lap1: ReadonlySet<VillageStreet>[] | undefined;
  const firstLap = (): ReadonlySet<VillageStreet>[] => (lap1 ??= ridden(LOOP, 240, 400));

  it('shows a piece, takes it off and shows it again on a loop’s first lap: the control for its second', () => {
    expect(Math.max(...arrivals(firstLap()).values())).toBe(2);
  });

  it('takes the same pieces off on a loop’s second lap as on its first', () => {
    // `onTheDrawnRoad` reads the lap's copy of a street the frame holds.
    const total: number = LOOP.profile.totalDistance;
    const first = firstLap();
    const lap2 = ridden(LOOP, 240 + total, 400 + total);
    expect(lap2).toHaveLength(first.length);
    lap2.forEach((held, at) => expect([...held]).toEqual([...(first[at] as Set<VillageStreet>)]));
  });

  it.each([
    ['first lap', 20, LOOP.profile.totalDistance, 800],
    ['second lap', LOOP.profile.totalDistance, LOOP.until, 400],
  ] as const)(
    'draws every junction whose mouth is on the drawn road, on a loop’s %s',
    (_lap, first, end, least) => {
      // A junction taken off near an end comes back once the lap's copy of it
      // the frame holds is inside the drawn road. The fixture's are 70 m apart.
      const total: number = LOOP.profile.totalDistance;
      let inside = 0;
      for (let at: number = first; at < end; at += 10) {
        const frame = frameOf(LOOP, at);
        const from = (frame.corridor.centre[0] as { along: number }).along + 10;
        const to = (frame.corridor.centre.at(-1) as { along: number }).along - 10;
        const drawn = new Set(
          frame.sideRoads
            .filter((road) => road.laid?.shares !== undefined)
            .map((road) => Math.round(road.junction.along)),
        );
        for (let along = 35; along < total - 35; along += 70) {
          const ahead = (((along - from) % total) + total) % total;
          if (ahead >= to - from) continue;
          expect(drawn.has(along)).toBe(true);
          inside += 1;
        }
      }
      expect(inside).toBeGreaterThan(least);
    },
  );

  it('keeps every junction whose mouth is on the ground the frame draws, and hands the same list', () => {
    const fixture = STREET_FIXTURES[3] as Fixture;
    const frame = frameOf(fixture, 600);
    const arms = frame.sideRoads.filter((road) => road.laid?.shares !== undefined);
    expect(arms.length).toBeGreaterThan(4);
    const from = (frame.corridor.centre[0] as { along: number }).along;
    const to = (frame.corridor.centre.at(-1) as { along: number }).along;
    const { mesh } = frame.terrain;
    expect(armsOnTheDrawnRoad(arms, fixture.profile, from, to, mesh)).toBe(arms);
    // A span that holds none of them reads every mouth: each is beside its
    // own road here, within the verge's drop of the ground, and is kept —
    // as the arms of a junction just turned through are (#3133).
    expect(armsOnTheDrawnRoad(arms, fixture.profile, to, to, mesh)).toBe(arms);
    // CONTROL: the ground 5 m higher takes off every one read, and none that
    // is inside the span, whose mouth is on the road the frame draws.
    const raised: TerrainMesh = {
      ...mesh,
      vertices: mesh.vertices.map((value, at) => (at % 3 === 1 ? value + 5 : value)),
    };
    expect(armsOnTheDrawnRoad(arms, fixture.profile, from, to, raised)).toBe(arms);
    const kept = armsOnTheDrawnRoad(arms, fixture.profile, to, to, raised);
    // (One with no ground drawn under its mouth or its ramp reads nothing.)
    expect(kept.length).toBeLessThan(arms.length - 3);
    // Once off, off until its mouth is back on the drawn road, whatever the ground.
    expect(armsOnTheDrawnRoad(arms, fixture.profile, to, to, mesh)).toEqual(kept);
    expect(armsOnTheDrawnRoad(arms, fixture.profile, from, to, mesh)).toBe(arms);
    expect(armsOnTheDrawnRoad(arms, fixture.profile, to, to, mesh)).toBe(arms);
    expect(ARM_OFF_GROUND_METRES).toBeLessThan(5);
  });
});
