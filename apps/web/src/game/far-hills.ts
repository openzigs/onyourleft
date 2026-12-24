// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The land on the horizon — #4643: what the realistic world's far hills
 * (`landform.ts` §`HorizonRelief`, `three-renderer.ts` §`HorizonRing`) are
 * drawn as, so that they read as country and not as a blank grey slope.
 *
 * Pure: no three, no DOM, no clock. Three things are here.
 *
 * ## 1. A picture of land with no colour in it ({@link hillsPicture})
 *
 * Ridge behind ridge, each with its fields, hedges and woods, painted once
 * from seeded numbers when a view is made. It holds SHARES and never a colour,
 * one a channel: how light the field is, how readily a wood stands there, how
 * far off the ridge is, and which way the slope lies. The colours are the
 * frame's own ({@link hillColours}): the ground the terrain is drawn in, under
 * the route's season, snow, weather and dusk. So one picture is every season's
 * and every hour's, and a hill is the same grass as the verge beside the road.
 *
 * ⚠️ **It says nothing about a real place.** The hills were always invented
 * (`horizonRelief`), and still are: the map holds no heights off the route.
 * What the map does say is how much of the country each way is wood, field or
 * open ground, and that is what decides how much of each the picture shows.
 *
 * ## 2. What the map holds each way ({@link hillsLand})
 *
 * A wood share and a field share a segment of the ring, read off the ride's
 * land mask on a lattice and blended between its places, so they change
 * smoothly as the rider moves and never step.
 *
 * ## 3. How it is drawn ({@link hillsFragmentGlsl})
 *
 * One texture read a pixel, over the pixels the ring already covered, in the
 * ring's one draw call. The foot of the hills is the fog's colour in its own
 * direction, exactly as it was (#544, #622), so where the ground ends there is
 * still no seam; the far ridge carries the haze it always did.
 */

import type { LandClassMask } from './land-class';
import { fmix32, slotHash, uniformFrom } from './seeded';

/* ============================================================================
 * The picture
 * ========================================================================== */

/**
 * The picture's size in texels: **2 048 × 128**, for half the way round and
 * {@link HILLS_TOP_DEGREES} up, so a texel is under a tenth of a degree both
 * ways. It is drawn twice round ({@link HILLS_REPEATS}): no lens this game
 * draws with sees the two halves at once (`camera.ts` §`WORST_CASE_ASPECT`'s
 * is 153° across).
 */
export const HILLS_PICTURE_WIDTH = 2_048;
export const HILLS_PICTURE_HEIGHT = 128;
export const HILLS_REPEATS = 2;

/** How far above the eye the picture reaches, in degrees: past the highest crest there is. */
export const HILLS_TOP_DEGREES = 12;

/** Four bytes a texel, and a third more for its smaller copies. */
export function hillsPictureBytes(): number {
  return Math.ceil((HILLS_PICTURE_WIDTH * HILLS_PICTURE_HEIGHT * 4 * 4) / 3);
}

/**
 * The ridges in the picture, farthest first: where each one's crest stands
 * above the eye and how much it rolls, in degrees, how many hills it has in
 * the picture, and how far off it reads, from 0 (nearest) to 1 (the far ridge,
 * which is the ring's own crest and fills everything over the others).
 *
 * *This repository's own numbers, by eye.* Every one but the first stays under
 * the ring's lowest crest (`realistic-light.ts` §`REALISTIC_SKYLINE_DEGREES`,
 * 5°), so none is cut off by the sky.
 */
export const HILLS_RIDGES: readonly {
  readonly crest: number;
  readonly roll: number;
  readonly hills: number;
  readonly away: number;
}[] = [
  { crest: 7, roll: 1.6, hills: 4, away: 1 },
  { crest: 3.85, roll: 1.15, hills: 5, away: 0.62 },
  { crest: 2.65, roll: 1.15, hills: 7, away: 0.36 },
  { crest: 1.65, roll: 0.95, hills: 9, away: 0.15 },
  { crest: 0.85, roll: 0.6, hills: 12, away: 0 },
];

/** Value noise on a ring: `cells` nodes round `[0, 1)`, eased between. */
function ringNoise(seed: number, cells: number, at: number): number {
  const place = at * cells;
  const from = Math.floor(place);
  const share = place - from;
  const eased = share * share * (3 - 2 * share);
  const a = uniformFrom(slotHash(seed, ((from % cells) + cells) % cells, 0), 0);
  const b = uniformFrom(slotHash(seed, (((from + 1) % cells) + cells) % cells, 0), 0);
  return a + (b - a) * eased;
}

/** The same in two directions: round the ring across, free up and down. */
function landNoise(seed: number, cells: number, at: number, up: number): number {
  const row = Math.floor(up);
  const share = up - row;
  const eased = share * share * (3 - 2 * share);
  const low = ringNoise(slotHash(seed, row, 1), cells, at);
  const high = ringNoise(slotHash(seed, row + 1, 1), cells, at);
  return low + (high - low) * eased;
}

/** A ridge's crest at `at` of the way through the picture, in degrees above the eye. */
export function ridgeCrest(ridge: number, at: number): number {
  const { crest, roll, hills } = HILLS_RIDGES[ridge] as (typeof HILLS_RIDGES)[number];
  const seed = fmix32(0x4643 + ridge);
  const shape =
    ringNoise(seed, hills, at) * 0.72 +
    ringNoise(seed + 1, hills * 3, at) * 0.21 +
    ringNoise(seed + 2, hills * 11, at) * 0.07;
  return crest + roll * (2 * shape - 1);
}

/** What the picture holds. Shares from 0 to 255, {@link HILLS_PICTURE_WIDTH} by {@link HILLS_PICTURE_HEIGHT}, bottom row first. */
export interface HillsPicture {
  readonly width: number;
  readonly height: number;
  /**
   * Four bytes a texel. **Red** the field's own lightness, 128 the ground's.
   * **Green** how readily a wood stands there: the texel is wooded where this
   * is over one less the wood's share of the land. **Blue** how far off,
   * {@link HILLS_RIDGES}' `away`. **Alpha** which way the ground lies: over 128
   * where it falls towards the picture's right.
   */
  readonly data: Uint8Array;
}

/** What one texel of land is, before it is a byte. All shares from 0 to 1. */
interface LandTexel {
  tone: number;
  wood: number;
  away: number;
  lie: number;
}

/** The land at `at` of the way through the picture and `degrees` above the eye. */
function landTexel(at: number, degrees: number, crests: readonly number[], into: LandTexel): void {
  let ridge = 0;
  for (let each = HILLS_RIDGES.length - 1; each > 0; each -= 1) {
    if (degrees < (crests[each] as number)) {
      ridge = each;
      break;
    }
  }
  const { hills, away } = HILLS_RIDGES[ridge] as (typeof HILLS_RIDGES)[number];
  const seed = fmix32(0x9d2c + ridge * 17);
  // How near a ridge is: 1 for the far one, and nearly three times as big for the nearest.
  const near = 1 + 1.8 * (1 - away);
  const below = (crests[ridge] as number) - degrees;
  // The fields. They lie along the ridge, seen nearly edge on, so each is
  // several times as wide as it is tall; their bounds climb and dip with the
  // ground, and no two rows are cut at the same places.
  const bend = (landNoise(seed + 3, hills * 5, at, degrees) - 0.5) * 2.4;
  const upSlope = (below / near) * 1.7 + bend;
  const row = Math.floor(upSlope);
  const acrossCells = Math.round(104 / near);
  const across =
    at * acrossCells +
    uniformFrom(slotHash(seed, row, 5), 0) +
    (landNoise(seed + 4, hills * 8, at, degrees * 2) - 0.5) * 0.9;
  const column = Math.floor(across);
  const wrapped = ((column % acrossCells) + acrossCells) % acrossCells;
  const field = slotHash(seed + 5, wrapped, row);
  // A hedge between one field and the next, thin and broken.
  const edge = Math.min(
    (Math.min(across - column, column + 1 - across) * (180 / acrossCells)) / (0.14 * near),
    (Math.min(upSlope - row, row + 1 - upSlope) * (near / 1.7)) / (0.07 * near),
  );
  const broken = landNoise(seed + 6, 200, at, degrees * 5);
  const hedge = edge < 1 && broken > 0.42 ? 0.72 : 0;
  into.tone = 0.5 + (uniformFrom(field, 0) - 0.5) * 0.96;
  // The woods: stands of their own shape, some of them squared off by a
  // field's edge, and ragged where they end.
  const crowns = landNoise(seed + 7, 420, at, degrees * 6);
  const stand =
    landNoise(seed + 8, hills * 10, at, (degrees / near) * 1.2 + 0.4 * bend) * 0.66 +
    landNoise(seed + 10, hills * 30, at, (degrees / near) * 3) * 0.34;
  const wood = stand * 0.62 + uniformFrom(field, 1) * 0.19 + crowns * 0.19;
  into.wood = Math.max(wood, hedge);
  // Mist lies at the foot of each ridge, behind the crest of the one before it.
  into.away =
    ridge === 0
      ? 0.8 + 0.2 * Math.min(1, Math.max(0, (degrees - 3.5) / 2.5))
      : away + 0.16 * Math.min(1, below / 1.4);
  const step = 1 / HILLS_PICTURE_WIDTH;
  const relief = (place: number): number =>
    ringNoise(fmix32(0x4643 + ridge), hills, place) * 0.72 +
    ringNoise(fmix32(0x4643 + ridge) + 1, hills * 3, place) * 0.21 +
    landNoise(seed + 9, hills * 5, place, degrees * 0.9) * 0.2;
  const fall = (relief(at) - relief(at + 6 * step)) / (6 * step * hills);
  into.lie = Math.min(Math.max(0.5 + fall * 0.34, 0), 1);
}

/**
 * Turns the wood channel's bytes into shares of the picture: a texel's byte
 * becomes how much of the picture is less ready for a wood than it is. So a
 * line that is a third wood on the map is drawn a third wood, and not whatever
 * the noise's own shape makes of a third.
 */
function evened(data: Uint8Array): void {
  const counts = new Uint32Array(256);
  for (let at = 1; at < data.length; at += 4) {
    const byte = data[at] as number;
    counts[byte] = (counts[byte] as number) + 1;
  }
  const texels = data.length / 4;
  const share = new Uint8Array(256);
  let under = 0;
  counts.forEach((count, byte) => {
    share[byte] = Math.round(((under + count / 2) / texels) * 255);
    under += count;
  });
  for (let at = 1; at < data.length; at += 4) data[at] = share[data[at] as number] as number;
}

/**
 * Takes the steps off the fields' and the woods' edges: each of the two
 * channels averaged with its neighbours, along the rows and then up them. A
 * texel is several pixels on a tablet, and a hard one is a staircase there.
 */
function softened(data: Uint8Array): void {
  const row = HILLS_PICTURE_WIDTH * 4;
  const from = new Uint8Array(data.length);
  for (const [step, wraps] of [
    [4, row],
    [row, data.length],
  ] as const) {
    from.set(data);
    for (let at = 0; at < data.length; at += 1) {
      if (at % 4 > 1) continue;
      // Round the ring across; at the top and the foot a row has one neighbour, and itself.
      const start = at - (at % wraps);
      const before = at - step >= start ? at - step : wraps === row ? at - step + row : at;
      const after = at + step < start + wraps ? at + step : wraps === row ? at + step - row : at;
      data[at] =
        ((from[before] as number) + 2 * (from[at] as number) + (from[after] as number) + 2) >> 2;
    }
  }
}

let painted: HillsPicture | undefined;

/** The picture, painted the first time it is asked for and kept: it is the same every ride. */
export function hillsPicture(): HillsPicture {
  if (painted !== undefined) return painted;
  const data = new Uint8Array(HILLS_PICTURE_WIDTH * HILLS_PICTURE_HEIGHT * 4);
  const texel: LandTexel = { tone: 0, wood: 0, away: 0, lie: 0 };
  const crests: number[] = [];
  for (let column = 0; column < HILLS_PICTURE_WIDTH; column += 1) {
    const at = (column + 0.5) / HILLS_PICTURE_WIDTH;
    for (let ridge = 0; ridge < HILLS_RIDGES.length; ridge += 1) {
      crests[ridge] = ridgeCrest(ridge, at);
    }
    for (let row = 0; row < HILLS_PICTURE_HEIGHT; row += 1) {
      const degrees = ((row + 0.5) / HILLS_PICTURE_HEIGHT) * HILLS_TOP_DEGREES;
      landTexel(at, degrees, crests, texel);
      const to = (row * HILLS_PICTURE_WIDTH + column) * 4;
      data[to] = Math.round(texel.tone * 255);
      data[to + 1] = Math.round(texel.wood * 255);
      data[to + 2] = Math.round(texel.away * 255);
      data[to + 3] = Math.round(texel.lie * 255);
    }
  }
  softened(data);
  evened(data);
  painted = { width: HILLS_PICTURE_WIDTH, height: HILLS_PICTURE_HEIGHT, data };
  return painted;
}

/* ============================================================================
 * What the map holds each way
 * ========================================================================== */

/** What the land is each way, one a segment of the ring, from 0 to 1. @see hillsLand */
export interface HillsLand {
  /** How much of it is wood. */
  readonly woods: Float32Array;
  /** How much of what is not wood is worked in fields, rather than open grass, heath or park. */
  readonly fields: Float32Array;
}

/**
 * The lattice {@link hillsLand} is read on, in metres: **200**. Between its
 * places the shares are blended, so a wood coming into reach grows on the hill
 * over two hundred metres of riding.
 */
export const HILLS_LAND_LATTICE_METRES = 200;

/** How far along a line the mask is read, and every how many metres of it: eighteen readings. */
const LAND_REACH_METRES = 1_080;
const LAND_STEP_METRES = 60;

/** What country nobody mapped is taken for: a third wood, and what is left mostly fields. */
export const HILLS_UNMAPPED = { woods: 0.34, fields: 0.6 } as const;

/**
 * How many readings the unmapped country counts for beside a line's own:
 * **3**, of at most eighteen, so one mapped field on a line is not taken for
 * the whole of the country that way.
 */
const UNMAPPED_WEIGHT = 3;

/** What each class says of the land: how much wood stands on it, and how much of the rest is fields. */
const LAND_SAYS: Readonly<Record<string, { readonly wood: number; readonly field: number }>> = {
  wood: { wood: 1, field: 0 },
  park: { wood: 0.35, field: 0 },
  farmland: { wood: 0.08, field: 1 },
  other: { wood: 0.2, field: 0.4 },
  // Gardens and street trees.
  'built-up': { wood: 0.3, field: 0.1 },
  bare: { wood: 0.02, field: 0 },
};

/** One lattice place's shares: every segment's wood, and then every segment's fields. */
function landNode(land: LandClassMask, x: number, z: number, segments: number): Float32Array {
  const node = new Float32Array(segments * 2);
  for (let segment = 0; segment < segments; segment += 1) {
    const angle = (segment / segments) * Math.PI * 2;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    let read = UNMAPPED_WEIGHT;
    let wood = HILLS_UNMAPPED.woods * UNMAPPED_WEIGHT;
    let field = HILLS_UNMAPPED.fields * UNMAPPED_WEIGHT;
    for (let reach = LAND_STEP_METRES; reach <= LAND_REACH_METRES; reach += LAND_STEP_METRES) {
      // Nothing for water, which grows nothing, and nothing where nothing was read.
      const says = LAND_SAYS[land.classAt(x + dx * reach, z + dz * reach)];
      if (says === undefined) continue;
      read += 1;
      wood += says.wood;
      field += says.field;
    }
    node[segment] = wood / read;
    node[segments + segment] = field / read;
  }
  return node;
}

/** The lattice places read of each mask, by column and row. */
const landNodes = new WeakMap<LandClassMask, Map<number, Float32Array>>();

/** The most places kept of one mask: some thirty kilometres of road's, and then it starts again. */
const LAND_NODES_KEPT = 512;

/**
 * What the land is each way from `(x, z)`, one of `segments` directions, by
 * the ride's mask; the {@link HILLS_UNMAPPED} country all round on a ride with
 * none. Direction `s` is the ring's own: `s / segments` of the way round from
 * `+x` towards `+z`.
 *
 * Continuous in where the rider is: the four lattice places round them,
 * blended. A place is read once, so a frame reads the map only as the rider
 * crosses into another {@link HILLS_LAND_LATTICE_METRES}, two places at a time.
 */
export function hillsLand(land: LandClassMask, x: number, z: number, segments: number): HillsLand {
  const woods = new Float32Array(segments);
  const fields = new Float32Array(segments);
  if (land.bytes === 0) {
    woods.fill(HILLS_UNMAPPED.woods);
    fields.fill(HILLS_UNMAPPED.fields);
    return { woods, fields };
  }
  let nodes = landNodes.get(land);
  if (nodes === undefined || nodes.size > LAND_NODES_KEPT) {
    nodes = new Map();
    landNodes.set(land, nodes);
  }
  const acrossX = x / HILLS_LAND_LATTICE_METRES;
  const acrossZ = z / HILLS_LAND_LATTICE_METRES;
  const column = Math.floor(acrossX);
  const row = Math.floor(acrossZ);
  for (let corner = 0; corner < 4; corner += 1) {
    const right = corner % 2;
    const up = corner >> 1;
    const weight =
      (right === 1 ? acrossX - column : 1 - acrossX + column) *
      (up === 1 ? acrossZ - row : 1 - acrossZ + row);
    if (weight === 0) continue;
    const key = (column + right + 0x8000) * 0x1_0000 + (row + up + 0x8000);
    let node = nodes.get(key);
    if (node === undefined) {
      node = landNode(
        land,
        (column + right) * HILLS_LAND_LATTICE_METRES,
        (row + up) * HILLS_LAND_LATTICE_METRES,
        segments,
      );
      nodes.set(key, node);
    }
    for (let segment = 0; segment < segments; segment += 1) {
      woods[segment] = (woods[segment] as number) + weight * (node[segment] as number);
      fields[segment] = (fields[segment] as number) + weight * (node[segments + segment] as number);
    }
  }
  return { woods, fields };
}

/* ============================================================================
 * Its colours
 * ========================================================================== */

/** A colour in linear light. */
export type HillColour = readonly [number, number, number];

/** What the far hills are coloured in, all in linear light. @see hillColours */
export interface HillColours {
  /** The ground, the very colour the terrain is drawn in. */
  readonly ground: HillColour;
  /** A ripe or ploughed field, and a green one: what the picture's lightness runs between. */
  readonly pale: HillColour;
  readonly deep: HillColour;
  /** The woods. */
  readonly wood: HillColour;
  /** Bare rock and scree, over the tree line. */
  readonly rock: HillColour;
}

const scaled = (colour: HillColour, by: HillColour): HillColour => [
  colour[0] * by[0],
  colour[1] * by[1],
  colour[2] * by[2],
];

const between = (from: HillColour, to: HillColour, share: number): HillColour => [
  from[0] + (to[0] - from[0]) * share,
  from[1] + (to[1] - from[1]) * share,
  from[2] + (to[2] - from[2]) * share,
];

/** What a colour is of the ground's, channel by channel: a wood in leaf, turned, bare, and the fields. */
const OF_GROUND = {
  leaf: [0.34, 0.5, 0.42],
  turned: [1.35, 0.72, 0.36],
  pale: [1.95, 1.42, 1.15],
  stubble: [2.3, 1.5, 1.2],
  deep: [0.66, 0.84, 0.72],
  rock: [1.7, 1.25, 1.75],
} as const satisfies Readonly<Record<string, HillColour>>;

/**
 * The hills' colours for a frame. `green` is the ground with no snow on it and
 * `ground` the ground as drawn, both under the frame's weather; `autumn` how
 * far the leaves have turned, and `snow` how much of the ground snow covers.
 *
 * Everything is a share of the ground, so the hills go dark at dusk, grey
 * under cloud and warm with the look exactly as the verge does. Under snow the
 * fields are the snow's own white and lose what sets them apart, and a wood
 * stays dark: trunks and twigs, with a little of the snow on them.
 */
export function hillColours(
  green: HillColour,
  ground: HillColour,
  autumn: number,
  snow: number,
): HillColours {
  const leaf = between(
    scaled(green, OF_GROUND.leaf),
    scaled(green, OF_GROUND.turned),
    0.55 * autumn,
  );
  const pale = scaled(green, between(OF_GROUND.pale, OF_GROUND.stubble, autumn) as HillColour);
  const white = (colour: HillColour, most: number): HillColour =>
    between(colour, ground, Math.min(1, snow) * most);
  return {
    ground,
    pale: white(pale, 1),
    deep: white(scaled(green, OF_GROUND.deep), 0.86),
    wood: white(leaf, 0.42),
    rock: white(scaled(green, OF_GROUND.rock), 0.75),
  };
}

/* ============================================================================
 * How it is drawn
 * ========================================================================== */

/**
 * How much of the fog's colour the nearest ridge carries, against the far
 * one's `realistic-light.ts` §`REALISTIC_HORIZON_HAZE_SHARE`: **0.28**. The
 * ridges between are between, which is what makes them read as one behind
 * another. *This repository's own choice, by eye.*
 */
export const NEAR_RIDGE_HAZE_SHARE = 0.28;

/** How far over the ring's own crest a stand of trees may reach, in degrees. Never under it (#544). */
export const HILLS_TREE_LINE_DEGREES = 0.35;

/**
 * Where the mist at the hills' foot starts to clear, in degrees under the eye,
 * and in how many it thins to a third: **0.45**, about where level ground
 * ends (`landform.ts` §`TERRAIN_COLUMN_OFFSETS`' last from the camera's
 * height), and **0.42**. Under that the hills are the fog's colour, so the
 * end of the ground meets what it has faded to.
 */
export const HILLS_MIST_FROM_DEGREES = 0.45;
export const HILLS_MIST_DEGREES = 0.42;

/** How much lighter a slope that faces the sun is than one that lies level, at the most. */
export const HILLS_SUN_RELIEF = 1.1;

/** A number as GLSL writes a float. */
export const glsl = (value: number): string =>
  Number.isInteger(value) ? value.toFixed(1) : String(value);
const TANGENT_A_DEGREE = Math.PI / 180;

/**
 * The vertex shader's part: `oylHillFoot` the fog's colour in the vertex's
 * direction; `oylHillLand` its wood share, its field share, how much of it is
 * open water and the height of its crest; `oylHillAt` how far round it is.
 */
export const HILLS_VERTEX_PARS_GLSL = /* glsl */ `
attribute vec3 oylHillFoot;
attribute vec4 oylHillLand;
attribute float oylHillAt;
varying vec3 vOylHillFoot;
varying vec4 vOylHillLand;
varying vec4 vOylHillAt;
`;

/**
 * The crest's row is raised by {@link HILLS_TREE_LINE_DEGREES} of the ring's
 * `radius`, for the trees on it to stand in. Heights are handed on in metres:
 * they run evenly down a straight wall, so what a pixel reads is exact.
 */
export const hillsVertexGlsl = (radius: number): string => /* glsl */ `
	transformed.y += step( oylHillLand.w - 0.01, position.y ) * ${glsl(radius * HILLS_TREE_LINE_DEGREES * TANGENT_A_DEGREE)};
	vOylHillFoot = oylHillFoot;
	vOylHillLand = oylHillLand;
	vOylHillAt = vec4( oylHillAt, transformed.y, position.x / ${glsl(radius)}, position.z / ${glsl(radius)} );
`;

/** The fragment shader's declarations. */
export const HILLS_FRAGMENT_PARS_GLSL = /* glsl */ `
uniform sampler2D oylHillPicture;
uniform vec3 oylHillGround;
uniform vec3 oylHillPale;
uniform vec3 oylHillDeep;
uniform vec3 oylHillWood;
uniform vec3 oylHillRock;
uniform vec2 oylHillSun;
uniform float oylHillEye;
uniform float oylHillTreeLine;
uniform float oylHillHaze;
varying vec3 vOylHillFoot;
varying vec4 vOylHillLand;
varying vec4 vOylHillAt;
`;

/**
 * The fragment shader's part: what the land is, how the sun lies on it, how
 * far the air has taken it, and where it ends against the sky. `oylHillSun` is
 * the sun's direction over the ground, as long as it is strong; `oylHillHaze`
 * the far ridge's share of the fog's colour.
 *
 * ⚠️ **At or under the ring's crest it is always solid**: only trees OVER the
 * crest are cut out, so nothing of the photograph's own skyline is let
 * through that #544 covered.
 */
export const hillsFragmentGlsl = (radius: number): string => /* glsl */ `
	{
		float oylUp = ( vOylHillAt.y - oylHillEye ) / ${glsl(radius * TANGENT_A_DEGREE)};
		vec4 oylPicture = texture2D( oylHillPicture, vec2( vOylHillAt.x * ${glsl(HILLS_REPEATS)}, oylUp / ${glsl(HILLS_TOP_DEGREES)} ) );
		float oylTone = 2.0 * oylPicture.r - 1.0;
		vec3 oylLand = mix( oylHillGround, oylTone > 0.0 ? oylHillPale : oylHillDeep, abs( oylTone ) * ( 0.25 + 0.75 * vOylHillLand.y ) );
		float oylWood = smoothstep( -0.09, 0.09, oylPicture.g + vOylHillLand.x - 1.0 );
		oylLand = mix( oylLand, oylHillWood, oylWood );
		oylLand = mix( oylLand, oylHillRock, smoothstep( -40.0, 40.0, vOylHillAt.y - oylHillTreeLine ) );
		vec2 oylFrom = vOylHillAt.zw;
		float oylLie = ( 2.0 * oylPicture.a - 1.0 ) * dot( vec2( - oylFrom.y, oylFrom.x ), oylHillSun );
		oylLand *= max( 1.0 + ${glsl(HILLS_SUN_RELIEF)} * oylLie - ${glsl(HILLS_SUN_RELIEF / 4)} * dot( oylFrom, oylHillSun ), 0.35 );
		float oylHaze = mix( ${glsl(NEAR_RIDGE_HAZE_SHARE)}, oylHillHaze, oylPicture.b );
		oylHaze = mix( 1.0, oylHaze, ( 1.0 - exp( - max( oylUp + ${glsl(HILLS_MIST_FROM_DEGREES)}, 0.0 ) / ${glsl(HILLS_MIST_DEGREES)} ) ) * ( 1.0 - vOylHillLand.z ) );
		diffuseColor.rgb = mix( oylLand, vOylHillFoot, oylHaze );
		float oylOver = ( vOylHillAt.y - vOylHillLand.w ) / ${glsl(radius * TANGENT_A_DEGREE)};
		float oylStand = texture2D( oylHillPicture, vec2( vOylHillAt.x * ${glsl(HILLS_REPEATS)}, ( vOylHillLand.w - oylHillEye ) / ${glsl(radius * TANGENT_A_DEGREE * HILLS_TOP_DEGREES)} ) ).g;
		float oylTrees = ${glsl(HILLS_TREE_LINE_DEGREES)} * smoothstep( -0.1, 0.5, oylStand + vOylHillLand.x - 1.0 ) * ( 1.0 - vOylHillLand.z );
		diffuseColor.a = clamp( ( oylTrees - oylOver ) / max( fwidth( oylOver ), 1e-4 ) + 1.0, 0.0, 1.0 );
	}
`;
