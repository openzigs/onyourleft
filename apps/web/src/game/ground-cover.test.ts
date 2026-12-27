// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ground cover's own arithmetic — #4642 (`ground-cover.ts`): where a
 * candidate stands, how it fades, what the season shows of it, where its card
 * is on the frame's ground, and the layout of the atlas it wears.
 *
 * `ground-cover-scene.test.ts` holds what a FRAME carries, read back off
 * `sceneFrame`, and `ground-cover-belt.test.ts` what the renderer draws of it.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { GlslProgram } from './glsl-program-testing';
import { glslFunction } from './glsl-testing';
import {
  BARE_WITHOUT_STONES,
  COVER_ATLAS_COLUMNS,
  COVER_ATLAS_ROWS,
  COVER_BAND_METRES,
  COVER_BAND_SHARES,
  COVER_BOUNDARY_FOOT_METRES,
  COVER_BOUNDARY_PULL_METRES,
  COVER_BOUNDARY_PULL_SHARE,
  COVER_CHUNK_FRINGE,
  COVER_FAMILIES,
  COVER_FAR_ALPHA,
  COVER_FOOT,
  COVER_FORMS,
  COVER_FRINGE_BEND_METRES,
  COVER_FRINGE_CLEAR_METRES,
  COVER_FRINGE_OVERHANG_METRES,
  COVER_FRINGE_ROOT_METRES,
  COVER_GRASS_LIFT,
  COVER_GRASS_MEAN,
  COVER_LAWNS,
  COVER_LEAN,
  COVER_LEAN_GLSL,
  COVER_MOWN_METRES,
  COVER_OUTER_VERGE_METRES,
  COVER_PATH_PULL_METRES,
  COVER_ROOT_SHADE,
  COVER_END,
  COVER_PATH_ROWS,
  COVER_PULL_GLSL,
  coverEndAlpha,
  coverPull,
  COVER_SHADE_GLSL,
  COVER_SNOW_BURIES,
  COVER_TILE_MARGIN_PIXELS,
  COVER_TILE_METRES,
  COVER_TILT,
  GRASS_TILES,
  COVER_BEHIND_STRETCH,
  COVER_BLADES,
  COVER_CARD_GLSL,
  COVER_CHUNK_CANDIDATES,
  COVER_CHUNK_METRES,
  COVER_CLEAR_METRES,
  COVER_EDGE_FIT_METRES,
  COVER_FACING_SPREAD,
  COVER_BEHIND_FREE_METRES,
  COVER_BLOOM_BAND_METRES,
  COVER_BLOOM_BEFORE_METRES,
  COVER_BLOOM_FROM,
  COVER_CELL_GLSL,
  COVER_CHUNK_FEET,
  COVER_CHUNK_SWARD,
  COVER_FOOT_THICK_METRES,
  COVER_FRINGE_LIFT,
  COVER_SNOW_BENDS,
  COVER_BLOOM_HEIGHT_METRES,
  COVER_MIX,
  COVER_STRAW,
  COVER_PATCH_THIN,
  COVER_SWARD_BAND_METRES,
  COVER_SWARD_EDGE_METRES,
  COVER_SWARD_REACH_METRES,
  COVER_WIDE_TILES,
  COVER_FADE_FROM,
  COVER_LIFT_METRES,
  COVER_REACH_METRES,
  COVER_SHARE_GLSL,
  COVER_SINK_METRES,
  COVER_TILES,
  COVER_TILE_PIXELS,
  COVER_VERGE_GRIT_SHARE,
  COVER_VERGE_METRES,
  DRY_GRASS,
  GROUND_COVER_MAX,
  LYING_TILES,
  coverAtlasBytes,
  coverBloom,
  coverCellOf,
  coverCandidates,
  coverCards,
  coverChunk,
  coverChunkAt,
  coverChunksAbout,
  coverDissolve,
  coverDistance,
  coverFarAlpha,
  coverFootAlpha,
  coverList,
  coverListed,
  coverLeast,
  coverLyingCorner,
  coverOffset,
  coverPatch,
  coverRadius,
  coverReach,
  coverRootShade,
  coverShare,
  coverShown,
  coverStandingCorner,
  coverTileAndLean,
  coverTileAndLeanOf,
  coverTilesOf,
  coverTilt,
  coverTint,
  COVER_PHOTO_LIFT,
  dryShare,
  flowerShare,
  fringeLines,
  fringeReach,
  leafShare,
  snowBuried,
  snowShare,
  weedShare,
  writeCover,
  type CoverChunk,
  type CoverBoundaryFoot,
  type CoverGround,
  type CoverPiece,
  type CoverTile,
} from './ground-cover';
import { CAMERA_BEHIND_METRES } from './camera';
import { NO_LAND_CLASS, type LandClass, type LandClassMask } from './land-class';
import { REALISTIC_GROUND_COVER_BYTES } from './realistic-budget';
import { distanceToDrawnRoad } from './road-grid';
import { circuitRoute, hairpinRoute, northRoute } from './route-fixtures-testing';
import { natureOn, type CalendarDay, type Nature } from './season';
import { snowLyingAt } from './snow-patches';
import { corridorOrigin, drawnRoadFrame, ROAD_WIDTH_METRES } from './terrain';

const SUMMER: Nature = { autumn: 0, winter: 0 };
const AUTUMN: Nature = { autumn: 1, winter: 0, flowersOver: 1 };
const WINTER: Nature = { autumn: 0, winter: 1, flowersOver: 1 };
const ROAD_EDGE = ROAD_WIDTH_METRES / 2;

/** A land of one class everywhere. */
const landOf = (
  land: LandClass,
  bare?: 'earth' | 'stone' | 'ice' | 'sand' | 'paved',
): LandClassMask => ({
  ...NO_LAND_CLASS,
  classAt: () => land,
  bareSurfaceAt: () => bare,
});

/** A ride on `profile` over `land`, with nothing on it but its own road. */
function groundOf(
  profile = northRoute(2_000, () => 40),
  land: LandClassMask = NO_LAND_CLASS,
  clear: CoverGround['clear'] = () => true,
  more: Pick<CoverGround, 'boundary' | 'path'> = {},
): CoverGround {
  const origin = corridorOrigin(profile);
  return {
    profile,
    origin,
    seed: 7,
    land,
    road: (x, z, reach) => distanceToDrawnRoad(profile, origin, x, z, reach),
    clear,
    ...more,
  };
}

/** Every candidate of `chunks` lengths of road from `from`. */
function candidates(ground: CoverGround, from = 100, chunks = 40): CoverPiece[] {
  return Array.from({ length: chunks }, (_, at) => coverCandidates(ground, from + at)).flat();
}

const piece = (over: Partial<CoverPiece> = {}): CoverPiece => ({
  along: 0,
  lateral: 5,
  x: 0,
  z: 0,
  tangentX: 0,
  tangentZ: 1,
  family: 'grass',
  form: 'meadow',
  yaw: 0,
  width: 0.6,
  height: 0.3,
  depth: 0,
  lean: 0,
  reach: 20,
  roll: 0.5,
  ...over,
});

/** How wide the widest of the small pieces is, in metres: a sward's card is wider than any of them. */
const SMALL_METRES = 1.5;

/** The cards of the sward itself: grass across the verge, and not a tuft at a foot. */
const swards = (pieces: readonly CoverPiece[]): CoverPiece[] =>
  pieces.filter((each) => each.family === 'grass' && each.width > SMALL_METRES);

describe('how a piece fades — #4642', () => {
  it('is whole to a share of its reach, nothing at its reach, and smooth between', () => {
    expect(coverShare(0, 20)).toBe(1);
    expect(coverShare(20 * COVER_FADE_FROM, 20)).toBe(1);
    expect(coverShare(20, 20)).toBe(0);
    expect(coverShare(35, 20)).toBe(0);
    // Strictly smaller with every metre between the two, and never a step.
    let last = 1;
    for (let ahead = 20 * COVER_FADE_FROM + 0.25; ahead < 20; ahead += 0.25) {
      const scale = coverShare(ahead, 20);
      expect(scale).toBeLessThan(last);
      expect(last - scale).toBeLessThan(0.12);
      last = scale;
    }
  });

  it('is whole for the first metres behind the rider, which the camera sees, and gone by the camera', () => {
    expect(coverDistance(3)).toBe(3);
    expect(coverDistance(-3)).toBe((3 - COVER_BEHIND_FREE_METRES) * COVER_BEHIND_STRETCH);
    // The bottom corners of the picture: the ground nearest the eye.
    for (const reach of [COVER_REACH_METRES[0], COVER_SWARD_REACH_METRES[0]]) {
      expect(coverShare(-COVER_BEHIND_FREE_METRES, reach)).toBe(1);
      expect(coverShare(-COVER_BEHIND_FREE_METRES / 2, reach)).toBe(1);
    }
    // And nothing is spent behind the camera, whatever its reach.
    const furthest = Math.max(COVER_REACH_METRES[1], COVER_SWARD_REACH_METRES[1]);
    expect(coverShare(-CAMERA_BEHIND_METRES, furthest)).toBe(0);
    expect(coverShare(-CAMERA_BEHIND_METRES + 1, furthest)).toBeGreaterThan(0);
  });

  it('is the GLSL three is handed', () => {
    const drawn = glslFunction(COVER_SHARE_GLSL, 'oylCoverShare');
    for (const reach of [COVER_REACH_METRES[0], 17.5, COVER_REACH_METRES[1]]) {
      for (const ahead of [-12, -5, -3.1, -2.2, -1.5, 0, 3, 7.9, 11, 16.4, 22, 29.9, 31]) {
        expect(drawn(ahead, reach)).toBeCloseTo(coverShare(ahead, reach), 12);
      }
    }
  });

  it('comes a blade at a time: each at a share of its own, none of it at nought and all of it at one — #5002', () => {
    const [across, up] = COVER_BLADES;
    const blades = Array.from(
      { length: 400 },
      (_, at) => [((at % 20) / 20) * across, (Math.floor(at / 20) / 20) * up] as const,
    );
    const drawn = (share: number): number =>
      blades.reduce((sum, blade) => sum + coverDissolve(blade, share), 0) / blades.length;
    expect(drawn(0)).toBe(0);
    expect(drawn(1)).toBe(1);
    for (const blade of blades) {
      let last = 0;
      for (let share = 0; share <= 1; share += 0.02) {
        const now = coverDissolve(blade, share);
        // Once a blade is there it stays, and it comes over a third of the card's coming.
        expect(now).toBeGreaterThanOrEqual(last);
        expect(now - last).toBeLessThan(0.06);
        last = now;
      }
    }
    // Some of the card is there while some is not: it thickens, and is not a card fading whole.
    const half = blades.map((blade) => coverDissolve(blade, 0.45));
    expect(half.filter((each) => each > 0.9).length).toBeGreaterThan(20);
    expect(half.filter((each) => each < 0.1).length).toBeGreaterThan(10);
  });

  it('comes as the GLSL three is handed has it, on any card — #5002', () => {
    const program = new GlslProgram(COVER_SHADE_GLSL);
    for (const share of [0, 0.1, 0.35, 0.5, 0.8, 1]) {
      for (const blade of [
        [0, 0],
        [0.4, 1.7],
        [6.9, 0.3],
        [61.25, 30.5],
      ] as const) {
        expect(program.call('oylCoverDissolve', blade, share), String(blade)).toBeCloseTo(
          coverDissolve(blade, share),
          9,
        );
      }
    }
  });

  it('gives every piece a reach of its own between the two ends, most of them short', () => {
    expect(coverReach(0)).toBe(COVER_REACH_METRES[0]);
    expect(coverReach(1)).toBeCloseTo(COVER_REACH_METRES[1], 12);
    const all = candidates(groundOf());
    const grass = new Set(swards(all));
    const reaches = all
      .filter((each) => !grass.has(each) && each.family !== 'flower')
      .map((each) => each.reach);
    const past = (metres: number, of = reaches): number =>
      of.filter((reach) => reach > metres).length / of.length;
    // No ring: the pieces still drawn thin out metre by metre to the far end.
    expect(past(8.5)).toBeGreaterThan(0.8);
    expect(past(15)).toBeGreaterThan(0.35);
    expect(past(15)).toBeLessThan(0.55);
    expect(past(25)).toBeGreaterThan(0.06);
    expect(past(25)).toBeLessThan(0.2);
    expect(new Set(reaches).size).toBeGreaterThan(reaches.length * 0.99);
    // The sward thins the same way, and none of it goes as near as the nearest of these.
    const thinning = [...grass].map((each) => each.reach);
    expect(Math.min(...thinning)).toBeGreaterThanOrEqual(COVER_SWARD_REACH_METRES[0]);
    expect(Math.max(...thinning)).toBeLessThanOrEqual(COVER_SWARD_REACH_METRES[1]);
    expect(past(11, thinning)).toBeGreaterThan(0.7);
    expect(past(20, thinning)).toBeGreaterThan(0.2);
    expect(past(20, thinning)).toBeLessThan(0.45);
    expect(past(27, thinning)).toBeLessThan(0.15);
  });
});

/** A hedge along each side of a road that runs north, where the verge's own row stands. */
const HEDGE_X = 5.6;
const HEDGE_HALF = 0.55;
const hedges: NonNullable<CoverGround['boundary']> = (x, z, reach) => {
  const at = Math.sign(x) * HEDGE_X;
  return Math.abs(x - at) - HEDGE_HALF < reach
    ? { x: at, z, acrossX: 1, acrossZ: 0, half: HEDGE_HALF }
    : undefined;
};

describe('when a piece joins the frame’s list — #4642', () => {
  it('lists a piece for the whole of the chunk before the one it first shows in', () => {
    // The list changes only when the rider enters another chunk. A piece
    // that is NOT listed must be nothing wherever in the chunk the rider is
    // and wherever in its own chunk it stands: or it would pop in at a size.
    for (const reach of [COVER_REACH_METRES[0], 13.7, 21, COVER_REACH_METRES[1]]) {
      for (let chunk = -12; chunk <= 12; chunk += 1) {
        if (coverListed(chunk, 0, reach)) continue;
        for (let rider = 0; rider <= COVER_CHUNK_METRES; rider += 0.5) {
          for (let within = 0; within <= COVER_CHUNK_METRES; within += 0.5) {
            const ahead = chunk * COVER_CHUNK_METRES + within - rider;
            expect(coverShare(ahead, reach)).toBe(0);
          }
        }
      }
    }
  });

  it('lists nothing it could not draw: a chunk past every reach is in no list', () => {
    const [first, last] = coverChunksAbout(10);
    expect(coverListed(last + 1, 10, COVER_REACH_METRES[1])).toBe(false);
    expect(coverListed(first - 1, 10, COVER_REACH_METRES[1])).toBe(false);
    // And the chunks it asks for reach every piece that is listed.
    expect(coverListed(last, 10, COVER_REACH_METRES[1])).toBe(true);
    expect(coverListed(first, 10, COVER_REACH_METRES[1])).toBe(true);
    // Fewer behind than ahead, by the stretch.
    expect(10 - first).toBeLessThan(last - 10);
  });

  it('holds a frame to GROUND_COVER_MAX, leaving out the pieces furthest through their reach', () => {
    // A chunk far fuller than any land gives: 80 pieces, half of them long.
    const made = new Map<number, CoverChunk>();
    const chunkOf = (index: number): CoverChunk => {
      const chunk = made.get(index) ?? {
        index,
        pieces: Array.from({ length: 80 }, (_, at) =>
          piece({
            along: (index + (at + 0.5) / 80) * COVER_CHUNK_METRES,
            reach: at % 2 === 0 ? COVER_REACH_METRES[0] : COVER_REACH_METRES[1],
          }),
        ),
      };
      made.set(index, chunk);
      return chunk;
    };
    const list = coverList(50, chunkOf);
    expect(list.pieces).toHaveLength(GROUND_COVER_MAX);
    expect(list.riderChunk).toBe(50);
    const chunkIn = (each: CoverPiece): number => Math.floor(each.along / COVER_CHUNK_METRES);
    const through = (each: CoverPiece): number => coverLeast(chunkIn(each), 50) / each.reach;
    const kept = Math.max(...list.pieces.map(through));
    // Everything of the rider's own chunk and the ones either side is kept:
    // it is what is drawn largest, wherever in the chunk the rider is.
    for (const near of [49, 50, 51]) {
      expect(list.pieces.filter((each) => chunkIn(each) === near)).toHaveLength(80);
    }
    // And nothing left out was nearer through its reach than something kept.
    const all = [];
    const [first, last] = coverChunksAbout(50);
    for (let index = first; index <= last; index += 1) {
      all.push(...chunkOf(index).pieces.filter((each) => coverListed(index, 50, each.reach)));
    }
    expect(all.length).toBeGreaterThan(GROUND_COVER_MAX);
    const left = all.filter((each) => !list.pieces.includes(each));
    expect(Math.min(...left.map(through))).toBeGreaterThanOrEqual(kept);
  });

  it.each([
    { seed: 7, hedged: false },
    { seed: 8, hedged: false },
    { seed: 9, hedged: false },
    { seed: 10, hedged: false },
    { seed: 7, hedged: true },
  ])(
    'keeps open country inside GROUND_COVER_MAX without leaving a piece out: %o',
    ({ seed, hedged }) => {
      const ground: CoverGround = {
        ...groundOf(undefined, undefined, undefined, hedged ? { boundary: hedges } : {}),
        seed,
      };
      const chunks = new Map<number, CoverChunk>();
      const chunkOf = (index: number): CoverChunk => {
        const known = chunks.get(index) ?? coverChunk(ground, index);
        chunks.set(index, known);
        return known;
      };
      let most = 0;
      for (let rider = 60; rider < 300; rider += 1) {
        const [first, last] = coverChunksAbout(rider);
        let listed = 0;
        for (let index = first; index <= last; index += 1) {
          listed += chunkOf(index).pieces.filter((each) =>
            coverListed(index, rider, each.reach),
          ).length;
        }
        most = Math.max(most, listed);
        expect(coverList(rider, chunkOf).pieces).toHaveLength(listed);
      }
      console.log(
        `#4642: open country lists ${String(most)} pieces at the most, of ${String(GROUND_COVER_MAX)}`,
      );
      expect(most).toBeLessThanOrEqual(GROUND_COVER_MAX);
      // Non-vacuity: the budget is spent, not idle.
      expect(most).toBeGreaterThan(GROUND_COVER_MAX * 0.7);
    },
  );
});

describe('where a candidate stands — #4642', () => {
  it('draws the same candidates for the same length of road, and others for the next', () => {
    const ground = groundOf();
    expect(coverCandidates(ground, 120)).toEqual(coverCandidates(ground, 120));
    expect(coverCandidates(ground, 121)).not.toEqual(
      coverCandidates(ground, 120).map((each) => ({
        ...each,
        along: each.along + COVER_CHUNK_METRES,
      })),
    );
    expect(coverCandidates({ ...ground, seed: 8 }, 120)).not.toEqual(coverCandidates(ground, 120));
  });

  it('stands a lapped circuit’s pieces beside its road on every lap, and before its line', () => {
    const profile = circuitRoute(120);
    expect(profile.loop).toBe(true);
    const ground = groundOf(profile);
    const lap = Number(profile.totalDistance);
    for (const index of [
      -2,
      0,
      5,
      Math.floor(lap / COVER_CHUNK_METRES),
      Math.floor((lap * 3) / COVER_CHUNK_METRES),
    ]) {
      const pieces = coverChunk(ground, index).pieces;
      expect(pieces.length).toBeGreaterThan(COVER_CHUNK_CANDIDATES * 0.3);
      for (const each of pieces) {
        const edge = distanceToDrawnRoad(profile, ground.origin, each.x, each.z, 30) - ROAD_EDGE;
        expect(edge).toBeLessThanOrEqual(COVER_SWARD_BAND_METRES[1] + 1e-6);
        if (each.family === 'fringe') continue;
        expect(edge).toBeGreaterThanOrEqual(coverRadius(each) + COVER_CLEAR_METRES - 1e-9);
      }
    }
  });

  it('stands the small things in the band beside the road, both sides: none on the mown strip but grit, most on the outer verge', () => {
    const every = candidates(groundOf());
    const grass = new Set(swards(every));
    const all = every.filter(
      (each) => !grass.has(each) && each.family !== 'fringe' && each.family !== 'flower',
    );
    expect(all.length).toBeGreaterThan(250);
    const fromEdge = all.map((each) => Math.abs(each.lateral) - ROAD_EDGE);
    expect(Math.min(...fromEdge)).toBeGreaterThanOrEqual(COVER_BAND_METRES[0]);
    expect(Math.max(...fromEdge)).toBeLessThanOrEqual(COVER_BAND_METRES[1]);
    // A card too wide for where it was drawn is moved out to fit, never over the edge.
    for (const each of all) {
      expect(Math.abs(each.lateral) - ROAD_EDGE - coverRadius(each)).toBeGreaterThanOrEqual(
        COVER_EDGE_FIT_METRES - 1e-9,
      );
    }
    expect(COVER_EDGE_FIT_METRES).toBeGreaterThan(COVER_CLEAR_METRES);
    // The three bands a draw falls in: the mown strip, the outer verge, and beyond.
    const [mown, verge] = COVER_BAND_SHARES;
    expect(coverOffset(0)).toBe(COVER_BAND_METRES[0]);
    expect(coverOffset(mown)).toBeCloseTo(COVER_MOWN_METRES, 12);
    expect(coverOffset(verge)).toBeCloseTo(COVER_OUTER_VERGE_METRES, 12);
    expect(coverOffset(1)).toBeCloseTo(COVER_BAND_METRES[1], 12);
    for (let u = 0.01; u < 1; u += 0.01) {
      expect(coverOffset(u)).toBeGreaterThan(coverOffset(u - 0.01));
    }
    // "Mown short beside the road": no grass stands on the mown strip.
    const strip = all.filter((each) => Math.abs(each.lateral) - ROAD_EDGE < COVER_MOWN_METRES);
    expect(strip.filter((each) => each.family === 'grass')).toEqual([]);
    // "Thickest along the outer verge": most of the rest are on its 2.3 m, not the 4.5 m beyond.
    const share =
      fromEdge.filter((metres) => metres >= COVER_MOWN_METRES && metres < COVER_OUTER_VERGE_METRES)
        .length / fromEdge.length;
    expect(share).toBeGreaterThan(0.6);
    expect(share).toBeLessThan(0.9);
    const right = all.filter((each) => each.lateral > 0).length / all.length;
    expect(right).toBeGreaterThan(0.44);
    expect(right).toBeLessThan(0.56);
  });

  it('grows the grass in patches: thick here and thin there, rough where it is thickest', () => {
    // The noise itself: the same at a place, smooth across one, and all of 0 to 1 over a ride.
    expect(coverPatch(7, 412.3, 5.1)).toBe(coverPatch(7, 412.3, 5.1));
    expect(coverPatch(8, 412.3, 5.1)).not.toBe(coverPatch(7, 412.3, 5.1));
    const values: number[] = [];
    for (let along = 0; along < 2_000; along += 1.7) {
      const here = coverPatch(7, along, 4);
      values.push(here);
      expect(Math.abs(coverPatch(7, along + 0.05, 4) - here)).toBeLessThan(0.03);
    }
    expect(Math.min(...values)).toBeLessThan(0.1);
    expect(Math.max(...values)).toBeGreaterThan(0.9);
    // And what it does: the outer verge's grass a chunk at a time is none in
    // one and half as many again in another; and thick or thin, tall or low with it.
    const ground = groundOf();
    const counts = Array.from({ length: 120 }, (_, at) => {
      const grass = coverCandidates(ground, 100 + at).filter((each) => each.family === 'grass');
      return grass.length;
    });
    const mean = counts.reduce((sum, count) => sum + count, 0) / counts.length;
    expect(mean).toBeGreaterThan(25);
    expect(Math.min(...counts)).toBeLessThan(mean * 0.7);
    expect(Math.max(...counts)).toBeGreaterThan(mean * 1.2);
    // Rough grass (the taller tiles) and meadow grass both, and no mown piece of grass at all.
    const forms = new Map<string, number>();
    for (const each of candidates(ground).filter((one) => one.family === 'grass')) {
      forms.set(each.form, (forms.get(each.form) ?? 0) + 1);
    }
    expect([...forms.keys()].sort()).toEqual(['meadow', 'rough']);
    expect(forms.get('rough')! / forms.get('meadow')!).toBeGreaterThan(0.5);
    // Where it is rough it is taller: the same offsets, the two forms of it.
    const near = swards(candidates(ground)).filter((each) => Math.abs(each.lateral) < 9);
    const tall = (form: CoverPiece['form']): number => {
      const of = near.filter((each) => each.form === form);
      return of.reduce((sum, each) => sum + each.height, 0) / of.length;
    };
    expect(tall('rough')).toBeGreaterThan(tall('meadow') * 1.15);
  });

  it('puts them in no rows and repeats none: every place, size and turn is its own', () => {
    const all = candidates(groundOf());
    const distinct = (values: readonly number[]): number =>
      new Set(values.map((value) => value.toFixed(3))).size / values.length;
    // To the millimetre, so a few fall together by chance; a row or a repeat would be a handful.
    expect(distinct(all.map((each) => each.lateral))).toBeGreaterThan(0.6);
    expect(distinct(all.map((each) => each.along % COVER_CHUNK_METRES))).toBeGreaterThan(0.6);
    expect(distinct(all.map((each) => each.width))).toBeGreaterThan(0.2);
    expect(distinct(all.map((each) => each.yaw))).toBeGreaterThan(0.5);
    // No two chunks hold the same pattern.
    const pattern = (index: number): string =>
      coverCandidates(groundOf(), index)
        .map(
          (each) =>
            `${(each.along - index * COVER_CHUNK_METRES).toFixed(2)}:${each.lateral.toFixed(2)}`,
        )
        .join(' ');
    expect(new Set(Array.from({ length: 60 }, (_, at) => pattern(200 + at))).size).toBe(60);
  });

  it('turns a standing card square to the road, give or take, leans it a little, and lays a lying one any way', () => {
    // The route runs north, so the road's normal is along x: a card square
    // to the road has its width along x, which is yaw 0 or π.
    const all = candidates(groundOf()).filter((each) => each.family !== 'fringe');
    const standing = all.filter((each) => each.height > 0);
    const lying = all.filter((each) => each.height === 0);
    expect(standing.length).toBeGreaterThan(500);
    expect(lying.length).toBeGreaterThan(100);
    for (const each of standing) {
      expect(Math.abs(Math.sin(each.yaw))).toBeLessThanOrEqual(
        Math.sin(COVER_FACING_SPREAD) + 1e-9,
      );
      expect(each.depth).toBe(0);
      expect(Math.abs(each.lean)).toBeLessThanOrEqual(COVER_LEAN);
    }
    // Spread across the whole of it, not all one way; and leaning both ways.
    expect(standing.some((each) => Math.abs(Math.sin(each.yaw)) > 0.55)).toBe(true);
    expect(standing.some((each) => Math.abs(Math.sin(each.yaw)) < 0.05)).toBe(true);
    expect(standing.some((each) => each.lean > COVER_LEAN * 0.8)).toBe(true);
    expect(standing.some((each) => each.lean < -COVER_LEAN * 0.8)).toBe(true);
    expect(lying.some((each) => Math.abs(Math.sin(each.yaw)) > 0.95)).toBe(true);
    // A lying piece is as deep as it is wide, and does not lean.
    for (const each of lying) {
      expect(each.depth).toBe(each.width);
      expect(each.lean).toBe(0);
    }
  });

  it('lays only grit on the worn verge, and holds every piece to the size its plants are', () => {
    const all = candidates(groundOf()).filter((each) => each.family !== 'fringe');
    const verge = all.filter((each) => Math.abs(each.lateral) - ROAD_EDGE < COVER_VERGE_METRES);
    expect(verge.length).toBeGreaterThan(10);
    // A little grit, and not a gravel strip: three in five of what the mix
    // would stand there are kept (`COVER_VERGE_GRIT_SHARE`).
    expect(COVER_VERGE_GRIT_SHARE).toBe(0.6);
    expect(verge.length).toBeLessThan(90);
    expect(new Set(verge.map((each) => each.family))).toEqual(new Set(['stone']));
    for (const each of verge) {
      expect(coverShown(each, SUMMER, 0)).toBe('grit');
    }
    // Every piece is its first tile's size, 15 % either way: a flower's card
    // a hand high and not a bush (the maintainer's "a daisy is 2 to 3 cm").
    const small = all.filter((each) => each.family !== 'grass' && each.family !== 'flower');
    expect(small.length).toBeGreaterThan(200);
    for (const each of small) {
      const [wide, tall] = COVER_TILE_METRES[coverTilesOf(each.family, each.form)[0] as CoverTile];
      expect(each.width / wide).toBeGreaterThanOrEqual(0.85 - 1e-9);
      expect(each.width / wide).toBeLessThanOrEqual(1.15 + 1e-9);
      if (each.height > 0) expect(each.height / tall).toBeCloseTo(each.width / wide, 9);
    }
    // Grass to a rider's shin and not to their knee.
    const highest = Math.max(...all.map((each) => each.height));
    expect(highest).toBeGreaterThan(0.5);
    expect(highest).toBeLessThanOrEqual(0.7);
  });

  it('chooses by the land: leaves in a wood, flowers in open country, fewer in a town, stones on bare ground, none in water', () => {
    const count = (land: LandClassMask): Record<string, number> => {
      const all = candidates(groundOf(undefined, land)).filter(
        (each) => Math.abs(each.lateral) - ROAD_EDGE >= COVER_VERGE_METRES,
      );
      const tally: Record<string, number> = {
        all: all.length,
        grass: 0,
        weed: 0,
        flower: 0,
        leaf: 0,
        stone: 0,
      };
      for (const each of all) tally[each.family] = (tally[each.family] ?? 0) + 1;
      return tally;
    };
    const open = count(NO_LAND_CLASS);
    const wood = count(landOf('wood'));
    const town = count(landOf('built-up'));
    const park = count(landOf('park'));
    expect(wood['leaf']! / wood['all']!).toBeGreaterThan(2.5 * (open['leaf']! / open['all']!));
    // Wild flowers are the open verge's: none under trees, and none on a lawn.
    expect(open['flower']!).toBeGreaterThan(50);
    expect(wood['flower']).toBe(0);
    expect(town['flower']).toBe(0);
    expect(park['flower']).toBe(0);
    // "Many small tufts that run together into rough grass": grass is most of open country's.
    expect(open['grass']! / open['all']!).toBeGreaterThan(0.55);
    expect(open['weed']!).toBeGreaterThan(open['all']! * 0.03);
    // Under trees it is thinner, and there is some.
    expect(wood['grass']!).toBeGreaterThan(open['grass']! * 0.5);
    expect(wood['grass']!).toBeLessThan(open['grass']! * 0.75);
    // The maintainer's "fewer pieces in a street of houses than in open country".
    expect(town['all']!).toBeLessThan(open['all']! * 0.3);
    expect(town['all']!).toBeGreaterThan(open['all']! * 0.03);
    // A park's and a garden's grass is a mown lawn: the ground's own
    // photograph, and no tuft "set apart on a lawn".
    expect(COVER_LAWNS).toEqual(new Set(['park', 'built-up']));
    expect(park['grass']).toBe(0);
    expect(town['grass']).toBe(0);
    expect(park['all']!).toBeLessThan(open['all']! * 0.5);
    expect(park['weed']!).toBeGreaterThan(20);
    // Bare ground: stones and nothing else, and none on ice, sand or paving.
    const bare = candidates(groundOf(undefined, landOf('bare', 'earth')));
    // Where no sward grows its candidates are small things too: stones here, and a town's weeds.
    expect(bare.length).toBeGreaterThan(500);
    expect(new Set(bare.map((each) => each.family))).toEqual(new Set(['stone']));
    for (const surface of ['ice', 'sand', 'paved'] as const) {
      expect(BARE_WITHOUT_STONES.has(surface)).toBe(true);
      expect(candidates(groundOf(undefined, landOf('bare', surface)))).toEqual([]);
    }
    expect(candidates(groundOf(undefined, landOf('water')))).toEqual([]);
  });

  it('stands nothing before the start or past the end of a road that is not a loop', () => {
    const profile = northRoute(400, () => 40);
    const ground = groundOf(profile);
    const total = Number(profile.totalDistance);
    const last = Math.floor(total / COVER_CHUNK_METRES);
    const about = [-2, -1, 0, last - 1, last, last + 1, last + 2].flatMap((index) =>
      coverCandidates(ground, index),
    );
    expect(about.length).toBeGreaterThan(COVER_CHUNK_CANDIDATES * 0.5);
    for (const each of about) {
      expect(each.along).toBeGreaterThanOrEqual(0);
      expect(each.along).toBeLessThanOrEqual(total);
    }
  });
});

describe('the small things in a wood — #4865', () => {
  it('are the shares its mix says, whichever of its candidates its thin grass leaves to them', () => {
    const [, weed = 0, , leaf = 0, stone = 0] = COVER_MIX.wood.shares;
    // Past the worn verge, whose stones are the road's grit; the grass is the sward's.
    const small = candidates(groundOf(undefined, landOf('wood')), 100, 300).filter(
      (each) =>
        Math.abs(each.lateral) - ROAD_EDGE >= COVER_VERGE_METRES &&
        ['weed', 'leaf', 'stone'].includes(each.family),
    );
    expect(small.length).toBeGreaterThan(3_000);
    const share = (family: CoverPiece['family']): number =>
      small.filter((each) => each.family === family).length / small.length;
    const all = weed + leaf + stone;
    expect(Math.abs(share('weed') - weed / all)).toBeLessThan(0.02);
    expect(Math.abs(share('leaf') - leaf / all)).toBeLessThan(0.02);
    expect(Math.abs(share('stone') - stone / all)).toBeLessThan(0.02);
  });
});

describe('grass with height — #4642', () => {
  const grass = swards(candidates(groundOf()));
  const offsetOf = (each: CoverPiece): number => Math.abs(each.lateral) - ROAD_EDGE;

  it('stands thick from the road to ten metres past a fence, and thins and shortens outwards', () => {
    expect(COVER_CHUNK_SWARD + COVER_CHUNK_FRINGE + COVER_CHUNK_FEET).toBeLessThan(
      COVER_CHUNK_CANDIDATES,
    );
    const offsets = grass.map(offsetOf);
    expect(Math.min(...offsets)).toBeGreaterThanOrEqual(COVER_SWARD_BAND_METRES[0]);
    expect(Math.max(...offsets)).toBeLessThanOrEqual(COVER_SWARD_BAND_METRES[1]);
    // A roadside fence stands 2.6 m from the road's edge: ten metres past it, and more.
    const past = offsets.filter((offset) => offset > 2.6 + 10).length;
    expect(past).toBeGreaterThan(grass.length * 0.1);
    /** The cards a square metre of the strip `from` to `to` metres from the edge, both sides. */
    const thick = (from: number, to: number): number =>
      offsets.filter((offset) => offset >= from && offset < to).length /
      (2 * (to - from) * 40 * COVER_CHUNK_METRES);
    // Each three metres wide: a card a square metre is grass three deep.
    expect(thick(1.6, 4)).toBeGreaterThan(0.45);
    expect(thick(4, 8)).toBeLessThan(thick(1.6, 4));
    expect(thick(8, 16)).toBeLessThan(thick(4, 8));
    expect(thick(8, 16)).toBeGreaterThan(0.12);
    // No eight metres of one side are left bare.
    for (const side of [-1, 1]) {
      for (let chunk = 100; chunk < 140; chunk += 2) {
        const here = grass.filter(
          (each) =>
            each.along >= chunk * COVER_CHUNK_METRES &&
            each.along < (chunk + 2) * COVER_CHUNK_METRES &&
            Math.sign(each.lateral) === side,
        );
        expect(here.length).toBeGreaterThan(12);
      }
    }
    const tall = (from: number, to: number): number => {
      const of = grass.filter((each) => offsetOf(each) >= from && offsetOf(each) < to);
      return of.reduce((sum, each) => sum + each.height, 0) / of.length;
    };
    expect(tall(3, 6)).toBeGreaterThan(tall(11, 16) * 1.08);
    expect(tall(3, 6)).toBeGreaterThan(0.35);
  });

  it('rises from the road’s edge: a card near it is narrower and lower, and none comes nearer than its margin', () => {
    for (const each of grass) {
      expect(offsetOf(each) - coverRadius(each)).toBeGreaterThanOrEqual(
        COVER_SWARD_EDGE_METRES - 1e-9,
      );
    }
    const near = grass.filter((each) => offsetOf(each) < 1.8);
    const out = grass.filter((each) => offsetOf(each) > 3 && offsetOf(each) < 5);
    const mean = (of: readonly CoverPiece[], what: 'width' | 'height'): number =>
      of.reduce((sum, each) => sum + each[what], 0) / of.length;
    expect(near.length).toBeGreaterThan(20);
    expect(mean(near, 'width')).toBeLessThan(mean(out, 'width') * 0.75);
    expect(mean(near, 'height')).toBeLessThan(mean(out, 'height') * 0.9);
  });

  it('stands on no lawn, no bare field and no water, and inside no hedge', () => {
    for (const land of ['park', 'built-up', 'water'] as const) {
      expect(
        candidates(groundOf(undefined, landOf(land))).filter((each) => each.family === 'grass'),
        land,
      ).toEqual([]);
    }
    expect(swards(candidates(groundOf(undefined, landOf('bare', 'earth'))))).toEqual([]);
    const hedged = candidates(groundOf(undefined, undefined, undefined, { boundary: hedges }));
    expect(hedged.length).toBeGreaterThan(1_000);
    for (const each of hedged) {
      if (each.family === 'fringe') continue;
      expect(Math.abs(Math.abs(each.x) - HEDGE_X)).toBeGreaterThanOrEqual(
        HEDGE_HALF + COVER_BOUNDARY_FOOT_METRES[0] - 1e-6,
      );
    }
  });

  it('is not turned far enough to be seen edge-on, and half of it is turned right about', () => {
    // The road runs north, so a card square to it has its width along x.
    for (const each of grass) expect(Math.abs(Math.cos(each.yaw))).toBeGreaterThan(0.85);
    const about = grass.filter((each) => Math.cos(each.yaw) < 0).length / grass.length;
    expect(about).toBeGreaterThan(0.4);
    expect(about).toBeLessThan(0.6);
  });
});

describe('the wild flowers — #4642', () => {
  const ground = groundOf(northRoute(6_000, () => 40));
  const all = candidates(ground, 100, 1_000);
  const flowers = all.filter((each) => each.family === 'flower');

  it('stand in a few patches of the open verge: neither nearly none nor everywhere', () => {
    // 4 km of road: how much of it, ten metres at a time, has flowers on either side.
    const tens = new Set(flowers.map((each) => Math.floor(each.along / 10)));
    expect(tens.size / 400).toBeGreaterThan(0.2);
    expect(tens.size / 400).toBeLessThan(0.65);
    // Where there are some there are several: a patch, and not one here and there.
    expect(flowers.length / tens.size).toBeGreaterThan(5);
    for (const each of flowers) {
      expect(Math.abs(each.lateral) - ROAD_EDGE).toBeLessThan(COVER_BLOOM_BAND_METRES);
      expect(
        coverBloom(ground.seed, each.along + COVER_BLOOM_BEFORE_METRES, each.lateral),
      ).toBeGreaterThan(COVER_BLOOM_FROM);
    }
  });

  it('stand just before the grass that is their stems, as wide as a tile of heads and taller than it', () => {
    const grass = new Map(
      all.filter((each) => each.family === 'grass').map((each) => [each.lateral, each]),
    );
    expect(flowers.length).toBeGreaterThan(300);
    for (const each of flowers) {
      const stems = grass.get(each.lateral) as CoverPiece;
      // #4865: nearer the rider than the grass, which hid all but the tallest of them.
      expect(stems.along - each.along).toBeCloseTo(COVER_BLOOM_BEFORE_METRES, 9);
      expect((stems.z - each.z) * stems.tangentZ).toBeCloseTo(COVER_BLOOM_BEFORE_METRES, 9);
      expect(each.height).toBeGreaterThan(stems.height * 1.2);
      expect(each.width).toBe(Math.min(stems.width, COVER_TILE_METRES['flowers-white'][0]));
      expect(each.width).toBeGreaterThan(1.7);
      // They fade before it does: no flower is left standing where its grass has gone.
      expect(each.reach).toBeLessThan(stems.reach);
      expect(each.reach).toBeGreaterThanOrEqual(COVER_REACH_METRES[0]);
    }
  });

  it('are one kind to a stretch, and every kind somewhere', () => {
    const kinds = new Map<string, Set<string | undefined>>();
    for (const each of flowers) {
      const stretch = `${String(Math.floor((each.along + COVER_BLOOM_BEFORE_METRES) / 28))}:${String(Math.sign(each.lateral))}`;
      const known = kinds.get(stretch) ?? new Set();
      known.add(coverShown(each, SUMMER, 0));
      kinds.set(stretch, known);
    }
    expect(kinds.size).toBeGreaterThan(30);
    for (const kind of kinds.values()) expect(kind.size).toBe(1);
    expect(new Set([...kinds.values()].flatMap((kind) => [...kind]))).toEqual(
      new Set(['flowers-white', 'flowers-yellow', 'flowers-violet']),
    );
  });
});

describe('the foot of a hedge — #4642', () => {
  /** The cards standing along a hedge's foot: against its face, and turned along it. */
  const along = (pieces: readonly CoverPiece[], face: number): CoverPiece[] =>
    pieces.filter(
      (each) =>
        each.family === 'grass' &&
        Math.abs(Math.abs(each.x) - face) <= COVER_BOUNDARY_FOOT_METRES[1] &&
        Math.abs(Math.sin(each.yaw)) > 0.95,
    );

  it.each([
    { land: 'open country', mask: NO_LAND_CLASS },
    { land: 'a garden’s lawn', mask: landOf('built-up') },
  ])('stands grass along the road’s side of it with no gap a rider sees, in $land', ({ mask }) => {
    const ground = groundOf(undefined, mask, undefined, { boundary: hedges });
    const pieces = Array.from(
      { length: 60 },
      (_, at) => coverChunk(ground, 100 + at).pieces,
    ).flat();
    const foot = along(pieces, HEDGE_X - HEDGE_HALF);
    expect(foot.length).toBeGreaterThan(150);
    // The far side of it is not seen, and has none of them.
    expect(along(pieces, HEDGE_X + HEDGE_HALF)).toEqual([]);
    for (const side of [-1, 1]) {
      // The cards of one side, by where along the road each begins and ends.
      const spans = foot
        .filter((each) => Math.sign(each.x) === side)
        .map((each) => [each.z - coverRadius(each), each.z + coverRadius(each)] as const)
        .sort((a, b) => a[0] - b[0]);
      let reached = (spans[0] as readonly [number, number])[1];
      let gaps = 0;
      for (const [from, to] of spans) {
        gaps += Math.max(0, from - reached);
        expect(from - reached).toBeLessThan(1);
        reached = Math.max(reached, to);
      }
      const length = reached - (spans[0] as readonly [number, number])[0];
      expect(length).toBeGreaterThan(220);
      expect(gaps / length).toBeLessThan(0.05);
    }
    // It leans out from the hedge, never into it.
    for (const each of foot) {
      const leans = -Math.sin(each.yaw) * each.lean;
      expect(leans * Math.sign(each.x)).toBeLessThanOrEqual(1e-9);
    }
  });

  it('stands it on the side the rider comes from where a hedge runs away from the road', () => {
    // A hedge across the verge every 40 m, from 6.5 m out: the road runs north, so its near side is the south.
    const rows: NonNullable<CoverGround['boundary']> = (x, z, reach) => {
      const at = Math.round(z / 40) * 40;
      return Math.abs(x) > 6.5 && Math.abs(z - at) - HEDGE_HALF < reach
        ? { x, z: at, acrossX: 0, acrossZ: 1, half: HEDGE_HALF }
        : undefined;
    };
    const ground = groundOf(undefined, undefined, undefined, { boundary: rows });
    const north =
      (drawnRoadFrame(ground.profile, ground.origin, 500)?.z ?? 0) >
      (drawnRoadFrame(ground.profile, ground.origin, 400)?.z ?? 0)
        ? 1
        : -1;
    const beside = candidates(ground, 100, 100).filter(
      (each) =>
        each.form === 'rough' &&
        each.width > SMALL_METRES &&
        Math.abs(Math.abs(each.z - Math.round(each.z / 40) * 40) - HEDGE_HALF) <=
          COVER_BOUNDARY_FOOT_METRES[1] / 2 + COVER_BOUNDARY_FOOT_METRES[0] &&
        Math.abs(each.x) > 6.5 &&
        Math.abs(Math.sin(each.yaw)) < 0.16,
    );
    const before = beside.filter((each) => (Math.round(each.z / 40) * 40 - each.z) * north > 0);
    expect(before.length).toBeGreaterThan(20);
    expect(before.length).toBeGreaterThan(beside.length * 0.8);
  });

  it('stands none along a fence, whose rails the sward runs through', () => {
    expect(COVER_FOOT_THICK_METRES).toBeGreaterThan(0.1);
    const fence: NonNullable<CoverGround['boundary']> = (x, z, reach) => {
      const found = hedges(x, z, reach + HEDGE_HALF);
      return found === undefined ? undefined : { ...found, half: 0.1 };
    };
    const pieces = candidates(groundOf(undefined, undefined, undefined, { boundary: fence }));
    expect(along(pieces, HEDGE_X - 0.1)).toEqual([]);
    expect(swards(pieces).length).toBe(swards(candidates(groundOf())).length);
  });
});

describe('the road’s edge, a path’s, and the foot of a fence — #4642', () => {
  /** The road runs north up x = 0: its right-hand edge is x = ROAD_EDGE. */
  const fringes = (ground: CoverGround): CoverPiece[] =>
    candidates(ground).filter((each) => each.family === 'fringe');

  it('stands a fringe of short grass along the road’s edge, leaning over it: its tips from short of the line to over it', () => {
    const ground = groundOf();
    const all = fringes(ground);
    // Eight draws a length, both sides together, three in four kept and fewer in a thin patch.
    expect(COVER_CHUNK_FRINGE).toBe(8);
    expect(all.length).toBeGreaterThan(40 * COVER_CHUNK_FRINGE * 0.3);
    expect(all.length).toBeLessThan(40 * COVER_CHUNK_FRINGE * 0.75);
    const overs: number[] = [];
    for (const each of all) {
      // It stands, and does not lie: a strip laid flat along the edge is a few
      // pixels of the ground's own colour from the rider's eye, drawn and not seen.
      expect(each.depth).toBe(0);
      expect(each.height).toBeGreaterThan(0.15);
      expect(each.height).toBeLessThan(0.21);
      // Its roots on the grass, the same few centimetres from the line every time.
      expect(Math.abs(each.x) - ROAD_EDGE).toBeCloseTo(COVER_FRINGE_ROOT_METRES, 9);
      expect(fringeReach(each)).toBeCloseTo(each.lean * each.height, 12);
      expect(each.width).toBeGreaterThan(0.76);
      expect(each.width).toBeLessThan(1.04);
      // Along the edge: its width runs with the road (north, so along z).
      expect(Math.abs(Math.sin(each.yaw))).toBeCloseTo(1, 9);
      // The way a card leans, `(-sin yaw, cos yaw)`, is the road's, and it leans that way.
      const side = Math.sign(each.x);
      expect(-Math.sin(each.yaw)).toBeCloseTo(-side, 9);
      expect(each.lean).toBeGreaterThan(0);
      expect(each.lean).toBeLessThan(1);
      overs.push(fringeReach(each) - (Math.abs(each.x) - ROAD_EDGE));
      expect(coverShown(each, SUMMER, 0)).toBe('fringe');
    }
    const [least, most] = COVER_FRINGE_OVERHANG_METRES;
    expect(least).toBeLessThan(0);
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(0.06);
    expect(Math.min(...overs)).toBeGreaterThanOrEqual(least - 1e-9);
    expect(Math.max(...overs)).toBeLessThanOrEqual(most + 1e-9);
    // "Leans over the line here and there": some over it, some short of it.
    expect(overs.filter((over) => over > 0.02).length).toBeGreaterThan(all.length * 0.2);
    expect(overs.filter((over) => over < 0).length).toBeGreaterThan(all.length * 0.2);
    // Every one is kept on a road with nothing beside it: its roots are on the grass.
    const kept = Array.from({ length: 40 }, (_, at) => coverChunk(ground, 100 + at).pieces)
      .flat()
      .filter((each) => each.family === 'fringe');
    expect(kept).toHaveLength(all.length);
  });

  it('lays no fringe at a road through bare ground or beside water, and fewer in a town', () => {
    expect(fringes(groundOf(undefined, landOf('bare', 'earth')))).toEqual([]);
    expect(fringes(groundOf(undefined, landOf('water')))).toEqual([]);
    const open = fringes(groundOf()).length;
    const town = fringes(groundOf(undefined, landOf('built-up'))).length;
    expect(town).toBeGreaterThan(0);
    expect(town).toBeLessThan(open * 0.7);
  });

  it('drops a fringe whose roots are on anything, and one whose tips a bend would put far over the line', () => {
    // The three points a fringe is asked about: its roots', at its middle and both ends.
    const one = fringes(groundOf())[0] as CoverPiece;
    const lines = fringeLines(one);
    expect(lines.map((point) => point.end)).toEqual([-1, 0, 1]);
    for (const point of lines) expect(point.x).toBeCloseTo(one.x, 9);
    expect(lines[1]!.z).toBeCloseTo(one.z, 9);
    expect(Math.abs((lines[2]!.z - lines[0]!.z) / one.width)).toBeCloseTo(1, 9);
    // A drive's mouth across the verge, 4 m of every 20: no fringe stands across one.
    const mouth = (z: number): boolean => ((z % 20) + 20) % 20 < 4;
    const ground = groundOf(undefined, undefined, (_x, z) => !mouth(z));
    const all = fringes(ground);
    const kept = Array.from({ length: 40 }, (_, at) => coverChunk(ground, 100 + at).pieces)
      .flat()
      .filter((each) => each.family === 'fringe');
    const over = all.filter(
      (each) => mouth(each.z - each.width / 2) || mouth(each.z) || mouth(each.z + each.width / 2),
    );
    // Non-vacuity: some whose MIDDLE is clear of the mouth and whose end is in it.
    expect(over.filter((each) => !mouth(each.z)).length).toBeGreaterThan(2);
    expect(kept).toHaveLength(all.length - over.length);
    for (const each of kept) {
      expect(mouth(each.z - each.width / 2) || mouth(each.z + each.width / 2)).toBe(false);
    }
    // Round a tight bend the line curves in under a straight card's ends.
    const bend = hairpinRoute(6);
    const round = groundOf(bend);
    let laid = 0;
    for (let index = 0; index < Number(bend.totalDistance) / COVER_CHUNK_METRES; index += 1) {
      for (const each of coverChunk(round, index).pieces) {
        if (each.family !== 'fringe') continue;
        laid += 1;
        for (const point of fringeLines(each)) {
          const edge = distanceToDrawnRoad(bend, round.origin, point.x, point.z, 30) - ROAD_EDGE;
          // Its roots never on the tarmac, its tips never far over the line.
          expect(edge).toBeGreaterThanOrEqual(-1e-9);
          expect(fringeReach(each) - edge).toBeLessThanOrEqual(
            COVER_FRINGE_OVERHANG_METRES[1] + COVER_FRINGE_BEND_METRES + 1e-9,
          );
        }
      }
    }
    expect(laid).toBeGreaterThan(20);
  });

  it('stands a fringe along a mapped path’s edge too, leaning towards the path', () => {
    // A path 1.6 m wide running beside the road, its middle at x = 6.
    const half = 0.8;
    const path: NonNullable<CoverGround['path']> = (x) => Math.abs(x - 6) - half;
    const ground = groundOf(undefined, undefined, (x, _z, radius) => path(x, 0, 1) >= radius, {
      path,
    });
    const beside = fringes(ground).filter((each) => Math.abs(each.x) > ROAD_EDGE + 1);
    expect(beside.length).toBeGreaterThan(15);
    const sides = new Set<number>();
    for (const each of beside) {
      const side = Math.sign(each.x - 6);
      sides.add(side);
      // Its roots on the grass beside the path's edge; it leans the path's way.
      const off = Math.abs(each.x - 6) - half;
      expect(off).toBeCloseTo(COVER_FRINGE_ROOT_METRES, 6);
      expect(-Math.sin(each.yaw)).toBeCloseTo(-side, 6);
      expect(each.lean).toBeGreaterThan(0);
      const over = fringeReach(each) - off;
      expect(over).toBeGreaterThanOrEqual(COVER_FRINGE_OVERHANG_METRES[0] - 1e-6);
      expect(over).toBeLessThanOrEqual(COVER_FRINGE_OVERHANG_METRES[1] + 1e-6);
    }
    // Both edges of the path.
    expect([...sides].sort()).toEqual([-1, 1]);
    // Nothing else is drawn within the pull of its edge: what was there became the fringe.
    // (A sward is not moved: `coverChunk` keeps it off the path, below.)
    const small = (each: CoverPiece): boolean =>
      !['fringe', 'grass', 'flower'].includes(each.family);
    const others = candidates(ground).filter(
      (each) =>
        small(each) &&
        Math.abs(each.x) > ROAD_EDGE + 1 &&
        Math.abs(Math.abs(each.x - 6) - half) < 0.2,
    );
    const without = candidates(groundOf()).filter(
      (each) => small(each) && Math.abs(Math.abs(each.x - 6) - half) < 0.2,
    );
    expect(without.length).toBeGreaterThan(8);
    expect(others.length).toBeLessThan(without.length * 0.3);
    expect(COVER_PATH_PULL_METRES).toBe(0.5);
    // And the kept ones pass the chunk's own rule: a path refuses a piece, not its fringe.
    const kept = Array.from({ length: 40 }, (_, at) => coverChunk(ground, 100 + at).pieces)
      .flat()
      .filter((each) => each.family === 'fringe' && Math.abs(each.x) > ROAD_EDGE + 1);
    expect(kept.length).toBeGreaterThan(beside.length * 0.9);
    const grass = Array.from({ length: 40 }, (_, at) => coverChunk(ground, 100 + at).pieces)
      .flat()
      .filter((each) => each.family === 'grass' && each.x > 0);
    expect(grass.length).toBeGreaterThan(100);
    for (const each of grass) expect(path(each.x, 0, 1)).toBeGreaterThanOrEqual(coverRadius(each));
  });

  it('drops a path’s fringe whose tips a bend of the path would put far over it', () => {
    // Round paths 1.6 m wide beside the road, one every 12 m: inside one, its
    // edge curves in under the ends of a straight card.
    const half = 0.8;
    const radius = 3.8;
    const centreX = ROAD_EDGE + 5;
    const path: NonNullable<CoverGround['path']> = (x, z) =>
      Math.abs(Math.hypot(x - centreX, z - Math.round(z / 12) * 12) - radius) - half;
    const ground = groundOf(undefined, undefined, (x, z, clear) => path(x, z, 1) >= clear, {
      path,
    });
    const beside = (each: CoverPiece): boolean =>
      each.family === 'fringe' && Math.abs(each.x) > ROAD_EDGE + 1;
    const all = candidates(ground).filter(beside);
    const kept = Array.from({ length: 40 }, (_, at) => coverChunk(ground, 100 + at).pieces)
      .flat()
      .filter(beside);
    /** The least clear ground between its roots and the path, at its middle and both ends. */
    const least = (each: CoverPiece): number =>
      Math.min(...fringeLines(each).map((point) => path(point.x, point.z, 1)));
    const limit = COVER_FRINGE_OVERHANG_METRES[1] + COVER_FRINGE_BEND_METRES;
    // Non-vacuity: some whose roots are clear of the path at every point, and
    // whose tips an end would still put further over it than a fringe leans.
    const far = all.filter(
      (each) =>
        least(each) >= COVER_FRINGE_CLEAR_METRES && fringeReach(each) - least(each) > limit + 1e-9,
    );
    expect(far.length).toBeGreaterThan(5);
    expect(kept.length).toBeGreaterThan(20);
    expect(kept.length).toBeLessThanOrEqual(all.length - far.length);
    for (const each of kept) {
      expect(fringeReach(each) - least(each)).toBeLessThanOrEqual(limit + 1e-9);
    }
  });

  it('gathers tufts and weeds at the foot of a fence or a post: on either side, never inside it', () => {
    // A fence along the road 4 m from its edge on the right, 5 cm thick.
    const fenceX = ROAD_EDGE + 4;
    const half = 0.05;
    const boundary: NonNullable<CoverGround['boundary']> = (
      x,
      z,
      reach,
    ): CoverBoundaryFoot | undefined =>
      Math.abs(x - fenceX) - half < reach
        ? { x: fenceX, z, acrossX: 1, acrossZ: 0, half }
        : undefined;
    const fenced = candidates(groundOf(undefined, undefined, undefined, { boundary }));
    const open = candidates(groundOf());
    const [least, most] = COVER_BOUNDARY_FOOT_METRES;
    // The sward runs through under a fence's rails, and is what it was without one.
    const smallOf = (pieces: readonly CoverPiece[]): CoverPiece[] => {
      const grass = new Set(swards(pieces));
      return pieces.filter((each) => !grass.has(each) && each.family !== 'flower');
    };
    expect(swards(fenced)).toEqual(swards(open));
    const atFoot = (pieces: readonly CoverPiece[]): CoverPiece[] =>
      smallOf(pieces).filter((each) => Math.abs(each.x - fenceX) <= half + most + 1e-9);
    // "Thickest at the foot": several times what an open verge has in the same strip.
    expect(atFoot(fenced).length).toBeGreaterThan(atFoot(open).length * 4);
    expect(atFoot(fenced).length).toBeGreaterThan(50);
    const sides = new Set<number>();
    for (const each of atFoot(fenced)) {
      const off = Math.abs(each.x - fenceX);
      // From its face, never inside it.
      expect(off).toBeGreaterThanOrEqual(half + least - 1e-9);
      sides.add(Math.sign(each.x - fenceX));
    }
    // Nobody mows there: tufts of rough grass and weeds, but for the few
    // leaves and stones that were drawn there anyway and left where they were.
    const count = (family: CoverPiece['family']): number =>
      atFoot(fenced).filter((each) => each.family === family).length;
    const grown = count('grass') + count('weed');
    expect(grown).toBeGreaterThan(atFoot(fenced).length * 0.9);
    expect(count('grass')).toBeGreaterThan(grown * 0.6);
    expect(count('weed')).toBeGreaterThan(0);
    expect([...sides].sort()).toEqual([-1, 1]);
    // It does not sweep the verge bare: of the pieces within the pull, some stay where they were drawn.
    const within = (pieces: readonly CoverPiece[]): number =>
      smallOf(pieces).filter((each) => {
        const off = Math.abs(each.x - fenceX);
        return off > half + most + 0.05 && off < COVER_BOUNDARY_PULL_METRES;
      }).length;
    expect(within(fenced)).toBeGreaterThan(within(open) * 0.15);
    expect(within(fenced)).toBeLessThan(within(open) * 0.5);
    expect(COVER_BOUNDARY_PULL_SHARE).toBe(0.5);
    // A piece moved to a foot keeps the road's own frame: its place is still
    // an offset from the road, which is what keeps it off the carriageway.
    const { profile, origin } = groundOf();
    for (const each of atFoot(fenced)) {
      expect(distanceToDrawnRoad(profile, origin, each.x, each.z, 30)).toBeCloseTo(
        Math.abs(each.lateral),
        6,
      );
    }
    // The left side of the road has no fence, and is as it was.
    const left = (pieces: readonly CoverPiece[]): CoverPiece[] =>
      pieces.filter((each) => each.x < 0);
    expect(left(fenced)).toEqual(left(open));
  });

  it('files every piece under the length it stands in, with a fence or a path across the end of each, so none pops', () => {
    const plain = groundOf();
    const { profile, origin } = plain;
    /** The z of the road, which runs north, at the end of each length. */
    const ends = Array.from(
      { length: 80 },
      (_, at) => drawnRoadFrame(profile, origin, (80 + at) * COVER_CHUNK_METRES)?.z ?? Number.NaN,
    );
    const endNear = (z: number): number =>
      ends.reduce((near, end) => (Math.abs(end - z) < Math.abs(near - z) ? end : near));
    const half = 0.05;
    const fences: CoverGround['boundary'] = (x, z, reach) =>
      Math.abs(z - endNear(z)) - half < reach
        ? { x, z: endNear(z), acrossX: 0, acrossZ: 1, half }
        : undefined;
    // Just past the end, so what is pulled to its near edge is pulled over the end.
    const paths: CoverGround['path'] = (_x, z) => Math.abs(z - endNear(z - 0.3) - 0.3) - 0.2;
    const [, most] = COVER_BOUNDARY_FOOT_METRES;
    const atEnd = (pieces: readonly CoverPiece[], within: number): number =>
      pieces.filter((each) => Math.abs(each.z - endNear(each.z)) <= within).length;
    for (const [name, more] of [
      ['fence', { boundary: fences }],
      ['path', { path: paths }],
    ] as const) {
      const ground = groundOf(profile, undefined, undefined, more);
      const lengths = new Map<number, CoverChunk>();
      for (let index = 90; index < 150; index += 1) {
        const pieces = coverCandidates(ground, index);
        for (const each of pieces) expect(coverChunkAt(profile, each.along), name).toBe(index);
        lengths.set(index, { index, pieces });
      }
      // Non-vacuity: pieces are still moved to what stands across the end.
      const all = [...lengths.values()].flatMap((chunk) => chunk.pieces);
      if (name === 'fence') {
        const open = candidates(plain, 90, 60);
        const small = (pieces: readonly CoverPiece[]): CoverPiece[] =>
          pieces.filter((each) => each.width < SMALL_METRES && each.family !== 'flower');
        expect(atEnd(small(all), half + most)).toBeGreaterThan(
          atEnd(small(open), half + most) * 1.5,
        );
      } else {
        const beside = all.filter(
          (each) => each.family === 'fringe' && Math.abs(each.lateral) > ROAD_EDGE + 1,
        );
        expect(beside.length).toBeGreaterThan(20);
      }
      // What a rider sees as they cross from one length to the next: whatever
      // joins the list or leaves it is drawn as nothing there.
      let changed = 0;
      for (let rider = 105; rider < 135; rider += 1) {
        const chunkOf = (index: number): CoverChunk => lengths.get(index) as CoverChunk;
        const before = new Set(coverList(rider, chunkOf).pieces);
        const after = new Set(coverList(rider + 1, chunkOf).pieces);
        const crossing = (rider + 1) * COVER_CHUNK_METRES;
        for (const each of new Set([...before, ...after])) {
          if (before.has(each) && after.has(each)) continue;
          changed += 1;
          expect(coverShare(each.along - crossing, each.reach), name).toBeLessThan(1e-9);
        }
      }
      expect(changed).toBeGreaterThan(100);
    }
  });
});

describe('what a candidate is dropped for — #4642', () => {
  it('keeps a piece its own width and a margin off the carriageway, on a straight and round a bend', () => {
    for (const profile of [
      northRoute(2_000, () => 40),
      circuitRoute(60),
      hairpinRoute(15),
      hairpinRoute(6),
    ]) {
      const ground = groundOf(profile);
      let kept = 0;
      for (let index = 10; index < 90; index += 1) {
        for (const each of coverChunk(ground, index).pieces) {
          if (each.family === 'fringe') continue;
          kept += 1;
          const edge = distanceToDrawnRoad(profile, ground.origin, each.x, each.z, 30) - ROAD_EDGE;
          expect(edge).toBeGreaterThanOrEqual(coverRadius(each) + COVER_CLEAR_METRES - 1e-9);
        }
      }
      expect(kept).toBeGreaterThan(1_000);
    }
  });

  it('drops a piece that stands nearer another stretch of the road than its own', () => {
    // A hairpin's legs 12 m apart: inside the turn, and between the legs, a
    // candidate of one stretch is beside another. None is kept there.
    const profile = hairpinRoute(6);
    const ground = groundOf(profile);
    let dropped = 0;
    for (let index = 0; index < Number(profile.totalDistance) / COVER_CHUNK_METRES; index += 1) {
      const all = coverCandidates(ground, index);
      const kept = new Set(
        coverChunk(ground, index).pieces.map((each) => `${String(each.x)},${String(each.z)}`),
      );
      for (const each of all) {
        const nearer =
          distanceToDrawnRoad(profile, ground.origin, each.x, each.z, 30) <
          Math.abs(each.lateral) - 0.31;
        if (nearer) {
          dropped += 1;
          expect(kept.has(`${String(each.x)},${String(each.z)}`)).toBe(false);
        }
      }
    }
    // Non-vacuity: the fixture has such candidates.
    expect(dropped).toBeGreaterThan(10);
  });

  it('asks about a loop’s ground by the distance round its lap, on any lap', () => {
    // The water beside a road is held by its distance round one lap.
    const profile = circuitRoute(120);
    const lap = Number(profile.totalDistance);
    const asked: number[] = [];
    const ground = groundOf(profile, undefined, (_x, _z, _radius, along) => {
      asked.push(along);
      return true;
    });
    const pieces = coverChunk(ground, Math.floor((lap * 2.5) / COVER_CHUNK_METRES)).pieces;
    expect(pieces.length).toBeGreaterThan(20);
    // A piece is asked about once, and a fringe at each of its roots' three points.
    let at = 0;
    for (const each of pieces) {
      const times = each.family === 'fringe' ? 3 : 1;
      for (let time = 0; time < times; time += 1) {
        const along = asked[at + time] as number;
        expect(along).toBeGreaterThanOrEqual(0);
        expect(along).toBeLessThan(lap);
        expect(Math.abs(along - (each.along - 2 * lap))).toBeLessThanOrEqual(each.width / 2 + 1e-6);
      }
      at += times;
    }
    expect(asked).toHaveLength(at);
  });

  it('asks the ground of every piece, with the piece’s own reach over it, and drops what it refuses', () => {
    const asked: number[] = [];
    const refuseRight: CoverGround['clear'] = (x, _z, radius) => {
      asked.push(radius);
      return x < 0;
    };
    const ground = groundOf(undefined, undefined, refuseRight);
    const all = [150, 151, 152, 153].flatMap((index) => coverCandidates(ground, index));
    const kept = [150, 151, 152, 153].flatMap((index) => coverChunk(ground, index).pieces);
    expect(kept.length).toBeGreaterThan(10);
    expect(kept.length).toBeLessThan(all.length);
    for (const each of kept) expect(each.x).toBeLessThan(0);
    const others = all.filter((each) => each.family !== 'fringe');
    const widths = asked.filter((radius) => radius > COVER_CLEAR_METRES);
    expect(widths).toHaveLength(others.length);
    // A wide card is asked about more ground than a narrow one.
    expect(Math.min(...widths)).toBeCloseTo(
      Math.min(...others.map((each) => coverRadius(each))) + COVER_CLEAR_METRES,
      9,
    );
    expect(Math.max(...widths)).toBeCloseTo(
      Math.max(...others.map((each) => coverRadius(each))) + COVER_CLEAR_METRES,
      9,
    );
    // And a fringe, a strip, about a centimetre round each point of it.
    expect(asked.some((radius) => radius === 0.01)).toBe(true);
  });
});

describe('what the season shows — #4642', () => {
  const rolls = Array.from({ length: 400 }, (_, at) => (at + 0.5) / 400);
  const shown = (family: CoverPiece['family'], nature: Nature, snow: number): string[] =>
    rolls.flatMap((roll) => coverShown({ family, form: 'meadow', roll }, nature, snow) ?? []);

  it('flowers in spring and summer, and not once they are over or under snow', () => {
    const over = (flowersOver: number): Nature => ({ autumn: 0, winter: 0, flowersOver });
    expect(flowerShare(SUMMER, 0)).toBe(1);
    expect(flowerShare(over(1), 0)).toBe(0);
    expect(flowerShare(SUMMER, 1)).toBe(0);
    expect(shown('flower', SUMMER, 0)).toHaveLength(rolls.length);
    expect(new Set(shown('flower', SUMMER, 0))).toEqual(
      new Set(['flowers-white', 'flowers-yellow', 'flowers-violet']),
    );
    expect(shown('flower', over(1), 0)).toEqual([]);
    const fading = shown('flower', over(0.5), 0).length / rolls.length;
    expect(fading).toBeGreaterThan(0.4);
    expect(fading).toBeLessThan(0.6);
  });

  describe('the wild flowers, every day of the year — #4965', () => {
    /** `count` days, from the first of `month`. */
    const daysFrom = (month: number, count: number): CalendarDay[] =>
      Array.from({ length: count }, (_, at) => {
        const date = new Date(Date.UTC(2026, month - 1, 1 + at));
        return {
          year: date.getUTCFullYear(),
          month: date.getUTCMonth() + 1,
          day: date.getUTCDate(),
        };
      });
    // Named by where they are and never by the number (ADR 0004 D).
    const places = [
      ['where the seasons are weak', 30],
      ['where they are first at their full', 40],
      ['in the issue’s own place', 51.5],
      ['far from the equator', 61],
    ] as const;
    const halves = [
      ['north', 7, [3]],
      ['south', 1, [9]],
    ] as const;

    for (const [where, latitude] of places) {
      for (const [half, midsummer, spring] of halves) {
        it(`${where}, ${half}: go once in autumn, stay gone until spring, and come and go gradually`, () => {
          const days = daysFrom(midsummer, 365);
          const shares = days.map((day) => flowerShare(natureOn(day, half, latitude), 0));
          const gone = shares.indexOf(0);
          const back = shares.findIndex((share, at) => at > gone && share > 0);
          expect(shares[0]).toBe(1);
          expect(shares.at(-1)).toBe(1);
          expect(gone).toBeGreaterThan(0);
          expect(back).toBeGreaterThan(gone);
          // Down to nought, nought, and up again: never up in autumn or down in spring.
          for (let at = 1; at < shares.length; at += 1) {
            const step = (shares[at] as number) - (shares[at - 1] as number);
            if (at <= gone) expect(step).toBeLessThanOrEqual(0);
            else if (at < back) expect(shares[at]).toBe(0);
            else expect(step).toBeGreaterThanOrEqual(0);
            expect(Math.abs(step)).toBeLessThan(0.05);
          }
          // The first of them is a spring's, by the calendar.
          expect(spring).toContain(days[back]?.month);
          // And what is drawn is that: not one card between the two days.
          const drawn = days.map((day) => shown('flower', natureOn(day, half, latitude), 0).length);
          expect(drawn[0]).toBe(rolls.length);
          expect(drawn.slice(gone, back).every((count) => count === 0)).toBe(true);
        });
      }

      it(`${where}: the south’s year is the north’s, half a year on`, () => {
        const share = (day: CalendarDay, half: 'north' | 'south'): number =>
          flowerShare(natureOn(day, half, latitude), 0);
        const north = daysFrom(1, 365);
        // 182 days on and 183: half a year of 365 days is between the two.
        for (const [at, day] of north.entries()) {
          const [before, after] = [182, 183].map((on) =>
            share(north[(at + on) % 365] as CalendarDay, 'south'),
          ) as [number, number];
          expect(Math.abs((before + after) / 2 - share(day, 'north'))).toBeLessThan(0.03);
        }
      });
    }

    it('are over while the leaves are still turning, before their height (#4865)', () => {
      const early = natureOn({ year: 2026, month: 10, day: 4 }, 'north', 51.5);
      expect(early.autumn).toBeLessThan(0.65);
      expect(flowerShare(early, 0)).toBe(0);
    });

    it('are out all year where there are no seasons', () => {
      for (const day of daysFrom(1, 365)) {
        expect(flowerShare(natureOn(day, 'north', 10), 0)).toBe(1);
        expect(flowerShare(natureOn(day, 'unknown', 50), 0)).toBe(1);
      }
    });
  });

  it('lays the fallen leaves in autumn, a few through winter, and none in summer or under snow', () => {
    expect(leafShare(AUTUMN, 0)).toBe(1);
    expect(shown('leaf', AUTUMN, 0)).toHaveLength(rolls.length);
    // Leaves just turned do not lie on July's grass.
    expect(shown('leaf', SUMMER, 0)).toEqual([]);
    expect(shown('leaf', WINTER, 0).length / rolls.length).toBeLessThan(0.1);
    expect(shown('leaf', WINTER, 0).length).toBeGreaterThan(0);
    expect(shown('leaf', AUTUMN, 1)).toEqual([]);
    expect(new Set(shown('leaf', AUTUMN, 0))).toEqual(new Set(['leaves']));
  });

  it('keeps the low weeds and clover until winter, and a few through it', () => {
    expect(weedShare(SUMMER, 0)).toBe(1);
    expect(weedShare(AUTUMN, 0)).toBe(1);
    expect(weedShare(WINTER, 0)).toBeCloseTo(0.3, 12);
    expect(new Set(shown('weed', SUMMER, 0))).toEqual(new Set(['weeds', 'clover']));
    expect(shown('weed', SUMMER, 0)).toHaveLength(rolls.length);
    expect(shown('weed', WINTER, 0).length / rolls.length).toBeCloseTo(0.3, 1);
    expect(shown('weed', SUMMER, 1)).toEqual([]);
  });

  it('dries the grass as the year goes on, and seeds the rough grass', () => {
    const tiles = (form: CoverPiece['form'], nature: Nature, snow = 0): string[] =>
      rolls.flatMap((roll) => coverShown({ family: 'grass', form, roll }, nature, snow) ?? []);
    const dry = (nature: Nature, snow = 0): number =>
      tiles('meadow', nature, snow).filter((tile) => tile === 'sward-dry').length /
      Math.max(1, tiles('meadow', nature, snow).length);
    expect(dryShare(SUMMER, 0)).toBe(0.06);
    expect(dry(SUMMER)).toBeGreaterThan(0.03);
    expect(dry(SUMMER)).toBeLessThan(0.1);
    expect(dry(AUTUMN)).toBeGreaterThan(0.6);
    expect(dry(WINTER)).toBeGreaterThan(dry(AUTUMN));
    // Meadow grass fresh or dry, and rough grass gone to seed or dry.
    expect(new Set(tiles('meadow', SUMMER))).toEqual(new Set(['sward', 'sward-dry']));
    expect(new Set(tiles('rough', SUMMER))).toEqual(new Set(['sward-seeding', 'sward-dry']));
    // Mown grass is the ground's own photograph: no card.
    expect(tiles('mown', SUMMER)).toEqual([]);
    // What stands out of the snow is stalks, of either form.
    expect(new Set(tiles('meadow', WINTER, 1))).toEqual(new Set(['stalks']));
    expect(new Set(tiles('rough', WINTER, 1))).toEqual(new Set(['stalks']));
  });

  it('leaves only what stands through snow: dry stalks, for 15 % of the grass, and nothing that is low or lies', () => {
    expect(snowShare(0)).toBe(1);
    expect(snowShare(1)).toBeCloseTo(0.15, 12);
    expect(shown('grass', WINTER, 0)).toHaveLength(rolls.length);
    expect(shown('grass', WINTER, 1).length / rolls.length).toBeCloseTo(0.15, 1);
    const half = shown('grass', WINTER, 0.5).length / rolls.length;
    expect(half).toBeGreaterThan(0.5);
    expect(half).toBeLessThan(0.65);
    // The owner's tablet, 2026-12-24: "summer flowers stand in the snow". A
    // route's snow is its height's as well as its winter's, so there is snow
    // in a summer; by a quarter of the full cover everything low is under it.
    expect(COVER_SNOW_BURIES).toBe(0.25);
    expect(snowBuried(0)).toBe(0);
    expect(snowBuried(0.125)).toBeCloseTo(0.5, 12);
    expect(snowBuried(0.25)).toBe(1);
    expect(snowBuried(1)).toBe(1);
    for (const snow of [0.25, 0.5, 1]) {
      for (const nature of [SUMMER, AUTUMN, WINTER]) {
        for (const family of ['flower', 'weed', 'leaf', 'stone', 'fringe'] as const) {
          expect(shown(family, nature, snow), `${family} at ${String(snow)}`).toEqual([]);
        }
        // And no sward stands on snow, three metres of straw on white: a few stalks do.
        expect(new Set(shown('grass', nature, snow))).toEqual(new Set(['stalks']));
      }
    }
    // With no snow, the stones and the fringe are all there in any season.
    expect(shown('stone', WINTER, 0)).toHaveLength(rolls.length);
    expect(shown('fringe', WINTER, 0)).toHaveLength(rolls.length);
    // A dusting takes half of the summer's flowers, not none of them and not all.
    const dusted = shown('flower', SUMMER, 0.125).length / rolls.length;
    expect(dusted).toBeGreaterThan(0.4);
    expect(dusted).toBeLessThan(0.6);
  });

  it('puts no flower in a bare patch: the season is the route’s, not the patch’s — #4759', () => {
    const flower = { family: 'flower', form: 'meadow', roll: 0.1 } as const;
    expect(coverShown(flower, SUMMER, 0)).toBe('flowers-white');
    expect(coverShown(flower, SUMMER, 0, 0.5)).toBeUndefined();
    expect(coverShown(flower, SUMMER, 1, 0)).toBeUndefined();
  });

  it('shows a piece the same way on every frame, and always in a tile of its own family and form', () => {
    for (const roll of [0.03, 0.4, 0.77]) {
      for (const family of COVER_FAMILIES) {
        for (const form of COVER_FORMS) {
          for (const nature of [SUMMER, AUTUMN, WINTER]) {
            const tile = coverShown({ family, form, roll }, nature, 0.1);
            expect(coverShown({ family, form, roll }, nature, 0.1)).toBe(tile);
            // The ground a piece was cleared for is its tiles' own size.
            if (tile !== undefined) expect(coverTilesOf(family, form)).toContain(tile);
          }
        }
      }
    }
    // On the verge and the mown strip the stones are the road's grit.
    expect(
      new Set(rolls.map((roll) => coverShown({ family: 'stone', form: 'mown', roll }, SUMMER, 0))),
    ).toEqual(new Set(['grit']));
    expect(new Set(shown('stone', SUMMER, 0))).toEqual(new Set(['grit', 'stones']));
  });

  it('tints the grass to the route’s own ground, a dry tuft to straw, and lifts the rest in their own colours', () => {
    const ground = [0.1, 0.2, 0.05] as const;
    const other = [0.2, 0.15, 0.1] as const;
    for (const tile of ['sward', 'sward-seeding', 'fringe'] as const) {
      const tint = coverTint(tile, 0.5, ground);
      // The ground's hue: the same share of each channel.
      expect(tint[0] / tint[1]).toBeCloseTo(ground[0] / ground[1], 9);
      expect(tint[2] / tint[1]).toBeCloseTo(ground[2] / ground[1], 9);
      expect(coverTint(tile, 0.5, other)).not.toEqual(tint);
    }
    // A grass tile is grey about COVER_GRASS_MEAN, so the tint is the
    // ground's colour over that mean, lifted: the card is as light as the
    // ground photograph beside it, and not darker (a card is in its own shade).
    const roll = 0.5;
    const vary = 0.85 + 0.3 * ((roll * 3.17) % 1);
    expect(coverTint('sward', roll, ground)[1]).toBeCloseTo(
      (ground[1] * COVER_GRASS_LIFT * vary) / COVER_GRASS_MEAN,
      12,
    );
    // The fringe is thin and against bare soil, so it is lifted further.
    expect(coverTint('fringe', roll, ground)[1] / coverTint('sward', roll, ground)[1]).toBeCloseTo(
      COVER_FRINGE_LIFT / COVER_GRASS_LIFT,
      9,
    );
    expect(COVER_FRINGE_LIFT).toBeGreaterThan(COVER_GRASS_LIFT * 1.2);
    expect(COVER_GRASS_LIFT).toBeGreaterThan(1);
    /** How far from the ground's colour to straw's a tint is, by its red over its green. */
    const straw = (tile: CoverTile, dry: number, at = 0.5): number => {
      const tint = coverTint(tile, at, ground, dry);
      const [from, to] = [ground[0] / ground[1], DRY_GRASS[0] / DRY_GRASS[1]];
      return (tint[0] / tint[1] - from) / (to - from);
    };
    // "A field turns as one": a dry tuft in a green July is part of the way
    // to straw, not a straw slab on green, and further when all is dry.
    expect(straw('sward-dry', 0.06)).toBeGreaterThan(0.2);
    expect(straw('sward-dry', 0.06)).toBeLessThan(0.75);
    expect(straw('sward-dry', 1)).toBeGreaterThan(straw('sward-dry', 0.06) + 0.2);
    // #4865: at autumn's height a dry tuft and the green one beside it are
    // near one colour, neither of them a clump on the other.
    const apart = (dry: number): number =>
      Math.max(
        ...([0, 1, 2] as const).map((at) => {
          const [straws, greens] = [
            coverTint('sward-dry', roll, ground, dry)[at],
            coverTint('sward', roll, ground, dry)[at],
          ];
          return Math.max(straws, greens) / Math.min(straws, greens) - 1;
        }),
      );
    expect(apart(dryShare(AUTUMN, 0))).toBeGreaterThan(0.02);
    expect(apart(dryShare(AUTUMN, 0))).toBeLessThan(0.12);
    // And the green about it turns with it, never as far.
    expect(straw('sward', 0)).toBeCloseTo(0, 9);
    for (const dry of [0.06, 0.65, 1]) {
      expect(straw('sward', dry)).toBeGreaterThan(0);
      expect(straw('sward', dry)).toBeLessThan(straw('sward-dry', dry));
      const mixed = COVER_STRAW[1] * dry;
      expect(coverTint('sward', roll, ground, dry)[1]).toBeCloseTo(
        ((ground[1] + (DRY_GRASS[1] - ground[1]) * mixed) * COVER_GRASS_LIFT * vary) /
          COVER_GRASS_MEAN,
        12,
      );
    }
    // The fringe has no dry tile of its own: the season's share of it is tinted as one.
    expect(straw('fringe', 0.5, 0.2)).toBeCloseTo(straw('sward-dry', 0.5, 0.2), 9);
    expect(straw('fringe', 0.5, 0.7)).toBeCloseTo(straw('sward', 0.5, 0.7), 9);
    for (const tile of COVER_TILES.filter((each) => !GRASS_TILES.has(each))) {
      const tint = coverTint(tile, 0.5, ground);
      expect(tint[0]).toBe(tint[1]);
      expect(tint[1]).toBe(tint[2]);
      expect(coverTint(tile, 0.5, other)).toEqual(tint);
    }
    // Varied a piece at a time, by 15 % either way at the most.
    const varied = rolls.map((each) => coverTint('leaves', each, ground)[0]);
    expect(Math.min(...varied)).toBeGreaterThanOrEqual(0.85);
    expect(Math.max(...varied)).toBeLessThanOrEqual(1.15);
    expect(Math.max(...varied) - Math.min(...varied)).toBeGreaterThan(0.25);
    // The scans of shaded plants and wet rock are lifted to the ground's own
    // light; the leaves are as light as it already.
    for (const tile of COVER_TILES.filter((each) => !GRASS_TILES.has(each))) {
      const lift = coverTint(tile, 0.5, ground)[0] / coverTint('leaves', 0.5, ground)[0];
      expect(lift, tile).toBeCloseTo(COVER_PHOTO_LIFT[tile] ?? 1, 9);
      // The flowers' own colours are the atlas's, given each tile as it is made.
      if (tile === 'leaves' || tile.startsWith('flowers')) expect(lift, tile).toBe(1);
      else expect(lift, tile).toBeGreaterThan(1.3);
    }
  });
});

describe('a frame’s cards — #4642', () => {
  const list = (pieces: readonly CoverPiece[], riderChunk = 0) => ({ riderChunk, pieces });

  it('writes a card for each piece the season shows, in order, and none for one it hides', () => {
    const pieces = [
      piece({
        family: 'grass',
        form: 'meadow',
        roll: 0.3,
        x: 1,
        z: 2,
        along: 403,
        reach: 12,
        width: 0.7,
        height: 0.26,
        yaw: 0.3,
        lean: 0.2,
      }),
      piece({ family: 'flower', roll: 0.2, x: 3, z: 4, lean: -0.3 }),
      piece({
        family: 'leaf',
        roll: 0.9,
        x: 5,
        z: 6,
        along: 408,
        width: 0.7,
        height: 0,
        depth: 0.7,
      }),
      piece({ family: 'stone', roll: 0.5, x: 7, z: 8, width: 0.5, height: 0, depth: 0.5 }),
      piece({
        family: 'fringe',
        form: 'mown',
        roll: 0.6,
        x: 9,
        width: 0.9,
        height: 0.18,
        lean: 0.6,
      }),
      // Mown grass is the ground's own photograph.
      piece({ family: 'grass', form: 'mown', roll: 0.6, x: 11 }),
    ];
    const cards = coverCards();
    // Autumn: the flower is over, the leaf is down.
    writeCover(list(pieces, 100), AUTUMN, 0, [0.1, 0.2, 0.05], cards);
    expect(cards.pieces).toEqual([pieces[0], pieces[2], pieces[3], pieces[4]]);
    // Distances are measured from the first piece's own.
    expect(cards.base).toBe(403);
    expect([...cards.place.subarray(0, 4)]).toEqual([1, 2, 0, 12]);
    expect(cards.place[4 + 2]).toBe(5);
    expect(cards.shape[0]).toBeCloseTo(0.7, 6);
    expect(cards.shape[1]).toBeCloseTo(0.26, 6);
    expect(cards.shape[2]).toBeCloseTo(0.3, 6);
    // Its tile and its lean in one float.
    const first = coverTileAndLeanOf(cards.shape[3] as number);
    expect(COVER_TILES[first.tile]).toBe('sward-dry');
    expect(first.lean).toBeCloseTo(0.2, 6);
    // A lying card's second number is its other side, negated: how the shader knows it lies.
    const tileAt = (card: number): string | undefined =>
      COVER_TILES[coverTileAndLeanOf(cards.shape[card * 4 + 3] as number).tile];
    expect(tileAt(1)).toBe('leaves');
    expect(cards.shape[4 + 1]).toBeCloseTo(-0.7, 6);
    expect(tileAt(2)).toBe('stones');
    expect(cards.shape[8 + 1]).toBeCloseTo(-0.5, 6);
    expect(tileAt(3)).toBe('fringe');
    expect(cards.shape[12]).toBeCloseTo(0.9, 6);
    // The fringe stands: its height, and the lean that puts its tips over the line.
    expect(cards.shape[12 + 1]).toBeCloseTo(0.18, 6);
    expect(coverTileAndLeanOf(cards.shape[12 + 3] as number).lean).toBeCloseTo(0.6, 5);
    // #4876: a path's fringe is the same card, its width negated; the road's own is not.
    const path = coverCards();
    writeCover(
      list([{ ...(pieces[4] as CoverPiece), path: true }, pieces[4] as CoverPiece], 100),
      AUTUMN,
      0,
      [0.1, 0.2, 0.05],
      path,
    );
    expect(path.shape[0]).toBeCloseTo(-0.9, 6);
    expect([...path.shape.subarray(1, 4)]).toEqual([...path.shape.subarray(5, 8)]);
    expect(path.shape[4]).toBeCloseTo(0.9, 6);
    const tint = coverTint('sward-dry', 0.3, [0.1, 0.2, 0.05], dryShare(AUTUMN, 0));
    expect(cards.tint[0]).toBeCloseTo(tint[0], 6);
    expect(cards.tint[1]).toBeCloseTo(tint[1], 6);
    expect(cards.tint[2]).toBeCloseTo(tint[2], 6);
    // The fringe's tint carries the season's dry share: autumn's 0.65 is over its roll of 0.6.
    const straw = coverTint('fringe', 0.6, [0.1, 0.2, 0.05], dryShare(AUTUMN, 0));
    expect(straw).not.toEqual(coverTint('fringe', 0.6, [0.1, 0.2, 0.05], 0.5));
    expect(cards.tint[9]).toBeCloseTo(straw[0], 6);
    expect(cards.tint[10]).toBeCloseTo(straw[1], 6);
    // Summer: the flower is out, leaning the way it was given, and the leaf is not.
    writeCover(list(pieces, 100), SUMMER, 0, [0.1, 0.2, 0.05], cards);
    expect(cards.pieces).toEqual([pieces[0], pieces[1], pieces[3], pieces[4]]);
    expect(coverTileAndLeanOf(cards.shape[4 + 3] as number).lean).toBeCloseTo(-0.3, 5);
  });

  it('stands in the bare places and is buried in the white ones, where the snow lies in patches — #4759', () => {
    // Stones and tufts on a square 200 m across, at half cover.
    const cover = 0.5;
    const pieces: CoverPiece[] = [];
    for (let x = -100; x < 100; x += 5) {
      for (let z = 300; z < 500; z += 5) {
        const family = (x + z) % 2 === 0 ? 'stone' : ('grass' as const);
        pieces.push(piece({ family, form: 'meadow', roll: (pieces.length * 0.381) % 1, x, z }));
      }
    }
    pieces.push(piece({ family: 'flower', form: 'meadow', roll: 0.1, x: 0, z: 0 }));
    const placed = pieces.slice(0, GROUND_COVER_MAX);
    const cards = coverCards();
    writeCover(list(placed, 100), SUMMER, cover, [0.1, 0.2, 0.05], cards, true);
    const drawn = new Set(cards.pieces);
    const bare = placed.filter((each) => snowLyingAt(each.x, each.z, cover) === 0);
    const white = placed.filter((each) => snowLyingAt(each.x, each.z, cover) === 1);
    const stones = (of: readonly CoverPiece[]) => of.filter((each) => each.family === 'stone');
    const tufts = (of: readonly CoverPiece[]) => of.filter((each) => each.family === 'grass');
    expect(Math.min(stones(bare).length, stones(white).length)).toBeGreaterThan(50);
    expect(stones(bare).every((each) => drawn.has(each))).toBe(true);
    expect(tufts(bare).every((each) => drawn.has(each))).toBe(true);
    expect(stones(white).some((each) => drawn.has(each))).toBe(false);
    // A few stand through it, as under a whole cover.
    const through = tufts(white).filter((each) => drawn.has(each)).length / tufts(white).length;
    expect(through).toBeGreaterThan(0.05);
    expect(through).toBeLessThan(0.3);
    // Told it is even, every piece is under the same half of it: no stone anywhere.
    writeCover(list(placed, 100), SUMMER, cover, [0.1, 0.2, 0.05], cards);
    expect(cards.pieces.some((each) => each.family === 'stone')).toBe(false);
  });

  it('writes a sward under snow as a few stalks: narrow, bent further over, and no wider than it was', () => {
    // 15 % of the grass stands through a whole cover: rolls that do.
    const rolls = Array.from({ length: 200 }, (_, at) => (at + 0.5) / 200);
    const wide = rolls.map((roll) => piece({ roll, width: 3.1, height: 0.5, lean: 0.2 }));
    const cards = coverCards();
    writeCover(list(wide), WINTER, 1, [0.1, 0.2, 0.05], cards);
    expect(cards.pieces.length).toBeGreaterThan(20);
    expect(cards.pieces.length).toBeLessThan(45);
    cards.pieces.forEach((_, at) => {
      expect(cards.shape[at * 4]).toBeCloseTo(COVER_TILE_METRES.stalks[0], 6);
      const { tile, lean } = coverTileAndLeanOf(cards.shape[at * 4 + 3] as number);
      expect(COVER_TILES[tile]).toBe('stalks');
      expect(lean).toBeCloseTo(0.2 * COVER_SNOW_BENDS, 5);
    });
    expect(COVER_SNOW_BENDS).toBeGreaterThan(1);
    expect(COVER_LEAN * COVER_SNOW_BENDS).toBeLessThan(1);
    // A narrow one is not made wider than the ground it was cleared for.
    writeCover(
      list(rolls.map((roll) => piece({ roll, width: 0.5 }))),
      WINTER,
      1,
      [0.1, 0.2, 0.05],
      cards,
    );
    expect(cards.pieces.length).toBeGreaterThan(20);
    cards.pieces.forEach((_, at) => expect(cards.shape[at * 4]).toBeCloseTo(0.5, 6));
    // With no snow the sward is all of itself.
    writeCover(list(wide), WINTER, 0, [0.1, 0.2, 0.05], cards);
    expect(cards.pieces).toHaveLength(wide.length);
    expect(cards.shape[0]).toBeCloseTo(3.1, 6);
  });

  it('packs a tile and a lean into one float, and the shader takes them apart the same way', () => {
    const tileOf = glslFunction(COVER_LEAN_GLSL, 'oylCoverTile');
    const leanOf = glslFunction(COVER_LEAN_GLSL, 'oylCoverLean');
    for (let tile = 0; tile < COVER_TILES.length; tile += 1) {
      for (const lean of [-COVER_LEAN, -0.11, 0, 0.2, COVER_LEAN]) {
        // As the attribute holds it: a 32-bit float.
        const packed = Math.fround(coverTileAndLean(tile, lean));
        expect(coverTileAndLeanOf(packed).tile).toBe(tile);
        expect(coverTileAndLeanOf(packed).lean).toBeCloseTo(lean, 5);
        expect(tileOf(packed)).toBe(tile);
        expect(leanOf(packed) as number).toBeCloseTo(lean, 5);
      }
    }
    // The most a piece leans leaves the fraction well inside its tile's own unit.
    expect(coverTileAndLean(3, COVER_LEAN) - 3).toBeLessThan(0.6);
    expect(coverTileAndLean(3, -COVER_LEAN) - 3).toBeGreaterThan(0.4);
  });

  it('never writes more than GROUND_COVER_MAX, whatever it is handed', () => {
    const many = Array.from({ length: GROUND_COVER_MAX + 200 }, (_, at) =>
      piece({ family: 'stone', roll: (at % 97) / 97, x: at }),
    );
    const cards = coverCards();
    writeCover(list(many), SUMMER, 0, [0.1, 0.2, 0.05], cards);
    expect(cards.pieces).toHaveLength(GROUND_COVER_MAX);
    expect(cards.place).toHaveLength(GROUND_COVER_MAX * 4);
    expect(cards.pieces[GROUND_COVER_MAX - 1]).toBe(many[GROUND_COVER_MAX - 1]);
  });
});

describe('a card’s corners — #4642', () => {
  type Point = readonly [number, number, number];
  const CORNERS: readonly Point[] = [
    [-0.5, 0, 0],
    [0.5, 0, 0],
    [0.5, 1, 0],
    [-0.5, 1, 0],
  ];
  const foot: Point = [120, 31.5, -40];

  it('is the GLSL three is handed, standing and lying', () => {
    const standing = glslFunction(COVER_CARD_GLSL, 'oylCoverStanding');
    const lying = glslFunction(COVER_CARD_GLSL, 'oylCoverLying');
    for (const shape of [
      [0.7, 0.4, 0.3],
      [0.95, 0.54, 2.6],
      [1.3, 0.2, 5.1],
    ] as const) {
      for (const ground of [
        [0, 0, 1],
        [0.12, -0.2, 1],
        [0.3, 0.1, 0.45],
        [0.1, 0.1, 0],
      ] as const) {
        for (const top of [
          [0, 0, 0],
          [0.3, 0, -0.2],
        ] as const) {
          for (const corner of CORNERS) {
            // A lying card's second number is its other side, negated.
            const flat: Point = [shape[0], -shape[1], shape[2]];
            const drawnStanding = standing(corner, foot, shape, ground, top) as Point;
            const drawnLying = lying(corner, foot, flat, ground) as Point;
            const twinStanding = coverStandingCorner(corner, foot, shape, ground, top);
            const twinLying = coverLyingCorner(corner, foot, flat, ground);
            for (const axis of [0, 1, 2] as const) {
              expect(drawnStanding[axis]).toBeCloseTo(twinStanding[axis], 10);
              expect(drawnLying[axis]).toBeCloseTo(twinLying[axis], 10);
            }
          }
        }
      }
    }
  });

  it('leans a card’s top and tilts it back from the eye, its foot where it was', () => {
    const shape: Point = [0.8, 0.4, 0];
    const level: Point = [0, 0, 1];
    const upright = CORNERS.map((corner) => coverStandingCorner(corner, foot, shape, level));
    const leaning = CORNERS.map((corner) =>
      coverStandingCorner(corner, foot, shape, level, [0.25, 0, -0.5]),
    );
    // The foot's two corners do not move; the top's move by the offset for each metre of height.
    expect(leaning[0]).toEqual(upright[0]);
    expect(leaning[1]).toEqual(upright[1]);
    for (const top of [2, 3]) {
      expect(leaning[top]![0] - upright[top]![0]).toBeCloseTo(0.25 * 0.4, 12);
      expect(leaning[top]![1]).toBeCloseTo(upright[top]![1], 12);
      expect(leaning[top]![2] - upright[top]![2]).toBeCloseTo(-0.5 * 0.4, 12);
    }
    // The tilt from the eye: level with the foot there is none, and looking
    // straight down it is COVER_TILT of nothing (no way is "away").
    const tilt = glslFunction(COVER_CARD_GLSL, 'oylCoverTilt');
    expect(coverTilt([foot[0], foot[1], foot[2] - 10], foot)).toEqual([0, 0, 0]);
    expect(coverTilt([foot[0], foot[1] + 3, foot[2]], foot)).toEqual([0, 0, 0]);
    expect(coverTilt([foot[0], foot[1] - 2, foot[2] - 10], foot)).toEqual([0, 0, 0]);
    // From 1.5 m up and 2 m back along z: away from the eye (+z), by the sine of how steeply it looks down.
    const near = coverTilt([foot[0], foot[1] + 1.5, foot[2] - 2], foot);
    expect(near[0]).toBeCloseTo(0, 12);
    expect(near[1]).toBe(0);
    expect(near[2]).toBeCloseTo((COVER_TILT * 1.5) / 2.5, 12);
    // Far off the eye looks along the ground, and the card stands all but upright.
    const far = coverTilt([foot[0], foot[1] + 1.5, foot[2] - 30], foot);
    expect(far[2]).toBeLessThan(near[2] * 0.1);
    expect(COVER_TILT).toBeLessThan(1);
    for (const eye of [
      [foot[0] + 3, foot[1] + 1.5, foot[2] - 2],
      [foot[0] - 14, foot[1] + 0.4, foot[2] + 9],
      [foot[0], foot[1] + 3, foot[2]],
      [foot[0] + 1, foot[1] - 1, foot[2]],
    ] as const) {
      const drawn = tilt(eye, foot) as Point;
      const twin = coverTilt(eye, foot);
      for (const axis of [0, 1, 2] as const) expect(drawn[axis]).toBeCloseTo(twin[axis], 10);
    }
  });

  it('shades a card dark at its foot and thins the foot by the picture’s own light and dark', () => {
    const shade = glslFunction(COVER_SHADE_GLSL, 'oylCoverRootShade');
    const footAlpha = glslFunction(COVER_SHADE_GLSL, 'oylCoverFootAlpha');
    const farAlpha = glslFunction(COVER_SHADE_GLSL, 'oylCoverFarAlpha');
    for (const up of [0, 0.03, 0.2, 0.5, 0.7, 1]) {
      expect(shade(up) as number).toBeCloseTo(coverRootShade(up), 10);
      for (const light of [0, 0.05, 0.2, 0.34, 1]) {
        expect(footAlpha(up, light) as number).toBeCloseTo(coverFootAlpha(up, light), 10);
      }
    }
    // Dark where its blades meet the ground and shade one another, light at its tips.
    expect(coverRootShade(0)).toBe(COVER_ROOT_SHADE[0]);
    expect(coverRootShade(1)).toBe(COVER_ROOT_SHADE[1]);
    expect(COVER_ROOT_SHADE[0]).toBeLessThan(1);
    expect(COVER_ROOT_SHADE[1]).toBeGreaterThan(1);
    expect(coverRootShade(0.3)).toBeGreaterThan(coverRootShade(0.1));
    // The owner's tablet: "some tufts end in a hard straight line at the
    // ground". At the cut-out's threshold a light blade is there from the
    // card's foot, and the dark thatch between two blades only above it: the
    // line the ground cuts is as ragged as the blades.
    const cutAt = (light: number): number => {
      for (let up = 0; up <= 1; up += 0.001) if (coverFootAlpha(up, light) >= 0.25) return up;
      return 1;
    };
    expect(cutAt(1)).toBeLessThan(COVER_FOOT[0] + 0.005);
    expect(cutAt(0.34)).toBeLessThan(COVER_FOOT[0] + 0.005);
    expect(cutAt(0.2)).toBeGreaterThan(cutAt(0.34) + 0.015);
    expect(cutAt(0.05)).toBeGreaterThan(cutAt(0.2) + 0.015);
    expect(cutAt(0)).toBeCloseTo(COVER_FOOT[0] + 0.25 * COVER_FOOT[1], 2);
    // Above its foot a card is its picture, whatever the texel.
    expect(coverFootAlpha(COVER_FOOT[0] + COVER_FOOT[1], 0)).toBe(1);
    expect(coverFootAlpha(0, 1)).toBe(0);
    // A blade a texel wide is averaged away in the smaller mip levels: its alpha is raised by the level.
    for (const alpha of [0, 0.1, 0.3, 0.9]) {
      for (const level of [-2, 0, 0.5, 1, 3]) {
        expect(farAlpha(alpha, level) as number).toBeCloseTo(coverFarAlpha(alpha, level), 10);
      }
    }
    expect(coverFarAlpha(0.2, 0)).toBe(0.2);
    expect(coverFarAlpha(0.2, -3)).toBe(0.2);
    expect(coverFarAlpha(0.2, 2)).toBeCloseTo(0.2 * (1 + 2 * COVER_FAR_ALPHA), 12);
    expect(coverFarAlpha(0.9, 4)).toBe(1);
  });

  it('stands a patch’s sward lower where the patch is thin, so it comes down before it ends — #4876', () => {
    const ground = groundOf();
    const heights = { thin: [] as number[], thick: [] as number[] };
    // Whole cards, near the road: a narrow one and a far one are shorter for reasons of their own.
    const whole = swards(candidates(ground, 0, 480)).filter(
      ({ width, lateral }) =>
        width >= COVER_TILE_METRES.sward[0] && Math.abs(lateral) < COVER_SWARD_BAND_METRES[1] / 2,
    );
    for (const { along, lateral, height } of whole) {
      const patch = coverPatch(ground.seed, along, lateral);
      if (patch < COVER_PATCH_THIN[0]) heights.thin.push(height);
      if (patch > COVER_PATCH_THIN[1]) heights.thick.push(height);
    }
    expect(Math.min(heights.thin.length, heights.thick.length)).toBeGreaterThan(10);
    const mean = (of: readonly number[]): number =>
      of.reduce((sum, height) => sum + height, 0) / of.length;
    expect(mean(heights.thin)).toBeLessThan(mean(heights.thick) * 0.58);
    // Lower, and never gone: it is still grass with height beside mown grass.
    expect(Math.min(...heights.thin)).toBeGreaterThan(0.12);
  });

  it('thins a sward out at both its ends and leaves its middle its picture — #4876', () => {
    const drawn = glslFunction(COVER_SHADE_GLSL, 'oylCoverEndAlpha');
    for (const up of [0, 0.03, 0.2, 0.5, 0.8, 1]) {
      for (const across of [-1, -0.9, -0.6, -0.3, 0, 0.2, 0.7, 0.95, 1]) {
        for (const light of [0, 0.05, 0.2, 0.34, 0.6, 1]) {
          expect(drawn(up, across, light) as number).toBeCloseTo(
            coverEndAlpha(up, across, light),
            10,
          );
        }
      }
    }
    // The cut-out's own threshold.
    const kept = (up: number, across: number, light: number): boolean =>
      coverEndAlpha(up, across, light) >= 0.25;
    const lights = Array.from({ length: 21 }, (_, at) => 0.1 + at * 0.025);
    const ups = Array.from({ length: 21 }, (_, at) => at / 20);
    /** The share of a texel column's picture left, over the greens a sward is painted in. */
    const left = (across: number): number =>
      ups.flatMap((up) => lights.filter((light) => kept(up, across, light))).length /
      (ups.length * lights.length);
    // All of it over its middle, none at either end, and less and less between.
    for (const across of [0, 0.2, -0.29]) expect(left(across), String(across)).toBe(1);
    expect(left(1)).toBe(0);
    expect(left(-1)).toBe(0);
    const falling = [0.45, 0.6, 0.7, 0.8, 0.9].map(left);
    for (let at = 1; at < falling.length; at += 1) {
      expect(falling[at] as number).toBeLessThan(falling[at - 1] as number);
    }
    // No upright edge: no tenth of the half card loses more than a third of its picture.
    for (let across = 0; across < 1; across += 0.1) {
      expect(left(across) - left(across + 0.1)).toBeLessThan(1 / 3);
    }
    // And no clean slope: at one place the light blades stand higher than the dark.
    const top = (across: number, light: number): number =>
      Math.max(0, ...ups.filter((up) => kept(up, across, light)));
    expect(top(0.8, 0.6)).toBeGreaterThan(top(0.8, 0.3) + 0.2);
    expect(COVER_END[1]).toBeLessThan(0.5);
  });

  it('draws a path’s fringe as near the eye as the path is pulled, so its foot is not under it — #4876', () => {
    const drawn = glslFunction(COVER_PULL_GLSL, 'oylCoverPull');
    for (const high of [-1, 0.1, 0.5, 2.3, 9]) {
      for (const focal of [300, 700, 1_400]) {
        expect(drawn(high, focal) as number).toBeCloseTo(coverPull(high, focal), 12);
      }
    }
    // The depth buffer as three writes it, on a level path below the eye: a
    // depth is `far term / distance` nearer, linear down the picture, and
    // `polygonOffset` takes COVER_PATH_ROWS rows' change off it.
    const near = 0.1;
    for (const high of [1.4, 2.3, 4]) {
      for (const focal of [350, 800]) {
        for (const edge of [6, 15, 30]) {
          const depthAt = (away: number): number => 1 - near / away;
          const rowOf = (away: number): number => (high * focal) / away;
          const offset = COVER_PATH_ROWS * (near / (high * focal));
          // Three rows of the path, from its near edge up the picture, and the
          // tuft in front of each, rooted 5 cm short of the edge.
          let hidden = 0;
          for (const row of [0.5, 1.5, 2.5]) {
            const path = depthAt((high * focal) / (rowOf(edge) - row)) - offset;
            const tuft = depthAt(edge - 0.05);
            if (tuft > path) hidden += 1;
            expect(tuft - near * coverPull(high, focal)).toBeLessThan(path);
          }
          // Non-vacuity: as it was drawn, the path hid the tuft's foot.
          if (edge >= 15) expect(hidden).toBeGreaterThan(0);
        }
      }
    }
  });

  it('is nothing at size 0: every corner is the foot, so a faded card covers no pixel', () => {
    for (const corner of CORNERS) {
      expect(
        coverStandingCorner(corner, foot, [0.7, 0.4, 1.1], [0.2, -0.1, 0], [0.3, 0, 0.3]),
      ).toEqual(foot);
      expect(coverLyingCorner(corner, foot, [0.7, -0.7, 1.1], [0.2, -0.1, 0])).toEqual(foot);
    }
  });

  it('stands a card on a slope with its foot along the ground, sunk, and its top its height above', () => {
    // The ground rises 0.2 a metre along x; the card's width runs along x.
    const shape: Point = [0.8, 0.4, 0];
    const ground: Point = [0.2, 0, 1];
    const [left, right, topRight, topLeft] = CORNERS.map((corner) =>
      coverStandingCorner(corner, foot, shape, ground),
    ) as [Point, Point, Point, Point];
    expect(right[0] - left[0]).toBeCloseTo(0.8, 12);
    // Each foot corner is the ground under it, less the sink.
    expect(left[1]).toBeCloseTo(foot[1] - 0.4 * 0.2 - COVER_SINK_METRES, 12);
    expect(right[1]).toBeCloseTo(foot[1] + 0.4 * 0.2 - COVER_SINK_METRES, 12);
    expect(topLeft[1] - left[1]).toBeCloseTo(0.4, 12);
    expect(topRight[1] - right[1]).toBeCloseTo(0.4, 12);
    // Upright: a top corner is over its foot corner.
    expect(topLeft[0]).toBeCloseTo(left[0], 12);
    expect(topLeft[2]).toBeCloseTo(left[2], 12);
    // Turned a quarter, its width runs along z and the x slope tilts it no more.
    const turned = CORNERS.map((corner) =>
      coverStandingCorner(corner, foot, [0.8, 0.4, Math.PI / 2], ground),
    ) as [Point, Point, Point, Point];
    expect(turned[1][2] - turned[0][2]).toBeCloseTo(0.8, 12);
    expect(turned[1][1]).toBeCloseTo(turned[0][1], 12);
  });

  it('lays a card flat on the ground’s own slope about its middle, lifted clear of it', () => {
    const ground: Point = [0.2, -0.1, 1];
    const side = 0.7;
    const corners = CORNERS.map((corner) =>
      coverLyingCorner(corner, foot, [side, -side, 0.7], ground),
    );
    for (const corner of corners) {
      const groundThere =
        foot[1] + (corner[0] - foot[0]) * ground[0] + (corner[2] - foot[2]) * ground[1];
      expect(corner[1] - groundThere).toBeCloseTo(COVER_LIFT_METRES, 12);
      // A square of its side about the foot.
      expect(Math.hypot(corner[0] - foot[0], corner[2] - foot[2])).toBeCloseTo(
        side * Math.SQRT1_2,
        12,
      );
    }
    const mean = (axis: 0 | 2): number =>
      corners.reduce((sum, corner) => sum + corner[axis], 0) / corners.length;
    expect(mean(0)).toBeCloseTo(foot[0], 12);
    expect(mean(2)).toBeCloseTo(foot[2], 12);
    // A strip: its width along (cos yaw, sin yaw), and its top (its tips') along (-sin yaw, cos yaw).
    const yaw = Math.PI / 2;
    const [rootLeft, rootRight, tipRight, tipLeft] = CORNERS.map((corner) =>
      coverLyingCorner(corner, foot, [0.9, -0.18, yaw], [0, 0, 1]),
    ) as [Point, Point, Point, Point];
    expect(Math.hypot(rootRight[0] - rootLeft[0], rootRight[2] - rootLeft[2])).toBeCloseTo(0.9, 12);
    expect(rootRight[2] - rootLeft[2]).toBeCloseTo(0.9, 12);
    expect(tipLeft[0] - rootLeft[0]).toBeCloseTo(-0.18, 12);
    expect(tipRight[0] - rootRight[0]).toBeCloseTo(-0.18, 12);
  });

  it('reaches no further over the ground than the radius a piece is cleared by', () => {
    // What `coverChunk` keeps clear of a surface is `coverRadius`: half the
    // card's width. A standing card's foot reaches exactly that; a lying
    // card's corner reaches √2 of it, so its PAINT must stop short of the
    // corner — which the picture's test below holds (nothing painted outside
    // the tile's inscribed circle but the margin).
    const standing = piece({ width: 0.9, height: 0.5 });
    const corners = CORNERS.map((corner) =>
      coverStandingCorner(corner, foot, [standing.width, standing.height, 1.3], [0, 0, 1]),
    );
    for (const corner of corners) {
      expect(Math.hypot(corner[0] - foot[0], corner[2] - foot[2])).toBeLessThanOrEqual(
        coverRadius(standing) + 1e-12,
      );
    }
  });
});

describe('the atlas the cards wear — #4642', () => {
  it('is thirteen tiles in the sixteen cells of four rows of four, of 256 by 128 texels, inside its ceiling', () => {
    expect(COVER_TILES).toHaveLength(13);
    expect(new Set(COVER_TILES).size).toBe(COVER_TILES.length);
    expect(COVER_ATLAS_COLUMNS).toBe(4);
    expect(COVER_ATLAS_ROWS).toBe(4);
    expect(COVER_TILE_PIXELS).toEqual([256, 128]);
    // 1024 by 512 at a byte a texel, and a third more for the mip levels.
    expect(coverAtlasBytes()).toBe(Math.ceil((1024 * 512 * 4) / 3));
    expect(coverAtlasBytes()).toBeLessThanOrEqual(REALISTIC_GROUND_COVER_BYTES);
    // PR #4782's review: the tufts' tiles lie under the flowers' in the
    // atlas, and had no margin at their tops. Every tile now keeps one at
    // every edge, so two tiles' plants are twice this apart, across and up.
    expect(COVER_TILE_MARGIN_PIXELS).toBe(4);
    // And it is the script's own number, which is what clears them.
    const script = readFileSync(
      fileURLToPath(
        new URL('../../tools/realistic/blender/process_ground_cover.py', import.meta.url),
      ),
      'utf8',
    );
    expect(/^MARGIN = (\d+)$/m.exec(script)?.[1]).toBe(String(COVER_TILE_MARGIN_PIXELS));
  });

  it('gives the swards two cells each and every other tile one, no two of them the same, and the shader the same cells', () => {
    const cellOf = glslFunction(COVER_CELL_GLSL, 'oylCoverCell');
    const cellsOf = glslFunction(COVER_CELL_GLSL, 'oylCoverCells');
    const taken: number[] = [];
    COVER_TILES.forEach((tile, at) => {
      const cells = tile.startsWith('sward') ? 2 : 1;
      expect(at < COVER_WIDE_TILES, tile).toBe(cells === 2);
      expect(cellOf(at), tile).toBe(coverCellOf(at));
      expect(cellsOf(at), tile).toBe(cells);
      for (let cell = 0; cell < cells; cell += 1) taken.push(coverCellOf(at) + cell);
      // A tile two cells wide does not run over the end of its row.
      expect((coverCellOf(at) % COVER_ATLAS_COLUMNS) + cells).toBeLessThanOrEqual(
        COVER_ATLAS_COLUMNS,
      );
    });
    // Every cell of the atlas is some tile's, and no cell two tiles'.
    expect(taken).toEqual(
      Array.from({ length: COVER_ATLAS_COLUMNS * COVER_ATLAS_ROWS }, (_, at) => at),
    );
  });

  it('gives every tile to its family and form, and no piece a tile wider than the ground it was cleared for', () => {
    const given = new Map<CoverTile, number>();
    for (const family of COVER_FAMILIES) {
      const lists = new Set(COVER_FORMS.map((form) => coverTilesOf(family, form).join(' ')));
      for (const list of lists) {
        const tiles = list === '' ? [] : (list.split(' ') as CoverTile[]);
        for (const tile of tiles) given.set(tile, (given.get(tile) ?? 0) + 1);
        // The ground a piece is kept clear of is at least what its card
        // covers, whichever of its tiles the season gives it.
        const [first] = tiles;
        for (const tile of tiles) {
          expect(COVER_TILE_METRES[tile][0]).toBeLessThanOrEqual(
            COVER_TILE_METRES[first as CoverTile][0],
          );
        }
      }
    }
    expect([...given.keys()].sort()).toEqual([...COVER_TILES].sort());
    // Dry grass and the stalks in snow are both forms' of grass; every other tile one list's.
    for (const [tile, count] of given) {
      expect(count, tile).toBe(['sward-dry', 'stalks'].includes(tile) ? 2 : 1);
    }
    // Mown grass is the ground's own photograph: no tile.
    expect(coverTilesOf('grass', 'mown')).toEqual([]);
  });

  it('holds every tile near the size its plants are: a tile of flowers two metres of heads, and a sward three metres of grass', () => {
    COVER_TILES.forEach((tile, at) => {
      const [wide, tall] = COVER_TILE_METRES[tile];
      const cells = at < COVER_WIDE_TILES ? 2 : 1;
      const flowers = tile.startsWith('flowers');
      expect(wide, tile).toBeGreaterThanOrEqual(0.5);
      expect(wide, tile).toBeLessThanOrEqual(cells === 2 ? 3.2 : flowers ? 1.8 : 1.2);
      expect(tall, tile).toBeLessThanOrEqual(
        LYING_TILES.has(tile) ? wide : flowers ? COVER_BLOOM_HEIGHT_METRES : 0.4,
      );
      // Under 7 mm a texel, so a blade is one; and a 50 mm flower head, all
      // that a tile of flowers has in it, six of them.
      expect((wide / cells / COVER_TILE_PIXELS[0]) * 1000, tile).toBeLessThan(flowers ? 8.3 : 7);
    });
    // A lying tile is square on the ground; the fringe stands, shorter than any tuft.
    for (const tile of ['leaves', 'stones', 'grit'] as const) {
      expect(COVER_TILE_METRES[tile][0]).toBe(COVER_TILE_METRES[tile][1]);
    }
    expect(COVER_TILE_METRES.fringe[1]).toBeLessThan(COVER_TILE_METRES.sward[1]);
    expect([...LYING_TILES].sort()).toEqual(['grit', 'leaves', 'stones']);
    expect([...GRASS_TILES].sort()).toEqual(
      ['fringe', 'sward', 'sward-dry', 'sward-seeding'].sort(),
    );
  });
});
