// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Tutorial 3, *No power, no cadence or no resistance?* — #5011.
 *
 * ⚠️ **The spoken words are the maintainer's, approved on 2026-12-29, and are
 * not to be changed**, not by a word: `ride-tutorials.test.ts` holds them.
 *
 * Every message on the app's screens is the app's own answer to the made-up
 * devices. The road's message has no such screen, as a filmed ride has no
 * trainer, so it is a drawing with the app's words, which the test holds to
 * the app's.
 */

import type { Card } from '../tutorial-cards';
import type { Look, TutorialScript } from '../tutorial-script';

const HELLO: Card = { kind: 'clip', clip: 'hello' };
const POWER: Look = { at: { css: '.oyl-metric', nth: 0 }, zoom: 2 };
const PAIR_TRAINER = { button: 'Pair a smart trainer' };
const PAIR_CADENCE = { button: 'Pair a speed or cadence sensor' };
const CHECK_AGAIN = { button: 'Check again for Bluetooth support' };
const ASK = { button: 'Ask the trainer for control' };

/** A device's own settings, drawn: no real one's look. */
const settings = (on: boolean): Card => ({
  kind: 'panel',
  as: 'phone',
  title: 'Settings',
  toggle: { name: 'Bluetooth', on },
});

/** Another app with the trainer, drawn, as in tutorial 1. */
const otherApp = (state: string, button?: string): Card => ({
  kind: 'panel',
  as: 'phone',
  title: 'Another app',
  lines: [`Demo trainer: ${state}`],
  ...(button === undefined ? {} : { button }),
});

/** The trainer maker's own app, drawn: no maker's name or look. */
const makersApp = (lines: readonly string[], button: string): Card => ({
  kind: 'panel',
  as: 'phone',
  title: 'Your trainer’s own app',
  lines,
  button,
});

/** The trainer game's message about the road, in the app's words: `ride-tutorials.test.ts` holds them. */
const road = (...lines: readonly string[]): Card => ({
  kind: 'panel',
  as: 'window',
  title: 'The road is not reaching your trainer',
  lines,
});
const WORKOUT = 'A workout is driving your trainer';
const NOT_CONTROLLED = 'Your trainer is paired but cannot be controlled';

export const NO_POWER_TUTORIAL: TutorialScript = {
  id: 'no-power',
  title: 'No power, no cadence or no resistance?',
  video: 3,
  scenes: [
    {
      id: 'hello',
      chapter: 'What you will have',
      open: '#/ride',
      paired: ['strap'],
      steps: [
        { card: HELLO, seconds: 0.6 },
        { card: HELLO, say: ["Hi, it's Zigs."] },
        { say: ['See a dash where a number should be?'], look: POWER },
        { say: ["Or can't feel the hills?"] },
        { card: { kind: 'title' }, say: ["Soon you'll know what to check."] },
      ],
    },
    {
      id: 'unpaired',
      chapter: 'Read the note',
      step: 1,
      open: '#/ride',
      steps: [
        { say: ['On the Ride screen, read the note by the missing number.'], look: POWER },
        {
          say: ['No sensor paired?', 'Open More,'],
          look: { at: { link: 'More' }, zoom: 1.25 },
          tap: { link: 'More' },
        },
        {
          say: ['then Devices, and pair it.'],
          look: { at: { link: 'Devices' }, zoom: 1.25 },
          tap: { link: 'Devices' },
        },
      ],
    },
    {
      id: 'waiting',
      open: '#/ride',
      paired: [],
      before: [
        { bluetooth: { legs: 'still' } },
        { open: '#/devices' },
        { tap: { ...PAIR_TRAINER, nth: 0 } },
      ],
      steps: [
        {
          say: ['Waiting for the first reading?', 'Turn the pedals.'],
          look: POWER,
          bluetooth: { legs: 'steady' },
        },
        { seconds: 1.5 },
        { bluetooth: { legs: 'still' }, seconds: 4 },
        { say: ['Unavailable means the readings have stopped.'] },
        {
          say: ['Wake the sensor, and bring it closer.'],
          bluetooth: { legs: 'steady' },
          seconds: 4,
        },
      ],
    },
    {
      id: 'bluetooth-off',
      chapter: 'Check Bluetooth',
      step: 2,
      open: '#/devices',
      before: [{ bluetooth: { radio: 'off' } }],
      steps: [
        {
          say: ['Does the app say Bluetooth is off?'],
          look: { at: { css: '.oyl-status--warning' }, zoom: 1.4 },
        },
        {
          card: settings(false),
          say: ["Turn it on in your device's settings."],
          press: 'Bluetooth',
        },
        { card: settings(true), bluetooth: { radio: 'on' }, seconds: 1.2 },
        // The app keeps its answer until it is asked again.
        { look: { at: CHECK_AGAIN }, tap: CHECK_AGAIN, seconds: 2.5 },
      ],
    },
    {
      id: 'not-allowed',
      open: '#/devices',
      paired: [],
      before: [
        { bluetooth: { trainer: 'blocked' } },
        { open: '#/devices' },
        { tap: { ...PAIR_TRAINER, nth: 0 } },
      ],
      steps: [
        {
          say: ['Did you say no when asked to allow it?'],
          look: { at: { css: '.oyl-status--warning' }, zoom: 1.4 },
        },
        { say: ['Change that in your device or browser settings.'] },
        { bluetooth: { trainer: 'ready' } },
        {
          say: ['Then try again.'],
          look: { at: { ...PAIR_TRAINER, nth: 0 } },
          tap: { ...PAIR_TRAINER, nth: 0 },
          seconds: 3,
        },
      ],
    },
    {
      id: 'held',
      chapter: 'Look for another app',
      step: 3,
      open: '#/ride',
      paired: ['trainer'],
      before: [{ bluetooth: { trainer: 'held' } }],
      steps: [
        { say: ['Is there power, but no resistance?'], look: POWER },
        {
          card: otherApp('Connected', 'Disconnect'),
          say: ['Another app or a bike computer may have control of your trainer.'],
        },
        {
          card: otherApp('Connected', 'Disconnect'),
          say: ['Disconnect it there, or turn the trainer off and on.'],
          press: 'Disconnect',
        },
        { card: otherApp('Disconnected'), seconds: 1.2 },
        { bluetooth: { trainer: 'ready' } },
        {
          say: ['Then open Ride, and tap Ask the trainer for control.'],
          look: { at: ASK },
          tap: ASK,
          seconds: 5,
        },
      ],
    },
    {
      id: 'cadence',
      chapter: 'No cadence',
      step: 4,
      open: '#/devices',
      steps: [
        { say: ['Power, but no cadence?'] },
        { say: ['Your trainer may not send it, but a cadence sensor can.'] },
        { scroll: PAIR_CADENCE },
        { say: ['In Devices, tap Pair a speed or cadence sensor.'], look: { at: PAIR_CADENCE } },
        { seconds: 1.5 },
      ],
    },
    {
      id: 'hills',
      chapter: "Can't feel the hills",
      step: 5,
      ride: { capture: 'route-hud', from: 14 },
      steps: [
        { card: road(), say: ['In the trainer game, look for a message about your trainer.'] },
        {
          card: road(WORKOUT),
          say: ['A workout may be running, so the hills have to wait.'],
        },
        { card: road(WORKOUT), say: ['End it on the Ride screen first.'] },
        {
          card: road(WORKOUT, NOT_CONTROLLED),
          say: ["Or your trainer may be one the app can't control."],
        },
        { say: ['You can still ride, using your gears.'], seconds: 4 },
      ],
    },
    {
      id: 'wrong',
      chapter: 'Do the numbers look wrong?',
      step: 6,
      open: '#/devices',
      paired: ['trainer', 'strap'],
      steps: [
        { say: ['Your trainer may need calibration, a check of its own readings.'] },
        {
          card: makersApp(['Demo trainer: Connected', 'Ridden for 10 minutes'], 'Calibrate'),
          say: ["That's done in its maker's app, after ten minutes of riding."],
          press: 'Calibrate',
        },
        {
          card: makersApp(['Demo trainer: Connected', 'Calibrated'], 'Disconnect'),
          say: ['Disconnect it there, then come back.'],
          press: 'Disconnect',
        },
        {
          say: ['Now open Devices, and see that everything says Connected.'],
          look: {
            at: { css: '.oyl-pairing__row', nth: 0 },
            and: { css: '.oyl-pairing__row', nth: 1 },
          },
        },
        {
          card: { kind: 'next', title: 'What the ride screen shows' },
          say: ['Next, the ride screen.'],
          seconds: 6,
        },
      ],
    },
  ],
};
