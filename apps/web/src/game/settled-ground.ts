// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * One height for a plant, whatever stretch of road the frame draws — #4907.
 *
 * `landform.ts` §`standingOnGround` stands each item on the highest triangle
 * THIS frame draws over it. Where a route comes back near itself that is not
 * always the same ground: another leg's sheet comes into the far end of the
 * view and lies over the first for a frame or two, or a frame draws the leg
 * at another height altogether. On the Central Park loop, ridden every 2 m,
 * 140 plants of 7 300 changed height by more than a metre in one lap, some of
 * them up and down again every few metres.
 *
 * So a plant's height is asked of the PLACE and not of the frame: of the
 * ground as it is drawn with the rider {@link SETTLED_FROM_METRES} to
 * {@link SETTLED_FROM_METRES} + {@link SETTLED_STRETCH_METRES} short of it,
 * which is the ground a rider sees it stand on. It is not `terrainHeightAt`,
 * the height it was planned at: that knows nothing of what the ground gives
 * way to, and stood trees 10 m in the air beside the loop's first kilometre.
 *
 * ⚠️ **One height a PASS, where two passes of the road run beside a plant.**
 * Between two legs of a switchback the ground itself is drawn at one leg's
 * height as the rider goes up the first, and at the other's as they come back
 * on the second, 17 m higher on `road-signs-fixtures-testing.ts`' climb. No
 * one height is on both. The plant has each pass's, and goes from one to the
 * next in the frame that no longer draws the first: as its ground does.
 *
 * ⚠️ **And a village house model's floor, since #4810**, by the same passes: the
 * ground under its corners is asked on the pass its point's is
 * ({@link settledHeightAt} §`house`). On a frame's ground a house stood 1.8 m
 * up for a few metres of riding, in view, and down again. Where a road winds
 * back beside itself no one floor is on all the ground a pass draws there, 19 m
 * apart at the worst: the house has one floor over all of it, on a base down to
 * the lowest, or where that would be too tall an empty plot for the pass
 * ({@link houseFloorOn}).
 *
 * Every height here is a function of the route and the place alone, so it is
 * the same on lap two, and the same whichever way the rider's odometer came
 * to it. What is kept is kept to save asking again, never to remember.
 *
 * ⚠️ **No frame after a ride's first asks for a whole view's ground at once**
 * — #4919. Each is about half a millisecond on a desktop, and a view asks for
 * some twenty. Three moments of a ride did: the frame its map came late in,
 * where a plant the map says nothing of keeps the ground it had
 * ({@link Unmapped}); the first one past a finish, whose ground is built
 * a stretch a frame on the way to it ({@link settlePastTheFinish}); and, since
 * #4810, the one a village comes into view in, whose houses are asked of all
 * the road they are seen from, and are decided a step a frame before it does
 * ({@link settleHousesAhead}).
 */

import type { RouteProfile } from '@onyourleft/domain';

import { CAMERA_BEHIND_METRES, horizontalSpread } from './camera';
import { LEVELLING_REACH_METRES, type LandClassMask } from './land-class';
import { footedOn, groundBuiltAside, TERRAIN_COLUMN_OFFSETS } from './landform';
import { drawnPastTheFinish } from './past-the-finish';
import { nearestOnDrawnRoad, passesOnDrawnRoad } from './road-grid';
import { sameOrigin, type ScatterItem } from './scatter';
import { routeOf, sceneryAnchor } from './scenery-anchor';
import {
  floorOverAll,
  groundedFootprintOf,
  houseHeldBy,
  villageHousesAt,
  type HouseAlong,
  type HouseFloor,
} from './settlements';
import {
  drawnRoadFrame,
  roadCorridor,
  VIEW_AHEAD_METRES,
  VIEW_BEHIND_METRES,
  type CorridorOrigin,
} from './terrain';

/** How much road shares one build of the ground, in metres: a plant's height is asked of its stretch's. */
export const SETTLED_STRETCH_METRES = 25;

/** How far short of a stretch the rider is when its ground is asked, in metres. */
export const SETTLED_FROM_METRES = 20;

/**
 * How near a pass of the road runs to a plant for the plant to have a height
 * on it, in metres. Past it the pass's rider sees the plant across the pass
 * it is nearer to.
 */
export const PASS_REACH_METRES = 60;

/** How far apart along the road two passes are, at the least: closer, and every frame draws both. */
const PASS_APART_METRES = VIEW_BEHIND_METRES;

/**
 * Two passes near enough along the road for one view to hold both share a
 * height, the nearer's, where their two are this near the same, in metres:
 * the two sides of one bend. Passes further apart do not, however near their
 * heights: beside a road ridden out and back 3 m off itself, half a metre is
 * a plant standing over the ground on the way home.
 */
const SAME_GROUND_METRES = 1;

/** The reaches {@link passesBeside} asks at: a wide one alone runs the two legs of a hairpin together. */
const PASS_REACHES = [15, 30, 45, PASS_REACH_METRES] as const;

/** And for a plant no pass is beside: the nearest road there is, out to where the ground ends. */
const FAR_REACHES = [120, 240, 480] as const;

/**
 * How many stretches short of its own a plant's ground is asked where its own
 * draws none, the first that draws any there: a bend's ground is drawn further
 * out from afar than from beside it (`landform.ts` §`foldReach`), and a plant
 * seen only from there still has one height.
 */
const STRETCHES_SHORT = [2, 4, 8, 14] as const;

/**
 * How far short of a finish the ground past it is begun, in metres: at most some
 * thirty-five stretches, one a frame, and fifty frames at 2 m a frame.
 */
const FINISH_LEAD_METRES = 100;

/**
 * How far off the map can move the ground at a place, in metres: the ground's
 * own reach, and the reach a town levels it from. A bound: the furthest
 * measured was 380 m, on `switchbacks` and hairpins, a town at one edge of the
 * widest triangle's ground.
 */
const LAND_REACHES_METRES =
  (TERRAIN_COLUMN_OFFSETS[TERRAIN_COLUMN_OFFSETS.length - 1] as number) + LEVELLING_REACH_METRES;

/**
 * How far out of view a house is when its grounds are begun, in metres. A stretch a
 * frame is some seventeen frames for the first house of a village, and as many
 * again where a second leg is in the view: at 2 m a frame, a fast descent on a
 * slow screen, fifty frames.
 */
const HOUSE_LEAD_METRES = 100;

/** How far past a pass the rider is as the next one is asked, in metres. */
const PASSED_METRES = 0.001;

/** Stretches of ground kept: a view of {@link SETTLED_STRETCH_METRES} stretches, and a few of another leg's. */
const STRETCHES_KEPT = 48;

/** Places kept, some eight kilometres of planted road; past it the oldest is asked again if it comes back. */
const PLACES_KEPT = 8192;

/** How far round its point a house reaches, in metres: as far off the side of the frame it is still seen. */
const HOUSE_REACH_METRES = 10;

/** How far to a side a rider sees, a metre ahead: on a tablet, held on its side. */
const HOUSE_SEEN_SPREAD = horizontalSpread(16 / 9);

type Ground = (x: number, z: number) => number;

/** One place: how far along the road each pass beside it is, the nearest first, and the ground's height on each. */
interface Place {
  readonly x: number;
  readonly z: number;
  readonly along: readonly number[];
  /**
   * `undefined` until a rider comes to that pass, and `NaN` where none of its
   * ground is drawn there. ⚠️ Asked a pass at a time and never all at once: a
   * recorded ride of forty laps of a park has forty passes beside every tree,
   * and all of them, asked as it came into view, were a ground built for each.
   */
  readonly heights: (number | undefined)[];
  /** #4810: the house model that stands there, if one does: its heights are its floor's. */
  readonly house: ScatterItem | undefined;
  /** Its floor on each pass, once asked; `NaN` where its plot is empty. @see houseFloorOn */
  readonly floors: (number | undefined)[];
  /** The land the heights were asked on: on another only the passes hold. */
  readonly land: LandClassMask;
}

interface Settled {
  /** The road as the ride draws it: the route, or the route drawn on past its finish. */
  readonly profile: RouteProfile;
  /** The route itself. @see routeOf */
  readonly route: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly seed: number;
  readonly land: LandClassMask;
  readonly stretches: Map<number, Ground>;
  readonly unmapped: Unmapped | undefined;
  /** Nothing of it was kept from another ride: its next frame is its first. */
  readonly begins: boolean;
  /** The houses about to come into view, once asked. @see settleHousesAhead */
  coming: Coming | undefined;
  /** By {@link placeKey}. */
  readonly at: Map<number, Place>;
  /** The same of the houses. */
  readonly houses: Map<number, Place>;
}

/**
 * The ride as it was before its map came late, and the box that map was kept
 * out of ({@link LandClassMask.keptOut}) — #4919. A place far enough inside
 * the box has the same ground on either land, and is asked it of this one,
 * which has built it for every plant in view.
 *
 * ⚠️ By the PLACE, and not by the stretch: a stretch's ground runs on 400 m
 * past the last plant that asks it, and out of the box, for a rider near the
 * end of the road kept out. Every plant in view is still far enough inside
 * (`late-scenery.ts` §`LATE_SCENERY_CLEAR_METRES`).
 */
interface Unmapped {
  readonly ride: Settled;
  readonly box: NonNullable<LandClassMask['keptOut']>;
}

/** The village houses about to come into view. @see settleHousesAhead */
interface Coming {
  /** How far along the road they have been looked for. */
  readonly to: number;
  /** Those still to be settled, the first to come into view first. */
  readonly houses: ComingHouse[];
}

interface ComingHouse extends HouseAlong {
  /** Where the rider is as it first comes into view. */
  readonly rider: number;
  /** What is still to be built for the pass it is asked of next; `undefined` before that is worked out. */
  stretches: number[] | undefined;
}

/** How many grounds have been built, of any ride: what one frame built is what it adds. */
let grounds = 0;

/** What {@link grounds} was at the end of the last frame. @see settleHousesAhead */
let groundsBefore = 0;

/** The ride's own, last asked: another route, land or seed replaces it. */
let settled: Settled | undefined;

/** One number a place, so that a lookup allocates nothing; {@link Place} says whose it is. */
function placeKey(x: number, z: number): number {
  return x * 73_856.093 + z;
}

/** The ground as the rider sees it coming up to `stretch`, counted in {@link SETTLED_STRETCH_METRES}. */
function groundBefore(ride: Settled, asked: number): Ground {
  const { route, origin, seed, land, stretches } = ride;
  // Before the start of a road that is not a loop is its start.
  const stretch = route.loop ? asked : Math.max(0, asked);
  const known = stretches.get(stretch);
  if (known !== undefined) {
    // Last asked, last to go.
    stretches.delete(stretch);
    stretches.set(stretch, known);
    return known;
  }
  // Past a finish the road is the one drawn on. Up to the last stretch asked of
  // a plant beside the route it is the route's own, so nothing moves at the line.
  const total = route.totalDistance;
  const past = !route.loop && (stretch - 1) * SETTLED_STRETCH_METRES > total;
  const short = stretch * SETTLED_STRETCH_METRES - SETTLED_FROM_METRES;
  // Before the start of a loop is the end of its lap.
  const rider = route.loop
    ? ((short % total) + total) % total
    : Math.max(0, past ? short : Math.min(total, short));
  const profile = past ? drawnPastTheFinish(route, short) : route;
  const corridor = roadCorridor(profile, origin, rider);
  const ground = groundBuiltAside(profile, origin, corridor, seed, land);
  grounds += 1;
  stretches.set(stretch, ground);
  if (stretches.size > STRETCHES_KEPT) {
    stretches.delete(stretches.keys().next().value as number);
  }
  return ground;
}

/** How far apart two places on the road are along it, the shorter way round a loop. */
function between(profile: RouteProfile, one: number, other: number): number {
  const apart = Math.abs(one - other);
  return profile.loop ? Math.min(apart, profile.totalDistance - apart) : apart;
}

/** How far along the road each pass beside `(x, z)` is nearest it, the nearest pass first. */
function passesBeside(ride: Settled, x: number, z: number): readonly number[] {
  const { profile, origin } = ride;
  const passes: number[] = [];
  for (const reach of PASS_REACHES) {
    for (const { along } of passesOnDrawnRoad(profile, origin, x, z, reach)) {
      if (passes.every((other) => between(profile, along, other) > PASS_APART_METRES)) {
        passes.push(along);
      }
    }
  }
  if (passes.length > 0) return passes;
  for (const reach of FAR_REACHES) {
    const nearest = nearestOnDrawnRoad(profile, origin, x, z, reach);
    if (nearest !== undefined) return [nearest.along];
  }
  return [];
}

/** The ride whose ground `(x, z)` is asked of. @see Unmapped */
function rideFor(ride: Settled, x: number, z: number): Settled {
  if (ride.unmapped === undefined) return ride;
  const { ride: unmapped, box } = ride.unmapped;
  const clear =
    x - LAND_REACHES_METRES > box.minX &&
    x + LAND_REACHES_METRES < box.maxX &&
    z - LAND_REACHES_METRES > box.minZ &&
    z + LAND_REACHES_METRES < box.maxZ;
  return clear ? unmapped : ride;
}

/**
 * The height of the ground at `(x, z)` as the rider comes up to `along`, or
 * `NaN` where none is drawn: the middle one of three neighbouring stretches'
 * grounds, so that a frame that draws another leg's there is outvoted.
 */
function heightBefore(asked: Settled, along: number, x: number, z: number): number {
  const ride = rideFor(asked, x, z);
  const stretch = Math.floor(along / SETTLED_STRETCH_METRES);
  const own = groundBefore(ride, stretch)(x, z);
  const before = groundBefore(ride, stretch - 1)(x, z);
  const after = groundBefore(ride, stretch + 1)(x, z);
  const middle = Math.max(Math.min(own, before), Math.min(Math.max(own, before), after));
  if (!Number.isNaN(middle)) return middle;
  for (const height of [own, before, after]) if (!Number.isNaN(height)) return height;
  for (const short of STRETCHES_SHORT) {
    const height = groundBefore(ride, stretch - short)(x, z);
    if (!Number.isNaN(height)) return height;
  }
  return Number.NaN;
}

function placeAt(ride: Settled, x: number, z: number, house?: ScatterItem): Place {
  const places = house === undefined ? ride.at : ride.houses;
  const key = placeKey(x, z);
  const known = places.get(key);
  const same = known !== undefined && known.x === x && known.z === z;
  if (same && known.land === ride.land) return known;
  const along = same ? known.along : passesBeside(ride, x, z);
  const place = {
    x,
    z,
    along,
    heights: along.map(() => undefined),
    house,
    floors: along.map(() => undefined),
    land: ride.land,
  };
  places.set(key, place);
  if (places.size > PLACES_KEPT) {
    places.delete(places.keys().next().value as number);
  }
  return place;
}

/**
 * The ground's own height at `place` on its `pass`, kept once it is asked —
 * and a house's floor over it, its corners' ground asked on the same pass.
 */
function heightOn(ride: Settled, place: Place, pass: number): number {
  const known = place.heights[pass];
  if (known !== undefined) return known;
  const along = place.along[pass] as number;
  const { x, z, house } = place;
  const ground = heightBefore(ride, along, x, z);
  const footprint = house && groundedFootprintOf(house);
  const height =
    house === undefined || footprint === undefined || Number.isNaN(ground)
      ? ground
      : footedOn(house, footprint, ground, (atX, atZ) => heightBefore(ride, along, atX, atZ));
  place.heights[pass] = height;
  return height;
}

/** The height a plant at `place` has on its `pass`: the pass's own, or a nearer pass's it shares. */
function standsOn(ride: Settled, place: Place, pass: number): number {
  const height = heightOn(ride, place, pass);
  for (let nearer = 0; nearer < pass; nearer += 1) {
    const [here, there] = [place.along[pass] as number, place.along[nearer] as number];
    if (between(ride.route, here, there) > VIEW_AHEAD_METRES) continue;
    const other = heightOn(ride, place, nearer);
    if (Math.abs(height - other) <= SAME_GROUND_METRES) return other;
  }
  return height;
}

/**
 * Whether a house at `(x, z)` is in a tablet's frame from anywhere about where
 * `stretch`'s ground is asked, a stretch either way. On a winding road much of
 * a pass looks away from it, and what is drawn under it then is not seen.
 */
function inViewFrom({ route, origin }: Settled, stretch: number, x: number, z: number): boolean {
  const from = stretch * SETTLED_STRETCH_METRES - SETTLED_FROM_METRES;
  for (let step = -1; step <= 1; step += 1) {
    const road = drawnRoadFrame(route, origin, from + step * SETTLED_STRETCH_METRES);
    if (road === undefined) return true;
    // The road runs along `(normalZ, -normalX)`, and the camera is behind the rider on it.
    const [dx, dz] = [x - road.x, z - road.z];
    const ahead = dx * road.normalZ - dz * road.normalX + CAMERA_BEHIND_METRES;
    const across = Math.abs(dx * road.normalX + dz * road.normalZ);
    if (ahead <= -HOUSE_REACH_METRES) continue;
    if (across <= Math.max(0, ahead) * HOUSE_SEEN_SPREAD + HOUSE_REACH_METRES) return true;
  }
  return false;
}

/**
 * Whether the ground drawn at the house at `place` holds it at its floor on its
 * `pass` from everywhere along that pass it is seen from — #4810's review. Its
 * floor is the ground's from beside it, and from further back another leg's
 * sheet may lie over the place, or its own be drawn metres lower.
 */
function heldOn(
  ride: Settled,
  { x, z, along, house }: Place,
  pass: number,
  floor: number,
): boolean {
  if (house === undefined) return true;
  const on = rideFor(ride, x, z);
  return seenFrom(ride, x, z, along[pass] as number).every((stretch) =>
    houseHeldBy(house, floor, groundBefore(on, stretch)),
  );
}

/** The stretches of the pass at `along` that a house at `(x, z)` is seen from, the nearest first. */
function seenFrom(ride: Settled, x: number, z: number, along: number): readonly number[] {
  const own = Math.floor(along / SETTLED_STRETCH_METRES);
  const seen: number[] = [];
  // From the stretch the rider goes past it on, back to the first whose view reaches it.
  const least = own + 1 - VIEW_AHEAD_METRES / SETTLED_STRETCH_METRES;
  for (let stretch = own + 1; stretch >= least; stretch -= 1) {
    if (stretch < 0 && !ride.route.loop) break;
    if (inViewFrom(ride, stretch, x, z)) seen.push(stretch);
  }
  return seen;
}

/** How near a house raised on its base another leg's ground may end, in metres. @see houseFloorOn */
const SHEET_ROUND_METRES = 6;

/**
 * The floor of the house at `place` on its `pass`, or `NaN` where its plot is
 * empty all that pass: decided once, so that nothing comes and goes with the
 * rider. It is the ground's from beside it where the pass holds it there
 * ({@link heldOn}) and so does every other pass one view can hold with it: the
 * house is in view as the rider goes from the one to the other, and where only
 * one held it, it went 20 m from them. Where they do not, it is one floor over
 * all of that ground, on a base down to the lowest of it (`settlements.ts`
 * §`floorOverAll`), with steps up to its door; and the plot is empty where the
 * base or the steps would be too many.
 */
function houseFloorOn(ride: Settled, place: Place, pass: number): number {
  const known = place.floors[pass];
  if (known !== undefined) return known;
  const { x, z, along, house } = place;
  const near = along.flatMap((there, other) =>
    between(ride.route, along[pass] as number, there) > VIEW_AHEAD_METRES ? [] : [other],
  );
  const held = near.every((other) => {
    const own = standsOn(ride, place, other);
    return Number.isNaN(own) || heldOn(ride, place, other, own);
  });
  let floor = held ? standsOn(ride, place, pass) : Number.NaN;
  if (!held && house !== undefined) {
    const on = rideFor(ride, x, z);
    const stretches = new Set(
      near.flatMap((other) => stretchesOf(ride, x, z, along[other] as number)),
    );
    const grounds = [...stretches].map((stretch) => groundBefore(on, stretch));
    const doors = near.map(
      (other) => (atX: number, atZ: number) => heightBefore(ride, along[other] as number, atX, atZ),
    );
    floor = floorOverAll(house, grounds, SHEET_ROUND_METRES, doors) ?? Number.NaN;
  }
  place.floors[pass] = floor;
  return floor;
}

/** The stretches a house at `(x, z)` is stood on over the pass at `along`: beside it, and seen from. */
function stretchesOf(ride: Settled, x: number, z: number, along: number): readonly number[] {
  const own = Math.floor(along / SETTLED_STRETCH_METRES);
  return [own - 1, own, own + 1, ...seenFrom(ride, x, z, along)];
}

/**
 * Whether two lands lay one ground: the same land, or the same map with a
 * route's own planting set out on it (`composed/composed-scenery.ts`
 * §`openLand`), which is a new object as a road is drawn on past its finish
 * and says nothing the ground reads.
 */
function sameMap(one: LandClassMask, other: LandClassMask): boolean {
  return one.classAt === other.classAt && one.builtUpDistances === other.builtUpDistances;
}

/** What `held` is to a ride that takes `land` up on the way, if that is what this is. */
function unmappedOn(held: Settled, land: LandClassMask): Unmapped | undefined {
  if (held.land.bytes > 0 || land.keptOut === undefined) return undefined;
  return { ride: held, box: land.keptOut };
}

/** What is kept for this ride, begun again where the road, the land or the seed is another. */
function rideOn(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
): Settled {
  const route = routeOf(profile);
  const held =
    settled?.route === route && settled.seed === seed && sameOrigin(settled.origin, origin)
      ? settled
      : undefined;
  if (held?.profile === profile && held.land === land) return held;
  const same = held !== undefined && sameMap(held.land, land);
  settled = {
    profile,
    route,
    origin,
    seed,
    land,
    // The ground up to a finish is the same whether or not the road is drawn on past it.
    stretches: same ? held.stretches : new Map<number, Ground>(),
    unmapped: same ? held.unmapped : held && unmappedOn(held, land),
    begins: held === undefined,
    coming: undefined,
    at: held?.profile === profile ? held.at : new Map<number, Place>(),
    houses: held?.profile === profile ? held.houses : new Map<number, Place>(),
  };
  return settled;
}

/**
 * Builds one stretch of the ground past a finish, if the rider is within
 * {@link FINISH_LEAD_METRES} of it and one is still to be built — #4919, asked
 * once a frame. The road past a finish is drawn from the first frame past it
 * (`past-the-finish.ts`), the whole view of it at once with every plant beside
 * it, and that frame built all their ground.
 */
export function settlePastTheFinish(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
  riderDistance: number,
): void {
  const total = profile.totalDistance;
  if (profile.loop || sceneryAnchor(profile) !== undefined) return;
  // Nor past it: the road drawn on never ends within the lead.
  if (riderDistance < total - FINISH_LEAD_METRES) return;
  const ride = rideOn(profile, origin, seed, land);
  // From the first stretch asked past the finish to the one after the last in view.
  const first = Math.floor(total / SETTLED_STRETCH_METRES) + 2;
  const last = Math.floor((total + VIEW_AHEAD_METRES) / SETTLED_STRETCH_METRES) + 1;
  // And then a view back from there: a village standing past the finish comes into
  // view whole, and is asked of all the road it is seen from (`heldOn`).
  const back = Math.max(0, first - VIEW_AHEAD_METRES / SETTLED_STRETCH_METRES);
  const asked = Array.from({ length: last - back + 1 }, (_, at) =>
    first + at <= last ? first + at : back + first + at - last - 1,
  );
  // Some plants there may be asked of the ride before its map, and some of this one.
  for (const on of [ride.unmapped?.ride, ride]) {
    if (on === undefined) continue;
    for (const stretch of asked) {
      if (on.stretches.has(stretch)) continue;
      groundBefore(on, stretch);
      return;
    }
  }
}

/** The pass of `place` a rider at `riderDistance` sees it from, of those with ground there; −1 for none. */
function passAt({ route }: Settled, { along, heights }: Place, riderDistance: number): number {
  // The first still drawn: the one being ridden up to or just past.
  const from = riderDistance - VIEW_BEHIND_METRES;
  const total = route.totalDistance;
  let next = -1;
  let least = Infinity;
  for (let pass = 0; pass < along.length; pass += 1) {
    if (Number.isNaN(heights[pass])) continue;
    const ahead = (along[pass] as number) - from;
    // A lap comes round to a pass again. A road with none does not: once
    // every pass is behind, the last one ridden is the one still standing.
    const until = route.loop
      ? ((ahead % total) + total) % total
      : ahead >= 0
        ? ahead
        : total - ahead;
    if (until < least) {
      least = until;
      next = pass;
    }
  }
  return next;
}

/** What {@link settledHeightAt} says of `place` with the rider at `riderDistance`. */
function answerAt(ride: Settled, place: Place, riderDistance: number): number | undefined {
  for (let tried = 0; tried < place.along.length; tried += 1) {
    const next = passAt(ride, place, riderDistance);
    if (next < 0) return undefined;
    const height = standsOn(ride, place, next);
    if (Number.isNaN(height)) continue;
    return place.house === undefined ? height : houseFloorOn(ride, place, next);
  }
  return undefined;
}

/**
 * Readies the village houses about to come into view, one step a frame, after
 * what the frame draws — #4810: builds one stretch of the ground a house is
 * decided on, or decides one whose ground is all there. A house is asked of
 * every stretch it is seen from ({@link heldOn}), so the first of a village
 * asked for a whole view's in the frame it came in. A frame that has built a
 * ground for something else builds none here.
 *
 * Nothing here says what stands where: a house a frame asks for before its
 * turn is answered then and there, and the same ({@link answerAt}). A ride's
 * first frame takes every step there is.
 */
export function settleHousesAhead(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
  riderDistance: number,
): void {
  const spent = grounds !== groundsBefore;
  groundsBefore = grounds;
  if (sceneryAnchor(routeOf(profile)) !== undefined) return;
  const ride = rideOn(profile, origin, seed, land);
  const first = ride.begins && ride.coming === undefined;
  const coming = comingTo(ride, riderDistance);
  if (spent && !first) return;
  while (coming.length > 0) {
    if (!settleStep(ride, coming[0] as ComingHouse)) coming.shift();
    else if (!first) break;
  }
  groundsBefore = grounds;
}

/**
 * The floor of every village house settled so far, on the pass a rider at
 * `riderDistance` sees it on — #4810, for the front path that leads to it
 * (`streets.ts` §`withoutEmptyPlots`): those a frame has asked for, which is
 * every one it draws, and those {@link settleHousesAhead} has come to. A plot
 * more than {@link VIEW_BEHIND_METRES} back along the road is neither, so where
 * a road winds its path can stand in the frame of a ride begun there and not of
 * one ridden there. No house's height is.
 */
export function houseFloors(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
  riderDistance: number,
): readonly HouseFloor[] {
  if (sceneryAnchor(routeOf(profile)) !== undefined) return [];
  const ride = rideOn(profile, origin, seed, land);
  const floors: HouseFloor[] = [];
  for (const place of ride.houses.values()) {
    if (place.land !== land) continue;
    const floor = place.floors[passAt(ride, place, riderDistance)];
    if (floor !== undefined) floors.push({ x: place.x, z: place.z, floor });
  }
  return floors;
}

/** The houses still to be settled out to {@link HOUSE_LEAD_METRES} past the view, looked for a stretch at a time. */
function comingTo(ride: Settled, riderDistance: number): ComingHouse[] {
  const view = riderDistance + VIEW_AHEAD_METRES;
  const lead = view + HOUSE_LEAD_METRES;
  const held = ride.coming;
  // Where the rider has jumped, on or back, it is begun again, from what is in view.
  const follows = held !== undefined && held.to >= view && held.to <= lead + HOUSE_LEAD_METRES;
  if (follows && held.to >= lead) return held.houses;
  const from = follows ? held.to : riderDistance - VIEW_BEHIND_METRES;
  const to = lead + SETTLED_STRETCH_METRES;
  const houses = follows ? held.houses : [];
  for (const house of villageHousesAt(ride.profile, ride.origin, ride.seed, from, to, ride.land)) {
    const rider = Math.max(riderDistance, house.along - VIEW_AHEAD_METRES);
    houses.push({ ...house, rider, stretches: undefined });
  }
  ride.coming = { to, houses };
  return houses;
}

/**
 * One step of settling `house` on each pass it will be asked of while it is in
 * view: a ground built, or its answer on a pass. `false` once none is left.
 */
function settleStep(ride: Settled, house: ComingHouse): boolean {
  const { item, along } = house;
  const place = placeAt(ride, item.x, item.z, item);
  const total = ride.route.totalDistance;
  let { rider } = house;
  while (rider <= along + VIEW_BEHIND_METRES) {
    const pass = passAt(ride, place, rider);
    if (pass < 0) return false;
    if (place.floors[pass] === undefined) {
      house.stretches ??= stretchesAsked(ride, place, pass);
      const on = rideFor(ride, place.x, place.z);
      const before = grounds;
      for (let next = house.stretches.pop(); next !== undefined; next = house.stretches.pop()) {
        groundBefore(on, next);
        if (grounds !== before) return true;
      }
      house.stretches = undefined;
      answerAt(ride, place, rider);
      return true;
    }
    // On to where that pass is no longer drawn, and the next one is asked.
    const left = (place.along[pass] as number) - (rider - VIEW_BEHIND_METRES);
    const until = ride.route.loop ? ((left % total) + total) % total : left;
    if (until < 0) return false;
    rider += until + PASSED_METRES;
  }
  return false;
}

/** Every stretch whose ground decides a house at `place` on its `pass`. @see houseFloorOn */
function stretchesAsked(ride: Settled, { x, z, along }: Place, pass: number): number[] {
  const near = along.filter(
    (there) => between(ride.route, along[pass] as number, there) <= VIEW_AHEAD_METRES,
  );
  return [...new Set(near.flatMap((there) => stretchesOf(ride, x, z, there)))];
}

/**
 * The height of the ground a plant at `(x, z)` stands on with the rider at
 * `riderDistance`, or `undefined` where the ride has none to give: no ground
 * is drawn there from the road beside it, or the ride is through the open
 * world, whose road is the rider's to choose and is not known ahead: a plant
 * there stands by the height it was planned at (`landform.ts` §`sheetNearest`).
 *
 * With a `house` there, the height of its floor (`landform.ts` §`footedOn`) over
 * the ground under it on that one pass, or `NaN` where its plot is empty on it
 * ({@link houseFloorOn}) — #4810: on a frame's own ground a house
 * stepped as another leg's came over a corner of it, 1.8 m up and down again
 * with its trees standing still.
 */
export function settledHeightAt(
  profile: RouteProfile,
  origin: CorridorOrigin,
  seed: number,
  land: LandClassMask,
  riderDistance: number,
  x: number,
  z: number,
  house?: ScatterItem,
): number | undefined {
  const route = routeOf(profile);
  if (sceneryAnchor(route) !== undefined) return undefined;
  const ride = rideOn(profile, origin, seed, land);
  const place = placeAt(ride, x, z, house);
  return answerAt(ride, place, riderDistance);
}
