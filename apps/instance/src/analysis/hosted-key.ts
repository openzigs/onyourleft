// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The instance's one hosted model key** — #1097, ADR 0046 D-9.
 *
 * The owner's ruling 5 on #1092 *"REPLACES ruling 3's 'single-rider only'"*:
 * *"The instance also hosts group rides and races, so it will have other
 * riders' accounts."* So holding a key never stops another rider registering.
 * The same ruling keeps how a key is held: *"Every key is encrypted at rest,
 * never logged, and never in a backup in clear."*
 *
 * ## Encrypted at rest
 *
 * AES-256-GCM through WebCrypto (`crypto.subtle`, which the core may name:
 * ADR 0037 D-2). The key-encryption key is the operator's secret,
 * `OYL_INSTANCE_SECRET_KEY` — 32 bytes, base64 — imported non-extractable.
 * Every seal draws a FRESH 12-byte nonce, and the store keeps the nonce and
 * the ciphertext (`store/migrations/0014-hosted-model-key.ts`); the plaintext
 * is never a column, so `operator backup`'s `VACUUM INTO` copies ciphertext
 * and nothing else.
 *
 * ⚠️ **The athlete, the URL and the model are the cipher's additional
 * data.** They are stored in clear beside the ciphertext — `model-key status`
 * prints the URL and the model — so somebody able to write the database could
 * otherwise point the held key at a host of their choosing, or at another
 * athlete. Bound in here, an edited row makes the key unreadable rather than
 * sent somewhere new or used for somebody else.
 *
 * ## A key that cannot be read is a state, never a crash
 *
 * A restore onto a box with a different secret, or no secret at all, leaves a
 * row this instance cannot open. {@link hostedKeyState} says so —
 * `unreadable` or `no-secret` — and the instance logs
 * {@link HOSTED_KEY_UNREADABLE} and carries on with its local model, or none.
 *
 * ## Whose analysis it serves: the operator's own, and, on the hosted instance in Share mode, other riders'
 *
 * The key is held FOR the operator — ADR 0046's Q9 ruling, *"the athlete
 * whose device holds `OYL_INSTANCE_OWNER_KEY`, the key that already makes
 * them moderator"* — and `operator model-key set` looks that athlete up. The
 * owner's ruling of 2026-10-09 withdrew D-9's Share mode (*"Operator key is
 * not shared with riders. If it is hosted they need to bring their own
 * key"*), so on any instance it serves the operator's own jobs, as their own
 * key ({@link ownHostedKeyState}); every other rider brings theirs (#1199,
 * `hosted-settings.ts`), sealed the same way.
 *
 * ⚠️ **Since 2026-12-08 (#3512, ADR 0105 D-6), one exception**: on the
 * project's hosted instance only, with Share mode on (`allowance-settings.ts`
 * §`readShareSettings`), a JOB of a rider with no key of their own runs on
 * this key ({@link jobKeyHolder}, {@link jobHostedKeyState}), and only for a
 * job admitted, and so metered, on it (#3513's reservation). A side-camera
 * picture and the test question never do.
 *
 * Every hosted job also needs the athlete's own consent naming the origin
 * (Q10, `source.ts`). The key stays with the athlete it was set for: changing
 * `OYL_INSTANCE_OWNER_KEY` does not move it — the operator clears it and sets
 * it again.
 */

import type { HeldHostedModelKey, SqlStore } from '../store/sql-store.ts';

/** How long the operator's secret is: AES-256. */
export const SECRET_KEY_BYTES = 32;

/** GCM's nonce: 96 bits, as NIST SP 800-38D recommends. */
const IV_BYTES = 12;

/** The longest key accepted. A provider's key is a few hundred characters at most. */
export const MAXIMUM_HOSTED_KEY_LENGTH = 1024;

/** What the instance logs when a held key will not open with its secret. */
export const HOSTED_KEY_UNREADABLE = 'the hosted key cannot be read with this secret';

/** What the instance logs when a key is held and `OYL_INSTANCE_SECRET_KEY` is not set. */
export const HOSTED_KEY_NO_SECRET = 'a hosted key is held and no secret is set to read it';

/** What the cipher binds beside the key: the format, and where the key may go. */
const ADDITIONAL_DATA_PREFIX = 'oyl-hosted-model-key-v1';

/** The operator's secret, as the environment gave it. */
export type SecretKeyText =
  | { readonly kind: 'unset' }
  | { readonly kind: 'malformed' }
  | { readonly kind: 'ok'; readonly bytes: Uint8Array };

/** The sentence an operator reads for a secret that is not 32 bytes of base64. */
export const SECRET_KEY_MALFORMED =
  'OYL_INSTANCE_SECRET_KEY must be 32 bytes, base64: `openssl rand -base64 32` makes one.';

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** `OYL_INSTANCE_SECRET_KEY`: unset, malformed, or its 32 bytes. Never echoes it. */
export function readSecretKey(text: string | undefined): SecretKeyText {
  const trimmed = text?.trim() ?? '';
  if (trimmed === '') return { kind: 'unset' };
  if (trimmed.length % 4 !== 0 || !BASE64.test(trimmed)) return { kind: 'malformed' };
  const binary = atob(trimmed);
  if (binary.length !== SECRET_KEY_BYTES) return { kind: 'malformed' };
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return { kind: 'ok', bytes };
}

/** WebCrypto's key type, named without a DOM library or Node's own types. */
export type SecretKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

/** The secret as a non-extractable AES-GCM key. */
export function importSecretKey(bytes: Uint8Array): Promise<SecretKey> {
  return crypto.subtle.importKey('raw', bytes.slice(), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/**
 * The hosted service's base URL, or why it is refused. **`https:` only**, and
 * — unlike the local model's — NOT held to the local-address rule: it is
 * hosted by definition. No credentials in it, and no fragment.
 */
export function hostedUrlFrom(
  text: string,
): { readonly ok: true; readonly url: URL } | { readonly ok: false; readonly problem: string } {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return { ok: false, problem: '--url is not a URL.' };
  }
  if (url.protocol !== 'https:') return { ok: false, problem: '--url must be https:.' };
  if (url.username !== '' || url.password !== '') {
    return { ok: false, problem: '--url must not carry a user name or a password.' };
  }
  if (url.hash !== '' || url.search !== '') {
    return { ok: false, problem: '--url must not carry a query or a fragment.' };
  }
  return { ok: true, url };
}

/**
 * The key as typed on standard input, or `undefined` when it is not one: one
 * line, with its line ending taken off, no other whitespace or control
 * character, and not longer than {@link MAXIMUM_HOSTED_KEY_LENGTH}.
 */
export function hostedKeyFrom(input: string): string | undefined {
  const key = input.replace(/\r?\n$/, '');
  if (key === '' || key.length > MAXIMUM_HOSTED_KEY_LENGTH) return undefined;
  // Printable ASCII and nothing else: no space, no control character.
  if (!/^[\x21-\x7e]+$/.test(key)) return undefined;
  return key;
}

function additionalData(athleteId: string, url: string, model: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`${ADDITIONAL_DATA_PREFIX}\0${athleteId}\0${url}\0${model}`);
}

/** Seal a key held for `athleteId`, for `url` and `model`, under a fresh nonce. */
export async function sealHostedKey(
  secret: SecretKey,
  held: {
    readonly athleteId: string;
    readonly url: string;
    readonly model: string;
    readonly key: string;
  },
): Promise<{ readonly iv: Uint8Array; readonly ciphertext: Uint8Array }> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: additionalData(held.athleteId, held.url, held.model) },
    secret,
    new TextEncoder().encode(held.key),
  );
  return { iv, ciphertext: new Uint8Array(ciphertext) };
}

/** The key a sealed row holds, or `undefined` when this secret cannot open it. */
export async function openHostedKey(
  secret: SecretKey,
  sealed: Pick<HeldHostedModelKey, 'athleteId' | 'url' | 'model' | 'iv' | 'ciphertext'>,
): Promise<string | undefined> {
  try {
    const plain = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: sealed.iv.slice(),
        additionalData: additionalData(sealed.athleteId, sealed.url, sealed.model),
      },
      secret,
      sealed.ciphertext.slice(),
    );
    return new TextDecoder('utf-8', { fatal: true }).decode(plain);
  } catch {
    return undefined;
  }
}

/** What the instance can do with its hosted key. Only `held` carries the key. */
export type HostedKeyState =
  | { readonly kind: 'none' }
  /** A key is held and there is no secret to open it with. */
  | { readonly kind: 'no-secret'; readonly url: string; readonly model: string }
  /** A key is held and this secret does not open it: {@link HOSTED_KEY_UNREADABLE}. */
  | { readonly kind: 'unreadable'; readonly url: string; readonly model: string }
  | {
      readonly kind: 'held';
      readonly url: string;
      readonly model: string;
      readonly athleteId: string;
      readonly key: string;
      /** What the rider says a turn may spend reasoning (#1268), when they did. */
      readonly reasoningTokens?: number;
      /**
       * The project's key, in Share mode (#4002): set by
       * {@link jobHostedKeyState} alone, for any athlete's job on it, the
       * operator's own included, with that job's id. Absent on every other key.
       */
      readonly shared?: { readonly jobId: string };
      /**
       * The project's key on an instance that meters it (#3513), in Share mode
       * or not: the job holds a reservation that pays for its calls. Set by
       * {@link jobHostedKeyState} alone.
       */
      readonly metered?: true;
    };

/** The held key, opened with `secret` if it can be. Never throws for a key it cannot read. */
export async function hostedKeyState(
  store: Pick<SqlStore, 'getHostedModelKey'>,
  secret: SecretKey | undefined,
): Promise<HostedKeyState> {
  return opened(await store.getHostedModelKey(), secret);
}

/** A sealed row, opened with `secret` if it can be. */
async function opened(
  held: HeldHostedModelKey | undefined,
  secret: SecretKey | undefined,
): Promise<HostedKeyState> {
  if (held === undefined) return { kind: 'none' };
  if (secret === undefined) return { kind: 'no-secret', url: held.url, model: held.model };
  const key = await openHostedKey(secret, held);
  if (key === undefined) return { kind: 'unreadable', url: held.url, model: held.model };
  return {
    kind: 'held',
    url: held.url,
    model: held.model,
    athleteId: held.athleteId,
    key,
    ...(held.reasoningTokens === undefined ? {} : { reasoningTokens: held.reasoningTokens }),
  };
}

/** The longest model name accepted: the operator command's own bound. */
export const MAXIMUM_HOSTED_MODEL_NAME = 200;

/** The model's name, trimmed, or `undefined`: printable characters, no spaces, at most 200. */
export function hostedModelFrom(text: string): string | undefined {
  const model = text.trim();
  if (model === '' || model.length > MAXIMUM_HOSTED_MODEL_NAME) return undefined;
  if (!/^[\x21-\x7e]+$/.test(model)) return undefined;
  return model;
}

/**
 * The ORIGIN a hosted URL or origin names — `https://host[:port]`, as
 * `new URL(…).origin` writes it — or `undefined` when it is not one
 * {@link hostedUrlFrom} accepts. Both sides of a consent check go through this
 * (#1197's review), so a consent given as a full URL, or with a trailing
 * slash, names the same origin as a key whose URL has a path.
 */
export function hostedOriginOf(text: string): string | undefined {
  const url = hostedUrlFrom(text);
  return url.ok ? url.url.origin : undefined;
}

/**
 * Whether `a` and `b` name one hosted origin (#4106): neither a URL
 * {@link hostedOriginOf} refuses ever matches, not even another such.
 */
export function sameHostedOrigin(a: string, b: string): boolean {
  const origin = hostedOriginOf(a);
  return origin !== undefined && origin === hostedOriginOf(b);
}

/**
 * `athleteId`'s OWN hosted key, opened with `secret` if it can be (#1199): the
 * key the rider stored, or else the instance's one key when it is held for
 * THIS athlete — the operator's own key for their own account, which the
 * owner's ruling of 2026-10-09 counts as a rider bringing their own. Never
 * another athlete's key: *"Operator key is not shared with riders."* A rider
 * with no key of their own is `none`, whoever else holds one.
 */
export async function ownHostedKeyState(
  store: Pick<SqlStore, 'getAthleteHostedKey' | 'getHostedModelKey'>,
  secret: SecretKey | undefined,
  athleteId: string,
): Promise<HostedKeyState> {
  const holder = await jobKeyHolder(store, athleteId);
  return opened(holder.on === 'none' ? undefined : holder.row, secret);
}

/**
 * The key a side-camera PICTURE of `athleteId`'s may be shown to (#3513):
 * {@link ownHostedKeyState}'s, except that on an instance that meters the
 * project's key (`metered`), the project's key is never opened for a picture,
 * the operator's own account included. A picture is not admitted or counted
 * against the ceiling, and the privacy pages say the project's key is never
 * used for one, so there it is `none` and only a key the rider stored serves.
 */
export async function pictureHostedKeyState(
  store: Pick<SqlStore, 'getAthleteHostedKey' | 'getHostedModelKey'>,
  secret: SecretKey | undefined,
  athleteId: string,
  metered: boolean,
): Promise<HostedKeyState> {
  const holder = await jobKeyHolder(store, athleteId);
  if (holder.on === 'none' || (metered && holder.on === 'project')) return { kind: 'none' };
  return opened(holder.row, secret);
}

/**
 * Whose key a hosted job of `athleteId`'s would run on, read from the rows
 * and no key opened (#3513): `own`, the key the rider stored; `project`, the
 * operator's one key, which the project pays for — for the operator's own
 * jobs, and, where `shared` (#3512, ADR 0105 D-6.1's Share mode, on the
 * hosted instance only), for any rider with no key of their own; or `none`.
 * The ONE place this is decided: the allowance's admission asks it (is this
 * job metered?), and so does the key a job is run on
 * ({@link ownHostedKeyState}, {@link jobHostedKeyState}), so the two cannot
 * drift apart. The row's `athleteId` stays the key's own athlete, so a reader
 * can tell a shared key from a rider's.
 */
export type JobKeyHolder =
  { readonly on: 'own' | 'project'; readonly row: HeldHostedModelKey } | { readonly on: 'none' };

export async function jobKeyHolder(
  store: Pick<SqlStore, 'getAthleteHostedKey' | 'getHostedModelKey'>,
  athleteId: string,
  shared = false,
): Promise<JobKeyHolder> {
  const own = await store.getAthleteHostedKey(athleteId);
  if (own !== undefined) return { on: 'own', row: own };
  const operators = await store.getHostedModelKey();
  return operators !== undefined && (shared || operators.athleteId === athleteId)
    ? { on: 'project', row: operators }
    : { on: 'none' };
}

/**
 * Whether the rider's hosted consent is for the key and the service a job of theirs would run on
 * now, as {@link jobHostedKeyState} asks before it opens the shared key (#5119): what the owner's
 * page about them says. It reads, and withdraws nothing.
 */
export async function hostedConsentInForce(
  store: Pick<SqlStore, 'getAthleteHostedKey' | 'getHostedModelKey' | 'getHostedConsent'>,
  athleteId: string,
  shared: boolean,
): Promise<boolean> {
  const consent = await store.getHostedConsent(athleteId);
  if (consent === undefined) return false;
  const holder = await jobKeyHolder(store, athleteId, shared);
  if (holder.on === 'none' || !sameHostedOrigin(consent.origin, holder.row.url)) return false;
  return holder.on === 'own' || holder.row.athleteId === athleteId || consent.shared === true;
}

/**
 * Where a job's reservation on the project's key is looked up and, for a job
 * that runs on the rider's own key, released (#3513): the store's lookup and
 * `allowance.ts` §`HostedAllowance.release`.
 */
export interface JobReservations {
  hasHostedAiReservation(athleteId: string, jobId: string): Promise<boolean>;
  release(athleteId: string, jobId: string): Promise<void>;
}

/**
 * A job that would run on the project's key, and was not admitted on it: no
 * reservation (#3513), or, on the shared key, no consent given to it (#3991)
 * or no credit left on it (#4002).
 */
export interface UnadmittedKey {
  readonly kind: 'unadmitted';
}

/**
 * The key a hosted JOB runs on (#3513, #3512): {@link jobKeyHolder}'s, opened,
 * except that the project's key is opened only for a job holding a
 * reservation — admitted, and so counted, on it — on an instance that meters
 * it (`reservations` given), and ALWAYS for another rider's job on the shared
 * key. Anything else is `unadmitted`, and the key is not opened: a job queued
 * on a key the rider then removed, or no job at all (the test question),
 * never runs on the project's key unmetered. Fails closed: no job id is no
 * reservation, and a shared key with nothing to check a reservation in is
 * refused. A job admitted on the project's key that runs on a key the rider
 * stored since then releases its reservation here, so the project's month
 * and the rider's counter carry nothing for a run the project did not pay for.
 *
 * ⚠️ Only the job sources read this. A side-camera picture reads
 * {@link pictureHostedKeyState}, which never names the shared key: the
 * owner's ruling of 2026-10-12 sends a picture only on the rider's own key,
 * and Share mode does not change that.
 */
export async function jobHostedKeyState(
  store: Pick<SqlStore, 'getAthleteHostedKey' | 'getHostedModelKey' | 'getHostedConsent'>,
  secret: SecretKey | undefined,
  athleteId: string,
  jobId: string | undefined,
  reservations: JobReservations | undefined,
  shared = false,
  mayUse?: (jobId: string) => boolean,
): Promise<HostedKeyState | UnadmittedKey> {
  const holder = await jobKeyHolder(store, athleteId, shared);
  if (holder.on === 'none') return { kind: 'none' };
  if (holder.on === 'own' && reservations !== undefined && jobId !== undefined) {
    // Nothing of this job goes on the project's key: no reservation of its is
    // left open (a second release finds none and changes nothing). A release
    // that fails is logged, and the job's own settlement when it ends settles
    // the reservation at zero rather than at the tokens its run reported,
    // which the rider's key paid for (#3991); a restart before then settles
    // it at its worst case, as it does every reservation left open.
    await reservations.release(athleteId, jobId).catch(() => undefined);
  }
  if (
    holder.on === 'project' &&
    (reservations !== undefined || holder.row.athleteId !== athleteId) &&
    (jobId === undefined ||
      reservations === undefined ||
      !(await reservations.hasHostedAiReservation(athleteId, jobId)))
  ) {
    return { kind: 'unadmitted' };
  }
  // #3991 (the Fable review of #3999): checked at use, not only swept. The
  // shared key opens for another rider only on a consent they gave TO it, at
  // its origin. A consent recorded under the own-key words (Share mode off,
  // or a key of their own then) is refused here whatever the start's sweep
  // did, and so is one written after a withdrawal it raced.
  if (holder.on === 'project' && holder.row.athleteId !== athleteId) {
    const consent = await store.getHostedConsent(athleteId);
    if (consent?.shared !== true || !sameHostedOrigin(consent.origin, holder.row.url)) {
      return { kind: 'unadmitted' };
    }
  }
  if (holder.on !== 'project') return opened(holder.row, secret);
  const metered = reservations === undefined ? {} : ({ metered: true } as const);
  if (!shared) {
    const state = await opened(holder.row, secret);
    return state.kind === 'held' ? { ...state, ...metered } : state;
  }
  // #4002: the last thing asked before the shared key is opened, so a job
  // admitted before the key ran out of credit sends nothing after it.
  if (jobId === undefined || mayUse?.(jobId) === false) return { kind: 'unadmitted' };
  const state = await opened(holder.row, secret);
  return state.kind === 'held' ? { ...state, ...metered, shared: { jobId } } : state;
}
