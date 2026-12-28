// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { CAPTURE_SCENES } from '../../../src/game/capture-scene';
import { scriptProblems, type VideoScript } from '../video-script';
import { TUTORIALS } from './tutorial-args';
import {
  LINE_MOST_CHARACTERS,
  tutorialLines,
  tutorialProblems,
  wordsProblem,
  type TutorialScene,
  type TutorialScript,
  type TutorialStep,
} from './tutorial-script';

const script = (scenes: readonly TutorialScene[], more: object = {}): TutorialScript => ({
  id: 'check',
  title: 'A check',
  scenes,
  ...more,
});

/** What is wrong with a script of one menu scene doing `step`. */
const ofStep = (step: TutorialStep): string[] =>
  tutorialProblems(
    script([{ id: 'one', open: '#/devices', steps: [{ say: ['A line.'] }, step] }]),
    CAPTURE_SCENES,
  );

describe('the tutorials there are', () => {
  it.each(Object.entries(TUTORIALS))(
    '%s may be filmed, and is kept under its own id',
    (name, it) => {
      expect(tutorialProblems(it, CAPTURE_SCENES)).toEqual([]);
      expect(it.id).toBe(name);
    },
  );
});

describe('a feature only an instance runs — #5009: named in videos 16 and 17, and nowhere else', () => {
  it('lets 16 say AI and instance, and 17 say instance', () => {
    expect(wordsProblem('Your instance can write an AI analysis.', 16)).toBeUndefined();
    expect(wordsProblem('Rooms are on your instance.', 17)).toBeUndefined();
  });

  it.each([undefined, 1, 15, 18])('refuses them to video %s', (video) => {
    expect(wordsProblem('Sign in to an instance.', video)).toMatch(/only videos 16 and 17/u);
    expect(wordsProblem('An AI analysis.', video)).toMatch(/only videos 16 and 17/u);
  });

  it('lets 17 say no more than it needs: not AI', () => {
    expect(wordsProblem('Rooms are on your instance, with AI.', 17)).toMatch(/only an instance/u);
  });

  it('still refuses both of them a word no video may say', () => {
    for (const video of [16, 17]) {
      expect(wordsProblem('AI validated on your instance.', video)).toMatch(
        /may not say “validated”/u,
      );
    }
  });

  it('leaves the product video’s own rule as it was: its closing card alone', () => {
    const video = (text: string): VideoScript => ({
      id: 'video',
      scenes: [
        {
          id: 'a',
          capture: 'route-hud',
          seconds: 4,
          captions: [{ at: 0.5, seconds: 3, text }],
        },
      ],
    });
    expect(scriptProblems(video('With AI.'), CAPTURE_SCENES).join()).toMatch(
      /only the closing card/u,
    );
  });

  it('reads the title, the chapters and the lines', () => {
    const say = 'Connect an instance.';
    const steps = [{ say: ['A line.'] }];
    const found = (one: TutorialScript): string => tutorialProblems(one, CAPTURE_SCENES).join('\n');
    const fine = { id: 'one', open: '#/devices', steps };
    expect(found(script([fine], { title: say }))).toMatch(/check title.*only an instance/u);
    expect(found(script([{ ...fine, chapter: say }]))).toMatch(/one chapter.*only an instance/u);
    expect(found(script([{ ...fine, steps: [{ say: [say] }] }]))).toMatch(
      /one step 1.*only an instance/u,
    );
    expect(
      found(
        script([{ ...fine, chapter: say, steps: [{ say: [say] }] }], { title: say, video: 16 }),
      ),
    ).toBe('');
  });
});

describe('what may not be filmed', () => {
  it('a step that does two things, types nothing, zooms too far or waits too long', () => {
    expect(ofStep({ tap: { button: 'A' }, scroll: { button: 'B' } }).join()).toMatch(
      /does one thing, not tap and scroll/u,
    );
    expect(ofStep({ type: { into: { field: 'A' }, text: '' } }).join()).toMatch(/types nothing/u);
    expect(ofStep({ look: { at: { button: 'A' }, zoom: 9 } }).join()).toMatch(/a zoom is 1 to 3/u);
    expect(ofStep({ seconds: 31 }).join()).toMatch(/up to 30 seconds/u);
    expect(ofStep({ tap: { button: 'A' }, seconds: 30 })).toEqual([]);
  });

  it('a line longer than a caption, or with nothing in it', () => {
    expect(ofStep({ say: ['a'.repeat(LINE_MOST_CHARACTERS)] })).toEqual([]);
    expect(ofStep({ say: ['a'.repeat(LINE_MOST_CHARACTERS + 1)] }).join()).toMatch(/at most/u);
    expect(ofStep({ say: [' '] }).join()).toMatch(/says nothing/u);
  });

  it('a screen the app has not got, and a first menu scene that opens none', () => {
    const steps = [{ say: ['A line.'] }];
    expect(
      tutorialProblems(script([{ id: 'one', open: '#/nowhere', steps }]), CAPTURE_SCENES),
    ).toEqual(['check scene one: the app has no screen at #/nowhere']);
    expect(tutorialProblems(script([{ id: 'one', steps }]), CAPTURE_SCENES).join()).toMatch(
      /opens a screen/u,
    );
  });

  it('a ride there is no scene for, one on the map, and one with devices to change', () => {
    const riding = (capture: string, step: TutorialStep = {}): string =>
      tutorialProblems(
        script([{ id: 'one', ride: { capture }, steps: [{ say: ['A line.'] }, step] }]),
        CAPTURE_SCENES,
      ).join();
    const [mapped = ''] = Object.keys(CAPTURE_SCENES).filter(
      (name) => CAPTURE_SCENES[name]?.openWorld === true,
    );
    expect(riding('route-hud')).toBe('');
    expect(riding('toString')).toMatch(/no capture scene toString/u);
    expect(riding(mapped)).toMatch(/rides the map/u);
    expect(riding('route-hud', { bluetooth: { trainer: 'lost' } })).toMatch(/no made-up devices/u);
  });

  it('a script with no lines, an id used twice, an id that is no file’s name', () => {
    const one = { id: 'one', open: '#/devices', steps: [{ seconds: 1 }] };
    const found = tutorialProblems(script([one, one], { id: '../x' }), CAPTURE_SCENES).join();
    expect(found).toMatch(/no spoken line/u);
    expect(found).toMatch(/used twice/u);
    expect(found).toMatch(/\.\.\/x: a tutorial’s id/u);
  });

  it('gives the voice the lines in the order they are said', () => {
    expect(
      tutorialLines(
        script([
          { id: 'one', steps: [{ say: ['A.', 'B.'] }, {}] },
          { id: 'two', steps: [{ say: ['C.'] }] },
        ]),
      ),
    ).toEqual(['A.', 'B.', 'C.']);
  });
});
