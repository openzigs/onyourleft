// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * What the sync panel says when the instance refused an upload over the
 * operator's limits on one rider (#4318, ADR 0105 D-3.4): that nothing was
 * lost on either side, in place of "the next sync tries again", which on its
 * own would have the rider waiting for a sync that cannot get past the limit.
 */

import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import type { SyncReport } from '../instance/sync';
import type { SyncPort } from '../instance/sync-port';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import {
  SYNC_CONSENT_MISSING_TEXT,
  SYNC_CONTROL_LABEL,
  SYNC_RIDE_LIMIT_TEXT,
  SYNC_STORAGE_FULL_TEXT,
  SYNC_UNCONFIRMED_TEXT,
  SyncPanel,
  syncFailureNotice,
  syncFailuresText,
} from './SyncPanel';

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

const FULL = { kind: 'activity', key: 'ride-3', reason: 'storage_limit_reached' } as const;
const MONTH = { kind: 'activity', key: 'ride-4', reason: 'ride_limit_reached' } as const;
const OTHER = { kind: 'activity', key: 'ride-5', reason: 'no-answer' } as const;

describe('the sentence for a sync over the instance’s limits (#4318)', () => {
  it('says the instance is full, and that nothing was lost, for a storage refusal among others', () => {
    expect(syncFailureNotice([FULL])).toBe(SYNC_STORAGE_FULL_TEXT);
    expect(syncFailureNotice([OTHER, FULL, MONTH])).toBe(SYNC_STORAGE_FULL_TEXT);
    expect(SYNC_STORAGE_FULL_TEXT).toContain('Everything is still on this device');
    // The owner-approved wording (2026-12-12, #4324): what makes room, not a wait.
    expect(SYNC_STORAGE_FULL_TEXT).toContain(
      'To make room, delete rides you no longer need from the instance; the next sync then sends the rest.',
    );
  });

  it('says the month’s rides are used for a ride-count refusal', () => {
    expect(syncFailureNotice([OTHER, MONTH])).toBe(SYNC_RIDE_LIMIT_TEXT);
    expect(SYNC_RIDE_LIMIT_TEXT).toContain('still on this device');
  });

  it('still says to confirm the address first, and keeps the general sentence for anything else', () => {
    expect(
      syncFailureNotice([FULL, { kind: 'note', key: 'n', reason: 'account_unconfirmed' }]),
    ).toBe(SYNC_UNCONFIRMED_TEXT);
    // #4308's consent sentence still wins over a full store when the consent is missing.
    expect(
      syncFailureNotice(
        [FULL, { kind: 'note', key: 'n', reason: 'account_unconfirmed' }],
        'missing',
      ),
    ).toBe(SYNC_CONSENT_MISSING_TEXT);
    // A consent read says nothing of a sync the account did not hold.
    expect(syncFailureNotice([FULL], 'missing')).toBe(SYNC_STORAGE_FULL_TEXT);
    expect(syncFailureNotice([OTHER])).toBe(syncFailuresText(1));
  });

  it('is what the panel shows after a sync the instance refused for storage', async () => {
    const report: SyncReport = {
      pulled: 0,
      pushed: 2,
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
      failures: [FULL],
    };
    const port: SyncPort = {
      availability: () => ({ kind: 'offered' }),
      sync: () => Promise.resolve({ kind: 'synced', report }),
      admitKey: () => Promise.resolve({ kind: 'admitted' }),
      // #4308's consent: asked of the account only after a held sync, never here.
      healthDataConsent: () => Promise.reject(new Error('not asked after a full store')),
      consentToHealthData: () => Promise.reject(new Error('not offered')),
    };
    mounted = await mount(<SyncPanel port={port} />);
    const control = queryAll<HTMLButtonElement>(document.body, 'button').find(
      (each) => (each.textContent ?? '').trim() === SYNC_CONTROL_LABEL,
    );
    expect(control).toBeDefined();
    await act(async () => {
      control?.click();
      await Promise.resolve();
    });
    await settle();
    const status = document.querySelector('[role="status"]');
    expect(status?.textContent).toContain(SYNC_STORAGE_FULL_TEXT);
    expect(status?.textContent).not.toContain(syncFailuresText(1));
  });
});
