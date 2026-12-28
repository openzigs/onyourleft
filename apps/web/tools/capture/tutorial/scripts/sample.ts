// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A sample that tries everything a tutorial can do — #5009. It is not a
 * tutorial and is never published: its lines say what the tool is doing, not
 * how the app is used. The real ones are written, and approved line by line,
 * from #5010 on.
 */

import type { TutorialScript } from '../tutorial-script';

export const SAMPLE_TUTORIAL: TutorialScript = {
  id: 'sample',
  title: 'Sample film',
  scenes: [
    {
      id: 'touch',
      chapter: 'A touch and a zoom',
      open: '#/more',
      steps: [
        { say: ['This is a sample, made to try the camera.'] },
        { say: ['Here is a touch.'], tap: { link: 'Devices' } },
        {
          say: ['Here is a zoom, with a ring.', 'The picture waits for each line.'],
          look: { at: { button: 'Pair a smart trainer', nth: 1 } },
          tap: { button: 'Pair a smart trainer', nth: 1 },
        },
        { look: 'whole', seconds: 2 },
      ],
    },
    {
      id: 'devices',
      chapter: 'Made-up devices',
      steps: [
        {
          say: ['The sample trainer drops its link.'],
          look: { at: { css: '.oyl-pairing__row', nth: 0 }, zoom: 1.4 },
          bluetooth: { trainer: 'lost' },
          seconds: 5,
        },
        { tap: { button: 'Forget Demo trainer' } },
        { bluetooth: { trainer: 'refused' } },
        {
          say: ['Now it will not connect.'],
          look: 'whole',
          tap: { button: 'Pair a smart trainer', nth: 1 },
          seconds: 6,
        },
      ],
    },
    {
      id: 'typing',
      chapter: 'A scroll and some typing',
      // The group's own address: on a phone, Settings opens on its list of them.
      open: '#/settings/selected/you',
      steps: [
        { say: ['Here is a scroll.'], scroll: { field: 'Your weight (kg)' } },
        {
          say: ['And here is some typing.'],
          look: { at: { field: 'Your weight (kg)' } },
          type: { into: { field: 'Your weight (kg)' }, text: '68' },
        },
        { tap: { button: 'Save weight' }, seconds: 4 },
      ],
    },
    {
      id: 'ride',
      chapter: 'A ride',
      ride: { capture: 'route-hud', from: 14 },
      steps: [
        { say: ['A sample ride can be filmed too.'], seconds: 4 },
        {
          say: ['The end of the sample.'],
          look: { at: { css: '.oyl-hud__fields--primary' }, zoom: 2 },
        },
        { look: 'whole', seconds: 4 },
      ],
    },
  ],
};
