// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Tutorial 2, *Your first ride* — #5011.
 *
 * ⚠️ **The spoken words are the maintainer's, approved on 2026-12-29, and are
 * not to be changed**, not by a word: `ride-tutorials.test.ts` holds them. A
 * long sentence is only split into two captions.
 */

import type { Card } from '../tutorial-cards';
import type { BeforeStep, TutorialScript } from '../tutorial-script';

const HELLO: Card = { kind: 'clip', clip: 'hello' };
const START = { button: 'Start recording' };
const LAP = { button: 'Lap' };
const PAUSE = { button: 'Pause' };
const RESUME = { button: 'Resume' };
const STOP = { button: 'Stop' };
const SAVE = { button: 'Save ride' };

/** The trainer and the strap paired, and nobody pedalling yet. */
const PAIRED_AND_STILL: readonly BeforeStep[] = [
  { bluetooth: { legs: 'still' } },
  { open: '#/devices' },
  { tap: { button: 'Pair a smart trainer', nth: 0 } },
  { tap: { button: 'Pair a heart rate strap' } },
];

export const FIRST_RIDE_TUTORIAL: TutorialScript = {
  id: 'first-ride',
  title: 'Your first ride',
  video: 2,
  scenes: [
    {
      id: 'hello',
      chapter: 'What you will have',
      apart: true,
      open: '#/ride',
      paired: ['trainer', 'strap'],
      before: [{ open: '#/ride' }, { tap: START, seconds: 754 }],
      steps: [
        { card: HELLO, seconds: 0.6 },
        { card: HELLO, say: ["Hi, it's Zigs."] },
        {
          say: [
            "In about two minutes, you'll know how to record a ride,",
            'mark a lap, and save it.',
          ],
        },
        { card: { kind: 'title' }, say: ["Everything's connected, so hop on."] },
      ],
    },
    {
      id: 'open',
      chapter: 'Open Ride',
      step: 1,
      open: '#/',
      paired: [],
      before: PAIRED_AND_STILL,
      steps: [
        {
          say: ['Open Ride, and start pedaling.'],
          look: { at: { link: 'Ride' } },
          tap: { link: 'Ride' },
        },
        { look: { at: { css: '.oyl-metric', nth: 0 }, and: { css: '.oyl-metric', nth: 1 } } },
        { bluetooth: { legs: 'steady' } },
        { say: ['Your numbers come alive.'] },
        {
          say: ['Power is how hard you push, in watts.'],
          look: { at: { css: '.oyl-metric', nth: 0 } },
        },
        {
          say: ['Cadence is how fast your legs turn.'],
          look: { at: { css: '.oyl-metric', nth: 1 } },
        },
      ],
    },
    {
      id: 'start',
      chapter: 'Start recording',
      step: 2,
      steps: [
        { say: ['Ready?', 'Tap Start recording.'], look: { at: START }, tap: START },
        {
          say: ['The clock starts, and your ride is kept on this device as you go.'],
          look: { at: { css: '.oyl-ride__clock' } },
        },
        {
          say: [
            'There are no hills on this kind of ride,',
            'so use your gears to make it harder or easier.',
          ],
          look: 'whole',
        },
      ],
    },
    {
      id: 'lap',
      chapter: 'Mark a lap',
      step: 3,
      steps: [
        { say: ['Want to mark a hard effort?', 'Tap Lap.'], look: { at: LAP }, tap: LAP },
        { say: ['Tap it again at the end.'], tap: LAP },
        {
          say: ["You'll see your laps with the ride afterward."],
          look: { at: { css: '.oyl-status--info' } },
        },
      ],
    },
    {
      id: 'pause',
      chapter: 'Take a break',
      step: 4,
      steps: [
        { say: ['Need a drink?', 'Tap Pause.'], look: { at: PAUSE }, tap: PAUSE },
        { say: ['Then tap Resume to carry on.'], look: { at: RESUME }, tap: RESUME },
        {
          say: [
            'Forgot to pause?',
            'After ten seconds without movement, your moving time stops by itself.',
          ],
          look: { at: { css: '.oyl-ride__clock' } },
        },
        { say: ['Pedal, and it starts again.'] },
      ],
    },
    {
      id: 'stop',
      chapter: 'Stop and save',
      step: 5,
      steps: [
        { say: ['All done?', 'Slow down gently, and tap Stop.'], look: { at: STOP }, tap: STOP },
        {
          say: ['The app asks: End this ride?'],
          look: { at: { css: '[data-oyl-end-ride]' }, zoom: 1.3 },
        },
        {
          say: ['Tap Save ride to keep it, or Keep riding to go back.'],
          look: { at: SAVE, and: { button: 'Keep riding' } },
        },
        {
          say: ['Discard ride deletes it.', "The app checks first, because you can't get it back."],
          look: { at: { button: 'Discard ride' } },
        },
        { look: { at: SAVE }, tap: SAVE },
      ],
    },
    {
      id: 'find',
      chapter: 'Find your ride',
      step: 6,
      steps: [
        {
          say: ['Saved!', "Here's your moving time, distance and average power."],
          look: { at: { css: '[data-oyl-result-card]' }, zoom: 1.4 },
        },
        {
          say: ['To see it again, open History,'],
          look: { at: { link: 'History' } },
          tap: { link: 'History' },
        },
        {
          say: ['then Activities.'],
          look: { at: { link: 'Activities' } },
          tap: { link: 'Activities' },
        },
        {
          say: ['Your newest ride is at the top.'],
          look: { at: { css: '.oyl-activity-card', nth: 0 }, zoom: 1.4 },
        },
        { say: ['Now try your own: ride for five minutes, and mark one lap.'], look: 'whole' },
        {
          card: { kind: 'next', title: 'No power, no cadence or no resistance?' },
          say: ["Next, let's fix missing power, cadence or resistance."],
          seconds: 6,
        },
      ],
    },
  ],
};
