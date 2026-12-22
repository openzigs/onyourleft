// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * Find your threshold's "From your rides" card, through the REAL store —
 * #3683.
 *
 * Rides are written through the public path (`putActivity`, `putStreamSet`)
 * on one connection; the screen reads on a connection of its own; and what a
 * press wrote is read back the way a rider would read it, on the Analysis
 * screen over a store opened after every other handle was closed — never from
 * the object the card wrote. The harness seeds three athletes, so a read that
 * is not scoped to the rider has someone else's ride to find.
 */

import { beatsPerMinute, unixSeconds, watts, type Watts } from '@onyourleft/domain';
import {
  openActivityStore,
  type ActivityStore,
  type AthleteId,
  type NewStreamSet,
} from '@onyourleft/store';
import {
  ATHLETE_A,
  ATHLETE_B,
  createStoreHarness,
  rideFor,
  seedAthletes,
  streamSetFor,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { THRESHOLD_OFFER_TEXT } from '../ride/ThresholdOffer';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';
import { HISTORY_HEADING, setFromHistoryText } from '../workouts/find-threshold/text';
import { AnalysisView } from './AnalysisView';
import { FindThresholdView } from './FindThresholdView';

const DAY = 86_400;
/** 2026-12-03 12:00 UTC. */
const NOW = Date.UTC(2026, 11, 3, 12) / 1000;
const THRESHOLD_BEFORE = 210;

let harness: StoreHarness;
let mounted: Mounted | undefined;
const opened: ActivityStore[] = [];

beforeEach(async () => {
  harness = createStoreHarness();
  await seedAthletes(harness);
  await harness.write((store) =>
    store.setAthleteThresholds(ATHLETE_A, {
      thresholdPower: watts(THRESHOLD_BEFORE),
      thresholdHeartRate: beatsPerMinute(170),
    }),
  );
});

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  for (const store of opened.splice(0)) store.close();
  await harness.destroy();
});

/** A store on a connection of its own, as a page opens one. */
function freshStore(): ActivityStore {
  const store = openActivityStore(harness.databaseName);
  opened.push(store);
  return store;
}

/** One ride for `owner`, `daysAgo` before {@link NOW}, at `power` W for 1300 s. */
async function writeRide(owner: AthleteId, daysAgo: number, power: number): Promise<void> {
  const startedAt = unixSeconds(NOW - daysAgo * DAY);
  const ride = rideFor(owner, { startedAt, hasPosition: true });
  const positions = streamSetFor(ride, {
    sampleCount: 1300,
    channels: ['latitude', 'longitude'],
    startedAt,
  });
  const streams: NewStreamSet = {
    ...positions,
    channels: {
      ...positions.channels,
      power: Array.from({ length: 1300 }, (): Watts => watts(power)),
    },
  };
  await harness.write(async (store) => {
    await store.putActivity(ride);
    await store.putStreamSet(streams);
  });
}

async function untilSettled(done: () => boolean): Promise<void> {
  for (let turn = 0; !done(); turn += 1) {
    if (turn > 200) throw new Error('the screen never settled');
    await settle();
  }
}

/** The screen for `owner`, read on a fresh connection, settled. */
async function openScreen(owner: AthleteId = ATHLETE_A): Promise<void> {
  mounted = await mount(
    <FindThresholdView
      analysis={{ athleteId: owner, store: freshStore() }}
      query="riding=most-weeks&paced=well&time=hour"
      now={() => NOW}
    />,
  );
  // Both reads are done: the rider's threshold line is drawn and the rides were read.
  await untilSettled(
    () =>
      (document.body.textContent ?? '').includes('Yours is set to') &&
      document.querySelector('[data-oyl-rides-read]') !== null,
  );
}

function card(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-oyl-history-offer]');
}

/** Close everything, as a reload does, and read the Analysis screen's threshold on a fresh store. */
async function analysisThresholdAfterReload(): Promise<string> {
  mounted?.unmount();
  for (const store of opened.splice(0)) store.close();
  await harness.discard();
  mounted = await mount(<AnalysisView port={{ athleteId: ATHLETE_A, store: freshStore() }} />);
  const field = (): HTMLInputElement | null =>
    document.querySelector<HTMLInputElement>('#oyl-threshold-power');
  await untilSettled(() => (field()?.value ?? '') !== '');
  return field()?.value ?? '';
}

describe('From your rides — #3683', () => {
  it('Set: a best 20 minutes of 240 W offers 228 W, and the Analysis screen reads 228 W from a fresh store', async () => {
    await writeRide(ATHLETE_A, 3, 240);
    await openScreen();
    expect(card()?.querySelector('h2')?.textContent).toBe(HISTORY_HEADING);
    expect(card()?.textContent).toContain('Your best 20 minutes in the last six weeks was 240 W');
    const set = queryAll<HTMLButtonElement>(card() ?? document, 'button').find(
      (each) => each.textContent === setFromHistoryText(watts(228)),
    );
    if (set === undefined) throw new Error('no Set button');
    await activateWithKeyboard(set);
    await untilSettled(() =>
      (document.body.textContent ?? '').includes(THRESHOLD_OFFER_TEXT.accepted(watts(228))),
    );
    expect(document.body.textContent).toContain('Yours is set to 228 W.');

    expect(await analysisThresholdAfterReload()).toBe('228');
    // Only the power changed: the threshold heart rate is the one set before.
    const athlete = await harness.read((store) => store.getAthlete(ATHLETE_A));
    expect(athlete?.thresholdHeartRate).toBe(170);
    // #3689: stored as from the rider's rides, on the screen's clock.
    expect(athlete?.thresholdPowerSetBy).toStrictEqual({ how: 'from-rides', at: NOW });
  });

  it('pressing nothing: the threshold is unchanged on a fresh store', async () => {
    await writeRide(ATHLETE_A, 3, 240);
    await openScreen();
    expect(card()).not.toBeNull();
    expect(await analysisThresholdAfterReload()).toBe(String(THRESHOLD_BEFORE));
  });

  it('an estimate from rides above the threshold maximum is not offered', async () => {
    // 700 W held for the window estimates above 600 W, which the store would
    // refuse; the card is not drawn, so there is no *Set* that can only fail.
    await writeRide(ATHLETE_A, 3, 700);
    await openScreen();
    expect(card()).toBeNull();
    const onDisk = await harness.read((store) => store.getAthlete(ATHLETE_A));
    expect(onDisk?.thresholdPower).toBe(THRESHOLD_BEFORE);
  });

  it('with no rides, there is no "From your rides" section at all', async () => {
    await openScreen();
    expect(card()).toBeNull();
    expect(queryAll(document, 'h2').map((each) => each.textContent)).not.toContain(HISTORY_HEADING);
  });

  it('athlete B’s rides never make a card for athlete A', async () => {
    await writeRide(ATHLETE_B, 3, 320);
    await openScreen(ATHLETE_A);
    expect(card()).toBeNull();
    mounted?.unmount();

    await writeRide(ATHLETE_A, 5, 240);
    await openScreen(ATHLETE_A);
    expect(card()?.textContent).toContain('240 W');
    expect(card()?.textContent).not.toContain('320');
    expect(card()?.textContent).not.toContain('304');
  });
});
