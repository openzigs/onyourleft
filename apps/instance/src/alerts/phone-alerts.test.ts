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
  refusedAddresses: 0,
  refusedChanges: 0,
  copiedPasskeys: 0,
  ridersShown200: 0,
  ridersShown1000: 0,
  ridersShown5000: 0,
  reports: 0,
  notices: 0,
};
const MARKS: AlertMarks = { operatorLogId: 1, reportId: 1, noticeId: 1 };
const TOPIC: PhoneTopic = { kind: 'set', url: new URL('https://ntfy.example.org/your-topic') };
const TAKEN: PushResult = { taken: true };

/** What records each kind, and what an alert of it needs. */
const COUNT_OF: Readonly<Record<PhoneAlertKind, { count: keyof Counts; needs: number }>> = {
  'admin-sign-in': { count: 'adminSignIns', needs: 1 },
  'admin-passkey-added': { count: 'passkeysAdded', needs: 1 },
  'admin-passkey-confirmed': { count: 'passkeysConfirmed', needs: 1 },
  'admin-change-refused': { count: 'refusedChanges', needs: 1 },
  'admin-passkey-copied': { count: 'copiedPasskeys', needs: 1 },
  'admin-sign-ins-refused': { count: 'refusedSignIns', needs: REFUSED_SIGN_INS },
  'admin-addresses-refused': { count: 'refusedAddresses', needs: REFUSED_SIGN_INS },
  'admin-riders-shown-200': { count: 'ridersShown200', needs: 1 },
  'admin-riders-shown-1000': { count: 'ridersShown1000', needs: 1 },
  'admin-riders-shown-5000': { count: 'ridersShown5000', needs: 1 },
  report: { count: 'reports', needs: 1 },
  notice: { count: 'notices', needs: 1 },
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

  // What a stranger can fill, and what it must not hide.
  it.each([
    ['notice', 'report'],
    ['admin-addresses-refused', 'admin-sign-ins-refused'],
    ['admin-sign-ins-refused', 'admin-change-refused'],
  ] as const)('a flood of %s does not hold back a %s', async (noise, serious) => {
    const { happens } = world();
    await happens({});
    expect(await happens({ [COUNT_OF[noise].count]: 500 })).toEqual([PHONE_ALERTS[noise].several]);
    expect(
      await happens(
        { [COUNT_OF[noise].count]: 500, [COUNT_OF[serious].count]: COUNT_OF[serious].needs },
        1_000,
      ),
    ).toEqual([PHONE_ALERTS[serious].one]);
  });

  it('what needs no sign-in to the admin pages is at most 108 pushes a day, and refused changes 96', () => {
    const aDay = (kind: PhoneAlertKind) => (24 * 60 * 60_000) / PHONE_ALERTS[kind].quietMs;
    expect(
      aDay('report') +
        aDay('notice') +
        aDay('admin-sign-ins-refused') +
        aDay('admin-addresses-refused'),
    ).toBe(108);
    expect(aDay('admin-change-refused')).toBe(96);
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

  it('counts the two kinds apart: neither makes up the other’s five', async () => {
    const { happens } = world();
    await happens({});
    expect(
      await happens({
        refusedSignIns: REFUSED_SIGN_INS - 1,
        refusedAddresses: REFUSED_SIGN_INS - 1,
      }),
    ).toEqual([]);
    expect(await happens({ refusedAddresses: 1 }, 1_000)).toEqual([
      PHONE_ALERTS['admin-addresses-refused'].one,
    ]);
  });

  it('pushes at the FIRST change a signed-in session was refused', async () => {
    const { happens } = world();
    await happens({});
    expect(await happens({ refusedChanges: 1 })).toEqual([
      PHONE_ALERTS['admin-change-refused'].one,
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

describe('a push that never ends (#5124)', () => {
  /** Alerts whose sender answers nothing, whatever it is told, until `answers` is set. */
  function stuck(sendLimitMs?: number) {
    const state = { answers: false, counts: NONE, messages: [] as string[], lines: [] as string[] };
    const counters = new PhoneAlertCounters();
    const alerts = createPhoneAlerts({
      store: { alertActivity: () => Promise.resolve({ marks: MARKS, ...state.counts }) },
      topic: () => Promise.resolve(TOPIC),
      send: (_url, { message }) => {
        state.messages.push(message);
        return state.answers ? Promise.resolve(TAKEN) : new Promise(() => undefined);
      },
      now: () => 0,
      log: (line) => state.lines.push(line),
      counters,
      ...(sendLimitMs === undefined ? {} : { sendLimitMs }),
    });
    return { state, counters, alerts };
  }

  it('is a counted failure once its limit has passed, and the next check pushes', async () => {
    const { state, counters, alerts } = stuck(20);
    state.counts = { ...NONE, adminSignIns: 1 };
    await alerts.check();
    expect({ ...counters }).toEqual({ sent: 0, failed: 1 });
    expect(state.lines).toEqual(['{"event":"phone-alert","state":"failed","code":"timeout"}']);
    state.answers = true;
    state.counts = { ...NONE, reports: 1 };
    await alerts.check();
    expect(state.messages.at(-1)).toBe(PHONE_ALERTS.report.one);
    expect({ ...counters }).toEqual({ sent: 1, failed: 1 });
  });

  it('does not hold up a stop, though the sender ignores it', async () => {
    const { state, counters, alerts } = stuck();
    state.counts = { ...NONE, adminSignIns: 1 };
    void alerts.check();
    await alerts.stop(20);
    expect(counters.failed).toBeGreaterThanOrEqual(1);
    expect(state.lines.at(-1)).toBe('{"event":"phone-alert","state":"failed","code":"stopping"}');
  });

  it('a sender that throws is a counted failure too', async () => {
    const counters = new PhoneAlertCounters();
    const alerts = createPhoneAlerts({
      store: { alertActivity: () => Promise.resolve({ marks: MARKS, ...NONE, reports: 1 }) },
      topic: () => Promise.resolve(TOPIC),
      send: () => {
        throw new Error('https://ntfy.example.org/your-topic');
      },
      now: () => 0,
      log: () => undefined,
      counters,
    });
    await alerts.check();
    expect(counters.failed).toBe(1);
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
      // The one number a push holds is one of the three it is fixed at (#5119), never a count.
      const fixed = /^The admin pages have shown riders’ details (?:200|1,000|5,000) times in /;
      expect(`${title} ${message.replace(fixed, '')}`).not.toMatch(/[0-9@/<>{}$]|https?/);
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
