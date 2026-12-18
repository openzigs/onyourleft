// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The mapped bridges and tunnels an open-world ride is on** — #3105 — **and
 * the mapped bridges a route ride is on** — #4451.
 *
 * The street graph has always known a bridge from the street beneath it
 * (`packages/map-features` §`street-graph.ts`: a bridge's inner vertices snap
 * to nothing), so the route cannot turn off one. The drawing did not: the
 * ridden road over a mapped bridge was the road on the ground, and a side
 * street's bridge was not drawn at all (`nearby-streets.ts` left every bridge
 * to `overpasses.ts`, which draws the ones that cross the route). The owner
 * crossed a real river on a long bridge on 2026-11-23 and saw flat road over
 * grass.
 *
 * Three things, all in `three-renderer.ts` §`BridgeBelt`'s boxes, so no new
 * mesh and no draw call of their own:
 *
 * - **The ridden road's bridge** ({@link riddenSpans}, {@link riddenSpanParts}):
 *   the stretches of the view that lie along a street the map grades `bridge`
 *   carry the stream bridges' own parapets and copings (`waterways.ts`
 *   §`deckPieces`, #459) for the whole mapped span. Where the span is over
 *   real water, `waterways.ts` §`waterUnderRoad` has already made it a
 *   crossing at the water's width, with its slab, abutments and approaches,
 *   and the channel cut under it; this file adds the parapets over the rest.
 * - **The ridden road's tunnel**: a portal at each mouth of a stretch the map
 *   grades `tunnel` — two jambs and a lintel in the overpasses' concrete.
 *   ⚠️ No hill is drawn over it: an open-world ride is flat until #2899, and
 *   `waterways.ts` says why a tunnel's ground cannot be invented.
 * - **A side street's bridge** ({@link sideDeckParts}): `nearby-streets.ts`
 *   draws its road as a deck at the road's level, and this stands a parapet
 *   along each edge of it.
 *
 * ⚠️ **The deck is the road, at the road's level** (the issue's "flat until
 * #2899"): nothing here reads or writes a profile, so the grade a trainer is
 * sent on a bridge is the route's own, as `waterways.ts` holds for a stream's.
 *
 * ## How a span is found
 *
 * By geometry, from `WorldCorridor.streets`, never from the graph: the view
 * is a profile and carries no street ids, and the scene is handed the
 * corridor already. The drawn road is stepped every
 * {@link SPAN_SAMPLE_METRES}; a step is on a bridge (or in a tunnel) when a
 * segment of a street so graded passes within {@link SPAN_TOLERANCE_METRES}
 * of it, running within {@link SPAN_PARALLEL_COSINE} of the road's own
 * direction. The direction test is what keeps an overpass that crosses the
 * road from being read as the road's own bridge. Cached per corridor and
 * view, as `nearby-streets.ts` §`nearbyStreets` is.
 *
 * ⚠️ **A route ride draws its mapped bridges' parapets and nothing else of
 * this** — #4451 ({@link routeBridgeSpans}; `scene.ts` asks which by whether
 * the profile is anchored). Its ground is laid from the route's own heights,
 * so the parapets stand on the road's edge at those heights, with the ground
 * beside them: no slab, no portal at a tunnel, no side street's deck, and no
 * crossing widened to the map's water. Until then a route's road over a mapped
 * bridge was plain road on the ground.
 *
 * ⚠️ **A piece is cut shorter on a bend, and its wall carried into the
 * ground** — #4451, on every view: {@link SPAN_BOW_METRES},
 * {@link SPAN_FOOT_METRES}. And `scene.ts` hands the spans to
 * `roadside-safety.ts` with the streams' decks ({@link withSpanParapets}), so
 * a guard rail ends at a span's parapet and no marker post stands along it.
 *
 * Pure, and names no rendering library.
 */

import { distanceOnRoute, elevationAt, type RouteProfile } from '@onyourleft/domain';
import type { StreetGrade } from '@onyourleft/map-features';

import type { SideRoad } from './cross-streets';
import type { ParapetSpan } from './roadside-safety';
import {
  ROAD_WIDTH_METRES,
  drawnRoadFrame,
  drawnRoadPosition,
  type CorridorOrigin,
  type CorridorPoint,
  type RoadCorridor,
} from './terrain';
import {
  BRIDGE_PIECE_METRES,
  PARAPET_HEIGHT_METRES,
  PARAPET_THICKNESS_METRES,
  bridgeSpans,
  deckPieces,
  type BridgePart,
  type Waterways,
} from './waterways';
import type { WorldCorridor } from './world-data/corridor';

/** The step the drawn road is tested at, in metres: **5**. */
export const SPAN_SAMPLE_METRES = 5;

/** The most steps of the drawn road one view is tested at, whatever its length. */
export const SPAN_SAMPLE_LIMIT = 4_096;

/**
 * How near the drawn road a graded street's segment must pass, in metres:
 * **4**. The road is drawn as the mean of the route over 10 m either side
 * (`terrain.ts`, #543), so through a bend it runs a metre or two inside the
 * mapped line; half a carriageway and a little covers that, and is nearer
 * than the next carriageway of a dual road.
 */
export const SPAN_TOLERANCE_METRES = 4;

/** How near parallel to the road the segment must run: within **30°**, as a cosine. */
export const SPAN_PARALLEL_COSINE = Math.cos(Math.PI / 6);

/** The shortest stretch that is a span, in metres: **8**. Less is a stray vertex. */
export const SPAN_MIN_METRES = 8;

/** The longest gap between two stretches of one span, in metres: **10**, two steps. */
export const SPAN_GAP_METRES = 10;

/**
 * The most graded segments one corridor's spans are found from: **20 000**,
 * in file order, and the most grid cells they are filed under:
 * {@link SPAN_MAX_CELLS}. A decoded tile bounds vertices, not length, so past
 * either the rest are not read, as `cross-streets.ts` §`STREET_MAX_METRES`
 * stops the streets.
 */
export const SPAN_MAX_SEGMENTS = 20_000;

/** @see SPAN_MAX_SEGMENTS — **100 000**. */
export const SPAN_MAX_CELLS = 100_000;

/** The side of the grid cells the graded segments are filed under, in metres. */
const SPAN_CELL_METRES = 32;

/**
 * How long each piece of a mapped span's parapet is, in metres: **12**. Three
 * of a stream bridge's pieces (`waterways.ts` §`BRIDGE_PIECE_METRES`): a
 * mapped bridge can be hundreds of metres long, and at four boxes a piece the
 * belt's 128 are 384 m of parapet.
 */
export const SPAN_PIECE_METRES = 12;

/**
 * How far the drawn road may bow off a parapet piece's chord at its middle,
 * in plan or in height and in metres, before the piece is cut shorter:
 * **0.1** — #4451. A piece is a straight box, so on a bend its wall on the
 * outside of the bend stands that far into the carriageway at its middle
 * (0.62 m where a real mapped bridge turns 54° in 25 m, measured on a shipped
 * route), and over a crest or a sag it stands that much lower or higher off
 * the road. Cut in up to {@link SPAN_MOST_CUTS}, at four boxes a cut.
 */
export const SPAN_BOW_METRES = 0.1;

/** The most pieces one piece of a span's parapet is cut into on a bend: **3**. */
export const SPAN_MOST_CUTS = 3;

/**
 * How far below the road a span's parapet wall is carried, in metres:
 * **0.3** — #4451. A wall is straight between its piece's two ends, and a
 * route's heights are not: where the road sags under the chord the wall's
 * foot stood clear of the ground beside it (4 cm on a shipped route, more on
 * a recorded one), and {@link SPAN_BOW_METRES} reads a piece at its middle
 * only. The foot is in the ground beside the road, never under it.
 */
export const SPAN_FOOT_METRES = 0.3;

/** How high a tunnel portal's opening stands over the road, in metres: **5.2**. */
export const PORTAL_CLEAR_METRES = 5.2;

/** How wide each of a portal's jambs is, across the road, in metres: **0.9**. */
export const PORTAL_JAMB_METRES = 0.9;

/** How far a portal's jamb stands off the carriageway's edge, in metres: **0.3**. */
export const PORTAL_VERGE_METRES = 0.3;

/** How deep a portal is along the road, in metres: **1.5**. */
export const PORTAL_DEPTH_METRES = 1.5;

/** How deep a portal's lintel is, in metres: **1**. */
export const PORTAL_LINTEL_METRES = 1;

/** How many of a side deck's 4 m stations one parapet runs along: **4**, 16 m. */
const SIDE_DECK_STATIONS = 4;

/** A stretch of a view on a mapped bridge or in a mapped tunnel, in the view's own distance. */
export interface RiddenSpan {
  readonly from: number;
  readonly to: number;
  readonly grade: Exclude<StreetGrade, 'ground'>;
}

const NO_SPANS: readonly RiddenSpan[] = [];

/** No span: a frame with no corridor. */
export const NO_RIDDEN_SPANS = NO_SPANS;

const parapetsOf = new WeakMap<readonly RiddenSpan[], readonly ParapetSpan[]>();

/**
 * `decks` and the mapped bridges among `spans` — #4451: every stretch of the
 * road that carries a parapet, which is what `roadside-safety.ts` ends a guard
 * rail at and stands no rail and no marker post along. `decks` itself where no
 * span is a bridge. Until then a mapped span was not among them, and a guard
 * rail 0.3 m off the carriageway ran through the parapet's wall.
 *
 * Each span is marked `level`: the ground is beside the road at its ends, so
 * no rail is stood on the approach to it, which would be boxes, and on a
 * frame with no other rail a draw call, for nothing.
 */
export function withSpanParapets(
  decks: readonly ParapetSpan[],
  spans: readonly RiddenSpan[],
): readonly ParapetSpan[] {
  let parapets = parapetsOf.get(spans);
  if (parapets === undefined) {
    parapets = spans
      .filter((span) => span.grade === 'bridge')
      .map((span) => ({ from: span.from, to: span.to, level: true }));
    parapetsOf.set(spans, parapets);
  }
  return parapets.length === 0 ? decks : [...decks, ...parapets];
}

const found = new WeakMap<WorldCorridor, { profile: RouteProfile; spans: readonly RiddenSpan[] }>();

/**
 * The stretches of `profile`'s drawn road on a mapped bridge or in a mapped
 * tunnel — #3105. Built once per corridor and view. @see the header
 */
export function riddenSpans(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
): readonly RiddenSpan[] {
  const cached = found.get(corridor);
  if (cached?.profile === profile) return cached.spans;
  const spans = findSpans(corridor, profile, origin);
  found.set(corridor, { profile, spans });
  return spans;
}

/** A corridor's graded streets, filed for {@link gradeBeside}. */
interface GradedStreets {
  /** Every finite segment of a graded street: `ax, az, bx, bz`. */
  readonly segments: readonly number[];
  readonly grades: readonly Exclude<StreetGrade, 'ground'>[];
  /** The segments that pass within {@link SPAN_TOLERANCE_METRES} of each grid cell. */
  readonly cells: ReadonlyMap<string, readonly number[]>;
}

const graded = new WeakMap<WorldCorridor, GradedStreets | null>();

const cellOf = (value: number): number => Math.floor(value / SPAN_CELL_METRES);

/** `corridor`'s graded streets, filed once; `undefined` where it has none. */
function gradedStreets(corridor: WorldCorridor): GradedStreets | undefined {
  const known = graded.get(corridor);
  if (known !== undefined) return known ?? undefined;
  const segments: number[] = [];
  const grades: Exclude<StreetGrade, 'ground'>[] = [];
  const cells = new Map<string, number[]>();
  let work = SPAN_MAX_CELLS;
  for (const street of corridor.streets) {
    if (street.grade === 'ground') continue;
    const line = street.line;
    for (let at = 0; at + 3 < line.length; at += 2) {
      if (grades.length >= SPAN_MAX_SEGMENTS || work <= 0) break;
      const ax = line[at] as number;
      const az = line[at + 1] as number;
      const bx = line[at + 2] as number;
      const bz = line[at + 3] as number;
      if (![ax, az, bx, bz].every(Number.isFinite)) continue;
      const index = grades.length;
      grades.push(street.grade);
      segments.push(ax, az, bx, bz);
      const reach = SPAN_TOLERANCE_METRES;
      for (
        let column = cellOf(Math.min(ax, bx) - reach);
        column <= cellOf(Math.max(ax, bx) + reach) && work > 0;
        column += 1
      ) {
        for (
          let row = cellOf(Math.min(az, bz) - reach);
          row <= cellOf(Math.max(az, bz) + reach) && work > 0;
          row += 1
        ) {
          work -= 1;
          const key = `${String(column)},${String(row)}`;
          const filed = cells.get(key);
          if (filed === undefined) cells.set(key, [index]);
          else filed.push(index);
        }
      }
    }
  }
  const streets = grades.length === 0 ? undefined : { segments, grades, cells };
  graded.set(corridor, streets ?? null);
  return streets;
}

/**
 * The grade of the graded street the drawn road runs along at `distance`, if
 * one passes within {@link SPAN_TOLERANCE_METRES} of it and runs within
 * {@link SPAN_PARALLEL_COSINE} of its direction. @see the header
 */
function gradeBeside(
  streets: GradedStreets,
  profile: RouteProfile,
  origin: CorridorOrigin,
  distance: number,
): Exclude<StreetGrade, 'ground'> | undefined {
  const frame = drawnRoadFrame(profile, origin, distance);
  if (frame === undefined) return undefined;
  const { segments, grades, cells } = streets;
  // The road runs along (normalZ, −normalX): the normal is (−tz, tx).
  const tx = frame.normalZ;
  const tz = -frame.normalX;
  let grade: Exclude<StreetGrade, 'ground'> | undefined;
  for (const segment of cells.get(`${String(cellOf(frame.x))},${String(cellOf(frame.z))}`) ?? []) {
    const ax = segments[segment * 4] as number;
    const az = segments[segment * 4 + 1] as number;
    const ex = (segments[segment * 4 + 2] as number) - ax;
    const ez = (segments[segment * 4 + 3] as number) - az;
    const length = Math.hypot(ex, ez);
    if (!(length > 0)) continue;
    if (Math.abs(ex * tx + ez * tz) < SPAN_PARALLEL_COSINE * length) continue;
    const share = Math.min(
      1,
      Math.max(0, ((frame.x - ax) * ex + (frame.z - az) * ez) / (length * length)),
    );
    const gap = Math.hypot(ax + share * ex - frame.x, az + share * ez - frame.z);
    if (gap > SPAN_TOLERANCE_METRES) continue;
    // A bridge wins where both are mapped, as a street's own grade does.
    if (grades[segment] === 'bridge') return 'bridge';
    grade = 'tunnel';
  }
  return grade;
}

function findSpans(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
): readonly RiddenSpan[] {
  const streets = gradedStreets(corridor);
  if (streets === undefined) return NO_SPANS;
  const total: number = profile.totalDistance;
  const steps = Math.max(2, Math.min(SPAN_SAMPLE_LIMIT, Math.round(total / SPAN_SAMPLE_METRES)));
  const spacing = total / steps;
  const spans: { from: number; to: number; grade: Exclude<StreetGrade, 'ground'> }[] = [];
  for (let index = 0; index <= steps; index += 1) {
    const at = Math.min(total, index * spacing);
    const grade = gradeBeside(streets, profile, origin, at);
    if (grade === undefined) continue;
    const last = spans[spans.length - 1];
    if (last?.grade === grade && at - last.to <= SPAN_GAP_METRES + 1e-6) last.to = at;
    else spans.push({ from: at, to: at, grade });
  }
  return spans.filter((span) => span.to - span.from >= SPAN_MIN_METRES);
}

/**
 * How many steps of a route are read at a time, and the stretch one answer of
 * {@link routeBridgeSpans} is good for: **256**, 1.28 km.
 */
export const ROUTE_SPAN_BLOCK_STEPS = 256;

/**
 * How far past the stretch asked for a route's bridge is followed to its own
 * end, in steps: **1 024**, 5.12 km. The parapet's pieces are counted from
 * the span's ends, so a span must be found whole for no piece to move as the
 * rider does; a bridge that runs on further than this is cut there, and its
 * pieces are laid again each time the rider passes a block.
 */
export const ROUTE_SPAN_REACH_STEPS = 1_024;

/** The most steps one route is read at: **4 194 304**. Past it the steps are longer than a bridge is found at. */
const ROUTE_SPAN_MAX_STEPS = 4_194_304;

/** A step of a route not read yet, off any bridge, and on one. */
const UNREAD = 0;
const OFF = 1;
const ON = 2;

interface RouteSpans {
  readonly profile: RouteProfile;
  readonly steps: number;
  readonly spacing: number;
  /** Each step of the route, read as it is first asked for. */
  readonly marks: Uint8Array;
  firstBlock: number;
  lastBlock: number;
  spans: readonly RiddenSpan[];
}

const routeFound = new WeakMap<WorldCorridor, RouteSpans>();

/**
 * The mapped bridges a ROUTE's drawn road is on between the odometer readings
 * `from` and `to` — #4451: what {@link riddenSpans} finds, for a profile that
 * is a whole route and not a view of the open world.
 *
 * - **In the odometer's distance, not the route's**: a loop's bridge is
 *   answered on the lap asked for, and one that crosses the loop's start is
 *   one span.
 * - **Read a block at a time** ({@link ROUTE_SPAN_BLOCK_STEPS}), each step
 *   once: `riddenSpans` reads a whole view in at most
 *   {@link SPAN_SAMPLE_LIMIT} steps, which on a route longer than 41 km are
 *   further apart than {@link SPAN_GAP_METRES} and find nothing. The same
 *   array is answered until `from` or `to` passes into another block.
 * - **Bridges only.** A route's ground is laid from its own heights, so a
 *   portal at a mapped tunnel's mouth would stand in the open: none is drawn.
 */
export function routeBridgeSpans(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  from: number,
  to: number,
): readonly RiddenSpan[] {
  const streets = gradedStreets(corridor);
  const total: number = profile.totalDistance;
  if (streets === undefined || !(total > 0) || !Number.isFinite(from) || !(to >= from)) {
    return NO_SPANS;
  }
  let route = routeFound.get(corridor);
  if (route?.profile !== profile) {
    const steps = Math.max(
      2,
      Math.min(ROUTE_SPAN_MAX_STEPS, Math.round(total / SPAN_SAMPLE_METRES)),
    );
    route = {
      profile,
      steps,
      spacing: total / steps,
      marks: new Uint8Array(steps + 1),
      firstBlock: Number.NaN,
      lastBlock: Number.NaN,
      spans: NO_SPANS,
    };
    routeFound.set(corridor, route);
  }
  const { steps, spacing, marks } = route;
  const firstBlock = Math.floor(from / spacing / ROUTE_SPAN_BLOCK_STEPS);
  // No further than a view reaches: the walk below is bounded whatever is asked.
  const lastBlock = Math.min(
    Math.floor(to / spacing / ROUTE_SPAN_BLOCK_STEPS),
    firstBlock + SPAN_SAMPLE_LIMIT / ROUTE_SPAN_BLOCK_STEPS,
  );
  if (route.firstBlock === firstBlock && route.lastBlock === lastBlock) return route.spans;
  /** Whether the route's step `step`, counted on the odometer, is on a bridge. */
  const on = (step: number): boolean => {
    // A loop's step 0 and its last are one place; a line has none past its ends.
    const wrapped = profile.loop ? ((step % steps) + steps) % steps : step;
    if (wrapped < 0 || wrapped > steps) return false;
    let mark = marks[wrapped] as number;
    if (mark === UNREAD) {
      mark = gradeBeside(streets, profile, origin, wrapped * spacing) === 'bridge' ? ON : OFF;
      marks[wrapped] = mark;
    }
    return mark === ON;
  };
  const spans: { from: number; to: number; grade: 'bridge' }[] = [];
  const low = firstBlock * ROUTE_SPAN_BLOCK_STEPS - ROUTE_SPAN_REACH_STEPS;
  // Counted, not compared: so many steps and no more, whatever the odometer reads.
  const count = (lastBlock - firstBlock + 1) * ROUTE_SPAN_BLOCK_STEPS + 2 * ROUTE_SPAN_REACH_STEPS;
  for (let index = 0; index <= count; index += 1) {
    const step = low + index;
    if (!on(step)) continue;
    const at = step * spacing;
    const last = spans[spans.length - 1];
    if (last !== undefined && at - last.to <= SPAN_GAP_METRES + 1e-6) last.to = at;
    else spans.push({ from: at, to: at, grade: 'bridge' });
  }
  route.firstBlock = firstBlock;
  route.lastBlock = lastBlock;
  route.spans = spans.filter((span) => span.to - span.from >= SPAN_MIN_METRES);
  return route.spans;
}

/** A tunnel's portal across the road at `distance`: two jambs and a lintel, in concrete. */
function portalParts(
  profile: RouteProfile,
  origin: CorridorOrigin,
  distance: number,
  parts: BridgePart[],
): void {
  const frame = drawnRoadFrame(profile, origin, distance);
  if (frame === undefined) return;
  const y = elevationAt(profile, distance) - origin.elevation;
  const axis = { axisX: frame.normalZ, axisY: 0, axisZ: -frame.normalX };
  const out = ROAD_WIDTH_METRES / 2 + PORTAL_VERGE_METRES + PORTAL_JAMB_METRES / 2;
  for (const side of [1, -1]) {
    parts.push({
      x: frame.x + frame.normalX * out * side,
      y: y + PORTAL_CLEAR_METRES / 2,
      z: frame.z + frame.normalZ * out * side,
      ...axis,
      length: PORTAL_DEPTH_METRES,
      width: PORTAL_JAMB_METRES,
      height: PORTAL_CLEAR_METRES,
      finish: 'concrete',
    });
  }
  parts.push({
    x: frame.x,
    y: y + PORTAL_CLEAR_METRES + PORTAL_LINTEL_METRES / 2,
    z: frame.z,
    ...axis,
    length: PORTAL_DEPTH_METRES,
    width: 2 * (out + PORTAL_JAMB_METRES / 2),
    height: PORTAL_LINTEL_METRES,
    finish: 'concrete',
  });
}

/**
 * The boxes of the mapped spans in view of this frame's corridor — #3105: a
 * bridge's parapets and copings in pieces of {@link SPAN_PIECE_METRES}, on a
 * grid fixed to the span so no piece moves as the rider does, nearest the
 * rider first; none over a stretch a crossing of `ways` already bridges
 * (`waterways.ts` §`bridgeParts`, which is handed the same crossings); and a
 * portal at each mouth of a tunnel in view. At most `room` boxes.
 */
export function riddenSpanParts(
  profile: RouteProfile,
  origin: CorridorOrigin,
  corridor: RoadCorridor,
  spans: readonly RiddenSpan[],
  ways: Waterways,
  riderDistance: number,
  room: number,
): readonly BridgePart[] {
  if (spans.length === 0 || room <= 0) return NO_PARTS;
  const first = (corridor.centre[0] as CorridorPoint).along;
  const last = (corridor.centre[corridor.centre.length - 1] as CorridorPoint).along;
  // Where `bridgeParts` draws each crossing's deck, on the odometer: on a
  // loop's second lap too (#4451), which the crossing's own distance is not.
  const bridged = bridgeSpans(profile, corridor, ways);
  const parts: BridgePart[] = [];
  /** Each stretch of parapet to build, with how far its middle is from the rider. */
  const pieces: Stretch[] = [];
  for (const [spanAt, span] of spans.entries()) {
    if (span.to < first || span.from > last) continue;
    if (span.grade === 'tunnel') {
      for (const mouth of [span.from, span.to]) {
        if (mouth >= first && mouth <= last) portalParts(profile, origin, mouth, parts);
      }
      continue;
    }
    for (const [piece, { from, to }] of spanPieces(span, profile, origin).entries()) {
      if (to < first || from > last) continue;
      // What of the piece no crossing's own bridge already covers.
      let open = [{ from, to }];
      for (const bridge of bridged) {
        open = open.flatMap((each) =>
          bridge.to <= each.from || bridge.from >= each.to
            ? [each]
            : [
                { from: each.from, to: Math.min(each.to, bridge.from) },
                { from: Math.max(each.from, bridge.to), to: each.to },
              ],
        );
      }
      for (const each of open) {
        if (each.to - each.from < 1) continue;
        pieces.push({
          ...each,
          gap: Math.abs((each.from + each.to) / 2 - riderDistance),
          span: spanAt,
          // Which of the span's joins it runs up to, where no cut stops it short.
          ...(each.from === from ? { starts: piece } : {}),
          ...(each.to === to ? { ends: piece + 1 } : {}),
        });
      }
    }
  }
  pieces.sort((a, b) => a.gap - b.gap);
  // The pieces there is room to draw whole, nearest first: the only ones a
  // piece beside them may run its parapet on to meet.
  const drawn: Stretch[] = [];
  for (let boxes = parts.length; drawn.length < pieces.length; boxes += BOXES_PER_PIECE) {
    if (boxes + BOXES_PER_PIECE > room) break;
    drawn.push(pieces[drawn.length] as Stretch);
  }
  /** How long the drawn piece is that meets `piece` at the span's join `join`, if one does. */
  const meeting = (piece: Stretch, join: number | undefined, end: 'starts' | 'ends') => {
    if (join === undefined) return undefined;
    const other = drawn.find((each) => each.span === piece.span && each[end] === join);
    return other === undefined ? undefined : other.to - other.from;
  };
  for (const piece of pieces) {
    if (parts.length >= room) break;
    // The piece each way, where it is drawn and runs up to this one: this
    // one's parapet meets its round a bend (`waterways.ts` §`deckPieces`).
    // None where it is out of view, cut away or left out for room: the wall
    // would run on into nothing.
    const before = meeting(piece, piece.starts, 'ends');
    const after = meeting(piece, piece.ends, 'starts');
    // One piece, and no slab: the road is on the ground either side of water.
    deckPieces(profile, origin, corridor, piece.from, piece.to, parts, {
      pieceMetres: piece.to - piece.from,
      slab: false,
      foot: SPAN_FOOT_METRES,
      neighbours: {
        ...(before === undefined ? {} : { before }),
        ...(after === undefined ? {} : { after }),
      },
    });
  }
  return parts.length > room ? parts.slice(0, room) : parts;
}

/** No part: a frame with no span in it. */
const NO_PARTS: readonly BridgePart[] = [];

/** The boxes one piece of a span's parapet is: a wall and its coping each side. */
const BOXES_PER_PIECE = 4;

/** The route's height at an odometer reading. */
const heightOn = (profile: RouteProfile, distance: number): number =>
  elevationAt(profile, distanceOnRoute(profile, distance));

const laid = new WeakMap<
  RiddenSpan,
  { profile: RouteProfile; pieces: readonly { readonly from: number; readonly to: number }[] }
>();

/**
 * The pieces a bridge span's parapet is laid in, in order along it, found once
 * a span: {@link SPAN_PIECE_METRES} long, or as near as divides the span, and
 * each cut in two or three where the road bows off its chord by more than
 * {@link SPAN_BOW_METRES} (#4451).
 */
function spanPieces(
  span: RiddenSpan,
  profile: RouteProfile,
  origin: CorridorOrigin,
): readonly { readonly from: number; readonly to: number }[] {
  const known = laid.get(span);
  if (known?.profile === profile) return known.pieces;
  const pieces: { from: number; to: number }[] = [];
  const count = Math.max(1, Math.round((span.to - span.from) / SPAN_PIECE_METRES));
  const step = (span.to - span.from) / count;
  for (let piece = 0; piece < count; piece += 1) {
    const from = span.from + piece * step;
    const near = drawnRoadPosition(profile, origin, from);
    const middle = drawnRoadPosition(profile, origin, from + step / 2);
    const far = drawnRoadPosition(profile, origin, from + step);
    // Off the chord's middle in plan, or over or under it: whichever is more.
    const bow = Math.max(
      Math.hypot(middle.x - (near.x + far.x) / 2, middle.z - (near.z + far.z) / 2),
      Math.abs(
        heightOn(profile, from + step / 2) -
          (heightOn(profile, from) + heightOn(profile, from + step)) / 2,
      ),
    );
    // A chord a third as long bows a ninth as far; and no piece under a deck's shortest.
    const cuts = Math.max(
      1,
      Math.min(
        SPAN_MOST_CUTS,
        Math.ceil(Math.sqrt(bow / SPAN_BOW_METRES)),
        Math.floor(step / BRIDGE_PIECE_METRES),
      ),
    );
    for (let cut = 0; cut < cuts; cut += 1) {
      pieces.push({ from: from + (cut * step) / cuts, to: from + ((cut + 1) * step) / cuts });
    }
  }
  laid.set(span, { profile, pieces });
  return pieces;
}

/** A stretch of a mapped span's parapet to build. @see riddenSpanParts */
interface Stretch {
  readonly from: number;
  readonly to: number;
  /** How far its middle is from the rider. */
  readonly gap: number;
  /** Which of the view's spans it is on. */
  readonly span: number;
  /** The span's join it begins at, counted from the span's start; absent where a cut begins it. */
  readonly starts?: number;
  /** The span's join it ends at; absent where a cut ends it. */
  readonly ends?: number;
}

const sideParts = new WeakMap<SideRoad, readonly BridgePart[]>();

/** A side deck's parapets, from its own drawn ribbon: one along each edge every {@link SIDE_DECK_STATIONS} stations. */
function partsOfDeck(road: SideRoad): readonly BridgePart[] {
  const known = sideParts.get(road);
  if (known !== undefined) return known;
  const parts: BridgePart[] = [];
  const positions = road.mesh.positions;
  // `nearby-streets.ts` §`streetRibbon`: a left and a right vertex a station.
  const stations = Math.floor(positions.length / 6);
  for (let from = 0; from + 1 < stations; from += SIDE_DECK_STATIONS) {
    const to = Math.min(stations - 1, from + SIDE_DECK_STATIONS);
    for (const edge of [0, 1]) {
      const other = 1 - edge;
      const ax = positions[(from * 2 + edge) * 3] as number;
      const ay = positions[(from * 2 + edge) * 3 + 1] as number;
      const az = positions[(from * 2 + edge) * 3 + 2] as number;
      const bx = positions[(to * 2 + edge) * 3] as number;
      const by = positions[(to * 2 + edge) * 3 + 1] as number;
      const bz = positions[(to * 2 + edge) * 3 + 2] as number;
      const length = Math.hypot(bx - ax, by - ay, bz - az);
      // Outward: from the other edge to this one, at the first station.
      const ox = ax - (positions[(from * 2 + other) * 3] as number);
      const oz = az - (positions[(from * 2 + other) * 3 + 2] as number);
      const across = Math.hypot(ox, oz);
      if (!(length > 0) || !(across > 0)) continue;
      const out = PARAPET_THICKNESS_METRES / 2 / across;
      parts.push({
        x: (ax + bx) / 2 + ox * out,
        y: (ay + by) / 2 + PARAPET_HEIGHT_METRES / 2,
        z: (az + bz) / 2 + oz * out,
        axisX: (bx - ax) / length,
        axisY: (by - ay) / length,
        axisZ: (bz - az) / length,
        length,
        width: PARAPET_THICKNESS_METRES,
        height: PARAPET_HEIGHT_METRES,
      });
    }
  }
  sideParts.set(road, parts);
  return parts;
}

/**
 * The parapets of the side streets' decks among `roads` — #3105
 * (`cross-streets.ts` §`SideRoad.deck`), in the order given, in at most
 * `room` boxes: past that a deck's road is drawn without them. Built once a
 * deck, from the ribbon it is drawn as.
 */
export function sideDeckParts(roads: readonly SideRoad[], room: number): readonly BridgePart[] {
  let parts: BridgePart[] | undefined;
  for (const road of roads) {
    if (road.deck !== true) continue;
    const left = room - (parts?.length ?? 0);
    if (left <= 0) break;
    const own = partsOfDeck(road);
    parts ??= [];
    parts.push(...(own.length > left ? own.slice(0, left) : own));
  }
  return parts ?? [];
}
