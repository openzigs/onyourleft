// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The picture of the rider in Settings → You — #5170, over the PRODUCT build
 * in the pinned Chromium: what no jsdom can see of it.
 *
 * - It stays in view while the kit and the bicycle are chosen, on a phone and a
 *   tablet each way up, and nothing scrolls sideways.
 * - When it has loaded, or its realistic files were refused, nothing on the page
 *   has moved and Tab stops where it did.
 * - At six sizes and three sizes of text, every choice can be brought wholly
 *   clear of it and none the keyboard is on is under any of it (WCAG 2.2 SC
 *   1.4.4, 2.4.11): where large text leaves too little room it scrolls away.
 * - It draws a rider, a choice and a turn each change what is drawn, and
 *   nothing is drawn while nothing changes, reduced motion or not.
 * - The renderer's chunk is asked for when it comes into view and not before,
 *   and leaving gives the one graphics context back.
 * - In a browser too it is the realistic rider (#5305), whose files are asked
 *   for the same whoever is chosen; and the standard one off line, or with the
 *   realistic world off, where nothing of that world is asked for.
 *   `web-app.browser.spec.ts` has the same on the copy a host serves.
 * - In an installed app, stood in for by the one global `support/capacitor.ts`
 *   reads, the realistic rider is drawn from the build's own files, and the
 *   standard one where those cannot be had. A page with no WebGL says so.
 *
 * ⚠️ **What this cannot see**: a real GPU, its memory, or how smooth a drag
 * is on a phone.
 */

import { expect, test, type Page } from '@playwright/test';

import { PRODUCT_ORIGIN } from '../playwright.config';
import { REALISTIC_WORLD_STORAGE_KEY } from '../src/game/world-preference';
import { RIDER_PREVIEW_WORDS as WORDS } from '../src/views/settings/RiderPreview';
import { riderPictureSettled } from './rider-picture';

/** What the init script counts, on every context the page makes. */
interface Drawn {
  contexts: WebGL2RenderingContext[];
  calls: number;
}
declare global {
  interface Window {
    __oylDrawn?: Drawn;
  }
}

interface Device {
  /** An installed app, whose realistic files are inside it. */
  readonly app?: boolean;
  /** No WebGL at all. */
  readonly blind?: boolean;
  /** The realistic world turned off in Settings. */
  readonly plain?: boolean;
}

async function open(
  page: Page,
  { app = false, blind = false, plain = false }: Device = {},
): Promise<void> {
  await page.addInitScript(
    ({ inApp, noGraphics, off }) => {
      if (off !== undefined) localStorage.setItem(off, 'off');
      if (inApp) {
        Object.assign(window, {
          Capacitor: { isNativePlatform: () => true },
          CapacitorCustomPlatform: { name: 'stand-in', plugins: {} },
        });
      }
      const drawn: Drawn = { contexts: [], calls: 0 };
      window.__oylDrawn = drawn;
      const canvases = HTMLCanvasElement.prototype as unknown as Record<
        'getContext',
        (...args: unknown[]) => unknown
      >;
      const real = canvases.getContext;
      canvases.getContext = function (this: unknown, ...args: unknown[]) {
        if (noGraphics && String(args[0]).startsWith('webgl')) return null;
        const context = real.apply(this, args);
        if (context instanceof WebGL2RenderingContext && !drawn.contexts.includes(context)) {
          drawn.contexts.push(context);
        }
        return context;
      };
      const prototype = WebGL2RenderingContext.prototype as unknown as Record<
        string,
        (...args: unknown[]) => unknown
      >;
      for (const name of [
        'drawArrays',
        'drawElements',
        'drawArraysInstanced',
        'drawElementsInstanced',
      ]) {
        const draw = prototype[name];
        if (draw === undefined) throw new Error(`no ${name}`);
        prototype[name] = function (this: unknown, ...args: unknown[]) {
          drawn.calls += 1;
          return draw.apply(this, args);
        };
      }
    },
    {
      inApp: app,
      noGraphics: blind,
      off: plain ? REALISTIC_WORLD_STORAGE_KEY : undefined,
    },
  );
  await page.goto(`${PRODUCT_ORIGIN}/#/settings/selected/you`);
}

/** Brings the picture into view and waits until a rider is in it. */
async function picture(page: Page): Promise<void> {
  await riderPictureSettled(page);
  await expect(page.getByRole('button', { name: WORDS.turnRight })).toBeVisible();
  await settled(page);
}

const calls = (page: Page): Promise<number> => page.evaluate(() => window.__oylDrawn?.calls ?? -1);

/** Two frames on, so that a draw a change asked for has happened. */
async function settled(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            done();
          });
        });
      }),
  );
}

/** The picture as a rider sees it, to be compared with another of itself. */
async function looks(page: Page): Promise<string> {
  await settled(page);
  // Over one flat colour: the backdrop's gradient is not rounded alike in every frame.
  const style = '.oyl-rider-look__stage { background: #888 !important; }';
  const canvas = page.locator('.oyl-rider-look__stage > canvas');
  return (await canvas.screenshot({ style })).toString('base64');
}

const choose = async (page: Page, value: string): Promise<void> => {
  await page.locator(`label:has(input[value="${value}"])`).click();
  await expect(page.locator(`input[value="${value}"]`)).toBeChecked();
};

const SIZES = [
  { name: 'a phone, upright', width: 390, height: 844, beside: false },
  { name: 'a phone, sideways', width: 844, height: 390, beside: false },
  { name: 'a tablet, upright', width: 800, height: 1280, beside: true },
  { name: 'a tablet, sideways', width: 1280, height: 800, beside: true },
];

for (const { name, width, height, beside } of SIZES) {
  test(`stays in view while the kit and the bicycle are chosen, on ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page);
    await picture(page);
    // The turn buttons are under the picture, or leave the rider's head clear between them.
    const [canvas, left, right] = await Promise.all(
      [
        page.locator('.oyl-rider-look__stage > canvas'),
        page.getByRole('button', { name: WORDS.turnLeft }),
        page.getByRole('button', { name: WORDS.turnRight }),
      ].map((each) => each.boundingBox()),
    );
    if (!canvas || !left || !right) throw new Error('nothing is laid out');
    const headShare = 0.17 * canvas.height;
    const middle = canvas.x + canvas.width / 2;
    if (Math.min(left.y, right.y) < canvas.y + canvas.height) {
      expect(left.x + left.width).toBeLessThanOrEqual(middle - headShare);
      expect(right.x).toBeGreaterThanOrEqual(middle + headShare);
    }

    for (const value of ['purple', 'black-green']) {
      const label = page.locator(`label:has(input[value="${value}"])`);
      await label.evaluate((element) => {
        element.scrollIntoView({ block: 'center' });
      });
      await settled(page);
      const stage = await page.locator('.oyl-rider-look__stage').boundingBox();
      const choice = await label.boundingBox();
      if (stage === null || choice === null) throw new Error('nothing is laid out');
      expect(stage.y).toBeGreaterThanOrEqual(0);
      expect(stage.y + stage.height).toBeLessThanOrEqual(height);
      expect(stage.width).toBeGreaterThan(200);
      expect(stage.height).toBeGreaterThan(140);
      // Beside the choices or over them, and never on the one being made.
      if (beside) expect(stage.x + stage.width).toBeLessThanOrEqual(choice.x);
      else expect(stage.y + stage.height).toBeLessThanOrEqual(choice.y);
      await choose(page, value);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
  });
}

/** Sideways, upright, small and large: each at the browser's text size, half as large again, and twice. */
const ROOMS: readonly {
  readonly width: number;
  readonly height: number;
  /** Whether the picture stays in view at 100, 150 and 200 % text. */
  readonly stays: readonly [boolean, boolean, boolean];
}[] = [
  { width: 320, height: 568, stays: [true, false, false] },
  { width: 360, height: 640, stays: [true, false, false] },
  { width: 390, height: 844, stays: [true, false, false] },
  { width: 844, height: 390, stays: [true, false, false] },
  { width: 800, height: 1280, stays: [true, true, true] },
  { width: 1280, height: 800, stays: [true, false, false] },
];

/**
 * The most of each choice that is clear of the picture, and of what is fixed
 * over the page, at any place the page or its pane can be scrolled to: 1 where
 * all of it can be seen at once.
 */
function clearest(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => {
    const look = document.querySelector('.oyl-rider-look');
    const picture = look?.querySelector('.oyl-rider-look__picture');
    if (!look || !picture) throw new Error('no picture');
    let pane: Element | null = look;
    while (pane !== null && !/^(auto|scroll)$/.test(getComputedStyle(pane).overflowY)) {
      pane = pane.parentElement;
    }
    const scroller = pane ?? document.documentElement;
    const nav = document.querySelector('.oyl-nav')?.getBoundingClientRect();
    const best: Record<string, number> = {};
    const labels = [...look.querySelectorAll('.oyl-rider-look__choices label')];
    for (let at = 0; at <= scroller.scrollHeight; at += 10) {
      scroller.scrollTop = at;
      const over = picture.getBoundingClientRect();
      const inside = pane?.getBoundingClientRect();
      const from = Math.max(0, inside?.top ?? 0);
      let to = Math.min(innerHeight, inside?.bottom ?? innerHeight);
      // The navigation is along the bottom of a phone, and beside the page elsewhere.
      if (nav !== undefined && nav.top > innerHeight / 2) to = Math.min(to, nav.top);
      for (const label of labels) {
        const box = label.getBoundingClientRect();
        const value = label.querySelector('input')?.value ?? '';
        const top = Math.max(box.top, from);
        const bottom = Math.min(box.bottom, to);
        const across = box.left < over.right && box.right > over.left;
        const covered = across
          ? Math.max(0, Math.min(bottom, over.bottom) - Math.max(top, over.top))
          : 0;
        const share = Math.max(0, bottom - top - covered) / box.height;
        best[value] = Math.max(best[value] ?? 0, share);
      }
    }
    return best;
  });
}

/** How much of the choice the keyboard is on, with its ring, is under the picture, if it is on one. */
function underPicture(
  page: Page,
): Promise<{ name: string; choice: boolean; others: number; covered: number } | undefined> {
  return page.evaluate(() => {
    const on = document.activeElement;
    const over = document.querySelector('.oyl-rider-look__picture');
    if (on === null || over === null || !on.closest('.oyl-rider-look__choices')) return undefined;
    const radio = on instanceof HTMLInputElement && on.type === 'radio' ? on : undefined;
    const box = (on.closest('label') ?? on).getBoundingClientRect();
    const other = over.getBoundingClientRect();
    const ring = 5;
    const across = box.left - ring < other.right && box.right + ring > other.left;
    const covered = Math.min(box.bottom + ring, other.bottom) - Math.max(box.top - ring, other.top);
    return {
      name: radio?.value ?? on.textContent,
      choice: radio !== undefined,
      others: radio ? document.querySelectorAll(`input[name="${radio.name}"]`).length - 1 : 0,
      covered: across ? Math.max(0, covered) : 0,
    };
  });
}

for (const { width, height, stays } of ROOMS) {
  for (const [at, percent] of [100, 150, 200].entries()) {
    test(`leaves every choice to be seen and reached at ${String(width)}×${String(height)} with text at ${String(percent)} %`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await open(page);
      await page.addStyleTag({ content: `html { font-size: ${String(percent)}% !important; }` });
      await picture(page);
      await expect(page.locator('.oyl-rider-look')).toHaveAttribute(
        'data-oyl-rider-stays',
        String(stays[at]),
      );
      const seen = await clearest(page);
      expect(Object.keys(seen)).toHaveLength(10);
      for (const [value, share] of Object.entries(seen)) {
        expect(share, `${value} can be brought clear of the picture`).toBeGreaterThan(0.999);
      }

      // With the keyboard, down through every choice of every group and back up:
      // no pixel of the one it is on, nor of the ring round it, is under the picture.
      const reached = { Tab: new Set<string>(), 'Shift+Tab': new Set<string>() };
      await page.getByRole('button', { name: WORDS.turnRight }).focus();
      for (const [key, arrow] of [
        ['Tab', 'ArrowDown'],
        ['Shift+Tab', 'ArrowUp'],
      ] as const) {
        // Until all ten were reached: a choice made can add a control between two groups.
        for (let press = 0; press < 24 && reached[key].size < 10; press += 1) {
          await page.keyboard.press(key);
          let on = await underPicture(page);
          for (let more = on?.others ?? 0; on !== undefined; more -= 1) {
            expect(on.covered, `${key} to ${on.name}`).toBe(0);
            if (on.choice) reached[key].add(on.name);
            if (more <= 0) break;
            await page.keyboard.press(arrow);
            // Saved, or the next Tab goes to the choice of this group still made.
            await expect(page.locator('input:focus')).toBeChecked();
            on = await underPicture(page);
          }
        }
        expect([...reached[key]].sort(), key).toEqual(Object.keys(seen).sort());
        // Past the last of them, for the way back.
        await page.keyboard.press('Tab');
      }
    });
  }
}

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

test('draws a rider, draws each change once, and draws nothing while nothing changes', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page);
  await picture(page);
  const first = await looks(page);
  const still = await calls(page);
  expect(still).toBeGreaterThan(0);
  await page.evaluate(async () => {
    for (let frame = 0; frame < 30; frame += 1) {
      await new Promise((next) => requestAnimationFrame(next));
    }
  });
  expect(await calls(page), 'thirty frames with nothing changed').toBe(still);
  expect(await looks(page)).toBe(first);

  await choose(page, 'purple');
  await expect.poll(() => calls(page)).toBeGreaterThan(still);
  await page.locator('.oyl-rider-look').scrollIntoViewIfNeeded();
  const purple = await looks(page);
  expect(purple).not.toBe(first);

  // By the keyboard, by a button and by a finger: each turns the rider.
  await page.getByRole('button', { name: WORDS.turnRight }).focus();
  await page.keyboard.press('Enter');
  const turned = await looks(page);
  expect(turned).not.toBe(purple);
  const box = await page.locator('.oyl-rider-look__stage').boundingBox();
  if (box === null) throw new Error('nothing is laid out');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height * 0.8);
  await page.mouse.up();
  await expect.poll(() => looks(page)).not.toBe(turned);
});

test('asks for the renderer once it is in view, and gives its one context back on leaving', async ({
  page,
}) => {
  const asked: string[] = [];
  page.on('request', (request) => asked.push(request.url()));
  const renderer = (): string[] => asked.filter((url) => /\/three-renderer-[^/]*\.js$/.test(url));
  await page.setViewportSize({ width: 390, height: 320 });
  await open(page);
  await expect(page.locator('.oyl-rider-look')).toBeAttached();
  await settled(page);
  expect(renderer()).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  await picture(page);
  expect(renderer().length).toBeGreaterThan(0);
  const lost = (): Promise<boolean[]> =>
    page.evaluate(() => (window.__oylDrawn?.contexts ?? []).map((each) => each.isContextLost()));
  // The probe the app makes of the device, if it makes one, is not the picture's.
  expect((await lost()).filter((each) => !each)).toHaveLength(1);
  await page.evaluate(() => {
    location.hash = '#/settings/selected/maps';
  });
  await expect(page.locator('.oyl-rider-look')).toHaveCount(0);
  await expect.poll(async () => (await lost()).filter((each) => !each)).toEqual([]);
});

test('is the realistic rider in a browser, and the standard one off line, and says so', async ({
  page,
  context,
}) => {
  await open(page);
  await picture(page);
  await expect(page.locator('[data-oyl-rider-look="realistic"]')).toBeVisible();
  await expect(page.locator('.oyl-rider-look__note')).toHaveCount(0);
  await expect(page.getByText(WORDS.notLoaded).filter({ visible: true })).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state ?? 'none'))
    .toBe('activated');
  await context.setOffline(true);
  await page.reload();
  await picture(page);
  await expect(page.getByText(WORDS.notLoaded).filter({ visible: true })).toHaveCount(1);
  expect(await calls(page)).toBeGreaterThan(0);
});

test('is the standard rider where the realistic world is off, and asks for no file of it', async ({
  page,
}) => {
  const asked: string[] = [];
  page.on('request', (request) => asked.push(new URL(request.url()).pathname));
  await open(page, { plain: true });
  await picture(page);
  await expect(page.getByText(WORDS.standard)).toBeVisible();
  for (const value of ['black-green', 'female']) await choose(page, value);
  await settled(page);
  expect(asked.filter((path) => path.startsWith('/realistic/'))).toEqual([]);
});

test.describe('in an installed app', () => {
  // The build's own files, and no worker between them and the page: an app has none.
  test.use({ serviceWorkers: 'block' });

  test('is the rider and bicycle of the realistic world, in the paint and body chosen', async ({
    page,
  }) => {
    const asked: string[] = [];
    page.on('request', (request) => asked.push(new URL(request.url()).pathname));
    await open(page, { app: true });
    await picture(page);
    await expect(page.locator('[data-oyl-rider-look="realistic"]')).toBeVisible();
    const usual = await looks(page);
    await choose(page, 'black-green');
    await expect(page.getByText('Road bike: Carbon black.')).toBeVisible();
    await expect.poll(() => looks(page)).not.toBe(usual);
    const black = await looks(page);
    await choose(page, 'female');
    await expect.poll(() => looks(page)).not.toBe(black);
    // The rider's own files and none of the world round them.
    const realistic = asked.filter((path) => path.startsWith('/realistic/'));
    expect(realistic.length).toBeGreaterThan(0);
    expect(
      realistic.filter((path) => !/^\/realistic\/(rider|aero_bike|basis\/)/.test(path)),
    ).toEqual([]);
  });

  test('is the standard rider, and says so, where the realistic files cannot be had', async ({
    page,
  }) => {
    await page.route('**/realistic/**', (route) => route.abort());
    await open(page, { app: true });
    await picture(page);
    await expect(page.getByText(WORDS.notLoaded).filter({ visible: true })).toHaveCount(1);
    expect(await calls(page)).toBeGreaterThan(0);
  });
});

test('says there is no picture on a device that cannot draw one, and the choices still work', async ({
  page,
}) => {
  await open(page, { blind: true });
  await page.locator('.oyl-rider-look').scrollIntoViewIfNeeded();
  await expect(page.getByText(WORDS.none)).toBeVisible();
  await expect(page.locator('.oyl-rider-look canvas')).toHaveCount(0);
  await choose(page, 'purple');
});
