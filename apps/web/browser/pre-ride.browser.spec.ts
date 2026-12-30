// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The pre-ride chooser, measured by a real engine — #940 and #1011.
 *
 * Sections of `ride.browser.spec.ts` until #1414, which divided that file so
 * the browser gate's shards could divide it too; its header says which
 * section went where. `ride.html?picker=chooser` stops at the chooser rather
 * than riding (`ride-harness.tsx` §`PICKER`), and the comment opening the
 * section below is its account. ⚠️ Not `ride-chooser.browser.spec.ts`, which
 * is Analysis' ride chooser (#1028), a different control.
 */

import { expect, test, type Page } from '@playwright/test';

import { applyInsets, PIXEL_TABLET_LANDSCAPE_INSETS, resolvedInsets } from './insets';
import { SUBPIXEL_TOLERANCE, openRide } from './ride-stage';
import { PRODUCT_ORIGIN } from '../playwright.config';

import { AA_LARGE_TEXT_OR_NON_TEXT, AA_TEXT, contrastRatio } from '../src/design/contrast';

/*
 * #940 — THE PRE-RIDE CHOOSER.
 *
 * `ride.html?picker=chooser` stops at the chooser with seven routes rather than
 * riding (`ride-harness.tsx` §`PICKER`). The LAST route's name is as long as a
 * route's name can be (`routes/save.ts` §`MAXIMUM_ROUTE_NAME_LENGTH`), so the
 * *Ride* named after it is the tallest it gets. Each case chooses that card as
 * a rider does, puts the page back at `scrollY === 0`, and reads *Ride*: on the
 * screen, the topmost thing at its own centre, and on the owner's tablet with
 * the #439 insets 50 px clear of the fold (`rideview.browser.spec.ts`
 * §`FOLD_MARGIN_PIXELS`' floor and its reason). Every margin is printed.
 *
 * ⚠️ **The control is `?picker=list`**: the same chooser with the old picker's
 * layout put back — the loadout above the routes, one route to a row, and
 * *Ride* after them — and *Ride* must then be under the tablet's floor.
 * Without it, every assertion here is true of a chooser with one short route.
 */

/** `rideview.browser.spec.ts` §`FOLD_MARGIN_PIXELS`, restated for a different page. */
const CHOOSER_FOLD_FLOOR_PIXELS = 50;

/** `design/ride-time-controls.ts` §`RIDE_TIME_TARGET_PIXELS`. */
const CHOOSER_RIDE_TARGET_PIXELS = 48;

interface ChooserViewport {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly insets: boolean;
}

const TABLET_IN_THE_SHELL_CHOOSER: ChooserViewport = {
  name: 'a landscape tablet inside the Android shell — 1280×800, insets 36/32',
  width: 1280,
  height: 800,
  insets: true,
};

/** The three viewports #940 names. */
const CHOOSER_VIEWPORTS: readonly ChooserViewport[] = [
  { name: 'a phone upright — 390×844', width: 390, height: 844, insets: false },
  { name: 'a phone in landscape — 844×390', width: 844, height: 390, insets: false },
  TABLET_IN_THE_SHELL_CHOOSER,
];

/**
 * #940's second review: every size it measured a pinned *Ride* over the
 * promise at, and the two where the longest name outgrew the pin, beside
 * #940's own three and two between its layouts.
 */
const CHOOSER_REVIEW_VIEWPORTS: readonly ChooserViewport[] = [
  { name: '932×430', width: 932, height: 430, insets: false },
  { name: '844×390', width: 844, height: 390, insets: false },
  { name: '740×360', width: 740, height: 360, insets: false },
  { name: '640×360', width: 640, height: 360, insets: false },
  { name: '568×320', width: 568, height: 320, insets: false },
  { name: '320×640', width: 320, height: 640, insets: false },
  { name: '360×740', width: 360, height: 740, insets: false },
  { name: '390×844', width: 390, height: 844, insets: false },
  { name: '1024×768', width: 1024, height: 768, insets: false },
  { name: '800×1280', width: 800, height: 1280, insets: false },
  TABLET_IN_THE_SHELL_CHOOSER,
];

/** Where the chooser's *Ride* is, and the three readings of its size. */
interface ChooserRide {
  readonly text: string;
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly width: number;
  readonly height: number;
  readonly onTop: boolean;
  readonly scrollY: number;
  readonly fold: number;
  readonly minHeight: number;
  readonly minWidth: number;
}

/**
 * Which notices stand above *Ride*. `promise` is the default fixture: a ready
 * trainer, so only #503's promise. `release` is a ready trainer whose last
 * release was not confirmed — the release fault AND the promise, the state in
 * which #940's pinned *Ride* hid the whole promise on every landscape phone.
 * `all` is the TALLEST stack (`ride-harness.tsx` §`ALL_NOTICES`): the release
 * fault, the trainer notice and the realistic world.
 */
type ChooserNotices = 'promise' | 'release' | 'all';

const CHOOSER_NOTICE_STATES: readonly ChooserNotices[] = ['promise', 'release', 'all'];

async function openChooser(
  page: Page,
  viewport: ChooserViewport,
  query: 'chooser' | 'list',
  notices: ChooserNotices = 'promise',
  /** More of the query, from `&` — #1970's `&lap=riding`, a loop chosen first. */
  more = '',
): Promise<void> {
  if (viewport.insets) {
    await applyInsets(page, PIXEL_TABLET_LANDSCAPE_INSETS);
  }
  await openRide(
    page,
    { ...viewport, unstagedFails: false },
    `?picker=${query}${notices === 'promise' ? '' : `&notices=${notices}`}${more}`,
  );
}

/** The notice labels each state must render, in order, every one above *Ride*. */
const CHOOSER_NOTICE_LABELS: Readonly<Record<ChooserNotices, readonly string[]>> = {
  promise: ['Your trainer'],
  release: ['Not released', 'Your trainer'],
  // #5057: a trainer that was not released is ahead of the two switches too.
  // #1011: under them the realistic world is a compact line FIRST, so #503's promise —
  // or here the trainer notice standing in its place — is last before Ride.
  all: ['Not released', 'Realistic world', 'The road will not reach your trainer'],
};

/**
 * One reading of the chooser at the page's CURRENT scroll, with whatever is
 * pinned left where it is: whether *Ride* is the topmost thing at its centre,
 * and for every notice how many of a grid of points over its whole box the
 * hit test reaches (`elementFromPoint` lands inside the notice), how many lie
 * off the screen or under the shell's sticky header (scrolled past), and how
 * many land on something else — which is a notice OBSCURED.
 */
interface ChooserSight {
  readonly scrollY: number;
  readonly rideOnTop: boolean;
  readonly notices: readonly {
    readonly label: string;
    readonly reached: number;
    readonly offScreen: number;
    readonly obscured: number;
    readonly points: number;
    /** Page coordinates, for the order. */
    readonly top: number;
    readonly bottom: number;
  }[];
  /** *Ride*'s top in page coordinates. */
  readonly rideTop: number;
}

/** Read {@link ChooserSight} at each of `scrolls` (page offsets; clamped by the browser). */
async function sightsAt(page: Page, scrolls: readonly number[] | 'sweep'): Promise<ChooserSight[]> {
  return page.evaluate((asked) => {
    const chooser = document.querySelector('.oyl-chooser');
    if (chooser === null) throw new Error('no chooser');
    const ride = [...chooser.querySelectorAll<HTMLButtonElement>('button')].find((each) =>
      (each.textContent ?? '').startsWith('Ride '),
    );
    if (ride === undefined) throw new Error('the chooser has no Ride');
    const maximum = document.documentElement.scrollHeight - window.innerHeight;
    const offsets: number[] = [];
    if (asked === 'sweep') {
      for (let y = 0; y < maximum; y += 24) offsets.push(y);
      offsets.push(Math.max(0, maximum));
    } else {
      offsets.push(...asked);
    }
    const header = document.querySelector<HTMLElement>('.oyl-header');
    const readings = [];
    for (const offset of offsets) {
      window.scrollTo(0, offset);
      const rideBox = ride.getBoundingClientRect();
      const cx = rideBox.left + rideBox.width / 2;
      const cy = rideBox.top + rideBox.height / 2;
      const inView = cx >= 0 && cx < window.innerWidth && cy >= 0 && cy < window.innerHeight;
      const hit = inView ? document.elementFromPoint(cx, cy) : null;
      // Every notice above Ride: each status box, and since #1011 the
      // realistic world's one line.
      const notices = [...chooser.querySelectorAll<HTMLElement>('.oyl-chooser__notices > *')].map(
        (each) => {
          const box = each.getBoundingClientRect();
          let reached = 0;
          let offScreen = 0;
          let obscured = 0;
          let points = 0;
          // Every 6 px down and across over the WHOLE box, inset only by its
          // corner radius: a hit test 1 px inside a rounded corner is outside
          // the shape and lands on whatever is behind it.
          const inset =
            Math.max(1, Number.parseFloat(getComputedStyle(each).borderTopLeftRadius)) + 1;
          for (let y = box.top + inset; y <= box.bottom - inset; y += 6) {
            for (let x = box.left + inset; x <= box.right - inset; x += 6) {
              points += 1;
              if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) {
                offScreen += 1;
                continue;
              }
              const at = document.elementFromPoint(x, y);
              if (at !== null && each.contains(at)) reached += 1;
              else if (at !== null && header !== null && header.contains(at)) offScreen += 1;
              else obscured += 1;
            }
          }
          return {
            label:
              each
                .querySelector('.oyl-status__label, .oyl-chooser__world-label')
                ?.textContent?.replace(/:\s*$/, '') ?? '',
            reached,
            offScreen,
            obscured,
            points,
            top: box.top + window.scrollY,
            bottom: box.bottom + window.scrollY,
          };
        },
      );
      readings.push({
        scrollY: window.scrollY,
        rideOnTop: hit !== null && ride.contains(hit),
        notices,
        rideTop: rideBox.top + window.scrollY,
      });
    }
    window.scrollTo(0, 0);
    return readings;
  }, scrolls);
}

/**
 * Tab through EVERY control in the chooser — forwards from the top of the
 * page, or backwards from its last control — and for each, read how much of
 * it lies behind anything pinned ANYWHERE in the document: any box whose
 * computed `position` is `sticky` or `fixed` (the shell's header and its
 * navigation included), less the control's own ancestors. Chromium scrolls a
 * newly focused control just into the viewport, so a control at an edge is
 * exactly where a pinned box sits (WCAG 2.2 SC 2.4.11, and 2.4.12's "any
 * part").
 */
async function tabWalk(
  page: Page,
  direction: 'forwards' | 'backwards',
): Promise<
  readonly {
    readonly name: string;
    readonly covered: number;
    readonly height: number;
  }[]
> {
  await page.evaluate((backwards) => {
    window.scrollTo(0, 0);
    (document.activeElement as HTMLElement | null)?.blur();
    if (backwards) {
      const chooser = document.querySelector('.oyl-chooser');
      const controls = [
        ...(chooser?.querySelectorAll<HTMLElement>('input, select, button, a[href]') ?? []),
      ].filter((each) => each.tabIndex >= 0 && !(each as HTMLInputElement).disabled);
      const last = controls.at(-1);
      if (last === undefined) throw new Error('the chooser has no controls');
      last.focus();
    }
  }, direction === 'backwards');
  const key = direction === 'forwards' ? 'Tab' : 'Shift+Tab';
  const seen: { name: string; covered: number; height: number }[] = [];
  const read = () =>
    page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null;
      if (element === null || element === document.body) return { kind: 'nothing' as const };
      const chooser = document.querySelector('.oyl-chooser');
      if (chooser === null || !chooser.contains(element)) return { kind: 'outside' as const };
      const box = element.getBoundingClientRect();
      const pinned = [...document.querySelectorAll<HTMLElement>('*')].filter((each) => {
        const position = getComputedStyle(each).position;
        return (position === 'sticky' || position === 'fixed') && !each.contains(element);
      });
      let covered = 0;
      for (const pin of pinned) {
        const over = pin.getBoundingClientRect();
        const height = Math.min(box.bottom, over.bottom) - Math.max(box.top, over.top);
        const width = Math.min(box.right, over.right) - Math.max(box.left, over.left);
        if (height > 0 && width > 0) covered = Math.max(covered, height);
      }
      // Off the screen counts as covered: a focused control nobody can see.
      covered = Math.max(covered, -box.top, box.bottom - window.innerHeight, 0);
      // A label's own words, without a `<select>`'s options inside it.
      const label = (element as HTMLInputElement).labels?.[0];
      const words =
        label === undefined
          ? ''
          : [...label.childNodes]
              .filter((node) => node.nodeType === Node.TEXT_NODE)
              .map((node) => node.textContent ?? '')
              .join('');
      const name =
        element.getAttribute('aria-label') ??
        (words === '' ? (element.textContent ?? element.tagName) : words);
      return {
        kind: 'control' as const,
        name: name.trim().slice(0, 60),
        covered,
        height: box.height,
      };
    });
  if (direction === 'backwards') {
    const first = await read();
    if (first.kind === 'control') seen.push(first);
  }
  for (let press = 0; press < 60; press += 1) {
    await page.keyboard.press(key);
    const reading = await read();
    if (reading.kind === 'nothing') break;
    if (reading.kind === 'outside') {
      if (seen.length > 0) break;
      continue;
    }
    seen.push({ name: reading.name, covered: reading.covered, height: reading.height });
  }
  return seen;
}

/**
 * `routes/save.ts` §`MAXIMUM_ROUTE_NAME_LENGTH`, as the harness publishes it —
 * the spec runs in Node and does not import the client (`devices-fixture.ts`'
 * reason); the harness builds its longest name from the constant and refuses
 * to start if the two disagree.
 */
async function maximumRouteName(page: Page): Promise<number> {
  const published = await page.evaluate(() => document.documentElement.dataset.oylMaximumRouteName);
  const bound = Number(published);
  expect(bound, 'the harness published no route-name bound').toBeGreaterThan(0);
  return bound;
}

/** Choose the last card, as a rider does, and return its name. */
async function chooseLast(page: Page): Promise<string> {
  const lastName = await page.evaluate(() => {
    const radios = [...document.querySelectorAll<HTMLInputElement>('.oyl-chooser__radio')];
    const last = radios.at(-1);
    if (last === undefined || radios.length < 2) throw new Error('the chooser offers no routes');
    last.click();
    last.blur();
    return document.querySelector(`label[for="${last.id}"]`)?.textContent ?? '';
  });
  await page.waitForFunction(
    (name) =>
      [...document.querySelectorAll('button')].some((each) => each.textContent === `Ride ${name}`),
    lastName,
  );
  return lastName;
}

/** Choose the last card, as a rider does, then read *Ride* at the top of the page. */
async function chooseLastAndReadRide(page: Page): Promise<ChooserRide> {
  await chooseLast(page);
  return page.evaluate(() => {
    window.scrollTo(0, 0);
    const ride = [...document.querySelectorAll<HTMLButtonElement>('.oyl-chooser__go button')].find(
      (each) => (each.textContent ?? '').startsWith('Ride '),
    );
    if (ride === undefined) throw new Error('the chooser has no Ride');
    const box = ride.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;visibility:hidden;bottom:0;height:env(safe-area-inset-bottom,0px)';
    document.body.append(probe);
    const inset = probe.getBoundingClientRect().height;
    probe.remove();
    // A navigation BAR along the bottom is a fold too (`controls-first`'s rule).
    const nav = document.querySelector<HTMLElement>('.oyl-nav');
    const navBox = nav?.getBoundingClientRect();
    const barTop =
      nav !== null &&
      navBox !== undefined &&
      getComputedStyle(nav).position === 'fixed' &&
      navBox.width >= window.innerWidth - 1
        ? navBox.top
        : window.innerHeight;
    const style = getComputedStyle(ride);
    const minHeight = Number.parseFloat(style.minHeight);
    const minWidth = Number.parseFloat(style.minWidth);
    return {
      text: ride.textContent ?? '',
      top: box.top,
      bottom: box.bottom,
      left: box.left,
      right: box.right,
      width: box.width,
      height: box.height,
      onTop: hit !== null && ride.contains(hit),
      scrollY: window.scrollY,
      fold: Math.min(window.innerHeight - inset, barTop),
      minHeight,
      minWidth,
    };
  });
}

/** The most space between the last notice and *Ride*: one notice's own margin. */
const CHOOSER_NOTICE_TO_RIDE_PIXELS = 16;

/**
 * Where #940's criterion — *Ride* on the screen at `scrollY === 0` — must hold,
 * and where it CANNOT without hiding a notice, which #503 forbids: on a phone
 * held sideways a release fault and the promise are taller than what the
 * shell leaves under its own title and summary (they end 15 px above the
 * fold on a Mac), and the tallest stack is taller than an upright phone's
 * screen above its navigation bar (21 px left). There the case requires
 * *Ride* to come straight after the last notice — the notices, and nothing
 * else, are what is in its way — and lets it be on the screen if the fonts
 * leave room.
 */
const RIDE_AT_THE_TOP: Readonly<Record<ChooserNotices, readonly string[]>> = {
  promise: CHOOSER_VIEWPORTS.map((each) => each.name),
  release: [CHOOSER_VIEWPORTS[0]?.name ?? '', TABLET_IN_THE_SHELL_CHOOSER.name],
  all: [TABLET_IN_THE_SHELL_CHOOSER.name],
};

test.describe('#940 — the pre-ride chooser', () => {
  for (const notices of CHOOSER_NOTICE_STATES) {
    for (const viewport of CHOOSER_VIEWPORTS) {
      const onScreen = RIDE_AT_THE_TOP[notices].includes(viewport.name);
      test(`notices ${notices}: ${onScreen ? 'Ride is on the screen' : 'Ride comes straight after the notices'} after choosing the last route — ${viewport.name}`, async ({
        page,
      }) => {
        await openChooser(page, viewport, 'chooser', notices);
        const ride = await chooseLastAndReadRide(page);
        const margin = ride.fold - ride.bottom;
        const lastNotice = await page.evaluate(() =>
          Math.max(
            ...[...document.querySelectorAll('.oyl-chooser__notices > *')].map(
              (each) => each.getBoundingClientRect().bottom,
            ),
          ),
        );
        console.log(
          `#940 notices ${notices} — ${viewport.name}: Ride at ${ride.top.toFixed(1)}–${ride.bottom.toFixed(1)} px (${ride.height.toFixed(0)} tall), ${margin.toFixed(1)} px above the fold; the notices end at ${lastNotice.toFixed(1)} px, ${(ride.fold - lastNotice).toFixed(1)} px above it`,
        );

        expect(ride.text.length).toBe('Ride '.length + (await maximumRouteName(page)));
        expect(ride.scrollY).toBe(0);
        expect(ride.left).toBeGreaterThanOrEqual(-SUBPIXEL_TOLERANCE);
        expect(ride.right).toBeLessThanOrEqual(viewport.width + SUBPIXEL_TOLERANCE);
        // ONE line, whatever the name (`.oyl-chooser__ride-label`).
        expect(ride.height).toBeLessThanOrEqual(CHOOSER_RIDE_TARGET_PIXELS + SUBPIXEL_TOLERANCE);
        if (onScreen) {
          expect(ride.top).toBeGreaterThanOrEqual(-SUBPIXEL_TOLERANCE);
          expect(margin).toBeGreaterThanOrEqual(viewport.insets ? CHOOSER_FOLD_FLOOR_PIXELS : 0);
          expect(ride.onTop, 'something covers Ride at its own centre').toBe(true);
        } else {
          // Ride straight after the last notice, and nothing else between:
          // what keeps it off the screen is the notices #503 needs read first.
          expect(ride.top - lastNotice).toBeGreaterThanOrEqual(0);
          expect(ride.top - lastNotice).toBeLessThanOrEqual(
            CHOOSER_NOTICE_TO_RIDE_PIXELS + SUBPIXEL_TOLERANCE,
          );
        }
      });
    }
  }

  for (const viewport of CHOOSER_VIEWPORTS) {
    test(`Ride is at least 48 × 48, as laid out and as declared — ${viewport.name}`, async ({
      page,
    }) => {
      await openChooser(page, viewport, 'chooser');
      const ride = await chooseLastAndReadRide(page);
      // The shipped box.
      expect(ride.height).toBeGreaterThanOrEqual(CHOOSER_RIDE_TARGET_PIXELS);
      expect(ride.width).toBeGreaterThanOrEqual(CHOOSER_RIDE_TARGET_PIXELS);
      // The declaration (`.oyl-button--ride`).
      expect(ride.minHeight).toBeGreaterThanOrEqual(CHOOSER_RIDE_TARGET_PIXELS);
      expect(ride.minWidth).toBeGreaterThanOrEqual(CHOOSER_RIDE_TARGET_PIXELS);
      // The third reading, the box with the floor stripped, is the case after
      // this loop: the last route's name wraps, and a two-line Ride is over 48
      // without any floor, so it is read on the first route's one line.
    });
  }

  test('the floor is what holds Ride at 48 px — a one-line Ride, stripped', async ({ page }) => {
    await openChooser(page, TABLET_IN_THE_SHELL_CHOOSER, 'chooser');
    const stripped = await page.evaluate(() => {
      const ride = [
        ...document.querySelectorAll<HTMLButtonElement>('.oyl-chooser__go button'),
      ].find((each) => (each.textContent ?? '').startsWith('Ride '));
      if (ride === undefined) throw new Error('the chooser has no Ride');
      const shipped = ride.getBoundingClientRect().height;
      ride.style.minHeight = '0px';
      ride.style.minWidth = '0px';
      return {
        text: ride.textContent ?? '',
        shipped,
        stripped: ride.getBoundingClientRect().height,
      };
    });
    expect(stripped.text).toBe('Ride Harness hills');
    expect(stripped.shipped).toBeGreaterThanOrEqual(CHOOSER_RIDE_TARGET_PIXELS);
    expect(stripped.stripped).toBeLessThan(CHOOSER_RIDE_TARGET_PIXELS);
  });

  test('the control — the old list puts Ride under the tablet’s floor', async ({ page }) => {
    await openChooser(page, TABLET_IN_THE_SHELL_CHOOSER, 'list');
    const ride = await chooseLastAndReadRide(page);
    const margin = ride.fold - ride.bottom;
    console.log(
      `#940 — the control, ${TABLET_IN_THE_SHELL_CHOOSER.name}: Ride ends ${margin.toFixed(1)} px above the fold`,
    );
    expect(margin).toBeLessThan(CHOOSER_FOLD_FLOOR_PIXELS);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`a card's focus ring is 3:1, and the arrow keys move the choice — ${colorScheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme });
      await openChooser(page, TABLET_IN_THE_SHELL_CHOOSER, 'chooser');
      expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(colorScheme);
      await page.evaluate(() => {
        (document.activeElement as HTMLElement | null)?.blur();
      });
      let onRadio = false;
      for (let press = 0; press < 40 && !onRadio; press += 1) {
        await page.keyboard.press('Tab');
        onRadio = await page.evaluate(
          () => document.activeElement?.classList.contains('oyl-chooser__radio') ?? false,
        );
      }
      expect(onRadio, 'Tab never reached a route card').toBe(true);
      const rings = await page.evaluate(() => {
        const radio = document.activeElement as HTMLInputElement;
        const card = radio.closest('.oyl-chooser__card') as HTMLElement;
        const paintedBehind = (element: Element): string => {
          for (let at = element.parentElement; at !== null; at = at.parentElement) {
            const background = getComputedStyle(at).backgroundColor;
            if (background !== 'rgba(0, 0, 0, 0)' && background !== 'transparent') {
              return background;
            }
          }
          return getComputedStyle(document.documentElement).backgroundColor;
        };
        const read = (element: Element) => {
          const style = getComputedStyle(element);
          return {
            colour: style.outlineColor,
            style: style.outlineStyle,
            width: Number.parseFloat(style.outlineWidth),
            surface: paintedBehind(element),
          };
        };
        return {
          visible: radio.matches(':focus-visible'),
          checked: radio.checked,
          card: read(card),
          radio: read(radio),
        };
      });
      expect(rings.visible).toBe(true);
      for (const ring of [rings.card, rings.radio]) {
        expect(ring.style).toBe('solid');
        expect(ring.width).toBeGreaterThanOrEqual(2);
        expect(
          contrastRatio(hexOf(ring.colour), hexOf(ring.surface)),
          `${ring.colour} on ${ring.surface}`,
        ).toBeGreaterThanOrEqual(AA_LARGE_TEXT_OR_NON_TEXT);
      }

      // Native radio behaviour: an arrow key moves the choice, and Ride follows.
      const rideText = () =>
        page.evaluate(
          () => [...document.querySelectorAll('.oyl-chooser__go button')].at(-1)?.textContent,
        );
      const before = await rideText();
      await page.keyboard.press('ArrowDown');
      const after = {
        ride: await rideText(),
        focused: await page.evaluate(
          () => document.activeElement?.classList.contains('oyl-chooser__radio') ?? false,
        ),
      };
      expect(after.focused).toBe(true);
      expect(after.ride).not.toBe(before);

      // The tab order is notices, Ride, the cards, the loadout: Tab leaves the
      // group for the loadout and never meets Ride again, and Shift+Tab from
      // the group lands on Ride, now named for the route just chosen.
      const where = () =>
        page.evaluate(() => {
          const element = document.activeElement;
          if (element === null) return 'nothing';
          if (element.closest('.oyl-chooser__cards') !== null) return 'card';
          if (element.closest('.oyl-chooser__loadout') !== null) return 'loadout';
          if (element.closest('.oyl-chooser__go') !== null) return 'ride';
          return 'elsewhere';
        });
      const order: string[] = [];
      for (let press = 0; press < 20; press += 1) {
        await page.keyboard.press('Tab');
        const at = await where();
        if (at !== 'loadout' && order.length > 0) break;
        order.push(at);
      }
      expect(order[0], order.join(' → ')).toBe('loadout');
      expect(order, order.join(' → ')).not.toContain('ride');
      expect(order, order.join(' → ')).not.toContain('card');
      for (let press = 0; press < 20 && (await where()) !== 'card'; press += 1) {
        await page.keyboard.press('Shift+Tab');
      }
      await page.keyboard.press('Shift+Tab');
      expect(await where()).toBe('ride');
      expect(await rideText()).toBe(after.ride);
    });
  }
});

/*
 * #940's second review — the two blockers, as hit tests with NOTHING moved.
 *
 * - **#503**: whenever *Ride* is the topmost thing at its centre, every notice
 *   above it is reached by `elementFromPoint` over its WHOLE box at
 *   `scrollY === 0`; and at every scroll position, no point of a notice that is
 *   on the screen lands on anything but the notice (the shell's sticky header
 *   over a notice scrolled under it counts as scrolled past, not obscured).
 *   The notices also stand above *Ride* on the page. Measured in all three
 *   notice states, the release fault + promise among them, at every size the
 *   review measured a pinned *Ride* over the promise.
 * - **SC 2.4.11**: with the LONGEST route name chosen, a Tab walk forwards and
 *   a Shift+Tab walk backwards through every control in the chooser, in which
 *   no focused control lies behind anything pinned anywhere in the document,
 *   or off the screen — not wholly, and not by one pixel.
 */
test.describe('#940 — the notices are never hidden while Ride is offered, and focus is never under anything pinned', () => {
  for (const notices of CHOOSER_NOTICE_STATES) {
    for (const viewport of CHOOSER_REVIEW_VIEWPORTS) {
      test(`notices ${notices}: every notice is unobscured whenever Ride is — ${viewport.name}`, async ({
        page,
      }) => {
        await openChooser(page, viewport, 'chooser', notices);
        await chooseLast(page);
        const sights = await sightsAt(page, 'sweep');
        const first = sights[0] as ChooserSight;
        const share = (notice: ChooserSight['notices'][number]) =>
          ((100 * notice.reached) / notice.points).toFixed(0);
        console.log(
          `#940 #503 notices ${notices} — ${viewport.name}: at scrollY 0 Ride ${first.rideOnTop ? 'on top' : 'not on the screen'}, ${first.notices
            .map((each) => `${each.label} ${share(each)} %`)
            .join(
              ', ',
            )}; ${String(sights.filter((each) => each.rideOnTop).length)} of ${String(sights.length)} scroll positions show Ride`,
        );
        expect(first.scrollY).toBe(0);
        expect(first.notices.map((each) => each.label)).toEqual(CHOOSER_NOTICE_LABELS[notices]);
        for (const notice of first.notices) {
          expect(notice.bottom, `${notice.label} is not above Ride`).toBeLessThanOrEqual(
            first.rideTop + SUBPIXEL_TOLERANCE,
          );
        }
        if (first.rideOnTop) {
          for (const notice of first.notices) {
            expect(
              notice.reached,
              `Ride is on the screen at scrollY 0 and ${notice.label} is ${share(notice)} % reached`,
            ).toBe(notice.points);
          }
        }
        for (const sight of sights) {
          if (!sight.rideOnTop) continue;
          for (const notice of sight.notices) {
            expect(
              notice.obscured,
              `at scrollY ${sight.scrollY.toFixed(0)}, ${notice.label} is covered while Ride is on top`,
            ).toBe(0);
          }
        }
      });
    }
  }

  for (const notices of ['promise', 'all'] as const) {
    for (const viewport of CHOOSER_REVIEW_VIEWPORTS) {
      for (const direction of ['forwards', 'backwards'] as const) {
        test(`notices ${notices}, the longest route name: Tab ${direction}, and no focused control is under anything pinned — ${viewport.name}`, async ({
          page,
        }) => {
          await openChooser(page, viewport, 'chooser', notices);
          const name = await chooseLast(page);
          expect(name.length).toBe(await maximumRouteName(page));
          const walk = await tabWalk(page, direction);
          console.log(
            `#940 Tab ${direction}, notices ${notices} — ${viewport.name}: ${walk
              .map(
                (each) =>
                  `${each.name.slice(0, 24)} ${each.covered.toFixed(0)}/${each.height.toFixed(0)}`,
              )
              .join(' | ')}`,
          );
          expect(
            walk.some((each) => each.name.startsWith('Ride ')),
            'the walk never reached Ride',
          ).toBe(true);
          expect(walk.length).toBeGreaterThanOrEqual(8);
          for (const step of walk) {
            expect(
              step.covered,
              `${step.name} is behind something pinned, or off the screen, when focused`,
            ).toBeLessThanOrEqual(SUBPIXEL_TOLERANCE);
          }
        });
      }
    }
  }
});

/** `rgb(16, 18, 21)` → `#101215`, for {@link contrastRatio}. */
function hexOf(rgb: string): string {
  const channels = /^rgba?\((\d+), (\d+), (\d+)/.exec(rgb);
  if (channels === null) throw new Error(`not an opaque rgb() colour: ${rgb}`);
  return `#${channels
    .slice(1, 4)
    .map((channel) => Number(channel).toString(16).padStart(2, '0'))
    .join('')}`;
}

/*
 * #1011 — Phase 2 of epic #935: the routes as TILES (the drawing fills the
 * tile, the facts on a solid band at its foot, the chosen tile told by a tick
 * and a word as well as its edge), two columns on a tablet and one on a phone,
 * one full-width *Ride*, and the realistic world as one line. Every #940 case
 * above still runs on this layout; these read what is new.
 *
 * Its control, `?picker=list` (the old layout, one route per row), must read
 * ONE column on the tablets — which is what makes "two columns" a measurement
 * of the shipped rule rather than of the harness.
 */
const TILE_VIEWPORTS: readonly (ChooserViewport & { readonly columns: number })[] = [
  { ...(CHOOSER_VIEWPORTS[0] as ChooserViewport), columns: 1 },
  { ...(CHOOSER_VIEWPORTS[1] as ChooserViewport), columns: 1 },
  { ...TABLET_IN_THE_SHELL_CHOOSER, columns: 2 },
  { name: 'a tablet upright — 800×1280', width: 800, height: 1280, insets: false, columns: 2 },
];

interface TileReading {
  readonly columns: number;
  readonly tiles: readonly {
    readonly width: number;
    readonly shapeWidth: number;
    readonly shapeHeight: number;
    readonly shapeLeftInset: number;
    readonly bandBottomInset: number;
    readonly shapeToBand: number;
    readonly bandBackground: string;
    readonly bandText: string;
    readonly chosenMark: boolean;
    readonly chosenVisible: boolean;
    readonly doubledEdge: string;
  }[];
  readonly rideWidth: number;
  readonly goWidth: number;
  readonly rideHeight: number;
  readonly overlay: string;
}

async function readTiles(page: Page): Promise<TileReading> {
  return page.evaluate(() => {
    const cards = [...document.querySelectorAll<HTMLElement>('.oyl-chooser__card')];
    const firstTop = cards[0]?.getBoundingClientRect().top ?? 0;
    const columns = cards.filter(
      (card) => Math.abs(card.getBoundingClientRect().top - firstTop) < 1,
    ).length;
    const ride = [...document.querySelectorAll<HTMLElement>('.oyl-chooser__go button')][0];
    const go = document.querySelector<HTMLElement>('.oyl-chooser__go');
    const probe = document.createElement('div');
    probe.style.background = 'var(--oyl-color-surface-overlay)';
    document.body.append(probe);
    const overlay = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return {
      columns,
      tiles: cards.map((card) => {
        const box = card.getBoundingClientRect();
        const border = Number.parseFloat(getComputedStyle(card).borderLeftWidth);
        const shape = card.querySelector('svg.oyl-chooser__shape')?.getBoundingClientRect();
        const band = card.querySelector<HTMLElement>('.oyl-chooser__facts');
        const bandBox = band?.getBoundingClientRect();
        const mark = card.querySelector<HTMLElement>('.oyl-chooser__chosen');
        const markBox = mark?.getBoundingClientRect();
        return {
          width: box.width - 2 * border,
          shapeWidth: shape?.width ?? 0,
          shapeHeight: shape?.height ?? 0,
          shapeLeftInset: (shape?.left ?? 0) - (box.left + border),
          bandBottomInset: box.bottom - border - (bandBox?.bottom ?? 0),
          shapeToBand: (bandBox?.top ?? 0) - (shape?.bottom ?? 0),
          bandBackground: band === null ? '' : getComputedStyle(band).backgroundColor,
          bandText: band?.textContent ?? '',
          chosenMark: mark !== null,
          chosenVisible:
            mark !== null &&
            markBox !== undefined &&
            markBox.width > 0 &&
            getComputedStyle(mark).visibility === 'visible',
          doubledEdge: getComputedStyle(card, '::before').boxShadow,
        };
      }),
      rideWidth: ride?.getBoundingClientRect().width ?? 0,
      goWidth: go?.getBoundingClientRect().width ?? 0,
      rideHeight: ride?.getBoundingClientRect().height ?? 0,
      overlay,
    };
  });
}

test.describe('#1011 — route tiles, one full-width Ride, the realistic world in one line', () => {
  for (const viewport of TILE_VIEWPORTS) {
    test(`tiles in ${String(viewport.columns)} column(s), each filled by its drawing over a solid band — ${viewport.name}`, async ({
      page,
    }) => {
      await openChooser(page, viewport, 'chooser');
      const read = await readTiles(page);
      console.log(
        `#1011 ${viewport.name}: ${String(read.columns)} column(s), tile ${read.tiles[0]?.width.toFixed(0) ?? '?'} px, drawing ${read.tiles[0]?.shapeWidth.toFixed(0) ?? '?'}×${read.tiles[0]?.shapeHeight.toFixed(0) ?? '?'} px; Ride ${read.rideWidth.toFixed(0)} of ${read.goWidth.toFixed(0)} px`,
      );
      expect(read.columns).toBe(viewport.columns);
      expect(read.tiles.length).toBeGreaterThan(1);
      for (const [index, tile] of read.tiles.entries()) {
        // The drawing fills the tile, edge to edge.
        expect(Math.abs(tile.shapeLeftInset)).toBeLessThanOrEqual(SUBPIXEL_TOLERANCE);
        expect(tile.shapeWidth).toBeGreaterThanOrEqual(tile.width - SUBPIXEL_TOLERANCE);
        expect(tile.shapeHeight).toBeGreaterThanOrEqual(100);
        // The facts on a solid band at the foot, in the declared surface.
        expect(Math.abs(tile.bandBottomInset)).toBeLessThanOrEqual(SUBPIXEL_TOLERANCE);
        // ...and the drawing stands on it: the slack in a row is sky, above.
        expect(Math.abs(tile.shapeToBand)).toBeLessThanOrEqual(SUBPIXEL_TOLERANCE);
        expect(tile.bandBackground).toBe(read.overlay);
        expect(tile.bandText).toMatch(/ · climb .+ · steepest \d+%$/);
        // The chosen tile: a tick and a word, and the doubled edge.
        expect(tile.chosenMark).toBe(index === 0);
        if (index === 0) {
          expect(tile.chosenVisible).toBe(true);
          expect(tile.doubledEdge).toContain('inset');
        } else {
          expect(tile.doubledEdge).toBe('none');
        }
      }
      // One full-width Ride, still 48 px.
      expect(read.rideWidth).toBeGreaterThanOrEqual(read.goWidth - SUBPIXEL_TOLERANCE);
      expect(read.rideHeight).toBeGreaterThanOrEqual(CHOOSER_RIDE_TARGET_PIXELS);
    });
  }

  test('control: the old one-per-row layout reads ONE column on the tablet', async ({ page }) => {
    await openChooser(page, TABLET_IN_THE_SHELL_CHOOSER, 'list');
    expect((await readTiles(page)).columns).toBe(1);
  });

  for (const viewport of CHOOSER_VIEWPORTS) {
    test(`the realistic world is ONE line, first, and the promise’s place is last — ${viewport.name}`, async ({
      page,
    }) => {
      await openChooser(page, viewport, 'chooser', 'all');
      const line = await page.evaluate(() => {
        const world = document.querySelector<HTMLElement>('.oyl-chooser__world');
        // #5057: of the notices under the two switches; *Not released* is above them.
        const notices = [
          ...document.querySelectorAll('.oyl-chooser__company ~ .oyl-chooser__notices > *'),
        ];
        const summary = world?.querySelector('summary')?.getBoundingClientRect();
        const words = world?.querySelector('p');
        const range = document.createRange();
        if (words) range.selectNodeContents(words);
        return {
          slack: (words?.getBoundingClientRect().width ?? 0) - range.getBoundingClientRect().width,
          height: world?.getBoundingClientRect().height ?? 0,
          first: notices[0] === world,
          summaryHeight: summary?.height ?? 0,
          summaryWidth: summary?.width ?? 0,
          link: world?.querySelector('a')?.textContent ?? '',
        };
      });
      console.log(
        `#1011 the realistic world's line — ${viewport.name}: ${line.height.toFixed(1)} px tall, ${line.slack.toFixed(1)} px to spare beside its words`,
      );
      expect(line.first).toBe(true);
      expect(line.link).toBe('Change in Settings');
      // One row: the ⓘ's 44 px target and the border, and nothing else.
      expect(line.height).toBeLessThanOrEqual(44 + 4 + SUBPIXEL_TOLERANCE);
      expect(line.summaryHeight).toBeGreaterThanOrEqual(44);
      expect(line.summaryWidth).toBeGreaterThanOrEqual(44);
    });
  }
});

/*
 * #1221, #2381 — the line under *Ride* saying the press records the ride.
 * `?notices=all` has nothing recording under it (`ride-harness.tsx`
 * §`rideMovingSeconds`) and a port that can record, so the line stands with
 * the tallest stack of notices. Held: it is BELOW *Ride* — so nothing #940
 * measures above it moved — within the screen's width, and its words not
 * covered once scrolled to. Since #2381 it carries no control: #1221's
 * *Record this ride* is gone, and the line holds none.
 */
test.describe('#1221, #2381 — the chooser says, under Ride, that the press records', () => {
  for (const viewport of CHOOSER_VIEWPORTS) {
    test(`the line is under Ride, within the screen, and holds no control — ${viewport.name}`, async ({
      page,
    }) => {
      await openChooser(page, viewport, 'chooser', 'all');
      const read = await page.evaluate(() => {
        const box = (element: Element | null | undefined) => {
          if (element === null || element === undefined) return undefined;
          const rect = element.getBoundingClientRect();
          return {
            top: rect.top,
            bottom: rect.bottom,
            left: rect.left,
            right: rect.right,
            width: rect.width,
            height: rect.height,
          };
        };
        const line = document.querySelector('.oyl-chooser__recording');
        line?.scrollIntoView({ block: 'center' });
        const ride = [
          ...document.querySelectorAll<HTMLButtonElement>('.oyl-chooser__go button'),
        ].find((each) => (each.textContent ?? '').startsWith('Ride '));
        const words = line?.querySelector('p') ?? undefined;
        const controls = line?.querySelectorAll('button, a, input').length ?? 0;
        const wordsBox = box(words);
        const hit =
          wordsBox === undefined
            ? null
            : document.elementFromPoint(
                wordsBox.left + Math.min(8, wordsBox.width / 2),
                wordsBox.top + wordsBox.height / 2,
              );
        return {
          ride: box(ride),
          line: box(line),
          controls,
          text: words?.textContent ?? '',
          onTop: hit !== null && words !== undefined && words.contains(hit),
        };
      });
      console.log(
        `#2381 — ${viewport.name}: Ride ends at ${String(read.ride?.bottom.toFixed(1))} px, the line at ${String(read.line?.top.toFixed(1))}–${String(read.line?.bottom.toFixed(1))} px`,
      );
      // The owner's words of 2026-11-08 (#2381), label and sentence.
      expect(read.text).toBe(
        'Recording on · Pressing Ride records this ride. When you end it, you choose whether to save it or discard it.',
      );
      if (read.ride === undefined || read.line === undefined) {
        throw new Error('the chooser has no Ride, or no line under it');
      }
      expect(read.line.top).toBeGreaterThanOrEqual(read.ride.bottom - SUBPIXEL_TOLERANCE);
      expect(read.line.left).toBeGreaterThanOrEqual(-SUBPIXEL_TOLERANCE);
      expect(read.line.right).toBeLessThanOrEqual(viewport.width + SUBPIXEL_TOLERANCE);
      expect(read.controls).toBe(0);
      expect(read.onTop, 'something covers the line’s words').toBe(true);
    });
  }
});

/*
 * #1970 — THE LAP RACE'S SWITCH, ON THE SCREEN, ON A LOOP.
 *
 * `ride.html?picker=chooser&lap=riding`: the chooser's first route, the one
 * chosen when it opens, is a loop (`ride-harness.tsx` §`LAP`), so the chooser
 * offers the race. On the owner's tablet in the shell — 1280×800 with the
 * #439 insets — and with the page at `scrollY === 0`, the race's switch is
 * whole on the screen above the fold, the topmost thing at its own centre,
 * with #503's promise alone and with the tallest stack of notices above
 * *Ride*. Every margin is printed.
 *
 * ⚠️ **The control** moves the race's control back to the END of the loadout,
 * where it was until #1970 (under the pacer, the position and the wind): its
 * switch must then be below the fold, or this measures nothing.
 */
async function readRaceSwitch(
  page: Page,
  movedLast: boolean,
): Promise<{
  readonly top: number;
  readonly bottom: number;
  readonly fold: number;
  readonly onTop: boolean;
}> {
  return page.evaluate((last) => {
    const race = document.querySelector('.oyl-chooser__loadout > .oyl-game__lap-race');
    if (race === null) throw new Error('the chooser offers no lap race on the loop');
    if (last) race.parentElement?.append(race);
    window.scrollTo(0, 0);
    const box = race.querySelector('input[role="switch"]')?.getBoundingClientRect();
    if (box === undefined) throw new Error('the lap race has no switch');
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;visibility:hidden;bottom:0;height:env(safe-area-inset-bottom,0px)';
    document.body.append(probe);
    const inset = probe.getBoundingClientRect().height;
    probe.remove();
    return {
      top: box.top,
      bottom: box.bottom,
      fold: window.innerHeight - inset,
      onTop: hit !== null && race.contains(hit),
    };
  }, movedLast);
}

/*
 * #5057 — THE PACER'S AND THE GROUP'S SWITCHES, BEFORE *RIDE*.
 *
 * At `scrollY === 0`, on every chooser viewport and with every stack of
 * notices, both switches are whole on the screen, above *Ride*, the topmost
 * thing at their own centres and 48 px targets. On an upright phone they were
 * about 1200 px under the fold, below every route card. Turning one on in the other's
 * place moves *Ride* nowhere; and under *Ride*, where the loadout is not beside
 * the cards, a 48 px button leads to that one's settings and brings them into view.
 * On a loop, what a lap race does to them is said in the same one line.
 */
test.describe('#5057 — the pacer and the group are chosen before Ride', () => {
  const readCompany = (page: Page) =>
    page.evaluate(() => {
      const ride = document.querySelector('.oyl-chooser__go button');
      if (ride === null) throw new Error('the chooser has no Ride');
      const nav = document.querySelector<HTMLElement>('.oyl-nav')?.getBoundingClientRect();
      const fold =
        nav !== undefined && nav.width >= window.innerWidth - 1 ? nav.top : window.innerHeight;
      return {
        scrollY: window.scrollY,
        fold,
        rideTop: ride.getBoundingClientRect().top,
        switches: [
          ...document.querySelectorAll<HTMLInputElement>('.oyl-chooser__company input'),
        ].map((input) => {
          const row = input.closest('label');
          if (row === null) throw new Error('a switch with no label');
          const box = row.getBoundingClientRect();
          const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          return {
            name: (row.textContent ?? '').trim(),
            top: box.top,
            bottom: box.bottom,
            right: box.right,
            height: box.height,
            onTop: hit !== null && row.contains(hit),
          };
        }),
      };
    });

  for (const notices of CHOOSER_NOTICE_STATES) {
    for (const viewport of CHOOSER_VIEWPORTS) {
      test(`notices ${notices}: both switches are whole on the screen above Ride — ${viewport.name}`, async ({
        page,
      }) => {
        await openChooser(page, viewport, 'chooser', notices);
        const seen = await readCompany(page);
        console.log(
          `#5057 notices ${notices} — ${viewport.name}: ${seen.switches.map((each) => `${each.name} ${each.top.toFixed(1)}–${each.bottom.toFixed(1)} px`).join('; ')}; Ride at ${seen.rideTop.toFixed(1)}, the fold at ${seen.fold.toFixed(1)}`,
        );
        expect(seen.scrollY).toBe(0);
        expect(seen.switches.map((each) => each.name)).toEqual([
          'Ride against a pacer',
          'Ride with a group',
        ]);
        for (const each of seen.switches) {
          expect(each.height, each.name).toBeGreaterThanOrEqual(48 - SUBPIXEL_TOLERANCE);
          expect(each.top, each.name).toBeGreaterThanOrEqual(0);
          expect(each.bottom, each.name).toBeLessThanOrEqual(seen.fold);
          expect(each.bottom, each.name).toBeLessThanOrEqual(seen.rideTop);
          expect(each.right, each.name).toBeLessThanOrEqual(viewport.width);
          expect(each.onTop, `something covers ${each.name}`).toBe(true);
        }
      });
    }
  }

  for (const viewport of CHOOSER_VIEWPORTS) {
    test(`one in the other’s place moves Ride nowhere, and its settings are a press away — ${viewport.name}`, async ({
      page,
    }) => {
      await openChooser(page, viewport, 'chooser');
      await page.getByRole('switch', { name: 'Ride against a pacer' }).click();
      const before = await readCompany(page);
      await page.getByRole('switch', { name: 'Ride with a group' }).click();
      await expect(page.getByText('The group has replaced the pacer on this ride.')).toBeVisible();
      const after = await readCompany(page);
      expect(after.rideTop + after.scrollY).toBeCloseTo(before.rideTop + before.scrollY, 0);
      const speed = page.getByLabel(/^Group average speed/);
      const toSettings = page.getByRole('button', { name: 'Set up the group' });
      if (viewport.width >= 960) {
        // Your ride stands beside the cards, so there is no way to it to offer.
        await expect(toSettings).toBeHidden();
        await expect(speed).toBeInViewport();
        return;
      }
      await expect(speed).not.toBeInViewport();
      expect((await toSettings.boundingBox())?.height).toBeGreaterThanOrEqual(48);
      await toSettings.click();
      await expect(page.getByRole('group', { name: 'The group', exact: true })).toBeFocused();
      await expect(page.getByRole('heading', { name: 'The group' })).toBeInViewport({ ratio: 1 });
    });
  }

  /*
   * The press leaves a gap over the settings' heading, under the status bar
   * where there is one. Flush with the top of the screen, a fraction of a
   * pixel of the heading was cut off, at sizes that differ between Linux and a
   * Mac, so the gap is measured: a whole pixel is the least that holds on both.
   * ⚠️ The pacer's settings on the upright tablet are near the page's end, so
   * the scroll stops short of the top there with or without the gap: the other
   * five cases are the ones that go red without it.
   */
  for (const viewport of [
    ...CHOOSER_VIEWPORTS.filter((each) => each.width < 960),
    { name: 'an upright tablet, insets 36/32 — 800×1280', width: 800, height: 1280, insets: true },
  ]) {
    for (const [choice, way, heading] of [
      ['Ride against a pacer', 'Set the pacer’s intensity', 'The pacer'],
      ['Ride with a group', 'Set up the group', 'The group'],
    ] as const) {
      test(`${heading}: the way to its settings leaves a gap above them — ${viewport.name}`, async ({
        page,
      }) => {
        await openChooser(page, viewport, 'chooser');
        const covered = (await resolvedInsets(page)).top;
        expect(covered).toBe(viewport.insets ? PIXEL_TABLET_LANDSCAPE_INSETS.top : 0);
        await page.getByRole('switch', { name: choice }).click();
        await page.getByRole('button', { name: way }).click();
        await expect(page.getByRole('group', { name: heading, exact: true })).toBeFocused();
        const title = page.getByRole('heading', { name: heading, exact: true });
        await expect(title).toBeInViewport({ ratio: 1 });
        const top = await title.evaluate((element) => element.getBoundingClientRect().top);
        console.log(`#5057 ${heading} — ${viewport.name}: ${(top - covered).toFixed(2)} px of gap`);
        expect(top - covered).toBeGreaterThanOrEqual(1);
      });
    }
  }

  for (const viewport of CHOOSER_VIEWPORTS) {
    test(`a lap race and the pacer or the group, each said in the same line, and Ride does not move — ${viewport.name}`, async ({
      page,
    }) => {
      await openChooser(page, viewport, 'chooser', 'promise', '&lap=riding');
      const line = page.locator('.oyl-chooser__company-line');
      const rideTop = async (): Promise<number> => {
        const seen = await readCompany(page);
        return seen.rideTop + seen.scrollY;
      };
      const pacer = page.getByRole('switch', { name: 'Ride against a pacer' });
      await pacer.click();
      const before = await rideTop();
      await page.getByRole('switch', { name: 'Ride a lap race' }).click();
      await expect(line).toHaveText('No pacer in a lap race. It stays on for your other rides.');
      await expect(pacer).toBeChecked();
      expect(await rideTop()).toBeCloseTo(before, 0);
      await page.getByRole('switch', { name: 'Ride with a group' }).click();
      await expect(line).toHaveText('The group has replaced the pacer and the lap race.');
      expect(await rideTop()).toBeCloseTo(before, 0);
      await page.getByRole('switch', { name: 'Ride a lap race' }).click();
      await expect(line).toHaveText('The lap race has replaced the group on this ride.');
      expect(await rideTop()).toBeCloseTo(before, 0);
    });
  }
});

test.describe('#1970 — the lap race’s switch is on the screen on a loop, on the tablet', () => {
  for (const notices of ['promise', 'all'] as const) {
    test(`notices ${notices}: the switch is whole above the fold at scrollY 0 — ${TABLET_IN_THE_SHELL_CHOOSER.name}`, async ({
      page,
    }) => {
      await openChooser(page, TABLET_IN_THE_SHELL_CHOOSER, 'chooser', notices, '&lap=riding');
      const seen = await readRaceSwitch(page, false);
      console.log(
        `#1970 notices ${notices}: the race switch at ${seen.top.toFixed(1)}–${seen.bottom.toFixed(1)} px, ${(seen.fold - seen.bottom).toFixed(1)} px above the fold`,
      );
      expect(seen.top).toBeGreaterThanOrEqual(-SUBPIXEL_TOLERANCE);
      expect(seen.bottom).toBeLessThanOrEqual(seen.fold + SUBPIXEL_TOLERANCE);
      expect(seen.onTop, 'something covers the race switch at its own centre').toBe(true);
    });
  }

  test('the control — the race last in the loadout puts its switch below the fold', async ({
    page,
  }) => {
    await openChooser(page, TABLET_IN_THE_SHELL_CHOOSER, 'chooser', 'promise', '&lap=riding');
    // #2330: the wind's speed and direction boxes show only while its switch
    // is on, and before #1970 they always showed. On, with a speed it
    // accepts, this is the loadout #1970 moved the race out from under, with
    // no refusal adding height that loadout did not have. Off, the race last
    // ends 743 px down on a 768 px fold, and this control would measure
    // nothing. #3647: the wind is inside *Advanced*, opened first.
    await page.locator('details.oyl-advanced > summary').click();
    await page.getByRole('switch', { name: 'Ride in a wind' }).click();
    await page.getByRole('spinbutton', { name: /^Wind speed/ }).fill('12');
    await expect(page.locator('#oyl-game-wind-problem')).toHaveCount(0);
    const seen = await readRaceSwitch(page, true);
    console.log(
      `#1970 — the control: the race switch at ${seen.top.toFixed(1)} px, the fold at ${seen.fold.toFixed(1)} px`,
    );
    expect(seen.top).toBeGreaterThan(seen.fold);
  });
});

/*
 * #3647 — *ADVANCED* IN *YOUR RIDE*, ON THE TABLET.
 *
 * `ride.html?picker=chooser&world=realistic`: a saved route chosen and the
 * realistic world chosen on this device, so a Delivery round is offered
 * (`ride-harness.tsx` §`REALISTIC_ASKED`). On the owner's tablet in the
 * shell — 1280×800 with the #439 insets — at `scrollY === 0`:
 *
 * - the *Advanced* row is a 48 px target, closed on a new device, and the
 *   panel's LAST part, under the Delivery switch;
 * - the Delivery switch stands higher by the whole height of the riding
 *   position and the wind than with those two back where they were before
 *   #3647, between the group and the light and weather — which is the control,
 *   taken in the same page after the first reading.
 *
 * ⚠️ **Not "on the first screen".** #3647 expected the Delivery switch above
 * the fold once the position and the wind were tucked; measured, it is not:
 * the ghost, pacer, draft and group switches and the five light-and-weather
 * chips with their sentence, which the issue keeps visible, put it about
 * 230 px under the fold (it was about 380). The margin is printed, so the
 * day it is above the fold is seen here.
 */
interface AdvancedAndDelivery {
  readonly summaryHeight: number;
  readonly summaryTop: number;
  readonly open: boolean;
  readonly top: number;
  readonly bottom: number;
  readonly fold: number;
  /** The riding position's and the wind's boxes, summed: what the control moves back. */
  readonly moved: number;
}

async function readAdvancedAndDelivery(
  page: Page,
  positionAndWindOut: boolean,
): Promise<AdvancedAndDelivery> {
  return page.evaluate((out) => {
    const loadout = document.querySelector('.oyl-chooser__loadout');
    const advanced = loadout?.querySelector<HTMLDetailsElement>(':scope > details.oyl-advanced');
    if (loadout === null || loadout === undefined || advanced === null || advanced === undefined) {
      throw new Error('the chooser has no Advanced at the end of Your ride');
    }
    const position = loadout.querySelector<HTMLElement>('.oyl-game__position');
    const wind = loadout.querySelector<HTMLElement>('.oyl-game__wind');
    if (position === null || wind === null) throw new Error('no riding position or wind');
    let moved = 0;
    if (out) {
      const sky = loadout.querySelector(':scope > .oyl-game__sky');
      if (sky === null) throw new Error('no light and weather to put them before');
      sky.before(position, wind);
      const margins = (each: HTMLElement): number => {
        const style = getComputedStyle(each);
        return Number.parseFloat(style.marginTop) + Number.parseFloat(style.marginBottom);
      };
      moved =
        position.getBoundingClientRect().height +
        margins(position) +
        wind.getBoundingClientRect().height +
        margins(wind);
    }
    window.scrollTo(0, 0);
    const summary = advanced.querySelector(':scope > summary')?.getBoundingClientRect();
    const box = loadout
      .querySelector('.oyl-game__delivery input[role="switch"]')
      ?.getBoundingClientRect();
    if (summary === undefined || box === undefined) {
      throw new Error('no Advanced summary, or no Delivery switch on the chooser');
    }
    const probe = document.createElement('div');
    probe.style.cssText =
      'position:fixed;visibility:hidden;bottom:0;height:env(safe-area-inset-bottom,0px)';
    document.body.append(probe);
    const inset = probe.getBoundingClientRect().height;
    probe.remove();
    return {
      summaryHeight: summary.height,
      summaryTop: summary.top,
      open: advanced.open,
      top: box.top,
      bottom: box.bottom,
      fold: window.innerHeight - inset,
      moved,
    };
  }, positionAndWindOut);
}

test.describe('#3647 — Advanced in Your ride, on the tablet', () => {
  test(`the Advanced row is a 48 px target at the panel's end, and the Delivery switch rises by what it holds — ${TABLET_IN_THE_SHELL_CHOOSER.name}`, async ({
    page,
  }) => {
    await openChooser(page, TABLET_IN_THE_SHELL_CHOOSER, 'chooser', 'promise', '&world=realistic');
    const seen = await readAdvancedAndDelivery(page, false);
    // The control, in the same page: the position and the wind back in the panel.
    const before = await readAdvancedAndDelivery(page, true);
    console.log(
      `#3647 the Advanced row ${seen.summaryHeight.toFixed(1)} px tall at ${seen.summaryTop.toFixed(1)} px; ` +
        `the Delivery switch at ${seen.top.toFixed(1)}–${seen.bottom.toFixed(1)} px, ${(seen.bottom - seen.fold).toFixed(1)} px under the fold at ${seen.fold.toFixed(1)}; ` +
        `with the position and the wind back in the panel (${before.moved.toFixed(1)} px) at ${before.top.toFixed(1)} px, ${(before.bottom - before.fold).toFixed(1)} px under it`,
    );
    expect(seen.open, 'closed on a new device').toBe(false);
    expect(seen.summaryHeight).toBeGreaterThanOrEqual(
      CHOOSER_RIDE_TARGET_PIXELS - SUBPIXEL_TOLERANCE,
    );
    // Last in the panel: under the Delivery switch, not above it.
    expect(seen.summaryTop).toBeGreaterThan(seen.bottom);
    // The control moved something, and the switch is higher by all of it.
    expect(before.moved).toBeGreaterThan(CHOOSER_RIDE_TARGET_PIXELS);
    expect(before.top - seen.top).toBeGreaterThanOrEqual(before.moved - SUBPIXEL_TOLERANCE);
  });
});

/*
 * #2331 — THE *BUILT-IN CIRCUITS* DISCLOSURE IS DRAWN AS A CONTROL.
 *
 * The owner's ruling on #2326: its open/close control read as plain text — a
 * 16 px `▸` beside a line in body ink, with nothing behind it.
 * `ride.html?picker=chooser&circuits=shipped` hands the chooser the shipped
 * circuits through `loadBuiltInCircuits` (`ride-harness.tsx` §`CIRCUITS`), so
 * the disclosure is drawn closed, as a rider with routes of their own sees it,
 * under the real `theme.css`.
 *
 * Read back: the 44 px row #316's three ways (the shipped box, the
 * declaration, and the box with the floor stripped, which must be shorter —
 * so the declaration is what holds the target); the marker the rule's own,
 * at one and a half times the label and in the label's `accentText`; the row
 * filled with `surfaceOverlay`, the label at 700 and a text pair on the fill;
 * under a pointer, `selected` and `accentHover`, still a text pair; and a
 * press opening it to the circuits, with the marker turned.
 */
interface CircuitsRow {
  readonly height: number;
  readonly width: number;
  readonly declared: number;
  readonly stripped: number;
  readonly weight: number;
  readonly size: number;
  readonly ink: string;
  readonly fill: string;
  readonly marker: string;
  readonly markerSize: number;
  readonly markerInk: string;
}

const CIRCUITS_SUMMARY = 'details.oyl-chooser__circuits > summary';

async function readCircuitsRow(page: Page): Promise<CircuitsRow> {
  return page.locator(CIRCUITS_SUMMARY).evaluate((element) => {
    const style = getComputedStyle(element);
    const marker = getComputedStyle(element, '::before');
    const shipped = element.getBoundingClientRect();
    const read = {
      height: shipped.height,
      width: shipped.width,
      declared: Number.parseFloat(style.minHeight),
      weight: Number(style.fontWeight),
      size: Number.parseFloat(style.fontSize),
      ink: style.color,
      fill: style.backgroundColor,
      marker: marker.content,
      markerSize: Number.parseFloat(marker.fontSize),
      markerInk: marker.color,
    };
    (element as HTMLElement).style.minHeight = '0';
    const stripped = element.getBoundingClientRect().height;
    (element as HTMLElement).style.minHeight = '';
    return { ...read, stripped };
  });
}

async function colourToken(page: Page, property: string): Promise<string> {
  const value = await page.evaluate(
    (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim(),
    property,
  );
  return value.toLowerCase();
}

test.describe('#2331 — the built-in circuits disclosure is drawn as a control', () => {
  for (const viewport of [
    CHOOSER_VIEWPORTS[0] as ChooserViewport,
    TABLET_IN_THE_SHELL_CHOOSER,
  ] as const) {
    test(viewport.name, async ({ page }) => {
      await openChooser(page, viewport, 'chooser', 'promise', '&circuits=shipped');
      const details = page.locator('details.oyl-chooser__circuits');
      const summary = page.locator(CIRCUITS_SUMMARY);
      await summary.scrollIntoViewIfNeeded();
      await expect(summary).toHaveText('Built-in circuits');
      await expect(details).not.toHaveAttribute('open');
      const accentText = await colourToken(page, '--oyl-color-accent-text');
      const accentHover = await colourToken(page, '--oyl-color-accent-hover');
      const surfaceOverlay = await colourToken(page, '--oyl-color-surface-overlay');
      const selected = await colourToken(page, '--oyl-color-selected');

      const rest = await readCircuitsRow(page);
      console.log(
        `#2331 ${viewport.name}: the row ${rest.width.toFixed(1)}×${rest.height.toFixed(1)} px ` +
          `(${rest.stripped.toFixed(1)} without its floor), the marker ${String(rest.markerSize)} px ` +
          `beside a ${String(rest.size)} px label, ` +
          `${contrastRatio(hexOf(rest.ink), hexOf(rest.fill)).toFixed(2)}:1 on its fill`,
      );
      expect(rest.height, 'the shipped box').toBeGreaterThanOrEqual(44);
      expect(rest.width, 'the shipped box').toBeGreaterThanOrEqual(44);
      expect(rest.declared, 'the declaration').toBeGreaterThanOrEqual(44);
      expect(rest.stripped, 'with the floor stripped').toBeLessThan(44);
      // `.oyl-details`' own glyph, never the UA triangle, and half as big again.
      expect(rest.marker).toContain('▸');
      expect(rest.markerSize).toBeGreaterThanOrEqual(1.5 * rest.size);
      expect(hexOf(rest.markerInk)).toBe(accentText);
      // A filled row in the secondary button's pair, not a line of body ink.
      expect(hexOf(rest.ink)).toBe(accentText);
      expect(hexOf(rest.fill)).toBe(surfaceOverlay);
      expect(rest.weight).toBeGreaterThanOrEqual(700);
      expect(contrastRatio(hexOf(rest.ink), hexOf(rest.fill))).toBeGreaterThanOrEqual(AA_TEXT);

      await summary.hover();
      await expect
        .poll(async () => hexOf((await readCircuitsRow(page)).fill), {
          message: 'the fill under a pointer',
        })
        .toBe(selected);
      const hovered = await readCircuitsRow(page);
      expect(hexOf(hovered.ink)).toBe(accentHover);
      expect(hexOf(hovered.markerInk)).toBe(accentHover);
      expect(contrastRatio(hexOf(hovered.ink), hexOf(hovered.fill))).toBeGreaterThanOrEqual(
        AA_TEXT,
      );

      await summary.click();
      await expect(details).toHaveAttribute('open');
      await expect(details.getByRole('radio').first()).toBeVisible();
      expect((await readCircuitsRow(page)).marker).toContain('▾');
    });
  }
});

/*
 * #3587 — A CHOSEN CARD'S NAME BREAKS ONLY BETWEEN WORDS.
 *
 * Seen at the 13-inch iPad's App Store size, 1032×1376: the chooser is two
 * columns there (`theme.css` §"Wide"), the cards' column is narrow and holds
 * two tiles, and the chosen tile's *✓ Chosen* took the width its name needed,
 * so "Bellwether Loop" was drawn "Bell / wet / her / Loo / p".
 *
 * `ride.html?picker=chooser&circuits=shipped` (§"#2331"): the rider's own
 * routes, the first chosen, and the shipped circuits in the disclosure. The
 * case opens it, chooses each circuit in turn as a rider does, and reads the
 * chosen card's name off its RENDERED line boxes: a `Range` over each word,
 * and the distinct line tops its client rects lie on. A word on two lines is
 * a word broken. It reads the rider's own first route the same way (a longer,
 * many-word name), and the *Chosen* mark: on the screen, inside its tile, and
 * clear of the name's box.
 *
 * At #940's three sizes, #1011's upright tablet, the iPad and #940's review's
 * 1024×768, each at the default text size and at 200 % text
 * (`html { font-size: 200% }`, which doubles every rem and moves no media
 * query). #4235: at 200 % the WIDE chooser (`theme.css` §"Wide", from 60 rem:
 * the iPad, 1024×768, the landscape tablet) gave the cards' column 0 px, the
 * loadout's `minmax(20rem, 32rem)` taking the whole row, and every card's
 * name was one letter to a line; the cards now go beside the loadout only
 * where the chooser holds 50 rem, so there it is one column.
 *
 * The name is drawn in the SYSTEM face, so whether a word fits is the host's:
 * a Linux runner's is wider, and at 200 % on the upright tablet two tiles left
 * "Bellwether" too little room there ("Bellweth / er") while a Mac fitted it.
 * Each case therefore also reads the cards' grid, which no face moves: two
 * tiles share a row only while each is at least 10 rem (`theme.css` §"#3587:
 * two tiles only while…").
 *
 * ⚠️ **Two controls**, or this measures cards wide enough that nothing could
 * break. The first puts the pre-#3587 tile back (`CHOSEN_MARK_BESIDE_THE_NAME`)
 * at the iPad's size and requires a word broken. The second puts the pre-#4235
 * wide grid back (`WIDE_GRID_AT_ANY_TEXT_SIZE`) at the iPad's size at 200 %
 * and requires a word broken.
 */
const CHOSEN_NAME_VIEWPORTS: readonly ChooserViewport[] = [
  {
    name: 'an iPad upright, the App Store size — 1032×1376',
    width: 1032,
    height: 1376,
    insets: false,
  },
  ...CHOOSER_VIEWPORTS,
  { name: 'a tablet upright — 800×1280', width: 800, height: 1280, insets: false },
  { name: 'a small tablet in landscape — 1024×768', width: 1024, height: 768, insets: false },
];

/**
 * The tile before #3587, in effect: the mark held beside the name whatever
 * the width (the third `auto` column it had), and the name broken anywhere.
 */
const CHOSEN_MARK_BESIDE_THE_NAME = `
  .oyl-chooser__head { flex-wrap: nowrap !important; }
  .oyl-chooser__chosen { flex-shrink: 0 !important; }`;

/**
 * The wide chooser before #4235, in effect: `theme.css` §"Wide"'s grid on the
 * media query alone, whatever the text size, so at 200 % the loadout's track
 * takes the whole row again.
 */
const WIDE_GRID_AT_ANY_TEXT_SIZE = `
  .oyl-chooser {
    display: grid !important;
    grid-template-columns: minmax(0, 1fr) minmax(20rem, 32rem) !important;
    grid-template-areas: 'lead lead' 'heading loadout' 'cards loadout' !important;
    grid-template-rows: auto auto 1fr !important;
    column-gap: var(--oyl-space-lg) !important;
    align-items: start !important;
  }
  .oyl-chooser > .oyl-chooser__lead { grid-area: lead !important; }
  .oyl-chooser > h2 { grid-area: heading !important; }
  .oyl-chooser > .oyl-chooser__routes { grid-area: cards !important; }
  .oyl-chooser > .oyl-chooser__loadout { grid-area: loadout !important; }`;

interface ChosenNameRead {
  readonly name: string;
  /** The name as drawn, one entry per line box. */
  readonly lines: readonly string[];
  /** Each word whose rects lie on more than one line. */
  readonly broken: readonly string[];
  readonly markVisible: boolean;
  readonly markInTile: boolean;
  readonly markOverName: boolean;
  /** Beside the name it is at the tile's end, as the old third column put it; else under. */
  readonly markPlace: 'beside, at the end' | 'beside, short of the end' | 'under' | 'none';
}

async function readChosenName(page: Page): Promise<ChosenNameRead> {
  return page.evaluate(() => {
    const radio = [...document.querySelectorAll<HTMLInputElement>('.oyl-chooser__radio')].find(
      (each) => each.checked,
    );
    const card = radio?.closest<HTMLElement>('.oyl-chooser__card');
    const label = card?.querySelector<HTMLElement>('.oyl-chooser__name > label');
    const text = label?.firstChild;
    if (card == null || label == null || text == null || text.nodeType !== Node.TEXT_NODE) {
      throw new Error('no chosen card with a name');
    }
    const name = text.textContent ?? '';
    // Every character's line: the top of its one rect, rounded.
    const lineOf: number[] = [];
    const range = document.createRange();
    for (let at = 0; at < name.length; at += 1) {
      range.setStart(text, at);
      range.setEnd(text, at + 1);
      const rect = [...range.getClientRects()].find((each) => each.width > 0);
      lineOf.push(rect === undefined ? Number.NaN : Math.round(rect.top));
    }
    const tops = [...new Set(lineOf.filter((top) => !Number.isNaN(top)))].sort((a, b) => a - b);
    const lines = tops.map((top) =>
      [...name]
        .filter((_, at) => lineOf[at] === top)
        .join('')
        .trim(),
    );
    const broken: string[] = [];
    for (const match of name.matchAll(/\S+/g)) {
      const start = match.index;
      const onLines = new Set(
        lineOf.slice(start, start + match[0].length).filter((top) => !Number.isNaN(top)),
      );
      if (onLines.size > 1) broken.push(match[0]);
    }
    const mark = card.querySelector<HTMLElement>('.oyl-chooser__chosen');
    const markBox = mark?.getBoundingClientRect();
    const cardBox = card.getBoundingClientRect();
    const nameBox = label.getBoundingClientRect();
    const markVisible =
      mark !== null &&
      markBox !== undefined &&
      markBox.width > 0 &&
      markBox.height > 0 &&
      getComputedStyle(mark).visibility === 'visible';
    return {
      name,
      lines,
      broken,
      markVisible,
      markInTile:
        markBox !== undefined &&
        markBox.left >= cardBox.left - 0.5 &&
        markBox.right <= cardBox.right + 0.5 &&
        markBox.top >= cardBox.top - 0.5 &&
        markBox.bottom <= cardBox.bottom + 0.5,
      markOverName:
        markBox !== undefined &&
        Math.min(markBox.right, nameBox.right) - Math.max(markBox.left, nameBox.left) > 0.5 &&
        Math.min(markBox.bottom, nameBox.bottom) - Math.max(markBox.top, nameBox.top) > 0.5,
      markPlace: ((): ChosenNameRead['markPlace'] => {
        const head = mark?.parentElement;
        const heading = label.parentElement;
        if (markBox === undefined || head == null || heading === null) return 'none';
        if (markBox.top >= heading.getBoundingClientRect().bottom - 0.5) return 'under';
        const end =
          head.getBoundingClientRect().right -
          Number.parseFloat(getComputedStyle(head).paddingRight);
        return Math.abs(markBox.right - end) <= 1
          ? 'beside, at the end'
          : 'beside, short of the end';
      })(),
    };
  });
}

/** Open the circuits, then read the chosen card for the rider's route and for each circuit. */
async function readEveryChosenName(page: Page): Promise<ChosenNameRead[]> {
  const reads = [await readChosenName(page)];
  const summary = page.locator(CIRCUITS_SUMMARY);
  await summary.scrollIntoViewIfNeeded();
  await summary.click();
  const details = page.locator('details.oyl-chooser__circuits');
  const circuits = details.getByRole('radio');
  // The card is the radio's label (`theme.css` §"The whole card"); the label
  // is clicked in the page, as `chooseLast` clicks a radio, because on the
  // pre-#3587 tile a pointer could not reach a name squeezed to a sliver.
  const names = details.locator('.oyl-chooser__name > label');
  await expect(names.first()).toBeAttached();
  const count = await circuits.count();
  expect(count, 'the shipped circuits').toBeGreaterThan(1);
  for (let index = 0; index < count; index += 1) {
    await names.nth(index).evaluate((label) => {
      (label as HTMLLabelElement).click();
    });
    await expect(circuits.nth(index)).toBeChecked();
    reads.push(await readChosenName(page));
  }
  return reads;
}

test.describe('#3587 — a chosen card’s name breaks only between words', () => {
  for (const viewport of CHOSEN_NAME_VIEWPORTS) {
    for (const text of ['default', '200 %'] as const) {
      test(`text ${text} — ${viewport.name}`, async ({ page }) => {
        await openChooser(page, viewport, 'chooser', 'promise', '&circuits=shipped');
        if (text === '200 %') {
          await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
        }
        const reads = await readEveryChosenName(page);
        for (const read of reads) {
          console.log(
            `#3587 ${viewport.name}, text ${text}: ${read.lines.join(' / ')} — the mark ${read.markPlace}`,
          );
          expect(read.broken, `the words of "${read.name}" broken across lines`).toEqual([]);
          expect(read.markVisible, `the Chosen mark on "${read.name}"`).toBe(true);
          expect(read.markInTile, `the Chosen mark inside "${read.name}"'s tile`).toBe(true);
          expect(read.markOverName, `the Chosen mark over "${read.name}"`).toBe(false);
          expect(['beside, at the end', 'under'], `where the mark is on "${read.name}"`).toContain(
            read.markPlace,
          );
        }
        // Whether a word fits depends on the system face, which the name is
        // drawn in: CI's is wider than a Mac's, and broke "Bellwether" at
        // 200 % here while a Mac fitted it. So the room is read too, in any
        // face: two tiles share a row only while each is 10 rem wide.
        const rows = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>('.oyl-chooser__cards')].map((cards) => ({
            tracks: getComputedStyle(cards)
              .gridTemplateColumns.split(' ')
              .map((track) => Number.parseFloat(track)),
            rem: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
          })),
        );
        for (const row of rows) {
          console.log(`#3587 ${viewport.name}, text ${text}: tiles ${row.tracks.join(' + ')} px`);
          if (row.tracks.length > 1) {
            expect(
              Math.min(...row.tracks) / row.rem,
              'a tile beside another, in rem',
            ).toBeGreaterThanOrEqual(10);
          }
        }
      });
    }
  }

  test('text 250 % in a 600×800 window — a tile is never wider than its row', async ({ page }) => {
    // The 10 rem floor is capped at the row (`min(100%, …)`): where the text
    // outgrows the window the row is under 10 rem, and an uncapped 10 rem
    // track would spill the tile past the chooser's edge. Since #4235 the
    // wide chooser never leaves a row that narrow, so this is the narrowest
    // window the two-tile rule admits (37.5 rem), at 250 % text: a 300 px row
    // against a 400 px floor. The row is required under 10 rem first, or the
    // case could not fail.
    await openChooser(
      page,
      { name: '600×800', width: 600, height: 800, insets: false },
      'chooser',
      'promise',
      '&circuits=shipped',
    );
    await page.addStyleTag({ content: 'html { font-size: 250% !important; }' });
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.oyl-chooser__cards')].map((cards) => ({
        row: cards.getBoundingClientRect().width,
        tracks: getComputedStyle(cards)
          .gridTemplateColumns.split(' ')
          .map((track) => Number.parseFloat(track)),
        rem: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
      })),
    );
    expect(rows.length, 'the cards’ rows').toBeGreaterThan(0);
    for (const { row, tracks, rem } of rows) {
      console.log(`#3587 600×800, text 250 %: row ${row} px, tiles ${tracks.join(' + ')} px`);
      expect(row / rem, 'the row, in rem').toBeLessThan(10);
      expect(Math.max(...tracks), 'a tile, against its row').toBeLessThanOrEqual(
        row + SUBPIXEL_TOLERANCE,
      );
    }
  });

  test('the control — the mark beside the name breaks a circuit’s name on the iPad', async ({
    page,
  }) => {
    const viewport = CHOSEN_NAME_VIEWPORTS[0] as ChooserViewport;
    await openChooser(page, viewport, 'chooser', 'promise', '&circuits=shipped');
    await page.addStyleTag({ content: CHOSEN_MARK_BESIDE_THE_NAME });
    const reads = await readEveryChosenName(page);
    for (const read of reads) {
      console.log(`#3587 control, ${viewport.name}: ${read.lines.join(' / ')}`);
    }
    expect(reads.some((read) => read.broken.length > 0)).toBe(true);
  });

  test('the control — the wide grid at 200 % text breaks the chosen name on the iPad (#4235)', async ({
    page,
  }) => {
    const viewport = CHOSEN_NAME_VIEWPORTS[0] as ChooserViewport;
    await openChooser(page, viewport, 'chooser', 'promise', '&circuits=shipped');
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    await page.addStyleTag({ content: WIDE_GRID_AT_ANY_TEXT_SIZE });
    const read = await readChosenName(page);
    console.log(`#4235 control, ${viewport.name}: ${read.lines.join(' / ')}`);
    expect(read.broken.length).toBeGreaterThan(0);
  });
});

/*
 * #2710 — THE AI BOTS CONTROLS ARE 48 PX TARGETS.
 *
 * `ride.html?picker=chooser&lap=riding&ai=offered`: the chooser on a loop,
 * with the rider's instance offering its model and no consent given yet
 * (`ride-harness.tsx` §`AI_BOTS`). With the race and AI bots switched on, the
 * AI bots switch's row, *Agree and race AI bots* and *Not now* are each at
 * least 48 px tall (the owner's ruling of 2026-10), and once agreed,
 * *Withdraw consent* is. Each height is printed.
 *
 * ⚠️ **The control** strips `theme.css` §"#2710" back to the shared 44 px
 * floors and requires every one of the four under 48, or this measures
 * controls that were tall already.
 */
const AI_BOTS_TARGET_PIXELS = 48;

const AI_BOTS_RULE_STRIPPED = `
  .oyl-game__ai-bots label:has(> input[type='checkbox']),
  .oyl-game__ai-bots .oyl-button { min-height: 2.75rem !important; }`;

async function aiBotsHeights(page: Page, stripped: boolean): Promise<Record<string, number>> {
  if (stripped) await page.addStyleTag({ content: AI_BOTS_RULE_STRIPPED });
  await page.getByRole('switch', { name: 'Ride a lap race' }).check();
  await page.getByRole('switch', { name: 'AI bots' }).check();
  const height = async (locator: ReturnType<Page['locator']>): Promise<number> =>
    (await locator.boundingBox())?.height ?? 0;
  const heights: Record<string, number> = {
    'AI bots': await height(page.locator('.oyl-game__ai-bots label:has(> input[role="switch"])')),
    'Agree and race AI bots': await height(
      page.getByRole('button', { name: 'Agree and race AI bots' }),
    ),
    'Not now': await height(page.getByRole('button', { name: 'Not now' })),
  };
  await page.getByRole('button', { name: 'Agree and race AI bots' }).click();
  heights['Withdraw consent'] = await height(
    page.getByRole('button', { name: 'Withdraw consent' }),
  );
  return heights;
}

test.describe('#2710 — the AI bots controls are 48 px targets', () => {
  for (const viewport of CHOOSER_VIEWPORTS) {
    test(`each is at least 48 px tall — ${viewport.name}`, async ({ page }) => {
      await openChooser(page, viewport, 'chooser', 'promise', '&lap=riding&ai=offered');
      const heights = await aiBotsHeights(page, false);
      console.log(`#2710 AI bots targets — ${viewport.name}: ${JSON.stringify(heights)}`);
      expect(Object.keys(heights)).toHaveLength(4);
      for (const [name, tall] of Object.entries(heights)) {
        expect(tall, name).toBeGreaterThanOrEqual(AI_BOTS_TARGET_PIXELS);
      }
    });
  }

  test(`the control — with the rule stripped, each falls under 48 px — ${TABLET_IN_THE_SHELL_CHOOSER.name}`, async ({
    page,
  }) => {
    await openChooser(
      page,
      TABLET_IN_THE_SHELL_CHOOSER,
      'chooser',
      'promise',
      '&lap=riding&ai=offered',
    );
    const heights = await aiBotsHeights(page, true);
    console.log(`#2710 AI bots targets, the rule stripped: ${JSON.stringify(heights)}`);
    for (const [name, tall] of Object.entries(heights)) {
      expect(tall, name).toBeGreaterThan(0);
      expect(tall, name).toBeLessThan(AI_BOTS_TARGET_PIXELS);
    }
  });
});

/*
 * #2723 — THE AI PACER'S CONTROLS, AFTER THE OWNER'S RULING ON THE SCREENSHOTS.
 *
 * `ride.html?picker=chooser&aipacer=offered` hands `GameView` a stand-in
 * instance that offers a model (`ride-harness.tsx` §`AI_PACER`). With the
 * pacer on and the AI pacer's switch on, at 1024×600 and on the tablet:
 *
 * - **48 px.** The switch's row, *Allow the AI pacer* and, once agreed,
 *   *Withdraw consent* are 48 px tall or more (`theme.css` §"THE AI PACER'S
 *   CONTROLS"); with that floor stripped, each button is under 48 (it was
 *   drawn 45 px).
 * - **The loadout's width.** The AI pacer's block spans the pacer's grid from
 *   its left edge to its right, under the stepper's row. The control puts it
 *   back in one column, and it must then be under half that width.
 */
const AI_PACER_VIEWPORTS: readonly ChooserViewport[] = [
  { name: 'a small tablet — 1024×600', width: 1024, height: 600, insets: false },
  TABLET_IN_THE_SHELL_CHOOSER,
];

const AI_PACER_TARGET_PIXELS = 48;

async function openAiPacer(page: Page, viewport: ChooserViewport): Promise<void> {
  await openChooser(page, viewport, 'chooser', 'promise', '&aipacer=offered');
  await page.getByRole('switch', { name: 'Ride against a pacer' }).check();
  await page
    .getByRole('switch', { name: 'Let the AI on your server coach you through the pacer' })
    .check();
  await expect(page.getByRole('button', { name: 'Allow the AI pacer' })).toBeVisible();
}

/** Each AI pacer control's height as shipped, its declared floor, and with the floor stripped. */
async function aiPacerTargets(page: Page): Promise<
  readonly {
    readonly text: string;
    readonly height: number;
    readonly declared: string;
    readonly stripped: number;
  }[]
> {
  return page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        '.oyl-game__ai-pacer label:has(> input[type="checkbox"]), .oyl-game__ai-pacer .oyl-button',
      ),
    ].map((each) => {
      const height = each.getBoundingClientRect().height;
      const declared = getComputedStyle(each).minHeight;
      each.style.setProperty('min-height', '0');
      const stripped = each.getBoundingClientRect().height;
      each.style.removeProperty('min-height');
      return { text: (each.textContent ?? '').trim(), height, declared, stripped };
    }),
  );
}

/** Where the AI pacer's block sits in the pacer's grid. */
async function aiPacerSpan(
  page: Page,
  oneColumn: boolean,
): Promise<{
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly gridLeft: number;
  readonly gridRight: number;
  readonly stepperBottom: number;
  readonly consentLines: number;
}> {
  return page.evaluate((control) => {
    const grid = document.querySelector<HTMLElement>('.oyl-chooser__loadout > .oyl-game__pacer');
    const block = grid?.querySelector<HTMLElement>(':scope > .oyl-game__ai-pacer');
    const stepper = grid?.querySelector<HTMLElement>('.oyl-stepper');
    const consent = block?.querySelector<HTMLElement>('p');
    if (
      grid === null ||
      grid === undefined ||
      block === null ||
      block === undefined ||
      stepper === null ||
      stepper === undefined ||
      consent === null ||
      consent === undefined
    ) {
      throw new Error('the loadout has no pacer grid with an AI pacer, a stepper and a consent');
    }
    if (control) block.style.setProperty('grid-column', 'auto');
    const style = getComputedStyle(grid);
    const outer = grid.getBoundingClientRect();
    const box = block.getBoundingClientRect();
    const lineHeight = Number.parseFloat(getComputedStyle(consent).lineHeight);
    const read = {
      left: box.left,
      right: box.right,
      top: box.top,
      gridLeft: outer.left + Number.parseFloat(style.paddingLeft),
      gridRight: outer.right - Number.parseFloat(style.paddingRight),
      stepperBottom: stepper.getBoundingClientRect().bottom,
      consentLines: Math.round(consent.getBoundingClientRect().height / lineHeight),
    };
    if (control) block.style.removeProperty('grid-column');
    return read;
  }, oneColumn);
}

test.describe('#2723 — the AI pacer’s controls on the chooser', () => {
  for (const viewport of AI_PACER_VIEWPORTS) {
    test(`are 48 px targets — ${viewport.name}`, async ({ page }) => {
      await openAiPacer(page, viewport);
      const before = await aiPacerTargets(page);
      await page.getByRole('button', { name: 'Allow the AI pacer' }).click();
      await expect(page.getByRole('button', { name: 'Withdraw consent' })).toBeVisible();
      const after = await aiPacerTargets(page);
      const every = [...before, ...after];
      console.log(
        `#2723 ${viewport.name}: ${every.map((each) => `${each.text.slice(0, 24)} ${each.height.toFixed(1)} px (stripped ${each.stripped.toFixed(1)})`).join('; ')}`,
      );
      expect(before.map((each) => each.text)).toEqual([
        'Let the AI on your server coach you through the pacer',
        'Allow the AI pacer',
      ]);
      expect(after.map((each) => each.text)).toEqual([
        'Let the AI on your server coach you through the pacer',
        'Withdraw consent',
      ]);
      for (const each of every) {
        expect(each.height, each.text).toBeGreaterThanOrEqual(
          AI_PACER_TARGET_PIXELS - SUBPIXEL_TOLERANCE,
        );
        expect(each.declared, each.text).toBe(`${String(AI_PACER_TARGET_PIXELS)}px`);
      }
      // The control: stripped of the floor, each button is under 48 px again
      // (it shipped at 45). The switch is left out: since ADR 0083 R-7's
      // shorter wording it is one line in the loadout at both sizes, about
      // 24.8 px without a floor, and the declaration above is what holds it.
      for (const each of every.filter((one) => !one.text.startsWith('Let the AI'))) {
        expect(each.stripped, each.text).toBeLessThan(AI_PACER_TARGET_PIXELS);
      }
    });

    test(`span the loadout under the stepper’s row — ${viewport.name}`, async ({ page }) => {
      await openAiPacer(page, viewport);
      const shipped = await aiPacerSpan(page, false);
      const control = await aiPacerSpan(page, true);
      const width = shipped.gridRight - shipped.gridLeft;
      console.log(
        `#2723 ${viewport.name}: the AI pacer ${(shipped.right - shipped.left).toFixed(1)} of ${width.toFixed(1)} px, consent ${String(shipped.consentLines)} lines; in one column ${(control.right - control.left).toFixed(1)} px, ${String(control.consentLines)} lines`,
      );
      expect(shipped.left).toBeCloseTo(shipped.gridLeft, 0);
      expect(shipped.right).toBeCloseTo(shipped.gridRight, 0);
      expect(shipped.top).toBeGreaterThanOrEqual(shipped.stepperBottom - SUBPIXEL_TOLERANCE);
      // The control: one column of the two, as it shipped.
      expect(control.right - control.left).toBeLessThan(width / 2);
      expect(control.consentLines).toBeGreaterThan(shipped.consentLines);
    });
  }
});

/*
 * #2578 — A LEVEL'S WEATHER, FOUR CHIPS ON ONE ROW ON THE TABLET.
 *
 * The owner's ruling of 2026-11-29, from a 1280×800 screenshot: the fourth
 * chip, *Dusk*, wrapped to a second row under *Level's own*, *Clear* and
 * *Rain*. On the product build (a level's round is the product's own, not the
 * ride harness's), Morning Round's setup with its round on, at 1280×800 and
 * inside the Android shell's insets: the four chips share one row, each is
 * whole inside the choice, and each keeps #667's 44 px floor.
 */
const LEVEL_WEATHER_VIEWPORTS: readonly ChooserViewport[] = [
  { name: 'a landscape tablet — 1280×800', width: 1280, height: 800, insets: false },
  TABLET_IN_THE_SHELL_CHOOSER,
];

/** #667's floor on a radio row, which a chip is (`theme.css` §"CHIPS"). */
const CHIP_TARGET_PIXELS = 44;

/**
 * Every shipped level and the first chip its file's weather and light make
 * (`levels/data/*.json`, `StageChooser.tsx` §`LEVEL_WEATHER_TEXT`). Evening
 * Round's file says rain at dusk, the longest of them (#2578's re-review).
 */
const LEVEL_WEATHER_LEVELS: readonly { readonly id: string; readonly own: string }[] = [
  { id: 'morning-round', own: 'Level’s own: clear' },
  { id: 'busy-round', own: 'Level’s own: clear' },
  { id: 'corner-round', own: 'Level’s own: clear' },
  { id: 'mailbox-round', own: 'Level’s own: clear' },
  { id: 'rainy-round', own: 'Level’s own: rain' },
  { id: 'evening-round', own: 'Level’s own: rain at dusk' },
];

test.describe('#2578 — a level’s four weather chips are one row on the tablet', () => {
  for (const viewport of LEVEL_WEATHER_VIEWPORTS) {
    for (const level of LEVEL_WEATHER_LEVELS) {
      test(`Level’s own, Clear, Rain and Dusk on one row — ${level.id}, ${viewport.name}`, async ({
        page,
      }) => {
        // Every level but the first is locked until the one before is finished.
        await page.addInitScript(
          (finished) =>
            window.localStorage.setItem(
              'oyl.game.delivery.levels.v1',
              JSON.stringify({ version: 1, finished }),
            ),
          LEVEL_WEATHER_LEVELS.map((each) => each.id),
        );
        if (viewport.insets) {
          await applyInsets(page, PIXEL_TABLET_LANDSCAPE_INSETS);
        }
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        await page.goto(`${PRODUCT_ORIGIN}/#/game?route=level%3A${level.id}&play=delivery`);
        const chips = page.locator('.oyl-game__weather .oyl-chips__options > label');
        await expect(chips).toHaveCount(4);
        const read = await page.evaluate(() => {
          const options = document.querySelector('.oyl-game__weather .oyl-chips__options');
          const box = (element: Element) => {
            const { left, top, right, bottom, height } = element.getBoundingClientRect();
            return { left, top, right, bottom, height };
          };
          return {
            options: options === null ? undefined : box(options),
            chips: [
              ...document.querySelectorAll('.oyl-game__weather .oyl-chips__options > label'),
            ].map((each) => ({ text: (each.textContent ?? '').trim(), ...box(each) })),
          };
        });
        console.log(
          `#2578 weather chips — ${viewport.name} options ${read.options?.left}-${read.options?.right}: ${read.chips
            .map(
              (each) =>
                `${each.text} ${(each.right - each.left).toFixed(0)}×${each.height.toFixed(0)} at ${each.top.toFixed(0)}`,
            )
            .join(', ')}`,
        );
        expect(read.chips.map((each) => each.text)).toEqual([level.own, 'Clear', 'Rain', 'Dusk']);
        const first = read.chips[0];
        if (first === undefined || read.options === undefined) throw new Error('no weather chips');
        for (const chip of read.chips) {
          // One row: every chip's top is the first's.
          expect(
            Math.abs(chip.top - first.top),
            `${chip.text} is on the first row`,
          ).toBeLessThanOrEqual(SUBPIXEL_TOLERANCE);
          expect(chip.height, `${chip.text} keeps the 44 px floor`).toBeGreaterThanOrEqual(
            CHIP_TARGET_PIXELS,
          );
          expect(chip.right, `${chip.text} is whole inside the choice`).toBeLessThanOrEqual(
            read.options.right + SUBPIXEL_TOLERANCE,
          );
          expect(chip.right, `${chip.text} is on the screen`).toBeLessThanOrEqual(viewport.width);
        }
      });
    }
  }
});

/*
 * #2578, the cycle-3 review of #3318 — THE ROW ON ANY FONT, ON A PHONE, AND IN
 * FORCED COLOURS.
 *
 * The body font is the platform's (`--oyl-font-family-body` is `system-ui`),
 * so the describe above proves the row only on the machine's own font: on a
 * Mac it held without the wide layout's narrowing chips, on CI's Linux font
 * *Dusk* wrapped (run 46339794108). Here the font is forced to a wide one on
 * every platform, Verdana or, where there is none, DejaVu Sans; a check first
 * says the four one-line chips really are wider than the row, so a narrow
 * fallback reads as a failed premise rather than a pass.
 *
 * The narrowing is the wide layout's alone: with a 0 basis the row never wraps,
 * so on a phone the chips narrowed and grew tall instead (103 px at 412×915).
 * On a phone a chip is 44 to 60 px tall, two rows of whole chips, and nothing
 * scrolls sideways. In forced colours the chosen chip's doubled edge has its
 * own padding (`theme.css` §"forced-colors"), so there each chip must keep the
 * size it has out of them, on one row.
 */
const WIDE_FONT = "Verdana, 'DejaVu Sans', sans-serif";

/*
 * A wider face than any installed one, for the tablet's two rows that must
 * overflow: the wide font, its letters spaced out. Since #4007 a chip draws no
 * radio dot, so each is about 25 px narrower and the wide font's four chips
 * fit the loadout's 464 px on one line (376 px on CI): the premise failed, and
 * the narrowing went unmeasured. Spaced by 0.25 em the four need about 530 px,
 * so the row is again one the chips must narrow to keep. Only the weather
 * fieldset is spaced, so the loadout's own width is the product's. The phone
 * rows keep the plain wide font: there the chips wrap and are not narrowed.
 */
const WIDER_LETTER_SPACING = '0.25em';

/** At most a chip's one line and a little: two lines would be about 70 px. */
const PHONE_CHIP_MAX_PIXELS = 60;

const PHONE_WEATHER_VIEWPORTS: readonly ChooserViewport[] = [
  { name: 'a phone — 412×915', width: 412, height: 915, insets: false },
  { name: 'a phone — 360×800', width: 360, height: 800, insets: false },
];

interface WeatherChipRead {
  readonly text: string;
  readonly top: number;
  readonly right: number;
  readonly width: number;
  readonly height: number;
}

interface WeatherRowRead {
  readonly optionsWidth: number;
  readonly optionsRight: number;
  /** The four chips' one-line widths and the three gaps, as if never narrowed. */
  readonly oneLineWidth: number;
  readonly scrollWidth: number;
  readonly chips: readonly WeatherChipRead[];
}

async function openEveningRound(
  page: Page,
  viewport: ChooserViewport,
  font: string | undefined,
  letterSpacing?: string,
): Promise<void> {
  await page.addInitScript(
    (finished) =>
      window.localStorage.setItem(
        'oyl.game.delivery.levels.v1',
        JSON.stringify({ version: 1, finished }),
      ),
    LEVEL_WEATHER_LEVELS.map((each) => each.id),
  );
  if (viewport.insets) {
    await applyInsets(page, PIXEL_TABLET_LANDSCAPE_INSETS);
  }
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.goto(`${PRODUCT_ORIGIN}/#/game?route=level%3Aevening-round&play=delivery`);
  // #2579: the link opens Delivery's own setup, one wide column where the four
  // chips fit on any font. The narrowing measured here is the whole setup's
  // loadout column (`theme.css` §"CHIPS"), so this opens that, as a rider does.
  await page.getByRole('button', { name: 'All ride options' }).click();
  if (font !== undefined) {
    await page.addStyleTag({ content: `:root { --oyl-font-family-body: ${font}; }` });
  }
  if (letterSpacing !== undefined) {
    await page.addStyleTag({ content: `.oyl-game__weather { letter-spacing: ${letterSpacing}; }` });
  }
  await expect(page.locator('.oyl-game__weather .oyl-chips__options > label')).toHaveCount(4);
}

async function readWeatherRow(page: Page): Promise<WeatherRowRead> {
  return page.evaluate(() => {
    const options = document.querySelector('.oyl-game__weather .oyl-chips__options');
    if (options === null) throw new Error('no weather chips');
    const labels = [...options.querySelectorAll(':scope > label')];
    const oneLine = labels.map((label) => {
      const probe = label.cloneNode(true) as HTMLElement;
      probe.removeAttribute('for');
      // Off the radio group before it joins the page: a checked clone with the
      // group's name would uncheck the rider's choice.
      for (const input of probe.querySelectorAll('input')) {
        input.removeAttribute('id');
        input.removeAttribute('name');
      }
      probe.style.cssText =
        'position:absolute;visibility:hidden;flex:none;inline-size:max-content;max-inline-size:none;white-space:nowrap';
      options.append(probe);
      const width = probe.getBoundingClientRect().width;
      probe.remove();
      return width;
    });
    const gap = Number.parseFloat(window.getComputedStyle(options).columnGap) || 0;
    const box = options.getBoundingClientRect();
    return {
      optionsWidth: box.width,
      optionsRight: box.right,
      oneLineWidth: oneLine.reduce((sum, each) => sum + each, 0) + gap * (labels.length - 1),
      scrollWidth: document.documentElement.scrollWidth,
      chips: labels.map((label) => {
        const { top, right, width, height } = label.getBoundingClientRect();
        return { text: (label.textContent ?? '').trim(), top, right, width, height };
      }),
    };
  });
}

function logWeatherRow(what: string, read: WeatherRowRead): void {
  console.log(
    `#2578 ${what}: row ${read.optionsWidth.toFixed(0)} px, one line ${read.oneLineWidth.toFixed(0)} px; ${read.chips
      .map(
        (each) =>
          `${each.text} ${each.width.toFixed(0)}×${each.height.toFixed(0)} at ${each.top.toFixed(0)}`,
      )
      .join(', ')}`,
  );
}

function expectOneRow(read: WeatherRowRead, width: number): void {
  const first = read.chips[0];
  if (first === undefined) throw new Error('no weather chips');
  for (const chip of read.chips) {
    expect(Math.abs(chip.top - first.top), `${chip.text} is on the first row`).toBeLessThanOrEqual(
      SUBPIXEL_TOLERANCE,
    );
    expect(chip.height, `${chip.text} keeps the 44 px floor`).toBeGreaterThanOrEqual(
      CHIP_TARGET_PIXELS,
    );
    expect(chip.right, `${chip.text} is whole inside the choice`).toBeLessThanOrEqual(
      read.optionsRight + SUBPIXEL_TOLERANCE,
    );
    expect(chip.right, `${chip.text} is on the screen`).toBeLessThanOrEqual(width);
  }
}

test.describe('#2578 — a level’s weather chips on a wide font, a phone and in forced colours', () => {
  for (const viewport of LEVEL_WEATHER_VIEWPORTS) {
    test(`one row on a wide font — evening-round, ${viewport.name}`, async ({ page }) => {
      await openEveningRound(page, viewport, WIDE_FONT, WIDER_LETTER_SPACING);
      const read = await readWeatherRow(page);
      logWeatherRow(`wide font, ${viewport.name}`, read);
      // The premise: on this font the four one-line chips do not fit the row.
      expect(read.oneLineWidth, 'the wide font is wider than the row').toBeGreaterThan(
        read.optionsWidth,
      );
      expectOneRow(read, viewport.width);
    });
  }

  for (const viewport of PHONE_WEATHER_VIEWPORTS) {
    for (const font of [undefined, WIDE_FONT]) {
      test(`whole chips that wrap the row — ${viewport.name}, ${font === undefined ? 'the platform’s font' : 'a wide font'}`, async ({
        page,
      }) => {
        await openEveningRound(page, viewport, font);
        const read = await readWeatherRow(page);
        logWeatherRow(`${viewport.name}, ${font ?? 'system-ui'}`, read);
        for (const chip of read.chips) {
          expect(chip.height, `${chip.text} keeps the 44 px floor`).toBeGreaterThanOrEqual(
            CHIP_TARGET_PIXELS,
          );
          expect(chip.height, `${chip.text} is one line, not narrowed`).toBeLessThanOrEqual(
            PHONE_CHIP_MAX_PIXELS,
          );
          expect(chip.right, `${chip.text} is on the screen`).toBeLessThanOrEqual(viewport.width);
        }
        expect(read.scrollWidth, 'nothing scrolls sideways').toBeLessThanOrEqual(viewport.width);
      });
    }
  }

  /*
   * On CI's font the first chip is two lines (the wide-loadout narrowing), and
   * forced colours change the row in two ways that are not the chip's width: the
   * loadout's 1 px border makes the row 2 px narrower, and the chosen chip's
   * doubled edge makes a two-line chip 4 px taller, which `align-items: stretch`
   * gives to every chip. A one-line chip (the platform's font on a Mac) has
   * neither, so it is held to the sub-pixel tolerance; a wrapped row is allowed
   * exactly those two amounts and no more (the padding the forced rule keeps is
   * 20 px a chip).
   */
  const FORCED_BORDER_PIXELS = 2;
  const FORCED_DOUBLED_EDGE_PIXELS = 4;
  for (const font of [undefined, WIDE_FONT]) {
    test(`forced colours keep the row and its chips — evening-round, 1280×800, ${font === undefined ? 'the platform’s font' : 'a wide font'}`, async ({
      page,
    }) => {
      const viewport = LEVEL_WEATHER_VIEWPORTS[0];
      if (viewport === undefined) throw new Error('no viewport');
      // The wide font spaced out, so this row wraps its first chip on every
      // platform and the wrapped allowances below are exercised (#4007).
      await openEveningRound(
        page,
        viewport,
        font,
        font === undefined ? undefined : WIDER_LETTER_SPACING,
      );
      const plain = await readWeatherRow(page);
      await page.emulateMedia({ forcedColors: 'active' });
      const forced = await readWeatherRow(page);
      await expect(page.getByLabel('Level’s own: rain at dusk')).toBeChecked();
      logWeatherRow('plain', plain);
      logWeatherRow('forced colours', forced);
      expectOneRow(forced, viewport.width);
      // A wrapped row is read from the row, not from the font: CI's own font is wide too.
      const wide = plain.oneLineWidth > plain.optionsWidth;
      const widthAllowance = SUBPIXEL_TOLERANCE + (wide ? FORCED_BORDER_PIXELS : 0);
      const heightAllowance = SUBPIXEL_TOLERANCE + (wide ? FORCED_DOUBLED_EDGE_PIXELS : 0);
      for (const [index, chip] of forced.chips.entries()) {
        const before = plain.chips[index];
        if (before === undefined) throw new Error('a chip went missing');
        expect(Math.abs(chip.width - before.width), `${chip.text} is as wide`).toBeLessThanOrEqual(
          widthAllowance,
        );
        expect(
          Math.abs(chip.height - before.height),
          `${chip.text} is as tall`,
        ).toBeLessThanOrEqual(heightAllowance);
      }
    });
  }
});
