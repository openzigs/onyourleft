// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * What the sync panel says when the privacy-zone sweep after a sync (#4283)
 * could not take something off, or could not check it (#4472). The sweep ends
 * after the sync has reported (#4470), so its sentence arrives after the
 * sync's own; a sweep with nothing wrong adds nothing.
 */

import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { auditAccessibility, formatViolations } from '../a11y/audit';
import type { ZoneSweep } from '../instance/leaderboard-port';
import type { SyncReport } from '../instance/sync';
import { SYNC_REFUSAL_TEXT, type SyncOutcome, type SyncPort } from '../instance/sync-port';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import {
  SYNC_CONTROL_LABEL,
  SYNC_ZONE_SWEEP_FAILED_TEXT,
  SyncPanel,
  sweepFailed,
  syncReportLines,
} from './SyncPanel';

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const NOTHING: SyncReport = {
  pulled: 0,
  pushed: 0,
  itemsPulled: 0,
  itemsPushed: 0,
  summariesPushed: 0,
  deletedOnInstance: 0,
  hiddenOnInstance: 0,
  consentsPushed: 0,
  consentsPulled: 0,
  offersSent: 0,
  textsPulled: 0,
  textsPushed: 0,
  textsHiddenOnInstance: 0,
  textsDeletedOnInstance: 0,
  textConflicts: 0,
  workoutsPushed: 0,
  workoutsPulled: 0,
  workoutsDeletedOnInstance: 0,
  workoutsHiddenOnInstance: 0,
  workoutGoalsPushed: 0,
  workoutGoalsPulled: 0,
  workoutGoalsDeletedOnInstance: 0,
  workoutGoalsHiddenOnInstance: 0,
  replansPushed: 0,
  replansPulled: 0,
  keysToConfirm: [],
  failures: [],
};

const CLEAR: ZoneSweep = { withdrawnSegments: 1, withdrawnRides: 2, failed: 0 };
const FAILED: ZoneSweep = { withdrawnSegments: 0, withdrawnRides: 1, failed: 1 };

/** A port whose syncs answer `outcomes` in turn. */
function portAnswering(...outcomes: SyncOutcome[]): SyncPort {
  return {
    availability: () => ({ kind: 'offered' }),
    sync: () => Promise.resolve(outcomes.shift() ?? { kind: 'synced', report: NOTHING }),
    admitKey: () => Promise.resolve({ kind: 'admitted' }),
    healthDataConsent: () => Promise.resolve('given'),
    consentToHealthData: () => Promise.reject(new Error('not offered')),
  };
}

async function render(port: SyncPort): Promise<void> {
  mounted = await mount(
    <main>
      <h1>Instance</h1>
      <SyncPanel port={port} />
    </main>,
  );
}

async function pressSync(): Promise<void> {
  const control = queryAll<HTMLButtonElement>(document.body, 'button').find(
    (each) => (each.textContent ?? '').trim() === SYNC_CONTROL_LABEL,
  );
  expect(control).toBeDefined();
  await act(async () => {
    control?.click();
    await Promise.resolve();
  });
  await settle();
}

const status = (): string => document.querySelector('[role="status"]')?.textContent ?? '';

describe('the zone sweep’s sentence on the sync panel (#4472)', () => {
  it('is said for a sweep that could not take something off, or could not ask at all', () => {
    expect(sweepFailed(FAILED)).toBe(true);
    expect(sweepFailed(undefined)).toBe(true);
    expect(sweepFailed(CLEAR)).toBe(false);
    expect(sweepFailed({ withdrawnSegments: 0, withdrawnRides: 0, failed: 0 })).toBe(false);
  });

  it('shows beside the sync’s report when the sweep had a failure, and passes the audit', async () => {
    await render(
      portAnswering({ kind: 'synced', report: NOTHING, swept: Promise.resolve(FAILED) }),
    );
    await pressSync();
    expect(status()).toContain(syncReportLines(NOTHING)[0]);
    expect(status()).toContain(SYNC_ZONE_SWEEP_FAILED_TEXT);
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it('shows when the sweep could not ask the instance', async () => {
    await render(
      portAnswering({ kind: 'synced', report: NOTHING, swept: Promise.resolve(undefined) }),
    );
    await pressSync();
    expect(status()).toContain(SYNC_ZONE_SWEEP_FAILED_TEXT);
  });

  it('shows nothing new for a sweep with no failures, or with no sweep at all', async () => {
    await render(
      portAnswering(
        { kind: 'synced', report: NOTHING, swept: Promise.resolve(CLEAR) },
        { kind: 'synced', report: NOTHING },
      ),
    );
    await pressSync();
    const shown = status();
    expect(shown).not.toContain(SYNC_ZONE_SWEEP_FAILED_TEXT);
    expect(shown).toBe(syncReportLines(NOTHING).join(''));
    await pressSync();
    expect(status()).toBe(shown);
  });

  it('shows after a refused sync whose sweep failed, beside the refusal', async () => {
    await render(
      portAnswering({
        kind: 'refused',
        text: SYNC_REFUSAL_TEXT.other,
        swept: Promise.resolve(FAILED),
      }),
    );
    await pressSync();
    expect(status()).toContain(SYNC_REFUSAL_TEXT.other);
    expect(status()).toContain(SYNC_ZONE_SWEEP_FAILED_TEXT);
  });

  it('goes with the next press, and an earlier sweep that ends late does not bring it back', async () => {
    let finishFirst: (sweep: ZoneSweep) => void = () => undefined;
    await render(
      portAnswering(
        { kind: 'synced', report: NOTHING, swept: Promise.resolve(FAILED) },
        {
          kind: 'synced',
          report: NOTHING,
          swept: new Promise<ZoneSweep>((resolve) => {
            finishFirst = resolve;
          }),
        },
        { kind: 'synced', report: NOTHING, swept: Promise.resolve(CLEAR) },
      ),
    );
    await pressSync();
    expect(status()).toContain(SYNC_ZONE_SWEEP_FAILED_TEXT);
    // The second press clears it; its sweep has not ended.
    await pressSync();
    expect(status()).not.toContain(SYNC_ZONE_SWEEP_FAILED_TEXT);
    // A third press, whose sweep is clear; then the second's ends, failed.
    await pressSync();
    await act(async () => {
      finishFirst(FAILED);
      await Promise.resolve();
    });
    await settle();
    expect(status()).not.toContain(SYNC_ZONE_SWEEP_FAILED_TEXT);
  });

  it('still shows an earlier sweep’s failure after a later press that started no sweep', async () => {
    let finishFirst: (sweep: ZoneSweep) => void = () => undefined;
    await render(
      portAnswering(
        {
          kind: 'synced',
          report: NOTHING,
          swept: new Promise<ZoneSweep>((resolve) => {
            finishFirst = resolve;
          }),
        },
        { kind: 'refused', text: SYNC_REFUSAL_TEXT.other },
      ),
    );
    // The first press syncs; its sweep is still running.
    await pressSync();
    expect(status()).not.toContain(SYNC_ZONE_SWEEP_FAILED_TEXT);
    // The second is refused and starts no sweep.
    await pressSync();
    expect(status()).toContain(SYNC_REFUSAL_TEXT.other);
    // The first press's sweep then fails: nothing later has answered for it.
    await act(async () => {
      finishFirst(FAILED);
      await Promise.resolve();
    });
    await settle();
    expect(status()).toContain(SYNC_REFUSAL_TEXT.other);
    expect(status()).toContain(SYNC_ZONE_SWEEP_FAILED_TEXT);
  });
});
