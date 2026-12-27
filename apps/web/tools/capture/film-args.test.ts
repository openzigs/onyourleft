// SPDX-License-Identifier: AGPL-3.0-or-later

/** #4937: the film's decisions that need no browser and no encoder, and its script. */

import { describe, expect, it } from 'vitest';

import { CAPTURE_SHOT_KEY } from '../../src/game/capture-film';
import { CAPTURE_SCENES } from '../../src/game/capture-scene';
import {
  clippedLine,
  clippedShare,
  filmCredit,
  FILM_FPS,
  FILM_RATES,
  FILM_RIDER,
  filmName,
  filmPixelRatio,
  filmRide,
  filmRideOptions,
  filmSheet,
  type FilmTaken,
  masterArgs,
  parseFilmArgs,
  pressesBy,
  shutterTimes,
  type FilmRequest,
} from './film-args';
import { FILM_SHOTS } from './scripts/film';

const PARK = ['--shot', 'park-wide', '--archive', '/maps/a.pmtiles'];

function asked(argv: readonly string[]): FilmRequest {
  const parsed = parseFilmArgs(argv);
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.request;
}

describe('a film shot’s arguments — #4937', () => {
  it('is a 3840 × 2160 master of the whole shot at the film’s own rate, unless told', () => {
    expect(asked(['--', ...PARK])).toEqual({
      shot: 'park-wide',
      seconds: 6,
      fps: FILM_FPS,
      width: 3840,
      height: 2160,
      moments: 16,
      lensDraws: 4,
      out: undefined,
      archive: '/maps/a.pmtiles',
    });
    expect(FILM_RATES).toContain(FILM_FPS);
  });

  it('takes a small, short test render', () => {
    expect(
      asked([
        ...PARK,
        ...['--seconds', '2', '--fps', '24', '--size', '1280x720'],
        ...['--moments', '4', '--lens-draws', '1', '--out', '/tmp/x'],
      ]),
    ).toMatchObject({ seconds: 2, fps: 24, width: 1280, moments: 4, lensDraws: 1, out: '/tmp/x' });
  });

  it.each([
    [['--shot', 'nowhere'], /--shot is one of park-wide, park-side, .*, not nowhere/u],
    [['--shot', 'toString'], /--shot is one of/u],
    [[...PARK, '--fps', '60'], /--fps is 24 or 30/u],
    [[...PARK, '--seconds', '7'], /1 to park-wide’s own 6/u],
    [[...PARK, '--seconds', '0.5'], /whole number/u],
    [[...PARK, '--size', '1922x1080'], /multiple of four/u],
    [[...PARK, '--size', 'big'], /WIDTHxHEIGHT/u],
    [[...PARK, '--moments', '0'], /--moments is a whole number/u],
    [[...PARK, '--lens-draws', '2.5'], /--lens-draws is a whole number/u],
    [[...PARK, '--shot', 'climb-ride-screen'], /given twice/u],
    [[...PARK, '--start', '40.1,-75.2'], /no option --start/u],
    [['--shot'], /needs a value/u],
    [['--shot', 'park-wide'], /so it needs --archive/u],
    // #4962: and so do the two in the park that are of the ride screen.
    [['--shot', 'group-ride'], /so it needs --archive/u],
    [['--shot', 'pacer-gap'], /so it needs --archive/u],
    [['--shot', 'climb-ride-screen', '--archive', 'a'], /takes no --archive/u],
  ])('refuses %j', (argv, message) => {
    const parsed = parseFilmArgs(argv);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.message).toMatch(message);
  });

  it('rides the shot’s scene to its end, and names its master for what it is', () => {
    const request = asked([...PARK, '--seconds', '3']);
    const shot = FILM_SHOTS['park-wide'];
    expect(filmRide(request, shot as never)).toMatchObject({
      scene: 'park',
      seconds: 36,
      width: 3840,
      archive: '/maps/a.pmtiles',
    });
    expect(filmName(request)).toBe(`park-wide-3840x2160-${String(FILM_FPS)}fps.mov`);
  });

  it('lays a 3840-wide ride screen out as a 1920-wide one, and a small one as itself', () => {
    expect(filmPixelRatio(3840)).toBe(2);
    expect(filmPixelRatio(1280)).toBe(1);
  });
});

describe('what a figure is drawn by, to be laid over a shot — #4971', () => {
  const taken = (measures: Partial<FilmTaken['measures']> = {}, speed = 8): FilmTaken => ({
    fault: undefined,
    cut: 0,
    speed,
    measures: {
      heightMetres: 1,
      distanceMetres: 4.52,
      aimHeightMetres: 1.08,
      tiltDegrees: -0.42,
      rides: { aheadMetres: 3.69, rightMetres: 2.61 },
      millimetres: 85,
      aperture: 2,
      acrossDegrees: 23.91,
      downDegrees: 13.59,
      sun: { heightDegrees: 20, rightDegrees: -128.4 },
      ...measures,
    },
  });

  it('is a line for its first frame and one for its last, each with everything in it', () => {
    const [first, last, ...more] = filmSheet([
      taken(),
      taken({ rides: { aheadMetres: -0.2, rightMetres: -2.9 }, tiltDegrees: 7 }, 8.2),
    ]);
    expect(more).toEqual([]);
    expect(first).toBe(
      'at first, the camera is 1.00 m up; it looks at a place 4.52 m away and 1.08 m up, ' +
        '0.4° down from level; the lens is 85 mm at f/2, 23.9° across and 13.6° from top to bottom; ' +
        'it rides along 3.69 m ahead of the rider and 2.61 m to the right; ' +
        'the sun is 20° up and 128° to the left of where the camera looks; ' +
        'the rider does 8.00 m/s, 28.8 km/h',
    );
    expect(last).toMatch(/^at last, .*7\.0° up from level.*0\.20 m behind the rider/u);
    expect(last).toMatch(/2\.90 m to the left; .*8\.20 m\/s, 29\.5 km\/h$/u);
  });

  it('is one line for a camera that never moves, says it does not ride along, and says nothing it does not know', () => {
    const still = { rides: undefined, aperture: undefined, sun: undefined };
    const lines = filmSheet([taken(still, 4), taken(still, 6)]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/the lens is 85 mm, 23\.9°/u);
    expect(lines[0]).toMatch(/it does not ride along; the light is the ride’s own;/u);
    expect(lines[0]).toMatch(
      /4\.00 m\/s, 14\.4 km\/h at first and 6\.00 m\/s, 21\.6 km\/h at last$/u,
    );
    const other = taken({ sun: { heightDegrees: 18, rightDegrees: 40 } });
    expect(filmSheet([other, other])[0]).toMatch(/18° up and 40° to the right/u);
  });

  it('is nothing of a picture of the ride screen', () => {
    expect(filmSheet([])).toEqual([]);
  });
});

describe('the shutter — #4937', () => {
  it('is open for the first half of each frame, its moments even and in the middle of their shares', () => {
    const times = shutterTimes(20, 3, 25, 4);
    const opens = 20_000 + 3 * 40;
    expect(times.map((time) => time - opens)).toEqual(
      [2.5, 7.5, 12.5, 17.5].map((at) => expect.closeTo(at, 6) as number),
    );
  });

  it('only moves on, from one frame to the next, and drifts by nothing over a shot', () => {
    const all = Array.from({ length: 300 }, (_, frame) => shutterTimes(24, frame, 30, 16)).flat();
    for (let at = 1; at < all.length; at += 1) {
      expect(all[at]).toBeGreaterThan(all[at - 1] as number);
    }
    expect((all[299 * 16] as number) - (all[0] as number)).toBeCloseTo((299 * 1000) / 30, 6);
  });
});

describe('the master — #4937', () => {
  it('is ProRes 422 HQ, ten bits, from sixteen-bit frames, labelled and converted as BT.709', () => {
    const args = masterArgs(asked(PARK), 'film', '/tmp/a.mov');
    const after = (name: string): string | undefined => args[args.indexOf(name) + 1];
    expect(args.slice(args.indexOf('-f'), args.indexOf('-i'))).toEqual([
      ...['-f', 'rawvideo', '-pix_fmt', 'rgb48le', '-s', '3840x2160'],
      ...['-framerate', String(FILM_FPS)],
    ]);
    expect([after('-c:v'), after('-profile:v')]).toEqual(['prores_ks', 'hq']);
    expect(after('-vf')).toMatch(/out_color_matrix=bt709.*format=yuv422p10le.*colorspace=bt709/u);
    expect(args.at(-1)).toBe('/tmp/a.mov');
  });

  it('of a feature scene takes the browser’s own pictures', () => {
    const args = masterArgs(asked(PARK), 'png', '/tmp/a.mov');
    expect(args).toContain('image2pipe');
    expect(args).not.toContain('rawvideo');
  });
});

describe('a shot of the picker — #4937', () => {
  it('presses evenly over the middle of the shot, once each, and rests at both ends', () => {
    const made = Array.from({ length: 120 }, (_, frame) => pressesBy(frame, 120, 4));
    expect(made.slice(0, 30)).toEqual(Array.from({ length: 30 }, () => 0));
    expect([made[30], made[45], made[60], made[75], made[119]]).toEqual([1, 2, 3, 4, 4]);
    for (let at = 1; at < made.length; at += 1) {
      expect((made[at] as number) - (made[at - 1] as number)).toBeLessThanOrEqual(1);
    }
  });
});

describe('what a frame has lost at the top — #4937', () => {
  it('counts a pixel with any colour at the top of ten bits, and no other', () => {
    const frame = Buffer.from(
      Uint16Array.from([
        ...[65_535, 100, 100],
        ...[100, 65_510, 100],
        // A step under the top of ten bits, which a colour can still be told by.
        ...[65_400, 65_400, 65_400],
        ...[0, 0, 0],
      ]).buffer,
    );
    expect(clippedShare(frame)).toBe(0.5);
  });

  it('is said of every film shot, a clean one and one with next to nothing lost, and not of what was not measured — #4961', () => {
    expect(clippedLine(0)).toBe('nothing in any frame is at the top of the master’s range');
    // One pixel of a 3840 × 2160 frame.
    expect(clippedLine(1 / (3840 * 2160))).toBe(
      'up to 0.000012 % of a frame is at the top of the master’s range',
    );
    expect(clippedLine(0.00004)).toMatch(/^up to 0\.004 %/u);
    expect(clippedLine(0.00004)).not.toMatch(/stops/u);
    expect(clippedLine(0.0123)).toMatch(/^up to 1\.2 % .*; `stops` on the shot’s camera/u);
    expect(clippedLine(undefined)).toBeUndefined();
  });
});

describe('the film’s shots — #4937', () => {
  it.each(Object.entries(FILM_SHOTS))('%s rides a scene there is, on whole seconds', (_, shot) => {
    expect(CAPTURE_SCENES[shot.capture]).toBeDefined();
    expect(Number.isInteger(shot.seconds) && shot.seconds > 0).toBe(true);
    if (shot.picker === true) {
      // Before the ride, of something the scene has the rider set there.
      expect(shot.from).toBe(0);
      expect(shot.camera).toBeUndefined();
      expect(CAPTURE_SCENES[shot.capture]?.setup).toBeDefined();
    } else {
      expect(shot.from).toBeGreaterThan(0);
    }
    const shares = shot.camera?.keys.map((key) => key.share) ?? [0];
    expect(shares[0]).toBe(0);
    expect([...shares].sort((a, b) => a - b)).toEqual(shares);
    expect(new Set(shares).size).toBe(shares.length);
  });

  it.each(Object.entries(FILM_SHOTS))(
    '%s is ridden by the film’s own rider, whatever its script says',
    (name, shot) => {
      const request = { ...asked(PARK), shot: name };
      expect(FILM_RIDER).toEqual({ body: 'female', kit: 'green' });
      // Even a script that says otherwise: there is no field for it to say it in.
      const said = { ...shot, rider: { body: 'male', kit: 'house' } };
      expect(filmRideOptions(request, said).rider).toEqual(FILM_RIDER);
    },
  );

  it('have a light and a day of their own, handed to the page and to the ride', () => {
    const opening = FILM_SHOTS['park-wide'] as (typeof FILM_SHOTS)[string];
    const options = filmRideOptions(asked(PARK), opening);
    // Not a sky a rider is offered, so none is set as a rider sets one (#4962).
    expect(options.sky).toBeUndefined();
    expect(options.dateMs).toBe(Date.UTC(2026, 9, 21, 10, 30));
    expect(filmRideOptions(asked(PARK), { ...opening, sky: 'dusk' }).sky).toBe('dusk');
    // The shot the page is handed: the whole path, with what the camera lets in.
    const [left, handed] = (options.before ?? '').split(' = ') as [string, string];
    expect(left).toBe(`window["${CAPTURE_SHOT_KEY}"]`);
    expect(JSON.parse(handed.replace(/;$/u, ''))).toMatchObject({
      from: 33,
      seconds: 6,
      golden: { elevationDegrees: 15, bearingDegrees: 100 },
    });
    const plain = FILM_SHOTS['climb-ride-screen'] as (typeof FILM_SHOTS)[string];
    expect(filmRideOptions(asked(PARK), plain)).toMatchObject({
      sky: undefined,
      dateMs: undefined,
      before: undefined,
    });
  });

  it('say what they owe the map: a film shot everything, a ride screen that it is kept in the picture', () => {
    expect(filmCredit(asked(PARK))).toMatch(/no ride screen.*must show © OpenStreetMap/u);
    const screen = asked(['--shot', 'group-ride', '--archive', 'a']);
    expect(filmCredit(screen)).toMatch(/ride screen’s own © OpenStreetMap contributors in the/u);
    expect(filmCredit(asked(['--shot', 'climb-ride-screen']))).toBeUndefined();
  });
});
