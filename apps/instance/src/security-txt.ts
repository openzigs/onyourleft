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
 * ⚠️ **An `Expires` in the past, or more than a year ahead, is a refusal to
 * start** (RFC 9116 §2.5.5: the file must not be served expired, and should
 * expire within a year so that it is read again). That makes an expired date a
 * stopped instance at its next restart: renew it before then.
 * `deploy/vps/check.sh --outside` fails once fewer than 30 days are left, so
 * the checklist says so first.
 *
 * Nothing here is a secret or a coordinate: the file is public by design.
 */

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
 * collects them. `null` is no file. `now` is the start's own clock.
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
    } else if (at <= now.getTime()) {
      problems.push(
        'OYL_INSTANCE_SECURITY_EXPIRES is in the past: security.txt must not be served expired (RFC 9116 §2.5.5). Set a time within the next year.',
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
