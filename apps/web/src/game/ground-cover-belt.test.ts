// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ground cover's belt — #4642 (`three-renderer.ts` §`GroundCoverBelt`),
 * read back off the one instanced mesh it fills: what the GPU is handed for a
 * real frame's cover, and where that puts each card on the frame's ground.
 *
 * No test here draws a pixel: `browser/realistic.browser.spec.ts` holds the
 * drawn frame's calls and triangles, and the program linking on a real GPU.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  COVER_ATLAS_COLUMNS,
  COVER_ATLAS_ROWS,
  COVER_CARD_GLSL,
  COVER_CELL_GLSL,
  COVER_LEAN_GLSL,
  COVER_SHARE_GLSL,
  COVER_PULL_GLSL,
  COVER_SHADE_GLSL,
  COVER_WIDE_TILES,
  COVER_TILES,
  COVER_TILE_PIXELS,
  GROUND_COVER_CARD_TRIANGLES,
  GROUND_COVER_MAX,
  LYING_TILES,
  coverLyingCorner,
  coverShare,
  coverShown,
  coverStandingCorner,
  coverTileAndLeanOf,
  coverTint,
  dryShare,
  type CoverPiece,
  type GroundCoverInView,
} from './ground-cover';
import { groundHeightReader } from './landform';
import {
  REALISTIC_GROUND_COVER_DRAW_CALLS,
  REALISTIC_GROUND_COVER_TRIANGLES,
} from './realistic-budget';
import { rollingRoute } from './route-fixtures-testing';
import { natureOn, NO_SEASON, seasonOn, type Season } from './season';
import { corridorOrigin } from './terrain';
import {
  GROUND_COVER_RENDER_ORDER,
  GroundCoverBelt,
  groundCoverBeltFor,
  photographicGroundMaterial,
  isConstructedMaterial,
  receivesShade,
} from './three-renderer';
import { censusFrame } from './trees-on-surfaces-testing';

const AUTUMN: Season = { holiday: undefined, nature: { autumn: 1, winter: 0, flowersOver: 1 } };
const WINTER: Season = { holiday: undefined, nature: { autumn: 0, winter: 1, flowersOver: 1 } };
/** A ground colour, packed sRGB as `world.ts` hands it. */
const GROUND = 0x5c7a3a;

const profile = rollingRoute();
const input = { profile, origin: corridorOrigin(profile), groundCover: true };
/** The frame at `distance` metres, and its cover. */
function frameAt(distance: number) {
  const frame = censusFrame(input, distance);
  const cover = frame.groundCover;
  if (cover === undefined || cover.list.pieces.length < 300) {
    throw new Error('the fixture frame carries too little cover to hold anything by');
  }
  return { frame, cover };
}

/**
 * The cover's atlas as three would have loaded it: the fields a material and
 * a release read, and a count of the times it is disposed of. The belt reads
 * the loaded world's and never releases it.
 */
function anAtlas(): { readonly texture: never; readonly disposed: () => number } {
  let disposed = 0;
  const texture = {
    image: {
      width: COVER_TILE_PIXELS[0] * COVER_ATLAS_COLUMNS,
      height: COVER_TILE_PIXELS[1] * COVER_ATLAS_ROWS,
    },
    dispose: () => {
      disposed += 1;
    },
  };
  return { texture: texture as never, disposed: () => disposed };
}

const aBelt = (): GroundCoverBelt => new GroundCoverBelt(anAtlas().texture);

/** An attribute, as much of it as is read here: the seam admits one importer of three. */
type Floats = NonNullable<GroundCoverBelt['mesh']['instanceColor']>;

const attribute = (belt: GroundCoverBelt, name: string): Floats =>
  belt.mesh.geometry.getAttribute(name) as Floats;

/** three's `DoubleSide`. */
const DOUBLE_SIDE = 2;

/** A packed sRGB colour in linear light, as three decodes it. */
const linear = (packed: number): readonly [number, number, number] => {
  const decode = (channel: number): number => {
    const c = channel / 255;
    return c < 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return [decode((packed >> 16) & 255), decode((packed >> 8) & 255), decode(packed & 255)];
};

/** The card of instance `at`, as the shader is handed it. */
function cardOf(belt: GroundCoverBelt, at: number) {
  const place = attribute(belt, 'oylCoverPlace');
  const shape = attribute(belt, 'oylCoverShape');
  const stand = attribute(belt, 'oylCoverStand');
  return {
    x: place.getX(at),
    z: place.getY(at),
    along: place.getZ(at),
    reach: place.getW(at),
    width: shape.getX(at),
    // A standing card's height; a lying one's other side, negated.
    height: shape.getY(at),
    yaw: shape.getZ(at),
    tile: COVER_TILES[coverTileAndLeanOf(shape.getW(at)).tile],
    lean: coverTileAndLeanOf(shape.getW(at)).lean,
    y: stand.getX(at),
    slopeX: stand.getY(at),
    slopeZ: stand.getZ(at),
    show: stand.getW(at),
  };
}

/** A stage of three's own standard program, as its source has it. */
function stage(which: 'vertex' | 'fragment'): string {
  {
    const source = readFileSync(
      fileURLToPath(
        new URL(
          '../../node_modules/three/src/renderers/shaders/ShaderLib/meshphysical.glsl.js',
          import.meta.url,
        ),
      ),
      'utf8',
    );
    const found = new RegExp(`export const ${which} = /\\* glsl \\*/\`([\\s\\S]*?)\`;`).exec(
      source,
    );
    if (found?.[1] === undefined) throw new Error(`three's meshphysical has no ${which} stage`);
    return found[1];
  }
}

/** The uniforms and the program text the material hands three, over three's own program. */
function compiled(belt: GroundCoverBelt) {
  const shader = {
    uniforms: {} as Record<string, { value: unknown }>,
    vertexShader: stage('vertex'),
    fragmentShader: stage('fragment'),
  };
  (
    belt.mesh.material as unknown as { onBeforeCompile(shader: unknown, renderer: unknown): void }
  ).onBeforeCompile(shader, undefined);
  return shader;
}

/**
 * The ground's own uniform for the road's worn edge, as its program is handed
 * it: the one object every ground shares and the belt writes.
 */
function groundEdgeWear(): { value: unknown } {
  type GroundTexture = Parameters<typeof photographicGroundMaterial>[0];
  const blank = (): GroundTexture => ({}) as GroundTexture;
  const material = photographicGroundMaterial(
    blank(),
    blank(),
    { value: 90 },
    { value: 1 },
    {
      verge: { colour: blank(), normal: blank() },
      rock: { colour: blank(), normal: blank() },
      crag: { colour: blank(), normal: blank() },
      treeLine: { value: 123 },
    },
  );
  const shader = {
    // Three's own standard program: every chunk the ground's injections replace is in it.
    vertexShader: stage('vertex'),
    fragmentShader: stage('fragment'),
    uniforms: {} as Record<string, { value: unknown } | undefined>,
    defines: {},
  };
  (material.onBeforeCompile as unknown as (s: typeof shader) => void)(shader);
  material.dispose();
  const wear = shader.uniforms['oylEdgeWear'];
  if (wear === undefined) throw new Error("the ground's program has no oylEdgeWear");
  return wear;
}

describe('the ground cover’s belt — #4642', () => {
  it('is one instanced mesh of a two-triangle card, so one draw call and 920 triangles at the most', () => {
    const belt = aBelt();
    const added: unknown[] = [];
    belt.addTo({ add: (mesh: unknown) => added.push(mesh) } as never);
    expect(added).toStrictEqual([belt.mesh]);
    expect(added).toHaveLength(REALISTIC_GROUND_COVER_DRAW_CALLS);
    expect(belt.mesh.isInstancedMesh).toBe(true);
    expect(belt.mesh.geometry.getIndex()?.count).toBe(GROUND_COVER_CARD_TRIANGLES * 3);
    expect(belt.mesh.geometry.getAttribute('position').count).toBe(4);
    // Every per-card attribute has room for the most cards, and no more.
    for (const name of ['oylCoverPlace', 'oylCoverShape', 'oylCoverStand']) {
      expect(attribute(belt, name).count).toBe(GROUND_COVER_MAX);
      expect(attribute(belt, name).itemSize).toBe(4);
    }
    expect(belt.mesh.instanceColor?.count).toBe(GROUND_COVER_MAX);
    expect(belt.mesh.instanceMatrix.count * GROUND_COVER_CARD_TRIANGLES).toBe(
      REALISTIC_GROUND_COVER_TRIANGLES,
    );
    // Before the ground, whose program is the frame's dearest: the depth it
    // writes is what keeps the ground under it from being shaded at all.
    expect(belt.mesh.renderOrder).toBe(GROUND_COVER_RENDER_ORDER);
    expect(belt.mesh.renderOrder).toBeLessThan(0);
    // It is along the road about the rider: no sphere about it culls it.
    expect(belt.mesh.frustumCulled).toBe(false);
    belt.dispose();
  });

  it('is hidden and draws nothing until a frame hands it cover, and again when one hands it none', () => {
    const belt = aBelt();
    expect(belt.mesh.visible).toBe(false);
    expect(belt.mesh.count).toBe(0);
    expect(belt.stats).toEqual({ pieces: 0, triangles: 0 });
    // The road's worn edge goes with it: the GROUND's own uniform, read off
    // the ground's program as three is handed it.
    const worn = groundEdgeWear();
    expect(worn.value).toBe(0);
    const { frame, cover } = frameAt(800);
    belt.update(cover, frame.terrain.mesh, NO_SEASON, 0, GROUND);
    expect(worn.value).toBe(1);
    expect(belt.mesh.visible).toBe(true);
    expect(belt.mesh.count).toBeGreaterThan(250);
    expect(belt.mesh.count).toBeLessThanOrEqual(GROUND_COVER_MAX);
    expect(belt.stats).toEqual({
      pieces: belt.mesh.count,
      triangles: belt.mesh.count * GROUND_COVER_CARD_TRIANGLES,
    });
    expect(belt.stats.triangles).toBeLessThanOrEqual(REALISTIC_GROUND_COVER_TRIANGLES);
    // A rung that draws none, or the lever: the view hands it `undefined`,
    // and the ground is the ground without its worn edge.
    belt.update(undefined, frame.terrain.mesh, NO_SEASON, 0, GROUND);
    expect(worn.value).toBe(0);
    expect(belt.mesh.visible).toBe(false);
    expect(belt.mesh.count).toBe(0);
    expect(belt.stats).toEqual({ pieces: 0, triangles: 0 });
    // And a frame whose list is empty (a village's own ground).
    belt.update(cover, frame.terrain.mesh, NO_SEASON, 0, GROUND);
    expect(belt.mesh.visible).toBe(true);
    const none: GroundCoverInView = { list: { riderChunk: 200, pieces: [] }, riderAlong: 800 };
    belt.update(none, frame.terrain.mesh, NO_SEASON, 0, GROUND);
    expect(belt.mesh.visible).toBe(false);
    // The edge stays worn through it: the soil down the road does not go out at a village.
    expect(worn.value).toBe(1);
    belt.dispose();
    expect(worn.value).toBe(0);
  });

  it('hands the GPU each piece the season shows: where it is, its shape, its tile and its tint', () => {
    const belt = aBelt();
    const { frame, cover } = frameAt(1_700);
    belt.update(cover, frame.terrain.mesh, NO_SEASON, 0, GROUND);
    const shown = cover.list.pieces.filter(
      (piece) => coverShown(piece, NO_SEASON.nature, 0) !== undefined,
    );
    expect(belt.mesh.count).toBe(shown.length);
    // Summer hides most of the fallen leaves, so the list is longer than the cards.
    expect(shown.length).toBeLessThan(cover.list.pieces.length);
    const ground = linear(GROUND);
    const tints = belt.mesh.instanceColor as Floats;
    const tiles = new Set<string>();
    shown.forEach((piece, at) => {
      const card = cardOf(belt, at);
      const tile = coverShown(piece, NO_SEASON.nature, 0);
      expect(card.x).toBeCloseTo(piece.x, 3);
      expect(card.z).toBeCloseTo(piece.z, 3);
      expect(card.reach).toBeCloseTo(piece.reach, 4);
      expect(card.width).toBeCloseTo(piece.width, 5);
      expect(card.tile).toBe(tile);
      if (tile === undefined) throw new Error('a shown piece has a tile');
      tiles.add(tile);
      // A lying tile's card has its other side, negated, where a standing
      // one has its height: it is what tells the shader to lay it.
      expect(card.height > 0).toBe(!LYING_TILES.has(tile));
      if (LYING_TILES.has(tile)) expect(card.height).toBeCloseTo(-piece.depth, 5);
      else expect(card.height).toBeCloseTo(piece.height, 5);
      expect(card.lean).toBeCloseTo(piece.lean, 4);
      const tint = coverTint(tile, piece.roll, ground, dryShare(NO_SEASON.nature, 0));
      expect(tints.getX(at)).toBeCloseTo(tint[0], 5);
      expect(tints.getY(at)).toBeCloseTo(tint[1], 5);
      expect(tints.getZ(at)).toBeCloseTo(tint[2], 5);
    });
    // Every kind of thing, all in one call: grass fresh, seeding and dry,
    // the road's fringe, weeds and clover, flowers, leaves, stones and grit.
    for (const tile of [
      'sward',
      'sward-seeding',
      'sward-dry',
      'fringe',
      'weeds',
      'clover',
      'flowers-white',
      'flowers-yellow',
      'stones',
      'grit',
    ]) {
      expect(tiles.has(tile), tile).toBe(true);
    }
    belt.dispose();
  });

  it('stands every card it draws on the frame’s own ground, by what the shader is handed', () => {
    const belt = aBelt();
    const { frame, cover } = frameAt(800);
    belt.update(cover, frame.terrain.mesh, NO_SEASON, 0, GROUND);
    const ground = groundHeightReader(frame.terrain.mesh);
    const rider = compiled(belt).uniforms['oylCoverRider']?.value as number;
    let drawn = 0;
    let standing = 0;
    for (let at = 0; at < belt.mesh.count; at += 1) {
      const card = cardOf(belt, at);
      const size = coverShare(card.along - rider, card.reach) * card.show;
      if (!(size > 0)) continue;
      drawn += 1;
      const foot = [card.x, card.y, card.z] as const;
      const shape = [card.width, card.height, card.yaw] as const;
      const slope = [card.slopeX, card.slopeZ, size] as const;
      if (card.height > 0) {
        standing += 1;
        // The middle of its foot: sunk by its sink at this size, on the ground.
        const left = coverStandingCorner([-0.5, 0, 0], foot, shape, slope);
        const right = coverStandingCorner([0.5, 0, 0], foot, shape, slope);
        const middle = (left[1] + right[1]) / 2;
        // (One nearly faded is sunk by nearly nothing: half a centimetre at the most.)
        expect(middle).toBeLessThanOrEqual(ground(card.x, card.z) + (size > 0.5 ? 1e-3 : 5e-3));
        expect(middle).toBeGreaterThan(ground(card.x, card.z) - 0.04);
        // And its top is its height above that, at this size.
        const top = coverStandingCorner([0.5, 1, 0], foot, shape, slope);
        expect(top[1] - right[1]).toBeCloseTo(card.height * size, 5);
      } else {
        // The middle of a lying card is the mean of its corners: just over the ground.
        const corners = [
          [-0.5, 0, 0],
          [0.5, 0, 0],
          [0.5, 1, 0],
          [-0.5, 1, 0],
        ].map((corner) => coverLyingCorner(corner as never, foot, shape, slope));
        const middle = corners.reduce((sum, corner) => sum + corner[1], 0) / 4;
        expect(middle).toBeGreaterThan(ground(card.x, card.z));
        expect(middle).toBeLessThan(ground(card.x, card.z) + 0.03);
      }
    }
    expect(drawn).toBeGreaterThan(150);
    expect(standing).toBeGreaterThan(100);
    expect(drawn - standing).toBeGreaterThan(5);
    belt.dispose();
  });

  it('fades by the rider’s place alone: one uniform a frame, and the cards’ places untouched', () => {
    const belt = aBelt();
    const here = frameAt(800.5);
    belt.update(here.cover, here.frame.terrain.mesh, NO_SEASON, 0, GROUND);
    const uniforms = compiled(belt).uniforms;
    const place = attribute(belt, 'oylCoverPlace');
    const shape = attribute(belt, 'oylCoverShape');
    const stand = attribute(belt, 'oylCoverStand');
    const written = { place: place.version, shape: shape.version, stand: stand.version };
    const firstAlong = place.getZ(0);
    const riderBefore = uniforms['oylCoverRider']?.value as number;
    // The cards' own distances, and the rider's, are from a card near the
    // rider, so a long ride's stay exact in a float.
    const base = here.cover.list.pieces[0]?.along ?? 0;
    expect(Math.abs(base - 800)).toBeLessThan(10);
    const piece = here.cover.list.pieces.find(
      (each) => coverShown(each, NO_SEASON.nature, 0) !== undefined,
    );
    expect(firstAlong).toBeCloseTo((piece?.along ?? 0) - base, 3);
    expect(riderBefore).toBeCloseTo(800.5 - base, 6);
    // Three metres on, in the same length of road: the scene hands the same list.
    const there = frameAt(803.5);
    expect(there.cover.list).toBe(here.cover.list);
    belt.update(there.cover, there.frame.terrain.mesh, NO_SEASON, 0, GROUND);
    expect(uniforms['oylCoverRider']?.value).toBeCloseTo(803.5 - base, 6);
    expect(place.version).toBe(written.place);
    expect(shape.version).toBe(written.shape);
    expect(place.getZ(0)).toBe(firstAlong);
    // The heights are this frame's ground's, read again.
    expect(stand.version).toBe(written.stand + 1);
    // The next length of road: a new list, and the cards are written again.
    const next = frameAt(804.5);
    belt.update(next.cover, next.frame.terrain.mesh, NO_SEASON, 0, GROUND);
    expect(place.version).toBe(written.place + 1);
    expect(shape.version).toBe(written.shape + 1);
    expect(uniforms['oylCoverRider']?.value).toBeCloseTo(
      804.5 - (next.cover.list.pieces[0]?.along ?? 0),
      6,
    );
    belt.dispose();
  });

  it('draws a card its own size, place, facing and colour from its first blade to its last, ridden up to — #5002', () => {
    const belt = aBelt();
    // Every 0.3 m: 9 m/s at 30 frames a second.
    const step = 0.3;
    interface Seen {
      readonly as: string;
      share: number;
      most: number;
    }
    const seen = new Map<CoverPiece, Seen>();
    let frames = 0;
    let whole = 0;
    let steepest = 0;
    for (let rider = 800; rider < 860; rider += step) {
      const frame = censusFrame(input, rider);
      const cover = frame.groundCover;
      if (cover === undefined) throw new Error('a frame with no cover');
      belt.update(cover, frame.terrain.mesh, NO_SEASON, 0, GROUND);
      const [place, shape, stand] = ['oylCoverPlace', 'oylCoverShape', 'oylCoverStand'].map(
        (name) => attribute(belt, name),
      ) as [
        ReturnType<typeof attribute>,
        ReturnType<typeof attribute>,
        ReturnType<typeof attribute>,
      ];
      const colour = belt.mesh.instanceColor?.array ?? [];
      // A card is written for each piece the season shows, in the list's order.
      const listed = cover.list.pieces.filter(
        (piece) => coverShown(piece, NO_SEASON.nature, 0) !== undefined,
      );
      expect(listed).toHaveLength(belt.mesh.count);
      frames += 1;
      listed.forEach((piece, slot) => {
        const key = `${piece.along.toFixed(2)} m along at ${rider.toFixed(1)} m`;
        const share = coverShare(piece.along - rider, place.getW(slot)) * stand.getW(slot);
        const as = [
          place.getX(slot),
          place.getY(slot),
          shape.getX(slot),
          shape.getY(slot),
          shape.getZ(slot),
          shape.getW(slot),
          ...[0, 1, 2].map((channel) => colour[slot * 3 + channel] ?? Number.NaN),
        ]
          .map((each) => each.toFixed(3))
          .join(' ');
        const before = seen.get(piece);
        if (before === undefined) {
          // The first frame lists what is beside the rider already; after it, none comes in drawn.
          if (frames > 1) expect(share, key).toBeLessThan(0.02);
          seen.set(piece, { as, share, most: share });
          return;
        }
        expect(as, key).toBe(before.as);
        if (piece.along > rider) {
          // Ridden up to, it only comes, and never by more than a few blades a frame.
          expect(share - before.share, key).toBeGreaterThanOrEqual(-1e-6);
          steepest = Math.max(steepest, share - before.share);
        }
        before.share = share;
        before.most = Math.max(before.most, share);
      });
      // What is gone from the list was nothing already.
      const still = new Set(listed);
      for (const [piece, each] of seen) {
        if (still.has(piece)) continue;
        expect(each.share, piece.along.toFixed(2)).toBeLessThan(0.02);
        if (each.most === 1) whole += 1;
        seen.delete(piece);
      }
    }
    expect(steepest).toBeLessThan(0.1);
    expect(steepest).toBeGreaterThan(0.02);
    // Non-vacuity: hundreds of cards came, were whole and went.
    expect(whole).toBeGreaterThan(200);
    // And the size the shader draws is the card's own, or none.
    expect(compiled(belt).vertexShader).toContain(
      'float oylSize = vOylCoverBlade.z > 0.0 ? 1.0 : 0.0;',
    );
    belt.dispose();
  });

  it('draws the flowers of the day it is told, though autumn weighs the same on both — #4965', () => {
    const belt = aBelt();
    const { frame, cover } = frameAt(1_700);
    const flowersOn = (month: number, day: number): number => {
      const season = seasonOn({ year: 2026, month, day }, 'north', 30, false);
      belt.update(cover, frame.terrain.mesh, season, 0, GROUND);
      let flowers = 0;
      for (let at = 0; at < belt.mesh.count; at += 1) {
        if (cardOf(belt, at).tile?.startsWith('flowers')) flowers += 1;
      }
      return flowers;
    };
    // A fortnight either side of autumn's height, before winter has begun.
    const before = natureOn({ year: 2026, month: 10, day: 10 }, 'north', 30);
    const after = natureOn({ year: 2026, month: 11, day: 9 }, 'north', 30);
    expect(after.autumn).toBe(before.autumn);
    expect(after.winter).toBe(before.winter);
    const early = flowersOn(10, 10);
    expect(early).toBeGreaterThan(5);
    expect(flowersOn(11, 9)).toBeLessThan(early / 2);
    // The issue's own two days.
    expect(flowersOn(12, 27)).toBe(0);
    expect(flowersOn(6, 1)).toBeGreaterThan(early);
    belt.dispose();
  });

  it('draws by the season it is told and the snow on the ground: leaves in autumn, little under snow', () => {
    const belt = aBelt();
    const { frame, cover } = frameAt(1_700);
    const tilesDrawn = (): Map<string, number> => {
      const tiles = new Map<string, number>();
      for (let at = 0; at < belt.mesh.count; at += 1) {
        const tile = cardOf(belt, at).tile ?? 'none';
        tiles.set(tile, (tiles.get(tile) ?? 0) + 1);
      }
      return tiles;
    };
    belt.update(cover, frame.terrain.mesh, NO_SEASON, 0, GROUND);
    const summer = tilesDrawn();
    const summerCards = belt.mesh.count;
    belt.update(cover, frame.terrain.mesh, AUTUMN, 0, GROUND);
    const autumn = tilesDrawn();
    const leaves = (tiles: Map<string, number>): number => tiles.get('leaves') ?? 0;
    expect(leaves(autumn)).toBeGreaterThan(leaves(summer) * 4);
    expect(leaves(autumn)).toBeGreaterThan(10);
    expect(
      (summer.get('flowers-white') ?? 0) + (summer.get('flowers-yellow') ?? 0),
    ).toBeGreaterThan(10);
    for (const flower of ['flowers-white', 'flowers-yellow', 'flowers-violet']) {
      expect(autumn.get(flower) ?? 0).toBe(0);
    }
    const dry = (tiles: Map<string, number>): number => tiles.get('sward-dry') ?? 0;
    expect(dry(autumn)).toBeGreaterThan(dry(summer) * 2);
    // Snow: only what stands through it, stalks for a sixth of the grass.
    belt.update(cover, frame.terrain.mesh, WINTER, 1, GROUND);
    const snow = tilesDrawn();
    expect([...snow.keys()]).toEqual(['stalks']);
    expect(belt.mesh.count).toBeLessThan(summerCards * 0.25);
    expect(belt.mesh.count).toBeGreaterThan(10);
    // The owner's tablet: "summer flowers stand in the snow". A summer's
    // snow, half a cover of it, and the same: no flower, weed, leaf or stone.
    belt.update(cover, frame.terrain.mesh, NO_SEASON, 0.5, GROUND);
    expect([...tilesDrawn().keys()]).toEqual(['stalks']);
    expect(belt.stats.pieces).toBe(belt.mesh.count);
    // #4759: the same half of it in patches, told on the next frame and
    // nothing else changed: what is low stands again where the ground is bare.
    belt.update(cover, frame.terrain.mesh, NO_SEASON, 0.5, GROUND, true);
    const patches = tilesDrawn();
    const low = [...patches].filter(([tile]) => tile !== 'stalks');
    expect(low.reduce((sum, [, count]) => sum + count, 0)).toBeGreaterThan(20);
    expect([...patches.keys()].some((tile) => tile.startsWith('flowers'))).toBe(false);
    expect(belt.mesh.count).toBeLessThan(summerCards);
    // The ground's colour changing alone writes the tints again.
    const tints = belt.mesh.instanceColor as Floats;
    belt.update(cover, frame.terrain.mesh, NO_SEASON, 0, GROUND);
    const before = tints.version;
    // A green tuft, which takes the ground's own colour.
    let tuft = 0;
    while (cardOf(belt, tuft).tile !== 'sward') tuft += 1;
    const green = tints.getY(tuft);
    belt.update(cover, frame.terrain.mesh, NO_SEASON, 0, 0x8a9a4a);
    expect(tints.version).toBe(before + 1);
    belt.update(cover, frame.terrain.mesh, NO_SEASON, 0, 0x8a9a4a);
    expect(tints.version).toBe(before + 1);
    expect(tints.getY(tuft)).not.toBe(green);
    belt.dispose();
  });

  it('stands more in half a cover that lies in patches than in the same half laid even, one place with another — #4759, #4837', () => {
    // Any one place may be mostly white or mostly bare, by where its patches lie.
    const drawn = { even: 0, patches: 0 };
    const belt = aBelt();
    for (const at of [300, 900, 1_700]) {
      const { frame, cover } = frameAt(at);
      belt.update(cover, frame.terrain.mesh, NO_SEASON, 0.5, GROUND);
      drawn.even += belt.mesh.count;
      belt.update(cover, frame.terrain.mesh, NO_SEASON, 0.5, GROUND, true);
      drawn.patches += belt.mesh.count;
    }
    expect(drawn.patches).toBeGreaterThan(drawn.even * 1.1);
    belt.dispose();
  });

  it('wears one material this file made, cut out by alpha, lit on both faces, in the air and the shade', () => {
    const atlas = anAtlas();
    const belt = new GroundCoverBelt(atlas.texture);
    const material = belt.mesh.material as unknown as {
      map: { image: { width: number; height: number } } | null;
      alphaTest: number;
      transparent: boolean;
      depthWrite: boolean;
      side: number;
      customProgramCacheKey(): string;
    };
    expect(isConstructedMaterial(belt.mesh.material as never)).toBe(true);
    expect(receivesShade(belt.mesh.material as never)).toBe(true);
    // The loaded world's photographed atlas, and not a picture of its own.
    expect(material.map).toBe(atlas.texture);
    // Alpha-tested, not blended: it writes depth and sorts with nothing.
    expect(material.alphaTest).toBeGreaterThan(0);
    expect(material.transparent).toBe(false);
    expect(material.depthWrite).toBe(true);
    expect(material.side).toBe(DOUBLE_SIDE);
    // A program of its own, with the air's and the shade's in its key.
    expect(material.customProgramCacheKey()).toBe('oyl-ground-cover|oyl-atmosphere|oyl-shade');
    // The atlas is the world's to release: the belt's own release leaves it.
    belt.dispose();
    expect(atlas.disposed()).toBe(0);
  });

  it('splices its card into three’s own program, after the shade’s own line', () => {
    const belt = aBelt();
    const shader = compiled(belt);
    expect(shader.uniforms['oylCoverRider']).toBeDefined();
    expect(shader.vertexShader).toContain(COVER_SHARE_GLSL);
    expect(shader.vertexShader).toContain(COVER_CARD_GLSL);
    for (const declared of ['oylCoverPlace', 'oylCoverShape', 'oylCoverStand']) {
      expect(shader.vertexShader).toContain(`attribute vec4 ${declared};`);
    }
    // The card's corner is what three projects: written into `transformed`
    // before `project_vertex`, so the fog and the depth are the card's own.
    expect(shader.vertexShader).toContain(COVER_LEAN_GLSL);
    const corner = shader.vertexShader.indexOf('transformed = oylCoverShape.y > 0.0');
    expect(corner).toBeGreaterThan(shader.vertexShader.indexOf('#include <begin_vertex>'));
    expect(corner).toBeLessThan(shader.vertexShader.indexOf('#include <project_vertex>'));
    // ⚠️ The shade is read at the card's FOOT, and the shade's own line
    // (which reads the quad's raw corner) comes first, so the foot wins.
    const shade = shader.vertexShader.indexOf('vOylShadeWorld = ( modelMatrix');
    const foot = shader.vertexShader.indexOf('vOylShadeWorld = oylFoot;');
    expect(shade).toBeGreaterThan(-1);
    expect(foot).toBeGreaterThan(shade);
    // The ground's normal, and no turning it round on a back face.
    expect(shader.vertexShader).toContain(
      'objectNormal = normalize( vec3( -oylCoverStand.y, 1.0, -oylCoverStand.z ) );',
    );
    expect(shader.fragmentShader).toContain(
      '#include <normal_fragment_begin>\nnormal = normalize( vNormal );',
    );
    // A standing card's top: its own lean along its facing, and its tilt
    // back from the eye, so a rider looking down on it sees its face.
    expect(shader.vertexShader).toContain(
      'vec3( -sin( oylCoverShape.z ), 0.0, cos( oylCoverShape.z ) ) * oylCoverLean( oylCoverShape.w ) + oylCoverTilt( cameraPosition, oylFoot )',
    );
    // Its tile of the picture: four cells to a row, four rows, from the
    // packed float's whole part, a sward's two cells wide.
    expect(shader.vertexShader).toContain(COVER_CELL_GLSL);
    expect(shader.vertexShader).toContain('float oylCell = oylCoverCell( oylTile );');
    expect(shader.vertexShader).toContain('uv * vec2( oylCoverCells( oylTile ), 1.0 )');
    expect(shader.vertexShader).toContain('float oylTile = oylCoverTile( oylCoverShape.w );');
    expect(shader.vertexShader).toContain(
      `vec2( mod( oylCell, ${String(COVER_ATLAS_COLUMNS)}.0 ), floor( oylCell / ${String(COVER_ATLAS_COLUMNS)}.0 ) ) ) / vec2( ${String(COVER_ATLAS_COLUMNS)}.0, ${String(COVER_ATLAS_ROWS)}.0 )`,
    );
    // How far up a standing card a fragment is; under nought on a lying one.
    // #4876: and how far across a sward, whose ends thin out; nought on every other tile.
    expect(shader.vertexShader).toContain(
      'vOylCoverUp = vec2( oylCoverShape.y > 0.0 ? uv.y : -1.0, oylTile < 3.0 ? 2.0 * position.x : 0.0 );',
    );
    expect(COVER_WIDE_TILES).toBe(3);
    // #4876: and a path's fringe, its width negated, as near the eye as the
    // path is pulled: after the projection, which writes the depth.
    expect(shader.vertexShader).toContain(COVER_PULL_GLSL);
    const pull = shader.vertexShader.indexOf(
      'gl_Position.z -= abs( projectionMatrix[ 3 ].z ) * oylCoverPull( oylHigh, oylCoverFocal ) * gl_Position.w;',
    );
    expect(pull).toBeGreaterThan(shader.vertexShader.indexOf('#include <project_vertex>'));
    expect(shader.vertexShader.slice(0, pull)).toContain('if ( oylCoverShape.x < 0.0 ) {');
    // The fragment: dark at the foot, the foot thinned by the picture's own
    // light, and the alpha raised by the mip level, all BEFORE the cut-out
    // tests it and after the picture is read.
    expect(shader.fragmentShader).toContain(COVER_SHADE_GLSL);
    const fragment = shader.fragmentShader;
    // #5002: and the blades that have not come yet cut out by the same test.
    const blades = fragment.indexOf(
      'diffuseColor.a *= oylCoverDissolve( vOylCoverBlade.xy, vOylCoverBlade.z );',
    );
    expect(blades).toBeGreaterThan(fragment.indexOf('diffuseColor.a = oylCoverFarAlpha('));
    expect(blades).toBeLessThan(fragment.indexOf('#include <alphatest_fragment>'));
    const read = fragment.indexOf('#include <map_fragment>');
    const root = fragment.indexOf('diffuseColor.rgb *= oylCoverRootShade( vOylCoverUp.x );');
    const thin = fragment.indexOf(
      'diffuseColor.a *= oylCoverFootAlpha( vOylCoverUp.x, sampledDiffuseColor.g );',
    );
    const far = fragment.indexOf('diffuseColor.a = oylCoverFarAlpha( diffuseColor.a,');
    const cut = fragment.indexOf('#include <alphatest_fragment>');
    expect(read).toBeGreaterThan(-1);
    expect(root).toBeGreaterThan(read);
    expect(thin).toBeGreaterThan(root);
    const end = fragment.indexOf(
      'diffuseColor.a *= oylCoverEndAlpha( vOylCoverUp.x, vOylCoverUp.y, sampledDiffuseColor.g );',
    );
    expect(end).toBeGreaterThan(thin);
    expect(far).toBeGreaterThan(end);
    expect(cut).toBeGreaterThan(far);
    // Only a standing card has a foot.
    expect(fragment).toContain('if ( vOylCoverUp.x >= 0.0 ) {');
    // Raised by the mean of the two ways across a pixel: by the wider, a card
    // turned from the eye was filled in to a slab with a straight foot.
    expect(fragment).toContain(
      '0.25 * log2( dot( oylAcross, oylAcross ) * dot( oylDown, oylDown ) )',
    );
    // The mip level is measured in the atlas's own texels.
    expect(fragment).toContain(
      `vMapUv * vec2( ${String(COVER_TILE_PIXELS[0] * COVER_ATLAS_COLUMNS)}.0, ${String(COVER_TILE_PIXELS[1] * COVER_ATLAS_ROWS)}.0 )`,
    );
    belt.dispose();
  });

  it('is told the focal length of the picture being drawn, the rung’s own size — #4876', () => {
    const belt = aBelt();
    const focal = compiled(belt).uniforms['oylCoverFocal'] as { value: number };
    // A camera 90 degrees tall sees half its picture's height at one metre.
    const camera = { projectionMatrix: { elements: [0.6, 0, 0, 0, 0, 1] } };
    for (const rows of [664, 400]) {
      const renderer = {
        getCurrentViewport: (into: { set(...to: number[]): void }) => into.set(0, 0, 900, rows),
      };
      belt.mesh.onBeforeRender(
        renderer as never,
        undefined as never,
        camera as never,
        undefined as never,
        undefined as never,
        undefined as never,
      );
      expect(focal.value).toBeCloseTo(rows / 2, 6);
    }
    belt.dispose();
  });

  it('is built on the first realistic frame, whatever the rung or the frame, so its program is compiled before the ride', () => {
    const added: unknown[] = [];
    const scene = { add: (mesh: unknown) => added.push(mesh) } as never;
    const atlas = anAtlas().texture;
    const belt = groundCoverBeltFor(scene, atlas, true);
    expect(belt).toBeInstanceOf(GroundCoverBelt);
    expect(added).toStrictEqual([belt?.mesh]);
    expect(belt?.mesh.visible).toBe(false);
    // The frame the view then hands it on a rung that draws none.
    const { frame } = frameAt(800);
    belt?.update(undefined, frame.terrain.mesh, NO_SEASON, 0, GROUND);
    expect(belt?.mesh.visible).toBe(false);
    belt?.dispose();
    // And none where no realistic world is drawn, or its world carries no atlas.
    expect(groundCoverBeltFor(scene, atlas, false)).toBeUndefined();
    expect(groundCoverBeltFor(scene, undefined, true)).toBeUndefined();
    expect(added).toHaveLength(1);
  });
});
