// SPDX-License-Identifier: AGPL-3.0-or-later

/** #4937: the film's decisions that need no browser and no encoder, and its script. */

import { describe, expect, it } from 'vitest';

import { CAPTURE_SCENES } from '../../src/game/capture-scene';
import {
  FILM_FPS,
  FILM_RATES,
  filmName,
  filmPixelRatio,
  filmRide,
  masterArgs,
  parseFilmArgs,
  shutterTimes,
  type FilmRequest,
} from './film-args';
import { FILM_SHOTS } from './scripts/film';

const PARK = ['--shot', 'park-beside', '--archive', '/maps/a.pmtiles'];

function asked(argv: readonly string[]): FilmRequest {
  const parsed = parseFilmArgs(argv);
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.request;
}

describe('a film shot’s arguments — #4937', () => {
  it('is a 3840 × 2160 master of the whole shot at the film’s own rate, unless told', () => {
    expect(asked(['--', ...PARK])).toEqual({
      shot: 'park-beside',
      seconds: 10,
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
    [['--shot', 'nowhere'], /--shot is one of park-beside, climb-ride-screen, not nowhere/u],
    [['--shot', 'toString'], /--shot is one of/u],
    [[...PARK, '--fps', '60'], /--fps is 24 or 30/u],
    [[...PARK, '--seconds', '11'], /1 to park-beside’s own 10/u],
    [[...PARK, '--seconds', '0.5'], /whole number/u],
    [[...PARK, '--size', '1922x1080'], /multiple of four/u],
    [[...PARK, '--size', 'big'], /WIDTHxHEIGHT/u],
    [[...PARK, '--moments', '0'], /--moments is a whole number/u],
    [[...PARK, '--lens-draws', '2.5'], /--lens-draws is a whole number/u],
    [[...PARK, '--shot', 'climb-ride-screen'], /given twice/u],
    [[...PARK, '--start', '40.1,-75.2'], /no option --start/u],
    [['--shot'], /needs a value/u],
    [['--shot', 'park-beside'], /so it needs --archive/u],
    [['--shot', 'climb-ride-screen', '--archive', 'a'], /takes no --archive/u],
  ])('refuses %j', (argv, message) => {
    const parsed = parseFilmArgs(argv);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.message).toMatch(message);
  });

  it('rides the shot’s scene to its end, and names its master for what it is', () => {
    const request = asked([...PARK, '--seconds', '3']);
    const shot = FILM_SHOTS['park-beside'];
    expect(filmRide(request, shot as never)).toMatchObject({
      scene: 'park',
      seconds: 27,
      width: 3840,
      archive: '/maps/a.pmtiles',
    });
    expect(filmName(request)).toBe(`park-beside-3840x2160-${String(FILM_FPS)}fps.mov`);
  });

  it('lays a 3840-wide ride screen out as a 1920-wide one, and a small one as itself', () => {
    expect(filmPixelRatio(3840)).toBe(2);
    expect(filmPixelRatio(1280)).toBe(1);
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

describe('the film’s shots — #4937', () => {
  it.each(Object.entries(FILM_SHOTS))('%s rides a scene there is, on whole seconds', (_, shot) => {
    expect(CAPTURE_SCENES[shot.capture]).toBeDefined();
    expect(Number.isInteger(shot.seconds) && shot.seconds > 0).toBe(true);
    expect(shot.from).toBeGreaterThan(0);
    const shares = shot.camera?.keys.map((key) => key.share) ?? [0];
    expect(shares[0]).toBe(0);
    expect([...shares].sort((a, b) => a - b)).toEqual(shares);
    expect(new Set(shares).size).toBe(shares.length);
  });

  it('are the two the issue asks for: ten seconds of the park, and a feature scene', () => {
    expect(FILM_SHOTS['park-beside']).toMatchObject({ capture: 'park', seconds: 10 });
    expect(FILM_SHOTS['park-beside']?.camera).toBeDefined();
    expect(FILM_SHOTS['climb-ride-screen']?.camera).toBeUndefined();
  });
});
