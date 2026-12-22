// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The app shell, laid out by a real engine — #307's review.
 *
 * ## The hole this closes
 *
 * #307 made `.oyl-header` sticky and gave `.oyl-main` a `scroll-margin-top`,
 * and every gate in the repository stayed green while the result was, at
 * 320×256, a header covering **70% of the viewport** and a "Skip to main
 * content" that landed the `<h1>` **entirely behind it**. The review's durable
 * finding was that this repository's accessibility gate is structurally blind
 * to *layout*: jsdom performs no layout (docs/agents/accessibility.md §4e), `theme.a11y.test.ts`
 * reads the stylesheet as a file, and the browser gate rendered a map, a 3D
 * scene and a HUD panel — never the chrome.
 *
 * So `position`, `z-index`, `scroll-margin-top` and the height of persistent
 * chrome had **zero** coverage, and `test:a11y` passing was not evidence about
 * any of them. This file is the missing measurement.
 *
 * ## Which assertions are invariants and which are the literal regression
 *
 * Both kinds are here on purpose and they fail for different reasons.
 *
 * - {@link PERSISTENT_CHROME_BUDGET} is the **invariant**. It says nothing
 *   about `position: sticky`: it scrolls the page and asks how much of the
 *   viewport the chrome still covers. A header made sticky again at a phone's
 *   width fails it, and so would a fixed footer, a banner, or anything else
 *   somebody pins to the edge of a small screen later.
 * - the skip-link and stacking tests pin the two **specific** defects, so that
 *   a failure names the thing a rider would experience rather than a ratio.
 *
 * ## Why every assertion is taken from the browser
 *
 * Nothing here recomputes a layout. Every number is `getBoundingClientRect`,
 * `getComputedStyle`, `scrollY` or `elementFromPoint`, read out of Chromium
 * after it has laid the real markup out under the real stylesheet. A harness
 * that worked out where the `h1` ought to be would be measuring itself — the
 * lesson `hud-harness.tsx` records.
 *
 * ## What this does NOT prove
 *
 * That the shell looks right; there is no reference image and ADR 0009 forbids
 * deriving one from another product. That it works on a real phone; a 320 px
 * viewport in a headless Chromium is not a handlebar in the rain. And nothing
 * about colour beyond the one background asserted below —
 * `contrast.a11y.test.ts` owns the palette.
 */

import { expect, test, type Browser, type Page } from '@playwright/test';

import { AA_LARGE_TEXT_OR_NON_TEXT, AA_TEXT, contrastRatio } from '../src/design/contrast';
import {
  COLOUR_TOKENS,
  CONTRAST_REQUIREMENTS,
  FONT_SIZE_TOKENS,
  ILLUSTRATION_TOKENS,
  PLATFORM_CHECK_MARK,
  THEMES,
  paletteColours,
  type ColourToken,
  type Theme,
} from '../src/design/tokens';
import type * as illustrationKit from '../src/design/illustration/index';
import { ILLUSTRATION_PAINTS } from '../src/design/illustration/paint';
import { decodePng } from '../src/game/model-bytes-testing';
import {
  applyInsets,
  IPHONE_ISLAND_PORTRAIT_INSETS_ASSUMED,
  IPHONE_NOTCH_PORTRAIT_INSETS_ASSUMED,
  PIXEL_TABLET_LANDSCAPE_INSETS,
  PIXEL_TABLET_PORTRAIT_INSETS_ASSUMED,
  resolvedInsets,
  type Insets,
} from './insets';
import { attachSharedPageOnFailure, releaseSharedPage, sharedPage } from './shared-load';
import { PAUSE_MUSIC_NAME } from '../src/shell/OtherPlayerControls';
import { isRideRoute } from '../src/shell/route-motion';
import { ALL_ROUTES, hrefFor, NAV_GROUPS, routeById, routesInGroup } from '../src/shell/routes';

/**
 * The viewports measured, and why each is here.
 *
 * ⚠️ 320×256 is not a device. It is the viewport **WCAG 2.2 SC 1.4.10 (Reflow,
 * AA)** names, and it is what a 1280×1024 window becomes at 400% zoom — so it
 * is the low-vision reader this product has, not a phone nobody owns. It is
 * first in the list because it is the one that found the defect.
 */
const VIEWPORTS = [
  { name: '320×256 — the SC 1.4.10 viewport', width: 320, height: 256 },
  { name: '375×667 — a phone', width: 375, height: 667 },
  { name: '768×1024 — a tablet', width: 768, height: 1024 },
  { name: '1024×640 — the smallest the sticky query admits', width: 1024, height: 640 },
  { name: '1280×800 — a laptop', width: 1280, height: 800 },
] as const;

/**
 * The most of a viewport that chrome may still cover once the page is scrolled.
 *
 * ⚠️ **17 %, down from 20 % — #671, and a reviewer who remembers 0.2 is reading
 * the old file.** The area is the header and the navigation together (#427),
 * and it is published per viewport on every run (`chrome area` in the log and
 * in each case's annotations). Measured in the lockfile-pinned Chromium,
 * before (`main` at 4b0ba28) and after #671:
 *
 *   320×256    0 px²       0.0 %  →       0 px²   0.0 %   nothing pinned
 *   375×667    23 561 px²  9.4 %  →  23 561 px²   9.4 %   the bar alone
 *   768×1024   90 112 px² 11.5 %  →  90 112 px²  11.5 %   the rail alone
 *   1024×640  123 712 px² 18.9 %  → 101 248 px²  15.4 %   rail + sticky header
 *   1280×800  156 224 px² 15.3 %  → 127 616 px²  12.5 %   rail + sticky header
 *
 * Only the two viewports where the header sticks moved, because everywhere
 * else it scrolls away; the worst case is still 1024×640, the smallest the
 * sticky query admits, and it is now a 48 px header beside the 88 px rail.
 *
 * **The margin is 1.6 points over that worst case**, and it is sized against
 * what can move: both boxes are DECLARED lengths now (`--oyl-header-height`,
 * the rail's 5.5rem), so a font-metric difference between Chromium builds
 * cannot move the area at all, and the margin is room for a header about 10 px
 * taller than the declared one and no more. The header #671 replaced — 72 px —
 * is 18.9 % at 1024×640 and fails, which is the measured control.
 */
const PERSISTENT_CHROME_BUDGET = 0.17;

/**
 * Each viewport's published chrome area from the run before #944 restyled the
 * navigation (main at 7f7241a7, 2026-10-01), in px² — and the most it may be
 * now. #944's first criterion is that the published area is NO LARGER at any
 * viewport, which the budget alone cannot say: the bar at 375×667 is 9.4 % of
 * the viewport against a budget of 17 %, so a bar twelve pixels taller passes
 * the budget and fails this. Measured after #944: 0, 22 811, 90 112, 101 248
 * and 127 616 — the bar two pixels shorter, the rail unchanged.
 *
 * ⚠️ Rounded UP from the published figure, which is itself rounded: these are
 * ceilings, not targets, and a figure under one is an improvement the next
 * change may keep.
 */
const CHROME_AREA_BEFORE_944: Readonly<Record<(typeof VIEWPORTS)[number]['name'], number>> = {
  '320×256 — the SC 1.4.10 viewport': 0,
  '375×667 — a phone': 23_562,
  '768×1024 — a tablet': 90_112,
  '1024×640 — the smallest the sticky query admits': 101_248,
  '1280×800 — a laptop': 127_616,
};

/**
 * How far clear of the chrome a heading has to land after a fragment jump, in
 * CSS pixels.
 *
 * Without a sticky header the gap is `.oyl-main`'s own 1.5rem top padding —
 * 24px — so anything much under that is a regression against the layout with no
 * sticky header at all, and a heading flush against the bottom edge of the
 * chrome reads as part of the chrome rather than as the top of the page.
 *
 * ⚠️ This floor, not the sign of the gap, is what pins the `scroll-margin-top`
 * VALUE. #307 shipped `5rem` (80px); inside the media query the header measures
 * 97px, so the heading would land 7px clear — positive, and a
 * `heading >= chrome` assertion would pass it. 16px is under the 24px the
 * non-sticky layout gives and over the 7px that value produces, so the gate
 * fails the number rather than only failing its absence.
 */
const MINIMUM_HEADING_CLEARANCE = 16;

/** `#cbcdd0`, elevation 3 in `design/tokens.ts`, as Chromium reports a colour. */
const ELEVATION_3 = 'rgb(203, 205, 208)';

async function openShell(page: Page): Promise<void> {
  await page.goto('/shell.html');
  await page.waitForSelector('html[data-oyl-shell-ready]');
}

/**
 * One load of `url` at `size`, shared by the cases that only READ it — #1128,
 * `shared-load.ts`'s rule: a case that scrolls, focuses, presses, strips a
 * style, takes a screenshot or reads a request takes its own `page` and loads
 * its own, as every control here does. The key names the page, the viewport and
 * the palette, and the load checks the page really is at that size and in that
 * palette, so two cases cannot share a page laid out for a third.
 */
async function sharedShell(
  browser: Browser,
  size: { readonly width: number; readonly height: number },
  {
    url = '/shell.html',
    theme = 'light',
    open = openShell,
  }: { url?: string; theme?: Theme; open?: (page: Page) => Promise<void> } = {},
): Promise<Page> {
  return sharedPage(
    browser,
    `${url} at ${String(size.width)}×${String(size.height)}, ${theme}`,
    async (page) => {
      await open(page);
      const seen = await page.evaluate(() => ({
        width: window.innerWidth,
        height: window.innerHeight,
        theme: document.documentElement.dataset['theme'],
      }));
      expect(seen, 'the shared load is not the page its key names').toEqual({
        width: size.width,
        height: size.height,
        theme,
      });
    },
    test.info(),
  );
}

// The page the cases below share goes when this file's cases do (`shared-load.ts`).
test.afterAll(releaseSharedPage);
// What a red shared case read, since the `page` fixture's screenshot is not it (#1076).
test.afterEach(async () => {
  await attachSharedPageOnFailure(test.info());
});

/** Two animation frames, which is when a scroll a focus call caused has settled. */
async function settled(page: Page): Promise<void> {
  await page.evaluate(
    async () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      }),
  );
}

for (const viewport of VIEWPORTS) {
  test.describe(viewport.name, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('the stylesheet loaded and the page can scroll, or nothing below means anything', async ({
      browser,
    }) => {
      // The control, and it is not ceremony. Both of the measurements this file
      // exists for are trivially satisfied by a broken page: chrome that is
      // zero pixels tall is inside any budget, and a document shorter than the
      // viewport cannot scroll, so a fragment jump moves nothing and the `h1`
      // is "clear of the header" by having never moved. Every viewport above
      // 320×640 reported exactly that on this harness's first run, before
      // `shell-harness.tsx` §SPACER_PIXELS existed.
      const page = await sharedShell(browser, viewport);

      const state = await page.evaluate(() => {
        const header = document.querySelector('.oyl-header');
        const region = document.querySelector('.oyl-main');
        if (header === null || region === null) throw new Error('no .oyl-header or no .oyl-main');
        return {
          headerBackground: getComputedStyle(header).backgroundColor,
          scrollable: document.documentElement.scrollHeight - window.innerHeight,
          overflowsViewport: region.getBoundingClientRect().height - window.innerHeight,
        };
      });

      // ⚠️ Not the header's HEIGHT, which this used to require be positive:
      // since #671 the header is zero tall below the rail breakpoint on
      // purpose. Its computed surface below says the stylesheet loaded, and
      // §"#671" measures the height against what `theme.css` declares.
      expect(
        state.headerBackground,
        'the header is not painted in the elevation-3 surface. Either theme.css did not load, ' +
          'or the ramp and the rules that use it have drifted apart',
      ).toBe(ELEVATION_3);
      expect(
        state.scrollable,
        'the document is not taller than the viewport, so nothing below can scroll and the ' +
          'skip-link assertions would pass over a page that never moved',
      ).toBeGreaterThan(200);

      // ⚠️ The second half of the control, and the one that is easy to leave
      // out. A `focus()` on an element that already fits on screen scrolls to
      // the top of the document and stops — `scroll-margin-top` is never
      // consulted, and the skip-link test below passes without ever exercising
      // the property it is about. Measured: with the harness spacer placed
      // after the footer instead of inside `main`, `scroll-margin-top: 5rem` —
      // the value #307 shipped and its review blocked on — left the entire
      // spec green. `main` taller than the viewport is what the product's own
      // views are, and it is what makes the measurement real.
      expect(
        state.overflowsViewport,
        '<main> fits inside the viewport, so focusing it scrolls to the top of the document ' +
          'and scroll-margin-top is never applied. Every skip-link assertion in this file is ' +
          'then vacuous — see shell-harness.tsx §SPACER_PIXELS',
      ).toBeGreaterThan(0);
    });

    test('content is not required to scroll in two dimensions (SC 1.4.10)', async ({ browser }) => {
      const page = await sharedShell(browser, viewport);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );

      // The literal requirement of SC 1.4.10 for vertical-scrolling content:
      // at 320 CSS px there is no horizontal scrollbar. Sub-pixel rounding is
      // tolerated; a wrapped nav or an over-wide table is not.
      expect(
        overflow,
        'the page scrolls horizontally, which SC 1.4.10 forbids',
      ).toBeLessThanOrEqual(1);
    });

    test('persistent chrome leaves the viewport to the content', async ({ page }) => {
      await openShell(page);

      // Scroll well past anything in the flow. Whatever still covers part of
      // the viewport after this is, by definition, persistent.
      await page.evaluate(() => {
        window.scrollTo(0, 2000);
      });
      await settled(page);

      const covered = await page.evaluate(() => {
        const header = document.querySelector('.oyl-header');
        const nav = document.querySelector('nav[aria-label="Primary"]');
        if (header === null || nav === null) throw new Error('no .oyl-header or no Primary nav');
        // ⚠️ Since #427 the header is not the only chrome: the navigation is a
        // bar pinned to the bottom or a rail pinned to the side. So what is
        // measured is AREA — how much of the viewport the header and the
        // navigation still cover between them — and a height share is the
        // special case of it the header alone used to be.
        const clip = (box: DOMRect) => ({
          left: Math.max(box.left, 0),
          top: Math.max(box.top, 0),
          right: Math.min(box.right, window.innerWidth),
          bottom: Math.min(box.bottom, window.innerHeight),
        });
        const area = (box: { left: number; top: number; right: number; bottom: number }) =>
          Math.max(0, box.right - box.left) * Math.max(0, box.bottom - box.top);
        const a = clip(header.getBoundingClientRect());
        const b = clip(nav.getBoundingClientRect());
        const both = {
          left: Math.max(a.left, b.left),
          top: Math.max(a.top, b.top),
          right: Math.min(a.right, b.right),
          bottom: Math.min(a.bottom, b.bottom),
        };
        const visible = area(a) + area(b) - area(both);
        return {
          visible,
          viewport: window.innerWidth * window.innerHeight,
          scrollY: window.scrollY,
        };
      });

      expect(covered.scrollY, 'the page did not scroll, so this measures nothing').toBeGreaterThan(
        0,
      );

      const share = covered.visible / covered.viewport;
      // Published, not only bounded (#671): the budget is set from these.
      const published = `${covered.visible.toFixed(0)} px², ${(share * 100).toFixed(2)} % of ${String(
        covered.viewport,
      )} px²`;
      console.log(`chrome area, ${viewport.name}: ${published}`);
      test.info().annotations.push({ type: 'chrome area', description: published });
      expect(
        share,
        `the header and the navigation still cover ${covered.visible.toFixed(0)} px² of a ${String(
          covered.viewport,
        )} px² viewport — ${(share * 100).toFixed(1)}%. Persistent chrome on a small viewport is ` +
          'the #307 regression: at 320×256, the viewport SC 1.4.10 names, a sticky eleven-link ' +
          'header left 78px for the content. theme.css bounds this with a media query; see the ' +
          'block below .oyl-main',
      ).toBeLessThanOrEqual(PERSISTENT_CHROME_BUDGET);
      expect(
        covered.visible,
        `the header and the navigation cover ${covered.visible.toFixed(0)} px², more than the ` +
          `${String(CHROME_AREA_BEFORE_944[viewport.name])} px² they covered before #944 — the ` +
          'navigation grew. See CHROME_AREA_BEFORE_944',
      ).toBeLessThanOrEqual(CHROME_AREA_BEFORE_944[viewport.name]);
    });

    /*
     * ⚠️ This covers **every route change as well as the skip link**, and that
     * is worth saying because the skip link looks like a rare path.
     * `AppShell.skipToContent` calls `mainRef.current.focus()`, and so does the
     * `useEffect` that runs on every route change — the same call, the same
     * scroll, the same `scroll-margin-top`. A rider who never presses Tab meets
     * this on every tap of the navigation.
     */
    test('“Skip to main content” lands the heading where it can be read', async ({ page }) => {
      await openShell(page);

      // Tab, rather than `focus()`, because the skip link is revealed by
      // `:focus-visible` and a scripted focus does not reliably satisfy it.
      // This is also what a keyboard user actually does, and the skip link is
      // the first focusable thing in the document.
      await page.keyboard.press('Tab');
      await expect(page.locator('.oyl-skip-link')).toBeFocused();

      await page.locator('.oyl-skip-link').press('Enter');
      await settled(page);

      const landed = await page.evaluate(() => {
        const header = document.querySelector('.oyl-header');
        const heading = document.querySelector('h1');
        const main = document.querySelector('.oyl-main');
        if (header === null || heading === null || main === null) {
          throw new Error('the shell is missing its header, its h1 or its main');
        }
        const headerBox = header.getBoundingClientRect();
        const headingBox = heading.getBoundingClientRect();
        return {
          // Zero when the header has scrolled away, its height when pinned.
          headerBottom: Math.max(0, Math.min(headerBox.bottom, window.innerHeight)),
          headingTop: headingBox.top,
          headingBottom: headingBox.bottom,
          viewport: window.innerHeight,
          focusedMain: document.activeElement === main,
          scrollY: window.scrollY,
        };
      });

      // The control for this one: if focus never reached `main`, the scroll
      // that follows from it never happened either and the numbers below are
      // about a page nobody skipped into.
      expect(landed.focusedMain, 'focus did not reach <main>, so no fragment jump occurred').toBe(
        true,
      );

      expect(
        landed.headingTop - landed.headerBottom,
        `the h1 is at y=${landed.headingTop.toFixed(0)} with the header occupying ` +
          `0..${landed.headerBottom.toFixed(0)}. The heading a rider was just sent to is ` +
          'underneath the chrome, or close enough to it to read as part of it — #307 shipped ' +
          'this with scroll-margin-top: 5rem (80px) against a header of 97px to 178px',
      ).toBeGreaterThanOrEqual(MINIMUM_HEADING_CLEARANCE);

      expect(
        landed.headingBottom,
        'the h1 is below the fold after skipping to it, which is the same failure upside down',
      ).toBeLessThanOrEqual(landed.viewport);
    });

    test('the focused skip link is painted above the header, not under it', async ({ page }) => {
      await openShell(page);
      await page.keyboard.press('Tab');
      await expect(page.locator('.oyl-skip-link')).toBeFocused();
      await settled(page);

      const hit = await page.evaluate(() => {
        const link = document.querySelector('.oyl-skip-link');
        const header = document.querySelector('.oyl-header');
        if (link === null || header === null) throw new Error('no skip link or no header');
        const box = link.getBoundingClientRect();
        const centre = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );

        // The control: a point inside the header and clear of the link has to
        // hit the header. Without it, an `elementFromPoint` that returned
        // `null` for everything — an off-screen link, a zero-size box — would
        // make the assertion below unfalsifiable.
        //
        // ⚠️ Since #671 the header has NO box below the rail breakpoint, so
        // there it is the far end of the `h1`'s box that has to hit the `h1`
        // — the same proof that hit-testing sees this page, on the one thing
        // every route is sure to have, and clear of the link, which on a
        // phone sits over the heading's start. ⚠️ Since #2065 that is the
        // title BLOCK's far end: the `h1` is as wide as its words, beside the
        // line under it, and on a phone the link covers all of it. Since #2056
        // short of the room the title keeps for the header's mute, which is
        // drawn there: the block's content box, less the `h1`'s end padding.
        const headerBox = header.getBoundingClientRect();
        const heading = document.querySelector('main > .oyl-view-head');
        if (heading === null) throw new Error('no title block');
        const headingBox = heading.getBoundingClientRect();
        const title = heading.querySelector(':scope > h1');
        if (title === null) throw new Error('no title in the title block');
        const contentRight =
          headingBox.right -
          Number.parseFloat(getComputedStyle(heading).paddingInlineEnd) -
          Number.parseFloat(getComputedStyle(title).paddingInlineEnd);
        const [target, x, y] =
          headerBox.height > 0
            ? [header, headerBox.right - 4, headerBox.top + headerBox.height / 2]
            : [heading, contentRight - 4, headingBox.top + headingBox.height / 2];
        const elsewhere = document.elementFromPoint(x, y);

        return {
          onLink: centre !== null && link.contains(centre),
          onHeaderElsewhere: elsewhere !== null && target.contains(elsewhere),
          linkHeight: box.height,
        };
      });

      expect(hit.linkHeight, 'the skip link has no box to hit-test').toBeGreaterThan(0);
      expect(
        hit.onHeaderElsewhere,
        'a point inside the header (or, where the header is folded away, the title block) does not hit ' +
          'it, so this hit test proves nothing',
      ).toBe(true);
      expect(
        hit.onLink,
        'the focused skip link is not the topmost thing at its own centre. The header is ' +
          'painted over it — invisible to the only input method that uses it, while remaining ' +
          'perfectly focusable and therefore invisible to the accessibility audit too. ' +
          'theme.css keeps the header’s z-index below the link’s 10 for exactly this reason',
      ).toBe(true);
    });
  });
}

/**
 * The apparatus control for the chrome budget, and it is the one this file
 * would be worthless without.
 *
 * "How much of the viewport does the chrome still cover after scrolling" is
 * trivially inside any budget when the answer is **zero for the wrong reason**
 * — and that is exactly what this spec did on its first draft. The harness
 * extended the document with a spacer placed after `.oyl-shell`, so scrolling
 * carried the whole shell off the top; the header measured 0 px; and the
 * budget test passed *with `position: sticky` restored unconditionally*, which
 * is the precise defect it exists to catch.
 *
 * So this asserts the apparatus can see pinned chrome at all. At 1280×800 the
 * header is sticky by design, and after a long scroll it has to still be
 * covering part of the viewport. If it does not, every per-viewport budget
 * assertion above is passing over nothing and this is the test that says so.
 */
test.describe('the apparatus can see chrome that stays', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('a pinned header is still measured after the page has scrolled', async ({ page }) => {
    await openShell(page);
    await page.evaluate(() => {
      window.scrollTo(0, 2000);
    });
    await settled(page);

    const visible = await page.evaluate(() => {
      const header = document.querySelector('.oyl-header');
      if (header === null) throw new Error('no .oyl-header');
      const box = header.getBoundingClientRect();
      return Math.max(0, Math.min(box.bottom, window.innerHeight) - Math.max(box.top, 0));
    });

    expect(
      visible,
      'the header covers nothing after scrolling on a viewport where theme.css makes it ' +
        'sticky. Either the sticky rule is gone, or — the failure this test was written for — ' +
        'the harness has scrolled past the header’s own containing block, in which case every ' +
        'chrome-budget assertion in this file is vacuous. See shell-harness.tsx §SPACER_PIXELS',
    ).toBeGreaterThan(0);
  });
});

/**
 * The coupling `theme.css` claims between the two rules it puts in one block.
 *
 * `scroll-margin-top` is meaningless when the header is not sticky and wrong
 * when it is absent. Declaring them together is what stops one being edited
 * without the other, and this is what says the pairing still holds — read off
 * the browser at both ends of the query rather than out of the stylesheet.
 */
test.describe('the sticky header and its scroll margin are one decision', () => {
  test('both are off below the breakpoint and both are on above it', async ({ browser }) => {
    async function read(width: number, height: number): Promise<[string, string]> {
      const page = await browser.newPage({ viewport: { width, height } });
      await openShell(page);
      const measured = await page.evaluate(() => {
        const header = document.querySelector('.oyl-header');
        const main = document.querySelector('.oyl-main');
        if (header === null || main === null) throw new Error('no header or no main');
        return [getComputedStyle(header).position, getComputedStyle(main).scrollMarginTop] as [
          string,
          string,
        ];
      });
      await page.close();
      return measured;
    }

    const [smallPosition, smallMargin] = await read(375, 667);
    expect(smallPosition, 'the header sticks at a phone’s width, which #307’s review found').toBe(
      'static',
    );
    expect(
      smallMargin,
      'a scroll margin is reserved for a header that is not there, pushing the heading down for ' +
        'no reason',
    ).toBe('0px');

    const [largePosition, largeMargin] = await read(1280, 800);
    expect(
      largePosition,
      'the header no longer sticks anywhere, which leaves the scroll margin below guarding ' +
        'nothing — delete both or restore both',
    ).toBe('sticky');
    expect(
      Number.parseFloat(largeMargin),
      'the header sticks and nothing compensates the fragment jump for it',
    ).toBeGreaterThan(0);
  });
});

/**
 * A smaller header, and the band under the status bar — #671.
 *
 * ## What was wrong
 *
 * Since #427 put the navigation in a bar and a rail, the header held only the
 * wordmark, and it was still 72 px: on a phone a third header above the
 * section row and the `h1`, while the bar already said where you were. And
 * with the tablet's edge-to-edge insets the header began at y = 36 — `body` is
 * padded by the inset — so a band of canvas showed under the status bar while
 * the rail beside it painted to y = 0. Capacitor's status-bar colour does
 * nothing on Android 16, so the page has to paint that band itself.
 *
 * ## What is measured, and the control that makes it mean something
 *
 * At the three viewports #671 names and the two tablet ones #439 measured:
 * the header's height, read from the browser and published; and, with the
 * insets applied to the ENGINE (`insets.ts`) and read back, the pixel at
 * (50 %, 18) — the middle of a 36 px status bar — read off a screenshot and
 * required to be the header's surface token, at load and again after a long
 * scroll, when content has passed beneath it.
 *
 * ⚠️ **The control is the header as it was**, put back over the shipped
 * stylesheet by {@link BEFORE_671}: the same page must then FAIL both — a
 * header of at least 72 px and a pixel that is not the token. Without it a
 * pixel sampled from a page that never applied its insets, or a header that
 * never rendered, would pass as readily as a correct one.
 *
 * ## What this does NOT prove
 *
 * Anything on the owner's tablet. The insets are the ones read off it (#439),
 * and the upright ones are assumed; whether a real status bar shows the band
 * as the header's colour is a device check, written into the pull request.
 */
const HEADER_VIEWPORTS: readonly {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly insets: Insets;
}[] = [
  { name: '320×256', width: 320, height: 256, insets: PIXEL_TABLET_LANDSCAPE_INSETS },
  { name: '390×844', width: 390, height: 844, insets: PIXEL_TABLET_LANDSCAPE_INSETS },
  { name: '844×390', width: 844, height: 390, insets: PIXEL_TABLET_LANDSCAPE_INSETS },
  {
    name: 'tablet 1280×800, insets 36/32',
    width: 1280,
    height: 800,
    insets: PIXEL_TABLET_LANDSCAPE_INSETS,
  },
  {
    name: 'tablet 800×1280, insets 36/32 (assumed)',
    width: 800,
    height: 1280,
    insets: PIXEL_TABLET_PORTRAIT_INSETS_ASSUMED,
  },
];

/** The wordmark bar #671 replaced, in CSS pixels, measured on `main` at 4b0ba28. */
const WORDMARK_BAR_PIXELS = 72;

/** Where the status bar's middle is: half the 36 px inset read off the tablet. */
const STATUS_BAR_ROW = 18;

/**
 * The header's rules as they were before #671, laid over the shipped
 * stylesheet — the control. The same declarations `theme.css` had at 4b0ba28,
 * plus the one thing that undoes the band: the pseudo-element's content.
 */
const BEFORE_671 = `
  .oyl-header { display: block !important; min-height: 0 !important;
    padding: var(--oyl-space-md) !important;
    border-bottom: 1px solid var(--oyl-color-border) !important; }
  .oyl-wordmark { position: static !important; width: auto !important; height: auto !important;
    margin: 0 0 var(--oyl-space-sm) !important; overflow: visible !important;
    clip-path: none !important; white-space: normal !important; }
  .oyl-header::before { content: none !important; }
`;

interface HeaderReading {
  readonly height: number;
  readonly top: number;
  readonly atLoad: string;
  readonly afterScroll: string;
  readonly headerTopAfterScroll: number;
}

async function readHeader(
  page: Page,
  viewport: (typeof HEADER_VIEWPORTS)[number],
  path: (name: string) => string,
  control: boolean,
): Promise<HeaderReading> {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await applyInsets(page, viewport.insets);
  await openShell(page);
  // The insets must be the ones the page resolved, or this measured nothing.
  expect(await resolvedInsets(page)).toEqual(viewport.insets);
  if (control) {
    await page.addStyleTag({ content: BEFORE_671 });
    await settled(page);
  }
  const box = await page.evaluate(() => {
    const header = document.querySelector('.oyl-header');
    if (header === null) throw new Error('no .oyl-header');
    const measured = header.getBoundingClientRect();
    return { height: measured.height, top: measured.top };
  });
  const pixel = async (name: string): Promise<string> => {
    const file = path(name);
    await page.screenshot({
      path: file,
      clip: { x: Math.floor(viewport.width / 2), y: STATUS_BAR_ROW, width: 1, height: 1 },
    });
    const png = decodePng(file);
    return `#${[0, 1, 2]
      .map((channel) => (png.data[channel] ?? 0).toString(16).padStart(2, '0'))
      .join('')}`;
  };
  const atLoad = await pixel('at-load.png');
  await page.evaluate(() => {
    window.scrollTo(0, 2000);
  });
  await settled(page);
  expect(await page.evaluate(() => window.scrollY), 'the page did not scroll').toBeGreaterThan(0);
  const scrolled = await pixel('after-scroll.png');
  // A POSITIONED element scrolled under the band — a pane, a map, anything
  // with `position: relative` — paints above an unpositioned one in document
  // order, and so above a band with no `z-index` of its own. The same pixel is
  // read again with everything in `main` positioned and opaque, which changes
  // no box: the harness's spacer is transparent, and a band beneath a
  // transparent box reads as a band above it.
  await page.addStyleTag({
    content: '.oyl-main * { position: relative; background: var(--oyl-color-canvas); }',
  });
  await settled(page);
  const positioned = await pixel('after-scroll-positioned.png');
  const afterScroll = scrolled === positioned ? scrolled : `${scrolled} / ${positioned} positioned`;
  const headerTopAfterScroll = await page.evaluate(
    () => document.querySelector('.oyl-header')?.getBoundingClientRect().top ?? Number.NaN,
  );
  return { ...box, atLoad, afterScroll, headerTopAfterScroll };
}

for (const viewport of HEADER_VIEWPORTS) {
  test.describe(`#671 — the header at ${viewport.name}`, () => {
    test('is under 72 px, and the status bar’s band is the header’s surface', async ({
      page,
    }, info) => {
      const read = await readHeader(page, viewport, (name) => info.outputPath(name), false);
      const published =
        `header ${read.height.toFixed(1)} px at y=${read.top.toFixed(0)}; ` +
        `(50 %, ${String(STATUS_BAR_ROW)}) ${read.atLoad} at load, ${read.afterScroll} scrolled`;
      console.log(`#671 ${viewport.name}: ${published}`);
      info.annotations.push({ type: 'header', description: published });

      expect(
        read.height,
        `the header is ${read.height.toFixed(1)} px — the wordmark bar #671 folded was ` +
          `${String(WORDMARK_BAR_PIXELS)} px`,
      ).toBeLessThan(WORDMARK_BAR_PIXELS);
      if (viewport.width < 600) {
        expect(read.height, 'below the rail breakpoint the wordmark bar is folded away').toBe(0);
      }
      expect(
        read.atLoad,
        'the band under the status bar is not the header’s surface — a strip of canvas where ' +
          'the tablet showed one (theme.css §`.oyl-header::before`)',
      ).toBe(COLOUR_TOKENS.surfaceOverlay);
      expect(
        read.afterScroll,
        'content scrolled up into the status bar’s band instead of passing beneath it',
      ).toBe(COLOUR_TOKENS.surfaceOverlay);
      if (read.height > 0 && viewport.width >= 1024 && viewport.height >= 640) {
        // Where it sticks, it sticks under the band rather than behind it.
        expect(read.headerTopAfterScroll, 'the sticky header is under the status bar').toBe(
          viewport.insets.top,
        );
      }
    });

    test('the control — the header as it was fails both', async ({ page }, info) => {
      const read = await readHeader(page, viewport, (name) => info.outputPath(name), true);
      console.log(
        `#671 control ${viewport.name}: header ${read.height.toFixed(1)} px, ` +
          `(50 %, ${String(STATUS_BAR_ROW)}) ${read.atLoad}`,
      );
      expect(
        read.height,
        'the old header measures under 72 px, so the height assertion cannot fail',
      ).toBeGreaterThanOrEqual(WORDMARK_BAR_PIXELS);
      expect(
        read.atLoad,
        'the band is the header’s colour without the rule that paints it, so the pixel ' +
          'assertion cannot fail',
      ).toBe(COLOUR_TOKENS.canvas);
    });
  });
}

/**
 * The band over the gesture bar, and focus that stops above it — #1441.
 *
 * ## What was wrong
 *
 * On the owner's Pixel Tablet, edge-to-edge, the gesture handle was drawn over
 * the page at the bottom of every screen: over a sentence on Home, over table
 * rows on a ride's page. `body`'s padding (#439) keeps the END of a page clear
 * of the inset, but everything that scrolled past the bottom edge before the
 * end passed under the handle.
 *
 * ## What is measured, and the control that makes it mean something
 *
 * At #671's viewports, with the insets applied to the ENGINE and read back:
 *
 * - the pixel in the middle of the 32 px bottom inset, below the middle of
 *   `main`, with the page scrolled into its long spacer and everything in
 *   `main` positioned and painted {@link CONTENT_PAINT} — it must be the
 *   canvas (or, where the phone's navigation bar already sat there, the bar's
 *   surface), never the content;
 * - two screens of buttons walked with Tab from the top — the lowest bottom
 *   edge any of them is focused at must be above the inset, not inside it.
 *
 * ⚠️ **Which viewports prove the band itself** (#1472's review nit): 320×256,
 * 844×390 and both tablets, where nothing else is fixed over the inset, so the
 * canvas pixel is the band's own paint and the control's content pixel is
 * what it hides. At **390×844** the phone's navigation BAR is fixed over the
 * inset, so the pixel reads the bar's surface with the band and without it:
 * that viewport proves only that the band is ordered UNDER the bar (it would
 * read the canvas if it painted over it), and its control asserts the focus
 * half alone. Focus against the TOP of that bar is §"#1472" below.
 *
 * ⚠️ **The control takes the two rules off** (`theme.css` §`.oyl-shell::after`
 * and the root's `scroll-padding-bottom`) and the same page must then FAIL
 * both: the content's paint in the inset wherever no bar covers it, and a
 * focused button's bottom inside the inset. Without it a page that never applied its
 * insets would pass as readily as a correct one.
 *
 * ## What this does NOT prove
 *
 * Anything on the owner's tablet or phone: that is #1441's device check, done
 * on the devices before merge. The upright tablet's insets are assumed
 * (`insets.ts`), and the phones here borrow the tablet's.
 */
const CONTENT_PAINT = '#ff00ff';

const WITHOUT_1441 = `
  .oyl-shell::after { content: none !important; }
  :root { scroll-padding-bottom: 0 !important; }
`;

interface GestureBandReading {
  readonly inset: string;
  readonly barCovers: boolean;
  readonly focusedBottom: number;
  readonly fold: number;
}

/**
 * Two screens of buttons prepended to `main`, walked with Tab from the first;
 * the lowest bottom edge any of them was focused at. Close together, because
 * Chromium scrolls a control that is NEAR the viewport just far enough to
 * reach its edge — the edge #1441 and #1472 are about — and centres one that
 * is far from it.
 */
async function lowestFocusedBottom(page: Page, viewportHeight: number): Promise<number> {
  await page.evaluate((height) => {
    const main = document.querySelector('.oyl-main');
    if (main === null) throw new Error('no .oyl-main');
    const probe = document.createElement('div');
    probe.dataset['oylProbe'] = 'column';
    const count = Math.ceil((height * 2) / 60);
    for (let index = 0; index < count; index += 1) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = `Probe ${String(index)}`;
      button.style.display = 'block';
      button.style.marginBlock = '16px';
      probe.append(button);
    }
    main.prepend(probe);
    window.scrollTo(0, 0);
    probe.querySelector('button')?.focus({ preventScroll: true });
  }, viewportHeight);
  const presses = await page.evaluate(
    () => document.querySelectorAll('[data-oyl-probe="column"] button').length - 1,
  );
  let focusedBottom = Number.NEGATIVE_INFINITY;
  for (let press = 0; press < presses; press += 1) {
    await page.keyboard.press('Tab');
    const bottom = await page.evaluate(() => {
      const focused = document.activeElement;
      if (focused?.closest('[data-oyl-probe="column"]') == null) {
        throw new Error('Tab left the probe column');
      }
      return focused.getBoundingClientRect().bottom;
    });
    focusedBottom = Math.max(focusedBottom, bottom);
  }
  return focusedBottom;
}

async function readGestureBand(
  page: Page,
  viewport: (typeof HEADER_VIEWPORTS)[number],
  path: (name: string) => string,
  control: boolean,
): Promise<GestureBandReading> {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await applyInsets(page, viewport.insets);
  await openShell(page);
  // The insets must be the ones the page resolved, or this measured nothing.
  expect(await resolvedInsets(page)).toEqual(viewport.insets);
  if (control) await page.addStyleTag({ content: WITHOUT_1441 });

  const focusedBottom = await lowestFocusedBottom(page, viewport.height);

  // Content scrolled under the inset, painted, and positioned with the
  // largest `z-index` the page's own content uses (the lap table's sticky
  // column, 1), so that a band without one of its own would lose to it.
  await page.addStyleTag({
    content: `.oyl-main * { position: relative; z-index: 1; background: ${CONTENT_PAINT} !important; }`,
  });
  // Into the spacer, so that what is under the inset is the painted spacer
  // and not an illustration that keeps its own colours.
  await page.evaluate(() => {
    const spacer = document.querySelector('[data-oyl-spacer]');
    if (spacer === null) throw new Error('no spacer');
    window.scrollTo(0, spacer.getBoundingClientRect().top + window.scrollY + 200);
  });
  await settled(page);
  expect(await page.evaluate(() => window.scrollY), 'the page did not scroll').toBeGreaterThan(0);
  const point = await page.evaluate((bottomInset) => {
    const main = document.querySelector('.oyl-main');
    if (main === null) throw new Error('no .oyl-main');
    const box = main.getBoundingClientRect();
    const x = Math.floor(box.left + box.width / 2);
    const y = Math.floor(window.innerHeight - bottomInset / 2);
    // From the bar's BOX, not a hit test: a band painted over the bar would
    // be what a hit test found, and would then be expected to be the canvas.
    const bar = document.querySelector('.oyl-nav')?.getBoundingClientRect();
    const barCovers =
      bar !== undefined && bar.left <= x && x < bar.right && bar.top <= y && y < bar.bottom;
    return { x, y, barCovers };
  }, viewport.insets.bottom);
  const file = path('inset.png');
  await page.screenshot({ path: file, clip: { x: point.x, y: point.y, width: 1, height: 1 } });
  const png = decodePng(file);
  const inset = `#${[0, 1, 2]
    .map((channel) => (png.data[channel] ?? 0).toString(16).padStart(2, '0'))
    .join('')}`;
  return {
    inset,
    barCovers: point.barCovers,
    focusedBottom,
    fold: viewport.height - viewport.insets.bottom,
  };
}

for (const viewport of HEADER_VIEWPORTS) {
  test.describe(`#1441 — the gesture bar at ${viewport.name}`, () => {
    test('content passes beneath a band in the inset, and Tab stops above it', async ({
      page,
    }, info) => {
      const read = await readGestureBand(page, viewport, (name) => info.outputPath(name), false);
      const published =
        `inset pixel ${read.inset}${read.barCovers ? ' (the bar)' : ''}; ` +
        `lowest focused bottom ${read.focusedBottom.toFixed(1)} of fold ${String(read.fold)}`;
      console.log(`#1441 ${viewport.name}: ${published}`);
      info.annotations.push({ type: 'gesture bar', description: published });
      expect(
        read.inset,
        'content scrolled into the gesture bar’s inset instead of passing beneath a band ' +
          '(theme.css §`.oyl-shell::after`)',
      ).toBe(read.barCovers ? COLOUR_TOKENS.surfaceOverlay : COLOUR_TOKENS.canvas);
      expect(
        read.focusedBottom,
        'a control reached by Tab stopped inside the gesture bar’s inset (theme.css §`html` ' +
          '`scroll-padding-bottom`)',
      ).toBeLessThanOrEqual(read.fold + 0.5);
    });

    test('the control — without the band and the padding it fails both', async ({ page }, info) => {
      const read = await readGestureBand(page, viewport, (name) => info.outputPath(name), true);
      console.log(
        `#1441 control ${viewport.name}: inset ${read.inset}, lowest focused bottom ` +
          `${read.focusedBottom.toFixed(1)} of fold ${String(read.fold)}`,
      );
      if (!read.barCovers) {
        expect(
          read.inset,
          'the inset shows no content without the band, so the pixel assertion cannot fail',
        ).toBe(CONTENT_PAINT);
      }
      expect(
        read.focusedBottom,
        'Tab stops above the inset without the padding, so the focus assertion cannot fail',
      ).toBeGreaterThan(read.fold + 0.5);
    });
  });
}

/**
 * Focus that stops above the phone's navigation BAR — #1472 (WCAG 2.2 SC
 * 2.4.11, Focus Not Obscured).
 *
 * ## What was wrong
 *
 * On a compact window the bar is fixed over the bottom of the page (4.5 rem
 * and the inset, `theme.css` §BAR). #1441's `scroll-padding-bottom` held a
 * focused control above the INSET only, and only the game chooser added the
 * bar's height, so on every other route Tab could stop on a control drawn
 * entirely under the bar. §"#1441" measured against the viewport less the
 * inset, which is why 390×844 passed with the focused button hidden.
 *
 * ## What is measured
 *
 * The same Tab walk as §"#1441", at phone viewports with the tablet's insets
 * applied to the engine. The fold is the TOP of the bar where the page lays
 * out a bar fixed to the bottom edge, and the viewport less the inset where it
 * does not. **Upright** (360×740, 390×844, 412×915) the bar is there and the
 * fold is its top. **On their side** (740×360, 844×390, 915×412) the window
 * is wider than the bar's 37.5 rem and the navigation is the RAIL, so there is
 * no bar to obscure anything: those cases hold that it is the rail — so a
 * future bar on a sideways phone cannot slip past — and that focus clears the
 * inset.
 *
 * ⚠️ **The control** puts back #1441's padding alone (the inset, not the bar)
 * on the upright phones and must then see a focused control's bottom below the
 * bar's top. Without it a walk that never reached the bottom edge would pass.
 */
const PHONE_VIEWPORTS: readonly {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly bar: boolean;
}[] = [
  { name: '360×740 upright', width: 360, height: 740, bar: true },
  { name: '390×844 upright', width: 390, height: 844, bar: true },
  { name: '412×915 upright', width: 412, height: 915, bar: true },
  { name: '740×360 on its side', width: 740, height: 360, bar: false },
  { name: '844×390 on its side', width: 844, height: 390, bar: false },
  { name: '915×412 on its side', width: 915, height: 412, bar: false },
];

/** #1441's padding and nothing more: the scroll area ends at the inset, under the bar. */
const WITHOUT_1472 = `
  html:has(.oyl-nav) { scroll-padding-bottom: var(--oyl-safe-bottom) !important; }
`;

async function readFocusAboveBar(
  page: Page,
  viewport: (typeof PHONE_VIEWPORTS)[number],
  control: boolean,
): Promise<{
  readonly barTop: number | null;
  readonly focusedBottom: number;
  readonly fold: number;
}> {
  const insets = PIXEL_TABLET_LANDSCAPE_INSETS;
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await applyInsets(page, insets);
  await openShell(page);
  expect(await resolvedInsets(page)).toEqual(insets);
  if (control) await page.addStyleTag({ content: WITHOUT_1472 });
  // A bar is a fixed `.oyl-nav` whose box reaches the bottom edge and spans
  // the window; the rail is fixed too but stands on the left.
  const barTop = await page.evaluate(() => {
    const nav = document.querySelector('.oyl-nav');
    if (nav === null) throw new Error('no .oyl-nav');
    const box = nav.getBoundingClientRect();
    const isBar =
      getComputedStyle(nav).position === 'fixed' &&
      Math.abs(box.bottom - window.innerHeight) < 1 &&
      box.width >= window.innerWidth - 1;
    return isBar ? box.top : null;
  });
  const focusedBottom = await lowestFocusedBottom(page, viewport.height);
  return { barTop, focusedBottom, fold: barTop ?? viewport.height - insets.bottom };
}

for (const viewport of PHONE_VIEWPORTS) {
  test.describe(`#1472 — focus and the navigation bar at ${viewport.name}`, () => {
    test(`Tab stops above ${viewport.bar ? 'the bar’s top' : 'the inset, with no bar'}`, async ({
      page,
    }, info) => {
      const read = await readFocusAboveBar(page, viewport, false);
      const published =
        `bar top ${read.barTop === null ? 'none (the rail)' : read.barTop.toFixed(1)}; ` +
        `lowest focused bottom ${read.focusedBottom.toFixed(1)} of fold ${read.fold.toFixed(1)}`;
      console.log(`#1472 ${viewport.name}: ${published}`);
      info.annotations.push({ type: 'focus above the bar', description: published });
      expect(
        read.barTop !== null,
        viewport.bar
          ? 'no navigation bar at a phone held upright: this case measured nothing'
          : 'a navigation bar on a phone held sideways, which this case does not hold focus above',
      ).toBe(viewport.bar);
      expect(
        read.focusedBottom,
        'a control reached by Tab stopped under the navigation bar or in the inset (theme.css ' +
          '§BAR `html:has(.oyl-nav)` `scroll-padding-bottom`)',
      ).toBeLessThanOrEqual(read.fold + 0.5);
    });

    if (viewport.bar) {
      test('the control — with only the inset’s padding, Tab stops under the bar', async ({
        page,
      }) => {
        const read = await readFocusAboveBar(page, viewport, true);
        console.log(
          `#1472 control ${viewport.name}: lowest focused bottom ` +
            `${read.focusedBottom.toFixed(1)} of bar top ${String(read.barTop)}`,
        );
        expect(
          read.focusedBottom,
          'Tab stops above the bar without its padding, so the assertion cannot fail',
        ).toBeGreaterThan(read.fold + 0.5);
      });
    }
  });
}

test.describe('#671 — the app’s name on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('is off the screen and still the banner’s name, and the h1 is the first heading', async ({
    page,
  }) => {
    await openShell(page);
    await expect(page.getByRole('banner', { name: 'On Your Left' })).toHaveCount(1);
    await expect(page).toHaveTitle(/ — On Your Left$/);
    const state = await page.evaluate(() => {
      const wordmark = document.querySelector('.oyl-wordmark');
      const first = document.querySelector('h1, h2, h3, h4, h5, h6, [role="heading"]');
      if (wordmark === null) throw new Error('no wordmark');
      const box = wordmark.getBoundingClientRect();
      return { area: box.width * box.height, first: first?.tagName ?? null };
    });
    expect(state.area, 'the wordmark is still drawn on a phone').toBeLessThanOrEqual(1);
    expect(state.first).toBe('H1');
  });
});

/**
 * The skip link, and the jump it makes, clear the status bar — #726.
 *
 * `.oyl-skip-link` has no positioned ancestor, so it is placed against the
 * initial containing block rather than below `body`'s safe-area padding: with
 * the tablet's 36 px top inset the focused link sat at y = 8, its top 28 px
 * under the status bar. And where the header does not stick, the jump itself
 * scrolled `main` to y = 0, leaving the `h1` 24 px down and its top 12 px
 * under the bar. In this Chromium #671's band is drawn beneath the link, so
 * the existing hit-test passes either way; on a device the OS status bar is
 * drawn over the WebView, which only a measurement against the inset can see.
 *
 * Measured at #671's viewports with the #439 insets applied to the engine and
 * read back. The control is the two rules as they were, and must fail: the
 * link's top under the inset everywhere, and the `h1` under the band wherever
 * the header does not stick (where it sticks, 7rem still clamps the jump).
 */
const BEFORE_726 = `
  .oyl-skip-link { top: var(--oyl-space-sm) !important; }
  @media not ((min-width: 64rem) and (min-height: 40rem)) {
    .oyl-main { scroll-margin-top: 0 !important; }
  }
`;

interface SkipReading {
  readonly linkTop: number;
  /** Whether the focused link is the topmost thing at its own centre, insets applied. */
  readonly linkTopmost: boolean;
  readonly headingTop: number;
  readonly ceiling: number;
  readonly scrollY: number;
  readonly sticks: boolean;
}

async function readSkip(
  page: Page,
  viewport: (typeof HEADER_VIEWPORTS)[number],
  control: boolean,
): Promise<SkipReading> {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await applyInsets(page, viewport.insets);
  await openShell(page);
  expect(await resolvedInsets(page)).toEqual(viewport.insets);
  if (control) {
    await page.addStyleTag({ content: BEFORE_726 });
    await settled(page);
  }
  await page.keyboard.press('Tab');
  await expect(page.locator('.oyl-skip-link')).toBeFocused();
  await settled(page);
  const { linkTop, linkTopmost } = await page.evaluate(() => {
    const link = document.querySelector('.oyl-skip-link');
    if (link === null) throw new Error('no skip link');
    const box = link.getBoundingClientRect();
    const centre = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return {
      linkTop: box.top,
      linkTopmost: box.height > 0 && centre !== null && link.contains(centre),
    };
  });
  await page.locator('.oyl-skip-link').press('Enter');
  await expect(page.locator('main')).toBeFocused();
  await settled(page);
  const landed = await page.evaluate(() => {
    const header = document.querySelector('.oyl-header');
    const heading = document.querySelector('h1');
    if (header === null || heading === null) throw new Error('no header or no h1');
    const headerBox = header.getBoundingClientRect();
    return {
      headingTop: heading.getBoundingClientRect().top,
      // The header's bottom where it is on screen, and 0 where it has gone.
      headerBottom: Math.max(0, headerBox.bottom),
      scrollY: window.scrollY,
      sticks: getComputedStyle(header).position === 'sticky',
    };
  });
  return {
    linkTop,
    linkTopmost,
    headingTop: landed.headingTop,
    ceiling: Math.max(viewport.insets.top, landed.headerBottom),
    scrollY: landed.scrollY,
    sticks: landed.sticks,
  };
}

for (const viewport of HEADER_VIEWPORTS) {
  test.describe(`#726 — the skip link at ${viewport.name}`, () => {
    test('is below the status bar, and lands the h1 below it', async ({ page }, info) => {
      const read = await readSkip(page, viewport, false);
      const published =
        `link top ${read.linkTop.toFixed(0)} against an inset of ${String(viewport.insets.top)}; ` +
        `h1 at ${read.headingTop.toFixed(0)}, ${(read.headingTop - read.ceiling).toFixed(0)} px ` +
        `clear of the chrome, scrollY ${String(read.scrollY)}`;
      console.log(`#726 ${viewport.name}: ${published}`);
      info.annotations.push({ type: 'skip link', description: published });
      expect(
        read.linkTop,
        'the focused skip link starts under the status bar (theme.css §`.oyl-skip-link`)',
      ).toBeGreaterThanOrEqual(viewport.insets.top);
      // Moved below the inset, and still drawn over whatever is there: a
      // link pushed down under the header, or under #671's band, is as
      // useless as one under the status bar. This discriminates only where
      // the header sticks (the tablet at 1280×800): M9, `z-index: 4` on the
      // link, turns it red there. At the other viewports nothing overlaps
      // the link once it is below the band, so it cannot fail; the top-edge
      // assertion above (M8) is the gate at all of them.
      expect(
        read.linkTopmost,
        'with the insets applied, the focused skip link is not the topmost thing at its own centre',
      ).toBe(true);
      expect(
        read.headingTop - read.ceiling,
        'the h1 a rider skipped to is under the status bar or the header ' +
          '(theme.css §`.oyl-main` scroll-margin-top)',
      ).toBeGreaterThanOrEqual(MINIMUM_HEADING_CLEARANCE);
    });

    test('the control — the rules as they were fail', async ({ page }) => {
      const read = await readSkip(page, viewport, true);
      console.log(
        `#726 control ${viewport.name}: link top ${read.linkTop.toFixed(0)}, h1 ` +
          `${(read.headingTop - read.ceiling).toFixed(0)} px clear, scrollY ${String(read.scrollY)}`,
      );
      expect(
        read.linkTop,
        'the old skip link clears the inset, so the link assertion cannot fail',
      ).toBeLessThan(viewport.insets.top);
      if (!read.sticks) {
        expect(
          read.headingTop - read.ceiling,
          'the jump clears the status bar with no scroll margin, so the h1 assertion cannot fail',
        ).toBeLessThan(MINIMUM_HEADING_CLEARANCE);
      }
    });
  });
}

/**
 * The unfocused skip link is off the screen whatever the top inset — #3545.
 *
 * #726 moved the link down by the top inset so that, focused, it clears the
 * status bar; the rule that hid it unfocused stayed `translateY(-200%)`, which
 * moves it up by twice its OWN height (about 90 px) and knows nothing of the
 * inset. With the tablet's 36 px inset that left its bottom edge 1 px above the
 * viewport, so #726's cases passed; on an upright iPhone the inset is 47–59 px
 * and the link's bottom 10–22 px of it sat on screen at launch, over the
 * status bar, before anything had been pressed. The iPad's 24 px inset hid it,
 * which is why the same build looked right there.
 *
 * Measured with the insets applied to the engine and read back. Unfocused at
 * load the link's whole box must be above the viewport; focused by a key it
 * must be on screen, below the inset and topmost at its centre. The control is
 * the old hiding rule, kept off the focused state, and must fail the first.
 */
const BEFORE_3545 = `
  .oyl-skip-link:not(:focus-visible) { transform: translateY(-200%) !important; }
`;

const SKIP_HIDDEN_VIEWPORTS: readonly {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly insets: Insets;
  /** Whether the rule before #3545 drew the unfocused link on screen here. */
  readonly drawnBefore: boolean;
}[] = [
  {
    name: 'iPhone 390×844, insets 59/34 (assumed)',
    width: 390,
    height: 844,
    insets: IPHONE_ISLAND_PORTRAIT_INSETS_ASSUMED,
    drawnBefore: true,
  },
  {
    name: 'iPhone 390×844, insets 47/34 (assumed)',
    width: 390,
    height: 844,
    insets: IPHONE_NOTCH_PORTRAIT_INSETS_ASSUMED,
    drawnBefore: true,
  },
  {
    name: 'tablet 1280×800, insets 36/32',
    width: 1280,
    height: 800,
    insets: PIXEL_TABLET_LANDSCAPE_INSETS,
    drawnBefore: false,
  },
];

async function openSkipAtLaunch(
  page: Page,
  viewport: (typeof SKIP_HIDDEN_VIEWPORTS)[number],
  control: boolean,
): Promise<{ readonly bottom: number; readonly focused: boolean }> {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await applyInsets(page, viewport.insets);
  await openShell(page);
  expect(await resolvedInsets(page)).toEqual(viewport.insets);
  if (control) await page.addStyleTag({ content: BEFORE_3545 });
  await settled(page);
  return page.evaluate(() => {
    const link = document.querySelector('.oyl-skip-link');
    if (link === null) throw new Error('no skip link');
    return {
      bottom: link.getBoundingClientRect().bottom,
      focused: document.activeElement === link,
    };
  });
}

for (const viewport of SKIP_HIDDEN_VIEWPORTS) {
  test.describe(`#3545 — the skip link at launch, ${viewport.name}`, () => {
    test('is off the screen until a key focuses it, then on it', async ({ page }) => {
      const atLaunch = await openSkipAtLaunch(page, viewport, false);
      console.log(
        `#3545 ${viewport.name}: unfocused link bottom ${atLaunch.bottom.toFixed(1)} ` +
          `against an inset of ${String(viewport.insets.top)}`,
      );
      expect(atLaunch.focused, 'something focused the skip link at launch').toBe(false);
      expect(
        atLaunch.bottom,
        'the unfocused skip link is drawn on screen at launch (theme.css §`.oyl-skip-link` transform)',
      ).toBeLessThanOrEqual(0);

      await page.keyboard.press('Tab');
      await expect(page.locator('.oyl-skip-link')).toBeFocused();
      await settled(page);
      const focused = await page.evaluate(() => {
        const link = document.querySelector('.oyl-skip-link');
        if (link === null) throw new Error('no skip link');
        const box = link.getBoundingClientRect();
        const centre = document.elementFromPoint(
          box.left + box.width / 2,
          box.top + box.height / 2,
        );
        return {
          top: box.top,
          bottom: box.bottom,
          topmost: box.height > 0 && centre !== null && link.contains(centre),
        };
      });
      expect(
        focused.top,
        'the focused skip link starts under the status bar',
      ).toBeGreaterThanOrEqual(viewport.insets.top);
      expect(focused.bottom, 'the focused skip link runs off the screen').toBeLessThanOrEqual(
        viewport.height,
      );
      expect(focused.topmost, 'the focused skip link is not the topmost thing at its centre').toBe(
        true,
      );
    });

    if (viewport.drawnBefore) {
      test('the control — the rule as it was draws the link at launch', async ({ page }) => {
        const atLaunch = await openSkipAtLaunch(page, viewport, true);
        console.log(
          `#3545 control ${viewport.name}: unfocused link bottom ${atLaunch.bottom.toFixed(1)}`,
        );
        expect(atLaunch.focused).toBe(false);
        expect(
          atLaunch.bottom,
          'the old rule hides the link here too, so the launch assertion cannot fail',
        ).toBeGreaterThan(0);
      });
    }
  });
}

/**
 * The touch target — #316.
 *
 * ## What was wrong
 *
 * `.oyl-button` declared no minimum size at all. Its height was the sum of
 * three tokens nobody thinks of as belonging to a button — `--oyl-space-sm`
 * twice, `--oyl-font-size-md` at `body`'s `line-height: 1.55`, and two 2 px
 * borders — which came to **44.8 px**. It cleared 44 by 0.8 px, by coincidence,
 * and each of those three drops it under on its own. #307 had already moved the
 * type scale under this control in the week the number was measured.
 *
 * `select` had been given an explicit `min-height: 2.75rem` by #307 (PR #311) with a
 * comment explaining the value. The button beside it got nothing — so the
 * repository had already decided the number mattered, on the control that
 * matters less.
 *
 * ## ⚠️ The citation
 *
 * 44×44 is **SC 2.5.5 (Target Size (Enhanced), AAA)**. SC 2.5.8 (Target Size
 * (Minimum), AA) is **24×24** — a different criterion with a different number,
 * and `theme.css` records that an earlier comment of its own confused the two.
 * This product is used on a handlebar, in gloves, in the rain; clearing the AA
 * minimum easily is not the same as being usable there, and 44 is chosen for
 * that reason rather than read off a conformance table.
 *
 * ## Why here and not in the fast suite
 *
 * jsdom performs no layout and resolves no custom property (docs/agents/accessibility.md §4e), so
 * nothing in `pnpm run test` can measure a button. `theme.a11y.test.ts` reads
 * the stylesheet as a file: it can see a declaration, never what the
 * declaration does — which is the same blindness that let #307 ship a header
 * covering 70 % of a 320×256 viewport.
 *
 * ## Three assertions, and they fail for three different reasons
 *
 * - **the shipped box** is what a rider's thumb actually lands on, and it is
 *   per-viewport because a wrapped label and a narrow container are layout,
 *   not arithmetic.
 * - **the declaration** is what stops the target being emergent again. ⚠️ On
 *   its own it is weak: with the tokens as they are, deleting `min-height`
 *   leaves the box at 44.8 px and the assertion above still passes.
 * - **the tokens on their own** is the one that goes red for the arithmetic.
 *   A floor absorbs what it stands on: once `min-height` is declared, the
 *   padding can halve and the button stays 44 px while every other control
 *   built from the same tokens starts below the target, with nothing anywhere
 *   saying so. This measures the button with its floor taken away, which is
 *   the number the issue's table is about.
 */

/**
 * The smallest a control a rider touches may be, in CSS px, in both axes.
 *
 * WCAG 2.2 **SC 2.5.5 (Target Size (Enhanced), AAA)**. ⚠️ Not SC 2.5.8, which
 * is the AA criterion and is 24×24 — see this block's header.
 */
const TOUCH_TARGET_PIXELS = 44;

/** Where `shell-harness.tsx` puts the specimens, and how many it renders. */
const SPECIMEN_SELECTOR = '[data-oyl-touch-target] .oyl-button';
const SPECIMEN_COUNT = 5;

interface SpecimenBox {
  readonly label: string;
  readonly secondary: boolean;
  readonly height: number;
  readonly width: number;
  readonly borderTop: string;
}

async function specimenBoxes(page: Page): Promise<readonly SpecimenBox[]> {
  return page.evaluate((selector) => {
    return [...document.querySelectorAll(selector)].map((element) => {
      const box = element.getBoundingClientRect();
      return {
        label: (element.textContent ?? '').trim(),
        secondary: element.classList.contains('oyl-button--secondary'),
        height: box.height,
        width: box.width,
        // The apparatus control: `.oyl-button` is the only rule in the
        // stylesheet that gives a button a 2px border, so a specimen reporting
        // anything else is a specimen `theme.css` never reached — and every
        // number beside it is then about an unstyled `<button>`.
        borderTop: getComputedStyle(element).borderTopWidth,
      };
    });
  }, SPECIMEN_SELECTOR);
}

for (const viewport of VIEWPORTS) {
  test.describe(`${viewport.name} — the touch target`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('every mid-ride control is at least a 44×44 target as Chromium lays it out', async ({
      browser,
    }) => {
      const page = await sharedShell(browser, viewport);
      const boxes = await specimenBoxes(page);

      // ⚠️ The control that matters most here. Handed no ports, every one of
      // the shell's eleven routes renders a StatusMessage instead of a
      // control — measured: zero buttons, zero inputs, zero selects on all of
      // them. A `querySelectorAll` that found nothing is an empty list, and
      // every `for` loop below it passes cheerfully. See
      // `shell-harness.tsx` §TouchTargets.
      expect(
        boxes.length,
        `found ${String(boxes.length)} specimens at ${SPECIMEN_SELECTOR}, not ${String(
          SPECIMEN_COUNT,
        )}. Every assertion below iterates them, so a missing specimen is a silent pass — see ` +
          'shell-harness.tsx §TouchTargets',
      ).toBe(SPECIMEN_COUNT);

      // #316's fifth criterion: both variants, because a rider mid-ride
      // presses Pause and Stop, which are `oyl-button--secondary`.
      expect(
        boxes.filter((box) => box.secondary).length,
        'no secondary specimen, so oyl-button--secondary is unmeasured',
      ).toBeGreaterThan(0);
      expect(boxes.filter((box) => !box.secondary).length, 'no primary specimen').toBeGreaterThan(
        0,
      );

      for (const box of boxes) {
        expect(
          box.borderTop,
          `“${box.label}” has no 2px border, so theme.css did not style it and its size is a ` +
            'measurement of an unstyled button',
        ).toBe('2px');
      }

      for (const box of boxes) {
        expect(
          box.height,
          `“${box.label}” is ${box.height.toFixed(1)}px tall. WCAG 2.2 SC 2.5.5 asks for ` +
            `${String(TOUCH_TARGET_PIXELS)}px, and this control is tapped by a rider in gloves ` +
            'on a moving bike',
        ).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
        expect(
          box.width,
          `“${box.label}” is ${box.width.toFixed(1)}px wide. A target is two-dimensional`,
        ).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
      }
    });
  });
}

test.describe('the touch target is declared rather than emergent', () => {
  // One viewport. Nothing in `theme.css` puts `.oyl-button`'s minimum behind a
  // media query, and the per-viewport block above is what would catch it if
  // somebody did: it measures the box a rider touches at all five.
  test.use({ viewport: { width: 1280, height: 800 } });

  test('the minimum is a declaration on .oyl-button, in both axes', async ({ browser }) => {
    const page = await sharedShell(browser, { width: 1280, height: 800 });

    const declared = await page.evaluate((selector) => {
      return [...document.querySelectorAll(selector)].map((element) => {
        const style = getComputedStyle(element);
        return {
          label: (element.textContent ?? '').trim(),
          // Computed rather than specified, so this is in CSS px and a `rem`
          // whose root moved is caught as well as a value that was edited.
          minHeight: Number.parseFloat(style.minHeight),
          minWidth: Number.parseFloat(style.minWidth),
        };
      });
    }, SPECIMEN_SELECTOR);

    expect(declared.length, 'no specimens to read a declaration from').toBe(SPECIMEN_COUNT);

    for (const control of declared) {
      expect(
        control.minHeight,
        `“${control.label}” declares min-height ${String(control.minHeight)}px. Before #316 it ` +
          'declared none at all and stood 0.8px clear of the target by arithmetic nobody owned',
      ).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
      expect(
        control.minWidth,
        `“${control.label}” declares min-width ${String(control.minWidth)}px. Asserting a width ` +
          'that only the label produces would re-create the emergent guarantee in the other axis',
      ).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
    }
  });

  /*
   * ⚠️ This is the assertion #316 is actually about, and the one that goes red
   * for each of the three token changes.
   *
   * The declaration above holds the button at 44px whatever the tokens do —
   * which fixes the button and hides the tokens. Drop `--oyl-space-sm` to
   * 0.25rem and the button still measures 44px while the arithmetic behind it
   * has fallen to 36.8px; the next control written from the same spacing scale
   * starts under the target and no gate anywhere says so.
   *
   * So the floor is taken away and the button is measured again. When this
   * fires, the repair is not to widen the tolerance: it is to decide, in the
   * open, either that the token moves back or that this control now leans on
   * its floor — and to write which down here.
   *
   * Measured in the lockfile-pinned Chromium on this branch: 44.8px, from
   * 16px of padding, 24.8px of line box and 4px of border.
   */
  test('the tokens the button is built from still reach the target on their own', async ({
    page,
  }) => {
    await openShell(page);

    const intrinsic = await page.evaluate((selector) => {
      return [...document.querySelectorAll(selector)].map((element) => {
        const styled = element as HTMLElement;
        const before = styled.style.cssText;
        styled.style.minHeight = '0px';
        styled.style.minWidth = '0px';
        const style = getComputedStyle(styled);
        const box = styled.getBoundingClientRect();
        const measured = {
          label: (styled.textContent ?? '').trim(),
          height: box.height,
          // Whether the floor was really taken off. Without this the numbers
          // below could be the floored ones and the whole test would be the
          // one above again, wearing a different name.
          neutralised: style.minHeight,
          // The line box, the padding and the borders — the three terms of the
          // arithmetic, read back so the failure shows its working.
          lineHeight: Number.parseFloat(style.lineHeight),
          padding: Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom),
          border:
            Number.parseFloat(style.borderTopWidth) + Number.parseFloat(style.borderBottomWidth),
        };
        styled.style.cssText = before;
        return measured;
      });
    }, SPECIMEN_SELECTOR);

    expect(intrinsic.length, 'no specimens to strip a floor from').toBe(SPECIMEN_COUNT);

    for (const control of intrinsic) {
      expect(
        control.neutralised,
        `“${control.label}” still reports a min-height of ${control.neutralised} after it was ` +
          'stripped, so this test is measuring the floor and not the arithmetic under it',
      ).toBe('0px');

      // The second apparatus control: a label that wrapped to two lines is
      // tall for a reason that has nothing to do with the tokens, and it would
      // sail over 44px with the padding halved. Every label here is one word
      // or a short phrase and none of them wraps at 1280px; this says so
      // rather than assuming it.
      expect(
        control.height - control.padding - control.border,
        `“${control.label}” wraps to more than one line, so its height is not the arithmetic ` +
          'this test is about',
      ).toBeLessThan(control.lineHeight * 2);

      expect(
        control.height,
        `“${control.label}” is ${control.height.toFixed(1)}px tall once min-height is taken ` +
          `away: ${control.padding.toFixed(1)}px of padding (--oyl-space-sm), ` +
          `${control.lineHeight.toFixed(1)}px of line box (--oyl-font-size-md at body's ` +
          `line-height) and ${control.border.toFixed(1)}px of border. That is under ` +
          `${String(TOUCH_TARGET_PIXELS)}px, so min-height is now the only thing holding this ` +
          'control at the target and every other control built from the same tokens is below ' +
          'it. Move the token back, or decide here that this button leans on its floor',
      ).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
    }
  });
});

/**
 * A link drawn as a button — #566's review.
 *
 * The Camera screen's "Use this phone as the side camera" is an `<a
 * class="oyl-button">` inside a sentence in a list item. An `<a>` is inline,
 * and `min-height`/`min-width` do not apply to a non-replaced inline box, whose
 * vertical padding takes no line space either: it looked like a button, stood
 * short of the target, and painted over the lines around it. `theme.css`
 * §`a.oyl-button` makes it the inline-block a `<button>` already is.
 *
 * This measures the REAL `CameraView` in the shipping shell (the harness's
 * `?pairing=on`, which is what makes the way in render), at the SC 1.4.10
 * viewport, a phone and a landscape tablet, and it carries its control: the
 * same link with `display: inline` put back must fail one of the two claims,
 * or a green run says nothing about the declaration.
 */
const LINK_VIEWPORTS = [
  { name: '320×256', width: 320, height: 256 },
  { name: '375×667 — a phone', width: 375, height: 667 },
  { name: '1280×800 — a landscape tablet', width: 1280, height: 800 },
] as const;

const SIDE_CAMERA_LINK = 'a.oyl-button[href="#/camera/side"]';

interface LinkTarget {
  readonly found: boolean;
  readonly height: number;
  readonly width: number;
  /** Whether the whole link lies inside its own list item — takes line space. */
  readonly inItsLine: boolean;
  /** Whether it stays clear of the next step's list item. */
  readonly clearOfNext: boolean;
}

async function sideCameraLink(page: Page, stripped: boolean): Promise<LinkTarget> {
  return page.evaluate(
    ({ selector, strip }) => {
      const link = document.querySelector<HTMLElement>(selector);
      const item = link?.closest('li');
      if (link === null || item === null || item === undefined) {
        return { found: false, height: 0, width: 0, inItsLine: false, clearOfNext: false };
      }
      const before = link.style.cssText;
      if (strip) {
        link.style.display = 'inline';
      }
      const box = link.getBoundingClientRect();
      const line = item.getBoundingClientRect();
      const next = item.nextElementSibling?.getBoundingClientRect();
      const measured = {
        found: true,
        height: box.height,
        width: box.width,
        inItsLine: box.top >= line.top - 0.5 && box.bottom <= line.bottom + 0.5,
        clearOfNext: next === undefined || box.bottom <= next.top + 0.5,
      };
      link.style.cssText = before;
      return measured;
    },
    { selector: SIDE_CAMERA_LINK, strip: stripped },
  );
}

for (const viewport of LINK_VIEWPORTS) {
  test.describe(`${viewport.name} — a link drawn as a button`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('the side camera’s way in is a 44×44 target that takes its own line space', async ({
      page,
    }) => {
      await page.goto('/shell.html?pairing=on#/camera');
      await page.waitForSelector('html[data-oyl-shell-ready]');
      await page.waitForSelector(SIDE_CAMERA_LINK);

      const shipped = await sideCameraLink(page, false);
      expect(
        shipped.found,
        `no ${SIDE_CAMERA_LINK} inside a list item on #/camera, so there is nothing to measure — ` +
          'see shell-harness.tsx §PAIRING_ON',
      ).toBe(true);
      expect(
        shipped.height,
        `the link is ${shipped.height.toFixed(1)}px tall; SC 2.5.5 asks for ` +
          `${String(TOUCH_TARGET_PIXELS)}px`,
      ).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
      expect(shipped.width).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
      expect(
        shipped.inItsLine,
        'the link’s box spills out of its own list item, so it paints over the lines around it',
      ).toBe(true);
      expect(shipped.clearOfNext, 'the link overlaps the next step').toBe(true);

      // The control: the same link laid out inline, as it was before the fix,
      // must fail at least one of the claims above.
      const inline = await sideCameraLink(page, true);
      expect(inline.found).toBe(true);
      expect(
        inline.height < TOUCH_TARGET_PIXELS || !inline.inItsLine || !inline.clearOfNext,
        `laid out inline the link still measures ${inline.height.toFixed(1)}px and sits in its ` +
          'own line, so this test cannot tell the fix from its absence',
      ).toBe(true);
    });
  });
}

/**
 * #427 — the navigation is a BAR on a compact window and a RAIL on a wider
 * one, and every destination in it is a 44×44 target by the same three
 * measurements #316 made for `.oyl-button`.
 *
 * The three viewports #427 names: the SC 1.4.10 one, a phone, and a landscape
 * tablet — plus an upright tablet, which is the width the switch is for.
 */
const NAVIGATION_VIEWPORTS = [
  { name: '320×256', width: 320, height: 256, expect: 'row' },
  { name: '375×667 — a phone', width: 375, height: 667, expect: 'bar' },
  { name: '768×1024 — a tablet upright', width: 768, height: 1024, expect: 'rail' },
  { name: '1280×800 — a landscape tablet', width: 1280, height: 800, expect: 'rail' },
] as const;

/** How many primary destinations #427 allows at most: six since #2292, the owner's ruling that added Games. */
const MOST_DESTINATIONS = 6;

interface NavLinkBox {
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly minWidth: number;
  readonly minHeight: number;
  readonly current: string | null;
  /** The computed background of the link's `.oyl-nav-indicator` (#944). */
  readonly indicatorBackground: string;
  readonly indicatorWidth: number;
  readonly indicatorHeight: number;
  readonly labelColour: string;
  /** The label's computed `font-weight` — #2066. */
  readonly labelWeight: number;
  /** The icon's computed `transform`: `none`, or a matrix. */
  readonly iconTransform: string;
  /** The icon's computed `stroke-width`, in px — #2066. */
  readonly iconStroke: number;
}

async function navLinks(page: Page): Promise<readonly NavLinkBox[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll('nav[aria-label="Primary"] a')].map((link) => {
      const box = link.getBoundingClientRect();
      const style = getComputedStyle(link);
      const icon = link.querySelector('svg');
      const indicator = link.querySelector('.oyl-nav-indicator');
      const label = link.querySelector('.oyl-nav-label');
      return {
        label: (link.textContent ?? '').trim(),
        width: box.width,
        height: box.height,
        minWidth: Number.parseFloat(style.minWidth),
        minHeight: Number.parseFloat(style.minHeight),
        current: link.getAttribute('aria-current'),
        indicatorBackground: indicator === null ? '' : getComputedStyle(indicator).backgroundColor,
        indicatorWidth: indicator?.getBoundingClientRect().width ?? 0,
        indicatorHeight: indicator?.getBoundingClientRect().height ?? 0,
        labelColour: label === null ? '' : getComputedStyle(label).color,
        labelWeight: label === null ? 0 : Number(getComputedStyle(label).fontWeight),
        iconTransform: icon === null ? '' : getComputedStyle(icon).transform,
        iconStroke: icon === null ? 0 : Number.parseFloat(getComputedStyle(icon).strokeWidth),
      };
    }),
  );
}

for (const viewport of NAVIGATION_VIEWPORTS) {
  test.describe(`#427 — the navigation at ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test(`is a ${viewport.expect}`, async ({ browser }) => {
      const page = await sharedShell(browser, viewport);
      const nav = await page.evaluate(() => {
        const element = document.querySelector('nav[aria-label="Primary"]');
        if (element === null) throw new Error('no Primary nav');
        const box = element.getBoundingClientRect();
        return {
          position: getComputedStyle(element).position,
          left: box.left,
          top: box.top,
          bottom: box.bottom,
          width: box.width,
          height: box.height,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
        };
      });
      switch (viewport.expect) {
        case 'row':
          // Too short for a pinned bar inside the chrome budget: an ordinary
          // row that scrolls away with the header.
          expect(nav.position).toBe('static');
          break;
        case 'bar':
          expect(nav.position).toBe('fixed');
          expect(nav.bottom).toBeCloseTo(nav.innerHeight, 0);
          expect(nav.width).toBeCloseTo(nav.innerWidth, 0);
          expect(nav.height).toBeLessThan(nav.innerHeight / 5);
          break;
        case 'rail':
          expect(nav.position).toBe('fixed');
          expect(nav.left).toBe(0);
          expect(nav.top).toBe(0);
          expect(nav.height).toBeCloseTo(nav.innerHeight, 0);
          expect(nav.width).toBeLessThan(nav.innerWidth / 5);
          break;
      }
    });

    test('holds at most six destinations, each a 44×44 target as Chromium lays it out', async ({
      browser,
    }) => {
      const page = await sharedShell(browser, viewport);
      const links = await navLinks(page);
      // The apparatus: an empty list passes every loop below.
      expect(links.length).toBeGreaterThan(2);
      expect(links.length).toBeLessThanOrEqual(MOST_DESTINATIONS);
      for (const link of links) {
        expect(
          link.height,
          `“${link.label}” is ${link.height.toFixed(1)}px tall`,
        ).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
        expect(
          link.width,
          `“${link.label}” is ${link.width.toFixed(1)}px wide`,
        ).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
      }
    });

    test('marks where you are with a shape, not only a colour', async ({ browser }) => {
      const page = await sharedShell(browser, viewport);
      const links = await navLinks(page);
      expect(links.length).toBeGreaterThan(2);
      expect(paintedPillFaults(links)).toEqual([]);
    });

    test('#944 — the control: with the indicator’s fill rule deleted, the pill is gone and the case fails', async ({
      page,
    }) => {
      await page.goto(`/shell.html?nav-indicator=${NAV_INDICATOR_OFF}`);
      await page.waitForSelector('html[data-oyl-shell-ready]');
      expect(
        await page.evaluate(() => document.documentElement.dataset['oylNavIndicatorRemoved']),
        'the harness removed no indicator rule, so this is not the control',
      ).toBe('1');
      const links = await navLinks(page);
      const current = links.find((link) => link.current !== null);
      const other = links.find((link) => link.current === null);
      // What is left still tells the current destination apart — by its
      // label's colour, its weights and its larger icon (#2066's control
      // below takes those away too) — but with no painted SHAPE…
      expect(current?.labelColour).not.toBe(other?.labelColour);
      // …and the case above fails over it.
      expect(paintedPillFaults(links)).not.toEqual([]);
    });

    test('#2066 — the control: an indicator by colour alone fails the weight check', async ({
      page,
    }) => {
      await openShell(page);
      // Every mark of the current destination taken away but its colour: the
      // pill, the larger icon, and the two weights.
      await page.addStyleTag({ content: COLOUR_ONLY_INDICATOR });
      const links = await navLinks(page);
      const current = links.find((link) => link.current !== null);
      const other = links.find((link) => link.current === null);
      // The apparatus: the colour is still there, so it is the weights the
      // case above rests on, not a destination nothing marks at all.
      expect(current?.labelColour).not.toBe(other?.labelColour);
      const faults = paintedPillFaults(links);
      expect(faults.some((fault) => fault.includes('label is weight'))).toBe(true);
      expect(faults.some((fault) => fault.includes('icon stroke'))).toBe(true);
    });

    test('#944 — is no larger than before the indicator', async ({ browser }) => {
      const page = await sharedShell(browser, viewport);
      const box = await page.evaluate(() => {
        const element = document.querySelector('nav[aria-label="Primary"]');
        if (element === null) throw new Error('no Primary nav');
        const rect = element.getBoundingClientRect();
        // The five items' own widths, summed: how close a row is to wrapping
        // on this machine's fonts (#944's first version wrapped on the CI
        // runner's), published so the margin is visible in the log.
        const items = [...element.querySelectorAll('li')].reduce(
          (sum, item) => sum + item.getBoundingClientRect().width,
          0,
        );
        return { width: rect.width, height: rect.height, items };
      });
      // The items' widths summed mean something only where they share a row.
      const items = viewport.expect === 'rail' ? '' : `, items ${box.items.toFixed(2)} px wide`;
      const published = `${box.width.toFixed(2)}×${box.height.toFixed(2)} px${items}`;
      console.log(`#944 navigation box, ${viewport.name}: ${published}`);
      test.info().annotations.push({ type: 'navigation box', description: published });
      // The row and the bar are bounded by their height, the rail by its width:
      // the other axis is the viewport's in each.
      if (viewport.expect === 'rail') {
        // ⚠️ This ceiling cannot move: the rail's width is the declared
        // 5.5rem, so padding added to a rail item grows nothing measured
        // here. It is kept to read the rail as it is, not as coverage — the
        // rail's real exposure, items overflowing its height (it scrolls,
        // `overflow-y: auto`), is measured by nothing in this file.
        expect(box.width).toBeLessThanOrEqual(NAV_BOX_BEFORE_944.rail);
      } else {
        expect(
          box.height,
          `the ${viewport.expect} is ${box.height.toFixed(2)} px tall, taller than before #944`,
        ).toBeLessThanOrEqual(NAV_BOX_BEFORE_944[viewport.expect]);
      }
    });
  });
}

/** `shell-harness.tsx` §NAV_INDICATOR_OFF — the indicator rule deleted. */
const NAV_INDICATOR_OFF = 'off';

/**
 * The navigation's own box before #944 (main at 7f7241a7), in CSS px: the
 * row's and the bar's height, and the rail's width. Read the same way the
 * case above reads it: 57.83, 62.83 and 88. #944 left them 55.83, 60.83 and
 * 88. ⚠️ This is what makes #944's named mutation — 8 px of padding on the
 * bar — red at 320×256, where the chrome AREA is 0 by design: the row is not
 * pinned there (#427), so it scrolls away and covers nothing however tall it
 * is, and only its own height can say it grew.
 */
const NAV_BOX_BEFORE_944 = { row: 57.84, bar: 62.84, rail: 88 } as const;

const TRANSPARENT = 'rgba(0, 0, 0, 0)';

/**
 * #2066's control: the current destination told apart by its label's colour
 * and nothing else — no pill, no larger icon, no heavier label or stroke.
 */
const COLOUR_ONLY_INDICATOR = `
  .oyl-nav-link[aria-current] { font-weight: inherit !important; }
  .oyl-nav-link[aria-current] .oyl-nav-indicator { background: transparent !important; }
  .oyl-nav-link[aria-current] .oyl-nav-icon { transform: none !important; stroke-width: 1.8 !important; }
`;

/** `NavIcon.tsx`'s icon size. */
const NAV_ICON_PIXELS = 24;

/**
 * #944's "not colour alone", as a list of what is wrong: exactly one current
 * destination, `aria-current="page"` on it (the shell opens at Home, a group
 * of one page), its indicator painted where every other is transparent — a
 * SHAPE — and its icon drawn larger. Empty is a pass.
 */
function paintedPillFaults(links: readonly NavLinkBox[]): readonly string[] {
  const faults: string[] = [];
  const current = links.filter((link) => link.current !== null);
  if (current.length !== 1) faults.push(`${String(current.length)} current destinations`);
  const here = current[0];
  if (here !== undefined) {
    if (here.current !== 'page') faults.push(`aria-current is ${String(here.current)}`);
    if (here.indicatorBackground === TRANSPARENT || here.indicatorBackground === '') {
      faults.push(`“${here.label}”'s indicator is not painted`);
    }
    // Behind the icon AND the label: at least the 24 px icon wide, and taller
    // than the icon alone.
    if (here.indicatorWidth < NAV_ICON_PIXELS || here.indicatorHeight <= NAV_ICON_PIXELS * 1.5) {
      faults.push(
        `“${here.label}”'s indicator is a ${here.indicatorWidth.toFixed(1)}×${here.indicatorHeight.toFixed(1)} sliver`,
      );
    }
    if (here.iconTransform === 'none') faults.push(`“${here.label}”'s icon is not drawn larger`);
    // #2066: and two WEIGHTS, neither of them a colour — the label's and the
    // icon's stroke — each heavier than every other destination's.
    for (const other of links.filter((each) => each.current === null)) {
      if (here.labelWeight <= other.labelWeight) {
        faults.push(
          `“${here.label}”'s label is weight ${String(here.labelWeight)}, ` +
            `no heavier than “${other.label}”'s ${String(other.labelWeight)}`,
        );
      }
      if (here.iconStroke <= other.iconStroke) {
        faults.push(
          `“${here.label}”'s icon stroke is ${String(here.iconStroke)} px, ` +
            `no heavier than “${other.label}”'s ${String(other.iconStroke)}`,
        );
      }
    }
  }
  for (const link of links.filter((each) => each.current === null)) {
    if (link.indicatorBackground !== TRANSPARENT) {
      faults.push(`“${link.label}” is not current and its indicator is painted`);
    }
    if (link.iconTransform !== 'none') faults.push(`“${link.label}”'s icon is transformed`);
  }
  return faults;
}

// #944: in the bar AND the rail — the indicator is laid out the same way in
// both, and the rail stretches it, so each is measured.
for (const viewport of [
  { name: 'the bar, 375×667', width: 375, height: 667 },
  { name: 'the rail, 1280×800', width: 1280, height: 800 },
] as const) {
  test.describe(`#427 — a navigation target is declared rather than emergent, in ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('the minimum is a declaration, in both axes', async ({ page }) => {
      await openShell(page);
      const links = await navLinks(page);
      expect(links.length).toBeGreaterThan(2);
      for (const link of links) {
        expect(
          link.minHeight,
          `“${link.label}” declares no 44px min-height`,
        ).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
        expect(link.minWidth, `“${link.label}” declares no 44px min-width`).toBeGreaterThanOrEqual(
          TOUCH_TARGET_PIXELS,
        );
      }
    });

    test('the icon, the label and the padding reach the target on their own', async ({ page }) => {
      // #316's third measurement: strip the floor and measure again, so the
      // declaration above cannot hide a token that moved under it.
      await openShell(page);
      const stripped = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('nav[aria-label="Primary"] a')].map((link) => {
          const before = link.style.cssText;
          link.style.minHeight = '0px';
          link.style.minWidth = '0px';
          const box = link.getBoundingClientRect();
          const measured = {
            label: (link.textContent ?? '').trim(),
            height: box.height,
            width: box.width,
            neutralised: getComputedStyle(link).minHeight,
          };
          link.style.cssText = before;
          return measured;
        }),
      );
      expect(stripped.length).toBeGreaterThan(2);
      for (const link of stripped) {
        expect(link.neutralised).toBe('0px');
        expect(
          link.height,
          `“${link.label}” is ${link.height.toFixed(1)}px tall unfloored`,
        ).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
        expect(
          link.width,
          `“${link.label}” is ${link.width.toFixed(1)}px wide unfloored`,
        ).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
      }
    });

    // Not in the rail: there the pill stretches to the rail's declared
    // 5.5rem, so no floor holds the width and there is nothing to strip.
    if (viewport.width < 1024)
      test('#944 — Ride’s width is held by a floor, and falls short with every floor stripped', async ({
        page,
      }) => {
        // The case above strips the LINK's floors only, and Ride's width then
        // comes from the pill's own `min-width: 3rem` — a second declared
        // floor (#977's review). This is #316's genuine third measurement for
        // the width axis: strip that floor too and the short label must fall
        // SHORT of 44, so the floor is what holds it. Height keeps #427's form
        // above (it reaches 44 on its own).
        await openShell(page);
        const ride = await page.evaluate(() => {
          const link = [
            ...document.querySelectorAll<HTMLElement>('nav[aria-label="Primary"] a'),
          ].find((each) => (each.textContent ?? '').trim() === 'Ride');
          const pill = link?.querySelector<HTMLElement>('.oyl-nav-indicator');
          if (link === undefined || pill === null || pill === undefined) {
            throw new Error('no Ride, or no pill in it');
          }
          const before = { link: link.style.cssText, pill: pill.style.cssText };
          link.style.minHeight = '0px';
          link.style.minWidth = '0px';
          pill.style.minWidth = '0px';
          const box = link.getBoundingClientRect();
          const measured = {
            width: box.width,
            pillFloor: getComputedStyle(pill).minWidth,
            linkFloor: getComputedStyle(link).minWidth,
          };
          link.style.cssText = before.link;
          pill.style.cssText = before.pill;
          return measured;
        });
        expect(ride.pillFloor).toBe('0px');
        expect(ride.linkFloor).toBe('0px');
        console.log(
          `#944 Ride with every floor stripped, ${viewport.name}: ${ride.width.toFixed(2)} px wide`,
        );
        expect(
          ride.width,
          `Ride is ${ride.width.toFixed(1)}px wide with no floor, so no floor is holding it`,
        ).toBeLessThan(TOUCH_TARGET_PIXELS);
      });
  });
}

/**
 * #2066 — the app's mark heads the rail on a tablet, and it is decoration.
 *
 * At a landscape tablet and an upright one the rail draws exactly one mark:
 * the launcher icon, decoded, 48 px square, above the first destination and
 * clear of it. It is hidden from assistive technology twice over (`alt=""`
 * and `aria-hidden`), because the header already names the app once and a
 * second name would read it twice. Where the rail is too short to spare the
 * height (a phone on its side, 844×390) and on a phone's bar, nothing is
 * drawn: a phone's brand is the owner's open question on #2030.
 *
 * ⚠️ **The controls**: the mark's rule hidden, and the mark given a name,
 * must each turn {@link markFaults} non-empty, or a page with no mark at all
 * — or a mark read aloud as a second "On Your Left" — would pass.
 */
interface RailMark {
  readonly drawn: number;
  readonly decoded: boolean;
  readonly width: number;
  readonly height: number;
  readonly bottom: number;
  readonly firstLinkTop: number;
  readonly alt: string | null;
  readonly ariaHidden: string | null;
}

async function railMark(page: Page): Promise<RailMark> {
  return page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="Primary"]');
    if (nav === null) throw new Error('no Primary nav');
    const drawn = [...nav.querySelectorAll('img')].filter(
      (image) => image.checkVisibility() && image.getBoundingClientRect().width > 0,
    );
    const mark = drawn[0];
    const box = mark?.getBoundingClientRect();
    return {
      drawn: drawn.length,
      decoded: mark !== undefined && mark.complete && mark.naturalWidth > 0,
      width: box?.width ?? 0,
      height: box?.height ?? 0,
      bottom: box?.bottom ?? Number.NaN,
      firstLinkTop: nav.querySelector('a')?.getBoundingClientRect().top ?? Number.NaN,
      alt: mark?.getAttribute('alt') ?? null,
      ariaHidden: mark?.getAttribute('aria-hidden') ?? null,
    };
  });
}

/** What is wrong with the rail's mark where one is drawn. Empty is a pass. */
function markFaults(mark: RailMark): readonly string[] {
  const faults: string[] = [];
  if (mark.drawn !== 1) return [`${String(mark.drawn)} marks drawn in the rail`];
  if (!mark.decoded) faults.push('the mark did not decode');
  if (
    Math.abs(mark.width - RAIL_MARK_PIXELS) > 0.5 ||
    Math.abs(mark.height - RAIL_MARK_PIXELS) > 0.5
  ) {
    faults.push(`the mark is ${mark.width.toFixed(1)}×${mark.height.toFixed(1)} px`);
  }
  if (!(mark.bottom <= mark.firstLinkTop)) {
    faults.push(`the mark ends at ${mark.bottom.toFixed(1)}, under the first destination's top`);
  }
  if (mark.alt !== '' || mark.ariaHidden !== 'true') {
    faults.push(
      `the mark is named (alt ${String(mark.alt)}, aria-hidden ${String(mark.ariaHidden)})`,
    );
  }
  return faults;
}

/** `theme.css` §"THE MARK": 3rem at the root's 16 px. */
const RAIL_MARK_PIXELS = 48;

test.describe('#2066 — the app’s mark heads the rail', () => {
  for (const viewport of [
    { name: 'a landscape tablet, 1280×800', width: 1280, height: 800, drawn: true },
    { name: 'an upright tablet, 768×1024', width: 768, height: 1024, drawn: true },
    { name: 'a phone’s bar, 375×667', width: 375, height: 667, drawn: false },
    { name: 'a short rail, a phone on its side 844×390', width: 844, height: 390, drawn: false },
  ] as const) {
    test.describe(viewport.name, () => {
      test.use({ viewport: { width: viewport.width, height: viewport.height } });

      test(
        viewport.drawn ? 'is drawn once, decorative, above the destinations' : 'is not drawn',
        async ({ browser }) => {
          const page = await sharedShell(browser, viewport);
          await page.waitForFunction(() =>
            [...document.querySelectorAll('nav[aria-label="Primary"] img')].every(
              (image) => (image as HTMLImageElement).complete,
            ),
          );
          const mark = await railMark(page);
          console.log(`#2066 mark at ${viewport.name}: ${JSON.stringify(mark)}`);
          if (viewport.drawn) {
            expect(markFaults(mark)).toEqual([]);
          } else {
            expect(mark.drawn).toBe(0);
          }
        },
      );
    });
  }

  test.describe('the controls, at 1280×800', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('with the mark’s rule hidden, the case fails', async ({ page }) => {
      await openShell(page);
      await page.addStyleTag({ content: '.oyl-nav-mark { display: none !important; }' });
      expect(markFaults(await railMark(page))).not.toEqual([]);
    });

    test('with the mark given a name, the case fails', async ({ page }) => {
      await openShell(page);
      await page.evaluate(() => {
        const mark = document.querySelector('nav[aria-label="Primary"] img');
        mark?.setAttribute('alt', 'On Your Left');
        mark?.removeAttribute('aria-hidden');
      });
      await page.waitForFunction(() =>
        [...document.querySelectorAll('nav[aria-label="Primary"] img')].every(
          (image) => (image as HTMLImageElement).complete,
        ),
      );
      expect(markFaults(await railMark(page)).some((fault) => fault.includes('named'))).toBe(true);
    });
  });
});

/**
 * #397 — the announcement controls on Settings clear WCAG 2.2 SC 2.5.8's
 * 24×24 CSS px (Level AA). ⚠️ Not 44: that is SC 2.5.5 (AAA), and docs/agents/browser-gate.md
 * §4f records this repository getting the two the wrong way round once.
 */
const MINIMUM_TARGET_PIXELS = 24;

/**
 * #3642: Settings' groups that hold a control drawn as an announcement row
 * (`.oyl-announce`) — the announcements and sounds in Look and sound; the
 * world, the draft and drafting on your own in Games and world; the map-tile
 * switch in Maps. Each is opened at its own address in the shell.
 */
const ANNOUNCE_GROUPS = ['look-and-sound', 'games-and-world', 'maps'] as const;

async function openSettingsGroup(
  page: Page,
  group: (typeof ANNOUNCE_GROUPS)[number],
): Promise<void> {
  await page.goto(`/shell.html#/settings/selected/${group}`);
  await page.waitForSelector('html[data-oyl-shell-ready]');
  await page.waitForSelector('main #oyl-selected-heading');
}

test.describe('#397 — the announcement controls', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  async function controls(page: Page) {
    return page.evaluate(() =>
      // #1031: the interval rows are chips, and a chip's target is its LABEL
      // (#667's radio row), so the label is measured rather than its radio's dot.
      [
        ...document.querySelectorAll(
          '.oyl-announce input:not([type="radio"]), .oyl-announce select, .oyl-announce label:has(> input[type="radio"])',
        ),
      ].map((each) => {
        const box = each.getBoundingClientRect();
        return { name: each.tagName, width: box.width, height: box.height };
      }),
    );
  }

  test('every control is at least 24×24', async ({ page }) => {
    // #3642: the rows are in three of Settings' groups, each opened in turn.
    const seen = [];
    for (const group of ANNOUNCE_GROUPS) {
      await openSettingsGroup(page, group);
      seen.push(...(await controls(page)));
    }
    // Twenty-six since #1031, and every one is measured below: the
    // announcements' switch and four rows (power, distance, next block, and
    // #399's climb ahead) — chips since #1031, six, six, five and five of them,
    // each "never" and an interval, where they were four selects — #400's
    // Sounds panel, which carries the same class so its switch and its volume
    // slider are held to the same floor, and #475's Game world switch, which
    // carries it for the same reason and shipped without it. Twenty-seven
    // since #787's Draft switch, which carries it too. Twenty-eight since
    // #1622's Holiday decorations switch, in the Game world panel.
    // Twenty-nine since #2425's Draft on your own switch, which carries it too.
    // Thirty-one since #3663's two workout-sound switches: the block notes' in
    // the Sounds panel, the tone's under Look and sound's Advanced disclosure.
    // Thirty-two since #3664's countdown notes' switch, under the block notes'.
    expect(seen.filter((each) => each.name === 'LABEL')).toHaveLength(22);
    expect(seen.filter((each) => each.name === 'SELECT')).toHaveLength(0);
    expect(seen.length).toBe(32);
    for (const control of seen) {
      expect(control.width, control.name).toBeGreaterThanOrEqual(MINIMUM_TARGET_PIXELS);
      expect(control.height, control.name).toBeGreaterThanOrEqual(MINIMUM_TARGET_PIXELS);
    }
    // A chip is a radio ROW, which the owner's 44 px target holds (#667, SC
    // 2.5.5): its label's `min-height` in `theme.css`, not its text, is what
    // makes it 44 — with that floor stripped a chip measured 28.8 px.
    for (const chip of seen.filter((each) => each.name === 'LABEL')) {
      expect(chip.height, 'a chip label').toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
    }
  });

  test('the control — without the declared size the switch is under 24', async ({ page }) => {
    await openSettingsGroup(page, 'look-and-sound');
    await page.evaluate(() => {
      const box = document.querySelector<HTMLInputElement>('.oyl-announce input');
      if (box !== null) {
        box.style.width = 'auto';
        box.style.height = 'auto';
      }
    });
    const seen = await controls(page);
    const input = seen.find((each) => each.name === 'INPUT');
    expect(input?.height ?? Infinity).toBeLessThan(MINIMUM_TARGET_PIXELS);
  });
});

/**
 * The live-camera indicator — #382,
 * [ADR 0029](../../../docs/adr/0029-camera-imagery-as-a-data-class.md) D-5.
 *
 * ## What is being decided, because #382 asks for it to be decided
 *
 * *"Cannot be hidden by a scrolled page or an overlay"* is not a property a
 * `z-index` has. Any element can be drawn over any other by something with a
 * higher stacking order, and `camera/indicator.tsx` says so in terms. What can
 * be claimed, and is claimed here, is three things:
 *
 * 1. **Scrolling cannot move it.** The page is 4000 px tall — that is
 *    {@link SPACER_PIXELS} in the harness — and the indicator's box is read
 *    before and after scrolling to the bottom.
 * 2. **Nothing this product draws covers it.** The harness lays a full-viewport
 *    element at `z-index: 20` over the page, which is the ride stage's own
 *    value and the highest this stylesheet declares — and the ride is exactly
 *    when a camera is most likely to be running. The indicator must still be
 *    the element `elementFromPoint` returns at its own centre.
 * 3. **It is on screen at every viewport measured**, including the 320×256 one
 *    WCAG 2.2 SC 1.4.10 names, where the chrome has least room.
 *
 * ⚠️ **The hit test is the assertion `indicator-style.test.ts` cannot make.**
 * That suite reads the stylesheet and proves no other rule declares a higher
 * number; it cannot see that an ancestor's `transform`, `filter` or `opacity`
 * creates a stacking context and traps a child's `z-index` inside it, however
 * large the number is. Only a real engine knows.
 *
 * ⚠️ **The control is `?camera=live` being absent.** Every other case on this
 * page loads `/shell.html` with no query string and the indicator is not
 * rendered at all — so the last case here asserts the absence, and without it
 * every assertion above would be equally true of a harness that had quietly
 * stopped switching the camera on.
 */
test.describe('the live camera indicator', () => {
  /** The product's own maximum stacking order, and the overlay's. @see shell-harness */
  const OVERLAY_STACKING = 20;

  async function openWithCamera(page: Page): Promise<void> {
    await page.goto('/shell.html?camera=live');
    await page.waitForSelector('html[data-oyl-shell-ready]');
    await page.waitForSelector('[data-oyl-camera-indicator]');
  }

  test('is rendered, on screen, at the viewport WCAG 2.2 names', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 256 });
    await openWithCamera(page);
    const box = await page.locator('[data-oyl-camera-indicator]').boundingBox();
    expect(box, 'the indicator has no box at all').not.toBeNull();
    expect(box?.y ?? -1).toBeGreaterThanOrEqual(0);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(256);
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(320);
  });

  test('a scrolled page cannot carry it off the screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWithCamera(page);
    const before = await page.locator('[data-oyl-camera-indicator]').boundingBox();

    await page.evaluate(() => {
      globalThis.scrollTo(0, document.documentElement.scrollHeight);
    });
    await settled(page);

    // The control on the control: a page that could not scroll would make the
    // comparison below trivially true, which is exactly what `SPACER_PIXELS`
    // in the harness exists to prevent and what the header's own measurement
    // got wrong first time.
    expect(await page.evaluate(() => globalThis.scrollY)).toBeGreaterThan(100);

    const after = await page.locator('[data-oyl-camera-indicator]').boundingBox();
    expect(after?.y).toBeCloseTo(before?.y ?? -1, 0);
    expect(after?.x).toBeCloseTo(before?.x ?? -1, 0);
  });

  test('nothing this product draws covers it', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openWithCamera(page);

    const hit = await page.evaluate(() => {
      const region = document.querySelector('[data-oyl-camera-indicator]');
      const overlay = document.querySelector('[data-oyl-overlay]');
      if (region === null || overlay === null) {
        return { found: false, topmost: '', overlayStacking: '' };
      }
      const box = region.getBoundingClientRect();
      const at = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return {
        found: true,
        // `closest` rather than the element itself: the point lands on the
        // text node's inline box, whose parent is the region.
        topmost:
          at?.closest('[data-oyl-camera-indicator]') === region ? 'indicator' : 'something else',
        overlayStacking: globalThis.getComputedStyle(overlay).zIndex,
      };
    });

    // The overlay is really there and really at the product's maximum: without
    // this the hit test would be over an empty page and would pass for a
    // reason unrelated to stacking.
    expect(hit.found, 'the harness rendered no overlay to be covered by').toBe(true);
    expect(Number(hit.overlayStacking)).toBe(OVERLAY_STACKING);
    expect(hit.topmost).toBe('indicator');
  });

  test('the control — with no camera running there is no indicator at all', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openShell(page);
    await expect(page.locator('[data-oyl-camera-indicator]')).toHaveCount(0);
  });
});

/**
 * The camera, in a real engine — #382, ADR 0029 D-9.
 *
 * ⚠️ **This is the only place in the repository where the re-encode from raw
 * pixels actually runs.** Everything above it — `frame.ts`'s refusal,
 * `browser-camera.test.ts`'s scripted devices, `session.test.ts`'s scripted
 * camera — is green against bytes a test author chose. The guarantee ADR 0029
 * D-9 rests on is one line in one adapter: the video track is drawn onto a
 * canvas and the **canvas** is asked for a JPEG, so the output is built from
 * pixels and has nowhere to put an Exif GPS IFD.
 *
 * Chromium is launched with `--use-fake-device-for-media-stream`
 * (`playwright.config.ts` §`LAUNCH_ARGS`), which supplies a synthetic camera —
 * a rolling colour pattern — so `getUserMedia` resolves on a runner with no
 * hardware.
 *
 * ⚠️ **What it does NOT prove.** Nothing about a phone's own camera, which is
 * the device that actually writes Exif — a synthetic stream has no metadata to
 * carry in the first place, so a green run here says the *pipeline* produces a
 * clean JPEG and not that a hostile source was cleaned. What defends the second
 * is the construction: a canvas holds pixels. `docs/validation/0002-…` Part S
 * is where somebody with a real phone records what the shipped path produced.
 */
test.describe('the camera, in a real engine', () => {
  test('a real getUserMedia, a real canvas encode, and no metadata in the result', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['camera']);
    await page.goto('/shell.html');
    await page.waitForSelector('html[data-oyl-shell-ready]');

    const result = (await page.evaluate(async () =>
      (globalThis as unknown as { __oylCamera: () => Promise<unknown> }).__oylCamera(),
    )) as {
      opened: boolean;
      availability?: string;
      permission?: string;
      mediaType?: string;
      bytes?: number;
      width?: number;
      height?: number;
      soi?: number[];
    };

    expect(result.opened, 'the synthetic camera did not open').toBe(true);
    expect(result.permission).toBe('granted');
    // A real frame, not an empty buffer: the fake device is 640×480 by default
    // and a JPEG of it is thousands of bytes. A zero here would mean the
    // encode produced nothing and every assertion below would be about nothing.
    expect(result.width ?? 0).toBeGreaterThan(0);
    expect(result.height ?? 0).toBeGreaterThan(0);
    expect(result.bytes ?? 0).toBeGreaterThan(1000);
    // The browser really produced a JPEG — read from the bytes rather than from
    // the media type this client asked for. 0xFF 0xD8 is the SOI marker.
    expect(result.soi).toStrictEqual([0xff, 0xd8]);
    expect(result.mediaType).toBe('image/jpeg');
    // And `capturedFrame` accepted it, which is `frame.ts`'s refusal not
    // firing: a re-encode that had carried a marker through would have thrown
    // inside the harness and `opened` would be an unhandled rejection rather
    // than `true`.
  });
});

/**
 * The rider's own computer, in a real engine — #387.
 *
 * ⚠️ **The origin this client contacts, asserted where it is contacted.**
 * `map/basemap.ts` §`styleOrigins` and `map.browser.spec.ts` constrain which
 * hosts the MAP may reach; the analysis endpoint is not in the map's context
 * and neither needs to change for it (#387 checked: the map is built from
 * `basemapStyle`, which names no analysis address, and the analysis request is
 * issued by `camera/analysis-transport.ts`, which names no map). So this block
 * is the analysis's own version of #63's criterion 3 — every request the page
 * makes is recorded, and the only one leaving the harness origin must be the
 * one POST to the one address the rider typed.
 *
 * The endpoint is served by `page.route` rather than a process, because a
 * gate that needs a model server running fails on every runner. What the
 * route stands in for is the rider's machine; what is REAL is everything on
 * this side of it — the synthetic camera, the canvas encode, the controller,
 * the transport and Chromium's own `fetch`, CORS preflight included.
 *
 * ⚠️ **The control is `address === null`**: the same page and the same
 * controller with nothing configured, which must make no request at all.
 * Without it, "exactly one request, to the right place" could not be told from
 * a page that sent to every address it knew.
 */
test.describe('the rider’s own computer, in a real engine', () => {
  const ENDPOINT = 'http://127.0.0.1:4399';
  const COMPLETIONS = `${ENDPOINT}/v1/chat/completions`;

  async function probe(page: Page, address: string | null): Promise<Record<string, unknown>> {
    return (await page.evaluate(
      async (value) =>
        (
          globalThis as unknown as {
            __oylAnalysis: (address: string | null) => Promise<unknown>;
          }
        ).__oylAnalysis(value),
      address,
    )) as Record<string, unknown>;
  }

  test('sends one POST to the address the rider typed, and contacts nothing else', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['camera']);
    const posted: { method: string; body: string | null; headers: Record<string, string> }[] = [];
    await page.route(`${ENDPOINT}/**`, async (route) => {
      const request = route.request();
      const cors = {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-allow-headers': 'content-type',
      };
      if (request.method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: cors });
        return;
      }
      posted.push({
        method: request.method(),
        body: request.postData(),
        headers: request.headers(),
      });
      await route.fulfill({
        status: 200,
        headers: { ...cors, 'content-type': 'application/json' },
        body: JSON.stringify({ choices: [{ message: { content: 'ready' } }] }),
      });
    });

    await page.goto('/shell.html');
    await page.waitForSelector('html[data-oyl-shell-ready]');
    const harnessOrigin = new URL(page.url()).origin;
    const elsewhere: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).origin !== harnessOrigin) {
        elsewhere.push(`${request.method()} ${request.url()}`);
      }
    });

    const result = await probe(page, ENDPOINT);
    expect(result['kind'], JSON.stringify(result)).toBe('described');
    expect(result['captured']).toBe(1);

    // Exactly one request left the harness origin, and it is the one.
    expect(elsewhere.filter((line) => !line.startsWith('OPTIONS '))).toStrictEqual([
      `POST ${COMPLETIONS}`,
    ]);
    expect(posted).toHaveLength(1);
    const sent = posted[0];
    expect(sent?.method).toBe('POST');
    // No cookie and no credential of the page's rode along.
    expect(sent?.headers['cookie']).toBeUndefined();
    expect(sent?.headers['authorization']).toBeUndefined();
    // No referrer: the rider's machine learns nothing about the page.
    expect(sent?.headers['referer']).toBeUndefined();

    // ADR 0029 D-7: the picture, a fixed prompt, and nothing else.
    const body = JSON.parse(sent?.body ?? '{}') as Record<string, unknown>;
    expect(Object.keys(body).sort()).toStrictEqual(['max_tokens', 'messages', 'model', 'stream']);
    const text = sent?.body ?? '';
    expect(text).not.toMatch(/latitude|longitude/);
    // The picture really is a JPEG the browser encoded: /9j/ is base64 for
    // FF D8 FF, the start of one. A real frame, not an empty string.
    const picture = /data:image\/jpeg;base64,([A-Za-z0-9+/=]+)/.exec(text)?.[1] ?? '';
    expect(picture.startsWith('/9j/')).toBe(true);
    expect(picture.length).toBeGreaterThan(1000);
  });

  test('the control — with nothing configured it makes no request at all', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['camera']);
    await page.goto('/shell.html');
    await page.waitForSelector('html[data-oyl-shell-ready]');
    const harnessOrigin = new URL(page.url()).origin;
    const elsewhere: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).origin !== harnessOrigin) {
        elsewhere.push(`${request.method()} ${request.url()}`);
      }
    });

    const result = await probe(page, null);
    expect(result['failure'], JSON.stringify(result)).toBe('not-configured');
    // No picture was taken either: there was nowhere to send one.
    expect(result['captured']).toBe(0);
    expect(elsewhere).toStrictEqual([]);
  });

  test('refuses an address on the internet before anything is sent', async ({ page, context }) => {
    await context.grantPermissions(['camera']);
    await page.goto('/shell.html');
    await page.waitForSelector('html[data-oyl-shell-ready]');
    const harnessOrigin = new URL(page.url()).origin;
    const elsewhere: string[] = [];
    page.on('request', (request) => {
      if (new URL(request.url()).origin !== harnessOrigin) {
        elsewhere.push(`${request.method()} ${request.url()}`);
      }
    });

    const result = await probe(page, 'https://api.example.com');
    expect(result['failure'], JSON.stringify(result)).toBe('not-configured');
    expect(elsewhere).toStrictEqual([]);
  });
});

/**
 * #667 — the native controls, styled and still native.
 *
 * `shell-harness.tsx` §`NativeControls` renders them under
 * `?controls=specimens`, copied from the views that ship them, because a shell
 * handed no ports draws no form at all. `theme.a11y.test.ts` reads the
 * declarations; this is what they DO, read back from the pinned Chromium.
 *
 * ## The select, and its control
 *
 * `appearance: base-select` is opted into inside `@supports`, and this is the
 * first consumer of it in the repository. The positive cases open the picker
 * by keyboard and by click, measure every option at 44 px, read the role the
 * platform's own accessibility tree reports, and hold the picker's computed
 * colours to the tokens exactly. ⚠️ **The control is the same page with the
 * `@supports` block deleted from the shipping sheet** (`&base-select=off`):
 * there the closed skin is `appearance: none` and the option boxes are NOT 44
 * px — a platform popup lays nothing out in the page at all — so a green
 * positive run cannot be a measurement of something else.
 *
 * ## What was found building it, and is not a defect
 *
 * `Enter` on a CLOSED select does not open the picker, with or without
 * `base-select`: that is Chromium's keyboard model for a select (Space,
 * Alt+ArrowDown and a click open it), and keeping the platform's keyboard model
 * is the whole reason the owner allowed `base-select` rather than a listbox.
 * `Enter` on an option in an OPEN picker chooses it and closes the picker, and
 * that is asserted.
 *
 * ## What this does NOT prove
 *
 * Anything on a real phone or in the Android WebView — #667's tablet criterion
 * is a device check nobody running this gate can make. And the UNCHECKED box's
 * outline and a range's track are drawn by the platform in its own greys,
 * which `accent-color` does not reach and no token names.
 */
const CONTROLS_PAGE = '/shell.html?controls=specimens';
const CONTROLS_WITHOUT_BASE_SELECT = `${CONTROLS_PAGE}&base-select=off`;

/** The checkbox and radio rows the harness renders — two markups, four rows. */
const ROW_SELECTOR = '[data-oyl-native-row]';
const ROW_COUNT = 4;

/** A token, in a palette, as Chromium reports a computed colour. */
function rgbOf(token: ColourToken, theme: Theme = 'light'): string {
  const hex = paletteColours(theme)[token];
  const channel = (at: number): number => Number.parseInt(hex.slice(at, at + 2), 16);
  return `rgb(${String(channel(1))}, ${String(channel(3))}, ${String(channel(5))})`;
}

async function openControls(page: Page, url = CONTROLS_PAGE, theme?: Theme): Promise<void> {
  await page.goto(url);
  await page.waitForSelector('html[data-oyl-shell-ready]');
  if (theme !== undefined) {
    // #672: the palette under test is really the one painting.
    expect(await page.evaluate(() => document.documentElement.dataset['theme'])).toBe(theme);
  }
  expect(
    await page.locator('[data-oyl-native-control]').count(),
    'the native control specimens did not render — see shell-harness.tsx §NativeControls',
  ).toBe(9);
}

/** The control specimens, as {@link sharedShell} loads them. */
const SHARED_CONTROLS = {
  url: CONTROLS_PAGE,
  open: async (page: Page) => openControls(page),
} as const;

interface RowBox {
  readonly markup: string;
  readonly height: number;
  readonly width: number;
  readonly minHeight: string;
  /** The checkbox or radio inside or beside the row, as laid out. */
  readonly control: { readonly width: number; readonly height: number };
}

async function rowBoxes(page: Page, stripped: boolean): Promise<readonly RowBox[]> {
  return page.evaluate(
    ({ selector, strip }) =>
      [...document.querySelectorAll<HTMLElement>(selector)].map((row) => {
        const before = row.style.cssText;
        if (strip) row.style.minHeight = '0px';
        const box = row.getBoundingClientRect();
        const control =
          row.querySelector('input') ??
          (row.nextElementSibling instanceof HTMLInputElement ? row.nextElementSibling : null);
        const controlBox = control?.getBoundingClientRect();
        const measured = {
          control: { width: controlBox?.width ?? 0, height: controlBox?.height ?? 0 },
          markup: row.dataset['oylNativeRow'] ?? '',
          height: box.height,
          width: box.width,
          minHeight: getComputedStyle(row).minHeight,
        };
        row.style.cssText = before;
        return measured;
      }),
    { selector: ROW_SELECTOR, strip: stripped },
  );
}

for (const viewport of VIEWPORTS) {
  test.describe(`#667 — ${viewport.name} — a checkbox or radio row`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('is at least a 44×44 target as Chromium lays it out, whichever markup it uses', async ({
      browser,
    }) => {
      const page = await sharedShell(browser, viewport, SHARED_CONTROLS);
      const rows = await rowBoxes(page, false);
      expect(rows.length).toBe(ROW_COUNT);
      expect(new Set(rows.map((row) => row.markup))).toEqual(new Set(['beside', 'wrapping']));
      for (const row of rows) {
        expect(
          row.height,
          `a ${row.markup} row is ${row.height.toFixed(1)}px tall`,
        ).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
        expect(
          row.width,
          `a ${row.markup} row is ${row.width.toFixed(1)}px wide`,
        ).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
        // A flex row squeezes its box when the sentence beside it wraps, which
        // is how #667 first shipped Settings' switch at 22.6 px on CI's fonts.
        // A squeezed box is narrower than it is tall.
        expect(row.control.height, `the box in a ${row.markup} row`).toBeGreaterThan(0);
        expect(
          row.control.width,
          `the box in a ${row.markup} row is ${row.control.width.toFixed(1)}×` +
            `${row.control.height.toFixed(1)}px — squeezed by its row`,
        ).toBe(row.control.height);
      }
    });

    test('a real Settings row keeps its box square and its size when the sentence wraps', async ({
      page,
    }) => {
      // Settings' announcement switches are the rows with a box sized by the
      // stylesheet (24 px), which is the box a flex row can squeeze — #667's
      // first CI run found one at 22.6 px through §"#397" below. Read on the
      // real route, not a specimen, at every viewport including 320 px.
      // #3642: in each of Settings' groups that draws one, opened in turn.
      const boxes = [];
      for (const group of ANNOUNCE_GROUPS) {
        await openSettingsGroup(page, group);
        boxes.push(
          ...(await page.evaluate(() =>
            [...document.querySelectorAll('.oyl-announce label > input[type="checkbox"]')].map(
              (input) => {
                const box = input.getBoundingClientRect();
                const row = input.parentElement?.getBoundingClientRect();
                return { width: box.width, height: box.height, row: row?.height ?? 0 };
              },
            ),
          )),
        );
      }
      expect(boxes.length, 'no announcement switch on Settings to measure').toBeGreaterThan(0);
      for (const box of boxes) {
        expect(box.row).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
        // Since #994 each is drawn as a SWITCH, a 44 × 24 track (`theme.css`
        // §"A SWITCH"), not a square box: squeezed by its row, it would be
        // narrower than the track it declares.
        expect(box.width, 'a switch squeezed by its row').toBe(TOUCH_TARGET_PIXELS);
        expect(box.height).toBeGreaterThanOrEqual(24);
      }
    });

    test("the file input's button is a 44 px target", async ({ browser }) => {
      const page = await sharedShell(browser, viewport, SHARED_CONTROLS);
      const height = await page
        .locator('[data-oyl-native-control="file"]')
        .evaluate((input) => input.getBoundingClientRect().height);
      expect(height).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
    });
  });
}

test.describe('#667 — the row target is declared, and nothing else holds it', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('the 44 px minimum is a declaration on every row', async ({ browser }) => {
    const page = await sharedShell(browser, { width: 1280, height: 800 }, SHARED_CONTROLS);
    for (const row of await rowBoxes(page, false)) {
      expect(Number.parseFloat(row.minHeight), `a ${row.markup} row`).toBeGreaterThanOrEqual(
        TOUCH_TARGET_PIXELS,
      );
    }
  });

  test('with the floor stripped off, a row falls short — the floor is what holds it', async ({
    page,
  }) => {
    // #316's third measurement, and here it is expected to FAIL the target:
    // a row is one line of body text beside a 13 px box, about 25 px, so the
    // declaration is the only thing that makes it 44. A row that still
    // measured 44 with its floor gone would mean something else — a wrapped
    // line, a padding — had started carrying the target without anybody
    // deciding it, which is the emergent guarantee #316 removed.
    await openControls(page);
    const rows = await rowBoxes(page, true);
    expect(rows.length).toBe(ROW_COUNT);
    for (const row of rows) {
      expect(row.minHeight, 'the floor was not taken off, so this measures it').toBe('0px');
      expect(row.height, `a ${row.markup} row with no floor`).toBeGreaterThan(0);
      expect(row.height, `a ${row.markup} row with no floor`).toBeLessThan(TOUCH_TARGET_PIXELS);
    }
  });
});

/**
 * #1207 — the instance card box (#1190) declares its 44 px target in
 * `theme.css` (§`.oyl-instance__card-box`), and `InstanceKeys.target.a11y.test.ts`
 * reads that declaration. This is the measured half, #316's three ways. Its
 * three rows make it taller than 44 px as it first renders, so what the floor
 * holds is the box a rider DRAGS smaller (`resize: vertical`): measured dragged
 * to nothing, with the floor and without.
 */
async function cardBox(
  page: Page,
  { dragged, stripped }: { readonly dragged: boolean; readonly stripped: boolean },
): Promise<{ readonly height: number; readonly width: number; readonly minHeight: string }> {
  return page.evaluate(
    ({ drag, strip }) => {
      const box = document.querySelector<HTMLTextAreaElement>(
        '[data-oyl-native-control="card-box"]',
      );
      if (box === null) throw new Error('no card box specimen — see shell-harness.tsx');
      const before = box.style.cssText;
      if (drag) box.style.height = '0px';
      if (strip) box.style.minHeight = '0px';
      const rect = box.getBoundingClientRect();
      const measured = {
        height: rect.height,
        width: rect.width,
        minHeight: getComputedStyle(box).minHeight,
      };
      box.style.cssText = before;
      return measured;
    },
    { drag: dragged, strip: stripped },
  );
}

for (const viewport of VIEWPORTS) {
  test.describe(`#1207 — ${viewport.name} — the instance card box`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('is at least a 44×44 target as rendered, and when dragged as small as it goes', async ({
      browser,
    }) => {
      const page = await sharedShell(browser, viewport, SHARED_CONTROLS);
      for (const dragged of [false, true]) {
        const box = await cardBox(page, { dragged, stripped: false });
        const what = dragged ? 'dragged to nothing' : 'as rendered';
        expect(box.height, `${what}: ${box.height.toFixed(1)}px tall`).toBeGreaterThanOrEqual(
          TOUCH_TARGET_PIXELS,
        );
        expect(box.width, `${what}: ${box.width.toFixed(1)}px wide`).toBeGreaterThanOrEqual(
          TOUCH_TARGET_PIXELS,
        );
      }
    });
  });
}

test.describe('#1207 — the card box’s target is declared, and the floor is what holds it', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('declares a 44 px minimum height', async ({ browser }) => {
    const page = await sharedShell(browser, { width: 1280, height: 800 }, SHARED_CONTROLS);
    const box = await cardBox(page, { dragged: false, stripped: false });
    expect(Number.parseFloat(box.minHeight)).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
  });

  test('dragged to nothing with the floor stripped off, it falls short', async ({ browser }) => {
    // The control: without the declaration a dragged box is its padding and
    // border, so a green case above was the floor's doing and nothing else's.
    const page = await sharedShell(browser, { width: 1280, height: 800 }, SHARED_CONTROLS);
    const box = await cardBox(page, { dragged: true, stripped: true });
    expect(box.minHeight, 'the floor was not taken off, so this measures it').toBe('0px');
    expect(box.height).toBeGreaterThan(0);
    expect(box.height).toBeLessThan(TOUCH_TARGET_PIXELS);
  });
});

// #672: in both palettes. The file button, the accent and the check mark are
// what `accent-color` and `color-scheme` hand the platform, so each palette's
// is read back rather than assumed.
for (const theme of THEMES) {
  test.describe(`#667 — the file input, the boxes and the accent (${theme})`, () => {
    test.use({ viewport: { width: 1280, height: 800 }, colorScheme: theme });

    test('draws the file button as the secondary button, a token clear of its label', async ({
      browser,
    }) => {
      const page = await sharedShell(
        browser,
        { width: 1280, height: 800 },
        { ...SHARED_CONTROLS, theme },
      );
      const read = await page.evaluate(() => {
        const pick = (style: CSSStyleDeclaration) => ({
          color: style.color,
          backgroundColor: style.backgroundColor,
          borderTopColor: style.borderTopColor,
          borderTopWidth: style.borderTopWidth,
          borderTopLeftRadius: style.borderTopLeftRadius,
          paddingTop: style.paddingTop,
          paddingLeft: style.paddingLeft,
          fontSize: style.fontSize,
          minHeight: style.minHeight,
        });
        const input = document.querySelector('[data-oyl-native-control="file"]');
        const label = document.querySelector('label[for="specimen-file"]');
        const secondary = document.querySelector('[data-oyl-touch-target] .oyl-button--secondary');
        if (input === null || label === null || secondary === null) return undefined;
        return {
          file: pick(getComputedStyle(input, '::file-selector-button')),
          secondary: pick(getComputedStyle(secondary)),
          gap: input.getBoundingClientRect().left - label.getBoundingClientRect().right,
        };
      });
      expect(read, 'the file input, its label or a secondary button is missing').toBeDefined();
      expect(read?.file).toEqual(read?.secondary);
      // #2118: a label is the accent's TEXT token.
      expect(read?.file.color).toBe(rgbOf('accentText', theme));
      // #992: tonal, so a filled surface step and not the page.
      expect(read?.file.backgroundColor).toBe(rgbOf('surfaceOverlay', theme));
      // `--oyl-space-sm`, 8 px: "GPX fileChoose File" is the defect.
      expect(read?.gap).toBe(8);
    });

    test('paints checkboxes, radios, a range and a progress bar in the accent token', async ({
      browser,
    }) => {
      const page = await sharedShell(
        browser,
        { width: 1280, height: 800 },
        { ...SHARED_CONTROLS, theme },
      );
      const accents = await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            '[data-oyl-native-control="checkbox"], [data-oyl-native-control="radio"], ' +
              '[data-oyl-native-control="range"], [data-oyl-native-control="progress"]',
          ),
        ].map((control) => getComputedStyle(control).accentColor),
      );
      expect(accents.length).toBe(6);
      for (const accent of accents) {
        expect(accent).toBe(rgbOf('accent', theme));
      }
    });

    test('a checked box is filled with the accent and its mark is the platform’s recorded glyph', async ({
      page,
    }, info) => {
      // The two pairs `tokens.ts` declares for #667, read off the pixels rather
      // than trusted: the platform chooses the mark's colour, not the stylesheet.
      await openControls(page, CONTROLS_PAGE, theme);
      const path = info.outputPath('checked-box.png');
      await page
        .locator('[data-oyl-native-row="wrapping"] [data-oyl-native-control="checkbox"]')
        .screenshot({ path });
      const png = decodePng(path);
      const hex = (at: number): string =>
        `#${[0, 1, 2]
          .map((channel) => (png.data[at + channel] ?? 0).toString(16).padStart(2, '0'))
          .join('')}`;
      const accent = paletteColours(theme).accent;
      const mark = PLATFORM_CHECK_MARK[theme];
      // The box is found by its fill, and only its interior is read, so the page
      // around a 13 px box cannot supply the "mark".
      let left = png.width;
      let right = -1;
      let top = png.height;
      let bottom = -1;
      for (let y = 0; y < png.height; y += 1) {
        for (let x = 0; x < png.width; x += 1) {
          if (hex((y * png.width + x) * 4) === accent) {
            left = Math.min(left, x);
            right = Math.max(right, x);
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
          }
        }
      }
      expect(right, `no pixel of the checked box is ${accent}, the accent token`).toBeGreaterThan(
        left,
      );
      const inside = new Map<string, number>();
      for (let y = top + 2; y <= bottom - 2; y += 1) {
        for (let x = left + 2; x <= right - 2; x += 1) {
          const colour = hex((y * png.width + x) * 4);
          inside.set(colour, (inside.get(colour) ?? 0) + 1);
        }
      }
      expect(inside.get(accent) ?? 0, 'the fill').toBeGreaterThan(10);
      // The platform's glyph, which `tokens.ts` §`PLATFORM_CHECK_MARK` records
      // per palette: `accentInk`'s white in light, Chromium's own dark glyph
      // (not `accentInk`) in dark.
      expect(
        inside.get(mark.colour) ?? 0,
        `the mark, in ${mark.colour}; inside the box: ${JSON.stringify([...inside])}`,
      ).toBeGreaterThan(5);
      expect(contrastRatio(mark.colour, accent)).toBeGreaterThanOrEqual(AA_LARGE_TEXT_OR_NON_TEXT);
    });
  });
}

test.describe('#667 — the select opts into a styled picker and stays a select', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  async function state(page: Page) {
    return page.evaluate(() => {
      const select = document.querySelector<HTMLSelectElement>(
        '[data-oyl-native-control="select"]',
      );
      if (select === null) throw new Error('no select specimen');
      return {
        value: select.value,
        open: select.matches(':open'),
        appearance: getComputedStyle(select).appearance,
        options: [...select.options].map((option) => {
          const style = getComputedStyle(option);
          return {
            label: option.label,
            height: option.getBoundingClientRect().height,
            checked: option.selected,
            color: style.color,
            backgroundColor: style.backgroundColor,
          };
        }),
        picker: (() => {
          const style = getComputedStyle(select, '::picker(select)');
          return {
            appearance: style.appearance,
            color: style.color,
            backgroundColor: style.backgroundColor,
            borderTopColor: style.borderTopColor,
          };
        })(),
      };
    });
  }

  test('opens by Space and by click, and every option is a 44 px target', async ({ page }) => {
    await openControls(page);
    const select = page.locator('[data-oyl-native-control="select"]');
    expect((await state(page)).appearance).toBe('base-select');

    await select.focus();
    await page.keyboard.press('Space');
    await expect.poll(async () => (await state(page)).open).toBe(true);
    const opened = await state(page);
    expect(opened.options.length).toBe(4);
    for (const option of opened.options) {
      expect(option.height, `“${option.label}” in the open picker`).toBeGreaterThanOrEqual(
        TOUCH_TARGET_PIXELS,
      );
    }
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await state(page)).open).toBe(false);

    await select.click();
    await expect.poll(async () => (await state(page)).open).toBe(true);
    await page.keyboard.press('Escape');
  });

  test('keeps the platform keyboard model: arrows and Enter choose, typing jumps', async ({
    page,
  }) => {
    await openControls(page);
    const select = page.locator('[data-oyl-native-control="select"]');
    await select.focus();
    await page.keyboard.press('Space');
    await expect.poll(async () => (await state(page)).open).toBe(true);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect.poll(async () => state(page)).toMatchObject({ value: '15', open: false });

    // Typeahead on the closed control: one option starts with "f".
    await page.keyboard.press('f');
    await expect.poll(async () => (await state(page)).value).toBe('45');
  });

  test('is still a combobox with options in the platform’s own accessibility tree', async ({
    page,
    context,
  }) => {
    await openControls(page);
    await page.locator('[data-oyl-native-control="select"]').focus();
    await page.keyboard.press('Space');
    await expect.poll(async () => (await state(page)).open).toBe(true);
    const session = await context.newCDPSession(page);
    const { nodes } = await session.send('Accessibility.getFullAXTree');
    const roles = nodes
      .filter((node) => node.ignored !== true)
      .map((node) => ({ role: String(node.role?.value), name: String(node.name?.value ?? '') }));
    expect(roles).toContainEqual({ role: 'combobox', name: 'Say your power' });
    // Chromium's internal name for a select's popup list; the platform layers
    // expose it as a listbox.
    expect(roles.some((node) => ['listbox', 'MenuListPopup'].includes(node.role))).toBe(true);
    expect(roles.filter((node) => node.role === 'option').map((node) => node.name)).toEqual([
      'never',
      'every 15 seconds',
      'every 30 seconds',
      'forty-five seconds',
    ]);
  });

  for (const theme of THEMES) {
    test.describe(theme, () => {
      test.use({ colorScheme: theme });
      test('paints the picker and its options with the tokens, exactly', async ({ page }) => {
        await openControls(page, CONTROLS_PAGE, theme);
        await page.locator('[data-oyl-native-control="select"]').focus();
        await page.keyboard.press('Space');
        await expect.poll(async () => (await state(page)).open).toBe(true);
        // Move the pointer and the focus away from any option, so each is read at
        // rest: the focused option is the checked one, which wins on colour.
        await page.mouse.move(1270, 790);
        const read = await state(page);
        expect(read.picker).toEqual({
          appearance: 'base-select',
          color: rgbOf('ink', theme),
          backgroundColor: rgbOf('canvas', theme),
          borderTopColor: rgbOf('border', theme),
        });
        const checked = read.options.filter((option) => option.checked);
        expect(checked.length).toBe(1);
        expect(checked[0]).toMatchObject({
          color: rgbOf('accentInk', theme),
          backgroundColor: rgbOf('accent', theme),
        });
        for (const option of read.options.filter((each) => !each.checked)) {
          expect(option, option.label).toMatchObject({
            color: rgbOf('ink', theme),
            backgroundColor: rgbOf('canvas', theme),
          });
        }
        await page.keyboard.press('Escape');
      });
    });
  }

  test('the control — without the @supports block it is the closed skin, and no option is 44 px', async ({
    page,
  }) => {
    await openControls(page, CONTROLS_WITHOUT_BASE_SELECT);
    expect(
      await page.evaluate(() => document.documentElement.dataset['oylBaseSelectRemoved']),
      'the harness removed no @supports (appearance: base-select) block, so this is not the control',
    ).toBe('1');
    expect((await state(page)).appearance).toBe('none');
    await page.locator('[data-oyl-native-control="select"]').focus();
    await page.keyboard.press('Space');
    const read = await state(page);
    expect(read.options.length).toBe(4);
    // The same assertion the positive case makes, required to FAIL here.
    expect(
      read.options.every((option) => option.height >= TOUCH_TARGET_PIXELS),
      'the platform popup laid its options out at 44 px, so the positive case may not have ' +
        'measured the styled picker at all',
    ).toBe(false);
    await page.keyboard.press('Escape');
  });

  for (const url of [CONTROLS_PAGE, CONTROLS_WITHOUT_BASE_SELECT]) {
    test(`hands the control back to the platform under forced colours — ${url}`, async ({
      page,
    }) => {
      await openControls(page, url);
      await page.emulateMedia({ forcedColors: 'active' });
      expect((await state(page)).appearance).toBe('auto');
    });
  }
});

/*
 * #936 — the menus' house style, on the existing shell load
 * (`?illustration=specimens`, `shell-harness.tsx` §IllustrationSpecimens).
 *
 * Three claims, each read back from the engine:
 *
 * - every illustration colour is painted, in both palettes, as the token says;
 * - the display step lays out at 320×256 without a sideways scroll — with the
 *   wrap stripped off as the control, which must scroll;
 * - under `prefers-reduced-motion: reduce` and under `update: slow`, the
 *   specimen's transition does not run — every animation
 *   `document.getAnimations()` finds on the page as it is triggered lasts
 *   0.01 ms or less (§`motionOnArrival` says why duration and not
 *   `playState`), and the specimen's own were created, so the change was one.
 *   The CONTROL is the same page with that `@media` block deleted through the
 *   CSSOM, under the same emulated preference, and it must find at least one
 *   lasting longer: without it, a block that collapsed nothing would pass.
 */
const ILLUSTRATION_PAGE = '/shell.html?illustration=specimens';

async function openIllustration(page: Page, url = ILLUSTRATION_PAGE): Promise<void> {
  await page.goto(url);
  await page.waitForSelector('html[data-oyl-shell-ready]');
  expect(
    await page.locator('[data-oyl-illo]').count(),
    'the illustration specimens did not render — see shell-harness.tsx §IllustrationSpecimens',
  ).toBe(ILLUSTRATION_TOKENS.length);
}

/**
 * Anything longer than this is motion a person could see. The motion blocks
 * collapse every duration to 0.01 ms; the shortest token is 120 ms.
 */
const VISIBLE_MOTION_MS = 1;

/**
 * Lets the specimen arrive and reads every animation the change created, on
 * the whole page, in the same task: `document.getAnimations()` flushes style
 * first, so a transition the change starts is in the list whether or not the
 * compositor has given it a start time yet.
 *
 * ⚠️ **What is counted is DURATION, not `playState`.** The first version
 * counted what was still `running` two animation frames later, and went red on
 * CI (run 36764163154, and 3 in 250 locally under load): Chromium runs an
 * opacity or transform transition on the compositor, and its start time — so
 * its end, even at 0.01 ms — arrives asynchronously, so a collapsed transition
 * could still read `running` after two frames on a slow runner. Whether a
 * transition is collapsed is a property of its timing and does not depend on
 * when it is read.
 */
async function motionOnArrival(
  page: Page,
): Promise<{ readonly created: number; readonly visible: number; readonly onSpecimen: number }> {
  return page.evaluate((visibleMs) => {
    const specimen = document.querySelector<HTMLElement>('[data-oyl-motion-specimen]');
    if (specimen === null) throw new Error('no motion specimen on the page');
    // The state before arrival is computed, so the change below is a change.
    const before = getComputedStyle(specimen).opacity;
    if (before !== '0') throw new Error(`the specimen starts at opacity ${before}, not 0`);
    specimen.dataset['oylEntered'] = 'true';
    const animations = document.getAnimations();
    const lasting = animations.filter((animation) => {
      const duration = animation.effect?.getComputedTiming().duration;
      return typeof duration === 'number' ? duration > visibleMs : true;
    });
    return {
      created: animations.filter(
        (animation) => (animation.effect as KeyframeEffect | null)?.target === specimen,
      ).length,
      visible: lasting.length,
      onSpecimen: lasting.filter(
        (animation) => (animation.effect as KeyframeEffect | null)?.target === specimen,
      ).length,
    };
  }, VISIBLE_MOTION_MS);
}

/**
 * The page with the `update: slow` block applied — `shell-harness.tsx`
 * §forceSlowUpdate says why it is forced through the CSSOM rather than
 * emulated: the pinned Chromium emulates no `update` feature.
 */
const SLOW_UPDATE_PAGE = `${ILLUSTRATION_PAGE}&update=slow`;

for (const theme of THEMES) {
  test.describe(`#936 — the illustration palette is painted (${theme})`, () => {
    test.use({ viewport: { width: 390, height: 844 }, colorScheme: theme });

    test('every illustration colour, as its token says, and the drawing is decoration', async ({
      page,
    }) => {
      await openIllustration(page);
      expect(await page.evaluate(() => document.documentElement.dataset['theme'])).toBe(theme);
      const read = await page.evaluate(() =>
        [...document.querySelectorAll<SVGElement>('[data-oyl-illo]')].map((shape) => ({
          token: shape.dataset['oylIllo'] ?? '',
          fill: getComputedStyle(shape).fill,
        })),
      );
      expect(read.map(({ token }) => token).sort()).toEqual([...ILLUSTRATION_TOKENS].sort());
      for (const { token, fill } of read) {
        expect(fill, `${token} in the ${theme} palette`).toBe(rgbOf(token as ColourToken, theme));
      }
      const drawing = page.locator('[data-oyl-illustration-drawing]');
      await expect(drawing).toHaveAttribute('aria-hidden', 'true');
      expect(await drawing.evaluate((svg) => svg.textContent?.trim() ?? '')).toBe('');
    });
  });
}

/*
 * #938 — the illustration kit, painted with its tokens, read off the pixels.
 *
 * Every part the kit exports is on `?illustration=specimens`
 * (`shell-harness.tsx` §KitSpecimens, from the kit's own exports). For each,
 * the page finds a point inside every painted region — a pixel whose
 * neighbours two pixels away on every side hit-test to the same shape, so no
 * edge and no antialiasing is read — and the spec reads that pixel off a
 * screenshot and requires the token the shape's paint names
 * (`illustration/paint.ts` §ILLUSTRATION_PAINTS), converted from `tokens.ts`
 * for the palette under test and never re-typed.
 *
 * The CONTROL is the same read with `data-theme` forced to the other palette
 * after the page loaded: it must fail for at least one part, which is what
 * proves the reads above were of pixels that follow the palette rather than of
 * a picture painted one way whatever the theme.
 */

/** A painted pixel the page found: which part, which paint, and where. */
interface PaintedPoint {
  readonly part: string;
  readonly className: string;
  readonly x: number;
  readonly y: number;
}

/** How far each side of a read pixel must still be the same shape. */
const KIT_READ_MARGIN = 2;

async function kitParts(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-oyl-illo-part]')].map(
      (box) => `${box.dataset['oylIlloPart'] ?? ''}#${box.dataset['oylIlloSpecimen'] ?? ''}`,
    ),
  );
}

/** One part's painted points, in viewport pixels, with the part scrolled into view. */
async function paintedPoints(
  page: Page,
  key: string,
  classNames: readonly string[],
): Promise<PaintedPoint[]> {
  const [part, specimen] = key.split('#');
  const box = page.locator(
    `[data-oyl-illo-part="${part ?? ''}"][data-oyl-illo-specimen="${specimen ?? ''}"]`,
  );
  return box.evaluate(
    (element, { key: name, classNames: paints, margin }) => {
      // The middle of the viewport, clear of the navigation bar at its foot,
      // which would otherwise cover a small part and hide every pixel of it.
      element.scrollIntoView({ block: 'center' });
      const svg = element.querySelector('svg');
      if (svg === null) throw new Error(`${name} drew no svg`);
      const paintOf = (shape: Element): string | undefined => {
        for (let at: Element | null = shape; at !== null && at !== svg; at = at.parentElement) {
          const found = paints.find((paint) => at?.classList.contains(paint));
          if (found !== undefined) return found;
        }
        return undefined;
      };
      const bounds = svg.getBoundingClientRect();
      const found = new Map<string, { x: number; y: number }>();
      const shapes = [...svg.querySelectorAll('path, circle, rect, line, ellipse, polygon')];
      for (const shape of shapes) {
        const paint = paintOf(shape);
        if (paint === undefined || found.has(paint)) continue;
        const area = shape.getBoundingClientRect();
        const left = Math.ceil(Math.max(area.left, bounds.left)) + margin;
        const right = Math.floor(Math.min(area.right, bounds.right)) - margin;
        const top = Math.ceil(Math.max(area.top, bounds.top)) + margin;
        const bottom = Math.floor(Math.min(area.bottom, bounds.bottom)) - margin;
        search: for (let y = top; y < bottom; y += 1) {
          for (let x = left; x < right; x += 1) {
            let inside = true;
            for (const dy of [-margin, 0, margin]) {
              for (const dx of [-margin, 0, margin]) {
                if (document.elementFromPoint(x + dx + 0.5, y + dy + 0.5) !== shape) {
                  inside = false;
                }
              }
            }
            if (inside) {
              found.set(paint, { x, y });
              break search;
            }
          }
        }
      }
      return [...found].map(([className, { x, y }]) => ({ part: name, className, x, y }));
    },
    { key, classNames, margin: KIT_READ_MARGIN },
  );
}

/** The painted pixel at each point, as `#rrggbb`, off one screenshot. */
async function pixelsAt(
  page: Page,
  points: readonly PaintedPoint[],
  path: string,
): Promise<string[]> {
  await page.screenshot({ path });
  const png = decodePng(path);
  return points.map(({ x, y }) => {
    const at = (y * png.width + x) * 4;
    return `#${[0, 1, 2]
      .map((channel) => (png.data[at + channel] ?? 0).toString(16).padStart(2, '0'))
      .join('')}`;
  });
}

const PAINT_TOKEN = new Map<string, ColourToken>(
  Object.values(ILLUSTRATION_PAINTS).map(({ className, token }) => [className, token]),
);
const PAINT_CLASSES = [...PAINT_TOKEN.keys()];

/** Every part's painted pixels against `theme`'s tokens: what matched, and what did not. */
async function readKit(
  page: Page,
  theme: Theme,
  path: (name: string) => string,
): Promise<{ readonly read: number; readonly wrong: string[]; readonly parts: string[] }> {
  const parts = await kitParts(page);
  const wrong: string[] = [];
  let read = 0;
  for (const key of parts) {
    const points = await paintedPoints(page, key, PAINT_CLASSES);
    // The part's own markup says which paints it uses; every one is read.
    const used = await page
      .locator(
        `[data-oyl-illo-part="${key.split('#')[0] ?? ''}"][data-oyl-illo-specimen="${key.split('#')[1] ?? ''}"] svg`,
      )
      .evaluate(
        (svg, classes) => classes.filter((paint) => svg.querySelector(`.${paint}`) !== null).sort(),
        PAINT_CLASSES,
      );
    expect(
      points.map(({ className }) => className).sort(),
      `${key}: no clear pixel found in a painted region`,
    ).toEqual(used);
    const pixels = await pixelsAt(page, points, path(`${key.replace('#', '-')}.png`));
    points.forEach((point, index) => {
      read += 1;
      const token = PAINT_TOKEN.get(point.className) as ColourToken;
      const expected = paletteColours(theme)[token];
      if (pixels[index] !== expected) {
        wrong.push(`${key} ${point.className}: ${pixels[index] ?? '?'}, not ${token} ${expected}`);
      }
    });
  }
  return { read, wrong, parts };
}

/**
 * Every part the kit exports, held to `illustration/index.ts` by the TYPE
 * checker rather than re-typed (#967's review): a `Record` over the module's
 * export names, so a part added there with no line here, or a line here naming
 * no part, is a compile error. ⚠️ The import is `import type` on purpose —
 * erased before Playwright's transform runs, so the spec loads none of the
 * client's React or `@onyourleft/domain` in Node.
 */
const ILLUSTRATION_PARTS = {
  Hills: true,
  ProfileShape: true,
  RiderSilhouette: true,
  RoadRibbon: true,
  SensorGlyph: true,
  Sky: true,
  WorkoutShape: true,
} as const satisfies Record<keyof typeof illustrationKit, true>;

for (const theme of THEMES) {
  test.describe(`#938 — the illustration kit is painted with its tokens (${theme})`, () => {
    test.use({ viewport: { width: 390, height: 844 }, colorScheme: theme });

    test('every part, every painted region, reads as its token', async ({ page }, info) => {
      await openIllustration(page);
      expect(await page.evaluate(() => document.documentElement.dataset['theme'])).toBe(theme);
      const { read, wrong, parts } = await readKit(page, theme, (name) => info.outputPath(name));
      // Every part the kit exports is on the page (the harness reads the
      // exports), four sensor glyphs among them.
      expect(new Set(parts.map((key) => key.split('#')[0]))).toEqual(
        new Set(Object.keys(ILLUSTRATION_PARTS)),
      );
      expect(read).toBeGreaterThanOrEqual(parts.length);
      expect(wrong).toEqual([]);
    });

    test('the control — with the other palette forced, the same read fails', async ({
      page,
    }, info) => {
      await openIllustration(page);
      const other: Theme = theme === 'light' ? 'dark' : 'light';
      await page.evaluate((forced) => {
        document.documentElement.dataset['theme'] = forced;
      }, other);
      expect(await page.evaluate(() => document.documentElement.dataset['theme'])).toBe(other);
      const { wrong } = await readKit(page, theme, (name) => info.outputPath(name));
      expect(
        wrong.length,
        'the kit reads the same in both palettes, so the case above measured nothing',
      ).toBeGreaterThan(0);
    });
  });
}

test.describe('#936 — the display step at 320×256', () => {
  test.use({ viewport: { width: 320, height: 256 } });

  test('is the display token at a heavier weight, and the page does not scroll sideways', async ({
    page,
  }) => {
    await openIllustration(page);
    // Measured in the face the step draws with (#991), never the system face
    // `font-display: swap` shows while the file is on its way.
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    const read = await page.locator('[data-oyl-display]').evaluate((heading) => {
      const style = getComputedStyle(heading);
      return {
        fontSize: Number.parseFloat(style.fontSize),
        fontWeight: Number(style.fontWeight),
        headingOverflow: heading.scrollWidth - heading.clientWidth,
        right: heading.getBoundingClientRect().right,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      };
    });
    // Chromium reports 39.0626px for 2.44140625rem: its layout unit is 1/64 px.
    expect(read.fontSize).toBeCloseTo(Number.parseFloat(FONT_SIZE_TOKENS.display) * 16, 2);
    expect(read.fontWeight).toBeGreaterThanOrEqual(700);
    expect(read.headingOverflow, 'the heading’s text runs past its own box').toBeLessThanOrEqual(0);
    expect(read.right).toBeLessThanOrEqual(read.clientWidth);
    expect(read.scrollWidth, 'the document scrolls sideways at 320 px').toBeLessThanOrEqual(
      read.clientWidth,
    );
  });

  test('the control — without the wrap, the heading’s long word runs off the page', async ({
    page,
  }) => {
    await openIllustration(page);
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    const overflow = await page.locator('[data-oyl-display]').evaluate((heading) => {
      heading.style.overflowWrap = 'normal';
      return heading.scrollWidth - heading.clientWidth;
    });
    expect(
      overflow,
      'the heading fits at 320 px without `overflow-wrap`, so the case above measured nothing',
    ).toBeGreaterThan(0);
  });
});

/*
 * #991, ADR 0043 D-4 — the display face is the bundled one, and it comes from
 * this app's own origin. Read from the network and from the engine's own font
 * set, on the #936 specimen load: every font the page requested is
 * same-origin, the 800 subset is among them, and the face the display step
 * names is the one that LOADED — not the system face behind it in the stack.
 *
 * The CONTROL is the same page with every `.woff2` request aborted: the face
 * must then fail to load, so a page that fell back to `system-ui` cannot pass
 * the case above. `privacy/stylesheet-origins.test.ts` is the static half.
 */
async function displayFace(page: Page): Promise<{
  readonly family: string;
  readonly status: string;
  readonly check: boolean;
}> {
  return page.evaluate(async () => {
    await document.fonts.ready;
    const heading = document.querySelector('[data-oyl-display]');
    if (heading === null) throw new Error('no display heading on the page');
    const style = getComputedStyle(heading);
    // `load` asks for the face the heading would draw with, and settles
    // whether it arrives or not.
    await document.fonts.load(`${style.fontWeight} ${style.fontSize} Barlow`).catch(() => []);
    const face = [...document.fonts].find(
      (candidate) =>
        candidate.family.replaceAll(/['"]/g, '') === 'Barlow' && candidate.weight === '800',
    );
    return {
      family: style.fontFamily,
      status: face?.status ?? 'absent',
      check: document.fonts.check(`800 ${style.fontSize} Barlow`),
    };
  });
}

test.describe('#991 — the display face is the bundled one, from this app’s own origin', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('loads Barlow 800 from the page’s origin, and requests no font from anywhere else', async ({
    page,
  }) => {
    const fonts: string[] = [];
    page.on('request', (request) => {
      if (request.resourceType() === 'font') fonts.push(request.url());
    });
    await openIllustration(page);
    const read = await displayFace(page);
    const origin = new URL(page.url()).origin;
    expect(read.family.startsWith('Barlow')).toBe(true);
    expect(read.status, 'the bundled face did not load').toBe('loaded');
    expect(read.check).toBe(true);
    expect(fonts.some((url) => /\/assets\/barlow-latin-800-[^/]+\.woff2$/.test(url))).toBe(true);
    expect(fonts.filter((url) => new URL(url).origin !== origin)).toEqual([]);
  });

  test('the control — with the font files refused, the face does not load', async ({ page }) => {
    await page.route('**/*.woff2', (route) => route.abort());
    await openIllustration(page);
    const read = await displayFace(page);
    expect(
      read.status,
      'the face loaded with its file refused, so the case above measured something else',
    ).not.toBe('loaded');
  });
});

/*
 * #2040, ADR 0063 D-5 — the third weight, 600, through the same pipeline and
 * from the same origin. No product rule asks for 600 yet (its first users are
 * the type-scale issues after #2041), so the case sets one line in the display
 * family at 600 on the specimen page, as a rule would, and reads what the
 * engine loaded for it. The control refuses the font files, as #991's does.
 */
async function semiBold(page: Page): Promise<{ readonly status: string; readonly check: boolean }> {
  return page.evaluate(async () => {
    const line = document.createElement('p');
    line.textContent = 'Label 0123456789';
    line.style.fontFamily = 'var(--oyl-font-family-display)';
    line.style.fontWeight = '600';
    document.body.append(line);
    await document.fonts.load('600 16px Barlow').catch(() => []);
    await document.fonts.ready;
    const face = [...document.fonts].find(
      (candidate) =>
        candidate.family.replaceAll(/['"]/g, '') === 'Barlow' && candidate.weight === '600',
    );
    return { status: face?.status ?? 'absent', check: document.fonts.check('600 16px Barlow') };
  });
}

test.describe('#2040 — Barlow 600 is the bundled one, from this app’s own origin', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('loads Barlow 600 from the page’s origin when a line asks for it', async ({ page }) => {
    const fonts: string[] = [];
    page.on('request', (request) => {
      if (request.resourceType() === 'font') fonts.push(request.url());
    });
    await openIllustration(page);
    const read = await semiBold(page);
    const origin = new URL(page.url()).origin;
    expect(read.status, 'Barlow 600 did not load').toBe('loaded');
    expect(read.check).toBe(true);
    expect(fonts.some((url) => /\/assets\/barlow-latin-600-[^/]+\.woff2$/.test(url))).toBe(true);
    expect(fonts.filter((url) => new URL(url).origin !== origin)).toEqual([]);
  });

  test('the control — with the font files refused, 600 does not load', async ({ page }) => {
    await page.route('**/*.woff2', (route) => route.abort());
    await openIllustration(page);
    expect((await semiBold(page)).status).not.toBe('loaded');
  });
});

test.describe('#936 — the menus’ motion collapses when it should', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the apparatus — with no preference, the specimen’s transition runs', async ({ page }) => {
    await openIllustration(page);
    expect((await motionOnArrival(page)).onSpecimen).toBeGreaterThanOrEqual(1);
  });

  test('under prefers-reduced-motion: reduce, nothing is running', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openIllustration(page);
    const motion = await motionOnArrival(page);
    // The specimen's transitions are created, collapsed — so the change was one.
    expect(
      motion.created,
      'the arrival started no transition, so this measured nothing',
    ).toBeGreaterThanOrEqual(1);
    expect(motion.visible).toBe(0);
  });

  test('the control — with the reduced-motion block deleted, the same page moves', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openIllustration(page, `${ILLUSTRATION_PAGE}&motion-rule-off=prefers-reduced-motion`);
    expect(
      await page.evaluate(() => document.documentElement.dataset['oylMotionRulesRemoved']),
      'the harness removed no prefers-reduced-motion block, so this is not the control',
    ).toBe('1');
    expect((await motionOnArrival(page)).onSpecimen).toBeGreaterThanOrEqual(1);
  });

  test('under update: slow, nothing is running', async ({ page }) => {
    await openIllustration(page, SLOW_UPDATE_PAGE);
    expect(
      await page.evaluate(() => document.documentElement.dataset['oylSlowUpdateForced']),
      'the harness applied no update: slow block, so this case would measure nothing',
    ).toBe('1');
    const motion = await motionOnArrival(page);
    expect(
      motion.created,
      'the arrival started no transition, so this measured nothing',
    ).toBeGreaterThanOrEqual(1);
    expect(motion.visible).toBe(0);
  });

  test('the control — with the update: slow block deleted, the same page moves', async ({
    page,
  }) => {
    await openIllustration(page, `${SLOW_UPDATE_PAGE}&motion-rule-off=update`);
    expect(
      await page.evaluate(() => document.documentElement.dataset['oylMotionRulesRemoved']),
      'the harness removed no update block, so this is not the control',
    ).toBe('1');
    expect((await motionOnArrival(page)).onSpecimen).toBeGreaterThanOrEqual(1);
  });
});

/**
 * #944 — the navigation's active indicator, read back from the engine: its
 * colours in both palettes, its motion, and forced colours.
 *
 * - **Contrast.** The pill is `accent` with its label in `accentInk`, on a
 *   bar and a rail of `surfaceOverlay`. Each computed colour is required to be
 *   that token, in each palette, and each pair to be declared in
 *   `tokens.ts` §CONTRAST_REQUIREMENTS at its threshold — text 4.5:1 for the
 *   label on the pill, 3:1 (SC 1.4.11) for the pill against the bar.
 *   `contrast.a11y.test.ts` then holds the declared ratios.
 * - **Motion.** A press on another destination moves the pill: its fill is a
 *   `transition-colors` on the short motion token and the icon's scale a
 *   `transform` on the same. Read the moment `aria-current` moves (a
 *   `MutationObserver`'s microtask, before the frame): with no preference the
 *   pill's OWN `background-color` transition runs for `--oyl-motion-short`
 *   and the icon's own `transform` transition for the same — each counted by
 *   its target and its property, so deleting either alone is red (#977's
 *   review: counting anything on the navigation let the icon's transition
 *   stand in for a deleted fill transition). Under
 *   `prefers-reduced-motion: reduce` both are still CREATED (so the case
 *   measured something) and nothing on the page lasts longer than 1 ms. The
 *   CONTROL is the same page with the reduced-motion block deleted through
 *   the CSSOM, under the same preference, and both must move.
 * - **Forced colours.** The fill is dropped by a forced palette, so the
 *   current pill is drawn as a 2 px border there, and the others have none.
 */
interface NavigationMotion {
  readonly moved: boolean;
  /** Transitions on the navigation the move created, collapsed or not. */
  readonly createdOnNav: number;
  /** Animations anywhere on the page lasting longer than 1 ms. */
  readonly visible: number;
  /** …of which on the navigation. */
  readonly visibleOnNav: number;
  /** The pill's own `background-color` transitions, created by the move. */
  readonly pillFill: readonly TransitionRead[];
  /** The icons' own `transform` transitions, created by the move. */
  readonly iconScale: readonly TransitionRead[];
  /** `--oyl-motion-short`, in ms, as the page resolves it. */
  readonly shortMs: number;
}

interface TransitionRead {
  readonly durationMs: number;
}

async function navigateAndReadMotion(page: Page): Promise<NavigationMotion> {
  return page.evaluate(async (visibleMs) => {
    const nav = document.querySelector('nav[aria-label="Primary"]');
    const ride = [
      ...document.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Primary"] a'),
    ].find((link) => (link.textContent ?? '').trim() === 'Ride');
    if (nav === null || ride === undefined) throw new Error('no Primary nav, or no Ride in it');
    if (ride.hasAttribute('aria-current')) throw new Error('Ride is already current');
    return new Promise<NavigationMotion>((resolve) => {
      const observer = new MutationObserver(() => {
        if (!ride.hasAttribute('aria-current')) return;
        observer.disconnect();
        // `getAnimations()` flushes style, so every transition this move
        // starts is in the list, however short.
        const animations = document.getAnimations();
        const onNav = animations.filter((animation) => {
          const target = (animation.effect as KeyframeEffect | null)?.target;
          return target instanceof Element && nav.contains(target);
        });
        const lasting = (animation: Animation): boolean => {
          const duration = animation.effect?.getComputedTiming().duration;
          return typeof duration === 'number' ? duration > visibleMs : true;
        };
        // Each transition by its own target and property: `CSSTransition`
        // carries the property it animates.
        const transitionsOf = (selector: string, property: string): TransitionRead[] =>
          onNav
            .filter((animation) => {
              const target = (animation.effect as KeyframeEffect | null)?.target;
              return (
                target instanceof Element &&
                target.matches(selector) &&
                (animation as CSSTransition).transitionProperty === property
              );
            })
            .map((animation) => {
              const duration = animation.effect?.getComputedTiming().duration;
              return { durationMs: typeof duration === 'number' ? duration : Number.NaN };
            });
        const short = getComputedStyle(document.documentElement)
          .getPropertyValue('--oyl-motion-short')
          .trim();
        const shortMs = short.endsWith('ms')
          ? Number.parseFloat(short)
          : short.endsWith('s')
            ? Number.parseFloat(short) * 1000
            : Number.NaN;
        resolve({
          moved: true,
          createdOnNav: onNav.length,
          visible: animations.filter(lasting).length,
          visibleOnNav: onNav.filter(lasting).length,
          pillFill: transitionsOf('.oyl-nav-indicator', 'background-color'),
          iconScale: transitionsOf('.oyl-nav-icon', 'transform'),
          shortMs,
        });
      });
      observer.observe(nav, { attributes: true, subtree: true, attributeFilter: ['aria-current'] });
      ride.click();
    });
  }, VISIBLE_MOTION_MS);
}

test.describe('#944 — the indicator moves, and only when motion is wanted', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('the apparatus — with no preference, the indicator’s transition runs', async ({ page }) => {
    await openShell(page);
    const motion = await navigateAndReadMotion(page);
    expect(motion.moved).toBe(true);
    expect(motion.shortMs, '--oyl-motion-short did not resolve to a duration').toBeGreaterThan(
      VISIBLE_MOTION_MS,
    );
    // The pill's fill and the icon's scale, each on its own: the move leaves
    // Home's pill and enters Ride's, and shrinks one icon and grows another.
    expect(
      motion.pillFill.length,
      'no background-color transition on a pill',
    ).toBeGreaterThanOrEqual(1);
    expect(motion.iconScale.length, 'no transform transition on an icon').toBeGreaterThanOrEqual(1);
    // #976: compared in milliseconds to a thousandth, not exactly, so the check
    // survives the motion token being written in seconds: then both sides are
    // floating-point arithmetic on a fraction, not one number read twice.
    for (const each of [...motion.pillFill, ...motion.iconScale]) {
      expect(each.durationMs).toBeCloseTo(motion.shortMs, 3);
    }
  });

  test('under prefers-reduced-motion: reduce, nothing is running after a navigation', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openShell(page);
    const motion = await navigateAndReadMotion(page);
    // Both transitions are still created — so this read saw the move…
    // ⚠️ …which says nothing about the SHIPPED transitions: the reduced-motion
    // block gives every element a 0.01 ms transition, and `transition-property`
    // starts as `all`, so these counts hold with the pill's or the icon's own
    // transition deleted (measured, #977). The apparatus above and the control
    // below are what hold those.
    expect(
      motion.pillFill.length,
      'the navigation started no background-color transition on a pill, so this measured nothing',
    ).toBeGreaterThanOrEqual(1);
    expect(
      motion.iconScale.length,
      'the navigation started no transform transition on an icon, so this measured nothing',
    ).toBeGreaterThanOrEqual(1);
    // …and none of them, nor anything else on the page, lasts long enough to see.
    expect(motion.visible, 'an animation a person could see ran on a navigation').toBe(0);
    // ⚠️ What holds the criterion is the instant read above, guarded by the
    // two "created" counts and by the control below. This poll is a SETTLE
    // check and no evidence: a 120 ms transition also finishes inside its
    // timeout, so it passes with or without the reduced-motion block.
    await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0);
  });

  test('the control — with the reduced-motion block deleted, the same navigation moves', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/shell.html?motion-rule-off=prefers-reduced-motion');
    await page.waitForSelector('html[data-oyl-shell-ready]');
    expect(
      await page.evaluate(() => document.documentElement.dataset['oylMotionRulesRemoved']),
      'the harness removed no prefers-reduced-motion block, so this is not the control',
    ).not.toBe('0');
    const motion = await navigateAndReadMotion(page);
    const lasting = (each: TransitionRead): boolean => each.durationMs > VISIBLE_MOTION_MS;
    expect(motion.pillFill.filter(lasting).length).toBeGreaterThanOrEqual(1);
    expect(motion.iconScale.filter(lasting).length).toBeGreaterThanOrEqual(1);
  });
});

for (const theme of THEMES) {
  for (const viewport of [
    { name: 'the bar, 375×667', width: 375, height: 667 },
    { name: 'the rail, 1280×800', width: 1280, height: 800 },
  ] as const) {
    test.describe(`#944 — the indicator's colours in ${viewport.name} (${theme})`, () => {
      test.use({
        viewport: { width: viewport.width, height: viewport.height },
        colorScheme: theme,
      });

      test('are the tokens, and each pair is declared at its threshold', async ({ page }) => {
        await openShell(page);
        const read = await page.evaluate(() => {
          const nav = document.querySelector('nav[aria-label="Primary"]');
          const current = document.querySelector('nav[aria-label="Primary"] a[aria-current]');
          const indicator = current?.querySelector('.oyl-nav-indicator');
          const label = current?.querySelector('.oyl-nav-label');
          const icon = current?.querySelector('svg');
          if (nav === null || indicator == null || label == null || icon == null) return undefined;
          return {
            theme: document.documentElement.dataset['theme'],
            bar: getComputedStyle(nav).backgroundColor,
            pill: getComputedStyle(indicator).backgroundColor,
            label: getComputedStyle(label).color,
            icon: getComputedStyle(icon).color,
          };
        });
        expect(read, 'no current destination with an indicator, a label and an icon').toBeDefined();
        expect(read?.theme, 'the page is not in the palette this case is about').toBe(theme);
        expect(read?.bar).toBe(rgbOf('surfaceOverlay', theme));
        expect(read?.pill).toBe(rgbOf('accent', theme));
        expect(read?.label).toBe(rgbOf('accentInk', theme));
        expect(read?.icon).toBe(rgbOf('accentInk', theme));

        const declared = (
          foreground: ColourToken,
          background: ColourToken,
          minimum: number,
        ): boolean =>
          CONTRAST_REQUIREMENTS.some(
            (pair) =>
              pair.foreground === foreground &&
              pair.background === background &&
              pair.minimum === minimum &&
              pair.where.includes('#944'),
          );
        expect(declared('accentInk', 'accent', AA_TEXT)).toBe(true);
        expect(declared('accent', 'surfaceOverlay', AA_LARGE_TEXT_OR_NON_TEXT)).toBe(true);
        const colours = paletteColours(theme);
        expect(contrastRatio(colours.accentInk, colours.accent)).toBeGreaterThanOrEqual(AA_TEXT);
        expect(contrastRatio(colours.accent, colours.surfaceOverlay)).toBeGreaterThanOrEqual(
          AA_LARGE_TEXT_OR_NON_TEXT,
        );
      });
    });
  }
}

test.describe('#944 — under forced colours the current destination keeps a shape', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  async function borders(
    page: Page,
  ): Promise<readonly { current: boolean; style: string; width: string; height: number }[]> {
    return page.evaluate(() =>
      [...document.querySelectorAll('nav[aria-label="Primary"] a')].map((link) => {
        const indicator = link.querySelector('.oyl-nav-indicator');
        if (indicator === null) throw new Error('a destination has no indicator');
        const style = getComputedStyle(indicator);
        return {
          current: link.hasAttribute('aria-current'),
          style: style.borderTopStyle,
          width: style.borderTopWidth,
          height: indicator.getBoundingClientRect().height,
        };
      }),
    );
  }

  test('a 2 px border on the current pill and on no other, and the pill no taller', async ({
    page,
  }) => {
    await openShell(page);
    const plain = await borders(page);
    // The apparatus: with no forced palette there is no border at all, so the
    // border below is the forced-colours block's and nothing else's.
    expect(plain.every((each) => each.style === 'none')).toBe(true);

    await page.emulateMedia({ forcedColors: 'active' });
    const forced = await borders(page);
    expect(
      await page.evaluate(() => matchMedia('(forced-colors: active)').matches),
      'the engine is not in forced colours, so this measured nothing',
    ).toBe(true);
    const current = forced.filter((each) => each.current);
    expect(current).toHaveLength(1);
    expect(current[0]?.style).toBe('solid');
    expect(current[0]?.width).toBe('2px');
    for (const other of forced.filter((each) => !each.current)) {
      expect(other.style).toBe('none');
    }
    // The padding took the border back: the pill is the height it was.
    expect(current[0]?.height).toBeCloseTo(plain.find((each) => each.current)?.height ?? 0, 1);
  });

  test('the current icon grows by 1.15 under forced colours, inside the padding, where it is 1.2 otherwise — #976', async ({
    page,
  }) => {
    // #977's review: 1.2 grows a 24 px icon 2.4 px each way, which under the
    // forced-colours border reaches 0.4 px into it; 1.15 grows it 1.8 px,
    // inside the 2 px of padding. Read as the engine resolves the transform,
    // once the icon's own transition has run.
    const iconScale = (): Promise<number> =>
      page.evaluate(() => {
        const icon = document.querySelector(
          'nav[aria-label="Primary"] a[aria-current] .oyl-nav-icon',
        );
        if (icon === null) throw new Error('the current destination has no icon');
        return new DOMMatrixReadOnly(getComputedStyle(icon).transform).a;
      });
    await openShell(page);
    // The control: with no forced palette, the larger-icon cue's own 1.2.
    await expect.poll(iconScale).toBeCloseTo(1.2, 3);
    await page.emulateMedia({ forcedColors: 'active' });
    expect(
      await page.evaluate(() => matchMedia('(forced-colors: active)').matches),
      'the engine is not in forced colours, so this measured nothing',
    ).toBe(true);
    await expect.poll(iconScale).toBeCloseTo(1.15, 3);
  });
});

/**
 * #2056 — the header's one-press mute, in a real engine.
 *
 * ## What is measured
 *
 * - **Its target**, at a landscape tablet and an upright phone: 44 px in both
 *   axes, and the topmost thing at its own centre. Below the rail breakpoint
 *   the wordmark is folded away (#671) and the mute is drawn at the end of
 *   the page title's line (`theme.css` anchors it to the `h1`), so there the
 *   header stays 0 px tall.
 * - **What it does to the sound**, read from the PAGE'S OWN AUDIO GRAPH: a
 *   probe installed before the app loads ({@link AUDIO_GRAPH_PROBE}) records
 *   every gain the platform's `AudioContext` makes and where each is
 *   connected, and reads the master — the one gain on the destination — from
 *   the node itself. The press is a real one, the context is Chromium's, and
 *   the graph is the one `game/web-audio.ts` builds; nothing here asks the
 *   button what it did.
 *
 * ⚠️ **The control** is a button that only flips its own state: the PR that
 * added this ran the spec with `HeaderMute.tsx`'s write and `applyMix` call
 * deleted, and the master read 1 after the press. A press is what builds the
 * graph (a context is made only inside a gesture), so the spec first turns the
 * menus' sounds on in storage and presses the skip link with the keyboard —
 * a press on a control that navigates nowhere, which sounds a *select*.
 *
 * ## What this does NOT prove
 *
 * That anything is heard. Headless Chromium has no speaker to listen to; the
 * level the master is set to is the claim, and a person with headphones is the
 * check (`docs/validation/0003-screen-reader-and-assistive-technology.md`
 * Part I).
 */
const AUDIO_GRAPH_PROBE = `(() => {
  localStorage.setItem('oyl.menuSounds.v1', JSON.stringify({ enabled: true, volume: 0.5 }));
  const edges = new WeakMap();
  const gains = [];
  const createGain = BaseAudioContext.prototype.createGain;
  BaseAudioContext.prototype.createGain = function (...args) {
    const node = createGain.apply(this, args);
    gains.push(node);
    return node;
  };
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...rest) {
    const list = edges.get(this) ?? [];
    list.push(to);
    edges.set(this, list);
    return connect.call(this, to, ...rest);
  };
  const sources = [];
  const createSource = AudioContext.prototype.createMediaElementSource;
  AudioContext.prototype.createMediaElementSource = function (...args) {
    const node = createSource.apply(this, args);
    sources.push(node);
    return node;
  };
  window.__oylMusicBus = () => {
    const bus = (edges.get(sources[0]) ?? [])[0];
    return bus === undefined ? null : bus.gain.value;
  };
  window.__oylMaster = () => {
    const master = gains.filter((node) => (edges.get(node) ?? []).includes(node.context.destination));
    if (master.length !== 1) return { masters: master.length, gain: null, state: null };
    return { masters: 1, gain: master[0].gain.value, state: master[0].context.state };
  };
})();`;

interface MasterReading {
  readonly masters: number;
  readonly gain: number | null;
  readonly state: string | null;
}

async function readMaster(page: Page): Promise<MasterReading> {
  return page.evaluate(() =>
    (window as unknown as { __oylMaster: () => MasterReading }).__oylMaster(),
  );
}

/** A press that builds the graph: the skip link, by keyboard, which sounds a *select*. */
async function pressSomethingElse(page: Page): Promise<void> {
  await page.keyboard.press('Tab');
  await expect(page.locator('.oyl-skip-link')).toBeFocused();
  await page.keyboard.press('Enter');
}

/**
 * The viewports the mute is measured at, and why: the owner's tablet, where it
 * is in the header's row, and two phones, where the header is zero tall and
 * the mute is drawn at the end of the title's first line (`theme.css`
 * §"#2056"). 390×844 is where a header row of its own pushed Ride details'
 * first control under the bar on CI; 320×256 is SC 1.4.10's viewport.
 */
const MUTE_VIEWPORTS = [
  { name: 'tablet 1280×800', width: 1280, height: 800 },
  { name: 'phone 412×915', width: 412, height: 915 },
  { name: 'phone 390×844', width: 390, height: 844 },
  { name: '320×256', width: 320, height: 256 },
] as const;

/** What the mute's box is, and what it is drawn over, on the page as it is now. */
interface MuteReading {
  readonly width: number;
  readonly height: number;
  readonly onTop: boolean;
  /** What is drawn at the mute's centre when it is not the mute — the failure's diagnostic. */
  readonly coveredBy: string;
  readonly header: number;
  /** How far the title's text runs into the mute, in px; 0 or less is clear. */
  readonly intoTitle: number;
  /** How far the mute runs into the screen's ⓘ where there is one; 0 or less is clear. */
  readonly intoHelp: number;
}

async function readMute(page: Page): Promise<MuteReading> {
  return page.evaluate(() => {
    const mute = document.querySelector('.oyl-header__mute');
    const h1 = document.querySelector('.oyl-main > .oyl-view-head > h1');
    if (mute === null || h1 === null) throw new Error('no mute, or no title');
    const box = mute.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    const overlap = (other: DOMRect): number =>
      other.bottom <= box.top || other.top >= box.bottom || other.width === 0
        ? Number.NEGATIVE_INFINITY
        : Math.min(other.right, box.right) - Math.max(other.left, box.left);
    // Since #2065 the line under the title shares its row where it fits, so
    // its words are measured with the title's.
    const line = document.querySelector('.oyl-main > .oyl-view-head > h1 + p');
    const words = [h1, ...(line === null ? [] : [line])].flatMap((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return [...range.getClientRects()].map(overlap);
    });
    const help = document.querySelector('.oyl-help > summary')?.getBoundingClientRect();
    return {
      width: box.width,
      height: box.height,
      onTop: hit !== null && mute.contains(hit),
      coveredBy:
        hit === null
          ? `nothing at (${box.x.toFixed(0)}, ${box.y.toFixed(0)})`
          : `${hit.tagName.toLowerCase()}.${[...hit.classList].join('.')}`,
      header: document.querySelector('.oyl-header')?.getBoundingClientRect().height ?? Number.NaN,
      intoTitle: Math.max(Number.NEGATIVE_INFINITY, ...words),
      intoHelp: help === undefined ? Number.NEGATIVE_INFINITY : overlap(help),
    };
  });
}

test.describe('#2056 — the header mute', () => {
  for (const viewport of MUTE_VIEWPORTS) {
    test(`is a 44 px target, on top, clear of the title, on every menu route at ${viewport.name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await openShell(page);
      const menu = ALL_ROUTES.filter((route) => !isRideRoute(route.id));
      const lines: string[] = [];
      for (const route of menu) {
        await page.evaluate((hash) => {
          window.location.hash = hash;
        }, hrefFor(route));
        await expect(page.locator('.oyl-main > .oyl-view-head > h1')).toHaveText(route.title);
        // At the top of the page, where a rider arriving there sees the title:
        // below the rail breakpoint the mute scrolls with it, as the header does.
        await page.evaluate(() => {
          window.scrollTo(0, 0);
        });
        // Since #2054 a navigation between menu routes is a view transition,
        // and while it runs every point on the page hits the transition's
        // pseudo-elements on `html` — so the mute is read once it has ended.
        await expect
          .poll(() =>
            page.evaluate(
              () =>
                document
                  .getAnimations()
                  .filter((animation) =>
                    (animation.effect as KeyframeEffect | null)?.pseudoElement?.startsWith(
                      '::view-transition',
                    ),
                  ).length,
            ),
          )
          .toBe(0);
        await settled(page);
        const mute = page.getByRole('banner').getByRole('button', { name: 'Mute all sound' });
        await expect(mute).toHaveCount(1);
        const read = await readMute(page);
        lines.push(
          `${route.id}: ${read.width.toFixed(1)}×${read.height.toFixed(1)}, header ` +
            `${read.header.toFixed(1)}, into title ${read.intoTitle.toFixed(1)}, into ⓘ ` +
            `${read.intoHelp.toFixed(1)}`,
        );
        expect(read.width, route.id).toBeGreaterThanOrEqual(44);
        expect(read.height, route.id).toBeGreaterThanOrEqual(44);
        expect(read.onTop, `${route.id}: the mute is covered by ${read.coveredBy}`).toBe(true);
        expect(read.intoTitle, `${route.id}: the title runs under the mute`).toBeLessThanOrEqual(0);
        expect(read.intoHelp, `${route.id}: the mute covers the screen’s ⓘ`).toBeLessThanOrEqual(0);
        if (viewport.width < 600) {
          expect(read.header, `${route.id}: the phone’s header grew a row`).toBe(0);
        }
      }
      console.log(`#2056 ${viewport.name}\n  ${lines.join('\n  ')}`);
    });
  }

  test('silences the master on the page’s own audio graph, and keeps it across a reload', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(AUDIO_GRAPH_PROBE);
    await page.goto('/shell.html?sounds=on');
    await page.waitForSelector('html[data-oyl-shell-ready]');
    const mute = page.getByRole('banner').getByRole('button', { name: 'Mute all sound' });
    await expect(mute).toHaveAttribute('aria-pressed', 'false');

    await pressSomethingElse(page);
    await expect.poll(async () => (await readMaster(page)).gain).toBe(1);
    expect((await readMaster(page)).state).toBe('running');

    await mute.click();
    await expect(mute).toHaveAttribute('aria-pressed', 'true');
    // The master glides to 0 (a time constant of 20 ms), so it is polled.
    await expect.poll(async () => (await readMaster(page)).gain ?? 1).toBeLessThan(0.001);

    await page.reload();
    await page.waitForSelector('html[data-oyl-shell-ready]');
    await expect(mute).toHaveAttribute('aria-pressed', 'true');
    // A fresh graph, built at the next press from what was kept.
    expect((await readMaster(page)).masters).toBe(0);
    await pressSomethingElse(page);
    await expect.poll(async () => (await readMaster(page)).masters).toBe(1);
    expect((await readMaster(page)).gain).toBe(0);
  });
});

/**
 * #2058 — the menus' music, in a real engine.
 *
 * The page is the real `AppShell` with the real player (`shell/menu-music.ts`)
 * over the shared output, and a loop the harness makes (`?music=fixture`: a
 * second of tone as a WAV, because #2057's loop is not committed yet). The
 * music bus is read from the page's own graph — the gain the element's
 * `MediaElementAudioSourceNode` is connected to, recorded by
 * {@link AUDIO_GRAPH_PROBE} — and "playing" from the element itself, its
 * `paused` and a `currentTime` that moves.
 *
 * The rules that need a ride controller, a hidden page or a stored mute are
 * `src/shell/menu-music.test.tsx`'s, over the same graph code.
 */
interface MusicReading {
  readonly elements: number;
  readonly playing: boolean;
  readonly time: number;
  readonly bus: number | null;
}

async function readMusic(page: Page): Promise<MusicReading> {
  return page.evaluate(() => {
    const seen = window as unknown as {
      __oylMusicElements: HTMLMediaElement[];
      __oylMusicBus: () => number | null;
    };
    const [element] = seen.__oylMusicElements;
    return {
      elements: seen.__oylMusicElements.length,
      playing: element !== undefined && !element.paused,
      time: element?.currentTime ?? 0,
      bus: seen.__oylMusicBus(),
    };
  });
}

test.describe('#2058 — the menus’ music, in a real engine', () => {
  test('nothing before a press; then the loop plays through the music bus, and stops on each ride route and Settings', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(AUDIO_GRAPH_PROBE);
    await page.goto('/shell.html?music=fixture');
    await page.waitForSelector('html[data-oyl-shell-ready]');
    expect(await readMusic(page), 'something was made or played before a press').toEqual({
      elements: 0,
      playing: false,
      time: 0,
      bus: null,
    });

    await pressSomethingElse(page);
    await expect.poll(async () => (await readMusic(page)).playing).toBe(true);
    // The default level, 0.5, reached by a ramp rather than set.
    await expect.poll(async () => (await readMusic(page)).bus ?? 0).toBeGreaterThan(0.49);
    // "Moves", not "grows": the loop is one second, so its `currentTime`
    // wraps to 0 at each pass and never exceeds the loop's length. #2484:
    // `started` read as exactly 1, at the end of a pass, and no later reading
    // could be greater than it. Nothing in the player seeks, so a time that
    // differs from `started` is a time the element played on to.
    const started = (await readMusic(page)).time;
    await expect.poll(async () => (await readMusic(page)).time).not.toBe(started);

    // #4013: Home only, so Settings, a menu route, is silent as a ride route is.
    for (const ride of ['#/ride', '#/game', '#/settings']) {
      await page.evaluate((hash) => {
        window.location.hash = hash;
      }, ride);
      await expect.poll(async () => (await readMusic(page)).bus ?? 1, ride).toBeLessThan(0.01);
      await expect.poll(async () => (await readMusic(page)).playing, ride).toBe(false);

      await page.evaluate(() => {
        window.location.hash = '#/';
      });
      await expect
        .poll(async () => (await readMusic(page)).playing, `back from ${ride}`)
        .toBe(true);
      await expect.poll(async () => (await readMusic(page)).bus ?? 0).toBeGreaterThan(0.49);
    }
    expect((await readMusic(page)).elements, 'one element for the visit').toBe(1);
  });
});

/**
 * #2253 through the harness's composition, which is `main.tsx`'s: the one
 * `OtherPlayer` the header shows (`?own-player=heard`) is also the menus'
 * music's `riderPlayer`. Heard playing, a press makes no loop at all — the
 * same press that starts it in the case above.
 */
test.describe('#2253 — the menus’ music yields to the rider’s own player, in a real engine', () => {
  test('with the rider’s player heard playing, a press starts nothing', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.addInitScript(AUDIO_GRAPH_PROBE);
    await page.goto('/shell.html?music=fixture&own-player=heard');
    await page.waitForSelector('html[data-oyl-shell-ready]');
    // The header heard it playing: its play/pause offers to pause.
    await expect(page.getByRole('button', { name: PAUSE_MUSIC_NAME })).toBeVisible();

    await pressSomethingElse(page);
    // The press's handler has run once focus has left the skip link.
    await expect(page.locator('.oyl-skip-link')).not.toBeFocused();
    expect(await readMusic(page), 'the loop started over the rider’s own player').toEqual({
      elements: 0,
      playing: false,
      time: 0,
      bus: null,
    });
  });
});

/**
 * The way back from a game's course picker — the owner's ruling of
 * 2026-11-06 on #2292: a visible Back link to Games on both pickers, at every
 * size including a phone's, and a 44×44 target (SC 2.5.5, as
 * {@link TOUCH_TARGET_PIXELS} above). The shell harness hands the pickers no
 * routes, so each is its empty state, and the link must be there all the same.
 * ⚠️ Measured as Chromium lays it out: a text link's box is its line, about
 * 25 px, so without `theme.css` §`.oyl-game-courses__back`'s floor this is red.
 */
for (const viewport of VIEWPORTS) {
  test.describe(`${viewport.name} — Back to Games on the course pickers`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('each picker has a visible Back link to Games, a 44×44 target, that goes there', async ({
      page,
    }) => {
      await page.goto('/shell.html');
      await page.waitForSelector('html[data-oyl-shell-ready]');
      for (const hash of ['#/games/delivery', '#/games/lap-race']) {
        await page.evaluate((to) => {
          window.location.hash = to;
        }, hash);
        const back = page.getByRole('link', { name: 'Back to Games', exact: true });
        await expect(back, `${hash}: no Back to Games link`).toBeVisible();
        const box = await back.boundingBox();
        expect(box, `${hash}: the link has no box`).not.toBeNull();
        expect(
          box?.height ?? 0,
          `${hash}: Back to Games is ${String(box?.height)} px tall, under the 44 px target`,
        ).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
        expect(
          box?.width ?? 0,
          `${hash}: Back to Games is ${String(box?.width)} px wide`,
        ).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
        await back.click();
        await expect(page.locator('h1')).toHaveText('Games');
      }
    });
  });
}

/**
 * #4011 — a page opens at its top, and the app's own focus move draws no ring.
 *
 * The pre-beta walkthrough at 390×844 found every page opened about 53 px
 * down: `AppShell`'s route-change effect focused `main`, and a bare `focus()`
 * scrolls its target into view, which put the section row (Ride | Trainer game
 * | Workouts; Activities | Analysis | Segments) and part of the header above
 * the screen on arrival. And where Chromium decides a scripted focus is
 * `:focus-visible` — on a page nobody has pressed yet, or after a key — the
 * whole of `main` wore the focus ring.
 *
 * Every page in a group with a section row is reached the way a rider reaches
 * it, by a press on its link in that row, and read: no scroller between the
 * document and `main` has moved, and focus did land on `main` (the control —
 * a focus that never moved scrolls nothing and would pass the first half).
 */
const PHONE_4011 = { width: 390, height: 844 } as const;

/** The groups with a section row in the shell harness, each with its pages. */
const TABBED_GROUPS = NAV_GROUPS.map((group) => ({
  group,
  pages: routesInGroup(group.id),
})).filter(({ pages }) => pages.length >= 2);

/** Every scroll offset between `main` and the document, and where focus is. */
async function arrival(page: Page): Promise<{
  readonly scrolled: readonly string[];
  readonly focusedMain: boolean;
  readonly mainRingVisible: boolean;
  readonly mainFocusVisible: boolean;
}> {
  return page.evaluate(() => {
    const main = document.querySelector('.oyl-main');
    if (!(main instanceof HTMLElement)) throw new Error('no .oyl-main');
    const scrolled: string[] = [];
    const root = document.scrollingElement;
    if (root !== null && (root.scrollTop !== 0 || window.scrollY !== 0)) {
      scrolled.push(`the document, scrollTop ${String(root.scrollTop)}`);
    }
    for (let at = main.parentElement; at !== null; at = at.parentElement) {
      if (at !== root && at.scrollTop !== 0) {
        scrolled.push(
          `<${at.tagName.toLowerCase()} class="${at.className}">, scrollTop ${String(at.scrollTop)}`,
        );
      }
    }
    const style = getComputedStyle(main);
    return {
      scrolled,
      focusedMain: document.activeElement === main,
      mainRingVisible: style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) > 0,
      mainFocusVisible: main.matches(':focus-visible'),
    };
  });
}

test.describe('#4011 — 390×844: a page opens at its top, with no ring round main', () => {
  test.use({ viewport: PHONE_4011 });

  test('there are tabbed pages to walk, or the walk below measures nothing', () => {
    // The control for the walk: a filter that matched no group would leave
    // every case below unwritten and this file green.
    expect(TABBED_GROUPS.map(({ group }) => group.id)).toEqual(
      expect.arrayContaining(['ride', 'history']),
    );
  });

  for (const { group, pages } of TABBED_GROUPS) {
    test(`${group.label}: each page in the section row opens with nothing scrolled`, async ({
      page,
    }) => {
      const [first] = pages;
      if (first === undefined) throw new Error(`${group.label} has no pages`);
      await page.goto(`/shell.html${hrefFor(first)}`);
      await page.waitForSelector('html[data-oyl-shell-ready]');
      const row = page.getByRole('navigation', { name: `${group.label} pages` });
      await expect(row, `${group.label} draws no section row`).toBeVisible();
      // Round the row and back to the first page, so every page is arrived at
      // by a press, the first one included.
      for (const target of [...pages.slice(1), first]) {
        await row.getByRole('link', { name: target.navLabel, exact: true }).click();
        await expect(page.locator('h1')).toHaveText(target.title);
        await settled(page);
        const read = await arrival(page);
        expect(read.focusedMain, `${target.title}: focus did not move to <main>`).toBe(true);
        expect(
          read.scrolled,
          `${target.title}: opened scrolled, the section row and header partly off the screen`,
        ).toEqual([]);
      }
    });
  }

  test('a focus move nobody pressed for draws no ring round the whole page', async ({ page }) => {
    // A direct load, then the route moved by the page itself: no press, no
    // key — the state the walkthrough found the page-wide ring in.
    await page.goto(`/shell.html${hrefFor(routeById('activities'))}`);
    await page.waitForSelector('html[data-oyl-shell-ready]');
    await page.evaluate(
      (to) => {
        window.location.hash = to;
      },
      hrefFor(routeById('analysis')),
    );
    await expect(page.locator('h1')).toHaveText(routeById('analysis').title);
    await settled(page);
    const read = await arrival(page);
    expect(read.focusedMain, 'focus did not move to <main>').toBe(true);
    expect(read.mainRingVisible, '<main> wears a focus ring round the whole page').toBe(false);
    expect(read.scrolled).toEqual([]);
  });

  test('after a key, main draws no ring and a link reached by Tab still does', async ({ page }) => {
    await page.goto(`/shell.html${hrefFor(routeById('activities'))}`);
    await page.waitForSelector('html[data-oyl-shell-ready]');
    const row = page.getByRole('navigation', { name: 'History pages' });
    const link = row.getByRole('link', { name: routeById('analysis').navLabel, exact: true });
    await link.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(link).toBeFocused();
    // Keyboard rings elsewhere unchanged: the link Tab reached draws one.
    const linkRing = await link.evaluate((element) => {
      const style = getComputedStyle(element);
      return { style: style.outlineStyle, width: style.outlineWidth };
    });
    expect(linkRing).toEqual({ style: 'solid', width: '3px' });
    await page.keyboard.press('Enter');
    await expect(page.locator('h1')).toHaveText(routeById('analysis').title);
    await settled(page);
    const read = await arrival(page);
    expect(read.focusedMain, 'focus did not move to <main>').toBe(true);
    // The control: after a key Chromium does treat the scripted focus as
    // keyboard focus, so a ring rule for `main` would show here.
    expect(read.mainFocusVisible, 'main is not :focus-visible, so this reads no ring rule').toBe(
      true,
    );
    expect(read.mainRingVisible, '<main> wears a focus ring round the whole page').toBe(false);
    expect(read.scrolled).toEqual([]);
  });
});
