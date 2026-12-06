// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The identity's mail queue (#3743): every mail it sends — a recovery code, a
 * notice of recovery — is a task here, run one at a time AFTER the request
 * that asked for it has been answered.
 *
 * ⚠️ **Why**: `POST /v1/auth/recover/email` must answer the same way and in
 * the same time whether or not the address is a rider's. Looking the address
 * up, minting a code, talking to a mail server for seconds and storing the
 * code all happen only for a held address, so all of it happens here, where
 * no response waits on it.
 *
 * ⚠️ **A task starts from a timer, never in the tick that queued it** (the
 * Fable review of #3773). Run as a microtask, a held address's task could
 * reach the mail server, or write the budget, before the response it
 * followed had been written: in 6 requests of 200 it did. A timer hands the
 * event loop back first, so the answer is on its way before the mail is.
 *
 * A task that throws is swallowed: the mailer has logged its own failure
 * without the address (`mail/smtp-mailer.ts`), and anything else is logged
 * by its NAME alone (`log.ts` §`logUnhandled`). Nothing a task does reaches a
 * response. At most {@link MAIL_QUEUE_LIMIT} wait: one more is dropped,
 * logged and counted (`onDropped`, `/metrics`' `oyl_mail_queue_dropped_total`,
 * #3781), so a flood the rate limits let through cannot grow memory without
 * bound.
 *
 * A stop waits for the queue a short, bounded time ({@link MailQueue.drain},
 * #3781): long enough for a mail in hand to go and its code to be stored,
 * never as long as a mail server that has stopped answering would take.
 */

import { logEvent, logUnhandled, type LogSink } from '../log.ts';

/** Tasks waiting at once. Far over what the rate limits let through in a mail server's timeout. */
export const MAIL_QUEUE_LIMIT = 100;

export interface MailQueue {
  /** Queue `task`: `false`, and it never runs, when {@link MAIL_QUEUE_LIMIT} are waiting. */
  enqueue(task: () => Promise<void>): boolean;
  /** Resolves once every task queued so far has run (for a test, and for a stop). */
  settled(): Promise<void>;
  /**
   * Waits for every task queued so far, for at most `boundMs` (#3781):
   * `true` if they all ran, `false` if the bound came first. The bound's
   * timer is cleared either way, so a drain holds no process open.
   */
  drain(boundMs: number): Promise<boolean>;
}

export function createMailQueue(
  log: LogSink | undefined,
  limit = MAIL_QUEUE_LIMIT,
  /** Called once for each task dropped because {@link MAIL_QUEUE_LIMIT} were waiting (#3781). */
  onDropped?: () => void,
): MailQueue {
  let tail: Promise<void> = Promise.resolve();
  let waiting = 0;
  return {
    enqueue(task) {
      if (waiting >= limit) {
        if (log !== undefined) logEvent(log, 'mail', { state: 'refused', code: 'queue-full' });
        onDropped?.();
        return false;
      }
      waiting += 1;
      tail = tail
        .then(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
        .then(task)
        .catch((error: unknown) => {
          if (log !== undefined) logUnhandled(log, null, error);
        })
        .finally(() => {
          waiting -= 1;
        });
      return true;
    },
    settled: () => tail,
    drain(boundMs) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const bound = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => {
          resolve(false);
        }, boundMs);
      });
      return Promise.race([tail.then(() => true), bound]).finally(() => {
        clearTimeout(timer);
      });
    },
  };
}
