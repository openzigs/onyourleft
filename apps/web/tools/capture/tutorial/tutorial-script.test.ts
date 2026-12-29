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

describe('a browser’s name — #5010: said in video 1, and nowhere else', () => {
  const NAMES = ['Chrome', 'Edge', 'Safari', 'Firefox'];

  it.each(NAMES)('lets 1 say %s', (name) => {
    expect(wordsProblem(`Pair in ${name}.`, 1)).toBeUndefined();
  });

  it.each([undefined, 2, 16, 17])('refuses all four to video %s', (video) => {
    for (const name of NAMES) {
      expect(wordsProblem(`Pair in ${name}.`, video)).toBe(
        `names the browser ${name}, which only video 1 may`,
      );
    }
    expect(wordsProblem('Ride at the edge of the road.', video)).toBeUndefined();
  });

  it('lets 1 name no other maker, and no feature of an instance', () => {
    expect(wordsProblem('Close Zwift, then use Chrome.', 1)).toMatch(/may not say “zwift”/u);
    expect(wordsProblem('Chrome, or an instance.', 1)).toMatch(/only an instance/u);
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

describe('what is done before a scene is filmed — #5011', () => {
  const found = (more: Partial<TutorialScene>): string =>
    tutorialProblems(
      script([{ id: 'one', open: '#/ride', steps: [{ say: ['A line.'] }], ...more }]),
      CAPTURE_SCENES,
    ).join('\n');

  it('goes before a screen of the browser’s app, and nowhere else', () => {
    const before = [{ tap: { button: 'Start recording' }, seconds: 3600 }];
    expect(found({ before })).toBe('');
    expect(found({ apart: true })).toBe('');
    for (const elsewhere of [
      { open: undefined, ride: { capture: 'route-hud' } },
      { app: 'phone' as const },
      { open: undefined },
    ]) {
      expect(found({ before, ...elsewhere })).toMatch(/before a screen of the browser’s app/u);
      expect(found({ apart: true, ...elsewhere })).toMatch(/before a screen of the browser’s app/u);
    }
  });

  it('does one thing at a time, on screens there are, for whole seconds up to an hour', () => {
    expect(found({ before: [{ open: '#/ride', tap: { button: 'A' } }] })).toMatch(
      /one before 1: does one thing/u,
    );
    expect(found({ before: [{}, { open: '#/nowhere' }] })).toMatch(
      /one before 2: the app has no screen at #\/nowhere/u,
    );
    for (const seconds of [0, 1.5, 3601]) {
      expect(found({ before: [{ seconds }] })).toMatch(/a whole number of seconds up to 3600/u);
    }
  });

  it('is on a visit no later scene goes on from', () => {
    const scenes: TutorialScene[] = [
      { id: 'one', apart: true, open: '#/ride', steps: [{ say: ['A line.'] }] },
      { id: 'two', steps: [{}] },
    ];
    expect(tutorialProblems(script(scenes), CAPTURE_SCENES).join()).toMatch(
      /two: the first menu scene opens a screen/u,
    );
  });
});

describe('a card, and what may be done with it — #5010', () => {
  const TAP: TutorialStep = { tap: { button: 'Pair' } };
  const list = (press?: string): TutorialStep => ({
    card: { kind: 'devices', names: ['Demo trainer'] },
    ...(press === undefined ? {} : { press }),
  });
  const found = (steps: readonly TutorialStep[], more: Partial<TutorialScene> = {}): string =>
    tutorialProblems(
      script([
        { id: 'one', open: '#/devices', steps: [{ say: ['A line.'] }] },
        { id: 'two', steps, ...more },
      ]),
      CAPTURE_SCENES,
    ).join('\n');

  it('is held to the words a line is', () => {
    expect(found([{ card: { kind: 'next', title: 'With Zwift' } }])).toMatch(
      /step 1 card.*may not say “zwift”/u,
    );
    expect(found([{ card: { kind: 'marks', items: [{ name: 'Safari' }] } }])).toMatch(
      /only video 1 may/u,
    );
  });

  it('has the part that is pressed, and no touch of the app behind it', () => {
    expect(found([TAP, list('Demo strap')])).toMatch(/no one “Demo strap” to press/u);
    expect(found([{ press: 'Close' }])).toMatch(/no one “Close” to press/u);
    expect(found([{ ...TAP, card: { kind: 'title' } }])).toMatch(/touches the app behind a card/u);
    const choose = { from: { field: 'Length' }, option: '30 min' };
    expect(found([{ choose, card: { kind: 'title' } }])).toMatch(/touches the app behind a card/u);
    expect(found([{ choose, tap: { button: 'A' } }])).toMatch(/does one thing/u);
  });

  it('is not up while the picture is sent to a control or to the whole screen behind it', () => {
    for (const look of [{ at: { button: 'Pair' } }, 'whole'] as const) {
      expect(found([{ look, card: { kind: 'title' } }])).toMatch(
        /two step 1: looks at the app behind a card/u,
      );
      expect(found([{ look }, { card: { kind: 'title' } }])).toBe('');
    }
  });

  it('is a list only where a tap has just asked for one, and goes when it is answered', () => {
    expect(found([TAP, list('Demo trainer')])).toBe('');
    expect(found([TAP, list(), list('Close'), {}])).toBe('');
    expect(found([{}, list('Close')])).toMatch(/step 2: the list of devices is opened by a tap/u);
    expect(found([TAP, list()])).toMatch(/goes when something in it is pressed/u);
    expect(found([TAP, list('Close'), list('Close')])).toMatch(/pressed, once/u);
  });

  it('pairs devices before a screen of the browser’s app, and nowhere else', () => {
    expect(found([{}], { open: '#/devices', paired: ['strap'] })).toBe('');
    expect(found([{}], { paired: ['strap'] })).toMatch(/paired before a screen/u);
    expect(found([{}], { open: '#/devices', app: 'phone', paired: [] })).toMatch(
      /paired before a screen/u,
    );
  });

  it('films the phone’s app from a screen, with none of the made-up devices, and goes on from it nowhere', () => {
    expect(found([{}], { open: '#/devices', app: 'phone' })).toBe('');
    expect(found([{}], { app: 'phone' })).toMatch(/opens a screen/u);
    expect(found([TAP, list('Close')], { open: '#/devices', app: 'phone' })).toMatch(
      /has no made-up devices/u,
    );
    const scenes: TutorialScene[] = [
      { id: 'one', app: 'phone', open: '#/devices', steps: [{ say: ['A line.'] }] },
      { id: 'two', steps: [{}] },
    ];
    expect(tutorialProblems(script(scenes), CAPTURE_SCENES).join()).toMatch(
      /two: the first menu scene opens a screen/u,
    );
  });

  it('numbers its steps from 1, each a chapter', () => {
    expect(found([{}], { chapter: 'Pair', step: 1 })).toBe('');
    expect(found([{}], { chapter: 'Pair', step: 2 })).toMatch(/step 1 is the next/u);
    expect(found([{}], { step: 1 })).toMatch(/starts a chapter/u);
  });
});
