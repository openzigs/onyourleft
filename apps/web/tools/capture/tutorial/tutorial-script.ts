// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a tutorial's script may say, and what it does — #5009, epic #5008.
 *
 * A tutorial is a list of scenes, and a scene a list of steps. A step says its
 * lines, then does its one thing (a tap, some typing, a scroll, a change to the
 * made-up devices), then waits, so the picture always waits for the voice.
 * How long each takes is worked out from the spoken lines
 * (`tutorial-plan.ts`), never written in the script.
 *
 * A control is named by **the exact words on it**, as the epic asks, so a
 * tutorial whose button was renamed stops the render rather than filming a
 * screen it no longer describes.
 *
 * The words live in `scripts/`, one file a tutorial.
 */

import { refusedWords } from '../../../src/demo/caption-words';
import type { CaptureScene } from '../../../src/game/capture-scene';
import { matchHash } from '../../../src/shell/routes';
import type { BluetoothChange } from './radio-bench';
import { instanceOnlyProblem } from '../video-script';

/** What a control is found by: the words a rider reads on it. `css` is for a part with no words of its own. */
type ControlName =
  | { readonly button: string }
  | { readonly link: string }
  /** A box, a switch or a choice, by its label. */
  | { readonly field: string }
  | { readonly heading: string }
  | { readonly text: string }
  | { readonly css: string };

/** A control on the screen. Where two carry the same words, `nth` says which, from 0. */
export type Control = ControlName & { readonly nth?: number };

/** Where the picture looks: a control, ringed and zoomed in on, or the whole screen again. */
export type Look = { readonly at: Control; readonly zoom?: number } | 'whole';

/** One step: its lines, then its one action, then a pause. */
export interface TutorialStep {
  /** Spoken in turn; each line is one caption. */
  readonly say?: readonly string[];
  /** From the start of the step until another `look`, or the next scene that opens a screen. */
  readonly look?: Look;
  readonly tap?: Control;
  /** Taps the box, then types over what is in it. */
  readonly type?: { readonly into: Control; readonly text: string };
  /** Scrolls until the control is in the middle of the screen, or as near as it goes. */
  readonly scroll?: Control;
  /** A change to the made-up trainer and strap; a menu scene's alone. */
  readonly bluetooth?: BluetoothChange;
  /** The least the step takes, in seconds: a wait. */
  readonly seconds?: number;
}

export interface TutorialScene {
  /** Lowercase letters, digits and hyphens, unique in its tutorial. */
  readonly id: string;
  /** Starts a chapter of this name. */
  readonly chapter?: string;
  /** The screen it opens, `#/devices`; absent, it goes on from the last menu scene. */
  readonly open?: string;
  /** A capture scene's ride (`src/game/capture-scene.ts`) in place of a menu, from `from` seconds into it. */
  readonly ride?: { readonly capture: string; readonly from?: number };
  readonly steps: readonly TutorialStep[];
}

export interface TutorialScript {
  readonly id: string;
  readonly title: string;
  /** Its number in the epic's table, which {@link MAY_NAME} goes by. */
  readonly video?: number;
  readonly scenes: readonly TutorialScene[];
}

/** The most a line holds: two lines of caption across, three on a phone held upright. */
export const LINE_MOST_CHARACTERS = 90;
/** The most a zoom brings a control nearer. */
export const ZOOM_MOST = 3;

/**
 * The words for a feature only a rider's own instance runs, by the epic's
 * videos that are about one: 16, *Connect your own server, and what it adds*,
 * and 17, *Rooms*. Every other tutorial is refused them as the demo's video is
 * (`video-script.ts` §`instanceOnlyProblem`).
 */
const MAY_NAME: Readonly<Record<number, RegExp>> = {
  16: /\bAI\b|\binstances?\b/giu,
  17: /\binstances?\b/giu,
};

/** Why the tutorial numbered `video` may not say `text`, if it may not. */
export function wordsProblem(text: string, video: number | undefined): string | undefined {
  const refused = refusedWords(text);
  if (refused !== undefined) return `may not say “${refused}”`;
  const allowed = video === undefined ? undefined : MAY_NAME[video];
  const rest = allowed === undefined ? text : text.replace(allowed, '');
  return instanceOnlyProblem(rest, false) === undefined
    ? undefined
    : 'names a feature only an instance runs, which only videos 16 and 17 may';
}

/** Every line of `script`, in the order it is spoken. */
export function tutorialLines(script: TutorialScript): string[] {
  return script.scenes.flatMap((scene) => scene.steps.flatMap((step) => step.say ?? []));
}

const ACTIONS = ['tap', 'type', 'scroll', 'bluetooth'] as const;

/** The one thing `step` does after its lines, if anything. */
export function actionOf(step: TutorialStep): (typeof ACTIONS)[number] | undefined {
  return ACTIONS.find((action) => step[action] !== undefined);
}

const ID = /^[a-z][a-z0-9-]{0,31}$/u;

/** Everything wrong with `script`, a sentence each; none for one that may be filmed. */
export function tutorialProblems(
  script: TutorialScript,
  rides: Readonly<Record<string, CaptureScene>>,
): string[] {
  const problems: string[] = [];
  const said = (where: string, text: string): void => {
    if (text.trim() === '') problems.push(`${where}: says nothing`);
    const problem = wordsProblem(text, script.video);
    if (problem !== undefined) problems.push(`${where}, “${text}”: ${problem}`);
  };
  if (!ID.test(script.id)) {
    problems.push(`${script.id}: a tutorial’s id is lowercase letters, digits and hyphens`);
  }
  said(`${script.id} title`, script.title);
  if (tutorialLines(script).length === 0) problems.push(`${script.id}: has no spoken line`);
  const ids = new Set<string>();
  let menu = false;
  for (const scene of script.scenes) {
    const where = `${script.id} scene ${scene.id}`;
    if (!ID.test(scene.id)) {
      problems.push(`${where}: a scene’s id is lowercase letters, digits and hyphens`);
    }
    if (ids.has(scene.id)) problems.push(`${where}: the id is used twice`);
    ids.add(scene.id);
    if (scene.chapter !== undefined) said(`${where} chapter`, scene.chapter);
    if (scene.steps.length === 0) problems.push(`${where}: has no steps`);
    if (scene.ride === undefined) {
      if (scene.open === undefined && !menu) {
        problems.push(`${where}: the first menu scene opens a screen`);
      }
      if (scene.open !== undefined && matchHash(scene.open).route.id === 'not-found') {
        problems.push(`${where}: the app has no screen at ${scene.open}`);
      }
      menu = true;
    } else {
      problems.push(...rideProblems(scene, where, rides));
    }
    for (const [index, step] of scene.steps.entries()) {
      problems.push(...stepProblems(step, `${where} step ${String(index + 1)}`, said));
    }
  }
  return problems;
}

function rideProblems(
  scene: TutorialScene,
  where: string,
  rides: Readonly<Record<string, CaptureScene>>,
): string[] {
  const problems: string[] = [];
  const name = scene.ride?.capture ?? '';
  const ride = Object.hasOwn(rides, name) ? rides[name] : undefined;
  if (ride === undefined) problems.push(`${where}: there is no capture scene ${name}`);
  if (ride?.openWorld === true || ride?.mapped === true) {
    problems.push(`${where}: ${name} rides the map, which a tutorial is not given`);
  }
  const from = scene.ride?.from ?? 0;
  if (!(Number.isInteger(from) && from >= 0)) {
    problems.push(`${where}: from is a whole number of seconds, not ${String(from)}`);
  }
  if (scene.open !== undefined) problems.push(`${where}: rides, so it opens no screen`);
  if (scene.steps.some((step) => step.bluetooth !== undefined)) {
    problems.push(`${where}: a ride has no made-up devices to change`);
  }
  return problems;
}

function stepProblems(
  step: TutorialStep,
  where: string,
  said: (where: string, text: string) => void,
): string[] {
  const problems: string[] = [];
  for (const line of step.say ?? []) {
    said(where, line);
    if (line.length > LINE_MOST_CHARACTERS) {
      problems.push(
        `${where}, “${line}”: a line is one caption, ${String(LINE_MOST_CHARACTERS)} characters at most, not ${String(line.length)}`,
      );
    }
  }
  const actions = ACTIONS.filter((action) => step[action] !== undefined);
  if (actions.length > 1) {
    problems.push(`${where}: does one thing, not ${actions.join(' and ')}`);
  }
  if (step.type?.text === '') problems.push(`${where}: types nothing`);
  const zoom = typeof step.look === 'object' ? (step.look.zoom ?? 1) : 1;
  if (!(zoom >= 1 && zoom <= ZOOM_MOST)) {
    problems.push(`${where}: a zoom is 1 to ${String(ZOOM_MOST)}, not ${String(zoom)}`);
  }
  if (step.seconds !== undefined && !(step.seconds > 0 && step.seconds <= 30)) {
    problems.push(`${where}: waits over 0 and up to 30 seconds, not ${String(step.seconds)}`);
  }
  return problems;
}
