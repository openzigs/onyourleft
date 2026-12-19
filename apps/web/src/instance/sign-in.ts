// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The client half of signing in to an instance with the device key (#772),
 * of adding this device to an athlete another device already signed in as
 * (#773), and of adding it with a recovery code when no device is left (#3742).
 *
 * ## What this module does NOT do: talk to the network
 *
 * It names no `fetch`. It takes an {@link InstanceTransport} and a
 * {@link InstanceAccountStorage}, and #777's `instance-port.ts` §`createInstancePort`
 * supplies the production transport — `instance-transport.ts`, the one module
 * `privacy/no-network.test.ts` permits to call an instance — in the same pull
 * request as #778 changed every promise about what leaves the device. This
 * module is what they wire rather than a second place that sends.
 *
 * ## The order of things
 *
 * 1. **The local athlete exists first.** `ensureLocalAthlete`
 *    (`local-athlete.ts`) writes the athlete row, and the device key is an
 *    athlete's, so the key is only asked for once that row is there (#184's
 *    rule, and #772's criterion).
 * 2. **The device key signs; it never leaves.** The key is ADR 0014's
 *    non-extractable `CryptoKey` behind `@onyourleft/store`'s
 *    `ensureDeviceSigningKey`, and this module holds only its `sign` function.
 *    Linking (#773) signs with THIS device's own key — no key is copied from
 *    another device, and `exportKey` is never called on a private key here.
 * 3. **The statement is `@onyourleft/domain`'s**, so the bytes the browser
 *    signs are the bytes the instance verifies (ADR 0014 D-8).
 * 4. **The instance's athlete id is kept on the device**, beside the origin it
 *    belongs to, and is read back from storage — not from this call's result —
 *    on the next launch.
 */

import {
  AUTH_PURPOSE,
  base32UnpaddedDecode,
  deviceStatementBytes,
  LINK_PURPOSE,
  RECOVER_PURPOSE,
  toHex,
  unixSeconds,
  type DevicePurpose,
  type InstanceKeyTrust,
  type SigningKey,
} from '@onyourleft/domain';

/** One JSON request to an instance: the status and the parsed body. */
export interface InstanceTransport {
  post(
    path: string,
    body: Readonly<Record<string, unknown>>,
  ): Promise<{ readonly status: number; readonly body: unknown }>;
}

/** What this device remembers about the instance it signed in to. */
export interface InstanceAccount {
  readonly origin: string;
  /** The athlete id the INSTANCE gave, which is not the local athlete's. */
  readonly instanceAthleteId: string;
  /**
   * The instance identity key's whole fingerprint, 52 base32 characters, as
   * the card the rider scanned or pasted wrote it (#1190, ADR 0047 D-6) — or
   * absent: a device that signed in with only an address holds no pin and uses
   * no sealed route (D-14 Q1). Changed only by the rider confirming a new card.
   */
  readonly pin?: string;
  /** The highest key serial and its id this device has verified, when it first saw each statement, and each key's newest re-signing (D-5, #1216). */
  readonly keyTrust?: InstanceKeyTrust;
  /**
   * The fingerprint the pinned key ENDORSED for its successor (D-5, D-14 Q8):
   * the app stops sealing and asks for a card carrying exactly this one.
   */
  readonly expectedFingerprint?: string;
}

/** A 52-character base32 fingerprint that decodes to 32 bytes, or `undefined`. */
function fingerprintField(value: unknown): string | undefined {
  return typeof value === 'string' && base32UnpaddedDecode(value, 32) !== undefined
    ? value
    : undefined;
}

const isWholeSeconds = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** The stored trust, or `undefined` when it is not one this build wrote. */
function trustField(value: unknown): InstanceKeyTrust | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { highestSerial, highestKeyId, firstVerified, newestIssued } = value as Record<
    string,
    unknown
  >;
  if (!(highestSerial === null || isWholeSeconds(highestSerial))) return undefined;
  if (!(highestKeyId === null || typeof highestKeyId === 'string')) return undefined;
  if (typeof firstVerified !== 'object' || firstVerified === null) return undefined;
  const seen: Record<string, { at: number; notAfter: number }> = {};
  for (const [id, entry] of Object.entries(firstVerified)) {
    const { at, notAfter } = (entry ?? {}) as Record<string, unknown>;
    if (!isWholeSeconds(at) || !isWholeSeconds(notAfter)) return undefined;
    seen[id] = { at, notAfter };
  }
  const newest: Record<string, { issuedAt: number; notAfter: number }> = {};
  if (newestIssued === undefined) {
    // Trust a build before #1216 wrote: every statement it verified is still
    // in `firstVerified`, named `keyId@issuedAt`, so the newest of each key is
    // read back from there rather than forgotten.
    for (const [id, entry] of Object.entries(seen)) {
      const at = id.lastIndexOf('@');
      const keyId = id.slice(0, at);
      const issuedAt = Number(id.slice(at + 1));
      if (at <= 0 || !isWholeSeconds(issuedAt)) return undefined;
      const held = newest[keyId];
      if (held === undefined || issuedAt > held.issuedAt) {
        newest[keyId] = { issuedAt, notAfter: entry.notAfter };
      }
    }
  } else {
    if (typeof newestIssued !== 'object' || newestIssued === null) return undefined;
    for (const [keyId, entry] of Object.entries(newestIssued)) {
      const { issuedAt, notAfter } = (entry ?? {}) as Record<string, unknown>;
      if (!isWholeSeconds(issuedAt) || !isWholeSeconds(notAfter)) return undefined;
      newest[keyId] = { issuedAt, notAfter };
    }
  }
  return { highestSerial, highestKeyId, firstVerified: seen, newestIssued: newest };
}

/** Keep `account` on this device, in place of whatever was kept before. */
export function writeInstanceAccount(
  storage: InstanceAccountStorage,
  account: InstanceAccount,
): void {
  storage.setItem(INSTANCE_ACCOUNT_STORAGE_KEY, JSON.stringify(account));
}

/** What this module needs of `localStorage`. */
export interface InstanceAccountStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The one key the account is kept under. */
export const INSTANCE_ACCOUNT_STORAGE_KEY = 'oyl.instance.account.v1';

/** The account this device signed in with, or `undefined` — never a guess. */
export function readInstanceAccount(storage: InstanceAccountStorage): InstanceAccount | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage.getItem(INSTANCE_ACCOUNT_STORAGE_KEY) ?? 'null');
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null) return undefined;
  const { origin, instanceAthleteId, pin, keyTrust, expectedFingerprint } = parsed as Record<
    string,
    unknown
  >;
  if (typeof origin !== 'string' || typeof instanceAthleteId !== 'string') return undefined;
  const heldPin = fingerprintField(pin);
  const trust = trustField(keyTrust);
  const expected = fingerprintField(expectedFingerprint);
  return {
    origin,
    instanceAthleteId,
    ...(heldPin === undefined ? {} : { pin: heldPin }),
    ...(heldPin === undefined || trust === undefined ? {} : { keyTrust: trust }),
    ...(heldPin === undefined || expected === undefined ? {} : { expectedFingerprint: expected }),
  };
}

/** Why signing in did not work: the instance's own error code, or a transport failure. */
export class InstanceSignInError extends Error {
  override readonly name = 'InstanceSignInError';
  constructor(
    readonly code: string,
    /**
     * The first field a `validation_failed` names (#2826): an invite-only
     * instance refuses a new key with no invite as `inviteCode`, which is not
     * a bad name. Only the field's name — never what was sent in it.
     */
    readonly field?: string,
  ) {
    super(`The instance refused: ${code}.`);
  }
}

export interface SignInDependencies {
  /** The instance's origin, exactly as the instance states it. */
  readonly origin: string;
  /**
   * Plaintext: the challenge; and signing in from a device with no card,
   * which only an instance with no keys answers (#1210).
   */
  readonly transport: InstanceTransport;
  /**
   * SEALED to the instance's key and signed by this device's (#1192, #1210,
   * ADR 0047 D-7): signing in — a key the instance holds as well as a new one
   * — and linking go here and nowhere else. Absent — no card, or a copy of the
   * app loaded from a website (D-11) — an instance holding keys refuses the
   * sign-in `sealed_required`, and a link is not attempted.
   */
  readonly sealed?: InstanceTransport;
  readonly storage: InstanceAccountStorage;
  /** Makes sure the local athlete row exists — `ensureLocalAthlete`, bound. */
  readonly ensureLocalAthlete: () => Promise<unknown>;
  /** This device's signing key — `ensureDeviceSigningKey`, bound. Asked for only after the athlete. */
  readonly signingKey: () => Promise<SigningKey>;
  /** Unix milliseconds. */
  readonly now?: () => number;
  /**
   * The pin to keep with the account, from a card this sign-in was verified
   * against (#1190). Without it a same-origin pin already held is kept; a new
   * origin's account holds none. ⚠️ It never REPLACES a different pin held for
   * the same origin (#1207): that is refused `pin_differs` before anything is
   * sent, because only the rider confirming a new card replaces a pin (D-6).
   */
  readonly pin?: { readonly fingerprint: string; readonly keyTrust: InstanceKeyTrust };
}

export interface SignedIn {
  readonly sessionToken: string;
  /**
   * When the instance said the session ends, Unix seconds on the instance's
   * clock (#4514), or absent when it named no time this build can read.
   */
  readonly expiresAt?: number;
  readonly instanceAthleteId: string;
  readonly registered: boolean;
  /** Only on the sign-in that registered: the rider must be shown these once. */
  readonly recoveryCodes?: readonly string[];
}

const codeOf = (body: unknown): string => {
  const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === 'string' ? code : 'unknown';
};

const fieldOf = (body: unknown): string | undefined => {
  const fields = (body as { error?: { fields?: unknown } } | null)?.error?.fields;
  const field = Array.isArray(fields)
    ? (fields[0] as { field?: unknown } | null)?.field
    : undefined;
  return typeof field === 'string' ? field : undefined;
};

/** A challenge from the instance, signed for `purpose` by this device's key. */
async function signedStatement(
  dependencies: Pick<SignInDependencies, 'transport' | 'origin' | 'now'>,
  key: SigningKey,
  purpose: DevicePurpose,
): Promise<Record<string, string | number>> {
  const publicKey = toHex(key.publicKey);
  const challenge = await dependencies.transport.post('/v1/auth/challenge', { publicKey });
  const nonce = (challenge.body as { nonce?: unknown } | null)?.nonce;
  if (challenge.status !== 200 || typeof nonce !== 'string') {
    throw new InstanceSignInError(codeOf(challenge.body));
  }
  const now = dependencies.now ?? (() => Date.now());
  const statement = {
    purpose,
    instanceOrigin: dependencies.origin,
    nonce,
    publicKey,
    issuedAt: unixSeconds(Math.floor(now() / 1000)),
  };
  return { ...statement, signature: toHex(await key.sign(deviceStatementBytes(statement))) };
}

/** The code {@link refuseUnconfirmedPin} refuses with. Not an instance's: the device's own. */
export const PIN_DIFFERS = 'pin_differs';

/**
 * Refuse a sign-in or a link whose card would replace a DIFFERENT pin this
 * device holds for the same origin (#1207, ADR 0047 D-6): the confirm-new-card
 * step is the only way a pin changes. Checked before anything is sent.
 */
export function refuseUnconfirmedPin(dependencies: SignInDependencies): void {
  const offered = dependencies.pin?.fingerprint;
  if (offered === undefined) return;
  const held = readInstanceAccount(dependencies.storage);
  if (held?.origin === dependencies.origin && held.pin !== undefined && held.pin !== offered) {
    throw new InstanceSignInError(PIN_DIFFERS);
  }
}

/**
 * Sign this device in to an instance, registering it there if the instance
 * has never seen its key. `registration.inviteCode` is a rider invite (#2826):
 * an invite-only instance spends it on the registration, and an instance that
 * already knows the key ignores it. ⚠️ The caller sends one only through
 * `dependencies.sealed`, as `instance-port.ts` §`connectTo` does.
 */
export async function signInToInstance(
  dependencies: SignInDependencies,
  registration: {
    readonly displayName?: string;
    readonly inviteCode?: string;
    /** #3509: the sign-up an instance that takes usernames asks for. */
    readonly username?: string;
    readonly recoveryEmail?: string;
    readonly confirmsAdult?: boolean;
    readonly consentsToHealthData?: boolean;
    /** #3515: which wording of that consent the rider was shown. */
    readonly healthDataConsentVersion?: string;
  } = {},
): Promise<SignedIn> {
  refuseUnconfirmedPin(dependencies);
  await dependencies.ensureLocalAthlete();
  const key = await dependencies.signingKey();
  const statement = await signedStatement(dependencies, key, AUTH_PURPOSE);
  // Sealed whenever this device can seal, so the session token and a
  // registration's recovery codes cross the edge only as ciphertext. In
  // plaintext only an instance with no keys signs anybody in (ADR 0047 D-7
  // phase 2, #1210): one holding keys refuses it `sealed_required`.
  const sealedOrKeyless = dependencies.sealed ?? dependencies.transport;
  const answer = await sealedOrKeyless.post('/v1/auth/session', {
    ...statement,
    ...(registration.displayName === undefined ? {} : { displayName: registration.displayName }),
    ...(registration.inviteCode === undefined ? {} : { inviteCode: registration.inviteCode }),
    ...(registration.username === undefined ? {} : { username: registration.username }),
    ...(registration.recoveryEmail === undefined
      ? {}
      : { recoveryEmail: registration.recoveryEmail }),
    ...(registration.confirmsAdult === undefined
      ? {}
      : { confirmsAdult: registration.confirmsAdult }),
    ...(registration.consentsToHealthData === undefined
      ? {}
      : { consentsToHealthData: registration.consentsToHealthData }),
    ...(registration.healthDataConsentVersion === undefined
      ? {}
      : { healthDataConsentVersion: registration.healthDataConsentVersion }),
  });
  const body = answer.body as Partial<Record<string, unknown>> | null;
  if (
    answer.status !== 200 ||
    typeof body?.sessionToken !== 'string' ||
    typeof body.athleteId !== 'string'
  ) {
    throw new InstanceSignInError(codeOf(answer.body), fieldOf(answer.body));
  }
  const held = readInstanceAccount(dependencies.storage);
  const kept =
    dependencies.pin !== undefined
      ? { pin: dependencies.pin.fingerprint, keyTrust: dependencies.pin.keyTrust }
      : held?.origin === dependencies.origin && held.pin !== undefined
        ? {
            pin: held.pin,
            ...(held.keyTrust === undefined ? {} : { keyTrust: held.keyTrust }),
            ...(held.expectedFingerprint === undefined
              ? {}
              : { expectedFingerprint: held.expectedFingerprint }),
          }
        : {};
  writeInstanceAccount(dependencies.storage, {
    origin: dependencies.origin,
    instanceAthleteId: body.athleteId,
    ...kept,
  });
  return {
    sessionToken: body.sessionToken,
    ...expiryOf(body),
    instanceAthleteId: body.athleteId,
    registered: body.registered === true,
    ...(Array.isArray(body.recoveryCodes)
      ? { recoveryCodes: body.recoveryCodes.filter((code) => typeof code === 'string') }
      : {}),
  };
}

/** The `expiresAt` an answer names, when it is whole seconds (#4514). */
function expiryOf(body: Partial<Record<string, unknown>>): { readonly expiresAt?: number } {
  return isWholeSeconds(body.expiresAt) ? { expiresAt: body.expiresAt } : {};
}

/** What renewing a sign-in needs: no athlete is made and no pin is given (#4514). */
export type RenewDependencies = Pick<
  SignInDependencies,
  'origin' | 'transport' | 'storage' | 'signingKey' | 'now'
> & { readonly sealed: InstanceTransport };

/**
 * Sign this device in AGAIN to the instance it holds an account on (#4514),
 * when the session it held has lapsed: the challenge and the signed
 * `oyl-auth-v1` statement {@link signInToInstance} sends, sealed, and
 * `renew: true` — which carries nothing about the rider — so that a key the
 * instance no longer holds (the account deleted) registers nobody and is
 * refused. Nothing else is sent: no name, no invite, no sign-up field.
 *
 * Throws {@link InstanceSignInError} with the instance's code when it refuses
 * (`key_revoked`, `account_suspended`, `unauthenticated`), and
 * `unauthenticated` when it answers another athlete than the one this device
 * holds — an older instance, which does not read `renew`, registering the key
 * again. Writes nothing: the caller keeps the token it answers.
 */
export async function renewSession(
  dependencies: RenewDependencies,
): Promise<{ readonly sessionToken: string; readonly expiresAt?: number }> {
  const held = readInstanceAccount(dependencies.storage);
  if (held?.origin !== dependencies.origin) throw new InstanceSignInError('unauthenticated');
  const key = await dependencies.signingKey();
  const statement = await signedStatement(dependencies, key, AUTH_PURPOSE);
  const answer = await dependencies.sealed.post('/v1/auth/session', { ...statement, renew: true });
  const body = answer.body as Partial<Record<string, unknown>> | null;
  if (answer.status !== 200 || typeof body?.sessionToken !== 'string') {
    throw new InstanceSignInError(codeOf(answer.body));
  }
  if (body.athleteId !== held.instanceAthleteId) throw new InstanceSignInError('unauthenticated');
  return { sessionToken: body.sessionToken, ...expiryOf(body) };
}

/**
 * A SUSPENDED rider's way-out session (#898, #910): signed with this device's
 * key as a sign-in is, and good for an hour on exactly the routes that admit
 * it — the account export, the deletion and the rider's own statements of
 * reasons. Sealed through `dependencies.sealed` when the device can seal, as
 * signing in is (ADR 0047 D-7 phase 2, #1210); the challenge stays plaintext.
 * Answers the session token; throws
 * {@link InstanceSignInError} with the instance's code — `not_suspended` for an
 * account that may simply sign in.
 */
export async function openLeaveSession(dependencies: SignInDependencies): Promise<string> {
  await dependencies.ensureLocalAthlete();
  const key = await dependencies.signingKey();
  const statement = await signedStatement(dependencies, key, AUTH_PURPOSE);
  // Sealed whenever this device can seal (ADR 0047 D-7 phase 2, #1210), as a
  // sign-in is: in plaintext only an instance with no keys answers it.
  const sealedOrKeyless = dependencies.sealed ?? dependencies.transport;
  const answer = await sealedOrKeyless.post('/v1/auth/leave-session', statement);
  const token = (answer.body as { sessionToken?: unknown } | null)?.sessionToken;
  if (answer.status !== 200 || typeof token !== 'string') {
    throw new InstanceSignInError(codeOf(answer.body));
  }
  return token;
}

/**
 * Add THIS device to the athlete whose other device showed `linkCode` (#773),
 * then sign in. The key that signs is this device's own; nothing is copied.
 */
export async function linkThisDevice(
  dependencies: SignInDependencies & { readonly sealed: InstanceTransport },
  linkCode: string,
): Promise<SignedIn> {
  refuseUnconfirmedPin(dependencies);
  await dependencies.ensureLocalAthlete();
  const key = await dependencies.signingKey();
  const statement = await signedStatement(dependencies, key, LINK_PURPOSE);
  // Sealed-only (#1192): the code crosses the edge only as ciphertext.
  const answer = await dependencies.sealed.post('/v1/auth/link', { ...statement, linkCode });
  if (answer.status !== 200) throw new InstanceSignInError(codeOf(answer.body));
  return signInToInstance(dependencies);
}

/**
 * What a recovery that added this device's key came to (#3742): signed in, or
 * — the key added but the sign-in after it refused — the error, with the new
 * codes a reset answered all the same, so they are never lost to a sign-in
 * that failed after the instance had already replaced the old ones.
 */
export type Recovered =
  | { readonly kind: 'signed-in'; readonly signedIn: SignedIn }
  | {
      readonly kind: 'key-added';
      readonly error: unknown;
      readonly recoveryCodes?: readonly string[];
    };

/**
 * Add THIS device's key to the athlete whose recovery code the rider typed
 * (#3742, `POST /v1/auth/recover`) — or whose established address the
 * instance mailed a code to (#3908) — then sign in as that athlete. Signed with
 * this device's own key for `oyl-recover-v1`, and sealed-only: the code
 * crosses the edge only as ciphertext. With `reset`, the instance replaces the
 * recovery codes and answers the new ones once, here — they are carried on
 * the result whether or not the sign-in after it worked. Throws
 * {@link InstanceSignInError} with the instance's code when nothing was added.
 */
export async function recoverThisDevice(
  dependencies: SignInDependencies & { readonly sealed: InstanceTransport },
  code: string,
  options: {
    readonly reset: boolean;
    /** #3908: `code` is one the instance mailed, sent as `emailToken`. */
    readonly mailed?: boolean;
  },
): Promise<Recovered> {
  refuseUnconfirmedPin(dependencies);
  await dependencies.ensureLocalAthlete();
  const key = await dependencies.signingKey();
  const statement = await signedStatement(dependencies, key, RECOVER_PURPOSE);
  const answer = await dependencies.sealed.post('/v1/auth/recover', {
    ...statement,
    ...(options.mailed === true ? { emailToken: code } : { recoveryCode: code }),
    ...(options.reset ? { reset: true } : {}),
  });
  if (answer.status !== 200) throw new InstanceSignInError(codeOf(answer.body));
  const said = (answer.body as { recoveryCodes?: unknown } | null)?.recoveryCodes;
  const recoveryCodes = Array.isArray(said)
    ? said.filter((code): code is string => typeof code === 'string')
    : undefined;
  try {
    const signedIn = await signInToInstance(dependencies);
    return {
      kind: 'signed-in',
      signedIn: recoveryCodes === undefined ? signedIn : { ...signedIn, recoveryCodes },
    };
  } catch (error) {
    return { kind: 'key-added', error, ...(recoveryCodes === undefined ? {} : { recoveryCodes }) };
  }
}
