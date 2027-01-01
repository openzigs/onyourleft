// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Every athlete-scoped read, proved not to return another athlete's rows**
 * (#769; the server side of `packages/store`'s `activity-store.scoping.test.ts`).
 *
 * ## Derived from the port, not written down beside it
 *
 * {@link SCOPING} is a `Record` over `keyof SqlStore`, so a member added to the
 * port is a COMPILE error here until somebody says what it is: a read with a
 * probe, or something else with the reason it is not an athlete-scoped read.
 * And the store's own keys are compared with the table at run time, so a
 * member the implementation grows beyond the interface fails too.
 *
 * ## Three athletes, and the caller's rows must be there
 *
 * Every probe runs against a world where all three athletes have a row in
 * every table, as each of the three. It must return at least one row, all of
 * them the caller's: a read that returned nothing would pass "none of B's" and
 * prove nothing, and with only two athletes "not B's" and "A's" are the same
 * set.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SqlStore } from './sql-store.ts';
import {
  activityRecordFixture,
  analysisJobIdFixture,
  ATHLETES,
  SHARED_CONTENT_SHA256,
  syncItemFixtures,
  createStoreHarness,
  eventOf,
  HISTORY_FIXTURE_CONVENTION,
  HISTORY_FIXTURE_DIMENSION,
  HISTORY_FIXTURE_MODEL,
  publishedSegmentFixture,
  seedStatements,
  seedWorld,
  type StoreHarness,
} from './testing/index.ts';

interface Owned {
  readonly athleteId?: string;
  readonly id?: string;
}

/** A read as `athleteId`, answering every row it returned. */
type Probe = (store: SqlStore, athleteId: string) => Promise<readonly Owned[]>;

type Entry = { readonly probe: Probe } | { readonly notAScopedRead: string };

/** Which athlete a fixture item key belongs to: `…-of-<athlete>`. */
const ownerOfKey = (key: string): string => key.slice(key.lastIndexOf('-of-') + 4);

const one = (row: Owned | undefined): readonly Owned[] => (row === undefined ? [] : [row]);

const SCOPING: Readonly<Record<keyof SqlStore, Entry>> = {
  getAthlete: {
    probe: async (store, athleteId) =>
      one(await store.getAthlete(athleteId)).map((row) => ({ athleteId: row.id })),
  },
  listDeviceKeys: { probe: (store, athleteId) => store.listDeviceKeys(athleteId) },
  listSessions: { probe: (store, athleteId) => store.listSessions(athleteId) },
  getActivityRecord: {
    probe: async (store, athleteId) => {
      // Asked for EVERY athlete's content key: only the caller's may answer.
      const found: Owned[] = [];
      for (const owner of ATHLETES) {
        const row = await store.getActivityRecord(
          athleteId,
          activityRecordFixture(owner).contentSha256,
        );
        if (row !== undefined) found.push(row);
      }
      // And the file every athlete sent: the same key, three owners (#776).
      const shared = await store.getActivityRecord(athleteId, SHARED_CONTENT_SHA256);
      if (shared !== undefined) found.push(shared);
      return found;
    },
  },
  listActivityPage: {
    probe: async (store, athleteId) =>
      (await store.listActivityPage(athleteId, undefined, 1000)).map((row) => row.record),
  },
  listSyncManifest: {
    probe: (store, athleteId) => store.listSyncManifest(athleteId, undefined, 1000),
  },
  getSyncItem: {
    probe: async (store, athleteId) => {
      // Every athlete's key of every kind, asked as the caller (#776's addition).
      const found: Owned[] = [];
      for (const owner of ATHLETES) {
        for (const item of syncItemFixtures(owner)) {
          const row = await store.getSyncItem(athleteId, item.kind, item.key);
          if (row !== undefined) found.push(row);
        }
        const activity = await store.getSyncItem(athleteId, 'activity', SHARED_CONTENT_SHA256);
        if (activity !== undefined) found.push(activity);
      }
      return found;
    },
  },
  listLiveSyncItems: {
    // Every kind the fixtures carry, asked as the caller (#1098's tool reads).
    probe: async (store, athleteId) =>
      (
        await Promise.all(
          syncItemFixtures(athleteId).map((item) =>
            store.listLiveSyncItems(athleteId, item.kind, 1000),
          ),
        )
      ).flat(),
  },
  listActivityRecords: { probe: (store, athleteId) => store.listActivityRecords(athleteId) },
  // #835, ADR 0040 D-3 and OWASP LLM08:2025's partitioning: the history index.
  // Each passage is labelled with its source's key, which names its owner, so
  // a passage of another athlete's is visible as theirs.
  listHistoryPassages: {
    probe: async (store, athleteId) =>
      (
        await store.listHistoryPassages(
          athleteId,
          HISTORY_FIXTURE_MODEL,
          HISTORY_FIXTURE_DIMENSION,
          HISTORY_FIXTURE_CONVENTION,
        )
      ).map((passage) => ({ athleteId: ownerOfKey(passage.key) })),
  },
  summariseHistoryIndex: {
    // A count, held to the caller's own passages: an unscoped count is every
    // athlete's three times over.
    probe: async (store, athleteId) => {
      const own = await store.listHistoryPassages(
        athleteId,
        HISTORY_FIXTURE_MODEL,
        HISTORY_FIXTURE_DIMENSION,
        HISTORY_FIXTURE_CONVENTION,
      );
      const summary = await store.summariseHistoryIndex(athleteId);
      const counted = summary.reduce((sum, row) => sum + row.passages, 0);
      return counted === own.length && own.length > 0
        ? own.map((passage) => ({ athleteId: ownerOfKey(passage.key) }))
        : [{ athleteId: `counted ${String(counted)}` }];
    },
  },
  listResults: { probe: (store, athleteId) => store.listResults(athleteId) },
  listRecoveryCodes: { probe: (store, athleteId) => store.listRecoveryCodes(athleteId) },
  listLinkCodes: { probe: (store, athleteId) => store.listLinkCodes(athleteId) },
  // Migration 0018's (#1193): the log and the marks, seeded for all three.
  listAccountChanges: {
    probe: async (store, athleteId) =>
      (await store.listAccountChanges(athleteId)).map((entry) => ({ athleteId: entry.athleteId })),
  },
  listAccountChangeMarks: { probe: (store, athleteId) => store.listAccountChangeMarks(athleteId) },
  acknowledgeAccountChanges: {
    notAScopedRead: 'a write; scoping is account-changes.test.ts’s',
  },
  listDisplayNameChanges: {
    probe: (store, athleteId) => store.listDisplayNameChanges(athleteId),
  },
  listRecoveryEmails: { probe: (store, athleteId) => store.listRecoveryEmails(athleteId) },
  listEmailConfirmations: {
    probe: (store, athleteId) => store.listEmailConfirmations(athleteId),
  },
  listEmailRecoveryTokens: {
    probe: (store, athleteId) => store.listEmailRecoveryTokens(athleteId),
  },
  listBlocks: { probe: (store, athleteId) => store.listBlocks(athleteId) },
  listInviteCodes: { probe: (store, athleteId) => store.listInviteCodes(athleteId) },
  countActivityRecords: {
    // A count, held to the caller's own rows: an unscoped count is every
    // athlete's, which the listing (probed above) is not.
    probe: async (store, athleteId) => {
      const own = await store.listActivityRecords(athleteId);
      const counted = await store.countActivityRecords(athleteId);
      return counted === own.length ? own : [{ athleteId: `counted ${String(counted)}` }];
    },
  },
  listEventRemovals: {
    // The fixture removes each athlete from an event of their own (#5131).
    probe: async (store, athleteId) =>
      (await store.listEventRemovals(athleteId)).map((removal) => ({
        athleteId: ATHLETES.find((each) => eventOf(each) === removal.eventId) ?? 'nobody',
      })),
  },
  listReports: {
    probe: async (store, athleteId) =>
      (await store.listReports(athleteId)).map((report) => ({
        athleteId: report.athleteId ?? 'nobody',
      })),
  },

  findSession: {
    notAScopedRead: 'authentication: the token is what names the athlete (#772)',
  },
  accountDetails: {
    // The fixture's username is the athlete's own id (#3509), so the row
    // names whose it is.
    probe: async (store, athleteId) => {
      const details = await store.accountDetails(athleteId);
      return details.username === null ? [] : [{ athleteId: details.username }];
    },
  },
  agreeToHealthData: {
    notAScopedRead: 'a write; health-data-reconsent.test.ts holds it to its athlete (#3982)',
  },
  // #3982: seedWorld supersedes each athlete's sign-up consent once.
  listEarlierHealthDataConsents: {
    probe: (store, athleteId) => store.listEarlierHealthDataConsents(athleteId),
  },
  findAthleteByUsername: {
    notAScopedRead: 'sign-in: the username is what names the athlete (#3509)',
  },
  setUsername: { notAScopedRead: 'a write; sql-store.identity.test.ts holds it to its athlete' },
  putBillingToken: { notAScopedRead: 'a write' },
  redeemBillingToken: {
    notAScopedRead: 'billing sign-in: the token is what names the athlete (#3509)',
  },
  findBillingSession: {
    notAScopedRead: 'billing authentication: the token is what names the athlete (#3509)',
  },
  // #5129 (ADR 0128 D-1.1, D-1.7): an event is an operator's, and its row has
  // no athlete to scope by. `events/events.test.ts` holds that the table has
  // no such column and that no answer names a rider.
  putEvent: { notAScopedRead: 'a write of an operator’s event, which names no athlete (#5129)' },
  cancelEvent: { notAScopedRead: 'a write to an operator’s event, which names no athlete (#5129)' },
  getEvent: { notAScopedRead: 'an operator’s event, which names no athlete (#5129)' },
  // #5130 (ADR 0128 D-3.6): an event's room says no athlete anywhere either.
  openEventRoom: { notAScopedRead: 'a write of an event’s room, which names no athlete (#5130)' },
  hasOpenEventRoom: { notAScopedRead: 'whether an event has a room, which is nobody’s (#5130)' },
  listOpenRoomsOfCancelledEvents: {
    notAScopedRead: 'ids of rooms of operators’ events, for the instance to end (#5130)',
  },
  listEvents: { notAScopedRead: 'operators’ events, which name no athlete (#5129)' },
  // #5131 (ADR 0128 D-1.8): what is kept back, and an event that never opened, name nobody.
  listEventsKeptBack: {
    notAScopedRead: 'operators’ events and their rooms, which name no athlete (#5131)',
  },
  listEventsNeverOpened: { notAScopedRead: 'operators’ events, which name no athlete (#5131)' },
  endEventNeverOpened: {
    notAScopedRead: 'a write to an operator’s event, which names no athlete (#5131)',
  },
  getOpenRoomOfSameEvent: { notAScopedRead: 'an event’s room, which names no athlete (#5131)' },
  isRemovedFromEvent: {
    notAScopedRead:
      'a yes or no about the CALLER’s own removal from an event, asked when they join it (#5131)',
  },
  letBackIntoEvent: { notAScopedRead: 'the operator’s write; operator/events.test.ts (#5131)' },
  deleteEndedEventRemovals: {
    notAScopedRead: 'the instance’s own sweep, which answers a count (#5131)',
  },
  findDeviceKey: {
    notAScopedRead: 'authentication: the public key is what names the athlete (#772)',
  },
  takeChallenge: { notAScopedRead: 'spends a nonce, issued before any athlete is named (#772)' },
  pruneChallenges: { notAScopedRead: 'a write over challenges, which belong to no athlete' },
  takeRecoveryCode: { notAScopedRead: 'recovery: the code is what names the athlete (#773)' },
  findRecoveryCode: {
    notAScopedRead: 'the operator’s account-erase: the code is what names the athlete (#1802)',
  },
  hasRecoveryCode: {
    notAScopedRead:
      'a yes or no, keyed by the athlete: sql-store.identity.test.ts holds it to its own athlete (#898)',
  },
  takeLinkCode: { notAScopedRead: 'linking: the code is what names the athlete (#773)' },
  findRecoveryEmail: { notAScopedRead: 'email recovery: the address names the athlete (#773)' },
  takeEmailRecoveryToken: {
    notAScopedRead: 'email recovery: the token is what names the athlete (#773)',
  },
  touchDeviceKey: { notAScopedRead: 'a write; scoping is sql-store.test.ts’s' },
  recordHybridDevice: {
    notAScopedRead: 'a write of a device PUBLIC key that sealed v: 2, the tripwire (#3913)',
  },
  sealedHybridBefore: {
    notAScopedRead:
      'whether a device PUBLIC key sealed v: 2 (#3913): the key is the caller’s own, after its signature verified',
  },
  recordSealedRequest: {
    notAScopedRead: 'a write over sealed requests’ `enc`s, which name no athlete (#1191)',
  },
  revokeDeviceKey: { notAScopedRead: 'a write; scoping is sql-store.test.ts’s' },
  revokeSession: { notAScopedRead: 'a write; scoping is sql-store.test.ts’s' },
  unrevokedSessions: {
    notAScopedRead: 'authentication: each token is what names its athlete, as findSession',
  },
  registerAthlete: { notAScopedRead: 'a write; ownership is sql-store.test.ts’s' },
  putChallenge: { notAScopedRead: 'a write' },
  putLinkCode: { notAScopedRead: 'a write; the schema holds the minting key to its athlete' },
  renameAthlete: { notAScopedRead: 'a write; scoping is sql-store.test.ts’s' },
  putEmailRecoveryToken: { notAScopedRead: 'a write' },
  putEmailConfirmation: { notAScopedRead: 'a write' },
  confirmRecoveryEmail: { notAScopedRead: 'a write; scoping is sql-store.identity.test.ts’s' },
  clearRecoveryEmail: {
    notAScopedRead: 'a write; scoping is recovery-addresses.test.ts’s (three athletes)',
  },
  resetRecovery: {
    notAScopedRead: 'a write; scoping is recovery-addresses.test.ts’s (three athletes)',
  },
  recoverAccount: {
    notAScopedRead:
      'recovery: the code or the token is what names the athlete (#773, #1194); its `noticeTo` is that athlete’s addresses alone, held by recovery-notice.test.ts (#3743)',
  },
  getRoom: { notAScopedRead: 'a room belongs to no athlete' },
  getRoomCourse: { notAScopedRead: 'a room’s course belongs to the room, not to an athlete' },
  listRoomResults: { notAScopedRead: 'a finish order is every rider’s, by design (ADR 0037)' },
  putAthlete: { notAScopedRead: 'a write' },
  putDeviceKey: { notAScopedRead: 'a write; ownership is sql-store.test.ts’s' },
  putSession: { notAScopedRead: 'a write; ownership is sql-store.test.ts’s' },
  putActivityRecord: { notAScopedRead: 'a write' },
  ingestActivity: {
    notAScopedRead: 'a write; its scoping is sync/ingest.test.ts’s (two athletes, one file)',
  },
  // #4318: a sum, held to the caller's own rows: an unscoped sum is every
  // athlete's, and every athlete here holds the same shared file too.
  riderStorage: {
    probe: async (store, athleteId) => {
      const own = await store.listActivityRecords(athleteId);
      const items = await store.listSyncManifest(athleteId, undefined, 1000);
      const expected =
        own.reduce((sum, record) => sum + record.signedRecord.byteLength, 0) +
        items
          .filter((item) => item.deletedAt === null)
          .reduce((sum, item) => sum + (item.body?.byteLength ?? 0), 0);
      const storage = await store.riderStorage(athleteId);
      const ownKeys = own.map((record) => record.contentSha256).sort();
      const whole =
        storage.bytes === expected &&
        JSON.stringify([...storage.unmeasured].sort()) === JSON.stringify(ownKeys);
      return whole && own.length > 0
        ? own
        : [{ athleteId: `counted ${String(storage.bytes)} of ${String(expected)}` }];
    },
  },
  setActivityFileBytes: {
    notAScopedRead:
      'a write; only the caller’s own ride, held in sync/rider-limits.test.ts (another athlete’s copy of the same file is not measured)',
  },
  listPendingHistorySources: {
    notAScopedRead:
      'the indexer’s sweep over every athlete’s items: each row names its owner, and it is written back under that owner only (history.test.ts, #835)',
  },
  putHistoryIndex: {
    notAScopedRead: 'a write; it checks the item is the athlete’s own and live (history.test.ts)',
  },
  putSyncItem: {
    notAScopedRead: 'a write; its scoping is sync/manifest.test.ts’s (cross-athlete PUT)',
  },
  deleteSyncItem: {
    notAScopedRead: 'a write; its scoping is sync/manifest.test.ts’s (cross-athlete DELETE)',
  },
  setActivityMayBeRaced: {
    notAScopedRead:
      'a write; its scoping is sync/race-consent.test.ts’s (another athlete’s record, asked for as the caller)',
  },
  listRaceableActivities: {
    notAScopedRead:
      'cross-athlete BY DESIGN (ADR 0039 D-2): other riders’ consented rides, never the requester’s own; sync/race-consent.test.ts holds the consent and the exclusion',
  },
  setActivityRaceRoute: {
    notAScopedRead:
      'a write; its scoping is sync/race-ghost.test.ts’s (another athlete’s record, offered as the caller)',
  },
  listRaceableOnRoute: {
    notAScopedRead:
      'cross-athlete BY DESIGN (ADR 0039 D-2, #331): other riders’ consented, offered rides on ONE route, never the requester’s own; sync/race-ghost.test.ts holds the consent, the route and the exclusion',
  },
  isContentHeld: {
    notAScopedRead:
      'blob collection: whether ANY athlete holds a file, answered as a boolean and never as a row (#35)',
  },
  putRoom: { notAScopedRead: 'a write' },
  putRoomCourse: { notAScopedRead: 'a write' },
  markRaceStarted: { notAScopedRead: 'a write' },
  markRaceFinished: { notAScopedRead: 'a write' },
  putResult: { notAScopedRead: 'a write' },
  createPrivateRoom: { notAScopedRead: 'a write; its creator is the caller (rooms/rooms.test.ts)' },
  getPrivateRoom: { notAScopedRead: 'a room belongs to no athlete' },
  findPrivateRoomByCode: {
    notAScopedRead: 'a room by its code’s digest: whoever holds the code may join (#784)',
  },
  addRoomMember: { notAScopedRead: 'a write' },
  isRoomMember: {
    notAScopedRead:
      'a yes or no for ONE (room, athlete) pair, never a row; rooms/rooms.test.ts holds a non-member refused',
  },
  getRoomCreator: {
    notAScopedRead:
      'ONE athlete id a room’s plan carries so the room alone decides who starts it (the owner’s ruling of 2026-09-30), never a row; sql-store.rooms.test.ts holds a member who did not make it out of it',
  },
  closePrivateRoom: { notAScopedRead: 'a write' },
  countOpenPrivateRoomsMadeBy: {
    notAScopedRead:
      'a count of the CALLER’s own open rooms, never a row; sql-store.rooms.test.ts holds another athlete’s rooms out of it',
  },
  listOpenPrivateRoomsMadeBy: {
    notAScopedRead:
      'the ids of the CALLER’s own open rooms, for their erasure — never another table’s rows; sql-store.rooms.test.ts holds the other athletes’ rooms out of it',
  },
  listOpenPrivateRooms: {
    notAScopedRead: 'the rooms’ sweep: every open room, by id and age, naming nobody (#784)',
  },
  countOpenPrivateRoomsWithRoute: {
    notAScopedRead: 'blob collection: a count across rooms, never a row (#784)',
  },
  listOpenPublicRooms: {
    notAScopedRead:
      'the public listing: every open PUBLIC room, by its course and start, naming nobody (#788); rooms/public-rooms.test.ts holds a private room out of it',
  },
  hasBlockWithRoomMember: {
    notAScopedRead:
      'a yes or no for ONE (room, athlete) pair, never a row; rooms/public-rooms.test.ts holds a block either way round',
  },
  sight: {
    notAScopedRead: 'a pair of athletes, either way round: the choke point asks it (#83)',
  },
  listOpenReports: { notAScopedRead: 'the moderators’ queue: every open report (#83)' },
  getReport: {
    notAScopedRead:
      'one report by id, for the moderator deciding it; reached only by `dismiss` (#899)',
  },
  putNotice: { notAScopedRead: 'a write, from anybody: a notice names no athlete column (#907)' },
  countNoticesSince: {
    notAScopedRead: 'a count across the instance, never a row: the notices’ cap (#907)',
  },
  listStatements: {
    probe: async (store, athleteId) =>
      (await store.listStatements(athleteId)).map((row) => ({ athleteId: row.targetAthleteId })),
  },
  putAppeal: {
    notAScopedRead: 'a write; statements.test.ts holds another rider’s statement out of it',
  },
  listAppeals: {
    probe: async (store, athleteId) =>
      (await store.listAppeals(athleteId)).map((row) => ({ athleteId: row.appellantAthleteId })),
  },
  listEveryAppeal: { notAScopedRead: 'the moderators’ record of every appeal (#912)' },
  listOpenAppeals: { notAScopedRead: 'the moderators’ queue: every open appeal (#911)' },
  decideAppeal: { notAScopedRead: 'a moderator’s write; appeals.test.ts' },
  putNoticeStep: { notAScopedRead: 'a moderator’s write about a notice; notice-steps.test.ts' },
  listNoticeSteps: { notAScopedRead: 'the moderators’ record of every notice (#912)' },
  eraseNoticeDetails: {
    notAScopedRead:
      'the instance’s own sweep, erasing a notice’s notifier details by its id, once its decision or its twelve months have passed (#1381, #1923); notice-retention.test.ts',
  },
  hideItem: { notAScopedRead: 'a moderator’s write; items.test.ts' },
  listHiddenItemsOfRoom: {
    notAScopedRead:
      'the hidden items of one room, by identifier, which every read of that room asks (#913)',
  },
  listNotices: { notAScopedRead: 'the moderators’ queue of notices, from anybody (#907)' },
  isRemovedFromRoom: {
    notAScopedRead:
      'a yes or no about the CALLER’s own removal from a room, asked when they ask for a ticket (#789)',
  },
  listBlockedBy: {
    notAScopedRead:
      'who blocks this athlete, read only to keep names apart in a room the two share; answered to nobody (#789)',
  },
  listModerationLogPage: {
    notAScopedRead: 'the moderators’ record, a page at a time, newest first (#961)',
  },
  recordOperatorAction: {
    notAScopedRead:
      'the operator’s write, with its log entry (#2602); its change is the caller’s own; sql-store.operator-log.test.ts',
  },
  listOperatorLogPage: {
    notAScopedRead: 'the operator’s own record, a page at a time, newest first (#2602)',
  },
  mintAdminCode: { notAScopedRead: 'a write; an admin code names no athlete (#2641)' },
  claimedOwnerKey: {
    notAScopedRead:
      'the instance’s ONE owner key a claim recorded (#2782): names no athlete, read on every owner check',
  },
  mintOwnerClaimCode: { notAScopedRead: 'a write; a claim code names no athlete (#2782)' },
  redeemOwnerClaimCode: {
    notAScopedRead: 'a write, by the code; a claim names a device key, never an athlete (#2782)',
  },
  pendingOwnerClaim: {
    notAScopedRead:
      'the instance’s one pending claim (#2782), read by the loopback setup page: a device key, no athlete',
  },
  confirmOwnerClaim: { notAScopedRead: 'a write; the owner key names no athlete (#2782)' },
  discardOwnerClaim: { notAScopedRead: 'a write; a claim names no athlete (#2782)' },
  voidUnredeemedOwnerClaimCodes: {
    notAScopedRead: 'a write; a claim code names no athlete (#2858)',
  },
  ownerClaimedAt: {
    notAScopedRead: 'when the instance’s ONE owner key was claimed (#2858): names no athlete',
  },
  resetOwnerClaim: {
    notAScopedRead: 'a write, instance-wide: the operator’s reset of the claim (#2782)',
  },
  revokeRiderTokens: {
    notAScopedRead:
      'a write, instance-wide: every rider’s sessions, invites and link codes, after a restore (#3886)',
  },
  setupState: {
    notAScopedRead: 'the instance’s ONE setup state (#2784): a step and two moments, no athlete',
  },
  setSetupStep: { notAScopedRead: 'a write, instance-wide: the setup’s step (#2784)' },
  mintSetupCode: { notAScopedRead: 'a write; a setup code names no athlete (#2784)' },
  openSetupSessionWithCode: {
    notAScopedRead:
      'a write: the code is what admits, and a setup session names no athlete (#2784)',
  },
  findSetupSession: {
    notAScopedRead:
      'authentication: the setup cookie’s token, and a setup session names no athlete (#2784)',
  },
  touchSetupSession: { notAScopedRead: 'a write, by the token (#2784)' },
  endSetupSession: { notAScopedRead: 'a write, by the token (#2784)' },
  takeSetupKit: { notAScopedRead: 'a write, by the token (#2784)' },
  takeSetupInvite: { notAScopedRead: 'a write, instance-wide: the setup’s one invite (#2784)' },
  finishSetup: { notAScopedRead: 'a write, instance-wide: the setup done (#2784)' },
  registrationSetting: {
    notAScopedRead: 'the instance’s ONE registration mode setting (#2784): no athlete',
  },
  putRegistrationSetting: { notAScopedRead: 'a write, instance-wide (#2784)' },
  anyAthlete: {
    notAScopedRead:
      'whether ANY athlete exists (#2784, ADR 0080 D-3): a yes or no, no row of anybody',
  },
  reserveMailSend: {
    notAScopedRead: 'a write, instance-wide: the day’s count of mail sends (#3734), no athlete',
  },
  reserveHostedAi: {
    notAScopedRead:
      'a write; scoping is sql-store.hosted-ai.test.ts’s, with three athletes (#3513)',
  },
  settleHostedAi: {
    notAScopedRead:
      'a write filtered on the athlete AND the job; sql-store.hosted-ai.test.ts settles as the wrong athlete and finds nothing (#3513)',
  },
  hasHostedAiReservation: {
    notAScopedRead:
      'filtered on the athlete AND the job; sql-store.hosted-ai.test.ts asks as the wrong athlete and finds none (#3513)',
  },
  settleOpenHostedAi: {
    notAScopedRead:
      'a write, instance-wide at start: every reservation a stopped instance left open (#3513)',
  },
  hostedAiMonth: {
    notAScopedRead: 'instance-wide: the month’s spend, two numbers, no athlete (#3513)',
  },
  hostedAiUsage: {
    notAScopedRead:
      'one athlete’s counters; read as each of three athletes in sql-store.hosted-ai.test.ts, which the world seeded here holds none of (#3513)',
  },
  mailSendsOn: {
    notAScopedRead: 'instance-wide: the day’s count of mail sends (#3781), a number, no athlete',
  },
  oweRecoveryNotice: {
    notAScopedRead:
      'a write: the notice the identity could not send for the athlete it names (#3743)',
  },
  listOwedRecoveryNotices: {
    notAScopedRead:
      'the instance’s own retry of owed notices (#3743): read only by the mail queue, which mails each to its own address; no route returns a row',
  },
  settleOwedRecoveryNotice: {
    notAScopedRead: 'a write, by the athlete and address of the notice that was sent (#3743)',
  },
  dropOwedRecoveryNoticesBefore: {
    notAScopedRead:
      'a write, instance-wide: the age limit on owed notices (#3781), by their moment alone; it returns a count, no row',
  },
  openAdminSessionWithCode: {
    notAScopedRead:
      'a write: the code is what admits, and the session is opened for the owner the admin layer named (#2641)',
  },
  findAdminSession: {
    notAScopedRead: 'authentication: the admin cookie’s token is what names the athlete (#2641)',
  },
  touchAdminSession: { notAScopedRead: 'a write, by the token (#2641)' },
  noteAdminReadPage: { notAScopedRead: 'a write, by the token (#5122)' },
  recordAdminReadCheck: {
    notAScopedRead: 'a write, by the token and the passkey that opened its session (#5122)',
  },
  adminHost: { notAScopedRead: 'the instance’s own name for its admin listener (#5122)' },
  keepAdminHost: { notAScopedRead: 'a write of that name (#5122)' },
  replaceAdminHost: { notAScopedRead: 'a write of that name (#5122)' },
  endAdminSession: { notAScopedRead: 'a write, by the token (#2641)' },
  issueAdminChallenge: {
    notAScopedRead: 'a write; a challenge names a session at most, never an athlete (#2642)',
  },
  takeAdminChallenge: {
    notAScopedRead:
      'a single-use take by the challenge or by the session’s token, which is what names the owner (#2642)',
  },
  listAdminPasskeys: {
    notAScopedRead: 'the owner’s passkeys: they name no athlete, and are the owner’s alone (#2642)',
  },
  findAdminPasskeyByCredential: {
    notAScopedRead: 'authentication: the credential is what admits, for the owner (#2642)',
  },
  addAdminPasskey: { notAScopedRead: 'a write; a passkey names no athlete (#2642)' },
  removeAdminPasskey: { notAScopedRead: 'a write, by the passkey’s id (#2642)' },
  confirmAdminPasskey: { notAScopedRead: 'the operator CLI’s write, by the passkey’s id (#2642)' },
  recordAdminPasskeyUse: { notAScopedRead: 'a write, by the passkey’s id (#2642)' },
  openAdminSessionWithPasskey: {
    notAScopedRead:
      'a write: the verified assertion is what admits, and the session is opened for the owner the admin layer named (#2642)',
  },
  listSuspendedAthletes: {
    notAScopedRead: 'the moderators’ list of suspended accounts, a page at a time (#961)',
  },
  putBlock: { notAScopedRead: 'a write' },
  deleteBlock: { notAScopedRead: 'a write; scoping is sql-store.moderation.test.ts’s' },
  deleteBlockByHandle: {
    notAScopedRead:
      'a write; another athlete’s handle deleting nothing is sql-store.moderation.test.ts’s (#1529)',
  },
  putReport: { notAScopedRead: 'a write' },
  moderate: { notAScopedRead: 'a moderator’s write; sql-store.moderation.test.ts' },
  logRefusedAction: { notAScopedRead: 'a write to the moderators’ log; moderation.test.ts' },
  logVoiceAction: {
    notAScopedRead: 'a write to the moderators’ log (#876); sql-store.moderation.test.ts',
  },
  listPendingAthletes: { notAScopedRead: 'the moderators’ approval queue (#775)' },
  operateCounts: {
    notAScopedRead: 'the owner’s Status: counts across the instance, no row of anybody (#2604)',
  },
  alertActivity: {
    notAScopedRead:
      'the phone alerts’ counts across the instance, no row of anybody (#5124); sql-store.alerts.test.ts',
  },
  operateJobs: {
    notAScopedRead:
      'the owner’s Operate read of every athlete’s jobs, naming none of them: own or another’s (#2610); operate/analysis-models-route.test.ts',
  },
  recordBackup: { notAScopedRead: 'the backup service’s write (#2606); sql-store.backup.test.ts' },
  listBackupRecords: {
    notAScopedRead: 'the instance’s backups, for its owner: no row of any athlete (#2606)',
  },
  newestServiceBackup: {
    notAScopedRead:
      'the instance’s newest backup, for its owner’s Status: no row of any athlete (#2606)',
  },
  pendingBackupRequest: {
    notAScopedRead:
      'the owner’s waiting “back up now”, for the backup service: names nobody (#2606)',
  },
  requestBackup: { notAScopedRead: 'the owner’s write, logged with it (#2606)' },
  hasBackupRecord: {
    notAScopedRead: 'whether a snapshot directory is recorded, for the backup service (#2606)',
  },
  takeBackupLease: { notAScopedRead: 'the backup service’s lease on a folder (#2606)' },
  heartbeatBackupLease: { notAScopedRead: 'the backup service’s lease on a folder (#2606)' },
  holdsBackupLease: { notAScopedRead: 'the backup service’s lease on a folder (#2627)' },
  releaseBackupLease: { notAScopedRead: 'the backup service’s lease on a folder (#2606)' },
  listLoadAthletes: {
    notAScopedRead: 'the operator’s own throwaway load-run accounts, for its erase command (#1383)',
  },
  confirmAdult: { notAScopedRead: 'a write; registration.test.ts' },
  mintInviteCode: { notAScopedRead: 'a moderator’s write, logged with it (#775)' },
  // #1095: a job, and its events, asked for by EVERY athlete's job id as the caller.
  getAnalysisJob: {
    probe: async (store, athleteId) => {
      const found: Owned[] = [];
      for (const owner of ATHLETES) {
        const job = await store.getAnalysisJob(athleteId, analysisJobIdFixture(owner));
        if (job !== undefined) found.push(job);
      }
      return found;
    },
  },
  listAnalysisEvents: {
    probe: async (store, athleteId) =>
      (
        await Promise.all(
          ATHLETES.map((owner) =>
            store.listAnalysisEvents(athleteId, analysisJobIdFixture(owner), 0, 1000),
          ),
        )
      ).flat(),
  },
  listAnalysisResults: {
    probe: (store, athleteId) => store.listAnalysisResults(athleteId),
  },
  // #1741: what a hosted job sent, asked for by EVERY athlete's job id, and whole.
  listAnalysisSent: {
    probe: async (store, athleteId) => [
      ...(await store.listAnalysisSent(athleteId)),
      ...(
        await Promise.all(
          ATHLETES.map((owner) => store.listAnalysisSent(athleteId, analysisJobIdFixture(owner))),
        )
      ).flat(),
    ],
  },
  appendAnalysisSent: {
    notAScopedRead:
      'a write, to a running job of the named athlete only (sql-store.analysis-sent.test.ts)',
  },
  createAnalysisJob: {
    notAScopedRead: 'a write; its one-job-per-athlete rule is analysis/jobs.test.ts’s',
  },
  claimAnalysisJob: {
    notAScopedRead:
      'the worker’s claim of the oldest queued job of ANY athlete; never served to a rider, and the job it answers is run as its own athlete’s (analysis/jobs.test.ts)',
  },
  appendAnalysisEvent: {
    notAScopedRead: 'a write, to a running job of the named athlete only (analysis/jobs.test.ts)',
  },
  endAnalysisJob: {
    notAScopedRead: 'a write; another athlete’s job is not ended (analysis/jobs.test.ts)',
  },
  acknowledgeAnalysisJob: {
    notAScopedRead: 'a write; another athlete’s job is not_found (analysis/jobs.test.ts)',
  },
  interruptAnalysisJobs: {
    notAScopedRead: 'the worker’s, at start: every athlete’s unended jobs, by design',
  },
  pruneAnalysisJobs: { notAScopedRead: 'retention: every athlete’s ended jobs, by design' },
  eraseAthlete: { notAScopedRead: 'erasure: sql-store.erasure.test.ts' },
  putHostedModelKey: {
    notAScopedRead:
      'the operator’s write, for the operator’s athlete (sql-store.hosted-key.test.ts); since #3512 it also withdraws OTHER athletes’ consents and masking lists to the key’s origin — on a move, a first set and (#3991) a change of holder — by design (sql-store.shared-key.test.ts)',
  },
  getAnalysisSetting: {
    notAScopedRead:
      'the instance’s ONE analysis settings row (#2609): names no athlete, read for every job and by the owner’s Operate area',
  },
  putAnalysisSetting: { notAScopedRead: 'the owner’s or the CLI’s write, logged with it (#2609)' },
  clearAnalysisSetting: {
    notAScopedRead: 'the owner’s or the CLI’s write, logged with it (#2609)',
  },
  getHostedModelKey: {
    notAScopedRead:
      'the instance’s ONE key, read by the instance and the operator command, never served to a rider; who may USE it is analysis/source.ts’s, held to its athlete (source.test.ts)',
  },
  clearHostedModelKey: { notAScopedRead: 'a write: the operator’s, not a rider’s' },
  putAthleteHostedKey: {
    notAScopedRead: 'a write; scoping is sql-store.rider-hosted-key.test.ts’s (#1199)',
  },
  getAthleteHostedKey: {
    probe: async (store, athleteId) => one(await store.getAthleteHostedKey(athleteId)),
  },
  clearAthleteHostedKey: {
    notAScopedRead: 'a write; scoping is sql-store.rider-hosted-key.test.ts’s (#1199)',
  },
  putHostedConsent: {
    notAScopedRead: 'a write; scoping is sql-store.rider-hosted-key.test.ts’s (#1199)',
  },
  getHostedConsent: {
    probe: async (store, athleteId) => one(await store.getHostedConsent(athleteId)),
  },
  withdrawUnsharedConsents: {
    notAScopedRead:
      'the instance’s, at a start in Share mode (#3991): every keyless rider’s consent to the operator’s key not given to the shared key, by design (sql-store.shared-key.test.ts)',
  },
  clearHostedConsent: {
    notAScopedRead: 'a write; scoping is sql-store.rider-hosted-key.test.ts’s (#1199)',
  },
  withdrawRefusedConsent: {
    notAScopedRead:
      'a write, of the named athlete’s consent and masking list only; scoping is sql-store.rider-hosted-key.test.ts’s (#4213)',
  },
  putTacticsConsent: {
    notAScopedRead: 'a write; scoping is analysis/tactics.test.ts’s (#2709)',
  },
  getTacticsConsent: {
    probe: async (store, athleteId) => one(await store.getTacticsConsent(athleteId)),
  },
  clearTacticsConsent: {
    notAScopedRead: 'a write; scoping is analysis/tactics.test.ts’s (#2709)',
  },
  listInstanceKeys: {
    notAScopedRead:
      'the instance’s own keys (#1189), wrapped; read by the instance and the operator command, never served to a rider, and naming no athlete',
  },
  listInstanceKeyStatements: {
    notAScopedRead:
      'what the instance signed about its own keys (#1189): public, the same for every caller, naming no athlete',
  },
  putInstanceKey: { notAScopedRead: 'a write: the instance’s own key, naming no athlete' },
  addEncryptionKey: { notAScopedRead: 'a write: the instance’s own key, naming no athlete' },
  putInstanceKeyStatement: { notAScopedRead: 'a write: a public statement, naming no athlete' },
  deleteInstanceKeys: { notAScopedRead: 'a write: the instance’s own keys' },
  replaceIdentityKey: { notAScopedRead: 'a write: the instance’s own identity key' },
  clearInstanceKeys: { notAScopedRead: 'a write: the operator’s reset' },
  claimIdentityKey: { notAScopedRead: 'a write: the instance’s own identity key' },
  takeInstanceKeyLease: {
    notAScopedRead: 'a write: who may change the instance’s own keys, naming no athlete',
  },
  renewInstanceKeyLease: { notAScopedRead: 'a write: the instance’s own key lease' },
  releaseInstanceKeyLease: { notAScopedRead: 'a write: the instance’s own key lease' },
  // #68: published segments and their boards.
  setActivityVisibility: {
    notAScopedRead:
      'a write; only the caller’s own ride, held in segments/leaderboard.test.ts (#68)',
  },
  publishSegment: {
    notAScopedRead: 'a write: a segment published to every rider on the instance (#68)',
  },
  getPublishedSegment: {
    notAScopedRead:
      'cross-athlete by design: a segment published to every rider, its publisher held to the choke point’s rule (`seenBy`) pair by pair in segments/leaderboard.test.ts (#68)',
  },
  listPublishedSegments: {
    notAScopedRead:
      'cross-athlete by design: segments published to every rider, their publishers held to the choke point’s rule (`seenBy`) in segments/leaderboard.test.ts (#68)',
  },
  withdrawSegment: {
    notAScopedRead:
      'a write; only the publisher withdraws, held in segments/leaderboard.test.ts (#68)',
  },
  replaceSegmentEfforts: {
    notAScopedRead:
      'a write; only the caller’s own ride, held in segments/leaderboard.test.ts (#68), and only the caller’s own efforts from a file another rider also synced, held in segments/own-efforts.test.ts (#4473)',
  },
  listOwnSegmentEfforts: {
    probe: async (store, athleteId) => {
      // Asked of EVERY athlete's segment: each holds an effort from all three.
      const found = [];
      for (const owner of ATHLETES) {
        found.push(
          ...(await store.listOwnSegmentEfforts(
            athleteId,
            publishedSegmentFixture(owner).id,
            0,
            50,
          )),
        );
      }
      return found;
    },
  },
  flagSegment: {
    notAScopedRead:
      'a write about another rider’s effort, held to the choke point’s rule and to the flagger’s own effort in segments/integrity.test.ts (#69)',
  },
  listSegmentIntegrityLog: {
    notAScopedRead:
      'the moderators’ audit trail, instance-wide by design and read only on a `reaches: moderation` route (#69)',
  },
  listSegmentsPublishedBy: {
    probe: async (store, athleteId) => store.listSegmentsPublishedBy(athleteId),
  },
  // The account export (#35) and, since #4473, `GET /v1/segment-efforts`: the
  // caller's own shared efforts, every one and on each athlete's segment in
  // turn, which segments/own-efforts.test.ts also holds through the route.
  listSharedEfforts: {
    probe: async (store, athleteId) => {
      const found = [...(await store.listSharedEfforts(athleteId))];
      for (const owner of ATHLETES) {
        found.push(
          ...(await store.listSharedEfforts(athleteId, publishedSegmentFixture(owner).id)),
        );
      }
      return found;
    },
  },
  listSegmentBoard: {
    notAScopedRead:
      'cross-athlete by design: a shared board, every row held to the choke point’s rule, a public ride and a public effort, in segments/leaderboard.test.ts with three athletes (#68)',
  },
  close: { notAScopedRead: 'not a read' },
};

let harness: StoreHarness;
beforeAll(async () => {
  harness = await createStoreHarness();
  await harness.write(seedWorld);
  await harness.write(seedStatements);
});
afterAll(() => harness.destroy());

describe('athlete scoping (#769)', () => {
  it('has an entry for every member the store actually has, and no other', async () => {
    const members = await harness.read((store) => Promise.resolve(Object.keys(store).sort()));
    expect(members.length).toBeGreaterThan(0);
    expect(members).toEqual(Object.keys(SCOPING).sort());
  });

  const probes = Object.entries(SCOPING).flatMap(([member, entry]) =>
    'probe' in entry ? [[member, entry.probe] as const] : [],
  );

  it('probes at least one read', () => {
    expect(probes.length).toBeGreaterThan(0);
  });

  describe.each(probes)('%s', (_member, probe) => {
    it.each(ATHLETES)('as %s, returns that athlete’s rows and nobody else’s', async (caller) => {
      const rows = await harness.read((store) => probe(store, caller));
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) expect(row.athleteId).toBe(caller);
    });
  });
});
