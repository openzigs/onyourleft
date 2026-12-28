// SPDX-License-Identifier: AGPL-3.0-or-later

/** What stops a tutorial, and what it says it was made from — #5009. The filming itself is `browser/tutorial.browser.spec.ts`'s. */

import { describe, expect, it } from 'vitest';

import { fileURLToPath } from 'node:url';

import { releaseVersion } from '../../app-version/app-version';
import { madeFrom, renderTutorial, rideProblem, tutorialMp4Args } from './render-tutorial';
import { planTutorial, type PlannedStep } from './tutorial-plan';
import type { TutorialScript } from './tutorial-script';

type Now = Parameters<typeof rideProblem>[1];
const drew = (world: 'realistic' | 'stylised', drawn: number): Now =>
  ({ ran: 1, snapshot: { world, drawn } }) as unknown as Now;

/** A ride's steps at 10 frames a second, as the film has them: a line, a tap on Pause, and a line. */
const [ordinary, pausing, after] = planTutorial(
  {
    id: 'check',
    title: 'A check',
    scenes: [
      {
        id: 'ride',
        ride: { capture: 'route-hud' },
        steps: [
          { say: ['You are riding.'], seconds: 5 },
          { say: ['Tap Pause.'], tap: { button: 'Pause' } },
          { say: ['It waits for you.'], seconds: 3 },
        ],
      },
    ],
  },
  [1, 1, 1],
  10,
).scenes[0]?.steps as [PlannedStep, PlannedStep, PlannedStep];
const STEPS = [ordinary, pausing, after];
const lastOf = ({ first, frames }: PlannedStep): number => first + frames - 1;

describe('a ride scene’s frame', () => {
  it('is a capture’s until a step has done something: the realistic world, drawn once', () => {
    // A step that does nothing has an `act` too, after its lines.
    expect(ordinary.act).toBeLessThan(lastOf(ordinary));
    for (const frame of [0, ordinary.act, lastOf(ordinary), pausing.act - 1]) {
      expect(rideProblem(frame, drew('realistic', 8), 7, STEPS)).toBeUndefined();
      expect(rideProblem(frame, drew('realistic', 7), 7, STEPS)).toBeDefined();
      expect(rideProblem(frame, drew('stylised', 8), 7, STEPS)).toBeDefined();
    }
  });

  it('may stand still or be over from then to the end, the next step’s too, but never be in the stylised world', () => {
    for (const frame of [pausing.act, lastOf(pausing), after.first, lastOf(after)]) {
      expect(rideProblem(frame, drew('realistic', 7), 7, STEPS)).toBeUndefined();
      expect(rideProblem(frame, { ran: 0, snapshot: undefined }, 7, STEPS)).toBeUndefined();
      expect(rideProblem(frame, drew('stylised', 7), 7, STEPS)).toMatch(/stylised world/u);
    }
  });
});

describe('renderTutorial', () => {
  it('refuses a script that may not be filmed before a word of it is spoken', async () => {
    const script: TutorialScript = {
      id: 'check',
      title: 'A check',
      scenes: [{ id: 'one', open: '#/devices', steps: [{ say: ['Sign in to an instance.'] }] }],
    };
    const speak = (): never => {
      throw new Error('it was spoken');
    };
    await expect(
      renderTutorial(script, { shape: 'tablet', fps: 30 }, { dist: 'none', out: 'none', speak }),
    ).rejects.toThrow(/may not be filmed:\ncheck scene one step 1.*only videos 16 and 17 may/u);
  });

  it('writes the colours a large video is read in, and says so', () => {
    const args = tutorialMp4Args(30, 'out.mp4');
    expect(args.at(-1)).toBe('out.mp4');
    const filter = args[args.indexOf('-vf') + 1];
    expect(filter).toContain('out_range=limited:out_color_matrix=bt709');
    expect(filter).toContain(
      'setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
    );
  });

  it('names the app’s release and the commit', () => {
    const repository = fileURLToPath(new URL('../../../../..', import.meta.url));
    expect(madeFrom()).toMatch(/^On Your Left \S+ \([0-9a-f]{7,40}(-dirty)?\)$/u);
    expect(madeFrom()).toContain(releaseVersion(repository));
  });
});
