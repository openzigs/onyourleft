// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #95's fifth criterion, in the only form a repository can hold it.
 *
 * The criterion is *"the Data Safety form declares no location collection, and
 * a reviewer has confirmed the merged manifest supports that claim"*. A
 * reviewer's confirmation is a moment; this is the part of it that survives the
 * next dependency bump.
 *
 * Three layers, deliberately, because each can be green while the next is red:
 *
 * 1. **The rule against fixtures.** `locationClaimFaults` is the thing doing
 *    the work, so it gets a permission list it should accept and four it must
 *    not. Without these the rule could return `[]` unconditionally and every
 *    assertion below would agree with it.
 * 2. **The rule against the reviewed list.** `REVIEWED_PERMISSIONS` is what
 *    #318 established the shipped app carries, and it runs on a clean clone.
 * 3. **The rule against the artefact.** The merged manifest, when a Gradle
 *    build has produced one. It **skips loudly** otherwise — CI does not build
 *    Android (docs/agents/ci.md §4c) — because a silent skip here is exactly #318's
 *    defect, one layer in.
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import type { TestContext } from 'vitest';

import { endpointDecision } from '../../../web/src/camera/analysis-endpoint';
import { instanceAddress } from '../../../web/src/instance/address';
import { ACCOUNT_DELETION_PATH, ACCOUNT_DELETION_URL } from '../../../web/src/privacy/policy';
import { ERASE_ACCOUNT_TEXT } from '../../../web/src/views/erase-account-text';
import {
  ACCOUNT_DELETION_IN_APP,
  ACCOUNT_DELETION_WEB_PAGE,
  DATA_PATHS,
  DATA_SAFETY_SECTION_ANSWERS,
  DELETION_REQUEST_EMAIL,
  SECTION_ANSWERS_PLAY_HELP,
  sectionAnswerFaults,
  type DataPath,
  type DataSafetySectionAnswers,
  DATA_SAFETY_DECLARATION,
  FORBIDDEN_LOCATION_PERMISSIONS,
  LEGACY_SCAN_MAX_SDK,
  LOCATION_PERMISSIONS,
  NEVER_FOR_LOCATION,
  SCAN_PERMISSION,
  locationClaimFaults,
  type PermissionLike,
} from './data-safety';
import { usesPermissions } from './manifest';
import {
  MERGED_MANIFEST_SKIPPED,
  REVIEWED_PERMISSIONS,
  mergedManifestAbsence,
  mergedManifests,
  type MergedManifest,
} from './merged-manifest';

/** The permission list a compliant build has, reduced to what the rule reads. */
const COMPLIANT: readonly PermissionLike[] = [
  { name: SCAN_PERMISSION, maxSdkVersion: null, flags: NEVER_FOR_LOCATION },
  { name: 'android.permission.BLUETOOTH_CONNECT', maxSdkVersion: null, flags: null },
  {
    name: 'android.permission.ACCESS_FINE_LOCATION',
    maxSdkVersion: LEGACY_SCAN_MAX_SDK,
    flags: null,
  },
];

describe('the rule that decides whether the declaration is still true', () => {
  it('accepts a legacy location permission bounded at the version it stopped being needed', () => {
    expect(locationClaimFaults(COMPLIANT)).toEqual([]);
  });

  it('rejects a location permission with no bound at all', () => {
    const faults = locationClaimFaults([
      ...COMPLIANT.filter((one) => one.name !== 'android.permission.ACCESS_FINE_LOCATION'),
      { name: 'android.permission.ACCESS_FINE_LOCATION', maxSdkVersion: null, flags: null },
    ]);
    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain('ACCESS_FINE_LOCATION');
    expect(faults[0]).toContain('unbounded');
  });

  it('rejects a bound above the level at which a scan stopped needing one', () => {
    // One apart from the compliant case, and it is the whole difference between
    // "applies to Android 11 and older" and "applies to the phone in your hand".
    const faults = locationClaimFaults([
      {
        name: 'android.permission.ACCESS_COARSE_LOCATION',
        maxSdkVersion: LEGACY_SCAN_MAX_SDK + 1,
        flags: null,
      },
    ]);
    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain(`API ${String(LEGACY_SCAN_MAX_SDK + 1)}`);
  });

  it('rejects background location however it is bounded', () => {
    for (const bound of [null, LEGACY_SCAN_MAX_SDK, 36]) {
      const faults = locationClaimFaults([
        {
          name: 'android.permission.ACCESS_BACKGROUND_LOCATION',
          maxSdkVersion: bound,
          flags: null,
        },
      ]);
      expect(faults, `bounded at ${String(bound)}`).toHaveLength(1);
      expect(faults[0]).toContain('no version range in which it is needed');
    }
  });

  it('rejects a scan that does not assert it is never for location', () => {
    const faults = locationClaimFaults([
      { name: SCAN_PERMISSION, maxSdkVersion: null, flags: null },
    ]);
    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain(NEVER_FOR_LOCATION);
  });

  it('reads the flag out of a list rather than requiring it to stand alone', () => {
    // android:usesPermissionFlags is a flag set. A future second flag beside
    // neverForLocation must not read as its absence.
    expect(
      locationClaimFaults([
        {
          name: SCAN_PERMISSION,
          maxSdkVersion: null,
          flags: `${NEVER_FOR_LOCATION}|someFutureFlag`,
        },
      ]),
    ).toEqual([]);
  });

  it('names every location permission Android has, not only the two we declare', () => {
    // A list that had drifted to hold only the permissions this app already
    // carries would accept an injected one silently, which is the case it
    // exists for.
    expect(LOCATION_PERMISSIONS).toContain('android.permission.ACCESS_BACKGROUND_LOCATION');
    for (const forbidden of FORBIDDEN_LOCATION_PERMISSIONS) {
      expect(LOCATION_PERMISSIONS).toContain(forbidden);
    }
  });
});

describe('the declaration filed on Play', () => {
  it('declares approximate location collected for the map, optional and not shared — #558', () => {
    // ⚠️ #534's answer was `collected: false` on Play's ephemeral-processing
    // exemption, and #558 measured it false: the tile host's standard
    // analytics keep the IP address, the time and the user agent of each
    // request for up to 7 days.
    const approximate = DATA_SAFETY_DECLARATION.find(
      (answer) => answer.dataType === 'Location — approximate location',
    );
    expect(approximate, 'the form has no approximate-location row').toBeDefined();
    expect(approximate?.collected).toBe(true);
    // Cloudflare is a service provider processing for this project.
    expect(approximate?.shared).toBe(false);
    // Settings → Ride map turns the request off and the app still works.
    expect(approximate?.optional).toBe(true);
    expect(approximate?.purposes).toStrictEqual(['App functionality']);
    // The `why` is what is filed; it has to say what is kept and for how long.
    expect(approximate?.why).toContain('up to 7 days');
    expect(approximate?.why).toContain('IP address');
    expect(approximate?.why).toContain('does not use or share');
  });

  it('names the instance’s traffic under approximate location, and when a name is sent — #892 review', () => {
    const approximate = DATA_SAFETY_DECLARATION.find(
      (answer) => answer.dataType === 'Location — approximate location',
    );
    const name = DATA_SAFETY_DECLARATION.find(
      (answer) => answer.dataType === 'Personal info — Name',
    );
    // The instance sees the IP address too; what the project's own keeps, and
    // Cloudflare's record of it, are said, not left to the tile clause.
    expect(approximate?.why).toContain('Connecting to an instance (#777)');
    expect(approximate?.why).toContain('does not write the address to its log or its database');
    expect(approximate?.why).toContain('Cloudflare Tunnel');
    // A typed name is sent on every Connect, kept only the first time.
    expect(name?.why).toContain('each time the rider presses Connect with a name typed');
    // #2878: and with the owner's sign-in after a claim.
    expect(name?.why).toContain(
      'or Sign in as the owner with one typed after claiming their own server',
    );
    expect(name?.why).toContain('only when it has not seen this device before');
    expect(name?.why).toContain('each earlier name');
    // #906 item 2: the app changes it, so the answer says so.
    expect(name?.why).toContain('The rider can change it from the app');
    expect(name?.why).not.toContain('later changed on the instance');
    expect(name?.why).not.toContain(
      'sent to that instance when it has not seen this device before',
    );
  });

  it('rests approximate-not-precise on what is KEPT, not on a tile being an area — #559', () => {
    // #559's review: Play draws the line by area (precise < 3 km²) and a z15
    // tile is 0.64–1.23 km², so "a tile names an area, not a point" would make
    // the row PRECISE if the tile were retained. It is not: the basemap is one
    // PMTiles file, the tile is chosen by a Range header the analytics do not
    // record, and every request's path is the same (measured 2026-09-26). The
    // filed words have to say that, or the next reader flips the row for the
    // wrong reason — or keeps it for one.
    const approximate = DATA_SAFETY_DECLARATION.find(
      (answer) => answer.dataType === 'Location — approximate location',
    );
    const precise = DATA_SAFETY_DECLARATION.find(
      (answer) => answer.dataType === 'Location — precise location',
    );
    expect(approximate?.why).toContain('not which part of the map');
    expect(approximate?.why).toContain('byte range that the record does not include');
    expect(approximate?.why).not.toContain('tile path');
    expect(approximate?.why).not.toContain('roughly where the ride was');
    expect(precise?.why).toContain('handled while the request is served and not kept');
  });

  it('declares a room’s route as precise location collected, optional and not shared — #784', () => {
    // Until #784 this row was `collected: false`: no position ever left. A
    // private room's route does — to the instance, and to the riders its maker
    // gives the code to — so the row says so, and says what keeps it narrow.
    const precise = DATA_SAFETY_DECLARATION.find(
      (answer) => answer.dataType === 'Location — precise location',
    );
    expect(
      precise,
      'the form has a precise-location row whether or not we collect any',
    ).toBeDefined();
    expect(precise?.collected).toBe(true);
    expect(precise?.shared).toBe(false);
    expect(precise?.optional).toBe(true);
    expect(precise?.why).toContain('make a private room on');
    expect(precise?.why).toContain('refused before anything is sent');
    expect(precise?.why).toContain('deletes it when the room is over');
    // #784's review (B1, B2): every way a room is over, the unridden one's bound
    // and the maker's erasure included — the instance's rooms.ts does all five.
    expect(precise?.why).toContain('nobody riding in it a day after it was made');
    expect(precise?.why).toContain('the maker erasing their account there');
    expect(DATA_SAFETY_SECTION_ANSWERS.deletionRequests.why).toContain(
      'which erasing the account ends the room and deletes',
    );
    // Still never the device's own location: no GPS fix. A ride's positions
    // leave only by a sync the rider presses (#778, #1195).
    expect(precise?.why).toContain('the app requests no GPS fix');
    expect(precise?.why).toContain(
      'A ride’s positions leave the device only when the rider syncs with an instance',
    );
    expect(precise?.why).not.toContain('never transmits a ride’s positions');
  });

  it('gives every collected row a purpose, and no uncollected row one', () => {
    for (const answer of DATA_SAFETY_DECLARATION) {
      if (answer.collected) {
        expect(answer.purposes?.length ?? 0, answer.dataType).toBeGreaterThan(0);
        expect(answer.optional, answer.dataType).toBeDefined();
      } else {
        expect(answer.purposes, answer.dataType).toBeUndefined();
      }
    }
  });

  it('answers the health rows rather than omitting them', () => {
    // Play's Health policy covers an app that is not primarily a health app but
    // advances gameplay with activity data, which is this one (#95). Omitting
    // the rows is the failure, not answering them "no".
    const health = DATA_SAFETY_DECLARATION.filter((answer) =>
      answer.dataType.startsWith('Health and fitness'),
    );
    expect(health.length).toBeGreaterThanOrEqual(2);
  });

  it('answers both health rows as collected, optional and SHARED — #1102, #1251', () => {
    // #804 made them collected and #803 shared, by the device's own paths.
    // #1103 removed both; a write-up asked of the rider's instance (#1102)
    // keeps them collected, and the instance's hosted path (#1251), a third
    // party the rider agreed to by name, keeps them shared.
    for (const dataType of [
      'Health and fitness — health info',
      'Health and fitness — fitness info',
    ]) {
      const answer = DATA_SAFETY_DECLARATION.find((row) => row.dataType === dataType);
      expect(answer, dataType).toBeDefined();
      expect(answer?.collected, dataType).toBe(true);
      expect(answer?.shared, dataType).toBe(true);
      expect(answer?.optional, dataType).toBe(true);
      expect(answer?.purposes, dataType).toStrictEqual(['App functionality']);
      expect(answer?.why, dataType).toContain('#1102');
      expect(answer?.why, dataType).toContain('#1251');
      expect(answer?.why, dataType).toContain('That service is a third party, hence shared');
      // The two device paths #1103 removed are not described as live.
      expect(answer?.why, dataType).not.toContain('off again whenever the app is opened');
      expect(answer?.why, dataType).not.toContain('is sent to the source they chose');
      expect(answer?.why, dataType).not.toContain('are sent as numbers to the source they chose');
    }
  });

  it('says the climb a ride analysis sends is a difference, not an altitude — #847', () => {
    // The row declares no location, and says no altitude is sent. A total
    // climb is a height, so the row says what kind: #848's review asked for
    // it in words rather than left for a reviewer to infer.
    const fitness = DATA_SAFETY_DECLARATION.find(
      (row) => row.dataType === 'Health and fitness — fitness info',
    );
    expect(fitness?.why).toContain('total climb (the height gained over the section');
    expect(fitness?.why).toContain('a difference between two heights and never an altitude');
    expect(fitness?.why).toContain('no position, altitude, date or identifier is in the numbers');
  });

  it('answers the photos row as collected and optional — #387 — and, since #1106, shared', () => {
    // ⚠️ **Re-filed in the same pull request as the first byte**, which is
    // #377's epic criterion: the declaration is true of the shipped app at
    // every point, not only at the end. `apps/web/src/privacy/no-network.test.ts`
    // permits exactly one network call in the client, and it sends a picture
    // to the rider's own computer — so this row cannot say `false` any more.
    const photos = DATA_SAFETY_DECLARATION.find((answer) => answer.dataType.startsWith('Photos'));
    expect(photos, 'the app has a camera and the form has no Photos row').toBeDefined();
    expect(photos?.collected).toBe(true);
    expect(photos?.optional).toBe(true);
    // #387's own path is not a third party: the rider's own machine, on a
    // press. *"A hosted path would make this `true`"*, this comment used to
    // say, *"and is not built"*. #1106 built one — through the rider's
    // instance, on their own key, by name — so it is `true`.
    expect(photos?.shared).toBe(true);
    expect(photos?.why).toContain('#387');
  });

  it('answers the photos row for the side camera too — #530, ADR 0033 D-10', () => {
    // D-10: *"#530 reads Play's text first-hand and answers for BOTH paths in
    // one row"*. A `why` that still described only #387's path would be a
    // filing that says nothing about the pictures the side camera sends.
    const photos = DATA_SAFETY_DECLARATION.find((answer) => answer.dataType.startsWith('Photos'));
    expect(photos?.why).toContain('#530');
    expect(photos?.why).toContain('end-to-end encrypted');
  });

  it('says the side camera’s picture is shown on the tablet and a pressed snapshot is stored — #1060, ADR 0044', () => {
    // ADR 0044 D-1 superseded ADR 0033 D-6 on this path, and D-10 put this
    // row's `why` among what must change: "never stored, shown or sent on" is
    // false from the build that shows a picture.
    const photos = DATA_SAFETY_DECLARATION.find((answer) => answer.dataType.startsWith('Photos'));
    const why = photos?.why ?? '';
    expect(why).not.toMatch(/never stored, shown/);
    expect(why).not.toMatch(/never[^.;]*\bshown\b/);
    expect(why).toContain(
      'shown on the tablet’s own screen while the rider has the side camera’s view on',
    );
    // "Stored" of the snapshot the rider pressed for, and of nothing else on
    // this path: every other picture is still discarded.
    expect(why).toContain(
      'the one picture the rider saves with each press of “Save snapshot” is stored on the tablet',
    );
    expect(why).toContain('discarded once the next replaces it');
    const storedClauses = why.split(/[.;]/).filter((clause) => /\bstored\b/.test(clause));
    expect(storedClauses).toHaveLength(1);
    expect(storedClauses[0]).toContain('Save snapshot');
    // And it is still never sent on (ADR 0044 D-11), which is what keeps the
    // answers where they were: `collected` for #387's path, and `shared` as
    // #1106's second switch set it, not moved by a snapshot.
    expect(why).toContain('is never sent on');
    expect(photos?.collected).toBe(true);
    expect(photos?.shared).toBe(true);
  });

  it('names the side camera’s stream to the rider’s computer — #553, ADR 0033 D-11', () => {
    // #553's criterion: "The Photos row's `why` names the stream."
    const photos = DATA_SAFETY_DECLARATION.find((answer) => answer.dataType.startsWith('Photos'));
    expect(photos?.why).toContain('#553');
    expect(photos?.why).toContain('about five a second');
    expect(photos?.why).toContain('off by default');
    expect(photos?.collected).toBe(true);
  });

  it('names the side camera’s pictures to the rider’s instance, and on to a hosted service by name — #1106', () => {
    const photos = DATA_SAFETY_DECLARATION.find((answer) => answer.dataType.startsWith('Photos'));
    expect(photos).toMatchObject({ collected: true, shared: true, optional: true });
    const why = photos?.why ?? '';
    expect(why).toContain('#1106');
    // To the instance: sealed, and not stored there.
    expect(why).toContain('sealed on the device for that instance alone');
    expect(why).toContain('does not store it — not in its database, a file or a log');
    // On to a third party: its own switch, by name, on the rider's own key.
    expect(why).toContain('a consent that names the service');
    expect(why).toContain('a third party, hence shared');
    expect(why).toContain('the rider holds their own key for');
    expect(why).toContain('Without the sealed connection no picture is sent at all');
    // And what #387 said of its own picture is still said of that picture alone.
    expect(why).toContain('That picture is not sent to this project or to an instance');
  });

  it('collects nothing else — the map, the camera, the post-ride ask, an instance and its rooms, and nothing more', () => {
    const collected = DATA_SAFETY_DECLARATION.filter((answer) => answer.collected).map(
      (answer) => answer.dataType,
    );
    expect(collected).toStrictEqual([
      'Location — approximate location',
      // #784: the route of a private room the rider makes.
      'Location — precise location',
      'Health and fitness — health info',
      'Health and fitness — fitness info',
      'Personal info — Name',
      'Personal info — User IDs',
      // #3742, #3754: a recovery address, and the hosted sign-up's address.
      'Personal info — Email address',
      // #778, #1195: what a sync sends.
      'Files and docs',
      'App activity — Other user-generated content',
      'Photos and videos',
      'Device or other IDs',
    ]);
    // Shared: the health rows since #803, the rider's own text since #1251
    // (#1104 B8: parts of it can be looked up and sent on to a hosted service
    // the rider agreed to), and Photos and videos since #1106,
    // whose instance path can send a side-camera picture on to a hosted
    // service the rider agreed to by name. Every location row stays
    // `shared: false`: nothing sent to a hosted service carries a coordinate,
    // and a picture is stripped of its metadata before it leaves the device.
    expect(
      DATA_SAFETY_DECLARATION.filter((answer) => answer.shared).map((answer) => answer.dataType),
    ).toStrictEqual([
      'Health and fitness — health info',
      'Health and fitness — fitness info',
      // #1104: a document's text can reach a hosted service, masked.
      'Files and docs',
      'App activity — Other user-generated content',
      'Photos and videos',
    ]);
  });

  it('adding the camera permission leaves the location claim untouched', () => {
    // ⚠️ #383's own criterion: *"`locationClaimFaults` still passes"*. A camera
    // is not a location permission, and `ACCESS_MEDIA_LOCATION` — which IS one,
    // and which an app that read images off the device would be tempted by — is
    // in `FORBIDDEN_LOCATION_PERMISSIONS` and stays out of the manifest. This
    // app never reads an image it did not just take.
    const camera = REVIEWED_PERMISSIONS.find((one) => one.name === 'android.permission.CAMERA');
    expect(camera, 'the reviewed list has no CAMERA entry').toBeDefined();
    expect(locationClaimFaults(REVIEWED_PERMISSIONS)).toEqual([]);
    expect(LOCATION_PERMISSIONS).not.toContain('android.permission.CAMERA');
  });

  it('answers what connecting to an instance sends, optional and not shared — #777, #778', () => {
    // #778's criterion: the answers are revised for the build that ships
    // instance support. Signing in sends the device's public key and, when
    // typed, a display name; the instance gives the rider an account.
    for (const dataType of [
      'Device or other IDs',
      'Personal info — Name',
      'Personal info — User IDs',
    ]) {
      const answer = DATA_SAFETY_DECLARATION.find((row) => row.dataType === dataType);
      expect(answer, dataType).toBeDefined();
      expect(answer?.collected, dataType).toBe(true);
      expect(answer?.shared, dataType).toBe(false);
      expect(answer?.optional, dataType).toBe(true);
      expect(answer?.purposes, dataType).toStrictEqual(['App functionality', 'Account management']);
      expect(answer?.why, dataType).toContain('#777');
      expect(answer?.why, dataType).toContain('Connect');
    }
    // The old single row, and its "no sign-in" claim, are gone rather than
    // left beside the new ones.
    expect(DATA_SAFETY_DECLARATION.some((row) => row.dataType === 'Personal info')).toBe(false);
    expect(DATA_SAFETY_DECLARATION.map((row) => row.why).join(' ')).not.toContain('no sign-in');
  });

  it('answers the email address a rider may give an instance: collected, optional, not shared, sealed — #3742, #3754', () => {
    // #3742 (PR #3747) gave the app an optional recovery address, and #3509 a
    // hosted sign-up that asks for one: both go to the rider's instance,
    // sealed. The row said "the app has no email field anywhere" until #3754.
    const email = DATA_SAFETY_DECLARATION.find(
      (row) => row.dataType === 'Personal info — Email address',
    );
    expect(email).toMatchObject({
      collected: true,
      shared: false,
      optional: true,
      purposes: ['Account management'],
    });
    expect(email?.why).toContain('#3742');
    expect(email?.why).toContain('Recovery addresses');
    expect(email?.why).toContain('sealed on the device for that instance alone (ADR 0047)');
    expect(email?.why).toContain('never shared with a third party');
    expect(email?.why).not.toContain('no email field');
    // It leaves by the instance path, which is encrypted, so the section's
    // "encrypted in transit: Yes" still holds of it.
    const instancePath = DATA_PATHS.find((path) => path.id === 'instance');
    expect(instancePath?.dataTypes).toContain('Personal info — Email address');
    expect(instancePath?.encryptedInTransit).toBe(true);
  });

  it('names Discord for voice chat, and collects no audio itself — #778, #794', () => {
    const audio = DATA_SAFETY_DECLARATION.find((row) => row.dataType.startsWith('Audio'));
    expect(audio?.collected).toBe(false);
    expect(audio?.why).toContain('Discord');
    expect(audio?.why).toContain('username and picture');
    const ids = DATA_SAFETY_DECLARATION.find((row) => row.dataType === 'Personal info — User IDs');
    expect(ids?.why).toContain('Discord id');
  });

  it('sends an instance a position only as a room’s route or a synced ride — #777, #784, #778', () => {
    // #778: the location rule must pass with the new declaration, not be
    // deleted. Connecting sends no position; making a room sends its route.
    const precise = DATA_SAFETY_DECLARATION.find(
      (answer) => answer.dataType === 'Location — precise location',
    );
    expect(precise?.why).toContain('Connecting to an instance (#777) sends no position of its own');
    expect(locationClaimFaults(REVIEWED_PERMISSIONS)).toEqual([]);
    // The route leaves by the instance's path, which is encrypted.
    const instance = DATA_PATHS.find((path) => path.id === 'instance');
    expect(instance?.dataTypes).toContain('Location — precise location');
    expect(instance?.encryptedInTransit).toBe(true);
  });

  it('answers what a sync sends before the build that offers it — #778, #1195', () => {
    // #1195 is blocked by #778: Play must never be told less than the app
    // does, so every row a sync moves is answered here, before Sync ships.
    const row = (dataType: string) =>
      DATA_SAFETY_DECLARATION.find((answer) => answer.dataType === dataType);
    const instance = DATA_PATHS.find((path) => path.id === 'instance');
    for (const dataType of [
      'Location — precise location',
      'Health and fitness — health info',
      'Health and fitness — fitness info',
      'Files and docs',
      'App activity — Other user-generated content',
    ]) {
      const answer = row(dataType);
      expect(answer?.collected, dataType).toBe(true);
      expect(answer?.optional, dataType).toBe(true);
      expect(answer?.why, dataType).toContain('#1195');
      expect(answer?.why, dataType).toContain('sealed on the device for that instance alone');
      expect(answer?.why, dataType).toContain('which needs the instance’s card');
      expect(instance?.dataTypes, dataType).toContain(dataType);
    }
    // The rider's own copy on an instance they chose is not a third party.
    // Files and docs is shared since #1104 (the owner's ruling of
    // 2026-10-26), by the hosted service the documents' text can reach
    // through `history_search`, not by the sync.
    expect(row('Files and docs')?.shared).toBe(true);
    expect(row('Files and docs')?.why).toContain('those parts are sent to it, masked first');
    expect(row('Files and docs')?.why).toContain('that service is a third party, hence shared');
    expect(row('App activity — Other user-generated content')?.why).toContain(
      'The instance keeps a searchable copy',
    );
    expect(row('Files and docs')?.why).not.toContain('Nothing is uploaded');
    expect(row('Health and fitness — health info')?.why).not.toContain(
      'sends none of it to an instance',
    );
    expect(DATA_SAFETY_SECTION_ANSWERS.deletionRequests.why).toContain(
      'everything the rider synced to it',
    );
    // #1215's review: a ride is sent as a FIT file this app writes, and its
    // signed record carries the ride's name and date.
    for (const dataType of ['Location — precise location', 'Files and docs']) {
      const why = row(dataType)?.why ?? '';
      expect(why, dataType).not.toContain('as the file it was recorded or imported as');
      expect(why, dataType).toContain('a FIT file the app writes from the ride');
    }
    // And the location rule still passes with the new declaration (#778).
    expect(locationClaimFaults(REVIEWED_PERMISSIONS)).toEqual([]);
  });

  it('names what a room sends and what a race publishes in the fitness row — #784, #785', () => {
    const fitness = DATA_SAFETY_DECLARATION.find(
      (answer) => answer.dataType === 'Health and fitness — fitness info',
    );
    expect(fitness?.why).toContain('their power and cadence twice a second while they ride in it');
    expect(fitness?.why).toContain('the weight they declare once as they join');
    expect(fitness?.why).toContain('power-to-weight and never watts');
    // A race shows the flag while it runs, and a group ride shows it to no rider (#5316).
    expect(fitness?.why).toContain(
      'how many seconds ahead or behind they are and whether the room’s check on power has flagged them, which a group ride shows to no rider; never their watts or weight',
    );
    expect(fitness?.why).toContain('over the race and any plausibility flag');
    expect(DATA_PATHS.find((path) => path.id === 'instance')?.dataTypes).toContain(
      'Health and fitness — fitness info',
    );
  });

  it('gives a reason for every answer', () => {
    for (const answer of DATA_SAFETY_DECLARATION) {
      expect(answer.why.length, answer.dataType).toBeGreaterThan(20);
    }
  });
});

/* -------------------------------------------------------------------------- *
 * The section-level answers — #562.
 * -------------------------------------------------------------------------- */

const pathById = (id: string): DataPath => {
  const found = DATA_PATHS.find((path) => path.id === id);
  if (found === undefined) {
    throw new Error(`no path ${id}`);
  }
  return found;
};

const POLICY = readFileSync(
  new URL('../../../../docs/privacy-policy.md', import.meta.url),
  'utf8',
).replace(/\s+/g, ' ');

const policySection = (heading: string): string => {
  const start = POLICY.indexOf(`## ${heading}`);
  expect(start, heading).toBeGreaterThanOrEqual(0);
  const end = POLICY.indexOf('## ', start + 3);
  return POLICY.slice(start, end === -1 ? undefined : end);
};

describe('the section-level answers filed on Play — #562', () => {
  it('are supported by the rows and the paths as filed', () => {
    expect(
      sectionAnswerFaults(DATA_SAFETY_DECLARATION, DATA_PATHS, DATA_SAFETY_SECTION_ANSWERS),
    ).toEqual([]);
  });

  it('are required once any row is collected', () => {
    // The declaration as filed collects seven rows, so this is the live case.
    expect(DATA_SAFETY_DECLARATION.some((row) => row.collected)).toBe(true);
    const faults = sectionAnswerFaults(DATA_SAFETY_DECLARATION, DATA_PATHS, undefined);
    expect(faults).toHaveLength(1);
    expect(faults[0]).toContain('section-level answers are absent');
  });

  it('are not required when nothing is collected', () => {
    const nothing = DATA_SAFETY_DECLARATION.map((row) => ({ ...row, collected: false }));
    expect(sectionAnswerFaults(nothing, [], undefined)).toEqual([]);
  });

  it('refuse a Yes to encrypted in transit while an http path is not a stated exception', () => {
    const unstated: DataSafetySectionAnswers = {
      ...DATA_SAFETY_SECTION_ANSWERS,
      encryptedInTransit: { ...DATA_SAFETY_SECTION_ANSWERS.encryptedInTransit, exceptions: [] },
    };
    const faults = sectionAnswerFaults(DATA_SAFETY_DECLARATION, DATA_PATHS, unstated);
    expect(faults).toEqual([
      'encrypted in transit is answered Yes, and path own-computer can be plain http without being a stated exception',
    ]);
  });

  it('accept a No to encrypted in transit with an http path', () => {
    const no: DataSafetySectionAnswers = {
      ...DATA_SAFETY_SECTION_ANSWERS,
      encryptedInTransit: { answer: false, exceptions: [], why: 'a control' },
    };
    expect(sectionAnswerFaults(DATA_SAFETY_DECLARATION, DATA_PATHS, no)).toEqual([]);
  });

  it('refuse an exception that names no unencrypted path', () => {
    const stale: DataSafetySectionAnswers = {
      ...DATA_SAFETY_SECTION_ANSWERS,
      encryptedInTransit: {
        ...DATA_SAFETY_SECTION_ANSWERS.encryptedInTransit,
        exceptions: ['own-computer', 'map-tiles'],
      },
    };
    expect(sectionAnswerFaults(DATA_SAFETY_DECLARATION, DATA_PATHS, stale)).toEqual([
      'exception map-tiles names no unencrypted path',
    ]);
  });

  it('refuse a collected row that leaves by no recorded path', () => {
    // Without this a new collected row could escape the encryption check by
    // simply not being in DATA_PATHS.
    const without = DATA_PATHS.map((path) => ({
      ...path,
      dataTypes: path.dataTypes.filter((type) => type !== 'Personal info — Name'),
    }));
    expect(
      sectionAnswerFaults(DATA_SAFETY_DECLARATION, without, DATA_SAFETY_SECTION_ANSWERS),
    ).toEqual(['Personal info — Name is collected and leaves by no recorded path']);
  });

  it('refuse a path that carries a row declared not collected', () => {
    const extra = [
      ...DATA_PATHS,
      { id: 'extra', dataTypes: ['App activity'], encryptedInTransit: true, why: 'a control' },
    ];
    expect(
      sectionAnswerFaults(DATA_SAFETY_DECLARATION, extra, DATA_SAFETY_SECTION_ANSWERS),
    ).toEqual(['path extra carries App activity, which is not a collected row']);
  });

  it('refuse a Yes to deletion requests with no way to make one', () => {
    const blank: DataSafetySectionAnswers = {
      ...DATA_SAFETY_SECTION_ANSWERS,
      deletionRequests: { ...DATA_SAFETY_SECTION_ANSWERS.deletionRequests, how: ' ' },
    };
    expect(sectionAnswerFaults(DATA_SAFETY_DECLARATION, DATA_PATHS, blank)).toEqual([
      'deletion requests are answered Yes with no way to make one',
    ]);
  });

  it('record the owner’s answers of 2026-09-30: Yes, and Yes by email', () => {
    const { encryptedInTransit, deletionRequests } = DATA_SAFETY_SECTION_ANSWERS;
    expect(encryptedInTransit.answer).toBe(true);
    expect(encryptedInTransit.exceptions).toEqual(['own-computer']);
    expect(deletionRequests.answer).toBe(true);
    expect(DELETION_REQUEST_EMAIL).toBe('privacy@openzigs.com');
    expect(deletionRequests.how).toContain(DELETION_REQUEST_EMAIL);
    // #906: the in-app path, by the label its button carries, and the web page.
    expect(deletionRequests.how).toContain('#906');
    expect(ACCOUNT_DELETION_IN_APP).toBe(ERASE_ACCOUNT_TEXT.erase);
    expect(deletionRequests.how).toContain(ACCOUNT_DELETION_IN_APP);
    expect(ACCOUNT_DELETION_WEB_PAGE).toBe(ACCOUNT_DELETION_URL);
    expect(deletionRequests.how).toContain(ACCOUNT_DELETION_WEB_PAGE);
    expect(deletionRequests.how).not.toContain('until');
    expect(deletionRequests.why).not.toContain('until #906');
    for (const answer of [encryptedInTransit, deletionRequests]) {
      expect(answer.why).toContain('2026-09-30');
    }
  });

  it('cite the Play Console Help page they were read against, dated', () => {
    expect(SECTION_ANSWERS_PLAY_HELP.url).toMatch(/^https:\/\/support\.google\.com\//);
    expect(SECTION_ANSWERS_PLAY_HELP.read).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(SECTION_ANSWERS_PLAY_HELP.encryption).toContain('encrypted in transit');
    expect(SECTION_ANSWERS_PLAY_HELP.deletion).toContain('request that their data is deleted');
  });

  it('give a reason for every path', () => {
    for (const path of DATA_PATHS) {
      expect(path.why.length, path.id).toBeGreaterThan(20);
    }
  });
});

describe('each path’s encryption answer is the one the client enforces — #562', () => {
  // A path's `encryptedInTransit` is a claim about which addresses the client
  // accepts. Each is held to the rule that decides it, in the direction that
  // would make the answer wrong.

  it('the rider’s own computer accepts a plain http address, so that path is not encrypted', () => {
    const plain = endpointDecision({
      address: 'http://192.168.1.20:8080',
      model: 'a-model',
      switchedOn: true,
    });
    expect(plain.refusal).toBeUndefined();
    expect(pathById('own-computer').encryptedInTransit).toBe(plain.endpoint === undefined);
  });

  it('names no path to a hosted model from the device — #1103', () => {
    // The device sends a hosted model nothing since #1103; the rider's
    // instance does, and that leg is the instance's.
    expect(DATA_PATHS.map((path) => path.id)).not.toContain('hosted-model');
    expect(pathById('own-computer').dataTypes).toStrictEqual(['Photos and videos']);
  });

  it('an instance refuses plain http across a network, and admits it only to this device', () => {
    expect(instanceAddress('http://ride.example').kind).toBe('refused');
    expect(instanceAddress('http://192.168.1.20:8787').kind).toBe('refused');
    // Loopback is admitted, and never leaves the device, so it is not transit.
    expect(instanceAddress('http://localhost:8787').kind).toBe('accepted');
    expect(pathById('instance').encryptedInTransit).toBe(true);
  });

  it('the map is fetched over https', () => {
    // Read as text: `basemap.ts` reads `import.meta.env`, which this package's
    // program has no types for, so importing it would not typecheck here.
    const basemap = readFileSync(
      new URL('../../../web/src/map/basemap.ts', import.meta.url),
      'utf8',
    );
    const published = /PUBLISHED_BASEMAP_URL = '([^']+)'/.exec(basemap)?.[1];
    expect(published, 'PUBLISHED_BASEMAP_URL').toBeDefined();
    expect(new URL(published ?? '').protocol).toBe('https:');
    expect(pathById('map-tiles').encryptedInTransit).toBe(true);
  });
});

describe('the privacy policy agrees with the section-level answers — #562', () => {
  it('discloses the exception wherever the rider’s own computer is described', () => {
    // Play's form cannot carry the exception to its Yes, so the policy is the
    // only place a rider can read it.
    expect(pathById('own-computer').encryptedInTransit).toBe(false);
    expect(policySection('Pictures sent to your own computer')).toContain(
      'not encrypted on the way',
    );
    // #1103 removed *A ride sent to your own computer*, and the path with it.
    expect(POLICY).not.toContain('## A ride sent to your own computer');
  });

  it('says everything else travels encrypted, naming the one exception', () => {
    const leaves = policySection('What leaves the device');
    expect(leaves).toContain('encrypted on the way');
    expect(leaves).toContain('except');
    expect(leaves).toContain('your own computer');
  });

  it('the web page for requesting deletion gives the same address — #906', () => {
    const page = readFileSync(
      new URL(`../../../../${ACCOUNT_DELETION_PATH}`, import.meta.url),
      'utf8',
    );
    expect(page).toContain(DELETION_REQUEST_EMAIL);
  });

  it('names the deletion address where it says how to delete, and in Contact', () => {
    expect(policySection('Deleting your data')).toContain(DELETION_REQUEST_EMAIL);
    expect(policySection('Contact')).toContain(DELETION_REQUEST_EMAIL);
    expect(POLICY).toContain(`**Deleting what an instance holds.**`);
    const instance = POLICY.slice(POLICY.indexOf('**Deleting what an instance holds.**'));
    expect(instance.slice(0, 600)).toContain(DELETION_REQUEST_EMAIL);
  });
});

describe('the reviewed permission list supports the declaration', () => {
  it('has no fault in it', () => {
    expect(locationClaimFaults(REVIEWED_PERMISSIONS)).toEqual([]);
  });

  it('is a list that would have faults if the bound were dropped', () => {
    // The control. `locationClaimFaults(REVIEWED_PERMISSIONS)` being empty is
    // only evidence if this list is one the rule can fail — a reviewed list
    // that happened to contain no location permission at all would pass the
    // assertion above while proving nothing.
    const unbounded = REVIEWED_PERMISSIONS.map((one) =>
      LOCATION_PERMISSIONS.includes(one.name) ? { ...one, maxSdkVersion: null } : one,
    );
    expect(locationClaimFaults(unbounded).length).toBeGreaterThan(0);
  });
});

/* -------------------------------------------------------------------------- *
 * The artefact. Skips loudly without a Gradle build.
 * -------------------------------------------------------------------------- */

const SHIPPED = mergedManifests();

let announced = false;

function shipped(ctx: TestContext): readonly MergedManifest[] {
  if (SHIPPED.length === 0) {
    if (!announced) {
      announced = true;
      process.stderr.write(`\n${mergedManifestAbsence()}\n\n`);
    }
    ctx.skip(MERGED_MANIFEST_SKIPPED);
  }
  return SHIPPED;
}

describe('the manifest the app actually ships supports the declaration', () => {
  it('carries no location permission the declaration cannot survive', (ctx) => {
    for (const merged of shipped(ctx)) {
      expect(
        locationClaimFaults(usesPermissions(merged.xml)),
        `${merged.variant}: ${merged.path}`,
      ).toEqual([]);
    }
  });

  it('is a manifest the rule could have failed', (ctx) => {
    // The same control as above, against the real artefact: if the merge ever
    // stopped carrying a location permission the assertion above would pass
    // vacuously, and this is what notices.
    for (const merged of shipped(ctx)) {
      const permissions = usesPermissions(merged.xml);
      const located = permissions.filter((one) => LOCATION_PERMISSIONS.includes(one.name));
      expect(located.length, `${merged.variant}: no location permission to check`).toBeGreaterThan(
        0,
      );
      expect(
        locationClaimFaults(permissions.map((one) => ({ ...one, maxSdkVersion: null }))).length,
      ).toBeGreaterThan(0);
    }
  });
});

describe('a hosted service on the rider’s own key, sent to by their instance (#1251, #1104 B8)', () => {
  const row = (dataType: string) =>
    DATA_SAFETY_DECLARATION.find((answer) => answer.dataType === dataType);

  it.each(['Health and fitness — health info', 'Health and fitness — fitness info'])(
    'the %s row says the instance sends the numbers on, masked, to the address the consent names',
    (dataType) => {
      const why = row(dataType)?.why ?? '';
      expect(why).toContain(
        'the instance sends those numbers, masked, to that service at the https address the rider’s consent names',
      );
      expect(why).toContain('That service is a third party, hence shared.');
      expect(why).toContain('is withdrawn when the address changes');
      expect(why).toContain('the key is always the rider’s own, never the operator’s');
      expect(row(dataType)).toMatchObject({ collected: true, shared: true, optional: true });
    },
  );

  it('the rider’s own text is SHARED: parts of it can be sent on, masked, and masking promises nothing', () => {
    const answer = row('App activity — Other user-generated content');
    expect(answer).toMatchObject({ collected: true, shared: true, optional: true });
    expect(answer?.why).toContain('those parts are sent to it, masked first');
    expect(answer?.why).toContain(
      'Masking cannot guarantee that nothing personal in free text gets through',
    );
    // Analytics is still not collected: the split row is what moved.
    expect(row('App activity')).toMatchObject({ collected: false, shared: false });
  });

  it('says the privacy zones go to the instance and not to the service, and no location row is shared', () => {
    const why = row('Location — precise location')?.why ?? '';
    expect(why).toContain(
      'their privacy zones — each one’s name, centre and radius — go to that instance',
    );
    expect(why).toContain('the zones are not sent to the service');
    expect(row('Location — precise location')?.shared).toBe(false);
    expect(row('Location — approximate location')?.shared).toBe(false);
  });
});

describe('a write-up asked of the rider’s instance (#1102, #1104 B8)', () => {
  const row = (dataType: string) =>
    DATA_SAFETY_DECLARATION.find((answer) => answer.dataType === dataType);

  it.each(['Health and fitness — health info', 'Health and fitness — fitness info'])(
    'the %s row says a ride’s numbers go to the instance, sealed, never a picture or a position',
    (dataType) => {
      const why = row(dataType)?.why ?? '';
      expect(why).toContain('asks the instance they connected for a write-up (#1102)');
      expect(why).toContain('sealed on the device for that instance alone (ADR 0047)');
      expect(why).toContain('no position, altitude, date or identifier is in the numbers');
      expect(why).toContain('no picture is ever sent');
      // The rider's own instance is not a third party: the answers do not move.
      expect(row(dataType)).toMatchObject({ collected: true, shared: true, optional: true });
    },
  );
});

describe('block summaries sent during a ride, for a re-plan (#1245, ADR 0048 D-10)', () => {
  const row = (dataType: string) =>
    DATA_SAFETY_DECLARATION.find((answer) => answer.dataType === dataType);

  it.each([
    [
      'Health and fitness — health info',
      'its mean and highest heart rate, and how long the heart rate was inside the range the rider chose',
    ],
    [
      'Health and fitness — fitness info',
      'its mean power as a share of the rider’s threshold power, its mean cadence and how many times the target was eased',
    ],
  ])(
    'the %s row says what a summary carries, when it is sent, to whom, and that it is off per ride',
    (dataType, carries) => {
      const why = row(dataType)?.why ?? '';
      expect(why).toContain(carries);
      expect(why).toContain(
        'With re-plans during the ride switched on for a ride (#1245; off at the start of every ride)',
      );
      expect(why).toContain(
        'is sent during the ride, as a block begins and never more often than every 3 minutes, to the instance the rider connected',
      );
      expect(why).toContain('which keeps each request for 7 days');
      // No hosted source: #1244 asks only the instance's own model, so a re-plan shares nothing.
      expect(why).toContain(
        'the app asks for no hosted service for a re-plan, so a re-plan sends nothing to a third party and does not add to shared',
      );
      expect(why).not.toContain('the instance sends them on');
      expect(why).not.toContain('effort check-in');
      expect(why).toContain(
        'No position, date, name or identifier is in a summary, and no second-by-second recording is sent',
      );
      // Collected and shared before this: the answers filed on Play do not move.
      expect(row(dataType)).toMatchObject({ collected: true, shared: true, optional: true });
    },
  );

  it('the rider’s own text row names the workout goals and what a re-plan’s model may look up', () => {
    const answer = row('App activity — Other user-generated content');
    expect(answer).toMatchObject({ collected: true, shared: true, optional: true });
    expect(answer?.why).toContain(
      'go to their instance with each block summary, sealed, and the model on the instance’s own machine or its own private network may look up',
    );
    expect(answer?.why).toContain(
      'what the rider wrote about their goals and the blocks of their saved workouts, if synced',
    );
    expect(answer?.why).toContain(
      'but not the time they want to spend in their range, which the app leaves out',
    );
    expect(answer?.why).toContain(
      'the app asks for no hosted service for a re-plan, so none of it is sent to a third party',
    );
    expect(answer?.why).not.toContain('those are sent to it, masked first');
  });

  it('the rider’s own text row names each ride’s re-plan record, which a sync sends (#1315)', () => {
    expect(row('App activity — Other user-generated content')?.why).toContain(
      'each ride’s write-up, side-camera report and record of the re-plans accepted or refused during it (#1315), stay on the device until the rider syncs',
    );
  });

  it('the health info row names the heart-rate numbers the rider chose, which travel too', () => {
    const why = row('Health and fitness — health info')?.why ?? '';
    expect(why).toContain(
      'the range of each heart-rate-hold block of the workout, in beats per minute',
    );
    expect(why).toContain(
      'from their workout goals the heart-rate range and the heart rate they chose not to go above',
    );
  });

  it('moves no other row: location, photos and identifiers say nothing of a re-plan', () => {
    const others = DATA_SAFETY_DECLARATION.filter((answer) => answer.why.includes('re-plan'));
    expect(others.map((answer) => answer.dataType)).toStrictEqual([
      'Health and fitness — health info',
      'Health and fitness — fitness info',
      'App activity — Other user-generated content',
    ]);
  });
});
