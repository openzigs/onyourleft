// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Film frames, averaged by the real GPU code and read back — #4937.
 *
 * `three-renderer.ts` §`FilmGate` does its arithmetic in two shaders and a
 * floating-point target, of which jsdom has none. So the real view draws a
 * ride here through `SceneFrame.film`, as the capture tool's build does, and
 * the bytes it would hand `ffmpeg` are compared with the canvas's own picture
 * and with each other. `film.browser.spec.ts` says what each must be.
 *
 * `film.html?sun` is #4962's: the realistic world in a film shot's golden
 * light, whose shadows, leaves and sky are programs jsdom cannot link either.
 *
 * ⚠️ What this does not prove: that a shot is any good, which a person looks
 * at (`docs/demo-video.md`), or anything of `ffmpeg`.
 */

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  routeProfile,
  type RoutePoint,
} from '@onyourleft/domain';

import { cameraRig } from '../src/game/camera';
import {
  CAPTURE_SHOT_KEY,
  CaptureFilm,
  type CaptureFilmTarget,
  type FilmShot,
} from '../src/game/capture-film';
import type { FilmExposure, FilmLens, GameView, SceneFrame } from '../src/game/port';
import { qualitySettings, REALISTIC_LADDER, type QualitySettings } from '../src/game/quality';
import { sceneFrame } from '../src/game/scene';
import { atStartLine } from '../src/game/simulation';
import { corridorOrigin } from '../src/game/terrain';
import {
  drawnWorldOf,
  loadSceneryModels,
  riderFadeOf,
  sceneryDrawnOf,
  threeGameRenderer,
} from '../src/game/three-renderer';

export interface FilmMeasurement {
  readonly bytes: number;
  readonly expectedBytes: number;
  /** Whether the frame could be read with a draw of it still to come. */
  readonly readEarly: boolean;
  /** The mean level, 0 to 1, of {@link BANDS} bands from the top: the canvas's, and a film frame's. */
  readonly canvasBands: readonly number[];
  readonly filmBands: readonly number[];
  /** How many of the 16-bit numbers are not one of the 256 an eight-bit picture has. */
  readonly between: number;
  /**
   * With `f(a, b)` a film frame of two moments, the largest and the mean of
   * |2 f(a, b) - f(a) - (2 f(b, b) - f(b))|, as light: nothing, if and only if
   * light is what is averaged. `encoded` is the same of the numbers as they stand.
   */
  readonly light: { readonly mean: number; readonly encoded: number };
  /** The mean difference between the two moments' frames: what there was to average. */
  readonly moved: number;
  /**
   * The share of the frame another rider covers, who rides between the ride
   * camera and the rider: on a film frame, and on the ride's own, where they fade.
   */
  readonly riderBetween: readonly [number, number];
  /**
   * What the view says the near plane would cut (`port.ts` §`GameView.filmCut`):
   * on a film frame with nothing at the camera, on one whose camera is in a
   * tree's trunk, and on the ride's own frame with that tree, which counts none.
   */
  readonly cut: {
    readonly clear: number | undefined;
    readonly inTree: number | undefined;
    readonly ridden: number | undefined;
    /**
     * #4951: a post off to one side of the eye, through the frame's own lens,
     * whose near plane reaches it, and through a long one, whose does not.
     */
    readonly besideWide: number | undefined;
    readonly besideLong: number | undefined;
  };
  /**
   * #4951: the most any pixel of a film frame changes when riders are told to
   * fade, with another rider between, just after the ride's own frame faded
   * them: their body, and their shadow on the ground. And the share of the
   * ride's own frame that telling them changes: what there was to see.
   */
  readonly faded: { readonly film: number; readonly ridden: number };
  /** How much one pixel differs from the next, on average, through a pinhole and a wide lens. */
  readonly sharp: number;
  readonly blurred: number;
}

/** #4962: the same place on the same road, under a golden sun on each side of the rider. */
export interface FilmSunMeasurement {
  readonly world: string;
  /** The mean green, 0 to 255, of the road to the rider's left and right, by which side the sun is on. */
  readonly sunOnLeft: { readonly left: number; readonly right: number };
  readonly sunOnRight: { readonly left: number; readonly right: number };
  /** The graphics errors raised in drawing it: a program that did not link is one each time it is used. */
  readonly glErrors: number;
  /** How many trees were in it. */
  readonly trees: number;
  /** The share of either picture at the very top of a channel. */
  readonly clipped: number;
  /** The mean red over the mean blue of the sky, looking at the sun and away from it. */
  readonly skyWarmth: { readonly toward: number; readonly away: number };
}

declare global {
  interface Window {
    __oylFilm?: {
      readonly measurement?: FilmMeasurement;
      readonly sun?: FilmSunMeasurement;
      readonly errors: readonly string[];
    };
  }
}

const WIDTH = 320;
const HEIGHT = 180;
const BANDS = 6;

function levelRoute(): ReturnType<typeof routeProfile> {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 200; index += 1) {
    points.push({
      position: geographicPosition(degreesLatitude((index * 10) / 111_320), degreesLongitude(0)),
      elevation: altitudeMetres(0),
    });
  }
  return routeProfile(points);
}

const mean = (values: ArrayLike<number>): number => {
  let sum = 0;
  for (let at = 0; at < values.length; at += 1) sum += values[at] as number;
  return sum / values.length;
};

const asLight = (level: number): number =>
  level <= 0.04045 ? level / 12.92 : ((level + 0.055) / 1.055) ** 2.4;

/** The bytes `ffmpeg` is handed, as it reads them: `rgb48le`, 0 to 1. */
function levels(bytes: Uint8Array): Float64Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Float64Array.from(
    { length: bytes.length / 2 },
    (_, at) => view.getUint16(at * 2, true) / 65_535,
  );
}

function bandsOf(pixels: Float64Array): number[] {
  const band = pixels.length / BANDS;
  return Array.from({ length: BANDS }, (_, index) =>
    mean(pixels.subarray(band * index, band * (index + 1))),
  );
}

/** The mean difference between one pixel's number and the same channel's of the next. */
function detail(pixels: Float64Array): number {
  return mean(
    Float64Array.from({ length: pixels.length - 3 }, (_, at) =>
      Math.abs((pixels[at] as number) - (pixels[at + 3] as number)),
    ),
  );
}

async function measure(): Promise<FilmMeasurement> {
  await loadSceneryModels();
  const canvas = document.createElement('canvas');
  const view = threeGameRenderer.create(canvas, qualitySettings(0));
  view.resize(WIDTH, HEIGHT);
  const profile = levelRoute();
  const start = atStartLine(profile);
  const at = (distance: number): SceneFrame =>
    sceneFrame({
      profile,
      origin: corridorOrigin(profile),
      state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
    });
  // Built again for each draw, as a ride's are: a second frame takes the first's ground.
  const a = 1_000;
  const b = 1_004;
  const { x, z } = at(a).camera;
  const rider = { x, z };
  const lens = (apertureMetres: number, fieldOfViewDegrees = 60): FilmLens => ({
    fieldOfViewDegrees,
    focusMetres: 6,
    apertureMetres,
    light: 1,
  });
  const take = (
    moments: readonly (readonly [number, FilmExposure])[],
    apertureMetres = 0,
  ): Uint8Array => {
    for (const [distance, exposure] of moments) {
      view.render({ ...at(distance), film: { lens: lens(apertureMetres), rider, exposure } });
    }
    const bytes = view.negative?.();
    if (bytes === undefined) throw new Error('no film frame was finished');
    return bytes;
  };
  const one = (frame: number): Float64Array =>
    levels(take([[frame, { first: 0, draws: 1, of: 1 }]]));
  const two = (first: number, second: number): Float64Array =>
    levels(
      take([
        [first, { first: 0, draws: 1, of: 2 }],
        [second, { first: 1, draws: 1, of: 2 }],
      ]),
    );

  // The same place through the same lens, straight to the canvas.
  view.render({ ...at(a), film: { lens: lens(0), rider } });
  const gl = canvas.getContext('webgl2');
  if (gl === null) throw new Error('no WebGL 2');
  const rgba = new Uint8Array(WIDTH * HEIGHT * 4);
  gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
  const shown = new Float64Array(WIDTH * HEIGHT * 3);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH * 3; x += 1) {
      const from = (HEIGHT - 1 - y) * WIDTH * 4 + Math.floor(x / 3) * 4 + (x % 3);
      shown[y * WIDTH * 3 + x] = (rgba[from] as number) / 255;
    }
  }

  const whole = take([[a, { first: 0, draws: 64, of: 64 }]]);
  const film = levels(whole);
  view.render({
    ...at(a),
    film: { lens: lens(0), rider, exposure: { first: 0, draws: 1, of: 2 } },
  });
  const readEarly = view.negative?.() !== undefined;

  const [fa, fb, fab, fbb] = [one(a), one(b), two(a, b), two(b, b)];
  const left = (as: (level: number) => number): number =>
    mean(
      fa.map((_, index) => {
        const [ofA, ofB, ofAb, ofBb] = [fa, fb, fab, fbb].map((f) => as(f[index] as number)) as [
          number,
          number,
          number,
          number,
        ];
        return Math.abs(2 * ofAb - ofA - (2 * ofBb - ofB));
      }),
    );
  /** The canvas, as `frame` is drawn on it. */
  const canvasOf = (frame: SceneFrame): Uint8Array => {
    view.render(frame);
    const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
    gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return pixels;
  };
  /** The ride at `a` with another rider between the ride camera and the rider. */
  const withOneBetween = (film: SceneFrame['film']): SceneFrame => {
    const frame = at(a);
    const own = frame.markers.find((marker) => marker.kind === 'rider');
    if (own === undefined) throw new Error('no rider');
    const near = {
      ...own,
      kind: 'bot' as const,
      x: own.x - own.headingX * 2.2,
      z: own.z - own.headingZ * 2.2,
    };
    return { ...frame, film, markers: [...frame.markers, near] };
  };
  const covered = (film: SceneFrame['film']): number => {
    const alone = canvasOf({ ...at(a), film });
    const both = canvasOf(withOneBetween(film));
    let changed = 0;
    for (let pixel = 0; pixel < both.length; pixel += 4) {
      if (Math.abs((both[pixel + 1] as number) - (alone[pixel + 1] as number)) > 8) changed += 1;
    }
    return changed / (WIDTH * HEIGHT);
  };
  const riderBetween = [covered({ lens: lens(0), rider }), covered(undefined)] as const;
  /** Every pixel's change in green, 0 to 255, when riders are told to fade. */
  const fades = (film: SceneFrame['film']): number[] => {
    const told = (['off', 'fade'] as const).map((fade) => {
      riderFadeOf(view, fade);
      // The ride's own frame first: it is what a shadow's fade would be left from.
      canvasOf(withOneBetween(undefined));
      return canvasOf(withOneBetween(film));
    }) as [Uint8Array, Uint8Array];
    return Array.from({ length: WIDTH * HEIGHT }, (_, pixel) =>
      Math.abs((told[0][pixel * 4 + 1] as number) - (told[1][pixel * 4 + 1] as number)),
    );
  };
  const faded = {
    film: Math.max(...fades({ lens: lens(0), rider })),
    ridden: mean(fades(undefined).map((change) => (change > 8 ? 1 : 0))),
  };
  /** What the view counts at the camera, with a post 0.45 m on and 0.3 m to one side. */
  const besideBy = (fieldOfViewDegrees: number): number | undefined => {
    const frame = at(a);
    const { headingX, headingZ } = frame.camera;
    const { eye } = cameraRig(frame.camera);
    const post = {
      kind: 'post' as const,
      x: eye.x + headingX * 0.45 - headingZ * 0.3,
      y: eye.y - 0.6,
      z: eye.z + headingZ * 0.45 + headingX * 0.3,
      rotation: 0,
      scale: 1,
      variant: 0,
    };
    const film = { lens: lens(0, fieldOfViewDegrees), rider };
    view.render({ ...frame, film, scatter: [...frame.scatter, post] });
    return view.filmCut;
  };
  /** What the view counts at the camera, with a tree `ahead` metres in front of the eye. */
  const cutBy = (ahead: number, film: SceneFrame['film']): number | undefined => {
    const frame = at(a);
    const { headingX, headingZ } = frame.camera;
    const { eye } = cameraRig(frame.camera);
    const tree = {
      kind: 'tree-conifer' as const,
      x: eye.x + headingX * ahead,
      y: frame.camera.eyeRoadY,
      z: eye.z + headingZ * ahead,
      rotation: 0,
      scale: 1,
      variant: 0,
    };
    view.render({ ...frame, film, scatter: [...frame.scatter, tree] });
    return view.filmCut;
  };
  // The same tree each time, so the clear frame differs in nothing but where it stands.
  const cut = {
    clear: cutBy(30, { lens: lens(0), rider }),
    inTree: cutBy(0.4, { lens: lens(0), rider }),
    ridden: cutBy(0.4, undefined),
    besideWide: besideBy(60),
    besideLong: besideBy(10),
  };
  const measured: FilmMeasurement = {
    riderBetween,
    faded,
    cut,
    bytes: whole.length,
    expectedBytes: WIDTH * HEIGHT * 6,
    readEarly,
    canvasBands: bandsOf(shown),
    filmBands: bandsOf(film),
    between: film.filter((level) => Math.abs(level * 255 - Math.round(level * 255)) > 0.01).length,
    light: { mean: left(asLight), encoded: left((level) => level) },
    moved: mean(fab.map((level, index) => Math.abs(level - (fbb[index] as number)))),
    sharp: detail(film),
    blurred: detail(levels(take([[a, { first: 0, draws: 64, of: 64 }]], 0.4))),
  };
  view.destroy();
  return measured;
}

/**
 * `threeGameRenderer.create`, told that the graphics card takes no texture over
 * {@link SMALL_TEXTURE}: a film shot's shadow map is then an eighth of its size
 * each way (`film-light.ts` §`filmShadeShare`). Drawn by the runner's software
 * at the size it would else have, the two of them alone outlast the case.
 */
function createWithSmallTextures(canvas: HTMLCanvasElement): GameView {
  const context = WebGL2RenderingContext.prototype;
  const own = Object.getOwnPropertyDescriptor(context, 'getParameter') as PropertyDescriptor;
  Object.defineProperty(context, 'getParameter', {
    ...own,
    value(this: WebGL2RenderingContext, name: number): unknown {
      const said: unknown = (own.value as (name: number) => unknown).call(this, name);
      return name === this.MAX_TEXTURE_SIZE ? SMALL_TEXTURE : said;
    },
  });
  try {
    return threeGameRenderer.create(canvas, REALISTIC_LADDER[0] as QualitySettings);
  } finally {
    Object.defineProperty(context, 'getParameter', own);
  }
}

const SMALL_TEXTURE = 1536;

/** The rider on a level road, from over their back wheel, and the sky, from beside them. */
async function measureSun(): Promise<FilmSunMeasurement> {
  const outcome = await threeGameRenderer.loadRealisticWorld();
  if (!outcome.loaded) throw new Error('the realistic world did not load');
  const profile = levelRoute();
  const start = atStartLine(profile);
  const frame = sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(1_000) } },
  });
  // One view for both suns: nearly all it costs is the linking of its programs.
  const golden = { elevationDegrees: 16, bearingDegrees: 270 };
  type At = readonly [along: number, across: number, up: number];
  const shotOf = (eye: At, target: At): FilmShot => ({
    from: 0,
    seconds: 1,
    keys: [
      {
        share: 0,
        eye: { from: 'rider', along: eye[0], across: eye[1], up: eye[2] },
        target: { from: 'rider', along: target[0], across: target[1], up: target[2] },
      },
    ],
    ease: 'linear',
    millimetres: 35,
    golden,
  });
  const above = shotOf([-1.5, 0, 6], [0.2, 0, 0]);
  (globalThis as CaptureFilmTarget)[CAPTURE_SHOT_KEY] = above;
  const canvas = document.createElement('canvas');
  const view = createWithSmallTextures(canvas);
  view.resize(WIDTH, HEIGHT);
  const gl = canvas.getContext('webgl2');
  if (gl === null) throw new Error('no WebGL 2');
  let clipped = 0;
  let glErrors = 0;
  // Out of every picture and shading nothing in one, and drawn all the same: a
  // film shot draws what it does not see, for its shade. Its leaves are #4962's program.
  const rider = frame.markers.find(
    (marker) => marker.kind === 'rider',
  ) as SceneFrame['markers'][number];
  const tree: SceneFrame['scatter'][number] = {
    kind: 'tree-broadleaf',
    x: rider.x,
    y: rider.y,
    z: rider.z + 40,
    rotation: 0,
    scale: 1,
    variant: 0,
  };
  /** `shot`'s picture: the mean of `channel` over its columns from `from` to `to`, as shares of its width. */
  const pictured = (shot: FilmShot): ((channel: number, from: number, to: number) => number) => {
    const film = new CaptureFilm(shot);
    film.start(0);
    const filmed = film.frame(frame, 1_000, 0, WIDTH / HEIGHT);
    if (filmed === undefined) throw new Error('the shot is not open');
    // The road and the rider alone in the picture: nothing else is there to shade it.
    view.render({
      ...frame,
      scatter: [tree],
      camera: filmed.camera,
      film: { lens: filmed.lens, rider: frame.camera },
    });
    const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
    gl.readPixels(0, 0, WIDTH, HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    if (gl.getError() !== gl.NO_ERROR) glErrors += 1;
    const top = pixels.filter((level, at) => at % 4 !== 3 && level === 255).length;
    clipped = Math.max(clipped, top / (pixels.length * 0.75));
    return (channel, from, to) =>
      mean(
        pixels.filter((_, at) => {
          const across = (Math.floor(at / 4) % WIDTH) / WIDTH;
          return at % 4 === channel && across >= from && across < to;
        }),
      );
  };
  // The road runs north, so a sun in the west is on the rider's left.
  const [west, east] = [270, 90].map((bearingDegrees) => {
    golden.bearingDegrees = bearingDegrees;
    const road = pictured(above);
    const sky = pictured(shotOf([0, -3, 1.6], [0, -30, 30]));
    return {
      left: road(1, 0.28, 0.46),
      right: road(1, 0.54, 0.72),
      warmth: sky(0, 0, 1) / sky(2, 0, 1),
    };
  }) as [Side, Side];
  const world = drawnWorldOf(view);
  const trees = sceneryDrawnOf(view);
  view.destroy();
  return {
    world,
    glErrors,
    trees,
    clipped,
    sunOnLeft: { left: west.left, right: west.right },
    sunOnRight: { left: east.left, right: east.right },
    skyWarmth: { toward: west.warmth, away: east.warmth },
  };
}

interface Side {
  readonly left: number;
  readonly right: number;
  readonly warmth: number;
}

const failed = (error: unknown): void => {
  window.__oylFilm = { errors: [String(error)] };
};
if (location.search === '?sun') {
  measureSun().then((sun) => {
    window.__oylFilm = { sun, errors: [] };
  }, failed);
} else {
  measure().then((measurement) => {
    window.__oylFilm = { measurement, errors: [] };
  }, failed);
}
