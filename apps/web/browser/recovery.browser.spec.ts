// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Recovering an account, its codes and its addresses, measured** — #3742,
 * in the pinned Chromium over `recovery.html` (`recovery-harness.tsx`).
 *
 * What jsdom cannot say and `Recovery.a11y.test.tsx` therefore does not:
 *
 * - every button and disclosure of the new screens takes a 44 px press
 *   (SC 2.5.5), and the full reset's checkbox and each text box at least the
 *   24 px of SC 2.5.8;
 * - nothing pushes a phone's screen sideways: not ten codes, and not the
 *   longest recovery address RFC 5321 allows, on its row and its button;
 * - the codes panel's controls are all there once the recovery signs in, and
 *   typing a code back is what puts it away;
 * - and nothing leaves the page.
 */

import { expect, test, type Locator, type Page } from '@playwright/test';

import { HARNESS_ORIGIN } from '../playwright.config';

/** The 44 px floor every control declares (SC 2.5.5). */
const TOUCH_TARGET_PIXELS = 44;
/**
 * SC 2.5.8's 24 px minimum: the switch's, as `theme.css` §"The announcement
 * switch" declares it, and a text box's — `.oyl-input` declares no 44 px, as
 * on every other screen, and its press is anywhere in its line of text.
 */
const MINIMUM_PIXELS = 24;

const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 1280, height: 800 },
] as const;

const CARD = `oyl-instance:https://ride.example#${'ABCD'.repeat(12)}EFGA`;

async function open(page: Page, state: string): Promise<string[]> {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith(HARNESS_ORIGIN)) requests.push(request.url());
  });
  const response = await page.goto(`${HARNESS_ORIGIN}/recovery.html?state=${state}`);
  expect(response?.status(), 'recovery.html is not built: vite.browser.config.ts').toBe(200);
  await page.waitForFunction(() => window.__oylRecovery !== undefined);
  const published = await page.evaluate(() => ({
    ready: window.__oylRecovery?.ready,
    errors: window.__oylRecovery?.errors,
  }));
  expect(published.errors, 'the recovery harness reported an error').toEqual([]);
  expect(published.ready).toBe(true);
  return requests;
}

/** Each control in `scope`, measured: a button or a summary 44 px each way, a box or a switch 24. */
async function expectTargets(scope: Locator, where: string): Promise<void> {
  const controls = scope.locator('button, input, textarea, summary');
  const count = await controls.count();
  expect(count, `${where}: no controls`).toBeGreaterThan(0);
  for (let at = 0; at < count; at += 1) {
    const control = controls.nth(at);
    if (!(await control.isVisible())) continue;
    const box = await control.boundingBox();
    const kind = await control.evaluate((element) =>
      element instanceof HTMLInputElement ? element.type : element.tagName.toLowerCase(),
    );
    const floor = kind === 'button' || kind === 'summary' ? TOUCH_TARGET_PIXELS : MINIMUM_PIXELS;
    const name = `${where}: ${kind} ${String(at)}`;
    expect(box?.height ?? 0, name).toBeGreaterThanOrEqual(floor - 0.5);
    expect(box?.width ?? 0, name).toBeGreaterThanOrEqual(floor - 0.5);
  }
}

/** Nothing is wider than the page: the document scrolls only up and down. */
async function expectNoSideways(page: Page, where: string): Promise<void> {
  const widths = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(widths.scroll, `${where}: the page scrolls sideways`).toBeLessThanOrEqual(widths.client);
}

for (const viewport of VIEWPORTS) {
  const at = `${String(viewport.width)}×${String(viewport.height)}`;

  test.describe(`recovery at ${at} — #3742`, () => {
    test.use({ viewport });

    test('Recover my account, then the codes panel, take a press each and stay on the page', async ({
      page,
    }) => {
      const requests = await open(page, 'connect');
      const recover = page.locator('details.oyl-recover');
      await recover.locator('summary').click();
      await expect(recover.getByLabel('One of your recovery codes')).toBeVisible();
      await expectTargets(recover, `${at} recover`);
      await expectNoSideways(page, `${at} recover`);

      await recover.getByLabel('Your server’s card').fill(CARD);
      await recover.getByLabel('One of your recovery codes').fill('k7mq-x3ra-p9tz-wc00');
      await recover.getByRole('checkbox').check();
      await recover.getByRole('button', { name: 'Recover my account' }).click();

      const codes = page.locator('section[aria-labelledby="oyl-instance-recovery"]');
      await expect(codes.locator('li')).toHaveCount(10);
      for (const name of ['Copy', 'Save to a file', 'I have written them down']) {
        await expect(codes.getByRole('button', { name })).toBeVisible();
      }
      await expectTargets(codes, `${at} codes`);
      await expectNoSideways(page, `${at} codes`);

      // Put away only by a code typed back.
      await codes.getByRole('button', { name: 'I have written them down' }).click();
      await expect(codes).toBeVisible();
      await codes
        .getByLabel('Type one of the codes, to show you have kept them')
        .fill('K7MQ X3RA P9TZ WC07');
      await codes.getByRole('button', { name: 'I have written them down' }).click();
      await expect(codes).toHaveCount(0);
      expect(requests, 'a request left the page').toEqual([]);
    });

    test('signing in by email takes a press each, says what was asked, and stays on the page (#3908)', async ({
      page,
    }) => {
      const requests = await open(page, 'connect');
      const recover = page.locator('details.oyl-recover');
      await recover.locator('summary').click();
      await recover.getByLabel('Your server’s card').fill(CARD);
      await recover
        .getByRole('radio', { name: 'With a code mailed to my recovery address' })
        .check();
      await expect(recover.getByLabel('Your username, or your recovery address')).toBeVisible();
      await expectTargets(recover, `${at} recover by mail`);
      await expectNoSideways(page, `${at} recover by mail`);

      await recover.getByLabel('Your username, or your recovery address').fill('anna_r');
      await recover.getByRole('button', { name: 'Email me a code' }).click();
      await expect(recover.getByRole('status')).toContainText('a code is on its way to it');
      await expectTargets(recover, `${at} mail asked`);
      await expectNoSideways(page, `${at} mail asked`);
      expect(requests, 'a request left the page').toEqual([]);
    });

    test('the one-device nudge and the address form take a press each', async ({ page }) => {
      const requests = await open(page, 'nudge');
      const nudge = page.getByRole('button', { name: 'Hide this' });
      await expect(nudge).toBeVisible();
      await expectTargets(page.locator('.oyl-status', { has: nudge }), `${at} nudge`);
      const addresses = page.locator('.oyl-recovery-addresses');
      await addresses.locator('summary').click();
      await addresses.getByLabel('Email address').fill('rider@example.org');
      await addresses.getByRole('button', { name: 'Mail me a code' }).click();
      await expect(addresses.getByLabel('The code from the mail')).toBeVisible();
      await expectTargets(addresses, `${at} addresses, awaiting the code`);
      await expectNoSideways(page, `${at} nudge`);
      expect(requests, 'a request left the page').toEqual([]);
    });

    test('the longest address wraps on its row and its button, and pushes nothing sideways', async ({
      page,
    }) => {
      await open(page, 'addresses');
      const addresses = page.locator('.oyl-recovery-addresses');
      await expect(addresses.locator('li')).toHaveCount(2);
      await expectTargets(addresses, `${at} two addresses`);
      await expectNoSideways(page, `${at} two addresses`);
      const panel = await addresses.boundingBox();
      for (const button of await addresses.getByRole('button').all()) {
        const box = await button.boundingBox();
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
          (panel?.x ?? 0) + (panel?.width ?? 0) + 0.5,
        );
      }
    });
  });
}
