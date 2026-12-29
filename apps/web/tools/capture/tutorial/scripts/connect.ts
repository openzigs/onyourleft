// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Tutorial 1, *Connect your trainer and sensors* — #5010.
 *
 * ⚠️ **The spoken words are the maintainer's, approved on 2026-12-28, and are
 * not to be changed**, not by a word: `connect.test.ts` holds them. A long
 * sentence is only split into two captions.
 */

import type { Card } from '../tutorial-cards';
import type { TutorialScript } from '../tutorial-script';

const HELLO: Card = { kind: 'clip', clip: 'hello' };
const TRAINER = { text: 'Demo trainer: Connected' };
const STRAP = { text: 'Demo strap: Connected' };
/** The cards of the trainer and the strap, side by side. */
const BOTH = {
  at: { css: '.oyl-pairing__row', nth: 0 },
  and: { css: '.oyl-pairing__row', nth: 1 },
};
/** The Devices screen's first *Pair a smart trainer*: with nothing paired it has two. */
const PAIR_TRAINER = { button: 'Pair a smart trainer', nth: 0 };
const PAIR_STRAP = { button: 'Pair a heart rate strap' };

/** Another app with the trainer, drawn: no real app's name or look. */
const otherApp = (state: string, button?: string): Card => ({
  kind: 'panel',
  as: 'phone',
  title: 'Another app',
  lines: [`Demo trainer: ${state}`],
  ...(button === undefined ? {} : { button }),
});

/** This app on a phone, in its own words for a device (`SensorPairing.tsx` §`connectionWords`). */
const phoneApp = (state: string): Card => ({
  kind: 'panel',
  as: 'phone',
  title: 'On Your Left',
  lines: [`Demo trainer: ${state}`, `Demo strap: ${state}`],
});

type Mark = 'yes' | 'no' | undefined;
const browsers = (chromeAndEdge: Mark, safariAndFirefox: Mark): Card => ({
  kind: 'marks',
  items: [
    ...['Chrome', 'Edge'].map((name) => ({ name, mark: chromeAndEdge })),
    ...['Safari', 'Firefox'].map((name) => ({ name, mark: safariAndFirefox })),
  ].map(({ name, mark }) => (mark === undefined ? { name } : { name, mark })),
});

export const CONNECT_TUTORIAL: TutorialScript = {
  id: 'connect',
  title: 'Connect your trainer and sensors',
  video: 1,
  scenes: [
    {
      id: 'hello',
      chapter: 'What you will have',
      open: '#/devices',
      paired: ['trainer', 'strap'],
      steps: [
        // The film's wave, begun so that her name falls where she says it (`footage.ts`).
        { card: HELLO, seconds: 0.6 },
        { card: HELLO, say: ["Hi, it's Zigs."] },
        {
          say: [
            'In about ninety seconds,',
            'your trainer and your heart rate strap will be talking to On Your Left.',
          ],
          look: BOTH,
        },
      ],
    },
    {
      id: 'wake',
      // No screen of its own: the title comes in over the one before it.
      steps: [
        {
          card: { kind: 'title' },
          say: ['First, wake everything up.', 'Turn the pedals, and put your strap on.'],
        },
      ],
    },
    {
      id: 'menu',
      chapter: 'Open Devices',
      step: 1,
      open: '#/',
      paired: [],
      steps: [
        {
          say: ['Then open More, and tap Devices.'],
          look: { at: { link: 'More' }, zoom: 1.25 },
          tap: { link: 'More' },
        },
        { look: { at: { link: 'Devices' }, zoom: 1.25 }, tap: { link: 'Devices' } },
      ],
    },
    {
      id: 'first-time',
      app: 'phone',
      open: '#/devices',
      steps: [
        {
          say: [
            'The first time on a phone or tablet,',
            'tap Look for my trainer and sensors, and allow Bluetooth.',
          ],
          look: { at: { button: 'Look for my trainer and sensors' } },
          tap: { button: 'Look for my trainer and sensors' },
        },
        {
          card: { kind: 'panel', as: 'window', title: 'Allow Bluetooth?', button: 'Allow' },
          press: 'Allow',
        },
      ],
    },
    {
      id: 'trainer',
      chapter: 'Pair your trainer',
      step: 2,
      open: '#/devices',
      steps: [
        {
          say: [
            'Start with the trainer.',
            'Tap Pair a smart trainer, and choose yours from the list.',
          ],
          look: { at: PAIR_TRAINER },
          tap: PAIR_TRAINER,
        },
        { card: { kind: 'devices', names: ['Demo trainer'] }, press: 'Demo trainer' },
        {
          say: [
            "When it says Connected, you're there.",
            'Most trainers send your power and cadence too, so this may be all you need.',
          ],
          look: { at: TRAINER, zoom: 2 },
        },
      ],
    },
    {
      id: 'strap',
      chapter: 'Pair your strap',
      step: 3,
      steps: [
        {
          say: ['Now your strap.', 'Tap Pair a heart rate strap, and choose it.'],
          look: { at: PAIR_STRAP },
          tap: PAIR_STRAP,
        },
        { card: { kind: 'devices', names: ['Demo strap'] }, press: 'Demo strap' },
        {
          say: ['Every device has its own button, so you pair them one at a time.'],
          look: { at: STRAP, zoom: 1.5 },
        },
      ],
    },
    {
      id: 'missing',
      chapter: 'Not in the list?',
      open: '#/devices',
      paired: ['strap'],
      steps: [
        { look: { at: PAIR_TRAINER }, tap: PAIR_TRAINER },
        { card: { kind: 'devices', names: [] }, say: ['Not in the list?'], press: 'Close' },
        {
          say: ['Another app or bike computer may be holding on to it.'],
          look: { at: { css: '.oyl-status--warning' } },
        },
        {
          card: otherApp('Connected', 'Disconnect'),
          say: ['Disconnect it there, move closer, and try again.'],
          press: 'Disconnect',
        },
        { card: otherApp('Disconnected'), seconds: 1.2 },
      ],
    },
    {
      id: 'browsers',
      chapter: 'Which browsers can pair',
      steps: [
        { card: browsers(undefined, undefined), say: ['Using a web browser?'] },
        { card: browsers('yes', undefined), say: ['Pair in Chrome or Edge on a computer.'] },
        { card: browsers('yes', 'no'), say: ["Safari and Firefox can't do it."] },
        {
          card: phoneApp('Reconnecting…'),
          say: [
            'On a phone or tablet, use the app: it remembers your devices, and reconnects by itself.',
          ],
        },
        { card: phoneApp('Connected'), seconds: 1.2 },
      ],
    },
    {
      id: 'done',
      chapter: 'You are connected',
      open: '#/devices',
      paired: ['trainer', 'strap'],
      steps: [
        { say: ["That's it.", "You're connected."], look: BOTH },
        {
          card: { kind: 'next', title: 'Your first ride' },
          say: ["Next, let's take it for your first ride."],
          seconds: 6,
        },
      ],
    },
  ],
};
