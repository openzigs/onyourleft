// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A control focused by Shift+Tab is never under the sticky header — #990.
 *
 * Where the header sticks (`theme.css`, `(min-width: 64rem) and (min-height:
 * 40rem)`), Chromium scrolls a control that Shift+Tab reaches above the
 * viewport just far enough to put it at the TOP edge, which is where the
 * header is. Before #990 only the game's chooser allowed for that (#983):
 * on Settings, a long page, a control reached backwards could be focused
 * while the header covered it (WCAG 2.2 SC 2.4.11). `theme.css` now gives the
 * whole document a `scroll-padding-top` of the header's own height
 * (`--oyl-header-height`, #671) plus the top inset.
 *
 * The walk opens each long page ({@link LONG_PAGES}: the game's chooser since #3648, Files
 * and Settings before it, and Analysis since #3706) in `reflow.html` (the real `AppShell` over the
 * populated fixtures, #660), focuses the last control in `main`, and presses
 * Shift+Tab until focus leaves `main`, reading after each press how many
 * pixels of the focused control lie under the header. Every one must be
 * clear.
 *
 * ⚠️ **The control** puts `scroll-padding-top: 0` on the root, inline — the
 * padding taken away — and the same walk must then find a control under the
 * header. Without it a page too short to scroll, a header that did not stick
 * or a walk that focused nothing would all pass.
 *
 * ## What it does NOT prove
 *
 * A real tablet’s fonts, or any route but {@link LONG_PAGES}: the padding is the
 * document’s, so it applies to every route by construction, and Settings was
 * the one #983's review saw it on. Analysis is here because the padding alone
 * was NOT enough there (#3706): a focusable table taller than the space
 * between the paddings was scrolled bottom-first, so its top stayed under the
 * header, and `design/ScrollTable.tsx` §`showTopOnKeyboardFocus` scrolls it
 * top-first.
 */

import { expect, test, type Page } from '@playwright/test';

import { applyInsets, PIXEL_TABLET_LANDSCAPE_INSETS, resolvedInsets, type Insets } from './insets';

interface Viewport {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly insets: Insets;
}

const VIEWPORTS: readonly Viewport[] = [
  {
    name: 'a desktop window — 1280×800',
    width: 1280,
    height: 800,
    insets: { top: 0, right: 0, bottom: 0, left: 0 },
  },
  {
    name: 'a landscape tablet inside the Android shell — 1280×800, insets 36/32',
    width: 1280,
    height: 800,
    insets: PIXEL_TABLET_LANDSCAPE_INSETS,
  },
];

/**
 * The long pages the walk drives — #3642. It was Settings, the page #983's
 * review saw this on, until Settings became a list of groups beside the
 * chosen one: at 1280×800 each pane scrolls on its own between the header and
 * the bottom inset (#723), so the document no longer scrolls under the header
 * there and the control below found nothing to cover. It was Files until Files
 * became a list of jobs the same way (#3648). The trainer game's chooser, over
 * the populated fixture, scrolls the document at both viewports with controls
 * all through it, and the control below finds one under the header there.
 * Measured on #3648's branch, the other long pages fell short: Camera,
 * Devices, a ride's page, About and Segments did not fail the control at every
 * viewport, and Analysis put two of its focusable tables under the header on
 * the tablet with the padding in place.
 *
 * #3706 fixed that and walks Analysis too. Over the populated fixture its
 * fitness table (712 px) and best-power table (736 px) are taller than the
 * 684 px between the tablet's paddings. Before the fix they were focused 48
 * and 28 px under the header. With the padding removed, the control finds a
 * control under the header on Analysis as well.
 */
const LONG_PAGES = ['#/game', '#/analysis'] as const;

/** A sub-pixel's slack: a box that ends at the header's edge is clear of it. */
const SUBPIXEL_TOLERANCE = 0.5;

interface Focused {
  readonly name: string;
  /** How many CSS pixels of the control's height are under the header. */
  readonly covered: number;
}

async function open(page: Page, viewport: Viewport, longPage: string): Promise<void> {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await applyInsets(page, viewport.insets);
  const response = await page.goto('/reflow.html?data=populated');
  expect(
    response?.status(),
    'reflow.html did not load — is it named in vite.browser.config.ts build.rollupOptions.input?',
  ).toBe(200);
  await page.waitForFunction(() => window.__oylReflow !== undefined);
  expect(await page.evaluate(() => window.__oylReflow?.errors)).toEqual([]);
  expect(await page.evaluate(() => window.__oylReflow?.ready)).toBe(true);
  expect(await resolvedInsets(page)).toEqual(viewport.insets);
  const seen = await page.evaluate(async (hash) => window.__oylReflow?.visit(hash), longPage);
  expect(seen?.settledWithinPatience, `${longPage} did not settle`).toBe(true);
  expect(seen?.errors, `${longPage} raised an error`).toEqual([]);
}

/** Focus the last control in `main`, then Shift+Tab back through every one. */
async function backwardsWalk(page: Page): Promise<readonly Focused[]> {
  await page.evaluate(() => {
    const controls = [
      ...document.querySelectorAll<HTMLElement>(
        'main input, main select, main textarea, main button, main a[href], main summary',
      ),
    ].filter(
      (each) =>
        each.tabIndex >= 0 &&
        !(each as HTMLInputElement).disabled &&
        each.checkVisibility() &&
        each.getBoundingClientRect().height > 0,
    );
    const last = controls.at(-1);
    if (last === undefined) throw new Error('the long page has no controls');
    window.scrollTo(0, document.documentElement.scrollHeight);
    last.focus();
  });
  const read = () =>
    page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null;
      const main = document.querySelector('main');
      if (element === null || main === null || !main.contains(element)) {
        return undefined;
      }
      const header = document.querySelector('.oyl-header')?.getBoundingClientRect();
      if (header === undefined) throw new Error('no header');
      const box = element.getBoundingClientRect();
      const covered = Math.max(
        0,
        Math.min(box.bottom, header.bottom) - Math.max(box.top, header.top),
      );
      const name = (
        element.getAttribute('aria-label') ??
        (element as HTMLInputElement).labels?.[0]?.textContent ??
        element.textContent ??
        element.tagName
      )
        .trim()
        .slice(0, 60);
      return {
        name,
        covered,
        sticky: getComputedStyle(document.querySelector('.oyl-header')!).position,
      };
    });
  const seen: Focused[] = [];
  for (let press = 0; press < 400; press += 1) {
    const reading = await read();
    if (reading === undefined) break;
    expect(reading.sticky, 'the header does not stick at this viewport').toBe('sticky');
    seen.push({ name: reading.name, covered: reading.covered });
    await page.keyboard.press('Shift+Tab');
  }
  return seen;
}

for (const viewport of VIEWPORTS) {
  for (const longPage of LONG_PAGES) {
    test.describe(`#990 — ${longPage} — ${viewport.name}`, () => {
      test('no control reached by Shift+Tab on a long page is under the sticky header', async ({
        page,
      }) => {
        await open(page, viewport, longPage);
        const seen = await backwardsWalk(page);
        // The apparatus: the walk went through a page of controls.
        expect(seen.length).toBeGreaterThan(10);
        const under = seen.filter((each) => each.covered > SUBPIXEL_TOLERANCE);
        expect(under, 'focused under the header').toEqual([]);
      });

      test('the control — with the scroll padding removed, one is under the header', async ({
        page,
      }) => {
        await open(page, viewport, longPage);
        await page.evaluate(() => {
          document.documentElement.style.scrollPaddingTop = '0px';
        });
        const seen = await backwardsWalk(page);
        expect(seen.length).toBeGreaterThan(10);
        expect(seen.filter((each) => each.covered > SUBPIXEL_TOLERANCE).length).toBeGreaterThan(0);
      });
    });
  }

  /**
   * #3706: a table scrolled top-first only for the KEYBOARD. A press inside a
   * table whose top is under the header focuses its region too, with no
   * `:focus-visible`, and must not move the page to the table's top: the
   * rider pressed where they were reading.
   */
  test(`#3706 — a press inside a tall table under the header moves nothing — ${viewport.name}`, async ({
    page,
  }) => {
    await open(page, viewport, '#/analysis');
    const target = await page.evaluate(() => {
      const header = document.querySelector('.oyl-header')!.getBoundingClientRect();
      const tall = [...document.querySelectorAll<HTMLElement>('main .oyl-scroll-region')].find(
        (region) => region.getBoundingClientRect().height > 400,
      );
      if (tall === undefined) throw new Error('Analysis has no tall table');
      // Its top 100 px under the header's bottom edge, its middle on screen.
      window.scrollBy(0, tall.getBoundingClientRect().top - (header.bottom - 100));
      const box = tall.getBoundingClientRect();
      return {
        x: box.left + Math.min(box.width / 2, 200),
        y: header.bottom + 150,
        top: box.top,
        headerBottom: header.bottom,
        scrollY: window.scrollY,
      };
    });
    // The apparatus: the table's top is under the header before the press.
    expect(target.top).toBeLessThan(target.headerBottom - SUBPIXEL_TOLERANCE);
    await page.mouse.click(target.x, target.y);
    const after = await page.evaluate(() => ({
      scrollY: window.scrollY,
      focused: document.activeElement?.classList.contains('oyl-scroll-region') ?? false,
    }));
    // The press reached the region, so its focus handler ran.
    expect(after.focused, 'the press did not focus the table’s region').toBe(true);
    expect(after.scrollY, 'the press moved the page').toBe(target.scrollY);
  });

  /**
   * #3706: the handler scrolls only a table whose top is ABOVE the root's
   * `scroll-padding-top`. A forward Tab onto a tall table whose top is already
   * clear of the header must leave the page where it is, not pin the table to
   * the top of the viewport.
   */
  test(`#3706 — Tab onto a tall table whose top is clear of the header moves nothing — ${viewport.name}`, async ({
    page,
  }) => {
    await open(page, viewport, '#/analysis');
    const before = await page.evaluate(() => {
      const header = document.querySelector('.oyl-header')!.getBoundingClientRect();
      const tabbable = [
        ...document.querySelectorAll<HTMLElement>(
          'main input, main select, main textarea, main button, main a[href], main summary, main .oyl-scroll-region',
        ),
      ].filter((each) => each.tabIndex >= 0 && each.checkVisibility());
      const index = tabbable.findIndex(
        (each) =>
          each.classList.contains('oyl-scroll-region') && each.getBoundingClientRect().height > 400,
      );
      if (index < 1) throw new Error('Analysis has no tall table preceded by a control');
      const tall = tabbable[index]!;
      // Its top 100 px under the header's bottom edge: clear of the header.
      window.scrollBy(0, tall.getBoundingClientRect().top - (header.bottom + 100));
      tabbable[index - 1]!.focus({ preventScroll: true });
      return {
        scrollY: window.scrollY,
        top: tall.getBoundingClientRect().top,
        headerBottom: header.bottom,
      };
    });
    // The apparatus: the table's top is clear of the header before the Tab.
    expect(before.top).toBeGreaterThan(before.headerBottom);
    await page.keyboard.press('Tab');
    const after = await page.evaluate(() => ({
      scrollY: window.scrollY,
      focused: document.activeElement?.classList.contains('oyl-scroll-region') ?? false,
    }));
    expect(after.focused, 'Tab did not reach the table’s region').toBe(true);
    expect(after.scrollY, 'Tab moved the page').toBe(before.scrollY);
  });
}
