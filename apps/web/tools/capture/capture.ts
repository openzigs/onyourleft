// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `capture` — render the real app to video, frame by frame. #3152.
 *
 * ```sh
 * pnpm --filter @onyourleft/web run capture -- --scene route-hud --seconds 20
 * ```
 *
 * builds the app into `capture/dist/app`, then writes
 * `capture/dist/route-hud-1920x1080-60fps.mp4`: H.264 High, 4:2:0, 60 fps,
 * and beside it the ride's event log, `….events.json` (#3153). `--fps`, `--size` and `--out <dir>` change it.
 * `render-capture.ts` says how; `docs/demo-video.md` §"Capture mode" says why.
 *
 * #3156: `-- --script youtube` renders a whole scene script instead
 * (`render-script.ts`): every scene into one MP4, with the captions and HUD
 * callouts drawn in the frames, and beside it an `.srt` of every caption and
 * the chapter list for the description. #3223: `--music aurora-ride` mixes
 * the app's own CC0 menu loop under it, and a description draft credits it.
 *
 * #4937: `-- --shot park-beside --archive <map>` renders one shot of the demo
 * film (`scripts/film.ts`) to a ProRes 422 HQ master at 3840×2160.
 *
 * Needs `ffmpeg` with `libx264` on the PATH and the pinned Chromium
 * (`playwright install chromium`). Neither is shipped.
 */

import { fileURLToPath } from 'node:url';

import { captureName, parseCaptureArgs, parseScriptArgs } from './capture-args';
import { parseFilmArgs } from './film-args';
import { renderCapture } from './render-capture';
import { renderFilm } from './render-film';
import { renderScript } from './render-script';

// #3153: the capture build's own directory (`vite.config.ts`), never `dist`.
const DIST = fileURLToPath(new URL('../../capture/dist/app', import.meta.url));
const OUT = fileURLToPath(new URL('../../capture/dist', import.meta.url));

const argv = process.argv.slice(2);
// #4937: a shot of the demo film, to a master for the editor.
if (argv.includes('--shot')) {
  const asked = parseFilmArgs(argv);
  if (!asked.ok) {
    console.error(asked.message);
    process.exit(2);
  }
  const film = await renderFilm(asked.request, {
    dist: DIST,
    out: asked.request.out ?? OUT,
    onFrame: (frame, of) => {
      if (frame % asked.request.fps === 0 || frame === of) {
        console.log(`film: ${asked.request.shot} ${String(frame)}/${String(of)} frames`);
      }
    },
  });
  console.log(`film: ${film.master}`);
  console.log(
    `film: ${String(film.frames)} frames, ${film.secondsPerSecond.toFixed(1)} s of rendering a ` +
      `second of film; the rider went from ${film.along.map((at) => at.toFixed(0)).join(' to ')} m`,
  );
  // Under a ten-thousandth is a lamp's bulb.
  if (film.clipped >= 0.0001) {
    console.log(
      `film: up to ${(100 * film.clipped).toFixed(2)} % of a frame is at the top of the master’s ` +
        'range; `stops` on the shot’s camera brings it down',
    );
  }
  if (asked.request.archive !== undefined) {
    console.log(
      'film: this shot is drawn from map data and has no ride screen to credit it: the film ' +
        'must show © OpenStreetMap contributors',
    );
  }
  process.exit(0);
}
if (argv.includes('--script')) {
  const asked = parseScriptArgs(argv);
  if (!asked.ok) {
    console.error(asked.message);
    process.exit(2);
  }
  let last = '';
  const video = await renderScript(asked.request, {
    dist: DIST,
    out: asked.request.out ?? OUT,
    onFrame: (scene, frame, of) => {
      if (scene !== last || frame === of) {
        last = scene;
        console.log(`capture: scene ${scene}, ${String(frame)}/${String(of)} frames`);
      }
    },
  });
  console.log(`capture: ${video.mp4}`);
  console.log(`capture: ${video.srt}`);
  console.log(`capture: ${video.chapters}`);
  console.log(`capture: ${video.description}`);
  console.log(`capture: ${String(video.frames)} frames`);
  process.exit(0);
}
const parsed = parseCaptureArgs(argv);
if (!parsed.ok) {
  console.error(parsed.message);
  process.exit(2);
}
const { request } = parsed;
let shown = 0;
const result = await renderCapture(request, {
  dist: DIST,
  out: request.out ?? OUT,
  onFrame: (frame, of) => {
    const percent = Math.floor((frame / of) * 100);
    if (percent >= shown + 10 || frame === of) {
      shown = percent;
      console.log(`capture: ${captureName(request)} ${String(frame)}/${String(of)} frames`);
    }
  },
});
console.log(`capture: ${result.mp4}`);
console.log(`capture: ${result.events}`);
console.log(`capture: ${result.requests}`);
console.log(
  `capture: ${String(result.frames)} frames; the ride was ${result.last.distance.toFixed(1)} m ` +
    `in at ${result.last.elapsed.toFixed(2)} s on the last`,
);
if (result.refused.length > 0) {
  console.log(`capture: the page asked other origins, refused: ${result.refused.join(', ')}`);
}
