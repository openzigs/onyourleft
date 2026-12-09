// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * Workouts' threshold card, in the screen's header — #3838, Owner decision D4.
 *
 * Rendered by the real `AppShell` from the address, so what is asserted is
 * where a rider meets it: the title block of the Workouts screen with no
 * filter chosen, whichever list is shown, and the address its one link goes
 * to. The threshold is read through a stub analysis port here;
 * `threshold-card.store.test.tsx` reads it through the real store.
 */

import { unixSeconds, watts } from '@onyourleft/domain';
import { athleteId, type AthleteRecord } from '@onyourleft/store';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { stubAnalysis, type StubAnalysis } from '../analysis/testing';
import { stubRideController } from '../ride/testing';
import { AppShell } from '../shell/AppShell';
import { FIND_THRESHOLD_ROUTE, hrefFor, routeById } from '../shell/routes';
import type { CapabilityProbe } from '../support/bluetooth-support';
import { activateWithKeyboard, mount, settle, type Mounted } from '../testing/mount';
import { CARD_FIND_LINK, CARD_NONE_SET, CARD_TEST_LINK } from './find-threshold/text';
import { workoutStub } from './testing';

const OWNER = athleteId('athlete-a');
const NO_BLUETOOTH: CapabilityProbe = { bluetooth: undefined, secureContext: true };

let mounted: Mounted | undefined;

beforeEach(() => {
  // jsdom lays nothing out and has no `scrollIntoView`; the skip link calls it.
  Element.prototype.scrollIntoView = () => undefined;
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
});

function athlete(thresholdPower?: number): AthleteRecord {
  return {
    id: OWNER,
    displayName: 'A',
    createdAt: unixSeconds(1),
    ...(thresholdPower === undefined ? {} : { thresholdPower: watts(thresholdPower) }),
  };
}

function card(): HTMLElement | null {
  return document.querySelector<HTMLElement>('main > .oyl-view-head [data-oyl-threshold-card]');
}

async function until(done: () => boolean, what: string): Promise<void> {
  for (let turn = 0; !done(); turn += 1) {
    if (turn > 200) throw new Error(`never: ${what}`);
    await settle();
  }
}

/** The shell at `hash`, settled once its view and the card's read are both drawn. */
async function openAt(hash: string, analysis: StubAnalysis | undefined): Promise<void> {
  globalThis.location.hash = hash;
  mounted = await mount(
    <AppShell
      capabilities={NO_BLUETOOTH}
      rideController={stubRideController().controller}
      workouts={workoutStub(OWNER)}
      analysis={analysis}
    />,
  );
  await until(() => document.querySelector('[data-oyl-pane="list"]') !== null, 'the list pane');
}

describe('the threshold card on Workouts — #3838', () => {
  it('Category on All, no filter, no threshold: “Find your threshold”, in the header', async () => {
    await openAt('#/workouts?list=built-in', stubAnalysis(OWNER, [], athlete()));
    await until(() => card() !== null, 'the card');
    // No filter is chosen: the list is every built-in, the Category on All.
    const category = document.querySelector<HTMLSelectElement>('select[name="category"]');
    expect(category?.value).toBe('');
    expect(category?.selectedOptions[0]?.textContent).toBe('All');
    expect(document.querySelector('[data-oyl-clear-filters]')).toBeNull();

    expect(card()?.querySelector('[data-oyl-threshold-fact]')?.textContent).toBe(CARD_NONE_SET);
    const links = card()?.querySelectorAll('a') ?? [];
    expect(links).toHaveLength(1);
    expect(links[0]?.textContent).toBe(CARD_FIND_LINK);
    expect(links[0]?.getAttribute('href')).toBe(hrefFor(FIND_THRESHOLD_ROUTE));
  });

  it('Category on All, no filter, a threshold: “Test my threshold”, and the threshold in the header', async () => {
    await openAt('#/workouts?list=built-in', stubAnalysis(OWNER, [], athlete(230)));
    await until(() => card() !== null, 'the card');
    expect(document.querySelector<HTMLSelectElement>('select[name="category"]')?.value).toBe('');
    expect(card()?.querySelector('[data-oyl-threshold-fact]')?.textContent).toBe('Threshold 230 W');
    const links = card()?.querySelectorAll('a') ?? [];
    expect(links).toHaveLength(1);
    expect(links[0]?.textContent).toBe(CARD_TEST_LINK);
    expect(links[0]?.getAttribute('href')).toBe(hrefFor(FIND_THRESHOLD_ROUTE));
  });

  it('is on the rider’s own list too, which the screen opens on', async () => {
    await openAt('#/workouts', stubAnalysis(OWNER, [], athlete(230)));
    await until(() => card() !== null, 'the card');
    expect(document.querySelector('[data-oyl-pane="list"] h2')?.textContent).toBe('Saved workouts');
    expect(card()?.querySelector('a')?.textContent).toBe(CARD_TEST_LINK);
  });

  it('is on no other screen', async () => {
    await openAt('#/workouts', stubAnalysis(OWNER, [], athlete(230)));
    await until(() => card() !== null, 'the card');
    mounted?.unmount();
    mounted = undefined;
    globalThis.location.hash = hrefFor(routeById('analysis'));
    mounted = await mount(
      <AppShell
        capabilities={NO_BLUETOOTH}
        rideController={stubRideController().controller}
        analysis={stubAnalysis(OWNER, [], athlete(230))}
      />,
    );
    for (let turn = 0; turn < 10; turn += 1) await settle();
    expect(document.querySelector('main h1')?.textContent).toBe(routeById('analysis').title);
    expect(document.querySelector('[data-oyl-threshold-card]')).toBeNull();
  });

  for (const [rider, threshold, words] of [
    ['with no threshold', undefined, CARD_FIND_LINK],
    ['with a threshold', 230, CARD_TEST_LINK],
  ] as const) {
    it(`choosing it leads to Find your threshold, ${rider}`, async () => {
      await openAt('#/workouts?list=built-in', stubAnalysis(OWNER, [], athlete(threshold)));
      await until(() => card() !== null, 'the card');
      const link = card()?.querySelector('a');
      expect(link?.textContent).toBe(words);
      if (link === null || link === undefined) throw new Error('no link');
      await activateWithKeyboard(link);
      await until(
        () => document.querySelector('main h1')?.textContent === FIND_THRESHOLD_ROUTE.title,
        'the Find your threshold screen',
      );
      expect(globalThis.location.hash).toBe(hrefFor(FIND_THRESHOLD_ROUTE));
      // It belongs to Workouts' header alone: Find your threshold has none.
      expect(card()).toBeNull();
    });
  }

  it('says no number when the record could not be read, and keeps the way in — #3746', async () => {
    const analysis = stubAnalysis(OWNER, [], athlete(230));
    const failing: StubAnalysis = {
      ...analysis,
      store: { ...analysis.store, getAthlete: () => Promise.reject(new Error('refused')) },
    };
    await openAt('#/workouts', failing);
    await until(() => card() !== null, 'the card');
    expect(card()?.querySelector('[data-oyl-threshold-fact]')).toBeNull();
    expect(card()?.textContent).not.toContain(CARD_NONE_SET);
    expect(card()?.querySelector('a')?.textContent).toBe(CARD_FIND_LINK);
  });

  it('draws nothing while the record is being read, then the threshold, never “No threshold set” — #3838', async () => {
    const analysis = stubAnalysis(OWNER, [], athlete(230));
    let landed: (record: AthleteRecord) => void = () => undefined;
    const pending = new Promise<AthleteRecord>((resolve) => {
      landed = resolve;
    });
    const slow: StubAnalysis = {
      ...analysis,
      store: { ...analysis.store, getAthlete: () => pending },
    };
    await openAt('#/workouts', slow);
    for (let turn = 0; turn < 10; turn += 1) await settle();
    // The read has not landed: no card, and so no “No threshold set”.
    expect(card()).toBeNull();
    expect(document.body.textContent).not.toContain(CARD_NONE_SET);

    landed(athlete(230));
    await until(() => card() !== null, 'the card');
    expect(card()?.querySelector('[data-oyl-threshold-fact]')?.textContent).toBe('Threshold 230 W');
    expect(document.body.textContent).not.toContain(CARD_NONE_SET);
  });

  it('says “No threshold set” with no store at all', async () => {
    await openAt('#/workouts', undefined);
    await until(() => card() !== null, 'the card');
    expect(card()?.querySelector('[data-oyl-threshold-fact]')?.textContent).toBe(CARD_NONE_SET);
  });
});
