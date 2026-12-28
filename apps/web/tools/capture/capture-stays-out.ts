// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * No build but the capture tool's carries capture mode — the review of
 * PR #3160 (#3152).
 *
 * A capture ride hides the *Simulated ride* notice and shows a script's
 * numbers as a rider's, so a release must not be able to enter one from a
 * link. `src/game/capture-scene.ts` §`captureSceneFromHash` answers
 * `undefined` before it reads the address in any build whose Vite mode is
 * not {@link CAPTURE_BUILD_MODE}, and the bundler then drops the scenes as
 * code nothing reaches. This plugin, in `vite.config.ts`, holds that: a
 * build in any other mode fails if a chunk names a scene.
 *
 * #3153, the review of PR #3160: a chunk is found to carry the scene table
 * by {@link CAPTURE_SCENE_MARK}, which begins every scene's id, never by a
 * scene's name — `delivery` and `lap-race` are words the product carries
 * anyway. #4937: and the film cameras, by {@link CAPTURE_FILM_MARKS}, and the
 * scripted room, by {@link CAPTURE_ROOM_MARK}. #5009: and a tutorial's made-up
 * devices, by {@link CAPTURE_RADIO_MARK}, which the capture tool's own build does
 * not carry either: they are handed to the browser as text. The capture build is written to a
 * directory of its own ({@link captureOutDir}), so `dist`, Capacitor's `webDir`,
 * is never one.
 *
 * ⚠️ The mode and the mark are mirrored rather than imported, as the demo's
 * names are: `vite.config.ts` loads this file in Node, and `capture-scene.ts`
 * imports the domain package. `capture-stays-out.test.ts` holds the mirror.
 */

import type { Plugin } from 'vite';

/** `capture-scene.ts` §`CAPTURE_MODE`: the mode `pnpm run capture` builds in. */
export const CAPTURE_BUILD_MODE = 'capture';

/** `capture-scene.ts` §`CAPTURE_SCENE_MARK`: what every scene's id begins with. */
export const CAPTURE_SCENE_MARK = 'oyl-capture-scene:';

/**
 * `capture-film.ts` §`CAPTURE_SHOT_KEY`: where a film shot is read from —
 * #4937, the one name the film cameras cannot do without — and what the
 * programs that average a film frame are called (`three-renderer.ts`
 * §`FilmGate`).
 */
export const CAPTURE_FILM_MARKS = ['oyl-capture-film:', 'oyl-film-'] as const;

/** What `capture-room.ts` §`CAPTURE_ROOM_ID`, the scripted room's id, begins with — #4937. */
export const CAPTURE_ROOM_MARK = 'oyl-capture-room:';

/** What each made-up device's id begins with (`tutorial/radio-bench.ts` §`CAPTURE_RADIO_MARK`) — #5009. */
export const CAPTURE_RADIO_MARK = 'oyl-capture-radio:';

const MARKS = [CAPTURE_SCENE_MARK, ...CAPTURE_FILM_MARKS, CAPTURE_ROOM_MARK, CAPTURE_RADIO_MARK];

/** The chunks whose code carries any of the {@link MARKS}; empty when none does. */
export function captureInProduct(
  chunks: readonly { readonly fileName: string; readonly code: string }[],
): string[] {
  return chunks
    .filter((chunk) => MARKS.some((mark) => chunk.code.includes(mark)))
    .map((chunk) => chunk.fileName);
}

/**
 * #3153: the plugin that writes the capture tool's build to `directory`, and
 * every other build where its config says. Its config hook runs before the
 * config is resolved, so every plugin that reads `build.outDir` reads this.
 */
export function captureOutDir(directory: string): Plugin {
  return {
    name: 'oyl-capture-out-dir',
    apply: 'build',
    config(_config, { mode }) {
      return mode === CAPTURE_BUILD_MODE ? { build: { outDir: directory } } : undefined;
    },
  };
}

/** The plugin, for `vite.config.ts`. */
export function captureStaysOut(): Plugin {
  let mode = '';
  return {
    name: 'oyl-capture-stays-out',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      mode = config.mode;
    },
    generateBundle(_options, bundle) {
      if (mode === CAPTURE_BUILD_MODE) return;
      const found = captureInProduct(
        Object.values(bundle).flatMap((output) =>
          output.type === 'chunk' ? [{ fileName: output.fileName, code: output.code }] : [],
        ),
      );
      if (found.length > 0) {
        this.error(
          `oyl-capture-stays-out: a ${mode} build carries a capture scene, a film camera, the ` +
            `scripted room or a tutorial’s made-up devices, which would let a link ride a script with no ` +
            `Simulated ride notice, or show a trainer that is not there (PR #3160).\n  - ` +
            `${found.join('\n  - ')}\nOnly \`vite build --mode ${CAPTURE_BUILD_MODE}\` ` +
            `(pnpm run capture) may read ?capture=.`,
        );
      }
    },
  };
}
