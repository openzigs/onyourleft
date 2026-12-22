// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Analysis' ride chooser — #1028, measured in the pinned Chromium.
 *
 * Seen on the owner's Pixel Tablet in landscape (build 900d6ebd): the *Ride*
 * `<select>` under *Time in zone* was a narrow box, and the ride's name wrapped
 * over four lines inside it. Two things did it together: the select wore
 * `.oyl-input`, whose 8rem is a number box's width, and under
 * `appearance: base-select` (#667) the closed control is a box like any other,
 * whose text wraps where a platform-drawn select's never did.
 *
 * Opened in `reflow.html` over the populated fixtures, whose rides have names
 * longer than any column (`testing/populated-shell.tsx` §`rideName`), on the
 * owner's tablet in the shell both ways up with the #439 insets, and on a
 * phone. What is held at each:
 *
 * - **One line.** The chooser's content box holds one line of its own
 *   line-height, and no more.
 * - **The section's width.** The chooser spans its section's content box,
 *   to a pixel — so a long name gets every pixel the column has before it is
 *   cut.
 * - **Cut short of the chevron.** A name longer than the box is clipped at
 *   the content box, and the chevron has a right padding of its own to be
 *   drawn in. Both were missing: `.oyl-input`'s `background` shorthand reset
 *   `select`'s chevron to no image, and its padding took back the room.
 *   ⚠️ **No ellipsis is drawn**, though `theme.css` declares one: under
 *   `base-select` the closed control's text is in an engine-internal box no
 *   author style reaches (Chromium 153), so the name is clipped, not elided.
 * - **Its 44 px target** (SC 2.5.5, `theme.css` §`select`).
 *
 * ## The control
 *
 * `?chooser=as-shipped` lays the chooser as it shipped over the shipping
 * stylesheet — 8rem wide, its text allowed to wrap — and the one-line and the
 * width checks must then FAIL at every viewport, or they measure nothing.
 */

import { expect, test, type Page } from '@playwright/test';

import {
  applyInsets,
  NO_INSETS,
  PIXEL_TABLET_LANDSCAPE_INSETS,
  PIXEL_TABLET_PORTRAIT_INSETS_ASSUMED,
  resolvedInsets,
  type Insets,
} from './insets';

interface Viewport {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly insets: Insets;
}

const VIEWPORTS: readonly Viewport[] = [
  {
    name: 'tablet in the shell 1280×800, insets 36/32',
    width: 1280,
    height: 800,
    insets: PIXEL_TABLET_LANDSCAPE_INSETS,
  },
  {
    name: 'tablet upright 800×1280, insets 36/32 (assumed)',
    width: 800,
    height: 1280,
    insets: PIXEL_TABLET_PORTRAIT_INSETS_ASSUMED,
  },
  { name: 'phone 390×844', width: 390, height: 844, insets: NO_INSETS },
];

/** SC 2.5.5's 44 × 44, which `theme.css` §`select` declares. */
const TOUCH_TARGET_PIXELS = 44;

/** What the chooser lays out, read back from the engine. */
interface Chooser {
  /** The name the closed control shows. */
  readonly shown: string;
  /** Lines of the chooser's own line-height its content box holds. */
  readonly lines: number;
  readonly width: number;
  readonly height: number;
  /** The content box's width of the section the chooser is in. */
  readonly sectionWidth: number;
  readonly whiteSpace: string;
  /** Where a name too long for the box is cut: `content-box` keeps it off the chevron. */
  readonly overflowClipMargin: string;
  /** The right padding the chevron is drawn in, and the chevron itself. */
  readonly paddingRight: number;
  readonly backgroundImage: string;
  /** Whether the name is wider than the box, so it is cut. */
  readonly cut: boolean;
}

async function chooserAt(page: Page, viewport: Viewport, control = ''): Promise<Chooser> {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await applyInsets(page, viewport.insets);
  const response = await page.goto(`/reflow.html?data=populated${control}`);
  expect(
    response?.status(),
    'reflow.html did not load — is it named in vite.browser.config.ts build.rollupOptions.input?',
  ).toBe(200);
  await page.waitForFunction(() => window.__oylReflow !== undefined);
  expect(await page.evaluate(() => window.__oylReflow?.errors)).toEqual([]);
  expect(await resolvedInsets(page)).toEqual(viewport.insets);
  const seen = await page.evaluate(async () => window.__oylReflow?.visit('#/analysis'));
  expect(seen?.settledWithinPatience, '#/analysis did not settle').toBe(true);
  expect(seen?.errors, '#/analysis raised an error').toEqual([]);
  // The rides are read after the page settles its first frame.
  await page.waitForFunction(() => {
    const first = document.querySelector<HTMLSelectElement>('#oyl-zone-ride')?.options[0];
    return first !== undefined && first.value !== '';
  });
  return page.evaluate((): Chooser => {
    const select = document.querySelector<HTMLSelectElement>('#oyl-zone-ride');
    const section = select?.closest('section');
    if (select === null || section === null || section === undefined) {
      throw new Error('#/analysis rendered no ride chooser inside a section');
    }
    const style = getComputedStyle(select);
    const content =
      select.clientHeight -
      Number.parseFloat(style.paddingTop) -
      Number.parseFloat(style.paddingBottom);
    const sectionStyle = getComputedStyle(section);
    const box = select.getBoundingClientRect();
    // How wide the shown name would lay out on one line, in the chooser's font.
    const probe = document.createElement('span');
    probe.style.font = style.font;
    probe.style.whiteSpace = 'pre';
    probe.style.position = 'absolute';
    probe.style.visibility = 'hidden';
    const shown = select.selectedOptions[0]?.text ?? '';
    probe.textContent = shown;
    document.body.append(probe);
    const nameWidth = probe.getBoundingClientRect().width;
    probe.remove();
    return {
      shown,
      lines: Math.round(content / Number.parseFloat(style.lineHeight)),
      width: box.width,
      height: box.height,
      sectionWidth:
        section.clientWidth -
        Number.parseFloat(sectionStyle.paddingLeft) -
        Number.parseFloat(sectionStyle.paddingRight),
      whiteSpace: style.whiteSpace,
      overflowClipMargin: style.overflowClipMargin,
      paddingRight: Number.parseFloat(style.paddingRight),
      backgroundImage: style.backgroundImage,
      cut:
        nameWidth >
        select.clientWidth -
          Number.parseFloat(style.paddingLeft) -
          Number.parseFloat(style.paddingRight),
    };
  });
}

test.describe('#1028 — the ride chooser shows a ride’s name on one line', () => {
  for (const viewport of VIEWPORTS) {
    test(`at ${viewport.name}, and fails as it shipped`, async ({ page, context }) => {
      const now = await chooserAt(page, viewport);
      const shipped = await chooserAt(await context.newPage(), viewport, '&chooser=as-shipped');
      console.log(
        `[#1028] ${viewport.name}: ${now.shown === '' ? 'nothing shown' : `"${now.shown}"`} — ` +
          `${String(now.lines)} line(s), ${String(Math.round(now.width))} of ` +
          `${String(Math.round(now.sectionWidth))} px, ${String(Math.round(now.height))} px tall` +
          `${now.cut ? ', cut before the chevron' : ''}; as shipped ${String(shipped.lines)} line(s), ` +
          `${String(Math.round(shipped.width))} px`,
      );

      expect(now.shown, 'the chooser shows no ride, so there is no name to measure').toMatch(/\S/u);
      expect(now.lines, 'the ride’s name wraps inside the chooser').toBe(1);
      expect(now.width, 'the chooser does not take its section’s width').toBeGreaterThanOrEqual(
        now.sectionWidth - 1,
      );
      expect(now.width, 'the chooser is wider than its section').toBeLessThanOrEqual(
        now.sectionWidth + 1,
      );
      expect(now.height).toBeGreaterThanOrEqual(TOUCH_TARGET_PIXELS);
      expect(now.whiteSpace).toBe('nowrap');
      // A name too long for the box is cut at the content box, short of the
      // chevron, which is drawn in a right padding of its own.
      // #4010: since the picker reads at the body size and a label lost its
      // second date, the fixture's long name fits a landscape tablet's 1112 px
      // whole; it is still cut upright and on a phone, where this is asserted.
      if (viewport.width < 1000) {
        expect(now.cut, 'the fixture’s name fits, so nothing here is cut').toBe(true);
      }
      expect(now.overflowClipMargin).toBe('content-box');
      expect(now.paddingRight, 'no room for the chevron').toBeGreaterThanOrEqual(32);
      expect(now.backgroundImage, 'the chevron is not drawn').toContain('linear-gradient');

      // The control: as it shipped, both checks must fail.
      expect(
        shipped.lines,
        'as shipped, the name fit on one line — this measures nothing',
      ).toBeGreaterThanOrEqual(2);
      expect(
        shipped.width,
        'as shipped, the chooser took its section’s width — this measures nothing',
      ).toBeLessThan(shipped.sectionWidth - 1);
    });
  }
});

/**
 * #3682 — a threshold test offered from a starting point to a rider with no
 * threshold (`rideview.html?threshold=none&from=150`): the test's *Ride* is
 * the one in the panel, described by its starting-point line. At the
 * landscape tablet in the Android shell it clears the fold floor by 50 px
 * (68.6 on a Mac). At an upright phone and at 200 % text the trainer group
 * is under the live group, and its place is below the fold; there the margin
 * is published, and the control is held reachable and uncovered once
 * scrolled to. Since #3739 it is also kept on the screen there with no
 * scrolling — the describe after this one. With no `from` there is no *Ride*
 * in the panel at all.
 */
const STARTING_POINT_SIZES: readonly { readonly viewport: Viewport; readonly text200: boolean }[] =
  [
    {
      viewport: {
        name: 'tablet in the shell 1280×800, insets 36/32',
        width: 1280,
        height: 800,
        insets: PIXEL_TABLET_LANDSCAPE_INSETS,
      },
      text200: false,
    },
    {
      viewport: { name: 'phone 390×844', width: 390, height: 844, insets: NO_INSETS },
      text200: false,
    },
    {
      viewport: {
        name: 'tablet in the shell 1280×800, insets 36/32',
        width: 1280,
        height: 800,
        insets: PIXEL_TABLET_LANDSCAPE_INSETS,
      },
      text200: true,
    },
  ];

async function openRideView(
  page: Page,
  viewport: Viewport,
  query: string,
  text200: boolean,
): Promise<void> {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await applyInsets(page, viewport.insets);
  const response = await page.goto(`/rideview.html${query}`);
  expect(response?.status()).toBe(200);
  // The harness's own handle (`rideview-harness.tsx` §`Window`), read by shape:
  // importing the harness's types would bring its page into this file.
  await page.waitForFunction(
    () => (window as unknown as { readonly __oylRideView?: unknown }).__oylRideView !== undefined,
  );
  const published = await page.evaluate(() => {
    const handle = (
      window as unknown as {
        readonly __oylRideView?: { readonly ready?: boolean; readonly errors?: readonly string[] };
      }
    ).__oylRideView;
    return { ready: handle?.ready, errors: handle?.errors };
  });
  expect(published.errors).toEqual([]);
  expect(published.ready).toBe(true);
  if (text200) {
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
  }
}

test.describe('a threshold test from a starting point, with no threshold set — #3682', () => {
  for (const { viewport, text200 } of STARTING_POINT_SIZES) {
    const size = `${viewport.name}${text200 ? ', text 200 %' : ''}`;
    test(`the test’s Ride is in view above the fold floor — ${size}`, async ({
      page,
    }, testInfo) => {
      await openRideView(page, viewport, '?threshold=none&from=150', text200);
      const panel = page.locator('.oyl-ride__group--trainer');
      const rides = panel.getByRole('button', { name: /^Ride / });
      await expect(rides).toHaveCount(1);
      const ride = rides.first();
      await expect(ride).toHaveAccessibleName('Ride Ramp test');
      await expect(ride).toHaveAccessibleDescription(
        'This test will be ridden from a starting point of 150 W, which you chose. ' +
          'It sizes the warm-up and the steps. It is not saved as your threshold.',
      );
      const box = await ride.boundingBox();
      if (box === null) throw new Error('the Ride has no box');
      const floor = viewport.height - (await resolvedInsets(page)).bottom;
      const margin = floor - (box.y + box.height);
      const note = `Ride Ramp test ends ${margin.toFixed(1)} px above the fold floor`;
      testInfo.annotations.push({ type: 'margin to the fold', description: note });
      console.log(`#3682 — ${size}: ${note}`);
      expect(box.y).toBeGreaterThanOrEqual(0);
      if (!text200 && viewport.insets !== NO_INSETS) {
        // The tablet in the shell: on the screen, clear of the fold floor by
        // the Ride screen's own margin (`rideview.browser.spec.ts`
        // §`FOLD_MARGIN_PIXELS`).
        expect(margin, note).toBeGreaterThanOrEqual(50);
      }
      // Everywhere: reachable, and nothing drawn over it once it is on screen.
      await ride.scrollIntoViewIfNeeded();
      const onTop = await ride.evaluate((button) => {
        const rect = button.getBoundingClientRect();
        const hit = document.elementFromPoint(
          rect.left + rect.width / 2,
          rect.top + rect.height / 2,
        );
        return hit !== null && (hit === button || button.contains(hit));
      });
      expect(onTop, note).toBe(true);
    });

    test(`with no starting point there is no Ride in the panel — ${size}`, async ({ page }) => {
      await openRideView(page, viewport, '?threshold=none', text200);
      const panel = page.locator('.oyl-ride__group--trainer');
      await expect(panel.getByRole('button', { name: /^Ride / })).toHaveCount(0);
      await expect(panel.getByRole('link', { name: 'or find it with a test' })).toHaveCount(1);
    });
  }
});

/**
 * #3739 — a workout's one primary control is on the screen with no
 * scrolling at an upright phone and at 200 % text (#3714 deferred it, and the
 * owner widened it on 2026-12-04): the offered threshold test's *Ride*
 * (`?threshold=none&from=150`), *End workout* in a running workout
 * (`?workout=running`) and *Stop the test* in a test's effort
 * (`?workout=ramp-test`). Before it, each was 127 to 3,200 px under the fold
 * at these sizes (`ride/FoldDock.tsx`).
 *
 * - **The fold is where the chrome begins**: the inset, and on a phone the
 *   navigation bar's top, which is drawn over the page.
 * - **On the screen, and nothing over it**: a hit test at its centre lands on
 *   the control, with `scrollY` 0.
 * - **And back in the page at its place** once that is scrolled to: no
 *   longer docked, still uncovered.
 */
const DOCKED_SIZES: readonly { readonly viewport: Viewport; readonly text200: boolean }[] = [
  {
    viewport: { name: 'phone 390×844', width: 390, height: 844, insets: NO_INSETS },
    text200: false,
  },
  {
    viewport: { name: 'phone 390×844', width: 390, height: 844, insets: NO_INSETS },
    text200: true,
  },
  {
    viewport: {
      name: 'tablet in the shell 1280×800, insets 36/32',
      width: 1280,
      height: 800,
      insets: PIXEL_TABLET_LANDSCAPE_INSETS,
    },
    text200: true,
  },
];

const PRIMARIES: readonly {
  readonly state: string;
  readonly query: string;
  readonly name: RegExp;
}[] = [
  { state: 'an offered test', query: '?threshold=none&from=150', name: /^Ride Ramp test$/ },
  { state: 'a running workout', query: '?workout=running', name: /^End workout and save$/ },
  { state: 'a threshold test’s effort', query: '?workout=ramp-test', name: /^Stop the test$/ },
];

/** Where the chrome drawn over the page begins: the inset, or a phone's bar above it. */
async function foldOf(page: Page, viewport: Viewport): Promise<number> {
  const inset = viewport.height - (await resolvedInsets(page)).bottom;
  const bar = await page.evaluate(() => {
    const nav = document.querySelector('.oyl-nav');
    if (nav === null || getComputedStyle(nav).position !== 'fixed') return null;
    const box = nav.getBoundingClientRect();
    // A bar spans the bottom edge; the rail is a column down the left.
    return box.width > box.height ? box.top : null;
  });
  return bar === null ? inset : Math.min(inset, bar);
}

/** Whether a press at the control's centre lands on it. */
async function onTop(control: ReturnType<Page['getByRole']>): Promise<boolean> {
  return control.evaluate((button) => {
    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return hit !== null && (hit === button || button.contains(hit));
  });
}

test.describe('a workout’s primary control is on the screen with no scrolling — #3739', () => {
  for (const { viewport, text200 } of DOCKED_SIZES) {
    const size = `${viewport.name}${text200 ? ', text 200 %' : ''}`;
    for (const { state, query, name } of PRIMARIES) {
      test(`${state} — ${size}`, async ({ page }, testInfo) => {
        await openRideView(page, viewport, query, text200);
        const control = page.locator('.oyl-ride__group--trainer').getByRole('button', { name });
        await expect(control).toHaveCount(1);
        const fold = await foldOf(page, viewport);
        // The dock follows a layout change on the next frame, as 200 % text is.
        await expect
          .poll(async () => {
            const box = await control.boundingBox();
            return box === null ? Number.NaN : box.y + box.height;
          })
          .toBeLessThanOrEqual(fold);
        const box = await control.boundingBox();
        if (box === null) throw new Error('the control has no box');
        const note = `${state}: ${name.source} ends ${(fold - box.y - box.height).toFixed(1)} px above the fold at ${size}`;
        testInfo.annotations.push({ type: 'margin to the fold', description: note });
        console.log(`#3739 — ${note}`);
        expect(await page.evaluate(() => window.scrollY), note).toBe(0);
        expect(box.y, note).toBeGreaterThanOrEqual((await resolvedInsets(page)).top);
        expect(await onTop(control), note).toBe(true);
        // Between the dock and the chrome under it, the page's text does not
        // show through: the dock's canvas runs on behind a phone's bar.
        const under = await page.locator('[data-oyl-dock="docked"]').evaluate((dock, below) => {
          const box = dock.getBoundingClientRect();
          if (below - box.bottom < 2) return true;
          const hit = document.elementFromPoint(box.left + box.width / 2, box.bottom + 1);
          return hit !== null && dock.contains(hit);
        }, fold);
        expect(under, `${note}: the page shows between the dock and the bar`).toBe(true);

        // Scrolled to its place, it is back in the page there, and uncovered.
        await page.locator('[data-oyl-dock-place]').scrollIntoViewIfNeeded();
        await expect(page.locator('[data-oyl-dock="docked"]')).toHaveCount(0);
        expect(await onTop(control), note).toBe(true);
      });
    }
  }

  /*
   * WCAG 2.2 SC 2.4.11: a control reached by Tab stops above the dock, as it
   * stops above the bar (`shell.browser.spec.ts` §"#1472"). Two screens of
   * probe buttons at the head of the live group, walked with Tab while
   * *End workout* is docked under them: Chromium scrolls a control near the
   * edge just far enough to reach it, which is the edge this is about.
   */
  test('a control reached by Tab is never under the dock — phone 390×844', async ({ page }) => {
    const viewport = DOCKED_SIZES[0]?.viewport;
    if (viewport === undefined) throw new Error('no phone');
    await openRideView(page, viewport, '?workout=running', false);
    await expect(page.locator('[data-oyl-dock="docked"]')).toHaveCount(1);
    const presses = await page.evaluate((height) => {
      const live = document.querySelector('.oyl-ride__group--live');
      if (live === null) throw new Error('no live group');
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
      live.prepend(probe);
      window.scrollTo(0, 0);
      probe.querySelector('button')?.focus({ preventScroll: true });
      return count - 1;
    }, viewport.height);
    const covered: string[] = [];
    for (let press = 0; press < presses; press += 1) {
      await page.keyboard.press('Tab');
      const seen = await page.evaluate(() => {
        const focused = document.activeElement;
        if (focused?.closest('[data-oyl-probe="column"]') == null) {
          throw new Error('Tab left the probe column');
        }
        const dock = document.querySelector('[data-oyl-dock="docked"]');
        return {
          name: focused.textContent ?? '',
          bottom: focused.getBoundingClientRect().bottom,
          dockTop: dock?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY,
        };
      });
      if (seen.bottom > seen.dockTop + 0.5) {
        covered.push(
          `${seen.name}: ends at ${seen.bottom.toFixed(1)}, dock at ${seen.dockTop.toFixed(1)}`,
        );
      }
    }
    // The dock was there throughout, or this measured nothing.
    await expect(page.locator('[data-oyl-dock="docked"]')).toHaveCount(1);
    expect(covered).toEqual([]);
  });
});

/**
 * Owner decision D4, #3836 — the ready-to-ride card. The Ride screen idle with
 * a threshold test in its address (`rideview.html?ride=idle&threshold=none&
 * from=150`, *Before you start*'s link): exactly one primary on the page,
 * *Start*, on the screen with no scrolling, and *Start recording* not drawn
 * until *More options* is opened — then drawn, and secondary. At the tablet in
 * the shell and at a phone.
 *
 * The control is the same page with no test in its address (`?ride=idle`):
 * there *Start recording* is the one primary and there is no *More options*,
 * as before D4 — so the first half is measuring the card and not a page that
 * never drew *Start recording* at all.
 */
const READY_SIZES: readonly Viewport[] = [
  {
    name: 'tablet in the shell 1280×800, insets 36/32',
    width: 1280,
    height: 800,
    insets: PIXEL_TABLET_LANDSCAPE_INSETS,
  },
  { name: 'phone 390×844', width: 390, height: 844, insets: NO_INSETS },
];

/** Every button on the page drawn as a primary (`a11y/button-hierarchy.ts`'s selector). */
const PRIMARY =
  'button.oyl-button:not(.oyl-button--secondary):not(.oyl-button--tertiary):not(.oyl-button--toggle):not(.oyl-button--danger)';

test.describe('a workout loaded on the idle Ride screen: one Start — D4, #3836', () => {
  for (const viewport of READY_SIZES) {
    test(`Start is the one primary, on the screen; Start recording only under More options — ${viewport.name}`, async ({
      page,
    }) => {
      await openRideView(page, viewport, '?ride=idle&threshold=none&from=150', false);
      const primaries = page.locator(PRIMARY);
      await expect(primaries).toHaveCount(1);
      const start = page.getByRole('button', { name: 'Start', exact: true });
      await expect(start).toHaveCount(1);
      await expect(primaries.first()).toHaveAccessibleName('Start');
      await expect(start).toBeVisible();
      // On the screen with no scrolling, and nothing drawn over it.
      const fold = await foldOf(page, viewport);
      await expect
        .poll(async () => {
          const box = await start.boundingBox();
          return box === null ? Number.NaN : box.y + box.height;
        })
        .toBeLessThanOrEqual(fold);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      expect(await onTop(start)).toBe(true);
      // The caution came with the test.
      await expect(page.locator('[data-oyl-ready-caution]')).toBeVisible();

      const startRecording = page.getByRole('button', { name: 'Start recording' });
      await expect(startRecording).toHaveCount(0);
      const more = page.locator('[data-oyl-ride-more-options] > summary');
      await expect(more).toHaveText('More options');
      await more.click();
      await expect(startRecording).toBeVisible();
      await expect(startRecording).toHaveClass(/oyl-button--secondary/u);
      await expect(primaries).toHaveCount(1);
    });

    test(`the control: no workout loaded, Start recording is the one primary — ${viewport.name}`, async ({
      page,
    }) => {
      await openRideView(page, viewport, '?ride=idle', false);
      const primaries = page.locator(PRIMARY);
      await expect(primaries).toHaveCount(1);
      await expect(primaries.first()).toHaveAccessibleName('Start recording');
      await expect(page.getByRole('button', { name: 'Start recording' })).toBeVisible();
      await expect(page.locator('[data-oyl-ride-more-options]')).toHaveCount(0);
      await expect(page.locator('[data-oyl-ready-to-ride]')).toHaveCount(0);
    });
  }
});

/**
 * A saved workout a sync changed (`workouts/changed-by-sync.ts`), sent here
 * from Workouts: its sentence and the start it describes are on the first
 * screen TOGETHER, with no scrolling — the ready card's *Start* on the idle
 * screen (`?ride=idle&sent=saved`), and the first row's *Ride* during a ride
 * (`?sent=saved`). Where the start is docked to the bottom of the screen
 * (`ride/FoldDock.tsx`) the sentence is in the dock above it; on the tablet
 * both are in the page. Once on the page either way.
 *
 * ⚠️ `OYL_STILLS` names a directory to write a still of each into; unset,
 * none is written.
 */
const CHANGED_SIZES: readonly { readonly viewport: Viewport; readonly text200: boolean }[] = [
  {
    viewport: {
      name: 'tablet in the shell 1280×800, insets 36/32',
      width: 1280,
      height: 800,
      insets: PIXEL_TABLET_LANDSCAPE_INSETS,
    },
    text200: false,
  },
  {
    viewport: { name: 'phone 390×844', width: 390, height: 844, insets: NO_INSETS },
    text200: false,
  },
  {
    viewport: { name: 'phone 390×844', width: 390, height: 844, insets: NO_INSETS },
    text200: true,
  },
  {
    viewport: { name: 'small phone 360×640', width: 360, height: 640, insets: NO_INSETS },
    text200: true,
  },
];

const CHANGED_STARTS: readonly {
  readonly where: string;
  readonly query: string;
  readonly name: RegExp;
}[] = [
  { where: 'the ready card', query: '?ride=idle&sent=saved', name: /^Start$/ },
  { where: 'the first row', query: '?sent=saved', name: /^Ride Sweet spot, three by twelve$/ },
];

test.describe('a saved workout a sync changed: its sentence is on the screen with its start', () => {
  for (const { viewport, text200 } of CHANGED_SIZES) {
    const size = `${viewport.name}${text200 ? ', text 200 %' : ''}`;
    for (const { where, query, name } of CHANGED_STARTS) {
      test(`${where} — ${size}`, async ({ page }, testInfo) => {
        // The mark as a sync leaves it — the workout and the version the
        // harness holds — in this device's storage, before the page reads it.
        await page.addInitScript(() => {
          localStorage.setItem(
            'oyl.workouts.changedBySync.v1',
            JSON.stringify([['sweet-spot', 1]]),
          );
        });
        await openRideView(page, viewport, query, text200);
        const line = page.locator('[data-oyl-changed-by-sync]');
        await expect(line).toHaveCount(1);
        await expect(line).toHaveText(
          /^A sync changed this workout: its hardest target is now \d+ W\.$/u,
        );
        const start = page.locator('.oyl-ride__group--trainer').getByRole('button', { name });
        await expect(start).toHaveCount(1);
        // Described by that one sentence, and by it once.
        const id = await line.getAttribute('id');
        const described = ((await start.getAttribute('aria-describedby')) ?? '').split(' ');
        expect(described.filter((each) => each === id)).toHaveLength(1);

        const fold = await foldOf(page, viewport);
        const top = (await resolvedInsets(page)).top;
        // The dock follows a layout change on the next frame, as 200 % text is.
        await expect
          .poll(async () => {
            const box = await start.boundingBox();
            return box === null ? Number.NaN : box.y + box.height;
          })
          .toBeLessThanOrEqual(fold);
        const pressed = await start.boundingBox();
        const said = await line.boundingBox();
        if (pressed === null || said === null) throw new Error('nothing is laid out');
        const note = `${where}: the sentence is at y ${said.y.toFixed(0)}–${(said.y + said.height).toFixed(0)}, its start at ${pressed.y.toFixed(0)}–${(pressed.y + pressed.height).toFixed(0)}, the fold at ${fold.toFixed(0)} — ${size}`;
        testInfo.annotations.push({ type: 'changed by sync', description: note });
        console.log(`changed by sync — ${note}`);
        expect(await page.evaluate(() => window.scrollY), note).toBe(0);
        // Both on the first screen, whole, the sentence above its start.
        expect(said.y, note).toBeGreaterThanOrEqual(top);
        expect(said.y + said.height, note).toBeLessThanOrEqual(fold);
        expect(pressed.y, note).toBeGreaterThanOrEqual(top);
        expect(said.y + said.height, note).toBeLessThanOrEqual(pressed.y + 1);
        // Nothing drawn over either, and the start keeps its 48 px.
        expect(await onTop(start), note).toBe(true);
        expect(
          await line.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const hit = document.elementFromPoint(
              rect.left + Math.min(rect.width / 2, 20),
              rect.top + rect.height / 2,
            );
            return hit !== null && (hit === element || element.contains(hit));
          }),
          note,
        ).toBe(true);
        expect(pressed.height, note).toBeGreaterThanOrEqual(48);
        // Sentence and start together leave most of the screen to the page.
        expect(pressed.y + pressed.height - said.y, note).toBeLessThanOrEqual(viewport.height / 2);

        const stills = process.env['OYL_STILLS'];
        if (stills !== undefined && stills !== '') {
          const file = `${where}-${size}`.replace(/[^a-z0-9]+/giu, '-').toLowerCase();
          await page.screenshot({ path: `${stills}/${file}.png` });
        }
      });
    }
  }
});

/**
 * Owner decision D4, #3837 — the Ride screen while a workout runs
 * (`rideview.html?workout=running`), at the tablet in the shell: the
 * workout's card, *Pause*, *Stop* and the safety notice are all on the screen
 * with no scrolling, each wholly above the fold and nothing drawn over it. And
 * what D4 puts away is not there: *Lap*, *Zoom* and the Sensors group.
 *
 * The control is the page with no workout (`rideview.html`, a recording
 * with every reading), where *Lap*, *Zoom* and Sensors are drawn and the
 * notice is not — so the first half measures the workout's screen and not a
 * page that draws none of them.
 */
test.describe('the Ride screen while a workout runs — D4, #3837', () => {
  const tablet: Viewport = {
    name: 'tablet in the shell 1280×800, insets 36/32',
    width: 1280,
    height: 800,
    insets: PIXEL_TABLET_LANDSCAPE_INSETS,
  };

  test(`the workout card, Pause, Stop and the safety notice with no scrolling — ${tablet.name}`, async ({
    page,
  }, testInfo) => {
    await openRideView(page, tablet, '?workout=running', false);
    const fold = await foldOf(page, tablet);
    const top = (await resolvedInsets(page)).top;
    const items = {
      'the workout card': page.locator('[data-oyl-workout-now]'),
      Pause: page.getByRole('button', { name: 'Pause', exact: true }),
      Stop: page.getByRole('button', { name: 'Stop', exact: true }),
      'the safety notice': page.locator('.oyl-status:has([data-oyl-workout-control])'),
    } as const;
    for (const [what, locator] of Object.entries(items)) {
      await expect(locator, what).toHaveCount(1);
      await expect(locator, what).toBeVisible();
      const box = await locator.boundingBox();
      if (box === null) throw new Error(`${what} has no box`);
      const note = `${what} ends ${(fold - box.y - box.height).toFixed(1)} px above the fold`;
      testInfo.annotations.push({ type: 'margin to the fold', description: note });
      console.log(`#3837 — ${note}`);
      expect(box.y, note).toBeGreaterThanOrEqual(top);
      expect(box.y + box.height, note).toBeLessThanOrEqual(fold);
    }
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await onTop(items.Pause)).toBe(true);
    expect(await onTop(items.Stop)).toBe(true);
    // Put away while the workout runs.
    await expect(page.getByRole('button', { name: 'Lap', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Zoom', exact: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Sensors' })).toHaveCount(0);
  });

  test(`the control: a ride with no workout has Lap, Zoom and Sensors and no notice — ${tablet.name}`, async ({
    page,
  }) => {
    await openRideView(page, tablet, '', false);
    await expect(page.getByRole('button', { name: 'Lap', exact: true })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Zoom', exact: true })).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Sensors' })).toHaveCount(1);
    await expect(page.locator('[data-oyl-workout-control]')).toHaveCount(0);
  });
});
