// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a film shot was asked for, when its shutter opens and what `ffmpeg` is
 * told — #4937: the film's decisions that need no browser.
 * `render-film.ts` does the rest.
 */

import { CAPTURE_SHOT_KEY } from '../../src/game/capture-film';
import { CAPTURE_SCENES, type CaptureSnapshot } from '../../src/game/capture-scene';
import { CAPTURE_DATE_MS, type CaptureRequest } from './capture-args';
import type { CaptureRideOptions } from './render-capture';
import { FILM_SHOTS, type FilmScene } from './scripts/film';

/** The frame rates a film may be: a cinema's, and the web's. */
export const FILM_RATES = [24, 30] as const;

/** The film's frame rate, every shot's: decided on #4937. */
export const FILM_FPS = 30;

/** How much of a frame's time the shutter is open: half of it, as a film camera's is. */
export const FILM_SHUTTER = 0.5;

/** How many moments of the open shutter a frame is made of, and how many places on the lens each is seen from. */
export const FILM_MOMENTS = 16;
export const FILM_LENS_DRAWS = 4;

/**
 * Who the rider is in every shot of the film, the ride screens as well: the
 * app's woman rider, in the green kit. Not a field of a shot, so none can leave
 * her out ({@link filmRideOptions}), and a frame she is not in stops the render
 * (`render-film.ts` §`riderProblem`).
 */
export const FILM_RIDER = { body: 'female', kit: 'green' } as const;

/** What a film shot was asked for. */
export interface FilmRequest {
  /** A name in {@link FILM_SHOTS}. */
  readonly shot: string;
  /** How much of the shot, from its opening, a whole number of seconds: all of it by default. */
  readonly seconds: number;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly moments: number;
  readonly lensDraws: number;
  /** A directory; absent is `apps/web/capture/dist`. */
  readonly out: string | undefined;
  /** A local copy of the basemap archive, for a shot whose scene reads it. */
  readonly archive: string | undefined;
}

const OPTIONS = [
  'shot',
  'seconds',
  'fps',
  'size',
  'moments',
  'lens-draws',
  'out',
  'archive',
] as const;

type Refused = { readonly ok: false; readonly message: string };

/** `capture -- --shot <name>`'s arguments: 3840×2160 at the film's own frame rate by default. */
export function parseFilmArgs(
  argv: readonly string[],
): { readonly ok: true; readonly request: FilmRequest } | Refused {
  const refuse = (message: string): Refused => ({ ok: false, message: `film: ${message}` });
  const values = new Map<string, string>();
  const given = argv.filter((arg) => arg !== '--');
  for (let at = 0; at < given.length; at += 2) {
    const name = (given[at] ?? '').replace(/^--/u, '');
    const value = given[at + 1];
    if (!(OPTIONS as readonly string[]).includes(name) || !given[at]?.startsWith('--')) {
      return refuse(`there is no option ${given[at] ?? ''} with --shot`);
    }
    if (value === undefined || value.startsWith('--')) return refuse(`--${name} needs a value`);
    if (values.has(name)) return refuse(`--${name} is given twice`);
    values.set(name, value);
  }
  const shot = values.get('shot') ?? '';
  const scene = Object.hasOwn(FILM_SHOTS, shot) ? FILM_SHOTS[shot] : undefined;
  if (scene === undefined) {
    return refuse(`--shot is one of ${Object.keys(FILM_SHOTS).join(', ')}, not ${shot}`);
  }
  const seconds = Number(values.get('seconds') ?? scene.seconds);
  if (!(Number.isInteger(seconds) && seconds >= 1 && seconds <= scene.seconds)) {
    return refuse(`--seconds is a whole number from 1 to ${shot}’s own ${String(scene.seconds)}`);
  }
  const fps = Number(values.get('fps') ?? FILM_FPS);
  if (!(FILM_RATES as readonly number[]).includes(fps)) {
    return refuse(`--fps is ${FILM_RATES.join(' or ')}; the film's own is ${String(FILM_FPS)}`);
  }
  const size = /^(\d{2,4})x(\d{2,4})$/u.exec(values.get('size') ?? '3840x2160');
  const width = Number(size?.[1]);
  const height = Number(size?.[2]);
  // A page's pixel is up to two of the video's, and 4:2:2 needs an even width.
  if (size === null || width < 64 || height < 64 || width % 4 !== 0 || height % 4 !== 0) {
    return refuse('--size is WIDTHxHEIGHT, each a multiple of four and at least 64');
  }
  const counts: number[] = [];
  for (const [name, usual] of [
    ['moments', FILM_MOMENTS],
    ['lens-draws', FILM_LENS_DRAWS],
  ] as const) {
    const count = Number(values.get(name) ?? usual);
    if (!(Number.isInteger(count) && count >= 1 && count <= 256)) {
      return refuse(`--${name} is a whole number from 1 to 256`);
    }
    counts.push(count);
  }
  const archive = values.get('archive');
  const ridden = CAPTURE_SCENES[scene.capture];
  if (ridden?.openWorld === true) return refuse('a free ride is not filmed yet');
  if (ridden?.mapped === true && archive === undefined) {
    return refuse(`${shot} rides a built-in route, so it needs --archive`);
  }
  if (ridden?.mapped !== true && archive !== undefined) {
    return refuse(`${shot} reads no map, so it takes no --archive`);
  }
  const [moments, lensDraws] = counts as [number, number];
  return {
    ok: true,
    request: {
      shot,
      seconds,
      fps,
      width,
      height,
      moments,
      lensDraws,
      out: values.get('out'),
      archive,
    },
  };
}

/** What the film owes for the map `request`'s shot is drawn from, or `undefined` for one that is of no map. */
export function filmCredit(request: FilmRequest): string | undefined {
  if (request.archive === undefined) return undefined;
  return FILM_SHOTS[request.shot]?.camera === undefined
    ? 'this shot is drawn from map data: keep the ride screen’s own © OpenStreetMap contributors ' +
        'in the picture, or show it in the film'
    : 'this shot is drawn from map data and has no ride screen to credit it: the film ' +
        'must show © OpenStreetMap contributors';
}

/** How a frame of a film shot was taken. @see CaptureSnapshot */
export type FilmTaken = NonNullable<CaptureSnapshot['film']>;

/**
 * What a figure drawn elsewhere is drawn by, to be laid over the shot — #4971:
 * a line for its first frame and one for its last, or one for both where
 * nothing moved between them but the rider.
 *
 * ⚠️ Lengths and angles within the shot, and never where on the road it is.
 */
export function filmSheet(taken: readonly FilmTaken[]): string[] {
  const lines = taken.map(({ measures, speed }) => {
    const { heightMetres, distanceMetres, aimHeightMetres, tiltDegrees, rides, sun } = measures;
    const lens = `${String(measures.millimetres)} mm`;
    return {
      camera: [
        `the camera is ${heightMetres.toFixed(2)} m up`,
        `it looks at a place ${distanceMetres.toFixed(2)} m away and ${aimHeightMetres.toFixed(2)} m up, ` +
          `${Math.abs(tiltDegrees).toFixed(1)}° ${tiltDegrees < 0 ? 'down' : 'up'} from level`,
        `the lens is ${measures.aperture === undefined ? lens : `${lens} at f/${String(measures.aperture)}`}, ` +
          `${measures.acrossDegrees.toFixed(1)}° across and ${measures.downDegrees.toFixed(1)}° from top to bottom`,
        rides === undefined
          ? 'it does not ride along'
          : `it rides along ${sided(rides.aheadMetres, ['ahead of', 'behind'])} the rider and ` +
            `${sided(rides.rightMetres, ['to the right', 'to the left'])}`,
        sun === undefined
          ? 'the light is the ride’s own'
          : `the sun is ${sun.heightDegrees.toFixed(0)}° up and ${Math.abs(sun.rightDegrees).toFixed(0)}° to the ` +
            `${sun.rightDegrees < 0 ? 'left' : 'right'} of where the camera looks`,
      ].join('; '),
      speed: `${speed.toFixed(2)} m/s, ${(speed * 3.6).toFixed(1)} km/h`,
    };
  });
  const [first, last] = lines;
  if (first === undefined || last === undefined) return [];
  return first.camera === last.camera
    ? [`${first.camera}; the rider does ${first.speed} at first and ${last.speed} at last`]
    : [
        `at first, ${first.camera}; the rider does ${first.speed}`,
        `at last, ${last.camera}; the rider does ${last.speed}`,
      ];
}

/** A length and which way it goes: `ways` for more than nought and for less. */
function sided(metres: number, ways: readonly [string, string]): string {
  return `${Math.abs(metres).toFixed(2)} m ${ways[metres < 0 ? 1 : 0]}`;
}

/** The ride a film shot is made on: what `render-capture.ts` §`withCaptureRide` opens. */
export function filmRide(request: FilmRequest, scene: FilmScene): CaptureRequest {
  const { seconds, fps, width, height, out, archive } = request;
  return {
    scene: scene.capture,
    seconds: scene.from + seconds,
    fps,
    width,
    height,
    out,
    archive,
  };
}

/** The captures' own year and time of day, on another day of it. */
function filmDateMs({ month, day }: { readonly month: number; readonly day: number }): number {
  const held = new Date(CAPTURE_DATE_MS);
  held.setUTCMonth(month - 1, day);
  return held.getTime();
}

/** How {@link filmRide} is ridden: who by, under what sky, and by which camera. */
export function filmRideOptions(
  request: FilmRequest,
  scene: FilmScene,
): Pick<CaptureRideOptions, 'rider' | 'sky' | 'dateMs' | 'before' | 'pixelRatio'> {
  const { camera, from, seconds, sky, on } = scene;
  const golden = typeof sky === 'object' ? sky.golden : undefined;
  return {
    rider: FILM_RIDER,
    sky: typeof sky === 'object' ? undefined : sky,
    dateMs: on === undefined ? undefined : filmDateMs(on),
    pixelRatio: filmPixelRatio(request.width),
    // The camera's whole path, however little of it is rendered.
    before:
      camera === undefined
        ? undefined
        : `window[${JSON.stringify(CAPTURE_SHOT_KEY)}] = ${JSON.stringify({ ...camera, from, seconds, golden })};`,
  };
}

/**
 * How many of a picker shot's `times` presses have been made by its frame
 * `frame` of `frames`: evenly over the middle half of the shot, so it opens and
 * closes on a control that stands still.
 */
export function pressesBy(frame: number, frames: number, times: number): number {
  const through = (frame / frames - 0.25) / 0.5;
  return through < 0 ? 0 : Math.min(times, Math.floor(through * times) + 1);
}

/**
 * The share of a film frame, as `rgb48le`, where a colour is as bright as a
 * master can say, so an editor has nothing there to bring back.
 */
export function clippedShare(frame: Buffer): number {
  const levels = new Uint16Array(frame.buffer, frame.byteOffset, frame.length / 2);
  let clipped = 0;
  for (let at = 0; at < levels.length; at += 3) {
    if (Math.max(levels[at] ?? 0, levels[at + 1] ?? 0, levels[at + 2] ?? 0) >= CLIPPED_LEVEL) {
      clipped += 1;
    }
  }
  return clipped / (levels.length / 3);
}

/**
 * What the tool says of the most of any frame that {@link clippedShare} counted.
 * Said of every film shot, however little it is and when it is nothing, so that
 * a clean sky and a share that was never measured do not look the same — #4961.
 * Of a feature scene nothing is measured (`undefined`), and nothing is said.
 */
export function clippedLine(share: number | undefined): string | undefined {
  if (share === undefined) return undefined;
  const top = 'at the top of the master’s range';
  if (share === 0) return `nothing in any frame is ${top}`;
  // Two figures of it, or 0.00 % would be said of what is there.
  const line = `up to ${String(Number((100 * share).toPrecision(2)))} % of a frame is ${top}`;
  // Under a ten-thousandth is a lamp's bulb.
  return share < 0.0001 ? line : `${line}; \`stops\` on the shot’s camera brings it down`;
}

/** The top step of the master's ten bits, in sixteen. */
const CLIPPED_LEVEL = Math.ceil((65_535 * 1022.5) / 1023);

/**
 * How many of the video's pixels are one of the page's, each way: two from
 * 2560 wide, so that at 3840 × 2160 the ride screen is laid out as it is at
 * 1920 × 1080 and drawn twice as fine; one in a small test render, whose page
 * would else be a phone's.
 */
export function filmPixelRatio(width: number): number {
  return width >= 2560 ? 2 : 1;
}

/** The master a shot is written to, inside its directory. */
export function filmName(request: FilmRequest): string {
  const { shot, width, height, fps } = request;
  return `${shot}-${String(width)}x${String(height)}-${String(fps)}fps.mov`;
}

/**
 * When each moment of frame `frame` of a shot that opens at `from` seconds is,
 * in milliseconds of the ride: `moments` of them, evenly over the first
 * {@link FILM_SHUTTER} of the frame's own time, each in the middle of its
 * share. Worked out from the frame's number, so no rounding is carried on.
 */
export function shutterTimes(from: number, frame: number, fps: number, moments: number): number[] {
  return Array.from(
    { length: moments },
    (_, moment) => 1000 * (from + (frame + ((moment + 0.5) / moments) * FILM_SHUTTER) / fps),
  );
}

/**
 * `ffmpeg`'s arguments for a master: ProRes 422 HQ, which is ten bits a
 * channel, in a `.mov` that an editor opens as it is. A film shot's frames come as
 * `rgb48le`, sixteen bits a channel, so nothing between the draw and the
 * master has eight; a feature scene's are the browser's own PNGs, which have.
 * The picture is labelled BT.709, and `scale` is told to convert it by that:
 * its own default is BT.601's, which an editor would show with the greens off.
 */
export function masterArgs(request: FilmRequest, frames: 'film' | 'png', out: string): string[] {
  const { fps, width, height } = request;
  return [
    ...['-hide_banner', '-loglevel', 'error', '-y'],
    ...(frames === 'film'
      ? ['-f', 'rawvideo', '-pix_fmt', 'rgb48le', '-s', `${String(width)}x${String(height)}`]
      : ['-f', 'image2pipe', '-c:v', 'png']),
    ...['-framerate', String(fps), '-i', '-'],
    '-vf',
    'scale=in_range=full:out_range=limited:out_color_matrix=bt709:' +
      'flags=lanczos+accurate_rnd+full_chroma_int,format=yuv422p10le,' +
      'setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    ...['-c:v', 'prores_ks', '-profile:v', 'hq', '-vendor', 'apl0'],
    ...['-r', String(fps), '-an', '-map_metadata', '-1', out],
  ];
}
