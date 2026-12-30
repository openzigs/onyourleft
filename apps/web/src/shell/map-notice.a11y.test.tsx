// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The rider is told once that the map host refuses, wherever they are — #5060,
 * ADR 0124 D-4 — through the real shell, and audited in both places.
 *
 * The prop that carries it is an optional one threaded through JSX, which
 * `check:wiring` cannot see (docs/agents/wiring-gate.md §4j), so this drives
 * it from the shell to the HUD. `browser/map-host.browser.spec.ts` drives it
 * from the built app's own requests.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  watts,
  type RoutePoint,
} from '@onyourleft/domain';

import { auditAccessibility, formatViolations } from '../a11y/audit';
import { endRideAnswer } from '../game/end-ride-testing';
import { STANDING_NOTICE_SECONDS, type GamePort } from '../game/GameView';
import { createMapHosts, type MapHosts } from '../map/map-host';
import { MAP_NOTICE_TEXT, RIDE_MAP_NOTICE_TEXT } from '../map/MapHostNotice';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';
import { liveRegionsSaying, timesSaid } from '../testing/said-once';

import { AppShell } from './AppShell';
import { hrefFor, routeById } from './routes';

const POINTS: RoutePoint[] = Array.from({ length: 200 }, (_, index) => ({
  position: geographicPosition(
    degreesLatitude(51.5 + (index * 10) / 111_320),
    degreesLongitude(-0.12),
  ),
  elevation: altitudeMetres(index * 0.3),
}));

const GAME: GamePort = {
  listRoutes: () =>
    Promise.resolve([
      { id: 'route-1', name: 'Test climb', profile: routeProfile(POINTS), attempts: 0 },
    ]),
  loadGhost: () => Promise.resolve(undefined),
  readSensors: () => ({
    rider: { power: watts(240), live: true, paired: true },
    cadence: { value: 85, live: true, paired: true },
    heartRate: { value: 140, live: true, paired: true },
  }),
};

let mounted: Mounted | undefined;
let frames: FrameRequestCallback[] = [];
let nowMs = 0;
let hosts: MapHosts;

beforeEach(async () => {
  frames = [];
  nowMs = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.push(callback);
    return frames.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
  globalThis.location.hash = hrefFor(routeById('game'));
  hosts = createMapHosts({ online: () => true });
  mounted = await mount(
    <AppShell
      capabilities={{ bluetooth: undefined, secureContext: true }}
      game={GAME}
      mapNotice={hosts.notice}
    />,
  );
  await settle();
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  globalThis.location.hash = '';
});

const root = (): Element => (mounted as Mounted).container;

async function click(element: HTMLElement | undefined): Promise<void> {
  if (element === undefined) throw new Error('no such control');
  await act(async () => {
    element.click();
    await Promise.resolve();
  });
  await settle();
}

const button = (text: string): HTMLButtonElement | undefined =>
  queryAll<HTMLButtonElement>(root(), 'button').find((each) =>
    (each.textContent ?? '').startsWith(text),
  );

/** The host refuses one request, as `map-host.test.ts` has it refuse any reader's. */
async function refuse(): Promise<void> {
  await act(async () => {
    await hosts
      .gate('https://tiles.example.org/basemap.pmtiles')
      .ask(() => Promise.resolve(new Response(null, { status: 429 })))
      .catch(() => undefined);
  });
  await settle();
}

async function ride(seconds: number): Promise<void> {
  for (let second = 0; second < seconds; second += 1) {
    const next = frames.shift();
    if (next === undefined) throw new Error('the ride has stopped');
    nowMs += 1_000;
    await act(async () => {
      next(nowMs);
      await Promise.resolve();
    });
  }
}

const expectClean = (): void => {
  const violations = auditAccessibility(document);
  expect(violations, formatViolations(violations)).toEqual([]);
};

describe('the map host refuses', () => {
  it('over a menu: said once, in one live region, until the rider presses OK', async () => {
    expect(timesSaid(root(), MAP_NOTICE_TEXT)).toBe(0);
    await refuse();
    expect(timesSaid(root(), MAP_NOTICE_TEXT)).toBe(1);
    expect(liveRegionsSaying(root(), MAP_NOTICE_TEXT)).toBe(1);
    expectClean();

    await click(button('OK'));
    expect(timesSaid(root(), MAP_NOTICE_TEXT)).toBe(0);
    await click(button('Ride '));
    await ride(3);
    expect(timesSaid(root(), RIDE_MAP_NOTICE_TEXT)).toBe(0);
  });

  it('on a ride: said on the HUD for a while, in one live region, and not again over the menu after it', async () => {
    await click(button('Ride '));
    await ride(3);
    await refuse();
    const shown = (): number =>
      queryAll(root(), '.oyl-status').filter((each) =>
        (each.textContent ?? '').includes(RIDE_MAP_NOTICE_TEXT),
      ).length;
    expect(shown()).toBe(1);
    expect(liveRegionsSaying(root(), RIDE_MAP_NOTICE_TEXT)).toBe(1);
    expectClean();

    await ride(STANDING_NOTICE_SECONDS + 1);
    expect(shown()).toBe(0);
    await click(button('End ride'));
    await click(endRideAnswer(document, 'End ride'));
    expect(timesSaid(root(), MAP_NOTICE_TEXT)).toBe(0);
    expect(hosts.notice.state()).toBe('said');
  });

  it('while its notice stands over the menu, a ride started then does not say it a second time', async () => {
    await refuse();
    await click(button('Ride '));
    await ride(3);
    expect(timesSaid(root(), RIDE_MAP_NOTICE_TEXT)).toBe(0);
    expect(timesSaid(root(), MAP_NOTICE_TEXT)).toBe(0);
  });
});
