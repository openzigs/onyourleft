// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #5059, ADR 0123 D-7: the copy that opens in a browser offers no instance, so
 * nothing in it points at a server, and it makes no instance request at all.
 *
 * Every route is read whole through the real shell — folded help and unchosen
 * parts too — over the populated fixture, which HANDS the shell an instance
 * that is connected: what is not there was hidden, and is not merely missing.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { StoreHarness } from '@onyourleft/store/testing';

import { instanceHttp, instanceRoomSocket } from '../instance/instance-transport';
import { recentlyDeletedText } from '../library/RecentlyDeleted';
import { noteWords } from '../rider-text/words';
import {
  BROWSER_COPY_OFFERED,
  EVERYTHING_OFFERED,
  IOS_OFFERED,
  NO_SERVER_IN_BROWSER_COPY_TEXT,
  NOT_ON_IOS_YET_TEXT,
  offeredOn,
  routeOffered,
} from '../shell/offered';
import {
  ALL_ROUTES,
  hrefFor,
  hrefForSelection,
  MORE_ROUTE,
  routeById,
  type RouteDefinition,
} from '../shell/routes';
import {
  goToHash,
  openRoute,
  selectFixtureItem,
  visitEverySelection,
} from '../testing/hierarchy-walk';
import type { Mounted } from '../testing/mount';
import { sentencesIn } from '../testing/route-sentences';
import { emptyTransferPort } from '../testing/transfer-port';

// Loaded here, so that no case waits for its screen's code in its own time.
import '../shell/lazy/ride';
import '../shell/lazy/games';
import '../shell/lazy/history';
import '../shell/lazy/routes';
import '../shell/lazy/more';

/** What names a server a rider could connect to, or what only one gives. */
const SERVER = /\binstances?\b|\bservers?\b|\bsync|\bride analysis\b|\ba room\b|\brooms\b/i;

/** What says there is none, or says the word of something else. */
const NOT_A_SERVER = [
  NO_SERVER_IN_BROWSER_COPY_TEXT,
  'no server to sign in to',
  'never sent to an instance or a model',
  // The map's host, and a drawn model's copies in the credits.
  'it never asks a tile server',
  'instances are scaled between',
  'each instance is scaled between',
  // Help that says what a switch does, and sends nobody to a room.
  'a ride in a room, a Delivery round or a lap race',
  'behind another rider in a room takes less effort',
  'whether a room drafts',
  'It changes nothing in a room.',
  'Other riders in a room have the same paint as you',
];

const servers = (sentences: readonly string[]): string[] =>
  sentences.filter((sentence) =>
    SERVER.test(NOT_A_SERVER.reduce((left, words) => left.replaceAll(words, ''), sentence)),
  );

const HIDDEN = ['instance', 'moderation', 'operate', 'upcoming', 'upcoming-event'] as const;

let mounted: Mounted | undefined;
let harness: StoreHarness | undefined;
afterEach(async () => {
  mounted?.unmount();
  mounted = undefined;
  await harness?.destroy();
  harness = undefined;
  globalThis.location.hash = '';
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const copy = (channel: string): void => {
  vi.stubEnv('VITE_OYL_RELEASE_CHANNEL', channel);
};

/** Every sentence on a route and on each of its parts, and every address linked from them. */
async function read(
  route: RouteDefinition,
): Promise<{ readonly said: readonly string[]; readonly links: readonly string[] }> {
  const transfer = await emptyTransferPort({ withRide: route.id === 'transfer' });
  harness = transfer.harness;
  mounted = await openRoute(route, true, undefined, { transfer: transfer.port });
  const said = new Set<string>();
  const links = new Set<string>();
  const collect = (): void => {
    for (const sentence of sentencesIn(document.body)) said.add(sentence);
    for (const link of document.querySelectorAll('a[href]')) {
      links.add((link.getAttribute('href') ?? '').split('?')[0] ?? '');
    }
  };
  collect();
  if (!(await visitEverySelection(route, collect, true)) && (await selectFixtureItem(route))) {
    collect();
  }
  return { said: [...said], links: [...links] };
}

const hiddenHrefs = HIDDEN.map((id) => hrefFor(routeById(id)));

describe('the browser copy offers no server — #5059', () => {
  it('offers no instance, keeps the side camera, and changes no other build', () => {
    copy('web');
    expect(offeredOn(undefined)).toBe(BROWSER_COPY_OFFERED);
    expect(BROWSER_COPY_OFFERED).toEqual({ sideCamera: true, instance: false });
    expect(
      ALL_ROUTES.filter((route) => !routeOffered(route.id, BROWSER_COPY_OFFERED)).map((r) => r.id),
    ).toEqual(expect.arrayContaining([...HIDDEN]));
    expect(
      ALL_ROUTES.filter((route) => !routeOffered(route.id, BROWSER_COPY_OFFERED)),
    ).toHaveLength(HIDDEN.length);
    for (const channel of ['', 'play', 'direct', 'app-store', 'testflight']) {
      copy(channel);
      expect(offeredOn(undefined), channel).toBe(EVERYTHING_OFFERED);
      expect(offeredOn('android'), channel).toBe(EVERYTHING_OFFERED);
      expect(offeredOn('ios'), channel).toBe(IOS_OFFERED);
    }
  });

  for (const route of ALL_ROUTES.filter((each) => routeOffered(each.id, BROWSER_COPY_OFFERED))) {
    it(`${route.id} names no server and links to none of its screens`, async () => {
      copy('web');
      const { said, links } = await read(route);
      expect(document.querySelector('h1')?.textContent).toBeTruthy();
      expect(servers(said)).toEqual([]);
      expect(links.filter((link) => hiddenHrefs.includes(link))).toEqual([]);
    });
  }

  it('control: the same reading finds both in an ordinary build', async () => {
    copy('');
    const { said, links } = await read(routeById('more'));
    expect(servers(said)).not.toEqual([]);
    expect(links).toContain(hrefFor(routeById('instance')));
  });

  for (const id of HIDDEN) {
    it(`${id}, opened by its address, says why, and offers the way back`, async () => {
      copy('web');
      mounted = await openRoute(routeById(id), true);
      const main = document.querySelector('main');
      expect(main?.textContent).toContain(NO_SERVER_IN_BROWSER_COPY_TEXT);
      expect(main?.textContent).not.toContain(NOT_ON_IOS_YET_TEXT);
      expect([...(main?.querySelectorAll('a') ?? [])].map((a) => a.getAttribute('href'))).toEqual([
        hrefFor(MORE_ROUTE),
      ]);
    });
  }

  it('nor what no fixture above reaches: a ride and a workout not here, a cleared note, deleted rides', async () => {
    copy('web');
    for (const id of ['activities', 'workouts'] as const) {
      const route = routeById(id);
      mounted = await openRoute(route, true, undefined, undefined, hrefForSelection(route, 'gone'));
      expect(document.body.textContent, id).toContain('only on another of your devices.');
      expect(servers(sentencesIn(document.body)), id).toEqual([]);
      mounted.unmount();
    }
    mounted = undefined;
    const lines = (): string[] => [noteWords().cleared, recentlyDeletedText()];
    expect(servers(lines())).toEqual([]);
    copy('');
    expect(servers(lines())).toHaveLength(2);
  });

  it('says why on About, once', async () => {
    copy('web');
    mounted = await openRoute(routeById('about'), true);
    expect(document.body.textContent.split(NO_SERVER_IN_BROWSER_COPY_TEXT)).toHaveLength(2);
    // The camera is offered here, so what it can send is said here too.
    expect(document.body.textContent).toContain('a picture from the camera');
    await goToHash(hrefFor(routeById('camera')));
    expect(document.querySelector('h1')?.textContent).toBe(routeById('camera').title);
  });
});

describe('the browser copy makes no instance request at all — #5059', () => {
  const ORIGIN = 'https://ride.example';
  const events = { onOpen: vi.fn(), onText: vi.fn(), onClose: vi.fn() };

  /** What the platform was asked for, by the one module that asks an instance anything. */
  async function asked(): Promise<{ readonly fetches: number; readonly sockets: number }> {
    const fetched = vi.fn(() => Promise.resolve(new Response('{}', { status: 200 })));
    const opened = vi.fn();
    vi.stubGlobal('fetch', fetched);
    vi.stubGlobal(
      'WebSocket',
      class extends EventTarget {
        constructor(url: string) {
          super();
          opened(url);
        }
        close(): void {}
      },
    );
    await instanceHttp(ORIGIN)
      .call('GET', '/v1/auth/session')
      .catch(() => undefined);
    try {
      instanceRoomSocket(ORIGIN, '0'.repeat(32), events);
    } catch {
      // Refused, which is what the count says.
    }
    return { fetches: fetched.mock.calls.length, sockets: opened.mock.calls.length };
  }

  it('neither a request nor a room’s socket, whatever asks for one', async () => {
    copy('web');
    expect(await asked()).toEqual({ fetches: 0, sockets: 0 });
  });

  it('control: any other build makes both', async () => {
    copy('');
    expect(await asked()).toEqual({ fetches: 1, sockets: 1 });
  });
});
