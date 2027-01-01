// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Every local boundary where data leaves the athlete's control, checked with
 * one property — and every boundary where it comes back to them, checked with
 * the opposite one.
 *
 * See [`boundaries.ts`](./boundaries.ts) for why the check walks the payload
 * instead of reading its fields, and why a sweep that trimmed everywhere would
 * be a failed acceptance criterion rather than a safe default.
 *
 * ## The enumeration fails closed
 *
 * A registry of boundaries is the hand-written list #34 warns about, so it is
 * checked against the files on disk: any module under `apps/web/src` named
 * `share.ts`, `privacy.ts` or `export-*.ts` must appear in {@link BOUNDARIES},
 * and every entry must name a file that is there. A new sharing surface turns
 * this red until somebody declares which direction it faces; a deleted one
 * turns it red rather than leaving an assertion that has stopped meaning
 * anything — the rule `LIC006` applies to `.spdx-exempt`, applied here.
 *
 * ⚠️ **What that convention cannot catch**, stated so nobody reads more into a
 * green run than it earns: a boundary in a file named something else. The file
 * name is the only signal available without a call-graph analysis, and a
 * convention that is checked is worth more than an analysis that is not — but
 * it is a convention, not a proof, and a reviewer adding a sharing path is the
 * remaining control.
 *
 * ⚠️ **And it has already been wrong once, in the pull request that introduced
 * it.** The first walk matched `export-*` and not `export.ts`, so
 * `routes/export.ts` — #74's head-unit export, in the tree since before any of
 * this — was outside the registry while #218's body said the registry failed
 * closed. The lesson is not "add the case"; it is that a *pattern* over file
 * names is the part of this that can be silently narrow, so a new boundary
 * whose name does not match is still a reviewer's job.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { decodeFitActivity, decodeGpx, decodeGpxRoute } from '@onyourleft/fit';
import {
  ATHLETE_A,
  createStoreHarness,
  indexedDbStoreFactory,
  resetFixtureIds,
  rideFor,
  routeFor,
  seedAthletes,
  streamSetFor,
} from '@onyourleft/store/testing';
import type { PrivacyZoneRecord } from '@onyourleft/store';
import { ensureDeviceSigningKey, privacyZoneId } from '@onyourleft/store';
import {
  beatsPerMinute,
  degreesLatitude,
  degreesLongitude,
  distanceBetween,
  geographicPosition,
  metres,
  type GeographicPosition,
  seconds,
  thresholdShare,
  unixSeconds,
} from '@onyourleft/domain';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { analysisRequestBody } from '../camera/analysis-transport';
import { sidePoseRequest } from '../camera/instance-pose';
import { capturedFrame } from '../camera/frame';
import { controlMessageText, phoneMessageFrom } from '../camera/side-link-messages';
import { cleanFrameBytes } from '../camera/testing';
import { sharedTrack } from '../detail/privacy';
import { routeShare } from '../routes/share';
import { sharedRoomRoute } from '../rooms/share';
import { exportActivity } from '../transfer/export-activity';
import { exportSharedActivity } from '../transfer/export-shared';
import { createInstancePort } from '../instance/instance-port';
import { createRoutingPort } from '../instance/routing-port';
import type { InstanceSend } from '../instance/instance-transport';
import { ensureLocalAthlete, LOCAL_ATHLETE } from '../local-athlete';
import { createInstanceAnalysis } from '../ride-analysis/instance-analysis';
import { scriptedJobs, startedWith, succeeded } from '../ride-analysis/instance-job-testing';
import { replanInput, replanRequest } from '../workout/replan-job';
import { planCorridor } from '../game/world-data/corridor';
import { resampleShape } from '../routing/elevation';
import { terrainHeights } from '../terrain/route-heights';
import { terrainArchiveFrom } from '../terrain/terrain-source';
import {
  buildTerrainArchive,
  fixtureDecode,
  FIXTURE_HEIGHT_TILE,
  placeInTile,
} from '../terrain/terrain-testing';
import { stripComments } from '../units/no-inline-units';
import { countingSource, type CountingSource } from '../world-data/archive-testing';
import { tileBounds } from '@onyourleft/map-features';
import { flatHeightTile } from '@onyourleft/map-features/testing';

import { coordinatesIn, insideZone, roadEntersWidestZone, withinWidestZone } from './boundaries';
import { testTrimKey } from '../detail/trim-key-testing';

/** The trim key every draw here is made under (#4449): fixed, so the radii are too. */
const KEY = await testTrimKey();

/** Small enough to be quick, long enough to enter a zone and leave it again. */
const SAMPLE_COUNT = 400;

/** 50 m, so a zone covers part of the fixture track rather than all of it. */
const ZONE_RADIUS_METRES = 50;

/**
 * Which way a payload is going.
 *
 * `departing` — for somebody else; no coordinate inside a zone.
 * `retained` — the athlete's own data, back to them; the true coordinates stay.
 */
type Direction = 'departing' | 'retained';

interface Boundary {
  /** Path relative to `apps/web/src`, matched against the files on disk. */
  readonly module: string;
  readonly what: string;
  readonly direction: Direction;
}

const BOUNDARIES: readonly Boundary[] = [
  {
    module: 'detail/privacy.ts',
    what: 'the track a shared copy of a ride carries',
    direction: 'departing',
  },
  {
    module: 'routes/share.ts',
    what: 'the geometry a shared copy of a route carries',
    direction: 'departing',
  },
  {
    module: 'routes/export.ts',
    what: "a saved route written to a file for the rider's own head unit",
    // Retained: it is the athlete's route going to the athlete's own Garmin.
    // `routes/share.ts` is the departing sibling and does trim; these two
    // being adjacent and opposite is exactly why the direction is declared
    // rather than inferred from the folder.
    direction: 'retained',
  },
  {
    module: 'transfer/export-everything.ts',
    what: 'every ride this athlete has, every picture they kept, and a manifest of everything else',
    // ⚠️ This entry was written because the registry demanded it. The file was
    // added in the same pull request as this test, and the "declares every
    // boundary module that exists" case went red the moment it landed — which
    // is the choke point doing its job on its own author, and worth recording
    // as the first time it fired for real rather than under a mutation.
    direction: 'retained',
  },
  {
    module: 'transfer/export-archive.ts',
    what: 'the same files as export-everything.ts in one .zip, which an app saves where the rider chooses (#5068)',
    // The rider's own copy, whole: `export-archive.test.ts` holds each file in
    // it to the bytes a browser downloads. The app's own copy is in a private
    // folder until it is saved, and is deleted however the save ends.
    direction: 'retained',
  },
  {
    module: 'camera/analysis-transport.ts',
    what: "one picture and a fixed question, sent to the rider's own computer on a press (#387)",
    // ⚠️ Departing, and the first departing boundary that crosses a network.
    // ADR 0029 D-9's table: *"A frame to the rider's own machine for analysis —
    // departing. It is leaving the athlete's control."* The walk below finds no
    // coordinate in any field around the picture; what it cannot do is look
    // inside the picture, which is why D-9 re-encodes it at capture — see
    // `boundaries.ts`' own header, and `analysis-transport.test.ts` for the key
    // set the body is pinned to.
    direction: 'departing',
  },
  {
    module: 'camera/side-link-transport.ts',
    what: 'commands and state words between the tablet and its side-camera phone (#529)',
    // ⚠️ Departing: it leaves this device for another, even one the same rider
    // owns (ADR 0033 D-3). What crosses is enumerated in
    // `camera/side-link-messages.ts`, and D-3's *"never across"* list — a
    // position among it — is asserted below by walking every message.
    direction: 'departing',
  },
  {
    module: 'instance/instance-transport.ts',
    what: 'a device’s public key, a signed statement and a display name, sent to an instance the rider chose (#777) — and since #784 a room’s route, which `rooms/share.ts` declares and checks',
    // ⚠️ Departing: an instance is somebody's server — the rider's own, the
    // project's, or a third party's (ADR 0036 D-3 (d)). A CONNECTION sends it
    // no position; the walk below reads every body a connection sends and
    // finds no coordinate at all. The route planner's waypoints (#2008) do
    // pass through this module, sealed, and `instance/routing-port.ts` is the
    // entry that declares and checks them.
    direction: 'departing',
  },
  {
    module: 'ride-analysis/instance-job.ts',
    what: 'a ride’s numbers, section by section, sent to the rider’s instance for a write-up when they ask (#1102)',
    // ⚠️ Departing: the rider's own instance is still somebody's server (ADR
    // 0036 D-3 (d)), and a hosted job goes on from there to a third party (ADR
    // 0046 D-9). #809's builder puts no coordinate, no altitude and no date in
    // the input at all, so the walk below finds none over a ride that crosses a
    // zone — stronger than a trim, and asserted on the body that is sent.
    direction: 'departing',
  },
  {
    module: 'workout/replan-job.ts',
    what: 'one summary of each block of a workout being ridden, sent to the rider’s instance while they have switched re-plans on for that ride (#1244)',
    // ⚠️ Departing: the rider's own instance is still somebody's server (ADR
    // 0036 D-3 (d)). What the builder writes is a block's duration, its mean
    // and highest heart rate, seconds in range, mean power as a share, cadence
    // and a count of rescues, with the plan's blocks and the rider's typed
    // goals (ADR 0048 D-10): there is no key a position could travel under,
    // and nothing that reaches the builder holds one — the session that fills
    // it is handed power, heart rate and cadence and nothing else. The case
    // below reads the body that is sent.
    direction: 'departing',
  },
  {
    module: 'instance/routing-port.ts',
    what: 'the waypoints of a route being drawn, and the line its climbing is asked along, sent sealed to the rider’s instance for roads and heights (#2008)',
    // ⚠️ Departing: the rider's own instance is still somebody's server (ADR
    // 0036 D-3 (d)), and this is the first boundary that sends it positions
    // on purpose — the places a rider means to ride. A leg with a waypoint in
    // a zone, or a line with any point in one, is REFUSED on the device before
    // a session is read (a leg missing its end is a different leg). The case
    // below reads what reached the routing engine behind the instance.
    direction: 'departing',
  },
  {
    module: 'camera/instance-pose.ts',
    what: 'one side-camera picture, sealed, sent to the rider’s instance while they have switched that on (#1106)',
    // ⚠️ Departing, and the first PICTURE that leaves the room for a server.
    // ADR 0029 D-9's table again: a frame for analysis is `departing`. The
    // rider's instance is somebody's server (ADR 0036 D-3 (d)), and with the
    // rider's second consent it sends the picture on to a hosted service by
    // name. The walk below finds no coordinate in any field around the
    // picture — the body has three keys and none can hold one — and cannot
    // look inside it, which is why `instance-pose.ts` refuses to send a
    // picture that still carries metadata (`instance-pose.test.ts`).
    direction: 'departing',
  },
  {
    module: 'rooms/share.ts',
    what: 'the route a room is made on, relayed to the riders its maker shares its code with (#784)',
    // ⚠️ Departing: the maker's own route, leaving their device for an
    // instance and the people they invite. It is REFUSED — not trimmed — when
    // any of it is inside one of their zones (a route missing a stretch is a
    // different route), and the case below reads the GPX that does leave.
    direction: 'departing',
  },
  {
    module: 'world-data/corridor-source.ts',
    what: 'byte ranges of the basemap archive around a route, asked for when the rider chooses or saves the route for the realistic world (#1539); and, in an open-world ride, the blocks round the rider, which follow the rider block by block for as long as the ride goes on (#2896, ADR 0090 D-4)',
    // ⚠️ Departing, and the first boundary whose payload carries NO
    // coordinate and is still a location. ADR 0054 D-6.2: a tile range is a
    // coarse location — the host can tell which z15 tiles were read, about
    // 0.8–1.1 km across — and it travels as byte offsets in a `Range` header,
    // not as a pair, so the walk below cannot fire on it. What protects the
    // rider on a ROUTE ride is that no tile touching a privacy zone is asked
    // for at all (D-6.3); the case below maps each requested tile back to its
    // bounds and checks every corner and edge point against the zone.
    // ⚠️ #2896, ADR 0090 R-7: an OPEN-WORLD ride reads through this module
    // too, and its read is a sequence that follows the rider: the start's
    // block and the eight round it, then each block the rider rides into
    // (D-2, D-4). It reads inside a privacy zone the same way as outside one
    // (R-3, the owner's Q2), so the hole the case below checks is a route
    // ride's alone; what an open-world read may ask for is a function of the
    // rider's block and nothing else (R-1), which
    // `game/world-data/area.test.ts` holds.
    direction: 'departing',
  },
  {
    module: 'terrain/terrain-source.ts',
    what: 'byte ranges of the terrain archive under a route being drawn or redrawn, asked for so the route has its climbs with no instance (#2013, ADR 0087 D-2.3); and, in an open-world ride, the height tiles round the rider, which follow the rider for as long as the ride goes on (#2899, ADR 0087 D-2.2)',
    // ⚠️ Departing, and like the corridor read its payload carries NO
    // coordinate and is still a location: the host can tell which z12 height
    // tiles were read, each about 7.5 to 9 km across. It travels as byte
    // offsets in a `Range` header, so the walk below cannot fire on it.
    // What protects the rider: a tile is far coarser than the map the planner
    // is drawing on the same screen, from the same host; the read is a
    // function of the tiles the line crosses and of nothing else, so it reads
    // inside a privacy zone the same way as outside one and shows no hole
    // (ADR 0090 R-1 and R-3, which ADR 0087 D-2.2 binds to every height
    // read); and with map tiles off nothing is asked at all. The case below,
    // "a drawn route's heights", holds the first two against a counting
    // archive, and `terrain/heights.test.ts` holds the switch.
    // ⚠️ #2899, ADR 0087 D-2.2: an OPEN-WORLD ride reads through this module
    // too, and its read follows the rider: the one to four z12 tiles that
    // hold the 3 × 3 blocks round them, at the start and then after each
    // block crossing's random wait of up to 30 s (ADR 0090 R-8). What it asks
    // for is a function of the rider's block alone (R-1), the same inside a
    // privacy zone (R-3), and nothing with map tiles off (R-6):
    // `game/open-world/heights.test.ts` holds each.
    direction: 'departing',
  },
  {
    module: 'routing/valhalla-browser-provider.ts',
    what: 'the routing graph’s tiles a drawn leg crosses, fetched by the in-browser engine from the graph’s host when no instance routes the leg (#2734, ADR 0097 D-4)',
    // ⚠️ Departing, and like the terrain read its payload carries NO
    // coordinate and is still a location: the SDK fetches each level-2 tile a
    // leg's search reaches as a file of its own, `tiles/2/…/<id>.gph`, so the
    // host can tell which 0.25° squares (about 28 × 22 km at mid-US
    // latitudes) a route crossed, and the request's path names the square.
    // The waypoints never leave the device: the engine runs in a worker here.
    // What protects the rider: a square is far coarser than the map on the
    // same screen, from the same host; the fetch is a function of the squares
    // the search reaches, so it reads inside a privacy zone the same way as
    // outside one and shows no hole; and with map tiles off nothing is fetched
    // at all (`valhalla-browser-provider.test.ts` §"with map tiles off").
    // `browser/routing.browser.spec.ts` holds that the engine asks no host but
    // the graph's. `docs/privacy-policy.md` and
    // `apps/mobile/src/android/data-safety.ts` say what it sends.
    direction: 'departing',
  },
  {
    module: 'transfer/export-activity.ts',
    what: "the athlete's own ride, written to a file they asked for",
    // ⚠️ Not a mistake, and the one entry in this table worth reading twice.
    // #35: "privacy zones protect the user from others, not from themselves."
    // An export that trimmed would hand the athlete a corrupted copy of their
    // own ride and call it a privacy feature.
    direction: 'retained',
  },
  {
    module: 'transfer/export-shared.ts',
    what: 'one ride as a FIT file for another service, saved on a press beside a link to that service’s upload page (#5064)',
    // ⚠️ Departing, and the sibling of the entry above: the same writer, over
    // the same ride, with what a zone covers taken out first (ADR 0004 E's
    // third row). This app sends it nowhere — the rider hands the file over in
    // their own browser — but it is made to be handed over, so the case below
    // reads the file's own bytes for a point inside a zone.
    direction: 'departing',
  },
];

const sourceRoot = new URL('../', import.meta.url);

/** Every `share.ts`, `privacy.ts` and `export-*.ts` under `apps/web/src`. */
function boundaryModulesOnDisk(): readonly string[] {
  const found: string[] = [];
  const walk = (directory: URL, prefix: string): void => {
    for (const entry of readdirSync(fileURLToPath(directory))) {
      const child = new URL(`${entry}${entry.includes('.') ? '' : '/'}`, directory);
      if (statSync(fileURLToPath(child)).isDirectory()) {
        walk(new URL(`${entry}/`, directory), `${prefix}${entry}/`);
        continue;
      }
      if (entry.endsWith('.test.ts') || entry.endsWith('.test.tsx')) {
        continue;
      }
      // ⚠️ `export.ts` as well as `export-*`. The first version of this walk
      // matched only the hyphenated form and silently missed
      // `routes/export.ts` — #74's head-unit export, a real boundary module
      // that had been in the tree the whole time. A registry that claims to
      // fail closed and does not is worse than no registry, because #218's
      // pull request said it did.
      // ⚠️ And `*-transport.ts` since #387: a module that sends something off
      // the device is a boundary by definition, and a name that says so is
      // the only signal this walk has. `privacy/no-network.test.ts` is the
      // stronger check — it pins WHICH module may send at all — and this one
      // makes that module declare which way it faces.
      // ⚠️ And `instance-job.ts` since #1102: the one builder of a write-up
      // job's request to the rider's instance, named for what it builds.
      // ⚠️ And `instance-pose.ts` since #1106: the one builder of a picture's
      // request to the rider's instance.
      // ⚠️ And `replan-job.ts` since #1244: the one builder of a re-plan's
      // request to the rider's instance, sent while a ride is in progress.
      // ⚠️ And `corridor-source.ts` since #1539: the one module that asks the
      // basemap archive for a route's corridor.
      // ⚠️ And `terrain-source.ts` since #2013: the one module that asks the
      // terrain archive for a height tile.
      // ⚠️ And `valhalla-browser-provider.ts` since #2734: the one module that
      // starts the in-browser routing engine, which fetches the graph's tiles.
      if (
        entry === 'valhalla-browser-provider.ts' ||
        entry === 'corridor-source.ts' ||
        entry === 'terrain-source.ts' ||
        entry === 'instance-pose.ts' ||
        entry === 'instance-job.ts' ||
        entry === 'replan-job.ts' ||
        entry === 'routing-port.ts' ||
        entry === 'share.ts' ||
        entry === 'privacy.ts' ||
        entry === 'export.ts' ||
        entry.startsWith('export-') ||
        entry.endsWith('-transport.ts')
      ) {
        found.push(`${prefix}${entry}`);
      }
    }
  };
  walk(sourceRoot, '');
  return found.sort();
}

/** A zone over the middle of a track, so the payload enters it and leaves. */
function zoneOver(
  positions: readonly { latitude: number; longitude: number }[],
): PrivacyZoneRecord {
  const middle = positions[Math.floor(positions.length / 2)];
  expect(middle).toBeDefined();
  return {
    id: privacyZoneId('zone-home'),
    athleteId: ATHLETE_A,
    centre: geographicPosition(
      degreesLatitude(middle?.latitude ?? 0),
      degreesLongitude(middle?.longitude ?? 0),
    ),
    radius: metres(ZONE_RADIUS_METRES),
    label: 'home',
    createdAt: unixSeconds(1_700_000_000),
  };
}

describe('the boundary registry is checked against the files on disk', () => {
  it('finds boundary modules at all', () => {
    // The vacuous pass: a walker that returned nothing would make the two
    // assertions below trivially true in both directions.
    expect(boundaryModulesOnDisk().length).toBeGreaterThanOrEqual(3);
  });

  it('declares every boundary module that exists', () => {
    const declared = new Set(BOUNDARIES.map((boundary) => boundary.module));
    const undeclared = boundaryModulesOnDisk().filter((module) => !declared.has(module));
    expect(
      undeclared,
      'a new sharing or export module must declare which direction it faces',
    ).toStrictEqual([]);
  });

  it('declares no boundary module that has gone', () => {
    const onDisk = new Set(boundaryModulesOnDisk());
    const stale = BOUNDARIES.map((boundary) => boundary.module).filter(
      (module) => !onDisk.has(module),
    );
    expect(stale, 'this entry names a module that is no longer there').toStrictEqual([]);
  });
});

describe('coordinatesIn finds a position wherever it sits', () => {
  const here = geographicPosition(degreesLatitude(51.5), degreesLongitude(-0.12));

  it('finds one at the top level', () => {
    expect(coordinatesIn(here)).toHaveLength(1);
  });

  it('finds one nested behind a field nobody thought about', () => {
    const found = coordinatesIn({ summary: { thumbnail: { centre: here } } });
    expect(found).toHaveLength(1);
    expect(found[0]?.path).toBe('$.summary.thumbnail.centre');
  });

  it('finds one inside an array', () => {
    expect(coordinatesIn({ points: [{ position: here }, { position: here }] })).toHaveLength(2);
  });

  it('does not mistake two numbers for a position', () => {
    // The documented limit, asserted rather than left as prose: a bare
    // [longitude, latitude] pair is not recognised and cannot be.
    expect(coordinatesIn({ bounds: [-0.12, 51.5] })).toStrictEqual([]);
  });

  it('ignores an object carrying only one of the two', () => {
    expect(coordinatesIn({ latitude: 51.5 })).toStrictEqual([]);
  });

  it('terminates on a cycle rather than hanging', () => {
    const cyclic: Record<string, unknown> = { position: here };
    cyclic['self'] = cyclic;
    expect(coordinatesIn(cyclic)).toHaveLength(1);
  });
});

describe('a departing payload carries no coordinate inside a privacy zone', () => {
  it('a shared ride does not, in any field', async () => {
    const ride = rideFor(ATHLETE_A, { hasPosition: true });
    const streams = streamSetFor(ride, { sampleCount: SAMPLE_COUNT });
    const latitude = streams.channels.latitude;
    const longitude = streams.channels.longitude;
    expect(latitude && longitude).toBeTruthy();
    const positions = (latitude ?? []).map((each, index) => ({
      latitude: each ?? 0,
      longitude: longitude?.[index] ?? 0,
    }));
    const zone = zoneOver(positions);

    const shared = await sharedTrack({
      trimKey: KEY,
      activityId: ride.id,
      latitude,
      longitude,
      zones: [zone],
    });

    // The fixture has to be one where trimming actually happened, or "nothing
    // inside the zone" is true because the zone was nowhere near the ride.
    expect(shared.trimmedPoints).toBeGreaterThan(0);
    // And something has to survive, or it is true because there is no payload.
    expect(shared.segments.flatMap((segment) => segment.points).length).toBeGreaterThan(0);

    const found = coordinatesIn(shared);
    expect(found.length).toBeGreaterThan(0);
    expect((await insideZone(found, zone, ride.id, KEY)).map((each) => each.path)).toStrictEqual(
      [],
    );
  });

  it('a ride’s file for another service does not, in any field — #5064', async () => {
    const harness = createStoreHarness();
    try {
      await seedAthletes(harness);
      const ride = rideFor(ATHLETE_A, { hasPosition: true });
      const streams = streamSetFor(ride, { sampleCount: SAMPLE_COUNT });
      const zone = zoneOver(
        (streams.channels.latitude ?? []).map((each, index) => ({
          latitude: each ?? 0,
          longitude: streams.channels.longitude?.[index] ?? 0,
        })),
      );
      await harness.write(async (store) => {
        await store.putActivity(ride);
        await store.putStreamSet(streams);
        await store.putPrivacyZone(zone);
        await store.putTrimKey({
          athleteId: ATHLETE_A,
          key: KEY,
          createdAt: unixSeconds(1_700_000_000),
        });
      });
      const shared = await harness.read(async (store) =>
        exportSharedActivity({ store, athleteId: ATHLETE_A, activityId: ride.id }),
      );
      const found = coordinatesIn(decodeFitActivity(shared.file.bytes));
      expect(found.length).toBeGreaterThan(0);
      expect(found.length).toBeLessThan(SAMPLE_COUNT);
      expect((await insideZone(found, zone, ride.id, KEY)).map((each) => each.path)).toStrictEqual(
        [],
      );
    } finally {
      await harness.destroy();
    }
  });

  it('a shared route does not, in any field', async () => {
    const route = routeFor(ATHLETE_A, { loop: false, spacingMetres: 10, sideMetres: 400 });
    const zone = zoneOver(route.profile.positions);

    const share = await routeShare(route, [zone], KEY);

    expect(share.track.trimmedPoints).toBeGreaterThan(0);
    const found = coordinatesIn(share);
    expect(found.length).toBeGreaterThan(0);
    expect((await insideZone(found, zone, route.id, KEY)).map((each) => each.path)).toStrictEqual(
      [],
    );
  });

  it('a shared ride withholds the whole of a zone it never leaves', async () => {
    // The other end of the range: when everything is inside, the payload is
    // empty rather than partially trimmed, and `zonesApplied` is what tells a
    // rider "you have no zones" apart from "this ride never went near one".
    const ride = rideFor(ATHLETE_A, { hasPosition: true });
    const streams = streamSetFor(ride, { sampleCount: 20 });
    const latitude = streams.channels.latitude;
    const longitude = streams.channels.longitude;
    const positions = (latitude ?? []).map((each, index) => ({
      latitude: each ?? 0,
      longitude: longitude?.[index] ?? 0,
    }));
    const wide: PrivacyZoneRecord = { ...zoneOver(positions), radius: metres(5_000) };

    const shared = await sharedTrack({
      trimKey: KEY,
      activityId: ride.id,
      latitude,
      longitude,
      zones: [wide],
    });

    expect(shared.segments).toStrictEqual([]);
    expect(shared.startsAtIndex).toBeUndefined();
    expect(coordinatesIn(shared)).toStrictEqual([]);
  });
});

describe('a corridor read asks for no tile touching a zone — #1539', () => {
  /** A tile's corners and nine points along each edge, as found positions. */
  const edgePoints = (tile: { x: number; y: number }) => {
    const b = tileBounds({ z: 15, x: tile.x, y: tile.y });
    const points = [];
    for (let i = 0; i <= 10; i++) {
      const lon = b.west + ((b.east - b.west) * i) / 10;
      const lat = b.south + ((b.north - b.south) * i) / 10;
      for (const [latitude, longitude] of [
        [b.north, lon],
        [b.south, lon],
        [lat, b.west],
        [lat, b.east],
      ] as const) {
        points.push(geographicPosition(degreesLatitude(latitude), degreesLongitude(longitude)));
      }
    }
    return coordinatesIn(points);
  };

  it('plans no request whose tile has a point in the zone, over a route that starts in one', async () => {
    const route = routeFor(ATHLETE_A, { sideMetres: 1_200, spacingMetres: 10 });
    const start = route.profile.positions[0];
    if (start === undefined) throw new Error('no start');
    const zone = { ...zoneOver(route.profile.positions), centre: start };
    const plan = planCorridor(route.profile.positions, [zone]);
    expect(plan?.requestable.length).toBeGreaterThan(0);
    for (const tile of plan?.requestable ?? []) {
      expect(await insideZone(edgePoints(tile), zone, route.id, KEY)).toStrictEqual([]);
    }
    // Not vacuous: the tile the zone sits in was in the cover, and was held back.
    const zoned = plan?.tiles.filter((tile) => tile.state === 'privacy-zone') ?? [];
    const holding = zoned.filter((tile) => {
      const b = tileBounds({ z: 15, x: tile.x, y: tile.y });
      return (
        start.latitude <= b.north &&
        start.latitude >= b.south &&
        start.longitude >= b.west &&
        start.longitude <= b.east
      );
    });
    expect(holding).toHaveLength(1);
  });
});

describe('a room’s route leaves only when none of it is in a zone — #784', () => {
  it('refuses a route that crosses a zone, and what does depart has no point in any', () => {
    const route = routeFor(ATHLETE_A, { loop: false, spacingMetres: 10, sideMetres: 400 });
    const zone = zoneOver(route.profile.positions);
    expect(sharedRoomRoute(route, [zone]).kind).toBe('refused');
    // The same route with the zone elsewhere departs — the fixture is one
    // where something really leaves, so "nothing inside" is not vacuous.
    const far = { ...zone, centre: geographicPosition(degreesLatitude(0), degreesLongitude(0)) };
    const shared = sharedRoomRoute(route, [far]);
    if (shared.kind !== 'shared') throw new Error(`refused: ${shared.reason}`);
    const road = decodeGpxRoute(shared.gpx).profile.positions;
    const found = coordinatesIn(road);
    expect(found.length).toBeGreaterThan(0);
    // A room's route is refused, not trimmed, so the bound is the widest edge
    // the zone can have — on a point of the road and between two.
    expect(withinWidestZone(found, far)).toStrictEqual([]);
    expect(roadEntersWidestZone(road, far)).toBe(false);
    // And the zone the route crosses WOULD have been found in it.
    expect(withinWidestZone(found, zone).length).toBeGreaterThan(0);
    expect(roadEntersWidestZone(road, zone)).toBe(true);
  });
});

describe('the route planner sends its instance no point inside a zone — #2008', () => {
  interface Asked {
    readonly action: string;
    readonly body: Record<string, unknown>;
  }
  interface RoutingWorld {
    readonly instance: { handler(request: Request): Promise<Response> };
    readonly instanceKeys: { show(): Promise<{ readonly card: string }> };
    close(): Promise<void>;
  }
  const INSTANCE = (path: string): string =>
    new URL(`../../../instance/src/${path}`, import.meta.url).href;

  /** What the engine behind the instance was asked, as positions the walk recognises. */
  function positionsAsked(asked: readonly Asked[]): unknown[] {
    return asked.flatMap((each) =>
      [
        ...((each.body.locations as { lat: number; lon: number }[] | undefined) ?? []),
        ...((each.body.shape as { lat: number; lon: number }[] | undefined) ?? []),
      ].map(({ lat, lon }) => ({ latitude: lat, longitude: lon })),
    );
  }

  it('refuses every leg and line that touches a zone, and what does reach the engine has no point in any', async () => {
    const testing = (await import(/* @vite-ignore */ INSTANCE('auth/identity-testing.ts'))) as {
      TEST_ORIGIN: string;
      startIdentityInstance(options: object): Promise<RoutingWorld>;
    };
    const valhallaTesting = (await import(
      /* @vite-ignore */ INSTANCE('routing/valhalla-testing.ts')
    )) as { fakeValhalla(): { requests: Asked[]; engine(): unknown } };
    const valhalla = valhallaTesting.fakeValhalla();
    const world = await testing.startIdentityInstance({
      bodyLimitBytes: 1024 * 1024,
      routing: { engine: valhalla.engine() },
    });
    const harness = createStoreHarness();
    try {
      const route = routeFor(ATHLETE_A, { loop: false, spacingMetres: 10, sideMetres: 400 });
      const positions = route.profile.positions;
      const zone = zoneOver(positions);
      const map = new Map<string, string>();
      const sealing = {
        loadedFrom: { native: false, href: 'http://localhost:5173/' },
        storage: {
          getItem: (key: string) => map.get(key) ?? null,
          setItem: (key: string, value: string) => void map.set(key, value),
          removeItem: (key: string) => void map.delete(key),
          get length() {
            return map.size;
          },
          key: (index: number) => [...map.keys()][index] ?? null,
        },
        signingKey: () =>
          harness.write(async (open) => {
            await ensureLocalAthlete(open, unixSeconds(1_790_000_000));
            return ensureDeviceSigningKey(open, LOCAL_ATHLETE, {
              now: () => unixSeconds(1_790_000_000),
            });
          }),
        send: (url: string, init: RequestInit) => world.instance.handler(new Request(url, init)),
        now: () => 1_790_000_000_000,
      };
      const instance = createInstancePort({
        ...sealing,
        ensureLocalAthlete: () =>
          harness.write(async (open) => ensureLocalAthlete(open, unixSeconds(1_790_000_000))),
      });
      const card = (await world.instanceKeys.show()).card;
      expect(await instance.connect(testing.TEST_ORIGIN, 'Anna', card)).toMatchObject({
        kind: 'connected',
      });
      const routing = createRoutingPort({ ...sealing, zones: () => Promise.resolve([zone]) });
      // A leg every 40 samples along the track — and one waypoint at the
      // zone's centre, so two legs end in it — and heights along the whole.
      const middle = Math.floor(positions.length / 2);
      const waypoints = positions.filter((_, index) => index % 40 === 0 || index === middle);
      let refused = 0;
      for (let index = 0; index + 1 < waypoints.length; index += 1) {
        await routing
          .route({
            waypoints: [{ position: waypoints[index]! }, { position: waypoints[index + 1]! }],
            preferences: { bicycle: 'road', hills: 'neutral', surface: 'any' },
          })
          .catch(() => {
            refused += 1;
          });
      }
      await routing.heights({ shape: positions, interval: metres(30) }).catch(() => {
        refused += 1;
      });
      expect(refused).toBeGreaterThan(0);
      const found = coordinatesIn(positionsAsked(valhalla.requests));
      // Something really left, so "nothing inside" is not vacuous…
      expect(found.length).toBeGreaterThan(0);
      expect(await insideZone(found, zone, route.id, KEY)).toStrictEqual([]);
      // …and the walk would have seen a point in the zone had one been sent.
      expect(
        (
          await insideZone(
            coordinatesIn(positions.map(({ latitude, longitude }) => ({ latitude, longitude }))),
            zone,
            route.id,
            KEY,
          )
        ).length,
      ).toBeGreaterThan(0);
    } finally {
      await world.close();
      await harness.destroy();
    }
  });
});

describe('the picture sent to the rider’s own computer carries no coordinate beside it — #387', () => {
  it('has none in any field, even when the ride it came from had a home zone', () => {
    const frame = capturedFrame({
      bytes: cleanFrameBytes(2048),
      mediaType: 'image/jpeg',
      width: 640,
      height: 480,
    });
    const body = analysisRequestBody('a-model', { frame, question: 'connection-check' });
    // Departing: no coordinate may lie inside a zone — and there is no
    // coordinate at all, which is the stronger statement and the true one.
    expect(coordinatesIn(body)).toStrictEqual([]);
  });

  it('would find one if a field carried it — the walk is not blind to this payload', () => {
    // The control: the same body with a position added where a careless change
    // would put one. Without this, an empty walk proves only that the walk ran.
    const frame = capturedFrame({
      bytes: cleanFrameBytes(2048),
      mediaType: 'image/jpeg',
      width: 640,
      height: 480,
    });
    const body = {
      ...analysisRequestBody('a-model', { frame, question: 'connection-check' }),
      where: { latitude: 51.5, longitude: -0.12 },
    };
    expect(coordinatesIn(body)).toHaveLength(1);
  });
});

describe('the picture sent to the rider’s instance carries no coordinate beside it — #1106', () => {
  const picture = cleanFrameBytes(2048);

  it('has none in any field, for either model', () => {
    for (const choice of [
      { source: 'instance-local' } as const,
      { source: 'instance-hosted', endpoint: 'https://models.example' } as const,
    ]) {
      expect(coordinatesIn(sidePoseRequest(picture, choice))).toStrictEqual([]);
    }
  });

  it('would find one if a field carried it — the walk is not blind to this payload', () => {
    const body = {
      ...sidePoseRequest(picture, { source: 'instance-local' }),
      where: { latitude: 51.5, longitude: -0.12 },
    };
    expect(coordinatesIn(body)).toHaveLength(1);
  });
});

describe('an instance is sent no coordinate at all — #777', () => {
  /** Every body a connection sends: sign in, read back, list devices, sign out. */
  async function everyBody(): Promise<readonly unknown[]> {
    const harness = createStoreHarness();
    const bodies: unknown[] = [];
    const map = new Map<string, string>();
    const send: InstanceSend = (url, init) => {
      bodies.push(typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : {});
      const path = new URL(url).pathname;
      const answer =
        path === '/v1/auth/challenge'
          ? { nonce: '0'.repeat(64), expiresAt: 1 }
          : path === '/v1/auth/session' && init.method === 'POST'
            ? { sessionToken: 't'.repeat(43), athleteId: 'athlete', registered: true }
            : path === '/v1/auth/devices'
              ? { devices: [] }
              : { displayName: 'Anna', name: null, url: 'https://example.org' };
      return Promise.resolve(Response.json(answer));
    };
    const port = createInstancePort({
      loadedFrom: { native: false, href: 'http://localhost:5173/' },
      storage: {
        getItem: (key) => map.get(key) ?? null,
        setItem: (key, value) => void map.set(key, value),
        removeItem: (key) => void map.delete(key),
        get length() {
          return map.size;
        },
        key: (index) => [...map.keys()][index] ?? null,
      },
      ensureLocalAthlete: () =>
        harness.write(async (open) => ensureLocalAthlete(open, unixSeconds(1_790_000_000))),
      signingKey: () => harness.write(async (open) => ensureDeviceSigningKey(open, LOCAL_ATHLETE)),
      send,
    });
    await port.connect('https://ride.example', 'Anna');
    await port.current();
    await port.devices();
    await port.disconnect();
    await harness.destroy();
    return bodies;
  }

  it('has none in any body a connection sends', async () => {
    const bodies = await everyBody();
    // Challenge, sign-in, three reads and the sign-out. The device list is
    // sealed-only since #1192 and this device holds no card, so it is not
    // asked for; a sealed body is ciphertext, and carries nothing to walk.
    expect(bodies.length).toBeGreaterThanOrEqual(6);
    for (const body of bodies) expect(coordinatesIn(body)).toStrictEqual([]);
  });

  it('would find one if a body carried it', () => {
    expect(
      coordinatesIn({ publicKey: 'ab', where: { latitude: 51.5, longitude: -0.12 } }),
    ).toHaveLength(1);
  });
});

describe('a re-plan request is sent no coordinate at all — #1244', () => {
  /** Every key in a value, at any depth. */
  const keysIn = (value: unknown, found = new Set<string>()): Set<string> => {
    if (Array.isArray(value)) {
      for (const each of value) keysIn(each, found);
    } else if (typeof value === 'object' && value !== null) {
      for (const [key, inner] of Object.entries(value)) {
        found.add(key);
        keysIn(inner, found);
      }
    }
    return found;
  };

  const body = () =>
    replanRequest(
      replanInput({
        revision: 0,
        summarySeq: 1,
        currentBlock: 1,
        goals: { sessionType: 'endurance', durationMinutes: 60, timeInRangeMinutes: 30 },
        blocks: [
          { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.5), label: 'Home' },
          {
            kind: 'heart-rate-hold',
            seconds: seconds(1200),
            range: { low: beatsPerMinute(130), high: beatsPerMinute(140) },
            startShare: thresholdShare(0.5),
            ceilingShare: thresholdShare(0.8),
          },
          { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.4) },
        ],
        summaries: [
          {
            block: 0,
            seconds: 300,
            meanHeartRate: 121,
            highestHeartRate: 133,
            secondsInRange: 0,
            meanPowerShare: 0.5,
            meanCadence: 88,
            rescues: 0,
          },
        ],
      }),
    );

  it('has none in the request, and no key one could travel under', () => {
    const sent = body();
    // Something is sent, or "no coordinate" is true of nothing.
    expect(sent.input.summaries).toHaveLength(1);
    expect(coordinatesIn(sent)).toStrictEqual([]);
    // The whole vocabulary of the body: a new key is a change to this list.
    expect([...keysIn(sent)].sort()).toStrictEqual(
      [
        'block',
        'blocks',
        'ceilingShare',
        'currentBlock',
        'durationMinutes',
        'goals',
        'high',
        'highestHeartRate',
        'input',
        'kind',
        'low',
        'meanCadence',
        'meanHeartRate',
        'meanPowerShare',
        'range',
        'rescues',
        'revision',
        'seconds',
        'secondsInRange',
        'sessionType',
        'source',
        'startShare',
        'summaries',
        'summarySeq',
        'target',
        'templateVersion',
      ].sort(),
    );
  });

  it('carries no date, and no text the rider typed', () => {
    const sent = JSON.stringify(body());
    expect(sent).not.toContain('Home');
    expect(sent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});

describe('a write-up job is sent no coordinate at all — #1102', () => {
  it('has none in the request, for a ride whose track crosses a privacy zone', async () => {
    resetFixtureIds();
    const harness = createStoreHarness();
    await seedAthletes(harness);
    const ride = rideFor(ATHLETE_A, { hasPosition: true });
    const streams = streamSetFor(ride, { sampleCount: SAMPLE_COUNT });
    const positions = (streams.channels.latitude ?? []).map((each, index) => ({
      latitude: each ?? 0,
      longitude: streams.channels.longitude?.[index] ?? 0,
    }));
    const zone = zoneOver(positions);
    // The fixture is one the zone matters to: the ride's own track enters it.
    expect((await insideZone(coordinatesIn(positions), zone, ride.id, KEY)).length).toBeGreaterThan(
      0,
    );
    await harness.write(async (store) => {
      await store.putActivity(ride);
      await store.putStreamSet(streams);
      await store.putPrivacyZone(zone);
    });
    const scripted = scriptedJobs([succeeded('A steady ride.')]);
    const reader = indexedDbStoreFactory.open(harness.databaseName);
    await createInstanceAnalysis({
      store: reader,
      athleteId: ATHLETE_A,
      connected: () => true,
      session: async () => Promise.resolve(scripted.session),
      cameraConsented: () => true,
      now: () => unixSeconds(1_800_000_000),
    }).ask(ride.id, 'instance-local', () => undefined, new AbortController().signal);
    const body = startedWith(scripted);
    // Something was sent, or "no coordinate" is true of nothing.
    expect(body?.input.sections.length).toBeGreaterThan(0);
    expect(coordinatesIn(body)).toStrictEqual([]);
    expect(await insideZone(coordinatesIn(body), zone, ride.id, KEY)).toStrictEqual([]);
    reader.close();
    await harness.destroy();
  });

  it('would find one if the request carried it', () => {
    expect(coordinatesIn({ input: { start: { latitude: 51.5, longitude: -0.12 } } })).toHaveLength(
      1,
    );
  });
});

describe('the side-camera link carries no coordinate at all — #529', () => {
  /** Every message either end of the link can send, each once. */
  const EVERY_MESSAGE = [
    controlMessageText({ t: 'start', n: 0 }),
    controlMessageText({ t: 'stop', n: 1 }),
    controlMessageText({ t: 'ping' }),
    controlMessageText({ t: 'welcome' }),
    controlMessageText({ t: 'hello', k: 'AQIDBA' }),
    controlMessageText({ t: 'ack', n: 1 }),
    controlMessageText({ t: 'state', report: { state: 'filming' } }),
    controlMessageText({ t: 'state', report: { state: 'stopped', reason: 'link-lost' } }),
  ];

  it('has none in any field of any message', () => {
    for (const message of EVERY_MESSAGE) {
      expect(coordinatesIn(JSON.parse(message) as unknown), message).toStrictEqual([]);
    }
  });

  it('refuses, on arrival, a message that carries one', () => {
    // The control, in the link's own terms: a position added to a message is
    // an unknown field, and D-4 refuses the message — so there is no way for
    // one to be RECEIVED either.
    const carrying = {
      ...(JSON.parse(EVERY_MESSAGE[5] ?? '{}') as Record<string, unknown>),
      where: { latitude: 51.5, longitude: -0.12 },
    };
    expect(coordinatesIn(carrying)).toHaveLength(1);
    expect(phoneMessageFrom(JSON.stringify(carrying))).toBeUndefined();
  });
});

describe("a retained payload keeps the athlete's own coordinates", () => {
  let harness: ReturnType<typeof createStoreHarness>;

  beforeEach(() => {
    resetFixtureIds();
    harness = createStoreHarness();
  });

  afterEach(async () => {
    await harness.destroy();
  });

  it('an export of your own ride is not trimmed, zone or no zone', async () => {
    // #35: "Export returns the athlete's true, unobfuscated track data for
    // their own activities — privacy zones protect the user from others, not
    // from themselves." Asserted on the file's own bytes, decoded back, rather
    // than on anything the screen rendered.
    await seedAthletes(harness);
    const ride = rideFor(ATHLETE_A, { hasPosition: true });
    const streams = streamSetFor(ride, { sampleCount: SAMPLE_COUNT });
    const latitude = streams.channels.latitude;
    const longitude = streams.channels.longitude;
    const positions = (latitude ?? []).map((each, index) => ({
      latitude: each ?? 0,
      longitude: longitude?.[index] ?? 0,
    }));
    const zone = zoneOver(positions);

    await harness.write(async (store) => {
      await store.putActivity(ride);
      await store.putStreamSet(streams);
      await store.putPrivacyZone(zone);
    });

    const exported = await harness.read(async (store) =>
      exportActivity({ store, athleteId: ATHLETE_A, activityId: ride.id, format: 'gpx' }),
    );

    // `decodeGpx` takes text; the export is bytes, because that is what a
    // download is. Decoding through `TextDecoder` here rather than asserting on
    // a substring of the XML: a regex over the markup would pass on a file that
    // was well-formed nonsense, and this is the one boundary whose payload is a
    // file rather than an object.
    const decoded = decodeGpx(new TextDecoder().decode(exported.file.bytes));
    const written = coordinatesIn(decoded);
    expect(written.length).toBeGreaterThan(0);

    // The point of the test: the samples that a *shared* copy would withhold
    // are present here. Not "some coordinates survived" — these ones did.
    const withheld = await insideZone(written, zone, ride.id, KEY);
    expect(withheld.length).toBeGreaterThan(0);

    // And the athlete's own centre is in there at full precision, which is the
    // strongest form of "not obfuscated" available.
    const nearest = Math.min(
      ...written.map((each) => distanceBetween(each.position, zone.centre) as number),
    );
    expect(nearest).toBeLessThan(1);
  });
});

/* -------------------------------------------------------------------------- *
 * #384, ADR 0029 D-9: what this walk cannot see.
 * -------------------------------------------------------------------------- */

describe('the walk cannot see inside image bytes, and says so', () => {
  it('finds a coordinate in a field', () => {
    // The control. Without it, the assertion below would be equally true of a
    // walker that had stopped finding anything at all.
    const payload = {
      takenAt: geographicPosition(degreesLatitude(51.5), degreesLongitude(-0.12)),
    };
    expect(coordinatesIn(payload)).toHaveLength(1);
  });

  it('finds NOTHING in a buffer that spells one out', () => {
    // ⚠️ This is the blindness, demonstrated rather than described. The bytes
    // below are an Exif header followed by an ASCII latitude and longitude —
    // far cruder than a real GPS IFD, and already invisible. A `departing`
    // boundary over this payload is green, and it is green for a reason
    // entirely unrelated to the picture.
    const text = 'Exif\0\0GPSLatitude 51.500000 GPSLongitude -0.120000';
    const bytes = Uint8Array.from(text, (character) => character.charCodeAt(0));
    expect(coordinatesIn({ picture: bytes })).toStrictEqual([]);
  });

  it('is what ADR 0029 D-9 says, and this file’s header says it', () => {
    // #384's criterion is that `boundaries.ts` *"must say in its own header
    // that it cannot inspect image bytes, so that a future reader does not take
    // a green walk as evidence about a frame"*, and that it is an acceptance
    // criterion rather than a courtesy. A note nobody checks is a note somebody
    // deletes while tidying.
    const header = readFileSync(fileURLToPath(new URL('./boundaries.ts', import.meta.url)), 'utf8');
    expect(header).toContain('cannot inspect image bytes');
    expect(header).toContain('frame.ts');
  });
});

/**
 * **A drawn route's heights ask for whole height tiles, and for the same ones
 * whatever is inside them — #2013.**
 *
 * The heights read's payload is byte ranges, so `coordinatesIn` has nothing to
 * walk. What can be held is what the ranges are a function of: the z12 tiles
 * the line crosses, and nothing finer. So a line through the athlete's privacy
 * zone and a line through the far corner of the same tile ask for the same
 * ranges in the same order — no request says where in the tile the line is,
 * and none depends on a zone, which the reader is never handed.
 */
describe('a drawn route’s heights ask for whole tiles, zone or no zone — #2013', () => {
  const zoneCentre = placeInTile(FIXTURE_HEIGHT_TILE, 256, 256);

  async function asked(line: readonly GeographicPosition[]): Promise<CountingSource['calls']> {
    const source = countingSource(
      await buildTerrainArchive([{ tile: FIXTURE_HEIGHT_TILE, bytes: flatHeightTile() }]),
    );
    const heights = terrainHeights({ archive: terrainArchiveFrom(source), decode: fixtureDecode });
    await heights.heights({
      shape: resampleShape(line, heights.interval),
      interval: heights.interval,
    });
    return source.calls;
  }

  it('asks the same of the host for a line through a zone as for one far from it in the same tile', async () => {
    // Through the zone's centre, and along the tile's far edge, 3 km away.
    const through = await asked([
      placeInTile(FIXTURE_HEIGHT_TILE, 236, 250),
      zoneCentre,
      placeInTile(FIXTURE_HEIGHT_TILE, 276, 262),
    ]);
    const far = await asked([
      placeInTile(FIXTURE_HEIGHT_TILE, 20, 500),
      placeInTile(FIXTURE_HEIGHT_TILE, 60, 505),
    ]);
    expect(through.length).toBeGreaterThan(0);
    expect(through).toStrictEqual(far);
  });

  it('takes no zone: the reader’s options name an archive and a decoder and nothing else', () => {
    const source = stripComments(
      readFileSync(fileURLToPath(new URL('terrain/route-heights.ts', sourceRoot)), 'utf8'),
    );
    expect(source).not.toMatch(/PrivacyZone|listPrivacyZones|zone/i);
  });
});
