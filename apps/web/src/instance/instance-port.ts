// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Connecting this app to an instance** (#777): what the Connect screen may
 * ask, and the one production implementation of it.
 *
 * A `*-port.ts` on purpose: `scripts/check-wiring.mjs` watches every method on
 * a port interface (WIRE003) and every export of this file (WIRE002). The
 * production implementation, {@link createInstancePort}, is exported from HERE
 * rather than from a module beside it, so that `late-ports.ts` is the only
 * production code that names it — and deleting that wiring is a red
 * `check:wiring`, not a screen that quietly says "not available".
 *
 * ## What the device keeps, and where — ADR 0020 D-2's question
 *
 * ADR 0020 D-2 put the unit preference on the ATHLETE row because it belongs
 * to the rider, travels with the account export and survives an erase and a
 * re-import. The same question asked of an instance connection gets the other
 * answer:
 *
 * - **The session token is a credential of THIS device's key** (#772: each
 *   device signs in with its own key, and a second device has its own
 *   session). On the athlete row it would travel in the account export (#35)
 *   and be restored onto another device — a leaked credential and a wrong
 *   one.
 * - **The address goes with the token**, because a token means nothing
 *   without the instance that issued it, and because a rider's other device
 *   connects by signing in with its own key, not by inheriting this one's.
 *
 * So both are kept in this device's `localStorage`, under
 * `sign-in.ts` §`INSTANCE_ACCOUNT_STORAGE_KEY` (the address and the instance's
 * athlete id) and {@link INSTANCE_SESSION_STORAGE_KEY} (the token, beside the
 * origin that issued it), and
 * **disconnecting removes both** — and the picture agreements
 * ({@link INSTANCE_AGREEMENT_STORAGE_KEYS}, #1106) — and nothing else: no ride, route or other
 * local row is touched, which `instance-port.test.ts` counts.
 *
 * ## What is shown comes from the instance
 *
 * {@link InstancePort.current} reads the athlete's display name
 * (`GET /v1/auth/session`, sealed since #1210), the instance's name
 * (`GET /instance`) and where its source is (`GET /source`, ADR 0036 D-6)
 * from the instance every time, never from what the form was given — so what
 * the screen says after a reload is what the instance says.
 */

import {
  checkDisplayName,
  NO_KEY_TRUST,
  ownerClaimComparisonCode,
  parseInstanceCard,
  STATEMENT_TRUST_CAP_SECONDS,
  statementId,
  toHex,
  type HpkePrimitives,
  type SealedInstanceKey,
  type Sha256,
  type SignatureVerifier,
  type SigningKey,
  type XWingEncapsulator,
} from '@onyourleft/domain';
import {
  webCryptoHpkePrimitives,
  webCryptoSha256,
  webCryptoVerifier,
  webXWingEncapsulator,
} from '@onyourleft/store';

import type { AccountChangeEntry } from './account-change-notices';
import { HEALTH_DATA_CONSENT_VERSION } from '../privacy/health-data-consent';
import { addressRefusalText, instanceAddress } from './address';
import { APP_VERSION } from './app-version';
import {
  HYBRID_STATE_STORAGE_KEY,
  HYBRID_TEXT,
  ProbeBackoffs,
  readHybridState,
  writeHybridState,
} from './hybrid-sealing';
import {
  createInstanceClock,
  instanceHttp,
  InstanceUnreachableError,
  sealedInstance,
  type InstanceClock,
  type InstanceHttp,
  type HybridSealing,
  type InstanceSend,
  type SealedInstance,
} from './instance-transport';
import {
  cardFromPin,
  cardRefusalText,
  checkCard,
  codeWithCard,
  INSTANCE_KEY_TEXT,
  judgeWithReread,
  olderKeyText,
  readCodeWithCard,
  sealedBuildOffered,
  sealedHybridKeyOf,
  sealedKeyOf,
  sealedRouteGate,
  WEB_BUILD_TEXT,
  type LoadedFrom,
  type PinCrypto,
  type ServedKeysReader,
} from './instance-pin';
import {
  INSTANCE_ACCOUNT_STORAGE_KEY,
  InstanceSignInError,
  linkThisDevice,
  PIN_DIFFERS,
  readInstanceAccount,
  recoverThisDevice,
  refuseUnconfirmedPin,
  renewSession,
  signInToInstance,
  writeInstanceAccount,
  type InstanceAccount,
  type InstanceTransport,
  type SignInDependencies,
} from './sign-in';
import {
  EMPTY_CODE_TEXT,
  NOT_A_LINK_TEXT,
  RECOVERY_REFUSAL_TEXT,
  reviewKeysIn,
  typedCode,
} from './recovery-review';

/**
 * Where this device keeps its session token for the instance it is connected
 * to — as `{ origin, token, expiresAt }`, never the token alone. `expiresAt`
 * is when the instance said the session ends (#4514), Unix seconds on its
 * clock; a sign-in kept by a build before it has none.
 *
 * ⚠️ **The token carries the origin that issued it** (#892's review). The
 * address and the token are two writes — `sign-in.ts` writes the account, then
 * `connect` writes the token — so a second write that failed (a full store's
 * `QuotaExceededError`) used to leave a NEW address beside an OLD token, and
 * {@link InstancePort.current} would have sent one instance's bearer token to
 * another. A token is used only for the origin it was issued by
 * ({@link sessionTokenFor}); any other pairing is no sign-in at all.
 */
export const INSTANCE_SESSION_STORAGE_KEY = 'oyl.instance.session.v1';

/** The token this device holds for `origin`, or `undefined` — never another origin's. */
function sessionTokenFor(storage: InstanceStorage, origin: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage.getItem(INSTANCE_SESSION_STORAGE_KEY) ?? 'null');
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  const record = parsed as Record<string, unknown>;
  return record.origin === origin && typeof record.token === 'string' && record.token !== ''
    ? record.token
    : undefined;
}

/** When the session this device holds for `origin` as `token` ends, or `undefined` (#4514). */
function sessionExpiryFor(
  storage: InstanceStorage,
  origin: string,
  token: string,
): number | undefined {
  try {
    const record = JSON.parse(storage.getItem(INSTANCE_SESSION_STORAGE_KEY) ?? 'null') as Record<
      string,
      unknown
    > | null;
    const expiresAt = record?.expiresAt;
    return record?.origin === origin &&
      record.token === token &&
      typeof expiresAt === 'number' &&
      Number.isSafeInteger(expiresAt)
      ? expiresAt
      : undefined;
  } catch {
    return undefined;
  }
}

/** Keep the session a sign-in answered for `origin`: its token, and when it ends (#4514). */
function keepSession(
  storage: InstanceStorage,
  origin: string,
  session: { readonly sessionToken: string; readonly expiresAt?: number },
): void {
  storage.setItem(
    INSTANCE_SESSION_STORAGE_KEY,
    JSON.stringify({
      origin,
      token: session.sessionToken,
      ...(session.expiresAt === undefined ? {} : { expiresAt: session.expiresAt }),
    }),
  );
}

/** One of this athlete's device keys on the instance (#773). */
export interface InstanceDevice {
  readonly publicKey: string;
  /** Unix seconds. */
  readonly addedAt: number;
  readonly lastUsedAt: number | null;
  readonly revokedAt: number | null;
  readonly thisDevice: boolean;
}

/** What the app knows about its instance, read from the instance. */
export type InstanceState =
  | { readonly kind: 'not-connected' }
  | {
      readonly kind: 'connected';
      readonly origin: string;
      /** The operator's name for the instance, or `null` when it has none. */
      readonly instanceName: string | null;
      /** The athlete's display name, as the instance holds it. */
      readonly displayName: string;
      /** Where the running instance's source is (AGPL-3.0 §13), or `null`. */
      readonly sourceUrl: string | null;
      /**
       * The date the instance's terms of service in force took effect (#909),
       * or `null` when it publishes none.
       */
      readonly termsVersion: string | null;
      /**
       * Those terms are not the ones this device last marked read for this
       * instance (#909, DSA Art. 14(2)): the Instance screen says they changed
       * until {@link InstancePort.markTermsRead} is told.
       */
      readonly termsUnread: boolean;
    }
  /** The instance no longer accepts this device's session. */
  | { readonly kind: 'signed-out'; readonly origin: string }
  /**
   * This device holds a sign-in it cannot read now (#1210, ADR 0047 D-7 phase
   * 2): the session is a sealed-only route on an instance that holds keys, and
   * this device has no card for it, is a copy a website served (D-11), or its
   * keys were refused or a new card is awaited. `text` says which; the card
   * the rider gives on this screen is what opens it again.
   */
  | { readonly kind: 'unreadable'; readonly origin: string; readonly text: string }
  /** Nothing answered, or not as an instance does. */
  | { readonly kind: 'unreachable'; readonly origin: string };

export type ConnectOutcome =
  | {
      readonly kind: 'connected';
      /** Only when this sign-in registered the athlete: shown once, then never again. */
      readonly recoveryCodes?: readonly string[];
    }
  | { readonly kind: 'refused'; readonly text: string };

/** What this device makes of its instance's keys now (#1190, ADR 0047 D-5, D-6). */
export type KeysOutcome =
  /** Signed in with only an address: no pin, so no sealed route (D-14 Q1). */
  | { readonly kind: 'no-card'; readonly text: string }
  /** The pinned key endorsed a new one: no sealed route until a card carrying `expected` (D-14 Q8). */
  | {
      readonly kind: 'needs-new-card';
      readonly text: string;
      readonly pinned: string;
      readonly expected: string;
    }
  /** The keys verify under the pin, and this is the key a sealed request would go to. */
  | { readonly kind: 'trusted'; readonly pinned: string; readonly serial: number }
  /** Refused, loudly, with the pin unchanged: a mismatch, an expired key, an older key. */
  | { readonly kind: 'refused'; readonly text: string; readonly pinned: string };

/** What happens to a card the rider offers on a device already signed in (#1190, D-6). */
export type CardOutcome =
  /** Kept: this device had no pin, and the instance's keys verify under the card. */
  | { readonly kind: 'pinned' }
  /** It differs from the pin: shown with both fingerprints, kept only on {@link InstancePort.confirmCard}. */
  | {
      readonly kind: 'confirm';
      readonly text: string;
      readonly pinned: string;
      readonly offered: string;
    }
  | { readonly kind: 'refused'; readonly text: string };

/**
 * What became of a claim code the owner scanned or pasted (#2823, ADR 0080
 * D-3, D-5): the instance holds the claim as pending, and the six digits to
 * compare with its setup page — or why not, in one sentence that never
 * names the code.
 */
export type ClaimOutcome =
  | {
      readonly kind: 'pending';
      /**
       * The six digits, derived on THIS device from the code and its own key
       * (`@onyourleft/domain` §`ownerClaimComparisonCode`), never taken from
       * an answer: the edge cannot write them.
       */
      readonly comparisonCode: string;
      /** The card the claim was checked against, which signing in afterwards uses again. */
      readonly card: string;
    }
  | { readonly kind: 'refused'; readonly text: string };

/** A link code for another device, with THIS device's card beside it (#773, D-6 source 2). */
export type LinkCodeOutcome =
  | {
      readonly kind: 'shown';
      /** The code and the card as one line: what the QR code carries. */
      readonly offer: string;
      /** The card, composed from this device's own pin. */
      readonly card: string;
      readonly linkCode: string;
      /** Unix seconds. */
      readonly expiresAt: number;
    }
  | { readonly kind: 'unavailable'; readonly text: string };

/** One of this athlete's recovery addresses, as `GET /v1/auth/devices` lists it (#3742). */
export interface RecoveryAddress {
  readonly address: string;
  /** Unix seconds; `null` for one not confirmed. */
  readonly confirmedAt: number | null;
  /** When its first week ends, Unix seconds; `null` once it recovers. */
  readonly heldUntil: number | null;
  /** The device key that gave it, or `null`. */
  readonly boundByKey: string | null;
}

export type DevicesOutcome =
  | {
      readonly kind: 'listed';
      readonly devices: readonly InstanceDevice[];
      /** The recovery addresses beside them (#3742): the same answer lists both. */
      readonly addresses: readonly RecoveryAddress[];
    }
  | { readonly kind: 'unavailable'; readonly text: string };

/**
 * What a recovery came to (#3742): signed in — with the new codes when the
 * rider asked for the full reset — or refused. A refusal may carry new codes
 * too: the instance replaced them and added the key, and only the sign-in
 * after it failed, so the screen must still show them once.
 */
export type RecoverOutcome =
  | { readonly kind: 'connected'; readonly recoveryCodes?: readonly string[] }
  | {
      readonly kind: 'refused';
      readonly text: string;
      readonly recoveryCodes?: readonly string[];
    };

/**
 * What asking for a sign-in mail came to (#3908): `asked` whether or not the
 * name or address exists — the instance says the same either way — or why
 * nothing was asked.
 */
export type SignInMailOutcome =
  { readonly kind: 'asked' } | { readonly kind: 'refused'; readonly text: string };

/** A recovery address given, confirmed or cleared (#3742) — or why not. */
export type AddressOutcome =
  { readonly kind: 'done' } | { readonly kind: 'refused'; readonly text: string };

/**
 * This athlete's account-change log, as this device reads it (#1208, ADR 0047
 * D-8): every entry, and the notices — the entries another key made since
 * THIS device last acknowledged.
 */
export type AccountChangesOutcome =
  | {
      readonly kind: 'read';
      readonly changes: readonly AccountChangeEntry[];
      readonly notices: readonly AccountChangeEntry[];
      readonly acknowledgedThrough: number;
    }
  | { readonly kind: 'unavailable'; readonly text: string };

/** This device's mark, moved (#1208) — or why it was not. */
export type AcknowledgeOutcome =
  | { readonly kind: 'acknowledged'; readonly acknowledgedThrough: number }
  | { readonly kind: 'unavailable'; readonly text: string };

/** A key revoked (#1208) — or why it was not. */
export type RevokeOutcome =
  { readonly kind: 'revoked' } | { readonly kind: 'unavailable'; readonly text: string };

/**
 * The display name changed (#906 item 2), as the instance answered it — or
 * why it was not. The screen shows the name it reads back from
 * {@link InstancePort.current}, not this one.
 */
export type RenameOutcome =
  | { readonly kind: 'renamed'; readonly displayName: string }
  | { readonly kind: 'refused'; readonly text: string };

/**
 * What a new rider gives an instance that takes usernames (#3509, ADR 0105
 * D-7): sent only on a registration, and only sealed, like an invite. An
 * instance that already knows this device's key ignores it.
 */
export interface SignUpDetails {
  readonly username: string;
  readonly recoveryEmail: string;
  readonly confirmsAdult: boolean;
  readonly consentsToHealthData: boolean;
}

/**
 * Whether an instance takes usernames (#3509), as its `GET /instance` says:
 * `required` is the hosted sign-up, which asks for every {@link SignUpDetails}
 * field; `on` asks for a username alone, and may be left blank; `off`, or an
 * instance from before, asks for none.
 */
export type SignUpAsks = 'off' | 'on' | 'required';

/** What the Connect screen may ask of an instance. */
export interface InstancePort {
  /** The connection this device holds, read back from the instance. */
  current(): Promise<InstanceState>;
  /**
   * Sign this device in to the instance at `address`, registering it there if
   * the instance has never seen its key. `displayName` is sent on every call
   * where it is not blank, and the instance KEEPS it only when this sign-in
   * registers the key — the instance cannot be asked whether it knows a key
   * before it is sent one, so the app cannot send the name only then (#892's
   * review). The policy and the screen say exactly this. An address
   * {@link instanceAddress} refuses sends nothing.
   *
   * `card` may be a rider invite (#2826): the instance's card with an invite
   * code beside it, the line `moderation-port.ts` §`mintInvite` makes. The
   * card is checked and pinned as any card is, `address` may be left blank
   * for the card's own, and the code goes to `POST /v1/auth/session` only
   * SEALED to the key the card vouches for — never in plaintext.
   */
  connect(
    address: string,
    displayName: string,
    card?: string,
    signUp?: Partial<SignUpDetails>,
  ): Promise<ConnectOutcome>;
  /**
   * What the instance a card names asks a new rider for (#3509): read from
   * its `GET /instance`, which carries nothing personal, in plaintext. `off`
   * for anything it cannot read, so a screen never asks for what an instance
   * would refuse.
   */
  signUpAsks(card: string): Promise<SignUpAsks>;
  /**
   * Add THIS device to the athlete whose other device shows `offer` — a link
   * code and that device's card, one line (#773, #1190). The card is checked
   * against the instance's keys BEFORE anything is sent, and pinned.
   */
  link(offer: string): Promise<ConnectOutcome>;
  /**
   * Claim the instance's owner with `line`, the card and the claim code its
   * setup page shows as one QR (#2823, ADR 0080 D-3): the card is checked
   * against the instance's keys BEFORE anything is sent, then the code goes
   * sealed to the key it vouches for, on `POST /v1/auth/owner-claim`, signed
   * by this device's key. Nothing is kept: the claim waits on the server.
   */
  claimOwner(line: string): Promise<ClaimOutcome>;
  /**
   * Sign in once the owner has said Yes on the setup page (#2823, D-5):
   * {@link connect} to the card's own address with the card, where a
   * registration the instance refuses means the claim is not confirmed yet.
   * `displayName`, optional as {@link connect}'s, is the name the owner's
   * athlete is registered with (#2878), sent in that sealed registration.
   */
  signInAsOwner(card: string, displayName?: string): Promise<ConnectOutcome>;
  /** What this device makes of the instance's keys, judged against its pin (#1190). */
  keys(): Promise<KeysOutcome>;
  /** Offer a card on a device already signed in: pinned if it had none, else asked to confirm. */
  offerCard(card: string): Promise<CardOutcome>;
  /** The rider confirmed a card that differs from the pin: check it again, and replace the pin. */
  confirmCard(card: string): Promise<CardOutcome>;
  /**
   * Add THIS device to the athlete one of whose recovery codes the rider typed
   * (#3742), with the instance's card — `POST /v1/auth/recover`, sealed-only,
   * signed by this device's key — then sign in as that athlete. The card is
   * checked against the instance's keys BEFORE anything is sent, and pinned.
   * With `reset`, the instance replaces every recovery code and the outcome
   * carries the new ones.
   */
  recover(
    card: string,
    recoveryCode: string,
    reset: boolean,
    /**
     * The code is one the instance MAILED (#3908, ADR 0105 D-2.3): sent as
     * `emailToken`, and refused in the mail's words.
     */
    mailed?: boolean,
  ): Promise<RecoverOutcome>;
  /**
   * Sign in by email on a new device (#3908, ADR 0105 D-2.3): ask the
   * instance to mail a code — `POST /v1/auth/recover/email`, sealed-only — to
   * a recovery address, or, by a username, to each established address of
   * that account. The card is checked first, as for {@link recover}. The
   * instance answers the same whether or not the name or address exists, and
   * so does this: `asked` never says that a mail was sent.
   */
  requestSignInMail(card: string, nameOrAddress: string): Promise<SignInMailOutcome>;
  /**
   * Give a recovery address (#3742, `POST /v1/auth/recovery-email`, sealed):
   * the instance mails a code to it, and it recovers nothing until that code
   * is typed into {@link confirmRecoveryAddress}.
   */
  addRecoveryAddress(address: string): Promise<AddressOutcome>;
  /** Type the code mailed to a recovery address just given (#3742), sealed. */
  confirmRecoveryAddress(code: string): Promise<AddressOutcome>;
  /**
   * Clear one of this athlete's recovery addresses (#3742), sealed. One past
   * its first week needs `recoveryCode`, one of the rider's codes (checked by
   * the instance, not spent); one in its first week is cleared without.
   */
  clearRecoveryAddress(address: string, recoveryCode: string): Promise<AddressOutcome>;
  /**
   * The recovery codes last shown and not yet typed back (#3753), held in
   * this port's memory and nowhere else — never in device storage — so that
   * leaving the Instance screen does not drop them. `undefined` when none.
   */
  unkeptRecoveryCodes(): readonly string[] | undefined;
  /** Hold `codes` until one is typed back, or `undefined` once one has been (#3753). */
  holdRecoveryCodes(codes: readonly string[] | undefined): void;
  /** Whether the rider set aside the one-device nudge for this account on this device (#3742). */
  recoveryNudgeDismissed(): boolean;
  /** Set the one-device nudge aside for this account, on this device (#3742). */
  dismissRecoveryNudge(): void;
  /** A link code for another device, shown with this device's card (#773, D-6). */
  linkCode(): Promise<LinkCodeOutcome>;
  /**
   * #3913 (ADR 0109 D-5): the instance has not answered this device's probe,
   * so nothing else is sent to it — the sentence to show, or `undefined`.
   */
  probeWaiting?(): string | undefined;
  /**
   * #3913: the rider's tap — one probe at once, the back-off started again.
   * `too-soon` when the last tap was under ten seconds ago: nothing was sent.
   */
  probeNow?(): Promise<'sent' | 'too-soon' | 'unavailable'>;
  /** This athlete's devices on the instance (#773). */
  devices(): Promise<DevicesOutcome>;
  /**
   * This athlete's account-change log and this device's notices (#1208),
   * sealed only: a copy of the app a website served sends nothing (D-11).
   */
  accountChanges(): Promise<AccountChangesOutcome>;
  /**
   * Mark the log seen through entry `through` — for THIS device only: the
   * instance moves the mark of the session's key and of no other (#1193).
   * Sealed only.
   */
  acknowledgeAccountChanges(through: number): Promise<AcknowledgeOutcome>;
  /**
   * Revoke one of this athlete's device keys (#773, #1208): its sessions end
   * and the link codes it made are void. Sealed only; never the last key,
   * which needs a recovery code this screen does not ask for.
   */
  revokeDevice(publicKey: string): Promise<RevokeOutcome>;
  /**
   * Change the name other riders see on the instance (#906 item 2): sealed,
   * `POST /v1/auth/display-name`. The instance keeps each earlier name, with
   * when it changed, for moderation; the screen says so beside the press. A
   * name `checkDisplayName` refuses is sent nowhere.
   */
  rename(displayName: string): Promise<RenameOutcome>;
  /**
   * The rider read the instance's terms of service in force since `version`
   * (#909): kept on this device for this instance, so the screen stops saying
   * they changed until the instance names another date.
   */
  markTermsRead(version: string): void;
  /**
   * Forget the instance on this device — the session token and the address —
   * and ask the instance to end the session. Touches nothing else.
   */
  disconnect(): Promise<void>;
}

/** What `localStorage` has to offer this module. */
export interface InstanceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  /**
   * How every key is found, for those that no list can name ({@link reviewKeysIn}).
   * ⚠️ Asked of every storage: one without them would read as holding no review,
   * and an erase would leave its key without a word.
   */
  readonly length: number;
  key(index: number): string | null;
}

/**
 * What a sealed call needs of this device (#1192, ADR 0047 D-8, D-9, D-11):
 * the sign-in it holds, where this copy of the app was loaded from, and the
 * key that signs. Shared by the instance port and the moderation port.
 */
export interface SealingDependencies {
  readonly storage: InstanceStorage;
  /** Where this copy of the app was loaded from: a website's copy seals nothing (D-11). */
  readonly loadedFrom: LoadedFrom;
  /** `ensureDeviceSigningKey`, bound: the session's key, which signs every sealed request. */
  readonly signingKey: () => Promise<SigningKey>;
  /** Injected so a test needs no network. Defaults to the platform's `fetch`. */
  readonly send?: InstanceSend | undefined;
  /** Unix milliseconds. */
  readonly now?: () => number;
  /** SHA-256 and Ed25519 verification for the pin (#1190). WebCrypto's unless a test says otherwise. */
  readonly sha256?: Sha256;
  readonly verifier?: SignatureVerifier;
  /** HPKE's primitives (#1191). WebCrypto's unless a test says otherwise. */
  readonly primitives?: HpkePrimitives<unknown>;
  /** The offset to each instance's clock (#1191, D-9): one per port unless a test hands its own. */
  readonly clock?: InstanceClock;
  /** X-Wing's `Encaps` (#3913): `@onyourleft/store`'s `webXWingEncapsulator` unless a test says otherwise. */
  readonly xwing?: XWingEncapsulator;
}

export interface InstancePortDependencies extends SealingDependencies {
  /** `ensureLocalAthlete`, bound: the athlete row exists before a key is asked for. */
  readonly ensureLocalAthlete: () => Promise<unknown>;
}

/**
 * What the rider is told when signing in did not work.
 *
 * ⚠️ **Draft wording awaiting the owner's approval** (#880).
 */
export const CONNECT_REFUSAL_TEXT = {
  'no-answer':
    'Nothing answered at that address. Check it, and check that the instance is running.',
  'not-an-instance': 'No On Your Left instance answered at that address.',
  unavailable: 'That instance is not taking sign-ins yet.',
  registration_closed: 'That instance is not taking new riders.',
  key_revoked:
    'This device was removed from your account on that instance. Add it again from another of ' +
    'your devices.',
  wrong_instance:
    'The instance answers to a different address. Type its address exactly as its operator ' +
    'gives it.',
  'bad-name':
    'A name other riders see must be 1 to 32 characters, with no control or invisible ' +
    'characters.',
  other: 'The instance refused to sign this device in.',
  /**
   * #1192, #1210 (ADR 0047 D-7, D-14 Q1): an instance holding keys signs in
   * and registers ONLY sealed, and this device had no card to seal with — so
   * since phase 2 it cannot sign in there at all. ⚠️ Draft wording for the
   * owner to approve in #1210's pull request (D-14 Q6).
   */
  sealed_required:
    'This instance signs riders in only with its card. Paste the card its operator gave you ' +
    'below, and connect again.',
  'bad-offer':
    'That is not a code from another device. It starts oyl-instance: and ends with a code like ' +
    'abcd-efgh-jkmn-pqrs; paste the whole line.',
  /**
   * #1207 (ADR 0047 D-6): the card carries a different key from the one this
   * device holds for the instance, and only the confirm-new-card step replaces
   * a pin. ⚠️ Draft wording for the owner to approve (D-14 Q6).
   */
  pin_differs:
    'That card has a different key from the one this device already has for this instance. ' +
    'Nothing was sent. If its operator told you the key changed, give the new card on the ' +
    'Instance screen and confirm it there.',
} as const;

/**
 * What the owner is told when a claim did not go through (#2823, ADR 0080
 * D-3): one plain sentence each, and never the code — the instance's own
 * refusal is one answer whatever the reason, so the app's is one too.
 * The setup page's buttons are written out, not imported from
 * `@onyourleft/operate-text`, because this directory reaches no other package
 * (`instance-transport.test.ts`); `ConnectFlow.test.tsx` holds each quoted name
 * to that package's constant.
 * ⚠️ Draft wording for the owner to approve.
 */
export const CLAIM_REFUSAL_TEXT = {
  'not-a-claim':
    'That is not a claim code, so scan the code on your server’s setup page or paste the whole line under it.',
  'card-only':
    'That is your server’s card without a claim code, so press “Show the claim code” on its setup page and scan that.',
  refused:
    'Your server did not take that claim code, so show a new one on its setup page and scan it again.',
  rate_limited:
    'Your server has had too many claims in the last minute, so wait a minute and try again.',
  'no-answer':
    'Your server did not answer, so nothing was claimed: check that it is running and try again.',
  'not-confirmed':
    'Your server has not confirmed the claim yet, so press “Yes, it shows the same number” on its setup page and then sign in again. If that page no longer shows the claim, show a new claim code there and scan it.',
  'this-device':
    'This device could not prepare its key, so nothing was sent and your claim code is still good: try again.',
} as const;

/**
 * What a new rider is told when an invite did not let them in (#2826): one
 * plain sentence each, and never the code. ⚠️ Draft wording for the owner to
 * approve.
 */
export const INVITE_REFUSAL_TEXT = {
  code_unknown:
    'That invite is not one this server made, so check you have the whole line, or ask whoever invited you for a new invite.',
  code_used: 'That invite has been used already, so ask whoever invited you for a new one.',
  code_expired: 'That invite has expired, so ask whoever invited you for a new one.',
  /** An invite-only instance, and no invite was given (`validation_failed` on `inviteCode`). */
  required:
    'This server lets in only riders it invites, so ask whoever runs it for an invite, then scan it or paste its whole line on the Connect screen.',
} as const;

/**
 * #3509: what the sign-up of an instance that takes usernames refuses, field
 * by field. ⚠️ DRAFT wording for the owner to approve.
 */
export const SIGN_UP_REFUSAL_TEXT = {
  username_taken: 'Somebody on this server already has that username. Choose another.',
  username:
    'A username is 3 to 30 lower-case letters, digits, - and _, starting with a letter or a digit, and not a word the server keeps for itself.',
  recoveryEmail: 'This server needs an email address to sign you in on a new device.',
  confirmsAdult: 'This server is for riders aged 18 or over.',
  consentsToHealthData:
    'This server keeps your rides, which are health data, only with your consent. Without it, you cannot sign up here.',
  /** #3515: the instance does not know the consent wording this app showed. */
  healthDataConsentVersion:
    'This server does not accept the consent wording this app shows. Update the app, then try again.',
  rate_limited: 'Too many tries from this device. Wait an hour, then try again.',
} as const;

/** The instance's refusal of a spent, unknown or expired invite, in its own sentence (#2826). */
function inviteRefusal(error: unknown): string | undefined {
  if (!(error instanceof InstanceSignInError)) return undefined;
  switch (error.code) {
    case 'code_unknown':
    case 'code_used':
    case 'code_expired':
      return INVITE_REFUSAL_TEXT[error.code];
    default:
      return undefined;
  }
}

/** What the link-code screen says when no code can be shown. Draft wording (#880). */
export const LINK_CODE_UNAVAILABLE_TEXT = {
  'signed-out':
    'The instance no longer accepts this device’s sign-in. Disconnect and connect again.',
  'no-answer': 'The instance did not answer, so no code could be made.',
} as const;

/** What the rider is told when the device list cannot be read. */
export const DEVICES_UNAVAILABLE_TEXT = {
  'signed-out':
    'The instance no longer accepts this device’s sign-in. Disconnect and connect again.',
  'no-answer': 'The instance did not answer, so its list of your devices cannot be shown.',
} as const;

/**
 * What the rider is told when the account-change log cannot be read or
 * marked, or a key cannot be revoked (#1208). ⚠️ Draft wording for the
 * owner's approval (ADR 0047 D-14 Q6).
 */
export const ACCOUNT_CHANGES_UNAVAILABLE_TEXT = {
  'signed-out': DEVICES_UNAVAILABLE_TEXT['signed-out'],
  'no-answer': 'The instance did not answer, so the changes made to your account cannot be shown.',
  'not-acknowledged': 'The instance did not answer, so these notices are still shown. Try again.',
  'last-device':
    'That is the last key on your account, so this screen cannot revoke it: it needs one of your recovery codes.',
  'not-revoked': 'The instance did not answer, so that key is not revoked. Try again.',
} as const;

/**
 * What the rider is told when their name on the instance was not changed
 * (#906 item 2). ⚠️ Draft wording for the owner's approval.
 */
export const RENAME_REFUSAL_TEXT = {
  'signed-out': DEVICES_UNAVAILABLE_TEXT['signed-out'],
  'bad-name': CONNECT_REFUSAL_TEXT['bad-name'],
  rate_limited:
    'Your name there has been changed too many times lately, so it is not changed. Try again tomorrow.',
  'no-answer': 'The instance did not answer, so your name there is not changed. Try again.',
} as const;

/**
 * What the rider is told when a recovery code did not add this device (#3742).
 * ⚠️ Draft wording for the owner to approve.
 */
export const RECOVER_REFUSAL_TEXT = {
  empty: 'Type one of your recovery codes.',
  link: 'That is a link, not a recovery code. Type one of the codes you were shown when you joined.',
  code_unknown:
    'That is not one of your recovery codes on this server. Check it, and type it again.',
  code_used: 'That recovery code has been used already. Each one works once, so type another.',
  code_expired: 'That code has expired. Type one of your recovery codes.',
  key_in_use:
    'This device is already on an account on this server, so a recovery code cannot add it. ' +
    'Connect with the server’s card instead. If you asked for new recovery codes and were ' +
    'never shown them, first try again with the same code and “Also replace all my recovery ' +
    'codes” ticked, within ten minutes.',
  /**
   * #3753: the full reset was asked, and no answer came. The instance may have
   * replaced the codes already; asking again the same way shows new ones.
   */
  'no-answer-reset':
    'The server did not answer. It may have replaced your recovery codes already, so try ' +
    'again now with the same code and “Also replace all my recovery codes” still ticked: ' +
    'within ten minutes, it shows you new ones.',
  /** The key was added, and only the sign-in after it did not work. */
  'not-signed-in':
    'This device was added to your account, but signing in afterwards did not work. Connect ' +
    'with the server’s card to sign in.',
} as const;

/**
 * What the rider is told when a code the instance MAILED did not add this
 * device (#3908, ADR 0105 D-2.3): the mail's words, not a recovery code's.
 * ⚠️ Draft wording for the owner to approve.
 */
export const MAILED_RECOVER_REFUSAL_TEXT = {
  empty: EMPTY_CODE_TEXT,
  link: NOT_A_LINK_TEXT,
  code_unknown: 'That is not a code this server mailed. Check it, and type it again.',
  code_used: 'That code has been used already. Each mailed code works once, so ask for a new mail.',
  code_expired: 'That code has expired: a mailed code works for 30 minutes. Ask for a new mail.',
  address_unbound:
    'That code was mailed to an address that is no longer a recovery address of the account, ' +
    'or is still in its first week, so it cannot add this device. Use one of your recovery codes.',
  key_in_use:
    'This device is already on an account on this server, so a mailed code cannot add it. ' +
    'Connect with the server’s card instead.',
  'no-answer-reset': RECOVER_REFUSAL_TEXT['no-answer-reset'],
  'not-signed-in': RECOVER_REFUSAL_TEXT['not-signed-in'],
} as const;

/**
 * What the rider is told when no sign-in mail was asked for (#3908). None of
 * these says whether the name or address exists: the instance never does.
 * ⚠️ Draft wording for the owner to approve.
 */
export const SIGN_IN_MAIL_REFUSAL_TEXT = {
  empty: 'Type your username, or an email address you gave as a recovery address.',
  validation_failed:
    'That is not a username or an email address this server takes. Check it, and try again.',
  not_found:
    'This server does not mail a sign-in code for that. Type your recovery address if you ' +
    'typed a username, or use one of your recovery codes.',
  rate_limited:
    'A code has been asked for too often in the last hour, so no mail was asked for. Try ' +
    'again later.',
  'no-answer': 'The server did not answer, so no mail was asked for. Try again.',
} as const;

/**
 * What the rider is told when a recovery address was not given, confirmed or
 * cleared (#3742). ⚠️ Draft wording for the owner to approve.
 */
export const RECOVERY_ADDRESS_REFUSAL_TEXT = {
  ...RECOVERY_REFUSAL_TEXT,
  not_found:
    'This server does not send mail, so it cannot keep a recovery address. Keep your recovery ' +
    'codes safe, or add another of your devices.',
  validation_failed: 'That is not an email address this server takes. Check it, and try again.',
  rate_limited:
    'Addresses have been given from this account too often in the last hour, so nothing was ' +
    'sent. Try again later.',
  internal: 'The server could not send the mail, so nothing was kept. Try again later.',
  step_up_required:
    'That address is past its first week, so clearing it needs one of your recovery codes.',
  code_unknown: 'That is not the code that was mailed. Check it, and type it again.',
  code_used: 'That code has been used already.',
  code_expired: 'That code has expired. Give the address again for a new one.',
  address_in_use: 'Another account on this server already has that address.',
  empty: EMPTY_CODE_TEXT,
  link: NOT_A_LINK_TEXT,
  'signed-out':
    'The instance no longer accepts this device’s sign-in. Disconnect and connect again.',
  'no-answer': 'The server did not answer, so nothing changed. Try again.',
} as const;

/** The longest recovery address this app will show: RFC 5321's 254. */
const MAXIMUM_SHOWN_ADDRESS = 254;

/** The longest instance name this app will show. `apps/instance` enforces the same. */
export const MAXIMUM_SHOWN_INSTANCE_NAME = 64;

const UNSHOWABLE = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/u;

/** A name an instance sent, if it is one a rider's screen may be handed. */
function showable(value: unknown, maximum: number): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  if (name === '' || [...name].length > maximum || UNSHOWABLE.test(name)) return null;
  return name;
}

/** An `https:` URL, or `null` — never a `javascript:` or any other scheme in an `href`. */
function httpsUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * The sign-up fields to send (#3509): each one given, trimmed, and nothing
 * for a blank one, so an instance that does not ask for a field is not sent it.
 */
function signUpFields(
  signUp: Partial<SignUpDetails>,
): Partial<SignUpDetails> & { readonly healthDataConsentVersion?: string } {
  const username = signUp.username?.trim() ?? '';
  const recoveryEmail = signUp.recoveryEmail?.trim() ?? '';
  return {
    ...(username === '' ? {} : { username }),
    ...(recoveryEmail === '' ? {} : { recoveryEmail }),
    ...(signUp.confirmsAdult === true ? { confirmsAdult: true } : {}),
    // #3515: the consent names the wording this app showed, which the instance stores beside it.
    ...(signUp.consentsToHealthData === true
      ? { consentsToHealthData: true, healthDataConsentVersion: HEALTH_DATA_CONSENT_VERSION }
      : {}),
  };
}

function refusalFor(error: unknown, sealedRequired?: string): string {
  if (error instanceof InstanceUnreachableError) return CONNECT_REFUSAL_TEXT['no-answer'];
  if (error instanceof InstanceSignInError) {
    switch (error.code) {
      case 'sealed_required':
        return sealedRequired ?? CONNECT_REFUSAL_TEXT.sealed_required;
      case 'not_found':
      case 'method_not_allowed':
      case 'unknown':
        return CONNECT_REFUSAL_TEXT['not-an-instance'];
      case 'unavailable':
      case 'registration_closed':
      case 'key_revoked':
      case 'wrong_instance':
        return CONNECT_REFUSAL_TEXT[error.code];
      case 'validation_failed':
        // #2826: an invite-only instance names the invite, not the name.
        if (error.field === 'inviteCode') return INVITE_REFUSAL_TEXT.required;
        // #3509: the sign-up's own fields, each in its own sentence.
        if (
          error.field === 'username' ||
          error.field === 'recoveryEmail' ||
          error.field === 'confirmsAdult' ||
          error.field === 'consentsToHealthData' ||
          error.field === 'healthDataConsentVersion'
        ) {
          return SIGN_UP_REFUSAL_TEXT[error.field];
        }
        return CONNECT_REFUSAL_TEXT['bad-name'];
      case 'username_taken':
      case 'rate_limited':
        return SIGN_UP_REFUSAL_TEXT[error.code];
      case PIN_DIFFERS:
        return CONNECT_REFUSAL_TEXT.pin_differs;
      default:
        return CONNECT_REFUSAL_TEXT.other;
    }
  }
  return CONNECT_REFUSAL_TEXT.other;
}

function deviceFrom(value: unknown): InstanceDevice | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const row = value as Record<string, unknown>;
  const time = (field: unknown): number | null | undefined =>
    field === null ? null : typeof field === 'number' && Number.isFinite(field) ? field : undefined;
  const addedAt = time(row.addedAt);
  const lastUsedAt = time(row.lastUsedAt);
  const revokedAt = time(row.revokedAt);
  if (
    typeof row.publicKey !== 'string' ||
    !/^[0-9a-f]{64}$/.test(row.publicKey) ||
    typeof addedAt !== 'number' ||
    lastUsedAt === undefined ||
    revokedAt === undefined ||
    typeof row.thisDevice !== 'boolean'
  ) {
    return undefined;
  }
  return { publicKey: row.publicKey, addedAt, lastUsedAt, revokedAt, thisDevice: row.thisDevice };
}

/** One recovery address as the instance listed it, or `undefined` for one this app will not show. */
function recoveryAddressFrom(value: unknown): RecoveryAddress | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const row = value as Record<string, unknown>;
  const time = (field: unknown): number | null | undefined =>
    field === null ? null : typeof field === 'number' && Number.isFinite(field) ? field : undefined;
  const address = showable(row.address, MAXIMUM_SHOWN_ADDRESS);
  const confirmedAt = time(row.confirmedAt);
  const heldUntil = time(row.heldUntil);
  if (
    address === null ||
    confirmedAt === undefined ||
    heldUntil === undefined ||
    !(
      row.boundByKey === null ||
      (typeof row.boundByKey === 'string' && DEVICE_KEY.test(row.boundByKey))
    )
  ) {
    return undefined;
  }
  return { address, confirmedAt, heldUntil, boundByKey: row.boundByKey };
}

const ACCOUNT_CHANGE_KINDS: readonly AccountChangeEntry['kind'][] = [
  'codes_replaced',
  'address_added',
  'address_cleared',
  'link_code_minted',
  'key_added',
  'key_revoked',
  'username_set',
  'key_revoked_by_operator',
  'address_cleared_by_operator',
];
/** What the instance's operator did (#5119): these entries have no key as their actor, and no others. */
const BY_THE_OPERATOR: readonly AccountChangeEntry['kind'][] = [
  'key_revoked_by_operator',
  'address_cleared_by_operator',
];
const ACCOUNT_CHANGE_VIA: readonly NonNullable<AccountChangeEntry['via']>[] = [
  'link_code',
  'recovery_code',
  'email_token',
];
const DEVICE_KEY = /^[0-9a-f]{64}$/;

/**
 * A kind this app may skip when it does not know it (#4149): a short name of
 * lower-case letters and underscores, as every kind the instance logs is.
 * Anything else in `kind` is an entry of the wrong shape.
 */
const NAMEABLE_KIND = /^[a-z][a-z_]{0,39}$/;

/**
 * One entry of the log as the instance answered it, `'unknown-kind'` for a
 * well-formed entry of a kind this app does not know (#4149), or `undefined`
 * for one this app will not read. An address that is not one a screen may be
 * handed is read as none: the notice then says the app was not told it.
 */
function accountChangeFrom(value: unknown): AccountChangeEntry | 'unknown-kind' | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const row = value as Record<string, unknown>;
  const whole = (field: unknown): field is number =>
    typeof field === 'number' && Number.isSafeInteger(field) && field >= 0;
  const key = (field: unknown): field is string =>
    typeof field === 'string' && DEVICE_KEY.test(field);
  const kind = ACCOUNT_CHANGE_KINDS.find((each) => each === row.kind);
  const via = row.via === null ? null : ACCOUNT_CHANGE_VIA.find((each) => each === row.via);
  const operators = kind !== undefined && BY_THE_OPERATOR.includes(kind);
  // A kind this app does not know may be the operator's too.
  const actor =
    row.actorKey === null ? operators || kind === undefined : key(row.actorKey) && !operators;
  const nameable = typeof row.kind === 'string' && NAMEABLE_KIND.test(row.kind);
  if (
    !whole(row.id) ||
    !whole(row.at) ||
    (kind === undefined && !nameable) ||
    via === undefined ||
    !actor ||
    !(row.subjectKey === null || key(row.subjectKey)) ||
    !(row.subjectAddedAt === null || whole(row.subjectAddedAt)) ||
    !(row.address === null || typeof row.address === 'string')
  ) {
    return undefined;
  }
  if (kind === undefined) return 'unknown-kind';
  return {
    id: row.id,
    at: row.at,
    kind,
    actorKey: row.actorKey as string | null,
    subjectKey: row.subjectKey,
    subjectAddedAt: row.subjectAddedAt,
    via,
    address: showable(row.address, MAXIMUM_SHOWN_ADDRESS),
  };
}

/**
 * Every entry of a list the instance answered, or `undefined` if any is not
 * one. A well-formed entry of a kind this app does not know is skipped, not
 * read as the whole list unreadable (#4149): a kind the instance logs after
 * this app was built must not cost the rider every notice, a key added among
 * them. The rider's "I have read these" may then move the mark past it, as an
 * app from before `username_set` does (the instance's `identity.ts`
 * §`OPT_IN_ACCOUNT_CHANGE_KINDS`).
 */
export function accountChangesFrom(value: unknown): AccountChangeEntry[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const entries = value.map(accountChangeFrom);
  if (entries.some((entry) => entry === undefined)) return undefined;
  return entries.filter((entry): entry is AccountChangeEntry => entry !== 'unknown-kind');
}

/**
 * What *Erase this device* forgets of the instance (#35, #777): the session
 * token and the address, and nothing else — and it sends nothing. An erase
 * mints this device a new key (ADR 0014 D-7), so a token for the old one
 * would be a sign-in as somebody this device no longer is. What the instance
 * holds is the instance's, and `transfer/erase-device.ts`
 * §`ERASE_CANNOT_REACH` says so before the rider presses anything.
 */
/**
 * How many times {@link instanceEraser} has forgotten the sign-in in this tab
 * (#3753). A port's unkept recovery codes are dropped once this moves past
 * the count they were held at: an erase is told apart from a sign-in that
 * never happened, which leaves storage with no account too.
 */
let instanceErasures = 0;

export function instanceEraser(storage: Omit<InstanceStorage, 'setItem'> | undefined): {
  /** Whether any of what `forget` removes is there (#5097). */
  held(): boolean;
  forget(): void;
} {
  const keys = [
    INSTANCE_SESSION_STORAGE_KEY,
    INSTANCE_ACCOUNT_STORAGE_KEY,
    // #1106: what the rider agreed to send THIS instance names its address, so it goes too.
    ...INSTANCE_AGREEMENT_STORAGE_KEYS,
    // #3913: and what this device knew of its post-quantum key, kept by its address.
    HYBRID_STATE_STORAGE_KEY,
  ];
  return {
    held: () =>
      reviewKeysIn(storage).length > 0 ||
      keys.some((key) => (storage?.getItem(key) ?? null) !== null),
    forget: () => {
      instanceErasures += 1;
      // #5219: read before any goes, because a key's place moves when one before it does.
      for (const key of [...keys, ...reviewKeysIn(storage)]) storage?.removeItem(key);
    },
  };
}

/**
 * The device's keys for what a rider agreed to have sent to ONE instance,
 * each holding that instance's address or a service's (#1106): the side
 * camera's switch, and under it the hosted service agreed to by name. Their
 * reader and writer is `camera/instance-pose.ts`; they are named here because
 * they hold an instance's address, which {@link instanceEraser} must forget
 * with the sign-in, and no module in this directory may import that one.
 */
export const INSTANCE_AGREEMENT_STORAGE_KEYS = [
  'oyl.side-analyser-instance.v1',
  'oyl.side-analyser-instance-hosted.v1',
  // #1251: which service a hosted write-up may be offered for on this instance
  // (`ride-analysis/hosted-settings.ts` §`HOSTED_OFFER_STORAGE_KEY`, its reader and writer).
  'oyl.instance-hosted-offer.v1',
  // #909: the terms of service this device last marked read, with the
  // instance's address ({@link TERMS_READ_STORAGE_KEY}).
  'oyl.instance-terms-read.v1',
  // #68: which segments this device published to the instance, or shared
  // efforts on, by their identifiers (`leaderboard-port.ts` §`HELD_STORAGE_KEY`),
  // so the rider can still take them off once the device would no longer send them.
  'oyl.instance-leaderboards.v1',
  // #3742: the one-device nudge, set aside for one account on one instance
  // ({@link RECOVERY_NUDGE_STORAGE_KEY}), so the next account meets it again.
  'oyl.instance-recovery-nudge.v1',
] as const;

/** Where the one-device nudge's dismissal is kept (#3742): `{ origin, athleteId }`. */
export const RECOVERY_NUDGE_STORAGE_KEY = INSTANCE_AGREEMENT_STORAGE_KEYS[5];

/** Where the terms this device last marked read are kept (#909): `{ origin, version }`. */
export const TERMS_READ_STORAGE_KEY = INSTANCE_AGREEMENT_STORAGE_KEYS[3];

/** A terms version as an instance names one: a date. */
const TERMS_VERSION = /^\d{4}-\d{2}-\d{2}$/;

/** The terms version this device last marked read for `origin`, or `undefined`. */
function termsReadFor(storage: InstanceStorage, origin: string): string | undefined {
  try {
    const held = JSON.parse(storage.getItem(TERMS_READ_STORAGE_KEY) ?? 'null') as {
      origin?: unknown;
      version?: unknown;
    } | null;
    return held?.origin === origin && typeof held.version === 'string' ? held.version : undefined;
  } catch {
    return undefined;
  }
}

/** The instance this device is signed in to, and the token it holds for it. */
export interface HeldInstanceSession {
  readonly http: InstanceHttp;
  readonly token: string;
}

/**
 * The instance and the token this device holds, or `undefined` for neither —
 * read from THIS device's storage every time, so a disconnect is seen at once.
 * The one reader of the pair: {@link createInstancePort} asks it, and so does a
 * room's port (`net/room-port.ts`, #782) when it mints a ticket.
 */
export function heldInstanceSession(
  storage: InstanceStorage,
  send?: InstanceSend,
): HeldInstanceSession | undefined {
  const account = readInstanceAccount(storage);
  const token = account === undefined ? undefined : sessionTokenFor(storage, account.origin);
  if (account === undefined || token === undefined) return undefined;
  try {
    return { http: instanceHttp(account.origin, send), token };
  } catch {
    // An address stored by an older build that this one refuses: nothing is sent to it.
    return undefined;
  }
}

/** A sealed call as {@link InstanceTransport}: POST, sealed, the inner answer opened. */
function sealedTransport(sealed: SealedInstance): InstanceTransport {
  return { post: async (path, body) => sealed.call('POST', path, { body }) };
}

/** What a device makes of its instance's keys, and the key to seal to when it trusts them. */
interface Judged {
  readonly outcome: KeysOutcome;
  readonly instanceKey?: SealedInstanceKey;
  /** The X-Wing key of a trusted `oyl-instance-key-v2` statement (#3913, ADR 0109 D-5). */
  readonly hybridKey?: SealedInstanceKey;
  /**
   * With {@link instanceKey}: when this device stops trusting it, Unix
   * milliseconds — the statement's `notAfter` or 48 hours after the device
   * first verified it, whichever is earlier (D-5, #2776).
   */
  readonly trustedUntil?: number;
  /**
   * Nobody answered the keys read (#2104): a passing fact, unlike keys that
   * do not verify. Nothing is sealed either way.
   */
  readonly unreachable?: true;
}

/**
 * Judge `account`'s instance's served keys under its pin (#1190), remember
 * what the judgement says to (the pin itself never moves here), and say what
 * a sealed call may seal to (#1192).
 */
async function judgeAccount(
  storage: InstanceStorage,
  account: InstanceAccount | undefined,
  dependencies: Pick<SealingDependencies, 'send'>,
  crypto: PinCrypto,
): Promise<Judged> {
  if (account?.pin === undefined) {
    return { outcome: { kind: 'no-card', text: INSTANCE_KEY_TEXT['needs-card'] } };
  }
  const pinned = account.pin;
  if (account.expectedFingerprint !== undefined) {
    return {
      outcome: {
        kind: 'needs-new-card',
        text: INSTANCE_KEY_TEXT['needs-new-card'],
        pinned,
        expected: account.expectedFingerprint,
      },
    };
  }
  let http: InstanceHttp;
  try {
    http = instanceHttp(account.origin, dependencies.send);
  } catch {
    return { outcome: { kind: 'refused', text: INSTANCE_KEY_TEXT.unreachable, pinned } };
  }
  const verdict = await judgeWithReread(
    servedKeysAt(http),
    account.origin,
    pinned,
    account.keyTrust ?? NO_KEY_TRUST,
    crypto,
  );
  if (verdict === 'unreachable') {
    return {
      outcome: { kind: 'refused', text: INSTANCE_KEY_TEXT.unreachable, pinned },
      unreachable: true,
    };
  }
  // A hybrid statement the pinned key signed is one of the three things that
  // set the mark (#3913, ADR 0109 D-5 source 2), whatever else the verdict says.
  if (verdict.kind !== 'mismatch' && verdict.kind !== 'new-card' && verdict.hybridSeen) {
    writeHybridState(storage, account.origin, { hybridRequired: true });
  }
  // The verdict was judged against `pinned`: if the rider replaced the pin, or
  // another read found an endorsement, while the request was in flight, it says
  // nothing about what is held now, so nothing is written and nothing sealed
  // (#1207).
  const held = readInstanceAccount(storage);
  if (
    held?.origin !== account.origin ||
    held.pin !== pinned ||
    held.expectedFingerprint !== undefined
  ) {
    return { outcome: { kind: 'refused', text: INSTANCE_KEY_TEXT.unreachable, pinned } };
  }
  switch (verdict.kind) {
    case 'mismatch':
      return { outcome: { kind: 'refused', text: INSTANCE_KEY_TEXT.mismatch, pinned } };
    case 'new-card':
      writeInstanceAccount(storage, { ...held, expectedFingerprint: verdict.fingerprint });
      return {
        outcome: {
          kind: 'needs-new-card',
          text: INSTANCE_KEY_TEXT['needs-new-card'],
          pinned,
          expected: verdict.fingerprint,
        },
      };
    case 'older':
      writeInstanceAccount(storage, { ...held, keyTrust: verdict.trust });
      return {
        outcome: { kind: 'refused', text: olderKeyText(verdict.highestSerial), pinned },
      };
    case 'expired':
      writeInstanceAccount(storage, { ...held, keyTrust: verdict.trust });
      return { outcome: { kind: 'refused', text: INSTANCE_KEY_TEXT.expired, pinned } };
    case 'trusted': {
      writeInstanceAccount(storage, { ...held, keyTrust: verdict.trust });
      const seen = verdict.trust.firstVerified[statementId(verdict.statement)];
      return {
        outcome: { kind: 'trusted', pinned, serial: verdict.statement.serial },
        instanceKey: sealedKeyOf(verdict.statement),
        ...(verdict.hybrid === undefined ? {} : { hybridKey: sealedHybridKeyOf(verdict.hybrid) }),
        trustedUntil:
          seen === undefined
            ? 0
            : Math.min(verdict.statement.notAfter, seen.at + STATEMENT_TRUST_CAP_SECONDS) * 1000,
      };
    }
  }
}

/**
 * The judgement a port last made of its instance's keys (#2776), kept in
 * memory for the sign-in it was made under: the origin, the pin and the
 * session token.
 */
interface HeldJudgement {
  readonly origin: string;
  readonly pin: string;
  readonly token: string;
  readonly judged: Promise<Judged>;
}

/**
 * The key a sealed call from `account`'s sign-in seals to (#2776). Reading
 * `/v1/instance/keys` before every request made each sealed call two round
 * trips, so a port keeps the key it last VERIFIED — only a `trusted`
 * judgement is kept, and the judgement is the pin's, unchanged — and reads
 * the keys again only when:
 *
 * - **the trust runs out** ({@link Judged.trustedUntil}, D-5);
 * - **the sign-in changed**: another origin, another pin, or another session
 *   token (a new sign-in). A new card awaited never reaches here: the gate
 *   every caller asks first closes the session (D-14 Q8);
 * - **this device has since verified a higher serial** elsewhere (the Keys
 *   screen), so it never seals below one it has seen (D-5);
 * - **the instance refused the key** as unknown — `stale` is the key it
 *   refused, and the transport seals to what comes back only when it differs.
 *
 * Callers asking while a read is in flight share it. A judgement that trusts
 * nothing is never kept: the next call reads again.
 */
async function trustedKeyFor(
  dependencies: SealingDependencies,
  kit: SealingKit,
  account: InstanceAccount,
  pin: string,
  token: string,
  stale?: SealedInstanceKey,
): Promise<Judged> {
  const held = kit.held.judgement;
  if (held?.origin === account.origin && held.pin === pin && held.token === token) {
    const judged = await held.judged;
    // Shared with the call that read the keys, which kept nothing.
    if (judged.instanceKey === undefined) return judged;
    const serial = judged.outcome.kind === 'trusted' ? judged.outcome.serial : undefined;
    if (
      kit.crypto.now() < (judged.trustedUntil ?? 0) &&
      judged.instanceKey.keyId !== stale?.keyId &&
      (account.keyTrust?.highestSerial ?? null) === serial
    ) {
      return judged;
    }
  }
  const judged = judgeAccount(dependencies.storage, account, dependencies, kit.crypto);
  const judgement: HeldJudgement = { origin: account.origin, pin, token, judged };
  kit.held.judgement = judgement;
  const forget = () => {
    if (kit.held.judgement === judgement) kit.held.judgement = undefined;
  };
  judged.then((each) => {
    if (each.instanceKey === undefined) forget();
  }, forget);
  return judged;
}

/** The sign-in this device holds, sealed — or why a phase-1 feature is not offered now. */
export type HeldSealedSession =
  | {
      readonly kind: 'open';
      readonly sealed: SealedInstance;
      readonly token: string;
      readonly account: InstanceAccount;
    }
  | {
      readonly kind: 'closed';
      /**
       * `signed-out`: no sign-in; `gate`: D-11 or no card (D-14 Q1, Q8);
       * `keys`: the keys were refused; `unreachable`: nobody answered the keys
       * read (#2104), which may pass.
       */
      readonly why: 'signed-out' | 'gate' | 'keys' | 'unreachable';
      readonly text: string;
    };

/** What {@link heldSealedSession} needs beyond the dependencies: the clock and the pin's crypto. */
interface SealingKit {
  readonly clock: InstanceClock;
  readonly crypto: PinCrypto;
  /**
   * The probe's back-offs (#3913, ADR 0109 D-5): one per origin (#3935), kept
   * for the port's life, so every call to an instance shares its own.
   */
  readonly backoffs: ProbeBackoffs;
  /**
   * What is learnt of an instance this device holds no pin for yet — a claim,
   * a sign-in, a link before it is kept (#3913): in memory, for the port's
   * life, so nothing names an instance on the device before the rider keeps it.
   */
  readonly unpinned: Map<string, string>;
  /** The keys' judgement this port keeps for its sign-in (#2776, {@link trustedKeyFor}). */
  readonly held: { judgement?: HeldJudgement | undefined };
}

function sealingKit(dependencies: SealingDependencies): SealingKit {
  return {
    clock: dependencies.clock ?? createInstanceClock(),
    crypto: {
      sha256: dependencies.sha256 ?? webCryptoSha256,
      verifier: dependencies.verifier ?? webCryptoVerifier,
      now: dependencies.now ?? (() => Date.now()),
    },
    backoffs: new ProbeBackoffs(),
    unpinned: new Map(),
    held: {},
  };
}

/**
 * Where `origin`'s post-quantum state is kept (#3913, ADR 0109 D-5): with the
 * pin in `storage` once this device holds one for that origin; before it, in
 * the port's memory — read through to `storage`, so a mark a card's flag set
 * there is seen.
 */
function hybridStorageFor(
  dependencies: SealingDependencies,
  kit: SealingKit,
  origin: string,
): HybridSealing['storage'] {
  const pinned = () => readInstanceAccount(dependencies.storage)?.origin === origin;
  return {
    getItem: (key) => {
      if (!pinned()) return kit.unpinned.get(key) ?? dependencies.storage.getItem(key);
      // Once the pin is kept, what was learnt before it is kept with it.
      const learnt = kit.unpinned.get(key);
      if (learnt !== undefined && dependencies.storage.getItem(key) === null) {
        dependencies.storage.setItem(key, learnt);
      }
      kit.unpinned.delete(key);
      return dependencies.storage.getItem(key);
    },
    setItem: (key, value) => {
      if (pinned()) dependencies.storage.setItem(key, value);
      else kit.unpinned.set(key, value);
    },
  };
}

/**
 * Move what {@link hybridStorageFor} learnt in memory into `storage` once
 * the pin it was for is kept (#3913): a sign-in, a link or a recovery that
 * succeeded. Anything already in `storage` stays: the mark is never undone.
 */
function keepLearnt(kit: SealingKit, storage: InstanceStorage): void {
  for (const [key, learnt] of kit.unpinned) {
    if (storage.getItem(key) === null) storage.setItem(key, learnt);
  }
  kit.unpinned.clear();
}

/**
 * ADR 0109 D-5's half of a sealed call (#3913): X-Wing, the app's version,
 * the per-origin state, the hybrid key trusted now, and how to read the keys
 * again — under the pin, through `judgeAccount`, which keeps the mark.
 */
function hybridSealingFor(
  dependencies: SealingDependencies,
  kit: SealingKit,
  origin: string,
  hybridKey: SealedInstanceKey | undefined,
): HybridSealing {
  return {
    xwing: dependencies.xwing ?? webXWingEncapsulator,
    ...(APP_VERSION === undefined ? {} : { appVersion: APP_VERSION }),
    storage: hybridStorageFor(dependencies, kit, origin),
    ...(hybridKey === undefined ? {} : { hybridKey }),
    backoff: kit.backoffs.for(origin),
    refresh: async () => {
      const account = readInstanceAccount(dependencies.storage);
      if (account?.origin !== origin) return {};
      const judged = await judgeAccount(dependencies.storage, account, dependencies, kit.crypto);
      // #3935: what this read trusts replaces the port's kept judgement of
      // the same pin, so the next sealed session seals to it and does not read
      // the keys again. A judgement that trusts nothing replaces nothing.
      const kept = kit.held.judgement;
      if (judged.instanceKey !== undefined && kept?.origin === origin && kept.pin === account.pin) {
        kit.held.judgement = { ...kept, judged: Promise.resolve(judged) };
      }
      return {
        ...(judged.instanceKey === undefined ? {} : { classical: judged.instanceKey }),
        ...(judged.hybridKey === undefined ? {} : { hybrid: judged.hybridKey }),
      };
    },
  };
}

/**
 * Each renewal of a lapsed sign-in (#4514), by the origin and the token it
 * replaces — module-wide, so every port's calls that find the same token
 * lapsed at once share ONE sign-in. A renewal the instance REFUSED with a
 * code that ends this device's sign-in ({@link FINAL_REFUSALS}) stays here,
 * answering `undefined`: that token is never renewed again in this tab, so a
 * revoked key, a deleted account or a suspended one costs one sign-in, not one
 * per call. One that worked, or that met no answer, is dropped.
 */
const renewals = new Map<string, Promise<string | undefined>>();

/**
 * Each token a renewal replaced, by origin and token, and the token it was
 * replaced with (#4514's review): a session object a port holds across calls
 * still names the token it was opened with, and sends the renewed one instead
 * of the one the device knows is dead.
 */
const replaced = new Map<string, string>();

/**
 * The refusals that say THIS device's sign-in is over (#4514's review): its
 * key revoked, its account deleted, suspended or refused. Only these are
 * remembered. Any other code — a challenge that expired while the app was in
 * the background, a stale request — says nothing about the device's standing:
 * the call reads unreachable, and the next one renews again. Only the sealed
 * sign-in's own answer is remembered: a plaintext one may not be the instance's.
 */
const FINAL_REFUSALS: ReadonlySet<string> = new Set([
  'key_revoked',
  'account_suspended',
  'unauthenticated',
  'registration_refused',
]);

/**
 * The token to use in place of `lapsed`, this device's sign-in at `origin`
 * (#4514), or `undefined` when there is none: signed in again with this
 * device's key ({@link renewSession}) — the challenge in plaintext, as Connect
 * sends it, and the sign-in sealed through `sealed`, sessionless — and kept.
 * A token another call already renewed is answered with nothing sent. Throws
 * when the instance did not answer, as a call does.
 *
 * `refused` is when the instance answered `lapsed` `unauthenticated` rather
 * than its kept expiry passing: that answer can come in plaintext, so the
 * session `lapsed` names is signed out, sealed, once the new one is kept. A
 * session that had really ended answers that with a refusal and nothing else;
 * one that had not is ended, so a renewal leaves one session open, not two.
 */
async function renewedToken(
  dependencies: SealingDependencies,
  origin: string,
  lapsed: string,
  sealed: SealedInstance,
  refused: boolean,
): Promise<string | undefined> {
  const { storage } = dependencies;
  const holds = () =>
    readInstanceAccount(storage)?.origin === origin ? sessionTokenFor(storage, origin) : undefined;
  const held = holds();
  // Disconnected meanwhile: nothing to renew. Renewed meanwhile: that one.
  if (held === undefined || held !== lapsed) return held;
  const key = `${origin} ${lapsed}`;
  const known = renewals.get(key);
  if (known !== undefined) return known;
  // Whether the sign-in itself was answered sealed: only the instance's own
  // answer may end this device's sign-in. A refusal of the plaintext
  // challenge, or a plaintext answer to the sign-in, passes.
  let answeredSealed = false;
  const renewal = (async () => {
    try {
      const renewed = await renewSession({
        origin,
        transport: {
          post: async (path, body) =>
            instanceHttp(origin, dependencies.send).call('POST', path, { body }),
        },
        sealed: {
          post: async (path, body) => {
            const answer = await sealed.call('POST', path, { body });
            answeredSealed = answer.sealed === true;
            return answer;
          },
        },
        storage,
        signingKey: dependencies.signingKey,
        ...(dependencies.now === undefined ? {} : { now: dependencies.now }),
      });
      renewals.delete(key);
      // Kept only in place of the token it renews: a disconnect, or a new
      // sign-in, while it was under way wins, and its token is not used. An
      // answer naming the token it renews renewed nothing.
      if (holds() !== lapsed || renewed.sessionToken === lapsed) return undefined;
      keepSession(storage, origin, renewed);
      replaced.set(key, renewed.sessionToken);
      // Not awaited: the calls waiting on this renewal do not wait for it.
      if (refused)
        void sealed.call('DELETE', '/v1/auth/session', { token: lapsed }).catch(() => undefined);
      return renewed.sessionToken;
    } catch (error) {
      if (
        error instanceof InstanceSignInError &&
        answeredSealed &&
        FINAL_REFUSALS.has(error.code)
      ) {
        return undefined;
      }
      renewals.delete(key);
      throw error;
    }
  })();
  renewals.set(key, renewal);
  return renewal;
}

/** `bytes` read as JSON, or `null` when they are not JSON. */
function jsonOf(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return null;
  }
}

/** Whether an answer is the instance refusing the session: `unauthenticated` (#4514). */
function refusesSession(answer: { readonly status: number; readonly body: unknown }): boolean {
  return (
    answer.status === 401 &&
    (answer.body as { error?: { code?: unknown } } | null)?.error?.code === 'unauthenticated'
  );
}

/**
 * `sealed`, for the sign-in `token` at `origin`, renewed when it lapses
 * (#4514). A session lasts 30 days on the instance, and the device renews it
 * with its own key — the same challenge and statement as Connect, with no
 * rider action — when a call made with `token`:
 *
 * - **is refused `unauthenticated`**: renewed, the session `token` named
 *   signed out, and the call sent ONCE more with the new token. This is the one rule that needs no clock: it renews a
 *   sign-in kept by a build that kept no expiry, and one the instance ended
 *   early, and costs nothing while the session is good.
 * - **would go with a token whose kept expiry has passed**, by the instance's
 *   clock as this device knows it (D-9's offset): renewed first, so a token
 *   the device knows is dead is not sent across the edge again.
 *
 * At most one renewal a call either way, and a refused renewal is remembered
 * ({@link renewals}): the call then answers the instance's refusal, as before,
 * and the Instance screen says the instance no longer accepts this device's
 * sign-in. Signing out (`DELETE /v1/auth/session`) is never renewed: a lapsed
 * session has ended already. A call made with no token, or another, is
 * `sealed`'s own.
 */
function renewing(
  dependencies: SealingDependencies,
  kit: SealingKit,
  origin: string,
  token: string,
  sealed: SealedInstance,
): SealedInstance {
  async function withSession<T>(
    send: (token: string) => Promise<T>,
    lapsed: (answer: T) => boolean,
  ): Promise<T> {
    // A token already renewed is not sent again: the one that replaced it is.
    // Each token at most once, so a chain that comes back to itself ends.
    let latest = token;
    const seen = new Set([latest]);
    for (
      let next = replaced.get(`${origin} ${latest}`);
      next !== undefined && !seen.has(next);
      next = replaced.get(`${origin} ${latest}`)
    ) {
      latest = next;
      seen.add(next);
    }
    const expiry = sessionExpiryFor(dependencies.storage, origin, latest);
    const ended =
      expiry !== undefined &&
      Math.floor(kit.crypto.now() / 1000) + kit.clock.offsetSeconds(origin) >= expiry;
    const first = ended
      ? await renewedToken(dependencies, origin, latest, sealed, false)
      : undefined;
    const answer = await send(first ?? latest);
    if (ended || !lapsed(answer)) return answer;
    const renewed = await renewedToken(dependencies, origin, latest, sealed, true);
    return renewed === undefined ? answer : send(renewed);
  }
  return {
    origin: sealed.origin,
    call: (method, path, options = {}) =>
      options.token !== token || (method === 'DELETE' && path === '/v1/auth/session')
        ? sealed.call(method, path, options)
        : withSession(
            (each) => sealed.call(method, path, { ...options, token: each }),
            refusesSession,
          ),
    bytes: (path, options = {}) =>
      options.token !== token
        ? sealed.bytes(path, options)
        : withSession(
            (each) => sealed.bytes(path, { ...options, token: each }),
            // A file's refusal is the instance's JSON error, as a call's is.
            (answer) =>
              answer.status === 401 && refusesSession({ status: 401, body: jsonOf(answer.bytes) }),
          ),
    stream: (path, options) =>
      options.token !== token
        ? sealed.stream(path, options)
        : withSession(
            (each) => sealed.stream(path, { ...options, token: each }),
            (result) => result.refused !== undefined && refusesSession(result.refused),
          ),
    probeNow: () => sealed.probeNow(),
  };
}

/**
 * The instance this device is signed in to, as SEALED calls (#1192, ADR 0047
 * D-7, D-8, D-11): every phase-1 route goes through this and nothing else.
 * Closed — with the sentence to show — for a copy of the app loaded from a
 * website, a device with no card or waiting for a new one, and keys that do
 * not verify under the pin; nothing is sent then but the keys' read. The
 * key it seals to is the one the port keeps for its sign-in
 * ({@link trustedKeyFor}, #2776), so the keys are read once, not per call.
 */
async function sealedSessionOf(
  dependencies: SealingDependencies,
  kit: SealingKit,
): Promise<HeldSealedSession> {
  const account = readInstanceAccount(dependencies.storage);
  const held = heldInstanceSession(dependencies.storage, dependencies.send);
  if (account === undefined || held === undefined) {
    return { kind: 'closed', why: 'signed-out', text: DEVICES_UNAVAILABLE_TEXT['signed-out'] };
  }
  const gate = sealedRouteGate(account, dependencies.loadedFrom);
  if (gate.kind !== 'open') return { kind: 'closed', why: 'gate', text: gate.text };
  const judged = await trustedKeyFor(dependencies, kit, account, gate.pin, held.token);
  if (judged.instanceKey === undefined) {
    const text = 'text' in judged.outcome ? judged.outcome.text : INSTANCE_KEY_TEXT.unreachable;
    return { kind: 'closed', why: judged.unreachable === true ? 'unreachable' : 'keys', text };
  }
  return {
    kind: 'open',
    // #4514: a lapsed sign-in is renewed with this device's key.
    sealed: renewing(
      dependencies,
      kit,
      account.origin,
      held.token,
      sealedInstance(
        account.origin,
        {
          instanceKey: judged.instanceKey,
          signingKey: await dependencies.signingKey(),
          primitives: dependencies.primitives ?? webCryptoHpkePrimitives,
          sha256: kit.crypto.sha256,
          clock: kit.clock,
          ...(dependencies.now === undefined ? {} : { now: dependencies.now }),
          hybrid: hybridSealingFor(dependencies, kit, account.origin, judged.hybridKey),
          // #2776: the instance refused the kept key — read the keys again, as this sign-in.
          refreshKey: async (used) => {
            const now = readInstanceAccount(dependencies.storage);
            const signedIn = heldInstanceSession(dependencies.storage, dependencies.send);
            if (now?.origin !== account.origin || now.pin === undefined || signedIn === undefined) {
              return undefined;
            }
            // A new card awaited meanwhile is judged as one: no key, nothing sent (D-14 Q8).
            return (await trustedKeyFor(dependencies, kit, now, now.pin, signedIn.token, used))
              .instanceKey;
          },
        },
        dependencies.send,
      ),
    ),
    token: held.token,
    account,
  };
}

/**
 * {@link sealedSessionOf} for a port that is not the instance port — the
 * moderation port (#1192): one clock for the port's life.
 */
export function heldSealedSession(
  dependencies: SealingDependencies,
): () => Promise<HeldSealedSession> {
  const kit = sealingKit(dependencies);
  return () => sealedSessionOf(dependencies, kit);
}

/**
 * The sign-in this device holds, for a route ADR 0047 D-7 seals in phase 2
 * (#1210): the session, account, profile, block, report and room routes.
 *
 * - **A device that holds a pin** calls them SEALED, and only sealed: closed —
 *   with the sentence to show — for a copy a website served (D-11), a new card
 *   awaited (D-14 Q8) or keys refused, exactly as {@link heldSealedSession}.
 *   ⚠️ It never falls back to plaintext: whatever stands between the device
 *   and the instance could refuse the keys precisely to read the request.
 * - **A device that holds no pin** cannot seal (D-14 Q1: a device pins only
 *   from a card). It reads the instance's public keys first: an instance that
 *   serves them holds keys, so the session is closed — the card is needed —
 *   and NOTHING about the route is sent, not the room code a join would carry
 *   nor the token. One that serves none has no sealed routes (D-7), and the
 *   calls go in plaintext, as before phase 2. ⚠️ With no pin the device has
 *   nothing to judge the keys' answer by, so whatever stands in between could
 *   hide them; an instance holding keys still refuses a plaintext call
 *   `sealed_required` (`isSealedRequired`), and the caller says the card is
 *   needed.
 *
 * `sealedOrKeyless` is named so `sealed-routes.test.ts`'s scan reads it as a
 * sealed receiver: its one plaintext case is the device with no pin.
 */
export type HeldAccountSession =
  | {
      readonly kind: 'open';
      readonly sealedOrKeyless: Pick<InstanceHttp, 'origin' | 'call'>;
      readonly token: string;
      /** `true` when the calls are sealed; `false` for the device with no pin. */
      readonly sealed: boolean;
    }
  | {
      readonly kind: 'closed';
      readonly why: 'signed-out' | 'gate' | 'keys' | 'unreachable';
      readonly text: string;
    };

async function accountSessionOf(
  dependencies: SealingDependencies,
  kit: SealingKit,
): Promise<HeldAccountSession> {
  const account = readInstanceAccount(dependencies.storage);
  const held = heldInstanceSession(dependencies.storage, dependencies.send);
  if (account === undefined || held === undefined) {
    return { kind: 'closed', why: 'signed-out', text: DEVICES_UNAVAILABLE_TEXT['signed-out'] };
  }
  if (account.pin === undefined) {
    if (servesKeys(await servedKeysAt(held.http)())) {
      const gate = sealedRouteGate(account, dependencies.loadedFrom);
      return {
        kind: 'closed',
        why: 'gate',
        text: gate.kind === 'open' ? INSTANCE_KEY_TEXT['needs-card'] : gate.text,
      };
    }
    return { kind: 'open', sealedOrKeyless: held.http, token: held.token, sealed: false };
  }
  const session = await sealedSessionOf(dependencies, kit);
  if (session.kind === 'closed') return session;
  return { kind: 'open', sealedOrKeyless: session.sealed, token: session.token, sealed: true };
}

/** {@link HeldAccountSession} for a port that is not the instance port: one clock for its life. */
export function heldAccountSession(
  dependencies: SealingDependencies,
): () => Promise<HeldAccountSession> {
  const kit = sealingKit(dependencies);
  return () => accountSessionOf(dependencies, kit);
}

/**
 * How this device reaches the instance it connected to WITHOUT a session
 * (#910, #1210): for `POST /v1/auth/leave-session`, which ADR 0047 D-7 seals
 * in phase 2 and which a suspended rider calls precisely because their
 * session is refused (`apps/instance` §`SESSIONLESS_PATHS`).
 *
 * - `sealed`: the device holds a pin and the keys verify under it — the call
 *   goes sealed and signed by this device's key, as signing in does.
 *   `instance` makes the calls the way-out session then reaches (#1382: the
 *   statements and their appeal), sealed with that session's token.
 * - `keyless`: the device holds no pin (D-14 Q1), so it cannot seal; the call
 *   goes in plaintext, as a sign-in from it does, and an instance holding
 *   keys refuses it `sealed_required`.
 * - `closed`: the device holds a pin but may not seal now — a copy a website
 *   served (D-11), a new card awaited, keys refused. ⚠️ Nothing is sent: a
 *   device with a pin never falls back to plaintext.
 */
export type SessionlessSealed =
  | {
      readonly kind: 'sealed';
      readonly sealed: InstanceTransport;
      readonly instance: SealedInstance;
    }
  | { readonly kind: 'keyless' }
  | { readonly kind: 'closed'; readonly text: string };

/** {@link SessionlessSealed} for a port that is not the instance port: one clock for its life. */
export function sessionlessSealed(
  dependencies: SealingDependencies,
): () => Promise<SessionlessSealed> {
  const kit = sealingKit(dependencies);
  return async () => {
    const account = readInstanceAccount(dependencies.storage);
    if (account === undefined) {
      return { kind: 'closed', text: DEVICES_UNAVAILABLE_TEXT['signed-out'] };
    }
    if (account.pin === undefined) return { kind: 'keyless' };
    const gate = sealedRouteGate(account, dependencies.loadedFrom);
    if (gate.kind !== 'open') return { kind: 'closed', text: gate.text };
    const judged = await judgeAccount(dependencies.storage, account, dependencies, kit.crypto);
    if (judged.instanceKey === undefined) {
      const text = 'text' in judged.outcome ? judged.outcome.text : INSTANCE_KEY_TEXT.unreachable;
      return { kind: 'closed', text };
    }
    const instance = sealedInstance(
      account.origin,
      {
        instanceKey: judged.instanceKey,
        signingKey: await dependencies.signingKey(),
        primitives: dependencies.primitives ?? webCryptoHpkePrimitives,
        sha256: kit.crypto.sha256,
        clock: kit.clock,
        ...(dependencies.now === undefined ? {} : { now: dependencies.now }),
        hybrid: hybridSealingFor(dependencies, kit, account.origin, judged.hybridKey),
      },
      dependencies.send,
    );
    return { kind: 'sealed', sealed: sealedTransport(instance), instance };
  };
}

/**
 * Whether an answer is an instance's `sealed_required` (#1210): a plaintext
 * call from a device with no pin, to an instance that holds keys.
 */
export function isSealedRequired(answer: { readonly status: number; readonly body: unknown }) {
  return (
    answer.status === 403 &&
    (answer.body as { error?: { code?: unknown } } | null)?.error?.code === 'sealed_required'
  );
}

/**
 * Whether `/v1/instance/keys` answered as an instance holding keys does: an
 * identity key. One with no operator secret answers `unavailable` (D-5).
 */
function servesKeys(body: unknown): boolean {
  return typeof (body as { identityKey?: unknown } | undefined)?.identityKey === 'string';
}

/** `GET /v1/instance/keys` at `http`: its body, or `undefined` when nothing usable answered. */
function servedKeysAt(http: InstanceHttp): ServedKeysReader {
  return async () => {
    try {
      const answer = await http.call('GET', '/v1/instance/keys');
      return answer.status === 200 ? answer.body : undefined;
    } catch {
      return undefined;
    }
  };
}

/**
 * {@link servedKeysAt} for a stored origin: an address this build refuses
 * (`instanceHttp` throws on one an older build stored) reads as no answer,
 * rather than throwing past the screen that asked (#1207).
 */
function servedKeysOf(origin: string, send: InstanceSend | undefined): ServedKeysReader {
  return async () => {
    let http: InstanceHttp;
    try {
      http = instanceHttp(origin, send);
    } catch {
      return undefined;
    }
    return servedKeysAt(http)();
  };
}

/**
 * The account and the token, copied out of `storage` into memory, so a
 * disconnect can forget them and still sign out with them (#1210).
 */
function rememberedSignIn(storage: InstanceStorage): InstanceStorage {
  const kept = new Map<string, string>();
  for (const key of [
    INSTANCE_ACCOUNT_STORAGE_KEY,
    INSTANCE_SESSION_STORAGE_KEY,
    // #3913: the sign-out is sealed under the same mark and probe answer.
    HYBRID_STATE_STORAGE_KEY,
  ]) {
    const value = storage.getItem(key);
    if (value !== null) kept.set(key, value);
  }
  return {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => void kept.set(key, value),
    removeItem: (key) => void kept.delete(key),
    get length() {
      return kept.size;
    },
    key: (index) => [...kept.keys()][index] ?? null,
  };
}

/** The production {@link InstancePort}: `late-ports.ts` builds it, and nothing else in the client. */
export function createInstancePort(dependencies: InstancePortDependencies): InstancePort {
  const { storage } = dependencies;
  const kit = sealingKit(dependencies);
  const { crypto } = kit;
  /**
   * #3753: the codes shown and not yet typed back. The port is built once
   * for the app (`late-ports.ts`), so they outlive the Instance screen; they are
   * in memory only, and never written to `storage`.
   */
  let unkeptCodes: readonly string[] | undefined;
  /** {@link instanceErasures} when `unkeptCodes` were held. */
  let unkeptSinceErasures = instanceErasures;

  /**
   * A sessionless sealed transport to `origin`, signed by this device's key
   * (#1192). The key is asked for at the first request, so after sign-in has
   * made sure the local athlete it belongs to exists. With `signed` false the
   * frame carries no signer and no signature, and the key is never asked for:
   * `recover/email` is that call (ADR 0047 D-8, ADR 0109 D-5).
   */
  const sealedFor = (
    origin: string,
    instanceKey: SealedInstanceKey,
    hybridKey?: SealedInstanceKey,
    signed = true,
  ): InstanceTransport => ({
    post: async (path, body) =>
      sealedTransport(
        sealedInstance(
          origin,
          {
            instanceKey,
            signingKey: signed ? await dependencies.signingKey() : null,
            primitives: dependencies.primitives ?? webCryptoHpkePrimitives,
            sha256: crypto.sha256,
            clock: kit.clock,
            ...(dependencies.now === undefined ? {} : { now: dependencies.now }),
            hybrid: hybridSealingFor(dependencies, kit, origin, hybridKey),
          },
          dependencies.send,
        ),
      ).post(path, body),
  });

  /**
   * {@link checkCard}, and a verified card's mark kept as it is read (#3913,
   * ADR 0109 D-5 source 1): a device that pins from a flagged card holds the
   * mark before it sends anything — registration, link, recovery included.
   */
  const checkedCard = async (...args: Parameters<typeof checkCard>) => {
    const checked = await checkCard(...args);
    if (checked.kind === 'verified' && checked.hybridRequired) {
      writeHybridState(storage, args[1], { hybridRequired: true });
    }
    return checked;
  };

  /** The terms an instance names, and whether this device has marked them read (#909). */
  const termsOf = (
    said: unknown,
    origin: string,
  ): { readonly termsVersion: string | null; readonly termsUnread: boolean } => {
    const termsVersion = typeof said === 'string' && TERMS_VERSION.test(said) ? said : null;
    return {
      termsVersion,
      termsUnread: termsVersion !== null && termsReadFor(storage, origin) !== termsVersion,
    };
  };

  /** What signing in to `origin` needs, over `http`. */
  const signIn = (origin: string, http: InstanceHttp): SignInDependencies => ({
    origin,
    transport: { post: async (path, body) => http.call('POST', path, { body }) },
    storage,
    ensureLocalAthlete: dependencies.ensureLocalAthlete,
    signingKey: dependencies.signingKey,
    ...(dependencies.now === undefined ? {} : { now: dependencies.now }),
  });

  /** The instance and the token this device holds, or `undefined` for neither. */
  const held = (): HeldInstanceSession | undefined =>
    heldInstanceSession(storage, dependencies.send);

  /**
   * Sign in to `address`, with `card` checked first when there is one
   * ({@link InstancePort.connect}); `afterClaim` says the owner has just
   * claimed the instance from this screen (#2823).
   */
  async function connectTo(
    address: string,
    displayName: string,
    card: string | undefined,
    afterClaim: boolean,
    signUp: Partial<SignUpDetails> = {},
  ): Promise<ConnectOutcome> {
    // #2826: a rider invite is the card with an invite code beside it. The
    // card is checked as any card is; the code is sent only sealed, below.
    // An address left blank is the invite's own card's.
    const invite = readCodeWithCard(card ?? '');
    let target = address;
    if (invite !== undefined && address.trim() === '') {
      const parsed = parseInstanceCard(invite.card);
      if (!parsed.ok) return { kind: 'refused', text: cardRefusalText(parsed.problem) };
      target = parsed.card.origin;
    }
    const decision = instanceAddress(target);
    if (decision.kind === 'refused') {
      return { kind: 'refused', text: addressRefusalText(decision.why) };
    }
    const cardText = invite?.card ?? card?.trim() ?? '';
    if (cardText !== '') {
      const parsed = parseInstanceCard(cardText, decision.origin);
      if (!parsed.ok) return { kind: 'refused', text: cardRefusalText(parsed.problem) };
    }
    const typedName = displayName.trim();
    let name: string | undefined;
    if (typedName !== '') {
      const checked = checkDisplayName(typedName);
      if (!checked.ok) return { kind: 'refused', text: CONNECT_REFUSAL_TEXT['bad-name'] };
      name = checked.name;
    }
    // What a `sealed_required` refusal means here (#1192): a copy of the app
    // that may not seal (D-11), or no card, or keys that would not seal.
    let sealedRequired = sealedBuildOffered(dependencies.loadedFrom)
      ? CONNECT_REFUSAL_TEXT.sealed_required
      : WEB_BUILD_TEXT;
    try {
      const http = instanceHttp(decision.origin, dependencies.send);
      // The card is checked BEFORE anything else is sent: a mismatch sends
      // nothing more and keeps nothing (D-6).
      let pin: SignInDependencies['pin'];
      let sealed: InstanceTransport | undefined;
      if (cardText !== '') {
        const checked = await checkedCard(cardText, decision.origin, servedKeysAt(http), crypto);
        if (checked.kind === 'refused') return checked;
        pin = { fingerprint: checked.fingerprint, keyTrust: checked.keyTrust };
        if (checked.instanceKey === undefined) {
          sealedRequired = checked.sealingText ?? sealedRequired;
        } else if (sealedBuildOffered(dependencies.loadedFrom)) {
          sealed = sealedFor(decision.origin, checked.instanceKey, checked.hybridKey);
        }
      }
      // #2826: an instance with a card registers only sealed (ADR 0047 D-7),
      // so an invite that cannot be sealed is not sent at all: in plaintext it
      // would cross the edge, and be refused `sealed_required` anyway.
      if (invite !== undefined && sealed === undefined) {
        return { kind: 'refused', text: sealedRequired };
      }
      // #3509: a sign-up's username and address go only sealed too, for the
      // same reason: in plaintext the edge would read them.
      const signingUp = signUpFields(signUp);
      if (Object.keys(signingUp).length > 0 && sealed === undefined) {
        return { kind: 'refused', text: sealedRequired };
      }
      const signedIn = await signInToInstance(
        {
          ...signIn(decision.origin, http),
          ...(pin === undefined ? {} : { pin }),
          ...(sealed === undefined ? {} : { sealed }),
        },
        {
          ...(name === undefined ? {} : { displayName: name }),
          ...(invite === undefined ? {} : { inviteCode: invite.code }),
          ...signingUp,
        },
      );
      // #3913: what was learnt before the pin was kept is kept with it now.
      keepLearnt(kit, storage);
      keepSession(storage, decision.origin, signedIn);
      return {
        kind: 'connected',
        ...(signedIn.recoveryCodes === undefined ? {} : { recoveryCodes: signedIn.recoveryCodes }),
      };
    } catch (error) {
      // #2823: after a claim, a registration the instance refuses is a claim
      // the owner has not said Yes to yet (ADR 0080 D-3, D-5).
      if (
        afterClaim &&
        error instanceof InstanceSignInError &&
        error.code === 'registration_closed'
      ) {
        return { kind: 'refused', text: CLAIM_REFUSAL_TEXT['not-confirmed'] };
      }
      const refusedInvite = invite === undefined ? undefined : inviteRefusal(error);
      return { kind: 'refused', text: refusedInvite ?? refusalFor(error, sealedRequired) };
    }
  }

  /**
   * One sealed call on the rider's recovery addresses (#3742): a 204 is done,
   * and anything else is the instance's refusal in the rider's words —
   * `codes` first, for a code whose refusal means something else here.
   */
  async function addressCall(
    path: string,
    body: Readonly<Record<string, unknown>>,
    codes: Readonly<Record<string, string>> = {},
  ): Promise<AddressOutcome> {
    const said = RECOVERY_ADDRESS_REFUSAL_TEXT;
    try {
      const session = await sealedSessionOf(dependencies, kit);
      if (session.kind === 'closed') return { kind: 'refused', text: session.text };
      const answer = await session.sealed.call('POST', path, { token: session.token, body });
      if (answer.status === 204) return { kind: 'done' };
      const code = (answer.body as { error?: { code?: unknown } } | null)?.error?.code;
      // Own keys only: an answer naming `constructor` reads no prototype's.
      const own = (table: Readonly<Record<string, string>>): string | undefined =>
        typeof code === 'string' && Object.hasOwn(table, code) ? table[code] : undefined;
      // ⚠️ The code before the status: a wrong code is a 401 too (`code_unknown`),
      // and it is not a sign-in that ended.
      const text =
        own(codes) ?? own(said) ?? (answer.status === 401 ? said['signed-out'] : said['no-answer']);
      return { kind: 'refused', text };
    } catch {
      return { kind: 'refused', text: said['no-answer'] };
    }
  }

  /**
   * What a recovery (#3742) and a sign-in mail (#3908) both do before they send
   * anything: the card read, its address allowed, a copy of the app that may
   * seal, and the card checked against the served keys (D-6) — a card they do
   * not verify under sends nothing more. Throws when the instance does not
   * answer, as the calls after it do.
   */
  async function recoveryChannel(card: string) {
    const cardText = card.trim();
    const parsed = parseInstanceCard(cardText);
    if (!parsed.ok) return { kind: 'refused', text: cardRefusalText(parsed.problem) } as const;
    const decision = instanceAddress(parsed.card.origin);
    if (decision.kind === 'refused') {
      return { kind: 'refused', text: addressRefusalText(decision.why) } as const;
    }
    if (decision.origin !== parsed.card.origin) {
      return { kind: 'refused', text: cardRefusalText('not-a-card') } as const;
    }
    // Recovering is sealed-only (#1194): a copy of the app that may not seal sends nothing.
    if (!sealedBuildOffered(dependencies.loadedFrom)) {
      return { kind: 'refused', text: WEB_BUILD_TEXT } as const;
    }
    const http = instanceHttp(decision.origin, dependencies.send);
    const checked = await checkedCard(cardText, decision.origin, servedKeysAt(http), crypto);
    if (checked.kind === 'refused') return checked;
    if (checked.instanceKey === undefined) {
      return {
        kind: 'refused',
        text: checked.sealingText ?? INSTANCE_KEY_TEXT.unreachable,
      } as const;
    }
    return {
      kind: 'open',
      origin: decision.origin,
      http,
      checked,
      instanceKey: checked.instanceKey,
    } as const;
  }

  return {
    current: async () => {
      const connection = held();
      if (connection === undefined) return { kind: 'not-connected' };
      const { http } = connection;
      try {
        // #1210: who the session is, sealed — or in plaintext for a device
        // with no pin, which an instance holding keys refuses.
        const account = await accountSessionOf(dependencies, kit);
        if (account.kind === 'closed') {
          if (account.why === 'signed-out') return { kind: 'not-connected' };
          // The keys could not be read at all: nothing answered.
          if (account.text === INSTANCE_KEY_TEXT.unreachable) {
            return { kind: 'unreachable', origin: http.origin };
          }
          return { kind: 'unreadable', origin: http.origin, text: account.text };
        }
        const [session, instance, source] = await Promise.all([
          account.sealedOrKeyless.call('GET', '/v1/auth/session', { token: account.token }),
          http.call('GET', '/instance'),
          http.call('GET', '/source'),
        ]);
        if (session.status === 401) return { kind: 'signed-out', origin: http.origin };
        if (isSealedRequired(session)) {
          const gate = sealedRouteGate(readInstanceAccount(storage), dependencies.loadedFrom);
          return {
            kind: 'unreadable',
            origin: http.origin,
            text: gate.kind === 'open' ? INSTANCE_KEY_TEXT['needs-card'] : gate.text,
          };
        }
        const said = (session.body as { displayName?: unknown } | null)?.displayName;
        const displayName = checkDisplayName(typeof said === 'string' ? said : '');
        if (session.status !== 200 || !displayName.ok) {
          return { kind: 'unreachable', origin: http.origin };
        }
        return {
          kind: 'connected',
          origin: http.origin,
          instanceName:
            instance.status === 200
              ? showable(
                  (instance.body as { name?: unknown } | null)?.name,
                  MAXIMUM_SHOWN_INSTANCE_NAME,
                )
              : null,
          displayName: displayName.name,
          sourceUrl:
            source.status === 200 ? httpsUrl((source.body as { url?: unknown } | null)?.url) : null,
          ...termsOf(
            instance.status === 200
              ? (instance.body as { termsVersion?: unknown } | null)?.termsVersion
              : null,
            http.origin,
          ),
        };
      } catch {
        return { kind: 'unreachable', origin: http.origin };
      }
    },

    connect: (address, displayName, card, signUp) =>
      connectTo(address, displayName, card, false, signUp),

    signUpAsks: async (card) => {
      const read = readCodeWithCard(card);
      const parsed = parseInstanceCard(read?.card ?? card.trim());
      if (!parsed.ok) return 'off';
      const decision = instanceAddress(parsed.card.origin);
      if (decision.kind === 'refused') return 'off';
      try {
        const answer = await instanceHttp(decision.origin, dependencies.send).call(
          'GET',
          '/instance',
        );
        const said = (answer.body as { usernames?: unknown } | null)?.usernames;
        return answer.status === 200 && (said === 'on' || said === 'required') ? said : 'off';
      } catch {
        return 'off';
      }
    },

    link: async (offer) => {
      const read = readCodeWithCard(offer);
      if (read === undefined) return { kind: 'refused', text: CONNECT_REFUSAL_TEXT['bad-offer'] };
      const parsed = parseInstanceCard(read.card);
      if (!parsed.ok) return { kind: 'refused', text: cardRefusalText(parsed.problem) };
      const decision = instanceAddress(parsed.card.origin);
      if (decision.kind === 'refused') {
        return { kind: 'refused', text: addressRefusalText(decision.why) };
      }
      if (decision.origin !== parsed.card.origin) {
        return { kind: 'refused', text: CONNECT_REFUSAL_TEXT['bad-offer'] };
      }
      // Linking is sealed-only (#1192): a copy of the app that may not seal sends nothing.
      if (!sealedBuildOffered(dependencies.loadedFrom)) {
        return { kind: 'refused', text: WEB_BUILD_TEXT };
      }
      try {
        const http = instanceHttp(decision.origin, dependencies.send);
        const checked = await checkedCard(read.card, decision.origin, servedKeysAt(http), crypto);
        if (checked.kind === 'refused') return checked;
        if (checked.instanceKey === undefined) {
          return { kind: 'refused', text: checked.sealingText ?? INSTANCE_KEY_TEXT.unreachable };
        }
        const signedIn = await linkThisDevice(
          {
            ...signIn(decision.origin, http),
            pin: { fingerprint: checked.fingerprint, keyTrust: checked.keyTrust },
            sealed: sealedFor(decision.origin, checked.instanceKey, checked.hybridKey),
          },
          read.code,
        );
        // #3913: what was learnt before the pin was kept is kept with it now.
        keepLearnt(kit, storage);
        keepSession(storage, decision.origin, signedIn);
        return { kind: 'connected' };
      } catch (error) {
        return { kind: 'refused', text: refusalFor(error) };
      }
    },

    recover: async (card, code, reset, mailed = false) => {
      // #3908: a code the instance mailed has its own refusals, in the mail's words.
      const said = mailed ? MAILED_RECOVER_REFUSAL_TEXT : RECOVER_REFUSAL_TEXT;
      const typed = typedCode(code);
      if (!typed.ok) return { kind: 'refused', text: said[typed.problem] };
      try {
        const reached = await recoveryChannel(card);
        if (reached.kind === 'refused') return reached;
        const { origin, http, checked } = reached;
        const recovered = await recoverThisDevice(
          {
            ...signIn(origin, http),
            pin: { fingerprint: checked.fingerprint, keyTrust: checked.keyTrust },
            sealed: sealedFor(origin, reached.instanceKey, checked.hybridKey),
          },
          typed.code,
          { reset, mailed },
        );
        // #3913: what was learnt before the pin was kept is kept with it now.
        keepLearnt(kit, storage);
        if (recovered.kind === 'key-added') {
          return {
            kind: 'refused',
            text: said['not-signed-in'],
            ...(recovered.recoveryCodes === undefined
              ? {}
              : { recoveryCodes: recovered.recoveryCodes }),
          };
        }
        const { signedIn } = recovered;
        keepSession(storage, origin, signedIn);
        return {
          kind: 'connected',
          ...(signedIn.recoveryCodes === undefined
            ? {}
            : { recoveryCodes: signedIn.recoveryCodes }),
        };
      } catch (error) {
        if (error instanceof InstanceSignInError) {
          switch (error.code) {
            case 'code_unknown':
            case 'code_used':
            case 'code_expired':
            case 'key_in_use':
              return { kind: 'refused', text: said[error.code] };
            case 'address_unbound':
              // Only a mailed code is checked against its address.
              if (mailed) return { kind: 'refused', text: MAILED_RECOVER_REFUSAL_TEXT[error.code] };
              break;
            default:
              break;
          }
        }
        // #3753: a reset whose answer was lost may still have been made.
        if (reset && error instanceof InstanceUnreachableError) {
          return { kind: 'refused', text: said['no-answer-reset'] };
        }
        return { kind: 'refused', text: refusalFor(error) };
      }
    },

    requestSignInMail: async (card, nameOrAddress) => {
      const said = SIGN_IN_MAIL_REFUSAL_TEXT;
      const who = nameOrAddress.trim();
      if (who === '') return { kind: 'refused', text: said.empty };
      // An address has an `@`; a username never does (3 to 30 of `a-z 0-9 - _`).
      const body = who.includes('@') ? { address: who } : { username: who };
      try {
        const reached = await recoveryChannel(card);
        if (reached.kind === 'refused') return reached;
        // As a recovery does before it sends: a name or address is not sealed
        // to a key this device has not confirmed over a different pin (#1207).
        refuseUnconfirmedPin({
          ...signIn(reached.origin, reached.http),
          pin: { fingerprint: reached.checked.fingerprint, keyTrust: reached.checked.keyTrust },
        });
        // Sealed but unsigned (ADR 0047 D-8): a lookup by name or address binds
        // nothing of this device to the instance, and makes no local athlete.
        const answer = await sealedFor(
          reached.origin,
          reached.instanceKey,
          reached.checked.hybridKey,
          false,
        ).post('/v1/auth/recover/email', body);
        // The same answer whether or not the name or address exists: the
        // instance's, passed on as it is.
        if (answer.status === 204) return { kind: 'asked' };
        const code = (answer.body as { error?: { code?: unknown } } | null)?.error?.code;
        // Own keys only: an answer naming `constructor` reads no prototype's.
        return {
          kind: 'refused',
          text:
            typeof code === 'string' && Object.hasOwn(said, code)
              ? said[code as keyof typeof said]
              : said['no-answer'],
        };
      } catch (error) {
        if (error instanceof InstanceSignInError && error.code === PIN_DIFFERS) {
          return { kind: 'refused', text: CONNECT_REFUSAL_TEXT.pin_differs };
        }
        return { kind: 'refused', text: said['no-answer'] };
      }
    },

    addRecoveryAddress: (address) =>
      addressCall('/v1/auth/recovery-email', { address: address.trim() }),

    confirmRecoveryAddress: async (code) => {
      const typed = typedCode(code);
      if (!typed.ok) return { kind: 'refused', text: RECOVERY_ADDRESS_REFUSAL_TEXT[typed.problem] };
      return addressCall('/v1/auth/recovery-email/confirm', { token: typed.code });
    },

    clearRecoveryAddress: async (address, recoveryCode) => {
      let stepUp: { recoveryCode?: string } = {};
      if (recoveryCode.trim() !== '') {
        const typed = typedCode(recoveryCode);
        if (!typed.ok) return { kind: 'refused', text: RECOVER_REFUSAL_TEXT[typed.problem] };
        stepUp = { recoveryCode: typed.code };
      }
      // A code the rider typed here is one of their recovery codes, so its
      // refusals are the recovery code's, not a mailed code's.
      return addressCall(
        '/v1/auth/recovery-email/clear',
        { address, ...stepUp },
        stepUp.recoveryCode === undefined ? {} : RECOVER_REFUSAL_TEXT,
      );
    },

    recoveryNudgeDismissed: () => {
      const account = readInstanceAccount(storage);
      if (account === undefined) return false;
      try {
        const held = JSON.parse(storage.getItem(RECOVERY_NUDGE_STORAGE_KEY) ?? 'null') as {
          origin?: unknown;
          athleteId?: unknown;
        } | null;
        return held?.origin === account.origin && held.athleteId === account.instanceAthleteId;
      } catch {
        return false;
      }
    },

    unkeptRecoveryCodes: () => {
      // Erase everything clears storage only and does not reload the tab, so
      // this port outlives it: codes for an account this device no longer
      // holds are live on the instance and must not be shown to the next
      // person. Only an erase drops them, not an empty storage: a reset whose
      // sign-in failed holds codes before any account is stored.
      if (unkeptSinceErasures !== instanceErasures) unkeptCodes = undefined;
      return unkeptCodes;
    },

    holdRecoveryCodes: (codes) => {
      unkeptCodes = codes === undefined || codes.length === 0 ? undefined : [...codes];
      unkeptSinceErasures = instanceErasures;
    },

    dismissRecoveryNudge: () => {
      const account = readInstanceAccount(storage);
      if (account === undefined) return;
      storage.setItem(
        RECOVERY_NUDGE_STORAGE_KEY,
        JSON.stringify({ origin: account.origin, athleteId: account.instanceAthleteId }),
      );
    },

    claimOwner: async (line) => {
      // A claim QR is `codeWithCard(card, claimCode)`, the same line as a link
      // or an invite (#2783): the bytes cannot say which, so the owner's box
      // does, and the instance's answer is what makes it a claim.
      const read = readCodeWithCard(line);
      if (read === undefined) {
        const parsed = parseInstanceCard(line.trim());
        return {
          kind: 'refused',
          text: CLAIM_REFUSAL_TEXT[parsed.ok ? 'card-only' : 'not-a-claim'],
        };
      }
      const parsed = parseInstanceCard(read.card);
      if (!parsed.ok) return { kind: 'refused', text: cardRefusalText(parsed.problem) };
      const decision = instanceAddress(parsed.card.origin);
      if (decision.kind === 'refused') {
        return { kind: 'refused', text: addressRefusalText(decision.why) };
      }
      if (decision.origin !== parsed.card.origin) {
        return { kind: 'refused', text: CLAIM_REFUSAL_TEXT['not-a-claim'] };
      }
      // The route is sealed-only (ADR 0080 D-3): a copy of the app that may not seal sends nothing.
      if (!sealedBuildOffered(dependencies.loadedFrom)) {
        return { kind: 'refused', text: WEB_BUILD_TEXT };
      }
      try {
        const http = instanceHttp(decision.origin, dependencies.send);
        // The card first (D-3): a card the served keys do not verify under sends nothing more.
        const checked = await checkedCard(read.card, decision.origin, servedKeysAt(http), crypto);
        if (checked.kind === 'refused') return checked;
        if (checked.instanceKey === undefined) {
          return { kind: 'refused', text: checked.sealingText ?? INSTANCE_KEY_TEXT.unreachable };
        }
        // The key that signs the sealed request is the key the body names, and
        // the one the claim makes the owner's: the local athlete's (#772).
        let publicKey: string;
        try {
          await dependencies.ensureLocalAthlete();
          publicKey = toHex((await dependencies.signingKey()).publicKey);
        } catch {
          // A fault on this device, before anything was sent: the code is not spent.
          return { kind: 'refused', text: CLAIM_REFUSAL_TEXT['this-device'] };
        }
        const answer = await sealedFor(
          decision.origin,
          checked.instanceKey,
          checked.hybridKey,
        ).post('/v1/auth/owner-claim', { publicKey, claimCode: read.code });
        if (
          answer.status === 200 &&
          (answer.body as { claim?: unknown } | null)?.claim === 'pending'
        ) {
          return {
            kind: 'pending',
            comparisonCode: await ownerClaimComparisonCode(crypto.sha256, read.code, publicKey),
            card: read.card,
          };
        }
        const code = (answer.body as { error?: { code?: unknown } } | null)?.error?.code;
        return {
          kind: 'refused',
          text: CLAIM_REFUSAL_TEXT[code === 'rate_limited' ? 'rate_limited' : 'refused'],
        };
      } catch (error) {
        return {
          kind: 'refused',
          text:
            error instanceof InstanceUnreachableError
              ? CLAIM_REFUSAL_TEXT['no-answer']
              : CLAIM_REFUSAL_TEXT.refused,
        };
      }
    },

    signInAsOwner: async (card, displayName = '') => {
      const parsed = parseInstanceCard(card);
      if (!parsed.ok) return { kind: 'refused', text: cardRefusalText(parsed.problem) };
      return connectTo(parsed.card.origin, displayName, card, true);
    },

    keys: async () => {
      const account = readInstanceAccount(storage);
      if (account === undefined) {
        return { kind: 'no-card', text: INSTANCE_KEY_TEXT['needs-card'] };
      }
      return (await judgeAccount(storage, account, dependencies, crypto)).outcome;
    },

    offerCard: async (card) => {
      const account = readInstanceAccount(storage);
      if (account === undefined) {
        return { kind: 'refused', text: DEVICES_UNAVAILABLE_TEXT['signed-out'] };
      }
      const parsed = parseInstanceCard(card, account.origin);
      if (!parsed.ok) return { kind: 'refused', text: cardRefusalText(parsed.problem) };
      const offered = parsed.card.fingerprintText;
      if (account.pin === offered && account.expectedFingerprint === undefined) {
        return { kind: 'pinned' };
      }
      if (account.expectedFingerprint !== undefined && offered !== account.expectedFingerprint) {
        return { kind: 'refused', text: INSTANCE_KEY_TEXT['not-the-endorsed-card'] };
      }
      const checked = await checkedCard(
        card,
        account.origin,
        servedKeysOf(account.origin, dependencies.send),
        crypto,
        account.keyTrust ?? NO_KEY_TRUST,
      );
      if (checked.kind === 'refused') return checked;
      if (account.pin === undefined) {
        writeInstanceAccount(storage, {
          ...account,
          pin: checked.fingerprint,
          keyTrust: checked.keyTrust,
        });
        return { kind: 'pinned' };
      }
      // A card that differs from the pin is never kept here: the rider confirms it.
      return {
        kind: 'confirm',
        text: INSTANCE_KEY_TEXT['confirm-new-card'],
        pinned: account.pin,
        offered,
      };
    },

    confirmCard: async (card) => {
      const account = readInstanceAccount(storage);
      if (account === undefined) {
        return { kind: 'refused', text: DEVICES_UNAVAILABLE_TEXT['signed-out'] };
      }
      const parsed = parseInstanceCard(card, account.origin);
      if (!parsed.ok) return { kind: 'refused', text: cardRefusalText(parsed.problem) };
      if (
        account.expectedFingerprint !== undefined &&
        parsed.card.fingerprintText !== account.expectedFingerprint
      ) {
        return { kind: 'refused', text: INSTANCE_KEY_TEXT['not-the-endorsed-card'] };
      }
      const checked = await checkedCard(
        card,
        account.origin,
        servedKeysOf(account.origin, dependencies.send),
        crypto,
        account.keyTrust ?? NO_KEY_TRUST,
      );
      if (checked.kind === 'refused') return checked;
      writeInstanceAccount(storage, {
        origin: account.origin,
        instanceAthleteId: account.instanceAthleteId,
        pin: checked.fingerprint,
        keyTrust: checked.keyTrust,
      });
      return { kind: 'pinned' };
    },

    probeWaiting: () => {
      const origin = readInstanceAccount(storage)?.origin;
      return origin !== undefined && kit.backoffs.for(origin).waiting
        ? HYBRID_TEXT.waiting
        : undefined;
    },

    probeNow: async () => {
      const session = await sealedSessionOf(dependencies, kit);
      if (session.kind !== 'open') return 'unavailable';
      try {
        return (await session.sealed.probeNow()) ? 'sent' : 'too-soon';
      } catch (error) {
        // Sent, and not answered: the back-off has it, and the notice stays.
        if (error instanceof InstanceUnreachableError) return 'sent';
        throw error;
      }
    },

    linkCode: async () => {
      const account = readInstanceAccount(storage);
      if (held() === undefined || account === undefined) {
        return { kind: 'unavailable', text: LINK_CODE_UNAVAILABLE_TEXT['signed-out'] };
      }
      // ⚠️ The card is composed HERE, from this device's own pin (D-6): never
      // from anything the instance answers below.
      const card = cardFromPin(account, readHybridState(storage, account.origin).hybridRequired);
      if (card === undefined) {
        const gate = sealedRouteGate(account, dependencies.loadedFrom);
        return {
          kind: 'unavailable',
          text: gate.kind === 'open' ? INSTANCE_KEY_TEXT['needs-card'] : gate.text,
        };
      }
      try {
        // Sealed-only (#1192): the code crosses the edge only as ciphertext.
        const session = await sealedSessionOf(dependencies, kit);
        if (session.kind === 'closed') return { kind: 'unavailable', text: session.text };
        const answer = await session.sealed.call('POST', '/v1/auth/link-codes', {
          token: session.token,
          body: {},
        });
        if (answer.status === 401) {
          return { kind: 'unavailable', text: LINK_CODE_UNAVAILABLE_TEXT['signed-out'] };
        }
        const body = answer.body as { linkCode?: unknown; expiresAt?: unknown } | null;
        const linkCode = typeof body?.linkCode === 'string' ? body.linkCode.toLowerCase() : '';
        const expiresAt = body?.expiresAt;
        const offer = codeWithCard(card, linkCode);
        if (
          answer.status !== 200 ||
          readCodeWithCard(offer) === undefined ||
          typeof expiresAt !== 'number'
        ) {
          return { kind: 'unavailable', text: LINK_CODE_UNAVAILABLE_TEXT['no-answer'] };
        }
        return { kind: 'shown', offer, card, linkCode, expiresAt };
      } catch {
        return { kind: 'unavailable', text: LINK_CODE_UNAVAILABLE_TEXT['no-answer'] };
      }
    },

    devices: async () => {
      try {
        // Sealed-only (#1192): the list is read through the route D-9 names.
        const session = await sealedSessionOf(dependencies, kit);
        if (session.kind === 'closed') return { kind: 'unavailable', text: session.text };
        const answer = await session.sealed.call('GET', '/v1/auth/devices', {
          token: session.token,
        });
        if (answer.status === 401) {
          return { kind: 'unavailable', text: DEVICES_UNAVAILABLE_TEXT['signed-out'] };
        }
        const rows = (answer.body as { devices?: unknown } | null)?.devices;
        if (answer.status !== 200 || !Array.isArray(rows)) {
          return { kind: 'unavailable', text: DEVICES_UNAVAILABLE_TEXT['no-answer'] };
        }
        const devices = rows.map(deviceFrom);
        const listedAddresses = (answer.body as { recoveryAddresses?: unknown } | null)
          ?.recoveryAddresses;
        // #3742: an instance before #1194 lists no addresses; it holds none.
        const addresses = Array.isArray(listedAddresses)
          ? listedAddresses.map(recoveryAddressFrom)
          : [];
        if (
          devices.some((device) => device === undefined) ||
          addresses.some((address) => address === undefined)
        ) {
          return { kind: 'unavailable', text: DEVICES_UNAVAILABLE_TEXT['no-answer'] };
        }
        return {
          kind: 'listed',
          devices: devices as InstanceDevice[],
          addresses: addresses as RecoveryAddress[],
        };
      } catch {
        return { kind: 'unavailable', text: DEVICES_UNAVAILABLE_TEXT['no-answer'] };
      }
    },

    accountChanges: async () => {
      const unavailable = ACCOUNT_CHANGES_UNAVAILABLE_TEXT;
      try {
        // Sealed-only (#1193, #1208): a copy that may not seal sends nothing.
        const session = await sealedSessionOf(dependencies, kit);
        if (session.kind === 'closed') return { kind: 'unavailable', text: session.text };
        // #3931, #5119: the instance hands an entry of these kinds only to an
        // app that names them, so an app from before one is never handed it.
        const answer = await session.sealed.call('GET', '/v1/auth/account-changes', {
          token: session.token,
          query: { include: ['username_set', ...BY_THE_OPERATOR] },
        });
        if (answer.status === 401) return { kind: 'unavailable', text: unavailable['signed-out'] };
        const body = answer.body as Record<string, unknown> | null;
        const changes = accountChangesFrom(body?.changes);
        const notices = accountChangesFrom(body?.notices);
        const through = body?.acknowledgedThrough;
        if (
          answer.status !== 200 ||
          changes === undefined ||
          notices === undefined ||
          typeof through !== 'number' ||
          !Number.isSafeInteger(through)
        ) {
          return { kind: 'unavailable', text: unavailable['no-answer'] };
        }
        return { kind: 'read', changes, notices, acknowledgedThrough: through };
      } catch {
        return { kind: 'unavailable', text: unavailable['no-answer'] };
      }
    },

    acknowledgeAccountChanges: async (through) => {
      const unavailable = ACCOUNT_CHANGES_UNAVAILABLE_TEXT;
      if (!Number.isSafeInteger(through) || through < 0) {
        return { kind: 'unavailable', text: unavailable['not-acknowledged'] };
      }
      try {
        const session = await sealedSessionOf(dependencies, kit);
        if (session.kind === 'closed') return { kind: 'unavailable', text: session.text };
        // The instance moves the mark of the session's key, never one named here.
        const answer = await session.sealed.call('POST', '/v1/auth/account-changes/acknowledge', {
          token: session.token,
          body: { through },
        });
        if (answer.status === 401) return { kind: 'unavailable', text: unavailable['signed-out'] };
        const moved = (answer.body as { acknowledgedThrough?: unknown } | null)
          ?.acknowledgedThrough;
        if (answer.status !== 200 || typeof moved !== 'number' || !Number.isSafeInteger(moved)) {
          return { kind: 'unavailable', text: unavailable['not-acknowledged'] };
        }
        return { kind: 'acknowledged', acknowledgedThrough: moved };
      } catch {
        return { kind: 'unavailable', text: unavailable['not-acknowledged'] };
      }
    },

    revokeDevice: async (publicKey) => {
      const unavailable = ACCOUNT_CHANGES_UNAVAILABLE_TEXT;
      // ⚠️ The key is a path segment: anything but 64 hex characters is sent
      // nowhere, so no `..` or `?` can steer the call at another route.
      if (!DEVICE_KEY.test(publicKey))
        return { kind: 'unavailable', text: unavailable['not-revoked'] };
      try {
        const session = await sealedSessionOf(dependencies, kit);
        if (session.kind === 'closed') return { kind: 'unavailable', text: session.text };
        const answer = await session.sealed.call('POST', `/v1/auth/devices/${publicKey}/revoke`, {
          token: session.token,
          body: {},
        });
        if (answer.status === 204) return { kind: 'revoked' };
        if (answer.status === 401) return { kind: 'unavailable', text: unavailable['signed-out'] };
        const code = (answer.body as { error?: { code?: unknown } } | null)?.error?.code;
        return {
          kind: 'unavailable',
          text: code === 'last_device' ? unavailable['last-device'] : unavailable['not-revoked'],
        };
      } catch {
        return { kind: 'unavailable', text: unavailable['not-revoked'] };
      }
    },

    rename: async (displayName) => {
      // The instance's own rule, checked first: a name it would refuse is sent nowhere.
      const checked = checkDisplayName(displayName);
      if (!checked.ok) return { kind: 'refused', text: RENAME_REFUSAL_TEXT['bad-name'] };
      try {
        // Sealed-only (#1210): the name crosses the edge only as ciphertext.
        const session = await sealedSessionOf(dependencies, kit);
        if (session.kind === 'closed') return { kind: 'refused', text: session.text };
        const answer = await session.sealed.call('POST', '/v1/auth/display-name', {
          token: session.token,
          body: { displayName: checked.name },
        });
        if (answer.status === 401) {
          return { kind: 'refused', text: RENAME_REFUSAL_TEXT['signed-out'] };
        }
        const code = (answer.body as { error?: { code?: unknown } } | null)?.error?.code;
        if (code === 'rate_limited') {
          return { kind: 'refused', text: RENAME_REFUSAL_TEXT.rate_limited };
        }
        if (code === 'validation_failed') {
          return { kind: 'refused', text: RENAME_REFUSAL_TEXT['bad-name'] };
        }
        if (answer.status !== 200) {
          return { kind: 'refused', text: RENAME_REFUSAL_TEXT['no-answer'] };
        }
        // A 200 means the instance committed the rename: never tell the rider it
        // was not changed because the echoed name fails this app's rule (version
        // skew). The screen shows what the read-back says, not this value.
        const said = (answer.body as { displayName?: unknown } | null)?.displayName;
        const kept = checkDisplayName(typeof said === 'string' ? said : '');
        return { kind: 'renamed', displayName: kept.ok ? kept.name : checked.name };
      } catch {
        return { kind: 'refused', text: RENAME_REFUSAL_TEXT['no-answer'] };
      }
    },

    markTermsRead: (version) => {
      const origin = readInstanceAccount(storage)?.origin;
      if (origin === undefined || !TERMS_VERSION.test(version)) return;
      storage.setItem(TERMS_READ_STORAGE_KEY, JSON.stringify({ origin, version }));
    },

    disconnect: async () => {
      // What signing out needs, kept in memory: the device forgets first, so a
      // disconnect is complete here whatever the instance does — and whether
      // or not it answers at all.
      const remembered = rememberedSignIn(storage);
      unkeptCodes = undefined;
      storage.removeItem(INSTANCE_SESSION_STORAGE_KEY);
      storage.removeItem(INSTANCE_ACCOUNT_STORAGE_KEY);
      // #1106: what was agreed to is the signed-in rider's, not the next account's.
      for (const key of INSTANCE_AGREEMENT_STORAGE_KEYS) storage.removeItem(key);
      // #3913: and so is what this device knew of the instance's post-quantum
      // key: a disconnect forgets the instance, its address included. The mark
      // comes back from the next card's flag, a verified hybrid statement, or
      // the probe (ADR 0109 D-5).
      storage.removeItem(HYBRID_STATE_STORAGE_KEY);
      // #5219: a review's key names the instance and this device's key.
      for (const key of reviewKeysIn(storage)) storage.removeItem(key);
      try {
        // #1210: signing out is sealed and device-signed, so the token alone
        // ends no session; a device with no pin signs out in plaintext.
        const session = await accountSessionOf({ ...dependencies, storage: remembered }, kit);
        if (session.kind === 'closed') return;
        await session.sealedOrKeyless.call('DELETE', '/v1/auth/session', {
          token: session.token,
        });
      } catch {
        // Best effort: the session ends on the instance when it expires.
      }
    },
  };
}
