// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ground cover a FRAME carries — #4642, read back off `sceneFrame`, the
 * path the renderer takes it by (`port.ts` §`SceneFrame.groundCover`).
 *
 * The rides are #4631's census rides (`trees-on-surfaces-rides-testing.ts`):
 * every kind of surface a frame draws, on synthetic towns and made-up roads.
 * No real place. Each piece is measured against the surfaces of ITS OWN frame
 * by that census's own measure (`surfacesNear`): the triangles the frame
 * draws, not the functions that placed the piece.
 */

import { describe, expect, it } from 'vitest';

import {
  COVER_CHUNK_METRES,
  COVER_CLEAR_METRES,
  COVER_MISPLACED_METRES,
  COVER_PINCHED_SHARE,
  COVER_REACH_METRES,
  COVER_SINK_METRES,
  COVER_STAND_FLOATS,
  GROUND_COVER_MAX,
  coverRadius,
  coverScale,
  coverStandingCorner,
  standCover,
  type CoverPiece,
} from './ground-cover';
import { NO_LAND_CLASS, type LandClassMask } from './land-class';
import { TERRAIN_COLUMN_OFFSETS, groundHeightReader, type TerrainMesh } from './landform';
import { hillRoute, lakeValleyRoute, northRoute, rollingRoute } from './route-fixtures-testing';
import { scatterSeed } from './scatter';
import { corridorOrigin, ROAD_WIDTH_METRES } from './terrain';
import { CENSUS_RIDES, type CensusRide } from './trees-on-surfaces-rides-testing';
import {
  censusFrame,
  surfacesNear,
  type CensusInput,
  type SurfaceName,
} from './trees-on-surfaces-testing';
import { inWater, waterways } from './waterways';

/** How far apart the census's frames are, in metres: three times the cover's reach, so no piece is counted twice. */
const STEP_METRES = 100;

/** What a ride's frames showed of the cover. */
interface CoverCensus {
  frames: number;
  /** The most pieces any frame listed. */
  most: number;
  /** Every piece of every frame. */
  pieces: number;
  /** The least clear ground between a piece's own edge and each surface, in metres. */
  readonly clear: Map<SurfaceName, number>;
  /** How many pieces stood within a metre of each surface's edge. */
  readonly near: Map<SurfaceName, number>;
  /** How many stood ON each: their edge over the surface's. */
  readonly on: Map<SurfaceName, number>;
  /** The pieces drawn at a size, and how each sits on the drawn ground. */
  drawn: number;
  /** The most any drawn piece's foot is ABOVE the ground the frame draws under it. */
  floats: number;
  /** How many drawn pieces are more than 0.1 m under it. */
  buried: number;
}

const taken = new Map<string, CoverCensus>();

function censusOf(input: CensusInput, from: number, to: number): CoverCensus {
  const census: CoverCensus = {
    frames: 0,
    most: 0,
    pieces: 0,
    clear: new Map(),
    near: new Map(),
    on: new Map(),
    drawn: 0,
    floats: 0,
    buried: 0,
  };
  const stand = new Float32Array(GROUND_COVER_MAX * COVER_STAND_FLOATS);
  for (let distance = from; distance <= to; distance += STEP_METRES) {
    const frame = censusFrame(input, distance);
    const cover = frame.groundCover;
    if (cover === undefined) throw new Error('the frame carries no ground cover');
    expect(cover.riderAlong).toBe(distance);
    census.frames += 1;
    census.most = Math.max(census.most, cover.list.pieces.length);
    census.pieces += cover.list.pieces.length;
    standCover(frame.terrain.mesh, cover.list.pieces, stand);
    const ground = groundHeightReader(frame.terrain.mesh);
    cover.list.pieces.forEach((piece, at) => {
      for (const [surface, away] of surfacesNear(frame, input, piece.x, piece.z)) {
        const clear = away - coverRadius(piece);
        if (clear < (census.clear.get(surface) ?? Infinity)) census.clear.set(surface, clear);
        if (clear < 1) census.near.set(surface, (census.near.get(surface) ?? 0) + 1);
        if (clear < 0) census.on.set(surface, (census.on.get(surface) ?? 0) + 1);
      }
      const size =
        coverScale(piece.along - distance, piece.reach) * (stand[at * COVER_STAND_FLOATS + 3] ?? 0);
      if (!(size > 0)) return;
      census.drawn += 1;
      // The drawn ground under the piece, by the reader everything else that
      // stands on it is stood by: the highest triangle over the point.
      const above = (stand[at * COVER_STAND_FLOATS] ?? 0) - ground(piece.x, piece.z);
      // NaN is no ground at all under a piece that is drawn: a float of any size.
      census.floats = Number.isNaN(above) ? Infinity : Math.max(census.floats, above);
      if (above < -0.1) census.buried += 1;
    });
  }
  return census;
}

function censusFor(ride: CensusRide, walkedGroundOff = false): CoverCensus {
  const key = `${ride.name}${walkedGroundOff ? ' (walked ground off)' : ''}`;
  let census = taken.get(key);
  if (census === undefined) {
    const input = ride.input();
    census = censusOf(
      { ...input, groundCover: true, ...(walkedGroundOff ? { walkedGroundOff: true } : {}) },
      ride.from ?? 0,
      ride.to ?? input.profile.totalDistance,
    );
    taken.set(key, census);
  }
  return census;
}

/** The ride #4631 was found on: sidewalks both sides, a cycleway, a park's paths. */
const SUBURB = CENSUS_RIDES[0] as CensusRide;

describe.each(CENSUS_RIDES)('$name — #4642', (ride) => {
  it('lays no ground cover on a road, a path, a pavement or a drive', () => {
    const census = censusFor(ride);
    expect(Object.fromEntries(census.on)).toEqual({});
    // Its own edge, and a margin: the carriageway by the placer's own figure.
    expect(census.clear.get('ridden road') ?? Infinity).toBeGreaterThanOrEqual(
      COVER_CLEAR_METRES - 1e-6,
    );
    for (const clear of census.clear.values()) expect(clear).toBeGreaterThanOrEqual(0);
  });

  it('lists no more than the belt can draw, and stands every piece it draws on the drawn ground', () => {
    const census = censusFor(ride);
    expect(census.most).toBeLessThanOrEqual(GROUND_COVER_MAX);
    // Never above the ground by more than a standing card is sunk and a
    // little: 5 cm, and that only where a hairpin pinches the ground's rows.
    expect(census.floats).toBeLessThanOrEqual(0.05);
    // Under it only where another pass of the road lays its own ground over
    // this one's (a crossing, a lollipop's junction): out of sight, and few.
    expect(census.buried).toBeLessThanOrEqual(census.drawn * 0.01);
  });
});

describe('the rides between them — #4642', () => {
  it('ride past every kind of surface a piece could be laid on, with pieces within a metre of each', () => {
    const near = new Set<SurfaceName>();
    for (const ride of CENSUS_RIDES)
      for (const surface of censusFor(ride).near.keys()) near.add(surface);
    // Each of these has pieces within a metre of its edge on some ride, so a
    // count of none ON it is not for want of a piece beside it.
    for (const surface of [
      'ridden road',
      'footway',
      'cycleway',
      'park-path',
      'steps',
      'crossing',
      'driveway',
      'shop apron',
      'junction arm',
      'pavement',
      'railway track',
      'unpaved track',
    ] as const) {
      expect(near.has(surface), surface).toBe(true);
    }
  });

  it('draw some: open country’s frames are nearly full, and every ride has a frame with cover', () => {
    for (const ride of CENSUS_RIDES) {
      const census = censusFor(ride);
      expect(census.drawn, ride.name).toBeGreaterThan(100);
    }
    const country = censusFor(
      CENSUS_RIDES.find((ride) => ride.name.startsWith('a country road')) as CensusRide,
    );
    expect(country.most).toBeGreaterThan(GROUND_COVER_MAX * 0.8);
  });
});

describe('the suburb with sidewalks, with the walked ground’s rule left off — the control', () => {
  it('lays cover on its sidewalks and its cycleway: the census sees a piece on a path when one is there', () => {
    const on = censusFor(SUBURB, true).on;
    expect(on.get('footway') ?? 0).toBeGreaterThan(100);
    expect(on.get('cycleway') ?? 0).toBeGreaterThan(40);
    // And with the rule on, the same ride has none on either (the case above).
    expect(censusFor(SUBURB).on.size).toBe(0);
  });

  it('plans a length again when the walked ground it was kept off is another', () => {
    // One ride, one frame, asked twice: without the rule and then with it.
    // The plan is kept from frame to frame, so a plan kept across the two
    // would leave the first one's pieces on the sidewalk under the second.
    const input = SUBURB.input();
    const onPaths = (frame: ReturnType<typeof censusFrame>, asked: CensusInput): number =>
      (frame.groundCover?.list.pieces ?? []).filter((piece) =>
        [...surfacesNear(frame, asked, piece.x, piece.z)].some(
          ([, away]) => away - coverRadius(piece) < 0,
        ),
      ).length;
    let compared = 0;
    for (let distance = SUBURB.from ?? 0; distance <= (SUBURB.to ?? 0); distance += STEP_METRES) {
      const without = { ...input, groundCover: true, walkedGroundOff: true };
      const off = censusFrame(without, distance);
      if (onPaths(off, without) === 0) continue;
      const withIt = { ...input, groundCover: true };
      const on = censusFrame(withIt, distance);
      expect(on.groundCover?.list).not.toBe(off.groundCover?.list);
      expect(onPaths(on, withIt)).toBe(0);
      compared += 1;
    }
    expect(compared).toBeGreaterThan(3);
  });
});

describe('what arrives after a length was planned — #4642', () => {
  const rideNamed = (name: string): CensusRide => {
    const found = CENSUS_RIDES.find((ride) => ride.name === name);
    if (found === undefined) throw new Error(`no census ride is named ${name}`);
    return found;
  };

  /** The pieces of `pieces` that stand on a surface of `frame`. */
  const standingOn = (
    pieces: readonly CoverPiece[],
    frame: ReturnType<typeof censusFrame>,
    asked: CensusInput,
  ): number =>
    pieces.filter((piece) =>
      [...surfacesNear(frame, asked, piece.x, piece.z)].some(
        ([, away]) => away - coverRadius(piece) < 0,
      ),
    ).length;

  // An open-world ride's buildings are planned again as it goes on, and its
  // map arrives a tile at a time: one road, one place, and more of the map.
  it.each([
    { what: 'mapped buildings', key: 'mappedBuildings', ride: 'a street of houses with driveways' },
    { what: 'mapped town', key: 'mappedTown', ride: 'a city street' },
  ] as const)('takes the cover off the $what that arrive', ({ key, ride }) => {
    const whole: CensusInput = { ...rideNamed(ride).input(), groundCover: true };
    const { [key]: arrives, ...before } = whole;
    expect(arrives).toBeDefined();
    let covered = 0;
    const total: number = whole.profile.totalDistance;
    for (let distance = 0; distance <= total; distance += STEP_METRES) {
      const early = censusFrame(before, distance).groundCover?.list.pieces ?? [];
      const frame = censusFrame(whole, distance);
      expect(standingOn(frame.groundCover?.list.pieces ?? [], frame, whole)).toBe(0);
      covered += standingOn(early, frame, whole);
    }
    // Non-vacuity: the plans made before it arrived did stand on it.
    expect(covered).toBeGreaterThan(20);
  });

  it('takes the cover out of water that arrives', () => {
    const profile = northRoute(2_000, () => 40);
    const input: CensusInput = { profile, origin: corridorOrigin(profile), groundCover: true };
    expect(censusFrame(input, 800).groundCover?.list.pieces.length).toBeGreaterThan(300);
    const lake: LandClassMask = { ...NO_LAND_CLASS, classAt: () => 'water' };
    expect(censusFrame({ ...input, landClass: lake }, 800).groundCover?.list.pieces).toEqual([]);
  });

  it('keeps no length out of reach: one ridden back to is planned again, to the same pieces', () => {
    const profile = northRoute(2_000, () => 40);
    const input: CensusInput = { profile, origin: corridorOrigin(profile), groundCover: true };
    const first = censusFrame(input, 800).groundCover?.list.pieces ?? [];
    censusFrame(input, 1_500);
    const again = censusFrame(input, 800).groundCover?.list.pieces ?? [];
    expect(first.length).toBeGreaterThan(300);
    expect(again).toEqual(first);
    const held = new Set(first);
    expect(again.filter((piece) => held.has(piece))).toEqual([]);
  });
});

describe('what a frame carries — #4642', () => {
  const profile = northRoute(2_000, () => 40);
  const input: CensusInput = { profile, origin: corridorOrigin(profile) };

  it('carries none unless the rung draws it', () => {
    expect(censusFrame(input, 800).groundCover).toBeUndefined();
    expect(censusFrame({ ...input, groundCover: false }, 800).groundCover).toBeUndefined();
    expect(
      censusFrame({ ...input, groundCover: true }, 800).groundCover?.list.pieces.length,
    ).toBeGreaterThan(300);
  });

  it('is the same frame with and without it, but for the cover', () => {
    const withIt = censusFrame({ ...input, groundCover: true }, 800);
    const without = censusFrame(input, 800);
    expect(withIt.groundCover).toBeDefined();
    expect(Object.keys(withIt).sort()).toEqual([...Object.keys(without), 'groundCover'].sort());
    // Everything a frame carries but the cover, and the two that are lent
    // storage and readers, which no two frames share: the ground and the water.
    const planned = (frame: object): object =>
      Object.fromEntries(
        Object.entries(frame).filter(
          ([key]) => key !== 'groundCover' && key !== 'terrain' && key !== 'water',
        ),
      );
    expect(planned(withIt)).toEqual(planned(without));
    expect([...withIt.terrain.mesh.vertices]).toEqual([...without.terrain.mesh.vertices]);
  });

  it('lays none on a village’s own ground, where a village’s frame has no call to spare', () => {
    // This road's first village stands about 500 m: its streets are drawn there.
    const inVillage = censusFrame({ ...input, groundCover: true }, 500);
    expect(inVillage.streets.length).toBeGreaterThan(0);
    expect(inVillage.groundCover?.list.pieces).toEqual([]);
    // And 300 m on, clear of it, the verge has its cover.
    const clearOfIt = censusFrame({ ...input, groundCover: true }, 800);
    expect(clearOfIt.groundCover?.list.pieces.length).toBeGreaterThan(300);
  });

  it('hands the SAME list for as long as the rider stays in one length of road, and plans a length once', () => {
    const on = { ...input, groundCover: true };
    const first = censusFrame(on, 800.2).groundCover;
    const second = censusFrame(on, 801.9).groundCover;
    const third = censusFrame(on, 803.99).groundCover;
    expect(first?.list.riderChunk).toBe(200);
    expect(first?.list.pieces.length).toBeGreaterThan(300);
    expect(second?.list).toBe(first?.list);
    expect(third?.list).toBe(first?.list);
    expect(third?.riderAlong).toBe(803.99);
    const next = censusFrame(on, 804.01).groundCover;
    expect(next?.list).not.toBe(first?.list);
    expect(next?.list.riderChunk).toBe(201);
    // The lengths still in reach are not planned again: their pieces are the
    // very objects the list before held, which is what lets the belt keep
    // what it wrote for them.
    const before = new Set(first?.list.pieces);
    const kept = next?.list.pieces.filter((piece) => before.has(piece)) ?? [];
    expect(kept.length).toBeGreaterThan((next?.list.pieces.length ?? 0) * 0.8);
  });

  it('never brings a piece in at a size: one new to the list is nothing until the rider has ridden on', () => {
    const on = { ...input, groundCover: true };
    let before = new Set(censusFrame(on, 600).groundCover?.list.pieces);
    let joined = 0;
    for (let chunk = 151; chunk < 190; chunk += 1) {
      // The first moment of the next length of road.
      const distance = chunk * COVER_CHUNK_METRES;
      const pieces = censusFrame(on, distance).groundCover?.list.pieces ?? [];
      for (const piece of pieces) {
        if (before.has(piece)) continue;
        joined += 1;
        expect(coverScale(piece.along - distance, piece.reach)).toBe(0);
      }
      before = new Set(pieces);
    }
    expect(joined).toBeGreaterThan(1_000);
  });

  it('never takes a piece out at a size: one that leaves the list was nothing already', () => {
    const on = { ...input, groundCover: true };
    let before: readonly CoverPiece[] = censusFrame(on, 600).groundCover?.list.pieces ?? [];
    let left = 0;
    for (let chunk = 151; chunk < 190; chunk += 1) {
      const distance = chunk * COVER_CHUNK_METRES;
      const now = new Set(censusFrame(on, distance).groundCover?.list.pieces);
      for (const piece of before) {
        if (now.has(piece)) continue;
        left += 1;
        // At the last moment of the length it was last listed in.
        expect(coverScale(piece.along - distance, piece.reach)).toBe(0);
      }
      before = [...now];
    }
    expect(left).toBeGreaterThan(1_000);
  });

  it('plans again for another route, and not for another frame of this one', () => {
    const on = { ...input, groundCover: true };
    const here = censusFrame(on, 800).groundCover?.list;
    const other = northRoute(2_000, () => 40);
    const there = censusFrame(
      { profile: other, origin: corridorOrigin(other), groundCover: true },
      800,
    ).groundCover?.list;
    expect(there).not.toBe(here);
    // The same road, so the same pieces in the same places: the plan is the map's.
    expect(there?.pieces.map((piece) => [piece.x, piece.z, piece.family])).toEqual(
      here?.pieces.map((piece) => [piece.x, piece.z, piece.family]),
    );
  });
});

describe('on the frame’s own ground — #4642', () => {
  it('stands a card’s foot on the ground the frame draws, on a hill, to the centimetre', () => {
    const profile = hillRoute();
    const input: CensusInput = { profile, origin: corridorOrigin(profile), groundCover: true };
    const stand = new Float32Array(GROUND_COVER_MAX * COVER_STAND_FLOATS);
    let measured = 0;
    let sloped = 0;
    const total: number = profile.totalDistance;
    for (let distance = 200; distance < total - 100; distance += 137) {
      const frame = censusFrame(input, distance);
      const pieces = frame.groundCover?.list.pieces ?? [];
      standCover(frame.terrain.mesh, pieces, stand);
      const ground = groundHeightReader(frame.terrain.mesh);
      pieces.forEach((piece, at) => {
        const [y, slopeX, slopeZ, show] = stand.subarray(at * 4, at * 4 + 4) as unknown as [
          number,
          number,
          number,
          number,
        ];
        if (!(show > 0)) return;
        measured += 1;
        expect(Math.abs(y - ground(piece.x, piece.z))).toBeLessThan(0.01);
        if (piece.height === 0) return;
        // And each end of its foot, by the slope it was handed: the corners
        // the shader draws (`coverStandingCorner`), read against the ground.
        if (Math.hypot(slopeX, slopeZ) > 0.03) sloped += 1;
        // Clear of the verge, whose fall ends in a kink no one slope follows.
        const pastTheVerge =
          Math.abs(piece.lateral) - ROAD_WIDTH_METRES / 2 - coverRadius(piece) > 0.7;
        for (const across of [-0.5, 0.5]) {
          const corner = coverStandingCorner(
            [across, 0, 0],
            [piece.x, y, piece.z],
            [piece.width, piece.height, piece.yaw],
            [slopeX, slopeZ, 1],
          );
          const under = ground(corner[0], corner[2]);
          // ⚠️ Never ABOVE the ground, anywhere: a card's end in the air is
          // what would show. On the verge an end may be under it, where the
          // verge's fall ends; past the verge it is sunk by its sink alone.
          expect(corner[1]).toBeLessThanOrEqual(under + 0.02);
          if (pastTheVerge) expect(corner[1]).toBeGreaterThan(under - COVER_SINK_METRES - 0.06);
        }
      });
    }
    expect(measured).toBeGreaterThan(2_000);
    // Non-vacuity: the hill is one, so the slope was read and not nought.
    expect(sloped).toBeGreaterThan(200);
  });

  it('moves with the ground as its rows slide: the same piece on two frames stands on each frame’s ground', () => {
    // A road that rolls: between two rows the drawn ground is a chord of it,
    // so where the rows are changes the height under a piece by millimetres.
    const profile = rollingRoute();
    const input: CensusInput = { profile, origin: corridorOrigin(profile), groundCover: true };
    const stand = new Float32Array(GROUND_COVER_MAX * COVER_STAND_FLOATS);
    const heights = new Map<CoverPiece, number[]>();
    // Four frames inside one length of road: the list is one object, the ground is four.
    for (const distance of [400.1, 401.3, 402.2, 403.7]) {
      const frame = censusFrame(input, distance);
      const pieces = frame.groundCover?.list.pieces ?? [];
      standCover(frame.terrain.mesh, pieces, stand);
      const ground = groundHeightReader(frame.terrain.mesh);
      pieces.forEach((piece, at) => {
        if (!((stand[at * 4 + 3] ?? 0) > 0)) return;
        expect(Math.abs((stand[at * 4] ?? 0) - ground(piece.x, piece.z))).toBeLessThan(0.01);
        heights.set(piece, [...(heights.get(piece) ?? []), stand[at * 4] ?? 0]);
      });
    }
    // The rows slide under a piece, so its height is read again each frame
    // and is not the same number: a height read once would have been.
    const moved = [...heights.values()].filter(
      (each) => each.length === 4 && Math.max(...each) - Math.min(...each) > 1e-4,
    );
    expect(moved.length).toBeGreaterThan(50);
    // By millimetres: it is the same ground, sampled on other rows.
    for (const each of moved) expect(Math.max(...each) - Math.min(...each)).toBeLessThan(0.05);
  });

  it('shows nothing of a piece the frame has no ground under', () => {
    const profile = northRoute(2_000, () => 40);
    const input: CensusInput = { profile, origin: corridorOrigin(profile), groundCover: true };
    const here = censusFrame(input, 500);
    const far = censusFrame(input, 1_500);
    const pieces = here.groundCover?.list.pieces ?? [];
    const stand = new Float32Array(GROUND_COVER_MAX * COVER_STAND_FLOATS).fill(9);
    // The pieces about 500 m on the ground of the frame at 1 500 m: no row is theirs.
    standCover(far.terrain.mesh, pieces, stand);
    for (let at = 0; at < pieces.length; at += 1) expect(stand[at * 4 + 3]).toBe(0);
    standCover(here.terrain.mesh, pieces, stand);
    expect(pieces.filter((_, at) => stand[at * 4 + 3] === 1).length).toBe(pieces.length);
  });
});

describe('where the frame’s ground is not what a piece was planned on — #4642', () => {
  const profile = northRoute(2_000, () => 40);
  const COLUMNS = TERRAIN_COLUMN_OFFSETS.length;

  /** A frame's pieces and a copy of its ground, which is lent, to change. */
  const taken = () => {
    const frame = censusFrame({ profile, origin: corridorOrigin(profile), groundCover: true }, 800);
    const { mesh } = frame.terrain;
    const own: TerrainMesh = {
      ...mesh,
      vertices: mesh.vertices.slice(),
      fields: mesh.fields.slice(),
    };
    return { pieces: frame.groundCover?.list.pieces ?? [], mesh: own };
  };
  /** The odometer of the ground's row `row`. */
  const rowAt = (mesh: TerrainMesh, row: number): number =>
    mesh.fields[row * 2 * COLUMNS * 2] as number;
  /** The last row at or before `along`. */
  const rowBefore = (mesh: TerrainMesh, along: number): number => {
    let row = 0;
    while (row + 1 < mesh.rows && rowAt(mesh, row + 1) <= along) row += 1;
    return row;
  };
  /** How much of each piece shows. */
  const shows = (mesh: TerrainMesh, pieces: readonly CoverPiece[]): number[] => {
    const stand = new Float32Array(pieces.length * COVER_STAND_FLOATS);
    standCover(mesh, pieces, stand);
    return pieces.map((_, at) => stand[at * COVER_STAND_FLOATS + 3] as number);
  };

  it('hides a piece between two rows whose quads are not drawn, and no other', () => {
    const { pieces, mesh } = taken();
    const row = rowBefore(mesh, 806);
    const undrawn = new Uint8Array(mesh.rows);
    undrawn[row] = 1;
    // A pair that IS drawn and carries a riser: any other byte (`TerrainMesh.undrawn`).
    undrawn[row + 1] = 2;
    const shown = shows({ ...mesh, undrawn }, pieces);
    const over = pieces.map((piece) => rowBefore(mesh, piece.along) === row);
    expect(over.filter(Boolean).length).toBeGreaterThan(5);
    expect(shown).toEqual(over.map((hidden) => (hidden ? 0 : 1)));
    // The control: with every quad drawn each of them shows whole.
    expect(shows(mesh, pieces).every((share) => share === 1)).toBe(true);
  });

  it('hides a piece the ground is drawn away from, going as it goes', () => {
    const { pieces, mesh } = taken();
    const [whole, gone] = COVER_MISPLACED_METRES;
    const movedBy = (metres: number): number[] => {
      const vertices = mesh.vertices.slice();
      for (let at = 0; at < vertices.length; at += 3) vertices[at] = vertices[at]! + metres;
      return shows({ ...mesh, vertices }, pieces);
    };
    expect(pieces.length).toBeGreaterThan(300);
    for (const share of movedBy(whole - 0.01)) expect(share).toBe(1);
    for (const share of movedBy((whole + gone) / 2)) expect(share).toBeCloseTo(0.5, 2);
    // Nothing at all from there on, as a pass moved at a turning point is.
    for (const metres of [gone + 0.01, 1, 5]) {
      for (const share of movedBy(metres)) expect(share).toBe(0);
    }
  });

  it('hides a piece where the ground’s rows close up, going as they close', () => {
    const { pieces, mesh } = taken();
    const row = rowBefore(mesh, 806);
    const [open, pinched] = COVER_PINCHED_SHARE;
    const stride = 2 * COLUMNS * 3;
    /** Every piece in the row's gap, with the two rows drawn `share` of their road apart. */
    const closedTo = (share: number): number[] => {
      const vertices = mesh.vertices.slice();
      for (let at = 0; at < stride; at += 1) {
        const near = vertices[row * stride + at] as number;
        const far = vertices[(row + 1) * stride + at] as number;
        vertices[(row + 1) * stride + at] = near + (far - near) * share;
      }
      const from = rowAt(mesh, row);
      // Each where the closed rows put it, so none is hidden for being misplaced.
      const between = pieces
        .filter((piece) => rowBefore(mesh, piece.along) === row)
        .map((piece) => ({ ...piece, z: piece.z - (piece.along - from) * (1 - share) }));
      expect(between.length).toBeGreaterThan(5);
      return shows({ ...mesh, vertices }, between);
    };
    for (const share of closedTo(1)) expect(share).toBe(1);
    for (const share of closedTo(open + 0.01)) expect(share).toBe(1);
    for (const share of closedTo((open + pinched) / 2)) expect(share).toBeCloseTo(0.5, 1);
    for (const share of closedTo(pinched - 0.01)) expect(share).toBe(0);
    for (const share of closedTo(0.1)) expect(share).toBe(0);
  });
});

describe('in water — #4642', () => {
  it('lays none in a lake or a stream beside the road', () => {
    const profile = lakeValleyRoute();
    const input: CensusInput = { profile, origin: corridorOrigin(profile), groundCover: true };
    const ways = waterways(profile, scatterSeed(profile), NO_LAND_CLASS);
    const total: number = profile.totalDistance;
    let pieces = 0;
    let wetBands = 0;
    for (let distance = 0; distance <= total; distance += COVER_REACH_METRES[1]) {
      for (const piece of censusFrame(input, distance).groundCover?.list.pieces ?? []) {
        pieces += 1;
        expect(inWater(ways, profile, piece.along, piece.lateral)).toBe(false);
      }
      // Non-vacuity: the band a piece could stand in IS wet along this road.
      for (const lateral of [-9, -6, 6, 9])
        if (inWater(ways, profile, distance, lateral)) wetBands += 1;
    }
    expect(pieces).toBeGreaterThan(1_000);
    expect(wetBands).toBeGreaterThan(5);
  });
});
