// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What joins the ridden road where a bridge's wall would stand** — #4821.
 *
 * The owner rode past a side street on 2026-12-24 whose mouth was walled off:
 * a parapet with its coping ran along the road's edge straight across it. Every
 * wall the ridden road carries — a mapped bridge's (`mapped-spans.ts`), a
 * stream's or a river's deck's (`waterways.ts` §`deckPieces`) and an
 * underpass's (`overpasses.ts`) — was laid from the road alone, and nothing
 * asked what met it there, as the verge's other furniture does.
 *
 * {@link wallGaps} finds the stretches to leave open, each side apart:
 *
 * - **a side road's mouth**, at the width it is drawn: read off the triangles
 *   of its mesh and not off its segments and half-widths, which begin at the
 *   road's edge and leave out a slanting street's far corner. The frame's mapped
 *   and village junctions, tracks, turned junctions, turning places and ways
 *   out, and a railway at a level crossing;
 * - **a footway** that comes to the road's edge, and a mapped crossing;
 * - **a mapped building's driveway or apron** (`mapped-buildings.ts`
 *   §`onDriveway`).
 *
 * Each is {@link MOUTH_CORNER_METRES} wider than what joins, so the wall's
 * square end stands clear of the corner, and a length of wall under
 * {@link WALL_LEAST_METRES} left between two openings, or between one and the
 * bridge's end, is open too.
 *
 * ⚠️ **What passes over or under the bridge opens nothing.** An overpass's
 * road is not handed in (`scene.ts`), a railway is read only at its level
 * crossings, and a street, track or path on the ground that passes under the
 * ridden road's own mapped bridge is no junction to begin with
 * (`street-grades.ts` §`clearRunsUnderRiddenBridge`).
 *
 * ⚠️ **A street that only comes near the road opens nothing** either: the
 * frame's nearby streets (`nearby-streets.ts`) are not handed in. They stop at
 * the verge, outside the wall, and one that runs beside a bridge would have
 * taken the whole of its wall.
 *
 * Each side road is read once, and each block of road once for what never
 * changes along it; a frame with no wall in view reads nothing. Pure, and
 * names no rendering library.
 */

import { distanceOnRoute, type RouteProfile } from '@onyourleft/domain';

import { JUNCTION_TOLERANCE_METRES, resampled, type SideRoad } from './cross-streets';
import { isFootway } from './footways';
import { FOOTWAY_SURFACE_WIDTHS, ZEBRA_LENGTH_METRES, zebraAlongs } from './footway-surfaces';
import { onDriveway, type MappedBuildings } from './mapped-buildings';
import { nearestOnDrawnRoad, passesOnDrawnRoad } from './road-grid';
import { clearRunsUnderRiddenBridge } from './street-grades';
import { drawnRoadFrame, ROAD_WIDTH_METRES, type CorridorOrigin } from './terrain';
import {
  joined,
  NO_WALL_GAPS,
  outside,
  type WallGaps,
  type WallSide,
  type WallStretch,
} from './wall-gaps';
import { COPING_OVERHANG_METRES, PARAPET_THICKNESS_METRES } from './waterways';
import type { WorldCorridor } from './world-data/corridor';

/** How far past the edge of what joins the road a wall ends, in metres: **1**. */
export const MOUTH_CORNER_METRES = 1;

/** The shortest wall left standing beside an opening, in metres: **4**, one piece of a stream's bridge. */
export const WALL_LEAST_METRES = 4;

/** A wall's two faces, from the road's middle: its road face and its coping's outer edge. */
const WALL_INNER_METRES = ROAD_WIDTH_METRES / 2;
const WALL_OUTER_METRES = WALL_INNER_METRES + PARAPET_THICKNESS_METRES + COPING_OVERHANG_METRES;
const WALL_MIDDLE_METRES = (WALL_INNER_METRES + WALL_OUTER_METRES) / 2;

/** The lines along the wall a side road's surface is looked for on. */
const WALL_LINES: readonly number[] = [WALL_INNER_METRES, WALL_MIDDLE_METRES, WALL_OUTER_METRES];

/**
 * How far in under a wall's road face a surface must reach somewhere to be a
 * mouth, in metres: **0.01**. A turned junction's surface
 * (`junction-surface.ts`) runs along the road's own edge on the side no street
 * leaves by. The wall stands on that edge, and the two only touch.
 */
const WALL_TOUCH_METRES = 0.01;

/** {@link WALL_LINES}, the first past a touch: a stretch covered on none of them is no mouth. */
const WALL_LINES_INSIDE: readonly number[] = [
  WALL_INNER_METRES + WALL_TOUCH_METRES,
  WALL_MIDDLE_METRES,
  WALL_OUTER_METRES,
];

/** How far apart a side road's mouth is read along the road, in metres. */
const MOUTH_STEP_METRES = 0.25;

/** How far apart a wall is read for the driveways it crosses, in metres. */
const DRIVEWAY_STEP_METRES = 0.5;

/** How far from the wall's road a side road's vertex is read, and how far along it either way, in metres. */
const SURFACE_REACH_METRES = 8;

/** The least a footway turns from the road's heading to join it and not run beside it: the sine of 30°. */
const FOOTWAY_JOINS_SINE = 0.5;

/** The widest footway drawn: which it is turns on the land at its middle, which is not read here. */
const FOOTWAY_HALF_METRES = Math.max(...Object.values(FOOTWAY_SURFACE_WIDTHS)) / 2;

/** How far from a level crossing's own distance its track's mouth may be, in metres. */
const CROSSING_REACH_METRES = 5;

/** The most metres of footway read beside one stretch of wall. */
const FOOTWAY_READ_METRES = 5_000;

/** How long a block of the road is that one map's fixed openings are found for at once, in metres. */
const BLOCK_METRES = 128;

/** The most blocks kept: a view is a handful. */
const BLOCKS_KEPT = 64;

/** The most laps of a loop one mouth is read on in one view. */
const MOST_LAPS = 64;

const SIDES: readonly WallSide[] = [1, -1];

/** What {@link wallGaps} reads. */
export interface WallSite {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  /** The side roads that join the ridden road: never one that passes over it. */
  readonly sideRoads: readonly SideRoad[];
  /** The frame's railway, and the route distances it crosses the road at grade at. */
  readonly railway?: { readonly track: readonly SideRoad[]; readonly crossings: readonly number[] };
  /** The map the footways are read from. Absent where the frame draws none. */
  readonly corridor?: WorldCorridor | undefined;
  readonly buildings?: MappedBuildings | undefined;
}

/** An opening on one side, in route distance: it may run past either end of a loop. */
interface Mouth extends WallStretch {
  readonly side: WallSide;
}

const mouthsFound = new WeakMap<
  SideRoad,
  { readonly profile: RouteProfile; readonly mouths: readonly Mouth[] }
>();

/**
 * Where `road`, as it is drawn, crosses the line a wall stands on along
 * `profile`'s drawn road — each side, on every pass of it. Read once a road.
 */
function mouthsOf(road: SideRoad, profile: RouteProfile, origin: CorridorOrigin): readonly Mouth[] {
  const known = mouthsFound.get(road);
  if (known?.profile === profile) return known.mouths;
  const { positions, indices } = road.mesh;
  const beside: WallStretch[] = [];
  for (let at = 0; at + 2 < positions.length; at += 3) {
    const x = positions[at] as number;
    const z = positions[at + 2] as number;
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    for (const { along } of passesOnDrawnRoad(profile, origin, x, z, SURFACE_REACH_METRES)) {
      beside.push({ from: along - SURFACE_REACH_METRES, to: along + SURFACE_REACH_METRES });
    }
  }
  const mouths: Mouth[] = [];
  for (const { from, to } of joined(beside)) {
    for (const side of SIDES) {
      const open: WallStretch[] = [];
      const inside: number[] = [];
      for (let along = from; along <= to; along += MOUTH_STEP_METRES) {
        const at = frameAt(profile, origin, along);
        if (at === undefined) continue;
        const covers = (lateral: number): boolean =>
          coversPoint(
            positions,
            indices,
            at.x + at.normalX * lateral * side,
            at.z + at.normalZ * lateral * side,
          );
        if (!WALL_LINES.some(covers)) continue;
        open.push({ from: along - MOUTH_STEP_METRES, to: along + MOUTH_STEP_METRES });
        if (WALL_LINES_INSIDE.some(covers)) inside.push(along);
      }
      for (const run of joined(open)) {
        if (!inside.some((along) => along > run.from && along < run.to)) continue;
        mouths.push({
          side,
          from: run.from - MOUTH_CORNER_METRES,
          to: run.to + MOUTH_CORNER_METRES,
        });
      }
    }
  }
  mouthsFound.set(road, { profile, mouths });
  return mouths;
}

type RoadFrame = NonNullable<ReturnType<typeof drawnRoadFrame>>;

/** The drawn road at a distance that may be past a loop's ends; none past a line's. */
function frameAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  along: number,
): RoadFrame | undefined {
  if (!profile.loop && (along < 0 || along > profile.totalDistance)) return undefined;
  return drawnRoadFrame(profile, origin, distanceOnRoute(profile, along));
}

/** Whether `(x, z)` is over one of a mesh's triangles, in plan: an upright skirt covers nothing. */
function coversPoint(positions: Float32Array, indices: Uint32Array, x: number, z: number): boolean {
  for (let at = 0; at + 2 < indices.length; at += 3) {
    const a = (indices[at] as number) * 3;
    const b = (indices[at + 1] as number) * 3;
    const c = (indices[at + 2] as number) * 3;
    const ax = (positions[a] as number) - x;
    const bx = (positions[b] as number) - x;
    const cx = (positions[c] as number) - x;
    if ((ax > 0 && bx > 0 && cx > 0) || (ax < 0 && bx < 0 && cx < 0)) continue;
    const az = (positions[a + 2] as number) - z;
    const bz = (positions[b + 2] as number) - z;
    const cz = (positions[c + 2] as number) - z;
    if ((az > 0 && bz > 0 && cz > 0) || (az < 0 && bz < 0 && cz < 0)) continue;
    // Which side of each edge the point is on, as twice the area it makes with it.
    const ab = ax * bz - bx * az;
    const bc = bx * cz - cx * bz;
    const ca = cx * az - ax * cz;
    if (Math.abs(ab + bc + ca) < 1e-6) continue;
    if ((ab >= 0 && bc >= 0 && ca >= 0) || (ab <= 0 && bc <= 0 && ca <= 0)) return true;
  }
  return false;
}

const crossingsOf = new WeakMap<
  WorldCorridor,
  { readonly profile: RouteProfile; readonly alongs: readonly number[] }
>();

/** The route distances `corridor`'s mapped crossings cross the road at, read once. */
function crossingAlongs(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
): readonly number[] {
  const known = crossingsOf.get(corridor);
  if (known?.profile === profile) return known.alongs;
  const alongs = zebraAlongs(corridor.paths, profile, origin);
  crossingsOf.set(corridor, { profile, alongs });
  return alongs;
}

/** Where `corridor`'s footways come to the road between the box's sides, in route distance. */
function footwayMouths(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  box: { minX: number; maxX: number; minZ: number; maxZ: number },
): Mouth[] {
  const mouths: Mouth[] = [];
  const half = FOOTWAY_HALF_METRES + MOUTH_CORNER_METRES;
  const budget = { metres: FOOTWAY_READ_METRES };
  for (const path of corridor.paths) {
    if (!isFootway(path) || path.kindDetail === 'crossing' || !meetsBox(path.line, box)) continue;
    const points = resampled(path.line, budget, {
      near: (minX, maxX, minZ, maxZ) =>
        maxX >= box.minX && minX <= box.maxX && maxZ >= box.minZ && minZ <= box.maxZ,
    });
    const count = points.length / 2;
    const near = Array.from({ length: count }, (_, index) => {
      const x = points[index * 2] as number;
      const z = points[index * 2 + 1] as number;
      return corridor.covered(x, z)
        ? nearestOnDrawnRoad(profile, origin, x, z, JUNCTION_TOLERANCE_METRES)
        : undefined;
    });
    const on = Uint8Array.from(near, (each) => (each === undefined ? 0 : 1));
    clearRunsUnderRiddenBridge(
      corridor,
      profile,
      origin,
      path.line,
      points,
      on,
      JUNCTION_TOLERANCE_METRES,
    );
    for (let index = 0; index < count; index += 1) {
      const a = near[index];
      if (on[index] !== 1 || a === undefined) continue;
      const b = near[index + 1];
      if (on[index + 1] !== 1 || b === undefined) continue;
      const across = b.lateral - a.lateral;
      const onward = b.along - a.along;
      const length = Math.hypot(across, onward);
      // Two passes of the road, or a footway along it: no place where one joins it.
      if (Math.abs(onward) > JUNCTION_TOLERANCE_METRES) continue;
      if (!(Math.abs(across) >= FOOTWAY_JOINS_SINE * length) || !(length > 0)) continue;
      for (const side of SIDES) {
        const wall = WALL_MIDDLE_METRES * side;
        if (a.lateral < wall === b.lateral < wall) continue;
        const along = a.along + (onward * (wall - a.lateral)) / across;
        // Its width square to its own line, and how far it moves along across the wall's thickness.
        const reach =
          (half * length + (Math.abs(onward) * (WALL_OUTER_METRES - WALL_INNER_METRES)) / 2) /
          Math.abs(across);
        mouths.push({ side, from: along - reach, to: along + reach });
      }
      // One that ends up against the wall's outer face, short of its middle.
      for (const end of [index === 0 ? a : undefined, index + 2 === count ? b : undefined]) {
        if (end === undefined || end.distance <= WALL_MIDDLE_METRES) continue;
        if (end.distance > WALL_OUTER_METRES + FOOTWAY_HALF_METRES) continue;
        const side = end.lateral >= 0 ? 1 : -1;
        mouths.push({ side, from: end.along - half, to: end.along + half });
      }
    }
  }
  return mouths;
}

/** Whether any segment of `line` comes into `box`. */
function meetsBox(
  line: Float32Array,
  box: { minX: number; maxX: number; minZ: number; maxZ: number },
): boolean {
  for (let at = 0; at + 3 < line.length; at += 2) {
    const ax = line[at] as number;
    const az = line[at + 1] as number;
    const bx = line[at + 2] as number;
    const bz = line[at + 3] as number;
    if (
      Math.max(ax, bx) >= box.minX &&
      Math.min(ax, bx) <= box.maxX &&
      Math.max(az, bz) >= box.minZ &&
      Math.min(az, bz) <= box.maxZ
    ) {
      return true;
    }
  }
  return false;
}

/** The openings no frame changes, a block of the odometer at a time, for one map. */
interface FixedOpenings {
  readonly corridor: WorldCorridor | undefined;
  readonly buildings: MappedBuildings | undefined;
  readonly byBlock: Map<number, readonly Mouth[]>;
}

const fixedFound = new WeakMap<RouteProfile, FixedOpenings>();

/** The footways and driveways that open a wall along `block`, in odometer readings: found once a block. */
function fixedMouths(
  site: Omit<WallSite, 'sideRoads' | 'railway'>,
  block: number,
): readonly Mouth[] {
  const { profile, origin, corridor, buildings } = site;
  if (corridor === undefined && buildings === undefined) return NO_MOUTHS;
  const held = fixedFound.get(profile);
  const fixed =
    held !== undefined && held.corridor === corridor && held.buildings === buildings
      ? held
      : { corridor, buildings, byBlock: new Map<number, readonly Mouth[]>() };
  if (fixed !== held) fixedFound.set(profile, fixed);
  const known = fixed.byBlock.get(block);
  if (known !== undefined) return known;
  if (fixed.byBlock.size >= BLOCKS_KEPT) fixed.byBlock.clear();
  const mouths: Mouth[] = [];
  const box = {
    minX: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    minZ: Number.POSITIVE_INFINITY,
    maxZ: Number.NEGATIVE_INFINITY,
  };
  const stretch = { from: block * BLOCK_METRES, to: (block + 1) * BLOCK_METRES };
  const by = DRIVEWAY_STEP_METRES;
  for (let along = stretch.from; along <= stretch.to; along += by) {
    const at = frameAt(profile, origin, along);
    if (at === undefined) continue;
    box.minX = Math.min(box.minX, at.x - JUNCTION_TOLERANCE_METRES);
    box.maxX = Math.max(box.maxX, at.x + JUNCTION_TOLERANCE_METRES);
    box.minZ = Math.min(box.minZ, at.z - JUNCTION_TOLERANCE_METRES);
    box.maxZ = Math.max(box.maxZ, at.z + JUNCTION_TOLERANCE_METRES);
    if (buildings === undefined) continue;
    for (const side of SIDES) {
      const spot = {
        x: at.x + at.normalX * WALL_MIDDLE_METRES * side,
        z: at.z + at.normalZ * WALL_MIDDLE_METRES * side,
        rotation: 0,
      };
      if (onDriveway(buildings, spot, A_POINT, MOUTH_CORNER_METRES)) {
        mouths.push({ side, from: along - by, to: along + by });
      }
    }
  }
  if (corridor !== undefined && corridor.paths.length > 0) {
    const half = ZEBRA_LENGTH_METRES / 2 + MOUTH_CORNER_METRES;
    const across = crossingAlongs(corridor, profile, origin).flatMap((along) =>
      SIDES.map((side) => ({ side, from: along - half, to: along + half })),
    );
    for (const mouth of [...footwayMouths(corridor, profile, origin, box), ...across]) {
      mouths.push(...onOdometer(profile, mouth, stretch));
    }
  }
  fixed.byBlock.set(block, mouths);
  return mouths;
}

const NO_MOUTHS: readonly Mouth[] = [];

/**
 * Whether a footway, a mapped crossing or a mapped building's driveway comes
 * to the road's edge at the odometer reading `along` on `side`: the very
 * openings {@link wallGaps} leaves for them, on a bridge or off one — #4832.
 * `roadside-safety.ts` ends a guard rail by it, so that no rail stands across
 * the opening a wall has left, nor across a path that meets the open road.
 */
export function somethingJoinsAt(
  site: Omit<WallSite, 'sideRoads' | 'railway'>,
  along: number,
  side: WallSide,
): boolean {
  return fixedMouths(site, Math.floor(along / BLOCK_METRES)).some(
    (mouth) => mouth.side === side && along >= mouth.from && along <= mouth.to,
  );
}

/** What a point is measured as. */
const A_POINT = { x: 0, back: 0, front: 0 };

/** `mouth`, given in route distance, wherever it meets `stretch` on the odometer: once a lap. */
function onOdometer(profile: RouteProfile, mouth: Mouth, stretch: WallStretch): readonly Mouth[] {
  const total: number = profile.totalDistance;
  if (!profile.loop || !(total > 0)) {
    return mouth.to > stretch.from && mouth.from < stretch.to ? [mouth] : [];
  }
  const found: Mouth[] = [];
  const first = Math.floor((stretch.from - mouth.to) / total) + 1;
  // Bounded: a hostile file's loop a few metres round is on a view hundreds of times.
  for (let lap = first; lap < first + MOST_LAPS; lap += 1) {
    const from = mouth.from + lap * total;
    if (from >= stretch.to) break;
    found.push({ side: mouth.side, from, to: mouth.to + lap * total });
  }
  return found;
}

/**
 * Where the walls along `walls` (odometer readings, in any order; two that
 * meet are one wall) are open, in the part of the road from `view.from` to
 * `view.to`. {@link NO_WALL_GAPS} itself where nothing joins the road there.
 * @see the header
 */
export function wallGaps(
  walls: readonly WallStretch[],
  view: WallStretch,
  site: WallSite,
): WallGaps {
  const { profile, origin } = site;
  const whole = joined(walls.filter((wall) => wall.to > view.from && wall.from < view.to));
  if (whole.length === 0) return NO_WALL_GAPS;
  // A mapped bridge is followed for kilometres past the view, and round a loop for laps.
  const seen = whole.map(({ from, to }) => ({
    from: Math.max(from, view.from),
    to: Math.min(to, view.to),
  }));
  const found: Mouth[] = [];
  const mouthsIn = (road: SideRoad): readonly Mouth[] =>
    mouthsOf(road, profile, origin).flatMap((mouth) =>
      seen.flatMap((stretch) => onOdometer(profile, mouth, stretch)),
    );
  for (const road of site.sideRoads) found.push(...mouthsIn(road));
  const { railway } = site;
  if (railway !== undefined && railway.crossings.length > 0) {
    // Only where it crosses at grade: a line under the bridge, or on one over
    // the road, comes to the road's edge as one that crosses it does.
    const level = railway.crossings.flatMap((along) =>
      seen.flatMap((stretch) =>
        onOdometer(
          profile,
          { side: 1, from: along - CROSSING_REACH_METRES, to: along + CROSSING_REACH_METRES },
          stretch,
        ),
      ),
    );
    for (const track of level.length === 0 ? [] : railway.track) {
      found.push(
        ...mouthsIn(track).filter((mouth) =>
          level.some((at) => at.to >= mouth.from && at.from <= mouth.to),
        ),
      );
    }
  }
  for (const { from, to } of seen) {
    for (let block = Math.floor(from / BLOCK_METRES); block * BLOCK_METRES < to; block += 1) {
      found.push(...fixedMouths(site, block));
    }
  }
  if (found.length === 0) return NO_WALL_GAPS;
  return { right: openOn(whole, found, 1), left: openOn(whole, found, -1) };
}

/** One side's openings, and every length of wall under {@link WALL_LEAST_METRES} they leave. */
function openOn(
  stretches: readonly WallStretch[],
  found: readonly Mouth[],
  side: WallSide,
): readonly WallStretch[] {
  const open = joined(
    found.filter((mouth) => mouth.side === side).map(({ from, to }) => ({ from, to })),
  );
  if (open.length === 0) return NO_STRETCHES;
  const stubs = stretches.flatMap((stretch) => {
    const left = outside(open, stretch.from, stretch.to);
    // A wall nothing opens stands however short it is.
    if (left.length === 1 && left[0]?.from === stretch.from && left[0].to === stretch.to) return [];
    return left.filter((each) => each.to - each.from < WALL_LEAST_METRES);
  });
  return stubs.length === 0 ? open : joined([...open, ...stubs]);
}

const NO_STRETCHES: readonly WallStretch[] = [];
