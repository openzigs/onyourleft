// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A `DetailPort` backed by plain objects, for tests and for the accessibility
 * suite.
 *
 * Not a mock of the store: it is the narrowest thing that satisfies the port,
 * so a test using it exercises the view's own reading and reducing rather than
 * a rehearsal of them. The tests that need the *real* store use the #28 harness
 * instead — `views/ActivityDetailView.test.tsx` does both and says why at each.
 *
 * ⚠️ **It counts its reads**, and that is the point rather than a convenience.
 * #50's fourth acceptance criterion is a read budget, and the only way to
 * assert a budget is to be able to say "this render issued exactly these
 * reads". {@link StubDetail.channelReads} is what
 * `detail/load.test.ts` and the view's tests assert on.
 */

import { act } from 'react';

import {
  kilometresPerHour,
  kilometresPerHourToMetresPerSecond,
  metres,
  seconds,
  unixSeconds,
} from '@onyourleft/domain';
import {
  activityId as toActivityId,
  DEFAULT_VISIBILITY,
  lapId,
  type ActivityId,
  type ActivityRecord,
  type AthleteId,
  type GroupRideFact,
  type LapRecord,
  type PrivacyZoneRecord,
  type RideWriteUpRecord,
  type RouteId,
  type RouteRecord,
  type Samples,
  type SideCameraReportRecord,
  type StreamChannel,
  type StreamSetSummary,
} from '@onyourleft/store';

import type { DetailPort, DetailStore } from './store-port';
import { memoryTrimKeys } from './trim-key-testing';

/** The channels a stub ride carries, as a partial map of full-resolution series. */
export type StubChannels = {
  readonly [C in StreamChannel]?: Samples<C>;
};

export interface StubRide {
  readonly activity: ActivityRecord;
  readonly channels: StubChannels;
  readonly laps: readonly LapRecord[];
  readonly sampleInterval?: number;
  /** #388: the side camera's report on this ride, or `'unreadable'` for a row that will not decode. */
  readonly sideCamera?: SideCameraReportRecord | 'unreadable';
  /** #805: the model's write-up saved with this ride, or `'unreadable'` for a row that will not decode. */
  readonly writeUp?: RideWriteUpRecord | 'unreadable';
  /** #793: the saved route the ride names in `routeId`, when it names one. */
  readonly route?: RouteRecord;
  /** #793: `'refuse'` makes the consent write answer `false` and change nothing. */
  readonly consentWrite?: 'refuse';
}

export interface StubDetail extends DetailPort {
  /** Every channel read, in order. The read budget, observable. */
  readonly channelReads: StreamChannel[];
  /** Every `getStreamSetSummary` call. One per view open, never per series. */
  readonly summaryReads: number[];
  /**
   * How many times the athlete's privacy zones were read.
   *
   * Counted since #63: the rider's own map is drawn from the untrimmed track
   * and reads no zones at all, so "did this render consult the zones" is the
   * observable that separates the owner's view from the shared preview.
   */
  readonly zoneReads: number[];
}

/**
 * A complete, ordinary activity record.
 *
 * Every field supplied, so a test that cares about one of them overrides just
 * that one and nothing is silently defaulted into a shape the store would
 * never produce.
 */
export function stubActivity(overrides: Partial<ActivityRecord> = {}): ActivityRecord {
  return {
    id: toActivityId('ride-1'),
    athleteId: 'athlete-a' as AthleteId,
    name: 'Tuesday morning',
    startedAt: unixSeconds(1_760_000_000),
    startedAtTimeZone: 'Europe/London',
    elapsedTime: seconds(3600),
    movingTime: seconds(3500),
    distance: metres(42_195),
    visibility: DEFAULT_VISIBILITY,
    hasPosition: false,
    mayBeRaced: false,
    createdAt: unixSeconds(1_760_003_600),
    ...overrides,
  };
}

/** One lap, for the lap table. */
export function stubLap(ordinal: number, overrides: Partial<LapRecord> = {}): LapRecord {
  return {
    id: lapId(`lap-${String(ordinal)}`),
    activityId: toActivityId('ride-1'),
    athleteId: 'athlete-a' as AthleteId,
    ordinal,
    startedAt: unixSeconds(1_760_000_000 + ordinal * 600),
    elapsedTime: seconds(600),
    movingTime: seconds(590),
    distance: metres(7000),
    ...overrides,
  };
}

/**
 * A port over one ride.
 *
 * `zones` are the athlete's, not the ride's — that is how the store holds them,
 * and it is what makes the shared view's answer change when a rider adds a zone
 * rather than when they edit a ride.
 */
export function stubDetail(
  owner: AthleteId,
  ride: StubRide,
  zones: readonly PrivacyZoneRecord[] = [],
): StubDetail {
  const channelReads: StreamChannel[] = [];
  const summaryReads: number[] = [];
  const zoneReads: number[] = [];
  const present = Object.keys(ride.channels) as StreamChannel[];
  const sampleCount = Math.max(0, ...present.map((channel) => ride.channels[channel]?.length ?? 0));

  const summary: StreamSetSummary | undefined =
    present.length === 0
      ? undefined
      : {
          activityId: ride.activity.id,
          athleteId: owner,
          startedAt: ride.activity.startedAt,
          sampleInterval: seconds(ride.sampleInterval ?? 1),
          sampleCount,
          channels: present,
          // A plausible packed size rather than a measured one: nothing in the
          // view does arithmetic on it, and inventing a measurement would be
          // the fixture claiming to know something it cannot.
          encodedBytes: sampleCount * present.length * 2,
        };

  // The consent is the one field the page writes, so the stub keeps it and a
  // re-read answers with what was written — a fresh read, not the object the
  // test built (docs/agents/quality-gate.md §5, "wrong harness").
  let mayBeRaced = ride.activity.mayBeRaced;
  // The routes "Make a route from this ride" saves (#2741), read back by
  // `getRoute` rather than echoed.
  const routes: RouteRecord[] = [];
  const store: DetailStore = {
    getActivity: (_owner: AthleteId, id: ActivityId) =>
      Promise.resolve(id === ride.activity.id ? { ...ride.activity, mayBeRaced } : undefined),
    setActivityMayBeRaced: (_owner: AthleteId, id: ActivityId, wanted: boolean) => {
      if (id !== ride.activity.id || ride.consentWrite === 'refuse') return Promise.resolve(false);
      mayBeRaced = wanted;
      return Promise.resolve(true);
    },
    getRoute: (_owner: AthleteId, id: RouteId) =>
      Promise.resolve(ride.route?.id === id ? ride.route : routes.find((route) => route.id === id)),
    putRoute: (record: RouteRecord) => {
      routes.push(record);
      return Promise.resolve(record.id);
    },
    getStreamSetSummary: (_owner: AthleteId, id: ActivityId) => {
      summaryReads.push(summaryReads.length);
      return Promise.resolve(id === ride.activity.id ? summary : undefined);
    },
    getStreamChannel: <C extends StreamChannel>(
      _owner: AthleteId,
      id: ActivityId,
      channel: C,
    ): Promise<Samples<C> | undefined> => {
      channelReads.push(channel);
      if (id !== ride.activity.id) {
        return Promise.resolve(undefined);
      }
      return Promise.resolve(ride.channels[channel]);
    },
    listLaps: (_owner: AthleteId, id: ActivityId) =>
      Promise.resolve(id === ride.activity.id ? [...ride.laps] : []),
    listPrivacyZones: () => {
      zoneReads.push(zoneReads.length);
      return Promise.resolve([...zones]);
    },
    // #4449: the trim key the shared view draws each zone's edge under.
    ...memoryTrimKeys(),
    getSideCameraReport: (_owner: AthleteId, id: ActivityId) => {
      if (id !== ride.activity.id || ride.sideCamera === undefined) {
        return Promise.resolve(undefined);
      }
      return ride.sideCamera === 'unreadable'
        ? Promise.reject(new Error('sideCameraReport.summary: must be a sentence'))
        : Promise.resolve(ride.sideCamera);
    },
    getRideWriteUp: (_owner: AthleteId, id: ActivityId) => {
      if (id !== ride.activity.id || ride.writeUp === undefined) {
        return Promise.resolve(undefined);
      }
      return ride.writeUp === 'unreadable'
        ? Promise.reject(new Error('rideWriteUp.text: must be text'))
        : Promise.resolve(ride.writeUp);
    },
  };

  return { athleteId: owner, store, channelReads, summaryReads, zoneReads };
}

/**
 * Two rides behind one port, each answering for its own id — a page moved from
 * one ride to the next. What belongs to the athlete rather than to a ride (the
 * routes, the privacy zones, the trim key) is `first`'s.
 */
export function stubTwoRides(first: StubDetail, second: StubDetail, secondId: string): StubDetail {
  const pick = (id: string) => (id === secondId ? second : first).store;
  return {
    ...first,
    store: {
      ...first.store,
      getActivity: (owner, id) => pick(id).getActivity(owner, id),
      setActivityMayBeRaced: (owner, id, wanted) =>
        pick(id).setActivityMayBeRaced(owner, id, wanted),
      getStreamSetSummary: (owner, id) => pick(id).getStreamSetSummary(owner, id),
      getStreamChannel: (owner, id, channel) => pick(id).getStreamChannel(owner, id, channel),
      listLaps: (owner, id) => pick(id).listLaps(owner, id),
      getSideCameraReport: (owner, id) => pick(id).getSideCameraReport(owner, id),
      getRideWriteUp: (owner, id) => pick(id).getRideWriteUp(owner, id),
    },
  };
}

/**
 * A stand-in for `IntersectionObserver`, which jsdom does not have — #2068.
 *
 * The ride page decodes a chart's channel only once its slot is in view
 * (`detail/visibility.ts`). With no observer at all every slot counts as seen,
 * so a test that asserts the budget installs this one and says which slots
 * have scrolled into view with {@link FakeIntersectionObservers.reveal}.
 */
export interface FakeIntersectionObservers {
  /** Every element a live observer is still watching, in the order it was observed. */
  observed(): readonly Element[];
  /**
   * Report each of `elements` to the observers that watch it, inside `act`:
   * as intersecting, unless `intersecting` is `false`.
   */
  reveal(elements: readonly Element[], intersecting?: boolean): Promise<void>;
  /** Put back whatever `globalThis.IntersectionObserver` was before. */
  restore(): void;
}

type ObserverGlobal = { IntersectionObserver?: unknown };

export function installFakeIntersectionObserver(): FakeIntersectionObservers {
  const live = new Set<FakeObserver>();
  class FakeObserver {
    readonly root = null;
    readonly rootMargin: string;
    readonly thresholds: readonly number[] = [0];
    readonly watched: Element[] = [];
    constructor(
      readonly callback: IntersectionObserverCallback,
      options: IntersectionObserverInit = {},
    ) {
      this.rootMargin = options.rootMargin ?? '0px';
      live.add(this);
    }
    observe(element: Element): void {
      if (!this.watched.includes(element)) this.watched.push(element);
    }
    unobserve(element: Element): void {
      const at = this.watched.indexOf(element);
      if (at >= 0) this.watched.splice(at, 1);
    }
    disconnect(): void {
      this.watched.length = 0;
      live.delete(this);
    }
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }
  const scope = globalThis as ObserverGlobal;
  const had = Object.prototype.hasOwnProperty.call(globalThis, 'IntersectionObserver');
  const before = scope.IntersectionObserver;
  scope.IntersectionObserver = FakeObserver;
  return {
    observed: () => [...live].flatMap((observer) => observer.watched),
    reveal: async (elements, intersecting = true) => {
      await act(async () => {
        for (const observer of [...live]) {
          const entries = elements
            .filter((element) => observer.watched.includes(element))
            .map(
              (target) =>
                ({
                  target,
                  isIntersecting: intersecting,
                  intersectionRatio: intersecting ? 1 : 0,
                }) as IntersectionObserverEntry,
            );
          if (entries.length > 0) {
            observer.callback(entries, observer as unknown as IntersectionObserver);
          }
        }
        await Promise.resolve();
      });
    },
    restore: () => {
      if (had) {
        scope.IntersectionObserver = before;
      } else {
        delete scope.IntersectionObserver;
      }
    },
  };
}

/**
 * A scripted group ride the group waited in — #3310: ten minutes of a 30 km/h
 * line, two pulls, one gap that the group waited for, and its answers worked
 * by hand. Draft: 20 + 40 + 60 + 30 + 60 + 60 + 60 = 330 s on a wheel; front
 * 120 + 60 = 180 s; with the group, all but the 20 s gapped and the 40 s off
 * the back, 540 s. Ridden at 27 km/h: 4,500 m with the group in its 600 s
 * (#3449), and {@link GROUP_RIDE_WAITED_RIDE}'s the same, as nothing was
 * ridden alone.
 * Corrections (#3383): told to close the gap twice in the line, then a quiet
 * mark in place of a third, and once to hold the speed on the front: four,
 * one of them a quiet mark.
 */
export const GROUP_RIDE_WAITED: GroupRideFact = {
  version: 2,
  seed: 3_310,
  startedAt: 0,
  ridden: 600,
  riddenDistance: 4_500,
  targetSpeed: kilometresPerHourToMetresPerSecond(kilometresPerHour(30)),
  bots: 5,
  log: [
    { at: 0, phase: 'forming', role: 'last-wheel', groupSpeed: 0 },
    { at: 20, phase: 'steady', role: 'last-wheel', groupSpeed: 8.3 },
    { at: 60, phase: 'steady', role: 'in-line', groupSpeed: 8.3 },
    { at: 120, phase: 'steady', role: 'second-wheel', groupSpeed: 8.3 },
    { at: 150, phase: 'changing', role: 'on-front', groupSpeed: 8.3 },
    { at: 270, phase: 'changing', role: 'drifting-back', groupSpeed: 8.3 },
    { at: 290, phase: 'latching', role: 'latching', groupSpeed: 8.3 },
    { at: 300, phase: 'steady', role: 'last-wheel', groupSpeed: 8.3 },
    { at: 360, phase: 'steady', role: 'gapped', groupSpeed: 8.3 },
    { at: 380, phase: 'waiting', role: 'off-the-back', groupSpeed: 4.1 },
    { at: 420, phase: 'regrouping', role: 'last-wheel', groupSpeed: 6 },
    { at: 480, phase: 'steady', role: 'on-front', groupSpeed: 8.3 },
    { at: 540, phase: 'steady', role: 'sitting-in', groupSpeed: 8.3 },
  ],
  corrections: [
    { at: 70, kind: 'close-gap', quiet: false },
    { at: 90, kind: 'close-gap', quiet: false },
    { at: 110, kind: 'close-gap', quiet: true },
    { at: 160, kind: 'surging', quiet: false },
  ],
};

/** {@link GROUP_RIDE_WAITED}'s ride's totals: 4.5 km in ten minutes, 27 km/h. */
export const GROUP_RIDE_WAITED_RIDE = {
  distance: metres(4_500),
  movingTime: seconds(600),
  elapsedTime: seconds(600),
} as const satisfies Pick<ActivityRecord, 'distance' | 'movingTime' | 'elapsedTime'>;
