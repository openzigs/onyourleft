// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Whether the project's shared key has credit left** — #4002.
 *
 * The model service answers 402 when the prepaid balance behind the key is
 * used up (`model-turn.ts` §`ModelFailure` `no-credit`). Each such answer is
 * one `hosted-ai-no-credit` line for the operator, with nothing else in it, and
 * one more on `/metrics`; and for {@link NO_CREDIT_PAUSE_MS} after it nothing
 * more is admitted on that key (`allowance.ts` §`admit`), whoever asks, so no
 * rider's data goes to a service that will not run it.
 *
 * In memory: a restart forgets it, and the next call finds out again.
 */

import { logEvent, type LogSink } from '../log.ts';

/**
 * How long nothing is admitted after a 402: **5 minutes**.
 *
 * ## Provenance — the author's choice, not a measurement
 *
 * Long enough that a race asking every second is one call and not 300; short
 * enough that an operator who adds credit does not have to restart anything.
 */
export const NO_CREDIT_PAUSE_MS = 5 * 60_000;

export interface SharedCredit {
  /** The service answered 402. */
  readonly refused: () => void;
  /** Whether it did within the last {@link NO_CREDIT_PAUSE_MS}. */
  readonly paused: () => boolean;
  /** How many times it has since the start. */
  readonly refusals: () => number;
}

export function createSharedCredit(options: {
  /** Unix milliseconds. */
  readonly now: () => number;
  readonly log: LogSink;
}): SharedCredit {
  let count = 0;
  let until = 0;
  return {
    refused: () => {
      count += 1;
      until = options.now() + NO_CREDIT_PAUSE_MS;
      logEvent(options.log, 'hosted-ai-no-credit');
    },
    paused: () => options.now() < until,
    refusals: () => count,
  };
}
