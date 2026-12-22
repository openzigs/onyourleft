// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The SMTP mailer (#3734), against an in-process TLS SMTP server
 * (`testing/smtp-fake.ts`) that presents a certificate made for this run.
 *
 * Every fixture is synthetic: `example.org` addresses, a loopback server, a
 * password that opens nothing.
 */

import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { RECOVER_PURPOSE } from '@onyourleft/domain';

import { sha256Hex } from '../auth/crypto.ts';
import {
  DEFAULT_LIMITS,
  OWED_NOTICE_MAX_AGE_SECONDS,
  RECOVERY_ADDRESS_HOLD_SECONDS,
  type IdentityLimits,
} from '../auth/identity.ts';
import {
  startIdentityInstance,
  testDevice,
  type IdentityInstance,
} from '../auth/identity-testing.ts';
import {
  confirmationMailText,
  mailMoment,
  recoveryMailText,
  recoveryNoticeText,
} from '../auth/recovery-mail.ts';
import { isProblem } from '../log.ts';
import { HttpCounters, renderMetrics } from '../metrics.ts';
import { openSqlStore } from '../store/open-sql-store.ts';
import type { SqlStore } from '../store/sql-store.ts';
import {
  createSmtpMailer,
  MailBudgetSpent,
  MailCounters,
  mailDayOf,
  MailNotSent,
  mailShares,
  recoveryPressureFrom,
  type MailBudgetStore,
  type SmtpMailerOptions,
} from './smtp-mailer.ts';
import type { SmtpSettings, SmtpTls } from './smtp-settings.ts';
import {
  selfSignedCertificate,
  startSmtpFake,
  type ReceivedMessage,
  type SmtpFake,
} from './testing/smtp-fake.ts';

const PASSWORD = 'synthetic-password-opens-nothing';
const ADDRESS = 'anna@example.org';
const TOKEN = 'ABCD-EFGH-JKLM';

const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((each) => each.close()));
});

async function fake(options: Parameters<typeof startSmtpFake>[0]): Promise<SmtpFake> {
  const started = await startSmtpFake(options);
  open.push(started);
  return started;
}

const unlimited: MailBudgetStore = {
  reserveMailSend: () => Promise.resolve(true),
  mailSendsOn: () => Promise.resolve(0),
};

function settingsFor(server: SmtpFake, tls: SmtpTls, dailyBudget = 80): SmtpSettings {
  return {
    host: '127.0.0.1',
    port: server.port,
    tls,
    user: 'mailer',
    password: PASSWORD,
    from: 'recovery@example.org',
    dailyBudget,
  };
}

interface Made {
  readonly mailer: ReturnType<typeof createSmtpMailer>;
  readonly lines: string[];
  readonly counters: MailCounters;
}

function mailerFor(
  server: SmtpFake,
  tls: SmtpTls,
  options: Partial<Omit<SmtpMailerOptions, 'log' | 'counters'>> = {},
): Made {
  const lines: string[] = [];
  const counters = new MailCounters();
  const mailer = createSmtpMailer({
    settings: settingsFor(server, tls),
    budget: unlimited,
    trustedCa: server.certificate.cert,
    ...options,
    log: (line) => lines.push(line),
    counters,
  });
  return { mailer, lines, counters };
}

/** The headers and the decoded body of a received message. */
function parsed(message: ReceivedMessage): { headers: string; body: Buffer } {
  const text = message.data.toString('latin1');
  const split = text.indexOf('\r\n\r\n');
  return {
    headers: text.slice(0, split),
    body: Buffer.from(text.slice(split + 4).replace(/\r\n/g, ''), 'base64'),
  };
}

const events = (lines: readonly string[]) =>
  lines.map((line) => JSON.parse(line) as Record<string, unknown>);

describe('the SMTP mailer sends the instance’s text and nothing else (#3734, ADR 0047 D-8)', () => {
  it.each(['implicit', 'starttls'] as const)(
    'over %s TLS: the body bytes received equal recovery-mail.ts’s, plain text, no link',
    async (tls) => {
      const server = await fake({ tls });
      const { mailer, lines, counters } = mailerFor(server, tls);
      const written = recoveryMailText(TOKEN);
      await mailer.send(ADDRESS, TOKEN, written);
      const confirmation = confirmationMailText(TOKEN, 1_790_000_000);
      await mailer.confirm(ADDRESS, TOKEN, confirmation);
      // #3743: the notice of a recovery, by the same road.
      const notice = recoveryNoticeText(['key_added', 'codes_replaced'], 1_790_000_000);
      await mailer.notice(ADDRESS, notice);

      expect(server.messages).toHaveLength(3);
      for (const [message, mail] of [
        [server.messages[0]!, written],
        [server.messages[1]!, confirmation],
        [server.messages[2]!, notice],
      ] as const) {
        expect(message.encrypted).toBe(true);
        expect(message.auth).toEqual({ user: 'mailer', pass: PASSWORD });
        expect(message.from).toBe('recovery@example.org');
        expect(message.to).toEqual([ADDRESS]);
        const { headers, body } = parsed(message);
        expect(body.equals(Buffer.from(mail.text, 'utf8'))).toBe(true);
        expect(headers).toContain(`Subject: ${mail.subject}`);
        expect(headers).toContain('Content-Type: text/plain; charset=utf-8');
        expect(headers).not.toMatch(/multipart|text\/html/i);
        expect(message.data.toString('latin1')).not.toMatch(/https?:|oyl:/i);
      }
      expect(counters).toMatchObject({ sent: 3, failed: 0, refused: 0 });
      expect(events(lines)).toEqual([
        { event: 'mail', state: 'sent' },
        { event: 'mail', state: 'sent' },
        { event: 'mail', state: 'sent' },
      ]);
    },
  );
});

describe('the SMTP mailer sends to one mailbox, the one it was given (#3734)', () => {
  it.each(['bob,alice@example.org', 'x<alice@evil.example>', 'a@example.org;b@example.org'])(
    'refuses %s before the budget and any connection, since nodemailer would read another address',
    async (address) => {
      const server = await fake({ tls: 'implicit' });
      let reserved = 0;
      const { mailer, lines, counters } = mailerFor(server, 'implicit', {
        budget: {
          reserveMailSend: () => {
            reserved += 1;
            return Promise.resolve(true);
          },
          mailSendsOn: () => Promise.resolve(0),
        },
      });
      await expect(mailer.send(address, TOKEN, recoveryMailText(TOKEN))).rejects.toBeInstanceOf(
        MailNotSent,
      );
      expect(reserved).toBe(0);
      expect(server.messages).toHaveLength(0);
      expect(counters).toMatchObject({ sent: 0, failed: 1 });
      expect(lines.join('')).not.toContain('alice');
    },
  );
});

describe('the SMTP mailer never sends in the clear, nor to a server it cannot verify (#3734)', () => {
  it('refuses a server that offers no STARTTLS: no AUTH and no address is ever sent', async () => {
    const server = await fake({ tls: 'plaintext' });
    const { mailer, counters, lines } = mailerFor(server, 'starttls');
    const sent = mailer.send(ADDRESS, TOKEN, recoveryMailText(TOKEN));
    await expect(sent).rejects.toBeInstanceOf(MailNotSent);
    expect(server.connections()).toBe(1);
    expect(server.commands).not.toContain('AUTH');
    expect(server.commands).not.toContain('MAIL');
    expect(server.commands).not.toContain('RCPT');
    expect(server.messages).toEqual([]);
    expect(counters).toMatchObject({ sent: 0, failed: 1 });
    expect(events(lines)).toEqual([{ event: 'mail', state: 'failed', code: 'tls' }]);
  });

  it.each(['implicit', 'starttls'] as const)(
    'over %s TLS, refuses a certificate it does not trust: nothing is sent',
    async (tls) => {
      const server = await fake({ tls });
      // Trusts another certificate authority: the server's is not vouched for.
      const { mailer, counters, lines } = mailerFor(server, tls, {
        trustedCa: selfSignedCertificate().cert,
      });
      await expect(mailer.send(ADDRESS, TOKEN, recoveryMailText(TOKEN))).rejects.toBeInstanceOf(
        MailNotSent,
      );
      expect(server.commands).not.toContain('AUTH');
      expect(server.commands).not.toContain('MAIL');
      expect(server.messages).toEqual([]);
      expect(counters.failed).toBe(1);
      // Logged as what it is: the certificate, not the network.
      expect(events(lines)).toEqual([{ event: 'mail', state: 'failed', code: 'tls' }]);
    },
  );

  it.each(['implicit', 'starttls'] as const)(
    'over %s TLS, refuses a certificate it trusts that was issued for another name: nothing is sent',
    async (tls) => {
      // The certificate is the one the mailer trusts, but it names only
      // `mail.example.org`, and the mailer connects to the loopback address.
      const server = await fake({
        tls,
        certificate: selfSignedCertificate('mail.example.org', { loopback: false }),
      });
      const { mailer, counters, lines } = mailerFor(server, tls);
      await expect(mailer.send(ADDRESS, TOKEN, recoveryMailText(TOKEN))).rejects.toMatchObject({
        name: 'MailNotSent',
        code: 'tls',
      });
      expect(server.commands).not.toContain('AUTH');
      expect(server.commands).not.toContain('MAIL');
      expect(server.messages).toEqual([]);
      expect(counters.failed).toBe(1);
      expect(events(lines)).toEqual([{ event: 'mail', state: 'failed', code: 'tls' }]);
    },
  );

  it.each(['implicit', 'starttls'] as const)(
    'over %s TLS, greets as the mail-from domain, never the machine’s host name',
    async (tls) => {
      const server = await fake({ tls });
      const { mailer } = mailerFor(server, tls);
      await mailer.send(ADDRESS, TOKEN, recoveryMailText(TOKEN));
      expect(server.greetedAs.length).toBeGreaterThan(0);
      for (const name of server.greetedAs) expect(name).toBe('example.org');
    },
  );

  it.each(['implicit', 'starttls'] as const)(
    'over %s TLS, logs in even when a verified server advertises no AUTH, so it never sends unauthenticated (#3906)',
    async (tls) => {
      // A host and port pointed at a receiving MX server: its certificate
      // verifies, it advertises no AUTH, and it would take mail for its own
      // domain from anyone.
      const server = await fake({ tls, offersAuth: false });
      const { mailer, counters, lines } = mailerFor(server, tls);
      await expect(mailer.send(ADDRESS, TOKEN, recoveryMailText(TOKEN))).rejects.toMatchObject({
        name: 'MailNotSent',
        code: 'auth',
      });
      expect(server.commands).toContain('AUTH');
      expect(server.commands).not.toContain('MAIL');
      expect(server.commands).not.toContain('RCPT');
      expect(server.messages).toEqual([]);
      expect(counters).toMatchObject({ sent: 0, failed: 1 });
      expect(events(lines)).toEqual([{ event: 'mail', state: 'failed', code: 'auth' }]);
    },
  );

  it('gives up on a server that never greets, by its greeting timeout', async () => {
    const server = await fake({ tls: 'implicit', silent: true });
    const { mailer, lines } = mailerFor(server, 'implicit', {
      timeouts: { connectMs: 300, greetingMs: 300 },
    });
    const sent = mailer.send(ADDRESS, TOKEN, recoveryMailText(TOKEN));
    await expect(sent).rejects.toMatchObject({ name: 'MailNotSent', code: 'timeout' });
    expect(events(lines)).toEqual([{ event: 'mail', state: 'failed', code: 'timeout' }]);
  });
});

describe('the SMTP mailer’s log lines and metrics name no rider (#3734)', () => {
  it('after a send and after a failed send, the log holds no address, token, subject, body or password', async () => {
    const server = await fake({ tls: 'implicit' });
    const { mailer, lines, counters } = mailerFor(server, 'implicit');
    const written = recoveryMailText(TOKEN);
    await mailer.send(ADDRESS, TOKEN, written);
    server.rejectAt('rcpt');
    const failed = mailer.send('bob@example.org', TOKEN, written);
    // What is thrown upward carries none of it either.
    const error = await failed.then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(MailNotSent);
    expect(counters).toMatchObject({ sent: 1, failed: 1 });
    expect(events(lines)).toEqual([
      { event: 'mail', state: 'sent' },
      { event: 'mail', state: 'failed', code: 'refused-by-server' },
    ]);
    const logged = `${lines.join('\n')}\n${String(error)}\n${JSON.stringify(error)}`;
    for (const secret of [
      ADDRESS,
      'bob@example.org',
      'recovery@example.org',
      TOKEN,
      written.subject,
      written.text.split('\n')[0]!,
      PASSWORD,
      '127.0.0.1',
      'example.org',
    ]) {
      expect(logged).not.toContain(secret);
    }
  });

  it('counts sends, failures, budget refusals, queue drops and capped recovery codes in /metrics with no label, so no address', () => {
    const counters = new MailCounters();
    counters.sent = 3;
    counters.failed = 2;
    counters.refused = 1;
    counters.dropped = 4;
    counters.capped = 5;
    const metrics = renderMetrics([], new HttpCounters(), undefined, counters);
    expect(metrics).toContain('\noyl_mail_sent_total 3\n');
    expect(metrics).toContain('\noyl_mail_failed_total 2\n');
    expect(metrics).toContain('\noyl_mail_budget_refused_total 1\n');
    // #3781: what the full mail queue dropped.
    expect(metrics).toContain('\n# TYPE oyl_mail_queue_dropped_total counter\n');
    expect(metrics).toContain('\noyl_mail_queue_dropped_total 4\n');
    // The Fable review of #3796: what the per-athlete cap dropped.
    expect(metrics).toContain('\n# TYPE oyl_mail_recovery_capped_total counter\n');
    expect(metrics).toContain('\noyl_mail_recovery_capped_total 5\n');
    const mailLines = metrics.split('\n').filter((line) => line.startsWith('oyl_mail_'));
    expect(mailLines).toHaveLength(5);
    for (const line of mailLines) expect(line).not.toMatch(/[{}@]/);
    expect(metrics).not.toContain('@');
    // No mailer configured: no mail metrics at all.
    expect(renderMetrics([], new HttpCounters())).not.toContain('oyl_mail_');
  });
});

describe('the global daily send budget (#3734, #3508’s ruling of 2026-12-04)', () => {
  it('over it, a send is refused before any connection; the count survives a restart; the next day sends again', async () => {
    const server = await fake({ tls: 'implicit' });
    const path = join(await mkdtemp(join(tmpdir(), 'oyl-mail-budget-')), 'instance.sqlite');
    const clock = { ms: Date.UTC(2026, 11, 5, 23, 0) };
    const now = () => clock.ms;
    const withStore = (store: SqlStore) =>
      mailerFor(server, 'implicit', {
        // A budget of 3: recovery codes may take 2 of it (the third is the notices').
        settings: settingsFor(server, 'implicit', 3),
        budget: store,
        now,
      });

    let store = await openSqlStore(path);
    const first = withStore(store);
    await first.mailer.send(ADDRESS, TOKEN, recoveryMailText(TOKEN));
    await first.mailer.send(ADDRESS, TOKEN, recoveryMailText(TOKEN));
    expect(server.connections()).toBe(2);
    await expect(first.mailer.send(ADDRESS, TOKEN, recoveryMailText(TOKEN))).rejects.toBeInstanceOf(
      MailBudgetSpent,
    );
    // Refused BEFORE connecting: the server saw nothing more.
    expect(server.connections()).toBe(2);
    expect(server.messages).toHaveLength(2);
    expect(first.counters).toMatchObject({ sent: 2, refused: 1 });
    expect(events(first.lines).at(-1)).toEqual({ event: 'mail', state: 'refused', code: 'budget' });

    // A restart: a new store on the same file, a new mailer, counters at zero.
    await store.close();
    store = await openSqlStore(path);
    const restarted = withStore(store);
    await expect(
      restarted.mailer.send(ADDRESS, TOKEN, recoveryMailText(TOKEN)),
    ).rejects.toBeInstanceOf(MailBudgetSpent);
    expect(server.connections()).toBe(2);
    expect(restarted.counters.refused).toBe(1);

    // The next UTC day, the budget is new.
    clock.ms += 2 * 60 * 60 * 1000;
    expect(mailDayOf(clock.ms)).toBe('2026-12-06');
    await restarted.mailer.send(ADDRESS, TOKEN, recoveryMailText(TOKEN));
    expect(server.connections()).toBe(3);
    expect(restarted.counters.sent).toBe(1);
    await store.close();
  });

  it('each kind stops at its share: a confirmation first, then a recovery code, and a notice still goes', async () => {
    expect(mailShares(80)).toEqual({ confirmation: 52, recovery: 72, notice: 80 });
    expect(mailShares(4)).toEqual({ confirmation: 2, recovery: 3, notice: 4 });
    expect(mailShares(1)).toEqual({ confirmation: 0, recovery: 0, notice: 1 });
    const server = await fake({ tls: 'implicit' });
    const path = join(await mkdtemp(join(tmpdir(), 'oyl-mail-budget-')), 'instance.sqlite');
    const store = await openSqlStore(path);
    try {
      const { mailer, counters } = mailerFor(server, 'implicit', {
        settings: settingsFor(server, 'implicit', 4),
        budget: store,
        now: () => Date.UTC(2026, 11, 5, 12, 0),
      });
      const confirmation = () =>
        mailer.confirm(ADDRESS, TOKEN, confirmationMailText(TOKEN, 1_790_000_000));
      const code = () => mailer.send(ADDRESS, TOKEN, recoveryMailText(TOKEN));
      const notice = () => mailer.notice(ADDRESS, recoveryNoticeText(['key_added'], 1_790_000_000));
      for (let n = 0; n < 2; n += 1) await confirmation();
      await expect(confirmation()).rejects.toBeInstanceOf(MailBudgetSpent);
      // The share the confirmations could not reach is the recovery code's…
      await code();
      await expect(code()).rejects.toBeInstanceOf(MailBudgetSpent);
      // A rename's notice (#4149) stops where a code does: the last place is
      // the notice of a recovery's alone (the Fable review of #4252)…
      await expect(
        mailer.notice(ADDRESS, recoveryNoticeText(['username_set'], 1_790_000_000), 'recovery'),
      ).rejects.toBeInstanceOf(MailBudgetSpent);
      // …and the last of the budget is the notice's.
      await notice();
      await expect(notice()).rejects.toBeInstanceOf(MailBudgetSpent);
      expect(server.connections()).toBe(4);
      expect(counters).toMatchObject({ sent: 4, refused: 4 });
    } finally {
      await store.close();
    }
  });

  it('two sends racing for the last place take it once', async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'oyl-mail-budget-')), 'instance.sqlite');
    const store = await openSqlStore(path);
    try {
      expect(await store.reserveMailSend('2026-12-05', 2)).toBe(true);
      const raced = await Promise.all([
        store.reserveMailSend('2026-12-05', 2),
        store.reserveMailSend('2026-12-05', 2),
      ]);
      expect(raced.filter(Boolean)).toHaveLength(1);
      // A later day deletes the earlier day's row, and starts from one.
      expect(await store.reserveMailSend('2026-12-06', 1)).toBe(true);
      expect(await store.reserveMailSend('2026-12-06', 1)).toBe(false);
    } finally {
      await store.close();
    }
  });
});

describe('POST /v1/auth/recover/email over the SMTP mailer (#3734)', () => {
  let world: IdentityInstance | undefined;
  afterEach(async () => {
    await world?.close();
    world = undefined;
  });

  /**
   * An instance whose email recovery is the real SMTP mailer at `server`,
   * and Anna, whose address is confirmed and past its week's hold.
   */
  async function annaWithAddress(server: SmtpFake, dailyBudget: number, limits?: IdentityLimits) {
    const lines: string[] = [];
    const counters = new MailCounters();
    // The mailer counts its budget by the world's clock, so a run that
    // crosses midnight UTC cannot hand it a fresh day mid-test.
    const made: { world?: IdentityInstance } = {};
    const w = await startIdentityInstance({
      ...(limits === undefined ? {} : { limits }),
      emailRecovery: (store) =>
        createSmtpMailer({
          settings: settingsFor(server, 'implicit', dailyBudget),
          budget: store,
          trustedCa: server.certificate.cert,
          log: (line) => lines.push(line),
          counters,
          now: () => made.world?.clock.ms ?? 0,
        }),
    });
    made.world = w;
    world = w;
    const signed = await w.signIn(await testDevice(), { recoveryEmail: ADDRESS });
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    const athleteId = signed.body.athleteId as string;
    const mailed = parsed(server.messages.at(-1)!).body.toString('utf8');
    const code = /Your confirmation code: (\S+)/.exec(mailed)?.[1];
    const confirmed = await w.call('POST', '/v1/auth/recovery-email/confirm', {
      token: signed.body.sessionToken as string,
      body: { token: code },
    });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(204);
    w.clock.ms += (RECOVERY_ADDRESS_HOLD_SECONDS + 1) * 1000;
    const recoveryCodes = signed.body.recoveryCodes as string[];
    return { w, athleteId, lines, counters, recoveryCodes };
  }

  const ask = (w: IdentityInstance, address: string) =>
    w.call('POST', '/v1/auth/recover/email', { body: { address } });

  const tokensOf = (w: IdentityInstance, athleteId: string) =>
    w.freshRead((store) => store.listEmailRecoveryTokens(athleteId));

  it('a sent mail stores the token it carries, and it recovers the account', async () => {
    const server = await fake({ tls: 'implicit' });
    const { w, athleteId } = await annaWithAddress(server, 80);
    expect((await ask(w, ADDRESS)).status).toBe(204);
    const mailed = parsed(server.messages.at(-1)!).body.toString('utf8');
    const token = /Your recovery code: (\S+)/.exec(mailed)?.[1] ?? '';
    expect((await tokensOf(w, athleteId)).map((each) => each.tokenSha256)).toEqual([
      await sha256Hex(token.replace(/-/g, '')),
    ]);
    const device = await testDevice();
    const recovered = await w.call('POST', '/v1/auth/recover', {
      body: {
        ...(await device.statement(await w.nonceFor(device), { purpose: RECOVER_PURPOSE })),
        emailToken: token,
      },
    });
    expect(recovered.body).toEqual({ athleteId });
  });

  it('a failed send stores nothing, and answers exactly as an unknown address does', async () => {
    const server = await fake({ tls: 'implicit' });
    const { w, athleteId, lines, counters } = await annaWithAddress(server, 80);
    server.rejectAt('rcpt');
    const known = await ask(w, ADDRESS);
    const unknown = await ask(w, 'nobody@example.org');
    expect(known).toEqual(unknown);
    expect(known.status).toBe(204);
    expect(counters.failed).toBe(1);
    expect(await tokensOf(w, athleteId)).toEqual([]);
    const logged = `${lines.join('\n')}\n${w.instance.lines.join('\n')}`;
    expect(logged).not.toContain(ADDRESS);
    expect(events(lines).at(-1)).toEqual({
      event: 'mail',
      state: 'failed',
      code: 'refused-by-server',
    });
  });

  /** A rider who registers giving `address`: one confirmation mail, by the registration path. */
  const registersWith = async (w: IdentityInstance, address: string) => {
    const signed = await w.signIn(await testDevice(), { recoveryEmail: address });
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    return signed.body.sessionToken as string;
  };

  const give = (w: IdentityInstance, token: string, address: string) =>
    w.call('POST', '/v1/auth/recovery-email', { token, body: { address } });

  it('a send over the budget connects to nothing, stores nothing, and answers as an unknown address does', async () => {
    const server = await fake({ tls: 'implicit' });
    // A budget of 4 a day: confirmations may take 2 of it, recovery codes 3.
    const { w, athleteId, counters } = await annaWithAddress(server, 4);
    for (const n of [1, 2]) await registersWith(w, `made-up-${String(n)}@example.org`);
    expect((await ask(w, ADDRESS)).status).toBe(204);
    expect(await tokensOf(w, athleteId)).toHaveLength(1);
    // The recovery codes' three are spent.
    const connections = server.connections();
    const known = await ask(w, ADDRESS);
    const unknown = await ask(w, 'nobody@example.org');
    expect(known).toEqual(unknown);
    expect(server.connections()).toBe(connections);
    expect(counters.refused).toBe(1);
    expect(await tokensOf(w, athleteId)).toHaveLength(1);
  });

  it('one account can give three addresses a day, and the fourth is rate_limited and mails nothing', async () => {
    const server = await fake({ tls: 'implicit' });
    // The instance's own limits, the daily count among them.
    const { w } = await annaWithAddress(server, 80, DEFAULT_LIMITS);
    const mallory = await registersWith(w, 'mallory@example.org');
    const mailed = server.messages.length;
    const statuses: number[] = [];
    for (let n = 0; n < 5; n += 1) {
      // An hour apart, so the hourly limit is not what stops her.
      w.clock.ms += 60 * 60_000;
      statuses.push((await give(w, mallory, `made-up-${String(n)}@example.org`)).status);
    }
    expect(statuses).toEqual([204, 204, 204, 429, 429]);
    expect(server.messages.length).toBe(mailed + 3);
  });

  it('accounts spending every confirmation they may cannot stop another rider’s recovery mail', async () => {
    const server = await fake({ tls: 'implicit' });
    // A budget of 8: confirmations may take 5 of it. Anna's own was mailed a
    // week ago, on a day of its own.
    const { w, athleteId, counters } = await annaWithAddress(server, 8, DEFAULT_LIMITS);
    const accounts = [
      await registersWith(w, 'made-up-a@example.org'),
      await registersWith(w, 'made-up-b@example.org'),
    ];
    const answers = [];
    for (const [i, token] of accounts.entries()) {
      for (let n = 0; n < 3; n += 1) {
        answers.push(await give(w, token, `made-up-${String(i)}-${String(n)}@example.org`));
      }
    }
    // The two registrations' and three more: the confirmation share is spent,
    // and the next is refused the way a rate limit is (not a 500, which
    // would show a signed-in caller where the budget stands).
    expect(answers.map((each) => each.status)).toEqual([204, 204, 204, 429, 429, 429]);
    expect(answers.at(-1)?.body).toEqual({
      error: { code: 'rate_limited', message: 'Too many requests. Wait and try again.' },
    });
    expect(counters.refused).toBe(3);
    const mailed = server.messages.length;
    // Anna, who has lost her devices, is still mailed her recovery code.
    expect((await ask(w, ADDRESS)).status).toBe(204);
    expect(server.messages.length).toBe(mailed + 1);
    expect(parsed(server.messages.at(-1)!).body.toString('utf8')).toMatch(/Your recovery code: /);
    expect(await tokensOf(w, athleteId)).toHaveLength(1);
  });

  it('under pressure, one athlete is mailed at most three more recovery codes that UTC day, whichever address, each drop a problem line and counted, and another rider still gets hers (#3781)', async () => {
    const server = await fake({ tls: 'implicit' });
    // A budget of 10: recovery codes may take 9 of it, and the share is
    // under pressure from a count of 5. The per-address limits are lifted, so
    // the per-athlete cap is the only thing that could stop Mallory spending
    // all nine on her own two addresses.
    expect(recoveryPressureFrom(10)).toBe(5);
    const limits: IdentityLimits = {
      ...DEFAULT_LIMITS,
      emailRecoveryPerAddress: { limit: 100, windowMs: 60 * 60_000 },
      emailRecoveryPerRequester: { limit: 100, windowMs: 60 * 60_000 },
      registrationPerAddress: { limit: 100, windowMs: 60 * 60_000 },
      sessionlessSealedPerAddress: { limit: 1000, windowMs: 60_000 },
      sealedPerSession: { limit: 1000, windowMs: 60_000 },
    };
    const { w, athleteId, lines, counters } = await annaWithAddress(server, 10, limits);
    // Mallory holds two addresses, both confirmed.
    const mallory = await w.signIn(await testDevice(), { recoveryEmail: 'mallory@example.org' });
    expect(mallory.status, JSON.stringify(mallory.body)).toBe(200);
    const malloryToken = mallory.body.sessionToken as string;
    const confirmLatest = async () => {
      const mailed = parsed(server.messages.at(-1)!).body.toString('utf8');
      const confirmed = await w.call('POST', '/v1/auth/recovery-email/confirm', {
        token: malloryToken,
        body: { token: /Your confirmation code: (\S+)/.exec(mailed)?.[1] },
      });
      expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(204);
    };
    await confirmLatest();
    expect((await give(w, malloryToken, 'mallory-2@example.org')).status).toBe(204);
    await confirmLatest();
    // Past both holds, and a minute into a UTC day, so every ask is in it.
    w.clock.ms += (RECOVERY_ADDRESS_HOLD_SECONDS + 1) * 1000;
    w.clock.ms = (Math.floor(w.clock.ms / 86_400_000) + 1) * 86_400_000 + 60_000;
    const mailed = server.messages.length;
    const answers: number[] = [];
    for (let n = 0; n < 6; n += 1) {
      for (const address of ['mallory@example.org', 'mallory-2@example.org']) {
        answers.push((await ask(w, address)).status);
      }
    }
    // Every ask answered alike: the cap is counted after the answer.
    expect(answers).toEqual(Array.from({ length: 12 }, () => 204));
    // Five go before the share is under pressure, three more under it, and
    // the last four are dropped by the cap: each a problem line, counted.
    expect(server.messages.length).toBe(mailed + 8);
    expect(counters.capped).toBe(4);
    const capped = events(lines).filter((line) => line.code === 'athlete-cap');
    expect(capped).toEqual(
      Array.from({ length: 4 }, () => ({ event: 'mail', state: 'refused', code: 'athlete-cap' })),
    );
    expect(capped.every((line) => isProblem(line))).toBe(true);
    expect(lines.join('\n')).not.toContain('mallory');
    // Anna, who has lost her devices, is still mailed her code.
    expect((await ask(w, ADDRESS)).status).toBe(204);
    expect(server.messages.length).toBe(mailed + 9);
    expect(server.messages.at(-1)?.to).toEqual([ADDRESS]);
    expect(await tokensOf(w, athleteId)).toHaveLength(1);
    // The next UTC day, Mallory may be mailed again.
    w.clock.ms += 86_400_000;
    expect((await ask(w, 'mallory@example.org')).status).toBe(204);
    expect(server.messages.length).toBe(mailed + 10);
  });

  it('a caller with no account who asks three times for a rider’s address cannot stop her own recovery mail (#3781, the Fable review of #3796)', async () => {
    const server = await fake({ tls: 'implicit' });
    // The instance's own limits and an ordinary day's budget.
    const { w, athleteId, lines, counters } = await annaWithAddress(server, 80, DEFAULT_LIMITS);
    // The first minute of a UTC day: a stranger asks for Anna's address three
    // times, as many as one requester may ask for it in an hour (#4201).
    w.clock.ms = (Math.floor(w.clock.ms / 86_400_000) + 1) * 86_400_000 + 1_000;
    const mailed = server.messages.length;
    for (let n = 0; n < 3; n += 1) expect((await ask(w, ADDRESS)).status).toBe(204);
    expect(server.messages.length).toBe(mailed + 3);
    // Anna asks an hour later, and again an hour after that: each is mailed.
    for (const hour of [1, 2]) {
      w.clock.ms += 60 * 60_000;
      expect((await ask(w, ADDRESS)).status).toBe(204);
      expect(server.messages.length).toBe(mailed + 3 + hour);
      expect(server.messages.at(-1)?.to).toEqual([ADDRESS]);
    }
    expect(await tokensOf(w, athleteId)).toHaveLength(5);
    expect(counters.capped).toBe(0);
    expect(events(lines).filter((line) => line.code === 'athlete-cap')).toEqual([]);
  });

  /** Anna's account recovered on a new device with one of her recovery codes: `200`. */
  const recoverWithCode = async (w: IdentityInstance, recoveryCode: string) => {
    const device = await testDevice();
    const statement = await device.statement(await w.nonceFor(device), {
      purpose: RECOVER_PURPOSE,
      issuedAt: Math.floor(w.clock.ms / 1000),
    });
    const recovered = await w.call('POST', '/v1/auth/recover', {
      body: { ...statement, recoveryCode },
    });
    expect(recovered.status, JSON.stringify(recovered.body)).toBe(200);
  };

  /** Spend the day's count up to `count`, as other mail would have. */
  const spendTo = async (w: IdentityInstance, count: number) => {
    const day = mailDayOf(w.clock.ms);
    for (let n = 0; n < count; n += 1) {
      expect(await w.freshRead((store) => store.reserveMailSend(day, count))).toBe(true);
    }
  };

  const noticesAt = (server: SmtpFake) =>
    server.messages
      .map((message) => parsed(message).body.toString('utf8'))
      .filter((body) => body.includes('uses this address for recovery has changed'));

  it('with every other kind’s share spent, a recovery still tells the rider at once', async () => {
    const server = await fake({ tls: 'implicit' });
    // A budget of 10: recovery codes stop at 9, and the tenth is the notices'.
    const { w, recoveryCodes } = await annaWithAddress(server, 10);
    await spendTo(w, 9);
    await recoverWithCode(w, recoveryCodes[0]!);
    expect(noticesAt(server)).toHaveLength(1);
    expect(server.messages.at(-1)?.to).toEqual([ADDRESS]);
    expect(await w.freshRead((store) => store.listOwedRecoveryNotices(10))).toEqual([]);
  });

  it('with the whole budget spent, the notice is owed, and goes the next UTC day with the moment it happened', async () => {
    const server = await fake({ tls: 'implicit' });
    const { w, athleteId, recoveryCodes, counters } = await annaWithAddress(server, 10);
    await spendTo(w, 10);
    const at = Math.floor(w.clock.ms / 1000);
    await recoverWithCode(w, recoveryCodes[0]!);
    // Refused by the budget: nothing sent, and kept owed where a restart keeps it.
    expect(noticesAt(server)).toEqual([]);
    expect(counters.refused).toBe(1);
    const owed = await w.freshRead((store) => store.listOwedRecoveryNotices(10));
    expect(owed).toEqual([{ athleteId, address: ADDRESS, changes: ['key_added'], at }]);
    // A try the same day is refused again, and the notice stays owed.
    w.identity.sendOwedNotices();
    await w.identity.mailSettled();
    expect(noticesAt(server)).toEqual([]);
    expect(await w.freshRead((store) => store.listOwedRecoveryNotices(10))).toEqual(owed);
    // The next UTC day the budget is new: the instance's hourly try sends it.
    w.clock.ms = (Math.floor(w.clock.ms / 86_400_000) + 1) * 86_400_000 + 60_000;
    w.identity.sendOwedNotices();
    await w.identity.mailSettled();
    const [notice] = noticesAt(server);
    expect(notice).toContain(`On ${mailMoment(at)}:`);
    expect(notice).toContain('a new device was added to the account, by recovery');
    expect(server.messages.at(-1)?.to).toEqual([ADDRESS]);
    expect(await w.freshRead((store) => store.listOwedRecoveryNotices(10))).toEqual([]);
    // Settled: a later try sends nothing more.
    w.identity.sendOwedNotices();
    await w.identity.mailSettled();
    expect(noticesAt(server)).toHaveLength(1);
  });

  it('a notice owed past the age limit is deleted unsent, even with the budget free again (#3781)', async () => {
    const server = await fake({ tls: 'implicit' });
    const { w, recoveryCodes, counters } = await annaWithAddress(server, 10);
    await spendTo(w, 10);
    const at = Math.floor(w.clock.ms / 1000);
    await recoverWithCode(w, recoveryCodes[0]!);
    expect(counters.refused).toBe(1);
    expect(await w.freshRead((store) => store.listOwedRecoveryNotices(10))).toHaveLength(1);
    // A week and a second on: a new day's budget, which would send it.
    w.clock.ms = (at + OWED_NOTICE_MAX_AGE_SECONDS + 1) * 1000;
    const connections = server.connections();
    w.identity.sendOwedNotices();
    await w.identity.mailSettled();
    expect(noticesAt(server)).toEqual([]);
    expect(server.connections()).toBe(connections);
    expect(await w.freshRead((store) => store.listOwedRecoveryNotices(10))).toEqual([]);
  });
});
