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
import { RECOVERY_ADDRESS_HOLD_SECONDS } from '../auth/identity.ts';
import {
  startIdentityInstance,
  testDevice,
  type IdentityInstance,
} from '../auth/identity-testing.ts';
import { confirmationMailText, recoveryMailText } from '../auth/recovery-mail.ts';
import { HttpCounters, renderMetrics } from '../metrics.ts';
import { openSqlStore } from '../store/open-sql-store.ts';
import type { SqlStore } from '../store/sql-store.ts';
import {
  createSmtpMailer,
  MailBudgetSpent,
  MailCounters,
  mailDayOf,
  MailNotSent,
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

const unlimited: MailBudgetStore = { reserveMailSend: () => Promise.resolve(true) };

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

      expect(server.messages).toHaveLength(2);
      for (const [message, mail] of [
        [server.messages[0]!, written],
        [server.messages[1]!, confirmation],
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
      expect(counters).toMatchObject({ sent: 2, failed: 0, refused: 0 });
      expect(events(lines)).toEqual([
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
      const { mailer, counters } = mailerFor(server, tls, {
        trustedCa: selfSignedCertificate().cert,
      });
      await expect(mailer.send(ADDRESS, TOKEN, recoveryMailText(TOKEN))).rejects.toBeInstanceOf(
        MailNotSent,
      );
      expect(server.commands).not.toContain('AUTH');
      expect(server.commands).not.toContain('MAIL');
      expect(server.messages).toEqual([]);
      expect(counters.failed).toBe(1);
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

  it('counts sends, failures and budget refusals in /metrics with no label, so no address', () => {
    const counters = new MailCounters();
    counters.sent = 3;
    counters.failed = 2;
    counters.refused = 1;
    const metrics = renderMetrics([], new HttpCounters(), undefined, counters);
    expect(metrics).toContain('\noyl_mail_sent_total 3\n');
    expect(metrics).toContain('\noyl_mail_failed_total 2\n');
    expect(metrics).toContain('\noyl_mail_budget_refused_total 1\n');
    const mailLines = metrics.split('\n').filter((line) => line.startsWith('oyl_mail_'));
    expect(mailLines).toHaveLength(3);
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
        settings: settingsFor(server, 'implicit', 2),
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
  async function annaWithAddress(server: SmtpFake, dailyBudget: number) {
    const lines: string[] = [];
    const counters = new MailCounters();
    const w = await startIdentityInstance({
      emailRecovery: (store) =>
        createSmtpMailer({
          settings: settingsFor(server, 'implicit', dailyBudget),
          budget: store,
          trustedCa: server.certificate.cert,
          log: (line) => lines.push(line),
          counters,
        }),
    });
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
    return { w, athleteId, lines, counters };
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

  it('a send over the budget connects to nothing, stores nothing, and answers as an unknown address does', async () => {
    const server = await fake({ tls: 'implicit' });
    // The confirmation mail spends the day's one send.
    const { w, athleteId, counters } = await annaWithAddress(server, 1);
    const connections = server.connections();
    const known = await ask(w, ADDRESS);
    const unknown = await ask(w, 'nobody@example.org');
    expect(known).toEqual(unknown);
    expect(server.connections()).toBe(connections);
    expect(counters.refused).toBe(1);
    expect(await tokensOf(w, athleteId)).toEqual([]);
  });
});
