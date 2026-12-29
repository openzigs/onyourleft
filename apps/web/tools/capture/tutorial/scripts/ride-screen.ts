// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Tutorial 4, *What the ride screen shows* — #5011.
 *
 * ⚠️ **The spoken words are the maintainer's, approved on 2026-12-29, and are
 * not to be changed**, not by a word: `ride-tutorials.test.ts` holds them.
 */

import type { Card } from '../tutorial-cards';
import type { Look, TutorialScript } from '../tutorial-script';

const HELLO: Card = { kind: 'clip', clip: 'hello' };
const PRIMARY = '.oyl-hud__fields--primary';
const SECONDARY = '.oyl-hud__fields--secondary';
/** One of the four big numbers, from the left. */
const big = (nth: number): Look => ({ at: { css: `${PRIMARY} > div`, nth }, zoom: 2.2 });
const ROUTE = { css: '.oyl-hud__route' };
const PAUSE = { button: 'Pause' };
const FOCUS = {
  field:
    'Focus: power, cadence and heart rate large, with speed, average power, distance and ride time under them',
};
const TOTALS = {
  field:
    'The ride’s totals along the bottom: lap, route, distance to go, average speed, energy and climb',
};
const ADVANCED = { css: '[data-oyl-advanced="settings-ride-screen"] > summary' };

export const RIDE_SCREEN_TUTORIAL: TutorialScript = {
  id: 'ride-screen',
  title: 'What the ride screen shows',
  video: 4,
  scenes: [
    {
      id: 'hello',
      chapter: 'What you will have',
      ride: { capture: 'route-hud', from: 8 },
      steps: [
        { card: HELLO, seconds: 0.6 },
        { card: HELLO, say: ["Hi, it's Zigs."] },
        { say: ["Soon you'll read this screen at a glance, and set it up your way."] },
        { say: ["It's the one you see in the trainer game."] },
        { card: { kind: 'title' }, seconds: 2 },
      ],
    },
    {
      id: 'numbers',
      chapter: 'The big four',
      step: 1,
      ride: { capture: 'route-hud', from: 22 },
      steps: [
        { say: ['First, the big numbers.'], look: { at: { css: PRIMARY }, zoom: 1.4 } },
        {
          say: [
            'Power is how hard you push, averaged over three seconds,',
            "so it's easier to read.",
          ],
          look: big(0),
        },
        { say: ['Cadence is how many times your legs turn in a minute.'], look: big(1) },
        { say: ['Then heart rate.'], look: big(2) },
        { say: ['Then gradient, which is how steep the road is.'], look: big(3) },
        { say: ['Plus is uphill.', 'Minus is downhill.'] },
      ],
    },
    {
      id: 'rest',
      chapter: 'The rest of the screen',
      step: 2,
      ride: { capture: 'route-hud', from: 44 },
      steps: [
        {
          say: ['Smaller numbers show things like your speed,', 'how far is left, and your time.'],
          look: { at: { css: SECONDARY } },
        },
        {
          say: ['The route panel shows the hills, and where you are.'],
          look: { at: ROUTE },
        },
        { look: 'whole', seconds: 1.5 },
      ],
    },
    {
      id: 'tuck',
      chapter: 'Tuck a panel away',
      step: 3,
      ride: { capture: 'route-hud', from: 58, larger: true },
      steps: [
        {
          say: ['On a tablet, tap a panel to tuck it away.'],
          look: { at: ROUTE, zoom: 1.3 },
          tap: ROUTE,
        },
        {
          say: ['Tap its tab to bring it back.'],
          tap: { css: '[data-oyl-tab="route"]' },
        },
        { say: ['The game remembers for next time.'], look: 'whole', seconds: 4 },
      ],
    },
    {
      id: 'controls',
      chapter: 'Find Pause and End ride',
      step: 4,
      ride: { capture: 'route-hud', from: 3, screen: { controlsHide: true } },
      steps: [
        { say: ['Where did Pause and End ride go?'] },
        { say: ['They fade after a few seconds, so you can see the road.'] },
        { say: ['Touch the screen once to bring them back.'], tap: { css: 'canvas' } },
        { say: ['Then tap the one you want.'], look: { at: PAUSE }, tap: PAUSE },
        { seconds: 1.5 },
      ],
    },
    {
      id: 'focus',
      chapter: 'Full or Focus',
      step: 5,
      open: '#/',
      steps: [
        {
          say: ['Want a calmer screen?', 'Before you ride, open More,'],
          look: { at: { link: 'More' }, zoom: 1.25 },
          tap: { link: 'More' },
        },
        {
          say: ['then Settings,'],
          look: { at: { link: 'Settings' }, zoom: 1.25 },
          tap: { link: 'Settings' },
        },
        {
          say: ['then Ride screen.'],
          look: { at: { link: 'Ride screen' }, zoom: 1.25 },
          tap: { link: 'Ride screen' },
        },
        { say: ['Full shows every reading.'], look: { at: { field: 'Full: every reading' } } },
        {
          say: [
            'Focus makes power, cadence and heart rate large,',
            'with just four numbers below.',
          ],
          look: { at: FOCUS },
          tap: FOCUS,
        },
      ],
    },
    {
      id: 'focus-ride',
      ride: { capture: 'route-hud', from: 14, screen: { arrangement: 'focus' } },
      steps: [{ say: ['It changes on your next ride.'], seconds: 4 }],
    },
    {
      id: 'totals',
      chapter: 'Add your totals',
      step: 6,
      open: '#/settings/selected/ride-screen',
      steps: [
        { say: ['On a larger tablet, you can add a strip of totals,'], scroll: ADVANCED },
        { say: ['like average speed and climb.'], look: { at: ADVANCED } },
        { say: ["It's in the same settings, under Advanced."], tap: ADVANCED },
        { look: 'whole', scroll: TOTALS },
        { look: { at: TOTALS }, tap: TOTALS },
      ],
    },
    {
      id: 'totals-ride',
      ride: {
        capture: 'route-hud',
        from: 30,
        screen: { arrangement: 'focus', totalsStrip: true },
      },
      steps: [
        { look: { at: { css: '.oyl-hud__totals' } }, seconds: 2.5 },
        { say: ['Now try Focus on a short ride, and see which you like.'], look: 'whole' },
        {
          card: { kind: 'next', title: 'Why hills feel hard or easy' },
          say: ['Next, why hills feel hard or easy.'],
          seconds: 6,
        },
      ],
    },
  ],
};
