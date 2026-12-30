// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A stand-in {@link InstancePort} for the views, the accessibility walk and
 * the browser harnesses (#777). Test support, never shipped.
 *
 * It keeps what an instance would: the connection, the athlete's display name
 * and their devices, and answers every method from that — so a screen that
 * showed the name it was typed rather than the name read back would show the
 * wrong one here too. It sends nothing anywhere.
 */

import {
  cardFromPin,
  codeWithCard,
  INSTANCE_KEY_TEXT,
  readCodeWithCard,
  type LoadedFrom,
} from './instance-pin';
import { CLAIM_REFUSAL_TEXT } from './instance-port';

/** A copy of the app opened from this device: sealed features are offered (#1192, ADR 0047 D-11). */
export const LOADED_LOCALLY: LoadedFrom = { native: false, href: 'http://localhost:5173/' };

/** A copy of the app a website served: no sealed feature is offered (#1192, ADR 0047 D-11). */
export const LOADED_FROM_A_WEBSITE: LoadedFrom = { native: false, href: 'https://app.example/' };

/**
 * What a port that seals needs, for a device that holds NO card (#1210): it
 * calls in plaintext and seals nothing, so its key is never asked for — and
 * asking is a failure here, not a silent sealed request.
 */
export const NO_CARD_DEVICE = {
  loadedFrom: LOADED_LOCALLY,
  signingKey: (): Promise<never> =>
    Promise.reject(new Error('a device with no card signs no sealed request')),
} as const;
import type { AccountChangeEntry } from './account-change-notices';
import type {
  AccountChangesOutcome,
  CardOutcome,
  ClaimOutcome,
  ConnectOutcome,
  DevicesOutcome,
  InstanceDevice,
  InstancePort,
  InstanceState,
  KeysOutcome,
  RecoverOutcome,
  RecoveryAddress,
  RenameOutcome,
  SignInMailOutcome,
  SignUpAsks,
} from './instance-port';
import {
  MODERATION_REFUSAL_TEXT,
  NOTHING_CHANGED_TEXT,
  RESTRICTING_ACTIONS,
  type StatementInput,
  type ModerationList,
  type ModerationLogEntry,
  type ModerationOutcome,
  type ModerationPort,
  type ModerationStanding,
  type OpenReport,
  type PendingRegistration,
  type ReceivedNotice,
  type OpenAppeal,
  type SuspendedAccount,
} from './moderation-port';
import type {
  LocalModels,
  OperateAnalysis,
  OperateJobs,
  OperateBackup,
  OperateBackUpNow,
  OperateKeys,
  OperatePort,
  OperateRoom,
  OperateProblem,
  OperateStanding,
  OperateStatus,
  OperatorLogEntry,
  ToolCheckOutcome,
} from './operate-port';

export interface ScriptedInstance {
  readonly port: InstancePort;
  /** Every method called, in order. */
  readonly calls: string[];
  /** What the instance holds — change it to change what the next read answers. */
  held: {
    connected: boolean;
    origin: string;
    instanceName: string | null;
    displayName: string;
    sourceUrl: string | null;
    devices: readonly InstanceDevice[];
    /** The pinned fingerprint, 52 base32 characters, or `undefined` for a device with no card (#1190). */
    pin: string | undefined;
    /** The date the instance's terms took effect (#909), or `null` for none. */
    termsVersion: string | null;
    /** The terms version this device marked read, if any (#909). */
    termsRead: string | undefined;
    /** The account-change log (#1208), oldest first. */
    changes: readonly AccountChangeEntry[];
    /** This device's mark in it (#1208): the notices are the other keys' entries after it. */
    acknowledgedThrough: number;
    /** The athlete's recovery addresses (#3742), as the device list answers them. */
    addresses: readonly RecoveryAddress[];
    /** An address given and awaiting its mailed code (#3742), or `undefined`. */
    pendingAddress: string | undefined;
    /** Whether the one-device nudge was set aside on this device (#3742). */
    nudgeDismissed: boolean;
  };
}

/** The code a scripted instance "mails" to a recovery address (#3742). */
export const SCRIPTED_MAILED_CODE = 'mnpq-rstv';

/** A fingerprint a scripted card carries: 52 base32 characters, padding bits clear. */
export const SCRIPTED_FINGERPRINT = `${'ABCD'.repeat(12)}EFGA`;

/** A second one, for the confirm-new-card screen. */
export const SCRIPTED_NEW_FINGERPRINT = `${'WXYZ'.repeat(12)}234A`;

/**
 * A September 2026 moment on the device's own calendar, in Unix seconds
 * (#1511): the notices and the Devices row write the device's calendar, so a
 * fixture at a UTC moment names a different day east of UTC+12 or west of
 * UTC-11. Local, it names the same day in every zone a test runs in.
 */
const september = (date: number, hour = 12, minute = 0): number =>
  new Date(2026, 8, date, hour, minute).getTime() / 1000;

/** Two devices, one of them this one — the shape `GET /v1/auth/devices` answers. */
export const SCRIPTED_DEVICES: readonly InstanceDevice[] = [
  {
    publicKey: 'a1'.repeat(32),
    addedAt: september(21, 14, 13),
    lastUsedAt: september(27, 9, 6),
    revokedAt: null,
    thisDevice: true,
  },
  {
    publicKey: 'b2'.repeat(32),
    addedAt: september(22),
    lastUsedAt: null,
    revokedAt: null,
    thisDevice: false,
  },
];

const THIS_DEVICE_KEY = 'a1'.repeat(32);
const OTHER_DEVICE_KEY = 'b2'.repeat(32);

/**
 * The account-change log behind {@link SCRIPTED_DEVICES} (#1208): this device
 * linked the other, and the other then gave a recovery address and made a
 * link code — three notices on this device until it acknowledges them: the
 * key its code added (#3744), the address and the other's code.
 */
export const SCRIPTED_ACCOUNT_CHANGES: readonly AccountChangeEntry[] = [
  {
    id: 1,
    at: september(22, 4, 6),
    kind: 'link_code_minted',
    actorKey: THIS_DEVICE_KEY,
    subjectKey: null,
    subjectAddedAt: null,
    via: null,
    address: null,
  },
  {
    id: 2,
    at: september(22),
    kind: 'key_added',
    actorKey: THIS_DEVICE_KEY,
    subjectKey: OTHER_DEVICE_KEY,
    subjectAddedAt: september(22),
    via: 'link_code',
    address: null,
  },
  {
    id: 3,
    at: september(23),
    kind: 'address_added',
    actorKey: OTHER_DEVICE_KEY,
    subjectKey: null,
    subjectAddedAt: null,
    via: null,
    address: 'rider@example.org',
  },
  {
    id: 4,
    at: september(24),
    kind: 'link_code_minted',
    actorKey: OTHER_DEVICE_KEY,
    subjectKey: null,
    subjectAddedAt: null,
    via: null,
    address: null,
  },
];

export interface ScriptedInstanceOptions {
  readonly connected?: boolean;
  /** What `connect` answers, when not a plain success. */
  readonly connectAnswer?: ConnectOutcome;
  /** What `current` answers when connected, when not a plain `connected`. */
  readonly state?: InstanceState;
  /** The pin the device starts with (#1190); none unless given. */
  readonly pin?: string;
  /** What `keys` answers when pinned, when not a plain `trusted`. */
  readonly keys?: KeysOutcome;
  /** What `offerCard` answers, when not what the held pin implies. */
  readonly cardAnswer?: CardOutcome;
  /** What `rename` answers, when not a plain success; a refusal changes nothing held. */
  readonly renameAnswer?: RenameOutcome;
  /**
   * What `claimOwner` answers (#2823), when not what the line implies: a
   * card and a code are a pending claim with {@link SCRIPTED_COMPARISON_CODE}.
   */
  readonly claimAnswer?: ClaimOutcome;
  /** What `signInAsOwner` answers, when not a plain success (#2823). */
  readonly ownerSignInAnswer?: ConnectOutcome;
  /** What `recover` answers (#3742), when not a plain success. */
  readonly recoverAnswer?: RecoverOutcome;
  /** What `requestSignInMail` answers (#3908), when not `asked`. */
  readonly signInMailAnswer?: SignInMailOutcome;
  /** The devices the instance holds, when not {@link SCRIPTED_DEVICES}. */
  readonly devices?: readonly InstanceDevice[];
  /** The recovery addresses it holds (#3742); none unless given. */
  readonly addresses?: readonly RecoveryAddress[];
  /** What the instance asks a new rider for (#3509); `off` unless given. */
  readonly signUpAsks?: SignUpAsks;
}

/** The six digits a scripted claim shows (#2823). */
export const SCRIPTED_COMPARISON_CODE = '482913';

export function scriptedInstance(options: ScriptedInstanceOptions = {}): ScriptedInstance {
  const calls: string[] = [];
  /** #3753: the codes not yet typed back, in this port's memory, as the real port holds them. */
  let unkeptCodes: readonly string[] | undefined;
  const scripted: ScriptedInstance = {
    calls,
    held: {
      connected: options.connected ?? false,
      origin: 'https://ride.example',
      instanceName: 'Lanes by the old quarry',
      displayName: 'Rider',
      sourceUrl:
        'https://github.com/openzigs/onyourleft/tree/0123456789abcdef0123456789abcdef01234567',
      devices: options.devices ?? SCRIPTED_DEVICES,
      pin: options.pin,
      termsVersion: null,
      termsRead: undefined,
      changes: SCRIPTED_ACCOUNT_CHANGES,
      acknowledgedThrough: 0,
      addresses: options.addresses ?? [],
      pendingAddress: undefined,
      nudgeDismissed: false,
    },
    port: {
      current: () => {
        calls.push('current');
        const { held } = scripted;
        if (!held.connected) return Promise.resolve({ kind: 'not-connected' });
        // #1210: an `unreadable` sign-in stands until a card is pinned, as a real port's does.
        const state =
          options.state?.kind === 'unreadable' && held.pin !== undefined
            ? undefined
            : options.state;
        return Promise.resolve(
          state ?? {
            kind: 'connected',
            origin: held.origin,
            instanceName: held.instanceName,
            displayName: held.displayName,
            sourceUrl: held.sourceUrl,
            termsVersion: held.termsVersion,
            termsUnread: held.termsVersion !== null && held.termsRead !== held.termsVersion,
          },
        );
      },
      connect: (address, displayName, _card, signUp) => {
        calls.push(`connect ${address}`);
        // #3509: what a sign-up sent, so a screen's test reads it back.
        if (signUp !== undefined && Object.keys(signUp).length > 0) {
          calls.push(`sign-up ${JSON.stringify(signUp)}`);
        }
        const answer = options.connectAnswer ?? { kind: 'connected' };
        if (answer.kind === 'connected') {
          scripted.held.connected = true;
          if (displayName.trim() !== '') scripted.held.displayName = displayName.trim();
        }
        return Promise.resolve(answer);
      },
      signUpAsks: () => {
        calls.push('sign-up-asks');
        return Promise.resolve(options.signUpAsks ?? 'off');
      },
      link: (offer) => {
        calls.push(`link ${offer}`);
        const answer = options.connectAnswer ?? { kind: 'connected' };
        if (answer.kind === 'connected') scripted.held.connected = true;
        return Promise.resolve(answer);
      },
      claimOwner: (line) => {
        calls.push(`claimOwner ${line}`);
        if (options.claimAnswer !== undefined) return Promise.resolve(options.claimAnswer);
        const read = readCodeWithCard(line);
        return Promise.resolve(
          read === undefined
            ? ({ kind: 'refused', text: CLAIM_REFUSAL_TEXT['not-a-claim'] } as const)
            : ({
                kind: 'pending',
                comparisonCode: SCRIPTED_COMPARISON_CODE,
                card: read.card,
              } as const),
        );
      },
      signInAsOwner: (card, displayName = '') => {
        calls.push(`signInAsOwner ${card}`);
        const answer = options.ownerSignInAnswer ?? { kind: 'connected' };
        if (answer.kind === 'connected') {
          scripted.held.connected = true;
          if (displayName.trim() !== '') scripted.held.displayName = displayName.trim();
        }
        return Promise.resolve(answer);
      },
      keys: () => {
        calls.push('keys');
        const { pin } = scripted.held;
        const answer: KeysOutcome =
          pin === undefined
            ? { kind: 'no-card', text: INSTANCE_KEY_TEXT['needs-card'] }
            : (options.keys ?? { kind: 'trusted', pinned: pin, serial: 1_790_000_000 });
        return Promise.resolve(answer);
      },
      offerCard: (card) => {
        calls.push(`offerCard ${card}`);
        const offered = card.trim().split('#')[1] ?? '';
        if (options.cardAnswer !== undefined) return Promise.resolve(options.cardAnswer);
        const { pin } = scripted.held;
        if (pin === undefined || pin === offered) {
          scripted.held.pin = offered;
          return Promise.resolve({ kind: 'pinned' } as const);
        }
        return Promise.resolve({
          kind: 'confirm',
          text: INSTANCE_KEY_TEXT['confirm-new-card'],
          pinned: pin,
          offered,
        } as const);
      },
      confirmCard: (card) => {
        calls.push(`confirmCard ${card}`);
        scripted.held.pin = card.trim().split('#')[1] ?? '';
        return Promise.resolve({ kind: 'pinned' } as const);
      },
      linkCode: () => {
        calls.push('linkCode');
        const { held } = scripted;
        const card = cardFromPin(
          held.pin === undefined
            ? undefined
            : { origin: held.origin, instanceAthleteId: 'scripted', pin: held.pin },
        );
        if (card === undefined) {
          return Promise.resolve({
            kind: 'unavailable',
            text: INSTANCE_KEY_TEXT['needs-card'],
          } as const);
        }
        const linkCode = 'abcd-efgh-jkmn-pqrs';
        return Promise.resolve({
          kind: 'shown',
          offer: codeWithCard(card, linkCode),
          card,
          linkCode,
          expiresAt: 1_790_000_300,
        } as const);
      },
      devices: () => {
        calls.push('devices');
        const answer: DevicesOutcome = scripted.held.connected
          ? { kind: 'listed', devices: scripted.held.devices, addresses: scripted.held.addresses }
          : { kind: 'unavailable', text: 'not connected' };
        return Promise.resolve(answer);
      },
      accountChanges: () => {
        calls.push('accountChanges');
        const { held } = scripted;
        const me = held.devices.find((each) => each.thisDevice)?.publicKey;
        const answer: AccountChangesOutcome = held.connected
          ? {
              kind: 'read',
              changes: held.changes,
              // As the instance tells them (#3744): a key added, to every key but itself.
              notices: held.changes.filter(
                (entry) =>
                  entry.id > held.acknowledgedThrough &&
                  (entry.kind === 'key_added' ? entry.subjectKey !== me : entry.actorKey !== me),
              ),
              acknowledgedThrough: held.acknowledgedThrough,
            }
          : { kind: 'unavailable', text: 'not connected' };
        return Promise.resolve(answer);
      },
      acknowledgeAccountChanges: (through) => {
        calls.push(`acknowledgeAccountChanges ${String(through)}`);
        const { held } = scripted;
        // As the instance does: clamped to the newest entry, never moved back.
        const newest = held.changes.reduce((most, entry) => Math.max(most, entry.id), 0);
        held.acknowledgedThrough = Math.max(held.acknowledgedThrough, Math.min(through, newest));
        return Promise.resolve({
          kind: 'acknowledged',
          acknowledgedThrough: held.acknowledgedThrough,
        } as const);
      },
      revokeDevice: (publicKey) => {
        calls.push(`revokeDevice ${publicKey}`);
        const { held } = scripted;
        const me = held.devices.find((each) => each.thisDevice)?.publicKey ?? '';
        const target = held.devices.find((each) => each.publicKey === publicKey);
        if (target === undefined || target.revokedAt !== null) {
          return Promise.resolve({ kind: 'unavailable', text: 'not revoked' } as const);
        }
        const at = 1_790_600_000;
        held.devices = held.devices.map((each) =>
          each.publicKey === publicKey ? { ...each, revokedAt: at } : each,
        );
        held.changes = [
          ...held.changes,
          {
            id: held.changes.length + 1,
            at,
            kind: 'key_revoked',
            actorKey: me,
            subjectKey: publicKey,
            subjectAddedAt: target.addedAt,
            via: null,
            address: null,
          },
        ];
        return Promise.resolve({ kind: 'revoked' } as const);
      },
      rename: (displayName) => {
        calls.push(`rename ${displayName}`);
        // As the instance does: trimmed, kept, and answered — the screen reads it back.
        const name = displayName.trim();
        if (options.renameAnswer !== undefined) return Promise.resolve(options.renameAnswer);
        scripted.held.displayName = name;
        return Promise.resolve({ kind: 'renamed', displayName: name } as const);
      },
      recover: (card, recoveryCode, reset, mailed) => {
        calls.push(
          `recover ${card} ${recoveryCode}${reset ? ' reset' : ''}${mailed === true ? ' mailed' : ''}`,
        );
        const answer: RecoverOutcome = options.recoverAnswer ?? { kind: 'connected' };
        if (answer.kind === 'connected') scripted.held.connected = true;
        return Promise.resolve(answer);
      },
      requestSignInMail: (card, nameOrAddress) => {
        calls.push(`requestSignInMail ${card} ${nameOrAddress}`);
        return Promise.resolve(options.signInMailAnswer ?? { kind: 'asked' });
      },
      addRecoveryAddress: (address) => {
        calls.push(`addRecoveryAddress ${address}`);
        scripted.held.pendingAddress = address.trim();
        return Promise.resolve({ kind: 'done' } as const);
      },
      confirmRecoveryAddress: (code) => {
        calls.push(`confirmRecoveryAddress ${code}`);
        const { held } = scripted;
        if (held.pendingAddress === undefined || code.trim() !== SCRIPTED_MAILED_CODE) {
          return Promise.resolve({ kind: 'refused', text: 'not the mailed code' } as const);
        }
        const at = 1_790_600_000;
        held.addresses = [
          ...held.addresses,
          {
            address: held.pendingAddress,
            confirmedAt: at,
            heldUntil: at + 7 * 86_400,
            boundByKey: held.devices.find((each) => each.thisDevice)?.publicKey ?? null,
          },
        ];
        held.pendingAddress = undefined;
        return Promise.resolve({ kind: 'done' } as const);
      },
      clearRecoveryAddress: (address, recoveryCode) => {
        calls.push(`clearRecoveryAddress ${address} ${recoveryCode}`);
        const { held } = scripted;
        const target = held.addresses.find((each) => each.address === address);
        if (target === undefined) {
          return Promise.resolve({ kind: 'refused', text: 'no such address' } as const);
        }
        if (target.heldUntil === null && recoveryCode.trim() === '') {
          return Promise.resolve({ kind: 'refused', text: 'step-up required' } as const);
        }
        held.addresses = held.addresses.filter((each) => each !== target);
        return Promise.resolve({ kind: 'done' } as const);
      },
      unkeptRecoveryCodes: () => unkeptCodes,
      holdRecoveryCodes: (codes) => {
        unkeptCodes = codes === undefined || codes.length === 0 ? undefined : [...codes];
      },
      recoveryNudgeDismissed: () => scripted.held.nudgeDismissed,
      dismissRecoveryNudge: () => {
        calls.push('dismissRecoveryNudge');
        scripted.held.nudgeDismissed = true;
      },
      markTermsRead: (version) => {
        calls.push(`markTermsRead ${version}`);
        scripted.held.termsRead = version;
      },
      disconnect: () => {
        calls.push('disconnect');
        unkeptCodes = undefined;
        scripted.held.connected = false;
        return Promise.resolve();
      },
    },
  };
  return scripted;
}

/**
 * A stand-in {@link ModerationPort} (#955) for the Moderation screen, the
 * accessibility walk and the browser harnesses. It keeps what an instance's
 * moderators' routes would — the approval queue, the report queue and the
 * log — and every action changes them the way the instance does, and logs
 * itself. An id it does not hold changes nothing, and answers exactly what an
 * action the instance will not apply answers: {@link NOTHING_CHANGED_TEXT}.
 */
export interface ScriptedModeration {
  readonly port: ModerationPort;
  /** Every method called, in order. */
  readonly calls: string[];
  held: {
    standing: ModerationStanding;
    me: string;
    /** Whether the scripted instance names this moderator alone (#905). */
    soleModerator: boolean;
    registrations: PendingRegistration[];
    reports: OpenReport[];
    /** The notices the instance's notice page received (#907); `undefined` as when they could not be read. */
    notices: ReceivedNotice[] | undefined;
    /** `false` to answer the record export as the port does when it could not be read (#912). */
    recordReadable: boolean;
    /** The open appeals (#911); `undefined` as when they could not be read. */
    appeals: OpenAppeal[] | undefined;
    /** Every statement of reasons a restriction was sent with (#910), and whom it was about. */
    statements: (StatementInput & { readonly athleteId: string })[];
    log: ModerationLogEntry[];
    /** `false` to answer a read as the port does when the log alone could not be read. */
    logReadable: boolean;
    /** `false` to answer a read as the port does when the suspended accounts alone could not be read. */
    suspendedReadable: boolean;
    /** `false` to answer every *Show more* as the port does when a page could not be read (#961). */
    moreReadable: boolean;
    /** How many rows a page of the log or of the suspended accounts holds (#961). */
    pageSize: number;
    /** Accounts suspended: id to when, in Unix seconds. */
    suspended: Map<string, number>;
    /** Accounts that exist, by id: the pending ones, the reported and this one. */
    accounts: Set<string>;
  };
}

/** Two notices from the instance's notice page (#907): one with a notifier's email, one an intimate image report. */
export const SCRIPTED_NOTICES: readonly ReceivedNotice[] = [
  {
    noticeId: 1,
    receivedAt: 1_790_003_000,
    kind: 'illegal_content',
    explanation: 'The route of this room spells out a threat against a named person.',
    items: ['route:0123456789abcdef0123456789abcdef'],
    location: null,
    notifierName: 'A. Notifier',
    notifierEmail: 'notifier@example.com',
    bonaFide: true,
    detailsErasedAt: null,
    acknowledgedAt: null,
    decidedAt: null,
    decision: null,
    logId: null,
    notifierToldAt: null,
  },
  {
    noticeId: 2,
    receivedAt: 1_790_004_000,
    kind: 'intimate_image',
    explanation: 'A picture of me in a room’s listing.',
    items: [],
    location: 'The Sunday group ride',
    notifierName: null,
    notifierEmail: 'me@example.com',
    bonaFide: false,
    detailsErasedAt: null,
    acknowledgedAt: 1_790_004_100,
    decidedAt: 1_790_004_200,
    decision: 'Taken down: the route of the room is hidden.',
    logId: 2,
    notifierToldAt: null,
  },
];

/** Two open appeals (#911): one against this moderator's own decision, one against another's. */
export const SCRIPTED_APPEALS: readonly OpenAppeal[] = [
  {
    appealId: 3,
    filedAt: 1_790_005_000,
    grounds: 'I was quoting another rider, not abusing them.',
    appellantAthleteId: 'rider-dafydd',
    statementId: 11,
    restriction: 'suspend',
    facts: 'Abuse of other riders in a room.',
    decidedBy: 'moderator-1',
  },
  {
    appealId: 4,
    filedAt: 1_790_006_000,
    grounds: 'It is my family name.',
    appellantAthleteId: 'rider-carys',
    statementId: 12,
    restriction: 'hide_display_name',
    facts: 'The display name reads as a slur.',
    decidedBy: 'moderator-2',
  },
];

/** This moderator's id on the scripted instance. */
export const SCRIPTED_MODERATOR = 'moderator-1';

/** The scripted instance's queues, full: two waiting, two reports — one of them about the moderator. */
export function scriptedModerationQueues(): Pick<
  ScriptedModeration['held'],
  'registrations' | 'reports' | 'log'
> {
  return {
    registrations: [
      {
        athleteId: 'pending-anna',
        displayName: 'Anna',
        createdAt: 1_790_000_000,
        adultConfirmed: true,
      },
      {
        athleteId: 'pending_bartholomew_with_a_long_unbreakable_account_identifier_0123456789',
        displayName: 'Bartholomew of the very long Sunday club ride',
        createdAt: 1_790_000_600,
        adultConfirmed: false,
      },
    ],
    reports: [
      {
        reportId: 7,
        reporterAthleteId: 'rider-carys',
        targetAthleteId: 'rider-dafydd',
        // One word wider than a 320 px phone: a reason is another rider's text.
        reason:
          'Their display name is a slur, and they post ' +
          'Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogochgogogoch under every ride.',
        createdAt: 1_790_001_000,
      },
      {
        reportId: 8,
        reporterAthleteId: 'rider-dafydd',
        targetAthleteId: SCRIPTED_MODERATOR,
        reason: 'The moderator refused my account for no reason.',
        createdAt: 1_790_002_000,
      },
    ],
    log: [
      {
        logId: 1,
        action: 'approve_registration',
        actorAthleteId: SCRIPTED_MODERATOR,
        targetAthleteId: 'rider-carys',
        reportId: null,
        reason: 'Known to the club.',
        at: 1_789_990_000,
      },
    ],
  };
}

export function scriptedModeration(
  options: {
    readonly standing?: ModerationStanding;
    readonly empty?: boolean;
    /** Accounts suspended from the start: id to when, in Unix seconds (#961). */
    readonly suspended?: Readonly<Record<string, number>>;
    /** This device's pin (#1190): {@link SCRIPTED_FINGERPRINT} unless `null`, which is no card. */
    readonly pin?: string | null;
    /**
     * A moderator on a device that cannot seal now (#1192): `read` answers
     * `sealed-unavailable` with this sentence.
     */
    readonly sealedUnavailable?: string;
    /** The instance names this moderator alone (#905); `false` unless given. */
    readonly soleModerator?: boolean;
  } = {},
): ScriptedModeration {
  const calls: string[] = [];
  const queues =
    options.empty === true
      ? { registrations: [], reports: [], log: [] }
      : scriptedModerationQueues();
  const held: ScriptedModeration['held'] = {
    standing: options.standing ?? 'moderator',
    me: SCRIPTED_MODERATOR,
    soleModerator: options.soleModerator ?? false,
    registrations: [...queues.registrations],
    reports: [...queues.reports],
    notices: options.empty === true ? [] : [...SCRIPTED_NOTICES],
    statements: [],
    recordReadable: true,
    appeals: options.empty === true ? [] : [...SCRIPTED_APPEALS],
    log: [...queues.log],
    logReadable: true,
    suspendedReadable: true,
    moreReadable: true,
    pageSize: 100,
    suspended: new Map(Object.entries(options.suspended ?? {})),
    accounts: new Set([
      SCRIPTED_MODERATOR,
      'rider-carys',
      'rider-dafydd',
      ...queues.registrations.map((each) => each.athleteId),
    ]),
  };
  let nextLog = held.log.length + 1;
  const nothing: ModerationOutcome = { kind: 'refused', text: NOTHING_CHANGED_TEXT };
  const logged = (
    action: string,
    targetAthleteId: string | null,
    reportId: number | null,
    reason: string,
  ): ModerationOutcome => {
    if (reason.trim() === '') return { kind: 'refused', text: 'Give a reason.' };
    held.log.push({
      logId: nextLog,
      action,
      actorAthleteId: held.me,
      targetAthleteId,
      reportId,
      reason: reason.trim(),
      at: 1_790_010_000 + nextLog,
    });
    nextLog += 1;
    return { kind: 'done' };
  };
  // As the instance does: an action on a moderator changes nothing and IS
  // logged, as `refused_<action>` (`apps/instance` §`moderation.ts`).
  const refusedAndLogged = (
    action: string,
    targetAthleteId: string | null,
    reportId: number | null,
    reason: string,
  ): Promise<ModerationOutcome> => {
    const outcome = logged(`refused_${action}`, targetAthleteId, reportId, reason);
    return Promise.resolve(outcome.kind === 'done' ? nothing : outcome);
  };
  /** A page of `rows` from `cursor`, which is an offset as text — opaque to the screen. */
  function pageFrom<T>(rows: readonly T[], cursor: string | undefined): ModerationList<T> {
    const start = cursor === undefined ? 0 : Number(cursor);
    const end = start + held.pageSize;
    return { items: rows.slice(start, end), next: end < rows.length ? String(end) : null };
  }
  const nameOf = (id: string): string =>
    held.registrations.find((each) => each.athleteId === id)?.displayName ?? id;
  /** Newest first, as the instance pages them (#961). */
  const logRows = (): ModerationLogEntry[] => [...held.log].reverse();
  const suspendedRows = (): SuspendedAccount[] =>
    [...held.suspended.entries()]
      .map(([athleteId, suspendedAt]) => ({
        athleteId,
        displayName: nameOf(athleteId),
        suspendedAt,
      }))
      .sort((left, right) => right.suspendedAt - left.suspendedAt);
  let suspendedClock = 1_790_020_000;

  const port: ModerationPort = {
    standing: () => {
      calls.push('standing');
      return Promise.resolve(held.standing);
    },
    read: () => {
      calls.push('read');
      if (held.standing !== 'moderator') return Promise.resolve({ kind: held.standing });
      if (options.sealedUnavailable !== undefined) {
        return Promise.resolve({ kind: 'sealed-unavailable', text: options.sealedUnavailable });
      }
      return Promise.resolve({
        kind: 'moderator',
        me: held.me,
        soleModerator: held.soleModerator,
        registrations: [...held.registrations],
        reports: [...held.reports],
        notices: held.notices === undefined ? undefined : [...held.notices],
        appeals: held.appeals === undefined ? undefined : [...held.appeals],
        suspended: held.suspendedReadable ? pageFrom(suspendedRows(), undefined) : undefined,
        log: held.logReadable ? pageFrom(logRows(), undefined) : undefined,
      });
    },
    moreLog: (cursor) => {
      calls.push(`more log ${cursor}`);
      return Promise.resolve(held.moreReadable ? pageFrom(logRows(), cursor) : undefined);
    },
    moreSuspended: (cursor) => {
      calls.push(`more suspended ${cursor}`);
      return Promise.resolve(held.moreReadable ? pageFrom(suspendedRows(), cursor) : undefined);
    },
    decideRegistration: (athleteId, decision, reason) => {
      calls.push(`${decision} ${athleteId}`);
      if (!held.registrations.some((each) => each.athleteId === athleteId)) {
        return Promise.resolve(nothing);
      }
      const outcome = logged(`${decision}_registration`, athleteId, null, reason);
      if (outcome.kind === 'done') {
        held.registrations = held.registrations.filter((each) => each.athleteId !== athleteId);
      }
      return Promise.resolve(outcome);
    },
    dismissReport: (reportId, reason) => {
      calls.push(`dismiss ${String(reportId)}`);
      const report = held.reports.find((each) => each.reportId === reportId);
      if (report === undefined) return Promise.resolve(nothing);
      const own = report.targetAthleteId === held.me;
      // As the instance does (#905): refused while another moderator is
      // named; the only moderator's own dismissal is logged as such.
      if (own && !held.soleModerator) {
        return refusedAndLogged('dismiss_report', null, reportId, reason);
      }
      const outcome = own
        ? logged('dismiss_own_report', held.me, reportId, reason)
        : logged('dismiss_report', null, reportId, reason);
      if (outcome.kind === 'done') {
        held.reports = held.reports.filter((each) => each.reportId !== reportId);
      }
      return Promise.resolve(outcome);
    },
    removeFromRoom: (roomId, athleteId, reason, reportId, statement) => {
      calls.push(
        `remove ${athleteId} from ${roomId}${reportId === undefined ? '' : ` for ${String(reportId)}`}`,
      );
      // #1384: as the real port, refused without its statement.
      if (
        statement === undefined ||
        statement.facts.trim() === '' ||
        (statement.legalGround.trim() === '' && statement.termsGround.trim() === '')
      ) {
        return Promise.resolve({ kind: 'refused', text: MODERATION_REFUSAL_TEXT.statement });
      }
      held.statements.push({ athleteId: athleteId.trim(), ...statement });
      const id = athleteId.trim();
      if (id === held.me) return refusedAndLogged('remove_from_room', id, reportId ?? null, reason);
      if (!held.accounts.has(id)) return Promise.resolve(nothing);
      const outcome = logged('remove_from_room', id, reportId ?? null, reason);
      if (outcome.kind === 'done' && reportId !== undefined) {
        held.reports = held.reports.filter((each) => each.reportId !== reportId);
      }
      return Promise.resolve(outcome);
    },
    actOnAccount: (athleteId, action, reason, reportId, statement) => {
      calls.push(
        `${action} ${athleteId}${reportId === undefined ? '' : ` for ${String(reportId)}`}`,
      );
      // #910: as the real port, a restriction is refused without its statement.
      if (
        RESTRICTING_ACTIONS.has(action) &&
        (statement === undefined ||
          statement.facts.trim() === '' ||
          (statement.legalGround.trim() === '' && statement.termsGround.trim() === ''))
      ) {
        return Promise.resolve({ kind: 'refused', text: MODERATION_REFUSAL_TEXT.statement });
      }
      if (statement !== undefined)
        held.statements.push({ athleteId: athleteId.trim(), ...statement });
      const id = athleteId.trim();
      if (id === held.me) return refusedAndLogged(action, id, reportId ?? null, reason);
      if (!held.accounts.has(id)) return Promise.resolve(nothing);
      if (action === 'suspend' && held.suspended.has(id)) return Promise.resolve(nothing);
      if (action === 'unsuspend' && !held.suspended.has(id)) return Promise.resolve(nothing);
      const outcome = logged(action, id, reportId ?? null, reason);
      if (outcome.kind !== 'done') return Promise.resolve(outcome);
      if (action === 'suspend') {
        suspendedClock += 60;
        held.suspended.set(id, suspendedClock);
      }
      if (action === 'unsuspend') held.suspended.delete(id);
      if (reportId !== undefined) {
        held.reports = held.reports.filter((each) => each.reportId !== reportId);
      }
      return Promise.resolve(outcome);
    },
    recordNoticeStep: (noticeId, step, decision, logId) => {
      calls.push(`${step} notice ${String(noticeId)}`);
      const index = held.notices?.findIndex((each) => each.noticeId === noticeId) ?? -1;
      const notice = held.notices?.[index];
      if (notice === undefined || held.notices === undefined) return Promise.resolve(nothing);
      const at = 1_790_030_000 + held.log.length;
      if (step === 'decided') {
        if ((decision ?? '').trim() === '') {
          return Promise.resolve({
            kind: 'refused',
            text: MODERATION_REFUSAL_TEXT['notice-decision'],
          });
        }
        held.notices[index] = {
          ...notice,
          decidedAt: at,
          decision: (decision ?? '').trim(),
          logId: logId ?? null,
        };
      } else if (notice.notifierEmail === null) {
        return Promise.resolve(nothing);
      } else if (step === 'acknowledged') {
        held.notices[index] = { ...notice, acknowledgedAt: at };
      } else {
        if (notice.decidedAt === null) return Promise.resolve(nothing);
        held.notices[index] = { ...notice, notifierToldAt: at };
      }
      return Promise.resolve({ kind: 'done' });
    },
    hideItem: (item, reason, statement) => {
      calls.push(`hide_item ${item.trim()}`);
      if (
        statement.facts.trim() === '' ||
        (statement.legalGround.trim() === '' && statement.termsGround.trim() === '')
      ) {
        return Promise.resolve({ kind: 'refused', text: MODERATION_REFUSAL_TEXT.statement });
      }
      held.statements.push({ athleteId: item.trim(), ...statement });
      return Promise.resolve(logged('hide_item', null, null, reason));
    },
    exportRecord: () => {
      calls.push('exportRecord');
      return Promise.resolve(
        held.recordReadable
          ? `${JSON.stringify({ notices: held.notices ?? [], appeals: [] }, null, 2)}\n`
          : undefined,
      );
    },
    decideAppeal: (appealId, outcome, decision) => {
      calls.push(`${outcome} appeal ${String(appealId)}`);
      const appeal = held.appeals?.find((each) => each.appealId === appealId);
      if (appeal === undefined) return Promise.resolve(nothing);
      if (decision.trim() === '') {
        return Promise.resolve({ kind: 'refused', text: MODERATION_REFUSAL_TEXT.decision });
      }
      const outcomeOf = logged(
        outcome === 'reversed' ? 'reverse_appeal' : 'uphold_appeal',
        appeal.appellantAthleteId,
        null,
        decision,
      );
      if (outcome === 'reversed' && appeal.restriction === 'suspend') {
        held.suspended.delete(appeal.appellantAthleteId);
      }
      held.appeals = held.appeals?.filter((each) => each.appealId !== appealId);
      return Promise.resolve(outcomeOf);
    },
    mintInvite: (reason) => {
      calls.push(`mintInvite ${reason}`);
      const pin = options.pin === undefined ? SCRIPTED_FINGERPRINT : options.pin;
      const card = cardFromPin(
        pin === null
          ? undefined
          : { origin: 'https://ride.example', instanceAthleteId: SCRIPTED_MODERATOR, pin },
      );
      if (card === undefined) {
        return Promise.resolve({ kind: 'refused', text: INSTANCE_KEY_TEXT['needs-card'] } as const);
      }
      if (reason.trim() === '') {
        return Promise.resolve({ kind: 'refused', text: 'Give a reason.' } as const);
      }
      const inviteCode = 'wxyz-2345-abcd-efgh';
      logged('mint_invite', null, null, reason.trim());
      return Promise.resolve({
        kind: 'minted',
        invite: codeWithCard(card, inviteCode),
        card,
        inviteCode,
        expiresAt: 1_790_604_800,
      } as const);
    },
  };
  return { port, calls, held };
}

/**
 * A stand-in {@link OperatePort} (#2603) for the Operate area, the Instance
 * screen's link to it, the accessibility walk and the browser harnesses. It
 * keeps what the instance's operator log would — entries, oldest first as the
 * instance writes them — and pages them NEWEST first, as `GET /v1/operate/log`
 * does. Anybody it does not hold as the owner reads no log, as the instance
 * answers them `not_found`.
 */
export interface ScriptedOperate {
  readonly port: OperatePort;
  /** Every method called, in order: `standing`, `status`, `log`, `log <cursor>`, `backups`, `back up now`. */
  readonly calls: string[];
  held: {
    standing: OperateStanding;
    /** Oldest first, as the instance writes them. */
    entries: OperatorLogEntry[];
    /** How many entries one page holds. */
    pageSize: number;
    /** `false` to answer every read of the log as one that could not be read. */
    logReadable: boolean;
    /** What the instance's status says (#2604), or `null` to answer it as one that could not be read. */
    status: OperateStatus | null;
    /** The operator's analysis settings as the instance holds them (#2609), or `null` for unreadable. */
    analysis: OperateAnalysis | null;
    /** What the local server offers (#2610), or `null` for unreadable. */
    models: LocalModels | null;
    /** What a tool check of each model answers (#2610); a model not named answers `no-tool-call`. */
    checks: Record<string, ToolCheckOutcome>;
    /** The analysis queue (#2610), or `null` for unreadable. */
    jobs: OperateJobs | null;
    /**
     * `true` to answer a save as the instance would and then NOT keep it: the
     * read after shows the old settings, as an instance whose write was lost.
     */
    saveIsLost: boolean;
    /** The backup records (#2607), NEWEST first, or `null` to answer them as unreadable. */
    backups: OperateBackup[] | null;
    /** The deployment makes the off-box copy outside the instance (#5117). */
    offBoxSeparate: boolean;
    /** When the waiting "back up now" was asked, or `null`. */
    pendingSince: string | null;
    /**
     * What "back up now" answers. A `requested` answer marks a request
     * waiting, as the instance does, unless {@link servesAtOnce}; the
     * records are never touched — a test adds the served one itself.
     */
    backUpNow: OperateBackUpNow;
    /** Answer `requested` and leave nothing waiting: an instance that took it and never serves it. */
    servesAtOnce: boolean;
    /** The open rooms (#2612), newest first, or `null` to answer them as unreadable. */
    rooms: OperateRoom[] | null;
    /**
     * `true` to answer an end as the instance does and then NOT end it: the
     * list read after still shows the room, as an instance whose close was lost.
     */
    endIsLost: boolean;
    /** The instance's keys (#2613), or `null` to answer them as unreadable. */
    keys: OperateKeys | null;
    /** `true` to answer a rotation `busy`, as while the instance's own key maintenance runs. */
    keysBusy: boolean;
    /** The instance's recent problem lines (#2614), newest first, or `null` for unreadable. */
    problems: OperateProblem[] | null;
  };
}

/**
 * Two open rooms (#2612), newest first: a race under way with a rider the
 * owner may not see by name, and a group ride nobody has opened yet.
 */
export const SCRIPTED_ROOMS: readonly OperateRoom[] = [
  {
    roomId: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
    shortCode: 'a1b2c3',
    kind: 'race',
    visibility: 'private',
    phase: 'riding',
    openedAt: '2026-11-14T19:30:00.000Z',
    host: 'Ann',
    riders: ['Ann', 'Bea', null],
  },
  {
    roomId: '0f1e2d3c4b5a69788796a5b4c3d2e1f0',
    shortCode: '0f1e2d',
    kind: 'group',
    visibility: 'public',
    phase: 'lobby',
    openedAt: '2026-11-14T18:00:00.000Z',
    host: 'Cal',
    riders: [],
  },
];

/**
 * The instance's keys (#2613): a card as long as an `https:` origin of a
 * real length makes one, its fingerprint, and a key due to rotate in a week.
 */
export const SCRIPTED_KEYS: OperateKeys = {
  kind: 'keys',
  state: 'ready',
  fingerprint: 'AH4FOKN2ZGRQXRVJ4EHL6FAGWH35X5PDDFXXQMAETY5ZPNNKYU5Q',
  card: 'oyl-instance:https://ride.example.org#AH4FOKN2ZGRQXRVJ4EHL6FAGWH35X5PDDFXXQMAETY5ZPNNKYU5Q',
  current: {
    serial: 1_790_000_000,
    createdAt: '2026-10-22T08:00:00.000Z',
    rotatesAt: '2026-11-21T08:00:00.000Z',
  },
  olderHeld: 1,
};

/** A problem line as the instance's redaction writes it (#2614). */
function problemLine(at: string, fields: Record<string, string | number | null>): OperateProblem {
  return { at, line: JSON.stringify(fields), fields };
}

/**
 * Three problem lines (#2614), newest first: a request answered 503, a room
 * worker that died with its rooms, and a failed analysis job.
 */
export const SCRIPTED_PROBLEMS: readonly OperateProblem[] = [
  problemLine('2026-11-14T20:45:00.000Z', {
    event: 'request',
    method: 'GET',
    route: '/v1/rooms/{roomId}/route',
    status: 503,
    ms: 12,
  }),
  problemLine('2026-11-14T20:30:00.000Z', {
    event: 'room-worker-died',
    worker: 1,
    code: null,
    signal: 'SIGKILL',
    roomsLost: 2,
  }),
  problemLine('2026-11-14T19:10:00.000Z', {
    event: 'analysis-job',
    state: 'failed',
    code: 'model-unreachable',
  }),
];

/** When the scripted instance last started (#2614). */
export const SCRIPTED_STARTED_AT = '2026-11-14T08:00:00.000Z';

/** The operator's analysis settings (#2609): `.env`'s server, no model picked, both sources offered. */
export const SCRIPTED_ANALYSIS: OperateAnalysis = {
  kind: 'analysis',
  local: {
    url: 'http://ollama:11434/v1',
    model: null,
    reasoningTokens: null,
    offered: true,
    othersMayUse: false,
    setIn: 'env',
    state: 'no-model',
  },
  hosted: { offered: true, operatorKey: 'none', operatorKeyOrigin: null },
};

/**
 * The local server's models (#2610), made up for the screen: one loaded
 * whole, one in part (62 % — `size_vram / size = 0.62`), and one not loaded.
 * No real model's name: the panel names none, and its tests say so.
 */
export const SCRIPTED_MODELS: LocalModels = {
  kind: 'models',
  state: 'ollama',
  version: '0.12.6',
  models: [
    {
      name: 'alpha:14b',
      sizeBytes: 9_000_000_000,
      parameters: '14.8B',
      quantisation: 'Q4_K_M',
      tools: 'listed',
      gpu: 'all',
      gpuPercent: null,
    },
    {
      name: 'beta:32b',
      sizeBytes: 19_900_000_000,
      parameters: '32.8B',
      quantisation: 'Q4_K_M',
      tools: 'listed',
      gpu: 'part',
      gpuPercent: 62,
    },
    {
      name: 'gamma:26b',
      sizeBytes: 17_000_000_000,
      parameters: '25.8B',
      quantisation: 'Q8_0',
      tools: 'not-reported',
      gpu: 'not-loaded',
      gpuPercent: null,
    },
  ],
};

/** The analysis queue (#2610): one job waiting, one of the owner's done, one of another rider's failed. */
export const SCRIPTED_JOBS: OperateJobs = {
  kind: 'jobs',
  counts: { queued: 1, running: 0, succeeded: 4, failed: 1, cancelled: 0, withheld: 0 },
  failures: [{ code: 'model-without-tools', count: 1 }],
  recent: [
    {
      kind: 'write-up',
      source: 'local',
      status: 'queued',
      failure: null,
      createdAt: '2026-11-14T10:05:00.000Z',
      endedAt: null,
      whose: 'other',
    },
    {
      kind: 're-plan',
      source: 'hosted',
      status: 'failed',
      failure: 'model-without-tools',
      createdAt: '2026-11-14T09:50:00.000Z',
      endedAt: '2026-11-14T09:51:00.000Z',
      whose: 'other',
    },
    {
      kind: 'write-up',
      source: 'local',
      status: 'succeeded',
      failure: null,
      createdAt: '2026-11-14T09:00:00.000Z',
      endedAt: '2026-11-14T09:02:00.000Z',
      whose: 'own',
    },
  ],
};

/**
 * An instance's status (#2604) with something in every field to draw: a
 * ready instance on this repository's source, the blobs on a disk of their
 * own that is nearly full, a tunnel with four connections, and no backup
 * recorded yet.
 */
export const SCRIPTED_STATUS: OperateStatus = {
  kind: 'status',
  ready: true,
  checks: { database: true, migrations: 'at-head', rooms: true },
  version: '0.0.0',
  commit: '0123456789abcdef0123456789abcdef01234567',
  upstream: true,
  registration: 'approval',
  uptimeSeconds: (3 * 24 + 4) * 3600 + 17 * 60,
  disk: [
    {
      holds: 'database',
      freeBytes: 412_000_000_000,
      totalBytes: 500_000_000_000,
      low: false,
    },
    { holds: 'blobs', freeBytes: 20_000_000_000, totalBytes: 1_000_000_000_000, low: true },
  ],
  lastBackup: null,
  tunnel: { state: 'ready', connections: 4 },
  counts: {
    athletes: { active: 3, pending: 1, suspended: 1 },
    roomsOpen: 2,
    analysis: { queued: 2, running: 1 },
  },
  keys: 'ready',
};

/**
 * Three operator log entries, oldest first: a migration from the CLI, a room
 * opened from the app, and a failed restore whose detail is the longest its
 * action's vocabulary admits (`apps/instance` §`OPERATOR_DETAILS`) — one
 * unbroken word a 320 px page must break.
 */
export const SCRIPTED_OPERATOR_LOG: readonly OperatorLogEntry[] = [
  {
    id: 1,
    at: '2026-11-14T09:00:00.000Z',
    source: 'cli',
    action: 'migrate',
    detail: 'applied=40',
    outcome: 'done',
  },
  {
    id: 2,
    at: '2026-11-14T09:30:00.000Z',
    source: 'app',
    action: 'room_open',
    detail: 'ride',
    outcome: 'done',
  },
  {
    id: 3,
    at: '2026-11-14T10:00:00.000Z',
    source: 'cli',
    action: 'restore',
    detail: 'keys_not_rotated,blobs=999999999',
    outcome: 'failed',
  },
];

/**
 * Three backup records (#2607), NEWEST first as the instance pages them: a
 * snapshot the owner asked for, a run that failed for a full disk, and a
 * scheduled snapshot whose off-box copy failed. The service runs every six
 * hours and the newest is an hour old, so nothing is stale.
 */
export const SCRIPTED_BACKUPS: readonly OperateBackup[] = [
  {
    outcome: 'done',
    id: 3,
    at: '2026-11-14T20:00:00.000Z',
    ageSeconds: 3600,
    snapshot: 'snapshot-2026-11-14T20-00-00-000Z',
    rows: 48_213,
    blobs: 1_204,
    sizeBytes: 3_400_000_000,
    offBox: 'copied',
    intervalSeconds: 21_600,
    requested: true,
  },
  {
    outcome: 'failed',
    id: 2,
    at: '2026-11-14T18:00:00.000Z',
    ageSeconds: 3 * 3600,
    error: 'ENOSPC',
    intervalSeconds: 21_600,
    requested: false,
  },
  {
    outcome: 'done',
    id: 1,
    at: '2026-11-14T12:00:00.000Z',
    ageSeconds: 9 * 3600,
    snapshot: 'snapshot-2026-11-14T12-00-00-000Z',
    rows: 48_100,
    blobs: 1_200,
    sizeBytes: 3_390_000_000,
    offBox: 'failed',
    intervalSeconds: 21_600,
    requested: false,
  },
];

export function scriptedOperate(
  options: {
    readonly standing?: OperateStanding;
    readonly entries?: readonly OperatorLogEntry[];
    readonly pageSize?: number;
    readonly status?: OperateStatus | null;
    readonly analysis?: OperateAnalysis | null;
    readonly models?: LocalModels | null;
    readonly checks?: Record<string, ToolCheckOutcome>;
    readonly jobs?: OperateJobs | null;
    readonly backups?: readonly OperateBackup[] | null;
    readonly rooms?: readonly OperateRoom[] | null;
    readonly keys?: OperateKeys | null;
    readonly problems?: readonly OperateProblem[] | null;
  } = {},
): ScriptedOperate {
  const calls: string[] = [];
  const held: ScriptedOperate['held'] = {
    standing: options.standing ?? 'owner',
    entries: [...(options.entries ?? SCRIPTED_OPERATOR_LOG)],
    pageSize: options.pageSize ?? 25,
    logReadable: true,
    status: options.status === undefined ? SCRIPTED_STATUS : options.status,
    analysis: options.analysis === undefined ? SCRIPTED_ANALYSIS : options.analysis,
    models: options.models === undefined ? SCRIPTED_MODELS : options.models,
    checks: { ...(options.checks ?? {}) },
    jobs: options.jobs === undefined ? SCRIPTED_JOBS : options.jobs,
    saveIsLost: false,
    backups: options.backups === null ? null : [...(options.backups ?? SCRIPTED_BACKUPS)],
    offBoxSeparate: false,
    pendingSince: null,
    backUpNow: { kind: 'requested', requestedAt: '2026-11-14T21:00:00.000Z' },
    servesAtOnce: false,
    rooms: options.rooms === null ? null : [...(options.rooms ?? SCRIPTED_ROOMS)],
    endIsLost: false,
    keys: options.keys === undefined ? SCRIPTED_KEYS : options.keys,
    keysBusy: false,
    problems: options.problems === null ? null : [...(options.problems ?? SCRIPTED_PROBLEMS)],
  };
  /** What a read answers: the held value, or the standing's refusal, or unreadable. */
  const owned = <T>(value: T | null): Promise<T | { kind: Exclude<OperateStanding, 'owner'> }> =>
    Promise.resolve(
      held.standing !== 'owner' ? { kind: held.standing } : (value ?? { kind: 'unreachable' }),
    );
  const port: OperatePort = {
    status: () => {
      calls.push('status');
      if (held.standing !== 'owner') return Promise.resolve({ kind: held.standing });
      return Promise.resolve(held.status ?? { kind: 'unreachable' });
    },
    standing: () => {
      calls.push('standing');
      return Promise.resolve(held.standing);
    },
    analysis: () => {
      calls.push('analysis');
      return owned(held.analysis);
    },
    setAnalysis: (change) => {
      calls.push(`setAnalysis ${JSON.stringify(change)}`);
      if (held.standing !== 'owner') return Promise.resolve({ kind: held.standing });
      const before = held.analysis;
      if (before === null) return Promise.resolve({ kind: 'unreachable' });
      const local = {
        ...before.local,
        ...(change.localModel === undefined ? {} : { model: change.localModel }),
        ...(change.offerLocal === undefined ? {} : { offered: change.offerLocal ?? true }),
        ...(change.othersLocal === undefined ? {} : { othersMayUse: change.othersLocal ?? false }),
      };
      const next: OperateAnalysis = {
        kind: 'analysis',
        local: {
          ...local,
          setIn: change.localModel === undefined ? local.setIn : 'app',
          state: local.model === null ? 'no-model' : 'on',
        },
        hosted: {
          ...before.hosted,
          ...(change.offerHosted === undefined ? {} : { offered: change.offerHosted ?? true }),
        },
      };
      if (!held.saveIsLost) held.analysis = next;
      return Promise.resolve(next);
    },
    clearAnalysis: () => {
      calls.push('clearAnalysis');
      if (held.standing === 'owner' && held.analysis !== null) {
        held.analysis = {
          ...SCRIPTED_ANALYSIS,
          hosted: { ...SCRIPTED_ANALYSIS.hosted, ...held.analysis.hosted, offered: true },
        };
      }
      return owned(held.analysis);
    },
    localModels: () => {
      calls.push('localModels');
      return owned(held.models);
    },
    checkModel: (model) => {
      calls.push(`checkModel ${model}`);
      if (held.standing !== 'owner') return Promise.resolve({ kind: held.standing });
      return Promise.resolve({ kind: 'checked', outcome: held.checks[model] ?? 'no-tool-call' });
    },
    jobs: () => {
      calls.push('jobs');
      return owned(held.jobs);
    },
    log: (cursor) => {
      calls.push(cursor === undefined ? 'log' : `log ${cursor}`);
      if (held.standing !== 'owner') return Promise.resolve({ kind: held.standing });
      if (!held.logReadable) return Promise.resolve({ kind: 'unreachable' });
      // The cursor is an offset as text — opaque to the screen.
      const newestFirst = [...held.entries].reverse();
      const start = cursor === undefined ? 0 : Number(cursor);
      const end = start + held.pageSize;
      return Promise.resolve({
        kind: 'page',
        entries: newestFirst.slice(start, end),
        next: end < newestFirst.length ? String(end) : null,
      });
    },
    backups: () => {
      calls.push('backups');
      if (held.standing !== 'owner') return Promise.resolve({ kind: held.standing });
      if (held.backups === null) return Promise.resolve({ kind: 'unreachable' });
      return Promise.resolve({
        kind: 'backups',
        records: [...held.backups],
        offBoxSeparate: held.offBoxSeparate,
        pendingSince: held.pendingSince,
      });
    },
    rooms: () => {
      calls.push('rooms');
      if (held.standing !== 'owner') return Promise.resolve({ kind: held.standing });
      if (held.rooms === null) return Promise.resolve({ kind: 'unreachable' });
      return Promise.resolve({ kind: 'rooms', rooms: [...held.rooms] });
    },
    endRoom: (roomId, reason, confirm) => {
      calls.push(`end room ${roomId} ${reason} ${confirm}`);
      if (held.standing !== 'owner') return Promise.resolve({ kind: 'not-ended' });
      const room = held.rooms?.find((each) => each.roomId === roomId);
      // As the instance: the code is the room's own, typed in any case and with spaces.
      if (room === undefined || confirm.trim().toLowerCase() !== room.shortCode) {
        return Promise.resolve({ kind: 'not-ended' });
      }
      if (!held.endIsLost) held.rooms = (held.rooms ?? []).filter((each) => each !== room);
      return Promise.resolve({ kind: 'ended', endedAt: '2026-11-14T21:00:00.000Z' });
    },
    keys: () => {
      calls.push('keys');
      return owned(held.keys);
    },
    rotateKey: (confirm) => {
      calls.push(`rotate key ${confirm}`);
      if (held.standing !== 'owner') return Promise.resolve({ kind: held.standing });
      if (confirm !== 'rotate') return Promise.resolve({ kind: 'not-rotated' });
      if (held.keysBusy || held.keys === null || held.keys.current === null) {
        return Promise.resolve({ kind: 'busy' });
      }
      // As the instance: a new current key, and the old one held for its seven days.
      const serial = held.keys.current.serial + 1;
      held.keys = {
        ...held.keys,
        current: { ...held.keys.current, serial },
        olderHeld: held.keys.olderHeld + 1,
      };
      return Promise.resolve({ kind: 'rotated', serial });
    },
    problems: () => {
      calls.push('problems');
      if (held.standing !== 'owner') return Promise.resolve({ kind: held.standing });
      if (held.problems === null) return Promise.resolve({ kind: 'unreachable' });
      return Promise.resolve({
        kind: 'problems',
        since: SCRIPTED_STARTED_AT,
        lines: [...held.problems],
      });
    },
    backUpNow: () => {
      calls.push('back up now');
      if (held.standing !== 'owner') return Promise.resolve({ kind: held.standing });
      const answer = held.backUpNow;
      if (answer.kind === 'requested' && !held.servesAtOnce) held.pendingSince = answer.requestedAt;
      return Promise.resolve(answer);
    },
  };
  return { port, calls, held };
}
