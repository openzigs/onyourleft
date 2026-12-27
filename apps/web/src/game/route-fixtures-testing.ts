// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Routes for the landform, the water and the settlements to be asserted over —
 * #458, #459, #460. Built from arithmetic, as every route in this repository's
 * tests is: nothing here is a real place, and ADR 0009 is not engaged.
 *
 * ⚠️ **A `-testing.ts` file, which `check-wiring.mjs` §`isTestSupport` reads as
 * test support rather than product code.** It is imported by Vitest suites and
 * by the browser harness, and by nothing that ships.
 */

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  type RoutePoint,
  type RouteProfile,
} from '@onyourleft/domain';

/** The latitude every fixture here sits at: temperate, near sea level. */
export const FIXTURE_LATITUDE = 51.5;

const METRES_PER_DEGREE_LATITUDE = 111_320;

/**
 * A straight route running due north, `length` metres long, whose elevation at
 * each metre along it is `elevation(along)`.
 *
 * North rather than east so that local `z` is route distance and `x` is the
 * lateral offset, which is the frame a reader of a failing assertion thinks in.
 */
export function northRoute(
  length: number,
  elevation: (along: number) => number,
  /** `latitude`, since #1623: where the road starts, degrees north; {@link FIXTURE_LATITUDE} by default. */
  options: { readonly loop?: boolean; readonly latitude?: number } = {},
): RouteProfile {
  const points: RoutePoint[] = [];
  const from = options.latitude ?? FIXTURE_LATITUDE;
  for (let along = 0; along <= length + 1e-9; along += 10) {
    points.push({
      position: geographicPosition(
        degreesLatitude(from + along / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(elevation(along)),
    });
  }
  return routeProfile(points, { loop: options.loop ?? false });
}

/**
 * {@link northRoute} turned: a straight road that runs `heading` degrees east
 * of north — #4749. At `heading` 0 it is {@link northRoute}'s road to the
 * last bit.
 *
 * ⚠️ **A road that runs neither north nor east is the usual one, and the one
 * a north road hides costs on.** A box square to the axes is narrow along a
 * north road and covers most of the frame on any other, which is how the
 * ground reading's row scan measured a third of what it cost (#4709).
 */
export function headedRoute(
  length: number,
  elevation: (along: number) => number,
  heading: number,
  options: { readonly latitude?: number } = {},
): RouteProfile {
  const points: RoutePoint[] = [];
  const from = options.latitude ?? FIXTURE_LATITUDE;
  const turn = (heading * Math.PI) / 180;
  const metresPerDegreeLongitude = METRES_PER_DEGREE_LATITUDE * Math.cos((from * Math.PI) / 180);
  for (let along = 0; along <= length + 1e-9; along += 10) {
    points.push({
      position: geographicPosition(
        degreesLatitude(from + (along * Math.cos(turn)) / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + (along * Math.sin(turn)) / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(elevation(along)),
    });
  }
  return routeProfile(points, { loop: false });
}

/**
 * #458's own fixture: 300 m level, a **10 % climb** of 500 m, a **10 % descent**
 * of 500 m, and 500 m level again. The climb is from 300 m to 800 m and the
 * descent from 800 m to 1 300 m.
 */
export function hillRoute(): RouteProfile {
  return northRoute(1_800, (along) => {
    if (along <= 300) return 0;
    if (along <= 800) return (along - 300) * 0.1;
    if (along <= 1_300) return 50 - (along - 800) * 0.1;
    return 0;
  });
}

/**
 * #459's own fixture: a road that descends 30 m into a valley and climbs out of
 * it again, the floor at **1 000 m**, on a 3 km route that is level at both
 * ends.
 */
export function valleyRoute(): RouteProfile {
  return northRoute(3_000, (along) => {
    if (along <= 400) return 30;
    if (along <= 1_000) return 30 - ((along - 400) / 600) * 30;
    if (along <= 1_600) return ((along - 1_000) / 600) * 30;
    return 30;
  });
}

/**
 * {@link valleyRoute}'s valley on a road that turns a corner at its floor —
 * #543's review. Sampled every **25 m**, the way a planner exports a road, and
 * with a single corner of `degrees` (to the right) at **1 000 m**, which is
 * where the stream crosses: north before it, `degrees` east of north after.
 *
 * ⚠️ The case every other bridge fixture here cannot be: they are straight, and
 * on a straight the drawn road and the route's centreline are the same line
 * (`terrain.ts` §`BEND_SMOOTHING_METRES`), so a part placed from the wrong one
 * stands in the right place anyway.
 */
export function bentValleyRoute(degrees = 45): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const corner = 1_000;
  const turn = (degrees * Math.PI) / 180;
  const points: RoutePoint[] = [];
  for (let along = 0; along <= 3_000 + 1e-9; along += 25) {
    const past = Math.max(0, along - corner);
    const east = past * Math.sin(turn);
    const north = Math.min(along, corner) + past * Math.cos(turn);
    const elevation =
      along <= 400
        ? 30
        : along <= 1_000
          ? 30 - ((along - 400) / 600) * 30
          : along <= 1_600
            ? ((along - 1_000) / 600) * 30
            : 30;
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + east / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(elevation),
    });
  }
  return routeProfile(points, { loop: false });
}

/**
 * A level road with ONE sharp corner in one sample — #571. Sampled every
 * **25 m**, as {@link bentValleyRoute} is, with the corner of `degrees` (to the
 * `hand` side) at **1 500 m** and 1 500 m more on the new heading.
 *
 * ⚠️ **Level and dry on purpose**, where {@link bentValleyRoute} is neither:
 * its corner is the valley floor, so a stream crosses there and `inWater`
 * takes away the field boundaries and the scenery a corner test is about. At
 * nought metres everywhere a field is enclosed and the scenery is planted
 * right through the corner, which is the only place the drawn road
 * (`terrain.ts` §`BEND_SMOOTHING_METRES`) and the route are different lines.
 *
 * `grade`, a fraction, tilts the whole road at that steady gradient — #2101's
 * review: a climb or descent through the corner, so its two legs pass at
 * different heights. Nought, the default, is the level road above.
 * `gradeAfter`, the same by default, is the gradient past the corner — #2117's
 * ruling of 2026-11-04: a climb that levels off at the bend, so the far leg
 * runs level at the bend's height, above a rider still on the climb.
 */
export function plannerCornerRoute(
  degrees = 90,
  hand: 'right' | 'left' = 'right',
  grade = 0,
  gradeAfter = grade,
): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const corner = 1_500;
  const turn = (degrees * Math.PI) / 180;
  const mirror = hand === 'right' ? 1 : -1;
  const points: RoutePoint[] = [];
  for (let along = 0; along <= 3_000 + 1e-9; along += 25) {
    const past = Math.max(0, along - corner);
    const east = mirror * past * Math.sin(turn);
    const north = Math.min(along, corner) + past * Math.cos(turn);
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + east / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(grade * Math.min(along, corner) + gradeAfter * past),
    });
  }
  return routeProfile(points, { loop: false });
}

/**
 * A very sharp corner as a course sampled every 10 m draws it — #2149: 1 500 m
 * north, a bend of `radius` through `degrees` to the `hand` side with a sample
 * about every 10 m round its arc, and 1 500 m on along the new heading;
 * climbing at `grade` to the bend and level after it.
 *
 * ⚠️ **Not {@link plannerCornerRoute}, which turns at one sample.** Its
 * corridor rounds the corner over `terrain.ts` §`BEND_SMOOTHING_METRES` and
 * the legs' ground covers the bend's inside; spread over several samples, as
 * on the owner's course, the rows round the bend fan about a centre near the
 * road, which is where the pocket of #2149 lay.
 */
export function sampledCornerRoute(
  degrees: number,
  hand: 'right' | 'left',
  radius: number,
  grade = 0,
): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const turn = (degrees * Math.PI) / 180;
  const mirror = hand === 'right' ? 1 : -1;
  const points: RoutePoint[] = [];
  let along = 0;
  let lastEast = 0;
  let lastNorth = 0;
  const push = (east: number, north: number): void => {
    along += Math.hypot(east - lastEast, north - lastNorth);
    lastEast = east;
    lastNorth = north;
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + (mirror * east) / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(grade * Math.min(along, 1_500)),
    });
  };
  for (let north = 0; north < 1_500; north += 10) push(0, north);
  const steps = Math.max(1, Math.round((turn * radius) / 10));
  for (let step = 0; step <= steps; step += 1) {
    const angle = (step / steps) * turn;
    push(radius * (1 - Math.cos(angle)), 1_500 + radius * Math.sin(angle));
  }
  const endEast = radius * (1 - Math.cos(turn));
  const endNorth = 1_500 + radius * Math.sin(turn);
  for (let leg = 10; leg <= 1_500; leg += 10) {
    push(endEast + leg * Math.sin(turn), endNorth + leg * Math.cos(turn));
  }
  return routeProfile(points, { loop: false });
}

/**
 * How many samples either side of {@link jitteredJunctionRoute}'s corner are
 * moved sideways: **six**, 60 m of road each way, the stretch a GPS track or a
 * traced street wanders over through a junction.
 */
export const JUNCTION_JITTERED_SAMPLES = 6;

/**
 * A street corner as an imported course draws it — #2422: 1 500 m north, a
 * turn of `degrees` to the `hand` side at **one sample**, and 1 500 m on along
 * the new heading, sampled every **10 m** (one second of a GPS track at
 * 36 km/h). The {@link JUNCTION_JITTERED_SAMPLES} samples either side of the
 * corner are moved across their own leg by up to `jitter` metres, uniformly,
 * from a 32-bit xorshift started at `seed`, so the same arguments are always
 * the same route.
 *
 * ⚠️ **Synthetic, and derived from a shape, not a place**: no coordinate in it
 * was read from anybody's ride. With `jitter` nought it is the same junction
 * un-jittered, which is the line radius #2422's bound is measured against.
 *
 * The default seed is one a scan of seeds on 2026-11-10 found pins the line:
 * its jitter puts the samples either side of the corner where the line, held
 * to the carriageway, can no longer spread the turn, and it turns the whole
 * 90° at the corner's one sample (a peak of 0.151 per metre against the
 * un-jittered 0.058). Most seeds do not; this is the case #2422 is about.
 *
 * `grade`, a fraction, is the road's steady gradient to the corner, and level
 * after it; nought, the default, is level throughout. A grade that changes at
 * the corner is what makes a trainer's writes there depend on WHERE the grade
 * is read, which the easing must never move.
 *
 * `vertices`, since #2422's rework, is how many samples the turn is made at:
 * one, the default, or two, half the turn at the corner's sample and half at
 * the next — a junction a recorded track cuts across between two fixes.
 */
export function jitteredJunctionRoute(
  degrees = 90,
  hand: 'right' | 'left' = 'right',
  jitter = 3,
  seed = 12_345,
  grade = 0,
  vertices: 1 | 2 = 1,
): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const corner = 1_500;
  const spacing = 10;
  const turn = (degrees * Math.PI) / 180;
  const mirror = hand === 'right' ? 1 : -1;
  let state = seed >>> 0 || 1;
  const next = (): number => {
    // A 32-bit xorshift: a fixed sequence, not a seed the ride reads.
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
  const points: RoutePoint[] = [];
  for (let along = 0; along <= 2 * corner + 1e-9; along += spacing) {
    const past = Math.max(0, along - corner);
    let east = past * Math.sin(turn);
    let north = Math.min(along, corner) + past * Math.cos(turn);
    if (vertices === 2 && past > 0) {
      // Half the turn at the corner, for one sample, and the rest after it.
      const first = Math.min(past, spacing);
      east = first * Math.sin(turn / 2) + (past - first) * Math.sin(turn);
      north = corner + first * Math.cos(turn / 2) + (past - first) * Math.cos(turn);
    }
    const fromCorner = Math.round(Math.abs(along - corner) / spacing);
    if (fromCorner >= 1 && fromCorner <= JUNCTION_JITTERED_SAMPLES) {
      // Across this sample's own leg: east on the way in, the new leg's normal after.
      const across = (2 * next() - 1) * jitter;
      if (along < corner) {
        east += across;
      } else {
        east += across * Math.cos(turn);
        north -= across * Math.sin(turn);
      }
    }
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + (mirror * east) / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(grade * Math.min(along, corner)),
    });
  }
  return routeProfile(points, { loop: false });
}

/**
 * A valley with a level floor 40 m wide and 12 % walls — #501's review. Its
 * floor meets its walls 20 m either side of the stream, inside a bridge's
 * approach (`waterways.ts` §`BRIDGE_HALF_SPAN_METRES` to
 * §`CHANNEL_BANK_METRES`), which is where an approach piece spans a bend.
 */
export function flatFloorValleyRoute(): RouteProfile {
  return northRoute(2_000, (along) =>
    Math.min(30, Math.max(0, Math.abs(along - 1_000) - 20) * 0.12),
  );
}

/**
 * A steep valley through a stream at **1 000 m** — #1997. Read over the 100 m
 * a gradient is measured on, a 12 % descent into it and a 10 % climb out, as
 * the owner's course read on the HUD; the last 40 m either side of the floor
 * are **20 %**, which is where a road drops to a stream. The 20 % is this
 * fixture's assumption, not a measurement of the owner's course: that it is the
 * owner's defect stays a hypothesis until their replay (#1997 AC4). 40 m of rise either
 * side, and level beyond.
 *
 * `roughness` adds a step of that many metres up and down every 20 m, which
 * is what a real file's elevation looks like after despiking: a corner in the
 * profile every few samples, inside a bridge's span and its approaches. Zero
 * is the smooth control.
 */
export function steepValleyRoute(roughness = 0): RouteProfile {
  return northRoute(2_000, (along) => {
    const out = Math.abs(along - 1_000);
    const wall = along < 1_000 ? 0.12 : 0.1;
    const rise = out < 40 ? out * 0.2 : 8 + (out - 40) * wall;
    const step = Math.floor(along / 20) % 2 === 0 ? roughness : -roughness;
    return Math.min(40, rise) + step;
  });
}

/**
 * #459's lake fixture: a road that drops 30 m onto a **kilometre of level
 * valley floor** from 700 m to 1 700 m and climbs out again — a flat, low,
 * enclosed stretch, which is where a lake lies. The descents are too long and
 * gentle, and the floor too wide, for a stream crossing: its lowest point is a
 * kilometre wide rather than a point.
 */
export function lakeValleyRoute(): RouteProfile {
  return northRoute(2_600, (along) => {
    if (along <= 400) return 30;
    if (along <= 700) return 30 - ((along - 400) / 300) * 30;
    if (along <= 1_700) return 0;
    if (along <= 2_000) return ((along - 1_700) / 300) * 30;
    return 30;
  });
}

/**
 * Rolling road: a smooth rise and fall of 12 m every 600 m, so the steepest is
 * about 12.6 % and there is no kink anywhere — the kind of profile a real
 * route's despiked grid actually is, where {@link hillRoute}'s corners are the
 * worst case a grid can hold.
 */
export function rollingRoute(): RouteProfile {
  return northRoute(3_000, (along) => 12 * Math.sin((along / 600) * Math.PI * 2));
}

/** A route that climbs steadily the whole way: no valley floor, nothing flat. */
export function steadyClimb(): RouteProfile {
  return northRoute(3_000, (along) => along * 0.06);
}

/**
 * A closed circuit of a given radius — a route that bends everywhere and
 * wraps — with a gentle rise and fall so that a height is never trivially
 * zero. `loop: false` is the same closed circuit NOT ticked as a loop (#976):
 * a point-to-point route whose finish is its start.
 */
export function circuitRoute(
  radius: number,
  elevation?: (along: number) => number,
  hand: 'right' | 'left' = 'left',
  loop = true,
): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  // It sets off north and bends west — a LEFT-hand circuit, anticlockwise on
  // the map — unless `hand` says otherwise, which mirrors it east for west.
  const mirror = hand === 'left' ? 1 : -1;
  const circumference = 2 * Math.PI * radius;
  const steps = Math.max(24, Math.round(circumference / 10));
  const height =
    elevation ?? ((along: number) => 8 * Math.sin((along / circumference) * Math.PI * 2));
  const points: RoutePoint[] = [];
  for (let index = 0; index < steps; index += 1) {
    const angle = (index / steps) * Math.PI * 2;
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + (radius * Math.sin(angle)) / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(
          -0.12 + (mirror * radius * (Math.cos(angle) - 1)) / metresPerDegreeLongitude,
        ),
      ),
      elevation: altitudeMetres(height((index / steps) * circumference)),
    });
  }
  points.push(points[0] as RoutePoint);
  return routeProfile(points, { loop });
}

/**
 * A route of straights and bends — 400 m north, a bend of `radius` through
 * 180° to the `hand` side (right, toward the east, by default), 400 m south —
 * climbing 4 % the whole way. A hairpin when the radius is small.
 *
 * ⚠️ **`'left'` is how a test reproduces a world drawn before #583.** Until
 * then the world was a mirror of the map, so the right-hand hairpin was drawn
 * as the left-hand one is now; a measurement taken on that drawing is
 * reproduced by the mirrored fixture rather than re-taken.
 */
export function hairpinRoute(radius: number, hand: 'right' | 'left' = 'right'): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const mirror = hand === 'right' ? 1 : -1;
  const points: RoutePoint[] = [];
  const push = (east: number, north: number, along: number): void => {
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + (mirror * east) / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(along * 0.04),
    });
  };
  let along = 0;
  for (let north = 0; north < 400; north += 10) {
    push(0, north, along);
    along += 10;
  }
  const arc = Math.PI * radius;
  const steps = Math.max(6, Math.round(arc / 5));
  for (let step = 0; step <= steps; step += 1) {
    const angle = (step / steps) * Math.PI;
    push(radius * (1 - Math.cos(angle)), 400 + radius * Math.sin(angle), along);
    along += arc / steps;
  }
  for (let north = 400 - 10; north >= 0; north -= 10) {
    push(2 * radius, north, along);
    along += 10;
  }
  return routeProfile(points);
}

/**
 * A LEVEL hairpin with long legs — #1566: `leg` metres north at 50 m, a
 * right-hand bend of `radius`, and `leg` metres back south, the two legs
 * `2 × radius` apart. Level and low, so villages stand on both legs (the
 * climbing {@link hairpinRoute} is too steep to build on), and a building on
 * the inside of one leg reaches toward the other.
 */
export function levelHairpinRoute(radius: number, leg: number): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const points: RoutePoint[] = [];
  const push = (east: number, north: number): void => {
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + east / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(50),
    });
  };
  for (let north = 0; north < leg; north += 10) push(0, north);
  const steps = Math.max(6, Math.round((Math.PI * radius) / 5));
  for (let step = 0; step <= steps; step += 1) {
    const angle = (step / steps) * Math.PI;
    push(radius * (1 - Math.cos(angle)), leg + radius * Math.sin(angle));
  }
  for (let north = leg - 10; north >= 0; north -= 10) push(2 * radius, north);
  return routeProfile(points);
}

/** How far apart {@link doubledBackDescentRoute}'s two legs run, in metres: **150**. */
export const DOUBLED_BACK_LEGS_APART_METRES = 150;

/** Where {@link doubledBackDescentRoute} turns back, in metres along it and north: **1 200**. */
export const DOUBLED_BACK_TURN_METRES = 1_200;

/**
 * A long descent that doubles back past the same fields — #4333:
 * {@link DOUBLED_BACK_TURN_METRES} due north, a right-hand turn through 180°
 * and {@link DOUBLED_BACK_LEGS_APART_METRES} across, and 1 500 m back south,
 * **descending 11 %** the whole way, as the owner's ride was where a path rose
 * off the ground. So at any point of the way back the leg ridden before it
 * runs 150 m off on the rider's right, about 800 m of route earlier and 90 m
 * higher, and is a pass a frame of the way back does not draw. A point every
 * 10 m, as a recorded ride is sampled.
 */
export function doubledBackDescentRoute(): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const radius = DOUBLED_BACK_LEGS_APART_METRES / 2;
  const points: RoutePoint[] = [];
  let along = 0;
  const push = (east: number, north: number): void => {
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + east / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(340 - along * 0.11),
    });
  };
  for (let north = 0; north < DOUBLED_BACK_TURN_METRES; north += 10) {
    push(0, north);
    along += 10;
  }
  const arc = Math.PI * radius;
  const steps = Math.round(arc / 5);
  for (let step = 0; step <= steps; step += 1) {
    const angle = (step / steps) * Math.PI;
    push(radius * (1 - Math.cos(angle)), DOUBLED_BACK_TURN_METRES + radius * Math.sin(angle));
    along += arc / steps;
  }
  for (let north = DOUBLED_BACK_TURN_METRES - 10; north >= -300; north -= 10) {
    push(DOUBLED_BACK_LEGS_APART_METRES, north);
    along += 10;
  }
  return routeProfile(points);
}

/**
 * How far north {@link reversalRoute} turns back, in metres: **1 000**.
 */
export const REVERSAL_AT_METRES = 1_000;

/**
 * A single-vertex reversal — #3045: {@link REVERSAL_AT_METRES} due north, a
 * point every 10 m as a recorded ride is sampled, then back the way it came
 * turned through `degrees` (172 by default) AT ONE POINT, to the `hand` side,
 * for as far again, level all the way. The owner's out-and-back turned 172° in
 * one 10 m step and nowhere else that sharply; this is that turn, built from
 * arithmetic, with no point of the owner's route in it. The first point back
 * is `10 · sin(180° − degrees)` across from the way out, 1.4 m at 172°.
 */
export function reversalRoute(degrees = 172, hand: 'right' | 'left' = 'right'): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const mirror = hand === 'right' ? 1 : -1;
  const turn = (degrees * Math.PI) / 180;
  const points: RoutePoint[] = [];
  const push = (east: number, north: number): void => {
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + (mirror * east) / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(6.6),
    });
  };
  for (let north = 0; north <= REVERSAL_AT_METRES; north += 10) push(0, north);
  for (let back = 10; back <= REVERSAL_AT_METRES; back += 10) {
    push(back * Math.sin(turn), REVERSAL_AT_METRES + back * Math.cos(turn));
  }
  return routeProfile(points, { loop: false });
}

/**
 * {@link reversalRoute} with a second corner `apart` metres past the turn —
 * #4986: 1 000 m north, `degrees` to the right at one point, `second` more
 * degrees (to the left under nought) at another, and 1 000 m on, climbing at
 * `grade` all the way. Two corners this near have no road between them to go
 * back to their own heights over, so neither is drawn level.
 */
export function turnThenCornerRoute(
  degrees: number,
  second: number,
  apart: number,
  grade = 0,
): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const points: RoutePoint[] = [];
  let [east, north, heading, along] = [0, 0, 0, 0];
  for (const [length, turn] of [
    [REVERSAL_AT_METRES, degrees],
    [apart, second],
    [REVERSAL_AT_METRES, 0],
  ] as const) {
    for (let at = 0; at < length; at += 5) {
      points.push({
        position: geographicPosition(
          degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
          degreesLongitude(-0.12 + east / metresPerDegreeLongitude),
        ),
        elevation: altitudeMetres(200 + grade * along),
      });
      east += 5 * Math.sin(heading);
      north += 5 * Math.cos(heading);
      along += 5;
    }
    heading += (turn * Math.PI) / 180;
  }
  return routeProfile(points, { loop: false });
}

/**
 * {@link reversalRoute} on any heading and at any distance — #4796: `out`
 * metres on the compass `bearing` (degrees clockwise from north), a point
 * every 10 m and one at the turn, then turned through `degrees` (172 by
 * default) AT ONE POINT to the `hand` side and `back` metres on (`out` by
 * default), climbing `grade` (a share, 0.04 is 4 %) on the way out and
 * descending it on the way back.
 *
 * - **A slanting heading** is a bearing that is no multiple of 90°, where no
 *   edge of anything drawn lies along an axis.
 * - **Far from the origin** is `out` past 20 km, where a place held in single
 *   precision is good to 2 mm and no better.
 * - **A turn inside a step of the grid** is an `out` that is no multiple of
 *   10: a profile is sampled again every 10 m or so (`packages/domain`
 *   §`routeProfile`), so the turning point is then between two of its samples,
 *   as a recorded ride's is unless it is lucky.
 * - **`loop`** closes it into a lap, for `degrees` 180 and `back` equal to
 *   `out`, which end where they began: an out-and-back ridden again and
 *   again, with a second turnaround at the start.
 */
export function headedReversalRoute(options: {
  readonly bearing: number;
  readonly out: number;
  readonly back?: number;
  readonly degrees?: number;
  readonly hand?: 'right' | 'left';
  readonly grade?: number;
  readonly loop?: boolean;
}): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const mirror = options.hand === 'left' ? -1 : 1;
  const bearing = (options.bearing * Math.PI) / 180;
  const away = bearing + (mirror * (options.degrees ?? 172) * Math.PI) / 180;
  const grade = options.grade ?? 0;
  const back = options.back ?? options.out;
  const points: RoutePoint[] = [];
  const push = (east: number, north: number, climbed: number): void => {
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + east / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(6.6 + climbed * grade),
    });
  };
  const outward = (along: number): void => {
    push(along * Math.sin(bearing), along * Math.cos(bearing), along);
  };
  const homeward = (along: number): void => {
    push(
      options.out * Math.sin(bearing) + along * Math.sin(away),
      options.out * Math.cos(bearing) + along * Math.cos(away),
      options.out - along,
    );
  };
  for (let along = 0; along < options.out; along += 10) outward(along);
  outward(options.out);
  for (let along = 10; along < back; along += 10) homeward(along);
  homeward(back);
  return routeProfile(points, { loop: options.loop === true });
}

/**
 * A route up and down ONE straight road — #4796: from its start to each of
 * `marks` in turn, metres on the compass `bearing`, turning straight back at
 * each. `[1000, 700, 1500]` turns back at 1000 m, and again at 700 m, and
 * rides on THROUGH its first turning point: hill repeats with different
 * turning points, or a rider who went back for something.
 */
export function backAndForthRoute(marks: readonly number[], bearing = 0): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const heading = (bearing * Math.PI) / 180;
  const points: RoutePoint[] = [];
  const push = (along: number): void => {
    points.push({
      position: geographicPosition(
        degreesLatitude(
          FIXTURE_LATITUDE + (along * Math.cos(heading)) / METRES_PER_DEGREE_LATITUDE,
        ),
        degreesLongitude(-0.12 + (along * Math.sin(heading)) / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(6.6),
    });
  };
  push(0);
  let at = 0;
  for (const mark of marks) {
    const way = Math.sign(mark - at);
    for (let next = at + way * 10; (mark - next) * way > 0; next += way * 10) push(next);
    push(mark);
    at = mark;
  }
  return routeProfile(points, { loop: false });
}

/**
 * A straight road north that turns straight back 500 m out, and comes round
 * by the west to ride east across its own line `beyond` metres past the end
 * its road is drawn to there (5 m short of the turning point) — #4796.
 */
export function crossedBeyondRoute(beyond: number): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const corners: readonly (readonly [number, number])[] = [
    [0, 0],
    [0, 500],
    [0, 300],
    [-200, 300],
    [-200, 495 + beyond],
    [300, 495 + beyond],
  ];
  const points: RoutePoint[] = [];
  corners.forEach(([east, north], index) => {
    const [fromEast, fromNorth] = corners[Math.max(0, index - 1)] as readonly [number, number];
    const steps = Math.max(1, Math.round(Math.hypot(east - fromEast, north - fromNorth) / 10));
    for (let step = 1; step <= steps; step += 1) {
      const share = step / steps;
      points.push({
        position: geographicPosition(
          degreesLatitude(
            FIXTURE_LATITUDE +
              (fromNorth + (north - fromNorth) * share) / METRES_PER_DEGREE_LATITUDE,
          ),
          degreesLongitude(
            -0.12 + (fromEast + (east - fromEast) * share) / metresPerDegreeLongitude,
          ),
        ),
        elevation: altitudeMetres(6.6),
      });
    }
  });
  return routeProfile(points, { loop: false });
}

/**
 * A road that crosses itself — #1996: 200 m north, 100 m east, 100 m south,
 * then 200 m west, across the first 200 m at right angles 100 m along it, and
 * 300 m south. Both crossings of the one place are in one corridor; neither
 * runs along the other. Level, a point every 10 m.
 */
export function crossingRoute(): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const points: RoutePoint[] = [];
  const push = (north: number, east: number): void => {
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + east / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(30),
    });
  };
  for (let north = 0; north < 200; north += 10) push(north, 0);
  for (let east = 0; east < 100; east += 10) push(200, east);
  for (let north = 200; north > 100; north -= 10) push(north, 100);
  for (let east = 100; east > -100; east -= 10) push(100, east);
  for (let north = 100; north >= -200; north -= 10) push(north, -100);
  return routeProfile(points, { loop: false });
}

/**
 * A lollipop — #1996: 1 000 m north up a stem, round a square of 300 m sides
 * clockwise (east, north, west, then south back to the stem's head), and back
 * down the stem. The way back JOINS the way out at the stem's head, running
 * on straight, rather than turning back along it. A point every 10 m, its
 * height a function of where it is, climbing gently north and east, so the
 * stem is one height both ways and no lake lies beside a level stretch.
 */
export function lollipopRoute(): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const points: RoutePoint[] = [];
  const push = (north: number, east: number): void => {
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + east / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(30 + 0.02 * north + 0.02 * east),
    });
  };
  for (let north = 0; north < 1_000; north += 10) push(north, 0);
  for (let east = 0; east < 300; east += 10) push(1_000, east);
  for (let north = 1_000; north < 1_300; north += 10) push(north, 300);
  for (let east = 300; east > 0; east -= 10) push(1_300, east);
  for (let north = 1_300; north >= 0; north -= 10) push(north, 0);
  return routeProfile(points, { loop: false });
}

/**
 * How far north {@link outAndBackRoute} turns back, in metres: **1 500**. The
 * turn is half way along it, its meander making that a few metres more.
 */
export const OUT_AND_BACK_NORTH_METRES = 1_500;

/**
 * An out-and-back — #1996: a road meandering north for
 * {@link OUT_AND_BACK_NORTH_METRES}, then back down the same road to the start,
 * a point every 10 m as a planner exports one. The return is the outbound's
 * own points in reverse, so the two passes are one road; `offset` moves the
 * return that many metres east, as a recorded ride on the other side of the
 * road would be. Its height is a function of where a point is, so both passes
 * of one place are at one height, climbing gently on the way out. `oneWay`
 * (#3416) stops at the turn: the same road, ridden once, as a control.
 */
export function outAndBackRoute(
  options: { readonly offset?: number; readonly oneWay?: boolean } = {},
): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const offset = options.offset ?? 0;
  const points: RoutePoint[] = [];
  const push = (north: number, east: number): void => {
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + (east + 40 * Math.sin(north / 400)) / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(30 + 0.02 * north + 3 * Math.sin(north / 150)),
    });
  };
  for (let north = 0; north <= OUT_AND_BACK_NORTH_METRES; north += 10) push(north, 0);
  if (options.oneWay !== true) {
    for (let north = OUT_AND_BACK_NORTH_METRES - 10; north >= 0; north -= 10) push(north, offset);
  }
  return routeProfile(points, { loop: false });
}

/**
 * A corner — #546: 400 m north, a bend of `radius` through `degrees` (90 by
 * default) to the `hand` side (right by default), and 400 m on along the new
 * heading, level all the way. #499's fixtures are 180° hairpins and S-bends; a single corner that
 * is not a hairpin is the case where a racing line's radius has a closed form,
 * `R = (b − a·cos(θ/2)) / (1 − cos(θ/2))`, for the line to be held to.
 */
export function cornerRoute(
  radius: number,
  degrees = 90,
  hand: 'right' | 'left' = 'right',
): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const turn = (degrees * Math.PI) / 180;
  // A left-hand corner is the right-hand one mirrored east for west.
  const mirror = hand === 'right' ? 1 : -1;
  const points: RoutePoint[] = [];
  const push = (east: number, north: number): void => {
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + (mirror * east) / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(0),
    });
  };
  for (let north = 0; north < 400; north += 10) {
    push(0, north);
  }
  const steps = Math.max(6, Math.round((turn * radius) / 5));
  // About a centre `radius` to the east — to the west, mirrored, for `left`.
  for (let step = 0; step <= steps; step += 1) {
    const angle = (step / steps) * turn;
    push(radius * (1 - Math.cos(angle)), 400 + radius * Math.sin(angle));
  }
  const endEast = radius * (1 - Math.cos(turn));
  const endNorth = 400 + radius * Math.sin(turn);
  for (let along = 10; along <= 400; along += 10) {
    push(endEast + along * Math.sin(turn), endNorth + along * Math.cos(turn));
  }
  return routeProfile(points);
}

/**
 * An S-bend — #499: 400 m north, a right-hand bend of `radius` through 90°, a
 * left-hand bend of the same radius back through 90°, and 400 m north again,
 * level all the way. The two bends meet with no straight between them, which
 * is the case where a line has to cross the road from one apex to the other.
 */
export function sBendRoute(radius: number, hand: 'right' | 'left' = 'right'): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  // `'left'` mirrors it east for west: its FIRST bend is then the left-hander.
  const mirror = hand === 'right' ? 1 : -1;
  const points: RoutePoint[] = [];
  const push = (east: number, north: number): void => {
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + (mirror * east) / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(0),
    });
  };
  for (let north = 0; north < 400; north += 10) {
    push(0, north);
  }
  const steps = Math.max(6, Math.round((Math.PI * radius) / 2 / 5));
  // Right: about a centre `radius` to the east, from its west point to its north.
  for (let step = 0; step < steps; step += 1) {
    const angle = (step / steps) * (Math.PI / 2);
    push(radius * (1 - Math.cos(angle)), 400 + radius * Math.sin(angle));
  }
  // Left: about a centre `radius` north of the first bend's end, from its
  // south point round to its east — heading north again.
  for (let step = 0; step <= steps; step += 1) {
    const angle = (step / steps) * (Math.PI / 2);
    push(radius + radius * Math.sin(angle), 400 + radius + radius * (1 - Math.cos(angle)));
  }
  for (let north = 10; north <= 400; north += 10) {
    push(2 * radius, 400 + 2 * radius + north);
  }
  return routeProfile(points);
}

/**
 * A stadium — #499: 400 m north, a right-hand bend of `radius` through 180°,
 * 400 m south, and a second right-hand 180° bend back to the start, as a LOOP.
 * Level. A loop whose line is not the same everywhere, so a step at the wrap
 * would show — `circuitRoute`'s constant bend puts the line at one offset all
 * the way round.
 */
export function stadiumRoute(radius: number, hand: 'right' | 'left' = 'right'): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  // `'left'` mirrors it east for west: both bends are then left-handers.
  const mirror = hand === 'right' ? 1 : -1;
  const points: RoutePoint[] = [];
  const push = (east: number, north: number): void => {
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + (mirror * east) / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(0),
    });
  };
  const steps = Math.max(6, Math.round((Math.PI * radius) / 5));
  for (let north = 0; north < 400; north += 10) push(0, north);
  for (let step = 0; step < steps; step += 1) {
    const angle = (step / steps) * Math.PI;
    push(radius * (1 - Math.cos(angle)), 400 + radius * Math.sin(angle));
  }
  for (let north = 400; north > 0; north -= 10) push(2 * radius, north);
  for (let step = 0; step < steps; step += 1) {
    const angle = (step / steps) * Math.PI;
    push(radius * (1 + Math.cos(angle)), -radius * Math.sin(angle));
  }
  push(0, 0);
  return routeProfile(points, { loop: true });
}

/**
 * A road the way a route planner exports it — #543.
 *
 * The road itself is smooth: 300 m north, then bends of 60 m, 30 m, 20 m and
 * 45 m radius through 90°, 120°, 100° and 70°, alternating right and left,
 * with a 150 m straight after each, level. What a planner writes is not the
 * road but a SIMPLIFICATION of it: the fewest points that stay within a few
 * metres of the line (Ramer–Douglas–Peucker, which is the textbook way to do
 * it and was implemented here from that description). At the 3 m tolerance
 * used here a 20 m bend keeps a point about every 20 m and turns about 45° at
 * each, and a straight keeps its two ends — the shape of a GPX from a
 * planner, and of the owner's 29-mile route on 2026-09-25, whose bends drew as
 * straight pieces meeting at sharp corners.
 *
 * ⚠️ **Arithmetic, not a real place** — the whole module's rule. What makes it
 * "real-world-like" is the sampling, which is what #543 is about, not a
 * coordinate anybody rode.
 */
export function plannerRoute(options: { readonly mirrored?: boolean } = {}): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  // `mirrored` swaps east for west, so every bend turns the other way: how a
  // test rides the road a world drawn before #583 drew (`hairpinRoute`'s note).
  // ⚠️ {@link PLANNER_BENDS} describes the UNMIRRORED road.
  const mirror = options.mirrored === true ? -1 : 1;
  const kept = simplified(plannerRoad().road, PLANNER_TOLERANCE_METRES);
  return routeProfile(
    kept.map(([x, y]) => ({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + y / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + (mirror * x) / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(0),
    })),
  );
}

/** One of {@link plannerRoute}'s bends, as the smooth road it was simplified from has it. */
export interface PlannerBend {
  readonly radiusMetres: number;
  readonly degrees: number;
  /**
   * Route distance from the start to the bend's middle. Approximate by up to a
   * few metres, because simplification shortens a bend to its chords.
   */
  readonly middleMetres: number;
  /** The centre of the bend's circle, in local metres east and north of the start. */
  readonly centreEast: number;
  readonly centreNorth: number;
}

/** {@link plannerRoute}'s four bends, in the order the route rides them. */
export const PLANNER_BENDS: readonly PlannerBend[] = plannerRoad().bends;

/** The smooth road {@link plannerRoute} simplifies: a point every metre, and its bends. */
function plannerRoad(): {
  readonly road: Array<readonly [number, number]>;
  readonly bends: PlannerBend[];
} {
  const road: Array<readonly [number, number]> = [];
  const bends: PlannerBend[] = [];
  let east = 0;
  let north = 0;
  let heading = Math.PI / 2; // north, measured anticlockwise from east
  const straight = (length: number): void => {
    for (let metre = 0; metre < length; metre += 1) {
      road.push([east, north]);
      east += Math.cos(heading);
      north += Math.sin(heading);
    }
  };
  const bend = (radius: number, degrees: number, right: boolean): void => {
    const side = right ? -1 : 1;
    const length = Math.round((radius * degrees * Math.PI) / 180);
    bends.push({
      radiusMetres: radius,
      degrees,
      middleMetres: road.length + length / 2,
      // The left normal is (−sin, cos); a right-hand bend turns about the right.
      centreEast: east - side * radius * Math.sin(heading),
      centreNorth: north + side * radius * Math.cos(heading),
    });
    const turn = ((degrees * Math.PI) / 180 / length) * side;
    for (let metre = 0; metre < length; metre += 1) {
      road.push([east, north]);
      heading += turn / 2;
      east += Math.cos(heading);
      north += Math.sin(heading);
      heading += turn / 2;
    }
  };
  straight(300);
  bend(60, 90, true);
  straight(150);
  bend(30, 120, false);
  straight(150);
  bend(20, 100, true);
  straight(150);
  bend(45, 70, false);
  straight(150);
  road.push([east, north]);
  return { road, bends };
}

/** How far a planner's simplified line may stray from the road, in metres. */
const PLANNER_TOLERANCE_METRES = 3;

/** Ramer–Douglas–Peucker: the fewest points within `tolerance` of the line. */
function simplified(
  points: ReadonlyArray<readonly [number, number]>,
  tolerance: number,
): Array<readonly [number, number]> {
  if (points.length < 3) return [...points];
  const [ax, ay] = points[0] as readonly [number, number];
  const [bx, by] = points[points.length - 1] as readonly [number, number];
  const length = Math.hypot(bx - ax, by - ay);
  let furthest = 0;
  let at = 0;
  for (let index = 1; index < points.length - 1; index += 1) {
    const [px, py] = points[index] as readonly [number, number];
    const distance =
      length > 0
        ? Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / length
        : Math.hypot(px - ax, py - ay);
    if (distance > furthest) {
      furthest = distance;
      at = index;
    }
  }
  if (furthest <= tolerance) {
    return [
      points[0] as readonly [number, number],
      points[points.length - 1] as readonly [number, number],
    ];
  }
  const left = simplified(points.slice(0, at + 1), tolerance);
  const right = simplified(points.slice(at), tolerance);
  return [...left.slice(0, -1), ...right];
}

/**
 * A road that winds north for `length` metres, swinging `swing` metres east
 * and west every `period` metres — #2722: at 80 m every 300 m, bends of about
 * 28 m radius, so the rider's line crosses the road to each apex, out to
 * `racing-line.ts` §`LINE_LIMIT_METRES`, and through the lanes the scenery
 * cyclists ride on both sides of it. Level.
 */
export function windingRoute(length: number, swing = 80, period = 300): RouteProfile {
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const points: RoutePoint[] = [];
  for (let north = 0; north <= length; north += 10) {
    const east = swing * Math.sin((2 * Math.PI * north) / period);
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + east / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(10),
    });
  }
  return routeProfile(points);
}

/**
 * A rolling road of `length` metres, due north — #3614: three waves of
 * different lengths laid over each other (120 m, 50 m and 16 m from trough to
 * crest), so hardly two of its ten-metre cells share a gradient, as on a
 * recorded road, and none is steeper than about 12 %. At **48 km** it is the
 * length of the saved route the group's plan froze the chooser on.
 */
export function longRollingRoute(length: number): RouteProfile {
  return northRoute(
    length,
    (along) =>
      60 * Math.sin(along / 1_900) + 25 * Math.sin(along / 610 + 1) + 8 * Math.sin(along / 173 + 2),
  );
}
