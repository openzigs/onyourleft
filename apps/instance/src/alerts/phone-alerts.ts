// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What happens in the app and on the admin pages, pushed to the owner's
 * phone** (#5124): an admin sign-in, a passkey added, a passkey confirmed,
 * repeated refused admin sign-ins, and a new report or notice.
 *
 * ## It reads what was recorded; nothing it is about knows of it
 *
 * Every {@link PHONE_ALERT_PERIOD_MS} it asks the store how many of each have
 * been recorded since it last asked ({@link SqlStore.alertActivity}: counts
 * from the operator log, the reports and the notices). No sign-in, passkey,
 * report or notice calls it, waits for it or can be failed by it, however
 * slow or broken the push server is, and no response's time says whether a
 * push is on. It also sees what another process recorded: `operator
 * admin-passkeys confirm` runs beside the instance, not in it.
 *
 * ## What a push says
 *
 * One of {@link PHONE_ALERTS}' fixed sentences, and nothing else: the topic
 * is on somebody else's server. {@link SqlStore.alertActivity} answers numbers
 * alone, so there is no name, account id, address or reported text here to
 * send, and the push does not say even how many.
 *
 * ## A burst is one push
 *
 * Each kind has a quiet time. The first of a kind goes at once; what follows
 * inside the quiet time is held and goes as ONE push, in the plural sentence,
 * when it ends. Nothing is dropped, so an owner's own sign-in cannot hide the
 * one after it. Anybody can file a notice and try a sign-in, so those two
 * have the longer times: together at most 72 pushes a day, inside a free push
 * service's daily quota, which the sign-in pushes of the box itself share.
 *
 * ## A push that fails
 *
 * Is counted (`/metrics`' `oyl_phone_alerts_failed_total`), logged as
 * `phone-alert` `failed` with a fixed code, and held to be tried again when
 * the kind's quiet time ends.
 *
 * ## What is lost
 *
 * The counts live in memory and start at what the store holds when the
 * instance starts. A stop makes one last check and sends what is held, for a
 * bounded time ({@link PhoneAlerts.stop}); a crash loses what happened since
 * the last check, and nothing done while the instance is down is pushed. The
 * operator log and the moderation queue keep all of it.
 */

import { logEvent, logUnhandled, type LogSink } from '../log.ts';
import type { AlertMarks, SqlStore } from '../store/sql-store.ts';
import type { PhonePush, PhoneTopic, PushResult, SendPush } from './phone-push.ts';

/** How often the store is asked: the longest an alert waits before its push starts. */
export const PHONE_ALERT_PERIOD_MS = 10_000;

/** How many admin sign-ins refused within {@link REFUSED_WINDOW_MS} are "repeated". */
export const REFUSED_SIGN_INS = 5;
export const REFUSED_WINDOW_MS = 60 * 60_000;

/** How long a stop waits for the last pushes. */
export const PHONE_ALERT_DRAIN_MS = 3_000;

export type PhoneAlertKind =
  | 'admin-sign-in'
  | 'admin-passkey-added'
  | 'admin-passkey-confirmed'
  | 'admin-sign-ins-refused'
  | 'report';

export interface PhoneAlert {
  readonly title: string;
  /** What one says, and what more than one says. */
  readonly one: string;
  readonly several: string;
  /** At most one push of this kind in this long. */
  readonly quietMs: number;
}

const MINUTE_MS = 60_000;

/** Every push there is. `docs/self-hosting/vps.md` section 7.5 lists them, and `phone-alerts.test.ts` holds it to this. */
export const PHONE_ALERTS: Readonly<Record<PhoneAlertKind, PhoneAlert>> = {
  'admin-sign-in': {
    title: 'On Your Left: an admin sign-in',
    one: 'Somebody signed in to the admin pages.',
    several: 'Somebody signed in to the admin pages more than once.',
    quietMs: 5 * MINUTE_MS,
  },
  'admin-passkey-added': {
    title: 'On Your Left: an admin passkey',
    one: 'A passkey was added to the admin pages.',
    several: 'More than one passkey was added to the admin pages.',
    quietMs: 5 * MINUTE_MS,
  },
  'admin-passkey-confirmed': {
    title: 'On Your Left: an admin passkey',
    one: 'A passkey for the admin pages was confirmed on the server. It can make changes now.',
    several:
      'More than one passkey for the admin pages was confirmed on the server. They can make changes now.',
    quietMs: 5 * MINUTE_MS,
  },
  'admin-sign-ins-refused': {
    title: 'On Your Left: refused admin sign-ins',
    one: 'Several sign-ins to the admin pages were refused.',
    several: 'Several sign-ins to the admin pages were refused.',
    quietMs: 60 * MINUTE_MS,
  },
  report: {
    title: 'On Your Left: a new report',
    one: 'A new report or notice is waiting for you in Moderation.',
    several: 'New reports or notices are waiting for you in Moderation.',
    quietMs: 30 * MINUTE_MS,
  },
};

/** The operator's own test (`operator phone-alerts test`). */
export const PHONE_ALERT_TEST: PhonePush = {
  title: 'On Your Left: a test',
  message: 'A test push from the instance. Admin sign-ins, passkeys and new reports push here.',
};

/** `/metrics`' counters. In memory: they restart at zero, as counters do. */
export class PhoneAlertCounters {
  sent = 0;
  failed = 0;
}

export interface PhoneAlertOptions {
  readonly store: Pick<SqlStore, 'alertActivity'>;
  /** The topic now: read again for every check. */
  readonly topic: () => Promise<PhoneTopic>;
  readonly send: SendPush;
  /** Unix milliseconds. */
  readonly now: () => number;
  readonly log: LogSink;
  readonly counters: PhoneAlertCounters;
}

export interface PhoneAlerts {
  /** One check, and what is due pushed. Never throws. While one is running, answers with it. */
  check(): Promise<void>;
  /** One last check, everything held pushed whatever its quiet time, in at most about `boundMs`. */
  stop(boundMs?: number): Promise<void>;
}

const KINDS = Object.keys(PHONE_ALERTS) as readonly PhoneAlertKind[];

export function createPhoneAlerts(options: PhoneAlertOptions): PhoneAlerts {
  const { store, now, log, counters } = options;
  const stopping = new AbortController();
  /** Where the last check read to; `undefined` while there is no topic. */
  let marks: AlertMarks | undefined;
  /** How many of each kind are waiting for a push. */
  const held = new Map<PhoneAlertKind, number>();
  /** When each kind may be pushed again. */
  const quietUntil = new Map<PhoneAlertKind, number>();
  /** Refused sign-ins not yet pushed about: when they were read, and how many. */
  let refused: { readonly at: number; readonly count: number }[] = [];
  let running: Promise<void> | undefined;

  const hold = (kind: PhoneAlertKind, count: number): void => {
    if (count > 0) held.set(kind, (held.get(kind) ?? 0) + count);
  };

  async function push(kind: PhoneAlertKind, topic: PhoneTopic, last: boolean): Promise<void> {
    const count = held.get(kind) ?? 0;
    if (count === 0 || (!last && now() < (quietUntil.get(kind) ?? 0))) return;
    const { title, one, several, quietMs } = PHONE_ALERTS[kind];
    quietUntil.set(kind, now() + quietMs);
    let result: PushResult;
    if (topic.kind !== 'set') result = { taken: false, code: 'topic-file' };
    // The stop's bound has passed: there is no time left to ask anybody.
    else if (stopping.signal.aborted) result = { taken: false, code: 'stopping' };
    else {
      const message = count === 1 ? one : several;
      result = await options.send(topic.url, { title, message }, stopping.signal);
    }
    if (result.taken) {
      counters.sent += 1;
      held.delete(kind);
      return;
    }
    counters.failed += 1;
    logEvent(log, 'phone-alert', { state: 'failed', code: result.code });
  }

  async function read(topic: PhoneTopic): Promise<void> {
    if (topic.kind === 'unset') {
      // Off: nothing is asked of the store, and nothing from before it was
      // turned on is pushed when it is.
      marks = undefined;
      held.clear();
      refused = [];
      return;
    }
    const seen = await store.alertActivity(marks);
    marks = seen.marks;
    hold('admin-sign-in', seen.adminSignIns);
    hold('admin-passkey-added', seen.passkeysAdded);
    hold('admin-passkey-confirmed', seen.passkeysConfirmed);
    hold('report', seen.reports);
    const at = now();
    refused = refused.filter((each) => each.at > at - REFUSED_WINDOW_MS);
    if (seen.refusedSignIns > 0) refused.push({ at, count: seen.refusedSignIns });
    const total = refused.reduce((sum, each) => sum + each.count, 0);
    if (total >= REFUSED_SIGN_INS) {
      hold('admin-sign-ins-refused', total);
      refused = [];
    }
  }

  async function run(last: boolean): Promise<void> {
    try {
      const topic = await options.topic();
      await read(topic);
      await Promise.all(KINDS.map((kind) => push(kind, topic, last)));
    } catch (error) {
      logUnhandled(log, null, error);
    }
  }

  const check = (last = false): Promise<void> => {
    running ??= run(last).finally(() => {
      running = undefined;
    });
    return running;
  };

  return {
    check: () => check(),
    async stop(boundMs = PHONE_ALERT_DRAIN_MS) {
      const bound = setTimeout(() => {
        stopping.abort();
      }, boundMs);
      try {
        await running;
        await check(true);
      } finally {
        clearTimeout(bound);
      }
    },
  };
}
