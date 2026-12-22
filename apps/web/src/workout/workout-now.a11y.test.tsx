// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The Now card and the accessibility audit — #3658: on the Ride screen with
 * a running workout the page audits clean with the card in it; the card is
 * no live region and holds none (`RideAnnouncer` speaks the block change,
 * and a second voice is #445's defect); each reading's label and value are
 * heard as one sentence; and the reading order is the visual one — target,
 * time left, now, holding, next.
 *
 * ⚠️ Contrast is not measured here — jsdom resolves no custom property. The
 * card paints `ink` and `inkMuted` on `surface`, pairs `tokens.ts` already
 * declares, and `contrast.a11y.test.ts` walks them.
 */

import { expandWorkout, seconds, thresholdShare } from '@onyourleft/domain';
import { athleteId } from '@onyourleft/store';
import { afterEach, describe, expect, it } from 'vitest';

import { auditAccessibility, formatViolations } from '../a11y/audit';
import type { RideWorkoutSnapshot } from '../ride/controller';
import { ridingSnapshot, stubRideController } from '../ride/testing';
import { RideView } from '../views/RideView';
import { mount, settle, type Mounted } from '../testing/mount';
import { workoutStub } from '../workouts/testing';

const ATHLETE = athleteId('athlete-a');

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const workout = (overrides: Partial<RideWorkoutSnapshot> = {}): RideWorkoutSnapshot => ({
  name: 'Sweet spot',
  status: 'running',
  elapsedSeconds: 300,
  totalSeconds: 1200,
  holdingWatts: 150,
  nowRiding: '10 min at 60%',
  fault: undefined,
  rescue: undefined,
  thresholdWatts: 250,
  hasControl: true,
  targetConfirmed: true,
  live: { power: 140, heartRate: undefined, cadence: 90 },
  timeline: expandWorkout({
    name: 'Sweet spot',
    blocks: [
      { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) },
      { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.8) },
    ],
  }),
  ...overrides,
});

async function page(snapshot: RideWorkoutSnapshot): Promise<Element> {
  const stub = stubRideController(ridingSnapshot());
  stub.set({ workout: snapshot });
  mounted = await mount(
    <main>
      <h1>Ride</h1>
      <RideView controller={stub.controller} workouts={workoutStub(ATHLETE, [])} />
    </main>,
  );
  await settle();
  const card = document.querySelector('[data-oyl-workout-now]');
  if (card === null) throw new Error('no Now card on the Ride screen');
  return card;
}

/**
 * What a screen reader reads of an element, in order: text, skipping every
 * `aria-hidden` subtree — the visible spans a hidden sentence stands for —
 * with a pause between blocks.
 */
function heard(root: Element): string {
  const parts: string[] = [];
  const walk = (node: Node): void => {
    if (node instanceof Element && node.getAttribute('aria-hidden') === 'true') return;
    if (node.nodeType === Node.TEXT_NODE) parts.push(node.textContent ?? '');
    // A paragraph or a block ends a phrase, as a screen reader pauses there.
    const block = node instanceof HTMLDivElement || node instanceof HTMLParagraphElement;
    if (block) parts.push(' ');
    node.childNodes.forEach(walk);
    if (block) parts.push(' ');
  };
  walk(root);
  return parts.join('').replaceAll(/\s+/g, ' ').trim();
}

describe.each([
  ['running', workout()],
  ['paused', workout({ status: 'paused' })],
  ['with control lost', workout({ hasControl: false })],
  ['in the last block', workout({ elapsedSeconds: 900, nowRiding: '10 min at 80%' })],
  // #3664: the countdown's line is ordinary text, not a live region.
  ['counting down to the next block', workout({ elapsedSeconds: 593 })],
  ['counting down to the end', workout({ elapsedSeconds: 1193, nowRiding: '10 min at 80%' })],
] as const)('the Now card on the Ride screen, %s — #3658', (_, snapshot) => {
  it('is there, and the page audits clean', async () => {
    await page(snapshot);
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it('is no live region and holds none, and has no heading of its own', async () => {
    const card = await page(snapshot);
    expect(card.closest('[aria-live], [role="status"], [role="alert"], [role="log"]')).toBeNull();
    expect(
      card.querySelectorAll('[aria-live], [role="status"], [role="alert"], [role="log"]'),
    ).toHaveLength(0);
    expect(card.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')).toHaveLength(0);
  });

  it('hides no focusable thing from a screen reader', async () => {
    const card = await page(snapshot);
    for (const hidden of card.querySelectorAll('[aria-hidden="true"]')) {
      expect(hidden.querySelector('a, button, input, select, textarea, [tabindex]')).toBeNull();
    }
  });
});

describe('what a screen reader hears of the countdown — #3664', () => {
  it('the line as it is seen, once, and nothing else said', async () => {
    const card = await page(workout({ elapsedSeconds: 593 }));
    const line = card.querySelector('[data-oyl-countdown]');
    if (line === null) throw new Error('no countdown line at 7 s left');
    expect(heard(line)).toBe('Next in 0:07: 10 min at 80% · 200 W');
    expect(line.closest('[aria-live]')).toBeNull();
  });
});

describe('what a screen reader hears of the card — #3658', () => {
  it('each label and its value as one sentence, in the order they are seen', async () => {
    const card = await page(workout());
    expect(heard(card)).toBe(
      'Target: 150 W Left in this block: 5:00 Now: 10 min at 60% · block 1 of 2 Holding 150 W. ' +
        'Next: 10 min at 80% · 200 W Riding — 5 min of 20 min',
    );
  });

  it('says there is no confirmed target, rather than reading out a dash', async () => {
    const card = await page(workout({ hasControl: false }));
    expect(heard(card)).toMatch(/^Target: none confirmed Left in this block: 5:00 /);
    // The dash is drawn, and hidden from the ear: it is read as "dash" or as nothing.
    expect(heard(card).split(' Left in this block')[0]).not.toContain('—');
  });

  it('keeps the sentences that were there before it', async () => {
    await page(workout());
    const text = document.body.textContent ?? '';
    expect(text).toContain('Now: 10 min at 60%');
    expect(text).toContain('Holding 150 W.');
    expect(text).toContain('Riding — 5 min of 20 min');
  });
});
