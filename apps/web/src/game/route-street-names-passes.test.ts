// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A route ride's street names on a real-shaped out-and-back — the second
 * tablet check on PR #3261 (84a16b96): a huge white ring, one glyph many
 * times its size, lay round the rider on the sharp bend before a one-point
 * turnaround, and changed on every frame: 153 flash frames.
 *
 * The cause: on an out-and-back the way back runs beside the way out, and
 * only one road is drawn there, the pass nearer where the camera looks
 * (`landform.ts` §"A road ridden twice"). The way back's label lay a lane
 * over from the rider, laid rigid on the way BACK's recorded height — and a
 * recorded way back is not at the way out's height (#3103). So it floated in
 * the air over the rider, close under the camera: many times its size on
 * the screen, and a different shape on every frame as the camera moved.
 *
 * The fixture is shaped as a recorded track is: points 2 to 13 m apart,
 * unevenly; a long bend of 100° over 120 m; a leg to a one-point turnaround;
 * and the way back a lane over, recorded {@link WAY_BACK_HIGHER_METRES}
 * higher, as a phone's altitude drifts. Mapped streets, invented, run the
 * whole way out one after another ({@link STREET_METRES} each). A 60 fps ride
 * over the whole route reads every letter the renderer is handed
 * (`sceneFrame`'s `streetNames`) against the road the same frame draws (its
 * `corridor`), and every piece of it must have a letter to read (#3365).
 */

import { describe, expect, it } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  routeProfile,
  type RoutePoint,
  type RouteProfile,
} from '@onyourleft/domain';

import { drawnRoadPoints } from './road-grid';
import { circuitRoute, FIXTURE_LATITUDE } from './route-fixtures-testing';
import { routeStreetNameLabels } from './route-street-names';
import { sceneFrame } from './scene';
import { atStartLine } from './simulation';
import { NEARBY_STREET_LIFT_METRES } from './nearby-streets';
import {
  type DrawnRoad,
  NO_STREET_NAMES,
  routeNameLayout,
  STREET_NAME_LIFT_METRES,
  STREET_NAME_PASS_SLACK_METRES,
  STREET_NAME_REFRESH_METRES,
  STREET_NAME_VIEW_METRES,
  type RouteNameLayout,
  streetNamesInView,
  type StreetNameLabel,
} from './street-names';
import { corridorOrigin, drawnRoadFrame, VIEW_BEHIND_METRES } from './terrain';

/** `name`'s layout across the lane (#3344), which every name here has. */
function layoutOf(name: string): RouteNameLayout {
  const layout = routeNameLayout(name);
  expect(layout).toBeDefined();
  return layout as RouteNameLayout;
}

const METRES_PER_DEGREE_LATITUDE = 111_320;

/** How much higher the way back was recorded than the way out at the same place, metres. */
const WAY_BACK_HIGHER_METRES = 2.5;

/** How far the way back runs from the way out, metres: one lane. */
const LANE_METRES = 2;

/** The way out, east and north in metres: 500 m north, a 100° bend over 120 m, 450 m on. */
function wayOut(): [number, number][] {
  const line: [number, number][] = [];
  for (let north = 0; north < 500; north += 5) line.push([0, north]);
  const radius = 120 / ((100 * Math.PI) / 180);
  for (let step = 0; step <= 24; step += 1) {
    const angle = ((100 * Math.PI) / 180) * (step / 24);
    line.push([radius - radius * Math.cos(angle), 500 + radius * Math.sin(angle)]);
  }
  const [endEast, endNorth] = line.at(-1) as [number, number];
  const heading = (100 * Math.PI) / 180;
  for (let along = 5; along <= 450; along += 5) {
    line.push([endEast + Math.sin(heading) * along, endNorth + Math.cos(heading) * along]);
  }
  return line;
}

/** Every `(east, north)` of `line` moved `lane` metres to its right. */
function rightOf(line: readonly [number, number][], lane: number): [number, number][] {
  return line.map(([east, north], index) => {
    const [aEast, aNorth] = line[Math.max(0, index - 1)] as [number, number];
    const [bEast, bNorth] = line[Math.min(line.length - 1, index + 1)] as [number, number];
    const length = Math.hypot(bEast - aEast, bNorth - aNorth);
    return [east + ((bNorth - aNorth) / length) * lane, north - ((bEast - aEast) / length) * lane];
  });
}

/** The out-and-back, its points kept unevenly: 2 to 13 m apart, as a phone records them. */
function realShapedOutAndBack(): RouteProfile {
  const out = wayOut();
  const back = rightOf(out, LANE_METRES).reverse();
  const metresPerDegreeLongitude =
    METRES_PER_DEGREE_LATITUDE * Math.cos((FIXTURE_LATITUDE * Math.PI) / 180);
  const points: RoutePoint[] = [];
  const all = [
    ...out.map((point) => [point, 0] as const),
    ...back.map((point) => [point, 1] as const),
  ];
  // A fixed pattern of gaps, so the fixture is the same on every run.
  const skips = [0, 2, 1, 0, 0, 1, 2, 0, 1];
  let travelled = 0;
  let previous: readonly [number, number] | undefined;
  for (let index = 0; index < all.length; index += 1 + (skips[index % skips.length] as number)) {
    const [[east, north], pass] = all[index] as readonly [readonly [number, number], 0 | 1];
    if (previous !== undefined) travelled += Math.hypot(east - previous[0], north - previous[1]);
    previous = [east, north];
    // A gentle climb out, the same ground back, and the way back recorded higher.
    const ground = 40 + 0.02 * Math.min(travelled, 1_070) - 0.02 * Math.max(0, travelled - 1_072);
    points.push({
      position: geographicPosition(
        degreesLatitude(FIXTURE_LATITUDE + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12 + east / metresPerDegreeLongitude),
      ),
      elevation: altitudeMetres(ground + pass * WAY_BACK_HIGHER_METRES),
    });
  }
  return routeProfile(points, { loop: false });
}

const PROFILE = realShapedOutAndBack();
const ORIGIN = corridorOrigin(PROFILE);
const TURN = PROFILE.totalDistance / 2;

/**
 * How long each of the way out's mapped streets is, metres. #3365: one street
 * the whole way out put a label only near the start and past the turnaround,
 * so 110 of the ride's 128 pieces held no letter to the road and their checks
 * asserted nothing. A new name each {@link STREET_METRES} earns a label of
 * its own just after the route joins it (`route-street-names.ts`), on both
 * passes, so one is in view along the whole ride.
 *
 * #3374: at 114 the way out's last label is 114 m short of the turn, and
 * from just past the turn it was drawn under the way back's road, there in
 * its stead. 120 m streets kept it out of view there and hid that; it is
 * not drawn now (`street-names.ts` §`underAnotherPass`), so 114 is held.
 */
const STREET_METRES = 114;

function labelsOf(profile: RouteProfile): StreetNameLabel[] {
  const road = drawnRoadPoints(profile, ORIGIN);
  const streets: { line: number[]; name: string }[] = [];
  for (let index = 0; index <= road.points.length / 4; index += 3) {
    const which = Math.floor((index * road.step) / STREET_METRES);
    let street = streets[which];
    if (street === undefined) {
      // Each street starts where the one before it ends, so none of the way out is unmapped.
      // Two digits each (#3344), so every name is laid across the lane as {@link LAYOUT} is.
      street = {
        line: streets[which - 1]?.line.slice(-2) ?? [],
        name: `Testo Loop ${String(which + 10)}`,
      };
      streets[which] = street;
    }
    street.line.push(road.points[index * 2] as number, road.points[index * 2 + 1] as number);
  }
  return routeStreetNameLabels(streets, profile, ORIGIN);
}

const LABELS = labelsOf(PROFILE);

/**
 * Whether a rider `distance` along the route has a label of its own pass in
 * view with its middle on the road drawn — the frames that must hold a letter
 * to the road (#3365). The rest are where no label is in view of that pass:
 * a label is not laid within `ROUTE_STREET_NAME_TURN_CLEAR_METRES` of a turn
 * nor on a bend, one round a bend is further along the route than its
 * straight gap and `STREET_NAME_PASS_SLACK_METRES` allow, and behind the
 * rider the road is drawn only {@link VIEW_BEHIND_METRES}. #3374: there the label behind the rider is
 * under another pass's road, drawn in its stead, and is not drawn at all.
 * Its view is read where the names were last chosen
 * (`STREET_NAME_REFRESH_METRES`).
 */
function ownLabelOnRoad(distance: number): boolean {
  const chosenAt = Math.floor(distance / STREET_NAME_REFRESH_METRES) * STREET_NAME_REFRESH_METRES;
  const rider = drawnRoadFrame(PROFILE, ORIGIN, chosenAt);
  if (rider === undefined) return false;
  const outward = distance < TURN;
  return LABELS.some((label) => {
    const along = label.along as number;
    const straight = Math.hypot(label.x - rider.x, label.z - rider.z);
    return (
      along < TURN === outward &&
      along >= distance - VIEW_BEHIND_METRES &&
      straight <= STREET_NAME_VIEW_METRES &&
      Math.abs(along - chosenAt) <= straight + STREET_NAME_PASS_SLACK_METRES
    );
  });
}

/** 36 km/h at 60 frames a second: metres a frame. */
const FRAME_METRES = 10 / 60;

/** Every frame of the ride: frame `n` is drawn `n` {@link FRAME_METRES} from the start. */
const FRAMES = Math.ceil(PROFILE.totalDistance / FRAME_METRES);

/**
 * The ride, cut in pieces so each case is short. #3361: 32 pieces put up to
 * 5.5 s in one case on the nightly coverage shard, past Vitest's 5 s. The
 * cost is the frame (`sceneFrame` draws the whole scene; the checks below are
 * at most a sixth of a piece's time), so the ride is cut four times finer and
 * draws no fewer frames. No timeout is raised (#1688).
 */
const PIECES = 128;

/** The frames piece `piece` draws, `[first, end)`: the pieces cover every frame of the ride once. */
function framesOf(piece: number): readonly [number, number] {
  return [Math.floor((FRAMES * piece) / PIECES), Math.floor((FRAMES * (piece + 1)) / PIECES)];
}

/**
 * What a painted letter is: its edges across the lane and along the road,
 * metres — #3344, the name painted across the rider's lane.
 */
const LAYOUT = layoutOf('Testo Loop 10');
const EDGES = [LAYOUT.width, LAYOUT.length, LAYOUT.width, LAYOUT.length] as const;

/**
 * How high a letter stands over the road drawn under it, metres: a nearby
 * street's lift and the name's own over it, and a tolerance that sees either
 * one gone (#3261's review).
 */
const OVER_ROAD_METRES = NEARBY_STREET_LIFT_METRES + STREET_NAME_LIFT_METRES;
const OVER_ROAD_TOLERANCE_METRES = 0.02;

describe('a real-shaped out-and-back: every letter drawn at its painted size, on the road drawn — #3261', () => {
  it('lays every name across the lane as LAYOUT is, so EDGES is each letter’s painted size — #3344', () => {
    expect(LABELS.length).toBeGreaterThan(0);
    for (const label of LABELS) {
      const { width, length } = layoutOf(label.text);
      expect({ width, length }).toStrictEqual({ width: LAYOUT.width, length: LAYOUT.length });
    }
  });

  it('names both passes, so the way back has labels of its own', () => {
    expect(LABELS.some((label) => (label.along as number) < TURN)).toBe(true);
    expect(LABELS.some((label) => (label.along as number) > TURN)).toBe(true);
  });

  const pieces = Array.from({ length: PIECES }, (_, piece) => piece);

  /** The pieces no frame of which has a label of its own pass on the road drawn, @see ownLabelOnRoad. */
  const letOff = pieces.filter((piece) => {
    const [first, end] = framesOf(piece);
    for (let at = first; at < end; at += 1) if (ownLabelOnRoad(at * FRAME_METRES)) return false;
    return true;
  });

  it('lets only a few short stretches off holding a letter to the road — #3365', () => {
    // Fewer pieces than a name's view, so a fixture that names less of the
    // ride cannot let more of it off unnoticed: 6 at 114 m streets.
    expect(letOff.length).toBeGreaterThan(0);
    expect(letOff.length * (PROFILE.totalDistance / PIECES)).toBeLessThan(STREET_NAME_VIEW_METRES);
  });

  it('cuts the ride so that every frame of it is drawn, once', () => {
    const drawn = pieces.flatMap((piece) => {
      const [first, end] = framesOf(piece);
      return Array.from({ length: end - first }, (_, frame) => first + frame);
    });
    expect(drawn).toStrictEqual(Array.from({ length: FRAMES }, (_, frame) => frame));
    // …and the last frame is at the end of the route, not short of it.
    expect((FRAMES - 1) * FRAME_METRES).toBeLessThan(PROFILE.totalDistance);
    expect(FRAMES * FRAME_METRES).toBeGreaterThanOrEqual(PROFILE.totalDistance);
  });

  it.each(pieces)('piece %d of the 60 fps ride', (piece) => {
    const start = atStartLine(PROFILE);
    const [first, end] = framesOf(piece);
    // #3365: how many letters this piece was handed, and how many corners it held to the road.
    let seen = 0;
    let held = 0;
    for (let at = first; at < end; at += 1) {
      const distance = at * FRAME_METRES;
      const frame = sceneFrame({
        profile: PROFILE,
        origin: ORIGIN,
        state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
        streetNames: LABELS,
      });
      const corners = frame.streetNames?.corners ?? new Float32Array(0);
      seen += corners.length / 12;
      if (corners.length === 0) continue;
      // The road this frame draws, on the rider's own pass.
      const outward = distance < TURN;
      const road = frame.corridor.centre.filter((point) => point.distance < TURN === outward);
      for (let at = 0; at + 11 < corners.length; at += 12) {
        for (let corner = 0; corner < 4; corner += 1) {
          const next = (corner + 1) % 4;
          const edge = Math.hypot(
            (corners[at + next * 3] as number) - (corners[at + corner * 3] as number),
            (corners[at + next * 3 + 1] as number) - (corners[at + corner * 3 + 1] as number),
            (corners[at + next * 3 + 2] as number) - (corners[at + corner * 3 + 2] as number),
          );
          const painted = EDGES[corner] as number;
          expect(Math.abs(edge - painted) / painted).toBeLessThan(0.01);
          const x = corners[at + corner * 3] as number;
          const y = corners[at + corner * 3 + 1] as number;
          const z = corners[at + corner * 3 + 2] as number;
          // The nearest place on the road this frame draws. #3365: on its
          // centreline, not at the nearest of its points: the road is drawn
          // straight between them, and past the dense stretch ahead of the
          // rider they are a grid step apart (`terrain.ts`
          // §`CORRIDOR_DENSE_AHEAD_METRES`), so a letter on the road there
          // can be 5 m from the nearest point.
          let least = Infinity;
          let surface = Number.NaN;
          let past = true;
          for (let index = 0; index + 1 < road.length; index += 1) {
            const a = road[index] as (typeof road)[number];
            const b = road[index + 1] as (typeof road)[number];
            const dx = b.x - a.x;
            const dz = b.z - a.z;
            const span = dx * dx + dz * dz;
            const along = span > 0 ? ((x - a.x) * dx + (z - a.z) * dz) / span : 0;
            const share = Math.min(1, Math.max(0, along));
            const gap = Math.hypot(a.x + dx * share - x, a.z + dz * share - z);
            if (gap < least) {
              least = gap;
              surface = a.y + (b.y - a.y) * share;
              past = (index === 0 && along < 0) || (index + 2 === road.length && along > 1);
            }
          }
          // Past either end of the road this frame draws, there is no road to stand on.
          if (past) continue;
          // On the road drawn, a lane at most from its centreline…
          expect(least).toBeLessThan(LANE_METRES + 2);
          // …and standing on it, not in the air over it.
          expect(Math.abs(y - surface - OVER_ROAD_METRES)).toBeLessThan(OVER_ROAD_TOLERANCE_METRES);
          held += 1;
        }
      }
    }
    // #3365: a piece with no letter in view, or none held to the road, asserted nothing above.
    if (letOff.includes(piece)) return;
    expect(seen, `piece ${String(piece)} was handed no letter`).toBeGreaterThan(0);
    expect(held, `piece ${String(piece)} held no letter to the road`).toBeGreaterThan(0);
  });
});

describe('a letter drawn much larger than it is painted is not drawn at all — #3261', () => {
  // #3344: two lines across the lane, 'Testo' nearest and 'Testa' beyond it:
  // the first spans about 98.0 to 99.6 m along the route, the second 100.4 to 102.0 m.
  const label: StreetNameLabel = {
    key: 'route:0',
    text: 'Testo Testa',
    x: 0,
    z: 100,
    alongX: 0,
    alongZ: 1,
    along: 100,
  };
  const flat = (): number => 0;
  const gap = (from: number, to: number): number => Math.abs(to - from);

  it('on a route ride: the line across a 20 m step of the road is left out, the rest drawn', () => {
    expect(layoutOf(label.text).lines).toStrictEqual(['TESTO', 'TESTA']);
    // The step is inside the second line's letters.
    const view = streetNamesInView([label], { x: 0, z: 0 }, 0, flat, {
      heightAt: (metres) => (metres < 101 ? 0 : 20),
      gap,
    });
    expect(view.labels).toHaveLength(1);
    expect(view.cells).toHaveLength(5);
    const level = streetNamesInView([{ ...label, key: 'route:1' }], { x: 0, z: 0 }, 0, flat, {
      heightAt: flat,
      gap,
    });
    expect(level.cells).toHaveLength(10);
  });

  it('on a route ride: a label every letter of which is refused is not drawn, and the next one is', () => {
    // A step inside each line: no letter of it is drawn.
    const stepped = (metres: number): number => (metres < 99 ? 0 : metres < 101 ? 20 : 40);
    const alone = streetNamesInView([{ ...label, key: 'route:2' }], { x: 0, z: 0 }, 0, flat, {
      heightAt: stepped,
      gap,
    });
    expect(alone).toBe(NO_STREET_NAMES);
    // Beside a label on flat road, only that one is drawn.
    const beyond: StreetNameLabel = { ...label, key: 'route:3', text: 'Testa', z: 200, along: 200 };
    const both = streetNamesInView(
      [{ ...label, key: 'route:4' }, beyond],
      { x: 0, z: 150 },
      150,
      flat,
      { heightAt: (metres) => (metres > 150 ? 0 : stepped(metres)), gap },
    );
    expect(both.labels.map((each) => each.key)).toStrictEqual(['route:3']);
    expect(both.cells).toHaveLength(5);
  });

  it('on an open-world street: a letter whose corners stand on a cliff is left out', () => {
    const open: StreetNameLabel = {
      key: 'open:0',
      text: 'Testo',
      x: 0,
      z: 100,
      alongX: 0,
      alongZ: 1,
    };
    const view = streetNamesInView([open], { x: 0, z: 0 }, 0, (_x, z) =>
      z > 100.5 && z < 100.8 ? 20 : 0,
    );
    expect(view.cells.length).toBeLessThan(5);
    expect(view.cells.length).toBeGreaterThan(0);
  });
});

describe('a loop’s label just past the line is on the rider’s pass coming up to it — #3261', () => {
  it.each([0, 2])('is drawn while the rider is still on the end of lap %d', (laps) => {
    const loop = circuitRoute(400);
    const origin = corridorOrigin(loop);
    const frame = drawnRoadFrame(loop, origin, 40);
    expect(frame).toBeDefined();
    const label: StreetNameLabel = {
      key: 'route:0',
      text: 'Testa Ring',
      x: frame?.x ?? 0,
      z: frame?.z ?? 0,
      // The road's way: its normal, the right, turned back a quarter.
      alongX: frame?.normalZ ?? 0,
      alongZ: -(frame?.normalX ?? 0),
      along: 40,
    };
    const start = atStartLine(loop);
    const view = sceneFrame({
      profile: loop,
      origin,
      state: {
        ...start,
        ride: { ...start.ride, distance: metres((laps + 1) * loop.totalDistance - 60) },
      },
      streetNames: [label],
    }).streetNames;
    expect(view?.labels.map((each) => each.key)).toStrictEqual(['route:0']);
  });
});

describe('a route label under another pass’s road, drawn there in its stead, is not drawn — #3374', () => {
  // A way out north along x = 0 to a turn at 200 m, and a way back beside it
  // a lane over: the label is the way out's, 100 m along, and its place is
  // the way back's at 300 m.
  const label: StreetNameLabel = {
    key: 'route:0',
    text: 'Testo',
    x: 0,
    z: 100,
    alongX: 0,
    alongZ: 1,
    along: 100,
  };
  const flat = (): number => 0;
  const gap = (from: number, to: number): number => Math.abs(to - from);
  /** The road drawn from 40 to 360 m along, every 10 m; `back` whether the way back's is drawn, else the way out's. */
  function drawnRoad(back: boolean): DrawnRoad {
    const centre: { x: number; z: number; along: number }[] = [];
    for (let along = 40; along <= 360; along += 10) {
      centre.push({
        x: along <= 200 ? 0 : LANE_METRES,
        z: along <= 200 ? along : 400 - along,
        along,
      });
    }
    // The pass not drawn is the one further from where the camera looks (`terrain.ts` §`retracedRows`).
    const retraced = Uint8Array.from(centre, (point) => (point.along > 200 === back ? 0 : 1));
    return { centre, retraced };
  }

  it('is drawn while its own pass is the road drawn there', () => {
    const view = streetNamesInView([{ ...label, key: 'route:10' }], { x: 0, z: 60 }, 60, flat, {
      heightAt: flat,
      gap,
      drawn: drawnRoad(false),
    });
    expect(view.labels.map((each) => each.key)).toStrictEqual(['route:10']);
  });

  it('is not drawn while the other pass is the road drawn there', () => {
    const view = streetNamesInView([{ ...label, key: 'route:11' }], { x: 0, z: 60 }, 60, flat, {
      heightAt: flat,
      gap,
      drawn: drawnRoad(true),
    });
    expect(view).toBe(NO_STREET_NAMES);
  });

  /**
   * The label's own pass drawn straight through it, and a later pass drawn
   * too: `across` it 2 m from its middle, or `beside` it that many metres
   * over — the review of #3374. `terrain.ts` §`retracedRows` keeps both where
   * the route crosses itself, and where two passes further apart than half a
   * road differ in height by more than `RETRACE_HEIGHT_METRES`.
   */
  function bothDrawn(beside?: number): DrawnRoad {
    const centre: { x: number; z: number; along: number }[] = [];
    for (let along = 40; along <= 200; along += 10) centre.push({ x: 0, z: along, along });
    for (let along = 600; along <= 760; along += 10) {
      centre.push(
        beside === undefined
          ? { x: along - 680, z: 102, along }
          : { x: beside, z: 800 - along, along },
      );
    }
    return { centre, retraced: new Uint8Array(centre.length) };
  }

  it.each([
    ['crosses it 2 m from its middle', undefined],
    ['runs beside it 4 m over', 4],
    ['runs beside it 6.5 m over', 6.5],
  ] as const)('is drawn on its own drawn road where another pass, drawn too, %s', (_, beside) => {
    // Before the review's fix: no label in each, where `main` drew one.
    const key = `route:20-${String(beside)}`;
    const view = streetNamesInView([{ ...label, key }], { x: 0, z: 60 }, 60, flat, {
      heightAt: flat,
      gap,
      drawn: bothDrawn(beside),
    });
    expect(view.labels.map((each) => each.key)).toStrictEqual([key]);
  });

  it('is not drawn where another pass’s drawn road is nearer it than its own', () => {
    // Its own pass is drawn 5 m to one side of it (further than half a road,
    // so not one road with it) and another pass 4 m to the other: the road
    // under the label is the other pass's.
    const centre: { x: number; z: number; along: number }[] = [];
    for (let along = 40; along <= 200; along += 10) centre.push({ x: -5, z: along, along });
    for (let along = 600; along <= 760; along += 10) centre.push({ x: 4, z: 800 - along, along });
    const drawn: DrawnRoad = { centre, retraced: new Uint8Array(centre.length) };
    const view = streetNamesInView([{ ...label, key: 'route:21' }], { x: 0, z: 60 }, 60, flat, {
      heightAt: flat,
      gap,
      drawn,
    });
    expect(view).toBe(NO_STREET_NAMES);
    // CONTROL: the other pass further off than its own, and it is drawn.
    const further = centre.map((point) => (point.along >= 600 ? { ...point, x: 6 } : point));
    const kept = streetNamesInView([{ ...label, key: 'route:22' }], { x: 0, z: 60 }, 60, flat, {
      heightAt: flat,
      gap,
      drawn: { centre: further, retraced: drawn.retraced },
    });
    expect(kept.labels.map((each) => each.key)).toStrictEqual(['route:22']);
  });

  it('is dropped when the road drawn there changes pass between two choices', () => {
    const labels = [{ ...label, key: 'route:12' }];
    const before = streetNamesInView(labels, { x: 0, z: 60 }, 60, flat, {
      heightAt: flat,
      gap,
      drawn: drawnRoad(false),
    });
    expect(before.labels).toHaveLength(1);
    // A metre on, inside the same refresh, the camera's target has rounded the turn.
    const after = streetNamesInView(labels, { x: 0, z: 61 }, 61, flat, {
      heightAt: flat,
      gap,
      drawn: drawnRoad(true),
    });
    expect(after).toBe(NO_STREET_NAMES);
    // …and while the same pass is drawn, the choice is the same object, so the mesh is not rebuilt.
    const still = streetNamesInView(labels, { x: 0, z: 62 }, 62, flat, {
      heightAt: flat,
      gap,
      drawn: drawnRoad(true),
    });
    expect(still).toBe(after);
  });
});
