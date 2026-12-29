// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `tutorial` — one finished video from one script — #5009, epic #5008.
 *
 * ```sh
 * OYL_VOICE_HOME=<dir> OYL_FOOTAGE_HOME=<dir> pnpm --filter @onyourleft/web run tutorial -- --script connect
 * ```
 *
 * builds the app into `capture/dist/app`, films the script in it, and writes
 * the video with its voice and captions, an `.srt`, the transcript, the
 * chapters, what app it was made from and a contact sheet to
 * `capture/dist/tutorials`.
 * `--shape phone` films it on an upright phone. `docs/demo-video.md`
 * §"Tutorials" says how to write a script and where the voice and the host come
 * from; a script that does not show the host needs no `OYL_FOOTAGE_HOME`.
 *
 * Nothing is played aloud.
 */

import { fileURLToPath } from 'node:url';

import { filmFootage, FOOTAGE_HOME } from './footage';
import { filmVoice, VOICE_HOME } from './narration';
import { renderTutorial } from './render-tutorial';
import { parseTutorialArgs } from './tutorial-args';

const DIST = fileURLToPath(new URL('../../../capture/dist/app', import.meta.url));
const OUT = fileURLToPath(new URL('../../../capture/dist/tutorials', import.meta.url));

const asked = parseTutorialArgs(process.argv.slice(2));
if (!asked.ok) {
  console.error(asked.message);
  process.exit(2);
}
const { seconds, ...files } = await renderTutorial(asked.script, asked.request, {
  dist: DIST,
  out: asked.out ?? OUT,
  speak: filmVoice(process.env[VOICE_HOME]),
  footage: filmFootage(process.env[FOOTAGE_HOME]),
  onFrame: (frame, of) => {
    if (frame % (asked.request.fps * 5) === 0 || frame === of) {
      console.log(`tutorial: ${String(frame)}/${String(of)} frames`);
    }
  },
});
for (const file of Object.values(files)) console.log(`tutorial: ${file}`);
console.log(`tutorial: ${String(seconds)} seconds`);
