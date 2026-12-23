// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  distanceBetween,
  geographicPosition,
  metres,
  routeProfile,
  unixSeconds,
  type RouteProfile,
} from '@onyourleft/domain';
import { decodeGpxRoute } from '@onyourleft/fit';
import { athleteId, privacyZoneId, type PrivacyZoneRecord } from '@onyourleft/store';
import { describe, expect, it } from 'vitest';

import { TRIM_JITTER_FRACTION } from '../detail/privacy';
import { coordinatesIn, roadEntersWidestZone, withinWidestZone } from '../privacy/boundaries';
import { ROUTE_SHARE_FAULT_TEXT } from '../routes/share';
import {
  MAXIMUM_ROOM_ROUTE_BYTES,
  ROOM_ROUTE_REFUSAL_TEXT,
  roomCourse,
  roomRouteFrom,
  routeDigest,
  sharedRoomRoute,
} from './share';

const METRES_PER_DEGREE_LATITUDE = 111_194.93;
const HOME = geographicPosition(degreesLatitude(51.5074), degreesLongitude(-0.1278));

/** A zone `centreMetresNorth` of HOME, and `centreMetresEast` of the route's line. */
function zone(centreMetresNorth: number, radius = 300, centreMetresEast = 0): PrivacyZoneRecord {
  return {
    id: privacyZoneId(`zone-${String(centreMetresNorth)}-${String(centreMetresEast)}`),
    athleteId: athleteId('athlete-a'),
    centre: geographicPosition(
      degreesLatitude(HOME.latitude + centreMetresNorth / METRES_PER_DEGREE_LATITUDE),
      degreesLongitude(
        HOME.longitude +
          centreMetresEast /
            (METRES_PER_DEGREE_LATITUDE * Math.cos((HOME.latitude * Math.PI) / 180)),
      ),
    ),
    radius: metres(radius),
    label: 'home',
    createdAt: unixSeconds(1),
  };
}

/** A route due north from HOME, climbing then falling, `length` metres long. */
function northRoute(length: number, every = 20, resolutionMetres?: number): RouteProfile {
  const points = [];
  for (let along = 0; along <= length; along += every) {
    points.push({
      position: geographicPosition(
        degreesLatitude(HOME.latitude + along / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(HOME.longitude),
      ),
      elevation: altitudeMetres(20 + (along < length / 2 ? along : length - along) * 0.04),
    });
  }
  return routeProfile(points, resolutionMetres === undefined ? {} : { resolutionMetres });
}

/** The furthest a 300 m zone's edge is ever drawn from its centre. */
const WIDEST = 300 * (1 + TRIM_JITTER_FRACTION);

describe('the route a room rides — #784', () => {
  it('shares a route clear of every zone as GPX with no name, and everybody rides what the GPX reads back as', () => {
    const route = { id: 'route-1', profile: northRoute(3_000) };
    const shared = sharedRoomRoute(route, [zone(10_000)]);
    if (shared.kind !== 'shared') throw new Error(`refused: ${shared.reason}`);
    expect(shared.gpx).not.toMatch(/<name>/);
    expect(shared.gpx).not.toMatch(/<time>/);
    // The profile the creator rides IS the one the file reads back as.
    const readBack = decodeGpxRoute(shared.gpx).profile;
    expect(shared.profile.totalDistance).toBe(readBack.totalDistance);
    expect(shared.profile.grades).toEqual(readBack.grades);
    expect(shared.course).toEqual(roomCourse(readBack));
    expect(shared.course.lengthMetres).toBeCloseTo(3_000, -1);
    expect(shared.course.grades[0]?.[0]).toBe(0);
  });

  it('refuses a route that starts inside a zone with the route share’s own sentence, and builds nothing', () => {
    const answer = sharedRoomRoute({ id: 'route-1', profile: northRoute(3_000) }, [zone(0)]);
    expect(answer).toEqual({ kind: 'refused', reason: 'start-in-a-zone' });
    expect(ROOM_ROUTE_REFUSAL_TEXT['start-in-a-zone']).toBe(
      ROUTE_SHARE_FAULT_TEXT['start-withheld'],
    );
  });

  it('refuses a route that ends inside a zone, or passes through one on the way', () => {
    const route = { id: 'route-1', profile: northRoute(3_000) };
    expect(sharedRoomRoute(route, [zone(3_000)])).toEqual({
      kind: 'refused',
      reason: 'end-in-a-zone',
    });
    expect(sharedRoomRoute(route, [zone(1_500)])).toEqual({
      kind: 'refused',
      reason: 'through-a-zone',
    });
  });

  it('refuses a route too long for the instance before a byte is sent', () => {
    // 200 km on the profile's 10 m grid: twenty thousand points, past 900 KiB of GPX.
    const answer = sharedRoomRoute({ id: 'long', profile: northRoute(200_000, 500) }, []);
    expect(answer).toEqual({ kind: 'refused', reason: 'too-long' });
    expect(MAXIMUM_ROOM_ROUTE_BYTES).toBe(900 * 1024);
  });

  it('refuses on the widest edge a zone can have, at the start, at the end and on the way, and shares just past it', () => {
    const route = { id: 'route-1', profile: northRoute(3_000) };
    // Each zone's centre is 330 m from the route: outside its 300 m radius,
    // inside the 337.5 m its edge can be drawn at.
    expect(WIDEST).toBe(337.5);
    expect(sharedRoomRoute(route, [zone(-330)])).toEqual({
      kind: 'refused',
      reason: 'start-in-a-zone',
    });
    expect(sharedRoomRoute(route, [zone(3_330)])).toEqual({
      kind: 'refused',
      reason: 'end-in-a-zone',
    });
    expect(sharedRoomRoute(route, [zone(1_000, 300, 330)])).toEqual({
      kind: 'refused',
      reason: 'through-a-zone',
    });
    // And at the radius the rider set, exactly.
    expect(sharedRoomRoute(route, [zone(-300)]).kind).toBe('refused');
    expect(sharedRoomRoute(route, [zone(1_000, 300, 300)]).kind).toBe('refused');
    // 345 m away is past every edge: the route is a room's.
    for (const clear of [zone(-345), zone(3_345), zone(1_000, 300, 345)]) {
      expect(sharedRoomRoute(route, [clear]).kind).toBe('shared');
    }
  });

  it('gives one answer for a route whatever its id', () => {
    // A route 320 m from a zone's centre, under a hundred ids: refused every time.
    const profile = northRoute(3_000);
    const answers = new Set<string>();
    for (let id = 0; id < 100; id += 1) {
      answers.add(sharedRoomRoute({ id: `route-${String(id)}`, profile }, [zone(-320)]).kind);
    }
    expect([...answers]).toEqual(['refused']);
  });

  it('refuses a route whose road passes within a zone’s widest edge between two of its points', () => {
    // A profile on a 100 m grid, and a zone level with the middle of one leg,
    // its centre a metre nearer the line than its widest edge reaches: the
    // road is within reach there, and neither end of the leg is.
    const profile = northRoute(3_000, 20, 100);
    const beside = zone(1_050, 300, WIDEST - 1);
    const nearest = Math.min(
      ...profile.positions.map((position) => distanceBetween(position, beside.centre)),
    );
    expect(nearest).toBeGreaterThan(WIDEST + 1);
    expect(withinWidestZone(coordinatesIn(profile.positions), beside)).toEqual([]);
    expect(roadEntersWidestZone(profile.positions, beside)).toBe(true);

    expect(sharedRoomRoute({ id: 'route-1', profile }, [beside])).toEqual({
      kind: 'refused',
      reason: 'through-a-zone',
    });
    // Two metres further out the road is clear of it, and the route is shared.
    const clear = zone(1_050, 300, WIDEST + 1);
    expect(roadEntersWidestZone(profile.positions, clear)).toBe(false);
    expect(sharedRoomRoute({ id: 'route-1', profile }, [clear]).kind).toBe('shared');
  });

  it('what departs comes nowhere within the widest edge of any zone the rider has, on a point or between two', () => {
    // One zone far away, and one just past its own widest edge from the road.
    const zones = [zone(10_000), zone(1_000, 300, 345)];
    const shared = sharedRoomRoute({ id: 'route-1', profile: northRoute(3_000) }, zones);
    if (shared.kind !== 'shared') throw new Error('refused');
    // The GPX is text, which the walk cannot read, so its points are read back
    // out of it and walked as the departing boundary they are.
    const road = decodeGpxRoute(shared.gpx).profile.positions;
    const points = coordinatesIn(road);
    expect(points.length).toBeGreaterThan(0);
    for (const each of zones) {
      expect(withinWidestZone(points, each)).toEqual([]);
      expect(roadEntersWidestZone(road, each)).toBe(false);
    }
    // Not vacuous: the same walk finds a zone the road does go through.
    expect(withinWidestZone(points, zone(1_500)).length).toBeGreaterThan(0);
    expect(roadEntersWidestZone(road, zone(1_000, 300, 330))).toBe(true);
  });
});

describe('a route that came from the room — #784', () => {
  it('rides a route whose bytes are the room’s routeRef, and refuses one that is not', async () => {
    const shared = sharedRoomRoute({ id: 'route-1', profile: northRoute(2_000) }, []);
    if (shared.kind !== 'shared') throw new Error('refused');
    const sha = await routeDigest(shared.gpx);
    const ridden = await roomRouteFrom(shared.gpx, sha, false);
    expect(ridden?.totalDistance).toBe(shared.profile.totalDistance);
    // One coordinate moved by a digit: not the room's route, not ridden.
    const tampered = shared.gpx.replace(/lat="51\.50740/, 'lat="51.50741');
    expect(tampered).not.toBe(shared.gpx);
    expect(await roomRouteFrom(tampered, sha, false)).toBeUndefined();
    expect(
      await roomRouteFrom('not a route', await routeDigest('not a route'), false),
    ).toBeUndefined();
  });

  it('does not ride a route whose line is longer than a route can be, though its digest is the room’s', async () => {
    // Two points on the equator 91 degrees of longitude apart: about 10 100 km.
    const long =
      '<gpx version="1.1"><trk><trkseg>' +
      '<trkpt lat="0" lon="0.25"><ele>1</ele></trkpt>' +
      '<trkpt lat="0" lon="91.25"><ele>1</ele></trkpt>' +
      '</trkseg></trk></gpx>';
    const sha = await routeDigest(long);
    expect(await roomRouteFrom(long, sha, false)).toBeUndefined();
    expect(await roomRouteFrom(long, sha, true)).toBeUndefined();
  });

  it.each([
    ['on the antimeridian', ['0', '180'], ['0', '-180']],
    ['at a pole', ['90', '0'], ['90', '1']],
    ['a hair apart', ['0', '0'], ['0', '0.0000000001']],
  ])('does not ride a route that is one place written as two: %s', async (_what, ...places) => {
    const points = places.map(
      ([latitude = '', longitude = '']) =>
        `<trkpt lat="${latitude}" lon="${longitude}"><ele>1</ele></trkpt>`,
    );
    const gpx = `<gpx version="1.1"><trk><trkseg>${points.join('')}</trkseg></trk></gpx>`;
    const sha = await routeDigest(gpx);
    expect(await roomRouteFrom(gpx, sha, false)).toBeUndefined();
    expect(await roomRouteFrom(gpx, sha, true)).toBeUndefined();
  });

  it('refuses to share a saved route whose line is one place, in a sentence of its own', () => {
    const saved = northRoute(200);
    const profile = { ...saved, positions: saved.positions.map(() => HOME) };
    expect(sharedRoomRoute({ id: 'route-1', profile }, [])).toEqual({
      kind: 'refused',
      reason: 'unreadable',
    });
  });
});
