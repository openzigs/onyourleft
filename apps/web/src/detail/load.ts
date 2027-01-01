// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The reads the detail view performs, in the order that keeps them cheap.
 *
 * #50's fourth acceptance criterion, as revised by owner decision D6: *a
 * summary view must not load a full 1 Hz stream*. There is no network in Phase
 * 1, so "transferred size" is the size of what crosses from the store into the
 * component tree, and the boundary is this file. It divides the work in two:
 *
 * 1. {@link loadOverview} — the activity record, the **stream summary** and the
 *    laps. Everything the panel at the top of the view shows. It decodes **not
 *    one sample**: `getStreamSetSummary` reads the small indexed row that ADR
 *    0011 split out for exactly this, so "how long, how far, which channels,
 *    how many bytes" costs a point lookup rather than a quarter of a megabyte
 *    of inflate.
 * 2. {@link loadTrace} — one channel, reduced to chart resolution before it is
 *    returned. Called once per chart the rider has scrolled to (#2068), and
 *    never for one they have not.
 *
 * `load.test.ts` counts the calls and the points rather than trusting this
 * comment: an overview that decoded a channel, or a chart handed 14 400 points,
 * fails there.
 */

import type {
  ActivityId,
  ActivityRecord,
  LapRecord,
  RideWriteUpRecord,
  SideCameraReportRecord,
  StreamSetSummary,
  Samples,
  UnitSystem,
} from '@onyourleft/store';

import type { PowerDurationCurve, Watts } from '@onyourleft/domain';

import { distanceProfile, DISTANCE_STEPS, type DistanceProfile } from './axis';
import { ridePowerCurve } from './curve';
import { sharedTrack, type SharedTrack } from './privacy';
import { trimKeyFor } from './trim-key';
import { CHART_POINTS, downsample, gapSamples, seriesFor, type TraceChannel } from './series';
import type { DetailPort } from './store-port';

/** Everything the view shows before a single sample is decoded. */
export interface RideOverview {
  readonly activity: ActivityRecord;
  /** `undefined` for a ride with no stored streams at all — an imported summary, say. */
  readonly streams: StreamSetSummary | undefined;
  readonly laps: readonly LapRecord[];
  /** The side camera's report on this ride (#388). See {@link SideCameraOverview}. */
  readonly sideCamera: SideCameraOverview;
  /** The model's write-up saved with this ride (#805). See {@link WriteUpOverview}. */
  readonly writeUp: WriteUpOverview;
}

/**
 * What the ride's page knows about a model's write-up (#805).
 *
 * - `none` — nobody has asked a model about this ride, or nothing was kept.
 * - `saved` — the row, NOT yet screened: `write-up.ts` §`shownWriteUp` screens
 *   it again before a word of it is shown.
 * - `unreadable` — there is a row and it would not decode. Said in words, as
 *   `SideCameraOverview`'s is, because hiding it would look exactly like `none`.
 */
export type WriteUpOverview =
  | { readonly kind: 'none' }
  | { readonly kind: 'saved'; readonly record: RideWriteUpRecord }
  | { readonly kind: 'unreadable' };

/**
 * What the ride's page knows about a side-camera report (#388).
 *
 * - `none` — the ordinary case: this ride was not filmed. The page shows no
 *   side-camera section at all (the owner's ruling: *"shown only for a ride
 *   with a side-camera session"*).
 * - `report` — the saved sentences.
 * - `unreadable` — there is a row and it would not decode. Said in words
 *   rather than hidden, because hiding it would look exactly like `none`.
 */
export type SideCameraOverview =
  | { readonly kind: 'none' }
  | { readonly kind: 'report'; readonly report: SideCameraReportRecord }
  | { readonly kind: 'unreadable' };

/**
 * The overview, or `undefined` when this athlete has no such ride.
 *
 * `undefined` covers both "no such id" and "that ride belongs to somebody
 * else", and deliberately does not distinguish them: the store's reads are
 * athlete-scoped, and a view that said "that ride is not yours" would confirm
 * the id names a real ride.
 */
export async function loadOverview(
  port: DetailPort,
  id: ActivityId,
): Promise<RideOverview | undefined> {
  const activity = await port.store.getActivity(port.athleteId, id);
  if (activity === undefined) {
    return undefined;
  }
  // Sequential rather than `Promise.all`, because the two below are pointless
  // if the activity is not there — and because IndexedDB serialises them
  // anyway, so the parallel spelling buys nothing but a wider failure surface.
  const streams = await port.store.getStreamSetSummary(port.athleteId, id);
  const laps = await port.store.listLaps(port.athleteId, id);
  const sideCamera = await readSideCamera(port, id);
  const writeUp = await readWriteUp(port, id);
  return { activity, streams, laps, sideCamera, writeUp };
}

/**
 * The ride's saved write-up, never throwing, for `readSideCamera`'s reason.
 * Exported because the page reads it again after a new one is saved (#805).
 */
export async function readWriteUp(port: DetailPort, id: ActivityId): Promise<WriteUpOverview> {
  try {
    const record = await port.store.getRideWriteUp(port.athleteId, id);
    return record === undefined ? { kind: 'none' } : { kind: 'saved', record };
  } catch {
    // Nothing of the error is read: the value it refused is a model's words.
    return { kind: 'unreadable' };
  }
}

/**
 * The ride's side-camera report, never throwing: a row that will not decode
 * must not take the rest of the ride's page with it.
 */
async function readSideCamera(port: DetailPort, id: ActivityId): Promise<SideCameraOverview> {
  try {
    const report = await port.store.getSideCameraReport(port.athleteId, id);
    return report === undefined ? { kind: 'none' } : { kind: 'report', report };
  } catch {
    // Nothing of the error is read: the store's decode error names a field,
    // and the value it refused is a sentence about somebody's body.
    return { kind: 'unreadable' };
  }
}

/** One channel, at chart resolution, in the unit it is read in. */
export interface Trace {
  readonly channel: TraceChannel;
  /**
   * The points a chart draws, already in display units, gaps preserved.
   *
   * At most {@link CHART_POINTS} of them however long the ride is — which is
   * the assertion #50's fourth criterion asks for.
   */
  readonly points: readonly (number | undefined)[];
  /** How much ride time one point covers. The x axis, without a per-point array. */
  readonly secondsPerPoint: number;
  /** The stored series' length, so the view can state the reduction it applied. */
  readonly sampleCount: number;
  /**
   * How many stored samples are missing.
   *
   * Counted on the **full** series before the reduction, because a gap shorter
   * than one bucket does not survive downsampling — `series.ts` records why
   * that is the right trade for the drawing and the wrong one for the total.
   */
  readonly missingSamples: number;
  /**
   * #2081: the ride's power curve, on the power trace only — computed here
   * from the full-resolution samples this read has already decoded, so the
   * curve costs the page no second inflate of the channel.
   */
  readonly curve?: PowerDurationCurve;
  /**
   * #2081: how far the rider had gone across the ride, on the speed trace
   * only — the canonical metres a second summed to {@link DISTANCE_STEPS}
   * steps before the display conversion, for the distance axis. A profile the
   * size of a chart, never the samples, and no second read of the channel.
   */
  readonly distance?: DistanceProfile;
}

/**
 * Read one channel and reduce it to chart resolution.
 *
 * `undefined` when the ride has no such channel — which is the ordinary case,
 * not a failure: an indoor ride has no altitude and a ride without a strap has
 * no heart rate.
 *
 * ⚠️ **The display conversion is applied after the reduction, and that is
 * sound only because every conversion in {@link seriesFor} is linear.** Speed's
 * is a multiplication by a constant, and #238's imperial readings are too —
 * miles per hour and feet are each one more constant factor — so the mean of
 * the converted values equals the converted mean exactly in both systems. A
 * future series with a non-linear reading — a logarithmic axis, a percentage
 * of a threshold — must convert first, and this comment is here so that
 * whoever adds one sees the constraint rather than discovers it as a wrong
 * average.
 */
export async function loadTrace(
  port: DetailPort,
  id: ActivityId,
  channel: TraceChannel,
  units: UnitSystem,
  targetPoints: number = CHART_POINTS,
  /** Seconds one stored sample covers (the stream summary's), for the distance profile and the points. */
  sampleInterval: number = 1,
): Promise<Trace | undefined> {
  const samples = await port.store.getStreamChannel(port.athleteId, id, channel);
  if (samples === undefined) {
    return undefined;
  }
  const series = seriesFor(channel, units);
  const reduced = downsample(samples, targetPoints);
  return {
    channel,
    points: reduced.map((value) => (value === undefined ? undefined : series.display(value))),
    // #2194: in true seconds, as the distance profile is, so the two agree at
    // any recording rate and not only at 1 Hz.
    secondsPerPoint: reduced.length === 0 ? 0 : (samples.length * sampleInterval) / reduced.length,
    sampleCount: samples.length,
    missingSamples: gapSamples(samples),
    ...(channel === 'power'
      ? { curve: ridePowerCurve(samples as readonly (Watts | undefined)[]) }
      : {}),
    ...(channel === 'speed'
      ? { distance: distanceProfile(samples, sampleInterval, DISTANCE_STEPS) }
      : {}),
  };
}

/**
 * The track a shared copy of this ride would carry — the *preview*, not what
 * the rider's own view draws.
 *
 * Reads the two position channels and the athlete's zones, and hands both to
 * {@link sharedTrack}, which is where every decision lives. `undefined` when
 * the ride has no position at all, which is the indoor case and half of what
 * this product will hold.
 *
 * ⚠️ **The withheld coordinates exist in this function's locals and nowhere
 * above it.** That is the whole shape of ADR 0004 decision C: the trimming is
 * applied to the payload, not by the renderer, so no component ever holds a
 * point inside a zone and no amount of poking at the DOM can recover one.
 */
export async function loadSharedTrack(
  port: DetailPort,
  id: ActivityId,
): Promise<SharedTrack | undefined> {
  return loadTrack(port, id, true);
}

/**
 * The rider's **own** track: every stored fix, split only where the recording
 * has a hole (`privacy.ts` §`gapSeconds`).
 *
 * The same function as the shared preview, called with no zones — which is the
 * whole point rather than a shortcut. ADR 0004 decision E and #51's export path
 * both say the athlete's own data is not obfuscated for the athlete, so this
 * trims nothing; and running it through {@link sharedTrack} anyway means the
 * two paths cannot disagree about **where a gap is**. A separate "just split
 * the stream" implementation is how one of them would later learn to join
 * across a hole and the other would not.
 *
 * ⚠️ **Not decimated.** A four-hour ride hands the map 14 400 positions. That
 * is well within what a vector renderer draws without complaint, and it is left
 * alone deliberately: simplifying a path is a cartographic decision with a hard
 * ordering constraint attached — **trim, then simplify, never the reverse** —
 * because a simplifier run first can leave a retained vertex inside a zone the
 * trim would have removed. Whoever adds one reads this line first.
 */
export async function loadOwnTrack(
  port: DetailPort,
  id: ActivityId,
): Promise<SharedTrack | undefined> {
  return loadTrack(port, id, false);
}

/**
 * The two position channels, segmented — with the athlete's zones applied or
 * not.
 *
 * `applyZones` decides whether this is the published copy or the rider's own,
 * and it is the *only* difference between them. The zone read is skipped
 * entirely when it is false, so opening a ride costs two channel reads and no
 * privacy-zone query.
 */
async function loadTrack(
  port: DetailPort,
  id: ActivityId,
  applyZones: boolean,
): Promise<SharedTrack | undefined> {
  const latitude: Samples<'latitude'> | undefined = await port.store.getStreamChannel(
    port.athleteId,
    id,
    'latitude',
  );
  const longitude: Samples<'longitude'> | undefined = await port.store.getStreamChannel(
    port.athleteId,
    id,
    'longitude',
  );
  if (latitude === undefined && longitude === undefined) {
    return undefined;
  }
  const zones = applyZones ? await port.store.listPrivacyZones(port.athleteId) : [];
  const trimKey = await trimKeyFor(port.store, port.athleteId, zones);
  return sharedTrack({
    activityId: id,
    latitude,
    longitude,
    zones,
    ...(trimKey === undefined ? {} : { trimKey }),
  });
}
