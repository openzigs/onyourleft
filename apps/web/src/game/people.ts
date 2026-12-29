// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * People walking and running — #1541: where they walk, how many, and where
 * each one is at a given second of the ride. Draws nothing:
 * `three-renderer.ts` §`PeopleBelt` draws what {@link peopleAt} places.
 *
 * ## Where people walk
 *
 * Only where a person may walk, and nowhere else:
 *
 * - a village's **pavements**, along the line `streets.ts` §`walkOf` gives
 *   each unbroken run, and its **front paths** (#1564), between the pavement
 *   and the door (`streets.ts` §`DoorPath.walk`);
 * - the corridor's mapped **footways** (#1551's `footways.ts`
 *   §`footwayNetworkSteps`, crossings already out), on the ground beside them;
 * - since #2969, on a ride that asks (a built-in level's round, which has
 *   neither), both **verges** of the road ({@link vergeWalks}).
 *
 * Each is a {@link WalkLine}. A person walks one line to its end and back,
 * so they never step off it.
 *
 * ## ⚠️ Never on the carriageway — the rule
 *
 * Every place a person is put is first held off EVERY stretch of the drawn
 * road by {@link PERSON_CLEARANCE_METRES} — the road's half-width and a
 * person's half-width (`road-grid.ts` §`distanceToDrawnRoad`). Twice: a line
 * is broken where a point of it fails ({@link walkLine}), so a walker turns
 * back before the kerb rather than vanishing at it; and a person placed
 * between two kept points that still fails (the inside of a bend between two
 * points 2 m apart) is not drawn ({@link peopleAt}). The browser gate holds
 * what the renderer DREW to it, and its control is {@link PeopleOptions.rule}
 * off: a mapped sidewalk a little nearer the road than a person's half-width
 * then puts somebody's shoulder over the kerb line.
 *
 * **And off every drawn side road** (#1619), by the same half-width off its
 * edge ({@link besideSideRoads}): OSM often marks a sidewalk's crossing of a
 * side street as a node rather than a `footway=crossing` way, so the mapped
 * line runs on across the mouth. A mapped footway is broken over the
 * corridor's mapped junctions' arms once ({@link footwayWalks}); a person
 * still on any side road the frame draws — a village's crossroads too — is
 * not drawn. A village's pavement is already broken over its mouths
 * (`streets.ts`).
 *
 * ## A pavement walked once — #1620
 *
 * Where a village's (or a city centre's) pavement is laid on the side a
 * sidewalk is mapped (#1551), the mapped line and the pavement's own walk
 * would both be walked, and a person on the mapped one stands on the ground
 * under the pavement, a kerb's height below its top. So a mapped footway is
 * broken wherever it is ON a drawn pavement ({@link clearOfPavements}): the
 * pavement's own walk carries its people, at its own density and on its top,
 * and the mapped line carries its people everywhere else.
 *
 * ## Who walks, and how many
 *
 * By settlement size (phase A) and land use (phase B), in people per metre of
 * line ({@link PEOPLE_PER_METRE}): a village's pavements by how many of its
 * houses have a front path; a mapped footway by the land at its middle
 * (`land-class.ts`) and, on built-up land, its `kind` (commercial busier than
 * residential). **Runners** keep to paths and parks
 * ({@link RUNNER_SHARE}): a sidewalk, a pavement and a front path have none.
 *
 * ## Where each one is — a function of the second, not a walk forward
 *
 * A line's people are seeded from the line and their slot, so the same
 * second of the same ride puts everybody in the same place whatever was drawn
 * before, as `scatter.ts` places its trees. Each one's start, speed, height,
 * gait and look are drawn from `seeded.ts`; where they are is their start plus
 * their speed times the ride's clock, folded back and forth along the line.
 * Their gait's phase advances by the ground covered over their stride
 * (`gait.ts` §`STRIDE_PER_HEIGHT`), so a foot does not slide. A ride that is
 * held holds them, as #625's breath is held.
 *
 * ## The budget — the issue's
 *
 * At most {@link PEOPLE_NEAR_MAX} people within {@link PEOPLE_NEAR_METRES} of
 * the rider, and at most {@link PEOPLE_FAR_MAX} more out to
 * {@link PEOPLE_FAR_METRES}; the nearest first. Since #5034 all of them are
 * bodies, at the level of detail how far they are asks for, in one instanced
 * draw of at most 32 000 triangles (`people-levels.ts`); the farther
 * ones were flat pictures until then. A rung that draws no people asks for none.
 * Since #3285 the people who are not walking — `still-people.ts`' sitters,
 * spectators and standers — are in the same count ({@link PeopleOptions.still}).
 *
 * ⚠️ **Location data** (ADR 0004 D): nothing here formats a message.
 *
 * Pure, and names no rendering library.
 */

import type { RouteProfile } from '@onyourleft/domain';

import { SIDE_ROAD_WIDTHS, mappedJunctions, type Junction, type SideRoad } from './cross-streets';
import { FOOTWAY_MAX_LINES, FOOTWAY_MAX_METRES, footwayNetworkSteps } from './footways';
import { STRIDE_PER_HEIGHT, wrappedPhase, type Gait, type Motion } from './gait';
import { kindAt, type LandClassMask } from './land-class';
import { terrainHeightAt } from './landform';
import { BARE_FROM_WINTER } from './bare-trees';
import type { PersonBuild } from './people-file';
import type { Nature } from './season';
import { distanceToDrawnRoad, drawnRoadPoints, nearestOnDrawnRoad } from './road-grid';
import { scatterSeed } from './scatter';
import { slotHash, uniformFrom } from './seeded';
import { PLOT_METRES, VILLAGE_METRES } from './settlements';
import { finished, type Steps } from './steps';
import { WALK_FROM_KERB_METRES, type VillageStreet } from './streets';
import { ROAD_WIDTH_METRES, type CorridorOrigin } from './terrain';
import { CORRIDOR_HALF_WIDTH_METRES, type WorldCorridor } from './world-data/corridor';

/** The most people within {@link PEOPLE_NEAR_METRES}: **16** — #1541's "at most 16 people within 60 m". */
export const PEOPLE_NEAR_MAX = 16;

/** How near the rider a person is one of the near ones, in metres: **60** — #1541's. */
export const PEOPLE_NEAR_METRES = 60;

/**
 * How far from the rider a person is drawn at all, in metres: **150** — beyond
 * {@link PEOPLE_NEAR_METRES}, by the rungs that draw a far band. A 1.75 m person is under 10
 * pixels tall there on the tablet's 1 200-pixel-high screen through
 * `camera.ts`' lens, and the fog has most of them.
 */
export const PEOPLE_FAR_METRES = 150;

/** The most people drawn beside those: **32**, the nearest first. */
export const PEOPLE_FAR_MAX = 32;

/** Half a person's width at the shoulders, arms swinging, in metres: **0.3**. */
export const PERSON_HALF_WIDTH_METRES = 0.3;

/**
 * How near the drawn road's centreline a person's middle may come, in metres:
 * **3.8** — the carriageway's half-width (`terrain.ts` §`ROAD_WIDTH_METRES` /
 * 2) and {@link PERSON_HALF_WIDTH_METRES}, so no part of anybody is over the
 * kerb line. @see the header's rule
 */
export const PERSON_CLEARANCE_METRES = ROAD_WIDTH_METRES / 2 + PERSON_HALF_WIDTH_METRES;

/** What a line is. */
export type WalkKind = 'pavement' | 'door-path' | 'sidewalk' | 'footway' | 'park';

/**
 * Where a person who is not walking is — #3285 (`still-people.ts`): on a
 * village's bench, behind a gantry's barriers, or at a shop front.
 */
export type StillPlace = 'bench' | 'spectator' | 'shop-front';

/**
 * People per metre of line, by what it is — #1541's density:
 *
 * - `pavement`: a village's, at its fullest — scaled by how many of its houses
 *   have a front path ({@link villageDensity}), so a hamlet's street is
 *   quieter than a full village's;
 * - `door-path`: a front path is short, so this is the chance somebody is on
 *   one: about one path in five, over a path's 3 to 8 m;
 * - a mapped footway by its land: `commercial` built-up land the busiest,
 *   other built-up land half that, a park's paths a little less, and
 *   anything else — fields, woods, unclassed — the quietest.
 */
export const PEOPLE_PER_METRE = {
  pavement: 0.06,
  'door-path': 0.04,
  commercial: 0.08,
  'built-up': 0.04,
  park: 0.03,
  elsewhere: 0.01,
} as const;

/**
 * The share of a line's people who run, by what it is: **0.5** in a park,
 * **0.3** on a plain path or footway, and none on a sidewalk, a pavement or a
 * front path — the issue's "runners on paths and in parks".
 */
export const RUNNER_SHARE: Readonly<Record<WalkKind, number>> = {
  pavement: 0,
  'door-path': 0,
  sidewalk: 0,
  footway: 0.3,
  park: 0.5,
};

/** How fast a walker goes, metres a second: **1.1** to **1.6**. */
export const WALK_SPEED = [1.1, 1.6] as const;

/** How fast a runner goes, metres a second: **2.5** to **3.5**. */
export const RUN_SPEED = [2.5, 3.5] as const;

/**
 * How tall a person is, metres: **1.55** to **1.9**.
 *
 * @test-facing what every body's own range is held inside. @see PersonBody
 */
export const PERSON_HEIGHT = [1.55, 1.9] as const;

/** One line people walk, built once. */
export interface WalkLine {
  /** `x, y, z` a point, corridor frame. A `y` that is `NaN` is read when first needed. */
  readonly points: Float32Array;
  /** Metres along the line at each point. */
  readonly along: Float32Array;
  readonly length: number;
  readonly kind: WalkKind;
  /** People per metre of it, as it was built: what a piece of it carries (#1620). */
  readonly perMetre: number;
  /** How many people walk it. */
  readonly people: number;
  /** The seed of its people. */
  readonly key: number;
  /** What street it is on, where it is on one. @see idOn */
  readonly place?: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** Out to run, to sit on a bench, or neither: some clothes do for the one or the other. */
export type PersonOut = 'runs' | 'sits' | 'about';

/** Who a person is, drawn once from their seed. @see personLook */
export interface PersonLook {
  readonly build: PersonBuild;
  /** Which of the people of their build they are, `[0, 1)`: which one that is, is the day's to say. */
  readonly pick: number;
  /** What they are out to do, where that says who they may be. */
  readonly out: PersonOut;
  /** Their knitted hat's and scarf's colours, as sRGB hex. */
  readonly hat: number;
  readonly scarf: number;
  /** How cold it is, 0 to 1, when they dress for it. @see dressedFor */
  readonly hardy: number;
}

/** One person, where a frame draws them. */
export interface Person {
  /** Who they are: the same number every frame, and nobody else's. */
  readonly id: number;
  readonly x: number;
  /** The ground under their feet. */
  readonly y: number;
  readonly z: number;
  /** Which way they face: three's yaw, so a body facing `+z` turns to face it. */
  readonly yaw: number;
  /** #3285: a walk or a run, or a still pose — standing, sitting or greeting the rider. */
  readonly gait: Motion;
  /**
   * Where in their gait's cycle they are, `[0, 1)`; a still pose's phase is
   * `gait.ts` §"Still poses"'.
   */
  readonly phase: number;
  /** Metres a second they go: 0 for somebody who is not walking. */
  readonly pace: number;
  /**
   * Metres they have gone since the ride began, or for somebody who is not
   * walking the ride's seconds: what `people-rig.ts` finds their place in one
   * of the library's movements by.
   */
  readonly clock: number;
  /** Metres. */
  readonly height: number;
  readonly look: PersonLook;
  /** How far from the rider, in plan. */
  readonly distance: number;
  /** Metres they have yet to go before they turn back; nothing for somebody who is not walking. */
  readonly turnsIn?: number;
  /** Which side of the road they are beside: 1 the right. Not known away from any road. */
  readonly side?: 1 | -1;
  /**
   * #2728: what they walk on — a village's pavement or front path, whose `y`
   * is that street's own drawn top, or a mapped footway, whose `y` is the
   * ground's (`groundOf`) and which `scene.ts` §`people` stands on the ground
   * drawn under them.
   *
   * #3285: or where a person who is not walking is: a bench, whose `y` is its
   * street's pavement top, or a gantry's verge or a shop front, which
   * `scene.ts` §`people` stands on the ground drawn under them.
   */
  readonly on: WalkKind | StillPlace;
}

/** The people a frame draws, the nearest first. */
export interface PeopleInView {
  /** The nearest {@link PEOPLE_NEAR_MAX} within {@link PEOPLE_NEAR_METRES}: all a rung with no far band draws. */
  readonly near: readonly Person[];
  /** Everybody else. */
  readonly far: readonly Person[];
  /**
   * How far from the rider somebody would first be left out, metres — #5034:
   * {@link PEOPLE_FAR_METRES}, or where the first person there was no room for
   * stands; and the same of `near` alone. A person is drawn less and less up
   * to it (`people-levels.ts` §`presentAt`), so nobody arrives or leaves in one
   * frame.
   */
  readonly edge: number;
  readonly nearEdge: number;
}

/** Nobody. */
export const NO_PEOPLE: PeopleInView = Object.freeze({
  near: [],
  far: [],
  edge: PEOPLE_FAR_METRES,
  nearEdge: PEOPLE_NEAR_METRES,
});

/**
 * Hats' and scarves' colours, as sRGB: muted, as a street's are. ⚠️ None near
 * the rider's jersey: `people.test.ts` holds them 15 chromatic ΔE*ab away, as
 * `scenery-cyclists.test.ts` holds the cyclists' jerseys.
 */
export const KNITTED: readonly number[] = [
  0x2b2f3a, 0x7a2e2e, 0x5a5a5a, 0xc9c1b1, 0x3d4f74, 0x8c5a2f, 0x1f1f24, 0x6b4e71,
];

/** What kind of day somebody is dressed for. */
export type Wear = 'light' | 'cool';

/** One of the file's people, as who may be them is drawn. */
export interface PersonBody {
  /** The avatar's name in the library (`process_rocketbox.py` §`PEOPLE`). */
  readonly name: string;
  readonly build: PersonBuild;
  /** The days they are dressed for: a summer one, a winter one, or either. */
  readonly wears: readonly Wear[];
  /** The days they are dressed to run on. Nobody else does. */
  readonly runs: readonly Wear[];
  /** Whether what they wear sits well: not a long skirt, nor a jacket's stiff skirts. */
  readonly sits: boolean;
  /** Whether a hat and a scarf were made for them (`rocketbox-people.ts` §`HATS`). */
  readonly hat: boolean;
}

/**
 * The people, in the file's own order — #5034: twelve of Microsoft's Rocketbox
 * avatars (ADR 0121), each in the clothes the library gave them.
 *
 * `people-body.test.ts` holds the names, the order and the hats to the
 * committed file.
 */
export const PEOPLE_BODIES: readonly PersonBody[] = [
  // A leather jacket and trousers.
  { name: 'Female_Adult_04', build: 'f', wears: ['cool'], runs: [], sits: true, hat: false },
  // A long dress and a headscarf.
  {
    name: 'Female_Adult_06',
    build: 'f',
    wears: ['light', 'cool'],
    runs: [],
    sits: false,
    hat: false,
  },
  // A knitted cardigan and jeans.
  { name: 'Female_Adult_14', build: 'f', wears: ['cool'], runs: [], sits: true, hat: true },
  // A shirt and a skirt to the knee.
  { name: 'Female_Adult_15', build: 'f', wears: ['light'], runs: [], sits: false, hat: false },
  // A patterned top and a short skirt.
  { name: 'Female_Party_02', build: 'f', wears: ['light'], runs: [], sits: true, hat: false },
  // A sleeveless top and sports trousers.
  {
    name: 'Sports_Female_02',
    build: 'f',
    wears: ['light'],
    runs: ['light'],
    sits: true,
    hat: false,
  },
  // A wool jacket and trousers.
  { name: 'Business_Female_02', build: 'f', wears: ['cool'], runs: [], sits: false, hat: true },
  // A pullover, a sleeveless jacket and trousers.
  { name: 'Male_Adult_05', build: 'm', wears: ['cool'], runs: [], sits: false, hat: true },
  // A denim jacket and jeans.
  { name: 'Male_Adult_12', build: 'm', wears: ['cool'], runs: [], sits: true, hat: true },
  // A hooded top, its hood up, and trousers.
  { name: 'Male_Adult_18', build: 'm', wears: ['cool'], runs: ['cool'], sits: true, hat: false },
  // A running vest and shorts.
  { name: 'Sports_Male_04', build: 'm', wears: ['light'], runs: ['light'], sits: true, hat: false },
  // A white shirt, a tie and jeans.
  { name: 'Business_Male_07', build: 'm', wears: ['light'], runs: [], sits: true, hat: false },
];

/** How tall somebody may be, metres, by their build: inside {@link PERSON_HEIGHT}. */
export const BUILD_HEIGHT: Readonly<Record<PersonBuild, readonly [number, number]>> = {
  f: [1.58, 1.78],
  m: [1.68, 1.9],
};

function pick<T>(list: readonly T[], share: number): T {
  return list[Math.min(list.length - 1, Math.floor(share * list.length))] as T;
}

/** The golden ratio's own part: steps of it never come back near where they have been. */
const GOLDEN = 0.618_033_988_75;

/**
 * Where the `nth` person of a line or a group is among everybody there is,
 * `[0, 1)`: so that two of them who are near each other are never the same
 * person, as two drawn each for themselves too often are.
 */
export function amongOthers(seed: number, nth: number): number {
  return (uniformFrom(seed, 19) + nth * GOLDEN) % 1;
}

/** The share who are women: **0.6**, as there are more of them among the twelve, whatever the day. */
const WOMEN = 0.6;

/** A person's seeded look, from their hash. @see amongOthers */
export function personLook(
  hash: number,
  among: number = uniformFrom(hash, 15),
  out: PersonOut = 'about',
): PersonLook {
  return {
    build: among < WOMEN ? 'f' : 'm',
    pick: among < WOMEN ? among / WOMEN : (among - WOMEN) / (1 - WOMEN),
    out,
    hat: pick(KNITTED, uniformFrom(hash, 17)),
    scarf: pick(KNITTED, uniformFrom(hash, 16)),
    hardy: 0.15 + 0.7 * uniformFrom(hash, 18),
  };
}

/** How tall somebody is, metres: their build's own range. */
export function personHeight(hash: number, { build }: Pick<PersonLook, 'build'>): number {
  const [least, most] = BUILD_HEIGHT[build];
  return least + (most - least) * uniformFrom(hash, 3);
}

/** How cold autumn alone gets at its height, 0 to 1: **0.8** — a jacket on all but the hardiest. */
const AUTUMN_CHILL = 0.8;

/** How much colder than their jacket's a person's hat is put on. */
const HAT_AFTER_JACKET = 0.1;

/** Who may be who, on a day like this, of a build and out to do that. Anybody dressed for it may run. */
const WHO = new Map<string, readonly number[]>(
  (['light', 'cool'] as const).flatMap((wear) =>
    (['f', 'm'] as const).flatMap((build) =>
      (['runs', 'sits', 'about'] as const).map((out): [string, readonly number[]] => [
        `${wear} ${build} ${out}`,
        PEOPLE_BODIES.flatMap((body, at) => {
          const may =
            out === 'runs'
              ? body.runs.includes(wear)
              : body.build === build && body.wears.includes(wear) && (out === 'about' || body.sits);
          return may ? [at] : [];
        }),
      ]),
    ),
  ),
);

/** How cold it is, 0 to 1: autumn's chill, or how near the day is to the last leaf's. */
function coldOf({ autumn, winter }: Nature): { readonly frost: number; readonly chill: number } {
  const frost = Math.min(1, winter / BARE_FROM_WINTER);
  return { frost, chill: Math.max(frost, autumn * AUTUMN_CHILL) };
}

/**
 * What somebody is dressed for on a day of a route's {@link Nature} — #5034,
 * the season the trees are drawn in: everybody for the cold by the day the
 * last leaf is down (`bare-trees.ts` §`BARE_FROM_WINTER`), nobody in summer,
 * and between the two each when it is cold enough for them.
 */
export function wearOn(look: PersonLook, nature: Nature): Wear {
  return coldOf(nature).chill > look.hardy ? 'cool' : 'light';
}

/** Whether whoever is `body` has a hat on: one was made for them, and winter is colder still. */
export function hatOn(body: number, look: PersonLook, nature: Nature): boolean {
  return PEOPLE_BODIES[body]?.hat === true && coldOf(nature).frost > look.hardy + HAT_AFTER_JACKET;
}

/**
 * Everybody somebody may be on that day, places in {@link PEOPLE_BODIES}: who
 * they are by themselves first, then the others of their build, then the rest.
 * `people-cast.ts` takes the first who is not on the street already.
 */
export function whoMay(look: PersonLook, nature: Nature): readonly number[] {
  const wear = wearOn(look, nature);
  const other = look.build === 'f' ? 'm' : 'f';
  const ordered = [look.build, other].flatMap((build) => {
    const list = WHO.get(`${wear} ${build} ${look.out}`) as readonly number[];
    const first = list.indexOf(pick(list, look.pick));
    return [...list.slice(first), ...list.slice(0, first)];
  });
  return [...new Set(ordered)];
}

/**
 * Who somebody is on that day with nobody else about: a place in {@link PEOPLE_BODIES}.
 *
 * @test-facing the belt asks for the others they may be too, `people-cast.ts`
 */
export function dressedFor(
  look: PersonLook,
  nature: Nature,
): { readonly body: number; readonly hat: boolean } {
  const [body] = whoMay(look, nature) as [number];
  return { body, hat: hatOn(body, look, nature) };
}

/** The most houses a village's street has: every plot on both sides but its crossroads'. */
const VILLAGE_MOST_HOUSES = 2 * (Math.floor(VILLAGE_METRES / PLOT_METRES) + 1) - 2;

/**
 * People per metre of a village's pavement — phase A's "density by settlement
 * size": a quarter of {@link PEOPLE_PER_METRE}'s `pavement` at the least, and
 * all of it at a street whose every plot has a house with a front path.
 */
export function villageDensity(houses: number): number {
  const share = Math.min(1, Math.max(0, houses / VILLAGE_MOST_HOUSES));
  return PEOPLE_PER_METRE.pavement * (0.25 + 0.75 * share);
}

/**
 * Where the drawn road is, for the rule: how near ANY stretch of it `(x, z)`
 * comes, searched out to `reach` (`road-grid.ts` §`distanceToDrawnRoad`).
 */
export type RoadDistance = (x: number, z: number, reach: number) => number;

/**
 * A side road as the rule reads it — #1619: its centreline segments, four
 * floats a segment, and each one's half-width. `cross-streets.ts` §`SideRoad`
 * is one; {@link armLines} makes them from a junction's arms.
 */
export type SideRoadLines = Pick<SideRoad, 'segments' | 'halfWidths'>;

/**
 * Every arm of `junctions` as {@link SideRoadLines}, from the main
 * carriageway's edge outwards — #1619: the mapped side roads a corridor's
 * footways are broken over once, before any of them is in view. An arm's line
 * starts on the route's centreline (`cross-streets.ts` §`armFrom`); its first
 * half a road's width is the main road's, which the rule already keeps people
 * off, and read as a side road it would reach the far pavement of a wide road.
 */
export function armLines(junctions: readonly Junction[]): readonly SideRoadLines[] {
  const lines: SideRoadLines[] = [];
  for (const junction of junctions) {
    for (const arm of junction.arms) {
      const half = SIDE_ROAD_WIDTHS[arm.widthClass] / 2;
      const segments: number[] = [];
      let travelled = 0;
      const line = arm.line;
      for (let at = 0; at + 3 < line.length; at += 2) {
        let ax = line[at] as number;
        let az = line[at + 1] as number;
        const bx = line[at + 2] as number;
        const bz = line[at + 3] as number;
        const length = Math.hypot(bx - ax, bz - az);
        const skip = ROAD_WIDTH_METRES / 2 - travelled;
        travelled += length;
        if (!(length > 0) || skip >= length) continue;
        if (skip > 0) {
          ax += ((bx - ax) * skip) / length;
          az += ((bz - az) * skip) / length;
        }
        segments.push(ax, az, bx, bz);
      }
      if (segments.length === 0) continue;
      lines.push({
        segments: Float32Array.from(segments),
        halfWidths: new Float32Array(segments.length / 4).fill(half),
      });
    }
  }
  return lines;
}

/** The side of a cell of {@link besideSideRoads}' index, in metres. */
const SIDE_ROAD_CELL_METRES = 32;

/** Every segment of some side roads, and which of them are near each cell. @see besideSideRoads */
interface FiledSideRoads {
  /** Every segment, five floats: `ax, az, bx, bz, half`. */
  readonly flat: readonly number[];
  /** The segments within their half-width and the rule's reach of each cell, by `column,row`. */
  readonly cells: ReadonlyMap<string, readonly number[]>;
}

/** The side roads {@link filedSideRoads} filed last, and what it made of them. */
let filed: { readonly sides: readonly SideRoadLines[]; readonly index: FiledSideRoads } | undefined;

/**
 * `sides`' segments filed by cell, for {@link besideSideRoads} — and the
 * last filing handed back while `sides` holds the same side roads in the
 * same order (#4709). A frame hands a new list of the same roads
 * (`scene.ts` §`withinPeopleReach` filters them by the camera every frame),
 * and a side road's segments are written once, so the filing depends on
 * which roads they are and nothing else. Until #4709 every frame filed every
 * segment again: 3.6 % of building a frame's scene in a grid of streets.
 */
function filedSideRoads(sides: readonly SideRoadLines[]): FiledSideRoads {
  if (
    filed !== undefined &&
    filed.sides.length === sides.length &&
    sides.every((side, index) => side === filed?.sides[index])
  ) {
    return filed.index;
  }
  const flat: number[] = [];
  const cells = new Map<string, number[]>();
  for (const side of sides) {
    const s = side.segments;
    for (let segment = 0; segment * 4 + 3 < s.length; segment += 1) {
      const ax = s[segment * 4] as number;
      const az = s[segment * 4 + 1] as number;
      const bx = s[segment * 4 + 2] as number;
      const bz = s[segment * 4 + 3] as number;
      const half = side.halfWidths[segment] as number;
      const index = flat.length / 5;
      flat.push(ax, az, bx, bz, half);
      const margin = half + PERSON_CLEARANCE_METRES + 1;
      const fromX = Math.floor((Math.min(ax, bx) - margin) / SIDE_ROAD_CELL_METRES);
      const toX = Math.floor((Math.max(ax, bx) + margin) / SIDE_ROAD_CELL_METRES);
      const fromZ = Math.floor((Math.min(az, bz) - margin) / SIDE_ROAD_CELL_METRES);
      const toZ = Math.floor((Math.max(az, bz) + margin) / SIDE_ROAD_CELL_METRES);
      for (let cx = fromX; cx <= toX; cx += 1) {
        for (let cz = fromZ; cz <= toZ; cz += 1) {
          const key = `${cx},${cz}`;
          const cell = cells.get(key);
          if (cell === undefined) cells.set(key, [index]);
          else cell.push(index);
        }
      }
    }
  }
  // A copy of the list: the caller's may be written to after this.
  filed = { sides: [...sides], index: { flat, cells } };
  return filed.index;
}

/**
 * `road`, with every side road of `sides` read as more of it — #1619. Where a
 * side road is nearer than the main road, the answer is how far `(x, z)` is
 * from that side road's centreline less its half-width, plus the MAIN road's
 * half-width: so {@link PERSON_CLEARANCE_METRES} keeps a person a half-width
 * off a side road's edge exactly as it keeps them off the main road's, whatever
 * the side road's width. A side road is searched only out to the rule's own
 * reach ({@link PERSON_CLEARANCE_METRES} and a metre); past it the answer is
 * `road`'s. `road` itself where there is no side road.
 */
export function besideSideRoads(road: RoadDistance, sides: readonly SideRoadLines[]): RoadDistance {
  if (sides.length === 0) return road;
  const mainHalf = ROAD_WIDTH_METRES / 2;
  const { flat, cells } = filedSideRoads(sides);
  return (x, z, reach) => {
    let nearest = road(x, z, reach);
    const cell = cells.get(
      `${Math.floor(x / SIDE_ROAD_CELL_METRES)},${Math.floor(z / SIDE_ROAD_CELL_METRES)}`,
    );
    if (cell === undefined) return nearest;
    for (const index of cell) {
      const at = index * 5;
      const ax = flat[at] as number;
      const az = flat[at + 1] as number;
      const dx = (flat[at + 2] as number) - ax;
      const dz = (flat[at + 3] as number) - az;
      const span = dx * dx + dz * dz;
      const t = span > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / span)) : 0;
      const off = Math.hypot(x - (ax + dx * t), z - (az + dz * t));
      nearest = Math.min(nearest, off - (flat[at + 4] as number) + mainHalf);
    }
    return nearest;
  };
}

/**
 * One line, `x, y, z` a point (or `x, z` with `stride` 2, every `y` read
 * later), broken wherever a point comes within
 * {@link PERSON_CLEARANCE_METRES} of the road — the rule, unless `rule` is
 * off — into the runs people walk, each with `perMetre` people (rounded by
 * `key`'s hash).
 */
export function walkLine(
  points: ArrayLike<number>,
  stride: 2 | 3,
  kind: WalkKind,
  perMetre: number,
  key: number,
  road: RoadDistance,
  rule: boolean,
): WalkLine[] {
  const runs: number[][] = [];
  let run: number[] = [];
  const close = (): void => {
    if (run.length >= 6) runs.push(run);
    run = [];
  };
  for (let at = 0; at + stride - 1 < points.length; at += stride) {
    const x = points[at] as number;
    const z = points[at + stride - 1] as number;
    const y = stride === 3 ? (points[at + 1] as number) : Number.NaN;
    if (!Number.isFinite(x) || !Number.isFinite(z)) {
      close();
      continue;
    }
    if (rule && road(x, z, PERSON_CLEARANCE_METRES + 1) < PERSON_CLEARANCE_METRES) {
      close();
      continue;
    }
    run.push(x, y, z);
  }
  close();
  return runs.map((kept, index) => lineOf(kept, kind, perMetre, slotHash(key, index, 0x51)));
}

function lineOf(kept: readonly number[], kind: WalkKind, perMetre: number, key: number): WalkLine {
  const count = kept.length / 3;
  const along = new Float32Array(count);
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  let length = 0;
  for (let point = 0; point < count; point += 1) {
    const x = kept[point * 3] as number;
    const z = kept[point * 3 + 2] as number;
    if (point > 0) {
      length += Math.hypot(
        x - (kept[point * 3 - 3] as number),
        z - (kept[point * 3 - 1] as number),
      );
    }
    along[point] = length;
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  const expected = length * perMetre;
  // Rounded up or down by the line's own hash, so the mean is the density.
  const people = Math.floor(expected) + (uniformFrom(key, 0) < expected % 1 ? 1 : 0);
  return {
    points: Float32Array.from(kept),
    along,
    length,
    kind,
    perMetre,
    people,
    key,
    minX,
    maxX,
    minZ,
    maxZ,
  };
}

/** The pavements' and front paths' lines of each street, once a street and rule. */
const streetLines = new WeakMap<VillageStreet, Map<boolean, readonly WalkLine[]>>();

/**
 * A person's {@link Person.id}: their own hash, and the {@link VillageStreet.place}
 * of the street they are on. The pieces of a cut street, and the streets on two
 * ways out of a junction, are seeded alike, and nobody on one is somebody on
 * the other: who they are and what they were doing is remembered by this.
 */
export function idOn(place: number | undefined, hash: number): number {
  return place === undefined ? hash : slotHash(hash, place, 0x5034);
}

/** A village street's lines. @see the header */
export function streetWalks(
  street: VillageStreet,
  road: RoadDistance,
  rule = true,
): readonly WalkLine[] {
  let byRule = streetLines.get(street);
  if (byRule === undefined) {
    byRule = new Map();
    streetLines.set(street, byRule);
  }
  const known = byRule.get(rule);
  if (known !== undefined) return known;
  // #4810: as many on its pavements, and each front path's own people, whichever plots are empty.
  const { doorPaths } = street.whole ?? street;
  const density = villageDensity(doorPaths.length);
  const lines: WalkLine[] = [];
  street.walks.forEach((walk, index) => {
    lines.push(
      ...walkLine(walk, 3, 'pavement', density, slotHash(street.wrappedSite, index, 1), road, rule),
    );
  });
  doorPaths.forEach((path, index) => {
    // Its own, or the same as far as the steps to a raised door.
    const laid = street.doorPaths.find(({ plot }) => plot === path.plot);
    if (laid === undefined) return;
    lines.push(
      ...walkLine(
        laid.walk,
        3,
        'door-path',
        PEOPLE_PER_METRE['door-path'],
        slotHash(street.wrappedSite, index, 2),
        road,
        rule,
      ),
    );
  });
  const placed = lines.map((line) => ({ ...line, place: street.place }));
  byRule.set(rule, placed);
  return placed;
}

/**
 * How far from the road's centreline a verge walker walks, in metres: **5** —
 * #2969: the kerb's 3.5 m and a metre and a half, where a pavement would be,
 * so well clear of {@link PERSON_CLEARANCE_METRES}. This project's own number.
 */
export const VERGE_WALK_FROM_CENTRE_METRES = 5;

/**
 * People per metre of each verge, either side of the road — #2969: **0.0125**,
 * one every 80 m a side, so about three bodies within
 * {@link PEOPLE_NEAR_METRES} of the rider and seven in all within
 * {@link PEOPLE_FAR_METRES}, a quarter of {@link PEOPLE_PER_METRE}'s
 * `built-up` footway's. This project's own number, for the owner's approval
 * in #2969's pull request.
 */
export const VERGE_PEOPLE_PER_METRE = 0.0125;

/** Every how many of the drawn road's two-metre points a verge line takes one: **2**, four metres. */
const VERGE_POINT_STRIDE = 2;

/** The verge lines of each profile, by origin and rule. */
const vergeLines = new WeakMap<
  RouteProfile,
  { origin: CorridorOrigin; rule: boolean; lines: readonly WalkLine[] }[]
>();

/**
 * Both verges of the whole drawn road as lines people walk — #2969: a
 * built-in level's round has no mapped footway and no village street, so
 * nobody walked it (*"not seeing … people"*, the owner's ride of 2026-11-20).
 * Each runs {@link VERGE_WALK_FROM_CENTRE_METRES} off the drawn centreline,
 * either side, at {@link VERGE_PEOPLE_PER_METRE}, as a `sidewalk` (no
 * runners), and is broken by the rule as any line is: wherever it comes
 * within {@link PERSON_CLEARANCE_METRES} of any stretch of the road, the
 * inside of a tight bend or another leg of the loop. `scene.ts` adds them
 * only for a ride that asks (`SceneInput.vergeWalkers`). Built once per
 * profile, origin and rule.
 */
export function vergeWalks(
  profile: RouteProfile,
  origin: CorridorOrigin,
  road: RoadDistance,
  rule = true,
): readonly WalkLine[] {
  const cached = vergeLines.get(profile) ?? [];
  const found = cached.find(
    (entry) =>
      entry.origin.latitude === origin.latitude &&
      entry.origin.longitude === origin.longitude &&
      entry.rule === rule,
  );
  if (found !== undefined) return found.lines;
  const { points } = drawnRoadPoints(profile, origin);
  const count = points.length / 2;
  const lines: WalkLine[] = [];
  for (const [side, sign] of [
    [0, -1],
    [1, 1],
  ] as const) {
    const verge: number[] = [];
    for (let at = 0; at < count; at += VERGE_POINT_STRIDE) {
      const before = Math.max(0, at - 1);
      const after = Math.min(count - 1, at + 1);
      const dx = (points[after * 2] as number) - (points[before * 2] as number);
      const dz = (points[after * 2 + 1] as number) - (points[before * 2 + 1] as number);
      const length = Math.hypot(dx, dz);
      if (!(length > 0)) continue;
      // The road's normal, (−dz, dx), to one side and then the other.
      verge.push(
        (points[at * 2] as number) - (sign * dz * VERGE_WALK_FROM_CENTRE_METRES) / length,
        (points[at * 2 + 1] as number) + (sign * dx * VERGE_WALK_FROM_CENTRE_METRES) / length,
      );
    }
    lines.push(
      ...walkLine(
        verge,
        2,
        'sidewalk',
        VERGE_PEOPLE_PER_METRE,
        slotHash(0x2969, side, 4),
        road,
        rule,
      ),
    );
  }
  cached.push({ origin, rule, lines });
  vergeLines.set(profile, cached);
  return lines;
}

/** What a footway is, by its `kind_detail` and the land at its middle. */
function footwayKind(detail: string, land: LandClassMask, x: number, z: number): WalkKind {
  if (land.classAt(x, z) === 'park') return 'park';
  return detail === 'sidewalk' ? 'sidewalk' : 'footway';
}

/** People per metre of a mapped footway, by the land at its middle. @see PEOPLE_PER_METRE */
function footwayDensity(
  corridor: WorldCorridor,
  land: LandClassMask,
  x: number,
  z: number,
): number {
  const here = land.classAt(x, z);
  if (here === 'park') return PEOPLE_PER_METRE.park;
  if (here === 'built-up') {
    const kind = kindAt(corridor, x, z);
    // #1946: only `commercial`; the archive emits no `retail` (#1630, spike 0031).
    return kind === 'commercial' ? PEOPLE_PER_METRE.commercial : PEOPLE_PER_METRE['built-up'];
  }
  return PEOPLE_PER_METRE.elsewhere;
}

/** The corridor's footways' lines, once a corridor, profile, mask and rule. */
const footwayLines = new WeakMap<
  WorldCorridor,
  { profile: RouteProfile; land: LandClassMask; rule: boolean; lines: readonly WalkLine[] }[]
>();

/** No walks: a corridor with no mapped footway. */
const NO_FOOTWAY_WALKS: readonly WalkLine[] = [];

/**
 * The corridor's mapped footways as lines people walk — #1551's network,
 * bounded as `footways.ts` bounds it, each line's density and kind from the
 * land at its middle, broken over the main road and — #1619 — over every arm
 * of the corridor's mapped junctions (`cross-streets.ts` §`mappedJunctions`,
 * found once a corridor, with the seed `scene.ts` finds them with), so a
 * mapped sidewalk running on across a side street's mouth turns back at its
 * kerb. Built once per corridor. @see the header
 */
export function footwayWalks(...asked: Parameters<typeof footwayWalksSteps>): readonly WalkLine[] {
  return finished(footwayWalksSteps(...asked));
}

/** {@link footwayWalks}, put down between footways, and kept for it once built — #4408. */
export function* footwayWalksSteps(
  corridor: WorldCorridor,
  profile: RouteProfile,
  origin: CorridorOrigin,
  land: LandClassMask,
  rule = true,
): Steps<readonly WalkLine[]> {
  // #3107: no mapped footway, no walk — and no reading of the corridor's
  // junctions to break one over (`footway-surfaces.ts` §`footwaysInView`).
  if (corridor.paths.length === 0) return NO_FOOTWAY_WALKS;
  const cached = footwayLines.get(corridor) ?? [];
  const found = cached.find(
    (entry) => entry.profile === profile && entry.land === land && entry.rule === rule,
  );
  if (found !== undefined) return found.lines;
  const network = yield* footwayNetworkSteps(corridor, profile, origin, {
    maxLines: FOOTWAY_MAX_LINES,
    maxMetres: FOOTWAY_MAX_METRES,
  });
  const road = besideSideRoads(
    (x, z, reach) => distanceToDrawnRoad(profile, origin, x, z, reach),
    armLines(mappedJunctions(corridor, profile, origin, scatterSeed(profile), land)),
  );
  const lines: WalkLine[] = [];
  for (const [index, line] of network.lines.entries()) {
    yield undefined;
    const middle = Math.floor(line.length / 4) * 2;
    const x = line[middle] as number;
    const z = line[middle + 1] as number;
    const kind = footwayKind(network.details[index] ?? '', land, x, z);
    lines.push(
      ...walkLine(
        line,
        2,
        kind,
        footwayDensity(corridor, land, x, z),
        slotHash(0x1541, index, 3),
        road,
        rule,
      ),
    );
  }
  cached.push({ profile, land, rule, lines });
  footwayLines.set(corridor, cached);
  return lines;
}

/** A street's pavements as {@link clearOfPavements} reads them: segments, reaches, and their box. */
export interface PavementBands {
  /** Every walk's segments, five floats a segment: `ax, az, bx, bz` and the pavement's reach. */
  readonly segments: Float32Array;
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

const bandsOf = new WeakMap<VillageStreet, PavementBands>();

/**
 * A street's pavements as bands round its walks: each reaches
 * `streets.ts` §`WALK_FROM_KERB_METRES` in, to the kerb, and its width less
 * that out, to its back — so a band read the same distance both ways reaches
 * the back and, kerbside, only onto the carriageway the rule already keeps
 * people off. Built once a street.
 */
export function pavementBands(street: VillageStreet): PavementBands {
  const known = bandsOf.get(street);
  if (known !== undefined) return known;
  const segments: number[] = [];
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  street.walks.forEach((walk, index) => {
    const reach = (street.walkWidths[index] ?? 0) - WALK_FROM_KERB_METRES;
    for (let at = 0; at + 5 < walk.length; at += 3) {
      const ax = walk[at] as number;
      const az = walk[at + 2] as number;
      const bx = walk[at + 3] as number;
      const bz = walk[at + 5] as number;
      segments.push(ax, az, bx, bz, reach);
      minX = Math.min(minX, ax - reach, bx - reach);
      maxX = Math.max(maxX, ax + reach, bx + reach);
      minZ = Math.min(minZ, az - reach, bz - reach);
      maxZ = Math.max(maxZ, az + reach, bz + reach);
    }
  });
  const bands = { segments: Float32Array.from(segments), minX, maxX, minZ, maxZ };
  bandsOf.set(street, bands);
  return bands;
}

/** Whether `(x, z)` is on any of `bands`' pavements. Since #2972 also what a footway's drawn surface is cut by. */
export function onPavement(bands: readonly PavementBands[], x: number, z: number): boolean {
  for (const band of bands) {
    if (x < band.minX || x > band.maxX || z < band.minZ || z > band.maxZ) continue;
    const s = band.segments;
    for (let at = 0; at + 4 < s.length; at += 5) {
      const ax = s[at] as number;
      const az = s[at + 1] as number;
      const dx = (s[at + 2] as number) - ax;
      const dz = (s[at + 3] as number) - az;
      const span = dx * dx + dz * dz;
      const t = span > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / span)) : 0;
      if (Math.hypot(x - (ax + dx * t), z - (az + dz * t)) <= (s[at + 4] as number)) return true;
    }
  }
  return false;
}

/** Each mapped line's pieces off the pavements, by the streets it was cut against. */
const offPavements = new WeakMap<
  WalkLine,
  { streets: readonly VillageStreet[]; lines: readonly WalkLine[] }
>();

/**
 * `lines`, every mapped footway among them broken wherever it is on the
 * pavement of one of `streets` — #1620. @see the header's "A pavement walked
 * once"
 *
 * A pavement's own walk and a front path are kept whole. A footway whose box
 * meets no street's is the same line, so its people stand where they stood;
 * one that does is cut once for the streets it meets, and again only when
 * those change. Each piece carries the line's own density.
 */
export function clearOfPavements(
  lines: readonly WalkLine[],
  streets: readonly VillageStreet[],
): readonly WalkLine[] {
  if (streets.length === 0) return lines;
  const all = streets.map((street) => ({ street, bands: pavementBands(street) }));
  const out: WalkLine[] = [];
  for (const line of lines) {
    if (line.kind === 'pavement' || line.kind === 'door-path') {
      out.push(line);
      continue;
    }
    const meets = all.filter(
      ({ bands }) =>
        line.maxX >= bands.minX &&
        line.minX <= bands.maxX &&
        line.maxZ >= bands.minZ &&
        line.minZ <= bands.maxZ,
    );
    if (meets.length === 0) {
      out.push(line);
      continue;
    }
    const known = offPavements.get(line);
    if (
      known !== undefined &&
      known.streets.length === meets.length &&
      known.streets.every((street, index) => street === meets[index]?.street)
    ) {
      out.push(...known.lines);
      continue;
    }
    const bands = meets.map((entry) => entry.bands);
    const runs: number[][] = [];
    let run: number[] = [];
    let cut = false;
    const close = (): void => {
      if (run.length >= 6) runs.push(run);
      run = [];
    };
    for (let at = 0; at + 2 < line.points.length; at += 3) {
      const x = line.points[at] as number;
      const z = line.points[at + 2] as number;
      if (onPavement(bands, x, z)) {
        cut = true;
        close();
        continue;
      }
      run.push(x, line.points[at + 1] as number, z);
    }
    close();
    const pieces = cut
      ? runs.map((kept, index) =>
          lineOf(kept, line.kind, line.perMetre, slotHash(line.key, index, 0x1620)),
        )
      : [line];
    offPavements.set(line, { streets: meets.map((entry) => entry.street), lines: pieces });
    out.push(...pieces);
  }
  return out;
}

/** What {@link peopleAt} needs beyond the lines. */
export interface PeopleOptions {
  /** Where the rider is, in plan. */
  readonly x: number;
  readonly z: number;
  /** The ride's clock, seconds. */
  readonly seconds: number;
  /** The most near people the rung draws: {@link PEOPLE_NEAR_MAX} at most; 0 draws nobody at all. */
  readonly near: number;
  /**
   * Whether the rule holds — #1541's control. `false` draws people on a line's
   * every point and wherever between, carriageway or not: the browser gate's
   * control, and nothing else.
   */
  readonly rule: boolean;
  readonly road: RoadDistance;
  /** The ground at `(x, z)`, for a line whose `y` was not known. */
  readonly ground: (x: number, z: number) => number;
  /**
   * #3285: the people who are not walking, already placed
   * (`still-people.ts`) — counted against the same {@link PEOPLE_NEAR_MAX}
   * and {@link PEOPLE_FAR_MAX} as the walkers, nearest first, and held off
   * the road by the same rule.
   */
  readonly still?: readonly Person[];
  /** Which side of the road `(x, z)` is beside, where it is beside one. @see Person.side */
  readonly side?: (x: number, z: number) => 1 | -1 | undefined;
}

/** One person's seeded draw: start, speed, gait, height, look. */
interface Walker {
  readonly start: number;
  readonly speed: number;
  readonly gait: Gait;
  readonly height: number;
  readonly offset: number;
  readonly look: PersonLook;
  readonly hash: number;
}

function walkerOf(line: WalkLine, slot: number): Walker {
  const hash = slotHash(line.key, slot, 0x1541);
  const gait: Gait = uniformFrom(hash, 1) < RUNNER_SHARE[line.kind] ? 'run' : 'walk';
  const [slow, fast] = gait === 'run' ? RUN_SPEED : WALK_SPEED;
  const look = personLook(hash, amongOthers(line.key, slot), gait === 'run' ? 'runs' : 'about');
  return {
    start: uniformFrom(hash, 0) * 2 * line.length,
    speed: slow + (fast - slow) * uniformFrom(hash, 2),
    gait,
    height: personHeight(hash, look),
    offset: uniformFrom(hash, 4),
    look,
    hash,
  };
}

/** The point `s` metres along `line`, and the segment it is on. */
function pointOn(
  line: WalkLine,
  s: number,
  ground: (x: number, z: number) => number,
): { x: number; y: number; z: number; dx: number; dz: number } {
  const along = line.along;
  let low = 0;
  let high = along.length - 1;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if ((along[middle] as number) <= s) low = middle;
    else high = middle;
  }
  const a = low;
  const b = Math.min(along.length - 1, low + 1);
  const span = (along[b] as number) - (along[a] as number);
  const t = span > 0 ? Math.min(1, Math.max(0, (s - (along[a] as number)) / span)) : 0;
  const p = line.points;
  const ax = p[a * 3] as number;
  const az = p[a * 3 + 2] as number;
  const bx = p[b * 3] as number;
  const bz = p[b * 3 + 2] as number;
  // A `y` not known yet is read once and kept: the line is built once a ride.
  for (const point of [a, b]) {
    if (Number.isNaN(p[point * 3 + 1])) {
      p[point * 3 + 1] = ground(p[point * 3] as number, p[point * 3 + 2] as number);
    }
  }
  const ay = p[a * 3 + 1] as number;
  const by = p[b * 3 + 1] as number;
  return {
    x: ax + (bx - ax) * t,
    y: ay + (by - ay) * t,
    z: az + (bz - az) * t,
    dx: bx - ax,
    dz: bz - az,
  };
}

/**
 * The people a frame draws at `options.seconds` of the ride: every line's
 * people where they are then, kept off the carriageway by the rule: the
 * nearest {@link PeopleOptions.near} within {@link PEOPLE_NEAR_METRES}, and the
 * nearest {@link PEOPLE_FAR_MAX} of the rest, to {@link PEOPLE_FAR_METRES}.
 * @see the header
 */
export function peopleAt(lines: readonly WalkLine[], options: PeopleOptions): PeopleInView {
  if (options.near <= 0) return NO_PEOPLE;
  const reach = PEOPLE_FAR_METRES;
  const found: Person[] = [];
  for (const line of lines) {
    if (line.people === 0) continue;
    if (
      line.maxX < options.x - reach ||
      line.minX > options.x + reach ||
      line.maxZ < options.z - reach ||
      line.minZ > options.z + reach
    ) {
      continue;
    }
    for (let slot = 0; slot < line.people; slot += 1) {
      const walker = walkerOf(line, slot);
      const travelled = walker.start + walker.speed * options.seconds;
      const folded = travelled % (2 * line.length);
      const outward = folded <= line.length;
      const s = outward ? folded : 2 * line.length - folded;
      const at = pointOn(line, s, options.ground);
      const distance = Math.hypot(at.x - options.x, at.z - options.z);
      // Out of reach, or on ground no stretch of the road reaches to read.
      if (distance > reach || !Number.isFinite(at.y)) continue;
      // The rule, between two kept points. @see the header
      if (
        options.rule &&
        options.road(at.x, at.z, PERSON_CLEARANCE_METRES + 1) < PERSON_CLEARANCE_METRES
      ) {
        continue;
      }
      const sign = outward ? 1 : -1;
      found.push({
        id: idOn(line.place, walker.hash),
        x: at.x,
        y: at.y,
        z: at.z,
        yaw: Math.atan2(at.dx * sign, at.dz * sign),
        gait: walker.gait,
        phase: wrappedPhase(
          travelled / (STRIDE_PER_HEIGHT[walker.gait] * walker.height) + walker.offset,
        ),
        pace: walker.speed,
        clock: travelled,
        height: walker.height,
        look: walker.look,
        distance,
        turnsIn: outward ? line.length - s : s,
        on: line.kind,
      });
    }
  }
  for (const person of options.still ?? []) {
    const distance = Math.hypot(person.x - options.x, person.z - options.z);
    if (distance > reach || !Number.isFinite(person.y)) continue;
    if (
      options.rule &&
      options.road(person.x, person.z, PERSON_CLEARANCE_METRES + 1) < PERSON_CLEARANCE_METRES
    ) {
      continue;
    }
    found.push(person.distance === distance ? person : { ...person, distance });
  }
  found.sort((a, b) => a.distance - b.distance);
  const most = Math.min(PEOPLE_NEAR_MAX, options.near);
  const within = found.findIndex((person) => person.distance > PEOPLE_NEAR_METRES);
  const count = Math.min(most, within === -1 ? found.length : within);
  const all = count + PEOPLE_FAR_MAX;
  const drawn = found.slice(0, all).map((person) => {
    const side = options.side?.(person.x, person.z);
    return side === undefined ? person : { ...person, side };
  });
  return {
    near: drawn.slice(0, count),
    far: drawn.slice(count),
    edge: found[all]?.distance ?? PEOPLE_FAR_METRES,
    nearEdge: Math.min(PEOPLE_NEAR_METRES, found[count]?.distance ?? PEOPLE_NEAR_METRES),
  };
}

/** The ground at a point of the corridor, as a person on a mapped footway stands on it. */
export function groundOf(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
): (x: number, z: number) => number {
  return (x, z) => {
    const near = nearestOnDrawnRoad(profile, origin, x, z, CORRIDOR_HALF_WIDTH_METRES);
    if (near === undefined) return Number.NaN;
    return terrainHeightAt(profile, origin, seed, near.along, near.lateral, land);
  };
}
