// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Render the REAL app to video, frame by frame — #3152, epic #3151.
 *
 * ## How
 *
 * The built app (`apps/web/capture/dist/app`, `vite build --mode capture`) is opened in the pinned
 * Chromium at an origin of its own, every file answered from disk by
 * `context.route` and every other request refused, as the demo's render
 * answers the demo (`tools/demo/render-video.ts`). Before the app's first
 * script runs, `capture-clock.ts` replaces the page's clocks. The capture then:
 *
 * 1. imports the synthetic route (`capture-args.ts` §`captureRouteGpx`)
 *    through the Routes page's own form, as a rider does, and sets the
 *    rider's weight on the Settings page, so W/kg has one to read;
 * 2. opens the game at `#/game?capture=<scene>` (`src/game/capture-scene.ts`):
 *    a simulated ride, with no trainer, room or recording, whose power,
 *    cadence and heart rate follow the scene's script;
 * 3. HOLDS the clocks, presses *Ride*, and runs animation frames at that one
 *    instant until the ride has drawn the REALISTIC world ({@link warmUp},
 *    #3175) — so the first counted frame is neither a blank one nor the
 *    stylised world the realistic one replaces, and no ride time has passed;
 * 4. for each frame, steps every clock by exactly `1000 / fps` ms, lets React
 *    commit, and takes `page.screenshot` — the WebGL world AND the full
 *    `HudPanel` over it — into `ffmpeg` (`tools/demo/render-video.ts`
 *    §`startEncoder`, the demo's encoder, with `capture-args.ts`
 *    §`captureMp4Args`).
 *
 * Each frame must draw the world exactly once (`window.__oylCapture.drawn`
 * moves by one), or the capture stops: a frame that drew nothing is a frame
 * of the video that is not the ride at its time. #3175: and in the realistic
 * world ({@link frameProblem}), which the profile asked for before the app
 * loaded (`capture-device.ts`).
 */

import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, type Locator, type Page } from '@playwright/test';
import type { KitColour, RiderBody } from '@onyourleft/store';
import { loadEnv } from 'vite';

import { LAUNCH_ARGS } from '../../playwright.config';
import { readBasemapConfig } from '../../src/map/basemap';
import {
  CAPTURE_SCENES,
  type CaptureEvent,
  type CaptureSetup,
  type CaptureSnapshot,
} from '../../src/game/capture-scene';
import type { RideLook } from '../../src/game/ride-sky';
import { encodeInto, encoders, startEncoder, type Encoder } from '../demo/render-video';
import { hasEncoder } from '../demo/video';
import {
  CAPTURE_DATE_MS,
  CAPTURE_RIDER_KILOGRAMS,
  captureFrames,
  captureHash,
  captureMp4Args,
  captureName,
  captureRideName,
  captureRouteGpx,
  type CaptureRequest,
} from './capture-args';
import { CAPTURE_BUILD_MODE } from './capture-stays-out';
import { installCaptureClock, type CaptureClockControl } from './capture-clock';
import { captureStorageState, type CaptureRideScreen } from './capture-device';

declare global {
  interface Window {
    __oylCapture?: CaptureSnapshot;
    __oylCaptureClock?: CaptureClockControl;
  }
}

/**
 * The origin the built app is answered at. Never resolved: `context.route`
 * answers it. Under `localhost`, so the page is a secure context, as the
 * app on `https:` is.
 */
export const CAPTURE_ORIGIN = 'http://app.localhost';

/**
 * How long the ride may take to draw its first frame in the realistic world
 * before the capture gives up: the realistic world's files are answered from
 * disk, and the view is prepared again once they are here (#2663).
 */
export const WARM_UP_LIMIT_MS = 120_000;

/**
 * Run the ride's warm-up frames — #3175: each at the instant of the press, so
 * no ride time passes, until one has drawn the world AND drawn it realistic.
 * None of them is in the video, so no frame of the stylised world the
 * realistic one replaces is ever written, and no swap is recorded.
 *
 * `frame` runs one animation frame and answers what the ride then published;
 * `wait` lets the page's own work (the world's files, the GPU's warm-up)
 * move between frames. Answers the snapshot that ended the warm-up; throws
 * once `limitMs` has passed by `now` without one.
 */
export async function warmUp(
  frame: () => Promise<CaptureSnapshot | undefined>,
  wait: () => Promise<void>,
  now: () => number,
  limitMs: number = WARM_UP_LIMIT_MS,
): Promise<CaptureSnapshot> {
  const startedAt = now();
  for (;;) {
    const snapshot = await frame();
    if (snapshot !== undefined && snapshot.drawn > 0 && snapshot.world === 'realistic') {
      return snapshot;
    }
    if (now() - startedAt > limitMs) {
      throw new Error(
        snapshot === undefined || snapshot.drawn === 0
          ? 'capture: the ride never drew its first frame'
          : 'capture: the realistic world did not arrive within the warm-up',
      );
    }
    await wait();
  }
}

/**
 * Why counted frame `frame` may not go in the video, or `undefined` — #3152,
 * #3175: its step ran `ran` animation frames, which must be one, and drew the
 * world once since `drawnBefore`, in the realistic world.
 */
export function frameProblem(
  frame: number,
  ran: number,
  drawnBefore: number,
  snapshot: CaptureSnapshot | undefined,
): string | undefined {
  const drawn = snapshot?.drawn ?? 0;
  if (ran !== 1 || drawn !== drawnBefore + 1) {
    return (
      `capture: frame ${String(frame)} ran ${String(ran)} animation frames ` +
      `and drew the world ${String(drawn - drawnBefore)} times, not once`
    );
  }
  if (snapshot?.world !== 'realistic') {
    return `capture: frame ${String(frame)} was drawn in the stylised world, not the realistic one`;
  }
  return undefined;
}

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain',
};

/**
 * The file under `dist` a request for `pathname` is answered with, or
 * `undefined` for a 404: a path that leaves `dist`, names no file, or carries
 * a malformed escape, which `decodeURIComponent` throws on.
 */
export function servedFile(dist: string, pathname: string): string | undefined {
  let path: string;
  try {
    path = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
  } catch {
    return undefined;
  }
  const file = resolve(dist, path);
  if (!file.startsWith(dist + sep) || !existsSync(file) || !statSync(file).isFile()) {
    return undefined;
  }
  return file;
}

/**
 * #3154: what a local archive answers a `Range: bytes=<first>-<last>` request
 * with: the bytes, from disk, as the archive's host would send them — a range
 * that runs past the end cut at it, as RFC 9110 §14.1.2 has it (the reader
 * asks for 16 KiB of header whatever the file's size) — and a 416 for a range
 * that is not one or starts past the end.
 */
export function archiveRange(
  file: string,
  range: string | undefined,
):
  | { readonly status: 206; readonly headers: Record<string, string>; readonly body: Buffer }
  | { readonly status: 416; readonly headers: Record<string, string>; readonly body: Buffer } {
  const size = statSync(file).size;
  const asked = /^bytes=(\d+)-(\d+)$/u.exec(range ?? '');
  const first = Number(asked?.[1]);
  const last = Math.min(Number(asked?.[2]), size - 1);
  if (asked === null || first > last) {
    return {
      status: 416,
      headers: { 'content-range': `bytes */${String(size)}` },
      body: Buffer.alloc(0),
    };
  }
  const body = Buffer.alloc(last - first + 1);
  const handle = openSync(file, 'r');
  try {
    readSync(handle, body, 0, body.length, first);
  } finally {
    closeSync(handle);
  }
  return {
    status: 206,
    headers: {
      'content-range': `bytes ${String(first)}-${String(last)}/${String(size)}`,
      'content-length': String(body.length),
      'accept-ranges': 'bytes',
      // The app's origin is not the archive's: the read is a CORS one.
      'access-control-allow-origin': '*',
      'access-control-expose-headers': 'content-range, content-length',
    },
    body,
  };
}

/**
 * #3154: the capture's request log: every request the page made, and how it
 * was answered — the app's files and the archive's blocks from this machine,
 * everything else refused in the browser — so none left it.
 */
export interface CaptureRequests {
  /** Requests for the app's own files, answered from the built app. */
  readonly app: number;
  /** Range requests for the basemap archive, answered from the local copy. */
  readonly archive: number;
  /** Every other request, by origin and path (never a query) and count: refused, never sent. */
  readonly refused: Readonly<Record<string, number>>;
}

/** What a capture needs beyond the request. */
export interface CaptureOptions {
  /** The built app: `apps/web/capture/dist/app` (#3153). */
  readonly dist: string;
  /** Where the video goes. */
  readonly out: string;
  /** `ffmpeg`, unless another is named. */
  readonly ffmpeg?: string | undefined;
  /** Told after each frame is written, for a progress line. */
  readonly onFrame?: ((frame: number, of: number) => void) | undefined;
  /**
   * #3156: the encoder the frames are written into, shared by every scene of
   * a script so the whole video is one file. The capture neither starts nor
   * ends it, and {@link CaptureResult.mp4} is {@link mp4}. Absent, the capture
   * encodes its own video, {@link captureName}.
   */
  readonly encoder?: { readonly into: Encoder; readonly mp4: string } | undefined;
  /**
   * #3156: how many of the ride's first frames are stepped and drawn but not
   * written, so a scene can open part-way into its ride. Every frame is still
   * checked to draw the world once.
   */
  readonly skipFrames?: number | undefined;
  /**
   * #3156: called before each written frame is taken, with the page and the
   * ride's second on it: where a script draws its captions and callouts over
   * the app, in the page, so they are in the frame's own pixels.
   */
  readonly beforeShot?: ((page: Page, second: number) => Promise<void>) | undefined;
}

/** What a capture wrote and saw. */
export interface CaptureResult {
  readonly mp4: string;
  /**
   * #3153: the ride's event log on the last frame, written beside the video
   * as JSON ({@link captureEventsName}): two captures of a scene are the same
   * ride when their logs are equal.
   */
  readonly events: string;
  readonly frames: number;
  /** The ride on the last frame, as the page reported it. */
  readonly last: CaptureSnapshot;
  /** Origins the page asked for and was refused. */
  readonly refused: readonly string[];
  /** #3154: the request log, written beside the video ({@link captureRequestsName}). */
  readonly requests: string;
}

/** #3154: the request log's file name, beside the video's. */
export function captureRequestsName(request: CaptureRequest): string {
  return captureName(request).replace(/\.mp4$/u, '.requests.json');
}

/** Import the capture's synthetic route through the Routes page's form. */
export async function importRoute(page: Page): Promise<void> {
  await page.goto(`${CAPTURE_ORIGIN}/#/routes`);
  await page.locator('main #route-file').setInputFiles({
    name: 'capture-loop.gpx',
    mimeType: 'application/gpx+xml',
    buffer: Buffer.from(captureRouteGpx()),
  });
  await page.getByRole('button', { name: 'Import route' }).click();
  await page.locator('main [role=status]').first().waitFor();
}

/**
 * Set the rider's weight through the Settings page's own form, so the HUD's
 * W/kg reads as it does for a rider who has set one — and the physics rides
 * that weight, as it does for them. The page's own group is named, because on
 * a phone (#5009) Settings opens on its list of them.
 */
export async function setRiderWeight(page: Page): Promise<void> {
  await page.goto(`${CAPTURE_ORIGIN}/#/settings/selected/you`);
  await page
    .getByRole('textbox', { name: 'Your weight (kg)' })
    .fill(String(CAPTURE_RIDER_KILOGRAMS));
  await page.getByRole('button', { name: 'Save weight' }).click();
  await page.getByText('Saved. The trainer game now rides you at this weight.').waitFor();
}

/** #4937: choose the rider through Settings' own forms, one press each. */
async function setRider(page: Page, rider: { body: RiderBody; kit: KitColour }): Promise<void> {
  for (const [id, saved] of [
    [`oyl-rider-body-${rider.body}`, 'Saved. This is your rider from your next ride'],
    [`oyl-kit-${rider.kit}`, 'Saved. You ride in this colour from your next ride.'],
  ] as const) {
    await page.locator(`#${id}`).click();
    await page.getByText(saved).waitFor();
  }
}

/** #4937: join the scene's scripted room from the room panel, as a rider given a code does. */
async function joinRoom(page: Page): Promise<void> {
  await page.getByRole('textbox', { name: 'Room code' }).fill('CAPTURE');
  await page.getByRole('button', { name: 'Join the room' }).click();
  await page.getByRole('button', { name: RIDE_IN_THE_ROOM }).waitFor();
}

const RIDE_IN_THE_ROOM = 'Ride in the room';

/** #4937: press `setup`'s key once in its control, which must then read something else. */
export async function pressSetup(page: Page, setup: CaptureSetup): Promise<void> {
  const control = page.getByLabel(setup.label, { exact: true });
  const before = await control.inputValue();
  await control.press(setup.key);
  await page.evaluate(() => window.__oylCaptureClock?.settled());
  if ((await control.inputValue()) === before) {
    throw new Error(`capture: ${setup.key} did not move “${setup.label}” from ${before}`);
  }
}

/** #3153: the event log's file name, beside the video's. */
export function captureEventsName(request: CaptureRequest): string {
  return captureName(request).replace(/\.mp4$/u, '.events.json');
}

/**
 * #3153: what the event log holds: the scene, the video's frames, and every
 * event of the ride on the last, each stamped with the frames that had drawn
 * the world when it happened (the frame drawn before the first counted one
 * is the first of those: `render-capture.ts` step 3).
 */
export function captureEventsFile(
  request: CaptureRequest,
  last: CaptureSnapshot,
): {
  readonly scene: string;
  readonly fps: number;
  readonly frames: number;
  readonly events: readonly CaptureEvent[];
} {
  return {
    scene: request.scene,
    fps: request.fps,
    frames: captureFrames(request),
    events: last.events ?? [],
  };
}

/** `apps/web`, where `vite build --mode capture` reads its `.env` files from. */
const WEB_ROOT = fileURLToPath(new URL('../..', import.meta.url));

/**
 * The basemap archive URL the capture build was made with: read as the build
 * reads it (`loadEnv`, over the `.env`, `.env.local`, `.env.capture` and
 * `.env.capture.local` files of `webRoot` and then `process.env`), so a URL set
 * in an `.env` file is the one answered, not only one in the environment.
 */
export function captureArchiveUrl(webRoot: string): string | undefined {
  const env = loadEnv(CAPTURE_BUILD_MODE, webRoot, 'VITE_');
  return readBasemapConfig({ VITE_BASEMAP_PMTILES_URL: env['VITE_BASEMAP_PMTILES_URL'] })
    ?.archiveUrl;
}

/**
 * #4937: why a ride whose realistic world is drawn may not be filmed, or
 * `undefined`: it was given an archive and has read `blocks` of it, none. The
 * app then drew it with no map, and says no word of that. It is what an app
 * built with one basemap URL and rendered with another comes to: every block
 * is asked for where nobody answers.
 */
export function archiveProblem(request: CaptureRequest, blocks: number): string | undefined {
  return request.archive === undefined || blocks > 0
    ? undefined
    : 'capture: nothing was read from --archive, so the ride has no map: ' +
        'VITE_BASEMAP_PMTILES_URL must be what the app was built with';
}

/** What {@link withCaptureRide} needs beyond the request. */
export interface CaptureRideOptions {
  readonly dist: string;
  /** Chromium's arguments; the gate's own ({@link LAUNCH_ARGS}) where absent. */
  readonly launchArgs?: readonly string[] | undefined;
  /**
   * #4937: how many of the video's pixels are one of the page's, 1 where
   * absent: at 2 a 3840 × 2160 video has the ride screen of a 1920 × 1080 one,
   * with twice the detail each way.
   */
  readonly pixelRatio?: number | undefined;
  /** #4937: a script the page runs before the app's own, as source text. */
  readonly before?: string | undefined;
  /** #4937: who the rider is, chosen in Settings. Absent, whoever the app draws for one who never chose. */
  readonly rider?: { readonly body: RiderBody; readonly kit: KitColour } | undefined;
  /** #4937: the light and weather the ride is in. Absent, a clear day. */
  readonly sky?: RideLook | undefined;
  /** #5011: what the rider chose for the ride screen. Absent, the whole HUD. @see captureDeviceSettings */
  readonly screen?: CaptureRideScreen | undefined;
  /** #5009: a page that is touched, not clicked. Absent, it is not. */
  readonly touch?: boolean | undefined;
  /** #5009: a device that asks for less motion, so a menu's change is a cut. Absent, it does not. */
  readonly lessMotion?: boolean | undefined;
  /** #4962: the day and time the page's clock is held at, and so its season: absent, {@link CAPTURE_DATE_MS}. */
  readonly dateMs?: number | undefined;
}

/** The picker, on what a capture is about to ride, its clocks held. */
export interface CapturePicker {
  readonly page: Page;
  /** What `request`'s scene has the rider set here, still to be set. */
  readonly setup: CaptureSetup | undefined;
  readonly requests: CaptureRequests;
  readonly refused: ReadonlySet<string>;
}

/** A capture's ride, its clocks held at the press and its realistic world drawn. */
export interface CaptureRide {
  readonly page: Page;
  /** What the ride's last uncounted frame said. */
  readonly warm: CaptureSnapshot;
  readonly requests: CaptureRequests;
  /** Origins the page asked for and was refused. */
  readonly refused: ReadonlySet<string>;
}

/** A page of the built app, its clocks replaced and nothing yet opened in it. */
export interface CapturePage {
  readonly page: Page;
  readonly requests: CaptureRequests;
  /** Origins the page asked for and was refused. */
  readonly refused: ReadonlySet<string>;
}

/**
 * Hand `use` a page the built app can be opened in, `request`'s size: every
 * file answered from disk, every other request refused, the page's clocks
 * replaced and the device's choices written. The browser is closed after it.
 */
export async function withCapturePage<T>(
  request: Pick<CaptureRequest, 'width' | 'height' | 'archive'>,
  options: CaptureRideOptions,
  use: (page: CapturePage) => Promise<T>,
): Promise<T> {
  const dist = resolve(options.dist);
  if (!existsSync(join(dist, 'index.html'))) {
    throw new Error(`no built app at ${dist}: run vite build --mode capture first`);
  }
  const pixelRatio = options.pixelRatio ?? 1;
  const browser = await chromium.launch({ args: [...(options.launchArgs ?? LAUNCH_ARGS)] });
  try {
    const context = await browser.newContext({
      viewport: { width: request.width / pixelRatio, height: request.height / pixelRatio },
      deviceScaleFactor: pixelRatio,
      colorScheme: 'dark',
      reducedMotion: options.lessMotion === true ? 'reduce' : 'no-preference',
      hasTouch: options.touch === true,
      // The HUD's clock and the ride's season, read in this zone at {@link CAPTURE_DATE_MS}.
      timezoneId: 'UTC',
      // The offline worker would answer the app's files from its own cache,
      // round `context.route`.
      serviceWorkers: 'block',
      // #3175: the device's choices, written before the app's first page:
      // the realistic world, and the whole HUD. @see captureDeviceSettings
      storageState: captureStorageState(CAPTURE_ORIGIN, options.sky, options.screen),
    });
    const refused = new Set<string>();
    const log = { app: 0, archive: 0, refused: {} as Record<string, number> };
    // #3154: the archive a free ride's blocks are read from, answered from the
    // local copy — the URL the capture build was made with (`map/basemap.ts`).
    const archiveUrl = request.archive === undefined ? undefined : captureArchiveUrl(WEB_ROOT);
    await context.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (request.archive !== undefined && url.toString() === archiveUrl) {
        log.archive += 1;
        return route.fulfill(archiveRange(request.archive, route.request().headers()['range']));
      }
      if (url.origin !== CAPTURE_ORIGIN) {
        refused.add(url.origin);
        const asked = `${url.origin}${url.pathname}`;
        log.refused[asked] = (log.refused[asked] ?? 0) + 1;
        return route.abort();
      }
      log.app += 1;
      const file = servedFile(dist, url.pathname);
      if (file === undefined) return route.fulfill({ status: 404, body: '' });
      return route.fulfill({
        status: 200,
        contentType: TYPES[extname(file)] ?? 'application/octet-stream',
        body: readFileSync(file),
      });
    });
    // As source text, called on the page's own window: Playwright sends a
    // function's text, and this one names nothing outside itself.
    await context.addInitScript({
      content: `(${installCaptureClock.toString()})(window);`,
    });
    if (options.before !== undefined) await context.addInitScript({ content: options.before });
    const page = await context.newPage();
    return await use({ page, requests: log, refused });
  } finally {
    await browser.close();
  }
}

/**
 * Open the built app on the picker with what `request`'s scene rides chosen, and
 * hand `use` the page with its clocks held; the browser is closed after it.
 */
export async function withCapturePicker<T>(
  request: CaptureRequest,
  options: CaptureRideOptions,
  use: (picker: CapturePicker) => Promise<T>,
): Promise<T> {
  return withCapturePage(request, options, async ({ page, requests, refused }) => {
    await importRoute(page);
    await setRiderWeight(page);
    if (options.rider !== undefined) await setRider(page, options.rider);

    await page.goto(`${CAPTURE_ORIGIN}/${captureHash(request.scene, request.start)}`);
    await rideButton(page, request).waitFor();
    const scene = CAPTURE_SCENES[request.scene];
    if (scene?.room !== undefined) await joinRoom(page);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    await page.evaluate((dateMs) => {
      window.__oylCaptureClock?.hold(dateMs);
    }, options.dateMs ?? CAPTURE_DATE_MS);
    return await use({ page, setup: scene?.setup, requests, refused });
  });
}

/** The button that starts `request`'s ride, of the ones on the picker. */
function rideButton(page: Page, request: CaptureRequest): Locator {
  return page.getByRole('button', { name: `Ride ${captureRideName(request.scene)}` });
}

/**
 * Open the built app, choose what `request`'s scene rides, set what it has the
 * rider set, press *Ride*, and hand `use` the ride with its clocks held.
 */
export async function withCaptureRide<T>(
  request: CaptureRequest,
  options: CaptureRideOptions,
  use: (ride: CaptureRide) => Promise<T>,
): Promise<T> {
  return withCapturePicker(request, options, async ({ page, setup, requests, refused }) => {
    for (let press = 0; press < (setup?.times ?? 0); press += 1) {
      await pressSetup(page, setup as CaptureSetup);
    }
    const inRoom = CAPTURE_SCENES[request.scene]?.room !== undefined;
    await (
      inRoom ? page.getByRole('button', { name: RIDE_IN_THE_ROOM }) : rideButton(page, request)
    ).click();

    // The ride's first frames, all at the instant of the press, until one
    // has drawn the realistic world: none of them is in the video.
    const warm = await warmUp(
      () =>
        page.evaluate(async () => {
          const clock = window.__oylCaptureClock;
          clock?.frame();
          await clock?.settled();
          return window.__oylCapture;
        }),
      () => page.waitForTimeout(50),
      () => Date.now(),
    );

    const problem = archiveProblem(request, requests.archive);
    if (problem !== undefined) throw new Error(problem);
    return use({ page, warm, requests, refused });
  });
}

/** Capture `request` from the built app; resolves once the video is written and closed. */
export async function renderCapture(
  request: CaptureRequest,
  options: CaptureOptions,
): Promise<CaptureResult> {
  const ffmpeg = options.ffmpeg ?? 'ffmpeg';
  if (!hasEncoder(encoders(ffmpeg), 'libx264')) {
    throw new Error('capture: this ffmpeg has no libx264, which the H.264 output needs');
  }
  mkdirSync(options.out, { recursive: true });
  const mp4 = options.encoder?.mp4 ?? join(options.out, captureName(request));
  const skip = options.skipFrames ?? 0;
  return withCaptureRide(request, options, async ({ page, warm, requests: log, refused }) => {
    const encoder = options.encoder?.into ?? startEncoder(ffmpeg, captureMp4Args(request.fps, mp4));
    const stepMs = 1000 / request.fps;
    const frames = captureFrames(request);
    let last = undefined as CaptureSnapshot | undefined;
    let drawnBefore = warm.drawn;
    const draw = async (): Promise<void> => {
      for (let frame = 1; frame <= frames; frame += 1) {
        const stepped = await page.evaluate(async (ms) => {
          const clock = window.__oylCaptureClock;
          const ran = clock?.step(ms) ?? 0;
          await clock?.settled();
          return { ran, snapshot: window.__oylCapture };
        }, stepMs);
        const problem = frameProblem(frame, stepped.ran, drawnBefore, stepped.snapshot);
        if (problem !== undefined) throw new Error(problem);
        drawnBefore = stepped.snapshot?.drawn ?? 0;
        last = stepped.snapshot;
        if (frame <= skip) continue;
        await options.beforeShot?.(page, frame / request.fps);
        await encoder.write(
          await page.screenshot({ type: 'png', animations: 'disabled', caret: 'hide' }),
        );
        options.onFrame?.(frame - skip, frames - skip);
      }
    };
    await (options.encoder === undefined ? encodeInto(encoder, draw) : draw());
    if (last === undefined) throw new Error('capture: no frame was captured');
    const events = join(options.out, captureEventsName(request));
    writeFileSync(events, `${JSON.stringify(captureEventsFile(request, last), null, 2)}\n`);
    const requests = join(options.out, captureRequestsName(request));
    writeFileSync(requests, `${JSON.stringify(log, null, 2)}\n`);
    return { mp4, events, requests, frames: frames - skip, last, refused: [...refused] };
  });
}
