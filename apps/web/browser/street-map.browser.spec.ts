// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ride HUD's street map, laid out and ridden in a real engine — #2290.
 *
 * `street-map.html` renders the real HUD over a dense synthetic corridor, and
 * with `?map=outline` over none — the plan view as it was. jsdom performs no
 * layout, so three of #2290's criteria can only be read here:
 *
 * 1. **The panel keeps its size and position, and moves no ride-time control.**
 *    At each viewport the route panel, the plan view's box and *Pause* and
 *    *End ride* are measured on both pages and must be the same boxes. Holding
 *    them to the control page rather than to numbers is what makes this hold
 *    through every phone give-way rule `theme.css` applies to the plan view:
 *    whatever the rule, the map is under it too.
 *    ⚠️ **Except on a tall upright phone** (412×915), where by the owner's
 *    ruling of 2026-11-06 the map is given more room (`theme.css` §"THE STREET
 *    MAP ON A TALL UPRIGHT PHONE"). There it must be a BIGGER square than the
 *    outline's box, the route panel may only grow downwards, and the controls
 *    are still where they were. At every viewport the plan view keeps 16 px
 *    to the screen's edges, the route panel and the map credit are clear of
 *    the leaning rider (`ride-stage.ts` §`riderBox`), and nothing measured is
 *    off the screen.
 * 2. **It follows the rider**, and the mark is drawn in the middle of the box
 *    at the plan view's size.
 * 3. **Its cost**, as counts a slow runner cannot change: over a minute at
 *    40 km/h in 60 frames a second, the plan view's DOM changes only when the
 *    view moves on its 5 m grid — where the outline it replaces moves its mark
 *    every frame — and then only the sheet's `transform`: what is drawn
 *    changes once per 250 m (#2380). Paced, the map is painted once per new
 *    sheet and not once per move, counted from the engine's own trace
 *    `Paint` events. A paced second of each, map and outline, publishes the
 *    engine's own main-thread times and frame intervals, and asserts none of
 *    them: they are the runner's, a timing gate needs three CI readings before
 *    it may assert anything, and the owner's tablet is what they are for.
 *
 * 4. **The compact route panel — #2385.** With `?route=compact` the route
 *    panel is the map alone as a tile with the gradient printed on it. At
 *    each viewport the compact panel stays inside the full panel's box (so
 *    it covers no road the full one left clear), the tile is the full map's
 *    height, the label is inside the tile, clear of the rider's mark and in
 *    large text, it says what the gradient field says, and no control moves.
 *    Paced, with the gradient swinging so the label changes on nearly every
 *    frame, the map is still painted once per new sheet and not once per
 *    frame (counted as in 3).
 *
 * The screenshots of the route panel at each viewport are attached to the
 * test, for the owner.
 */

import { expect, test, type Browser, type Page } from '@playwright/test';

import { HARNESS_ORIGIN } from '../playwright.config';
import { inside, overlap, riderBox } from './ride-stage';

/** What `street-map-harness.tsx` publishes. Mirrored, as `hud.browser.spec.ts` mirrors its own. */
interface StreetMapRide {
  readonly frames: number;
  readonly mutations: number;
  readonly drawn: number;
  readonly drawnWithin: number;
  readonly views: number;
  readonly regions: number;
  readonly medianRenderMs: number;
  readonly worstRenderMs: number;
  readonly medianFrameMs: number;
  readonly worstFrameMs: number;
  readonly grades: number;
}

declare global {
  interface Window {
    __oylStreetMap?: {
      readonly ready: boolean;
      readonly errors: readonly string[];
      readonly ride?: (
        frames: number,
        metresPerFrame: number,
        paced: boolean,
      ) => Promise<StreetMapRide>;
    };
  }
}

interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** `grows`: the map is given more room than the outline's box there (see the header). */
const VIEWPORTS = [
  { name: 'portrait', width: 390, height: 844, grows: false },
  { name: 'landscape', width: 844, height: 390, grows: false },
  { name: 'a phone on its side, short', width: 736, height: 360, grows: false },
  { name: 'a narrow phone upright', width: 360, height: 800, grows: false },
  { name: 'a tall phone upright', width: 412, height: 915, grows: true },
  { name: 'the middle band', width: 802, height: 600, grows: false },
  { name: 'a landscape tablet', width: 1280, height: 800, grows: false },
] as const;

/** The least clear space between the plan view and each edge of the screen. */
const SCREEN_MARGIN_PIXELS = 16;

/** 40 km/h, one frame of sixty. */
const METRES_PER_FRAME = 40 / 3.6 / 60;

async function open(
  page: Page,
  map: 'street' | 'outline',
  route: 'full' | 'compact' = 'full',
  town: 'north' | 'east' = 'north',
  extra: readonly string[] = [],
): Promise<void> {
  const query = [
    ...(map === 'outline' ? ['map=outline'] : []),
    ...(route === 'compact' ? ['route=compact'] : []),
    ...(town === 'east' ? ['town=east'] : []),
    ...extra,
  ].join('&');
  const response = await page.goto(
    `${HARNESS_ORIGIN}/street-map.html${query === '' ? '' : `?${query}`}`,
  );
  if (response === null || !response.ok()) {
    throw new Error(
      `street-map.html did not load (${String(response?.status())}). Is it named in ` +
        `vite.browser.config.ts's build.rollupOptions.input?`,
    );
  }
  await page.waitForFunction(() => window.__oylStreetMap !== undefined);
  const published = await page.evaluate(() => window.__oylStreetMap);
  if (published === undefined || !published.ready) {
    throw new Error(`the harness did not become ready: ${published?.errors.join('; ') ?? ''}`);
  }
}

/** The boxes the map may not move: the route panel, the plan view's box, and the two controls. */
async function boxes(page: Page): Promise<Record<string, Box | undefined>> {
  return page.evaluate(() => {
    const box = (element: Element | null | undefined) => {
      if (element === null || element === undefined) return undefined;
      const rect = element.getBoundingClientRect();
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    };
    const button = (name: string) =>
      [...document.querySelectorAll('button')].find(
        (each) => (each.textContent ?? '').trim() === name,
      );
    return {
      route: box(document.querySelector('.oyl-hud__route')),
      plan: box(document.querySelector('.oyl-hud__plan-svg')),
      credit: box(document.querySelector('.oyl-hud__attribution')),
      pause: box(button('Pause')),
      end: box(button('End ride')),
      grade: box(document.querySelector('.oyl-hud__tile-grade')),
      mark: box(document.querySelector('.oyl-hud__plan-svg circle')),
    };
  });
}

for (const viewport of VIEWPORTS) {
  test(`#2290 the street map is the plan view's box, and moves nothing — ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await open(page, 'outline');
    // The control page draws the outline and no map: what is compared against.
    expect(await page.locator('.oyl-hud__street-map').count()).toBe(0);
    const before = await boxes(page);

    await open(page, 'street');
    const map = page.locator('.oyl-hud__street-map');
    await expect(map).toHaveCount(1);
    const after = await boxes(page);

    const same = (name: string, side: keyof Box): void => {
      const was = before[name];
      const is = after[name];
      expect(was, `${name} on the control page`).toBeDefined();
      expect(is, `${name} with the street map`).toBeDefined();
      expect(
        Math.abs((is?.[side] ?? 0) - (was?.[side] ?? 0)),
        `${name}.${side}: ${String(was?.[side])} without the map, ${String(is?.[side])} with it`,
      ).toBeLessThanOrEqual(0.5);
    };
    const sides = ['left', 'top', 'width', 'height'] as const;
    // No ride-time control moves, anywhere.
    for (const name of ['pause', 'end'] as const) for (const side of sides) same(name, side);
    if (viewport.grows) {
      // More room for the map, as a bigger square, and the panel grows downwards only.
      const was = before.plan;
      const is = after.plan;
      expect(is?.width ?? 0, 'the map is wider than the outline').toBeGreaterThan(
        (was?.width ?? 0) + 24,
      );
      expect(is?.height ?? 0, 'the map is taller than the outline').toBeGreaterThan(
        (was?.height ?? 0) + 24,
      );
      expect(Math.abs((is?.width ?? 0) - (is?.height ?? 0)), 'a square').toBeLessThanOrEqual(0.5);
      for (const side of ['left', 'top', 'width'] as const) same('route', side);
    } else {
      for (const name of ['route', 'plan'] as const) for (const side of sides) same(name, side);
    }

    // Nothing measured is off the screen, the plan view keeps its margins,
    // and neither the route panel nor the credit is over the leaning rider.
    const stage = { name: viewport.name, width: viewport.width, height: viewport.height };
    const rider = riderBox({ ...stage, unstagedFails: false });
    const edges = (found: Box | undefined) => ({
      left: found?.left ?? 0,
      top: found?.top ?? 0,
      width: found?.width ?? 0,
      height: found?.height ?? 0,
      right: (found?.left ?? 0) + (found?.width ?? 0),
      bottom: (found?.top ?? 0) + (found?.height ?? 0),
    });
    for (const name of ['route', 'plan', 'credit', 'pause', 'end'] as const) {
      expect(after[name], `${name} with the street map`).toBeDefined();
      expect(
        inside(edges(after[name]), { ...stage, unstagedFails: false }),
        `${name} on screen`,
      ).toBe(true);
    }
    for (const name of ['route', 'credit'] as const) {
      expect(
        overlap(edges(after[name]), rider),
        `${name} [${JSON.stringify(after[name])}] over the leaning rider [${JSON.stringify(rider)}]`,
      ).toBe(false);
    }
    const plan = edges(after.plan);
    for (const [side, room] of [
      ['left', plan.left],
      ['top', plan.top],
      ['right', viewport.width - plan.right],
      ['bottom', viewport.height - plan.bottom],
    ] as const) {
      expect(room, `the plan view's ${side} margin`).toBeGreaterThanOrEqual(
        SCREEN_MARGIN_PIXELS - 0.5,
      );
    }

    // The rider's mark, drawn in the middle of the box at the plan view's size.
    const mark = await page.locator('.oyl-hud__street-map circle').boundingBox();
    expect(mark).not.toBeNull();
    expect(mark?.width ?? 0).toBeGreaterThanOrEqual(11);
    const middle = {
      x: plan.left + plan.width / 2,
      y: plan.top + plan.height / 2,
    };
    expect(Math.abs((mark?.x ?? 0) + (mark?.width ?? 0) / 2 - middle.x)).toBeLessThanOrEqual(1);
    expect(Math.abs((mark?.y ?? 0) + (mark?.height ?? 0) / 2 - middle.y)).toBeLessThanOrEqual(1);
    // #2380: the sheet is drawn at #2290's scale, the box's SHORTER side a
    // kilometre — on an upright phone the box is taller than it is wide —
    // and so is the mark over it.
    const scale = await page.evaluate(() => {
      const sheet = document.querySelector('.oyl-hud__street-map-sheet');
      const [, , , tall] = (sheet?.getAttribute('viewBox') ?? '').split(' ').map(Number);
      return { metres: tall ?? 0, pixels: sheet?.getBoundingClientRect().height ?? 0 };
    });
    const pixelsPerMetre = Math.min(plan.width, plan.height) / 1000;
    expect(
      Math.abs(scale.pixels - scale.metres * pixelsPerMetre),
      `the sheet is ${scale.pixels.toFixed(1)} px for ${String(scale.metres)} m in a box ` +
        `${plan.width.toFixed(1)} × ${plan.height.toFixed(1)} px`,
    ).toBeLessThanOrEqual(1);
    // And streets drawn across the box: the map is there, not a blank square.
    const streets = await page
      .locator('.oyl-hud__street-map [data-oyl-street-map="streets"]')
      .boundingBox();
    expect(streets?.width ?? 0).toBeGreaterThanOrEqual(plan.width - 1);
    expect(streets?.height ?? 0).toBeGreaterThanOrEqual(plan.height - 1);

    console.log(
      `#2290 the street map at ${viewport.name} (${String(viewport.width)}×${String(viewport.height)}): ` +
        `${plan.width.toFixed(1)} × ${plan.height.toFixed(1)} px (the outline's ` +
        `${(before.plan?.width ?? 0).toFixed(1)} × ${(before.plan?.height ?? 0).toFixed(1)}), the mark ` +
        `${(mark?.width ?? 0).toFixed(1)} px across` +
        (viewport.height > viewport.width
          ? `; the credit ends ${(rider.top - edges(after.credit).bottom).toFixed(0)} px above ` +
            `the leaning rider's top`
          : ''),
    );
    const panel = page.locator('.oyl-hud__route');
    await testInfo.attach(`route panel, ${viewport.name}`, {
      body: await panel.screenshot(),
      contentType: 'image/png',
    });
  });
}

/** The tile's least width (`theme.css` §"THE COMPACT ROUTE PANEL"): 6 rem. */
const TILE_LEAST_PIXELS = 96;

/**
 * #5027: whether the gradient is drawn beside the map rather than over it: on
 * every phone, which is every viewport here but a tablet's and the middle band.
 */
function besideTheMap(viewport: { readonly width: number; readonly height: number }): boolean {
  return viewport.width < 736 || viewport.height <= 480;
}

/** The recent graph beside the tile, when drawn (`theme.css` §"THE COMPACT ROUTE PANEL"): 12 rem. */
const GRAPH_PIXELS = 192;

/** The gap the panel puts between its children: at most `--oyl-space-sm`. */
const GRAPH_GAP_PIXELS = 8;

/** What a HUD panel adds to what it holds, across: `--oyl-space-sm` and a 1 px border, each side. */
const PANEL_EDGE_PIXELS = 18;

for (const viewport of VIEWPORTS) {
  test(`#2385 the compact route tile stays inside the full panel, and moves nothing — ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await open(page, 'street');
    const full = await boxes(page);
    await open(page, 'street', 'compact');
    await expect(
      page.locator('.oyl-hud__route--compact .oyl-hud__tile .oyl-hud__street-map'),
    ).toHaveCount(1);
    // The full panel's strips are not drawn.
    await expect(page.locator('.oyl-hud__route .oyl-hud__profile-svg')).toHaveCount(0);
    const compact = await boxes(page);
    const edges = (found: Box | undefined, name: string) => {
      expect(found, name).toBeDefined();
      const left = found?.left ?? 0;
      const top = found?.top ?? 0;
      return {
        left,
        top,
        width: found?.width ?? 0,
        height: found?.height ?? 0,
        right: left + (found?.width ?? 0),
        bottom: top + (found?.height ?? 0),
      };
    };
    const within = (
      inner: ReturnType<typeof edges>,
      outer: ReturnType<typeof edges>,
      what: string,
    ) => {
      expect(inner.left, `${what}: left`).toBeGreaterThanOrEqual(outer.left - 0.5);
      expect(inner.top, `${what}: top`).toBeGreaterThanOrEqual(outer.top - 0.5);
      expect(inner.right, `${what}: right`).toBeLessThanOrEqual(outer.right + 0.5);
      expect(inner.bottom, `${what}: bottom`).toBeLessThanOrEqual(outer.bottom + 0.5);
    };
    const fullRoute = edges(full.route, 'the full route panel');
    const route = edges(compact.route, 'the compact route panel');
    const tile = edges(compact.plan, 'the tile');
    const grade = edges(compact.grade, 'the gradient label');
    const mark = edges(compact.mark, 'the rider’s mark');

    // Inside the full panel's box, so it covers no road the full one left clear…
    within(
      route,
      fullRoute,
      `the compact panel ${JSON.stringify(route)} in the full ${JSON.stringify(fullRoute)}`,
    );
    expect(route.width * route.height).toBeLessThan(fullRoute.width * fullRoute.height);
    // A corner tile: the panel is its tile — on a phone with the gradient
    // beside it (#5027) — and the panel's own padding and border (8 px and
    // 1 px each side), and no empty width beside it. The
    // recent graph (#2078) is in the DOM as on a real ride; where the
    // stylesheet hides it the panel is the tile, and where it draws it the
    // panel is the graph's 12 rem wide, never the full panel's width.
    const graph = await page.evaluate(() => {
      const found = document.querySelector('.oyl-hud__route--compact .oyl-hud__recent');
      if (found === null) return undefined;
      const box = found.getBoundingClientRect();
      return { shown: getComputedStyle(found).display !== 'none', height: box.height };
    });
    expect(graph, 'the recent graph is in the compact panel, as on a real ride').toBeDefined();
    const graphWidth = graph?.shown === true ? GRAPH_PIXELS : 0;
    expect(
      route.width -
        Math.max(besideTheMap(viewport) ? grade.right - tile.left : tile.width, graphWidth),
      `the panel is ${route.width.toFixed(1)} px for a ${tile.width.toFixed(1)} px tile ` +
        `(graph ${graph?.shown === true ? 'drawn' : 'hidden'})`,
    ).toBeLessThanOrEqual(PANEL_EDGE_PIXELS + 0.5);
    expect(route.height - tile.height - (graph?.height ?? 0)).toBeLessThanOrEqual(
      PANEL_EDGE_PIXELS + GRAPH_GAP_PIXELS + 0.5,
    );
    // …and no ride-time control moves.
    for (const name of ['pause', 'end'] as const) {
      const was = edges(full[name], name);
      const is = edges(compact[name], name);
      for (const side of ['left', 'top', 'width', 'height'] as const) {
        expect(Math.abs(is[side] - was[side]), `${name}.${side}`).toBeLessThanOrEqual(0.5);
      }
    }
    // The tile is the full map's height, and as wide, but never under 6 rem.
    const fullPlan = edges(full.plan, 'the full map');
    expect(Math.abs(tile.height - fullPlan.height), 'the tile’s height').toBeLessThanOrEqual(0.5);
    expect(
      Math.abs(tile.width - Math.max(tile.height, TILE_LEAST_PIXELS)),
      `the tile is ${tile.width.toFixed(1)} × ${tile.height.toFixed(1)} px`,
    ).toBeLessThanOrEqual(0.5);
    if (besideTheMap(viewport)) {
      // #5027: on a phone the label is beside the tile, over none of the map.
      within(grade, route, `the label ${JSON.stringify(grade)} in ${JSON.stringify(route)}`);
      expect(grade.left, 'the label begins after the map').toBeGreaterThanOrEqual(tile.right);
    } else {
      // The label is on the tile, whole, and clear of the rider's mark under it.
      within(grade, tile, `the label ${JSON.stringify(grade)} on the tile ${JSON.stringify(tile)}`);
      expect(grade.bottom, 'the label ends above the rider’s mark').toBeLessThanOrEqual(mark.top);
    }
    // #5027: ground with no map data reads as the land, not as a black hole.
    expect(
      await page.evaluate(() => {
        const box = document.querySelector('.oyl-hud__street-map');
        const land = document.querySelector('.oyl-hud__street-map-land');
        if (box === null || land === null) return undefined;
        return getComputedStyle(box).backgroundColor === getComputedStyle(land).fill;
      }),
      'the map’s ground is the land’s colour',
    ).toBe(true);
    // The mark is still in the middle of the tile.
    expect(Math.abs(mark.left + mark.width / 2 - (tile.left + tile.width / 2))).toBeLessThanOrEqual(
      1,
    );
    expect(Math.abs(mark.top + mark.height / 2 - (tile.top + tile.height / 2))).toBeLessThanOrEqual(
      1,
    );
    // Large text, so its band's colour is a declared 3:1 pair (#2291), and
    // the same reading the gradient field shows.
    const drawn = await page.evaluate(() => {
      const label = document.querySelector('.oyl-hud__tile-grade');
      const digits = label?.querySelector('.oyl-hud__digits');
      const field = [...document.querySelectorAll('.oyl-hud__field')].find(
        (each) => each.querySelector('dt')?.textContent === 'Gradient',
      );
      return {
        digitsPixels:
          digits === null || digits === undefined
            ? 0
            : parseFloat(getComputedStyle(digits).fontSize),
        weight:
          digits === null || digits === undefined ? 0 : Number(getComputedStyle(digits).fontWeight),
        label: label?.textContent ?? '',
        field: field?.querySelector('dd')?.textContent ?? '',
      };
    });
    expect(drawn.digitsPixels).toBeGreaterThanOrEqual(24);
    expect(drawn.weight).toBeGreaterThanOrEqual(700);
    expect(drawn.field).not.toBe('');
    expect(drawn.label).toBe(`Gradient ${drawn.field}`);
    // On the screen and clear of the leaning rider.
    const stage = { name: viewport.name, width: viewport.width, height: viewport.height };
    expect(inside(route, { ...stage, unstagedFails: false }), 'the compact panel on screen').toBe(
      true,
    );
    expect(overlap(route, riderBox({ ...stage, unstagedFails: false })), 'over the rider').toBe(
      false,
    );

    console.log(
      `#2385 the compact tile at ${viewport.name} (${String(viewport.width)}×${String(viewport.height)}): ` +
        `${tile.width.toFixed(1)} × ${tile.height.toFixed(1)} px, its panel ` +
        `${route.width.toFixed(0)} × ${route.height.toFixed(0)} (the full panel's ` +
        `${fullRoute.width.toFixed(0)} × ${fullRoute.height.toFixed(0)}); the label ` +
        `${grade.width.toFixed(0)} × ${grade.height.toFixed(0)}, ${(mark.top - grade.bottom).toFixed(1)} px ` +
        `above the mark`,
    );
    await testInfo.attach(`compact route panel, ${viewport.name}`, {
      body: await page.locator('.oyl-hud__route').screenshot(),
      contentType: 'image/png',
    });
  });
}

/**
 * #2415 — THE TILE'S GRADIENT FOLLOWS THE RIDER'S TEXT SIZE where the setting
 * applies, a tablet's corners layout (`theme.css` §"#2415"), and on a phone
 * stays the normal size, as Settings says the setting does there. At every
 * viewport above and the upright tablet, at each of the three sizes, with the
 * gradient held at `-19.9`, its widest ordinary value (`theme.css` §"THE HUD'S
 * TEXT SIZE"): the digits are the size the step gives them, and the label is
 * whole on the tile and ends above the rider's mark, as #2385 holds it at the
 * normal size.
 */
const TEXT_SIZE_VIEWPORTS = [
  ...VIEWPORTS,
  { name: 'an upright tablet', width: 800, height: 1280, grows: false },
] as const;

/** The tile's digits at the normal size (`theme.css` §"THE COMPACT ROUTE PANEL"): 1.5 rem. */
const TILE_DIGITS_PIXELS = 24;

/** The primary readings' steps on a tablet (§"THE HUD'S TEXT SIZE"): 4.375 and 5 rem over 3.815. */
const TABLET_TEXT_STEPS = { normal: 1, large: 4.375 / 3.815, 'extra-large': 5 / 3.815 } as const;

/** Where the text size applies: a corners layout 46 rem wide and 47 rem tall or more. */
function textSizeApplies(viewport: { readonly width: number; readonly height: number }): boolean {
  return viewport.width >= 736 && viewport.height >= 752;
}

for (const viewport of TEXT_SIZE_VIEWPORTS) {
  test(`#2415 the tile's gradient follows the text size, and fits the tile — ${viewport.name}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const seen: string[] = [];
    for (const size of ['normal', 'large', 'extra-large'] as const) {
      const query = ['grade=-19.9', ...(size === 'normal' ? [] : [`text=${size}`])];
      await open(page, 'street', 'full', 'north', query);
      const full = (await boxes(page)).route;
      await open(page, 'street', 'compact', 'north', query);
      const route = (await boxes(page)).route;
      if (full === undefined || route === undefined) throw new Error(`no route panel at ${size}`);
      // The panel inside the full panel's box at the same size, so it covers
      // no road the full one leaves clear (#2385), and clear of the rider.
      expect(route.left, `${size}: the panel's left`).toBeGreaterThanOrEqual(full.left - 0.5);
      expect(route.top, `${size}: the panel's top`).toBeGreaterThanOrEqual(full.top - 0.5);
      expect(route.left + route.width, `${size}: the panel's right`).toBeLessThanOrEqual(
        full.left + full.width + 0.5,
      );
      expect(route.top + route.height, `${size}: the panel's bottom`).toBeLessThanOrEqual(
        full.top + full.height + 0.5,
      );
      const panel = {
        ...route,
        right: route.left + route.width,
        bottom: route.top + route.height,
      };
      const stage = { name: viewport.name, width: viewport.width, height: viewport.height };
      expect(overlap(panel, riderBox({ ...stage, unstagedFails: false })), 'over the rider').toBe(
        false,
      );
      const measured = await page.evaluate(() => {
        const box = (element: Element | null | undefined) => {
          if (element === null || element === undefined) return undefined;
          const rect = element.getBoundingClientRect();
          return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
        };
        const label = document.querySelector('.oyl-hud__tile-grade');
        const digits = label?.querySelector('.oyl-hud__digits');
        return {
          text: document.querySelector('.oyl-hud')?.getAttribute('data-oyl-hud-text') ?? '',
          value: label?.getAttribute('data-oyl-tile-grade') ?? '',
          digits:
            digits === null || digits === undefined
              ? 0
              : parseFloat(getComputedStyle(digits).fontSize),
          label: box(label),
          tile: box(document.querySelector('.oyl-hud__plan-svg')),
          mark: box(document.querySelector('.oyl-hud__plan-svg circle')),
        };
      });
      const { label, tile, mark } = measured;
      if (label === undefined || tile === undefined || mark === undefined) {
        throw new Error(`no label, tile or mark at ${size}: ${JSON.stringify(measured)}`);
      }
      seen.push(
        `${size} ${measured.digits.toFixed(1)} px, label ${(label.right - label.left).toFixed(0)} × ` +
          `${(label.bottom - label.top).toFixed(0)} on a ${(tile.right - tile.left).toFixed(0)} × ` +
          `${(tile.bottom - tile.top).toFixed(0)} px tile, ` +
          `${(mark.top - label.bottom).toFixed(1)} px above the mark`,
      );
      // The page drew what was asked: the size, and the widest value.
      expect(measured.text).toBe(size);
      expect(measured.value).toBe('-19.9');
      const step = textSizeApplies(viewport) ? TABLET_TEXT_STEPS[size] : 1;
      expect(measured.digits, `the digits at ${size}`).toBeCloseTo(TILE_DIGITS_PIXELS * step, 1);
      if (besideTheMap(viewport)) {
        // #5027: beside the tile, whole in the panel.
        expect(label.left, `${size}: left`).toBeGreaterThanOrEqual(tile.right);
        expect(label.right, `${size}: right`).toBeLessThanOrEqual(panel.right + 0.5);
        expect(label.bottom, `${size}: bottom`).toBeLessThanOrEqual(panel.bottom + 0.5);
        continue;
      }
      // Whole on the tile, and clear of the rider's mark under it.
      expect(label.left, `${size}: left`).toBeGreaterThanOrEqual(tile.left - 0.5);
      expect(label.top, `${size}: top`).toBeGreaterThanOrEqual(tile.top - 0.5);
      expect(label.right, `${size}: right`).toBeLessThanOrEqual(tile.right + 0.5);
      expect(label.bottom, `${size}: the label ends above the mark`).toBeLessThanOrEqual(mark.top);
    }
    console.log(
      `#2415 the tile's gradient at ${viewport.name} (${String(viewport.width)}×${String(viewport.height)}): ` +
        seen.join('; '),
    );
  });
}

/**
 * The sheet covers the whole box, in the layouts where the box is widest —
 * #2380's review: `stacked` gives the panel the screen's full width at 5 rem
 * tall, 766 px at 800×340 against a 400 px sheet when the reach was ±2.5 km.
 * Measured on the sheet and not on the streets, which only reach as far as
 * the town does; and again after riding, where the rider is off the grid.
 * The north route moves the rider off it only north–south, so the case rides
 * the east route too (#2397): there the rider is up to 125 m east or west of
 * the sheet's middle, which is what `REACH_ACROSS_METRES` is sized for. Every
 * side short at every leg is reported, not only the first.
 *
 * ⚠️ One page for all three, resized, and ridden UNPACED: the sheet's box is
 * read from layout (`getBoundingClientRect` includes the transform), which
 * needs no frame painted. Paced, five legs of 61 m at each viewport took
 * 9.9 s and 37.9 s on the CI runner and ran the browser shard out of time.
 */
const STACKED_VIEWPORTS = [
  { name: 'upright, 600×500', width: 600, height: 500 },
  { name: 'upright, 700×600', width: 700, height: 600 },
  { name: 'short, 800×340', width: 800, height: 340 },
] as const;

test('#2380 #2397 the sheet covers the whole box in the stacked layout', async ({ page }) => {
  const gaps = async () =>
    page.evaluate(() => {
      const box = document.querySelector('.oyl-hud__plan-svg')?.getBoundingClientRect();
      const sheet = document.querySelector('.oyl-hud__street-map-sheet')?.getBoundingClientRect();
      if (box === undefined || sheet === undefined) return undefined;
      return {
        left: box.left - sheet.left,
        right: sheet.right - box.right,
        top: box.top - sheet.top,
        bottom: sheet.bottom - box.bottom,
        box: box.width,
      };
    });
  for (const town of ['north', 'east'] as const) {
    await page.setViewportSize(STACKED_VIEWPORTS[0]);
    await open(page, 'street', 'full', town);
    for (const viewport of STACKED_VIEWPORTS) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      // Five places 63 m apart: 252 m, so across a whole cell of the grid.
      // A ride starts from the harness's start each time, so each leg rides
      // from there to its own place.
      for (let leg = 0; leg < 5; leg += 1) {
        const metres = 1 + 63 * leg;
        await page.evaluate(
          async (frames) => window.__oylStreetMap?.ride?.(frames, 1, false),
          metres,
        );
        const found = await gaps();
        expect(found, 'the box and the sheet are both on the page').toBeDefined();
        for (const side of ['left', 'right', 'top', 'bottom'] as const) {
          expect
            .soft(
              found?.[side] ?? -1,
              `${town} route, ${viewport.name}, ${String(metres)} m on: the sheet's ${side} edge is ` +
                `short of the box by ${String(-(found?.[side] ?? 0))} px (the box is ` +
                `${String(found?.box)} px wide)`,
            )
            .toBeGreaterThanOrEqual(-0.5);
        }
      }
    }
  }
});

/** Ride `frames` frames on a freshly opened page, and read the engine's main-thread times around it. */
async function rideOn(page: Page, map: 'street' | 'outline', frames: number, paced: boolean) {
  await open(page, map);
  const session = await page.context().newCDPSession(page);
  await session.send('Performance.enable');
  const metric = async (): Promise<Record<string, number>> =>
    Object.fromEntries(
      (await session.send('Performance.getMetrics')).metrics.map((each) => [each.name, each.value]),
    );
  const start = await metric();
  const ridden = await page.evaluate(
    async ([count, step, steady]) => window.__oylStreetMap?.ride?.(count, step, steady),
    [frames, METRES_PER_FRAME, paced] as const,
  );
  const end = await metric();
  await session.detach();
  if (ridden === undefined) throw new Error('the harness published no ride');
  const perFrame = (name: string): number =>
    (((end[name] ?? 0) - (start[name] ?? 0)) * 1000) / frames;
  return {
    ridden,
    script: perFrame('ScriptDuration'),
    style: perFrame('RecalcStyleDuration'),
    layout: perFrame('LayoutDuration'),
    task: perFrame('TaskDuration'),
  };
}

test('#2290 #2380 the street map follows the rider, and changes its drawing only once per 250 m', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  // One minute at 40 km/h, sixty frames a second: 667 m.
  const frames = 3600;
  const street = (await rideOn(page, 'street', frames, false)).ridden;
  const outline = (await rideOn(page, 'outline', frames, false)).ridden;
  expect(street.frames).toBe(frames);

  // It follows: the sheet moves once per 5 m step ridden, and no oftener.
  const metres = frames * METRES_PER_FRAME;
  expect(street.views).toBeGreaterThan(metres / 5 - 2);
  expect(street.views).toBeLessThanOrEqual(Math.ceil(metres / 5) + 1);
  // #2380: while the rider is within the margin, nothing drawn changes —
  // no `d`, no `viewBox`, no element — only the sheet's `transform`…
  expect(street.drawnWithin).toBe(0);
  expect(street.mutations - street.drawn).toBeLessThanOrEqual(street.views);
  // …and the sheet is drawn again once per 250 m: 667 m from a grid point
  // is three new sheets, each six paths' `d` and the `viewBox`.
  expect(street.regions).toBeLessThanOrEqual(Math.ceil(metres / 250) + 1);
  expect(street.drawn).toBeLessThanOrEqual(7 * street.regions);
  // The control: crossing the margin does draw it again, so the count above
  // is of a sheet that changes, not of one stuck where the ride began.
  expect(street.regions).toBeGreaterThan(1);
  expect(street.drawn).toBeGreaterThan(0);
  // And the outline it replaces moves its mark on every frame.
  expect(outline.mutations).toBeGreaterThanOrEqual(frames);
  expect(street.mutations).toBeLessThan(outline.mutations / 10);
  console.log(
    `#2290 #2380 a minute at 40 km/h, ${String(frames)} frames: the street map made ` +
      `${String(street.mutations)} DOM records in ${String(street.views)} places, ` +
      `${String(street.drawn)} of them to the drawing, in ${String(street.regions)} sheets; ` +
      `the outline ${String(outline.mutations)} in ${String(outline.views)}`,
  );
});

/** What `devtools.timeline` records for a paint: the node whose layer was painted. */
interface PaintEvent {
  readonly name: string;
  readonly args?: { readonly data?: { readonly nodeName?: string } };
}

/**
 * Ride `frames` paced frames of `metresPerFrame` on a freshly opened page, and
 * count the engine's paints of the street map — #2380. The trace's `Paint`
 * events are the engine's own record of a layer's content being painted
 * again, each naming the node the layer is for: any node of the street map's
 * (`oyl-hud__street-map…`), which is the sheet now and was the whole SVG as
 * #2290 drew it.
 */
async function paintsOn(
  page: Page,
  browser: Browser,
  frames: number,
  metresPerFrame: number,
  route: 'full' | 'compact' = 'full',
  extra: readonly string[] = [],
) {
  await open(page, 'street', route, 'north', extra);
  await browser.startTracing(page, { categories: ['devtools.timeline'] });
  const ridden = await page.evaluate(
    async ([count, step]) => window.__oylStreetMap?.ride?.(count, step, true),
    [frames, metresPerFrame] as const,
  );
  const trace = JSON.parse((await browser.stopTracing()).toString()) as {
    readonly traceEvents: readonly PaintEvent[];
  };
  if (ridden === undefined) throw new Error('the harness published no ride');
  const paints = trace.traceEvents.filter((event) => event.name === 'Paint');
  const map = paints.filter((event) =>
    (event.args?.data?.nodeName ?? '').includes('oyl-hud__street-map'),
  ).length;
  return { ridden, map, all: paints.length };
}

test('#2380 moving the street map does not paint it again: once per 250 m, not once per 5 m', async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  // 300 m in 60 paced frames of 5 m: a move on every frame, and over 250 m,
  // so at least one new sheet. A count of paints, which a slow runner cannot
  // raise; the spec's one, because a traced paced frame is its dearest step.
  const frames = 60;
  const { ridden, map, all } = await paintsOn(page, browser, frames, 5);
  expect(ridden.frames).toBe(frames);
  expect(ridden.views).toBeGreaterThan(frames - 2);
  // The control: the trace does see paints, and the HUD's own on every frame.
  expect(all).toBeGreaterThan(frames);
  // A paint per new sheet, and two to spare; #2290's map was painted on
  // every move, 30 in 30 frames when this was measured against it.
  expect(map).toBeLessThanOrEqual(ridden.regions + 2);
  // And the filter matched: the ride crosses a region's edge, so a new sheet
  // is painted at least once. A count of 0 would be a Chromium that names its
  // paint nodes differently, and the bounds above would pass on nothing.
  expect(map).toBeGreaterThanOrEqual(1);
  expect(map).toBeLessThan(ridden.views / 10);
  console.log(
    `#2380 ${String(frames)} paced frames of 5 m, 1280×800: ${String(ridden.views)} moves, ` +
      `${String(ridden.regions)} sheets, ${String(map)} paints of the street map ` +
      `(${String(all)} paints in all)`,
  );
});

// #2415: and again at extra large, where the label is drawn larger on a
// tablet (`theme.css` §"#2415"): a larger label over the map must not paint
// the map either.
for (const size of ['normal', 'extra-large'] as const) {
  test(
    size === 'normal'
      ? '#2385 the compact tile’s gradient changes without painting the map again'
      : '#2415 the compact tile’s gradient changes without painting the map again, at extra large',
    async ({ page, browser }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      // As above, with the compact tile and a gradient that swings (the harness's
      // note), so the label over the map changes on nearly every frame.
      const frames = 60;
      const { ridden, map, all } = await paintsOn(
        page,
        browser,
        frames,
        5,
        'compact',
        size === 'normal' ? [] : [`text=${size}`],
      );
      expect(ridden.frames).toBe(frames);
      expect(ridden.views).toBeGreaterThan(frames - 2);
      // The label did change, most frames: a count of the label's own writes.
      expect(ridden.grades).toBeGreaterThan(frames / 2);
      expect(all).toBeGreaterThan(frames);
      // And the map is still painted per new sheet, not per change of the label.
      expect(map).toBeLessThanOrEqual(ridden.regions + 2);
      expect(map).toBeGreaterThanOrEqual(1);
      expect(map).toBeLessThan(ridden.grades / 10);
      // Nothing the label changes is in the map's drawing.
      expect(ridden.drawnWithin).toBe(0);
      console.log(
        `#2385 ${String(frames)} paced frames of 5 m with the compact tile, 1280×800, ${size}: ` +
          `${String(ridden.grades)} changes of the gradient on it, ${String(ridden.regions)} sheets, ` +
          `${String(map)} paints of the street map (${String(all)} paints in all)`,
      );
    },
  );
}

/**
 * #2416 — ON THE ROUTE OUTLINE THE LABEL NEVER HIDES THE RIDER'S MARK. With
 * no street map the compact tile draws the route outline (`PlanTrace`), and
 * the mark is wherever the rider is on it. At every viewport above and the
 * upright tablet, the rider is put:
 *
 * - near the north route's end, 38 km of 40, at the top of the box and under
 *   the label's top start corner, where `main` drew the label over it (the
 *   case checks the mark is in the band the label covers at the top, so it
 *   cannot pass by the mark being elsewhere);
 * - either side of the middle, 19.9 and 20.1 km, where the label moves;
 * - 2 km in, at the bottom; and on the east route, along the middle.
 *
 * Each time the label is whole on the tile and over no part of the mark.
 */
const OUTLINE_VIEWPORTS = [
  ...VIEWPORTS,
  { name: 'an upright tablet', width: 800, height: 1280, grows: false },
] as const;

const OUTLINE_PLACES = [
  { name: 'under the label’s corner', at: 38_000, town: 'north', top: true },
  { name: 'just above the middle', at: 20_100, town: 'north', top: false },
  { name: 'just below the middle', at: 19_900, town: 'north', top: false },
  { name: 'at the bottom', at: 2_000, town: 'north', top: false },
  { name: 'on the middle line', at: 20_000, town: 'east', top: false },
] as const;

for (const viewport of OUTLINE_VIEWPORTS) {
  test(`#2416 on the route outline the tile's label never hides the rider's mark — ${viewport.name}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const seen: string[] = [];
    for (const place of OUTLINE_PLACES) {
      await open(page, 'outline', 'compact', place.town, [`at=${String(place.at)}`]);
      const measured = await page.evaluate(() => {
        const box = (element: Element | null | undefined) => {
          if (element === null || element === undefined) return undefined;
          const rect = element.getBoundingClientRect();
          return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
        };
        return {
          outline: document.querySelector('.oyl-hud__tile .oyl-hud__street-map') === null,
          label: box(document.querySelector('.oyl-hud__tile-grade')),
          tile: box(document.querySelector('.oyl-hud__tile .oyl-hud__plan-svg')),
          mark: box(document.querySelector('.oyl-hud__tile [data-testid="oyl-hud-plan-here"]')),
        };
      });
      const { label, tile, mark: disc } = measured;
      if (label === undefined || tile === undefined || disc === undefined) {
        throw new Error(`no label, tile or mark ${place.name}: ${JSON.stringify(measured)}`);
      }
      // The mark with the outer half of its ring (`plan.ts`: a 2-unit stroke
      // of a 100-unit box, which `meet` scales to the tile's height), so a
      // label over the ring alone is a red case too.
      const ring = (tile.bottom - tile.top) / 100;
      const mark = {
        left: disc.left - ring,
        top: disc.top - ring,
        right: disc.right + ring,
        bottom: disc.bottom + ring,
      };
      expect(measured.outline, 'the tile draws the route outline').toBe(true);
      const height = label.bottom - label.top;
      seen.push(
        `${place.name} (${place.town} ${String(place.at)} m): mark at ` +
          `${(mark.top - tile.top).toFixed(1)}–${(mark.bottom - tile.top).toFixed(1)} px down a ` +
          `${(tile.bottom - tile.top).toFixed(0)} px tile, label ${height.toFixed(0)} px at ` +
          `${(label.top - tile.top).toFixed(1)}`,
      );
      if (besideTheMap(viewport)) {
        // #5027: beside the tile, so over no part of the map, the mark included.
        expect(label.left, `${place.name}: left`).toBeGreaterThanOrEqual(tile.right);
        continue;
      }
      // The place is the one named: under the label's corner, the mark is in
      // the band a label at the top of the tile covers.
      if (place.top) {
        expect(mark.top, `${place.name}: the mark is in the label's band`).toBeLessThan(
          tile.top + height,
        );
      }
      // The label is whole on the tile…
      expect(label.left, `${place.name}: left`).toBeGreaterThanOrEqual(tile.left - 0.5);
      expect(label.top, `${place.name}: top`).toBeGreaterThanOrEqual(tile.top - 0.5);
      expect(label.right, `${place.name}: right`).toBeLessThanOrEqual(tile.right + 0.5);
      expect(label.bottom, `${place.name}: bottom`).toBeLessThanOrEqual(tile.bottom + 0.5);
      // …and over no part of the mark.
      const clear =
        label.bottom <= mark.top ||
        label.top >= mark.bottom ||
        label.right <= mark.left ||
        label.left >= mark.right;
      expect(
        clear,
        `${place.name}: the label [${label.left.toFixed(1)},${label.top.toFixed(1)} → ` +
          `${label.right.toFixed(1)},${label.bottom.toFixed(1)}] is over the mark ` +
          `[${mark.left.toFixed(1)},${mark.top.toFixed(1)} → ${mark.right.toFixed(1)},` +
          `${mark.bottom.toFixed(1)}]`,
      ).toBe(true);
    }
    console.log(
      `#2416 the outline tile at ${viewport.name} (${String(viewport.width)}×${String(viewport.height)}): ` +
        seen.join('; '),
    );
  });
}

test('#2290 what a paced ride costs the engine, map and outline — published, not asserted', async ({
  page,
}) => {
  // A second of riding each, one step per animation frame. The numbers are
  // the runner's and are for reading against the owner's tablet; only that
  // the ride completed is asserted (see the header).
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  const frames = 60;
  const outline = await rideOn(page, 'outline', frames, true);
  const street = await rideOn(page, 'street', frames, true);
  expect(street.ridden.frames).toBe(frames);
  expect(outline.ridden.frames).toBe(frames);
  const line = (what: string, reading: typeof street): string =>
    `${what}: per frame, script ${reading.script.toFixed(2)} ms, style ` +
    `${reading.style.toFixed(2)} ms, layout ${reading.layout.toFixed(2)} ms, every ` +
    `main-thread task ${reading.task.toFixed(2)} ms; the HUD's render median ` +
    `${reading.ridden.medianRenderMs.toFixed(2)} ms, worst ${reading.ridden.worstRenderMs.toFixed(2)} ms; ` +
    `frames median ${reading.ridden.medianFrameMs.toFixed(1)} ms, worst ` +
    `${reading.ridden.worstFrameMs.toFixed(1)} ms`;
  console.log('#2290 a paced second at 40 km/h, 1280×800, over the dense synthetic town');
  console.log(`  ${line('outline (control)', outline)}`);
  console.log(`  ${line('street map', street)}`);
});
