// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * Find your threshold, audited — #3683.
 *
 * - **Audited** (`a11y/audit.ts`'s rules) unanswered, half answered, with a
 *   suggestion, with the "From your rides" card, and after its *Set*.
 * - **One `h1`**, the shell's: the screen's own headings start at `h2`.
 * - **Each question is a `fieldset` with a `legend`**, its answers native
 *   radios inside labels, each reachable and operable by keyboard.
 * - **The suggestion is not a live region and does not take focus**: it is
 *   read on to, never announced over an answer.
 * - **Contrast in both palettes**: no colour is new here — the text is the
 *   page's ink and `oyl-muted`, the radios the accent and the buttons the
 *   design system's, all declared pairs `contrast.a11y.test.ts` holds in each
 *   palette. The laid-out 48 px targets are `find-threshold.browser.spec.ts`'s.
 */

import { unixSeconds, watts } from '@onyourleft/domain';
import { athleteId, type AthleteRecord } from '@onyourleft/store';
import { afterEach, describe, expect, it } from 'vitest';

import { auditAccessibility, formatViolations } from '../a11y/audit';
import { stubAnalysis, type StubAnalysis } from '../analysis/testing';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';
import { FindThresholdView } from './FindThresholdView';

const OWNER = athleteId('athlete-a');
/** 2026-12-03 12:00 UTC. */
const NOW = Date.UTC(2026, 11, 3, 12) / 1000;

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const ATHLETE = {
  id: OWNER,
  displayName: 'A',
  createdAt: unixSeconds(1),
  thresholdPower: watts(220),
} as AthleteRecord;

/** A port whose one ride, three days before {@link NOW}, holds 240 W for 21 minutes. */
function withARide(): StubAnalysis {
  return stubAnalysis(
    OWNER,
    [
      {
        activity: {
          id: 'ride-1',
          owner: OWNER,
          name: 'Tuesday',
          startedAt: unixSeconds(NOW - 3 * 86_400),
          startedAtTimeZone: 'UTC',
        } as never,
        power: Array.from({ length: 1260 }, () => watts(240)),
      },
    ],
    ATHLETE,
  );
}

async function screen(query: string, analysis: StubAnalysis = stubAnalysis(OWNER, [], ATHLETE)) {
  mounted = await mount(
    <main>
      <h1>Find your threshold</h1>
      <FindThresholdView analysis={analysis} query={query} now={() => NOW} />
    </main>,
  );
  for (let turn = 0; turn < 50 && document.querySelector('[data-oyl-rides-read]') === null; turn++)
    await settle();
}

const audit = (): string => formatViolations(auditAccessibility(document));

describe('Find your threshold passes the audit — #3683', () => {
  it.each([
    ['unanswered', ''],
    ['half answered', 'riding=most-weeks'],
    ['with a suggestion', 'riding=most-weeks&paced=well&time=hour'],
  ])('%s', async (_, query) => {
    await screen(query);
    expect(audit()).toBe('');
    expect(queryAll(document, 'h1')).toHaveLength(1);
  });

  it('asks each question as a fieldset with a legend, its answers native radios', async () => {
    await screen('');
    const fieldsets = queryAll<HTMLFieldSetElement>(document, 'fieldset');
    expect(fieldsets).toHaveLength(3);
    for (const fieldset of fieldsets) {
      expect(fieldset.querySelector(':scope > legend')?.textContent).not.toBe('');
      const radios = queryAll<HTMLInputElement>(fieldset, 'input[type="radio"]');
      expect(radios.length).toBeGreaterThan(1);
      // One group per question, each answer inside its own label.
      expect(new Set(radios.map((each) => each.name)).size).toBe(1);
      for (const radio of radios) expect(radio.closest('label')?.textContent).not.toBe('');
    }
  });

  it('operates each radio by keyboard', async () => {
    globalThis.location.hash = '#/workouts/find-threshold';
    await screen('');
    for (const radio of queryAll<HTMLInputElement>(document, 'input[type="radio"]')) {
      await activateWithKeyboard(radio);
    }
    // Each press is a navigation to the address with that answer.
    expect(globalThis.location.hash).toContain('time=hour');
    globalThis.location.hash = '';
  });

  it('puts the suggestion in no live region, under headings in order', async () => {
    await screen('riding=most-weeks&paced=well&time=hour');
    const suggestion = document.querySelector('[data-oyl-suggestion]');
    expect(suggestion?.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
    expect(suggestion?.querySelectorAll('[aria-live], [role="status"]')).toHaveLength(0);
    expect(queryAll(document, 'h1, h2, h3').map((each) => each.tagName)).toEqual([
      'H1',
      'H2',
      'H2',
      'H3',
      'H3',
      'H2',
    ]);
  });

  it('audits the From your rides card, and says Set’s answer once, live', async () => {
    await screen('', withARide());
    expect(document.querySelector('[data-oyl-history-offer]')).not.toBeNull();
    expect(audit()).toBe('');
    const set = queryAll<HTMLButtonElement>(document, 'button').find((each) =>
      (each.textContent ?? '').startsWith('Set 228 W'),
    );
    if (set === undefined) throw new Error('no Set button');
    await activateWithKeyboard(set);
    await settle();
    expect(queryAll(document, '[role="status"]')).toHaveLength(1);
    expect(audit()).toBe('');
  });
});
