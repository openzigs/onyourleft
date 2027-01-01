// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The instance's ONE error shape (#36).
 *
 * Every error response this instance sends is
 *
 * ```json
 * { "error": { "code": "validation_failed", "message": "…", "fields": [ … ] } }
 * ```
 *
 * with `fields` present only on `validation_failed`. `code` is the stable,
 * machine-readable half and is what a client branches on; `message` is for a
 * person and may be reworded in any release. A third party implements against
 * this (#36's revision block: anyone can run an instance), so a new code is an
 * addition and renaming one is a breaking change.
 *
 * ## What a message may say
 *
 * ⚠️ **Never a value from the request.** ADR 0004 decision D says a message
 * about a coordinate names the field and the constraint and never the value;
 * here that is widened to every value, because the instance cannot tell which
 * field a stranger's client put a coordinate or a token in. So a
 * `validation_failed` names the FIELD and the PROBLEM, and the problem is one of
 * this module's fixed sentences rather than an echo.
 *
 * ## Why there is no `forbidden`
 *
 * ⚠️ **Another athlete's resource is `not_found`, deliberately.** A 403 says
 * "this exists and is not yours", which is the cross-athlete exposure
 * `CLAUDE.md` §6 lists, leaked through a status code. #36 names the case
 * "forbidden/not-found" and this is the one code for it. `registration_closed`
 * (#772) is a 403 about the INSTANCE — it registers nobody — and names no
 * athlete's resource; `sealed_required` (#1192) is a 403 about the request's
 * FORM — this route is reached only sealed (ADR 0047 D-7) — and is sent
 * before anything about an athlete is read; `account_suspended` (#83) is a 403 sent only to the
 * suspended athlete's own devices, about their own account. `account_unconfirmed`
 * (#3910) is a 403 sent only to the athlete themselves, about their own account:
 * on the hosted sign-up, a held write before their address is confirmed. A block
 * is never a 403: a request about somebody who blocked you is `not_found` (#83).
 */

/** Every code this instance can send, and the HTTP status each one is sent with. */
export const ERROR_STATUS = {
  validation_failed: 400,
  instance_key_unknown: 400,
  sealed_unopened: 400,
  unauthenticated: 401,
  wrong_purpose: 401,
  wrong_instance: 401,
  challenge_unknown: 401,
  challenge_used: 401,
  challenge_expired: 401,
  bad_signature: 401,
  stale_request: 401,
  key_revoked: 401,
  code_unknown: 401,
  code_used: 401,
  code_expired: 401,
  address_unbound: 401,
  claim_refused: 401,
  registration_closed: 403,
  sealed_required: 403,
  // #3913, ADR 0109 D-7: a `v: 1` request on an instance whose operator refuses
  // them early. PLAINTEXT, so an edge could write it: an app from the build
  // refetches the statements and probes rather than telling the rider to update.
  sealed_version_refused: 403,
  // #3913, ADR 0109 D-5: the tripwire — a `v: 1` from a device key that has
  // already sealed `v: 2` here. SEALED, and its reply carries the mark.
  sealed_downgrade_refused: 403,
  account_suspended: 403,
  // #3910 (ADR 0105 D-7): on the hosted sign-up, a held write from an account
  // with no confirmed recovery address, or no consent to health data.
  account_unconfirmed: 403,
  step_up_required: 403,
  registration_pending: 403,
  registration_refused: 403,
  not_eligible: 403,
  // #5130 (ADR 0128 D-2.3, D-16.1): a *Join* refused about the caller alone,
  // before any event is looked at.
  adult_unconfirmed: 403,
  cannot_take_part: 403,
  not_found: 404,
  method_not_allowed: 405,
  key_in_use: 409,
  replayed: 409,
  last_device: 409,
  moderation_not_applicable: 409,
  address_in_use: 409,
  address_limit: 409,
  username_taken: 409,
  confirmation_superseded: 409,
  not_suspended: 409,
  already_appealed: 409,
  race_without_result: 409,
  // #5130: the ride is cancelled, could not start (#5131), or is more than 30 minutes away.
  event_not_open: 409,
  job_running: 409,
  picture_source_unavailable: 409,
  hosted_unavailable: 409,
  // #3513 (ADR 0105 D-6.4): a job on the project's key refused before it is
  // queued and before any key is read — the rider's quota, or the month's ceiling.
  hosted_quota_used: 409,
  hosted_ceiling_reached: 409,
  // #4318 (ADR 0105 D-3.3, D-3.4): the operator's limits on one rider. A new
  // upload, or a new room, is refused and nothing is written; nothing the
  // rider holds is touched.
  storage_limit_reached: 409,
  ride_limit_reached: 409,
  room_limit_reached: 409,
  local_unavailable: 409,
  tactics_consent_required: 409,
  tactics_busy: 409,
  payload_too_large: 413,
  file_type_unsupported: 415,
  file_undecodable: 422,
  record_malformed: 422,
  record_unsupported: 422,
  record_signature_mismatch: 422,
  record_content_mismatch: 422,
  record_not_your_key: 422,
  record_key_revoked: 422,
  model_without_pictures: 422,
  no_route: 422,
  unpaved_endpoint: 422,
  rate_limited: 429,
  too_many: 429,
  internal: 500,
  picture_model_failed: 502,
  tactics_invalid: 502,
  tactics_failed: 502,
  routing_failed: 502,
  unavailable: 503,
  analysis_off: 503,
  pictures_off: 503,
  routing_off: 503,
  instance_full: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

/** The error codes, in the order the specification lists them. */
export const ERROR_CODES = Object.keys(ERROR_STATUS) as readonly ErrorCode[];

/** One field a request got wrong: the field's name and what is wrong with it. */
export interface FieldProblem {
  readonly field: string;
  readonly problem: string;
}

/** The body of every error response. */
export interface ErrorBody {
  readonly error: {
    readonly code: ErrorCode;
    readonly message: string;
    readonly fields?: readonly FieldProblem[];
  };
}

/**
 * The sentence each code carries. Fixed, and containing nothing from the
 * request — see "What a message may say" above.
 */
const MESSAGES: Record<ErrorCode, string> = {
  validation_failed: 'The request is not valid. Each field named in `fields` says why.',
  instance_key_unknown:
    'This instance does not hold that encryption key. Fetch its keys again and seal to a current one.',
  sealed_unopened: 'The sealed request did not open under this instance’s key and this session.',
  stale_request:
    'The request was signed too far from this instance’s clock. `instanceTime` says what it reads.',
  replayed: 'This sealed request has already been received.',
  sealed_version_refused:
    'This instance accepts only requests sealed with its post-quantum (X-Wing) key. Fetch its keys again.',
  sealed_downgrade_refused:
    'This device has sealed to this instance’s post-quantum key before, so a request sealed without it is refused. Seal with the post-quantum key.',
  sealed_required:
    'This request must be sealed to the instance’s key and signed by your device. It was not run.',
  unauthenticated: 'This needs a signed-in device.',
  wrong_purpose: 'The signature is not a statement made for this request.',
  wrong_instance: 'The signature was made for another instance.',
  challenge_unknown: 'This instance did not issue that challenge to that key.',
  challenge_used: 'That challenge has already been used. Ask for a new one.',
  challenge_expired: 'That challenge has expired. Ask for a new one.',
  bad_signature: 'The signature does not verify with that key.',
  key_revoked: 'That device key has been revoked.',
  code_unknown: 'That code is not one this instance issued.',
  code_used: 'That code has already been used.',
  code_expired: 'That code has expired.',
  // #2782 (ADR 0080 D-3): one sentence for an unknown, used or expired claim
  // code, a claim while another waits, and an instance already claimed.
  claim_refused:
    'That claim code was not accepted. Make a new one on the setup page on the server machine and scan it again.',
  registration_closed: 'This instance is not registering new riders.',
  account_suspended: 'This account has been suspended by the instance’s moderators.',
  // #3910: one code and one sentence for both holds, as #3918's review asked.
  account_unconfirmed:
    'This instance keeps nothing new from this account, and runs nothing for it, until your email address is confirmed and your consent to health data is given. Confirm your address under Recovery addresses. Nothing was kept.',
  step_up_required:
    'This needs one of your recovery codes, or a fresh signature from one of your devices.',
  registration_pending: 'This account is waiting for the instance’s moderators to approve it.',
  registration_refused: 'The instance’s moderators did not approve this account.',
  not_eligible: 'This account cannot join a public room yet. Your account page says why.',
  moderation_not_applicable: 'That action does not apply to that account or report as it stands.',
  already_appealed: 'That decision has already been appealed; one appeal is decided per decision.',
  adult_unconfirmed:
    'Group rides are for riders who are 18 or over. Say so on your account page first.',
  cannot_take_part: 'This account cannot take part in group rides on this server now.',
  event_not_open:
    'That ride is not open to join: it is cancelled, could not start, or starts in more than 30 minutes.',
  race_without_result:
    'That race is over without a result: it was interrupted, or never ridden to the line.',
  key_in_use: 'That device key is already registered here.',
  last_device: 'This is your last device. Revoking it needs one of your recovery codes.',
  address_in_use: 'That address is already the recovery address of another account here.',
  address_limit:
    'This account already has two recovery addresses. Clear one before adding another.',
  username_taken: 'Another account already has that username. Choose another.',
  confirmation_superseded:
    'Another device’s confirmation of that address was used first, so this code no longer works.',
  address_unbound:
    'That code was mailed to an address that is no longer a recovery address of this account, or is still in its first week.',
  not_suspended: 'This account is not suspended. Sign in as usual.',
  job_running:
    'You already have a write-up being written on this instance. Wait for it to finish, or cancel it.',
  unavailable: 'This instance does not offer accounts.',
  analysis_off:
    'This instance has no model to write a ride up with. Its operator has not set one up.',
  pictures_off:
    'This instance has no model that takes pictures. Its operator has not named one. The picture was not kept.',
  picture_source_unavailable:
    'No hosted service is set up for your pictures: you hold no key of your own here, or your consent names another service than the one your key is for. The picture was not sent on, and was not kept.',
  hosted_unavailable:
    'This instance does not offer a hosted model service now: its operator has turned it off. Nothing was read or sent.',
  local_unavailable:
    'This instance’s own model is not offered to you now: its operator has turned it off, or has not let riders other than themselves use it. Nothing was queued.',
  hosted_quota_used:
    'You have used the hosted write-ups, re-plans or minutes of the AI pacer and AI bots this instance gives you on its own key for now: a new account’s free write-ups are given once, and a monthly allowance starts again next month. Nothing was read or sent. A key of your own still works for write-ups, and a ride carries on with the app’s own pacer and bots.',
  hosted_ceiling_reached:
    'This instance’s hosted model has reached its spending limit for this month. Nothing was read or sent. It is offered again next month, and a key of your own still works.',
  storage_limit_reached:
    'This would take you past the storage this instance keeps for each rider, so it was not kept. Nothing you synced before was changed, and your device still has its copy.',
  ride_limit_reached:
    'You have synced as many rides this month as this instance takes from each rider, so this one was not kept. Nothing you synced before was changed, and your device still has its copy.',
  room_limit_reached:
    'You have made as many rooms in the last day as this instance allows each rider. No room was made.',
  tactics_consent_required:
    'You have not agreed to this instance’s own model choosing your bots’ tactics, or the model’s address has changed since you did. Nothing was sent to a model; your bots ride their usual tactics.',
  tactics_busy:
    'Another AI-bots race is running on this instance now. Your bots ride their usual tactics.',
  tactics_invalid:
    'The model’s answer was not a decision this instance accepts. Your bots ride their usual tactics for now.',
  tactics_failed: 'The model gave no answer in time. Your bots ride their usual tactics for now.',
  model_without_pictures:
    'The model answered that it does not take pictures, so it cannot look at the side camera’s. Choose a model that does. The picture was not kept.',
  picture_model_failed:
    'The model gave no usable answer about this picture. The picture was not kept.',
  // #2008: about a route, never a place — no waypoint is named or echoed.
  routing_off:
    'This instance has no routing engine. Its operator has not set one up, so the line between your waypoints stays straight.',
  no_route:
    'The routing engine found no road between those waypoints. Moving one of them onto a road is usually the fix.',
  unpaved_endpoint:
    'A waypoint is on a surface your paved-only setting refuses, so no route was found. Relax the surface setting or move the waypoint.',
  routing_failed: 'The routing engine gave no usable answer. Try again in a moment.',
  file_type_unsupported: 'The file is not a FIT, GPX or TCX activity file.',
  file_undecodable: 'The activity file could not be read, or holds no samples.',
  record_malformed: 'The signed record is not an activity record.',
  record_unsupported: 'The signed record is of a version or scheme this instance does not know.',
  record_signature_mismatch: 'The signed record’s signature does not verify.',
  record_content_mismatch: 'The file is not the one the signed record vouches for.',
  record_not_your_key: 'The signed record is signed by a key that is not one of yours.',
  record_key_revoked:
    'The signed record is signed by a key that was revoked before the ride it describes started.',
  not_found: 'There is nothing here that this device may see.',
  method_not_allowed: 'This address does not accept that method.',
  payload_too_large: 'The request body is larger than this instance accepts.',
  rate_limited: 'Too many requests. Wait and try again.',
  too_many:
    'A backup is already waiting, or one was made in the last 15 minutes. Nothing was asked for: each extra backup removes an older one.',
  internal: 'The instance could not answer this request.',
  // #3749: the operator's ceiling on rooms running is reached.
  instance_full: 'This instance is full. Try again in a few minutes.',
};

/** The JSON media type every body this instance writes carries. */
export const JSON_TYPE = 'application/json; charset=utf-8';

/** Options for {@link errorResponse}: the fields of a validation failure, and extra headers. */
export interface ErrorOptions {
  readonly fields?: readonly FieldProblem[];
  readonly headers?: Readonly<Record<string, string>>;
  /**
   * A fixed sentence of the caller's own module in place of the code's, for an
   * `unavailable` that has to name what is missing — the instance's keys name
   * `OYL_INSTANCE_SECRET_KEY` (#1189). ⚠️ Never a value from the request:
   * "What a message may say" above binds it as it binds every message here.
   */
  readonly message?: string;
}

/** The body for a code. Exported so the specification and the tests read the same shape. */
export function errorBody(
  code: ErrorCode,
  fields?: readonly FieldProblem[],
  message?: string,
): ErrorBody {
  return {
    error: {
      code,
      message: message ?? MESSAGES[code],
      ...(code === 'validation_failed' ? { fields: fields ?? [] } : {}),
    },
  };
}

/** An error response in the one shape, with the status its code is sent with. */
export function errorResponse(code: ErrorCode, options: ErrorOptions = {}): Response {
  return new Response(JSON.stringify(errorBody(code, options.fields, options.message)), {
    status: ERROR_STATUS[code],
    headers: { 'content-type': JSON_TYPE, ...options.headers },
  });
}
