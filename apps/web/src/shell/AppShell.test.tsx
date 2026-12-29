// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The shell's own behaviour, as distinct from the accessibility properties
 * `../a11y/routes.a11y.test.tsx` asserts across every route.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { act } from 'react';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  kilograms,
  routeProfile,
  unixSeconds,
  watts,
  type Kilograms,
  type RoutePoint,
} from '@onyourleft/domain';
import { athleteId, riderChoiceOf, type AthleteRecord, type KitColour } from '@onyourleft/store';
import {
  ATHLETE_A,
  createStoreHarness,
  seedAthletes,
  type StoreHarness,
} from '@onyourleft/store/testing';

import type { AthleteBicyclePaintPort } from '../athlete/bicycle-paint-port';
import type { AthleteKitColourPort } from '../athlete/kit-colour-port';
import type { AthleteRiderBodyPort } from '../athlete/rider-body-port';
import type { CalorieInputsPort } from '../athlete/calorie-inputs-port';
import { calorieSexReading } from '../athlete/CalorieInputsPanel';
import { calorieRiderFor } from '../athlete/calorie-inputs';
import type { AthleteMassPort } from '../athlete/store-port';
import { SIDE_INSTANCE_WHAT_IS_SENT } from '../camera/instance-pose';
import { browserSecureWindow } from '../camera/secure-window-testing';
import { CameraController } from '../camera/session';
import { scriptedInstance } from '../instance/testing';
import { stubLibrary } from '../library/testing';
import { manualSchedule, scriptedCamera } from '../camera/testing';
import type { GamePort, RidableRoute } from '../game/GameView';
import type { GameRenderer } from '../game/port';
import {
  activateWithKeyboard,
  mount,
  readsSettled,
  settle,
  settledWhen,
  typeInto,
  type Mounted,
} from '../testing/mount';
import { idleSnapshot, stubRideController } from '../ride/testing';
import type { CapabilityProbe } from '../support/bluetooth-support';
import type { ShellSupport } from '../support/shell-support-port';
import { KIT_SAVED, MASS_CLEARED, MASS_SAVED, RIDER_BODY_SAVED } from '../views/SettingsView';
import { OSM_ATTRIBUTION } from '../map/basemap';
import { stubMapPort } from '../map/testing';
import { routeStub, stubRouteId } from '../routes/testing';
import { REALISTIC_WORLD_STORAGE_KEY } from '../game/world-preference';
import { DRAFT_STORAGE_KEY } from '../routing/draft-storage';
import { viewAround } from '../routing/map-edit';

import { AppShell } from './AppShell';
import {
  ALL_ROUTES,
  groupDestination,
  hrefFor,
  moreMenuRoutes,
  ROUTES,
  routeById,
  routesInGroup,
  type RouteId,
} from './routes';

const NO_BLUETOOTH: CapabilityProbe = { bluetooth: undefined, secureContext: true };
/** A browser that can pair: the chooser is never reached in these tests. */
const CAN_PAIR: CapabilityProbe = {
  bluetooth: {
    getAvailability: async () => Promise.resolve(true),
    requestDevice: async () => Promise.reject(new Error('no chooser in a test')),
  },
  secureContext: true,
};

/** What the plugin says on a phone where everything works. */
const PHONE_CAN_PAIR: ShellSupport = { kind: 'available', canPair: true, notice: null };

/** The `h2`s the rendered view carries, which is where the two halves differ. */
function viewSections(): (string | null)[] {
  return [...document.querySelectorAll('main h2')].map((heading) => heading.textContent);
}

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  globalThis.location.hash = '';
});

async function open(path: string): Promise<void> {
  globalThis.location.hash = `#${path}`;
  mounted = await mount(<AppShell capabilities={NO_BLUETOOTH} />);
  await settle();
}

describe('the More tab — #1429', () => {
  const MENU: readonly RouteId[] = [
    'devices',
    'transfer',
    'camera',
    'settings',
    'instance',
    'about',
  ];

  it('opens a page titled More, which lists every page under the tab with Instance', async () => {
    await open('/');
    const more = [
      ...document.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Primary"] a'),
    ].find((link) => link.textContent === 'More');
    await activateWithKeyboard(more as HTMLAnchorElement);
    // The tab goes where its label says.
    expect(document.querySelector('h1')?.textContent).toBe('More');
    expect(more?.getAttribute('aria-current')).toBe('page');
    // The page lists the pages itself, so no section row repeats them above it.
    expect(document.querySelector('nav[aria-label="More pages"]')).toBeNull();
    const listed = [...document.querySelectorAll('main .oyl-more a')].map((link) => [
      link.textContent,
      link.getAttribute('href'),
    ]);
    expect(listed).toEqual(MENU.map((id) => [routeById(id).navLabel, hrefFor(routeById(id))]));
  });

  it('every page under the tab is on the menu, and each link opens the page it names', async () => {
    const underMore = ROUTES.filter((route) => route.group === 'more').map((route) => route.id);
    expect(moreMenuRoutes().map((route) => route.id)).toEqual(
      expect.arrayContaining([...underMore, 'instance']),
    );
    expect(groupDestination('more')).toBe(routeById('more'));
    for (const page of moreMenuRoutes()) {
      mounted?.unmount();
      await open('/more');
      const link = document.querySelector<HTMLAnchorElement>(
        `main .oyl-more a[href="${hrefFor(page)}"]`,
      );
      expect(link?.textContent, page.id).toBe(page.navLabel);
      await activateWithKeyboard(link as HTMLAnchorElement);
      expect(document.querySelector('h1')?.textContent, page.id).toBe(page.title);
      // And the More tab still says where the rider is.
      expect(
        document
          .querySelector('nav[aria-label="Primary"] a[href="#/more"]')
          ?.getAttribute('aria-current'),
        page.id,
      ).toBe('true');
    }
  });
});

describe('the More area’s pages each show its section row — #1442', () => {
  // Every page the More tab holds, the ones in ROUTES and the ones reached
  // from them (Instance from Settings, Moderation from Instance, Credits from
  // About, the side camera from Camera), but not the menu page itself, which
  // lists the pages in its own body (#1429).
  const UNDER_MORE = ALL_ROUTES.filter((route) => route.group === 'more' && route.id !== 'more');
  const ROW = routesInGroup('more').map((route) => [route.navLabel, hrefFor(route)]);

  it('covers every page under the tab, Settings among them', () => {
    expect(UNDER_MORE.map((route) => route.id)).toEqual(
      expect.arrayContaining(['devices', 'transfer', 'camera', 'settings', 'about', 'instance']),
    );
  });

  for (const route of UNDER_MORE) {
    it(`${route.id}: the row of More’s pages, with this one marked when it is in the row`, async () => {
      await open(route.path);
      expect(document.querySelector('h1')?.textContent).toBe(route.title);
      const row = document.querySelector('nav[aria-label="More pages"]');
      expect(row, `${route.id} shows no section row`).not.toBeNull();
      const links = [...(row?.querySelectorAll<HTMLAnchorElement>('a') ?? [])];
      expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual(ROW);
      const current = links.filter((link) => link.getAttribute('aria-current') === 'page');
      expect(current.map((link) => link.textContent)).toEqual(
        routesInGroup('more').includes(route) ? [route.navLabel] : [],
      );
    });
  }
});

describe('the router', () => {
  it('renders the view the fragment selects, including on first load', async () => {
    // Not "renders the default and then corrects itself". `useRoute` seeds its
    // state from the address on the first render (#945; before it, a
    // `useSyncExternalStore`) precisely so the first paint is already right; an
    // effect-based reader would flash the ride view here.
    await open('/about');
    expect(document.querySelector('h1')?.textContent).toBe(routeById('about').title);
  });

  it('follows a link rendered inside a view, not only one in the header', async () => {
    await open('/ride');
    const link = document.querySelector<HTMLAnchorElement>(
      `main a[href="${hrefFor(routeById('devices'))}"]`,
    );
    expect(link).not.toBeNull();
    await activateWithKeyboard(link as HTMLAnchorElement);
    expect(document.querySelector('h1')?.textContent).toBe(routeById('devices').title);
  });

  it('shows the not-found view for an address that matches nothing, with a way out', async () => {
    await open('/there-is-no-such-page');
    expect(document.querySelector('h1')?.textContent).toBe('That page does not exist');
    // The way out is the point. A not-found page with no links is a dead end
    // for a keyboard user.
    expect(document.querySelectorAll('main a').length).toBeGreaterThan(0);
  });

  it('reaches the credits from the About page, and renders the real ones', async () => {
    // ⚠️ Two things no other test in the shell can see. The accessibility
    // suite opens every route and checks the `h1`, so a `case 'credits'`
    // wired to the wrong component would pass it — the heading comes from the
    // route table, not from the view. And the credits page has no header
    // navigation entry by design (ADR 0023 D-3 puts it beside the licence
    // statement on About), so this link is the only way a rider reaches the
    // attribution notice at all.
    await open('/about');
    const link = document.querySelector<HTMLAnchorElement>(
      `main a[href="${hrefFor(routeById('credits'))}"]`,
    );
    expect(link, 'the About page does not link to the credits').not.toBeNull();
    await activateWithKeyboard(link as HTMLAnchorElement);
    await settle();

    expect(document.querySelector('h1')?.textContent).toBe(routeById('credits').title);
    // Generated from `ASSETS.toml`, so this is what the manifest says today
    // rather than a string in a view.
    expect(document.querySelector('main')?.textContent ?? '').toContain('Kenney');
    // #1552: and the map data's entry, reached the same way.
    const mapData = document.querySelector('main [data-terms="map-data"]')?.textContent ?? '';
    expect(mapData).toContain('© OpenStreetMap contributors');
    expect(mapData).toContain(
      'Contains information from OpenStreetMap, which is made available here under the Open Database License (ODbL).',
    );
  });

  it('hands the Camera page the rider’s instance, for the side camera’s pictures — #1106', async () => {
    // An optional prop passed through two components: left out of either, the
    // section silently is not there, and no other test mounts the shell with it.
    const controller = new CameraController({
      secureWindow: browserSecureWindow(),
      port: scriptedCamera().port,
      schedule: manualSchedule().schedule,
    });
    controller.agree({ acknowledgedBystanders: true, allowLocal: true });
    globalThis.location.hash = '#/camera';
    mounted = await mount(
      <AppShell
        capabilities={NO_BLUETOOTH}
        camera={controller}
        sidePictures={{
          sideInstanceOrigin: () => 'https://rides.example',
          askHostedPictureService: () => Promise.resolve({ kind: 'none' }),
        }}
      />,
    );
    await settle();
    expect(document.querySelector('main')?.textContent ?? '').toContain(SIDE_INSTANCE_WHAT_IS_SENT);
    expect(document.querySelector('[aria-labelledby="oyl-camera-instance"]')).not.toBeNull();
  });

  it('hands History the platform and the rider’s instance, for its footer — #1438', async () => {
    // Two optional props passed through the shell: left out, History says
    // the browser's wording in the app and no instance clause with one.
    globalThis.location.hash = '#/activities';
    mounted = await mount(
      <AppShell
        capabilities={NO_BLUETOOTH}
        library={stubLibrary(athleteId('local'), [])}
        nativeShell
        instance={scriptedInstance({ connected: true }).port}
      />,
    );
    await settle();
    const text = document.querySelector('main')?.textContent ?? '';
    expect(text).toContain('a ride you sync is also kept on your instance');
    expect(text).toContain('clearing its storage in Android’s settings');
  });

  it('hands a chosen route the map engine and the basemap, so it is drawn on the map — #2003', async () => {
    // Two optional props passed through the shell: left out, the route's page
    // says the browser cannot draw a map, and nothing else would notice.
    const points: RoutePoint[] = Array.from({ length: 20 }, (_unused, index) => ({
      position: geographicPosition(degreesLatitude(51.5 + index * 0.001), degreesLongitude(-0.1)),
      elevation: altitudeMetres(30),
    }));
    const owner = athleteId('local');
    const engine = stubMapPort();
    globalThis.location.hash = '#/routes/selected/route-1';
    mounted = await mount(
      <AppShell
        capabilities={NO_BLUETOOTH}
        routes={routeStub(owner, [
          {
            id: stubRouteId('route-1'),
            createdBy: owner,
            name: 'Old mill loop',
            profile: routeProfile(points),
            visibility: 'private',
            createdAt: unixSeconds(1),
            updatedAt: unixSeconds(1),
          },
        ])}
        map={() => Promise.resolve(engine)}
        basemap={{
          archiveUrl: 'https://tiles.example.org/basemap.pmtiles',
          attribution: OSM_ATTRIBUTION,
        }}
      />,
    );
    await settle();
    await settle();
    await settle();
    expect(engine.created).toHaveLength(1);
    expect(engine.created[0]?.options.style.sources.basemap?.url).toBe(
      'pmtiles://https://tiles.example.org/basemap.pmtiles',
    );
    expect(document.querySelector('main .oyl-map')).not.toBeNull();
  });

  it('hands the route planner where the rider rides, so a new route opens there — #3184', async () => {
    // One optional prop passed through the shell: left out, a new route opens
    // on the whole country again, and nothing else would notice.
    globalThis.localStorage.removeItem(DRAFT_STORAGE_KEY);
    const engine = stubMapPort();
    const place = geographicPosition(degreesLatitude(39.74), degreesLongitude(-104.99));
    globalThis.location.hash = '#/routes/new';
    mounted = await mount(
      <AppShell
        capabilities={NO_BLUETOOTH}
        map={() => Promise.resolve(engine)}
        basemap={{
          archiveUrl: 'https://tiles.example.org/basemap.pmtiles',
          attribution: OSM_ATTRIBUTION,
        }}
        ridingPlace={() => Promise.resolve(place)}
      />,
    );
    await settle();
    await settle();
    await settle();
    expect(engine.created).toHaveLength(1);
    expect(engine.created[0]?.bounds[0]).toEqual(viewAround(place));
  });

  it('hands About the platform and the rider’s instance, for where the rides are — #1450', async () => {
    globalThis.location.hash = '#/about';
    mounted = await mount(
      <AppShell
        capabilities={NO_BLUETOOTH}
        nativeShell
        instance={scriptedInstance({ connected: true }).port}
      />,
    );
    await settle();
    const text = (document.querySelector('main')?.textContent ?? '').replace(/\s+/g, ' ');
    expect(text).toContain('a ride you sync is also kept on your instance');
    expect(text).toContain('clearing its storage in Android’s settings');
    expect(text).not.toContain('anywhere else');
  });

  it('stops listening for navigation once it is unmounted', async () => {
    await open('/');
    mounted?.unmount();
    mounted = undefined;
    // A subscription that outlived the tree would set state on it here. The
    // assertion is the absence of a React warning, which `mount` would have
    // reported through `caughtErrors` and React through console.
    globalThis.location.hash = '#/about';
    await settle();
    expect(document.querySelector('h1')).toBeNull();
  });
});

describe('the header', () => {
  it('names its navigation landmark, so it is distinguishable in a landmark list', async () => {
    await open('/');
    expect(document.querySelector('nav')?.getAttribute('aria-label')).toBe('Primary');
  });

  it('offers six destinations, each an icon and a word — #427, #428, #2292', async () => {
    await open('/');
    const primary = [...document.querySelectorAll('nav[aria-label="Primary"] a')];
    expect(primary.map((a) => a.getAttribute('href'))).toEqual([
      '#/',
      '#/ride',
      // #2292: the Games tab, after Ride.
      '#/games',
      '#/activities',
      '#/routes',
      // #1429: More opens its own menu page, not the first page under it.
      '#/more',
    ]);
    expect(primary.map((a) => a.textContent)).toEqual([
      'Home',
      'Ride',
      'Games',
      'History',
      'Routes',
      'More',
    ]);
    for (const link of primary) {
      // The icon is decoration; the word is the name.
      expect(link.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    }
    // #673, ADR 0034: Lucide's icons, one each, in the shell's own class and
    // colour, at one stroke — and never named by a `<title>` inside the SVG.
    const icons = primary.map((a) => a.querySelector('svg'));
    expect(
      icons.map((svg) =>
        [...(svg?.classList ?? [])].find((name) => /^lucide-/.test(name) && name !== 'lucide-icon'),
      ),
    ).toEqual([
      'lucide-house',
      'lucide-person-cycling',
      'lucide-gamepad-2',
      'lucide-rotate-ccw-clock',
      'lucide-route',
      'lucide-ellipsis',
    ]);
    for (const svg of icons) {
      expect(svg?.classList.contains('oyl-nav-icon')).toBe(true);
      expect(svg?.getAttribute('stroke')).toBe('currentColor');
      expect(svg?.querySelector('title')).toBeNull();
    }
    expect(new Set(icons.map((svg) => svg?.getAttribute('stroke-width')))).toEqual(
      new Set(['1.8']),
    );
  });

  it('heads the navigation with the app’s mark, as decoration — #2066', async () => {
    await open('/');
    const nav = document.querySelector('nav[aria-label="Primary"]');
    const marks = [...(nav?.querySelectorAll('img') ?? [])];
    expect(marks).toHaveLength(1);
    const [mark] = marks;
    // Before the destinations, so a rail draws it at the top.
    expect(nav?.firstElementChild).toBe(mark);
    expect(mark?.getAttribute('src')).toBe(`${import.meta.env.BASE_URL}icon-192.png`);
    // Named nowhere: the header's wordmark and label name the app once.
    expect(mark?.getAttribute('alt')).toBe('');
    expect(mark?.getAttribute('aria-hidden')).toBe('true');
  });

  it('lists the current group’s pages, and only that group’s', async () => {
    await open('/ride');
    const pages = [...document.querySelectorAll('nav[aria-label="Ride pages"] a')];
    expect(pages.map((a) => a.getAttribute('href'))).toEqual(['#/ride', '#/game', '#/workouts']);
    expect(document.querySelector('nav[aria-label="History pages"]')).toBeNull();
  });

  it('draws no second row for a group of one page', async () => {
    await open('/routes');
    expect(document.querySelectorAll('nav')).toHaveLength(1);
    expect(
      document
        .querySelector('nav[aria-label="Primary"] a[href="#/routes"]')
        ?.getAttribute('aria-current'),
    ).toBe('page');
  });

  it('marks the current group as current and the current page as the page — never two pages', async () => {
    await open('/analysis');
    const history = document.querySelector('nav[aria-label="Primary"] a[href="#/activities"]');
    expect(history?.getAttribute('aria-current')).toBe('true');
    const pages = [...document.querySelectorAll('a[aria-current="page"]')];
    expect(pages.map((a) => a.getAttribute('href'))).toEqual(['#/analysis']);
  });
});

describe('the Devices screen inside the Android shell', () => {
  // ⚠️ **This is the second JSX hop #284's port travels through, and the one
  // nothing else watches.** The #278 gate sees the *view*'s read of
  // `ShellSupportPort` (`WIRE003`), and `DevicesView.shell.test.tsx` drives the
  // component directly with a port in hand — so replacing the `devices` case in
  // `AppShell.tsx` with `<DevicesView capabilities={props.capabilities} />`
  // leaves the whole suite, `check:wiring`, `typecheck` and `lint` green while a
  // rider on Android is silently back on the WebView's answer, which is #284 in
  // full. Measured. These two tests are what notices.
  it('hands the screen the shell port when `main.tsx` supplied one', async () => {
    const readShellSupport = vi.fn<() => Promise<ShellSupport>>().mockResolvedValue(PHONE_CAN_PAIR);
    globalThis.location.hash = '#/devices';
    mounted = await mount(<AppShell capabilities={NO_BLUETOOTH} shell={{ readShellSupport }} />);
    await settle();

    // The port was reached at all — the prop arrived rather than being dropped.
    expect(readShellSupport).toHaveBeenCalledTimes(1);
    // And the rider-visible half: the shell branch heads its answer "This
    // phone". `NO_BLUETOOTH` is deliberately the capabilities here, so a screen
    // that fell back to the browser probe would render the browser heading and
    // "Sensors cannot be paired in this browser" underneath it.
    expect(viewSections()).toContain('This phone');
    expect(viewSections()).not.toContain('This browser');
  });

  it('leaves the browser branch alone when there is no port', async () => {
    await open('/devices');
    expect(viewSections()).toContain('This browser');
    expect(viewSections()).not.toContain('This phone');
  });
});

describe('the Devices screen pairs through the ride controller (#659)', () => {
  // ⚠️ The third JSX hop, and the one `check:wiring` cannot see (§Limits: an
  // optional prop nobody supplies). `DevicesView.test.tsx` hands the view a
  // controller directly, so dropping `controller={props.rideController}` from
  // the `devices` case would leave every other test green while Devices went
  // back to the dead end #659 is about. Read through the shell, as a rider gets
  // there.
  it('hands the Devices screen the controller the Ride screen reads', async () => {
    const stub = stubRideController(idleSnapshot());
    globalThis.location.hash = '#/devices';
    mounted = await mount(<AppShell capabilities={CAN_PAIR} rideController={stub.controller} />);
    await settle();

    const pair = [...document.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Pair a smart trainer',
    );
    expect(pair, 'Devices rendered no pairing control').toBeDefined();
    if (pair !== undefined) await activateWithKeyboard(pair);
    expect(stub.calls.pair).toEqual(['trainer']);
  });
});

describe('Find your threshold reads the paired trainer through the shell (#3686)', () => {
  // The JSX hop `FindThresholdView.test.tsx` cannot see: it hands the view a
  // trainer directly, so dropping `trainer=` from the `find-threshold` case
  // would leave it green while the screen fell back to "not yet" and never
  // suggested the 20-minute test.
  it.each([
    [true, '20-minute test · about 65 minutes'],
    [false, 'Ramp test · about 30 minutes'],
  ] as const)('a flat road %s suggests %s', async (canSimulate, first) => {
    const base = idleSnapshot();
    const stub = stubRideController({
      ...base,
      trainer: { ...base.trainer, paired: true, controllable: true, canSimulate },
    });
    globalThis.location.hash =
      '#/workouts/find-threshold?riding=trains-or-races&paced=well&time=hour';
    mounted = await mount(<AppShell capabilities={CAN_PAIR} rideController={stub.controller} />);
    await settle();
    const shown = document.querySelector<HTMLElement>('[data-oyl-suggestion]');
    expect(shown?.querySelector('h3')?.textContent).toBe(first);
  });
});

describe('the view heading', () => {
  it('is the single h1 and is what names the main landmark', async () => {
    await open('/devices');
    const main = document.querySelector('main');
    const headings = document.querySelectorAll('h1');
    expect(headings).toHaveLength(1);
    expect(main?.getAttribute('aria-labelledby')).toBe(headings[0]?.id);
  });

  it('is focusable programmatically without joining the tab order', async () => {
    await open('/');
    expect(document.querySelector('main')?.getAttribute('tabindex')).toBe('-1');
  });
});

/**
 * One line under the title, the rest behind the ⓘ, and the privacy sentences
 * below the view — #993. What a browser does with them (the ⓘ's size, the
 * line's lines, the notes' place against the first control) is
 * `browser/controls-first.browser.spec.ts`'s; this is what the shell renders.
 */
describe('the line under the title, its help and its notes (#993)', () => {
  it('renders the route’s one line straight after the h1, and its help in a closed disclosure after that', async () => {
    const route = routeById('workouts');
    await open(route.path);
    const main = document.querySelector('main');
    expect(main?.querySelector(':scope > .oyl-view-head > h1 + p')?.textContent).toBe(
      route.summary,
    );
    // #3838: on Workouts the threshold card stands between them, on the
    // title's row; the order is still the title, the line, the help.
    const help = main?.querySelector(
      ':scope > .oyl-view-head > h1 + p + [data-oyl-threshold-card] + details.oyl-help',
    );
    expect(help, 'the help disclosure is not straight after the line').not.toBeNull();
    expect(help?.hasAttribute('open')).toBe(false);
    const summary = help?.querySelector('summary');
    // Named in words a speech-control user says for an ⓘ, with the glyph
    // itself hidden from assistive technology.
    expect(summary?.textContent).toBe(`Help with ${route.title}`);
    expect(summary?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    // Its words are in the page while it is closed: there offline, found by
    // the route-sentences record.
    expect(help?.querySelector('.oyl-help__panel')?.textContent).toBe(route.help?.join(''));
  });

  it('opens from the keyboard', async () => {
    await open(routeById('segments').path);
    const help = document.querySelector<HTMLDetailsElement>(
      'main > .oyl-view-head > details.oyl-help',
    );
    const summary = help?.querySelector('summary');
    if (summary === null || summary === undefined) throw new Error('no help summary');
    await activateWithKeyboard(summary);
    expect(help?.open).toBe(true);
  });

  it('renders no help where a route has nothing more to say', async () => {
    const route = routeById('activities');
    expect(route.help).toBeUndefined();
    await open(route.path);
    expect(document.querySelector('main .oyl-help')).toBeNull();
  });

  it('keeps a route’s notes on the screen, marked kept-visible, AFTER the view', async () => {
    const route = routeById('settings');
    await open(route.path);
    const main = document.querySelector('main');
    const notes = main?.querySelector(':scope > .oyl-note');
    expect(notes?.getAttribute('data-oyl-kept-visible')).toBe('');
    expect(notes?.textContent).toBe(route.notes?.join(''));
    // Below what a rider came to do: the last thing in `main`, after every control.
    expect(main?.lastElementChild).toBe(notes);
    expect(notes?.closest('details')).toBeNull();
    // And not in the line under the title any more.
    expect(main?.querySelector(':scope > .oyl-view-head > h1 + p')?.textContent).not.toContain(
      route.notes?.[0],
    );
  });
});

/**
 * The rider's weight, threaded from the athlete row to the two screens that
 * need it (#325).
 *
 * ⚠️ **This is the half `check:wiring` cannot see.** `check-wiring.mjs`
 * §Limits records that an optional prop nobody supplies is invisible to it, so
 * `WIRE003` covers "the settings screen calls the port" and nothing covers "the
 * shell hands the settings screen a port" or "the shell hands the game a mass".
 * Both are asserted here.
 *
 * The second case is the one worth having: a setting that needs a page reload
 * to take effect is a setting a rider reports as broken.
 */
describe('what the rider weighs (#325)', () => {
  /** A port that accepts a weight and answers with the row it wrote. */
  function massPort(writes: (number | undefined)[]): AthleteMassPort {
    const owner = athleteId('local');
    return {
      athleteId: owner,
      store: {
        setAthleteMass: (id, mass): Promise<AthleteRecord | undefined> => {
          writes.push(mass);
          return Promise.resolve({
            id,
            displayName: 'You',
            createdAt: 0 as AthleteRecord['createdAt'],
            ...(mass === undefined ? {} : { mass }),
          });
        },
      },
    };
  }

  /** The one button on the weight panel, found by its words rather than by order. */
  function saveWeight(): void {
    const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
      (candidate) => candidate.textContent === 'Save weight',
    );
    if (button === undefined) {
      throw new Error('the Save weight button is not on the page');
    }
    button.click();
  }

  it('shows the settings screen the stored weight, in the stored units', async () => {
    globalThis.location.hash = '#/settings/selected/you';
    mounted = await mount(
      <AppShell
        capabilities={NO_BLUETOOTH}
        athleteMass={massPort([])}
        riderMass={kilograms(62.4)}
      />,
    );
    await settle();

    expect(document.querySelector<HTMLInputElement>('#oyl-rider-mass')?.value).toBe('62.4');
  });

  it('offers no weight box when `main.tsx` supplied no port', async () => {
    // The port is what makes the control exist, so its absence is what the
    // accessibility suite would otherwise audit instead of the control —
    // `routes.a11y.test.tsx` §`settingsPort` records that trap.
    globalThis.location.hash = '#/settings/selected/you';
    mounted = await mount(<AppShell capabilities={NO_BLUETOOTH} />);
    await settle();

    expect(document.querySelector('#oyl-rider-mass')).toBeNull();
  });

  it('keeps the new weight after a save, without a reload', async () => {
    // ⚠️ The shell **owns** the live value from the prop onwards, exactly as it
    // does for the unit preference. A shell that went on rendering
    // `props.riderMass` would show the rider their old weight the moment they
    // saved a new one, and would ride them at it.
    const writes: (number | undefined)[] = [];
    globalThis.location.hash = '#/settings/selected/you';
    mounted = await mount(
      <AppShell
        capabilities={NO_BLUETOOTH}
        athleteMass={massPort(writes)}
        riderMass={kilograms(70)}
      />,
    );
    await settle();

    const box = document.querySelector<HTMLInputElement>('#oyl-rider-mass');
    if (box === null) {
      throw new Error('the weight box is not on the page');
    }
    await typeInto(box, '64');
    saveWeight();
    await settle();

    expect(writes).toEqual([64]);
    expect(document.querySelector<HTMLInputElement>('#oyl-rider-mass')?.value).toBe('64.0');
    expect(document.body.textContent).not.toContain('You have not entered one');
  });

  /**
   * ⚠️ **These two are here rather than in `SettingsView.test.tsx` because that
   * file cannot see the defect they cover.** Every view-level case passes
   * `onRiderMassChange={() => undefined}`, so the `riderMass` prop never moves;
   * in the shell it does, and `WeightField` is keyed on it. A successful save
   * therefore remounted the field and threw away the confirmation the same
   * handler had just set — docs/agents/quality-gate.md §5's *wrong harness*, where the double is
   * inert in exactly the dimension the bug lives in.
   *
   * The confirmation is a `StatusMessage live`, which is the **only**
   * announcement a screen-reader user gets that the write landed, so losing it
   * is not cosmetic.
   */
  it('confirms a saved weight, which is the only announcement of the write', async () => {
    globalThis.location.hash = '#/settings/selected/you';
    mounted = await mount(
      <AppShell capabilities={NO_BLUETOOTH} athleteMass={massPort([])} riderMass={kilograms(70)} />,
    );
    await settle();

    const box = document.querySelector<HTMLInputElement>('#oyl-rider-mass');
    if (box === null) {
      throw new Error('the weight box is not on the page');
    }
    await typeInto(box, '64');
    saveWeight();
    await settle();

    expect(document.body.textContent).toContain(MASS_SAVED);
  });

  it('confirms a cleared weight, on the branch that returns the rider to the default', async () => {
    globalThis.location.hash = '#/settings/selected/you';
    mounted = await mount(
      <AppShell capabilities={NO_BLUETOOTH} athleteMass={massPort([])} riderMass={kilograms(70)} />,
    );
    await settle();

    const box = document.querySelector<HTMLInputElement>('#oyl-rider-mass');
    if (box === null) {
      throw new Error('the weight box is not on the page');
    }
    await typeInto(box, '');
    saveWeight();
    await settle();

    expect(document.body.textContent).toContain(MASS_CLEARED);
  });

  /**
   * The control that stops the two above being satisfied by a panel that always
   * says something. Re-saving the weight already on the row leaves the key
   * unchanged, so this case passed even while both of those failed — which is
   * the inversion worth keeping: before the fix the confirmation appeared
   * exactly when nothing had changed.
   */
  it('confirms a re-save of the weight already on the row', async () => {
    globalThis.location.hash = '#/settings/selected/you';
    mounted = await mount(
      <AppShell capabilities={NO_BLUETOOTH} athleteMass={massPort([])} riderMass={kilograms(70)} />,
    );
    await settle();

    const box = document.querySelector<HTMLInputElement>('#oyl-rider-mass');
    if (box === null) {
      throw new Error('the weight box is not on the page');
    }
    await typeInto(box, '70');
    saveWeight();
    await settle();

    expect(document.body.textContent).toContain(MASS_SAVED);
  });
});

/**
 * …and all the way into the game, which is the link no other test covered.
 *
 * ⚠️ **This block exists because a mutation found a hole rather than because
 * it was planned.** Deleting `riderMass={riderMass}` from the shell's
 * `<GameView>` left every test in this repository green: `GameView.test.tsx`
 * supplies the prop itself, and `check:wiring` cannot see a prop that is simply
 * not passed — `check-wiring.mjs` §Limits states that limit in so many words.
 * So the one link between the athlete row and the physics had nothing holding
 * it, which is the whole shape of #325 arriving one layer up.
 *
 * It reads the **HUD**, not the renderer: the speed a rider looks at is a
 * function of the mass the simulation was built with, it needs no WebGL, and it
 * is what a rider would actually notice going wrong.
 */
describe('the weight reaches the ride (#325)', () => {
  /** One route with a climb in it, so mass has somewhere to show. */
  function ridableRoute(): RidableRoute {
    const points: RoutePoint[] = [];
    for (let index = 0; index <= 200; index += 1) {
      points.push({
        position: geographicPosition(
          degreesLatitude(51.5 + (index * 10) / 111_320),
          degreesLongitude(-0.12),
        ),
        elevation: altitudeMetres(index * 0.6),
      });
    }
    return { id: 'route-1', name: 'Test climb', profile: routeProfile(points), attempts: 0 };
  }

  function pedallingPort(): GamePort {
    return {
      listRoutes: () => Promise.resolve([ridableRoute()]),
      loadGhost: () => Promise.resolve(undefined),
      readSensors: () => ({
        rider: { power: watts(240), live: true, paired: true },
        cadence: { value: 85, live: true, paired: true },
        heartRate: { value: 140, live: true, paired: true },
      }),
    };
  }

  /** Ride the climb for a minute at this weight and report what the HUD says. */
  async function hudSpeedAt(riderMass: Kilograms): Promise<string> {
    const frames: FrameRequestCallback[] = [];
    let clockMs = 1_000_000;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.stubGlobal('performance', { now: () => clockMs });

    globalThis.location.hash = '#/game';
    const shell = await mount(
      <AppShell capabilities={NO_BLUETOOTH} game={pedallingPort()} riderMass={riderMass} />,
    );
    await settle();

    const ride = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      (button.textContent ?? '').startsWith('Ride '),
    );
    if (ride === undefined) {
      throw new Error('the route picker offered no ride');
    }
    await act(async () => {
      ride.click();
      await Promise.resolve();
    });
    await settle();

    for (let index = 0; index < 240; index += 1) {
      const next = frames.shift();
      if (next === undefined) {
        break;
      }
      clockMs += 250;
      await act(async () => {
        next(clockMs);
        await Promise.resolve();
      });
    }
    await settle();

    const speed = [...document.querySelectorAll('.oyl-hud__field')].find((field) =>
      (field.querySelector('.oyl-hud__label')?.textContent ?? '').includes('Speed'),
    );
    const text = speed?.querySelector('.oyl-hud__value')?.textContent ?? '';
    shell.unmount();
    vi.unstubAllGlobals();
    // A fixture guard: a HUD showing a dash, or nothing, would make every
    // comparison below pass over two blanks.
    expect(text).toMatch(/\d/);
    return text;
  }

  it('shows a light rider a different speed on a climb than a heavy one', async () => {
    // ⚠️ The same route, the same power, the same clock, the same number of
    // frames — the only difference is what the shell was told the rider weighs.
    // Remove `riderMass` from the shell's `<GameView>` and these agree.
    const light = await hudSpeedAt(kilograms(55));
    const heavy = await hudSpeedAt(kilograms(105));

    expect(light).not.toBe(heavy);
  });
});

/**
 * The rider's kit colour, from the settings screen to the ride — #623.
 *
 * ⚠️ **The half `check:wiring` cannot see**, for #325's reason above: deleting
 * `kitColour={kit.colour}` from the shell's `<GameView>`, or the settings
 * screen's `onKitColourChange`, leaves `GameView.test.tsx` and the settings
 * tests green, because each supplies its own prop. So this chooses a colour on
 * the settings screen, opens the game in the same shell, rides, and reads what
 * the view was handed.
 */
describe('the kit colour reaches the ride (#623)', () => {
  it('rides in the colour chosen on the settings screen, without a reload', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const writes: KitColour[] = [];
    const athleteKit: AthleteKitColourPort = {
      athleteId: athleteId('local'),
      store: {
        setAthleteKitColour: (id, kitColour): Promise<AthleteRecord | undefined> => {
          writes.push(kitColour);
          return Promise.resolve({
            id,
            displayName: 'You',
            createdAt: 0 as AthleteRecord['createdAt'],
            kitColour,
          });
        },
      },
    };
    const handed: (KitColour | undefined)[] = [];
    const renderer: GameRenderer = {
      loadRealisticWorld: () => Promise.reject(new Error('not chosen')),
      create: () => ({
        hasContext: true,
        prepare: () => Promise.resolve(),
        render: () => undefined,
        setQuality: () => undefined,
        setRiderKit: (chosen) => {
          handed.push(chosen);
        },
        setSeason: () => undefined,
        resize: () => undefined,
        destroy: () => undefined,
      }),
    };
    const route: RidableRoute = {
      id: 'route-1',
      name: 'Flat',
      profile: routeProfile(
        [0, 1, 2].map((index) => ({
          position: geographicPosition(
            degreesLatitude(51.5 + (index * 500) / 111_320),
            degreesLongitude(-0.12),
          ),
          elevation: altitudeMetres(0),
        })),
      ),
      attempts: 0,
    };
    const game: GamePort = {
      listRoutes: () => Promise.resolve([route]),
      loadGhost: () => Promise.resolve(undefined),
      readSensors: () => ({
        rider: { power: watts(200), live: true, paired: true },
        cadence: { value: 85, live: true, paired: true },
        heartRate: { value: 140, live: true, paired: true },
      }),
    };

    globalThis.location.hash = '#/settings/selected/you';
    const shell = await mount(
      <AppShell
        capabilities={NO_BLUETOOTH}
        game={game}
        gameRenderer={() => Promise.resolve(renderer)}
        athleteKit={athleteKit}
      />,
    );
    await settle();
    // Nobody has chosen: the house kit is the one shown chosen.
    expect(document.querySelector<HTMLInputElement>('#oyl-kit-house')?.checked).toBe(true);
    await act(async () => {
      document.querySelector<HTMLInputElement>('#oyl-kit-magenta')?.click();
      await Promise.resolve();
    });
    await settle();
    expect(writes).toEqual(['magenta']);
    expect(document.body.textContent).toContain(KIT_SAVED);
    expect(document.querySelector<HTMLInputElement>('#oyl-kit-magenta')?.checked).toBe(true);

    globalThis.location.hash = '#/game';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await settle();
    const ride = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      (button.textContent ?? '').startsWith('Ride '),
    );
    await act(async () => {
      ride?.click();
      await Promise.resolve();
    });
    await settle();

    expect(handed.length).toBeGreaterThan(0);
    expect(handed.every((chosen) => chosen === 'magenta')).toBe(true);
    shell.unmount();
    vi.unstubAllGlobals();
  });
});

/**
 * The paint of the rider's bicycle, from the settings screen to the disk,
 * through a restart, to the realistic world's load — #5046. The port is the
 * REAL store read back on a fresh connection, and the ride is one the rider
 * chose the realistic world for, so a prop dropped anywhere between is red.
 */
describe('the bicycle’s paint reaches the ride (#5046)', () => {
  let harness: StoreHarness | undefined;
  let shell: Mounted | undefined;

  afterEach(async () => {
    shell?.unmount();
    shell = undefined;
    await harness?.destroy();
    harness = undefined;
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('loads the world in the paint chosen in Settings, on this visit and after a restart', async () => {
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    const store = (harness = createStoreHarness());
    await seedAthletes(store);
    const asked: unknown[] = [];
    const renderer: GameRenderer = {
      loadRealisticWorld: (_signal, paint) => {
        asked.push(paint);
        return Promise.resolve({ loaded: false, offline: false, detail: 'a test has no world' });
      },
      create: () => ({
        hasContext: false,
        prepare: () => Promise.resolve(),
        render: () => undefined,
        setQuality: () => undefined,
        setRiderKit: () => undefined,
        setSeason: () => undefined,
        resize: () => undefined,
        destroy: () => undefined,
      }),
    };
    const route: RidableRoute = {
      id: 'route-1',
      name: 'Flat',
      profile: routeProfile(
        [0, 1, 2].map((index) => ({
          position: geographicPosition(
            degreesLatitude(51.5 + (index * 500) / 111_320),
            degreesLongitude(-0.12),
          ),
          elevation: altitudeMetres(0),
        })),
      ),
      attempts: 0,
    };
    const game: GamePort = {
      listRoutes: () => Promise.resolve([route]),
      loadGhost: () => Promise.resolve(undefined),
      readSensors: () => ({
        rider: { power: watts(200), live: true, paired: true },
        cadence: { value: 85, live: true, paired: true },
        heartRate: { value: 140, live: true, paired: true },
      }),
    };
    const write = vi.fn<AthleteBicyclePaintPort['store']['setAthleteBicyclePaint']>(
      async (id, paint) => store.write(async (fresh) => fresh.setAthleteBicyclePaint(id, paint)),
    );
    /** A start of the app, given the row as `main.tsx` gives it. */
    const start = async (hash: string): Promise<void> => {
      shell?.unmount();
      globalThis.location.hash = hash;
      const row = await store.read(async (fresh) => fresh.getAthlete(ATHLETE_A));
      shell = await mount(
        <AppShell
          capabilities={NO_BLUETOOTH}
          game={game}
          gameRenderer={() => Promise.resolve(renderer)}
          athleteBicycle={{ athleteId: ATHLETE_A, store: { setAthleteBicyclePaint: write } }}
          bicyclePaint={row?.bicyclePaint}
        />,
      );
      await settle();
    };
    const ride = async (): Promise<void> => {
      const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find((each) =>
        (each.textContent ?? '').startsWith('Ride '),
      );
      const before = asked.length;
      await act(async () => {
        button?.click();
        await Promise.resolve();
      });
      await settledWhen(() => asked.length > before, 'the ride asking for its world');
    };

    await start('#/settings/selected/you');
    expect(document.querySelector<HTMLInputElement>('#oyl-bicycle-green-white')?.checked).toBe(
      true,
    );
    await act(async () => {
      document.querySelector<HTMLInputElement>('#oyl-bicycle-black-green')?.click();
      await Promise.resolve();
    });
    await readsSettled(write);
    expect(document.querySelector<HTMLInputElement>('#oyl-bicycle-black-green')?.checked).toBe(
      true,
    );
    globalThis.location.hash = '#/game';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await settle();
    await ride();

    await start('#/game');
    await ride();
    expect(asked).toEqual(['black-green', 'black-green']);
  });
});

/**
 * The rider's one Female / Male choice, from the settings screen to the disk,
 * through a reload, to the ride and to the calorie estimate — #2839 and the
 * owner's ruling of 2026-11-20, "They should be a single choice".
 *
 * - the ports are the REAL store, read back on a fresh connection, so "Saved"
 *   is held to what a reload would find (docs/agents/quality-gate.md §5);
 * - the row starts with a calorie sex of the OTHER word and no rider, so the
 *   screen first shows that sex (`riderChoiceOf`), and the choice must write
 *   BOTH fields — a write of the look alone reads back `calorieSex: 'male'`;
 * - the reload is a second shell given the row as `main.tsx` gives it.
 *
 * Deleting `riderBody={kit.body}` from the shell's `<GameView>`, or the
 * settings screen's `onRiderBodyChange`, turns the frame assertion red.
 *
 * ⚠️ **#3759: each case's shells, store and stubbed globals are this block's
 * `afterEach`'s to undo, not the case's last lines.** A case that failed half
 * way left its shell in the document, and the next case found that shell's
 * radio and failed too, for nothing it did. And the save is waited for as a
 * promise ({@link readsSettled}), never as a number of `settle` turns: the
 * write is a real IndexedDB transaction on a fresh connection, which an idle
 * machine finishes inside one turn and a loaded CI runner may not.
 */
describe('the chosen rider reaches the ride (#2839)', () => {
  const shells: Mounted[] = [];
  const harnesses: StoreHarness[] = [];

  afterEach(async () => {
    for (const shell of shells.splice(0)) shell.unmount();
    for (const harness of harnesses.splice(0)) await harness.destroy();
    vi.unstubAllGlobals();
  });

  it('one choice on the settings screen sets the rider drawn and the calorie sex, through a reload', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const harness = createStoreHarness();
    harnesses.push(harness);
    await seedAthletes(harness);
    await harness.write(async (store) => {
      await store.setAthleteRider(ATHLETE_A, 'male');
      await store.setAthleteBirthYear(ATHLETE_A, 1985);
    });
    const drawn: (string | undefined)[] = [];
    const renderer: GameRenderer = {
      loadRealisticWorld: () => Promise.reject(new Error('not chosen')),
      create: () => ({
        hasContext: true,
        prepare: () => Promise.resolve(),
        render: (frame) => {
          for (const marker of frame.markers) {
            if (marker.kind === 'rider') drawn.push(marker.body);
          }
        },
        setQuality: () => undefined,
        setRiderKit: () => undefined,
        setSeason: () => undefined,
        resize: () => undefined,
        destroy: () => undefined,
      }),
    };
    const route: RidableRoute = {
      id: 'route-1',
      name: 'Flat',
      profile: routeProfile(
        [0, 1, 2].map((index) => ({
          position: geographicPosition(
            degreesLatitude(51.5 + (index * 500) / 111_320),
            degreesLongitude(-0.12),
          ),
          elevation: altitudeMetres(0),
        })),
      ),
      attempts: 0,
    };
    const game: GamePort = {
      listRoutes: () => Promise.resolve([route]),
      loadGhost: () => Promise.resolve(undefined),
      readSensors: () => ({
        rider: { power: watts(200), live: true, paired: true },
        cadence: { value: 85, live: true, paired: true },
        heartRate: { value: 140, live: true, paired: true },
      }),
    };

    // A spy that calls through, so the test can wait for the save it started.
    const setAthleteRider = vi.fn<AthleteRiderBodyPort['store']['setAthleteRider']>(
      async (id, rider) => harness.write(async (store) => store.setAthleteRider(id, rider)),
    );
    const riderPort: AthleteRiderBodyPort = {
      athleteId: ATHLETE_A,
      store: { setAthleteRider },
    };
    // The calorie panel reads the row when it mounts; a spy, so that read is
    // over before the test's own reads close the connection under it.
    const getAthlete = vi.fn<CalorieInputsPort['store']['getAthlete']>(async (id) =>
      harness.read(async (store) => store.getAthlete(id)),
    );
    const calorieInputs: CalorieInputsPort = {
      athleteId: ATHLETE_A,
      store: {
        getAthlete,
        setAthleteBirthYear: async (id, year) =>
          harness.write(async (store) => store.setAthleteBirthYear(id, year)),
      },
    };

    globalThis.location.hash = '#/settings/selected/you';
    const shell = await mount(
      <AppShell
        capabilities={NO_BLUETOOTH}
        game={game}
        gameRenderer={() => Promise.resolve(renderer)}
        athleteRider={riderPort}
        calorieInputs={calorieInputs}
        // As `main.tsx` passes it: the one choice, read by the one rule.
        riderBody={riderChoiceOf(await harness.read(async (store) => store.getAthlete(ATHLETE_A)))}
      />,
    );
    shells.push(shell);
    await settle();
    await readsSettled(getAthlete);
    // The stored calorie sex is the choice shown, and the panel says so.
    expect(document.querySelector<HTMLInputElement>('#oyl-rider-body-male')?.checked).toBe(true);
    expect(document.body.textContent).toContain(calorieSexReading('male'));
    // ONE Female / Male control on the whole screen (the owner's ruling).
    expect(document.querySelectorAll('input[value="female"], option[value="female"]')).toHaveLength(
      1,
    );
    await act(async () => {
      document.querySelector<HTMLInputElement>('#oyl-rider-body-female')?.click();
      await Promise.resolve();
    });
    expect(setAthleteRider).toHaveBeenCalledTimes(1);
    await readsSettled(setAthleteRider);
    expect(document.body.textContent).toContain(RIDER_BODY_SAVED);
    expect(document.querySelector<HTMLInputElement>('#oyl-rider-body-female')?.checked).toBe(true);
    // The calorie panel follows without a reload.
    expect(document.body.textContent).toContain(calorieSexReading('female'));
    // On disk, on a connection that never wrote it: BOTH fields, and the year kept.
    const onDisk = await harness.read(async (store) => store.getAthlete(ATHLETE_A));
    expect(onDisk?.riderBody).toBe('female');
    expect(onDisk?.calorieSex).toBe('female');
    expect(onDisk?.birthYear).toBe(1985);
    // The calorie estimate reads the sex off that row (`finish.ts`' rider).
    expect(calorieRiderFor(onDisk, unixSeconds(Date.UTC(2026, 5, 1) / 1000)).sex).toBe('female');

    globalThis.location.hash = '#/game';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await settle();
    const ride = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      (button.textContent ?? '').startsWith('Ride '),
    );
    await act(async () => {
      ride?.click();
      await Promise.resolve();
    });
    await settle();
    let clockMs = 0;
    for (let index = 0; index < 60 && drawn.length < 5; index += 1) {
      const next = frames.shift();
      if (next === undefined) break;
      clockMs += 250;
      await act(async () => {
        next(clockMs);
        await Promise.resolve();
      });
    }

    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.every((body) => body === 'female')).toBe(true);

    // A reload: a fresh shell given the row as `main.tsx` reads it.
    shell.unmount();
    shells.splice(shells.indexOf(shell), 1);
    globalThis.location.hash = '#/settings/selected/you';
    const reloaded = await mount(
      <AppShell
        capabilities={NO_BLUETOOTH}
        athleteRider={riderPort}
        calorieInputs={calorieInputs}
        riderBody={riderChoiceOf(await harness.read(async (store) => store.getAthlete(ATHLETE_A)))}
      />,
    );
    shells.push(reloaded);
    await settle();
    expect(document.querySelector<HTMLInputElement>('#oyl-rider-body-female')?.checked).toBe(true);
    expect(document.body.textContent).toContain(calorieSexReading('female'));
  });

  it('offers no choice where there is no store to keep it in, and says which rider is drawn', async () => {
    // No shell is left over from an earlier case: this case reads the whole document.
    expect(document.querySelector('main')).toBeNull();
    globalThis.location.hash = '#/settings/selected/you';
    shells.push(await mount(<AppShell capabilities={NO_BLUETOOTH} />));
    await settle();

    expect(document.querySelector('input[name="oyl-rider-body"]')).toBeNull();
    expect(document.body.textContent).toContain('You are drawn as the male rider.');
  });
});
