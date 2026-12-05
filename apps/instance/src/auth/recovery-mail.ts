// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The words of the two mails an instance sends (#1194, ADR 0047 D-8): the
 * recovery code, and the code that confirms a recovery address.
 *
 * ⚠️ **Each carries its token as a code to TYPE into the app, and never a
 * link of any kind** — no `https:` URL on the instance's origin or any other,
 * no custom scheme and no App Link. A link opened in a browser would send the
 * token through the tunnel in plaintext, and the edge could redeem it in a
 * sealed `recover` signed with a key of its own; a custom scheme can be
 * claimed by any app on the phone (RFC 8252). `recovery-addresses.test.ts (§"mail carries no URL")` holds
 * both bodies to that, and `docs/operating-an-instance.md` says it to a
 * mailer's author: send this text as it is.
 *
 * ⚠️ **The wording is a DRAFT for the owner's approval** (ADR 0047 D-14 Q6),
 * proposed in #1194's pull request. Change a sentence here and in the pull
 * request that approves it, never only in one.
 */

/** A mail, as the instance writes it: the operator's mailer sends it as it is. */
export interface RecoveryMailText {
  readonly subject: string;
  /** Plain text. Holds the code, and no URL. */
  readonly text: string;
}

/** How a day is written in a mail: "12 September". UTC, because a mail has no device clock. */
export function mailDay(unixSeconds: number): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(unixSeconds * 1000));
}

/** The line every mail ends on: where the code goes, and where it must not. */
export const TYPE_THIS_CODE_TEXT =
  'Type this code into the On Your Left app, on the device that asked for it. It is not a link, and nothing in this mail is one: do not paste it into a web page.';

/** The recovery mail (`POST /v1/auth/recover/email`). */
export function recoveryMailText(token: string): RecoveryMailText {
  return {
    subject: 'Your On Your Left recovery code',
    text: [
      'Somebody asked to recover the On Your Left account that uses this address.',
      '',
      `Your recovery code: ${token}`,
      '',
      TYPE_THIS_CODE_TEXT,
      'It works once, for 30 minutes. If you did not ask for it, ignore this mail: nothing changes until the code is typed in.',
    ].join('\n'),
  };
}

/**
 * The confirmation mail (`POST /v1/auth/recovery-email`), naming the device
 * that asked — "asked for by the key added on 12 September" — so a rider who
 * finds two mails at one address types the code their own device asked for
 * (review L2).
 */
export function confirmationMailText(token: string, askedByAddedAt: number): RecoveryMailText {
  return {
    subject: 'Confirm your On Your Left recovery address',
    text: [
      `A device on an On Your Left account gave this address for recovery. It was asked for by the key added on ${mailDay(askedByAddedAt)}.`,
      '',
      `Your confirmation code: ${token}`,
      '',
      TYPE_THIS_CODE_TEXT,
      'It works once, for 24 hours. A new address recovers nothing for a week after it is confirmed. If you did not ask for this, ignore this mail.',
    ].join('\n'),
  };
}

/**
 * What a notice of recovery reports (#3743): a key added by recovery, every
 * other key signed out with it, and the codes replaced (which also removes
 * every recovery address).
 */
export type RecoveryChange = 'key_added' | 'other_keys_signed_out' | 'codes_replaced';

/** When a notice says a change happened: "5 December 2026 at 14:03 UTC". */
export function mailMoment(unixSeconds: number): string {
  const at = new Date(unixSeconds * 1000);
  const day = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(at);
  const time = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  }).format(at);
  return `${day} at ${time} UTC`;
}

const CHANGE_LINES: Readonly<Record<RecoveryChange, string>> = {
  key_added: '- a new device was added to the account, by recovery;',
  other_keys_signed_out: '- every other device was signed out of the account;',
  codes_replaced:
    '- the account’s recovery codes were replaced, and its recovery addresses, this one among them, were removed.',
};

/**
 * The notice of a recovery (#3743, NIST SP 800-63B-4): sent to every address
 * that was ESTABLISHED when it happened, outside the app, so a rider whose
 * account somebody else recovered hears of it somewhere that somebody does
 * not control. It says what happened and when, and carries **no code and no
 * link**: there is nothing in it to follow or to type.
 *
 * ⚠️ **A DRAFT for the owner's approval**, as the two mails above are.
 */
export function recoveryNoticeText(
  changes: readonly RecoveryChange[],
  unixSeconds: number,
): RecoveryMailText {
  return {
    subject: changes.includes('key_added')
      ? 'Your On Your Left account was recovered'
      : 'Your On Your Left recovery codes were replaced',
    text: [
      'The On Your Left account that uses this address for recovery has changed.',
      '',
      `On ${mailMoment(unixSeconds)}:`,
      ...changes.map((change) => CHANGE_LINES[change]),
      '',
      'If this was you, there is nothing to do.',
      'If it was not you, open the On Your Left app on a device you still have, look at the account’s devices, remove any you do not know, and reset recovery. If you have no device left, recover the account with a recovery code you kept.',
      'This mail carries no code and no link, and nothing in it needs to be typed anywhere.',
    ].join('\n'),
  };
}
