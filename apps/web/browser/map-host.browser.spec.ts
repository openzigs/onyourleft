// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The map host turns the shipped app away — #5060, ADR 0124 D-4 — on the
 * PRODUCTION build, over the requests the app really makes.
 *
 * What a unit test cannot say: that a page's `fetch` hands Cloudflare's daily
 * limit page over as a network error, because it carries no CORS header; that
 * MapLibre's own worker and `pmtiles`' own source go through the gate too; and
 * that `main.tsx` hands the notice to the shell. Nothing reaches the network:
 * every request to the map host is answered here.
 */

import { expect, test, type Page, type Route } from '@playwright/test';

import { PRODUCT_ORIGIN } from '../playwright.config';

const MAP_HOST = 'https://tiles.openzigs.com/**';
const MENU_TEXT = 'The map isn’t available right now, so streets and scenery may be missing.';
const RIDE_TEXT = 'The map isn’t available right now, so new streets and scenery won’t load.';

/** One, when the first says no; three to learn that a silent host is not there. */
const FEW = 3;

const READABLE = { 'access-control-allow-origin': '*' };

const REFUSALS: readonly { readonly name: string; readonly turnAway: (route: Route) => unknown }[] =
  [
    { name: 'a 403', turnAway: (route) => route.fulfill({ status: 403, headers: READABLE }) },
    { name: 'a 429', turnAway: (route) => route.fulfill({ status: 429, headers: READABLE }) },
    {
      name: 'the daily limit’s page (1027)',
      turnAway: (route) =>
        route.fulfill({
          status: 429,
          // It is Cloudflare's page and not the bucket's, so nothing on it lets
          // this origin read it, and `fetch` rejects. (Playwright adds a header
          // that does when none is given.)
          headers: { 'access-control-allow-origin': 'https://elsewhere.example' },
          contentType: 'text/html',
          body: '<!doctype html><title>Error 1027</title>This website has been temporarily rate limited',
        }),
    },
    { name: 'a dead host', turnAway: (route) => route.abort('connectionrefused') },
  ];

/** Turn every request to the map host away, and count them. */
async function refusedBy(page: Page, turnAway: (route: Route) => unknown): Promise<() => number> {
  let asked = 0;
  await page.route(MAP_HOST, async (route) => {
    asked += 1;
    await turnAway(route);
  });
  return () => asked;
}

for (const { name, turnAway } of REFUSALS) {
  test(`${name}: the route planner says so once, and hardly asks — #5060`, async ({ page }) => {
    const asked = await refusedBy(page, turnAway);
    await page.goto(`${PRODUCT_ORIGIN}/#/routes/new`);
    const notice = page.getByRole('region', { name: 'Map', exact: true });
    await expect(notice).toContainText(MENU_TEXT);
    await expect(page.getByText(MENU_TEXT)).toHaveCount(1);

    expect(asked()).toBeGreaterThan(0);
    expect(asked()).toBeLessThanOrEqual(FEW);

    await notice.getByRole('button', { name: 'OK' }).click();
    await expect(notice).toHaveCount(0);
    await page.goto(`${PRODUCT_ORIGIN}/#/`);
    await page.goto(`${PRODUCT_ORIGIN}/#/routes/new`);
    // The map is made again, and neither the host nor the rider hears of it.
    await expect(page.locator('main canvas')).toBeVisible();
    await expect(notice).toHaveCount(0);
    expect(asked()).toBeLessThanOrEqual(FEW);
  });
}

test('a ride whose map is refused as it starts rides on, and its HUD says so once — #5060', async ({
  page,
}) => {
  let refuse = (): void => undefined;
  const pressed = new Promise<void>((resolve) => {
    refuse = resolve;
  });
  const asked = await refusedBy(page, async (route) => {
    await pressed;
    await route.abort('connectionrefused');
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  // A built-in route, whose towns are read from the map host as it is chosen.
  await page.goto(
    `${PRODUCT_ORIGIN}/#/game?route=${encodeURIComponent('preset:hurricane-ridge')}&simulate=250`,
  );
  await page.getByRole('button', { name: /^Ride /u }).click();
  await expect(page.locator('.oyl-game--riding')).toBeVisible();
  refuse();

  const main = page.locator('main');
  await expect(main).toContainText(RIDE_TEXT);
  await expect(page.locator('.oyl-status', { hasText: RIDE_TEXT })).toHaveCount(1);
  expect(asked()).toBeLessThanOrEqual(FEW);

  // It rides on: the distance to go falls.
  const toGo = async (): Promise<number> =>
    Number(/To go\s*([\d.]+) km/i.exec(await main.innerText())?.[1]);
  const before = await toGo();
  expect(before).toBeGreaterThan(0);
  await expect.poll(toGo).toBeLessThan(before);
  // The host is asked again only once a pause has passed, and none has.
  expect(asked()).toBeLessThanOrEqual(FEW);
});
