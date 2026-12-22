// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `waterways.ts` — streams where the route's own elevation has a valley floor,
 * lakes beside its long flat low stretches, and bridges that carry the road
 * over the streams (#459).
 *
 * Every placement here is read off the route and a seed; the fixtures are
 * arithmetic, and a route with no valley is the control for a route with one.
 */

import { describe, expect, it } from 'vitest';

import {
  createSimulationDriver,
  elevationAt,
  gradeAt,
  metres,
  positionAt,
  seconds,
  unixSeconds,
  type RouteProfile,
} from '@onyourleft/domain';

import { createGradientSession } from './gradient';
import { NO_LAND_CLASS } from './land-class';
import {
  TERRAIN_COLUMN_OFFSETS,
  VERGE_DROP_METRES,
  WET_GROUND_TINT,
  terrainHeightAt,
} from './landform';
import {
  SPAN_FOOT_METRES,
  SPAN_PIECE_METRES,
  riddenSpanParts,
  type RiddenSpan,
} from './mapped-spans';
import {
  bentValleyRoute,
  circuitRoute,
  flatFloorValleyRoute,
  hairpinRoute,
  hillRoute,
  lakeValleyRoute,
  northRoute,
  rollingRoute,
  steadyClimb,
  steepValleyRoute,
  valleyRoute,
} from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import {
  ROAD_WIDTH_METRES,
  corridorOrigin,
  localGroundPosition,
  roadCorridor,
  type CorridorPoint,
} from './terrain';
import type { GradientTrainer } from './trainer-port';
import { auditWetGround } from './wet-ground-testing';
import {
  BRIDGE_CLEARANCE_METRES,
  BRIDGE_HALF_SPAN_METRES,
  CHANNEL_BANK_METRES,
  COPING_DEPTH_METRES,
  COPING_OVERHANG_METRES,
  LAKE_FAR_METRES,
  LAKE_NEAR_METRES,
  PARAPET_HEIGHT_METRES,
  PARAPET_THICKNESS_METRES,
  STREAM_DEPTH_METRES,
  STREAM_SURFACE_HALF_WIDTH_METRES,
  WET_REACH_METRES,
  DRY,
  bridgeParts,
  deckPieces,
  inWater,
  sinkUnderDrawnRoad,
  waterNearRoute,
  waterShaping,
  waterSurface,
  waterways,
  type BridgePart,
  type Waterways,
} from './waterways';

function waysOf(profile: RouteProfile): Waterways {
  return waterways(profile, scatterSeed(profile), NO_LAND_CLASS);
}

function frameAt(profile: RouteProfile, odometer: number) {
  const start = atStartLine(profile);
  return sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(odometer) } },
  });
}

/** Whether a point in plan lies on a triangle of a surface. */
function onSurface(
  surface: { readonly vertices: Float32Array; readonly indices: Uint32Array },
  x: number,
  z: number,
): boolean {
  const { vertices: v, indices } = surface;
  for (let at = 0; at + 2 < indices.length; at += 3) {
    const [a, b, c] = [indices[at], indices[at + 1], indices[at + 2]].map(
      (index) => (index as number) * 3,
    ) as [number, number, number];
    const area =
      ((v[b] as number) - (v[a] as number)) * ((v[c + 2] as number) - (v[a + 2] as number)) -
      ((v[c] as number) - (v[a] as number)) * ((v[b + 2] as number) - (v[a + 2] as number));
    if (Math.abs(area) < 1e-9) continue;
    const u =
      (((v[b] as number) - x) * ((v[c + 2] as number) - z) -
        ((v[c] as number) - x) * ((v[b + 2] as number) - z)) /
      area;
    const w =
      (((v[c] as number) - x) * ((v[a + 2] as number) - z) -
        ((v[a] as number) - x) * ((v[c + 2] as number) - z)) /
      area;
    if (u >= 0 && w >= 0 && 1 - u - w >= 0) return true;
  }
  return false;
}

describe('where a stream crosses the road — #459', () => {
  it('finds one at the valley floor of a route that has one', () => {
    const profile = valleyRoute();
    const { crossings } = waysOf(profile);
    expect(crossings).toHaveLength(1);
    expect(crossings[0]?.distance ?? 0).toBeCloseTo(1_000, -1);
    expect(crossings[0]?.waterElevation ?? 0).toBeCloseTo(
      elevationAt(profile, crossings[0]?.distance ?? 0) - BRIDGE_CLEARANCE_METRES,
      6,
    );
  });

  it('finds none on a route with no valley — the control', () => {
    // A steady climb has no floor at all; #458's hill has its lows at its two
    // ENDS, which have ground rising on one side only; a level road has no
    // floor to speak of.
    // ⚠️ And a descent onto a level plain: its foot IS the lowest point for
    // 300 m either way, but the ground rises on one side of it only, so water
    // would run on along the plain rather than cross the road.
    const ontoAPlain = northRoute(2_000, (along) => Math.max(0, 30 - along * 0.05));
    for (const profile of [steadyClimb(), hillRoute(), northRoute(2_000, () => 0), ontoAPlain]) {
      expect(waysOf(profile).crossings).toEqual([]);
    }
  });

  it('finds one in every trough of a rolling road and none on its crests', () => {
    const troughs = waysOf(rollingRoute()).crossings.map((each) => each.distance);
    // 12 sin(2π · d / 600) is lowest at 450 + 600 k — to within the profile's
    // own grid, whose despiking flattens a trough's bottom sample or two.
    expect(troughs).toHaveLength(4);
    [450, 1_050, 1_650, 2_250].forEach((trough, index) => {
      expect(Math.abs((troughs[index] ?? 0) - trough)).toBeLessThanOrEqual(10);
    });
  });

  it('lays a lake beside a level valley floor, and none beside a level plain', () => {
    const lakes = waysOf(lakeValleyRoute()).lakes;
    expect(lakes.length).toBeGreaterThan(0);
    for (const lake of lakes) {
      expect(lake.from).toBeGreaterThanOrEqual(690);
      expect(lake.to).toBeLessThanOrEqual(1_710);
    }
    // The same kilometre of level road with nothing rising round it.
    expect(waysOf(northRoute(2_600, () => 0)).lakes).toEqual([]);
  });

  it('is the same water on every lap', () => {
    // A circuit with a deep, narrow valley on it: the same crossing, and the
    // same surface, a whole lap apart.
    const radius = 400;
    const circumference = 2 * Math.PI * radius;
    const profile = circuitRoute(radius, (along) => {
      const from = Math.abs(along - circumference / 2);
      return Math.min(30, from * 0.1);
    });
    const crossings = waysOf(profile).crossings;
    expect(crossings).toHaveLength(1);
    const origin = corridorOrigin(profile);
    const near = (crossings[0]?.distance ?? 0) - 200;
    const surface = (odometer: number) =>
      waterSurface(profile, origin, roadCorridor(profile, origin, odometer), waysOf(profile));
    // ⚠️ Copied out before the second build: since #469 the surface's arrays
    // are lent views of storage the next build writes over.
    const first = surface(near);
    expect(first.indices.length).toBeGreaterThan(0);
    const firstVertices = [...first.vertices];
    const third = surface(near + 2 * profile.totalDistance);
    expect([...third.vertices]).toEqual(firstVertices);
  });
});

describe('the bridge — #459', () => {
  const profile = valleyRoute();
  const origin = corridorOrigin(profile);
  const ways = waysOf(profile);
  const crossing = ways.crossings[0]?.distance ?? 0;
  const water = (ways.crossings[0]?.waterElevation ?? 0) - origin.elevation;

  it('carries the road over the water at the route’s own height', () => {
    // ⚠️ The deck is the ROAD — `terrain.ts`'s ribbon, unchanged — so what is
    // asserted is that the road stands above the water by the clearance, and
    // that the ground under it has been cut down to the channel's bed.
    const road = elevationAt(profile, crossing) - origin.elevation;
    expect(road - water).toBeCloseTo(BRIDGE_CLEARANCE_METRES, 6);
    const seed = scatterSeed(profile);
    for (const lateral of [4, -4, 10, -10, 40, -40]) {
      expect(terrainHeightAt(profile, origin, seed, crossing, lateral, NO_LAND_CLASS)).toBeLessThan(
        water,
      );
    }
    // And away from the stream the ground is back beside the road.
    expect(
      terrainHeightAt(profile, origin, seed, crossing - 120, 8, NO_LAND_CLASS),
    ).toBeGreaterThan(water + 2);
  });

  it('stands parapets on the deck and abutments into the bed, beside the road and never on it', () => {
    const parts = bridgeParts(profile, origin, roadCorridor(profile, origin, crossing - 50), ways);
    const road = elevationAt(profile, crossing) - origin.elevation;
    const parapets = parts.filter(
      (part) => Math.abs(part.height - (PARAPET_HEIGHT_METRES + 0.1)) < 1e-9,
    );
    expect(parapets.length).toBeGreaterThan(4);
    expect(road).toBeLessThan(elevationAt(profile, crossing - 30) - origin.elevation);
    for (const parapet of parapets) {
      // Its top is the parapet's height over the deck where it stands — the
      // route runs north, so where it stands along the road is its `z`.
      const deck = elevationAt(profile, parapet.z) - origin.elevation;
      // A piece is straight between its two ends, so over the valley's
      // bottom its middle sits a few centimetres off the curve.
      expect(
        Math.abs(parapet.y + parapet.height / 2 - (deck + PARAPET_HEIGHT_METRES)),
      ).toBeLessThan(0.1);
      // And it stands beside the carriageway: the route runs north, so beside
      // is a matter of x.
      expect(Math.abs(parapet.x)).toBeGreaterThan(3.5);
    }
    const tallest = Math.max(...parts.map((part) => part.height));
    const abutment = parts.find((part) => part.height === tallest);
    expect(abutment).toBeDefined();
    expect((abutment?.y ?? 0) - tallest / 2).toBeLessThan(water - STREAM_DEPTH_METRES);
    // The abutments are 3 m long in plan along the road, not some other length.
    const inPlan = (part: { length: number; axisX: number; axisZ: number }): number =>
      part.length * Math.hypot(part.axisX, part.axisZ);
    expect(parts.filter((part) => Math.abs(inPlan(part) - 3) < 0.01)).toHaveLength(2);
    // Nothing is placed in view of a corridor that cannot see the bridge.
    expect(bridgeParts(profile, origin, roadCorridor(profile, origin, 2_600), ways)).toEqual([]);
  });

  it('stands the bridge and the stream on the DRAWN road where the crossing is in a bend — #543 review', () => {
    // A 45° corner at the valley floor, sampled every 25 m the way a planner
    // exports one. Since #543 the ribbon is drawn round that corner, up to
    // ~1.9 m inside the route's own vertex; the review measured the inner
    // parapet 2.23 m from the drawn centreline — 1.27 m into the carriageway —
    // because it was placed from the route's centreline. The test the straight
    // valley above makes cannot see that: on a straight the two are one line.
    const bent = bentValleyRoute(45);
    const bentOrigin = corridorOrigin(bent);
    const bentWays = waysOf(bent);
    const at = bentWays.crossings[0]?.distance ?? Number.NaN;
    expect(Math.abs(at - 1_000)).toBeLessThan(25);
    const corridor = roadCorridor(bent, bentOrigin, at - 50);
    const centre = corridor.centre;
    /** Plan distance from a point to the ribbon's own centreline — what is DRAWN. */
    const toDrawnRoad = (x: number, z: number): number => {
      let nearest = Number.POSITIVE_INFINITY;
      for (let index = 0; index + 1 < centre.length; index += 1) {
        const a = centre[index] as CorridorPoint;
        const b = centre[index + 1] as CorridorPoint;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
        nearest = Math.min(nearest, Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t)));
      }
      return nearest;
    };
    /** Where the ribbon passes at a route distance, read off its own points. */
    const drawnAt = (distance: number): { x: number; z: number } => {
      const after = centre.findIndex((point) => point.distance >= distance);
      const b = centre[after] as CorridorPoint;
      const a = centre[after - 1] as CorridorPoint;
      const t = (distance - a.distance) / (b.distance - a.distance);
      return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
    };

    // Non-vacuity: at the crossing the drawn road really is off the route's
    // centreline, by more than the error this test tolerates.
    const route = localGroundPosition(bentOrigin, positionAt(bent, at));
    const drawn = drawnAt(at);
    expect(Math.hypot(route.x - drawn.x, route.z - drawn.z)).toBeGreaterThan(1);

    const parapets = bridgeParts(bent, bentOrigin, corridor, bentWays).filter(
      (part) => Math.abs(part.height - (PARAPET_HEIGHT_METRES + 0.1)) < 1e-9,
    );
    expect(parapets.length).toBeGreaterThan(4);
    const offsets = parapets.map((parapet) => toDrawnRoad(parapet.x, parapet.z));
    // Beside the carriageway, never on it: its inner face is at the edge.
    expect(Math.min(...offsets), 'a parapet stands in the carriageway').toBeGreaterThan(
      ROAD_WIDTH_METRES / 2 + PARAPET_THICKNESS_METRES / 2 - 0.1,
    );
    // And against it — not left standing out in the verge on the outside.
    expect(Math.max(...offsets), 'a parapet stands away from the road').toBeLessThan(
      ROAD_WIDTH_METRES / 2 + PARAPET_THICKNESS_METRES / 2 + 0.1,
    );

    // The stream's strip crosses under the DRAWN road: its middle row has a
    // point on the ribbon's centreline where the crossing is.
    const surface = waterSurface(bent, bentOrigin, corridor, bentWays);
    let onRoad = Number.POSITIVE_INFINITY;
    for (let vertex = 0; vertex < surface.shore.length; vertex += 1) {
      if (surface.shore[vertex] !== 1) continue;
      onRoad = Math.min(
        onRoad,
        Math.hypot(
          (surface.vertices[vertex * 3] as number) - drawn.x,
          (surface.vertices[vertex * 3 + 2] as number) - drawn.z,
        ),
      );
    }
    expect(onRoad).toBeLessThan(0.05);
  });

  it('never leaves the road over an open trench beyond the abutments — #468 review B2', () => {
    // The channel lowers the ground at the road's edge for CHANNEL_BANK_METRES
    // either side of the stream; the bridge spans BRIDGE_HALF_SPAN_METRES. On
    // #468's first head the road stood 3.7 m over the ground 10 m out and
    // 1.9 m at 20 m, with nothing under it. So: wherever the DRAWN ground at
    // the foot of the verge is below the road by more than the verge's own
    // drop, and it is not the bridge's opening, some part must stand there
    // from the road down to that ground, under the road's edge.
    const columns = TERRAIN_COLUMN_OFFSETS.length;
    const roadEdge = TERRAIN_COLUMN_OFFSETS[1] as number;
    let open = 0;
    let held = 0;
    // The corridor's rows slide with the rider, so ask from several places.
    for (let rider = crossing - 80; rider <= crossing - 50; rider += 3) {
      const frame = frameAt(profile, rider);
      const ground = frame.terrain.mesh;
      const parts = frame.water.bridges;
      frame.corridor.centre.forEach((point, row) => {
        const u = Math.abs(point.along - crossing);
        if (u > CHANNEL_BANK_METRES + 10) return;
        for (let side = 0; side < 2; side += 1) {
          const y = ground.vertices[(row * columns * 2 + side * columns + 1) * 3 + 1] as number;
          if (y >= point.y - VERGE_DROP_METRES - 0.05) continue;
          if (u <= BRIDGE_HALF_SPAN_METRES) {
            open += 1;
            continue;
          }
          // The route runs north, so along the road is z and across it is x.
          // A part that follows the road's slope is higher at one end: read
          // its top and bottom where this row is, not at its middle.
          const holding = parts.some((part) => {
            if (Math.abs(part.z - point.z) > part.length / 2 + 1e-6) return false;
            const rise = part.axisZ === 0 ? 0 : ((point.z - part.z) * part.axisY) / part.axisZ;
            return (
              part.width / 2 >= roadEdge &&
              part.y + rise + part.height / 2 >= point.y - 0.1 &&
              part.y + rise - part.height / 2 <= y + 0.05
            );
          });
          expect(holding, `the road ${u.toFixed(1)} m from the stream, side ${String(side)}`).toBe(
            true,
          );
          held += 1;
        }
      });
    }
    // Non-vacuity: the channel really is under the opening, and really does
    // lower the ground at the road's edge past the abutments.
    expect(open).toBeGreaterThan(10);
    expect(held).toBeGreaterThan(10);
  });

  it('tells the trainer the route’s gradient at the bridge, not a level deck’s', async () => {
    // #459's third criterion. The session is the one `GameView` drives, handed
    // the SAME profile the bridge was drawn from, and ridden across it; what it
    // sends is compared with what #90's driver makes of the route directly.
    const written: number[] = [];
    const trainer: GradientTrainer = {
      setSimulationParameters: async (parameters) => {
        written.push(parameters.grade);
        return Promise.resolve();
      },
      letGo: async () => Promise.resolve({ kind: 'stopped' as const }),
    };
    const session = createGradientSession({ profile, control: trainer });
    const reference = createSimulationDriver({ profile });
    const expected: number[] = [];
    let clock = 0;
    for (let at = crossing - BRIDGE_HALF_SPAN_METRES - 60; at <= crossing + 60; at += 2) {
      clock += 1;
      session.sample(seconds(clock), at);
      const setpoint = reference.sample({ at: unixSeconds(clock), distance: metres(at) });
      if (setpoint !== undefined) expected.push(setpoint.grade);
      await session.settled();
    }
    expect(written.length).toBeGreaterThan(3);
    expect(written).toEqual(expected);
    // And the road is not level there: the valley's own sides slope 5 % down
    // into it and 5 % up out, so a deck flattened for the bridge would be
    // visible here as a run of zeros.
    expect(Math.max(...written.map(Math.abs))).toBeGreaterThan(1);
    expect(gradeAt(profile, crossing - 60)).toBeLessThan(-1);
  });
});

describe('nothing stands in the water — #459', () => {
  it('places no scenery on a stream or a lake, in plan', () => {
    let near = 0;
    let checked = 0;
    for (const profile of [valleyRoute(), lakeValleyRoute(), rollingRoute()]) {
      const ways = waysOf(profile);
      for (let at = 0; at < profile.totalDistance; at += 61) {
        const frame = frameAt(profile, at);
        for (const each of frame.scatter) {
          checked += 1;
          expect(
            onSurface(frame.water.surface, each.x, each.z),
            `${each.kind} at ${String(at)}`,
          ).toBe(false);
        }
        // Non-vacuity: this frame has water where scenery would stand — within
        // the scatter's own band, beside the road.
        const surface = frame.water.surface;
        for (let vertex = 0; vertex < surface.vertices.length / 3; vertex += 1) {
          if (Math.abs(surface.vertices[vertex * 3] as number) < 21.5) near += 1;
        }
      }
      expect(ways.crossings.length + ways.lakes.length).toBeGreaterThan(0);
    }
    expect(checked).toBeGreaterThan(1_000);
    expect(near).toBeGreaterThan(0);
  });

  it('refuses the channel and its banks, and nothing away from them', () => {
    const profile = valleyRoute();
    const ways = waysOf(profile);
    const crossing = ways.crossings[0]?.distance ?? 0;
    expect(inWater(ways, profile, crossing, 10)).toBe(true);
    expect(inWater(ways, profile, crossing + 25, -18)).toBe(true);
    expect(inWater(ways, profile, crossing + 80, 10)).toBe(false);
    expect(inWater(ways, profile, 200, 10)).toBe(false);
  });
});

describe('the road is continuous across the bridge — #501', () => {
  // Validation 0002 Z10: *"a light seam runs across the road where the bridge
  // deck starts"*. The deck is the road, so a line across it is something of
  // the bridge's showing THROUGH it. What was found: the abutment was a LEVEL
  // box three metres long under a road that slopes down into the valley, so
  // its top stood above the road over the half of it on the downhill side —
  // 4.5 cm on this 5 % valley, 9 cm on the soak route's 8 %, and a lit stone
  // face is lighter than tarmac. So: no part of any bridge may stand above the
  // road DRAWN over it, anywhere under the carriageway.

  /** How far a bridge part's top stands above the drawn road, at worst, under the carriageway. */
  function worstRise(profile: RouteProfile, rider: number): { rise: number; sampled: number } {
    const frame = frameAt(profile, rider);
    const rows = frame.corridor.centre;
    let rise = Number.NEGATIVE_INFINITY;
    let sampled = 0;
    for (const part of frame.water.bridges) {
      // The box's own frame, as `three-renderer.ts` §`BridgeBelt.update` builds it.
      const length = Math.hypot(part.axisX, part.axisY, part.axisZ);
      const along = [part.axisX / length, part.axisY / length, part.axisZ / length] as const;
      const flat = Math.hypot(along[0], along[2]);
      const across = [along[2] / flat, 0, -along[0] / flat] as const;
      const up = [
        along[1] * across[2] - along[2] * across[1],
        along[2] * across[0] - along[0] * across[2],
        along[0] * across[1] - along[1] * across[0],
      ] as const;
      for (let i = -1; i <= 1; i += 0.25) {
        for (let j = -1; j <= 1; j += 0.25) {
          const x =
            part.x +
            (along[0] * i * part.length + across[0] * j * part.width + up[0] * part.height) / 2;
          const y =
            part.y +
            (along[1] * i * part.length + across[1] * j * part.width + up[1] * part.height) / 2;
          const z =
            part.z +
            (along[2] * i * part.length + across[2] * j * part.width + up[2] * part.height) / 2;
          // The route runs north: across the carriageway is x, along it z.
          // (A parapet's inner face stands ON the road's edge, and above it.)
          if (Math.abs(x) >= ROAD_WIDTH_METRES / 2 - 0.01) continue;
          const next = rows.findIndex((row) => row.z >= z);
          if (next <= 0) continue;
          const [a, b] = [rows[next - 1], rows[next]] as const;
          if (a === undefined || b === undefined) continue;
          const road = a.y + ((b.y - a.y) * (z - a.z)) / (b.z - a.z);
          rise = Math.max(rise, y - road);
          sampled += 1;
        }
      }
    }
    return { rise, sampled };
  }

  it('stands no part of a bridge above the road drawn over it, wherever the rows fall', () => {
    // The 5 % valley, and a rolling road whose troughs are 12 % either side.
    for (const profile of [valleyRoute(), rollingRoute()]) {
      const crossing = waysOf(profile).crossings[0]?.distance ?? 0;
      let sampled = 0;
      for (let rider = crossing - 80; rider <= crossing - 70; rider += 1) {
        const worst = worstRise(profile, rider);
        expect(worst.rise, `rider at ${rider.toFixed(0)} m`).toBeLessThanOrEqual(0);
        sampled += worst.sampled;
      }
      // Non-vacuity: points under the carriageway were read — the deck slab's
      // and the abutments' tops among them.
      expect(sampled).toBeGreaterThan(100);
    }
  });

  it('sinks an approach piece that spans a bend under the road — #501 review', () => {
    // Where a valley's floor meets its wall inside the approach, a straight
    // piece between two points on the road stands above the road at its
    // middle by more than the 3 cm the deck keeps under it. Measured with the
    // sink taken out: the piece's top stood 6.5 mm above the drawn road. Neither
    // route above bends inside an approach by that much.
    const profile = flatFloorValleyRoute();
    const crossing = waysOf(profile).crossings[0]?.distance ?? 0;
    expect(crossing).toBeCloseTo(1_000, -1);
    let sampled = 0;
    for (let rider = crossing - 80; rider <= crossing - 70; rider += 1) {
      const worst = worstRise(profile, rider);
      expect(worst.rise, `rider at ${rider.toFixed(0)} m`).toBeLessThanOrEqual(0);
      sampled += worst.sampled;
    }
    expect(sampled).toBeGreaterThan(100);
  });

  /** The worst rise over every frame from the bridge 200 m ahead to the rider 40 m past it. */
  function worstRiseRidingThrough(profile: RouteProfile): { rise: number; sampled: number } {
    const crossing = waysOf(profile).crossings[0]?.distance ?? Number.NaN;
    expect(crossing).toBeCloseTo(1_000, -1);
    let rise = Number.NEGATIVE_INFINITY;
    let sampled = 0;
    // From where the bridge is past the corridor's two-metre rows
    // (`terrain.ts` §`CORRIDOR_DENSE_AHEAD_METRES`) to the rider on it.
    for (let rider = crossing - 200; rider <= crossing + 40; rider += 3) {
      const worst = worstRise(profile, rider);
      rise = Math.max(rise, worst.rise);
      sampled += worst.sampled;
    }
    return { rise, sampled };
  }

  it('stands no part of a bridge above the road on a steep valley — #1997', () => {
    // The owner's course: 12 % down into a valley and 10 % out, on the HUD,
    // and 20 % over the last 40 m to the stream. The approach pieces are the
    // tallest blocks — road to bed, 8.4 m at the outermost — and the renderer
    // stands a block's height square to its sloping axis, so a block hung
    // from its middle has its top face h/2·(sec θ − 1) higher than its
    // middle: 8.3 cm at 20 %, 5.3 cm over the road once the 3 cm under it is
    // spent. The 5 % and 12 % fixtures above are too gentle to show it.
    const profile = steepValleyRoute();
    const worst = worstRiseRidingThrough(profile);
    expect(worst.rise).toBeLessThanOrEqual(0);
    expect(worst.sampled).toBeGreaterThan(1_000);
    // And hung from the road, each block under it still reaches a metre into
    // the stream's bed at its middle, however steep: its height is square to
    // its slope, so plumb it is that much shorter.
    const [crossing] = waysOf(profile).crossings;
    const bed =
      (crossing?.waterElevation ?? 0) - STREAM_DEPTH_METRES - corridorOrigin(profile).elevation;
    const blocks = frameAt(profile, (crossing?.distance ?? 0) - 50).water.bridges.filter(
      (part) => part.width > ROAD_WIDTH_METRES + PARAPET_THICKNESS_METRES * 3,
    );
    expect(blocks.length).toBeGreaterThan(8);
    for (const block of blocks) {
      const plumb =
        Math.hypot(block.axisX, block.axisZ) / Math.hypot(block.axisX, block.axisY, block.axisZ);
      expect(block.y - (plumb * block.height) / 2).toBeCloseTo(bed - 1, 6);
    }
  });

  it('stands no part of a bridge above the road DRAWN over a rough steep valley — #1997', () => {
    // A real file's profile turns a corner every few samples, and the ribbon
    // is drawn through rows two metres apart near the rider and a grid step
    // apart past 150 m, neither of them on the profile's own corners: over a
    // corner that crests, the drawn road is a chord BELOW the route's height,
    // and a part placed at the route's height stood over it. Before #1997 the
    // worst here was 23 cm with the bridge 194 m ahead, and 12 cm of it was
    // this alone, with the blocks hung as the test above requires.
    const worst = worstRiseRidingThrough(steepValleyRoute(0.3));
    expect(worst.rise).toBeLessThanOrEqual(0);
    expect(worst.sampled).toBeGreaterThan(1_000);
  });
});

describe('sinkUnderDrawnRoad — #1997 review', () => {
  const row = (along: number, y: number) => ({ x: 0, y, z: along, distance: along, along });
  // Level road, rows 10 m apart: the line from (5 m, 1 m) to (15 m, 0 m)
  // stands 1 m over the road at its start, 0.5 m at the one row inside it
  // and 0 at its end — only the two ends' own check sees the 1 m.
  it('sinks the line by what it stands over the drawn road at its FIRST end', () => {
    const rows = [row(0, 0), row(10, 0), row(20, 0)];
    expect(sinkUnderDrawnRoad(rows, 5, 1, 15, 0)).toBeCloseTo(1, 9);
  });

  it('sinks the line by what it stands over the drawn road at its LAST end', () => {
    const rows = [row(0, 0), row(10, 0), row(20, 0)];
    expect(sinkUnderDrawnRoad(rows, 5, 0, 15, 1)).toBeCloseTo(1, 9);
  });

  it('is zero where the line stands nowhere over the road', () => {
    const rows = [row(0, 0), row(10, 0), row(20, 0)];
    expect(sinkUnderDrawnRoad(rows, 5, -1, 15, -1)).toBe(0);
  });
});

describe('the water has a bank — #501', () => {
  // Validation 0002 Z10: *"the water meets the grass with a hard, straight
  // edge and no bank"*. The surface now runs on under the bank, so the edge of
  // the quad is never what a rider sees: the drawn ground comes up out of the
  // water, and stands a visible height over it a little further out.

  /** The drawn ground at `u` metres along the road from the stream, column by column. */
  function groundAcross(
    profile: RouteProfile,
    rider: number,
    crossing: number,
    u: number,
  ): readonly number[] {
    const frame = frameAt(profile, rider);
    const rows = frame.corridor.centre;
    const mesh = frame.terrain.mesh;
    const columns = TERRAIN_COLUMN_OFFSETS.length;
    const next = rows.findIndex((row) => row.along >= crossing + u);
    const [a, b] = [rows[next - 1], rows[next]];
    if (next <= 0 || a === undefined || b === undefined) return [];
    const share = (crossing + u - a.along) / (b.along - a.along);
    const heights: number[] = [];
    for (let side = 0; side < 2; side += 1) {
      // From the foot of the verge out: the road's edge is the road's.
      for (let column = 2; column < columns; column += 1) {
        const y = (row: number): number =>
          mesh.vertices[(row * columns * 2 + side * columns + column) * 3 + 1] as number;
        heights.push(y(next - 1) + (y(next) - y(next - 1)) * share);
      }
    }
    return heights;
  }

  it('hides the edge of the stream’s surface under the ground, and rises out of it', () => {
    for (const profile of [valleyRoute(), rollingRoute()]) {
      const origin = corridorOrigin(profile);
      const ways = waysOf(profile);
      const crossing = ways.crossings[0]?.distance ?? 0;
      const water = (ways.crossings[0]?.waterElevation ?? 0) - origin.elevation;
      let read = 0;
      // The rows slide with the rider: every phase of them.
      for (let rider = crossing - 80; rider <= crossing - 70; rider += 1) {
        for (const side of [-1, 1]) {
          const edge = groundAcross(
            profile,
            rider,
            crossing,
            side * STREAM_SURFACE_HALF_WIDTH_METRES,
          );
          for (const height of edge) expect(height).toBeGreaterThan(water);
          // A visible drop: ten metres further out the ground stands over the
          // water by more than a rider on a bicycle's wheel is tall.
          const bank = groundAcross(
            profile,
            rider,
            crossing,
            side * (STREAM_SURFACE_HALF_WIDTH_METRES + 10),
          );
          for (const height of bank) expect(height).toBeGreaterThan(water + 1);
          read += edge.length + bank.length;
        }
      }
      expect(read).toBeGreaterThan(400);
      // And the water really is water where it is seen: the ground at the
      // stream itself is under it.
      for (const height of groundAcross(profile, crossing - 75, crossing, 0)) {
        expect(height).toBeLessThan(water);
      }
    }
  });

  it('darkens the ground just above the water to a wet margin, and nowhere dry', () => {
    const profile = valleyRoute();
    const frame = frameAt(profile, (waysOf(profile).crossings[0]?.distance ?? 0) - 75);
    const { colours } = frame.terrain.mesh;
    let wet = 0;
    let grey = 0;
    for (let at = 0; at < colours.length; at += 3) {
      const [r, g, b] = [colours[at], colours[at + 1], colours[at + 2]] as [number, number, number];
      if (r === g && g === b) {
        grey += 1;
        continue;
      }
      // Browner as well as darker: red over green over blue, as the tint is.
      expect(r).toBeGreaterThan(g);
      expect(g).toBeGreaterThan(b);
      if (r < 0.7) wet += 1;
    }
    expect(wet).toBeGreaterThan(4);
    expect(grey).toBeGreaterThan(wet);
    // The ground under the water and at its edge is the wet tint itself.
    let darkest = 0;
    for (let at = 3; at < colours.length; at += 3) {
      if ((colours[at] as number) < (colours[darkest] as number)) darkest = at;
    }
    expect((colours[darkest + 2] as number) / (colours[darkest] as number)).toBeCloseTo(
      WET_GROUND_TINT[2] / WET_GROUND_TINT[0],
      3,
    );
    // The control: ground with no water near it is its own mottle, grey.
    const dry = frameAt(hillRoute(), 600).terrain.mesh.colours;
    for (let at = 0; at < dry.length; at += 3) {
      expect(dry[at]).toBe(dry[at + 2]);
    }
  });
});

describe('the wet margin stays on the shore — #501 review', () => {
  // ⚠️ The control above rides a route with NO water, so it could not see the
  // tint reach dry ground on a route that HAS water — and on the soak route it
  // reached a hillside 200 to 420 m past a lake's far shore, because a lake's
  // level was reported at any distance on its side and every ground below it
  // was "wet". These ride routes with a lake and with a stream.
  it('darkens no ground far from a lake, even ground that lies below it', () => {
    for (const odometer of [1_400, 1_500, 1_600]) {
      const audit = auditWetGround(lakeValleyRoute(), odometer);
      expect(audit.far).toBeGreaterThan(50);
      expect(audit.farTinted).toBe(0);
      // The margin is still there, by the lake.
      expect(audit.tinted).toBeGreaterThan(0);
    }
  });

  it('darkens no ground far from a stream', () => {
    for (const profile of [valleyRoute(), rollingRoute()]) {
      const crossing = waysOf(profile).crossings[0]?.distance ?? 0;
      const audit = auditWetGround(profile, crossing - 75);
      expect(audit.far).toBeGreaterThan(50);
      expect(audit.farTinted).toBe(0);
      expect(audit.tinted).toBeGreaterThan(0);
    }
  });
});

describe('the parapets are a country bridge’s — #501', () => {
  it('lays a coping along the top of every parapet, proud of its outer face only', () => {
    const profile = valleyRoute();
    const origin = corridorOrigin(profile);
    const ways = waysOf(profile);
    const crossing = ways.crossings[0]?.distance ?? 0;
    const parts = bridgeParts(profile, origin, roadCorridor(profile, origin, crossing - 50), ways);
    const parapets = parts.filter(
      (part) => Math.abs(part.height - (PARAPET_HEIGHT_METRES + 0.1)) < 1e-9,
    );
    const copings = parts.filter((part) => Math.abs(part.height - COPING_DEPTH_METRES) < 1e-9);
    expect(parapets.length).toBeGreaterThan(4);
    expect(copings).toHaveLength(parapets.length);
    for (const parapet of parapets) {
      const coping = copings.find(
        (each) => Math.abs(each.z - parapet.z) < 1e-6 && Math.sign(each.x) === Math.sign(parapet.x),
      );
      expect(coping).toBeDefined();
      if (coping === undefined) continue;
      // Its top is the parapet's: no taller a wall.
      expect(coping.y + coping.height / 2).toBeCloseTo(parapet.y + parapet.height / 2, 6);
      // Wider, and the extra is all on the outside.
      expect(coping.width).toBeCloseTo(PARAPET_THICKNESS_METRES + COPING_OVERHANG_METRES, 9);
      const inner = (part: { x: number; width: number }): number =>
        Math.abs(part.x) - part.width / 2;
      expect(inner(coping)).toBeCloseTo(inner(parapet), 6);
      expect(Math.abs(coping.x) + coping.width / 2).toBeGreaterThan(
        Math.abs(parapet.x) + parapet.width / 2,
      );
    }
  });
});

describe('a parapet’s pieces meet round the outside of a bend', () => {
  // Each piece of a deck is a box along a straight chord of the road, cut
  // square at both ends. Until this, two pieces that met on a bend left the
  // OUTER wall open in a wedge: 0.63 m at its outer face on the 45° corner
  // below and 1.5 m on the 90° one, measured before the change.
  interface Piece {
    readonly right: BridgePart;
    readonly rightCoping: BridgePart;
    readonly left: BridgePart;
    readonly leftCoping: BridgePart;
    readonly slab: BridgePart | undefined;
  }
  /**
   * A deck's pieces, as `deckPieces` pushes them: each side's parapet and
   * coping, then the slab. A mapped span's have no slab, and since #4451 their
   * walls are carried `SPAN_FOOT_METRES` into the ground.
   */
  const piecesOf = (parts: readonly BridgePart[], count: number, slabbed: boolean): Piece[] => {
    const each = slabbed ? 5 : 4;
    const foot = slabbed ? 0 : SPAN_FOOT_METRES;
    const pieces: Piece[] = [];
    for (let piece = 0; piece < count; piece += 1) {
      const [right, rightCoping, left, leftCoping, slab] = parts.slice(piece * each) as [
        BridgePart,
        BridgePart,
        BridgePart,
        BridgePart,
        BridgePart,
      ];
      for (const parapet of [right, left]) {
        expect(parapet.height).toBeCloseTo(PARAPET_HEIGHT_METRES + 0.1 + foot, 9);
      }
      for (const coping of [rightCoping, leftCoping]) {
        expect(coping.height).toBeCloseTo(COPING_DEPTH_METRES, 9);
      }
      pieces.push({ right, rightCoping, left, leftCoping, slab: slabbed ? slab : undefined });
    }
    return pieces;
  };
  /** A wall's corner in plan at one `end` of it (1 its far end), on its face `side` of its own middle. */
  const corner = (part: BridgePart, end: 1 | -1, side: number): { x: number; z: number } => {
    const flat = Math.hypot(part.axisX, part.axisZ);
    const half = (part.length * flat) / 2;
    const ux = part.axisX / flat;
    const uz = part.axisZ / flat;
    // The road's right in plan, as `deckPieces` reckons it.
    return {
      x: part.x + ux * half * end - uz * (part.width / 2) * side,
      z: part.z + uz * half * end + ux * (part.width / 2) * side,
    };
  };
  const apart = (a: { x: number; z: number }, b: { x: number; z: number }): number =>
    Math.hypot(a.x - b.x, a.z - b.z);
  /**
   * Between each wall and the next: the widest opening at their outer faces,
   * and the least that one's road face runs on past where the next one's
   * begins, along the next (negative where the road face is left open).
   */
  const openings = (
    pieces: readonly Piece[],
    wall: (piece: Piece) => BridgePart,
    side: number,
  ): { readonly outer: number; readonly lap: number } => {
    let outer = 0;
    let lap = Number.POSITIVE_INFINITY;
    for (let piece = 0; piece + 1 < pieces.length; piece += 1) {
      const a = wall(pieces[piece] as Piece);
      const b = wall(pieces[piece + 1] as Piece);
      outer = Math.max(outer, apart(corner(a, 1, side), corner(b, -1, side)));
      const end = corner(a, 1, -side);
      const start = corner(b, -1, -side);
      const flat = Math.hypot(b.axisX, b.axisZ);
      lap = Math.min(lap, ((end.x - start.x) * b.axisX + (end.z - start.z) * b.axisZ) / flat);
    }
    return { outer, lap };
  };
  /** Which side of the road is the outside of `pieces`' bend: 1 its right, −1 its left. */
  const outsideOf = (pieces: readonly Piece[]): number => {
    const first = pieces[0] as Piece;
    const last = pieces[pieces.length - 1] as Piece;
    const turn = first.right.axisX * last.right.axisZ - first.right.axisZ * last.right.axisX;
    // Non-vacuity: the deck really bends, by more than ten degrees end to end.
    expect(Math.abs(turn)).toBeGreaterThan(Math.sin(Math.PI / 18));
    return turn > 0 ? -1 : 1;
  };

  /**
   * How far the wall on the `outside` of `piece` runs on past the inside one
   * at one `end` of it (1 its far end), along the piece: nought where that end
   * is square.
   */
  const overrun = (piece: Piece, end: 1 | -1, outside: number): number => {
    const [outer, inner] = outside === 1 ? [piece.right, piece.left] : [piece.left, piece.right];
    const a = corner(outer, end, 0);
    const b = corner(inner, end, 0);
    const flat = Math.hypot(inner.axisX, inner.axisZ);
    return (((a.x - b.x) * inner.axisX + (a.z - b.z) * inner.axisZ) / flat) * end;
  };

  for (const degrees of [45, 90]) {
    it(`closes the outer wall of a stream’s bridge on a ${String(degrees)}° corner`, () => {
      const bent = bentValleyRoute(degrees);
      const origin = corridorOrigin(bent);
      const ways = waysOf(bent);
      const at = ways.crossings[0]?.distance ?? Number.NaN;
      const corridor = roadCorridor(bent, origin, at - 50);
      const pieces = piecesOf(bridgeParts(bent, origin, corridor, ways), 6, true);
      const outside = outsideOf(pieces);
      const outerWall = (piece: Piece): BridgePart => (outside === 1 ? piece.right : piece.left);
      const outerCoping = (piece: Piece): BridgePart =>
        outside === 1 ? piece.rightCoping : piece.leftCoping;
      const innerWall = (piece: Piece): BridgePart => (outside === 1 ? piece.left : piece.right);

      // The outer faces of the outside wall and of its coping meet on one line.
      expect(openings(pieces, outerWall, outside).outer).toBeLessThan(0.01);
      expect(openings(pieces, outerCoping, outside).outer).toBeLessThan(0.01);
      // And no face of it is left open: its road face is closed too.
      expect(openings(pieces, outerWall, outside).lap).toBeGreaterThanOrEqual(0);

      for (const piece of pieces) {
        const chord = piece.slab?.length ?? Number.NaN;
        // The inside wall is its chord, as it was: square ends overlap there.
        expect(innerWall(piece).length).toBeCloseTo(chord, 9);
        // The outside one is longer, and by no more than half as much again.
        expect(outerWall(piece).length).toBeGreaterThan(chord);
        expect(outerWall(piece).length).toBeLessThan(chord * 1.5);
      }
      // A deck's own two ends are square.
      expect(overrun(pieces[0] as Piece, -1, outside)).toBeCloseTo(0, 9);
      expect(overrun(pieces[pieces.length - 1] as Piece, 1, outside)).toBeCloseTo(0, 9);

      // Nothing is nearer the carriageway for it: every corner of the outside
      // wall's road face is on or outside the line its own piece's face had.
      const centre = corridor.centre;
      const toDrawnRoad = (point: { x: number; z: number }): number => {
        let nearest = Number.POSITIVE_INFINITY;
        for (let index = 0; index + 1 < centre.length; index += 1) {
          const a = centre[index] as CorridorPoint;
          const b = centre[index + 1] as CorridorPoint;
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const t = Math.max(
            0,
            Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / (dx * dx + dz * dz)),
          );
          nearest = Math.min(nearest, apart(point, { x: a.x + dx * t, z: a.z + dz * t }));
        }
        return nearest;
      };
      for (const piece of pieces) {
        for (const end of [1, -1] as const) {
          expect(toDrawnRoad(corner(outerWall(piece), end, -outside))).toBeGreaterThan(
            ROAD_WIDTH_METRES / 2 - 0.01,
          );
        }
      }
    });
  }

  it('leaves a straight bridge’s pieces exactly their chords', () => {
    const profile = valleyRoute();
    const origin = corridorOrigin(profile);
    const ways = waysOf(profile);
    const at = ways.crossings[0]?.distance ?? 0;
    const pieces = piecesOf(
      bridgeParts(profile, origin, roadCorridor(profile, origin, at - 50), ways),
      6,
      true,
    );
    for (const piece of pieces) {
      for (const wall of [piece.right, piece.rightCoping, piece.left, piece.leftCoping]) {
        expect(wall.length).toBe(piece.slab?.length);
      }
    }
  });

  it('runs a wall on by no more than half its piece at each end, however sharp the bend', () => {
    // A hairpin of 5 m radius, which no bridge is on: the turn at a join there
    // asks for more than the piece is long.
    const hairpin = hairpinRoute(5);
    const origin = corridorOrigin(hairpin);
    const parts: BridgePart[] = [];
    deckPieces(hairpin, origin, roadCorridor(hairpin, origin, 350), 396, 404 + Math.PI * 5, parts);
    const pieces = piecesOf(parts, 6, true);
    let longest = 0;
    for (const piece of pieces) {
      const chord = piece.slab?.length ?? Number.NaN;
      for (const wall of [piece.right, piece.left]) {
        expect(wall.length).toBeLessThanOrEqual(chord * 2 + 1e-9);
        longest = Math.max(longest, wall.length / chord);
      }
    }
    // Non-vacuity: one wall here is held at both ends.
    expect(longest).toBeCloseTo(2, 9);
  });

  it('closes the outer wall between a mapped span’s pieces, each laid by a call of its own', () => {
    const bent = bentValleyRoute(45);
    const origin = corridorOrigin(bent);
    const at = waysOf(bent).crossings[0]?.distance ?? Number.NaN;
    const corridor = roadCorridor(bent, origin, at - 50);
    const span: RiddenSpan = {
      from: at - 2 * SPAN_PIECE_METRES,
      to: at + 2 * SPAN_PIECE_METRES,
      grade: 'bridge',
    };
    // No water under it, and the rider at its near end: the pieces come back
    // nearest first, which is in order along the road.
    const none = { crossings: [], lakes: [] };
    const parts = riddenSpanParts(bent, origin, corridor, [span], none, span.from, 1_000);
    // #4451: four pieces of 12 m, and each of the two at the corner cut in three.
    expect(parts).toHaveLength(32);
    const pieces = piecesOf(parts, 8, false);
    const outside = outsideOf(pieces);
    const outerWall = (piece: Piece): BridgePart => (outside === 1 ? piece.right : piece.left);
    expect(openings(pieces, outerWall, outside).outer).toBeLessThan(0.01);
    // The span's own two ends are square, as a deck's are.
    expect(overrun(pieces[0] as Piece, -1, outside)).toBeCloseTo(0, 9);
    expect(overrun(pieces[7] as Piece, 1, outside)).toBeCloseTo(0, 9);
    // And where a span begins inside the bend, with the road turning there.
    const late: RiddenSpan = { from: at - 4, to: at + 20, grade: 'bridge' };
    const begun = piecesOf(
      riddenSpanParts(bent, origin, corridor, [late], none, late.from, 1_000),
      4,
      false,
    );
    expect(overrun(begun[0] as Piece, -1, outside)).toBeCloseTo(0, 9);
    expect(overrun(begun[0] as Piece, 1, outside)).toBeGreaterThan(0.05);
  });

  it('leaves a mapped span’s piece square where the piece beside it is not drawn', () => {
    const bent = bentValleyRoute(45);
    const origin = corridorOrigin(bent);
    const at = waysOf(bent).crossings[0]?.distance ?? Number.NaN;
    const span: RiddenSpan = {
      from: at - 2 * SPAN_PIECE_METRES,
      to: at + 2 * SPAN_PIECE_METRES,
      grade: 'bridge',
    };
    const none = { crossings: [], lakes: [] };
    const whole = roadCorridor(bent, origin, at - 50);
    // #4451: eight pieces. The 12 m either side of the corner is cut in three,
    // so from the span's start they are 12 m, six of 4 m, and 12 m.
    const all = piecesOf(
      riddenSpanParts(bent, origin, whole, [span], none, span.from, 1_000),
      8,
      false,
    );
    const outside = outsideOf(all);
    // Control: with all eight drawn, the one that begins at the corner (the
    // fifth) and the one after it run on at both their ends.
    for (const piece of [all[4] as Piece, all[5] as Piece]) {
      expect(overrun(piece, -1, outside)).toBeGreaterThan(0.05);
      expect(overrun(piece, 1, outside)).toBeGreaterThan(0.05);
    }

    // A view that begins a metre past the corner: the span's first four pieces
    // are behind it and not drawn, so the fifth begins square.
    const late = roadCorridor(bent, origin, at + 61);
    expect((late.centre[0] as CorridorPoint).along).toBeCloseTo(at + 1, 6);
    const seen = riddenSpanParts(bent, origin, late, [span], none, span.from, 1_000);
    expect(seen).toHaveLength(16);
    const [third] = piecesOf(seen, 4, false) as [Piece, Piece, Piece, Piece];
    expect(overrun(third, -1, outside)).toBeCloseTo(0, 9);
    expect(overrun(third, 1, outside)).toBeGreaterThan(0.05);

    // Room for one piece only, the rider on the sixth: it is square at both
    // ends, since neither piece beside it is drawn.
    const alone = riddenSpanParts(bent, origin, whole, [span], none, at + 6, 4);
    expect(alone).toHaveLength(4);
    const [only] = piecesOf(alone, 1, false) as [Piece];
    expect(only.right.x).toBeCloseTo((all[5] as Piece).right.x, 6);
    expect(overrun(only, -1, outside)).toBeCloseTo(0, 9);
    expect(overrun(only, 1, outside)).toBeCloseTo(0, 9);

    // Room for one and a half: the second is drawn in part, and the whole one
    // does not run on to meet it.
    const half = riddenSpanParts(bent, origin, whole, [span], none, at + 6, 6);
    expect(half).toHaveLength(6);
    const [kept] = piecesOf(half, 1, false) as [Piece];
    expect(overrun(kept, -1, outside)).toBeCloseTo(0, 9);
    expect(overrun(kept, 1, outside)).toBeCloseTo(0, 9);
  });

  it('leaves a mapped span’s piece square where a stream’s bridge cuts it short', () => {
    const bent = bentValleyRoute(45);
    const origin = corridorOrigin(bent);
    const ways = waysOf(bent);
    const at = ways.crossings[0]?.distance ?? Number.NaN;
    const corridor = roadCorridor(bent, origin, at - 50);
    // Five pieces of 12 m, which #4451 cuts at the corner into nine: 12 m, two
    // of 6 m, three of 4 m (the middle one from 2 m short of the corner to 2 m
    // past it), two of 6 m and 12 m. A stream's bridge from the corner to 24 m
    // past it: the fifth piece is cut to its first 2 m, inside the bend, the
    // next three are under the stream's bridge and the last is cut to its last 6 m.
    const span: RiddenSpan = { from: at - 30, to: at + 30, grade: 'bridge' };
    const cut: Waterways = {
      crossings: [{ distance: at + 12, waterElevation: ways.crossings[0]?.waterElevation ?? 0 }],
      lakes: [],
    };
    const parts = riddenSpanParts(bent, origin, corridor, [span], cut, span.from, 1_000);
    expect(parts).toHaveLength(24);
    const pieces = piecesOf(parts, 6, false);
    const outside = outsideOf(pieces);
    const third = pieces[4] as Piece;
    expect(third.right.length).toBeLessThan(2.5);
    // It runs on to the span's piece before it, and stops square at the cut.
    expect(overrun(third, -1, outside)).toBeGreaterThan(0.05);
    expect(overrun(third, 1, outside)).toBeCloseTo(0, 9);

    // The same before the corner, from 24 m short of it to the corner: the
    // fifth piece is cut to its last 2 m, and comes back second, after the
    // first's 6 m. Square at the cut, and on to the piece after it.
    const before: Waterways = {
      crossings: [{ distance: at - 12, waterElevation: cut.crossings[0]?.waterElevation ?? 0 }],
      lakes: [],
    };
    const mirrored = piecesOf(
      riddenSpanParts(bent, origin, corridor, [span], before, span.from, 1_000),
      6,
      false,
    );
    const second = mirrored[1] as Piece;
    expect(second.right.length).toBeLessThan(2.5);
    expect(overrun(second, -1, outside)).toBeCloseTo(0, 9);
    expect(overrun(second, 1, outside)).toBeGreaterThan(0.05);
    // And the piece after it meets the 2 m it was cut to, not the 4 m it was.
    const outerWall = (piece: Piece): BridgePart => (outside === 1 ? piece.right : piece.left);
    expect(openings(mirrored.slice(1, 3), outerWall, outside).outer).toBeLessThan(0.01);

    // Two spans, and the stream's bridge over the first 24 m of the later
    // one: its fifth piece begins at the corner with no piece before it, and
    // the earlier span's last piece, which ends at its own fourth join too,
    // is not taken for one.
    const earlier: RiddenSpan = { from: at - 84, to: at - 36, grade: 'bridge' };
    const later: RiddenSpan = { from: at - 24, to: at + 24, grade: 'bridge' };
    const under: Waterways = {
      crossings: [{ distance: at - 12, waterElevation: cut.crossings[0]?.waterElevation ?? 0 }],
      lakes: [],
    };
    const both = riddenSpanParts(bent, origin, corridor, [earlier, later], under, at + 2, 1_000);
    expect(both).toHaveLength(32);
    const [nearest] = piecesOf(both, 8, false) as [Piece];
    expect(overrun(nearest, -1, outside)).toBeCloseTo(0, 9);
    expect(overrun(nearest, 1, outside)).toBeGreaterThan(0.05);

    // A span of two pieces whose one join is under a stream's own bridge:
    // each is cut to a stub at the span's end, and neither takes the other,
    // across the stream, for the piece it meets. On a bend of 300 m, which is
    // too gentle for #4451 to cut a 14.5 m piece shorter, so the two stubs are
    // the two pieces either side of one join.
    const round = circuitRoute(300, () => 12, 'left', false);
    const roundOrigin = corridorOrigin(round);
    const middle = 600;
    const roundCorridor = roadCorridor(round, roundOrigin, middle - 50);
    const short: RiddenSpan = { from: middle - 14.5, to: middle + 14.5, grade: 'bridge' };
    // It bends to the left, so its outside is the road's right.
    const joined = piecesOf(
      riddenSpanParts(
        round,
        roundOrigin,
        roundCorridor,
        [short],
        { crossings: [], lakes: [] },
        short.from,
        1_000,
      ),
      2,
      false,
    );
    // Control: with no stream the two pieces are whole, and meet round the bend.
    expect((joined[0] as Piece).right.length).toBeGreaterThan(14);
    expect(overrun(joined[0] as Piece, 1, 1)).toBeGreaterThan(0.05);
    expect(overrun(joined[1] as Piece, -1, 1)).toBeGreaterThan(0.05);
    const stream: Waterways = {
      crossings: [{ distance: middle, waterElevation: 5 }],
      lakes: [],
    };
    const stubs = piecesOf(
      riddenSpanParts(round, roundOrigin, roundCorridor, [short], stream, short.from, 1_000),
      2,
      false,
    );
    for (const stub of stubs) {
      expect(stub.right.length).toBeLessThan(3);
      expect(overrun(stub, -1, 1)).toBeCloseTo(0, 9);
      expect(overrun(stub, 1, 1)).toBeCloseTo(0, 9);
    }
  });
});

describe('where two waters are in reach of one point, the nearer one wins — #509', () => {
  // ⚠️ No route fixture puts a lake and a stream within `WET_REACH_METRES` of
  // the same ground, so "nearest water wins" in `waterShaping` was a rule that
  // could be swapped for "last water wins" with every test green — #507's
  // review. This builds the two waters by hand: a stream crossing the road at
  // 500 m, and a lake beside the road from 300 m to 900 m on the left, with
  // different surfaces so the answer says which one was chosen.
  const profile = northRoute(1_500, () => 100);
  const origin = corridorOrigin(profile);
  const STREAM = 96;
  const LAKE = 92;
  const ways: Waterways = {
    crossings: [{ distance: 500, waterElevation: STREAM }],
    lakes: [{ from: 300, to: 900, side: 1, waterElevation: LAKE }],
  };

  it('reports the lake where the point is on the lake’s shore and only near the stream', () => {
    // 9 m past the stream's surface (weight ≈ 0.8) and 5 m inside the lake's
    // near shore (weight 1): both in reach, the lake nearer.
    const along = 500 + STREAM_SURFACE_HALF_WIDTH_METRES + 9;
    const shaping = waterShaping(ways, profile, origin, along, LAKE_NEAR_METRES - 5, 0);
    expect(shaping.shore).toBe(1);
    expect(shaping.level).toBeCloseTo(LAKE - origin.elevation, 9);
  });

  it('reports the stream where the point is on the stream’s bank and only near the lake', () => {
    // 3 m past the stream's surface (weight 1) and 10 m past the lake's far
    // shore (weight ≈ 0.6): both in reach, the stream nearer — and the stream
    // is visited FIRST, so "last water wins" reports the lake here.
    const along = 500 + STREAM_SURFACE_HALF_WIDTH_METRES + 3;
    const shaping = waterShaping(ways, profile, origin, along, LAKE_FAR_METRES + 10, 0);
    expect(shaping.shore).toBe(1);
    expect(shaping.level).toBeCloseTo(STREAM - origin.elevation, 9);
  });

  it('is in reach of both at each point — the apparatus', () => {
    // Each water on its own reaches both points, or the cases above are about
    // one water and prove nothing about the choice between two.
    const streamOnly: Waterways = { crossings: ways.crossings, lakes: [] };
    const lakeOnly: Waterways = { crossings: [], lakes: ways.lakes };
    for (const [along, lateral] of [
      [500 + STREAM_SURFACE_HALF_WIDTH_METRES + 9, LAKE_NEAR_METRES - 5],
      [500 + STREAM_SURFACE_HALF_WIDTH_METRES + 3, LAKE_FAR_METRES + 10],
    ] as const) {
      for (const only of [streamOnly, lakeOnly]) {
        const shaping = waterShaping(only, profile, origin, along, lateral, 0);
        expect(shaping.shore).toBeGreaterThan(0);
        expect(shaping.shore).toBeLessThanOrEqual(1);
      }
    }
    // And beyond the reach of either, the point is dry.
    expect(waterShaping(ways, profile, origin, 500 + WET_REACH_METRES * 4, 200, 0).shore).toBe(0);
  });
});

describe('a row waterNearRoute calls dry is one waterShaping leaves dry — #581', () => {
  // `landform.ts` asks `waterNearRoute` once a row and skips `waterShaping` on
  // every vertex of a row it calls dry, so the two must agree on how far along
  // the road a crossing reaches. They read one constant since #581; this is
  // what fails if either stops reading it. A stream crossing by hand, on level
  // ground, and every point along the route out to the widest lateral reach.
  const profile = northRoute(1_500, () => 100);
  const origin = corridorOrigin(profile);
  const CROSSING = 750;
  const ways: Waterways = { crossings: [{ distance: CROSSING, waterElevation: 96 }], lakes: [] };
  const LATERALS = [0, -6, 20, -60, 150, 449];
  const STEP = 0.25;

  function shapedAt(along: number): boolean {
    return LATERALS.some((lateral) => {
      const shaping = waterShaping(ways, profile, origin, along, lateral, 0);
      return (
        shaping.ceiling !== DRY.ceiling ||
        shaping.relief !== DRY.relief ||
        shaping.level !== DRY.level ||
        shaping.shore !== DRY.shore
      );
    });
  }

  it('never shapes the ground on a row it would skip', () => {
    const missed: number[] = [];
    for (let along = 0; along <= 1_500; along += STEP) {
      if (shapedAt(along) && !waterNearRoute(ways, profile, along)) {
        missed.push(along);
      }
    }
    // Widening `waterShaping`'s reach alone puts rows here, and landform would
    // leave their banks out.
    expect(missed).toEqual([]);
  });

  it('calls a row wet only where the ground is shaped — the reach is not padded', () => {
    let wetFrom = Number.POSITIVE_INFINITY;
    let wetTo = Number.NEGATIVE_INFINITY;
    let shapedFrom = Number.POSITIVE_INFINITY;
    let shapedTo = Number.NEGATIVE_INFINITY;
    for (let along = 0; along <= 1_500; along += STEP) {
      if (waterNearRoute(ways, profile, along)) {
        wetFrom = Math.min(wetFrom, along);
        wetTo = Math.max(wetTo, along);
      }
      if (shapedAt(along)) {
        shapedFrom = Math.min(shapedFrom, along);
        shapedTo = Math.max(shapedTo, along);
      }
    }
    // The apparatus: a crossing shapes a finite stretch either side of itself,
    // and the rest of the route is dry — or the case above holds vacuously.
    expect(shapedFrom).toBeGreaterThan(CROSSING - CHANNEL_BANK_METRES * 10);
    expect(shapedFrom).toBeLessThan(CROSSING - CHANNEL_BANK_METRES);
    expect(shapedTo).toBeGreaterThan(CROSSING + CHANNEL_BANK_METRES);
    expect(shapedTo).toBeLessThan(CROSSING + CHANNEL_BANK_METRES * 10);
    expect(wetFrom).toBe(shapedFrom);
    expect(wetTo).toBe(shapedTo);
  });
});
