// SPDX-License-Identifier: AGPL-3.0-or-later

/** Tutorial 1 says what the maintainer approved, and shows the app's own words — #5010. */

import { describe, expect, it } from 'vitest';

import { connectionWords, PAIRING_STEPS } from '../../../../src/ride/SensorPairing';
import { LOOK_FOR_DEVICES } from '../../../../src/support/bluetooth-ask';
import { STRAP_NAME, TRAINER_NAME } from '../radio-bench';
import { cardWords } from '../tutorial-cards';
import { tutorialLines } from '../tutorial-script';
import { CONNECT_TUTORIAL } from './connect';

/** The maintainer's comment on #5010, 2026-12-28, a row of its table a line. */
const APPROVED = [
  "Hi, it's Zigs. In about ninety seconds, your trainer and your heart rate strap will be talking to On Your Left.",
  'First, wake everything up. Turn the pedals, and put your strap on. Then open More, and tap Devices. The first time on a phone or tablet, tap Look for my trainer and sensors, and allow Bluetooth.',
  'Start with the trainer. Tap Pair a smart trainer, and choose yours from the list.',
  "When it says Connected, you're there. Most trainers send your power and cadence too, so this may be all you need.",
  'Now your strap. Tap Pair a heart rate strap, and choose it. Every device has its own button, so you pair them one at a time.',
  'Not in the list? Another app or bike computer may be holding on to it. Disconnect it there, move closer, and try again.',
  "Using a web browser? Pair in Chrome or Edge on a computer. Safari and Firefox can't do it. On a phone or tablet, use the app: it remembers your devices, and reconnects by itself.",
  "That's it. You're connected. Next, let's take it for your first ride.",
];

describe('tutorial 1', () => {
  it('says the approved words, all of them and no others', () => {
    expect(tutorialLines(CONNECT_TUTORIAL).join(' ')).toBe(APPROVED.join(' '));
  });

  it('draws the app’s own words, and the made-up devices’ names', () => {
    const steps = CONNECT_TUTORIAL.scenes.flatMap((scene) => scene.steps);
    const drawn = steps.flatMap(({ card }) => (card === undefined ? [] : cardWords(card)));
    for (const state of ['reconnecting', 'connected'] as const) {
      for (const name of [TRAINER_NAME, STRAP_NAME]) {
        expect(drawn).toContain(`${name}: ${connectionWords(state)}`);
      }
    }
    const said = APPROVED.join(' ');
    for (const words of [
      LOOK_FOR_DEVICES,
      ...PAIRING_STEPS.filter(({ role }) => role === 'trainer' || role === 'heart-rate').map(
        ({ label }) => label,
      ),
    ]) {
      expect(said).toContain(`ap ${words}`);
      expect(JSON.stringify(steps)).toContain(`"button":"${words}"`);
    }
  });
});
