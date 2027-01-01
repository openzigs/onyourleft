// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A village's street — #1535: a kerb and a pavement beside the road, on each
 * side of a village that has a house on it.
 *
 * ## What was wrong
 *
 * A village (`settlements.ts`, #460) was houses set back from a country road
 * whose grass verge ran straight through it: nothing said "street". Owner,
 * 2026-10-21 (#1533): *"Possibly some areas with city buildings, sidewalks in
 * areas."*
 *
 * ## ⚠️ Where a pavement goes — from the route, the seed and the layout only
 *
 * No map data: ADR 0032 D-1 still stands (#1533's phase A). A pavement is laid
 * along a side of a village exactly where that side's BUILT plots are, from
 * `settlements.ts` §`siteAt` and §`villagePlots` — the same decision the houses
 * are placed from, never a copy of it — from {@link PAVEMENT_END_INSET_METRES}
 * inside the first built plot's boundary to as far inside the last's. A side
 * with no house on it has no pavement, a farmstead has none (it is a farm, not
 * a street), and nothing outside a village has any. "A house" means a plot
 * `villagePlots` marks built: `structuresAt` may still drop that house for
 * clearance or the realistic budget, leaving its pavement without it.
 *
 * Its cross-section, from the road outwards:
 *
 * - a **kerb face**, {@link KERB_HEIGHT_METRES} high, standing on the road's
 *   own edge (`terrain.ts` §`ROAD_WIDTH_METRES` / 2) — the carriageway is never
 *   narrowed and never covered, and the road's surface and #628's wear are the
 *   road's mesh, untouched;
 * - the **pavement**, {@link PAVEMENT_WIDTH_METRES} wide, level with the kerb's
 *   top;
 * - a **back face** down to {@link PAVEMENT_FOOTING_METRES} below the road, so
 *   the verge `landform.ts` drops beside the road (0.25 m) never shows a gap
 *   under it.
 *
 * ## ⚠️ Never on the carriageway, never on water
 *
 * Sampled every {@link PAVEMENT_STEP_METRES} along the DRAWN road
 * (`terrain.ts` §`drawnRoadFrame`, the frame `settlements.ts` stands its
 * buildings in), and a sample is dropped — breaking the strip there — when:
 *
 * - any of its three edges comes within the road's half-width of ANY stretch of
 *   the drawn road (`road-grid.ts` §`distanceToDrawnRoad`), the rule
 *   `settlements.ts` §`structureClearance` holds a house to, at the
 *   carriageway's edge rather than the verge's because a kerb stands ON that
 *   edge. A hairpin's other leg, or the inside of a bend tighter than a village
 *   is built on, loses its pavement there rather than gaining one in the road;
 * - its middle stands in water or on a bank (`waterways.ts` §`inWater`).
 *
 * ## Where the map was read — #1551
 *
 * A {@link PavementSides} from `footways.ts` overrides the side rule, and only
 * the side rule, at every section whose stretch of road was read: there a
 * side has a pavement exactly where a sidewalk is mapped beside it, anywhere
 * along the village's street (the span from its first built plot on either
 * side to its last), and neither side has one where none is mapped. Where the
 * stretch was not read (`unknown`) the rule above stands. A village none of
 * whose street was read is laid by exactly the code it was before, so with
 * {@link NO_PAVEMENT_DATA} every street is byte-identical to #1535's. Covered
 * land can only move a pavement from one side of a village's street to the
 * other, or remove it: its cost is still a village's.
 *
 * ## Cost, and why it is computed once
 *
 * A pavement is fixed in the corridor's frame (one origin a ride), so each
 * village's street is built once per route and kept in a `WeakMap` keyed on
 * the profile OBJECT — `waterways.ts` §`computed`'s argument, and its pattern.
 * Origin and seed are not part of the key: both are derived from the profile in
 * production, as `waterways.ts` assumes of its seed.
 * A frame carries the streets in view by reference, and the renderer rebuilds
 * its one mesh only when that set changes. A 180 m village with both sides
 * built is about 2 × 92 samples, six vertices and six triangles a sample: about
 * 1 100 vertices and 1 100 triangles — `three-renderer.ts` §`PavementBelt`
 * draws every street in view in ONE call.
 *
 * ## A path to each front door — #1564
 *
 * Each built plot whose pavement is laid in front of it gets one short paved
 * path, {@link DOOR_PATH_WIDTH_METRES} wide, from just under the pavement's
 * back edge straight to its building's front door, on the plot's own side
 * ({@link DoorPath}). The door is read off the very plan the renderer draws
 * the building from (`buildings.ts` §`buildingPlan`): of its doors in a wall
 * turned to the road, the one nearest the middle — a house's only one, the
 * church tower's, and a row of shops' middle shop. A path follows the ground
 * {@link DOOR_PATH_LIFT_METRES} above it, leaves the pavement's top no faster
 * than {@link DOOR_PATH_FALL} a metre, and has a skirt down into the ground
 * along both edges so no gap shows under it.
 *
 * A plot gets none where its side's pavement is not laid in front of the
 * door, or where any section of the path would be on ANY stretch of the
 * carriageway or in water. "Built" is #1535's: a plot `villagePlots` marks
 * built, whose house `structuresAt` may still drop for clearance or the
 * budget, leaving its path as it leaves its pavement. ⚠️ Not a plot left empty
 * for its ground, since #4810: its path is taken off the street the frame
 * draws ({@link withoutEmptyPlots}). The paths are part of
 * the street, so they are drawn in the pavements' ONE call, in their paving;
 * and they lie inside the
 * plot's cleared ground (`settlements.ts` §`SettlementFootprint` reaches from
 * the centreline past the house), so no tree, shrub or rock stands on one.
 *
 * ## Where people walk — #1541
 *
 * Each unbroken run of pavement carries the line a person walks along it,
 * {@link WALK_FROM_KERB_METRES} out from the kerb on the pavement's top
 * ({@link VillageStreet.walks}), and each front path its middle
 * ({@link DoorPath.walk}). `people.ts` walks them; nothing here places a
 * person.
 *
 * ## A city centre's street — #1637
 *
 * Where the ride's urban class (`urban-class.ts`, #1633) is `city-centre`,
 * the street is a city's, by {@link CITY_STREET_RULE}: the pavement is
 * {@link CITY_PAVEMENT_WIDTH_METRES} wide, lamp posts stand every
 * {@link CITY_LAMP_SPACING_METRES}, and a bench and its bin every
 * {@link CITY_BENCH_SPACING_METRES} of an unbroken run — about twice as dense
 * as a village's. Every other class, `unknown` included, is
 * {@link VILLAGE_STREET_RULE}: today's street, byte for byte.
 *
 * A city centre is where map data was read, and no procedural village stands
 * there (`settlements.ts` §`siteOnMappedLand`), so a city centre's pavements
 * are laid by a rule of their own: along every stretch of road the class calls
 * `city-centre`, in pieces {@link CITY_STREET_METRES} long (a whole number of
 * lamp and bench spacings, so both run on across a piece's end), on both sides —
 * or, where a sidewalk is mapped beside the road on one side only (#1551), on
 * that side. ⚠️ Unlike a village's, where the road was read and no sidewalk
 * is mapped a city's street still has both: a city centre's sidewalks are
 * rarely mapped as ways of their own, and a downtown street without its
 * pavements is not one. Each piece is a {@link VillageStreet} with no front paths and no
 * decorations' anchors. The rules a village's pavement keeps hold unchanged:
 * never on the carriageway, never on water. It is broken over each mapped side
 * road's mouth on its own side, with its kerb dropped beside it (#1565), and a
 * pair of **bollards** stands at each end of a run there — at crossings and
 * junctions, as #1565's dropped kerbs are; a piece's own ends, which are no
 * break in the street, have none.
 *
 * ⚠️ **No new furniture kind and no new model**: a city's street is the same
 * four instanced kinds, more of them, inside `three-renderer.ts`
 * §`FURNITURE_CAPACITY` (#1536's cap, held by `city-streetscape.test.ts` on
 * #1540's dense town).
 *
 * ## ⚠️ Not past the far end of the road a frame draws — #4357
 *
 * A pavement stands on its own road's height, and a street is drawn whole
 * once any of it overlaps the stretch in view, so a piece can reach past the
 * far end of the road the frame draws. On a route with no close pass nothing
 * is drawn there and nothing shows. Where the route passes close by again —
 * the legs of a tight hairpin, stacked — the ground drawn there is another
 * pass's, and a piece stood up to 27 m over it in front of the ride camera on
 * `switchbacks()`. {@link onTheDrawnRoad} takes off every street any point
 * of whose walk past {@link PAVEMENT_END_MARGIN_METRES} short of that end
 * stands more than {@link PAVEMENT_OFF_GROUND_METRES} off the ground drawn
 * under it: a whole street, so the pavements' one mesh is built again only
 * when the set of streets changes, as it is when one comes into view
 * (`three-renderer.ts` §`PavementBelt`), never a frame at a time — and once
 * off it stays off until the far end has passed it, because read afresh each
 * frame a piece came and went on alternate frames. At the near end, behind
 * the rider, a piece is kept: taking it off would take the pavement beside
 * the rider with it. On a climb it is under the other pass's ground, which
 * hides it. Descending stacked hairpins its tail stood 5.5 to 14.2 m over that
 * ground, in view, so the tail is cut off it ({@link withoutTails}, #4560), in
 * steps of {@link TAIL_CUT_METRES}, so that the mesh is not built every frame.
 *
 * Pure, and names no rendering library.
 */

import { distanceOnRoute, metres, positionAt, type RouteProfile } from '@onyourleft/domain';

import { DOOR_FLIGHT_METRES, frontDoorOf, isBuiltKind, type BuiltKind } from './buildings';
import {
  BEND_ARM_LEAST_DEGREES,
  SIDE_ROAD_WIDTHS,
  VILLAGE_MOUTH_HALF_METRES,
  type Junction,
} from './cross-streets';
import { villageAnchors, type DecorationAnchor, type DoorOfPlot } from './decorations';
import { NO_PAVEMENT_DATA, type PavementSide, type PavementSides } from './footways';
import { groundHeightReader, terrainHeightAt, type TerrainMesh } from './landform';
import { distanceToDrawnRoad, nearestOnDrawnRoad } from './road-grid';
import { NO_LAND_CLASS, type LandClassMask } from './land-class';
import {
  PLOT_METRES,
  siteAt,
  siteOnMappedLand,
  siteSpacing,
  villagePlots,
  STRUCTURE_FOOTPRINTS,
  VILLAGE_METRES,
  type HouseFloor,
  type Plot,
} from './settlements';
import { slotHash } from './seeded';
import {
  drawnElevationAt,
  drawnRoadFrame,
  localGroundPosition,
  ROAD_WIDTH_METRES,
  type CorridorOrigin,
} from './terrain';
import type { UrbanClassMap } from './urban-class';
import { inWater, waterways } from './waterways';

/** How far from the centreline the kerb's face stands, in metres: the road's own edge, **3.5**. */
export const KERB_LATERAL_METRES = ROAD_WIDTH_METRES / 2;

/** How high the kerb stands above the road, in metres: **0.12** — a common kerb's upstand. */
export const KERB_HEIGHT_METRES = 0.12;

/** How wide the pavement is, kerb included, in metres: **2**. */
export const PAVEMENT_WIDTH_METRES = 2;

/** How wide a city centre's pavement is, kerb included, in metres: **3.5** — #1637. */
export const CITY_PAVEMENT_WIDTH_METRES = 3.5;

/**
 * How far below the road the pavement's back face reaches, in metres:
 * **0.45** — past the verge's 0.25 m drop (`landform.ts` §`VERGE_DROP_METRES`)
 * with room to spare, so no gap shows under its outer edge.
 */
export const PAVEMENT_FOOTING_METRES = 0.45;

/**
 * How high the kerb stands at a dropped kerb, in metres: **0.02** — #1565:
 * where a village's pavement meets its crossroads
 * (`cross-streets.ts` §`villageJunction`), it is broken over the side road's
 * mouth and its kerb dropped over the {@link DROPPED_KERB_METRES} either side,
 * flush enough to cross.
 */
export const DROPPED_KERB_HEIGHT_METRES = 0.02;

/** How far from a side road's mouth a pavement's kerb is dropped, in metres: **2**, one section. */
export const DROPPED_KERB_METRES = 2;

/** How far apart a pavement's cross-sections are along the road, at most, in metres: **2**. */
export const PAVEMENT_STEP_METRES = 2;

/**
 * How far inside the first and last built plots' boundaries a pavement stops,
 * in metres: **1** — so it never reaches the signposts at a village's ways in,
 * which stand on the verge half a plot beyond its last plot.
 */
export const PAVEMENT_END_INSET_METRES = 1;

/**
 * The most triangles one village's street can be: **1 184**. Each side at its
 * longest — every plot built, {@link VILLAGE_METRES} and a plot, less the two
 * insets — is 98 steps of six triangles (the kerb's face, the top and the
 * back, two each) and its two ends; a section dropped takes twelve and its
 * break adds four, so a broken strip is never heavier. The SAME triangles in
 * both worlds, which is why `realistic-budget.ts` §`REALISTIC_FRAME_TRIANGLES`
 * does not count them, by its own rule for the corridor and the terrain; a
 * frame holds two villages at most (one ending, the next beginning, 700 m
 * apart against a 460 m view), so 2 368.
 *
 * @test-facing held by `streets.test.ts`
 */
export const PAVEMENT_TRIANGLES_PER_VILLAGE =
  2 *
  (6 *
    Math.ceil(
      (VILLAGE_METRES + PLOT_METRES - 2 * PAVEMENT_END_INSET_METRES) / PAVEMENT_STEP_METRES,
    ) +
    4);

/**
 * One village's pavements, as triangles in the corridor's local metres.
 *
 * `uvs` are in METRES of the surface — along the road and across it on the
 * top, along and up on the two faces and across and up on the ends — so a
 * renderer divides by its photograph's own size and a flag is the same size
 * everywhere.
 */
export interface PavementMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly indices: Uint32Array;
}

/**
 * What stands on a pavement — #1536: a lamp post, a bollard, a bench and a
 * bin. Each surface they wear is one draw (`three-renderer.ts` §`FurnitureBelt`).
 */
export type FurnitureKind = 'lamp-post' | 'bollard' | 'bench' | 'bin';

/** Every {@link FurnitureKind}, in a fixed order. */
export const FURNITURE_KINDS: readonly FurnitureKind[] = ['lamp-post', 'bollard', 'bench', 'bin'];

/**
 * What the street furniture is drawn in, a material and a draw call each —
 * #1689: **painted** (the lamp post, the bollard and the bin) and **planks**
 * (the bench). `three-renderer.ts` §`FURNITURE_STYLE` says which kind wears
 * which.
 */
export const FURNITURE_SURFACES = ['painted', 'planks'] as const;

/** One of {@link FURNITURE_SURFACES}. */
export type FurnitureSurface = (typeof FURNITURE_SURFACES)[number];

/**
 * What the realistic world draws a piece AS where that is not its kind's own
 * shape — #4668, the owner's request of 2026-12-22 for more variety: a street
 * was four shapes, repeated everywhere.
 *
 * | look | drawn in place of a | what it is |
 * |---|---|---|
 * | `street-seat` | bench | Poly Haven's CC0 `modular_street_seating`: a timber seat and back on metal ends |
 * | `metal-can` | bin | Poly Haven's CC0 `metal_trash_can` |
 * | `bike-rack` | bin | two hoops, from numbers |
 * | `blank-sign` | bollard | a round plate on a pole with nothing on it, from numbers |
 * | `marker-post` | bollard | a timber post with a pale band, from numbers: a park's |
 * | `park-lamp` | lamp post | a globe on a short post, from numbers: a park's |
 *
 * ⚠️ **A look is a second shape for a piece the street already has, never a
 * piece more.** The stylised world draws the piece as its kind, where it
 * always stood; so do a realistic world loaded without the models and a rung
 * with the looks off (`three-renderer.ts` §`FurnitureBelt.setLooks`). The
 * sitters, the litter and a Delivery round read the KIND, and see the four
 * they always saw. And it is why no ceiling moved: a frame draws at most
 * `three-renderer.ts` §`FURNITURE_CAPACITY` pieces of a kind whatever they
 * look like, and no look is more triangles than the shape of its kind
 * (`realistic-budget.ts` §`REALISTIC_STREET_TRIANGLES`).
 */
export type FurnitureLook =
  'street-seat' | 'metal-can' | 'bike-rack' | 'blank-sign' | 'marker-post' | 'park-lamp';

/** Every {@link FurnitureLook}, in a fixed order. */
export const FURNITURE_LOOKS: readonly FurnitureLook[] = [
  'street-seat',
  'metal-can',
  'bike-rack',
  'blank-sign',
  'marker-post',
  'park-lamp',
];

/**
 * The kind each look is a second shape of: whose place it stands in and whose
 * capacity it is counted in.
 *
 * @test-facing held by `furniture-looks.test.ts`, which holds
 * {@link furnitureLookAt} to it for every piece, and by
 * `realistic-roadside.test.ts` §"the street furniture's looks", which holds
 * each look's triangles under its kind's
 */
export const FURNITURE_LOOK_KIND: Readonly<Record<FurnitureLook, FurnitureKind>> = {
  'street-seat': 'bench',
  'metal-can': 'bin',
  'bike-rack': 'bin',
  'blank-sign': 'bollard',
  'marker-post': 'bollard',
  'park-lamp': 'lamp-post',
};

/**
 * One piece of street furniture, standing on the pavement's top in the
 * corridor's local metres, turned so its own +z faces the road.
 */
export interface FurnitureItem {
  readonly kind: FurnitureKind;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Yaw, radians: three's, so a shape's +z ends up facing the road. */
  readonly rotation: number;
  /** #4668: what the realistic world draws it as, where not its kind's own shape. @see furnitureLookAt */
  readonly look?: FurnitureLook;
}

/** What a city's bench has beside it, in turn along the street — #4668: the bin, a metal can, a bike rack. */
const CITY_COMPANIONS: readonly (FurnitureLook | undefined)[] = [
  undefined,
  'metal-can',
  'bike-rack',
];

/**
 * The look a piece wears — #4668 — from nothing but where it stands, so the
 * same route always gets the same pieces:
 *
 * - **`turn`** counts the pieces of its kind along ONE pavement (a bench's is
 *   {@link BenchCount}'s, carried from one piece of a cut street to the
 *   next), and `side` is the pavement's. Every rule below steps with `turn`
 *   and is offset by the side, so **two of a kind next to each other along a
 *   pavement differ**, and so do the two facing each other across the road
 *   wherever as many benches stand before the one as before the other. The
 *   exception is a city centre's piece a side road's mouth leaves with other
 *   than two benches a side: its last and the next piece's first may match.
 * - a **bench** is the planks bench and the street seat by turns;
 * - what stands **beside a bench** is the bin and the metal can by turns,
 *   opposite to the benches' (so the planks bench has the can), and in a city
 *   centre, where a bench stands every 48 m, the bin, the can and a bike rack;
 * - the **inner bollard** of an end's pair is, at every other end, a blank
 *   sign — the outer one is always a bollard, so a pavement's end is marked
 *   as it was;
 * - **beside a park** (`park`: the ride's mask calls the ground the piece
 *   stands by `park`) a lamp post is the park's lamp and that inner bollard
 *   is a marker post: park pieces in parks, street pieces on streets.
 *
 * `undefined` is the kind's own shape.
 */
export function furnitureLookAt(
  kind: FurnitureKind,
  turn: number,
  side: 1 | -1,
  setting: { readonly park: boolean; readonly city: boolean; readonly inner?: boolean },
): FurnitureLook | undefined {
  const step = (((turn + (side > 0 ? 0 : 1)) % 6) + 6) % 6;
  if (kind === 'lamp-post') return setting.park ? 'park-lamp' : undefined;
  if (kind === 'bench') return step % 2 === 1 ? 'street-seat' : undefined;
  if (kind === 'bin') {
    return setting.city ? CITY_COMPANIONS[step % 3] : step % 2 === 0 ? 'metal-can' : undefined;
  }
  if (setting.inner !== true || step % 2 === 1) return undefined;
  return setting.park ? 'marker-post' : 'blank-sign';
}

/**
 * How far apart lamp posts stand along an unbroken run of pavement, in
 * metres: **24** — the first and last half that from its ends, so they are
 * spaced evenly about the run's middle and never among the bollards.
 */
export const LAMP_SPACING_METRES = 24;

/** How far apart a city centre's lamp posts stand, in metres: **16** — #1637, by the same rule. */
export const CITY_LAMP_SPACING_METRES = 16;

/**
 * How far apart a city centre's benches stand along an unbroken run, in
 * metres: **48**, three lamp spacings — #1637: each half-way between two
 * lamp posts, the first between the first and the second, and its bin beside
 * it. A village's street has one bench a run, and its crossroads breaks each
 * side into two runs of about 90 m: one bench in about 90 m of a side, where
 * a city centre has one in 48 — about twice as dense.
 */
export const CITY_BENCH_SPACING_METRES = 48;

/**
 * How long one piece of a city centre's street is, in metres: **96** —
 * #1637: six {@link CITY_LAMP_SPACING_METRES}, so the lamp posts of one piece
 * and the next are one spacing apart, and two {@link CITY_BENCH_SPACING_METRES},
 * so its benches are too. The pieces start at the route's start; the last is
 * shorter where the route is not a whole number of them. Short enough that a
 * frame's pieces cost no more than the two villages' streets
 * `realistic-budget.ts` §`REALISTIC_STREET_TRIANGLES` counts
 * ({@link CITY_PAVEMENT_TRIANGLES_PER_PIECE}).
 */
export const CITY_STREET_METRES = 96;

/**
 * The most triangles one piece of a city centre's street can be: **584** —
 * #1637: both sides, each {@link CITY_STREET_METRES} in
 * {@link PAVEMENT_STEP_METRES} sections of six triangles and its two ends; a
 * section dropped over a mouth takes twelve and its break adds four, so a
 * broken piece is never heavier. A frame's 460 m view overlaps six pieces at
 * most, 3 504, inside the two villages' pavements and front paths
 * `realistic-budget.ts` §`REALISTIC_STREET_TRIANGLES` counts (4 288).
 *
 * @test-facing held by `city-streetscape.test.ts`
 */
export const CITY_PAVEMENT_TRIANGLES_PER_PIECE =
  2 * (6 * Math.ceil(CITY_STREET_METRES / PAVEMENT_STEP_METRES) + 4);

/** How far from a side road's edge a city's pavement stops, in metres: **0.5** — `cross-streets.ts`' margin. */
const CITY_MOUTH_MARGIN_METRES = 0.5;

/** How a street is laid: its pavement's width, its lamp posts' spacing and its benches' — #1637. */
export interface StreetRule {
  readonly width: number;
  readonly lampSpacing: number;
  /** Metres between benches along a run; `0` is #1536's one bench a run. */
  readonly benchSpacing: number;
}

/** A village's street, and every class's but a city centre's: #1535's and #1536's. */
export const VILLAGE_STREET_RULE: StreetRule = Object.freeze({
  width: PAVEMENT_WIDTH_METRES,
  lampSpacing: LAMP_SPACING_METRES,
  benchSpacing: 0,
});

/** A city centre's street — #1637. @see the header */
export const CITY_STREET_RULE: StreetRule = Object.freeze({
  width: CITY_PAVEMENT_WIDTH_METRES,
  lampSpacing: CITY_LAMP_SPACING_METRES,
  benchSpacing: CITY_BENCH_SPACING_METRES,
});

/**
 * The rule a street is laid by at `along` (any lap's odometer): a city
 * centre's where `urban` calls it `city-centre`, a village's everywhere else
 * and wherever there is no class.
 */
export function streetRuleAt(
  profile: RouteProfile,
  urban: UrbanClassMap | undefined,
  along: number,
): StreetRule {
  return urban !== undefined && urban.classAt(distanceOnRoute(profile, along)) === 'city-centre'
    ? CITY_STREET_RULE
    : VILLAGE_STREET_RULE;
}

/** How far in from the pavement's back edge a lamp post stands, in metres: **0.35**. */
export const LAMP_SETBACK_METRES = 0.35;

/** How far out from the kerb's face a bollard stands, in metres: **0.35**. */
export const BOLLARD_INSET_METRES = 0.35;

/**
 * Where the bollards stand at each end of a run, in metres in from the end:
 * **0.6** and **1.8** — a pair, where a pavement meets a road with none.
 */
export const BOLLARD_ENDS_METRES = [0.6, 1.8] as const;

/** How far in from the pavement's back edge a bench stands, in metres: **0.45**. */
export const BENCH_SETBACK_METRES = 0.45;

/**
 * How high a bench's seat is, its slats' top above the pavement, in metres:
 * **0.47** — what `three-renderer.ts` §`FURNITURE_STYLE` lays the slats at,
 * and what a sitter's hips meet (`still-people.ts` §`benchSitters`, #3285).
 */
export const BENCH_SEAT_TOP_METRES = 0.47;

/**
 * Where a sitter sits on a bench, in the bench's own frame (`+z` to the road):
 * **±0.45 m** along it, two to a 1.8 m bench, and **0.05 m** behind the seat's
 * middle — #3285.
 */
export const BENCH_SITTER_PLACES = { along: [-0.45, 0.45], back: -0.05 } as const;

/** How far along from its bench a bin stands, in metres: **1.6**. */
export const BIN_BESIDE_METRES = 1.6;

/**
 * How far behind a pavement's back edge the ground is asked what it is, in
 * metres: **2** — #4668: a piece beside a park is a park's, and the mask's
 * cells are coarser than a pavement, so the ground asked is clear of it.
 */
export const PARK_BEHIND_METRES = 2;

/**
 * How far from the camera street furniture is drawn, in metres: **120** —
 * #1536's level of detail. A lamp post is 6 cm across and a bollard 20 cm, a
 * pixel or two at that distance on the tablet's screen and less under the
 * fog, so beyond it nothing is drawn at all; nearer, every piece is.
 */
export const FURNITURE_DRAW_METRES = 120;

/** How wide a front path is, in metres: **1.2** — a door's metre and a little either side. */
export const DOOR_PATH_WIDTH_METRES = 1.2;

/** How far above the ground a front path stands, in metres: **0.03** — a side road's lift. */
export const DOOR_PATH_LIFT_METRES = 0.03;

/**
 * How fast a front path may fall from the pavement's top towards the ground,
 * in metres a metre: **0.25** — so the kerb's 0.12 m and the verge's 0.25 m
 * drop (`landform.ts` §`VERGE_DROP_METRES`) are taken over about a metre and
 * a half, rather than as a step down off the pavement's back.
 */
export const DOOR_PATH_FALL = 0.25;

/** How far a front path's sections are apart, at most, in metres: **1**. */
const DOOR_PATH_STEP_METRES = 1;

/**
 * How far under the pavement's back edge a front path starts, in metres:
 * **0.3** — so a bend, where the pavement's edge and the path's square end
 * part a little, leaves no grass between them.
 */
const DOOR_PATH_UNDER_PAVEMENT_METRES = 0.3;

/** How far below the ground a front path's skirts reach, in metres: **0.1**. */
const DOOR_PATH_SKIRT_METRES = 0.1;

/**
 * The longest front path laid, in metres: **8** — a church's, the furthest
 * door from the pavement (`settlements.ts` §`CHURCH_SETBACK_METRES` less its
 * tower's reach, 7.8 m at most); a longer one is not laid, so the bound below
 * holds by construction.
 */
const DOOR_PATH_MOST_METRES = 8;

/**
 * The most triangles one village's front paths can be: **960** — every plot
 * but the two at its crossroads built (`settlements.ts` §`everyVillagePlot`),
 * each path at its longest, {@link DOOR_PATH_MOST_METRES} in
 * {@link DOOR_PATH_STEP_METRES} sections of six triangles (its top and its two
 * skirts). Two villages in a frame at most: 1 920.
 *
 * @test-facing held by `streets.test.ts`
 */
export const DOOR_PATH_TRIANGLES_PER_VILLAGE =
  (2 * (Math.floor(VILLAGE_METRES / PLOT_METRES) + 1) - 2) *
  6 *
  Math.ceil(DOOR_PATH_MOST_METRES / DOOR_PATH_STEP_METRES);

/** One front path — #1564: the plot it leads into, and its triangles. */
export interface DoorPath {
  /** Its plot's middle, on the odometer of the lap the street was built on, and its side. */
  readonly along: number;
  readonly side: 1 | -1;
  /** #4810: where its plot's building stands, corridor frame, and what it is. @see withoutEmptyPlots */
  readonly plot: { readonly x: number; readonly z: number; readonly kind: BuiltKind };
  readonly mesh: PavementMesh;
  /**
   * #1541: the path's middle, from the pavement to the door, on its top — `x,
   * y, z` a section, corridor frame — which a person may walk.
   */
  readonly walk: Float32Array;
}

/**
 * How far out from the kerb's face a person walks a pavement, in metres:
 * **0.9** — #1541: inside the pavement's 2 m, clear of the bollards at 0.35
 * and of the lamp posts and benches at its back.
 */
export const WALK_FROM_KERB_METRES = 0.9;

/** One village's street: which village, where along the road, its pavements and what stands on them. */
export interface VillageStreet {
  /**
   * The village's site on the route's first lap: one street per place,
   * whichever lap. Since #1637 a city centre's street piece is `−1 −` its
   * piece's index, so the two never share one.
   */
  readonly wrappedSite: number;
  /**
   * #5034: where it lies, as a number: no two streets', nor two pieces of one,
   * are the same (@see placeOf), which {@link wrappedSite} does not say of the
   * pieces of a cut street, nor of the streets on two ways out of a junction.
   */
  readonly place: number;
  /** Where its pavements start and end, on the odometer of the lap they were found on. */
  readonly from: number;
  readonly to: number;
  readonly pavement: PavementMesh;
  /** #1536: the lamp posts, bollards, benches and bins on its pavements, and nowhere else. */
  readonly furniture: readonly FurnitureItem[];
  /** #1564: a path from the pavement to each built plot's front door, in plot order. */
  readonly doorPaths: readonly DoorPath[];
  /**
   * #1541: each unbroken run of its pavements as the line a person walks —
   * {@link WALK_FROM_KERB_METRES} out from the kerb, on the pavement's top,
   * `x, y, z` a section, corridor frame.
   */
  readonly walks: readonly Float32Array[];
  /**
   * #1620: how wide the pavement under each of {@link walks} is, kerb
   * included, in metres — its street's rule's (#1637), one a walk. The
   * pavement reaches {@link WALK_FROM_KERB_METRES} in from a walk and the rest
   * of this out from it, which `people.ts` §`clearOfPavements` reads.
   */
  readonly walkWidths: readonly number[];
  /**
   * #3319: the odometer of each point of each of {@link walks}, unwrapped, one
   * a point — the road's measure the furniture is spaced by (`furnish`), which
   * a walk's own length is not on a bend: longer outside it, shorter inside.
   */
  readonly walkAlongs: readonly Float64Array[];
  /**
   * #1624: where a holiday's decorations may stand in this village — its
   * lamp posts, doorsteps, eaves and crossroads green, never its church
   * plot (`decorations.ts` §`villageAnchors`). Built with the street, once.
   */
  readonly anchors: readonly DecorationAnchor[];
  /**
   * #4810: the street as it was laid, where this is that street with the front
   * paths of its empty plots taken off ({@link withoutEmptyPlots}): what is
   * placed by all of its paths is placed by these, and stays where it was.
   */
  readonly whole?: VillageStreet;
  /**
   * #4560: where its tail was cut off behind the drawn road, on its own
   * odometer: its {@link pavement}, {@link furniture}, {@link doorPaths} and
   * {@link anchors} start there. {@link walks} are still the whole street's, so
   * nobody walking it is moved. @see withoutTails, onCutTail
   */
  readonly cutAt?: number;
}

/** How near a plot's building an empty plot is the same one, in metres: a lap apart they differ by a rounding. */
const SAME_PLOT_METRES = 1;

/** Each street as it was built, by its front paths. @see withoutEmptyPlots */
const builtStreets = new WeakMap<VillageStreet, VillageStreet[]>();

/** A front path as it is walked to a raised floor, by the path. @see toSteps */
const raisedPaths = new WeakMap<DoorPath, DoorPath>();

/** How far a floor may stand over the end of its front path before it has steps to it, in metres. */
const DOOR_STEP_UP_METRES = 0.3;

/** How far in front of a plot's point the steps to a raised door end: `buildings.ts` §`DOOR_FLIGHT`. */
const FLIGHT_FOOT_METRES = STRUCTURE_FOOTPRINTS.building.front + DOOR_FLIGHT_METRES;

/**
 * `path` as it is walked where the house's `floor` stands over it on a base —
 * #4810: as far as the foot of the steps to its door, which are the house's own
 * and not the path's, where whoever walks it turns. Laid as it was, on under
 * them. A shop has no steps (`settlements.ts` §`doorRiseOf`), so its path is walked
 * to its door, however high (#4949). `path` itself where the floor is no more than
 * a doorstep up.
 */
function toSteps(path: DoorPath, floor: number): DoorPath {
  const { walk, plot } = path;
  if (floor - (walk.at(-2) as number) <= DOOR_STEP_UP_METRES) return path;
  return entryOf(raisedPaths, path, () => {
    let end = walk.length;
    while (
      plot.kind === 'building' &&
      end > 6 &&
      Math.hypot((walk[end - 3] as number) - plot.x, (walk[end - 1] as number) - plot.z) <
        FLIGHT_FOOT_METRES
    ) {
      end -= 3;
    }
    return { ...path, walk: walk.slice(0, end) };
  });
}

/**
 * `streets` as `floors` leave them — #4810. An empty plot has no front path, nor
 * what a holiday stands at its door: it is a gap in the row, and a path led to
 * nothing, with people walking it. The path of a house raised on its base is
 * walked {@link toSteps}. The same object for the same street and plots, so a
 * renderer still tells "the same streets" by identity; `streets` itself where
 * nothing changes.
 */
export function withoutEmptyPlots(
  streets: readonly VillageStreet[],
  floors: readonly HouseFloor[],
): readonly VillageStreet[] {
  if (floors.length === 0) return streets;
  let changed = false;
  const kept = streets.map((street) => {
    const paths = street.doorPaths.map((path) => {
      const { x, z } = path.plot;
      const plot = floors.find((each) => Math.hypot(x - each.x, z - each.z) < SAME_PLOT_METRES);
      if (plot === undefined) return path;
      return Number.isNaN(plot.floor) ? undefined : toSteps(path, plot.floor);
    });
    if (paths.every((path, index) => path === street.doorPaths[index])) return street;
    changed = true;
    // A path to a raised floor is one object, and so a street is told by its paths.
    const known = entryOf(builtStreets, street, () => [] as VillageStreet[]);
    const doorPaths = paths.filter((path) => path !== undefined);
    let less = known.find(
      (each) =>
        each.doorPaths.length === doorPaths.length &&
        each.doorPaths.every((path, index) => path === doorPaths[index]),
    );
    if (less === undefined) {
      less = {
        ...street,
        doorPaths,
        // Its doorstep and its eave stand at its path's end (`decorations.ts`
        // §`villageAnchors`), at the ground's height there: not a raised door's.
        anchors: street.anchors.filter(
          ({ x, z }) =>
            !street.doorPaths.some(
              (path, index) =>
                path !== paths[index] && path.walk.at(-3) === x && path.walk.at(-1) === z,
            ),
        ),
        whole: street.whole ?? street,
      };
      known.push(less);
    }
    return less;
  });
  return changed ? kept : streets;
}

/** One village's street, or `null` where its site has no village or no pavement. */
type Known = VillageStreet | null;

/**
 * Every street of each route, by site, built on first sight — per
 * {@link PavementSides} and land-class mask, both of which a ride fixes when
 * it starts: since #1564 a street's front paths stand on the ground the mask
 * levels. Since #1637 per urban class and mapped junctions too, which a ride
 * also fixes when it starts; with no class, under {@link NO_CLASS}. @see the header
 */
const built = new WeakMap<
  object,
  WeakMap<
    readonly Junction[],
    WeakMap<LandClassMask, WeakMap<PavementSides, WeakMap<RouteProfile, Map<number, Known>>>>
  >
>();

/**
 * How many benches stand on one pavement before the next one laid: that
 * bench's turn ({@link furnitureLookAt}), and what stands beside it — #4668.
 *
 * Counted along the pavement and not in a piece's own furniture, so where a
 * street is cut does not start the turns again. A village's cut street carries
 * its count from each piece to the next ({@link CutPiece}). A city centre's
 * pieces are built in whatever order a ride meets them, so each starts at the
 * benches a whole pavement has before it: two a piece
 * ({@link CITY_STREET_METRES} by {@link CITY_BENCH_SPACING_METRES}).
 */
interface BenchCount {
  benches: number;
}

/** One piece of a cut street, and the benches on each pavement (+1's, −1's) up to its end — #4668. */
interface CutPiece {
  readonly street: Known;
  readonly benches: readonly [number, number];
}

/** The key {@link built} files a street laid with no urban class under. */
const NO_CLASS = Object.freeze({});

/** No mapped junction: the key {@link built} files a street laid without any under. */
const NO_JUNCTIONS: readonly Junction[] = Object.freeze([]);

/** No cut: a village's street whole, as every ride but an open-world one lays it. */
const NO_CUTS: readonly number[] = Object.freeze([]);

/** The whole of the road: a street laid with no cut. @see streetOf */
const WHOLE = Object.freeze({ from: Number.NEGATIVE_INFINITY, to: Number.POSITIVE_INFINITY });

/**
 * The pieces of each cut street, by the map of whole streets they were cut
 * from, under `site:from:to` — #3095 — and the benches before it. @see streetsAt
 */
const pieces = new WeakMap<Map<number, Known>, Map<string, CutPiece>>();

/** `map`'s entry for `key`, made on first ask. */
function entryOf<K extends object, V>(map: WeakMap<K, V>, key: K, made: () => V): V {
  let found = map.get(key);
  if (found === undefined) {
    found = made();
    map.set(key, found);
  }
  return found;
}

/**
 * Every village street whose pavements overlap the odometer span
 * `[fromMetres, toMetres)`, each once however many laps of a loop the span
 * covers. The same objects every call, so a renderer can tell "the same
 * streets" from "different ones" by identity.
 *
 * Since #1637, with the ride's urban class, every piece of a city centre's
 * street there too, after the villages (@see the header); `junctions` are the
 * corridor's mapped ones (`cross-streets.ts` §`mappedJunctions`), over whose
 * mouths a city's pavement is broken. With no class there are none.
 */
export function streetsAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  fromMetres: number,
  toMetres: number,
  sides: PavementSides = NO_PAVEMENT_DATA,
  land: LandClassMask = NO_LAND_CLASS,
  urban?: UrbanClassMap,
  junctions: readonly Junction[] = NO_JUNCTIONS,
  /**
   * #3095: where an open-world ride's junctions are on this profile: a
   * village's street that reaches across one is laid as a piece either side
   * of it, each from the one cut to the next. The street on from a junction
   * runs along whichever way the route takes, so the scene draws the pieces
   * past one along every way out (`scene.ts` §`withVillageStreetsOnWays`),
   * and a choice moves none of them. None on every other ride.
   */
  cuts: readonly number[] = NO_CUTS,
): readonly VillageStreet[] {
  // #3055: counted in ride distance on an open-world view. @see siteSpacing
  const { sites, span, shift } = siteSpacing(profile);
  const reach = VILLAGE_METRES / 2 + PLOT_METRES;
  const first = Math.floor((fromMetres - reach + shift) / span);
  // Never more sites than the route has — `settlements.ts` §`settlementsAt`'s bound.
  const last = Math.min(Math.floor((toMetres + reach + shift) / span), first + sites + 1);
  const byJunctions = entryOf(built, urban ?? NO_CLASS, () => new WeakMap());
  const byLand = entryOf(byJunctions, junctions, () => new WeakMap());
  const bySides = entryOf(byLand, land, () => new WeakMap());
  const byProfile = entryOf(bySides, sides, () => new WeakMap());
  const known = entryOf(byProfile, profile, () => new Map<number, Known>());
  const found: VillageStreet[] = [];
  for (let index = first; index <= last; index += 1) {
    const site = siteAt(profile, seed, index);
    if (site === undefined || site.kind !== 'village') continue;
    // #1546: a village not built on mapped land has no street either.
    if (siteOnMappedLand(profile, origin, site, land)) continue;
    let street = known.get(site.wrappedSite);
    if (street === undefined) {
      street = streetOf(profile, origin, seed, site.wrappedSite, index, sides, land, urban);
      known.set(site.wrappedSite, street);
    }
    if (street === null || found.includes(street)) continue;
    // Where THIS lap's copy of it lies on the odometer.
    const lap = (index - site.wrappedSite) * span;
    const whole = street;
    const across = cuts.filter((cut) => cut > whole.from + lap && cut < whole.to + lap);
    if (across.length === 0) {
      if (street.from + lap < toMetres && street.to + lap >= fromMetres) found.push(street);
      continue;
    }
    // #3095: in pieces, one between every two cuts.
    const bounds = [
      Number.NEGATIVE_INFINITY,
      ...across.sort((a, b) => a - b).map((cut) => cut - lap),
      Number.POSITIVE_INFINITY,
    ];
    const cutFrom = entryOf(pieces, known, () => new Map<string, CutPiece>());
    // #4668: every piece in order, so each takes its benches' turns on from the last.
    let benches: readonly [number, number] = [0, 0];
    for (let at = 0; at + 1 < bounds.length; at += 1) {
      const clip = { from: bounds[at] as number, to: bounds[at + 1] as number };
      // #4668: and by the benches before it, which other cuts short of it change.
      const key = [site.wrappedSite, clip.from, clip.to, ...benches].join(':');
      let cut = cutFrom.get(key);
      if (cut === undefined) {
        const counts = [{ benches: benches[0] }, { benches: benches[1] }] as const;
        const street = streetOf(
          profile,
          origin,
          seed,
          site.wrappedSite,
          index,
          sides,
          land,
          urban,
          clip,
          counts,
        );
        cut = { street, benches: [counts[0].benches, counts[1].benches] };
        cutFrom.set(key, cut);
      }
      benches = cut.benches;
      const piece = cut.street;
      if (piece === null || found.includes(piece)) continue;
      if (piece.from + lap < toMetres && piece.to + lap >= fromMetres) found.push(piece);
    }
  }
  if (urban !== undefined) {
    cityStreetsAt(
      profile,
      origin,
      seed,
      fromMetres,
      toMetres,
      sides,
      land,
      urban,
      junctions,
      known,
      found,
    );
  }
  return found;
}

/**
 * #1637: every piece of a city centre's street overlapping `[fromMetres,
 * toMetres)`, into `found` — each once, whichever lap — built on first sight
 * into `known` under `−1 −` its piece's index. @see the header
 */
function cityStreetsAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  fromMetres: number,
  toMetres: number,
  sides: PavementSides,
  land: LandClassMask,
  urban: UrbanClassMap,
  junctions: readonly Junction[],
  known: Map<number, Known>,
  found: VillageStreet[],
): void {
  const total: number = profile.totalDistance;
  if (!(total > 0)) return;
  const pieces = Math.ceil(total / CITY_STREET_METRES);
  const firstLap = profile.loop ? Math.floor(fromMetres / total) : 0;
  const lastLap = profile.loop ? Math.floor(toMetres / total) : 0;
  for (let lap = firstLap; lap <= lastLap; lap += 1) {
    const offset = lap * total;
    const firstPiece = Math.max(0, Math.floor((fromMetres - offset) / CITY_STREET_METRES));
    const lastPiece = Math.min(pieces - 1, Math.floor((toMetres - offset) / CITY_STREET_METRES));
    for (let piece = firstPiece; piece <= lastPiece; piece += 1) {
      const key = -1 - piece;
      let street = known.get(key);
      if (street === undefined) {
        street = cityStreetOf(profile, origin, seed, piece, sides, land, urban, junctions);
        known.set(key, street);
      }
      if (street === null || found.includes(street)) continue;
      if (street.from + offset < toMetres && street.to + offset >= fromMetres) found.push(street);
    }
  }
}

/**
 * How far short of the far end of the road a frame draws a street's walk is
 * read against the ground, in metres: **10** — #4357. The ground's last rows
 * fan out round a bend, so a point a few metres short of the end may already
 * stand over another pass's ground. @see onTheDrawnRoad
 */
export const PAVEMENT_END_MARGIN_METRES = 10;

/**
 * How far off the drawn ground a street's walk may stand there, in metres:
 * **1** — #4357. A walk is on the pavement's top, 0.1 to 0.4 m over the ground
 * beside its own road; another pass's ground was 4 to 27 m off it. @see onTheDrawnRoad
 */
export const PAVEMENT_OFF_GROUND_METRES = 1;

/** The streets {@link onTheDrawnRoad} has taken off and not yet let back. */
const takenOff = new WeakSet<VillageStreet>();

/**
 * `streets` without any that reaches past the far end of the road a frame
 * draws, `toMetres` on the odometer, onto ground drawn for another pass —
 * #4357: any point of any of its walks within
 * {@link PAVEMENT_END_MARGIN_METRES} of that end or past it standing more than
 * {@link PAVEMENT_OFF_GROUND_METRES} off `ground`, the frame's ground mesh.
 * Where no ground is drawn under a point, nothing is read. `streets` itself
 * where none is taken off, so a frame whose streets are the last frame's
 * hands the same list.
 *
 * ⚠️ **Once off, off until the far end has passed it** — #4357's review. The
 * ground's last rows move as the far end advances, and read afresh each frame
 * a piece was shown and taken off on alternate frames: one piece 11 times in
 * 20 m of riding on `switchbacks()`, 37 m from the camera, the pavements' one
 * mesh built again at every turn. So a street taken off is not read again
 * until `toMetres` is {@link PAVEMENT_END_MARGIN_METRES} past its end: taken
 * off at most once a pass. @see the header
 */
export function onTheDrawnRoad(
  streets: readonly VillageStreet[],
  profile: RouteProfile,
  origin: CorridorOrigin,
  toMetres: number,
  ground: TerrainMesh,
): readonly VillageStreet[] {
  const total: number = profile.totalDistance;
  const near = toMetres - PAVEMENT_END_MARGIN_METRES;
  let kept: VillageStreet[] | undefined;
  streets.forEach((street, index) => {
    // The copy of it this frame holds: the last lap's that starts before the end.
    const lap =
      profile.loop && total > 0 ? Math.floor((toMetres - street.from) / total) * total : 0;
    let off = false;
    if (street.to + lap < near) takenOff.delete(street);
    else {
      off = takenOff.has(street) || reachesOffTheGround(street, profile, origin, lap, near, ground);
      if (off) takenOff.add(street);
    }
    if (off) kept ??= streets.slice(0, index);
    else kept?.push(street);
  });
  return kept ?? streets;
}

/**
 * Whether a point of `street`'s walks past `near`, with its lap, or the
 * pavement's outer edge beside it, stands off `ground`. The outer edge too:
 * round a bend the ground's last rows fan apart, and on `switchbacks()` the
 * edge 1 m short of the end stood 16.7 m over another pass's ground while the
 * walk beside it stood on its own.
 */
function reachesOffTheGround(
  street: VillageStreet,
  profile: RouteProfile,
  origin: CorridorOrigin,
  lap: number,
  near: number,
  ground: TerrainMesh,
): boolean {
  const under = groundHeightReader(ground);
  const off = (x: number, y: number, z: number): boolean =>
    Math.abs(y - under(x, z)) > PAVEMENT_OFF_GROUND_METRES;
  return street.walks.some((walk, index) => {
    const alongs = street.walkAlongs[index] as Float64Array;
    const out = (street.walkWidths[index] as number) - WALK_FROM_KERB_METRES;
    for (let point = 0; point < alongs.length; point += 1) {
      const along = alongs[point] as number;
      if (along + lap < near) continue;
      const x = walk[point * 3] as number;
      const y = walk[point * 3 + 1] as number;
      const z = walk[point * 3 + 2] as number;
      if (off(x, y, z)) return true;
      // Out from the road, on the walk's own side of it.
      const edge = outerEdge(profile, origin, along, x, z, out);
      if (edge !== undefined && off(edge.x, y, edge.z)) return true;
    }
    return false;
  });
}

/**
 * How far apart the places are where a street's tail may be cut, in metres:
 * **12** — #4560. The pavements are one mesh, built again at every cut, so a
 * cut is made once in this much riding and not once a metre. It takes as much
 * again of the pavement beside the drawn road at most, whose near end is 60 m
 * behind the rider. @see withoutTails
 */
export const TAIL_CUT_METRES = 12;

/** Each street {@link withoutTails} has cut, as it was last cut. */
const cutStreets = new WeakMap<VillageStreet, VillageStreet>();

/**
 * `streets` with the tail cut off each that reaches behind the near end of the
 * road a frame draws, `fromMetres` on the odometer, over ground drawn for
 * another pass — #4560: up to the last point of its walks there, or of the
 * pavement's outer edge beside one, more than {@link PAVEMENT_OFF_GROUND_METRES}
 * over `ground`, and on to the next {@link TAIL_CUT_METRES}. A tail UNDER that
 * ground is hidden by it and is kept, as is one over no drawn ground at all.
 * `streets` itself where none is cut.
 *
 * ⚠️ **Once cut, cut until the street is past the near end again** (a loop's
 * next lap), and only ever further on: @see onTheDrawnRoad for why.
 */
export function withoutTails(
  streets: readonly VillageStreet[],
  profile: RouteProfile,
  origin: CorridorOrigin,
  fromMetres: number,
  ground: TerrainMesh,
): readonly VillageStreet[] {
  const total: number = profile.totalDistance;
  let changed = false;
  const kept = streets.map((street) => {
    // The copy of it the near end is in, or has passed: the last lap's that starts before it.
    const lap =
      profile.loop && total > 0 ? Math.floor((fromMetres - street.from) / total) * total : 0;
    if (!(street.from + lap < fromMetres && street.to + lap >= fromMetres)) {
      cutStreets.delete(street);
      return street;
    }
    let cut = cutStreets.get(street);
    const over = lastOverTheGround(
      street,
      profile,
      origin,
      cut?.cutAt ?? street.from,
      fromMetres - lap,
      ground,
    );
    if (over !== undefined) {
      const steps = Math.floor((over - street.from) / TAIL_CUT_METRES) + 1;
      cut = cutAtTail(street, street.from + steps * TAIL_CUT_METRES);
      cutStreets.set(street, cut);
    }
    if (cut === undefined) return street;
    changed = true;
    return cut;
  });
  return changed ? kept : streets;
}

/**
 * The furthest along of `street`'s walks' points from `from` to `to` that
 * stands over `ground` by more than {@link PAVEMENT_OFF_GROUND_METRES}, or has
 * the pavement's outer edge beside it do so.
 */
function lastOverTheGround(
  street: VillageStreet,
  profile: RouteProfile,
  origin: CorridorOrigin,
  from: number,
  to: number,
  ground: TerrainMesh,
): number | undefined {
  const under = groundHeightReader(ground);
  const over = (x: number, y: number, z: number): boolean =>
    y - under(x, z) > PAVEMENT_OFF_GROUND_METRES;
  let last: number | undefined;
  street.walks.forEach((walk, index) => {
    const alongs = street.walkAlongs[index] as Float64Array;
    const out = (street.walkWidths[index] as number) - WALK_FROM_KERB_METRES;
    // From the far end back, so the first found is this walk's last.
    for (let point = alongs.length - 1; point >= 0; point -= 1) {
      const along = alongs[point] as number;
      if (along >= to) continue;
      if (along < Math.max(from, last ?? from)) return;
      const x = walk[point * 3] as number;
      const y = walk[point * 3 + 1] as number;
      const z = walk[point * 3 + 2] as number;
      const edge = outerEdge(profile, origin, along, x, z, out);
      if (over(x, y, z) || (edge !== undefined && over(edge.x, y, edge.z))) {
        last = along;
        return;
      }
    }
  });
  return last;
}

/** The place `out` metres further from the road than the walk's point `(x, z)` at `along`. */
function outerEdge(
  profile: RouteProfile,
  origin: CorridorOrigin,
  along: number,
  x: number,
  z: number,
  out: number,
): { readonly x: number; readonly z: number } | undefined {
  const frame = drawnRoadFrame(profile, origin, distanceOnRoute(profile, along));
  if (frame === undefined) return undefined;
  const side = Math.sign((x - frame.x) * frame.normalX + (z - frame.z) * frame.normalZ);
  return { x: x + frame.normalX * side * out, z: z + frame.normalZ * side * out };
}

/** `street` from `cutAt` on. @see withoutTails */
function cutAtTail(street: VillageStreet, cutAt: number): VillageStreet {
  const cut = { ...street, whole: street.whole ?? street, cutAt };
  const kept = ({ x, z }: { readonly x: number; readonly z: number }): boolean =>
    !onCutTail(cut, x, z);
  return {
    ...cut,
    pavement: pavementFrom(street, cutAt),
    furniture: street.furniture.filter(kept),
    doorPaths: street.doorPaths.filter(({ along }) => along >= cutAt),
    anchors: street.anchors.filter(kept),
  };
}

/**
 * Whether `(x, z)` is on the tail cut off `street`, if any is: whether the
 * nearest point of its walks is there, and no further off than `within`, in
 * metres. @see withoutTails
 */
export function onCutTail(
  street: VillageStreet,
  x: number,
  z: number,
  within = Number.POSITIVE_INFINITY,
): boolean {
  const { cutAt } = street;
  if (cutAt === undefined) return false;
  let least = within * within;
  let nearest = cutAt;
  street.walks.forEach((walk, index) => {
    const alongs = street.walkAlongs[index] as Float64Array;
    for (let point = 0; point < alongs.length; point += 1) {
      const dx = (walk[point * 3] as number) - x;
      const dz = (walk[point * 3 + 2] as number) - z;
      const gap = dx * dx + dz * dz;
      if (gap >= least) continue;
      least = gap;
      nearest = alongs[point] as number;
    }
  });
  return nearest < cutAt;
}

/**
 * `street`'s pavement with no face of it short of `cutAt`, and the near end of
 * a strip cut through closed as it was. The strips are {@link MeshBuilder.strip}'s,
 * one a walk and in its order: three faces between every two sections, then the
 * strip's two ends, four corners and six indices each.
 */
function pavementFrom(street: VillageStreet, cutAt: number): PavementMesh {
  const { pavement } = street;
  const faces: number[] = [];
  /** Each near end to be closed: where its face is among `faces`, and the first face kept. */
  const closed: { readonly at: number; readonly first: number }[] = [];
  let face = 0;
  for (const alongs of street.walkAlongs) {
    const pieces = alongs.length - 1;
    const first = alongs.findIndex((along) => along >= cutAt);
    if (first >= 0 && first < pieces) {
      for (let each = first * 3; each < pieces * 3 + 2; each += 1) faces.push(face + each);
      if (first > 0) closed.push({ at: faces.length - 2, first: face + first * 3 });
    }
    face += pieces * 3 + 2;
  }
  const positions = new Float32Array(faces.length * 12);
  const normals = new Float32Array(faces.length * 12);
  const uvs = new Float32Array(faces.length * 8);
  const indices = new Uint32Array(faces.length * 6);
  faces.forEach((from, to) => {
    positions.set(pavement.positions.subarray(from * 12, from * 12 + 12), to * 12);
    normals.set(pavement.normals.subarray(from * 12, from * 12 + 12), to * 12);
    uvs.set(pavement.uvs.subarray(from * 8, from * 8 + 8), to * 8);
    for (let at = 0; at < 6; at += 1) {
      indices[to * 6 + at] = (pavement.indices[from * 6 + at] as number) + (to - from) * 4;
    }
  });
  for (const { at, first } of closed) {
    // Its corners are the kerb's foot and top and the back's, which begin the
    // first two faces of their kinds kept; the kerb's third corner is a section on.
    const kerb = first * 12;
    const back = (first + 2) * 12;
    positions.set(pavement.positions.subarray(kerb, kerb + 6), at * 12);
    positions.set(pavement.positions.subarray(back, back + 6), at * 12 + 6);
    const [x, , z] = positions.subarray(at * 12) as unknown as [number, number, number];
    const acrossX = (positions[at * 12 + 6] as number) - x;
    const acrossZ = (positions[at * 12 + 8] as number) - z;
    const onX = (pavement.positions[kerb + 6] as number) - x;
    const onZ = (pavement.positions[kerb + 8] as number) - z;
    // Square to the pavement's width, and away from the rest of the strip.
    const width = Math.hypot(acrossX, acrossZ) || 1;
    const away = acrossZ * onX - acrossX * onZ > 0 ? -1 : 1;
    for (let corner = 0; corner < 4; corner += 1) {
      normals[(at * 4 + corner) * 3] = (acrossZ / width) * away;
      normals[(at * 4 + corner) * 3 + 2] = (-acrossX / width) * away;
    }
  }
  return { positions, normals, uvs, indices };
}

/** Whether a city's pavement stands on `side` where the map says `here` — #1637. @see the header */
function citySide(here: PavementSide, side: 1 | -1): boolean {
  return here === 'unknown' || here === 'none' || onSide(here, side);
}

/**
 * Whether a city centre's pavement is laid on `side` of the road at `along`
 * — #1637's rule, the one {@link streetsAt} lays a city's street by: the
 * ride's urban class there is `city-centre`, and the map puts no sidewalk on
 * the other side only. With no class there is none. #2848's aprons
 * (`shop-aprons.ts`) stop at the back of it, {@link CITY_PAVEMENT_WIDTH_METRES}
 * out from the kerb's face.
 *
 * ⚠️ The rule, not the mesh: a city's pavement is also broken over a side
 * road's mouth and on water, where an apron is not laid either.
 */
export function cityPavementOn(
  profile: RouteProfile,
  urban: UrbanClassMap | undefined,
  sides: PavementSides,
  along: number,
  side: 1 | -1,
): boolean {
  return (
    urban !== undefined &&
    urban.classAt(distanceOnRoute(profile, along)) === 'city-centre' &&
    citySide(sides.sideAt(along), side)
  );
}

/** Half the span of road a mapped side road's mouth takes from a city's pavement on `side`; 0 for none. */
function mouthHalfOf(junction: Junction, side: 1 | -1): number {
  let half = 0;
  for (const arm of junction.arms) {
    if (arm.side !== side) continue;
    // An arm meeting the road at a slant crosses more of the pavement. #4592:
    // down to a bend's arm's 15°, its least; a hand-built arm along the road
    // (0° or 180°) is floored there rather than divided by nought.
    const slant = Math.max(
      Math.sin((BEND_ARM_LEAST_DEGREES * Math.PI) / 180),
      Math.sin((arm.angleDegrees * Math.PI) / 180),
    );
    half = Math.max(half, SIDE_ROAD_WIDTHS[arm.widthClass] / 2 / slant);
  }
  return half === 0 ? 0 : half + CITY_MOUTH_MARGIN_METRES;
}

/** Piece `piece` of a city centre's street, on the first lap, or `null` where none is laid. */
function cityStreetOf(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  piece: number,
  sides: PavementSides,
  land: LandClassMask,
  urban: UrbanClassMap,
  junctions: readonly Junction[],
): Known {
  const total: number = profile.totalDistance;
  const start = piece * CITY_STREET_METRES;
  const end = Math.min(total, start + CITY_STREET_METRES);
  // A piece's ends are no break in the street — but where a route that is not
  // a loop starts and ends.
  const cuts = [start, end].filter((at) => profile.loop || (at > 0 && at < total));
  const city = (along: number): boolean =>
    urban.classAt(distanceOnRoute(profile, along)) === 'city-centre';
  let any = false;
  for (let along = start; along <= end && !any; along += PAVEMENT_STEP_METRES) any = city(along);
  if (!any) return null;
  const mesh = new MeshBuilder();
  const furniture: FurnitureItem[] = [];
  const walks: Walks = { lines: [], widths: [], alongs: [] };
  for (const side of [1, -1] as const) {
    const mouths: { readonly from: number; readonly to: number }[] = [];
    for (const junction of junctions) {
      const half = mouthHalfOf(junction, side);
      if (half === 0) continue;
      // Its copy on this lap and on the laps either side, for a loop's seam.
      for (const lap of profile.loop ? [-total, 0, total] : [0]) {
        const at = junction.along + lap;
        if (at + half >= start && at - half <= end) mouths.push({ from: at - half, to: at + half });
      }
    }
    lay(
      mesh,
      furniture,
      profile,
      origin,
      seed,
      land,
      side,
      start,
      end,
      (along) => cityPavementOn(profile, urban, sides, along, side),
      mouths,
      walks,
      urban,
      cuts,
      { benches: piece * (CITY_STREET_METRES / CITY_BENCH_SPACING_METRES) },
    );
  }
  if (mesh.triangles === 0) return null;
  return {
    wrappedSite: -1 - piece,
    place: placeOf(profile, origin, start),
    from: start,
    to: end,
    pavement: mesh.done(),
    furniture,
    doorPaths: [],
    walks: walks.lines,
    walkWidths: walks.widths,
    walkAlongs: walks.alongs,
    anchors: [],
  };
}

/** How far past a cut a piece's own way is told by, metres: **20**, past the corner of any that turn there. */
const PAST_THE_CORNER_METRES = 20;

/**
 * {@link VillageStreet.place}: the metre of ground the ROUTE's own line crosses
 * `along` it — not the drawn road's, which rounds a corner another way when a
 * choice is made, nor the odometer, which an open-world view moves on.
 */
function placeOf(profile: RouteProfile, origin: CorridorOrigin, along: number): number {
  const on = Math.min(profile.totalDistance, Math.max(0, along));
  const { x, z } = localGroundPosition(origin, positionAt(profile, metres(on)));
  // Off the half, so a place on whole metres is not between two of them.
  return slotHash(0x5034, Math.floor(x + 0.37), Math.floor(z + 0.37));
}

/** The street of the village at `site` (unwrapped `index`), or `null` if it has no pavement. */
function streetOf(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  wrappedSite: number,
  index: number,
  sides: PavementSides,
  land: LandClassMask,
  urban: UrbanClassMap | undefined,
  /**
   * #3095: the stretch of the first lap's odometer it is laid within: the
   * whole road, but between two of an open-world ride's junctions where the
   * street reaches across one. @see streetsAt
   */
  clip: { readonly from: number; readonly to: number } = WHOLE,
  /** #4668: each pavement's benches before this piece, +1's and −1's; counted on as it is laid. */
  counts: readonly [BenchCount, BenchCount] = [{ benches: 0 }, { benches: 0 }],
): Known {
  const site = siteAt(profile, seed, index);
  if (site === undefined) return null;
  const { span } = siteSpacing(profile);
  // Built on the first lap's odometer, whichever lap it was first seen from.
  const lap = (index - wrappedSite) * span;
  const plots = villagePlots(seed, site);
  const mesh = new MeshBuilder();
  const furniture: FurnitureItem[] = [];
  const walks: Walks = { lines: [], widths: [], alongs: [] };
  let from = Number.POSITIVE_INFINITY;
  let to = Number.NEGATIVE_INFINITY;
  const spans = ([1, -1] as const).map((side) => {
    const mine = plots.filter((plot) => plot.side === side).map((plot) => plot.along - lap);
    if (mine.length === 0) return undefined;
    const start = Math.max(
      clip.from,
      Math.min(...mine) - PLOT_METRES / 2 + PAVEMENT_END_INSET_METRES,
    );
    const end = Math.min(clip.to, Math.max(...mine) + PLOT_METRES / 2 - PAVEMENT_END_INSET_METRES);
    return start < end ? { start, end } : undefined;
  });
  const street = streetSpan(spans);
  if (street === undefined) return null;
  // #3095: a piece's end at a cut is no end of the street, and has no bollards.
  const cutEnds = [clip.from, clip.to].filter(Number.isFinite);
  // #1565: the village's crossroads, at its centre, on this lap's odometer.
  const mouth = {
    from: site.centre - lap - VILLAGE_MOUTH_HALF_METRES,
    to: site.centre - lap + VILLAGE_MOUTH_HALF_METRES,
  };
  // #1551: whether any of the street's road was read. @see the header
  const read = wasRead(sides, street.start, street.end);
  const ways = waterways(profile, seed, land);
  const doorPaths: DoorPath[] = [];
  const doors: DoorOfPlot[] = [];
  for (const [at, side] of [
    [0, 1],
    [1, -1],
  ] as const) {
    const own = spans[at];
    let laid: boolean;
    let range: { readonly start: number; readonly end: number };
    let allowed: (along: number) => boolean = () => true;
    if (!read) {
      if (own === undefined) continue;
      range = own;
      laid = lay(
        mesh,
        furniture,
        profile,
        origin,
        seed,
        land,
        side,
        own.start,
        own.end,
        undefined,
        [mouth],
        walks,
        urban,
        cutEnds,
        counts[at],
      );
    } else {
      range = street;
      allowed = (along: number): boolean => {
        const here = sides.sideAt(along);
        if (here === 'unknown') return own !== undefined && along >= own.start && along <= own.end;
        return onSide(here, side);
      };
      laid = lay(
        mesh,
        furniture,
        profile,
        origin,
        seed,
        land,
        side,
        street.start,
        street.end,
        allowed,
        [mouth],
        walks,
        urban,
        cutEnds,
        counts[at],
      );
    }
    if (laid) {
      from = Math.min(from, read || own === undefined ? street.start : own.start);
      to = Math.max(to, read || own === undefined ? street.end : own.end);
      // #1564: wherever this side's pavement is laid in front of a door, a path to it.
      const paved = (along: number): boolean =>
        along >= range.start &&
        along <= range.end &&
        allowed(along) &&
        sectionAt(
          profile,
          origin,
          ways,
          side,
          along,
          false,
          streetRuleAt(profile, urban, along).width,
        ) !== undefined;
      for (const plot of plots) {
        if (plot.side !== side) continue;
        const path = doorPathOf(profile, origin, seed, ways, plot, lap, paved, land, urban);
        if (path !== undefined) {
          doorPaths.push(path);
          doors.push({ plot, path });
        }
      }
    }
  }
  if (mesh.triangles === 0) return null;
  const anchors = villageAnchors(profile, origin, seed, site, doors, furniture, land);
  return {
    wrappedSite,
    place: placeOf(
      profile,
      origin,
      Math.max(clip.from + PAST_THE_CORNER_METRES, site.centre - lap - site.half),
    ),
    from,
    to,
    pavement: mesh.done(),
    furniture,
    doorPaths,
    walks: walks.lines,
    walkWidths: walks.widths,
    walkAlongs: walks.alongs,
    anchors,
  };
}

/**
 * The front path of one built plot — #1564 — or `undefined` where it gets
 * none. `lap` turns the plot's odometer into the street's; `paved` says
 * whether the side's pavement is laid at a reading of the street's. @see the
 * header
 */
function doorPathOf(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  ways: ReturnType<typeof waterways>,
  plot: Plot,
  lap: number,
  paved: (along: number) => boolean,
  land: LandClassMask,
  urban: UrbanClassMap | undefined,
): DoorPath | undefined {
  if (!isBuiltKind(plot.kind)) return undefined;
  const door = frontDoorOf(plot.kind, plot.variant);
  if (door === null) return undefined;
  // The building as `settlements.ts` §`standing` places it: on the plot's
  // frame, `lateral` out on its side, turned to face the road.
  const frame = drawnRoadFrame(profile, origin, distanceOnRoute(profile, plot.along));
  if (frame === undefined) return undefined;
  const faceX = -frame.normalX * plot.side;
  const faceZ = -frame.normalZ * plot.side;
  const house = {
    x: frame.x + frame.normalX * plot.side * plot.lateral,
    z: frame.z + frame.normalZ * plot.side * plot.lateral,
    kind: plot.kind,
  };
  // A yaw about y takes building-local +z to the face and +x to (faceZ, −faceX).
  const rightX = faceZ;
  const rightZ = -faceX;
  const doorX = house.x + rightX * door.x + faceX * door.z;
  const doorZ = house.z + rightZ * door.x + faceZ * door.z;
  // #1637: from under the back of the pavement as it is laid in front of the plot.
  const width = streetRuleAt(profile, urban, plot.along - lap).width;
  const length =
    plot.lateral - door.z - (KERB_LATERAL_METRES + width - DOOR_PATH_UNDER_PAVEMENT_METRES);
  if (!(length > 0) || length > DOOR_PATH_MOST_METRES) return undefined;
  // From the pavement end, `s` = 0, to the door, `s` = `length`.
  const startX = doorX + faceX * length;
  const startZ = doorZ + faceZ * length;
  const mouth = nearestOnDrawnRoad(profile, origin, startX, startZ, width * 4);
  if (mouth === undefined || !paved(mouth.along)) return undefined;
  const pavementTop =
    drawnElevationAt(profile, mouth.along) - origin.elevation + KERB_HEIGHT_METRES;
  const steps = Math.ceil(length / DOOR_PATH_STEP_METRES);
  const half = DOOR_PATH_WIDTH_METRES / 2;
  const sections: PathSection[] = [];
  for (let step = 0; step <= steps; step += 1) {
    const s = (length * step) / steps;
    const x = startX - faceX * s;
    const z = startZ - faceZ * s;
    const near = nearestOnDrawnRoad(profile, origin, x, z, plot.lateral + PLOT_METRES);
    // Never on ANY stretch of the carriageway, never in water.
    if (near === undefined || near.distance < KERB_LATERAL_METRES) return undefined;
    if (inWater(ways, profile, near.along, near.lateral)) return undefined;
    const ground = terrainHeightAt(profile, origin, seed, near.along, near.lateral, land);
    const y = Math.max(
      ground + DOOR_PATH_LIFT_METRES,
      pavementTop - DOOR_PATH_LIFT_METRES - DOOR_PATH_FALL * s,
    );
    sections.push({
      s,
      leftX: x - rightX * half,
      leftZ: z - rightZ * half,
      rightX: x + rightX * half,
      rightZ: z + rightZ * half,
      y,
      foot: Math.min(y, ground) - DOOR_PATH_SKIRT_METRES,
    });
  }
  const mesh = new MeshBuilder();
  mesh.path(sections, { x: rightX, z: rightZ });
  // #1541: its middle, which a person walks — #1620: from the pavement's back,
  // on its top, and not from under it, where the path's start is
  // {@link DOOR_PATH_UNDER_PAVEMENT_METRES} hidden beneath the pavement and a
  // person on it would stand with their feet in the pavement.
  const walk: number[] = [
    startX - faceX * DOOR_PATH_UNDER_PAVEMENT_METRES,
    pavementTop,
    startZ - faceZ * DOOR_PATH_UNDER_PAVEMENT_METRES,
  ];
  for (const section of sections) {
    if (section.s <= DOOR_PATH_UNDER_PAVEMENT_METRES) continue;
    walk.push(
      (section.leftX + section.rightX) / 2,
      section.y,
      (section.leftZ + section.rightZ) / 2,
    );
  }
  return {
    along: plot.along - lap,
    side: plot.side,
    plot: house,
    mesh: mesh.done(),
    walk: Float32Array.from(walk),
  };
}

/**
 * The front path {@link streetsAt} would lay for `plot` (on the route's first
 * lap), where `paved` says the pavement is laid — by default everywhere.
 *
 * @test-facing `streets.test.ts` lays one across a stream and over a
 * hairpin's other leg, where the rules have something to refuse, which no
 * village a fixture builds reaches; a ride's paths come from
 * {@link streetsAt}, by the same function.
 */
export function doorPathFor(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  plot: Plot,
  paved: (along: number) => boolean = () => true,
  urban?: UrbanClassMap,
): DoorPath | undefined {
  return doorPathOf(
    profile,
    origin,
    seed,
    waterways(profile, seed, NO_LAND_CLASS),
    plot,
    0,
    paved,
    NO_LAND_CLASS,
    urban,
  );
}

/** One cross-section of a front path: its two edges, its top and its skirts' foot. */
interface PathSection {
  /** Metres from the pavement end. */
  readonly s: number;
  readonly leftX: number;
  readonly leftZ: number;
  readonly rightX: number;
  readonly rightZ: number;
  readonly y: number;
  readonly foot: number;
}

/** The whole street: from the first side's start to the last side's end. */
function streetSpan(
  spans: readonly ({ start: number; end: number } | undefined)[],
): { start: number; end: number } | undefined {
  let start = Number.POSITIVE_INFINITY;
  let end = Number.NEGATIVE_INFINITY;
  for (const span of spans) {
    if (span === undefined) continue;
    start = Math.min(start, span.start);
    end = Math.max(end, span.end);
  }
  return start <= end ? { start, end } : undefined;
}

/** Whether any section {@link lay} would take from `start` to `end` is on road that was read. */
function wasRead(sides: PavementSides, start: number, end: number): boolean {
  if (sides === NO_PAVEMENT_DATA) return false;
  const steps = Math.max(1, Math.ceil((end - start) / PAVEMENT_STEP_METRES));
  for (let step = 0; step <= steps; step += 1) {
    if (sides.sideAt(start + ((end - start) * step) / steps) !== 'unknown') return true;
  }
  return false;
}

/** Whether a mapped `here` puts a pavement on `side` (+1 the road's normal, its right). */
function onSide(here: PavementSide, side: 1 | -1): boolean {
  return here === 'both' || here === (side === 1 ? 'right' : 'left');
}

/**
 * A pavement on `side` of the road from `start` to `end` (odometer), with
 * every rule a village's obeys, or `undefined` where none of it may stand.
 *
 * @test-facing `streets.test.ts` lays one along a hairpin and across a stream,
 * where the rules have something to refuse; a ride's pavements come from
 * {@link streetsAt}, which lays them by the same function.
 */
export function pavementAlong(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  side: 1 | -1,
  start: number,
  end: number,
  urban?: UrbanClassMap,
): PavementMesh | undefined {
  const mesh = new MeshBuilder();
  return lay(
    mesh,
    [],
    profile,
    origin,
    seed,
    NO_LAND_CLASS,
    side,
    start,
    end,
    undefined,
    [],
    undefined,
    urban,
  )
    ? mesh.done()
    : undefined;
}

/**
 * The street furniture {@link pavementAlong}'s pavement would carry.
 *
 * @test-facing `streets.test.ts` furnishes a hairpin's and a stream's
 * pavements, where a run is refused or broken; a ride's comes from
 * {@link streetsAt}, by the same function.
 */
export function furnitureAlong(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  side: 1 | -1,
  start: number,
  end: number,
  urban?: UrbanClassMap,
): readonly FurnitureItem[] {
  const furniture: FurnitureItem[] = [];
  lay(
    new MeshBuilder(),
    furniture,
    profile,
    origin,
    seed,
    NO_LAND_CLASS,
    side,
    start,
    end,
    undefined,
    [],
    { lines: [], widths: [], alongs: [] },
    urban,
  );
  return furniture;
}

/** Each run's walk as {@link lay} lays it, and its pavement's width (#1620). */
interface Walks {
  readonly lines: Float32Array[];
  readonly widths: number[];
  readonly alongs: Float64Array[];
}

/** One cross-section of a pavement: where its three edges are, and which way is along. */
interface Section {
  readonly along: number;
  readonly innerX: number;
  readonly innerZ: number;
  readonly outerX: number;
  readonly outerZ: number;
  /** The road's height here: the kerb's foot. */
  readonly y: number;
  /** How high the kerb stands here: {@link KERB_HEIGHT_METRES}, or dropped beside a mouth (#1565). */
  readonly kerb: number;
  /** How wide the pavement is here, kerb included: its street's rule's (#1637). */
  readonly width: number;
  /** Out from the road, on this side. */
  readonly outX: number;
  readonly outZ: number;
}

/**
 * Lays one side's pavement from `start` to `end` (odometer), as strips broken
 * wherever a section is dropped, and furnishes each strip (#1536). Whether any
 * strip was laid.
 *
 * Since #1637 each section is laid by its street's rule ({@link streetRuleAt}),
 * and a strip is broken where the rule changes; a strip's end at one of
 * `cuts` is a city street piece's end rather than the street's, and has no
 * bollards.
 */
function lay(
  mesh: MeshBuilder,
  furniture: FurnitureItem[],
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  /** #2658: the ride's mask, so a pavement is kept out of the map's lakes as out of invented ones. */
  land: LandClassMask,
  side: 1 | -1,
  start: number,
  end: number,
  allowed: (along: number) => boolean = () => true,
  mouths: readonly { readonly from: number; readonly to: number }[] = [],
  walks: Walks = { lines: [], widths: [], alongs: [] },
  urban?: UrbanClassMap,
  cuts: readonly number[] = [],
  /** #4668: this pavement's benches so far. @see BenchCount */
  count: BenchCount = { benches: 0 },
): boolean {
  const ways = waterways(profile, seed, land);
  // #1565: no pavement over a side road's mouth, and a dropped kerb beside it.
  const inMouth = (along: number): boolean =>
    mouths.some((mouth) => along >= mouth.from && along <= mouth.to);
  const besideMouth = (along: number): boolean =>
    mouths.some(
      (mouth) =>
        along >= mouth.from - DROPPED_KERB_METRES && along <= mouth.to + DROPPED_KERB_METRES,
    );
  const steps = Math.max(1, Math.ceil((end - start) / PAVEMENT_STEP_METRES));
  const before = mesh.triangles;
  let run: Section[] = [];
  let rule = VILLAGE_STREET_RULE;
  const cut = (along: number): boolean => cuts.some((at) => Math.abs(at - along) < 1e-6);
  const close = (): void => {
    if (run.length >= 2) {
      mesh.strip(run, side);
      const first = (run[0] as Section).along;
      const last = (run[run.length - 1] as Section).along;
      furnish(run, furniture, rule, cut(first), cut(last), side, land, count);
      walks.lines.push(walkOf(run));
      walks.widths.push(rule.width);
      walks.alongs.push(Float64Array.from(run, (section) => section.along));
    }
    run = [];
  };
  for (let step = 0; step <= steps; step += 1) {
    const along = start + ((end - start) * step) / steps;
    const here = streetRuleAt(profile, urban, along);
    if (here !== rule) {
      close();
      rule = here;
    }
    const section =
      allowed(along) && !inMouth(along)
        ? sectionAt(profile, origin, ways, side, along, besideMouth(along), rule.width)
        : undefined;
    if (section === undefined) close();
    else run.push(section);
  }
  close();
  return mesh.triangles > before;
}

/** The cross-section at `along`, or `undefined` where a pavement may not stand. */
function sectionAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  ways: ReturnType<typeof waterways>,
  side: 1 | -1,
  along: number,
  dropped: boolean,
  width: number,
): Section | undefined {
  const wrapped = distanceOnRoute(profile, along);
  const frame = drawnRoadFrame(profile, origin, wrapped);
  if (frame === undefined) return undefined;
  const middle = KERB_LATERAL_METRES + width / 2;
  if (inWater(ways, profile, wrapped, middle * side)) return undefined;
  const outX = frame.normalX * side;
  const outZ = frame.normalZ * side;
  const outer = KERB_LATERAL_METRES + width;
  // Off EVERY stretch of the drawn road, at each of its three edges. @see the header
  for (const lateral of [KERB_LATERAL_METRES, middle, outer]) {
    const x = frame.x + outX * lateral;
    const z = frame.z + outZ * lateral;
    if (distanceToDrawnRoad(profile, origin, x, z, outer + 1) < KERB_LATERAL_METRES - CHORD_SLACK)
      return undefined;
  }
  return {
    along,
    innerX: frame.x + outX * KERB_LATERAL_METRES,
    innerZ: frame.z + outZ * KERB_LATERAL_METRES,
    outerX: frame.x + outX * outer,
    outerZ: frame.z + outZ * outer,
    y: drawnElevationAt(profile, wrapped) - origin.elevation,
    kerb: dropped ? DROPPED_KERB_HEIGHT_METRES : KERB_HEIGHT_METRES,
    width,
    outX,
    outZ,
  };
}

/**
 * The line a person walks along one unbroken run of pavement — #1541:
 * {@link WALK_FROM_KERB_METRES} out from the kerb's face, on the pavement's
 * top, a point a section.
 */
function walkOf(run: readonly Section[]): Float32Array {
  const walk = new Float32Array(run.length * 3);
  run.forEach((section, at) => {
    walk[at * 3] = section.innerX + section.outX * WALK_FROM_KERB_METRES;
    walk[at * 3 + 1] = section.y + section.kerb;
    walk[at * 3 + 2] = section.innerZ + section.outZ * WALK_FROM_KERB_METRES;
  });
  return walk;
}

/**
 * The street furniture of one unbroken run of pavement — #1536, by rule and
 * from nothing but the run itself, so a piece can only stand where the
 * pavement does:
 *
 * - **lamp posts** every {@link LAMP_SPACING_METRES} at the pavement's back,
 *   the first and last half a spacing in from the run's ends;
 * - a pair of **bollards** at each end, at the kerb
 *   ({@link BOLLARD_ENDS_METRES});
 * - one **bench** at the back, half-way between the two lamp posts nearest
 *   the run's middle (a quarter-spacing past a lone lamp post, so the two never stand
 *   together; at the run's middle where it has none), facing
 *   the road, and a **bin** {@link BIN_BESIDE_METRES} along from it — only on
 *   a run long enough to hold both clear of the bollards.
 *
 * Since #1637 by its street's `rule`: a city centre's lamp posts are
 * {@link CITY_LAMP_SPACING_METRES} apart, its benches and their bins one every
 * {@link CITY_BENCH_SPACING_METRES} (half-way between the first lamp post and
 * the second, and every three spacings on; the village's one bench on a run
 * too short for that), each at the back of its wider pavement; and an end
 * that is only a piece's end (`startCut`, `endCut`) has no bollards.
 */
function furnish(
  run: readonly Section[],
  into: FurnitureItem[],
  rule: StreetRule = VILLAGE_STREET_RULE,
  startCut = false,
  endCut = false,
  /** #4668: which pavement this is, and the ride's mask: what each piece looks like. @see furnitureLookAt */
  side: 1 | -1 = 1,
  land: LandClassMask = NO_LAND_CLASS,
  count: BenchCount = { benches: 0 },
): void {
  const start = (run[0] as Section).along;
  const end = (run[run.length - 1] as Section).along;
  const length = end - start;
  const city = rule.benchSpacing > 0;
  const place = (
    kind: FurnitureKind,
    along: number,
    fromKerb: number,
    turn = 0,
    inner = false,
  ): void => {
    // The two sections either side of `along`, and how far between them.
    let index = 0;
    while (index + 2 < run.length && (run[index + 1] as Section).along < along) index += 1;
    const a = run[index] as Section;
    const b = run[index + 1] as Section;
    const t =
      b.along === a.along ? 0 : Math.min(1, Math.max(0, (along - a.along) / (b.along - a.along)));
    const outX = a.outX + (b.outX - a.outX) * t;
    const outZ = a.outZ + (b.outZ - a.outZ) * t;
    const out = Math.hypot(outX, outZ) || 1;
    const x = a.innerX + (b.innerX - a.innerX) * t + (outX / out) * fromKerb;
    const z = a.innerZ + (b.innerZ - a.innerZ) * t + (outZ / out) * fromKerb;
    // #4668: the ground just behind the pavement, which is the park's or is not.
    const behind = rule.width - fromKerb + PARK_BEHIND_METRES;
    const park = land.classAt(x + (outX / out) * behind, z + (outZ / out) * behind) === 'park';
    const look = furnitureLookAt(kind, turn, side, { park, city, inner });
    into.push({
      kind,
      x,
      y: a.y + (b.y - a.y) * t + a.kerb + (b.kerb - a.kerb) * t,
      z,
      // Facing the road: back along `out`.
      rotation: Math.atan2(-outX / out, -outZ / out),
      ...(look === undefined ? {} : { look }),
    });
  };
  const back = rule.width;
  const spacing = rule.lampSpacing;
  const lamps: number[] = [];
  for (let along = start + spacing / 2; along <= end - spacing / 2 + 1e-9; along += spacing) {
    lamps.push(along);
    place('lamp-post', along, back - LAMP_SETBACK_METRES);
  }
  BOLLARD_ENDS_METRES.forEach((inset, pair) => {
    if (length < 2 * inset) return;
    // #4668: an end's turn is its place along the road, a lamp spacing a step.
    const turnAt = (along: number): number => Math.floor(along / LAMP_SPACING_METRES);
    if (!startCut) {
      place('bollard', start + inset, BOLLARD_INSET_METRES, turnAt(start), pair === 1);
    }
    if (!endCut) {
      place('bollard', end - inset, BOLLARD_INSET_METRES, turnAt(end) + 1, pair === 1);
    }
  });
  const clear = (BOLLARD_ENDS_METRES[1] as number) + 1;
  if (length < 2 * (clear + BIN_BESIDE_METRES)) return;
  const benches: number[] = [];
  // #1637: a city's, every `benchSpacing`, between the lamp posts.
  const every = rule.benchSpacing > 0 ? Math.round(rule.benchSpacing / spacing) : 0;
  for (let pair = 0; every > 0 && pair + 1 < lamps.length; pair += every) {
    benches.push(((lamps[pair] as number) + (lamps[pair + 1] as number)) / 2);
  }
  if (benches.length === 0) {
    const pair = Math.max(0, Math.floor((lamps.length - 2) / 2));
    benches.push(
      lamps.length >= 2
        ? ((lamps[pair] as number) + (lamps[pair + 1] as number)) / 2
        : lamps.length === 1
          ? (lamps[0] as number) + spacing / 4
          : (start + end) / 2,
    );
  }
  // #4668: a bench and what stands beside it take the pavement's next turn.
  for (const bench of benches) {
    const turn = count.benches;
    count.benches += 1;
    place('bench', bench, back - BENCH_SETBACK_METRES, turn);
    place('bin', bench + BIN_BESIDE_METRES, back - BENCH_SETBACK_METRES, turn);
  }
}

/**
 * How much nearer than the road's half-width the kerb's own foot may read:
 * **2 cm**. `distanceToDrawnRoad` measures to two-metre CHORDS of the drawn
 * road, which lie inside the arc, so a point exactly on the road's edge reads a
 * little nearer than it is on a bend (4 cm at a 10 m radius, its own note).
 * Without this the kerb's foot, which stands on the edge by design, would drop
 * a section on every gentle curve; with it a section whose foot is truly more
 * than 2 cm into the carriageway is still dropped.
 */
const CHORD_SLACK = 0.02;

/** Triangles, growing. */
class MeshBuilder {
  readonly #positions: number[] = [];
  readonly #normals: number[] = [];
  readonly #uvs: number[] = [];
  readonly #indices: number[] = [];

  get triangles(): number {
    return this.#indices.length / 3;
  }

  /** One unbroken run of sections: the kerb face, the top, the back face and both ends. */
  strip(run: readonly Section[], side: 1 | -1): void {
    const top = (section: Section): number => section.y + section.kerb;
    const foot = (section: Section): number => section.y - PAVEMENT_FOOTING_METRES;
    const first = run[0] as Section;
    const last = run[run.length - 1] as Section;
    for (let index = 0; index + 1 < run.length; index += 1) {
      const a = run[index] as Section;
      const b = run[index + 1] as Section;
      // The kerb's face, looking at the road.
      this.#quad(
        [a.innerX, a.y, a.innerZ, a.along, 0],
        [a.innerX, top(a), a.innerZ, a.along, a.kerb],
        [b.innerX, b.y, b.innerZ, b.along, 0],
        [b.innerX, top(b), b.innerZ, b.along, b.kerb],
        [-(a.outX + b.outX) / 2, 0, -(a.outZ + b.outZ) / 2],
      );
      // The pavement, looking up.
      this.#quad(
        [a.innerX, top(a), a.innerZ, a.along, 0],
        [a.outerX, top(a), a.outerZ, a.along, a.width],
        [b.innerX, top(b), b.innerZ, b.along, 0],
        [b.outerX, top(b), b.outerZ, b.along, b.width],
        [0, 1, 0],
      );
      // The back, looking away from the road.
      this.#quad(
        [a.outerX, foot(a), a.outerZ, a.along, -PAVEMENT_FOOTING_METRES],
        [a.outerX, top(a), a.outerZ, a.along, KERB_HEIGHT_METRES],
        [b.outerX, foot(b), b.outerZ, b.along, -PAVEMENT_FOOTING_METRES],
        [b.outerX, top(b), b.outerZ, b.along, KERB_HEIGHT_METRES],
        [(a.outX + b.outX) / 2, 0, (a.outZ + b.outZ) / 2],
      );
    }
    // The two ends, each looking along the road away from the strip. The
    // road's direction is the normal turned back a quarter: (normalZ, −normalX),
    // and `out` is the normal times the side.
    for (const [end, sign] of [
      [first, -1],
      [last, 1],
    ] as const) {
      const ax = end.outZ * side * sign;
      const az = -end.outX * side * sign;
      this.#quad(
        [end.innerX, end.y, end.innerZ, 0, 0],
        [end.innerX, top(end), end.innerZ, 0, KERB_HEIGHT_METRES],
        [end.outerX, foot(end), end.outerZ, end.width, -PAVEMENT_FOOTING_METRES],
        [end.outerX, top(end), end.outerZ, end.width, KERB_HEIGHT_METRES],
        [ax, 0, az],
      );
    }
  }

  /** One front path's run of sections: its top, and a skirt down each edge. @see doorPathOf */
  path(run: readonly PathSection[], right: { readonly x: number; readonly z: number }): void {
    for (let index = 0; index + 1 < run.length; index += 1) {
      const a = run[index] as PathSection;
      const b = run[index + 1] as PathSection;
      // The top, looking up: across in `u`, along in `v`.
      this.#quad(
        [a.leftX, a.y, a.leftZ, 0, a.s],
        [a.rightX, a.y, a.rightZ, DOOR_PATH_WIDTH_METRES, a.s],
        [b.leftX, b.y, b.leftZ, 0, b.s],
        [b.rightX, b.y, b.rightZ, DOOR_PATH_WIDTH_METRES, b.s],
        [0, 1, 0],
      );
      // The skirts, each looking out from its edge.
      for (const sign of [-1, 1] as const) {
        const ax = sign === -1 ? a.leftX : a.rightX;
        const az = sign === -1 ? a.leftZ : a.rightZ;
        const bx = sign === -1 ? b.leftX : b.rightX;
        const bz = sign === -1 ? b.leftZ : b.rightZ;
        this.#quad(
          [ax, a.foot, az, a.s, a.foot - a.y],
          [ax, a.y, az, a.s, 0],
          [bx, b.foot, bz, b.s, b.foot - b.y],
          [bx, b.y, bz, b.s, 0],
          [right.x * sign, 0, right.z * sign],
        );
      }
    }
  }

  /**
   * Two triangles over `a0 a1 b1 b0`, each corner `[x, y, z, u, v]`, wound so
   * the face is seen from the side `facing` points to.
   */
  #quad(
    a0: readonly [number, number, number, number, number],
    a1: readonly [number, number, number, number, number],
    b0: readonly [number, number, number, number, number],
    b1: readonly [number, number, number, number, number],
    facing: readonly [number, number, number],
  ): void {
    const base = this.#positions.length / 3;
    const length = Math.hypot(facing[0], facing[1], facing[2]) || 1;
    for (const corner of [a0, a1, b0, b1]) {
      this.#positions.push(corner[0], corner[1], corner[2]);
      this.#normals.push(facing[0] / length, facing[1] / length, facing[2] / length);
      this.#uvs.push(corner[3], corner[4]);
    }
    // The geometric normal of (a0, b0, a1) against the one wanted.
    const ex = b0[0] - a0[0];
    const ey = b0[1] - a0[1];
    const ez = b0[2] - a0[2];
    const fx = a1[0] - a0[0];
    const fy = a1[1] - a0[1];
    const fz = a1[2] - a0[2];
    const nx = ey * fz - ez * fy;
    const ny = ez * fx - ex * fz;
    const nz = ex * fy - ey * fx;
    const agrees = nx * facing[0] + ny * facing[1] + nz * facing[2] >= 0;
    const [p, q, r, s] = [base, base + 1, base + 2, base + 3];
    if (agrees) this.#indices.push(p, r, q, q, r, s);
    else this.#indices.push(p, q, r, q, s, r);
  }

  done(): PavementMesh {
    return {
      positions: new Float32Array(this.#positions),
      normals: new Float32Array(this.#normals),
      uvs: new Float32Array(this.#uvs),
      indices: new Uint32Array(this.#indices),
    };
  }
}
