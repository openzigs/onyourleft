// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Identity on an instance (#772, #773, #774): an athlete is **a set of device
 * keys**, and nothing else proves who they are. There is no password, anywhere
 * (ruling Q12).
 *
 * ## Signing in — #772
 *
 * ```text
 * POST /auth/challenge {publicKey}                 → {nonce, expiresAt}      60 s, single use
 * POST /auth/session   {statement…, signature}     → {sessionToken, …}      the token shown once
 * POST /rooms/{id}/ticket (Authorization: Bearer)  → {ticket, expiresAt}    30 s, one room, one hello
 * ```
 *
 * The device signs `@onyourleft/domain`'s {@link deviceStatementBytes}: the
 * purpose, this instance's origin, the nonce, its public key and when it
 * signed. What is refused, each with its own code, in the order it is checked:
 *
 * 1. `wrong_purpose` — the statement is not a sign-in (an activity record's
 *    signature, or a LINK or RECOVER statement, which add keys).
 * 2. `wrong_instance` — the statement names another instance's origin.
 * 3. `challenge_unknown`, `challenge_used`, `challenge_expired` — the nonce was
 *    never issued to this key, was already spent, or is past its 60 s. The
 *    nonce is spent HERE, before the signature is checked, so a replay of a
 *    whole request that once succeeded is `challenge_used`.
 * 4. `bad_signature` — the key did not sign these bytes.
 * 5. `key_revoked` — it did, and the key has been revoked (#773).
 *
 * A key the instance has never seen **registers** a new athlete, as the
 * instance's registration mode allows (#775), and the answer carries the ten
 * recovery codes, once (ruling Q1):
 *
 * - `approval` — **the default** (rulings Q5 and Q13): the athlete is created
 *   `pending`, with a session that reaches their own account and nothing
 *   else, until the owner or the deputy approves or refuses them;
 * - `invite` — only with a moderator's single-use invitation, spent in the
 *   same transaction that registers;
 * - `open` — active at once;
 * - `closed` — `registration_closed`.
 *
 * A key the operator named as the owner's or the deputy's registers active in
 * every mode, or approval-required registration could never approve its
 * first rider — and a PENDING account signing in with one (the key was named
 * after the account registered) is activated there and then, and logged,
 * because no moderator may approve a moderator (#891's review). New registrations are limited per client address
 * (`rate-limit.ts` §`addressKey`), and a refused or suspended athlete's every
 * key is refused at sign-in.
 *
 * ## What is stored
 *
 * The SHA-256 of every secret the instance hands out — session tokens,
 * recovery codes, link codes, email-recovery and address-confirmation
 * tokens — and never the secret.
 * Tickets and rate-limit counts live in memory (`tickets.ts`,
 * `rate-limit.ts`). A copy of the database authenticates nobody.
 *
 * ## More than one device — #773
 *
 * A signed-in device mints a **link code** (5 minutes, single use); the new
 * device, holding its OWN new key, signs a LINK statement and presents the
 * code, and its key is added. Every device lost: a recovery code, or — only
 * where the operator enabled it — an emailed link, adds a key the same way
 * with a RECOVER statement. ⚠️ An address given for email recovery is bound
 * only once the athlete follows the single-use, 24-hour link mailed to it,
 * from a device signed in as them (#865): until then it recovers nothing, and
 * giving an address answers the same whether or not somebody holds it.
 * ## A suspended rider's way out — #898
 *
 * A suspension ends every session and refuses sign-in, and still leaves the
 * rider able to take their data out and delete their account: a signed
 * `oyl-auth-v1` statement at `POST /v1/auth/leave-session` opens a session
 * whose scope is `leave` (migration 0012), for an hour, which the handler lets
 * reach exactly the routes that declare `admitsSuspended`. It authenticates
 * nobody once the suspension is lifted. Deleting the account — from any
 * session — needs a step-up ({@link Identity.stepUp}): a recovery code, or a
 * fresh `oyl-erase-account-v1` statement from one of the athlete's live keys.
 *
 * Revoking the last key and renaming are refused by the STORE, in the
 * transaction that writes (#867). A revoked key's records stay valid: verification
 * is by the record and the key in it (ADR 0014 D-6), never by the key's
 * status here.
 */

import {
  AUTH_PURPOSE,
  checkDisplayName,
  ERASE_ACCOUNT_PURPOSE,
  deviceStatementBytes,
  LINK_PURPOSE,
  RECOVER_PURPOSE,
  type DevicePurpose,
  type DisplayNameProblem,
} from '@onyourleft/domain';
import { declaredMassAdmissible } from '@onyourleft/physics';

import {
  DEFAULT_REGISTRATION,
  DEFAULT_USERNAMES,
  type RegistrationMode,
  type UsernameMode,
} from '../config.ts';
import type { ErrorCode, FieldProblem } from '../errors.ts';
import {
  DEFAULT_PUBLIC_ROOM_THRESHOLDS,
  publicRoomEligibility,
  type Eligibility,
  type PublicRoomThresholds,
} from '../moderation/eligibility.ts';
import {
  checkReason,
  createModeration,
  type Moderation,
  type ModerationLimits,
  type Moderators,
} from '../moderation/moderation.ts';
import {
  createOwnerClaim,
  DEFAULT_OWNER_CLAIM_LIMITS,
  type OwnerClaim,
  type OwnerClaimLimits,
} from './owner-claim.ts';
import {
  InviteRefusedError,
  OwnershipConflictError,
  type AccountChange,
  type AccountChangeKind,
  type DeviceKey,
  type Session,
  isEstablished,
  type KeyAddedVia,
  type RecoveryStepUp,
  type SessionScope,
  type SqlStore,
  type Take,
  UsernameTakenError,
} from '../store/sql-store.ts';
import type {
  OpenedSignIn,
  SignInCount,
  SignInDevice,
  SignInOrigin,
  SignInRefusal,
} from '../store/sign-ins.ts';
import { checkUsername, USERNAME_PROBLEMS } from './username.ts';
import { logEvent, type LogSink } from '../log.ts';
import { createMailQueue } from './mail-queue.ts';
import {
  billingMailText,
  CONFIRM_LINK_PATH,
  confirmationMailText,
  mailLink,
  RECOVER_LINK_PATH,
  recoveryMailText,
  recoveryNoticeText,
  type RecoveryChange,
  type RecoveryMailText,
} from './recovery-mail.ts';
import {
  isPublicKey,
  isSignature,
  randomHex,
  randomToken,
  sha256Hex,
  verifyEd25519,
} from './crypto.ts';
import { HIDDEN_DISPLAY_NAME, publicAthlete, type PublicAthlete } from './public-athlete.ts';
import {
  isKnownHealthDataConsentVersion,
  supersedesHealthDataConsent,
} from './health-data-consent.ts';
import { DEFAULT_HISTORY_SEARCHES } from '../history/history.ts';
import { clientKey, createRateLimiters, type RateLimit } from './rate-limit.ts';
import { signInOrigin, type CountryOf } from './sign-in-origin.ts';
import { createRoomSessions, type RoomSessions } from './room-sessions.ts';
import { createTicketBook, type MintedTicket } from './tickets.ts';

/** A challenge's life: #772's "+60 s". */
export const CHALLENGE_LIFETIME_SECONDS = 60;
/** A session's life. */
export const SESSION_LIFETIME_SECONDS = 30 * 24 * 60 * 60;
/**
 * A suspended athlete's way-out session's life (#898): long enough to take
 * the data out and delete the account, and no longer.
 */
export const LEAVE_SESSION_LIFETIME_SECONDS = 60 * 60;
/** A link code's life: #773's "≤ 5 minutes". */
export const LINK_CODE_LIFETIME_SECONDS = 5 * 60;
/** An emailed recovery link's life. */
export const EMAIL_RECOVERY_LIFETIME_SECONDS = 30 * 60;
/** A billing token's life (#3509, ADR 0106 D-5.1): short, as D-2.3 asks. Chosen. */
export const BILLING_TOKEN_LIFETIME_SECONDS = 15 * 60;
/** A billing session's life (#3509): long enough to manage a subscription. Chosen. */
export const BILLING_SESSION_LIFETIME_SECONDS = 60 * 60;
/** An invitation's life (#775). */
export const INVITE_LIFETIME_SECONDS = 7 * 24 * 60 * 60;
/** The life of the link that confirms a recovery address (#865). */
export const EMAIL_CONFIRMATION_LIFETIME_SECONDS = 24 * 60 * 60;
/**
 * How long a newly confirmed recovery address is HELD (#1194, ADR 0047 D-8):
 * until then it recovers nothing, steps nothing up, and revoking the key that
 * bound it clears it. Past it, the address is established.
 */
export const RECOVERY_ADDRESS_HOLD_SECONDS = 7 * 24 * 60 * 60;
/**
 * How long after a `recover` with the reset the same device may ask again for
 * its codes when the answer never reached it (#3753, `sql-store.ts`
 * §`unseenResetIn`): long enough to retry after a dropped connection, short
 * enough that a key taken later finds the way shut.
 */
export const RESET_ANSWER_WINDOW_SECONDS = 10 * 60;
/** The most recovery addresses an account holds, held or established (#1194). */
export const RECOVERY_ADDRESS_LIMIT = 2;
/** How many recovery codes a new athlete is shown (ruling Q1). */
export const RECOVERY_CODE_COUNT = 10;
/** The name a new athlete has until they choose one — and what others see of a hidden one (#83). */
export const DEFAULT_DISPLAY_NAME = HIDDEN_DISPLAY_NAME;

/** The limits, all per minute unless named otherwise. */
export interface IdentityLimits {
  readonly challengePerKey: RateLimit;
  readonly challengePerAddress: RateLimit;
  /** How many times a display name may change in {@link renameWindowSeconds}. */
  readonly renamesPerWindow: number;
  readonly renameWindowSeconds: number;
  /**
   * Mails asked for by one email address — a recovery code by
   * `POST /v1/auth/recover/email`, or a billing code by `POST /v1/billing/mail`
   * by address or by username, each kind counted apart — from every client
   * address together (#4201). Larger than {@link emailRecoveryPerRequester},
   * and counted only for a request under that one, so spending it takes more
   * than one client address. ⚠️ It raises the cost of shutting the rider out
   * for an hour and does not close it: enough client addresses still spend
   * it. Over it the answer is `rate_limited`, the same whether or not the
   * address or name is held.
   */
  readonly emailRecoveryPerAddress: RateLimit;
  /**
   * The same mails asked for by one email address (or, for billing, one
   * username) from one client address (#4201): what one requester may ask
   * for one account. Over it the answer is `rate_limited`, the same whether
   * or not the address or name is held, and nothing is counted against
   * {@link emailRecoveryPerAddress}, so a stranger who knows the address
   * spends this allowance and not the rider's.
   */
  readonly emailRecoveryPerRequester: RateLimit;
  /** New accounts per client address (#775). */
  readonly registrationPerAddress: RateLimit;
  /**
   * Confirmation mail (#865, #883), three limits and one exception — see
   * {@link IdentityLimits.confirmationsPerAthleteAddress}. How many times one
   * athlete may give an address, whatever the address: over it the answer is
   * `rate_limited`, which says nothing about who holds the address.
   */
  readonly confirmationRequestsPerAthlete: RateLimit;
  /**
   * How many times one athlete may give an address in a UTC day (the Fable
   * review of #3769), on top of {@link confirmationRequestsPerAthlete}: every
   * confirmation is a mail against the instance's one daily send budget
   * (`mail/smtp-mailer.ts`), and five an hour let one account spend it.
   * Over it the answer is `rate_limited`, like the hourly limit's.
   *
   * A count, not a {@link RateLimit}, because its window is a day: its key is
   * an athlete id, which the store holds anyway, never an internet or email
   * address, so the privacy policy's hour (#892) is not what bounds it. The
   * window is the UTC day, the budget's own, and is swept at its end.
   */
  readonly confirmationRequestsPerAthletePerDay: number;
  /**
   * How many recovery-code mails one athlete may be sent in a UTC day (#3781,
   * the Fable reviews of #3769 and #3773), whichever of their addresses was
   * asked for — but **only while the day's recovery share is under
   * pressure** ({@link RecoveryMailer.recoveryUnderPressure}), and counting
   * only the mails asked for from then on (the Fable review of #3796).
   * Counted INSIDE the mail queue, once the address has been found to be an
   * athlete's, so the answer to `POST /v1/auth/recover/email` stays the same
   * whether or not it is: over it, the request is answered as every other is,
   * no mail goes, and the mailer logs a problem line and counts it
   * ({@link RecoveryMailer.recoveryCapped}). Without it a caller asking, an
   * hour apart, for a few held addresses — each under
   * {@link emailRecoveryPerAddress} — could spend the recovery codes' share
   * of the day's send budget (`mail/smtp-mailer.ts` §`mailShares`) and leave
   * another rider who has lost their devices with no mail until midnight UTC.
   *
   * Why not always: the route needs no sign-in, so a cap that counted every
   * request would let a stranger who knows a rider's address spend her three
   * in the first minute of the day and stop her recovery mail until
   * midnight. On an ordinary day nobody can be capped; to spend a rider's
   * cap a caller must first push the day's count past half the recovery
   * share, the many-address flood the cap exists to stop.
   *
   * A count, not a {@link RateLimit}, for {@link confirmationRequestsPerAthletePerDay}'s
   * reason: the key is an athlete id, the window the budget's UTC day.
   */
  readonly recoveryMailsPerAthletePerDay: number;
  /**
   * How many notices of a username set or changed (#4149) one athlete may
   * queue in a day. A count, keyed by athlete id, over its own limiter, so a
   * rider switching between two names cannot spend the day's budget with it.
   * Such a notice is sent at the recovery codes' share, never the tenth kept
   * for notices of a recovery ({@link noticeShare}), so even many accounts
   * renaming together cannot reach that tenth.
   */
  readonly usernameNoticesPerAthletePerDay: number;
  /**
   * How many links one athlete may have mailed to one address. Keyed by the
   * PAIR, so one athlete cannot use up another's share: Mallory asking for
   * Anna's address as often as she likes leaves Anna's own requests untouched.
   */
  readonly confirmationsPerAthleteAddress: RateLimit;
  /**
   * How many links one address may be sent in a window by the ordinary path:
   * whoever asks, however many accounts they hold.
   */
  readonly confirmationsPerAddress: RateLimit;
  /**
   * How many links over {@link confirmationsPerAddress} one address may be
   * sent in a window, as an athlete's FIRST link to it (#883, #889's B2).
   *
   * ⚠️ **The hard ceiling per address is `confirmationsPerAddress.limit +
   * firstLinksPerAddress.limit` a window, and nothing exceeds it**: not a
   * loop of fresh registrations each giving the address, and not a loop of
   * email-less accounts each giving it once. Until #889's re-review the
   * first-link exception had no ceiling of its own, so every new account —
   * and registration mints one per request — mailed the address once more.
   *
   * Why the exception is kept at all: without it a stranger spending the
   * ordinary share at the top of every window would silently starve the
   * address's owner, which is the harm #865 removes. It is granted only to an
   * athlete whose account is at least one {@link confirmationsPerAddress}
   * window old, so a registration never takes it (its account is new by
   * definition) and nor does an account made to flood with.
   *
   * The trade, stated: an attacker who holds `firstLinksPerAddress.limit`
   * accounts aged a window or more, and spends them together with the
   * ordinary share at the top of each window, still starves the owner — who
   * is delayed until a window in which they ask first. What the exception
   * buys is that starving the owner costs aged accounts rather than nothing;
   * what it costs is at most `firstLinksPerAddress.limit` more mails an
   * address a window.
   */
  readonly firstLinksPerAddress: RateLimit;
  /**
   * How many times one athlete may search their history in a window (#918):
   * `POST /v1/history/search` makes the instance embed the query, which is
   * the embedding model's work on this instance's machine, so a signed-in
   * rider in a loop could otherwise keep it busy. Keyed by the athlete, never
   * an address; swept at the end of its window like every other limit here.
   * A write-up asks once per run (the history step), so 30 a minute is far
   * over any rider's use. Chosen.
   */
  readonly historySearchesPerAthlete: RateLimit;
  /**
   * Sealed requests per session (#1191, ADR 0047 D-9): counted on the
   * session's token hash BEFORE any X25519, so a signed-in caller in a loop
   * costs a hash and a lookup per request past it, never a Diffie–Hellman.
   */
  readonly sealedPerSession: RateLimit;
  /**
   * Sealed requests with no session (register, link, recover) per client
   * address, before any X25519 (#1191, D-9). ⚠️ Per RIDER only through
   * `client-address.ts`: behind `cloudflared` every request comes from one
   * peer unless the operator sets `OYL_INSTANCE_CLIENT_ADDRESS_HEADER` and
   * trusts the proxy, and then this is one shared bucket — and an address the
   * adapter did not know at all is the bucket `unknown`.
   */
  readonly sessionlessSealedPerAddress: RateLimit;
  /**
   * Notices of illegal content per client address (#907): the notice page
   * takes them from anybody, with no account, so an address is the only
   * thing to count. In memory, like every limit here, so no address is
   * stored; the instance's own cap is counted from the store
   * (`moderation.ts` §`NOTICES_PER_HOUR`).
   */
  readonly noticesPerAddress: RateLimit;
  /**
   * Usernames tried per client address at sign-up, and per athlete when one
   * is changed (#3509, ADR 0105 D-2.2): every try is counted BEFORE the name
   * is looked up, so the one answer that says a name exists — `username_taken`
   * — is rate-limited. ⚠️ It slows enumeration and does not close it, which
   * D-2.2 accepts for the invite-only beta; #3514 covers it before `open`.
   */
  readonly usernameChecksPerAddress: RateLimit;
  /**
   * Sign-in mails asked for by one username from one client address
   * (#4190): what one requester may ask for one account. Over it the answer
   * is `rate_limited`, the same whether or not the name exists, and nothing
   * is counted against {@link signInMailsPerUsername}, so a stranger who
   * knows the name spends this allowance and not the rider's.
   */
  readonly signInMailsPerRequester: RateLimit;
  /**
   * Sign-in mails asked for by one username, from every client address
   * together (#3509, #4190): a mail to its account's addresses each time, so
   * the account cannot be mailed without end. Larger than
   * {@link signInMailsPerRequester}, and counted only for a request under
   * that one, so spending it takes this many sends from more than one
   * address. ⚠️ It raises the cost of shutting the rider out for an hour and
   * does not close it: enough client addresses still spend it. Over it the
   * answer is `rate_limited`, the same whether or not the name exists.
   */
  readonly signInMailsPerUsername: RateLimit;
  /**
   * Room tickets minted by one athlete (#3815): `POST /v1/rooms/{roomId}/ticket`
   * reads the store several times and holds a ticket in memory for each, and
   * {@link sealedPerSession} counts per session, so an athlete with several
   * sessions had several allowances. Keyed by the athlete, never an address.
   * Over it the answer is `rate_limited`. The book itself also holds no more
   * than `UNSPENT_TICKETS_PER_ATHLETE` of one athlete's (`tickets.ts`).
   */
  readonly ticketsPerAthlete: RateLimit;
}

export const DEFAULT_LIMITS: IdentityLimits = {
  challengePerKey: { limit: 10, windowMs: 60_000 },
  challengePerAddress: { limit: 60, windowMs: 60_000 },
  renamesPerWindow: 3,
  renameWindowSeconds: 24 * 60 * 60,
  // Chosen (#4201, maintainer decision 2026-12-17): two requesters' worth.
  emailRecoveryPerAddress: { limit: 6, windowMs: 60 * 60_000 },
  // Chosen: what one address allowed every requester before #4201.
  emailRecoveryPerRequester: { limit: 3, windowMs: 60 * 60_000 },
  registrationPerAddress: { limit: 3, windowMs: 60 * 60_000 },
  confirmationRequestsPerAthlete: { limit: 5, windowMs: 60 * 60_000 },
  // Chosen: a rider gives an address once, and again for a typo; three a day
  // is far under the daily send budget, so no one account can spend it.
  confirmationRequestsPerAthletePerDay: 3,
  // Chosen: a rider who has lost their devices asks once, and again if the
  // mail was slow or went to spam; three a day is far under the recovery
  // codes' share, so a few accounts cannot spend it.
  recoveryMailsPerAthletePerDay: 3,
  // Chosen (#4149): a rider tries a name or two and corrects one; three a day
  // tells them each time and bounds what one account can spend of the budget.
  usernameNoticesPerAthletePerDay: 3,
  confirmationsPerAthleteAddress: { limit: 3, windowMs: 60 * 60_000 },
  confirmationsPerAddress: { limit: 10, windowMs: 60 * 60_000 },
  firstLinksPerAddress: { limit: 3, windowMs: 60 * 60_000 },
  historySearchesPerAthlete: DEFAULT_HISTORY_SEARCHES,
  // Chosen: a rider's app makes a few sealed calls a minute, and a write-up a
  // dozen; 120 is far over that and still bounds a loop.
  sealedPerSession: { limit: 120, windowMs: 60_000 },
  // Chosen: registering, linking and recovering are a handful of requests a
  // rider makes once; the inner routes' own limits apply after this one.
  sessionlessSealedPerAddress: { limit: 30, windowMs: 60_000 },
  // Chosen: one person reporting what they saw sends one or two; five an
  // hour leaves room for a correction and bounds a script.
  noticesPerAddress: { limit: 5, windowMs: 60 * 60_000 },
  // Chosen (#3509): a rider choosing a name tries a few; ten an hour bounds a
  // script listing names to a slow trickle per address.
  usernameChecksPerAddress: { limit: 10, windowMs: 60 * 60_000 },
  // Chosen (#3509): as email recovery's per address; since #4190 per
  // requester, so someone else's asking does not spend the rider's three.
  signInMailsPerRequester: { limit: 3, windowMs: 60 * 60_000 },
  // Chosen (#4190): as `confirmationsPerAddress`, the most mails of one kind
  // an address here is sent in an hour; more than three requesters' worth.
  signInMailsPerUsername: { limit: 10, windowMs: 60 * 60_000 },
  // Chosen (#3815): a rider mints one ticket to join a room and one more for
  // each reconnect; thirty a minute is far over a flaky connection's
  // reconnects and bounds a loop.
  ticketsPerAthlete: { limit: 30, windowMs: 60_000 },
};

/**
 * Which share of the day's mail budget a notice may go into
 * (`mail/smtp-mailer.ts` §`mailShares`): `notice`, the whole budget, or
 * `recovery`, which stops a tenth short of it. Unset is `notice`.
 */
export type NoticeShare = 'notice' | 'recovery';

/**
 * How a mailed code reaches a rider. The Node adapter supplies the SMTP
 * mailer (`mail/smtp-mailer.ts`, #3734) when the operator configures SMTP,
 * and none otherwise.
 *
 * ⚠️ **A mailer sends `mail` as it is** (#1194, ADR 0047 D-8): the token is a
 * code the rider TYPES into the app, and the mail holds no link of any kind —
 * no URL on the instance's origin or any other, no custom scheme, no App
 * Link. `docs/operating-an-instance.md` §"Email recovery" says why, and says
 * not to route the mail through Cloudflare Email Routing.
 *
 * A mailer logs its own failures, never with the address (#3743): the
 * identity swallows a rejected send, because what it would tell a caller is
 * whether the address is held.
 */
export interface RecoveryMailer {
  /** A recovery code: the token goes in `POST /v1/auth/recover`'s `emailToken`. */
  send(address: string, token: string, mail: RecoveryMailText): Promise<void>;
  /**
   * The code that confirms `address` (#865): the token goes in
   * `POST /v1/auth/recovery-email/confirm`, from a device signed in as the
   * athlete. Until it does, the address recovers nothing.
   */
  confirm(address: string, token: string, mail: RecoveryMailText): Promise<void>;
  /**
   * A notice of a recovery (#3743, NIST SP 800-63B-4): a key added by
   * recovery, or the codes replaced. It says what happened and when, and
   * carries no code and no link.
   */
  notice(address: string, mail: RecoveryMailText, share?: NoticeShare): Promise<void>;
  /**
   * Whether the day's recovery-code share is under pressure (#3781, the
   * Fable review of #3796): only then is the per-athlete cap
   * ({@link IdentityLimits.recoveryMailsPerAthletePerDay}) enforced. A mailer
   * with no daily budget leaves it out, and is never under pressure.
   */
  recoveryUnderPressure?(): Promise<boolean>;
  /**
   * A recovery-code mail the per-athlete cap dropped (#3781): the mailer
   * logs a problem line and counts it, with no address and no athlete.
   */
  recoveryCapped?(): void;
}

export interface IdentityOptions {
  readonly store: SqlStore;
  /** This instance's origin, as a device signs it: `https://ride.example`. */
  readonly origin: string;
  /** Unix milliseconds. */
  readonly now?: () => number;
  /** How this instance takes new riders (#775). Unset is `approval` (`config.ts` §`DEFAULT_REGISTRATION`). */
  readonly registration?: RegistrationMode;
  /** Whether riders have usernames here, and must (#3509). Unset is `off` (`config.ts` §`DEFAULT_USERNAMES`). */
  readonly usernames?: UsernameMode;
  /**
   * The operator declared TLS ends on this machine (#3509, ADR 0105 D-2.3).
   * With an `https:` origin, a mailed code then also carries a link
   * ({@link mailLinkBase}); otherwise the typed code alone.
   */
  readonly tlsEndsOnBox?: boolean;
  /** Public-room eligibility's thresholds (#775). */
  readonly publicRooms?: PublicRoomThresholds;
  /** Email recovery: absent unless the operator enabled it (ruling Q1). */
  readonly emailRecovery?: RecoveryMailer;
  /** Where a queued mail's unexpected failure is logged, by its name alone (#3743). */
  readonly log?: LogSink;
  /** Called for each mail dropped because the mail queue was full (#3781): `/metrics`' counter. */
  readonly onMailDropped?: () => void;
  readonly limits?: IdentityLimits;
  /** The device keys of the owner and the deputy, who moderate (#83, ruling Q13). */
  readonly moderators?: Moderators;
  readonly moderationLimits?: ModerationLimits;
  /** How often a claim code may be tried (#2782): ADR 0069 D-4's sign-in limits unless a test sets its own. */
  readonly ownerClaimLimits?: OwnerClaimLimits;
  /**
   * ADR 0080 D-3 (#2784): while the instance is UNCLAIMED — no owner key in
   * the environment or the database — and holds no athlete, every
   * registration is refused, whatever the mode. Only where the owner can
   * claim it: the Node adapter with the setup wizard's loopback listener
   * (`instance.ts`). Elsewhere, the Durable Object adapter and an instance
   * with no loopback port, nothing could ever claim it, so the rule would
   * refuse every rider for good, and it is not applied.
   */
  readonly refuseWhileUnclaimed?: boolean;
  /**
   * Whether a new account keeps how it joined (#5119, ADR 0130 D-7): only
   * with the admin pages about riders switched on.
   */
  readonly keepsHowJoined?: boolean;
  /**
   * Whether a record of each sign-in is kept (#5122, ADR 0130 D-3, D-9), and
   * what answers the country of an address. Absent, nothing is kept, counted
   * or looked up.
   */
  readonly signInRecords?: { readonly countryOf?: CountryOf };
}

export type Outcome<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly code: ErrorCode;
      readonly fields?: readonly FieldProblem[];
      /** A fixed sentence in place of the code's own (`errors.ts` §`ErrorOptions.message`). */
      readonly message?: string;
    };

/** Who a request is, once its session has been checked. */
export interface Caller {
  readonly athleteId: string;
  readonly deviceKey: string;
  readonly tokenSha256: string;
  /**
   * `pending` for an athlete awaiting approval (#775): the handler lets such a
   * caller reach only the routes that declare `admitsPending`. `suspended`
   * for a suspended athlete's way-out session (#898): only the routes that
   * declare `admitsSuspended` — the account export and deletion.
   */
  readonly standing: 'active' | 'pending' | 'suspended';
}

/** What a step-up may carry (#898): one of the athlete's recovery codes, or a fresh signature. */
export interface StepUpProof {
  readonly recoveryCode?: unknown;
  /** A signed `oyl-erase-account-v1` statement from one of the athlete's live keys. */
  readonly statement?: unknown;
}

/** What a device sends to prove it holds a key. */
export interface SignedStatement {
  readonly purpose: string;
  readonly instanceOrigin: string;
  readonly nonce: string;
  readonly publicKey: string;
  readonly issuedAt: number;
  readonly signature: string;
}

export interface SessionGranted {
  readonly sessionToken: string;
  /** Unix seconds. */
  readonly expiresAt: number;
  readonly athleteId: string;
  readonly displayName: string;
  readonly registered: boolean;
  /** `pending` until a moderator approves an approval-required registration (#775). */
  readonly registrationState: string;
  /** Only when this sign-in registered the athlete: shown once, and never again. */
  readonly recoveryCodes?: readonly string[];
}

export interface DeviceView {
  readonly publicKey: string;
  readonly addedAt: number;
  readonly lastUsedAt: number | null;
  readonly revokedAt: number | null;
  /** Whether this is the device asking. */
  readonly thisDevice: boolean;
}

/**
 * A recovery address as the device list shows it (#1194): what the one-off
 * review asks the rider about, held or established.
 */
export interface RecoveryAddressView {
  readonly address: string;
  /** When it was confirmed; `null` for one bound before the hold existed. */
  readonly confirmedAt: number | null;
  /** When its hold ends, Unix seconds; `null` once it is established. */
  readonly heldUntil: number | null;
  /** The key that gave it; `null` for one bound before the hold existed. */
  readonly boundByKey: string | null;
}

/** What `GET /v1/auth/devices` answers (#1194 adds the addresses). */
export interface DevicesView {
  readonly devices: readonly DeviceView[];
  readonly recoveryAddresses: readonly RecoveryAddressView[];
}

/** The recovery options `recover` carries beside its secret (#1194, ADR 0047 D-8). */
export interface RecoverOptions {
  /** The full reset: new codes, every address cleared, everything mailed or minted voided. */
  readonly reset?: unknown;
  /** Revoke every other key, each as a plain revoke. */
  readonly revokeOtherKeys?: unknown;
}

/** One account-change entry as a device is shown it (#1193). */
export type AccountChangeView = Omit<AccountChange, 'athleteId'>;

/** An entry as a device and the export show it: everything but the athlete, who is asking. */
export function accountChangeView(entry: AccountChange): AccountChangeView {
  return {
    id: entry.id,
    at: entry.at,
    kind: entry.kind,
    actorKey: entry.actorKey,
    subjectKey: entry.subjectKey,
    via: entry.via,
    address: entry.address,
  };
}

/**
 * An entry as `GET /v1/auth/account-changes` answers it: the view, plus the
 * day the SUBJECT key was added, so a notice can name a revoked key ("the key
 * added on 1 August") from the entry alone (#1193, the owner's ruling of
 * 2026-10-09). Read from `device_key` at read time — a revoked key's row is
 * kept, so it is always there — and `null` for an entry with no subject.
 */
export interface AccountChangeRead extends AccountChangeView {
  /** Unix seconds; `null` when the entry names no subject key. */
  readonly subjectAddedAt: number | null;
}

/** The account-change log as one device reads it (#1193, ADR 0047 D-8). */
export interface AccountChanges {
  readonly changes: readonly AccountChangeRead[];
  /** This device's mark: the highest entry id it has acknowledged, or 0. */
  readonly acknowledgedThrough: number;
  /** Entries after that mark that {@link noticedBy} this device. */
  readonly notices: readonly AccountChangeRead[];
}

/**
 * Kinds the log took after #1193's six, answered only to a device that names
 * them in `include` (#3931). An app from before #4149 reads the whole list as
 * unreadable if it meets a kind it does not know (the app's `instance-port.ts`
 * §`accountChangesFrom`; since #4149 it skips one), and would then show the
 * rider no notice at all — a later key added among them. So such an app is not
 * handed one; the account export, which no app parses, carries every entry.
 *
 * ⚠️ **Its acknowledgement still moves the mark past an entry it was not sent**
 * (#4149, decided): holding the mark before that entry would leave such an
 * app the notices it acknowledged for good, since it can never be shown the
 * entry that blocks them. A later app on that device then lists the entry
 * without noticing it; every device with a current app is noticed of it, and
 * a username change is mailed to the established addresses besides.
 */
export const OPT_IN_ACCOUNT_CHANGE_KINDS: readonly AccountChangeKind[] = [
  'username_set',
  // #5119: with no key as its actor, which an app from before it reads as no entry at all.
  'key_revoked_by_operator',
  'address_cleared_by_operator',
];

/**
 * Whether the device holding `deviceKey` is told of `entry` (#1193, #3744):
 * every change another key made — and a key added to the account by ANY key
 * but the added key itself.
 *
 * ⚠️ **Until #3744 a key added with a link code was noticed only by the keys
 * that had not minted the code**, since the minting key is the entry's
 * actor. A rider with one device who linked a second was then told of it on
 * no device at all, and nor was one whose code somebody else used first. So
 * a `key_added` is noticed by every key but its subject: the device that
 * minted the code is told the code was used, with the revoke beside it (the
 * app's `InstanceDevices.tsx`), and the new device is not told of itself.
 * A key added by recovery is its own actor and subject, so the rule is the
 * same for it as before.
 */
export function noticedBy(entry: AccountChangeView, deviceKey: string): boolean {
  return entry.kind === 'key_added' ? entry.subjectKey !== deviceKey : entry.actorKey !== deviceKey;
}

/** What an athlete sees of their own account (#775). */
export interface Account {
  readonly athleteId: string;
  readonly displayName: string;
  readonly registrationState: string;
  readonly adultConfirmedAt: number | null;
  readonly moderatorRole: 'owner' | 'deputy' | null;
  readonly publicRooms: Eligibility;
  /** The rider's own username, or `null` (#3509): shown to them, and to no other rider. */
  readonly username: string | null;
  /** When the rider consented to health data at sign-up, or `null` (#3509, ADR 0105 D-4.5). */
  readonly healthDataConsentedAt: number | null;
  /** Which wording of that consent they agreed to, or `null` (#3515). */
  readonly healthDataConsentVersion: string | null;
}

/** What a registration may carry beyond the signed statement. */
export interface RegistrationFields {
  readonly displayName?: unknown;
  readonly recoveryEmail?: unknown;
  /** `invite` mode: a moderator's invitation. */
  readonly inviteCode?: unknown;
  /** `true` when the rider confirms they are 18 or over (ruling Q5). */
  readonly confirmsAdult?: unknown;
  /** A username, where the instance takes them (#3509, ADR 0105 D-2.2). */
  readonly username?: unknown;
  /** `true` when the rider gives the explicit consent to health data (#3509, ADR 0105 D-4.5). */
  readonly consentsToHealthData?: unknown;
  /**
   * Which wording of that consent the app showed (#3515): one of
   * `health-data-consent.ts` §`HEALTH_DATA_CONSENT_VERSIONS`, and required
   * beside a consent.
   */
  readonly healthDataConsentVersion?: unknown;
  /**
   * `true` when the device is renewing a sign-in it already held (#4514): a
   * key the instance does not hold then registers NOBODY and is refused
   * `unauthenticated`. An account deleted, or a key erased with it, would
   * otherwise come back as a new, empty account the rider never asked for.
   */
  readonly renew?: unknown;
}

/** What a sign-in mail is asked for by (#3509): an address, or a username. */
export interface SignInMailRequest {
  readonly address?: unknown;
  readonly username?: unknown;
}

export interface Identity {
  readonly origin: string;
  /** Blocking, reporting and the moderators' tools (#83), over the same store and clock. */
  readonly moderation: Moderation;
  /** The owner's claim (#2782, ADR 0080 D-3), over the same store, clock and named keys. */
  readonly ownerClaim: OwnerClaim;
  readonly emailRecoveryEnabled: boolean;
  /**
   * Resolves once every mail queued so far has been sent or has failed
   * (#3743): every mail is sent after the request that caused it is answered.
   */
  mailSettled(): Promise<void>;
  /**
   * Waits for every mail queued so far, for at most `boundMs` (#3781): the
   * instance's stop. `false` if the bound came first.
   */
  drainMail(boundMs: number): Promise<boolean>;
  /**
   * Queue the notices the day's mail budget refused, kept owed in the store
   * (#3743): the instance calls this every hour (`instance.ts`), so a notice
   * goes at the latest in the first hour of the next UTC day. First, and
   * with or without a mailer, every notice owed for longer than
   * {@link OWED_NOTICE_MAX_AGE_SECONDS} is deleted unsent (#3781).
   */
  sendOwedNotices(): void;
  /**
   * The registration mode a new rider meets now (#2784, ADR 0080 D-6): the
   * database's, which the setup wizard or `operator registration set` wrote,
   * else `OYL_INSTANCE_REGISTRATION`'s. Read on every registration, so a
   * change applies without a restart.
   */
  registrationMode(): Promise<RegistrationMode>;
  challenge(
    publicKey: unknown,
    address: string | null,
  ): Promise<Outcome<{ nonce: string; expiresAt: number }>>;
  /**
   * Sign in, or register a key this instance has not seen. On an instance
   * that holds keys the route is reached only sealed (#1192, #1210, ADR 0047
   * D-7): the handler refuses a plaintext request before this is called.
   */
  signIn(
    statement: unknown,
    registration: RegistrationFields,
    address?: string | null,
    /** What the request's `Origin` says it is (#5122), for the sign-in's record alone. */
    device?: SignInDevice,
  ): Promise<Outcome<SessionGranted>>;
  /** The caller behind an `Authorization` header, or `undefined`. */
  authenticate(authorization: string | null): Promise<Caller | undefined>;
  signOut(caller: Caller): Promise<void>;
  /**
   * A suspended athlete's way out (#898): a signed `oyl-auth-v1` statement
   * from one of their live keys opens a session that reaches the account
   * export and deletion and nothing else, for an hour. `not_suspended` for an
   * athlete who is not suspended, who signs in as usual.
   */
  openLeaveSession(
    statement: unknown,
    address?: string | null,
    device?: SignInDevice,
  ): Promise<Outcome<{ sessionToken: string; expiresAt: number; athleteId: string }>>;
  /**
   * Whether the caller proved, just now, more than holding a session token
   * (#898): one of their unspent recovery codes (checked, not spent — as for
   * revoking the last device), or an `oyl-erase-account-v1` statement signed
   * by one of their own live keys. `step_up_required` when neither is given.
   */
  stepUp(caller: Caller, proof: StepUpProof): Promise<Outcome<null>>;
  me(caller: Caller): Promise<Outcome<PublicAthlete>>;
  /** The caller's own account: registration, 18+ confirmation, role, eligibility (#775). */
  account(caller: Caller): Promise<Outcome<Account>>;
  /** Record the caller's confirmation that they are 18 or over (#775). */
  confirmAdult(caller: Caller, confirmed: unknown): Promise<Outcome<Account>>;
  /**
   * Record the caller's consent to health data, to the wording the app showed
   * them (#3982): how a rider who already has an account agrees again when a
   * new wording adds a purpose, a category or a processor, or gives a consent
   * they never gave. A newer wording supersedes the stored one, which is kept
   * as an earlier consent; the same or an older one changes nothing, and a
   * stored wording this instance does not list is kept. An account made
   * before the instance asked for the consent at sign-up gives it here
   * (#3974), and {@link writesHeld} holds it until it does.
   */
  agreeToHealthData(caller: Caller, consents: unknown, version: unknown): Promise<Outcome<Account>>;
  /**
   * Whether the caller's writes are held (#3910, ADR 0105 D-7) — every route
   * `held` `whileUnconfirmed`: only where the sign-up requires usernames
   * (`required`, the hosted instance), and there until the account has a
   * consent to health data and a CONFIRMED recovery address — one still in
   * its week's hold counts. A moderator is exempt from the address half only
   * (the owner's ruling of 2026-12-08): their health data, too, is kept only
   * with a consent date. Every other mode holds nobody, so a self-hosted
   * instance does not start refusing its riders (ADR 0036 D-3 (a)).
   */
  writesHeld(caller: Caller): Promise<boolean>;
  /** A moderator mints a single-use invitation, logged (#775). */
  mintInvite(
    caller: Caller,
    reason: unknown,
  ): Promise<Outcome<{ inviteCode: string; expiresAt: number }>>;
  profile(athleteId: string): Promise<Outcome<PublicAthlete>>;
  rename(caller: Caller, displayName: unknown): Promise<Outcome<PublicAthlete>>;
  ticket(caller: Caller, roomId: string, declaredMass: unknown): Promise<Outcome<MintedTicket>>;
  /** Who is let into a room by their ticket, and which connections end with their session (`room-sessions.ts`). */
  readonly roomSessions: RoomSessions;
  /** Whose unspent ticket for `roomId` a rejoin token stands for (#3793, `tickets.ts`). Spends nothing. */
  rejoinerOf(roomId: string, rejoinToken: string): string | undefined;
  devices(caller: Caller): Promise<DevicesView>;
  revokeDevice(caller: Caller, publicKey: string, recoveryCode: unknown): Promise<Outcome<null>>;
  mintLinkCode(caller: Caller): Promise<Outcome<{ linkCode: string; expiresAt: number }>>;
  link(statement: unknown, linkCode: unknown): Promise<Outcome<{ athleteId: string }>>;
  /**
   * Add a key with a recovery code or a mailed token (#773), and — #1194 —
   * the full reset and *revoke every other key* in the same transaction. The
   * new codes, with the reset, are answered once — and #3753, if that answer
   * never arrived, the same device sending the same secret with the reset
   * again within {@link RESET_ANSWER_WINDOW_SECONDS}, before it has signed
   * in, has the codes replaced again and answered, rather than `key_in_use`.
   */
  recover(
    statement: unknown,
    proof: { readonly recoveryCode?: unknown; readonly emailToken?: unknown },
    options?: RecoverOptions,
  ): Promise<Outcome<{ athleteId: string; recoveryCodes?: readonly string[] }>>;
  requestEmailRecovery(address: unknown, client: string | null): Promise<Outcome<null>>;
  /**
   * Sign in by email on a new device, asked for by a USERNAME (#3509, ADR 0105
   * D-2.2, D-2.3): a recovery code is mailed to each ESTABLISHED address of
   * the account that holds it, for `POST /v1/auth/recover`'s `emailToken`, by
   * the same route and rules as {@link requestEmailRecovery}. The same answer,
   * in the same time, whether or not the name exists; `not_found` where the
   * instance has no usernames or no mail.
   */
  requestSignInMailByUsername(username: unknown, client: string | null): Promise<Outcome<null>>;
  /** Set or change the caller's username (#3509): `username_taken`, rate-limited, when another holds it. */
  setUsername(caller: Caller, username: unknown): Promise<Outcome<{ username: string }>>;
  /**
   * Mail a BILLING code (#3509, ADR 0105 D-2.3, ADR 0106 D-5.1) to an
   * established address, or to each established address of a username's
   * account: the web account page's own token, which nothing but
   * {@link redeemBillingToken} reads. The same answer whether or not either
   * exists; `not_found` unless the instance has mail and mail links (TLS ends
   * on this machine, an `https:` origin), because the page is a browser,
   * which seals nothing.
   */
  requestBillingMail(request: SignInMailRequest, client: string | null): Promise<Outcome<null>>;
  /**
   * Spend a billing token for a billing session (#3509): single use, and only
   * by the POST that calls this. The session reaches billing alone: it is not
   * a `session` row, so {@link authenticate} never finds it.
   */
  redeemBillingToken(
    token: unknown,
    client: string | null,
  ): Promise<Outcome<{ billingSession: string; expiresAt: number }>>;
  /** Give an address for recovery: mails a code to confirm it, and binds nothing (#865). */
  setRecoveryEmail(caller: Caller, address: unknown): Promise<Outcome<null>>;
  /**
   * Type that code, signed in as the athlete who gave the address (#865): the
   * address is ADDED, held, beside whatever is bound (#1194, item 9's order).
   */
  confirmRecoveryEmail(caller: Caller, token: unknown): Promise<Outcome<null>>;
  /**
   * Clear one of the caller's addresses (#1194): a held one only by the key
   * that bound it, an established one only with a step-up — a recovery code,
   * or a code mailed to THAT address.
   */
  clearRecoveryEmail(
    caller: Caller,
    request: {
      readonly address?: unknown;
      readonly recoveryCode?: unknown;
      readonly emailToken?: unknown;
    },
  ): Promise<Outcome<null>>;
  /**
   * The full reset (#1194): with a step-up — a recovery code, or a code mailed
   * to an established address — new codes, answered once, and every address,
   * pending confirmation, mailed token and link code cleared or voided.
   */
  resetRecovery(
    caller: Caller,
    request: { readonly recoveryCode?: unknown; readonly emailToken?: unknown },
  ): Promise<Outcome<{ recoveryCodes: readonly string[] }>>;
  /**
   * The caller's account-change log (#1193, ADR 0047 D-8): every entry, this
   * device's mark, and the NOTICES — each entry since the caller's device
   * last acknowledged that {@link noticedBy} it: one another key made, or a
   * key added other than the caller's own (#3744). An entry of a kind in
   * {@link OPT_IN_ACCOUNT_CHANGE_KINDS} is in neither unless `include` names
   * it (#3931).
   */
  accountChanges(caller: Caller, include?: readonly string[]): Promise<AccountChanges>;
  /**
   * Move the CALLER's device's mark to `through` (#1193): the session's key,
   * never a key the request names, so no key can mark a notice seen for
   * another device.
   */
  acknowledgeAccountChanges(
    caller: Caller,
    through: unknown,
  ): Promise<Outcome<{ acknowledgedThrough: number }>>;
  /**
   * Forget every rate-limit key — an internet address, a public key, an email
   * address — whose window has ended (#892's review). The Node adapter runs it
   * on every {@link rateLimitSweepPeriodMs} boundary, which is what keeps the
   * privacy policy's "in memory only, for at most an hour" true on an instance
   * nobody asks again.
   */
  sweepRateLimits(): void;
  /** The period {@link sweepRateLimits} must run on: every window ends on one of its boundaries. */
  readonly rateLimitSweepPeriodMs: number;
  /**
   * Clear what ADR 0130 D-5 says is over (#5122): sign-in records and their
   * hourly counts past 90 days, and every session that is over but one a room
   * connection here was let in with. Run hourly and once at start, whether or
   * not the instance keeps records now.
   */
  sweepSignIns(adminIdleSeconds: number): Promise<void>;
  /** How many rate-limit keys are held now, across every limit. */
  heldRateLimitKeys(): number;
  /**
   * Count one history search against the caller (#918). `false` when they are
   * over {@link IdentityLimits.historySearchesPerAthlete}: the route answers
   * `rate_limited` and embeds nothing.
   */
  allowHistorySearch(caller: Caller): boolean;
  /**
   * Count one sealed request against the caller's session (#1191). `false`
   * when over {@link IdentityLimits.sealedPerSession}: `rate_limited`, before
   * any X25519.
   */
  allowSealedRequest(caller: Caller): boolean;
  /**
   * Count one sealed request with no session against the client's address
   * (#1191). `false` when over {@link IdentityLimits.sessionlessSealedPerAddress}.
   */
  allowSessionlessSealedRequest(address: string | null): boolean;
}

/** A UTC day, in milliseconds: the window of a daily count, aligned to midnight UTC. */
const DAY_MS = 24 * 60 * 60_000;

/** A mailer's refusal because the day's send budget is spent (`mail/smtp-mailer.ts`). */
const isBudgetSpent = (error: unknown): boolean =>
  error instanceof Error && error.name === 'MailBudgetSpent';

/**
 * A send that would fail the same way again (`mail/smtp-mailer.ts`
 * §`MailNotSent`): the server refused the recipient or the message, or the
 * failure was none the mailer knows (an address it will not send to among
 * them). The network, TLS, the provider's sign-in and its protocol are not.
 */
const isPermanentFailure = (error: unknown): boolean => {
  if (!(error instanceof Error) || error.name !== 'MailNotSent') return false;
  const { code } = error as { code?: unknown };
  return code === 'refused-by-server' || code === 'other';
};

/** Every change a notice can name, in the order it names them (`recovery-mail.ts`). */
const RECOVERY_CHANGES: readonly RecoveryChange[] = [
  'key_added',
  'other_keys_signed_out',
  'username_set',
  'codes_replaced',
];

/**
 * The share a notice of `changes` is sent at. Only a notice that names a
 * recovery may spend the tenth of the budget kept for it; one that names
 * nothing but a username set or changed (#4149, the Fable review of #4252)
 * is ordinary account activity, and stops at the recovery codes' share.
 */
export function noticeShare(changes: readonly RecoveryChange[]): NoticeShare {
  return changes.every((change) => change === 'username_set') ? 'recovery' : 'notice';
}

/** How many owed notices one try sends at most: the rest wait for the next. */
const OWED_NOTICES_PER_TRY = 100;

/**
 * How long a notice may stay owed (#3781): one owed for longer is deleted
 * unsent. A row holds a rider's address, so a long outage, or SMTP switched
 * off with notices still owed, must not leave the only copy of an address
 * the rider has since removed in that table for good. A notice a week late
 * no longer warns of anything the rider could still stop.
 */
export const OWED_NOTICE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

/** The failures of a statement that are counted by the hour (#5122): what somebody trying keys meets. */
const COUNTED_FAILURES: { readonly [code in ErrorCode]?: SignInCount } = {
  bad_signature: 'bad_signature',
  challenge_unknown: 'challenge',
  challenge_used: 'challenge',
  challenge_expired: 'challenge',
};

const refuse = (code: ErrorCode, fields?: readonly FieldProblem[]): Outcome<never> =>
  fields === undefined ? { ok: false, code } : { ok: false, code, fields };

const invalid = (field: string, problem: string): Outcome<never> =>
  refuse('validation_failed', [{ field, problem }]);

const NAME_PROBLEMS: Record<DisplayNameProblem, string> = {
  'not-text': 'must be text',
  control: 'must not contain a control character',
  bidi: 'must not contain a bidirectional formatting character',
  invisible: 'must not contain an invisible character',
  empty: 'must not be empty',
  'too-long': 'must be at most 32 characters',
};

/** A secret as the rider types it, normalised before it is hashed. */
function normalisedCode(value: string): string {
  return value.toLowerCase().replace(/[\s-]/g, '');
}

/**
 * A 31-letter alphabet with no 0, o, 1, i or l, a code from it grouped in
 * fours for reading: log2(31) = 4.954 bits a character. Drawn by rejection,
 * so no letter is likelier than another.
 */
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/**
 * How long a recovery code is (#3744): twenty-four of {@link CODE_ALPHABET},
 * in six groups of four — 24 × 4.954 = 118.9 bits.
 *
 * OWASP ASVS 5.0 V6.5.2: a lookup secret under 112 bits must be stored with
 * a salted password hash, and one of 112 bits or more may be stored with a
 * standard hash. A recovery code lives for ever and the store keeps its plain
 * SHA-256, so it is the length that meets V6.5.2 — not a keyed hash, which
 * would also make every code depend on the operator's secret surviving.
 *
 * ⚠️ **Until #3744 a recovery code was sixteen characters, 79 bits**, and a
 * reviewer who remembers that is reading the old file. The codes minted
 * before it are still accepted, unchanged ({@link RECOVERY_CODE}): the store
 * looks a code up by the SHA-256 of what was typed, whatever its length, and
 * a rider who wants the longer kind replaces their codes (`resetRecovery`).
 */
export const RECOVERY_CODE_LENGTH = 24;

/** The length of a recovery code minted before #3744, still accepted (see {@link RECOVERY_CODE_LENGTH}). */
const EARLIER_RECOVERY_CODE_LENGTH = 16;

/**
 * The length of a MAILED code — a recovery code from `/recover/email` and a
 * confirmation code from `/recovery-email` — which a rider types from the
 * mail into the app (#1194, the owner's ruling of 2026-10-09: it replaced 43
 * base64url characters). Twelve from {@link CODE_ALPHABET}:
 * 12 × log2(31) = 12 × 4.954 = 59.4 bits, about 7.9 × 10^17 codes.
 *
 * Why that is enough for these two and not for the recovery codes
 * ({@link RECOVERY_CODE_LENGTH}, 118.9 bits):
 * a mailed code is single use and lives 30 minutes (recovery) or 24 hours
 * (confirmation), and every guess is rate-limited. A recovery guess needs a
 * fresh signed challenge, at most 60 a minute per client address
 * (`challengePerAddress`): 1 800 guesses in a code's 30 minutes, so a million
 * addresses guessing at once land 1.8 × 10^9 guesses, a 2.3 × 10^-9 chance per
 * live code. A confirmation guess is scoped to the athlete who asked and
 * goes through their sealed session, at most 120 a minute
 * (`sealedPerSession`): 172 800 in a code's 24 hours, 2.2 × 10^-13. A
 * recovery code lives for ever, which is why it is longer still.
 */
const MAILED_CODE_LENGTH = 12;

export function readableCode(length = 16): string {
  const ceiling = 256 - (256 % CODE_ALPHABET.length);
  let code = '';
  while (code.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
      if (byte < ceiling && code.length < length) {
        code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
      }
    }
  }
  return code.match(/.{4}/g)?.join('-') ?? code;
}

/**
 * A code to mail, and the SHA-256 the store keeps of it — of the code as
 * {@link normalisedCode} reads it, so a rider may type it in either case,
 * with or without its hyphens or spaces, as they may a recovery code.
 */
async function mailedCode(): Promise<{ code: string; sha256: string }> {
  const code = readableCode(MAILED_CODE_LENGTH);
  return { code, sha256: await sha256Hex(normalisedCode(code)) };
}

function takeRefusal(outcome: Take<object>['outcome'], prefix: 'challenge' | 'code'): ErrorCode {
  if (outcome === 'used') return prefix === 'challenge' ? 'challenge_used' : 'code_used';
  if (outcome === 'expired') return prefix === 'challenge' ? 'challenge_expired' : 'code_expired';
  return prefix === 'challenge' ? 'challenge_unknown' : 'code_unknown';
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;

/**
 * A recovery code once {@link normalisedCode} has read it:
 * {@link RECOVERY_CODE_LENGTH} of {@link CODE_ALPHABET}, or the sixteen of a
 * code minted before #3744 — which is also the admin code's shape
 * (`admin/code.ts`).
 */
const RECOVERY_CODE = new RegExp(
  `^(?:[${CODE_ALPHABET}]{${String(RECOVERY_CODE_LENGTH)}}|[${CODE_ALPHABET}]{${String(EARLIER_RECOVERY_CODE_LENGTH)}})$`,
);

/**
 * The SHA-256 the store keeps of a recovery code as a rider typed it — in
 * either case, with or without its hyphens or spaces — or `undefined` when
 * what was typed is not the shape of one (#1802: the operator's
 * `account-erase`, which is handed a code from an email).
 */
export async function recoveryCodeSha256(typed: string): Promise<string | undefined> {
  const code = normalisedCode(typed);
  return RECOVERY_CODE.test(code) ? sha256Hex(code) : undefined;
}

/** Fresh recovery codes, and the SHA-256s the store keeps of them. */
async function freshRecoveryCodes(): Promise<{ codes: string[]; sha256s: string[] }> {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () =>
    readableCode(RECOVERY_CODE_LENGTH),
  );
  return {
    codes,
    sha256s: await Promise.all(codes.map((code) => sha256Hex(normalisedCode(code)))),
  };
}

/**
 * A step-up's proof, read: one of a recovery code or a mailed token, never
 * both and never neither — `step_up_required` when neither was sent.
 */
async function stepUpOf(request: {
  readonly recoveryCode?: unknown;
  readonly emailToken?: unknown;
}): Promise<Outcome<RecoveryStepUp>> {
  const { recoveryCode, emailToken } = request;
  if (recoveryCode !== undefined && emailToken !== undefined) {
    return invalid('emailToken', 'must not be sent with a recoveryCode: send one of the two');
  }
  if (recoveryCode !== undefined) {
    if (typeof recoveryCode !== 'string') return invalid('recoveryCode', 'must be a string');
    return {
      ok: true,
      value: { kind: 'code', codeSha256: await sha256Hex(normalisedCode(recoveryCode)) },
    };
  }
  if (emailToken !== undefined) {
    if (typeof emailToken !== 'string') return invalid('emailToken', 'must be a string');
    return {
      ok: true,
      value: { kind: 'token', tokenSha256: await sha256Hex(normalisedCode(emailToken)) },
    };
  }
  return refuse('step_up_required');
}

/** A boolean option, absent meaning `false`. */
function flag(value: unknown, field: string): Outcome<boolean> {
  if (value === undefined) return { ok: true, value: false };
  return typeof value === 'boolean' ? { ok: true, value } : invalid(field, 'must be true or false');
}

/**
 * The origin a mail's link is on, or `undefined` for no link (#3509, ADR 0105
 * D-2.3): only where the operator declared that TLS ends on this machine, and
 * only on an `https:` origin. Anything else is the typed code alone.
 */
export function mailLinkBase(origin: string, tlsEndsOnBox: boolean): string | undefined {
  if (!tlsEndsOnBox) return undefined;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === 'https:' ? parsed.origin : undefined;
  } catch {
    return undefined;
  }
}

export function createIdentity(options: IdentityOptions): Identity {
  const { store, origin } = options;
  const now = options.now ?? (() => Date.now());
  const seconds = (): number => Math.floor(now() / 1000);
  /** Now less the hold: an address confirmed after this is still held (#1194). */
  const heldSince = (): number => seconds() - RECOVERY_ADDRESS_HOLD_SECONDS;
  const limits = options.limits ?? DEFAULT_LIMITS;
  const environmentRegistration = options.registration ?? DEFAULT_REGISTRATION;
  /** The database wins while it holds a mode (ADR 0080 D-6); clearing it returns to the environment. */
  const registrationMode = async (): Promise<RegistrationMode> =>
    (await store.registrationSetting()) ?? environmentRegistration;
  const publicRooms = options.publicRooms ?? DEFAULT_PUBLIC_ROOM_THRESHOLDS;
  // Every limiter this identity holds, and so every key — an internet
  // address, a public key, an email address, an athlete — it can hold: each is
  // registered with the sweep as it is made, so none outlives its window
  // (#892's review), and none can be left off a list (#4300).
  const rateLimiters = createRateLimiters(now);
  // ⚠️ In memory, like every limit below and unlike the report limit
  // (`moderation.ts`, counted from the store): a restart — or, under the
  // Durable Object adapter, an eviction — hands every address a fresh
  // allowance (#891's review). Counting registrations from the database would
  // mean storing each rider's address beside their account, which this
  // instance deliberately never does (`log.ts`); what bounds identities is
  // approval, which a restart does not reset. `docs/moderation.md` says so.
  const registrations = rateLimiters.make(limits.registrationPerAddress);
  const mailer = options.emailRecovery;
  // #3743: every mail goes out after its request is answered, one at a time.
  const mailQueue = createMailQueue(options.log, undefined, options.onMailDropped);
  /**
   * Queue a notice of `changes` to each of `addresses` of `athleteId`'s
   * account (#3743): no code, no link. A notice the day's budget refused is
   * kept OWED in the store, and {@link Identity.sendOwedNotices} sends it
   * once the budget allows (the Fable review of #3773: the one mail that
   * tells a rider somebody recovered their account must not be lost to a
   * budget other mail spent). Any other failure is swallowed here: the mailer
   * has logged it without the address, and nothing about it may reach the
   * request that caused it.
   */
  const queueNotices = (
    athleteId: string,
    addresses: readonly string[],
    changes: RecoveryChange[],
    at: number,
  ) => {
    if (mailer === undefined) return;
    for (const address of addresses) {
      mailQueue.enqueue(() =>
        mailer
          .notice(address, recoveryNoticeText(changes, at), noticeShare(changes))
          .catch((error: unknown) => {
            if (!isBudgetSpent(error)) return undefined;
            return store.oweRecoveryNotice({ athleteId, address, changes, at });
          }),
      );
    }
  };
  /**
   * Send what is owed, oldest first, until the budget refuses one: each sent
   * notice is settled. A notice that would fail the same way again is
   * settled too, since sending it again would only spend the budget again;
   * any other failure (the network, TLS, the provider's sign-in) leaves it
   * owed for the next try, and ends this one, as a refusal by the budget does.
   */
  const sendOwedNotices = async (): Promise<void> => {
    // Before anything is sent, and with no mailer too (#3781): what is too
    // old to send goes unsent, so SMTP switched off cannot keep it for good.
    await store.dropOwedRecoveryNoticesBefore(seconds() - OWED_NOTICE_MAX_AGE_SECONDS);
    if (mailer === undefined) return;
    for (const owed of await store.listOwedRecoveryNotices(OWED_NOTICES_PER_TRY)) {
      const changes = RECOVERY_CHANGES.filter((change) => owed.changes.includes(change));
      const sent = await mailer
        .notice(owed.address, recoveryNoticeText(changes, owed.at), noticeShare(changes))
        .then(
          () => true,
          (error: unknown) => isPermanentFailure(error),
        );
      if (!sent) return;
      await store.settleOwedRecoveryNotice(owed);
    }
  };
  const perKey = rateLimiters.make(limits.challengePerKey);
  const perAddress = rateLimiters.make(limits.challengePerAddress);
  const emailPerAddress = rateLimiters.make(limits.emailRecoveryPerAddress);
  const emailPerRequester = rateLimiters.make(limits.emailRecoveryPerRequester);
  const confirmationRequests = rateLimiters.make(limits.confirmationRequestsPerAthlete);
  const confirmationRequestsToday = rateLimiters.make({
    limit: limits.confirmationRequestsPerAthletePerDay,
    windowMs: DAY_MS,
  });
  const recoveryMailsToday = rateLimiters.make({
    limit: limits.recoveryMailsPerAthletePerDay,
    windowMs: DAY_MS,
  });
  const usernameNoticesToday = rateLimiters.make({
    limit: limits.usernameNoticesPerAthletePerDay,
    windowMs: DAY_MS,
  });
  const confirmationsPerPair = rateLimiters.make(limits.confirmationsPerAthleteAddress);
  const confirmationsPerAddress = rateLimiters.make(limits.confirmationsPerAddress);
  const firstLinksPerAddress = rateLimiters.make(limits.firstLinksPerAddress);
  const historySearches = rateLimiters.make(limits.historySearchesPerAthlete);
  const sealedPerSession = rateLimiters.make(limits.sealedPerSession);
  const sessionlessSealed = rateLimiters.make(limits.sessionlessSealedPerAddress);
  const noticesPerAddress = rateLimiters.make(limits.noticesPerAddress);
  const usernameChecks = rateLimiters.make(limits.usernameChecksPerAddress);
  // Every try at a billing code is counted per client address (#3509): the
  // route is plaintext and unauthenticated, and each try takes the store's
  // write lock. The same ceiling as an emailed confirmation's.
  const billingRedemptions = rateLimiters.make(limits.confirmationsPerAddress);
  const signInMailsPerRequester = rateLimiters.make(limits.signInMailsPerRequester);
  const signInMailsPerUsername = rateLimiters.make(limits.signInMailsPerUsername);
  const ticketsPerAthlete = rateLimiters.make(limits.ticketsPerAthlete);
  const usernames = options.usernames ?? DEFAULT_USERNAMES;
  const linkBase = mailLinkBase(origin, options.tlsEndsOnBox === true);
  /** A mail's link to `path` for `token`, or `undefined` where D-2.3 allows none (#3509). */
  const linkTo = (path: string, token: string): string | undefined =>
    linkBase === undefined ? undefined : mailLink(linkBase, path, token);
  const tickets = createTicketBook(now, () => randomToken(32));
  const roomSessions = createRoomSessions({ tickets, store, log: options.log });
  const moderation = createModeration({
    store,
    now,
    ...(options.moderators === undefined ? {} : { moderators: options.moderators }),
    ...(options.moderationLimits === undefined ? {} : { limits: options.moderationLimits }),
    // An address the adapter could not give shares one bucket, as a
    // registration's does: failing closed.
    allowNoticeFrom: (address) => noticesPerAddress.allow(clientKey(address)),
  });
  const ownerClaimLimits = options.ownerClaimLimits ?? DEFAULT_OWNER_CLAIM_LIMITS;
  const ownerClaimLimiters = {
    perAddress: rateLimiters.make(ownerClaimLimits.perAddress),
    overall: rateLimiters.make(ownerClaimLimits.overall),
  };
  const ownerClaim = createOwnerClaim({
    store,
    now,
    ...(options.moderators === undefined ? {} : { moderators: options.moderators }),
    limiters: ownerClaimLimiters,
  });

  /** Check a statement for `purpose`, spend its nonce, and verify it. Answers the key. */
  async function proven(statement: unknown, purpose: DevicePurpose): Promise<Outcome<string>> {
    if (typeof statement !== 'object' || statement === null)
      return invalid('body', 'must be an object');
    const claimed = statement as Partial<Record<keyof SignedStatement, unknown>>;
    if (typeof claimed.purpose !== 'string') return invalid('purpose', 'must be a string');
    if (claimed.purpose !== purpose) return refuse('wrong_purpose');
    if (typeof claimed.instanceOrigin !== 'string')
      return invalid('instanceOrigin', 'must be a string');
    if (claimed.instanceOrigin !== origin) return refuse('wrong_instance');
    if (typeof claimed.nonce !== 'string' || !/^[0-9a-f]{64}$/.test(claimed.nonce)) {
      return invalid('nonce', 'must be the 64 hex characters the challenge gave');
    }
    if (!isPublicKey(claimed.publicKey))
      return invalid('publicKey', 'must be 64 lowercase hex characters');
    if (!Number.isSafeInteger(claimed.issuedAt))
      return invalid('issuedAt', 'must be whole Unix seconds');
    if (!isSignature(claimed.signature))
      return invalid('signature', 'must be 128 lowercase hex characters');

    const taken = await store.takeChallenge(claimed.nonce, seconds());
    if (taken.outcome !== 'taken') return refuse(takeRefusal(taken.outcome, 'challenge'));
    if (taken.publicKey !== claimed.publicKey) return refuse('challenge_unknown');

    const bytes = deviceStatementBytes({
      purpose,
      instanceOrigin: origin,
      nonce: claimed.nonce,
      publicKey: claimed.publicKey,
      issuedAt: claimed.issuedAt as number,
    });
    if (!(await verifyEd25519(claimed.publicKey, bytes, claimed.signature))) {
      return refuse('bad_signature');
    }
    // The per-key limit counts only a challenge spent by a valid signature
    // (#861's review): a public key is not secret, so counting every challenge
    // let anybody lock its holder out.
    perKey.count(claimed.publicKey);
    return { ok: true, value: claimed.publicKey };
  }

  /**
   * Whether a key is already registered here. Asked BEFORE a link code or a
   * recovery code is spent (#861): a refusal that used one up cost a rider a
   * code for nothing.
   */
  async function keyInUse(publicKey: string): Promise<boolean> {
    return (await store.findDeviceKey(publicKey)) !== undefined;
  }

  /** Add a key a device proved it holds to `athleteId`. */
  async function addKey(
    athleteId: string,
    publicKey: string,
    via: KeyAddedVia,
    actorKey: string,
  ): Promise<Outcome<{ athleteId: string }>> {
    try {
      // Logged in the store's own transaction, so a key is never added
      // without the entry every other device is shown (#1193).
      await store.putDeviceKey(
        { publicKey, athleteId, addedAt: seconds(), revokedAt: null },
        { via, actorKey },
      );
    } catch (error) {
      // The store checks ownership in its own transaction, so a key linked
      // twice at once is refused there; it is the same refusal, not a 500.
      if (error instanceof OwnershipConflictError) return refuse('key_in_use');
      throw error;
    }
    return { ok: true, value: { athleteId } };
  }

  /** Where a sign-in came from, as the adapter and the `Origin` header say: only ever read by {@link originOf}. */
  interface SignInFrom {
    readonly address: string | null;
    readonly device: SignInDevice;
  }

  const records = options.signInRecords;

  const originOf = ({ address, device }: SignInFrom): SignInOrigin =>
    signInOrigin(device, address, records?.countryOf);

  /** {@link proven}, for a sign-in: one that fails proves no key, and is only counted (ADR 0130 D-3). */
  async function provenSignIn(statement: unknown): Promise<Outcome<string>> {
    const proof = await proven(statement, AUTH_PURPOSE);
    if (!proof.ok) {
      const reason = COUNTED_FAILURES[proof.code];
      if (reason !== undefined) await countFailure(reason);
    }
    return proof;
  }

  /**
   * What is kept of a refusal. The refusal stands without it, since nobody is let
   * in: one that cannot be written is only logged, by the error's name.
   */
  async function keepOfRefusal(
    event: 'sign-in-not-counted' | 'refusal-not-recorded',
    write: () => Promise<void>,
  ): Promise<void> {
    try {
      await write();
    } catch (error) {
      if (options.log !== undefined) {
        logEvent(options.log, event, { error: error instanceof Error ? error.name : 'Error' });
      }
    }
  }

  /** One more of `reason`. */
  async function countFailure(reason: SignInCount): Promise<void> {
    if (records === undefined) return;
    await keepOfRefusal('sign-in-not-counted', () => store.countFailedSignIn(reason, seconds()));
  }

  /** Refuse a device that proved `key`, which an account holds, and keep the record of it. */
  async function refuseKey(
    key: Pick<DeviceKey, 'athleteId' | 'publicKey'>,
    why: SignInRefusal,
    from: SignInFrom,
  ): Promise<Outcome<never>> {
    if (records !== undefined) {
      await keepOfRefusal('refusal-not-recorded', () =>
        store.recordRefusedSignIn({
          athleteId: key.athleteId,
          deviceKey: key.publicKey,
          why,
          at: seconds(),
          ...originOf(from),
        }),
      );
    }
    return refuse(why === 'suspended' ? 'account_suspended' : why);
  }

  /** A session to open for `key`: what the store is to write, and what the device is told. */
  async function newSession(
    key: Pick<DeviceKey, 'athleteId' | 'publicKey'>,
    scope: SessionScope,
    kind: OpenedSignIn['kind'],
    from: SignInFrom,
  ): Promise<{
    granted: { sessionToken: string; expiresAt: number };
    write: { session: Session; signIn?: OpenedSignIn };
    at: number;
  }> {
    const sessionToken = randomToken(32);
    const at = seconds();
    const expiresAt =
      at + (scope === 'leave' ? LEAVE_SESSION_LIFETIME_SECONDS : SESSION_LIFETIME_SECONDS);
    return {
      granted: { sessionToken, expiresAt },
      write: {
        session: {
          tokenSha256: await sha256Hex(sessionToken),
          athleteId: key.athleteId,
          deviceKey: key.publicKey,
          expiresAt,
          revokedAt: null,
          scope,
        },
        ...(records === undefined ? {} : { signIn: { kind, at, ...originOf(from) } }),
      },
      at,
    };
  }

  async function openSession(
    key: Pick<DeviceKey, 'athleteId' | 'publicKey'>,
    scope: SessionScope,
    kind: OpenedSignIn['kind'],
    from: SignInFrom,
  ): Promise<{ sessionToken: string; expiresAt: number }> {
    const { granted, write, at } = await newSession(key, scope, kind, from);
    // The record's own transaction is the session's: neither is kept without the other.
    await store.putSession(write.session, write.signIn);
    // After it: a key never used is how the record knows a new device.
    await store.touchDeviceKey(key.athleteId, key.publicKey, at);
    return granted;
  }

  /** Whether `publicKey` is the owner key (named or claimed, ADR 0080 D-3) or the deputy's. */
  function moderatorKey(publicKey: string): Promise<boolean> {
    return moderation.isModeratorKey(publicKey);
  }

  async function account(athleteId: string): Promise<Account | undefined> {
    const athlete = await store.getAthlete(athleteId);
    if (athlete === undefined) return undefined;
    const details = await store.accountDetails(athleteId);
    return {
      username: details.username,
      healthDataConsentedAt: details.healthDataConsentedAt,
      healthDataConsentVersion: details.healthDataConsentVersion,
      athleteId: athlete.id,
      displayName: athlete.displayName,
      registrationState: athlete.registrationState,
      adultConfirmedAt: athlete.adultConfirmedAt,
      moderatorRole: (await moderation.roleOf(athlete.id)) ?? null,
      publicRooms: publicRoomEligibility(
        { ...athlete, completedRides: await store.countActivityRecords(athlete.id) },
        publicRooms,
        seconds(),
      ),
    };
  }

  /**
   * A confirmation for an address an athlete gave (#865): the token to mail,
   * and what the store keeps of it. `undefined` when no mail may go, so that
   * giving somebody's address again and again cannot flood their mailbox —
   * and the answer is the same either way. Counted per (athlete, address), so
   * one athlete cannot spend another's share, and per address in all, with
   * one exception that has a hard ceiling of its own (#883, #889's B2):
   * {@link IdentityLimits.firstLinksPerAddress} says who gets it, why, and
   * what it costs. `createdAt` is the athlete's, in Unix seconds.
   */
  async function confirmationFor(
    athleteId: string,
    address: string,
    createdAt: number,
  ): Promise<
    { token: string; tokenSha256: string; address: string; expiresAt: number } | undefined
  > {
    // A newline cannot be in an athlete id (hex) or an address (EMAIL), so
    // no two pairs share a key.
    const pairCount = confirmationsPerPair.take(`${athleteId}\n${address}`);
    if (pairCount > limits.confirmationsPerAthleteAddress.limit) return undefined;
    if (!confirmationsPerAddress.allow(address)) {
      // Over the ordinary share: only an established athlete's first link
      // of the window, and only while the address's exceptions last.
      const established = createdAt * 1000 <= now() - limits.confirmationsPerAddress.windowMs;
      if (pairCount !== 1 || !established) return undefined;
      if (!firstLinksPerAddress.allow(address)) return undefined;
    }
    const mailed = await mailedCode();
    return {
      token: mailed.code,
      tokenSha256: mailed.sha256,
      address,
      expiresAt: seconds() + EMAIL_CONFIRMATION_LIFETIME_SECONDS,
    };
  }

  /**
   * Mail a recovery code to an established address `held`, and keep it once
   * it went (#3734): what `POST /v1/auth/recover/email` queues, by address or
   * (#3509) by username. Called only from the mail queue, after the answer.
   */
  async function mailRecoveryCode(
    mailer: RecoveryMailer,
    held: { readonly athleteId: string; readonly address: string },
  ): Promise<void> {
    // Per athlete, whichever address (#3781), and only while the day's
    // recovery share is under pressure (the Fable review of #3796): a
    // few held addresses asked for in turn must not spend that share,
    // and a stranger asking for a rider's address on an ordinary day
    // must not spend her cap. Only the asks made under pressure count.
    if (
      (await mailer.recoveryUnderPressure?.()) === true &&
      !recoveryMailsToday.allow(held.athleteId)
    ) {
      mailer.recoveryCapped?.();
      return;
    }
    const { code: token, sha256 } = await mailedCode();
    // Mailed FIRST, and the token stored only once it went (#3734): a
    // send the transport failed, or the day's budget refused, leaves no
    // live token that nobody was sent. The mailer logged it, without
    // the address.
    const sent = await mailer
      .send(held.address, token, recoveryMailText(token, linkTo(RECOVER_LINK_PATH, token)))
      .then(
        () => true,
        () => false,
      );
    if (!sent) return;
    await store.putEmailRecoveryToken({
      tokenSha256: sha256,
      athleteId: held.athleteId,
      expiresAt: seconds() + EMAIL_RECOVERY_LIFETIME_SECONDS,
      address: held.address,
    });
  }

  /** The established addresses of the account holding `username` (#3509): none for no such account. */
  async function establishedAddressesOf(
    username: string,
  ): Promise<readonly { readonly athleteId: string; readonly address: string }[]> {
    const athleteId = await store.findAthleteByUsername(username);
    if (athleteId === undefined) return [];
    const since = heldSince();
    return (await store.listRecoveryEmails(athleteId)).filter((held) => isEstablished(held, since));
  }

  /** A valid username, case-folded, or the refusal (#3509). */
  function usernameOf(value: unknown): Outcome<string> {
    if (typeof value !== 'string') return invalid('username', 'must be a string');
    const checked = checkUsername(value);
    return checked.ok
      ? { ok: true, value: checked.username }
      : invalid('username', USERNAME_PROBLEMS[checked.problem]);
  }

  /** A valid address, normalised, or the refusal. */
  function addressOf(value: unknown, field: string): Outcome<string> {
    if (typeof value !== 'string' || !EMAIL.test(value.trim())) {
      return invalid(field, 'must be an email address');
    }
    return { ok: true, value: value.trim().toLowerCase() };
  }

  async function register(
    publicKey: string,
    fields: RegistrationFields,
    from: SignInFrom,
  ): Promise<Outcome<SessionGranted>> {
    const { address } = from;
    // ADR 0080 D-3: a stranger who finds the instance before its owner has
    // claimed it gets no account. Unclaimed, there is no owner's key to admit.
    if (
      options.refuseWhileUnclaimed === true &&
      (await moderation.ownerKey()) === undefined &&
      !(await store.anyAthlete())
    ) {
      return refuse('registration_closed');
    }
    const registration = await registrationMode();
    const moderator = await moderatorKey(publicKey);
    if (!moderator && registration === 'closed') return refuse('registration_closed');
    const invited = !moderator && registration === 'invite';
    if (invited && typeof fields.inviteCode !== 'string') {
      return invalid('inviteCode', 'this instance registers riders by invitation only');
    }
    if (fields.confirmsAdult !== undefined && typeof fields.confirmsAdult !== 'boolean') {
      return invalid('confirmsAdult', 'must be true or false');
    }
    if (
      fields.consentsToHealthData !== undefined &&
      typeof fields.consentsToHealthData !== 'boolean'
    ) {
      return invalid('consentsToHealthData', 'must be true or false');
    }
    // #3515: a consent is evidence only with the words it was given to. The
    // app names the wording it showed; one this instance does not know is
    // refused, and so is a consent that names none.
    if (
      fields.healthDataConsentVersion !== undefined &&
      !isKnownHealthDataConsentVersion(fields.healthDataConsentVersion)
    ) {
      return invalid(
        'healthDataConsentVersion',
        'this instance does not know that wording of the health-data consent',
      );
    }
    if (fields.consentsToHealthData === true && fields.healthDataConsentVersion === undefined) {
      return invalid(
        'healthDataConsentVersion',
        'a consent to health data names the wording the rider was shown',
      );
    }
    let username: string | undefined;
    if (fields.username !== undefined) {
      if (usernames === 'off') return invalid('username', 'this instance does not take usernames');
      if (typeof fields.username !== 'string') return invalid('username', 'must be a string');
      const checked = checkUsername(fields.username);
      if (!checked.ok) return invalid('username', USERNAME_PROBLEMS[checked.problem]);
      username = checked.username;
    }
    // The hosted sign-up (#3509, ADR 0105 D-7): everything it asks for, or
    // nothing is written. A moderator's key is the operator's, and registers
    // without it, as it registers in every mode.
    if (usernames === 'required' && !moderator) {
      if (username === undefined) {
        return invalid('username', 'this instance asks every new rider for a username');
      }
      if (fields.recoveryEmail === undefined) {
        return invalid('recoveryEmail', 'this instance asks every new rider for an email address');
      }
      if (fields.confirmsAdult !== true) {
        return invalid('confirmsAdult', 'this instance is for riders 18 or over');
      }
      if (fields.consentsToHealthData !== true) {
        return invalid(
          'consentsToHealthData',
          'this instance keeps health data only with the rider’s explicit consent',
        );
      }
    }
    let displayName = DEFAULT_DISPLAY_NAME;
    if (fields.displayName !== undefined) {
      if (typeof fields.displayName !== 'string') return invalid('displayName', 'must be a string');
      const checked = checkDisplayName(fields.displayName);
      if (!checked.ok) return invalid('displayName', NAME_PROBLEMS[checked.problem]);
      displayName = checked.name;
    }
    let recoveryEmail: string | undefined;
    if (fields.recoveryEmail !== undefined) {
      if (mailer === undefined) {
        return invalid('recoveryEmail', 'this instance does not offer email recovery');
      }
      const given = addressOf(fields.recoveryEmail, 'recoveryEmail');
      if (!given.ok) return given;
      recoveryEmail = given.value;
    }
    // Counted per client address, only for a NEW account (#775). An address
    // the adapter could not give shares one bucket: failing closed slows
    // registration, where one busy client could otherwise open the door.
    // Counted BEFORE the name is looked up (#3509, ADR 0105 D-2.2): the one
    // answer that says a name exists is rate-limited, per client address.
    if (username !== undefined) {
      if (!usernameChecks.allow(clientKey(address))) return refuse('rate_limited');
      // Not on an invite-only instance: the look would answer a stranger with
      // no invite whether a name exists (ADR 0105 D-2.2 accepts that only where
      // an invited or approved person reaches sign-up). There the write checks
      // the invite first and the name second, in one transaction, so a taken
      // name is told to a holder of a spendable invitation and to nobody else.
      if (!invited && (await store.findAthleteByUsername(username)) !== undefined) {
        return refuse('username_taken');
      }
    }
    if (!registrations.allow(clientKey(address))) {
      return refuse('rate_limited');
    }
    const athleteId = randomHex(16);
    const at = seconds();
    const registrationState = !moderator && registration === 'approval' ? 'pending' : 'active';
    // #5119 (ADR 0130 D-7): one word, and only where the owner's pages about riders show it.
    const joined: { joinedBy?: 'invitation' | 'approval' | 'open' } =
      options.keepsHowJoined !== true || moderator
        ? {}
        : invited
          ? { joinedBy: 'invitation' }
          : { joinedBy: registrationState === 'pending' ? 'approval' : 'open' };
    // Not bound: confirmed later, by whoever reads the mailbox (#865). So the
    // answer cannot depend on whether somebody already holds the address.
    const confirmation =
      recoveryEmail === undefined ? undefined : await confirmationFor(athleteId, recoveryEmail, at);
    const { codes: recoveryCodes, sha256s: recoveryCodeSha256s } = await freshRecoveryCodes();
    const first = await newSession({ athleteId, publicKey }, 'full', 'new_account', from);
    try {
      // The account, its first session and the record of it are one write (#5122):
      // an account with no session shown for it would have lost its recovery codes.
      await store.registerAthlete({
        first: first.write,
        athlete: { id: athleteId, displayName, createdAt: at, registrationState },
        key: { publicKey, athleteId, addedAt: at, revokedAt: null },
        recoveryCodeSha256s,
        ...(confirmation === undefined
          ? {}
          : {
              recoveryEmailConfirmation: {
                tokenSha256: confirmation.tokenSha256,
                address: confirmation.address,
                expiresAt: confirmation.expiresAt,
              },
            }),
        ...(fields.confirmsAdult === true ? { adultConfirmedAt: at } : {}),
        ...(fields.consentsToHealthData === true &&
        isKnownHealthDataConsentVersion(fields.healthDataConsentVersion)
          ? {
              healthDataConsentedAt: at,
              healthDataConsentVersion: fields.healthDataConsentVersion,
            }
          : {}),
        ...(username === undefined ? {} : { username }),
        ...joined,
        ...(invited
          ? { inviteCodeSha256: await sha256Hex(normalisedCode(fields.inviteCode as string)) }
          : {}),
      });
    } catch (error) {
      if (error instanceof InviteRefusedError) return refuse(takeRefusal(error.outcome, 'code'));
      // Taken between the look above and the write (#3509): the same answer.
      if (error instanceof UsernameTakenError) return refuse('username_taken');
      throw error;
    }
    if (confirmation !== undefined && mailer !== undefined) {
      // The athlete exists and their recovery codes are about to be shown for
      // the only time: a mail transport that fails must not turn that into an
      // error. They can give the address again from a signed-in device.
      await mailer
        .confirm(
          confirmation.address,
          confirmation.token,
          confirmationMailText(
            confirmation.token,
            at,
            linkTo(CONFIRM_LINK_PATH, confirmation.token),
          ),
        )
        .catch(() => undefined);
    }
    return {
      ok: true,
      value: {
        ...first.granted,
        athleteId,
        displayName,
        registered: true,
        registrationState,
        recoveryCodes,
      },
    };
  }

  return {
    origin,
    moderation,
    ownerClaim,
    emailRecoveryEnabled: mailer !== undefined,
    mailSettled: () => mailQueue.settled(),
    drainMail: (boundMs) => mailQueue.drain(boundMs),
    sendOwedNotices: () => {
      mailQueue.enqueue(sendOwedNotices);
    },
    registrationMode,
    rateLimitSweepPeriodMs: rateLimiters.periodMs(),

    sweepRateLimits() {
      rateLimiters.sweep();
    },

    sweepSignIns: (adminIdleSeconds) =>
      store.sweepSignIns(Math.floor(now() / 1000), {
        inUse: roomSessions.held(),
        adminIdleSeconds,
      }),

    heldRateLimitKeys() {
      return rateLimiters.size;
    },

    allowHistorySearch(caller) {
      return historySearches.allow(caller.athleteId);
    },

    allowSealedRequest(caller) {
      return sealedPerSession.allow(caller.tokenSha256);
    },

    allowSessionlessSealedRequest(address) {
      return sessionlessSealed.allow(clientKey(address));
    },

    async challenge(publicKey, address) {
      if (!isPublicKey(publicKey))
        return invalid('publicKey', 'must be 64 lowercase hex characters');
      // Both limits are counted, so a caller over one does not escape the other.
      // Per key, only challenges a valid signature spent are counted (`proven`),
      // so a stranger asking for a key's challenges cannot lock its holder
      // out. Per address, an address the adapter did not know is counted in
      // the one `unknown` bucket (#3744, `rate-limit.ts` §`clientKey`): no
      // request skips the limit. #861's review let it through instead.
      const keyAllowed = perKey.peek(publicKey);
      const addressAllowed = perAddress.allow(clientKey(address));
      if (!keyAllowed || !addressAllowed) return refuse('rate_limited');
      const at = seconds();
      await store.pruneChallenges(at - CHALLENGE_LIFETIME_SECONDS);
      const nonce = randomHex(32);
      const expiresAt = at + CHALLENGE_LIFETIME_SECONDS;
      await store.putChallenge({ nonce, publicKey, expiresAt });
      return { ok: true, value: { nonce, expiresAt } };
    },

    async signIn(statement, fields, address = null, device = 'unknown') {
      const from = { address, device };
      const proof = await provenSignIn(statement);
      if (!proof.ok) return proof;
      const key = await store.findDeviceKey(proof.value);
      if (key === undefined) {
        // #4514: a renewal signs in a key that was held, and registers nobody.
        if (fields.renew === true) {
          await countFailure('unknown_key');
          return refuse('unauthenticated');
        }
        const registered = await register(proof.value, fields, from);
        if (!registered.ok && registered.code === 'registration_closed') {
          await countFailure('registration_closed');
        }
        return registered;
      }
      if (key.revokedAt !== null) return refuseKey(key, 'key_revoked', from);
      const athlete = await store.getAthlete(key.athleteId);
      if (athlete === undefined) return refuse('unauthenticated');
      // Every key the athlete holds is refused, not only the one that was
      // named in a report: a ban that binds one key is worthless (ADR 0028
      // D-6.2, #775). Told to the athlete themselves, and to nobody else.
      if (athlete.suspendedAt !== null) return refuseKey(key, 'suspended', from);
      if (athlete.registrationState === 'refused') {
        return refuseKey(key, 'registration_refused', from);
      }
      let registrationState = athlete.registrationState;
      // The owner signed in before the operator set their key, so registered
      // pending — and nobody may approve a moderator, so nothing could ever
      // let them in (#891's review). A key the operator now names activates
      // its pending account at sign-in, logged like any moderator action.
      if (registrationState === 'pending' && (await moderatorKey(proof.value))) {
        const activated = await store.moderate({
          action: 'activate_moderator_key',
          actorAthleteId: athlete.id,
          targetAthleteId: athlete.id,
          reportId: null,
          reason: 'Signed in with a device key the operator named as a moderator’s.',
          at: seconds(),
        });
        if (activated.outcome === 'applied') registrationState = 'active';
      }
      const session = await openSession(
        key,
        'full',
        fields.renew === true ? 'renewed' : 'known_device',
        from,
      );
      return {
        ok: true,
        value: {
          ...session,
          athleteId: athlete.id,
          displayName: athlete.displayName,
          registered: false,
          registrationState,
        },
      };
    },

    async authenticate(authorization) {
      const match =
        authorization === null ? null : /^Bearer ([A-Za-z0-9_-]{16,128})$/.exec(authorization);
      if (match === null) return undefined;
      const tokenSha256 = await sha256Hex(match[1] as string);
      const session = await store.findSession(tokenSha256);
      if (session === undefined || session.revokedAt !== null || session.expiresAt <= seconds()) {
        return undefined;
      }
      const key = await store.findDeviceKey(session.deviceKey);
      if (key === undefined || key.revokedAt !== null || key.athleteId !== session.athleteId) {
        return undefined;
      }
      const athlete = await store.getAthlete(session.athleteId);
      if (athlete === undefined) return undefined;
      // A way-out session (#898) is a SUSPENDED athlete's and nobody else's:
      // once the suspension is lifted it authenticates nobody, and the rider
      // signs in as usual. It is never a full session.
      const leaving = session.scope === 'leave';
      if (leaving !== (athlete.suspendedAt !== null)) {
        // A suspension revokes every full session as it happens
        // (`sql-store.ts` §`moderate`); this is the same rule read again, per
        // request.
        return undefined;
      }
      if (athlete.registrationState !== 'active' && athlete.registrationState !== 'pending') {
        return undefined;
      }
      return {
        athleteId: session.athleteId,
        deviceKey: session.deviceKey,
        tokenSha256,
        standing: leaving
          ? 'suspended'
          : athlete.registrationState === 'pending'
            ? 'pending'
            : 'active',
      };
    },

    async signOut(caller) {
      await store.revokeSession(caller.athleteId, caller.tokenSha256, seconds());
    },

    async openLeaveSession(statement, address = null, device = 'unknown') {
      const from = { address, device };
      const proof = await provenSignIn(statement);
      if (!proof.ok) return proof;
      const key = await store.findDeviceKey(proof.value);
      // A key nobody holds registers nobody here: this is a way out, not in.
      if (key === undefined) {
        await countFailure('unknown_key');
        return refuse('unauthenticated');
      }
      if (key.revokedAt !== null) return refuseKey(key, 'key_revoked', from);
      const athlete = await store.getAthlete(key.athleteId);
      if (athlete === undefined) return refuse('unauthenticated');
      if (athlete.suspendedAt === null) return refuse('not_suspended');
      const session = await openSession(key, 'leave', 'way_out', from);
      return { ok: true, value: { ...session, athleteId: athlete.id } };
    },

    async stepUp(caller, stepUpProof) {
      const { recoveryCode, statement } = stepUpProof;
      // One proof, not two: a client that sends both has a bug worth seeing,
      // and ignoring one would leave its challenge unspent (#926's review).
      if (recoveryCode !== undefined && statement !== undefined) {
        return invalid('statement', 'must not be sent with a recoveryCode: send one of the two');
      }
      if (recoveryCode !== undefined) {
        if (typeof recoveryCode !== 'string') {
          return invalid('recoveryCode', 'must be a string');
        }
        // Checked and not spent, as for revoking the last device (#867): the
        // account is about to go, and a refusal must not cost the rider a code.
        const held = await store.hasRecoveryCode(
          caller.athleteId,
          await sha256Hex(normalisedCode(recoveryCode)),
        );
        return held ? { ok: true, value: null } : refuse('code_unknown');
      }
      if (statement === undefined) return refuse('step_up_required');
      const signed = await proven(statement, ERASE_ACCOUNT_PURPOSE);
      if (!signed.ok) return signed;
      // One of the caller's OWN keys, and a live one: a key another athlete
      // holds proves nothing about this account.
      const key = await store.findDeviceKey(signed.value);
      if (key?.athleteId !== caller.athleteId) return refuse('step_up_required');
      if (key.revokedAt !== null) return refuse('key_revoked');
      return { ok: true, value: null };
    },

    async me(caller) {
      const athlete = await store.getAthlete(caller.athleteId);
      // The athlete's own name, even where a moderator hid it from others.
      return athlete === undefined
        ? refuse('not_found')
        : { ok: true, value: { athleteId: athlete.id, displayName: athlete.displayName } };
    },

    async account(caller) {
      const held = await account(caller.athleteId);
      return held === undefined ? refuse('not_found') : { ok: true, value: held };
    },

    async writesHeld(caller) {
      if (usernames !== 'required') return false;
      const details = await store.accountDetails(caller.athleteId);
      if (details.healthDataConsentedAt === null) return true;
      // A moderator's key registers without an address: exempt from that half.
      if ((await moderation.roleOf(caller.athleteId)) !== undefined) return false;
      // A row here is an address `/confirm` bound: one given and not yet
      // confirmed is a waiting confirmation, not a recovery address.
      return (await store.listRecoveryEmails(caller.athleteId)).length === 0;
    },

    async confirmAdult(caller, confirmed) {
      // Only `true`: a confirmation is a statement the rider makes, and there
      // is nothing to un-state — the first date is kept. No birth date is asked.
      if (confirmed !== true) return invalid('confirmed', 'must be true');
      await store.confirmAdult(caller.athleteId, seconds());
      const held = await account(caller.athleteId);
      return held === undefined ? refuse('not_found') : { ok: true, value: held };
    },

    async agreeToHealthData(caller, consents, version) {
      // Only `true`: withdrawing this consent is deleting the account
      // (`docs/hosted/consumer-health-data.md`), not a value set here.
      if (consents !== true) return invalid('consentsToHealthData', 'must be true');
      if (!isKnownHealthDataConsentVersion(version)) {
        return invalid(
          'healthDataConsentVersion',
          'this instance does not know that wording of the health-data consent',
        );
      }
      const recorded = await store.agreeToHealthData(
        caller.athleteId,
        version,
        seconds(),
        (stored) => supersedesHealthDataConsent(version, stored),
      );
      if (recorded === 'not_found') return refuse('not_found');
      const held = await account(caller.athleteId);
      return held === undefined ? refuse('not_found') : { ok: true, value: held };
    },

    async mintInvite(caller, reason) {
      const checked = checkReason(reason);
      if (!checked.ok) return invalid('reason', checked.problem);
      const inviteCode = readableCode();
      const at = seconds();
      const expiresAt = at + INVITE_LIFETIME_SECONDS;
      await store.mintInviteCode(
        {
          codeSha256: await sha256Hex(normalisedCode(inviteCode)),
          athleteId: caller.athleteId,
          expiresAt,
        },
        { reason: checked.reason, at },
      );
      return { ok: true, value: { inviteCode, expiresAt } };
    },

    async profile(athleteId) {
      const athlete = await store.getAthlete(athleteId);
      return athlete === undefined
        ? refuse('not_found')
        : { ok: true, value: publicAthlete(athlete) };
    },

    async rename(caller, displayName) {
      if (typeof displayName !== 'string') return invalid('displayName', 'must be a string');
      const checked = checkDisplayName(displayName);
      if (!checked.ok) return invalid('displayName', NAME_PROBLEMS[checked.problem]);
      // The limit is counted by the store, in the transaction that writes
      // (#867): counted here, two renames at once could each see room.
      const outcome = await store.renameAthlete(caller.athleteId, checked.name, seconds(), {
        count: limits.renamesPerWindow,
        windowSeconds: limits.renameWindowSeconds,
      });
      if (outcome !== 'renamed') return refuse(outcome);
      return { ok: true, value: { athleteId: caller.athleteId, displayName: checked.name } };
    },

    async ticket(caller, roomId, declaredMass) {
      // #3815: counted first, before the store is read or anything is held.
      if (!ticketsPerAthlete.allow(caller.athleteId)) return refuse('rate_limited');
      if (typeof declaredMass !== 'number' || !declaredMassAdmissible(declaredMass)) {
        return invalid('declaredMassKilograms', 'must be a mass a room admits, in kilograms');
      }
      const room = await store.getRoom(roomId);
      if (room === undefined) return refuse('not_found');
      // #784: a room a rider made is for its members — its creator, and
      // whoever joined by its code — and only while it is not over. Anybody
      // else is told what a room that does not exist tells them.
      const made = await store.getPrivateRoom(roomId);
      if (
        made !== undefined &&
        (made.closedAt !== null || !(await store.isRoomMember(roomId, caller.athleteId)))
      ) {
        return refuse('not_found');
      }
      if (room.visibility === 'public') {
        const held = await account(caller.athleteId);
        if (held === undefined || !held.publicRooms.eligible) return refuse('not_eligible');
        // #788: never two riders with a block between them, either way round,
        // in one public room — a block made since they joined it included.
        if (await store.hasBlockWithRoomMember(roomId, caller.athleteId))
          return refuse('not_found');
      }
      // #789: a rider the room's host or a moderator removed is not let back
      // in — told what a room that does not exist tells them.
      if (await store.isRemovedFromRoom(roomId, caller.athleteId)) return refuse('not_found');
      // #1347: a race names its riders to each other, by the ONE public
      // projection (#774) — a name a moderator hid is `Rider` already.
      const athlete = await store.getAthlete(caller.athleteId);
      if (athlete === undefined) return refuse('not_found');
      return {
        ok: true,
        value: tickets.mint(
          roomId,
          {
            athleteId: caller.athleteId,
            declaredMassKilograms: declaredMass,
            displayName: publicAthlete(athlete).displayName,
            // #789: a race names neither of two riders with a block between
            // them, either way round, to the other.
            blocks: [
              ...new Set([
                ...(await store.listBlocks(caller.athleteId)).map((each) => each.blockedAthleteId),
                ...(await store.listBlockedBy(caller.athleteId)),
              ]),
            ],
          },
          caller.tokenSha256,
        ),
      };
    },

    roomSessions,

    rejoinerOf: (roomId, rejoinToken) => tickets.holderOf(roomId, rejoinToken),

    async devices(caller) {
      const since = heldSince();
      return {
        devices: (await store.listDeviceKeys(caller.athleteId)).map((key) => ({
          publicKey: key.publicKey,
          addedAt: key.addedAt,
          lastUsedAt: key.lastUsedAt,
          revokedAt: key.revokedAt,
          thisDevice: key.publicKey === caller.deviceKey,
        })),
        recoveryAddresses: (await store.listRecoveryEmails(caller.athleteId)).map((row) => ({
          address: row.address,
          confirmedAt: row.confirmedAt,
          heldUntil:
            row.confirmedAt === null || isEstablished(row, since)
              ? null
              : row.confirmedAt + RECOVERY_ADDRESS_HOLD_SECONDS,
          boundByKey: row.boundByKey,
        })),
      };
    },

    async revokeDevice(caller, publicKey, recoveryCode) {
      // The last key is refused unless the athlete shows a code that would
      // let them back in; the code is checked, not spent. ⚠️ The STORE checks
      // it, in the transaction that revokes (#867): counting the live keys
      // here and revoking in a second call let two sessions revoking the last
      // two keys at once each see two, and leave the athlete with none.
      const proof =
        typeof recoveryCode === 'string' ? await sha256Hex(normalisedCode(recoveryCode)) : null;
      // Undoes what that key did and nothing else (#1193, ADR 0047 D-8): the
      // store voids the codes it minted and its pending confirmation, logs the
      // revoke by the CALLER's key, and never replaces the recovery codes.
      const outcome = await store.revokeDeviceKey(
        caller.athleteId,
        publicKey,
        seconds(),
        proof,
        caller.deviceKey,
        heldSince(),
      );
      return outcome === 'revoked' ? { ok: true, value: null } : refuse(outcome);
    },

    async mintLinkCode(caller) {
      const linkCode = readableCode();
      const at = seconds();
      const expiresAt = at + LINK_CODE_LIFETIME_SECONDS;
      await store.putLinkCode(
        {
          codeSha256: await sha256Hex(normalisedCode(linkCode)),
          athleteId: caller.athleteId,
          mintedByKey: caller.deviceKey,
          expiresAt,
        },
        at,
      );
      return { ok: true, value: { linkCode, expiresAt } };
    },

    async link(statement, linkCode) {
      if (typeof linkCode !== 'string') return invalid('linkCode', 'must be a string');
      const proof = await proven(statement, LINK_PURPOSE);
      if (!proof.ok) return proof;
      if (await keyInUse(proof.value)) return refuse('key_in_use');
      const taken = await store.takeLinkCode(await sha256Hex(normalisedCode(linkCode)), seconds());
      if (taken.outcome !== 'taken') return refuse(takeRefusal(taken.outcome, 'code'));
      // Named by the key that MINTED the code: that is the key that allowed it.
      return addKey(taken.athleteId, proof.value, 'link_code', taken.mintedByKey);
    },

    async recover(statement, proof, options = {}) {
      const byEmail = proof.emailToken !== undefined;
      if (byEmail && mailer === undefined) return refuse('not_found');
      const secret = byEmail ? proof.emailToken : proof.recoveryCode;
      if (typeof secret !== 'string') {
        return invalid(byEmail ? 'emailToken' : 'recoveryCode', 'must be a string');
      }
      const reset = flag(options.reset, 'reset');
      if (!reset.ok) return reset;
      const revokeOtherKeys = flag(options.revokeOtherKeys, 'revokeOtherKeys');
      if (!revokeOtherKeys.ok) return revokeOtherKeys;
      const key = await proven(statement, RECOVER_PURPOSE);
      if (!key.ok) return key;
      // A reset asked again is the store's to judge (#3753): its answer may
      // have been lost after the key was added. A retry replaces the codes and
      // nothing else, so one that also asks to revoke the other keys is
      // refused, not answered as though it had signed them out.
      if ((!reset.value || revokeOtherKeys.value) && (await keyInUse(key.value))) {
        return refuse('key_in_use');
      }
      const fresh = reset.value ? await freshRecoveryCodes() : undefined;
      const at = seconds();
      // One transaction (#1194): the secret spent — a mailed token re-checked
      // against its address — the key added, and the options applied, so a
      // rider recovering from a thief leaves the thief no key to race with.
      const taken = await store.recoverAccount({
        publicKey: key.value,
        at,
        heldSince: heldSince(),
        proof: byEmail
          ? { kind: 'token', tokenSha256: await sha256Hex(normalisedCode(secret)) }
          : { kind: 'code', codeSha256: await sha256Hex(normalisedCode(secret)) },
        revokeOtherKeys: revokeOtherKeys.value,
        ...(fresh === undefined
          ? {}
          : { resetCodeSha256s: fresh.sha256s, reissueSince: at - RESET_ANSWER_WINDOW_SECONDS }),
      });
      if (taken.outcome === 'key_in_use') return refuse('key_in_use');
      if (taken.outcome === 'reissued') {
        // #3753: the same device, with the same secret, asking again for a
        // reset it never saw the answer to. The codes it was never shown are
        // replaced once more, and these are answered. Nobody is told by mail:
        // the first reset cleared every address, and told them.
        return {
          ok: true,
          value: {
            athleteId: taken.athleteId,
            ...(fresh === undefined ? {} : { recoveryCodes: fresh.codes }),
          },
        };
      }
      if (taken.outcome === 'unbound') return refuse('address_unbound');
      if (taken.outcome !== 'taken') return refuse(takeRefusal(taken.outcome, 'code'));
      // #3743: told outside the app, at every address established when it
      // happened — a reset's among them, though it has just cleared them.
      queueNotices(
        taken.athleteId,
        taken.noticeTo,
        [
          'key_added',
          ...(revokeOtherKeys.value ? (['other_keys_signed_out'] as const) : []),
          ...(fresh === undefined ? [] : (['codes_replaced'] as const)),
        ],
        at,
      );
      return {
        ok: true,
        value: {
          athleteId: taken.athleteId,
          ...(fresh === undefined ? {} : { recoveryCodes: fresh.codes }),
        },
      };
    },

    // Not `async`, on purpose (#3743): nothing before the answer is awaited,
    // so nothing that depends on the address can delay it.
    requestEmailRecovery(address, client) {
      if (mailer === undefined) return Promise.resolve(refuse('not_found'));
      const given = addressOf(address, 'address');
      if (!given.ok) return Promise.resolve(given);
      const normalised = given.value;
      const requester = clientKey(client);
      const clientAllowed = perAddress.allow(requester);
      // #4201, as #4190 for a name: the requester's own allowance for this
      // address first, and the address's only for a request under it, so a
      // refused request spends nothing of what the rider asking from
      // elsewhere has left. A newline is in no address, so no key can meet
      // another's.
      if (
        !clientAllowed ||
        !emailPerRequester.allow(`${requester}\n${normalised}`) ||
        !emailPerAddress.allow(normalised)
      ) {
        return Promise.resolve(refuse('rate_limited'));
      }
      // The same answer, in the same time, whether or not the address is
      // known, so it cannot be used to find out who rides here (#3743).
      // Everything that depends on it — the lookup, the code, the mail
      // server, the write — runs in the mail queue, after this answer. Only
      // an ESTABLISHED address is mailed (#1194): one inside its hold
      // recovers nothing.
      mailQueue.enqueue(async () => {
        const held = await store.findRecoveryEmail(normalised);
        if (held === undefined || !isEstablished(held, heldSince())) return;
        await mailRecoveryCode(mailer, held);
      });
      return Promise.resolve({ ok: true, value: null });
    },

    requestSignInMailByUsername(username, client) {
      if (mailer === undefined || usernames === 'off') return Promise.resolve(refuse('not_found'));
      const given = usernameOf(username);
      if (!given.ok) return Promise.resolve(given);
      const requester = clientKey(client);
      const clientAllowed = perAddress.allow(requester);
      // #4190: the requester's own allowance for this name first, and the
      // account's only for a request under it, so a refused request spends
      // nothing of what the rider asking from elsewhere has left. A newline
      // is in no username, so the key cannot meet another's.
      if (
        !clientAllowed ||
        !signInMailsPerRequester.allow(`${requester}\n${given.value}`) ||
        !signInMailsPerUsername.allow(given.value)
      ) {
        return Promise.resolve(refuse('rate_limited'));
      }
      // As for an address (#3743): the same answer, in the same time, whether
      // or not the name exists, and the lookup runs after it, in the queue.
      // A code goes to each ESTABLISHED address of the account, by the same
      // mail and the same token rules as recovery: this IS recovery by email
      // (ADR 0105 D-2.3), asked for by a name instead of an address.
      mailQueue.enqueue(async () => {
        for (const held of await establishedAddressesOf(given.value)) {
          await mailRecoveryCode(mailer, held);
        }
      });
      return Promise.resolve({ ok: true, value: null });
    },

    async setUsername(caller, username) {
      if (usernames === 'off') return refuse('not_found');
      const given = usernameOf(username);
      if (!given.ok) return given;
      // Per athlete, before the look (#3509): `username_taken` is the one
      // answer that says a name exists, and it is rate-limited here as well.
      if (!usernameChecks.allow(`athlete\n${caller.athleteId}`)) return refuse('rate_limited');
      const at = seconds();
      const outcome = await store.setUsername(caller.athleteId, given.value, at, caller.deviceKey);
      if (outcome === 'taken') return refuse('username_taken');
      if (outcome === 'not_found') return refuse('not_found');
      if (outcome === 'set') {
        // #4149: a sign-in name set or changed is told outside the app too, at
        // every address established now, as a recovery is (#3743). The name
        // itself is in no mail: the notice says what happened and when.
        // Over its own daily cap per athlete: the change is made and shown in
        // the app's log either way, only the mail stops.
        if (usernameNoticesToday.allow(caller.athleteId)) {
          const noticeTo = (await store.listRecoveryEmails(caller.athleteId))
            .filter((held) => isEstablished(held, heldSince()))
            .map((held) => held.address);
          queueNotices(caller.athleteId, noticeTo, ['username_set'], at);
        }
      }
      return { ok: true, value: { username: given.value } };
    },

    requestBillingMail(request, client) {
      // Only where a mail may carry a link (ADR 0105 D-2.3): the page is a
      // browser, which seals nothing, so it is served only where TLS ends on
      // this machine and nothing in front of it reads the plaintext.
      if (mailer === undefined || linkBase === undefined) {
        return Promise.resolve(refuse('not_found'));
      }
      const byAddress = request.address !== undefined;
      if (byAddress === (request.username !== undefined)) {
        return Promise.resolve(invalid('body', 'must carry an address or a username, not both'));
      }
      // #3918: a name is looked up only where the instance takes names, as
      // every other username route does, so one kept from before is not.
      if (!byAddress && usernames === 'off') {
        return Promise.resolve(invalid('username', 'this instance does not take usernames'));
      }
      const given = byAddress
        ? addressOf(request.address, 'address')
        : usernameOf(request.username);
      if (!given.ok) return Promise.resolve(given);
      const requester = clientKey(client);
      const clientAllowed = perAddress.allow(requester);
      // Its own share of each limit: a newline is in no address and no
      // username, so the keys cannot meet a recovery's. Per requester first
      // and the account's only under it (#4201), as for a recovery.
      if (
        !clientAllowed ||
        !emailPerRequester.allow(`billing\n${requester}\n${given.value}`) ||
        !emailPerAddress.allow(`billing\n${given.value}`)
      ) {
        return Promise.resolve(refuse('rate_limited'));
      }
      mailQueue.enqueue(async () => {
        const targets = byAddress
          ? [await store.findRecoveryEmail(given.value)].filter(
              (held): held is NonNullable<typeof held> =>
                held !== undefined && isEstablished(held, heldSince()),
            )
          : await establishedAddressesOf(given.value);
        for (const held of targets) {
          // It spends the recovery codes' share of the day's budget, so it is
          // held to the same per-athlete cap under pressure (#3781).
          if (
            (await mailer.recoveryUnderPressure?.()) === true &&
            !recoveryMailsToday.allow(held.athleteId)
          ) {
            mailer.recoveryCapped?.();
            continue;
          }
          const { code: token, sha256 } = await mailedCode();
          // Mailed first, and kept only once it went, as a recovery code is.
          const sent = await mailer.send(held.address, token, billingMailText(token)).then(
            () => true,
            () => false,
          );
          if (!sent) continue;
          await store.putBillingToken({
            tokenSha256: sha256,
            athleteId: held.athleteId,
            address: held.address,
            expiresAt: seconds() + BILLING_TOKEN_LIFETIME_SECONDS,
          });
        }
      });
      return Promise.resolve({ ok: true, value: null });
    },

    async redeemBillingToken(token, client) {
      if (mailer === undefined || linkBase === undefined) return refuse('not_found');
      if (typeof token !== 'string') return invalid('token', 'must be a string');
      if (!billingRedemptions.allow(clientKey(client))) return refuse('rate_limited');

      const billingSession = randomToken(32);
      const at = seconds();
      const expiresAt = at + BILLING_SESSION_LIFETIME_SECONDS;
      const taken = await store.redeemBillingToken(
        await sha256Hex(normalisedCode(token)),
        at,
        heldSince(),
        { tokenSha256: await sha256Hex(billingSession), expiresAt },
      );
      if (taken.outcome === 'unbound') return refuse('address_unbound');
      if (taken.outcome !== 'taken') return refuse(takeRefusal(taken.outcome, 'code'));
      return { ok: true, value: { billingSession, expiresAt } };
    },

    async setRecoveryEmail(caller, address) {
      if (mailer === undefined) return refuse('not_found');
      const given = addressOf(address, 'address');
      if (!given.ok) return given;
      // Per caller first (#883): an athlete asking for a new address every
      // time would otherwise have the instance mail anyone, as often as it
      // liked. The refusal depends on the caller's count alone.
      if (!confirmationRequests.allow(caller.athleteId)) return refuse('rate_limited');
      if (!confirmationRequestsToday.allow(caller.athleteId)) return refuse('rate_limited');
      // The same answer whether or not somebody holds the address (#865): a
      // link goes to it either way, and only following it binds anything.
      // The account's age decides the first-link exception (#889's B2); an
      // athlete the store no longer holds is treated as new, so gets none.
      const createdAt = (await store.getAthlete(caller.athleteId))?.createdAt ?? seconds();
      const confirmation = await confirmationFor(caller.athleteId, given.value, createdAt);
      if (confirmation !== undefined) {
        // Mailed FIRST, and the row written only once it went (#883): a
        // transport that fails is `internal`, and leaves no link in the store
        // that nobody was sent — nor replaces the athlete's earlier one.
        // Registration swallows the same failure instead, because there the
        // athlete's recovery codes are about to be shown for the only time.
        // Named by the day the asking key was added (review L2), so a rider
        // with two mails at one address types their own device's code.
        const askedBy =
          (await store.listDeviceKeys(caller.athleteId)).find(
            (key) => key.publicKey === caller.deviceKey,
          )?.addedAt ?? seconds();
        try {
          await mailer.confirm(
            confirmation.address,
            confirmation.token,
            confirmationMailText(
              confirmation.token,
              askedBy,
              linkTo(CONFIRM_LINK_PATH, confirmation.token),
            ),
          );
        } catch (error) {
          // A spent budget (`mail/smtp-mailer.ts` §`MailBudgetSpent`, matched
          // by name so the core needs no adapter) is a daily condition, not a
          // fault: answered as the other refusals are, so neither the app nor
          // a caller counting its answers learns where the budget stands.
          return refuse(isBudgetSpent(error) ? 'rate_limited' : 'internal');
        }
        // Replaces THIS KEY's earlier unconfirmed code, if any, so the table
        // holds at most one pending confirmation a key (#883, #1194).
        // ⚠️ The other direction is NOT covered: if this write fails after
        // the mail went, the address holds a link the store never kept —
        // following it answers `code_unknown`, binds nothing, and this route
        // answers 500 (the handler's `internal`). The athlete's earlier link,
        // if any, still stands, and giving the address again mails a fresh one.
        await store.putEmailConfirmation({
          tokenSha256: confirmation.tokenSha256,
          athleteId: caller.athleteId,
          address: confirmation.address,
          expiresAt: confirmation.expiresAt,
          requestedByKey: caller.deviceKey,
        });
      }
      return { ok: true, value: null };
    },

    async confirmRecoveryEmail(caller, token) {
      if (mailer === undefined) return refuse('not_found');
      if (typeof token !== 'string') return invalid('token', 'must be a string');
      // Signed in as the athlete who gave the address, and nobody else: a
      // stranger who gives YOUR address cannot have you bind it to THEIR
      // account by following the link they caused to be sent (#865). The
      // store scopes the token to the caller, so theirs is `code_unknown`.
      const taken = await store.confirmRecoveryEmail(
        caller.athleteId,
        await sha256Hex(normalisedCode(token)),
        seconds(),
        caller.deviceKey,
        RECOVERY_ADDRESS_LIMIT,
      );
      // `added: false` — the address was already this athlete's — is the same
      // success: no new hold, no new binder (review J2).
      if (taken.outcome === 'taken') return { ok: true, value: null };
      // Only the reader of the mailbox holds the token, so telling them the
      // address is another account's tells nobody else anything.
      if (taken.outcome === 'held') return refuse('address_in_use');
      if (taken.outcome === 'superseded') return refuse('confirmation_superseded');
      if (taken.outcome === 'limit') return refuse('address_limit');
      return refuse(takeRefusal(taken.outcome, 'code'));
    },

    async clearRecoveryEmail(caller, request) {
      const given = addressOf(request.address, 'address');
      if (!given.ok) return given;
      // No step-up sent is a `null` proof here, not a refusal: a held address
      // is cleared by its binder with none.
      const sent = request.recoveryCode !== undefined || request.emailToken !== undefined;
      const proof = sent ? await stepUpOf(request) : undefined;
      if (proof !== undefined && !proof.ok) return proof;
      if (proof?.ok === true && proof.value.kind === 'token' && mailer === undefined) {
        return refuse('not_found');
      }
      const outcome = await store.clearRecoveryEmail({
        athleteId: caller.athleteId,
        address: given.value,
        at: seconds(),
        actorKey: caller.deviceKey,
        heldSince: heldSince(),
        proof: proof?.ok === true ? proof.value : null,
      });
      return outcome === 'cleared' ? { ok: true, value: null } : refuse(outcome);
    },

    async resetRecovery(caller, request) {
      const proof = await stepUpOf(request);
      if (!proof.ok) return proof;
      if (proof.value.kind === 'token' && mailer === undefined) return refuse('not_found');
      const fresh = await freshRecoveryCodes();
      const at = seconds();
      // #3743: read before the reset clears them — told, every one.
      const noticeTo = (await store.listRecoveryEmails(caller.athleteId))
        .filter((held) => isEstablished(held, heldSince()))
        .map((held) => held.address);
      const outcome = await store.resetRecovery({
        athleteId: caller.athleteId,
        at,
        actorKey: caller.deviceKey,
        heldSince: heldSince(),
        proof: proof.value,
        newCodeSha256s: fresh.sha256s,
      });
      if (outcome !== 'reset') return refuse(outcome);
      queueNotices(caller.athleteId, noticeTo, ['codes_replaced'], at);
      return { ok: true, value: { recoveryCodes: fresh.codes } };
    },

    async accountChanges(caller, include = []) {
      const added = new Map(
        (await store.listDeviceKeys(caller.athleteId)).map((key) => [key.publicKey, key.addedAt]),
      );
      const shown = (entry: AccountChange): boolean =>
        !OPT_IN_ACCOUNT_CHANGE_KINDS.includes(entry.kind) || include.includes(entry.kind);
      const changes = (await store.listAccountChanges(caller.athleteId))
        .filter(shown)
        .map((entry): AccountChangeRead => ({
          ...accountChangeView(entry),
          subjectAddedAt: entry.subjectKey === null ? null : (added.get(entry.subjectKey) ?? null),
        }));
      const mark =
        (await store.listAccountChangeMarks(caller.athleteId)).find(
          (each) => each.deviceKey === caller.deviceKey,
        )?.acknowledgedThrough ?? 0;
      return {
        changes,
        acknowledgedThrough: mark,
        notices: changes.filter((entry) => entry.id > mark && noticedBy(entry, caller.deviceKey)),
      };
    },

    async acknowledgeAccountChanges(caller, through) {
      if (typeof through !== 'number' || !Number.isSafeInteger(through) || through < 0) {
        return invalid('through', 'must be a whole number, 0 or more');
      }
      const acknowledgedThrough = await store.acknowledgeAccountChanges(
        caller.athleteId,
        caller.deviceKey,
        through,
        seconds(),
      );
      return { ok: true, value: { acknowledgedThrough } };
    },
  };
}
