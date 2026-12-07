// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **`/.well-known/security.txt`** (#3733, RFC 9116): where to report a
 * vulnerability in this instance, served from the OPERATOR's settings, so a
 * self-hoster names their own and never inherits the project's.
 *
 * ## What an operator sets
 *
 * | Setting | What it names | Unset |
 * | --- | --- | --- |
 * | `OYL_INSTANCE_SECURITY_CONTACT` | `Contact`: an `https:` URL (the project's instance uses its repository's private vulnerability-reporting form) or a `mailto:` address | no file: `404` |
 * | `OYL_INSTANCE_SECURITY_EXPIRES` | `Expires`: an RFC 3339 time, such as `2027-06-01T00:00:00Z` | no file: `404` |
 * | `OYL_INSTANCE_ORIGIN` | `Canonical`: the file's own address on this origin | required when the two above are set |
 *
 * **Both or neither.** Neither set is no file and a `404`, the owner's default
 * of 2026-12-04: an instance never publishes a contact its operator did not
 * choose. One without the other is a refusal to start, naming the missing one.
 *
 * **An `Expires` more than a year ahead is a refusal to start** (RFC 9116
 * §2.5.5: the file should expire within a year, so that it is read again): it
 * is wrong when written. **One that has passed is not** (#3882, the owner's
 * ruling of 2026-12-07): a date that was valid must never take the instance
 * down with no change by anyone, at a restart or a deploy. RFC 9116 §2.5.5
 * says the file must not be served expired, so the route compares `Expires`
 * with the clock on EACH request ({@link securityTxtExpired}) and answers
 * `404` from that moment on, and the first time it does — at start, or at the
 * first request after — it logs one line naming
 * `OYL_INSTANCE_SECURITY_EXPIRES`. It never exits over it. On the VPS deploy,
 * `deploy/vps/deploy.sh` refuses a date that has passed or is 30 days away or
 * less before it changes anything, and `check.sh --inside`, which the daily
 * check runs, fails 30 days before.
 *
 * Nothing here is a secret or a coordinate: the file is public by design.
 */

import { logEvent, type LogSink } from './log.ts';

/** The event the one line about an `Expires` that has passed is logged under (#3882). */
export const SECURITY_TXT_LOG_EVENT = 'security-txt';

/** The file's path, which RFC 9116 §3 fixes. */
export const SECURITY_TXT_PATH = '/.well-known/security.txt';

/** What the file says, from the operator's settings. */
export interface SecurityTxtSettings {
  /** `Contact`: an `https:` URL or a `mailto:` URI. */
  readonly contact: string;
  /** `Expires`, as `Date.prototype.toISOString` writes it (UTC, `Z`). */
  readonly expires: string;
  /** `Canonical`: this file's own address on `OYL_INSTANCE_ORIGIN`. */
  readonly canonical: string;
}

/** The raw settings, as the environment gives them. */
export interface RawSecurityTxtSettings {
  readonly securityContact?: string | undefined;
  readonly securityExpires?: string | undefined;
  /** `OYL_INSTANCE_ORIGIN`, read here for `Canonical` only: `server-config.ts` owns it. */
  readonly origin?: string | undefined;
}

/** The longest contact accepted, in characters. */
const MAXIMUM_CONTACT_LENGTH = 500;

/** An RFC 3339 date-time: a date, `T`, a time, optional fractional seconds, `Z` or an offset. */
const RFC_3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/** An address after `mailto:`, the rule `moderation/notices.ts` §`EMAIL` has. */
const MAILBOX = /^[A-Za-z0-9.!#$*+/=^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

const present = (value: string | undefined): value is string =>
  value !== undefined && value.trim() !== '';

/** The contact as the file writes it, or `null` when it is not an `https:` URL or a `mailto:` address. */
function contactOf(value: string): string | null {
  if ([...value].length > MAXIMUM_CONTACT_LENGTH || /\s/.test(value)) return null;
  if (value.toLowerCase().startsWith('mailto:')) {
    return MAILBOX.test(value.slice('mailto:'.length)) ? `mailto:${value.slice(7)}` : null;
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') return null;
  return parsed.href;
}

/**
 * Read the settings; every problem is pushed onto `problems`, as `readConfig`
 * collects them. `null` is no file. `now` is the start's own clock, for the
 * year-ahead limit only: an `Expires` that has passed is read as any other,
 * and {@link securityTxtExpired} keeps it unserved.
 */
export function readSecurityTxtSettings(
  raw: RawSecurityTxtSettings,
  problems: string[],
  now: Date,
): SecurityTxtSettings | null {
  const hasContact = present(raw.securityContact);
  const hasExpires = present(raw.securityExpires);
  if (!hasContact && !hasExpires) return null;

  const before = problems.length;
  let contact: string | null = null;
  if (!hasContact) {
    problems.push(
      'OYL_INSTANCE_SECURITY_EXPIRES is set, so set OYL_INSTANCE_SECURITY_CONTACT too: security.txt names where to report a vulnerability, or is not served (RFC 9116).',
    );
  } else {
    contact = contactOf(raw.securityContact.trim());
    if (contact === null) {
      problems.push(
        'OYL_INSTANCE_SECURITY_CONTACT must be an https: URL, such as a private vulnerability-reporting form, or a mailto: address.',
      );
    }
  }

  let expires: string | null = null;
  if (!hasExpires) {
    problems.push(
      'OYL_INSTANCE_SECURITY_CONTACT is set, so set OYL_INSTANCE_SECURITY_EXPIRES too: security.txt must say when it expires (RFC 9116 §2.5.5).',
    );
  } else {
    const value = raw.securityExpires.trim();
    const at = RFC_3339.test(value) ? Date.parse(value) : Number.NaN;
    const yearAhead = new Date(now.getTime());
    yearAhead.setUTCFullYear(yearAhead.getUTCFullYear() + 1);
    if (!Number.isFinite(at)) {
      problems.push(
        'OYL_INSTANCE_SECURITY_EXPIRES must be an RFC 3339 time, such as 2027-06-01T00:00:00Z.',
      );
    } else if (at > yearAhead.getTime()) {
      problems.push(
        'OYL_INSTANCE_SECURITY_EXPIRES is more than a year ahead: RFC 9116 §2.5.5 asks for less than a year, so that the file is read again. Set a time within the next year.',
      );
    } else {
      expires = new Date(at).toISOString();
    }
  }

  let canonical: string | null = null;
  if (!present(raw.origin)) {
    problems.push(
      'OYL_INSTANCE_SECURITY_CONTACT is set, so set OYL_INSTANCE_ORIGIN: security.txt names its own address (Canonical) on it.',
    );
  } else {
    try {
      canonical = new URL(SECURITY_TXT_PATH, new URL(raw.origin.trim()).origin).href;
    } catch {
      problems.push('OYL_INSTANCE_ORIGIN must be an origin alone (https://ride.example).');
    }
  }

  if (problems.length > before || contact === null || expires === null || canonical === null) {
    return null;
  }
  return { contact, expires, canonical };
}

/** The file, as RFC 9116 §2 lays it out: one field a line. */
export function securityTxt(settings: SecurityTxtSettings): string {
  return [
    `Contact: ${settings.contact}`,
    `Expires: ${settings.expires}`,
    `Canonical: ${settings.canonical}`,
    '',
  ].join('\n');
}

/** The settings whose expiry has been logged: one line a process, never one a request. */
const expiryLogged = new WeakSet<SecurityTxtSettings>();

/**
 * Whether the file has expired at `now`, Unix milliseconds (#3882): from its
 * `Expires` on, it is not served (RFC 9116 §2.5.5). The first time this finds
 * it so for these settings, it logs one line naming
 * `OYL_INSTANCE_SECURITY_EXPIRES`, and never again: a scanner asking every
 * minute is not a line every minute. Never the date or the contact.
 */
export function securityTxtExpired(
  settings: SecurityTxtSettings,
  now: number,
  log: LogSink,
): boolean {
  if (Date.parse(settings.expires) > now) return false;
  if (!expiryLogged.has(settings)) {
    expiryLogged.add(settings);
    logEvent(log, SECURITY_TXT_LOG_EVENT, {
      state: 'expired',
      variable: 'OYL_INSTANCE_SECURITY_EXPIRES',
    });
  }
  return true;
}
