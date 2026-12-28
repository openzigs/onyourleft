// SPDX-License-Identifier: AGPL-3.0-or-later

/** The contact sheet of a finished tutorial, one frame a step, for looking it over — #5010. */

import type { Shape } from './tutorial-args';

/** How many frames are across the sheet, and how wide each is. */
const ACROSS = 4;
const FRAME_WIDTH = 640;

/** `ffmpeg`'s arguments to draw `frames` of `video` on one picture, `out`. */
export function sheetArgs(
  video: string,
  frames: readonly number[],
  shape: Shape,
  out: string,
): string[] {
  const across = Math.min(ACROSS, frames.length);
  const width = shape.width > shape.height ? FRAME_WIDTH : FRAME_WIDTH / 2;
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-i',
    video,
    '-vf',
    [
      `select='${frames.map((frame) => `eq(n,${String(frame)})`).join('+')}'`,
      `scale=${String(width)}:-2`,
      `tile=${String(across)}x${String(Math.ceil(frames.length / across))}:padding=8:margin=8`,
    ].join(','),
    '-frames:v',
    '1',
    '-q:v',
    '3',
    out,
  ];
}
