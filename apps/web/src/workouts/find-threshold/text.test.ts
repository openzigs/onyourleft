// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Every sentence the Find your threshold screen says, held to the project's
 * wording rules — #3683: no load-metric mark and not the three-letter name
 * (ADR 0048 D-12), none of ADR 0048's banned words, and no claim of being
 * validated or accurate (ADR 0030 R6).
 */

import { watts } from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { bannedWordIn } from '../../privacy/no-medical-wording';
import * as TEXT from './text';

/** Every string `text.ts` exports, walked into arrays, records and functions. */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') {
    // Each sentence function takes watts or a test; ask it with every one.
    const said = (value as (given: unknown) => unknown).bind(undefined);
    return [watts(228), 'ramp', 'twenty-minute']
      .map((given) => said(given))
      .filter((text): text is string => typeof text === 'string' && !text.includes('undefined'));
  }
  if (Array.isArray(value)) return value.flatMap(strings);
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(strings);
  return [];
}

// The headings take a test and its minutes, so the walk above cannot ask
// them; today's lengths (`before-you-start.ts` §`aboutMinutes`) are added.
const ALL = [
  ...Object.values(TEXT).flatMap(strings),
  TEXT.testTitle('ramp', 30),
  TEXT.otherTitle('twenty-minute', 50),
];
const MARKS = /\b(?:NP|TSS|IF|CTL|ATL|TSB|FTP)\b/;

describe('the Find your threshold wording — #3683', () => {
  it('reads every string, functions included', () => {
    expect(ALL.length).toBeGreaterThan(30);
    expect(ALL).toContain('Set 228 W as my threshold');
    expect(ALL).toContain('Or: 20-minute test · about 50 minutes');
  });

  it.each(ALL)('“%s” carries no mark, banned word or claim', (text) => {
    expect(text).not.toMatch(MARKS);
    expect(text).not.toMatch(/functional threshold/i);
    expect(bannedWordIn(text)).toBeUndefined();
    expect(text).not.toMatch(/\bvalidat/i);
    expect(text).not.toMatch(/\baccura/i);
  });

  it('would catch each rule it states', () => {
    expect('Find your FTP').toMatch(MARKS);
    expect(bannedWordIn('Ask before any medical test')).toBe('medical');
  });
});
