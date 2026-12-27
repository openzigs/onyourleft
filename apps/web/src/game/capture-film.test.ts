// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The film cameras' own arithmetic — #4937: where a shot's camera is on a real
 * `sceneFrame`, which way it looks, and when it may not stand there. What the
 * draws then average to is `film.browser.spec.ts`'s, and the ride's own part
 * `capture-film-wiring.test.tsx`'s.
 *
 * ⚠️ Every route is synthetic: a line from 0° 0°.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  routeProfile,
  type RoutePoint,
} from '@onyourleft/domain';

import { BUILT_KINDS } from './buildings';
import { bicycleRoll } from './bicycle';
import { cameraRig, NEAR_PLANE_METRES, type RigPoint } from './camera';
import {
  alongRoad,
  CAPTURE_SHOT_KEY,
  captureExposure,
  CaptureFilm,
  captureFilm,
  captureShot,
  type CaptureFilmTarget,
  eased,
  FILM_STANDS_SECONDS,
  filmFault,
  filmLens,
  filmSample,
  type FilmPlace,
  type FilmShot,
  focusSlide,
  nearReach,
  poseFor,
  publishNegative,
  roadAt,
  through,
} from './capture-film';
import { CAPTURE_MODE } from './capture-scene';
import { filmSunToward } from './film-light';
import type { FootprintPlan } from './footprint-buildings';
import { HOUSE_MODELS, plotModelFootprint } from './house-models';
import { mappedBuildingsOf } from './mapped-buildings';
import { nearPyramid } from './near-field';
import type { SceneFrame } from './port';
import type { ScatterItem } from './scatter';
import { sceneFrame } from './scene';
import { STRUCTURE_FOOTPRINTS } from './settlements';
import { atStartLine } from './simulation';
import { LIGHT_TURN_SECONDS } from './stored-light';
import { corridorOrigin, ROAD_WIDTH_METRES, VIEW_BEHIND_METRES } from './terrain';

/** Two kilometres on the level, turning steadily east. */
function route(): ReturnType<typeof routeProfile> {
  const points: RoutePoint[] = [];
  let north = 0;
  let east = 0;
  for (let index = 0; index <= 200; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(north / 111_320),
        degreesLongitude(east / 111_320),
      ),
      elevation: altitudeMetres(20),
    });
    const heading = (index * 10) / 400;
    north += 10 * Math.cos(heading);
    east += 10 * Math.sin(heading);
  }
  return routeProfile(points);
}

const PROFILE = route();

function frameAt(distance: number, behindMetres?: number): SceneFrame {
  const start = atStartLine(PROFILE);
  return sceneFrame({
    behindMetres,
    profile: PROFILE,
    origin: corridorOrigin(PROFILE),
    state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
  });
}

const rider = (along: number, across: number, up: number): FilmPlace => ({
  from: 'rider',
  along,
  across,
  up,
});

const shot = (eye: FilmPlace, target: FilmPlace, more: Partial<FilmShot> = {}): FilmShot => ({
  from: 5,
  seconds: 10,
  keys: [{ share: 0, eye, target }],
  ease: 'linear',
  millimetres: 35,
  ...more,
});

/** Where `of` puts the camera on a ride at 500 m, `seconds` in, that started at 1 s on the clock. */
function filmed(of: FilmShot, seconds = 5, frame = frameAt(500), along = 500) {
  const film = new CaptureFilm(of);
  film.start(1_000);
  return film.frame(frame, along, 1_000 + seconds * 1_000, 16 / 9);
}

const markerOf = (frame: SceneFrame): SceneFrame['markers'][number] => {
  const found = frame.markers.find((marker) => marker.kind === 'rider');
  if (found === undefined) throw new Error('no rider');
  return found;
};

const apart = (a: RigPoint, b: RigPoint): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe('a camera’s path — #4937', () => {
  it('starts and ends where it is told, however it eases', () => {
    for (const ease of ['linear', 'in', 'out', 'in-out'] as const) {
      expect(eased(ease, 0)).toBe(0);
      expect(eased(ease, 1)).toBe(1);
      expect(eased(ease, 7)).toBe(1);
      expect(eased(ease, -1)).toBe(0);
    }
    expect(eased('linear', 0.25)).toBe(0.25);
    // Out of rest it is behind, into rest ahead, and both by the middle even.
    expect(eased('in', 0.25)).toBeLessThan(0.1);
    expect(eased('out', 0.25)).toBeGreaterThan(0.4);
    expect(eased('in-out', 0.1)).toBeLessThan(0.01);
    expect(eased('in-out', 0.5)).toBeCloseTo(0.5, 12);
  });

  it('passes through every key, without a corner at one', () => {
    const shares = [0, 0.4, 1];
    const values = [1, 5, 2];
    shares.forEach((share, index) => {
      expect(through(shares, values, share)).toBeCloseTo(values[index] as number, 12);
    });
    expect(through(shares, values, 2)).toBe(2);
    expect(through([0], [3], 0.5)).toBe(3);
    expect(through([0, 1], [2, 6], 0.25)).toBeCloseTo(3, 12);
    const step = 1e-5;
    const before = (through(shares, values, 0.4) - through(shares, values, 0.4 - step)) / step;
    const after = (through(shares, values, 0.4 + step) - through(shares, values, 0.4)) / step;
    expect(after).toBeCloseTo(before, 2);
  });
});

describe('where a camera is — #4937', () => {
  it('is a pose the ride camera’s own rig turns back into that eye and that target', () => {
    const eye = { x: 12, y: 3.5, z: -40 };
    const target = { x: 9, y: 1.1, z: -46 };
    const rig = cameraRig(poseFor(eye, target));
    expect(apart(rig.eye, eye)).toBeLessThan(1e-9);
    // On the line to the target, which is all a camera is told by one.
    expect(apart(rig.target, target)).toBeLessThan(1e-9);
    expect(() => poseFor(eye, { ...eye, y: 0 })).toThrow(/straight down/u);
  });

  it.each([
    ['beside', rider(0, 3, 1)],
    ['behind', rider(-7, 0, 2)],
    ['ahead', rider(9, 0, 1.4)],
    ['low at the wheel', rider(1.2, 1.4, 0.3)],
    ['high over the road', rider(-20, 0, 14)],
  ])('stands %s the rider, along the road and across it', (_name, place) => {
    const frame = frameAt(500);
    const at = filmed(shot(place, rider(0.001, 0, 1)), 5, frame);
    const { eye } = cameraRig(at?.camera as never);
    const marker = markerOf(frame);
    const on = alongRoad(frame.corridor, eye, 500);
    const riderOn = alongRoad(frame.corridor, marker, 500);
    expect(on.along - riderOn.along).toBeCloseTo(place.along, 0);
    expect(on.across - riderOn.across).toBeCloseTo(place.across, 0);
    expect(eye.y - roadAt(frame.corridor, on.along).y).toBeCloseTo(place.up, 1);
    expect(at?.fault).toBeUndefined();
  });

  it('has the rider’s right on its own right: beside them, they ride across the picture to the right', () => {
    const frame = frameAt(500);
    const at = filmed(shot(rider(0, 3, 1), rider(0, 0, 1)), 5, frame);
    const marker = markerOf(frame);
    const { headingX, headingZ } = at?.camera as { headingX: number; headingZ: number };
    // The camera's right is (-headingZ, headingX), as the road's is.
    expect(marker.headingX * -headingZ + marker.headingZ * headingX).toBeGreaterThan(0.9);
  });

  it('stands still at the roadside while the rider passes', () => {
    const place = { from: 'road', along: 520, across: 6, up: 1.2 } as const;
    const film = new CaptureFilm(shot(place, rider(0, 0, 1)));
    film.start(0);
    const eyes = [500, 510, 520, 530].map((distance, index) => {
      const at = film.frame(frameAt(distance), distance, 5_000 + index * 1_000, 16 / 9);
      expect(at?.fault).toBeUndefined();
      return { rig: cameraRig(at?.camera as never), marker: markerOf(frameAt(distance)) };
    });
    const [first] = eyes;
    for (const { rig } of eyes)
      expect(apart(rig.eye, first?.rig.eye as RigPoint)).toBeLessThan(1e-9);
    const ranges = eyes.map(({ rig, marker }) =>
      Math.hypot(rig.eye.x - marker.x, rig.eye.z - marker.z),
    );
    expect(ranges[2]).toBeLessThan(ranges[0] as number);
    expect(ranges[2]).toBeLessThan(ranges[3] as number);
  });

  it('moves along its keys as the shot’s seconds pass, and is the same at the same second', () => {
    const moving = shot(rider(-6, 2, 1), rider(0, 0, 1), {
      keys: [
        { share: 0, eye: rider(-6, 2, 1), target: rider(0, 0, 1) },
        { share: 1, eye: rider(6, 2, 1), target: rider(0, 0, 1) },
      ],
    });
    const frame = frameAt(500);
    const alongAt = (seconds: number): number =>
      alongRoad(frame.corridor, cameraRig(filmed(moving, seconds, frame)?.camera as never).eye, 500)
        .along;
    expect(alongAt(10) - alongAt(5)).toBeCloseTo(6, 0);
    expect(alongAt(15) - alongAt(5)).toBeCloseTo(12, 0);
    expect(filmed(moving, 7.3, frame)).toEqual(filmed(moving, 7.3, frame));
  });

  it('leaves the ride its own camera until it stands ready for the shot', () => {
    const of = shot(rider(-6, 0, 2), rider(0, 0, 1));
    expect(filmed(of, 5 - FILM_STANDS_SECONDS - 0.01)).toBeUndefined();
    // A rounding of the clock is not a moment lost.
    expect(filmed(of, 5 - FILM_STANDS_SECONDS - 1e-10)).toBeDefined();
    expect(new CaptureFilm(of).frame(frameAt(500), 500, 9_000, 1)).toBeUndefined();
  });

  it('stands where the shot opens for longer than the light takes to turn, and then opens — #4971', () => {
    // The shade is baked round the camera first, a piece a frame, and then turned to.
    expect(FILM_STANDS_SECONDS).toBeGreaterThanOrEqual(LIGHT_TURN_SECONDS + 1);
    const moving = shot(rider(-6, 2, 1), rider(0, 0, 1), {
      keys: [
        { share: 0, eye: rider(-6, 2, 1), target: rider(0, 0, 1) },
        { share: 1, eye: rider(6, 2, 1), target: rider(0, 0, 1) },
      ],
    });
    const frame = frameAt(500);
    const opening = filmed(moving, 5, frame)?.camera;
    expect(filmed(moving, 5 - FILM_STANDS_SECONDS, frame)?.camera).toEqual(opening);
    expect(filmed(moving, 4.9, frame)?.camera).toEqual(opening);
    expect(filmed(moving, 6, frame)?.camera).not.toEqual(opening);
  });

  it('finds a place on the road again until the shot opens, the road there being built the while — #4971', () => {
    const early = frameAt(500);
    const past = (early.corridor.centre.at(-1)?.along ?? 0) + 5;
    const of = shot({ from: 'road', along: past, across: 0, up: 3 }, rider(0, 0, 1));
    const film = new CaptureFilm(of);
    film.start(0);
    expect(film.frame(early, 500, 4_000, 1)?.fault).toMatch(/not built/u);
    const opened = film.frame(frameAt(530), 530, 5_000, 1);
    expect(opened?.fault).toBeUndefined();
    expect(opened?.camera).toEqual(filmed(of, 5, frameAt(530), 530)?.camera);
  });

  it('does not jump sideways as it passes the corridor’s points on a bend', () => {
    const { corridor } = frameAt(500);
    const place = (along: number): { x: number; z: number } => {
      const road = roadAt(corridor, along);
      return { x: road.x + road.rightX * 6, z: road.z + road.rightZ * 6 };
    };
    for (let along = 480; along < 540; along += 0.05) {
      const [here, next] = [place(along), place(along + 0.05)];
      expect(Math.hypot(next.x - here.x, next.z - here.z)).toBeLessThan(0.1);
    }
  });

  it('has more of the road built behind it, where the shot looks back', () => {
    const behind = (frame: SceneFrame): number => 500 - (frame.corridor.centre[0]?.along ?? 500);
    expect(behind(frameAt(500))).toBeLessThanOrEqual(VIEW_BEHIND_METRES + 1);
    expect(behind(frameAt(500, 300))).toBeGreaterThan(290);
    expect(
      new CaptureFilm(shot(rider(1, 1, 1), rider(0, 0, 1), { behindMetres: 300 })).behindMetres,
    ).toBe(300);
  });
});

describe('the lens — #4937', () => {
  it('sees as a camera’s of that length does, and opens by its f-number', () => {
    const plain = shot(rider(1, 1, 1), rider(0, 0, 1), { millimetres: 36 });
    const lens = filmLens(plain, 4, 1);
    // A 36 mm lens on a 36 mm frame: twice the angle whose tangent is a half.
    expect(lens.fieldOfViewDegrees).toBeCloseTo(53.13, 2);
    expect(lens.apertureMetres).toBe(0);
    expect(filmLens({ ...plain, aperture: 2 }, 4, 1).apertureMetres).toBeCloseTo(0.009, 12);
    // All of the ride's light, unless the shot asks for more or less of it.
    expect(lens.light).toBe(1);
    expect(filmLens({ ...plain, stops: 1 }, 4, 1).light).toBe(2);
    expect(filmLens({ ...plain, stops: -2 }, 4, 1).light).toBe(0.25);
    expect(filmLens(plain, 4, 16 / 9).fieldOfViewDegrees).toBeLessThan(lens.fieldOfViewDegrees);
  });

  it('is focused on what it looks at', () => {
    const frame = frameAt(500);
    const at = filmed(shot(rider(0, 4, 1), rider(0, 0, 1)), 5, frame);
    expect(at?.lens.focusMetres).toBeCloseTo(4, 0);
  });

  it('keeps what is at the focus in one place from everywhere on the lens, and nothing nearer or further', () => {
    const lens = { fieldOfViewDegrees: 40, focusMetres: 5, apertureMetres: 0.02, light: 1 };
    const high = 1_080;
    const perTangent = high / 2 / Math.tan((40 * Math.PI) / 360);
    /** How far right a point `x` across and `depth` away lands, seen from `across` the lens. */
    const lands = (x: number, depth: number, across: number): number =>
      ((x - across) / depth) * perTangent - focusSlide(lens, across, 0, high).x;
    const up = (y: number, depth: number, over: number): number =>
      (-(y - over) / depth) * perTangent - focusSlide(lens, 0, over, high).y;
    expect(lands(0.7, 5, 0.02)).toBeCloseTo(lands(0.7, 5, 0), 9);
    expect(up(0.7, 5, 0.02)).toBeCloseTo(up(0.7, 5, 0), 9);
    expect(Math.abs(lands(0.7, 2, 0.02) - lands(0.7, 2, 0))).toBeGreaterThan(5);
    expect(Math.abs(lands(0.7, 60, 0.02) - lands(0.7, 60, 0))).toBeGreaterThan(5);
  });

  it('is seen from places spread over all of it, the same on every run', () => {
    const samples = Array.from({ length: 64 }, (_, index) => filmSample(index));
    for (const { lensX, lensY, pixelX, pixelY } of samples) {
      expect(Math.hypot(lensX, lensY)).toBeLessThanOrEqual(1);
      expect(Math.max(Math.abs(pixelX), Math.abs(pixelY))).toBeLessThanOrEqual(0.5);
    }
    const mean = (of: (sample: (typeof samples)[number]) => number): number =>
      samples.reduce((sum, sample) => sum + of(sample), 0) / samples.length;
    for (const axis of ['lensX', 'lensY', 'pixelX', 'pixelY'] as const) {
      expect(Math.abs(mean((sample) => sample[axis])), axis).toBeLessThan(0.05);
    }
    // Half of a lens's area is outside 0.707 of its width.
    expect(
      mean(({ lensX, lensY }) => (Math.hypot(lensX, lensY) > Math.SQRT1_2 ? 1 : 0)),
    ).toBeCloseTo(0.5, 1);
    expect(filmSample(9)).toEqual(filmSample(9));
  });
});

describe('what a figure is laid over a shot by — #4971', () => {
  it('is the camera as it stands: its height, how far off its aim is, and what its lens takes in', () => {
    const of = shot(rider(4, 2, 1.2), rider(0, 0, 1.3), { aperture: 2.8, millimetres: 50 });
    const { camera, measures, lens } = filmed(of) ?? {};
    if (camera === undefined || measures === undefined) throw new Error('nothing was filmed');
    const { eye, target } = cameraRig(camera);
    expect(measures.heightMetres).toBeCloseTo(1.2, 9);
    expect(measures.aimHeightMetres).toBeCloseTo(1.3, 9);
    expect(measures.distanceMetres).toBeCloseTo(apart(eye, target), 9);
    expect(measures.tiltDegrees).toBeCloseTo(
      (Math.asin((target.y - eye.y) / apart(eye, target)) * 180) / Math.PI,
      9,
    );
    expect(measures.tiltDegrees).toBeGreaterThan(0.5);
    expect(measures.rides).toEqual({ aheadMetres: 4, rightMetres: 2 });
    expect(measures).toMatchObject({ millimetres: 50, aperture: 2.8 });
    // A 50 mm lens on a frame 36 mm wide, and 20.25 mm high at 16:9.
    expect(measures.acrossDegrees).toBeCloseTo(39.6, 1);
    expect(measures.downDegrees).toBeCloseTo(22.9, 1);
    expect(measures.downDegrees).toBe(lens?.fieldOfViewDegrees);
    expect(measures.sun).toBeUndefined();
  });

  it('is where the camera has got to, on a shot that moves, and says of one at the roadside that it stands', () => {
    const [near, far] = [rider(2, 1, 1), rider(4, 3, 2)];
    const keys = [
      { share: 0, eye: near, target: rider(0, 0, 1) },
      { share: 1, eye: far, target: rider(0, 0, 1) },
    ];
    const half = filmed(shot(near, near, { keys }), 10)?.measures;
    expect(half?.heightMetres).toBeCloseTo(1.5, 9);
    expect(half?.rides?.aheadMetres).toBeCloseTo(3, 9);
    expect(half?.rides?.rightMetres).toBeCloseTo(2, 9);
    const standing: FilmPlace = { from: 'road', along: 520, across: 1, up: 0.47 };
    const still = filmed(shot(standing, rider(0, 0, 1)))?.measures;
    expect(still?.rides).toBeUndefined();
    expect(still?.heightMetres).toBeCloseTo(0.47, 9);
  });

  it.each([10, 100, 190, 280])(
    'says how far round from where it looks a sun at %d° is, more to the right',
    (bearingDegrees) => {
      const golden = { elevationDegrees: 17, bearingDegrees };
      const { camera, measures } = filmed(shot(rider(4, 2, 1), rider(0, 0, 1), { golden })) ?? {};
      if (camera === undefined) throw new Error('nothing was filmed');
      const { eye, target } = cameraRig(camera);
      expect(measures?.sun?.heightDegrees).toBe(17);
      const right = measures?.sun?.rightDegrees ?? Number.NaN;
      expect(Math.abs(right)).toBeLessThanOrEqual(180);
      // Against the sun the shot is drawn under: the right of a heading (x, z) is (-z, x).
      const sun = filmSunToward(golden);
      const [x, z] = [target.x - eye.x, target.z - eye.z];
      const flat = Math.hypot(x, z) * Math.hypot(sun.x, sun.z);
      expect(Math.sin((right * Math.PI) / 180)).toBeCloseTo((sun.z * x - sun.x * z) / flat, 9);
      expect(Math.cos((right * Math.PI) / 180)).toBeCloseTo((sun.x * x + sun.z * z) / flat, 9);
    },
  );

  it('has everybody in it but the rider, where the shot leaves them out, and is the same camera', () => {
    const frame = frameAt(500);
    const own = markerOf(frame);
    const group = { ...frame, markers: [{ ...own, kind: 'bot' as const, x: own.x + 9 }, own] };
    const place = [rider(4, 2, 1), rider(0, 0, 1)] as const;
    const whole = filmed(shot(...place), 5, group);
    const without = filmed(shot(...place, { riderLeftOut: true }), 5, group);
    expect(whole?.markers).toBe(group.markers);
    expect(without?.markers).toEqual([group.markers[0]]);
    expect(without?.camera).toEqual(whole?.camera);
    expect(group.markers).toHaveLength(2);
  });
});

describe('where a camera may not be — #4937', () => {
  const frame = frameAt(500);
  /** A near plane as far off at its corners as at its middle: the narrowest lens there could be. */
  const reach = NEAR_PLANE_METRES;
  const wide = filmLens(shot(rider(0, 3, 1), rider(0, 0, 1), { millimetres: 14 }), 3, 16 / 9);
  const marker = markerOf(frame);

  /** The frame with a mapped building 10 m square round `at`, 40 m tall, on ground at 20 m. */
  const withPlan = (at: { readonly x: number; readonly z: number }): SceneFrame => {
    // As much of a plan as the index and the camera's check read.
    const plan = {
      footprint: Float32Array.of(
        ...[at.x - 5, at.z - 5, at.x + 5, at.z - 5],
        ...[at.x + 5, at.z + 5, at.x - 5, at.z + 5],
      ),
      centroid: at,
      driveway: new Float32Array(),
      apron: new Float32Array(),
      ground: 20,
      eaves: 60,
    } as unknown as FootprintPlan;
    const buildings = mappedBuildingsOf([plan]);
    return { ...frame, mappedBuildings: { buildings } } as unknown as SceneFrame;
  };

  it('is in the ground, or in the road', () => {
    const road = roadAt(frame.corridor, 500);
    expect(filmFault(frame, { x: road.x, y: road.y + 0.05, z: road.z }, reach)).toMatch(/ground/u);
    const off = { x: road.x + road.rightX * 25, z: road.z + road.rightZ * 25 };
    expect(filmFault(frame, { ...off, y: -200 }, reach)).toMatch(/ground/u);
    expect(filmFault(frame, { ...off, y: 60 }, reach)).toBeUndefined();
    // The road's width is `terrain.ts`'s: the verge past it is the ground's to say.
    expect(ROAD_WIDTH_METRES).toBe(7);
  });

  it('is against a rider, nearer to their side than to their wheel', () => {
    const away = (along: number, across: number): RigPoint => ({
      x: marker.x + marker.headingX * along - marker.headingZ * across,
      y: marker.y + 1,
      z: marker.z + marker.headingZ * along + marker.headingX * across,
    });
    expect(filmFault(frame, away(0, 0.3), reach)).toMatch(/against a rider/u);
    expect(filmFault(frame, away(1, 0), reach)).toMatch(/against a rider/u);
    expect(filmFault(frame, away(0, 1), reach)).toBeUndefined();
    expect(filmFault(frame, { ...away(0, 0), y: marker.y + 3 }, reach)).toBeUndefined();
    // #4951: half a metre off their side, the near plane is in their ribs.
    expect(filmFault(frame, away(0, 0.6), reach)).toMatch(/against a rider/u);
    expect(filmFault(frame, away(1.3, 0), reach)).toMatch(/against a rider/u);
    expect(filmFault(frame, away(1.6, 0), reach)).toBeUndefined();
    // Clear for the narrowest lens, and inside a wide one's near plane.
    expect(filmFault(frame, away(0, 0.9), nearReach(wide, 16 / 9))).toMatch(/against a rider/u);
    expect(filmFault(frame, away(0, 0.9), reach)).toBeUndefined();
  });

  it('is against a rider leaning into a bend, on the side they lean to and no longer on the other — #4961', () => {
    const lean = 0.5;
    const { bicycle, body } = bicycleRoll(lean);
    const bent = (more: Partial<typeof marker>): SceneFrame => ({
      ...frame,
      markers: [{ ...marker, lean: 0, bodyLean: 0, ...more }],
    });
    /** Beside them at the height of the head: positive is their right, which a positive lean is to. */
    const beside = (across: number, up = 1.6): RigPoint => ({
      x: marker.x - marker.headingZ * across,
      y: marker.y + up,
      z: marker.z + marker.headingX * across,
    });
    // Upright, a metre off either side of them is clear.
    for (const side of [-1, 1]) {
      expect(filmFault(bent({}), beside(side), reach)).toBeUndefined();
      const leaning = bent({ lean: side * bicycle, bodyLean: side * body });
      // Leaning that way, their head is where the near plane reaches.
      expect(filmFault(leaning, beside(side), reach)).toMatch(/against a rider/u);
      expect(filmFault(leaning, beside(side * 2), reach)).toBeUndefined();
      // And it has left the other side, where it was before: the wheels have not.
      expect(filmFault(bent({}), beside(-side * 0.6), reach)).toMatch(/against a rider/u);
      expect(filmFault(leaning, beside(-side * 0.6), reach)).toBeUndefined();
      expect(filmFault(leaning, beside(-side * 0.6, 0.2), reach)).toMatch(/against a rider/u);
    }
    // The body is held more upright than the bicycle, and so nearer to a place over the wheels.
    const top = beside(0, 1.7);
    expect(filmFault(bent({ lean: bicycle, bodyLean: body }), top, reach)).toMatch(/a rider/u);
    expect(filmFault(bent({ lean: bicycle, bodyLean: 0 }), top, reach)).toBeUndefined();
  });

  it('keeps every corner of the near plane off them, through the lens it films with — #4951', () => {
    for (const lens of [wide, filmLens(shot(rider(0, 3, 1), rider(0, 0, 1)), 3, 16 / 9)]) {
      const { eye, target } = { eye: { x: 3, y: 2, z: 1 }, target: { x: 9, y: 1, z: 4 } };
      const up = Math.tan((lens.fieldOfViewDegrees * Math.PI) / 360);
      const { points } = nearPyramid({ eye, target }, 16 / 9, NEAR_PLANE_METRES, 0, up);
      for (const corner of points.slice(1)) {
        expect(apart(corner, eye)).toBeCloseTo(nearReach(lens, 16 / 9), 9);
      }
    }
  });

  it('is inside a building we placed, whichever way it is turned, and as long as its model — #4951', () => {
    const at = { x: marker.x + 200, y: marker.y, z: marker.z + 200 };
    const standing = (item: Partial<ScatterItem>): SceneFrame => ({
      ...frame,
      scatter: [{ kind: 'building', ...at, rotation: 0, scale: 1, variant: 0, ...item }],
    });
    /** `along` the item's own z and `across` it, turned by `rotation`. */
    const place = (rotation: number, across: number, along: number, up: number): RigPoint => ({
      x: at.x + across * Math.cos(rotation) + along * Math.sin(rotation),
      y: at.y + up,
      z: at.z - across * Math.sin(rotation) + along * Math.cos(rotation),
    });
    for (const kind of BUILT_KINDS) {
      const { x, front } = STRUCTURE_FOOTPRINTS[kind];
      for (const rotation of [0, 0.7, 2]) {
        const built = standing({ kind, rotation });
        expect(filmFault(built, place(rotation, 0, 0, 2), reach), kind).toMatch(/a building/u);
        const corner = place(rotation, x - 0.1, front - 0.1, 2);
        expect(filmFault(built, corner, reach), kind).toMatch(/a building/u);
        for (const out of [
          place(rotation, x + reach + 0.1, 0, 2),
          place(rotation, 0, front + reach + 0.1, 2),
          place(rotation, 0, 0, 20),
        ]) {
          expect(filmFault(built, out, reach), kind).toBeUndefined();
        }
      }
    }
    // Scaled up, it is as big as it is drawn.
    const far = place(0, STRUCTURE_FOOTPRINTS.building.x + 1, 0, 2);
    expect(filmFault(standing({}), far, reach)).toBeUndefined();
    expect(filmFault(standing({ scale: 1.5 }), far, reach)).toMatch(/a building/u);
    // A model longer than the plot's own house.
    const house = HOUSE_MODELS.findIndex((model) => model.id === 'rva_detached_house_01a');
    const { back } = plotModelFootprint(house, STRUCTURE_FOOTPRINTS.building.front);
    const behind = place(0, 0, back + 0.5, 2);
    expect(back).toBeLessThan(STRUCTURE_FOOTPRINTS.building.back - 1);
    expect(filmFault(standing({ house }), behind, reach)).toMatch(/a building/u);
    expect(filmFault(standing({}), behind, reach)).toBeUndefined();
    // A hedge is not one to be inside: the view counts what its near plane cuts.
    expect(filmFault(standing({ kind: 'hedge' }), place(0, 0, 0, 0.5), reach)).toBeUndefined();
  });

  it('is against a building, nearer to its wall or its roof than its own near plane reaches — #4961', () => {
    const at = { x: marker.x + 200, y: marker.y, z: marker.z + 200 };
    const far = nearReach(wide, 16 / 9);
    expect(far).toBeGreaterThan(reach + 0.2);
    // One we placed, twice its size: the distance is over the ground, and not the building's own.
    const { x: half, front } = STRUCTURE_FOOTPRINTS.building;
    const placed: SceneFrame = {
      ...frame,
      scatter: [{ kind: 'building', ...at, rotation: 0, scale: 2, variant: 0 }],
    };
    // And one from the map: 40 m tall, on ground at 20 m.
    const mapped = withPlan(at);
    for (const [built, side, end] of [
      [placed, 2 * half, 2 * front],
      [mapped, 5, 5],
    ] as const) {
      const off = (x: number, z: number, y = marker.y + 2): RigPoint => ({
        x: at.x + x,
        y,
        z: at.z + z,
      });
      for (const eye of [off(side + 0.4, 0), off(0, end + 0.4), off(side + 0.3, end + 0.3)]) {
        expect(filmFault(built, eye, reach)).toMatch(/against a building/u);
      }
      // Off the corner it is further than off either wall.
      expect(filmFault(built, off(side + 0.4, end + 0.4), reach)).toBeUndefined();
      expect(filmFault(built, off(side + 0.6, 0), reach)).toBeUndefined();
      // The wider lens's near plane reaches further out.
      expect(filmFault(built, off(side + 0.6, 0), far)).toMatch(/against a building/u);
      expect(filmFault(built, off(side - 0.1, 0), reach)).toMatch(/inside a building/u);
    }
    expect(filmFault(mapped, { ...at, y: 60.4 }, reach)).toMatch(/against a building/u);
    expect(filmFault(mapped, { ...at, y: 60.6 }, reach)).toBeUndefined();
    expect(filmFault(mapped, { ...at, y: 60.4 }, reach)).not.toMatch(/\d/u);
  });

  it('is on road that is not built, on every frame of the shot — #4951', () => {
    const road = (along: number): FilmPlace => ({ from: 'road', along, across: 0, up: 3 });
    const { centre } = frame.corridor;
    const [first, last] = [centre[0]?.along ?? 0, centre.at(-1)?.along ?? 0];
    const fault = (eye: FilmPlace, target: FilmPlace): string | undefined =>
      filmed(shot(eye, target))?.fault;
    expect(fault(road(first + 5), road(last - 5))).toBeUndefined();
    expect(fault(road(last + 5), road(500))).toMatch(/road that is not built/u);
    expect(fault(road(500), road(last + 5))).toMatch(/road that is not built/u);
    expect(fault(road(first - 5), road(500))).toMatch(/road that is not built/u);
    expect(fault(road(500), road(last + 5))).not.toMatch(/\d/u);
    // The road being built up to it later does not make it the place asked for.
    const film = new CaptureFilm(shot(road(last + 5), road(500)));
    film.start(0);
    expect(film.frame(frame, 500, 5_000, 16 / 9)?.fault).toBeDefined();
    expect(film.frame(frameAt(530), 530, 6_000, 16 / 9)?.fault).toMatch(/not built/u);
    film.start(0);
    expect(film.frame(frameAt(530), 530, 5_000, 16 / 9)?.fault).toBeUndefined();
  });

  it('is inside a mapped building, below its roof', () => {
    const at = { x: marker.x + 200, z: marker.z + 200 };
    const built = withPlan(at);
    expect(filmFault(built, { ...at, y: 30 }, reach)).toMatch(/inside a building/u);
    expect(filmFault(built, { ...at, y: 90 }, reach)).toBeUndefined();
    expect(filmFault(built, { x: at.x + 20, y: 30, z: at.z }, reach)).toBeUndefined();
    // Where it is, is a real place on a built-in road: never said.
    expect(filmFault(built, { ...at, y: 30 }, reach)).not.toMatch(/\d/u);
  });
});

describe('no build but the capture tool’s has a film — #4937', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const asked = (): CaptureFilmTarget => ({
    [CAPTURE_SHOT_KEY]: shot(rider(1, 1, 1), rider(0, 0, 1)),
    __oylCaptureExposure: { first: 0, draws: 1, of: 2 },
  });

  it('reads the shot and the draws, and hands over the frame, in the capture build', () => {
    vi.stubEnv('MODE', CAPTURE_MODE);
    const target = asked();
    expect(captureFilm(target)).toBeInstanceOf(CaptureFilm);
    expect(captureFilm({})).toBeUndefined();
    expect(captureShot(target)).toBe(target[CAPTURE_SHOT_KEY]);
    expect(captureExposure(target)).toEqual({ first: 0, draws: 1, of: 2 });
    publishNegative(() => undefined, target);
    expect(target.__oylCaptureNegative).toBeTypeOf('function');
  });

  it('answers nothing in any other, whatever is on the page', () => {
    for (const mode of ['production', 'development', 'test']) {
      vi.stubEnv('MODE', mode);
      const target = asked();
      expect(captureFilm(target)).toBeUndefined();
      // #4962: what the renderer asks before it draws a world in the film's light.
      expect(captureShot(target)).toBeUndefined();
      expect(captureExposure(target)).toBeUndefined();
      publishNegative(() => undefined, target);
      expect(target.__oylCaptureNegative).toBeUndefined();
    }
  });
});
