// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId, useState, type JSX } from 'react';
import { usePanelHeading } from '../design/panel-heading';

import { Button } from '../design/Button';
import { ConfirmDialog } from '../design/ConfirmDialog';
import { StatusMessage } from '../design/StatusMessage';
import type { SyncReport } from '../instance/sync';
import { keyFingerprint, type SyncOutcome, type SyncPort } from '../instance/sync-port';

/**
 * The Instance screen's sync panel (#1195): the one control that syncs this
 * device with its instance, what the last sync did, and the question a sync
 * raises when another device's key signed a ride — is it yours?
 *
 * ## Nothing for a rider with no instance
 *
 * {@link SyncPort.availability} is `none` with no instance account on this
 * device, and this panel then renders NOTHING: no control, no sentence, no
 * request. It is drawn only by the connected Instance screen in any case.
 *
 * ## A key is admitted only after the rider confirms it
 *
 * A key the instance listed is a question here, never an answer:
 * {@link SyncPort.admitKey} is called from the confirmation dialog's own
 * confirm and from nowhere else, and the dialog opens on *Keep it untrusted*.
 *
 * Every sentence here is the wording the owner approved on 2026-10-09 (#1195),
 * except {@link SYNC_UNCONFIRMED_TEXT}, which the owner approved on 2026-12-08 (#3910).
 */

/** The panel's heading. */
export const SYNC_HEADING = 'Sync';

/** What the control does, said beside it. */
export const SYNC_LEAD =
  'Sync sends this device’s rides, and what goes with them, to this instance, sealed for it ' +
  'alone, and brings back what your other devices sent there. What it sends stays on this device ' +
  'too, and a ride you deleted here is deleted there, never brought back.';

/** The control. */
export const SYNC_CONTROL_LABEL = 'Sync now';

/** While it runs. */
export const SYNC_RUNNING_TEXT = 'Syncing…';

/** The partial-failure sentence. */
export function syncFailuresText(count: number): string {
  return count === 1
    ? 'One thing did not sync. Nothing on this device was changed by it, and the next sync tries it again.'
    : `${String(count)} things did not sync. Nothing on this device was changed by them, and the ` +
        'next sync tries them again.';
}

/**
 * #3910 (ADR 0105 D-7): the hosted sign-up keeps nothing a rider syncs until
 * the address it mailed a code to is confirmed, and refuses each write
 * `account_unconfirmed`. Said in place of {@link syncFailuresText}, because
 * the rider has one thing to do, and it is not to wait. Owner-approved 2026-12-08.
 */
export const SYNC_UNCONFIRMED_TEXT =
  'This instance keeps nothing you sync until you confirm your email address. Open the mail it ' +
  'sent when you signed up and follow its link, or type its code under Recovery addresses on ' +
  'this screen. If the code has expired, add the address there again for a new one. Everything ' +
  'is still on this device, and the next sync sends it.';

/**
 * #4318 (ADR 0105 D-3.4): the instance refused something this sync sent
 * because the rider holds as much as it keeps for each rider
 * (`storage_limit_reached`). Nothing was lost on either side, and waiting
 * does not help on its own, so it says what makes room (deleting rides from
 * the instance) rather than that the next sync tries again. Owner-approved
 * 2026-12-12 (#4324).
 */
export const SYNC_STORAGE_FULL_TEXT =
  'Your instance already holds as much as it keeps for each rider, so it did not take everything ' +
  'this sync sent. Everything is still on this device, and everything the instance held before ' +
  'is still there. To make room, delete rides you no longer need from the instance; the next ' +
  'sync then sends the rest.';

/**
 * #4318: the instance takes a set number of rides from each rider a month,
 * and this month's are used (`ride_limit_reached`). Owner-approved 2026-12-12
 * (#4324).
 */
export const SYNC_RIDE_LIMIT_TEXT =
  'You have synced as many rides this month as your instance takes from each rider, so some ' +
  'were not sent. They are still on this device, and a sync next month sends them.';

/** What a sync that left something unsynced says: why, where the rider can act on it. */
export function syncFailureNotice(failures: SyncReport['failures']): string {
  const said = (reason: string): boolean => failures.some((failure) => failure.reason === reason);
  if (said('account_unconfirmed')) return SYNC_UNCONFIRMED_TEXT;
  if (said('storage_limit_reached')) return SYNC_STORAGE_FULL_TEXT;
  if (said('ride_limit_reached')) return SYNC_RIDE_LIMIT_TEXT;
  return syncFailuresText(failures.length);
}

/** The key question's heading and lead. */
export const KEYS_HEADING = 'Rides signed by a device this one does not know';
export const KEYS_LEAD =
  'Another device signed rides on your account, and this device has not been told it is yours, ' +
  'so it did not take them. Open the Instance screen on your other device: in its list of your ' +
  'devices, the line marked This device shows a code. Trust a device only if its code is the ' +
  'same as the one here.';
export const ADMIT_CONTROL_LABEL = 'This is one of my devices';
export const ADMIT_CONFIRM_LABEL = 'Trust this device';
export const ADMIT_CANCEL_LABEL = 'Keep it untrusted';
export function admitConfirmTitle(fingerprint: string): string {
  return `Trust the device ${fingerprint}?`;
}
export const ADMIT_CONFIRM_BODY =
  'Only if you checked that your other device shows this same code. Its rides come to this ' +
  'device at the next sync.';
export const ADMITTED_TEXT = 'Trusted. Sync again to bring its rides to this device.';

/** #1237: the sync report's line for the typed workout goals, sent or brought back. */
export const WORKOUT_GOALS_SYNCED_TEXT = 'Synced your workout goals.';

/** One line per count that is not nothing: what the last sync did. */
export function syncReportLines(report: SyncReport): readonly string[] {
  const lines: string[] = [];
  const count = (n: number, one: string, many: string): string =>
    n === 1 ? one : many.replace('{n}', String(n));
  if (report.pushed > 0) lines.push(count(report.pushed, 'Sent 1 ride.', 'Sent {n} rides.'));
  if (report.pulled > 0) {
    lines.push(count(report.pulled, 'Brought back 1 ride.', 'Brought back {n} rides.'));
  }
  const items = report.itemsPushed + report.itemsPulled;
  if (items > 0) {
    lines.push(
      count(
        items,
        'Synced 1 write-up or side-camera report.',
        'Synced {n} write-ups and side-camera reports.',
      ),
    );
  }
  const texts = report.textsPushed + report.textsPulled;
  if (texts > 0) {
    lines.push(
      count(texts, 'Synced 1 goal, note or document.', 'Synced {n} goals, notes and documents.'),
    );
  }
  // #1100: the owner's wording of 2026-10-10, following the ride lines.
  if (report.workoutsPushed > 0) {
    lines.push(count(report.workoutsPushed, 'Sent 1 saved workout.', 'Sent {n} saved workouts.'));
  }
  if (report.workoutsPulled > 0) {
    lines.push(
      count(
        report.workoutsPulled,
        'Brought back 1 saved workout.',
        'Brought back {n} saved workouts.',
      ),
    );
  }
  // #1315: the record of a ride's re-plan decisions, either way.
  const replans = report.replansPushed + report.replansPulled;
  if (replans > 0) {
    lines.push(
      count(
        replans,
        'Synced the re-plan record of 1 ride.',
        'Synced the re-plan records of {n} rides.',
      ),
    );
  }
  // #1237. One set of goals a rider, so one line whichever way it went.
  if (report.workoutGoalsPushed + report.workoutGoalsPulled > 0) {
    lines.push(WORKOUT_GOALS_SYNCED_TEXT);
  }
  if (report.textConflicts > 0) {
    lines.push(
      count(
        report.textConflicts,
        'One text was changed here and on another device: the other version is kept as a new document named “(from another device)”.',
        '{n} texts were changed here and on another device: each other version is kept as a new document named “(from another device)”.',
      ),
    );
  }
  const deleted =
    report.deletedOnInstance +
    report.textsDeletedOnInstance +
    report.workoutsDeletedOnInstance +
    report.workoutGoalsDeletedOnInstance;
  if (deleted > 0) {
    lines.push(
      count(
        deleted,
        'Deleted 1 thing on the instance that you deleted here.',
        'Deleted {n} things on the instance that you deleted here.',
      ),
    );
  }
  const hidden =
    report.hiddenOnInstance +
    report.textsHiddenOnInstance +
    report.workoutsHiddenOnInstance +
    report.workoutGoalsHiddenOnInstance;
  if (hidden > 0) {
    lines.push(
      count(
        hidden,
        'Another device deleted 1 thing you still have here. It stays on this device.',
        'Another device deleted {n} things you still have here. They stay on this device.',
      ),
    );
  }
  if (lines.length === 0) lines.push('Everything was already in sync.');
  return lines;
}

export function SyncPanel({ port }: { readonly port: SyncPort }): JSX.Element | null {
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<SyncOutcome | undefined>(undefined);
  const [confirming, setConfirming] = useState<string | undefined>(undefined);
  const [admitted, setAdmitted] = useState<readonly string[]>([]);
  const [admitRefusal, setAdmitRefusal] = useState<string | undefined>(undefined);
  const headingId = useId();
  const keysHeadingId = useId();
  const heading = usePanelHeading(headingId);

  const availability = port.availability();
  if (availability.kind === 'none') return null;

  async function sync(): Promise<void> {
    setBusy(true);
    setAdmitRefusal(undefined);
    const next = await port.sync();
    setBusy(false);
    setOutcome(next);
    setAdmitted([]);
  }

  async function admit(publicKey: string): Promise<void> {
    const answer = await port.admitKey(publicKey);
    if (answer.kind === 'admitted') {
      setAdmitted((held) => [...held, publicKey]);
      setAdmitRefusal(undefined);
    } else {
      setAdmitRefusal(answer.text);
    }
  }

  const report = outcome?.kind === 'synced' ? outcome.report : undefined;
  return (
    <section className="oyl-panel" aria-labelledby={heading.id}>
      <h2 {...heading}>{SYNC_HEADING}</h2>
      {availability.kind === 'closed' ? (
        <StatusMessage tone="warning" label="Sync needs the card">
          {availability.text}
        </StatusMessage>
      ) : (
        <>
          <p className="oyl-ride__actions">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                void sync();
              }}
            >
              {SYNC_CONTROL_LABEL}
            </Button>
          </p>
          <p className="oyl-muted">{SYNC_LEAD}</p>
          <div role="status">
            {busy ? <p>{SYNC_RUNNING_TEXT}</p> : null}
            {outcome?.kind === 'refused' ? (
              <StatusMessage tone="danger" label="Not synced">
                {outcome.text}
              </StatusMessage>
            ) : null}
            {report === undefined ? null : (
              <ul className="oyl-instance__sync-report">
                {syncReportLines(report).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
            {report === undefined || report.failures.length === 0 ? null : (
              <StatusMessage tone="warning" label="Partly synced">
                {syncFailureNotice(report.failures)}
              </StatusMessage>
            )}
          </div>
          {report === undefined || report.keysToConfirm.length === 0 ? null : (
            <section aria-labelledby={keysHeadingId}>
              <h3 id={keysHeadingId}>{KEYS_HEADING}</h3>
              <p>{KEYS_LEAD}</p>
              <ul className="oyl-instance__devices">
                {report.keysToConfirm.map((publicKey) => (
                  <li key={publicKey}>
                    <code>{keyFingerprint(publicKey)}</code>{' '}
                    {admitted.includes(publicKey) ? (
                      <span>{ADMITTED_TEXT}</span>
                    ) : (
                      <Button
                        variant="secondary"
                        onClick={() => {
                          setConfirming(publicKey);
                        }}
                      >
                        {ADMIT_CONTROL_LABEL}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              {admitRefusal === undefined ? null : (
                <StatusMessage tone="danger" label="Not trusted">
                  {admitRefusal}
                </StatusMessage>
              )}
            </section>
          )}
          <ConfirmDialog
            open={confirming !== undefined}
            onOpenChange={(open) => {
              if (!open) setConfirming(undefined);
            }}
            title={admitConfirmTitle(keyFingerprint(confirming ?? ''))}
            confirmLabel={ADMIT_CONFIRM_LABEL}
            cancelLabel={ADMIT_CANCEL_LABEL}
            onConfirm={() => (confirming === undefined ? undefined : admit(confirming))}
          >
            <p>{ADMIT_CONFIRM_BODY}</p>
          </ConfirmDialog>
        </>
      )}
    </section>
  );
}
