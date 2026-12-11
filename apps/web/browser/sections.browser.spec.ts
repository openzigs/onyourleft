// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Tablet layouts that use the space — #1014, epic #935 Phase 2, measured in
 * the pinned Chromium.
 *
 * Every route `shell/routes.ts` §`ALL_ROUTES` declares `sections` — imported,
 * never listed here (#142's rule) — is opened in `reflow.html` (the real
 * `AppShell` over `testing/populated-shell.tsx`'s fixtures, #660) on the
 * owner's tablet in the shell, both ways up with the #439 insets applied to
 * the engine, and its sections are counted into columns: the distinct left
 * edges of `.oyl-sections`' children that do not span it. And the detail
 * panes of Routes and Workouts, which are columned by their pane's own
 * container query rather than by `main`'s.
 *
 * What is held:
 *
 * - **Landscape uses the width.** On every `sections` route `main` reaches
 *   the viewport's right edge rather than stopping at the reading measure, its
 *   sections lie in at least two columns, and Devices' garage (#942) holds at
 *   least three cards in a row — two was all the measure left it.
 * - **Upright, two columns where content allows.** Every `sections` route but
 *   these: Devices, whose garage was already two cards wide upright, and the
 *   screens #2190 made a pair ({@link PAIRED_BY_2190}), one column upright by
 *   design. (Settings was one until #3642 made it a list–detail route.)
 * - **The line under the title keeps the reading measure** wherever `main`
 *   dropped it, and in landscape so does every paragraph and notice outside
 *   the sections (#2335: a Games course picker's ran 1160 px wide).
 * - **A phone is unchanged**: one column on every one of these routes.
 * - **The detail panes**: Routes with nothing chosen and with a route chosen,
 *   and Workouts with nothing chosen, in two columns both ways up.
 * - **Rows, read across** (#1014's review). On every `sections` route at the
 *   tablet both ways up, the sections of one row start level, and the first
 *   section of the next row starts no lower than the tallest section of the
 *   row before ends plus one gap — and no higher than it ends. That is the
 *   row-major property: a rider reads across a row and on to the next, never
 *   1500 px down one column and back up for the second, which is what CSS
 *   columns did (Files 2287 px tall at 1280×800). Each route's height is
 *   published under the grid and under the columns it replaced.
 *
 * - **The Games tab's three screens** (#2292, held since #2335): the Games
 *   page's two cards in `--halves`' two tracks, and each course picker's
 *   courses — two in the fixture — in columns from the pane's 40rem. The
 *   Delivery picker is opened with the realistic world chosen
 *   ({@link REALISTIC_WORLD_FOR}), because in the standard world it lists no
 *   course at all: it says a round needs the realistic world. That page is
 *   measured too, with the standard world stored as chosen (#4241).
 *
 * - **No section dwarfs its row** (#1026). #1025 measured one card of
 *   Settings at 1959 px beside one of 500 (3.9×) and Files' erase panel at
 *   1822 px beside 421 (4.3×), and #1026 split both and held Files' rows in
 *   landscape to twice the shortest. Every route's rows are still published
 *   both ways up, and none is held: the two screens #1026 split are each a
 *   list beside one chosen part now — Settings' groups since #3642, Files'
 *   jobs since #3648 — so neither has a row of sections to balance, and the
 *   limit went with Files, its last route, and so did its control.
 *
 * What is NOT held here, because other gates already hold it unchanged by
 * #1014: the first control above the fold with the 50 px floor both ways up
 * (`controls-first.browser.spec.ts`), reflow at 320 px and on a phone on its
 * side (`reflow.browser.spec.ts`), the list–detail panes (`list-detail`), and
 * the kept-visible text (`a11y/kept-visible.a11y.test.tsx`). The grid places
 * the sections in the DOM's order with no `dense` packing, so the tab order is
 * not something this layout can change; the visual order is row-major, which
 * is what the rows check holds.
 *
 * ## The controls
 *
 * - `?sections=prose` puts the `sections` routes of the real table back on the
 *   reading measure, so `main` is no container. Every route must then fail:
 *   one column, `main` short of the edge, a garage two cards wide.
 * - `?sections=uncontained` takes the container off the detail pane. Each
 *   detail pane must then be one column.
 * - `?sections=columns` deletes the grid through the CSSOM and puts back
 *   #1014's first cut, CSS columns. Every route the grid lays in two or more
 *   rows of two or more columns must then fail the rows check.
 */

import { expect, test, type Page } from '@playwright/test';

import { writeRealisticWorldChoice } from '../src/game/world-preference';
import { RIDE_ROUTE_IDS } from '../src/shell/route-motion';
import {
  ALL_ROUTES,
  DELIVERY_COURSES_ROUTE,
  hrefFor,
  type RouteDefinition,
  type RouteId,
} from '../src/shell/routes';

import {
  applyInsets,
  NO_INSETS,
  PIXEL_TABLET_LANDSCAPE_INSETS,
  PIXEL_TABLET_PORTRAIT_INSETS_ASSUMED,
  resolvedInsets,
  type Insets,
} from './insets';
import { NIGHTLY } from './nightly';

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
const TABLET_UPRIGHT: Viewport = {
  name: 'tablet upright 800×1280, insets 36/32 (assumed)',
  width: 800,
  height: 1280,
  insets: PIXEL_TABLET_PORTRAIT_INSETS_ASSUMED,
};
const PHONE: Viewport = { name: 'phone 390×844', width: 390, height: 844, insets: NO_INSETS };

const SECTIONS = ALL_ROUTES.filter((route) => route.layout === 'sections');

/**
 * The screens #2190 made a pair (`.oyl-sections--pair`, `theme.css`), which
 * are one column upright by design: `RouteBuilderView` and, unembedded,
 * `ActivityDetailView` are the only views that render the class. The upright
 * case below checks the page against this list both ways.
 */
const PAIRED_BY_2190: readonly string[] = ['route-builder', 'activity-detail'];

/**
 * The screens in `.oyl-sections--halves` (#2197): two tracks and never three.
 * Analysis and Segments choose it by what they hold; the Games page (#2292)
 * always, for its two cards; Credits (#3360) always, for the two sections
 * beside its lists of works, which span.
 */
const HALVES: readonly string[] = ['analysis', 'credits', 'games', 'segments'];

/** Upright, these keep one column of sections — and why is in the file header. */
const ONE_COLUMN_UPRIGHT: readonly string[] = ['devices', ...PAIRED_BY_2190];

/** Within this of the viewport's right edge counts as reaching it: `main`'s own padding. */
const EDGE_SLACK_PIXELS = 32;

/**
 * The detail panes #1014 columns, as `#/<route>` or `#/<route>/selected/<id>`.
 * Routes with nothing chosen is not one since #1442: its second group, the
 * sharing warning, is said beside a chosen route only, so the import is that
 * pane's one group.
 */
const DETAIL_PANES = [
  { route: 'routes', selected: true },
  { route: 'workouts', selected: false },
] as const;

/** One child of `.oyl-sections`, in DOM order. */
interface SectionBox {
  readonly top: number;
  readonly bottom: number;
  /** Across every column: a title, or a section holding a table. */
  readonly spans: boolean;
}

/** What a screen of sections lays out, read back from the engine. */
interface SectionsLayout {
  readonly h1: string | null;
  /** Distinct left edges of the children of `.oyl-sections` that span no columns. */
  readonly columns: number;
  /** #2197: the tracks of `.oyl-sections`' grid that take width, or 0 where it is no grid. */
  readonly tracks: number;
  /** How many children were counted — a page that rendered none has no columns either. */
  readonly counted: number;
  /** The most of Devices' garage cards that share one row, or `null` with no garage. */
  readonly garageRow: number | null;
  /** `main`'s right edge, against the viewport's width. */
  readonly mainRight: number;
  readonly viewportWidth: number;
  /** The line under the title: its width, and the `max-width` it is held to. */
  readonly summaryWidth: number | null;
  readonly summaryMaxWidth: string | null;
  /**
   * #2335: the paragraphs and notices in `main` outside its sections that are
   * wider than the line under the title is held to, in words. The measure is
   * dropped for `main`, never for its prose.
   */
  readonly wideProse: readonly string[];
  /** Every child with a box, in DOM order. */
  readonly boxes: readonly SectionBox[];
  /** `.oyl-sections`' row gap in pixels; 0 where it is `normal` (columns). */
  readonly rowGap: number;
  /** `.oyl-sections`' own height, and the document's. */
  readonly sectionsHeight: number;
  readonly pageHeight: number;
}

async function open(
  page: Page,
  viewport: Viewport,
  control = '',
  data: 'populated' | 'empty' = 'populated',
): Promise<void> {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await applyInsets(page, viewport.insets);
  // `bluetooth=available` so Devices renders its garage (#699's review, N4);
  // no other route reads it.
  const response = await page.goto(`/reflow.html?data=${data}&bluetooth=available${control}`);
  expect(
    response?.status(),
    'reflow.html did not load — is it named in vite.browser.config.ts build.rollupOptions.input?',
  ).toBe(200);
  await page.waitForFunction(() => window.__oylReflow !== undefined);
  expect(await page.evaluate(() => window.__oylReflow?.errors)).toEqual([]);
  expect(await page.evaluate(() => window.__oylReflow?.ready)).toBe(true);
  expect(await resolvedInsets(page)).toEqual(viewport.insets);
}

/**
 * The page that is opened with the realistic world chosen — #2335. In the
 * standard world, which the harness chose by storing nothing until #3523, the
 * Delivery picker lists no course (DL6) and says so, so there would be no
 * sections to measure. Since #3523 nothing stored is the realistic world, and
 * the choice is still stored, as the Settings switch stores it, so that this
 * page is measured in it whatever the default is.
 */
const REALISTIC_WORLD_FOR = hrefFor(DELIVERY_COURSES_ROUTE);

/** The entry {@link writeRealisticWorldChoice} stores for `chosen`, as a key and a value. */
function worldChoiceEntry(chosen: boolean): readonly [string, string] {
  let stored: readonly [string, string] | undefined;
  writeRealisticWorldChoice(
    {
      getItem: () => null,
      setItem: (key, value) => {
        stored = [key, value];
      },
    },
    chosen,
  );
  if (stored === undefined) throw new Error('the world choice stored nothing');
  return stored;
}

/** The entry for the realistic world chosen, as the Settings switch turned on stores it. */
const REALISTIC_WORLD_CHOSEN = worldChoiceEntry(true);

/**
 * The entry for the standard world chosen, as the Settings switch turned off
 * stores it — #4241. Since #3523 (ADR 0108) nothing stored is the realistic
 * world, so a page measured "in the standard world" must store this: opened
 * with nothing stored, the Delivery picker listed the fixture's two courses.
 */
const STANDARD_WORLD_CHOSEN = worldChoiceEntry(false);

/**
 * Opens `hash` and reads the sections inside `root` (a selector) back from the
 * engine — with `world`'s entry stored as the page opens and removed after, or
 * nothing stored where it is `undefined`.
 */
async function layoutAt(
  page: Page,
  hash: string,
  root: string,
  world = hash === REALISTIC_WORLD_FOR ? REALISTIC_WORLD_CHOSEN : undefined,
): Promise<SectionsLayout> {
  if (world !== undefined) {
    await page.evaluate(([key, value]) => {
      localStorage.setItem(key, value);
    }, world);
  }
  const seen = await page.evaluate(async (target) => window.__oylReflow?.visit(target), hash);
  if (world !== undefined) {
    await page.evaluate(([key]) => {
      localStorage.removeItem(key);
    }, world);
  }
  expect(seen?.settledWithinPatience, `${hash} did not settle`).toBe(true);
  expect(seen?.errors, `${hash} raised an error`).toEqual([]);
  return readLayout(page, root);
}

/** Reads the sections inside `root` (a selector) back from the engine, as the page stands. */
async function readLayout(page: Page, root: string): Promise<SectionsLayout> {
  return page.evaluate((selector): SectionsLayout => {
    const main = document.querySelector('main');
    const scope = document.querySelector(selector);
    const grid = scope?.querySelector('.oyl-sections') ?? null;
    const lefts = new Set<number>();
    const boxes: SectionBox[] = [];
    let counted = 0;
    if (grid !== null) {
      for (const child of grid.children) {
        const box = child.getBoundingClientRect();
        if (box.width === 0 || box.height === 0) {
          continue;
        }
        // Spanning every column (a title, a table) is not a column: a grid
        // track `1 / -1`, or the first cut's `column-span: all` (the control).
        const style = getComputedStyle(child);
        const spans =
          (getComputedStyle(grid).display === 'grid' && style.gridColumnEnd === '-1') ||
          style.columnSpan === 'all';
        boxes.push({ top: box.top + window.scrollY, bottom: box.bottom + window.scrollY, spans });
        if (spans) {
          continue;
        }
        counted += 1;
        lefts.add(Math.round(box.left));
      }
    }
    const rowGap = grid === null ? 0 : Number.parseFloat(getComputedStyle(grid).rowGap) || 0;
    // The engine resolves the template to one length a track ("371px 371px").
    // A track `auto-fit` folded away is "0px" (#2335: the Games course list,
    // "572px 572px 0px"): it takes no width, so it is no empty column.
    const tracks =
      grid === null || getComputedStyle(grid).display !== 'grid'
        ? 0
        : getComputedStyle(grid)
            .gridTemplateColumns.split(' ')
            .filter((track) => track !== '' && Number.parseFloat(track) > 0).length;
    let garageRow: number | null = null;
    const cards = [...document.querySelectorAll('main .oyl-pairing > li')];
    if (cards.length > 0) {
      const rows = new Map<number, number>();
      for (const card of cards) {
        const top = Math.round(card.getBoundingClientRect().top);
        rows.set(top, (rows.get(top) ?? 0) + 1);
      }
      garageRow = Math.max(...rows.values());
    }
    const summary = document.querySelector('main > .oyl-view-head > h1 + p');
    const measure =
      summary === null
        ? Number.POSITIVE_INFINITY
        : Number.parseFloat(getComputedStyle(summary).maxWidth);
    // A pixel for the engine's rounding of the measure's `ch`, as below.
    const wideProse = [...(main?.querySelectorAll('p, .oyl-status') ?? [])]
      .filter((each) => each.closest('.oyl-sections') === null)
      .filter((each) => each.getBoundingClientRect().width > measure + 1)
      .map(
        (each) =>
          `${String(Math.round(each.getBoundingClientRect().width))} px: ` +
          `"${(each.textContent ?? '').trim().slice(0, 40)}"`,
      );
    return {
      h1: document.querySelector('main > .oyl-view-head > h1')?.textContent ?? null,
      columns: lefts.size,
      tracks,
      counted,
      garageRow,
      mainRight: main?.getBoundingClientRect().right ?? 0,
      viewportWidth: window.innerWidth,
      summaryWidth: summary?.getBoundingClientRect().width ?? null,
      summaryMaxWidth: summary === null ? null : getComputedStyle(summary).maxWidth,
      wideProse,
      boxes,
      rowGap,
      sectionsHeight: grid?.getBoundingClientRect().height ?? 0,
      pageHeight: document.documentElement.scrollHeight,
    };
  }, root);
}

/** A pixel for the engine's rounding of a box's edges. */
const ROUNDING_PIXELS = 1;

/**
 * The rows `columns` columns make of `boxes` placed row by row in DOM order:
 * a spanning child is a row of its own, and any other fills the current row
 * until it holds `columns`. This is how the grid auto-places them with no
 * `dense`, so it is also the order a rider should read them in.
 */
function rowsOf(boxes: readonly SectionBox[], columns: number): SectionBox[][] {
  const rows: SectionBox[][] = [];
  let current: SectionBox[] = [];
  for (const box of boxes) {
    if (box.spans) {
      if (current.length > 0) rows.push(current);
      rows.push([box]);
      current = [];
      continue;
    }
    current.push(box);
    if (current.length === Math.max(columns, 1)) {
      rows.push(current);
      current = [];
    }
  }
  if (current.length > 0) rows.push(current);
  return rows;
}

/**
 * Every way `seen` is not row-major, in words: a row whose sections do not
 * start level, or a row that does not start between where the row before it
 * ends and one gap below that. Empty when it is.
 */
function rowMajorFaults(seen: SectionsLayout): string[] {
  // One column is a stack, whatever its margins: there is no row to read across.
  if (seen.columns < 2) return [];
  const rows = rowsOf(seen.boxes, seen.columns);
  const faults: string[] = [];
  rows.forEach((row, index) => {
    const tops = row.map((box) => box.top);
    const spread = Math.max(...tops) - Math.min(...tops);
    if (spread > ROUNDING_PIXELS) {
      faults.push(
        `row ${String(index + 1)}'s sections start ${String(Math.round(spread))} px apart`,
      );
    }
    const before = rows[index - 1];
    if (before === undefined) return;
    const ends = Math.max(...before.map((box) => box.bottom));
    const starts = Math.min(...tops);
    if (starts > ends + seen.rowGap + ROUNDING_PIXELS || starts < ends - ROUNDING_PIXELS) {
      faults.push(
        `row ${String(index + 1)} starts ${String(Math.round(starts - ends))} px from the end of ` +
          `row ${String(index)} (gap ${String(seen.rowGap)} px)`,
      );
    }
  });
  return faults;
}

/** Rows of two or more sections side by side, which is what a row check can say anything about. */
function hasSideBySideRows(seen: SectionsLayout): boolean {
  const rows = rowsOf(seen.boxes, seen.columns);
  return seen.columns >= 2 && rows.filter((row) => row.length >= 2).length >= 2;
}

/**
 * That the page holds what a "one column" or "no faults" reading is about — #1132's
 * review (N1). Fewer than two columns and no row faults are both true of a `main`
 * with nothing in it, which is what a page still showing its `Suspense` fallback
 * is: three cases passed over exactly that. Every `sections` route lays out two or
 * more sections (Segments, the fewest, has 2 in landscape), except Devices, which
 * has none and is read by its garage, so it must have cards.
 */
function expectSomethingToCount(seen: SectionsLayout, label: string): void {
  if (seen.garageRow === null) {
    expect(seen.counted, `${label}: no sections to count`).toBeGreaterThanOrEqual(2);
  } else {
    expect(seen.garageRow, `${label}: no garage cards to count`).toBeGreaterThanOrEqual(1);
  }
}

/**
 * #2197: every track of the grid holds a section. Analysis laid out its two
 * column sections in three tracks at 1280×800 and left the third empty on
 * every row; a grid with more tracks than the tracks that hold a section is
 * that page. `columns` is the distinct left edges of the sections that do not
 * span, which is the tracks holding one. It does not catch a partial last row.
 */
function emptyTrackFault(seen: SectionsLayout): string | undefined {
  return seen.tracks > Math.max(seen.columns, 1)
    ? `${String(seen.tracks)} tracks, ${String(seen.columns)} holding a section`
    : undefined;
}

/**
 * #2197's review: the tracks can all hold a section and the last row still be
 * short, as three sections in two tracks leave one alone in row 2 beside an
 * empty cell. Held only where a screen has no section spanning between its
 * column sections, which is the first-run fixture of the two screens that
 * choose their tracks.
 */
function shortLastRowFault(seen: SectionsLayout): string | undefined {
  return seen.tracks > 0 && seen.counted % seen.tracks !== 0
    ? `${String(seen.counted)} sections in ${String(seen.tracks)} tracks leave a row short`
    : undefined;
}

/**
 * A route's address on the harness. Since #2067 a `sections` route can take a
 * parameter (a ride's own page), which only the harness's fixtures can name.
 */
async function hashOf(page: Page, route: RouteDefinition): Promise<string> {
  if (!route.path.split('/').some((segment) => segment.startsWith(':'))) {
    return hrefFor(route);
  }
  const parameter = await page.evaluate((id) => window.__oylReflow?.parameters[id], route.id);
  if (parameter === undefined) {
    throw new Error(`${route.id}: parameterised and the harness has no fixture id`);
  }
  return hrefFor(route, parameter);
}

/*
 * `.oyl-sections__fits-column` promises that the section's table fits one grid
 * track (#2195). Nothing else measures that: a table that gained a column would
 * scroll sideways in its column with every count above still green.
 */
async function fitsColumnOverflow(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLElement>('.oyl-sections__fits-column .oyl-scroll-region'),
    )
      .filter((region) => region.scrollWidth > region.clientWidth)
      .map((region) => `${String(region.scrollWidth)} > ${String(region.clientWidth)}`),
  );
}

/*
 * The two #1014 describes below run NIGHTLY since #1137, on the owner's ruling
 * of 2026-10-05 (`nightly.ts`). What stays required on these screens: #1014's
 * detail panes and #1026's row balance (below them), the first control above
 * the fold both ways up on the tablet (`controls-first`), and reflow at 320 px
 * and on a phone (`reflow`).
 */
test.describe('#1014 — a screen of sections uses a tablet’s width', { tag: NIGHTLY }, () => {
  test('the walk finds the screens #1014 names, and those #2067 and #2292 added', () => {
    expect(SECTIONS.map((route) => route.id).sort()).toEqual([
      'about',
      'activity-detail',
      'analysis',
      'camera',
      'credits',
      'delivery-courses',
      'devices',
      'games',
      'lap-race-courses',
      'more',
      'route-builder',
      'segments',
    ]);
  });

  test(`landscape — ${TABLET_IN_THE_SHELL.name}: columns, the full width, a measured line`, async ({
    page,
  }) => {
    await open(page, TABLET_IN_THE_SHELL);
    const report: string[] = [];
    for (const route of SECTIONS) {
      const seen = await layoutAt(page, await hashOf(page, route), 'main');
      expect(seen.h1, `${route.id} did not render its own page`).toBe(route.title);
      expect(
        await fitsColumnOverflow(page),
        `${route.id}: a section kept in one column scrolls sideways`,
      ).toEqual([]);
      report.push(
        `  ${route.id}: ${String(seen.columns)} columns of ${String(seen.counted)} sections` +
          ` in ${String(seen.tracks)} tracks` +
          `${seen.garageRow === null ? '' : `, garage ${String(seen.garageRow)} a row`}` +
          `, main ends ${String(Math.round(seen.viewportWidth - seen.mainRight))} px from the edge`,
      );
      expect(emptyTrackFault(seen), `${route.id}: a track holds no section`).toBeUndefined();
      expect(
        seen.viewportWidth - seen.mainRight,
        `${route.id}: main stops short of the viewport's edge`,
      ).toBeLessThanOrEqual(EDGE_SLACK_PIXELS);
      if (seen.garageRow === null) {
        expect(seen.columns, `${route.id}: its sections are not in columns`).toBeGreaterThanOrEqual(
          2,
        );
      } else {
        expect(
          seen.garageRow,
          `${route.id}: the garage is not three cards wide`,
        ).toBeGreaterThanOrEqual(3);
      }
      expect(
        seen.summaryMaxWidth,
        `${route.id}: the line under the title lost its measure`,
      ).not.toBe('none');
      // A pixel for the engine's rounding of the measure's `ch` to three places.
      expect(seen.summaryWidth ?? 0).toBeLessThanOrEqual(
        Number.parseFloat(seen.summaryMaxWidth ?? '0') + 1,
      );
      expect(seen.wideProse, `${route.id}: prose outside the sections left the measure`).toEqual(
        [],
      );
    }
    console.log(`[#1014] ${TABLET_IN_THE_SHELL.name}\n${report.join('\n')}`);
  });

  /**
   * #2194, item 6: which column of the pair each of the ride's analysis
   * sections sits in. Nothing else checks it: moving the power curve from the
   * first column to the second turned only the route-sentences record red,
   * and taking that record again would have hidden the move. So the curve, the
   * time in zone and the laps table are held inside the pair's first child, and
   * drawn left of the second — the DOM and the layout both.
   */
  test(`activity-detail — ${TABLET_IN_THE_SHELL.name}: the curve, time in zone and laps sit in the pair’s first column (#2194)`, async ({
    page,
  }) => {
    await open(page, TABLET_IN_THE_SHELL);
    const route = widened('activity-detail');
    const seen = await layoutAt(page, await hashOf(page, route), 'main');
    expect(seen.h1, 'activity-detail did not render its own page').toBe(route.title);
    const places = await page.evaluate(
      (selectors) => {
        const second = document.querySelector('main .oyl-sections--pair > :nth-child(2)');
        const secondLeft = second?.getBoundingClientRect().left ?? Number.NaN;
        return selectors.map((selector) => {
          const found = [...document.querySelectorAll(`main ${selector}`)];
          return {
            selector,
            count: found.length,
            inFirst: found.filter(
              (each) => each.closest('.oyl-sections--pair > :first-child') !== null,
            ).length,
            leftOfSecond: found.filter((each) => each.getBoundingClientRect().left < secondLeft)
              .length,
          };
        });
      },
      ['[data-oyl-curve-slot]', '[data-oyl-zones-slot]', '.oyl-table--laps'],
    );
    expect(places).toEqual([
      { selector: '[data-oyl-curve-slot]', count: 1, inFirst: 1, leftOfSecond: 1 },
      { selector: '[data-oyl-zones-slot]', count: 1, inFirst: 1, leftOfSecond: 1 },
      { selector: '.oyl-table--laps', count: 1, inFirst: 1, leftOfSecond: 1 },
    ]);
  });

  test(`upright — ${TABLET_UPRIGHT.name}: two columns where content allows`, async ({ page }) => {
    await open(page, TABLET_UPRIGHT);
    const report: string[] = [];
    for (const route of SECTIONS) {
      const seen = await layoutAt(page, await hashOf(page, route), 'main');
      expect(seen.h1, `${route.id} did not render its own page`).toBe(route.title);
      expect(
        await fitsColumnOverflow(page),
        `${route.id}: a section kept in one column scrolls sideways`,
      ).toEqual([]);
      report.push(
        `  ${route.id}: ${String(seen.columns)} columns of ${String(seen.counted)} sections` +
          ` in ${String(seen.tracks)} tracks` +
          `${seen.garageRow === null ? '' : `, garage ${String(seen.garageRow)} a row`}`,
      );
      expect(emptyTrackFault(seen), `${route.id}: a track holds no section`).toBeUndefined();
      if (ONE_COLUMN_UPRIGHT.includes(route.id)) {
        expect(seen.columns, `${route.id}: expected one column upright`).toBeLessThanOrEqual(1);
      } else {
        expect(seen.columns, `${route.id}: its sections are not in columns`).toBeGreaterThanOrEqual(
          2,
        );
      }
      // The exemption is a pair only where the page is one, so it cannot hide a
      // route that collapsed for another reason.
      expect(
        (await page.locator('main .oyl-sections--pair').count()) > 0,
        `${route.id}: a pair on the page and in PAIRED_BY_2190 disagree`,
      ).toBe(PAIRED_BY_2190.includes(route.id));
    }
    console.log(`[#1014] ${TABLET_UPRIGHT.name}\n${report.join('\n')}`);
  });

  test(`a phone is unchanged — ${PHONE.name}: one column`, async ({ page }) => {
    await open(page, PHONE);
    for (const route of SECTIONS) {
      const seen = await layoutAt(page, await hashOf(page, route), 'main');
      expect(seen.h1, `${route.id} did not render its own page`).toBe(route.title);
      expectSomethingToCount(seen, route.id);
      expect(seen.columns, `${route.id}: columns on a phone`).toBeLessThanOrEqual(1);
    }
  });

  test('the control — a two-section screen in three tracks fails in landscape (#2197)', async ({
    page,
  }) => {
    await open(page, TABLET_IN_THE_SHELL, '&sections=tracks');
    const failed: string[] = [];
    for (const route of SECTIONS) {
      const seen = await layoutAt(page, await hashOf(page, route), 'main');
      expect(seen.h1, `${route.id} did not render its own page`).toBe(route.title);
      expectSomethingToCount(seen, route.id);
      if (emptyTrackFault(seen) !== undefined) failed.push(route.id);
    }
    // The screens #2197 gave two tracks, and the Games page that took its
    // `--halves` (#2292), and only they, have an empty one again.
    expect(failed.sort()).toEqual(HALVES.toSorted());
  });

  test('first run (no data) — the screens in halves hold no empty track (#2197)', async ({
    page,
  }) => {
    await open(page, TABLET_IN_THE_SHELL, '', 'empty');
    for (const route of SECTIONS.filter((r) => HALVES.includes(r.id))) {
      const seen = await layoutAt(page, await hashOf(page, route), 'main');
      expect(seen.h1, `${route.id} did not render its own page`).toBe(route.title);
      expectSomethingToCount(seen, route.id);
      expect(emptyTrackFault(seen), `${route.id}: a track holds no section`).toBeUndefined();
      expect(shortLastRowFault(seen), `${route.id}: a row is short`).toBeUndefined();
    }
  });

  test('the Delivery picker in the standard world: its notice keeps the measure (#2335)', async ({
    page,
  }) => {
    // The state the walk above does not open: no realistic world, so no
    // course, and the page says why with a way to Settings.
    //
    // #4241: the standard world is STORED as chosen, as the Settings switch
    // turned off stores it. This case stored nothing until #4241, which was
    // the standard world until #3523 made nothing stored the realistic one
    // (ADR 0108); from then on it opened the realistic world and counted the
    // fixture's two courses. Two courses with nothing stored is intended —
    // the picker is right, the case's premise was out of date — so the case
    // was fixed, not the picker. The notice is required as well, so that a
    // page in the realistic world can never pass here again by listing none.
    await open(page, TABLET_IN_THE_SHELL);
    const seen = await layoutAt(page, REALISTIC_WORLD_FOR, 'main', STANDARD_WORLD_CHOSEN);
    expect(seen.h1).toBe(DELIVERY_COURSES_ROUTE.title);
    expect(
      await page.locator('main .oyl-status--info').count(),
      'the standard world did not say a round needs the realistic world',
    ).toBe(1);
    expect(seen.counted, 'the standard world listed a course').toBe(0);
    expect(seen.wideProse, 'the notice left the measure').toEqual([]);
  });

  test('the control — switched back to prose, every route fails in landscape', async ({ page }) => {
    await open(page, TABLET_IN_THE_SHELL, '&sections=prose');
    for (const route of SECTIONS) {
      const seen = await layoutAt(page, await hashOf(page, route), 'main');
      expect(seen.h1, `${route.id} did not render its own page`).toBe(route.title);
      expectSomethingToCount(seen, route.id);
      expect(
        seen.viewportWidth - seen.mainRight,
        `${route.id}: main reached the edge without the layout`,
      ).toBeGreaterThan(EDGE_SLACK_PIXELS);
      if (seen.garageRow === null) {
        expect(seen.columns, `${route.id}: columns without the layout`).toBeLessThanOrEqual(1);
      } else {
        expect(seen.garageRow, `${route.id}: three cards wide without the layout`).toBeLessThan(3);
      }
    }
  });
});

test.describe('#1014 — the sections are read across, in rows', { tag: NIGHTLY }, () => {
  for (const viewport of [TABLET_IN_THE_SHELL, TABLET_UPRIGHT]) {
    test(`row-major at ${viewport.name}, and fails under the first cut's columns`, async ({
      page: grid,
      context,
    }) => {
      const columns = await context.newPage();
      await open(grid, viewport);
      await open(columns, viewport, '&sections=columns');
      const report: string[] = [];
      for (const route of SECTIONS) {
        const now = await layoutAt(grid, await hashOf(grid, route), 'main');
        const before = await layoutAt(columns, await hashOf(columns, route), 'main');
        expect(now.h1, `${route.id} did not render its own page`).toBe(route.title);
        expect(before.h1, `${route.id} did not render its own page (control)`).toBe(route.title);
        expectSomethingToCount(now, route.id);
        // #2067's screens were never laid out by #1014's first cut — they were
        // prose — so the cut's columns are no "before" for them: the route
        // builder's two groups come out as one fragmented box under it.
        if (!WIDENED_BY_2067.includes(route.id)) {
          expectSomethingToCount(before, `${route.id} (control)`);
        }
        const beforeFaults = rowMajorFaults(before);
        report.push(
          `  ${route.id}: page ${String(Math.round(before.pageHeight))} → ` +
            `${String(Math.round(now.pageHeight))} px, sections ` +
            `${String(Math.round(before.sectionsHeight))} → ${String(Math.round(now.sectionsHeight))} px` +
            ` (columns → grid, ${String(now.columns)} columns, ` +
            `${String(rowsOf(now.boxes, now.columns).length)} rows)` +
            `${beforeFaults.length === 0 ? '' : `; columns: ${beforeFaults[0] ?? ''}`}`,
        );
        expect(rowMajorFaults(now), `${route.id}: the sections are not in rows`).toEqual([]);
        if (hasSideBySideRows(now)) {
          // The control: the first cut's columns must fail the same check.
          expect(
            beforeFaults.length,
            `${route.id}: CSS columns passed the row check, so it measures nothing`,
          ).toBeGreaterThan(0);
        }
      }
      console.log(`[#1014] rows at ${viewport.name}\n${report.join('\n')}`);
      await columns.close();
    });
  }
});

test.describe('#1014 — a detail pane decides its own columns', () => {
  for (const viewport of [TABLET_IN_THE_SHELL, TABLET_UPRIGHT]) {
    test(`two columns at ${viewport.name}`, async ({ page }) => {
      await open(page, viewport);
      const selections = await page.evaluate(() => window.__oylReflow?.selections);
      for (const pane of DETAIL_PANES) {
        const id = selections?.[pane.route];
        expect(id, `${pane.route}: the harness names no item to select`).toBeDefined();
        const hash = pane.selected ? `#/${pane.route}/selected/${String(id)}` : `#/${pane.route}`;
        const seen = await layoutAt(page, hash, '.oyl-list-detail__detail:not([hidden])');
        console.log(`[#1014] ${viewport.name} ${hash}: ${String(seen.columns)} columns`);
        expect(seen.columns, `${hash}: the detail pane is not in columns`).toBeGreaterThanOrEqual(
          2,
        );
      }
    });
  }

  test('the control — with no container on the pane, each is one column', async ({ page }) => {
    await open(page, TABLET_IN_THE_SHELL, '&sections=uncontained');
    const selections = await page.evaluate(() => window.__oylReflow?.selections);
    for (const pane of DETAIL_PANES) {
      const id = selections?.[pane.route];
      const hash = pane.selected ? `#/${pane.route}/selected/${String(id)}` : `#/${pane.route}`;
      const seen = await layoutAt(page, hash, '.oyl-list-detail__detail:not([hidden])');
      expect(seen.counted, `${hash}: the pane holds no sections to count`).toBeGreaterThanOrEqual(
        2,
      );
      expect(seen.columns, `${hash}: columns with no container`).toBeLessThanOrEqual(1);
    }
  });
});

/**
 * #1026's rows, published and no longer held. It held Settings' and Files'
 * rows in landscape to twice the shortest, with a control that put Files'
 * erase list back and watched the check fail. Settings left the walk in
 * #3642 and Files in #3648: Files is a list of four jobs beside the chosen
 * one (`transfer/file-jobs.ts`), a `list-detail` route this file's `sections`
 * walk no longer opens, and its erase is one job drawn alone, beside no other
 * section. A limit held on no route, and a control for it, would be a gate
 * that cannot fail, so both went with Files; the rows of every route that is
 * still a screen of sections are still read and published below.
 */

/** Each row of two or more sections, as its tallest height over its shortest. */
function rowBalances(seen: SectionsLayout): number[] {
  return rowsOf(seen.boxes, seen.columns)
    .filter((row) => row.length >= 2)
    .map((row) => {
      const heights = row.map((box) => box.bottom - box.top);
      return Math.max(...heights) / Math.min(...heights);
    });
}

test.describe('#1026 — the rows of each screen of sections, published', () => {
  for (const viewport of [TABLET_IN_THE_SHELL, TABLET_UPRIGHT]) {
    test(`the rows at ${viewport.name}`, async ({ page }) => {
      await open(page, viewport);
      const report: string[] = [];
      for (const route of SECTIONS) {
        const seen = await layoutAt(page, await hashOf(page, route), 'main');
        expect(seen.h1, `${route.id} did not render its own page`).toBe(route.title);
        const balances = rowBalances(seen);
        report.push(
          `  ${route.id}: page ${String(Math.round(seen.pageHeight))} px, sections ` +
            seen.boxes.map((box) => String(Math.round(box.bottom - box.top))).join(' / ') +
            `, rows ${balances.map((each) => `${each.toFixed(2)}×`).join(', ') || 'none side by side'}`,
        );
      }
      console.log(`[#1026] row balance at ${viewport.name}\n${report.join('\n')}`);
    });
  }
});

/**
 * #2067 — the single-column screens use a tablet's width.
 *
 * Many screens were one column a reading measure wide (685 px of `main` at
 * 1280 px), leaving the other half of a landscape tablet empty. On the owner's
 * tablet this walks every route that is not a ride route (`route-motion.ts`
 * §`RIDE_ROUTE_IDS`) and not list–detail, and reads how far across the width
 * the shell gives `main` its content reaches — the right edge of the furthest
 * section of a screen of sections, or else of `main`'s own children, the title
 * block apart. Every route must reach
 * {@link SPAN_FLOOR} of it, except those {@link KEEPS_THE_MEASURE} names, and
 * that list is held exactly: a route that starts to use the width is taken
 * off it, and one that stops is a failure. Each route's figure is printed.
 *
 * On the routes #2067 turned into screens of sections, the sections are in the
 * order they are read — row by row, left to right — and on a phone they are
 * one column that does not scroll sideways at 320 px.
 *
 * ⚠️ **The control** puts those routes back on the reading measure
 * (`?sections=prose`), and every one of them must then fall short. "Today's
 * Settings fails", the issue's own control, does not: Settings has used the
 * width since #1014 (it reaches 100 % here), so the control is the routes
 * this issue changed.
 */
const SPAN_FLOOR = 0.75;

/** Not ride routes and not list–detail: what #2067 walks. */
const WALKED = ALL_ROUTES.filter(
  (route) => !RIDE_ROUTE_IDS.has(route.id) && route.layout !== 'list-detail',
);

/**
 * The routes #2067 laid out in columns — prose until then. Instance was one of
 * them until #3650 made it, once connected, a list of sections beside the
 * chosen one: a `list-detail` route, which `list-detail.browser.spec.ts`
 * measures, with one section in its detail pane and no row of sections left
 * to lay across the width.
 */
const WIDENED_BY_2067: readonly RouteId[] = ['more', 'credits', 'route-builder', 'activity-detail'];

/** The routes that keep the reading measure on a tablet, and why — held exactly. */
const KEEPS_THE_MEASURE: Partial<Record<RouteId, string>> = {
  'side-camera':
    'a phone’s screen — the phone is the side camera — whose consent is read before its first ' +
    'control (ADR 0029 D-5, ADR 0033), so the control may not stand beside the text',
  moderation:
    'in the walk’s fixture this device is not a moderator: one notice and one link to the ' +
    'Instance screen',
  operate:
    '#2603’s owner-only page, prose as Moderation is: a sentence, the operator log read top to ' +
    'bottom a page at a time, and the list of sections still to come; whether it spreads into ' +
    'columns as those sections arrive (#2604–#2614) is theirs to decide',
  'segment-detail':
    'one table and its compare: in two columns the table scrolled in half the width beside an ' +
    'almost empty column, which #2067 tried and put back',
  'not-found': 'two sentences and two links',
  'find-threshold':
    '#3683’s three questions, answered in order, and then the suggestion they make: read top ' +
    'to bottom like a form, so the suggestion follows the answers rather than standing beside ' +
    'them',
  'route-editor':
    '#2007’s editor, one column read in order — the change to a part, its map, the whole-route ' +
    'changes, the save — built beside #2067 rather than after it; whether it becomes a pair as ' +
    'the route builder did is the owner’s to rule (#2261)',
  'open-world':
    '#2889’s start picker, one column read in order — the pin and its map, a saved route, a past ' +
    'ride, then the start; whether it becomes a pair as the route builder did is the owner’s to ' +
    'rule with the screenshots',
};

interface Span {
  /** How far across the width the shell gives `main` its content reaches, 0–1. */
  readonly share: number;
  readonly content: number;
  readonly available: number;
}

async function spanOf(page: Page): Promise<Span> {
  return page.evaluate(() => {
    const main = document.querySelector('main');
    const shell = main?.parentElement;
    if (main === null || shell === null || shell === undefined) throw new Error('no main');
    const mainStyle = getComputedStyle(main);
    const shellStyle = getComputedStyle(shell);
    const left = main.getBoundingClientRect().left + Number.parseFloat(mainStyle.paddingLeft);
    // The width `main` would have with no measure: the shell's, less `main`'s padding.
    const available =
      shell.getBoundingClientRect().right -
      Number.parseFloat(shellStyle.paddingRight) -
      Number.parseFloat(mainStyle.paddingRight) -
      left;
    // What is laid out across the width: a screen of sections' sections, or
    // else `main`'s own children, the title block apart. Their boxes, not
    // what is inside them: a table scrolled inside its region would claim
    // width nobody sees used.
    const grid = main.querySelector('.oyl-sections');
    const laidOut =
      grid === null
        ? [...main.children].filter((child) => !child.classList.contains('oyl-view-head'))
        : [...grid.children];
    let right = left;
    for (const element of laidOut) {
      const box = element.getBoundingClientRect();
      if (box.width > 0 && box.height > 0 && element.checkVisibility()) {
        right = Math.max(right, Math.min(box.right, left + available));
      }
    }
    return { share: (right - left) / available, content: right - left, available };
  });
}

/** Where each child of `main`'s `.oyl-sections` is drawn, in DOM order. */
async function sectionPlaces(page: Page): Promise<{ top: number; left: number }[]> {
  return page.evaluate(() =>
    [...(document.querySelector('main .oyl-sections')?.children ?? [])]
      .map((child) => child.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.height > 0)
      .map((box) => ({ top: box.top, left: box.left })),
  );
}

/** Pairs of neighbours, in DOM order, that are not row by row, left to right. */
function outOfOrder(places: readonly { top: number; left: number }[]): string[] {
  const faults: string[] = [];
  for (let index = 1; index < places.length; index += 1) {
    const before = places[index - 1];
    const after = places[index];
    if (before === undefined || after === undefined) continue;
    const sameRow = Math.abs(after.top - before.top) <= 1;
    if (sameRow ? after.left <= before.left : after.top < before.top) {
      faults.push(
        `section ${String(index + 1)} at (${after.left.toFixed(0)}, ${after.top.toFixed(0)}) ` +
          `before section ${String(index)} at (${before.left.toFixed(0)}, ${before.top.toFixed(0)})`,
      );
    }
  }
  return faults;
}

function widened(id: RouteId): RouteDefinition {
  const route = ALL_ROUTES.find((each) => each.id === id);
  if (route === undefined) throw new Error(`${id} is not a route`);
  return route;
}

/** Credits' lists of works, by their section's `data-terms` — #3360. */
const WORK_LISTS = ['attribution', 'licence-copy', 'nothing'] as const;

/**
 * The tallest Credits may be on a phone, in px — #4016. It measured 8,856 px
 * locally with every disclosure closed, and about 27,000 px before #4016; the
 * rest is room for another engine's text metrics and for a few more credits,
 * since a credit closed costs about 230 px at this width.
 */
const CREDITS_PHONE_HEIGHT = 11_000;

/** How many works {@link addedWorksCost} adds to a list. */
const ADDED_WORKS = 12;

/**
 * The most a work added to Credits may cost the page in columns, as a share of
 * what it costs on the reading measure — #3360. A work is mostly wrapped text,
 * which costs about the same area at any width, so three tracks bring it to
 * about half (49–59 % locally) rather than a third. Before #3360 a courtesy
 * credit cost 144 %, one work wide in a third of the width, and a required
 * one 73 %, one work wide across all of it: so each new courtesy credit took
 * height out of the gate above, and that is what this holds. Whether the
 * works lie in tracks at all is the reading-order check beside it.
 */
const WORK_COST_SHARE = 0.75;

/**
 * One list straight inside a section of Credits that spans — #3360.
 *
 * Since #4016 a credit's files are folded under its own Details toggle, so a
 * kit of many files is one credit's height like any other until it is opened,
 * and #3360's whole-row rule for one is gone with the file list it measured.
 * The packages are folded too, each list in a disclosure of its own, which
 * this opens so that it has something to measure.
 */
interface LongList {
  readonly list: string;
  /** Where each item is drawn, in DOM order: its credits, or its packages. */
  readonly places: { top: number; left: number }[];
}

async function longLists(page: Page): Promise<LongList[]> {
  return page.evaluate(() => {
    for (const packages of document.querySelectorAll<HTMLDetailsElement>(
      'main .oyl-sections__long > details[data-package-list]',
    )) {
      packages.open = true;
    }
    return [...document.querySelectorAll('main .oyl-sections > .oyl-sections__long')].flatMap(
      (section) =>
        [...section.querySelectorAll(':scope > ul, :scope > details[data-package-list] > ul')].map(
          (list, index) => ({
            list: `${section.getAttribute('data-terms') ?? '?'} list ${String(index + 1)}`,
            places: [...list.children]
              .map((item) => item.getBoundingClientRect())
              .map((box) => ({ top: box.top, left: box.left })),
          }),
        ),
    );
  });
}

/** The paragraphs of Credits' spanning sections wider than the line under the title. */
async function wideLongProse(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const summary = document.querySelector('main > .oyl-view-head > h1 + p');
    const measure =
      summary === null
        ? Number.POSITIVE_INFINITY
        : Number.parseFloat(getComputedStyle(summary).maxWidth);
    // A pixel for the engine's rounding of the measure's `ch`, as `readLayout`.
    return [...document.querySelectorAll('main .oyl-sections > .oyl-sections__long > p')]
      .filter((each) => each.getBoundingClientRect().width > measure + 1)
      .map(
        (each) =>
          `${String(Math.round(each.getBoundingClientRect().width))} px: ` +
          `"${(each.textContent ?? '').trim().slice(0, 40)}"`,
      );
  });
}

/**
 * How much taller the page is with {@link ADDED_WORKS} copies of the last
 * work of one file in the `terms` list, read and then put back. The copies
 * are made in the page because the manifest is built into the bundle, and
 * removed before the next list is measured.
 */
async function addedWorksCost(page: Page, terms: string): Promise<number> {
  return page.evaluate(
    ([list, count]) => {
      const works = document.querySelector(`main [data-terms="${list}"] > ul`);
      const work = [...(works?.children ?? [])]
        .reverse()
        .find((each) => each.getAttribute('data-files') === '1');
      if (works === null || work === undefined) {
        throw new Error(`${list}: no work of one file to copy`);
      }
      const before = document.documentElement.scrollHeight;
      const copies = Array.from({ length: count }, () => work.cloneNode(true) as Element);
      works.append(...copies);
      const after = document.documentElement.scrollHeight;
      for (const copy of copies) copy.remove();
      return after - before;
    },
    [terms, ADDED_WORKS] as const,
  );
}

test.describe('#2067 — the single-column screens use a tablet’s width', () => {
  test(`every route not a ride route or list–detail, at ${TABLET_IN_THE_SHELL.name}`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await open(page, TABLET_IN_THE_SHELL);
    const report: string[] = [];
    const short: string[] = [];
    for (const route of WALKED) {
      const seen = await layoutAt(page, await hashOf(page, route), 'main');
      expect(seen.h1, `${route.id} did not render its own page`).toBe(route.title);
      const span = await spanOf(page);
      const kept = KEEPS_THE_MEASURE[route.id] === undefined ? '' : ', keeps the measure';
      report.push(
        `  ${route.id}: ${(span.share * 100).toFixed(0)} % (${span.content.toFixed(0)} of ` +
          `${span.available.toFixed(0)} px)${kept}`,
      );
      if (span.share < SPAN_FLOOR) short.push(route.id);
    }
    console.log(`[#2067] ${TABLET_IN_THE_SHELL.name}\n${report.join('\n')}`);
    // Equal, not only within: both directions are a decision.
    expect(short.sort()).toEqual(Object.keys(KEEPS_THE_MEASURE).sort());
  });

  test(`the sections are in reading order, at ${TABLET_IN_THE_SHELL.name}`, async ({ page }) => {
    await open(page, TABLET_IN_THE_SHELL);
    for (const id of WIDENED_BY_2067) {
      await layoutAt(page, await hashOf(page, widened(id)), 'main');
      const places = await sectionPlaces(page);
      // The apparatus: a page of one section is in order by having one.
      expect(places.length, `${id}: fewer than two sections to order`).toBeGreaterThanOrEqual(2);
      expect(
        new Set(places.map((place) => Math.round(place.left))).size,
        `${id}: its sections are not side by side`,
      ).toBeGreaterThanOrEqual(2);
      expect(outOfOrder(places), id).toEqual([]);
    }
  });

  for (const viewport of [PHONE, { ...PHONE, name: 'phone 320×640', width: 320, height: 640 }]) {
    test(`one column, and no sideways scroll — ${viewport.name}`, async ({ page }) => {
      await open(page, viewport);
      for (const id of WIDENED_BY_2067) {
        await layoutAt(page, await hashOf(page, widened(id)), 'main');
        const places = await sectionPlaces(page);
        expect(places.length, `${id}: no sections`).toBeGreaterThanOrEqual(2);
        expect(new Set(places.map((place) => Math.round(place.left))).size, id).toBe(1);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
          `${id} scrolls sideways`,
        ).toBeLessThanOrEqual(0);
      }
    });
  }

  // The span above reads the right edges of grid cells, so a grid of empty
  // columns scores 100 %: the height is what shows the empty space (#2190's
  // review: Credits was 15220 px against 12240 on the measure).
  test(`no widened route is taller than on the reading measure, at ${TABLET_IN_THE_SHELL.name}`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const heights = async (extra: string): Promise<Map<RouteId, number>> => {
      await open(page, TABLET_IN_THE_SHELL, extra);
      const seen = new Map<RouteId, number>();
      for (const id of WIDENED_BY_2067) {
        const layout = await layoutAt(page, await hashOf(page, widened(id)), 'main');
        seen.set(id, layout.pageHeight);
      }
      return seen;
    };
    const columns = await heights('');
    const prose = await heights('&sections=prose');
    for (const id of WIDENED_BY_2067) {
      const wide = columns.get(id) ?? 0;
      const narrow = prose.get(id) ?? 0;
      console.log(
        `[#2067] height ${id}: ${wide.toFixed(0)} px, on the measure ${narrow.toFixed(0)} px`,
      );
      expect(wide, `${id} is taller in columns than on the reading measure`).toBeLessThanOrEqual(
        narrow,
      );
    }
  });

  // #3360: the gate above held Credits by 108 px on CI once #3329 credited
  // its models, because each list of works was one work wide in columns as
  // on the measure. What holds it as works are added is what one more costs,
  // so this adds some — copies of a list's last single-file work, the shape
  // of a newly credited asset — to each list, both ways, and compares.
  test(`a newly credited work costs Credits less in columns than on the measure, at ${TABLET_IN_THE_SHELL.name}`, async ({
    page,
  }) => {
    const costs = async (extra: string): Promise<Map<string, number>> => {
      await open(page, TABLET_IN_THE_SHELL, extra);
      await layoutAt(page, await hashOf(page, widened('credits')), 'main');
      const seen = new Map<string, number>();
      for (const terms of WORK_LISTS) {
        seen.set(terms, await addedWorksCost(page, terms));
      }
      return seen;
    };
    const columns = await costs('');
    const prose = await costs('&sections=prose');
    for (const terms of WORK_LISTS) {
      const wide = columns.get(terms) ?? Number.NaN;
      const narrow = prose.get(terms) ?? Number.NaN;
      console.log(
        `[#3360] ${String(ADDED_WORKS)} more works in ${terms}: ${wide.toFixed(0)} px, on the ` +
          `measure ${narrow.toFixed(0)} px (${((wide / narrow) * 100).toFixed(0)} %)`,
      );
      expect(narrow, `${terms}: the works added cost nothing on the measure`).toBeGreaterThan(0);
      expect
        .soft(
          wide,
          `${terms}: a work costs the columns more than ${String(WORK_COST_SHARE)} of the measure`,
        )
        .toBeLessThanOrEqual(narrow * WORK_COST_SHARE);
    }
  });

  // The control is the measure: there, every list is one item wide.
  test(`Credits' long lists lie in tracks in reading order, at ${TABLET_IN_THE_SHELL.name}`, async ({
    page,
  }) => {
    for (const [extra, tracked] of [
      ['', true],
      ['&sections=prose', false],
    ] as const) {
      await open(page, TABLET_IN_THE_SHELL, extra);
      await layoutAt(page, await hashOf(page, widened('credits')), 'main');
      const lists = await longLists(page);
      // Its works in three sections, and its packages in two lists.
      expect(lists.map((each) => each.list).sort(), extra).toEqual([
        'attribution list 1',
        'licence-copy list 1',
        'nothing list 1',
        'software list 1',
        'software list 2',
      ]);
      for (const { list, places } of lists) {
        const lefts = new Set(places.map((place) => Math.round(place.left))).size;
        if (tracked) {
          expect(lefts, `${list}: its items are not side by side`).toBeGreaterThanOrEqual(2);
          expect(outOfOrder(places), list).toEqual([]);
        } else {
          expect(lefts, `${list}: side by side on the measure`).toBe(1);
        }
      }
      expect(
        await wideLongProse(page),
        `${extra}: prose in a spanning section left the measure`,
      ).toEqual([]);
    }
  });

  // #4016: at 390 wide Credits ran to about 27,000 px, most of it repository
  // file paths and the paragraph each changed file carried. A credit is one
  // short entry now, with its files and changes folded under Details.
  test(`Credits is short at ${PHONE.name}, and shows no file path until a credit is opened`, async ({
    page,
  }) => {
    await open(page, PHONE);
    const layout = await layoutAt(page, await hashOf(page, widened('credits')), 'main');
    console.log(`[#4016] Credits at ${PHONE.name}: ${layout.pageHeight.toFixed(0)} px`);
    expect(layout.pageHeight).toBeLessThanOrEqual(CREDITS_PHONE_HEIGHT);
    const shown = await page.evaluate(() => {
      const credits = document.querySelectorAll(
        'main [data-terms]:not([data-terms="software"]) > ul > li',
      );
      return [...credits].flatMap((credit) =>
        [...credit.querySelectorAll('code')]
          .filter((code) => code.checkVisibility())
          .map((code) => code.textContent),
      );
    });
    expect(shown, 'a file path is shown before its credit is opened').toEqual([]);
    // The apparatus: the paths are there, behind a toggle a reader can open.
    const opened = await page.evaluate(() => {
      const details = document.querySelector<HTMLDetailsElement>(
        'main [data-terms="attribution"] > ul > li details',
      );
      if (details === null) return [];
      details.open = true;
      return [...details.querySelectorAll('code')]
        .filter((code) => code.checkVisibility())
        .map((code) => code.textContent);
    });
    expect(opened.length, 'an opened credit shows no file').toBeGreaterThan(0);
  });

  test(`a pair stays one column upright, at ${TABLET_UPRIGHT.name}`, async ({ page }) => {
    await open(page, TABLET_UPRIGHT);
    for (const id of ['route-builder', 'activity-detail'] as const) {
      await layoutAt(page, await hashOf(page, widened(id)), 'main');
      const places = await sectionPlaces(page);
      expect(places.length, `${id}: no sections`).toBeGreaterThanOrEqual(2);
      expect(
        new Set(places.map((place) => Math.round(place.left))).size,
        `${id}: two columns in a main narrower than the list–detail breakpoint`,
      ).toBe(1);
    }
  });

  test('the control — on the reading measure again, every route #2067 widened falls short', async ({
    page,
  }) => {
    await open(page, TABLET_IN_THE_SHELL, '&sections=prose');
    for (const id of WIDENED_BY_2067) {
      const route = widened(id);
      const seen = await layoutAt(page, await hashOf(page, route), 'main');
      expect(seen.h1, `${id} did not render its own page`).toBe(route.title);
      const span = await spanOf(page);
      console.log(`[#2067] control ${id}: ${(span.share * 100).toFixed(0)} %`);
      expect(span.share, `${id} reached the width on the measure`).toBeLessThan(SPAN_FLOOR);
    }
  });
});

/**
 * #4010 — Analysis on a phone, measured: its cards apart by the shared gap,
 * its two threshold fields laid out alike, and a saved ride's picker label
 * inside the picker at 320 px. jsdom lays nothing out, so these are here.
 */
const PHONE_NARROW: Viewport = {
  name: 'phone 320×700',
  width: 320,
  height: 700,
  insets: NO_INSETS,
};

/** What Analysis lays out on a phone, read back from the engine. */
interface AnalysisPhone {
  /** The space between each card and the next, in pixels. */
  readonly gaps: readonly number[];
  /** `--oyl-space-md`, in pixels. */
  readonly spaceMd: number;
  /** Each threshold field: its label's bottom and its box's top and left. */
  readonly fields: readonly { labelBottom: number; boxTop: number; boxLeft: number }[];
  /** The longest label a saved ride's choice can have, in the picker's font, in pixels. */
  readonly longestLabel: number;
  /** The picker's room for its label: its content box less the chevron's padding. */
  readonly pickerRoom: number;
}

async function analysisOnAPhone(page: Page, longest: string): Promise<AnalysisPhone> {
  await page.evaluate(async () => window.__oylReflow?.visit('#/analysis'));
  return page.evaluate((label) => {
    const px = (value: string): number => {
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      return value.trim().endsWith('rem')
        ? Number.parseFloat(value) * rem
        : Number.parseFloat(value);
    };
    const cards = Array.from(
      document.querySelectorAll<HTMLElement>('main .oyl-sections > .oyl-panel'),
    );
    const gaps = cards.slice(1).map((card, index) => {
      const before = cards[index]?.getBoundingClientRect();
      return Math.round(card.getBoundingClientRect().top - (before?.bottom ?? 0));
    });
    const fields = ['oyl-threshold-power', 'oyl-threshold-heart-rate'].map((id) => {
      const box = document.getElementById(id)?.getBoundingClientRect();
      const label = document.querySelector(`label[for="${id}"]`)?.getBoundingClientRect();
      return {
        labelBottom: Math.round(label?.bottom ?? Number.NaN),
        boxTop: Math.round(box?.top ?? Number.NaN),
        boxLeft: Math.round(box?.left ?? Number.NaN),
      };
    });
    const picker = document.getElementById('oyl-zone-ride');
    const style = picker === null ? undefined : getComputedStyle(picker);
    const context = document.createElement('canvas').getContext('2d');
    if (context !== null && style !== undefined) context.font = style.font;
    return {
      gaps,
      spaceMd: px(getComputedStyle(document.documentElement).getPropertyValue('--oyl-space-md')),
      fields,
      longestLabel: context?.measureText(label).width ?? Number.POSITIVE_INFINITY,
      pickerRoom:
        picker === null || style === undefined
          ? 0
          : picker.clientWidth - px(style.paddingLeft) - px(style.paddingRight),
    };
  }, longest);
}

/** The gaps between each `.oyl-sections` child card and the next, on every grid the page holds. */
async function layoutOnPhone(
  page: Page,
  hash: string,
): Promise<{ gaps: number[]; spaceMd: number }> {
  const seen = await page.evaluate(async (target) => window.__oylReflow?.visit(target), hash);
  expect(seen?.settledWithinPatience, `${hash} did not settle`).toBe(true);
  return page.evaluate(() => {
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const md = getComputedStyle(document.documentElement).getPropertyValue('--oyl-space-md').trim();
    const gaps: number[] = [];
    for (const grid of document.querySelectorAll('main .oyl-sections')) {
      const cards = Array.from(grid.children).filter((child) =>
        child.classList.contains('oyl-panel'),
      );
      cards.slice(1).forEach((card, index) => {
        const before = cards[index]?.getBoundingClientRect();
        gaps.push(Math.round(card.getBoundingClientRect().top - (before?.bottom ?? 0)));
      });
    }
    return {
      gaps,
      spaceMd: md.endsWith('rem') ? Number.parseFloat(md) * rem : Number.parseFloat(md),
    };
  });
}

test.describe('#4010 — Analysis on a phone', () => {
  for (const viewport of [PHONE_NARROW, PHONE]) {
    test(`cards spaced by the shared gap, and one layout for both thresholds — ${viewport.name}`, async ({
      page,
    }) => {
      await open(page, viewport);
      const seen = await analysisOnAPhone(page, '');
      console.log(`#4010 ${viewport.name}: ${JSON.stringify(seen)}`);
      expect(seen.gaps.length, 'Analysis drew fewer than two cards').toBeGreaterThanOrEqual(3);
      for (const gap of seen.gaps) expect(gap).toBe(Math.round(seen.spaceMd));
      for (const field of seen.fields) {
        expect(field.boxTop, 'a threshold box beside its label').toBeGreaterThanOrEqual(
          field.labelBottom,
        );
      }
      expect(new Set(seen.fields.map((field) => field.boxLeft)).size).toBe(1);
    });
  }

  test(`no screen of sections doubles the gap between its cards — ${PHONE_NARROW.name}`, async ({
    page,
  }) => {
    await open(page, PHONE_NARROW);
    for (const route of SECTIONS) {
      const hash = await hashOf(page, route);
      const seen = await layoutOnPhone(page, hash);
      for (const gap of seen.gaps) {
        expect(
          gap,
          `${route.id}: cards ${String(gap)} px apart, more than the shared gap`,
        ).toBeLessThanOrEqual(Math.round(seen.spaceMd));
      }
    }
  });

  test(`a recorded ride's picker labels fit the picker — ${PHONE_NARROW.name}`, async ({
    page,
  }) => {
    await open(page, PHONE_NARROW);
    // The widest labels the recorder's rides get (`library/ride-title.ts`
    // §`rideChoiceLabels`; a recorded ride has no track, so it is indoor):
    // this year's, and another year's. Measured on CI's fonts, a same-day
    // twin's time (`, 23:59`) and an outdoor ride from another year are the
    // labels that can still lose their last characters in the closed picker,
    // whose open list shows them whole — said in #4010's PR.
    for (const longest of ['Indoor ride · 28 Sep', 'Indoor ride · 28 Sep 2025']) {
      const seen = await analysisOnAPhone(page, longest);
      console.log(
        `#4010 picker "${longest}": ${String(seen.longestLabel)} px of ${String(seen.pickerRoom)} px`,
      );
      expect(seen.pickerRoom).toBeGreaterThan(0);
      expect(seen.longestLabel, longest).toBeLessThanOrEqual(seen.pickerRoom);
    }
  });
});
