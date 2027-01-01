// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What a step-up is bound to** (#2642, ADR 0069 D-4): a change made from
 * the admin pages needs, in the same `POST`, a passkey assertion over a
 * challenge the instance issued for THAT action and THOSE fields, for this
 * session, once, within two minutes.
 *
 * The binding is the action's name and the SHA-256 of its canonical fields:
 * the fields the action declares in {@link ADMIN_CHANGES}, each once, sorted
 * by name and form-encoded. A field the action does not declare, a field
 * twice, or one missing is refused before anything is hashed, so two forms
 * that differ in anything the change reads have different bindings — a
 * challenge for *back up now* is no good for *end room*, and one for revoking
 * passkey A is no good for revoking passkey B.
 *
 * The form fields that carry the session's CSRF token and the assertion
 * itself are not part of what is bound: they are what proves it.
 */

import { sha256Hex } from '../auth/crypto.ts';

/**
 * The largest form an `/admin` `POST` may send, in bytes: a code or a token,
 * or a passkey ceremony's response: a credential id of the longest WebAuthn
 * allows, its key and its client data come to about 2.2 KiB as base64url.
 */
export const ADMIN_FORM_LIMIT_BYTES = 4096;

/** How long a step-up's challenge, or a sign-in's or an enrolment's, may be answered, in seconds. */
export const ADMIN_CHALLENGE_SECONDS = 2 * 60;

/**
 * Every change the admin pages make, by name, and the fields each binds. The
 * Operate pages (#2647–#2650) each add their own; a name not here is refused
 * a challenge.
 */
export const ADMIN_CHANGES = {
  passkey_revoke: { fields: ['id'] },
  // #2648: the AI backend page's five changes, each one route call.
  analysis_offer: { fields: ['offer', 'on'] },
  analysis_check: { fields: ['model'] },
  analysis_model: { fields: ['localModel'] },
  analysis_address: { fields: ['localUrl'] },
  analysis_clear: { fields: [] },
  // #2646 (ADR 0069 D-9): a registration decided, for one rider and with the reason typed.
  registration_approve: { fields: ['athleteId', 'reason'] },
  registration_refuse: { fields: ['athleteId', 'reason'] },
  // #5119 (ADR 0130 D-7): one rider's email addresses shown. It changes nothing, and binds whose.
  rider_email: { fields: ['athleteId'] },
  // #5119 (ADR 0130 D-6): one rider's account suspended or that lifted, with all that is written
  // about it, its sessions ended, or one device of it revoked.
  rider_suspend: {
    fields: [
      'athleteId',
      'reportId',
      'reason',
      'facts',
      'decidedOn',
      'legalGround',
      'termsGround',
      'conflict',
    ],
  },
  rider_unsuspend: { fields: ['athleteId', 'reason'] },
  rider_end_sessions: { fields: ['athleteId', 'why'] },
  rider_revoke_device: { fields: ['athleteId', 'deviceKey', 'why'] },
  // #2647: "back up now", which takes no field.
  backup_now: { fields: [] },
  // #2649: one room, why, and its short code as the owner typed it.
  room_end: { fields: ['roomId', 'reason', 'confirm'] },
  // #2650: the routine rotation, and the word the owner typed for it.
  key_rotate: { fields: ['confirm'] },
  // #2781 (ADR 0080 D-4): the emergency kit, which takes no field.
  emergency_kit: { fields: [] },
} as const satisfies Readonly<Record<string, { readonly fields: readonly string[] }>>;

export type AdminChange = keyof typeof ADMIN_CHANGES;

/** The form fields that prove a change, never part of what it is bound to. */
export const PROOF_FIELDS: readonly string[] = [
  'csrf',
  'action',
  'credential',
  'clientDataJSON',
  'authenticatorData',
  'signature',
];

/** The fields that are a tick box: a browser sends nothing for one that is not ticked. */
const TICK_BOXES: readonly string[] = ['conflict'];

/** Whether `name` is a change the admin pages make. */
export function isAdminChange(name: string): name is AdminChange {
  return Object.hasOwn(ADMIN_CHANGES, name);
}

/**
 * The fields of `form` that `declared` names, each exactly once, and no
 * other field but the proof's — or `undefined`. A line ends with `\n`: a
 * browser sends `\r\n` in a form and `\n` in what the script asks the
 * challenge with, and the two are the same text. A tick box that was left out is
 * bound as `no`, so that ticking it after the passkey's answer is another change.
 */
export function boundFields(
  declared: readonly string[],
  form: URLSearchParams,
): Readonly<Record<string, string>> | undefined {
  const fields: Record<string, string> = {};
  for (const name of new Set(form.keys())) {
    const values = form.getAll(name);
    if (PROOF_FIELDS.includes(name)) {
      if (values.length !== 1) return undefined;
      continue;
    }
    if (!declared.includes(name) || values.length !== 1) return undefined;
    fields[name] = (values[0] as string).replace(/\r\n?/g, '\n');
  }
  for (const name of TICK_BOXES) {
    if (declared.includes(name) && !Object.hasOwn(fields, name)) fields[name] = 'no';
  }
  return declared.every((name) => Object.hasOwn(fields, name)) ? fields : undefined;
}

/** The SHA-256 a challenge for `action` over `fields` is bound to. */
export function bindingOf(
  action: string,
  fields: Readonly<Record<string, string>>,
): Promise<string> {
  const canonical = new URLSearchParams(
    Object.keys(fields)
      .sort()
      .map((name) => [name, fields[name] as string]),
  ).toString();
  return sha256Hex(`oyl-admin-step-up:${action}\n${canonical}`);
}
