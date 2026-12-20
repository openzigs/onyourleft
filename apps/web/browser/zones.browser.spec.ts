// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The power-zone colours as the pinned Chromium paints them — #2039, ADR 0063
 * D-4.
 *
 * `zones.a11y.test.tsx` checks the ramp's values and that every reader of a
 * zone colour renders the zones' numbers and names; neither can say what a
 * page PAINTS. This reads it back, in both palettes, from the two drawings
 * that paint zones:
 *
 * - the workout builder's block chart (`workouts/BlockChart.tsx`), in
 *   `reflow.html?builder=blocks` on Workouts, which adds one block of each
 *   kind through the builder's own form;
 * - a saved workout's card on Workouts, which draws the same chart at the
 *   card's size (the owner's ruling of 2026-11-04 on #2125), with the list's
 *   one key over the cards;
 * - the Ride screen's running-workout graph (`workout/WorkoutGraph.tsx`), in
 *   `rideview.html?workout=stepped`.
 *
 * For each, every band path's computed `fill` must be ADR 0063's colour for
 * its zone — written out below rather than read from `tokens.ts`, so the
 * spec checks the page against the decision and not against itself — and the
 * zone key beside the drawing must name that zone, by number and name, over a
 * swatch painted the same colour.
 *
 * `game/hud/PlanTrace.tsx` and `views/AnalysisView.tsx`, which #2039 also
 * names, paint no zone colour (`zones.a11y.test.tsx` finds the readers by
 * their imports), so there is nothing of theirs to read here.
 */

import { expect, test, type Page } from '@playwright/test';

import { POWER_ZONE_NAMES } from '@onyourleft/domain';

import { THEMES, type Theme } from '../src/design/tokens';
import { decodePng } from '../src/game/model-bytes-testing';

/** ADR 0063 D-4, zone 1 to 7, as Chromium reports a computed colour. */
const ZONE_COLOURS: Readonly<Record<Theme, readonly string[]>> = {
  dark: [
    'rgb(148, 154, 161)',
    'rgb(45, 116, 202)',
    'rgb(95, 195, 114)',
    'rgb(249, 223, 93)',
    'rgb(245, 148, 65)',
    'rgb(203, 87, 77)',
    'rgb(207, 145, 243)',
  ],
  light: [
    'rgb(108, 114, 120)',
    'rgb(0, 70, 140)',
    'rgb(0, 125, 48)',
    'rgb(150, 130, 0)',
    'rgb(143, 76, 0)',
    'rgb(130, 11, 15)',
    'rgb(126, 67, 159)',
  ],
};

/** The class suffix of each zone's band, zone 1 first: `oyl-block-chart__band-<suffix>`. */
const BAND_SUFFIXES = ['recovery', 'endurance', 'tempo', 'threshold', 'vo2', 'anaerobic', 'sprint'];

interface ZonesSeen {
  readonly bands: readonly { readonly zone: number; readonly fill: string }[];
  readonly key: readonly {
    readonly zone: number;
    readonly text: string;
    readonly swatch: string;
  }[];
}

/** Every band in `drawing` and every entry of the zone key that follows it. */
async function zonesIn(page: Page, drawing: string, keyWithin: string): Promise<ZonesSeen> {
  return page.evaluate(
    ({ drawing, keyWithin, suffixes }) => {
      const svg = document.querySelector(drawing);
      const bands = [...(svg?.querySelectorAll('path') ?? [])].flatMap((path) => {
        const name = [...path.classList].find((each) => each.startsWith('oyl-block-chart__band-'));
        if (name === undefined) return [];
        const zone = suffixes.indexOf(name.slice('oyl-block-chart__band-'.length)) + 1;
        return [{ zone, fill: getComputedStyle(path).fill }];
      });
      const holder = svg?.closest(keyWithin) ?? document;
      const key = [...holder.querySelectorAll('[data-oyl-zone-key] [data-oyl-zone]')].map(
        (entry) => ({
          zone: Number(entry.getAttribute('data-oyl-zone')),
          text: entry.textContent?.trim() ?? '',
          swatch:
            entry.querySelector('.oyl-zone-key__swatch') === null
              ? 'no swatch'
              : getComputedStyle(entry.querySelector('.oyl-zone-key__swatch') as Element)
                  .backgroundColor,
        }),
      );
      return { bands, key };
    },
    { drawing, keyWithin, suffixes: BAND_SUFFIXES },
  );
}

/** Each band painted in ADR 0063's colour for its zone, and named beside it in that colour. */
function zoneFaults(theme: Theme, seen: ZonesSeen): string[] {
  const faults: string[] = [];
  for (const { zone, fill } of seen.bands) {
    const expected = ZONE_COLOURS[theme][zone - 1];
    if (fill !== expected)
      faults.push(`zone ${String(zone)} is filled ${fill}, not ${String(expected)}`);
    const entry = seen.key.find((each) => each.zone === zone);
    const label = `${String(zone)} ${POWER_ZONE_NAMES[zone - 1] ?? ''}`;
    if (entry === undefined) faults.push(`zone ${label} is painted and not named in the key`);
    else {
      if (entry.text !== label)
        faults.push(`zone ${String(zone)} is named "${entry.text}", not "${label}"`);
      if (entry.swatch !== expected) faults.push(`zone ${label}'s swatch is ${entry.swatch}`);
    }
  }
  return faults;
}

for (const theme of THEMES) {
  test.describe(`#2039 — the zone colours, painted (${theme})`, () => {
    test.use({ colorScheme: theme, viewport: { width: 1280, height: 800 } });

    test('the workout builder’s block chart', async ({ page }) => {
      await page.goto('/reflow.html?data=populated&builder=blocks');
      await page.waitForFunction(() => window.__oylReflow?.ready === true);
      // The harness's own walk to Workouts, which adds the blocks once the builder is on the page.
      await page.evaluate(async () => window.__oylReflow?.visit('#/workouts'));
      expect(await page.evaluate(() => document.documentElement.dataset['theme'])).toBe(theme);
      // The builder's chart, in the detail pane: the list's cards draw one too.
      const seen = await zonesIn(
        page,
        '[data-oyl-pane="detail"] svg.oyl-block-chart',
        '[data-oyl-pane="detail"]',
      );
      console.log(`#2039 ${theme} block chart: ${JSON.stringify(seen)}`);
      // One block of each kind paints several zones; a walk over one proves little.
      expect(new Set(seen.bands.map((band) => band.zone)).size).toBeGreaterThanOrEqual(3);
      expect(zoneFaults(theme, seen)).toEqual([]);
    });

    // The owner's ruling of 2026-11-04 on #2125: a saved workout's card is
    // drawn in the zone colours, and the list names them once over its cards.
    test('a saved workout’s card on Workouts', async ({ page }) => {
      await page.goto('/reflow.html?data=populated');
      await page.waitForFunction(() => window.__oylReflow?.ready === true);
      await page.evaluate(async () => window.__oylReflow?.visit('#/workouts'));
      expect(await page.evaluate(() => document.documentElement.dataset['theme'])).toBe(theme);
      // The rider's own list: the built-ins after it (#2304) draw cards too.
      const seen = await zonesIn(
        page,
        '[data-oyl-list="saved"] .oyl-shape-card svg.oyl-block-chart',
        '[data-oyl-list="saved"]',
      );
      console.log(`#2125 ${theme} saved workout card: ${JSON.stringify(seen)}`);
      // The populated workout is 60 % and 90 % of threshold: zones 2 and 3.
      expect(seen.bands.map((band) => band.zone).sort()).toEqual([2, 3]);
      expect(zoneFaults(theme, seen)).toEqual([]);
    });

    // #2304: a built-in's card is drawn as a saved one is, and its list names
    // the zones its cards paint once, in its own key.
    test('a built-in workout’s card on Workouts', async ({ page }) => {
      await page.goto('/reflow.html?data=populated');
      await page.waitForFunction(() => window.__oylReflow?.ready === true);
      await page.evaluate(async () => window.__oylReflow?.visit('#/workouts?list=built-in'));
      expect(await page.evaluate(() => document.documentElement.dataset['theme'])).toBe(theme);
      const seen = await zonesIn(
        page,
        '[data-oyl-built-in="threshold-2x20"] svg.oyl-block-chart',
        '[data-oyl-built-ins]',
      );
      console.log(`#2304 ${theme} built-in card: ${JSON.stringify(seen)}`);
      // A warm-up from 45 % to 70 %, openers at 105 %, efforts at 95 % and
      // easy riding at 55 %: zones 1, 2 and 4.
      expect([...new Set(seen.bands.map((band) => band.zone))].sort()).toEqual([1, 2, 4]);
      expect(zoneFaults(theme, seen)).toEqual([]);
    });

    test('the Ride screen’s running-workout graph', async ({ page }) => {
      await page.goto('/rideview.html?workout=stepped');
      await page.waitForFunction(() => window.__oylRideView?.ready === true);
      const seen = await zonesIn(
        page,
        '[data-oyl-lane="plan"] svg',
        '[data-oyl-workout-graph="panel"]',
      );
      console.log(`#2039 ${theme} workout graph: ${JSON.stringify(seen)}`);
      expect(seen.bands.length).toBeGreaterThan(0);
      expect(zoneFaults(theme, seen)).toEqual([]);
    });
  });
}

/**
 * #3670: a ride's workout blocks, planned against ridden, on the ride's page.
 *
 * The chart must keep its height and stay inside its column at a phone's width
 * and at 200 % text, and the plan's `ink` outline must stay legible where it
 * crosses a zone-coloured bar. That last is a pixel claim: `ink` on the
 * threshold zone's fill is as low as 1.15:1, so the outline is cased in a
 * wider `surface` stroke, and the pixel just beside the outline, over the
 * threshold-zone bar, has to read `surface`. Painting the casing `ink` turns
 * that pixel `ink`, and this goes red.
 */
const BLOCKS_LAYOUTS = [
  { name: '1280×800', width: 1280, height: 800, large: false },
  { name: '390×844', width: 390, height: 844, large: false },
  { name: '390×844, text 200 %', width: 390, height: 844, large: true },
] as const;

/** `rgb(r, g, b)` as three numbers. */
function channels(rgb: string): readonly number[] {
  return (rgb.match(/\d+/g) ?? []).slice(0, 3).map(Number);
}

/** Whether two colours are within an anti-aliasing step of each other. */
function near(a: readonly number[], b: readonly number[]): boolean {
  return a.length === 3 && a.every((value, index) => Math.abs(value - (b[index] ?? -999)) <= 12);
}

for (const theme of THEMES) {
  for (const layout of BLOCKS_LAYOUTS) {
    test.describe(`#3670 — a ride’s workout blocks (${theme}, ${layout.name})`, () => {
      test.use({ colorScheme: theme, viewport: { width: layout.width, height: layout.height } });

      test('the chart keeps its height, stays in its column, and its outline is cased in surface over a threshold-zone bar', async ({
        page,
      }, info) => {
        await page.goto('/reflow.html?data=populated&rideworkout=blocks');
        await page.waitForFunction(() => window.__oylReflow?.ready === true);
        if (layout.large) {
          await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
        }
        await page.evaluate(async () => window.__oylReflow?.visit('#/activities/ride-0'));
        const svg = page.locator('svg.oyl-blocks-chart__drawing');
        await svg.waitFor();
        await svg.scrollIntoViewIfNeeded();

        const seen = await page.evaluate(() => {
          const drawing = document.querySelector('svg.oyl-blocks-chart__drawing');
          const box = drawing?.getBoundingClientRect();
          const column = drawing?.closest('section, article, main')?.getBoundingClientRect();
          const threshold = drawing?.querySelector('.oyl-block-chart__band-threshold');
          // The cut-short block's bar: `M x0 ground L x0 top …`, in viewBox units.
          const [x0, , , top] = (threshold?.getAttribute('d') ?? '').match(/-?[\d.]+/g) ?? [];
          const viewBox = drawing?.getAttribute('viewBox')?.split(' ').map(Number) ?? [];
          // The viewBox maps onto the content box, inside the well's border.
          const style = drawing === null ? undefined : getComputedStyle(drawing);
          const border = Number.parseFloat(style?.borderLeftWidth ?? '0');
          const scaleX = ((box?.width ?? 0) - 2 * border) / (viewBox[2] ?? 1);
          const scaleY = ((box?.height ?? 0) - 2 * border) / (viewBox[3] ?? 1);
          const edge = (box?.left ?? 0) + border + Number(x0) * scaleX;
          // Halfway down the bar, so the sample sits over its fill.
          const middle =
            (box?.top ?? 0) + border + ((Number(top) + (viewBox[3] ?? 0)) / 2) * scaleY;
          return {
            height: box?.height ?? 0,
            left: box?.left ?? 0,
            right: box?.right ?? 0,
            columnLeft: column?.left ?? 0,
            columnRight: column?.right ?? 0,
            overflow: document.documentElement.scrollWidth - window.innerWidth,
            // The well's own colour: `surface`, read off the well and never off
            // the casing, so a casing painted anything else cannot agree with it.
            surface: style?.backgroundColor ?? '',
            ink: (() => {
              const plan = drawing?.querySelector('.oyl-blocks-chart__plan');
              return plan === null || plan === undefined ? '' : getComputedStyle(plan).stroke;
            })(),
            zoneFill:
              threshold === null || threshold === undefined ? '' : getComputedStyle(threshold).fill,
            edge,
            middle,
          };
        });
        console.log(`#3670 ${theme} ${layout.name}: ${JSON.stringify(seen)}`);
        expect(seen.height).toBeGreaterThanOrEqual(120);
        expect(seen.left).toBeGreaterThanOrEqual(seen.columnLeft - 0.5);
        expect(seen.right).toBeLessThanOrEqual(seen.columnRight + 0.5);
        expect(seen.overflow).toBeLessThanOrEqual(0);

        // A strip across the outline's left side, over the threshold-zone bar.
        const file = info.outputPath(`blocks-${theme}-${String(layout.width)}.png`);
        const x = Math.round(seen.edge) - 8;
        await page.screenshot({
          path: file,
          clip: { x, y: Math.round(seen.middle), width: 24, height: 1 },
        });
        const strip = decodePng(file);
        const pixel = (column: number): readonly number[] =>
          [0, 1, 2].map((channel) => strip.data[column * 4 + channel] ?? -1);
        const surface = channels(seen.surface);
        const zone = channels(seen.zoneFill);
        // The outline's centre is the column nearest `ink`; two columns right
        // of it is just inside the bar, past the 2 px outline and under the
        // 6 px casing.
        const ink = channels(seen.ink);
        const distance = (column: number): number =>
          pixel(column).reduce((sum, value, index) => sum + Math.abs(value - (ink[index] ?? 0)), 0);
        const centre = [...Array(16).keys()].reduce((best, column) =>
          distance(column) < distance(best) ? column : best,
        );
        const beside = centre + 2;
        expect(near(pixel(beside), surface), `beside the outline: ${pixel(beside).join(',')}`).toBe(
          true,
        );
        // …and the bar is there: further in, its own threshold-zone fill.
        const inBar = [...Array(strip.width).keys()].filter((column) => column > beside + 2);
        expect(inBar.some((column) => near(pixel(column), zone))).toBe(true);
      });
    });
  }
}
