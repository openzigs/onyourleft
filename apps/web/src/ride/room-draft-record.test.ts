// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { DRAFT_STRENGTH_TERM, draftStrengthText, noteDraftStrength } from './room-draft-record';

describe('the draft strength a ride in a room was ridden at — #4591', () => {
  it('keeps the lowest and the highest strength told, from the first', () => {
    let ridden = noteDraftStrength(undefined, 100);
    expect(ridden).toEqual({ minimumPercent: 100, maximumPercent: 100 });
    ridden = noteDraftStrength(ridden, 40);
    expect(ridden).toEqual({ minimumPercent: 40, maximumPercent: 100 });
    ridden = noteDraftStrength(ridden, 70);
    expect(ridden).toEqual({ minimumPercent: 40, maximumPercent: 100 });
    expect(noteDraftStrength({ minimumPercent: 40, maximumPercent: 60 }, 80)).toEqual({
      minimumPercent: 40,
      maximumPercent: 80,
    });
    expect(noteDraftStrength({ minimumPercent: 40, maximumPercent: 60 }, 0)).toEqual({
      minimumPercent: 0,
      maximumPercent: 60,
    });
  });

  it('is changed by nothing that is not a whole percent from 0 to 100', () => {
    const ridden = { minimumPercent: 40, maximumPercent: 60 };
    for (const bad of [-1, 101, 50.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(noteDraftStrength(ridden, bad), String(bad)).toBe(ridden);
      expect(noteDraftStrength(undefined, bad), String(bad)).toBeUndefined();
    }
  });

  it('says one figure, or the range when it changed', () => {
    expect(DRAFT_STRENGTH_TERM).toBe('Draft strength');
    expect(draftStrengthText({ minimumPercent: 50, maximumPercent: 50 })).toBe('50 %');
    expect(draftStrengthText({ minimumPercent: 0, maximumPercent: 100 })).toBe('0 to 100 %');
  });
});
