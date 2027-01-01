// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #50's acceptance criteria, at the layer a rider actually meets.
 *
 * The arithmetic ones are pinned in `detail/series.test.ts`,
 * `detail/privacy.test.ts` and `detail/load.test.ts`; what is here is the half
 * the criteria phrase as *"asserted on rendered output"* — a gap that is a hole
 * in the drawing, a toggle that changes the drawing, an indoor ride that renders
 * without a map rather than with an empty one.
 */

import {
  beatsPerMinute,
  degreesLatitude,
  degreesLongitude,
  distanceBetween,
  geographicPosition,
  metres,
  metresPerSecond,
  revolutionsPerMinute,
  seconds,
  thresholdShare,
  unixSeconds,
  watts,
} from '@onyourleft/domain';
import {
  activityId,
  athleteId,
  openActivityStore,
  privacyZoneId,
  type PrivacyZoneRecord,
  type Samples,
  type StreamChannel,
  type UnitSystem,
} from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  resetFixtureIds,
  seedAthletes,
  seedRide,
  snapshotFor,
  streamSetFor,
} from '@onyourleft/store/testing';

import { act, Activity, StrictMode, useState, type JSX, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { stubAnalysis, type StubAnalysis } from '../analysis/testing';
import { trimRadius } from '../detail/privacy';
import type { RideSnapshotsPort } from '../detail/ride-snapshots-port';
import { snapshotCountText } from '../detail/RideSnapshotsSection';
import {
  installFakeIntersectionObserver,
  stubActivity,
  stubDetail,
  stubLap,
  stubTwoRides,
  type FakeIntersectionObservers,
  type StubDetail,
} from '../detail/testing';
import { CHART_POINTS } from '../detail/series';
import { FIXTURE_WORKOUT_THRESHOLD, SEVEN_BLOCKS } from '../detail/workout-blocks-fixture';
import {
  sharedCopyButton,
  sharedCopyPending,
  sharedCopyReady,
  sharedCopyRetryButton,
  sharedCopyRetryOffered,
  showSharedCopy,
} from '../detail/shared-copy-testing';
import {
  OSM_ATTRIBUTION,
  styleOrigins,
  type BasemapConfig,
  type BasemapStyle,
} from '../map/basemap';
import { MAP_TILES_STORAGE_KEY } from '../map/tiles-preference';
import type { PreferenceStorage } from '../game/hud/announce-preference';
import type { MapPort } from '../map/port';
import {
  coordinatesNowOn,
  everyCoordinateHandedTo,
  stubMapPort,
  type StubMapPort,
} from '../map/testing';
import {
  activateWithKeyboard,
  mount,
  queryAll,
  settle,
  typeInto,
  type Mounted,
} from '../testing/mount';
import { UnitsProvider } from '../units/context';

import {
  ActivityDetailView,
  DISTANCE_AXIS_TITLE,
  HOVER_SETTLE_MS,
  NO_WORKOUT_THRESHOLD,
  READING_RIDE_TEXT,
  SHARED_FAILED_TEXT,
} from './ActivityDetailView';
import { AnalysisView } from './AnalysisView';

const ATHLETE = athleteId('athlete-a');
const RIDE = activityId('ride-1');
const HOME = geographicPosition(degreesLatitude(51.5074), degreesLongitude(-0.1278));
const BASEMAP: BasemapConfig = {
  archiveUrl: 'https://tiles.example.org/basemap.pmtiles',
  attribution: OSM_ATTRIBUTION,
};

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

/**
 * Mount, and let the lazy chart arrive.
 *
 * ⚠️ **Two settles, deliberately.** The chart is loaded through `React.lazy`
 * (`design/ChartSlot.tsx` records why that is #50's obligation), so the first
 * settle resolves the store reads and the second resolves the dynamic import
 * and the render it unblocks. One settle leaves every `<svg>` assertion reading
 * the pre-chart render, which looks exactly like a chart that does not work.
 *
 * ⚠️ **And the chart's module is loaded first** (#1311). The second settle is
 * one macrotask, and the file's first chart is a module transform away: on a
 * slow runner the transform outlasted it and #1054's case read no trace (run
 * 38347793411, attempt 1). Imported here, the view's own `import()` finds it
 * already evaluated, so what the settles wait for no longer depends on the
 * runner.
 */
interface MapOptions {
  /** The engine the view is given, or `undefined` for none. */
  readonly map?: StubMapPort | undefined;
  readonly basemap?: BasemapConfig | undefined;
  /** Called each time the view asks for the engine, so a test can count. */
  readonly onLoad?: () => void;
  /** Where the map-tiles choice is read from. Defaults to jsdom's own storage. */
  readonly preferences?: PreferenceStorage;
}

async function open(
  port: StubDetail | undefined,
  id: string = RIDE,
  options: MapOptions = {},
): Promise<Mounted> {
  await import('../detail/TraceChart');
  const loader: (() => Promise<MapPort>) | undefined =
    options.map === undefined
      ? undefined
      : () => {
          options.onLoad?.();
          return Promise.resolve(options.map as MapPort);
        };
  const result = await mount(
    <ActivityDetailView
      port={port}
      activityId={id}
      map={loader}
      basemap={options.basemap}
      {...(options.preferences === undefined ? {} : { preferences: options.preferences })}
    />,
  );
  await settle();
  await settle();
  mounted = result;
  return result;
}

/** The view inside a unit preference, for the #238 cases below. */
function reading(port: StubDetail, units: UnitSystem): ReactElement {
  return (
    <UnitsProvider units={units}>
      <ActivityDetailView port={port} activityId={RIDE} />
    </UnitsProvider>
  );
}

function powerSeries(count: number, holeFrom = -1, holeLength = 0): Samples<'power'> {
  return Array.from({ length: count }, (_unused, index) =>
    index >= holeFrom && index < holeFrom + holeLength ? undefined : watts(150 + (index % 60)),
  );
}

function indoorRide(power: Samples<'power'> = powerSeries(1200)): StubDetail {
  return stubDetail(ATHLETE, {
    activity: stubActivity({ hasPosition: false, averagePower: watts(212) }),
    channels: {
      power,
      heartRate: Array.from({ length: power.length }, () => beatsPerMinute(142)),
      cadence: Array.from({ length: power.length }, () => revolutionsPerMinute(88)),
    },
    laps: [stubLap(0), stubLap(1)],
  });
}

/** A track running due north away from `HOME`, so the first points are inside a home zone. */
const METRES_PER_DEGREE_LATITUDE = 111_194.93;

/** One fix every `spacing` seconds, in a series with a slot for each second. */
function outdoorRide(zones: readonly PrivacyZoneRecord[], spacing = 1): StubDetail {
  const count = 300;
  const latitude = Array.from({ length: count }, (_unused, index) =>
    index % spacing === 0
      ? degreesLatitude(HOME.latitude + (index * 10) / METRES_PER_DEGREE_LATITUDE)
      : undefined,
  ) as Samples<'latitude'>;
  const longitude = Array.from({ length: count }, (_unused, index) =>
    index % spacing === 0 ? degreesLongitude(HOME.longitude) : undefined,
  ) as Samples<'longitude'>;
  return stubDetail(
    ATHLETE,
    {
      activity: stubActivity({ hasPosition: true, distance: metres(3000) }),
      channels: { power: powerSeries(count), latitude, longitude },
      laps: [],
    },
    zones,
  );
}

function homeZone(): PrivacyZoneRecord {
  return {
    id: privacyZoneId('home'),
    athleteId: ATHLETE,
    centre: HOME,
    radius: metres(500),
    label: 'home',
    createdAt: unixSeconds(1),
  };
}

describe('criterion 1 — a ride with no position renders without a map', () => {
  it('says the ride is indoor rather than leaving a hole where a map would be', async () => {
    mounted = await open(indoorRide());
    expect(document.body.textContent).toContain('Indoor — no GPS track');
    // The failure this is really about: a map component centred on (0, 0)
    // because there was nothing to centre it on. There is no map at all in
    // Phase 1 — it moved to #63 — and nothing here renders a coordinate.
    expect(document.body.textContent).not.toContain('0°');
    expect(document.querySelector('.oyl-map')).toBeNull();
  });

  it('renders without an error and with the ride’s own numbers', async () => {
    mounted = await open(indoorRide());
    expect(mounted.caughtErrors).toEqual([]);
    expect(document.querySelector('h2')?.textContent).toBe('Tuesday morning');
    expect(document.body.textContent).toContain('212 W');
    expect(document.body.textContent).toContain('42.2 km');
  });

  it('says power read zero, not "No power meter" nor "0 W", for a ride whose power readings were all 0 — #1054', async () => {
    const zeros = Array.from({ length: 600 }, () => watts(0)) as Samples<'power'>;
    mounted = await open(
      stubDetail(ATHLETE, {
        activity: stubActivity({ hasPosition: false, averagePower: watts(0) }),
        channels: { power: zeros },
        laps: [],
      }),
    );
    const summary = document.querySelector('.oyl-ride-summary');
    const power = queryAll(summary as Element, ':scope > div').find(
      (fact) => fact.querySelector('dt')?.textContent === 'Average power',
    );
    expect(power?.querySelector('dd')?.textContent).toBe('Power read zero throughout');
    expect(summary?.textContent).not.toMatch(/\b0 W\b/);
    // The Power trace is still drawn for that channel: the summary must not
    // contradict it by claiming there is no meter.
    const traceLabels = queryAll(document.body, '[aria-label]').map((n) =>
      n.getAttribute('aria-label'),
    );
    expect(traceLabels.some((l) => l?.startsWith('Power over'))).toBe(true);
    expect(summary?.textContent).not.toContain('No power meter');
  });

  it('shows no Distance row, not "0.0 km", for a ride stored at 0 m — #1070', async () => {
    mounted = await open(
      stubDetail(ATHLETE, {
        activity: stubActivity({ hasPosition: false, distance: metres(0) }),
        channels: { power: powerSeries(600) },
        laps: [],
      }),
    );
    const summary = document.querySelector('.oyl-ride-summary');
    const terms = queryAll(summary as Element, 'dt').map((term) => term.textContent);
    expect(terms).not.toContain('Distance');
    // The rest of the summary is still there.
    expect(terms).toContain('Moving time');
    expect(summary?.textContent).not.toMatch(/\b0\.0\b/);
  });

  it('states the private race the ride was ridden in, as its room said it, and nothing for a ride in none — #785', async () => {
    const terms = () =>
      queryAll(document.querySelector('.oyl-ride-summary') as Element, 'dt').map(
        (term) => term.textContent,
      );
    mounted = await open(
      stubDetail(ATHLETE, {
        activity: stubActivity({
          hasPosition: false,
          rideFacts: { races: [{ roomId: 'room-race', place: 2, finishers: 5 }] },
        }),
        channels: { power: powerSeries(600) },
        laps: [],
      }),
    );
    const row = [...document.querySelectorAll('.oyl-ride-summary > div')].find(
      (each) => each.querySelector('dt')?.textContent === 'Race',
    );
    expect(row?.querySelector('dd')?.textContent).toBe('2nd of 5 in a private race');
    mounted.unmount();
    // #1360's review (N3): two races in one ride are both said, in order.
    mounted = await open(
      stubDetail(ATHLETE, {
        activity: stubActivity({
          hasPosition: false,
          rideFacts: {
            races: [
              { roomId: 'room-race', place: 2, finishers: 5 },
              { roomId: 'room-2', place: null, finishers: null, crossedTheLine: true },
              // #1364: and a place among the riders already across.
              {
                roomId: 'room-3',
                place: null,
                finishers: null,
                crossedTheLine: true,
                placeAcross: 1,
                across: 5,
              },
            ],
          },
        }),
        channels: { power: powerSeries(600) },
        laps: [],
      }),
    );
    const both = [...document.querySelectorAll('.oyl-ride-summary > div')].find(
      (each) => each.querySelector('dt')?.textContent === 'Races',
    );
    expect([...(both?.querySelectorAll('dd') ?? [])].map((each) => each.textContent)).toEqual([
      '2nd of 5 in a private race',
      'A private race, finished: you left before the room gave places',
      '1st across of 5 in a private race, before the room gave places',
    ]);
    mounted.unmount();
    mounted = await open(indoorRide());
    expect(terms()).not.toContain('Race');
  });

  it('offers no shared view at all, because there is no track to share', async () => {
    mounted = await open(indoorRide());
    expect(document.body.textContent).not.toContain('What a shared copy would contain');
  });
});

describe('criterion 2 — a gap renders as a visible discontinuity', () => {
  it('draws one path per unbroken run, so the line does not cross the hole', async () => {
    // 1 200 samples with a 300-second hole in the middle. The failure this
    // catches is a single path with the missing points omitted, which draws a
    // straight line through the gap — indistinguishable from a steady effort.
    mounted = await open(indoorRide(powerSeries(1200, 400, 300)));
    const svg = document.querySelector('svg.oyl-trace');
    expect(svg).not.toBeNull();
    const paths = queryAll<SVGPathElement>(svg as Element, 'path');
    expect(paths.length).toBe(2);
  });

  it('leaves the drawing empty across the gap, asserted on the coordinates drawn', async () => {
    mounted = await open(indoorRide(powerSeries(1200, 400, 300)));
    const paths = queryAll<SVGPathElement>(document, 'svg.oyl-trace path');
    const xsOf = (path: Element): number[] =>
      [...(path.getAttribute('d') ?? '').matchAll(/[ML](-?[\d.]+)/g)].map((match) =>
        Number(match[1]),
      );
    const first = xsOf(paths[0] as Element);
    const second = xsOf(paths[1] as Element);
    // The hole is a third of the way in and a quarter of the ride long, so the
    // first run ends well before the second begins and nothing is drawn between.
    expect(Math.max(...first)).toBeLessThan(Math.min(...second));
    expect(Math.min(...second) - Math.max(...first)).toBeGreaterThan(CHART_POINTS / 10);
  });

  it('names the gap in the table too, rather than showing it as a zero', async () => {
    // The non-visual half of the same criterion. A dash or a zero in the table
    // is a reading; "no reading" is the absence of one.
    mounted = await open(indoorRide(powerSeries(1200, 400, 300)));
    expect(document.body.textContent).toContain('no reading');
  });

  it('draws one path a chart and no gap language for an unbroken ride', async () => {
    mounted = await open(indoorRide());
    // Three channels stored, three charts, one unbroken run each.
    expect(queryAll(document, 'svg.oyl-trace')).toHaveLength(3);
    expect(queryAll(document, 'svg.oyl-trace path')).toHaveLength(3 * 1);
    expect(document.body.textContent).not.toContain('no reading');
  });
});

describe('#2069 — the ride’s time in zone, on its own page', () => {
  let observers: FakeIntersectionObservers | undefined;

  afterEach(() => {
    observers?.restore();
    observers = undefined;
  });

  /** The same ride to both ports: 300 s at 100 W (zone 1) and 300 s at 200 W (zone 4). */
  function bothPorts(): { readonly detail: StubDetail; readonly analysis: StubAnalysis } {
    const power = [
      ...Array.from({ length: 300 }, () => watts(100)),
      ...Array.from({ length: 300 }, () => watts(200)),
    ];
    const activity = stubActivity({ hasPosition: false });
    return {
      detail: stubDetail(ATHLETE, { activity, channels: { power }, laps: [] }),
      analysis: stubAnalysis(ATHLETE, [{ activity, power }]),
    };
  }

  async function openWithZones(
    detail: StubDetail,
    analysis: StubAnalysis | undefined,
  ): Promise<Mounted> {
    await import('../detail/TraceChart');
    const result = await mount(
      <ActivityDetailView port={detail} activityId={RIDE} analysis={analysis} />,
    );
    await settle();
    await settle();
    return result;
  }

  it('reads nothing for it until the section scrolls into view, then draws the chart and its table', async () => {
    observers = installFakeIntersectionObserver();
    const { detail, analysis } = bothPorts();
    mounted = await openWithZones(detail, analysis);

    const slot = document.querySelector('[data-oyl-zones-slot]');
    expect(slot?.querySelector('h3')?.textContent).toBe('Time in zone');
    expect(slot?.textContent).toContain('Reading time in zone…');
    expect(analysis.channelReads).toEqual([]);

    await observers.reveal([slot as Element]);
    await settle();
    await settle();

    expect(analysis.channelReads).toEqual(['ride-1:power']);
    const shares = queryAll(slot as Element, '.oyl-zone-chart__share').map(
      (share) => share.textContent,
    );
    expect(shares).toEqual(['50%', '0%', '0%', '50%', '0%', '0%', '0%']);
    const table = queryAll(slot as Element, 'table').find((each) =>
      (each.querySelector('caption')?.textContent ?? '').startsWith('Power zones'),
    );
    expect(
      queryAll(table as Element, 'tbody tr').map((row) => row.lastElementChild?.textContent),
    ).toEqual(shares);
    expect(slot?.querySelector('h4')?.textContent).toBe('Power zones');
  });

  it('has no such section with no analysis port, nor for a ride with no power or heart rate', async () => {
    const { detail } = bothPorts();
    mounted = await openWithZones(detail, undefined);
    expect(document.querySelector('[data-oyl-zones-slot]')).toBeNull();
    mounted.unmount();

    const cadenceOnly = stubDetail(ATHLETE, {
      activity: stubActivity({ hasPosition: false }),
      channels: { cadence: Array.from({ length: 60 }, () => revolutionsPerMinute(90)) },
      laps: [],
    });
    mounted = await openWithZones(cadenceOnly, bothPorts().analysis);
    expect(document.querySelector('[data-oyl-zones-slot]')).toBeNull();
    expect(document.body.textContent).not.toContain('Time in zone');
  });

  it('forgets one ride’s zones when the page moves to another, and reads the next only once it is in view', async () => {
    observers = installFakeIntersectionObserver();
    const power = [
      ...Array.from({ length: 300 }, () => watts(100)),
      ...Array.from({ length: 300 }, () => watts(200)),
    ];
    const first = stubActivity({ hasPosition: false });
    const second = stubActivity({ id: activityId('ride-2'), hasPosition: false });
    const detail = stubDetail(ATHLETE, { activity: first, channels: { power }, laps: [] });
    const other = stubDetail(ATHLETE, { activity: second, channels: { power }, laps: [] });
    const analysis = stubAnalysis(ATHLETE, [
      { activity: first, power },
      { activity: second, power },
    ]);
    await import('../detail/TraceChart');
    const view = (port: StubDetail, id: string): ReactElement => (
      <ActivityDetailView port={port} activityId={id} analysis={analysis} />
    );
    mounted = await mount(view(detail, 'ride-1'));
    await settle();
    await settle();
    await observers.reveal([document.querySelector('[data-oyl-zones-slot]') as Element]);
    await settle();
    await settle();
    expect(analysis.channelReads).toEqual(['ride-1:power']);

    await mounted.rerender(view(other, 'ride-2'));
    await settle();
    await settle();

    const slot = document.querySelector('[data-oyl-zones-slot]');
    expect(analysis.channelReads).toEqual(['ride-1:power']);
    expect(slot?.querySelector('.oyl-zone-chart')).toBeNull();
    expect(slot?.textContent).toContain('Reading time in zone…');

    await observers.reveal([slot as Element]);
    await settle();
    await settle();
    expect(analysis.channelReads).toEqual(['ride-1:power', 'ride-2:power']);
  });

  it('says so when the read fails, rather than drawing nothing', async () => {
    const { detail, analysis } = bothPorts();
    const broken: StubAnalysis = {
      ...analysis,
      store: {
        ...analysis.store,
        getAthlete: () => Promise.reject(new Error('the database is closed')),
      },
    };
    mounted = await openWithZones(detail, broken);
    expect(document.querySelector('[data-oyl-zones-slot]')?.textContent).toContain(
      'Could not read this ride’s time in zone. the database is closed',
    );
  });
});

describe('#2068 — every recorded channel is a chart, read when it scrolls into view', () => {
  let observers: FakeIntersectionObservers | undefined;

  afterEach(() => {
    observers?.restore();
    observers = undefined;
  });

  const slotOf = (channel: string): Element =>
    document.querySelector(`[data-oyl-trace-slot="${channel}"]`) as Element;

  it('decodes on first render only the charts in view, and the rest as each scrolls in', async () => {
    observers = installFakeIntersectionObserver();
    const port = indoorRide();
    mounted = await open(port);
    // Every chart's slot is drawn and watched, and nothing is read until one
    // is in view: a four-hour ride inflates only what is seen.
    expect(
      queryAll(document, '[data-oyl-trace-slot]').map((slot) =>
        slot.getAttribute('data-oyl-trace-slot'),
      ),
    ).toEqual(['power', 'heartRate', 'cadence']);
    // The three charts' slots, and #2081's power curve section below them.
    expect(observers.observed()).toHaveLength(4);
    expect(port.channelReads).toEqual([]);

    // The first two in view, as a page opened at the top shows them.
    await observers.reveal([slotOf('power'), slotOf('heartRate')]);
    await settle();
    await settle();
    expect(port.channelReads).toEqual(['power', 'heartRate']);
    expect(queryAll(document, 'svg.oyl-trace')).toHaveLength(2);
    expect(slotOf('cadence').textContent).toBe('Reading cadence…');

    // Scrolled down: the third arrives, and the first two are not read again.
    await observers.reveal([slotOf('cadence')]);
    await settle();
    await settle();
    expect(port.channelReads).toEqual(['power', 'heartRate', 'cadence']);
    expect(queryAll(document, 'svg.oyl-trace')).toHaveLength(3);
    expect(slotOf('cadence').querySelector('.oyl-trace-chart__value-title')?.textContent).toBe(
      'Cadence (rpm)',
    );
  });

  it('keeps reading the other charts when one channel fails to read', async () => {
    observers = installFakeIntersectionObserver();
    const base = indoorRide();
    const store = Object.create(base.store) as typeof base.store;
    store.getStreamChannel = async (athlete, id, channel) => {
      if (channel === 'heartRate') {
        throw new Error('corrupt blob');
      }
      return base.store.getStreamChannel(athlete, id, channel);
    };
    mounted = await open({ ...base, store });
    await observers.reveal([slotOf('power'), slotOf('heartRate'), slotOf('cadence')]);
    await settle();
    await settle();
    expect(queryAll(document, 'svg.oyl-trace')).toHaveLength(2);
    expect(slotOf('cadence').querySelector('svg.oyl-trace')).not.toBeNull();
  });

  it('reads a chart once, however often it scrolls back into view', async () => {
    // The samples do not change, so a second inflate of the same blob is pure
    // cost — and it is the read this whole module is arranged to avoid.
    observers = installFakeIntersectionObserver();
    const port = indoorRide();
    mounted = await open(port);
    await observers.reveal([slotOf('power')]);
    await settle();
    // A slot once seen is no longer watched, so a second sighting cannot ask.
    expect(observers.observed()).not.toContain(slotOf('power'));
    await observers.reveal([slotOf('power')]);
    await settle();
    expect(port.channelReads).toEqual(['power']);
  });

  it('draws every chart on one time axis: the ride’s own start and end', async () => {
    // Power is 1 200 s long and heart rate only 600 s, so a chart that took its
    // axis from its own trace would end heart rate's at 10:00.
    mounted = await open(
      stubDetail(ATHLETE, {
        activity: stubActivity({ hasPosition: false }),
        channels: {
          power: powerSeries(1200),
          heartRate: Array.from({ length: 600 }, () => beatsPerMinute(142)),
        },
        laps: [],
      }),
    );
    const times = queryAll(document, '.oyl-trace-chart').map((chart) =>
      queryAll(chart, '.oyl-trace-chart__times > div').map((each) => each.textContent),
    );
    expect(times).toEqual([
      ['0:00', '10:00', '20:00'],
      ['0:00', '10:00', '20:00'],
    ]);
    // And the shorter trace is drawn over its own half of the width.
    const xsOf = (path: Element): number[] =>
      [...(path.getAttribute('d') ?? '').matchAll(/[ML](-?[\d.]+)/g)].map((match) =>
        Number(match[1]),
      );
    const [power, heartRate] = queryAll(document, 'svg.oyl-trace path');
    expect(Math.max(...xsOf(power as Element))).toBeCloseTo(600, 0);
    expect(Math.max(...xsOf(heartRate as Element))).toBeCloseTo(300, 0);
  });

  it('moves one cursor across every chart, and reads each chart at that time in words', async () => {
    mounted = await open(indoorRide());
    const slider = document.querySelector<HTMLInputElement>('input[type="range"]#oyl-trace-cursor');
    expect(slider).not.toBeNull();
    expect(document.querySelector('label[for="oyl-trace-cursor"]')?.textContent).toBe(
      'Read every chart at',
    );
    // A 1 200 s ride drawn at 600 points: a step is one point, two seconds.
    expect(slider?.max).toBe('1200');
    expect(slider?.step).toBe('2');

    await typeInto(slider as HTMLInputElement, '600');
    await settle();

    expect(slider?.getAttribute('aria-valuetext')).toBe('10:00');
    // Power's point 300 is samples 600 and 601 averaged: 150 W and 151 W.
    // #2081: and the lap being ridden then — the second lap starts at 10:00.
    expect(document.querySelector('output[for="oyl-trace-cursor"]')?.textContent).toBe(
      '10:00, lap 2: Power 151 W, Heart rate 142 bpm, Cadence 88 rpm',
    );
    // Halfway along the ride, on every chart: x = 300 of the 600-unit drawing.
    const lines = queryAll(document, 'svg.oyl-trace line.oyl-trace__cursor');
    expect(lines).toHaveLength(3);
    expect(lines.map((line) => line.getAttribute('x1'))).toEqual(['300.00', '300.00', '300.00']);
  });

  it('says "no reading" at the cursor in a gap, never a zero', async () => {
    mounted = await open(indoorRide(powerSeries(1200, 400, 300)));
    await typeInto(
      document.querySelector<HTMLInputElement>('#oyl-trace-cursor') as HTMLInputElement,
      '500',
    );
    await settle();
    expect(document.querySelector('output[for="oyl-trace-cursor"]')?.textContent).toBe(
      '8:20, lap 1: Power no reading, Heart rate 142 bpm, Cadence 88 rpm',
    );
  });

  it('labels a speed chart and its table in km/h once converted, not twice', async () => {
    // 10 m/s is 36 km/h. Before #2068 the axis and the table converted the
    // already-converted points again, and read 129.6.
    mounted = await open(
      stubDetail(ATHLETE, {
        activity: stubActivity({ hasPosition: false }),
        channels: { speed: Array.from({ length: 600 }, () => metresPerSecond(10)) },
        laps: [],
      }),
    );
    const chart = document.querySelector('[data-oyl-trace-slot="speed"]');
    expect(
      queryAll(chart as Element, '.oyl-trace-chart__values > div').map((each) => each.textContent),
    ).toEqual(['', '36.0 km/h', '']);
    const cells = queryAll(chart as Element, 'table.oyl-data-table tbody tr > :nth-child(2)').map(
      (cell) => cell.textContent,
    );
    expect(cells.length).toBeGreaterThan(0);
    expect(new Set(cells)).toEqual(new Set(['36.0']));
  });

  it('charts no coordinate: an outdoor ride’s latitude and longitude are neither read nor drawn', async () => {
    const port = outdoorRide([]);
    mounted = await open(port);
    expect(
      queryAll(document, '[data-oyl-trace-slot]').map((slot) =>
        slot.getAttribute('data-oyl-trace-slot'),
      ),
    ).toEqual(['power']);
    expect(port.channelReads).toEqual(['power']);
    expect(document.body.textContent).not.toMatch(/latitude|longitude/i);
    expect(document.body.textContent).not.toContain('51.5');
  });
});

describe('criterion 4 — the view does not load a full 1 Hz stream', () => {
  it('reads each chart’s channel once and never one it does not draw', async () => {
    // No observer in jsdom, so every slot counts as in view (`detail/visibility.ts`).
    const port = indoorRide();
    mounted = await open(port);
    expect(port.channelReads).toEqual(['power', 'heartRate', 'cadence']);
    expect(port.channelReads).not.toContain('latitude');
  });

  it('says no reading count or point budget on the page — #4009: a developer’s note, not the rider’s', async () => {
    mounted = await open(indoorRide());
    expect(document.body.textContent).not.toContain('readings a second apart');
    expect(document.body.textContent).not.toContain(`${String(CHART_POINTS)} points`);
  });
});

describe('criterion 5 — the shared view is trimmed in the data, not in the drawing', () => {
  it('renders the shared summary and puts no withheld coordinate in the document', async () => {
    const port = outdoorRide([homeZone()]);
    mounted = await open(port);

    await showSharedCopy();

    expect(document.body.textContent).toContain('Positions withheld');
    // No coordinate of any kind reaches the DOM — the shared view reports
    // counts and distances, never places. A renderer that hid points would
    // still have them in its props; this view never has them at all.
    expect(document.body.textContent).not.toContain('51.50');
    expect(document.body.textContent).not.toContain('-0.127');
  });

  it('says plainly that a zone is not anonymity — ADR 0004 decision B', async () => {
    const port = outdoorRide([homeZone()]);
    mounted = await open(port);
    await showSharedCopy();
    // "The UI must not describe a privacy zone as making a location private."
    expect(document.body.textContent).toContain('does not make where you live private');
  });

  it('tells a rider with no zones that a shared copy would carry the whole track', async () => {
    const port = outdoorRide([]);
    mounted = await open(port);
    await showSharedCopy();
    expect(document.body.textContent).toContain('You have no privacy zones');
  });

  it('reads no privacy zone until the shared view is asked for', async () => {
    // ⚠️ This assertion moved with #63 and the move is the point. It used to
    // say no *position channel* was read until the preview was opened, which
    // was true only because nothing drew the track. A map draws it, so the
    // positions are now read on open — see the map tests below.
    //
    // What is still true, and is the thing that actually separates the owner's
    // view from the published one, is that **no zone is consulted**: the
    // rider's own track is not trimmed (ADR 0004 decision E), so the zone query
    // is the preview's cost rather than the page's.
    const port = outdoorRide([homeZone()]);
    mounted = await open(port);
    expect(port.zoneReads).toEqual([]);
  });
});

describe('#63 — the map on the detail screen', () => {
  it('draws the ride’s own whole track, and consults no zone to do it', async () => {
    const port = outdoorRide([homeZone()]);
    const map = stubMapPort();
    mounted = await open(port, RIDE, { map, basemap: BASEMAP });

    expect(map.created).toHaveLength(1);
    expect(port.zoneReads).toEqual([]);
    // Every stored fix reaches the map, including the ones inside the zone:
    // this is the rider looking at their own ride.
    const drawn = everyCoordinateHandedTo(map.created[0] as never);
    expect(drawn.length).toBe(300);
  });

  it('loads no map engine at all for an indoor ride', async () => {
    // #63's first criterion, as a read rather than as a rendering decision: a
    // ride with no GPS costs no `maplibre-gl` download and no position decode.
    // The loader is never called, so the 900 KB chunk is never fetched.
    let loads = 0;
    const port = indoorRide();
    mounted = await open(port, RIDE, {
      map: stubMapPort(),
      basemap: BASEMAP,
      onLoad: () => {
        loads += 1;
      },
    });
    expect(loads).toBe(0);
    expect(port.channelReads).not.toContain('latitude');
    expect(document.querySelector('.oyl-map')).toBeNull();
  });

  it('hands the map the trimmed track when the shared view is open — criterion 6', async () => {
    // The strongest form of the criterion at this layer: the untrimmed
    // coordinates are not in the map's props, its recorded history or the DOM.
    const port = outdoorRide([homeZone()]);
    const map = stubMapPort();
    mounted = await open(port, RIDE, { map, basemap: BASEMAP });

    // #4572: until the view's own "working out" line has gone, not for a count
    // of turns. The trim key is made on first use, and until it is the map
    // still holds the rider's own track, which is the next case.
    await showSharedCopy();

    // What the map is showing *now*, not everything it has ever been given:
    // the owner's own whole track was on it a moment ago and correctly so.
    // The same map object, because swapping the line does not rebuild it.
    expect(map.created).toHaveLength(1);
    const drawn = coordinatesNowOn(map.created[0] as never);
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.length).toBeLessThan(300);
    // The key the shared view made on first use (#4449), read back from the port.
    const key = (await port.store.getTrimKey(ATHLETE))?.key;
    if (key === undefined) throw new Error('the shared view made no trim key');
    const radius = await trimRadius(metres(500), RIDE, 'home', key);
    for (const [longitude, latitude] of drawn) {
      expect(
        distanceBetween(
          geographicPosition(degreesLatitude(latitude), degreesLongitude(longitude)),
          HOME,
        ),
      ).toBeGreaterThan(radius);
    }
  });

  it('keeps the track labelled as the rider’s own while the trim key is being made — #4572', async () => {
    // The key's creation held open: the shared view has been asked for and its
    // copy cannot arrive. What is on the map is still the rider's own whole
    // track, so the page must still say so and must show no shared summary.
    const base = outdoorRide([homeZone()]);
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const port: StubDetail = {
      ...base,
      store: {
        ...base.store,
        getTrimKey: async (owner) => {
          await held;
          return base.store.getTrimKey(owner);
        },
      },
    };
    const map = stubMapPort();
    mounted = await open(port, RIDE, { map, basemap: BASEMAP });

    await activateWithKeyboard(sharedCopyButton());
    await settle();
    await settle();

    expect(sharedCopyPending()).toBe(true);
    expect(coordinatesNowOn(map.created[0] as never).length).toBe(300);
    expect(document.body.textContent).toContain('Your own view shows your own track, whole');
    expect(document.body.textContent).not.toContain('Positions withheld');
    expect(document.body.textContent).not.toContain('Shared distance');

    release?.();
    await sharedCopyReady();

    // The copy has arrived: the trimmed line is drawn and nothing calls it the
    // rider's own any more.
    expect(coordinatesNowOn(map.created[0] as never).length).toBeLessThan(300);
    expect(document.body.textContent).toContain('Positions withheld');
    expect(document.body.textContent).not.toContain('Your own view shows your own track, whole');
  });

  type FailingStep = 'positions' | 'zones' | 'trim key' | 'no positions';

  /**
   * An outdoor ride whose shared copy fails at one step of `loadSharedTrack`
   * while `refuse(true)` holds. Off until then: the rider's own line is read
   * through the same position channels, and first.
   */
  function failingAt(step: FailingStep): {
    readonly port: StubDetail;
    readonly refuse: (now: boolean) => void;
  } {
    const base = outdoorRide([homeZone()]);
    let refusing = false;
    const refuseAt = (at: FailingStep): void => {
      if (refusing && at === step) throw new Error(`refused at ${String(HOME.latitude)}`);
    };
    return {
      port: {
        ...base,
        store: {
          ...base.store,
          getStreamChannel: async (owner, id, channel) => {
            if (channel === 'latitude' || channel === 'longitude') {
              refuseAt('positions');
              if (refusing && step === 'no positions') return undefined;
            }
            return base.store.getStreamChannel(owner, id, channel);
          },
          listPrivacyZones: async (owner) => {
            refuseAt('zones');
            return base.store.listPrivacyZones(owner);
          },
          getTrimKey: async (owner) => {
            refuseAt('trim key');
            return base.store.getTrimKey(owner);
          },
        },
      },
      refuse: (now) => {
        refusing = now;
      },
    };
  }

  /** The page after a failed shared copy: said, retryable, and nothing drawn as shared. */
  function expectSharedCopyFailed(map: StubMapPort): void {
    const text = document.body.textContent;
    expect(sharedCopyPending()).toBe(false);
    expect(text).toContain(SHARED_FAILED_TEXT);
    // The whole own track is what the map holds, so the page says whose it is.
    // One map throughout: a track taken away would destroy it and hide the line.
    expect(map.created).toHaveLength(1);
    expect(map.created[0]?.destroyed).toBe(false);
    expect(coordinatesNowOn(map.created[0] as never)).toHaveLength(300);
    expect(text).toContain('Your own view shows your own track, whole');
    expect(text).not.toContain('Positions withheld');
    expect(text).not.toContain('Shared distance');
    // What refused is not quoted: its message may carry a position.
    expect(text).not.toContain('refused at');
  }

  it.each(['positions', 'zones', 'trim key'] as const)(
    'says a shared copy could not be worked out, and works it out on another try: %s — #4574',
    async (step) => {
      const map = stubMapPort();
      const { port, refuse } = failingAt(step);
      mounted = await open(port, RIDE, { map, basemap: BASEMAP });

      refuse(true);
      await showSharedCopy();
      expectSharedCopyFailed(map);

      // Still failing, the second try says so again rather than waiting.
      await activateWithKeyboard(sharedCopyRetryButton());
      await sharedCopyReady();
      expectSharedCopyFailed(map);

      refuse(false);
      await activateWithKeyboard(sharedCopyRetryButton());
      await sharedCopyReady();
      expect(document.body.textContent).toContain('Positions withheld');
      expect(document.body.textContent).not.toContain(SHARED_FAILED_TEXT);
      expect(document.body.textContent).not.toContain('Your own view shows your own track, whole');
      const drawn = coordinatesNowOn(map.created.at(-1) as never).length;
      expect(drawn).toBeGreaterThan(0);
      expect(drawn).toBeLessThan(300);
    },
  );

  it('offers no other try to a ride with no positions, which none can help — #4574', async () => {
    const map = stubMapPort();
    const { port, refuse } = failingAt('no positions');
    mounted = await open(port, RIDE, { map, basemap: BASEMAP });
    refuse(true);
    await showSharedCopy();
    expectSharedCopyFailed(map);
    expect(sharedCopyRetryOffered()).toBeUndefined();
  });

  it('takes the button away, and keeps the rider’s place, when another try finds no positions — #4574', async () => {
    const map = stubMapPort();
    const zones = failingAt('zones');
    let gone = false;
    const port: StubDetail = {
      ...zones.port,
      store: {
        ...zones.port.store,
        getStreamChannel: async (owner, id, channel) =>
          gone && (channel === 'latitude' || channel === 'longitude')
            ? undefined
            : zones.port.store.getStreamChannel(owner, id, channel),
      },
    };
    mounted = await open(port, RIDE, { map, basemap: BASEMAP });
    zones.refuse(true);
    await showSharedCopy();
    gone = true;
    await activateWithKeyboard(sharedCopyRetryButton());
    await sharedCopyReady();
    expectSharedCopyFailed(map);
    expect(sharedCopyRetryOffered()).toBeUndefined();
    expect(document.activeElement?.textContent).toBe('What a shared copy would contain');
  });

  /** A ride whose first shared copy is refused and whose second waits for `release`. */
  function secondTryHeld(): {
    readonly port: StubDetail;
    readonly release: () => void;
    readonly tries: () => number;
  } {
    const base = outdoorRide([homeZone()]);
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let asked = 0;
    return {
      port: {
        ...base,
        store: {
          ...base.store,
          listPrivacyZones: async (owner) => {
            asked += 1;
            if (asked === 1) throw new Error('refused');
            await held;
            return base.store.listPrivacyZones(owner);
          },
        },
      },
      release: () => {
        release();
      },
      tries: () => asked,
    };
  }

  it('says it is working again while another try is in flight, not that it failed — #4574', async () => {
    const { port, release, tries } = secondTryHeld();
    mounted = await open(port);
    await showSharedCopy();
    expect(document.body.textContent).toContain(SHARED_FAILED_TEXT);

    await activateWithKeyboard(sharedCopyRetryButton());
    expect(sharedCopyPending()).toBe(true);
    expect(document.body.textContent).not.toContain(SHARED_FAILED_TEXT);

    // The button is still there to hold the focus, and a press on it is refused.
    expect(tries()).toBe(2);
    await activateWithKeyboard(sharedCopyRetryButton());
    expect(tries()).toBe(2);

    release();
    await sharedCopyReady();
    expect(document.body.textContent).toContain('Positions withheld');
  });

  it('keeps the height the message had while another try is in flight — #4574', async () => {
    const { port, release } = secondTryHeld();
    mounted = await open(port);
    await showSharedCopy();
    // jsdom lays nothing out, so the message is told its height.
    const answer = document.querySelector<HTMLElement>('.oyl-shared-copy__answer');
    if (answer === null) throw new Error('no answer to measure');
    expect(answer.style.minHeight).toBe('');
    answer.getBoundingClientRect = () => ({ height: 112 }) as DOMRect;
    await activateWithKeyboard(sharedCopyRetryButton());
    expect(sharedCopyPending()).toBe(true);
    expect(answer.isConnected).toBe(true);
    expect(answer.style.minHeight).toBe('112px');
    release();
    await sharedCopyReady();
  });

  it('leaves a rider who has moved on where they are when the other try succeeds — #4574', async () => {
    const { port, release } = secondTryHeld();
    mounted = await open(port);
    await showSharedCopy();
    await activateWithKeyboard(sharedCopyRetryButton());
    const elsewhere = [...document.querySelectorAll('button')].find(
      (button) => button !== sharedCopyRetryButton(),
    );
    elsewhere?.focus();
    release();
    await sharedCopyReady();
    expect(document.body.textContent).toContain('Positions withheld');
    expect(elsewhere).toBeDefined();
    expect(document.activeElement).toBe(elsewhere);
  });

  it('says no basemap is configured rather than drawing an empty grid', async () => {
    // A build told `none`, or given a value that is not an `https:` URL.
    // Since #534 an unconfigured build defaults to the published archive.
    const port = outdoorRide([]);
    mounted = await open(port, RIDE, { map: stubMapPort(), basemap: undefined });
    expect(document.body.textContent).toContain('No basemap is configured');
    expect(document.querySelector('.oyl-map')).toBeNull();
  });

  it('asks for no tile when the rider turned map tiles off, and still draws the line and the credit', async () => {
    // The owner's decision of 2026-09-25: a Settings switch, on by default.
    const port = outdoorRide([]);
    const map = stubMapPort();
    const turnedOff: PreferenceStorage = {
      getItem: (key) => (key === MAP_TILES_STORAGE_KEY ? 'off' : null),
      setItem: () => undefined,
    };
    mounted = await open(port, RIDE, { map, basemap: BASEMAP, preferences: turnedOff });
    expect(map.created).toHaveLength(1);
    expect(styleOrigins(map.created[0]?.options.style as BasemapStyle)).toEqual([]);
    expect(everyCoordinateHandedTo(map.created[0] as never).length).toBe(300);
    expect(document.querySelector('.oyl-map__attribution')?.textContent).toBe(
      '© OpenStreetMap contributors',
    );
  });

  it('hands the map one line for a ride with a fix every 5 seconds — #5297', async () => {
    const map = stubMapPort();
    mounted = await open(outdoorRide([homeZone()], 5), RIDE, { map, basemap: BASEMAP });
    const drawn = map.created[0]?.tracks.at(-1)?.geometry.coordinates;
    expect(drawn?.map((line) => line.length)).toEqual([60]);
    expect(document.body.innerHTML).not.toContain('separate parts');
  });

  it('draws tiles from the configured host for a device that never chose', async () => {
    const port = outdoorRide([]);
    const map = stubMapPort();
    const never: PreferenceStorage = { getItem: () => null, setItem: () => undefined };
    mounted = await open(port, RIDE, { map, basemap: BASEMAP, preferences: never });
    expect(styleOrigins(map.created[0]?.options.style as BasemapStyle)).toEqual([
      'https://tiles.example.org',
    ]);
  });

  it('renders the OpenStreetMap credit whenever it renders a map', async () => {
    const port = outdoorRide([]);
    mounted = await open(port, RIDE, { map: stubMapPort(), basemap: BASEMAP });
    expect(document.querySelector('.oyl-map__attribution')?.textContent).toBe(
      '© OpenStreetMap contributors',
    );
  });
});

describe('criterion 6 — every chart has a non-visual equivalent', () => {
  it('renders a table of the same series beside the drawing', async () => {
    mounted = await open(indoorRide());
    // The three traces' tables; the power curve's is #2081's, below them.
    const tables = queryAll(document, '[data-oyl-trace-slot] table.oyl-data-table');
    expect(tables.length).toBe(3);
    expect(tables[0]?.querySelector('caption')?.textContent).toBe('Power (W)');
  });

  it('puts each table behind a closed disclosure under its chart, named for its readings — #1439', async () => {
    mounted = await open(indoorRide());
    const disclosures = queryAll<HTMLDetailsElement>(
      document,
      '[data-oyl-trace-slot] details.oyl-chart-table',
    );
    expect(disclosures).toHaveLength(3);
    for (const disclosure of disclosures) {
      expect(disclosure.open).toBe(false);
      expect(disclosure.querySelector('table.oyl-data-table')).not.toBeNull();
      // Right after its own chart.
      expect(disclosure.previousElementSibling?.classList.contains('oyl-trace-chart')).toBe(true);
    }
    expect(disclosures[0]?.querySelector('summary')?.textContent).toBe(
      'Power (W): the readings as a table',
    );
  });

  it('labels each chart’s value axis and time axis — #1439', async () => {
    mounted = await open(indoorRide());
    const chart = document.querySelector('.oyl-trace-chart');
    expect(chart?.querySelector('.oyl-trace-chart__value-title')?.textContent).toBe('Power (W)');
    expect(queryAll(chart as Element, '.oyl-trace-chart__values > div')).toHaveLength(3);
    expect(
      queryAll(chart as Element, '.oyl-trace-chart__times > div').map(
        (each) => each.textContent,
      )[0],
    ).toBe('0:00');
  });

  it('describes the shape of the trace in words, for a reader who cannot see it', async () => {
    mounted = await open(indoorRide(powerSeries(1200, 400, 300)));
    const svg = document.querySelector('svg.oyl-trace');
    const label = svg?.getAttribute('aria-label') ?? '';
    expect(label).toContain('Power over');
    expect(label).toContain('Average');
    expect(label).toContain('broken into 2 parts');
    expect(label).toContain('300 seconds');
  });

  it('keeps the table short enough to be read rather than mirroring the drawing', async () => {
    mounted = await open(indoorRide());
    const rows = queryAll(document, 'table.oyl-data-table tbody tr');
    // Two series, so twice the table size — and far short of 600 points each.
    expect(rows.length).toBeLessThan(CHART_POINTS);
    expect(rows.length).toBeGreaterThan(0);
  });
});

describe('the states that are not a ride', () => {
  it('says there is no local store rather than claiming the ride is missing', async () => {
    mounted = await open(undefined);
    expect(document.body.textContent).toContain('No local store on this browser');
    // And still offers a way out, which a dead end would not.
    expect(queryAll(document, 'a[href]').length).toBeGreaterThan(0);
  });

  it('says no ride has that id, without confirming whether one exists elsewhere', async () => {
    mounted = await open(indoorRide(), 'no-such-ride');
    expect(document.body.textContent).toContain('No ride on this device has that id');
    // Deliberately not "that ride belongs to somebody else": the store's reads
    // are athlete-scoped, so distinguishing the two would confirm the id names
    // a real ride.
    expect(document.body.textContent).not.toContain('belongs to');
  });

  it('says a read failed rather than rendering an empty ride', async () => {
    const port = indoorRide();
    const broken: StubDetail = {
      ...port,
      store: {
        ...port.store,
        getActivity: () => Promise.reject(new Error('the database is closed')),
      },
    };
    mounted = await open(broken);
    expect(document.body.textContent).toContain('Could not read this ride');
    expect(document.body.textContent).toContain('the database is closed');
  });

  it('says a ride has nothing to chart when it stored no streams', async () => {
    const port = stubDetail(ATHLETE, {
      activity: stubActivity({ elapsedTime: seconds(60) }),
      channels: {},
      laps: [],
    });
    mounted = await open(port);
    expect(document.body.textContent).toContain('no per-second data stored on this device');
    expect(queryAll(document, 'svg.oyl-trace')).toHaveLength(0);
  });
});

describe('the lap table', () => {
  it('lists the laps in the order they were ridden, numbered from one', async () => {
    mounted = await open(indoorRide());
    const rows = queryAll(document, 'table.oyl-table tbody tr');
    expect(rows).toHaveLength(2);
    // #1312: the page marks the best lap in the row's own header. The stub's
    // two laps took the same time, and the earlier of two equal laps is it
    // (`detail/LapsTable.test.tsx` holds the rule's other cases).
    expect(rows[0]?.querySelector('th')?.textContent).toBe('1 · Best lap');
    expect(rows[1]?.querySelector('th')?.textContent).toBe('2');
  });

  it('says a ride has no laps rather than rendering an empty table', async () => {
    const port = stubDetail(ATHLETE, {
      activity: stubActivity(),
      channels: { power: powerSeries(60) },
      laps: [],
    });
    mounted = await open(port);
    expect(document.body.textContent).toContain('no laps recorded');
    expect(queryAll(document, 'table.oyl-table')).toHaveLength(0);
  });
});

describe('the workout-block table — #1319', () => {
  const headings = () =>
    queryAll<HTMLElement>(document, 'h3').map((heading) => heading.textContent ?? '');

  it('lists a ride’s workout blocks under their own heading, after the laps', async () => {
    const port = stubDetail(ATHLETE, {
      activity: stubActivity({
        rideFacts: {
          workoutBlocks: [
            {
              outcome: 'cut-short',
              block: { kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) },
              startedAt: unixSeconds(1_760_000_000),
              elapsedTime: seconds(300),
              movingTime: seconds(300),
            },
            { outcome: 'skipped', block: { kind: 'free-ride', seconds: seconds(300) } },
          ],
        },
      }),
      channels: { power: powerSeries(60) },
      laps: [stubLap(0)],
    });
    mounted = await open(port);
    const shown = headings();
    expect(shown.indexOf('Workout blocks')).toBeGreaterThan(shown.indexOf('Laps'));
    const table = queryAll<HTMLElement>(document, 'table').find((each) =>
      each.querySelector('caption')?.textContent?.startsWith('Workout blocks'),
    );
    const rows = queryAll<HTMLElement>(table!, 'tbody th').map((cell) => cell.textContent);
    expect(rows).toEqual(['1 · Cut short', '2 · Skipped']);
  });

  it('shows nothing of it for a ride with no workout', async () => {
    mounted = await open(indoorRide());
    expect(headings()).not.toContain('Workout blocks');
    // #3670: neither the chart nor the sentence said in its place.
    expect(document.querySelector('[data-oyl-workout-blocks-chart]')).toBeNull();
    expect(document.body.textContent).not.toContain(NO_WORKOUT_THRESHOLD);
  });

  /** The ride's blocks table, by its caption. */
  const blocksTable = (): HTMLElement | undefined =>
    queryAll<HTMLElement>(document, 'table').find((each) =>
      each.querySelector('caption')?.textContent?.startsWith('Workout blocks'),
    );

  it('#3670: a ride with blocks and its threshold draws the chart, then the unchanged table', async () => {
    await import('../detail/WorkoutBlocksChart');
    const port = stubDetail(ATHLETE, {
      activity: stubActivity({
        rideFacts: { workoutBlocks: SEVEN_BLOCKS, workoutThreshold: FIXTURE_WORKOUT_THRESHOLD },
      }),
      channels: { power: powerSeries(60) },
      laps: [stubLap(0)],
    });
    mounted = await open(port);
    for (let turn = 0; turn < 20; turn += 1) {
      if (document.querySelector('[data-oyl-workout-blocks-chart]') !== null) break;
      await settle();
    }
    const chart = document.querySelector('[data-oyl-workout-blocks-chart]');
    const table = blocksTable();
    expect(chart).not.toBeNull();
    expect(table).toBeDefined();
    expect(
      (chart as Element).compareDocumentPosition(table as Element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(queryAll<HTMLElement>(table!, 'tbody th')).toHaveLength(SEVEN_BLOCKS.length);
    expect(document.body.textContent).not.toContain(NO_WORKOUT_THRESHOLD);
  });

  it('#3670: a ride with blocks and no threshold says why there is no chart, and keeps the table', async () => {
    await import('../detail/WorkoutBlocksChart');
    const port = stubDetail(ATHLETE, {
      activity: stubActivity({ rideFacts: { workoutBlocks: SEVEN_BLOCKS } }),
      channels: { power: powerSeries(60) },
      laps: [stubLap(0)],
    });
    // Nothing stands in for the threshold the ride did not record.
    mounted = await open(port);
    await settle();
    expect(document.querySelector('[data-oyl-workout-blocks-chart]')).toBeNull();
    expect(document.body.textContent).toContain(NO_WORKOUT_THRESHOLD);
    expect(blocksTable()).toBeDefined();
  });
});

describe('a trace is not left converted into the units the rider has left (#238)', () => {
  it('re-reads every open trace when the preference changes', async () => {
    // ⚠️ **The defect this guards is invisible.** A `Trace` holds numbers that
    // have already been through `series.display` — miles per hour, or feet —
    // so a cache keyed on the channel alone keeps serving the *old* system's
    // numbers under the new system's axis label. The chart redraws, the label
    // changes, and the line does not move.
    const port = indoorRide();
    const view = await mount(reading(port, 'metric'));
    await settle();
    await settle();
    mounted = view;

    const before = [...port.channelReads];
    expect(before).toEqual(['power', 'heartRate', 'cadence']);

    await view.rerender(reading(port, 'imperial'));
    await settle();
    await settle();

    expect(port.channelReads).toEqual([...before, 'power', 'heartRate', 'cadence']);
  });

  it('renders the ride summary in the rider\u2019s units', async () => {
    const port = indoorRide();
    const view = await mount(reading(port, 'imperial'));
    await settle();
    await settle();
    mounted = view;

    // `stubActivity`'s distance in miles rather than kilometres. Read from the
    // summary list the view renders rather than from a helper, so a component
    // that converted the number and kept the old label fails here.
    const summary = document.querySelector('.oyl-ride-summary')?.textContent ?? '';
    expect(summary).toContain('mi');
    expect(summary).not.toContain('km');
  });
});

describe('a ride’s snapshots do not carry over to the next ride — #1063’s review', () => {
  it('moving from one ride’s page to another’s leaves the second ride’s section closed, and reads none of its pictures', async () => {
    const rideB = activityId('ride-2');
    const port = stubTwoRides(
      stubDetail(ATHLETE, {
        activity: stubActivity({ hasPosition: false }),
        channels: {},
        laps: [],
      }),
      stubDetail(ATHLETE, {
        activity: stubActivity({ id: rideB, name: 'Thursday evening', hasPosition: false }),
        channels: {},
        laps: [],
      }),
      rideB,
    );
    const calls: string[] = [];
    const snapshots: RideSnapshotsPort = {
      athleteId: ATHLETE_A,
      store: {
        countRideSnapshots: (_owner, ride) => {
          calls.push(`count:${ride}`);
          return Promise.resolve(2);
        },
        listRideSnapshots: (owner, ride) => {
          calls.push(`list:${ride}`);
          return Promise.resolve([snapshotFor(owner, ride), snapshotFor(owner, ride)]);
        },
        deleteRideSnapshot: () => Promise.resolve(false),
      },
      objectUrls: { create: () => 'blob:test/1', revoke: () => undefined },
      holdSecureWindow: () => () => undefined,
    };
    const section = (): HTMLDetailsElement => {
      const found = [...document.querySelectorAll('details')].find(
        (each) => each.querySelector('summary')?.textContent === snapshotCountText(2),
      );
      if (found === undefined) throw new Error('no snapshot section');
      return found;
    };
    mounted = await mount(
      <ActivityDetailView port={port} activityId={RIDE} snapshots={snapshots} />,
    );
    await settle();
    await settle();
    await act(async () => {
      section().open = true;
      section().dispatchEvent(new Event('toggle'));
      await Promise.resolve();
    });
    await settle();
    expect(calls).toContain(`list:${RIDE}`);

    calls.length = 0;
    await mounted.rerender(
      <ActivityDetailView port={port} activityId={rideB} snapshots={snapshots} />,
    );
    await settle();
    await settle();
    expect(document.body.textContent).toContain('Thursday evening');
    expect(section().open).toBe(false);
    expect(calls).toStrictEqual([`count:${rideB}`]);
    expect(document.querySelectorAll('img')).toHaveLength(0);
  });
});

describe('#2068 — the stacked charts, read back from the real store (docs/agents/quality-gate.md §5)', () => {
  /** Turns of the event loop a real-store read may take before the test gives up (#575's bound). */
  const READ_TURNS = 200;
  const SAMPLES = 1800;

  async function until(done: () => boolean, what: string): Promise<void> {
    for (let turn = 0; !done(); turn += 1) {
      if (turn >= READ_TURNS) {
        throw new Error(`${what} after ${String(READ_TURNS)} turns`);
      }
      await settle();
    }
  }

  interface DrawnChart {
    readonly channel: string | null;
    readonly paths: number;
    readonly times: readonly (string | null)[];
  }

  /**
   * Record a ride with `channels` through the store's public writes, open its
   * page on a connection nothing wrote on, scroll every chart into view, and
   * read what each one drew.
   */
  async function chartsOf(channels: readonly StreamChannel[]): Promise<readonly DrawnChart[]> {
    resetFixtureIds();
    const harness = createStoreHarness();
    const observers = installFakeIntersectionObserver();
    try {
      await seedAthletes(harness);
      const ride = await seedRide(harness, ATHLETE_A);
      await harness.write(async (store) =>
        store.putStreamSet(streamSetFor(ride, { sampleCount: SAMPLES, channels })),
      );
      await harness.discard();
      const store = openActivityStore(harness.databaseName);
      try {
        await import('../detail/TraceChart');
        mounted = await mount(
          <ActivityDetailView port={{ athleteId: ATHLETE_A, store }} activityId={ride.id} />,
        );
        await until(
          () => !(document.body.textContent ?? '').includes(READING_RIDE_TEXT),
          'the ride’s page was still reading its ride',
        );
        // Scrolled from the top to the bottom, one slot at a time.
        const slots = queryAll(document, '[data-oyl-trace-slot]');
        for (const slot of slots) {
          await observers.reveal([slot]);
          await until(
            () => slot.querySelector('svg.oyl-trace') !== null,
            `the ${slot.getAttribute('data-oyl-trace-slot') ?? ''} chart was still not drawn`,
          );
        }
        return slots.map((slot) => ({
          channel: slot.getAttribute('data-oyl-trace-slot'),
          paths: queryAll(slot, 'svg.oyl-trace path').length,
          times: queryAll(slot, '.oyl-trace-chart__times > div').map((each) => each.textContent),
        }));
      } finally {
        mounted?.unmount();
        mounted = undefined;
        store.close();
      }
    } finally {
      observers.restore();
      await harness.destroy();
    }
  }

  it('draws five charts for a ride with all five channels, each on the ride’s own time axis', async () => {
    const charts = await chartsOf(['power', 'heartRate', 'cadence', 'speed', 'altitude']);
    expect(charts.map((chart) => chart.channel)).toEqual([
      'power',
      'heartRate',
      'cadence',
      'speed',
      'altitude',
    ]);
    for (const chart of charts) {
      expect(chart.paths, `${chart.channel ?? ''} drew no line`).toBeGreaterThanOrEqual(1);
      // 1 800 samples a second apart: the ride starts at 0:00 and ends at 30:00.
      expect(chart.times[0]).toBe('0:00');
      expect(chart.times.at(-1)).toBe('30:00');
    }
  });

  it('draws four for the same ride with no cadence — the control', async () => {
    const charts = await chartsOf(['power', 'heartRate', 'speed', 'altitude']);
    expect(charts.map((chart) => chart.channel)).toEqual([
      'power',
      'heartRate',
      'speed',
      'altitude',
    ]);
  });
});

/** `port`, with every read of `channel` refused as a corrupt blob would be. */
function failing(port: StubDetail, channel: StreamChannel): StubDetail {
  return {
    ...port,
    store: {
      ...port.store,
      getStreamChannel: (owner, id, asked) =>
        asked === channel
          ? Promise.reject(new Error('The stored channel is corrupt.'))
          : port.store.getStreamChannel(owner, id, asked),
    },
  };
}

describe('#2194 — a read that fails says so, never “Reading…” for good', () => {
  it('says the power chart and the power curve could not be read, and why', async () => {
    await import('../detail/PowerCurveChart');
    mounted = await open(failing(indoorRide(), 'power'));
    await settle();
    const slot = document.querySelector('[data-oyl-trace-slot="power"]');
    expect(slot?.textContent).toContain(
      'Could not read this ride’s power. The stored channel is corrupt.',
    );
    expect(slot?.textContent).not.toContain('Reading power');
    expect(slot?.querySelector('.oyl-status--warning')).not.toBeNull();
    // The owner's ruling of 2026-11-06: no chart-sized space under the warning.
    expect(slot?.classList.contains('oyl-trace-slot--failed')).toBe(true);
    expect(
      document
        .querySelector('[data-oyl-trace-slot="heartRate"]')
        ?.classList.contains('oyl-trace-slot--failed'),
    ).toBe(false);
    const curve = document.querySelector('[data-oyl-curve-slot]');
    expect(curve?.textContent).toContain(
      'Could not read this ride’s power, so its power curve cannot be drawn. The stored channel is corrupt.',
    );
    expect(curve?.textContent).not.toContain('Reading the power curve');
    // The channels that did read are drawn as ever.
    expect(
      document.querySelector('[data-oyl-trace-slot="heartRate"] svg.oyl-trace'),
    ).not.toBeNull();
  });

  it('says the distance could not be read when the speed would not, and stays on time', async () => {
    mounted = await open(
      failing(
        stubDetail(ATHLETE, {
          activity: stubActivity({ hasPosition: false }),
          channels: {
            power: powerSeries(600),
            speed: Array.from({ length: 600 }, () => metresPerSecond(10)),
          },
          laps: [],
        }),
        'speed',
      ),
    );
    await act(async () => {
      document
        .querySelector<HTMLInputElement>('input[name="oyl-trace-axis"][value="distance"]')
        ?.click();
      await Promise.resolve();
    });
    await settle();
    await settle();
    expect(document.body.textContent).toContain(
      'Could not read this ride’s speed, so its charts stay drawn against time. The stored channel is corrupt.',
    );
    expect(document.body.textContent).not.toContain('Reading the distance ridden');
    // The owner's ruling of 2026-11-06: said once, by the axis choice, and not
    // again in the speed slot, which keeps no chart's height either.
    expect(document.body.textContent?.split('Could not read this ride’s speed')).toHaveLength(2);
    const speed = document.querySelector('[data-oyl-trace-slot="speed"]');
    expect(speed?.textContent).toBe('');
    expect(speed?.classList.contains('oyl-trace-slot--failed')).toBe(true);
    expect(
      queryAll(
        document.querySelector('[data-oyl-trace-slot="power"]') as Element,
        '.oyl-trace-chart__times > div',
      ).map((each) => each.textContent),
    ).toEqual(['0:00', '5:00', '10:00']);
  });
});

describe('#2194 — the owner’s screenshot rulings of 2026-11-06', () => {
  it('says a failed speed read once on the time axis, in the speed slot and not at the axis choice', async () => {
    mounted = await open(
      failing(
        stubDetail(ATHLETE, {
          activity: stubActivity({ hasPosition: false }),
          channels: {
            power: powerSeries(600),
            speed: Array.from({ length: 600 }, () => metresPerSecond(10)),
          },
          laps: [],
        }),
        'speed',
      ),
    );
    await settle();
    await settle();
    expect(document.body.textContent?.split('Could not read this ride’s speed')).toHaveLength(2);
    expect(document.querySelector('[data-oyl-trace-slot="speed"]')?.textContent).toContain(
      'Could not read this ride’s speed. The stored channel is corrupt.',
    );
  });

  // #2261: that a failed slot keeps no chart's height is a layout claim, so it
  // is measured in the browser (`list-detail.browser.spec.ts` §"#2194 — a slot
  // whose read failed keeps no chart’s height"), not read off the stylesheet.
});

describe('#2081 — the ride’s power curve, beside the all-time one', () => {
  let observers: FakeIntersectionObservers | undefined;

  afterEach(() => {
    observers?.restore();
    observers = undefined;
  });

  /** A ride with a sprint in it: 30 s at 600 W, then 1 170 s at 150–209 W. */
  function sprintPower(): Samples<'power'> {
    return [...Array.from({ length: 30 }, () => watts(600)), ...powerSeries(1170)];
  }

  /** The curve's table, as rows of cells. */
  function curveTable(): string[][] {
    const table = document.querySelector('[data-oyl-curve-slot] table');
    return queryAll(table as Element, 'tbody tr').map((row) =>
      queryAll(row, 'td').map((cell) => cell.textContent ?? ''),
    );
  }

  async function openBoth(detail: StubDetail, analysis: StubAnalysis | undefined): Promise<void> {
    await import('../detail/TraceChart');
    await import('../detail/PowerCurveChart');
    mounted = await mount(
      <ActivityDetailView port={detail} activityId={RIDE} analysis={analysis} />,
    );
    await settle();
    await settle();
  }

  it('draws the ride’s curve from the power chart’s own read, and reads the library only once it is in view', async () => {
    observers = installFakeIntersectionObserver();
    const power = sprintPower();
    const activity = stubActivity({ hasPosition: false });
    const detail = stubDetail(ATHLETE, { activity, channels: { power }, laps: [] });
    const other = stubActivity({ id: activityId('ride-2'), hasPosition: false });
    const analysis = stubAnalysis(ATHLETE, [
      { activity, power },
      { activity: other, power: Array.from({ length: 4000 }, () => watts(260)) },
    ]);
    await openBoth(detail, analysis);

    const slot = document.querySelector('[data-oyl-curve-slot]');
    expect(slot?.querySelector('h3')?.textContent).toBe('Power curve');
    await observers.reveal([document.querySelector('[data-oyl-trace-slot="power"]') as Element]);
    await settle();
    expect(slot?.textContent).toContain('Reading the power curve…');
    expect(analysis.channelReads).toEqual([]);

    await observers.reveal([slot as Element]);
    await settle();
    await settle();
    // One decode of this ride's power, by its chart, and none more for the curve.
    expect(detail.channelReads).toEqual(['power']);
    expect([...analysis.channelReads].sort()).toEqual(['ride-1:power', 'ride-2:power']);
    expect(slot?.querySelector('svg.oyl-curve')).not.toBeNull();
    const rows = curveTable();
    expect(rows[0]).toEqual(['5s', '600', '600']);
    expect(rows.find((row) => row[0] === '30s')).toEqual(['30s', '600', '600']);
    // The other ride held 260 W for an hour; this one is only twenty minutes long.
    expect(rows.find((row) => row[0] === '20min')?.slice(2)).toEqual(['260']);
    expect(rows.at(-1)).toEqual(['1h', '—', '260']);
    expect(queryAll(slot as Element, 'thead th').map((cell) => cell.textContent)).toEqual([
      'Duration',
      'This ride (W)',
      'All-time best (W)',
    ]);
  });

  it('says the all-time line rests on the most recent rides only, when the library is longer than the read', async () => {
    const power = sprintPower();
    const activity = stubActivity({ hasPosition: false });
    const rides = Array.from({ length: 201 }, (_, index) => ({
      activity: stubActivity({ id: activityId(`old-${String(index)}`), hasPosition: false }),
      power: Array.from({ length: 10 }, () => watts(100)),
    }));
    await openBoth(
      stubDetail(ATHLETE, { activity, channels: { power }, laps: [] }),
      stubAnalysis(ATHLETE, [{ activity, power }, ...rides]),
    );
    const slot = document.querySelector('[data-oyl-curve-slot]');
    expect(slot?.textContent).toContain(
      'The all-time line is your best across the 200 most recent rides',
    );
  });

  it('says nothing of a cut-short library when every ride was read', async () => {
    const power = sprintPower();
    const activity = stubActivity({ hasPosition: false });
    await openBoth(
      stubDetail(ATHLETE, { activity, channels: { power }, laps: [] }),
      stubAnalysis(ATHLETE, [{ activity, power }]),
    );
    expect(document.querySelector('[data-oyl-curve-slot]')?.textContent).not.toContain(
      'most recent rides',
    );
  });

  it('asks for the power chart too when the curve is scrolled to first', async () => {
    observers = installFakeIntersectionObserver();
    const detail = stubDetail(ATHLETE, {
      activity: stubActivity({ hasPosition: false }),
      channels: {
        power: sprintPower(),
        heartRate: Array.from({ length: 1200 }, () => beatsPerMinute(140)),
      },
      laps: [],
    });
    await openBoth(detail, undefined);
    await observers.reveal([document.querySelector('[data-oyl-curve-slot]') as Element]);
    await settle();
    await settle();
    expect(detail.channelReads).toEqual(['power']);
    expect(document.querySelector('[data-oyl-curve-slot] svg.oyl-curve')).not.toBeNull();
  });

  it('draws the ride’s line alone with no analysis port, and no section for a ride with no power', async () => {
    await openBoth(
      stubDetail(ATHLETE, {
        activity: stubActivity({ hasPosition: false }),
        channels: { power: sprintPower() },
        laps: [],
      }),
      undefined,
    );
    expect(curveTable()[0]).toEqual(['5s', '600']);
    expect(queryAll(document, '[data-oyl-curve-slot] svg path')).toHaveLength(1);
    mounted?.unmount();

    await openBoth(
      stubDetail(ATHLETE, {
        activity: stubActivity({ hasPosition: false }),
        channels: { heartRate: Array.from({ length: 600 }, () => beatsPerMinute(140)) },
        laps: [],
      }),
      stubAnalysis(ATHLETE, []),
    );
    expect(document.querySelector('[data-oyl-curve-slot]')).toBeNull();
    expect(document.body.textContent).not.toContain('Power curve');
  });

  it('still draws the ride’s line, and says why, when the library will not read', async () => {
    const activity = stubActivity({ hasPosition: false });
    const analysis = stubAnalysis(ATHLETE, [{ activity, power: sprintPower() }]);
    const broken: StubAnalysis = {
      ...analysis,
      store: {
        ...analysis.store,
        listActivitySummaries: () => Promise.reject(new Error('the database is closed')),
      },
    };
    await openBoth(
      stubDetail(ATHLETE, { activity, channels: { power: sprintPower() }, laps: [] }),
      broken,
    );
    const slot = document.querySelector('[data-oyl-curve-slot]');
    expect(slot?.textContent).toContain(
      'Could not read your all-time bests, so only this ride’s line is drawn. the database is closed',
    );
    expect(curveTable()[0]).toEqual(['5s', '600']);
  });
});

describe('#2081 — the curve equals Analysis’ bests table, read back from the real store', () => {
  const READ_TURNS = 200;

  async function until(done: () => boolean, what: string): Promise<void> {
    for (let turn = 0; !done(); turn += 1) {
      if (turn >= READ_TURNS) {
        throw new Error(`${what} after ${String(READ_TURNS)} turns`);
      }
      await settle();
    }
  }

  /** Analysis' bests table as `[duration label, watts]`, its hidden clock reading taken off. */
  async function bestsTable(port: Parameters<typeof AnalysisView>[0]['port']): Promise<string[][]> {
    mounted = await mount(<AnalysisView port={port} />);
    const table = (): HTMLTableElement | undefined =>
      queryAll<HTMLTableElement>(document, 'table').find((each) =>
        (each.querySelector('caption')?.textContent ?? '').startsWith('Best average power over'),
      );
    await until(() => table() !== undefined, 'Analysis drew no bests table');
    const rows = queryAll(table() as Element, 'tbody tr').map((row) => [
      (row.querySelector('th')?.textContent ?? '').replace(/ \(.*\)$/, ''),
      row.querySelector('td')?.textContent ?? '',
    ]);
    mounted.unmount();
    mounted = undefined;
    return rows;
  }

  /** The ride page's curve table as `[duration label, this ride, all-time]`. */
  async function curveOf(
    port: Parameters<typeof ActivityDetailView>[0]['port'],
    id: string,
  ): Promise<string[][]> {
    await import('../detail/PowerCurveChart');
    mounted = await mount(
      <ActivityDetailView
        port={port}
        activityId={id}
        analysis={port as Parameters<typeof ActivityDetailView>[0]['analysis']}
      />,
    );
    const table = (): Element | null =>
      document.querySelector('[data-oyl-curve-slot] table thead th:nth-child(3)') === null
        ? null
        : document.querySelector('[data-oyl-curve-slot] table');
    await until(() => table() !== null, 'the ride’s page drew no curve with an all-time column');
    const rows = queryAll(table() as Element, 'tbody tr').map((row) =>
      queryAll(row, 'td').map((cell) => cell.textContent ?? ''),
    );
    mounted.unmount();
    mounted = undefined;
    return rows;
  }

  it('this ride’s line is the table for a library of that ride, and the all-time line is the library’s', async () => {
    resetFixtureIds();
    const harness = createStoreHarness();
    try {
      await seedAthletes(harness);
      // An hour and two minutes of power that rises and falls, so every
      // duration from five seconds to an hour has its own best.
      const first = await seedRide(harness, ATHLETE_A);
      const firstPower = Array.from({ length: 3720 }, (_unused, index) =>
        watts(150 + ((index * 37) % 211) + Math.round(80 * Math.sin(index / 300))),
      );
      await harness.write(async (store) =>
        store.putStreamSet({
          ...streamSetFor(first, { sampleCount: firstPower.length, channels: [] }),
          channels: { power: firstPower },
        }),
      );
      await harness.discard();
      let store = openActivityStore(harness.databaseName);
      const port = { athleteId: ATHLETE_A, store };
      const alone = await bestsTable(port);
      const before = await curveOf(port, first.id);
      store.close();

      const within = alone.filter(([label]) =>
        [
          '5s',
          '10s',
          '15s',
          '30s',
          '1min',
          '2min',
          '3min',
          '5min',
          '8min',
          '10min',
          '15min',
          '20min',
          '30min',
          '45min',
          '1h',
        ].includes(label ?? ''),
      );
      expect(within).toHaveLength(15);
      expect(before.map((row) => [row[0], row[1]])).toEqual(within);
      expect(before.map((row) => [row[0], row[2]])).toEqual(within);

      // A second ride, harder over the short durations: the ride's own line
      // stays, and the all-time line is the library's table again.
      const second = await seedRide(harness, ATHLETE_A);
      const secondPower = Array.from({ length: 900 }, () => watts(420));
      await harness.write(async (s) =>
        s.putStreamSet({
          ...streamSetFor(second, { sampleCount: secondPower.length, channels: [] }),
          channels: { power: secondPower },
        }),
      );
      await harness.discard();
      store = openActivityStore(harness.databaseName);
      const library = await bestsTable({ athleteId: ATHLETE_A, store });
      const after = await curveOf({ athleteId: ATHLETE_A, store }, first.id);
      store.close();
      const libraryWithin = library.filter(([label]) => within.some(([each]) => each === label));
      expect(after.map((row) => [row[0], row[1]])).toEqual(within);
      expect(after.map((row) => [row[0], row[2]])).toEqual(libraryWithin);
      expect(after.find((row) => row[0] === '5min')?.[2]).toBe('420');
    } finally {
      mounted?.unmount();
      mounted = undefined;
      await harness.destroy();
    }
  });
});

describe('#2081 — laps marked on every trace', () => {
  it('draws the ride’s laps as bands on each chart, at the same places', async () => {
    // Two ten-minute laps on a twenty-minute ride.
    mounted = await open(indoorRide());
    const charts = queryAll(document, 'svg.oyl-trace');
    expect(charts).toHaveLength(3);
    for (const chart of charts) {
      expect(
        queryAll(chart, 'rect.oyl-trace__lap').map((rect) => [
          rect.getAttribute('x'),
          rect.getAttribute('width'),
        ]),
      ).toEqual([['0.00', '300.00']]);
      expect(
        queryAll(chart, 'line.oyl-trace__lap-edge').map((line) => line.getAttribute('x1')),
      ).toEqual(['300.00']);
      expect(chart.getAttribute('aria-label')).toContain('2 laps are marked as bands.');
    }
  });

  it('draws no band on a ride with no laps', async () => {
    mounted = await open(
      stubDetail(ATHLETE, {
        activity: stubActivity({ hasPosition: false }),
        channels: { power: powerSeries(600) },
        laps: [],
      }),
    );
    expect(queryAll(document, 'svg.oyl-trace rect')).toHaveLength(0);
  });
});

describe('#2081 — the tap and hover read-out', () => {
  /** One pointer event on `svg`, at `clientX`. */
  async function pointer(
    svg: Element,
    type: 'pointerdown' | 'pointerup' | 'pointermove',
    clientX: number,
    pointerType: string,
  ): Promise<void> {
    await act(async () => {
      svg.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX, pointerType }));
      await Promise.resolve();
    });
  }

  /** A finger down and up again in one place: a tap (#2194). */
  async function tap(svg: Element, clientX: number): Promise<void> {
    await pointer(svg, 'pointerdown', clientX, 'touch');
    await pointer(svg, 'pointerup', clientX, 'touch');
  }

  function laidOut(svg: Element): void {
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      width: 600,
      right: 600,
      top: 0,
      bottom: 96,
      height: 96,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
  }

  it('moves the one cursor to a tap on any chart, and says every chart’s reading there', async () => {
    mounted = await open(indoorRide());
    const [, heartRate] = queryAll(document, 'svg.oyl-trace');
    laidOut(heartRate as Element);
    await tap(heartRate as Element, 151);
    await settle();
    // A quarter of a 1 200 s ride is 300 s, already on a 2 s step.
    const slider = document.querySelector<HTMLInputElement>('#oyl-trace-cursor');
    expect(slider?.value).toBe('302');
    expect(document.querySelector('output[for="oyl-trace-cursor"]')?.textContent).toBe(
      // Power's point 151 is samples 302 and 303 averaged: 152 W and 153 W.
      '5:02, lap 1: Power 153 W, Heart rate 142 bpm, Cadence 88 rpm',
    );
    expect(
      queryAll(document, 'svg.oyl-trace line.oyl-trace__cursor').map((line) =>
        line.getAttribute('x1'),
      ),
    ).toEqual(['151.00', '151.00', '151.00']);
    // Each chart's own reading, beside its title.
    expect(
      queryAll(document, '.oyl-trace-chart__reading').map((reading) => reading.textContent),
    ).toEqual(['153 W', '142 bpm', '88 rpm']);
  });

  it('snaps a tap between two steps to the slider’s step, so the slider and the line agree', async () => {
    mounted = await open(indoorRide());
    const [, heartRate] = queryAll(document, 'svg.oyl-trace');
    laidOut(heartRate as Element);
    await tap(heartRate as Element, 150.6);
    await settle();
    // 150.6 of 600 units is 301.2 s of 1 200; the nearest 2 s step is 302.
    expect(document.querySelector<HTMLInputElement>('#oyl-trace-cursor')?.value).toBe('302');
  });

  it('announces the read-out politely and whole, so a keyboard or screen-reader user hears it', async () => {
    mounted = await open(indoorRide());
    const output = document.querySelector('output[for="oyl-trace-cursor"]');
    expect(output?.getAttribute('aria-live')).toBe('polite');
    expect(output?.getAttribute('aria-atomic')).toBe('true');
    // The slider says the time alone; the output says the readings.
    await typeInto(document.querySelector('#oyl-trace-cursor') as HTMLInputElement, '700');
    await settle();
    expect(document.querySelector('#oyl-trace-cursor')?.getAttribute('aria-valuetext')).toBe(
      '11:40',
    );
  });

  it('moves the line under a hovering mouse at once, and says where only once it rests — #2194', async () => {
    mounted = await open(indoorRide());
    const [power] = queryAll(document, 'svg.oyl-trace');
    laidOut(power as Element);
    const output = (): string =>
      document.querySelector('output[for="oyl-trace-cursor"]')?.textContent ?? '';
    const before = output();
    expect(before.startsWith('0:00')).toBe(true);
    // A mouse crossing three steps on its way.
    for (const clientX of [100, 140, 151]) {
      await pointer(power as Element, 'pointermove', clientX, 'mouse');
    }
    // The line and the slider follow it…
    expect(document.querySelector<HTMLInputElement>('#oyl-trace-cursor')?.value).toBe('302');
    expect(
      queryAll(document, 'svg.oyl-trace line.oyl-trace__cursor').map((line) =>
        line.getAttribute('x1'),
      ),
    ).toEqual(['151.00', '151.00', '151.00']);
    // …and the polite read-out has not changed for any of the three steps.
    expect(output()).toBe(before);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, HOVER_SETTLE_MS + 50));
    });
    // Once it rests, it says where it rested, once.
    expect(output()).toBe('5:02, lap 1: Power 153 W, Heart rate 142 bpm, Cadence 88 rpm');
  });

  it('says a tap at once, and a hover still settling is not said after it — #2194', async () => {
    mounted = await open(indoorRide());
    const [power] = queryAll(document, 'svg.oyl-trace');
    laidOut(power as Element);
    const output = (): string =>
      document.querySelector('output[for="oyl-trace-cursor"]')?.textContent ?? '';
    await pointer(power as Element, 'pointermove', 100, 'mouse');
    await tap(power as Element, 151);
    expect(output().startsWith('5:02,')).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, HOVER_SETTLE_MS + 50));
    });
    expect(output().startsWith('5:02,')).toBe(true);
  });

  it('shows a dash, never a number, for a chart whose sensor gave nothing at the cursor', async () => {
    mounted = await open(indoorRide(powerSeries(1200, 400, 300)));
    await typeInto(document.querySelector('#oyl-trace-cursor') as HTMLInputElement, '500');
    await settle();
    expect(
      queryAll(document, '.oyl-trace-chart__reading').map((reading) => reading.textContent),
    ).toEqual(['—', '142 bpm', '88 rpm']);
  });
});

describe('#2081 — a distance axis beside time', () => {
  let observers: FakeIntersectionObservers | undefined;

  afterEach(() => {
    observers?.restore();
    observers = undefined;
  });

  /** Ten minutes at 10 m/s, then ten at 5 m/s: 9 km, two thirds of it in the first half. */
  function speedRide(): StubDetail {
    return stubDetail(ATHLETE, {
      activity: stubActivity({ hasPosition: false }),
      channels: {
        power: powerSeries(1200),
        speed: [
          ...Array.from({ length: 600 }, () => metresPerSecond(10)),
          ...Array.from({ length: 600 }, () => metresPerSecond(5)),
        ],
      },
      laps: [stubLap(0), stubLap(1)],
    });
  }

  const radio = (value: string): HTMLInputElement =>
    document.querySelector(`input[name="oyl-trace-axis"][value="${value}"]`) as HTMLInputElement;

  async function choose(value: string): Promise<void> {
    await act(async () => {
      radio(value).click();
      await Promise.resolve();
    });
    await settle();
    await settle();
  }

  it('is offered only for a ride with a speed channel, and time is the default', async () => {
    mounted = await open(indoorRide());
    expect(document.querySelector('input[name="oyl-trace-axis"]')).toBeNull();
    mounted.unmount();
    mounted = await open(speedRide());
    expect(document.querySelector('fieldset.oyl-segmented legend')?.textContent).toBe(
      'Draw the charts against',
    );
    expect(radio('time').checked).toBe(true);
    expect(radio('distance').closest('label')?.textContent).toBe(' Distance (km)');
  });

  it('redraws every chart against the distance ridden, its laps and cursor with it', async () => {
    mounted = await open(speedRide());
    await choose('distance');
    expect(radio('distance').checked).toBe(true);
    for (const chart of queryAll(document, '.oyl-trace-chart')) {
      expect(
        queryAll(chart, '.oyl-trace-chart__times > div').map((each) => each.textContent),
      ).toEqual(['0.0 km', '4.5 km', '9.0 km']);
      expect(chart.querySelector('.oyl-trace-chart__time-title')?.textContent).toBe(
        DISTANCE_AXIS_TITLE,
      );
      // The second lap starts at 10:00, 6 km in: two thirds of the way across.
      expect(chart.querySelector('line.oyl-trace__lap-edge')?.getAttribute('x1')).toBe('400.00');
    }
    await typeInto(document.querySelector('#oyl-trace-cursor') as HTMLInputElement, '600');
    await settle();
    expect(
      queryAll(document, 'svg.oyl-trace line.oyl-trace__cursor').map((line) =>
        line.getAttribute('x1'),
      ),
    ).toEqual(['400.00', '400.00']);
    expect(document.querySelector('output[for="oyl-trace-cursor"]')?.textContent).toBe(
      // The second half's 5 m/s starts at 10:00.
      '10:00, 6.0 km, lap 2: Power 151 W, Speed 18.0 km/h',
    );

    // And back.
    await choose('time');
    expect(
      queryAll(document, '.oyl-trace-chart__times > div')
        .map((each) => each.textContent)
        .slice(0, 3),
    ).toEqual(['0:00', '10:00', '20:00']);
  });

  it('reads nothing for it until it is chosen, and then only the speed chart’s own channel', async () => {
    observers = installFakeIntersectionObserver();
    const port = speedRide();
    mounted = await open(port);
    await observers.reveal([document.querySelector('[data-oyl-trace-slot="power"]') as Element]);
    await settle();
    expect(port.channelReads).toEqual(['power']);

    await choose('distance');
    // The speed chart, asked for by the choice although it is not yet in view, read once.
    expect(port.channelReads).toEqual(['power', 'speed']);
    expect(
      queryAll(
        document.querySelector('[data-oyl-trace-slot="power"]') as Element,
        '.oyl-trace-chart__times > div',
      ).map((each) => each.textContent),
    ).toEqual(['0.0 km', '4.5 km', '9.0 km']);
    await observers.reveal([document.querySelector('[data-oyl-trace-slot="speed"]') as Element]);
    await settle();
    expect(port.channelReads).toEqual(['power', 'speed']);
  });

  it('stays on time, and says why, for a ride whose speed covers no ground', async () => {
    mounted = await open(
      stubDetail(ATHLETE, {
        activity: stubActivity({ hasPosition: false }),
        channels: { speed: Array.from({ length: 600 }, () => metresPerSecond(0)) },
        laps: [],
      }),
    );
    await choose('distance');
    expect(document.body.textContent).toContain(
      'This ride’s speed covers no distance, so its charts stay drawn against time.',
    );
    expect(
      queryAll(document, '.oyl-trace-chart__times > div').map((each) => each.textContent),
    ).toEqual(['0:00', '5:00', '10:00']);
  });
});

describe('#2373 — a read that settles after the page has gone reaches no setter', () => {
  let observers: FakeIntersectionObservers | undefined;

  afterEach(() => {
    observers?.restore();
    observers = undefined;
  });

  /**
   * Count the reads of `window` from now on.
   *
   * React's `dispatchSetState` reads `window.event` to choose the update's
   * priority, which is the line the merge-queue failure threw from once the
   * environment had torn `window` down (run 42509922500). So a read of `window`
   * after the page has unmounted is a setter that ran: the observable end of the
   * defect, without reaching into React.
   */
  function countWindowReads(): { readonly reads: () => number; readonly restore: () => void } {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const held = globalThis.window;
    let reads = 0;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      get: () => {
        reads += 1;
        return held;
      },
    });
    return {
      reads: () => reads,
      restore: () => {
        if (original === undefined) {
          Reflect.deleteProperty(globalThis, 'window');
        } else {
          Object.defineProperty(globalThis, 'window', original);
        }
      },
    };
  }

  /**
   * #2375: the positive control for `countWindowReads`.
   *
   * That a setter reads `window` is a React internal (19.3.1's
   * `dispatchSetState`). If an upgrade stopped reading it, "no read after the
   * page had gone" would pass with the defect back. So each test also runs one
   * setter it knows of while the counter is installed, and asserts it counted.
   * The setter is called inside `act` and measured before `act` renders, so
   * the count is the setter's own and not the render that follows it.
   */
  async function expectASetterIsCounted(watch: { readonly reads: () => number }): Promise<void> {
    let setValue: ((value: number) => void) | undefined;
    function Probe(): JSX.Element {
      const [value, set] = useState(0);
      setValue = set;
      return <span>{value}</span>;
    }
    const probe = await mount(<Probe />);
    try {
      let counted = 0;
      await act(async () => {
        const before = watch.reads();
        setValue?.(1);
        counted = watch.reads() - before;
        await Promise.resolve();
      });
      expect(counted, 'the counter did not see a setter that ran').toBeGreaterThan(0);
      expect(probe.container.textContent).toBe('1');
    } finally {
      probe.unmount();
    }
  }

  it('does not set a trace, nor read the channels still to come, once the page is unmounted', async () => {
    observers = installFakeIntersectionObserver();
    const base = indoorRide();
    const asked: StreamChannel[] = [];
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const port: StubDetail = {
      ...base,
      store: {
        ...base.store,
        getStreamChannel: async (owner, id, channel) => {
          asked.push(channel);
          if (channel === 'power') {
            await held;
          }
          return base.store.getStreamChannel(owner, id, channel);
        },
      },
    };
    mounted = await open(port);
    await observers.reveal(
      ['power', 'heartRate', 'cadence'].map(
        (channel) => document.querySelector(`[data-oyl-trace-slot="${channel}"]`) as Element,
      ),
    );
    await settle();
    // The first channel's read is in flight, and the rider leaves.
    expect(asked).toEqual(['power']);
    mounted.unmount();
    mounted = undefined;

    const watch = countWindowReads();
    try {
      release?.();
      await settle();
      await settle();
      expect(watch.reads(), 'a setter ran after the page had unmounted').toBe(0);
      expect(asked, 'a channel was read after the page had unmounted').toEqual(['power']);
      await expectASetterIsCounted(watch);
    } finally {
      watch.restore();
    }
  });

  it('does not set the shared track once the page is unmounted', async () => {
    const port = outdoorRide([homeZone()]);
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const store = {
      ...port.store,
      listPrivacyZones: async (owner: typeof ATHLETE) => {
        await held;
        return port.store.listPrivacyZones(owner);
      },
    };
    mounted = await open({ ...port, store });
    const button = queryAll(document, 'button').find((each) =>
      each.textContent?.includes('Show what a shared copy would contain'),
    );
    if (button === undefined) throw new Error('no shared-view button');
    await act(async () => {
      button.click();
      await Promise.resolve();
    });
    mounted.unmount();
    mounted = undefined;

    const watch = countWindowReads();
    try {
      release?.();
      await settle();
      await settle();
      expect(watch.reads(), 'a setter ran after the page had unmounted').toBe(0);
      await expectASetterIsCounted(watch);
    } finally {
      watch.restore();
    }
  });

  it('shows the shared copy under StrictMode, which main.tsx renders in (#2375)', async () => {
    // StrictMode runs the unmount cleanup once before the real mount, so `gone`
    // is true at mount unless the effect sets it back. Without that reset the
    // shared copy is read and never shown.
    await import('../detail/TraceChart');
    const port = outdoorRide([homeZone()]);
    mounted = await mount(
      <StrictMode>
        <ActivityDetailView port={port} activityId={RIDE} />
      </StrictMode>,
    );
    await settle();
    await settle();
    await showSharedCopy();
    expect(port.zoneReads.length, 'the shared copy was never read').toBeGreaterThan(0);
    expect(document.body.textContent).toContain('Positions withheld');
  });

  it('reads a channel again when the page is shown after a cleanup cut its read short (#2375)', async () => {
    // An `<Activity>` hidden mid-read runs the unmount cleanup and keeps the
    // instance. The read that settles while it is hidden is dropped by its
    // generation, so the channel must not stay marked as asked for: shown
    // again, the page reads it once more rather than say "Reading …" for good.
    observers = installFakeIntersectionObserver();
    await import('../detail/TraceChart');
    const base = indoorRide();
    const asked: StreamChannel[] = [];
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const port: StubDetail = {
      ...base,
      store: {
        ...base.store,
        getStreamChannel: async (owner, id, channel) => {
          asked.push(channel);
          if (channel === 'power') {
            await held;
          }
          return base.store.getStreamChannel(owner, id, channel);
        },
      },
    };
    const page = (mode: 'visible' | 'hidden'): JSX.Element => (
      <Activity mode={mode}>
        <ActivityDetailView port={port} activityId={RIDE} />
      </Activity>
    );
    const powerSlot = (): Element =>
      document.querySelector('[data-oyl-trace-slot="power"]') as Element;
    mounted = await mount(page('visible'));
    await settle();
    await settle();
    await observers.reveal([powerSlot()]);
    await settle();
    expect(asked).toEqual(['power']);

    await mounted.rerender(page('hidden'));
    await settle();
    release?.();
    await settle();
    await settle();
    await mounted.rerender(page('visible'));
    await settle();
    await settle();

    expect(asked, 'the cut-short channel was not read again').toEqual(['power', 'power']);
    expect(powerSlot().querySelector('svg.oyl-trace')).not.toBeNull();
  });
});
