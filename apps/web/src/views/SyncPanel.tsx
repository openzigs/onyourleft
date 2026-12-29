// SPDX-License-Identifier: AGPL-3.0-or-later

import { useId, useRef, useState, type JSX } from 'react';
import { usePanelHeading } from '../design/panel-heading';

import { Button } from '../design/Button';
import { ConfirmDialog } from '../design/ConfirmDialog';
import { StatusMessage } from '../design/StatusMessage';
import { syncOffered } from '../support/release-channel';
import type { ZoneSweep } from '../instance/leaderboard-port';
import type { SyncReport } from '../instance/sync';
import {
  keyFingerprint,
  type HealthDataConsentState,
  type SyncOutcome,
  type SyncPort,
} from '../instance/sync-port';
import { HEALTH_DATA_CONSENT } from '../privacy/health-data-consent';
import { CONSUMER_HEALTH_DATA_URL } from '../privacy/policy';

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
 * except {@link SYNC_UNCONFIRMED_TEXT}, which the owner approved on 2026-12-08 (#3910),
 * {@link SYNC_CONSENT_MISSING_TEXT} and {@link HEALTH_CONSENT_OFFER_TEXT},
 * which the owner approved on 2026-12-12 (#4308), and {@link SYNC_STORAGE_FULL_TEXT}
 * and {@link SYNC_RIDE_LIMIT_TEXT}, which the owner approved on 2026-12-12 (#4324).
 * The owner approved {@link SYNC_ZONE_SWEEP_FAILED_TEXT} on 2026-12-16 (#4472).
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
 * #3974: the held sync's sentence when the account holds no consent to health
 * data — one made before its instance asked for it at sign-up. It names the
 * consent, offered just below it, and the address too, which the instance
 * holds the sync for as well and this panel cannot see. Said in place of
 * {@link SYNC_UNCONFIRMED_TEXT} only when the consent is missing.
 * Owner-approved 2026-12-12 (#4308).
 */
export const SYNC_CONSENT_MISSING_TEXT =
  'This instance keeps nothing you sync until you give your consent to health data, which you ' +
  'can do just below, and your email address is confirmed. If you have not confirmed it, type ' +
  'the code it mailed you under Recovery addresses on this screen. Everything is still on this ' +
  'device, and the next sync sends it.';

/**
 * #3974: the consent offered where {@link SYNC_CONSENT_MISSING_TEXT} sends the
 * rider. The box and the sentence beside it are the sign-up's own words
 * (`privacy/health-data-consent.ts`), so the version the instance stores is
 * the wording the rider read. Owner-approved 2026-12-12 (#4308).
 */
export const HEALTH_CONSENT_OFFER_TEXT = {
  heading: 'Your consent to health data',
  lead: 'This instance keeps rides only with this consent, and your account does not have it yet. You can give it here.',
  control: 'Give my consent',
  given: 'Your consent is recorded. Press Sync now to send what was held.',
} as const;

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

/**
 * What a sync that left something unsynced says: why, where the rider can act
 * on it. `consent` is what the account said of the consent to health data
 * after a held sync (#3974): the consent is named only when it is `missing`.
 * A held account comes first, then a full store (#4318), then a used month.
 */
export function syncFailureNotice(
  failures: SyncReport['failures'],
  consent: HealthDataConsentState | undefined = undefined,
): string {
  const said = (reason: string): boolean => failures.some((failure) => failure.reason === reason);
  if (said('account_unconfirmed')) {
    return consent === 'missing' ? SYNC_CONSENT_MISSING_TEXT : SYNC_UNCONFIRMED_TEXT;
  }
  if (said('storage_limit_reached')) return SYNC_STORAGE_FULL_TEXT;
  if (said('ride_limit_reached')) return SYNC_RIDE_LIMIT_TEXT;
  return syncFailuresText(failures.length);
}

/**
 * #4472: the zone sweep after a sync (#4283, `leaderboard-port.ts`
 * §`sweepZones`) could not take off, or could not check, something a privacy
 * zone may cover. Said where the sync's own state is. It names no control to
 * take it off by hand: the segment page offers one only for a segment this
 * device holds a record for, and the sweep also reaches segments it holds none
 * for. Owner-approved 2026-12-16 (#4472).
 */
export const SYNC_ZONE_SWEEP_FAILED_TEXT =
  'Something one of your privacy zones may cover could not be taken off your instance, or could ' +
  'not be checked, so it may still be shared. A later sync tries again.';

/**
 * Whether what a zone sweep came to is worth a sentence: something it could
 * not take off or could not check, or a sweep that could not ask at all.
 */
export function sweepFailed(sweep: ZoneSweep | undefined): boolean {
  return sweep === undefined || sweep.failed > 0;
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
  /** #3974: what the account said of the consent after a held sync; asked only then. */
  const [consent, setConsent] = useState<HealthDataConsentState | undefined>(undefined);
  /**
   * #3974: whether this sync's account was read as `missing`, so the offer
   * stays, saying the consent is recorded, after `consent` moves to `given`.
   */
  const [offered, setOffered] = useState(false);
  /**
   * #3974: the panel's own offer recorded the consent. Until the next sync,
   * the held sync's warning is not shown: the panel cannot tell whether the
   * address still holds the sync, so it says neither. The offer's own line
   * says to sync again.
   */
  const gaveHere = offered && consent === 'given';
  /**
   * #4472: the zone sweep this sync started, which ends after the sync has
   * reported (#4470), could not take off or check something.
   */
  const [sweepNotice, setSweepNotice] = useState(false);
  /**
   * Which sweep an answer belongs to. Only a later sweep's answer replaces an
   * earlier one's: a later press whose sync started no sweep (refused before
   * it reached the instance) says nothing about what the earlier sweep could
   * not take off, so it does not drop that sweep's sentence.
   */
  const sweeps = useRef({ started: 0, answered: 0 });
  const headingId = useId();
  const keysHeadingId = useId();
  const heading = usePanelHeading(headingId);

  const availability = port.availability();
  if (availability.kind === 'none') return null;

  async function sync(): Promise<void> {
    setBusy(true);
    setAdmitRefusal(undefined);
    setConsent(undefined);
    setOffered(false);
    setSweepNotice(false);
    // The last sync's report goes, so no held sentence shows while this one runs.
    setOutcome(undefined);
    const next = await port.sync();
    if (next.swept !== undefined) {
      const own = (sweeps.current.started += 1);
      void next.swept.then((sweep) => {
        if (own < sweeps.current.answered) return;
        sweeps.current.answered = own;
        setSweepNotice(sweepFailed(sweep));
      });
    }
    // #3974: held, the sentence names the consent only if it is what is
    // missing, so the account is read before the sentence is shown.
    const held =
      next.kind === 'synced' &&
      next.report.failures.some((failure) => failure.reason === 'account_unconfirmed');
    const read = held ? await port.healthDataConsent() : undefined;
    setBusy(false);
    setOutcome(next);
    setConsent(read);
    setOffered(read === 'missing');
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
        <StatusMessage
          tone="warning"
          // #5059: no card opens it in a copy that cannot sync.
          label={syncOffered() ? 'Sync needs the card' : 'Not synced'}
        >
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
            {report === undefined || report.failures.length === 0 || gaveHere ? null : (
              <StatusMessage tone="warning" label="Partly synced">
                {syncFailureNotice(report.failures, consent)}
              </StatusMessage>
            )}
            {sweepNotice ? (
              <StatusMessage tone="warning" label="Privacy zones">
                {SYNC_ZONE_SWEEP_FAILED_TEXT}
              </StatusMessage>
            ) : null}
          </div>
          {offered ? (
            <HealthConsentOffer
              port={port}
              onGiven={() => {
                // The warning above is hidden until the next sync (`gaveHere`).
                setConsent('given');
              }}
            />
          ) : null}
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

/**
 * #3974: the consent to health data, offered after a held sync to an account
 * that has none. A separate, unticked box in the sign-up's own words, with the
 * Consumer Health Data page beside it, as at sign-up (#3515): the control sends
 * nothing until the rider ticks it. What it says once given is the instance's
 * answer, read back by the port.
 */
function HealthConsentOffer({
  port,
  onGiven,
}: {
  readonly port: SyncPort;
  /** Called once the instance recorded the consent. */
  readonly onGiven: () => void;
}): JSX.Element {
  const [ticked, setTicked] = useState(false);
  const [sending, setSending] = useState(false);
  const [given, setGiven] = useState(false);
  const [refusal, setRefusal] = useState<string | undefined>(undefined);
  const offerHeadingId = useId();
  const hintId = useId();

  async function give(): Promise<void> {
    setSending(true);
    const answer = await port.consentToHealthData();
    setSending(false);
    if (answer.kind === 'given') {
      setGiven(true);
      setRefusal(undefined);
      onGiven();
    } else {
      setRefusal(answer.text);
    }
  }

  return (
    <section aria-labelledby={offerHeadingId}>
      <h3 id={offerHeadingId}>{HEALTH_CONSENT_OFFER_TEXT.heading}</h3>
      {given ? (
        <StatusMessage tone="success" label="Consent recorded" live>
          {HEALTH_CONSENT_OFFER_TEXT.given}
        </StatusMessage>
      ) : (
        <>
          <p>{HEALTH_CONSENT_OFFER_TEXT.lead}</p>
          <p className="oyl-connect__field">
            <label className="oyl-connect__check">
              <input
                type="checkbox"
                aria-describedby={hintId}
                checked={ticked}
                onChange={(event) => setTicked(event.target.checked)}
              />{' '}
              {HEALTH_DATA_CONSENT.label}
            </label>
            <br />
            <span className="oyl-muted" id={hintId}>
              {HEALTH_DATA_CONSENT.hint}
            </span>
          </p>
          <p className="oyl-connect__field">
            <a
              className="oyl-button oyl-button--secondary"
              href={CONSUMER_HEALTH_DATA_URL}
              target="_blank"
              rel="noreferrer"
            >
              {HEALTH_DATA_CONSENT.pageLink}
            </a>
          </p>
          <p className="oyl-ride__actions">
            <Button
              variant="primary"
              disabled={!ticked || sending}
              onClick={() => {
                void give();
              }}
            >
              {HEALTH_CONSENT_OFFER_TEXT.control}
            </Button>
          </p>
          {refusal === undefined ? null : (
            <StatusMessage tone="danger" label="Consent not recorded" live>
              {refusal}
            </StatusMessage>
          )}
        </>
      )}
    </section>
  );
}
