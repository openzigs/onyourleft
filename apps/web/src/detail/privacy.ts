// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What a **shared** copy of a ride's track contains — ADR 0004 decision B,
 * applied to the data rather than to the drawing.
 *
 * ## Why this exists at all in a milestone with no server
 *
 * Two rules from ADR 0004 point in apparently opposite directions, and both
 * are obeyed here:
 *
 * - **Decision E, and #51's export path**: *the athlete's own data is not
 *   obfuscated for the athlete*. A rider looking at their own ride sees their
 *   own track, whole. `transfer/export-activity.ts` says the same thing about
 *   the file it writes and deliberately performs no zone lookup.
 * - **Decision C**: *"The UI must explain the difference on the athlete's own
 *   activity rather than let them discover it."* A rider who has drawn a
 *   privacy zone is entitled to know what a published copy of this ride would
 *   actually contain — **before** publishing is possible, not after.
 *
 * So the detail view shows the true track and offers a *shared view*: the same
 * ride as a reader elsewhere would receive it. That preview is computed by this
 * file, and it is computed **on the data** — the trimmed points never reach the
 * component tree, let alone the DOM. ADR 0004 decision C: *"Client-side hiding
 * is not a control. A client that draws a trimmed line from a full payload has
 * protected nothing."* The same reasoning applies to a preview: a preview that
 * hides points in the renderer would teach the wrong shape to whichever issue
 * copies it, and #7's emit boundary is the one that must not get this wrong.
 *
 * ⚠️ **Phase 3 lifts this into the emit path; it does not reimplement it.**
 * When #7 gains a sync, the function that strips before transmission is this
 * one. That is why {@link sharedTrack} takes plain data and returns plain data,
 * and why the geodesy it rests on lives in `@onyourleft/domain` rather than
 * here: an instance enforcing the same rule in its response bodies (decision C,
 * "two layers, not one") must agree with the device about which points are
 * inside a disc.
 *
 * ## What this does not do
 *
 * It does not make a location private, and the view must not say that it does
 * — ADR 0004 decision B is explicit. It raises the cost of locating a home
 * from reading one file to solving a small geometry problem over many rides.
 */

import {
  distanceBetween,
  geographicPosition,
  type GeographicPosition,
  type Metres,
} from '@onyourleft/domain';
import type { PrivacyZoneRecord, Samples } from '@onyourleft/store';

import { POSITION_GAP_SECONDS } from '../transfer/track-distance';

/**
 * How far the trim radius is jittered, as a fraction of the zone's radius.
 *
 * ADR 0004 decision B: `u ∈ [−0.125, +0.125]`, **symmetric**. The interval is
 * two-sided and the ADR explains at length why a one-sided one is worse than
 * none: with `u ∈ [0, 0.25]` every emitted point lies at or outside the true
 * radius, so an observer takes the minimum over many rides and converges on `r`
 * from above with no error term. Symmetric noise costs nothing and removes the
 * bias.
 */
export const TRIM_JITTER_FRACTION = 0.125;

/**
 * The radius this activity is trimmed at for this zone.
 *
 * `r · (1 + u)` with `u` drawn deterministically from
 * `[−{@link TRIM_JITTER_FRACTION}, +{@link TRIM_JITTER_FRACTION}]`, keyed on
 * the pair. Same ride and same zone, same radius, forever — which is the
 * property the ADR asks for and the one a fresh `Math.random()` would destroy.
 *
 * ## Keyed, with a secret only this device holds (#4449)
 *
 * The draw is HMAC-SHA-256 of the pair under `key`, this device's trim key
 * (`@onyourleft/store` §`ensureTrimKey`: made once per athlete, kept,
 * non-extractable). ADR 0004 B asks for a *keyed* derivation, and until #4449
 * this was an unkeyed FNV-1a hash: anybody who knew the activity id and the
 * zone id could recompute the radius, and then the first emitted point said
 * exactly how far the zone's centre was. With the key, the jitter is
 * unknowable without this device, so the first point says only that the
 * centre is within a band an eighth of the radius either side of it.
 *
 * ⚠️ `Math.random` is not merely discouraged here; using it would make two
 * renders of the same preview disagree, and a rider watching the boundary move
 * would reasonably conclude the feature is broken. A new key does the same, so
 * the key is kept, and write-once.
 */
export async function trimRadius(
  radius: Metres,
  activityId: string,
  zoneId: string,
  key: CryptoKey,
): Promise<Metres> {
  // Separated, so that ("ab", "c") and ("a", "bc") are different keys and two
  // rides cannot share a draw by accident. Written as an escape rather than as
  // the character itself: #143 took an invisible C0 control out of a source file
  // in this repository once already.
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${activityId}\u001f${zoneId}`),
  );
  // The first 32 bits, unsigned and big-endian, as a fraction of 2³²: in
  // [0, 1), so the jitter is symmetric about zero as the ADR requires.
  const draw = new DataView(mac).getUint32(0) / 2 ** 32;
  const jitter = (draw * 2 - 1) * TRIM_JITTER_FRACTION;
  return (radius * (1 + jitter)) as Metres;
}

/** One emitted point: where it is, and which sample of the ride it came from. */
export interface TrackPoint {
  /** The index into the stored 1 Hz series, so a time can be recovered from it. */
  readonly index: number;
  readonly position: GeographicPosition;
}

/** One run of the track that may be drawn as a single line. */
export interface TrackSegment {
  readonly points: readonly TrackPoint[];
}

/** The ride's track as a reader elsewhere would receive it. */
export interface SharedTrack {
  /**
   * The emitted runs, in order.
   *
   * More than one means the recording has a hole in it ({@link gapSeconds}), or
   * the ride passed through a zone and came back out. The break between two
   * segments is a **gap** and ADR 0004 decision B requires a renderer never to
   * join across it. A chord drawn across that gap has a
   * perpendicular bisector through the zone's centre, which hands an observer
   * the thing the zone exists to hide.
   */
  readonly segments: readonly TrackSegment[];
  /** How many stored positions were withheld. A count, never a location. */
  readonly trimmedPoints: number;
  /**
   * The length of the **emitted** track, in metres.
   *
   * Summed within each segment and never across the break between two, so it
   * measures nothing about the trimmed part. ADR 0004 decision B item 4: with a
   * published total derived from the true track, `true − emitted` restores the
   * length of the trimmed prefix, and with a bearing that is the centre again.
   */
  readonly distance: Metres;
  /**
   * The sample index of the first emitted point, or `undefined` when the whole
   * ride was inside a zone.
   *
   * The published start time is this point's, not the ride's — decision B item
   * 3, "no activity started at earlier than the first emitted point".
   */
  readonly startsAtIndex?: number;
  /**
   * How many of the athlete's zones were applied.
   *
   * Carried so the view can distinguish "nothing was withheld because you have
   * no zones" from "nothing was withheld because this ride never went near
   * one". They read identically in every other field and mean opposite things
   * to a rider deciding whether to publish.
   */
  readonly zonesApplied: number;
}

export interface SharedTrackInput {
  /** Keys the jitter with each zone id. The activity's own id. */
  readonly activityId: string;
  /**
   * This device's trim key (#4449), which the jitter is drawn under
   * ({@link trimRadius}). Needed only when there is a zone, so a rider with
   * none makes no key; with a zone and no key, {@link sharedTrack} throws
   * rather than trim at a radius anybody could compute.
   */
  readonly trimKey?: CryptoKey;
  readonly latitude: Samples<'latitude'> | undefined;
  readonly longitude: Samples<'longitude'> | undefined;
  readonly zones: readonly PrivacyZoneRecord[];
}

/**
 * How many seconds from one fix to the next are a hole in this ride's track,
 * and not its ordinary spacing — #5297.
 *
 * The stored series has a slot a second, and a file with a point every five
 * seconds leaves four of every five empty. Until #5297 each empty slot ended
 * the line, so such a ride was all single points and nothing of it was drawn.
 *
 * **Twice the ride's own spacing**: long enough to have lost a fix. For a ride
 * with a point a second that is any empty slot, as it always was, so a tunnel
 * or a pause breaks a recorded ride's line exactly where it did. The spacing is
 * the step that nine in ten of the ride's are no longer than, not the median: a
 * recorder that writes only when something changes takes short steps in a bend
 * and long ones on a straight, and the straights are ridden too.
 *
 * Never more than {@link POSITION_GAP_SECONDS}, past which an import's distance
 * counts a hole as well.
 *
 * ⚠️ **Not for a track that a privacy zone is applied to.** See {@link sharedTrack}.
 */
function gapSeconds(
  latitude: Samples<'latitude'> | undefined,
  longitude: Samples<'longitude'> | undefined,
  length: number,
): number {
  const steps: number[] = [];
  let last: number | undefined;
  for (let index = 0; index < length; index += 1) {
    if (latitude?.[index] === undefined || longitude?.[index] === undefined) continue;
    if (last !== undefined) steps.push(index - last);
    last = index;
  }
  steps.sort((a, b) => a - b);
  const spacing = steps[Math.floor((steps.length - 1) * 0.9)] ?? 1;
  return Math.min(2 * spacing, POSITION_GAP_SECONDS + 1);
}

/**
 * The track a shared copy of this ride would carry.
 *
 * A point is withheld when it lies within any zone's jittered trim radius. A
 * sample with only one of the two coordinates is withheld too, and not as a
 * technicality: `streams.ts` records that the channels are separately absent,
 * so a half-position is a real stored shape, and a "position" assembled from
 * one real coordinate and a default zero is a point in the Gulf of Guinea that
 * no zone contains.
 *
 * Returns segments containing **only** emitted points. Nothing in the returned
 * value carries a withheld coordinate, in any field, which is what
 * `privacy.test.ts` asserts by walking the whole structure rather than by
 * checking the segments it expects to find.
 */
export async function sharedTrack(input: SharedTrackInput): Promise<SharedTrack> {
  const { activityId, latitude, longitude, zones, trimKey } = input;
  if (zones.length > 0 && trimKey === undefined) {
    throw new Error('a privacy zone is trimmed under the trim key, and none was given');
  }
  const length = Math.max(latitude?.length ?? 0, longitude?.length ?? 0);

  // Radii resolved once rather than per sample: `trimRadius` signs a string,
  // and a four-hour ride would sign it 14 400 times per zone otherwise.
  const discs = await Promise.all(
    zones.map(async (zone) => ({
      centre: zone.centre,
      radius: await trimRadius(zone.radius, activityId, zone.id, trimKey as CryptoKey),
    })),
  );

  // ⚠️ With a zone applied, any empty second ends the line, as it always did:
  // a step over empty seconds can cross a zone with no fix inside it, and a line
  // drawn over it would go through the zone (ADR 0004 decision B item 2). So
  // only a track that nothing is withheld from is joined by its own spacing.
  const gap = zones.length > 0 ? 2 : gapSeconds(latitude, longitude, length);
  const segments: TrackSegment[] = [];
  let current: TrackPoint[] = [];
  let trimmedPoints = 0;
  let distance = 0;

  const closeSegment = (): void => {
    if (current.length > 0) {
      segments.push({ points: current });
      current = [];
    }
  };

  for (let index = 0; index < length; index += 1) {
    const lat = latitude?.[index];
    const lon = longitude?.[index];
    if (lat === undefined || lon === undefined) {
      // Not counted as trimmed: nothing was withheld, there was never a
      // reading. Whether it is a gap is known at the next fix.
      continue;
    }
    const position = geographicPosition(lat, lon);
    if (discs.some((disc) => distanceBetween(position, disc.centre) <= disc.radius)) {
      trimmedPoints += 1;
      closeSegment();
      continue;
    }
    const previous = current.at(-1);
    if (previous !== undefined) {
      if (index - previous.index >= gap) {
        closeSegment();
      } else {
        distance += distanceBetween(previous.position, position);
      }
    }
    current.push({ index, position });
  }
  closeSegment();

  const first = segments[0]?.points[0];
  return {
    segments,
    trimmedPoints,
    distance: distance as Metres,
    zonesApplied: discs.length,
    ...(first === undefined ? {} : { startsAtIndex: first.index }),
  };
}
