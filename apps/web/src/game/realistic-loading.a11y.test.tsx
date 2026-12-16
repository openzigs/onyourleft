// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #4362: the loading screen a realistic ride waits on, audited — its
 * sentence in a polite live region, its bar named, and its one way off a
 * named button a keyboard reaches. The behaviour behind it is
 * `realistic-loading-wiring.test.tsx`'s.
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

import {
  accessibleName,
  auditAccessibility,
  formatViolations,
  keyboardReachableElements,
} from '../a11y/audit';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';

import { GameView, type GamePort, type RidableRoute } from './GameView';
import type { GameRenderer } from './port';
import {
  REALISTIC_LOADING_TEXT,
  SIMPLE_WORLD_OFFERED_AFTER_MS,
  START_SIMPLE_TEXT,
  START_WITHOUT_SCENERY_TEXT,
} from './realistic-start';
import { writeRealisticWorldChoice } from './world-preference';

function flatRoute(): RidableRoute {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 20; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(10),
    });
  }
  return { id: 'route-flat', name: 'Flat', profile: routeProfile(points), attempts: 0 };
}

const PORT: GamePort = {
  listRoutes: () => Promise.resolve([flatRoute()]),
  loadGhost: () => Promise.resolve(undefined),
  readSensors: () => ({
    rider: { power: watts(200), live: true, paired: true },
    cadence: { value: 88, live: true, paired: true },
    heartRate: { value: 140, live: true, paired: true },
  }),
};

/** A renderer whose realistic world never arrives: the screen stays up. */
const WAITING: GameRenderer = {
  loadRealisticWorld: () => new Promise(() => undefined),
  create: () => {
    throw new Error('no view is built while the world arrives');
  },
};

let mounted: Mounted | undefined;
let offers: (() => void)[] = [];

beforeEach(() => {
  offers = [];
  localStorage.clear();
  writeRealisticWorldChoice(localStorage, true);
  const realSetTimeout = window.setTimeout.bind(window);
  vi.spyOn(window, 'setTimeout').mockImplementation(((
    handler: TimerHandler,
    delay?: number,
    ...rest: unknown[]
  ) => {
    if (delay === SIMPLE_WORLD_OFFERED_AFTER_MS && typeof handler === 'function') {
      offers.push(handler as () => void);
      return 4362;
    }
    return realSetTimeout(handler, delay, ...rest);
  }) as typeof window.setTimeout);
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.restoreAllMocks();
  localStorage.clear();
});

/**
 * #4367: a port whose route's map data never arrives, and a renderer whose
 * world has loaded — the screen waits on the read alone.
 */
const READING: GamePort = {
  ...PORT,
  loadWorldCorridor: (_route, _signal, progress) => {
    progress({ kind: 'reading', done: 1, of: 40 });
    return new Promise(() => undefined);
  },
};
const LOADED: GameRenderer = {
  loadRealisticWorld: () => Promise.resolve({ loaded: true }),
  create: (canvas, settings) => WAITING.create(canvas, settings),
};

async function pressRide(port = PORT, renderer = WAITING): Promise<void> {
  // In a `main` under the route's title, as the app shell mounts every route:
  // the audit walks the whole document.
  mounted = await mount(
    <main>
      <h1>Ride</h1>
      <GameView port={port} renderer={() => Promise.resolve(renderer)} now={() => 0} />
    </main>,
  );
  await settle();
  const ride = queryAll<HTMLButtonElement>(mounted.container, 'button').find((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );
  await act(async () => {
    ride?.click();
    await Promise.resolve();
  });
  await settle();
}

describe('the realistic world’s loading screen — #4362', () => {
  it('passes the audit, says its sentence politely and names its bar', async () => {
    await pressRide();
    const violations = auditAccessibility(document);
    expect(violations, formatViolations(violations)).toEqual([]);
    const status = queryAll(document, '[role="status"]').find(
      (each) => each.textContent === REALISTIC_LOADING_TEXT,
    );
    expect(status).toBeDefined();
    const bar = queryAll(document, 'progress');
    expect(bar).toHaveLength(1);
    expect(accessibleName(bar[0] as Element)).toBe(REALISTIC_LOADING_TEXT);
    // Nothing to press yet, and nothing of the picker left to press either.
    expect(keyboardReachableElements(document)).toEqual([]);
  });

  it('passes the audit with its way off offered, a named button a keyboard reaches', async () => {
    await pressRide();
    await act(async () => {
      offers.shift()?.();
      await Promise.resolve();
    });
    await settle();
    const violations = auditAccessibility(document);
    expect(violations, formatViolations(violations)).toEqual([]);
    const reachable = keyboardReachableElements(document);
    expect(reachable.map((each) => accessibleName(each))).toEqual([START_SIMPLE_TEXT]);
  });

  it('passes the audit with both ways off offered, the simple world first in the focus order — PR #4402', async () => {
    await pressRide(READING, LOADED);
    await act(async () => {
      offers.shift()?.();
      await Promise.resolve();
    });
    await settle();
    const violations = auditAccessibility(document);
    expect(violations, formatViolations(violations)).toEqual([]);
    const reachable = keyboardReachableElements(document);
    expect(reachable.map((each) => accessibleName(each))).toEqual([
      START_SIMPLE_TEXT,
      START_WITHOUT_SCENERY_TEXT,
    ]);
  });
});
