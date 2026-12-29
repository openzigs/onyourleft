// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * How a tutorial's scene is made ready, and the lists it chooses from, in a
 * real browser over the app as it is released (`dist`) — #5011.
 *
 * What only this can say: that a ride done before a scene is one the app has
 * recorded, that a visit apart leaves nothing in the others, and that a choice
 * from a browser's own list reaches the app. The rules a script is held to have
 * Vitest cases beside their code. ⚠️ No case films a ride: its realistic world
 * takes over a minute to come up without a GPU.
 */

import { expect, test } from '@playwright/test';

import { CATEGORY_NAMES } from '../src/workouts/built-in';
import { TRAINER_NAME } from '../tools/capture/tutorial/radio-bench';
import { film } from './tutorial-film';

test.describe('a tutorial’s scenes — #5011', () => {
  test('films a ride already a minute old on a visit no other scene is on, and a choice from a list', async () => {
    const category = { field: 'Category' };
    const { words, shown } = await film([
      {
        id: 'riding',
        apart: true,
        open: '#/ride',
        paired: ['trainer'],
        before: [{ open: '#/ride' }, { tap: { button: 'Start recording' }, seconds: 60 }],
        steps: [{ seconds: 1 }],
      },
      { id: 'home', open: '#/', steps: [{ seconds: 1 }] },
      {
        id: 'choosing',
        open: '#/workouts?list=built-in',
        steps: [{ choose: { from: category, option: CATEGORY_NAMES.recovery } }],
      },
    ]);
    const [riding, home, chosen] = words;
    expect(riding).toMatch(/Elapsed\s+1:\d\d\b/u);
    expect(home).toContain('Nothing recorded yet');
    // The trainer paired for the scene before is there on that visit only.
    expect(riding).toContain(TRAINER_NAME);
    expect(home).not.toContain(TRAINER_NAME);
    const before = shown.find((each) => each.includes('built-in workouts'));
    expect(before).toMatch(/All \d+ built-in workouts/u);
    expect(chosen).toMatch(/\b\d of \d+ built-in workouts/u);
  });
});
