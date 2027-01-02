// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Whether the project's shared key has credit left** — #4002.
 *
 * The model service answers 402 when the balance behind the key does not cover
 * a request (`model-turn.ts` §`ModelFailure` `no-credit`). Each such answer is
 * one `hosted-ai-no-credit` line for the operator, with nothing else in it, and
 * one more on `/metrics`; and it pauses that KIND of call on the key for
 * {@link NO_CREDIT_PAUSE_MS}. A kind, and not all of them, because a service
 * may refuse a write-up for its size while it still runs a bot's small call.
 *
 * ## A pause, and how it ends
 *
 * - While it lasts, no call of that kind is admitted (`allowance.ts` §`admit`),
 *   and one admitted before it is refused before the key is opened
 *   (`hosted-key.ts` §`jobHostedKeyState`). Neither is sent.
 * - After it, ONE call goes through, the trial, and every other one of the kind
 *   is still refused. It becomes the trial once its reservation is taken and not
 *   before (#5167): one refused for its rider's own quota holds nobody up. Answered, the kind is open again. Refused for no credit,
 *   the pause starts over. Ended any other way, the next one asked is the trial.
 * - A trial that never ends holds the kind for one more pause and no longer.
 *
 * So with the balance still empty the kind is tried by one call at a time, and
 * each 402 is followed by a whole pause, whoever asks. That bounds what a
 * write-up sent and refused this way gives back too (`jobs.ts`): one worker
 * runs them in turn, and the refusal starts the pause before the count is given
 * back, so at most one such count is given back a pause, over all riders.
 *
 * In memory: a restart forgets it, and the next call finds out again.
 */

import { logEvent, type LogSink } from '../log.ts';
import type { AllowanceKind } from './allowance.ts';

/**
 * How long a kind of call is paused after a 402: **5 minutes**.
 *
 * ## Provenance — the author's choice, not a measurement
 *
 * Long enough that a race asking every second is one call and not 300; short
 * enough that an operator who adds credit does not have to restart anything.
 */
export const NO_CREDIT_PAUSE_MS = 5 * 60_000;

/** `callId` is a job's id, or one pacer or bot call's: what its reservation is under. */
export interface SharedCredit {
  /** Whether no call of `kind` may be admitted now. Asking makes nothing the trial (#5167). */
  readonly paused: (kind: AllowanceKind) => boolean;
  /**
   * Admit a call of `kind`, its reservation taken: `false` when it may not go
   * on after all. After a pause, the first admitted becomes the trial.
   */
  readonly admit: (kind: AllowanceKind, callId: string) => boolean;
  /** Whether an admitted call may still go on, asked before the key is opened. */
  readonly mayUse: (callId: string) => boolean;
  /** The service answered the call. */
  readonly answered: (callId: string) => void;
  /** The service answered the call 402. */
  readonly refused: (callId: string) => void;
  /** The call has ended. */
  readonly ended: (callId: string) => void;
  /** How many times the service has answered 402 since the start. */
  readonly refusals: () => number;
}

/** A kind the service refused for no credit, until a trial is answered. */
interface Pause {
  /** Nothing but {@link trial} goes through before this, Unix milliseconds. */
  until: number;
  trial: string | undefined;
}

export function createSharedCredit(options: {
  /** Unix milliseconds. */
  readonly now: () => number;
  readonly log: LogSink;
}): SharedCredit {
  const { now } = options;
  let count = 0;
  const pauses = new Map<AllowanceKind, Pause>();
  /** The kind of every call admitted and not yet ended. */
  const kinds = new Map<string, AllowanceKind>();

  function passes(kind: AllowanceKind, callId: string): boolean {
    const pause = pauses.get(kind);
    if (pause === undefined || pause.trial === callId) return true;
    if (now() < pause.until) return false;
    pause.trial = callId;
    pause.until = now() + NO_CREDIT_PAUSE_MS;
    return true;
  }

  /** The pause `callId` is the trial of, if it is one. */
  function triedBy(callId: string): readonly [AllowanceKind, Pause] | undefined {
    const kind = kinds.get(callId);
    const pause = kind === undefined ? undefined : pauses.get(kind);
    return kind === undefined || pause?.trial !== callId ? undefined : [kind, pause];
  }

  return {
    paused(kind) {
      const pause = pauses.get(kind);
      return pause !== undefined && now() < pause.until;
    },
    admit(kind, callId) {
      if (!passes(kind, callId)) return false;
      kinds.set(callId, kind);
      return true;
    },
    mayUse(callId) {
      const kind = kinds.get(callId);
      return kind !== undefined && passes(kind, callId);
    },
    answered(callId) {
      const tried = triedBy(callId);
      if (tried !== undefined) pauses.delete(tried[0]);
    },
    refused(callId) {
      count += 1;
      logEvent(options.log, 'hosted-ai-no-credit');
      const kind = kinds.get(callId);
      if (kind !== undefined) {
        pauses.set(kind, { until: now() + NO_CREDIT_PAUSE_MS, trial: undefined });
      }
    },
    ended(callId) {
      const tried = triedBy(callId);
      if (tried !== undefined) {
        tried[1].trial = undefined;
        tried[1].until = now();
      }
      kinds.delete(callId);
    },
    refusals: () => count,
  };
}
