// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Piers under a long mapped deck** — #4452.
 *
 * A mapped river's bridge is its water's width longer than a stream's
 * (`waterways.ts` §`crossingWiden`), and until this it was one slab from
 * abutment to abutment with nothing under it, however long. This file reads
 * the parts `bridgeParts` hands the belt: where the piers stand, that each is
 * under its slab and in the bed, and that the belt still draws them in the
 * stone box's one call.
 *
 * `open-world/real-water.test.ts` rides a real river's bridge through the
 * scene; the crossings here are written by hand, on roads that slope and bend.
 */

import { elevationAt, metres, type RouteProfile } from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { nearestOnDrawnRoad } from './road-grid';
import { circuitRoute, northRoute } from './route-fixtures-testing';
import { ROAD_WIDTH_METRES, corridorOrigin, roadCorridor, type CorridorOrigin } from './terrain';
import { BridgeBelt } from './three-renderer';
import {
  BRIDGE_HALF_SPAN_METRES,
  DECK_DEPTH_METRES,
  MAXIMUM_BRIDGE_PARTS,
  PARAPET_THICKNESS_METRES,
  PIER_FREE_DECK_METRES,
  PIER_LENGTH_METRES,
  PIER_MAX,
  PIER_SPACING_METRES,
  PIER_WIDTH_METRES,
  STREAM_DEPTH_METRES,
  STREAM_HALF_WIDTH_METRES,
  bridgeParts,
  bridgePiers,
  type BridgePart,
  type Waterways,
} from './waterways';

/** How far under the road a fixture's water lies, in metres. */
const CLEARANCE = 3;

/** One crossing at `distance` whose deck is `deck` metres long, and its water under the road there. */
function crossingOf(profile: RouteProfile, distance: number, deck: number): Waterways {
  // A deck is a stream's 24 m and twice what the water is wider than a stream's.
  const halfWidth = STREAM_HALF_WIDTH_METRES + (deck - 2 * BRIDGE_HALF_SPAN_METRES) / 2;
  return {
    crossings: [
      {
        distance,
        waterElevation: elevationAt(profile, metres(distance)) - CLEARANCE,
        ...(deck > 2 * BRIDGE_HALF_SPAN_METRES ? { halfWidth } : {}),
      },
    ],
    lakes: [],
  };
}

function partsOf(profile: RouteProfile, distance: number, deck: number): readonly BridgePart[] {
  const origin = corridorOrigin(profile);
  const corridor = roadCorridor(profile, origin, distance);
  const ways = crossingOf(profile, distance, deck);
  // As `scene.ts` lays the belt: the deck and its ends, then the piers in what is left.
  const deckAndEnds = bridgeParts(profile, origin, corridor, ways);
  return [
    ...deckAndEnds,
    ...bridgePiers(profile, origin, corridor, ways, MAXIMUM_BRIDGE_PARTS - deckAndEnds.length),
  ];
}

const piersOf = (parts: readonly BridgePart[]): BridgePart[] =>
  parts.filter((part) => part.width === PIER_WIDTH_METRES);

const slabsOf = (parts: readonly BridgePart[]): BridgePart[] =>
  parts.filter(
    (part) => Math.abs(part.width - (ROAD_WIDTH_METRES + PARAPET_THICKNESS_METRES * 2)) < 1e-9,
  );

/** Where along the road a part's middle is. */
function alongOf(profile: RouteProfile, origin: CorridorOrigin, part: BridgePart): number {
  const near = nearestOnDrawnRoad(profile, origin, part.x, part.z, 20);
  if (near === undefined) throw new Error('a part off the road');
  return near.along;
}

/**
 * A point in a box's own frame, as `three-renderer.ts` §`BridgeBelt` stands
 * the box: along its axis, across it level, and up square to both.
 */
function within(box: BridgePart, x: number, y: number, z: number) {
  const length = Math.hypot(box.axisX, box.axisY, box.axisZ);
  const [ax, ay, az] = [box.axisX / length, box.axisY / length, box.axisZ / length];
  const flat = Math.hypot(ax, az);
  // across = up × along, level; up = along × across.
  const [cx, cz] = [az / flat, -ax / flat];
  const [ux, uy, uz] = [-ax * ay, flat * flat, -az * ay].map((value) => value / flat) as [
    number,
    number,
    number,
  ];
  const [dx, dy, dz] = [x - box.x, y - box.y, z - box.z];
  return {
    along: dx * ax + dy * ay + dz * az,
    across: dx * cx + dz * cz,
    up: dx * ux + dy * uy + dz * uz,
  };
}

/** The four corners of a pier's top face. */
function crownOf(pier: BridgePart): { x: number; y: number; z: number }[] {
  const corners: { x: number; y: number; z: number }[] = [];
  for (const along of [-1, 1]) {
    for (const across of [-1, 1]) {
      corners.push({
        x: pier.x + (pier.axisX * along * pier.length) / 2 + (pier.axisZ * across * pier.width) / 2,
        y: pier.y + pier.height / 2,
        z: pier.z + (pier.axisZ * along * pier.length) / 2 - (pier.axisX * across * pier.width) / 2,
      });
    }
  }
  return corners;
}

const LEVEL = northRoute(3_000, () => 40);
/** A road that climbs 1.5 % all the way, and one that climbs 8 %. */
const CLIMB = northRoute(3_000, (along) => 40 + 0.015 * along);
const STEEP = northRoute(3_000, (along) => 40 + 0.08 * along);
/** A level bend of 60 m: a 22 m chord of it bows a metre off the road. */
const BEND = circuitRoute(60, () => 40, 'left', false);

describe('a long mapped deck stands on piers — #4452', () => {
  it('stands none under a stream’s bridge, nor under a deck of the longest free span', () => {
    const stream = partsOf(LEVEL, 1_500, 2 * BRIDGE_HALF_SPAN_METRES);
    expect(piersOf(stream)).toStrictEqual([]);
    // What a stream's bridge was: six pieces of five boxes, two abutments, ten approach pieces.
    expect(stream).toHaveLength(42);
    expect(piersOf(partsOf(LEVEL, 1_500, PIER_FREE_DECK_METRES))).toStrictEqual([]);
    // And one, at its middle, under a deck a metre longer.
    const origin = corridorOrigin(LEVEL);
    const [only, ...rest] = piersOf(partsOf(LEVEL, 1_500, PIER_FREE_DECK_METRES + 1));
    expect(rest).toStrictEqual([]);
    expect(only).toBeDefined();
    expect(alongOf(LEVEL, origin, only as BridgePart)).toBeCloseTo(1_500, 1);
  });

  it('stands them at equal bays, as near 24 m as divides the deck', () => {
    const origin = corridorOrigin(LEVEL);
    for (const [deck, piers] of [
      [50, 1],
      [60, 2],
      [76, 2],
      [130, 4],
      [274, 10],
    ] as const) {
      const found = piersOf(partsOf(LEVEL, 1_500, deck));
      expect(found).toHaveLength(piers);
      const bay = deck / (piers + 1);
      expect(Math.abs(bay - PIER_SPACING_METRES)).toBeLessThanOrEqual(PIER_SPACING_METRES / 2);
      const alongs = found.map((pier) => alongOf(LEVEL, origin, pier)).sort((a, b) => a - b);
      alongs.forEach((along, index) => {
        expect(along).toBeCloseTo(1_500 - deck / 2 + bay * (index + 1), 1);
      });
      for (const pier of found) {
        expect(pier.length).toBe(PIER_LENGTH_METRES);
        expect(pier.finish).toBeUndefined();
      }
    }
  });

  it('stands no more than twelve, with longer bays, and keeps the bridge inside the belt’s boxes in one draw', () => {
    const belt = new BridgeBelt();
    try {
      for (const deck of [274, 330, 420]) {
        const parts = partsOf(LEVEL, 1_500, deck);
        const piers = piersOf(parts);
        expect(piers.length).toBeLessThanOrEqual(PIER_MAX);
        if (deck > PIER_SPACING_METRES * (PIER_MAX + 1.5)) expect(piers).toHaveLength(PIER_MAX);
        // Twelve pieces of five boxes, the two ends' twelve, and the piers.
        expect(parts).toHaveLength(72 + piers.length);
        expect(parts.length).toBeLessThanOrEqual(MAXIMUM_BRIDGE_PARTS);
        belt.update(parts);
        expect(belt.mesh.count).toBe(parts.length);
        expect(belt.mesh.visible).toBe(true);
        expect(belt.overpassMesh.count).toBe(0);
        expect(belt.overpassMesh.visible).toBe(false);
      }
    } finally {
      belt.dispose();
    }
  });

  it('takes no box from a second long bridge’s deck: piers are apart from the decks, in the room given', () => {
    // Two long bridges in one view are more boxes than the belt has.
    const origin = corridorOrigin(LEVEL);
    const corridor = roadCorridor(LEVEL, origin, 1_500);
    const ways = {
      crossings: [
        ...crossingOf(LEVEL, 1_500, 274).crossings,
        ...crossingOf(LEVEL, 1_800, 274).crossings,
      ],
      lakes: [],
    };
    const decks = bridgeParts(LEVEL, origin, corridor, ways);
    // As before #4452: the first bridge's 72 boxes, and 56 of the second's.
    expect(decks).toHaveLength(MAXIMUM_BRIDGE_PARTS);
    expect(piersOf(decks)).toStrictEqual([]);
    expect(slabsOf(decks)).toHaveLength(12 + 11);
    // And no pier where the belt is full, the first few where it has a few
    // boxes, and both bridges' where it has them all.
    expect(bridgePiers(LEVEL, origin, corridor, ways, 0)).toStrictEqual([]);
    expect(bridgePiers(LEVEL, origin, corridor, ways, -3)).toStrictEqual([]);
    const some = bridgePiers(LEVEL, origin, corridor, ways, 13);
    expect(some).toHaveLength(13);
    expect(piersOf(some)).toHaveLength(13);
    const every = bridgePiers(LEVEL, origin, corridor, ways, MAXIMUM_BRIDGE_PARTS);
    expect(every).toHaveLength(20);
    expect(every.slice(0, 13)).toStrictEqual(some);
  });

  for (const [name, profile, at] of [
    ['a level road', LEVEL, 1_500],
    ['a 1.5 % climb', CLIMB, 1_500],
    ['a 60 m bend', BEND, 180],
  ] as const) {
    it(`stands each pier plumb under its slab and in the bed, and none in the road’s path, on ${name}`, () => {
      const origin = corridorOrigin(profile);
      const parts = partsOf(profile, at, 274);
      const piers = piersOf(parts);
      const slabs = slabsOf(parts);
      expect(piers).toHaveLength(10);
      expect(slabs).toHaveLength(12);
      const bed = elevationAt(profile, metres(at)) - CLEARANCE - STREAM_DEPTH_METRES;
      for (const pier of piers) {
        expect(pier.axisY).toBe(0);
        expect(Math.hypot(pier.axisX, pier.axisZ)).toBeCloseTo(1, 9);
        // Its 1.4 m along the road and its 6 m across it: square to the slab over it.
        // (On a bend two slabs lap at a join; the pier is square to its own.)
        const square = slabs
          .filter((slab) => {
            const at = within(slab, pier.x, pier.y + pier.height / 2, pier.z);
            return Math.abs(at.along) <= slab.length / 2 + 1e-6;
          })
          .map(
            (slab) =>
              (pier.axisX * slab.axisX + pier.axisZ * slab.axisZ) /
              Math.hypot(slab.axisX, slab.axisZ),
          );
        expect(Math.max(...square)).toBeCloseTo(1, 6);
        // In the bed: a metre under it, as the abutments are.
        expect(pier.y - pier.height / 2).toBeCloseTo(bed - 1 - origin.elevation, 6);
        for (const corner of crownOf(pier)) {
          // Each corner of its top is INSIDE one slab: under the deck's own
          // footprint, with no gap under the slab, and not over its top.
          const inside = slabs.filter((slab) => {
            const at = within(slab, corner.x, corner.y, corner.z);
            return (
              Math.abs(at.along) <= slab.length / 2 + 1e-6 &&
              Math.abs(at.across) <= slab.width / 2 - 0.3 &&
              Math.abs(at.up) <= slab.height / 2 - 0.1
            );
          });
          expect(inside.length).toBeGreaterThanOrEqual(1);
          // And under the road's surface there by a third of the slab's depth or more.
          const road = nearestOnDrawnRoad(profile, origin, corner.x, corner.z, 20);
          if (road === undefined) throw new Error('a pier off the road');
          const surface = elevationAt(profile, metres(road.along)) - origin.elevation;
          expect(corner.y).toBeLessThan(surface - DECK_DEPTH_METRES / 3);
        }
      }
    });
  }

  it('stands no pier where the deck is down at the bed', () => {
    // An 8 % road over level water 3 m under its middle: 137 m down the hill
    // the road is under that water, and a pier there would be upside down.
    const piers = piersOf(partsOf(STEEP, 1_500, 274));
    expect(piers.length).toBeGreaterThan(0);
    expect(piers.length).toBeLessThan(10);
    for (const pier of piers) expect(pier.height).toBeGreaterThan(0);
  });

  it('is under the slab’s straight piece on a bend, not under the road’s own line', () => {
    // Non-vacuity for the bend above: there the road bows off a slab's chord
    // by more than the slab oversails a pier, so a pier under the road's own
    // middle would stand out from under the slab.
    const origin = corridorOrigin(BEND);
    const oversail = (ROAD_WIDTH_METRES + PARAPET_THICKNESS_METRES * 2 - PIER_WIDTH_METRES) / 2;
    let widest = 0;
    for (const pier of piersOf(partsOf(BEND, 180, 274))) {
      const road = nearestOnDrawnRoad(BEND, origin, pier.x, pier.z, 20);
      widest = Math.max(widest, Math.abs(road?.lateral ?? 0));
    }
    expect(widest).toBeGreaterThan(oversail);
  });
});
