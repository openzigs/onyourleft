// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Tutorial 6, *Ride a workout* — #5011: the last of the set.
 *
 * ⚠️ **The spoken words are the maintainer's, approved on 2026-12-29, and are
 * not to be changed**, not by a word: `ride-tutorials.test.ts` holds them.
 */

import type { Card } from '../tutorial-cards';
import type { BeforeStep, TutorialScript } from '../tutorial-script';

const HELLO: Card = { kind: 'clip', clip: 'hello' };
const THRESHOLD = { field: 'Threshold power (W)' };
const SAVE_THRESHOLDS = { button: 'Save thresholds' };
const START = { button: 'Start' };
const PAUSE = { button: 'Pause' };
const RESUME = { button: 'Resume' };
const STOP = { button: 'Stop' };
const SAVE_RIDE = { button: 'Save ride' };
const END_AND_SAVE = { button: 'End workout and save' };
const EASY_SPIN = { link: 'Easy spin' };
const RIDE_IT = { link: 'Ride it' };
const TARGET = { css: '.oyl-workout-now__readings > *', nth: 0 };
const LEFT = { css: '.oyl-workout-now__readings > *', nth: 1 };
const EASED = { css: '.oyl-status--warning' };
const NEXT = { css: '.oyl-workout-now__next' };

/** Easy spin, started, with a made-up rider's threshold set for it. */
const EASY_SPIN_RUNNING: readonly BeforeStep[] = [
  { open: '#/analysis' },
  { type: { into: THRESHOLD, text: '200' } },
  { tap: SAVE_THRESHOLDS },
  { open: '#/ride?workout=built-in%3Arecovery-easy-spin' },
  { tap: START },
];

export const WORKOUTS_TUTORIAL: TutorialScript = {
  id: 'workouts',
  title: 'Ride a workout',
  video: 6,
  scenes: [
    {
      id: 'hello',
      chapter: 'What you will have',
      apart: true,
      open: '#/ride',
      paired: ['trainer', 'strap'],
      before: [...EASY_SPIN_RUNNING, { seconds: 400 }],
      steps: [
        { card: HELLO, seconds: 0.6 },
        { card: HELLO, say: ["Hi, it's Zigs."] },
        {
          say: ["Soon you'll know how to pick a workout,", 'start it, ease off and stop.'],
          look: { at: TARGET, and: LEFT, zoom: 1.4 },
        },
        { card: { kind: 'title' }, seconds: 1.5 },
      ],
    },
    {
      id: 'number',
      chapter: 'Set your number',
      step: 1,
      open: '#/',
      paired: ['trainer', 'strap'],
      steps: [
        { say: ['Workouts are sized from one number, your threshold power.'] },
        { say: ["That's the hardest effort you could hold for most of an hour."] },
        {
          say: ['Know yours?', 'Open History,'],
          look: { at: { link: 'History' }, zoom: 1.25 },
          tap: { link: 'History' },
        },
        {
          say: ['then Analysis,'],
          look: { at: { link: 'Analysis' }, zoom: 1.25 },
          tap: { link: 'Analysis' },
        },
        { scroll: THRESHOLD },
        {
          say: ['type it in,'],
          look: { at: THRESHOLD, and: SAVE_THRESHOLDS },
          type: { into: THRESHOLD, text: '200' },
        },
        { say: ['and tap Save thresholds.'], tap: SAVE_THRESHOLDS },
      ],
    },
    {
      id: 'find',
      apart: true,
      open: '#/workouts',
      paired: [],
      steps: [
        {
          say: ['If not, a link on the Workouts screen helps you find it.'],
          look: { at: { css: '[data-oyl-threshold-card]' }, zoom: 1.7 },
        },
      ],
    },
    {
      id: 'choose',
      chapter: 'Choose a workout',
      step: 2,
      open: '#/',
      steps: [
        {
          say: ['Open Ride,'],
          look: { at: { link: 'Ride' }, zoom: 1.25 },
          tap: { link: 'Ride' },
        },
        {
          say: ['then Workouts,'],
          look: { at: { link: 'Workouts' }, zoom: 1.25 },
          tap: { link: 'Workouts' },
        },
        {
          say: ['and tap Built-in workouts.'],
          look: { at: { link: 'Built-in workouts' }, zoom: 1.25 },
          tap: { link: 'Built-in workouts' },
        },
        {
          say: ['Pick a category'],
          look: { at: { field: 'Category' }, and: { field: 'Length' } },
          choose: { from: { field: 'Category' }, option: 'Recovery' },
        },
        {
          say: ['and a length.'],
          choose: { from: { field: 'Length' }, option: '30 min or less' },
        },
        {
          say: ['Easy spin is very easy riding from start to finish.'],
          look: { at: EASY_SPIN },
        },
        { say: ['Open it,'], tap: EASY_SPIN },
        {
          say: ['change the length if you like,'],
          look: { at: { field: 'Length', nth: 1 } },
          choose: { from: { field: 'Length', nth: 1 }, option: '45 min' },
        },
        { scroll: RIDE_IT },
        { say: ['and tap Ride it.'], look: { at: RIDE_IT }, tap: RIDE_IT },
      ],
    },
    {
      id: 'start',
      chapter: 'Start it',
      step: 3,
      steps: [
        { say: ['Tap Start.'], look: { at: START }, tap: START },
        {
          say: ['The app takes control of your trainer, and starts recording.'],
          look: 'whole',
        },
        { say: ["You'll see your target,"], look: { at: TARGET } },
        { say: ['the time left in this block,'], look: { at: LEFT } },
        { say: ["and what's next."], look: { at: NEXT } },
      ],
    },
    {
      id: 'steady',
      chapter: 'Keep your legs steady',
      step: 4,
      steps: [
        {
          say: ['In most blocks, the trainer holds the power for you.'],
          look: { at: { css: '.oyl-target-band' } },
        },
        { say: ["That's called ERG."], look: { at: { css: '.oyl-target-band__cue' } } },
        {
          say: ['You just keep your legs turning steadily.'],
          look: { at: { css: '.oyl-metric', nth: 1 } },
        },
        { say: ['Slow down, and the pedals get heavier,', 'so spin a little faster.'] },
      ],
    },
    {
      id: 'ease',
      chapter: 'Ease off',
      step: 5,
      steps: [
        { say: ['Too much?', 'Tap Pause,'], look: { at: PAUSE }, tap: PAUSE },
        { say: ['and the app eases your trainer to its lowest target.'], look: 'whole' },
        { look: { at: RESUME }, tap: RESUME },
        { bluetooth: { legs: 'slow' }, look: 'whole', seconds: 3 },
        {
          say: ['If your legs slow right down, the app eases the target for you.'],
          look: { at: EASED, and: TARGET, zoom: 1.4 },
          bluetooth: { legs: 'steady' },
        },
        {
          say: ['Pedal steadily, and it comes back.'],
          look: { at: TARGET, zoom: 1.4 },
          seconds: 6,
        },
      ],
    },
    {
      id: 'stop',
      chapter: 'Stop when you like',
      step: 6,
      steps: [
        {
          say: ['To stop early, tap End workout and save.'],
          look: { at: END_AND_SAVE },
          tap: END_AND_SAVE,
        },
        // The trainer is let go and the ride's last seconds are written first.
        { look: 'whole', seconds: 2 },
        {
          say: ['That ends the workout, asks your trainer to let go, and saves your ride.'],
          look: { at: { css: '[data-oyl-result-card]' }, zoom: 1.4 },
        },
        { say: ['Slow down gently before you get off.'], look: 'whole' },
      ],
    },
    {
      id: 'end',
      apart: true,
      open: '#/ride',
      paired: ['trainer', 'strap'],
      before: [...EASY_SPIN_RUNNING, { seconds: 1830 }],
      steps: [
        {
          say: ['Reached the end?', 'Your ride is still recording,'],
          look: { at: { css: '[data-oyl-workout-done]' }, zoom: 1.4 },
        },
        { say: ['so tap Stop,'], look: { at: STOP }, tap: STOP },
        { say: ['then Save ride.'], look: { at: SAVE_RIDE }, tap: SAVE_RIDE },
        { say: ['Now try Easy spin.'], look: 'whole' },
        { say: ["That's the last video in this set.", 'Enjoy the ride!'] },
        { card: { kind: 'clip', clip: 'bye' }, seconds: 2.8 },
        { card: { kind: 'end' }, seconds: 4 },
      ],
    },
  ],
};
