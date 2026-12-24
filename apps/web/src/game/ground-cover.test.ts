// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ground cover's own arithmetic — #4642 (`ground-cover.ts`): where a
 * candidate stands, how it fades, what the season shows of it, where its card
 * is on the frame's ground, and the picture it wears.
 *
 * `ground-cover-scene.test.ts` holds what a FRAME carries, read back off
 * `sceneFrame`, and `ground-cover-belt.test.ts` what the renderer draws of it.
 */

import { describe, expect, it } from 'vitest';

import { glslFunction } from './glsl-testing';
import {
  BARE_WITHOUT_STONES,
  COVER_ATLAS_COLUMNS,
  COVER_ATLAS_ROWS,
  COVER_BAND_METRES,
  COVER_BEHIND_STRETCH,
  COVER_CARD_GLSL,
  COVER_CHUNK_CANDIDATES,
  COVER_CHUNK_METRES,
  COVER_CLEAR_METRES,
  COVER_EDGE_FIT_METRES,
  COVER_FACING_SPREAD,
  COVER_FADE_FROM,
  COVER_LIFT_METRES,
  COVER_REACH_METRES,
  COVER_SCALE_GLSL,
  COVER_SINK_METRES,
  COVER_TILES,
  COVER_TILE_PIXELS,
  COVER_VERGE_METRES,
  DRY_GRASS,
  GROUND_COVER_MAX,
  LYING_TILES,
  coverAtlas,
  coverAtlasBytes,
  coverCandidates,
  coverCards,
  coverChunk,
  coverChunksAbout,
  coverDistance,
  coverList,
  coverListed,
  coverLeast,
  coverLyingCorner,
  coverOffset,
  coverRadius,
  coverReach,
  coverScale,
  coverShown,
  coverStandingCorner,
  coverTint,
  dryShare,
  flowerShare,
  leafShare,
  snowShare,
  writeCover,
  type CoverChunk,
  type CoverGround,
  type CoverPiece,
} from './ground-cover';
import { NO_LAND_CLASS, type LandClass, type LandClassMask } from './land-class';
import { REALISTIC_GROUND_COVER_BYTES } from './realistic-budget';
import { distanceToDrawnRoad } from './road-grid';
import { circuitRoute, hairpinRoute, northRoute } from './route-fixtures-testing';
import type { Nature } from './season';
import { corridorOrigin, ROAD_WIDTH_METRES } from './terrain';

const SUMMER: Nature = { autumn: 0, winter: 0 };
const AUTUMN: Nature = { autumn: 1, winter: 0 };
const WINTER: Nature = { autumn: 0, winter: 1 };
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
): CoverGround {
  const origin = corridorOrigin(profile);
  return {
    profile,
    origin,
    seed: 7,
    land,
    road: (x, z, reach) => distanceToDrawnRoad(profile, origin, x, z, reach),
    clear,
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
  yaw: 0,
  width: 0.6,
  height: 0.3,
  reach: 20,
  roll: 0.5,
  ...over,
});

describe('how a piece fades — #4642', () => {
  it('is whole to a share of its reach, nothing at its reach, and smooth between', () => {
    expect(coverScale(0, 20)).toBe(1);
    expect(coverScale(20 * COVER_FADE_FROM, 20)).toBe(1);
    expect(coverScale(20, 20)).toBe(0);
    expect(coverScale(35, 20)).toBe(0);
    // Strictly smaller with every metre between the two, and never a step.
    let last = 1;
    for (let ahead = 20 * COVER_FADE_FROM + 0.25; ahead < 20; ahead += 0.25) {
      const scale = coverScale(ahead, 20);
      expect(scale).toBeLessThan(last);
      expect(last - scale).toBeLessThan(0.12);
      last = scale;
    }
  });

  it('counts a metre behind the rider as COVER_BEHIND_STRETCH ahead', () => {
    expect(coverDistance(3)).toBe(3);
    expect(coverDistance(-3)).toBe(3 * COVER_BEHIND_STRETCH);
    expect(coverScale(-4, 20)).toBe(coverScale(4 * COVER_BEHIND_STRETCH, 20));
    // So nothing is drawn further behind than the camera sees of it.
    expect(coverScale(-COVER_REACH_METRES[1] / COVER_BEHIND_STRETCH, COVER_REACH_METRES[1])).toBe(
      0,
    );
    expect(COVER_REACH_METRES[1] / COVER_BEHIND_STRETCH).toBeLessThanOrEqual(8);
  });

  it('is the GLSL three is handed', () => {
    const drawn = glslFunction(COVER_SCALE_GLSL, 'oylCoverScale');
    for (const reach of [COVER_REACH_METRES[0], 17.5, COVER_REACH_METRES[1]]) {
      for (const ahead of [-12, -5, -1.5, 0, 3, 7.9, 11, 16.4, 22, 29.9, 31]) {
        expect(drawn(ahead, reach)).toBeCloseTo(coverScale(ahead, reach), 12);
      }
    }
  });

  it('gives every piece a reach of its own between the two ends, most of them short', () => {
    expect(coverReach(0)).toBe(COVER_REACH_METRES[0]);
    expect(coverReach(1)).toBeCloseTo(COVER_REACH_METRES[1], 12);
    const reaches = candidates(groundOf()).map((each) => each.reach);
    const past = (metres: number): number =>
      reaches.filter((reach) => reach > metres).length / reaches.length;
    // No ring: the pieces still drawn thin out metre by metre to the far end.
    expect(past(8.5)).toBeGreaterThan(0.8);
    expect(past(15)).toBeGreaterThan(0.35);
    expect(past(15)).toBeLessThan(0.55);
    expect(past(25)).toBeGreaterThan(0.06);
    expect(past(25)).toBeLessThan(0.2);
    expect(new Set(reaches).size).toBeGreaterThan(reaches.length * 0.99);
  });
});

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
            expect(coverScale(ahead, reach)).toBe(0);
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

  it('keeps open country inside GROUND_COVER_MAX without leaving a piece out', () => {
    const ground = groundOf();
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
  });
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
      expect(pieces.length).toBeGreaterThan(COVER_CHUNK_CANDIDATES * 0.8);
      for (const each of pieces) {
        const edge = distanceToDrawnRoad(profile, ground.origin, each.x, each.z, 30) - ROAD_EDGE;
        expect(edge).toBeGreaterThanOrEqual(coverRadius(each) + COVER_CLEAR_METRES - 1e-9);
        expect(edge).toBeLessThanOrEqual(COVER_BAND_METRES[1] + 1e-6);
      }
    }
  });

  it('stands them in the band beside the road, both sides, most of them near its edge', () => {
    const all = candidates(groundOf());
    expect(all.length).toBeGreaterThan(40 * COVER_CHUNK_CANDIDATES * 0.95);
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
    expect(coverOffset(0)).toBe(COVER_BAND_METRES[0]);
    expect(coverOffset(1)).toBeCloseTo(COVER_BAND_METRES[1], 12);
    const share = (within: number): number =>
      fromEdge.filter((metres) => metres < within).length / fromEdge.length;
    // Strongest at the road: half of them inside the first 2.3 m of the band's 7.65.
    expect(share(2.3)).toBeGreaterThan(0.45);
    expect(share(2.3)).toBeLessThan(0.56);
    const right = all.filter((each) => each.lateral > 0).length / all.length;
    expect(right).toBeGreaterThan(0.45);
    expect(right).toBeLessThan(0.55);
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

  it('turns a standing card square to the road, give or take, and a lying one any way', () => {
    // The route runs north, so the road's normal is along x: a card square
    // to the road has its width along x, which is yaw 0 or π.
    const all = candidates(groundOf());
    const standing = all.filter((each) => each.height > 0);
    const lying = all.filter((each) => each.height === 0);
    expect(standing.length).toBeGreaterThan(500);
    expect(lying.length).toBeGreaterThan(200);
    for (const each of standing) {
      expect(Math.abs(Math.sin(each.yaw))).toBeLessThanOrEqual(
        Math.sin(COVER_FACING_SPREAD) + 1e-9,
      );
    }
    // Spread across the whole of it, not all one way.
    expect(standing.some((each) => Math.abs(Math.sin(each.yaw)) > 0.55)).toBe(true);
    expect(standing.some((each) => Math.abs(Math.sin(each.yaw)) < 0.05)).toBe(true);
    expect(lying.some((each) => Math.abs(Math.sin(each.yaw)) > 0.95)).toBe(true);
  });

  it('stands only grass on the verge, and shorter there than out in the grass', () => {
    const all = candidates(groundOf());
    const verge = all.filter((each) => Math.abs(each.lateral) - ROAD_EDGE < COVER_VERGE_METRES);
    expect(verge.length).toBeGreaterThan(100);
    expect(new Set(verge.map((each) => each.family))).toEqual(new Set(['grass']));
    const mean = (pieces: readonly CoverPiece[]): number =>
      pieces.reduce((sum, each) => sum + each.height, 0) / pieces.length;
    const out = all.filter(
      (each) => each.family === 'grass' && Math.abs(each.lateral) - ROAD_EDGE > 3,
    );
    expect(mean(verge)).toBeLessThan(mean(out) * 0.8);
  });

  it('chooses by the land: leaves in a wood, flowers in open country, fewer in a town, stones on bare ground, none in water', () => {
    const count = (land: LandClassMask): Record<string, number> => {
      const all = candidates(groundOf(undefined, land)).filter(
        (each) => Math.abs(each.lateral) - ROAD_EDGE >= COVER_VERGE_METRES,
      );
      const tally: Record<string, number> = {
        all: all.length,
        grass: 0,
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
    expect(open['flower']! / open['all']!).toBeGreaterThan(1.8 * (wood['flower']! / wood['all']!));
    // The maintainer's "fewer pieces in a street of houses than in open country".
    expect(town['all']!).toBeLessThan(open['all']! * 0.5);
    expect(town['all']!).toBeGreaterThan(open['all']! * 0.3);
    // A park's grass is mown.
    const tallest = (land: LandClassMask): number =>
      Math.max(...candidates(groundOf(undefined, land)).map((each) => each.height));
    expect(tallest(landOf('park'))).toBeLessThan(tallest(NO_LAND_CLASS) * 0.7);
    expect(park['all']!).toBeLessThan(open['all']!);
    // Bare ground: stones and nothing else, and none on ice, sand or paving.
    const bare = candidates(groundOf(undefined, landOf('bare', 'earth')));
    expect(bare.length).toBeGreaterThan(200);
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
    expect(about.length).toBeGreaterThan(COVER_CHUNK_CANDIDATES);
    for (const each of about) {
      expect(each.along).toBeGreaterThanOrEqual(0);
      expect(each.along).toBeLessThanOrEqual(total);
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
    expect(asked).toHaveLength(pieces.length);
    asked.forEach((along, at) => {
      expect(along).toBeCloseTo((pieces[at] as CoverPiece).along - 2 * lap, 6);
    });
  });

  it('asks the ground of every piece, with the piece’s own reach over it, and drops what it refuses', () => {
    const asked: number[] = [];
    const refuseRight: CoverGround['clear'] = (x, _z, radius) => {
      asked.push(radius);
      return x < 0;
    };
    const ground = groundOf(undefined, undefined, refuseRight);
    const all = coverCandidates(ground, 150);
    const kept = coverChunk(ground, 150).pieces;
    expect(kept.length).toBeGreaterThan(10);
    expect(kept.length).toBeLessThan(all.length);
    for (const each of kept) expect(each.x).toBeLessThan(0);
    expect(asked).toHaveLength(all.length);
    // A wide card is asked about more ground than a narrow one.
    expect(Math.min(...asked)).toBeCloseTo(
      Math.min(...all.map((each) => coverRadius(each))) + COVER_CLEAR_METRES,
      9,
    );
    expect(Math.max(...asked)).toBeCloseTo(
      Math.max(...all.map((each) => coverRadius(each))) + COVER_CLEAR_METRES,
      9,
    );
  });
});

describe('what the season shows — #4642', () => {
  const rolls = Array.from({ length: 400 }, (_, at) => (at + 0.5) / 400);
  const shown = (family: CoverPiece['family'], nature: Nature, snow: number): string[] =>
    rolls.flatMap((roll) => coverShown({ family, roll }, nature, snow) ?? []);

  it('flowers in spring and summer, and not in autumn, in winter or under snow', () => {
    expect(flowerShare(SUMMER, 0)).toBe(1);
    expect(flowerShare(AUTUMN, 0)).toBe(0);
    expect(flowerShare(WINTER, 0)).toBe(0);
    expect(flowerShare(SUMMER, 1)).toBe(0);
    expect(shown('flower', SUMMER, 0)).toHaveLength(rolls.length);
    expect(new Set(shown('flower', SUMMER, 0))).toEqual(
      new Set(['flowers-white', 'flowers-yellow', 'flowers-violet']),
    );
    expect(shown('flower', AUTUMN, 0)).toEqual([]);
    expect(shown('flower', WINTER, 0)).toEqual([]);
    const fading = shown('flower', { autumn: 0.5, winter: 0 }, 0).length / rolls.length;
    expect(fading).toBeGreaterThan(0.4);
    expect(fading).toBeLessThan(0.6);
  });

  it('lays the fallen leaves in autumn, a few the rest of the year, and none under snow', () => {
    expect(leafShare(AUTUMN, 0)).toBe(1);
    expect(shown('leaf', AUTUMN, 0)).toHaveLength(rolls.length);
    expect(shown('leaf', SUMMER, 0).length / rolls.length).toBeLessThan(0.1);
    expect(shown('leaf', SUMMER, 0).length).toBeGreaterThan(0);
    expect(shown('leaf', AUTUMN, 1)).toEqual([]);
    expect(new Set(shown('leaf', AUTUMN, 0))).toEqual(new Set(['leaves']));
  });

  it('dries the grass as the year goes on', () => {
    const dry = (nature: Nature, snow = 0): number =>
      shown('grass', nature, snow).filter((tile) => tile === 'tuft-dry').length /
      Math.max(1, shown('grass', nature, snow).length);
    expect(dryShare(SUMMER, 0)).toBe(0.15);
    expect(dry(SUMMER)).toBeCloseTo(0.15, 1);
    expect(dry(AUTUMN)).toBeGreaterThan(0.6);
    expect(dry(WINTER)).toBeGreaterThan(dry(AUTUMN));
    // Both green tufts in summer, about as many of each.
    const green = shown('grass', SUMMER, 0).filter((tile) => tile !== 'tuft-dry');
    const broad = green.filter((tile) => tile === 'tuft-broad').length / green.length;
    expect(broad).toBeGreaterThan(0.35);
    expect(broad).toBeLessThan(0.65);
    // What stands out of the snow is dry.
    expect(dry(WINTER, 1)).toBe(1);
  });

  it('leaves little under snow: no flower or leaf, and 15 % of the tufts and stones', () => {
    expect(snowShare(0)).toBe(1);
    expect(snowShare(1)).toBeCloseTo(0.15, 12);
    for (const family of ['grass', 'stone'] as const) {
      expect(shown(family, WINTER, 0)).toHaveLength(rolls.length);
      expect(shown(family, WINTER, 1).length / rolls.length).toBeCloseTo(0.15, 1);
      const half = shown(family, WINTER, 0.5).length / rolls.length;
      expect(half).toBeGreaterThan(0.5);
      expect(half).toBeLessThan(0.65);
    }
    expect(shown('flower', WINTER, 1)).toEqual([]);
    expect(shown('leaf', WINTER, 1)).toEqual([]);
  });

  it('shows a piece the same way on every frame: it is the piece’s own roll that decides', () => {
    for (const roll of [0.03, 0.4, 0.77]) {
      for (const family of ['grass', 'flower', 'leaf', 'stone'] as const) {
        expect(coverShown({ family, roll }, AUTUMN, 0.3)).toBe(
          coverShown({ family, roll }, AUTUMN, 0.3),
        );
      }
    }
  });

  it('tints a green tuft to the route’s own ground, a dry one to straw, and leaves the rest their own colours', () => {
    const ground = [0.1, 0.2, 0.05] as const;
    const other = [0.2, 0.15, 0.1] as const;
    for (const tile of ['tuft', 'tuft-broad'] as const) {
      const tint = coverTint(tile, 0.5, ground);
      // The ground's hue: the same share of each channel.
      expect(tint[0] / tint[1]).toBeCloseTo(ground[0] / ground[1], 9);
      expect(tint[2] / tint[1]).toBeCloseTo(ground[2] / ground[1], 9);
      expect(coverTint(tile, 0.5, other)).not.toEqual(tint);
    }
    const dry = coverTint('tuft-dry', 0.5, ground);
    expect(dry[0] / dry[1]).toBeCloseTo(DRY_GRASS[0] / DRY_GRASS[1], 9);
    expect(coverTint('tuft-dry', 0.5, other)).toEqual(dry);
    for (const tile of ['flowers-white', 'leaves', 'stones'] as const) {
      const tint = coverTint(tile, 0.5, ground);
      expect(tint[0]).toBe(tint[1]);
      expect(tint[1]).toBe(tint[2]);
      expect(coverTint(tile, 0.5, other)).toEqual(tint);
    }
    // Varied a piece at a time, by 15 % either way at the most.
    const varied = rolls.map((roll) => coverTint('stones', roll, ground)[0]);
    expect(Math.min(...varied)).toBeGreaterThanOrEqual(0.85);
    expect(Math.max(...varied)).toBeLessThanOrEqual(1.15);
    expect(Math.max(...varied) - Math.min(...varied)).toBeGreaterThan(0.25);
  });
});

describe('a frame’s cards — #4642', () => {
  const list = (pieces: readonly CoverPiece[], riderChunk = 0) => ({ riderChunk, pieces });

  it('writes a card for each piece the season shows, in order, and none for one it hides', () => {
    const pieces = [
      piece({
        family: 'grass',
        roll: 0.3,
        x: 1,
        z: 2,
        along: 403,
        reach: 12,
        width: 0.7,
        height: 0.4,
        yaw: 0.3,
      }),
      piece({ family: 'flower', roll: 0.2, x: 3, z: 4 }),
      piece({ family: 'leaf', roll: 0.9, x: 5, z: 6, along: 408, width: 1.1 }),
      piece({ family: 'stone', roll: 0.6, x: 7, z: 8, width: 0.9, height: 0 }),
    ];
    const cards = coverCards();
    // Autumn: the flower is over, the leaf is down.
    writeCover(list(pieces, 100), AUTUMN, 0, [0.1, 0.2, 0.05], cards);
    expect(cards.pieces).toEqual([pieces[0], pieces[2], pieces[3]]);
    // Distances are measured from the first piece's own.
    expect(cards.base).toBe(403);
    expect([...cards.place.subarray(0, 4)]).toEqual([1, 2, 0, 12]);
    expect(cards.place[4 + 2]).toBe(5);
    expect(cards.shape[0]).toBeCloseTo(0.7, 6);
    expect(cards.shape[1]).toBeCloseTo(0.4, 6);
    expect(cards.shape[2]).toBeCloseTo(0.3, 6);
    expect(COVER_TILES[cards.shape[3] as number]).toBe('tuft-dry');
    // A lying tile's card has no height, whatever the piece was given.
    expect(COVER_TILES[cards.shape[4 + 3] as number]).toBe('leaves');
    expect(cards.shape[4 + 1]).toBe(0);
    expect(COVER_TILES[cards.shape[8 + 3] as number]).toBe('stones');
    expect(cards.shape[8 + 1]).toBe(0);
    expect([...LYING_TILES]).toEqual(['leaves', 'stones']);
    const tint = coverTint('tuft-dry', 0.3, [0.1, 0.2, 0.05]);
    expect(cards.tint[0]).toBeCloseTo(tint[0], 6);
    expect(cards.tint[1]).toBeCloseTo(tint[1], 6);
    expect(cards.tint[2]).toBeCloseTo(tint[2], 6);
    // Summer: the flower is out and the leaf is not.
    writeCover(list(pieces, 100), SUMMER, 0, [0.1, 0.2, 0.05], cards);
    expect(cards.pieces).toEqual([pieces[0], pieces[1], pieces[3]]);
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
      [1.3, 0, 5.1],
    ] as const) {
      for (const ground of [
        [0, 0, 1],
        [0.12, -0.2, 1],
        [0.3, 0.1, 0.45],
        [0.1, 0.1, 0],
      ] as const) {
        for (const corner of CORNERS) {
          const drawnStanding = standing(corner, foot, shape, ground) as Point;
          const drawnLying = lying(corner, foot, shape, ground) as Point;
          const twinStanding = coverStandingCorner(corner, foot, shape, ground);
          const twinLying = coverLyingCorner(corner, foot, shape, ground);
          for (const axis of [0, 1, 2] as const) {
            expect(drawnStanding[axis]).toBeCloseTo(twinStanding[axis], 10);
            expect(drawnLying[axis]).toBeCloseTo(twinLying[axis], 10);
          }
        }
      }
    }
  });

  it('is nothing at size 0: every corner is the foot, so a faded card covers no pixel', () => {
    for (const corner of CORNERS) {
      expect(coverStandingCorner(corner, foot, [0.7, 0.4, 1.1], [0.2, -0.1, 0])).toEqual(foot);
      expect(coverLyingCorner(corner, foot, [0.7, 0, 1.1], [0.2, -0.1, 0])).toEqual(foot);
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
    const side = 1.2;
    const corners = CORNERS.map((corner) => coverLyingCorner(corner, foot, [side, 0, 0.7], ground));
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

describe('the picture the cards wear — #4642', () => {
  const picture = coverAtlas();
  const alpha = (tile: number, px: number, py: number): number => {
    const left = (tile % COVER_ATLAS_COLUMNS) * COVER_TILE_PIXELS;
    const bottom = Math.floor(tile / COVER_ATLAS_COLUMNS) * COVER_TILE_PIXELS;
    return picture.data[((bottom + py) * picture.width + left + px) * 4 + 3] as number;
  };

  it('is eight tiles in two rows, the same bytes every time, inside its ceiling', () => {
    expect(COVER_TILES).toHaveLength(COVER_ATLAS_COLUMNS * COVER_ATLAS_ROWS);
    expect(picture.width).toBe(COVER_TILE_PIXELS * COVER_ATLAS_COLUMNS);
    expect(picture.height).toBe(COVER_TILE_PIXELS * COVER_ATLAS_ROWS);
    expect(picture.data).toHaveLength(picture.width * picture.height * 4);
    expect(coverAtlas().data).toEqual(picture.data);
    expect(coverAtlasBytes()).toBe(Math.ceil((picture.data.length * 4) / 3));
    expect(coverAtlasBytes()).toBeLessThanOrEqual(REALISTIC_GROUND_COVER_BYTES);
  });

  it('paints every tile, and leaves a clear margin round each so no tile bleeds into the next', () => {
    COVER_TILES.forEach((name, tile) => {
      let painted = 0;
      for (let py = 0; py < COVER_TILE_PIXELS; py += 1) {
        for (let px = 0; px < COVER_TILE_PIXELS; px += 1) {
          const edge = px < 4 || px >= COVER_TILE_PIXELS - 4 || py >= COVER_TILE_PIXELS - 4;
          // The bottom edge is where a tuft is rooted; a lying tile is clear there too.
          const foot = py < 4 && LYING_TILES.has(name);
          if (edge || foot) expect(alpha(tile, px, py)).toBe(0);
          if (alpha(tile, px, py) > 127) painted += 1;
        }
      }
      const share = painted / COVER_TILE_PIXELS ** 2;
      // Enough to see, and mostly cut away: a card is a tuft, not a board.
      expect(share).toBeGreaterThan(0.03);
      expect(share).toBeLessThan(0.45);
    });
  });

  it('roots a standing tile at its foot, where the card meets the ground', () => {
    COVER_TILES.forEach((name, tile) => {
      if (LYING_TILES.has(name)) return;
      let rooted = 0;
      for (let px = 0; px < COVER_TILE_PIXELS; px += 1) if (alpha(tile, px, 0) > 127) rooted += 1;
      expect(rooted).toBeGreaterThan(4);
    });
  });

  it('paints a lying tile inside the circle a piece is cleared by', () => {
    // A lying card is a square; what is cleared of a surface is the circle
    // inside it (`coverRadius`). Nothing is painted in the corners outside.
    COVER_TILES.forEach((name, tile) => {
      if (!LYING_TILES.has(name)) return;
      const middle = (COVER_TILE_PIXELS - 1) / 2;
      for (let py = 0; py < COVER_TILE_PIXELS; py += 1) {
        for (let px = 0; px < COVER_TILE_PIXELS; px += 1) {
          if (Math.hypot(px - middle, py - middle) > COVER_TILE_PIXELS / 2) {
            expect(alpha(tile, px, py)).toBe(0);
          }
        }
      }
    });
  });

  it('gives the clear pixels the tile’s own colour, so a smaller mip draws no dark rim', () => {
    COVER_TILES.forEach((_, tile) => {
      const left = (tile % COVER_ATLAS_COLUMNS) * COVER_TILE_PIXELS;
      const bottom = Math.floor(tile / COVER_ATLAS_COLUMNS) * COVER_TILE_PIXELS;
      const at = ((bottom + COVER_TILE_PIXELS - 1) * picture.width + left) * 4;
      expect(picture.data[at + 3]).toBe(0);
      expect(
        (picture.data[at] as number) +
          (picture.data[at + 1] as number) +
          (picture.data[at + 2] as number),
      ).toBeGreaterThan(120);
    });
  });
});
