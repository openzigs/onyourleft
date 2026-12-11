// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Which model a job runs on** — #1097, ADR 0046 D-9's two sources.
 *
 * A job names its source, and the source is the DEVICE's consent, per job
 * (#1102, #1104): nothing here falls from one source to the other.
 *
 * - `instance-local` — the model on the rider's own box (`model.ts`
 *   §`createLocalModel`), or `local_unavailable` when none is configured.
 * - `instance-hosted` — the hosted service the instance holds a key for
 *   (`hosted-key.ts`), and ONLY when the job asks for it. With no recorded
 *   consent naming the endpoint, no key held, a key this secret cannot open,
 *   or no masking guard that can be read, it fails `hosted_unavailable` and
 *   nothing is sent.
 *
 * ⚠️ **No hosted job without the athlete's own recorded consent — the
 * operator's included.** ADR 0046 D-9 §"A rider's own consent", point 1:
 * *"A hosted job runs only for an athlete whose own hosted consent is
 * recorded on the instance … A job without it is refused, before a key is
 * read."* Only the Ollama source is exempt (point 4). The operator is an
 * athlete, so their own jobs need it too. The check is
 * {@link SourceOptions.recordedConsent} — the store's `athlete_hosted_consent`
 * row on a running instance (#1199) — asked BEFORE
 * {@link SourceOptions.hostedKey}, and it must name the ORIGIN the key goes
 * to. Both sides are read through `hosted-key.ts` §`hostedOriginOf`, so a
 * consent stored as a full URL or with a trailing slash still matches.
 *
 * ⚠️ **A hosted job runs on the athlete's OWN key, or, on the project's
 * hosted instance in Share mode, the operator's one key, and nobody else's.**
 * The owner's ruling of 2026-10-09 withdrew D-9's Share mode: *"Operator key
 * is not shared with riders. If it is hosted they need to bring their own
 * key."* Since 2026-12-08 ADR 0105 D-6 brings it back on the hosted instance
 * only (#3512). {@link SourceOptions.hostedKey} is asked for `athleteId`'s
 * key for this job (`hosted-key.ts` §`jobHostedKeyState`: the key the rider
 * stored, else the operator's one key for the operator's own jobs or, in
 * Share mode, anybody's, and the project's key only for a job holding a
 * reservation on it, #3513). A key held for any other athlete than the rider
 * or {@link SourceOptions.sharedOperatorKey}'s operator is refused here as
 * well, so with Share mode off a rider with no key of their own gets
 * `hosted_unavailable` whatever the operator holds. The operator's key
 * stays with the athlete it was set for: if `OYL_INSTANCE_OWNER_KEY`
 * changes, the operator clears it and sets it again. The job engine does not
 * re-derive Q9's operator at job time (#1199's "Also owed", decided so,
 * because the key is that athlete's own).
 *
 * ⚠️ **No hosted request without masking.** Everything a hosted model is sent
 * is masked first (#1101, `hosted.ts`), so the hosted connection is built
 * ONLY by {@link SourceOptions.behindMasking} — `hosted.ts`
 * §`hostedBehindMasking` — and only with the athlete's guard, read by
 * {@link SourceOptions.guard} after the key is opened. A guard that is
 * missing, cannot be read, or whose read throws is a request not sent:
 * `hosted_unavailable` (`source.test.ts`). Its caller is the job engine
 * (#1095, `engine.ts`).
 */

import type { MaskingGuard } from '@onyourleft/analysis';

import { hostedOriginOf, type HostedKeyState, type UnadmittedKey } from './hosted-key.ts';
import type { ModelConnection } from './model-turn.ts';
import type { SentRecorder } from './sent-log.ts';

/** The two sources a job may name. */
export type AnalysisSource = 'instance-local' | 'instance-hosted';

/** Why a job's source could not be used. Closed, and naming no host, model or key. */
export type SourceFailure = 'local_unavailable' | 'hosted_unavailable';

/** The held key, opened: what {@link SourceOptions.behindMasking} is handed. */
export type OpenedHostedKey = Extract<HostedKeyState, { readonly kind: 'held' }>;

/**
 * What the operator's settings say for ONE job (#2609, `settings.ts`), read
 * when the job starts: a job already running keeps the connection it began
 * with, and the next one gets what the settings say then.
 */
export interface SourcesForJob {
  /** The local model as the settings give it now, built only when asked for. */
  readonly local: () => ModelConnection | undefined;
  /**
   * Whether this athlete may use the local model: offered by the instance,
   * and — for anybody but the operator — the switch for other riders on.
   */
  readonly localOffered: boolean;
  /** Whether the instance offers the hosted source. Off, no consent or key is read. */
  readonly hostedOffered: boolean;
}

export interface SourceOptions {
  /**
   * The local model, or `undefined` when the instance has none configured.
   * Not read when {@link forJob} is given, which says it per job.
   */
  readonly local: ModelConnection | undefined;
  /**
   * The operator's settings for `athleteId`'s job (#2609): a running instance
   * hands this, so a change applies to the next job with no restart. Absent,
   * {@link local} is the local model and both sources are offered.
   */
  readonly forJob?: (athleteId: string) => Promise<SourcesForJob>;
  /**
   * The key `athleteId`'s job runs on, opened with the instance's secret if
   * it can be (`hosted-key.ts` §`jobHostedKeyState`: their own, else the
   * operator's for the operator or, in Share mode, #3512, for anybody).
   * Asked only after the consent. Handed the job's id (none for the test
   * question): on an instance that meters the project's key (#3513), it
   * answers `unadmitted` for a job on that key holding no reservation.
   */
  readonly hostedKey: (
    athleteId: string,
    jobId?: string,
  ) => Promise<HostedKeyState | UnadmittedKey>;
  /**
   * The endpoint — the ORIGIN a request would go to — that `athleteId`'s own
   * recorded hosted consent names (ADR 0046 Q10 and D-9 point 2), or
   * `undefined` when they have none. A key rotated at the same origin keeps
   * the consent; another origin does not have it. Asked BEFORE the key is read.
   * Absent, `instance-hosted` fails `hosted_unavailable` for every athlete
   * and the key is never opened.
   */
  readonly recordedConsent?: (athleteId: string) => Promise<string | undefined>;
  /**
   * `athleteId`'s masking guard (`hosted.ts` §`readMaskingGuard`), or
   * `undefined` when they have none that can be read. `undefined` here, or a
   * read that throws, fails `instance-hosted` with `hosted_unavailable`.
   */
  readonly guard?: (athleteId: string) => Promise<MaskingGuard | undefined>;
  /**
   * Builds the hosted connection behind the guard's masking: `hosted.ts`
   * §`hostedBehindMasking`, which a guard is REQUIRED to call. `record`, a
   * write-up job's, records every request before it is sent (#1741).
   */
  readonly behindMasking?: (
    key: OpenedHostedKey,
    guard: MaskingGuard,
    record?: SentRecorder,
  ) => ModelConnection;
  /**
   * Called, and awaited, when a hosted job is refused because `athleteId` has
   * no recorded consent or no key of their own (#1251). A second device may
   * have uploaded the masking list after the rider withdrew; the instance
   * does not keep a list for a rider who cannot use it, so this deletes it.
   * A throw here is swallowed: the refusal stands either way.
   */
  readonly refusedForNoConsentOrKey?: (athleteId: string) => Promise<void>;
  /**
   * The athlete whose key is the operator's one key, while it is offered to
   * other riders (#3512, ADR 0105 D-6.1, the hosted instance only); absent or
   * `undefined`, a key held for anybody else is refused, as before. It says
   * only WHOSE key may be shared, never whether this job may run on it:
   * {@link SourceOptions.hostedKey} is the one gate for that (#4032, the Fable review of
   * #3979). On the instance it is `hosted-key.ts` §`jobHostedKeyState`, which
   * opens the operator's key for another rider only for a job holding a
   * reservation on it (#3513), so that a key the rider removed after the job
   * was queued never moves the job onto the operator's unmetered (ADR 0105
   * D-6.3, D-6.4), and only under a consent given to the shared key (#3991);
   * with no job id (the test question) it is `unadmitted`. A second
   * reservation check here could never be reached on the running instance,
   * and so had no test that could fail.
   */
  readonly sharedOperatorKey?: () => Promise<string | undefined>;
}

/** The athlete's guard, or `undefined` for any way it cannot be had. */
async function guardFor(
  options: SourceOptions,
  athleteId: string,
): Promise<MaskingGuard | undefined> {
  if (options.guard === undefined) return undefined;
  try {
    return await options.guard(athleteId);
  } catch {
    return undefined;
  }
}

async function forgetOnRefusal(options: SourceOptions, athleteId: string): Promise<void> {
  try {
    await options.refusedForNoConsentOrKey?.(athleteId);
  } catch {
    // The job is refused whether or not the list could be deleted.
  }
}

/** The model for `athleteId`'s job on `source`, or why there is none. */
export async function modelForSource(
  source: AnalysisSource,
  athleteId: string,
  options: SourceOptions,
  jobId?: string,
  /** A write-up job's record of what it sends (#1741): handed to the hosted connection only. */
  record?: SentRecorder,
): Promise<
  | { readonly ok: true; readonly model: ModelConnection }
  | { readonly ok: false; readonly failure: SourceFailure }
> {
  const settings: SourcesForJob =
    options.forJob === undefined
      ? { local: () => options.local, localOffered: true, hostedOffered: true }
      : await options.forJob(athleteId);
  if (source === 'instance-local') {
    // #2609: not offered to this athlete, no model is called.
    const local = settings.localOffered ? settings.local() : undefined;
    return local === undefined
      ? { ok: false, failure: 'local_unavailable' }
      : { ok: true, model: local };
  }
  // #2609: hosted not offered — refused before a consent or a key is read,
  // and nothing of the rider's is deleted.
  if (!settings.hostedOffered) return { ok: false, failure: 'hosted_unavailable' };
  // Q10, before the key is read: no recorded consent, no key opened.
  const recorded =
    options.recordedConsent === undefined ? undefined : await options.recordedConsent(athleteId);
  const consented = recorded === undefined ? undefined : hostedOriginOf(recorded);
  if (consented === undefined) {
    await forgetOnRefusal(options, athleteId);
    return { ok: false, failure: 'hosted_unavailable' };
  }
  const held = await options.hostedKey(athleteId, jobId);
  // #3513: the project's key, for a job not admitted on it. Refused, and the
  // rider's list kept: their next job may be admitted.
  if (held.kind === 'unadmitted') return { ok: false, failure: 'hosted_unavailable' };
  // #3512: the operator's one key, offered to other riders on the hosted
  // instance, is the one other key a job may run on.
  const usable =
    held.kind === 'held' &&
    (held.athleteId === athleteId ||
      (options.sharedOperatorKey !== undefined &&
        held.athleteId === (await options.sharedOperatorKey())));
  if (!usable) await forgetOnRefusal(options, athleteId);
  if (
    held.kind !== 'held' ||
    !usable ||
    hostedOriginOf(held.url) !== consented ||
    options.behindMasking === undefined
  ) {
    return { ok: false, failure: 'hosted_unavailable' };
  }
  // No guard, no request: masking with half a guard, or none, would look masked and not be.
  const guard = await guardFor(options, athleteId);
  if (guard === undefined) return { ok: false, failure: 'hosted_unavailable' };
  return { ok: true, model: options.behindMasking(held, guard, record) };
}
