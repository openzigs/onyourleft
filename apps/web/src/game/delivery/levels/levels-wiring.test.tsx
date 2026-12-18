// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #2362 through the real app: the built-in Delivery levels are listed first
 * on the Delivery picker, a rider with **no saved route and no instance**
 * starts a round on level 1 from it, the round is said through the HUD's one
 * live region — its first house, and a parked car or bin ahead in words —
 * the ride screen carries the OpenStreetMap credit for the whole ride, the
 * week is untouched, a room's course list never holds a level, and `main.tsx`
 * supplies them (ADR 0065 D-2.5, D-6.5, D-8.1, D-9.3, D-10.9).
 *
 * ⚠️ **What is listed is the app's own catalogue; what is ridden is the
 * synthetic fixture level** (ADR 0065 D-7.5): a frame built from a shipped
 * level is a Produced Work of its file, so the port this test hands the
 * game answers level 1's id with `fixtures/fixture-level.json` under that
 * id. The listing reads no level file at all (D-2.5), and the test holds
 * that only the chosen level is read.
 *
 * The real `AppShell`, `GameCoursesView`, `GameView`, chooser, simulation,
 * round, obstacles, HUD and announcer; the doubles are the port's lists, the
 * GL context, the clock and the platform's random source. No port here has
 * an instance member, and no instance is configured: a level needs none.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { kilograms, watts } from '@onyourleft/domain';
import { levelRouteId } from '@onyourleft/store';

import { OSM_ATTRIBUTION } from '../../../map/basemap';
import type { RoomsPort } from '../../../net/rooms-port';
import { AppShell } from '../../../shell/AppShell';
import {
  gamePlayFromHash,
  gameRouteFromHash,
  DELIVERY_SETUP_SUMMARY,
  DELIVERY_SETUP_TITLE,
  hrefForGamePlay,
  LEVEL_GAME_SUMMARY,
  routeById,
} from '../../../shell/routes';
import type { CapabilityProbe } from '../../../support/bluetooth-support';
import { mount, queryAll, settle, type Mounted } from '../../../testing/mount';
import { stripComments } from '../../../units/no-inline-units';
import { GAME_COURSES_TEXT } from '../../../views/GameCoursesView';
import { endRideAnswer } from '../../end-ride-testing';
import { GameView, type GamePort, type RidableRoute } from '../../GameView';
import { NO_GAME_TRAINER, type GameTrainerPort } from '../../trainer-port';
import { DELIVERY_CHOICE_TEXT, DELIVERY_SETUP_TEXT, LEVEL_WEATHER_TEXT } from '../../StageChooser';
import { ANNOUNCEMENTS_STORAGE_KEY, DEFAULT_ANNOUNCEMENTS } from '../../hud/announce-preference';
import type { GameRenderer, SceneFrame } from '../../port';
import { northRoute } from '../../route-fixtures-testing';
import { SHIPPED_LEVELS } from '../../shipped-levels';
import { readRealisticWorldChoice, writeRealisticWorldChoice } from '../../world-preference';
import { DELIVERY_PROGRESS_STORAGE_KEY, readDeliveryProgress } from '../delivery-progress';
import {
  LEVEL_PROGRESS_STORAGE_KEY,
  NO_LEVEL_FINISHED,
  readLevelProgress,
  withLevelFinished,
  writeLevelProgress,
} from '../level-progress';
import type { WeekProgress } from '../round';

import { noDeliveryCount } from '../targets';

import { LEVEL_CATALOGUE, levelHousesText } from './catalogue';
import { parseLevelFile, type LevelFile } from './level-file';

/** #2969: whether each scene the ride built walked people on the verges, in order. */
const verges = vi.hoisted((): (boolean | undefined)[] => []);

vi.mock('../../scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../scene')>();
  return {
    ...actual,
    sceneFrame: (input: Parameters<typeof actual.sceneFrame>[0]) => {
      verges.push(input.vergeWalkers);
      return actual.sceneFrame(input);
    },
  };
});

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE_JSON = JSON.parse(
  readFileSync(join(HERE, 'fixtures', 'fixture-level.json'), 'utf8'),
) as Record<string, unknown>;

/** The fixture level, under `id` and its listed name: what this test's port answers for a chosen level. */
function fixtureAs(id: string): LevelFile {
  const name = LEVEL_CATALOGUE.find((level) => level.id === id)?.name ?? 'Fixture Lane';
  return parseLevelFile({ ...FIXTURE_JSON, id, name }, id);
}

const NO_BLUETOOTH: CapabilityProbe = { bluetooth: undefined, secureContext: true };
const FIRST = SHIPPED_LEVELS.list()[0];
if (FIRST === undefined) throw new Error('the app ships no level');

/** #2367: every level but the last finished, so every level is open to choose. */
const ALL_OPEN = {
  finished: SHIPPED_LEVELS.list()
    .slice(0, -1)
    .map((level) => level.id),
};

/** A week part-way through, so a change to it would show. */
const WEEK: WeekProgress = { day: 3, houses: 9, score: 7 };

/** Every level id the port was asked to read in full. */
const read: string[] = [];

function port(routes: readonly RidableRoute[] = []): GamePort {
  return {
    listRoutes: () => Promise.resolve(routes),
    listDeliveryLevels: () => Promise.resolve(SHIPPED_LEVELS.list()),
    loadDeliveryLevel: (id) => {
      read.push(id);
      return Promise.resolve(
        LEVEL_CATALOGUE.some((level) => level.id === id) ? fixtureAs(id) : undefined,
      );
    },
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(260), live: true, paired: true },
      cadence: { value: 90, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
  };
}

/** How many times the ride asked for the realistic world's files. */
let realisticAsked = 0;

/** #2578: every frame the ride handed the view, in order. */
const rendered: SceneFrame[] = [];

function renderer(): GameRenderer {
  return {
    loadRealisticWorld: () => {
      realisticAsked += 1;
      return Promise.resolve({ loaded: true });
    },
    create: () => ({
      hasContext: true,
      prepare: () => Promise.resolve(),
      render: (frame: SceneFrame) => {
        rendered.push(frame);
      },
      setQuality: () => undefined,
      setRiderKit: () => undefined,
      setSeason: () => undefined,
      resize: () => undefined,
      destroy: () => undefined,
    }),
  };
}

const FRAME_MS = 250;
let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;

beforeEach(() => {
  pending = [];
  nowMs = 0;
  realisticAsked = 0;
  rendered.length = 0;
  read.length = 0;
  verges.length = 0;
  localStorage.clear();
  writeRealisticWorldChoice(localStorage, true);
  localStorage.setItem(
    ANNOUNCEMENTS_STORAGE_KEY,
    JSON.stringify({ ...DEFAULT_ANNOUNCEMENTS, enabled: true }),
  );
  localStorage.setItem(DELIVERY_PROGRESS_STORAGE_KEY, JSON.stringify(WEEK));
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  globalThis.location.hash = '';
});

async function pump(ms = FRAME_MS): Promise<void> {
  const due = pending;
  pending = [];
  nowMs += ms;
  await act(async () => {
    for (const callback of due) callback(nowMs);
    await Promise.resolve();
  });
}

async function until(condition: () => boolean, tries = 200): Promise<void> {
  for (let i = 0; i < tries && !condition(); i++) await settle();
  expect(condition()).toBe(true);
}

const text = (): string => mounted?.container.textContent ?? '';
const region = (): string =>
  document.querySelector('[data-oyl-announcer="hud"]')?.textContent ?? '';
const stageText = (): string =>
  mounted?.container.querySelector('.oyl-game--riding')?.textContent ?? '';

function link(name: string): HTMLAnchorElement | undefined {
  return [...document.querySelectorAll<HTMLAnchorElement>('a')].find(
    (each) => (each.textContent ?? '').replace(/\s+/g, ' ').trim() === name,
  );
}

async function click(element: HTMLElement | undefined): Promise<void> {
  expect(element).toBeDefined();
  await act(async () => {
    element?.click();
    await Promise.resolve();
  });
  await settle();
}

/** #2579: the press from Delivery's own setup to the whole one. */
function allRideOptions(): HTMLButtonElement | undefined {
  return queryAll<HTMLButtonElement>(mounted?.container ?? document.body, 'button').find(
    (button) => button.textContent === DELIVERY_SETUP_TEXT.allOptions,
  );
}

function rideButton(): HTMLButtonElement | undefined {
  return queryAll<HTMLButtonElement>(mounted?.container ?? document.body, 'button').find((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );
}

async function openPicker(routes: readonly RidableRoute[] = []): Promise<void> {
  globalThis.location.hash = '#/games/delivery';
  mounted = await mount(<AppShell capabilities={NO_BLUETOOTH} game={port(routes)} />);
  await until(() => document.querySelector('[data-level]') !== null);
}

/** The setup on `href`, as the picker's link opens it, with this test's renderer and clock. */
async function openSetup(
  href: string,
  extra: {
    readonly rooms?: RoomsPort;
    readonly roomId?: string;
    readonly port?: GamePort;
    readonly trainer?: GameTrainerPort;
  } = {},
): Promise<void> {
  globalThis.location.hash = href;
  mounted = await mount(
    <GameView
      port={port()}
      renderer={() => Promise.resolve(renderer())}
      now={() => nowMs}
      riderMass={kilograms(72)}
      {...extra}
    />,
  );
  await until(() => !text().includes('Loading your routes'));
}

/** The round's seed, as `drawRoundSeed` will draw it. */
function stubSeed(seed: number): void {
  vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(
    <T extends ArrayBufferView>(array: T): T => {
      (array as unknown as Uint32Array)[0] = seed;
      return array;
    },
  );
}

describe('the Delivery picker lists the built-in levels — #2362, ADR 0065 D-8.1', () => {
  // #2528: this case carried a 30 s per-case limit and carries none; the
  // removal changes nothing it runs. On this Mac, Node 26, at a load average
  // near 3: 415 ms without coverage, 776 ms with `--coverage`.
  it('with no saved route and no instance, lists every level, each chosen opens a round, and level 1’s says its first house', async () => {
    // #2363, #2367: every level but the last finished on this device, so every one is open to choose.
    writeLevelProgress(localStorage, ALL_OPEN);
    await openPicker();
    // All six levels are listed, in unlock order, each with a way to choose it.
    const names = [...document.querySelectorAll('[data-level] h3')].map((each) => each.textContent);
    expect(names).toStrictEqual(SHIPPED_LEVELS.list().map((level) => level.name));
    expect(names).toHaveLength(6);
    for (const level of SHIPPED_LEVELS.list()) {
      const href = link(`${GAME_COURSES_TEXT.choose}: ${level.name}`)?.getAttribute('href') ?? '';
      expect(gameRouteFromHash(href)).toBe(levelRouteId(level.id));
      expect(gamePlayFromHash(href)).toBe('delivery');
    }
    // The credit beside them (D-6.5), and the rider is told how a route of their own gets here.
    expect(document.querySelector('[data-credit="levels"]')?.textContent).toContain(
      OSM_ATTRIBUTION,
    );
    // #2362, round 2: in words that are true beside the levels.
    const empty = document.querySelector('[data-oyl-empty-state]')?.textContent ?? '';
    expect(empty).toContain(GAME_COURSES_TEXT.noRoutesBesideLevels);
    expect(empty).not.toContain(GAME_COURSES_TEXT.noRoutes);
    // Listing read no level's file (D-2.5).
    expect(read).toStrictEqual([]);

    // Level 1, chosen: the setup its link opens, with the round on.
    const href = link(`${GAME_COURSES_TEXT.choose}: ${FIRST.name}`)?.getAttribute('href') ?? '';
    mounted?.unmount();
    stubSeed(7);
    await openSetup(href);
    // Only the chosen level's file was read, in full.
    expect(read).toStrictEqual([FIRST.id]);
    expect(rideButton()?.textContent).toContain(FIRST.name);
    await click(rideButton());
    await until(() => mounted?.container.querySelector('.oyl-game--riding') !== null);

    const heard = new Set<string>();
    let creditless = 0;
    for (let frame = 0; frame < 480; frame += 1) {
      await pump();
      heard.add(region());
      if (!stageText().includes(OSM_ATTRIBUTION)) creditless += 1;
      const all = [...heard];
      if (
        all.some((each) => /^(Delivered to|Missed) the 1st house/.test(each)) &&
        all.some((each) => / ahead, in the ((left|right) lane|middle of the road)\.$/.test(each))
      ) {
        break;
      }
    }
    const said = [...heard];
    // Its first house, said through the one live region, on the level's round of
    // houses and not the week's.
    const houses = fixtureAs(FIRST.id).round.houses;
    expect(houses).not.toBe(WEEK.houses);
    expect(
      said.some((each) =>
        new RegExp(
          `^(Delivered to|Missed) the 1st house\\. ${String(houses - 1)} houses left\\.$`,
        ).test(each),
      ),
    ).toBe(true);
    // And a parked car or a bin standing ahead, said in words before the rider reaches it.
    expect(
      said.some((each) =>
        /^A (parked car|bin) ahead, in the ((left|right) lane|middle of the road)\.$/.test(each),
      ),
    ).toBe(true);
    // The credit, for the whole of the ride (D-6.5).
    expect(creditless).toBe(0);

    // Ended (nothing records here, so #2381's one-step question): the week is as it was (D-9.3).
    await click(
      queryAll<HTMLButtonElement>(mounted?.container ?? document.body, 'button').find((button) =>
        (button.textContent ?? '').startsWith('End ride'),
      ),
    );
    await click(endRideAnswer(document, 'End ride'));
    expect(readDeliveryProgress(localStorage)).toEqual(WEEK);
  });

  it('lists the levels above every one of three saved routes', async () => {
    const routes = ['First road', 'Second road', 'Third road'].map((name, index): RidableRoute => ({
      id: `saved-${String(index)}`,
      name,
      profile: northRoute(1_500 + 100 * index, () => 0),
      attempts: 0,
    }));
    await openPicker(routes);
    const levels = [...document.querySelectorAll('[data-level]')];
    const saved = [...document.querySelectorAll('.oyl-game-courses__course')].filter(
      (each) => !each.hasAttribute('data-level'),
    );
    expect(levels).toHaveLength(SHIPPED_LEVELS.list().length);
    expect(saved.map((each) => each.querySelector('h3')?.textContent)).toStrictEqual(
      routes.map((route) => route.name),
    );
    for (const level of levels) {
      for (const route of saved) {
        expect(level.compareDocumentPosition(route) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
          Node.DOCUMENT_POSITION_FOLLOWING,
        );
      }
    }
  });

  it('says under the title what the chosen card is: a built-in round’s on the level, a saved route’s after picking one, and back (round 4)', async () => {
    const routes: readonly RidableRoute[] = [
      { id: 'saved-0', name: 'First road', profile: northRoute(1_500, () => 0), attempts: 0 },
    ];
    globalThis.location.hash = hrefForGamePlay('delivery', levelRouteId(FIRST.id));
    mounted = await mount(<AppShell capabilities={NO_BLUETOOTH} game={port(routes)} />);
    const subtitle = (): string | null | undefined =>
      document.querySelector('.oyl-view-head p')?.textContent;
    const radio = (id: string): HTMLInputElement | undefined =>
      queryAll<HTMLInputElement>(document, '.oyl-chooser__card input[type="radio"]').find(
        (each) => each.value === id,
      );
    // #2579: Delivery's own setup first, titled as Delivery's, the level's line under it.
    await until(() => subtitle() === LEVEL_GAME_SUMMARY);
    expect(document.querySelector('.oyl-view-head h1')?.textContent).toBe(DELIVERY_SETUP_TITLE);
    await click(allRideOptions());
    expect(document.querySelector('.oyl-view-head h1')?.textContent).toBe(routeById('game').title);
    await until(() => radio('saved-0') !== undefined);
    await until(() => subtitle() === LEVEL_GAME_SUMMARY);
    await click(radio('saved-0'));
    expect(subtitle()).toBe(routeById('game').summary);
    // The address still names the level: the line follows the card, not the address.
    expect(gameRouteFromHash(globalThis.location.hash)).toBe(levelRouteId(FIRST.id));
    await click(radio(levelRouteId(FIRST.id)));
    expect(subtitle()).toBe(LEVEL_GAME_SUMMARY);
  });

  it('re-picks the level when the address names another one on the open setup — #2395', async () => {
    writeLevelProgress(localStorage, ALL_OPEN);
    const second = SHIPPED_LEVELS.list()[1];
    if (second === undefined) throw new Error('the app ships one level');
    await openSetup(hrefForGamePlay('delivery', levelRouteId(FIRST.id)));
    await until(() => rideButton()?.textContent?.includes(FIRST.name) === true);
    // The address edited on the open screen: a hash change, no reload.
    await act(async () => {
      globalThis.location.hash = hrefForGamePlay('delivery', levelRouteId(second.id));
      globalThis.dispatchEvent(new HashChangeEvent('hashchange'));
      await Promise.resolve();
    });
    await until(() => rideButton()?.textContent?.includes(second.name) === true);
    expect(rideButton()?.textContent).not.toContain(FIRST.name);
    expect(read).toStrictEqual([FIRST.id, second.id]);
  });

  it('names no level on Ride while the address’s new level is still being read — #2395’s review', async () => {
    writeLevelProgress(localStorage, ALL_OPEN);
    const second = SHIPPED_LEVELS.list()[1];
    if (second === undefined) throw new Error('the app ships one level');
    // The second level's file held back until the test lets it go.
    let letGo: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    const base = port();
    await openSetup(hrefForGamePlay('delivery', levelRouteId(FIRST.id)), {
      port: {
        ...base,
        loadDeliveryLevel: (id) =>
          id === second.id
            ? held.then(() => base.loadDeliveryLevel?.(id))
            : (base.loadDeliveryLevel?.(id) ?? Promise.resolve(undefined)),
      },
    });
    await until(() => rideButton()?.textContent?.includes(FIRST.name) === true);
    await act(async () => {
      globalThis.location.hash = hrefForGamePlay('delivery', levelRouteId(second.id));
      globalThis.dispatchEvent(new HashChangeEvent('hashchange'));
      await Promise.resolve();
    });
    // The level's read is not back: the chooser is loading, as on the first
    // open, and offers no Ride at all, the level read before least of all.
    for (let turn = 0; turn < 20; turn += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
    expect(read).toStrictEqual([FIRST.id]);
    expect(rideButton()).toBeUndefined();
    await act(async () => {
      letGo();
      await held;
    });
    await until(() => rideButton()?.textContent?.includes(second.name) === true);
    expect(read).toStrictEqual([FIRST.id, second.id]);
    // The same address said again reads nothing and leaves the chooser as it is.
    await act(async () => {
      globalThis.dispatchEvent(new HashChangeEvent('hashchange'));
      await Promise.resolve();
    });
    for (let turn = 0; turn < 20; turn += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
    expect(rideButton()?.textContent).toContain(second.name);
    expect(read).toStrictEqual([FIRST.id, second.id]);
  });

  it('re-picks the level over a saved route already pressed when the address names another level — #2395', async () => {
    writeLevelProgress(localStorage, ALL_OPEN);
    const second = SHIPPED_LEVELS.list()[1];
    if (second === undefined) throw new Error('the app ships one level');
    const routes: readonly RidableRoute[] = [
      { id: 'saved-0', name: 'First road', profile: northRoute(1_500, () => 0), attempts: 0 },
    ];
    await openSetup(hrefForGamePlay('delivery', levelRouteId(FIRST.id)), { port: port(routes) });
    await until(() => rideButton()?.textContent?.includes(FIRST.name) === true);
    // Another card pressed first: the saved route is the pick, and Ride names it.
    await click(allRideOptions());
    const saved = (): HTMLInputElement | undefined =>
      queryAll<HTMLInputElement>(document, '.oyl-chooser__card input[type="radio"]').find(
        (each) => each.value === 'saved-0',
      );
    await until(() => saved() !== undefined);
    await click(saved());
    await until(() => rideButton()?.textContent === 'Ride First road');
    // Then the address edited to name the second level.
    await act(async () => {
      globalThis.location.hash = hrefForGamePlay('delivery', levelRouteId(second.id));
      globalThis.dispatchEvent(new HashChangeEvent('hashchange'));
      await Promise.resolve();
    });
    await until(() => rideButton()?.textContent?.includes(second.name) === true);
    expect(rideButton()?.textContent).not.toContain('First road');
  });

  it('titles Delivery’s own setup on a saved route as Delivery’s, with no trainer game help, and the trainer game’s again on the whole setup — #2579', async () => {
    const routes: readonly RidableRoute[] = [
      { id: 'saved-0', name: 'First road', profile: northRoute(1_500, () => 0), attempts: 0 },
    ];
    globalThis.location.hash = hrefForGamePlay('delivery', 'saved-0');
    mounted = await mount(<AppShell capabilities={NO_BLUETOOTH} game={port(routes)} />);
    const title = (): string | null | undefined =>
      document.querySelector('.oyl-view-head h1')?.textContent;
    const subtitle = (): string | null | undefined =>
      document.querySelector('.oyl-view-head p')?.textContent;
    await until(() => document.querySelector('[data-setup="delivery"]') !== null);
    expect(title()).toBe(DELIVERY_SETUP_TITLE);
    expect(subtitle()).toBe(DELIVERY_SETUP_SUMMARY);
    expect(document.querySelector('.oyl-view-head .oyl-help')).toBeNull();
    expect(rideButton()?.textContent).toBe('Ride First road');
    await click(allRideOptions());
    expect(title()).toBe(routeById('game').title);
    expect(subtitle()).toBe(routeById('game').summary);
    expect(document.querySelector('.oyl-view-head .oyl-help')).not.toBeNull();
  });

  it('says a saved route’s line under the title on the plain setup', async () => {
    globalThis.location.hash = '#/game';
    mounted = await mount(<AppShell capabilities={NO_BLUETOOTH} game={port()} />);
    await until(() => document.querySelector('.oyl-view-head p') !== null);
    expect(document.querySelector('.oyl-view-head p')?.textContent).toBe(routeById('game').summary);
  });

  it('lists no level on the lap race’s picker', async () => {
    globalThis.location.hash = '#/games/lap-race';
    mounted = await mount(<AppShell capabilities={NO_BLUETOOTH} game={port()} />);
    await settle();
    await settle();
    expect(document.querySelector('[data-level]')).toBeNull();
    expect(document.querySelector('[data-credit="levels"]')).toBeNull();
  });
});

describe('levels open in order, kept on the device — #2363, ADR 0065 D-9', () => {
  const [, SECOND] = SHIPPED_LEVELS.list();
  if (SECOND === undefined) throw new Error('the app ships one level');
  const standing = (id: string): string | undefined =>
    document.querySelector<HTMLElement>(`[data-level="${id}"]`)?.dataset['standing'];
  const choose = (name: string): HTMLAnchorElement | undefined =>
    link(`${GAME_COURSES_TEXT.choose}: ${name}`);

  // #1688's ruling: cheaper, never a longer timeout. Frames of 10 s, the most
  // one `advanceTo` runs (`MAXIMUM_STEPS_PER_ADVANCE`, 200 steps), so the
  // round's fixed 0.05 s steps are the same and its end comes in 10 frames,
  // not 46. In this file's run on the Mac, Node 26, two runs each: 286–889 ms
  // → 129–167 ms without coverage, 531–626 ms → 280–365 ms with `--coverage`;
  // run alone (it then pays the first mount's imports) 965–1 644 ms → 326–993
  // ms with `--coverage`.
  it('finishes level 1 in a ride, and the picker, reading the device afresh, offers level 2 as open', async () => {
    // A fresh device: level 1 open, level 2 locked with the reason in words and no way to choose it.
    await openPicker();
    expect(standing(FIRST.id)).toBe('open');
    expect(standing(SECOND.id)).toBe('locked');
    expect(text()).toContain(GAME_COURSES_TEXT.levelLocked(FIRST.name));
    expect(choose(SECOND.name)).toBeUndefined();
    const href = choose(FIRST.name)?.getAttribute('href') ?? '';
    mounted?.unmount();

    // Level 1, ridden to its round's end.
    stubSeed(7);
    await openSetup(href);
    await click(rideButton());
    await until(() => mounted?.container.querySelector('.oyl-game--riding') !== null);
    // Twice the 10 frames the round takes, so a round that never keeps its
    // level fails on the read below, not on the clock.
    for (let frame = 0; frame < 20 && !localStorage.getItem(LEVEL_PROGRESS_STORAGE_KEY); frame++) {
      await pump(10_000);
    }
    mounted?.unmount();
    mounted = undefined;

    // Read back as a new page reads it: through the storage, and nothing held in memory.
    expect(readLevelProgress(localStorage)).toStrictEqual({ finished: [FIRST.id] });
    // The week is as it was (D-9.3).
    expect(readDeliveryProgress(localStorage)).toEqual(WEEK);

    // The picker, opened afresh: level 2 is open and can be chosen, level 1 says it is finished.
    await openPicker();
    expect(standing(FIRST.id)).toBe('finished');
    expect(text()).toContain(GAME_COURSES_TEXT.levelFinished);
    expect(standing(SECOND.id)).toBe('open');
    expect(gameRouteFromHash(choose(SECOND.name)?.getAttribute('href') ?? '')).toBe(
      levelRouteId(SECOND.id),
    );
    expect(text()).not.toContain(GAME_COURSES_TEXT.levelLocked(FIRST.name));
  });

  // #1688's ruling: cheaper, never a longer timeout. The same 5 s of riding in
  // 5 frames of 1 s, not 20 of 250 ms: the round's steps are fixed at 0.05 s
  // whatever the frame. In this file's run on the Mac, Node 26, two runs each:
  // 127–307 ms → 82–99 ms without coverage, 194–233 ms → 132–178 ms with
  // `--coverage`; run alone 373–623 ms → 348–616 ms with `--coverage`.
  it('ends a ride before the round’s end with no level finished', async () => {
    stubSeed(7);
    await openSetup(hrefForGamePlay('delivery', levelRouteId(FIRST.id)));
    await click(rideButton());
    await until(() => mounted?.container.querySelector('.oyl-game--riding') !== null);
    for (let frame = 0; frame < 5; frame++) await pump(1_000);
    await click(
      queryAll<HTMLButtonElement>(mounted?.container ?? document.body, 'button').find((button) =>
        (button.textContent ?? '').startsWith('End ride'),
      ),
    );
    await click(endRideAnswer(document, 'End ride'));
    expect(readLevelProgress(localStorage)).toStrictEqual(NO_LEVEL_FINISHED);
  });

  it('reads no level from its address when the port’s listing does not name it', async () => {
    const unlisted: GamePort = { ...port(), listDeliveryLevels: () => Promise.resolve([]) };
    await openSetup(hrefForGamePlay('delivery', levelRouteId(FIRST.id)), { port: unlisted });
    expect(read).toStrictEqual([]);
  });

  it('unlocks each of the six levels in turn, the picker reading the device afresh each time — #2367', async () => {
    const order = SHIPPED_LEVELS.list();
    expect(order).toHaveLength(6);
    let progress = NO_LEVEL_FINISHED;
    for (let at = 0; at <= order.length; at += 1) {
      writeLevelProgress(localStorage, progress);
      await openPicker();
      order.forEach((level, index) => {
        // Every level before `at` finished and still chosen; the one at `at` open; every later one locked.
        const want = index < at ? 'finished' : index === at ? 'open' : 'locked';
        expect(standing(level.id), `${level.id} after ${String(at)} finished`).toBe(want);
        expect(choose(level.name) !== undefined, level.id).toBe(want !== 'locked');
      });
      mounted?.unmount();
      mounted = undefined;
      const next = order[at];
      if (next !== undefined) progress = withLevelFinished(progress, next.id);
    }
    // Read back through the device: all six finished, in the order they were.
    expect(readLevelProgress(localStorage).finished).toStrictEqual(order.map((level) => level.id));
  });

  it('reads and rides no locked level from its address typed by hand', async () => {
    await openSetup(hrefForGamePlay('delivery', levelRouteId(SECOND.id)));
    expect(read).toStrictEqual([]);
    expect(rideButton()?.textContent ?? '').not.toContain(SECOND.name);
    mounted?.unmount();
    mounted = undefined;
    // Once level 1 is finished, the same address opens level 2's round.
    writeLevelProgress(localStorage, { finished: [FIRST.id] });
    await openSetup(hrefForGamePlay('delivery', levelRouteId(SECOND.id)));
    expect(read).toStrictEqual([SECOND.id]);
    expect(rideButton()?.textContent).toContain(SECOND.name);
  });
});

describe('a hazard ahead is always said — the owner’s ruling of 2026-11-08, ADR 0065 D-10.9', () => {
  // #2528: this case carried a 30 s per-case limit and carries none; the
  // removal changes nothing it runs. On this Mac, Node 26, at a load average
  // near 3: 691 ms without coverage, 1 736 ms with `--coverage`.
  //
  // #3167: it rode all 480 frames, and ran 5.0 s in the nightly's coverage
  // half on CI. It now rides until a hazard is said and a house has been
  // settled on the HUD a few frames before, with nothing said of it: the same
  // ruling, read over the first hazard and the houses before it. On seed 7 the
  // HUD settles the 1st house on frame 101 and the 2nd on 137, and the parked
  // car is said on 145 (the first case, announcements on, says the 1st house
  // on 102). The ride stops before any crash, so this case does not read
  // crashes; `announce.test.ts` pins `ALWAYS_SPOKEN` and holds
  // `delivery-crash` out of it.
  it('says the parked car or bin ahead with announcements off, the default, and no house delivered or missed', async () => {
    localStorage.removeItem(ANNOUNCEMENTS_STORAGE_KEY);
    expect(DEFAULT_ANNOUNCEMENTS.enabled).toBe(false);
    stubSeed(7);
    await openSetup(hrefForGamePlay('delivery', levelRouteId(FIRST.id)));
    await click(rideButton());
    await until(() => mounted?.container.querySelector('.oyl-game--riding') !== null);
    const hazard = /^A (parked car|bin) ahead, in the ((left|right) lane|middle of the road)\.$/;
    const housesLeft = (): string =>
      [...document.querySelectorAll('.oyl-hud__field--delivery')]
        .find((each) => (each.textContent ?? '').startsWith('Houses'))
        ?.querySelector('.oyl-hud__value')?.firstChild?.textContent ?? '';
    const atStart = housesLeft();
    const heard = new Set<string>();
    let settledOn: number | undefined;
    for (let frame = 0; frame < 480; frame += 1) {
      await pump();
      heard.add(region());
      if (settledOn === undefined && housesLeft() !== atStart) settledOn = frame;
      if (
        settledOn !== undefined &&
        frame >= settledOn + 4 &&
        [...heard].some((each) => hazard.test(each))
      ) {
        break;
      }
    }
    // Not vacuous: a house was settled while the case listened.
    expect(atStart).not.toBe('');
    expect(settledOn).toBeDefined();
    const said = [...heard];
    expect(said.some((each) => hazard.test(each))).toBe(true);
    expect(said.filter((each) => /^(Delivered to|Missed)/.test(each))).toEqual([]);
  });
});

describe('a recorded level ride, saved or discarded, leaves the week as it was — #2395, ADR 0065 D-9.3', () => {
  /** A trainer whose `recordGameRide` starts a recording, as #2381's does, and what became of it. */
  function recordingTrainer(ended: string[]): GameTrainerPort {
    let recording: { readonly savable: boolean } | undefined;
    return {
      readTrainer: () => NO_GAME_TRAINER,
      askForControlOnRide: () => Promise.resolve(),
      workoutRescue: () => undefined,
      recordingMayStop: () => false,
      gameRideEnded: () => undefined,
      rideMovingSeconds: () => undefined,
      watchRide: () => () => undefined,
      recordGameRide: () => {
        recording = { savable: true };
        return Promise.resolve(true);
      },
      rideRecording: () => recording,
      saveRideRecording: () => {
        ended.push('saved');
        recording = undefined;
        return Promise.resolve();
      },
      discardRideRecording: () => {
        ended.push('discarded');
        recording = undefined;
        return Promise.resolve(true);
      },
    };
  }

  it.each([
    ['Save ride', 'saved'],
    ['Discard ride', 'discarded'],
  ] as const)(
    'offers Save and Discard, and on %s the week is unchanged',
    async (answer, outcome) => {
      stubSeed(7);
      const ended: string[] = [];
      await openSetup(hrefForGamePlay('delivery', levelRouteId(FIRST.id)), {
        trainer: recordingTrainer(ended),
      });
      await click(rideButton());
      await until(() => mounted?.container.querySelector('.oyl-game--riding') !== null);
      // Until a house is settled, so a round that kept the week would change it.
      const housesLeft = (): string =>
        [...document.querySelectorAll('.oyl-hud__field--delivery')]
          .find((each) => (each.textContent ?? '').startsWith('Houses'))
          ?.querySelector('.oyl-hud__value')?.firstChild?.textContent ?? '';
      const atStart = housesLeft();
      expect(atStart).not.toBe('');
      for (let frame = 0; frame < 480 && housesLeft() === atStart; frame += 1) await pump();
      expect(housesLeft()).not.toBe(atStart);
      await click(
        queryAll<HTMLButtonElement>(mounted?.container ?? document.body, 'button').find((button) =>
          (button.textContent ?? '').startsWith('End ride'),
        ),
      );
      const answers = queryAll<HTMLButtonElement>(document, '[data-oyl-end-ride] button').map(
        (button) => (button.textContent ?? '').trim(),
      );
      expect(answers).toEqual(['Keep riding', 'Save ride', 'Discard ride']);
      await click(endRideAnswer(document, answer));
      // A discard is answered twice, the second time over the owner's warning (#2349).
      if (answer === 'Discard ride') await click(endRideAnswer(document, 'Discard ride'));
      await until(() => ended.length > 0);
      expect(ended).toEqual([outcome]);
      expect(readDeliveryProgress(localStorage)).toEqual(WEEK);
    },
  );
});

describe('a press on a level is always a round — ADR 0065 D-8.1', () => {
  it('rides the level’s round with the chooser’s Delivery switch turned off', async () => {
    await openSetup(hrefForGamePlay('delivery', levelRouteId(FIRST.id)));
    // #2579: the switch is on the whole setup, one press from Delivery's own.
    await click(allRideOptions());
    const toggle = queryAll<HTMLInputElement>(document, 'input[role="switch"]').find((box) =>
      (box.closest('label')?.textContent ?? '').includes(DELIVERY_CHOICE_TEXT.label),
    );
    expect(toggle?.checked).toBe(true);
    await click(toggle);
    expect(toggle?.checked).toBe(false);
    await click(rideButton());
    await until(() => mounted?.container.querySelector('.oyl-game--riding') !== null);
    await pump();
    const houses = [...document.querySelectorAll('.oyl-hud__field--delivery')].find((each) =>
      (each.textContent ?? '').startsWith('Houses'),
    );
    // The level's round, every house still expecting: its own count, not the week's.
    expect(houses?.querySelector('.oyl-hud__value')?.firstChild?.textContent).toBe(
      String(fixtureAs(FIRST.id).round.houses),
    );
  });
});

describe('a level’s houses agree from the picker to the HUD, and its round is not the week’s — #2970', () => {
  /** A Delivery field on the HUD, as `delivery-wiring.test.tsx` reads one: its value and the phrase under it. */
  const hudField = (label: string): { value: string; detail: string } | undefined => {
    const found = [...document.querySelectorAll('.oyl-hud__field--delivery')].find((each) =>
      (each.textContent ?? '').startsWith(label),
    );
    return found === undefined
      ? undefined
      : {
          value: found.querySelector('.oyl-hud__value')?.firstChild?.textContent ?? '',
          detail: (found.querySelector('.oyl-hud__detail')?.textContent ?? '').trim(),
        };
  };

  it('lists Evening Round’s houses as the ones to deliver to and the ones to skip', async () => {
    writeLevelProgress(localStorage, ALL_OPEN);
    await openPicker();
    const evening = SHIPPED_LEVELS.list().find((level) => level.id === 'evening-round');
    expect(evening).toMatchObject({ houses: 10, noDelivery: 3 });
    const card = document.querySelector('[data-level="evening-round"]')?.textContent ?? '';
    expect(card).toContain('10 houses on the round: 7 to deliver to, 3 to skip');
    // A level with none to skip says its houses as before.
    expect(document.querySelector(`[data-level="${FIRST.id}"]`)?.textContent).toContain(
      `${String(FIRST.houses)} houses on the round`,
    );
  });

  it('counts as left on the HUD the houses the setup says to deliver to, with no “Day N of 7” in the setup or under the score', async () => {
    // Level 1 as a level whose round asks for houses that get no parcel, as Evening Round's does.
    const skipping = parseLevelFile(
      {
        ...FIXTURE_JSON,
        id: FIRST.id,
        name: FIRST.name,
        round: { ...fixtureAs(FIRST.id).round, noDeliveryShare: 0.5 },
      },
      FIRST.id,
    );
    const houses = skipping.round.houses;
    const skip = noDeliveryCount(houses, 0.5);
    expect(skip).toBeGreaterThan(0);
    stubSeed(7);
    await openSetup(hrefForGamePlay('delivery', levelRouteId(FIRST.id)), {
      port: { ...port(), loadDeliveryLevel: () => Promise.resolve(skipping) },
    });
    // The setup says the level's round, not the week's day (WEEK is on day 3 here).
    expect(text()).toContain(levelHousesText({ houses, noDelivery: skip }));
    expect(text()).toContain(`${String(houses - skip)} to deliver to, ${String(skip)} to skip`);
    expect(text()).not.toMatch(/Day \d of 7/u);
    // #2579: Delivery's own setup says the level's own counts too, never "up to".
    const own = document.querySelector('[data-setup="delivery"]')?.textContent ?? '';
    expect(own).toContain(`Delivery: ${levelHousesText({ houses, noDelivery: skip })}`);
    expect(own).not.toContain('up to');
    // The card's own course line, on the whole setup, is the level's own counts,
    // agreeing with the setup's (#2970).
    await click(allRideOptions());
    const card = document.querySelector('.oyl-chooser__card')?.textContent ?? '';
    expect(card).toContain(`Delivery: ${levelHousesText({ houses, noDelivery: skip })}`);
    expect(card).not.toContain('up to');
    await click(rideButton());
    await until(() => mounted?.container.querySelector('.oyl-game--riding') !== null);
    await pump();
    // Left on the HUD: the houses the setup said to deliver to.
    expect(hudField('Houses')).toStrictEqual({
      value: String(houses - skip),
      detail: '0\u00a0delivered, 0\u00a0missed',
    });
    // And under the score, no day of the week the level is kept apart from (ADR 0065 D-9.3).
    const score = hudField('Score');
    expect(score?.value).toBe('0');
    expect(score?.detail).toBe('');
    expect(text()).not.toMatch(/Day \d of 7/u);
    // The week itself is as it was.
    expect(readDeliveryProgress(localStorage)).toEqual(WEEK);
  });
});

describe('people on a level’s round — #2969', () => {
  it('asks the scene for verge walkers on every frame of a level’s round (a saved route’s: delivery-wiring.test.tsx)', async () => {
    await openSetup(hrefForGamePlay('delivery', levelRouteId(FIRST.id)));
    await click(rideButton());
    await until(() => mounted?.container.querySelector('.oyl-game--riding') !== null);
    for (let frame = 0; frame < 8; frame += 1) await pump();
    // The round starts once the level's town is planned; every frame from it asks.
    const from = verges.indexOf(true);
    expect(from).toBeGreaterThanOrEqual(0);
    expect(verges.length - from).toBeGreaterThanOrEqual(4);
    expect(verges.slice(from).every((asked) => asked === true)).toBe(true);
  });
});

describe('the weather a level’s round rides in, chosen in the setup — #2578', () => {
  /** The setup's weather radio for `choice`. */
  const weatherRadio = (choice: string): HTMLInputElement | undefined =>
    queryAll<HTMLInputElement>(document, 'input[name="oyl-level-weather"]').find(
      (radio) => radio.value === choice,
    );

  /** Choose `choice` (none: the setup's own), ride level 1 a few frames, and return the round's frames. */
  const rideIn = async (choice: string | undefined): Promise<readonly SceneFrame[]> => {
    stubSeed(7);
    await openSetup(hrefForGamePlay('delivery', levelRouteId(FIRST.id)));
    if (choice !== undefined) await click(weatherRadio(choice));
    await click(rideButton());
    await until(() => mounted?.container.querySelector('.oyl-game--riding') !== null);
    for (let frame = 0; frame < 4; frame += 1) await pump();
    return rendered.filter((frame) => frame.delivery !== undefined);
  };

  it('offers the level’s own, named, chosen, then clear, rain and dusk, each said not to reach the trainer', async () => {
    await openSetup(hrefForGamePlay('delivery', levelRouteId(FIRST.id)));
    const radios = queryAll<HTMLInputElement>(document, 'input[name="oyl-level-weather"]');
    expect(radios.map((radio) => radio.value)).toStrictEqual(['level', 'clear', 'rain', 'dusk']);
    expect(radios.map((radio) => radio.closest('label')?.textContent)).toStrictEqual([
      LEVEL_WEATHER_TEXT.level(fixtureAs(FIRST.id).round),
      'Clear',
      'Rain',
      'Dusk',
    ]);
    expect(LEVEL_WEATHER_TEXT.level(fixtureAs(FIRST.id).round)).toBe('Level’s own: clear');
    expect(weatherRadio('level')?.checked).toBe(true);
    const hint = document.getElementById(
      weatherRadio('rain')?.getAttribute('aria-describedby') ?? '',
    );
    expect(hint?.textContent).toBe(LEVEL_WEATHER_TEXT.hint);
    expect(hint?.textContent).toContain('changes nothing your trainer is sent');
  });

  for (const [choice, sky] of [
    [undefined, { rain: false, dusk: false }],
    ['rain', { rain: true, dusk: false }],
    ['dusk', { rain: false, dusk: true }],
    ['clear', { rain: false, dusk: false }],
  ] as const) {
    it(`draws every frame of the round in ${choice ?? 'the level’s own'} weather`, async () => {
      const frames = await rideIn(choice);
      expect(frames.length).toBeGreaterThan(0);
      for (const frame of frames) expect(frame.delivery?.weather).toStrictEqual(sky);
    });
  }

  it('holds the house markers to the 40 m reveal in the chosen rain, as it does not in the level’s own clear', async () => {
    const clear = await rideIn(undefined);
    mounted?.unmount();
    mounted = undefined;
    rendered.length = 0;
    vi.restoreAllMocks();
    const rain = await rideIn('rain');
    const markers = (frames: readonly SceneFrame[]): number =>
      frames[0]?.delivery?.markers.length ?? Number.NaN;
    // The same seed's round: its houses drawn in clear, the far ones held back in rain.
    expect(markers(clear)).toBeGreaterThan(0);
    expect(markers(rain)).toBeLessThan(markers(clear));
  });
});

describe('a level is refused where it is not a solo round — ADR 0065 D-8.1', () => {
  it('starts no ride from a level’s Ride button while the shell holds a room', async () => {
    await openSetup(hrefForGamePlay('delivery', levelRouteId(FIRST.id)), { roomId: 'room-1' });
    await click(rideButton());
    await pump();
    expect(mounted?.container.querySelector('.oyl-game--riding')).toBeNull();
  });
});

describe('a level rides in the realistic world whatever Settings chose — the owner’s ruling on PR #2378', () => {
  it('rides its round in the realistic world with the standard world chosen, and writes no choice', async () => {
    writeRealisticWorldChoice(localStorage, false);
    const stored = { ...localStorage };
    await openSetup(hrefForGamePlay('delivery', levelRouteId(FIRST.id)));
    await click(rideButton());
    await until(() => mounted?.container.querySelector('.oyl-game--riding') !== null);
    await pump();
    const houses = [...document.querySelectorAll('.oyl-hud__field--delivery')].find((each) =>
      (each.textContent ?? '').startsWith('Houses'),
    );
    // The level's round, every house still expecting.
    expect(houses?.querySelector('.oyl-hud__value')?.firstChild?.textContent).toBe(
      String(fixtureAs(FIRST.id).round.houses),
    );
    // Its world asked for, for this ride.
    expect(realisticAsked).toBe(1);
    // And the rider's choice left as it was: nothing on the device written but what was there.
    expect(readRealisticWorldChoice(localStorage)).toBe(false);
    expect({ ...localStorage }).toStrictEqual(stored);
  });

  for (const realistic of [false, true]) {
    it(`says on the level’s card in the setup what its round holds, ${realistic ? 'in the realistic world' : 'with the standard world chosen'} (review of PR #2378, round 3)`, async () => {
      writeRealisticWorldChoice(localStorage, realistic);
      globalThis.location.hash = hrefForGamePlay('delivery', levelRouteId(FIRST.id));
      mounted = await mount(
        <GameView
          port={port([
            { id: 'saved-0', name: 'First road', profile: northRoute(1_500, () => 0), attempts: 0 },
          ])}
          renderer={() => Promise.resolve(renderer())}
          now={() => nowMs}
          riderMass={kilograms(72)}
        />,
      );
      await until(() => !text().includes('Loading your routes'));
      const houses = fixtureAs(FIRST.id).round.houses;
      // #2579: Delivery's own setup says it first, then the level's card on the
      // whole setup, both in the level's own count (#2970: never "up to").
      expect(document.querySelector('[data-setup="delivery"]')?.textContent).toContain(
        `Delivery: ${String(houses)} houses on the round`,
      );
      await click(allRideOptions());
      const card = (id: string): Element | undefined =>
        [...document.querySelectorAll('.oyl-chooser__card')].find(
          (each) => each.querySelector('input')?.getAttribute('value') === id,
        );
      expect(card(levelRouteId(FIRST.id))?.querySelector('.oyl-chooser__course')?.textContent).toBe(
        `Delivery: ${String(houses)} houses on the round`,
      );
      // A saved route says nothing in the standard world, where it offers no round.
      if (!realistic) {
        expect(card('saved-0')?.querySelector('.oyl-chooser__course')).toBeNull();
      }
    });
  }

  it('lists the levels on the Delivery picker with the standard world chosen, the routes’ notice under them', async () => {
    writeRealisticWorldChoice(localStorage, false);
    // #2363, #2367: every level but the last finished, so every level has a way to choose it.
    writeLevelProgress(localStorage, ALL_OPEN);
    const routes: readonly RidableRoute[] = [
      { id: 'saved-0', name: 'First road', profile: northRoute(1_500, () => 0), attempts: 0 },
    ];
    await openPicker(routes);
    const levels = [...document.querySelectorAll('[data-level]')];
    expect(levels.map((each) => each.querySelector('h3')?.textContent)).toStrictEqual(
      SHIPPED_LEVELS.list().map((level) => level.name),
    );
    for (const level of SHIPPED_LEVELS.list()) {
      expect(link(`${GAME_COURSES_TEXT.choose}: ${level.name}`)).toBeDefined();
    }
    expect(document.querySelector('[data-credit="levels"]')?.textContent).toContain(
      OSM_ATTRIBUTION,
    );
    // The rider's own routes: the notice and the way to Settings, as before, and no route offered.
    expect(text()).toContain(GAME_COURSES_TEXT.deliveryNeedsWorld);
    expect(link(GAME_COURSES_TEXT.changeWorld)).toBeDefined();
    expect(text()).not.toContain('First road');
    expect(readRealisticWorldChoice(localStorage)).toBe(false);
  });

  it('asks for no realistic world on a saved route with the standard world chosen', async () => {
    writeRealisticWorldChoice(localStorage, false);
    globalThis.location.hash = '#/game';
    mounted = await mount(
      <GameView
        port={port([
          { id: 'saved-0', name: 'First road', profile: northRoute(1_500, () => 0), attempts: 0 },
        ])}
        renderer={() => Promise.resolve(renderer())}
        now={() => nowMs}
        riderMass={kilograms(72)}
      />,
    );
    await until(() => !text().includes('Loading your routes'));
    await click(rideButton());
    await until(() => mounted?.container.querySelector('.oyl-game--riding') !== null);
    await pump();
    expect(realisticAsked).toBe(0);
  });
});

describe('a ride on a level carries the OpenStreetMap credit in every world — ADR 0065 D-6.5', () => {
  it('shows it for the whole ride with the standard world chosen', async () => {
    writeRealisticWorldChoice(localStorage, false);
    await openSetup(hrefForGamePlay('delivery', levelRouteId(FIRST.id)));
    await click(rideButton());
    await until(() => mounted?.container.querySelector('.oyl-game--riding') !== null);
    let creditless = 0;
    for (let frame = 0; frame < 40; frame += 1) {
      await pump();
      if (!stageText().includes(OSM_ATTRIBUTION)) creditless += 1;
    }
    expect(stageText()).not.toBe('');
    expect(creditless).toBe(0);
  });
});

describe('a room’s course list never holds a level — ADR 0065 D-8.1', () => {
  const ROOMS: RoomsPort = {
    create: () => Promise.resolve({ kind: 'unreachable' }),
    join: () => Promise.resolve({ kind: 'refused', reason: 'no-such-room' }),
    listPublic: () => Promise.resolve({ kind: 'refused', reason: 'no-public-rooms' }),
    joinPublic: () => Promise.resolve({ kind: 'refused', reason: 'no-such-room' }),
    start: () => Promise.resolve({ kind: 'started' }),
    results: () => Promise.resolve({ kind: 'unreachable' }),
    blockRider: () => Promise.resolve({ kind: 'unreachable' }),
    noticePage: () => undefined,
  };

  it('offers no level to make a room on, with the level’s card in the chooser', async () => {
    await openSetup(hrefForGamePlay('delivery', levelRouteId(FIRST.id)), { rooms: ROOMS });
    expect(rideButton()?.textContent).toContain(FIRST.name);
    // #2579: Delivery's own setup offers no room (a round is solo, DL9); the whole setup does.
    expect(mounted?.container.querySelector('.oyl-rooms__make')).toBeNull();
    await click(allRideOptions());
    const make = mounted?.container.querySelector('.oyl-rooms__make');
    expect(make?.textContent).toContain('Save a route first');
    expect(queryAll(make ?? document.body, 'option')).toHaveLength(0);
  });
});

describe('main.tsx supplies the levels to the game', () => {
  const SOURCE_ROOT = join(HERE, '..', '..', '..');
  const main = stripComments(readFileSync(join(SOURCE_ROOT, 'main.tsx'), 'utf8'));
  const gamePort = main.slice(
    main.indexOf('function buildGamePort('),
    main.indexOf('function buildGameTrainerPort('),
  );

  it('builds the game port with the shipped levels’ list and their one-at-a-time load', () => {
    expect(gamePort).toMatch(
      /listDeliveryLevels: async \(\) => \(await import\('\.\/game\/shipped-levels'\)\)\.SHIPPED_LEVELS\.list\(\)/,
    );
    expect(gamePort).toMatch(
      /loadDeliveryLevel: async \(id: string\) =>\s*\(await import\('\.\/game\/shipped-levels'\)\)\.SHIPPED_LEVELS\.load\(id\)/,
    );
  });
});
