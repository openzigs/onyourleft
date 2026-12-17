// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A rider's own hosted model key, and their own hosted consent** — #1199,
 * ADR 0046 D-9 as the owner ruled it on 2026-10-09.
 *
 * *"Operator key is not shared with riders. If it is hosted they need to
 * bring their own key."* D-9's Share mode is withdrawn, so there is no
 * operator's switch and no shared key: a hosted job runs on the athlete's own
 * key (`hosted-key.ts` §`ownHostedKeyState`), and only while their own
 * consent names the origin that key goes to (Q10, `source.ts`).
 *
 * ## What this holds
 *
 * - **The key**: sealed under `OYL_INSTANCE_SECRET_KEY` exactly as the
 *   operator's one key is (`hosted-key.ts` §`sealHostedKey`, the athlete, the
 *   URL and the model bound in), one an athlete, never read back to anybody:
 *   {@link HostedStatus} carries the URL and the model and never the key.
 *   With no secret there is nothing to seal it under, so it is refused
 *   `unavailable` before it is read, and never stored in clear.
 * - **The consent**: the ORIGIN it names (`hosted-key.ts` §`hostedOriginOf`)
 *   and when. A key stored at ANOTHER origin withdraws it, in the store's
 *   own transaction (`sql-store.ts` §`putAthleteHostedKey`), with the masking
 *   list (#4213); a key rotated at the same origin keeps both, unless the
 *   consent was given to the shared key (#4032), which goes with its list.
 * - **Not the masking list**, which is a sync item (`hosted.ts`
 *   §`MASKING_ITEM_KEY`) — but it goes with these. The owner's ruling of
 *   2026-10-26 on #1104 (B1-a, C-9): withdrawing the consent, or removing the
 *   key, **deletes** it, and so does a key at another origin, because that
 *   withdraws the consent, and so does a consent its use refuses, withdrawn
 *   where it is read (#4156). It is tombstoned as a sync delete is: in the
 *   same store transaction where the consent is withdrawn (a key at another
 *   origin, a consent refused where it is read: #4213; the rider's own
 *   withdrawal: #4277), so a consent and list the rider sends meanwhile are
 *   never split; else AFTER the key is gone, and a request that failed in
 *   between tombstones it when it is sent again. Either way no hosted job can
 *   run without the consent, so nothing is sent unmasked. The app sends it
 *   again when the rider next agrees.
 *
 * ⚠️ **Every route that reaches this is sealed-only** (ADR 0047 D-7, D-13;
 * `sealed/phase-one.ts`): a pasted key is accepted from anywhere, but only
 * sealed to the instance's key and signed by a device key, so no plaintext
 * key route exists and ADR 0046's home-network-only rule (Q11) is not built.
 * The device pads a request that carries a key (`pastedKey`, D-9's 1 KiB).
 *
 * The wording a rider reads — the consent itself, and that the operator
 * could technically read a key they bring (ruling 5) — is the app's and
 * #1104's; nothing here is a sentence a rider is shown.
 */

import type { Caller } from '../auth/identity.ts';
import type { ErrorCode, FieldProblem } from '../errors.ts';
import type { HostedConsentKind, SqlStore } from '../store/sql-store.ts';
import { isReasoningTokens, MAXIMUM_REASONING_TOKENS } from './model-turn.ts';
import type { RateLimit, RateLimiters } from '../auth/rate-limit.ts';
import { askHostedTestQuestion, type HostedTestOutcome } from './hosted-test.ts';
import type { SourceOptions } from './source.ts';
import type { AllowanceStatus, HostedAllowance } from './allowance.ts';
import {
  hostedKeyFrom,
  hostedModelFrom,
  hostedOriginOf,
  hostedUrlFrom,
  sameHostedOrigin,
  sealHostedKey,
  type SecretKey,
} from './hosted-key.ts';
import { MASKING_ITEM_KEY } from './masking-item.ts';

/**
 * What the instance says when it has no `OYL_INSTANCE_SECRET_KEY` to seal a
 * key under. Fixed: it names no key, URL or model.
 */
export const HOSTED_KEY_NEEDS_SECRET =
  'This instance cannot hold a hosted model key: its operator has not set OYL_INSTANCE_SECRET_KEY. Nothing was stored.';

/** What a rider may read back of their own hosted settings. Never the key. */
export interface HostedStatus {
  readonly key: {
    /** The key's URL; for `instance-shared`, its ORIGIN only: what the consent names. */
    readonly url: string;
    readonly model: string;
    /** Unix seconds; `0` for `instance-shared`, whose history is the operator's. */
    readonly setAt: number;
    /** What you said a turn may spend reasoning (#1268), or null: the agent finds out. */
    readonly reasoningTokens: number | null;
    /**
     * `app` for a key the rider stored themselves; `operator-command` for the
     * operator's one key (`operator model-key set`) on the operator's own
     * account, cleared only by that command; `instance-shared` for that key
     * as another rider reads it in Share mode (#3512).
     */
    readonly setBy: 'app' | 'operator-command' | 'instance-shared';
  } | null;
  readonly consent: {
    readonly origin: string;
    /** Unix seconds. */
    readonly recordedAt: number;
  } | null;
  /**
   * Which sources this instance offers YOU now (#2609), so the app can say
   * why a job would be refused: `local` is a local model configured and
   * offered to you (for anybody but the operator, the operator's switch for
   * other riders is on), `hosted` that the operator offers hosted at all —
   * your own key and consent are still needed.
   */
  readonly offered: { readonly local: boolean; readonly hosted: boolean };
  /**
   * What you have left of the hosted allowance on this instance's own key
   * (#3513, `allowance.ts` §`AllowanceStatus`), or `null` where the
   * instance meters nothing or your jobs do not run on its own key. A key of
   * your own is never metered.
   */
  readonly allowance: AllowanceStatus | null;
}

export type HostedOutcome =
  | { readonly ok: true; readonly value: HostedStatus }
  | {
      readonly ok: false;
      readonly code: ErrorCode;
      readonly fields?: readonly FieldProblem[];
      /** A fixed sentence in place of the code's own ({@link HOSTED_KEY_NEEDS_SECRET}). */
      readonly message?: string;
    };

export interface HostedSettings {
  status(caller: Caller): Promise<HostedStatus>;
  /** Store the caller's own key: `{ url, model, key }`, and optionally `reasoningTokens` (#1268). */
  setKey(caller: Caller, body: Readonly<Record<string, unknown>>): Promise<HostedOutcome>;
  /** Clear the key the caller stored, scrubbed. Never the operator's one key. */
  clearKey(caller: Caller): Promise<HostedStatus>;
  /**
   * Record the caller's consent naming an endpoint: `{ endpoint }`, and
   * optionally `key`, the kind of key the app showed (#4250). A consent for
   * another kind of key than the instance would record it as given to is not
   * recorded: the answer is the settings as they stand, for the app to show
   * the rider again.
   */
  recordConsent(caller: Caller, body: Readonly<Record<string, unknown>>): Promise<HostedOutcome>;
  /** Withdraw the caller's consent. */
  withdrawConsent(caller: Caller): Promise<HostedStatus>;
  /**
   * Send the caller's hosted service one test question carrying none of their
   * data (#1251, `hosted-test.ts`), through the gate a hosted job goes
   * through. `not-ready`, with nothing sent, wherever a job would be refused.
   * `undefined`, with nothing sent, when the caller is over
   * {@link DEFAULT_HOSTED_TESTS} or already has a test in flight: the address
   * is the rider's to choose, so the test carries a job's kind of limit.
   * `not-offered`, with nothing read or sent, while the operator offers no
   * hosted source (#2609): the route answers `hosted_unavailable`.
   * `signal` ends the request to the service when the caller goes away, and
   * {@link HostedSettings.stop} ends every one.
   */
  testQuestion(
    caller: Caller,
    signal?: AbortSignal,
  ): Promise<HostedTestOutcome | 'not-offered' | undefined>;
  /**
   * The instance is stopping (#1796): every test question out now is aborted
   * at once, rather than left for its 30 s bound (`hosted-test.ts`
   * §`HOSTED_TEST_MILLISECONDS`), and any asked after it is `not-ready` with
   * nothing sent.
   */
  stop(): void;
}

/**
 * How often one rider may send the test question: 6 in 10 minutes, one at a
 * time. A rider-chosen address is called from the operator's network, so the
 * test is bounded as a job is (`DEFAULT_ANALYSIS_STARTS`).
 *
 * ## Provenance — the author's choice, not a measurement
 *
 * #1796 asked again, and it stays a choice: there is nothing yet to measure it
 * against — no rider has used the test, and the instance counts no test
 * question in `/metrics`. What bounds the cost is not this number: each test
 * is one request of `hosted-test.ts` §`HOSTED_TEST_ANSWER_TOKENS` tokens on the rider's
 * OWN key, to the address they chose, one at a time, and at most 30 s long.
 * Six in ten minutes is room for a rider fixing a key or a model's name by
 * trial, and little enough that a session cannot use the instance to call an
 * address over and over.
 */
export const DEFAULT_HOSTED_TESTS: RateLimit = { limit: 6, windowMs: 10 * 60 * 1000 };

export interface HostedSettingsOptions {
  /** The test question's per-rider limit; {@link DEFAULT_HOSTED_TESTS} when absent. */
  readonly tests?: RateLimit;
  /**
   * The set this makes its limiters in, which the caller sweeps (#4469): a
   * limiter's athlete ids go when its window ends, not on its next use.
   */
  readonly limiters: RateLimiters;
  readonly store: Pick<
    SqlStore,
    | 'putAthleteHostedKey'
    | 'getAthleteHostedKey'
    | 'clearAthleteHostedKey'
    | 'getHostedModelKey'
    | 'putHostedConsent'
    | 'getHostedConsent'
    | 'clearHostedConsent'
    | 'withdrawRefusedConsent'
    | 'deleteSyncItem'
  >;
  /** The instance's secret, or `undefined` when it has none. */
  readonly secret: () => Promise<SecretKey | undefined>;
  /** Unix milliseconds. */
  readonly now: () => number;
  /**
   * What a hosted job's model is chosen from (`source.ts`): the SAME object the
   * job engine is handed, so the test question passes the gate a job does.
   * Absent, every test question is `not-ready` and nothing is sent.
   */
  readonly sources?: SourceOptions;
  /**
   * The operator's one key is offered to other riders (#3512, ADR 0105
   * D-6.1, the hosted instance only): a rider with no key of their own reads
   * its URL and model as `instance-shared`, to agree to the service by name.
   */
  readonly sharedKey?: boolean;
  /** The hosted allowance (#3513); absent, {@link HostedStatus.allowance} is `null`. */
  readonly allowance?: Pick<HostedAllowance, 'status'>;
}

/**
 * How many times storing a key reads the rider's rows before it gives up on
 * withdrawing a consent it hides (#4213): each read that ends in a withdrawal
 * answering `false` saw a row change under it, which only another write in
 * the same few milliseconds does. The author's choice, not a measurement.
 */
const REQUIRED_READS = 3;
const KEY_FIELDS = ['url', 'model', 'key'] as const;
/** The key request's one optional field: a whole number of tokens, or null for none (#1268). */
const REASONING_FIELD = 'reasoningTokens';
const CONSENT_FIELDS = ['endpoint'] as const;
/**
 * The consent request's one optional field (#4250): which key the app showed
 * the rider, `own` or `shared`. Optional, because an app older than #4250
 * sends only `endpoint`.
 */
const CONSENT_KEY_FIELD = 'key';
const CONSENT_KINDS: readonly HostedConsentKind[] = ['own', 'shared'];

/** A problem for every field not in `allowed`, or not a string among `allowed`. */
function shapeProblems(
  body: Readonly<Record<string, unknown>>,
  allowed: readonly string[],
  optional: readonly string[] = [],
): FieldProblem[] {
  const problems: FieldProblem[] = [];
  for (const field of Object.keys(body)) {
    if (!allowed.includes(field) && !optional.includes(field))
      problems.push({ field, problem: 'is not a field of this request' });
  }
  for (const field of allowed) {
    if (typeof body[field] !== 'string') problems.push({ field, problem: 'must be a string' });
  }
  return problems;
}

export function createHostedSettings(options: HostedSettingsOptions): HostedSettings {
  const { store } = options;
  const testLimit = options.limiters.make(options.tests ?? DEFAULT_HOSTED_TESTS);
  /** Riders whose test question is out now: one at a time. */
  const testing = new Set<string>();
  /** Aborted by {@link HostedSettings.stop}: every test question out now, and none after (#1796). */
  const stopping = new AbortController();

  /** Tombstone the athlete's masking list (#1251, owner ruling 2026-10-26). */
  async function forgetMasking(athleteId: string): Promise<void> {
    await store.deleteSyncItem(
      athleteId,
      'masking',
      MASKING_ITEM_KEY,
      Math.floor(options.now() / 1000),
    );
  }

  /** What the operator's settings offer `athleteId` now (#2609). */
  async function offered(athleteId: string): Promise<HostedStatus['offered']> {
    const sources = options.sources;
    if (sources === undefined) return { local: false, hosted: false };
    if (sources.forJob === undefined) return { local: sources.local !== undefined, hosted: true };
    const now = await sources.forJob(athleteId);
    return {
      local: now.localOffered && now.local() !== undefined,
      hosted: now.hostedOffered,
    };
  }

  /**
   * The key `athleteId` reads, and their consent as its use reads it. #4156
   * (the Fable review of #4088): a consent its use refuses is WITHDRAWN here,
   * with the masking list, not only hidden, so no later write (a key of the
   * rider's own at its origin keeps a consent) can bring back as given a
   * consent the rider was shown as not given. Only as read: a key or a
   * consent written since it was read is kept (#4213, `sql-store.ts`
   * §`withdrawRefusedConsent`). `required`: a withdrawal that fails throws,
   * and one that found a row changed reads again, up to
   * {@link REQUIRED_READS} reads in all (`reads` counts them), then throws.
   */
  async function standing(
    athleteId: string,
    required = false,
    reads = 1,
  ): Promise<Pick<HostedStatus, 'key' | 'consent'>> {
    const own = await store.getAthleteHostedKey(athleteId);
    const operators = own === undefined ? await store.getHostedModelKey() : undefined;
    const consent = await store.getHostedConsent(athleteId);
    const key =
      own !== undefined
        ? {
            url: own.url,
            model: own.model,
            setAt: own.setAt,
            reasoningTokens: own.reasoningTokens ?? null,
            setBy: 'app' as const,
          }
        : operators !== undefined &&
            (operators.athleteId === athleteId || options.sharedKey === true)
          ? operators.athleteId === athleteId
            ? {
                url: operators.url,
                model: operators.model,
                setAt: operators.setAt,
                reasoningTokens: null,
                setBy: 'operator-command' as const,
              }
            : {
                // #3512 (the Fable review of #3979): another rider reads the
                // service, which is the origin their consent names, never the
                // operator's full URL (a path may carry an account) or when
                // it was set.
                url: hostedOriginOf(operators.url) ?? '',
                model: operators.model,
                setAt: 0,
                reasoningTokens: null,
                setBy: 'instance-shared' as const,
              }
          : null;
    if (consent === undefined) return { key, consent: null };
    // #4071 (the reviews of #3999): on the shared key, a consent is given only
    // as its use reads it (`hosted-key.ts` §`jobHostedKeyState`): to the shared
    // key, at its origin. One its use refuses reads as none, so the rider is
    // asked again rather than shown as agreed with every job refused.
    // Only the shared key refuses a consent, and only `operators` is it.
    const shared = key?.setBy === 'instance-shared' ? operators : undefined;
    const given =
      shared === undefined ||
      (consent.shared === true && sameHostedOrigin(consent.origin, shared.url));
    if (!given) {
      // #4213 (the Fable reviews of #4204, #4205): withdrawn with its list in
      // one store transaction, and only while the rider's key, the operator's
      // key and the consent are all still as read here, so neither a key nor
      // a consent written since is undone, and no list outlives its consent.
      const withdrawing = store.withdrawRefusedConsent(
        athleteId,
        { consent, operator: shared },
        Math.floor(options.now() / 1000),
      );
      // Where it is only read, a withdrawal that fails leaves it hidden, for
      // the next read or key to withdraw.
      if (!required) await withdrawing.catch(() => false);
      // Storing a key does not go on without it (#4156): one that answers
      // `false` found a row changed since the read (the operator's key moved,
      // say: the Fable review of #4251), so the rider's rows are read again
      // and decided again, a bounded number of times, and then it throws.
      else if (!(await withdrawing)) {
        if (reads >= REQUIRED_READS) {
          throw new Error('A hidden hosted consent changed on every read: no key was stored.');
        }
        return standing(athleteId, true, reads + 1);
      }
      return { key, consent: null };
    }
    return { key, consent: { origin: consent.origin, recordedAt: consent.recordedAt } };
  }

  async function status(athleteId: string): Promise<HostedStatus> {
    return {
      ...(await standing(athleteId)),
      offered: await offered(athleteId),
      allowance: (await options.allowance?.status(athleteId)) ?? null,
    };
  }

  return {
    status: (caller) => status(caller.athleteId),

    async setKey(caller, body) {
      // No secret, nothing to seal under: refused before the key is so much as read.
      const secret = await options.secret();
      if (secret === undefined) {
        return { ok: false, code: 'unavailable', message: HOSTED_KEY_NEEDS_SECRET };
      }
      const problems = shapeProblems(body, KEY_FIELDS, [REASONING_FIELD]);
      if (problems.length > 0) return { ok: false, code: 'validation_failed', fields: problems };
      const said = body[REASONING_FIELD];
      const reasoningTokens = said === undefined || said === null ? undefined : said;
      if (reasoningTokens !== undefined && !isReasoningTokens(reasoningTokens)) {
        problems.push({
          field: REASONING_FIELD,
          problem: `must be a whole number from 1 to ${MAXIMUM_REASONING_TOKENS}, or null`,
        });
      }
      const url = hostedUrlFrom(body.url as string);
      const model = hostedModelFrom(body.model as string);
      const key = hostedKeyFrom(body.key as string);
      if (!url.ok) problems.push({ field: 'url', problem: url.problem.replace('--url ', '') });
      if (model === undefined) {
        problems.push({ field: 'model', problem: 'must be printable characters, no spaces' });
      }
      // Never echoes the key: a problem names the field and the rule.
      if (key === undefined) {
        problems.push({ field: 'key', problem: 'must be one line of printable characters' });
      }
      if (!url.ok || model === undefined || key === undefined || problems.length > 0) {
        return { ok: false, code: 'validation_failed', fields: problems };
      }
      // #4156: read as the rider reads it first, so a consent hidden as not
      // given is withdrawn BEFORE the put, which keeps one at the key's origin.
      await standing(caller.athleteId, true);
      const sealed = await sealHostedKey(secret, {
        athleteId: caller.athleteId,
        url: url.url.href,
        model,
        key,
      });
      const put = await store.putAthleteHostedKey(caller.athleteId, {
        url: url.url.href,
        model,
        ...sealed,
        ...(reasoningTokens === undefined ? {} : { reasoningTokens: reasoningTokens as number }),
        setAt: Math.floor(options.now() / 1000),
      });
      if (put.outcome === 'no-athlete') return { ok: false, code: 'not_found' };
      // A consent naming another origin, or one given to the shared key at
      // this origin (#4032), was withdrawn with its list in the put's own
      // transaction (#4213, #4265).
      return { ok: true, value: await status(caller.athleteId) };
    },

    async clearKey(caller) {
      // #3512 (the reviews of #3979): in Share mode, a rider whose removed key
      // leaves them on the operator's key has their consent, given to their
      // OWN key's service under the own-key consent's words, withdrawn with
      // their list, in the key delete's own transaction: never carried over
      // to the shared key, whose consent says whose key it is and what the
      // allowance is. Only when a key was removed (the store's answer).
      await store.clearAthleteHostedKey(
        caller.athleteId,
        options.sharedKey === true ? { at: Math.floor(options.now() / 1000) } : undefined,
      );
      const now = await status(caller.athleteId);
      // Nothing left to use: the list goes (#1251). The operator's own key,
      // still held, is removed only by its command.
      if (now.key === null) await forgetMasking(caller.athleteId);
      return now;
    },

    async recordConsent(caller, body) {
      const problems = shapeProblems(body, CONSENT_FIELDS, [CONSENT_KEY_FIELD]);
      const kind = body[CONSENT_KEY_FIELD];
      if (kind !== undefined && !CONSENT_KINDS.includes(kind as HostedConsentKind)) {
        problems.push({ field: CONSENT_KEY_FIELD, problem: 'must be "own" or "shared"' });
      }
      if (problems.length > 0) return { ok: false, code: 'validation_failed', fields: problems };
      const origin = hostedOriginOf(body.endpoint as string);
      if (origin === undefined) {
        return {
          ok: false,
          code: 'validation_failed',
          fields: [{ field: 'endpoint', problem: 'must be an https: URL with no user name' }],
        };
      }
      // #3991: given to the shared key where the rider, with no key of their
      // own, reads the operator's one key as `instance-shared` at `origin`, so
      // under its words; read at a start in Share mode (`sql-store.ts`
      // §`withdrawUnsharedConsents`). #4106: decided in the write's own
      // transaction, so no key stored or set between a check and the write
      // can leave a consent the shared key's that its use then refuses.
      // #4250: and refused there, with nothing written, where it would be
      // recorded as given to another kind of key than the app showed: the
      // rider's own key removed on another device, say. The settings as they
      // stand are the answer, so the app shows the rider the key's words.
      const put = await store.putHostedConsent(
        { athleteId: caller.athleteId, origin, recordedAt: Math.floor(options.now() / 1000) },
        options.sharedKey === true,
        kind as HostedConsentKind | undefined,
      );
      if (put.outcome === 'no-athlete') return { ok: false, code: 'not_found' };
      return { ok: true, value: await status(caller.athleteId) };
    },

    async withdrawConsent(caller) {
      // #4277: one transaction, as a refused consent's is: never the list of
      // a consent recorded between the two.
      await store.clearHostedConsent(caller.athleteId, {
        at: Math.floor(options.now() / 1000),
      });
      return status(caller.athleteId);
    },

    async testQuestion(caller, signal) {
      if (options.sources === undefined || stopping.signal.aborted) {
        return { result: 'not-ready', reasoned: false };
      }
      // #2609: hosted not offered — refused before the limit, a consent or a key is read.
      if (!(await offered(caller.athleteId)).hosted) return 'not-offered';
      // #3512: the test question runs on a key of the rider's own; never on
      // the project's shared key, whose every request is metered as a job.
      if ((await status(caller.athleteId)).key?.setBy === 'instance-shared') {
        return { result: 'not-ready', reasoned: false };
      }
      if (testing.has(caller.athleteId)) return undefined;
      testLimit.sweep();
      if (!testLimit.allow(caller.athleteId)) return undefined;
      testing.add(caller.athleteId);
      try {
        return await askHostedTestQuestion(
          caller.athleteId,
          options.sources,
          signal === undefined ? stopping.signal : AbortSignal.any([signal, stopping.signal]),
        );
      } finally {
        testing.delete(caller.athleteId);
      }
    },

    stop() {
      stopping.abort();
    },
  };
}
