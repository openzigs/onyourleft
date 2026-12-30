// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The host, cut from the demo film's finished footage — #5010. The footage is
 * not in this repository and never will be (`docs/demo-video.md` §"The host"):
 * like the voice, it is read from a directory the tool is given, and only read.
 *
 * ⚠️ **The host's mouth was animated for the film's words.** A clip is used
 * only under words whose mouth shapes it already has: `hello` opens on *"Hi,
 * I'm Zigs."*, so a greeting says *"Hi, it's Zigs."* over it, begun as the
 * film's was ({@link CLIPS}), and the picture leaves her before the film's next
 * words.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Shape } from './tutorial-args';

/** The environment variable that says where the footage is: a directory of `.mov` files. */
export const FOOTAGE_HOME = 'OYL_FOOTAGE_HOME';

interface Clip {
  /** Its file in the footage's directory. */
  readonly file: string;
  /** The middle of what matters in it, across, as a share of its width. */
  readonly middle: number;
  /**
   * How much of its height is meant to be seen, and from where: the film is
   * shown 2.39 times as wide as it is high, and what is outside that was never
   * finished.
   */
  readonly top: number;
  readonly height: number;
  /**
   * #5011: the footage's own frames, the first and the last, that are shown there
   * and back for as long as the clip is up. Absent, it is shown from its start.
   */
  readonly swing?: readonly [number, number];
}

/**
 * The clips a card may show. `hello`: she turns, waves, and from 1.03 s to 2.1 s
 * says her name. `bye` (#5011): the one part of that wave in which her mouth is
 * closed, her hand going from one side to the other: nothing is said over it.
 */
export const CLIPS = {
  hello: { file: 'hello.mov', middle: 0.5, top: 0.1278, height: 0.7444 },
  bye: { file: 'hello.mov', middle: 0.5, top: 0.1278, height: 0.7444, swing: [40, 47] },
} as const satisfies Readonly<Record<string, Clip>>;

export type ClipName = keyof typeof CLIPS;

/** Whose work is in a video: the words for the closing card, and the licence's address for its description. */
export interface Credit {
  readonly text: string;
  readonly licence?: string;
}

/** Who is owed a credit wherever the host is seen. */
export const HOST_CREDITS: readonly Credit[] = [
  {
    text: 'Zigs: Rain Rig (CC BY 4.0) Blender Foundation | studio.blender.org, changed.',
    licence: 'https://creativecommons.org/licenses/by/4.0/',
  },
  { text: 'Map data © OpenStreetMap contributors' },
];

/** A clip that is to be shown, and for how many frames from its start. */
export interface ClipWanted {
  readonly clip: ClipName;
  readonly frames: number;
}

/** A clip's frame, from 0, as a PNG. */
export type ClipFrame = (clip: ClipName, frame: number) => Buffer;

/** The film's own frames a second. */
const FILM_FPS = 30;

/** `ffmpeg`'s filters for the frames `from` to `to`, there and back without end. */
function swingFilters([from, to]: readonly [number, number]): string {
  const there = to - from + 1;
  const back = there - 2;
  return [
    `trim=start_frame=${String(from)}:end_frame=${String(to + 1)},split[there][again]`,
    // Neither end twice, or the hand would stop there.
    `[again]reverse,trim=start_frame=1:end_frame=${String(back + 1)}[back]`,
    `[there]setpts=PTS-STARTPTS[one];[back]setpts=PTS-STARTPTS[two]`,
    `[one][two]concat=n=2,loop=loop=-1:size=${String(there + back)}:start=0,setpts=N/(${String(FILM_FPS)}*TB)`,
  ].join(';');
}

/** `ffmpeg`'s arguments to write a clip's first `frames`, at `fps` and filling `shape`, as `out`. */
export function clipArgs(
  source: string,
  { clip, frames }: ClipWanted,
  fps: number,
  shape: Shape,
  out: string,
): string[] {
  const { top, height, middle, swing }: Clip = CLIPS[clip];
  const wide = `ih*${String(height)}*${String(shape.width)}/${String(shape.height)}`;
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    source,
    '-vf',
    [
      ...(swing === undefined ? [] : [swingFilters(swing)]),
      `fps=${String(fps)}`,
      `crop=w=${wide}:h=ih*${String(height)}:x=iw*${String(middle)}-ow/2:y=ih*${String(top)}`,
      // The footage does not say that it is BT.709, and `ffmpeg` would guess otherwise.
      `scale=${String(shape.width)}:${String(shape.height)}:flags=lanczos:in_color_matrix=bt709`,
    ].join(','),
    '-frames:v',
    String(frames),
    '-start_number',
    '0',
    out,
  ];
}

/** The film's footage, from the directory `home`: throws with what is missing. */
export function filmFootage(home: string | undefined, ffmpeg = 'ffmpeg') {
  return (
    wanted: readonly ClipWanted[],
    fps: number,
    shape: Shape,
  ): { readonly frame: ClipFrame; readonly close: () => void } => {
    if (home === undefined || home === '') {
      throw new Error(
        `tutorial: ${FOOTAGE_HOME} must name the footage’s directory (docs/demo-video.md, “The host”)`,
      );
    }
    const cut = mkdtempSync(join(tmpdir(), 'oyl-footage-'));
    const close = (): void => {
      rmSync(cut, { recursive: true, force: true });
    };
    const name = (clip: ClipName, frame: string): string => join(cut, `${clip}-${frame}.png`);
    try {
      for (const each of wanted) {
        const source = join(home, CLIPS[each.clip].file);
        if (!existsSync(source)) {
          throw new Error(
            `tutorial: the footage’s directory (${FOOTAGE_HOME}) has no ${CLIPS[each.clip].file}`,
          );
        }
        const run = spawnSync(ffmpeg, clipArgs(source, each, fps, shape, name(each.clip, '%05d')), {
          encoding: 'utf8',
        });
        if (run.error !== undefined || run.status !== 0) {
          throw new Error(
            `tutorial: cutting the footage failed: ${String(run.error ?? run.stderr)}`,
          );
        }
        const got = readdirSync(cut).filter((file) => file.startsWith(`${each.clip}-`)).length;
        if (got !== each.frames) {
          throw new Error(
            `tutorial: ${each.clip} is too short: ${String(got)} frames of ${String(each.frames)}`,
          );
        }
      }
    } catch (error) {
      close();
      throw error;
    }
    return {
      frame: (clip, frame) => readFileSync(name(clip, String(frame).padStart(5, '0'))),
      close,
    };
  };
}

/** Cuts the clips a plan needs: {@link filmFootage}'s, or a check's stand-in. */
export type Footage = ReturnType<typeof filmFootage>;
