// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A list beside its detail — #670, measured in the pinned Chromium.
 *
 * Every `list-detail` route of `shell/routes.ts` §`ALL_ROUTES` — taken from
 * the table, never listed here (#142's rule) — is opened in `reflow.html`
 * (the real `AppShell` over `testing/populated-shell.tsx`'s fixtures) with
 * the fixture's item selected, and laid out:
 *
 * - **Two panes** on the owner's tablet in landscape — 1280×800 with the #439
 *   insets applied to the engine (`insets.ts`), the shell's own geometry —
 *   and at 1280×720: the list's right edge left of the detail's left edge,
 *   both inside the viewport, and the two together spanning at least
 *   {@link MINIMUM_SPAN_SHARE} of the width the rail leaves.
 * - **One pane** upright (800×1280), on a phone (390×844) and at WCAG 2.2 SC
 *   1.4.10's 320×256: the chosen item alone, no sideways scroll either way,
 *   and choosing an item then pressing the browser's back returns to the list
 *   with that item focused.
 * - **The URL round-trips**: a FRESH page opened at a selection shows that
 *   item, and at an id the device does not hold says "not found".
 * - **Each primary action's place** is published at all four viewports #670
 *   names, with its margin to the fold, on arrival AND with the item selected;
 *   see {@link PRIMARY_ON_ARRIVAL} and {@link PRIMARY_WHEN_SELECTED} for which
 *   are required above it and why the rest cannot be.
 * - **Rotating** from two panes to one with focus on a list link moves focus
 *   to the chosen item's heading rather than dropping it to `<body>`.
 * - **At two panes each pane scrolls on its own** (#723): the wheel over one
 *   moves neither the page nor the other, choosing an item low in a long list
 *   with Enter leaves `window.scrollY` where it was and lands focus — ring
 *   included — visibly inside the detail pane, and every pane lies between
 *   the header and the bottom inset at the top of the page and at its
 *   furthest scroll. `?panes=page` puts the layout before #723 back as that
 *   block's control. A primary a pane clips is not on screen, so since #723
 *   a primary's margin is to its pane's bottom where that is above the fold.
 *
 * ## The control
 *
 * `reflow.html?layout=prose` switches the same routes of the real table back
 * to `prose` before anything renders — the reading measure #670 replaced —
 * and the width assertion must then FAIL on every one of them. Without it a
 * span computed from the wrong element, or a viewport the rail was never
 * subtracted from, would pass.
 *
 * ## What it does NOT prove
 *
 * Nothing about a real tablet's fonts or its rotation — the owner's device
 * check, which is why the pull request says `Refs`.
 */

import { expect, test, type Page } from '@playwright/test';

import { BAND_TOKENS, paletteColours, THEMES } from '../src/design/tokens';
import {
  ALL_ROUTES,
  hrefFor,
  hrefForSelection,
  routeById,
  type RouteDefinition,
} from '../src/shell/routes';
import { BUILT_IN_CATEGORIES, LENGTH_CHOICES } from '../src/workouts/built-in';

import {
  applyInsets,
  NO_INSETS,
  PIXEL_TABLET_LANDSCAPE_INSETS,
  PIXEL_TABLET_PORTRAIT_INSETS_ASSUMED,
  resolvedInsets,
  type Insets,
} from './insets';
import { NIGHTLY } from './nightly';
import type { ReflowMeasurement } from './reflow-harness';

/** `rideview.browser.spec.ts` §`FOLD_MARGIN_PIXELS`, for its reason (#439). */
const FOLD_MARGIN_PIXELS = 50;

/** #670's second criterion: the two panes use at least this much of what the rail leaves. */
const MINIMUM_SPAN_SHARE = 0.8;

interface Viewport {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly insets: Insets;
}

const TABLET_IN_THE_SHELL: Viewport = {
  name: 'tablet in the shell 1280×800, insets 36/32',
  width: 1280,
  height: 800,
  insets: PIXEL_TABLET_LANDSCAPE_INSETS,
};
const SHORT_LANDSCAPE: Viewport = {
  name: '1280×720',
  width: 1280,
  height: 720,
  insets: NO_INSETS,
};
const TABLET_UPRIGHT: Viewport = {
  name: 'tablet upright 800×1280, insets 36/32 (assumed)',
  width: 800,
  height: 1280,
  insets: PIXEL_TABLET_PORTRAIT_INSETS_ASSUMED,
};
const PHONE: Viewport = { name: 'phone 390×844', width: 390, height: 844, insets: NO_INSETS };
const REFLOW: Viewport = { name: 'SC 1.4.10 320×256', width: 320, height: 256, insets: NO_INSETS };

const TWO_PANES = [TABLET_IN_THE_SHELL, SHORT_LANDSCAPE] as const;
const ONE_PANE = [TABLET_UPRIGHT, PHONE, REFLOW] as const;

const LIST_DETAIL = ALL_ROUTES.filter((route) => route.layout === 'list-detail');

/**
 * Where each route's one primary is REQUIRED to be on screen on arrival, with
 * nothing chosen, clearing the fold by the viewport's margin (#439's 50 px on
 * the tablet, where the insets are the shell's). Everywhere else its place is
 * published and not held, and the reason is here — measured on #670's branch:
 *
 * - **Activities** everywhere but 320×256, where the header, the page's title
 *   and summary and the pane's heading already fill the 256 px (it starts at
 *   y ≈ 426).
 * - **Routes** on the tablet both ways up. On a phone the one pane puts the
 *   list first — the ways into importing and drawing a route, then the saved
 *   routes — and the import's button ends a form with a file box, a tick box
 *   and a paragraph on closing a loop: about 1,260 px down against a 781 px
 *   fold. The phone's FIRST control is the list's *Import a route*, which
 *   moves focus to that form (`shell/ListDetail.tsx` §`CreateLink`).
 * - **Workouts** on the tablet both ways up, since #670 put the workout, its
 *   name and *Save workout* ahead of the block form (below it, the button was
 *   72 px under the landscape fold). On a phone, after the one-pane list —
 *   headed since #670's review by *Build a workout*, which moves focus to the
 *   builder — it was above the fold by too little to hold: re-taken for
 *   #982, whose 48 px card drawings moved it down 32 px, it ended 45.9 px
 *   above the fold in this Chromium on a Mac (77.9 before) and 21.1 px on
 *   the CI runner (53.1 before, run 36881810211; after, run 36887027370).
 *   ⚠️ **Held on a phone since #1087**: the figures above had gone stale —
 *   on `main` before #1087 it ended 84 px above the fold on DejaVu Sans, the
 *   runner's face (84.0 on CI, run 37168523170) — and #1087 put the name and
 *   *Save workout* ahead of the builder's "This workout" heading and block
 *   list: 173 px. With no blocks this hold passes either way round; what
 *   fails without #1087 is `controls-first.browser.spec.ts` §"#1050, #1087",
 *   with blocks.
 */
const PRIMARY_ON_ARRIVAL: Readonly<Record<string, readonly string[]>> = {
  activities: [TABLET_IN_THE_SHELL.name, TABLET_UPRIGHT.name, PHONE.name],
  routes: [TABLET_IN_THE_SHELL.name, TABLET_UPRIGHT.name],
  workouts: [TABLET_IN_THE_SHELL.name, TABLET_UPRIGHT.name, PHONE.name],
};

/**
 * Where every primary on screen is REQUIRED to clear the fold WITH THE
 * FIXTURE'S ITEM SELECTED — #670's review (N1), which found this state never
 * measured and *Save workout* 48 px from the tablet's fold, *Import route*
 * 413 px under it. Since then a chosen item has the detail pane to itself:
 * the form that was under it is reached from the head of the list, where the
 * list's *Import a route* / *Build a workout* is the pane's one primary
 * (`shell/ListDetail.tsx` §`CreateLink`).
 *
 * Held at the two-pane tablet, where the insets are the shell's, for all
 * three. On one pane the list is hidden with an item chosen, so Routes has
 * NO primary on screen: the item's own actions — download,
 * change, delete — are all secondary (#668), and the way back to the
 * form is the one-pane back link to the list. That is published as "no
 * primary on screen", not held. ⚠️ **So is Activities on one pane since
 * #1439**, and a reviewer who remembers it held upright and on a phone is
 * reading the old file: the chosen ride's pane was a summary whose primary was
 * *Open ride details*, and it is the ride's page now, whose controls are
 * toggles and secondaries. ⚠️ **Workouts has a primary on one pane since
 * #3667**, the chosen workout's *Ride it*, so it is held upright and on a
 * phone too.
 */
const PRIMARY_WHEN_SELECTED: Readonly<Record<string, readonly string[]>> = {
  activities: [TABLET_IN_THE_SHELL.name],
  routes: [TABLET_IN_THE_SHELL.name],
  workouts: [TABLET_IN_THE_SHELL.name, TABLET_UPRIGHT.name, PHONE.name],
};

async function open(page: Page, viewport: Viewport, query = 'data=populated'): Promise<void> {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await applyInsets(page, viewport.insets);
  const response = await page.goto(`/reflow.html?${query}`);
  expect(
    response?.status(),
    'reflow.html did not load — is it named in vite.browser.config.ts build.rollupOptions.input?',
  ).toBe(200);
  await page.waitForFunction(() => window.__oylReflow !== undefined);
  expect(await page.evaluate(() => window.__oylReflow?.errors)).toEqual([]);
  expect(await page.evaluate(() => window.__oylReflow?.ready)).toBe(true);
  // The insets must be the ones the page resolved, or this measured nothing.
  expect(await resolvedInsets(page)).toEqual(viewport.insets);
}

async function selectionOf(page: Page, route: RouteDefinition): Promise<string> {
  const id = await page.evaluate((routeId) => window.__oylReflow?.selections[routeId], route.id);
  if (id === undefined) {
    throw new Error(`${route.id}: list-detail and the harness names no item to select`);
  }
  return id;
}

async function visit(page: Page, route: RouteDefinition, hash: string): Promise<ReflowMeasurement> {
  const seen = await page.evaluate(async (target) => window.__oylReflow?.visit(target), hash);
  if (seen === undefined) {
    throw new Error('the reflow harness published no measurement');
  }
  expect(seen.h1, `${route.id} did not render its own page`).toBe(route.title);
  expect(seen.settledWithinPatience, `${route.id} did not settle`).toBe(true);
  expect(seen.errors, `${route.id} raised an error`).toEqual([]);
  return seen;
}

/** Everything wrong with a two-pane layout, as sentences. Empty is a pass. */
function twoPaneFaults(route: RouteDefinition, seen: ReflowMeasurement): string[] {
  const panes = seen.listDetail;
  if (panes === null) {
    return [`${route.id}: no list–detail layout on the page`];
  }
  const { list, detail } = panes;
  if (list === null || detail === null) {
    return [`${route.id}: ${list === null ? 'the list' : 'the detail'} pane is not on screen`];
  }
  const faults: string[] = [];
  if (!(list.right < detail.left)) {
    faults.push(
      `${route.id}: the list ends at x = ${list.right.toFixed(0)} and the detail starts at ` +
        `${detail.left.toFixed(0)} — not side by side`,
    );
  }
  for (const [name, box] of [
    ['list', list],
    ['detail', detail],
  ] as const) {
    if (box.left < 0 || box.right > seen.viewport.width) {
      faults.push(
        `${route.id}: the ${name} pane runs ${box.left.toFixed(0)}–${box.right.toFixed(0)}, ` +
          `outside the ${String(seen.viewport.width)} px viewport`,
      );
    }
  }
  const available = seen.viewport.width - seen.railRight;
  const span = detail.right - list.left;
  if (span < MINIMUM_SPAN_SHARE * available) {
    faults.push(
      `${route.id}: the panes span ${span.toFixed(0)} px of the ${available.toFixed(0)} the rail ` +
        `leaves (${((100 * span) / available).toFixed(1)} %), under ` +
        `${String(MINIMUM_SPAN_SHARE * 100)} %`,
    );
  }
  return faults;
}

/** One line per primary on the page: its place and its margin to the fold. */
function primaryLines(
  route: RouteDefinition,
  viewport: Viewport,
  seen: ReflowMeasurement,
): string[] {
  if (seen.primaries.length === 0) {
    return [`${route.id} @ ${viewport.name}: no primary on screen`];
  }
  return seen.primaries.map(
    (primary) =>
      `${route.id} @ ${viewport.name}: “${primary.text}” (${primary.pane ?? 'no'} pane) ` +
      `y ${primary.top.toFixed(0)}–${primary.bottom.toFixed(0)}, fold ${seen.fold.toFixed(0)}` +
      (primary.clipBottom === null ? '' : `, pane ends ${primary.clipBottom.toFixed(0)}`) +
      `, margin ${(seenLine(seen, primary) - primary.bottom).toFixed(0)} px`,
  );
}

/**
 * The line a primary must clear: the fold, or — since #723, where a pane at
 * two panes scrolls on its own and clips what is below it — the bottom of its
 * pane, whichever is higher.
 */
function seenLine(
  seen: ReflowMeasurement,
  primary: ReflowMeasurement['primaries'][number],
): number {
  return Math.min(seen.fold, primary.clipBottom ?? Number.POSITIVE_INFINITY);
}

test.describe('#670 — two panes on a landscape tablet', () => {
  for (const viewport of TWO_PANES) {
    test(`side by side at ${viewport.name}, on every list–detail route`, async ({ page }) => {
      expect(LIST_DETAIL.length, 'no list–detail route in the table').toBeGreaterThan(0);
      await open(page, viewport);
      const faults: string[] = [];
      const lines: string[] = [];
      for (const route of LIST_DETAIL) {
        for (const hash of [
          hrefFor(route),
          hrefForSelection(route, await selectionOf(page, route)),
        ]) {
          const seen = await visit(page, route, hash);
          expect(seen.listDetail?.panes, `${route.id}: panes decided`).toBe('2');
          expect(seen.documentOverflow, `${route.id}: scrolls sideways`).toBeLessThanOrEqual(0);
          faults.push(...twoPaneFaults(route, seen));
          const { list, detail } = seen.listDetail ?? {};
          lines.push(
            `${hash}: list ${list?.left.toFixed(0) ?? '?'}–${list?.right.toFixed(0) ?? '?'}, ` +
              `detail ${detail?.left.toFixed(0) ?? '?'}–${detail?.right.toFixed(0) ?? '?'}, ` +
              `rail ${seen.railRight.toFixed(0)}`,
          );
        }
      }
      console.log(`[#670] ${viewport.name}\n  ${lines.join('\n  ')}`);
      expect(faults).toEqual([]);
    });

    test(`the control — switched back to prose, the width assertion fails at ${viewport.name}`, async ({
      page,
    }) => {
      await open(page, viewport, 'data=populated&layout=prose');
      for (const route of LIST_DETAIL) {
        const seen = await visit(
          page,
          route,
          hrefForSelection(route, await selectionOf(page, route)),
        );
        expect(seen.mainLayout, `${route.id}: the control did not reach the table`).toBe(
          'oyl-main--prose',
        );
        const faults = twoPaneFaults(route, seen);
        console.log(`[#670] control ${route.id} @ ${viewport.name}: ${faults.join('; ')}`);
        expect(
          faults.some((fault) => fault.includes('the panes span')),
          `${route.id}: the prose measure passed the width assertion`,
        ).toBe(true);
      }
    });
  }
});

/**
 * The two panes' headings are level — #730.
 *
 * At two panes `ListDetail.tsx` puts the pane skip link before the list's
 * `<h2>`, so the heading was not `:first-child` and kept `h2`'s 40 px top
 * margin: the list's heading sat 40 px below the detail's on every list–detail
 * route. `theme.css` §`.oyl-pane-skip + h2` takes the margin away. The control
 * puts the 40 px back on that one rule and requires the headings apart again.
 */
async function paneHeadingTops(
  page: Page,
): Promise<{ readonly list: number | null; readonly detail: number | null }> {
  return page.evaluate(() => {
    // The first heading DRAWN: Instance keeps every section mounted and
    // `hidden` but the chosen one (#3650), and a hidden heading has no box.
    const top = (pane: string): number | null =>
      [...document.querySelectorAll(`[data-oyl-pane="${pane}"]:not([hidden]) :is(h2, h3)`)]
        .find((heading) => heading.closest('[hidden]') === null)
        ?.getBoundingClientRect().top ?? null;
    return { list: top('list'), detail: top('detail') };
  });
}

test.describe('#730 — the two panes’ headings are level', () => {
  for (const control of [false, true]) {
    test(
      control
        ? 'the control — with the 40 px gap back, they are not'
        : 'at two panes, on every list–detail route',
      async ({ page }) => {
        await open(page, TABLET_IN_THE_SHELL);
        if (control) {
          await page.addStyleTag({
            // #1013: a list heading with an ⓘ is its wrapper's, so the gap goes
            // back on both forms of the rule.
            content:
              '.oyl-pane-skip + h2, .oyl-pane-skip + .oyl-section-head ' +
              '{ margin-top: var(--oyl-space-xl) !important; }',
          });
        }
        const lines: string[] = [];
        let measured = 0;
        for (const route of LIST_DETAIL) {
          for (const hash of [
            hrefFor(route),
            hrefForSelection(route, await selectionOf(page, route)),
          ]) {
            const seen = await visit(page, route, hash);
            expect(seen.listDetail?.panes, `${route.id}: panes decided`).toBe('2');
            const tops = await paneHeadingTops(page);
            lines.push(
              `${hash}: list heading ${tops.list?.toFixed(0) ?? '—'}, ` +
                `detail heading ${tops.detail?.toFixed(0) ?? '—'}`,
            );
            expect(tops.list, `${hash}: the list pane has no heading`).not.toBeNull();
            if (tops.list === null || tops.detail === null) continue;
            measured += 1;
            const apart = Math.abs(tops.list - tops.detail);
            if (control) {
              expect(apart, `${hash}: the control left the headings level`).toBeGreaterThan(30);
            } else {
              expect(
                apart,
                `${hash}: the list's heading and the detail's are not level`,
              ).toBeLessThanOrEqual(1);
            }
          }
        }
        console.log(`[#730]${control ? ' control' : ''}\n  ${lines.join('\n  ')}`);
        expect(measured, 'no route had a heading in both panes').toBeGreaterThan(0);
      },
    );
  }
});

test.describe('#670 — one pane below 840 px', () => {
  for (const viewport of ONE_PANE) {
    test(`one pane, no sideways scroll, and back returns to the item at ${viewport.name}`, async ({
      page,
    }) => {
      await open(page, viewport);
      for (const route of LIST_DETAIL) {
        const listed = await visit(page, route, hrefFor(route));
        expect(listed.listDetail?.panes, `${route.id}: panes decided`).toBe('1');
        expect(listed.documentOverflow, `${route.id}: scrolls sideways`).toBeLessThanOrEqual(0);

        const id = await selectionOf(page, route);
        const item = page.locator(`[data-oyl-pane="list"] a[data-oyl-select="${id}"]`);
        await item.focus();
        // #738: the ELEMENT focus left, marked, so that coming back can be
        // held to it rather than to a link of the same name drawn again.
        await item.evaluate((link) => {
          (link as HTMLElement & { oylLeftFrom?: true }).oylLeftFrom = true;
        });
        await page.keyboard.press('Enter');
        await expect(page.locator('#oyl-selected-heading')).toBeFocused();
        expect(page.url()).toContain(hrefForSelection(route, id));
        const chosen = await page.evaluate(() => ({
          list: document.querySelector<HTMLElement>('[data-oyl-pane="list"]')?.hidden,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }));
        expect(chosen.list, `${route.id}: the list is still on screen beside the item`).toBe(true);
        expect(
          chosen.overflow,
          `${route.id}: the chosen item scrolls sideways`,
        ).toBeLessThanOrEqual(0);

        await page.goBack();
        await expect(item, `${route.id}: back did not return focus to the item`).toBeFocused();
        // ⚠️ #738: and to the SAME element. On CI (run 36412215912) focus came
        // back to the Activities list at 800×1280 and was then lost: hidden,
        // the list measured a width of nothing, became cards, and was drawn
        // as a table again AFTER focus had returned to a card — so the link
        // that had focus was removed. Since #1041 the library is cards at
        // every width and measures nothing, so there is no second layout to
        // redraw it as; this is the corroboration in a real engine that
        // nothing else redraws it either.
        // ⚠️ It reads the expando at ONE moment, so a redraw that lands after
        // this `evaluate` still passes (#758).
        expect(
          await item.evaluate(
            (link) => (link as HTMLElement & { oylLeftFrom?: true }).oylLeftFrom === true,
          ),
          `${route.id}: the list was drawn again, so focus returned to a new link`,
        ).toBe(true);
        expect(page.url()).toContain(hrefFor(route));
      }
    });
  }
});

/**
 * #1512: the same walk with Android's back, pressed the way `MainActivity.java`
 * presses it — the page's `__oylAndroidBack`, handed the WebView's
 * `canGoBack()` — rather than the browser's own button. `?shell=android` is
 * the shell inside Android with no ride on (`reflow-harness.tsx`).
 */
async function androidBack(page: Page, canGoBack: boolean): Promise<unknown> {
  return page.evaluate((can) => {
    const handler = (window as unknown as Record<string, unknown>)['__oylAndroidBack'];
    return typeof handler === 'function' ? (handler as (c: boolean) => unknown)(can) : 'absent';
  }, canGoBack);
}

/**
 * #3667 — a saved workout's *Ride it*: the detail pane's one primary, 48 px
 * tall (the owner's ruling for a control that starts the way to a ride), and
 * on the first screen without scrolling, which is why it stands before the
 * profile and the blocks table. The control puts it after them, where *Export*
 * is, and it must then be off the phone's first screen.
 */
test.describe('#3667 — a saved workout’s Ride it is on the first screen', () => {
  const RIDE_IT = '.oyl-selected a[href*="workout=saved-"]';
  for (const viewport of [TABLET_IN_THE_SHELL, PHONE]) {
    test(`at ${viewport.name}, 48 px tall and the pane’s one primary`, async ({ page }) => {
      await open(page, viewport);
      const workouts = routeById('workouts');
      const seen = await visit(
        page,
        workouts,
        hrefForSelection(workouts, await selectionOf(page, workouts)),
      );
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      const inDetail = seen.primaries.filter((primary) => primary.pane === 'detail');
      expect(inDetail.map((primary) => primary.text)).toHaveLength(1);
      expect(inDetail[0]?.text).toMatch(/^Ride it/u);
      const box = await page.locator(RIDE_IT).boundingBox();
      if (box === null) throw new Error('Ride it is not laid out');
      expect(box.height).toBeGreaterThanOrEqual(48);
      const line = seenLine(seen, inDetail[0] as ReflowMeasurement['primaries'][number]);
      console.log(
        `[#3667] ${viewport.name}: Ride it ends at y ${(box.y + box.height).toFixed(0)}, ` +
          `${(line - box.y - box.height).toFixed(0)} px above the fold`,
      );
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(line);
    });
  }

  /**
   * #4663: the names as the browser computes them, which is what a screen
   * reader says. Read here because jsdom has no layout: the space Chromium put
   * before the colon came from the hidden part being positioned.
   */
  test('Ride it, Export and Delete are read with no space before the colon', async ({ page }) => {
    const workouts = routeById('workouts');
    await open(page, PHONE);
    await visit(page, workouts, hrefForSelection(workouts, await selectionOf(page, workouts)));
    const name = await page.locator('main .oyl-workout-lead h2').textContent();
    const detail = page.locator('.oyl-selected');
    for (const [role, action] of [
      ['link', 'Ride it'],
      ['button', 'Export'],
      ['button', 'Delete'],
    ] as const) {
      await expect(
        detail.getByRole(role, { name: `${action}: ${name ?? ''}`, exact: true }),
      ).toHaveCount(1);
    }
  });

  /**
   * #4663: an address that names no saved workout, on a phone with nothing
   * paired. The warning began at y 830 of 844, under the tab bar, so a rider
   * was told nothing. The control is the Ride screen with no workout in its
   * address, which says no such thing.
   */
  test('a workout that is not found is said on the phone’s first screen, with nothing paired', async ({
    page,
  }) => {
    const ride = routeById('ride');
    await open(page, PHONE, 'data=empty');
    const warning = page.getByText('That workout was not found among your saved workouts.');
    await visit(page, ride, hrefFor(ride));
    await expect(warning).toHaveCount(0);

    const seen = await visit(page, ride, `${hrefFor(ride)}?workout=saved-gone`);
    await expect(warning).toHaveCount(1);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    const box = await warning.boundingBox();
    if (box === null) throw new Error('the warning is not laid out');
    console.log(
      `[#4663] 390x844: the warning is y ${box.y.toFixed(0)} to ${(box.y + box.height).toFixed(0)}, ` +
        `the first screen ends at ${seen.fold.toFixed(0)}`,
    );
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(seen.fold);
  });

  for (const viewport of [TABLET_IN_THE_SHELL, PHONE]) {
    test(`at ${viewport.name} a long name with no space in it stays clear of the button`, async ({
      page,
    }) => {
      const workouts = routeById('workouts');
      await open(page, viewport);
      await visit(page, workouts, hrefForSelection(workouts, await selectionOf(page, workouts)));
      const read = await page.evaluate(() => {
        const lead = document.querySelector('main .oyl-workout-lead');
        const name = lead?.querySelector('h2');
        if (!(name instanceof HTMLElement)) return undefined;
        name.textContent = 'Overunders'.repeat(12);
        return {
          spill: name.scrollWidth - name.clientWidth,
          page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      expect(read).toEqual({ spill: 0, page: 0 });
    });
  }

  test(`the control — after the blocks table it is off the first screen at ${PHONE.name}`, async ({
    page,
  }) => {
    await open(page, PHONE);
    const workouts = routeById('workouts');
    const seen = await visit(
      page,
      workouts,
      hrefForSelection(workouts, await selectionOf(page, workouts)),
    );
    await page.evaluate((selector) => {
      const row = document.querySelector(selector)?.parentElement;
      document.querySelector('.oyl-workout-actions')?.before(row as Node);
    }, RIDE_IT);
    const box = await page.locator(RIDE_IT).boundingBox();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThan(seen.fold);
  });
});

test.describe('#1512 — Android back, on one pane', () => {
  test(`back from a selected item returns to the list with it focused, at ${TABLET_UPRIGHT.name}`, async ({
    page,
  }) => {
    await open(page, TABLET_UPRIGHT, 'data=populated&shell=android');
    for (const route of LIST_DETAIL) {
      await visit(page, route, hrefFor(route));
      const id = await selectionOf(page, route);
      const item = page.locator(`[data-oyl-pane="list"] a[data-oyl-select="${id}"]`);
      await item.focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#oyl-selected-heading')).toBeFocused();

      expect(await androidBack(page, true), `${route.id}: back left the app`).toBe(true);
      await expect(item, `${route.id}: back did not return focus to the item`).toBeFocused();
      expect(page.url()).toContain(hrefFor(route));
    }
    await visit(page, routeById('home'), hrefFor(routeById('home')));
    expect(await androidBack(page, true), 'Home is the top level: back leaves').toBe(false);
  });

  test('the control — a browser page installs no Android back', async ({ page }) => {
    await open(page, TABLET_UPRIGHT);
    expect(await androidBack(page, true)).toBe('absent');
  });
});

test.describe('#670 — a selection in the URL', () => {
  for (const route of LIST_DETAIL) {
    test(`${route.id}: a fresh page at a selection shows it, and an unknown id says so`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 800 });
      const id = await (async () => {
        await page.goto('/reflow.html?data=populated');
        await page.waitForFunction(() => window.__oylReflow?.ready === true);
        return selectionOf(page, route);
      })();

      for (const [hash, expected] of [
        [hrefForSelection(route, id), undefined],
        [hrefForSelection(route, 'no-such-item'), /not found$/],
      ] as const) {
        await page.goto('about:blank');
        await page.goto(`/reflow.html?data=populated${hash}`);
        await page.waitForFunction(() => window.__oylReflow?.ready === true);
        const heading = page.locator('[data-oyl-pane="detail"] #oyl-selected-heading');
        await expect(heading).toBeVisible();
        expect(new URL(page.url()).hash).toBe(hash);
        if (expected === undefined) {
          await expect(
            page.locator(`[aria-current="true"][data-oyl-select="${id}"]`),
          ).toBeVisible();
          await expect(heading).not.toHaveText(/not found$/);
        } else {
          await expect(heading).toHaveText(expected);
        }
      }
    });
  }

  test('rotating with an item chosen keeps it chosen', async ({ page }) => {
    await open(page, TABLET_IN_THE_SHELL);
    for (const route of LIST_DETAIL) {
      const hash = hrefForSelection(route, await selectionOf(page, route));
      await page.setViewportSize({ width: 1280, height: 800 });
      const wide = await visit(page, route, hash);
      expect(wide.listDetail?.panes).toBe('2');
      const title = await page.locator('#oyl-selected-heading').textContent();
      // Focus on a list link, which the rotation is about to hide (N4).
      await page.locator('[data-oyl-pane="list"] a[data-oyl-select]').first().focus();
      await page.setViewportSize({ width: 800, height: 1280 });
      await expect(page.locator('[data-oyl-panes]')).toHaveAttribute('data-oyl-panes', '1');
      await expect(page.locator('[data-oyl-pane="detail"] #oyl-selected-heading')).toHaveText(
        title ?? '',
      );
      await expect(
        page.locator('[data-oyl-pane="detail"] #oyl-selected-heading'),
        `${route.id}: focus did not follow the chosen item when the list was hidden`,
      ).toBeFocused();
      expect(new URL(page.url()).hash).toBe(hash);
    }
  });
});

test.describe('#670 — each primary action’s place, published', () => {
  for (const viewport of [TABLET_IN_THE_SHELL, TABLET_UPRIGHT, PHONE, REFLOW]) {
    test(`at ${viewport.name}, on arrival and with an item selected`, async ({ page }) => {
      await open(page, viewport);
      const margin = viewport.insets === NO_INSETS ? 0 : FOLD_MARGIN_PIXELS;
      const lines: string[] = [];
      const faults: string[] = [];
      for (const route of LIST_DETAIL) {
        const arrival = await visit(page, route, hrefFor(route));
        lines.push(...primaryLines(route, viewport, arrival).map((line) => `${line} [arrival]`));
        if ((PRIMARY_ON_ARRIVAL[route.id] ?? []).includes(viewport.name)) {
          const first = arrival.primaries[0];
          if (first === undefined || seenLine(arrival, first) - first.bottom <= margin) {
            faults.push(
              `${route.id} @ ${viewport.name}: its primary must clear the fold by more than ` +
                `${String(margin)} px — ${primaryLines(route, viewport, arrival).join('; ')}`,
            );
          }
        }

        const selected = await visit(
          page,
          route,
          hrefForSelection(route, await selectionOf(page, route)),
        );
        lines.push(...primaryLines(route, viewport, selected).map((line) => `${line} [selected]`));
        if ((PRIMARY_WHEN_SELECTED[route.id] ?? []).includes(viewport.name)) {
          if (selected.primaries.length === 0) {
            faults.push(`${route.id} @ ${viewport.name}, selected: no primary on screen`);
          }
          for (const primary of selected.primaries) {
            if (seenLine(selected, primary) - primary.bottom <= margin) {
              faults.push(
                `${route.id} @ ${viewport.name}, selected: “${primary.text}” must clear the fold ` +
                  `by more than ${String(margin)} px — ` +
                  primaryLines(route, viewport, selected).join('; '),
              );
            }
          }
        }
      }
      console.log(`[#670] primaries @ ${viewport.name}\n  ${lines.join('\n  ')}`);
      expect(faults).toEqual([]);
    });
  }
});

/**
 * #723 — at two panes, the list and the detail scroll ON THEIR OWN.
 *
 * Measured with real input: the wheel over a pane, and Enter on a list link.
 * Choosing an item low in the list must not move the page (`window.scrollY`),
 * and scrolling one pane must not move the other. Every pane's top must be
 * below the header and the status bar's band, and its bottom above the bottom
 * inset — the margins are published.
 *
 * The control is `reflow.html?panes=page`, the layout #723 replaced, over the
 * same routes: the wheel over the list must then scroll the page, and
 * choosing a low item must move it.
 */

/** What a pane is doing, read off the live page. */
interface PaneState {
  readonly top: number;
  readonly bottom: number;
  readonly scrollTop: number;
  /** How far the pane could scroll: `scrollHeight − clientHeight`. */
  readonly scrollRange: number;
  readonly overflowY: string;
  /** The content box's left and right edges: the border box less the padding. */
  readonly contentLeft: number;
  readonly contentRight: number;
}

interface PageState {
  readonly scrollY: number;
  /** How far the DOCUMENT could scroll. */
  readonly documentRange: number;
  readonly innerHeight: number;
  /** The header's bottom edge, or `null` where there is none. */
  readonly headerBottom: number | null;
  /** The list–detail grid's own left and right edges. */
  readonly gridLeft: number;
  readonly gridRight: number;
  readonly list: PaneState | null;
  readonly detail: PaneState | null;
}

async function pageState(page: Page): Promise<PageState> {
  return page.evaluate(() => {
    const pane = (name: string): PaneState | null => {
      const element = document.querySelector<HTMLElement>(`[data-oyl-pane="${name}"]`);
      if (element === null || element.hidden) return null;
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        top: box.top,
        bottom: box.bottom,
        scrollTop: element.scrollTop,
        scrollRange: element.scrollHeight - element.clientHeight,
        overflowY: style.overflowY,
        contentLeft: box.left + Number.parseFloat(style.paddingLeft),
        contentRight: box.right - Number.parseFloat(style.paddingRight),
      };
    };
    const root = document.documentElement;
    return {
      scrollY: window.scrollY,
      documentRange: root.scrollHeight - root.clientHeight,
      innerHeight: window.innerHeight,
      headerBottom: document.querySelector('.oyl-header')?.getBoundingClientRect().bottom ?? null,
      gridLeft: document.querySelector('.oyl-list-detail')?.getBoundingClientRect().left ?? 0,
      gridRight: document.querySelector('.oyl-list-detail')?.getBoundingClientRect().right ?? 0,
      list: pane('list'),
      detail: pane('detail'),
    };
  });
}

/** Longer than Chromium keeps a wheel gesture latched to the scroller it began on. */
const WHEEL_LATCH_MS = 800;

/**
 * How long a wheel may take to reach the page, or to start the scroll it was
 * expected to start, before the case gives up waiting and lets its assertions
 * say what did not happen. A BOUND, never a sleep: every wait below returns the
 * moment its evidence arrives.
 */
const INPUT_LANDS_WITHIN_MS = 5_000;

/**
 * ⚠️ #731's review: after a synthetic wheel, `settleScroll` alone could return
 * BEFORE the scroll had started — two samples 60 ms apart agree just as well
 * when nothing has happened yet, and under load Chromium took longer than that
 * to begin. A positive case then read "the detail did not scroll" (3 in 64 under
 * a ten-worker stress run), and a negative one — "the wheel over a list at its
 * end did not move the page", which is #723's `overscroll-behavior` check —
 * could pass having measured nothing at all. So every wheel is followed by
 * EVIDENCE that it landed before anything settles:
 *
 * - the page's own `wheel` event, counted by a passive listener, which says the
 *   input reached the renderer — the only evidence a gesture expected to move
 *   nothing can give; and
 * - where something IS expected to move, that movement itself: `moved` is
 *   polled until it holds, so settling starts from a scroll in progress rather
 *   than from before one.
 *
 * `page.evaluate` of a SYNCHRONOUS function throughout, never a
 * `waitForFunction` with an async predicate, which resolves on its first poll
 * (§4f).
 */
async function wheelOver(
  page: Page,
  name: 'list' | 'detail',
  deltaY: number,
  moved?: (before: PageState, now: PageState) => boolean,
): Promise<void> {
  const box = await page.locator(`[data-oyl-pane="${name}"]`).boundingBox();
  if (box === null) throw new Error(`the ${name} pane has no box to wheel over`);
  // Aim at the part of the pane that is ON SCREEN. Under the control the page
  // scrolls, and a point taken from the pane's box alone was above the viewport
  // once the page had scrolled to its end: that wheel reached nothing, which
  // nothing noticed until the wheel's arrival was waited for.
  const viewport = page.viewportSize();
  const top = Math.max(box.y, 0);
  const bottom = Math.min(box.y + box.height, viewport?.height ?? box.y + box.height);
  if (bottom - top < 20) {
    throw new Error(`no part of the ${name} pane is on screen to wheel over`);
  }
  await page.mouse.move(box.x + box.width / 2, top + Math.min((bottom - top) / 2, 200));
  await page.evaluate(() => {
    const counted = window as unknown as { __oylWheels?: number };
    if (counted.__oylWheels === undefined) {
      window.addEventListener(
        'wheel',
        () => {
          counted.__oylWheels = (counted.__oylWheels ?? 0) + 1;
        },
        { passive: true, capture: true },
      );
    }
    counted.__oylWheels = 0;
  });
  const before = await pageState(page);
  await page.mouse.wheel(0, deltaY);
  await expect
    .poll(
      () => page.evaluate(() => (window as unknown as { __oylWheels?: number }).__oylWheels ?? 0),
      {
        message: `the wheel over the ${name} pane never reached the page`,
        timeout: INPUT_LANDS_WITHIN_MS,
      },
    )
    .toBeGreaterThan(0);
  if (moved !== undefined) {
    const deadline = Date.now() + INPUT_LANDS_WITHIN_MS;
    while (!moved(before, await pageState(page)) && Date.now() < deadline) {
      await page.waitForTimeout(30);
    }
  }
  await settleScroll(page);
}

/** Anything the wheel could have scrolled: the page, or either pane. */
function anythingScrolled(before: PageState, now: PageState): boolean {
  return (
    now.scrollY !== before.scrollY ||
    now.list?.scrollTop !== before.list?.scrollTop ||
    now.detail?.scrollTop !== before.detail?.scrollTop
  );
}

/** Two animation frames: whatever the compositor was going to draw next is drawn. */
async function nextFrames(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      }),
  );
}

/**
 * Until neither the page nor either pane has moved across three samples, each
 * two FRAMES and 60 ms apart — frames rather than time alone, so a loaded
 * machine that draws slowly is waited for rather than out-waited. Settles a
 * movement already evidenced; it is not, on its own, evidence one happened.
 */
async function settleScroll(page: Page): Promise<void> {
  let last = '';
  let same = 0;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const now = JSON.stringify(await pageState(page));
    same = now === last ? same + 1 : 0;
    if (same >= 2) return;
    last = now;
    await nextFrames(page);
    await page.waitForTimeout(60);
  }
}

/** Where a pane must lie, as faults and one published line. */
function paneBoundsFaults(
  where: string,
  state: PageState,
  insets: Insets,
): { faults: string[]; line: string } {
  const faults: string[] = [];
  const ceiling = Math.max(state.headerBottom ?? 0, insets.top);
  const floor = state.innerHeight - insets.bottom;
  const parts: string[] = [];
  for (const [name, box] of [
    ['list', state.list],
    ['detail', state.detail],
  ] as const) {
    if (box === null) {
      faults.push(`${where}: the ${name} pane is not on screen`);
      continue;
    }
    parts.push(
      `${name} ${box.top.toFixed(0)}–${box.bottom.toFixed(0)} ` +
        `(top +${(box.top - ceiling).toFixed(0)}, bottom +${(floor - box.bottom).toFixed(0)}, ` +
        `scrolls ${box.scrollRange.toFixed(0)} px)`,
    );
    if (box.overflowY !== 'auto') {
      faults.push(
        `${where}: the ${name} pane does not scroll on its own (overflow-y ${box.overflowY})`,
      );
    }
    if (box.top < ceiling) {
      faults.push(
        `${where}: the ${name} pane starts at ${box.top.toFixed(0)}, under the header or the ` +
          `inset band (${ceiling.toFixed(0)})`,
      );
    }
    // The room a pane keeps for a focus ring costs its content nothing: the
    // list's content starts at the grid's left edge and the detail's ends at
    // its right, where they were before the panes scrolled on their own.
    const edge =
      name === 'list' ? box.contentLeft - state.gridLeft : state.gridRight - box.contentRight;
    if (Math.abs(edge) > 0.5) {
      faults.push(
        `${where}: the ${name} pane's content is ${edge.toFixed(1)} px in from the grid's ` +
          `${name === 'list' ? 'left' : 'right'} edge`,
      );
    }
    // ⚠️ Held to the fold, NOT to §4f's 50 px floor, and on the tablet it
    // publishes about +9 px. That is not a missed floor. The floor is for a
    // CONTROL whose place depends on fonts, which moved by 49 px between a Mac
    // and the CI runner. A pane's bottom is set by `.oyl-main`'s padding and the
    // shell's `min-height`, which is built from `env(safe-area-inset-bottom)`
    // and does not depend on fonts. What lies between the pane's content and
    // the fold is the pane's own 8 px ring padding and `main`'s bottom padding,
    // and nothing in it can be tapped. A control at a pane's end scrolls up to
    // that edge and no further, so it stays clear of the gesture bar for as
    // long as `env()` reports the real inset. (#731's review.)
    if (box.bottom > floor) {
      faults.push(
        `${where}: the ${name} pane ends at ${box.bottom.toFixed(0)}, past the bottom inset ` +
          `(${floor.toFixed(0)})`,
      );
    }
  }
  return {
    faults,
    line:
      `${where} at scrollY ${String(state.scrollY)} of ${state.documentRange.toFixed(0)}: header ` +
      `ends ${state.headerBottom?.toFixed(0) ?? '—'}, band ${String(insets.top)}, fold ` +
      `${floor.toFixed(0)}; ${parts.join('; ')}`,
  };
}

/**
 * {@link paneBoundsFaults} at the top of the page AND at its furthest scroll:
 * since #723 the page scrolls by the footer's one line, and a pane must not
 * slide under the header when it does.
 */
async function paneBoundsAtBothEnds(
  page: Page,
  where: string,
  insets: Insets,
): Promise<{ faults: string[]; lines: string[] }> {
  const faults: string[] = [];
  const lines: string[] = [];
  for (const to of ['top', 'bottom'] as const) {
    await page.evaluate((end) => {
      window.scrollTo(0, end === 'top' ? 0 : document.documentElement.scrollHeight);
    }, to);
    await settleScroll(page);
    const measured = paneBoundsFaults(where, await pageState(page), insets);
    faults.push(...measured.faults);
    lines.push(measured.line);
    if (to === 'bottom') {
      // The footer's line, which since #723 is below the fold, must come
      // clear of the bottom inset when the page is scrolled to it.
      const footer = await page.evaluate(() => {
        const text = document.querySelector('.oyl-footer p')?.firstChild;
        if (text === null || text === undefined) return null;
        const range = document.createRange();
        range.selectNodeContents(text);
        return { bottom: range.getBoundingClientRect().bottom, innerHeight: window.innerHeight };
      });
      const floor = (footer?.innerHeight ?? 0) - insets.bottom;
      lines.push(
        `${where}: the footer's line ends at ${footer?.bottom.toFixed(0) ?? '—'}, fold ${floor.toFixed(0)}`,
      );
      if (footer === null || footer.bottom > floor) {
        faults.push(
          `${where}: scrolled to the end, the footer's line ends at ` +
            `${footer?.bottom.toFixed(0) ?? '—'}, under the bottom inset (${floor.toFixed(0)})`,
        );
      }
    }
  }
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
  return { faults, lines };
}

/**
 * Wheel the list, then choose an item from low in it with Enter — everything
 * wrong with what that did, as sentences. Empty is a pass. `undefined` when the
 * route's list is too short to scroll, so there is no "low" item to choose.
 */
async function independentScrollFaults(
  page: Page,
  route: RouteDefinition,
  lines: string[],
): Promise<string[] | undefined> {
  await visit(page, route, hrefFor(route));
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });
  const before = await pageState(page);
  const listRange =
    before.list?.overflowY === 'visible' ? before.documentRange : before.list?.scrollRange;
  if (before.list === null || listRange === undefined || listRange < 200) {
    return undefined;
  }
  const faults: string[] = [];

  // 1. The wheel over the list scrolls the list, and nothing else.
  await wheelOver(page, 'list', 100_000, anythingScrolled);
  const wheeled = await pageState(page);
  if (wheeled.scrollY !== before.scrollY) {
    faults.push(
      `${route.id}: the wheel over the list moved the page, scrollY ${String(before.scrollY)} → ` +
        `${String(wheeled.scrollY)}`,
    );
  }
  if ((wheeled.list?.scrollTop ?? 0) <= before.list.scrollTop) {
    faults.push(`${route.id}: the wheel over the list did not scroll the list`);
  }
  // …and a list already at its end does not hand the wheel on to the page,
  // which since #723 can scroll by the footer's line. NEW gestures, and two
  // of them: measured with `overscroll-behavior` taken away, Chromium keeps a
  // gesture latched to the list, and the first new one after the list reached
  // its end did not chain either — the second scrolled the page by 52 px.
  for (let gesture = 0; gesture < 2; gesture += 1) {
    await page.waitForTimeout(WHEEL_LATCH_MS);
    await wheelOver(page, 'list', 2_000);
  }
  const beyond = await pageState(page);
  if (beyond.scrollY !== wheeled.scrollY) {
    faults.push(
      `${route.id}: the wheel over a list at its end moved the page, scrollY ` +
        `${String(wheeled.scrollY)} → ${String(beyond.scrollY)}`,
    );
  }
  if (
    wheeled.detail === null ||
    before.detail === null ||
    Math.abs(wheeled.detail.top - before.detail.top) > 0.5 ||
    wheeled.detail.scrollTop !== before.detail.scrollTop
  ) {
    faults.push(
      `${route.id}: scrolling the list moved the detail pane, top ` +
        `${before.detail?.top.toFixed(0) ?? '—'} → ${wheeled.detail?.top.toFixed(0) ?? '—'}`,
    );
  }

  // 2. Choose the lowest item with Enter — a keyboard user's choice.
  const low = page.locator('[data-oyl-pane="list"] a[data-oyl-select]').last();
  await low.focus();
  await settleScroll(page);
  const chosenFrom = await pageState(page);
  await page.keyboard.press('Enter');
  const heading = page.locator('[data-oyl-pane="detail"] #oyl-selected-heading');
  await expect(heading, `${route.id}: focus did not move to the chosen item`).toBeFocused();
  await settleScroll(page);
  const chosen = await pageState(page);
  if (chosen.scrollY !== chosenFrom.scrollY) {
    faults.push(
      `${route.id}: choosing a low item moved the page, scrollY ${String(chosenFrom.scrollY)} → ` +
        `${String(chosen.scrollY)}`,
    );
  }
  if (Math.abs((chosen.list?.scrollTop ?? 0) - (chosenFrom.list?.scrollTop ?? 0)) > 1) {
    faults.push(`${route.id}: choosing an item scrolled the list away from it`);
  }
  // Focus lands VISIBLY inside the detail pane: its heading — AND the focus
  // ring drawn around it, which a pane that clips its overflow cuts off at
  // the edge — is inside the pane's box, and the heading is what is drawn at
  // its own centre.
  const landed = await heading.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const ring =
      style.outlineStyle === 'none'
        ? 0
        : Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset);
    const pane = element.closest('[data-oyl-pane]')?.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + 4, (box.top + box.bottom) / 2);
    return {
      top: box.top - ring,
      bottom: box.bottom + ring,
      left: box.left - ring,
      right: box.right + ring,
      ring,
      paneTop: pane?.top ?? Number.NaN,
      paneBottom: pane?.bottom ?? Number.NaN,
      paneLeft: pane?.left ?? Number.NaN,
      paneRight: pane?.right ?? Number.NaN,
      drawn: hit !== null && element.contains(hit),
    };
  });
  const inside =
    landed.top >= landed.paneTop &&
    landed.bottom <= landed.paneBottom &&
    landed.left >= landed.paneLeft &&
    landed.right <= landed.paneRight;
  if (landed.ring <= 0) {
    faults.push(`${route.id}: the focused heading draws no focus ring`);
  }
  if (!inside || !landed.drawn) {
    faults.push(
      `${route.id}: the focused heading and its ring (${landed.left.toFixed(0)},` +
        `${landed.top.toFixed(0)})–(${landed.right.toFixed(0)},${landed.bottom.toFixed(0)}) are ` +
        `not visibly inside the detail pane (${landed.paneLeft.toFixed(0)},` +
        `${landed.paneTop.toFixed(0)})–(${landed.paneRight.toFixed(0)},` +
        `${landed.paneBottom.toFixed(0)}), drawn: ${String(landed.drawn)}`,
    );
  }
  lines.push(
    `${route.id}: list scrolled ${String(before.list.scrollTop)} → ` +
      `${String(wheeled.list?.scrollTop ?? '—')} of ${listRange.toFixed(0)}, page scrollY ` +
      `${String(before.scrollY)} → ${String(wheeled.scrollY)}; chose the last item: scrollY ` +
      `${String(chosenFrom.scrollY)} → ${String(chosen.scrollY)}, heading and its ` +
      `${String(landed.ring)} px ring ${landed.top.toFixed(0)}–${landed.bottom.toFixed(0)} ` +
      `(x ${landed.left.toFixed(0)}–${landed.right.toFixed(0)}) in a detail pane ` +
      `${landed.paneTop.toFixed(0)}–${landed.paneBottom.toFixed(0)} ` +
      `(x ${landed.paneLeft.toFixed(0)}–${landed.paneRight.toFixed(0)})`,
  );
  return faults;
}

/** The document scrolled as far as it goes, and at rest. */
async function scrollPageToEnd(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
  await settleScroll(page);
}

/**
 * Focus the skip link WITHOUT the scroll a focus call makes, and say so (#726,
 * from #731's review). A plain `focus()` from the page's end scrolls the link
 * — and so the page — back to the top before Enter is pressed, so the jump
 * the skip link makes contributed nothing to what was measured after it:
 * `mainRef.current?.focus({ preventScroll: true })` left both cases green.
 * Measured this way, the jump left the `h1` at y = −10 150 on the control's
 * layout, which is why `AppShell.tsx` §`skipToContent` scrolls `main` in.
 */
async function focusSkipLinkInPlace(page: Page): Promise<void> {
  const before = await page.evaluate(() => window.scrollY);
  await page.locator('.oyl-skip-link').evaluate((link) => {
    (link as HTMLElement).focus({ preventScroll: true });
  });
  await expect(page.locator('.oyl-skip-link')).toBeFocused();
  expect(
    await page.evaluate(() => window.scrollY),
    'focusing the skip link moved the page, so the jump it makes is not what is measured',
  ).toBe(before);
}

/** Where `main`'s h1 is, against the header (or the inset band) and the fold. */
async function h1Landing(page: Page): Promise<{
  top: number;
  bottom: number;
  ceiling: number;
  floor: number;
  scrollY: number;
}> {
  const read = await page.evaluate(() => {
    const h1 = document.querySelector('main h1')?.getBoundingClientRect();
    return {
      top: h1?.top ?? Number.NaN,
      bottom: h1?.bottom ?? Number.NaN,
      header: document.querySelector('.oyl-header')?.getBoundingClientRect().bottom ?? 0,
      innerHeight: window.innerHeight,
      scrollY: window.scrollY,
    };
  });
  return {
    top: read.top,
    bottom: read.bottom,
    ceiling: Math.max(read.header, TABLET_IN_THE_SHELL.insets.top),
    floor: read.innerHeight - TABLET_IN_THE_SHELL.insets.bottom,
    scrollY: read.scrollY,
  };
}

test.describe('#723 — two panes scroll on their own', () => {
  for (const viewport of TWO_PANES) {
    test(`each pane lies between the header and the bottom inset at ${viewport.name}`, async ({
      page,
    }) => {
      await open(page, viewport);
      const faults: string[] = [];
      const lines: string[] = [];
      for (const route of LIST_DETAIL) {
        for (const hash of [
          hrefFor(route),
          hrefForSelection(route, await selectionOf(page, route)),
        ]) {
          await visit(page, route, hash);
          const measured = await paneBoundsAtBothEnds(page, hash, viewport.insets);
          faults.push(...measured.faults);
          lines.push(...measured.lines);
        }
      }
      console.log(`[#723] panes @ ${viewport.name}\n  ${lines.join('\n  ')}`);
      expect(faults).toEqual([]);
    });

    test(`the list and the detail scroll separately at ${viewport.name}`, async ({ page }) => {
      await open(page, viewport);
      const faults: string[] = [];
      const lines: string[] = [];
      let measured = 0;
      for (const route of LIST_DETAIL) {
        const found = await independentScrollFaults(page, route, lines);
        if (found !== undefined) {
          measured += 1;
          faults.push(...found);
        }
      }
      console.log(`[#723] scrolling @ ${viewport.name}\n  ${lines.join('\n  ')}`);
      // The populated Activities list is forty rides: a walk that found no
      // list long enough to scroll measured nothing.
      expect(measured, 'no list–detail route had a list long enough to scroll').toBeGreaterThan(0);
      expect(faults).toEqual([]);
    });

    test(`the control — the layout before #723 fails both at ${viewport.name}`, async ({
      page,
    }) => {
      await open(page, viewport, 'data=populated&panes=page');
      expect(
        await page.locator('style[data-oyl-control="panes=page"]').count(),
        'the control stylesheet is not on the page',
      ).toBe(1);
      const lines: string[] = [];
      let measured = 0;
      for (const route of LIST_DETAIL) {
        const selected = hrefForSelection(route, await selectionOf(page, route));
        await visit(page, route, selected);
        const bounds = await paneBoundsAtBothEnds(page, selected, viewport.insets);
        expect(
          bounds.faults.some((fault) => fault.includes('does not scroll on its own')),
          `${route.id}: the pre-#723 panes passed the bounds assertion — ${bounds.lines.join('; ')}`,
        ).toBe(true);
        // #3650: Instance's list is eight rows at most, which never scroll on
        // their own — the layout's own walk above skips it for that — and
        // under this control the page's range is its detail's, so a wheel to
        // the list's end scrolls the whole list off the screen.
        // #5170: and Settings', whose first group now has a picture of the
        // rider over its choices and is longer than the list beside it.
        if (route.id === 'instance' || route.id === 'settings') continue;
        const found = await independentScrollFaults(page, route, lines);
        if (found === undefined) continue;
        measured += 1;
        console.log(`[#723] control ${route.id} @ ${viewport.name}: ${found.join('; ')}`);
        expect(
          found.some((fault) => fault.includes('the wheel over the list moved the page')),
          `${route.id}: under the pre-#723 layout the wheel over the list did not move the page`,
        ).toBe(true);
        expect(
          found.some((fault) => fault.includes('choosing a low item moved the page')),
          `${route.id}: under the pre-#723 layout choosing a low item did not move the page`,
        ).toBe(true);
      }
      expect(measured, 'the control found no list long enough to scroll').toBeGreaterThan(0);
    });
  }

  test('scrolling the detail pane does not move the list, on the tablet', async ({ page }) => {
    await open(page, TABLET_IN_THE_SHELL);
    const lines: string[] = [];
    let measured = 0;
    for (const route of LIST_DETAIL) {
      for (const hash of [
        hrefFor(route),
        hrefForSelection(route, await selectionOf(page, route)),
      ]) {
        await visit(page, route, hash);
        const before = await pageState(page);
        if (before.detail === null || before.list === null || before.detail.scrollRange < 50) {
          continue;
        }
        measured += 1;
        await wheelOver(
          page,
          'detail',
          100_000,
          (from, now) => now.detail?.scrollTop !== from.detail?.scrollTop,
        );
        const after = await pageState(page);
        lines.push(
          `${hash}: detail ${String(before.detail.scrollTop)} → ` +
            `${String(after.detail?.scrollTop ?? '—')} of ${before.detail.scrollRange.toFixed(0)}, ` +
            `list top ${before.list.top.toFixed(0)} → ${after.list?.top.toFixed(0) ?? '—'}, ` +
            `scrollY ${String(before.scrollY)} → ${String(after.scrollY)}`,
        );
        expect(after.detail?.scrollTop, `${hash}: the detail did not scroll`).toBeGreaterThan(
          before.detail.scrollTop,
        );
        expect(after.scrollY, `${hash}: the wheel over the detail moved the page`).toBe(
          before.scrollY,
        );
        expect(after.list?.top, `${hash}: the list moved`).toBeCloseTo(before.list.top, 0);
        expect(after.list?.scrollTop, `${hash}: the list scrolled`).toBe(before.list.scrollTop);
      }
    }
    console.log(`[#723] detail scrolling @ ${TABLET_IN_THE_SHELL.name}\n  ${lines.join('\n  ')}`);
    expect(measured, 'no detail pane was long enough to scroll').toBeGreaterThan(0);
  });

  test('“Skip to main content” still lands the h1 in view, on the tablet', async ({ page }) => {
    await open(page, TABLET_IN_THE_SHELL);
    const lines: string[] = [];
    for (const route of LIST_DETAIL) {
      await visit(page, route, hrefForSelection(route, await selectionOf(page, route)));
      // From the page's furthest scroll, so the skip link has the 52 px of
      // footer line to undo rather than landing where the page already was.
      await scrollPageToEnd(page);
      await focusSkipLinkInPlace(page);
      await page.keyboard.press('Enter');
      await expect(page.locator('main')).toBeFocused();
      await settleScroll(page);
      const landed = await h1Landing(page);
      lines.push(
        `${route.id}: h1 ${landed.top.toFixed(0)}–${landed.bottom.toFixed(0)}, ` +
          `clear of the header by ${(landed.top - landed.ceiling).toFixed(0)} px`,
      );
      expect(landed.top, `${route.id}: the h1 is under the header`).toBeGreaterThanOrEqual(
        landed.ceiling,
      );
      expect(landed.bottom, `${route.id}: the h1 is below the fold`).toBeLessThanOrEqual(
        landed.floor,
      );
    }
    console.log(`[#723] skip link @ ${TABLET_IN_THE_SHELL.name}\n  ${lines.join('\n  ')}`);
  });

  /*
   * The skip-link case's control (#731's review). On #723's layout the page
   * scrolls by one footer line, so "the h1 is in view" would be true of almost
   * anything. Under the pre-#723 layout, where the page scrolls the whole list,
   * the SAME measurement taken from the page's end must find the h1 out of view
   * — which shows the assertions above can go red — and the skip link must
   * then still bring it back.
   */
  test('the control — from the end of a page that scrolls, the h1 is out of view until the skip link', async ({
    page,
  }) => {
    await open(page, TABLET_IN_THE_SHELL, 'data=populated&panes=page');
    let measured = 0;
    for (const route of LIST_DETAIL) {
      await visit(page, route, hrefForSelection(route, await selectionOf(page, route)));
      await scrollPageToEnd(page);
      const before = await h1Landing(page);
      if (before.scrollY < 200) continue;
      measured += 1;
      expect(
        before.top < before.ceiling || before.bottom > before.floor,
        `${route.id}: scrolled ${String(before.scrollY)} px, the h1 at ` +
          `${before.top.toFixed(0)}–${before.bottom.toFixed(0)} still read as in view`,
      ).toBe(true);
      await focusSkipLinkInPlace(page);
      await page.keyboard.press('Enter');
      await expect(page.locator('main')).toBeFocused();
      await settleScroll(page);
      const landed = await h1Landing(page);
      expect(landed.top, `${route.id}: the h1 is under the header`).toBeGreaterThanOrEqual(
        landed.ceiling,
      );
    }
    expect(
      measured,
      'no page under the control scrolled far enough to hide its h1',
    ).toBeGreaterThan(0);
  });
});

/**
 * #941 — route and workout cards with their shape drawn on them, and since
 * #982 (the owner's ruling on epic #935) drawn about 48 px tall.
 *
 * Each Routes and Workouts card draws its route's climb or its workout's
 * blocks across its foot (`theme.css` §`.oyl-shape-card`). What is held here,
 * on the loads the blocks above already make:
 *
 * - **A primary moves down by the drawings' own cost and by no more**, in both
 *   palettes. #941's strip took the facts line's 1 em bottom margin and added
 *   no height, and this case held every margin at least equal to the same page
 *   without the shapes (`reflow.html?shape=off`, the card as it was before
 *   #941). A 48 px drawing cannot add nothing, so since #982 the hold is
 *   {@link SHAPE_CARD_COST_PIXELS} per card ABOVE the primary in its own
 *   column — counted on the page without the shapes — and not a pixel more:
 *   a card that also wrapped its words, gained a gap or doubled its drawing
 *   fails. Read in the same run, so the fonts that differ between a Mac and
 *   the CI runner cancel. Where #670 holds a primary above the fold, and above
 *   §4f's 50 px floor on the tablet ({@link PRIMARY_ON_ARRIVAL},
 *   {@link PRIMARY_WHEN_SELECTED}), that hold still applies, in the block
 *   above, unchanged.
 * - **The control**: `reflow.html?shape=tall` draws the shape at three times
 *   its declared height, and *Import route* on the upright tablet — the one
 *   place a held primary sits below the route cards — must then come out
 *   UNDER the bound above. Without it a shape that never rendered, or a
 *   measurement of the wrong element, would pass.
 * - **The shapes are there, decoration, 48 px tall, and painted with their
 *   tokens** in both palettes: one `aria-hidden` `<svg>` per card, holding at
 *   least one path, with no text, and each path's computed fill the kit's
 *   token for the palette (`illustration/paint.ts`), never a literal. The
 *   height is pinned because {@link SHAPE_CARD_COST_PIXELS} is derived from
 *   it.
 * - **The card's one link is a 44 × 44 target**, #316's three ways: the box,
 *   the declared `min-height`, and the box with that floor stripped, which
 *   must fall under 44 on one line — so the target is the floor's doing. On
 *   Workouts since #3665 the card itself is its link's target, measured with
 *   and without the cover that makes it so, and its drawing is 4rem tall.
 */
const SHAPE_ROUTES = LIST_DETAIL.filter(
  (route) => route.id === 'routes' || route.id === 'workouts',
);

/** The drawing's declared height, `theme.css` §`.oyl-shape-card` (3rem). */
const SHAPE_ART_PIXELS = 48;

/** A workout card's drawing since #3665, `theme.css` §`.oyl-workout-card` (4rem). */
const WORKOUT_ART_PIXELS = 64;

/**
 * What one card's drawing costs the page below it: its height, less the facts
 * line's 1 em bottom margin (16 px) that it takes the place of. #982.
 */
const SHAPE_CARD_COST_PIXELS = SHAPE_ART_PIXELS - 16;

interface PrimaryMargin {
  /** The primary's margin to its line, px. */
  readonly margin: number;
  /** How many laid-out shape cards end above it in its own column. */
  readonly cardsAbove: number;
}

/** Every primary's margin to its line, keyed by route, state and text. */
async function primaryMargins(page: Page, viewport: Viewport): Promise<Map<string, PrimaryMargin>> {
  const margins = new Map<string, PrimaryMargin>();
  for (const route of SHAPE_ROUTES) {
    for (const [state, hash] of [
      ['arrival', hrefFor(route)],
      ['selected', hrefForSelection(route, await selectionOf(page, route))],
    ] as const) {
      const seen = await visit(page, route, hash);
      const above = await page.evaluate(
        (primaries) => {
          const panes = document.querySelector('[data-oyl-panes]')?.getAttribute('data-oyl-panes');
          const cards = [...document.querySelectorAll('.oyl-main .oyl-shape-card')]
            .filter((card) => card.getClientRects().length > 0)
            .map((card) => ({
              bottom: card.getBoundingClientRect().bottom + window.scrollY,
              pane: card.closest('[data-oyl-pane]')?.getAttribute('data-oyl-pane') ?? null,
            }));
          return primaries.map(
            (primary) =>
              cards.filter(
                (card) =>
                  card.bottom <= primary.top && (panes === '1' || card.pane === primary.pane),
              ).length,
          );
        },
        seen.primaries.map(({ top, pane }) => ({ top, pane })),
      );
      seen.primaries.forEach((primary, index) => {
        margins.set(`${route.id} [${state}] “${primary.text}” @ ${viewport.name}`, {
          margin: seenLine(seen, primary) - primary.bottom,
          cardsAbove: above[index] ?? 0,
        });
      });
    }
  }
  return margins;
}

/** The least margin the shipped cards may leave a primary: #982's bound. */
function boundFor(before: PrimaryMargin): number {
  return before.margin - before.cardsAbove * SHAPE_CARD_COST_PIXELS - 0.5;
}

/*
 * #941 is two describes since #1137. The primaries' margins with the drawings
 * on and their control are LAYOUT measurements, and run NIGHTLY on the owner's
 * ruling of 2026-10-05 (`nightly.ts`); what a card's drawing is to assistive
 * technology (one `aria-hidden` shape, empty of text) and its link's 44 × 44
 * target stay in the required describe below it.
 */
test.describe('#941 — the drawings’ cost to each primary', { tag: NIGHTLY }, () => {
  /*
   * In both palettes (#941 asks for both), parametrised over `THEMES` with
   * `colorScheme` as the reflow walk is. Not only for form's sake: the dark
   * palette is not purely colour — `theme.css` swaps the brand images under
   * `:root[data-theme='dark']` — so "layout does not depend on the palette" is
   * measured here rather than assumed. Four more cases, about 3 s each locally.
   */
  for (const theme of THEMES) {
    test.describe(`${theme} palette`, () => {
      test.use({ colorScheme: theme });

      for (const viewport of [TABLET_IN_THE_SHELL, TABLET_UPRIGHT, PHONE, REFLOW]) {
        test(`a primary moves down by the drawings' cost and no more at ${viewport.name}, ${theme}`, async ({
          page,
        }) => {
          await open(page, viewport, 'data=populated&shape=off');
          expect(await page.locator('style[data-oyl-control="shape=off"]').count()).toBe(1);
          expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
          const before = await primaryMargins(page, viewport);
          await open(page, viewport);
          expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
          const after = await primaryMargins(page, viewport);
          console.log(
            `[#941] margins @ ${viewport.name}, ${theme}\n  ` +
              [...after]
                .map(([key, { margin }]) => {
                  const was = before.get(key);
                  return (
                    `${key}: ${margin.toFixed(1)} px (without shapes ` +
                    `${(was?.margin ?? Number.NaN).toFixed(1)}, ` +
                    `${String(was?.cardsAbove ?? Number.NaN)} card(s) above)`
                  );
                })
                .join('\n  '),
          );
          // Both maps hold something, or the comparison below holds over
          // nothing: a harness that stopped finding primaries would make two
          // empty maps equal and `worse` empty (#941's review).
          expect(before.size, `no primary measured without the shapes`).toBeGreaterThan(0);
          expect(after.size, `no primary measured with the shapes`).toBeGreaterThan(0);
          expect([...after.keys()]).toEqual([...before.keys()]);
          const worse = [...after]
            .filter(([key, { margin }]) => {
              const was = before.get(key);
              return was === undefined || margin < boundFor(was);
            })
            .map(([key, { margin }]) => `${key}: ${margin.toFixed(1)} px`);
          expect(worse).toEqual([]);
        });
      }
    });
  }

  test('the control — a shape three times as tall pushes Import route past the bound on the upright tablet', async ({
    page,
  }) => {
    const key = `routes [arrival] “Import route” @ ${TABLET_UPRIGHT.name}`;
    await open(page, TABLET_UPRIGHT, 'data=populated&shape=off');
    const before = (await primaryMargins(page, TABLET_UPRIGHT)).get(key);
    await open(page, TABLET_UPRIGHT, 'data=populated&shape=tall');
    expect(await page.locator('style[data-oyl-control="shape=tall"]').count()).toBe(1);
    const tall = (await primaryMargins(page, TABLET_UPRIGHT)).get(key);
    expect(before).toBeDefined();
    expect(tall).toBeDefined();
    const bound = before === undefined ? Number.NaN : boundFor(before);
    console.log(
      `[#941] control: ${key}: ${String(tall?.margin)} px, without shapes ` +
        `${String(before?.margin)} px, bound ${String(bound)} px`,
    );
    // A card must be above it, or the bound is the floor itself and the
    // control says nothing about the drawing's cost.
    expect(before?.cardsAbove ?? 0).toBeGreaterThan(0);
    expect(tall?.margin ?? Number.POSITIVE_INFINITY).toBeLessThan(bound);
  });
});

test.describe('#941 — cards with their shape drawn on them', () => {
  for (const theme of THEMES) {
    test(`every card carries one painted, aria-hidden shape, in the ${theme} palette`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme });
      await open(page, TABLET_IN_THE_SHELL);
      expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
      const colours = paletteColours(theme);
      for (const route of SHAPE_ROUTES) {
        await visit(page, route, hrefFor(route));
        const cards = await page.evaluate(() =>
          [...document.querySelectorAll('.oyl-main .oyl-shape-card')].map((card) => {
            const svgs = [...card.querySelectorAll('svg')];
            const svg = svgs[0];
            const box = svg?.getBoundingClientRect();
            return {
              svgs: svgs.length,
              hidden: svg?.getAttribute('aria-hidden') ?? null,
              text: svg?.textContent ?? null,
              width: box?.width ?? 0,
              height: box?.height ?? 0,
              fills: [...(svg?.querySelectorAll('path') ?? [])].map(
                (path) => getComputedStyle(path).fill,
              ),
            };
          }),
        );
        expect(cards.length, `${route.id}: no card on the page`).toBeGreaterThan(0);
        // A route's climb is the kit's hill; a workout is its block chart, each
        // block in its zone's colour since the owner's ruling of 2026-11-04 on
        // #2125 (`zones.browser.spec.ts` reads which zone), and the chart's
        // free-ride outline and threshold rule are strokes with no fill.
        const allowed =
          route.id === 'routes'
            ? [rgbOf(colours.illoHillNear)]
            : [...BAND_TOKENS.map((band) => rgbOf(colours[band])), 'none'];
        for (const card of cards) {
          expect(card.svgs).toBe(1);
          expect(card.hidden).toBe('true');
          expect(card.text).toBe('');
          expect(card.width).toBeGreaterThan(0);
          expect(card.height, `${route.id}: the drawing's height`).toBeCloseTo(
            route.id === 'workouts' ? WORKOUT_ART_PIXELS : SHAPE_ART_PIXELS,
            0,
          );
          expect(card.fills.length).toBeGreaterThan(0);
          for (const fill of card.fills) {
            expect(allowed, `${route.id} in ${theme}: ${fill}`).toContain(fill);
          }
          if (route.id === 'workouts') {
            expect(card.fills.filter((fill) => fill !== 'none').length).toBeGreaterThan(0);
          }
        }
      }
    });
  }

  test('the card’s link is a 44 × 44 target, measured three ways', async ({ page }) => {
    await open(page, PHONE);
    for (const route of SHAPE_ROUTES.filter(({ id }) => id === 'routes')) {
      await visit(page, route, hrefFor(route));
      const link = page.locator('.oyl-main .oyl-shape-card a[data-oyl-select]').first();
      const shipped = await link.boundingBox();
      expect(shipped?.width ?? 0, `${route.id}: the link's width`).toBeGreaterThanOrEqual(44);
      expect(shipped?.height ?? 0, `${route.id}: the link's height`).toBeGreaterThanOrEqual(44);
      expect(await link.evaluate((element) => getComputedStyle(element).minHeight)).toBe('44px');
      // On one line, as #316's specimen is: the fixtures' names are long
      // enough to wrap to 44 px on a phone by themselves, which would make
      // this read the wrapping and not the floor.
      const stripped = await link.evaluate((element) => {
        const style = (element as HTMLElement).style;
        style.minHeight = '0';
        style.whiteSpace = 'nowrap';
        const height = element.getBoundingClientRect().height;
        style.minHeight = '';
        style.whiteSpace = '';
        return height;
      });
      expect(stripped, `${route.id}: the floor is what makes the target`).toBeLessThan(44);
    }
  });

  /*
   * #3665: a workout's card is its link's target — the name's `::after` covers
   * it (`theme.css` §`.oyl-workout-card`) — so the target is the card's box,
   * and a press at each of its corners lands on the link. Measured with the
   * cover stripped too, where the same presses must miss: the cover is what
   * makes the target, not the name's own line.
   */
  test('a workout card is its link’s target, at least 44 × 44, measured with its cover and without', async ({
    page,
  }) => {
    await open(page, PHONE);
    const workouts = routeById('workouts');
    const corners = async (): Promise<{ width: number; height: number; hits: number }> =>
      page.evaluate(() => {
        const card = document.querySelector<HTMLElement>('.oyl-main .oyl-workout-card');
        const link = card?.querySelector('a[data-oyl-select]');
        if (card === null || card === undefined || link === null || link === undefined) {
          return { width: 0, height: 0, hits: -1 };
        }
        card.scrollIntoView({ block: 'center' });
        const box = card.getBoundingClientRect();
        const inset = 3;
        const hits = [
          [box.left + inset, box.top + inset],
          [box.right - inset, box.top + inset],
          [box.left + inset, box.bottom - inset],
          [box.right - inset, box.bottom - inset],
        ].filter(([x = 0, y = 0]) => {
          const hit = document.elementFromPoint(x, y);
          return hit !== null && link.contains(hit);
        }).length;
        return { width: box.width, height: box.height, hits };
      });
    for (const hash of [hrefFor(workouts), '#/workouts?list=built-in']) {
      await visit(page, workouts, hash);
      const shipped = await corners();
      expect(shipped.width, `${hash}: the card's width`).toBeGreaterThanOrEqual(44);
      expect(shipped.height, `${hash}: the card's height`).toBeGreaterThanOrEqual(44);
      expect(shipped.hits, `${hash}: a corner of the card misses its link`).toBe(4);
    }
    await page.addStyleTag({
      content: '.oyl-workout-card a[data-oyl-select]::after { content: none !important; }',
    });
    expect((await corners()).hits, 'the cover is not what makes the target').toBe(0);
  });
});

/**
 * #982 — how many cards fit before scrolling, published. The populated fixture
 * holds one route and one workout, so a count of the cards it renders says
 * nothing; the first card is COPIED, thirty times, into its own list, and every
 * card whose bottom clears the line its pane is seen to (the fold, or the
 * bottom of a pane that scrolls on its own) is counted. Real layout, real
 * fonts, the copies removed again before anything else reads the page. Read
 * under `?shape=off` and as shipped in the same run, so the two counts differ
 * by the drawing alone. Published, not held: how many fit is the owner's
 * trade (#982), and the fold the controls must clear is held above.
 */
async function cardsBeforeScrolling(
  page: Page,
  fold: number,
): Promise<{ fit: number; top: number; height: number; seen: number }> {
  return page.evaluate((line) => {
    const first = document.querySelector('.oyl-main .oyl-shape-card');
    const list = first?.parentElement;
    if (first === null || first === undefined || list === null || list === undefined) {
      return { fit: -1, top: 0, height: 0, seen: 0 };
    }
    const box = first.getBoundingClientRect();
    const copies: Element[] = [];
    for (let index = 0; index < 30; index += 1) {
      const copy = first.cloneNode(true) as Element;
      list.append(copy);
      copies.push(copy);
    }
    const pane = first.closest('[data-oyl-pane]');
    const paneBottom =
      pane === null || getComputedStyle(pane).overflowY === 'visible'
        ? Number.POSITIVE_INFINITY
        : pane.getBoundingClientRect().bottom + window.scrollY;
    const seen = Math.min(line, paneBottom);
    const fit = [...list.querySelectorAll(':scope > .oyl-shape-card')].filter(
      (card) => card.getBoundingClientRect().bottom + window.scrollY <= seen,
    ).length;
    for (const copy of copies) {
      copy.remove();
    }
    return { fit, top: box.top + window.scrollY, height: box.height, seen };
  }, fold);
}

test.describe('#982 — how many cards fit before scrolling, published', () => {
  for (const viewport of [TABLET_IN_THE_SHELL, TABLET_UPRIGHT, PHONE]) {
    test(`at ${viewport.name}`, async ({ page }) => {
      const counts = new Map<string, Record<'off' | 'shipped', string>>();
      for (const [query, column] of [
        ['data=populated&shape=off', 'off'],
        ['data=populated', 'shipped'],
      ] as const) {
        await open(page, viewport, query);
        for (const route of SHAPE_ROUTES) {
          const seen = await visit(page, route, hrefFor(route));
          const { fit, top, height, seen: line } = await cardsBeforeScrolling(page, seen.fold);
          expect(fit, `${route.id}: no card on the page`).toBeGreaterThanOrEqual(0);
          const entry = counts.get(route.id) ?? { off: '', shipped: '' };
          counts.set(route.id, {
            ...entry,
            [column]:
              `${String(fit)} (first card y ${top.toFixed(0)}, ${height.toFixed(1)} px tall, ` +
              `seen to y ${line.toFixed(0)})`,
          });
        }
      }
      console.log(
        `[#982] cards before scrolling @ ${viewport.name}\n  ` +
          [...counts]
            .map(([id, { off, shipped }]) => `${id}: ${shipped}; without shapes ${off}`)
            .join('\n  '),
      );
    });
  }
});

/** `#7db678` → `rgb(125, 182, 120)`, as `getComputedStyle` reports a fill. */
function rgbOf(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgb(${String((value >> 16) & 255)}, ${String((value >> 8) & 255)}, ${String(value & 255)})`;
}

/**
 * #1072 — a card carried into its detail, with Motion (ADR 0041).
 *
 * Each frame from just before the press until it has settled (#1163: a set
 * number of frames AND 0.7 s after it, below), the detail's wrapper
 * (`ListDetail.tsx` §"Carrying a card into its detail") is read for its
 * computed transform: a card carried shows frames that are not at rest, and
 * ends at rest. ⚠️ **The control is the same selection by ADDRESS**: the hash
 * set by hand, which no press asked for, must show no frame off rest — so
 * the carried assertion is about the press, and not about some transition the
 * pane always runs. And under `prefers-reduced-motion: reduce` a press must
 * move nothing either, with the same press under no preference, on a list
 * mounted afresh in the same page, as that case's control.
 *
 * Since #1137 the carry runs NIGHTLY (`nightly.ts`, the owner's ruling of
 * 2026-10-05) and the reduced-motion case is its own describe, which stays in
 * the required job; the helpers below are shared by both.
 */

/*
 * How the detail is read (#1163). It used to be every animation frame for a
 * fixed 0.7 s of wall clock, which counts what the runner can draw rather than
 * what the page did: a loaded CI runner read 9 frames, and 3 workers on a Mac
 * under load read 2 to 7. So the window is no longer a duration alone. It
 * opens before `act` and closes once BOTH hold — at least
 * `CARRY_FRAMES_AFTER_ACT` frames have been read after `act` returned, and at
 * least `CARRY_SETTLE_MS` has passed since then — or at `CARRY_CEILING_MS`,
 * which only a stalled page reaches and which then fails on the frame count
 * rather than hanging. The carry itself is `MOTION_FOR_SCRIPT.medium`, 200 ms,
 * so 700 ms after the press still covers it three times over, now from the
 * press rather than from before it.
 */
const CARRY_FRAMES_AFTER_ACT = 20;
const CARRY_SETTLE_MS = 700;
const CARRY_CEILING_MS = 15_000;

/** Frames whose transform was off rest, read around `act` (#1163: by count and time). */
async function framesOffRest(page: Page, act: () => Promise<void>): Promise<string[]> {
  await page.evaluate(
    ({ frames, settle, ceiling }) => {
      const held = window as unknown as {
        oylCarry?: string[];
        oylCarryAct?: () => void;
        oylCarryDone?: boolean;
      };
      held.oylCarry = [];
      held.oylCarryDone = false;
      const giveUp = performance.now() + ceiling;
      // Unknown until `act` returns: until then the window cannot close.
      let actedAt: number | undefined;
      let readAtAct = 0;
      held.oylCarryAct = () => {
        actedAt = performance.now();
        readAtAct = held.oylCarry?.length ?? 0;
      };
      const sample = (): void => {
        const wrapper = document.querySelector(
          '[data-oyl-pane="detail"] .oyl-list-detail__carried',
        );
        if (wrapper !== null) held.oylCarry?.push(getComputedStyle(wrapper).transform);
        const now = performance.now();
        const closed =
          actedAt !== undefined &&
          now - actedAt >= settle &&
          (held.oylCarry?.length ?? 0) - readAtAct >= frames;
        if (closed || now >= giveUp) held.oylCarryDone = true;
        else requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    },
    { frames: CARRY_FRAMES_AFTER_ACT, settle: CARRY_SETTLE_MS, ceiling: CARRY_CEILING_MS },
  );
  await act();
  await page.evaluate(() => {
    (window as unknown as { oylCarryAct?: () => void }).oylCarryAct?.();
  });
  await page.waitForFunction(
    () => (window as unknown as { oylCarryDone?: boolean }).oylCarryDone === true,
    undefined,
    { timeout: CARRY_CEILING_MS + 5_000 },
  );
  const frames = await page.evaluate(
    () => (window as unknown as { oylCarry?: string[] }).oylCarry ?? [],
  );
  expect(frames.length, 'no frame of the detail was read').toBeGreaterThanOrEqual(
    CARRY_FRAMES_AFTER_ACT,
  );
  // It ends where it belongs, whatever happened on the way.
  expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(frames.at(-1));
  return frames.filter((each) => each !== 'none' && each !== 'matrix(1, 0, 0, 1, 0, 0)');
}

/** Motion's features arrive in a chunk of their own; a press before them is not carried. */
async function motionLoaded(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    performance
      .getEntriesByType('resource')
      .some((entry) => entry.name.includes('motion-features')),
  );
  await page.waitForTimeout(100);
}

async function press(page: Page, route: RouteDefinition): Promise<() => Promise<void>> {
  await visit(page, route, hrefFor(route));
  await motionLoaded(page);
  const id = await selectionOf(page, route);
  return async () => {
    await page.locator(`[data-oyl-pane="list"] a[data-oyl-select="${id}"]`).click();
  };
}

test.describe('#1072 — a card carried into its detail', { tag: NIGHTLY }, () => {
  for (const viewport of [SHORT_LANDSCAPE, PHONE]) {
    test(`on every list–detail route at ${viewport.name}, and the control by address`, async ({
      page,
    }) => {
      await open(page, viewport);
      expect(LIST_DETAIL.map((route) => route.id).sort()).toEqual([
        'activities',
        'instance',
        'routes',
        'settings',
        'transfer',
        'workouts',
      ]);
      for (const route of LIST_DETAIL) {
        const carried = await framesOffRest(page, await press(page, route));
        expect(carried.length, `${route.id}: the card was not carried`).toBeGreaterThan(0);

        // The control: the same item chosen by address, with no press.
        await visit(page, route, hrefFor(route));
        const id = await selectionOf(page, route);
        const byAddress = await framesOffRest(page, async () => {
          await page.evaluate(
            (hash) => {
              window.location.hash = hash;
            },
            hrefForSelection(route, id),
          );
        });
        expect(byAddress, `${route.id}: a selection by address moved`).toEqual([]);
      }
    });
  }
});

/*
 * #1072's reduced-motion half stays REQUIRED (#1137): a rider who asked for
 * less motion is an accessibility claim, and the carry above it is appearance.
 */
test.describe('#1072 — a card is not carried under reduced motion', () => {
  test('under reduced motion a press moves nothing, and the control moves', async ({ page }) => {
    // Asked before the page loads: Motion reads the preference when an
    // element mounts (ADR 0041's amendment for #1072 says what that costs).
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, SHORT_LANDSCAPE);
    const [first, second] = LIST_DETAIL;
    if (first === undefined || second === undefined) throw new Error('no list–detail routes');
    const reduced = await framesOffRest(page, await press(page, first));
    expect(reduced, 'a transform ran under prefers-reduced-motion: reduce').toEqual([]);
    // The control: no preference, on a list mounted afresh — a press carries.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const moved = await framesOffRest(page, await press(page, second));
    expect(moved.length, 'the control did not move: the reading is blind').toBeGreaterThan(0);
  });
});

/**
 * #2068 — the ride page stacks one chart per recorded channel, and reads a
 * chart's channel only when its slot scrolls into view.
 *
 * jsdom has no `IntersectionObserver`, so the unit suite proves the budget
 * against a fake (`detail/testing.ts`); this is the one place the real
 * observer is asked. On a phone the last of the populated ride's charts is
 * well below the fold: it must not be drawn on arrival, and must be once it is
 * scrolled to. ⚠️ The control is the first half: a page that read every channel
 * on mount draws the last chart before anything is scrolled.
 */
test.describe('#2068 — a stacked chart is read when it scrolls into view', () => {
  test(`at ${PHONE.name}, the last chart is drawn only once it is scrolled to`, async ({
    page,
  }) => {
    await open(page, PHONE);
    await page.evaluate(() => {
      window.location.hash = '#/activities/ride-0';
    });
    const slots = page.locator('[data-oyl-trace-slot]');
    await expect(slots.first()).toBeVisible();
    const count = await slots.count();
    expect(count, 'the populated ride has several charts').toBeGreaterThan(2);
    const last = slots.nth(count - 1);
    // The first chart in view and drawn, so the page has had its chance to
    // read; the last is three or more slots further down, off screen.
    await slots.first().scrollIntoViewIfNeeded();
    await expect(slots.first().locator('.oyl-trace-chart')).toHaveCount(1);
    // Half a second more: a page that read every channel on mount has drawn
    // the last by now — each read is milliseconds against the in-memory ports.
    await page.waitForTimeout(500);
    expect(await last.locator('.oyl-trace-chart').count(), 'read before it was in view').toBe(0);

    await last.scrollIntoViewIfNeeded();
    await expect(last.locator('.oyl-trace-chart')).toHaveCount(1);
    // One time axis: every drawn chart ends where the ride does.
    const ends = await page
      .locator('.oyl-trace-chart__times')
      .evaluateAll((axes) => axes.map((axis) => axis.lastElementChild?.textContent ?? ''));
    expect(new Set(ends).size, `the charts end at ${ends.join(', ')}`).toBe(1);
  });

  // ⚠️ A layout claim, so measured here: one time axis means every drawing in
  // the stack starts and ends at the same x. The value column used to be
  // sized to each chart's own labels, so "151 bpm" pushed heart rate's 0:00
  // right of power's.
  for (const viewport of [TABLET_IN_THE_SHELL, PHONE]) {
    test(`at ${viewport.name}, every chart’s drawing spans the same x`, async ({ page }) => {
      await open(page, viewport);
      await page.evaluate(() => {
        window.location.hash = '#/activities/ride-0';
      });
      const slots = page.locator('[data-oyl-trace-slot]');
      await expect(slots.first()).toBeVisible();
      const count = await slots.count();
      for (let index = 0; index < count; index += 1) {
        await slots.nth(index).scrollIntoViewIfNeeded();
        await expect(slots.nth(index).locator('svg.oyl-trace')).toHaveCount(1);
      }
      const spans = await page.locator('svg.oyl-trace').evaluateAll((drawings) =>
        drawings.map((drawing) => {
          const box = drawing.getBoundingClientRect();
          return { left: box.left, right: box.right };
        }),
      );
      expect(spans).toHaveLength(count);
      const [first] = spans;
      for (const span of spans) {
        expect(Math.abs(span.left - (first?.left ?? 0)), JSON.stringify(spans)).toBeLessThan(0.5);
        expect(Math.abs(span.right - (first?.right ?? 0)), JSON.stringify(spans)).toBeLessThan(0.5);
      }
    });
  }
});

/**
 * #2194, #2261 — a chart's slot whose read failed holds its warning and keeps
 * no chart's height (`theme.css` §`.oyl-trace-slot--failed`, the owner's
 * ruling of 2026-11-06). A layout claim, so measured here: jsdom lays nothing
 * out, and the unit suite could only search the stylesheet's text for the
 * rule. `?failread=power` refuses the populated ride's power read
 * (`testing/populated-shell.tsx` §`detailPort`). ⚠️ The control is a slot
 * that drew, on the same page: it keeps the chart's 12rem.
 */
test.describe('#2194 — a slot whose read failed keeps no chart’s height', () => {
  for (const viewport of [TABLET_IN_THE_SHELL, PHONE]) {
    test(`at ${viewport.name}, the failed power slot is its warning’s height`, async ({ page }) => {
      await open(page, viewport, 'data=populated&failread=power');
      await page.evaluate(() => {
        window.location.hash = '#/activities/ride-0';
      });
      const failed = page.locator('[data-oyl-trace-slot="power"]');
      await failed.scrollIntoViewIfNeeded();
      await expect(failed).toContainText('Could not read this ride’s power.');
      const drawn = page.locator('[data-oyl-trace-slot="heartRate"]');
      await drawn.scrollIntoViewIfNeeded();
      await expect(drawn.locator('svg.oyl-trace')).toHaveCount(1);
      const sizes = await page.evaluate(() => {
        const height = (element: Element | null | undefined): number =>
          element?.getBoundingClientRect().height ?? Number.NaN;
        const slot = document.querySelector('[data-oyl-trace-slot="power"]');
        return {
          rem: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
          failed: height(slot),
          warning: height(slot?.querySelector('.oyl-status--warning')),
          drawn: height(document.querySelector('[data-oyl-trace-slot="heartRate"]')),
        };
      });
      const chart = 12 * sizes.rem;
      // The control: a slot that drew keeps at least the chart's height.
      expect(sizes.drawn, JSON.stringify(sizes)).toBeGreaterThanOrEqual(chart - 0.5);
      // The failed slot is as tall as its warning, and nothing like a chart.
      expect(sizes.warning, JSON.stringify(sizes)).toBeGreaterThan(0);
      expect(sizes.failed, JSON.stringify(sizes)).toBeLessThan(chart);
      expect(Math.abs(sizes.failed - sizes.warning), JSON.stringify(sizes)).toBeLessThanOrEqual(1);
    });
  }
});

/**
 * #2081 — a tap on a chart moves the ride page's one cursor to the moment
 * under it, the laps are bands at one x down the stack, and the power curve
 * is drawn inside the page's column.
 *
 * Layout and pointer claims, so measured here: jsdom lays nothing out, so the
 * unit suite can only hand the drawing a box by hand
 * (`views/ActivityDetailView.test.tsx` §"#2081 — the tap and hover read-out").
 * The populated ride is 30:00 with laps starting at 0:00, 10:00 and 20:00.
 */
test.describe('#2081 — the tap read-out, the laps and the power curve', () => {
  for (const viewport of [TABLET_IN_THE_SHELL, PHONE]) {
    test(`at ${viewport.name}, a tap halfway across a chart moves the cursor halfway through the ride`, async ({
      page,
    }) => {
      await open(page, viewport);
      await page.evaluate(() => {
        window.location.hash = '#/activities/ride-0';
      });
      const drawing = page.locator('[data-oyl-trace-slot="heartRate"] svg.oyl-trace');
      await page.locator('[data-oyl-trace-slot="heartRate"]').scrollIntoViewIfNeeded();
      await expect(drawing).toHaveCount(1);
      const box = await drawing.boundingBox();
      if (box === null) throw new Error('the heart-rate chart has no box');
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);

      // 1 800 s drawn at 600 points: a step of 3 s, so halfway is 900 s.
      await expect(page.locator('#oyl-trace-cursor')).toHaveValue('900');
      await expect(page.locator('output[for="oyl-trace-cursor"]')).toContainText('15:00');
      // The line is drawn where the tap was, on this chart and every other.
      const line = await drawing.locator('line.oyl-trace__cursor').boundingBox();
      expect(Math.abs((line?.x ?? 0) - (box.x + box.width / 2)), JSON.stringify(line)).toBeLessThan(
        2,
      );
      // The control: a tap a quarter of the way across lands a quarter through.
      await page.mouse.click(box.x + box.width / 4, box.y + box.height / 2);
      await expect(page.locator('#oyl-trace-cursor')).toHaveValue('450');
    });
  }

  test(`at ${TABLET_IN_THE_SHELL.name}, every lap starts at one x down the stack`, async ({
    page,
  }) => {
    await open(page, TABLET_IN_THE_SHELL);
    await page.evaluate(() => {
      window.location.hash = '#/activities/ride-0';
    });
    const slots = page.locator('[data-oyl-trace-slot]');
    await expect(slots.first()).toBeVisible();
    const count = await slots.count();
    for (let index = 0; index < count; index += 1) {
      await slots.nth(index).scrollIntoViewIfNeeded();
      await expect(slots.nth(index).locator('svg.oyl-trace')).toHaveCount(1);
    }
    const edges = await page.locator('svg.oyl-trace').evaluateAll((drawings) =>
      drawings.map((drawing) => {
        const frame = drawing.getBoundingClientRect();
        return [...drawing.querySelectorAll('line.oyl-trace__lap-edge')].map(
          (edge) => (edge.getBoundingClientRect().left - frame.left) / frame.width,
        );
      }),
    );
    expect(edges).toHaveLength(count);
    const [first] = edges;
    // Laps 2 and 3 start at 10:00 and 20:00 of 30:00.
    expect(first?.map((at) => Math.round(at * 100))).toEqual([33, 67]);
    for (const chart of edges) {
      expect(chart, JSON.stringify(edges)).toEqual(first);
    }
  });

  for (const viewport of [TABLET_IN_THE_SHELL, PHONE]) {
    test(`at ${viewport.name}, the power curve is drawn inside the page’s column`, async ({
      page,
    }) => {
      await open(page, viewport);
      await page.evaluate(() => {
        window.location.hash = '#/activities/ride-0';
      });
      const slot = page.locator('[data-oyl-curve-slot]');
      await slot.scrollIntoViewIfNeeded();
      const curve = slot.locator('svg.oyl-curve');
      await expect(curve).toHaveCount(1);
      await expect(slot.locator('path.oyl-curve__all-time')).toHaveCount(1);
      const [drawing, column] = await Promise.all([
        curve.boundingBox(),
        slot.evaluate((element) => {
          const box = element.getBoundingClientRect();
          return { left: box.left, right: box.right };
        }),
      ]);
      expect(drawing?.height ?? 0, 'the curve has no height').toBeGreaterThan(100);
      expect(drawing?.x ?? -1).toBeGreaterThanOrEqual(column.left - 0.5);
      expect((drawing?.x ?? 0) + (drawing?.width ?? 0)).toBeLessThanOrEqual(column.right + 0.5);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
        'the page scrolls sideways',
      ).toBe(true);
    });
  }
});

/**
 * #1312 — the ride page's lap table, scrolled to its last column.
 *
 * A ride with every figure a lap can state has eleven columns, which is wider
 * than the ride page's column, so the table is read scrolled sideways inside
 * its region (`design/ScrollTable.tsx`). Scrolled, the Lap column used to be
 * gone, and with it which lap a figure is and which lap is the best (#1316's
 * second pass saw it in a screenshot; no gate case laid the table out). Its
 * first column is sticky now (`theme.css` §`.oyl-table--laps`).
 *
 * The fixture is `testing/populated-shell.tsx` §`POPULATED_LAPS`: five laps,
 * the third the best and the last a part lap. In light and in dark, because a
 * sticky cell is only as good as its own background: a transparent one shows
 * the figures through the lap's number.
 *
 * ⚠️ **The control is in the case**: the same table with the class taken off
 * has its Lap column scrolled out of the region, which is what makes "it is
 * still on screen" a finding about the class and not about the table.
 */
test.describe('#1312 — the lap table keeps its Lap column when it is scrolled', () => {
  for (const theme of ['light', 'dark'] as const) {
    test.describe(theme, () => {
      test.use({ colorScheme: theme });

      test(`scrolled to its last column at ${TABLET_IN_THE_SHELL.name}, every lap’s name is still on screen`, async ({
        page,
      }) => {
        await open(page, TABLET_IN_THE_SHELL);
        await page.evaluate(() => {
          window.location.hash = '#/activities/ride-0';
        });
        const table = page.locator('table.oyl-table--laps');
        await expect(table).toBeVisible();
        // ⚠️ #1439: the traces above the laps are a `React.lazy` chunk, and
        // since their axes they are taller. On the CI runner the chunk
        // arrived AFTER the table was scrolled to, pushed it down, and laps
        // 4 and 5 were read off the bottom of the screen — a reading of a
        // layout shift, not of the sticky column. So: every chart drawn
        // first, and the table scrolled to inside the same task that reads
        // it (`measure`), where nothing can move it in between. Since #2068
        // each chart is read when its slot scrolls into view, so every slot
        // is scrolled to first.
        const slots = page.locator('[data-oyl-trace-slot]');
        const shown = await slots.count();
        expect(shown, 'the ride’s page shows no trace').toBeGreaterThan(0);
        for (let index = 0; index < shown; index += 1) {
          await slots.nth(index).scrollIntoViewIfNeeded();
          await expect(slots.nth(index).locator('.oyl-trace-chart')).toHaveCount(1);
        }
        await expect(page.locator('.oyl-trace-chart')).toHaveCount(shown);
        // #2069: and the ride's time in zone above the laps, read the same way.
        await page.locator('[data-oyl-zones-slot]').scrollIntoViewIfNeeded();
        await expect(page.locator('[data-oyl-zones-slot] .oyl-zone-chart')).toHaveCount(2);
        // #2081: and the power curve between them, drawn before anything is measured.
        await page.locator('[data-oyl-curve-slot]').scrollIntoViewIfNeeded();
        await expect(page.locator('[data-oyl-curve-slot] svg.oyl-curve')).toHaveCount(1);
        await page.locator('[data-oyl-zones-slot]').scrollIntoViewIfNeeded();

        const measure = async () =>
          table.evaluate((element) => {
            // The whole table in view, its middle at the viewport's: five
            // rows are far shorter than the 800 px viewport.
            element.scrollIntoView({ block: 'center' });
            const region = element.closest<HTMLElement>('.oyl-scroll-region');
            if (region === null) {
              throw new Error('the lap table is in no scroll region');
            }
            region.scrollLeft = region.scrollWidth;
            const frame = region.getBoundingClientRect();
            const inside = (cell: Element): boolean => {
              const box = cell.getBoundingClientRect();
              return box.left >= frame.left - 0.5 && box.right <= frame.right + 0.5;
            };
            /** Whether the cell is what is painted at its own middle: nothing scrolled over it. */
            const onTop = (cell: Element): boolean => {
              const box = cell.getBoundingClientRect();
              const hit = document.elementFromPoint(
                box.left + box.width / 2,
                box.top + box.height / 2,
              );
              return hit !== null && cell.contains(hit);
            };
            const names = [...element.querySelectorAll('tbody th')];
            const headings = [...element.querySelectorAll('thead th')];
            const plain = names[0]?.getBoundingClientRect().height ?? 0;
            return {
              wider: region.scrollWidth - region.clientWidth,
              scrolled: region.scrollLeft,
              names: names.map((cell) => ({
                text: cell.textContent,
                seen: inside(cell) && onTop(cell),
                // One line: no taller than the row of a lap with no mark.
                oneLine: cell.getBoundingClientRect().height <= plain + 0.5,
                background: getComputedStyle(cell).backgroundColor,
                edge: getComputedStyle(cell).boxShadow,
              })),
              lapHeading: headings[0] !== undefined && inside(headings[0]) && onTop(headings[0]),
              lastHeading: {
                text: headings.at(-1)?.textContent,
                seen: headings.at(-1) !== undefined && inside(headings.at(-1) as Element),
              },
            };
          });

        const seen = await measure();
        // The premise: the table is wider than its region, and was scrolled.
        expect(seen.wider).toBeGreaterThan(20);
        expect(seen.scrolled).toBeGreaterThan(20);
        expect(seen.lastHeading).toEqual({ text: 'Climb (m)', seen: true });
        // Every lap's name, the best lap's and the part lap's among them, on
        // screen beside the last column — and each on one line at this width.
        expect(seen.names.map((name) => name.text)).toEqual([
          '1',
          '2',
          '3 · Best lap',
          '4',
          '5 · Part lap',
        ]);
        expect(seen.names.filter((name) => !name.seen).map((name) => name.text)).toEqual([]);
        expect(seen.names.filter((name) => !name.oneLine).map((name) => name.text)).toEqual([]);
        expect(seen.lapHeading).toBe(true);
        // A background of its own that is wholly opaque — `rgb(r, g, b)`, with
        // no alpha in it at all — or the figures show through the number; and
        // an edge, so a figure cut off under the column reads as cut off.
        for (const name of seen.names) {
          expect(name.background).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
          expect(name.edge).not.toBe('none');
        }
        console.log(
          `#1312 lap table, ${theme} — ${TABLET_IN_THE_SHELL.name} — ${String(seen.wider)} px wider than its region`,
        );

        // The control: without the class the Lap column scrolls away. The
        // same table, marked before its class goes: since #2069 the ride's
        // zone tables are `table.oyl-table` too, and come before the laps.
        await table.evaluate((element) => {
          element.setAttribute('data-oyl-lap-control', '');
          element.classList.remove('oyl-table--laps');
        });
        const control = await page.locator('table[data-oyl-lap-control]').evaluate((element) => {
          const region = element.closest<HTMLElement>('.oyl-scroll-region');
          if (region === null) return [];
          region.scrollLeft = region.scrollWidth;
          const frame = region.getBoundingClientRect();
          return [...element.querySelectorAll('tbody th')].map(
            (cell) => cell.getBoundingClientRect().left >= frame.left - 0.5,
          );
        });
        expect(control).toEqual([false, false, false, false, false]);
      });
    });
  }
});

/**
 * PR #1477's review (#1442): at two panes, choosing a row must not move the
 * list's rows under the pointer that chose it. #1442 stopped SHOWING the
 * list's create link (*Import a route*, *Build a workout*) with nothing
 * chosen, where the form it leads to is beside it; returning `null` there made
 * the first tap on a row insert the ~44 px button above the list and push
 * every row down. Neither `scrollY` nor the list's `scrollTop` sees that —
 * content inserted above the rows moves them without scrolling anything — so
 * this measures each row's own top, before and after a click on the first.
 */
test.describe('#1442 — choosing a row does not move the list', () => {
  for (const viewport of TWO_PANES) {
    test(`every row stays where it was at ${viewport.name}`, async ({ page }) => {
      await open(page, viewport);
      const faults: string[] = [];
      const lines: string[] = [];
      const rows = page.locator('[data-oyl-pane="list"] a[data-oyl-select]');
      const rowTops = (): Promise<number[]> =>
        rows.evaluateAll((links) => links.map((link) => link.getBoundingClientRect().top));
      for (const route of LIST_DETAIL) {
        await visit(page, route, hrefFor(route));
        await page.evaluate(() => {
          window.scrollTo(0, 0);
        });
        await settleScroll(page);
        const before = await rowTops();
        expect(before.length, `${route.id}: no row to choose`).toBeGreaterThan(0);
        // A pointer's choice — the tablet rider's tap — not Enter.
        await rows.first().click();
        await expect(
          page.locator('[data-oyl-pane="detail"] #oyl-selected-heading'),
          `${route.id}: the chosen row's detail did not open`,
        ).toBeVisible();
        await settleScroll(page);
        const after = await rowTops();
        const moved = before.map((top, index) => (after[index] ?? Number.NaN) - top);
        const most = Math.max(...moved.map((delta) => Math.abs(delta)));
        const said = `${moved[0]?.toFixed(1) ?? '—'} (the most: ${most.toFixed(1)})`;
        lines.push(
          `${route.id}: ${String(before.length)} rows, the first at ` +
            `${before[0]?.toFixed(1) ?? '—'}; moved by ${said} px`,
        );
        if (after.length !== before.length || !(most <= 0.5)) {
          faults.push(`${route.id}: choosing the first row moved the list's rows by ${said} px`);
        }
      }
      console.log(`[#1442] rows on choosing @ ${viewport.name}\n  ${lines.join('\n  ')}`);
      expect(faults).toEqual([]);
    });
  }
});

/**
 * The owner's ruling of 2026-11-04 on #2125, item 3: the "Import a workout"
 * heading was clipped at the top of its column on Workouts at 1280 × 800.
 *
 * The cause: Workouts' detail pane holds *Build a workout* and *Import a
 * workout* side by side in ONE scroll container (#723, #1014), so scrolling
 * the builder — to its *Add block* form, or 34 px to bring its chart's zone
 * key into view — carried the short import column with it, and the pane's top
 * edge cut through its heading. `theme.css` §`.oyl-sections--pinned` keeps
 * the short column at the pane's content edge while the long one scrolls.
 *
 * Read here with the builder holding blocks (`?builder=blocks`), the pane
 * scrolled by the sheet's 34 px, by half its travel and to its end: the
 * heading must lie wholly inside the pane, at every offset. **Control:** the
 * pinned rule deleted through the CSSOM, after which the 34 px read must find
 * the heading cut by the pane's top edge — the owner's picture.
 *
 * Since #3649 the import is a closed disclosure and its heading is the
 * disclosure's summary, *Import a workout file*: that row is what is read.
 */
test.describe('#2125 — the import heading stays whole while the builder scrolls', () => {
  /** Scroll the detail pane to `offset` (or its end) and read the import heading against it. */
  async function importHeadingAt(
    page: Page,
    offset: number | 'end' | 'half',
  ): Promise<{ scrolled: number; travel: number; paneTop: number; headingTop: number }> {
    return page.evaluate((to) => {
      const pane = document.querySelector<HTMLElement>('[data-oyl-pane="detail"]');
      const heading = [...(pane?.querySelectorAll('details > summary') ?? [])].find(
        (candidate) => candidate.textContent?.trim() === 'Import a workout file',
      );
      if (pane === null || heading === undefined) {
        throw new Error('no detail pane, or no "Import a workout file" summary in it');
      }
      const travel = pane.scrollHeight - pane.clientHeight;
      pane.scrollTop = to === 'end' ? travel : to === 'half' ? travel / 2 : to;
      return {
        scrolled: pane.scrollTop,
        travel,
        paneTop: pane.getBoundingClientRect().top,
        headingTop: heading.getBoundingClientRect().top,
      };
    }, offset);
  }

  for (const viewport of TWO_PANES) {
    test(`at ${viewport.name}, scrolled any distance`, async ({ page }) => {
      await open(page, viewport, 'data=populated&builder=blocks');
      const route = LIST_DETAIL.find((candidate) => candidate.id === 'workouts');
      if (route === undefined) throw new Error('Workouts is not a list–detail route');
      await visit(page, route, hrefFor(route));
      const lines: string[] = [];
      for (const offset of [34, 'half', 'end'] as const) {
        const read = await importHeadingAt(page, offset);
        lines.push(
          `${String(offset)}: scrolled ${read.scrolled.toFixed(0)} of ${read.travel.toFixed(0)}, ` +
            `heading top ${read.headingTop.toFixed(1)}, pane top ${read.paneTop.toFixed(1)}`,
        );
        // The pane must scroll at least the sheet's 34 px, or this read nothing.
        expect(read.travel, 'the detail pane does not scroll').toBeGreaterThan(34);
        expect(read.scrolled).toBeGreaterThan(0);
        expect(
          read.headingTop,
          `scrolled ${String(offset)}: the pane's top edge cuts the heading`,
        ).toBeGreaterThanOrEqual(read.paneTop - 0.5);
      }
      console.log(`[#2125] import heading @ ${viewport.name}\n  ${lines.join('\n  ')}`);
    });
  }

  test('the control — without the pinned rule, 34 px cuts the heading', async ({ page }) => {
    await open(page, TABLET_IN_THE_SHELL, 'data=populated&builder=blocks');
    const route = LIST_DETAIL.find((candidate) => candidate.id === 'workouts');
    if (route === undefined) throw new Error('Workouts is not a list–detail route');
    await visit(page, route, hrefFor(route));
    const removed = await page.evaluate(() => {
      let count = 0;
      const sweep = (rules: CSSRuleList, owner: CSSGroupingRule | CSSStyleSheet): void => {
        for (let index = rules.length - 1; index >= 0; index -= 1) {
          const rule = rules[index];
          if (rule instanceof CSSStyleRule && rule.selectorText.includes('.oyl-sections--pinned')) {
            owner.deleteRule(index);
            count += 1;
          } else if (rule instanceof CSSGroupingRule) {
            sweep(rule.cssRules, rule);
          }
        }
      };
      for (const sheet of document.styleSheets) sweep(sheet.cssRules, sheet);
      return count;
    });
    expect(removed, 'the pinned rule was not found to remove').toBe(1);
    const read = await importHeadingAt(page, 34);
    expect(read.scrolled).toBeGreaterThan(0);
    expect(read.headingTop).toBeLessThan(read.paneTop - 0.5);
  });
});

/**
 * Settings as a list of groups beside the chosen one — #3642.
 *
 * - **An address is a group.** `#/settings/selected/ride-screen` opened
 *   directly, reloaded, and reached with the browser's Back shows the Ride
 *   screen group each time, on one pane — the real shell page, not the
 *   harness, so the reload and the history are the browser's own.
 * - **The rows are thumb targets**: every row of the list at least 48 px tall,
 *   measured, on the phone and the tablet.
 * - **Nothing scrolls sideways** at 390 px with the text twice its size — the
 *   root's `font-size` at 200 %, as a phone's largest text setting scales a
 *   page — on the list and in every group (#3628 found a setup screen that
 *   did).
 * - **Each group's height is published** at 1280×800 (its pane's scroll
 *   height), at 390×844 and at 390×844 with the text twice its size (the
 *   page's), beside the one page's before-figures #3642 measured on `main`:
 *   6,357 px, 12,614 px and 21,040 px.
 */
const SETTINGS_GROUPS_3642 = [
  'you',
  'look-and-sound',
  'ride-screen',
  'games-and-world',
  'maps',
  'ai-analysis',
  'workout-goals',
  'server-and-storage',
] as const;

/** The smallest row #3642 allows in Settings' list of groups. */
const SETTINGS_ROW_FLOOR_PIXELS = 48;

test.describe('#3642 — Settings’ groups', () => {
  test('a group’s address opened directly, reloaded, and reached with Back shows that group', async ({
    page,
  }) => {
    await page.setViewportSize({ width: PHONE.width, height: PHONE.height });
    const heading = page.locator('main #oyl-selected-heading');
    await page.goto('/shell.html#/settings/selected/ride-screen');
    await page.waitForSelector('html[data-oyl-shell-ready]');
    await expect(heading).toHaveText('Ride screen');
    await expect(page.locator('main .oyl-hud-layout')).toBeVisible();

    await page.reload();
    await page.waitForSelector('html[data-oyl-shell-ready]');
    await expect(heading).toHaveText('Ride screen');
    await expect(page.locator('main .oyl-hud-layout')).toBeVisible();

    await page.evaluate(() => {
      window.location.hash = '#/settings/selected/maps';
    });
    await expect(heading).toHaveText('Maps');
    await page.goBack();
    expect(new URL(page.url()).hash).toBe('#/settings/selected/ride-screen');
    await expect(heading).toHaveText('Ride screen');
    await expect(page.locator('main .oyl-hud-layout')).toBeVisible();
  });

  for (const viewport of [PHONE, TABLET_IN_THE_SHELL]) {
    test(`every row of the list is at least ${String(SETTINGS_ROW_FLOOR_PIXELS)} px tall at ${viewport.name}`, async ({
      page,
    }) => {
      await open(page, viewport);
      await visit(page, routeById('settings'), hrefFor(routeById('settings')));
      const rows = await page.evaluate(() =>
        [...document.querySelectorAll('main .oyl-settings-groups > li')].map((row) => ({
          text: row.querySelector('a')?.textContent ?? '',
          height: row.getBoundingClientRect().height,
        })),
      );
      console.log(
        `[#3642] rows at ${viewport.name}: ` +
          rows.map((row) => `${row.text} ${row.height.toFixed(0)}`).join(', '),
      );
      expect(rows).toHaveLength(SETTINGS_GROUPS_3642.length);
      for (const row of rows) {
        expect(row.height, row.text).toBeGreaterThanOrEqual(SETTINGS_ROW_FLOOR_PIXELS);
      }
    });
  }

  test('#3646: AI analysis keeps the rule above Goals and notes, which now follows the disclosure', async ({
    page,
  }) => {
    await open(page, TABLET_IN_THE_SHELL);
    const settings = routeById('settings');
    await visit(page, settings, hrefForSelection(settings, 'ai-analysis'));
    const rules = await page.evaluate(() =>
      [...document.querySelectorAll('main .oyl-settings-card > section')].map((section) => ({
        heading: section.querySelector('h3')?.textContent ?? '',
        top: Number.parseFloat(getComputedStyle(section).borderTopWidth),
        after: section.previousElementSibling?.hasAttribute('data-oyl-kept-visible') ?? false,
      })),
    );
    const goals = rules.find((rule) => rule.heading.startsWith('Goals'));
    expect(goals?.after, 'the disclosure stands directly above Goals and notes').toBe(true);
    expect(goals?.top, 'Goals and notes keeps its rule').toBeGreaterThan(0);
  });

  test('nothing scrolls sideways at 390 px with the text twice its size, and each group’s height is published', async ({
    page,
  }) => {
    const heights: string[] = [];
    const sideways: string[] = [];
    for (const [name, viewport, large] of [
      ['1280×800', TABLET_IN_THE_SHELL, false],
      ['390×844', PHONE, false],
      ['390×844, text 200 %', PHONE, true],
    ] as const) {
      await open(page, viewport);
      if (large) {
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '200%';
        });
      }
      const settings = routeById('settings');
      for (const hash of [
        hrefFor(settings),
        ...SETTINGS_GROUPS_3642.map((group) => hrefForSelection(settings, group)),
      ]) {
        await visit(page, settings, hash);
        const read = await page.evaluate(() => {
          const detail = document.querySelector<HTMLElement>(
            'main [data-oyl-pane="detail"]:not([hidden])',
          );
          return {
            two: document.querySelector('[data-oyl-panes="2"]') !== null,
            pane: detail?.scrollHeight ?? 0,
            page: document.documentElement.scrollHeight,
            wide: document.documentElement.scrollWidth,
            width: document.documentElement.clientWidth,
          };
        });
        const height = read.two ? read.pane : read.page;
        heights.push(`${name} ${hash}: ${String(Math.round(height))} px`);
        if (viewport === PHONE && read.wide > read.width + 0.5) {
          sideways.push(`${name} ${hash}: ${String(read.wide)} px wide in ${String(read.width)}`);
        }
        // #3643, #3644: a group with an Advanced disclosure is read again with
        // it open, and closed after, as a new device draws it.
        const summary = page.locator('main details.oyl-advanced > summary');
        if ((await summary.count()) === 1) {
          await summary.click();
          const opened = await page.evaluate(() => {
            const detail = document.querySelector<HTMLElement>(
              'main [data-oyl-pane="detail"]:not([hidden])',
            );
            return {
              pane: detail?.scrollHeight ?? 0,
              page: document.documentElement.scrollHeight,
              wide: document.documentElement.scrollWidth,
              width: document.documentElement.clientWidth,
            };
          });
          const openHeight = read.two ? opened.pane : opened.page;
          heights.push(`${name} ${hash}, Advanced open: ${String(Math.round(openHeight))} px`);
          if (viewport === PHONE && opened.wide > opened.width + 0.5) {
            sideways.push(
              `${name} ${hash}, Advanced open: ${String(opened.wide)} px wide in ` +
                String(opened.width),
            );
          }
          await summary.click();
        }
      }
    }
    console.log(
      '[#3642] Settings, before: 6,357 px at 1280×800, 12,614 px at 390×844, 21,040 px at ' +
        `twice the text size. After, each group:\n  ${heights.join('\n  ')}`,
    );
    test.info().annotations.push({ type: 'settings-heights', description: heights.join('; ') });
    expect(sideways, 'Settings scrolls sideways at 390 px').toEqual([]);
  });
});

/**
 * Files as a list of four jobs beside the chosen one — #3648, as Settings is
 * a list of groups (#3642, above).
 *
 * - **Two panes on the tablet, one on the phone**, and Back from a job on the
 *   phone is the list again — the real shell page, so the history is the
 *   browser's own.
 * - **An address is a job**: `#/transfer/selected/erase` opened directly and
 *   reloaded shows the Erase job, whose box and button are on it and on no
 *   other job.
 * - **The rows are thumb targets**: every row at least 48 px tall, measured.
 * - **Nothing scrolls sideways** at 390 px with the text twice its size, on
 *   the list and in every job.
 * - **Each job's height is published** at 1280×800 (its pane's scroll
 *   height), 390×844 and 390×844 with the text twice its size (the page's),
 *   beside the one page's before-figures #3648 measured on `main` at
 *   `a31498e60` with an empty device: 2.1 tablet screens, 3.3 phone screens
 *   and 5.7 at twice the text size.
 */
const FILE_JOBS_3648 = ['import', 'export', 'everything', 'erase'] as const;

/** The smallest row #3648 allows in Files' list of jobs. */
const FILES_ROW_FLOOR_PIXELS = 48;

test.describe('#3648 — Files’ jobs', () => {
  for (const [viewport, panes] of [
    [TABLET_IN_THE_SHELL, '2'],
    [PHONE, '1'],
  ] as const) {
    test(`${panes === '2' ? 'two panes' : 'one pane'} at ${viewport.name}`, async ({ page }) => {
      await open(page, viewport);
      const files = routeById('transfer');
      await visit(page, files, hrefFor(files));
      const read = await page.evaluate(() => ({
        panes: document.querySelector('main [data-oyl-panes]')?.getAttribute('data-oyl-panes'),
        rows: document.querySelectorAll('main .oyl-file-jobs > li').length,
        heading: document.querySelector('main #oyl-selected-heading')?.textContent ?? null,
        controls: [
          ...document.querySelectorAll('main input, main select, main textarea, main button'),
        ].filter((control) => control.closest('[hidden]') === null).length,
      }));
      expect(read.panes).toBe(panes);
      expect(read.rows).toBe(FILE_JOBS_3648.length);
      // On the tablet Import is beside the list; on the phone the list is the
      // page, with no form control on it.
      if (panes === '2') {
        expect(read.heading).toBe('Import');
      } else {
        expect(read.heading).toBeNull();
        expect(read.controls).toBe(0);
      }
    });
  }

  test('Back from a job on the phone is the list, and a job’s address survives a reload', async ({
    page,
  }) => {
    await page.setViewportSize({ width: PHONE.width, height: PHONE.height });
    const heading = page.locator('main #oyl-selected-heading');
    await page.goto('/shell.html#/transfer');
    await page.waitForSelector('html[data-oyl-shell-ready]');
    await expect(page.locator('main .oyl-file-jobs > li')).toHaveCount(FILE_JOBS_3648.length);
    await page.locator('main a[data-oyl-select="erase"]').click();
    await expect(heading).toHaveText('Erase this device');
    expect(new URL(page.url()).hash).toBe('#/transfer/selected/erase');

    await page.reload();
    await page.waitForSelector('html[data-oyl-shell-ready]');
    await expect(heading).toHaveText('Erase this device');

    await page.goBack();
    expect(new URL(page.url()).hash).toBe('#/transfer');
    await expect(page.locator('main .oyl-file-jobs > li')).toHaveCount(FILE_JOBS_3648.length);
    await expect(heading).toHaveCount(0);
    await expect(page.locator('main a[data-oyl-select="erase"]')).toBeVisible();
  });

  for (const viewport of [PHONE, TABLET_IN_THE_SHELL]) {
    test(`every row of the list is at least ${String(FILES_ROW_FLOOR_PIXELS)} px tall at ${viewport.name}`, async ({
      page,
    }) => {
      await open(page, viewport);
      await visit(page, routeById('transfer'), hrefFor(routeById('transfer')));
      const rows = await page.evaluate(() =>
        [...document.querySelectorAll('main .oyl-file-jobs > li')].map((row) => ({
          text: row.querySelector('a')?.textContent ?? '',
          height: row.getBoundingClientRect().height,
        })),
      );
      console.log(
        `[#3648] rows at ${viewport.name}: ` +
          rows.map((row) => `${row.text} ${row.height.toFixed(0)}`).join(', '),
      );
      expect(rows).toHaveLength(FILE_JOBS_3648.length);
      for (const row of rows) {
        expect(row.height, row.text).toBeGreaterThanOrEqual(FILES_ROW_FLOOR_PIXELS);
      }
    });
  }

  test('nothing scrolls sideways at 390 px with the text twice its size, and each job’s height is published', async ({
    page,
  }) => {
    const heights: string[] = [];
    const sideways: string[] = [];
    for (const [name, viewport, large] of [
      ['1280×800', TABLET_IN_THE_SHELL, false],
      ['390×844', PHONE, false],
      ['390×844, text 200 %', PHONE, true],
    ] as const) {
      await open(page, viewport);
      if (large) {
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '200%';
        });
      }
      const files = routeById('transfer');
      for (const hash of [
        hrefFor(files),
        ...FILE_JOBS_3648.map((job) => hrefForSelection(files, job)),
      ]) {
        await visit(page, files, hash);
        const read = await page.evaluate(() => {
          const detail = document.querySelector<HTMLElement>(
            'main [data-oyl-pane="detail"]:not([hidden])',
          );
          return {
            two: document.querySelector('[data-oyl-panes="2"]') !== null,
            pane: detail?.scrollHeight ?? 0,
            page: document.documentElement.scrollHeight,
            wide: document.documentElement.scrollWidth,
            width: document.documentElement.clientWidth,
            screen: window.innerHeight,
          };
        });
        const height = read.two ? read.pane : read.page;
        heights.push(
          `${name} ${hash}: ${String(Math.round(height))} px, ` +
            `${(height / read.screen).toFixed(1)} screens`,
        );
        if (viewport === PHONE && read.wide > read.width + 0.5) {
          sideways.push(`${name} ${hash}: ${String(read.wide)} px wide in ${String(read.width)}`);
        }
      }
    }
    console.log(
      '[#3648] Files, before (one page, an empty device): 2.1 screens at 1280×800, 3.3 at ' +
        `390×844, 5.7 at twice the text size. After, each job:\n  ${heights.join('\n  ')}`,
    );
    test.info().annotations.push({ type: 'files-heights', description: heights.join('; ') });
    expect(sideways, 'Files scrolls sideways at 390 px').toEqual([]);
  });
});

/**
 * The connected Instance screen as a list of sections beside the chosen one —
 * #3650, as Settings (#3642) and Files (#3648) are.
 *
 * - **Two panes on the tablet, one on the phone**: on the tablet, with the
 *   fixture's account changes unread, Your devices is beside the list; on the
 *   phone the list is the page, with what the server receives under it.
 * - **The rows are thumb targets**: every row at least 48 px tall, measured.
 * - **Nothing scrolls sideways** at 390 px with the text twice its size, on
 *   the list and in every section.
 * - **Each section's height is published** at 1280×800 (its pane's scroll
 *   height), 390×844 and 390×844 with the text twice its size (the page's),
 *   beside the one page's before-figures measured in this harness on `main`
 *   at `6d82eec0c` over the same fixture: 4,919 px at 1280×800 (6.1 screens),
 *   9,108 px at 390×844 (10.8) and 35,651 px at twice the text size (42.2),
 *   where that page was 423 px wide in 390.
 */
const INSTANCE_SECTIONS_3650 = ['connection', 'name', 'devices', 'card', 'hosted-model'] as const;

/** The smallest row #3650 allows in the Instance screen's list of sections. */
const INSTANCE_ROW_FLOOR_PIXELS = 48;

test.describe('#3650 — the connected Instance screen’s sections', () => {
  for (const [viewport, panes] of [
    [TABLET_IN_THE_SHELL, '2'],
    [PHONE, '1'],
  ] as const) {
    test(`${panes === '2' ? 'two panes' : 'one pane'} at ${viewport.name}`, async ({ page }) => {
      await open(page, viewport);
      const instance = routeById('instance');
      await visit(page, instance, hrefFor(instance));
      const read = await page.evaluate(() => {
        const receives = [...document.querySelectorAll('main h2')].find(
          (heading) => heading.textContent === 'What the server receives from this app',
        );
        return {
          panes: document.querySelector('main [data-oyl-panes]')?.getAttribute('data-oyl-panes'),
          rows: document.querySelectorAll('main .oyl-instance-sections > li').length,
          heading: document.querySelector('main #oyl-selected-heading')?.textContent ?? null,
          receives:
            receives !== undefined &&
            receives.closest('[hidden]') === null &&
            receives.getBoundingClientRect().height > 0,
        };
      });
      expect(read.panes).toBe(panes);
      expect(read.rows).toBe(INSTANCE_SECTIONS_3650.length);
      expect(read.receives, 'what the server receives is not drawn').toBe(true);
      expect(read.heading).toBe(panes === '2' ? 'Your devices on this instance' : null);
    });
  }

  for (const viewport of [PHONE, TABLET_IN_THE_SHELL]) {
    test(`every row of the list is at least ${String(INSTANCE_ROW_FLOOR_PIXELS)} px tall at ${viewport.name}`, async ({
      page,
    }) => {
      await open(page, viewport);
      await visit(page, routeById('instance'), hrefFor(routeById('instance')));
      const rows = await page.evaluate(() =>
        [...document.querySelectorAll('main .oyl-instance-sections > li')].map((row) => ({
          text: row.querySelector('a')?.textContent ?? '',
          height: row.getBoundingClientRect().height,
        })),
      );
      console.log(
        `[#3650] rows at ${viewport.name}: ` +
          rows.map((row) => `${row.text} ${row.height.toFixed(0)}`).join(', '),
      );
      expect(rows).toHaveLength(INSTANCE_SECTIONS_3650.length);
      for (const row of rows) {
        expect(row.height, row.text).toBeGreaterThanOrEqual(INSTANCE_ROW_FLOOR_PIXELS);
      }
    });
  }

  test('nothing scrolls sideways at 390 px with the text twice its size, and each section’s height is published', async ({
    page,
  }) => {
    const heights: string[] = [];
    const sideways: string[] = [];
    for (const [name, viewport, large] of [
      ['1280×800', TABLET_IN_THE_SHELL, false],
      ['390×844', PHONE, false],
      ['390×844, text 200 %', PHONE, true],
    ] as const) {
      await open(page, viewport);
      if (large) {
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '200%';
        });
      }
      const instance = routeById('instance');
      for (const hash of [
        hrefFor(instance),
        ...INSTANCE_SECTIONS_3650.map((section) => hrefForSelection(instance, section)),
      ]) {
        await visit(page, instance, hash);
        const read = await page.evaluate(() => {
          const detail = document.querySelector<HTMLElement>(
            'main [data-oyl-pane="detail"]:not([hidden])',
          );
          return {
            two: document.querySelector('[data-oyl-panes="2"]') !== null,
            pane: detail?.scrollHeight ?? 0,
            page: document.documentElement.scrollHeight,
            wide: document.documentElement.scrollWidth,
            width: document.documentElement.clientWidth,
            screen: window.innerHeight,
          };
        });
        const height = read.two ? read.pane : read.page;
        heights.push(
          `${name} ${hash}: ${String(Math.round(height))} px, ` +
            `${(height / read.screen).toFixed(1)} screens`,
        );
        if (viewport === PHONE && read.wide > read.width + 0.5) {
          sideways.push(`${name} ${hash}: ${String(read.wide)} px wide in ${String(read.width)}`);
        }
      }
    }
    console.log(
      '[#3650] Instance, before (one page, connected): 4,919 px (6.1 screens) at 1280×800, ' +
        '9,108 px (10.8) at 390×844, 35,651 px (42.2) at twice the text size. After, each ' +
        `section:\n  ${heights.join('\n  ')}`,
    );
    test.info().annotations.push({ type: 'instance-heights', description: heights.join('; ') });
    expect(sideways, 'Instance scrolls sideways at 390 px').toEqual([]);
  });
});

/**
 * #3665 — the Workouts lists' compact cards, measured.
 *
 * - **The first built-in clears the tablet's first screen**: at 1280×800 its
 *   card starts above y = {@link FIRST_BUILT_IN_ABOVE} (it was at y = 700 with
 *   the filters on three rows and the zone key over the list), with the three
 *   filters on one row — for a rider with no threshold and for one with a
 *   threshold, and since #3838 with the screen's threshold card in the header
 *   for both ("Find your threshold" and "Test my threshold", Owner decision
 *   D4), on the screen and on the title's row. It replaced #3683's and
 *   #3721's links beside the list's caption. Since #3784 the first card is
 *   held to y = 480 on the tests filter too: before it the filters' two rows
 *   and *Clear filters* put it at y 576.
 * - **#3784: with any ONE filter chosen** (each category, each length, the
 *   heart-rate box) the filters stay on one row and the first card above
 *   y = 480, for both riders, with *Clear filters* on the list heading's line.
 * - **The 56 built-ins are under eight screens on a phone** (22 before):
 *   the list's height, published with the page's.
 * - **The profile is 4rem on its own `surface` well**, not the card's
 *   `surfaceRaised`, which two band fills fall under 3:1 against, and the
 *   "100%" label's foot is at the threshold rule's height.
 * - **The card is the link's target**: a press on the facts line or on the
 *   drawing lands on the name's link. The control strips the `::after` that
 *   makes it so, and the same presses must then miss.
 * - **Nothing scrolls sideways** at 320 px or at twice the text size, where
 *   the profile keeps its 4rem.
 */
const FIRST_BUILT_IN_ABOVE = 480;
const BUILT_INS = '#/workouts?list=built-in';

/** Everything about the built-in list the cases below read, in one pass. */
async function builtInList(page: Page) {
  return page.evaluate(() => {
    const cards = [...document.querySelectorAll<HTMLElement>('main [data-oyl-built-in]')];
    const list = cards[0]?.parentElement ?? null;
    const first = cards[0];
    const art = first?.querySelector<HTMLElement>('.oyl-shape-card__art');
    const svg = art?.querySelector('svg');
    const rule = svg?.querySelector('.oyl-block-chart__rule');
    const label = art?.querySelector('.oyl-shape-card__rule-label');
    const filters = [...document.querySelectorAll('main .oyl-filters > p')].map(
      (row) => row.getBoundingClientRect().bottom,
    );
    const thresholdCard = document.querySelector<HTMLElement>(
      'main > .oyl-view-head [data-oyl-threshold-card]',
    );
    const cardBox = thresholdCard?.getBoundingClientRect();
    const title = document.querySelector('main > .oyl-view-head > h1')?.getBoundingClientRect();
    const caption = document.querySelector<HTMLElement>(
      `main [id="${list?.getAttribute('aria-labelledby') ?? ''}"]`,
    );
    return {
      cards: cards.length,
      firstTop: first?.getBoundingClientRect().top ?? Number.NaN,
      listHeight: list?.getBoundingClientRect().height ?? Number.NaN,
      tallestCard: Math.max(...cards.map((card) => card.getBoundingClientRect().height)),
      page: document.documentElement.scrollHeight,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      filterRows: new Set(filters.map((bottom) => Math.round(bottom))).size,
      rootFont: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
      artHeight: art?.getBoundingClientRect().height ?? Number.NaN,
      well: svg === null || svg === undefined ? '' : getComputedStyle(svg).backgroundColor,
      card: first === undefined ? '' : getComputedStyle(first).backgroundColor,
      ruleY: rule?.getBoundingClientRect().top ?? Number.NaN,
      svgTop: svg?.getBoundingClientRect().top ?? Number.NaN,
      svgHeight: svg?.getBoundingClientRect().height ?? Number.NaN,
      labelBottom: label?.getBoundingClientRect().bottom ?? Number.NaN,
      labelText: label?.textContent ?? '',
      captionText: caption?.parentElement?.textContent ?? '',
      cardLink: thresholdCard?.querySelector('a')?.textContent ?? null,
      cardTop: cardBox?.top ?? Number.NaN,
      cardBottom: cardBox?.bottom ?? Number.NaN,
      titleTop: title?.top ?? Number.NaN,
      titleBottom: title?.bottom ?? Number.NaN,
    };
  });
}

/** Whether a press on the first card's facts line, and on its drawing, lands on its link. */
async function pressesOnFirstCard(page: Page): Promise<{ facts: boolean; art: boolean }> {
  return page.evaluate(() => {
    const card = document.querySelector<HTMLElement>('main [data-oyl-built-in]');
    card?.scrollIntoView({ block: 'center' });
    const link = card?.querySelector('a[data-oyl-select]');
    const at = (element: Element | null | undefined): boolean => {
      if (element === null || element === undefined || link === null || link === undefined) {
        return false;
      }
      const box = element.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width * 0.75, box.top + box.height / 2);
      return hit !== null && link.contains(hit);
    };
    return {
      facts: at(card?.querySelector('.oyl-workout-card__facts')),
      art: at(card?.querySelector('.oyl-shape-card__art')),
    };
  });
}

test.describe('#3665 — the Workouts lists’ compact cards', () => {
  /**
   * #3838: the threshold card is in the screen's header, on the title's row:
   * its box inside the title's, so it costs the row nothing and the first
   * built-in nothing. A card that wrapped under the title, or one taller than
   * the title's line, would be outside it.
   */
  function cardOnTheTitlesRow(read: Awaited<ReturnType<typeof builtInList>>, link: string): void {
    expect(read.cardLink, 'the threshold card').toBe(link);
    expect(read.cardTop).toBeGreaterThanOrEqual(read.titleTop - 1);
    expect(read.cardBottom).toBeLessThanOrEqual(read.titleBottom + 1);
  }

  const RIDERS = [
    ['with no threshold', 'data=populated', 'Find your threshold'],
    ['with a threshold', 'data=populated&threshold=230', 'Test my threshold'],
  ] as const;

  for (const [rider, query, link] of RIDERS) {
    test(`the first built-in starts on the tablet’s first screen with the threshold card, the filters on one row, ${rider}`, async ({
      page,
    }) => {
      await open(page, TABLET_IN_THE_SHELL, query);
      await visit(page, routeById('workouts'), BUILT_INS);
      const read = await builtInList(page);
      console.log(
        `[#3665] 1280×800, ${rider}: first built-in at y ${read.firstTop.toFixed(0)} ` +
          `(700 before), filters on ${String(read.filterRows)} row(s); [#3838] the ` +
          `threshold card at y ${read.cardTop.toFixed(0)}–${read.cardBottom.toFixed(0)}, the ` +
          `title at y ${read.titleTop.toFixed(0)}–${read.titleBottom.toFixed(0)}`,
      );
      expect(read.cards).toBeGreaterThan(50);
      expect(read.filterRows, 'the filters are not on one row').toBe(1);
      cardOnTheTitlesRow(read, link);
      expect(read.firstTop).toBeLessThan(FIRST_BUILT_IN_ABOVE);
    });
  }

  /*
   * #3838: the whole threshold card is its link's target, as a workout card
   * is: a press on its threshold, beside the link, lands on the link. The
   * control strips the link's `::after` cover, and the same press must miss.
   */
  test('#3838: a press anywhere on the threshold card opens it; without the link’s cover it would not', async ({
    page,
  }) => {
    await open(page, TABLET_IN_THE_SHELL, 'data=populated&threshold=230');
    await visit(page, routeById('workouts'), BUILT_INS);
    const pressOnFact = () =>
      page.evaluate(() => {
        const fact = document.querySelector('main [data-oyl-threshold-fact]');
        const link = document.querySelector('main [data-oyl-threshold-card] a');
        if (fact === null || link === null) return false;
        const box = fact.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return hit !== null && link.contains(hit);
      });
    expect(await pressOnFact()).toBe(true);
    await page.addStyleTag({
      content: '.oyl-threshold-card > a::after { content: none !important; }',
    });
    expect(await pressOnFact()).toBe(false);
  });

  /*
   * #3784: with any ONE filter chosen the first card still starts above
   * y = 480 at 1280×800, for both riders. Before it, choosing *Threshold
   * tests* widened the category select past the 360 px pane's row, wrapping
   * the heart-rate box to a second row, and *Clear filters* took a line of its
   * own under the caption: the first card was at y 576. Every category, every
   * length and the heart-rate box, each alone, on one page by its address.
   */
  const SINGLE_FILTERS: readonly string[] = [
    ...BUILT_IN_CATEGORIES.map((category) => `category=${category}`),
    ...LENGTH_CHOICES.map((length) => `length=${String(length)}`),
    'heart-rate=yes',
  ];

  for (const [rider, query, link] of RIDERS) {
    test(`#3784: with any one filter chosen the first built-in stays on the tablet’s first screen, ${rider}`, async ({
      page,
    }) => {
      await open(page, TABLET_IN_THE_SHELL, query);
      const seen: string[] = [];
      const below: string[] = [];
      for (const filter of SINGLE_FILTERS) {
        await visit(page, routeById('workouts'), `${BUILT_INS}&${filter}`);
        const read = await builtInList(page);
        const clear = page.locator('main a', { hasText: 'Clear filters' });
        const clearTop = (await clear.boundingBox())?.y ?? Number.NaN;
        const line =
          `${filter}: first built-in at y ${read.firstTop.toFixed(0)}, filters on ` +
          `${String(read.filterRows)} row(s), Clear filters at y ${clearTop.toFixed(0)}`;
        seen.push(line);
        // Every one alone leaves a card to measure, and *Clear filters* is on
        // the screen above it, or the bound held over nothing.
        expect(read.cards, `${filter}: no card`).toBeGreaterThan(0);
        expect(await clear.count(), `${filter}: no Clear filters`).toBe(1);
        // #3838: and the threshold card stays in the header with every one.
        if (
          !(read.firstTop < FIRST_BUILT_IN_ABOVE) ||
          read.filterRows !== 1 ||
          !(clearTop < read.firstTop) ||
          read.cardLink !== link
        ) {
          below.push(line);
        }
      }
      console.log(`[#3784] 1280×800, ${rider}:\n  ${seen.join('\n  ')}`);
      expect(below).toEqual([]);
    });
  }

  test('the built-ins are under eight screens on a phone, published', async ({ page }) => {
    await open(page, PHONE);
    await visit(page, routeById('workouts'), BUILT_INS);
    const read = await builtInList(page);
    const screens = read.listHeight / PHONE.height;
    console.log(
      `[#3665] 390×844: ${String(read.cards)} built-ins, list ${read.listHeight.toFixed(0)} px ` +
        `(${screens.toFixed(2)} screens; 18,660 px and 22 before), tallest card ` +
        `${read.tallestCard.toFixed(1)} px, page ${String(read.page)} px, first card at y ` +
        `${read.firstTop.toFixed(0)}`,
    );
    test.info().annotations.push({
      type: 'built-in-list-height',
      description: `${read.listHeight.toFixed(0)} px at 390×844, ${screens.toFixed(2)} screens`,
    });
    expect(read.listHeight).toBeLessThan(8 * PHONE.height);
  });

  for (const theme of THEMES) {
    test(`the profile is 4rem on its own surface well, its rule labelled, in the ${theme} palette`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme });
      await open(page, PHONE);
      await visit(page, routeById('workouts'), BUILT_INS);
      const colours = paletteColours(theme);
      const read = await builtInList(page);
      expect(read.artHeight).toBeCloseTo(4 * read.rootFont, 0);
      expect(read.well).toBe(rgbOf(colours.surface));
      expect(read.card).toBe(rgbOf(colours.surfaceRaised));
      expect(read.well).not.toBe(read.card);
      expect(read.labelText).toBe('100%');
      // The rule is a third of the drawing down from its top (100 % of 150 %),
      // and the label's foot sits on it.
      expect(Math.abs(read.ruleY - read.svgTop - read.svgHeight / 3)).toBeLessThanOrEqual(1.5);
      expect(Math.abs(read.labelBottom - read.ruleY)).toBeLessThanOrEqual(2);
    });
  }

  test('a press anywhere on the card opens it; without the link’s cover it would not', async ({
    page,
  }) => {
    await open(page, PHONE);
    await visit(page, routeById('workouts'), BUILT_INS);
    expect(await pressesOnFirstCard(page)).toEqual({ facts: true, art: true });
    await page.addStyleTag({
      content: '.oyl-workout-card a[data-oyl-select]::after { content: none !important; }',
    });
    expect(await pressesOnFirstCard(page)).toEqual({ facts: false, art: false });
  });

  for (const [name, viewport, large] of [
    ['at 320 px', REFLOW, false],
    ['at twice the text size on a phone', PHONE, true],
  ] as const) {
    test(`nothing scrolls sideways ${name}`, async ({ page }) => {
      await open(page, viewport);
      if (large) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      for (const hash of [BUILT_INS, hrefFor(routeById('workouts'))]) {
        await visit(page, routeById('workouts'), hash);
        const read = await builtInList(page);
        expect(read.overflow, `${hash} scrolls sideways ${name}`).toBeLessThanOrEqual(0);
        if (hash === BUILT_INS) {
          expect(read.artHeight).toBeCloseTo(4 * read.rootFont, 0);
        }
      }
    });
  }
});

/**
 * #3666 — a saved workout's detail, measured: the profile first and large,
 * and *Export* and *Delete* short, on one row.
 *
 * - **At 1280×800 the profile is at least 160 px tall** (96 before) and its
 *   top is in the top half of the screen, above y = 400.
 * - **Both actions on one row, each under 200 px wide** (about 555 px each
 *   before, when their labels repeated the workout's long name).
 * - **At 390×844 and at twice the text size** nothing scrolls sideways, the
 *   profile keeps at least 120 px, and no two of its labels overlap.
 */
async function workoutDetail(page: Page) {
  return page.evaluate(() => {
    const detail = document.querySelector('main .oyl-selected');
    const plot = detail?.querySelector<HTMLElement>('.oyl-profile-chart__plot');
    const buttons = [
      ...(detail?.querySelectorAll<HTMLElement>('.oyl-workout-actions button') ?? []),
    ].map((button) => {
      const box = button.getBoundingClientRect();
      // The word drawn on it; its hidden name repeats that word (#4663).
      const text = button.querySelector('[aria-hidden="true"]')?.textContent ?? '';
      return { text, top: box.top, width: box.width, height: box.height };
    });
    const boxes = (selector: string) =>
      [...(detail?.querySelectorAll<HTMLElement>(selector) ?? [])].map((label) => {
        const box = label.getBoundingClientRect();
        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
      });
    const overlapping = (list: ReturnType<typeof boxes>): number =>
      list.filter((a, index) =>
        list
          .slice(index + 1)
          .some(
            (b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom,
          ),
      ).length;
    const box = plot?.getBoundingClientRect();
    return {
      plotTop: box?.top ?? Number.NaN,
      plotHeight: box?.height ?? Number.NaN,
      buttons,
      overlaps:
        overlapping(boxes('.oyl-profile-chart__scale > .oyl-profile-chart__label')) +
        overlapping(boxes('.oyl-profile-chart__axis > .oyl-profile-chart__label')),
      labels: detail?.querySelectorAll('.oyl-profile-chart__label').length ?? 0,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
}

test.describe('#3666 — a saved workout’s detail', () => {
  const workouts = routeById('workouts');

  test('at 1280×800 the profile is at least 160 px tall in the top half, and the actions are short, on one row', async ({
    page,
  }) => {
    await open(page, TABLET_IN_THE_SHELL);
    await visit(page, workouts, hrefForSelection(workouts, await selectionOf(page, workouts)));
    const read = await workoutDetail(page);
    console.log(
      `[#3666] 1280×800: profile ${read.plotHeight.toFixed(0)} px tall (96 before) at y ` +
        `${read.plotTop.toFixed(0)}; actions ${read.buttons
          .map(({ width }) => `${width.toFixed(0)} px`)
          .join(' and ')} wide (about 555 px each before)`,
    );
    expect(read.plotHeight).toBeGreaterThanOrEqual(160);
    expect(read.plotTop).toBeLessThan(400);
    expect(read.buttons.map(({ text }) => text)).toEqual(['Export', 'Delete']);
    expect(
      Math.abs((read.buttons[0]?.top ?? 0) - (read.buttons[1]?.top ?? Number.NaN)),
    ).toBeLessThanOrEqual(1);
    for (const { width, height } of read.buttons) {
      expect(width).toBeLessThan(200);
      expect(height).toBeGreaterThanOrEqual(44);
    }
  });

  for (const [name, large] of [
    ['390×844', false],
    ['390×844, text 200 %', true],
  ] as const) {
    test(`at ${name} nothing scrolls sideways and no profile label overlaps another`, async ({
      page,
    }) => {
      await open(page, PHONE);
      if (large) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      await visit(page, workouts, hrefForSelection(workouts, await selectionOf(page, workouts)));
      const read = await workoutDetail(page);
      expect(read.labels).toBeGreaterThan(3);
      expect(read.overflow).toBeLessThanOrEqual(0);
      expect(read.overlaps).toBe(0);
      expect(read.plotHeight).toBeGreaterThanOrEqual(120);
    });
  }
});

/**
 * #3671 — the workout builder on a grid, measured: in "Add a block" every
 * label's left edge is its control's, the controls of one grid row share a
 * top, every box is the steppers' 44 px, and the profile's frame is there
 * before the first block, so adding it does not move *Add block*. On a phone,
 * and at twice the text size, the grid is one column and nothing scrolls
 * sideways.
 */
async function builderForm(page: Page) {
  return page.evaluate(() => {
    const form = document.querySelector('form[aria-label="Add a block"]');
    const cells = [...(form?.querySelectorAll<HTMLElement>('.oyl-form-grid__field') ?? [])].map(
      (cell) => {
        const label = cell.querySelector('label')?.getBoundingClientRect();
        const control = cell.querySelector('.oyl-stepper, select, input')?.getBoundingClientRect();
        const box = cell.getBoundingClientRect();
        return {
          text: cell.querySelector('label')?.textContent ?? '',
          cellLeft: box.left,
          cellTop: box.top,
          labelLeft: label?.left ?? Number.NaN,
          labelBottom: label?.bottom ?? Number.NaN,
          controlLeft: control?.left ?? Number.NaN,
          controlTop: control?.top ?? Number.NaN,
        };
      },
    );
    const boxes = [
      ...document.querySelectorAll<HTMLElement>(
        'form[aria-label="Save this workout"] input, form[aria-label="Add a block"] input, form[aria-label="Add a block"] select',
      ),
    ].map((each) => ({ id: each.id, height: each.getBoundingClientRect().height }));
    const add = [...(form?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent === 'Add block',
    );
    return {
      cells,
      boxes,
      // From the builder's own heading: the builder scrolls in a pane of its
      // own (#2125), and pressing *Add block* may scroll it.
      addBlockY:
        (add?.getBoundingClientRect().top ?? Number.NaN) -
        (document.querySelector('#oyl-create-heading')?.getBoundingClientRect().top ?? Number.NaN),
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
}

test.describe('#3671 — the workout builder on a grid', () => {
  const workouts = routeById('workouts');

  test('at 1280×800 every label is over its control, a row shares a top, every box is 44 px, and the first block moves nothing', async ({
    page,
  }) => {
    await open(page, TABLET_IN_THE_SHELL);
    await visit(page, workouts, hrefFor(workouts));
    const before = await builderForm(page);
    console.log(`[#3671] 1280×800: ${JSON.stringify(before)}`);
    expect(before.cells.map(({ text }) => text)).toEqual([
      'Kind',
      'Minutes',
      'Target, % of threshold',
      'Label, optional',
    ]);
    for (const cell of before.cells) {
      expect(Math.abs(cell.labelLeft - cell.controlLeft), cell.text).toBeLessThanOrEqual(1);
      // Over it, not beside it.
      expect(cell.controlTop, cell.text).toBeGreaterThanOrEqual(cell.labelBottom - 1);
    }
    // More than one cell on a row, or this measured a column.
    const rows = new Map<number, number[]>();
    for (const cell of before.cells) {
      const row = rows.get(Math.round(cell.cellTop)) ?? [];
      row.push(cell.controlTop);
      rows.set(Math.round(cell.cellTop), row);
    }
    expect(Math.max(...[...rows.values()].map((row) => row.length))).toBeGreaterThan(1);
    for (const row of rows.values()) {
      expect(Math.max(...row) - Math.min(...row)).toBeLessThanOrEqual(1);
    }
    for (const { id, height } of before.boxes) {
      expect(height, id).toBeGreaterThanOrEqual(44);
    }

    const form = page.locator('form[aria-label="Add a block"]');
    await form.locator('#block-minutes').fill('10');
    await form.locator('#block-percent').fill('60');
    await form.getByRole('button', { name: 'Add block', exact: true }).click();
    await page.locator('.oyl-builder-blocks__row').first().waitFor();
    const after = await builderForm(page);
    console.log(
      `[#3671] 1280×800: Add block at y ${before.addBlockY.toFixed(1)} before the first block, ` +
        `${after.addBlockY.toFixed(1)} after`,
    );
    expect(Math.abs(after.addBlockY - before.addBlockY)).toBeLessThanOrEqual(1);
  });

  // #4542: above the form, a block's words that wrapped, a summary that
  // wrapped under "This workout" or a zone key taller than the empty sentence
  // moved *Add block* by up to 252 px, and cutting the words to make a row fit
  // hid them. The list is under the form now: nothing moves, nothing is cut.
  // `long`: "10 × 1 h 30 min at 110%, 1 h 30 min at 50%", which takes at least
  // three lines at 200 % on a phone, so a two-line clamp would cut it.
  for (const [name, viewport, large, kind, long] of [
    ['1280×800, an intervals block', TABLET_IN_THE_SHELL, false, 'intervals', false],
    ['1280×800, a ramp block', TABLET_IN_THE_SHELL, false, 'ramp', false],
    ['390×844, a steady block', PHONE, false, 'steady', false],
    ['390×844, an intervals block', PHONE, false, 'intervals', false],
    ['390×844 at text 200 %, an intervals block', PHONE, true, 'intervals', false],
    ['390×844 at text 200 %, a ramp block', PHONE, true, 'ramp', false],
    ['390×844 at text 200 %, a long intervals block', PHONE, true, 'intervals', true],
  ] as const) {
    test(`at ${name}, the first block moves nothing and every word of it shows`, async ({
      page,
    }) => {
      await open(page, viewport);
      if (large) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      await visit(page, workouts, hrefFor(workouts));
      const form = page.locator('form[aria-label="Add a block"]');
      await form.locator('#block-kind').selectOption(kind);
      await form.locator('#block-minutes').fill(long ? '90' : kind === 'intervals' ? '3' : '10');
      await form.locator('#block-percent').fill(kind === 'intervals' ? '110' : '60');
      if (kind === 'ramp') await form.locator('#block-to-percent').fill('90');
      if (kind === 'intervals') {
        await form.locator('#block-repeats').fill(long ? '10' : '5');
        await form.locator('#block-easy-minutes').fill(long ? '90' : '2');
        await form.locator('#block-easy-percent').fill('50');
      }
      const before = await builderForm(page);
      await form.getByRole('button', { name: 'Add block', exact: true }).click();
      await page.locator('.oyl-builder-blocks__row').first().waitFor();
      const after = await builderForm(page);
      const row = await page
        .locator('.oyl-builder-blocks__row')
        .first()
        .evaluate((element) => {
          const size = (selector: string) => {
            const each = element.querySelector<HTMLElement>(selector);
            return {
              text: each?.textContent ?? '',
              width: each?.clientWidth ?? 0,
              height: each?.clientHeight ?? 0,
              scrollWidth: each?.scrollWidth ?? Number.NaN,
              scrollHeight: each?.scrollHeight ?? Number.NaN,
            };
          };
          return {
            list: element.getBoundingClientRect().width,
            kind: size('.oyl-builder-blocks__kind'),
            words: size('.oyl-builder-blocks__text'),
            line: parseFloat(
              getComputedStyle(element.querySelector('.oyl-builder-blocks__text') ?? element)
                .lineHeight,
            ),
          };
        });
      console.log(
        `[#4542] ${name}: Add block at y ${before.addBlockY.toFixed(1)} before, ` +
          `${after.addBlockY.toFixed(1)} after; words ${String(row.words.width)}×` +
          `${String(row.words.height)} of a ${row.list.toFixed(0)} px row, kind ${String(row.kind.width)} px`,
      );
      expect(Math.abs(after.addBlockY - before.addBlockY)).toBeLessThanOrEqual(1);
      for (const part of [row.words, row.kind]) {
        expect(part.text.length, part.text).toBeGreaterThan(0);
        expect(part.width, part.text).toBeGreaterThan(0);
        // Nothing cut: the whole text is inside the box it shows in.
        expect(part.scrollHeight, part.text).toBeLessThanOrEqual(part.height);
        expect(part.scrollWidth, part.text).toBeLessThanOrEqual(part.width);
      }
      // The case a two-line clamp would cut really needs three lines.
      if (long) expect(row.words.scrollHeight).toBeGreaterThan(row.line * 2.5);
      // The words keep most of the row, whatever the text size.
      expect(row.words.width).toBeGreaterThanOrEqual(row.list * 0.75);
      expect(after.overflow).toBeLessThanOrEqual(0);
    });
  }

  for (const [name, large] of [
    ['390×844', false],
    ['390×844, text 200 %', true],
  ] as const) {
    test(`at ${name} the grid is one column and nothing scrolls sideways`, async ({ page }) => {
      await open(page, PHONE);
      if (large) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      await visit(page, workouts, hrefFor(workouts));
      const read = await builderForm(page);
      expect(read.cells.length).toBeGreaterThan(3);
      const lefts = new Set(read.cells.map(({ cellLeft }) => Math.round(cellLeft)));
      expect(lefts.size).toBe(1);
      expect(read.overflow).toBeLessThanOrEqual(0);
    });
  }
});
