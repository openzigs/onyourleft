// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #1780: on iOS, every feature that does not work there yet is hidden, so App
 * Review cannot reach it — the side camera (#1769–#1771, #1774) and an
 * instance (#1772, #1773), with the AI analysis that runs only on one (ADR
 * 0046 D-1). Android and the browser are unchanged.
 *
 * Read through the real shell over the populated fixture, under a fake
 * `Capacitor` global read by the same `support/capacitor.ts` functions
 * `main.tsx` reads it with: what the rider is shown — the navigation, the
 * More menu, Settings, About, a ride's page, the game's picker, the route
 * planner — and what a hidden route says when its address is opened. Each
 * case runs as iOS and as Android and the browser, so a hiding that also hid
 * the feature on Android fails as surely as one that left it on iOS.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RACE_CONSENT_LABEL } from '../detail/RaceConsentSection';
import { WRITE_UP_HEADING } from '../detail/write-up';
import { isNativeShell, platformCapacitor, shellKind } from '../support/capacitor';
import { goToHash as go, openRoute } from '../testing/hierarchy-walk';
import type { Mounted } from '../testing/mount';
import type { PopulatedShellExtras } from '../testing/populated-shell';
import { NO_SETTINGS_GROUP_TEXT } from '../views/SettingsView';
import { NO_ROUTING_NO_HEIGHTS_TEXT } from '../views/RouteBuilderView';

import { withoutUnoffered, type AppShellProps } from './AppShell';
import {
  EVERYTHING_OFFERED,
  IOS_OFFERED,
  NO_SERVER_IN_BROWSER_COPY_TEXT,
  NOT_ON_IOS_YET_TEXT,
  offeredOn,
  routeOffered,
} from './offered';
import {
  ALL_ROUTES,
  hrefFor,
  hrefForSettingsGroup,
  moreMenuRoutes,
  MORE_ROUTE,
  routeById,
  routesInGroup,
  type RouteId,
} from './routes';

import './lazy/ride';
import './lazy/games';
import './lazy/history';
import './lazy/routes';
import './lazy/more';

/** The routes of the two hidden features. */
const HIDDEN: readonly RouteId[] = ['camera', 'side-camera', 'instance', 'moderation', 'operate'];

/** Every address a link to a hidden route could carry. */
const HIDDEN_HREFS = HIDDEN.map((id) => hrefFor(routeById(id)));

type Platform = 'ios' | 'android' | 'web';
const PLATFORMS: readonly Platform[] = ['ios', 'android', 'web'];

let mounted: Mounted | undefined;

function fakeShell(platform: Platform): void {
  if (platform !== 'web') {
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => platform });
  }
}

/** The shell's platform props, read from the global exactly as `main.tsx` reads them. */
function shell(): Pick<PopulatedShellExtras, 'nativeShell' | 'shellKind'> {
  const capacitor = platformCapacitor();
  return { nativeShell: isNativeShell(capacitor), shellKind: shellKind(capacitor) };
}

async function open(id: RouteId, platform: Platform): Promise<void> {
  fakeShell(platform);
  mounted = await openRoute(routeById(id), true, undefined, shell());
}

/** Every link on the page that goes to a hidden feature's route. */
function hiddenLinks(): string[] {
  return [...document.querySelectorAll('a[href]')]
    .map((link) => link.getAttribute('href') ?? '')
    .filter((href) => HIDDEN_HREFS.some((hidden) => href.split('?')[0] === hidden));
}

const text = (): string => document.body.textContent;
const headings = (): string[] =>
  [...document.querySelectorAll('h2, h3')].map((heading) => heading.textContent.trim());

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined;
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  globalThis.location.hash = '';
});

describe('what each platform offers', () => {
  it('hides the side camera and the instance on iOS, and nothing on Android or in a browser', () => {
    expect(offeredOn('ios')).toEqual({ sideCamera: false, instance: false });
    expect(offeredOn('android')).toBe(EVERYTHING_OFFERED);
    expect(offeredOn(undefined)).toBe(EVERYTHING_OFFERED);
  });

  it('takes exactly the two features’ routes out, and no other', () => {
    expect(
      ALL_ROUTES.filter((route) => !routeOffered(route.id, IOS_OFFERED)).map((r) => r.id),
    ).toEqual(expect.arrayContaining([...HIDDEN]));
    expect(ALL_ROUTES.filter((route) => !routeOffered(route.id, IOS_OFFERED))).toHaveLength(
      HIDDEN.length,
    );
    expect(ALL_ROUTES.every((route) => routeOffered(route.id, EVERYTHING_OFFERED))).toBe(true);
    expect(routesInGroup('more', IOS_OFFERED).map((route) => route.id)).not.toContain('camera');
    expect(moreMenuRoutes(IOS_OFFERED).map((route) => route.id)).toEqual(
      moreMenuRoutes()
        .map((route) => route.id)
        .filter((id) => id !== 'camera' && id !== 'instance'),
    );
  });

  it('drops every port of a hidden feature before a view sees it', () => {
    const port = {} as never;
    const all = {
      camera: port,
      sideCameraLink: port,
      sidePairing: port,
      sideSnapshots: port,
      rideSnapshots: port,
      sidePictures: port,
      instance: port,
      statements: port,
      blocks: port,
      moderation: port,
      operate: port,
      sync: port,
      hostedSettings: port,
      instanceAnalysis: port,
      boards: port,
      room: port,
      roomId: 'room',
      madeTheRoom: true,
      rooms: port,
      tactics: port,
      library: port,
    } as unknown as AppShellProps;
    expect(Object.keys(withoutUnoffered(all, IOS_OFFERED))).toEqual(['library']);
    expect(withoutUnoffered(all, EVERYTHING_OFFERED)).toBe(all);
  });
});

describe('#1780 — iOS shows no way to a hidden feature, on any screen', () => {
  for (const route of ALL_ROUTES.filter((each) => routeOffered(each.id, IOS_OFFERED))) {
    it(`${route.id} links to none of them`, async () => {
      await open(route.id, 'ios');
      expect(document.querySelector('h1')?.textContent).toBe(route.title);
      expect(hiddenLinks()).toEqual([]);
    });
  }
});

describe('#1780 — a hidden route opened by its address', () => {
  for (const id of HIDDEN) {
    it(`${id} says it is not in the iOS app yet, and offers the way back`, async () => {
      const route = routeById(id);
      await open(id, 'ios');
      const main = document.querySelector('main');
      expect(main?.querySelector('h1')?.textContent).toBe(route.title);
      expect(main?.textContent).toContain(NOT_ON_IOS_YET_TEXT);
      // Nothing of the feature's own screen: not its line, its help or its notes.
      expect(main?.textContent).not.toContain(route.summary);
      for (const note of route.notes ?? []) expect(main?.textContent).not.toContain(note);
      const back = [...(main?.querySelectorAll('a') ?? [])].map((a) => a.getAttribute('href'));
      expect(back).toEqual([hrefFor(MORE_ROUTE)]);
    });

    it(`${id} is the feature's own screen on Android`, async () => {
      await open(id, 'android');
      expect(document.querySelector('main')?.textContent).not.toContain(NOT_ON_IOS_YET_TEXT);
    });
  }
});

describe.each(PLATFORMS)('#1780 — on %s', (platform) => {
  const hidden = platform === 'ios';

  it('More’s header names the camera and an instance only where they are offered', async () => {
    await open('more', platform);
    const line = document.querySelector('main .oyl-view-head > p')?.textContent ?? '';
    expect(line.includes('the camera')).toBe(!hidden);
    expect(line.includes('an instance')).toBe(!hidden);
    expect(line).toContain('settings');
  });

  it('the More menu and the navigation list Camera and Instance only where offered', async () => {
    await open('more', platform);
    const links = hiddenLinks();
    if (hidden) {
      expect(links).toEqual([]);
    } else {
      expect(links).toEqual(
        expect.arrayContaining([hrefFor(routeById('camera')), hrefFor(routeById('instance'))]),
      );
    }
  });

  it('Settings lists AI analysis and draws the Instance line only where offered — #3642', async () => {
    await open('settings', platform);
    const rows = (): string[] =>
      [...document.querySelectorAll('main [data-oyl-pane="list"] a[data-oyl-select]')].map((link) =>
        link.textContent.trim(),
      );
    expect(rows().includes('AI analysis')).toBe(!hidden);
    // The last row is named for what it holds: no server where none is offered.
    expect(rows().at(-1)).toBe(hidden ? 'Storage' : 'Server and storage');
    // The groups that are not about a hidden feature stay.
    expect(rows()).toContain('Workout goals');
    expect(rows()).toHaveLength(hidden ? 7 : 8);

    await go(hrefForSettingsGroup('ai-analysis'));
    const analysis = headings();
    for (const title of ['Words to mask', 'Goals and notes', 'Documents for the analysis']) {
      expect(analysis.includes(title), title).toBe(!hidden);
    }
    // #3627's reasoning: App Review must not meet a "coming later" line here.
    expect(text().includes(NO_SETTINGS_GROUP_TEXT)).toBe(hidden);
    expect(text()).not.toContain(NOT_ON_IOS_YET_TEXT);

    await go(hrefForSettingsGroup('server-and-storage'));
    expect(headings().includes('Instance')).toBe(!hidden);
    expect(headings()).toContain('Storage');
  });

  it('Settings → You says where the weight and the rider go only where an instance is offered — #5232', async () => {
    await open('settings', platform);
    await go(hrefForSettingsGroup('you'));
    // Written out: Android and the browser say these word for word.
    for (const sentence of [
      'Joining a private room sends it to that room’s instance, and asking for a ride analysis sends it to the model you chose. A ride you sync with an instance carries your power per kilogram.',
      'Other riders in a room see the rider you chose.',
    ]) {
      expect(text().includes(sentence), sentence).toBe(!hidden);
    }
    // What holds everywhere stays, under each heading.
    expect(headings()).toEqual(expect.arrayContaining(['Your weight', 'Your rider']));
    expect(text()).toContain('It is stored on this device with your rides.');
    expect(text()).toContain('One choice for both: the rider you are drawn as');
  });

  it('About links to an instance only where one is offered', async () => {
    await open('about', platform);
    // #5059: that sentence is the browser copy's alone.
    expect(text()).not.toContain(NO_SERVER_IN_BROWSER_COPY_TEXT);
    expect(hiddenLinks().length > 0).toBe(!hidden);
    expect(text().includes('connect to an instance')).toBe(!hidden);
    // Every sentence, not only the data paragraph: the release-channel one too.
    expect(/\binstance\b/i.test(text())).toBe(!hidden);
  });

  it('a ride’s page draws the write-up and the race consent only where an instance is offered', async () => {
    await open('activity-detail', platform);
    expect(headings().some((heading) => heading.startsWith(WRITE_UP_HEADING))).toBe(!hidden);
    expect(text().includes(RACE_CONSENT_LABEL)).toBe(!hidden);
  });

  it('the game’s picker offers rooms only where an instance is offered', async () => {
    await open('game', platform);
    expect(headings().some((heading) => heading.startsWith('Ride with others'))).toBe(!hidden);
  });

  it('the route planner names an instance only where one is offered', async () => {
    await open('route-builder', platform);
    const straight = NO_ROUTING_NO_HEIGHTS_TEXT.slice(0, 40);
    expect(text()).toContain(straight);
    expect(text().includes('Connect a home instance')).toBe(!hidden);
  });
});
