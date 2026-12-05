// SPDX-License-Identifier: AGPL-3.0-or-later

import { watts } from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { bannedWordIn } from '../privacy/no-medical-wording';

import { protocolSentence, startingPointSentence, type TestStage } from './test-protocol-text';

const STAGES: readonly TestStage[] = ['before', 'warm-up', 'effort', 'cool-down'];

describe('what a threshold test asks of the rider, in one sentence — #3681', () => {
  it('says the owner’s sentence for the ramp’s effort, with the step in watts', () => {
    expect(protocolSentence('ramp', 'effort', watts(250))).toBe(
      "Ramp: +15 W each minute. Ride until you can't hold it.",
    );
  });

  it('says "about" when the rounded steps are not all the same size', () => {
    expect(protocolSentence('ramp', 'effort', watts(237))).toBe(
      "Ramp: about +14 W each minute. Ride until you can't hold it.",
    );
  });

  it('says the whole ramp before it and in its warm-up, from its first step', () => {
    const exact =
      'Ramp test: after the warm-up the target goes up by 15 W each minute, from 150 W. ' +
      "Ride until you can't hold it, then press Stop the test.";
    expect(protocolSentence('ramp', 'before', watts(250))).toBe(exact);
    expect(protocolSentence('ramp', 'warm-up', watts(250))).toBe(exact);
    expect(protocolSentence('ramp', 'before', watts(237))).toBe(
      'Ramp test: after the warm-up the target goes up by about 14 W each minute, from 142 W. ' +
        "Ride until you can't hold it, then press Stop the test.",
    );
  });

  it('says the ramp is over in its cool-down', () => {
    expect(protocolSentence('ramp', 'cool-down', watts(250))).toBe('The ramp is over. Spin easy.');
  });

  it('gives the ramp’s rule without watts when there is no number to give them from', () => {
    expect(protocolSentence('ramp', 'before', undefined)).toBe(
      'Ramp test: after the warm-up the target goes up a little each minute. ' +
        "Ride until you can't hold it, then press Stop the test.",
    );
    expect(protocolSentence('ramp', 'effort', undefined)).toBe(
      "Ramp: the target goes up each minute. Ride until you can't hold it.",
    );
  });

  it('says the 20-minute test’s rule, and nothing yet about what the trainer holds (#3686)', () => {
    const before =
      '20-minute test: after the warm-up, ride 20 minutes as hard as you can hold for all of ' +
      'them. You set the pace.';
    expect(protocolSentence('twenty-minute', 'before', watts(250))).toBe(before);
    expect(protocolSentence('twenty-minute', 'warm-up', watts(250))).toBe(before);
    expect(protocolSentence('twenty-minute', 'effort', watts(250))).toBe(
      '20 minutes, your pace: as hard as you can hold to the end.',
    );
    expect(protocolSentence('twenty-minute', 'cool-down', watts(250))).toBe(
      'The 20 minutes are over. Spin easy.',
    );
    for (const stage of STAGES) {
      expect(protocolSentence('twenty-minute', stage, watts(250))).not.toMatch(/trainer/i);
    }
  });

  it('names no load-metric mark, no three-letter name and no banned word', () => {
    for (const test of ['ramp', 'twenty-minute'] as const) {
      for (const stage of STAGES) {
        for (const against of [watts(250), watts(237), undefined]) {
          const sentence = protocolSentence(test, stage, against);
          expect(sentence, sentence).not.toMatch(/\b(?:NP|TSS|IF|CTL|ATL|TSB|FTP)\b/);
          expect(bannedWordIn(sentence), sentence).toBeUndefined();
        }
      }
    }
  });
});

describe('the line above a test ridden from a starting point — #3682', () => {
  it('says the number, that the rider chose it, what it sizes, and that it is not saved', () => {
    expect(startingPointSentence('ramp', watts(150))).toBe(
      'This test will be ridden from a starting point of 150 W, which you chose. ' +
        'It sizes the warm-up and the steps. It is not saved as your threshold.',
    );
    expect(startingPointSentence('twenty-minute', watts(180))).toBe(
      'This test will be ridden from a starting point of 180 W, which you chose. ' +
        'It sizes the warm-up and the openers. It is not saved as your threshold.',
    );
  });

  it('names no load-metric mark, no three-letter name and no banned word', () => {
    for (const test of ['ramp', 'twenty-minute'] as const) {
      const sentence = startingPointSentence(test, watts(150));
      expect(sentence, sentence).not.toMatch(/\b(?:NP|TSS|IF|CTL|ATL|TSB|FTP)\b/);
      expect(bannedWordIn(sentence), sentence).toBeUndefined();
    }
  });
});
