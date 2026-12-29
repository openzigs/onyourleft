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
 * A step may be drawn over the app instead of showing it: a **card**
 * (`tutorial-cards.ts`), such as the host's greeting, the title or a drawing of
 * the list a browser opens — #5010.
 *
 * The words live in `scripts/`, one file a tutorial.
 */

import { refusedWords } from '../../../src/demo/caption-words';
import type { CaptureScene } from '../../../src/game/capture-scene';
import { matchHash } from '../../../src/shell/routes';
import type { CaptureRideScreen } from '../capture-device';
import type { BluetoothChange, DeviceKey } from './radio-bench';
import { instanceOnlyProblem } from '../video-script';
import { cardButtons, cardWords, type Card } from './tutorial-cards';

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
export type Look =
  | {
      readonly at: Control;
      /** Where the ring takes in a second control beside it. */
      readonly and?: Control;
      readonly zoom?: number;
    }
  | 'whole';

/** One step: its lines, then its one action, then a pause. */
export interface TutorialStep {
  /** Spoken in turn; each line is one caption. */
  readonly say?: readonly string[];
  /** From the start of the step until another `look`, or the next scene that opens a screen. Not in a step with a {@link card}. */
  readonly look?: Look;
  readonly tap?: Control;
  /** Taps the box, then types over what is in it. */
  readonly type?: { readonly into: Control; readonly text: string };
  /** Touches a list to choose from, which then holds the choice with exactly these words. */
  readonly choose?: { readonly from: Control; readonly option: string };
  /** Scrolls until the control is in the middle of the screen, or as near as it goes. */
  readonly scroll?: Control;
  /** A change to the made-up trainer and strap; a menu scene's alone. */
  readonly bluetooth?: BluetoothChange;
  /** Drawn over the app for as long as the step lasts. */
  readonly card?: Card;
  /**
   * Presses the part of this step's {@link card} with exactly these words. On a
   * `devices` card that is the choice the app is waiting for: the device of that
   * name, or none of them.
   */
  readonly press?: string;
  /** The least the step takes, in seconds: a wait. */
  readonly seconds?: number;
}

/**
 * One thing done before a scene is filmed, by the app's own controls and as a
 * touch does it: a screen opened, a control used, a change to the made-up
 * devices, then `seconds` of the app's own clock let run. #5011.
 */
export interface BeforeStep extends Pick<TutorialStep, 'tap' | 'type' | 'choose' | 'bluetooth'> {
  readonly open?: string;
  /** Up to {@link BEFORE_MOST_SECONDS}: a ride has to have been ridden. */
  readonly seconds?: number;
}

/** The longest one {@link BeforeStep} lets run: an hour. */
export const BEFORE_MOST_SECONDS = 3600;

export interface TutorialScene {
  /** Lowercase letters, digits and hyphens, unique in its tutorial. */
  readonly id: string;
  /** Starts a chapter of this name. */
  readonly chapter?: string;
  /** The number of its step, from 1, shown beside the chapter's name until the next chapter. */
  readonly step?: number;
  /**
   * The made-up devices already paired when the screen opens, and no others:
   * paired and forgotten on the Devices screen before the scene is filmed.
   * Absent, they are as the last menu scene left them.
   */
  readonly paired?: readonly DeviceKey[];
  /** What is done before the scene's screen is opened, after the devices are {@link paired}. */
  readonly before?: readonly BeforeStep[];
  /**
   * Filmed on a visit of its own, so that what is done in it, and before it, is
   * in no other scene: a finished ride, shown before the first has been ridden.
   */
  readonly apart?: true;
  /** `phone`: the screen in the phone's own app, on a page of its own (`phone-app.ts`). */
  readonly app?: 'phone';
  /** The screen it opens, `#/devices`; absent, it goes on from the last menu scene. */
  readonly open?: string;
  /** A capture scene's ride (`src/game/capture-scene.ts`) in place of a menu, from `from` seconds into it. */
  readonly ride?: {
    readonly capture: string;
    readonly from?: number;
    /** What the rider has chosen in Settings, Ride screen. Absent, a capture's own choices. */
    readonly screen?: CaptureRideScreen;
    /**
     * Filmed on a larger tablet, where the shape has one: a panel tucks away only
     * on a page taller than the usual one (`panel-tabs.ts` §`PANEL_TABS_MEDIA`).
     */
    readonly larger?: true;
  };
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
 * The words only some of the epic's videos may say, by the video.
 *
 * 16, *Connect your own server, and what it adds*, and 17, *Rooms*, are about a
 * feature only a rider's own instance runs. Every other tutorial is refused its
 * words as the demo's video is (`video-script.ts` §`instanceOnlyProblem`).
 *
 * 1, *Connect your trainer and sensors*, has to say which browsers can pair
 * (#5010). Every other tutorial is refused {@link BROWSERS}, other makers' names.
 */
const MAY_NAME: Readonly<Record<number, RegExp>> = {
  1: /\b(?:Chrome|Edge|Safari|Firefox)\b/gu,
  16: /\bAI\b|\binstances?\b/giu,
  17: /\binstances?\b/giu,
};

/** The browsers, as names: the edge of a road is not one. */
const BROWSERS = /\b(?:Chrome|Edge|Safari|Firefox)\b/u;

/** Why the tutorial numbered `video` may not say `text`, if it may not. */
export function wordsProblem(text: string, video: number | undefined): string | undefined {
  const refused = refusedWords(text);
  if (refused !== undefined) return `may not say “${refused}”`;
  const allowed = video === undefined ? undefined : MAY_NAME[video];
  const rest = allowed === undefined ? text : text.replace(allowed, '');
  const browser = BROWSERS.exec(rest)?.[0];
  if (browser !== undefined) return `names the browser ${browser}, which only video 1 may`;
  return instanceOnlyProblem(rest, false) === undefined
    ? undefined
    : 'names a feature only an instance runs, which only videos 16 and 17 may';
}

/** Every line of `script`, in the order it is spoken. */
export function tutorialLines(script: TutorialScript): string[] {
  return script.scenes.flatMap((scene) => scene.steps.flatMap((step) => step.say ?? []));
}

const ACTIONS = ['tap', 'type', 'choose', 'scroll', 'bluetooth', 'press'] as const;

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
  let numbered = 0;
  for (const scene of script.scenes) {
    const where = `${script.id} scene ${scene.id}`;
    if (!ID.test(scene.id)) {
      problems.push(`${where}: a scene’s id is lowercase letters, digits and hyphens`);
    }
    if (ids.has(scene.id)) problems.push(`${where}: the id is used twice`);
    ids.add(scene.id);
    if (scene.chapter !== undefined) said(`${where} chapter`, scene.chapter);
    if (scene.steps.length === 0) problems.push(`${where}: has no steps`);
    if (scene.step !== undefined) {
      numbered += 1;
      if (scene.step !== numbered || scene.chapter === undefined) {
        problems.push(`${where}: step ${String(numbered)} is the next, and starts a chapter`);
      }
    }
    if (scene.paired !== undefined && (scene.open === undefined || scene.app !== undefined)) {
      problems.push(`${where}: devices are paired before a screen of the browser’s app opens`);
    }
    if (scene.app !== undefined) {
      if (scene.open === undefined) problems.push(`${where}: the phone’s app opens a screen`);
      if (scene.steps.some((step) => step.bluetooth !== undefined || isList(step))) {
        problems.push(`${where}: the phone’s app has no made-up devices`);
      }
    }
    problems.push(...beforeProblems(scene, where));
    if (scene.ride === undefined) {
      if (scene.open === undefined && !menu) {
        problems.push(`${where}: the first menu scene opens a screen`);
      }
      if (scene.open !== undefined && matchHash(scene.open).route.id === 'not-found') {
        problems.push(`${where}: the app has no screen at ${scene.open}`);
      }
      // The phone's app is a page of its own, which no later scene goes on from,
      // and so is a visit apart.
      menu ||= scene.app === undefined && scene.apart === undefined;
    } else {
      problems.push(...rideProblems(scene, where, rides));
    }
    for (const [index, step] of scene.steps.entries()) {
      const at = `${where} step ${String(index + 1)}`;
      problems.push(...stepProblems(step, at, said));
      problems.push(...listProblems(step, scene.steps[index - 1], scene.steps[index + 1], at));
    }
  }
  return problems;
}

/** What is done before a scene is done on the way to a screen it opens in the browser's app. */
function beforeProblems(scene: TutorialScene, where: string): string[] {
  const problems: string[] = [];
  if (
    (scene.before !== undefined || scene.apart === true) &&
    (scene.open === undefined || scene.app !== undefined || scene.ride !== undefined)
  ) {
    problems.push(`${where}: something is done before a screen of the browser’s app opens`);
  }
  for (const [index, step] of (scene.before ?? []).entries()) {
    const at = `${where} before ${String(index + 1)}`;
    if ([step.open, step.tap, step.type, step.choose, step.bluetooth].filter(Boolean).length > 1) {
      problems.push(`${at}: does one thing`);
    }
    if (step.open !== undefined && matchHash(step.open).route.id === 'not-found') {
      problems.push(`${at}: the app has no screen at ${step.open}`);
    }
    if (
      step.seconds !== undefined &&
      !(Number.isInteger(step.seconds) && step.seconds > 0 && step.seconds <= BEFORE_MOST_SECONDS)
    ) {
      problems.push(
        `${at}: runs a whole number of seconds up to ${String(BEFORE_MOST_SECONDS)}, not ${String(step.seconds)}`,
      );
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
  if (scene.steps.some((step) => step.bluetooth !== undefined || isList(step))) {
    problems.push(`${where}: a ride has no made-up devices to change`);
  }
  return problems;
}

/** Whether `step` shows the drawn list of devices. */
export function isList(step: TutorialStep | undefined): boolean {
  return step?.card?.kind === 'devices';
}

/** The app waits while its list is up: it is opened by a tap on *Pair*, and closed by a press. */
function listProblems(
  step: TutorialStep,
  before: TutorialStep | undefined,
  after: TutorialStep | undefined,
  where: string,
): string[] {
  if (!isList(step)) return [];
  const problems: string[] = [];
  if (before?.tap === undefined && !isList(before)) {
    problems.push(`${where}: the list of devices is opened by a tap in the step before it`);
  }
  if ((step.press === undefined) !== isList(after)) {
    problems.push(`${where}: the list of devices goes when something in it is pressed, once`);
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
  if (step.card !== undefined) {
    for (const words of cardWords(step.card)) said(`${where} card`, words);
    if (step.tap ?? step.type ?? step.choose ?? step.scroll) {
      problems.push(`${where}: touches the app behind a card`);
    }
    if (step.look !== undefined) {
      problems.push(`${where}: looks at the app behind a card: do it in the step after`);
    }
  }
  if (step.press !== undefined) {
    const parts = step.card === undefined ? [] : cardButtons(step.card);
    if (parts.filter((part) => part === step.press).length !== 1) {
      problems.push(`${where}: its card has no one “${step.press}” to press`);
    }
  }
  const zoom = typeof step.look === 'object' ? (step.look.zoom ?? 1) : 1;
  if (!(zoom >= 1 && zoom <= ZOOM_MOST)) {
    problems.push(`${where}: a zoom is 1 to ${String(ZOOM_MOST)}, not ${String(zoom)}`);
  }
  if (step.seconds !== undefined && !(step.seconds > 0 && step.seconds <= 30)) {
    problems.push(`${where}: waits over 0 and up to 30 seconds, not ${String(step.seconds)}`);
  }
  return problems;
}
