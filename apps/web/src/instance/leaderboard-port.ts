// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Segments on this device's instance, and the leaderboards ranked on them**
 * (#68): what the segment screens may ask of the instance, and the one
 * production implementation of it.
 *
 * A `*-port.ts` on purpose: `scripts/check-wiring.mjs` watches every method of
 * {@link LeaderboardPort} (WIRE003) and every export of this file (WIRE002),
 * and `late-ports.ts` is the only production code that names
 * {@link createLeaderboardPort}.
 *
 * ## What leaves this device, and when
 *
 * What the rider presses a button for, and, after a sync the rider started,
 * the zone sweep below. Every request is SEALED through `instance-transport.ts`,
 * the one module this client sends instance traffic through (ADR 0036 D-3 (a)):
 *
 * - **Publishing a segment** sends its definition — its name, sport, path,
 *   endpoint radius and bearing tolerance (`@onyourleft/domain`
 *   §`publishedDefinitionOf`). The path is a stretch of the rider's own ride,
 *   so it is offered only for a segment that is `public` here, and refused
 *   when ANY point of it lies in one of the rider's privacy zones as they are
 *   NOW ({@link publishRefusal}) — a zone added since the segment was made
 *   counts. ADR 0004 C: the bytes that cross a boundary hold no point inside a
 *   zone, and a segment's path is served to every rider on the instance.
 * - **Sharing efforts** sends, per ride, its visibility (`public`) and each
 *   effort's start, elapsed time and three-state visibility — never a
 *   position. The ride must already be synced (the device knows its file's
 *   hash only from the sync base). An effort with an end in a privacy zone,
 *   and every effort on a segment whose path enters one (ADR 0004 C: an
 *   effort whose span intersects a zone is not published), is sent
 *   `private-match`: the instance keeps it for the rider's own board and
 *   ranks it on nobody else's. The ride is made `public` HERE as well, so the
 *   device and the instance never disagree about it (ADR 0004's one
 *   vocabulary) — and put back as it was when either instance call fails, so
 *   a share that did not happen changes nothing.
 * - **Withdrawing efforts** takes this segment's efforts off and nothing
 *   else: the ride's visibility is the rider's, and its efforts on other
 *   segments stay where they are.
 * - **Sweeping against the zones** (#4283), after every sync, sends no point
 *   and no effort: it reads which segments are the rider's, the rider's own
 *   shared efforts (#4471), and the paths of the segments either names, and
 *   withdraws what a zone now covers ({@link ZoneSweep}).
 * - **Adding another rider's segment** fetches its definition, checks it is
 *   the one its identifier names, and stores it as this device's own segment,
 *   under that identifier, to match this device's rides against.
 *
 * ## Nothing for a rider with no instance
 *
 * {@link LeaderboardPort.offered} reads this device's storage and nothing
 * else. With no instance, or one this copy of the app cannot seal to, it is
 * `false`: no section renders and nothing is sent. A rider with no instance
 * loses the boards and nothing else (ADR 0036 D-3).
 *
 * ## Untrusted on arrival
 *
 * Every answer is held to its shape: a board's names to the display-name rule,
 * its rows to at most {@link MAXIMUM_BOARD_ROWS}, a definition to
 * `parsePublishedDefinition` and to the digest its identifier claims. Anything
 * else is `unavailable`, never shown.
 */

import {
  checkDisplayName,
  type EffortFlagReason,
  type HazardReason,
  PUBLISHED_SEGMENT_ID,
  parsePublishedDefinition,
  publishedDefinitionOf,
  publishedSegmentId,
  type PublishedSegmentDefinition,
  segmentFromPublished,
  distanceBetween,
  geographicPosition,
  type DegreesLatitude,
  type DegreesLongitude,
  type GeographicPosition,
  type PrivacyCircle,
  type Sha256,
  toHex,
  utf8Encode,
} from '@onyourleft/domain';
import {
  segmentId as asSegmentId,
  webCryptoSha256,
  type ActivityId,
  type AthleteId,
  type PrivacyZoneRecord,
  type SegmentEffortRecord,
  type SegmentId,
  type SegmentRecord,
  type SyncBaseRecord,
  type Visibility,
} from '@onyourleft/store';

import {
  heldInstanceSession,
  heldSealedSession,
  INSTANCE_AGREEMENT_STORAGE_KEYS,
  type InstanceStorage,
  type SealingDependencies,
} from './instance-port';
import { isAccountUnconfirmed } from './account-unconfirmed';
import { sealedRouteGate } from './instance-pin';
import { readInstanceAccount } from './sign-in';

/** The most rows a board may arrive with: the instance's own limit (`segments.ts`). */
export const MAXIMUM_BOARD_ROWS = 50;

/**
 * #4473: the most rides one withdrawal takes off by the instance's list, one
 * call each, so an answer naming very many cannot turn one press into a very
 * long run of calls. The rest are reported as remaining, and the next
 * withdrawal lists them again. The zone sweep ({@link LeaderboardPort.sweepZones},
 * #4471) holds to the same bound over the rides it takes off in one run —
 * withdrawals the instance took, not attempts, so rides it refused do not use
 * the bound up — and counts the rest as `failed`: the next sync's sweep takes
 * them. Its calls are bounded apart, by {@link MAXIMUM_SWEEP_WITHDRAWAL_CALLS}.
 */
export const MAXIMUM_LISTED_RIDES = 100;

/**
 * #4471: the most withdrawal calls one zone sweep makes, taken or refused, so
 * an instance refusing every one cannot turn one sync into a very long run of
 * calls. Higher than {@link MAXIMUM_LISTED_RIDES}, so rides past a run of
 * refused ones are still tried in the same sweep.
 */
export const MAXIMUM_SWEEP_WITHDRAWAL_CALLS = 200;

/** Who a board ranks: everybody on this instance the rider may see, or the rider alone. */
export type BoardScope = 'instance' | 'personal';

/** Over what time. */
export type BoardPeriod = 'all-time' | 'last-90-days' | 'last-30-days';

/** One row, as it arrived. */
export interface BoardRow {
  /** `null` for one of the rider's own efforts that is not counted (#69). */
  readonly rank: number | null;
  readonly rider: string;
  readonly yours: boolean;
  readonly elapsedSeconds: number;
  /** The effort's opaque id, which a flag names (#69). */
  readonly effortId: string;
  /** Why it is not counted, in the instance's words, or `null` (#69). Only ever the rider's own. */
  readonly excluded: string | null;
}

/** A board, as it arrived. */
export interface InstanceBoard {
  readonly scope: BoardScope;
  readonly period: BoardPeriod;
  /** A rider flagged the segment hazardous (#69): nothing on it is ranked. */
  readonly hazardous: boolean;
  readonly rows: readonly BoardRow[];
}

/** What a flag came to. */
export type FlagOutcome =
  /** Taken. */
  | 'flagged'
  /** This rider had already raised it. */
  | 'already'
  /** Refused: no effort of the rider's own on the segment, or not there. */
  | 'refused'
  /** Past the rider's limit for the day. */
  | 'rate-limited'
  /** Held by the hosted sign-up until the rider's address is confirmed (#3983). */
  | 'unconfirmed'
  | 'unavailable';

/** A published segment as the instance lists it. */
export interface InstanceSegment {
  readonly segmentId: string;
  readonly name: string;
  readonly sport: 'ride' | 'run';
  readonly distanceMetres: number;
  readonly yours: boolean;
}

/** Whether one of this device's segments is on the instance. */
export type SegmentStanding =
  /**
   * Not asked: the segment is not offered to the instance, for this reason.
   * `held` when this device published it, or shared efforts on it, before it
   * was withheld — known from this device's own record ({@link HELD_STORAGE_KEY}),
   * never from asking — so the rider can still take it off.
   */
  | { readonly kind: 'withheld'; readonly refusal: string; readonly held?: HeldSegment }
  | { readonly kind: 'published'; readonly segmentId: string; readonly yours: boolean }
  | { readonly kind: 'not-published'; readonly segmentId: string }
  | { readonly kind: 'unavailable' };

/** What sharing or withdrawing came to, ride by ride. */
export interface ShareOutcome {
  /** Rides whose efforts the instance took. */
  readonly rides: number;
  /** Rides not synced yet: the device does not know their file's hash. */
  readonly notSynced: number;
  /** Rides the instance did not take, or could not be asked about. */
  readonly failed: number;
  /**
   * #3983: the instance held at least one of {@link failed} because the
   * rider's address is not confirmed (`account_unconfirmed`).
   */
  readonly unconfirmed?: true;
  /**
   * #4473: a withdrawal could not read the instance's list of the rider's
   * shared efforts, so only the rides this device knows were sent.
   */
  readonly unlisted?: true;
  /**
   * #4473: rides the instance listed beyond the most one withdrawal takes off
   * ({@link MAXIMUM_LISTED_RIDES}): not asked about, so still offered to
   * withdraw again.
   */
  readonly remaining?: number;
}

/** What the segment screens may ask of the instance. */
export interface LeaderboardPort {
  /** Whether to show any of it — from this device's storage, sending nothing. */
  offered(): boolean;
  /** The instance's host, for the sentence that says whose board it is. */
  instanceName(): string | undefined;
  /** Why this segment may not be published, in a sentence, or `undefined` when it may. */
  publishRefusal(segment: SegmentRecord): Promise<string | undefined>;
  /**
   * Whether this device's segment is on the instance, by its definition's
   * digest — asked only of a segment {@link publishRefusal} would offer, or
   * one that came from the instance: the digest of a segment the client
   * refuses to send is a fingerprint of it, and is not sent either.
   */
  standing(segment: SegmentRecord): Promise<SegmentStanding>;
  /** `unconfirmed`: held by the hosted sign-up until the rider's address is confirmed (#3983). */
  /**
   * `hidden` (#4448): the instance holds this exact segment already, from a
   * rider it hides from this one, so it was not published and is not shown
   * to them — said, rather than reported as published.
   */
  publish(
    segment: SegmentRecord,
  ): Promise<'published' | 'hidden' | 'refused' | 'unconfirmed' | 'unavailable'>;
  /** Withdraw a segment the rider published, with every effort anybody shared on it. */
  withdrawSegment(segmentId: string): Promise<boolean>;
  board(
    segmentId: string,
    scope: BoardScope,
    period: BoardPeriod,
  ): Promise<InstanceBoard | undefined>;
  /** Flag another rider's effort on a segment the rider has an effort of their own on (#69). */
  flagEffort(segmentId: string, effortId: string, reason: EffortFlagReason): Promise<FlagOutcome>;
  /** Flag the segment as hazardous (#69): nothing on it is ranked any more, for anybody. */
  flagHazard(segmentId: string, reason: HazardReason): Promise<FlagOutcome>;
  /** Share the rider's efforts on a published segment, ride by ride. */
  share(segment: SegmentRecord, efforts: readonly SegmentEffortRecord[]): Promise<ShareOutcome>;
  /** Take them off this segment's board again; the rides' visibility is left as it is. */
  withdraw(segment: SegmentRecord, efforts: readonly SegmentEffortRecord[]): Promise<ShareOutcome>;
  /** The segments published on the instance, newest first, or `undefined` when it could not be asked. */
  listSegments(): Promise<readonly InstanceSegment[] | undefined>;
  /** Add one to this device, to match its rides against. */
  addSegment(segmentId: string): Promise<'added' | 'already' | 'unavailable'>;
  /**
   * Take off the instance what the rider's privacy zones, as they are NOW,
   * cover (#4283, ADR 0004 C): run after every sync ({@link ZoneSweep}).
   * `undefined` when the instance could not be asked.
   */
  sweepZones(): Promise<ZoneSweep | undefined>;
}

/**
 * What one sweep against the rider's privacy zones took off the instance
 * (#4283). ADR 0004 C: a zone created or enlarged re-emits every item already
 * synced that it now covers, so a segment published, or an effort shared,
 * before the zone existed does not stay where every rider can see it.
 *
 * **Whose is asked of the instance, never of this device's record**: a
 * segment is the rider's when the instance lists it `yours`, so the sweep
 * reaches what another of the rider's devices published. It runs against the
 * zones THIS device holds, which are never restored from the instance: a
 * device the zone was not made on, or one erased since, sweeps nothing for it.
 */
export interface ZoneSweep {
  /** The rider's own published segments with a path in a zone: withdrawn, with every effort on them. */
  readonly withdrawnSegments: number;
  /** Rides whose efforts on another rider's segment with a path in a zone were taken off it. */
  readonly withdrawnRides: number;
  /**
   * Calls the instance did not take, and what could not be checked — a list
   * cut off at its bound, or one that could not be read (#4471): the next
   * sync sweeps again.
   */
  readonly failed: number;
}

/**
 * The most pages of the instance's segment list one sweep reads: 200 a page,
 * so 10,000 segments. An instance that answers a cursor for ever is not
 * followed for ever, and what lies past the bound counts as not checked (#4471).
 */
export const MAXIMUM_SWEEP_PAGES = 50;

/** The device's own store, as far as this port needs it. */
export interface LeaderboardStore {
  listPrivacyZones(owner: AthleteId): Promise<PrivacyZoneRecord[]>;
  listSyncBase(owner: AthleteId): Promise<SyncBaseRecord[]>;
  getActivity(
    owner: AthleteId,
    id: ActivityId,
  ): Promise<{ readonly visibility: Visibility } | undefined>;
  setActivityVisibility(owner: AthleteId, id: ActivityId, visibility: Visibility): Promise<boolean>;
  getSegment(owner: AthleteId, id: SegmentId): Promise<SegmentRecord | undefined>;
  putSegment(record: SegmentRecord): Promise<SegmentId>;
}

export interface LeaderboardPortDependencies extends SealingDependencies {
  readonly store: () => LeaderboardStore;
  readonly athleteId: AthleteId;
  readonly sha256?: Sha256;
}

/** A segment this device published, or shared efforts on, on the instance it is signed in to. */
export interface HeldSegment {
  /** Its identifier there: the digest it was published under. */
  readonly segmentId: string;
  /** This device published it, so may withdraw it. */
  readonly yours: boolean;
  /** This device shared efforts on it, so may take them off. */
  readonly shared: boolean;
}

/**
 * Where this device records which of its segments it published, or shared
 * efforts on, and under which identifier — for the instance it is signed in
 * to, by its address, AND the account there, so another account on the same
 * instance is never offered this one's buttons. Only identifiers: no name, no
 * path. Written when this device publishes or shares, and whenever the
 * instance answers that a segment is this rider's or ranks their effort on
 * it — so a disconnect and a sign-in again lose nothing for good. Forgotten
 * on a disconnect and an erase, with the rest of what names the instance
 * (`instance-port.ts` §`INSTANCE_AGREEMENT_STORAGE_KEYS`).
 */
export const HELD_STORAGE_KEY = INSTANCE_AGREEMENT_STORAGE_KEYS[4];

type HeldRecord = Readonly<Record<string, HeldSegment>>;

/** Whose record it is: the instance's address and the account there. */
interface HeldOwner {
  readonly origin: string;
  readonly athlete: string;
}

/** This device's record for `owner`, or none: anything else is read as none. */
function readHeld(storage: InstanceStorage, owner: HeldOwner): HeldRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage.getItem(HELD_STORAGE_KEY) ?? 'null');
  } catch {
    return {};
  }
  if (
    !isRecord(parsed) ||
    parsed.origin !== owner.origin ||
    parsed.athlete !== owner.athlete ||
    !isRecord(parsed.segments)
  ) {
    return {};
  }
  const held: Record<string, HeldSegment> = {};
  for (const [local, value] of Object.entries(parsed.segments)) {
    if (
      isRecord(value) &&
      typeof value.segmentId === 'string' &&
      PUBLISHED_SEGMENT_ID.test(value.segmentId) &&
      typeof value.yours === 'boolean' &&
      typeof value.shared === 'boolean'
    ) {
      held[local] = { segmentId: value.segmentId, yours: value.yours, shared: value.shared };
    }
  }
  return held;
}

/** What a rider is told when a segment is not offered for publishing. */
export const NOT_PUBLIC_REFUSAL =
  'This segment is private on this device, so it is not offered to your instance.';
export const IN_A_ZONE_REFUSAL =
  'Part of this segment is in one of your privacy zones, so it is not offered to your instance.';
export const FROM_THE_INSTANCE_REFUSAL =
  'This segment came from your instance, so it is already there.';

/** The mean Earth radius, in metres, for the flat neighbourhood of one zone. */
const EARTH_RADIUS_METRES = 6_371_008.8;

/**
 * Whether the straight line from `a` to `b` comes within `zone`: its closest
 * point to the zone's centre, on a plane laid flat around that centre. Flat
 * is close enough across one zone and one gap in a recording.
 */
function lineEntersZone(
  a: GeographicPosition,
  b: GeographicPosition,
  zone: PrivacyCircle,
): boolean {
  const radians = Math.PI / 180;
  const across = Math.cos(zone.centre.latitude * radians);
  const east = (position: GeographicPosition): number => {
    let degrees = position.longitude - zone.centre.longitude;
    if (degrees > 180) degrees -= 360;
    if (degrees < -180) degrees += 360;
    return degrees * radians * EARTH_RADIUS_METRES * across;
  };
  const north = (position: GeographicPosition): number =>
    (position.latitude - zone.centre.latitude) * radians * EARTH_RADIUS_METRES;
  const [ax, ay, bx, by] = [east(a), north(a), east(b), north(b)];
  const [dx, dy] = [bx - ax, by - ay];
  const length = dx * dx + dy * dy;
  const along = length === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length));
  return Math.hypot(ax + along * dx, ay + along * dy) <= zone.radius;
}

/**
 * Whether any part of `path` lies inside any of `zones` — every point, and
 * every line between two neighbouring points, not only the two ends: a
 * published path is served to every rider on the instance, and a renderer
 * draws those lines, so a segment that passes THROUGH a zone would publish
 * where it went inside (ADR 0004 C). The lines matter where a recording has a
 * gap, or a zone is small: two points either side of a zone, both outside it.
 */
export function pathEntersPrivacyZone(
  path: readonly GeographicPosition[],
  zones: readonly PrivacyCircle[],
): boolean {
  return zones.some(
    (zone) =>
      path.some((position) => distanceBetween(zone.centre, position) <= zone.radius) ||
      path.some((position, index) => index > 0 && lineEntersZone(path[index - 1]!, position, zone)),
  );
}

/**
 * Why `segment` may not be published, or `undefined` when it may. Pure: the
 * zones are the rider's as they are now.
 */
export function publishRefusal(
  segment: SegmentRecord,
  zones: readonly PrivacyZoneRecord[],
  publishedId: string,
): string | undefined {
  if (segment.id === publishedId) return FROM_THE_INSTANCE_REFUSAL;
  if (segment.visibility !== 'public') return NOT_PUBLIC_REFUSAL;
  if (pathEntersPrivacyZone(segment.geometry, zones)) return IN_A_ZONE_REFUSAL;
  return undefined;
}

/**
 * A digest of the zone set as the sweep checks against it: each zone's centre
 * and radius, in an order that does not depend on how the store listed them
 * (#4470). It keys the sweep's remembered answers, so no coordinate is a key,
 * and any change to a zone, one added or one removed, is a different key.
 */
async function zoneSetKey(zones: readonly PrivacyZoneRecord[], sha256: Sha256): Promise<string> {
  const canonical = zones
    .map((zone) => JSON.stringify([zone.centre.latitude, zone.centre.longitude, zone.radius]))
    .sort()
    .join('\n');
  return toHex(await sha256(utf8Encode(canonical)));
}

const SCOPES: readonly BoardScope[] = ['instance', 'personal'];
const VISIBILITIES: readonly Visibility[] = ['private', 'followers', 'public'];
const PERIODS: readonly BoardPeriod[] = ['all-time', 'last-90-days', 'last-30-days'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** A board's body, or `undefined` when it is not one. */
export function parseBoard(body: unknown): InstanceBoard | undefined {
  if (!isRecord(body)) return undefined;
  const { scope, period, rows, rankedBy, hazardous } = body;
  if (!SCOPES.includes(scope as BoardScope) || !PERIODS.includes(period as BoardPeriod)) {
    return undefined;
  }
  if (rankedBy !== 'elapsed' || typeof hazardous !== 'boolean') return undefined;
  if (!Array.isArray(rows) || rows.length > MAXIMUM_BOARD_ROWS) return undefined;
  const parsed: BoardRow[] = [];
  let place = 0;
  for (const row of rows as unknown[]) {
    if (
      !isRecord(row) ||
      Object.keys(row).sort().join() !== 'effortId,elapsedSeconds,excluded,rank,rider,yours'
    ) {
      return undefined;
    }
    const { rank, rider, yours, elapsedSeconds, effortId, excluded } = row;
    if (typeof rider !== 'string' || typeof yours !== 'boolean') return undefined;
    if (typeof effortId !== 'string' || !/^[0-9a-f]{32}$/.test(effortId)) return undefined;
    // Not counted is the rider's own only, says why, and holds no rank; every
    // counted row holds the next one.
    if (excluded !== null) {
      if (typeof excluded !== 'string' || !yours || rank !== null) return undefined;
    } else {
      place += 1;
      if (rank !== place) return undefined;
    }
    const name = checkDisplayName(rider);
    if (!name.ok) return undefined;
    if (
      typeof elapsedSeconds !== 'number' ||
      !Number.isFinite(elapsedSeconds) ||
      elapsedSeconds <= 0
    ) {
      return undefined;
    }
    parsed.push({
      rank: excluded === null ? place : null,
      rider: name.name,
      yours,
      elapsedSeconds,
      effortId,
      excluded,
    });
  }
  return { scope: scope as BoardScope, period: period as BoardPeriod, hazardous, rows: parsed };
}

/** A list page's segments, or `undefined` when it is not one. */
export function parseSegmentList(body: unknown): InstanceSegment[] | undefined {
  if (!isRecord(body) || !Array.isArray(body.items)) return undefined;
  const segments: InstanceSegment[] = [];
  for (const item of body.items as unknown[]) {
    if (!isRecord(item)) return undefined;
    const { segmentId, name, sport, distanceMetres, yours } = item;
    if (typeof segmentId !== 'string' || !PUBLISHED_SEGMENT_ID.test(segmentId)) return undefined;
    if (typeof name !== 'string' || (sport !== 'ride' && sport !== 'run')) return undefined;
    if (typeof distanceMetres !== 'number' || !Number.isFinite(distanceMetres)) return undefined;
    if (typeof yours !== 'boolean') return undefined;
    segments.push({ segmentId, name, sport, distanceMetres, yours });
  }
  return segments;
}

/** A flag's answer as what it came to. */
function flagOutcome(answer: { status: number; body: unknown } | undefined): FlagOutcome {
  if (answer === undefined) return 'unavailable';
  if (answer.status === 429) return 'rate-limited';
  if (isAccountUnconfirmed(answer)) return 'unconfirmed';
  if (answer.status !== 200) return answer.status >= 500 ? 'unavailable' : 'refused';
  return isRecord(answer.body) && answer.body.flagged === true ? 'flagged' : 'already';
}

/** The production {@link LeaderboardPort}: `late-ports.ts` builds it, and nothing else in the client. */
export function createLeaderboardPort(dependencies: LeaderboardPortDependencies): LeaderboardPort {
  const session = heldSealedSession(dependencies);
  const sha256 = dependencies.sha256 ?? webCryptoSha256;
  const { athleteId } = dependencies;
  const now = dependencies.now ?? (() => Date.now());

  const idOf = (segment: SegmentRecord): Promise<string> =>
    publishedSegmentId(publishedDefinitionOf(segment), sha256);

  /** A sealed call's answer, or `undefined` when the instance could not be asked. */
  async function call(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: Readonly<Record<string, unknown>>,
    query?: Readonly<Record<string, string>>,
  ): Promise<{ status: number; body: unknown; sealed?: boolean } | undefined> {
    try {
      const held = await session();
      if (held.kind === 'closed') return undefined;
      // The query goes as a structured query: a sealed call takes a plain path
      // and encodes its query itself, after the path is checked (`sync.ts`).
      return await held.sealed.call(method, path, {
        token: held.token,
        ...(body === undefined ? {} : { body }),
        ...(query === undefined ? {} : { query }),
      });
    } catch {
      return undefined;
    }
  }

  /** Each ride's synced file, by its activity id, from the sync base. */
  async function contents(): Promise<Map<string, string>> {
    const base = await dependencies.store().listSyncBase(athleteId);
    return new Map(
      base
        .filter((row) => row.kind === 'activity' && row.activityId !== null)
        .map((row) => [row.activityId as string, row.key]),
    );
  }

  /**
   * The efforts grouped by their ride, excluded ones left out — and, to
   * share, drafted ones too: #2451, ADR 0066 D-5.2, a drafted effort is not
   * offered to an instance's board. A ride whose every effort here was
   * drafted is not sent at all, so it is not made public for nothing.
   */
  function byRide(
    efforts: readonly SegmentEffortRecord[],
    kind: 'share' | 'withdraw',
  ): Map<ActivityId, SegmentEffortRecord[]> {
    const rides = new Map<ActivityId, SegmentEffortRecord[]>();
    for (const effort of efforts) {
      if (effort.visibility === 'excluded') continue;
      if (kind === 'share' && effort.drafted === true) continue;
      rides.set(effort.activityId, [...(rides.get(effort.activityId) ?? []), effort]);
    }
    return rides;
  }

  /** The instance and the account this device is signed in to, or none. */
  const owner = (): HeldOwner | undefined => {
    const account = readInstanceAccount(dependencies.storage);
    return account === undefined
      ? undefined
      : { origin: account.origin, athlete: account.instanceAthleteId };
  };

  /**
   * Which of this device's segments each identifier the instance was asked
   * about belongs to, for this run of the app: a board names a segment only
   * by its identifier.
   */
  const asked = new Map<string, string>();

  /** What this device recorded of `segment` on the instance and account it is signed in to. */
  function heldOf(segment: SegmentRecord): HeldSegment | undefined {
    const who = owner();
    return who === undefined ? undefined : readHeld(dependencies.storage, who)[segment.id];
  }

  /** Rewrite this device's record for the instance and account it is signed in to. */
  function rewriteHeld(rewrite: (all: Record<string, HeldSegment>) => void): void {
    const who = owner();
    if (who === undefined) return;
    const all: Record<string, HeldSegment> = { ...readHeld(dependencies.storage, who) };
    rewrite(all);
    for (const [key, held] of Object.entries(all)) {
      if (!held.yours && !held.shared) delete all[key];
    }
    dependencies.storage.setItem(
      HELD_STORAGE_KEY,
      JSON.stringify({ origin: who.origin, athlete: who.athlete, segments: all }),
    );
  }

  /** Forget every segment this device recorded under `segmentId`: nothing of it is left there. */
  function forgetHeld(segmentId: string): void {
    rewriteHeld((all) => {
      for (const [key, held] of Object.entries(all)) {
        if (held.segmentId === segmentId) delete all[key];
      }
    });
  }

  /** Record what this device now holds of one of its segments on the instance. */
  function hold(
    local: string,
    change: (was: HeldSegment | undefined) => HeldSegment | undefined,
  ): void {
    rewriteHeld((all) => {
      const next = change(all[local]);
      if (next === undefined) delete all[local];
      else all[local] = next;
    });
  }

  /** One instance call, as whether it was taken — or held (#3983). */
  const took = async (
    path: string,
    body: Readonly<Record<string, unknown>>,
  ): Promise<boolean | 'unconfirmed'> => {
    const answer = await call('POST', path, body);
    if (isAccountUnconfirmed(answer)) return 'unconfirmed';
    return answer?.status === 200;
  };

  /**
   * Share one ride's efforts: the ride is made `public` here first, so no
   * effort is ever ranked from a ride this device has not made public, then
   * on the instance, then its efforts sent. When either instance call fails
   * the ride is put back as it was, here and there — on the instance to what
   * the instance itself answered it had been, which need not be what this
   * device had: a share that did not happen changes nothing.
   */
  async function shareRide(
    activity: ActivityId,
    file: string,
    segmentId: string,
    efforts: readonly SegmentEffortRecord[],
    zoned: boolean,
  ): Promise<boolean | 'unconfirmed'> {
    const store = dependencies.store();
    const before = (await store.getActivity(athleteId, activity))?.visibility;
    if (before === undefined) return false;
    if (!(await store.setActivityVisibility(athleteId, activity, 'public'))) return false;
    const visibilityPath = `/v1/sync/records/${file}/visibility`;
    const made = await call('POST', visibilityPath, { visibility: 'public' });
    const madePublic = made?.status === 200;
    let held = isAccountUnconfirmed(made);
    // What the instance had: its own answer. One it did not give is taken as
    // `private`, the default — putting back too little never ranks anything.
    const previous =
      isRecord(made?.body) && VISIBILITIES.includes(made.body.previous as Visibility)
        ? (made.body.previous as Visibility)
        : 'private';
    if (madePublic) {
      const sent = await took(`/v1/segments/${segmentId}/efforts/${file}`, {
        efforts: efforts.map((effort) => ({
          startedAt: Math.round(effort.startedAt),
          elapsedSeconds: effort.elapsed,
          visibility: zoned ? 'private-match' : effort.visibility,
        })),
      });
      if (sent === true) return true;
      held = sent === 'unconfirmed';
    }
    if (madePublic && previous !== 'public') await took(visibilityPath, { visibility: previous });
    if (before !== 'public') await store.setActivityVisibility(athleteId, activity, before);
    return held ? 'unconfirmed' : false;
  }

  /**
   * #4473: the files of the rides the instance says this rider shared efforts
   * from on `segmentId` — the rider's own list, which does not depend on
   * whether the segment is one they may still see, nor on what this device
   * remembers — or `undefined` when it could not be read. An instance older
   * than the list answers `404`, sealed: it lists nothing, and this device's
   * own record is all there is to go by, as before the list. A not-found answer
   * that did not come sealed from the instance says nothing about the list.
   */
  async function sharedFrom(segmentId: string): Promise<Set<string> | undefined> {
    const answer = await call('GET', '/v1/segment-efforts', undefined, { segmentId });
    if (answer?.status === 404 && answer.sealed === true) return new Set();
    if (answer?.status !== 200 || !isRecord(answer.body) || !Array.isArray(answer.body.items)) {
      return undefined;
    }
    const files = new Set<string>();
    for (const item of answer.body.items as unknown[]) {
      if (isRecord(item) && item.segmentId === segmentId && typeof item.content === 'string') {
        // Only a SHA-256: it goes into a path.
        if (/^[0-9a-f]{64}$/.test(item.content)) files.add(item.content);
      }
    }
    return files;
  }

  async function sendRides(
    segment: SegmentRecord,
    efforts: readonly SegmentEffortRecord[],
    kind: 'share' | 'withdraw',
  ): Promise<ShareOutcome> {
    // Taking efforts off a segment this device shared on goes by the identifier
    // they were shared under, which this device recorded.
    const segmentId =
      (kind === 'withdraw' ? heldOf(segment)?.segmentId : undefined) ?? (await idOf(segment));
    const content = await contents();
    // ADR 0004 C: an effort whose span intersects a zone is not published.
    // Its span is this segment's path, so a path that enters one of the
    // rider's zones keeps every effort on it to the rider's own board.
    const zoned =
      kind === 'share' &&
      pathEntersPrivacyZone(
        segment.geometry,
        await dependencies.store().listPrivacyZones(athleteId),
      );
    let rides = 0;
    let notSynced = 0;
    let failed = 0;
    let unconfirmed = false;
    // #4473: withdrawing also takes off every ride the instance lists for
    // this segment, so it reaches the efforts this device holds no record of.
    const listed = kind === 'withdraw' ? await sharedFrom(segmentId) : undefined;
    const unlisted = kind === 'withdraw' && listed === undefined;
    for (const [activity, mine] of byRide(efforts, kind)) {
      const file = content.get(activity);
      if (file === undefined) {
        notSynced += 1;
        continue;
      }
      listed?.delete(file);
      // #4020: the hosted sign-up holds every ride alike until the address is
      // confirmed, so after the first hold the rest are not tried: no ride's
      // visibility is flipped and put back for a refusal already known.
      if (unconfirmed) {
        failed += 1;
        continue;
      }
      // Withdrawing takes this segment's efforts off and nothing else: the
      // ride's visibility is the rider's, and its efforts on other segments
      // stay ranked.
      const sent =
        kind === 'share'
          ? await shareRide(activity, file, segmentId, mine, zoned)
          : await took(`/v1/segments/${segmentId}/efforts/${file}`, { efforts: [] });
      if (sent === true) {
        rides += 1;
      } else {
        failed += 1;
        unconfirmed ||= sent === 'unconfirmed';
      }
    }
    let asked = 0;
    let remaining = 0;
    for (const file of listed ?? []) {
      if (asked >= MAXIMUM_LISTED_RIDES) {
        remaining += 1;
        continue;
      }
      asked += 1;
      const sent = unconfirmed
        ? false
        : await took(`/v1/segments/${segmentId}/efforts/${file}`, { efforts: [] });
      if (sent === true) {
        rides += 1;
      } else {
        failed += 1;
        unconfirmed ||= sent === 'unconfirmed';
      }
    }
    if (kind === 'share' && rides > 0) {
      hold(segment.id, (was) => ({ segmentId, yours: was?.yours ?? false, shared: true }));
    }
    if (kind === 'withdraw' && failed === 0 && !unlisted && remaining === 0) {
      hold(segment.id, (was) => (was === undefined ? undefined : { ...was, shared: false }));
    }
    if (unlisted || remaining > 0) {
      return {
        rides,
        notSynced,
        failed,
        ...(unconfirmed ? { unconfirmed: true as const } : {}),
        ...(unlisted ? { unlisted: true as const } : {}),
        ...(remaining > 0 ? { remaining } : {}),
      };
    }
    return unconfirmed ? { rides, notSynced, failed, unconfirmed } : { rides, notSynced, failed };
  }

  /**
   * Every segment the instance lists, page by page, or `undefined` when it
   * could not be asked. `complete` is `false` when the list was cut off at
   * {@link MAXIMUM_SWEEP_PAGES}: what lies past it was not listed, so it is
   * not checked, never clear (#4471).
   */
  async function everyListed(): Promise<
    { readonly segments: InstanceSegment[]; readonly complete: boolean } | undefined
  > {
    const segments: InstanceSegment[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAXIMUM_SWEEP_PAGES; page += 1) {
      const answer = await call('GET', '/v1/segments', undefined, {
        limit: '200',
        ...(cursor === undefined ? {} : { cursor }),
      });
      const items = answer?.status === 200 ? parseSegmentList(answer.body) : undefined;
      if (items === undefined || !isRecord(answer?.body)) return undefined;
      segments.push(...items);
      const { next } = answer.body;
      if (typeof next !== 'string') return { segments, complete: true };
      cursor = next;
    }
    return { segments, complete: false };
  }

  /**
   * #4471: the rides this rider shared efforts from, segment by segment, as
   * the instance lists them (`GET /v1/segment-efforts`, the caller's own and
   * nobody else's, #4473) — whatever board each ranks on, and however far
   * down: no board is read. `ranked` holds the rides with at least one
   * effort on the segment that is not `private-match` — `public`, or a
   * visibility this device does not know, which may be shown on some board; `kept` says whether something of the
   * rider's may stay on it: a ride whose every effort there is
   * `private-match`, on the rider's own board alone, or a malformed item that
   * named the segment.
   *
   * A malformed item is skipped and counted in `malformed`, and the rest are
   * acted on: what the sweep sends from this list is only withdrawals, which
   * take the rider's efforts off and never put one on, so a well-formed item
   * beside a malformed one is no less the rider's to withdraw. Nothing of a
   * malformed item goes into a path.
   *
   * `undefined` when the list could not be read, or is not one: an instance
   * older than the list (`404`, sealed) cannot be swept for it either.
   */
  async function everySharedEffort(): Promise<
    | {
        readonly shared: Map<string, { readonly ranked: Set<string>; kept: boolean }>;
        readonly malformed: number;
      }
    | undefined
  > {
    const answer = await call('GET', '/v1/segment-efforts');
    if (answer?.status !== 200 || !isRecord(answer.body) || !Array.isArray(answer.body.items)) {
      return undefined;
    }
    const rides = new Map<string, Map<string, boolean>>();
    // Segments a malformed item named: whatever it was, it may still be there.
    const unsure = new Set<string>();
    let malformed = 0;
    for (const item of answer.body.items as unknown[]) {
      if (!isRecord(item)) {
        malformed += 1;
        continue;
      }
      const { segmentId, content, visibility } = item;
      if (typeof segmentId !== 'string' || !PUBLISHED_SEGMENT_ID.test(segmentId)) {
        malformed += 1;
        continue;
      }
      // Only a SHA-256: it goes into a path.
      if (typeof content !== 'string' || !/^[0-9a-f]{64}$/.test(content)) {
        malformed += 1;
        unsure.add(segmentId);
        continue;
      }
      const onSegment = rides.get(segmentId) ?? new Map<string, boolean>();
      rides.set(segmentId, onSegment);
      // Ranked when ANY of the ride's efforts there is not `private-match`, in
      // whatever order they are listed: the ride is then taken off whole, its
      // `private-match` efforts there with it. A visibility this device does
      // not know may be shown on some board, so it counts as ranked: a
      // withdrawal only takes the rider's own efforts off.
      onSegment.set(content, onSegment.get(content) === true || visibility !== 'private-match');
    }
    const shared = new Map<string, { readonly ranked: Set<string>; kept: boolean }>();
    for (const [segmentId, onSegment] of rides) {
      const ranked = new Set(
        [...onSegment].filter(([, isPublic]) => isPublic).map(([file]) => file),
      );
      shared.set(segmentId, {
        ranked,
        kept: ranked.size < onSegment.size || unsure.has(segmentId),
      });
    }
    return { shared, malformed };
  }

  /**
   * The path the instance serves for `segmentId`, or `undefined` when it served
   * none, or one that is not the definition `segmentId` names. The sweep acts
   * on the answer — a withdrawal, or none — so, as {@link addSegment} does, it
   * takes no other path under this id.
   */
  async function servedPath(segmentId: string): Promise<GeographicPosition[] | undefined> {
    const answer = await call('GET', `/v1/segments/${segmentId}`);
    if (answer?.status !== 200 || !isRecord(answer.body)) return undefined;
    const parsed = parsePublishedDefinition(answer.body.definition);
    if (!parsed.ok) return undefined;
    return pathNamedBy(parsed.definition, segmentId);
  }

  /** The path of `definition`, or `undefined` when it is not the definition `segmentId` names. */
  async function pathNamedBy(
    definition: PublishedSegmentDefinition,
    segmentId: string,
  ): Promise<GeographicPosition[] | undefined> {
    if ((await publishedSegmentId(definition, sha256)) !== segmentId) return undefined;
    return definition.geometry.map(([latitude, longitude]) =>
      geographicPosition(latitude as DegreesLatitude, longitude as DegreesLongitude),
    );
  }

  /**
   * #4471: the path of this device's own copy of `segmentId`, for when the
   * instance serves none to this rider — one it added from the instance (kept
   * under that id) or one it published (kept under its own id, which its
   * record names). Held to the id as a served path is: a copy whose definition
   * is not the one `segmentId` names is not used. `undefined` when it holds none.
   */
  async function devicePath(segmentId: string): Promise<GeographicPosition[] | undefined> {
    const who = owner();
    const published =
      who === undefined
        ? []
        : Object.entries(readHeld(dependencies.storage, who))
            .filter(([, held]) => held.segmentId === segmentId)
            .map(([local]) => local);
    const store = dependencies.store();
    for (const local of [segmentId, ...published]) {
      const copy = await store.getSegment(athleteId, asSegmentId(local));
      if (copy === undefined) continue;
      const path = await pathNamedBy(publishedDefinitionOf(copy), segmentId);
      if (path !== undefined) return path;
    }
    return undefined;
  }

  /**
   * #4470: each segment's zone answer — whether its served path enters one of
   * the zones — by its id, for the one zone set it was answered against. A
   * segment's id is the digest of its definition, path included, so the answer
   * cannot go stale while the zones stay as they were; a change to the zones
   * starts an empty map, and every segment is checked again. Kept for the
   * port's life (`late-ports.ts` builds it once), never written anywhere: what
   * a sync that changed nothing asks no longer grows with the instance.
   * Keyed by {@link zoneSetKey}, a digest: no coordinate is in a key.
   */
  let zoneAnswers: { readonly zones: string; readonly answers: Map<string, boolean> } = {
    zones: '',
    answers: new Map(),
  };

  /**
   * The answers for `zones`, the same map while the zone set is unchanged. A
   * sweep holds the map it began with, so one still running against an older
   * zone set never writes into the new one.
   */
  async function answersFor(zones: readonly PrivacyZoneRecord[]): Promise<Map<string, boolean>> {
    const key = await zoneSetKey(zones, sha256);
    if (zoneAnswers.zones !== key) zoneAnswers = { zones: key, answers: new Map() };
    return zoneAnswers.answers;
  }

  /**
   * Whether the path `segmentId` names enters one of `zones`: from `answers`
   * when it was checked against them before, else read and remembered — from
   * the instance, or from this device's own copy when the instance serves
   * none ({@link devicePath}). `undefined`, and nothing remembered, when
   * neither holds a path it names.
   */
  async function entersZones(
    segmentId: string,
    zones: readonly PrivacyZoneRecord[],
    answers: Map<string, boolean>,
  ): Promise<boolean | undefined> {
    const known = answers.get(segmentId);
    if (known !== undefined) return known;
    const path = (await servedPath(segmentId)) ?? (await devicePath(segmentId));
    if (path === undefined) return undefined;
    const enters = pathEntersPrivacyZone(path, zones);
    answers.set(segmentId, enters);
    return enters;
  }

  /**
   * {@link LeaderboardPort.sweepZones}. Two kinds of item, each by what the
   * instance answers:
   *
   * - **A segment the instance lists as the rider's** whose served path enters
   *   a zone is withdrawn, with every effort on it — what
   *   {@link LeaderboardPort.withdrawSegment} does from the button.
   * - **Another rider's segment the rider shared efforts on** (#4471, from the
   *   instance's own list of them, {@link everySharedEffort}), whose path
   *   enters a zone: every ride with an effort ranked on it (`public`) has its
   *   efforts on it taken off — every ride the instance names, so one this
   *   device never matched, or has not pulled, goes too. A ride whose every
   *   effort there is `private-match` is ranked on nobody's board: it is the
   *   rider's own history, and stays. No board is read, so an effort that
   *   ranks only on a 30- or 90-day board, or below a board's first
   *   {@link MAXIMUM_BOARD_ROWS} rows, is found like any other.
   *
   * A segment list cut off at its bound counts as one thing not checked, and
   * so does an efforts list that could not be read: neither is clear. Each
   * malformed item on an efforts list that could be read counts as one too.
   *
   * The path is asked once for each zone set ({@link entersZones}, #4470).
   *
   * It sends no point and no effort: only withdrawals, and reads.
   */
  async function sweepZones(): Promise<ZoneSweep | undefined> {
    const zones = await dependencies.store().listPrivacyZones(athleteId);
    // No zone covers anything: nothing to take off, and nothing is asked.
    if (zones.length === 0) return { withdrawnSegments: 0, withdrawnRides: 0, failed: 0 };
    const answers = await answersFor(zones);
    const listed = await everyListed();
    if (listed === undefined) return undefined;
    let withdrawnSegments = 0;
    let withdrawnRides = 0;
    // What lies past a list cut off at its bound was not checked.
    let failed = listed.complete ? 0 : 1;
    const yours = new Set<string>();
    for (const { segmentId } of listed.segments.filter((segment) => segment.yours)) {
      yours.add(segmentId);
      const enters = await entersZones(segmentId, zones, answers);
      if (enters === undefined) {
        failed += 1;
        continue;
      }
      if (!enters) continue;
      const status = (await call('DELETE', `/v1/segments/${segmentId}`))?.status;
      // Gone already (`404`) is gone: nothing of it is left to take off.
      if (status !== 204 && status !== 404) {
        failed += 1;
        continue;
      }
      withdrawnSegments += 1;
      forgetHeld(segmentId);
    }
    const listedEfforts = await everySharedEffort();
    if (listedEfforts === undefined) {
      return { withdrawnSegments, withdrawnRides, failed: failed + 1 };
    }
    const { shared, malformed } = listedEfforts;
    failed += malformed;
    let calls = 0;
    for (const [segmentId, { ranked, kept }] of shared) {
      // The rider's own: taken off above with the segment, when a zone covers it.
      if (yours.has(segmentId) || ranked.size === 0) continue;
      const enters = await entersZones(segmentId, zones, answers);
      if (enters === undefined) {
        failed += 1;
        continue;
      }
      if (!enters) continue;
      let taken = true;
      for (const file of ranked) {
        // #4473's bound on one run of withdrawals, counted in withdrawals the
        // instance took, and the bound on calls: the rest go at the next sync.
        let sent = false;
        if (withdrawnRides < MAXIMUM_LISTED_RIDES && calls < MAXIMUM_SWEEP_WITHDRAWAL_CALLS) {
          calls += 1;
          sent =
            (await took(`/v1/segments/${segmentId}/efforts/${file}`, { efforts: [] })) === true;
        }
        if (sent) {
          withdrawnRides += 1;
        } else {
          failed += 1;
          taken = false;
        }
      }
      // Nothing of the rider's is left on it: not offered to withdraw again.
      if (taken && !kept) {
        rewriteHeld((all) => {
          for (const [key, held] of Object.entries(all)) {
            if (held.segmentId === segmentId) all[key] = { ...held, shared: false };
          }
        });
      }
    }
    return { withdrawnSegments, withdrawnRides, failed };
  }

  return {
    offered: () => {
      const account = readInstanceAccount(dependencies.storage);
      if (account === undefined || heldInstanceSession(dependencies.storage) === undefined) {
        return false;
      }
      return sealedRouteGate(account, dependencies.loadedFrom).kind === 'open';
    },

    instanceName: () => {
      const account = readInstanceAccount(dependencies.storage);
      if (account === undefined) return undefined;
      try {
        return new URL(account.origin).host;
      } catch {
        return undefined;
      }
    },

    publishRefusal: async (segment) =>
      publishRefusal(
        segment,
        await dependencies.store().listPrivacyZones(athleteId),
        await idOf(segment),
      ),

    standing: async (segment) => {
      const segmentId = await idOf(segment);
      const refusal = publishRefusal(
        segment,
        await dependencies.store().listPrivacyZones(athleteId),
        segmentId,
      );
      // Asked only of a segment that is, or may be, on the instance. One this
      // device published or shared on before is answered from its own record,
      // so the rider can still take it off — and still nothing is asked.
      if (refusal !== undefined && refusal !== FROM_THE_INSTANCE_REFUSAL) {
        const held = heldOf(segment);
        return held === undefined
          ? { kind: 'withheld', refusal }
          : { kind: 'withheld', refusal, held };
      }
      const answer = await call('GET', `/v1/segments/${segmentId}`);
      if (answer === undefined) return { kind: 'unavailable' };
      if (answer.status === 404) return { kind: 'not-published', segmentId };
      if (answer.status !== 200 || !isRecord(answer.body)) return { kind: 'unavailable' };
      const yours = answer.body.yours === true;
      asked.set(segmentId, segment.id);
      // The instance says it is this rider's: recorded, so it stays
      // withdrawable once it is withheld, however this device lost its record.
      if (yours) {
        hold(segment.id, (was) => ({ segmentId, yours: true, shared: was?.shared ?? false }));
      }
      return { kind: 'published', segmentId, yours };
    },

    publish: async (segment) => {
      // The refusal is asked again here, not only by the screen: a guard that
      // lives only in a render is a guard whose absence is invisible.
      const zones = await dependencies.store().listPrivacyZones(athleteId);
      if (publishRefusal(segment, zones, await idOf(segment)) !== undefined) return 'refused';
      const segmentId = await idOf(segment);
      const answer = await call('POST', '/v1/segments', {
        segment: publishedDefinitionOf(segment),
      });
      if (answer === undefined) return 'unavailable';
      if (isAccountUnconfirmed(answer)) return 'unconfirmed';
      if (answer.status !== 200) return 'refused';
      // #4448: already there from a rider this one may not see. Not recorded:
      // it is not theirs to withdraw, and asking about it answers `not_found`.
      // An instance from before #4448 sends no `visible`, and is read as before.
      if (
        isRecord(answer.body) &&
        answer.body.published === false &&
        answer.body.visible === false
      ) {
        return 'hidden';
      }
      // Recorded, so it can still be withdrawn once it is withheld. Yours only
      // when this call published it, or an earlier one of this device's did.
      const fresh = isRecord(answer.body) && answer.body.published === true;
      hold(segment.id, (was) => ({
        segmentId,
        yours: fresh || was?.yours === true,
        shared: was?.shared ?? false,
      }));
      return 'published';
    },

    withdrawSegment: async (segmentId) => {
      if (!PUBLISHED_SEGMENT_ID.test(segmentId)) return false;
      const status = (await call('DELETE', `/v1/segments/${segmentId}`))?.status;
      const withdrawn = status === 204;
      // Gone, with every effort on it — or gone already (`404`): nothing of it
      // is left to take off, so it is not offered again.
      if (withdrawn || status === 404) forgetHeld(segmentId);
      return withdrawn;
    },

    board: async (segmentId, scope, period) => {
      if (!PUBLISHED_SEGMENT_ID.test(segmentId)) return undefined;
      const answer = await call('GET', `/v1/segments/${segmentId}/leaderboard`, undefined, {
        scope,
        period,
      });
      if (answer?.status !== 200) return undefined;
      const parsed = parseBoard(answer.body);
      // A board ranking an effort of this rider's: recorded as shared, so it
      // can still be taken off once the segment is withheld.
      const local = asked.get(segmentId);
      if (local !== undefined && parsed?.rows.some((row) => row.yours) === true) {
        hold(local, (was) => ({ segmentId, yours: was?.yours ?? false, shared: true }));
      }
      return parsed;
    },

    flagEffort: async (segmentId, effortId, reason) => {
      if (!PUBLISHED_SEGMENT_ID.test(segmentId) || !/^[0-9a-f]{32}$/.test(effortId)) {
        return 'refused';
      }
      return flagOutcome(
        await call('POST', `/v1/segments/${segmentId}/efforts/${effortId}/flag`, { reason }),
      );
    },

    flagHazard: async (segmentId, reason) => {
      if (!PUBLISHED_SEGMENT_ID.test(segmentId)) return 'refused';
      return flagOutcome(await call('POST', `/v1/segments/${segmentId}/hazard`, { reason }));
    },

    share: (segment, efforts) => sendRides(segment, efforts, 'share'),
    withdraw: (segment, efforts) => sendRides(segment, efforts, 'withdraw'),

    listSegments: async () => {
      const answer = await call('GET', '/v1/segments', undefined, { limit: '200' });
      if (answer?.status !== 200) return undefined;
      return parseSegmentList(answer.body);
    },

    addSegment: async (segmentId) => {
      if (!PUBLISHED_SEGMENT_ID.test(segmentId)) return 'unavailable';
      const store = dependencies.store();
      if ((await store.getSegment(athleteId, asSegmentId(segmentId))) !== undefined) {
        return 'already';
      }
      const answer = await call('GET', `/v1/segments/${segmentId}`);
      if (answer?.status !== 200 || !isRecord(answer.body)) return 'unavailable';
      const parsed = parsePublishedDefinition(answer.body.definition);
      // The definition must be the one its identifier names: an instance that
      // served another path under this id would have this device match the
      // rider's rides against a road they never chose.
      if (!parsed.ok || (await publishedSegmentId(parsed.definition, sha256)) !== segmentId) {
        return 'unavailable';
      }
      const segment = segmentFromPublished(parsed.definition, {
        id: segmentId,
        createdBy: athleteId,
        createdAt: Math.floor(now() / 1000),
      });
      await store.putSegment({ ...segment, id: asSegmentId(segmentId), createdBy: athleteId });
      return 'added';
    },

    sweepZones,
  };
}
