// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The SMTP mailer (#3734): a {@link RecoveryMailer} over any provider's SMTP
 * submission port, with a global daily send budget.
 *
 * The only module that imports `nodemailer` (ADR 0037 D-9's 2026-12-05 row).
 * It is the Node adapter's; the room core and the Durable Object adapter do
 * not reach it.
 *
 * ## What it guarantees
 *
 * - **TLS, always, with the certificate verified.** `implicit` is TLS from
 *   the first byte (port 465); `starttls` is RFC 3207 with `requireTLS`, so a
 *   server that does not offer STARTTLS is refused before AUTH and before any
 *   address is sent. There is no plaintext setting: `smtp-settings.ts`
 *   refuses to start with one. `rejectUnauthorized` is never turned off.
 * - **Timeouts on every step**: connecting, the server's greeting, and an
 *   idle socket during a send ({@link SMTP_TIMEOUTS}).
 * - **The instance's text, as it is** (ADR 0047 D-8): the subject and the
 *   plain-text body `auth/recovery-mail.ts` wrote, base64 so no line is
 *   rewrapped or re-encoded, and nothing else: no HTML part, no link.
 * - **A global daily send budget** (#3508's ruling of 2026-12-04: about 80 a
 *   day under a provider's 100). Each send takes one from the day's count in
 *   the DATABASE ({@link MailBudgetStore}) before any connection is opened, so
 *   the count survives a restart. A send over it throws
 *   {@link MailBudgetSpent} and connects to nothing; the caller stores
 *   nothing for it. A send that fails still spent its place: the provider may
 *   have counted it.
 * - **Confirmation mail cannot spend the recovery mail's share, and neither
 *   can spend the notices'** (the Fable reviews of #3769 and #3773). Every
 *   mail counts against the one day's count, but each kind is refused once
 *   the count reaches its {@link mailShares} number. A confirmation is mailed
 *   to an address the CALLER chose, so without this one account (or a few)
 *   could spend the day and leave every rider who has lost their devices with
 *   no recovery mail until midnight UTC, and no notice of a recovery either.
 * - **Always authenticated** (#3906): `forceAuth`, so a server that
 *   advertises no AUTH (a receiving MX server the settings were pointed at
 *   by mistake) is asked to log in anyway, refuses, and gets no mail.
 * - **The EHLO name is the mail-from domain**, never the machine's host name,
 *   which nodemailer would otherwise send and many relays copy into the
 *   `Received:` header every recipient can read.
 * - **Nothing about a rider in a log line or a metric.** A line says `sent`,
 *   `failed` with a fixed code, or `refused`; never the address, the token,
 *   the subject or the body, and never the transport's error message, which
 *   quotes the server and the server quotes the address. What is thrown
 *   upward carries no message either.
 */

import nodemailer from 'nodemailer';
import addressparser from 'nodemailer/lib/addressparser';
import type { RecoveryMailer } from '../auth/identity.ts';
import type { RecoveryMailText } from '../auth/recovery-mail.ts';
import { logEvent, type LogSink } from '../log.ts';
import type { SmtpSettings } from './smtp-settings.ts';

/** Milliseconds: connecting, the server's greeting, and silence during a send. */
export const SMTP_TIMEOUTS: Readonly<Record<'connectMs' | 'greetingMs' | 'socketMs', number>> = {
  connectMs: 10_000,
  greetingMs: 10_000,
  socketMs: 30_000,
};

/** The day's count of sends, kept where a restart cannot lose it (`store/sql-store.ts`). */
export interface MailBudgetStore {
  /**
   * Takes one send from `day`'s budget of `limit`: `true` if there was one
   * left, and it is now spent; `false`, changing nothing, if there was not.
   */
  reserveMailSend(day: string, limit: number): Promise<boolean>;
  /** How many sends `day`'s budget has taken so far: `0` for a day with none (#3781). */
  mailSendsOn(day: string): Promise<number>;
}

/** `/metrics`' mail counters (`metrics.ts`). In memory: they restart at zero, as counters do. */
export class MailCounters {
  sent = 0;
  failed = 0;
  refused = 0;
  /** Mails the identity's queue dropped as `queue-full` (#3781, `auth/mail-queue.ts`). */
  dropped = 0;
  /** Recovery codes the per-athlete cap dropped as `athlete-cap` (#3781, the Fable review of #3796). */
  capped = 0;
}

/** A send refused by the day's budget: nothing was connected to and nothing sent. */
export class MailBudgetSpent extends Error {
  override readonly name = 'MailBudgetSpent';
  constructor() {
    super('the day’s mail budget is spent');
  }
}

/** A send that failed. Its message is fixed: the transport's own named the server's reply. */
export class MailNotSent extends Error {
  override readonly name = 'MailNotSent';
  readonly code: MailFailure;
  constructor(code: MailFailure) {
    super('the mail was not sent');
    this.code = code;
  }
}

/** Why a send failed, as a log line and nothing else names it. */
export type MailFailure =
  'timeout' | 'connection' | 'tls' | 'auth' | 'refused-by-server' | 'protocol' | 'other';

/**
 * Node's own codes for a certificate the mailer refused (an untrusted issuer,
 * a self-signed certificate, a name it was not issued for, an expired one).
 * nodemailer reports every one of them as `ESOCKET`, with Node's code as
 * `originalCode`; an operator reading `connection` would look at the network.
 */
const CERTIFICATE_CODE =
  /^(?:CERT_|ERR_TLS_|ERR_SSL_|UNABLE_TO_|DEPTH_ZERO_SELF_SIGNED_CERT$|SELF_SIGNED_CERT_IN_CHAIN$)/;

/** nodemailer's `code`s, folded onto {@link MailFailure}. Anything else is `other`. */
const FAILURES: Readonly<Record<string, MailFailure>> = {
  ETIMEDOUT: 'timeout',
  ECONNECTION: 'connection',
  EDNS: 'connection',
  ESOCKET: 'connection',
  ETLS: 'tls',
  EAUTH: 'auth',
  EENVELOPE: 'refused-by-server',
  EMESSAGE: 'refused-by-server',
  EPROTOCOL: 'protocol',
};

/** The fixed code for a transport error: its `code` if it is one this knows, never its message. */
export function mailFailure(error: unknown): MailFailure {
  const { code, originalCode } = (error ?? {}) as { code?: unknown; originalCode?: unknown };
  if (typeof originalCode === 'string' && CERTIFICATE_CODE.test(originalCode)) return 'tls';
  return typeof code === 'string' ? (FAILURES[code] ?? 'other') : 'other';
}

/**
 * How far into the day's budget of `dailyBudget` each kind of mail may go: a
 * kind is refused once the day's count (every kind together) has reached its
 * number. A notice of recovery (#3743) may use the whole budget; a recovery
 * code stops a tenth short of it, which is the notices' alone; a
 * confirmation stops a further quarter short, which is the recovery codes'.
 * Each fraction is rounded up, and no share is below zero. So however many
 * confirmations go first a rider can still be mailed a code, and however many
 * of either go first a rider whose account was recovered is still told.
 */
export function mailShares(dailyBudget: number): {
  confirmation: number;
  recovery: number;
  notice: number;
} {
  const recovery = Math.max(0, dailyBudget - Math.ceil(dailyBudget / 10));
  return {
    confirmation: Math.max(0, recovery - Math.ceil(dailyBudget / 4)),
    recovery,
    notice: dailyBudget,
  };
}

/**
 * The day's count from which the recovery share is under pressure (#3781,
 * the Fable review of #3796): half the recovery codes' share, rounded up.
 * Below it the per-athlete cap is not enforced
 * (`auth/identity.ts` §`recoveryMailsPerAthletePerDay`).
 */
export function recoveryPressureFrom(dailyBudget: number): number {
  return Math.ceil(mailShares(dailyBudget).recovery / 2);
}

/** The name the mailer greets with in EHLO: the domain of its own mail-from address. */
export function ehloName(from: string): string {
  return from.slice(from.lastIndexOf('@') + 1);
}

/** True when nodemailer's address parser reads `to` as one mailbox, and exactly `to`. */
function readsBackAsItself(to: string): boolean {
  const read = addressparser(to);
  const only = read.length === 1 ? read[0] : undefined;
  return only !== undefined && only.group === undefined && only.address === to;
}

/** The UTC day a send is counted in: `2026-12-05`. */
export function mailDayOf(unixMs: number): string {
  return new Date(unixMs).toISOString().slice(0, 10);
}

export interface SmtpMailerOptions {
  readonly settings: SmtpSettings;
  readonly budget: MailBudgetStore;
  readonly log: LogSink;
  readonly counters: MailCounters;
  /** Unix milliseconds. */
  readonly now?: () => number;
  /**
   * A certificate authority to trust INSTEAD of the system's — a test's own
   * self-signed server. Verification stays on: this changes whom it trusts,
   * never whether it checks.
   */
  readonly trustedCa?: string;
  /** {@link SMTP_TIMEOUTS} unless a test shortens one. */
  readonly timeouts?: Partial<typeof SMTP_TIMEOUTS>;
}

export function createSmtpMailer(options: SmtpMailerOptions): RecoveryMailer {
  const { settings, budget, log, counters } = options;
  const now = options.now ?? (() => Date.now());
  const timeouts = { ...SMTP_TIMEOUTS, ...options.timeouts };
  const shares = mailShares(settings.dailyBudget);

  /** Sends `mail` to `to`, if the day's count is still under `share`. */
  const deliver = async (to: string, mail: RecoveryMailText, share: number): Promise<void> => {
    // nodemailer reads `to` as an address LIST, so a string the sign-in regex
    // admits ('bob,alice@x.example.org', 'x<alice@evil.example>') would reach a
    // different mailbox than the key the per-address limits counted. Send only
    // to a string the parser reads back as exactly that one address.
    if (!readsBackAsItself(to)) {
      counters.failed += 1;
      logEvent(log, 'mail', { state: 'failed', code: 'other' });
      throw new MailNotSent('other');
    }
    // Before any connection: a refused send must leave the provider untouched.
    if (!(await budget.reserveMailSend(mailDayOf(now()), share))) {
      counters.refused += 1;
      logEvent(log, 'mail', { state: 'refused', code: 'budget' });
      throw new MailBudgetSpent();
    }
    const transport = nodemailer.createTransport({
      host: settings.host,
      port: settings.port,
      name: ehloName(settings.from),
      secure: settings.tls === 'implicit',
      requireTLS: settings.tls === 'starttls',
      ignoreTLS: false,
      opportunisticTLS: false,
      auth: { user: settings.user, pass: settings.password },
      // Log in even when the server advertises no AUTH (#3906): without it
      // nodemailer skips the login, so a host and port pointed at a receiving
      // MX server would deliver the mail unauthenticated.
      forceAuth: true,
      tls: {
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
        ...(options.trustedCa === undefined ? {} : { ca: options.trustedCa }),
      },
      connectionTimeout: timeouts.connectMs,
      greetingTimeout: timeouts.greetingMs,
      socketTimeout: timeouts.socketMs,
      dnsTimeout: timeouts.connectMs,
      // Nothing of the conversation reaches any logger: it holds the address.
      logger: false,
      debug: false,
      transactionLog: false,
      disableFileAccess: true,
      disableUrlAccess: true,
    });
    try {
      await transport.sendMail({
        from: settings.from,
        to,
        subject: mail.subject,
        text: mail.text,
        textEncoding: 'base64',
      });
    } catch (error) {
      const code = mailFailure(error);
      counters.failed += 1;
      logEvent(log, 'mail', { state: 'failed', code });
      throw new MailNotSent(code);
    } finally {
      transport.close();
    }
    counters.sent += 1;
    logEvent(log, 'mail', { state: 'sent' });
  };

  return {
    send: (address, _token, mail) => deliver(address, mail, shares.recovery),
    confirm: (address, _token, mail) => deliver(address, mail, shares.confirmation),
    notice: (address, mail, share = 'notice') => deliver(address, mail, shares[share]),
    recoveryUnderPressure: async () =>
      (await budget.mailSendsOn(mailDayOf(now()))) >= recoveryPressureFrom(settings.dailyBudget),
    recoveryCapped: () => {
      counters.capped += 1;
      logEvent(log, 'mail', { state: 'refused', code: 'athlete-cap' });
    },
  };
}
