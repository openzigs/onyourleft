// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Render one shot of the demo film to a master — #4937, epic #4717.
 *
 * The ride is `render-capture.ts`'s: the built app, its clocks held, the
 * realistic world drawn before the first step. What differs is what is taken
 * from it (`scripts/film.ts` says which a shot is):
 *
 * - a **film shot** is drawn by a camera of its own (`capture-film.ts`), and
 *   each frame is many draws averaged as light (`three-renderer.ts`
 *   §`FilmGate`): {@link FilmRequest.moments} moments of the open shutter, the
 *   ride really moved on between them, each seen from
 *   {@link FilmRequest.lensDraws} places on the lens. It is read off the GPU
 *   at sixteen bits a channel, so the ride screen, which is the page's, is
 *   never in it;
 * - a **feature scene** is the page, ride screen and all, and stops if a panel
 *   is missing; or the picker before the ride, with what the scene has the
 *   rider set there being set.
 *
 * Until the shot opens the ride is stepped and drawn a frame at a time, and
 * nothing is written. It stops, as a capture does, on a frame that did not draw
 * the realistic world exactly once a moment, on a rider who is not the film's
 * own, and on a camera that is in the ground, a building, a rider or a plant.
 *
 * ⚠️ On a Mac it is drawn by the machine's GPU, where the captures are drawn by
 * Chromium's software one: a film frame is 64 draws, not one. Two renders on
 * one machine are the same frames; two machines' may differ in the last bits.
 */

import { mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';

import type { Page } from '@playwright/test';

import { LAUNCH_ARGS } from '../../playwright.config';
import type { CaptureFilmTarget } from '../../src/game/capture-film';
import { CAPTURE_SCENES, type CaptureSnapshot } from '../../src/game/capture-scene';
import { encodeInto, encoders, startEncoder, type Encoder } from '../demo/render-video';
import { hasEncoder } from '../demo/video';
import {
  clippedShare,
  FILM_RIDER,
  filmName,
  filmRide,
  filmRideOptions,
  masterArgs,
  pressesBy,
  shutterTimes,
  type FilmRequest,
} from './film-args';
import { panelsMissing } from './panels-missing';
import { frameProblem, pressSetup, withCapturePicker, withCaptureRide } from './render-capture';
import { FILM_SHOTS, type FilmScene } from './scripts/film';
import { CALLOUT_PANELS, scenePanels } from './video-script';

/** What a film render needs beyond the request. */
export interface FilmOptions {
  readonly dist: string;
  readonly out: string;
  readonly ffmpeg?: string | undefined;
  readonly onFrame?: ((frame: number, of: number) => void) | undefined;
}

/** What a film render wrote, and how long it took. */
export interface FilmResult {
  readonly master: string;
  readonly frames: number;
  /** Seconds of rendering for each second of film, the run-up left out. */
  readonly secondsPerSecond: number;
  /** How far along the route the rider was as the shot opened and as it closed, metres. */
  readonly along: readonly [number, number];
  /** How a film shot was taken, as it opened and as it closed — #4971. Of a feature scene, nothing. */
  readonly taken: readonly NonNullable<CaptureSnapshot['film']>[];
  /**
   * The most of any film shot's frame that was as bright as the master can say.
   * Of a feature scene, which nobody grades, `undefined`: not measured. @see clippedShare
   */
  readonly clipped: number | undefined;
}

/**
 * Chromium's arguments for a film on `platform`: this machine's GPU on a Mac,
 * and the gate's own software drawing anywhere else.
 *
 * ⚠️ The last four are what makes a feature scene the same twice. Its ride
 * screen is drawn by the browser, not by us: left to the GPU and to its own
 * threads, the rounded corners of the panels came out a few levels different
 * from one run to the next (three runs, three pictures; with these, eight
 * runs and one).
 */
export function filmLaunchArgs(platform: string): readonly string[] {
  return platform === 'darwin'
    ? [
        '--use-angle=metal',
        '--enable-gpu',
        '--ignore-gpu-blocklist',
        '--disable-gpu-rasterization',
        '--run-all-compositor-stages-before-draw',
        '--disable-threaded-animation',
        '--disable-partial-raster',
      ]
    : LAUNCH_ARGS;
}

/**
 * Why a moment of any shot may not go in the film, or `undefined`: what
 * `render-capture.ts` §`frameProblem` asks of every frame, and that the rider
 * is the film's own.
 */
export function riderProblem(
  frame: number,
  ran: number,
  drawnBefore: number,
  snapshot: CaptureSnapshot | undefined,
): string | undefined {
  const problem = frameProblem(frame, ran, drawnBefore, snapshot);
  if (problem !== undefined) return problem;
  const rider = snapshot?.rider;
  return rider?.body === FILM_RIDER.body && rider.kit === FILM_RIDER.kit
    ? undefined
    : `film: frame ${String(frame)}: the rider is not the film’s own, the woman in the green kit`;
}

/** Why a film shot's moment may not: {@link riderProblem}, and that a film camera drew it from a place one can be. */
export function filmProblem(
  frame: number,
  ran: number,
  drawnBefore: number,
  snapshot: CaptureSnapshot | undefined,
): string | undefined {
  const problem = riderProblem(frame, ran, drawnBefore, snapshot);
  if (problem !== undefined) return problem;
  const film = snapshot?.film;
  const at = `film: frame ${String(frame)}: `;
  if (film === undefined) return `${at}no film camera drew it`;
  if (film.fault !== undefined) return at + film.fault;
  if (film.cut === undefined) return `${at}the view did not say what the camera is inside`;
  if (film.cut > 0) return `${at}the camera is inside a plant, a wall or a post`;
  return undefined;
}

/** In the page: move the clocks on, and say what the ride drew. */
async function moveOn(page: Page, toMs: number, exposure: Exposure): Promise<Moved> {
  return page.evaluate(
    async ([until, next]) => {
      const clock = window.__oylCaptureClock;
      (window as unknown as CaptureFilmTarget).__oylCaptureExposure = next ?? undefined;
      const ran = clock?.stepTo(until) ?? 0;
      await clock?.settled();
      return { ran, snapshot: window.__oylCapture };
    },
    [toMs, exposure ?? null] as const,
  );
}

type Exposure = CaptureFilmTarget['__oylCaptureExposure'];
interface Moved {
  readonly ran: number;
  readonly snapshot: CaptureSnapshot | undefined;
}

/** How much of a film frame is handed over at once: a string a browser and Node both take easily. */
const HANDED_BYTES = 12_000_000;

/** The film frame the page has just finished, as `rgb48le`. */
async function negative(page: Page, bytes: number): Promise<Buffer> {
  const length = await page.evaluate(() => {
    const target = window as unknown as CaptureFilmTarget & { oylNegative?: Uint8Array };
    target.oylNegative = target.__oylCaptureNegative?.();
    return target.oylNegative?.length ?? 0;
  });
  if (length !== bytes) {
    throw new Error(`film: a frame of ${String(length)} bytes, not ${String(bytes)}`);
  }
  const parts: Buffer[] = [];
  for (let from = 0; from < bytes; from += HANDED_BYTES) {
    const part = await page.evaluate(
      ([start, end]) => {
        const held = (window as unknown as { oylNegative: Uint8Array }).oylNegative;
        let text = '';
        for (let at = start; at < end; at += 0x6000) {
          text += btoa(String.fromCharCode(...held.subarray(at, Math.min(end, at + 0x6000))));
        }
        return text;
      },
      [from, Math.min(bytes, from + HANDED_BYTES)] as const,
    );
    parts.push(Buffer.from(part, 'base64'));
  }
  return Buffer.concat(parts);
}

/** The page as it stands: what a feature scene is made of. */
function picture(page: Page): Promise<Buffer> {
  return page.screenshot({ type: 'png', animations: 'disabled', caret: 'hide' });
}

/** Render `request`'s shot; resolves once its master is written and closed. */
export async function renderFilm(request: FilmRequest, options: FilmOptions): Promise<FilmResult> {
  const ffmpeg = options.ffmpeg ?? 'ffmpeg';
  if (!hasEncoder(encoders(ffmpeg), 'prores_ks')) {
    throw new Error('film: this ffmpeg has no prores_ks, which the master needs');
  }
  const scene = FILM_SHOTS[request.shot] as FilmScene;
  const { camera, from } = scene;
  const frames = request.seconds * request.fps;
  mkdirSync(options.out, { recursive: true });
  const master = join(options.out, filmName(request));
  // Renamed once it is whole, so a render that stops leaves the last good one.
  const partial = master.replace(/\.mov$/u, '.partial.mov');
  const ride = {
    ...filmRideOptions(request, scene),
    dist: options.dist,
    launchArgs: filmLaunchArgs(process.platform),
  };
  const encode = (from: 'png' | 'film'): Encoder =>
    startEncoder(ffmpeg, masterArgs(request, from, partial));
  const took = (startedAt: number): number => (Date.now() - startedAt) / 1000 / request.seconds;
  if (scene.picker === true) {
    return withCapturePicker(filmRide(request, scene), ride, async ({ page, setup }) => {
      if (setup === undefined) throw new Error(`film: ${scene.capture} sets nothing to film`);
      const control = page.getByLabel(setup.label, { exact: true });
      await control.focus();
      await control.evaluate((element) => {
        element.scrollIntoView({ block: 'center' });
      });
      const encoder = encode('png');
      const startedAt = Date.now();
      await encodeInto(encoder, async () => {
        let pressed = 0;
        for (let frame = 0; frame < frames; frame += 1) {
          await page.evaluate(async (ms) => {
            window.__oylCaptureClock?.step(ms);
            await window.__oylCaptureClock?.settled();
          }, 1000 / request.fps);
          // Of the whole shot, however little of it is rendered.
          const due = pressesBy(frame, scene.seconds * request.fps, setup.times);
          for (; pressed < due; pressed += 1) await pressSetup(page, setup);
          await encoder.write(await picture(page));
          options.onFrame?.(frame + 1, frames);
        }
      });
      renameSync(partial, master);
      return {
        master,
        frames,
        secondsPerSecond: took(startedAt),
        along: [0, 0],
        taken: [],
        clipped: undefined,
      };
    });
  }
  return withCaptureRide(filmRide(request, scene), ride, async ({ page, warm }) => {
    let drawn = warm.drawn;
    /** One step of the ride, checked by `check`. */
    const move = async (
      toMs: number,
      frame: number,
      check: typeof riderProblem,
      exposure?: Exposure,
    ): Promise<CaptureSnapshot> => {
      const { ran, snapshot } = await moveOn(page, toMs, exposure);
      const problem = check(frame, ran, drawn, snapshot);
      if (problem !== undefined) throw new Error(problem);
      drawn = snapshot?.drawn ?? 0;
      return snapshot as CaptureSnapshot;
    };
    // The run-up, a frame at a time, up to a frame before the shot opens.
    let last = warm;
    for (let before = 1; before < from * request.fps; before += 1) {
      last = await move((1000 * before) / request.fps, before, riderProblem);
    }
    const opened = last.distance;
    const want = scenePanels(CAPTURE_SCENES[scene.capture] as never).map((name) => ({
      name,
      ...(CALLOUT_PANELS[name] as { readonly selector: string; readonly label?: string }),
    }));
    let clipped: number | undefined;
    let opening: CaptureSnapshot['film'];
    const encoder = encode(camera === undefined ? 'png' : 'film');
    const startedAt = Date.now();
    await encodeInto(encoder, async () => {
      for (let frame = 0; frame < frames; frame += 1) {
        if (camera === undefined) {
          last = await move(1000 * (from + frame / request.fps), frame, riderProblem);
          const missing = await page.evaluate(panelsMissing, want);
          if (missing.length > 0) {
            throw new Error(
              `film: frame ${String(frame)}: the ride screen is missing ${missing.join(', ')}`,
            );
          }
          await encoder.write(await picture(page));
        } else {
          const draws = request.lensDraws;
          const of = draws * request.moments;
          const times = shutterTimes(from, frame, request.fps, request.moments);
          for (const [moment, time] of times.entries()) {
            last = await move(time, frame, filmProblem, { first: moment * draws, draws, of });
            opening ??= last.film;
          }
          const finished = await negative(page, request.width * request.height * 6);
          clipped = Math.max(clipped ?? 0, clippedShare(finished));
          await encoder.write(finished);
        }
        options.onFrame?.(frame + 1, frames);
      }
    });
    renameSync(partial, master);
    return {
      master,
      frames,
      secondsPerSecond: took(startedAt),
      along: [opened, last.distance],
      taken: opening === undefined || last.film === undefined ? [] : [opening, last.film],
      clipped,
    };
  });
}
