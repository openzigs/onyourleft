// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * THE RIDE'S READINGS ON A WIDE TABLET HELD UPRIGHT — #5025.
 *
 * `OVERLAY_VIEWPORTS` has one upright tablet, 800×1280, which is under the
 * 51 rem from which the readings panel stood beside the primary one. The
 * two sizes here are over it, and there that panel kept more columns than it
 * had room for: readings were drawn over each other, over the panel's edge and
 * off the screen, with every other case green.
 *
 * Each mode is laid out by the ride's own harnesses, the widest values the
 * issue names are written into the readings, and then the real boxes are read:
 * - every reading the mode has is drawn, but for the few that gave way on
 *   every tablet before #5025 (`RIDES`, below);
 * - what each reading draws is inside its own panel and the screen;
 * - no two readings are drawn over each other;
 * - every panel is on the stage, over no other and not over the leaning rider.
 */

import { expect, test, type Page } from '@playwright/test';

import { applyInsets, NO_INSETS, type Insets } from './insets';
import { sizeFaults } from './ride-hud-faults';
import {
  bothWays,
  inside,
  openRide,
  overlap,
  riderBox,
  SUBPIXEL_TOLERANCE,
  type Viewport,
} from './ride-stage';

import type { Box } from './ride-harness';

const WIDE_UPRIGHT_TABLETS: readonly Viewport[] = [
  { name: 'a large tablet upright — 1032×1376', width: 1032, height: 1376, unstagedFails: false },
  { name: 'a tablet upright — 834×1210', width: 834, height: 1210, unstagedFails: false },
];

/**
 * And a shorter one, for a workout alone: its actions panel has a control more,
 * *Trainer notice*, and at extra-large text its road notice is the one nearest
 * the leaning rider. Both fit at 834×1210 with a few pixels to spare.
 */
const SHORTER_UPRIGHT_TABLET: Viewport = {
  name: 'a shorter tablet upright — 820×1112',
  width: 820,
  height: 1112,
  unstagedFails: false,
};

/** #5025's values, by the start of a reading's label: each at its widest in ordinary riding. */
const WIDE_VALUES: Readonly<Record<string, string>> = {
  Power: '1999',
  Cadence: '199',
  'Heart rate': '199',
  Gradient: '19.9',
  Speed: '99.9',
  'To go': '199.9',
  Moving: '9:59:59',
  Elapsed: '9:59:59',
  Distance: '199.9',
  Climbed: '4850',
  'Avg power': '425',
  Calories: '≈ 9999',
};

interface Drawn {
  readonly name: string;
  /** What is drawn: the words' and the pictures' own box, not the cell's. */
  readonly ink: Box;
  /** The panel it is in. */
  readonly panel: Box;
}

interface Stage {
  readonly readings: readonly Drawn[];
  readonly givenWay: readonly string[];
  readonly panels: readonly { readonly name: string; readonly box: Box }[];
}

/** Writes {@link WIDE_VALUES} into the ride's readings, and reads every box against its stage. */
async function wideStage(page: Page, stageSelector: string): Promise<Stage> {
  return page.evaluate(
    ({ values, stageSelector: selector }) => {
      const stage = document.querySelector<HTMLElement>(selector);
      if (stage === null) throw new Error(`no ${selector}`);
      const origin = stage.getBoundingClientRect();
      const boxOf = (rects: readonly DOMRect[]) => {
        const left = Math.min(...rects.map((each) => each.left)) - origin.left;
        const right = Math.max(...rects.map((each) => each.right)) - origin.left;
        const top = Math.min(...rects.map((each) => each.top)) - origin.top;
        const bottom = Math.max(...rects.map((each) => each.bottom)) - origin.top;
        return { left, right, top, bottom, width: right - left, height: bottom - top };
      };
      const shown = (element: Element): boolean => {
        const box = element.getBoundingClientRect();
        return box.width > 1 && box.height > 1;
      };
      const fields = [
        ...stage.querySelectorAll<HTMLElement>(
          '.oyl-hud__fields--primary, .oyl-hud__fields--secondary',
        ),
      ].flatMap((tier) => [...tier.querySelectorAll<HTMLElement>(':scope > .oyl-hud__field')]);
      const labelOf = (field: Element): string =>
        (field.querySelector('.oyl-hud__label')?.textContent ?? '').trim();
      for (const field of fields) {
        const wide = Object.entries(values).find(([label]) => labelOf(field).startsWith(label));
        const value = field.querySelector('.oyl-hud__value');
        if (wide === undefined || value === null) continue;
        const words = document.createTreeWalker(value, NodeFilter.SHOW_TEXT);
        let digits: Text | undefined;
        for (let node = words.nextNode(); node instanceof Text; node = words.nextNode()) {
          const beside =
            node.parentElement?.closest('.oyl-hud__unit, .oyl-hud__sign, .oyl-hud__detail') ?? null;
          if (beside === null && node.data.trim() !== '') digits = node;
        }
        if (digits === undefined) throw new Error(`no digits in ${labelOf(field)}`);
        digits.data = wide[1];
      }
      const readings = [];
      const givenWay: string[] = [];
      for (const field of fields) {
        if (!shown(field)) {
          givenWay.push(labelOf(field));
          continue;
        }
        const rects: DOMRect[] = [];
        const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          // A line a layout clips out of sight, and a screen reader's own words.
          if (node.parentElement === null || !shown(node.parentElement)) continue;
          const words = document.createRange();
          words.selectNodeContents(node);
          rects.push(...words.getClientRects());
        }
        rects.push(
          ...[...field.querySelectorAll('svg')].map((each) => each.getBoundingClientRect()),
        );
        // *Elapsed* and *Clock* are the Readings panel's, drawn on the Power
        // panel (`theme.css` §"THE CLOCK ROW"): the panel a reading is IN is
        // the one its box starts in.
        const ink = boxOf(rects.filter((each) => each.width > 0));
        const panel = [
          ...stage.querySelectorAll('.oyl-hud__fields--primary, .oyl-hud__fields--secondary'),
        ]
          .map((each) => boxOf([each.getBoundingClientRect()]))
          .find(
            (each) =>
              ink.left >= each.left - 1 &&
              ink.left <= each.right &&
              ink.top >= each.top - 1 &&
              ink.top <= each.bottom,
          );
        readings.push({
          name: labelOf(field),
          ink,
          panel: panel ?? { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 },
        });
      }
      const panels = [
        ...stage.querySelectorAll('.oyl-hud > :not([data-oyl-announcer], .oyl-hud__tabs)'),
      ]
        .filter(shown)
        .map((each) => ({ name: each.className, box: boxOf([each.getBoundingClientRect()]) }));
      return { readings, givenWay, panels };
    },
    { values: WIDE_VALUES, stageSelector },
  );
}

const say = (name: string, box: Box): string =>
  `${name} [${box.left.toFixed(0)},${box.top.toFixed(0)} → ${box.right.toFixed(0)},${box.bottom.toFixed(0)}]`;

function wideFaults(stage: Stage, viewport: Viewport): string[] {
  const faults: string[] = [];
  for (const { name, ink, panel } of stage.readings) {
    if (!inside(ink, viewport)) faults.push(`off the screen: ${say(name, ink)}`);
    if (
      ink.left < panel.left - SUBPIXEL_TOLERANCE ||
      ink.right > panel.right + SUBPIXEL_TOLERANCE ||
      ink.top < panel.top - SUBPIXEL_TOLERANCE ||
      ink.bottom > panel.bottom + SUBPIXEL_TOLERANCE
    ) {
      faults.push(`out of its panel: ${say(name, ink)} in ${say('', panel)}`);
    }
  }
  stage.readings.forEach((a, index) => {
    for (const b of stage.readings.slice(index + 1)) {
      if (overlap(a.ink, b.ink)) faults.push(`${say(a.name, a.ink)} × ${say(b.name, b.ink)}`);
    }
  });
  // Where the readings panel is under the primary one, it spans the stage.
  const tier = stage.panels.find((each) => each.name.includes('oyl-hud__fields--secondary'));
  if (viewport.width < 960 && (tier === undefined || tier.box.left > 9)) {
    faults.push(
      `not across the stage: ${say('the readings panel', tier?.box ?? riderBox(viewport))}`,
    );
  }
  const rider = riderBox(viewport);
  stage.panels.forEach((a, index) => {
    if (!inside(a.box, viewport)) faults.push(`off the screen: ${say(a.name, a.box)}`);
    if (overlap(a.box, rider)) faults.push(`over the rider: ${say(a.name, a.box)}`);
    for (const b of stage.panels.slice(index + 1)) {
      if (overlap(a.box, b.box)) faults.push(`${say(a.name, a.box)} × ${say(b.name, b.box)}`);
    }
  });
  return faults;
}

/** What a layout has always given way in a room's lap race on a tablet: the saved ride states it. */
const RIDE_SO_FAR = ['Distance', 'Climbed', 'Avg power', 'Calories'];

/** What gives way beside it in any room at the large text sizes (`theme.css` §"THE HUD'S TEXT SIZE"). */
const REFERENCES = ['Pacer', 'Your best', 'Wind'];

/**
 * The ride's modes by `ride.html`'s query, a reading that says the mode is on
 * the page, and the readings that give way: the ones an upright tablet and a
 * tablet on its side both gave way before #5025, and no other.
 */
const RIDES = [
  ['an ordinary ride', '', 'Distance', ['Wind']],
  ['an ordinary ride round a loop', '?lap=ended', 'Distance', ['Wind']],
  ['a workout', '?trainer=workout', 'Distance', ['Wind']],
  ['a Delivery round', '?delivery=round', 'Next house', []],
  ['a lap race in a room', '?room=lap-race', 'Place', RIDE_SO_FAR],
  ['a workout at extra-large text', '?trainer=workout&text=extra-large', 'Distance', ['Wind']],
  [
    'a lap race in a room at extra-large text',
    '?room=lap-race&text=extra-large',
    'Place',
    [...RIDE_SO_FAR, ...REFERENCES],
  ],
] as const;

for (const viewport of [...WIDE_UPRIGHT_TABLETS, SHORTER_UPRIGHT_TABLET]) {
  for (const [ride, query, reading, givesWay] of RIDES) {
    if (viewport === SHORTER_UPRIGHT_TABLET && !ride.startsWith('a workout')) continue;
    test(`#5025 every reading is whole — ${ride} — ${viewport.name}`, async ({ page }) => {
      await openRide(page, viewport, query);
      // As the ride draws itself, with anchor positioning and without (#1120).
      for (const [how, seen] of await bothWays(page)) {
        expect.soft(sizeFaults(seen, viewport).faults, how).toEqual([]);
      }
      const stage = await wideStage(page, '.oyl-game--riding');
      expect(stage.readings.map((each) => each.name)).toContain(reading);
      expect.soft([...stage.givenWay].sort()).toEqual([...givesWay].sort());
      expect.soft(wideFaults(stage, viewport)).toEqual([]);
    });
  }
}

for (const viewport of WIDE_UPRIGHT_TABLETS) {
  test(`#5025 every reading is whole — a lap race — ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto('/lap-race-hud.html');
    await page.waitForFunction(() => window.__oylLapRaceHud?.ready === true);
    for (const name of ['start', 'warned']) {
      const stage = await wideStage(page, `[data-oyl-lap-race-stage='${name}']`);
      expect(stage.readings.map((each) => each.name)).toEqual(
        expect.arrayContaining(['Place', 'Item']),
      );
      expect.soft(stage.givenWay, name).toEqual([]);
      expect.soft(wideFaults(stage, viewport), name).toEqual([]);
    }
  });
}

/** #5029's two tablets, at their full-screen sizes. */
const TABLET_820: Viewport = {
  name: 'a tablet upright — 820×1180',
  width: 820,
  height: 1180,
  unstagedFails: false,
};
const TABLET_834: Viewport = {
  name: 'a tablet upright — 834×1194',
  width: 834,
  height: 1194,
  unstagedFails: false,
};
/** And the two edges of the widths a rule here begins or ends at. */
const TABLET_800: Viewport = {
  name: 'the smallest upright tablet — 800×1280',
  width: 800,
  height: 1280,
  unstagedFails: false,
};
const TABLET_960: Viewport = {
  name: 'the narrowest with three readings columns — 960×1300',
  width: 960,
  height: 1300,
  unstagedFails: false,
};
/** A browser's bars have taken 184 px: as close to square as this layout goes. */
const WITH_BROWSER_BARS: Viewport = {
  name: 'a tablet upright under a browser’s bars — 834×1010',
  width: 834,
  height: 1010,
  unstagedFails: false,
};

/** An upright tablet's status bar and gesture bar. ⚠️ Not read off a device. */
const TABLET_INSETS_ASSUMED: Insets = { top: 24, right: 0, bottom: 24, left: 0 };

/** Every fault of the ride as it draws itself both ways, and with the widest values in it. */
async function faultsOf(page: Page, viewport: Viewport): Promise<string[]> {
  const faults: string[] = [];
  for (const [how, seen] of await bothWays(page)) {
    faults.push(...sizeFaults(seen, viewport).faults.map((each) => `${how}: ${each}`));
  }
  const stage = await wideStage(page, '.oyl-game--riding');
  return [...faults, ...wideFaults(stage, viewport)];
}

/** The reading or panel a fault is about is one of these, or the case measured another page. */
async function expectDrawn(page: Page, ...selectors: readonly string[]): Promise<void> {
  for (const selector of selectors) await expect(page.locator(selector).first()).toBeVisible();
}

for (const viewport of [TABLET_800, TABLET_820, TABLET_834, TABLET_960, ...WIDE_UPRIGHT_TABLETS]) {
  for (const text of ['', '&text=large', '&text=extra-large']) {
    test(`#5029 an AI group ride with sounds on clears the leaning rider${text} — ${viewport.name}`, async ({
      page,
    }) => {
      await openRide(page, viewport, `?group=ride&sounds=on${text}`);
      await expectDrawn(
        page,
        '.oyl-hud__actions .oyl-hud__pull-off',
        '.oyl-hud__actions .oyl-hud__pull-length',
        '.oyl-hud__actions .oyl-sound__volume',
      );
      expect(await faultsOf(page, viewport)).toEqual([]);
    });
  }

  for (const query of ['?collapsed=primary', '?group=ride&collapsed=primary'] as const) {
    test(`#5029 no reading is over another with Power tucked away${query} — ${viewport.name}`, async ({
      page,
    }) => {
      await openRide(page, viewport, query);
      await expectDrawn(page, '.oyl-hud__fields--primary.oyl-hud__panel--collapsed');
      const stage = await wideStage(page, '.oyl-game--riding');
      expect(stage.readings.map((each) => each.name)).toEqual(
        expect.arrayContaining(['Elapsed', 'Clock', 'Distance']),
      );
      expect(wideFaults(stage, viewport)).toEqual([]);
    });
  }
}

for (const viewport of [TABLET_820, TABLET_834]) {
  for (const query of [
    '?group=ride&text=extra-large',
    '?group=ride&sounds=on&text=extra-large',
    '?delivery=round&deliveryview=everything&text=extra-large',
  ]) {
    test(`#5029 clear of the rider inside a tablet’s safe areas — ${query} — ${viewport.name}`, async ({
      page,
    }) => {
      await applyInsets(page, TABLET_INSETS_ASSUMED);
      await openRide(page, viewport, query);
      try {
        expect(await faultsOf(page, viewport)).toEqual([]);
      } finally {
        await applyInsets(page, NO_INSETS);
      }
    });
  }
}

/**
 * The widest window that is still laid out as an upright tablet (`theme.css`
 * §"A WIDE TABLET HELD UPRIGHT"). The route panel's map reaches the leaning
 * rider's box here, as it does in every window this short, so what is held is
 * that no reading and no control is lost.
 */
for (const query of ['', '?trainer=workout&text=extra-large']) {
  test(`#5029 nothing is lost under a browser’s bars${query} — ${WITH_BROWSER_BARS.name}`, async ({
    page,
  }) => {
    await openRide(page, WITH_BROWSER_BARS, query);
    const faults = await faultsOf(page, WITH_BROWSER_BARS);
    expect(
      faults.filter((each) => !/over the rider: oyl-hud__panel oyl-hud__route /.test(each)),
    ).toEqual([]);
  });
}

/** The touch lock's sentence, where its words are drawn, and *Sit in*, in the actions panel. */
interface LockedRow {
  readonly panel: Box;
  readonly sitIn: Box;
  /** Nothing while the screen is not locked. */
  readonly sentence: Box | undefined;
}

async function lockedRow(page: Page): Promise<LockedRow> {
  return page.evaluate(() => {
    const plain = (rect: DOMRect): Box => ({
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
    });
    const panel = document.querySelector('.oyl-hud__actions');
    const sitIn = [...(panel?.querySelectorAll('button') ?? [])].find(
      (each) => each.textContent.trim() === 'Sit in',
    );
    if (panel === null || sitIn === undefined) throw new Error('no group ride controls');
    const sentence = [...panel.querySelectorAll('p')].find((each) =>
      each.textContent.startsWith('Screen locked:'),
    );
    const words = document.createRange();
    if (sentence !== undefined) words.selectNodeContents(sentence);
    return {
      panel: plain(panel.getBoundingClientRect()),
      sitIn: plain(sitIn.getBoundingClientRect()),
      sentence: sentence === undefined ? undefined : plain(words.getBoundingClientRect()),
    };
  });
}

const SMALLEST_UPRIGHT: Viewport = {
  name: 'a small tablet upright — 744×1133',
  width: 744,
  height: 1133,
  unstagedFails: false,
};

for (const viewport of [SMALLEST_UPRIGHT, TABLET_820, ...WIDE_UPRIGHT_TABLETS.slice(0, 1)]) {
  for (const text of ['', '&text=extra-large']) {
    test(`#5029 the screen locked and unlocked: the sentence is whole and Sit in stays put${text} — ${viewport.name}`, async ({
      page,
    }) => {
      await openRide(page, viewport, `?group=ride&sounds=on${text}`);
      const unlocked = await lockedRow(page);
      expect(unlocked.sentence).toBeUndefined();
      const lock = page.locator('.oyl-hud__actions').getByRole('button', { name: 'Lock' });
      await lock.click();
      await expect(lock).toHaveAttribute('aria-pressed', 'true');
      const locked = await lockedRow(page);
      if (locked.sentence === undefined) throw new Error('the lock’s sentence is not drawn');
      expect.soft(locked.sentence.left).toBeGreaterThanOrEqual(locked.panel.left);
      expect.soft(locked.sentence.right).toBeLessThanOrEqual(locked.panel.right);
      expect.soft(locked.sentence.bottom).toBeLessThanOrEqual(locked.panel.bottom);
      expect.soft(locked.sitIn.right).toBeLessThanOrEqual(locked.panel.right);
      expect.soft(locked.sitIn.left).toBeCloseTo(unlocked.sitIn.left, 0);
      // A finger holds it to unlock; a key does so at once (`TouchLockButton.tsx`).
      await lock.press('Enter');
      await expect(lock).toHaveAttribute('aria-pressed', 'false');
      expect(await lockedRow(page)).toEqual(unlocked);
    });
  }
}
