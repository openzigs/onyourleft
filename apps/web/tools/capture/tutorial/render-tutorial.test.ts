// SPDX-License-Identifier: AGPL-3.0-or-later

/** What stops a tutorial, and what it says it was made from — #5009. The filming itself is `browser/tutorial.browser.spec.ts`'s. */

import { describe, expect, it } from 'vitest';

import { fileURLToPath } from 'node:url';

import { releaseVersion } from '../../app-version/app-version';
import { madeFrom, renderTutorial, rideProblem } from './render-tutorial';
import type { TutorialScript } from './tutorial-script';

type Now = Parameters<typeof rideProblem>[1];
const drew = (world: 'realistic' | 'stylised', drawn: number): Now =>
  ({ ran: 1, snapshot: { world, drawn } }) as unknown as Now;

describe('a ride scene’s frame', () => {
  it('is a capture’s until its step has done something: the realistic world, drawn once', () => {
    expect(rideProblem(3, drew('realistic', 8), 7, false)).toBeUndefined();
    expect(rideProblem(3, drew('realistic', 7), 7, false)).toBeDefined();
    expect(rideProblem(3, drew('stylised', 8), 7, false)).toBeDefined();
  });

  it('may stand still or be over once it has, but never be in the stylised world', () => {
    expect(rideProblem(3, drew('realistic', 7), 7, true)).toBeUndefined();
    expect(rideProblem(3, { ran: 1, snapshot: undefined }, 7, true)).toBeUndefined();
    expect(rideProblem(3, drew('stylised', 7), 7, true)).toMatch(/stylised world/u);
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

  it('names the app’s release and the commit', () => {
    const repository = fileURLToPath(new URL('../../../../..', import.meta.url));
    expect(madeFrom()).toMatch(/^On Your Left \S+ \([0-9a-f]{7,40}(-dirty)?\)$/u);
    expect(madeFrom()).toContain(releaseVersion(repository));
  });
});
