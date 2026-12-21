// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The gate #48's third, fourth and fifth acceptance criteria name.
 *
 * - **Criterion 4** — automated accessibility checks on *every* route. The
 *   suite iterates `ALL_ROUTES` rather than naming views, so a route added to
 *   the table is audited without anyone remembering to add a case here.
 * - **Criterion 3** — every interactive control reachable and operable by
 *   keyboard, asserted rather than inspected. `activateWithKeyboard` refuses to
 *   activate anything it cannot focus first, which is what makes "operable"
 *   more than a click in disguise.
 * - **Criterion 5** — focus is managed on navigation: it moves to the new view
 *   rather than being left on a link describing the page you have left.
 *
 * This file runs in CI both inside `pnpm run test:coverage` and again as the
 * dedicated `pnpm run test:a11y` step, so an accessibility regression fails
 * under a check named for what broke.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createSegment,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  unixSeconds,
  type GeographicPosition,
} from '@onyourleft/domain';
import type { BluetoothPort } from '@onyourleft/sensors/web-bluetooth';

import { ridingSnapshot, stubRideController } from '../ride/testing';
import { stubMatchPort } from '../segments/match-testing';
import { stubSegments } from '../segments/testing';
import type { MatchPort } from '../segments/match-port';
import type { SegmentPort } from '../segments/store-port';
import { AppShell } from '../shell/AppShell';
import { readBasemapConfig } from '../map/basemap';
import {
  ALL_ROUTES,
  groupDestination,
  hrefFor,
  ROUTES,
  routeById,
  type RouteDefinition,
} from '../shell/routes';
import type { ActivityRecord, AthleteRecord, SegmentRecord, UnitSystem } from '@onyourleft/store';
import { activityId, athleteId, segmentId } from '@onyourleft/store';

import type { UnitsPort } from '../units/store-port';
import type { AthleteMassPort } from '../athlete/store-port';

import type { CapabilityProbe } from '../support/bluetooth-support';
import { CameraController } from '../camera/session';
import {
  activateWithKeyboard,
  mount,
  queryAll,
  settle,
  typeInto,
  type Mounted,
} from '../testing/mount';

import {
  openRoute,
  POPULATED_INSTANCE_SECTIONS,
  selectFixtureItem,
} from '../testing/hierarchy-walk';
import { INSTANCE_RECEIVES_LEAD } from '../views/InstanceView';
import {
  INSTANCE_SECTIONS,
  INSTANCE_SECTIONS_LABEL,
  type InstanceSectionId,
} from '../views/instance-sections';
import { CHANGE_NAME_TEXT } from '../views/InstanceName';
import { INSTANCE_KEY_HEADING } from '../views/InstanceKeys';
import { HOSTED_PANEL_HEADING } from '../ride-analysis/hosted-consent';
import { answerTwoPanes } from '../testing/panes';
import { SELECTED_HEADING_ID } from '../shell/ListDetail';
import { hrefForFileJob, hrefForInstanceSection, hrefForSelection } from '../shell/routes';
import type { StoreHarness } from '@onyourleft/store/testing';
import { emptyTransferPort } from '../testing/transfer-port';
import { FILE_JOBS } from '../transfer/file-jobs';
import { ERASE_CONFIRM_HEADING } from '../transfer/TransferView';

import {
  accessibleName,
  auditAccessibility,
  formatViolations,
  keyboardReachableElements,
  tabbableElements,
} from './audit';
import { browserSecureWindow } from '../camera/secure-window-testing';

// `join` rather than `new URL(…, import.meta.url)`, which Vite rewrites into an asset URL.
const THEME = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../design/theme.css'),
  'utf8',
);

/**
 * A browser that can pair.
 *
 * The audit runs against the *capable* branch on purpose: it is the branch with
 * the most controls in it, so it is the one with the most to get wrong. The
 * incapable branches are audited too, below.
 */
function workingBluetooth(available = true): BluetoothPort {
  return {
    getAvailability: async () => Promise.resolve(available),
    requestDevice: async () => Promise.reject(new Error('no chooser in a test')),
  };
}

const CAPABLE: CapabilityProbe = { bluetooth: workingBluetooth(), secureContext: true };
const NO_BLUETOOTH: CapabilityProbe = { bluetooth: undefined, secureContext: true };

let mounted: Mounted | undefined;
let restorePanes: (() => void) | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  restorePanes?.();
  restorePanes = undefined;
  globalThis.location.hash = '';
});

/**
 * The ride screen, mid-ride.
 *
 * The **busiest** state on purpose: recording, a trainer under ERG control, a
 * stale channel, a paired sensor with a "forget" control and four pairing
 * buttons. That is where the controls are, and a route audited in its empty
 * state is a route audited where there is nothing to get wrong. #49's controls
 * are all reachable from here, so they are all covered by the loops below
 * without this file naming any of them.
 */
function midRide(): Parameters<typeof AppShell>[0]['rideController'] {
  return stubRideController(ridingSnapshot()).controller;
}

/**
 * A settings port that answers, so the **control** is what gets audited.
 *
 * ⚠️ Without it `/settings` renders its `UNITS_NO_STORE` explanation — a
 * paragraph with nothing interactive in it — and the radio group #238 adds is
 * audited nowhere, while this file's route loop still reports the route as
 * covered. That is the vacuous pass a review caught: the gate ran, the route
 * was green, and the only new control on it had never been rendered under it.
 */
function settingsPort(): UnitsPort {
  const owner = athleteId('local');
  return {
    athleteId: owner,
    store: {
      setAthleteUnits: (id, units): Promise<AthleteRecord | undefined> =>
        Promise.resolve({
          id,
          displayName: 'You',
          createdAt: 0 as AthleteRecord['createdAt'],
          units,
        }),
    },
  };
}

/**
 * The same, for the weight box #325 adds to that screen.
 *
 * ⚠️ **The same trap, a second time and in the same file.** With no
 * `athleteMass` port the settings route renders `MASS_NO_STORE` — a paragraph
 * with nothing interactive in it — so the route loop below would report the
 * screen clean while the labelled input, its button and its live status message
 * had never been rendered under the audit.
 */
function athleteMassPort(): AthleteMassPort {
  const owner = athleteId('local');
  return {
    athleteId: owner,
    store: {
      setAthleteMass: (id, mass): Promise<AthleteRecord | undefined> =>
        Promise.resolve({
          id,
          displayName: 'You',
          createdAt: 0 as AthleteRecord['createdAt'],
          ...(mass === undefined ? {} : { mass }),
        }),
    },
  };
}

/**
 * Segment ports that answer, so the **controls** are what get audited (#282).
 *
 * ⚠️ The same vacuous pass `settingsPort` above records, in a second place. A
 * `/segments` mounted with no port renders `SegmentsView`'s "No storage"
 * `StatusMessage` — a paragraph with nothing interactive in it — and returns
 * before the create form or #282's "Match my rides" control exist at all,
 * while the route loop below still reports `/segments` as covered. A review of
 * #290 caught it on the new control; the create form (#64) had been outside
 * the audit since it was written.
 */
const SEGMENTS_ATHLETE = athleteId('local');
const SEGMENTS_ORIGIN_LATITUDE = 51.5;
const SEGMENTS_ORIGIN_LONGITUDE = -0.12;
const METRES_PER_DEGREE_LATITUDE = 111_194.9;
const SEGMENTS_NOW = unixSeconds(1_760_000_000);

/** A straight northbound track, which is all the matcher needs to find one. */
function northward(count: number, spacingMetres = 50): GeographicPosition[] {
  const step = spacingMetres / METRES_PER_DEGREE_LATITUDE;
  return Array.from({ length: count }, (_unused, index) =>
    geographicPosition(
      degreesLatitude(SEGMENTS_ORIGIN_LATITUDE + index * step),
      degreesLongitude(SEGMENTS_ORIGIN_LONGITUDE),
    ),
  );
}

function segmentsRide(): ActivityRecord {
  return {
    id: activityId('ride-1'),
    athleteId: SEGMENTS_ATHLETE,
    name: 'Morning ride',
    startedAt: SEGMENTS_NOW,
    startedAtTimeZone: 'UTC',
    elapsedTime: 3600 as ActivityRecord['elapsedTime'],
    movingTime: 3500 as ActivityRecord['movingTime'],
    distance: 30_000 as ActivityRecord['distance'],
    visibility: 'private',
    hasPosition: true,
    mayBeRaced: false,
    createdAt: SEGMENTS_NOW,
  };
}

function aSegment(geometry: readonly GeographicPosition[]): SegmentRecord {
  const built = createSegment({
    id: 'the-drag',
    createdBy: SEGMENTS_ATHLETE,
    name: 'The long drag',
    sport: 'ride',
    geometry,
    elevationSource: 'none',
    visibility: 'private',
    createdAt: SEGMENTS_NOW,
  });
  return { ...built, id: segmentId(built.id), createdBy: SEGMENTS_ATHLETE };
}

function segmentsPort(): SegmentPort {
  const geometry = northward(26, 20);
  return stubSegments(SEGMENTS_ATHLETE, [{ activity: segmentsRide(), track: northward(21) }], {
    existing: [aSegment(geometry)],
  });
}

/**
 * A library the sweep finds one effort in, and one traversal it abandons.
 *
 * Both, in one press: the success `StatusMessage` and the labelled gap note are
 * the two messages #282 adds, and a press that produced neither would audit the
 * control and none of what it renders.
 */
function matchPort(): MatchPort {
  const geometry = northward(26, 20);
  const step = 20 / METRES_PER_DEGREE_LATITUDE;
  const leadIn = [4, 3, 2, 1].map((back) =>
    geographicPosition(
      degreesLatitude(SEGMENTS_ORIGIN_LATITUDE - back * step),
      degreesLongitude(SEGMENTS_ORIGIN_LONGITUDE),
    ),
  );
  const holed = [
    ...geometry.slice(0, 12),
    ...Array.from<undefined>({ length: 40 }).fill(undefined),
    ...geometry.slice(12),
  ];
  return stubMatchPort({
    athleteId: SEGMENTS_ATHLETE,
    rides: [
      { activity: segmentsRide(), track: [...leadIn, ...geometry] },
      {
        activity: {
          ...segmentsRide(),
          id: activityId('ride-2'),
          startedAt: unixSeconds(1_760_003_600),
        },
        track: [...leadIn, ...holed],
      },
    ],
    segments: [aSegment(geometry)],
  });
}

/**
 * A camera controller whose port never opens anything, so the **controls** on
 * `/camera` are what get audited (#382).
 *
 * ⚠️ The vacuous pass `settingsPort` above records, a fourth time. With no
 * controller `CameraView` renders {@link CAMERA_NO_PORT} — a paragraph with
 * nothing interactive in it — and the route loop below would report `/camera`
 * clean while the consent tick box, its label and every button had never been
 * rendered under the audit.
 *
 * The port refuses at `cameraAvailability()`, which is what a machine with no camera
 * genuinely answers, so the screen reaches its consent controls and then its
 * refusal screen — both of which have something to get wrong.
 */
function cameraController(): CameraController {
  return new CameraController({
    secureWindow: browserSecureWindow(),
    port: {
      cameraAvailability: () => Promise.resolve({ kind: 'no-camera' as const }),
      requestCameraAccess: () => Promise.resolve({ kind: 'no-camera' as const }),
      startCamera: () => Promise.reject(new Error('no camera in a test')),
    },
    // No timer in an audit: the controller only schedules one once a camera is
    // actually running, and this port never lets one run.
    schedule: () => () => undefined,
  });
}

async function open(
  path: string,
  capabilities: CapabilityProbe = CAPABLE,
  units?: UnitSystem,
): Promise<Mounted> {
  globalThis.location.hash = `#${path}`;
  const result = await mount(
    <AppShell
      capabilities={capabilities}
      rideController={midRide()}
      settings={settingsPort()}
      athleteMass={athleteMassPort()}
      segments={segmentsPort()}
      match={matchPort()}
      camera={cameraController()}
      basemap={readBasemapConfig({})}
      {...(units === undefined ? {} : { units })}
    />,
  );
  await settle();
  mounted = result;
  return result;
}

function expectClean(where: string): void {
  const violations = auditAccessibility(document);
  expect(
    violations.length === 0 ? '' : `${where}\n${formatViolations(violations)}`,
    `accessibility violations on ${where}`,
  ).toBe('');
}

describe('criterion 4 — every route passes the automated audit', () => {
  for (const route of ALL_ROUTES) {
    it(`${route.id} (${route.path}) has no accessibility violations`, async () => {
      await open(route.path);
      expect(document.querySelector('h1')?.textContent).toBe(route.title);
      expectClean(`${route.id} with Bluetooth available`);
    });
  }

  it('the settings route passes with its controls actually rendered, and its refusal', async () => {
    // ⚠️ **The vacuous pass, guarded rather than described.** The loop above
    // reports `/settings` clean either way; these two lines are what say the
    // audit had something to look at. #238's radio group and #325's weight box
    // are both gone the moment a port is missing, and the file header records
    // that this has already happened once.
    // #3642: each in its group, opened at its own address.
    await open('/settings/selected/maps');
    // The map-tiles switch (the owner's decision of 2026-09-25) renders only
    // for a build with a basemap, so `open` hands the shell the published one
    // and this says the audit had the switch to look at.
    expect(document.querySelector('.oyl-map-tiles input[type="checkbox"]')).not.toBeNull();
    expectClean('settings, the Maps group');
    mounted?.unmount();

    await open('/settings/selected/you');
    expect(queryAll(document, 'input[type="radio"]').length).toBeGreaterThan(0);
    expect(document.querySelector('#oyl-rider-mass')).not.toBeNull();

    // And the state the loop cannot reach: a refusal, which is a live region
    // beside a labelled input and is where an `aria-describedby` goes dangling.
    const box = document.querySelector('#oyl-rider-mass');
    await typeInto(box as HTMLInputElement, '6.5');
    const save = queryAll(document, 'button').find(
      (candidate) => (candidate.textContent ?? '').trim() === 'Save weight',
    );
    expect(save, 'the save control is not on the settings page').not.toBeUndefined();
    await activateWithKeyboard(save as HTMLElement);
    await settle();

    expect(document.body.textContent).toContain('Your weight must be a number');
    expectClean('settings with a refused weight');
  });

  it('the Ride screen group passes with its Advanced disclosure closed and open — #3643', async () => {
    await open('/settings/selected/ride-screen');
    const details = document.querySelector<HTMLDetailsElement>(
      'details[data-oyl-advanced="settings-ride-screen"]',
    );
    expect(details, 'no Advanced disclosure in the Ride screen group').not.toBeNull();
    expect(details?.open).toBe(false);
    expectClean('settings, the Ride screen group, Advanced closed');
    if (details !== null) details.open = true;
    await settle();
    // The readings' own heading is now laid out, under the HUD's.
    expect(details?.querySelector('h3')?.textContent).toBe('Ride screen readings');
    expectClean('settings, the Ride screen group, Advanced open');
  });

  it('the Look and sound group passes with its Advanced disclosure closed and open — #3644', async () => {
    await open('/settings/selected/look-and-sound');
    const details = document.querySelector<HTMLDetailsElement>(
      'details[data-oyl-advanced="settings-look-and-sound"]',
    );
    expect(details, 'no Advanced disclosure in the Look and sound group').not.toBeNull();
    expect(details?.open).toBe(false);
    expectClean('settings, the Look and sound group, Advanced closed');
    if (details !== null) details.open = true;
    await settle();
    // The four rows are inside a group with a name a screen reader meets first.
    const group = details?.querySelector('[role="group"]');
    expect(group === null || group === undefined ? '' : accessibleName(group)).toBe(
      'How often each announcement is spoken',
    );
    expect(group?.querySelectorAll('fieldset')).toHaveLength(4);
    expectClean('settings, the Look and sound group, Advanced open');
  });

  it('the You and Games and world groups pass with #3645’s sections on screen', async () => {
    // #3645: the loop above audits only the list of groups. You ends with a
    // section that is a link and nothing else, and Games and world draws two
    // switches under one Draft heading: both are where a name or a reference
    // goes missing, so each group is audited with them on screen.
    await open('/settings/selected/you');
    const thresholds = document.querySelector('#oyl-thresholds-pointer-heading');
    expect(thresholds?.tagName).toBe('H3');
    expect(thresholds?.closest('section')?.querySelector('a')).not.toBeNull();
    expectClean('settings, the You group');
    mounted?.unmount();

    await open('/settings/selected/games-and-world');
    expect(
      queryAll(document, 'main h3').map((heading) => (heading.textContent ?? '').trim()),
    ).toEqual(['Game world', 'Draft', 'Help in Delivery', 'Help in a lap race']);
    expectClean('settings, the Games and world group');
  });

  it('the devices route passes in a browser with no Bluetooth at all', async () => {
    // The Safari and Firefox branch renders different markup — a different
    // status tone, a paragraph instead of a list. Auditing only the happy path
    // would leave the branch a quarter of visitors see unchecked.
    await open('/devices', NO_BLUETOOTH);
    expect(document.body.textContent).toContain('Safari and Firefox');
    expectClean('devices with no Bluetooth');
  });

  it('the segments route passes with the sweep’s result on screen, not only its control', async () => {
    // ⚠️ The loop above audits the control; the two messages it renders appear
    // only after a press, and a message is where a live region, a label and a
    // heading order get broken. Pressed by keyboard for the same reason
    // criterion 3 does: a control that cannot be focused cannot be activated
    // here at all.
    await open('/segments');
    const button = queryAll(document, 'button').find(
      (candidate) => (candidate.textContent ?? '').trim() === 'Match my rides',
    );
    expect(button, 'the sweep control is not on the segments page').not.toBeUndefined();

    await activateWithKeyboard(button as HTMLElement);
    await settle();

    // Both messages, so this is not auditing an unchanged page.
    expect(document.body.textContent).toContain('Matched 2 rides against 1 segment');
    expect(document.body.textContent).toContain('gap in the recording');
    expectClean('segments after a sweep');
  });

  it('the ride detail route passes with a model’s write-up and the ask on it — #805', async () => {
    // The loop above opens the route with no store, where there is no ride and
    // so no write-up. The populated fixture has both, and the ask set up.
    mounted = await openRoute(routeById('activity-detail'), true);
    const section = document.querySelector('section[aria-labelledby="oyl-write-up-heading"]');
    expect(
      section?.querySelector('.oyl-write-up__text'),
      'no write-up is on the page',
    ).not.toBeNull();
    expect(section?.querySelector('button'), 'no ask control is on the page').not.toBeNull();
    expectClean('activity-detail with a write-up');
  });

  it('the workouts route passes with its import closed and open, and no heading in the summary — #3649', async () => {
    // The import is a closed disclosure under the builder. Its `h2` went with
    // it: a heading may not sit in a summary, and the outline runs on from the
    // builder's sections with no gap where it stood.
    mounted = await openRoute(routeById('workouts'), true);
    const details = document.querySelector('#workout-file')?.closest('details');
    expect(details, 'the workout file picker is not in a disclosure').not.toBeNull();
    expect(details?.open).toBe(false);
    const summary = details?.querySelector(':scope > summary');
    expect(summary?.textContent).toBe('Import a workout file');
    expect(summary?.querySelector('h1, h2, h3, h4, h5, h6')).toBeNull();
    expect(
      queryAll(document, 'main [data-oyl-pane="detail"] :is(h2, h3)').map((heading) => [
        heading.tagName,
        heading.textContent,
      ]),
    ).toEqual([
      ['H2', 'Build a workout'],
      // #4542: the workout follows the form that adds a block.
      ['H3', 'Add a block'],
      ['H3', 'This workout'],
    ]);
    expectClean('workouts, the import closed');
    details?.setAttribute('open', '');
    expectClean('workouts, the import open');
  });

  it('the ride route passes with no controller, which is what Safari and Firefox get', async () => {
    // The other branch of the ride screen: an explanation and a link, and no
    // control that cannot work. Auditing only the mid-ride state would leave
    // the branch a quarter of visitors see unchecked, exactly as the
    // no-Bluetooth devices case above.
    globalThis.location.hash = '#/ride';
    mounted = await mount(<AppShell capabilities={NO_BLUETOOTH} />);
    await settle();

    expect(document.body.textContent).toContain('cannot pair Bluetooth sensors');
    expectClean('ride with no controller');
  });

  it('the devices route passes while the probe is still in flight', async () => {
    // The loading state is a real state — it lasts for as long as
    // `getAvailability()` takes, which on a cold adapter is not instant — and
    // it contains a live region. Held open with a promise this test resolves,
    // rather than by not awaiting: an unresolved probe is the only way to
    // observe the state at all, since `mount` already flushes microtasks.
    let release = (): void => {};
    const pending = new Promise<boolean>((resolve) => {
      release = () => {
        resolve(true);
      };
    });
    globalThis.location.hash = '#/devices';
    mounted = await mount(
      <AppShell
        capabilities={{
          bluetooth: {
            getAvailability: async () => pending,
            requestDevice: async () => Promise.reject(new Error('no chooser in a test')),
          },
          secureContext: true,
        }}
      />,
    );

    expect(document.body.textContent).toContain('Looking for Bluetooth');
    expectClean('devices while probing');

    release();
    await settle();
    expect(document.body.textContent).toContain('Bluetooth is available');
  });
});

describe('#238 criterion 6 — every route passes the audit in either unit system', () => {
  // ⚠️ **Both settings, every route.** #238 asks for this explicitly, and the
  // failure it is watching for is a legibility one rather than a structural
  // one: an imperial reading is a different string — `1312 ft` where metric
  // says `400 m` — and a longer one is what overflows a tile. jsdom performs no
  // layout so nothing here can assert a width, but the structural rules
  // (`audit.ts`) and the names every control carries are checked against the
  // markup that actually renders in each system, which is the half that is
  // checkable without a browser. Stated rather than implied, so nobody reads
  // this loop as proving more than it does.
  for (const route of ALL_ROUTES) {
    it(`${route.id} (${route.path}) has no accessibility violations in miles`, async () => {
      await open(route.path, CAPABLE, 'imperial');
      expect(document.querySelector('h1')?.textContent).toBe(route.title);
      expectClean(`${route.id} reading in miles`);
    });
  }

  it('renders a different string on a route that shows a distance, so this is not a no-op', async () => {
    // Without this the loop above could pass with the preference doing
    // nothing at all — the classic vacuous parameterisation.
    await open('/routes/new', CAPABLE, 'metric');
    const metric = document.body.textContent ?? '';
    mounted?.unmount();
    mounted = undefined;

    await open('/routes/new', CAPABLE, 'imperial');
    const imperial = document.body.textContent ?? '';

    expect(imperial).not.toBe(metric);
  });
});

describe('criterion 3 — everything interactive is reachable by keyboard', () => {
  for (const route of ALL_ROUTES) {
    it(`every control on ${route.id} is in the tab order and is named`, async () => {
      await open(route.path);
      // #666: a control tucked in a closed disclosure (a section's ⓘ since #1031) is reached
      // by opening it first, which is one press on its summary — so every
      // summary must be in the tab order as the page is drawn, and every
      // control must be in it once the disclosures are open. `tabbableElements`
      // leaves a closed disclosure's content out (#665), as a browser does.
      const closed = new Set(tabbableElements(document));
      for (const summary of queryAll(document, 'details > summary:first-of-type')) {
        expect(closed.has(summary), `summary not in the tab order: ${summary.outerHTML}`).toBe(
          true,
        );
      }
      for (const details of queryAll(document, 'details')) {
        details.setAttribute('open', '');
      }
      // #698: a radio that is not its group's tab stop is reached by an arrow
      // key from the one that is, so it counts as reachable when that stop is
      // in the tab order — which `keyboardReachableElements` answers.
      const tabbable = new Set(keyboardReachableElements(document));
      const controls = queryAll(
        document,
        'a[href], button, input, select, textarea, [role="button"]',
      );

      expect(controls.length, `${route.id} renders no controls at all`).toBeGreaterThan(0);
      for (const control of controls) {
        expect(tabbable.has(control), `not in the tab order: ${control.outerHTML}`).toBe(true);
        expect(accessibleName(control), `unnamed control: ${control.outerHTML}`).not.toBe('');
      }
    });
  }

  it('leaves a link tucked in a closed section ⓘ out of the tab order until it is opened — #666', async () => {
    // The jsdom half of #666's fourth criterion; `controls-first.browser.spec.ts`
    // presses Tab through the same route in a real Chromium. Since #1031 the
    // disclosure is a section's ⓘ, which is where Settings' links are tucked.
    await open('/settings/selected/you');
    const tucked = queryAll(document, 'details.oyl-section-help').find(
      (details) => details.querySelector('a[href]') !== null,
    );
    const link = tucked?.querySelector('a[href]');
    expect(link, 'Settings tucks no link, so this checks nothing').toBeTruthy();
    expect(tabbableElements(document)).not.toContain(link);
    expect(tabbableElements(document)).toContain(tucked?.querySelector('summary'));
    tucked?.setAttribute('open', '');
    expect(tabbableElements(document)).toContain(link);
  });

  it('puts the skip link first in the tab order, which is the one press it exists for', async () => {
    await open('/');
    const first = tabbableElements(document)[0];
    expect(first?.textContent).toBe('Skip to main content');
  });

  it('navigates between every pair of routes using the keyboard alone', async () => {
    await open('/');
    for (const destination of ROUTES) {
      await navigateTo(destination);
      expect(document.querySelector('h1')?.textContent).toBe(destination.title);
    }
  });

  it('reaches every route from every other in at most two activations — #427', async () => {
    // The group, then the page. What a page offers depends only on its GROUP —
    // the primary links are the same everywhere and the second row is drawn
    // for the current group — so walking from one page of every group covers
    // every ordered pair without paying for 110 of them (which timed out under
    // coverage instrumentation, measured). A route one activation from home
    // can be two from elsewhere, and would be three if a group's link went
    // nowhere useful.
    await open('/');
    const representatives = ROUTES.filter(
      (route, index) => ROUTES.findIndex((each) => each.group === route.group) === index,
    );
    expect(representatives.length).toBeGreaterThanOrEqual(5);
    for (const from of representatives) {
      await navigateTo(from);
      for (const to of ROUTES) {
        if (to.id === from.id) continue;
        const presses = await navigateTo(to);
        expect(presses, `${from.id} → ${to.id}`).toBeLessThanOrEqual(2);
        expect(document.querySelector('h1')?.textContent).toBe(to.title);
        await navigateTo(from);
      }
    }
  }, 30_000);

  it('marks the current page for assistive technology, not only with colour', async () => {
    await open('/activities');
    const current = queryAll(document, 'nav a[aria-current="page"]');
    expect(current).toHaveLength(1);
    expect(current[0]?.textContent).toBe(routeById('activities').navLabel);
  });
});

/**
 * #307's third criterion, in the DOM rather than in the stylesheet.
 *
 * `theme.a11y.test.ts` proves the `select` rule stops at the closed control's
 * skin. This proves the other direction: that no route has answered "the select
 * is hard to style" by building a listbox instead. The two are separate
 * failures and only one of them is visible in `theme.css` — a view that
 * replaced its `<select>` with a `div[role="listbox"]` would leave that
 * stylesheet rule perfectly correct and unused.
 *
 * The audit above would not catch it either: a hand-built listbox can carry a
 * label, a `tabindex` and an intact heading order, and still lose typeahead,
 * the platform popup, and every screen reader's own list-navigation mode.
 *
 * ## §Limit — measured, not assumed
 *
 * There are ten `<select>` in six views and this reaches **three** of them: two
 * on `segments` and one on `route-builder`. The other seven are behind data
 * these route stubs do not supply — an empty activity library renders no ride
 * chooser — so replacing one of those with a listbox passes this loop. Measured
 * by counting per route, not inferred. Widening it means richer stubs for the
 * views that need them, which is a bigger change than #307 and is not this
 * one's.
 */
describe('#307 — a chooser on a route is a native select, not a listbox', () => {
  for (const route of ALL_ROUTES) {
    it(`${route.id} builds no listbox of its own`, async () => {
      await open(route.path);
      const handmade = queryAll(document, '[role="listbox"], [role="combobox"], [role="option"]');
      expect(
        handmade.map((element) => element.outerHTML.slice(0, 120)),
        'a control with one of these roles is a chooser built out of generic elements. #307 ' +
          '(PR #311, discussed in #308) records why this product uses the platform one, and ' +
          'styles it — since #667 with `appearance: base-select` — rather than replacing it.',
      ).toEqual([]);
    });
  }

  it('finds native selects to have been talking about', async () => {
    // Without this the loop above passes on a client that has no choosers at
    // all, which is the vacuous-pass shape: it would go on passing after every
    // `<select>` had been deleted.
    // ⚠️ Sequentially, and unmounted between routes. `open` assigns the module
    // `mounted` and the `afterEach` unmounts only that one, so a test that
    // opens several routes and leaves them mounted puts several `<main>`
    // elements in the document — which the *next* test reads as focus having
    // been lost. Cost an afternoon once; do not visit routes in a loop without
    // this line.
    let found = 0;
    for (const route of ALL_ROUTES) {
      const page = await open(route.path);
      found += queryAll(document, 'select').length;
      page.unmount();
    }
    expect(
      found,
      'no route rendered a native chooser, so the loop above asserts nothing',
    ).toBeGreaterThan(0);
  });
});

describe('criterion 5 — focus is managed on navigation', () => {
  it('moves focus to the new view rather than leaving it on the link', async () => {
    await open('/');
    // #1429: the More tab, which opens its own menu page.
    const link = document.querySelector<HTMLAnchorElement>(
      `nav a[href="${hrefFor(routeById('more'))}"]`,
    );
    await activateWithKeyboard(link as HTMLAnchorElement);

    const main = document.querySelector('main');
    expect(document.activeElement).toBe(main);
    // Not just "something is focused": the thing focused has to announce the
    // page arrived at, which is what `aria-labelledby` on `main` supplies.
    expect(accessibleName(main as Element)).toBe(routeById('more').title);
  });

  it('keeps focus on main once a view in a lazy chunk replaces its fallback — #674', async () => {
    // Every group but Home arrives in a chunk of its own, so the render that
    // navigates shows `ViewLoading` first. Focus goes to `main` on that render;
    // what is asserted is that it is STILL there, and still names the page,
    // once the view has replaced the fallback — which holds because the
    // `Suspense` boundary is inside `main`, under the `h1`, and never around it.
    await open('/');
    for (const destination of [routeById('workouts'), routeById('segments'), routeById('about')]) {
      await navigateTo(destination);
      expect(document.querySelector('[data-oyl-view-loading]')).toBeNull();
      expect(document.querySelector('main')?.textContent).not.toContain('Loading this page');
      const main = document.querySelector('main');
      expect(document.activeElement, `focus left main on ${destination.id}`).toBe(main);
      expect(accessibleName(main as Element)).toBe(destination.title);
    }
  });

  it('does not steal focus on first render, which would make the skip link unreachable', async () => {
    await open('/');
    expect(document.activeElement).toBe(document.body);
  });

  it('moves focus on every navigation, not only the first', async () => {
    await open('/');
    for (const destination of [routeById('activities'), routeById('about'), routeById('ride')]) {
      await navigateTo(destination);
      expect(document.activeElement, `focus was lost navigating to ${destination.id}`).toBe(
        document.querySelector('main'),
      );
    }
  });

  it('sends the skip link to main without navigating away from the page', async () => {
    // ⚠️ This shell routes on the fragment, so an ordinary `href="#oyl-main"`
    // would set the hash to a value matching no route and "skip to content"
    // would land on the not-found page. Both halves are asserted because
    // getting the focus right while breaking the route would look like a pass.
    await open('/about');
    // jsdom implements no `scrollIntoView`; the browser half of the scroll is
    // `list-detail.browser.spec.ts` §"#723" and `shell.browser.spec.ts` §"#726".
    const scrolled = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrolled,
    });
    try {
      const skip = tabbableElements(document)[0];
      await activateWithKeyboard(skip as HTMLElement);

      expect(document.activeElement).toBe(document.querySelector('main'));
      expect(document.querySelector('h1')?.textContent).toBe(routeById('about').title);
      // #726: the jump the link's `#main` names, onto `main` itself, and not
      // only the focus move — which scrolls nothing when `main` already reaches
      // into the viewport, however far down the page is.
      expect(scrolled.mock.contexts).toEqual([document.querySelector('main')]);
      expect(scrolled).toHaveBeenCalledWith({ block: 'start' });
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    }
  });
});

/**
 * #670: every `list-detail` route of the table, over the populated fixture, at
 * BOTH widths — one pane and two — with nothing chosen and with an item
 * chosen. The loop above renders each route with no store, which draws none
 * of the panes' contents.
 */
describe('#670 — a list beside its detail, at both widths', () => {
  const listDetail = ALL_ROUTES.filter((route) => route.layout === 'list-detail');

  function panes(): HTMLElement[] {
    return queryAll<HTMLElement>(document, '[data-oyl-pane]').filter((pane) => !pane.hidden);
  }

  for (const route of listDetail) {
    for (const wide of [false, true]) {
      const width = wide ? 'two panes' : 'one pane';

      it(`${route.id}, nothing chosen, ${width}: audit clean`, async () => {
        restorePanes = answerTwoPanes(wide, THEME);
        mounted = await openRoute(route, true);
        expect(document.querySelector('h1')?.textContent).toBe(route.title);
        expect(document.querySelector('main')?.classList.contains('oyl-main--list-detail')).toBe(
          true,
        );
        expectClean(`${route.id}, nothing chosen, ${width}`);
      });

      it(`${route.id}, an item chosen, ${width}: audit clean, and the panes are named regions`, async () => {
        restorePanes = answerTwoPanes(wide, THEME);
        mounted = await openRoute(route, true);
        expect(await selectFixtureItem(route)).toBe(true);
        expect(document.getElementById(SELECTED_HEADING_ID)).not.toBeNull();
        expectClean(`${route.id}, an item chosen, ${width}`);
        const shown = panes();
        // Two named regions side by side; one on a narrow window.
        expect(shown.map((pane) => pane.getAttribute('data-oyl-pane'))).toEqual(
          wide ? ['list', 'detail'] : ['detail'],
        );
        for (const pane of shown) {
          expect(pane.tagName).toBe('SECTION');
          const name =
            pane.getAttribute('aria-label') ??
            document.getElementById(pane.getAttribute('aria-labelledby') ?? '')?.textContent ??
            '';
          expect(name, `${route.id}: an unnamed pane`).not.toBe('');
        }
      });
    }

    it(`${route.id}: Enter on a list item moves focus to the detail pane's heading`, async () => {
      restorePanes = answerTwoPanes(true, THEME);
      mounted = await openRoute(route, true);
      const item = document.querySelector<HTMLAnchorElement>(
        '[data-oyl-pane="list"] a[data-oyl-select]',
      );
      expect(item, `${route.id}: no list item to choose`).not.toBeNull();
      await activateWithKeyboard(item as HTMLAnchorElement);
      await settle();
      expect(globalThis.location.hash).toBe(
        hrefForSelection(route, item?.getAttribute('data-oyl-select') ?? ''),
      );
      expect(document.activeElement?.id).toBe(SELECTED_HEADING_ID);
      expect(
        document.activeElement?.closest('[data-oyl-pane]')?.getAttribute('data-oyl-pane'),
      ).toBe('detail');
    });

    it(`${route.id}: an unknown id is a stated "not found", never an empty pane`, async () => {
      restorePanes = answerTwoPanes(true, THEME);
      mounted = await openRoute(route, true);
      globalThis.location.hash = hrefForSelection(route, 'no-such-item');
      globalThis.dispatchEvent(new HashChangeEvent('hashchange'));
      for (let round = 0; round < 10; round += 1) await settle();
      const heading = document.getElementById(SELECTED_HEADING_ID);
      expect(heading?.textContent).toMatch(/not found$/);
      expect(heading?.closest('[data-oyl-pane]')?.getAttribute('data-oyl-pane')).toBe('detail');
      expectClean(`${route.id}, an unknown id`);
    });
  }
});

/*
 * #3648: Files is a list of four jobs. Each is opened at its own address over
 * a store holding one ride — so the export's choosers and the erase's box are
 * drawn, which the route loop's portless Files never draws — at both widths,
 * audited, and its outline read: the title, the list's heading where the list
 * is beside it, the job's `h2`, and the erase's confirmation an `h3` under it.
 */
describe('#3648 — every job of Files, at both widths', () => {
  let transferHarness: StoreHarness | undefined;

  afterEach(async () => {
    await transferHarness?.destroy();
    transferHarness = undefined;
  });

  for (const job of FILE_JOBS) {
    for (const wide of [false, true]) {
      const width = wide ? 'two panes' : 'one pane';
      it(`${job.id}, ${width}: audit clean, and the outline is the title, the job, its parts`, async () => {
        restorePanes = answerTwoPanes(wide, THEME);
        const transfer = await emptyTransferPort({ withRide: true });
        transferHarness = transfer.harness;
        mounted = await openRoute(
          routeById('transfer'),
          true,
          undefined,
          { transfer: transfer.port },
          hrefForFileJob(job.id),
        );
        expect(document.getElementById(SELECTED_HEADING_ID)?.textContent).toBe(job.label);
        expectClean(`transfer → ${job.id}, ${width}`);
        const outline = queryAll(document, 'main :is(h1, h2, h3, h4)')
          .filter((heading) => heading.closest('[hidden]') === null)
          .map((heading) => `${heading.tagName} ${heading.textContent ?? ''}`);
        expect(outline.slice(0, wide ? 3 : 2)).toEqual([
          'H1 Import and export',
          ...(wide ? ['H2 File jobs'] : []),
          `H2 ${job.label}`,
        ]);
        // Nothing after the job's heading is at its level or above it.
        expect(
          outline.slice(wide ? 3 : 2).filter((heading) => !heading.startsWith('H3')),
          `transfer → ${job.id}: a heading not under the job's`,
        ).toEqual([]);
        if (job.id === 'erase') {
          expect(outline).toContain(`H3 ${ERASE_CONFIRM_HEADING}`);
          const box = document.querySelector<HTMLInputElement>('#oyl-erase-confirm');
          expect(box === null ? '' : accessibleName(box)).toBe(
            'Type “erase everything” to confirm',
          );
        }
      });
    }
  }
});

/*
 * #3650: once connected, the Instance screen is a list of sections. Each the
 * populated fixture lists is opened at its own address, at both widths,
 * audited, and its outline read: the title, the list's heading where the list
 * is beside it, the panel's own heading as the section's `h2` (owner ruling
 * 2026-12-10: the list label is not repeated above it), and what the server
 * receives last.
 */
const INSTANCE_PANEL_HEADINGS: Readonly<Record<InstanceSectionId, string | undefined>> = {
  connection: 'Connected',
  name: CHANGE_NAME_TEXT.heading,
  devices: 'Your devices on this instance',
  card: INSTANCE_KEY_HEADING,
  sync: undefined,
  'hosted-model': HOSTED_PANEL_HEADING,
  blocked: undefined,
  account: undefined,
};
describe('#3650 — every section of the connected Instance screen, at both widths', () => {
  for (const section of POPULATED_INSTANCE_SECTIONS) {
    for (const wide of [false, true]) {
      const width = wide ? 'two panes' : 'one pane';
      it(`${section}, ${width}: audit clean, and the outline is the title, the section, what it receives`, async () => {
        restorePanes = answerTwoPanes(wide, THEME);
        mounted = await openRoute(
          routeById('instance'),
          true,
          undefined,
          undefined,
          hrefForInstanceSection(section),
        );
        const label = INSTANCE_SECTIONS.find((each) => each.id === section)?.label;
        const heading = INSTANCE_PANEL_HEADINGS[section];
        expect(heading, `${section}: no panel heading listed here`).toBeDefined();
        expect(document.getElementById(SELECTED_HEADING_ID)?.textContent).toBe(heading);
        expectClean(`instance → ${section}, ${width}`);
        const outline = queryAll(document, 'main :is(h1, h2, h3, h4)')
          .filter((heading) => heading.closest('[hidden]') === null)
          .map((heading) => `${heading.tagName} ${heading.textContent ?? ''}`);
        expect(outline.slice(0, wide ? 3 : 2)).toEqual([
          `H1 ${routeById('instance').title}`,
          ...(wide ? [`H2 ${INSTANCE_SECTIONS_LABEL}`] : []),
          `H2 ${heading ?? ''}`,
        ]);
        expect(outline, `${section}: its list label is repeated`).not.toContain(
          `H2 ${label ?? ''}`,
        );
        expect(outline.at(-1)).toBe(`H2 ${INSTANCE_RECEIVES_LEAD}`);
      });
    }
  }
});

describe('the document title follows the route', () => {
  it('names the view, so a tab strip and a screen reader both say where you are', async () => {
    await open('/activities');
    expect(document.title).toBe('Activities — On Your Left');
    await navigateTo(routeById('about'));
    expect(document.title).toBe('About On Your Left — On Your Left');
  });
});

/**
 * #671 folds the wordmark off a phone's screen, so the app's name has to reach
 * assistive technology some other way than the paragraph a sighted reader no
 * longer sees. Checked on every route, because the header is the shell's and a
 * route that rendered its own would be a second banner.
 */
describe('the app’s name survives the folded wordmark — #671', () => {
  it.each(ALL_ROUTES.map((route) => [route.id, route] as const))(
    '%s: one banner, labelled with the app’s name, and the h1 is the first heading',
    async (_id, route) => {
      await open(route.path);
      const banners = document.querySelectorAll('header.oyl-header');
      expect(banners).toHaveLength(1);
      expect(banners[0]?.getAttribute('aria-label')).toBe('On Your Left');
      // The navigation is its own landmark, not a part of the banner's box.
      expect(banners[0]?.querySelector('nav')).toBeNull();
      expect(document.title.endsWith(' — On Your Left')).toBe(true);
      const firstHeading = document.querySelector('h1, h2, h3, h4, h5, h6, [role="heading"]');
      expect(firstHeading?.tagName).toBe('H1');
    },
  );
});

/**
 * Reach a route the way a rider does, by the keyboard: its own link if one is
 * on the page, otherwise its group's link and then its page's — #427. Returns
 * how many activations that took, and fails if there was no way at all.
 */
async function navigateTo(destination: RouteDefinition): Promise<number> {
  const direct = document.querySelector<HTMLAnchorElement>(`nav a[href="${hrefFor(destination)}"]`);
  if (direct !== null) {
    await activateWithKeyboard(direct);
    return 1;
  }
  expect(destination.group, `${destination.id} belongs to no group`).toBeDefined();
  const group = document.querySelector<HTMLAnchorElement>(
    `nav[aria-label="Primary"] a[href="${hrefFor(groupDestination(destination.group ?? 'more'))}"]`,
  );
  expect(group, `no primary link to ${destination.id}'s group`).not.toBeNull();
  await activateWithKeyboard(group as HTMLAnchorElement);
  // #1429: More's group page is its menu, whose links are the page's own list.
  const page = document.querySelector<HTMLAnchorElement>(
    `nav a[href="${hrefFor(destination)}"], .oyl-more a[href="${hrefFor(destination)}"]`,
  );
  expect(page, `no link to ${destination.id} on its group's page`).not.toBeNull();
  await activateWithKeyboard(page as HTMLAnchorElement);
  return 2;
}
