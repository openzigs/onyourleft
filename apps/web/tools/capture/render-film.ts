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
 * - a **feature scene** is the page, ride screen and all, and stops if a panel is missing.
 *
 * Until the shot opens the ride is stepped and drawn a frame at a time, and
 * nothing is written. It stops, as a capture does, on a frame that did not draw
 * the realistic world exactly once a moment, and on a camera that is in the
 * ground, a building, a rider or a plant.
 *
 * ⚠️ On a Mac it is drawn by the machine's GPU, where the captures are drawn by
 * Chromium's software one: a film frame is 64 draws, not one. Two renders on
 * one machine are the same frames; two machines' may differ in the last bits.
 */

import { mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';

import type { Page } from '@playwright/test';

import { LAUNCH_ARGS } from '../../playwright.config';
import { CAPTURE_SHOT_KEY, type CaptureFilmTarget } from '../../src/game/capture-film';
import { CAPTURE_SCENES, type CaptureSnapshot } from '../../src/game/capture-scene';
import { encoders, startEncoder } from '../demo/render-video';
import { hasEncoder } from '../demo/video';
import {
  filmName,
  filmPixelRatio,
  filmRide,
  masterArgs,
  shutterTimes,
  type FilmRequest,
} from './film-args';
import { panelsMissing } from './panels-missing';
import { frameProblem, withCaptureRide } from './render-capture';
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
 * Why a moment may not go in the film, or `undefined`: what
 * `render-capture.ts` §`frameProblem` asks of every frame, and that a film
 * camera drew it from a place a camera can be.
 */
export function filmProblem(
  frame: number,
  ran: number,
  drawnBefore: number,
  snapshot: CaptureSnapshot | undefined,
): string | undefined {
  const problem = frameProblem(frame, ran, drawnBefore, snapshot);
  if (problem !== undefined) return problem;
  const film = snapshot?.film;
  const at = `film: frame ${String(frame)}: `;
  if (film === undefined) return `${at}no film camera drew it`;
  if (film.fault !== undefined) return at + film.fault;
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
  // The camera's whole path, however little of it is rendered.
  const shot = JSON.stringify({ ...camera, from, seconds: scene.seconds });
  const ride = {
    dist: options.dist,
    launchArgs: filmLaunchArgs(process.platform),
    pixelRatio: filmPixelRatio(request.width),
    before:
      camera === undefined ? undefined : `window[${JSON.stringify(CAPTURE_SHOT_KEY)}] = ${shot};`,
  };
  return withCaptureRide(filmRide(request, scene), ride, async ({ page, warm }) => {
    let drawn = warm.drawn;
    /** One step of the ride, checked by `check`. */
    const move = async (
      toMs: number,
      frame: number,
      check: typeof frameProblem,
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
      last = await move((1000 * before) / request.fps, before, frameProblem);
    }
    const opened = last.distance;
    const want = scenePanels(CAPTURE_SCENES[scene.capture] as never).map((name) => ({
      name,
      ...(CALLOUT_PANELS[name] as { readonly selector: string; readonly label?: string }),
    }));
    const encoder = startEncoder(
      ffmpeg,
      masterArgs(request, camera === undefined ? 'png' : 'film', partial),
    );
    const startedAt = Date.now();
    try {
      for (let frame = 0; frame < frames; frame += 1) {
        if (camera === undefined) {
          last = await move(1000 * (from + frame / request.fps), frame, frameProblem);
          const missing = await page.evaluate(panelsMissing, want);
          if (missing.length > 0) {
            throw new Error(
              `film: frame ${String(frame)}: the ride screen is missing ${missing.join(', ')}`,
            );
          }
          await encoder.write(
            await page.screenshot({ type: 'png', animations: 'disabled', caret: 'hide' }),
          );
        } else {
          const draws = request.lensDraws;
          const of = draws * request.moments;
          const times = shutterTimes(from, frame, request.fps, request.moments);
          for (const [moment, time] of times.entries()) {
            last = await move(time, frame, filmProblem, { first: moment * draws, draws, of });
          }
          await encoder.write(await negative(page, request.width * request.height * 6));
        }
        options.onFrame?.(frame + 1, frames);
      }
    } finally {
      await encoder.end();
    }
    renameSync(partial, master);
    return {
      master,
      frames,
      secondsPerSecond: (Date.now() - startedAt) / 1000 / request.seconds,
      along: [opened, last.distance],
    };
  });
}
