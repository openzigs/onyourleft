// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  CAMERA_SECONDS,
  cardsAt,
  clipsWanted,
  FADE_SECONDS,
  HOLD_SECONDS,
  KEY_SECONDS,
  lineAt,
  opensList,
  planChapters,
  planProblems,
  planTutorial,
  REST_SECONDS,
  sheetFrames,
  TOUCH_SECONDS,
  tutorialAbout,
  tutorialChapters,
  tutorialSrt,
  tutorialTranscript,
} from './tutorial-plan';
import type { Card } from './tutorial-cards';
import type { TutorialScene, TutorialScript } from './tutorial-script';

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

  it('gives a choice from a list the time a tap has — #5011', () => {
    const length = (step: TutorialScene['steps'][number]): number =>
      planTutorial(
        { id: 'a', title: 'A', scenes: [{ id: 'one', open: '#/', steps: [step] }] },
        [],
        FPS,
      ).scenes[0]?.steps[0]?.frames ?? 0;
    const from = { field: 'Length' };
    expect(length({ choose: { from, option: '30 min' } })).toBe(length({ tap: from }));
    expect(length({ choose: { from, option: '30 min' } })).toBeGreaterThan(length({}));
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

const HELLO: Card = { kind: 'clip', clip: 'hello' };
const LIST: Card = { kind: 'devices', names: ['Demo trainer'] };
const TITLE: Card = { kind: 'title' };
const panel = (title: string): Card => ({ kind: 'panel', as: 'phone', title });
const cardPlan = (scenes: readonly TutorialScene[]) => {
  const script = { id: 'check', title: 'A check', scenes };
  const lines = scenes.flatMap(({ steps }) => steps.flatMap(({ say }) => say ?? []));
  return planTutorial(
    script,
    lines.map(() => 1.37),
    FPS,
  );
};

describe('the cards — #5010', () => {
  const plan = cardPlan([
    {
      id: 'hello',
      chapter: 'Hello',
      open: '#/devices',
      steps: [{ card: HELLO, seconds: 0.6 }, { card: HELLO, say: ['Hi.'] }, { say: ['The app.'] }],
    },
    { id: 'title', steps: [{ card: TITLE, say: ['A title.'] }] },
    {
      id: 'pair',
      chapter: 'Pair',
      step: 1,
      steps: [
        { tap: { button: 'Pair' } },
        { card: LIST, press: 'Demo trainer' },
        { card: panel('One') },
        { card: panel('Two') },
      ],
    },
    { id: 'more', steps: [{ seconds: 1 }] },
  ]);
  const [hello, title, pair, more] = plan.scenes;
  const steps = (scene: typeof hello) => scene?.steps ?? [];
  const [wait, greet, app] = steps(hello);
  const [tap, list, one, two] = steps(pair);
  if (!wait || !greet || !app || !tap || !list || !one || !two) throw new Error('no plan');
  const end = (step: typeof greet): number => step.first + step.frames;

  it('leaves the host as her line ends, its caption with her, the clip running on from step to step', () => {
    const [line] = greet.lines;
    expect(end(greet) / FPS - (line?.at ?? 0) - (line?.seconds ?? 0)).toBeLessThan(1.5 / FPS);
    expect(line?.until).toBeCloseTo(end(greet) / FPS, 5);
    expect(cardsAt(greet, greet.first, FPS)).toEqual([
      { card: HELLO, opacity: 1, frame: wait.frames },
    ]);
  });

  it('asks the footage for the frames it shows, the last as the picture goes from her', () => {
    const [wanted] = clipsWanted(plan);
    expect(wanted?.clip).toBe('hello');
    expect(wanted?.frames).toBe(end(greet) + FADE_SECONDS * FPS - 1);
    expect(clipsWanted(PLAN)).toEqual([]);
  });

  it('opens the video on its first card, whole from the first frame', () => {
    expect(wait.first).toBe(0);
    expect(cardsAt(wait, 0, FPS)).toEqual([{ card: HELLO, opacity: 1, frame: 0 }]);
  });

  it('brings a card in over what was there, and lets it go the same way', () => {
    const [shown] = steps(title);
    if (!shown) throw new Error('no plan');
    const [first] = cardsAt(shown, shown.first, FPS);
    expect(first?.opacity).toBeGreaterThan(0);
    expect(first?.opacity).toBeLessThan(0.5);
    expect(cardsAt(shown, end(shown) - 1, FPS)).toMatchObject([{ card: TITLE, opacity: 1 }]);
    // The app, from the title: going, then gone.
    expect(cardsAt(tap, tap.first, FPS)[0]?.opacity).toBeGreaterThan(0.5);
    expect(cardsAt(tap, tap.first + FADE_SECONDS * FPS, FPS)).toEqual([]);
    // One card over another of another kind; one of the same kind is changed at once.
    expect(cardsAt(one, one.first, FPS)).toMatchObject([
      { card: LIST, opacity: 1 },
      { card: panel('One') },
    ]);
    expect(cardsAt(two, two.first, FPS)).toEqual([{ card: panel('Two'), opacity: 1, frame: 0 }]);
  });

  it('shows the list as soon as the tap has asked for it, and lets it be read before it is pressed', () => {
    expect((end(tap) - tap.act) / FPS).toBeCloseTo(TOUCH_SECONDS + REST_SECONDS, 1);
    expect((list.act - list.first) / FPS).toBeCloseTo(CAMERA_SECONDS, 1);
    if (!pair) throw new Error('no plan');
    expect(opensList(pair, tap)).toBe(true);
    expect(opensList(pair, list)).toBe(false);
    expect(opensList(pair, one)).toBe(false);
  });

  it('waits for a whole second before a chapter and at the end, and nowhere else', () => {
    expect((title?.first ?? 0) % FPS).not.toBe(0);
    expect((pair?.first ?? 1) % FPS).toBe(0);
    expect(plan.frames % FPS).toBe(0);
  });

  it('keeps a step’s number and name up until the next chapter', () => {
    expect(hello?.stepName).toBeUndefined();
    expect(pair?.stepName).toEqual({ number: 1, title: 'Pair' });
    expect(more?.stepName).toEqual({ number: 1, title: 'Pair' });
    expect(PLAN.scenes.every(({ stepName }) => stepName === undefined)).toBe(true);
  });

  it('credits the host where she is seen, and nobody where she is not', () => {
    expect(plan.credits[0]?.text).toBe(
      'Zigs: Rain Rig (CC BY 4.0) Blender Foundation | studio.blender.org, changed.',
    );
    expect(PLAN.credits).toEqual([]);
  });

  it('writes about.json with the credits as lines to paste, the licence’s address in hers', () => {
    const request = { shape: 'tablet', fps: FPS } as const;
    expect(JSON.parse(tutorialAbout(plan, request, 'On Your Left 1.2.3 (abc1234)'))).toEqual({
      title: 'A check',
      madeFrom: 'On Your Left 1.2.3 (abc1234)',
      seconds: plan.seconds,
      shape: 'tablet',
      fps: FPS,
      credits: [
        'Zigs: Rain Rig (CC BY 4.0) Blender Foundation | studio.blender.org, changed. https://creativecommons.org/licenses/by/4.0/',
        'Map data © OpenStreetMap contributors',
      ],
    });
    expect(JSON.parse(tutorialAbout(PLAN, request, 'x'))).toMatchObject({ credits: [] });
  });

  it('looks over one frame of every step, with its caption up where it has one', () => {
    const frames = sheetFrames(plan);
    const all = plan.scenes.flatMap((scene) => scene.steps);
    expect(frames).toHaveLength(all.length);
    all.forEach((step, index) => {
      const frame = frames[index] ?? -1;
      expect(frame).toBeGreaterThanOrEqual(step.first);
      expect(frame).toBeLessThan(end(step));
      expect(lineAt(plan, frame / FPS)?.text).toBe(step.lines.at(-1)?.text);
    });
  });
});
