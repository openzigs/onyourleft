// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * When everything in a tutorial happens — #5009: worked out from how long each
 * line takes to say, before a frame is filmed. The picture, the voice, the
 * captions, the transcript and the chapters all read this one plan, so none
 * can be out of step with another.
 *
 * A step is: the picture moves to what it looks at while the lines are said,
 * one after another; then its action; then a pause for the viewer to see what
 * it did. Every step is a whole number of frames, and every chapter a whole
 * number of seconds, so a chapter's time is exactly its scene's first frame.
 *
 * Pure: no page, no clock, no encoder.
 */

import { chapterListProblems, chapterTime, srtTime, type Chapter } from '../video-script';
import { HOST_CREDITS, type ClipWanted, type Credit } from './footage';
import type { TutorialRequest } from './tutorial-args';
import type { Card } from './tutorial-cards';
import {
  actionOf,
  isList,
  type TutorialScene,
  type TutorialScript,
  type TutorialStep,
} from './tutorial-script';

/** How long the picture takes to move to what a step looks at. */
export const CAMERA_SECONDS = 0.8;
/** From a step's start to its first line, and from its last line to its action. */
export const LEAD_SECONDS = 0.3;
/** Between two lines of a step. */
export const LINE_GAP_SECONDS = 0.35;
/** The pause after an action, to see what it did, and after a step with none. */
export const HOLD_SECONDS = 1;
export const REST_SECONDS = 0.4;
/**
 * A touch: the mark comes in, presses at {@link PRESS_SECONDS}, and goes. The
 * app is touched as it goes, so the mark is never left over whatever the
 * touch put in the control's place.
 */
export const TOUCH_SECONDS = 0.8;
export const PRESS_SECONDS = 0.5;
/** Each character typed. */
export const KEY_SECONDS = 0.12;
export const SCROLL_SECONDS = 1;
/** How long a card takes to come in over what was there, and to go. */
export const FADE_SECONDS = 0.3;
/** How much longer than its line a caption is up: to the next line of its step, and never into a step after it. */
export const CAPTION_TAIL_SECONDS = LINE_GAP_SECONDS;
/** The longest tutorial: well past the epic's two minutes, and short of a mistake in a script. */
export const TUTORIAL_MOST_SECONDS = 300;

/** A line, and when it is said, in seconds of the video. */
export interface PlannedLine {
  readonly text: string;
  readonly at: number;
  readonly seconds: number;
  /** When its caption goes. */
  readonly until: number;
}

/** A card, and the video's frame it came up on: a clip runs on through every step that shows it. */
export interface PlannedCard {
  readonly card: Card;
  readonly since: number;
}

export interface PlannedStep {
  readonly step: TutorialStep;
  readonly card: PlannedCard | undefined;
  /** The card of the step before it, which this one's picture comes in over. */
  readonly cardBefore: PlannedCard | undefined;
  /** Its first frame in the video, from 0, and how many it has. */
  readonly first: number;
  readonly frames: number;
  /** The frame its action starts on. */
  readonly act: number;
  readonly lines: readonly PlannedLine[];
}

/** The number and name of the step a scene is part of. */
export interface StepName {
  readonly number: number;
  readonly title: string;
}

export interface PlannedScene {
  readonly scene: TutorialScene;
  readonly stepName: StepName | undefined;
  readonly first: number;
  readonly frames: number;
  readonly steps: readonly PlannedStep[];
}

export interface TutorialPlan {
  readonly title: string;
  /** Whose work is in the video, beyond the project's own: none where the host is not seen. */
  readonly credits: readonly Credit[];
  readonly fps: number;
  readonly frames: number;
  readonly seconds: number;
  readonly scenes: readonly PlannedScene[];
  /** Every line, in order. */
  readonly lines: readonly PlannedLine[];
}

/** How long `step`'s action takes, the pause after it left out. */
export function actionSeconds(step: TutorialStep): number {
  switch (actionOf(step)) {
    case 'tap':
    case 'choose':
    case 'press':
      return TOUCH_SECONDS;
    case 'type':
      return TOUCH_SECONDS + (step.type?.text.length ?? 0) * KEY_SECONDS;
    case 'scroll':
      return SCROLL_SECONDS;
    default:
      return 0;
  }
}

/**
 * Whether `step` has the host saying its lines. The picture leaves her as the
 * last one ends: her mouth goes on with the film's next words (`footage.ts`).
 */
const saysOverHost = (step: TutorialStep): boolean =>
  step.card?.kind === 'clip' && step.say !== undefined;

/**
 * The pause after `step`'s action. What a press on a card did, and a card a tap
 * brings up, is in the step after, which nobody should wait for.
 */
function pauseSeconds(step: TutorialStep, next: TutorialStep | undefined): number {
  const action = actionOf(step);
  if (saysOverHost(step)) return 0;
  if (action === undefined || action === 'press') return REST_SECONDS;
  return next?.card !== undefined && step.card === undefined ? REST_SECONDS : HOLD_SECONDS;
}

/** Whether one card runs on into the other: the same clip, or the same words. */
const sameCard = (one: Card | undefined, other: Card | undefined): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

/** A step timed, and how many lines it says. */
type Timed = Omit<PlannedStep, 'lines'> & { readonly said: number };

/** Plan `script` at `fps`, its lines taking `spoken` seconds each, in order. */
export function planTutorial(
  script: TutorialScript,
  spoken: readonly number[],
  fps: number,
): TutorialPlan {
  const frameOf = (seconds: number): number => Math.ceil(seconds * fps - 1e-6);
  const scenes: (Omit<PlannedScene, 'steps'> & { readonly steps: Timed[] })[] = [];
  const said: { text: string; at: number; seconds: number }[] = [];
  let first = 0;
  let card: PlannedCard | undefined;
  let stepName: StepName | undefined;
  for (const [place, scene] of script.scenes.entries()) {
    const sceneFirst = first;
    const steps: Timed[] = [];
    if (scene.chapter !== undefined) {
      stepName =
        scene.step === undefined ? undefined : { number: scene.step, title: scene.chapter };
    }
    for (const [index, step] of scene.steps.entries()) {
      const texts = step.say ?? [];
      let at = LEAD_SECONDS;
      for (const [index, text] of texts.entries()) {
        const seconds = spoken[said.length];
        if (seconds === undefined || !(seconds > 0)) {
          throw new Error(`tutorial: the line “${text}” was not spoken`);
        }
        if (index > 0) at += LINE_GAP_SECONDS;
        said.push({ text, at: first / fps + at, seconds });
        at += seconds;
      }
      const act = frameOf(
        Math.max(
          texts.length === 0 ? 0 : saysOverHost(step) ? at : at + LEAD_SECONDS,
          // A card that is pressed is seen first, as a control is.
          step.look === undefined && step.press === undefined ? 0 : CAMERA_SECONDS,
        ),
      );
      const frames = Math.max(
        act + frameOf(actionSeconds(step) + pauseSeconds(step, scene.steps[index + 1])),
        frameOf(step.seconds ?? 0),
      );
      const cardBefore = card;
      if (!sameCard(card?.card, step.card)) {
        card = step.card === undefined ? undefined : { card: step.card, since: first };
      }
      steps.push({
        step,
        card,
        cardBefore,
        first,
        frames,
        act: first + act,
        said: texts.length,
      });
      first += frames;
    }
    // A chapter starts on a whole second, and so does the end: the step before it waits.
    const next = script.scenes[place + 1];
    const whole = next === undefined || next.chapter !== undefined;
    const short = whole ? (fps - (first % fps)) % fps : 0;
    const last = steps.pop();
    if (last !== undefined) steps.push({ ...last, frames: last.frames + short });
    first += short;
    scenes.push({ scene, stepName, first: sceneFirst, frames: first - sceneFirst, steps });
  }
  let next = 0;
  // In step order, so each line's caption goes no later than its step.
  const lines = scenes.flatMap(({ steps }) =>
    steps.flatMap((step) => {
      next += step.said;
      return said.slice(next - step.said, next).map((line): PlannedLine => ({
        ...line,
        until: Math.min(
          line.at + line.seconds + CAPTION_TAIL_SECONDS,
          (step.first + step.frames) / fps,
        ),
      }));
    }),
  );
  next = 0;
  const hosted = script.scenes.some(({ steps }) =>
    steps.some((step) => step.card?.kind === 'clip'),
  );
  return {
    title: script.title,
    credits: hosted ? HOST_CREDITS : [],
    fps,
    frames: first,
    seconds: first / fps,
    lines,
    scenes: scenes.map((scene) => ({
      ...scene,
      steps: scene.steps.map(({ said: count, ...step }) => {
        next += count;
        return { ...step, lines: lines.slice(next - count, next) };
      }),
    })),
  };
}

/** The chapters, each at its scene's first frame. */
export function planChapters(plan: TutorialPlan): Chapter[] {
  return plan.scenes.flatMap(({ scene, first }) =>
    scene.chapter === undefined ? [] : [{ at: first / plan.fps, title: scene.chapter }],
  );
}

/** What is wrong with `plan` that only its timing shows: chapters YouTube would not read, or its length. */
export function planProblems(script: TutorialScript, plan: TutorialPlan): string[] {
  const problems = chapterListProblems(script.id, planChapters(plan), plan.seconds);
  if (plan.seconds > TUTORIAL_MOST_SECONDS) {
    problems.push(
      `${script.id}: ${String(plan.seconds)} seconds, over the ${String(TUTORIAL_MOST_SECONDS)} a tutorial may be`,
    );
  }
  return problems;
}

/** Every step of the video, in order. */
const allSteps = (plan: TutorialPlan): PlannedStep[] => plan.scenes.flatMap(({ steps }) => steps);

/** How much of a card that came up `frames` ago is in: 0 as it starts, 1 once it is up. */
const comeIn = (frames: number, fps: number): number =>
  Math.min(1, (frames + 1) / Math.max(1, FADE_SECONDS * fps));

/** A card on a frame: how strongly it is drawn, and its own frame, from 0, which a clip is at. */
export interface ShownCard {
  readonly card: Card;
  readonly opacity: number;
  readonly frame: number;
}

/**
 * What is over the app on `frame` of `step`, the lower first. A card comes in
 * over what was there and goes the same way; one drawing after another of its
 * kind is the same thing changed, so it changes at once. The video opens on its
 * first card, if it opens on one: there was nothing before it.
 */
export function cardsAt(
  { card, cardBefore, first }: PlannedStep,
  frame: number,
  fps: number,
): ShownCard[] {
  const at = ({ card: one, since }: PlannedCard, opacity: number): ShownCard => ({
    card: one,
    opacity,
    frame: frame - since,
  });
  const share = first === 0 ? 1 : comeIn(frame - first, fps);
  if (card === undefined) {
    return cardBefore === undefined || share >= 1 ? [] : [at(cardBefore, 1 - share)];
  }
  if (cardBefore?.card.kind === card.card.kind) return [at(card, 1)];
  const up = at(card, share);
  return cardBefore === undefined || share >= 1 ? [up] : [at(cardBefore, 1), up];
}

/** How much of every clip `plan` shows. */
export function clipsWanted(plan: TutorialPlan): ClipWanted[] {
  const most = new Map<ClipWanted['clip'], number>();
  for (const step of allSteps(plan)) {
    for (let frame = step.first; frame < step.first + step.frames; frame += 1) {
      for (const { card, frame: at } of cardsAt(step, frame, plan.fps)) {
        if (card.kind === 'clip') most.set(card.clip, Math.max(most.get(card.clip) ?? 0, at + 1));
      }
    }
  }
  return [...most].map(([clip, frames]) => ({ clip, frames }));
}

/**
 * One frame of every step, for looking a video over: where its lines have been
 * said, what they are about is in the picture and their caption is still up; or
 * its last, where it says nothing.
 */
export function sheetFrames(plan: TutorialPlan): number[] {
  return allSteps(plan).map(({ first, frames, act, lines }) =>
    lines.length > 0 ? act - 1 : first + frames - 1,
  );
}

/** Whether the step after `step` in its scene draws the list of devices, which the step's tap opens. */
export function opensList({ steps }: PlannedScene, step: PlannedStep): boolean {
  return !isList(step.step) && isList(steps[steps.indexOf(step) + 1]?.step);
}

/** The line whose caption is up at `second` of the video. */
export function lineAt(plan: TutorialPlan, second: number): PlannedLine | undefined {
  return plan.lines.findLast((line) => second >= line.at && second < line.until);
}

/** The credits a video's description must carry, each with its licence's address. */
function tutorialCredits({ credits }: TutorialPlan): string[] {
  return credits.map(({ text, licence }) => (licence === undefined ? text : `${text} ${licence}`));
}

/** `about.json`: what the video is, the app it was made `from`, and the credits to paste under it. */
export function tutorialAbout(plan: TutorialPlan, request: TutorialRequest, from: string): string {
  const { title, seconds } = plan;
  const about = { title, madeFrom: from, seconds, ...request, credits: tutorialCredits(plan) };
  return `${JSON.stringify(about, null, 2)}\n`;
}

/** Every line as SubRip text. */
export function tutorialSrt(plan: TutorialPlan): string {
  return plan.lines
    .map(
      (line, index) =>
        `${String(index + 1)}\n${srtTime(line.at)} --> ${srtTime(line.until)}\n${line.text}\n`,
    )
    .join('\n');
}

/** The chapter list, for a video's description. */
export function tutorialChapters(plan: TutorialPlan): string {
  return planChapters(plan)
    .map((chapter) => `${chapterTime(chapter.at)} ${chapter.title}\n`)
    .join('');
}

/** Everything that is said, as text to read: the title, then each chapter and its lines, a step a line. */
export function tutorialTranscript(script: TutorialScript, plan: TutorialPlan): string {
  const parts = [script.title];
  for (const { scene, first, steps } of plan.scenes) {
    if (scene.chapter !== undefined) {
      parts.push(`${chapterTime(first / plan.fps)} ${scene.chapter}`);
    }
    const said = steps
      .filter((step) => step.lines.length > 0)
      .map((step) => step.lines.map((line) => line.text).join(' '));
    if (said.length > 0) parts.push(said.join('\n'));
  }
  return `${parts.join('\n\n')}\n`;
}
