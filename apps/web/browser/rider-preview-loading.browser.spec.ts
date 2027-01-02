// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Settings → You while the picture of the rider is on its way — #5170, over
 * the PRODUCT build in the pinned Chromium: what no jsdom can see of it.
 *
 * - When it has loaded, or its realistic files were refused, nothing on the page
 *   has moved and Tab stops where it did, no turn button is covered or cut off,
 *   and the reason is under a picture that is still one.
 * - Every choice can be made while it loads, and the last is what is drawn.
 * - Where there will be no picture, focus goes from a turn button to the reason.
 *
 * A file of its own since #5305, divided from `rider-preview.browser.spec.ts`,
 * which says why, with nothing changed inside a case.
 */

import { expect, test, type Page } from '@playwright/test';

import { RIDER_PREVIEW_WORDS as WORDS } from '../src/views/settings/RiderPreview';
import { choose, open, ROOMS, settled, SIZES } from './rider-preview-page';

/** Every place Tab stops in the page's main part, in order, and where each and each heading is. */
const places = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        'main :is(a[href], button, input, summary, h2, h3, figcaption, canvas)',
      ),
    ]
      .filter((each) => each.checkVisibility())
      .map((each) => {
        const { top, left, height, width } = each.getBoundingClientRect();
        const name = each.id || each.textContent || (each as HTMLInputElement).value;
        const on = each === document.activeElement ? ' FOCUSED' : '';
        return `${each.tagName} ${name}: ${[top, left, height, width].map(Math.round).join(' ')}${on}`;
      }),
  );

test.describe('while it loads', () => {
  // A worker answers for the renderer's file itself, where no route can hold it back.
  test.use({ serviceWorkers: 'block' });

  /** Holds the renderer's file back until the answer is called. */
  async function held(page: Page): Promise<() => void> {
    let load: () => void = () => undefined;
    const asked = new Promise<void>((resolve) => {
      load = resolve;
    });
    await page.route(/\/three-renderer-[^/]*\.js$/, async (route) => {
      await asked;
      await route.continue();
    });
    return load;
  }

  /** What each turn button can be pressed at: all of it, or what is drawn over it, at any of five places. */
  const overButtons = (page: Page): Promise<string[]> =>
    page.evaluate(() =>
      [...document.querySelectorAll('.oyl-rider-look__stage button')].map((button) => {
        button.scrollIntoView({ block: 'nearest' });
        const { left, top, width, height } = button.getBoundingClientRect();
        const frame = button.closest('.oyl-rider-look__stage');
        if (frame === null || frame.getBoundingClientRect().width < width) {
          return 'cut off by its pane';
        }
        // It clips, and a script can scroll it where a rider cannot: a button out of sight is not clear.
        if (frame.scrollTop !== 0 || frame.scrollLeft !== 0) return 'out of sight in its frame';
        for (const [across = 0, down = 0] of [
          [0.5, 0.5],
          [0.1, 0.5],
          [0.9, 0.5],
          [0.5, 0.1],
          [0.5, 0.9],
        ]) {
          const drawn = document.elementFromPoint(left + width * across, top + height * down);
          if (drawn === null || !button.contains(drawn)) {
            return `under ${drawn === null ? 'nothing' : drawn.className}`;
          }
        }
        return 'clear';
      }),
    );

  /**
   * What is not wholly inside the picture's frame, which cuts off what is not:
   * each line of each turn button's words and of the note's, the buttons' and
   * the note's own boxes, and a button too small to press or on the other one.
   * ⚠️ Asked before {@link overButtons}, which may scroll the frame itself and so
   * bring into it what a rider never sees.
   */
  const outOfFrame = (page: Page): Promise<string[]> =>
    page.evaluate((words) => {
      const stage = document.querySelector('.oyl-rider-look__stage');
      if (stage === null) throw new Error('no picture');
      const frame = stage.getBoundingClientRect();
      const wrong: string[] = [];
      if (stage.scrollTop !== 0 || stage.scrollLeft !== 0) wrong.push('the frame is scrolled');
      const hold = (what: string, box: DOMRect): void => {
        const over = {
          left: frame.left - box.left,
          right: box.right - frame.right,
          top: frame.top - box.top,
          bottom: box.bottom - frame.bottom,
        };
        for (const [side, by] of Object.entries(over)) {
          if (by > 0.5) wrong.push(`${what}: ${String(Math.round(by))} px past the ${side}`);
        }
      };
      const all = (what: string, element: Element): void => {
        hold(what, element.getBoundingClientRect());
        const text = document.createRange();
        text.selectNodeContents(element);
        for (const line of text.getClientRects()) hold(`${what}, its words`, line);
      };
      const buttons = [...stage.querySelectorAll('button')];
      for (const button of buttons) {
        all(button.textContent, button);
        const { width, height } = button.getBoundingClientRect();
        if (Math.min(width, height) < 44) wrong.push(`${button.textContent}: too small to press`);
      }
      const [one, other] = buttons.map((button) => button.getBoundingClientRect());
      if (one === undefined || other === undefined) throw new Error('no turn buttons');
      const across = Math.min(one.right, other.right) - Math.max(one.left, other.left);
      const down = Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top);
      if (across > 0 && down > 0) wrong.push('one turn button is on the other');
      for (const note of stage.querySelectorAll('.oyl-status')) {
        if (
          note.textContent.includes(words) &&
          note.checkVisibility({ visibilityProperty: true })
        ) {
          all('the note', note);
        }
      }
      return [...new Set(wrong)];
    }, WORDS.notLoaded);

  const LOADS = [
    ...SIZES.map((size) => ({ ...size, percent: 100, app: true, refused: false })),
    ...ROOMS.flatMap((size) =>
      [100, 150, 200].flatMap((percent) =>
        [false, true].map((refused) => ({ ...size, percent, app: false, refused })),
      ),
    ),
    // The narrowest frame beside the choices. At 200 % the list leaves Settings' pane no width at all.
    ...[768, 600].flatMap((height) =>
      [100, 150].flatMap((percent) =>
        [false, true].map((refused) => ({ width: 1024, height, percent, app: false, refused })),
      ),
    ),
    // A tablet whose pane is as narrow as a phone's, and the buttons over the picture.
    ...[false, true].map((refused) => ({
      width: 900,
      height: 700,
      percent: 100,
      app: false,
      refused,
    })),
  ];
  for (const { width, height, percent, app, refused } of LOADS) {
    test(`covers no button while it loads, and moves nothing when it has${refused ? ' and its realistic files are refused' : ''}, at ${String(width)}×${String(height)} with text at ${String(percent)} %, in ${app ? 'an installed app' : 'a browser'}`, async ({
      page,
    }) => {
      let asked = false;
      page.on('request', (request) => {
        asked ||= /\/three-renderer-[^/]*\.js$/.test(request.url());
      });
      const load = await held(page);
      if (refused) await page.route('**/realistic/**', (route) => route.abort());
      await page.setViewportSize({ width, height });
      await open(page, { app });
      // The engine's own scroll anchoring hides a move, and not every engine has it.
      await page.addStyleTag({
        content: `html { font-size: ${String(percent)}% !important; } * { overflow-anchor: none !important; }`,
      });
      await page.locator('.oyl-rider-look__stage').scrollIntoViewIfNeeded();
      // Seen, and so asked for, before focus takes the page to a choice.
      await expect.poll(() => asked).toBe(true);
      const loading = page.getByText(WORDS.loading);
      // At twice the text a phone on its side leaves this column of Settings no width at all.
      const frame = await page.locator('.oyl-rider-look__stage').boundingBox();
      expect(frame?.width === 0).toBe(height === 390 && percent === 200);
      if (frame?.width === 0) await expect(loading).toHaveCount(1);
      else await expect(loading).toBeVisible();
      // And at half as large again, less than a button's.
      const each = height === 390 && percent > 100 ? 'cut off by its pane' : 'clear';
      if (each === 'clear') expect(await outOfFrame(page), 'cut off, as it loads').toEqual([]);
      expect(await overButtons(page), 'the turn buttons, while it loads').toEqual([each, each]);

      await page.locator('#oyl-rider-body-male').focus();
      await settled(page);
      const before = await places(page);
      expect(before.filter((each) => each.endsWith('FOCUSED'))).toHaveLength(1);
      load();
      await expect(page.locator('.oyl-rider-look')).toHaveAttribute(
        'data-oyl-rider-look',
        refused ? 'stylised' : 'realistic',
      );
      await expect(page.getByText(WORDS.loading)).toHaveCount(0);
      await settled(page);
      // The picture itself gives the note its room, and is all that may change.
      const still = (each: string): boolean => !refused || !each.startsWith('CANVAS');
      expect((await places(page)).filter(still)).toEqual(before.filter(still));
      const note = page.locator('.oyl-rider-look__failed > .oyl-status').filter({ visible: true });
      await expect(note).toHaveCount(refused ? 1 : 0);
      if (each === 'clear') expect(await outOfFrame(page), 'cut off by the frame').toEqual([]);
      if (!refused) return;
      // The note is under a picture that is still one.
      const [stage, drawn, said] = await Promise.all(
        [page.locator('.oyl-rider-look__stage'), page.locator('.oyl-rider-look canvas'), note].map(
          (each) => each.boundingBox(),
        ),
      );
      if (!stage || !drawn || !said) throw new Error('nothing is laid out');
      expect(drawn.height).toBeGreaterThanOrEqual(80);
      expect(said.y).toBeGreaterThanOrEqual(drawn.y + drawn.height - 1);
      expect(said.y + said.height).toBeLessThanOrEqual(stage.y + stage.height + 1);
      expect(await overButtons(page), 'the turn buttons, with the note').toEqual([each, each]);
    });
  }

  test('leaves every choice to be made while the realistic rider is on its way, and draws the last', async ({
    page,
  }) => {
    let load: () => void = () => undefined;
    const asked = new Promise<void>((resolve) => {
      load = resolve;
    });
    await page.route('**/realistic/**', async (route) => {
      await asked;
      await route.continue();
    });
    await open(page);
    await page.locator('.oyl-rider-look__stage').scrollIntoViewIfNeeded();
    await expect(page.getByText(WORDS.loading)).toBeVisible();
    for (const value of ['female', 'purple', 'black-green']) await choose(page, value);
    await expect(page.getByText(WORDS.loading)).toBeVisible();
    load();
    await expect(page.locator('[data-oyl-rider-look="realistic"]')).toBeVisible();
    await expect(
      page.getByText('Female rider. Kit: Purple. Road bike: Carbon black.'),
    ).toBeVisible();
  });

  for (const { why, blind } of [
    { why: 'the device cannot draw it', blind: true },
    { why: 'its code cannot be had', blind: false },
  ]) {
    test(`hands focus from a turn button to the reason when ${why}, and leaves it anywhere else`, async ({
      page,
    }) => {
      const focused = (): Promise<string> =>
        page.evaluate(() => {
          const on = document.activeElement;
          // The body holds every word of the page, and is where focus falls when it is lost.
          if (on === null || on === document.body) return 'nowhere';
          return on instanceof HTMLInputElement ? on.id : on.textContent;
        });
      for (const from of ['a turn button', 'a choice']) {
        await page.unrouteAll({ behavior: 'ignoreErrors' });
        const load = blind ? await held(page) : undefined;
        let refuse: () => void = () => undefined;
        if (load === undefined) {
          const asked = new Promise<void>((resolve) => {
            refuse = resolve;
          });
          await page.route(/\/three-renderer-[^/]*\.js$/, async (route) => {
            await asked;
            await route.abort();
          });
        }
        await page.goto('about:blank');
        await open(page, { blind });
        await page.locator('.oyl-rider-look__stage').scrollIntoViewIfNeeded();
        const start =
          from === 'a choice'
            ? page.locator('#oyl-rider-body-male')
            : page.getByRole('button', { name: WORDS.turnRight });
        await start.focus();
        await expect(start).toBeFocused();
        (load ?? refuse)();
        await expect(page.getByText(WORDS.none)).toBeVisible();
        await settled(page);
        if (from === 'a choice') {
          expect(await focused(), from).toBe('oyl-rider-body-male');
          continue;
        }
        expect(await focused(), from).toContain(WORDS.none);
        // Said once, by the focus: a live region too would have it read twice.
        await expect(
          page
            .locator('[role="status"], [role="alert"], [aria-live]')
            .filter({ hasText: WORDS.none }),
        ).toHaveCount(0);
        // And the next stop is the first choice, not the top of the page.
        await page.keyboard.press('Tab');
        await expect(page.locator('.oyl-rider-look__choices :focus')).toHaveCount(1);
      }
    });
  }
});
