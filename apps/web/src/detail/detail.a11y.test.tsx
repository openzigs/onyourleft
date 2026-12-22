// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The ride detail view, audited **with a ride in it**.
 *
 * `a11y/routes.a11y.test.tsx` walks `ALL_ROUTES` and so audits this route too —
 * but it renders the shell with no ports, so what it sees is the honest
 * "no local store on this browser" state. That state is worth auditing and is
 * audited there. It is not the screen: the charts, the series toggles, the
 * summary list, the lap table and the shared-view panel are all absent from it.
 *
 * This file is the same shape as `library/library.a11y.test.tsx` and exists for
 * the same reason #62 needed that one — a route audited in its empty state is a
 * route audited where there is nothing to get wrong.
 *
 * ⚠️ Named `*.a11y.test.tsx` because **that is what the gate selects on** —
 * `test:a11y` is `vitest run --project web .a11y.test.` and #142 records why it
 * is the filename rather than the directory. A file in this directory without
 * that name would sit silently outside the gate, which `check:a11y-suite`
 * fails the build for.
 */

import {
  altitudeMetres,
  beatsPerMinute,
  degreesCelsius,
  degreesLatitude,
  degreesLongitude,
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
  privacyZoneId,
  type PrivacyZoneRecord,
  type Samples,
} from '@onyourleft/store';
import { afterEach, describe, expect, it } from 'vitest';

import {
  accessibleName,
  auditAccessibility,
  formatViolations,
  keyboardReachableElements,
  tabbableElements,
} from '../a11y/audit';
import { stubAnalysis, type StubAnalysis } from '../analysis/testing';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';
import {
  ActivityDetailView,
  SHARED_FAILED_TEXT,
  SHARED_RETRY_LABEL,
} from '../views/ActivityDetailView';

import {
  sharedCopyPending,
  sharedCopyReady,
  sharedCopyRetryButton,
  showSharedCopy,
} from './shared-copy-testing';
import { stubActivity, stubDetail, stubLap, type StubDetail } from './testing';

const ATHLETE = athleteId('athlete-a');
const RIDE = activityId('ride-1');
const HOME = geographicPosition(degreesLatitude(51.5074), degreesLongitude(-0.1278));
const METRES_PER_DEGREE_LATITUDE = 111_194.93;

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function powerSeries(count: number, holeFrom = -1, holeLength = 0): Samples<'power'> {
  return Array.from({ length: count }, (_unused, index) =>
    index >= holeFrom && index < holeFrom + holeLength ? undefined : watts(150 + (index % 60)),
  );
}

/**
 * The busiest state on purpose.
 *
 * A ride with a track, a gap in its power trace, laps, and six chartable
 * channels — so the audit sees every control this view can render rather than
 * the two a minimal fixture would produce.
 */
function busyRide(): StubDetail {
  const count = 400;
  const zone: PrivacyZoneRecord = {
    id: privacyZoneId('home'),
    athleteId: ATHLETE,
    centre: HOME,
    radius: metres(500),
    label: 'home',
    createdAt: unixSeconds(1),
  };

  return stubDetail(
    ATHLETE,
    {
      // #1319: and a workout's blocks, so the audit reads the second table
      // beside the laps — a ridden, an eased and a skipped block.
      activity: stubActivity({
        hasPosition: true,
        averagePower: watts(212),
        rideFacts: {
          // #2451: and a drafted ride's Draft row, its value and its smaller line.
          drafted: true,
          workoutBlocks: [
            {
              outcome: 'ridden',
              block: { kind: 'steady', seconds: seconds(120), target: thresholdShare(0.6) },
              startedAt: unixSeconds(1_760_000_000),
              elapsedTime: seconds(120),
              movingTime: seconds(120),
              averagePower: watts(150),
              maxHeartRate: beatsPerMinute(140),
            },
            {
              outcome: 'cut-short',
              eased: true,
              block: { kind: 'steady', seconds: seconds(600), target: thresholdShare(1.05) },
              startedAt: unixSeconds(1_760_000_120),
              elapsedTime: seconds(280),
              movingTime: seconds(280),
            },
            { outcome: 'skipped', block: { kind: 'free-ride', seconds: seconds(300) } },
          ],
        },
      }),
      channels: {
        power: powerSeries(count, 100, 120),
        heartRate: Array.from({ length: count }, () => beatsPerMinute(142)),
        cadence: Array.from({ length: count }, () => revolutionsPerMinute(88)),
        speed: Array.from({ length: count }, () => metresPerSecond(9.4)),
        altitude: Array.from({ length: count }, (_u, index) => altitudeMetres(30 + index / 40)),
        temperature: Array.from({ length: count }, () => degreesCelsius(14)),
        latitude: Array.from({ length: count }, (_u, index) =>
          degreesLatitude(HOME.latitude + (index * 10) / METRES_PER_DEGREE_LATITUDE),
        ),
        longitude: Array.from({ length: count }, () => degreesLongitude(HOME.longitude)),
      },
      // #1312: a best lap, a part lap and every figure's column, so the
      // audit reads the table as a course ride draws it.
      laps: [
        stubLap(0),
        stubLap(1, {
          distance: metres(7_400),
          averagePower: watts(203),
          maxPower: watts(618),
          averageHeartRate: beatsPerMinute(151),
          maxHeartRate: beatsPerMinute(173),
          averageCadence: revolutionsPerMinute(91),
          ascent: metres(48),
        }),
        stubLap(2, { partial: true }),
      ],
    },
    [zone],
  );
}

/**
 * The view inside a `main` with an `h1`, which is what the shell gives it.
 *
 * Without the wrapper the audit would report a missing `main` and a heading
 * order starting at `h2` — both of which are the harness's fault rather than
 * the view's, and both of which would train a reader to ignore this file's
 * failures.
 */
async function openDetail(port: StubDetail | undefined, analysis?: StubAnalysis): Promise<Mounted> {
  document.documentElement.lang = 'en';
  await import('./PowerCurveChart');
  const result = await mount(
    <main>
      <h1>Ride details</h1>
      <ActivityDetailView port={port} activityId={RIDE} analysis={analysis} />
    </main>,
  );
  // Twice: the first settles the store reads, the second the lazily imported
  // chart. See the note in `views/ActivityDetailView.test.tsx`.
  await settle();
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

describe('the ride detail view passes the audit in every state it renders', () => {
  it('with a ride, its charts, its laps and its series toggles', async () => {
    await openDetail(busyRide());
    expectClean('the detail view with a ride');
  });

  it('with the shared view open', async () => {
    await openDetail(busyRide());
    // #4572: audited once the shared copy is on the page, not while it is
    // still being worked out.
    await showSharedCopy();
    expect(document.body.textContent).toContain('Positions withheld');
    expectClean('the detail view with the shared view open');
  });

  it('with a shared copy that could not be worked out, and through another try — #4574', async () => {
    const port = busyRide();
    let refusing = true;
    let release = (): void => undefined;
    let held = Promise.resolve();
    await openDetail({
      ...port,
      store: {
        ...port.store,
        listPrivacyZones: async (owner) => {
          await held;
          if (refusing) throw new Error('refused');
          return port.store.listPrivacyZones(owner);
        },
      },
    });
    await showSharedCopy();
    // Said as a live region, because it answers the rider's own press.
    const said = [...document.querySelectorAll('[role="status"], [role="alert"]')].filter((each) =>
      each.textContent.includes(SHARED_FAILED_TEXT),
    );
    expect(said).toHaveLength(1);
    // The approved words, which say the button sends nothing.
    expect(said[0]?.textContent).toContain('This is only a preview: nothing was sent.');
    const retry = sharedCopyRetryButton();
    expect(accessibleName(retry)).toBe(SHARED_RETRY_LABEL);
    expect(retry.getAttribute('aria-busy')).toBeNull();
    expectClean('the detail view with a shared copy that failed');

    // The rider's focus stays on the same button while the next try is in flight…
    held = new Promise((resolve) => {
      release = resolve;
    });
    await activateWithKeyboard(retry);
    expect(sharedCopyPending()).toBe(true);
    expect(document.activeElement).toBe(retry);
    expect(retry.getAttribute('aria-busy')).toBe('true');
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    expectClean('the detail view with a shared copy being tried again');

    // …and when that one fails too…
    release();
    await sharedCopyReady();
    expect(document.body.textContent).toContain(SHARED_FAILED_TEXT);
    expect(document.activeElement).toBe(retry);
    expect(retry.getAttribute('aria-busy')).toBeNull();

    // …and goes to the section's heading when a try succeeds and the button goes.
    refusing = false;
    await activateWithKeyboard(retry);
    await sharedCopyReady();
    expect(document.body.textContent).toContain('Positions withheld');
    expect(retry.isConnected).toBe(false);
    expect(document.activeElement?.tagName).toBe('H3');
    expect(document.activeElement?.textContent).toBe('What a shared copy would contain');
    expectClean('the detail view with a shared copy that another try worked out');
  });

  it('with every recorded channel charted — #2068', async () => {
    await openDetail(busyRide());
    // Six chartable channels stored (latitude and longitude are not charts).
    expect(queryAll(document, 'svg.oyl-trace')).toHaveLength(6);
    expectClean('the detail view with every chart drawn');
  });

  it('with the power curve and its all-time line, and the charts against distance — #2081', async () => {
    const port = busyRide();
    const activity = stubActivity({ hasPosition: true });
    await openDetail(
      port,
      stubAnalysis(ATHLETE, [{ activity, power: powerSeries(400, 100, 120) }]),
    );
    const curve = document.querySelector('[data-oyl-curve-slot] svg.oyl-curve');
    expect(curve?.getAttribute('role')).toBe('img');
    expect(accessibleName(curve as Element)).toContain('Power curve.');
    expect(document.querySelector('[data-oyl-curve-slot] table')).not.toBeNull();
    const distance = document.querySelector<HTMLInputElement>(
      'input[name="oyl-trace-axis"][value="distance"]',
    );
    await activateWithKeyboard(distance as HTMLInputElement);
    await settle();
    expect(distance?.checked).toBe(true);
    expectClean('the detail view with its power curve, drawn against distance');
  });

  it('with a drafted ride, its Draft row a value and a smaller muted line — #2451', async () => {
    await openDetail(busyRide());
    const row = queryAll(document, '.oyl-ride-summary > div').find(
      (each) => each.querySelector('dt')?.textContent === 'Draft',
    );
    const note = row?.querySelector('dd > .oyl-ride-summary__note');
    expect(note?.textContent).toBe('10 %+ behind the pacer or your ghost');
    // `.oyl-muted`: inkMuted on the page, the declared pair the Calories basis uses.
    expect(note?.classList.contains('oyl-muted')).toBe(true);
    expectClean('the detail view with a drafted ride');
  });

  it('with no local store, which is what a private window gets', async () => {
    await openDetail(undefined);
    expectClean('the detail view with no store');
  });
});

describe('every control on the detail view is reachable and named', () => {
  it('is reachable by keyboard and has an accessible name', async () => {
    // Reachable rather than a tab stop since #2081: the charts' axis is a
    // radio pair, one stop, the other radio an arrow key away (#698).
    await openDetail(busyRide());
    const tabbable = new Set(keyboardReachableElements(document));
    const controls = queryAll(
      document,
      'a[href], button, input, select, textarea, [role="button"]',
    );

    expect(controls.length).toBeGreaterThan(0);
    for (const control of controls) {
      expect(tabbable.has(control), `not reachable by keyboard: ${control.outerHTML}`).toBe(true);
      expect(accessibleName(control), `unnamed control: ${control.outerHTML}`).not.toBe('');
    }
  });

  it('describes every stacked chart by its own channel — #2068', async () => {
    // The series toggles are gone with #2068: every channel is drawn. Each
    // chart is then a picture a reader is told about in words, by name.
    await openDetail(busyRide());
    const names = queryAll(document, 'svg.oyl-trace').map((svg) => accessibleName(svg));
    expect(names.map((name) => name.split(' over ')[0])).toEqual([
      'Power',
      'Heart rate',
      'Cadence',
      'Speed',
      'Altitude',
      'Temperature',
    ]);
  });
});

describe('the chart is described rather than left as an unlabelled picture', () => {
  it('carries an image role and a description of the trace', async () => {
    // A bare `<svg>` full of paths is announced as a group of nothing. The
    // paths are hidden and the description carries the shape.
    await openDetail(busyRide());
    const svg = document.querySelector('svg.oyl-trace');
    expect(svg?.getAttribute('role')).toBe('img');
    expect(accessibleName(svg as Element)).toContain('Power over');
  });

  it('hides the paths from assistive technology and puts none of them in the tab order', async () => {
    await openDetail(busyRide());
    const group = document.querySelector('svg.oyl-trace g');
    expect(group?.getAttribute('aria-hidden')).toBe('true');
    for (const path of queryAll(document, 'svg.oyl-trace path')) {
      expect(tabbableElements(document)).not.toContain(path);
    }
  });
});
