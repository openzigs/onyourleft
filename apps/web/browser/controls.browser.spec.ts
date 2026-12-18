// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The menus' game-style controls, as the pinned Chromium draws them — #994.
 *
 * jsdom performs no layout and no cascade, so the unit suites can say what
 * each control IS (a checkbox with the switch role, a radio group, a box with
 * − and + beside it, a file input inside a drop zone) and nothing about what it
 * is DRAWN as. This reads the real shell over the reflow harness's POPULATED
 * ports (`reflow.html`):
 *
 * - **the section tabs** — segmented, a 44 px target, and the current page
 *   told by more than colour (a fill, a weight AND an underline);
 * - **every switch** — a 44 × 24 track in a 44 px row, and under forced
 *   colours handed back to the platform;
 * - **every step button** — a 44 × 44 target, and a press that moves the box;
 * - **the riding position's segments** — each a 44 px target;
 * - **a drop zone** — drawn on a tablet, not on a phone, and a file dropped
 *   on it reaches the input.
 *
 * Every 44 px claim is measured the #316 three ways: the shipped box, the
 * declaration, and the box with its floor stripped, which must FALL SHORT —
 * without that last one a box that happens to be tall enough reads exactly
 * like one that is held there.
 *
 * ## The controls
 *
 * The section tab's `[aria-current]` rule is deleted through the CSSOM and the
 * current tab must then be indistinguishable from the others; the switch's
 * forced-colours rule is deleted and the switch must then stay drawn by us.
 */

import { expect, test, type Page } from '@playwright/test';

import { encodeWorkoutFile, seconds, thresholdShare } from '@onyourleft/domain';

import { PRODUCT_ORIGIN } from '../playwright.config';
import { hrefFor, hrefForSettingsGroup, routeById } from '../src/shell/routes';
import { SETTINGS_GROUP_IDS, type SettingsGroupId } from '../src/views/settings/group-ids';

const TARGET = 44;
const PHONE = { width: 390, height: 844 };
const TABLET = { width: 1280, height: 800 };

async function open(page: Page, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(viewport);
  const response = await page.goto('/reflow.html?data=populated');
  expect(response?.status(), 'reflow.html did not load').toBe(200);
  await page.waitForFunction(() => window.__oylReflow?.ready === true);
}

async function visit(page: Page, id: Parameters<typeof routeById>[0]): Promise<void> {
  const hash = hrefFor(routeById(id));
  const seen = await page.evaluate(async (target) => window.__oylReflow?.visit(target), hash);
  expect(seen?.routeId, `${id} did not render`).toBe(id);
}

/** #3642: one group of Settings, at its own address — where its controls are now. */
async function visitGroup(page: Page, group: SettingsGroupId): Promise<void> {
  const hash = hrefForSettingsGroup(group);
  const seen = await page.evaluate(async (target) => window.__oylReflow?.visit(target), hash);
  expect(seen?.routeId, `settings → ${group} did not render`).toBe('settings');
}

/**
 * The #316 three ways, for every element `selector` finds: its shipped
 * height (and width, when `square`), its declared floor, and its height with
 * that floor stripped through an inline style.
 */
async function threeWays(
  page: Page,
  selector: string,
  floor: { readonly height: string; readonly width?: string },
): Promise<{
  readonly count: number;
  readonly shipped: { readonly width: number; readonly height: number }[];
  readonly declared: string[];
  readonly stripped: number[];
}> {
  return page.evaluate(
    ({ selector, floor }) => {
      const elements = [...document.querySelectorAll<HTMLElement>(selector)].filter((each) =>
        each.checkVisibility(),
      );
      const shipped = elements.map((each) => {
        const box = each.getBoundingClientRect();
        return { width: box.width, height: box.height };
      });
      const declared = elements.map((each) =>
        String(getComputedStyle(each).getPropertyValue(floor.height)),
      );
      // All at once: a row of segments stretches each one to the tallest, so
      // one stripped beside floored siblings would still be held up by them.
      for (const each of elements) {
        each.style.setProperty(floor.height, '0');
        if (floor.width !== undefined) each.style.setProperty(floor.width, '0');
      }
      const stripped = elements.map((each) => each.getBoundingClientRect().height);
      for (const each of elements) {
        each.style.removeProperty(floor.height);
        if (floor.width !== undefined) each.style.removeProperty(floor.width);
      }
      return { count: elements.length, shipped, declared, stripped };
    },
    { selector, floor },
  );
}

test.describe('#994 — the section tabs', () => {
  for (const viewport of [PHONE, TABLET]) {
    test(`are segmented 44 px targets at ${String(viewport.width)}×${String(viewport.height)}`, async ({
      page,
    }) => {
      await open(page, viewport);
      await visit(page, 'activities');
      const tabs = await threeWays(page, '.oyl-subnav-link', { height: 'min-height' });
      expect(tabs.count, 'no section tab on Activities').toBeGreaterThan(1);
      for (const box of tabs.shipped) expect(box.height).toBeGreaterThanOrEqual(TARGET);
      expect(new Set(tabs.declared)).toEqual(new Set([`${String(TARGET)}px`]));
      for (const height of tabs.stripped) expect(height).toBeLessThan(TARGET);
    });
  }

  async function tabLooks(page: Page) {
    return page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.oyl-subnav-link')].map((tab) => {
        const style = getComputedStyle(tab);
        return {
          current: tab.getAttribute('aria-current') === 'page',
          background: style.backgroundColor,
          weight: style.fontWeight,
          underline: style.textDecorationLine,
          borderStyle: style.borderTopStyle,
        };
      }),
    );
  }

  test('tell the current page by a fill, a weight and an underline, not by colour alone', async ({
    page,
  }) => {
    await open(page, PHONE);
    await visit(page, 'activities');
    const looks = await tabLooks(page);
    const current = looks.filter((look) => look.current);
    const others = looks.filter((look) => !look.current);
    expect(current).toHaveLength(1);
    expect(others.length).toBeGreaterThan(0);
    for (const other of others) {
      expect(current[0]?.background).not.toBe(other.background);
      expect(Number(current[0]?.weight)).toBeGreaterThan(Number(other.weight));
      expect(other.underline).toBe('none');
    }
    expect(current[0]?.underline).toContain('underline');
  });

  test('keep the underline and gain a doubled edge under forced colours', async ({ page }) => {
    await open(page, PHONE);
    await page.emulateMedia({ forcedColors: 'active' });
    await visit(page, 'activities');
    const current = (await tabLooks(page)).find((look) => look.current);
    expect(current?.underline).toContain('underline');
    expect(current?.borderStyle).toBe('double');
  });

  test('control: without the current-page rule the current tab is like the rest', async ({
    page,
  }) => {
    await open(page, PHONE);
    await visit(page, 'activities');
    const deleted = await page.evaluate(() => {
      let count = 0;
      for (const sheet of document.styleSheets) {
        const rules = sheet.cssRules;
        for (let index = rules.length - 1; index >= 0; index -= 1) {
          const rule = rules[index];
          if (
            rule instanceof CSSStyleRule &&
            rule.selectorText === ".oyl-subnav-link[aria-current='page']".replace(/'/g, '"')
          ) {
            sheet.deleteRule(index);
            count += 1;
          }
        }
      }
      return count;
    });
    expect(deleted, 'the current-page rule was not found to delete').toBe(1);
    const looks = await tabLooks(page);
    const current = looks.find((look) => look.current);
    const other = looks.find((look) => !look.current);
    expect(current?.background).toBe(other?.background);
    expect(current?.weight).toBe(other?.weight);
    expect(current?.underline).toBe(other?.underline);
  });
});

test.describe('#994 — switches', () => {
  async function switches(page: Page) {
    return page.evaluate(() =>
      [...document.querySelectorAll<HTMLInputElement>('main input[role="switch"]')]
        .filter((each) => each.checkVisibility())
        .map((each) => {
          const box = each.getBoundingClientRect();
          const row = each.closest('label') ?? each.labels?.[0] ?? null;
          return {
            type: each.type,
            appearance: getComputedStyle(each).appearance,
            width: box.width,
            height: box.height,
            row: row?.getBoundingClientRect().height ?? 0,
          };
        }),
    );
  }

  test('Settings asks Female or Male once, and the calorie panel has no sex control (2026-11-20)', async ({
    page,
  }) => {
    // The owner's ruling on #2845: "They should be a single choice." The
    // populated harness has a store for both panels, so a second control
    // would be drawn here rather than a "no local store" notice.
    await open(page, TABLET);
    await visitGroup(page, 'you');
    await expect(
      page.getByRole('group', { name: 'Are you a female or a male rider?' }),
    ).toHaveCount(1);
    await expect(page.getByRole('radio', { name: 'Female' })).toHaveCount(1);
    await expect(page.getByRole('radio', { name: 'Male', exact: true })).toHaveCount(1);
    await expect(page.getByRole('option', { name: 'Female' })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Sex' })).toHaveCount(0);
    // The calorie panel is there, with its year, and names the choice above.
    const calories = page.locator('.oyl-calorie-inputs');
    await expect(calories.getByRole('textbox', { name: 'Year of birth' })).toHaveCount(1);
    await expect(calories.locator('dt')).toHaveText('Sex');
    await expect(calories.locator('dd')).toContainText(
      'Female, the rider you chose under Your rider',
    );
    await expect(page.getByRole('radio', { name: 'Female' })).toBeChecked();
  });

  test('every switch on Settings is a 44 × 24 track in a 44 px row', async ({ page }) => {
    await open(page, PHONE);
    // #3642: Settings' switches are in its groups, each visited in turn.
    const seen = [];
    for (const group of SETTINGS_GROUP_IDS) {
      await visitGroup(page, group);
      seen.push(...(await switches(page)));
    }
    expect(seen.length, 'no switch on Settings').toBeGreaterThanOrEqual(3);
    for (const each of seen) {
      expect(each.type).toBe('checkbox');
      expect(each.appearance).toBe('none');
      expect(each.width).toBe(TARGET);
      expect(each.height).toBe(24);
      expect(each.row).toBeGreaterThanOrEqual(TARGET);
    }
    // The engine's own accessibility tree says "switch", which is the point.
    await visitGroup(page, 'look-and-sound');
    await expect(
      page.getByRole('switch', { name: 'Announce the ride to a screen reader' }),
    ).toHaveCount(1);
  });

  test('a press turns a switch on, and the state is drawn by the thumb moving', async ({
    page,
  }) => {
    await open(page, PHONE);
    await visitGroup(page, 'look-and-sound');
    const control = page.getByRole('switch', { name: 'Announce the ride to a screen reader' });
    const before = await control.evaluate((each) => getComputedStyle(each).backgroundImage);
    await control.click();
    await expect(control).toBeChecked();
    const after = await control.evaluate((each) => getComputedStyle(each).backgroundImage);
    expect(after).not.toBe(before);
  });

  test('is handed back to the platform under forced colours', async ({ page }) => {
    await open(page, PHONE);
    await page.emulateMedia({ forcedColors: 'active' });
    let seen = 0;
    for (const group of SETTINGS_GROUP_IDS) {
      await visitGroup(page, group);
      for (const each of await switches(page)) {
        expect(each.appearance).toBe('auto');
        seen += 1;
      }
    }
    expect(seen, 'no switch on Settings').toBeGreaterThanOrEqual(3);
  });

  test('control: without the forced-colours rule the switch stays drawn by us', async ({
    page,
  }) => {
    await open(page, PHONE);
    await page.emulateMedia({ forcedColors: 'active' });
    await visitGroup(page, 'look-and-sound');
    const deleted = await page.evaluate(() => {
      let count = 0;
      for (const sheet of document.styleSheets) {
        for (const media of [...sheet.cssRules]) {
          if (!(media instanceof CSSMediaRule) || !media.conditionText.includes('forced-colors')) {
            continue;
          }
          for (let index = media.cssRules.length - 1; index >= 0; index -= 1) {
            const rule = media.cssRules[index];
            if (rule instanceof CSSStyleRule && rule.selectorText.includes('role="switch"')) {
              media.deleteRule(index);
              count += 1;
            }
          }
        }
      }
      return count;
    });
    expect(deleted).toBe(1);
    for (const each of await switches(page)) expect(each.appearance).toBe('none');
  });
});

test.describe('#946 — the menu sounds’ switch and volume', () => {
  test('each row is a 44 px target, measured three ways', async ({ page }) => {
    await open(page, PHONE);
    await visitGroup(page, 'look-and-sound');
    const toggle = page.getByRole('switch', { name: 'Play sounds in the menus' });
    await expect(toggle).toHaveCount(1);
    // The volume is offered once the sounds are on.
    await expect(page.getByRole('slider', { name: 'Menu sound volume' })).toHaveCount(0);
    await toggle.click();
    await expect(page.getByRole('slider', { name: 'Menu sound volume' })).toHaveCount(1);
    for (const selector of [
      '.oyl-menu-sounds label:has(> input[type="checkbox"])',
      '.oyl-menu-sounds input[type="range"]',
    ]) {
      const rows = await threeWays(page, selector, { height: 'min-height' });
      expect(rows.count, selector).toBe(1);
      for (const box of rows.shipped) expect(box.height, selector).toBeGreaterThanOrEqual(TARGET);
      expect(rows.declared, selector).toEqual([`${String(TARGET)}px`]);
      for (const height of rows.stripped) expect(height, selector).toBeLessThan(TARGET);
    }
  });
});

/**
 * #2234 — on Settings each volume's label sits beside its slider (centred on
 * it, to its left) or directly above it, and never below. With the label and
 * the slider as two inline boxes on one line, Chromium put the label's
 * baseline on the slider's bottom edge — a range input has no text baseline —
 * so the words hung at the bottom of the 44 px slider, below its thumb.
 *
 * `label[for]` is what ties each label to its slider, so the label measured is
 * the one the slider's accessible name comes from.
 */
test.describe('#2234 — the Settings volume labels sit beside or above their slider', () => {
  const UPRIGHT_PHONE = { width: 412, height: 915 };
  const SLIDERS = ['Sound volume', 'Menu sound volume', 'Music volume'] as const;
  /** Rounding in a centred flex row; the defect was 16 px. */
  const SLACK = 1;

  for (const viewport of [TABLET, UPRIGHT_PHONE]) {
    test(`at ${String(viewport.width)}×${String(viewport.height)}`, async ({ page }) => {
      await open(page, viewport);
      await visitGroup(page, 'look-and-sound');
      // The menu sounds' volume is offered once they are on (#946).
      await page.getByRole('switch', { name: 'Play sounds in the menus' }).click();
      for (const name of SLIDERS) {
        const slider = page.getByRole('slider', { name, exact: true });
        await expect(slider, name).toHaveCount(1);
        await slider.scrollIntoViewIfNeeded();
        const boxes = await slider.evaluate((input) => {
          const label = document.querySelector(`label[for="${input.id}"]`);
          if (label === null) return undefined;
          // The label's WORDS, not its box: a label stretched to the row's
          // height is centred on the slider while its text sits at the top.
          const words = document.createRange();
          words.selectNodeContents(label);
          return {
            label: words.getBoundingClientRect().toJSON() as DOMRect,
            slider: input.getBoundingClientRect().toJSON() as DOMRect,
          };
        });
        expect(boxes, `${name}: no label[for] names it`).toBeDefined();
        if (boxes === undefined) continue;
        const { label, slider: range } = boxes;
        const middle = (box: DOMRect): number => box.top + box.height / 2;
        const beside =
          label.right <= range.left + SLACK && Math.abs(middle(label) - middle(range)) <= SLACK;
        const above = label.bottom <= range.top + SLACK;
        expect(
          beside || above,
          `${name}: label ${JSON.stringify(label)} is neither beside nor above slider ${JSON.stringify(range)}`,
        ).toBe(true);
      }
    });
  }
});

test.describe('#994 — steppers', () => {
  test('every step button on Settings is a 44 × 44 target, measured three ways', async ({
    page,
  }) => {
    await open(page, PHONE);
    await visitGroup(page, 'you');
    const steps = await threeWays(page, '.oyl-stepper__step', {
      height: 'min-block-size',
      width: 'min-inline-size',
    });
    expect(steps.count, 'no step button on Settings').toBeGreaterThanOrEqual(2);
    for (const box of steps.shipped) {
      expect(box.height).toBeGreaterThanOrEqual(TARGET);
      expect(box.width).toBeGreaterThanOrEqual(TARGET);
    }
    expect(new Set(steps.declared)).toEqual(new Set([`${String(TARGET)}px`]));
    for (const height of steps.stripped) expect(height).toBeLessThan(TARGET);
  });

  test('a press on + moves the weight box, which still takes typing', async ({ page }) => {
    await open(page, PHONE);
    await visitGroup(page, 'you');
    const box = page.locator('#oyl-rider-mass');
    await box.fill('62');
    await page.getByRole('button', { name: 'Increase weight' }).click();
    await expect(box).toHaveValue('62.5');
    await page.getByRole('button', { name: 'Decrease weight' }).click();
    await page.getByRole('button', { name: 'Decrease weight' }).click();
    await expect(box).toHaveValue('61.5');
  });
});

test.describe('#994 — the riding position', () => {
  test('is three segments, each a 44 px target measured three ways', async ({ page }) => {
    await open(page, PHONE);
    await visit(page, 'game');
    // #3647: the position is inside *Your ride*'s Advanced, closed on a new device.
    await page.locator('details.oyl-advanced > summary').click();
    const segments = await threeWays(page, '.oyl-game__position label', {
      height: 'min-height',
    });
    expect(segments.count).toBe(3);
    for (const box of segments.shipped) expect(box.height).toBeGreaterThanOrEqual(TARGET);
    expect(new Set(segments.declared)).toEqual(new Set([`${String(TARGET)}px`]));
    for (const height of segments.stripped) expect(height).toBeLessThan(TARGET);
  });
});

test.describe('#994 — drop zones', () => {
  async function zone(page: Page) {
    return page.evaluate(() => {
      const found = document.querySelector<HTMLElement>('main .oyl-drop');
      const hint = found?.querySelector<HTMLElement>('.oyl-drop__hint');
      return {
        border: found === null || found === undefined ? '' : getComputedStyle(found).borderTopStyle,
        hintShown: hint?.checkVisibility() ?? false,
      };
    });
  }

  test('is drawn on a tablet, and is nothing on a phone, which has nothing to drag', async ({
    page,
  }) => {
    await open(page, TABLET);
    await visit(page, 'routes');
    expect(await zone(page)).toEqual({ border: 'dashed', hintShown: true });
    await page.setViewportSize(PHONE);
    expect(await zone(page)).toEqual({ border: 'none', hintShown: false });
  });

  test('hands a dropped file to the input, as though it was chosen', async ({ page }) => {
    await open(page, TABLET);
    await visit(page, 'routes');
    const chosen = await page.evaluate(() => {
      const target = document.querySelector('main .oyl-drop');
      const transfer = new DataTransfer();
      transfer.items.add(new File(['<gpx/>'], 'circuit.gpx', { type: 'application/gpx+xml' }));
      for (const type of ['dragenter', 'dragover', 'drop']) {
        target?.dispatchEvent(
          new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: transfer }),
        );
      }
      const input = target?.querySelector<HTMLInputElement>('input[type="file"]');
      return [...(input?.files ?? [])].map((file) => file.name);
    });
    expect(chosen).toEqual(['circuit.gpx']);
  });

  test('hands a single-file input only the first of several dropped files, as its picker would', async ({
    page,
  }) => {
    await open(page, TABLET);
    await visit(page, 'routes');
    const chosen = await page.evaluate(() => {
      const target = document.querySelector('main .oyl-drop');
      const transfer = new DataTransfer();
      for (const name of ['first.gpx', 'second.gpx']) {
        transfer.items.add(new File(['<gpx/>'], name, { type: 'application/gpx+xml' }));
      }
      target?.dispatchEvent(
        new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }),
      );
      const input = target?.querySelector<HTMLInputElement>('input[type="file"]');
      return { multiple: input?.multiple, names: [...(input?.files ?? [])].map((f) => f.name) };
    });
    expect(chosen).toEqual({ multiple: false, names: ['first.gpx'] });
  });
});

test.describe('#1030 — a file input drawn as a button, with what was chosen as a chip', () => {
  /** The Routes import's picker, as drawn: what the eye sees and what a press lands on. */
  async function picker(page: Page) {
    return page.evaluate(() => {
      const input = document.querySelector<HTMLInputElement>('main #route-file');
      const button = input?.parentElement?.querySelector<HTMLElement>('.oyl-file__button');
      if (input === null || input === undefined || button === null || button === undefined) {
        return undefined;
      }
      // In the middle of the viewport, clear of a phone's bottom navigation:
      // a point outside the viewport hit-tests nothing.
      button.scrollIntoView({ block: 'center' });
      const inputBox = input.getBoundingClientRect();
      const buttonBox = button.getBoundingClientRect();
      const centreX = buttonBox.left + buttonBox.width / 2;
      const centreY = buttonBox.top + buttonBox.height / 2;
      return {
        inputOpacity: getComputedStyle(input).opacity,
        buttonShown: button.checkVisibility(),
        buttonWords: button.textContent,
        buttonBackground: getComputedStyle(button).backgroundColor,
        pressLandsOnInput: document.elementFromPoint(centreX, centreY) === input,
        inputCoversButton:
          Math.abs(inputBox.left - buttonBox.left) <= 1 &&
          Math.abs(inputBox.top - buttonBox.top) <= 1 &&
          inputBox.width + 1 >= buttonBox.width &&
          inputBox.height + 1 >= buttonBox.height,
        height: buttonBox.height,
      };
    });
  }

  for (const viewport of [PHONE, TABLET]) {
    test(`hides the browser's own picker and draws a button the input covers at ${String(viewport.width)}×${String(viewport.height)}`, async ({
      page,
    }) => {
      await open(page, viewport);
      await visit(page, 'routes');
      const drawn = await picker(page);
      expect(drawn, 'no file picker on Routes').toBeDefined();
      expect(drawn?.inputOpacity).toBe('0');
      expect(drawn?.buttonShown).toBe(true);
      expect(drawn?.buttonWords).toBe('Choose file');
      expect(drawn?.buttonBackground).not.toBe('rgba(0, 0, 0, 0)');
      expect(drawn?.pressLandsOnInput).toBe(true);
      expect(drawn?.inputCoversButton).toBe(true);
      expect(drawn?.height).toBeGreaterThanOrEqual(TARGET);
    });
  }

  test('#1038 — the engine names the input with its label and the words on its button (SC 2.5.3)', async ({
    page,
  }) => {
    await open(page, PHONE);
    await visit(page, 'routes');
    // The name Chromium itself computes — what a screen reader and speech
    // input are handed — rather than `a11y/audit.ts`' model of it.
    const session = await page.context().newCDPSession(page);
    await session.send('DOM.enable');
    await session.send('Accessibility.enable');
    const { root } = await session.send('DOM.getDocument');
    const { nodeId } = await session.send('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: 'main #route-file',
    });
    const { nodes } = await session.send('Accessibility.getPartialAXTree', {
      nodeId,
      fetchRelatives: false,
    });
    const name: unknown = nodes.find((node) => node.ignored !== true)?.name?.value;
    expect(name).toBe('Route file Choose file');
    // The control: without the name's second half, the words on the button
    // are not in it.
    await page.evaluate(() => {
      const input = document.querySelector('main #route-file');
      const label = input?.getAttribute('aria-labelledby')?.split(' ')[0] ?? '';
      input?.setAttribute('aria-labelledby', label);
    });
    const { nodes: without } = await session.send('Accessibility.getPartialAXTree', {
      nodeId,
      fetchRelatives: false,
    });
    const nameWithout: unknown = without.find((node) => node.ignored !== true)?.name?.value;
    expect(nameWithout).toBe('Route file');
  });

  test('is a 44 px target that the floor holds up, the #316 three ways', async ({ page }) => {
    await open(page, PHONE);
    await visit(page, 'routes');
    // The input is out of the flow, so the button is the box a press lands in:
    // its floor stripped, the input must shrink with it.
    const measured = await page.evaluate(() => {
      const button = document.querySelector<HTMLElement>('main .oyl-file__button');
      const input = document.querySelector<HTMLElement>('main .oyl-file__input');
      const shipped = input?.getBoundingClientRect().height ?? 0;
      const declared = button === null ? '' : getComputedStyle(button).minHeight;
      button?.style.setProperty('min-height', '0');
      const stripped = input?.getBoundingClientRect().height ?? 0;
      button?.style.removeProperty('min-height');
      return { shipped, declared, stripped };
    });
    expect(measured.shipped).toBeGreaterThanOrEqual(TARGET);
    expect(measured.declared).toBe(`${String(TARGET)}px`);
    expect(measured.stripped).toBeLessThan(TARGET);
  });

  test('a press on the button is a trusted press on the input', async ({ page }) => {
    await open(page, PHONE);
    await visit(page, 'routes');
    // A real pointer press at the BUTTON's centre, not a click on an element:
    // what is under that point is what takes it. What is asserted is that the
    // INPUT receives a trusted click there, which is what opens the platform's
    // picker. Waiting for Playwright's `filechooser` instead passed on a Mac
    // and timed out twice on the Linux runner (runs 37083214238, 37085293517)
    // with the hit-test above green, so it is not the claim this case makes.
    const button = page.locator('main .oyl-file__button').first();
    await button.evaluate((element) => {
      element.scrollIntoView({ block: 'center' });
      const input = element.parentElement?.querySelector('input');
      input?.addEventListener(
        'click',
        (event) => {
          event.preventDefault();
          document.body.dataset['oylFileClick'] = event.isTrusted ? 'trusted' : 'synthetic';
        },
        { once: true },
      );
    });
    const box = await button.boundingBox();
    if (box === null) throw new Error('the button has no box');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    expect(await page.evaluate(() => document.body.dataset['oylFileClick'])).toBe('trusted');
  });

  test('draws a press on the input as the secondary button’s pressed state, apart from hover', async ({
    page,
  }) => {
    await open(page, PHONE);
    await visit(page, 'routes');
    // `:active` forced on the INPUT through the protocol, with no pointer over
    // it, so what is read is the pressed rule alone — a mouse press also
    // hovers, and the hover rule would paint the same fill on its own.
    const session = await page.context().newCDPSession(page);
    await session.send('DOM.enable');
    await session.send('CSS.enable');
    const { root } = await session.send('DOM.getDocument');
    const { nodeId } = await session.send('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: 'main #route-file',
    });
    const fill = async (): Promise<string> =>
      page.evaluate(() => {
        const button = document.querySelector<HTMLElement>('main #route-file + .oyl-file__button');
        return button === null ? '' : getComputedStyle(button).backgroundColor;
      });
    const force = async (state: readonly string[]): Promise<void> => {
      await session.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [...state] });
    };
    const resting = await fill();
    await force(['hover']);
    const hovered = await fill();
    await force(['active']);
    const pressed = await fill();
    await force([]);
    expect(hovered).not.toBe(resting);
    // The secondary kind's pressed fill is its hover fill (`theme.css` §#688).
    expect(pressed).toBe(hovered);
  });

  test('draws the input’s keyboard focus on the button, and not without its rule', async ({
    page,
  }) => {
    await open(page, PHONE);
    await visit(page, 'routes');
    const ring = async (): Promise<string> => {
      await page.keyboard.press('Shift');
      await page.locator('main #route-file').focus();
      return page.evaluate(() => {
        const button = document.querySelector<HTMLElement>('main #route-file + .oyl-file__button');
        return button === null ? '' : getComputedStyle(button).outlineStyle;
      });
    };
    expect(await ring()).toBe('solid');
    const deleted = await page.evaluate(() => {
      let count = 0;
      for (const sheet of document.styleSheets) {
        for (let index = sheet.cssRules.length - 1; index >= 0; index -= 1) {
          const rule = sheet.cssRules[index];
          if (
            rule instanceof CSSStyleRule &&
            rule.selectorText === '.oyl-file__input:focus-visible + .oyl-file__button'
          ) {
            sheet.deleteRule(index);
            count += 1;
          }
        }
      }
      return count;
    });
    expect(deleted, 'the focus rule was not found to delete').toBe(1);
    await page.locator('main h1').focus();
    expect(await ring()).toBe('none');
  });

  test('shows the chosen file as a chip, whose remove empties the input and returns focus', async ({
    page,
  }) => {
    await open(page, TABLET);
    await visit(page, 'routes');
    await page.locator('main #route-file').setInputFiles({
      name: 'circuit.gpx',
      mimeType: 'application/gpx+xml',
      buffer: Buffer.from('<gpx/>'),
    });
    const chip = page.locator('main .oyl-file__chip');
    await expect(chip).toHaveText('circuit.gpx');
    const remove = chip.getByRole('button', { name: 'Remove circuit.gpx' });
    const box = await remove.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(TARGET);
    expect(box?.height).toBeGreaterThanOrEqual(TARGET);
    // The drop zone stays round it.
    expect(await zone(page)).toEqual({ border: 'dashed', hintShown: true });
    await remove.click();
    await expect(chip).toHaveCount(0);
    const after = await page.evaluate(() => ({
      files: document.querySelector<HTMLInputElement>('main #route-file')?.files?.length,
      focused: document.activeElement?.id,
    }));
    expect(after).toEqual({ files: 0, focused: 'route-file' });
  });

  async function zone(page: Page) {
    return page.evaluate(() => {
      const found = document.querySelector<HTMLElement>('main .oyl-drop');
      const hint = found?.querySelector<HTMLElement>('.oyl-drop__hint');
      return {
        border: found === null || found === undefined ? '' : getComputedStyle(found).borderTopStyle,
        hintShown: hint?.checkVisibility() ?? false,
      };
    });
  }
});

/*
 * #2304: the built-in workouts' three filters on Workouts are 48 px targets,
 * the issue's own floor (`theme.css` §"THE BUILT-IN WORKOUTS' FILTERS"), four
 * over every other select and checkbox row. Measured #316's three ways, and
 * the filter is the address: Back undoes the last one and a reload keeps it.
 */
test.describe('#2304 — the built-in workouts’ filters', () => {
  const FILTER_TARGET = 48;
  const FILTERS = '.oyl-filters select, .oyl-filters label:has(> input[type="checkbox"])';

  /** Workouts with the built-ins as its list: `#/workouts?list=built-in`. */
  async function builtIns(page: Page): Promise<void> {
    const seen = await page.evaluate(
      async (target) => window.__oylReflow?.visit(target),
      '#/workouts?list=built-in',
    );
    expect(seen?.routeId, 'workouts did not render').toBe('workouts');
  }

  for (const viewport of [PHONE, TABLET]) {
    test(`are 48 px targets at ${String(viewport.width)}×${String(viewport.height)}`, async ({
      page,
    }) => {
      await open(page, viewport);
      await builtIns(page);
      const filters = await threeWays(page, FILTERS, { height: 'min-height' });
      expect(filters.count, 'not the three filters').toBe(3);
      for (const box of filters.shipped) expect(box.height).toBeGreaterThanOrEqual(FILTER_TARGET);
      expect(new Set(filters.declared)).toEqual(new Set([`${String(FILTER_TARGET)}px`]));
      for (const height of filters.stripped) expect(height).toBeLessThan(FILTER_TARGET);
    });
  }

  test('change which cards render, and Back and a reload keep the address’s filter', async ({
    page,
  }) => {
    await open(page, PHONE);
    await builtIns(page);
    const cards = page.locator('main [data-oyl-built-in]');
    const every = await cards.count();
    expect(every, 'no built-in on Workouts').toBeGreaterThan(10);

    await page.getByLabel('Category').selectOption('sweet-spot');
    await expect(cards).toHaveCount(6);
    await page.getByLabel('Length').selectOption('45');
    await expect(cards.locator('a')).toHaveText([
      'Sweet spot, rising block',
      'Sweet spot, one long block',
    ]);

    await page.goBack();
    await expect(cards).toHaveCount(6);
    await expect(page.getByLabel('Length')).toHaveValue('');

    await page.reload();
    await page.waitForFunction(() => window.__oylReflow?.ready === true);
    await expect(cards).toHaveCount(6);
    await expect(page.getByLabel('Category')).toHaveValue('sweet-spot');
  });
});

/*
 * #2305: the tailor pane's controls are 48 px targets too — the length select,
 * the steppers' buttons and boxes, and *Save a copy* (`theme.css` §"THE TAILOR
 * PANE") — measured #316's three ways on a built-in chosen by its address.
 */
test.describe('#2305 — the tailor pane’s controls', () => {
  const TAILOR_TARGET = 48;

  for (const viewport of [PHONE, TABLET]) {
    test(`are 48 px targets at ${String(viewport.width)}×${String(viewport.height)}`, async ({
      page,
    }) => {
      await open(page, viewport);
      const seen = await page.evaluate(
        async (target) => window.__oylReflow?.visit(target),
        '#/workouts/selected/built-in%3Asweet-spot-3x12',
      );
      expect(seen?.routeId).toBe('workouts');
      await expect(page.locator('main [data-oyl-built-in-detail]')).toBeVisible();
      const controls = await threeWays(
        page,
        '.oyl-tailor select, .oyl-tailor .oyl-stepper__step, .oyl-tailor .oyl-stepper > input, ' +
          '.oyl-tailor__save .oyl-button',
        { height: 'min-height' },
      );
      // The length select, three steppers of two buttons and a box, Ride it and Save a copy.
      expect(controls.count).toBe(12);
      for (const box of controls.shipped) expect(box.height).toBeGreaterThanOrEqual(TAILOR_TARGET);
      expect(new Set(controls.declared)).toEqual(new Set([`${String(TAILOR_TARGET)}px`]));
      for (const height of controls.stripped) expect(height).toBeLessThan(TAILOR_TARGET);
    });
  }
});

/*
 * The owner's ruling of 2026-11-07 on #2305, measured where the rider saw it:
 * (c) on the tablet each tailor label stands the design system's small gap
 * (`--oyl-space-sm`, 8 px) clear of the control beside it, where "Recovery
 * between repeats, seconds" touched its − button; (e) on a phone the
 * preview's Shape sentence takes the facts' whole row, not their left column.
 */
test.describe('#2305 — the tailor pane after the owner’s ruling of 2026-11-07', () => {
  const GAP = 8;

  async function openSweetSpot(page: Page, viewport: { width: number; height: number }) {
    await open(page, viewport);
    const seen = await page.evaluate(
      async (target) => window.__oylReflow?.visit(target),
      '#/workouts/selected/built-in%3Asweet-spot-3x12',
    );
    expect(seen?.routeId).toBe('workouts');
    await expect(page.locator('main [data-oyl-built-in-detail]')).toBeVisible();
  }

  test('(c) every label stands clear of its control at 1280×800', async ({ page }) => {
    await openSweetSpot(page, TABLET);
    const gaps = await page.evaluate(() =>
      [...document.querySelectorAll('main .oyl-tailor__field')].map((field) => {
        const label = field.querySelector('label');
        const control = label?.nextElementSibling;
        if (label === null || label === undefined || control === null || control === undefined) {
          return { name: field.textContent, gap: Number.NaN, sameLine: false };
        }
        const a = label.getBoundingClientRect();
        // The stepper's − button, or the select: the first thing beside the label.
        const first = control.classList.contains('oyl-stepper')
          ? control.firstElementChild
          : control;
        const b = (first ?? control).getBoundingClientRect();
        const sameLine = b.top < a.bottom && a.top < b.bottom;
        return { name: label.textContent, gap: b.left - a.right, sameLine };
      }),
    );
    expect(gaps.map((each) => each.name)).toEqual([
      'Length',
      'Intensity, % easier or harder',
      'Repeats',
      'Recovery between repeats, seconds',
    ]);
    for (const each of gaps) {
      expect(each.sameLine, `${String(each.name)} beside its control`).toBe(true);
      expect(each.gap, `${String(each.name)}`).toBeGreaterThanOrEqual(GAP - 0.5);
    }
  });

  test('(e) the Shape sentence takes the whole row at 412×915', async ({ page }) => {
    await openSweetSpot(page, { width: 412, height: 915 });
    const widths = await page.evaluate(() => {
      const facts = document.querySelector('main [data-oyl-tailor-preview] dl');
      const shape = [...(facts?.querySelectorAll('dt') ?? [])].find(
        (each) => each.textContent === 'Shape',
      )?.nextElementSibling;
      return {
        facts: facts?.getBoundingClientRect().width ?? 0,
        shape: shape?.getBoundingClientRect().width ?? 0,
      };
    });
    expect(widths.facts).toBeGreaterThan(0);
    expect(widths.shape).toBeGreaterThanOrEqual(widths.facts - 1);
  });
});

/**
 * #3641's `AdvancedOptions`, alone at the top of Settings
 * (`reflow-harness.tsx` `?control=advanced`), before any product screen uses
 * it: the 48 px row the #316 three ways, the wrap at twice the text size, the
 * keyboard, the marker's motion and the sticky header — each layout claim with
 * its declaration stripped as the control. The sticky-header walk runs twice:
 * on About, where the document scrolls, and in Settings' detail pane, which
 * scrolls on its own at two panes (#3642).
 */
test.describe('#3641 — the Advanced disclosure', () => {
  const ROW = 48;
  const SUMMARY = '.oyl-advanced > summary';

  async function openAdvanced(
    page: Page,
    viewport: { width: number; height: number },
    route: Parameters<typeof routeById>[0] = 'settings',
  ): Promise<void> {
    await page.setViewportSize(viewport);
    const response = await page.goto('/reflow.html?data=populated&control=advanced');
    expect(response?.status(), 'reflow.html did not load').toBe(200);
    await page.waitForFunction(() => window.__oylReflow?.ready === true);
    await visit(page, route);
    await expect(page.locator(SUMMARY)).toHaveCount(1);
  }

  for (const viewport of [PHONE, TABLET]) {
    test(`is a full-width row at least 48 px tall, measured three ways, at ${String(viewport.width)}×${String(viewport.height)}`, async ({
      page,
    }) => {
      await openAdvanced(page, viewport);
      const asShipped = await page.locator(SUMMARY).boundingBox();
      expect(asShipped?.height ?? 0).toBeGreaterThanOrEqual(ROW);
      // One line, where the floor and not the words holds the row up: the
      // issue's sentence takes two lines on a phone, which stand 48 px tall
      // with no floor at all.
      await page.evaluate((selector) => {
        const words = document.querySelector(`${selector} > span:nth-of-type(2)`);
        if (words === null) throw new Error('no words in the summary');
        words.textContent = ': wind';
      }, SUMMARY);
      const row = await threeWays(page, SUMMARY, { height: 'min-block-size' });
      expect(row.count).toBe(1);
      for (const box of row.shipped) expect(box.height).toBeGreaterThanOrEqual(ROW);
      expect(row.declared).toEqual([`${String(ROW)}px`]);
      for (const height of row.stripped) expect(height).toBeLessThan(ROW);
      const widths = await page.evaluate((selector) => {
        const summary = document.querySelector(selector);
        const details = summary?.parentElement;
        if (summary == null || details == null) throw new Error('no Advanced disclosure');
        return {
          summary: summary.getBoundingClientRect().width,
          details: details.getBoundingClientRect().width,
        };
      }, SUMMARY);
      expect(widths.summary).toBeGreaterThan(0);
      expect(Math.abs(widths.summary - widths.details)).toBeLessThan(0.5);
    });
  }

  test('at twice the text size the row grows and wraps, and nothing is clipped or wider than the page', async ({
    page,
  }) => {
    await openAdvanced(page, PHONE);
    const read = () =>
      page.evaluate((selector) => {
        const summary = document.querySelector<HTMLElement>(selector);
        const words = summary?.querySelector(':scope > span:nth-of-type(2)');
        if (summary == null || words == null) throw new Error('no Advanced disclosure');
        return {
          height: summary.getBoundingClientRect().height,
          clipped: summary.scrollHeight - summary.clientHeight,
          lines: words.getClientRects().length,
          sideways: summary.scrollWidth - summary.clientWidth,
          right: Math.max(
            summary.getBoundingClientRect().right,
            summary.parentElement?.getBoundingClientRect().right ?? 0,
          ),
          pageWidth: document.documentElement.clientWidth,
        };
      }, SUMMARY);
    const normal = await read();
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    const twice = await read();
    expect(twice.height).toBeGreaterThan(normal.height);
    expect(twice.lines, 'the summary did not wrap at twice the size').toBeGreaterThan(1);
    expect(twice.clipped).toBeLessThanOrEqual(0);
    expect(twice.sideways).toBeLessThanOrEqual(0);
    expect(twice.right).toBeLessThanOrEqual(twice.pageWidth);
  });

  test('Enter and Space both toggle it, focus stays on the summary, and Tab goes inside', async ({
    page,
  }) => {
    await openAdvanced(page, TABLET);
    const open = () =>
      page.evaluate(() => document.querySelector<HTMLDetailsElement>('.oyl-advanced')?.open);
    const focused = () =>
      page.evaluate(
        (selector) => document.activeElement === document.querySelector(selector),
        SUMMARY,
      );
    await page.locator(SUMMARY).focus();
    expect(await open()).toBe(false);
    await page.keyboard.press('Enter');
    await expect.poll(open).toBe(true);
    expect(await focused()).toBe(true);
    await page.keyboard.press('Space');
    await expect.poll(open).toBe(false);
    expect(await focused()).toBe(true);
    await page.keyboard.press('Space');
    await expect.poll(open).toBe(true);
    await page.keyboard.press('Tab');
    expect(
      await page.evaluate(
        () => document.activeElement === document.querySelector('.oyl-advanced__panel input'),
      ),
    ).toBe(true);
  });

  test('turns its marker on the motion tokens, and not at all under reduced motion', async ({
    page,
  }) => {
    const marker = () =>
      page.evaluate((selector) => {
        const summary = document.querySelector(selector);
        if (summary === null) throw new Error('no Advanced disclosure');
        const style = getComputedStyle(summary, '::before');
        return {
          duration: style.transitionDuration,
          property: style.transitionProperty,
          turned: style.transform !== 'none',
        };
      }, SUMMARY);
    await openAdvanced(page, TABLET);
    expect(await marker()).toEqual({ duration: '0.12s', property: 'transform', turned: false });
    await page.locator(SUMMARY).click();
    await expect.poll(async () => (await marker()).turned).toBe(true);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(Number.parseFloat((await marker()).duration)).toBeLessThan(0.001);
  });

  /**
   * #990's walk, for this one summary: the page scrolled until the summary's
   * top is 10 px under the sticky header's bottom edge and the rest of it
   * showing below it, focus on the next control without scrolling, and
   * Shift+Tab back. Chromium aligns a control it can partly see to the
   * nearest edge — the top, less the document's scroll padding and the
   * summary's own margin — where it would centre one it cannot see at all,
   * which no margin moves. The 48 px header covers a 48 px summary whose top
   * is above the viewport entirely, so the start is measured from the
   * header's edge, not the viewport's. Returns how far the summary's top is
   * below the sticky header's bottom.
   */
  async function shiftTabBack(page: Page): Promise<number> {
    await page.evaluate((selector) => {
      const summary = document.querySelector<HTMLElement>(selector);
      if (summary === null) throw new Error('no Advanced disclosure');
      const controls = [
        ...document.querySelectorAll<HTMLElement>(
          'main input, main select, main textarea, main button, main a[href], main summary',
        ),
      ].filter((each) => each.tabIndex >= 0 && each.checkVisibility());
      const next = controls[controls.indexOf(summary) + 1];
      if (next === undefined) throw new Error('nothing after the summary');
      const header = document.querySelector('.oyl-header');
      if (header === null) throw new Error('no header');
      const under = () =>
        header.getBoundingClientRect().bottom - summary.getBoundingClientRect().top;
      window.scrollTo(0, window.scrollY + 10 - under());
      if (Math.abs(under() - 10) > 0.5) throw new Error('the page did not scroll');
      next.focus({ preventScroll: true });
    }, SUMMARY);
    await page.keyboard.press('Shift+Tab');
    return page.evaluate((selector) => {
      const summary = document.querySelector(selector);
      const header = document.querySelector('.oyl-header');
      if (summary === null || header === null) throw new Error('no summary or no header');
      if (document.activeElement !== summary) throw new Error('Shift+Tab did not reach it');
      if (getComputedStyle(header).position !== 'sticky') throw new Error('no sticky header');
      return summary.getBoundingClientRect().top - header.getBoundingClientRect().bottom;
    }, SUMMARY);
  }

  /**
   * The document walk runs on About: since #3642 Settings is a list–detail
   * route whose detail pane scrolls on its own at this width, so its document
   * barely moves. About is a page of sections, the harness puts the
   * disclosure at its top (`?control=advanced`), and the page under it is
   * taller than the viewport — so the claim measured is the component's,
   * against the document's own `scroll-padding-top`.
   */
  test('reached by Shift+Tab with the page scrolled, it stands clear below the sticky header', async ({
    page,
  }) => {
    await openAdvanced(page, TABLET, 'about');
    // The margin is a rem; under that, it is not the margin doing it.
    expect(await shiftTabBack(page)).toBeGreaterThanOrEqual(15);
  });

  test('the control — with its scroll margin stripped, it is no longer clear of the header', async ({
    page,
  }) => {
    await openAdvanced(page, TABLET, 'about');
    await stripScrollMargin(page);
    expect(await shiftTabBack(page)).toBeLessThan(1);
  });

  async function stripScrollMargin(page: Page): Promise<void> {
    await page.evaluate((selector) => {
      document
        .querySelector<HTMLElement>(selector)
        ?.style.setProperty('scroll-margin-block-start', '0');
    }, SUMMARY);
  }

  /**
   * The same walk inside Settings' detail pane, which is where a disclosure on
   * a list–detail route scrolls at this width (#3642): the pane scrolled until
   * the summary's top is 10 px above the pane's, focus on the next control
   * without scrolling, and Shift+Tab back. Settings has no `AdvancedOptions`
   * of its own yet (#3643 places one); the harness's is the real component,
   * and at this width it lands inside the detail pane. Returns where the
   * summary ended up against the pane and against the sticky header.
   */
  async function shiftTabBackInPane(
    page: Page,
  ): Promise<{ belowPaneTop: number; abovePaneBottom: number; belowHeader: number }> {
    await page.evaluate((selector) => {
      const summary = document.querySelector<HTMLElement>(selector);
      if (summary === null) throw new Error('no Advanced disclosure');
      const pane = summary.closest<HTMLElement>('.oyl-list-detail__detail');
      if (pane === null) throw new Error('the summary is not in the detail pane');
      const controls = [
        ...pane.querySelectorAll<HTMLElement>('input, select, textarea, button, a[href], summary'),
      ].filter((each) => each.tabIndex >= 0 && each.checkVisibility());
      const next = controls[controls.indexOf(summary) + 1];
      if (next === undefined) throw new Error('nothing after the summary');
      const above = () => pane.getBoundingClientRect().top - summary.getBoundingClientRect().top;
      pane.scrollTop += 10 - above();
      if (Math.abs(above() - 10) > 0.5) throw new Error('the pane did not scroll');
      next.focus({ preventScroll: true });
    }, SUMMARY);
    await page.keyboard.press('Shift+Tab');
    return page.evaluate((selector) => {
      const summary = document.querySelector(selector);
      const pane = summary?.closest('.oyl-list-detail__detail');
      const header = document.querySelector('.oyl-header');
      if (summary == null || pane == null || header === null) {
        throw new Error('no summary, no pane or no header');
      }
      if (document.activeElement !== summary) throw new Error('Shift+Tab did not reach it');
      if (getComputedStyle(header).position !== 'sticky') throw new Error('no sticky header');
      const box = summary.getBoundingClientRect();
      const paneBox = pane.getBoundingClientRect();
      return {
        belowPaneTop: box.top - paneBox.top,
        abovePaneBottom: paneBox.bottom - box.bottom,
        belowHeader: box.top - header.getBoundingClientRect().bottom,
      };
    }, SUMMARY);
  }

  test('on Settings at two panes, reached by Shift+Tab in the scrolled detail pane, it is wholly in the pane and clear of the header', async ({
    page,
  }) => {
    await openAdvanced(page, TABLET);
    const at = await shiftTabBackInPane(page);
    // The pane's own edge is where Chromium aligns it; the rem of margin is
    // what keeps it clear of that edge, and so of the header above the pane.
    expect(at.belowPaneTop).toBeGreaterThanOrEqual(15);
    expect(at.abovePaneBottom).toBeGreaterThanOrEqual(0);
    expect(at.belowHeader).toBeGreaterThanOrEqual(15);
  });

  test('the control — in the detail pane with its scroll margin stripped, it sits on the pane edge', async ({
    page,
  }) => {
    await openAdvanced(page, TABLET);
    await stripScrollMargin(page);
    expect((await shiftTabBackInPane(page)).belowPaneTop).toBeLessThan(1);
  });
});

/**
 * #3643: the Ride screen group with its *Advanced* disclosure closed, as a new
 * device opens it. On a phone the group's first control stands above the fold
 * by `controls-first.browser.spec.ts` §`FOLD_MARGIN_PIXELS` and comes before
 * the disclosure; on the tablet the disclosure's summary is on the first
 * screen of the detail pane, so a rider sees there is more without scrolling.
 */
test.describe('#3643 — the Ride screen group with its Advanced disclosure', () => {
  const FOLD_MARGIN_PIXELS = 50;
  const SUMMARY = 'main details[data-oyl-advanced="settings-ride-screen"] > summary';

  test('on a phone its first control is above the fold, before the disclosure', async ({
    page,
  }) => {
    await open(page, PHONE);
    const seen = await page.evaluate(
      async (target) => window.__oylReflow?.visit(target),
      hrefForSettingsGroup('ride-screen'),
    );
    expect(seen?.routeId).toBe('settings');
    const control = seen?.firstControl ?? null;
    if (control === null || seen === undefined) throw new Error('no first control');
    console.log(
      `[#3643] 390×844 ride-screen: first control ${control.description} at ${control.top.toFixed(0)}, ` +
        `fold ${seen.fold.toFixed(0)}, margin ${(seen.fold - control.top).toFixed(0)} px`,
    );
    expect(seen.fold - control.top).toBeGreaterThan(FOLD_MARGIN_PIXELS);
    const order = await page.evaluate((selector) => {
      const summary = document.querySelector(selector);
      const first = [
        ...document.querySelectorAll<HTMLElement>(
          'main [data-oyl-pane="detail"] :is(input, select, textarea, button)',
        ),
      ].find((each) => each.checkVisibility());
      if (summary === null || first === undefined) throw new Error('no summary or no control');
      return {
        closed: !(summary.parentElement as HTMLDetailsElement).open,
        legend: first.closest('fieldset')?.querySelector('legend')?.textContent ?? '',
        controlTop: first.getBoundingClientRect().top,
        summaryTop: summary.getBoundingClientRect().top,
      };
    }, SUMMARY);
    expect(order.closed).toBe(true);
    expect(order.legend).toBe('Layout');
    expect(order.controlTop).toBeLessThan(order.summaryTop);
  });

  test('on the tablet the summary is on the first screen of the detail pane', async ({ page }) => {
    await open(page, TABLET);
    await visitGroup(page, 'ride-screen');
    const at = await page.evaluate((selector) => {
      const summary = document.querySelector(selector);
      const pane = summary?.closest('[data-oyl-pane="detail"]');
      if (summary == null || pane == null) throw new Error('no summary in the detail pane');
      return {
        bottom: summary.getBoundingClientRect().bottom,
        paneBottom: Math.min(pane.getBoundingClientRect().bottom, window.innerHeight),
        scrolled: pane.scrollTop,
      };
    }, SUMMARY);
    console.log(
      `[#3643] 1280×800 ride-screen: summary bottom ${at.bottom.toFixed(0)}, ` +
        `pane bottom ${at.paneBottom.toFixed(0)}`,
    );
    expect(at.scrolled).toBe(0);
    expect(at.bottom).toBeLessThanOrEqual(at.paneBottom);
  });
});

/*
 * #3649: Workouts' import is a closed disclosure under the builder, a rarely
 * used action folded rather than drawn open on every visit. Its summary is a
 * 48 px row, the issue's floor (`theme.css` §"#3649"), measured #316's three
 * ways; opened at twice the text size on a phone, the page does not scroll
 * sideways; and on the PRODUCTION build, with this browser's own IndexedDB, a
 * workout file chosen in it is imported and read back through the list a
 * reload draws. jsdom cannot put a file in a picker (`testing/mount.tsx`
 * §`submitForm`), so that read is here.
 */
test.describe('#3649 — the workout import, behind a closed disclosure', () => {
  const ROW_TARGET = 48;
  const DISCLOSURE = 'main details.oyl-workout-import';
  const SUMMARY = `${DISCLOSURE} > summary`;

  for (const viewport of [PHONE, TABLET]) {
    test(`its summary is a 48 px row at ${String(viewport.width)}×${String(viewport.height)}`, async ({
      page,
    }) => {
      await open(page, viewport);
      await visit(page, 'workouts');
      await expect(page.locator(DISCLOSURE)).not.toHaveAttribute('open');
      const rows = await threeWays(page, SUMMARY, { height: 'min-block-size' });
      expect(rows.count, 'no import summary on Workouts').toBe(1);
      for (const box of rows.shipped) expect(box.height).toBeGreaterThanOrEqual(ROW_TARGET);
      expect(rows.declared).toEqual([`${String(ROW_TARGET)}px`]);
      for (const height of rows.stripped) expect(height).toBeLessThan(ROW_TARGET);
    });
  }

  test('opened at twice the text size on a phone, the page does not scroll sideways', async ({
    page,
  }) => {
    await open(page, PHONE);
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    await visit(page, 'workouts');
    await page.locator(SUMMARY).click();
    await expect(page.locator(DISCLOSURE)).toHaveAttribute('open', '');
    await expect(page.getByRole('button', { name: 'Import workout' })).toBeVisible();
    const sideways = await page.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    expect(sideways.client).toBe(PHONE.width);
    expect(sideways.scroll).toBeLessThanOrEqual(sideways.client);
  });

  test('a chosen workout file is imported, and read back through a fresh mount of the list', async ({
    page,
  }) => {
    const file = encodeWorkoutFile({
      name: 'Imported tempo',
      blocks: [{ kind: 'steady', seconds: seconds(600), target: thresholdShare(0.6) }],
    });
    await page.setViewportSize(TABLET);
    await page.goto(`${PRODUCT_ORIGIN}/#/workouts`);
    const details = page.locator(DISCLOSURE);
    await expect(details).not.toHaveAttribute('open');
    await expect(page.getByRole('button', { name: 'Import workout' })).toBeHidden();
    await page.locator(SUMMARY).click();
    await expect(details).toHaveAttribute('open', '');
    await page.locator('main #workout-file').setInputFiles({
      name: 'Imported tempo.oylworkout.json',
      mimeType: 'application/json',
      buffer: Buffer.from(file),
    });
    await page.getByRole('button', { name: 'Import workout' }).click();
    await expect(details.getByRole('status')).toHaveText(/Imported “Imported tempo”\./u);

    // A fresh mount reads the store, not the screen's state.
    await page.reload();
    await expect(page.locator('main [data-oyl-select]', { hasText: 'Imported tempo' })).toHaveCount(
      1,
    );
    await expect(page.locator(DISCLOSURE)).not.toHaveAttribute('open');
  });

  test('a file that cannot be read leaves it open, with the reason inside', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto(`${PRODUCT_ORIGIN}/#/workouts`);
    await page.locator(SUMMARY).click();
    await page.locator('main #workout-file').setInputFiles({
      name: 'broken.oylworkout.json',
      mimeType: 'application/json',
      buffer: Buffer.from('this is not a workout'),
    });
    await page.getByRole('button', { name: 'Import workout' }).click();
    const details = page.locator(DISCLOSURE);
    const said = details.getByRole('status');
    await expect(said).toBeVisible();
    await expect(said).not.toHaveText(/Imported/u);
    await expect(details).toHaveAttribute('open', '');
  });
});

/**
 * #3644: the announcements' four interval rows under the Look and sound group's
 * *Advanced* disclosure, opened. Every chip still meets the target rule
 * `shell.browser.spec.ts` §"#397" holds Settings' chips to — a 44 px row
 * (#667), at least 24 wide — at 390×844, and at twice the text size nothing
 * in the open disclosure is wider than the page.
 */
test.describe('#3644 — the announcement intervals under Advanced', () => {
  const DETAILS = 'main details[data-oyl-advanced="settings-look-and-sound"]';

  async function openIntervals(page: Page): Promise<void> {
    await open(page, PHONE);
    await visitGroup(page, 'look-and-sound');
    await page.locator(`${DETAILS} > summary`).click();
    await expect(page.locator(DETAILS)).toHaveAttribute('open', '');
  }

  test('every chip in the open disclosure is a 44 px row at least 24 wide, at 390×844', async ({
    page,
  }) => {
    await openIntervals(page);
    const chips = await page.evaluate(
      (selector) =>
        [...document.querySelectorAll(`${selector} .oyl-chips label`)].map((each) => {
          const box = each.getBoundingClientRect();
          return { text: (each.textContent ?? '').trim(), width: box.width, height: box.height };
        }),
      DETAILS,
    );
    expect(chips).toHaveLength(22);
    for (const chip of chips) {
      expect(chip.height, chip.text).toBeGreaterThanOrEqual(TARGET);
      expect(chip.width, chip.text).toBeGreaterThanOrEqual(24);
    }
  });

  test('at twice the text size nothing in the open disclosure is wider than the page', async ({
    page,
  }) => {
    await openIntervals(page);
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    const read = await page.evaluate((selector) => {
      const details = document.querySelector(selector);
      if (details === null) throw new Error('no Advanced disclosure');
      const width = document.documentElement.clientWidth;
      return {
        sideways: document.documentElement.scrollWidth - width,
        wider: [...details.querySelectorAll('*')]
          .filter((each) => each.getBoundingClientRect().right > width + 0.5)
          .map((each) => `${each.tagName}.${each.className}`),
      };
    }, DETAILS);
    expect(read.wider).toEqual([]);
    expect(read.sideways).toBeLessThanOrEqual(0);
  });
});

/**
 * #3663 — the Sounds section's workout switches, on Settings (three since
 * #3664's countdown notes, under the block notes'): each a
 * full-width row at least 48 px tall (the owner's ruling), measured the #316
 * three ways at a phone and the tablet, and at twice the text size on the
 * phone the rows grow and neither they nor their section scrolls sideways or
 * is wider than the page. (The shell's tab bar is wider than a phone at twice
 * the size on `main` already; that is not measured here.)
 *
 * For the stripped reading each row's words are cut to one short word first:
 * on a phone a label's sentence can take two lines, which stand 48 px tall
 * with no floor at all, as #3641's case above found for its summary.
 */
test.describe('#3663 — the workout sounds’ own switches', () => {
  const ROW = 48;
  const ROWS = '.oyl-sounds .oyl-sounds__switch';
  // The tone's switch is under the Look and sound group's Advanced disclosure:
  // open it, as a rider does, so its row is laid out to be measured.
  const ADVANCED = 'main details[data-oyl-advanced="settings-look-and-sound"]';

  async function openSounds(page: Page): Promise<void> {
    await visitGroup(page, 'look-and-sound');
    await page.locator(`${ADVANCED} > summary`).click();
    await expect(page.locator(ADVANCED)).toHaveAttribute('open', '');
  }

  for (const viewport of [PHONE, TABLET]) {
    test(`are full-width rows at least 48 px tall, measured three ways, at ${String(viewport.width)}×${String(viewport.height)}`, async ({
      page,
    }) => {
      await open(page, viewport);
      await openSounds(page);
      for (const name of [
        'Two notes when a workout block changes',
        'Three short notes before a block changes',
        'Steady power tone during a workout',
      ]) {
        await expect(page.getByRole('switch', { name, exact: true }), name).toHaveCount(1);
      }
      const asShipped = await threeWays(page, ROWS, { height: 'min-block-size' });
      expect(asShipped.count).toBe(3);
      for (const box of asShipped.shipped) expect(box.height).toBeGreaterThanOrEqual(ROW);
      await page.evaluate((selector) => {
        for (const label of document.querySelectorAll(selector)) {
          for (const node of label.childNodes) {
            if (node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== '') {
              node.textContent = 'Tone';
            }
          }
        }
      }, ROWS);
      const rows = await threeWays(page, ROWS, { height: 'min-block-size' });
      expect(rows.count).toBe(3);
      for (const box of rows.shipped) expect(box.height).toBeGreaterThanOrEqual(ROW);
      expect(rows.declared).toEqual([`${String(ROW)}px`, `${String(ROW)}px`, `${String(ROW)}px`]);
      for (const height of rows.stripped) expect(height).toBeLessThan(ROW);
      const widths = await page.evaluate(
        (selector) =>
          [...document.querySelectorAll(selector)].map((label) => ({
            row: label.getBoundingClientRect().width,
            column: label.parentElement?.getBoundingClientRect().width ?? 0,
            section: label.closest('.oyl-sounds')?.getBoundingClientRect().width ?? 0,
          })),
        ROWS,
      );
      for (const width of widths) {
        expect(width.row).toBeGreaterThan(0);
        // The row fills its column, and the column is the section's own.
        expect(Math.abs(width.row - width.column)).toBeLessThan(0.5);
        expect(width.column).toBeGreaterThan(width.section * 0.8);
      }
    });
  }

  test('at twice the text size the rows grow, and neither they nor their section scroll sideways', async ({
    page,
  }) => {
    await open(page, PHONE);
    await openSounds(page);
    const read = () =>
      page.evaluate(
        (selector) =>
          [...document.querySelectorAll<HTMLElement>(selector)].map((label) => {
            // The section's own: the shell's tab bar at twice the size is not this issue's.
            const section = label.closest('.oyl-sounds');
            return {
              height: label.getBoundingClientRect().height,
              right: label.getBoundingClientRect().right,
              sideways: label.scrollWidth - label.clientWidth,
              pageWidth: document.documentElement.clientWidth,
              sectionSideways: section === null ? 1 : section.scrollWidth - section.clientWidth,
            };
          }),
        ROWS,
      );
    // A wide face on every machine: the system face differs by platform, and
    // the CI runner's wider one overflowed a row a Mac's did not.
    await page.addStyleTag({
      content: `.oyl-sounds { font-family: Verdana, 'DejaVu Sans', monospace !important; }`,
    });
    const normal = await read();
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    const twice = await read();
    expect(twice).toHaveLength(3);
    for (const [index, row] of twice.entries()) {
      expect(row.height).toBeGreaterThan(normal[index]?.height ?? 0);
      expect(row.sideways).toBeLessThanOrEqual(0);
      expect(row.right).toBeLessThanOrEqual(row.pageWidth);
      expect(row.sectionSideways).toBeLessThanOrEqual(0);
    }
  });
});
