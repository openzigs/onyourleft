// SPDX-License-Identifier: AGPL-3.0-or-later

import type { StatementsPort } from '../instance/statements-port';
import { StatementsPanel } from './StatementsPanel';
import { ERASE_ACCOUNT_TEXT, EraseAccountPanel } from './EraseAccount';
import type { BlocksPort } from '../instance/blocks-port';
import { BlocksPanel } from './BlocksPanel';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  PANEL_HEADING_ATTRIBUTE,
  PanelSectionContext,
  usePanelHeading,
  type PanelSection,
} from '../design/panel-heading';

import type { CameraController } from '../camera/session';
import { Button } from '../design/Button';
import { KeptVisible } from '../design/KeptVisible';
import { StatusMessage } from '../design/StatusMessage';
import type {
  AccountChangesOutcome,
  DevicesOutcome,
  InstancePort,
  InstanceState,
} from '../instance/instance-port';
import type { ModerationPort, ModerationStanding } from '../instance/moderation-port';
import type { OperatePort, OperateStanding } from '../instance/operate-port';
import type { SyncPort } from '../instance/sync-port';
import { HostedServicePanel } from '../ride-analysis/HostedServicePanel';
import { hostedKeptVisible } from '../ride-analysis/hosted-consent';
import type { HostedSettingsPort } from '../ride-analysis/hosted-settings-port';
import { ScreenNotes } from '../design/ScreenHelp';
import { ListDetail, SELECTED_HEADING_ID, useTwoPanes } from '../shell/ListDetail';
import { hrefFor, hrefForInstanceSection, INSTANCE_ROUTE, routeById } from '../shell/routes';
import { InstanceDevices } from './InstanceDevices';
import { CHANGE_NAME_TEXT, InstanceNamePanel } from './InstanceName';
import { CANNOT_SYNC_TEXT, syncOffered } from '../support/release-channel';
import { ConnectFlow } from './ConnectFlow';
import { CARD_MEANS, InstanceKeys } from './InstanceKeys';
import { OWNER_CLAIM_TEXT } from './OwnerClaim';
import { RecoverAccount } from './RecoverAccount';
import { RecoveryAddressesPanel, RecoveryNudge } from './RecoveryAddresses';
import { LOSING_THE_KEY_TEXT, RecoveryCodesPanel } from './RecoveryCodes';
import { SyncPanel } from './SyncPanel';
import {
  ALL_INSTANCE_SECTIONS_TEXT,
  INSTANCE_SECTIONS,
  sectionsWithoutSync,
  INSTANCE_SECTIONS_LABEL,
  NO_INSTANCE_SECTION_HEADING,
  NO_INSTANCE_SECTION_TEXT,
  UNREAD_ACCOUNT_CHANGES_LINE,
  type InstanceSection,
  type InstanceSectionId,
} from './instance-sections';
import { instanceLine } from './MoreView';

export { RECOVERY_CODES_LEAD } from './RecoveryCodes';

/**
 * The Connect screen (#777, #778): an instance's address, signing in with this
 * device's key, what the instance holds, this athlete's devices on it (#773),
 * disconnecting, and deleting the account on the instance (#906).
 *
 * ## Before anything is sent, the rider is told what will be
 *
 * #778's criterion: before sign-in the screen lists what the instance will
 * receive, and that list is **kept visible** because it says what leaves the
 * device and to whom (#666's ruling). It stays on the screen once connected
 * too, as what the instance goes on receiving. {@link INSTANCE_KEPT_VISIBLE}
 * is the list, and `a11y/kept-visible.a11y.test.tsx` holds it to this route.
 *
 * Since #2828 it is a disclosure before sign-in, under the flow's controls
 * on every step (the owner's ruling of 2026-11-18). ⚠️ **Since #4015 that
 * disclosure is drawn CLOSED, under a one-line summary that is kept visible**
 * ({@link ReceivesBeforeConnect}): the pre-beta walkthrough found the screen
 * opening on a wall of text, and the issue asks for the list folded with one
 * line said. So before any press the rider reads {@link
 * INSTANCE_RECEIVES_SUMMARY} — what connecting sends, and that nothing more
 * goes until they choose — and the whole list is one press away. Once
 * connected the list is a section of its own, open, as before. The
 * kept-visible gate holds the summary before sign-in and the whole list after
 * it ({@link INSTANCE_KEPT_VISIBLE}, {@link INSTANCE_CONNECTED_KEPT_VISIBLE}).
 *
 * ## What is shown is what the instance says
 *
 * The instance's name and the rider's display name come from
 * `InstancePort.current`, which reads them from the instance — never from the
 * form — so after a reload the screen says what the instance holds (#777).
 *
 * ⚠️ **Every sentence here is rider-facing disclosure**, and the owner
 * approves each change to one in the pull request that ships it (#880
 * shipped the first; #1104 the saved workouts, workout goals and the
 * write-up line).
 */

/** What a sync sends, which a copy that cannot sync leaves out (#5059). */
const RECEIVES_A_SYNC =
  'Only if you sync with it, which needs the server’s card: your rides, whole, with their positions and heart rate, their write-ups and side-camera reports, a summary of each, your goals, notes and documents, your saved workouts and your workout goals. They are sealed on this device for the server alone, and stay on this device too. Nothing is synced until you press Sync now.';

/**
 * What an instance receives from this app. Kept visible. ⚠️ Since #778's
 * second pass it names a private room (#784, #785) and sync (#1195) too — a
 * reviewer who remembers three lines and "nothing else" is reading the old
 * file: rooms shipped, and sync's disclosure comes before sync does. Since
 * #3742 it names a recovery address too.
 */
export const INSTANCE_RECEIVES: readonly string[] = [
  'This device’s public key, which is how the server knows it is you. The private key never leaves this device.',
  'The name other riders will see, if you type one. It is sent each time you press Connect with a name typed, or “Sign in as the owner” after claiming your own server, and the server keeps it only if it has not seen this device before. Once you are connected you can change it on this screen. A server keeps your earlier names there too, for moderation.',
  'Your internet address and your device or browser type, as any server you connect to sees them.',
  'Connecting itself sends no ride, route, position or heart rate of yours.',
  // #3742: the one email address the app asks for, and only if the rider gives it.
  'Only if you add one: an email address to recover your account by, sealed, which the server keeps with your account and mails a code to.',
  'Only if you make or join a private room: the route of a room you make, the code you type to join one, your power and cadence while you ride in it, the weight you declare once as you join, and a race’s result.',
  RECEIVES_A_SYNC,
  'Only if you ask it for one: a ride’s numbers for a write-up, sealed, and — if you store your own key for a hosted service there and agree to it — that key, sealed, and your list of words to mask, and your privacy zones: their names, where they are and how large. Only if you switch them on: a summary of each block you have ridden, for a re-plan during the ride, and the side camera’s pictures, both sealed.',
];

export const INSTANCE_RECEIVES_LEAD = 'What the server receives from this app';

/**
 * The list in one line — #4015. Kept visible before sign-in, above the folded
 * list, and at the head of the list once connected. ⚠️ Draft wording for the
 * owner.
 */
export const INSTANCE_RECEIVES_SUMMARY =
  'Connecting sends this device’s public key, a name if you type one, your internet address and ' +
  'device type, and, if the server asks you to sign up, the username, email address, 18-or-over ' +
  'confirmation and health-data consent you give; your rides and anything else go only when you ' +
  'choose to send them.';

/**
 * `text`, or in a copy that cannot sync (#5059) `text` with `sync` out of it —
 * so that the two are one sentence, and a reworded one that no longer holds
 * `sync` fails `no-sync-in-this-copy.a11y.test.tsx`.
 */
function unlessNoSync(text: string, sync: string, instead = ''): string {
  return syncOffered() ? text : text.replace(sync, instead);
}

function receivesSummary(): string {
  return unlessNoSync(
    INSTANCE_RECEIVES_SUMMARY,
    '; your rides and anything else go only when you choose to send them',
  );
}

/**
 * Who holds it. Kept visible once connected. ⚠️ Since #4015 it names the
 * project's hosted server (#3504), as the privacy policy's "Who you are
 * sending it to" does (#3515): it said only that the project's instance ran
 * on its maintainer's computer at home behind Cloudflare, which a rider
 * invited to the hosted beta would take to be the server they were joining.
 * The home server is still named, and still through Cloudflare, because the
 * policy says it still runs. Draft wording for the owner.
 */
export const INSTANCE_BELONGS_TO_ITS_OPERATOR =
  'A server belongs to whoever runs it, and they decide how long it keeps what it receives. You ' +
  'can run your own, on a computer of yours. The project runs one too, on a rented server in the ' +
  'United States: it is in a beta, by invitation only, for adults in the United States, and the ' +
  'project can read what you sync to it. The project’s other server runs on its maintainer’s ' +
  'computer at home, and its traffic passes through Cloudflare, which decrypts it on the way.';

/** Public rooms — ruling Q5 of 2026-09-28. Kept visible. */
export const PUBLIC_ROOMS_ADULTS_ONLY =
  'Public rooms, where an instance offers them, are for adults only: you will be asked to confirm ' +
  'you are 18 or over before you join one.';

/** Voice chat — #778's comment of 2026-09-29, #794 option A. Kept visible. */
export const VOICE_CHAT_IS_DISCORD =
  'Voice chat in a room, where an instance offers it, happens on Discord, a separate service you ' +
  'choose to use: Discord receives your voice, and other riders in the voice channel see your ' +
  'Discord username and picture. Linking your Discord account is not in this version, so the ' +
  'instance keeps no Discord id of yours.';

/**
 * Shared devices — #3744. Kept visible, before sign-in and after it: a family
 * tablet signed in as one rider rides, syncs and races as that rider, and
 * nothing here signs in a second one beside them.
 */
export const ONE_RIDER_PER_INSTALL =
  'This app holds one rider’s account: one install, one rider. There is no account switching, ' +
  'so on a device you share, every ride, sync and room is the signed-in rider’s. Another rider ' +
  'needs the app on a device of their own.';

/** Disconnecting — #777's criterion, in words. Kept visible. */
export const DISCONNECT_KEEPS_RIDES =
  'Disconnecting removes the instance’s address and this device’s sign-in from this device, and ' +
  'ends the sign-in on the instance. Every ride stays on this device. What the instance already ' +
  'holds stays there. To have it deleted, delete your account on the instance from this screen ' +
  'while you are signed in, or ask whoever runs the instance. For the project’s own instance, ' +
  'that is its maintainer, as the privacy policy’s Contact section says.';

/**
 * Every sentence this route must never tuck away, connected or not — #666.
 * ⚠️ Since #4015, before sign-in, that is the one-line summary alone: the
 * list under it is folded until the rider opens it, and its lead is the
 * disclosure's summary, which is drawn but may not carry the mark.
 */
export const INSTANCE_KEPT_VISIBLE: readonly string[] = [INSTANCE_RECEIVES_SUMMARY];

/**
 * What the instance receives, whole: folded before sign-in, under its lead;
 * kept visible after it, as a section the lead heads.
 */
export const INSTANCE_RECEIVES_KEPT_VISIBLE: readonly string[] = [
  INSTANCE_RECEIVES_LEAD,
  ...INSTANCE_RECEIVES,
  INSTANCE_BELONGS_TO_ITS_OPERATOR,
  PUBLIC_ROOMS_ADULTS_ONLY,
  VOICE_CHAT_IS_DISCORD,
  ONE_RIDER_PER_INSTALL,
];

/** And once connected — #666; since #4015 the whole list of what it receives too. */
export const INSTANCE_CONNECTED_KEPT_VISIBLE: readonly string[] = [
  ...INSTANCE_RECEIVES_KEPT_VISIBLE,
  DISCONNECT_KEEPS_RIDES,
  // #906 item 2: what a rename keeps, said before the press.
  CHANGE_NAME_TEXT.earlierNames,
  // #3742: what uninstalling costs, said plainly and never tucked away.
  LOSING_THE_KEY_TEXT,
];

/**
 * Each connected section's own sentences that are never tucked away — #3650.
 * What the instance receives ({@link INSTANCE_RECEIVES_KEPT_VISIBLE}) is on
 * the screen whatever section is chosen, so it is no section's; these are the
 * rest of {@link INSTANCE_CONNECTED_KEPT_VISIBLE}, each in the section that
 * holds its control, and the hosted service's agreement in its own.
 * `a11y/kept-visible.a11y.test.tsx` opens each section and holds its list there.
 */
export function instanceSectionKeptVisible(
  /** The hosted service's address, which its agreement names. */
  hostedEndpoint: string,
): Readonly<Record<InstanceSectionId, readonly string[]>> {
  return {
    connection: [DISCONNECT_KEEPS_RIDES],
    name: [CHANGE_NAME_TEXT.earlierNames],
    devices: [LOSING_THE_KEY_TEXT],
    card: [],
    sync: [],
    'hosted-model': hostedKeptVisible(hostedEndpoint),
    blocked: [],
    account: [],
  };
}

/** Said where there is no port: nothing on this platform can connect. */
export const INSTANCE_NO_PORT =
  'This app cannot connect to an instance here, because this browser has no local store to ' +
  'keep a sign-in in.';

function ReceivesList(): JSX.Element {
  return (
    <>
      <ul>
        {INSTANCE_RECEIVES.filter((each) => syncOffered() || each !== RECEIVES_A_SYNC).map(
          (sentence) => (
            <li key={sentence}>{sentence}</li>
          ),
        )}
      </ul>
      <p>
        {unlessNoSync(
          INSTANCE_BELONGS_TO_ITS_OPERATOR,
          ' invitation only, for adults in the United States, and the project can read what you sync to it.',
          ' invitation only, for adults in the United States.',
        )}
      </p>
      <p>{PUBLIC_ROOMS_ADULTS_ONLY}</p>
      <p>{VOICE_CHAT_IS_DISCORD}</p>
      <p>
        {unlessNoSync(ONE_RIDER_PER_INSTALL, 'every ride, sync and room', 'every ride and room')}
      </p>
    </>
  );
}

/** Once connected: what the instance goes on receiving, as a section of its own. */
function Receives(): JSX.Element {
  return (
    <KeptVisible>
      <h2>{INSTANCE_RECEIVES_LEAD}</h2>
      <p>{receivesSummary()}</p>
      <ReceivesList />
    </KeptVisible>
  );
}

/**
 * Before sign-in (#2828): the same sentences in a disclosure under the flow's
 * controls on every step. Its summary is the lead, which a summary may hold and
 * a heading may not (`a11y/kept-visible.a11y.test.tsx`, N5). Since #4015 it is
 * drawn CLOSED, and the one line above it — kept visible, and the only marked
 * text here, since a mark may not sit in a closed disclosure — says what
 * connecting sends before any press.
 */
function ReceivesBeforeConnect(): JSX.Element {
  return (
    <div>
      <KeptVisible>
        <p>{receivesSummary()}</p>
      </KeptVisible>
      <details className="oyl-details">
        <summary>{INSTANCE_RECEIVES_LEAD}</summary>
        <ReceivesList />
      </details>
    </div>
  );
}

/** The Instance screen's link to Moderation, drawn for the instance's moderator only (#955). */
export const MODERATE_LINK_TEXT = 'Moderate this instance';

/** The Instance screen's link to Operate, drawn for the instance's owner only — never the deputy (#2603). */
export const OPERATE_LINK_TEXT = 'Operate this instance';

/** What the Instance screen says of terms the rider has not read (#909). ⚠️ Draft wording awaiting the owner's approval. */
export const TERMS_CHANGED_TEXT = {
  lead: (version: string) =>
    `This instance’s terms of service took effect on ${version}, and you have not read that version on this device.`,
  read: 'Read the terms',
  done: 'I have read them',
} as const;

/** Terms the rider has not read on this device (#909, DSA Art. 14(2)). */
function TermsChanged({
  origin,
  version,
  onRead,
}: {
  readonly origin: string;
  readonly version: string;
  readonly onRead: () => void;
}): JSX.Element {
  return (
    <StatusMessage tone="info" label="Terms of service">
      {TERMS_CHANGED_TEXT.lead(version)}{' '}
      <a href={new URL('/terms', origin).href} target="_blank" rel="noreferrer">
        {TERMS_CHANGED_TEXT.read}
      </a>{' '}
      (opens in a new tab).{' '}
      <Button variant="secondary" onClick={onRead}>
        {TERMS_CHANGED_TEXT.done}
      </Button>
    </StatusMessage>
  );
}

export function InstanceView({
  port,
  moderation,
  operate,
  sync,
  hostedSettings,
  statements,
  blocks,
  camera,
  selection,
}: {
  /**
   * The chosen section's id, from `#/settings/instance/selected/<section>`
   * (#3650), or `undefined` for the list. Read only once connected; an id
   * that names no listed section says so.
   */
  readonly selection?: string | undefined;
  /**
   * The device's camera, to scan the instance's card with (#2785). Without
   * one the card boxes are paste-only.
   */
  readonly camera?: CameraController | undefined;
  /**
   * The statements of reasons about this rider's account (#910): read once
   * the device has an instance, signed in or not — a suspended rider cannot
   * sign in, and is the one who most needs to read why. The same port deletes
   * the account on the instance, for a rider who is signed in (#906).
   */
  readonly statements?: StatementsPort | undefined;
  /** The riders this rider blocked, to undo a block by (#1529): drawn only once signed in. */
  readonly blocks?: BlocksPort | undefined;
  readonly port?: InstancePort | undefined;
  /** Asked, once connected, whether this account moderates the instance (#955). */
  readonly moderation?: ModerationPort | undefined;
  /** Asked, once connected, whether this account OWNS the instance (#2603). */
  readonly operate?: OperatePort | undefined;
  /** Sync with the instance (#1195): drawn only once connected, and only offered with a card. */
  readonly sync?: SyncPort | undefined;
  /** A hosted model service on the rider's own key (#1251): drawn only once connected. */
  readonly hostedSettings?: HostedSettingsPort | undefined;
}): JSX.Element {
  const [state, setState] = useState<InstanceState | undefined>(undefined);
  const [standing, setStanding] = useState<ModerationStanding | undefined>(undefined);
  const [ownership, setOwnership] = useState<OperateStanding | undefined>(undefined);
  const [devices, setDevices] = useState<DevicesOutcome | undefined>(undefined);
  const [changes, setChanges] = useState<AccountChangesOutcome | undefined>(undefined);
  /** The key this screen revoked (#1208): the list is shown marked after it. */
  const [revoked, setRevoked] = useState<string | undefined>(undefined);
  /** This screen signed in after a claim (#2823): the connected screen says whether it owns the server. */
  const [claimed, setClaimed] = useState(false);
  const [busy, setBusy] = useState(false);
  // #3753: the codes not yet typed back are held by the port, which outlives
  // this screen, so leaving it and coming back shows them again. In memory only.
  const [recoveryCodes, setShownCodes] = useState<readonly string[] | undefined>(() =>
    port?.unkeptRecoveryCodes(),
  );
  /** Show `codes` and have the port hold them, or drop both with `undefined`. */
  const setRecoveryCodes = (codes: readonly string[] | undefined): void => {
    port?.holdRecoveryCodes(codes);
    setShownCodes(codes);
  };
  /**
   * The heading of the section this screen opens with, whichever state it is
   * in (#4209): once the codes are put away, focus goes here rather than to
   * the page, so a keyboard or screen-reader rider keeps their place.
   * Connected, it is the list's heading, for one pane with nothing chosen;
   * with a section shown its heading is taken instead (#3650).
   */
  const screenHeading = useRef<HTMLHeadingElement>(null);
  /**
   * What this screen hands the detail pane, connected (#3650): where the
   * chosen section's heading is looked for, as `ListDetail` looks only in its
   * own detail pane rather than the whole page (#4267).
   */
  const detailBox = useRef<HTMLDivElement>(null);
  /** This screen deleted the account on the instance (#906): said once the device is disconnected. */
  const [erased, setErased] = useState(false);
  const two = useTwoPanes();
  /**
   * #3650: an action on this screen ended the connection — Disconnect, or a
   * deleted account — so the list of sections, and the control that was
   * pressed, are gone. Focus goes to the not-connected screen's heading
   * rather than falling to the page.
   */
  const focusConnect = useRef(false);
  const firstSection = useRef<'devices' | 'connection' | undefined>(undefined);
  const devicesHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!focusConnect.current || state?.kind !== 'not-connected') return;
    focusConnect.current = false;
    document.getElementById(CONNECT_HEADING_ID)?.focus();
  });

  /**
   * Whether this screen is still drawn (#2851). A read is four answers from
   * the instance, one after the other, and a rider can leave between any two.
   * ⚠️ **Every `await` in {@link read} is followed by a look at this before
   * anything is set or asked**: an answer that arrives for a screen that has
   * gone sets nothing and asks the instance nothing more.
   */
  const drawn = useRef(true);
  useEffect(() => {
    // Set here as well as above: a development double-mount runs the cleanup once.
    drawn.current = true;
    return () => {
      drawn.current = false;
    };
  }, []);

  const read = useCallback(async (): Promise<void> => {
    if (port === undefined) return;
    const now = await port.current();
    if (!drawn.current) return;
    setState(now);
    setStanding(undefined);
    setOwnership(undefined);
    if (now.kind === 'connected') {
      setDevices(undefined);
      const listed = await port.devices();
      if (!drawn.current) return;
      setDevices(listed);
      // #1208: every notice, at each sealed read of this screen.
      const noticed = await port.accountChanges();
      if (!drawn.current) return;
      setChanges(noticed);
      // Both read `GET /v1/auth/account`, so they are asked together rather
      // than one after the other (#2617's review). #2603: only the instance's
      // owner is offered Operate.
      const [moderating, owning] = await Promise.all([moderation?.standing(), operate?.standing()]);
      if (!drawn.current) return;
      if (moderating !== undefined) setStanding(moderating);
      if (owning !== undefined) setOwnership(owning);
    }
  }, [port, moderation, operate]);

  useEffect(() => {
    void read();
  }, [read]);

  if (port === undefined) {
    return (
      <>
        <StatusMessage tone="warning" label="No local store" className="oyl-instance-flow">
          {INSTANCE_NO_PORT}
        </StatusMessage>
        <InstanceNotes />
      </>
    );
  }

  async function disconnect(): Promise<void> {
    if (port === undefined) return;
    setBusy(true);
    await port.disconnect();
    setBusy(false);
    setRecoveryCodes(undefined);
    setDevices(undefined);
    setChanges(undefined);
    setRevoked(undefined);
    setClaimed(false);
    focusConnect.current = true;
    await read();
  }

  if (state === undefined) {
    return (
      <>
        <p className="oyl-muted oyl-instance-flow">Reading this device’s connection…</p>
        <InstanceNotes />
      </>
    );
  }

  // #3742: the codes stay until the rider has typed one back — never dismissed by a glance.
  const codesPanel =
    recoveryCodes === undefined || recoveryCodes.length === 0 ? null : (
      <RecoveryCodesPanel
        codes={recoveryCodes}
        origin={state.kind === 'not-connected' ? undefined : state.origin}
        onDone={() => {
          setRecoveryCodes(undefined);
          // #4209: the button pressed is about to go with the panel; the
          // heading above stays, so it can take focus now. Connected, it is
          // the heading of the pane shown (#3650, maintainer decision
          // 2026-12-10): the chosen section's, which holds the selected-heading
          // id — looked for in this screen's detail only (#4267) — or else
          // (one pane, nothing chosen) the list's. Never one in a section box
          // that is `hidden`.
          const chosen = detailBox.current?.querySelector(`#${SELECTED_HEADING_ID}`);
          (chosen instanceof HTMLElement ? chosen : screenHeading.current)?.focus();
        }}
      />
    );

  if (state.kind === 'not-connected') {
    return (
      <>
        <section className="oyl-panel oyl-instance-flow" aria-labelledby={CONNECT_HEADING_ID}>
          <h2 id={CONNECT_HEADING_ID} ref={screenHeading} tabIndex={-1}>
            Connect
          </h2>
          {erased ? (
            <StatusMessage tone="success" live>
              {ERASE_ACCOUNT_TEXT.erased}
            </StatusMessage>
          ) : null}
          {/* #2828: one scan, then one question about where the code came from. */}
          <ConnectFlow
            port={port}
            camera={camera}
            onConnected={(outcome, byClaim) => {
              setErased(false);
              setClaimed(byClaim);
              setRecoveryCodes(outcome.recoveryCodes ?? port.unkeptRecoveryCodes());
              // ⚠️ What the screen now shows is READ BACK from the instance, not the form.
              void read();
            }}
          />
          {/* #3742: a rider who lost every device brings this one in with a recovery code. */}
          <RecoverAccount
            port={port}
            onRecovered={(outcome) => {
              setErased(false);
              setClaimed(false);
              // New codes from a full reset are shown even when the sign-in
              // after it failed: the instance has already replaced the old ones.
              setRecoveryCodes(outcome.recoveryCodes ?? port.unkeptRecoveryCodes());
              if (outcome.kind === 'connected') void read();
            }}
          />
          {codesPanel}
          <ReceivesBeforeConnect />
          {/* #1195: with no instance on this device the panel draws nothing at
            all; it is here so that only its own availability decides. */}
          {sync === undefined ? null : <SyncPanel port={sync} />}
        </section>
        <InstanceNotes />
      </>
    );
  }

  // #993: what disconnecting keeps stays on the screen, as a note BELOW the
  // control it is about rather than above it.
  const disconnectControl = (
    <>
      <Button
        variant="secondary"
        disabled={busy}
        onClick={() => {
          void disconnect();
        }}
      >
        Disconnect
      </Button>
      <KeptVisible>
        <p className="oyl-note">{DISCONNECT_KEEPS_RIDES}</p>
      </KeptVisible>
    </>
  );

  if (state.kind !== 'connected') {
    // Signed out, unreachable or unreadable: one flow, as before #3650.
    return (
      <>
        <div className="oyl-sections oyl-instance-flow">
          <section className="oyl-panel" aria-labelledby="oyl-instance-not-signed-in">
            <h2 id="oyl-instance-not-signed-in" ref={screenHeading} tabIndex={-1}>
              Not signed in
            </h2>
            <StatusMessage tone="warning" label="Not signed in" live>
              {state.kind === 'signed-out'
                ? `The instance at ${state.origin} no longer accepts this device’s sign-in. Disconnect, then connect again.`
                : state.kind === 'unreadable'
                  ? state.text
                  : `The instance at ${state.origin} did not answer. It may be down, or this device may be offline.`}
            </StatusMessage>
            {disconnectControl}
          </section>

          {statements === undefined ? null : (
            <StatementsPanel
              port={statements}
              onErased={() => {
                void read();
              }}
            />
          )}

          {codesPanel}

          {/* #1210: a sign-in this device cannot read is opened again by a card given here. */}
          {state.kind === 'unreadable' ? (
            <InstanceKeys port={port} camera={camera} onChange={() => void read()} />
          ) : null}

          {sync === undefined ? null : <SyncPanel port={sync} />}

          <Receives />
        </div>
        <InstanceNotes />
      </>
    );
  }

  /*
   * #3650: connected, a list of sections beside the chosen one. A section is
   * listed only where its panel is drawn — the conditions each had on the one
   * page before. Every listed section is MOUNTED, and `hidden` while another
   * is chosen, as `ListDetail` keeps its own panes: a name, a hosted key or a
   * card half typed survives a look at another section, and each panel reads
   * the instance once, on arrival, as it did on the one page — choosing a
   * section asks the instance nothing.
   */
  const listed = (
    syncOffered() ? INSTANCE_SECTIONS : sectionsWithoutSync(CANNOT_SYNC_TEXT, CARD_MEANS)
  ).filter((section) => {
    switch (section.id) {
      case 'sync':
        return sync !== undefined;
      case 'hosted-model':
        return hostedSettings !== undefined;
      case 'blocked':
        return blocks !== undefined;
      case 'account':
        return statements !== undefined;
      default:
        return true;
    }
  });
  // #1208's notices not yet read are a security notice: said in the Your
  // devices row, and the section shown first at two panes.
  const unread = changes?.kind === 'read' && changes.notices.length > 0;
  // The section shown first is settled once per arrival, when the notices are
  // known, and kept: reading them must not move the rider (and their focus)
  // out of the section they just acted in.
  if (changes === undefined) firstSection.current = undefined;
  else firstSection.current ??= unread ? 'devices' : 'connection';
  const shownId: string | undefined =
    selection ?? (two ? (firstSection.current ?? 'connection') : undefined);
  const shown = listed.find((section) => section.id === shownId);

  const rowLine = (section: InstanceSection): string =>
    section.id === 'connection'
      ? (instanceLine(state) ?? '')
      : section.id === 'devices' && unread
        ? UNREAD_ACCOUNT_CHANGES_LINE
        : (section.line ?? '');

  const list = (
    <>
      <ul className="oyl-pane-list oyl-instance-sections">
        {listed.map((section) => (
          <li key={section.id} className="oyl-pane-list__item">
            <a
              href={hrefForInstanceSection(section.id)}
              data-oyl-select={section.id}
              aria-current={section.id === shown?.id ? 'true' : undefined}
              aria-describedby={`oyl-instance-section-${section.id}`}
            >
              {section.label}
            </a>
            <p id={`oyl-instance-section-${section.id}`} className="oyl-muted tw:mb-0">
              {rowLine(section)}
            </p>
          </li>
        ))}
      </ul>
      {/* The route's note, at the end of the list pane at two panes, where
          `ListDetail` places a list–detail route's own. */}
      {two ? <InstanceNotes /> : null}
    </>
  );

  const body = (id: InstanceSectionId): JSX.Element | null => {
    switch (id) {
      case 'connection':
        return (
          <HeadedPanel ownId="oyl-instance-connected" heading="Connected">
            <dl className="oyl-instance__facts">
              <dt>Instance</dt>
              <dd>{state.instanceName ?? 'This instance has no name'}</dd>
              <dt>Address</dt>
              <dd>{state.origin}</dd>
              <dt>Your name there</dt>
              <dd>{state.displayName}</dd>
            </dl>
            {/* #2823: after a claim, whether the server now says this device owns it. */}
            {claimed && ownership === 'owner' ? (
              <StatusMessage tone="success" label="Claimed" live>
                {OWNER_CLAIM_TEXT.owned}
              </StatusMessage>
            ) : claimed && ownership === 'not-owner' ? (
              <StatusMessage tone="warning" label="Not the owner yet" live>
                {OWNER_CLAIM_TEXT['not-owner']}
              </StatusMessage>
            ) : null}
            {/* Controls first (#666): the one action on this state is here, not
                under the device list. */}
            {disconnectControl}
            {/* #909: terms the rider has not read here — new, or changed since. */}
            {state.termsUnread && state.termsVersion !== null ? (
              <TermsChanged
                origin={state.origin}
                version={state.termsVersion}
                onRead={() => {
                  port.markTermsRead(state.termsVersion ?? '');
                  void read();
                }}
              />
            ) : null}
            {/* #955: only the instance's moderator is offered the link. */}
            {standing === 'moderator' ? (
              <p>
                <a href={hrefFor(routeById('moderation'))}>{MODERATE_LINK_TEXT}</a>
              </p>
            ) : null}
            {/* #2603: only the instance's owner is offered the link — never the deputy. */}
            {ownership === 'owner' ? (
              <p>
                <a
                  className="oyl-button oyl-button--secondary"
                  href={hrefFor(routeById('operate'))}
                >
                  {OPERATE_LINK_TEXT}
                </a>
              </p>
            ) : null}
            {state.sourceUrl === null ? null : (
              <p>
                <a href={state.sourceUrl} target="_blank" rel="noreferrer">
                  Get the source code of this instance
                </a>{' '}
                (opens in a new tab).
              </p>
            )}
          </HeadedPanel>
        );
      case 'name':
        // #906 item 2: the name shown under Connection is read back.
        return (
          <InstanceNamePanel
            port={port}
            onRenamed={() => {
              void read();
            }}
          />
        );
      case 'devices':
        return (
          <HeadedPanel
            ownId="oyl-instance-devices"
            heading="Your devices on this instance"
            headingRef={devicesHeading}
          >
            <InstanceDevices
              port={port}
              devices={devices}
              changes={changes}
              revoked={revoked}
              onRevoked={(publicKey) => {
                setRevoked(publicKey);
                void read();
              }}
              onAcknowledged={() => {
                // The button just pressed goes with the notices: focus goes to
                // the section's heading on purpose, not to the page.
                void port.accountChanges().then((outcome) => {
                  setChanges(outcome);
                  devicesHeading.current?.focus();
                });
              }}
            />
            {/* #3742: the other ways back in, beside the devices — give, confirm
                and clear a recovery address; the list is read back. */}
            <RecoveryAddressesPanel
              port={port}
              devices={devices}
              onChange={() => {
                void read();
              }}
            />
          </HeadedPanel>
        );
      case 'card':
        // #1210: the card that seals sync and write-ups for this instance.
        return <InstanceKeys port={port} camera={camera} onChange={() => void read()} />;
      case 'sync':
        return sync === undefined ? null : <SyncPanel port={sync} />;
      case 'hosted-model':
        // #1251: only for a device signed in, so it never asks an instance that will not answer.
        return hostedSettings === undefined ? null : <HostedServicePanel port={hostedSettings} />;
      case 'blocked':
        // #1529: only for a device signed in, as the hosted service above.
        return blocks === undefined ? null : <BlocksPanel port={blocks} />;
      case 'account':
        return statements === undefined ? null : (
          <>
            <StatementsPanel
              port={statements}
              onErased={() => {
                void read();
              }}
            />
            {/* #906: a suspended rider is offered it with their data, in the
                statements above (#1517). */}
            <EraseAccountPanel
              port={statements}
              onErased={() => {
                setErased(true);
                setRecoveryCodes(undefined);
                setDevices(undefined);
                setChanges(undefined);
                setRevoked(undefined);
                focusConnect.current = true;
                void read();
              }}
            />
          </>
        );
    }
  };

  const sections = listed.map((section) => (
    <InstanceSectionBox key={section.id} section={section} chosen={section.id === shown?.id}>
      {body(section.id)}
    </InstanceSectionBox>
  ));

  const detail = (
    <div ref={detailBox}>
      {shownId !== undefined && shown === undefined ? (
        // The shape of every list–detail route's "not found": a heading that
        // ends "not found", then what it means.
        <div className="oyl-selected">
          <h2 id={SELECTED_HEADING_ID} tabIndex={-1}>
            {NO_INSTANCE_SECTION_HEADING}
          </h2>
          <p>
            {NO_INSTANCE_SECTION_TEXT}
            {/* At one pane the layout's own back link above the heading says
                the same words and goes to the same place. */}
            {two ? (
              <>
                {' '}
                <a href={hrefFor(INSTANCE_ROUTE)}>{ALL_INSTANCE_SECTIONS_TEXT}</a>
              </>
            ) : null}
          </p>
        </div>
      ) : null}
      {sections}
      {/* #778: what the instance goes on receiving is on the screen whatever
          section is chosen. At two panes the panes fill the column and scroll
          on their own, so it ends the detail pane: below them it would take
          their height. */}
      {two ? <Receives /> : null}
    </div>
  );

  return (
    <>
      {/* #3742: the codes are shown once, and never behind a section the rider
          did not open — above the panes, on every section, until put away. */}
      {codesPanel}
      {/* #3742: one device and no address is an account one lost phone away
          from gone — above the panes too, on every section. */}
      <RecoveryNudge port={port} devices={devices} />
      <ListDetail
        route={LIST_ROUTE}
        selection={selection}
        listLabel={INSTANCE_SECTIONS_LABEL}
        listHeadingRef={screenHeading}
        detailLabel={shown?.label ?? 'Instance section'}
        backLabel={ALL_INSTANCE_SECTIONS_TEXT}
        detailWithoutSelection={false}
        list={list}
        detail={detail}
      />
      {two ? null : (
        <>
          <Receives />
          <InstanceNotes />
        </>
      )}
    </>
  );
}

/**
 * The route's own note (#993), and the route as `ListDetail` is handed it,
 * without it: the note is drawn here, under what the server receives, as the
 * shell drew it under the one page before #3650, rather than by the layout
 * above that list.
 */
const { notes: INSTANCE_NOTES, ...LIST_ROUTE } = INSTANCE_ROUTE;

function InstanceNotes(): JSX.Element | null {
  return INSTANCE_NOTES === undefined ? null : <ScreenNotes notes={INSTANCE_NOTES} />;
}

/**
 * One section of the connected screen (#3650). Owner ruling 2026-12-10: the
 * section is headed by its panel's own heading — the first panel heading
 * drawn in it, which takes the selected-heading id while the section is
 * chosen — and its list label is not repeated above that. Only while no panel
 * in it has drawn a heading (a panel still reading, or one with nothing to
 * show) is the label its heading, so that the pane is never headless.
 */
function InstanceSectionBox({
  section,
  chosen,
  children,
}: {
  readonly section: InstanceSection;
  readonly chosen: boolean;
  readonly children: ReactNode;
}): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLHeadingElement>(null);
  const [owner, setOwner] = useState<string | undefined>(undefined);
  /**
   * #4267: the label heading held focus — it was the chosen section's heading
   * when focus was handed there — and a panel has just drawn the heading that
   * replaces it. Removing the label would drop focus to the page; it goes to
   * the panel's heading instead.
   */
  const carryFocus = useRef(false);
  // The first panel heading drawn, read from the page: on arrival, and each
  // time a panel draws or takes away its heading (its `ref`). Read while the
  // label heading is still drawn, so whether it holds focus can be known.
  const headingsChanged = useCallback((): void => {
    const first = box.current?.querySelector(`h2[${PANEL_HEADING_ATTRIBUTE}]`);
    const next = first?.getAttribute(PANEL_HEADING_ATTRIBUTE) ?? undefined;
    if (next !== undefined && label.current !== null && document.activeElement === label.current) {
      carryFocus.current = true;
    }
    setOwner(next);
  }, []);
  useLayoutEffect(headingsChanged, [headingsChanged]);
  useLayoutEffect(() => {
    if (!carryFocus.current || owner === undefined) return;
    carryFocus.current = false;
    const heading = box.current?.querySelector(`#${SELECTED_HEADING_ID}`);
    if (heading instanceof HTMLElement) heading.focus();
  }, [owner]);
  const panelSection = useMemo(
    (): PanelSection => ({
      owner,
      focus: chosen ? { id: SELECTED_HEADING_ID, tabIndex: -1 } : undefined,
      headingsChanged,
    }),
    [owner, chosen, headingsChanged],
  );
  return (
    <div ref={box} data-oyl-instance-section={section.id} hidden={!chosen}>
      {owner === undefined ? (
        <h2 ref={label} {...(panelSection.focus ?? {})}>
          {section.label}
        </h2>
      ) : null}
      <PanelSectionContext.Provider value={panelSection}>{children}</PanelSectionContext.Provider>
    </div>
  );
}

/** A panel drawn by this screen itself, opening with its heading (`usePanelHeading`). */
function HeadedPanel({
  ownId,
  heading,
  headingRef,
  children,
}: {
  readonly ownId: string;
  readonly heading: string;
  /** Given, the heading can take focus however it is placed. */
  readonly headingRef?: RefObject<HTMLHeadingElement | null>;
  readonly children: ReactNode;
}): JSX.Element {
  const { ref: drawnRef, ...props } = usePanelHeading(ownId);
  const ref = useCallback(
    (element: HTMLHeadingElement | null): void => {
      if (headingRef !== undefined) headingRef.current = element;
      drawnRef?.();
    },
    [headingRef, drawnRef],
  );
  return (
    <section className="oyl-panel" aria-labelledby={props.id}>
      <h2 {...props} ref={ref} {...(headingRef === undefined ? {} : { tabIndex: -1 })}>
        {heading}
      </h2>
      {children}
    </section>
  );
}

/** The not-connected screen's heading, which focus goes to once the list has gone. */
const CONNECT_HEADING_ID = 'oyl-instance-connect';
