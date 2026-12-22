// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #73 criteria 2, 4 and 5 — the edit decision, the private default, and the
 * refusals a rider can act on.
 *
 * Asserted against the pure core rather than through a rendered component,
 * because every interesting case here is a *refusal* and a refusal asserted
 * through three layers is a refusal that could be coming from any of them.
 */

import { unixSeconds, metres } from '@onyourleft/domain';
import {
  athleteId,
  privacyZoneId,
  routeId,
  type PrivacyZoneRecord,
  type RouteRecord,
} from '@onyourleft/store';
import { degreesLatitude, degreesLongitude, geographicPosition } from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import {
  checkName,
  editRoute,
  importedRouteName,
  MAXIMUM_ROUTE_NAME_LENGTH,
  routeFromGpx,
} from './save';
import { keysEitherSide, testTrimKey } from '../detail/trim-key-testing';

/** The trim key every draw here is made under (#4449): fixed, so the radii are too. */
const KEY = await testTrimKey();

const ATHLETE = athleteId('athlete-a');
const NOW = unixSeconds(1_700_000_000);
const METRES_PER_DEGREE_LATITUDE = 111_194.93;
const HOME = geographicPosition(degreesLatitude(51.5074), degreesLongitude(-0.1278));

/** A GPX route running due north from `fromMetresNorth` of HOME. */
function gpx(lengthMetres: number, fromMetresNorth: number, name?: string): string {
  const points: string[] = [];
  for (let along = 0; along <= lengthMetres; along += 25) {
    const latitude = HOME.latitude + (fromMetresNorth + along) / METRES_PER_DEGREE_LATITUDE;
    points.push(
      `<rtept lat="${latitude.toFixed(7)}" lon="${HOME.longitude.toFixed(7)}"><ele>30</ele></rtept>`,
    );
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">',
    '<rte>',
    ...(name === undefined ? [] : [`<name>${name}</name>`]),
    ...points,
    '</rte>',
    '</gpx>',
  ].join('\n');
}

function imported(text: string, fileName = 'ride.gpx'): RouteRecord {
  const outcome = routeFromGpx(text, {
    id: routeId('route-1'),
    owner: ATHLETE,
    fileName,
    now: NOW,
  });
  if (outcome.status !== 'saved') throw new Error(`expected a route, got ${outcome.refusal.code}`);
  return outcome.record;
}

function zone(): PrivacyZoneRecord {
  return {
    id: privacyZoneId('home'),
    athleteId: ATHLETE,
    centre: HOME,
    radius: metres(500),
    label: 'home',
    createdAt: unixSeconds(1),
  };
}

describe('importing a route — #73 criterion 4', () => {
  it('is private, with no way for a caller to ask for anything else', () => {
    // The strongest form the criterion can take: a default that cannot be
    // overridden at the point of creation cannot be got wrong by a caller.
    expect(imported(gpx(2000, 2000)).visibility).toBe('private');
  });

  it('takes the file’s own name when it has one', () => {
    expect(imported(gpx(2000, 2000, 'Old mill loop')).name).toBe('Old mill loop');
  });

  it('falls back to the file name, and only then to a generic', () => {
    expect(imported(gpx(2000, 2000), 'Sunday morning.gpx').name).toBe('Sunday morning');
    // A list of things all called "Imported route" is a list nobody can use,
    // which is why the generic is last rather than first.
    expect(importedRouteName(undefined, '')).toBe('Imported route');
    expect(importedRouteName('  ', 'x.gpx')).toBe('x');
  });

  it('stamps createdAt and updatedAt from the instant it was handed', () => {
    // Passed in rather than read: this module may not consult a clock.
    const record = imported(gpx(2000, 2000));
    expect(record.createdAt).toBe(NOW);
    expect(record.updatedAt).toBe(NOW);
  });

  it('refuses a file that is not a route, keeping the importer’s own words as the detail — #4017', () => {
    const outcome = routeFromGpx('<?xml version="1.0"?>\n<gpx version="1.1"></gpx>', {
      id: routeId('route-1'),
      owner: ATHLETE,
      fileName: 'empty.gpx',
      now: NOW,
    });
    expect(outcome.status).toBe('refused');
    if (outcome.status !== 'refused') return;
    expect(outcome.refusal.code).toBe('not-a-route');
    expect(outcome.refusal.message).toBe('empty.gpx has no route in it that this app can follow.');
    expect(outcome.refusal.detail).toContain('<rte>');
  });

  it('says a route with no heights has none, and keeps the importer’s words — #4017', () => {
    const flat =
      '<?xml version="1.0"?>\n<gpx version="1.1"><rte>' +
      '<rtept lat="40" lon="-75"></rtept><rtept lat="40.01" lon="-75"></rtept>' +
      '</rte></gpx>';
    const outcome = routeFromGpx(flat, {
      id: routeId('route-1'),
      owner: ATHLETE,
      fileName: 'flat.gpx',
      now: NOW,
    });
    expect(outcome.status).toBe('refused');
    if (outcome.status !== 'refused') return;
    expect(outcome.refusal.message).toBe(
      'flat.gpx has no heights in it, so this app cannot make a route from it.',
    );
    expect(outcome.refusal.detail).toContain('elevation');
    // CLAUDE.md §6: a coordinate's value is in no message about the file.
    expect(`${outcome.refusal.message} ${outcome.refusal.detail ?? ''}`).not.toMatch(/40\.01|-75/);
  });

  it('keeps a route with a height no road is at, and drops that height — #4284', () => {
    // Before #4284, ±1e308 overflowed the profile to NaN and the UnitError that
    // followed was rethrown here, out of the import screen. The owner ruled on
    // PR #4294 that such a height is treated as missing, not as a bad file.
    const record = imported(gpx(2000, 2000).replace('<ele>30</ele>', '<ele>1e308</ele>'));
    expect(Math.max(...record.profile.elevations)).toBe(30);
  });

  it('refuses a route with no plausible height as having no elevation, naming no height — #4284', () => {
    const outcome = routeFromGpx(gpx(2000, 2000).replaceAll('<ele>30</ele>', '<ele>-32768</ele>'), {
      id: routeId('route-1'),
      owner: ATHLETE,
      fileName: 'void.gpx',
      now: NOW,
    });
    expect(outcome.status).toBe('refused');
    if (outcome.status !== 'refused') return;
    expect(outcome.refusal.code).toBe('not-a-route');
    expect(outcome.refusal.detail).toContain('no point in this route carries an elevation');
    expect(outcome.refusal.detail).not.toContain('32768');
  });

  it('refuses a file that is not readable at all in a plain sentence, the parser’s words as the detail — #4017', () => {
    const outcome = routeFromGpx('<gpx><rte><rtept lat="1"', {
      id: routeId('route-1'),
      owner: ATHLETE,
      fileName: 'broken.gpx',
      now: NOW,
    });
    expect(outcome.status).toBe('refused');
    if (outcome.status !== 'refused') return;
    expect(outcome.refusal.code).toBe('unreadable-file');
    expect(outcome.refusal.message).toBe('broken.gpx isn’t a route this app can read.');
    expect(outcome.refusal.detail).toBeDefined();
    expect(outcome.refusal.detail).not.toBe('');
    expect(outcome.refusal.message).not.toContain(outcome.refusal.detail ?? '');
  });
});

describe('naming', () => {
  it('requires one', () => {
    expect(checkName('   ')?.code).toBe('name-required');
    expect(checkName('Quarry climb')).toBeUndefined();
  });

  it('bounds it, and says the bound', () => {
    const fault = checkName('x'.repeat(MAXIMUM_ROUTE_NAME_LENGTH + 1));
    expect(fault?.code).toBe('name-too-long');
    expect(fault?.message).toContain(String(MAXIMUM_ROUTE_NAME_LENGTH));
  });
});

describe('editing — #73 criterion 2', () => {
  it('updates in place rather than versioning, keeping the id and the geometry', async () => {
    const stored = imported(gpx(2000, 2000));
    const outcome = await editRoute(
      stored,
      { name: 'Renamed', visibility: 'private', readAt: stored.updatedAt },
      unixSeconds(NOW + 60),
    );
    expect(outcome.status).toBe('saved');
    if (outcome.status !== 'saved') return;
    expect(outcome.record.id).toBe(stored.id);
    expect(outcome.record.profile).toBe(stored.profile);
    expect(outcome.record.name).toBe('Renamed');
    expect(outcome.record.createdAt).toBe(stored.createdAt);
    expect(outcome.record.updatedAt).toBe(unixSeconds(NOW + 60));
  });

  it('refuses when the stored route moved under the editor', async () => {
    // The whole of the concurrency story with no server: the editor hands back
    // the updatedAt it READ, and a mismatch means a second tab got there first.
    const stored = { ...imported(gpx(2000, 2000)), updatedAt: unixSeconds(NOW + 500) };
    const outcome = await editRoute(
      stored,
      { name: 'Renamed', visibility: 'private', readAt: NOW },
      unixSeconds(NOW + 600),
    );
    expect(outcome.status).toBe('refused');
    if (outcome.status !== 'refused') return;
    expect(outcome.refusal.code).toBe('edited-elsewhere');
    expect(outcome.refusal.message).toContain('nothing here has been saved');
  });

  it('compares the value read, not which timestamp is newer', async () => {
    // Two saves inside the same second is exactly the case a second tab
    // produces, and a "is the stored one newer" test would let them overwrite
    // each other silently.
    const stored = { ...imported(gpx(2000, 2000)), updatedAt: unixSeconds(NOW + 5) };
    const sameSecond = await editRoute(
      stored,
      { name: 'Renamed', visibility: 'private', readAt: NOW },
      unixSeconds(NOW + 5),
    );
    expect(sameSecond.status).toBe('refused');
  });

  it('always advances updatedAt, so two saves in one second do not look identical', async () => {
    const stored = imported(gpx(2000, 2000));
    const outcome = await editRoute(
      stored,
      { name: 'Renamed', visibility: 'private', readAt: stored.updatedAt },
      stored.updatedAt,
    );
    expect(outcome.status).toBe('saved');
    if (outcome.status !== 'saved') return;
    // Otherwise the next editor's token would match a route that HAD changed.
    expect(outcome.record.updatedAt).toBeGreaterThan(stored.updatedAt);
  });

  it('still refuses a blank name', async () => {
    const stored = imported(gpx(2000, 2000));
    const outcome = await editRoute(
      stored,
      { name: '  ', visibility: 'private', readAt: stored.updatedAt },
      unixSeconds(NOW + 60),
    );
    expect(outcome.status).toBe('refused');
    if (outcome.status !== 'refused') return;
    expect(outcome.refusal.code).toBe('name-required');
  });
});

describe('publishing — #73 criteria 5 and 6', () => {
  it('refuses to widen a route whose start is inside a privacy zone', async () => {
    // The route begins at home. Trimming would move its start, and a route with
    // a different start is not the route.
    const stored = imported(gpx(3000, 0));
    const outcome = await editRoute(
      stored,
      { name: stored.name, visibility: 'public', readAt: stored.updatedAt },
      unixSeconds(NOW + 60),
      [zone()],
      KEY,
    );
    expect(outcome.status).toBe('refused');
    if (outcome.status !== 'refused') return;
    expect(outcome.refusal.code).toBe('cannot-be-shared');
    expect(outcome.refusal.message).toContain('would not be this route');
  });

  it('refuses to widen a route that starts on a zone’s own radius, whichever trim key this device holds', async () => {
    const stored = imported(gpx(3000, zone().radius));
    const { below, above } = await keysEitherSide(zone().radius, stored.id, zone().id);
    for (const key of [below, above]) {
      const outcome = await editRoute(
        stored,
        { name: stored.name, visibility: 'public', readAt: stored.updatedAt },
        unixSeconds(NOW + 60),
        [zone()],
        key,
      );
      expect(outcome.status).toBe('refused');
      if (outcome.status !== 'refused') return;
      expect(outcome.refusal.code).toBe('cannot-be-shared');
    }
  });

  it('allows widening a route that never goes near a zone', async () => {
    const stored = imported(gpx(2000, 2000));
    const outcome = await editRoute(
      stored,
      { name: stored.name, visibility: 'public', readAt: stored.updatedAt },
      unixSeconds(NOW + 60),
      [zone()],
      KEY,
    );
    expect(outcome.status).toBe('saved');
    if (outcome.status !== 'saved') return;
    expect(outcome.record.visibility).toBe('public');
  });

  it('does not re-ask the question when an already-shared route is renamed', async () => {
    // Asking on every save would train a rider to click past it. The check is
    // at the moment of WIDENING, which is the moment the risk is taken.
    const shared: RouteRecord = { ...imported(gpx(3000, 0)), visibility: 'public' };
    const outcome = await editRoute(
      shared,
      { name: 'Renamed', visibility: 'public', readAt: shared.updatedAt },
      unixSeconds(NOW + 60),
      [zone()],
      KEY,
    );
    expect(outcome.status).toBe('saved');
  });

  it('narrowing back to private is never refused', async () => {
    const shared: RouteRecord = { ...imported(gpx(3000, 0)), visibility: 'public' };
    const outcome = await editRoute(
      shared,
      { name: shared.name, visibility: 'private', readAt: shared.updatedAt },
      unixSeconds(NOW + 60),
      [zone()],
      KEY,
    );
    expect(outcome.status).toBe('saved');
  });
});
