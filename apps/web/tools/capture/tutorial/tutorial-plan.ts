// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * When everything in a tutorial happens — #5009: worked out from how long each
 * line takes to say, before a frame is filmed. The picture, the voice, the
 * captions, the transcript and the chapters all read this one plan, so none
 * can be out of step with another.
 *
 * A step is: the picture moves to what it looks at while the lines are said,
 * one after another; then its action; then a pause for the viewer to see what
 * it did. Every step is a whole number of frames, and every scene a whole
 * number of seconds, so a chapter's time is exactly its scene's first frame.
 *
 * Pure: no page, no clock, no encoder.
 */

import { chapterListProblems, chapterTime, srtTime, type Chapter } from '../video-script';
import {
  actionOf,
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
export const HOLD_SECONDS = 1.2;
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

export interface PlannedStep {
  readonly step: TutorialStep;
  /** Its first frame in the video, from 0, and how many it has. */
  readonly first: number;
  readonly frames: number;
  /** The frame its action starts on. */
  readonly act: number;
  readonly lines: readonly PlannedLine[];
}

export interface PlannedScene {
  readonly scene: TutorialScene;
  readonly first: number;
  readonly frames: number;
  readonly steps: readonly PlannedStep[];
}

export interface TutorialPlan {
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
      return TOUCH_SECONDS;
    case 'type':
      return TOUCH_SECONDS + (step.type?.text.length ?? 0) * KEY_SECONDS;
    case 'scroll':
      return SCROLL_SECONDS;
    default:
      return 0;
  }
}

/** A step timed, and how many lines it says. */
type Timed = Omit<PlannedStep, 'lines'> & { readonly said: number };

/** Plan `script` at `fps`, its lines taking `spoken` seconds each, in order. */
export function planTutorial(
  script: TutorialScript,
  spoken: readonly number[],
  fps: number,
): TutorialPlan {
  const frameOf = (seconds: number): number => Math.ceil(seconds * fps - 1e-6);
  const scenes: { scene: TutorialScene; first: number; frames: number; steps: Timed[] }[] = [];
  const said: { text: string; at: number; seconds: number }[] = [];
  let first = 0;
  for (const scene of script.scenes) {
    const sceneFirst = first;
    const steps: Timed[] = [];
    for (const step of scene.steps) {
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
          texts.length > 0 ? at + LEAD_SECONDS : 0,
          step.look === undefined ? 0 : CAMERA_SECONDS,
        ),
      );
      const pause = actionOf(step) === undefined ? REST_SECONDS : HOLD_SECONDS;
      const frames = Math.max(
        act + frameOf(actionSeconds(step) + pause),
        frameOf(step.seconds ?? 0),
      );
      steps.push({ step, first, frames, act: first + act, said: texts.length });
      first += frames;
    }
    // The scene ends on a whole second: its last step waits for it.
    const short = (fps - ((first - sceneFirst) % fps)) % fps;
    const last = steps.pop();
    if (last !== undefined) steps.push({ ...last, frames: last.frames + short });
    first += short;
    scenes.push({ scene, first: sceneFirst, frames: first - sceneFirst, steps });
  }
  const lines = said.map((line): PlannedLine => ({
    ...line,
    until: line.at + line.seconds + CAPTION_TAIL_SECONDS,
  }));
  let next = 0;
  return {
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

/** The line whose caption is up at `second` of the video. */
export function lineAt(plan: TutorialPlan, second: number): PlannedLine | undefined {
  return plan.lines.findLast((line) => second >= line.at && second < line.until);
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
