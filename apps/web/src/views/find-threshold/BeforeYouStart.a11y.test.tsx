// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * *Before you start*, audited — #3684.
 *
 * - **Audited** (`a11y/audit.ts`'s rules) for a rider with a threshold, one
 *   with a starting point, and one whose typed starting point is refused.
 * - **Headings in order**: the shell's one `h1`, the step's `h2`, then `h3`s.
 * - **The number field has a visible label**, and its refusal is tied to it
 *   by `aria-describedby` and said once: one `alert`, and nothing else live.
 * - **The refused primary keeps its description**: a button in the tab
 *   order, `aria-disabled`, described by the reason.
 * - **Contrast in both palettes**: no colour is new here. The text is the
 *   page's ink and `oyl-muted`, the field `oyl-input` and the buttons the
 *   design system's, all declared pairs `contrast.a11y.test.ts` holds in each
 *   palette. The laid-out 48 px targets are `find-threshold.browser.spec.ts`'s.
 */

import { kilograms, unixSeconds, watts } from '@onyourleft/domain';
import { athleteId, type AthleteRecord } from '@onyourleft/store';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { auditAccessibility, formatViolations } from '../../a11y/audit';
import { PRIMARY_BUTTON_SELECTOR } from '../../a11y/button-hierarchy';
import { stubAnalysis, type StubAnalysis } from '../../analysis/testing';
import { useRoute } from '../../shell/useRoute';
import { mount, queryAll, settle, typeInto, type Mounted } from '../../testing/mount';
import { STARTING_POINT_LABEL } from '../../workouts/find-threshold/text';
import { FindThresholdView } from '../FindThresholdView';

const OWNER = athleteId('athlete-a');
const STEP =
  '#/workouts/find-threshold?riding=now-and-then&paced=no&time=half-hour&test=ramp&step=ready';

let mounted: Mounted | undefined;

beforeEach(() => {
  globalThis.location.hash = STEP;
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
});

function Routed({ analysis }: { readonly analysis: StubAnalysis }): JSX.Element {
  const match = useRoute();
  return (
    <main>
      <h1>Find your threshold</h1>
      <FindThresholdView analysis={analysis} query={match.query} now={() => 1_800_000_000} />
    </main>
  );
}

async function screen(athlete: Partial<AthleteRecord>): Promise<void> {
  const record = { id: OWNER, displayName: 'A', createdAt: unixSeconds(1), ...athlete };
  mounted = await mount(<Routed analysis={stubAnalysis(OWNER, [], record)} />);
  for (let turn = 0; turn < 50 && document.querySelector('[data-oyl-rides-read]') === null; turn++)
    await settle();
  for (let turn = 0; turn < 3; turn += 1) await settle();
}

const audit = (): string => formatViolations(auditAccessibility(document));
const field = (): HTMLInputElement => {
  const found = document.querySelector<HTMLInputElement>('input[type="number"]');
  if (found === null) throw new Error('no field');
  return found;
};

describe('Before you start passes the audit — #3684', () => {
  it('for a rider with a threshold: audited, headings in order', async () => {
    await screen({ thresholdPower: watts(250) });
    expect(document.querySelector('[data-oyl-before-you-start]')).not.toBeNull();
    expect(audit()).toBe('');
    expect(queryAll(document, 'h1, h2, h3').map((each) => each.tagName)).toEqual([
      'H1',
      'H2',
      'H3',
      'H3',
      'H3',
    ]);
    expect(queryAll(document, '[aria-live], [role="status"], [role="alert"]')).toHaveLength(0);
  });

  it('with a starting point: audited, the field labelled and described by its hint', async () => {
    await screen({ mass: kilograms(75) });
    expect(audit()).toBe('');
    expect(queryAll(document, 'h1, h2, h3').map((each) => each.tagName)).toEqual([
      'H1',
      'H2',
      'H3',
      'H3',
      'H3',
      'H3',
    ]);
    const input = field();
    const label = document.querySelector<HTMLLabelElement>(`label[for="${input.id}"]`);
    expect(label?.textContent).toBe(STARTING_POINT_LABEL);
    expect(input.getAttribute('aria-invalid')).toBeNull();
    const described = (input.getAttribute('aria-describedby') ?? '').split(' ');
    expect(described).toHaveLength(1);
    expect(document.getElementById(described[0] ?? '')?.textContent).toContain('Lower is safer');
  });

  it('a refused starting point: tied to the field, said once, and the primary keeps it', async () => {
    await screen({ mass: kilograms(75) });
    await typeInto(field(), '600');
    for (let turn = 0; turn < 3; turn += 1) await settle();
    expect(audit()).toBe('');
    const alerts = queryAll(document, '[role="alert"]');
    expect(alerts).toHaveLength(1);
    expect(queryAll(document, '[aria-live], [role="status"]')).toHaveLength(0);
    const reason = alerts[0];
    const input = field();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect((input.getAttribute('aria-describedby') ?? '').split(' ')).toContain(reason?.id);
    // The disclosure holding the field is open, so the reason is in view.
    expect(input.closest('details')?.open).toBe(true);
    const primaries = queryAll<HTMLButtonElement>(document, PRIMARY_BUTTON_SELECTOR);
    expect(primaries).toHaveLength(1);
    const primary = primaries[0];
    expect(primary?.tagName).toBe('BUTTON');
    expect(primary?.disabled).toBe(false);
    expect(primary?.getAttribute('aria-disabled')).toBe('true');
    expect(primary?.getAttribute('aria-describedby')).toBe(reason?.id);
    // Reachable, so its description is heard.
    primary?.focus();
    expect(document.activeElement).toBe(primary);
  });
});
