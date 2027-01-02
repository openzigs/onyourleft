// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Every migration, in order, keyed by its file name (#769).
 *
 * Written out rather than discovered at run time, because discovery needs a
 * filesystem and a dynamic `import()`, and the store has to mount unchanged
 * under a Durable Object (ADR 0037 D-2), which has neither. ⚠️ **A hand list
 * is the thing that goes stale**, so `migrations.test.ts` reads this directory
 * and fails when a file is missing from here or named here without existing —
 * and it runs its up/down/up check over the DIRECTORY, not over this list.
 *
 * The type makes `down` REQUIRED. Kysely's own `Migration.down` is optional and
 * its `migrateDown` silently skips a migration without one (#769), so this is
 * where "every migration is reversible" stops being a promise.
 */

import type { Kysely } from 'kysely';
import * as athletesKeysSessions from './0001-athletes-keys-sessions.ts';
import * as activityRecords from './0002-activity-records.ts';
import * as roomsAndResults from './0003-rooms-and-results.ts';
import * as identity from './0004-identity.ts';
import * as roomCourses from './0005-room-courses.ts';
import * as recoveryEmailConfirmation from './0006-recovery-email-confirmation.ts';
import * as moderation from './0007-moderation.ts';
import * as registration from './0008-registration.ts';
import * as sync from './0009-sync.ts';
import * as historyIndex from './0010-history-index.ts';
import * as raceConsent from './0011-race-consent.ts';
import * as sessionScope from './0012-session-scope.ts';
import * as privateRooms from './0013-private-rooms.ts';
import * as hostedModelKey from './0014-hosted-model-key.ts';
import * as instanceKeys from './0015-instance-keys.ts';
import * as instanceKeyLease from './0016-instance-key-lease.ts';
import * as sealedReplay from './0017-sealed-replay.ts';
import * as accountChanges from './0018-account-changes.ts';
import * as recoveryAddresses from './0019-recovery-addresses.ts';
import * as analysisJobs from './0020-analysis-jobs.ts';
import * as riderHostedKeys from './0021-rider-hosted-keys.ts';
import * as analysisJobRide from './0022-analysis-job-ride.ts';
import * as hostedKeyReasoning from './0023-hosted-key-reasoning.ts';
import * as roomDrafting from './0024-room-drafting.ts';
import * as raceRoute from './0025-race-route.ts';
import * as notices from './0026-notices.ts';
import * as statements from './0027-statements.ts';
import * as appeals from './0028-appeals.ts';
import * as noticeSteps from './0029-notice-steps.ts';
import * as hiddenItems from './0030-hidden-items.ts';
import * as roomModeration from './0031-room-moderation.ts';
import * as loadAccounts from './0032-load-accounts.ts';
import * as publicRooms from './0033-public-rooms.ts';
import * as suspendedIndex from './0034-suspended-index.ts';
import * as blockHandles from './0035-block-handles.ts';
import * as noticeErasure from './0036-notice-erasure.ts';
import * as roomLapRace from './0037-room-lap-race.ts';
import * as segmentLeaderboards from './0038-segment-leaderboards.ts';
import * as leaderboardIntegrity from './0039-leaderboard-integrity.ts';
import * as operatorLog from './0040-operator-log.ts';
import * as openRoomsIndex from './0041-open-rooms-index.ts';
import * as backupRecords from './0042-backup-records.ts';
import * as analysisSetting from './0043-analysis-setting.ts';
import * as adminSignIn from './0044-admin-sign-in.ts';
import * as adminPasskeys from './0045-admin-passkeys.ts';
import * as tacticsConsent from './0046-tactics-consent.ts';
import * as ownerClaim from './0047-owner-claim.ts';
import * as firstRunSetup from './0048-first-run-setup.ts';
import * as setupAiStep from './0049-setup-ai-step.ts';
import * as setupTailnetStep from './0050-setup-tailnet-step.ts';
import * as operatorLogNoNul from './0051-operator-log-no-nul.ts';
import * as mailSendBudget from './0052-mail-send-budget.ts';
import * as owedRecoveryNotice from './0053-owed-recovery-notice.ts';
import * as tokenAddedKey from './0054-token-added-key.ts';
import * as hostedSignIn from './0055-hosted-sign-in.ts';
import * as hybridInstanceKey from './0056-hybrid-instance-key.ts';
import * as signInFollowUps from './0057-sign-in-follow-ups.ts';
import * as tripwireFirstAtIndex from './0058-tripwire-first-at-index.ts';
import * as healthDataConsentVersion from './0059-health-data-consent-version.ts';
import * as hostedAiAllowance from './0060-hosted-ai-allowance.ts';
import * as hostedConsentShared from './0061-hosted-consent-shared.ts';
import * as hostedRideMinutes from './0062-hosted-ride-minutes.ts';
import * as accountChangeUsername from './0063-account-change-username.ts';
import * as analysisSent from './0064-analysis-sent.ts';
import * as freeWriteUpsByAddress from './0065-free-write-ups-by-address.ts';
import * as earlierHealthDataConsent from './0066-earlier-health-data-consent.ts';
import * as activityFileBytes from './0067-activity-file-bytes.ts';
import * as roomBuiltInCourse from './0068-room-built-in-course.ts';
import * as roomDraftStrength from './0069-room-draft-strength.ts';
import * as blockById from './0070-block-by-id.ts';
import * as adminPageLocks from './0071-admin-page-locks.ts';
import * as operatorLogPasskey from './0072-operator-log-passkey.ts';
import * as operatorLogAccount from './0073-operator-log-account.ts';
import * as athleteJoinedBy from './0074-athlete-joined-by.ts';
import * as adminReadAccount from './0075-admin-read-account.ts';
import * as accountChangeOperator from './0076-account-change-operator.ts';
import * as hostedAiEstimated from './0077-hosted-ai-estimated.ts';
import * as erasedReportFigures from './0078-erased-report-figures.ts';
import * as signInRecords from './0079-sign-in-records.ts';

/** A migration this repository accepts: both directions. */
export interface InstanceMigration {
  readonly up: (db: Kysely<unknown>) => Promise<void>;
  readonly down: (db: Kysely<unknown>) => Promise<void>;
}

export const MIGRATIONS: Readonly<Record<string, InstanceMigration>> = {
  '0001-athletes-keys-sessions': athletesKeysSessions,
  '0002-activity-records': activityRecords,
  '0003-rooms-and-results': roomsAndResults,
  '0004-identity': identity,
  '0005-room-courses': roomCourses,
  '0006-recovery-email-confirmation': recoveryEmailConfirmation,
  '0007-moderation': moderation,
  '0008-registration': registration,
  '0009-sync': sync,
  '0010-history-index': historyIndex,
  '0011-race-consent': raceConsent,
  '0012-session-scope': sessionScope,
  '0013-private-rooms': privateRooms,
  '0014-hosted-model-key': hostedModelKey,
  '0015-instance-keys': instanceKeys,
  '0016-instance-key-lease': instanceKeyLease,
  '0017-sealed-replay': sealedReplay,
  '0018-account-changes': accountChanges,
  '0019-recovery-addresses': recoveryAddresses,
  '0020-analysis-jobs': analysisJobs,
  '0021-rider-hosted-keys': riderHostedKeys,
  '0022-analysis-job-ride': analysisJobRide,
  '0023-hosted-key-reasoning': hostedKeyReasoning,
  '0024-room-drafting': roomDrafting,
  '0025-race-route': raceRoute,
  '0026-notices': notices,
  '0027-statements': statements,
  '0028-appeals': appeals,
  '0029-notice-steps': noticeSteps,
  '0030-hidden-items': hiddenItems,
  '0031-room-moderation': roomModeration,
  '0032-load-accounts': loadAccounts,
  '0033-public-rooms': publicRooms,
  '0034-suspended-index': suspendedIndex,
  '0035-block-handles': blockHandles,
  '0036-notice-erasure': noticeErasure,
  '0037-room-lap-race': roomLapRace,
  '0038-segment-leaderboards': segmentLeaderboards,
  '0039-leaderboard-integrity': leaderboardIntegrity,
  '0040-operator-log': operatorLog,
  '0041-open-rooms-index': openRoomsIndex,
  '0042-backup-records': backupRecords,
  '0043-analysis-setting': analysisSetting,
  '0044-admin-sign-in': adminSignIn,
  '0045-admin-passkeys': adminPasskeys,
  '0046-tactics-consent': tacticsConsent,
  '0047-owner-claim': ownerClaim,
  '0048-first-run-setup': firstRunSetup,
  '0049-setup-ai-step': setupAiStep,
  '0050-setup-tailnet-step': setupTailnetStep,
  '0051-operator-log-no-nul': operatorLogNoNul,
  '0052-mail-send-budget': mailSendBudget,
  '0053-owed-recovery-notice': owedRecoveryNotice,
  '0054-token-added-key': tokenAddedKey,
  '0055-hosted-sign-in': hostedSignIn,
  '0056-hybrid-instance-key': hybridInstanceKey,
  '0057-sign-in-follow-ups': signInFollowUps,
  '0058-tripwire-first-at-index': tripwireFirstAtIndex,
  '0059-health-data-consent-version': healthDataConsentVersion,
  '0060-hosted-ai-allowance': hostedAiAllowance,
  '0061-hosted-consent-shared': hostedConsentShared,
  '0062-hosted-ride-minutes': hostedRideMinutes,
  '0063-account-change-username': accountChangeUsername,
  '0064-analysis-sent': analysisSent,
  '0065-free-write-ups-by-address': freeWriteUpsByAddress,
  '0066-earlier-health-data-consent': earlierHealthDataConsent,
  '0067-activity-file-bytes': activityFileBytes,
  '0068-room-built-in-course': roomBuiltInCourse,
  '0069-room-draft-strength': roomDraftStrength,
  '0070-block-by-id': blockById,
  '0071-admin-page-locks': adminPageLocks,
  '0072-operator-log-passkey': operatorLogPasskey,
  '0073-operator-log-account': operatorLogAccount,
  '0074-athlete-joined-by': athleteJoinedBy,
  '0075-admin-read-account': adminReadAccount,
  '0076-account-change-operator': accountChangeOperator,
  '0077-hosted-ai-estimated': hostedAiEstimated,
  '0078-erased-report-figures': erasedReportFigures,
  '0079-sign-in-records': signInRecords,
};
