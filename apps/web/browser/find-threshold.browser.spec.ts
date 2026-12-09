// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Find your threshold, laid out — #3683.
 *
 * The real shell in `reflow.html` over the populated fixture, at the sizes
 * the issue names: the tablet at 1280 × 800, a phone at 390 × 844, and the
 * tablet with its text at 200 %. (320 CSS px at 100 % is the reflow walk's,
 * `reflow.browser.spec.ts`. 320 × 256 with 200 % text — in effect a 160 px
 * screen — is not a size the issue or SC 1.4.10 asks for, and on the CI
 * runner's fonts the page scrolled 19 px sideways there, run 47355824133.) On each, the three questions are answered by
 * pressing the answers a rider would press, and then:
 *
 * - every answer's row and every button on the screen is at least 48 × 48
 *   CSS px (`theme.css` §"Find your threshold");
 * - the suggestion's primary is inside the viewport's width, so it is
 *   reachable without a sideways scroll, and the document does not scroll
 *   sideways at all;
 * - the screen has at most one primary, before the answers and after.
 *
 * #3684 adds the *Before you start* step at the same sizes: one primary, it
 * and *Back to the questions* at least 48 × 48, no sideways scroll; and, once,
 * the whole way: the questions, the step, its primary, and the Ride screen
 * offering the ramp at the starting point the step said.
 *
 * jsdom performs no layout, so none of this can be a Vitest test.
 */

import { expect, test, type Page } from '@playwright/test';

import { PRIMARY_BUTTON_SELECTOR } from '../src/a11y/button-hierarchy';
import { FIND_THRESHOLD_ROUTE, hrefFor } from '../src/shell/routes';

const TARGET = 48;

const SIZES = [
  { name: '1280 × 800', width: 1280, height: 800, text: 1 },
  { name: '390 × 844', width: 390, height: 844, text: 1 },
  { name: '1280 × 800 at 200 % text', width: 1280, height: 800, text: 2 },
] as const;

async function open(page: Page, size: (typeof SIZES)[number]): Promise<void> {
  await page.setViewportSize({ width: size.width, height: size.height });
  const response = await page.goto('/reflow.html?data=populated');
  expect(response?.status(), 'reflow.html did not load').toBe(200);
  await page.waitForFunction(() => window.__oylReflow?.ready === true);
  if (size.text === 2) {
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  }
  const seen = await page.evaluate(
    async (target) => window.__oylReflow?.visit(target),
    hrefFor(FIND_THRESHOLD_ROUTE),
  );
  expect(seen?.routeId, 'find-threshold did not render').toBe('find-threshold');
}

/** The boxes of every answer row and every button in `main`. */
async function targets(page: Page) {
  return page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '.oyl-main label:has(> input[type="radio"]), .oyl-main .oyl-button',
      ),
    ].map((each) => {
      const box = each.getBoundingClientRect();
      return { text: each.textContent ?? '', width: box.width, height: box.height };
    }),
  );
}

/**
 * Press an answer. A click, not `check()`: the answer is a navigation, and
 * the radio is checked when the screen draws the new address, not before.
 */
async function answer(page: Page, name: string): Promise<void> {
  const radio = page.getByRole('radio', { name, exact: true });
  await radio.click();
  await expect(radio).toBeChecked();
}

async function primaries(page: Page): Promise<number> {
  return page.locator(`.oyl-main ${PRIMARY_BUTTON_SELECTOR}`).count();
}

async function sidewaysScroll(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

for (const size of SIZES) {
  test(`Find your threshold at ${size.name}: 48 px answers, one primary, no sideways scroll`, async ({
    page,
  }) => {
    await open(page, size);
    expect(await primaries(page), 'a primary before any answer').toBeLessThanOrEqual(1);

    await answer(page, 'Most weeks');
    await answer(page, 'Yes, and I paced it well');
    expect(await primaries(page), 'a primary before the third answer').toBeLessThanOrEqual(1);
    await answer(page, 'An hour or more');
    await expect(page.locator('[data-oyl-suggestion]')).toBeVisible();
    expect(page.url()).toContain('riding=most-weeks&paced=well&time=hour');

    const boxes = await targets(page);
    // Nine answers, and at least the suggestion's primary.
    expect(boxes.length, 'not every answer and button was found').toBeGreaterThanOrEqual(10);
    for (const box of boxes) {
      expect(box.height, `“${box.text}” is under ${String(TARGET)} px high`).toBeGreaterThanOrEqual(
        TARGET,
      );
      expect(box.width, `“${box.text}” is under ${String(TARGET)} px wide`).toBeGreaterThanOrEqual(
        TARGET,
      );
    }

    expect(await primaries(page), 'more than one primary').toBe(1);
    const primary = page.locator(`.oyl-main ${PRIMARY_BUTTON_SELECTOR}`);
    await primary.scrollIntoViewIfNeeded();
    const box = await primary.boundingBox();
    expect(box, 'the primary has no box').not.toBeNull();
    expect((box?.x ?? -1) >= 0, 'the primary starts left of the viewport').toBe(true);
    expect(
      (box?.x ?? 0) + (box?.width ?? 0),
      'the primary runs past the viewport’s right edge',
    ).toBeLessThanOrEqual(size.width);
    expect(await sidewaysScroll(page), 'the page scrolls sideways').toBeLessThanOrEqual(0);
  });

  test(`Before you start at ${size.name}: a 48 px primary, one primary, no sideways scroll — #3684`, async ({
    page,
  }) => {
    await open(page, size);
    await answer(page, 'Now and then');
    await answer(page, 'No');
    await answer(page, 'About half an hour');
    await page.getByRole('link', { name: 'Next: before you start' }).click();
    await expect(page.locator('[data-oyl-before-you-start]')).toBeVisible();
    expect(page.url()).toContain('test=ramp&step=ready');

    expect(await primaries(page), 'more than one primary').toBe(1);
    const primary = page.locator(`.oyl-main ${PRIMARY_BUTTON_SELECTOR}`);
    await expect(primary).toHaveText('Go to the Ride screen');
    await primary.scrollIntoViewIfNeeded();
    for (const control of [primary, page.getByRole('link', { name: 'Back to the questions' })]) {
      const box = await control.boundingBox();
      expect(box, 'a control has no box').not.toBeNull();
      expect(box?.height ?? 0, 'under 48 px high').toBeGreaterThanOrEqual(TARGET);
      expect(box?.width ?? 0, 'under 48 px wide').toBeGreaterThanOrEqual(TARGET);
      expect((box?.x ?? 0) + (box?.width ?? 0), 'past the right edge').toBeLessThanOrEqual(
        size.width,
      );
    }
    expect(await sidewaysScroll(page), 'the page scrolls sideways').toBeLessThanOrEqual(0);
  });
}

test('from the questions, through Before you start, the Ride screen offers the test at the same starting point — #3684', async ({
  page,
}) => {
  await open(page, SIZES[0]);
  await answer(page, 'Now and then');
  await answer(page, 'No');
  await answer(page, 'About half an hour');
  await page.getByRole('link', { name: 'Next: before you start' }).click();
  const shown = page.locator('[data-oyl-starting-point-here]');
  await expect(shown).toBeVisible();
  // "160 W, from your answers. …": the number this step will send.
  const watts = /^(\d+) W, /.exec((await shown.textContent()) ?? '')?.[1];
  expect(watts, 'the step says no starting point').toBeDefined();
  await page.getByRole('link', { name: 'Go to the Ride screen' }).click();
  await page.waitForURL(/#\/ride\?/);
  // The Ride screen's own sentence above its Ride, with the same number.
  const offered = page.locator('[data-oyl-starting-point]');
  await expect(offered).toBeVisible();
  await expect(offered).toContainText(`${String(watts)} W`);
  await expect(page.getByText('Ramp test').first()).toBeVisible();
});
