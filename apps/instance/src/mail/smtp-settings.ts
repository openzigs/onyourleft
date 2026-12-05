// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The SMTP mailer's settings (#3734), read from the environment and one file
 * in `OYL_INSTANCE_SECRETS_DIR`, and refused whole if any of it is wrong.
 *
 * `server-config.ts` calls {@link readSmtpSettings}; `serve.ts` reads each
 * variable by name and the password file, as it does every other. Kept apart
 * from `smtp-mailer.ts` so that reading a configuration loads no mail library.
 *
 * ⚠️ **A problem names the variable and the rule, never the value**: one of
 * them is a password, and the others are the deployment's own (the hosted
 * deploy rules: no address, host or account in a log).
 *
 * Unset — `OYL_INSTANCE_SMTP_HOST` empty and every other `OYL_INSTANCE_SMTP_*`
 * empty too — is no mailer, and every email-recovery route answers
 * `not_found`, exactly as an instance with no mailer always has.
 */

/** How the connection is encrypted. There is no plaintext value. */
export type SmtpTls = 'implicit' | 'starttls';

export interface SmtpSettings {
  readonly host: string;
  readonly port: number;
  readonly tls: SmtpTls;
  readonly user: string;
  /** From the file `smtp-password` in `OYL_INSTANCE_SECRETS_DIR`, never the environment. */
  readonly password: string;
  /** The envelope sender and the `From:` address. */
  readonly from: string;
  /** Sends a UTC day, every mail counted together. */
  readonly dailyBudget: number;
}

/** The default daily budget: under a free provider tier's 100 a day, with room to spare. */
export const DEFAULT_MAIL_DAILY_BUDGET = 80;

/** The password file's name inside `OYL_INSTANCE_SECRETS_DIR`. */
export const SMTP_PASSWORD_FILE = 'smtp-password';

/** The password file, as `serve.ts` read it: not asked for, read, or not readable. */
export type SmtpPasswordFile =
  | { readonly kind: 'unset' }
  | { readonly kind: 'read'; readonly text: string }
  | { readonly kind: 'unreadable' };

export interface RawSmtpSettings {
  readonly host?: string | undefined;
  readonly port?: string | undefined;
  readonly tls?: string | undefined;
  readonly user?: string | undefined;
  readonly from?: string | undefined;
  readonly dailyBudget?: string | undefined;
  /** `OYL_INSTANCE_SECRETS_DIR`: where the password file is. */
  readonly secretsDirectory?: string | undefined;
  readonly passwordFile?: SmtpPasswordFile | undefined;
}

const present = (value: string | undefined): value is string =>
  value !== undefined && value.trim() !== '';

const HOST =
  /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*$/;
const FROM =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
/** Printable, no space at either end: what a provider's user name and password are. */
const PRINTABLE = /^[\x21-\x7e](?:[\x20-\x7e]{0,510}[\x21-\x7e])?$/;

export type SmtpSettingsResult =
  | { readonly ok: true; readonly settings: SmtpSettings | undefined }
  | { readonly ok: false; readonly problems: readonly string[] };

export function readSmtpSettings(raw: RawSmtpSettings): SmtpSettingsResult {
  const others = [raw.port, raw.tls, raw.user, raw.from, raw.dailyBudget].some(present);
  if (!present(raw.host)) {
    return others
      ? {
          ok: false,
          problems: [
            'OYL_INSTANCE_SMTP_HOST must be set whenever another OYL_INSTANCE_SMTP_* or OYL_INSTANCE_MAIL_DAILY_BUDGET is. Empty them all to leave email recovery off.',
          ],
        }
      : { ok: true, settings: undefined };
  }
  const problems: string[] = [];
  const host = raw.host.trim();
  if (!HOST.test(host)) {
    problems.push(
      'OYL_INSTANCE_SMTP_HOST must be a host name alone, such as smtp.example.org: no scheme, port or path.',
    );
  }
  const tlsText = raw.tls?.trim().toLowerCase() ?? '';
  const tls: SmtpTls | undefined =
    tlsText === 'implicit' || tlsText === 'starttls' ? tlsText : undefined;
  if (tls === undefined) {
    problems.push(
      'OYL_INSTANCE_SMTP_TLS must be implicit (TLS from the first byte, usually port 465) or starttls (usually port 587): the instance never sends mail in plaintext.',
    );
  }
  let port = tls === 'starttls' ? 587 : 465;
  if (present(raw.port)) {
    const text = raw.port.trim();
    const n = /^[0-9]{1,5}$/.test(text) ? Number(text) : Number.NaN;
    if (Number.isInteger(n) && n >= 1 && n <= 65_535) port = n;
    else problems.push('OYL_INSTANCE_SMTP_PORT must be a port number, 1 to 65535.');
  }
  const user = raw.user?.trim() ?? '';
  if (!PRINTABLE.test(user)) {
    problems.push(
      'OYL_INSTANCE_SMTP_USER must be the user name your mail provider gave you for SMTP.',
    );
  }
  const from = raw.from?.trim() ?? '';
  if (!FROM.test(from)) {
    problems.push(
      'OYL_INSTANCE_SMTP_FROM must be the address the mail is sent from, alone, such as recovery@example.org.',
    );
  }
  let dailyBudget = DEFAULT_MAIL_DAILY_BUDGET;
  if (present(raw.dailyBudget)) {
    const text = raw.dailyBudget.trim();
    const n = /^[0-9]{1,6}$/.test(text) ? Number(text) : Number.NaN;
    if (Number.isInteger(n) && n >= 1 && n <= 100_000) dailyBudget = n;
    else {
      problems.push(
        'OYL_INSTANCE_MAIL_DAILY_BUDGET must be a whole number of mails a day, 1 to 100000: set it under your provider’s daily limit.',
      );
    }
  }
  let password = '';
  const file = raw.passwordFile ?? { kind: 'unset' };
  if (!present(raw.secretsDirectory)) {
    problems.push(
      `OYL_INSTANCE_SMTP_HOST is set and OYL_INSTANCE_SECRETS_DIR is not: the SMTP password is read from the file ${SMTP_PASSWORD_FILE} in that folder, never from the environment.`,
    );
  } else if (file.kind !== 'read') {
    problems.push(
      `OYL_INSTANCE_SMTP_HOST is set and the file ${SMTP_PASSWORD_FILE} in OYL_INSTANCE_SECRETS_DIR could not be read: put the SMTP password in it, and nothing else, readable by the user the instance runs as.`,
    );
  } else {
    password = file.text.trim();
    if (!PRINTABLE.test(password)) {
      problems.push(
        `The file ${SMTP_PASSWORD_FILE} in OYL_INSTANCE_SECRETS_DIR must hold the SMTP password alone, on one line.`,
      );
    }
  }
  if (problems.length > 0 || tls === undefined) return { ok: false, problems };
  return { ok: true, settings: { host, port, tls, user, password, from, dailyBudget } };
}
