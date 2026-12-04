// SPDX-License-Identifier: AGPL-3.0-or-later

import { RAMP_TEST, TWENTY_MINUTE_TEST, watts } from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { bannedWordIn } from '../privacy/no-medical-wording';

import { protocolSentence, testStageOfBlock, type TestStage } from './test-protocol-text';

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
      "Ride until you can't hold it, then press End workout.";
    expect(protocolSentence('ramp', 'before', watts(250))).toBe(exact);
    expect(protocolSentence('ramp', 'warm-up', watts(250))).toBe(exact);
    expect(protocolSentence('ramp', 'before', watts(237))).toBe(
      'Ramp test: after the warm-up the target goes up by about 14 W each minute, from 142 W. ' +
        "Ride until you can't hold it, then press End workout.",
    );
  });

  it('says the ramp is over in its cool-down', () => {
    expect(protocolSentence('ramp', 'cool-down', watts(250))).toBe('The ramp is over. Spin easy.');
  });

  it('gives the ramp’s rule without watts when there is no number to give them from', () => {
    expect(protocolSentence('ramp', 'before', undefined)).toBe(
      'Ramp test: after the warm-up the target goes up a little each minute. ' +
        "Ride until you can't hold it, then press End workout.",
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

describe('which part of a test a block is in — #3681', () => {
  it('counts the template’s warm-up, effort and cool-down blocks, in that order', () => {
    for (const test of [RAMP_TEST, TWENTY_MINUTE_TEST]) {
      const { warmUp, mainSet, coolDown } = test.template;
      const total = warmUp.length + mainSet.blocks.length + coolDown.length;
      const stages = Array.from({ length: total }, (_, block) => testStageOfBlock(test, block));
      expect(stages).toEqual([
        ...warmUp.map(() => 'warm-up'),
        ...mainSet.blocks.map(() => 'effort'),
        ...coolDown.map(() => 'cool-down'),
      ]);
    }
  });
});
