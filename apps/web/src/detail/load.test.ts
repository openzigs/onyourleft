// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #50's fourth and seventh acceptance criteria, at the layer where they are
 * decidable.
 *
 * - **Criterion 4**, as owner decision D6 revised it: *a summary view must not
 *   load a full 1 Hz stream*. There is no network, so the assertion is on the
 *   reads issued and the points returned rather than on bytes over a wire.
 * - **Criterion 7**: rendering a four-hour activity meets a stated
 *   interaction-latency budget, measured. The budget is stated in **work** —
 *   channels decoded, samples visited, points returned — because those are the
 *   numbers a slow machine cannot change. The wall clock is measured too, and
 *   what it is held to is recorded at that test.
 */

import {
  beatsPerMinute,
  degreesLatitude,
  degreesLongitude,
  distanceBetween,
  geographicPosition,
  metres,
  metresPerSecond,
  seconds,
  unixSeconds,
  watts,
} from '@onyourleft/domain';
import {
  activityId,
  athleteId,
  privacyZoneId,
  type PrivacyZoneRecord,
  type Samples,
} from '@onyourleft/store';
import { describe, expect, it } from 'vitest';

import { loadOverview, loadSharedTrack, loadTrace } from './load';
import { trimRadius } from './privacy';
import { CHART_POINTS } from './series';
import { stubActivity, stubDetail, stubLap } from './testing';

const ATHLETE = athleteId('athlete-a');
const RIDE = activityId('ride-1');

/** Four hours at 1 Hz — the ride #50's seventh criterion names. */
const FOUR_HOURS_OF_SAMPLES = 4 * 60 * 60;

function powerSeries(count: number, holeFrom = -1, holeLength = 0): Samples<'power'> {
  return Array.from({ length: count }, (_unused, index) =>
    index >= holeFrom && index < holeFrom + holeLength ? undefined : watts(150 + (index % 100)),
  );
}

function fourHourRide() {
  return stubDetail(ATHLETE, {
    activity: stubActivity({ elapsedTime: seconds(FOUR_HOURS_OF_SAMPLES) }),
    channels: {
      power: powerSeries(FOUR_HOURS_OF_SAMPLES),
      heartRate: Array.from({ length: FOUR_HOURS_OF_SAMPLES }, () => beatsPerMinute(142)),
    },
    laps: [stubLap(0), stubLap(1)],
  });
}

describe('loadOverview — the read a summary panel costs', () => {
  it('decodes not one sample', () => {
    // The criterion. The overview shows six numbers and a lap table, and none
    // of them is worth inflating a 29 KB blob for — which is exactly what
    // `getStreamSet` would have done and why the port does not offer it.
    const port = fourHourRide();
    return loadOverview(port, RIDE).then((overview) => {
      expect(overview).toBeDefined();
      expect(port.channelReads).toEqual([]);
    });
  });

  it('reads the stream summary exactly once, not once per channel', async () => {
    const port = fourHourRide();
    await loadOverview(port, RIDE);
    expect(port.summaryReads).toHaveLength(1);
  });

  it('carries the ride, its channels and its laps', async () => {
    const port = fourHourRide();
    const overview = await loadOverview(port, RIDE);
    expect(overview?.activity.name).toBe('Tuesday morning');
    expect(overview?.streams?.channels).toEqual(['power', 'heartRate']);
    expect(overview?.streams?.sampleCount).toBe(FOUR_HOURS_OF_SAMPLES);
    expect(overview?.laps).toHaveLength(2);
  });

  it('is undefined for a ride this athlete does not have, and reads nothing further', async () => {
    // Not "throws", and not a distinct "belongs to somebody else": the store's
    // reads are athlete-scoped, so the two are the same answer here — and a
    // message distinguishing them would confirm the id names a real ride.
    const port = fourHourRide();
    expect(await loadOverview(port, activityId('someone-elses'))).toBeUndefined();
    expect(port.summaryReads).toEqual([]);
    expect(port.channelReads).toEqual([]);
  });

  it('has no stream summary for a ride with no stored streams', async () => {
    const port = stubDetail(ATHLETE, { activity: stubActivity(), channels: {}, laps: [] });
    const overview = await loadOverview(port, RIDE);
    expect(overview?.streams).toBeUndefined();
  });
});

describe('loadTrace — one channel, at chart resolution', () => {
  it('hands back the chart width rather than the whole series', async () => {
    // 14 400 samples in, 600 points out. This is the number criterion 4 is
    // about: the DOM never sees the full series.
    const port = fourHourRide();
    const trace = await loadTrace(port, RIDE, 'power', 'metric');
    expect(trace?.points).toHaveLength(CHART_POINTS);
    expect(trace?.sampleCount).toBe(FOUR_HOURS_OF_SAMPLES);
    expect((trace?.points.length ?? 0) * 20).toBeLessThan(FOUR_HOURS_OF_SAMPLES);
  });

  it('reads exactly the one channel asked for', async () => {
    const port = fourHourRide();
    await loadTrace(port, RIDE, 'power', 'metric');
    expect(port.channelReads).toEqual(['power']);
  });

  it('says how much ride time one point covers', async () => {
    const port = fourHourRide();
    const trace = await loadTrace(port, RIDE, 'power', 'metric');
    expect(trace?.secondsPerPoint).toBe(FOUR_HOURS_OF_SAMPLES / CHART_POINTS);
  });

  it('counts missing samples on the stored series, not on the drawing', async () => {
    // A three-second dropout does not survive a 24-sample bucket — `series.ts`
    // records that as the right trade for the drawing. It must still be
    // counted, or the view would tell the rider nothing was lost.
    const port = stubDetail(ATHLETE, {
      activity: stubActivity(),
      channels: { power: powerSeries(FOUR_HOURS_OF_SAMPLES, 1000, 3) },
      laps: [],
    });
    const trace = await loadTrace(port, RIDE, 'power', 'metric');
    expect(trace?.missingSamples).toBe(3);
    expect(trace?.points.filter((point) => point === undefined)).toHaveLength(0);
  });

  it('keeps a gap long enough to matter', async () => {
    // Five minutes of a dropped strap, which is nine buckets at this
    // resolution. #50's second criterion needs this to reach the drawing.
    const port = stubDetail(ATHLETE, {
      activity: stubActivity(),
      channels: { power: powerSeries(FOUR_HOURS_OF_SAMPLES, 1000, 300) },
      laps: [],
    });
    const trace = await loadTrace(port, RIDE, 'power', 'metric');
    expect(trace?.missingSamples).toBe(300);
    expect((trace?.points ?? []).filter((point) => point === undefined).length).toBeGreaterThan(5);
  });

  it('is undefined for a channel the ride does not carry', async () => {
    // The ordinary case, not a failure: an indoor ride has no altitude.
    const port = fourHourRide();
    expect(await loadTrace(port, RIDE, 'altitude', 'metric')).toBeUndefined();
  });

  it('converts to display units, so the chart and the table read the same number', async () => {
    const port = stubDetail(ATHLETE, {
      activity: stubActivity(),
      channels: { speed: Array.from({ length: 4 }, () => metresPerSecond(10)) },
      laps: [],
    });
    const trace = await loadTrace(port, RIDE, 'speed', 'metric');
    // 10 m/s is 36 km/h. Stored metres per second reaching the chart unchanged
    // would draw a plausible-looking line against a "km/h" axis.
    expect(trace?.points).toEqual([36, 36, 36, 36]);
  });
});

describe('loadTrace — what the power and speed reads carry for #2081', () => {
  it('computes the power curve from the samples it already decoded, on a four-hour ride', async () => {
    const port = fourHourRide();
    const trace = await loadTrace(port, RIDE, 'power', 'metric');
    expect(port.channelReads).toEqual(['power']);
    // Five seconds to an hour, from the full series rather than the 600 points:
    // the best five seconds of 150 + (i mod 100) W is 247 W (245 to 249).
    expect(trace?.curve?.map((effort) => effort.duration)).toEqual([
      5, 10, 15, 30, 60, 120, 180, 300, 480, 600, 900, 1200, 1800, 2700, 3600,
    ]);
    expect(trace?.curve?.[0]?.power).toBe(247);
    expect(trace?.points).toHaveLength(CHART_POINTS);
  });

  it('sums the speed channel to a distance profile in metres, before the display conversion', async () => {
    const port = stubDetail(ATHLETE, {
      activity: stubActivity(),
      channels: { speed: Array.from({ length: 1200 }, () => metresPerSecond(10)) },
      laps: [],
    });
    const trace = await loadTrace(port, RIDE, 'speed', 'imperial', CHART_POINTS, 2);
    expect(port.channelReads).toEqual(['speed']);
    // 1 200 samples of 2 s at 10 m/s, in at most 600 steps: 24 km.
    expect(trace?.distance?.metres).toHaveLength(601);
    expect(trace?.distance?.metres.at(-1)).toBe(24_000);
    expect(trace?.distance?.secondsPerStep).toBe(4);
  });

  it('says how much ride time one point covers in true seconds, as the distance profile does — #2194', async () => {
    const port = stubDetail(ATHLETE, {
      activity: stubActivity(),
      channels: { speed: Array.from({ length: 1200 }, () => metresPerSecond(10)) },
      laps: [],
    });
    const trace = await loadTrace(port, RIDE, 'speed', 'metric', CHART_POINTS, 2);
    // 1 200 samples of 2 s in 600 points: 4 s a point, the profile's step —
    // not the 2 samples a point that is right only at 1 Hz.
    expect(trace?.secondsPerPoint).toBe(4);
    expect(trace?.secondsPerPoint).toBe(trace?.distance?.secondsPerStep);
  });

  it('carries neither on any other channel', async () => {
    const trace = await loadTrace(fourHourRide(), RIDE, 'heartRate', 'metric');
    expect(trace?.curve).toBeUndefined();
    expect(trace?.distance).toBeUndefined();
  });
});

describe('the four-hour budget — #50 criterion 7', () => {
  it('costs one decode per enabled series and 600 points each, however long the ride', async () => {
    // The budget stated as work rather than as time. A slow machine cannot
    // change any of these numbers, which is what makes them a gate rather than
    // a flake — the lesson #165 recorded when a wall-clock ratio failed CI on a
    // change that had not touched it.
    const port = fourHourRide();
    const overview = await loadOverview(port, RIDE);
    const traces = [];
    for (const channel of ['power', 'heartRate'] as const) {
      traces.push(await loadTrace(port, RIDE, channel, 'metric'));
    }

    expect(overview?.streams?.sampleCount).toBe(14_400);
    expect(port.channelReads).toEqual(['power', 'heartRate']);
    expect(port.summaryReads).toHaveLength(1);
    for (const trace of traces) {
      expect(trace?.points).toHaveLength(CHART_POINTS);
    }
    // The whole interaction hands 1 200 numbers to the renderer for a ride that
    // holds 28 800.
    const delivered = traces.reduce((total, trace) => total + (trace?.points.length ?? 0), 0);
    expect(delivered).toBe(2 * CHART_POINTS);
    expect(delivered * 10).toBeLessThan(2 * FOUR_HOURS_OF_SAMPLES);
  });

  it('completes well inside a stated wall-clock ceiling', async () => {
    // Measured over twenty runs on the machine this was written on: 0.47 ms
    // fastest, 0.91 ms median, 3.29 ms slowest. Held to 1 000 ms — roughly
    // three hundred times the slowest observation.
    //
    // The headroom is the point, not a lack of confidence. #165 is in this
    // repository because a budget with 33% headroom failed CI on a change that
    // had not touched it, and cost an afternoon proving so. What a ceiling this
    // loose still catches is the failure that matters: an implementation that
    // rescanned the series per bucket would take minutes here and miss by four
    // orders of magnitude. The tight numbers are the work counts above, which a
    // loaded runner cannot move.
    const port = fourHourRide();
    const started = performance.now();
    await loadOverview(port, RIDE);
    await loadTrace(port, RIDE, 'power', 'metric');
    await loadTrace(port, RIDE, 'heartRate', 'metric');
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('loadSharedTrack — the preview, and what it reads', () => {
  it('is undefined for a ride with no position at all', async () => {
    const port = fourHourRide();
    expect(await loadSharedTrack(port, RIDE)).toBeUndefined();
  });

  it('reads the two position channels and the zones, and nothing else', async () => {
    const port = stubDetail(ATHLETE, {
      activity: stubActivity({ hasPosition: true, distance: metres(1000) }),
      channels: {
        latitude: [51.5074, 51.5084] as unknown as Samples<'latitude'>,
        longitude: [-0.1278, -0.1278] as unknown as Samples<'longitude'>,
        power: powerSeries(2),
      },
      laps: [],
    });
    const track = await loadSharedTrack(port, RIDE);
    expect(track?.segments).toHaveLength(1);
    // The power channel is not read: the preview is about the track.
    expect(port.channelReads).toEqual(['latitude', 'longitude']);
  });

  it('reports no zones applied when the athlete has none', async () => {
    const port = stubDetail(ATHLETE, {
      activity: stubActivity({ hasPosition: true }),
      channels: {
        latitude: [51.5074] as unknown as Samples<'latitude'>,
        longitude: [-0.1278] as unknown as Samples<'longitude'>,
      },
      laps: [],
    });
    // "Nothing was withheld because you have no zones" and "nothing was
    // withheld because this ride never went near one" read identically in every
    // other field and mean opposite things to a rider deciding whether to
    // publish.
    expect((await loadSharedTrack(port, RIDE))?.zonesApplied).toBe(0);
  });
});

describe('loadSharedTrack — the trim key it draws a zone’s edge under (#4449)', () => {
  const HOME = geographicPosition(degreesLatitude(51.5074), degreesLongitude(-0.1278));
  /** One metre a sample, due north from home: the first emitted point says the radius to a metre. */
  const north = (count: number) => ({
    latitude: Array.from({ length: count }, (_unused, index) =>
      degreesLatitude(HOME.latitude + index / 111_194.93),
    ) as Samples<'latitude'>,
    longitude: Array.from({ length: count }, () =>
      degreesLongitude(HOME.longitude),
    ) as Samples<'longitude'>,
  });
  const home: PrivacyZoneRecord = {
    id: privacyZoneId('home'),
    athleteId: ATHLETE,
    centre: HOME,
    radius: metres(500),
    label: 'home',
    createdAt: unixSeconds(1),
  };
  const zoned = (zones: readonly PrivacyZoneRecord[]) =>
    stubDetail(
      ATHLETE,
      { activity: stubActivity({ hasPosition: true }), channels: north(800), laps: [] },
      zones,
    );

  it('makes no key for an athlete with no zone', async () => {
    const port = zoned([]);
    await loadSharedTrack(port, RIDE);
    await expect(port.store.getTrimKey(ATHLETE)).resolves.toBeUndefined();
  });

  it('makes the key on the first open, keeps it, and draws the same edge under it on the next', async () => {
    const port = zoned([home]);
    const first = await loadSharedTrack(port, RIDE);
    const kept = (await port.store.getTrimKey(ATHLETE))?.key;
    if (kept === undefined) throw new Error('the shared view made no trim key');
    // The edge is the radius drawn under THAT key: the first emitted point is
    // the first sample beyond it, to the metre.
    const radius = await trimRadius(home.radius, RIDE, home.id, kept);
    const { latitude, longitude } = north(800);
    const beyond = latitude.findIndex(
      (lat, index) =>
        distanceBetween(
          geographicPosition(lat ?? degreesLatitude(0), longitude[index] ?? degreesLongitude(0)),
          HOME,
        ) > radius,
    );
    expect(first?.startsAtIndex).toBe(beyond);
    // And the next open draws it again under the same key, not a new one.
    const second = await loadSharedTrack(port, RIDE);
    expect(second?.startsAtIndex).toBe(first?.startsAtIndex);
    expect((await port.store.getTrimKey(ATHLETE))?.key).toBe(kept);
  });
});

describe('the fixtures themselves', () => {
  it('builds a ride whose activity id and start are the ones the tests assume', () => {
    const activity = stubActivity();
    expect(activity.id).toBe(RIDE);
    expect(activity.startedAt).toBe(unixSeconds(1_760_000_000));
  });
});
