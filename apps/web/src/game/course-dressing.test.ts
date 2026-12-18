// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `course-dressing.ts` — #2389: arches, banners and flags placed by a seeded
 * rule along a route. The same route and seed give the same placement; no
 * piece stands in the carriageway, the water, a structure, a tight bend or a
 * mapped town; an arch is clear above the road and never over another
 * stretch of it; and a frame carries a bounded number of whole pieces.
 */

import { describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  distanceOnRoute,
  geographicPosition,
  metres,
  routeProfile,
  type RoutePoint,
  type RouteProfile,
} from '@onyourleft/domain';

import { footprintsMeet, turnAt } from './billboards';
import {
  ARCH_CLEAR_METRES,
  DRESSING_FOOTPRINTS,
  DRESSING_LATERAL_METRES,
  DRESSING_PALETTES,
  DRESSING_PER_FRAME,
  SIGN_MARGIN_METRES,
  STATION_JITTER_METRES,
  STRUCTURE_MARGIN_METRES,
  courseDressingAt,
  dressingClearOf,
  dressingParts,
  nearestDressing,
  type DressingPiece,
} from './course-dressing';
import { decorationShapeTriangles } from './three-renderer';
import { UNCACHED_SIDE_ROAD_CLEARANCE } from './cross-streets';
import { NO_LAND_CLASS, type LandClassMask } from './land-class';
import { ROAD_CLEARANCE_METRES, terrainHeightAt } from './landform';
import { BILLBOARD_FOOTPRINT } from './logo-board';
import { COURSE_DRESSING_TRIANGLES } from './realistic-budget';
import { drawnRoadPoints, otherRoadWithin } from './road-grid';
import type { RoadSign } from './road-signs';
import { FIXTURE_LATITUDE, circuitRoute, northRoute, valleyRoute } from './route-fixtures-testing';
import { scatterSeed, TIGHT_BEND_RADIANS_PER_METRE } from './scatter';
import { sceneFrame } from './scene';
import {
  SETTLEMENT_SPACING_METRES,
  STRUCTURE_FOOTPRINTS,
  footprintClearance,
  structuresAt,
} from './settlements';
import { atStartLine } from './simulation';
import { corridorOrigin, drawnRoadFrame, ROAD_WIDTH_METRES } from './terrain';
import { inWater, waterways } from './waterways';

const METRES_PER_DEGREE_LATITUDE = 111_320;
const PER_LONGITUDE = METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);

/** A route from `(north, east)` metre pairs, level. */
function routeThrough(path: readonly (readonly [number, number])[], loop = false): RouteProfile {
  const points: RoutePoint[] = path.map(([north, east]) => ({
    position: geographicPosition(
      degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
      degreesLongitude(-0.12 + east / PER_LONGITUDE),
    ),
    elevation: altitudeMetres(20),
  }));
  return routeProfile(points, { loop });
}

/** Every 10 m from `from` to `to`, in a straight line, `from` included and `to` not. */
function leg(
  from: readonly [number, number],
  to: readonly [number, number],
): (readonly [number, number])[] {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const steps = Math.max(1, Math.round(length / 10));
  return Array.from({ length: steps }, (_, at) => [
    from[0] + ((to[0] - from[0]) * at) / steps,
    from[1] + ((to[1] - from[1]) * at) / steps,
  ]);
}

/**
 * A road that crosses itself: 2.1 km in all, so three settlement sites of
 * 700 m and two boundaries, the first at 700 m — where the road, having gone
 * on north, east, south and back west, crosses its own first leg 600 m later.
 */
function crossingAtTheBoundary(): RouteProfile {
  return routeThrough([
    ...leg([0, 0], [900, 0]),
    ...leg([900, 0], [900, 100]),
    ...leg([900, 100], [700, 100]),
    ...leg([700, 100], [700, -300]),
    ...leg([700, -300], [200, -300]),
    [200, -300],
  ]);
}

/** A road that never stops bending: a sine wave about due north, level. */
function wiggleRoute(length: number, amplitude: number, wavelength: number): RouteProfile {
  const path: [number, number][] = [];
  for (let north = 0; north <= length; north += 5) {
    path.push([north, amplitude * Math.sin((north / wavelength) * Math.PI * 2)]);
  }
  return routeThrough(path);
}

const STRAIGHT = northRoute(8_000, () => 0);
const VALLEY = valleyRoute();
const CIRCUIT = circuitRoute(600);
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

/** Every piece on a whole route, for `seed`. */
function everyPiece(
  profile: RouteProfile,
  seed: number,
  land = NO_LAND_CLASS,
): readonly DressingPiece[] {
  return courseDressingAt(profile, corridorOrigin(profile), seed, 0, profile.totalDistance, land);
}

/** Every piece on every fixture and seed above. */
function everywhere(): {
  readonly profile: RouteProfile;
  readonly seed: number;
  readonly piece: DressingPiece;
}[] {
  return [STRAIGHT, VALLEY, CIRCUIT].flatMap((profile) =>
    SEEDS.flatMap((seed) => everyPiece(profile, seed).map((piece) => ({ profile, seed, piece }))),
  );
}

/** Where an arch's posts stand, from its own yaw: its `x` is `(cos, −sin)`. */
function postsOf(arch: DressingPiece): readonly { x: number; z: number; rotation: number }[] {
  return [1, -1].map((side) => ({
    x: arch.x + side * DRESSING_LATERAL_METRES * Math.cos(arch.rotation),
    z: arch.z - side * DRESSING_LATERAL_METRES * Math.sin(arch.rotation),
    rotation: arch.rotation,
  }));
}

describe('the course dressing, placed by a seeded rule — #2389', () => {
  it('gives the same placement for the same route and seed, and another for another seed', () => {
    for (const profile of [STRAIGHT, VALLEY, CIRCUIT]) {
      for (const seed of SEEDS) {
        const once = everyPiece(profile, seed);
        // A route rebuilt from the same points, so nothing is shared by identity.
        const again = courseDressingAt(
          profile,
          corridorOrigin(profile),
          seed,
          0,
          profile.totalDistance,
        );
        expect(JSON.stringify(again)).toBe(JSON.stringify(once));
      }
    }
    const rebuilt = northRoute(8_000, () => 0);
    expect(JSON.stringify(everyPiece(rebuilt, 3))).toBe(JSON.stringify(everyPiece(STRAIGHT, 3)));
    // Non-vacuity: there is dressing to compare, and the seed moves it.
    const placements = SEEDS.map((seed) => JSON.stringify(everyPiece(STRAIGHT, seed)));
    expect(everyPiece(STRAIGHT, 1).length).toBeGreaterThan(20);
    expect(new Set(placements).size).toBe(SEEDS.length);
  });

  it('dresses a long route with every kind: arches, banners and flags', () => {
    const kinds = new Set(
      SEEDS.flatMap((seed) => everyPiece(STRAIGHT, seed).map((each) => each.kind)),
    );
    expect([...kinds].sort()).toEqual(['arch', 'banner', 'flag']);
    // About a station a kilometre and a half: the boundaries every 700 m, 70 % taken.
    const arches = SEEDS.map(
      (seed) => everyPiece(STRAIGHT, seed).filter((each) => each.kind === 'arch').length,
    );
    expect(Math.max(...arches)).toBeGreaterThanOrEqual(3);
  });

  it('stands only about a boundary between two settlement sites, where no village can be', () => {
    const span =
      STRAIGHT.totalDistance / Math.round(STRAIGHT.totalDistance / SETTLEMENT_SPACING_METRES);
    for (const seed of SEEDS) {
      for (const piece of everyPiece(STRAIGHT, seed)) {
        const boundary = Math.round(piece.along / span);
        expect(boundary).toBeGreaterThan(0);
        // A station's farthest flag is 26 m + 4 × 11 m before its middle.
        expect(boundary * span - piece.along).toBeLessThanOrEqual(70 + STATION_JITTER_METRES);
        expect(piece.along - boundary * span).toBeLessThanOrEqual(STATION_JITTER_METRES);
      }
    }
  });

  it('is a partition: two adjacent spans hold exactly the whole route’s pieces', () => {
    const origin = corridorOrigin(STRAIGHT);
    for (const seed of SEEDS) {
      const whole = everyPiece(STRAIGHT, seed);
      for (const cut of [700, 1_400, 2_183, 4_000]) {
        const halves = [
          ...courseDressingAt(STRAIGHT, origin, seed, 0, cut),
          ...courseDressingAt(STRAIGHT, origin, seed, cut, STRAIGHT.totalDistance),
        ];
        expect(JSON.stringify(halves)).toBe(JSON.stringify(whole));
      }
    }
  });

  it('dresses lap two of a loop as lap one', () => {
    const origin = corridorOrigin(CIRCUIT);
    const lap = CIRCUIT.totalDistance;
    for (const seed of SEEDS) {
      const one = courseDressingAt(CIRCUIT, origin, seed, 0, lap);
      const two = courseDressingAt(CIRCUIT, origin, seed, lap, 2 * lap);
      expect(two.map((each) => ({ ...each, along: each.along - lap }))).toEqual(
        one.map((each) => ({ ...each, along: expect.closeTo(each.along, 6) as number })),
      );
    }
    expect(SEEDS.some((seed) => everyPiece(CIRCUIT, seed).length > 0)).toBe(true);
  });
});

describe('where a piece may not stand — #2389', () => {
  it('never in the carriageway: every footprint, and each of an arch’s posts, off every stretch of the road', () => {
    let measured = 0;
    for (const { profile, piece } of everywhere()) {
      const origin = corridorOrigin(profile);
      const footings =
        piece.kind === 'arch'
          ? postsOf(piece).map((at) => ({ at, footprint: { x: 0.25, back: -0.25, front: 0.25 } }))
          : [{ at: piece, footprint: DRESSING_FOOTPRINTS[piece.kind] }];
      for (const { at, footprint } of footings) {
        expect(footprintClearance(profile, origin, at, footprint)).toBeGreaterThanOrEqual(
          ROAD_CLEARANCE_METRES,
        );
        measured += 1;
      }
    }
    expect(measured).toBeGreaterThan(200);
  });

  it('never between two stretches of the road that run close: the other leg is a carriageway too', () => {
    // Out 1.4 km north and back 8 m east of it, so a verge piece on the
    // inside stands 3.5 m from the other leg's centreline. The boundaries are
    // at about 700 m on each leg, and at the turn, which is a tight bend.
    const legs = routeThrough([
      ...leg([0, 0], [1_400, 0]),
      ...leg([1_400, 0], [1_400, 8]),
      ...leg([1_400, 8], [0, 8]),
      [0, 8],
    ]);
    const origin = corridorOrigin(legs);
    let outside = 0;
    for (const seed of SEEDS) {
      for (const piece of everyPiece(legs, seed)) {
        expect(piece.kind).not.toBe('arch');
        expect(
          footprintClearance(legs, origin, piece, DRESSING_FOOTPRINTS[piece.kind as 'flag']),
        ).toBeGreaterThanOrEqual(ROAD_CLEARANCE_METRES);
        outside += 1;
      }
    }
    // Non-vacuity: the outer verges are dressed; only the inner ones are not.
    expect(outside).toBeGreaterThan(10);
  });

  it('stands a verge piece on its own verge, facing the road, and an arch across it', () => {
    for (const { profile, piece } of everywhere()) {
      const origin = corridorOrigin(profile);
      const frame = drawnRoadFrame(profile, origin, distanceOnRoute(profile, piece.along));
      if (frame === undefined) throw new Error('no road under a piece');
      const lateral = (piece.x - frame.x) * frame.normalX + (piece.z - frame.z) * frame.normalZ;
      if (piece.kind === 'arch') {
        expect(Math.abs(lateral)).toBeLessThan(1e-6);
        // Its posts on the road's normal, either side.
        const posts = postsOf(piece).map(
          (post) => (post.x - frame.x) * frame.normalX + (post.z - frame.z) * frame.normalZ,
        );
        expect(posts[0]).toBeCloseTo(DRESSING_LATERAL_METRES, 6);
        expect(posts[1]).toBeCloseTo(-DRESSING_LATERAL_METRES, 6);
      } else {
        expect(lateral).toBeCloseTo(DRESSING_LATERAL_METRES * piece.side, 6);
        // Its face, `(sin, cos)` of its yaw, toward the centreline.
        const towardRoad =
          Math.sin(piece.rotation) * frame.normalX * piece.side +
          Math.cos(piece.rotation) * frame.normalZ * piece.side;
        expect(towardRoad).toBeCloseTo(-1, 6);
      }
    }
  });

  it('holds an arch’s beam ARCH_CLEAR_METRES above the road, standing on its lower post', () => {
    let arches = 0;
    for (const { profile, seed, piece } of everywhere()) {
      if (piece.kind !== 'arch') continue;
      arches += 1;
      const origin = corridorOrigin(profile);
      const at = distanceOnRoute(profile, piece.along);
      const road = terrainHeightAt(profile, origin, seed, at, 0, NO_LAND_CLASS);
      const beamBottom = piece.y + piece.height - 1.1;
      expect(beamBottom - road).toBeCloseTo(ARCH_CLEAR_METRES, 6);
      const feet = [1, -1].map((side) =>
        terrainHeightAt(profile, origin, seed, at, side * DRESSING_LATERAL_METRES, NO_LAND_CLASS),
      );
      // Set into the ground under the lower post, so neither post floats.
      expect(piece.y).toBeLessThan(Math.min(...feet));
      // Its posts reach the beam: the arch's own parts say so.
      const [post] = dressingParts(piece);
      expect(post?.size[1]).toBeCloseTo(piece.height, 6);
    }
    expect(arches).toBeGreaterThan(5);
    // On the valley the ground climbs away from the road, and the arch is still clear.
    expect(everyPiece(VALLEY, 1).some((piece) => piece.kind === 'arch')).toBe(true);
  });

  it('never in the water', () => {
    for (const { profile, seed, piece } of everywhere()) {
      const at = distanceOnRoute(profile, piece.along);
      const ways = waterways(profile, seed, NO_LAND_CLASS);
      const laterals =
        piece.kind === 'arch'
          ? [DRESSING_LATERAL_METRES, -DRESSING_LATERAL_METRES]
          : [DRESSING_LATERAL_METRES * piece.side];
      for (const lateral of laterals) expect(inWater(ways, profile, at, lateral)).toBe(false);
    }
  });

  it('never on a tight bend', () => {
    const wiggle = wiggleRoute(6_000, 40, 150);
    const origin = corridorOrigin(wiggle);
    let tight = 0;
    for (let at = 0; at < wiggle.totalDistance; at += 25) {
      const turn = turnAt(wiggle, origin, at);
      if (turn !== undefined && Math.abs(turn) > TIGHT_BEND_RADIANS_PER_METRE) tight += 1;
    }
    // Non-vacuity: the fixture is tight for a good share of its length.
    expect(tight).toBeGreaterThan(20);
    for (const seed of SEEDS) {
      for (const piece of everyPiece(wiggle, seed)) {
        const turn = turnAt(wiggle, origin, distanceOnRoute(wiggle, piece.along));
        expect(Math.abs(turn ?? Infinity)).toBeLessThanOrEqual(TIGHT_BEND_RADIANS_PER_METRE);
      }
    }
  });

  it('never meets a structure: no wall, hedge, signpost or building within its margin', () => {
    let near = 0;
    for (const { profile, seed, piece } of everywhere()) {
      const origin = corridorOrigin(profile);
      const structures = structuresAt(profile, origin, seed, piece.along - 80, piece.along + 80, {
        maxItems: Number.POSITIVE_INFINITY,
        riderMetres: piece.along,
      });
      near += structures.length;
      const footings =
        piece.kind === 'arch'
          ? postsOf(piece).map((at) => ({ at, footprint: { x: 0.25, back: -0.25, front: 0.25 } }))
          : [{ at: piece, footprint: DRESSING_FOOTPRINTS[piece.kind] }];
      for (const { at, footprint } of footings) {
        for (const item of structures) {
          expect(
            footprintsMeet(
              at,
              footprint,
              item,
              STRUCTURE_FOOTPRINTS[item.kind as keyof typeof STRUCTURE_FOOTPRINTS],
              STRUCTURE_MARGIN_METRES,
            ),
          ).toBe(false);
        }
      }
    }
    // Non-vacuity: field edges run beside the dressing on these fixtures.
    expect(near).toBeGreaterThan(100);
  });

  it('never raises an arch over another stretch of the road', () => {
    const crossing = crossingAtTheBoundary();
    const origin = corridorOrigin(crossing);
    const road = drawnRoadPoints(crossing, origin);
    let crossed = 0;
    let arches = 0;
    for (let seed = 1; seed <= 64; seed += 1) {
      for (const piece of everyPiece(crossing, seed)) {
        if (piece.kind !== 'arch') continue;
        arches += 1;
        const at = distanceOnRoute(crossing, piece.along);
        // Under its beam: its posts, half a post, and the far half of the carriageway.
        const under = DRESSING_LATERAL_METRES + 0.5 + ROAD_WIDTH_METRES / 2;
        expect(otherRoadWithin(road, piece.x, piece.z, under, at, 2 * under)).toBe(false);
      }
      // How many of the seeds would have raised one at the crossing.
      const flags = everyPiece(crossing, seed).filter(
        (piece) => piece.kind === 'banner' && Math.abs(piece.along - 700) < 40,
      );
      if (flags.length > 0) crossed += 1;
    }
    // Non-vacuity: the crossing's boundary is dressed on many seeds, and an
    // arch stands elsewhere on the route.
    expect(crossed).toBeGreaterThan(10);
    expect(arches).toBeGreaterThan(5);
  });

  it('never on land the map says is built-up, bare or water', () => {
    const builtUp = (from: number): LandClassMask => ({
      ...NO_LAND_CLASS,
      // Everything north of `from` metres from the origin (`+z`) is a town.
      classAt: (_x: number, z: number) => (z > from ? 'built-up' : 'unknown'),
    });
    for (const seed of SEEDS) {
      const all = everyPiece(STRAIGHT, seed);
      const town = everyPiece(STRAIGHT, seed, builtUp(4_000));
      expect(town.length).toBeGreaterThan(0);
      expect(town.length).toBeLessThan(all.length);
      for (const piece of town) expect(piece.z).toBeLessThanOrEqual(4_000);
    }
  });
});

describe('what a frame carries — #2389', () => {
  it('carries at most DRESSING_PER_FRAME pieces, the nearest the rider, in order along the road', () => {
    const all = everyPiece(STRAIGHT, 1);
    expect(all.length).toBeGreaterThan(DRESSING_PER_FRAME);
    const rider = 4_000;
    const kept = nearestDressing(all, rider);
    expect(kept).toHaveLength(DRESSING_PER_FRAME);
    const farthestKept = Math.max(...kept.map((each) => Math.abs(each.along - rider)));
    for (const each of all) {
      if (!kept.includes(each)) {
        expect(Math.abs(each.along - rider)).toBeGreaterThanOrEqual(farthestKept);
      }
    }
    expect(kept.map((each) => each.along)).toEqual(
      [...kept.map((each) => each.along)].sort((a, b) => a - b),
    );
    const few = all.slice(0, 5);
    expect(nearestDressing(few, rider)).toBe(few);
  });

  it('holds a frame’s heaviest dressing inside COURSE_DRESSING_TRIANGLES', () => {
    const triangles = (piece: DressingPiece): number =>
      dressingParts(piece).reduce((sum, part) => sum + decorationShapeTriangles(part.shape), 0);
    const kinds = new Map<string, number>();
    for (const { piece } of everywhere()) {
      kinds.set(piece.kind, Math.max(kinds.get(piece.kind) ?? 0, triangles(piece)));
    }
    const heaviest = Math.max(...kinds.values());
    expect(heaviest).toBe(60);
    expect(DRESSING_PER_FRAME * heaviest).toBeLessThanOrEqual(COURSE_DRESSING_TRIANGLES);
  });

  it('wears one of our palettes, every colour of its parts from it', () => {
    for (const { piece } of everywhere()) {
      const palette = DRESSING_PALETTES[piece.palette];
      expect(palette).toBeDefined();
      const colours = new Set([palette?.cloth, palette?.trim, palette?.post]);
      for (const part of dressingParts(piece)) {
        expect(colours.has(part.colour)).toBe(true);
        expect(part.glows).toBe(false);
      }
    }
  });

  it('clears a piece off a road sign, a billboard and a side road the frame draws', () => {
    const pieces = everyPiece(STRAIGHT, 1);
    const flag = pieces.find((each) => each.kind === 'flag');
    const arch = pieces.find((each) => each.kind === 'arch');
    if (flag === undefined || arch === undefined)
      throw new Error('the fixture has no flag or arch');
    const clearance = UNCACHED_SIDE_ROAD_CLEARANCE;
    expect(dressingClearOf(pieces, [], clearance, undefined, [], [], BILLBOARD_FOOTPRINT)).toBe(
      pieces,
    );
    const sign = (x: number, z: number): RoadSign =>
      ({
        kind: 'chevron',
        face: 'left',
        x,
        y: 0,
        z,
        rotation: 0,
        along: 0,
        side: 1,
      }) as unknown as RoadSign;
    // A sign just outside its margin keeps the flag; just inside drops it.
    const outside = dressingClearOf(
      [flag],
      [],
      clearance,
      undefined,
      [sign(flag.x + SIGN_MARGIN_METRES + 0.01, flag.z)],
      [],
      BILLBOARD_FOOTPRINT,
    );
    expect(outside).toEqual([flag]);
    const inside = dressingClearOf(
      [flag],
      [],
      clearance,
      undefined,
      [sign(flag.x + SIGN_MARGIN_METRES - 0.01, flag.z)],
      [],
      BILLBOARD_FOOTPRINT,
    );
    expect(inside).toEqual([]);
    // A billboard over one of the arch's posts drops the arch.
    const [post] = postsOf(arch);
    if (post === undefined) throw new Error('an arch with no post');
    expect(
      dressingClearOf([arch], [], clearance, undefined, [], [post], BILLBOARD_FOOTPRINT),
    ).toEqual([]);
    expect(
      dressingClearOf(
        [arch],
        [],
        clearance,
        undefined,
        [],
        [{ x: arch.x + 40, z: arch.z + 40, rotation: 0 }],
        BILLBOARD_FOOTPRINT,
      ),
    ).toEqual([arch]);
  });

  it('is in the scene frame, none on a rung with no structures or with the lever off, and the same objects frame to frame', () => {
    const profile = STRAIGHT;
    const origin = corridorOrigin(profile);
    const start = atStartLine(profile);
    const station = everyPiece(profile, scatterSeed(profile))[0];
    if (station === undefined) throw new Error('the fixture has no dressing for the scene seed');
    const at = (more: Record<string, unknown> = {}) =>
      sceneFrame({
        profile,
        origin,
        state: { ...start, ride: { ...start.ride, distance: metres(station.along - 100) } },
        ...more,
      });
    const frame = at();
    expect(frame.dressing?.length ?? 0).toBeGreaterThan(0);
    expect(frame.dressing?.some((each) => each.along === station.along)).toBe(true);
    // The pieces a frame carries are the placer's own, so the belt can see
    // that nothing moved without comparing a number.
    const again = at();
    expect(again.dressing?.length).toBe(frame.dressing?.length);
    again.dressing?.forEach((each, index) => {
      expect(each).toBe(frame.dressing?.[index]);
    });
    expect(at({ structureItems: 0 }).dressing).toEqual([]);
    expect(at({ dressingOff: true }).dressing).toEqual([]);
  });
});
