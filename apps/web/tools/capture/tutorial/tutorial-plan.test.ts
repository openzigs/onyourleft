// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  CAMERA_SECONDS,
  HOLD_SECONDS,
  KEY_SECONDS,
  lineAt,
  planChapters,
  planProblems,
  planTutorial,
  TOUCH_SECONDS,
  tutorialChapters,
  tutorialSrt,
  tutorialTranscript,
} from './tutorial-plan';
import type { TutorialScript } from './tutorial-script';

const SCRIPT: TutorialScript = {
  id: 'check',
  title: 'A check',
  scenes: [
    {
      id: 'one',
      chapter: 'The first',
      open: '#/devices',
      steps: [
        { say: ['One.', 'Two.'], tap: { button: 'A' } },
        { type: { into: { field: 'B' }, text: 'abcde' }, look: { at: { field: 'B' } } },
        { seconds: 6 },
      ],
    },
    { id: 'two', chapter: 'The second', steps: [{ say: ['Three.'], seconds: 10 }] },
    { id: 'three', chapter: 'The third', steps: [{ say: ['Four.'], seconds: 10 }] },
  ],
};
const SPOKEN = [2, 1.5, 1.23, 2];
const FPS = 30;
const PLAN = planTutorial(SCRIPT, SPOKEN, FPS);

describe('planTutorial — the picture waits for its line', () => {
  it('starts an action only once every line of its step has been said', () => {
    for (const { steps } of PLAN.scenes) {
      for (const step of steps) {
        for (const line of step.lines) {
          expect(step.act / FPS).toBeGreaterThan(line.at + line.seconds);
        }
      }
    }
    // Longer lines move it.
    const slower = planTutorial(SCRIPT, [5, 1.5, 1.23, 2], FPS);
    expect((slower.scenes[0]?.steps[0]?.act ?? 0) - (PLAN.scenes[0]?.steps[0]?.act ?? 0)).toBe(
      3 * FPS,
    );
  });

  it('never says two lines at once', () => {
    PLAN.lines.forEach((line, index) => {
      const next = PLAN.lines[index + 1];
      if (next !== undefined) expect(next.at).toBeGreaterThan(line.at + line.seconds);
    });
    expect(PLAN.lines.map(({ text }) => text)).toEqual(['One.', 'Two.', 'Three.', 'Four.']);
  });

  it('gives an action its time and a pause after it, and lets the picture arrive first', () => {
    const [tap, type] = PLAN.scenes[0]?.steps ?? [];
    expect(((tap?.first ?? 0) + (tap?.frames ?? 0) - (tap?.act ?? 0)) / FPS).toBeCloseTo(
      TOUCH_SECONDS + HOLD_SECONDS,
      1,
    );
    expect(((type?.act ?? 0) - (type?.first ?? 0)) / FPS).toBeCloseTo(CAMERA_SECONDS, 1);
    expect(((type?.first ?? 0) + (type?.frames ?? 0) - (type?.act ?? 0)) / FPS).toBeCloseTo(
      TOUCH_SECONDS + 5 * KEY_SECONDS + HOLD_SECONDS,
      1,
    );
  });

  it('runs on with no frame missed or used twice, each scene a whole number of seconds', () => {
    let next = 0;
    for (const scene of PLAN.scenes) {
      expect(scene.first).toBe(next);
      expect(scene.frames % FPS).toBe(0);
      for (const step of scene.steps) {
        expect(step.first).toBe(next);
        next += step.frames;
      }
      expect(scene.first + scene.frames).toBe(next);
    }
    expect(PLAN.frames).toBe(next);
    expect(PLAN.seconds).toBe(next / FPS);
  });

  it('refuses a line the voice did not say', () => {
    expect(() => planTutorial(SCRIPT, [2, 1.5, 1.23], FPS)).toThrow(/“Four.” was not spoken/u);
    expect(() => planTutorial(SCRIPT, [2, 0, 1.23, 2], FPS)).toThrow(/“Two.” was not spoken/u);
  });
});

describe('what is written beside the video, from the one plan', () => {
  it('has a caption up for the whole of its line, and one at a time', () => {
    for (const line of PLAN.lines) {
      expect(lineAt(PLAN, line.at)?.text).toBe(line.text);
      expect(lineAt(PLAN, line.at + line.seconds)?.text).toBe(line.text);
      expect(lineAt(PLAN, line.until)?.text).not.toBe(line.text);
    }
    expect(lineAt(PLAN, 0)).toBeUndefined();
  });

  it('writes the captions at the times they are drawn', () => {
    const captions = tutorialSrt(PLAN).split('\n\n');
    expect(captions).toHaveLength(4);
    expect(captions[0]).toBe('1\n00:00:00,300 --> 00:00:02,650\nOne.');
  });

  it('writes a chapter at its scene’s first frame', () => {
    const [, second] = PLAN.scenes;
    expect(planChapters(PLAN)[1]).toEqual({
      at: (second?.first ?? 0) / FPS,
      title: 'The second',
    });
    expect(tutorialChapters(PLAN)).toBe('0:00 The first\n0:16 The second\n0:26 The third\n');
  });

  it('writes the transcript, a step a line under its chapter', () => {
    expect(tutorialTranscript(SCRIPT, PLAN)).toBe(
      'A check\n\n0:00 The first\n\nOne. Two.\n\n0:16 The second\n\nThree.\n\n0:26 The third\n\nFour.\n',
    );
  });

  it('refuses chapters YouTube would not read, and a video past its longest', () => {
    expect(planProblems(SCRIPT, PLAN)).toEqual([]);
    const short = planTutorial({ ...SCRIPT, scenes: SCRIPT.scenes.slice(0, 2) }, SPOKEN, FPS);
    expect(planProblems(SCRIPT, short).join()).toMatch(/2 chapters, and YouTube reads 3/u);
    const long = planTutorial(SCRIPT, [2, 1.5, 1.23, 300], FPS);
    expect(planProblems(SCRIPT, long).join()).toMatch(/over the 300/u);
  });
});
