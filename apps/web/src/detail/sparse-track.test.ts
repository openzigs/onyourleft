// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A ride whose file has a point every few seconds has a line on its map — #5297.
 *
 * Imported through the real importer into the real store, and read back as the
 * ride's page reads it: the two loaders, and then the geometry the map is
 * handed. All of it is in the synthetic `NULL-ISLAND` region (ADR 0004 G).
 */

import {
  degreesLatitude,
  degreesLongitude,
  distanceBetween,
  geographicPosition,
  metres,
  unixSeconds,
  type GeographicPosition,
} from '@onyourleft/domain';
import { privacyZoneId, type ActivityId, type PrivacyZoneRecord } from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { trackGeometry, type TrackGeometry } from '../map/track';
import { webCryptoDigest } from '../transfer/browser';
import { importActivityFiles } from '../transfer/import-batch';
import { bytesSource, IMPORT_CLOCK, sequentialActivityIds } from '../transfer/testing';

import { loadOwnTrack, loadSharedTrack } from './load';
import type { SharedTrack } from './privacy';

const METRES_PER_DEGREE = 111_194.93;
const SPEED = 8;
const RIDE_SECONDS = 600;

/** Where the rider is after `second` seconds: due north, at {@link SPEED}. */
function placeAt(second: number): GeographicPosition {
  return geographicPosition(
    degreesLatitude(0.1 + (second * SPEED) / METRES_PER_DEGREE),
    degreesLongitude(0.1),
  );
}

/** Every `spacing` seconds of the ride, and the last is its end. */
function every(spacing: number): number[] {
  return Array.from({ length: RIDE_SECONDS / spacing + 1 }, (_, index) => index * spacing);
}

/** A recorder that writes only when something changes: 1 s in a bend, up to 8 on a straight. */
function whenSomethingChanges(): number[] {
  const steps = [1, 1, 1, 2, 1, 3, 5, 8, 7, 4, 1, 2, 1, 6, 3];
  const seconds = [0];
  for (let index = 0; (seconds.at(-1) ?? 0) < RIDE_SECONDS; index += 1) {
    seconds.push((seconds.at(-1) ?? 0) + (steps[index % steps.length] ?? 1));
  }
  return seconds;
}

function gpx(seconds: readonly number[]): string {
  const points = seconds.map((second) => {
    const { latitude, longitude } = placeAt(second);
    const time = new Date(Date.UTC(2019, 0, 1, 7) + second * 1000).toISOString();
    return `<trkpt lat="${latitude.toFixed(7)}" lon="${longitude.toFixed(7)}"><time>${time}</time></trkpt>`;
  });
  return (
    '<?xml version="1.0"?><gpx version="1.1" creator="made up" xmlns="http://www.topografix.com/GPX/1/1">' +
    `<trk><trkseg>${points.join('')}</trkseg></trk></gpx>`
  );
}

function zoneAt(second: number, radius: number): PrivacyZoneRecord {
  return {
    id: privacyZoneId('zone'),
    athleteId: ATHLETE_A,
    centre: placeAt(second),
    radius: metres(radius),
    label: 'home',
    createdAt: unixSeconds(1),
  };
}

let harness: StoreHarness;

beforeEach(async () => {
  harness = createStoreHarness();
  await seedAthletes(harness);
});

afterEach(async () => {
  await harness.destroy();
});

async function imported(seconds: readonly number[], zone?: PrivacyZoneRecord): Promise<ActivityId> {
  return harness.write(async (store) => {
    if (zone !== undefined) await store.putPrivacyZone(zone);
    const report = await importActivityFiles({
      sources: [bytesSource('ride.gpx', gpx(seconds))],
      store,
      athleteId: ATHLETE_A,
      newActivityId: sequentialActivityIds(),
      now: () => IMPORT_CLOCK,
      digest: webCryptoDigest,
      timeZone: 'Etc/UTC',
    });
    const id = report.outcomes[0]?.activityId;
    if (id === undefined) throw new Error('the ride was not imported');
    return id;
  });
}

interface Read {
  readonly track: SharedTrack;
  /** What the map is handed. */
  readonly lines: TrackGeometry['coordinates'];
}

async function read(id: ActivityId, which: 'own' | 'shared'): Promise<Read> {
  const track = await harness.write(async (store) => {
    const port = { store, athleteId: ATHLETE_A };
    return which === 'own' ? loadOwnTrack(port, id) : loadSharedTrack(port, id);
  });
  if (track === undefined) throw new Error('the ride has no track');
  return { track, lines: trackGeometry(track.segments)?.coordinates ?? [] };
}

/** How near the drawn line, and not only its points, comes to `centre`. */
function nearest(lines: Read['lines'], centre: GeographicPosition): number {
  let near = Number.POSITIVE_INFINITY;
  for (const line of lines) {
    for (const [index, [lon, lat]] of line.entries()) {
      const [nextLon, nextLat] = line[index + 1] ?? [lon, lat];
      for (let part = 0; part <= 50; part += 1) {
        const at = geographicPosition(
          degreesLatitude(lat + ((nextLat - lat) * part) / 50),
          degreesLongitude(lon + ((nextLon - lon) * part) / 50),
        );
        near = Math.min(near, distanceBetween(at, centre));
      }
    }
  }
  return near;
}

const SPACINGS = [1, 2, 5, 10, 60] as const;

describe('a ride with a point every few seconds — #5297', () => {
  it.each(SPACINGS)('is one line with every point on it, at one every %i s', async (spacing) => {
    const seconds = every(spacing);
    const id = await imported(seconds);
    for (const which of ['own', 'shared'] as const) {
      const { track, lines } = await read(id, which);
      expect(lines.map((line) => line.length)).toEqual([seconds.length]);
      expect(track.distance).toBeCloseTo(RIDE_SECONDS * SPEED, 0);
    }
  });

  it('is one line when its points come as something changes', async () => {
    const seconds = whenSomethingChanges();
    const { lines } = await read(await imported(seconds), 'own');
    expect(lines.map((line) => line.length)).toEqual([seconds.length]);
  });

  it('is not joined over more than a minute, which an import counts as a hole too', async () => {
    const { lines, track } = await read(await imported(every(75)), 'own');
    expect(lines).toHaveLength(9);
    expect(track.distance).toBe(0);
  });
});

describe('a hole in the recording still breaks the line — #63', () => {
  it.each([1, 2, 5, 10])('one point lost, at one every %i s', async (spacing) => {
    const seconds = every(spacing).filter((second) => second !== 300);
    const { lines } = await read(await imported(seconds), 'own');
    expect(lines).toHaveLength(2);
  });

  it('a pause of half a minute, in a ride whose points come as something changes', async () => {
    const seconds = whenSomethingChanges().filter((second) => second < 300 || second > 330);
    const { lines } = await read(await imported(seconds), 'own');
    expect(lines).toHaveLength(2);
  });
});

describe('a very short ride', () => {
  it.each([
    ['one point', [0], [2]],
    ['two points', [0, 5], [2]],
    ['three points', [0, 5, 10], [3]],
    // The last is a run of its own, which the geometry writes as two positions.
    ['two points and one much later', [0, 5, 50], [2, 2]],
    ['two points more than a minute apart', [0, 61], [2, 2]],
  ] as const)('%s', async (_, seconds, expected) => {
    const { lines } = await read(await imported(seconds), 'own');
    expect(lines.map((line) => line.length)).toEqual(expected);
  });
});

describe('a privacy zone is never joined across — ADR 0004 decision B', () => {
  it.each([1, 2, 5, 10])('with points inside it, at one every %i s', async (spacing) => {
    const zone = zoneAt(300, 250);
    const id = await imported(every(spacing), zone);
    const { track, lines } = await read(id, 'shared');
    expect(track.trimmedPoints).toBeGreaterThan(0);
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(nearest(lines, zone.centre)).toBeGreaterThan(250 * 0.875);
  });

  it('with one point inside it, and the next a second away on each side', async () => {
    const seconds = [...every(10), 299, 301].sort((a, b) => a - b);
    const zone = zoneAt(300, 7);
    const { track, lines } = await read(await imported(seconds, zone), 'shared');
    expect(track.trimmedPoints).toBe(1);
    expect(nearest(lines, zone.centre)).toBeGreaterThan(7);
  });

  it.each([2, 5, 10, 60])(
    'with no point inside it, where the ride crosses it between two %i s apart',
    async (spacing) => {
      const zone = zoneAt(300 + spacing / 2, (spacing * SPEED) / 4);
      const id = await imported(every(spacing), zone);
      const { track, lines } = await read(id, 'shared');
      expect(track.trimmedPoints).toBe(0);
      expect(nearest(lines, zone.centre)).toBeGreaterThan(zone.radius);
      // The control: the rider's own view, which no zone applies to, is the
      // whole ride, and its line does go through there.
      const own = await read(id, 'own');
      expect(own.lines).toHaveLength(1);
      expect(nearest(own.lines, zone.centre)).toBeLessThan(1);
    },
  );
});
