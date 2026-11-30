// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the HUD layout specs share — #3544: `ride-hud-layout.browser.spec.ts`,
 * `ride-hud-panels.browser.spec.ts` and `ride-hud-group.browser.spec.ts`,
 * which were one file until #3544 divided it by section so that no one file
 * is most of a browser shard's stop in one worker. Nothing here changed in the
 * move; each spec says which sections it holds.
 */

import type { Page } from '@playwright/test';

import type { StageMeasurement } from './ride-harness';
import { OVERLAY_VIEWPORTS, layoutFaults, type Viewport } from './ride-stage';

/**
 * What `theme.css` §"THE HUD'S TEXT SIZE" sets a primary value at on a
 * tablet: 4.375 and 5 rem, each larger than #2130's normal size (PR #2235's
 * review: the first cut, 3.125 and 3.75 rem, was smaller than it).
 */
export const PRIMARY_PIXELS = { large: 70, 'extra-large': 80 } as const;

/** The rides the ride specs measure, by the harness's query. */
export const MODES = [
  ['a plain ride', ''],
  // A room at its tallest: a race's standings, a rider followed, *Report*'s
  // reasons open and the sound row (`ride-room.browser.spec.ts` §"#1407").
  ['a room', '?room=report&sounds=on'],
  // And with a side camera's row on the route panel too (§"#1409").
  ['a room with a side camera', '?room=following&sounds=on&side=lost'],
  ['a lap race', '?room=lap-race'],
  ['a Delivery round', '?delivery=round'],
  ['a workout', '?trainer=workout'],
] as const;

/** What is never given way, at any size, in any mode. */
export const ALWAYS_DRAWN = ['reading: Power (3 s)', 'control: Pause', 'control: End ride'];

/** The layout's faults, less a clipped item's, and the clipped items' names. */
export function sizeFaults(
  seen: StageMeasurement,
  viewport: Viewport,
): { readonly faults: string[]; readonly clipped: string[] } {
  const clipped = [...seen.items, ...seen.panels]
    .filter((each) => each.box.width * each.box.height <= 1)
    .map((each) => each.name);
  const faults = layoutFaults(seen, viewport).filter(
    (fault) =>
      !clipped.some(
        (name) => fault.startsWith(`lost: ${name} [`) || fault.startsWith(`not whole: ${name} [`),
      ),
  );
  return { faults, clipped };
}

/**
 * The focus readout's labels, in order — `ride-hud-layout.browser.spec.ts`
 * §"#2383" says what they are and why.
 */
export const FOCUS_LABELS = [
  // #2420: the 3 s average, the default every ride draws.
  'Power (3 s)',
  'Cadence',
  'Heart rate',
  'Speed',
  'Avg power',
  'Distance',
  'Elapsed',
];

/** Whether a ride the harness is asked for has a mode of its own. */
export function hasOwnMode(query: string): boolean {
  return query.includes('room=') || query.includes('delivery=');
}

/** The totals strip's labels, in order — `ride-hud-panels.browser.spec.ts` §"#2387". */
export const STRIP_LABELS = ['Route', 'To go', 'Avg speed', 'Energy', 'Climbed'];

/**
 * Where the stage has room for the strip: the two landscape tablets, and the
 * owner's tablet upright (`theme.css` §"THE TOTALS STRIP ON A TABLET HELD
 * UPRIGHT": under 51 rem wide and 68 rem tall or more). Not a phone, either
 * way.
 */
export const STRIP_DRAWN = new Set(
  OVERLAY_VIEWPORTS.filter(
    (each) =>
      (each.width >= 960 && each.height >= 768) ||
      (each.width >= 736 && each.width < 816 && each.height >= 1088),
  ).map((each) => each.name),
);

/** The upright tablets the strip is drawn on, which place it on the actions panel. */
export const STRIP_UPRIGHT = new Set(
  OVERLAY_VIEWPORTS.filter((each) => STRIP_DRAWN.has(each.name) && each.height > each.width).map(
    (each) => each.name,
  ),
);

/**
 * Where the strip is on the stage, beside the panels it is placed by:
 * landscape, along the bottom between the route panel and the actions panel;
 * upright, on the actions panel and in its column, beside the route panel.
 */
export function stripPlaceFaults(seen: StageMeasurement, viewport: Viewport): string[] {
  const strip = stripPanel(seen);
  if (strip === undefined) return ['no strip'];
  const route = seen.panels.find((each) => each.name.includes('oyl-hud__route'));
  const actions = seen.panels.find((each) => each.name.includes('oyl-hud__actions'));
  if (actions === undefined) return ['no actions panel'];
  const faults: string[] = [];
  if (route !== undefined && route.box.width > 1 && strip.box.left <= route.box.right) {
    faults.push(
      `strip ${String(strip.box.left)} not right of the route panel ${String(route.box.right)}`,
    );
  }
  if (STRIP_UPRIGHT.has(viewport.name)) {
    // On the actions panel, in the bottom row beside the route panel, and no
    // wider than the actions panel's column. With the route turned off what is
    // left of its panel is 82 px tall and the strip stands above it.
    if (strip.box.bottom > actions.box.top) faults.push('strip not above the actions panel');
    if (route !== undefined && route.box.width > 1 && route.box.height > 100) {
      if (strip.box.top < route.box.top) faults.push('strip above the route panel’s top');
    }
    if (strip.box.right > actions.box.right + 1) faults.push('strip past the actions panel');
    // #2418: its left edge is the actions panel's, not its column's.
    if (Math.abs(strip.box.left - actions.box.left) > 1) {
      faults.push(
        `strip's left edge ${String(Math.round(strip.box.left))} not the actions panel's ${String(Math.round(actions.box.left))}`,
      );
    }
  } else {
    if (viewport.height - strip.box.bottom > 16) faults.push('strip not along the bottom');
    if (strip.box.right >= actions.box.left) faults.push('strip not left of the actions panel');
  }
  return faults;
}

/** The strip's panel, where it is drawn. */
export function stripPanel(seen: StageMeasurement): StageMeasurement['panels'][number] | undefined {
  return seen.panels.find((each) => each.name.includes('oyl-hud__totals'));
}

/**
 * Each of the strip's cells holds its own words, and no two cells overlap —
 * PR #2413's review. `layoutFaults` holds each panel and each item against the
 * stage, not a value against its own cell: a value with `white-space: nowrap`
 * in a cell narrower than it prints over the next one and no fault says so.
 * So the words' own box (a `Range` over the cell) against the cell's, here.
 * None where no strip is drawn.
 */
export async function stripCellFaults(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const strip = document.querySelector('.oyl-hud__totals');
    if (strip === null || window.getComputedStyle(strip).display === 'none') return [];
    const cells = [...strip.children].map((cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      return {
        name: cell.querySelector('dt')?.textContent ?? '?',
        cell: cell.getBoundingClientRect(),
        words: range.getBoundingClientRect(),
      };
    });
    const faults: string[] = [];
    for (const { name, cell, words } of cells) {
      if (words.left < cell.left - 1 || words.right > cell.right + 1) {
        faults.push(
          `${name}: words ${String(Math.round(words.width))} px in a cell ${String(Math.round(cell.width))} px wide`,
        );
      }
    }
    cells.forEach((a, index) => {
      for (const b of cells.slice(index + 1)) {
        const across = Math.min(a.cell.right, b.cell.right) - Math.max(a.cell.left, b.cell.left);
        const down = Math.min(a.cell.bottom, b.cell.bottom) - Math.max(a.cell.top, b.cell.top);
        if (across > 1 && down > 1) faults.push(`${a.name} overlaps ${b.name}`);
      }
    });
    return faults;
  });
}
