// SPDX-License-Identifier: AGPL-3.0-or-later

/** What `tutorial` is asked for — #5009. `tutorial.ts` is the command. */

import { CONNECT_TUTORIAL } from './scripts/connect';
import { FIRST_RIDE_TUTORIAL } from './scripts/first-ride';
import { NO_POWER_TUTORIAL } from './scripts/no-power';
import { RIDE_SCREEN_TUTORIAL } from './scripts/ride-screen';
import { SAMPLE_TUTORIAL } from './scripts/sample';
import { WORKOUTS_TUTORIAL } from './scripts/workouts';
import type { TutorialScript } from './tutorial-script';

/** A picture's size, and how many of its pixels are one of the page's, across. */
export interface Shape {
  readonly width: number;
  readonly height: number;
  readonly ratio: number;
  /** #5011: the ratio for a ride filmed on a larger one (`TutorialScene.ride`), if there is one. */
  readonly larger?: number;
}

/**
 * What a tutorial is filmed on. `tablet` is held sideways: a page 1280 wide,
 * as the app's own tablet is, in the shape a video is watched in; a larger one
 * is a page 1536 wide. `phone` is held upright: a page 432 × 768.
 */
export const SHAPES = {
  tablet: { width: 1920, height: 1080, ratio: 1.5, larger: 1.25 },
  phone: { width: 1080, height: 1920, ratio: 2.5 },
} as const satisfies Readonly<Record<string, Shape>>;

export type ShapeName = keyof typeof SHAPES;

export interface TutorialRequest {
  readonly shape: ShapeName;
  readonly fps: number;
}

/** The tutorials, by the name `--script` takes. */
export const TUTORIALS: Readonly<Record<string, TutorialScript>> = {
  connect: CONNECT_TUTORIAL,
  'first-ride': FIRST_RIDE_TUTORIAL,
  'no-power': NO_POWER_TUTORIAL,
  'ride-screen': RIDE_SCREEN_TUTORIAL,
  workouts: WORKOUTS_TUTORIAL,
  sample: SAMPLE_TUTORIAL,
};

const OPTIONS = ['--script', '--shape', '--fps', '--out'];

/** `tutorial`'s arguments, or why they are not its. */
export function parseTutorialArgs(argv: readonly string[]):
  | {
      readonly ok: true;
      readonly script: TutorialScript;
      readonly request: TutorialRequest;
      /** A directory; absent is `apps/web/capture/dist/tutorials`. */
      readonly out: string | undefined;
    }
  | { readonly ok: false; readonly message: string } {
  const refuse = (message: string) => ({ ok: false, message: `tutorial: ${message}` }) as const;
  // pnpm hands a `--` on to the script.
  const args = argv.filter((arg) => arg !== '--');
  const values = new Map<string, string>();
  for (let at = 0; at < args.length; at += 2) {
    const [option = '', value] = args.slice(at, at + 2);
    if (!OPTIONS.includes(option)) return refuse(`there is no option ${option}`);
    if (value === undefined || value.startsWith('--')) return refuse(`${option} needs a value`);
    if (values.has(option)) return refuse(`${option} is given twice`);
    values.set(option, value);
  }
  const name = values.get('--script') ?? '';
  const script = Object.hasOwn(TUTORIALS, name) ? TUTORIALS[name] : undefined;
  if (script === undefined) {
    return refuse(`--script is one of ${Object.keys(TUTORIALS).join(', ')}, not “${name}”`);
  }
  const shape = values.get('--shape') ?? 'tablet';
  if (!Object.hasOwn(SHAPES, shape)) {
    return refuse(`--shape is one of ${Object.keys(SHAPES).join(', ')}, not ${shape}`);
  }
  const fps = Number(values.get('--fps') ?? '30');
  if (!(Number.isInteger(fps) && fps >= 1 && fps <= 60)) {
    return refuse('--fps is a whole number from 1 to 60');
  }
  return {
    ok: true,
    script,
    request: { shape: shape as ShapeName, fps },
    out: values.get('--out'),
  };
}

/** A tutorial's file, by what it is of and `extension`. */
export function tutorialName(id: string, request: TutorialRequest, extension: string): string {
  return `${id}-${request.shape}-${String(request.fps)}fps${extension}`;
}
