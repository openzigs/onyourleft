// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * When a push goes (#5124): one for a burst, a limit for each kind, nothing
 * dropped, a failure counted and tried again. The store's counts and the push
 * server are stand-ins here; `phone-alerts-instance.test.ts` runs both ends
 * in the instance, and `store/sql-store.alerts.test.ts` the counts.
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import type { AlertActivity, AlertMarks } from '../store/sql-store.ts';
import {
  createPhoneAlerts,
  PHONE_ALERT_TEST,
  PHONE_ALERTS,
  PhoneAlertCounters,
  REFUSED_SIGN_INS,
  REFUSED_WINDOW_MS,
  type PhoneAlertKind,
} from './phone-alerts.ts';
import type { PhonePush, PhoneTopic, PushResult } from './phone-push.ts';

type Counts = Omit<AlertActivity, 'marks'>;
const NONE: Counts = {
  adminSignIns: 0,
  passkeysAdded: 0,
  passkeysConfirmed: 0,
  refusedSignIns: 0,
  reports: 0,
};
const MARKS: AlertMarks = { operatorLogId: 1, reportId: 1, noticeId: 1 };
const TOPIC: PhoneTopic = { kind: 'set', url: new URL('https://ntfy.example.org/your-topic') };
const TAKEN: PushResult = { taken: true };

/** What records each kind, and what an alert of it needs. */
const COUNT_OF: Readonly<Record<PhoneAlertKind, { count: keyof Counts; needs: number }>> = {
  'admin-sign-in': { count: 'adminSignIns', needs: 1 },
  'admin-passkey-added': { count: 'passkeysAdded', needs: 1 },
  'admin-passkey-confirmed': { count: 'passkeysConfirmed', needs: 1 },
  'admin-sign-ins-refused': { count: 'refusedSignIns', needs: REFUSED_SIGN_INS },
  report: { count: 'reports', needs: 1 },
};
const KINDS = Object.keys(PHONE_ALERTS) as PhoneAlertKind[];

function world() {
  const state = {
    now: 1_790_000_000_000,
    topic: TOPIC,
    answer: TAKEN,
    /** What the store answers next, once. */
    next: NONE,
    asked: [] as (AlertMarks | undefined)[],
    sent: [] as PhonePush[],
    lines: [] as string[],
  };
  const counters = new PhoneAlertCounters();
  const alerts = createPhoneAlerts({
    store: {
      alertActivity: (after) => {
        state.asked.push(after);
        const counts = after === undefined ? NONE : state.next;
        state.next = NONE;
        return Promise.resolve({ marks: MARKS, ...counts });
      },
    },
    topic: () => Promise.resolve(state.topic),
    send: (_url, push) => {
      state.sent.push(push);
      return Promise.resolve(state.answer);
    },
    now: () => state.now,
    log: (line) => state.lines.push(line),
    counters,
  });
  return {
    state,
    counters,
    alerts,
    /** `counts` recorded, then a check `afterMs` later; answers the messages it pushed. */
    happens: async (counts: Partial<Counts>, afterMs = 0): Promise<string[]> => {
      state.now += afterMs;
      state.next = { ...NONE, ...counts };
      const before = state.sent.length;
      await alerts.check();
      return state.sent.slice(before).map((push) => push.message);
    },
  };
}

describe('a burst is one push, for every kind (#5124)', () => {
  it.each(KINDS)('%s', async (kind) => {
    const { count, needs } = COUNT_OF[kind];
    const { one, several, quietMs } = PHONE_ALERTS[kind];
    const { happens, state } = world();
    await happens({});
    // The first, at once.
    expect(await happens({ [count]: needs })).toEqual([one]);
    // A burst of them inside the quiet time: nothing goes.
    for (let i = 0; i < 20; i += 1) expect(await happens({ [count]: needs }, 1_000)).toEqual([]);
    // One before it ends: still nothing. As it ends: one push, for all twenty.
    expect(await happens({}, quietMs - 20_000 - 1)).toEqual([]);
    expect(await happens({}, 1)).toEqual([several]);
    // And no more after it, for nothing new.
    expect(await happens({}, quietMs)).toEqual([]);
    expect(state.sent).toHaveLength(2);
  });

  it('limits each kind by itself: a burst of one does not hold another back', async () => {
    const { happens } = world();
    await happens({});
    expect(await happens({ reports: 50 })).toEqual([PHONE_ALERTS.report.several]);
    expect(await happens({ reports: 50, adminSignIns: 1 }, 1_000)).toEqual([
      PHONE_ALERTS['admin-sign-in'].one,
    ]);
  });

  it('what anybody can set off, a notice and a refused sign-in, is at most 72 pushes a day', () => {
    const day = 24 * 60 * 60_000;
    expect(
      day / PHONE_ALERTS.report.quietMs + day / PHONE_ALERTS['admin-sign-ins-refused'].quietMs,
    ).toBeLessThanOrEqual(72);
  });
});

describe('repeated refused sign-ins (#5124)', () => {
  it('says nothing for fewer than five, and pushes at the fifth, however they are spread', async () => {
    const { happens } = world();
    await happens({});
    expect(await happens({ refusedSignIns: REFUSED_SIGN_INS - 1 })).toEqual([]);
    expect(await happens({ refusedSignIns: 1 }, 60_000)).toEqual([
      PHONE_ALERTS['admin-sign-ins-refused'].one,
    ]);
  });

  it('forgets a refusal after an hour, so a mistyped code a day is never an alert', async () => {
    const { happens } = world();
    await happens({});
    for (let i = 0; i < 20; i += 1) {
      expect(await happens({ refusedSignIns: 1 }, REFUSED_WINDOW_MS)).toEqual([]);
    }
  });
});

describe('a push that is not taken (#5124)', () => {
  it('is counted, logged by a fixed code with nothing of the topic, and tried again later', async () => {
    const { happens, state, counters } = world();
    await happens({});
    state.answer = { taken: false, code: 'quota' };
    expect(await happens({ adminSignIns: 1 })).toEqual([PHONE_ALERTS['admin-sign-in'].one]);
    expect({ ...counters }).toEqual({ sent: 0, failed: 1 });
    expect(state.lines).toEqual(['{"event":"phone-alert","state":"failed","code":"quota"}']);
    // Not hammered: nothing until the quiet time has passed.
    expect(await happens({}, 60_000)).toEqual([]);
    state.answer = TAKEN;
    expect(await happens({}, PHONE_ALERTS['admin-sign-in'].quietMs)).toEqual([
      PHONE_ALERTS['admin-sign-in'].one,
    ]);
    expect({ ...counters }).toEqual({ sent: 1, failed: 1 });
    expect(await happens({}, PHONE_ALERTS['admin-sign-in'].quietMs)).toEqual([]);
  });

  it('is counted too when the topic’s file is there and cannot be used', async () => {
    for (const kind of ['malformed', 'unreadable'] as const) {
      const { happens, state, counters } = world();
      state.topic = { kind };
      await happens({});
      expect(counters.failed).toBe(0);
      await happens({ adminSignIns: 1 });
      expect(state.sent).toEqual([]);
      expect(counters.failed).toBe(1);
      expect(state.lines).toEqual(['{"event":"phone-alert","state":"failed","code":"topic-file"}']);
    }
  });

  it('a store that cannot be read is a log line, never a rejection, and the next check goes on', async () => {
    const lines: string[] = [];
    let fail = true;
    const alerts = createPhoneAlerts({
      store: {
        alertActivity: () =>
          fail
            ? Promise.reject(new Error('a message with secrets in it'))
            : Promise.resolve({ marks: MARKS, ...NONE }),
      },
      topic: () => Promise.resolve(TOPIC),
      send: () => Promise.resolve(TAKEN),
      now: () => 0,
      log: (line) => lines.push(line),
      counters: new PhoneAlertCounters(),
    });
    await alerts.check();
    expect(lines).toEqual(['{"event":"unhandled","route":null,"error":"Error"}']);
    fail = false;
    await alerts.check();
    expect(lines).toHaveLength(1);
  });
});

describe('with no topic (#5124)', () => {
  it('asks the store nothing and sends nothing', async () => {
    const { happens, state } = world();
    state.topic = { kind: 'unset' };
    await happens({ adminSignIns: 3 });
    expect(state.asked).toEqual([]);
    expect(state.sent).toEqual([]);
  });

  it('pushes nothing from before it was turned on, and what follows', async () => {
    const { happens, state } = world();
    state.topic = { kind: 'unset' };
    await happens({});
    state.topic = TOPIC;
    expect(await happens({ adminSignIns: 9 })).toEqual([]);
    expect(state.asked).toEqual([undefined]);
    expect(await happens({ adminSignIns: 1 })).toEqual([PHONE_ALERTS['admin-sign-in'].one]);
    expect(state.asked).toEqual([undefined, MARKS]);
  });

  it('turned off and on again, pushes nothing from while it was off', async () => {
    const { happens, state } = world();
    await happens({});
    await happens({ reports: 1 });
    await happens({ reports: 1 }, 1_000);
    state.topic = { kind: 'unset' };
    await happens({});
    state.topic = TOPIC;
    expect(await happens({ adminSignIns: 9 }, PHONE_ALERTS.report.quietMs)).toEqual([]);
    expect(state.asked.at(-1)).toBeUndefined();
  });
});

describe('a stop (#5124)', () => {
  it('checks once more and sends what is held, whatever its quiet time', async () => {
    const { happens, state, alerts } = world();
    await happens({});
    await happens({ adminSignIns: 1 });
    await happens({ adminSignIns: 1 }, 1_000);
    state.next = { ...NONE, reports: 1 };
    await alerts.stop();
    expect(state.sent.slice(1).map((push) => push.message)).toEqual([
      PHONE_ALERTS['admin-sign-in'].one,
      PHONE_ALERTS.report.one,
    ]);
  });

  it('waits for a push server that has gone quiet no longer than its bound', async () => {
    const counters = new PhoneAlertCounters();
    let counts = NONE;
    const alerts = createPhoneAlerts({
      store: { alertActivity: () => Promise.resolve({ marks: MARKS, ...counts }) },
      topic: () => Promise.resolve(TOPIC),
      send: (_url, _push, stop) =>
        new Promise((resolve) => {
          stop?.addEventListener('abort', () => {
            resolve({ taken: false, code: 'stopping' });
          });
        }),
      now: () => 0,
      log: () => undefined,
      counters,
    });
    counts = { ...NONE, reports: 1 };
    await alerts.stop(20);
    expect(counters.failed).toBe(1);
  });
});

describe('what a push says (#5124)', () => {
  const pushes: PhonePush[] = [
    ...Object.values(PHONE_ALERTS).flatMap(({ title, one, several }) => [
      { title, message: one },
      { title, message: several },
    ]),
    PHONE_ALERT_TEST,
  ];

  it('is plain ASCII in the title, and never a number, a link or an address', () => {
    for (const { title, message } of pushes) {
      expect(title).toMatch(/^[\x20-\x7e]+$/);
      expect(`${title} ${message}`).not.toMatch(/[0-9@/<>{}$]|https?/);
    }
  });

  it('is listed, every one with its limit, in the operator’s guide', () => {
    const guide = readFileSync(
      new URL('../../../../docs/self-hosting/vps.md', import.meta.url),
      'utf8',
    ).replace(/\s+/g, ' ');
    for (const { one, several, quietMs } of Object.values(PHONE_ALERTS)) {
      const row = guide.split(' | ').join('|');
      expect(row).toContain(one);
      expect(row).toContain(several);
      expect(row).toContain(`${String(quietMs / 60_000)} minutes`);
    }
    expect(guide).toContain(PHONE_ALERT_TEST.message);
  });
});
