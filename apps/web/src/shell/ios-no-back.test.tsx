// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The iOS app has no system back — #3238, the counterpart of `android-back.ts`.
 *
 * Android's back decides what a press does on each screen (#1512); the iOS
 * and iPadOS app has no such press, and `AppShell` installs none of
 * `MainActivity`'s hooks there (#1755). So every screen the shell can show
 * has to carry its own way out. It does: the primary navigation, with *Home*
 * first in it, is rendered on every route, and is withheld only while a ride
 * has the screen (#423), where the stage's own *End ride*, or the side
 * camera's *Stop filming*, is the way out (`GameViewProps.onImmersive`).
 *
 * The walk is over the route table itself (`ALL_ROUTES`), so a route added
 * later is walked unasked, and over `populated-shell.tsx`'s real views, so a
 * view that took the screen on arrival would fail here. Each case opens the
 * route under a fake iOS `Capacitor` global, read through the same
 * `support/capacitor.ts` functions `main.tsx` reads it with, then PRESSES
 * *Home* and reads the result back from the shell's `h1` and the address the
 * router reads — a link that was present but went nowhere would fail.
 *
 * The populated fixture's ride controller is mid-ride (`ridingSnapshot`), so
 * the populated walk is also every screen with a recording on: leaving for
 * Home must not end or pause it, which is read back from the calls the
 * controller was given.
 *
 * ⚠️ jsdom performs no layout: that the navigation is on screen at the
 * tablet's and the phone's sizes is measured by the browser gate's reflow and
 * links walks, and that every screen can be left on the owner's iPad is a
 * check on the device (#3238's third criterion).
 *
 * An edge swipe-back gesture is OFF in this web view, and
 * `apps/mobile/src/ios/swipe-back.test.ts` holds it off.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ridingSnapshot, stubRideController } from '../ride/testing';
import { isNativeShell, platformCapacitor, shellKind } from '../support/capacitor';
import { openRoute, selectFixtureItem } from '../testing/hierarchy-walk';
import type { Mounted } from '../testing/mount';
import { settle } from '../testing/mount';
import type { PopulatedShellExtras } from '../testing/populated-shell';

import { ALL_ROUTES, hrefFor, routeById, type RouteDefinition } from './routes';

// Every view but Home is in a lazy group (`shell/lazy/`), and a group's first
// visit transforms its whole module graph — the Ride group's alone is seconds
// (#2240). Imported with the file, so that cost is the file's import and no
// single route's case carries it; the shell's own `import()` then finds each
// group loaded.
import './lazy/ride';
import './lazy/games';
import './lazy/history';
import './lazy/routes';
import './lazy/more';

const HOME = routeById('home');

let mounted: Mounted | undefined;

beforeEach(() => {
  // As Capacitor injects it in the iOS app, and as the render-scale tests fake it.
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'ios' });
  // jsdom lays nothing out and has no `scrollIntoView`; the skip link calls it.
  Element.prototype.scrollIntoView = () => undefined;
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  globalThis.location.hash = '';
});

/** The shell's platform props, read from the global exactly as `main.tsx` reads them. */
function iosShell(): Pick<PopulatedShellExtras, 'nativeShell' | 'shellKind'> {
  const capacitor = platformCapacitor();
  return { nativeShell: isNativeShell(capacitor), shellKind: shellKind(capacitor) };
}

/** The *Home* link in the primary navigation, or `undefined` where the screen has none. */
function homeLink(): HTMLAnchorElement | undefined {
  const nav = document.querySelector('nav[aria-label="Primary"]');
  if (nav === null) return undefined;
  return [...nav.querySelectorAll('a')].find((link) => link.textContent.trim() === HOME.navLabel);
}

/** Press *Home* as a finger would, and let the router apply the navigation. */
async function pressHome(link: HTMLAnchorElement): Promise<void> {
  link.click();
  for (let round = 0; round < 5; round += 1) await settle();
}

/** What a route was opened on, said in a failure. */
const where = (route: RouteDefinition, data: string): string =>
  `${route.id} (${route.path}), ${data}`;

describe('#3238 — every route can be left for Home in the iOS app, which has no system back', () => {
  it('runs as the iOS shell, read from the fake global', () => {
    // The control: without it every case below would be the browser's shell.
    expect(iosShell()).toEqual({ nativeShell: true, shellKind: 'ios' });
  });

  for (const data of ['empty', 'populated'] as const) {
    for (const route of ALL_ROUTES) {
      it(where(route, data), async () => {
        const ride = stubRideController(ridingSnapshot());
        mounted = await openRoute(
          route,
          data === 'populated',
          data === 'populated' ? ride.controller : undefined,
          iosShell(),
        );
        expect(document.querySelector('h1')?.textContent, 'the route opened').toBe(route.title);

        const link = homeLink();
        expect(link, `${where(route, data)} has no Home link to leave by`).toBeDefined();
        expect(link?.getAttribute('href')).toBe(hrefFor(HOME));

        if (link !== undefined) await pressHome(link);

        expect(globalThis.location.hash, 'the address the router reads').toBe(hrefFor(HOME));
        expect(document.querySelector('h1')?.textContent, 'the screen now on show').toBe(
          HOME.title,
        );
        if (data === 'populated') {
          // Leaving a screen is not leaving the ride: nothing paused, stopped,
          // discarded or ended it. The stub's phase never moves by itself, so
          // what is read is every call that would have moved it.
          const { pause, armStop, confirmStop, armDiscard, confirmDiscard, endWorkout } =
            ride.calls;
          expect({ pause, armStop, confirmStop, armDiscard, confirmDiscard, endWorkout }).toEqual({
            pause: 0,
            armStop: 0,
            confirmStop: 0,
            armDiscard: 0,
            confirmDiscard: 0,
            endWorkout: 0,
          });
        }
      });
    }
  }

  // #670: on a phone a selected item is the only pane, and Android's back is
  // what took it back to the list. Here the selection is left by Home too.
  for (const route of ALL_ROUTES.filter((each) => each.selection !== undefined)) {
    it(`${route.id}, an item selected`, async () => {
      mounted = await openRoute(route, true, undefined, iosShell());
      expect(await selectFixtureItem(route), 'the fixture selects an item').toBe(true);
      expect(globalThis.location.hash).not.toBe(hrefFor(route));

      const link = homeLink();
      expect(link, `${route.id} with an item selected has no Home link`).toBeDefined();
      if (link !== undefined) await pressHome(link);

      expect(globalThis.location.hash).toBe(hrefFor(HOME));
      expect(document.querySelector('h1')?.textContent).toBe(HOME.title);
    });
  }
});
