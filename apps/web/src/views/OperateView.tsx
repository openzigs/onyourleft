// SPDX-License-Identifier: AGPL-3.0-or-later

import { useCallback, useEffect, useRef, useState, type JSX, type Ref } from 'react';

import { momentText } from '@onyourleft/operate-text';

import { Button } from '../design/Button';
import { StatusMessage } from '../design/StatusMessage';
import type {
  OperatePort,
  OperateStanding,
  OperateStatusRead,
  OperatorLogEntry,
  OperatorLogRead,
} from '../instance/operate-port';
import { hrefFor, routeById } from '../shell/routes';
import { OperateAccountsPanel } from './OperateAccountsPanel';
import { OperateBackupsPanel } from './OperateBackupsPanel';
import { OperateAnalysisPanel } from './OperateAnalysisPanel';
import { OperateRoomsPanel } from './OperateRoomsPanel';
import { OperateKeysPanel } from './OperateKeysPanel';
import { OperateProblemsPanel } from './OperateProblemsPanel';
import { OperateStatusPanel } from './OperateStatusPanel';

/**
 * **Operate** (#2603, epic #2601): the owner-only area of the app for running
 * the instance this device is signed in to. It shows the instance's Status
 * (#2604, `OperateStatusPanel.tsx`), its Accounts (#2605,
 * `OperateAccountsPanel.tsx`, read from the same status), its Backups (#2607,
 * `OperateBackupsPanel.tsx`, which reads its own list and asks for a backup),
 * its AI backend (#2611, `OperateAnalysisPanel.tsx`), its open rooms (#2612,
 * `OperateRoomsPanel.tsx`, which reads its own list and ends a room), its keys
 * (#2613, `OperateKeysPanel.tsx`, which reads its own and rotates the
 * encryption key), its recent problems (#2614, `OperateProblemsPanel.tsx`,
 * the log's own redacted lines) and the operator log (#2602).
 *
 * ## Shown to the owner only
 *
 * The route is not in the navigation. It is reached from the Instance screen,
 * whose link to it is drawn only when {@link OperatePort.standing} says this
 * device's account is the instance's owner. Anybody who opens its address
 * anyway is told only that their own account is not the owner — which the
 * instance's own `not_found` already told them — and neither the status nor
 * the log is asked for: the standing read is the one request made. The instance checks every
 * Operate route itself; this page only declines to draw what it would refuse.
 *
 * ## What is shown is read back
 *
 * Every row comes from the instance's answer to {@link OperatePort.log}, a
 * page at a time, newest first, with *Show older entries* while the instance
 * says there is more (as `ModerationView` pages, #961). The log as shown is
 * not edited: Backups' "back up now" (#2607) is logged by the instance, and
 * appears here when the page is read again.
 *
 * ⚠️ **Every sentence here is DRAFT wording awaiting the owner's approval.**
 */

/** What this area is for, and who sees it. */
export const OPERATE_PURPOSE =
  'This is where you run your instance from the app. Only the instance’s owner sees it: the ' +
  'instance refuses everyone else, the deputy moderator included.';

export const OPERATE_NO_PORT =
  'This app cannot reach an instance’s Operate area here, because this browser has no local ' +
  'store to keep a sign-in in.';

/** What a device that may not see the area is told — about its own account only. */
export const OPERATE_STANDING_TEXT: Readonly<Record<Exclude<OperateStanding, 'owner'>, string>> = {
  'not-owner':
    'Your account is not this instance’s owner. Only the account its operator names as owner ' +
    'can use this page.',
  'signed-out':
    'This device is not signed in to an instance. Connect from the instance screen first.',
  unreachable: 'The instance did not answer, so there is nothing to show.',
  'no-keys':
    'This page is reached only over the sealed connection to your instance, and this device ' +
    'cannot make one now. It needs the instance’s card, and a copy of the app loaded from a ' +
    'website cannot seal. An instance with no OYL_INSTANCE_SECRET_KEY has no Operate area.',
};

/** Said in place of the log when the owner's read of it did not come. */
export const OPERATOR_LOG_UNREADABLE_TEXT =
  'The operator log could not be read from the instance, so it is not shown here.';

/** Said under the log when *Show older entries* did not come. */
export const OPERATOR_LOG_MORE_UNREADABLE_TEXT =
  'The next page of the log could not be read from the instance. Try again.';

/** The instance's names for its actions, in words (`apps/instance` §`OPERATOR_ACTIONS`). */
/**
 * A `Map`, not an object literal: an object's lookup reads up its prototype,
 * so `constructor` or `__proto__` would answer with a function or an object
 * rather than a label (#2617's review).
 */
const ACTION_LABEL: ReadonlyMap<string, string> = new Map([
  ['migrate', 'Database migrated'],
  ['backup', 'Backup taken'],
  ['backup_requested', 'Backup asked for'],
  ['restore', 'Restored from a backup'],
  ['room_open', 'Room opened'],
  ['model_key_set', 'Hosted model key set'],
  ['model_key_clear', 'Hosted model key cleared'],
  ['instance_key_init', 'Instance keys made'],
  ['instance_key_rotate', 'Encryption key rotated'],
  ['instance_key_rotate_identity', 'Identity key rotated'],
  ['instance_key_reset', 'Instance keys reset'],
  ['load_accounts_add', 'Load-test accounts added'],
  ['load_accounts_erase', 'Load-test accounts erased'],
  ['account_erase', 'Account erased'],
  // #2609, #2610: the AI backend's.
  ['analysis_settings_set', 'AI settings changed'],
  ['analysis_settings_cleared', 'AI settings returned to .env'],
  ['analysis_model_checked', 'Model checked for tool calling'],
  // #2641: the instance's own admin pages.
  ['admin_code_minted', 'Admin sign-in code made'],
  ['admin_sign_in', 'Signed in to the admin pages'],
  ['admin_refused', 'Refused on the admin pages'],
  // #2642: the owner's passkeys for the admin pages.
  ['admin_passkey_enrolled', 'Admin passkey added'],
  ['admin_passkey_revoked', 'Admin passkey revoked'],
  ['admin_passkey_confirmed', 'Admin passkey confirmed on the host'],
  ['admin_address_changed', 'Admin address changed on the host'],
  // #2612: the Rooms section's.
  ['room_ended', 'Room ended'],
  // #2646: a registration decided from the instance's admin Accounts page.
  ['registration_decided', 'Registration decided'],
  // #2781: the emergency kit, downloaded from the server machine's admin pages.
  ['emergency_kit_downloaded', 'Emergency kit downloaded'],
  // #2782: the owner's claim of the instance from the app.
  ['owner_claim_code_minted', 'Owner claim code made'],
  ['owner_claim_confirmed', 'Owner claim confirmed'],
  ['owner_claim_discarded', 'Owner claim discarded'],
  ['owner_claim_reset', 'Owner claim reset on the host'],
  // #2784: the first-run setup wizard on the server machine, and the instance's own start.
  ['setup_code_minted', 'Setup code made'],
  ['setup_sign_in', 'Signed in to the setup page'],
  ['setup_refused', 'Setup sign-in attempts refused'],
  ['secret_generated', 'Secret made at start'],
  ['registration_mode_set', 'Registration mode set'],
  ['invite_minted', 'Rider invite made'],
  ['setup_done', 'Setup finished'],
  // #2792: the setup's AI step asked the local model server to download a model.
  ['analysis_model_pull', 'Model download asked for'],
  // #3886: every rider session and unused invite ended from the host, after a restore.
  ['rider_tokens_revoked', 'Rider sessions and invites revoked on the host'],
  // #5119: the owner looked riders up on the instance's admin pages.
  ['accounts_listed', 'Accounts page opened'],
  ['rooms_listed', 'Rooms page opened'],
  ['riders_listed', 'Riders looked up'],
  // #5122.
  ['sign_ins_listed', 'Sign-ins looked up'],
  ['riders_shown', 'Many riders shown in a day'],
  ['rider_opened', 'One rider’s page opened'],
  ['rider_email_shown', 'Email address shown'],
  ['rider_suspended', 'Account suspended'],
  ['rider_unsuspended', 'Suspension lifted'],
  ['rider_sessions_ended', 'Rider signed out everywhere'],
  ['rider_device_revoked', 'Rider’s device revoked'],
  // #5123: the Audit log page, once for each sign-in to the admin pages.
  ['audit_opened', 'Audit log opened'],
]);

/** An action in words; one this build does not know — a newer instance's — is shown by its own name. */
export function operatorActionLabel(action: string): string {
  return ACTION_LABEL.get(action) ?? action.replaceAll('_', ' ');
}

const SOURCE_TEXT = {
  app: 'from the app',
  cli: 'from the command line on the host',
  // #2641 (ADR 0069 D-8): the instance's own admin pages, by listener.
  admin_tunnel: 'from the admin pages, through the tunnel',
  admin_loopback: 'from the admin pages, on the server machine',
  // #2784 (ADR 0080 D-7): the setup wizard, and the instance's own start.
  setup: 'from the setup page, on the server machine',
  start: 'by the instance as it started',
} as const;

/** The device's IANA zone, which every Operate moment is drawn in, named (#2917). */
export function deviceTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** What the page holds: being read, a standing that sees nothing, or the owner's log. */
type Shown =
  | { readonly kind: 'reading' }
  | { readonly kind: 'not-shown'; readonly standing: Exclude<OperateStanding, 'owner'> }
  | {
      readonly kind: 'owner';
      readonly status: OperateStatusRead;
      readonly log: OperatorLogRead;
    };

function LogEntry({
  entry,
  landing,
  timeZone,
}: {
  readonly entry: OperatorLogEntry;
  readonly timeZone: string;
  /** Where focus lands when the last page arrives and *Show older entries* goes. */
  readonly landing?: Ref<HTMLLIElement> | undefined;
}): JSX.Element {
  return (
    <li {...(landing === undefined ? {} : { ref: landing, tabIndex: -1 })}>
      <strong>{operatorActionLabel(entry.action)}</strong>, {momentText(entry.at, timeZone)},{' '}
      {SOURCE_TEXT[entry.source]}: {entry.outcome}
      {entry.detail === null ? null : (
        <>
          {' '}
          (<code>{entry.detail}</code>)
        </>
      )}
      .
    </li>
  );
}

function OperatorLog({
  log,
  moreFailed,
  onMore,
  timeZone,
}: {
  readonly log: OperatorLogRead;
  readonly moreFailed: boolean;
  readonly onMore: (cursor: string) => Promise<void>;
  readonly timeZone: string;
}): JSX.Element {
  const [busy, setBusy] = useState(false);
  /**
   * How many entries were shown when *Show older entries* was pressed, or
   * `null`. When the page that comes is the last, the focused button goes,
   * and focus would fall to the document (WCAG 2.4.3): it moves instead to the
   * first entry that page brought.
   */
  const askedAt = useRef<number | null>(null);
  const [landingAt, setLandingAt] = useState<number | null>(null);
  const landing = useRef<HTMLLIElement>(null);

  useEffect(() => {
    const from = askedAt.current;
    if (from === null || log.kind !== 'page') return;
    askedAt.current = null;
    // While there is more the button stays, so focus stays wherever it is —
    // even on the document: Safari does not focus a button it clicks.
    if (log.next !== null) return;
    // Only when focus was left with nowhere to be — the button went with the
    // last page. A rider who moved on keeps theirs.
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const at = Math.min(from, log.entries.length - 1);
    if (at >= 0) setLandingAt(at);
  }, [log]);

  useEffect(() => {
    if (landingAt !== null) landing.current?.focus();
  }, [landingAt]);

  return (
    <section className="oyl-panel" aria-labelledby="oyl-operate-log">
      <h2 id="oyl-operate-log">Operator log</h2>
      <p>
        Every action as the instance’s operator, and each time an admin page showed riders, newest
        first.
      </p>
      {log.kind !== 'page' ? (
        <StatusMessage tone="warning" label="Not read" live>
          {OPERATOR_LOG_UNREADABLE_TEXT}
        </StatusMessage>
      ) : log.entries.length === 0 ? (
        <p className="oyl-muted">Nothing has been logged yet.</p>
      ) : (
        <ol className="oyl-operate__log">
          {log.entries.map((entry, index) => (
            <LogEntry
              key={entry.id}
              entry={entry}
              timeZone={timeZone}
              landing={index === landingAt ? landing : undefined}
            />
          ))}
        </ol>
      )}
      {log.kind === 'page' && log.next !== null ? (
        <>
          {moreFailed ? (
            <StatusMessage tone="warning" label="Not read" live>
              {OPERATOR_LOG_MORE_UNREADABLE_TEXT}
            </StatusMessage>
          ) : null}
          <p>
            <Button
              variant="secondary"
              unavailable={busy}
              onClick={() => {
                const cursor = log.next;
                if (busy || cursor === null || log.kind !== 'page') return;
                askedAt.current = log.entries.length;
                setBusy(true);
                void onMore(cursor).finally(() => {
                  setBusy(false);
                });
              }}
            >
              Show older entries
            </Button>
          </p>
        </>
      ) : null}
    </section>
  );
}

export function OperateView({
  port,
  timeZone = deviceTimeZone(),
}: {
  readonly port?: OperatePort | undefined;
  /** The IANA zone every moment is drawn in, named (#2917): the device's unless a test names one. */
  readonly timeZone?: string;
}): JSX.Element {
  const [shown, setShown] = useState<Shown>({ kind: 'reading' });
  const [moreFailed, setMoreFailed] = useState(false);
  /** Counts the reads begun: a page asked for under an older read is dropped. */
  const generation = useRef(0);

  const read = useCallback(async (): Promise<void> => {
    if (port === undefined) return;
    generation.current += 1;
    const standing = await port.standing();
    // The standing read is the only request made for anybody but the owner.
    if (standing !== 'owner') {
      setShown({ kind: 'not-shown', standing });
      return;
    }
    const [status, log] = await Promise.all([port.status(), port.log()]);
    setMoreFailed(false);
    setShown(
      log.kind === 'page' || log.kind === 'unreachable'
        ? { kind: 'owner', status, log }
        : { kind: 'not-shown', standing: log.kind },
    );
  }, [port]);

  useEffect(() => {
    void read();
  }, [read]);

  /** Append the next page to what is shown, or say it did not come. */
  async function more(cursor: string): Promise<void> {
    if (port === undefined) return;
    const askedUnder = generation.current;
    const next = await port.log(cursor);
    if (generation.current !== askedUnder) return;
    setMoreFailed(next.kind !== 'page');
    if (next.kind !== 'page') return;
    setShown((current) => {
      if (current.kind !== 'owner' || current.log.kind !== 'page') return current;
      if (current.log.next !== cursor) return current;
      return {
        kind: 'owner',
        status: current.status,
        log: {
          kind: 'page',
          entries: [...current.log.entries, ...next.entries],
          next: next.next,
        },
      };
    });
  }

  if (port === undefined) {
    return (
      <StatusMessage tone="warning" label="No local store">
        {OPERATE_NO_PORT}
      </StatusMessage>
    );
  }
  // Not a live region: it is drawn as the page opens, and a live region drawn
  // at load is announced twice (`StatusMessage` §`live`). What replaces it —
  // the not-the-owner sentence or the unreadable log — is live, so the end of
  // the read is announced.
  if (shown.kind === 'reading') return <p className="oyl-muted">Reading the instance…</p>;
  if (shown.kind === 'not-shown') {
    return (
      <>
        <StatusMessage tone="info" label="Not available" live>
          {OPERATE_STANDING_TEXT[shown.standing]}
        </StatusMessage>
        <p>
          <a href={hrefFor(routeById('instance'))}>Go to the instance screen</a>
        </p>
      </>
    );
  }
  return (
    <div className="oyl-operate">
      <p>{OPERATE_PURPOSE}</p>
      <OperateStatusPanel status={shown.status} timeZone={timeZone} />
      <OperateAccountsPanel status={shown.status} />
      <OperateBackupsPanel port={port} timeZone={timeZone} />
      <OperateAnalysisPanel port={port} timeZone={timeZone} />
      <OperateRoomsPanel port={port} timeZone={timeZone} />
      <OperateKeysPanel port={port} timeZone={timeZone} />
      <OperateProblemsPanel port={port} timeZone={timeZone} />
      <OperatorLog
        log={shown.log}
        moreFailed={moreFailed}
        onMore={async (cursor) => more(cursor)}
        timeZone={timeZone}
      />
    </div>
  );
}
