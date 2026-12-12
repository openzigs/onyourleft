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

import { auditAccessibility, formatViolations } from '../a11y/audit';
import type { SyncReport } from '../instance/sync';
import {
  SYNC_REFUSAL_TEXT,
  type HealthDataConsentOutcome,
  type HealthDataConsentState,
  type SyncPort,
} from '../instance/sync-port';
import { HEALTH_DATA_CONSENT } from '../privacy/health-data-consent';
import { CONSUMER_HEALTH_DATA_URL } from '../privacy/policy';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import {
  HEALTH_CONSENT_OFFER_TEXT,
  SYNC_CONSENT_MISSING_TEXT,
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
      healthDataConsent: () => Promise.resolve('given'),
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
    expect(status?.textContent).toContain(SYNC_UNCONFIRMED_TEXT);
    expect(status?.textContent).not.toContain(syncFailuresText(HELD.length));
  });
});

/** A sync port whose sync answers `failures`, and whose account says `consent` (#3974). */
function heldPort(
  failures: SyncReport['failures'],
  consent: HealthDataConsentState,
  answer: HealthDataConsentOutcome = { kind: 'given' },
) {
  const asked = { reads: 0, consents: 0 };
  const port: SyncPort = {
    availability: () => ({ kind: 'offered' }),
    sync: () => Promise.resolve({ kind: 'synced', report: { ...NOTHING, failures } }),
    admitKey: () => Promise.resolve({ kind: 'admitted' }),
    healthDataConsent: () => {
      asked.reads += 1;
      return Promise.resolve(consent);
    },
    consentToHealthData: () => {
      asked.consents += 1;
      return Promise.resolve(answer);
    },
  };
  return { port, asked };
}

function button(text: string): HTMLButtonElement | undefined {
  return queryAll<HTMLButtonElement>(document.body, 'button').find(
    (each) => (each.textContent ?? '').trim() === text,
  );
}

async function press(control: HTMLButtonElement | undefined): Promise<void> {
  expect(control).toBeDefined();
  await act(async () => {
    control?.click();
    await Promise.resolve();
  });
  await settle();
}

/** The panel in a page of its own, so the audit reads a whole page (one `main`, one `h1`). */
async function syncOnce(port: SyncPort): Promise<void> {
  mounted = await mount(
    <main>
      <h1>Instance</h1>
      <SyncPanel port={port} />
    </main>,
  );
  await press(button(SYNC_CONTROL_LABEL));
}

const consentBox = (): HTMLInputElement | null =>
  document.querySelector<HTMLInputElement>('input[type="checkbox"]');

describe('the consent to health data after sign-up (#3974)', () => {
  it('names the consent only when a held sync’s account has none', () => {
    expect(syncFailureNotice(HELD, 'missing')).toBe(SYNC_CONSENT_MISSING_TEXT);
    expect(syncFailureNotice(HELD, 'given')).toBe(SYNC_UNCONFIRMED_TEXT);
    // An account that could not be read is not said to lack the consent.
    expect(syncFailureNotice(HELD, 'unknown')).toBe(SYNC_UNCONFIRMED_TEXT);
    // Nothing held: the consent is not this sync's problem.
    const other = [{ kind: 'activity', key: 'ride-2', reason: 'no-answer' }] as const;
    expect(syncFailureNotice(other, 'missing')).toBe(syncFailuresText(1));
  });

  it('asks the account only after a held sync', async () => {
    const { port, asked } = heldPort(
      [{ kind: 'activity', key: 'ride-2', reason: 'no-answer' }],
      'missing',
    );
    await syncOnce(port);
    expect(asked.reads).toBe(0);
    expect(document.body.textContent).not.toContain(HEALTH_CONSENT_OFFER_TEXT.heading);
  });

  it('keeps the address sentence, and offers no consent, when the account has it', async () => {
    const { port, asked } = heldPort(HELD, 'given');
    await syncOnce(port);
    expect(asked.reads).toBe(1);
    const status = document.querySelector('[role="status"]');
    expect(status?.textContent).toContain(SYNC_UNCONFIRMED_TEXT);
    expect(document.body.textContent).not.toContain(HEALTH_CONSENT_OFFER_TEXT.heading);
    expect(consentBox()).toBeNull();
  });

  it('names the consent and offers it, in the sign-up’s words, unticked, and sends it only once ticked', async () => {
    const { port, asked } = heldPort(HELD, 'missing');
    await syncOnce(port);
    const status = document.querySelector('[role="status"]');
    expect(status?.textContent).toContain(SYNC_CONSENT_MISSING_TEXT);
    expect(status?.textContent).not.toContain(SYNC_UNCONFIRMED_TEXT);
    expect(document.body.textContent).toContain(HEALTH_CONSENT_OFFER_TEXT.heading);
    expect(document.body.textContent).toContain(HEALTH_DATA_CONSENT.label);
    expect(document.body.textContent).toContain(HEALTH_DATA_CONSENT.hint);
    const link = queryAll<HTMLAnchorElement>(document.body, 'a').find(
      (each) => each.textContent === HEALTH_DATA_CONSENT.pageLink,
    );
    expect(link?.getAttribute('href')).toBe(CONSUMER_HEALTH_DATA_URL);
    const violations = auditAccessibility(document);
    expect(formatViolations(violations)).toBe('');

    // Unticked, the control sends nothing.
    expect(consentBox()?.checked).toBe(false);
    expect(button(HEALTH_CONSENT_OFFER_TEXT.control)?.disabled).toBe(true);
    await press(button(HEALTH_CONSENT_OFFER_TEXT.control));
    expect(asked.consents).toBe(0);

    await act(async () => {
      consentBox()?.click();
      await Promise.resolve();
    });
    expect(button(HEALTH_CONSENT_OFFER_TEXT.control)?.disabled).toBe(false);
    await press(button(HEALTH_CONSENT_OFFER_TEXT.control));
    expect(asked.consents).toBe(1);
    expect(document.body.textContent).toContain(HEALTH_CONSENT_OFFER_TEXT.given);
    expect(button(HEALTH_CONSENT_OFFER_TEXT.control)).toBeUndefined();
    // The held warning is gone until the next sync: it no longer asks for the
    // consent just recorded, and the panel cannot tell whether the address
    // still holds the sync, so it does not claim that either.
    const after = document.querySelector('[role="status"]');
    expect(after?.textContent).not.toContain(SYNC_CONSENT_MISSING_TEXT);
    expect(after?.textContent).not.toContain(SYNC_UNCONFIRMED_TEXT);
    expect(document.body.textContent).toContain(HEALTH_CONSENT_OFFER_TEXT.given);
    // The next sync reads the account again and says what still holds it.
    await press(button(SYNC_CONTROL_LABEL));
    expect(document.querySelector('[role="status"]')?.textContent).toContain(
      SYNC_CONSENT_MISSING_TEXT,
    );
    expect(formatViolations(auditAccessibility(document))).toBe('');
  });

  it('shows no held sentence while the next sync runs', async () => {
    const report = { ...NOTHING, failures: HELD };
    let finish: (() => void) | undefined;
    let syncs = 0;
    const port: SyncPort = {
      availability: () => ({ kind: 'offered' }),
      sync: () => {
        syncs += 1;
        if (syncs === 1) return Promise.resolve({ kind: 'synced', report });
        return new Promise((resolve) => {
          finish = () => resolve({ kind: 'synced', report });
        });
      },
      admitKey: () => Promise.resolve({ kind: 'admitted' }),
      healthDataConsent: () => Promise.resolve('missing'),
      consentToHealthData: () => Promise.resolve({ kind: 'given' }),
    };
    await syncOnce(port);
    expect(document.querySelector('[role="status"]')?.textContent).toContain(
      SYNC_CONSENT_MISSING_TEXT,
    );

    await press(button(SYNC_CONTROL_LABEL));
    expect(syncs).toBe(2);
    const running = document.querySelector('[role="status"]')?.textContent;
    expect(running).not.toContain(SYNC_CONSENT_MISSING_TEXT);
    expect(running).not.toContain(SYNC_UNCONFIRMED_TEXT);

    await act(async () => {
      finish?.();
      await Promise.resolve();
    });
    await settle();
    expect(document.querySelector('[role="status"]')?.textContent).toContain(
      SYNC_CONSENT_MISSING_TEXT,
    );
  });

  it('keeps the address sentence, and offers no consent, when the account could not be read', async () => {
    const { port, asked } = heldPort(HELD, 'unknown');
    await syncOnce(port);
    expect(asked.reads).toBe(1);
    const status = document.querySelector('[role="status"]');
    expect(status?.textContent).toContain(SYNC_UNCONFIRMED_TEXT);
    expect(status?.textContent).not.toContain(SYNC_CONSENT_MISSING_TEXT);
    expect(document.body.textContent).not.toContain(HEALTH_CONSENT_OFFER_TEXT.heading);
    expect(consentBox()).toBeNull();
  });

  it('says why when the instance did not record it, and keeps the offer', async () => {
    const { port } = heldPort(HELD, 'missing', {
      kind: 'refused',
      text: SYNC_REFUSAL_TEXT['consent-not-given'],
    });
    await syncOnce(port);
    await act(async () => {
      consentBox()?.click();
      await Promise.resolve();
    });
    await press(button(HEALTH_CONSENT_OFFER_TEXT.control));
    expect(document.body.textContent).toContain(SYNC_REFUSAL_TEXT['consent-not-given']);
    expect(document.body.textContent).not.toContain(HEALTH_CONSENT_OFFER_TEXT.given);
    expect(button(HEALTH_CONSENT_OFFER_TEXT.control)).toBeDefined();
  });
});
