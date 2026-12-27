// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4962: the film's shots, each stood on the road it is filmed on, with the
 * rider where the scene's own script has her. What a shot must be to be worth
 * opening with, as far as that can be measured; whether it is any good is for
 * a person to look at (`docs/demo-video.md`).
 *
 * ⚠️ No map is read, so what a tree or a building hides is not seen here.
 */

import { beforeAll, describe, expect, it } from 'vitest';

import { kilograms, metres, watts, type RouteProfile } from '@onyourleft/domain';

import { BICYCLE_REAR_CONTACT_METRES, WHEELBASE_METRES } from '../../src/game/bicycle';
import { cameraRig, type RigPoint } from '../../src/game/camera';
import { leavesIn } from '../../src/game/bare-trees';
import type { Composition } from '../../src/game/composed/composition-file';
import { compositionFor } from '../../src/game/composed/compositions';
import { CaptureFilm, FILM_STANDS_SECONDS } from '../../src/game/capture-film';
import { CAPTURE_SCENES, captureReadingAt, type CaptureScene } from '../../src/game/capture-scene';
import { FILM_PLANTS, filmSunToward } from '../../src/game/film-light';
import type { FilmLens } from '../../src/game/port';
import { loadBuiltInPresets } from '../../src/game/presets/presets';
import { REALISTIC_LADDER } from '../../src/game/quality';
import { isRealisticVegetation } from '../../src/game/realistic-assets';
import { rideConditionsFor } from '../../src/game/rider';
import { sceneFrame } from '../../src/game/scene';
import { calendarDayAt, seasonOn } from '../../src/game/season';
import { GameSimulation } from '../../src/game/simulation';
import { corridorOrigin, ROAD_WIDTH_METRES } from '../../src/game/terrain';
import { routeHemisphere, routeLatitudeMagnitude } from '../../src/game/world';
import { CAPTURE_RIDER_KILOGRAMS } from './capture-args';
import { filmRideOptions, type FilmRequest } from './film-args';
import { FILM_SHOTS, type FilmScene } from './scripts/film';

const ASPECT = 16 / 9;
/** How far up the top of the film's rider's helmet is. */
const HELMET_METRES = 1.76;
const [TOP] = REALISTIC_LADDER;
/** What the rung a film is drawn on gives a ride's frame. */
const REALISTIC_TOP_ITEMS = (TOP?.scatterItems ?? 0) + (TOP?.structureItems ?? 0);
let park: RouteProfile;

beforeAll(async () => {
  const cards = await loadBuiltInPresets();
  const found = cards.find((card) => card.route.id === CAPTURE_SCENES['park']?.route?.id);
  if (found === undefined) throw new Error('the park is not a route the app has');
  park = found.route.profile;
  const composed = await compositionFor(found.route.id);
  if (composed === undefined) throw new Error('the park has no planting of its own');
  planting = composed;
});

// The ride's own planting: a shot's frames hold it as far back as the shot asks.
let planting: Composition;

const shotOf = (name: string): FilmScene => {
  const shot = FILM_SHOTS[name];
  if (shot === undefined) throw new Error(`no shot ${name}`);
  return shot;
};

interface Stood {
  readonly eye: RigPoint;
  readonly target: RigPoint;
  readonly rider: RigPoint & { readonly headingX: number; readonly headingZ: number };
  readonly lens: FilmLens;
  /** The trees, bushes and stones in the frame, by what they are and where. */
  readonly plants: ReadonlyMap<string, { readonly x: number; readonly z: number }>;
}

/** Where everything is at each of `seconds` of the shot, the ride before it ridden by the scene's script. */
function stood(shot: FilmScene, seconds: readonly number[]): Stood[] {
  const { camera, sky, from } = shot;
  if (camera === undefined) throw new Error('a shot with no camera');
  const scene = CAPTURE_SCENES[shot.capture] as CaptureScene;
  const ride = new GameSimulation({
    profile: park,
    conditions: rideConditionsFor(kilograms(CAPTURE_RIDER_KILOGRAMS)),
    startMetres: scene.startMetres,
  });
  const film = new CaptureFilm({
    ...camera,
    from,
    seconds: shot.seconds,
    golden: typeof sky === 'object' ? sky.golden : undefined,
  });
  film.start(0);
  let now = 0;
  return seconds.map((second) => {
    const until = (from + second) * 1000;
    while (now < until) {
      now = Math.min(until, now + 50);
      const { watts: power } = captureReadingAt(scene, now / 1000);
      ride.advanceTo(now, { power: watts(power), live: true });
    }
    const along = ride.state.ride.distance;
    const frame = sceneFrame({
      profile: park,
      origin: corridorOrigin(park),
      state: { ...ride.state, ride: { ...ride.state.ride, distance: metres(along) } },
      behindMetres: camera.behindMetres,
      composition: planting,
    });
    const filmed = film.frame(frame, along, now, ASPECT);
    const rider = frame.markers.find((marker) => marker.kind === 'rider');
    if (filmed === undefined || rider === undefined) throw new Error('nothing was filmed');
    expect(filmed.fault).toBeUndefined();
    const plants = new Map(
      frame.scatter
        .filter(({ kind }) => isRealisticVegetation(kind))
        .map(({ kind, x, z }) => [`${kind} ${String(x)},${String(z)}`, { x, z }]),
    );
    return { ...cameraRig(filmed.camera), rider, lens: filmed.lens, plants };
  });
}

/** A shot's opening and its end, as near as a frame. */
const ends = (shot: FilmScene): [Stood, Stood] =>
  stood(shot, [0, shot.seconds - 0.05]) as [Stood, Stood];

const degrees = (radians: number): number => (radians * 180) / Math.PI;

/** The angle between two directions over the ground, degrees. */
function between(a: { x: number; z: number }, b: { x: number; z: number }): number {
  const cosine = (a.x * b.x + a.z * b.z) / (Math.hypot(a.x, a.z) * Math.hypot(b.x, b.z));
  return degrees(Math.acos(Math.min(1, Math.max(-1, cosine))));
}

const to = (
  from: RigPoint,
  at: { readonly x: number; readonly z: number },
): { x: number; z: number } => ({
  x: at.x - from.x,
  z: at.z - from.z,
});

/** How far round from straight ahead of the rider the camera stands: 180 is dead behind. */
const roundFrom = ({ eye, rider }: Stood): number =>
  between(to(rider, eye), { x: rider.headingX, z: rider.headingZ });

const FILMED = Object.entries(FILM_SHOTS).filter(([, shot]) => shot.camera !== undefined);

describe('the film’s shots, on their own road — #4962', () => {
  it('has the opening’s three, the plates and the bare trees, and no other camera', () => {
    expect(FILMED.map(([name, shot]) => [name, shot.seconds])).toEqual([
      ['park-wide', 6],
      ['park-side', 4],
      ['park-front', 5],
      ['park-front-plate', 5],
      ['park-plate', 14],
      ['park-plate-low', 2],
      ['park-bare', 4],
    ]);
  });

  it.each(FILMED)('%s has time to stand ready, and nobody in it but her — #4977', (_, shot) => {
    // The camera is in its place that long before it opens (`capture-film.ts`).
    expect(shot.from).toBeGreaterThanOrEqual(FILM_STANDS_SECONDS);
    // Another rider of her body would have the film's band on their helmet too.
    const { room, pacer, ghost, lapRace } = CAPTURE_SCENES[shot.capture] as CaptureScene;
    expect([room, pacer, ghost, lapRace]).toEqual([undefined, undefined, undefined, undefined]);
  });

  it.each(FILMED)('%s neither begins nor rests on a rider from low behind', (_, shot) => {
    for (const at of ends(shot)) {
      // Behind the line of her shoulders, and no higher than they are.
      const low = roundFrom(at) > 100 && at.eye.y - at.rider.y < 1.4;
      expect(low && inFrame(at)).toBe(false);
    }
  });

  it.each(FILMED)(
    '%s has its own golden sun, 12° to 20° up, behind the rider or beside her',
    (name, shot) => {
      if (typeof shot.sky !== 'object') throw new Error('not in golden light');
      const { golden } = shot.sky;
      expect(golden.elevationDegrees).toBeGreaterThanOrEqual(12);
      expect(golden.elevationDegrees).toBeLessThanOrEqual(20);
      if (name === 'park-plate' || name === 'park-plate-low') return;
      for (const { eye, rider } of ends(shot)) {
        // A sun within an eighth of a turn of the camera is the flat light this is instead of.
        expect(between(filmSunToward(golden), to(rider, eye))).toBeGreaterThan(45);
      }
    },
  );

  it.each(FILMED)(
    '%s loses no plant from the picture, and has room to draw them all — #4974',
    (_, shot) => {
      const all = stood(
        shot,
        Array.from({ length: 5 * shot.seconds }, (_none, at) => at / 5),
      );
      const lost = all.slice(1).flatMap((now, at) => {
        const before = all[at] as Stood;
        return [...before.plants].filter(
          ([place, plant]) =>
            !now.plants.has(place) &&
            between(to(now.eye, now.target), to(now.eye, plant)) < across(now),
        );
      });
      expect(lost).toEqual([]);
      const most = Math.max(...all.map(({ plants }) => plants.size));
      // More than the top rung draws of a ride's frame.
      expect(most).toBeGreaterThan(REALISTIC_TOP_ITEMS);
      // With some to spare: no map is read here, and one takes plants off its paths and houses.
      expect(most).toBeLessThan(0.8 * FILM_PLANTS);
    },
  );

  it('opens wide through a long lens, on a rider who is small and comes closer', () => {
    const shot = shotOf('park-wide');
    expect(shot.camera?.millimetres).toBeGreaterThanOrEqual(85);
    const [first, last] = ends(shot);
    for (const at of [first, last]) {
      expect(inFrame(at)).toBe(true);
      expect(roundFrom(at)).toBeLessThan(30);
    }
    const height = ({ eye, rider, lens }: Stood): number =>
      1.7 /
      (2 *
        Math.hypot(eye.x - rider.x, eye.z - rider.z) *
        Math.tan((lens.fieldOfViewDegrees * Math.PI) / 360));
    expect(height(first)).toBeLessThan(0.12);
    expect(height(last)).toBeGreaterThan(1.8 * height(first));
  });

  it.each(['park-side', 'park-bare'])(
    '%s is close beside her, at the height of the wheels',
    (name) => {
      for (const at of ends(shotOf(name))) {
        expect(inFrame(at)).toBe(true);
        expect(at.eye.y - at.rider.y).toBeLessThan(0.7);
        expect(Math.hypot(...Object.values(to(at.eye, at.rider)))).toBeLessThan(3.2);
        expect(Math.abs(roundFrom(at) - 90)).toBeLessThan(15);
        // #4971: from her right, so that the park is behind her and not the city.
        const { eye, rider } = at;
        const [x, z] = [eye.x - rider.x, eye.z - rider.z];
        expect(x * -rider.headingZ + z * rider.headingX).toBeGreaterThan(2);
      }
    },
  );

  it('keeps her helmet and tyres in a 2.39 : 1 cut, in every shot that shows her whole — #4983', () => {
    const whole = FILMED.filter(([, shot]) =>
      ends(shot).every((at) => inFrame(at) && spans(at) < 1),
    );
    expect(whole.map(([name]) => name)).toEqual(['park-wide', 'park-side', 'park-bare']);
    for (const [name, shot] of whole) {
      const all = stood(
        shot,
        Array.from({ length: 5 * shot.seconds }, (_, at) => at / 5),
      );
      // The cut keeps the middle 74.4 % of a 16 : 9 picture's height.
      expect(Math.max(...all.map(spans)), name).toBeLessThan(0.74);
    }
  });

  it('sees her chest and face from in front and to one side, through 85 mm, the rest soft', () => {
    const shot = shotOf('park-front');
    expect(shot.camera).toMatchObject({ millimetres: 85 });
    expect(shot.camera?.aperture).toBeLessThanOrEqual(2.8);
    for (const at of ends(shot)) {
      expect(inFrame(at)).toBe(true);
      expect(roundFrom(at)).toBeGreaterThan(15);
      expect(roundFrom(at)).toBeLessThan(45);
      expect(at.eye.y - at.rider.y).toBeLessThan(1.5);
    }
  });

  it('has the same again with her left out, placed for a figure whose helmet is 1.52 m up — #4971', () => {
    const [front, plate] = [shotOf('park-front'), shotOf('park-front-plate')];
    expect(plate.camera?.riderLeftOut).toBe(true);
    for (const [name, shot] of FILMED) {
      if (name !== 'park-front-plate') expect(shot.camera?.riderLeftOut, name).toBeUndefined();
    }
    // One place, light, length and exposure: nothing but where the camera is, and who is there.
    const lens = { keys: undefined, riderLeftOut: undefined };
    expect({ ...plate.camera, ...lens }).toEqual({ ...front.camera, ...lens });
    expect({ ...plate, camera: undefined }).toEqual({ ...front, camera: undefined });
    ends(plate).forEach((at, index) => {
      const theirs = ends(front)[index] as Stood;
      const away = ({ eye, target }: Stood): number =>
        Math.hypot(eye.x - target.x, eye.y - target.y, eye.z - target.z);
      expect(away(at) / away(theirs)).toBeCloseTo(0.9, 2);
      expect(theirs.eye.y - at.eye.y).toBeCloseTo(0.2, 1);
      // From the same side of her: what is behind is behind both.
      expect(between(to(at.rider, at.eye), to(theirs.rider, theirs.eye))).toBeLessThan(1);
      // How far up the picture the top of the helmet is, 0 its middle and 1 its top edge.
      const up = ({ eye, target, rider, lens: through }: Stood, helmet: number): number => {
        const flat = Math.hypot(rider.x - eye.x, rider.z - eye.z);
        const aim = Math.atan2(target.y - eye.y, Math.hypot(target.x - eye.x, target.z - eye.z));
        const top = Math.atan2(rider.y + helmet - eye.y, flat);
        return Math.tan(top - aim) / Math.tan((through.fieldOfViewDegrees * Math.PI) / 360);
      };
      expect(up(theirs, HELMET_METRES)).toBeGreaterThan(0.7);
      expect(Math.abs(up(at, 1.52) - up(theirs, HELMET_METRES))).toBeLessThan(0.04);
    });
  });

  it('has a low plate for a close-up: 0.47 m up, a little down across the road to its edge and the grass — #4971', () => {
    const [shot, high] = [shotOf('park-plate-low'), shotOf('park-plate')];
    expect([shot.from, shot.on, shot.sky]).toEqual([high.from, high.on, high.sky]);
    const [first, last] = ends(shot);
    expect([last.eye, last.target]).toEqual([first.eye, first.target]);
    const { eye, target } = shot.camera?.keys[0] ?? {};
    if (eye === undefined || target === undefined) throw new Error('no camera');
    expect(eye.up).toBe(0.47);
    // Within a step of where the other stands, and on the road itself.
    expect(Math.abs(eye.along - (high.camera?.keys[0]?.eye.along ?? 0))).toBeLessThan(2);
    expect(Math.abs(eye.across)).toBeLessThan(ROAD_WIDTH_METRES / 2);
    const down = degrees(
      Math.atan2(
        first.eye.y - first.target.y,
        Math.hypot(first.eye.x - first.target.x, first.eye.z - first.target.z),
      ),
    );
    expect(down).toBeGreaterThan(4);
    expect(down).toBeLessThan(12);
    // It looks to the road's left edge, and over it: the horizon is in the picture.
    expect(target.across).toBeLessThan(eye.across - 2);
    expect(down).toBeLessThan(first.lens.fieldOfViewDegrees / 2);
    for (const at of [first, last]) expect(inFrame(at, 5)).toBe(false);
  });

  it('has a plate for a presenter: still, at eye height, focused two metres off, and nobody riding through it', () => {
    const shot = shotOf('park-plate');
    // #4971: turned to the right, so that the near trunk is clear of a head in the middle.
    const { eye: from, target: at } = shot.camera?.keys[0] ?? {};
    expect(from).toMatchObject({ along: 945, across: -5.2 });
    expect(at).toMatchObject({ along: 943.662, across: -6.686 });
    const seconds = Array.from({ length: shot.seconds + 1 }, (_, second) =>
      Math.min(second, shot.seconds - 0.05),
    );
    const all = stood(shot, seconds);
    for (const at of all) {
      expect(inFrame(at, 5)).toBe(false);
      expect(at.eye).toEqual(all[0]?.eye);
      expect(at.target).toEqual(all[0]?.target);
      expect(at.lens.focusMetres).toBeCloseTo(2, 1);
    }
    expect(shot.camera?.keys[0]?.eye.up).toBeCloseTo(1.6, 1);
    // A point far off is a disc over a fiftieth of the picture wide.
    const { focusMetres, apertureMetres, fieldOfViewDegrees } = (all[0] as Stood).lens;
    const wide = 2 * focusMetres * Math.tan((fieldOfViewDegrees * Math.PI) / 360) * ASPECT;
    expect((2 * apertureMetres) / wide).toBeGreaterThan(0.02);
  });

  it('is in the park’s own autumn, before its decorations, and once in the winter with the trees bare', () => {
    const season = (name: string) => {
      const { dateMs } = filmRideOptions({ width: 1280 } as FilmRequest, shotOf(name));
      if (dateMs === undefined) throw new Error(`${name} is on no day of its own`);
      return seasonOn(
        calendarDayAt(dateMs, 'UTC'),
        routeHemisphere(park),
        routeLatitudeMagnitude(park),
        true,
      );
    };
    for (const name of [
      'park-wide',
      'park-side',
      'park-front',
      'park-plate',
      'pacer-gap',
      'group-ride',
    ]) {
      expect(season(name).holiday, name).toBeUndefined();
      expect(season(name).nature.autumn, name).toBeGreaterThan(0.9);
      expect(season(name).nature.winter, name).toBe(0);
    }
    expect(season('park-bare').holiday).toBeUndefined();
    expect(leavesIn(season('park-bare').nature).bare).toBeGreaterThan(0.99);
  });

  it('has the group ride and the pacer in the park too, on the ride screen as the app has it', () => {
    for (const name of ['pacer-choose', 'pacer-gap', 'group-strength', 'group-ride']) {
      const shot = shotOf(name);
      expect(CAPTURE_SCENES[shot.capture]?.route).toEqual(CAPTURE_SCENES['park']?.route);
      expect(CAPTURE_SCENES[shot.capture]?.mapped).toBe(true);
      expect(shot.camera).toBeUndefined();
      // No light of the film's own over a picture of the app.
      expect(shot.sky).toBeUndefined();
    }
    // #4977: the strength is set where the group is then ridden, so the two cut together.
    const [set, ridden] = [shotOf('group-strength'), shotOf('group-ride')];
    expect([set.capture, set.on]).toEqual([ridden.capture, ridden.on]);
  });
});

/** How far from the picture's middle her helmet and tyres come, up or down: 1 is its edge. */
function spans({ eye, target, rider, lens }: Stood): number {
  const flat = Math.hypot(target.x - eye.x, target.z - eye.z);
  const [x, z] = [(target.x - eye.x) / flat, (target.z - eye.z) / flat];
  const aim = Math.atan2(target.y - eye.y, flat);
  /** A place `along` the bicycle and `up` it. */
  const from = (along: number, up: number): number => {
    const ahead =
      (rider.x + along * rider.headingX - eye.x) * x +
      (rider.z + along * rider.headingZ - eye.z) * z;
    const above = rider.y + up - eye.y;
    return Math.abs(
      (above * Math.cos(aim) - ahead * Math.sin(aim)) /
        (ahead * Math.cos(aim) + above * Math.sin(aim)),
    );
  };
  const wheels = [BICYCLE_REAR_CONTACT_METRES, BICYCLE_REAR_CONTACT_METRES + WHEELBASE_METRES];
  return (
    Math.max(from(0, HELMET_METRES), ...wheels.map((along) => from(along, 0))) /
    Math.tan((lens.fieldOfViewDegrees * Math.PI) / 360)
  );
}

/** Whether the rider is in the picture, or within `spare` degrees of its side. */
function inFrame(at: Stood, spare = 0): boolean {
  return between(to(at.eye, at.target), to(at.eye, at.rider)) < across(at) + spare;
}

/** Half of how much the lens sees from side to side, in degrees. */
function across({ lens }: Stood): number {
  return degrees(Math.atan(Math.tan((lens.fieldOfViewDegrees * Math.PI) / 360) * ASPECT));
}
