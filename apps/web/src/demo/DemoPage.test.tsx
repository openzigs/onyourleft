// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The demo page — #1647: its controls, reduced motion, hidden-means-paused
 * and the refused query, driven through the page with the renderer and the
 * frame clock replaced. Every distance is read off the published snapshot,
 * which is what the demo's browser gate (#1648) reads.
 */

import { Blob as NodeBlob } from 'node:buffer';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  bakeFixtureRouteInto,
  expectedRouteCounts,
  routeFilesIn,
} from '../../browser/demo-route-fixture';
import type { RealisticWorldOutcome } from '../game/realistic-assets';
import { ODBL_LICENCE_URL, ODBL_NOTICE, OSM_ATTRIBUTION } from '../map/basemap';
import { OSM_COPYRIGHT_URL } from '../../tools/demo/route-bundle';
import { SOURCE_CODE_URL } from '../privacy/policy';
import { BAKED_ROUTE_UNAVAILABLE, type ReadDemoFile } from './baked-route';

import { CONTROL_MINIMUM_PIXELS } from '../game/hud/HudCore';
import { activateWithKeyboard, mount, settle, type Mounted } from '../testing/mount';
import { DEMO_LABEL, DemoPage } from './DemoPage';
import { REALISTIC_LOADING } from './realistic-loading';
import { REFERENCE_ASPECT } from '../game/camera';
import type { SceneFrame } from '../game/port';
import { projectThrough } from './camera-tour-testing';
import { SHOWCASE_GROUP, SHOWCASE_VILLAGE_GROUP } from './showcase';
import type { DemoSnapshot } from './stage';
import {
  fakeDrawnDecorations,
  fakeDrawnSeason,
  fakeDrawnWorld,
  fakeRenderer,
  SteppedFrames,
} from './stage-testing';

let mounted: Mounted | undefined;

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  Reflect.deleteProperty(document, 'visibilityState');
});

interface Page {
  readonly frames: SteppedFrames;
  readonly last: () => DemoSnapshot | undefined;
  readonly button: (name: string) => HTMLButtonElement | undefined;
  readonly step: (steps: number) => Promise<void>;
  readonly setInView: (inView: boolean) => void;
  /** The last frame the renderer was handed. */
  readonly drawn: () => SceneFrame | undefined;
}

/** A reader with no files: the synthetic road's cases never ask it for one. */
const NO_FILES: ReadDemoFile = (path) => Promise.reject(new Error(`no ${path}`));

interface PageOptions {
  readonly search?: string;
  readonly reducedMotion?: boolean;
  readonly readFile?: ReadDemoFile;
  /** What the realistic world's load comes to; never, by default. */
  readonly outcome?: Promise<RealisticWorldOutcome>;
  /** #1655: the video render's hook for the closing card. */
  readonly registerClosingCard?: (show: (options: { readonly credit: boolean }) => void) => void;
}

async function page(options: PageOptions = {}): Promise<Page> {
  const frames = new SteppedFrames();
  const { renderer, views } = fakeRenderer(options.outcome ?? new Promise(() => undefined));
  const snapshots: DemoSnapshot[] = [];
  let inViewChange: ((inView: boolean) => void) | undefined;
  mounted = await mount(
    <DemoPage
      search={options.search ?? '?preset=climb'}
      renderer={renderer}
      drawnWorld={fakeDrawnWorld}
      frames={frames}
      reducedMotion={options.reducedMotion ?? false}
      observeInView={(_element, onChange) => {
        inViewChange = onChange;
        return () => {
          inViewChange = undefined;
        };
      }}
      publish={(snapshot) => void snapshots.push(snapshot)}
      readFile={options.readFile ?? NO_FILES}
      drawnSeason={fakeDrawnSeason}
      drawnDecorations={fakeDrawnDecorations}
      registerClosingCard={options.registerClosingCard}
    />,
  );
  await settle();
  const container = mounted.container;
  return {
    frames,
    last: () => snapshots.at(-1),
    button: (name) =>
      [...container.querySelectorAll('button')].find((each) => each.textContent === name),
    step: async (steps) => {
      await act(async () => {
        frames.step(steps);
        await Promise.resolve();
      });
    },
    setInView: (inView) => inViewChange?.(inView),
    drawn: () => views[0]?.rendered.at(-1),
  };
}

/** 60 Hz steps in two seconds of clock. */
const TWO_SECONDS = 120;

/**
 * ⚠️ **Fifteen seconds rather than Vitest's five**, for
 * `showcase-stage.test.ts` §`RIDE_TIMEOUT_MS`'s reason: these cases ride the
 * page for many seconds of clock. Under the nightly coverage run (#1732) the
 * showcase's own tour took 3.8 s to 5.6 s and timed out twice, and the pause
 * case reached 4.8 s. A stop on a hung ride, not a budget; the assertions are
 * unchanged.
 */
const RIDE_TIMEOUT_MS = 15_000;

describe('the demo page — #1647', { timeout: RIDE_TIMEOUT_MS }, () => {
  it('rides the preset its query names', async () => {
    const shown = await page({ search: '?preset=group' });
    await shown.step(60);
    expect(shown.last()).toMatchObject({ preset: 'group', state: 'playing' });
    expect(shown.last()?.distance).toBeGreaterThan(30);
  });

  it('pause holds the distance for 2 s of clock, and play resumes from the same distance', async () => {
    const shown = await page();
    await shown.step(300);
    const pause = shown.button('Pause');
    expect(pause).toBeDefined();
    await activateWithKeyboard(pause as HTMLButtonElement);
    await shown.step(1);
    const held = shown.last()?.distance ?? Number.NaN;
    expect(held).toBeGreaterThan(0);
    expect(shown.last()?.state).toBe('paused');
    await shown.step(TWO_SECONDS);
    expect(shown.last()?.distance).toBe(held);
    const play = shown.button('Play');
    expect(play).toBeDefined();
    await activateWithKeyboard(play as HTMLButtonElement);
    await shown.step(1);
    expect(shown.last()?.distance).toBe(held);
    await shown.step(60);
    expect(shown.last()?.distance).toBeGreaterThan(held);
    expect((shown.last()?.distance ?? 0) - held).toBeLessThan(15);
  });

  it('stop returns to the start line and stays there', async () => {
    const shown = await page();
    await shown.step(120);
    await activateWithKeyboard(shown.button('Stop') as HTMLButtonElement);
    await shown.step(TWO_SECONDS);
    expect(shown.last()).toMatchObject({ state: 'stopped', distance: 0 });
    expect(shown.button('Play')).toBeDefined();
  });

  it('with reduced motion, starts paused on a still frame until Play is pressed', async () => {
    const shown = await page({ reducedMotion: true });
    await shown.step(TWO_SECONDS);
    expect(shown.last()).toMatchObject({ state: 'paused', distance: 0 });
    expect(shown.last()?.framesDrawn).toBe(1);
    expect(shown.button('Pause')).toBeUndefined();
    const play = shown.button('Play');
    expect(play).toBeDefined();
    await activateWithKeyboard(play as HTMLButtonElement);
    await shown.step(60);
    expect(shown.last()?.state).toBe('playing');
    expect(shown.last()?.distance).toBeGreaterThan(0);
  });

  it('runs no frame callback while the page is hidden', async () => {
    const shown = await page();
    await shown.step(30);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    const ran = shown.frames.ran;
    await shown.step(TWO_SECONDS);
    expect(shown.frames.ran).toBe(ran);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    await shown.step(5);
    expect(shown.frames.ran).toBeGreaterThan(ran);
  });

  it('keeps its status region mounted, empty, before there is anything to say', async () => {
    await page();
    const region = mounted?.container.querySelector('[role="status"]');
    expect(region).not.toBeNull();
    expect(region?.textContent).toBe('');
  });

  it.each([
    [true, 'the overhead shot itself, the rider centred'],
    [false, 'half way through the blend into it'],
  ])(
    'with reduced motion %s, half a second into the overhead shot is %s — #1649',
    async (reducedMotion) => {
      const shown = await page({ reducedMotion });
      if (reducedMotion) await activateWithKeyboard(shown.button('Play') as HTMLButtonElement);
      // `camera-tour.ts` §`DEMO_TOURS`: the climb's overhead shot starts at 20 s.
      await act(async () => {
        shown.frames.step(42, 500);
        await Promise.resolve();
      });
      const frame = shown.drawn();
      const rider = frame?.markers[0];
      if (frame === undefined || rider === undefined) throw new Error('nothing drawn');
      const at = projectThrough(
        frame.camera,
        { x: rider.x, y: rider.y + 1, z: rider.z },
        REFERENCE_ASPECT,
      );
      const offCentre = Math.abs(at.x) + Math.abs(at.y);
      if (reducedMotion) expect(offCentre).toBeLessThan(1e-6);
      else expect(offCentre).toBeGreaterThan(0.02);
    },
  );

  it('runs no frame callback when the page loads in a hidden tab', async () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    const shown = await page();
    await shown.step(TWO_SECONDS);
    expect(shown.frames.ran).toBe(0);
  });

  it('runs no frame callback while the canvas is out of view', async () => {
    const shown = await page();
    await shown.step(30);
    shown.setInView(false);
    const ran = shown.frames.ran;
    await shown.step(TWO_SECONDS);
    expect(shown.frames.ran).toBe(ran);
    shown.setInView(true);
    await shown.step(5);
    expect(shown.frames.ran).toBeGreaterThan(ran);
  });

  it('sizes its controls as the ride HUD sizes its own', async () => {
    const shown = await page();
    for (const name of ['Pause', 'Stop']) {
      const button = shown.button(name);
      expect(button?.type).toBe('button');
      expect(button?.style.minWidth).toBe(`${CONTROL_MINIMUM_PIXELS}px`);
      expect(button?.style.minHeight).toBe(`${CONTROL_MINIMUM_PIXELS}px`);
    }
  });

  it.each([
    ['an unknown parameter', '?preset=climb&speed=2', 'This demo has no setting called “speed”.'],
    [
      'an unknown preset',
      '?preset=sprnt',
      'This demo’s preset is one of climb, sprint, group, hill, not “sprnt”.',
    ],
  ])('refuses %s, visibly, and rides nothing', async (_what, search, message) => {
    const shown = await page({ search });
    await shown.step(10);
    const shownText = [...document.querySelectorAll('main > p')].map((each) => each.textContent);
    expect(shownText).toContain(message);
    expect(document.querySelector('canvas')).toBeNull();
    expect(shown.last()).toBeUndefined();
    expect(shown.frames.requested).toBe(0);
  });
});

describe('the demo page as an embed — #1654', { timeout: RIDE_TIMEOUT_MS }, () => {
  const statusText = (): string | null | undefined =>
    mounted?.container.querySelector('[role="status"]:not([data-oyl-announcer])')?.textContent;

  it.each<[string, RealisticWorldOutcome, string]>([
    ['loads', { loaded: true }, ''],
    [
      'cannot load',
      { loaded: false, offline: false, detail: 'refused' },
      'The realistic world could not be loaded',
    ],
  ])(
    'says the realistic world is loading until it %s, and then not',
    async (_what, outcome, after) => {
      let arrive: (outcome: RealisticWorldOutcome) => void = () => undefined;
      const shown = await page({
        outcome: new Promise((resolve) => {
          arrive = resolve;
        }),
      });
      await shown.step(30);
      expect(statusText()).toBe(REALISTIC_LOADING);
      expect(shown.last()?.realisticLoading).toBe(true);
      await act(async () => {
        arrive(outcome);
        await Promise.resolve();
      });
      await shown.step(1);
      expect(shown.last()?.realisticLoading).toBe(false);
      expect(statusText()).not.toContain(REALISTIC_LOADING);
      expect(statusText()?.startsWith(after)).toBe(true);
    },
  );

  it('with ?autoplay=0, starts paused on a still frame until Play is pressed', async () => {
    const shown = await page({ search: '?preset=climb&autoplay=0' });
    await shown.step(TWO_SECONDS);
    expect(shown.last()).toMatchObject({ state: 'paused', distance: 0 });
    expect(shown.last()?.framesDrawn).toBe(1);
    expect(shown.button('Pause')).toBeUndefined();
    await activateWithKeyboard(shown.button('Play') as HTMLButtonElement);
    await shown.step(60);
    expect(shown.last()?.state).toBe('playing');
    expect(shown.last()?.distance).toBeGreaterThan(0);
  });

  /** The HUD's buttons, by name, in document order. */
  const buttonNames = (): (string | undefined)[] =>
    [...(mounted?.container.querySelectorAll('.oyl-hud__actions button') ?? [])].map((each) =>
      each.textContent?.trim(),
    );

  it.each([
    ['?preset=climb', ['Pause', 'Stop']],
    ['?preset=climb&controls=1', ['Pause', 'Stop']],
    ['?preset=climb&controls=0', ['Pause']],
  ])('%j plays, and offers the HUD’s %j — #1654', async (search, names) => {
    const shown = await page({ search });
    await shown.step(60);
    expect(shown.last()?.state).toBe('playing');
    expect(shown.last()?.distance).toBeGreaterThan(0);
    expect(buttonNames()).toEqual(names);
    // The readings are the HUD's either way.
    expect(mounted?.container.querySelector('.oyl-hud__fields--primary')).not.toBeNull();
  });

  it('with ?controls=0, Pause pauses and Play plays again (WCAG 2.2 SC 2.2.2, owner 2026-10-30)', async () => {
    const shown = await page({ search: '?preset=climb&controls=0' });
    await shown.step(60);
    await activateWithKeyboard(shown.button('Pause') as HTMLButtonElement);
    await shown.step(10);
    expect(shown.last()?.state).toBe('paused');
    const held = shown.last()?.distance;
    await shown.step(60);
    expect(shown.last()?.distance).toBe(held);
    expect(buttonNames()).toEqual(['Play']);
    await activateWithKeyboard(shown.button('Play') as HTMLButtonElement);
    await shown.step(60);
    expect(shown.last()?.state).toBe('playing');
    expect(buttonNames()).toEqual(['Pause']);
  });

  it.each([
    ['&autoplay=0', false],
    ['', true],
  ])(
    'with ?controls=0 and a still start (%j, reduced motion %s), offers Play and no Stop',
    async (extra, reducedMotion) => {
      const shown = await page({ search: `?preset=climb&controls=0${extra}`, reducedMotion });
      await shown.step(10);
      expect(shown.last()?.state).toBe('paused');
      expect(buttonNames()).toEqual(['Play']);
      await activateWithKeyboard(shown.button('Play') as HTMLButtonElement);
      await shown.step(60);
      expect(shown.last()?.state).toBe('playing');
      expect(buttonNames()).toEqual(['Pause']);
    },
  );

  it.each([
    ['', 'km/h'],
    ['&units=imperial', 'mph'],
  ])('with %j, the HUD reads its speed in %s', async (extra, unit) => {
    const shown = await page({ search: `?preset=climb${extra}` });
    await shown.step(60);
    const units = [...(mounted?.container.querySelectorAll('.oyl-hud__unit') ?? [])].map((each) =>
      each.textContent?.trim(),
    );
    expect(units).toContain(unit);
    expect(units).not.toContain(unit === 'mph' ? 'km/h' : 'mph');
  });
});

describe('the demo page on a baked route — #1652', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'oyl-demo-page-'));
  let files: Map<string, Uint8Array<ArrayBuffer>>;
  let bundlePath = '';

  // `corridor.ts` gzips and gunzips through `Blob.stream`, which a browser's
  // `Blob` has and jsdom's lacks: Node's own, for the bake and the page's
  // loader, as the browser gate (`shell-demo.browser.spec.ts`) has a real one.
  beforeAll(async () => {
    vi.stubGlobal('Blob', NodeBlob);
    bundlePath = `./routes/${(await bakeFixtureRouteInto(scratch)).file}`;
    files = routeFilesIn(scratch);
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    rmSync(scratch, { recursive: true, force: true });
  });

  const served =
    (overrides: ReadonlyMap<string, Uint8Array<ArrayBuffer>> = new Map()): ReadDemoFile =>
    (path) => {
      const bytes = overrides.get(path) ?? files.get(path);
      return bytes === undefined ? Promise.reject(new Error(path)) : Promise.resolve(bytes);
    };

  /** Settle until `done`, the loader's digest and gunzip taking a few turns. */
  async function until(done: () => boolean): Promise<void> {
    for (let turn = 0; turn < 50 && !done(); turn += 1) await settle();
    expect(done()).toBe(true);
  }

  const credit = (): string | null | undefined =>
    mounted?.container.querySelector('.oyl-hud__attribution')?.textContent;
  const status = (): string | null | undefined =>
    mounted?.container.querySelector('[role="status"]:not([data-oyl-announcer])')?.textContent;

  it('rides the route, reports its corridor’s counts, and credits OpenStreetMap', async () => {
    const shown = await page({ search: '?preset=climb&route=fixture', readFile: served() });
    await until(() => shown.last()?.mapData !== undefined);
    await shown.step(10);
    expect(shown.last()?.mapData).toEqual({ route: 'fixture', counts: expectedRouteCounts() });
    expect(shown.last()?.mappedBuildings).toBeGreaterThan(0);
    expect(credit()).toBe(OSM_ATTRIBUTION);
  });

  it('keeps the credit for the whole run when the world drawn is the stylised one', async () => {
    const shown = await page({
      search: '?preset=climb&route=fixture',
      readFile: served(),
      outcome: Promise.resolve({ loaded: false, offline: false, detail: 'refused' }),
    });
    await until(() => shown.last()?.mapData !== undefined);
    await shown.step(10);
    expect(shown.last()?.world).toBe('stylised');
    expect(credit()).toBe(OSM_ATTRIBUTION);
  });

  it('offers the ODbL notice, the licence and the file from a keyboard-reachable “Map data”', async () => {
    const shown = await page({ search: '?preset=climb&route=fixture', readFile: served() });
    await until(() => shown.last()?.mapData !== undefined);
    const summary = [...document.querySelectorAll('summary')].find(
      (each) => each.textContent === 'Map data',
    );
    if (summary === undefined) throw new Error('no “Map data” disclosure');
    const details = summary.parentElement as HTMLDetailsElement;
    expect(details.open).toBe(false);
    await activateWithKeyboard(summary);
    expect(details.open).toBe(true);
    expect(details.textContent).toContain(
      'Contains information from OpenStreetMap, which is made available here under the Open Database License (ODbL).',
    );
    const links = [...details.querySelectorAll('a')].map((each) => each.getAttribute('href'));
    expect(links).toEqual([
      OSM_COPYRIGHT_URL,
      ODBL_LICENCE_URL,
      ODBL_LICENCE_URL,
      bundlePath,
      './routes/LICENCE-ODbL.txt',
    ]);
  });

  it('on the synthetic road shows no credit and no “Map data”: nothing is owed', async () => {
    const shown = await page({ search: '?preset=climb' });
    await shown.step(10);
    expect(shown.last()?.mapData).toBeUndefined();
    expect(credit()).toBeUndefined();
    expect(document.querySelector('summary')).toBeNull();
    expect(mounted?.container.textContent).not.toMatch(/OpenStreetMap/);
  });

  it('rides the synthetic road on a truncated file, and says so — never a crash', async () => {
    const whole = files.get(bundlePath) as Uint8Array<ArrayBuffer>;
    const shown = await page({
      search: '?preset=climb&route=fixture',
      readFile: served(new Map([[bundlePath, whole.slice(0, whole.length >> 1)]])),
      // Loaded, so the status line holds the route's sentence alone (#1654's
      // loading line is gone by then).
      outcome: Promise.resolve({ loaded: true }),
    });
    await until(() => shown.last() !== undefined);
    await shown.step(60);
    expect(shown.last()).toMatchObject({
      mapData: undefined,
      mappedBuildings: 0,
      state: 'playing',
    });
    expect(shown.last()?.distance).toBeGreaterThan(0);
    expect(status()).toBe(BAKED_ROUTE_UNAVAILABLE);
    expect(credit()).toBeUndefined();
    expect(document.querySelector('summary')).toBeNull();
  });

  it.each([
    ['?preset=climb&route=fixture&render', false, true],
    ['?preset=climb&render', true, true],
    ['?preset=climb&render', false, false],
  ])(
    '%j, told the video drew map data %s, shows the closing card with the credit: %s — #1655, ADR 0056 D-8.3, #3074',
    async (search, drewMapData, credited) => {
      let show: ((options: { readonly credit: boolean }) => void) | undefined;
      const shown = await page({
        search,
        readFile: served(),
        registerClosingCard: (given) => {
          show = given;
        },
      });
      await until(() => shown.last() !== undefined);
      await shown.step(1);
      expect(document.querySelector('.oyl-demo__closing-card')).toBeNull();
      expect(show).toBeDefined();
      await act(async () => {
        show?.({ credit: drewMapData });
        await Promise.resolve();
      });
      const card = document.querySelector('.oyl-demo__closing-card');
      expect(card?.getAttribute('role')).toBe('note');
      // The credit when this page drew map data, or the render says an earlier
      // scene did (a tour's last scene may ride its own road); the project's
      // address always (#3074).
      expect([...(card?.querySelectorAll('p') ?? [])].map((each) => each.textContent)).toEqual([
        ...(credited
          ? [
              OSM_ATTRIBUTION,
              ODBL_NOTICE,
              `OpenStreetMap: ${OSM_COPYRIGHT_URL}`,
              `Open Database License: ${ODBL_LICENCE_URL}`,
            ]
          : []),
        `On Your Left: ${SOURCE_CODE_URL}`,
      ]);
    },
  );

  it.each([
    ['?captions=youtube&scene=opening&route=fixture&render', true],
    ['?captions=youtube&scene=opening&render', false],
  ])('%j draws the map-data caption only with map data: %s — #3074', async (search, drawn) => {
    const shown = await page({ search, readFile: served() });
    await until(() => shown.last() !== undefined);
    // 250 ms steps: the first frame is ride time 0, so 45 steps is 11 s,
    // the middle of the opening's map-data caption (8 s for 7 s).
    await act(async () => {
      shown.frames.step(45, 250);
      await Promise.resolve();
    });
    const card = document.querySelector('.oyl-demo__caption-card');
    if (!drawn) {
      expect(card).toBeNull();
      return;
    }
    expect(card?.textContent).toBe('Ride your own routes as a 3D world, built from OpenStreetMap');
  });
});

describe('the demo page under the video render — #1655', { timeout: RIDE_TIMEOUT_MS }, () => {
  it('is the label and the stage alone: no heading, status line or source offer', async () => {
    const shown = await page({ search: '?preset=sprint&render' });
    await shown.step(10);
    expect(shown.last()?.state).toBe('playing');
    const main = mounted?.container.querySelector('main');
    expect(main?.querySelector('h1')).toBeNull();
    expect(main?.querySelector('footer')).toBeNull();
    expect(main?.querySelectorAll('[role="status"]:not([data-oyl-announcer])')).toHaveLength(0);
    expect(main?.querySelector('.oyl-demo__label')?.textContent).toBe(DEMO_LABEL);
    expect(main?.querySelector('.oyl-hud')).not.toBeNull();
  });

  it('control: without ?render the page has all three', async () => {
    await page({ search: '?preset=sprint' });
    const main = mounted?.container.querySelector('main');
    expect(main?.querySelector('h1')?.textContent).toBe('On Your Left');
    expect(main?.querySelector('footer')).not.toBeNull();
    expect(main?.querySelectorAll('[role="status"]:not([data-oyl-announcer])')).toHaveLength(1);
  });
});

describe('the demo page’s showcase — #1653', { timeout: RIDE_TIMEOUT_MS }, () => {
  const caption = (): HTMLElement | null =>
    document.querySelector<HTMLElement>('.oyl-demo__caption');

  it('captions its moments in a polite status region in the HUD’s tokens, mounted before it has text', async () => {
    const shown = await page({ search: '?showcase', outcome: Promise.resolve({ loaded: true }) });
    expect(caption()?.getAttribute('role')).toBe('status');
    expect(caption()?.getAttribute('aria-live')).toBeNull();
    expect(caption()?.textContent).toBe('');
    expect(caption()?.style.background).toBe('var(--oyl-color-hud-surface)');
    expect(caption()?.style.color).toBe('var(--oyl-color-hud-ink)');
    await act(async () => {
      shown.frames.step(2, 1000);
      await Promise.resolve();
    });
    expect(shown.last()?.preset).toBe('group');
    expect(caption()?.textContent).toBe('The stylised world');
    expect(shown.last()?.showcase?.caption).toBe('The stylised world');
    await act(async () => {
      shown.frames.step(5, 1000);
      await Promise.resolve();
    });
    expect(caption()?.textContent).toBe('');
  });

  it('shoots the showcase with its own tour: overhead at 55 s, where the group’s tour is behind', async () => {
    const centred = async (search: string): Promise<number> => {
      const shown = await page({ search });
      await act(async () => {
        shown.frames.step(110, 500);
        await Promise.resolve();
      });
      const frame = shown.drawn();
      const rider = frame?.markers[0];
      if (frame === undefined || rider === undefined) throw new Error('nothing drawn');
      const at = projectThrough(
        frame.camera,
        { x: rider.x, y: rider.y + 1, z: rider.z },
        REFERENCE_ASPECT,
      );
      mounted?.unmount();
      mounted = undefined;
      return Math.abs(at.x) + Math.abs(at.y);
    };
    // `showcase.ts`: overhead from 50 s; `camera-tour.ts` §`DEMO_TOURS.group`: behind from 45 s.
    expect(await centred('?showcase')).toBeLessThan(1e-6);
    expect(await centred('?preset=group')).toBeGreaterThan(0.02);
  });

  it('rides the season on the village stretch: the view’s decorations are published, and the HUD is the drawn ride’s', async () => {
    const shown = await page({ search: '?showcase' });
    /** The HUD's *To go*, in kilometres, and what the drawn road has left. */
    const toGo = (): string | null | undefined =>
      [...document.querySelectorAll('.oyl-hud dt')].find((each) => each.textContent === 'To go')
        ?.nextElementSibling?.textContent;
    const left = (sections: readonly { readonly lengthMetres: number }[]): string =>
      `${((sections.reduce((sum, each) => sum + each.lengthMetres, 0) - (shown.last()?.distance ?? 0)) / 1000).toFixed(2)} km`;
    await act(async () => {
      shown.frames.step(66, 500);
      await Promise.resolve();
    });
    expect(shown.last()?.showcase).toMatchObject({ stretch: 'route', decorations: 0 });
    expect(toGo()).toBe(left(SHOWCASE_GROUP.route));
    await act(async () => {
      shown.frames.step(4, 500);
      await Promise.resolve();
    });
    expect(shown.last()?.showcase).toMatchObject({ stretch: 'village', holiday: 'halloween' });
    expect(shown.last()?.showcase?.decorations).toBeGreaterThan(0);
    expect(toGo()).toBe(left(SHOWCASE_VILLAGE_GROUP.route));
  });

  it('has no caption region, and runs no timeline, without ?showcase', async () => {
    const shown = await page({ search: '?preset=group' });
    await shown.step(10);
    expect(caption()).toBeNull();
    expect(shown.last()?.showcase).toBeUndefined();
    expect(shown.last()?.skipped).toEqual([]);
  });
});

describe('the demo page’s captions — #3074', { timeout: RIDE_TIMEOUT_MS }, () => {
  const card = (): HTMLElement | null =>
    document.querySelector<HTMLElement>('.oyl-demo__caption-card');

  /** Step the page 250 ms at a time; the first frame drawn is ride time 0. */
  async function stepQuarters(shown: Page, quarters: number): Promise<void> {
    await act(async () => {
      shown.frames.step(quarters, 250);
      await Promise.resolve();
    });
  }

  it('fades a lower third in and out over the scene’s ride time, and draws nothing outside it', async () => {
    // The hill scene: one caption at 4 s for 7 s, half-second fades.
    const shown = await page({ search: '?captions=youtube&scene=hill&render' });
    expect(shown.last()?.preset).toBe('hill');
    await stepQuarters(shown, 16); // 3.75 s
    expect(card()).toBeNull();
    await stepQuarters(shown, 2); // 4.25 s: half way in
    expect(card()?.textContent).toBe(
      'Controls your smart trainer over Bluetooth: feel every climb',
    );
    expect(card()?.classList.contains('oyl-demo__caption-card--lower-third')).toBe(true);
    expect(card()?.style.opacity).toBe('0.5');
    await stepQuarters(shown, 13); // 7.5 s: whole
    expect(card()?.style.opacity).toBe('1');
    await stepQuarters(shown, 13); // 10.75 s: half way out
    expect(card()?.style.opacity).toBe('0.5');
    await stepQuarters(shown, 1); // 11 s: gone
    expect(card()).toBeNull();
  });

  it('draws the opening title in the middle of the stage, on the HUD’s backing', async () => {
    const shown = await page({ search: '?captions=youtube&scene=opening&render' });
    await stepQuarters(shown, 13); // 3 s
    const title = card();
    expect(title?.textContent).toBe('On Your Left — free, open-source indoor and outdoor cycling');
    expect(title?.classList.contains('oyl-demo__caption-card--title')).toBe(true);
    expect(title?.style.background).toBe('var(--oyl-color-hud-surface)');
    expect(title?.style.top).toBe('40%');
  });

  it('cuts rather than fades for a visitor who asked for reduced motion', async () => {
    const shown = await page({
      search: '?captions=youtube&scene=hill',
      reducedMotion: true,
    });
    await act(async () => {
      shown.button('Play')?.click();
      await Promise.resolve();
    });
    await stepQuarters(shown, 18); // 4.25 s
    expect(card()?.style.opacity).toBe('1');
  });

  it('control: a preset with no captions asked for draws none', async () => {
    const shown = await page({ search: '?preset=hill&render' });
    await stepQuarters(shown, 30);
    expect(card()).toBeNull();
  });
});

describe('the demo page links the three-minute video — #3225', () => {
  const VIDEO = 'https://www.youtube.com/watch?v=EaewA53xX7c';
  const links = (): HTMLAnchorElement[] =>
    [...(mounted?.container.querySelectorAll<HTMLAnchorElement>('a[href]') ?? [])].filter((each) =>
      each.href.includes('youtube'),
    );

  it('shows one plain link to the video, which says it opens YouTube', async () => {
    await page({ search: '?preset=sprint' });
    expect(links()).toHaveLength(1);
    const [link] = links();
    expect(link?.getAttribute('href')).toBe(VIDEO);
    expect(link?.textContent).toBe('Watch the three-minute demo on YouTube');
    // A navigation, never an embed: the page's own policy would refuse a frame.
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toContain('noreferrer');
  });

  it('is a link only: no frame, no media element, and YouTube named nowhere but in that link', async () => {
    await page({ search: '?preset=sprint' });
    const container = mounted?.container;
    expect(container?.querySelector('iframe, embed, object, video, img')).toBeNull();
    for (const link of links()) link.remove();
    expect(container?.innerHTML ?? '').not.toMatch(/youtube|ytimg/i);
  });

  it('keeps the link when the stage is paused for reduced motion', async () => {
    await page({ search: '?preset=sprint', reducedMotion: true });
    expect(links()).toHaveLength(1);
  });

  it('control: the video render, which is the video itself, does not link it', async () => {
    await page({ search: '?preset=sprint&render' });
    expect(links()).toHaveLength(0);
  });
});
