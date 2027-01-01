// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The course dressing — #2389: arches over the road, banners and flags on its
 * verge, so a course is not bare between the start and the finish. Our own
 * shapes, built from the numbers in this file (no model, no texture, no
 * downloaded byte, so no `ASSETS.toml` row), drawn in the decoration belt's
 * ONE call (`three-renderer.ts` §`DecorationBelt`), so no frame makes a draw
 * call it did not already make with the holiday's decorations on.
 *
 * ## The rule, from the route and a seed only
 *
 * The same procedural placement as the billboards (`billboards.ts`): a
 * **station** may stand only at a boundary between two settlement sites
 * (`settlements.ts` §`SETTLEMENT_SPACING_METRES`, the same division of the
 * route), where no village or farmstead can be, with {@link STATION_CHANCE},
 * moved along the road by a hashed jitter of at most
 * {@link STATION_JITTER_METRES}. A station is an arch over the road at its
 * middle, a banner on each verge before it, and an avenue of flags on both
 * verges leading up to the banners — each piece a function of the boundary's
 * hash, so the same route and seed give the same placement, and lap two's
 * are lap one's. A loop's boundary at nought is its start line, where the
 * gate is, and holds none.
 *
 * ## ⚠️ Never in the carriageway, the water, a structure or a town
 *
 * Every piece is dropped on its own, and a station keeps whatever is left:
 *
 * - **The carriageway.** Each piece's footprint, and each of an arch's posts,
 *   is held `landform.ts` §`ROAD_CLEARANCE_METRES` off EVERY stretch of the
 *   road (`settlements.ts` §`footprintClearance`); and an arch is built only
 *   where no OTHER stretch of the road passes under its beam
 *   (`road-grid.ts` §`otherRoadWithin`), so a hairpin's other leg or a
 *   circuit's crossing never runs through it.
 * - **A tight bend.** None where the road turns faster than `scatter.ts`
 *   §`TIGHT_BEND_RADIANS_PER_METRE`, as the billboards.
 * - **Water, and land the map says is built-up or bare** (`land-class.ts`
 *   §`nothingGrowsAt`): a mapped town's street has its own furniture, and a
 *   flag in a river or on a runway is not dressing.
 * - **A structure.** A wall, hedge, signpost or building within
 *   {@link STRUCTURE_MARGIN_METRES} of a piece's footprint drops the piece.
 * - **What the frame alone knows** — a side road, a mapped driveway, a road
 *   sign or a billboard in view — `scene.ts` clears with
 *   {@link dressingClearOf}.
 *
 * ## Clear above the road
 *
 * An arch's beam stands {@link ARCH_CLEAR_METRES} above the road at its
 * middle, whatever the ground under its posts does.
 *
 * Pure, and names no rendering library.
 */

import { distanceOnRoute, type RouteProfile } from '@onyourleft/domain';

import { footprintsMeet, turnAt } from './billboards';
import { boardsClearOfSideRoads, type SideRoad, type SideRoadClearance } from './cross-streets';
import type { DecorationPart } from './decorations';
import { NO_LAND_CLASS, nothingGrowsAt, type LandClassMask } from './land-class';
import { ROAD_CLEARANCE_METRES, terrainHeightAt } from './landform';
import { onDriveway, type MappedBuildings } from './mapped-buildings';
import { drawnRoadPoints, otherRoadWithin } from './road-grid';
import type { RoadSign } from './road-signs';
import { TIGHT_BEND_RADIANS_PER_METRE } from './scatter';
import { sceneryGrid, wrappedCell } from './scenery-anchor';
import { slotHash, uniformFrom } from './seeded';
import {
  footprintClearance,
  SETTLEMENT_SPACING_METRES,
  STRUCTURE_FOOTPRINTS,
  structuresAt,
  type Footprint,
} from './settlements';
import { drawnRoadFrame, ROAD_WIDTH_METRES, type CorridorOrigin } from './terrain';
import { inWater, waterways } from './waterways';

/** The share of site boundaries that carry a station: **0.7**. */
export const STATION_CHANCE = 0.7;

/** The most a station is moved along the road from its boundary: **20 m**. */
export const STATION_JITTER_METRES = 20;

/** The share of stations that raise an arch over the road: **0.8**. */
export const ARCH_CHANCE = 0.8;

/**
 * How far from the centreline a verge piece's middle, and an arch's post,
 * stands: **4.5 m** — off the 3.5 m half-carriageway and its 0.6 m verge
 * (`ROAD_CLEARANCE_METRES`), and inside the field edge's walls and hedges
 * (`settlements.ts` §`FIELD_EDGE_LATERAL_METRES`, 5.6 m).
 */
export const DRESSING_LATERAL_METRES = 4.5;

/** How high above the road at its middle an arch's beam is at its lowest: **4.6 m**. */
export const ARCH_CLEAR_METRES = 4.6;

/** How far before a station's middle its banners stand: **14 m**. */
export const BANNER_BEFORE_METRES = 14;

/** How far before a station's middle its nearest flags stand: **26 m**. */
export const FLAGS_FROM_METRES = 26;

/** How far apart a station's flags stand along the road: **11 m**. */
export const FLAG_SPACING_METRES = 11;

/** The fewest and the most flags a station plants on each verge: **3** to **5**. */
export const FLAGS_PER_SIDE = { least: 3, most: 5 } as const;

/** How far a structure must stay from a piece's footprint: **0.3 m**. */
export const STRUCTURE_MARGIN_METRES = 0.3;

/** How far a road sign's post must stay from a piece's middle: **3 m**. */
export const SIGN_MARGIN_METRES = 3;

/**
 * How far a roadside marker post must stay from a piece's footprint:
 * **0.4 m** — the posts stand 4.3 m from the centreline
 * (`roadside-safety.ts` §`MARKER_POST_LATERAL_METRES`) and the dressing 4.5 m,
 * so one beside a banner would stand a hand's width in front of its panel.
 */
export const MARKER_POST_MARGIN_METRES = 0.4;

/**
 * The most pieces one frame carries: **48**, the nearest to the rider — about
 * three whole stations, more than a frame's corridor holds (a station every
 * kilometre or so).
 */
export const DRESSING_PER_FRAME = 48;

/** The key the boundaries are hashed under, outside every other placer's. */
const DRESSING_KEY = 0x2389_0000;

/** One uniform per quantity, one stream each. */
const STREAM_CHANCE = 0;
const STREAM_JITTER = 1;
const STREAM_ARCH = 2;
const STREAM_FLAGS = 3;
const STREAM_PALETTE = 4;

/** What a piece is. */
export type DressingKind = 'arch' | 'banner' | 'flag';

/**
 * A station's colours, `0xrrggbb` sRGB — ours, chosen here: a cloth, its
 * trim, and the posts'. Which a station wears is its hash's.
 */
export interface DressingPalette {
  readonly cloth: number;
  readonly trim: number;
  readonly post: number;
}

/** The first of {@link DRESSING_PALETTES}: red, with an off-white trim. */
const FIRST_PALETTE: DressingPalette = { cloth: 0xd8432b, trim: 0xeeebe2, post: 0x3a3f45 };

/** The palettes a station may wear: **four**. */
export const DRESSING_PALETTES: readonly DressingPalette[] = [
  FIRST_PALETTE,
  { cloth: 0x1f6fb5, trim: 0xe8bc2e, post: 0x3a3f45 },
  { cloth: 0x2e8b57, trim: 0xeeebe2, post: 0x4a4038 },
  { cloth: 0xe89c18, trim: 0x22252a, post: 0x3a3f45 },
];

/** A piece of dressing, placed. */
export interface DressingPiece {
  readonly kind: DressingKind;
  /** Local metres, the corridor's frame; `y` is the foot of its parts. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Yaw, radians: its face (its parts' `+z`) is `(sin, cos)` of it. */
  readonly rotation: number;
  /** The odometer it stands at, unwrapped. */
  readonly along: number;
  /** Which verge: `+1` on the road's normal (the rider's right), `−1` the other; `0` for an arch. */
  readonly side: 1 | -1 | 0;
  /** An arch's height from its foot to its beam's top; a verge piece's is its kind's. */
  readonly height: number;
  /** Of {@link DRESSING_PALETTES}. */
  readonly palette: number;
  /** A flag's place in its avenue, from the banners out; nought on the others. */
  readonly rank: number;
}

/** How deep an arch's foot is set into the ground below its lower post: **0.3 m**. */
const ARCH_SINK_METRES = 0.3;
/** An arch's post, square: **0.5 m**. */
const ARCH_POST_METRES = 0.5;
/** An arch's beam, top to bottom: **1.1 m**. */
const ARCH_BEAM_METRES = 1.1;
/** A flag's pole: **4.2 m** high. */
const FLAG_POLE_METRES = 4.2;
/** A flag's cloth: **0.75 m** wide and **2 m** long. */
const FLAG_CLOTH = { wide: 0.75, long: 2 } as const;
/** A banner's panel: **3 m** wide, **0.85 m** high, its foot **0.35 m** up. */
const BANNER_PANEL = { wide: 3, high: 0.85, foot: 0.35 } as const;

/** Every footprint, in its piece's own frame (`+z` its face). */
export const DRESSING_FOOTPRINTS: Readonly<Record<Exclude<DressingKind, 'arch'>, Footprint>> = {
  banner: { x: BANNER_PANEL.wide / 2, back: -0.1, front: 0.1 },
  flag: { x: 0.25, back: -0.25, front: 0.25 },
};

/** One of an arch's posts, square, in its own frame. */
const ARCH_POST_FOOTPRINT: Footprint = {
  x: ARCH_POST_METRES / 2,
  back: -ARCH_POST_METRES / 2,
  front: ARCH_POST_METRES / 2,
};

/**
 * Every piece of dressing of every station whose MIDDLE is between two
 * odometer readings, in order along the road. Half-open, as `billboards.ts`
 * §`billboardsAt` is, so two adjacent spans are a partition.
 *
 * ⚠️ **A station whole, or none of it.** A frame asks for its corridor's
 * span, and the decoration belt rebuilds its one mesh whenever the frame's
 * set of pieces changes (`three-renderer.ts` §`DecorationBelt`). Taken piece
 * by piece, a station came into a frame one row of flags at a time and left
 * it the same way: 70 rebuilds in 6 km of a straight road, each of the whole
 * belt. By its middle — its arch's place, and its last piece along the road —
 * a station is one rebuild as it comes into reach and one as it leaves. It
 * is whole on the frame's drawn ground when it arrives, because every piece
 * stands before its middle; and its flags are still held, behind the rider,
 * until its middle leaves the corridor's back edge.
 */
export function courseDressingAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  fromMetres: number,
  toMetres: number,
  land: LandClassMask = NO_LAND_CLASS,
): readonly DressingPiece[] {
  const grid = sceneryGrid(profile, SETTLEMENT_SPACING_METRES);
  const { span, shift, anchored } = grid;
  const sites = grid.count;
  if (!anchored && sites < 2) return [];
  // A station reaches its jitter plus its farthest flag back from its middle,
  // and is kept where no village or farmstead can be (`billboards.ts`' bound).
  // Its middle is at most its jitter from its boundary.
  const reach = FLAGS_FROM_METRES + (FLAGS_PER_SIDE.most - 1) * FLAG_SPACING_METRES;
  const jitter = Math.max(0, Math.min(STATION_JITTER_METRES, 0.3 * span - 120 - reach));
  const first = Math.floor((fromMetres - jitter + shift) / span);
  const last = Math.min(Math.ceil((toMetres + jitter + shift) / span), first + sites + 1);
  const found: DressingPiece[] = [];
  for (let boundary = first; boundary <= last; boundary += 1) {
    if (!profile.loop && !anchored && (boundary <= 0 || boundary >= sites)) continue;
    const wrapped = wrappedCell(grid, boundary);
    if (wrapped <= 0) continue;
    const hash = slotHash(seed, wrapped, DRESSING_KEY);
    if (uniformFrom(hash, STREAM_CHANCE) >= STATION_CHANCE) continue;
    const middle = boundary * span - shift + (2 * uniformFrom(hash, STREAM_JITTER) - 1) * jitter;
    if (middle < fromMetres || middle >= toMetres) continue;
    found.push(
      ...stationOnce(profile, origin, seed, land, boundary, () =>
        station(profile, origin, seed, land, middle, hash),
      ),
    );
  }
  return found.sort((one, other) => one.along - other.along);
}

/**
 * Every station already placed, by route, land and then origin, seed and
 * boundary: a station is a function of those alone, and a frame asks for the
 * same two or three on every tick, so each is placed once a ride.
 */
const placed = new WeakMap<
  RouteProfile,
  WeakMap<LandClassMask, Map<string, readonly DressingPiece[]>>
>();

function stationOnce(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
  boundary: number,
  place: () => readonly DressingPiece[],
): readonly DressingPiece[] {
  let byLand = placed.get(profile);
  if (byLand === undefined) {
    byLand = new WeakMap();
    placed.set(profile, byLand);
  }
  let stations = byLand.get(land);
  if (stations === undefined) {
    stations = new Map();
    byLand.set(land, stations);
  }
  const key = `${origin.latitude},${origin.longitude},${origin.elevation}|${seed}|${boundary}`;
  let pieces = stations.get(key);
  if (pieces === undefined) {
    pieces = place();
    stations.set(key, pieces);
  }
  return pieces;
}

/** One station's pieces, each where the rules leave it room. */
function station(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
  middle: number,
  hash: number,
): readonly DressingPiece[] {
  const palette = Math.floor(uniformFrom(hash, STREAM_PALETTE) * DRESSING_PALETTES.length);
  const flags =
    FLAGS_PER_SIDE.least +
    Math.floor(uniformFrom(hash, STREAM_FLAGS) * (FLAGS_PER_SIDE.most - FLAGS_PER_SIDE.least + 1));
  const farthest = middle - FLAGS_FROM_METRES - (flags - 1) * FLAG_SPACING_METRES;
  const near = structuresAt(
    profile,
    origin,
    seed,
    farthest - 60,
    middle + 60,
    { maxItems: Number.POSITIVE_INFINITY, riderMetres: middle, everyBoundary: true },
    undefined,
    land,
  );
  const context: StationContext = { profile, origin, seed, land, palette, near };
  const pieces: DressingPiece[] = [];
  const push = (piece: DressingPiece | undefined): void => {
    if (piece !== undefined) pieces.push(piece);
  };
  for (let rank = flags - 1; rank >= 0; rank -= 1) {
    const along = middle - FLAGS_FROM_METRES - rank * FLAG_SPACING_METRES;
    push(vergePiece(context, 'flag', along, 1, rank));
    push(vergePiece(context, 'flag', along, -1, rank));
  }
  push(vergePiece(context, 'banner', middle - BANNER_BEFORE_METRES, 1, 0));
  push(vergePiece(context, 'banner', middle - BANNER_BEFORE_METRES, -1, 0));
  if (uniformFrom(hash, STREAM_ARCH) < ARCH_CHANCE) push(archAt(context, middle));
  return pieces;
}

/** What every piece of one station is placed against. */
interface StationContext {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly seed: number;
  readonly land: LandClassMask;
  readonly palette: number;
  /** The structures about the station, every one, whatever a frame's budget. */
  readonly near: readonly {
    readonly kind: string;
    readonly x: number;
    readonly z: number;
    readonly rotation: number;
  }[];
}

/** A flag or a banner at one odometer reading on one verge, or none where the rules leave no room. */
function vergePiece(
  context: StationContext,
  kind: Exclude<DressingKind, 'arch'>,
  along: number,
  side: 1 | -1,
  rank: number,
): DressingPiece | undefined {
  const { profile, origin, seed, land } = context;
  const at = distanceOnRoute(profile, along);
  if (!gentle(profile, origin, at)) return undefined;
  const frame = drawnRoadFrame(profile, origin, at);
  if (frame === undefined) return undefined;
  const lateral = DRESSING_LATERAL_METRES * side;
  const x = frame.x + frame.normalX * lateral;
  const z = frame.z + frame.normalZ * lateral;
  // Facing the road: its face toward the centreline.
  const rotation = Math.atan2(-frame.normalX * side, -frame.normalZ * side);
  const placed = { x, z, rotation };
  if (!standsHere(context, at, lateral, placed, DRESSING_FOOTPRINTS[kind])) return undefined;
  return {
    kind,
    ...placed,
    y: terrainHeightAt(profile, origin, seed, at, lateral, land),
    along,
    side,
    height: kind === 'flag' ? FLAG_POLE_METRES : BANNER_PANEL.foot + BANNER_PANEL.high,
    palette: context.palette,
    rank,
  };
}

/** An arch over the road at one odometer reading, or none where the rules leave no room. */
function archAt(context: StationContext, along: number): DressingPiece | undefined {
  const { profile, origin, seed, land } = context;
  const at = distanceOnRoute(profile, along);
  if (!gentle(profile, origin, at)) return undefined;
  const frame = drawnRoadFrame(profile, origin, at);
  if (frame === undefined) return undefined;
  // Facing a rider riding at it: back along the road, `−(normalZ, −normalX)`,
  // so its own `x` runs along the road's normal and its posts stand either side.
  const rotation = Math.atan2(-frame.normalZ, frame.normalX);
  const feet: number[] = [];
  for (const side of [1, -1] as const) {
    const lateral = DRESSING_LATERAL_METRES * side;
    const post = {
      x: frame.x + frame.normalX * lateral,
      z: frame.z + frame.normalZ * lateral,
      rotation,
    };
    if (!standsHere(context, at, lateral, post, ARCH_POST_FOOTPRINT)) return undefined;
    feet.push(terrainHeightAt(profile, origin, seed, at, lateral, land));
  }
  // No other stretch of the road under the beam, its posts and their verges.
  const under = DRESSING_LATERAL_METRES + ARCH_POST_METRES + ROAD_WIDTH_METRES / 2;
  if (otherRoadWithin(drawnRoadPoints(profile, origin), frame.x, frame.z, under, at, 2 * under)) {
    return undefined;
  }
  const road = terrainHeightAt(profile, origin, seed, at, 0, land);
  const y = Math.min(...feet) - ARCH_SINK_METRES;
  return {
    kind: 'arch',
    x: frame.x,
    y,
    z: frame.z,
    rotation,
    along,
    side: 0,
    height: road + ARCH_CLEAR_METRES + ARCH_BEAM_METRES - y,
    palette: context.palette,
    rank: 0,
  };
}

/** Whether the road at `at` turns slowly enough to dress: never a tight bend. */
function gentle(profile: RouteProfile, origin: CorridorOrigin, at: number): boolean {
  const turn = turnAt(profile, origin, at);
  return turn !== undefined && Math.abs(turn) <= TIGHT_BEND_RADIANS_PER_METRE;
}

/** Whether a footprint at `placed` keeps off the road, the water, built-up land and every structure. */
function standsHere(
  context: StationContext,
  at: number,
  lateral: number,
  placed: { readonly x: number; readonly z: number; readonly rotation: number },
  footprint: Footprint,
): boolean {
  const { profile, origin, seed, land } = context;
  if (nothingGrowsAt(land, placed.x, placed.z)) return false;
  if (inWater(waterways(profile, seed, land), profile, at, lateral)) return false;
  if (footprintClearance(profile, origin, placed, footprint) < ROAD_CLEARANCE_METRES) return false;
  return !context.near.some((item) =>
    footprintsMeet(
      placed,
      footprint,
      item,
      STRUCTURE_FOOTPRINTS[item.kind as keyof typeof STRUCTURE_FOOTPRINTS],
      STRUCTURE_MARGIN_METRES,
    ),
  );
}

/**
 * The pieces one frame carries — the nearest to the rider first, and never
 * more than {@link DRESSING_PER_FRAME}, in order along the road.
 */
export function nearestDressing(
  pieces: readonly DressingPiece[],
  riderMetres: number,
): readonly DressingPiece[] {
  if (pieces.length <= DRESSING_PER_FRAME) return pieces;
  return pieces
    .slice()
    .sort((one, other) => Math.abs(one.along - riderMetres) - Math.abs(other.along - riderMetres))
    .slice(0, DRESSING_PER_FRAME)
    .sort((one, other) => one.along - other.along);
}

/**
 * `pieces`, less every one a frame's own scenery leaves no room for: on a
 * side road in view, on a mapped building or its driveway or apron, within
 * {@link SIGN_MARGIN_METRES} of a road sign's post, or meeting a billboard's
 * footprint. An arch is measured by its posts.
 *
 * ⚠️ **On the building too, not its driveway alone** (`onDriveway`'s last
 * argument): the land-class check in {@link courseDressingAt} keeps a piece
 * off land the map marks as built-up, and a mapped house often has no such
 * land drawn round it. Without this a flag stood inside a house whose wall is
 * within {@link DRESSING_LATERAL_METRES} of the road.
 */
export function dressingClearOf(
  pieces: readonly DressingPiece[],
  sideRoads: readonly SideRoad[],
  clearance: SideRoadClearance,
  buildings: MappedBuildings | undefined,
  signs: readonly RoadSign[],
  boards: readonly { readonly x: number; readonly z: number; readonly rotation: number }[],
  boardFootprint: Footprint,
): readonly DressingPiece[] {
  if (pieces.length === 0) return pieces;
  const kept = pieces.filter((piece) =>
    footingsOf(piece).every(
      ({ at, footprint }) =>
        boardsClearOfSideRoads([at], sideRoads, footprint, clearance).length === 1 &&
        (buildings === undefined ||
          buildings.plans.length === 0 ||
          !onDriveway(buildings, at, footprint, STRUCTURE_MARGIN_METRES, true)) &&
        signs.every((sign) => Math.hypot(sign.x - at.x, sign.z - at.z) >= SIGN_MARGIN_METRES) &&
        boards.every((board) => !footprintsMeet(at, footprint, board, boardFootprint, 0)),
    ),
  );
  return kept.length === pieces.length ? pieces : kept;
}

/** A point: what a marker post is measured as. */
const POINT_FOOTPRINT: Footprint = { x: 0, back: 0, front: 0 };

/**
 * `items`, less every one standing within {@link MARKER_POST_MARGIN_METRES}
 * of a piece's footprint — the roadside's marker posts, which give way to
 * the dressing and not the other way round: a post is drawn 150 m ahead and
 * a station from the corridor's far edge, so a post that gave way is never
 * drawn at all, where a piece that gave way would be drawn and then go. The
 * same array where none is dropped.
 */
export function clearOfDressing<T extends { readonly x: number; readonly z: number }>(
  items: readonly T[],
  pieces: readonly DressingPiece[],
): readonly T[] {
  if (items.length === 0 || pieces.length === 0) return items;
  const footings = pieces.flatMap(footingsOf);
  const kept = items.filter((item) =>
    footings.every(
      ({ at, footprint }) =>
        !footprintsMeet(
          at,
          footprint,
          { x: item.x, z: item.z, rotation: 0 },
          POINT_FOOTPRINT,
          MARKER_POST_MARGIN_METRES,
        ),
    ),
  );
  return kept.length === items.length ? items : kept;
}

/** Where a piece meets the ground: a verge piece's footprint, or an arch's two posts. */
function footingsOf(piece: DressingPiece): readonly {
  readonly at: { readonly x: number; readonly z: number; readonly rotation: number };
  readonly footprint: Footprint;
}[] {
  if (piece.kind !== 'arch') return [{ at: piece, footprint: DRESSING_FOOTPRINTS[piece.kind] }];
  // The arch's own `x` is `(cos, −sin)` of its yaw.
  const cos = Math.cos(piece.rotation);
  const sin = Math.sin(piece.rotation);
  return [1, -1].map((side) => ({
    at: {
      x: piece.x + side * DRESSING_LATERAL_METRES * cos,
      z: piece.z - side * DRESSING_LATERAL_METRES * sin,
      rotation: piece.rotation,
    },
    footprint: ARCH_POST_FOOTPRINT,
  }));
}

/**
 * A piece's boxes, in its own frame — `+z` its face, `y` up from its foot —
 * in the shape `decorations.ts` §`DecorationPart` gives the decoration belt.
 * Nothing glows: the dressing is cloth and paint.
 */
export function dressingParts(piece: DressingPiece): readonly DecorationPart[] {
  const palette = DRESSING_PALETTES.at(piece.palette) ?? FIRST_PALETTE;
  switch (piece.kind) {
    case 'arch':
      return archParts(piece.height, palette);
    case 'banner':
      return bannerParts(palette);
    case 'flag':
      return flagParts(piece.rank, palette);
  }
}

/**
 * ⚠️ **No two parts of a piece share a face** — `course-dressing.test.ts`
 * §"shares no face". Two boxes of different colours with a face in the same
 * plane are drawn at the same depth, and which one a pixel takes changes with
 * the camera: a shimmer on a moving ride. So an arch's posts stop under its
 * beam, a banner's posts stand a little over its panel, and its trim is a
 * little wider than the cloth it lies on.
 */
function archParts(height: number, palette: DressingPalette): readonly DecorationPart[] {
  const across = 2 * DRESSING_LATERAL_METRES;
  const beamMiddle = height - ARCH_BEAM_METRES / 2;
  const cloth = { size: [across - ARCH_POST_METRES, ARCH_BEAM_METRES * 0.6, 0.06] as const };
  const under = height - ARCH_BEAM_METRES;
  return [
    post(-DRESSING_LATERAL_METRES, under, palette.post),
    post(DRESSING_LATERAL_METRES, under, palette.post),
    {
      size: [across + ARCH_POST_METRES, ARCH_BEAM_METRES, 0.5],
      at: [0, beamMiddle, 0],
      colour: palette.cloth,
      glows: false,
    },
    // Its trim, a band across both faces.
    { size: cloth.size, at: [0, beamMiddle, 0.28], colour: palette.trim, glows: false },
    { size: cloth.size, at: [0, beamMiddle, -0.28], colour: palette.trim, glows: false },
  ];
}

function post(x: number, height: number, colour: number): DecorationPart {
  return {
    size: [ARCH_POST_METRES, height, ARCH_POST_METRES],
    at: [x, height / 2, 0],
    colour,
    glows: false,
  };
}

function bannerParts(palette: DressingPalette): readonly DecorationPart[] {
  // Its posts 4 cm over its panel's top.
  const top = BANNER_PANEL.foot + BANNER_PANEL.high + 0.04;
  const half = BANNER_PANEL.wide / 2 - 0.05;
  return [
    { size: [0.08, top, 0.08], at: [-half, top / 2, 0], colour: palette.post, glows: false },
    { size: [0.08, top, 0.08], at: [half, top / 2, 0], colour: palette.post, glows: false },
    {
      size: [BANNER_PANEL.wide, BANNER_PANEL.high, 0.04],
      at: [0, BANNER_PANEL.foot + BANNER_PANEL.high / 2, 0.05],
      colour: palette.cloth,
      glows: false,
    },
    {
      size: [BANNER_PANEL.wide + 0.02, BANNER_PANEL.high * 0.22, 0.05],
      at: [0, BANNER_PANEL.foot + BANNER_PANEL.high * 0.7, 0.06],
      colour: palette.trim,
      glows: false,
    },
  ];
}

function flagParts(rank: number, palette: DressingPalette): readonly DecorationPart[] {
  // Every other flag of an avenue in the trim colour, so a row reads as a row.
  const colour = rank % 2 === 0 ? palette.cloth : palette.trim;
  return [
    { size: [0.4, 0.12, 0.4], at: [0, 0.06, 0], colour: palette.post, glows: false },
    {
      size: [0.07, FLAG_POLE_METRES, 0.07],
      at: [0, FLAG_POLE_METRES / 2, 0],
      colour: palette.post,
      glows: false,
      shape: 'stalk',
    },
    {
      size: [FLAG_CLOTH.wide, FLAG_CLOTH.long, 0.04],
      at: [FLAG_CLOTH.wide / 2 + 0.04, FLAG_POLE_METRES - FLAG_CLOTH.long / 2 - 0.1, 0],
      colour,
      glows: false,
    },
  ];
}
