// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * What the sync panel says when the hosted sign-up held the sync (#3910, ADR
 * 0105 D-7): the instance refuses each write `account_unconfirmed` until the
 * address it mailed a code to is confirmed, and the rider is told to confirm
 * it rather than that the next sync tries again — which, unconfirmed, it would
 * not get past.
 */

import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import type { SyncReport } from '../instance/sync';
import type { SyncPort } from '../instance/sync-port';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import {
  SYNC_CONTROL_LABEL,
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

const HELD = [
  { kind: 'activity', key: 'ride-1', reason: 'account_unconfirmed' },
  { kind: 'note', key: 'note-1', reason: 'account_unconfirmed' },
] as const;

describe('the held sync’s sentence (#3910)', () => {
  it('says to confirm the mailed address when the instance held a write', () => {
    expect(syncFailureNotice(HELD)).toBe(SYNC_UNCONFIRMED_TEXT);
    // One held write among other failures still names the one thing to do.
    expect(
      syncFailureNotice([{ kind: 'activity', key: 'ride-2', reason: 'no-answer' }, HELD[0]]),
    ).toBe(SYNC_UNCONFIRMED_TEXT);
  });

  it('keeps the partial-failure sentence for every other failure', () => {
    expect(
      syncFailureNotice([{ kind: 'activity', key: 'ride-2', reason: 'key-not-admitted' }]),
    ).toBe(syncFailuresText(1));
  });

  it('is what the panel shows after a sync the instance held', async () => {
    const port: SyncPort = {
      availability: () => ({ kind: 'offered' }),
      sync: () => Promise.resolve({ kind: 'synced', report: { ...NOTHING, failures: HELD } }),
      admitKey: () => Promise.resolve({ kind: 'admitted' }),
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
    expect(status?.textContent).toContain(SYNC_UNCONFIRMED_TEXT);
    expect(status?.textContent).not.toContain(syncFailuresText(HELD.length));
  });
});
