// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * A threshold test ride's own page, audited — Owner decision D2, #3834: the
 * estimate the Ride screen offered, drawn under the ride's summary at the
 * metric cards' size, with *Set my threshold to N W* as the page's one primary
 * and *Keep N W* beside it; each answer said once, live; and with
 * `a11y/audit.ts`'s rules clean before and after an answer. A ride that is not
 * a test is audited too, with no offer on it. No colour is new: the offer is
 * `ride/ThresholdOffer.tsx`, whose pairs `contrast.a11y.test.ts` holds.
 *
 * The ride is a stub (`detail/testing.ts`) whose blocks are the ramp test's
 * own, ridden for ten of its steps; the store round trip is
 * `ride/threshold-offer.store.test.tsx`'s.
 */

import {
  RAMP_TEST,
  seconds,
  unixSeconds,
  watts,
  type Watts,
  type WorkoutBlock,
} from '@onyourleft/domain';
import { athleteId, type Samples, type WorkoutBlockFact } from '@onyourleft/store';
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { auditAccessibility, formatViolations } from '../a11y/audit';
import { PRIMARY_BUTTON_SELECTOR } from '../a11y/button-hierarchy';
import { stubAnalysis } from '../analysis/testing';
import { installFakeIntersectionObserver, stubActivity, stubDetail } from '../detail/testing';
import { THRESHOLD_OFFER_TEXT } from '../ride/ThresholdOffer';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { estimateOfSavedTest } from '../workouts/threshold-test-result';
import { ActivityDetailView, READING_RIDE_TEXT } from './ActivityDetailView';

const OWNER = athleteId('athlete-a');
const STARTED = 1_760_000_000;
const THRESHOLD_NOW = watts(230);
/** 3 December 2026, midday UTC: the clock a Set is dated by (#3689). */
const SET_AT = unixSeconds(1_796_299_200);
/** Steps of the ramp ridden before the rider stopped. */
const STEPS = 10;

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/** A ramp test's rows and power: its warm-up, `steps` of its steps, and nothing after. */
function rampRide(steps = STEPS): { blocks: WorkoutBlockFact[]; power: Samples<'power'> } {
  const plan = RAMP_TEST.template;
  const blocks: WorkoutBlockFact[] = [];
  const power: (Watts | undefined)[] = [];
  let at = STARTED;
  // The ramp's blocks are all timed and hold no heart-rate zone, so each is a workout block as written.
  const asRidden = (block: unknown): WorkoutBlock => block as WorkoutBlock;
  const ride = (block: WorkoutBlock, watts_: number): void => {
    const length = (block as { readonly seconds: number }).seconds;
    blocks.push({
      outcome: 'ridden',
      block,
      startedAt: unixSeconds(at),
      elapsedTime: seconds(length),
      movingTime: seconds(length),
    });
    for (let second = 0; second < length; second += 1) power.push(watts(watts_));
    at += length;
  };
  for (const block of plan.warmUp) ride(asRidden(block), 150);
  plan.mainSet.blocks.forEach((block, index) => {
    if (index < steps) ride(asRidden(block), 140 + index * 20);
    else blocks.push({ outcome: 'skipped', block: asRidden(block) });
  });
  for (const block of plan.coolDown) blocks.push({ outcome: 'skipped', block: asRidden(block) });
  const series: Samples<'power'> = power;
  return { blocks, power: series };
}

async function page(test: boolean, steps = STEPS): Promise<ReturnType<typeof stubAnalysis>> {
  installFakeIntersectionObserver();
  const { blocks, power } = rampRide(steps);
  const detail = stubDetail(OWNER, {
    activity: stubActivity({
      name: 'Ramp test',
      rideFacts: {
        workoutBlocks: blocks,
        ...(test
          ? { thresholdTest: { test: 'ramp', firstBlock: 0, thresholdWatts: 230, against: 'own' } }
          : {}),
      },
    }),
    channels: { power },
    laps: [],
  });
  const analysis = {
    ...stubAnalysis(OWNER, [], {
      id: OWNER,
      displayName: 'A',
      createdAt: unixSeconds(1),
      thresholdPower: THRESHOLD_NOW,
    }),
    // #3689: the clock a Set is dated by.
    now: () => SET_AT,
  };
  mounted = await mount(
    <main>
      <h1>History</h1>
      <ActivityDetailView port={detail} analysis={analysis} activityId="ride-1" />
    </main>,
  );
  for (let turn = 0; turn < 40; turn += 1) {
    await settle();
    const text = document.body.textContent ?? '';
    if (!text.includes(READING_RIDE_TEXT) && (!test || offerShown())) break;
  }
  return analysis;
}

const offerShown = (): boolean => document.querySelector('[data-oyl-threshold-offer]') !== null;
const audit = (): string => formatViolations(auditAccessibility(document));

/** The estimate the page should show: the Ride screen's read of the same ride. */
function expected(): Watts {
  const { blocks, power } = rampRide();
  const offer = estimateOfSavedTest(
    { test: 'ramp', firstBlock: 0, thresholdWatts: 230, against: 'own' },
    { blocks, startedAt: unixSeconds(STARTED), sampleInterval: seconds(1), power },
  );
  if (offer.estimate.kind !== 'estimate') throw new Error('the fixture made no estimate');
  return offer.estimate.thresholdPower;
}

async function press(text: string): Promise<void> {
  const button = queryAll<HTMLButtonElement>(document, 'button').find(
    (each) => each.textContent === text,
  );
  if (button === undefined) throw new Error(`no button “${text}”`);
  await act(async () => {
    button.click();
    await Promise.resolve();
  });
  await settle();
}

describe('a threshold test ride’s page — D2, #3834', () => {
  it('shows the estimate big under its own heading, Set the page’s one primary, and audits clean', async () => {
    await page(true);
    const estimate = expected();
    const section = document.querySelector<HTMLElement>('[data-oyl-threshold-offer]');
    expect(section?.getAttribute('aria-labelledby')).toBe(section?.querySelector('h3')?.id);
    expect(section?.querySelector('.oyl-reading--metric')?.textContent).toBe(
      `${String(estimate)} W`,
    );
    // The page's other readings are a menu fact's size: the estimate is the largest number.
    expect(document.querySelectorAll('.oyl-reading--metric')).toHaveLength(1);
    expect(queryAll(document, PRIMARY_BUTTON_SELECTOR).map((each) => each.textContent)).toEqual([
      THRESHOLD_OFFER_TEXT.accept(estimate),
    ]);
    expect(queryAll(section ?? document, 'button').map((each) => each.textContent)).toEqual([
      THRESHOLD_OFFER_TEXT.accept(estimate),
      'Keep 230 W',
    ]);
    expect(audit()).toBe('');
  });

  it('Set writes once through the analysis port, says so once, live, and audits clean', async () => {
    const analysis = await page(true);
    const estimate = expected();
    await press(THRESHOLD_OFFER_TEXT.accept(estimate));
    for (let turn = 0; turn < 20 && analysis.thresholdWrites.length === 0; turn += 1) {
      await settle();
    }
    expect(analysis.thresholdWrites).toEqual([
      { thresholdPower: estimate, setBy: { how: 'ramp-test', at: SET_AT } },
    ]);
    expect(queryAll(document, '[role="status"]').map((each) => each.textContent)).toEqual([
      THRESHOLD_OFFER_TEXT.accepted(estimate),
    ]);
    expect(audit()).toBe('');
  });

  it('Keep writes nothing, says so once, live, and audits clean', async () => {
    const analysis = await page(true);
    await press('Keep 230 W');
    expect(analysis.thresholdWrites).toEqual([]);
    expect(queryAll(document, '[role="status"]').map((each) => each.textContent)).toEqual([
      THRESHOLD_OFFER_TEXT.kept,
    ]);
    expect(audit()).toBe('');
  });

  it('a test whose ride makes no estimate (one step): no offer — a refusal is the Ride screen’s', async () => {
    await page(true, 1);
    for (let turn = 0; turn < 20; turn += 1) await settle();
    expect(offerShown()).toBe(false);
    expect(document.body.textContent).not.toContain('No estimate this time');
    expect(audit()).toBe('');
  });

  it('a ride that is not a test: the same blocks and power, no offer, nothing primary', async () => {
    await page(false);
    for (let turn = 0; turn < 20; turn += 1) await settle();
    expect(offerShown()).toBe(false);
    expect(queryAll(document, PRIMARY_BUTTON_SELECTOR)).toHaveLength(0);
    expect(audit()).toBe('');
  });
});
