// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Cross streets — #1565. Read back through `sideRoadsAt` and `sceneFrame`,
 * the path a ride's frames take: where a junction is found and where none
 * is, the side roads' meshes at the fixture's own angles, what may not stand
 * on them, and what they cost.
 */

import { describe, expect, it } from 'vitest';

import { distanceOnRoute, elevationAt, metres, type RouteProfile } from '@onyourleft/domain';
import type { StreetFeature, StreetGrade } from '@onyourleft/map-features';

import {
  distanceToSideRoads,
  JUNCTION_TOLERANCE_METRES,
  leavesAtJunctionAngle,
  mappedJunctions,
  onSideRoad,
  resampled,
  SIDE_ROAD_END_WIDTH_SHARE,
  SIDE_ROAD_FADE_METRES,
  SIDE_ROAD_FRAME_TRIANGLES,
  SIDE_ROAD_LIFT_METRES,
  SIDE_ROAD_RAMP_METRES,
  SIDE_ROAD_METRES,
  SIDE_ROAD_SINK_METRES,
  SIDE_ROAD_TRIANGLES_PER_ARM,
  SIDE_ROAD_WIDTHS,
  SIDE_ROADS_PER_FRAME,
  sideRoadsAt,
  STREET_MAX_METRES,
  villageSideRoad,
  widthClassOf,
  type Junction,
  type SideRoad,
} from './cross-streets';
import { NO_LAND_CLASS, type LandClassMask } from './land-class';
import { RELIEF_CLEAR_METRES, terrainHeightAt, VERGE_DROP_METRES } from './landform';
import { BILLBOARD_FOOTPRINT } from './logo-board';
import { distanceToDrawnRoad } from './road-grid';
import { hairpinRoute, northRoute, valleyRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { sceneFrame } from './scene';
import {
  PLOT_METRES,
  siteAt,
  siteSpacing,
  STRUCTURE_FOOTPRINTS,
  villagePlots,
  type Site,
} from './settlements';
import { atStartLine } from './simulation';
import { corridorOrigin, drawnRoadFrame, MARKING_COLOUR } from './terrain';
import { waterways } from './waterways';
import type { WorldCorridor } from './world-data/corridor';

/** Six kilometres of level, low farmland running due north. */
const FARMLAND = northRoute(6_000, () => 40);
const ORIGIN = corridorOrigin(FARMLAND);
const SEED = scatterSeed(FARMLAND);

function roadAt(along: number, profile: RouteProfile = FARMLAND) {
  const frame = drawnRoadFrame(profile, corridorOrigin(profile), along);
  if (frame === undefined) throw new Error(`no road at ${String(along)}`);
  return { ...frame, forwardX: frame.normalZ, forwardZ: -frame.normalX };
}

/**
 * A straight street leaving the road at `along` on `side`, `angle` degrees
 * from the road's forward direction, from `from` metres out to `length`.
 */
function leaving(
  along: number,
  side: 1 | -1,
  angle: number,
  length: number,
  from = 0,
  kind = 'minor_road',
  kindDetail = 'residential',
): StreetFeature {
  const here = roadAt(along);
  const radians = (angle * Math.PI) / 180;
  const dx = here.forwardX * Math.cos(radians) + here.normalX * side * Math.sin(radians);
  const dz = here.forwardZ * Math.cos(radians) + here.normalZ * side * Math.sin(radians);
  return {
    kind,
    kindDetail,
    grade: 'ground',
    line: Float32Array.from([
      here.x + dx * from,
      here.z + dz * from,
      here.x + dx * length,
      here.z + dz * length,
    ]),
  };
}

/** A straight street right across the road at `along`, `half` metres each side, square to it. */
function across(
  along: number,
  half: number,
  kind = 'minor_road',
  grade: StreetGrade = 'ground',
  profile: RouteProfile = FARMLAND,
): StreetFeature {
  const here = roadAt(along, profile);
  return {
    kind,
    kindDetail: '',
    grade,
    line: Float32Array.from([
      here.x - here.normalX * half,
      here.z - here.normalZ * half,
      here.x + here.normalX * half,
      here.z + here.normalZ * half,
    ]),
  };
}

/** A street beside the road from `from` to `to`, `offset` metres out on the right. */
function beside(from: number, to: number, offset: number): StreetFeature {
  const points: number[] = [];
  for (let along = from; along <= to; along += 10) {
    const here = roadAt(along);
    points.push(here.x + here.normalX * offset, here.z + here.normalZ * offset);
  }
  return {
    kind: 'minor_road',
    kindDetail: 'residential',
    grade: 'ground',
    line: Float32Array.from(points),
  };
}

function corridorOf(
  streets: readonly StreetFeature[],
  covered: (x: number, z: number) => boolean = () => true,
  origin = ORIGIN,
): WorldCorridor {
  return {
    routeId: 'cross-streets-fixture',
    origin,
    covered,
    coveredBoxes: [],
    landUse: [],
    buildings: [],
    paths: [],
    streets,
  };
}

/** Every village of the farmland. */
function villagesOf(profile: RouteProfile = FARMLAND): readonly Site[] {
  const { sites } = siteSpacing(profile);
  const found: Site[] = [];
  for (let index = 0; index < sites; index += 1) {
    const site = siteAt(profile, scatterSeed(profile), index);
    if (site?.kind === 'village') found.push(site);
  }
  return found;
}

/** An odometer reading at least `clear` metres from every village's ground. */
function awayFromVillages(clear: number, after = 200): number {
  const villages = villagesOf();
  for (let along = after; along < FARMLAND.totalDistance - 200; along += 10) {
    if (villages.every((site) => Math.abs(site.centre - along) > site.half + clear)) return along;
  }
  throw new Error('no open country on the fixture');
}

/**
 * A side road's tarmac vertices, `[x, y, z]`, read off its mesh: its top
 * surface, so a skirt's foot under an edge is left out (the highest vertex
 * at each place in plan).
 */
function tarmac(road: SideRoad): [number, number, number][] {
  const { positions, colours } = road.mesh;
  const top = new Map<string, [number, number, number]>();
  for (let at = 0; at < positions.length / 3; at += 1) {
    // Paint is near white; tarmac is dark.
    if ((colours[at * 3] as number) > 0.5) continue;
    const x = positions[at * 3] as number;
    const y = positions[at * 3 + 1] as number;
    const z = positions[at * 3 + 2] as number;
    const key = `${x.toFixed(3)} ${z.toFixed(3)}`;
    const known = top.get(key);
    if (known === undefined || known[1] < y) top.set(key, [x, y, z]);
  }
  return [...top.values()];
}

/**
 * The heading of each of a side road's arms READ OFF ITS MESH: the tarmac on
 * each side of the road, from the junction to the vertices farthest out — in
 * degrees from the road's forward direction, by side.
 */
function meshAngles(road: SideRoad): Map<1 | -1, number> {
  const here = roadAt(road.junction.along);
  const angles = new Map<1 | -1, number>();
  for (const side of [1, -1] as const) {
    const mine = tarmac(road).filter(
      ([x, , z]) => ((x - here.x) * here.normalX + (z - here.z) * here.normalZ) * side > 0,
    );
    if (mine.length === 0) continue;
    const far = Math.max(...mine.map(([x, , z]) => Math.hypot(x - here.x, z - here.z)));
    const end = mine.filter(([x, , z]) => Math.hypot(x - here.x, z - here.z) > far - 6);
    const cx = end.reduce((sum, [x]) => sum + x, 0) / end.length;
    const cz = end.reduce((sum, [, , z]) => sum + z, 0) / end.length;
    const length = Math.hypot(cx - here.x, cz - here.z);
    const cosine = ((cx - here.x) * here.forwardX + (cz - here.z) * here.forwardZ) / length;
    angles.set(side, (Math.acos(cosine) * 180) / Math.PI);
  }
  return angles;
}

describe('where a mapped junction is — #1565', () => {
  const t = awayFromVillages(150);
  const cross = awayFromVillages(150, t + 300);
  const corridor = corridorOf([
    // A T on the right, leaning forward at 60°.
    leaving(t, 1, 60, 120),
    // A crossroads: one street straight across.
    across(cross, 120),
  ]);
  const junctions = mappedJunctions(corridor, FARMLAND, ORIGIN, SEED);

  it('finds a T and a crossroads, at their distances, sides and angles', () => {
    expect(junctions).toHaveLength(2);
    const [tee, crossing] = junctions as [Junction, Junction];
    expect(tee.along).toBeCloseTo(t, -0.5);
    expect(tee.arms.map((arm) => arm.side)).toEqual([1]);
    expect(tee.arms[0]?.angleDegrees).toBeCloseTo(60, 0);
    expect(crossing.along).toBeCloseTo(cross, -0.5);
    expect(crossing.arms.map((arm) => arm.side)).toEqual([-1, 1]);
    for (const arm of crossing.arms) expect(arm.angleDegrees).toBeCloseTo(90, 0);
    expect(junctions.every((junction) => junction.source === 'mapped')).toBe(true);
  });

  it('is built once a corridor: the same array after', () => {
    expect(mappedJunctions(corridor, FARMLAND, ORIGIN, SEED)).toBe(junctions);
  });

  it('finds none for a street along the route, beside it, too short, or not meeting it', () => {
    const along = awayFromVillages(150, cross + 300);
    const none = mappedJunctions(
      corridorOf([
        // The route's own street, mapped: on the route the whole way.
        beside(along, along + 200, 1),
        // A street beside the route, 30 m off it.
        beside(along, along + 200, 30),
        // A shallow fork, 20° off the road.
        leaving(along + 300, 1, 20, 120),
        // A shallow fork leaning back, 20° off the road behind.
        leaving(along + 400, -1, 160, 120),
        // A stub: 9 m past the tolerance.
        leaving(along + 500, -1, 90, JUNCTION_TOLERANCE_METRES + 6),
        // A street that ends short of the road, beyond the tolerance.
        leaving(along + 700, 1, 90, 120, JUNCTION_TOLERANCE_METRES + 2),
      ]),
      FARMLAND,
      ORIGIN,
      SEED,
    );
    expect(none).toEqual([]);
    // The control: the same street ending inside the tolerance is a T.
    const one = mappedJunctions(
      corridorOf([leaving(along + 700, 1, 90, 120, JUNCTION_TOLERANCE_METRES - 2)]),
      FARMLAND,
      ORIGIN,
      SEED,
    );
    expect(one).toHaveLength(1);
  });

  it('keeps an arm leaning back as far as the filter allows, and none past it', () => {
    const along = awayFromVillages(150, cross + 2_200);
    const back = mappedJunctions(
      corridorOf([leaving(along, -1, 140, 120)]),
      FARMLAND,
      ORIGIN,
      SEED,
    );
    expect(
      back.map((junction) => junction.arms.map((arm) => Math.round(arm.angleDegrees))),
    ).toEqual([[140]]);
  });

  it('finds none where the street crosses on a bridge or in a tunnel, or is a highway — grade separation', () => {
    const along = awayFromVillages(150, cross + 2_600);
    const separated = mappedJunctions(
      corridorOf([
        across(along, 120, 'major_road', 'bridge'),
        across(along + 200, 120, 'minor_road', 'tunnel'),
        // A motorway, even one a tile does not flag as a bridge.
        across(along + 400, 120, 'highway'),
      ]),
      FARMLAND,
      ORIGIN,
      SEED,
    );
    expect(separated).toEqual([]);
    // The control: the same streets at grade, and a major road for the motorway, are crossroads.
    const atGrade = mappedJunctions(
      corridorOf([
        across(along, 120, 'major_road'),
        across(along + 200, 120, 'minor_road'),
        across(along + 400, 120, 'major_road'),
      ]),
      FARMLAND,
      ORIGIN,
      SEED,
    );
    expect(atGrade.map((junction) => junction.arms.length)).toEqual([2, 2, 2]);
  });

  it('stops an arm short of another stretch of the route — a hairpin', () => {
    // Two legs 50 m apart; one street square across both.
    const radius = 25;
    const hairpin = hairpinRoute(radius);
    const origin = corridorOrigin(hairpin);
    const junctions = mappedJunctions(
      corridorOf(
        [across(200, 2 * radius + 100, 'minor_road', 'ground', hairpin)],
        () => true,
        origin,
      ),
      hairpin,
      origin,
      scatterSeed(hairpin),
    );
    expect(junctions).toHaveLength(2);
    const inner = junctions.flatMap((junction) =>
      junction.arms.map((arm) => {
        const n = arm.line.length;
        return Math.hypot(
          (arm.line[n - 2] as number) - (arm.line[0] as number),
          (arm.line[n - 1] as number) - (arm.line[1] as number),
        );
      }),
    );
    // Each leg's arm toward the other ends 15 m short of it, not at its 8 m tolerance.
    const short = inner.filter((length) => length < 2 * radius);
    expect(short).toHaveLength(2);
    for (const length of short) expect(length).toBeLessThanOrEqual(2 * radius - 15 + 0.5);
  });

  it('stops an arm where it would run into water — a street along a stream', () => {
    const valley = valleyRoute();
    const origin = corridorOrigin(valley);
    const seed = scatterSeed(valley);
    const stream = waterways(valley, seed, NO_LAND_CLASS).crossings[0];
    if (stream === undefined) throw new Error('the valley fixture has no stream');
    const find = (along: number): readonly Junction[] =>
      mappedJunctions(
        corridorOf([across(along, 120, 'minor_road', 'ground', valley)], () => true, origin),
        valley,
        origin,
        seed,
      );
    expect(find(stream.distance)).toEqual([]);
    // The control: the same street clear of the stream's channel is a crossroads.
    expect(find(stream.distance + 200).map((junction) => junction.arms.length)).toEqual([2]);
  });

  it('reads nothing where the land was not read', () => {
    expect(
      mappedJunctions(
        corridorOf([leaving(t, 1, 60, 120)], () => false),
        FARMLAND,
        ORIGIN,
        SEED,
      ),
    ).toEqual([]);
  });

  it('makes one arm of a street split at the junction’s node', () => {
    const at = awayFromVillages(150, cross + 1_500);
    const split = mappedJunctions(
      corridorOf([leaving(at, 1, 90, 120), leaving(at + 1, 1, 92, 120)]),
      FARMLAND,
      ORIGIN,
      SEED,
    );
    expect(split).toHaveLength(1);
    expect(split[0]?.arms).toHaveLength(1);
  });

  it('sizes each side road by its mapped width class', () => {
    expect(widthClassOf({ kind: 'highway', kindDetail: 'motorway' })).toBe('highway');
    expect(widthClassOf({ kind: 'major_road', kindDetail: 'primary' })).toBe('major');
    expect(widthClassOf({ kind: 'minor_road', kindDetail: 'residential' })).toBe('minor');
    expect(widthClassOf({ kind: 'minor_road', kindDetail: 'service' })).toBe('service');
    expect(widthClassOf({ kind: 'other', kindDetail: 'alley' })).toBe('service');
  });
});

describe('what a side road is — #1565', () => {
  const t = awayFromVillages(150);
  const cross = awayFromVillages(150, t + 300);
  const corridor = corridorOf([leaving(t, 1, 60, 120), across(cross, 120, 'major_road')]);
  const mapped = mappedJunctions(corridor, FARMLAND, ORIGIN, SEED);
  const roads = sideRoadsAt(FARMLAND, ORIGIN, SEED, t - 100, cross + 100, t, mapped);
  const mappedRoads = roads.filter((road) => road.junction.source === 'mapped');

  it('is drawn at the fixture’s angles, read back from its mesh', () => {
    expect(mappedRoads).toHaveLength(2);
    const [tee, crossing] = mappedRoads as [SideRoad, SideRoad];
    const teeAngles = meshAngles(tee);
    expect([...teeAngles.keys()]).toEqual([1]);
    expect(teeAngles.get(1)).toBeCloseTo(60, -0.5);
    const crossAngles = meshAngles(crossing);
    expect([...crossAngles.keys()].sort()).toEqual([-1, 1]);
    for (const angle of crossAngles.values()) expect(angle).toBeCloseTo(90, -0.5);
  });

  it('runs its stated length from the main road’s edge, at its width, and never on the carriageway', () => {
    const crossing = mappedRoads[1] as SideRoad;
    const here = roadAt(crossing.junction.along);
    const half = SIDE_ROAD_WIDTHS.major / 2;
    for (const [x, , z] of tarmac(crossing)) {
      expect(distanceToDrawnRoad(FARMLAND, ORIGIN, x, z, 10)).toBeGreaterThan(3.5 - 0.05);
      // Square to the road: every vertex within its half-width of the junction's normal line.
      const along = (x - here.x) * here.forwardX + (z - here.z) * here.forwardZ;
      expect(Math.abs(along)).toBeLessThanOrEqual(half + 0.05);
    }
    const out = tarmac(crossing).map(([x, , z]) =>
      Math.abs((x - here.x) * here.normalX + (z - here.z) * here.normalZ),
    );
    expect(Math.max(...out)).toBeCloseTo(3.5 + SIDE_ROAD_METRES, 0);
    expect(Math.min(...out)).toBeCloseTo(3.5, 1);
  });

  it('meets the road at its height, stands on the ground, and goes under it at its end', () => {
    const crossing = mappedRoads[1] as SideRoad;
    const here = roadAt(crossing.junction.along);
    const road = 40 - ORIGIN.elevation;
    for (const [x, y, z] of tarmac(crossing)) {
      const lateral = (x - here.x) * here.normalX + (z - here.z) * here.normalZ;
      const along = (x - here.x) * here.forwardX + (z - here.z) * here.forwardZ;
      const ground = terrainHeightAt(
        FARMLAND,
        ORIGIN,
        SEED,
        crossing.junction.along + along,
        lateral,
        NO_LAND_CLASS,
      );
      const out = Math.abs(lateral) - 3.5;
      if (out < 0.01) expect(y).toBeCloseTo(road + SIDE_ROAD_LIFT_METRES, 2);
      else if (out > SIDE_ROAD_RAMP_METRES && out < SIDE_ROAD_METRES - SIDE_ROAD_FADE_METRES) {
        // On the ground, and never more than the verge's drop above it.
        expect(y - ground).toBeGreaterThanOrEqual(SIDE_ROAD_LIFT_METRES - 1e-3);
        expect(y - ground).toBeLessThanOrEqual(SIDE_ROAD_LIFT_METRES + VERGE_DROP_METRES);
      } else if (out > SIDE_ROAD_METRES - 0.5) {
        expect(y - ground).toBeCloseTo(-SIDE_ROAD_SINK_METRES, 2);
      }
    }
  });

  it('follows ground falling away beside the road, with no step, and tapers at its end — #1993', () => {
    // A 6 % climb: the ground beside it takes a cross-slope (`landform.ts`
    // §`CROSS_SLOPE_PER_GRADE`), up one side and down the other, so one arm of
    // a crossroads runs over ground falling away from the road.
    const climb = northRoute(3_000, (along) => 40 + 0.06 * along);
    const origin = corridorOrigin(climb);
    const seed = scatterSeed(climb);
    const at = 1_500;
    const junctions = mappedJunctions(
      corridorOf([across(at, 120, 'major_road', 'ground', climb)], () => true, origin),
      climb,
      origin,
      seed,
    );
    const drawn = sideRoadsAt(climb, origin, seed, at - 100, at + 100, at, junctions).filter(
      (road) => road.junction.source === 'mapped',
    );
    expect(drawn).toHaveLength(1);
    const crossing = drawn[0] as SideRoad;
    const here = roadAt(crossing.junction.along, climb);
    const half = SIDE_ROAD_WIDTHS.major / 2;
    let falling = 0;
    // `forward` is the vertex's distance along the main road's direction from the junction.
    type Vertex = { out: number; y: number; ground: number; forward: number };
    for (const side of [1, -1] as const) {
      // Each edge of the arm, from the mouth out.
      const edges = new Map<1 | -1, Vertex[]>([
        [1, []],
        [-1, []],
      ]);
      for (const [x, y, z] of tarmac(crossing)) {
        const lateral = (x - here.x) * here.normalX + (z - here.z) * here.normalZ;
        if (lateral * side <= 0) continue;
        const along = (x - here.x) * here.forwardX + (z - here.z) * here.forwardZ;
        const ground = terrainHeightAt(
          climb,
          origin,
          seed,
          crossing.junction.along + along,
          lateral,
          NO_LAND_CLASS,
        );
        const out = Math.abs(lateral) - 3.5;
        edges.get(along >= 0 ? 1 : -1)?.push({ out, y, ground, forward: along });
        // Near the mouth it is still coming down from the road's height, over the verge's drop.
        if (out > 0.01 && out < SIDE_ROAD_RAMP_METRES / 2) {
          expect(y - ground).toBeGreaterThan(SIDE_ROAD_LIFT_METRES + 0.05);
        }
        // Past the ramp and before the fade: ON the ground, never held level over it.
        if (out > SIDE_ROAD_RAMP_METRES && out <= SIDE_ROAD_METRES - SIDE_ROAD_FADE_METRES) {
          expect(y - ground).toBeCloseTo(SIDE_ROAD_LIFT_METRES, 2);
          const road =
            elevationAt(climb, distanceOnRoute(climb, crossing.junction.along + along)) -
            origin.elevation;
          if (road - ground > 2) falling += 1;
        }
      }
      for (const edge of edges.values()) {
        edge.sort((a, b) => a.out - b.out);
        const last = edge.at(-1) as Vertex;
        // Non-vacuity: the edge runs the arm's whole length.
        expect(last.out).toBeCloseTo(SIDE_ROAD_METRES, 0);
        // No vertical step: from one row to the next it rises or falls little more than the ground does.
        for (let index = 1; index < edge.length; index += 1) {
          const a = edge[index - 1] as Vertex;
          const b = edge[index] as Vertex;
          expect(Math.abs(b.y - a.y)).toBeLessThan(Math.abs(b.ground - a.ground) + 0.15);
        }
        // Full width until the fade, and a quarter of it at the far end.
        for (const { out, forward } of edge) {
          if (out < SIDE_ROAD_METRES - SIDE_ROAD_FADE_METRES) {
            expect(Math.abs(forward)).toBeCloseTo(half, 2);
          }
        }
        expect(Math.abs(last.forward)).toBeCloseTo(half * SIDE_ROAD_END_WIDTH_SHARE, 2);
        // And under the ground there, by its sink.
        expect(last.y - last.ground).toBeCloseTo(-SIDE_ROAD_SINK_METRES, 2);
      }
    }
    // Non-vacuity: the ground really falls away beside one arm, by more than two metres.
    expect(falling).toBeGreaterThan(0);
  });

  it('keeps the whole ramp inside the landform clear band, where the ground never rises above the road — #1993', () => {
    // The blend has no floor: it keeps the tarmac above the ground only because
    // the ground within RELIEF_CLEAR_METRES of the road is never above the road
    // less the verge's drop. A longer ramp would bury an uphill arm mid-ramp.
    expect(3.5 + SIDE_ROAD_RAMP_METRES).toBeLessThanOrEqual(RELIEF_CLEAR_METRES);
  });

  it('stands on #1547’s levelled ground under mapped built-up land, not the unlevelled relief', () => {
    // Built-up everywhere: the ground beside the road is levelled to the road
    // less the verge, so the side road's far end, sunk into the ground, must
    // follow the levelled ground rather than the relief the mask flattened.
    const town: LandClassMask = {
      classAt: () => 'built-up',
      bareSurfaceAt: () => undefined,
      bareAcrossAt: () => 0,
      covered: () => true,
      inferredAt: () => false,
      wetlandAt: () => false,
      waterLines: [],
      protectedArea: () => false,
      parkLookAt: () => 'mown',
      builtUpDistances: (_points, count, into) => {
        into.fill(0, 0, count);
      },
      bytes: 0,
      // Non-zero: `landform.ts` reads the field only where some was measured.
      levellingBytes: 1,
    };
    const levelled = sideRoadsAt(FARMLAND, ORIGIN, SEED, t - 100, cross + 100, t, mapped, town);
    const crossing = levelled.filter((road) => road.junction.source === 'mapped')[1] as SideRoad;
    // Control: the same junction without the mask is a different mesh, so the relief there is not already level.
    const unlevelled = mappedRoads[1] as SideRoad;
    expect(crossing).not.toBe(unlevelled);
    const here = roadAt(crossing.junction.along);
    let ends = 0;
    let differs = 0;
    const plain = tarmac(unlevelled);
    tarmac(crossing).forEach(([x, y, z], at) => {
      const lateral = (x - here.x) * here.normalX + (z - here.z) * here.normalZ;
      const along = (x - here.x) * here.forwardX + (z - here.z) * here.forwardZ;
      if (Math.abs(y - (plain[at]?.[1] ?? y)) > 0.1) differs += 1;
      if (Math.abs(lateral) - 3.5 <= SIDE_ROAD_METRES - 0.5) return;
      const ground = terrainHeightAt(
        FARMLAND,
        ORIGIN,
        SEED,
        crossing.junction.along + along,
        lateral,
        town,
      );
      expect(y - ground).toBeCloseTo(-SIDE_ROAD_SINK_METRES, 2);
      ends += 1;
    });
    expect(ends).toBeGreaterThan(0);
    expect(differs).toBeGreaterThan(0);
  });

  it('carries a give-way line of the road’s own paint at each mouth', () => {
    for (const road of mappedRoads) {
      const { positions, colours } = road.mesh;
      const white = ((MARKING_COLOUR >> 16) & 0xff) / 255;
      const here = roadAt(road.junction.along);
      const paint: number[] = [];
      for (let at = 0; at < positions.length / 3; at += 1) {
        if ((colours[at * 3] as number) < 0.5) continue;
        paint.push(
          Math.abs(
            ((positions[at * 3] as number) - here.x) * here.normalX +
              ((positions[at * 3 + 2] as number) - here.z) * here.normalZ,
          ),
        );
      }
      expect(white).toBeGreaterThan(0.9);
      expect(paint.length).toBeGreaterThan(0);
      // Just past the mouth: within four metres of the main road's edge, and the arm's half-width.
      const half = Math.max(
        ...road.junction.arms.map((arm) => SIDE_ROAD_WIDTHS[arm.widthClass] / 2),
      );
      for (const out of paint) expect(out).toBeLessThan(3.5 + 4 + half);
    }
  });

  it('costs each arm no more than its stated triangles, and a frame no more than its own', () => {
    // The heaviest a junction can be: a major road (a highway is never one), square and at
    // the shallowest angle kept.
    const at = awayFromVillages(150, cross + 1_500);
    const heavy = mappedJunctions(
      corridorOf([
        across(at, 120, 'major_road'),
        leaving(at + 400, 1, 31, 150, 0, 'major_road', 'primary'),
      ]),
      FARMLAND,
      ORIGIN,
      SEED,
    );
    const built = sideRoadsAt(FARMLAND, ORIGIN, SEED, at - 50, at + 450, at, heavy);
    const arms = built.flatMap((road) => road.junction.arms);
    expect(arms.length).toBeGreaterThanOrEqual(3);
    for (const road of built) {
      expect(road.mesh.indices.length / 3).toBeLessThanOrEqual(
        road.junction.arms.length * SIDE_ROAD_TRIANGLES_PER_ARM,
      );
    }
    // Non-vacuity: the heaviest arm is near the bound, not far under it.
    const square = built.find((road) => road.junction.arms.length === 2) as SideRoad;
    expect(square.mesh.indices.length / 3 / 2).toBeGreaterThan(SIDE_ROAD_TRIANGLES_PER_ARM * 0.8);
    expect(SIDE_ROAD_FRAME_TRIANGLES).toBe(2_880);
  });

  it('draws at most its arms a frame, nearest the rider first', () => {
    const from = awayFromVillages(200, 1_000);
    const streets: StreetFeature[] = [];
    for (let along = from; along < from + 600; along += 20) streets.push(across(along, 100));
    const many = mappedJunctions(corridorOf(streets), FARMLAND, ORIGIN, SEED);
    expect(many.length).toBeGreaterThan(SIDE_ROADS_PER_FRAME / 2);
    const drawn = sideRoadsAt(FARMLAND, ORIGIN, SEED, from - 60, from + 600, from + 300, many);
    const arms = drawn.reduce((sum, road) => sum + road.junction.arms.length, 0);
    expect(arms).toBeLessThanOrEqual(SIDE_ROADS_PER_FRAME);
    expect(arms).toBeGreaterThan(SIDE_ROADS_PER_FRAME - 2);
    const gaps = drawn.map((road) => Math.abs(road.junction.along - (from + 300)));
    const kept = Math.max(...gaps);
    for (const junction of many) {
      if (!drawn.some((road) => road.junction === junction)) {
        expect(Math.abs(junction.along - (from + 300))).toBeGreaterThanOrEqual(kept);
      }
    }
  });

  it('stops resampling at STREET_MAX_METRES, so a hostile tile cannot exhaust memory', () => {
    const from = awayFromVillages(200, 1_000);
    const hostile: StreetFeature = {
      kind: 'minor_road',
      kindDetail: '',
      grade: 'ground',
      line: Float32Array.from([9e5, 9e5, 9e5 + STREET_MAX_METRES * 2, 9e5]),
    };
    const after = mappedJunctions(corridorOf([hostile, across(from, 100)]), FARMLAND, ORIGIN, SEED);
    expect(after).toHaveLength(0);
    const before = mappedJunctions(
      corridorOf([across(from, 100), hostile]),
      FARMLAND,
      ORIGIN,
      SEED,
    );
    expect(before.length).toBeGreaterThan(0);
  });

  it('spends that bound near the road alone: far streets read first cost a junction nothing — #3106', () => {
    const from = awayFromVillages(200, 1_000);
    // 410 km of street two kilometres and more off the road, in 10 m
    // segments as a mapped street's are: what an open-world ride's far
    // blocks hold, and they are read before the block the rider is in.
    const far: StreetFeature[] = Array.from({ length: 205 }, (_, index) =>
      beside(0, 2_000, 2_000 + index * 20),
    );
    let metres = 0;
    for (const each of far) {
      for (let at = 0; at + 3 < each.line.length; at += 2) {
        metres += Math.hypot(
          (each.line[at + 2] as number) - (each.line[at] as number),
          (each.line[at + 3] as number) - (each.line[at + 1] as number),
        );
      }
    }
    expect(metres).toBeGreaterThan(STREET_MAX_METRES);
    const junctions = mappedJunctions(
      corridorOf([...far, across(from, 100)]),
      FARMLAND,
      ORIGIN,
      SEED,
    );
    // The street across the road, read last, is a crossroads: an arm each side.
    expect(junctions).toHaveLength(1);
    expect(junctions[0]?.arms).toHaveLength(2);
    expect(Math.abs((junctions[0]?.along ?? 0) - from)).toBeLessThan(1);
  });

  it('reads a fork as no junction’s arm, and a street at 30° and more as one — #3106', () => {
    const from = awayFromVillages(200, 1_000);
    const leaves = (angle: number): boolean => {
      const street = leaving(from, 1, angle, 200);
      const points = resampled(street.line, { metres: STREET_MAX_METRES });
      return leavesAtJunctionAngle(points, 0, 2, FARMLAND, ORIGIN);
    };
    expect(leaves(20)).toBe(false);
    expect(leaves(160)).toBe(false);
    expect(leaves(31)).toBe(true);
    expect(leaves(90)).toBe(true);
    expect(leaves(149)).toBe(true);
    // And it is the junctions' own rule: an arm exactly where it says so.
    for (const angle of [20, 31, 90, 149, 160]) {
      const found = mappedJunctions(
        corridorOf([leaving(from, 1, angle, 200)]),
        FARMLAND,
        ORIGIN,
        SEED,
      );
      expect(found.length > 0, String(angle)).toBe(leaves(angle));
    }
  });

  it('is the same objects every call', () => {
    const again = sideRoadsAt(FARMLAND, ORIGIN, SEED, t - 100, cross + 100, t, mapped);
    again.forEach((road, index) => expect(road).toBe(roads[index]));
  });
});

describe('a procedural village’s crossroads — #1565', () => {
  const villages = villagesOf();

  it('stands one crossroads at the centre of every village, square to the road', () => {
    expect(villages.length).toBeGreaterThan(0);
    for (const village of villages) {
      const roads = sideRoadsAt(
        FARMLAND,
        ORIGIN,
        SEED,
        village.centre - 100,
        village.centre + 100,
        village.centre,
      ).filter((road) => road.junction.source === 'village');
      expect(roads).toHaveLength(1);
      const [road] = roads as [SideRoad];
      expect(road.junction.along).toBeCloseTo(village.centre, 5);
      const angles = meshAngles(road);
      expect([...angles.keys()].sort()).toEqual([-1, 1]);
      for (const angle of angles.values()) expect(angle).toBeCloseTo(90, -0.5);
    }
  });

  it('takes the village’s middle plot on both sides: nothing is built there, and the shops stand either side of it', () => {
    let shops = 0;
    for (const village of villages) {
      const plots = villagePlots(SEED, village);
      expect(plots.length).toBeGreaterThan(0);
      for (const plot of plots) {
        expect(Math.abs(plot.along - village.centre), plot.kind).toBeGreaterThan(PLOT_METRES - 1);
      }
      // #1566: the plots either side of the crossroads, both sides of the road.
      for (const plot of plots.filter((each) => each.kind === 'shop-row')) {
        shops += 1;
        expect(Math.abs(plot.along - village.centre)).toBeCloseTo(PLOT_METRES, 5);
      }
    }
    expect(shops).toBe(4 * villages.length);
  });

  it('is the side road drawn for the village, and measures a point to its edge — #1690', () => {
    for (const village of villages) {
      const [drawn] = sideRoadsAt(
        FARMLAND,
        ORIGIN,
        SEED,
        village.centre - 100,
        village.centre + 100,
        village.centre,
      ).filter((road) => road.junction.source === 'village') as [SideRoad];
      const own = villageSideRoad(FARMLAND, ORIGIN, SEED, village);
      expect(own.segments.length).toBeGreaterThan(0);
      expect([...own.segments]).toEqual([...drawn.segments]);
      expect([...own.halfWidths]).toEqual([...drawn.halfWidths]);
    }
    const road = villageSideRoad(FARMLAND, ORIGIN, SEED, villages[0] as Site);
    const half = SIDE_ROAD_WIDTHS.minor / 2;
    // On an arm's centreline is minus its half-width; square off it, the rest.
    const [ax, az, bx, bz] = road.segments as unknown as [number, number, number, number];
    const mx = (ax + bx) / 2;
    const mz = (az + bz) / 2;
    expect(distanceToSideRoads([road], mx, mz)).toBeCloseTo(-half, 6);
    const length = Math.hypot(bx - ax, bz - az);
    const across = { x: -(bz - az) / length, z: (bx - ax) / length };
    expect(distanceToSideRoads([road], mx + across.x * 5, mz + across.z * 5)).toBeCloseTo(
      5 - half,
      6,
    );
    expect(distanceToSideRoads([], mx, mz)).toBe(Number.POSITIVE_INFINITY);
  });

  it('is in every frame that can see it, with no map data at all', () => {
    const village = villages[0] as Site;
    const start = atStartLine(FARMLAND);
    const frame = sceneFrame({
      profile: FARMLAND,
      origin: ORIGIN,
      state: { ...start, ride: { ...start.ride, distance: metres(village.centre - 50) } },
    });
    expect(frame.sideRoads.map((road) => road.junction.source)).toContain('village');
  });

  it('stands no house, wall, hedge, signpost, tree or billboard on its side roads', () => {
    const start = atStartLine(FARMLAND);
    let roads = 0;
    let items = 0;
    for (let distance = 0; distance < FARMLAND.totalDistance; distance += 100) {
      const frame = sceneFrame({
        profile: FARMLAND,
        origin: ORIGIN,
        state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
      });
      roads += frame.sideRoads.length;
      items += frame.scatter.length;
      for (const item of frame.scatter) {
        const footprint = (STRUCTURE_FOOTPRINTS as Record<string, typeof BILLBOARD_FOOTPRINT>)[
          item.kind
        ] ?? { x: 0, back: 0, front: 0 };
        expect(onSideRoad(frame.sideRoads, item, footprint, 0), item.kind).toBe(false);
      }
      for (const board of frame.billboards) {
        expect(onSideRoad(frame.sideRoads, board, BILLBOARD_FOOTPRINT, 0)).toBe(false);
      }
    }
    expect(roads).toBeGreaterThan(0);
    expect(items).toBeGreaterThan(0);
  });
});

describe('what may not stand on a mapped side road — #1565', () => {
  it('clears the trees, the walls and the hedges a frame would stand on it', () => {
    // A crossroads in open country, every 40 m along a kilometre of fields:
    // where the scenery stands, some of it would stand on them.
    const from = awayFromVillages(250, 1_000);
    const streets: StreetFeature[] = [];
    for (let along = from; along < from + 400; along += 40) streets.push(across(along, 100));
    const corridor = corridorOf(streets);
    const start = atStartLine(FARMLAND);
    const at = (worldCorridor?: WorldCorridor) =>
      sceneFrame({
        profile: FARMLAND,
        origin: ORIGIN,
        state: { ...start, ride: { ...start.ride, distance: metres(from + 100) } },
        ...(worldCorridor === undefined ? {} : { worldCorridor }),
      });
    const withRoads = at(corridor);
    expect(withRoads.sideRoads.filter((road) => road.junction.source === 'mapped').length).toBe(
      streets.length,
    );
    const onIt = (frame: ReturnType<typeof at>) =>
      frame.scatter.filter((item) =>
        onSideRoad(
          withRoads.sideRoads,
          item,
          (STRUCTURE_FOOTPRINTS as Record<string, typeof BILLBOARD_FOOTPRINT>)[item.kind] ?? {
            x: 0,
            back: 0,
            front: 0,
          },
          0,
        ),
      );
    // The control: with no streets, the same frame stands things there.
    expect(onIt(at()).length).toBeGreaterThan(0);
    expect(onIt(withRoads)).toEqual([]);
  });

  it('takes a billboard off a side road mapped through it', () => {
    const start = atStartLine(FARMLAND);
    const at = (distance: number, worldCorridor?: WorldCorridor) =>
      sceneFrame({
        profile: FARMLAND,
        origin: ORIGIN,
        state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
        ...(worldCorridor === undefined ? {} : { worldCorridor }),
      });
    let board: { along: number; x: number; z: number } | undefined;
    for (
      let distance = 0;
      distance < FARMLAND.totalDistance && board === undefined;
      distance += 200
    ) {
      board = at(distance).billboards[0];
    }
    expect(board).toBeDefined();
    const { along } = board as { along: number };
    // The control: with no streets, the board stands.
    const without = at(along - 50).billboards;
    expect(without.some((each) => each.along === along)).toBe(true);
    const through = at(along - 50, corridorOf([across(along, 100)]));
    expect(through.sideRoads.some((road) => road.junction.source === 'mapped')).toBe(true);
    expect(through.billboards.some((each) => each.along === along)).toBe(false);
  });

  it('leaves the world unchanged where the corridor has no streets', () => {
    const start = atStartLine(FARMLAND);
    const village = villagesOf()[0] as Site;
    for (const distance of [500, village.centre, 3_000]) {
      const state = { ...start, ride: { ...start.ride, distance: metres(distance) } };
      // #3319: with no scatter budget to bind, for the reason below.
      const scatterItems = Number.POSITIVE_INFINITY;
      const none = sceneFrame({ profile: FARMLAND, origin: ORIGIN, state, scatterItems });
      const empty = sceneFrame({
        profile: FARMLAND,
        origin: ORIGIN,
        state,
        worldCorridor: corridorOf([]),
        scatterItems,
      });
      expect(empty.sideRoads).toEqual(none.sideRoads);
      // #3319: a village's street trees stand beside its pavements, and a
      // corridor that maps no footway lays none (#1551) — so they are not
      // this case's, nor is the share of a binding budget they would take
      // from the natural scenery: every other item is unchanged.
      const unplanted = (frame: typeof none) =>
        frame.scatter.filter((item) => item.setting !== 'street');
      expect(unplanted(empty)).toEqual(unplanted(none));
      expect(empty.streets).toEqual([]);
      expect(empty.scatter.some((item) => item.setting === 'street')).toBe(false);
    }
  });
});
