// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * How and when the threshold was set, on the Analysis screen — #3689,
 * audited with `a11y/audit.ts`'s rules in its longest state (past eight weeks,
 * the re-test sentence said). It is plain text in the field's own
 * description, read after its label, never a live region: it is read when
 * the rider comes to the threshold and interrupts nothing. No colour is new:
 * it is the form's own hint (`oyl-muted oyl-field-hint`), a pair
 * `contrast.a11y.test.ts` holds in both palettes.
 */

import { beatsPerMinute, unixSeconds, watts } from '@onyourleft/domain';
import { athleteId } from '@onyourleft/store';
import { afterEach, describe, expect, it } from 'vitest';

import { auditAccessibility, formatViolations } from '../a11y/audit';
import { stubAnalysis } from '../analysis/testing';
import { mount, settle, type Mounted } from '../testing/mount';

import { AnalysisView } from './AnalysisView';

const OWNER = athleteId('athlete-a');
/** 3 December 2026, midday UTC. */
const SET_AT = unixSeconds(1_796_299_200);

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

describe('how the threshold was set, for a screen-reader user — #3689', () => {
  it('is the power field’s description, plain text, and the screen audits clean', async () => {
    mounted = await mount(
      <main>
        <h1>Analysis</h1>
        <AnalysisView
          port={{
            ...stubAnalysis(OWNER, [], {
              id: OWNER,
              displayName: 'A',
              createdAt: unixSeconds(1),
              thresholdPower: watts(250),
              thresholdHeartRate: beatsPerMinute(170),
              thresholdPowerSetBy: { how: 'twenty-minute-test', at: SET_AT },
            }),
            now: () => unixSeconds(SET_AT + 70 * 86_400),
          }}
        />
      </main>,
    );
    for (let turn = 0; turn < 5; turn += 1) await settle();
    const line = document.querySelector<HTMLElement>('[data-oyl-threshold-set-by]');
    expect(line?.textContent).toBe(
      'Set from a 20-minute test on 3 December 2026. That was 10 weeks ago. A fresh test ' +
        'keeps workout targets right for you.',
    );
    const field = document.querySelector('#oyl-threshold-power');
    const described = (field?.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent);
    expect(described[0]).toBe(line?.textContent);
    expect(line?.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });
});
