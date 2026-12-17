// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * `useOwnThresholds` — #3746: `read` is the gate on a link's starting point
 * (`views/RideView.tsx`), so it must say what was read for THIS port and
 * version, and a failed read must say it failed. The thresholds are read from
 * the real store, written through the store's own threshold write.
 */

import { watts } from '@onyourleft/domain';
import { openActivityStore, type ActivityStore } from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { mount, settle, type Mounted } from '../testing/mount';
import { useOwnThresholds, type OwnThresholds } from './own-thresholds';
import type { AnalysisPort } from './store-port';

let harness: StoreHarness;
let mounted: Mounted | undefined;
const opened: ActivityStore[] = [];
let seen: OwnThresholds | undefined;

beforeEach(async () => {
  harness = createStoreHarness();
  await seedAthletes(harness);
  seen = undefined;
});

afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  for (const store of opened.splice(0)) store.close();
  await harness.destroy();
});

function Probe({
  analysis,
  version,
}: {
  readonly analysis: AnalysisPort | undefined;
  readonly version: number;
}): JSX.Element {
  seen = useOwnThresholds(analysis, version);
  return <output />;
}

/** A port on a connection of its own, whose reads wait until released. */
function heldPort(): { readonly port: AnalysisPort; readonly release: () => void } {
  const store = openActivityStore(harness.databaseName);
  opened.push(store);
  const waiting: (() => void)[] = [];
  const port: AnalysisPort = {
    athleteId: ATHLETE_A,
    store: new Proxy(store, {
      get: (target, key, receiver): unknown =>
        key === 'getAthlete'
          ? async (id: typeof ATHLETE_A) => {
              await new Promise<void>((resolve) => {
                waiting.push(resolve);
              });
              return target.getAthlete(id);
            }
          : (Reflect.get(target, key, receiver) as unknown),
    }),
  };
  return {
    port,
    release: () => {
      for (const resolve of waiting.splice(0)) resolve();
    },
  };
}

const setPower = (power: number): Promise<unknown> =>
  harness.write((store) => store.setAthleteThresholds(ATHLETE_A, { thresholdPower: watts(power) }));

async function turns(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await settle();
}

describe('useOwnThresholds — #3746', () => {
  it('a new version is not read until it has been read again', async () => {
    await setPower(150);
    const { port, release } = heldPort();
    mounted = await mount(<Probe analysis={port} version={0} />);
    expect(seen?.read).toBe(false);
    release();
    await turns();
    expect(seen).toEqual({ power: 150, heartRate: undefined, read: true, failed: false });

    await setPower(120);
    await mounted.rerender(<Probe analysis={port} version={1} />);
    await turns();
    // Held: the old number is kept for the screen, but it is not read for version 1.
    expect(seen).toEqual({ power: 150, heartRate: undefined, read: false, failed: false });
    release();
    await turns();
    expect(seen).toEqual({ power: 120, heartRate: undefined, read: true, failed: false });
  });

  it('a new port is not read until it has been read', async () => {
    await setPower(150);
    const first = heldPort();
    mounted = await mount(<Probe analysis={first.port} version={0} />);
    first.release();
    await turns();
    expect(seen?.read).toBe(true);

    const second = heldPort();
    await mounted.rerender(<Probe analysis={second.port} version={0} />);
    await turns();
    expect(seen?.read).toBe(false);
    second.release();
    await turns();
    expect(seen).toEqual({ power: 150, heartRate: undefined, read: true, failed: false });
  });

  it('a read that fails is read, and failed; the next one that succeeds is not failed', async () => {
    await setPower(150);
    const store = openActivityStore(harness.databaseName);
    opened.push(store);
    const failing: AnalysisPort = {
      athleteId: ATHLETE_A,
      store: new Proxy(store, {
        get: (target, key, receiver): unknown =>
          key === 'getAthlete'
            ? () => Promise.reject(new Error('the store is closed'))
            : (Reflect.get(target, key, receiver) as unknown),
      }),
    };
    mounted = await mount(<Probe analysis={failing} version={0} />);
    await turns();
    expect(seen).toEqual({ power: undefined, heartRate: undefined, read: true, failed: true });

    const { port, release } = heldPort();
    await mounted.rerender(<Probe analysis={port} version={0} />);
    await turns();
    expect(seen?.failed).toBe(false);
    expect(seen?.read).toBe(false);
    release();
    await turns();
    expect(seen).toEqual({ power: 150, heartRate: undefined, read: true, failed: false });
  });

  it('no store: read, with nothing set and nothing failed', async () => {
    mounted = await mount(<Probe analysis={undefined} version={0} />);
    await turns();
    expect(seen).toEqual({ power: undefined, heartRate: undefined, read: true, failed: false });
  });
});

describe('useOwnThresholds — the threshold power maximum', () => {
  it('reads a stored threshold above the maximum as not set, so no workout rides against it', async () => {
    // Saved before the maximum existed; `setAthleteThresholds` now refuses it,
    // so the row is written as it would have been then.
    await harness.write(async (store) => {
      const athlete = await store.getAthlete(ATHLETE_A);
      if (athlete === undefined) throw new Error('seeded athlete missing');
      await store.putAthlete({ ...athlete, thresholdPower: watts(2000) });
    });
    const store = openActivityStore(harness.databaseName);
    opened.push(store);
    mounted = await mount(<Probe analysis={{ athleteId: ATHLETE_A, store }} version={0} />);
    await turns();
    expect(seen).toEqual({ power: undefined, heartRate: undefined, read: true, failed: false });
  });
});
