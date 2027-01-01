// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Ride screen, measured by a real engine at the viewport it is used at — #422.
 *
 * ⚠️ `views/RideView.tsx` at `#/`, where a ride is recorded, a trainer is given
 * control and a structured workout is started. Not the trainer game's stage,
 * which is `ride.browser.spec.ts`.
 *
 * ## What happened
 *
 * The owner's Pixel Tablet, landscape, 2026-09-20. The Ride screen rendered a
 * portrait-width column under a prose reading measure, was cut off at the ride
 * controls, and left about half the display blank. **`WorkoutPanel` was below
 * the fold.** The owner was trying to answer #372's open safety question —
 * does ERG release when a workout ends? — and started a plain recording
 * believing it was a workout. The wire: Request Control, 103 seconds of
 * nothing, Stop. Zero ERG targets. They reported that the trainer *"feels the
 * same after ending as during"*, which read as a clean pass and was no evidence
 * at all. **A layout defect produced a false answer to a safety question.**
 *
 * ## Why no gate saw it
 *
 * `test:a11y` renders this route into jsdom on every run and audits it, and
 * jsdom performs no layout (docs/agents/accessibility.md §4e): a control in the document and a
 * control on the screen are the same observation there. The browser gate
 * measured the shell's chrome at 320×256 and the HUD at a phone's width, and
 * **nothing measured this screen at all**, at any viewport.
 *
 * ## The control
 *
 * ⚠️ `constrain()` puts the page back the way #422 found it — the prose measure
 * on the live `main`, and one column inside it — and the control that starts a
 * workout must be **below the fold again**. That is the defect, in
 * the pinned Chromium, on every run; without it "every control is on screen"
 * is just as true of a page that rendered no controls.
 *
 * ## The display is not the WebView — #436's review
 *
 * ⚠️ **This spec used to measure at 1280×800 and 1024×768 only, and a reviewer
 * who remembers that is reading the old file.** 1280×800 is the Pixel Tablet's
 * *display* in CSS pixels. The Android shell configures no fullscreen mode —
 * nothing in `capacitor.config.ts`, `MainActivity` or `styles.xml` — so the
 * WebView a rider actually has is shorter than that by the status bar and the
 * navigation bar. Measured in this Chromium against the page as it then was:
 *
 *   viewport                       Pause / Stop end    margin to the fold
 *   1280×800   the display         y = 737             +63
 *   1280×752   24 + 24 dp of bars  y = 737             +15
 *   1280×728   a 3-button nav      y = 737             −9    BELOW THE FOLD
 *   1024×720                       y = 717             +3
 *
 * So the gate was green and the control that ends a recording was off the
 * screen — #422's own defect, one panel up, behind #422's own gate. The control
 * that bound was no longer the workout: it was `RideControls`, in the live
 * group `theme.css` §`.oyl-ride` had recorded as "taller than it was".
 *
 * ⚠️ **720 was an ASSUMPTION, and it was the wrong mechanism — #439.** It has
 * been READ OFF THE DEVICE since, and a reviewer who remembers
 * `TABLET_IN_THE_SHELL` being 1280×720 is reading the old file. On 2026-09-21,
 * over `apps/mobile/tools/webview-probe.mjs`, the owner's tablet reported
 * `innerWidth × innerHeight` **1280 × 800** with safe-area insets **top 36,
 * bottom 32**: the app targets API 36, Android enforces edge-to-edge from 35,
 * so the WebView is the whole display and the bars are drawn OVER it. The
 * guess was conservative — 720 is less than 800 − 36 − 32 — so the gate was
 * safe, but it measured height where the real question is insets, and that is
 * how #439's 68 px of scroll went unseen. `insets.ts` applies them to the
 * engine; the fold at such a viewport is `height − bottom inset`.
 *
 * ## Why a margin, and not only a pass
 *
 * {@link FOLD_MARGIN_PIXELS}. A control that clears the fold by 3 px in this
 * Chromium has not been shown to clear it anywhere else: this pull request's
 * own history has an 8 px difference between a Mac's fonts and the CI runner's,
 * and Android's are a third set. Every tablet case therefore PUBLISHES its
 * margin — as an annotation and on stdout — so that the number is in the run
 * rather than in somebody's memory of it.
 *
 * ⚠️ **Read `rideview-harness.tsx`'s header before reading a number here.**
 */

import { expect, test, type Browser, type Page } from '@playwright/test';

import {
  applyInsets,
  NO_INSETS,
  PIXEL_TABLET_LANDSCAPE_INSETS,
  PIXEL_TABLET_PORTRAIT_INSETS_ASSUMED,
  resolvedInsets,
  type Insets,
} from './insets';
import type { Box, RideViewControl, RideViewMeasurement, RideViewNotice } from './rideview-harness';
import { attachSharedPageOnFailure, releaseSharedPage, sharedPage } from './shared-load';

import { PRIMARY_BUTTON_SELECTOR } from '../src/a11y/button-hierarchy';
import { AA_TEXT, contrastRatio } from '../src/design/contrast';
import { paletteColours, THEMES } from '../src/design/tokens';
import { decodePng } from '../src/game/model-bytes-testing';
import { RIDE_TIME_TARGET_PIXELS } from '../src/design/ride-time-controls';
import { ZOOMED_DIGIT_FLOOR_PIXELS } from '../src/ride/MetricGrid';
import { RIDE_WITH_REPLANS } from '../src/workout/replan-text';

/** Sub-pixel layout, not slack. @see ride.browser.spec.ts */
const SUBPIXEL_TOLERANCE = 1;

/** `theme.css` §`--oyl-color-surface-raised`, as `getComputedStyle` spells it. */
const UNSTYLED = 'rgba(0, 0, 0, 0)';

/** The control the owner could not see. @see rideview-harness.tsx §WORKOUT */
const STARTS_A_WORKOUT = 'Ride Sweet spot, three by twelve';
/**
 * #3616: the same workout's *Start later in it* — a step or a time into it —
 * which is the row's own control under its *Ride*, and so the lowest ride
 * control where the chooser is the last thing in the trainer group.
 */
const STARTS_LATER = 'Start later in it: Sweet spot, three by twelve';
/**
 * #1329, the owner's ruling of 2026-11-05: the same control while the re-plan
 * switch is on. It reads "Ride, with re-plans"; the workout's name is after
 * that in its accessible name, off the screen (`ride/WorkoutPanel.tsx`).
 */
const STARTS_A_WORKOUT_WITH_REPLANS = `${RIDE_WITH_REPLANS}: Sweet spot, three by twelve`;
/** A control that starts a workout, with the switch on or off. */
const startsAWorkout = (control: RideViewControl): boolean =>
  control.name.startsWith('Ride ') || control.name.startsWith(`${RIDE_WITH_REPLANS}: `);
/** The sensors group's one control since #659 — `ride/SensorPairing.tsx` §`ConnectedSensors`. */
const DEVICES_LINK = 'Pair or forget devices on Devices';

interface Viewport {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** Edge-to-edge insets the engine is told about. Absent, none. @see insets.ts */
  readonly insets?: Insets;
}

const insetsOf = (viewport: Viewport): Insets => viewport.insets ?? NO_INSETS;

/**
 * How far above the fold the lowest ride control must end, in CSS pixels.
 *
 * Not slack and not taste — it is what this gate cannot see. The fixture has
 * one metric card whose note wraps to a second line (160.6 px against 140.8);
 * a second row doing the same is 20 px. The fonts are 8 px different between
 * two machines this repository has already measured, and a third set on the
 * device. And the bar heights under {@link SMALL_TABLET_IN_THE_SHELL} are
 * still assumed. 50 is those three with a little left over, and a margin under it at a
 * "device" viewport is unproven on that device however green the run is.
 */
const FOLD_MARGIN_PIXELS = 50;

/** The owner's tablet on the bars — 2560×1600 at a device pixel ratio of 2. */
const TABLET: Viewport = { name: 'a landscape tablet — 1280×800', width: 1280, height: 800 };

/**
 * The same tablet, as the WebView sees it: the WHOLE display, edge-to-edge,
 * with the system bars reported as insets. ⚠️ **Read off the device on
 * 2026-09-21** (#439) — @see this file's header and `insets.ts`.
 */
const TABLET_IN_THE_SHELL: Viewport = {
  name: 'a landscape tablet inside the Android shell — 1280×800, edge-to-edge, insets 36/32',
  width: 1280,
  height: 800,
  insets: PIXEL_TABLET_LANDSCAPE_INSETS,
};

/**
 * Upright. ⚠️ The size is the display turned; the insets are the landscape
 * reading reused, NOT read off the device — @see insets.ts.
 */
const TABLET_UPRIGHT_IN_THE_SHELL: Viewport = {
  name: 'a tablet upright inside the Android shell — 800×1280, edge-to-edge, insets 36/32 (assumed)',
  width: 800,
  height: 1280,
  insets: PIXEL_TABLET_PORTRAIT_INSETS_ASSUMED,
};

/** A smaller one, where there is room for two columns and not three. */
const SMALL_TABLET: Viewport = { name: 'a 4:3 tablet — 1024×768', width: 1024, height: 768 };

/**
 * And that one less its bars, which is where the old layout cleared by 3 px.
 * ⚠️ Still the old mechanism — a shorter viewport — and still assumed: nobody
 * has held a 4:3 tablet running this app. Kept because it is the conservative
 * reading of a device nobody has measured.
 */
const SMALL_TABLET_IN_THE_SHELL: Viewport = {
  name: 'a 4:3 tablet inside the Android shell — 1024×720',
  width: 1024,
  height: 720,
};

/** Every viewport at which the screen is laid out in columns. */
const TABLETS: readonly Viewport[] = [
  TABLET,
  TABLET_IN_THE_SHELL,
  SMALL_TABLET,
  SMALL_TABLET_IN_THE_SHELL,
];

async function open(page: Page, viewport: Viewport, query = ''): Promise<void> {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  if (viewport.insets !== undefined) {
    await applyInsets(page, viewport.insets);
  }
  const response = await page.goto(`/rideview.html${query}`);
  expect(
    response?.status(),
    'rideview.html did not load — is it named in vite.browser.config.ts build.rollupOptions.input?',
  ).toBe(200);
  await page.waitForFunction(() => window.__oylRideView !== undefined);
  const published = await page.evaluate(() => ({
    ready: window.__oylRideView?.ready,
    errors: window.__oylRideView?.errors,
  }));
  expect(published.errors, 'the Ride-screen harness reported an error').toEqual([]);
  expect(published.ready).toBe(true);
}

/**
 * {@link open}, loaded once for every case in a row that only MEASURES the
 * screen at this viewport and query — #1051, `shared-load.ts`. A case that
 * changes the page (a control putting a rule back, opening the Eased detail)
 * takes its own `page` and calls `open`.
 */
async function sharedRideView(browser: Browser, viewport: Viewport, query = ''): Promise<Page> {
  return sharedPage(
    browser,
    `rideview.html${query} at ${viewport.name}`,
    (page) => open(page, viewport, query),
    test.info(),
  );
}

// The page the cases below share goes when this file's cases do (`shared-load.ts`).
test.afterAll(releaseSharedPage);
// What a red shared case read, since the `page` fixture's screenshot is not it (#1076).
test.afterEach(async () => {
  await attachSharedPageOnFailure(test.info());
});

async function measure(page: Page): Promise<RideViewMeasurement> {
  const measured = await page.evaluate(() => window.__oylRideView?.measure());
  if (measured === undefined) {
    throw new Error('the Ride-screen harness published no measurement');
  }
  return measured;
}

/** On the screen and clear of the bars drawn over it. */
function onScreen(control: RideViewControl, viewport: Viewport): boolean {
  const { box } = control;
  const insets = insetsOf(viewport);
  return (
    box.width > 0 &&
    box.height > 0 &&
    box.left >= insets.left - SUBPIXEL_TOLERANCE &&
    box.top >= insets.top - SUBPIXEL_TOLERANCE &&
    box.right <= viewport.width - insets.right + SUBPIXEL_TOLERANCE &&
    box.bottom <= viewport.height - insets.bottom + SUBPIXEL_TOLERANCE &&
    control.onTop
  );
}

function describeControl(control: RideViewControl): string {
  const { box } = control;
  return `[${control.group}] ${control.name} — y ${box.top.toFixed(0)}–${box.bottom.toFixed(0)}${
    control.onTop ? '' : ' COVERED'
  }`;
}

for (const viewport of TABLETS) {
  test.describe(viewport.name, () => {
    /**
     * ⚠️ The apparatus. The fixture is mid-ride with control granted, a saved
     * workout and a threshold, so that `WorkoutPanel` renders the control the
     * owner could not see. A page that rendered *"Ask the trainer for control
     * first"* instead has no such control, and every case below would pass
     * over its absence.
     */
    test('the harness rendered the screen at its fullest', async ({ browser }) => {
      const page = await sharedRideView(browser, viewport);
      const seen = await measure(page);

      expect(seen.viewport).toEqual({ width: viewport.width, height: viewport.height });
      expect(seen.cardBackground).not.toBe(UNSTYLED);
      expect(seen.cardBackground).not.toBe('');
      const names = seen.controls.map((each) => each.name);
      expect(names).toEqual(expect.arrayContaining(['Pause', 'Stop', 'Set target', 'End ERG']));
      expect(names).toContain(STARTS_A_WORKOUT);
      // #659: pairing is on Devices, so what the sensors group offers is the
      // way there — the link, and no pairing button.
      expect(
        seen.controls.filter((each) => each.group === 'sensors').map((each) => each.name),
      ).toEqual([DEVICES_LINK]);
    });

    test('is not held to the prose reading measure', async ({ browser }) => {
      const page = await sharedRideView(browser, viewport);
      const seen = await measure(page);

      expect(seen.mainClass).toBe('oyl-main oyl-main--instruments');
      expect(seen.mainMaxWidth).toBe('none');
      // Every pixel the rail (#427) leaves: from its right edge to the window's.
      expect(seen.primaryNav?.left).toBe(0);
      expect(seen.main?.left).toBeCloseTo(seen.primaryNav?.right ?? -1, 0);
      expect(seen.main?.right).toBe(viewport.width);
    });

    /**
     * #422's first criterion and its comment's. Everything a rider does DURING
     * a ride — the live group and the trainer group, which is `RideControls`,
     * `TrainerPanel` and `WorkoutPanel`.
     */
    test('every ride control is on screen with no scrolling', async ({ browser }) => {
      const page = await sharedRideView(browser, viewport);
      const seen = await measure(page);

      expect(seen.scrollY).toBe(0);
      const during = seen.controls.filter((each) => each.group !== 'sensors');
      expect(during.length).toBeGreaterThanOrEqual(6);
      expect(during.filter((each) => !onScreen(each, viewport)).map(describeControl)).toEqual([]);
    });

    /**
     * The same, with the saved workout marked as one a sync changed
     * (`workouts/changed-by-sync.ts`): its row gains one line above its
     * *Ride*, which stays on the screen (`data-oyl-kept-visible`), and no
     * ride control leaves the screen for it.
     */
    test('a saved workout a sync changed says so on its row, and every ride control is still on screen', async ({
      page,
    }) => {
      // The mark as a sync leaves it — the workout and the version the harness
      // holds — in this device's storage, before the page reads it.
      await page.addInitScript(() => {
        localStorage.setItem('oyl.workouts.changedBySync.v1', JSON.stringify([['sweet-spot', 1]]));
      });
      await open(page, viewport);
      const line = page.locator('[data-oyl-changed-by-sync]');
      await expect(line).toHaveCount(1);
      await expect(line).toBeVisible();
      await expect(line).toHaveText(
        /^A sync changed this workout: its hardest target is now \d+ W\.$/,
      );
      const box = await line.boundingBox();
      if (box === null) throw new Error('the line has no box');
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height - insetsOf(viewport).bottom);

      const seen = await measure(page);
      expect(seen.scrollY).toBe(0);
      const during = seen.controls.filter((each) => each.group !== 'sensors');
      expect(during.map((each) => each.name)).toContain(STARTS_A_WORKOUT);
      expect(during.filter((each) => !onScreen(each, viewport)).map(describeControl)).toEqual([]);
    });

    /**
     * ⚠️ The case #436's review asked for. "On screen" above is a pass or a
     * fail; this is the NUMBER, published on every run, and a floor under it.
     * What binds today is Pause / Stop in the live group — the controls that
     * end a recording — and they end where they do because of two things this
     * case is the only gate for: `RideView.tsx` renders the controls BEFORE
     * the clock, and `theme.css` puts the title and its summary on one row.
     */
    test('the lowest ride control clears the fold by a margin, and says by how much', async ({
      browser,
    }, testInfo) => {
      const page = await sharedRideView(browser, viewport);
      const seen = await measure(page);

      const during = seen.controls.filter((each) => each.group !== 'sensors');
      // The apparatus: a margin taken over no controls is `Infinity`, which
      // clears any floor there is.
      expect(during.map((each) => each.name)).toEqual(expect.arrayContaining(['Pause', 'Stop']));
      const lowest = during.reduce((low, each) => (each.box.bottom > low.box.bottom ? each : low));
      // The fold is where the bars begin, not where the display ends (#439).
      const margin = viewport.height - insetsOf(viewport).bottom - lowest.box.bottom;

      const note = `${margin.toFixed(1)} px under ${describeControl(lowest)} at ${String(
        viewport.width,
      )}×${String(viewport.height)}`;
      testInfo.annotations.push({ type: 'margin to the fold', description: note });
      // Printed as well as annotated, as `game.browser.spec.ts` does its costs.
      console.log(`margin to the fold — ${note}`);

      expect(margin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
    });

    test('the title and its one-line summary share a row', async ({ browser }) => {
      // 40.8 px of the budget above. Stacked, they spend a line of the fold on
      // a sentence that fits beside the heading. ⚠️ Until #2065 the control
      // below required them to be stacked again under the prose measure; the
      // row is every layout's now (`theme.css` §"THE TITLE BLOCK"), and
      // `controls-first.browser.spec.ts` §"#2065" holds it on every route with
      // the old rules as its control. The two heights are what keep this from
      // passing on a page that simply has no summary.
      const page = await sharedRideView(browser, viewport);
      const { title, summary } = await measure(page);

      expect(title?.height ?? 0).toBeGreaterThan(0);
      expect(summary?.height ?? 0).toBeGreaterThan(0);
      expect(summary?.left ?? 0).toBeGreaterThanOrEqual(title?.right ?? Infinity);
      expect(summary?.top ?? Infinity).toBeLessThan(title?.bottom ?? 0);
      expect(summary?.bottom ?? Infinity).toBeLessThanOrEqual(
        (title?.bottom ?? 0) + SUBPIXEL_TOLERANCE,
      );
    });

    test('the trainer is BESIDE the live metrics, not under them', async ({ browser }) => {
      // "Landscape uses the width." The two groups share a top edge and do not
      // share a column.
      const page = await sharedRideView(browser, viewport);
      const { groups } = await measure(page);

      expect(groups.live).toBeDefined();
      expect(groups.trainer).toBeDefined();
      expect(groups.trainer?.top).toBeCloseTo(groups.live?.top ?? -1, 0);
      expect(groups.trainer?.left ?? 0).toBeGreaterThanOrEqual(groups.live?.right ?? Infinity);
    });

    /**
     * ⚠️ **The control, and it is the defect itself.** With the measure back,
     * the control that starts a workout is below the fold — which is what the
     * owner's tablet showed, and what made a recording look like a workout.
     */
    test('the control — under the prose measure, a workout cannot be started without scrolling', async ({
      page,
    }) => {
      await open(page, viewport);
      await page.evaluate(() => {
        window.__oylRideView?.constrain();
      });
      const seen = await measure(page);

      expect(seen.mainClass).toBe('oyl-main oyl-main--prose');
      expect(seen.mainMaxWidth).not.toBe('none');
      const start = seen.controls.find((each) => each.name === STARTS_A_WORKOUT);
      expect(start?.box.height ?? 0).toBeGreaterThan(0);
      expect(start?.box.bottom ?? 0).toBeGreaterThan(viewport.height - insetsOf(viewport).bottom);
      // ⚠️ It no longer requires the title stacked over its summary: since
      // #2065 they share a row on every layout, the prose measure included
      // (see "share a row" above).
    });
  });
}

for (const viewport of [TABLET, TABLET_IN_THE_SHELL]) {
  test.describe(viewport.name, () => {
    test('has room for the sensors too', async ({ page }) => {
      // ⚠️ At the three-column width only. `theme.css` §`.oyl-ride` records why
      // the sensors are the group that may be below the fold on a smaller
      // tablet: pairing is what a rider does before a ride, not during one.
      await open(page, viewport);
      const seen = await measure(page);

      const pairing = seen.controls.filter((each) => each.group === 'sensors');
      // #659: one control, the link to Devices, where pairing now is.
      expect(pairing.map((each) => each.name)).toEqual([DEVICES_LINK]);
      expect(pairing.filter((each) => !onScreen(each, viewport)).map(describeControl)).toEqual([]);
    });
  });
}

/**
 * The measure is gone from this route, so nothing else bounds its width. On a
 * phone the screen is one column and a page that scrolls — which it always was
 * — and what must not happen is a column wider than the screen.
 */
for (const viewport of [
  { name: 'a phone upright — 390×844', width: 390, height: 844 },
  { name: 'a phone in landscape — 844×390', width: 844, height: 390 },
  { name: 'reflow — 320×256', width: 320, height: 256 },
]) {
  test.describe(viewport.name, () => {
    test('nothing is wider than the viewport', async ({ page }) => {
      await open(page, viewport);
      const seen = await measure(page);

      // Six in the live and trainer groups, and the link to Devices. It was
      // more than eight until #659 moved the four Pair buttons and the Forget
      // off this screen; the count is the apparatus, not the claim.
      expect(seen.controls.length).toBeGreaterThanOrEqual(7);
      const wide = seen.controls.filter(
        (each) => each.box.right > viewport.width + SUBPIXEL_TOLERANCE || each.box.left < 0,
      );
      expect(wide.map(describeControl)).toEqual([]);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });
  });
}

/**
 * #439 on the Ride tab — `layout: 'instruments'`, a different layout from the
 * game's, and a page that keeps its header and footer.
 *
 * ⚠️ **Measured, and the answer is that #439's arithmetic does NOT apply here.**
 * The Ride tab is taller than the screen on its own content: at 1280×800 with
 * insets 36/32 the three groups end at y = 752 and the page footer runs from
 * 776 to 855, so the document is 887 px against an 800 px WebView — and
 * upright it is 1556 against 1280. A shell whose `min-height` is shorter than
 * its content never binds, so the old rule and the new one lay this page out
 * identically. What this page scrolls by is its footer, by design; what the
 * rider needs DURING a ride is above the fold and clear of the bars, which the
 * cases above measure at {@link TABLET_IN_THE_SHELL} with the insets applied.
 *
 * So the assertion is the finding: reverting the rule changes nothing. A later
 * change that made this page shorter than the screen would turn it red, and
 * that is the day #439 starts to apply here.
 *
 * ⚠️ **Upright, that day was #1012**: the readings went from one to a row to
 * two, and the upright page became shorter than the screen. There the case
 * now holds the rule doing its job — no scroll, and the old rule's 68 px back
 * as the control. In landscape the page is still taller than the screen.
 */
for (const viewport of [TABLET_IN_THE_SHELL, TABLET_UPRIGHT_IN_THE_SHELL]) {
  test.describe(`#439 — ${viewport.name}`, () => {
    test('the engine really has the insets', async ({ page }) => {
      await open(page, viewport);
      expect(await resolvedInsets(page)).toEqual(insetsOf(viewport));
    });

    test('the page is taller than the screen on its own content, so the shell height does not bind', async ({
      page,
    }) => {
      await open(page, viewport);
      const fixed = await measure(page);
      await page.evaluate(() => {
        window.__oylRideView?.restoreFullHeightShell();
      });
      const reverted = await measure(page);

      if (viewport === TABLET_UPRIGHT_IN_THE_SHELL) {
        // ⚠️ #1012: the day this comment predicted. Two readings to a row
        // rather than one made the upright page SHORTER than the screen, so
        // #439's rule binds here now: the page fits, and the old rule puts
        // the insets' 68 px back as scroll.
        //
        // ⚠️ #1021: if content grows and the upright page is taller than the
        // screen again, move this viewport back to the `else` branch below —
        // the shell height has stopped binding, which is that branch's claim.
        // Do NOT loosen these two assertions to make it pass.
        const insets = insetsOf(viewport);
        expect(fixed.pageOverflow).toBeLessThanOrEqual(0);
        expect(reverted.pageOverflow).toBeCloseTo(insets.top + insets.bottom, 0);
      } else {
        expect(fixed.pageOverflow).toBeGreaterThan(0);
        expect(reverted.pageOverflow).toBe(fixed.pageOverflow);
      }
    });
  });
}

/**
 * #605 — a workout RUNNING with the stall rescue holding its target at the
 * trainer's floor, on the Ride screen (PR #599's review, item 1).
 *
 * ⚠️ **What building this state found.** Nothing had measured the Ride screen
 * with a workout running at all — the fixture above is the CHOOSER, whose
 * *Ride* control was the one #422 was about. Running, at 1280×800 inside the
 * Android shell, *End workout* was the LAST thing in the trainer column,
 * under a 248 px ERG form every press of which the controller refuses while a
 * workout runs, three lines of reading, and the four-sentence Eased notice:
 * **233 px under the fold** — the control that ends what is holding a stalled
 * rider, off the screen. With no rescue it cleared the fold by 24 px, under
 * {@link FOLD_MARGIN_PIXELS}. Three changes, each measured:
 *
 *   - the ERG form is not offered while a workout owns the target
 *     (`TrainerPanel.tsx` §`workoutOwnsTarget`) — 183 px;
 *   - *End workout* comes first in the running section, the reading last
 *     (`WorkoutPanel.tsx` §`riding`);
 *   - the Eased notice is ONE sentence on the screen, the rest behind *How
 *     the target comes back* (`workout/rescue-text.ts` §`workoutRescueHeadline`,
 *     the owner's ruling on #605) — 55 px, which is the headroom #669's 48 px
 *     controls spent (4 px each for *Pause* / *Stop* and *End workout*).
 *
 * The control puts the section back as #585 shipped it — the whole sentence,
 * and *End workout* last — and requires *End workout* to fall under the
 * floor again. It does NOT put the ERG form back; that half is a mutation in
 * the pull request, and `TrainerPanel.test.tsx` §"#605".
 */
const EASED = '?workout=eased';

/** The margin to the fold of a box's bottom edge. */
function foldMargin(bottom: number, viewport: Viewport): number {
  return viewport.height - insetsOf(viewport).bottom - bottom;
}

/**
 * #605's review: the four TABLETS are all landscape, where *Pause* and *Stop*
 * sit in another column from the trainer group — so "opening the detail moves
 * no control" was partly true by construction. The upright tablet was then the
 * one layout where they shared a column with the notice, so it is measured too.
 *
 * ⚠️ **Since #692 the upright tablet is two columns as well**, and a reviewer
 * who remembers the live group stacked over the trainer group there is reading
 * the old file: nothing in the live column can move the trainer column now, at
 * any size. What #605's review measured upright — the order, *End workout*
 * before the notice — is held by the four landscape controls below, because
 * upright it is 300 px clear either way and a control there cannot fail. The
 * cases that hold margins still run upright, and publish them.
 */
const EASED_VIEWPORTS: readonly Viewport[] = [...TABLETS, TABLET_UPRIGHT_IN_THE_SHELL];

for (const viewport of EASED_VIEWPORTS) {
  test.describe(`a workout eased — #605 — ${viewport.name}`, () => {
    /**
     * ⚠️ The apparatus. A page that rendered the chooser, or a running
     * workout with no rescue, has no Eased notice — and every margin below
     * would be taken over controls that were never pushed down by one.
     */
    test('the harness rendered a running workout with its Eased notice, one sentence showing', async ({
      browser,
    }) => {
      const page = await sharedRideView(browser, viewport, EASED);
      const seen = await measure(page);

      const names = seen.controls.map((each) => each.name);
      expect(names).toEqual(
        expect.arrayContaining([
          'Pause',
          'Stop',
          'End workout and save',
          'How the target comes back',
        ]),
      );
      expect(names).not.toContain(STARTS_A_WORKOUT);
      // The ERG form is not offered while the workout owns the target.
      expect(names).not.toContain('Set target');
      expect(names).not.toContain('End ERG');

      expect(seen.eased?.box.height ?? 0).toBeGreaterThan(40);
      expect(seen.eased?.open).toBe(false);
      // The one visible sentence is the rescue's own reason, and the detail
      // is in the document but closed.
      const sentence = await page.evaluate(
        () =>
          document.querySelector('.oyl-ride__group--trainer .oyl-status__sentence')?.textContent ??
          '',
      );
      expect(sentence).toBe(
        'Eased: Pedalling has stopped, so the target has been dropped to the trainer’s lowest.',
      );
      expect(seen.eased?.text).toContain('Press End workout and save to leave it.');
    });

    test('with no rescue there is no Eased notice — the apparatus’s control', async ({ page }) => {
      await open(page, viewport, '?workout=running');
      const seen = await measure(page);

      expect(seen.controls.map((each) => each.name)).toContain('End workout and save');
      expect(seen.eased).toBeUndefined();
    });

    test('the notice and every ride control are on screen, and clear the fold by a margin', async ({
      browser,
    }, testInfo) => {
      const page = await sharedRideView(browser, viewport, EASED);
      const seen = await measure(page);

      expect(seen.scrollY).toBe(0);
      const during = seen.controls.filter((each) => each.group !== 'sensors');
      expect(during.filter((each) => !onScreen(each, viewport)).map(describeControl)).toEqual([]);

      const lowest = during.reduce((low, each) => (each.box.bottom > low.box.bottom ? each : low));
      const end = during.find((each) => each.name === 'End workout and save');
      const controlMargin = foldMargin(lowest.box.bottom, viewport);
      const endMargin = foldMargin(end?.box.bottom ?? Infinity, viewport);
      const noticeMargin = foldMargin(seen.eased?.box.bottom ?? Infinity, viewport);
      const note =
        `lowest control ${controlMargin.toFixed(1)} px (${describeControl(lowest)}); ` +
        `End workout ${endMargin.toFixed(1)} px; the Eased notice ${noticeMargin.toFixed(1)} px, ` +
        `${(seen.eased?.box.height ?? 0).toFixed(0)} px tall — at ${String(viewport.width)}×${String(viewport.height)}`;
      testInfo.annotations.push({ type: 'workout eased, margin to the fold', description: note });
      console.log(`workout eased, margin to the fold — ${note}`);

      expect(controlMargin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
      expect(noticeMargin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);

      // ⚠️ #605's re-review held the ERG line above this notice to ONE line
      // upright, because in one column every line it wrapped to came off the
      // notice's margin. Since #692 the upright tablet is two columns and the
      // notice is 500 px clear of the fold, so what that rule protected is
      // the assertion above, and it is held directly. A reviewer who
      // remembers the one-line check is reading the old file.
      expect((seen.eased?.box.top ?? -1) >= insetsOf(viewport).top).toBe(true);
    });

    test('opening the detail moves no control', async ({ page }, testInfo) => {
      await open(page, viewport, EASED);
      const closed = await measure(page);
      await page.evaluate(() => {
        window.__oylRideView?.openEasedDetail();
      });
      const opened = await measure(page);

      expect(opened.eased?.open).toBe(true);
      expect(opened.eased?.box.height ?? 0).toBeGreaterThan((closed.eased?.box.height ?? 0) + 20);
      const at = (seen: typeof closed, name: string): number | undefined =>
        seen.controls.find((each) => each.name === name)?.box.top;
      for (const name of ['Pause', 'Stop', 'End workout and save', 'How the target comes back']) {
        expect(at(opened, name), name).toBe(at(closed, name));
      }
      // #605's review: and the page did not jump, and no ride control went
      // off the screen — the opened text's own end is unbounded (below), what
      // the rider needs to press is not.
      expect(opened.scrollY).toBe(0);
      const during = opened.controls.filter((each) => each.group !== 'sensors');
      expect(during.filter((each) => !onScreen(each, viewport)).map(describeControl)).toEqual([]);
      const note = `the opened notice ends ${foldMargin(opened.eased?.box.bottom ?? Infinity, viewport).toFixed(1)} px above the fold`;
      testInfo.annotations.push({ type: 'workout eased, detail open', description: note });
      console.log(`workout eased, detail open — ${viewport.name} — ${note}`);
      // Published and NOT bounded. The rider opened it, and what it holds is
      // the explanation the owner's ruling lets be tucked away; a longer read
      // that runs past the fold is a page that scrolls, not a control lost —
      // which is what the loop above holds. ⚠️ Measured: on the CI runner's
      // fonts the opened notice ends 45.9 px UNDER the fold at
      // `TABLET_IN_THE_SHELL` (27.7 px above it on a Mac), so a bound here
      // would be a bound on this machine's fonts.
    });

    // ⚠️ Landscape only since #692. Upright, the trainer group is its own
    // column now, so *End workout* last is still 300 px clear of the fold
    // there and the control cannot fail; the ORDER it guards is the same
    // component at every size, and the landscape tablets hold it.
    //
    // ⚠️ In the shell only since #1329, and a reviewer who remembers four
    // landscape tablets here is reading the old file. The trimmed trainer
    // card gave the column 24 px in every state, so at the two BARE displays,
    // which no rider has (this file's header), #585's order would now clear
    // the floor on a Mac's fonts: 33.5 px became 57.5 at 1280×800 and 26.3 px
    // became 50.3 at 1024×768. Inside the shell it is still under it (-34.5
    // px became -10.5, and -21.7 px became 2.3), which is where it is held.
    if (viewport === TABLET_IN_THE_SHELL || viewport === SMALL_TABLET_IN_THE_SHELL) {
      test('the control — as #585 shipped it, End workout is under the floor', async ({
        page,
      }, testInfo) => {
        await open(page, viewport, EASED);
        await page.evaluate(() => {
          window.__oylRideView?.restoreAsShipped();
        });
        const seen = await measure(page);

        expect(seen.eased?.text).toContain('Press End workout and save to leave it.');
        expect(seen.eased?.open).toBe(false);
        const end = seen.controls.find((each) => each.name === 'End workout and save');
        expect(end?.box.height ?? 0).toBeGreaterThan(0);
        const margin = foldMargin(end?.box.bottom ?? -Infinity, viewport);
        testInfo.annotations.push({
          type: 'control, End workout margin',
          description: `${margin.toFixed(1)} px`,
        });
        console.log(
          `workout eased, as #585 shipped it — ${viewport.name} — End workout ${margin.toFixed(1)} px`,
        );
        expect(margin).toBeLessThan(FOLD_MARGIN_PIXELS);
      });
    }
  });
}

/**
 * #647 — the platform refused to keep the ride alive (on Android, the
 * recording service did not start), so the ride may stop if the screen goes
 * off, and `RideView` says so BESIDE the Live group's heading
 * (`theme.css` §`.oyl-ride__heading`).
 *
 * What is held: the sentence is whole, on the screen, uncovered and in no
 * `<details>` (the owner's ruling on #654's re-review — it is a safety
 * sentence); every ride control is still on the screen; and at every tablet,
 * both ways up, the notice's own bottom and EVERY ride control clear
 * {@link FOLD_MARGIN_PIXELS}.
 *
 * ⚠️ **The notice's floor is §4f's 50 px and it was 0 until #693's review**,
 * and a reviewer who remembers the notice being "bounded only by being on the
 * screen" is reading the old file. Under *Pause* / *Stop* — where the pull
 * request first put it — it ended 15.7 px above the fold on the owner's tablet
 * in the shell and 3.7 px at 1024×720, so the safety sentence #647 exists to
 * show was unproven on the owner's own tablet by §4f's own rule.
 *
 * ⚠️ **Since #692 upright holds every ride control, not only *Pause* /
 * *Stop*,** and a reviewer who remembers the workout chooser published and
 * not held here is reading the old file: that was #692, and the trainer
 * group is its own column upright now. ⚠️ And **#647's two controls are
 * gone** — the notice moved under *Pause* / *Stop*, and above them — because
 * since #692 *Pause* / *Stop* come straight after the Live heading, and a
 * 51 px notice either side of them leaves both 350 px clear of the fold: a
 * control that cannot fail. §"#692" below carries the control for the
 * arrangement that replaced them.
 */
const KEEP_ALIVE_FAILED = '?keepalive=failed';
const KEEP_SCREEN_ON_TEXT = '!Keep the screen on: your ride may stop without it.';

for (const viewport of EASED_VIEWPORTS) {
  test.describe(`a ride that may stop with the screen off — #647 — ${viewport.name}`, () => {
    test('the notice is there, whole, and in no disclosure — and absent without the refusal', async ({
      page,
    }) => {
      await open(page, viewport, KEEP_ALIVE_FAILED);
      const seen = await measure(page);
      expect(seen.keepScreenOn?.text).toBe(KEEP_SCREEN_ON_TEXT);
      expect(seen.keepScreenOn?.inDisclosure).toBe(false);
      expect(seen.keepScreenOn?.box.height ?? 0).toBeGreaterThan(20);

      await open(page, viewport);
      expect((await measure(page)).keepScreenOn).toBeUndefined();
    });

    test('the notice and every ride control clear the fold by a margin', async ({
      page,
    }, testInfo) => {
      await open(page, viewport, KEEP_ALIVE_FAILED);
      const seen = await measure(page);

      expect(seen.scrollY).toBe(0);
      const during = seen.controls.filter((each) => each.group !== 'sensors');
      expect(during.map((each) => each.name)).toEqual(expect.arrayContaining(['Pause', 'Stop']));
      // The apparatus: Pause is the height #669 gives it, so the margins
      // below are taken over the controls a rider gets.
      const pause = during.find((each) => each.name === 'Pause');
      expect(pause?.box.height ?? 0).toBeGreaterThanOrEqual(
        RIDE_TIME_TARGET_PIXELS - SUBPIXEL_TOLERANCE,
      );
      expect(during.filter((each) => !onScreen(each, viewport)).map(describeControl)).toEqual([]);
      const notice = seen.keepScreenOn;
      expect(notice?.onTop).toBe(true);
      expect((notice?.box.top ?? -1) >= insetsOf(viewport).top).toBe(true);

      const lowest = lowestOf(during);
      const controlMargin = foldMargin(lowest.box.bottom, viewport);
      const noticeMargin = foldMargin(notice?.box.bottom ?? Infinity, viewport);
      const note =
        `lowest control ${controlMargin.toFixed(1)} px (${describeControl(lowest)}); ` +
        `the notice ${noticeMargin.toFixed(1)} px, ${(notice?.box.height ?? 0).toFixed(0)} px tall ` +
        `— at ${String(viewport.width)}×${String(viewport.height)}`;
      testInfo.annotations.push({
        type: 'keep the screen on, margin to the fold',
        description: note,
      });
      console.log(`keep the screen on, margin to the fold — ${viewport.name} — ${note}`);

      expect(noticeMargin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
      expect(controlMargin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
    });
  });
}

/**
 * #647 on a phone. The acceptance criteria ask for the notice's layout at the
 * phone viewports as well as the tablets, and the Ride tab is one column
 * there. The rule is the tablets': the sentence whole, in no disclosure, on
 * top at its centre, inside the width, and its bottom and *Pause* / *Stop*
 * clear of the fold by {@link FOLD_MARGIN_PIXELS}. Below that the page
 * scrolls on a phone, as it always did; what may not scroll away is the
 * safety sentence or the controls that end the ride.
 */
const KEEP_ALIVE_PHONES: readonly Viewport[] = [
  { name: 'the narrowest phone — 320×568', width: 320, height: 568 },
  { name: 'a phone — 360×800', width: 360, height: 800 },
  { name: 'a phone — 390×844', width: 390, height: 844 },
  { name: 'a phone — 412×915', width: 412, height: 915 },
];

for (const viewport of KEEP_ALIVE_PHONES) {
  test(`a ride that may stop with the screen off, on a phone — #647 — ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    await open(page, viewport, KEEP_ALIVE_FAILED);
    const seen = await measure(page);
    const notice = seen.keepScreenOn;
    expect(notice?.text).toBe(KEEP_SCREEN_ON_TEXT);
    expect(notice?.inDisclosure).toBe(false);
    expect(notice?.onTop).toBe(true);
    expect(seen.scrollY).toBe(0);
    expect(notice?.box.left ?? -1).toBeGreaterThanOrEqual(0);
    expect(notice?.box.right ?? Infinity).toBeLessThanOrEqual(viewport.width + SUBPIXEL_TOLERANCE);

    const ending = seen.controls.filter((each) => each.name === 'Pause' || each.name === 'Stop');
    expect(ending.map((each) => each.name).sort()).toEqual(['Pause', 'Stop']);
    const lowest = lowestOf(ending);
    const controlMargin = foldMargin(lowest.box.bottom, viewport);
    const noticeMargin = foldMargin(notice?.box.bottom ?? Infinity, viewport);
    const note =
      `Pause / Stop ${controlMargin.toFixed(1)} px; the notice ${noticeMargin.toFixed(1)} px, ` +
      `${(notice?.box.height ?? 0).toFixed(0)} px tall — at ${String(viewport.width)}×${String(viewport.height)}`;
    testInfo.annotations.push({
      type: 'keep the screen on, phone, margin to the fold',
      description: note,
    });
    console.log(`keep the screen on, on a phone — ${viewport.name} — ${note}`);
    expect(noticeMargin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
    expect(controlMargin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
  });
}

/**
 * #647, under #654's ruling 2: the notice is an existing `StatusMessage` tone,
 * and its pair must pass in both palettes. Measured here as painted: the
 * sentence's ink and its label's against the notice's own surface, at
 * {@link AA_TEXT}. The game HUD's copy needs no dark run, because the HUD
 * declares no dark token (`tokens.test.ts`, "declares no HUD token").
 */
for (const scheme of ['light', 'dark'] as const) {
  test(`#647 — the keep-the-screen-on notice meets AA for text — ${scheme}`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page, TABLET_IN_THE_SHELL, KEEP_ALIVE_FAILED);
    const notice = (await measure(page)).keepScreenOn;
    if (notice === undefined) throw new Error('no keep-the-screen-on notice on the page');
    const sentence = contrastRatio(hexOf(notice.colour), hexOf(notice.background));
    const label = contrastRatio(hexOf(notice.labelColour), hexOf(notice.background));
    const note = `sentence ${notice.colour} and label ${notice.labelColour} on ${notice.background}: ${sentence.toFixed(2)}:1 and ${label.toFixed(2)}:1 — ${scheme}`;
    testInfo.annotations.push({ type: '#647 contrast', description: note });
    console.log(`#647 — the keep-the-screen-on notice — ${note}`);
    // The apparatus: the two schemes paint two different surfaces, so the
    // dark case is not the light one measured twice.
    expect(notice.background, note).toBe(
      scheme === 'dark' ? 'rgb(53, 38, 13)' : 'rgb(249, 235, 211)',
    );
    expect(sentence, note).toBeGreaterThanOrEqual(AA_TEXT);
    expect(label, note).toBeGreaterThanOrEqual(AA_TEXT);
  });
}

/**
 * #692 — room for a standing notice at in-shell tablet sizes.
 *
 * ## What was wrong, measured
 *
 * A standing notice is one that stays for the rest of a ride: #647's *Keep
 * the screen on*, #526's *No notification* (Android only — the platform this
 * app ships to a tablet on), the recorder's *Device full* or *Save failed*,
 * #551's lost side camera, #605's *Eased*. Measured in the pinned Chromium on a
 * Mac before #692, each alone:
 *
 *   1280×800 in the shell   *No notification*   *Pause* −77.9 px, UNDER the fold
 *   1024×720                *No notification*   *Pause* −65.1 px, UNDER the fold
 *   800×1280 upright        *Save failed*       the workout's *Ride* −11.5 px
 *   800×1280 upright        *No notification*   the workout's *Ride* −36.3 px
 *
 * None of those states had ever been rendered by this gate. *No notification*
 * stood ABOVE *Pause* (`RideView.tsx` §`RideControls`), where #436's review
 * had already measured what a line there costs; and upright the Live group was
 * stacked over the trainer group, so anything the Live group gained — a notice,
 * the side camera, a wrapped clock — came off the workout chooser's margin.
 *
 * ## What #692 does, and the one rule under it
 *
 * **Nothing whose height changes during a ride sits above a ride control in
 * its column.** Two changes make that true:
 *
 *   - `RideView.tsx`: in the Live group the ride controls come straight after
 *     the heading, then the side camera (which carries a control), then the
 *     standing notices, then the metric cards and the clock. The notices are
 *     on the screen, high, and the metrics are what moves.
 *   - `theme.css` §`.oyl-ride`: a tablet held upright is two columns, the
 *     trainer BESIDE the live group, as landscape is. Width alone gave 800 px
 *     one column; with the height a tablet upright has, two fit.
 *
 * #647's notice stays beside the Live heading and #605's *Eased* stays in the
 * running workout's section, each on the screen as the owner ruled; the
 * controls stay #669's 48 px.
 *
 * ## What is held, and what is only published
 *
 * Each standing notice alone, at every tablet, both ways up, inside the shell
 * with the #439 insets on the engine: every ride control on the screen with no
 * scrolling and clear of {@link FOLD_MARGIN_PIXELS}, and the notice itself on
 * the screen, uncovered and clear of the same floor. With EVERY one of them
 * standing at once the controls are held the same; the notices' own margins
 * are published and held only to START on the screen — five notices at once
 * are more sentences than a landscape tablet's column holds above its fold,
 * and what goes past it is the last sentence, never a control. The metric
 * cards' margin is published everywhere: they are what moves now.
 *
 * ⚠️ The upright insets are the landscape reading reused, not read off the
 * device (`insets.ts`).
 *
 * ## The control
 *
 * `asBefore692()` puts the screen back as it was on the live elements — the
 * metric cards above the controls, *No notification* above *Pause*, and one
 * column upright — and with *No notification* standing the lowest ride control
 * must fall under the floor at every in-shell tablet. Without it, "every
 * control clears the fold" is as true of a page that rendered no notice.
 */
/** `workout/replan-text.ts` §`REPLAN_OFF_BUTTON`. */
const SWITCH_REPLANS_OFF = 'Switch re-plans off';

const STANDING_NOTICES: readonly {
  readonly name: string;
  readonly query: string;
  /** The label each notice this state stands opens with. */
  readonly labels: readonly string[];
}[] = [
  { name: 'keep the screen on', query: '?keepalive=failed', labels: ['Keep the screen on:'] },
  { name: 'no notification', query: '?notification=refused', labels: ['No notification:'] },
  { name: 'device full', query: '?storage=full', labels: ['Device full:'] },
  { name: 'side camera lost', query: '?side=lost', labels: ['Side camera:'] },
  // #1318: the lap taken by hand that ended last, at its widest.
  { name: 'a lap just taken', query: '?lap=ended', labels: ['Lap 12:'] },
  { name: 'a workout eased', query: '?workout=eased', labels: ['Eased:'] },
  // #1240: a workout's heart-rate hold — its notice, with the longest sentence
  // `workout/hold-text.ts` can produce, in the running workout's section.
  { name: 'a heart-rate hold', query: '?workout=hold', labels: ['Heart-rate hold:'] },
  // #1244: an accepted re-plan waiting for the next block — its sentence, the
  // longest `workout/replan-text.ts` can produce, and *Keep the plan* under
  // it, which is a ride control and so is held to the floor with the rest.
  { name: 'a re-plan waiting', query: '?workout=replan', labels: ['Plan change:'] },
  // #1244: the two lines that can follow it in the same place — the answer to
  // *Keep the plan*, and the one sentence for a move a pause or a lost
  // trainer discarded. Neither has a control of its own.
  {
    name: 'a re-plan the rider kept the plan from',
    query: '?workout=replan-kept',
    labels: ['Plan change:'],
  },
  {
    name: 'a re-plan a pause discarded',
    query: '?workout=replan-discarded',
    labels: ['Plan change:'],
  },
];

const EVERY_NOTICE = {
  name: 'every standing notice at once',
  query: '?workout=eased&keepalive=failed&notification=refused&storage=full&side=lost&lap=ended',
  // One workout on the stub: eased, not also holding (#1240's hold has its own case).
  labels: STANDING_NOTICES.filter(
    // #1244's re-plan has its own case too, for the same reason.
    (each) =>
      each.query !== '?workout=hold' &&
      !each.query.startsWith('?workout=replan') &&
      // #1318: the lap's notice is ON this page, so every control below is
      // held with it standing; it is not held to start on the screen. It is
      // the last notice in the column, and with all six at once it is the
      // sentence that goes past the fold — "the last sentence, never a
      // control" (the note above). Measured 64.7 px under the fold at
      // 1024×720 in the shell, on a Mac; alone, it clears the floor at every
      // tablet (its own case).
      each.query !== '?lap=ended',
  ).flatMap((each) => each.labels),
};

/**
 * Live-group notices that are not standing IN the column. @see the #692 case
 * D4, #3837: the workout's safety notice is beside the heading, as #647's is.
 */
const NOT_IN_THE_COLUMN: readonly string[] = [
  'Keep the screen on:',
  'Side camera:',
  'Workout in control:',
];

function lowestOf(among: readonly RideViewControl[]): RideViewControl {
  return among.reduce((low, each) => (each.box.bottom > low.box.bottom ? each : low));
}

function describeNotice(notice: RideViewNotice, viewport: Viewport): string {
  return `${notice.label} ${foldMargin(notice.box.bottom, viewport).toFixed(1)} px (${notice.box.height.toFixed(0)} px tall)`;
}

for (const viewport of EASED_VIEWPORTS) {
  for (const state of [...STANDING_NOTICES, EVERY_NOTICE]) {
    const alone = state !== EVERY_NOTICE;
    test.describe(`#692 — ${state.name} — ${viewport.name}`, () => {
      test(`every ride control clears the fold by a margin${alone ? ', and so does the notice' : ''}`, async ({
        page,
      }, testInfo) => {
        await open(page, viewport, state.query);
        const seen = await measure(page);

        expect(seen.scrollY).toBe(0);
        // The apparatus: every notice this state stands is on the page, so
        // the margins below are taken over a screen that has them.
        expect(seen.notices.map((each) => each.label)).toEqual(
          expect.arrayContaining([...state.labels]),
        );
        // #1318: and the lap's, which every notice at once stands but does not
        // hold to the screen (`EVERY_NOTICE`).
        if (state.query.includes('lap=ended')) {
          expect(seen.notices.map((each) => each.label)).toContain('Lap 12:');
        }

        const during = seen.controls.filter((each) => each.group !== 'sensors');
        expect(during.map((each) => each.name)).toEqual(expect.arrayContaining(['Pause', 'Stop']));
        if (state.query.includes('side=lost')) {
          expect(during.map((each) => each.name)).toContain('Stop side camera');
        }
        // #1244: the apparatus. *Keep the plan* is on the page, so the lowest
        // control's margin below is taken over a screen that has it.
        if (state.query === '?workout=replan') {
          expect(during.map((each) => each.name)).toContain('Keep the plan');
        } else if (state.query.startsWith('?workout=replan')) {
          // Kept or discarded: nothing is left to keep the plan from.
          expect(during.map((each) => each.name)).not.toContain('Keep the plan');
        }
        // #1244's review: a workout with re-plans on always carries the
        // control that switches them off, so every margin of these states is
        // taken over a screen that has it.
        if (state.query.startsWith('?workout=replan')) {
          expect(during.map((each) => each.name)).toContain(SWITCH_REPLANS_OFF);
        }

        // Published BEFORE anything below is asserted, so a red run still says
        // where every control and notice ended.
        const lowest = lowestOf(during);
        const controlMargin = foldMargin(lowest.box.bottom, viewport);
        const standing = seen.notices.filter((each) => state.labels.includes(each.label));
        const metricsMargin = foldMargin(seen.metrics?.bottom ?? Infinity, viewport);
        const topRowMargin = foldMargin(seen.metricsTopRow?.bottom ?? Infinity, viewport);
        const note =
          `lowest control ${controlMargin.toFixed(1)} px (${describeControl(lowest)}); ` +
          `${standing.map((each) => describeNotice(each, viewport)).join('; ')}; ` +
          `the metric cards end ${metricsMargin.toFixed(1)} px above the fold, ` +
          `their first row ${topRowMargin.toFixed(1)} px ` +
          `— at ${String(viewport.width)}×${String(viewport.height)}`;
        testInfo.annotations.push({ type: '#692 margins to the fold', description: note });
        console.log(`#692 — ${state.name} — ${viewport.name} — ${note}`);

        expect(during.filter((each) => !onScreen(each, viewport)).map(describeControl)).toEqual([]);
        expect(controlMargin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
        // #740 (#692's review): with ONE notice standing, the metric cards'
        // first row — the readings a rider looks at first — clears the fold
        // by the same floor. The whole list is published and not bounded: on
        // the CI runner's fonts its second row ended 1.3 px above the fold at
        // 1280×800 in the shell with *No notification* (run 36450645172), and
        // −22.7 px before #671's smaller header (run 36416451402).
        if (alone) {
          expect(seen.metricsTopRow, 'no metric cards on the page').toBeDefined();
          expect(topRowMargin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
        }

        // The rule itself, in the Live column: no standing notice starts above
        // a ride control's end. Three are not standing in that column: #647's
        // is BESIDE the heading, above everything by the owner's ruling; so
        // is the workout's safety notice (D4, #3837), where it costs the
        // running workout's graph no height; and the side camera's own line is the label of the control under it. ⚠️ This
        // is what the CI runner's first run of #692 found — *No notification*
        // still inside `RideControls`, over *Stop side camera* (66.3 px).
        const liveControls = during.filter((each) => each.group === 'live');
        const lowestLive = lowestOf(liveControls);
        const above = seen.notices.filter(
          (each) =>
            each.group === 'live' &&
            !NOT_IN_THE_COLUMN.includes(each.label) &&
            each.box.top < lowestLive.box.bottom,
        );
        expect(
          above.map((each) => `${each.label} starts above ${describeControl(lowestLive)}`),
        ).toEqual([]);
        for (const notice of standing) {
          expect(notice.onTop, `${notice.label} is covered`).toBe(true);
          expect(notice.box.top, `${notice.label} starts under the bars`).toBeGreaterThanOrEqual(
            insetsOf(viewport).top - SUBPIXEL_TOLERANCE,
          );
          if (alone) {
            expect(foldMargin(notice.box.bottom, viewport), note).toBeGreaterThanOrEqual(
              FOLD_MARGIN_PIXELS,
            );
          } else {
            expect(notice.box.top, `${notice.label} starts below the fold`).toBeLessThan(
              viewport.height - insetsOf(viewport).bottom,
            );
          }
        }
      });
    });
  }
}

/** The in-shell tablets, where #692 was found. */
const IN_THE_SHELL: readonly Viewport[] = [
  TABLET_IN_THE_SHELL,
  SMALL_TABLET_IN_THE_SHELL,
  TABLET_UPRIGHT_IN_THE_SHELL,
];

for (const viewport of IN_THE_SHELL) {
  test.describe(`#692 — the control — ${viewport.name}`, () => {
    test('laid out as before #692, a standing notice puts a ride control under the floor', async ({
      page,
    }, testInfo) => {
      await open(page, viewport, '?notification=refused');
      const lowestMargin = (seen: RideViewMeasurement): { margin: number; name: string } => {
        const lowest = lowestOf(seen.controls.filter((each) => each.group !== 'sensors'));
        return { margin: foldMargin(lowest.box.bottom, viewport), name: lowest.name };
      };
      const fixed = lowestMargin(await measure(page));
      await page.evaluate(() => {
        window.__oylRideView?.asBefore692();
      });
      const before = await measure(page);
      const reverted = lowestMargin(before);
      const note =
        `lowest control ${fixed.margin.toFixed(1)} px (${fixed.name}) → ` +
        `${reverted.margin.toFixed(1)} px (${reverted.name}) laid out as before #692`;
      testInfo.annotations.push({ type: '#692 control', description: note });
      console.log(`#692 — the control — ${viewport.name} — ${note}`);

      // The apparatus: the control did rewrite the page. The metric cards are
      // above the controls again, and upright the trainer group is under the
      // live one again.
      const pause = before.controls.find((each) => each.name === 'Pause');
      expect(before.metrics?.bottom ?? Infinity).toBeLessThanOrEqual(pause?.box.top ?? -Infinity);
      if (viewport.height > viewport.width) {
        expect(before.groups.trainer?.top ?? 0).toBeGreaterThanOrEqual(
          before.groups.live?.bottom ?? Infinity,
        );
      }

      expect(fixed.margin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
      expect(reverted.margin, note).toBeLessThan(FOLD_MARGIN_PIXELS);
    });
  });
}

/**
 * #1244, #1245, #1329: **the re-plan switch, ABOVE the list, with its
 * disclosure present.**
 *
 * The workout chooser of a rider who is signed in to an instance and has both
 * their own thresholds shows *Re-plan during the ride* ABOVE the list of
 * workouts (the owner's ruling of 2026-10-13, #1329), with the disclosure's
 * headline under it: what switching it on does, in one sentence. The other
 * eight sentences of `workout/replan-disclosure.ts` are under the list. It is
 * what leaves the device, so all nine are on the page before the switch is on
 * and in no disclosure widget. `?replans=available` is the only state that
 * renders it.
 *
 * ## What is held
 *
 * At every tablet, both ways up, inside the shell with the #439 insets on the
 * engine: the SWITCH, its HEADLINE and the control that starts a workout are
 * on the screen with no scrolling and clear of {@link FOLD_MARGIN_PIXELS},
 * the same floor as every other ride control, with all nine sentences in the
 * document, in order. The 1280×800 claim is {@link TABLET_IN_THE_SHELL}'s:
 * insets 36/32, a fold at 768.
 *
 * ⚠️ A reviewer who remembers a lower floor for the first *Ride* (a constant
 * of its own, 0 and then 15) is reading the old file. The owner ruled the
 * trainer card trimmed instead (2026-10-13, on #1332), and §"#1329 — the
 * trainer card, trimmed" below holds what was trimmed.
 *
 * ## What is only published
 *
 * Where the rest of the disclosure ENDS: a rider scrolls to read to the end.
 *
 * ## The control
 *
 * `restOfDisclosureAboveTheList()` moves the eight sentences up under the
 * headline on the live elements, and the first *Ride* must fall under the
 * floor at {@link TABLET_IN_THE_SHELL}. Without it, "the first *Ride* clears
 * the fold" is as true of a page whose disclosure is one line long.
 */
const REPLANS_AVAILABLE = '?replans=available';
/**
 * #1244, restored by the owner's ruling of 2026-10-14 on #1332: *"Re-plans
 * on"* is on the chooser heading's row — inside its box, at its end, to the
 * right of the heading's words — and the heading is still named
 * *Ride a workout*.
 */
function expectBadgeOnTheHeadingRow(seen: RideViewMeasurement, viewport: Viewport): void {
  const badge = seen.replansOnLine;
  const row = seen.trainerCard?.chooserHeading;
  if (badge === undefined || row === undefined) {
    throw new Error('no "Re-plans on" beside the chooser heading');
  }
  const note = `"${badge.text}" y ${badge.box.top.toFixed(1)}–${badge.box.bottom.toFixed(1)}, the heading's row y ${row.top.toFixed(1)}–${row.bottom.toFixed(1)} — ${viewport.name}`;
  expect(badge.text).toBe('Re-plans on');
  expect(badge.box.top, note).toBeGreaterThanOrEqual(row.top - SUBPIXEL_TOLERANCE);
  expect(badge.box.bottom, note).toBeLessThanOrEqual(row.bottom + SUBPIXEL_TOLERANCE);
  expect(badge.box.right, note).toBeLessThanOrEqual(row.right + SUBPIXEL_TOLERANCE);
  expect(seen.chooserHeadingName, note).toBe('Ride a workout');
}

const REPLAN_SWITCH = 'Re-plan during the ride';
const REPLAN_HEADLINE =
  'This sends a summary of each block you ride to your instance, during the ride.';

for (const viewport of EASED_VIEWPORTS) {
  test.describe(`#1244 — the re-plan switch and its disclosure — ${viewport.name}`, () => {
    test('the switch, its headline and the control that starts a workout clear the fold, with the disclosure present', async ({
      page,
    }, testInfo) => {
      await open(page, viewport, REPLANS_AVAILABLE);
      const seen = await measure(page);
      expect(seen.scrollY).toBe(0);

      // The apparatus: the disclosure is on the page, whole, before the
      // switch is on, and in no disclosure widget.
      const disclosure = seen.replanDisclosure;
      expect(disclosure, 'no re-plan disclosure on the page').toBeDefined();
      expect(disclosure?.switchedOn).toBe(false);
      expect(disclosure?.inDisclosure).toBe(false);
      expect(disclosure?.sentences).toHaveLength(9);
      expect(disclosure?.sentences[0]).toBe(REPLAN_HEADLINE);
      expect(disclosure?.sentences.at(-1)).toMatch(/^This is off\./);
      expect(disclosure?.rest.height ?? 0).toBeGreaterThan(200);

      const trainer = seen.controls.filter((each) => each.group === 'trainer');
      const theSwitch = trainer.find((each) => each.name === REPLAN_SWITCH);
      const starts = trainer.find((each) => each.name === STARTS_A_WORKOUT);
      expect(theSwitch, 'no re-plan switch on the page').toBeDefined();
      expect(starts, 'no control that starts a workout on the page').toBeDefined();

      const switchMargin = foldMargin(theSwitch?.box.bottom ?? Infinity, viewport);
      const startsMargin = foldMargin(starts?.box.bottom ?? Infinity, viewport);
      const headlineMargin = foldMargin(disclosure?.headline?.bottom ?? Infinity, viewport);
      const endMargin = foldMargin(disclosure?.rest.bottom ?? Infinity, viewport);
      const note =
        `the switch ${switchMargin.toFixed(1)} px above the fold ` +
        `(y ${theSwitch?.box.top.toFixed(0) ?? '?'}–${theSwitch?.box.bottom.toFixed(0) ?? '?'}); ` +
        `its headline ends ${headlineMargin.toFixed(1)} px above the fold; ` +
        `"${STARTS_A_WORKOUT}" ${startsMargin.toFixed(1)} px; ` +
        `the rest of the disclosure (${disclosure?.rest.height.toFixed(0) ?? '?'} px tall) ends ` +
        `${endMargin.toFixed(1)} px above it — at ${String(viewport.width)}×${String(viewport.height)}`;
      testInfo.annotations.push({ type: '#1244 the re-plan switch', description: note });
      console.log(`#1244 — the re-plan switch — ${viewport.name} — ${note}`);

      for (const control of [theSwitch, starts]) {
        if (control === undefined) continue;
        expect(onScreen(control, viewport), describeControl(control)).toBe(true);
      }
      expect(switchMargin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
      expect(headlineMargin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
      expect(startsMargin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
      // #1329: the switch is ABOVE the control that starts a workout, its
      // headline under the switch, and the rest of the disclosure under the list.
      expect(theSwitch?.box.bottom ?? Infinity).toBeLessThanOrEqual(
        (starts?.box.top ?? -Infinity) + SUBPIXEL_TOLERANCE,
      );
      expect(disclosure?.headline?.top ?? 0).toBeGreaterThanOrEqual(
        (theSwitch?.box.top ?? Infinity) - SUBPIXEL_TOLERANCE,
      );
      expect(disclosure?.headline?.bottom ?? Infinity).toBeLessThanOrEqual(
        (starts?.box.top ?? -Infinity) + SUBPIXEL_TOLERANCE,
      );
      expect(disclosure?.rest.top ?? 0).toBeGreaterThanOrEqual(
        (starts?.box.bottom ?? Infinity) - SUBPIXEL_TOLERANCE,
      );
      // And every other ride control is where it was: on the screen.
      const during = seen.controls.filter(
        (each) => each.group !== 'sensors' && each.name !== REPLAN_SWITCH,
      );
      expect(during.filter((each) => !onScreen(each, viewport)).map(describeControl)).toEqual([]);
    });

    test('switched on, it says so and stops saying it is off, and nothing above it has moved', async ({
      page,
    }, testInfo) => {
      await open(page, viewport, REPLANS_AVAILABLE);
      const before = await measure(page);
      await page.evaluate(() => {
        window.__oylRideView?.pressReplanSwitch();
      });
      const after = await measure(page);
      expect(after.replanDisclosure?.switchedOn).toBe(true);
      expect(after.replanDisclosure?.sentences).toHaveLength(8);
      // #1244, restored on #1332: "Re-plans on" beside the heading while it is
      // on, and not while it is off; on the heading's own row.
      expect(before.replansOnLine).toBeUndefined();
      expectBadgeOnTheHeadingRow(after, viewport);
      expect(after.replanDisclosure?.sentences.join(' ')).not.toContain('This is off');
      expect(after.replanDisclosure?.sentences.slice(0, 8)).toEqual(
        before.replanDisclosure?.sentences.slice(0, 8),
      );
      const find = (seen: RideViewMeasurement, name: string) =>
        seen.controls.find((each) => each.group === 'trainer' && each.name === name);
      expect(find(after, REPLAN_SWITCH)?.box.top).toBe(find(before, REPLAN_SWITCH)?.box.top);
      // #1329: on, the first Ride says so after the workout's name, and the
      // name it had is gone; off, it has no such words.
      expect(find(before, STARTS_A_WORKOUT_WITH_REPLANS)).toBeUndefined();
      expect(find(after, STARTS_A_WORKOUT)).toBeUndefined();
      // ⚠️ The first Ride is exactly where it was, and no taller: the line
      // that goes is under it, and the badge that comes is on the heading's
      // row. "Ride, with re-plans" (#1329) is one line, 48 px. Off, the
      // workout's name can take two: on CI's fonts upright it is 69.6 px.
      expect(find(after, STARTS_A_WORKOUT_WITH_REPLANS)?.box.top).toBe(
        find(before, STARTS_A_WORKOUT)?.box.top,
      );
      expect(
        find(after, STARTS_A_WORKOUT_WITH_REPLANS)?.box.height ?? Infinity,
      ).toBeLessThanOrEqual(RIDE_TIME_TARGET_PIXELS + SUBPIXEL_TOLERANCE);
      expect(
        find(after, STARTS_A_WORKOUT_WITH_REPLANS)?.box.height ?? Infinity,
      ).toBeLessThanOrEqual(
        (find(before, STARTS_A_WORKOUT)?.box.height ?? -Infinity) + SUBPIXEL_TOLERANCE,
      );
      expect(after.trainerCard?.chooserHeading).toEqual(before.trainerCard?.chooserHeading);
      expect(after.replanDisclosure?.headline).toEqual(before.replanDisclosure?.headline);
      const startsMargin = (seen: RideViewMeasurement): number =>
        foldMargin(
          (find(seen, STARTS_A_WORKOUT) ?? find(seen, STARTS_A_WORKOUT_WITH_REPLANS))?.box.bottom ??
            Infinity,
          viewport,
        );
      const note = `the first Ride ${startsMargin(before).toFixed(1)} px above the fold with the switch off, ${startsMargin(after).toFixed(1)} px with it on and "Re-plans on" shown`;
      testInfo.annotations.push({ type: '#1329 the badge', description: note });
      console.log(`#1329 — the badge — ${viewport.name} — ${note}`);
      // #1329: never less; more where the workout's name had wrapped.
      expect(startsMargin(after), note).toBeGreaterThanOrEqual(
        startsMargin(before) - SUBPIXEL_TOLERANCE,
      );
      expect(startsMargin(after), note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
    });
  });
}

/**
 * #1244's third review: **the control that switches re-plans off while a
 * workout runs** (ADR 0048 D-7), and what the screen says once it has.
 *
 * `?workout=replan-on` is a workout with re-plans on and nothing waiting,
 * which is most of one; `?workout=replan` adds a waiting move, its sentence
 * and *Keep the plan* (the #692 case above holds every control of that state
 * to the floor, this one among them); `?workout=replan-off` is after the
 * press. Held at every tablet, both ways up, in the shell with the insets:
 * the control on the screen, uncovered, clear of the fold floor, at #669's
 * 48 px, and 8 px or more from *End workout*, whose row it shares where the
 * column is wide enough for both.
 */
for (const viewport of EASED_VIEWPORTS) {
  test.describe(`#1244 — switching re-plans off mid-workout — ${viewport.name}`, () => {
    test('the control is beside End workout, a 48 px ride-time control, clear of the fold', async ({
      page,
    }, testInfo) => {
      await open(page, viewport, '?workout=replan-on');
      const seen = await measure(page);
      expect(seen.scrollY).toBe(0);
      const trainer = seen.controls.filter((each) => each.group === 'trainer');
      const off = trainer.find((each) => each.name === SWITCH_REPLANS_OFF);
      const end = trainer.find((each) => each.name === 'End workout and save');
      if (off === undefined || end === undefined) {
        throw new Error('no Switch re-plans off or End workout on the page');
      }
      const margin = foldMargin(off.box.bottom, viewport);
      const sameRow = Math.abs(off.box.top - end.box.top) <= SUBPIXEL_TOLERANCE;
      const apart = sameRow ? off.box.left - end.box.right : off.box.top - end.box.bottom;
      const note =
        `${SWITCH_REPLANS_OFF} ${off.box.width.toFixed(1)}×${off.box.height.toFixed(1)}, ` +
        `${margin.toFixed(1)} px above the fold, ${sameRow ? 'on the row of' : 'UNDER'} End workout, ` +
        `${apart.toFixed(1)} px from it — at ${String(viewport.width)}×${String(viewport.height)}`;
      testInfo.annotations.push({ type: '#1244 switching off', description: note });
      console.log(`#1244 — switching re-plans off — ${viewport.name} — ${note}`);

      expect(onScreen(off, viewport), describeControl(off)).toBe(true);
      expect(margin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
      expect(off.box.height).toBeGreaterThanOrEqual(48 - SUBPIXEL_TOLERANCE);
      expect(off.box.width).toBeGreaterThanOrEqual(48 - SUBPIXEL_TOLERANCE);
      expect(apart, note).toBeGreaterThanOrEqual(8 - SUBPIXEL_TOLERANCE);
      // Not before the control that ends the workout, which keeps its place.
      expect(off.box.top).toBeGreaterThanOrEqual(end.box.top - SUBPIXEL_TOLERANCE);
      expect(seen.replansOffLine).toBeUndefined();
      // Every other ride control is on the screen with it.
      const during = seen.controls.filter((each) => each.group !== 'sensors');
      expect(during.filter((each) => !onScreen(each, viewport)).map(describeControl)).toEqual([]);
    });

    test('once off, the line that says so is where the control was, and there is no way back', async ({
      page,
    }) => {
      await open(page, viewport, '?workout=replan-off');
      const seen = await measure(page);
      const names = seen.controls.map((each) => each.name);
      expect(names).toContain('End workout and save');
      expect(names).not.toContain(SWITCH_REPLANS_OFF);
      expect(names).not.toContain('Keep the plan');
      expect(names).not.toContain(REPLAN_SWITCH);
      expect(seen.replansOffLine?.text).toContain(
        'Re-plans are off for the rest of this workout. Nothing more is sent, and the plan stays as it is.',
      );
      expect(
        foldMargin(seen.replansOffLine?.box.bottom ?? Infinity, viewport),
      ).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
    });
  });
}

/**
 * #1244's third review, #1329: **a rider with many saved workouts.** The
 * switch used to follow the list, so with twelve workouts it was about 740 px
 * below the fold. The owner ruled it ABOVE the list (2026-10-13): with twelve
 * workouts the switch, its headline and the first *Ride* are all on the
 * screen. The "Re-plans on" badge beside the heading was removed with the
 * move and the owner ruled it BACK (2026-10-14, on #1332): it is shown on
 * the heading's row while the switch is on, and the first *Ride*'s margin is
 * the same number with it as without it. `?workouts=many` is that library.
 *
 * ⚠️ The badge is on the heading's row, which scrolls with the page: a rider
 * who has scrolled past the top of a long list sees neither it nor the
 * switch. Nothing here holds otherwise.
 */
for (const viewport of EASED_VIEWPORTS) {
  test(`#1329 — many saved workouts — the switch, its headline and the first Ride are on the screen — ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    await open(page, viewport, `${REPLANS_AVAILABLE}&workouts=many`);
    const off = await measure(page);
    const rides = (seen: RideViewMeasurement) =>
      seen.controls.filter((each) => each.group === 'trainer' && startsAWorkout(each));
    const theSwitch = (seen: RideViewMeasurement) =>
      seen.controls.find((each) => each.group === 'trainer' && each.name === REPLAN_SWITCH);
    expect(rides(off)).toHaveLength(12);
    const first = rides(off)[0];
    const the = theSwitch(off);
    const headline = off.replanDisclosure?.headline;
    if (first === undefined || the === undefined || headline === undefined) {
      throw new Error('no re-plan switch, headline or Ride control on the page');
    }
    expect(first.name).toBe(STARTS_A_WORKOUT);
    const switchMargin = foldMargin(the.box.bottom, viewport);
    const headlineMargin = foldMargin(headline.bottom, viewport);
    const firstMargin = foldMargin(first.box.bottom, viewport);
    const note =
      `the switch ${switchMargin.toFixed(1)} px above the fold, its headline ` +
      `${headlineMargin.toFixed(1)} px, the first Ride ${firstMargin.toFixed(1)} px — at ` +
      `${String(viewport.width)}×${String(viewport.height)}`;
    testInfo.annotations.push({ type: '#1329 many workouts', description: note });
    console.log(`#1329 — many saved workouts — ${viewport.name} — ${note}`);

    expect(onScreen(the, viewport), describeControl(the)).toBe(true);
    expect(onScreen(first, viewport), describeControl(first)).toBe(true);
    expect(switchMargin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
    expect(headlineMargin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
    expect(firstMargin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
    // The switch is above every workout, and the headline between.
    expect(the.box.bottom).toBeLessThanOrEqual(first.box.top + SUBPIXEL_TOLERANCE);
    expect(headline.bottom).toBeLessThanOrEqual(first.box.top + SUBPIXEL_TOLERANCE);
    await page.evaluate(() => {
      window.__oylRideView?.pressReplanSwitch();
    });
    const on = await measure(page);
    expect(on.replanDisclosure?.switchedOn).toBe(true);
    expect(on.replanDisclosure?.sentences).toHaveLength(8);
    // #1329, the owner's ruling of 2026-11-05: all twelve say it while it is
    // on, the last as well as the first, and none says it while it is off.
    expect(rides(off).filter((each) => each.name.includes(RIDE_WITH_REPLANS))).toEqual([]);
    expect(rides(on)).toHaveLength(12);
    expect(rides(on).map((each) => each.name)).toEqual(
      rides(off).map((each) => each.name.replace(/^Ride /, `${RIDE_WITH_REPLANS}: `)),
    );
    // One line each, and none taller than it was: the words wrap no button.
    for (const [index, each] of rides(on).entries()) {
      expect(each.box.height, each.name).toBeLessThanOrEqual(
        RIDE_TIME_TARGET_PIXELS + SUBPIXEL_TOLERANCE,
      );
      expect(each.box.height, each.name).toBeLessThanOrEqual(
        (rides(off)[index]?.box.height ?? -Infinity) + SUBPIXEL_TOLERANCE,
      );
    }
    expect(rides(on)[0]?.box.top).toBe(first.box.top);
    expect(theSwitch(on)?.box.top).toBe(the.box.top);
    // #1244's badge, restored on #1332: shown once, on the heading's row, and
    // the first Ride's margin is the same number with it as without it.
    expect(off.replansOnLine).toBeUndefined();
    expect(await page.getByText('Re-plans on', { exact: true }).count()).toBe(1);
    expectBadgeOnTheHeadingRow(on, viewport);
    const onMargin = foldMargin(rides(on)[0]?.box.bottom ?? Infinity, viewport);
    expect(onMargin, note).toBeGreaterThanOrEqual(firstMargin - SUBPIXEL_TOLERANCE);
    expect(onMargin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
  });
}

test(`#1329 — the control — the rest of the disclosure above the list puts the first Ride under the floor — ${TABLET_IN_THE_SHELL.name}`, async ({
  page,
}, testInfo) => {
  const viewport = TABLET_IN_THE_SHELL;
  await open(page, viewport, REPLANS_AVAILABLE);
  const marginOf = (seen: RideViewMeasurement): number =>
    foldMargin(
      seen.controls.find((each) => each.group === 'trainer' && each.name === STARTS_A_WORKOUT)?.box
        .bottom ?? Infinity,
      viewport,
    );
  const fixed = marginOf(await measure(page));
  await page.evaluate(() => {
    window.__oylRideView?.restOfDisclosureAboveTheList();
  });
  const moved = await measure(page);
  const reverted = marginOf(moved);
  const note = `the first Ride ${fixed.toFixed(1)} px above the fold → ${reverted.toFixed(1)} px with the rest of the disclosure above the list`;
  testInfo.annotations.push({ type: '#1329 control', description: note });
  console.log(`#1329 — the control — ${viewport.name} — ${note}`);
  // The apparatus: the control did move the text above the list.
  const starts = moved.controls.find(
    (each) => each.group === 'trainer' && each.name === STARTS_A_WORKOUT,
  );
  expect(moved.replanDisclosure?.rest.bottom ?? Infinity).toBeLessThanOrEqual(
    (starts?.box.top ?? -Infinity) + SUBPIXEL_TOLERANCE,
  );
  // The fold is at 768 here: 800 less the 32 px bar.
  expect(viewport.height - insetsOf(viewport).bottom).toBe(768);
  expect(fixed, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
  expect(reverted, note).toBeLessThan(FOLD_MARGIN_PIXELS);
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

/** `theme.css` §`--oyl-space-sm`: the gap the trimmed card keeps between its lines. */
const TRIMMED_GAP_PIXELS = 8;
/** `design/tokens.ts` §`FONT_SIZE_TOKENS.sm`, in rem. */
const SMALL_SIZE_REM = 0.8;
/** `theme.css`: the line height of the range sentence and of the headline. */
const CLOSE_SET = 1.3;

/**
 * #1329, the owner's ruling of 2026-10-13 on #1332: **the trainer card,
 * trimmed**, so that the first *Ride* clears the fold by the full
 * {@link FOLD_MARGIN_PIXELS} with the switch and its headline above the list
 * and the headline at the body size.
 *
 * ## What is held, and why not by the fold alone
 *
 * The floor is one number for five rules, and on a Mac's fonts the first
 * *Ride* has 34.8 px to spare over it (13.2 px on the CI runner's): put any
 * ONE trim back and it still clears on a Mac. The first review of #1332 found
 * exactly that, a listed mutation that left every case green. So each trim is
 * held by what it IS, which no font changes:
 *
 * - the control sentence 8 px under *Trainer*, the ERG line 8 px under it,
 *   the form 8 px under the ERG line;
 * - the range sentence at `--oyl-font-size-sm`, close-set, and its ink at
 *   WCAG AA for text against what is painted behind it, light and dark;
 * - the chooser's heading straight on top of the switch's row, the headline
 *   straight under it, and the list 8 px under the headline;
 * - the headline at the size of the sentences under the list.
 *
 * ## The controls
 *
 * `trainerCardUntrimmed(which)` puts ONE trim back on the live elements, and
 * the first *Ride* must come down by what that trim is worth; with no
 * argument it puts all of them back, and the first *Ride* must fall under the
 * floor at {@link TABLET_IN_THE_SHELL}. A trim that a later change removes
 * from `theme.css` fails twice: its own number, and a control that then moves
 * nothing.
 */
test.describe(`#1329 — the trainer card, trimmed — ${TABLET_IN_THE_SHELL.name}`, () => {
  const viewport = TABLET_IN_THE_SHELL;
  const firstRide = (seen: RideViewMeasurement): number =>
    foldMargin(
      seen.controls.find((each) => each.group === 'trainer' && each.name === STARTS_A_WORKOUT)?.box
        .bottom ?? Infinity,
      viewport,
    );

  test('its three gaps are 8 px, the range sentence is small and close-set, and the headline is the body size', async ({
    page,
  }, testInfo) => {
    await open(page, viewport, REPLANS_AVAILABLE);
    const seen = await measure(page);
    const card = seen.trainerCard;
    const hint = card?.rangeHint;
    if (card?.ergLine === undefined || card.form === undefined || hint === undefined) {
      throw new Error('no trainer card with an ERG form and its range sentence on the page');
    }
    const headline = seen.replanDisclosure?.headline;
    if (
      card.chooserHeading === undefined ||
      card.switchRow === undefined ||
      card.chooserList === undefined ||
      headline === undefined
    ) {
      throw new Error('no chooser heading, re-plan switch, headline and list on the page');
    }
    const gaps = {
      underHeading: card.controlSentence.top - card.heading.bottom,
      underControlSentence: card.ergLine.top - card.controlSentence.bottom,
      underErgLine: card.form.top - card.ergLine.bottom,
      headingToSwitch: card.switchRow.top - card.chooserHeading.bottom,
      switchToHeadline: headline.top - card.switchRow.bottom,
      headlineToList: card.chooserList.top - headline.bottom,
    };
    const lineHeight = hint.box.height / hint.lines;
    const note =
      `Trainer → control sentence ${gaps.underHeading.toFixed(1)} px → ERG line ` +
      `${gaps.underControlSentence.toFixed(1)} px → form ${gaps.underErgLine.toFixed(1)} px; the range ` +
      `sentence ${hint.fontPixels.toFixed(1)} px on ${String(hint.lines)} lines of ` +
      `${lineHeight.toFixed(1)} px (${hint.box.height.toFixed(1)} px tall); Ride a workout → the switch's row ` +
      `${gaps.headingToSwitch.toFixed(1)} px → the headline ${gaps.switchToHeadline.toFixed(1)} px → ` +
      `the list ${gaps.headlineToList.toFixed(1)} px; the headline ` +
      `${(seen.replanDisclosure?.headlineFontPixels ?? 0).toFixed(1)} px, ` +
      `${headline.height.toFixed(1)} px tall; the first Ride ` +
      `${firstRide(seen).toFixed(1)} px above the fold`;
    testInfo.annotations.push({ type: '#1329 the trainer card', description: note });
    console.log(`#1329 — the trainer card — ${viewport.name} — ${note}`);

    expect(hint.text).toMatch(/^This trainer accepts /);
    expect(Math.abs(gaps.underHeading - TRIMMED_GAP_PIXELS), note).toBeLessThanOrEqual(
      SUBPIXEL_TOLERANCE,
    );
    expect(Math.abs(gaps.underControlSentence - TRIMMED_GAP_PIXELS), note).toBeLessThanOrEqual(
      SUBPIXEL_TOLERANCE,
    );
    expect(Math.abs(gaps.underErgLine - TRIMMED_GAP_PIXELS), note).toBeLessThanOrEqual(
      SUBPIXEL_TOLERANCE,
    );
    expect(Math.abs(gaps.headingToSwitch), note).toBeLessThanOrEqual(SUBPIXEL_TOLERANCE);
    // The chooser's own spacing (#1329's first pass): the headline straight
    // under the switch's row, and the list 8 px under the headline.
    expect(Math.abs(gaps.switchToHeadline), note).toBeLessThanOrEqual(SUBPIXEL_TOLERANCE);
    expect(Math.abs(gaps.headlineToList - TRIMMED_GAP_PIXELS), note).toBeLessThanOrEqual(
      SUBPIXEL_TOLERANCE,
    );
    // The small size is the token's, a step under the body and no smaller.
    expect(hint.fontPixels, note).toBeCloseTo(SMALL_SIZE_REM * hint.rootFontPixels, 1);
    expect(lineHeight, note).toBeCloseTo(CLOSE_SET * hint.fontPixels, 0);
    // The headline is what the eight sentences under the list are: the body.
    expect(seen.replanDisclosure?.headlineFontPixels, note).toBe(hint.rootFontPixels);
    expect(seen.replanDisclosure?.headlineFontPixels, note).toBe(
      seen.replanDisclosure?.restFontPixels,
    );
    // Nothing in the card lies over anything else in it.
    expect(card.form.bottom).toBeLessThanOrEqual(card.chooserHeading.top + SUBPIXEL_TOLERANCE);
    expect(hint.box.bottom).toBeLessThanOrEqual(card.form.bottom + SUBPIXEL_TOLERANCE);
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`the small range sentence meets AA for text against its background — ${scheme}`, async ({
      page,
    }, testInfo) => {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, viewport, REPLANS_AVAILABLE);
      const hint = (await measure(page)).trainerCard?.rangeHint;
      if (hint === undefined) throw new Error('no range sentence on the page');
      const ratio = contrastRatio(hexOf(hint.colour), hexOf(hint.background));
      const note = `${hint.colour} on ${hint.background}, ${ratio.toFixed(2)}:1 at ${hint.fontPixels.toFixed(1)} px — ${scheme}`;
      testInfo.annotations.push({ type: '#1329 the range sentence', description: note });
      console.log(`#1329 — the range sentence — ${note}`);
      // The apparatus: the two schemes are two palettes, and what is painted
      // behind the sentence is the trainer group's own background in each.
      expect(hint.background).toBe(scheme === 'dark' ? 'rgb(16, 18, 21)' : 'rgb(255, 255, 255)');
      expect(ratio, note).toBeGreaterThanOrEqual(AA_TEXT);
    });
  }

  /** What each trim is worth to the first *Ride*, at least, on any fonts. */
  const TRIMS = [
    // 12 px over the control sentence, 4 px under it, 8 px under the ERG line.
    { which: 'gaps', atLeast: 24 - SUBPIXEL_TOLERANCE },
    // Three lines of 24.8 px to two of 16.6 px on both measured font sets;
    // three of 16.6 px, were it ever three, is still 24.5 px.
    { which: 'hint', atLeast: 24 },
    { which: 'chooser-heading', atLeast: 8 - SUBPIXEL_TOLERANCE },
    // 4 px a line: two lines on a Mac's fonts, three on the CI runner's.
    { which: 'headline', atLeast: 8 - SUBPIXEL_TOLERANCE },
  ] as const;

  for (const { which, atLeast } of TRIMS) {
    test(`the control — the ${which} trim put back alone lowers the first Ride`, async ({
      page,
    }, testInfo) => {
      await open(page, viewport, REPLANS_AVAILABLE);
      const trimmed = firstRide(await measure(page));
      await page.evaluate((trim) => {
        window.__oylRideView?.trainerCardUntrimmed(trim);
      }, which);
      const untrimmed = firstRide(await measure(page));
      const note = `the first Ride ${trimmed.toFixed(1)} px above the fold → ${untrimmed.toFixed(1)} px with the ${which} trim put back`;
      testInfo.annotations.push({ type: '#1329 trim control', description: note });
      console.log(`#1329 — the control — ${which} — ${note}`);
      expect(trimmed - untrimmed, note).toBeGreaterThanOrEqual(atLeast);
    });
  }

  test('the control — the card untrimmed puts the first Ride under the floor', async ({
    page,
  }, testInfo) => {
    await open(page, viewport, REPLANS_AVAILABLE);
    const trimmed = firstRide(await measure(page));
    await page.evaluate(() => {
      window.__oylRideView?.trainerCardUntrimmed();
    });
    const untrimmed = firstRide(await measure(page));
    const note = `the first Ride ${trimmed.toFixed(1)} px above the fold → ${untrimmed.toFixed(1)} px with the trainer card untrimmed`;
    testInfo.annotations.push({ type: '#1329 trim control', description: note });
    console.log(`#1329 — the control — untrimmed — ${note}`);
    expect(viewport.height - insetsOf(viewport).bottom).toBe(768);
    expect(trimmed, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
    expect(untrimmed, note).toBeLessThan(FOLD_MARGIN_PIXELS);
  });
});

/**
 * #1329 (the review of #1332): **the saved workouts could not be read, with
 * the list still on the page.** `WorkoutPanel` then says so in a warning
 * between the re-plan switch and the list, where on `main` it was between the
 * heading and the list. `?workouts=fault` is that state.
 *
 * Held at {@link TABLET_IN_THE_SHELL}: the switch, its headline and the
 * warning are on the screen with no scrolling, in that order, none over
 * another, and the list starts under the warning.
 *
 * ⚠️ **The first *Ride* is NOT held to the floor here, and it does not clear
 * it.** The warning is 106 px tall on a Mac's fonts with a paragraph's margin
 * under it, and it pushes the first *Ride* below the fold. What is held is
 * that the page scrolls far enough to reach it, and the margin is published.
 * A rider in this state has just been told their workouts could not be read;
 * the control that starts one is a scroll away, and the trainer's own
 * controls above it are where they were.
 */
test(`#1329 — saved workouts could not be read — the switch, its headline and the warning are on the screen — ${TABLET_IN_THE_SHELL.name}`, async ({
  page,
}, testInfo) => {
  const viewport = TABLET_IN_THE_SHELL;
  await open(page, viewport, `${REPLANS_AVAILABLE}&workouts=fault`);
  const seen = await measure(page);
  expect(seen.scrollY).toBe(0);
  const trainer = seen.controls.filter((each) => each.group === 'trainer');
  const theSwitch = trainer.find((each) => each.name === REPLAN_SWITCH);
  const starts = trainer.find((each) => each.name === STARTS_A_WORKOUT);
  const headline = seen.replanDisclosure?.headline;
  const warning = seen.loadFaultLine;
  if (
    theSwitch === undefined ||
    starts === undefined ||
    headline === undefined ||
    warning === undefined
  ) {
    throw new Error('no re-plan switch, headline, warning or Ride control on the page');
  }
  expect(warning.text).toContain(
    'Your saved workouts could not be read on this device. You can still ride without one.',
  );
  const switchMargin = foldMargin(theSwitch.box.bottom, viewport);
  const headlineMargin = foldMargin(headline.bottom, viewport);
  const warningMargin = foldMargin(warning.box.bottom, viewport);
  const startsMargin = foldMargin(starts.box.bottom, viewport);
  const note =
    `the switch ${switchMargin.toFixed(1)} px above the fold, its headline ` +
    `${headlineMargin.toFixed(1)} px, the warning (${warning.box.height.toFixed(0)} px tall) ` +
    `${warningMargin.toFixed(1)} px; the first Ride ${startsMargin.toFixed(1)} px ` +
    `(${startsMargin >= 0 ? 'on the screen' : 'BELOW the fold, a scroll away'}); the page scrolls ` +
    `${seen.pageOverflow.toFixed(0)} px`;
  testInfo.annotations.push({ type: '#1329 the load fault', description: note });
  console.log(`#1329 — saved workouts could not be read — ${viewport.name} — ${note}`);

  expect(onScreen(theSwitch, viewport), describeControl(theSwitch)).toBe(true);
  expect(switchMargin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
  expect(headlineMargin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
  // The warning is whole on the screen and nothing is drawn over it.
  expect(warning.onTop, note).toBe(true);
  expect(warning.box.top).toBeGreaterThanOrEqual(insetsOf(viewport).top);
  expect(warningMargin, note).toBeGreaterThanOrEqual(0);
  // In order, and none over another: switch, headline, warning, list.
  expect(theSwitch.box.bottom).toBeLessThanOrEqual(headline.top + SUBPIXEL_TOLERANCE);
  expect(headline.bottom).toBeLessThanOrEqual(warning.box.top + SUBPIXEL_TOLERANCE);
  expect(warning.box.bottom).toBeLessThanOrEqual(starts.box.top + SUBPIXEL_TOLERANCE);
  // The first Ride is reachable: the page scrolls at least as far as it lies
  // under the fold. It is not held to the floor in this state (see above).
  expect(seen.pageOverflow, note).toBeGreaterThanOrEqual(-startsMargin);
  // Every other ride control is on the screen: the warning moved none of them.
  // #3616: the workout row's *Start later in it* is under its *Ride*, so it is
  // a scroll away with it, for the same reason.
  const during = seen.controls.filter(
    (each) =>
      each.group !== 'sensors' && !each.name.startsWith('Ride ') && each.name !== STARTS_LATER,
  );
  expect(during.filter((each) => !onScreen(each, viewport)).map(describeControl)).toEqual([]);
});

/**
 * #740 (#655's review, N1): a HAND-SET target the stall rescue has eased, with
 * the rider's next *Set* held. #655 put a *Held* line between the *Eased*
 * notice and the ERG form, which pushes *End ERG* — the control the Eased
 * sentence itself names — down, and no fixture rendered a manual rescue:
 * `?workout=eased` is a workout's, where the form is absent. `?erg=held` is,
 * and *End ERG* is held to the floor at every tablet, its margin published.
 */
for (const viewport of EASED_VIEWPORTS) {
  test(`#740 — a manual rescue with a Set held — End ERG clears the fold — ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    await open(page, viewport, '?erg=held');
    const seen = await measure(page);
    expect(seen.scrollY).toBe(0);
    // The apparatus: both notices this state is about are on the page.
    expect(seen.notices.map((each) => each.label)).toEqual(
      expect.arrayContaining(['Eased:', 'Held:']),
    );
    const end = seen.controls.find((each) => each.group === 'trainer' && each.name === 'End ERG');
    expect(end, 'no End ERG on the page').toBeDefined();
    const held = seen.notices.find((each) => each.label === 'Held:');
    const margin = foldMargin(end?.box.bottom ?? Infinity, viewport);
    const note =
      `End ERG ${margin.toFixed(1)} px above the fold; the Held line ` +
      `${held?.box.height.toFixed(0) ?? '?'} px tall — at ` +
      `${String(viewport.width)}×${String(viewport.height)}`;
    testInfo.annotations.push({ type: '#740 End ERG', description: note });
    console.log(`#740 — End ERG — ${viewport.name} — ${note}`);
    expect(end?.onTop, 'End ERG is covered').toBe(true);
    expect(margin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
  });
}

test(`#740 — the control — the Held line above the form puts End ERG under the floor — ${TABLET_IN_THE_SHELL.name}`, async ({
  page,
}, testInfo) => {
  const viewport = TABLET_IN_THE_SHELL;
  await open(page, viewport, '?erg=held');
  const endMargin = (seen: RideViewMeasurement): number =>
    foldMargin(
      seen.controls.find((each) => each.group === 'trainer' && each.name === 'End ERG')?.box
        .bottom ?? -Infinity,
      viewport,
    );
  const fixed = endMargin(await measure(page));
  await page.evaluate(() => {
    window.__oylRideView?.heldAboveTheForm();
  });
  const reverted = endMargin(await measure(page));
  const note = `End ERG ${fixed.toFixed(1)} px → ${reverted.toFixed(1)} px with the Held line above the form`;
  testInfo.annotations.push({ type: '#740 control', description: note });
  console.log(`#740 — the control — ${note}`);
  expect(fixed, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
  expect(reverted, note).toBeLessThan(FOLD_MARGIN_PIXELS);
});

/**
 * What the tightening takes off each ROW of cards: the padding at the small
 * step rather than the medium one, top and bottom (2 × 8 px). Per row since
 * #1012 — on the landscape tablet the four readings are one row now, where
 * this was "two rows and the gap", 30 px.
 */
const CARDS_TIGHTEN_PER_ROW_PIXELS = 16;

test.describe(`#692 — the metric cards — ${TABLET_IN_THE_SHELL.name}`, () => {
  /**
   * The cost #692 moved, and the rule that pays some of it back: with a
   * notice standing in the Live group the cards are what move down, so they
   * tighten (`theme.css` §"#692: while a notice stands"). Held as the cards'
   * height against the same screen with no notice, because where they END
   * depends on the fonts and is published above rather than bounded.
   */
  test('tighten while a notice stands in the Live group, and not for one beside the heading', async ({
    page,
  }, testInfo) => {
    const viewport = TABLET_IN_THE_SHELL;
    let rows = 0;
    const heightWith = async (query: string): Promise<number> => {
      await open(page, viewport, query);
      const seen = await measure(page);
      rows = Math.max(rows, seen.metricRows);
      return seen.metrics?.height ?? 0;
    };
    const none = await heightWith('');
    const standing = await heightWith('?notification=refused');
    const beside = await heightWith(KEEP_ALIVE_FAILED);
    const note = `the metric cards ${none.toFixed(1)} px tall with no notice, ${standing.toFixed(1)} px with No notification, ${beside.toFixed(1)} px with Keep the screen on`;
    testInfo.annotations.push({ type: '#692 metric cards', description: note });
    console.log(`#692 — the metric cards — ${note}`);

    expect(none, note).toBeGreaterThan(0);
    expect(rows, note).toBeGreaterThan(0);
    expect(none - standing, note).toBeGreaterThanOrEqual(
      rows * CARDS_TIGHTEN_PER_ROW_PIXELS - SUBPIXEL_TOLERANCE,
    );
    expect(beside, note).toBeCloseTo(none, 0);
  });
});

test.describe(`#692 — ${TABLET_UPRIGHT_IN_THE_SHELL.name}`, () => {
  test('the trainer is BESIDE the live group upright, as it is in landscape', async ({ page }) => {
    const viewport = TABLET_UPRIGHT_IN_THE_SHELL;
    await open(page, viewport);
    const { groups } = await measure(page);

    expect(groups.trainer?.top).toBeCloseTo(groups.live?.top ?? -1, 0);
    expect(groups.trainer?.left ?? 0).toBeGreaterThanOrEqual(groups.live?.right ?? Infinity);
  });
});

/**
 * #740 (#692's review): the NARROWEST two-column Ride screen — 768 px, the
 * `48rem` of `(min-width: 48rem) and (min-height: 60rem)`, which a 768×1024
 * tablet held upright is — measured rather than probed. With every standing
 * notice at once: the trainer beside the live group, no sideways scroll, and
 * every control inside the viewport. The control is one pixel narrower, where
 * the same page must be ONE column — so a green run says the two columns were
 * the breakpoint's doing, at its edge.
 */
for (const width of [768, 767] as const) {
  test(`#740 — ${String(width)}×1024 upright is ${width === 768 ? 'two columns, the narrowest there is' : 'one column (the control)'}`, async ({
    page,
  }) => {
    const viewport = { name: `${String(width)}×1024 upright`, width, height: 1024 };
    await open(page, viewport, EVERY_NOTICE.query);
    const seen = await measure(page);
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    const { live, trainer } = seen.groups;
    const beside = (trainer?.left ?? 0) >= (live?.right ?? Infinity);
    console.log(
      `#740 — ${String(width)}×1024 — live ${live?.width.toFixed(0) ?? '?'} px, trainer ${trainer?.width.toFixed(0) ?? '?'} px, ${beside ? 'beside' : 'under'}`,
    );
    if (width === 767) {
      expect(beside, 'one pixel under the breakpoint is still two columns').toBe(false);
      return;
    }
    expect(beside, 'the trainer is not beside the live group').toBe(true);
    expect(trainer?.top).toBeCloseTo(live?.top ?? -1, 0);
    expect(sideways, 'the page scrolls sideways').toBeLessThanOrEqual(0);
    expect(
      seen.controls
        .filter((each) => each.box.left < 0 || each.box.right > width)
        .map((each) => each.name),
    ).toEqual([]);
  });
}

/**
 * #669 — the workout chooser on the tablet held upright, inside the shell.
 *
 * ⚠️ **Nothing asserted this before #669, and it was already under the floor.**
 * Upright the screen was one column then, the trainer group under the live
 * one, and the workout's *Ride* the last ride control in it. ⚠️ Since #692 it
 * is two columns and *Ride* ends about 525 px clear; the case still holds the
 * floor and its control still moves *Ride*, and §"#692" is where the margin a
 * notice costs is held now. The #647 block
 * above held only *Pause* / *Stop* there and published this margin: on the CI
 * runner it read **38.9 px** on `main` before #669 and **29.3 px** with #669's
 * 48 px controls — under {@link FOLD_MARGIN_PIXELS} both times; on a Mac 63.7
 * and 54.1, one wrapped line of text apart. What #669 did about it is
 * `theme.css` §`.oyl-ride__group--trainer form.oyl-trainer__form > p`: the ERG
 * form's own sentence sits the row's 8 px under its controls instead of a
 * paragraph's margins either side of it, which a flex container does not
 * collapse.
 *
 * The control puts those margins back and requires *Ride* to move down by at
 * least {@link CHOOSER_FIX_PIXELS}. It does not require the reverted page to
 * be under the floor, because on a Mac's fonts it is not — that is the
 * one-line difference above — and a control that is red on one machine only is
 * a control of the fonts.
 */
const CHOOSER_FIX_PIXELS = 24;

test.describe(`#669 — the workout chooser — ${TABLET_UPRIGHT_IN_THE_SHELL.name}`, () => {
  const viewport = TABLET_UPRIGHT_IN_THE_SHELL;

  async function rideMargin(page: Page): Promise<number> {
    const seen = await measure(page);
    const ride = seen.controls.find((each) => each.name === STARTS_A_WORKOUT);
    expect(ride, 'the chooser rendered no Ride control').toBeDefined();
    expect(ride?.box.height ?? 0).toBeGreaterThanOrEqual(
      RIDE_TIME_TARGET_PIXELS - SUBPIXEL_TOLERANCE,
    );
    return foldMargin(ride?.box.bottom ?? Infinity, viewport);
  }

  test('its Ride clears the fold by a margin, and says by how much', async ({ page }, testInfo) => {
    await open(page, viewport);
    const seen = await measure(page);
    expect(seen.scrollY).toBe(0);
    const during = seen.controls.filter((each) => each.group !== 'sensors');
    expect(during.filter((each) => !onScreen(each, viewport)).map(describeControl)).toEqual([]);
    // The apparatus: the workout's row is the lowest ride control upright, so
    // this is the screen's own fold margin and not a margin over a control
    // higher up. #3616: its lowest control is *Start later in it*, under
    // *Ride*, and it is held to the same floor.
    const lowest = during.reduce((low, each) => (each.box.bottom > low.box.bottom ? each : low));
    expect(lowest.name).toBe(STARTS_LATER);
    expect(foldMargin(lowest.box.bottom, viewport), describeControl(lowest)).toBeGreaterThanOrEqual(
      FOLD_MARGIN_PIXELS,
    );

    const margin = await rideMargin(page);
    const note = `${margin.toFixed(1)} px under ${describeControl(lowest)} at ${String(viewport.width)}×${String(viewport.height)}`;
    testInfo.annotations.push({
      type: '#669 workout chooser, margin to the fold',
      description: note,
    });
    console.log(`#669 workout chooser, margin to the fold — ${note}`);
    expect(margin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
  });

  test('the control — with the ERG sentence spaced as before #669, Ride is lower', async ({
    page,
  }, testInfo) => {
    await open(page, viewport);
    const fixed = await rideMargin(page);
    await page.addStyleTag({
      content:
        '.oyl-ride__group--trainer form.oyl-trainer__form > p { margin: 1rem 0 !important; }',
    });
    const reverted = await rideMargin(page);
    // Published against the floor and never asserted under it (#710's
    // review): as reverted it read 54.1 on a Mac and 29.3 on the CI runner,
    // a whole wrapped line apart, so which side of the floor it lands on is
    // the fonts' and not this control's.
    const note =
      `Ride ${fixed.toFixed(1)} px → ${reverted.toFixed(1)} px; as before #669 it is ` +
      `${reverted >= FOLD_MARGIN_PIXELS ? 'clear of' : 'under'} the ${String(FOLD_MARGIN_PIXELS)} px floor`;
    testInfo.annotations.push({
      type: 'control, ERG sentence spaced as before',
      description: note,
    });
    console.log(`#669 workout chooser, as before — ${note}`);
    expect(fixed - reverted, note).toBeGreaterThanOrEqual(CHOOSER_FIX_PIXELS);
  });
});

/**
 * #1012 — the readings, and the one sensor banner (epic #935 Phase 2).
 *
 * The live numbers are `design/Reading.tsx` at the metric size: two to a row
 * on a phone and all four in a row on the landscape tablet, where the Live
 * group takes two of three columns. What can go wrong is #259's failure on a
 * new screen — a number at 61 px in a card too narrow for it spilling onto
 * the one beside it — so every card is read for spill at every phone and
 * tablet, with every reading at the widest it can be (`?readings=widest`,
 * 1888 W) and the readings forced four to a row as the control.
 */
const READING_VIEWPORTS: readonly Viewport[] = [
  { name: 'the narrowest phone — 320×568', width: 320, height: 568 },
  { name: 'a phone — 360×800', width: 360, height: 800 },
  { name: 'a phone — 390×844', width: 390, height: 844 },
  { name: 'a phone — 412×915', width: 412, height: 915 },
  TABLET_UPRIGHT_IN_THE_SHELL,
  SMALL_TABLET_IN_THE_SHELL,
  TABLET_IN_THE_SHELL,
];

/** How many readings to a row each viewport is meant to show. */
function readingsPerRow(viewport: Viewport): number {
  if (viewport === TABLET_IN_THE_SHELL) return 4;
  if (viewport.width <= 320) return 1;
  return 2;
}

for (const viewport of READING_VIEWPORTS) {
  test(`#1012 — every reading fits its card, ${String(readingsPerRow(viewport))} to a row — ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    await open(page, viewport, '?readings=widest');
    const seen = await measure(page);
    const note = seen.readings
      .map(
        (each) =>
          `${each.label} ${each.reading.width.toFixed(0)} px in ${each.card.width.toFixed(0)} px`,
      )
      .join('; ');
    testInfo.annotations.push({ type: '#1012 readings', description: note });
    console.log(`#1012 — readings — ${viewport.name} — ${note}`);

    expect(seen.readings, 'the fixture shows four readings').toHaveLength(4);
    expect(seen.metricRows, note).toBe(4 / readingsPerRow(viewport));
    for (const each of seen.readings) {
      expect(each.spill, `${each.label} spills out of its card — ${note}`).toBeLessThanOrEqual(0);
      // Inside the card's padding, not only its border: a number running
      // into the padding is a number touching the next card's edge.
      expect(each.reading.right, `${each.label} — ${note}`).toBeLessThanOrEqual(
        each.contentRight + SUBPIXEL_TOLERANCE,
      );
    }
  });
}

test('#1012 — the control — four readings to a row on a phone spill out of their cards', async ({
  page,
}) => {
  await open(page, { name: 'a phone — 390×844', width: 390, height: 844 }, '?readings=widest');
  const before = await measure(page);
  await page.evaluate(() => {
    window.__oylRideView?.crammedReadings();
  });
  const after = await measure(page);
  expect(before.readings.filter((each) => each.spill > 0)).toEqual([]);
  // The apparatus: the control did lay them out four to a row.
  expect(after.metricRows).toBe(1);
  expect(after.readings.filter((each) => each.spill > 0).length).toBeGreaterThan(0);
});

for (const viewport of [
  { name: 'a phone — 390×844', width: 390, height: 844 },
  TABLET_IN_THE_SHELL,
  TABLET_UPRIGHT_IN_THE_SHELL,
] as const) {
  test(`#1012 — nothing paired: ONE banner and one Pair a trainer or a sensor, on the screen — ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    await open(page, viewport, '?sensors=none');
    const seen = await measure(page);
    const banner = seen.sensorBanner;
    expect(banner, 'no sensor banner').toBeDefined();
    expect(seen.readings, 'the four tiles are still there').toEqual([]);
    expect(banner?.links).toBe(1);
    // #1021: named for what it pairs (WCAG 2.4.4).
    // #1442: and the screen's one way to Devices, so it names the trainer too.
    expect(banner?.link.name).toBe('Pair a trainer or a sensor');
    expect(banner?.link.onTop, 'Pair is covered').toBe(true);
    expect(banner?.link.box.height ?? 0).toBeGreaterThanOrEqual(44 - SUBPIXEL_TOLERANCE);
    // After every ride control in its column (#692): it stands where the
    // readings would.
    const live = seen.controls.filter((each) => each.group === 'live');
    expect(banner?.box.top ?? -Infinity).toBeGreaterThanOrEqual(lowestOf(live).box.bottom);
    const margin = foldMargin(banner?.link.box.bottom ?? Infinity, viewport);
    const note = `Pair ${margin.toFixed(1)} px above the fold`;
    testInfo.annotations.push({ type: '#1012 banner', description: note });
    console.log(`#1012 — banner — ${viewport.name} — ${note}`);
    expect(margin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
  });
}

/**
 * #1029 — the screen with nothing paired, on the owner's tablet in landscape
 * (seen on 2026-10-03): the readings and the status fill the width, and the
 * lower half is used.
 *
 * Three claims, each read off the engine's layout:
 *
 *   - the Trainer group's card runs at least to the bottom of the Live group,
 *     where it was one status line alone at the top of its column — and its
 *     control, the card's stretch taken off through a style tag, must leave
 *     it a long way short;
 *   - elapsed and moving time are readings at the live readings' metric size
 *     on the landscape tablet, and `xxl` on a phone, inside their own boxes;
 *   - before a ride, the other ways to ride START on the first screen, under
 *     the Live group, so the empty lower half is no longer empty.
 */
interface NothingPaired {
  readonly live: Box1029;
  readonly trainerCard: Box1029 | undefined;
  readonly other: Box1029 | undefined;
  readonly clock: readonly {
    readonly fontSize: number;
    readonly right: number;
    readonly within: number;
  }[];
  readonly metricFontSize: number;
  readonly xxlFontSize: number;
}

interface Box1029 {
  readonly top: number;
  readonly bottom: number;
}

async function nothingPaired(page: Page): Promise<NothingPaired> {
  return page.evaluate(() => {
    const box = (element: Element | null): { top: number; bottom: number } | undefined => {
      if (element === null) return undefined;
      const rect = element.getBoundingClientRect();
      return { top: rect.top, bottom: rect.bottom };
    };
    const live = box(document.querySelector('.oyl-ride__group--live'));
    if (live === undefined) throw new Error('the Ride screen rendered no Live group');
    const root = getComputedStyle(document.documentElement);
    const rem = Number.parseFloat(root.fontSize);
    const token = (name: string): number => Number.parseFloat(root.getPropertyValue(name)) * rem;
    return {
      live,
      trainerCard: box(document.querySelector('.oyl-ride__group--trainer > .oyl-trainer-card')),
      other: box(document.querySelector('.oyl-ride__group--other')),
      clock: [
        ...document.querySelectorAll(
          // #2072: the small-type terms — the time of day and the seconds
          // recorded — are not readings.
          '.oyl-ride__clock .oyl-ride__time:not(.oyl-ride__time--small)',
        ),
      ].map((pair) => {
        const value = pair.querySelector('.oyl-reading__value');
        if (value === null) throw new Error('a clock term has no reading');
        return {
          fontSize: Number.parseFloat(getComputedStyle(value).fontSize),
          right: value.getBoundingClientRect().right,
          within: pair.getBoundingClientRect().right,
        };
      }),
      metricFontSize: token('--oyl-font-size-metric'),
      xxlFontSize: token('--oyl-font-size-xxl'),
    };
  });
}

for (const viewport of [TABLET_IN_THE_SHELL, SMALL_TABLET_IN_THE_SHELL] as const) {
  test(`#1029 — nothing paired: the trainer card is the Live group's height, and other rides start on the first screen — ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    await open(page, viewport, '?sensors=none&ride=idle');
    const seen = await nothingPaired(page);
    const card = seen.trainerCard;
    const other = seen.other;
    expect(card, 'no trainer card').toBeDefined();
    expect(other, 'no other ways to ride').toBeDefined();
    const short = seen.live.bottom - (card?.bottom ?? -Infinity);
    const otherMargin = foldMargin(other?.top ?? Infinity, viewport);
    const note = `card ends ${(-short).toFixed(1)} px past the Live group; other rides start ${otherMargin.toFixed(1)} px above the fold`;
    testInfo.annotations.push({ type: '#1029 nothing paired', description: note });
    console.log(`#1029 — nothing paired — ${viewport.name} — ${note}`);

    expect(short, note).toBeLessThanOrEqual(SUBPIXEL_TOLERANCE);
    expect(other?.top ?? -Infinity, note).toBeGreaterThanOrEqual(seen.live.bottom);
    expect(otherMargin, note).toBeGreaterThan(0);

    // The control: the card without its stretch is one tile at the top of
    // its column, a long way short of the Live group — the defect.
    await page.addStyleTag({
      content: '.oyl-ride__group--trainer > .oyl-trainer-card { flex: none !important; }',
    });
    const unstretched = await nothingPaired(page);
    const shortUnstretched = seen.live.bottom - (unstretched.trainerCard?.bottom ?? Infinity);
    console.log(
      `#1029 — control — ${viewport.name} — unstretched, the card ends ${shortUnstretched.toFixed(1)} px short of the Live group`,
    );
    // Fails the assertion above, by more than layout rounding.
    expect(shortUnstretched).toBeGreaterThan(10 * SUBPIXEL_TOLERANCE);
  });
}

for (const [viewport, size] of [
  [TABLET_IN_THE_SHELL, 'metric'],
  [SMALL_TABLET_IN_THE_SHELL, 'xxl'],
  [{ name: 'a phone — 360×800', width: 360, height: 800 }, 'xxl'],
] as const) {
  test(`#1029 — elapsed and moving time are readings at the ${size} size, inside their boxes — ${viewport.name}`, async ({
    page,
  }) => {
    // A ride an hour in, so the widest time a ride usually shows is measured.
    await open(page, viewport);
    const seen = await nothingPaired(page);
    expect(seen.clock).toHaveLength(2);
    const expected = size === 'metric' ? seen.metricFontSize : seen.xxlFontSize;
    for (const each of seen.clock) {
      expect(each.fontSize).toBeCloseTo(expected, 1);
      expect(each.right).toBeLessThanOrEqual(each.within + SUBPIXEL_TOLERANCE);
    }
  });
}

/**
 * #1042 — the result card after a ride is saved, at its fullest
 * (`rideview.html?ride=saved`: hours of elapsed time, four-digit power, a
 * heart rate and the longest game outcome sentence).
 *
 * It stands only on a STOPPED ride, so there is no ride control for it to
 * cover; what is held is that the rider can reach *Done*, the ride's page,
 * *Send to Strava* (#5064) and *Start a new ride* with no scrolling, each {@link FOLD_MARGIN_PIXELS} clear
 * of the fold, and that no fact spills out of its track. The margins are
 * published at every tablet.
 *
 * #5287: and the same of an open-world ride's card, which has no game outcome
 * and, for a rider with no privacy zone, the line about the whole ride.
 */
const SAVED_CARD_VIEWPORTS: readonly Viewport[] = [...TABLETS, TABLET_UPRIGHT_IN_THE_SHELL];

for (const [viewport, track] of SAVED_CARD_VIEWPORTS.flatMap((each) => [
  [each, ''] as const,
  [each, '&track=open-world'] as const,
])) {
  test.describe(`#1042 — the result card${track} — ${viewport.name}`, () => {
    test('Done, the ride’s page and Start a new ride clear the fold, and no fact spills', async ({
      page,
    }, testInfo) => {
      await open(page, viewport, `?ride=saved${track}`);
      await expect(page.locator('.oyl-result .oyl-send-ride__whole')).toHaveCount(
        track === '' ? 0 : 1,
      );
      const seen = await measure(page);
      const card = seen.resultCard;
      expect(card, 'the result card did not render').toBeDefined();
      // No ride control on a stopped ride: there is nothing for it to cover.
      const rideControls = seen.controls.filter(
        (each) => each.group === 'live' && ['Pause', 'Stop', 'Resume'].includes(each.name),
      );
      expect(rideControls).toEqual([]);
      const named = (name: string): RideViewControl => {
        const found = seen.controls.find((each) => each.group === 'live' && each.name === name);
        expect(found, `no ${name} in the live group`).toBeDefined();
        return found!;
      };
      const done = named('Done');
      const send = named('Send to Strava');
      const another = named('Start a new ride');
      const margins = {
        send: foldMargin(send.box.bottom, viewport),
        done: foldMargin(done.box.bottom, viewport),
        link: foldMargin(card!.link.box.bottom, viewport),
        another: foldMargin(another.box.bottom, viewport),
        card: foldMargin(card!.box.bottom, viewport),
      };
      const note =
        `Done ${margins.done.toFixed(1)} px, ${card!.link.name} ${margins.link.toFixed(1)} px, ` +
        `Send to Strava ${margins.send.toFixed(1)} px, ` +
        `Start a new ride ${margins.another.toFixed(1)} px, the card ${margins.card.toFixed(1)} px ` +
        `above the fold; spill ${String(card!.spill)} px`;
      testInfo.annotations.push({ type: '#1042', description: note });
      console.log(`#1042 — ${viewport.name} — ${note}`);
      expect(seen.scrollY).toBe(0);
      for (const control of [done, send, another]) {
        expect(onScreen(control, viewport), describeControl(control)).toBe(true);
      }
      expect(card!.link.onTop, note).toBe(true);
      expect(margins.send, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
      expect(send.box.height).toBeGreaterThanOrEqual(44);
      expect(margins.done, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
      expect(margins.link, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
      expect(margins.another, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
      expect(card!.spill, note).toBe(0);
      // 44 px targets, the button's own and the link drawn as one.
      expect(done.box.height).toBeGreaterThanOrEqual(44);
      expect(card!.link.box.height).toBeGreaterThanOrEqual(44);
    });
  });
}

/**
 * #5064 — what *Send to Strava* says is on the screen, above the navigation
 * bar, on the phone where the button's row ends at the screen's edge. This
 * page's port has no ride to read, so what it says is that nothing was saved:
 * the case in which no page opens to show a rider that the press was heard.
 */
test('#5064 — a file that was not saved is said where the rider can see it — a phone — 390×844', async ({
  page,
}) => {
  await open(page, { name: 'a phone — 390×844', width: 390, height: 844 }, '?ride=saved');
  const button = page.getByRole('button', { name: 'Send to Strava' });
  const message = page.locator('.oyl-send-ride__said');
  // Drawn just above the bar, so that the line under it starts out of sight.
  await button.evaluate((node) => {
    node.scrollIntoView({ block: 'end' });
  });
  await button.click();
  await expect(message).toContainText('The file was not saved');
  const bar = await page.locator('.oyl-nav').boundingBox();
  const box = await message.boundingBox();
  expect(bar, 'no navigation bar').not.toBeNull();
  expect(box!.y).toBeGreaterThan(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(bar!.y + 1);
});

/**
 * #5287 — before the press, a rider with no privacy zone reads under the card's
 * buttons that the whole ride goes into the file. The line is whole, on the
 * card, under every button of the row and over none, at the largest text too.
 */
for (const viewport of [
  { name: 'a phone — 360×740', width: 360, height: 740 },
  { name: 'a phone on its side — 844×390', width: 844, height: 390 },
  ...SAVED_CARD_VIEWPORTS,
] satisfies readonly Viewport[]) {
  for (const size of ['100%', '200%']) {
    test(`#5287 — the whole ride is said to go in, under the card’s buttons, text at ${size} — ${viewport.name}`, async ({
      page,
    }) => {
      await open(page, viewport, '?ride=saved&track=open-world');
      await page.addStyleTag({ content: `html { font-size: ${size} !important; }` });
      const line = page.locator('.oyl-result .oyl-send-ride__whole');
      await expect(line).toBeVisible();
      const seen = await line.evaluate((node) => {
        const words = document.createRange();
        words.selectNodeContents(node);
        const plain = (rect: DOMRect): Record<'left' | 'right' | 'top' | 'bottom', number> => ({
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
        });
        const row = node.parentElement;
        const across = (): number =>
          document.documentElement.scrollWidth - document.documentElement.clientWidth;
        const withIt = across();
        (node as HTMLElement).style.display = 'none';
        const without = across();
        (node as HTMLElement).style.display = '';
        return {
          words: plain(words.getBoundingClientRect()),
          card: plain((node.closest('.oyl-result') as HTMLElement).getBoundingClientRect()),
          buttons: [...(row?.querySelectorAll('button, a') ?? [])].map(
            (each) => each.getBoundingClientRect().bottom,
          ),
          widens: withIt - without,
        };
      });
      expect(seen.buttons).toHaveLength(3);
      expect(seen.words.top).toBeGreaterThanOrEqual(Math.max(...seen.buttons));
      expect(seen.words.left).toBeGreaterThanOrEqual(seen.card.left);
      expect(seen.words.right).toBeLessThanOrEqual(seen.card.right);
      expect(seen.words.bottom).toBeLessThanOrEqual(seen.card.bottom);
      expect(seen.widens).toBe(0);
    });
  }
}

/**
 * #1083 — the result card's readings fit their facts at a ten-hour ride.
 *
 * The card's facts are `repeat(auto-fit, minmax(…, 1fr))` tracks, and a
 * reading is `xxl` tabular numerals that do not break: a track narrower than
 * `10:23:45` wraps it or runs it onto the fact beside it (#259's failure, and
 * #1046's and #1052's on the Activities cards and Home). The fixture's
 * elapsed time is `10:23:45` since #1083, and every reading is held to ONE
 * line and at most {@link READING_SPILL_PIXELS} past its own `dd`, at every
 * phone and tablet the card can stand on. The figures are published.
 */
const READING_SPILL_PIXELS = 0.5;

const RESULT_CARD_FIT_VIEWPORTS: readonly Viewport[] = [
  // Where 9rem tracks came out between 144 and 153 px: two tracks narrower
  // than the CI runner's `10:23:45`, which is what #1083 was filed for.
  { name: 'a phone — 375×667', width: 375, height: 667 },
  ...READING_VIEWPORTS.filter((viewport) => !SAVED_CARD_VIEWPORTS.includes(viewport)),
  ...SAVED_CARD_VIEWPORTS,
];

for (const viewport of RESULT_CARD_FIT_VIEWPORTS) {
  test(`#1083 — the result card’s readings fit at 10:23:45 — ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    await open(page, viewport, '?ride=saved');
    const card = (await measure(page)).resultCard;
    expect(card, 'the result card did not render').toBeDefined();
    const note =
      `${card!.readings.join(', ')}: at most ${String(card!.mostReadingLines)} line(s), ` +
      `spill ${card!.readingSpill.toFixed(1)} px`;
    testInfo.annotations.push({ type: '#1083', description: note });
    console.log(`#1083 — ${viewport.name} — ${note}`);
    // The fixture really is a ten-hour ride, or nothing here was measured.
    expect(card!.readings, note).toContain('10:23:45');
    expect(card!.mostReadingLines, note).toBe(1);
    expect(card!.readingSpill, note).toBeLessThanOrEqual(READING_SPILL_PIXELS);
  });
}

// On fixed 5.5rem tracks (88 px) no 10:23:45 fits; until #2041 this was
// minmax(7rem, 1fr), about 123 px here, which a Barlow 10:23:45 now fits (ADR
// 0063 D-5). At the landscape tablet all four facts fit whatever the floor, so
// it is no control.
test(`#1083 — the control — 5.5rem tracks wrap or spill a 10:23:45 — ${SMALL_TABLET_IN_THE_SHELL.name}`, async ({
  page,
}, testInfo) => {
  await open(page, SMALL_TABLET_IN_THE_SHELL, '?ride=saved');
  await page.evaluate(() => {
    window.__oylRideView?.narrowResultFacts();
  });
  const card = (await measure(page)).resultCard;
  expect(card, 'the result card did not render').toBeDefined();
  const note =
    `5.5rem tracks: at most ${String(card!.mostReadingLines)} line(s), ` +
    `spill ${card!.readingSpill.toFixed(1)} px`;
  testInfo.annotations.push({ type: '#1083 control', description: note });
  console.log(`#1083 — the control — ${note}`);
  expect(card!.mostReadingLines > 1 || card!.readingSpill > READING_SPILL_PIXELS, note).toBe(true);
});

test(`#1042 — the control — the card after the readings puts Done under the floor — ${TABLET_IN_THE_SHELL.name}`, async ({
  page,
}, testInfo) => {
  const viewport = TABLET_IN_THE_SHELL;
  await open(page, viewport, '?ride=saved');
  const doneMargin = (seen: RideViewMeasurement): number =>
    foldMargin(
      seen.controls.find((each) => each.group === 'live' && each.name === 'Done')?.box.bottom ??
        -Infinity,
      viewport,
    );
  const fixed = doneMargin(await measure(page));
  await page.evaluate(() => {
    window.__oylRideView?.cardAfterTheReadings();
  });
  const reverted = doneMargin(await measure(page));
  const note = `Done ${fixed.toFixed(1)} px → ${reverted.toFixed(1)} px with the card after the readings`;
  testInfo.annotations.push({ type: '#1042 control', description: note });
  console.log(`#1042 — the control — ${note}`);
  expect(fixed, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
  expect(reverted, note).toBeLessThan(FOLD_MARGIN_PIXELS);
});

/**
 * #1307 — the running workout's graph on the Ride screen.
 *
 * Since the owner's ruling of 2026-10-12 the graph is a group of its own,
 * after the trainer group in the document, and `theme.css` §"THE WORKOUT'S
 * GRAPH ON THE RIDE SCREEN" decides where it is drawn:
 *
 * - landscape: under the readings — across the Live group's two columns at
 *   1280×800, across the whole width under both groups at 1024×768 — with
 *   its lanes SIDE BY SIDE;
 * - upright: under the trainer group in its column, lanes stacked.
 *
 * It is in the page's own flow at every size. Two claims need a browser:
 *
 * 1. **At 1280×800 the whole graph is on screen without scrolling**, in the
 *    states whose notice used to push it under the fold.
 * 2. **At 1024×768 it lies over NO text** — no control, no notice, no trainer
 *    or workout sentence — and the page scrolls to it. It may be under the
 *    fold there. ⚠️ A third pass pinned it to the bottom of the screen
 *    (`position: sticky`), and with the *Eased* notice standing it lay over
 *    "Holding 0 W.": a picture must never cover a sentence that says what the
 *    trainer holds.
 *
 * The fixtures (`rideview-harness.tsx` §`GRAPH_FIXTURES`): a hold that is
 * running, a target raised to the trainer's minimum, a target that steps, and
 * — `?workout=eased` — a trainer holding 0 W where the plan asks 225 W.
 */
interface GraphBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

interface GraphLane {
  readonly name: string;
  readonly box: GraphBox;
  readonly caption: GraphBox;
  readonly captionText: readonly string[];
  readonly captionFontSize: number;
  /** The caption's first part, the lane's title: its own line in the third lane (#3661). */
  readonly title: GraphBox;
  /**
   * #3661: the third lane's two live numbers, on a line under its title at
   * the `lead` size; `undefined` on a lane whose caption is one reading.
   */
  readonly readings:
    | {
        readonly box: GraphBox;
        readonly fontSize: number;
        readonly parts: readonly GraphBox[];
        /** Says more than the two numbers, and keeps the caption's size (#3661). */
        readonly qualified: boolean;
      }
    | undefined;
  readonly svg: GraphBox;
  readonly well: GraphBox;
  readonly marks: readonly {
    readonly name: string;
    readonly box: GraphBox;
    readonly paint: string;
  }[];
  readonly chips: readonly {
    readonly text: string;
    readonly box: GraphBox;
    readonly fontSize: number;
    readonly colour: string;
  }[];
}

async function graphOnTheRideScreen(page: Page) {
  return page.evaluate(() => {
    const boxOf = (element: Element): GraphBox => {
      const rect = element.getBoundingClientRect();
      return {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
    };
    const group = document.querySelector('.oyl-ride__group--graph');
    const frame = group?.querySelector('[data-oyl-workout-graph="panel"] [role="img"]');
    const live = document.querySelector('.oyl-ride__group--live');
    const trainer = document.querySelector('.oyl-ride__group--trainer');
    const clock = document.querySelector('.oyl-ride__clock');
    const end = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'End workout and save',
    );
    if (!group || !frame || !live || !trainer || !clock || !end) return undefined;
    const key = group.querySelector('.oyl-workout-graph__key');
    /** How far down a group's own content reaches: its box is stretched to its grid row. */
    const contentBottom = (element: Element): number =>
      Math.max(...[...element.children].map((child) => child.getBoundingClientRect().bottom));
    const lanes: GraphLane[] = [...frame.querySelectorAll('[data-oyl-lane]')].map((lane) => {
      const caption = lane.querySelector('.oyl-workout-graph__caption');
      const svg = lane.querySelector('svg');
      const well = lane.querySelector('.oyl-workout-graph__well');
      if (!caption || !svg || !well) throw new Error('a lane is missing a part');
      return {
        name: lane.getAttribute('data-oyl-lane') ?? '',
        box: boxOf(lane),
        caption: boxOf(caption),
        captionText: [...caption.querySelectorAll(':scope > span')].map(
          (each) => each.textContent ?? '',
        ),
        captionFontSize: Number.parseFloat(getComputedStyle(caption).fontSize),
        title: boxOf(caption.querySelector(':scope > span') ?? caption),
        readings: (() => {
          const readings = caption.querySelector('.oyl-workout-graph__readings');
          const parts = [...caption.querySelectorAll('.oyl-workout-graph__reading')];
          const first = parts[0];
          return readings === null || first === undefined
            ? undefined
            : {
                box: boxOf(readings),
                fontSize: Number.parseFloat(getComputedStyle(first).fontSize),
                parts: parts.map(boxOf),
                qualified: readings.hasAttribute('data-oyl-qualified'),
              };
        })(),
        svg: boxOf(svg),
        well: boxOf(well),
        marks: [...svg.querySelectorAll('path')].map((path) => {
          const style = getComputedStyle(path);
          return {
            name: path.getAttribute('class') ?? '',
            box: boxOf(path),
            paint: style.stroke === 'none' ? style.fill : style.stroke,
          };
        }),
        // Only the numbers drawn: #3661 hides the last lane's two ends in a hold.
        chips: [...well.querySelectorAll('.oyl-workout-graph__scale')]
          .filter((chip) => chip.getClientRects().length > 0)
          .map((chip) => {
            const style = getComputedStyle(chip);
            return {
              text: chip.textContent ?? '',
              box: boxOf(chip),
              fontSize: Number.parseFloat(style.fontSize),
              colour: style.color,
            };
          }),
      };
    });
    const groupBox = boxOf(group);
    // Everything on the Ride screen that carries text of its own — a
    // control, a notice, a sentence, a heading, a reading — and that the
    // graph's group lies over by more than a pixel.
    const overText = [...document.querySelectorAll('.oyl-ride *')]
      .filter((element) => !group.contains(element))
      .filter((element) =>
        [...element.childNodes].some(
          (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? '').trim() !== '',
        ),
      )
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        return (
          rect.width > 0 &&
          rect.height > 0 &&
          Math.min(rect.bottom, groupBox.bottom) - Math.max(rect.top, groupBox.top) > 1 &&
          Math.min(rect.right, groupBox.right) - Math.max(rect.left, groupBox.left) > 1
        );
      })
      .map((element) => (element.textContent ?? '').trim().slice(0, 40));
    // How wide each LINE of the sentence under the graph is, top to bottom.
    const keyLines: number[] = [];
    if (key !== null) {
      const range = document.createRange();
      range.selectNodeContents(key);
      for (const rect of range.getClientRects()) {
        keyLines.push(rect.width);
      }
    }
    const reading = frame.querySelector('.oyl-workout-graph__reading');
    return {
      name: frame.getAttribute('aria-label') ?? '',
      group: groupBox,
      groupText: group.textContent ?? '',
      frame: boxOf(frame),
      frameBackground: getComputedStyle(frame).backgroundColor,
      readingColour: reading ? getComputedStyle(reading).color : '',
      // Whether anything in the frame is wider than the frame.
      frameOverflow: frame.scrollWidth - frame.clientWidth,
      live: boxOf(live),
      liveContentBottom: contentBottom(live),
      clock: boxOf(clock),
      trainer: boxOf(trainer),
      trainerContentBottom: contentBottom(trainer),
      end: boxOf(end),
      key: key === null ? undefined : boxOf(key),
      keyText: key?.textContent ?? '',
      keyFontSize: key === null ? 0 : Number.parseFloat(getComputedStyle(key).fontSize),
      lanes,
      overText,
      keyLines,
      position: getComputedStyle(group).position,
      // Document order: live, trainer, the graph (and no sensors while a workout runs, D4).
      order: [...document.querySelectorAll('.oyl-ride > .oyl-ride__group')].map((each) =>
        [...each.classList].find((name) => name.startsWith('oyl-ride__group--')),
      ),
      // What the panel's own sentences say, to hold the graph to them.
      trainerText: trainer.textContent ?? '',
      rem: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
      theme: document.documentElement.dataset.theme,
      viewportHeight: window.innerHeight,
      scrollY: window.scrollY,
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
}

type GraphSeen = NonNullable<Awaited<ReturnType<typeof graphOnTheRideScreen>>>;

/**
 * Whether a lane's caption is as many lines as it may be. A caption of one
 * reading: `lines` lines of its own size. The third lane's (#3661): its title
 * on one line, and the whole caption — its title and its two live numbers,
 * beside it or under it — `lines` lines of the larger of the two sizes.
 */
function captionFits(lane: GraphLane, lines = 1): boolean {
  if (lane.readings === undefined) {
    return lane.caption.height <= lines * 1.7 * lane.captionFontSize;
  }
  return (
    lane.title.height <= 1.7 * lane.captionFontSize &&
    lane.caption.height <= lines * 1.7 * Math.max(lane.captionFontSize, lane.readings.fontSize)
  );
}

/** How tall `theme.css` makes each lane's drawing where the lanes are STACKED, in rem. */
const LANE_REM: Readonly<Record<string, number>> = { plan: 4.5, 'heart-rate': 4, trace: 5.5 };

/**
 * #3660: side by side, the plan's drawing is 6rem — the issue's 60/40
 * fallback, at least 96 px — and the lanes on the right share the plan
 * lane's height: one at 6rem, or 5rem beside a sentence; heart rate and the
 * trace at 2rem and 2.5rem in a hold.
 */
const planSideBySideRem = (viewport: Viewport): number =>
  // #4589: a step shorter on a 4:3 tablet less its system bars (1024×720).
  viewport.width < 1216 && viewport.height <= 752 ? 5 : 6;

/** Landscape puts the lanes side by side; `theme.css` draws that line at 60rem. */
const lanesSideBySide = (viewport: Viewport): boolean => viewport.width >= 960;

/** What holds of the graph in EVERY state: where it is, and that each lane is legible. */
function expectGraphLaidOut(seen: GraphSeen, viewport: Viewport): void {
  expect(seen.name).toContain('Workout graph.');
  // After the trainer group in the document, wherever it is drawn. D4,
  // #3837: the Sensors group is put away while a workout runs.
  expect(seen.order).toEqual([
    'oyl-ride__group--live',
    'oyl-ride__group--trainer',
    'oyl-ride__group--graph',
  ]);
  // No wider than the screen, and nothing in it wider than it.
  expect(seen.frame.width).toBeGreaterThan(200);
  expect(seen.frame.left).toBeGreaterThanOrEqual(seen.group.left - 1);
  expect(seen.frame.right).toBeLessThanOrEqual(seen.group.right + 1);
  expect(seen.frame.right).toBeLessThanOrEqual(viewport.width);
  expect(seen.sideways).toBeLessThanOrEqual(0);
  expect(seen.frameOverflow).toBeLessThanOrEqual(0);
  // ⚠️ The paragraph that walked the lanes top to bottom is gone (the owner's
  // ruling): the lanes carry titles.
  expect(seen.groupText).not.toMatch(/Top:|Middle:|Bottom:/);
  // In the page's own flow, at every size: never pinned over what is above it.
  expect(seen.position).toBe('static');
  // What is said under the graph, when anything is, is under it and legible.
  if (seen.keyLines.length > 1) {
    // Two lines of a length, not one line and a last "W." on its own.
    expect(seen.keyLines.at(-1) ?? 0).toBeGreaterThan((seen.keyLines[0] ?? 0) * 0.4);
  }
  if (seen.key !== undefined) {
    if (viewport.width >= 1216) {
      // ⚠️ Three columns: BESIDE the frame, in a column of its own, so that it
      // adds nothing to the group's height however many lines it takes.
      expect(seen.key.left).toBeGreaterThanOrEqual(seen.frame.right);
      expect(seen.key.right).toBeLessThanOrEqual(seen.group.right + 1);
      expect(Math.abs(seen.key.top - seen.frame.top)).toBeLessThanOrEqual(1);
      expect(seen.key.width).toBeGreaterThan(150);
    } else {
      expect(seen.key.top).toBeGreaterThanOrEqual(seen.frame.bottom);
    }
    expect(seen.key.bottom).toBeLessThanOrEqual(seen.group.bottom + 1);
    expect(seen.keyFontSize).toBeGreaterThanOrEqual(12);
  }
  const sideBySide = lanesSideBySide(viewport);
  let above = seen.frame.top;
  let before = seen.frame.left;
  for (const lane of seen.lanes) {
    // A caption — what the lane is and its numbers — then the drawing, in order.
    expect(lane.captionText).toHaveLength(2);
    expect(
      lane.captionText.every((text) => text.length > 0),
      lane.name,
    ).toBe(true);
    expect(lane.captionFontSize, lane.name).toBeGreaterThanOrEqual(12);
    expect(lane.svg.top, lane.name).toBeGreaterThanOrEqual(lane.caption.bottom - 1);
    expect(lane.caption.left, lane.name).toBeGreaterThanOrEqual(seen.frame.left);
    expect(lane.caption.right, lane.name).toBeLessThanOrEqual(seen.frame.right);
    expect(lane.caption.top, lane.name).toBeGreaterThanOrEqual(seen.frame.top);
    // Wide enough to read as a drawing, in the narrowest lane of the fullest state.
    expect(lane.svg.width, lane.name).toBeGreaterThan(100);
    if (sideBySide) {
      // #3660: the plan on the left, the rest on the right in a column of
      // their own, none over another and none lower than the plan lane.
      const plan = seen.lanes[0];
      if (lane.name === 'plan') {
        expect(
          Math.abs(lane.svg.height - planSideBySideRem(viewport) * seen.rem),
        ).toBeLessThanOrEqual(1);
        expect(lane.box.left).toBeGreaterThanOrEqual(before - 1);
        before = lane.box.right;
      } else {
        expect(lane.box.left, lane.name).toBeGreaterThanOrEqual(before - 1);
        expect(lane.box.left, lane.name).toBeGreaterThanOrEqual(plan?.box.right ?? 0);
        expect(lane.svg.height, lane.name).toBeGreaterThanOrEqual(2 * seen.rem - 1);
        expect(lane.box.bottom, lane.name).toBeLessThanOrEqual((plan?.box.bottom ?? 0) + 1);
        expect(lane.box.top, lane.name).toBeGreaterThanOrEqual(above - 1);
        above = lane.box.bottom;
      }
    } else {
      // Stacked: one above another, each its own height, sharing a left edge.
      expect(lane.caption.top, lane.name).toBeGreaterThanOrEqual(above - 1);
      expect(
        Math.abs(lane.svg.height - (LANE_REM[lane.name] ?? 0) * seen.rem),
        lane.name,
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(lane.svg.left - (seen.lanes[0]?.svg.left ?? 0)),
        lane.name,
      ).toBeLessThanOrEqual(0.5);
      above = lane.svg.bottom;
    }
    for (const mark of lane.marks) {
      expect(mark.box.left, mark.name).toBeGreaterThanOrEqual(lane.svg.left - 2);
      expect(mark.box.right, mark.name).toBeLessThanOrEqual(lane.svg.right + 2);
      expect(mark.box.top, mark.name).toBeGreaterThanOrEqual(lane.svg.top - 2);
      expect(mark.box.bottom, mark.name).toBeLessThanOrEqual(lane.svg.bottom + 2);
    }
    for (const chip of lane.chips) {
      expect(chip.fontSize, chip.text).toBeGreaterThanOrEqual(12);
      // In the gutter LEFT of the drawing: a number never covers a mark.
      expect(chip.box.left, chip.text).toBeGreaterThanOrEqual(lane.well.left - 1);
      expect(chip.box.right, chip.text).toBeLessThanOrEqual(lane.svg.left);
      expect(chip.box.top, chip.text).toBeGreaterThanOrEqual(lane.caption.bottom - 1);
      expect(chip.box.bottom, chip.text).toBeLessThanOrEqual(seen.frame.bottom);
    }
    expect(lane.svg.bottom, lane.name).toBeLessThanOrEqual(seen.frame.bottom);
  }
  if (sideBySide) {
    expect(Math.max(...seen.lanes.map((lane) => lane.box.right))).toBeLessThanOrEqual(
      seen.frame.right + 1,
    );
  } else {
    // Upright: under the trainer group, in its column, below *End workout*.
    expect(seen.frame.left).toBeGreaterThanOrEqual(seen.trainer.left - 1);
    expect(seen.frame.right).toBeLessThanOrEqual(seen.trainer.right + 1);
    expect(seen.frame.top).toBeGreaterThanOrEqual(seen.trainerContentBottom - 1);
    expect(seen.frame.top).toBeGreaterThanOrEqual(seen.end.bottom);
    // DIRECTLY under it — its last margin and the grid’s gap, 40 px — and not pushed
    // down the column by the taller Live group beside them.
    expect(seen.frame.top - seen.trainerContentBottom).toBeLessThanOrEqual(3 * seen.rem);
  }
}

const laneOf = (seen: GraphSeen, name: string): GraphLane => {
  const lane = seen.lanes.find((each) => each.name === name);
  if (lane === undefined) {
    throw new Error(`no ${name} lane — drew: ${seen.lanes.map((each) => each.name).join(', ')}`);
  }
  return lane;
};

const markOf = (lane: GraphLane, name: string): GraphBox => {
  const found = lane.marks.find((each) => each.name === name);
  if (found === undefined) {
    throw new Error(
      `no ${name} in the ${lane.name} lane — drew: ${lane.marks.map((each) => each.name).join(', ')}`,
    );
  }
  return found.box;
};

const namesOf = (lane: GraphLane): readonly string[] => lane.marks.map((each) => each.name);

async function openGraph(page: Page, viewport: Viewport, state: string): Promise<GraphSeen> {
  await open(page, viewport, `?workout=${state}`);
  const seen = await graphOnTheRideScreen(page);
  if (seen === undefined) {
    throw new Error(`the Ride screen drew no workout graph for ?workout=${state}`);
  }
  return seen;
}

for (const viewport of EASED_VIEWPORTS) {
  test(`the running workout’s graph is drawn, each lane with its numbers — #1307 — ${viewport.name}`, async ({
    page,
  }) => {
    const seen = await openGraph(page, viewport, 'running');
    expectGraphLaidOut(seen, viewport);
    expect(seen.name).toContain('Target the trainer last confirmed: 225 W.');
    // Two lanes outside a hold, each with its numbers.
    expect(seen.lanes.map((each) => each.name)).toEqual(['plan', 'trace']);
    expect(laneOf(seen, 'plan').captionText).toEqual(['Workout', '5:12 of 12:00 · block 1 of 1']);
    expect(laneOf(seen, 'trace').captionText[0]).toBe('Last 5 min');
    expect(laneOf(seen, 'trace').captionText[1]).toMatch(/^Target 225 W · You \d+ W$/);
    // Nothing needs explaining, so nothing is said under the graph.
    expect(seen.key).toBeUndefined();
    // Drawn: the plan, ridden and to come, in its zones; now, the target and the power.
    const plan = laneOf(seen, 'plan');
    const trace = laneOf(seen, 'trace');
    const band = plan.marks.find((mark) => mark.name.startsWith('oyl-block-chart__band-'));
    expect(band?.box.height ?? 0).toBeGreaterThan(2);
    expect(markOf(plan, 'oyl-workout-graph__now').height).toBeGreaterThan(2);
    expect(markOf(trace, 'oyl-workout-graph__band').height).toBeGreaterThan(2);
    expect(markOf(trace, 'oyl-workout-graph__power').height).toBeGreaterThan(2);
    // #3660: the one block, 90 % of threshold, from the start of the lane —
    // ridden and to come alike — on a scale whose top is 125 %: 72 % of the lane.
    expect(band?.box.left ?? Infinity).toBeLessThanOrEqual(plan.svg.left + 1);
    expect((band?.box.height ?? 0) / plan.svg.height).toBeCloseTo(0.72, 1);
    expect(namesOf(plan)).not.toContain('oyl-workout-graph__done');
    // The scale is labelled: 50 %, and 100 % with the rider's watts.
    expect(plan.chips.map((chip) => chip.text)).toEqual(['50%', '100% · 250\u00a0W']);
    expect(namesOf(plan)).not.toContain('oyl-block-chart__rule');
    expect(namesOf(plan).filter((name) => /asked|held/.test(name))).toEqual([]);
    // The scale's two ends are written beside the last lane, top above bottom,
    // and #3661 the target held now between them, beside its line.
    const ends = trace.chips.map((chip) => Number.parseInt(chip.text, 10));
    expect(ends[1]).toBe(225);
    expect(ends[0] ?? 0).toBeGreaterThan(225);
    expect(ends[2] ?? Infinity).toBeLessThan(225);
    for (const [upper, lower] of [
      [trace.chips[0], trace.chips[1]],
      [trace.chips[1], trace.chips[2]],
    ] as const) {
      expect(upper?.box.bottom ?? 0).toBeLessThan(lower?.box.top ?? 0);
    }
    console.log(
      `#1307 the workout graph — ${viewport.name}: ${seen.frame.width.toFixed(1)} × ${seen.frame.height.toFixed(1)} px at y = ${seen.frame.top.toFixed(1)}`,
    );
  });
}

/**
 * The ruling: on the owner's tablet the whole graph is on screen, without
 * scrolling — in the states whose notice used to push it under the fold, and
 * in the four the third review added.
 *
 * ⚠️ **At `TABLET_IN_THE_SHELL`, not at a bare 1280×800.** This file's header
 * records the device: 1280×800 with the system bars OVER the page, so the
 * fold is `height − bottom inset`, 768. The fourth pass asserted this at the
 * bare viewport, where the eased state passed with its sentence 8 px under
 * the system bar and the raised one 28 px.
 */
const LANDSCAPE_STATES = [
  'running',
  'holding',
  'hold',
  'eased',
  'raised',
  'paused',
  'paused-hold',
  'refused',
  'lost',
] as const;

for (const state of LANDSCAPE_STATES) {
  test(`the whole graph is on screen without scrolling — #1307 — ?workout=${state} — ${TABLET_IN_THE_SHELL.name}`, async ({
    page,
  }) => {
    const viewport = TABLET_IN_THE_SHELL;
    const insets = insetsOf(viewport);
    const fold = viewport.height - insets.bottom;
    const seen = await openGraph(page, viewport, state);
    expect(seen.scrollY).toBe(0);
    expect(seen.viewportHeight).toBe(viewport.height);
    // The apparatus: this IS the device's fold, not the window's edge.
    expect(fold).toBe(768);
    // ⚠️ The GROUP: the frame, every lane in it, and the sentence beside it.
    expect(seen.group.top).toBeGreaterThanOrEqual(insets.top);
    expect(seen.group.bottom).toBeLessThanOrEqual(fold);
    if (seen.key !== undefined) {
      expect(seen.key.bottom).toBeLessThanOrEqual(fold);
    }
    for (const lane of seen.lanes) {
      expect(lane.svg.bottom, lane.name).toBeLessThanOrEqual(fold);
      if (seen.key === undefined) {
        // Every caption on ONE line — in a hold too, where there are three.
        // (Beside a sentence the lanes are narrower and a long caption wraps.)
        // #3660: but for the last lane's beside the zone key, which may take
        // two — its column is the plan lane's height whatever it wraps to.
        const lines = lane.name === 'trace' && seen.lanes.length === 2 ? 2 : 1;
        expect(captionFits(lane, lines), `${lane.name} caption`).toBe(true);
      }
    }
    // #3661: the last lane's two live numbers at the `lead` step at least,
    // and its drawing at least 64 px tall — but in a hold, where it shares
    // the column with the heart-rate lane at #3660's 2.5rem each.
    const trace = laneOf(seen, 'trace');
    const hold = seen.lanes.some((lane) => lane.name === 'heart-rate');
    if (trace.readings?.qualified === false && !hold) {
      expect(trace.readings.fontSize).toBeGreaterThanOrEqual(1.25 * seen.rem - 0.01);
    }
    if (!hold) {
      expect(trace.svg.height).toBeGreaterThanOrEqual(64 - SUBPIXEL_TOLERANCE);
    }
    // Larger than it was in the trainer's 360 px column.
    expect(seen.group.width).toBeGreaterThan(700);
    // Under the readings: from the Live group's left edge, under all of it,
    // ending left of the trainer group — and over nothing.
    expect(Math.abs(seen.group.left - seen.live.left)).toBeLessThanOrEqual(1);
    expect(seen.group.right).toBeLessThanOrEqual(seen.trainer.left);
    expect(seen.group.top).toBeGreaterThanOrEqual(seen.liveContentBottom);
    expect(seen.overText).toEqual([]);
    // #3660: the plan's drawing in the issue's 60/40 fallback, at least 96 px
    // tall — the full-width layout does not clear the fold (theme.css).
    const plan = laneOf(seen, 'plan');
    expect(plan.svg.height).toBeGreaterThanOrEqual(96 - SUBPIXEL_TOLERANCE);
    console.log(
      `#1307 the graph on screen — ?workout=${state} — ${viewport.name}: y = ${seen.group.top.toFixed(1)} to ${seen.group.bottom.toFixed(1)}, ${(fold - seen.group.bottom).toFixed(1)} px clear of the fold at ${String(fold)}; #3660 the plan's drawing ${plan.svg.width.toFixed(1)} × ${plan.svg.height.toFixed(1)} px`,
    );
  });
}

/**
 * ⚠️ On wider fonts. The three captions of a PAUSED hold are the longest
 * there are, and what fits on a Mac did not fit on the CI runner, whose fonts
 * are wider: one layout wrapped the plan lane's caption there, and another
 * left the heart-rate lane 98 px of drawing. Both were green where they were
 * written. So the same case is measured again and again with the captions'
 * letters spaced further apart, until a caption wraps:
 *
 * - it must NOT wrap as it is, nor at 0.02em (about 4 % wider) — a margin;
 * - at every width it fits, every lane must still have a drawing over 110 px
 *   wide. That is the heart-rate lane's floor in `theme.css`, which only
 *   binds once the other captions have taken the spare width.
 *
 * ⚠️ A SEARCH, not one fixed width. Three fixed widths were written first,
 * and each was right for one machine's fonts and wrong for the other's.
 * Measured on a Mac: the captions fit up to 0.09em and wrap at 0.11em.
 */
test(`a paused hold’s three captions stay on one line each on wider fonts — #1307 — ${TABLET_IN_THE_SHELL.name}`, async ({
  page,
}) => {
  const viewport = TABLET_IN_THE_SHELL;
  await open(page, viewport, '?workout=paused-hold');
  const fitted: number[] = [];
  let narrowest = Infinity;
  for (const spacing of [0, 0.02, 0.04, 0.06, 0.08, 0.1, 0.12, 0.14]) {
    await page.evaluate((em) => {
      const id = 'oyl-test-wider-captions';
      const style = document.getElementById(id) ?? document.createElement('style');
      style.id = id;
      style.textContent = `.oyl-workout-graph__caption { letter-spacing: ${String(em)}em; }`;
      document.head.append(style);
    }, spacing);
    const seen = await graphOnTheRideScreen(page);
    if (seen === undefined) throw new Error('no workout graph');
    expect(seen.lanes).toHaveLength(3);
    if (seen.lanes.some((lane) => !captionFits(lane))) {
      break;
    }
    fitted.push(spacing);
    for (const lane of seen.lanes) {
      expect(lane.svg.width, `${lane.name} at ${String(spacing)}em`).toBeGreaterThan(110);
      narrowest = Math.min(narrowest, lane.svg.width);
    }
    expect(seen.frameOverflow).toBeLessThanOrEqual(0);
    expect(seen.group.bottom).toBeLessThanOrEqual(viewport.height - insetsOf(viewport).bottom);
  }
  // As it is, and 4 % wider. The search went on past that, or it found nothing.
  expect(fitted.slice(0, 2)).toEqual([0, 0.02]);
  expect(fitted.length).toBeLessThan(8);
  console.log(
    `#1307 a paused hold’s captions — ${viewport.name}: one line each up to ${String(fitted.at(-1))}em of letter-spacing; narrowest drawing ${narrowest.toFixed(1)} px`,
  );
});

/**
 * #3661 — a qualified caption on wider fonts. Beside the key's sentence the
 * last lane's caption says more than its two numbers in the eased, raised
 * and refused states ("No target sent (plan asks 75 W) · You 147 W", the
 * longest). On a Mac it fitted its column with 3 px to spare and was green;
 * on the CI runner's wider fonts it took a third line, and the right-hand
 * column ended 16.5 px under the plan's. The same search as above: the
 * caption's letters spaced further apart, and at each width the column still
 * ends where the plan's does.
 *
 * Measured on a Mac: it holds up to 0.08em and breaks at 0.14em; it broke at
 * 0.08em before `theme.css` §"a qualified caption".
 */
for (const state of ['eased', 'raised', 'refused'] as const) {
  test(`a qualified caption keeps the last lane’s column beside the plan’s on wider fonts — #3661 — ?workout=${state} — ${TABLET_IN_THE_SHELL.name}`, async ({
    page,
  }) => {
    const viewport = TABLET_IN_THE_SHELL;
    await open(page, viewport, `?workout=${state}`);
    for (const spacing of [0, 0.04, 0.08]) {
      await page.evaluate((em) => {
        const id = 'oyl-test-wider-captions';
        const style = document.getElementById(id) ?? document.createElement('style');
        style.id = id;
        style.textContent = `.oyl-workout-graph__caption { letter-spacing: ${String(em)}em; }`;
        document.head.append(style);
      }, spacing);
      const seen = await graphOnTheRideScreen(page);
      if (seen === undefined) throw new Error('no workout graph');
      const plan = laneOf(seen, 'plan');
      const trace = laneOf(seen, 'trace');
      expect(trace.readings?.qualified, `${state} at ${String(spacing)}em`).toBe(true);
      expect(trace.box.bottom, `${state} at ${String(spacing)}em`).toBeLessThanOrEqual(
        plan.box.bottom + 1,
      );
      expect(trace.svg.height).toBeGreaterThanOrEqual(64 - SUBPIXEL_TOLERANCE);
      // Broken between its units only: never "75" on one line and "W)" on the next.
      const broken = await page.evaluate(() =>
        [...document.querySelectorAll('[data-oyl-lane="trace"] .oyl-workout-graph__unit')]
          .filter((unit) => {
            const range = document.createRange();
            range.selectNodeContents(unit);
            return (
              new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size > 1
            );
          })
          .map((unit) => unit.textContent),
      );
      expect(broken, `${state} at ${String(spacing)}em`).toEqual([]);
    }
  });
}

/**
 * The same states at the 4:3 shell size this suite assumes (1024×720):
 * published, so that where the graph ends there is a number in every run and
 * not a guess. §"#4589" holds it to the screen in the running states; in a
 * state with a sentence under the graph, that sentence may be under the fold.
 */
test(`where the graph is at the 4:3 shell size, state by state — #1307 — ${SMALL_TABLET_IN_THE_SHELL.name}`, async ({
  page,
}) => {
  const viewport = SMALL_TABLET_IN_THE_SHELL;
  const fold = viewport.height - insetsOf(viewport).bottom;
  for (const state of LANDSCAPE_STATES) {
    const seen = await openGraph(page, viewport, state);
    // In the flow and over nothing, here as everywhere.
    expect(seen.overText).toEqual([]);
    expect(seen.position).toBe('static');
    console.log(
      `#1307 the graph at the 4:3 shell — ?workout=${state}: y = ${seen.group.top.toFixed(1)} to ${seen.group.bottom.toFixed(1)}, fold at ${String(fold)}: ${seen.group.top >= fold ? 'wholly under the fold' : `${(fold - seen.group.top).toFixed(1)} px of it on screen`}`,
    );
  }
});

/**
 * 1024×768: two columns. Since #4589 the graph is under the Live group, in its
 * column, and on the screen in every state (`theme.css` §"A WORKOUT ON A
 * LANDSCAPE TABLET"); until then it was under both groups, across the width and
 * off the screen, and the page scrolled to it. In the flow, over nothing.
 */
for (const state of LANDSCAPE_STATES) {
  test(`the graph lies over no text, on the screen, under the Live group — #1307, #4589 — ?workout=${state} — ${SMALL_TABLET.name}`, async ({
    page,
  }) => {
    const viewport = SMALL_TABLET;
    const seen = await openGraph(page, viewport, state);
    expect(seen.scrollY).toBe(0);
    // ⚠️ No control, no notice, no sentence, no heading, no reading.
    expect(seen.overText).toEqual([]);
    // Below the last thing the Live group says, across that column, beside
    // the trainer's.
    expect(seen.group.top).toBeGreaterThanOrEqual(seen.liveContentBottom);
    expect(Math.abs(seen.group.left - seen.live.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(seen.group.right - seen.live.right)).toBeLessThanOrEqual(1);
    expect(seen.group.right).toBeLessThan(seen.trainer.left);
    console.log(
      `#1307 the graph in the flow — ?workout=${state} — ${viewport.name}: y = ${seen.group.top.toFixed(1)} to ${seen.group.bottom.toFixed(1)} of ${String(viewport.height)}`,
    );
    // The frame — the lanes and their numbers. The sentence and the key are
    // under it here, and in the states with a sentence they may end lower.
    expect(seen.frame.bottom).toBeLessThanOrEqual(viewport.height);
  });
}

/** The states, one by one, at the owner's tablet both ways up. */
const GRAPH_STATE_VIEWPORTS: readonly Viewport[] = [
  TABLET_IN_THE_SHELL,
  TABLET_UPRIGHT_IN_THE_SHELL,
];

for (const viewport of GRAPH_STATE_VIEWPORTS) {
  test.describe(`the running workout’s graph, state by state — #1307 — ${viewport.name}`, () => {
    test('a trainer eased to 0 W: the plan’s height stays drawn, and 0 W is not on the lane’s bottom line', async ({
      page,
    }) => {
      const seen = await openGraph(page, viewport, 'eased');
      expectGraphLaidOut(seen, viewport);
      const plan = laneOf(seen, 'plan');
      const trace = laneOf(seen, 'trace');
      // What the plan asks for the rest of the block: an outline, at the
      // height of the part already ridden, from now to the end.
      const asked = markOf(plan, 'oyl-workout-graph__asked');
      // #3660: the part of the block already ridden, filled in its zone.
      const done = plan.marks.find((mark) => mark.name.startsWith('oyl-block-chart__band-'))?.box;
      const now = markOf(plan, 'oyl-workout-graph__now');
      // 90 % on a 125 % lane.
      expect(asked.height).toBeGreaterThan(plan.svg.height * 0.7);
      expect(Math.abs(asked.top - (done?.top ?? 0))).toBeLessThanOrEqual(1.5);
      expect(done?.right ?? 0).toBeLessThanOrEqual((now.left + now.right) / 2 + 2);
      expect(asked.left).toBeGreaterThanOrEqual((now.left + now.right) / 2 - 2);
      expect(asked.right).toBeGreaterThan(plan.svg.right - 3);
      // At 0 W there is no step to shade.
      expect(namesOf(plan).filter((name) => name.includes('held'))).toEqual([]);
      // The 0 W target is a step with a height, its edge clear of the lane's bottom line.
      const edge = markOf(trace, 'oyl-workout-graph__band-centre');
      expect(trace.well.bottom - edge.bottom).toBeGreaterThanOrEqual(4);
      expect(markOf(trace, 'oyl-workout-graph__band').height).toBeGreaterThanOrEqual(4);
      expect(trace.captionText[1]).toMatch(/^Target 0 W \(plan asks 225 W\) · You \d+ W$/);
      expect(trace.chips.at(-1)?.text).toBe('0');
      // The one sentence under the graph, and nothing else.
      expect(seen.keyText).toBe(
        'At the line, the dashed outline is what the plan asks for now, 225\u00a0W. The trainer confirmed 0\u00a0W instead, so nothing is shaded.',
      );
    });

    test('a target raised to the trainer’s minimum: what it holds, shaded, over what the plan asks, outlined — and the blocks to come as planned', async ({
      page,
    }) => {
      const seen = await openGraph(page, viewport, 'raised');
      expectGraphLaidOut(seen, viewport);
      const plan = laneOf(seen, 'plan');
      const asked = markOf(plan, 'oyl-workout-graph__asked');
      const held = markOf(plan, 'oyl-workout-graph__held');
      const edge = markOf(plan, 'oyl-workout-graph__held-edge');
      // 100 W held where 75 W is asked: the shaded step is the taller, over the same stretch.
      expect(held.height).toBeGreaterThan(asked.height + 2);
      expect(Math.abs(held.left - asked.left)).toBeLessThanOrEqual(2);
      expect(Math.abs(held.right - asked.right)).toBeLessThanOrEqual(2);
      expect(Math.abs(edge.top - held.top)).toBeLessThanOrEqual(2);
      // The block still to come is filled, as the plan asks, to the lane's end,
      // and taller than either: 60 % against 30 %. #3660: the first block,
      // ridden, is filled in the same zone — one band from the lane's start —
      // and the part of this block ridden in its own, ending at the line.
      const bands = plan.marks.filter((mark) => mark.name.startsWith('oyl-block-chart__band-'));
      const sixty = bands.find((mark) => mark.box.right > plan.svg.right - 3);
      expect(sixty?.box.left ?? Infinity).toBeLessThanOrEqual(plan.svg.left + 1);
      expect(sixty?.box.height ?? 0).toBeGreaterThan(held.height + 4);
      const thirty = bands.find((mark) => mark !== sixty);
      expect(thirty?.box.right ?? Infinity).toBeLessThanOrEqual(asked.left + 2);
      expect(thirty?.box.height ?? Infinity).toBeLessThan(held.height);
      expect(laneOf(seen, 'trace').captionText[1]).toMatch(
        /^Target 100 W \(plan asks 75 W\) · You \d+ W$/,
      );
      expect(seen.name).toContain(
        'Target the trainer last confirmed: 100 W, where the plan asks for 75 W.',
      );
      expect(seen.keyText).toBe(
        'At the line, the dashed outline is what the plan asks for now, 75\u00a0W. The shaded step is what the trainer confirmed instead, 100\u00a0W.',
      );
    });

    test('a target that steps: the steps use the lane, and the plan shows every interval', async ({
      page,
    }) => {
      const seen = await openGraph(page, viewport, 'stepped');
      expectGraphLaidOut(seen, viewport);
      const trace = laneOf(seen, 'trace');
      // 138 W and 263 W inside the window: the target's line spans much of the
      // lane, which #3661 stretches below so that 263 W is in its middle third.
      const edge = markOf(trace, 'oyl-workout-graph__band-centre');
      expect(edge.height / trace.svg.height).toBeGreaterThan(0.3);
      expect(edge.width).toBeGreaterThan(trace.svg.width * 0.95);
      expect(markOf(trace, 'oyl-workout-graph__power').height / trace.svg.height).toBeGreaterThan(
        0.3,
      );
      expect(trace.captionText[1]).toMatch(/^Target 263 W · You \d+ W$/);
      const [top, target, bottom] = trace.chips.map((chip) => Number.parseInt(chip.text, 10));
      expect(top ?? 0).toBeGreaterThanOrEqual(276);
      expect(target).toBe(263);
      expect(bottom ?? Infinity).toBeLessThanOrEqual(131);
      // #3661: 263 W held now stands in the lane's middle third.
      const share = (263 - (bottom ?? 0)) / ((top ?? 0) - (bottom ?? 0));
      expect(share).toBeGreaterThanOrEqual(1 / 3);
      expect(share).toBeLessThanOrEqual(2 / 3);
      // An ordinary block: nothing is marked as held instead, and nothing is said.
      const plan = laneOf(seen, 'plan');
      expect(namesOf(plan).filter((name) => /asked|held/.test(name))).toEqual([]);
      expect(seen.name).not.toContain('asks for');
      expect(seen.key).toBeUndefined();
      // The hardest interval, 105 %, is 84 % of a 125 % lane (#3660).
      const bands = plan.marks.filter((mark) => mark.name.startsWith('oyl-block-chart__band-'));
      expect(Math.max(...bands.map((mark) => mark.box.height)) / plan.svg.height).toBeGreaterThan(
        0.8,
      );
    });

    test('a heart-rate hold that is running: three lanes, heart rate against its range — and the hold’s own target is NOT marked as held instead', async ({
      page,
    }) => {
      const seen = await openGraph(page, viewport, 'holding');
      expectGraphLaidOut(seen, viewport);
      expect(seen.lanes.map((each) => each.name)).toEqual(['plan', 'heart-rate', 'trace']);
      const lane = laneOf(seen, 'heart-rate');
      const band = markOf(lane, 'oyl-workout-graph__range');
      const line = markOf(lane, 'oyl-workout-graph__heart-rate');
      // The band is a band, not a hairline, and the line moves through it.
      expect(band.height).toBeGreaterThanOrEqual(12);
      expect(band.width).toBeGreaterThan(lane.svg.width * 0.95);
      expect(line.height).toBeGreaterThan(band.height);
      expect(markOf(lane, 'oyl-workout-graph__range-edge').height).toBeGreaterThanOrEqual(12);
      expect(lane.captionText[0]).toBe('Heart rate');
      expect(lane.captionText[1]).toMatch(/^1[34]\d bpm$/);
      // The range's two edges, in bpm, each written beside its own edge of the band.
      expect(lane.chips.map((chip) => chip.text)).toEqual(['140', '130']);
      const middleOf = (chip: { readonly box: GraphBox } | undefined): number =>
        ((chip?.box.top ?? 0) + (chip?.box.bottom ?? 0)) / 2;
      expect(Math.abs(middleOf(lane.chips[0]) - band.top)).toBeLessThanOrEqual(2);
      expect(Math.abs(middleOf(lane.chips[1]) - band.bottom)).toBeLessThanOrEqual(2);
      expect(seen.name).toMatch(/Heart rate: 1[34]\d bpm, with a chosen range of 130–140 bpm\./);
      // The target the hold set, easing in the lane underneath.
      expect(
        markOf(laneOf(seen, 'trace'), 'oyl-workout-graph__band-centre').height,
      ).toBeGreaterThan(4);
      // ⚠️ The owner's ruling. The hold holds 119 W where the block started at
      // 125 W: that is the workout doing what it was asked. No dashed outline,
      // no shaded step, no "(plan asks …)", no clause in the name, no sentence.
      expect(namesOf(laneOf(seen, 'plan')).filter((name) => /asked|held/.test(name))).toEqual([]);
      expect(laneOf(seen, 'trace').captionText[1]).toMatch(/^Target 119 W · You \d+ W$/);
      expect(seen.name).toContain('Target the trainer last confirmed: 119 W.');
      expect(seen.name).not.toContain('asks for');
      expect(seen.key).toBeUndefined();
    });

    test('paused: the caption says what the trainer holds NOW, as the panel does, and nothing is marked', async ({
      page,
    }) => {
      const seen = await openGraph(page, viewport, 'paused');
      expectGraphLaidOut(seen, viewport);
      // The panel's own sentence, and the graph's caption: one number.
      expect(seen.trainerText).toContain('Holding 50 W.');
      expect(laneOf(seen, 'trace').captionText[1]).toBe('Paused · Target 50 W · You 0 W');
      // ⚠️ Not the newest sample's 225 W, which is what is still DRAWN.
      expect(seen.groupText).not.toContain('225');
      expect(markOf(laneOf(seen, 'trace'), 'oyl-workout-graph__band').height).toBeGreaterThan(2);
      expect(seen.name).toContain('Workout graph. Paused.');
      expect(seen.name).toContain('Target the trainer last confirmed: 50 W.');
      expect(seen.name).not.toContain('asks for');
      expect(namesOf(laneOf(seen, 'plan')).filter((name) => /asked|held/.test(name))).toEqual([]);
      expect(seen.key).toBeUndefined();
    });

    test('paused inside a heart-rate hold: the same, with the heart rate now', async ({ page }) => {
      const seen = await openGraph(page, viewport, 'paused-hold');
      expectGraphLaidOut(seen, viewport);
      expect(seen.lanes.map((each) => each.name)).toEqual(['plan', 'heart-rate', 'trace']);
      expect(seen.trainerText).toContain('Holding 50 W.');
      expect(laneOf(seen, 'trace').captionText[1]).toBe('Paused · Target 50 W · You 0 W');
      expect(laneOf(seen, 'heart-rate').captionText[1]).toBe('124 bpm');
      expect(seen.name).not.toContain('asks for');
      expect(namesOf(laneOf(seen, 'plan')).filter((name) => /asked|held/.test(name))).toEqual([]);
      expect(seen.key).toBeUndefined();
    });

    test('a block whose target was not sent: outlined at what the plan asks, nothing shaded, and said so', async ({
      page,
    }) => {
      const seen = await openGraph(page, viewport, 'refused');
      expectGraphLaidOut(seen, viewport);
      // The panel's own sentence for it (#1305).
      expect(seen.trainerText).toContain('so no target was sent for it');
      const plan = laneOf(seen, 'plan');
      expect(markOf(plan, 'oyl-workout-graph__asked').height).toBeGreaterThan(4);
      expect(namesOf(plan).filter((name) => name.includes('held'))).toEqual([]);
      // No confirmed target anywhere in the last lane either: only the power.
      const trace = laneOf(seen, 'trace');
      expect(namesOf(trace).filter((name) => name.includes('target'))).toEqual([]);
      expect(markOf(trace, 'oyl-workout-graph__power').width).toBeGreaterThan(10);
      expect(trace.captionText[1]).toMatch(/^No target sent \(plan asks 75 W\) · You \d+ W$/);
      expect(seen.name).toContain('No target was sent for this block, which asks for 75 W.');
      expect(seen.name).not.toContain('confirmed');
      expect(seen.keyText).toBe(
        'At the line, the dashed outline is what the plan asks for now, 75 W. No target was sent for it, so nothing is shaded.',
      );
    });

    test('control lost: no target is stated, nothing is "confirmed instead", and the plan lane is the plan', async ({
      page,
    }) => {
      const seen = await openGraph(page, viewport, 'lost');
      expectGraphLaidOut(seen, viewport);
      // The panel says it can no longer vouch for the number…
      expect(seen.trainerText).toContain('The trainer was last set to 150 W.');
      expect(seen.trainerText).not.toContain('Holding 150 W.');
      // …and the graph states no target: 150 W where the plan asks 250 W is
      // NOT drawn or said as something the trainer confirmed instead.
      expect(laneOf(seen, 'trace').captionText[1]).toMatch(/^No target · You \d+ W$/);
      const plan = laneOf(seen, 'plan');
      expect(namesOf(plan).filter((name) => /asked|held/.test(name))).toEqual([]);
      // Both blocks, 60 % and 100 %, in their zones (#3660).
      expect(
        plan.marks.filter((mark) => mark.name.startsWith('oyl-block-chart__band-')).length,
      ).toBe(2);
      expect(seen.key).toBeUndefined();
      expect(seen.name).toContain('Target the trainer last confirmed: 150 W.');
      expect(seen.name).not.toContain('asks for');
    });
  });
}

test('the running workout’s graph in the dark theme: the frame, the numbers and the marks are the dark palette’s — #1307', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const seen = await openGraph(page, TABLET, 'holding');
  expect(seen.theme).toBe('dark');
  expectGraphLaidOut(seen, TABLET);
  // `tokens.ts` §DARK_COLOUR_TOKENS: surface, ink, inkMuted, accent, surfaceRaised.
  const SURFACE = 'rgb(36, 39, 41)';
  const INK = 'rgb(237, 238, 241)';
  const INK_MUTED = 'rgb(179, 183, 186)';
  expect(seen.frameBackground).toBe(SURFACE);
  expect(seen.readingColour).toBe(INK);
  const paints = new Map(
    seen.lanes.flatMap((lane) => lane.marks.map((mark) => [mark.name, mark.paint] as const)),
  );
  expect(paints.get('oyl-workout-graph__now')).toBe(INK);
  expect(paints.get('oyl-workout-graph__heart-rate')).toBe(INK);
  expect(paints.get('oyl-workout-graph__band-centre')).toBe(INK);
  expect(paints.get('oyl-workout-graph__band-edge')).toBe(INK);
  // #3661: the newest reading, cased in the frame's own surface.
  expect(paints.get('oyl-workout-graph__newest')).toBe('rgb(175, 241, 60)');
  expect(paints.get('oyl-workout-graph__newest-casing')).toBe(SURFACE);
  expect(paints.get('oyl-workout-graph__range-edge')).toBe(INK_MUTED);
  // #3660: the cased marks — ink over the frame's own surface — and the rail.
  expect(paints.get('oyl-workout-graph__now-casing')).toBe(SURFACE);
  expect(paints.get('oyl-workout-graph__current')).toBe(INK);
  expect(paints.get('oyl-workout-graph__current-casing')).toBe(SURFACE);
  expect(paints.get('oyl-workout-graph__threshold')).toBe(INK);
  expect(paints.get('oyl-workout-graph__power')).toBe('rgb(175, 241, 60)');
  expect(paints.get('oyl-workout-graph__range')).toBe('rgb(51, 54, 57)');
  for (const chip of seen.lanes.flatMap((lane) => lane.chips)) {
    expect(chip.colour, chip.text).toBe(INK_MUTED);
  }
});

/*
 * #3660 — the plan lane's numbers, and its cased marks, read in the browser.
 *
 * jsdom lays nothing out, so what the unit tests cannot hold is held here:
 * that no two numbers on the plan lane overlap — the scale's in the gutter,
 * the time axis's and now's clock under the rail — at the owner's tablet,
 * at a phone, and at a phone with twice the text size, where the axis thins
 * out and the drawing keeps 240 px; and that the now line, cased, touches
 * the frame's own surface on both sides where it crosses a zone.
 */
interface PlanNumbers {
  readonly drawing: GraphBox;
  readonly gutter: GraphBox;
  readonly labels: readonly { readonly text: string; readonly box: GraphBox }[];
  readonly scale: readonly { readonly text: string; readonly box: GraphBox }[];
  readonly railFill: GraphBox | undefined;
  readonly now: GraphBox;
  readonly groupRight: number;
  readonly pageWidth: number;
  readonly frameOverflow: number;
}

async function planNumbers(page: Page): Promise<PlanNumbers> {
  return page.evaluate(() => {
    const boxOf = (element: Element): GraphBox => {
      const rect = element.getBoundingClientRect();
      return {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      };
    };
    const lane = document.querySelector('[data-oyl-lane="plan"]');
    const drawing = lane?.querySelector('.oyl-workout-graph__svg');
    const well = lane?.querySelector('.oyl-workout-graph__well');
    const now = lane?.querySelector('.oyl-workout-graph__now');
    const frame = document.querySelector('.oyl-workout-graph__frame');
    const group = document.querySelector('.oyl-ride__group--graph');
    if (!lane || !drawing || !well || !now || !frame || !group) throw new Error('no plan lane');
    const shown = (element: Element): boolean => getComputedStyle(element).display !== 'none';
    const fill = lane.querySelector('.oyl-workout-graph__rail-fill');
    return {
      drawing: boxOf(drawing),
      gutter: boxOf(well),
      labels: [...lane.querySelectorAll('.oyl-workout-graph__tick, .oyl-workout-graph__elapsed')]
        .filter(shown)
        .map((label) => ({ text: label.textContent ?? '', box: boxOf(label) })),
      scale: [...lane.querySelectorAll('.oyl-workout-graph__scale')].filter(shown).map((chip) => {
        // What is drawn of it: the watts are hidden where the gutter is narrow.
        const watts = [...chip.querySelectorAll('.oyl-workout-graph__watts')].filter(shown);
        const first = chip.firstChild?.textContent ?? '';
        return {
          text: watts.length > 0 ? `${first} ${watts[0]?.textContent ?? ''}` : first,
          box: boxOf(chip),
        };
      }),
      railFill: fill === null ? undefined : boxOf(fill),
      now: boxOf(now),
      groupRight: group.getBoundingClientRect().right,
      pageWidth: document.documentElement.clientWidth,
      frameOverflow: frame.scrollWidth - frame.clientWidth,
    };
  });
}

const overlaps = (a: GraphBox, b: GraphBox): boolean =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;

const PHONE_UPRIGHT: Viewport = { name: 'a phone upright — 390×844', width: 390, height: 844 };

for (const [viewport, twice] of [
  [TABLET_IN_THE_SHELL, false],
  [TABLET_UPRIGHT_IN_THE_SHELL, false],
  [PHONE_UPRIGHT, false],
  [PHONE_UPRIGHT, true],
] as const) {
  for (const state of ['stepped', 'running', 'paused']) {
    test(`#3660 — the plan lane’s numbers overlap nothing, and its drawing keeps its width — ?workout=${state}${twice ? ' — twice the text size' : ''} — ${viewport.name}`, async ({
      page,
    }) => {
      await open(page, viewport, `?workout=${state}`);
      if (twice) {
        await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      }
      const seen = await planNumbers(page);
      // No number over another, nor over now's clock; inside the lane, under the rail.
      for (const [index, label] of seen.labels.entries()) {
        for (const other of seen.labels.slice(index + 1)) {
          expect(overlaps(label.box, other.box), `${label.text} over ${other.text}`).toBe(false);
        }
        expect(label.box.left, label.text).toBeGreaterThanOrEqual(seen.drawing.left - 1);
        expect(label.box.right, label.text).toBeLessThanOrEqual(seen.drawing.right + 1);
        expect(label.box.top, label.text).toBeGreaterThanOrEqual(seen.drawing.bottom);
      }
      // The scale's numbers in the gutter, never over the drawing, and none over another.
      for (const [index, chip] of seen.scale.entries()) {
        expect(chip.box.left, chip.text).toBeGreaterThanOrEqual(seen.gutter.left - 1);
        expect(chip.box.right, chip.text).toBeLessThanOrEqual(seen.drawing.left + 0.5);
        for (const other of seen.scale.slice(index + 1)) {
          expect(overlaps(chip.box, other.box), `${chip.text} over ${other.text}`).toBe(false);
        }
      }
      // 100 % is written at every size, and the axis has more than now's clock.
      expect(seen.scale.map((chip) => chip.text.split(' ')[0])).toContain('100%');
      expect(seen.labels.length).toBeGreaterThanOrEqual(2);
      // The rail is filled to now and no further.
      const middle = (seen.now.left + seen.now.right) / 2;
      expect(Math.abs((seen.railFill?.right ?? 0) - middle)).toBeLessThanOrEqual(1.5);
      if (viewport.width < 600) {
        expect(seen.drawing.width).toBeGreaterThanOrEqual(240);
      }
      // The graph adds no sideways scroll: inside the page, and nothing in it wider than it.
      expect(seen.groupRight).toBeLessThanOrEqual(seen.pageWidth + SUBPIXEL_TOLERANCE);
      expect(seen.frameOverflow).toBeLessThanOrEqual(0);
      console.log(
        `#3660 the plan lane — ?workout=${state}${twice ? ', twice the text size' : ''} — ${viewport.name}: drawing ${seen.drawing.width.toFixed(1)} × ${seen.drawing.height.toFixed(1)} px; numbers ${seen.labels.map((label) => label.text).join(' | ')}; scale ${seen.scale.map((chip) => chip.text).join(' | ')}`,
      );
    });
  }
}

/**
 * #3660 — a second's tick moves now, and writes nothing else. With the
 * snapshot ticking as a ride's does (`rideview-harness.tsx` §`TICKING`: four
 * notifications a second, the clock once), the plan's bands are not written
 * again — not one attribute, not one node — while the now line and the rail
 * move on with the clock. (That they are not even BUILT again is
 * `WorkoutGraph.memo.test.tsx`'s; this is the page a rider has.)
 */
const TICK_WATCH_MS = 2600;

test(`#3660 — a tick moves now and the rail, and writes no band again — ${TABLET_IN_THE_SHELL.name}`, async ({
  page,
}) => {
  await open(page, TABLET_IN_THE_SHELL, '?workout=stepped&tick');
  const seen = await page.evaluate(
    (watched) =>
      new Promise<{
        readonly bandWrites: number;
        readonly nowWrites: number;
        readonly railWrites: number;
        readonly from: string;
        readonly to: string;
      }>((resolve) => {
        const lane = document.querySelector('[data-oyl-lane="plan"]');
        const now = lane?.querySelector('.oyl-workout-graph__now');
        if (!lane || !now) throw new Error('no plan lane');
        const from = now.getAttribute('d') ?? '';
        let bandWrites = 0;
        let nowWrites = 0;
        let railWrites = 0;
        const observer = new MutationObserver((records) => {
          for (const record of records) {
            const target = record.target as Element;
            const name = target.getAttribute('class') ?? '';
            if (record.type === 'childList') {
              const touched = [...record.addedNodes, ...record.removedNodes].some((node) =>
                (node instanceof Element ? (node.getAttribute('class') ?? '') : '').startsWith(
                  'oyl-block-chart__',
                ),
              );
              if (touched) bandWrites += 1;
            } else if (name.startsWith('oyl-block-chart__')) {
              bandWrites += 1;
            } else if (name === 'oyl-workout-graph__now') {
              nowWrites += 1;
            } else if (name === 'oyl-workout-graph__rail-fill') {
              railWrites += 1;
            }
          }
        });
        observer.observe(lane, { attributes: true, childList: true, subtree: true });
        const finish = (): void => {
          observer.disconnect();
          resolve({
            bandWrites,
            nowWrites,
            railWrites,
            from,
            to: lane.querySelector('.oyl-workout-graph__now')?.getAttribute('d') ?? '',
          });
        };
        // Watched in the page for two ticks and a half: a window, not a test timeout.
        window.setTimeout(finish, watched);
      }),
    TICK_WATCH_MS,
  );
  console.log(
    `#3660 a tick — over 2.6 s: ${String(seen.nowWrites)} writes of now, ${String(seen.railWrites)} of the rail, ${String(seen.bandWrites)} of a band`,
  );
  expect(seen.bandWrites).toBe(0);
  expect(seen.nowWrites).toBeGreaterThanOrEqual(2);
  expect(seen.railWrites).toBeGreaterThanOrEqual(2);
  expect(seen.to).not.toBe(seen.from);
});

/**
 * The cased now line, by pixel (SC 1.4.11). It crosses the threshold-zone
 * effort being ridden at 13:50 of `?workout=stepped`, and on both sides of
 * it, beside the `ink` line, is the frame's own `surface` — not the zone's
 * colour, which against `ink` is 1.15:1 in the dark palette. Read at twice
 * the pixel density, so a device pixel lies wholly inside the 1.5 px casing.
 */
test.describe('#3660 — the now line is cased: surface on both sides of it, over a zone', () => {
  test.use({ deviceScaleFactor: 2 });

  for (const theme of THEMES) {
    test(`in the ${theme} palette`, async ({ page }, testInfo) => {
      await page.emulateMedia({ colorScheme: theme });
      await open(page, TABLET, '?workout=stepped');
      const seen = await planNumbers(page);
      const x = (seen.now.left + seen.now.right) / 2;
      // Low in the drawing, inside the effort's bar.
      const y = Math.round(seen.drawing.bottom - 10);
      const left = Math.floor(x) - 8;
      const file = testInfo.outputPath(`now-line-${theme}.png`);
      await page.screenshot({ path: file, clip: { x: left, y, width: 16, height: 1 } });
      const png = decodePng(file);
      const at = (device: number): string => {
        const offset = (device - 2 * left) * 4;
        return `#${[0, 1, 2]
          .map((channel) => (png.data[offset + channel] ?? 0).toString(16).padStart(2, '0'))
          .join('')}`;
      };
      const colours = paletteColours(theme);
      const near = (found: string, expected: string): boolean =>
        contrastRatio(found, expected) < 1.05;
      // The line, and a device pixel wholly inside the casing on either side.
      const line = at(Math.floor(2 * x));
      const before = at(Math.floor(2 * x - 5));
      const after = at(Math.floor(2 * x + 4));
      expect(near(line, colours.ink), `the line is ${line}`).toBe(true);
      expect(near(before, colours.surface), `left of the line is ${before}`).toBe(true);
      expect(near(after, colours.surface), `right of the line is ${after}`).toBe(true);
      // Beyond the casing, the zone's own fill: the line IS over a block.
      const zone = at(Math.floor(2 * x + 9));
      expect(near(zone, colours.surface), `beyond the casing is ${zone}`).toBe(false);
      expect(contrastRatio(colours.ink, colours.surface)).toBeGreaterThanOrEqual(3);
      console.log(
        `#3660 the now line — ${theme}: line ${line}, casing ${before} / ${after}, zone ${zone}`,
      );
    });
  }
});

/*
 * #1430 — Lap and Stop are never neighbours, and the confirmation is not
 * where Stop was.
 *
 * Lap is pressed most often mid-ride, and until #1430 it stood between Pause
 * and Stop. Measured here, at every width this screen is laid out at: the
 * running row is Lap, then Pause (or Resume, paused), then Stop, on ONE line,
 * with the middle control's box between the other two — so a row that wrapped
 * Stop under Lap would fail rather than pass on document order alone. And the
 * second step is not under the first: the centre of *Stop* is not inside *Yes,
 * stop the ride* once the stop is armed, so a double tap on Stop does not
 * confirm it.
 */
interface RowBox {
  readonly name: string;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

async function liveRow(page: Page): Promise<readonly RowBox[]> {
  return page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLButtonElement>(
        '.oyl-ride__group--live .oyl-ride__actions button',
      ),
    ].map((each) => {
      const box = each.getBoundingClientRect();
      return {
        name: (each.textContent ?? '').trim(),
        left: box.left,
        right: box.right,
        top: box.top + window.scrollY,
        bottom: box.bottom + window.scrollY,
      };
    }),
  );
}

for (const viewport of READING_VIEWPORTS) {
  for (const paused of [false, true]) {
    test(`#1430 — Lap and Stop are never neighbours, ${paused ? 'paused' : 'recording'} — ${viewport.name}`, async ({
      page,
    }) => {
      await open(page, viewport, paused ? '?ride=paused' : '');
      const row = await liveRow(page);
      console.log(
        `#1430 ${paused ? 'paused' : 'recording'} — ${viewport.name}: ${row
          .map(
            (each) =>
              `${each.name} ${each.left.toFixed(0)}–${each.right.toFixed(0)} @${each.top.toFixed(0)}`,
          )
          .join(', ')}`,
      );
      expect(row.map((each) => each.name)).toEqual(['Lap', paused ? 'Resume' : 'Pause', 'Stop']);
      const [lap, middle, stop] = row;
      if (lap === undefined || middle === undefined || stop === undefined) {
        throw new Error('the row is not three controls');
      }
      // One line: a wrapped row could put Stop straight under Lap.
      expect(Math.abs(stop.top - lap.top)).toBeLessThanOrEqual(1);
      expect(Math.abs(middle.top - lap.top)).toBeLessThanOrEqual(1);
      // The middle control's box stands between them.
      expect(middle.left).toBeGreaterThanOrEqual(lap.right);
      expect(stop.left).toBeGreaterThanOrEqual(middle.right);
    });
  }

  test(`#1430 — the confirmation is not where Stop was — ${viewport.name}`, async ({ page }) => {
    await open(page, viewport, '?ride=paused');
    const stop = (await liveRow(page)).find((each) => each.name === 'Stop');
    await open(page, viewport, '?ride=armed');
    // #2349: the question's two answers that END the ride. *Keep riding*
    // under a second tap would be harmless, and is not asked about.
    const enders = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLButtonElement>('[data-oyl-end-ride] button')]
        .filter((each) => ['Save ride', 'Discard ride'].includes((each.textContent ?? '').trim()))
        .map((button) => {
          const box = button.getBoundingClientRect();
          return {
            name: (button.textContent ?? '').trim(),
            left: box.left,
            right: box.right,
            top: box.top + window.scrollY,
            bottom: box.bottom + window.scrollY,
          };
        }),
    );
    if (stop === undefined || enders.length !== 2) {
      throw new Error('no Stop on the paused ride, or no Save ride and Discard ride once armed');
    }
    const x = (stop.left + stop.right) / 2;
    const y = (stop.top + stop.bottom) / 2;
    const under = enders
      .filter((box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)
      .map((box) => box.name);
    expect(under, 'a second tap on Stop would land on an answer that ends the ride').toEqual([]);
  });
}

/**
 * #1433 — the zoom: the rider's top two readings at `--oyl-font-size-zoom`.
 *
 * The acceptance criterion is a size a rider can read in a glance of under
 * two seconds, measured at a phone and a tablet. What is measured is the ink
 * of a digit in the font the page loaded — `rideview-harness.tsx`
 * §`digitHeightOf` — against `MetricGrid.tsx` §`ZOOMED_DIGIT_FLOOR_PIXELS`,
 * ISO 15008's 20 arcmin at two metres. Each reading is at the widest it can
 * be (`?readings=widest`, 1888 W) and must still fit its card, and the
 * top-ranked one — the reading the zoom exists for — must be on the first
 * screen, clear of the bars. The second is published, and on the shortest
 * phone it is below the fold, where a rider scrolls to it.
 *
 * ⚠️ **Not the first at 320×568, where it is published and not held.** There
 * the zoom has a line of its own under Lap, Pause and Stop, and the first card
 * ended 2.6 px above the fold in the pinned Chromium on a Mac — a margin the
 * CI runner's wider system fonts in the controls above it can take away.
 */
const ZOOM_VIEWPORTS: readonly Viewport[] = [
  { name: 'the narrowest phone — 320×568', width: 320, height: 568 },
  { name: 'a phone — 360×800', width: 360, height: 800 },
  { name: 'a phone — 412×915', width: 412, height: 915 },
  TABLET_UPRIGHT_IN_THE_SHELL,
  SMALL_TABLET_IN_THE_SHELL,
  TABLET_IN_THE_SHELL,
];

for (const viewport of ZOOM_VIEWPORTS) {
  test(`#1433 — zoomed, the top two readings are drawn to the glance floor and fit their cards${viewport.height <= 568 ? '' : ', and the first is on the screen'} — ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    await open(page, viewport, '?readings=widest&zoom=on');
    const seen = await measure(page);
    const fold = viewport.height - insetsOf(viewport).bottom;
    const note = seen.readings
      .map(
        (each) =>
          `${each.label}: digit ${each.digitHeight.toFixed(1)} px (floor ${ZOOMED_DIGIT_FLOOR_PIXELS.toFixed(1)}), ` +
          `${each.reading.width.toFixed(0)} px in ${each.card.width.toFixed(0)} px, ` +
          `${(fold - each.card.bottom).toFixed(1)} px above the fold`,
      )
      .join('; ');
    testInfo.annotations.push({ type: '#1433 zoomed readings', description: note });
    console.log(`#1433 — zoomed — ${viewport.name} — ${note}`);

    expect(
      seen.readings.map((each) => each.label),
      note,
    ).toEqual(['Power', 'Cadence']);
    for (const each of seen.readings) {
      expect(each.digitHeight, note).toBeGreaterThanOrEqual(ZOOMED_DIGIT_FLOOR_PIXELS);
      expect(each.spill, `${each.label} spills out of its card — ${note}`).toBeLessThanOrEqual(0);
      expect(each.reading.right, `${each.label} — ${note}`).toBeLessThanOrEqual(
        each.contentRight + SUBPIXEL_TOLERANCE,
      );
    }
    if (viewport.height <= 568) return;
    const first = seen.readings[0];
    expect(first?.card.top ?? -1, note).toBeGreaterThanOrEqual(insetsOf(viewport).top);
    expect(first?.card.bottom ?? Infinity, note).toBeLessThanOrEqual(fold + SUBPIXEL_TOLERANCE);
  });
}

test('#1433 — the control — unzoomed, a reading’s digit is under the glance floor', async ({
  page,
}) => {
  // The apparatus: the same measurement over the ordinary metric size must
  // fail the floor, or "every zoomed digit clears it" would be as true of a
  // measurement that returned anything large.
  await open(page, { name: 'a phone — 412×915', width: 412, height: 915 }, '?readings=widest');
  const seen = await measure(page);
  expect(seen.readings).toHaveLength(4);
  for (const each of seen.readings) {
    expect(each.digitHeight).toBeGreaterThan(0);
    expect(each.digitHeight).toBeLessThan(ZOOMED_DIGIT_FLOOR_PIXELS);
  }
});

/**
 * #2302: a cadence drill's advisory cue, one line under "Now:" in the running
 * workout's section — at a phone, a tablet upright in the shell and the
 * 1024×600 tablet, in both palettes. The line is on the screen without a
 * horizontal scroll, after the block it belongs to and before the trainer's
 * line, and its ink meets {@link AA_TEXT} on what it is painted over. Each
 * case attaches a screenshot for the owner's approval (the issue's own
 * criterion), which the gate itself cannot give.
 */
const CADENCE_VIEWPORTS: readonly Viewport[] = [
  { name: 'a phone — 390×844', width: 390, height: 844 },
  TABLET_UPRIGHT_IN_THE_SHELL,
  { name: 'a 1024×600 tablet', width: 1024, height: 600 },
];

for (const viewport of CADENCE_VIEWPORTS) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`#2302 — a cadence cue under Now:, on the screen and legible — ${viewport.name} — ${scheme}`, async ({
      page,
    }, testInfo) => {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, viewport, '?workout=cadence');
      const line = page.locator('[data-oyl-cadence-cue]');
      await expect(line).toHaveText('Cadence cue: 60–65 rpm');
      await line.scrollIntoViewIfNeeded();

      const seen = await page.evaluate(() => {
        const cue = document.querySelector('[data-oyl-cadence-cue]');
        const paragraphs = [...(cue?.parentElement?.querySelectorAll(':scope > p') ?? [])];
        const at = (start: string): number =>
          paragraphs.findIndex((each) => each.textContent?.startsWith(start) === true);
        let behind: Element | null = cue;
        let background = 'rgba(0, 0, 0, 0)';
        while (behind !== null) {
          background = getComputedStyle(behind).backgroundColor;
          if (!background.startsWith('rgba') || !background.endsWith(', 0)')) break;
          behind = behind.parentElement;
        }
        const box = cue?.getBoundingClientRect();
        return {
          left: box?.left ?? -1,
          right: box?.right ?? Infinity,
          height: box?.height ?? 0,
          now: at('Now: '),
          cue: at('Cadence cue: '),
          holding: at('Holding '),
          colour: cue === null ? '' : getComputedStyle(cue).color,
          background,
          scrollWidth: document.documentElement.scrollWidth,
        };
      });

      // Under the block it belongs to, before what the trainer holds.
      expect(seen.now).toBeGreaterThanOrEqual(0);
      expect(seen.cue).toBe(seen.now + 1);
      expect(seen.holding).toBe(seen.cue + 1);
      expect(seen.left).toBeGreaterThanOrEqual(0);
      expect(seen.right).toBeLessThanOrEqual(viewport.width + SUBPIXEL_TOLERANCE);
      expect(seen.height).toBeGreaterThan(0);
      expect(seen.scrollWidth).toBeLessThanOrEqual(viewport.width);
      const ratio = contrastRatio(hexOf(seen.colour), hexOf(seen.background));
      const note = `${seen.colour} on ${seen.background}: ${ratio.toFixed(2)}:1 — ${viewport.name}, ${scheme}`;
      testInfo.annotations.push({ type: '#2302 contrast', description: note });
      console.log(`#2302 — the cadence cue — ${note}`);
      expect(ratio, note).toBeGreaterThanOrEqual(AA_TEXT);

      await testInfo.attach(
        `cadence-cue-${String(viewport.width)}x${String(viewport.height)}-${scheme}`,
        { body: await page.screenshot(), contentType: 'image/png' },
      );
    });
  }
}

/*
 * #2307, the owner's ruling of 2026-11-07 (f): after a ramp test the offer's
 * two answers, *Set my threshold to 269 W* and *Keep 250 W* (D2, #3834),
 * wrapped unevenly on a phone, one long and one short. They are the same
 * width now: stacked, each the offer's full width, where two do not fit.
 */
test('#2307 — the threshold offer’s two answers are the same width on a phone, 412×915', async ({
  page,
}) => {
  await open(page, { name: 'a phone — 412×915', width: 412, height: 915 }, '?ride=saved&test=ramp');
  const offer = page.locator('[data-oyl-threshold-offer]');
  await expect(offer).toBeVisible();
  const seen = await offer.evaluate((section) => {
    const width = (element: Element | null): number => element?.getBoundingClientRect().width ?? 0;
    const buttons = [...section.querySelectorAll('button')];
    return {
      names: buttons.map((each) => each.textContent),
      widths: buttons.map(width),
      tops: buttons.map((each) => each.getBoundingClientRect().top),
      row: width(buttons[0]?.parentElement ?? null),
    };
  });
  // D2, #3834: *Keep* names the threshold the rider has now (the harness's 250 W).
  expect(seen.names).toEqual(['Set my threshold to 269 W', 'Keep 250 W']);
  const [set = 0, keep = 0] = seen.widths;
  expect(Math.abs(set - keep)).toBeLessThanOrEqual(1);
  // Stacked on a phone, each the row's full width.
  expect(seen.tops[1] ?? 0).toBeGreaterThan(seen.tops[0] ?? 0);
  expect(set).toBeGreaterThanOrEqual(seen.row - 1);
});

/*
 * #3687 — the threshold result made complete: a reading, three facts, the
 * two answers and when to test again; an "at least"; and "No estimate this
 * time" with its way on. At each size the issue names, in each state: one
 * primary (*Set my threshold to N W*, Owner decision D2 #3834, or with no
 * estimate the way on, D3 #3835), *Done* in view, the two
 * answers are the same width (stacked on a phone), no sentence of the offer
 * is clipped, and every button and link in it is at least 48 × 48 CSS px.
 */
const RESULT_SIZES = [
  { viewport: TABLET, text: 1 },
  { viewport: PHONE_UPRIGHT, text: 1 },
  { viewport: { name: 'a small tablet — 1024×600', width: 1024, height: 600 }, text: 1 },
  { viewport: { ...TABLET, name: 'a landscape tablet at 200 % text — 1280×800' }, text: 2 },
] as const;

for (const state of ['ramp', 'at-least', 'refused'] as const) {
  for (const { viewport, text } of RESULT_SIZES) {
    test(`#3687 — the threshold result (${state}) — one primary, Done in view, 48 px targets, nothing clipped — ${viewport.name}`, async ({
      page,
    }) => {
      await open(page, viewport, `?ride=saved&test=${state}`);
      if (text === 2) {
        await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      }
      const offer = page.locator('[data-oyl-threshold-offer]');
      await expect(offer).toBeVisible();
      const seen = await page.evaluate((selector) => {
        const primaries = [...document.querySelectorAll<HTMLElement>(selector)];
        const section = document.querySelector('[data-oyl-threshold-offer]');
        const box = (element: Element) => element.getBoundingClientRect();
        return {
          primaries: primaries.map((each) => ({
            name: each.textContent ?? '',
            top: box(each).top,
            bottom: box(each).bottom,
          })),
          targets: [...(section?.querySelectorAll('button, a') ?? [])].map((each) => ({
            name: each.textContent ?? '',
            width: box(each).width,
            height: box(each).height,
          })),
          answers: [
            ...(section?.querySelectorAll('.oyl-threshold-offer__answers button') ?? []),
          ].map((each) => ({ width: box(each).width, top: box(each).top })),
          clipped: [...(section?.querySelectorAll('p, dt, dd, h3') ?? [])]
            .filter((each) => each.scrollWidth > each.clientWidth + 1)
            .map((each) => each.textContent ?? ''),
          sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          viewportHeight: window.innerHeight,
        };
      }, PRIMARY_BUTTON_SELECTOR);

      expect(seen.primaries).toHaveLength(1);
      if (state === 'refused') {
        // Owner decision D3 (#3835): with no estimate, the offer's first way
        // on is the one primary and *Done* steps down beside it.
        const inOffer = await page
          .locator(`[data-oyl-threshold-offer] ${PRIMARY_BUTTON_SELECTOR}`)
          .count();
        expect(inOffer, 'the way on is not the primary').toBe(1);
        expect(
          await page
            .getByRole('button', { name: 'Done', exact: true })
            .evaluate((button) => button.classList.contains('oyl-button--secondary')),
          'Done did not step down',
        ).toBe(true);
      } else {
        // Owner decision D2 (#3834), superseding #3687's *Done* as the primary:
        // *Set my threshold to N W* is the one primary, and *Done* steps down.
        expect(seen.primaries.map((each) => each.name)).toEqual([
          `Set my threshold to ${state === 'ramp' ? '269' : '375'} W`,
        ]);
        expect(
          await page
            .getByRole('button', { name: 'Done', exact: true })
            .evaluate((button) => button.classList.contains('oyl-button--secondary')),
          'Done did not step down',
        ).toBe(true);
        // D2's tablet check, "one tap sets it": on the owner's tablet *Set* is
        // on the first screen, the answers drawn before the facts that explain them.
        if (viewport === TABLET && text === 1) {
          const set = seen.primaries[0];
          expect(set?.bottom ?? Infinity, 'Set is below the fold').toBeLessThanOrEqual(
            seen.viewportHeight,
          );
          expect(set?.top ?? -1, 'Set is above the viewport').toBeGreaterThanOrEqual(0);
        }
      }
      // The offer is drawn after Done, so however tall it is it cannot push Done down.
      const doneButton = page.getByRole('button', { name: 'Done', exact: true });
      expect(
        await doneButton.evaluate(
          (button) =>
            (button.compareDocumentPosition(
              document.querySelector('[data-oyl-threshold-offer]') as Node,
            ) &
              Node.DOCUMENT_POSITION_FOLLOWING) !==
            0,
        ),
        'the offer comes before Done',
      ).toBe(true);
      // In view as the screen opens at 100 % text; at 200 % the header and
      // the ride controls above it fill the first screen in any state (the
      // same 1501 px with the offer at its shortest), so it is one scroll away.
      if (text === 2) await doneButton.scrollIntoViewIfNeeded();
      const done = await doneButton.boundingBox();
      expect(done?.y ?? -1, 'Done is above the viewport').toBeGreaterThanOrEqual(0);
      expect(
        (done?.y ?? 0) + (done?.height ?? Infinity),
        'Done is below the fold',
      ).toBeLessThanOrEqual(seen.viewportHeight);
      expect(seen.targets.length, 'the offer has nothing to press').toBeGreaterThan(0);
      for (const target of seen.targets) {
        expect(target.width, `“${target.name}” is under 48 px wide`).toBeGreaterThanOrEqual(48);
        expect(target.height, `“${target.name}” is under 48 px high`).toBeGreaterThanOrEqual(48);
      }
      if (state !== 'refused') {
        const [set, keep] = seen.answers;
        expect(Math.abs((set?.width ?? 0) - (keep?.width ?? -10))).toBeLessThanOrEqual(1);
        if (viewport.width <= 412) expect(keep?.top ?? 0).toBeGreaterThan(set?.top ?? 0);
      }
      expect(seen.clipped, 'a sentence of the offer is clipped').toEqual([]);
      expect(seen.sideways, 'the page scrolls sideways').toBeLessThanOrEqual(0);
    });
  }
}

/*
 * #3626, the owner's ruling of 2026-12-02: a stopped ramp test whose estimate
 * is not answered keeps its card and offer when a workout is opened over it,
 * so the workout list stands beside them. The first *Ride* must still clear
 * the fold floor (#669, #1329) at the owner's tablet, bare and in the shell,
 * and the estimate is drawn once — under its card, not again beside it.
 */
for (const viewport of [TABLET, TABLET_IN_THE_SHELL]) {
  test(`#3626 — a saved ramp test with its offer open, and the workout list — the first Ride clears the fold — ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    await open(page, viewport, '?ride=saved&test=ramp');
    await expect(page.getByRole('button', { name: STARTS_A_WORKOUT })).toBeVisible();
    const seen = await measure(page);
    expect(seen.resultCard, 'the result card did not render').toBeDefined();
    expect(await page.locator('[data-oyl-threshold-offer]').count()).toBe(1);
    const first = seen.controls.find((each) => each.group === 'trainer' && startsAWorkout(each));
    if (first === undefined) throw new Error('no Ride control on the page');
    expect(first.name).toBe(STARTS_A_WORKOUT);
    const margin = foldMargin(first.box.bottom, viewport);
    const note = `the first Ride ${margin.toFixed(1)} px above the fold beside a saved ramp test and its open offer`;
    testInfo.annotations.push({ type: '#3626', description: note });
    console.log(`#3626 — ${viewport.name} — ${note}`);
    expect(seen.scrollY).toBe(0);
    expect(onScreen(first, viewport), describeControl(first)).toBe(true);
    expect(margin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
  });
}

/**
 * #3658 — the block being ridden as a card of large readings (the Now card,
 * `workout/WorkoutNow.tsx`): the target the trainer confirmed and the time
 * left in the block at the `metric` size, under *End workout* and the
 * notices (#605's order).
 *
 * Three things are held, each with a control that must fail:
 *
 * - **The fold.** In every `?workout=` state of this harness, at the owner's
 *   tablet in the shell and the 4:3 one, *End workout* is exactly where it is
 *   with the section drawn as `main` drew it (`nowCardAsBefore`, measured in
 *   the same page) — the card is AFTER it, so it cannot move it — and clears
 *   {@link FOLD_MARGIN_PIXELS}. Both margins are published.
 * - **The digit.** Both readings' digits are as tall as the live Power
 *   reading's beside them — the `metric` step, measured in the font the page
 *   loaded (`digitHeightOf`, as #1433's glance floor is) — on one line each,
 *   side by side, inside the card. The control draws them at a menu fact's
 *   size and must fall under it.
 *
 *   ⚠️ **Not 48 px.** #3658 asked for `metric` readings AND digits at least
 *   48 px tall at 1280×800; the `metric` step (3.815 rem, 61 px) draws an `8`
 *   43.5 px tall in the bundled display face in the pinned Chromium, so the
 *   two cannot both hold. The size the issue named is kept, the digit is
 *   published, and the floor is the Power reading's own digit, which is the
 *   issue's complaint (a quarter of the power reading's height) answered.
 * - **Reflow** (SC 1.4.4, 1.4.10). At 390×844, at the ordinary text size and
 *   at twice it, with the widest values (`?workout=widest`: `1888 W` and
 *   `1:39:59`), the card spills nothing, no value wraps, and the card stays
 *   inside its column. The page itself scrolls sideways at twice the text
 *   size on `main` already (the wordmark and the navigation), which is not
 *   this card's and is not held here. The control takes the container query
 *   out (two readings side by side at any width, not allowed to wrap) and
 *   must spill at twice the text size.
 */

/** Every `?workout=` state this harness draws a running workout in. */
const NOW_WORKOUT_STATES = [
  'running',
  'eased',
  'hold',
  'cadence',
  'holding',
  'raised',
  'paused',
  'paused-hold',
  'refused',
  'lost',
  'stepped',
  // #3664: the countdown's line, in the card's last ten seconds of a block.
  'countdown',
  'widest',
  'replan',
  'replan-applied',
  'replan-kept',
  'replan-discarded',
  'replan-on',
  'replan-off',
] as const;

/** The live Power reading's digit, measured as the Now card's are. */
async function powerDigit(page: Page): Promise<number> {
  const power = (await measure(page)).readings.find((each) => each.label === 'Power');
  if (power === undefined) throw new Error('no Power reading on the Ride screen');
  return power.digitHeight;
}

for (const viewport of [TABLET_IN_THE_SHELL, SMALL_TABLET_IN_THE_SHELL]) {
  test(`#3658 — End workout is where main put it, in every workout state, and clears the fold — ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    const notes: string[] = [];
    for (const state of NOW_WORKOUT_STATES) {
      await open(page, viewport, `?workout=${state}`);
      const seen = await measure(page);
      const end = seen.controls.find((each) => each.name === 'End workout and save');
      expect(end, `?workout=${state}`).toBeDefined();
      expect(seen.workoutNow, `?workout=${state} drew no Now card`).toBeDefined();
      // The card is under the control, never beside or over it.
      expect(seen.workoutNow?.box.top ?? -Infinity).toBeGreaterThanOrEqual(
        (end?.box.bottom ?? Infinity) - SUBPIXEL_TOLERANCE,
      );
      await page.evaluate(() => {
        window.__oylRideView?.nowCardAsBefore();
      });
      const before = await measure(page);
      const was = before.controls.find((each) => each.name === 'End workout and save');
      expect(before.workoutNow, 'the control left a Now card').toBeUndefined();
      const margin = foldMargin(end?.box.bottom ?? Infinity, viewport);
      const mainMargin = foldMargin(was?.box.bottom ?? Infinity, viewport);
      notes.push(`${state} ${margin.toFixed(1)} px (as main ${mainMargin.toFixed(1)})`);
      expect(end?.box.bottom, `?workout=${state}`).toBeCloseTo(was?.box.bottom ?? -1, 1);
      expect(margin, `?workout=${state}`).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
    }
    const note = `End workout above the fold — ${notes.join('; ')}`;
    testInfo.annotations.push({ type: '#3658 End workout margins', description: note });
    console.log(`#3658 — ${viewport.name} — ${note}`);
  });

  for (const state of ['stepped', 'widest'] as const) {
    test(`#3658 — the target and the time left are drawn as large as the Power reading, side by side — ?workout=${state} — ${viewport.name}`, async ({
      browser,
    }, testInfo) => {
      const page = await sharedRideView(browser, viewport, `?workout=${state}`);
      const now = (await measure(page)).workoutNow;
      if (now === undefined) throw new Error(`no Now card at ?workout=${state}`);
      const floor = await powerDigit(page);
      const note =
        now.readings
          .map(
            (each) =>
              `${each.label} "${each.value}": digit ${each.digitHeight.toFixed(1)} px, ` +
              `${each.box.width.toFixed(0)} px wide, ${String(each.lines)} line(s)`,
          )
          .join('; ') +
        `; Power's digit ${floor.toFixed(1)} px; card ${now.box.width.toFixed(0)} px`;
      testInfo.annotations.push({ type: '#3658 Now readings', description: note });
      console.log(`#3658 — ${viewport.name} — ?workout=${state} — ${note}`);

      expect(now.readings.map((each) => [each.label, each.value])).toEqual(
        state === 'stepped'
          ? [
              ['Target', '263'],
              ['Left in this block', '1:10'],
            ]
          : [
              ['Target', '1888'],
              ['Left in this block', '1:39:59'],
            ],
      );
      expect(floor, note).toBeGreaterThan(0);
      for (const each of now.readings) {
        expect(each.digitHeight, note).toBeGreaterThanOrEqual(floor - 0.1);
        expect(each.lines, note).toBe(1);
        expect(each.box.right, note).toBeLessThanOrEqual(now.contentRight + SUBPIXEL_TOLERANCE);
      }
      expect(now.spill, note).toBeLessThanOrEqual(0);
      if (state === 'stepped') {
        // The trainer column's width holds two: one row.
        const [target, left] = now.readings;
        expect(Math.abs((target?.box.top ?? 0) - (left?.box.top ?? Infinity)), note).toBeLessThan(
          2,
        );
      }
    });
  }
}

test(`#3658 — the control — at a menu fact's size the readings' digits are under the Power reading's — ${TABLET_IN_THE_SHELL.name}`, async ({
  page,
}) => {
  await open(page, TABLET_IN_THE_SHELL, '?workout=stepped');
  await page.evaluate(() => {
    window.__oylRideView?.nowReadingsAtFactSize();
  });
  const now = (await measure(page)).workoutNow;
  const floor = await powerDigit(page);
  expect(now?.readings).toHaveLength(2);
  for (const each of now?.readings ?? []) {
    expect(each.digitHeight).toBeGreaterThan(0);
    expect(each.digitHeight).toBeLessThan(floor - 0.1);
  }
});

const PHONE_390: Viewport = { name: 'a phone — 390×844', width: 390, height: 844 };

for (const scale of [1, 2] as const) {
  for (const state of ['stepped', 'widest'] as const) {
    test(`#3658 — the Now card reflows at ${String(scale * 100)} % text: nothing spills, no value wraps — ?workout=${state} — ${PHONE_390.name}`, async ({
      page,
    }, testInfo) => {
      await open(page, PHONE_390, `?workout=${state}`);
      if (scale !== 1) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      const seen = await measure(page);
      const now = seen.workoutNow;
      if (now === undefined) throw new Error(`no Now card at ?workout=${state}`);
      const column = seen.groups.trainer;
      const note =
        now.readings
          .map(
            (each) =>
              `${each.label} "${each.value}": ${each.box.width.toFixed(0)} px, ` +
              `right ${each.box.right.toFixed(0)}, digit ${each.digitHeight.toFixed(1)} px, ` +
              `${String(each.lines)} line(s)`,
          )
          .join('; ') +
        `; card ${now.box.left.toFixed(0)}–${now.box.right.toFixed(0)}, content right ` +
        `${now.contentRight.toFixed(0)}; column ${column?.left.toFixed(0) ?? '?'}–${column?.right.toFixed(0) ?? '?'}`;
      testInfo.annotations.push({
        type: `#3658 Now card at ${String(scale * 100)} %`,
        description: note,
      });
      console.log(
        `#3658 — ${PHONE_390.name} at ${String(scale * 100)} % — ?workout=${state} — ${note}`,
      );

      expect(column, 'no trainer column').toBeDefined();
      expect(now.spill, note).toBeLessThanOrEqual(0);
      expect(now.box.left, note).toBeGreaterThanOrEqual(
        (column?.left ?? Infinity) - SUBPIXEL_TOLERANCE,
      );
      expect(now.box.right, note).toBeLessThanOrEqual(
        (column?.right ?? -Infinity) + SUBPIXEL_TOLERANCE,
      );
      for (const each of now.readings) {
        expect(each.lines, note).toBe(1);
        expect(each.box.right, note).toBeLessThanOrEqual(now.contentRight + SUBPIXEL_TOLERANCE);
      }
    });
  }
}

test(`#3658 — the control — with the readings side by side at any width, one passes the card's edge at 200 % text — ${PHONE_390.name}`, async ({
  page,
}) => {
  await open(page, PHONE_390, '?workout=widest');
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  await page.evaluate(() => {
    window.__oylRideView?.nowReadingsSideBySide();
  });
  const now = (await measure(page)).workoutNow;
  if (now === undefined) throw new Error('no Now card at ?workout=widest');
  const past = now.readings.filter(
    (each) => each.box.right > now.contentRight + SUBPIXEL_TOLERANCE || each.lines > 1,
  );
  expect(past.length + Math.max(0, now.spill)).toBeGreaterThan(0);
});

/**
 * #3664 — the countdown's line does not move anything. `?workout=countdown`
 * is `?workout=stepped` 7 s before its block ends: the same card, the same
 * next step, and its Next line reading "Next in 0:07" with the seconds at the
 * `lead` size. Loaded one after the other, the card is the same height within
 * a pixel and *End workout* has not moved — at the owner's tablet in the
 * shell, at a phone, and at a phone with twice the text size.
 */
for (const [viewport, scale] of [
  [TABLET_IN_THE_SHELL, 1],
  [PHONE_390, 1],
  [PHONE_390, 2],
] as const) {
  test(`#3664 — the countdown keeps the Now card’s height, and End workout where it was — ${String(scale * 100)} % text — ${viewport.name}`, async ({
    page,
  }) => {
    const seen = async (state: 'stepped' | 'countdown') => {
      await open(page, viewport, `?workout=${state}`);
      if (scale !== 1) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      const measured = await measure(page);
      const line = await page.evaluate(() => {
        const next = document.querySelector('[data-oyl-workout-now] .oyl-workout-now__next');
        if (next === null) return undefined;
        const box = next.getBoundingClientRect();
        return {
          text: (next.textContent ?? '').replace(/\s+/g, ' ').trim(),
          height: box.height,
          countdown: next.hasAttribute('data-oyl-countdown'),
        };
      });
      return {
        card: measured.workoutNow?.box,
        end: measured.controls.find((each) => each.name === 'End workout and save')?.box,
        line,
      };
    };
    const before = await seen('stepped');
    const during = await seen('countdown');
    console.log(
      `#3664 — ${viewport.name} at ${String(scale * 100)} %: card ${before.card?.height.toFixed(1) ?? '?'} px, counting down ${during.card?.height.toFixed(1) ?? '?'} px; Next line ${before.line?.height.toFixed(1) ?? '?'} and ${during.line?.height.toFixed(1) ?? '?'} px: “${during.line?.text ?? ''}”`,
    );
    expect(before.line?.countdown).toBe(false);
    expect(during.line?.countdown).toBe(true);
    expect(during.line?.text).toBe('Next in 0:07: 2 min at 55% · 138 W');
    expect(before.card).toBeDefined();
    expect(
      Math.abs((during.card?.height ?? 0) - (before.card?.height ?? Infinity)),
    ).toBeLessThanOrEqual(1);
    expect(
      Math.abs((during.line?.height ?? 0) - (before.line?.height ?? Infinity)),
    ).toBeLessThanOrEqual(1);
    expect(during.end?.bottom).toBeCloseTo(before.end?.bottom ?? -1, 1);
  });
}

/**
 * #3681 — a threshold test's protocol sentence, above *"Now: …"* in the
 * running workout's section (`rideview.html?workout=ramp-test`, the ramp's
 * effort against 237 W, whose "about" sentence is the longer of the two).
 *
 * Held at the three sizes the issue names: the landscape tablet inside the
 * Android shell, an upright phone, and that tablet with the root text size at
 * 200 %. At each, the sentence wraps inside its own box and is not clipped,
 * and every ride control on the screen (Pause, Stop, End workout and the
 * rest outside the sensors group) ends no closer to the fold than
 * {@link FOLD_MARGIN_PIXELS} wherever it did so with the sentence absent
 * (`?workout=running`, the same section with no test): the sentence may not
 * push a control that cleared the fold past it.
 */
const PROTOCOL_SIZES: readonly { readonly viewport: Viewport; readonly text200: boolean }[] = [
  { viewport: TABLET_IN_THE_SHELL, text200: false },
  { viewport: { name: 'a phone upright — 390×844', width: 390, height: 844 }, text200: false },
  { viewport: TABLET_IN_THE_SHELL, text200: true },
];

interface ProtocolSeen {
  readonly text: string;
  readonly box: Box | undefined;
  readonly clipped: boolean;
  readonly lines: number;
  readonly nextText: string;
}

async function protocolLine(page: Page): Promise<ProtocolSeen> {
  return page.evaluate(() => {
    const line = document.querySelector<HTMLElement>('[data-oyl-test-protocol]');
    if (line === null) return { text: '', box: undefined, clipped: false, lines: 0, nextText: '' };
    const rect = line.getBoundingClientRect();
    const height = Number.parseFloat(getComputedStyle(line).lineHeight);
    return {
      text: line.textContent ?? '',
      box: {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      },
      clipped: line.scrollWidth > line.clientWidth + 1 || line.scrollHeight > line.clientHeight + 1,
      lines: Number.isFinite(height) && height > 0 ? Math.round(rect.height / height) : 0,
      nextText: line.nextElementSibling?.textContent ?? '',
    };
  });
}

/** Each ride control by name, with its margin to the fold. */
function controlMargins(seen: RideViewMeasurement, viewport: Viewport): Map<string, number> {
  return new Map(
    seen.controls
      .filter((each) => each.group !== 'sensors')
      .map((each) => [each.name, foldMargin(each.box.bottom, viewport)]),
  );
}

test.describe('a threshold test’s protocol sentence — #3681', () => {
  for (const { viewport, text200 } of PROTOCOL_SIZES) {
    const size = `${viewport.name}${text200 ? ', text 200 %' : ''}`;
    test(`wraps whole above “Now:”, and pushes no ride control past the fold — ${size}`, async ({
      page,
    }, testInfo) => {
      const load = async (query: string): Promise<RideViewMeasurement> => {
        await open(page, viewport, query);
        if (text200) {
          await page.evaluate(() => {
            document.documentElement.style.fontSize = '200%';
          });
        }
        return measure(page);
      };

      const without = controlMargins(await load('?workout=running'), viewport);
      const seen = await load('?workout=ramp-test');
      const line = await protocolLine(page);
      const withIt = controlMargins(seen, viewport);

      // The apparatus: the sentence is there, and so are the controls measured.
      expect(line.text).toBe("Ramp: about +14 W each minute. Ride until you can't hold it.");
      expect([...withIt.keys()]).toEqual(expect.arrayContaining(['Pause', 'Stop']));
      expect(line.nextText).toMatch(/^Now: /);

      // Whole: inside the viewport across, and nothing cut off.
      expect(line.clipped).toBe(false);
      expect(line.box?.left ?? -1).toBeGreaterThanOrEqual(0);
      expect(line.box?.right ?? Infinity).toBeLessThanOrEqual(viewport.width + SUBPIXEL_TOLERANCE);

      const pushed = [...withIt].filter(
        ([name, margin]) =>
          (without.get(name) ?? -Infinity) >= FOLD_MARGIN_PIXELS && margin < FOLD_MARGIN_PIXELS,
      );
      const note =
        `the sentence ${(line.box?.height ?? 0).toFixed(0)} px, ${String(line.lines)} line(s); ` +
        [...withIt]
          .map(
            ([name, margin]) =>
              `${name} ${margin.toFixed(1)} px (${(without.get(name) ?? Number.NaN).toFixed(1)} without)`,
          )
          .join(', ');
      testInfo.annotations.push({
        type: 'protocol sentence, margins to the fold',
        description: note,
      });
      console.log(`#3681 protocol sentence — ${size}: ${note}`);
      expect(
        pushed.map(([name, margin]) => `${name} ${margin.toFixed(1)} px`),
        note,
      ).toEqual([]);
    });
  }
});

/**
 * #3677 — *Stop the test*, the one control a threshold test has, in the ramp's
 * effort (`rideview.html?workout=ramp-test`). At each size: a 48 × 48 CSS px
 * target, nothing this screen draws over it, and its margin to the fold
 * published. At the landscape tablet in the Android shell it clears the fold
 * by {@link FOLD_MARGIN_PIXELS}; at an upright phone and at 200 % text the
 * running workout's section is below the fold on `main` already (*End
 * workout* there: −174.9 and −358.1 px on a Mac), so the margin is published
 * and the control is held to be reachable and uncovered once scrolled to, and
 * no further — see the pull request's "Deferred".
 */
test.describe('Stop the test — #3677', () => {
  for (const { viewport, text200 } of PROTOCOL_SIZES) {
    const size = `${viewport.name}${text200 ? ', text 200 %' : ''}`;
    test(`a 48 px target nothing covers, and its margin to the fold — ${size}`, async ({
      page,
    }, testInfo) => {
      await open(page, viewport, '?workout=ramp-test');
      if (text200) {
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '200%';
        });
      }
      const stop = page.getByRole('button', { name: 'Stop the test', exact: true });
      await expect(stop).toHaveCount(1);
      await expect(stop).toHaveAccessibleDescription(
        'Press when you cannot hold the target. A ramp ends when you stop, so your result counts.',
      );
      const before = await stop.boundingBox();
      if (before === null) throw new Error('Stop the test has no box');
      const margin = foldMargin(before.y + before.height, viewport);
      const note = `Stop the test ends ${margin.toFixed(1)} px above the fold, ${before.width.toFixed(0)} × ${before.height.toFixed(0)} px`;
      testInfo.annotations.push({ type: 'Stop the test, margin to the fold', description: note });
      console.log(`#3677 Stop the test — ${size}: ${note}`);

      expect(before.width).toBeGreaterThanOrEqual(RIDE_TIME_TARGET_PIXELS - SUBPIXEL_TOLERANCE);
      expect(before.height).toBeGreaterThanOrEqual(RIDE_TIME_TARGET_PIXELS - SUBPIXEL_TOLERANCE);
      if (viewport === TABLET_IN_THE_SHELL && !text200) {
        expect(margin, note).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
      }

      // Nothing this screen can show is over it: the topmost element at its
      // centre is the control, once it is on the screen.
      await stop.scrollIntoViewIfNeeded();
      const onTop = await stop.evaluate((button) => {
        const box = button.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return hit !== null && (hit === button || button.contains(hit));
      });
      expect(onTop, note).toBe(true);
    });
  }
});

/**
 * #3685 — a threshold test's cue line has its height RESERVED: the 20-minute
 * effort with the longest cue on the list (`?workout=twenty-test-cue`,
 * "Twenty minutes start now, at your pace.") and with none
 * (`?workout=twenty-test`). *Stop the
 * test*'s top edge, and the line under the cue, are at the same `y` both
 * times, and the cue is not clipped. At the three sizes #3681 measures.
 * #3766: the time left in the test is the card's first reading now, above the
 * cue, so the line measured under it is the one that follows it ("Now: …").
 */
test.describe('a threshold test’s cue line — #3685', () => {
  for (const { viewport, text200 } of PROTOCOL_SIZES) {
    const size = `${viewport.name}${text200 ? ', text 200 %' : ''}`;
    test(`moves nothing when a cue appears, and is not clipped — ${size}`, async ({ page }) => {
      const measure = async (
        query: string,
      ): Promise<{
        readonly stop: number;
        readonly under: number;
        readonly cue: string;
        readonly clipped: boolean;
      }> => {
        await open(page, viewport, query);
        if (text200) {
          await page.evaluate(() => {
            document.documentElement.style.fontSize = '200%';
          });
        }
        // Its PLACE in the page (#3739): where the control is drawn while
        // that place is under the fold is the dock's, and the reserved height
        // is what holds the place.
        const stop = await page
          .getByRole('button', { name: 'Stop the test', exact: true })
          .locator('xpath=ancestor::*[@data-oyl-dock-place][1]')
          .boundingBox();
        const under = await page.locator('[data-oyl-test-cue] + *').boundingBox();
        if (stop === null || under === null) {
          throw new Error('no Stop the test or no line under the cue');
        }
        const line = page.locator('[data-oyl-test-cue]');
        return {
          stop: stop.y,
          under: under.y,
          cue: (await page.locator('[data-oyl-test-cue-text]').textContent()) ?? '',
          clipped: await line.evaluate(
            (element) =>
              element.scrollHeight > element.clientHeight + 1 ||
              element.scrollWidth > element.clientWidth + 1,
          ),
        };
      };
      const none = await measure('?workout=twenty-test');
      const cue = await measure('?workout=twenty-test-cue');
      console.log(
        `#3685 cue line — ${size}: Stop the test at ${none.stop.toFixed(1)} / ${cue.stop.toFixed(1)}, ` +
          `the line under it at ${none.under.toFixed(1)} / ${cue.under.toFixed(1)} (no cue / cue)`,
      );
      expect(none.cue).toBe('');
      expect(cue.cue).toBe('Twenty minutes start now, at your pace.');
      expect(cue.stop).toBeCloseTo(none.stop, 0);
      expect(cue.under, 'the line under the cue moved').toBeCloseTo(none.under, 0);
      expect(cue.clipped).toBe(false);
    });
  }
});

/**
 * #3661 — the last lane, the live power against the band to ride in.
 *
 * The fold, the captions and the lane's height are held in §"the whole graph
 * is on screen" above, in every state. Here: no band is drawn where no target
 * was confirmed (control lost, a target not sent); the newest reading's dot
 * is cased in the well's own `surface`, read by pixel in both palettes; and
 * at 390×844 at twice the text size nothing spills and no two numbers on the
 * lane — its scale and its time axis — overlap.
 */
async function traceLaneOf(page: Page) {
  return page.evaluate(() => {
    const lane = document.querySelector('[data-oyl-workout-graph="panel"] [data-oyl-lane="trace"]');
    const svg = lane?.querySelector('svg');
    if (!lane || !svg) throw new Error('no trace lane');
    const box = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
    };
    const band = lane.querySelector('.oyl-workout-graph__band');
    const newest = lane.querySelector('.oyl-workout-graph__newest');
    const frame = document.querySelector('[data-oyl-workout-graph="panel"] [role="img"]');
    return {
      svg: box(svg),
      band: band === null ? undefined : box(band),
      newest: newest === null ? undefined : box(newest),
      numbers: [...lane.querySelectorAll('.oyl-workout-graph__scale, .oyl-workout-graph__tick')]
        .filter((each) => each.getClientRects().length > 0)
        .map((each) => ({ text: each.textContent ?? '', box: box(each) })),
      frameOverflow: frame === null ? 0 : frame.scrollWidth - frame.clientWidth,
    };
  });
}

for (const state of ['lost', 'refused'] as const) {
  test(`#3661 — no band is drawn where no target was confirmed — ?workout=${state} — ${TABLET_IN_THE_SHELL.name}`, async ({
    page,
  }) => {
    await open(page, TABLET_IN_THE_SHELL, `?workout=${state}`);
    const seen = await traceLaneOf(page);
    // Lost: the band ends where control went, well before now. Refused: the
    // block's target was never sent, and nothing in the window was confirmed.
    if (state === 'lost') {
      expect(seen.band).toBeDefined();
      expect(seen.band?.right ?? Infinity).toBeLessThan(seen.svg.right - 10);
    } else {
      expect(seen.band?.right ?? -Infinity).toBeLessThan(seen.svg.right - 10);
    }
  });
}

for (const theme of THEMES) {
  test(`#3661 — the newest reading is a dot cased in the well's surface, by pixel — ${theme} — ${TABLET.name}`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: theme });
    await open(page, TABLET, '?workout=stepped');
    const seen = await traceLaneOf(page);
    if (seen.newest === undefined) throw new Error('no newest reading drawn');
    const x = (seen.newest.left + seen.newest.right) / 2;
    const y = Math.round((seen.newest.top + seen.newest.bottom) / 2);
    const left = Math.floor(x) - 10;
    const file = testInfo.outputPath(`newest-${theme}.png`);
    await page.screenshot({ path: file, clip: { x: left, y, width: 20, height: 1 } });
    const png = decodePng(file);
    // Device pixels per CSS pixel, from the screenshot itself.
    const scale = png.width / 20;
    const at = (css: number): string => {
      const offset = Math.floor((css - left) * scale) * 4;
      return `#${[0, 1, 2]
        .map((channel) => (png.data[offset + channel] ?? 0).toString(16).padStart(2, '0'))
        .join('')}`;
    };
    const colours = paletteColours(theme);
    const near = (found: string, expected: string): boolean =>
      contrastRatio(found, expected) < 1.05;
    // The dot (6 px across) on BOTH sides of its centre — the right half
    // too, past the drawing's edge, which a clipping drawing cut off — and
    // its casing (10 px across) between it and the band and the line under it.
    for (const dot of [at(x - 2), at(x), at(x + 2)]) {
      expect(near(dot, colours.accentText), `the dot is ${dot}`).toBe(true);
    }
    for (const casing of [at(x - 4), at(x + 4)]) {
      expect(near(casing, colours.surface), `the casing is ${casing}`).toBe(true);
    }
    expect(contrastRatio(colours.accentText, colours.surface)).toBeGreaterThanOrEqual(3);
  });
}

for (const theme of THEMES) {
  test(`#3661 — at twice the text size nothing spills and the last lane's numbers overlap nothing — ${theme} — ${PHONE_UPRIGHT.name}`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: theme });
    await open(page, PHONE_UPRIGHT, '?workout=stepped');
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    const seen = await traceLaneOf(page);
    const note = seen.numbers
      .map((each) => `${each.text} ${each.box.left.toFixed(0)}–${each.box.right.toFixed(0)}`)
      .join(', ');
    testInfo.annotations.push({
      type: `#3661 the last lane at 200 % — ${theme}`,
      description: note,
    });
    expect(seen.frameOverflow, note).toBeLessThanOrEqual(0);
    // The time axis thinned to its two ends; the target's number kept.
    expect(seen.numbers.map((each) => each.text)).toEqual(
      expect.arrayContaining(['-5 min', 'now', '263']),
    );
    expect(seen.numbers.map((each) => each.text)).not.toContain('-3');
    seen.numbers.forEach((one, index) => {
      for (const other of seen.numbers.slice(index + 1)) {
        const apart =
          one.box.right <= other.box.left + 0.5 ||
          other.box.right <= one.box.left + 0.5 ||
          one.box.bottom <= other.box.top + 0.5 ||
          other.box.bottom <= one.box.top + 0.5;
        expect(apart, `${one.text} overlaps ${other.text} — ${note}`).toBe(true);
      }
    });
  });
}

/**
 * #3659 — the target gauge (`workout/TargetBand.tsx`), redrawn to read at a
 * glance: a bar at least 48 px tall whose band is a third of it, five
 * numbers under it (the ends, the band's edges, the target) that never
 * overlap, and a power past an end pinned to it with an arrowhead.
 *
 * Measured at the three sizes the issue's audit used — the owner's tablet in
 * the shell, an upright phone, and the phone at twice the text size — and at
 * the tablet at twice the text size, where the band's edge numbers are the
 * first to go (the container query in `theme.css`). The fold is
 * §"#3658"'s case: the gauge is after *End workout*, so it cannot move it.
 */
interface GaugeSeen {
  readonly bar: Box;
  readonly band: Box;
  readonly card: { readonly spill: number };
  readonly labels: readonly { readonly kind: string; readonly text: string; readonly box: Box }[];
  readonly power: { readonly box: Box; readonly beyond: string | null } | undefined;
  readonly way: string | null;
  readonly endBottom: number;
}

async function gaugeOf(page: Page): Promise<GaugeSeen> {
  return page.evaluate(() => {
    const box = (element: Element): Box => {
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
    const card = document.querySelector('[data-oyl-target-band]');
    const bar = card?.querySelector('.oyl-target-band__gauge');
    const band = card?.querySelector('.oyl-target-band__band');
    if (!card || !bar || !band) throw new Error('no target gauge on the Ride screen');
    const power = card.querySelector('[data-oyl-mark="power"]');
    const end = [...document.querySelectorAll('button')].find(
      (each) => each.textContent?.includes('End workout') === true,
    );
    return {
      bar: box(bar),
      band: box(band),
      card: { spill: card.scrollWidth - card.clientWidth },
      labels: [...card.querySelectorAll('.oyl-target-band__label')]
        .filter((each) => getComputedStyle(each).display !== 'none')
        .map((each) => ({
          kind: each.getAttribute('data-oyl-label') ?? '',
          text: each.textContent ?? '',
          box: box(each),
        })),
      power:
        power === null
          ? undefined
          : { box: box(power), beyond: power.getAttribute('data-oyl-beyond') },
      way: card.querySelector('.oyl-target-band__way')?.getAttribute('data-oyl-way') ?? null,
      endBottom: end === undefined ? Number.NaN : end.getBoundingClientRect().bottom,
    };
  });
}

/** Every pair of labels whose boxes overlap, as sentences. Empty is a pass. */
function overlappingLabels(labels: GaugeSeen['labels']): string[] {
  const found: string[] = [];
  labels.forEach((one, index) => {
    for (const other of labels.slice(index + 1)) {
      const apart =
        one.box.right <= other.box.left + SUBPIXEL_TOLERANCE / 2 ||
        other.box.right <= one.box.left + SUBPIXEL_TOLERANCE / 2;
      if (!apart) found.push(`"${one.text}" overlaps "${other.text}"`);
    }
  });
  return found;
}

test(`#3659 — the gauge's band is at least a quarter of a bar at least 48 px tall, under End workout — ${TABLET_IN_THE_SHELL.name}`, async ({
  page,
}, testInfo) => {
  await open(page, TABLET_IN_THE_SHELL, '?workout=stepped');
  const seen = await gaugeOf(page);
  const share = seen.band.width / seen.bar.width;
  const note =
    `bar ${seen.bar.width.toFixed(1)} × ${seen.bar.height.toFixed(1)} px, band ` +
    `${seen.band.width.toFixed(1)} px (${(share * 100).toFixed(1)} %); labels ` +
    seen.labels.map((each) => `${each.kind} ${each.text}`).join(', ');
  testInfo.annotations.push({ type: '#3659 gauge', description: note });
  console.log(`#3659 — ${TABLET_IN_THE_SHELL.name} — ${note}`);
  expect(share, note).toBeGreaterThanOrEqual(0.25);
  expect(seen.bar.height, note).toBeGreaterThanOrEqual(48 - SUBPIXEL_TOLERANCE);
  // All five numbers fit at the tablet's ordinary text size.
  expect(seen.labels.map((each) => each.kind)).toEqual(['end', 'edge', 'target', 'edge', 'end']);
  expect(seen.labels.map((each) => each.text)).toEqual(['224', '250', '263', '276', '302']);
  expect(overlappingLabels(seen.labels)).toEqual([]);
  // The gauge is after End workout, so it cannot push it under the fold.
  expect(seen.bar.top).toBeGreaterThan(seen.endBottom);
});

for (const [viewport, scale] of [
  [TABLET_IN_THE_SHELL, 1],
  [TABLET_IN_THE_SHELL, 2],
  [PHONE_390, 1],
  [PHONE_390, 2],
] as const) {
  test(`#3659 — the gauge's numbers never overlap and nothing spills, at ${String(scale * 100)} % text — ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    await open(page, viewport, '?workout=stepped');
    if (scale !== 1) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    const seen = await gaugeOf(page);
    const note =
      `bar ${seen.bar.width.toFixed(1)} × ${seen.bar.height.toFixed(1)} px; labels ` +
      seen.labels
        .map((each) => `${each.text} ${each.box.left.toFixed(0)}–${each.box.right.toFixed(0)}`)
        .join(', ') +
      `; card spill ${String(seen.card.spill)} px`;
    testInfo.annotations.push({
      type: `#3659 gauge at ${String(scale * 100)} %`,
      description: note,
    });
    console.log(`#3659 — ${viewport.name} at ${String(scale * 100)} % — ${note}`);
    expect(overlappingLabels(seen.labels), note).toEqual([]);
    // The ends and the target are always there; the band's edges may go.
    expect(
      seen.labels.filter((each) => each.kind !== 'edge').map((each) => each.text),
      note,
    ).toEqual(['224', '263', '302']);
    for (const each of seen.labels) {
      expect(each.box.left, note).toBeGreaterThanOrEqual(seen.bar.left - SUBPIXEL_TOLERANCE);
      expect(each.box.right, note).toBeLessThanOrEqual(seen.bar.right + SUBPIXEL_TOLERANCE);
    }
    expect(seen.card.spill, note).toBeLessThanOrEqual(0);
    // The bar grows with the text (min-block-size in rem), never fixed in px.
    expect(seen.bar.height, note).toBeGreaterThanOrEqual(48 * scale - SUBPIXEL_TOLERANCE);
  });
}

test(`#3659 — a power past either end of the bar is pinned to it, and under, in and over each draw their own shape — ${TABLET_IN_THE_SHELL.name}`, async ({
  page,
}) => {
  const at = async (power: number): Promise<GaugeSeen> => {
    await open(page, TABLET_IN_THE_SHELL, `?workout=stepped&power=${String(power)}`);
    return gaugeOf(page);
  };
  const over = await at(Math.round(263 * 1.4));
  expect(over.power?.beyond).toBe('over');
  expect(
    Math.abs((over.power?.box.left ?? 0) + (over.power?.box.width ?? 0) / 2 - over.bar.right),
  ).toBeLessThanOrEqual(SUBPIXEL_TOLERANCE);
  expect(over.way).toBe('down');
  const under = await at(100);
  expect(under.power?.beyond).toBe('under');
  expect(
    Math.abs((under.power?.box.left ?? 0) + (under.power?.box.width ?? 0) / 2 - under.bar.left),
  ).toBeLessThanOrEqual(SUBPIXEL_TOLERANCE);
  expect(under.way).toBe('up');
  const inside = await at(263);
  expect(inside.power?.beyond).toBeNull();
  expect(inside.way).toBe('hold');
  // The power bar is 10 px wide.
  expect(inside.power?.box.width).toBeCloseTo(10, 0);
});

/**
 * #4589 — with a workout running, everything a rider reads or presses is on a
 * landscape tablet's screen with no scrolling: *Pause*, *Stop* and *Lock*, the
 * four readings, the elapsed and moving time, the workout's graph, the target
 * card with "Left in this block", and the ride band (`theme.css` §"A WORKOUT
 * ON A LANDSCAPE TABLET").
 *
 * Measured at its FULLEST ordinary state: the sounds on, which until #4589
 * put their controls in the trainer column; a trainer that also carries its
 * manufacturer's control point, whose sentence stood there too; and *Switch
 * ERG off* on the row. `?workout=running` has the long name that takes the
 * heading's whole line, `?workout=stepped` the plan with three zones.
 *
 * ⚠️ **What is NOT held**: a standing notice (a re-plan waiting with *Keep the
 * plan*, *Eased*, a heart-rate hold's) goes above the target card by #605's
 * order, and then the BAND can end under the fold. That limit is accepted, and
 * recorded with its size, by §"#4685" below: the notice says what is being done
 * to the rider's plan or trainer, and the band repeats the card's target.
 *
 * The control takes the attribute the layout hangs on off the page, which
 * draws the screen as it was before #4589, and must put a part off it at each
 * of these sizes but the largest.
 */

/** The issue's own size as CSS pixels, for a display with no scaling. */
const LARGE_TABLET: Viewport = { name: '2560×1600 CSS pixels', width: 2560, height: 1600 };

/** What must be on the screen, by what draws it. */
const WORKOUT_PARTS: Readonly<Record<string, string>> = {
  Readings: '.oyl-metric-grid--live',
  'Elapsed and moving': '.oyl-ride__clock',
  Graph: '.oyl-ride__group--graph',
  'Target card': '[data-oyl-workout-now]',
  'Left in this block': '[data-oyl-workout-now-reading="Left in this block"]',
  'Ride band': '[data-oyl-target-band]',
};

async function openWorkoutAtItsFullest(
  page: Page,
  viewport: Viewport,
  state: string,
  muted = false,
): Promise<void> {
  await page.addInitScript((isMuted) => {
    localStorage.setItem(
      'oyl.cues.v1',
      JSON.stringify({ enabled: true, volume: 0.5, muted: isMuted }),
    );
  }, muted);
  await open(page, viewport, `?workout=${state}&vendor=also`);
}

/** Each part's margin to the edge of the screen it is nearest to losing, top or fold. */
async function workoutPartMargins(
  page: Page,
  viewport: Viewport,
  selectors: Readonly<Record<string, string>> = WORKOUT_PARTS,
): Promise<{ readonly part: string; readonly margin: number }[]> {
  const insets = insetsOf(viewport);
  const boxes = await page.evaluate(
    (parts) =>
      Object.entries(parts).map(([part, selector]) => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        return { part, top: box?.top, bottom: box?.bottom, height: box?.height ?? 0 };
      }),
    selectors,
  );
  const controls = (await measure(page)).controls;
  const found = [
    ...['Pause', 'Stop', 'Lock'].map((name) => {
      const box = controls.find((each) => each.name.startsWith(name))?.box;
      return { part: name, top: box?.top, bottom: box?.bottom, height: box?.height ?? 0 };
    }),
    ...boxes,
  ];
  return found.map(({ part, top, bottom, height }) => {
    if (top === undefined || bottom === undefined || height === 0) {
      throw new Error(`${part} is not drawn with a workout running`);
    }
    return { part, margin: Math.min(top - insets.top, viewport.height - insets.bottom - bottom) };
  });
}

for (const viewport of [...TABLETS, LARGE_TABLET]) {
  for (const state of ['running', 'stepped'] as const) {
    test(`#4589 — with a workout running everything is on the screen, not scrolled — ?workout=${state} — ${viewport.name}`, async ({
      page,
    }, testInfo) => {
      await openWorkoutAtItsFullest(page, viewport, state);
      const parts = await workoutPartMargins(page, viewport);
      const note = parts.map((each) => `${each.part} ${each.margin.toFixed(1)}`).join(', ');
      testInfo.annotations.push({ type: '#4589 margins', description: note });
      console.log(`#4589 — ?workout=${state} — ${viewport.name} — ${note}`);
      const seen = await measure(page);
      expect(seen.scrollY).toBe(0);
      expect(parts.filter((each) => each.margin < 0)).toEqual([]);
      // The three that end or pause a ride, and the two that let go of the
      // trainer: on the screen, uncovered, and in no disclosure.
      for (const name of [
        'Pause',
        'Stop',
        'Lock',
        'End workout and save',
        ...(state === 'running' ? ['Switch ERG off'] : []),
      ]) {
        const control = seen.controls.find((each) => each.name.startsWith(name));
        if (control === undefined) throw new Error(`no ${name} on the page`);
        expect(onScreen(control, viewport), describeControl(control)).toBe(true);
        expect(
          await page
            .getByRole('button', { name: control.name, exact: true })
            .evaluate((element) => element.closest('details') !== null),
          `${name} is behind a disclosure`,
        ).toBe(false);
      }
      // The sounds are one press away, and there.
      await page.locator('[data-oyl-workout-more] > summary').click();
      await expect(page.getByRole('button', { name: 'Mute sounds' })).toBeVisible();
      await expect(page.getByRole('slider', { name: 'Sound volume' })).toBeVisible();
      await expect(page.getByText('manufacturer’s own control point')).toBeVisible();
    });
  }
}

for (const viewport of TABLETS) {
  test(`#4589 — the control — laid out as before it, part of the workout is off the screen — ${viewport.name}`, async ({
    page,
  }) => {
    await openWorkoutAtItsFullest(page, viewport, 'running');
    await page.evaluate(() => {
      document.querySelector('.oyl-ride')?.removeAttribute('data-oyl-workout');
    });
    const off = (await workoutPartMargins(page, viewport)).filter((each) => each.margin < 0);
    expect(off.map((each) => each.part)).toContain('Ride band');
  });
}

/**
 * #4685 — the closed *More* says that the sounds are muted, and nothing above
 * leaves the screen for it. `?workout=stepped`'s name leaves room for *More*
 * beside it and not for the longer line, which goes under the heading: 24 px
 * off everything below it.
 *
 * #4699: and its 44 px end #669's 8 px above *End workout and save*, which they
 * ran 2 px into.
 */
for (const viewport of TABLETS) {
  test(`#4685 — More · Sounds muted, and everything is still on the screen — ${viewport.name}`, async ({
    page,
  }) => {
    await openWorkoutAtItsFullest(page, viewport, 'stepped', true);
    const line = page.locator('[data-oyl-workout-more] > summary');
    await expect(line).toHaveText('More · Sounds muted');
    const box = await line.boundingBox();
    const column = await page.locator('.oyl-ride__group--trainer').boundingBox();
    if (box === null || column === null) throw new Error('More is not drawn');
    expect(box.x + box.width).toBeLessThanOrEqual(column.x + column.width + SUBPIXEL_TOLERANCE);
    const end = await page
      .getByRole('button', { name: 'End workout and save', exact: true })
      .boundingBox();
    if (end === null) throw new Error('End workout and save is not drawn');
    // The apparatus: the line has wrapped, so the two share columns.
    expect(end.x).toBeLessThan(box.x + box.width);
    expect(box.x).toBeLessThan(end.x + end.width);
    expect(box.height).toBeGreaterThanOrEqual(44 - 0.5);
    expect(end.y - (box.y + box.height)).toBeGreaterThanOrEqual(8 - 0.5);
    const parts = await workoutPartMargins(page, viewport);
    expect(parts.filter((each) => each.margin < 0)).toEqual([]);
  });
}

/**
 * #4699 — with the trainer's control lost mid-workout, *Ask the trainer for
 * control* stands straight above the heading, and *More*'s 44 px covered 20 px
 * of the button that gets the trainer back. Each has its own space, with
 * *More* beside the heading and with the longer line under it, on either font.
 *
 * `?workout=control-taken` is the state the controller hands over: the *Control
 * lost* notice above the button, and the workout paused. The space must not
 * cost the card its last lines, so those are read here, by their words: on a
 * wide font at 1024×720 with the longer line, under 3 px of the card's own
 * empty edge may pass the fold.
 */
const LOST_PARTS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(
    // With no control there is no target, and so no ride band.
    Object.entries(WORKOUT_PARTS).filter(([part]) => !['Ride band', 'Target card'].includes(part)),
  ),
  'Paused line': '.oyl-workout-now__status',
  'Next line': '.oyl-workout-now__next',
};

for (const viewport of TABLETS) {
  for (const muted of [false, true]) {
    for (const font of ['the platform’s font', 'a wide font'] as const) {
      test(`#4699 — with control lost, More${muted ? ' · Sounds muted' : ''} and Ask the trainer for control have their own space — ${viewport.name} — ${font}`, async ({
        page,
      }) => {
        await openWorkoutAtItsFullest(page, viewport, 'control-taken', muted);
        if (font === 'a wide font') await page.addStyleTag({ content: WIDE_FONT });
        // The apparatus: the notice and the pause are there.
        await expect(page.locator('.oyl-ride__group--trainer > .oyl-status')).toContainText(
          'Control lost',
        );
        await expect(page.locator(LOST_PARTS['Paused line'] ?? '')).toContainText('Paused');
        const line = page.locator('[data-oyl-workout-more] > summary');
        await expect(line).toHaveText(muted ? 'More · Sounds muted' : 'More');
        const box = await line.boundingBox();
        const heading = await page.locator('.oyl-workout-head > h3').boundingBox();
        const askButton = page.getByRole('button', {
          name: 'Ask the trainer for control',
          exact: true,
        });
        const ask = await askButton.boundingBox();
        const end = await page
          .getByRole('button', { name: 'End workout and save', exact: true })
          .boundingBox();
        if (box === null || heading === null || ask === null || end === null) {
          throw new Error('the heading or a control beside it is not drawn');
        }
        // The apparatus: the button is as wide as the column, so only height
        // keeps the two apart, and the longer line is the one that has wrapped.
        expect(box.x).toBeLessThan(ask.x + ask.width);
        expect(box.y + box.height > heading.y + heading.height + 8).toBe(muted);
        expect(box.height).toBeGreaterThanOrEqual(44 - 0.5);
        expect(box.y - (ask.y + ask.height)).toBeGreaterThanOrEqual(8 - 0.5);
        expect(end.y - (box.y + box.height)).toBeGreaterThanOrEqual(8 - 0.5);
        // A press on the button's lowest line, under *More*'s end, is its own.
        const hit = await askButton.evaluate((element, x) => {
          const bottom = element.getBoundingClientRect().bottom;
          return element.contains(document.elementFromPoint(x, bottom - 2));
        }, box.x + 8);
        expect(hit).toBe(true);
        const parts = await workoutPartMargins(page, viewport, LOST_PARTS);
        expect(parts.filter((each) => each.margin < 0)).toEqual([]);
      });
    }
  }
}

const TWO_LINE_NAME = 'Workout: Two longer blocks at threshold';

/** The workout's name on two lines, and that it is: the apparatus of #4715's and #4726's cases. */
async function nameOnTwoLines(page: Page): Promise<void> {
  const heading = page.locator('.oyl-workout-head > h3');
  const before = (await heading.boundingBox())?.height ?? 0;
  await heading.evaluate((element, name) => {
    element.textContent = name;
  }, TWO_LINE_NAME);
  expect(before).toBeGreaterThan(0);
  expect((await heading.boundingBox())?.height).toBeCloseTo(before * 2, 0);
}

/**
 * #4715 — the same state with a workout name that takes two lines: every line
 * of the card is on the screen, its edge too, and the two controls keep their
 * size. On a wide font at 1024×720 the *Next* line ended 18 px under the fold.
 */
for (const viewport of TABLETS) {
  for (const font of ['the platform’s font', 'a wide font'] as const) {
    test(`#4715 — with control lost and a two-line workout name, the card’s last line is on the screen — ${viewport.name} — ${font}`, async ({
      page,
    }, testInfo) => {
      await openWorkoutAtItsFullest(page, viewport, 'control-taken');
      if (font === 'a wide font') await page.addStyleTag({ content: WIDE_FONT });
      await nameOnTwoLines(page);
      // The apparatus: the notice and the pause are there.
      await expect(page.locator('.oyl-ride__group--trainer > .oyl-status')).toContainText(
        'Control lost',
      );
      await expect(page.locator(LOST_PARTS['Paused line'] ?? '')).toContainText('Paused');
      const parts = await workoutPartMargins(page, viewport, {
        ...LOST_PARTS,
        'Target card': '[data-oyl-workout-now]',
      });
      const note = parts.map((each) => `${each.part} ${each.margin.toFixed(1)}`).join(', ');
      testInfo.annotations.push({ type: '#4715 margins', description: note });
      console.log(`#4715 — ${viewport.name} — ${font} — ${note}`);
      expect(parts.filter((each) => each.margin < 0)).toEqual([]);
      await expectRideTargetsOnScreen(page, viewport, [
        'Ask the trainer for control',
        'End workout and save',
      ]);
    });
  }
}

/** Each named control on the screen, uncovered, and at its 48 px. */
async function expectRideTargetsOnScreen(
  page: Page,
  viewport: Viewport,
  names: readonly string[],
): Promise<void> {
  const { controls } = await measure(page);
  for (const name of names) {
    const control = controls.find((each) => each.name === name);
    if (control === undefined) throw new Error(`no ${name} on the page`);
    expect(onScreen(control, viewport), describeControl(control)).toBe(true);
    expect(control.box.height).toBeGreaterThanOrEqual(48 - 0.5);
  }
}

/**
 * #4715 — with control lost on a trainer that takes no power target, the *No
 * ERG* notice stands straight under *Ask the trainer for control*, and touched
 * it. #669's 8 px, at a phone's sizes too, where the page scrolls.
 */
for (const viewport of [
  ...TABLETS,
  TABLET_UPRIGHT_IN_THE_SHELL,
  { name: 'the narrowest phone — 320×568', width: 320, height: 568 },
  { name: 'a phone — 390×844', width: 390, height: 844 },
  { name: 'a phone on its side — 844×390', width: 844, height: 390 },
]) {
  for (const state of ['?erg=none', '?workout=control-taken&erg=none'] as const) {
    test(`#4715 — the No ERG notice is 8 px under Ask the trainer for control — ${state} — ${viewport.name}`, async ({
      page,
    }) => {
      await open(page, viewport, state);
      const ask = page.getByRole('button', { name: 'Ask the trainer for control', exact: true });
      const notice = page.locator('.oyl-status', { hasText: 'No ERG' });
      for (const font of ['the platform’s font', 'a wide font'] as const) {
        if (font === 'a wide font') await page.addStyleTag({ content: WIDE_FONT });
        const above = await ask.boundingBox();
        const below = await notice.boundingBox();
        if (above === null || below === null) throw new Error('the button or the notice is gone');
        // The apparatus: one under the other, so only height keeps them apart.
        expect(below.x).toBeLessThan(above.x + above.width);
        const gap = below.y - (above.y + above.height);
        expect(gap, font).toBeGreaterThanOrEqual(8 - 0.5);
        expect(gap, font).toBeLessThanOrEqual(8 + 0.5);
        expect(above.height).toBeGreaterThanOrEqual(48 - 0.5);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
          font,
        ).toBeLessThanOrEqual(0);
        if (viewport.width > viewport.height && viewport.width >= 1024) {
          await expectRideTargetsOnScreen(page, viewport, [
            'Pause',
            'Stop',
            'Ask the trainer for control',
            ...(state === '?erg=none' ? [] : ['End workout and save']),
          ]);
        }
      }
    });
  }
}

/**
 * #4726 — the same on a trainer that DOES take a power target, which it may
 * still be holding: the *ERG, optional* sentence stands under the button where
 * the notice did, and its -8 px (`theme.css` §"#503", for the control sentence
 * it usually follows) started it 8 px INSIDE the button; with a workout loaded
 * on a landscape tablet, where that margin is 0, the two touched. The same
 * 8 px, on either font; and at twice the text size the space is the larger one
 * the token gives, so the sentence is still clear of the button.
 */
for (const viewport of [
  ...TABLETS,
  TABLET_UPRIGHT_IN_THE_SHELL,
  { name: 'the narrowest phone — 320×568', width: 320, height: 568 },
  { name: 'a phone — 390×844', width: 390, height: 844 },
  { name: 'a phone on its side — 844×390', width: 844, height: 390 },
]) {
  for (const state of ['?erg=may-hold', '?workout=control-taken&erg=may-hold'] as const) {
    test(`#4726 — the ERG sentence is 8 px under Ask the trainer for control — ${state} — ${viewport.name}`, async ({
      page,
    }) => {
      await open(page, viewport, state);
      const ask = page.getByRole('button', { name: 'Ask the trainer for control', exact: true });
      const sentence = page.locator('.oyl-ride__group--trainer .oyl-trainer__erg');
      // The apparatus: control is lost, and the sentence is the one about a
      // target the trainer may still hold.
      await expect(page.locator('.oyl-ride__group--trainer > .oyl-status')).toContainText(
        'Control lost',
      );
      await expect(sentence).toHaveText(
        'ERG, optional: The trainer may still be holding 150 W — this app can no longer tell.',
      );
      const gapUnderTheButton = async (): Promise<number> => {
        const above = await ask.boundingBox();
        const below = await sentence.boundingBox();
        if (above === null || below === null) throw new Error('the button or the sentence is gone');
        // The apparatus: one under the other, so only height keeps them apart.
        expect(below.x).toBeLessThan(above.x + above.width);
        expect(above.height).toBeGreaterThanOrEqual(48 - 0.5);
        return below.y - (above.y + above.height);
      };
      for (const font of ['the platform’s font', 'a wide font'] as const) {
        if (font === 'a wide font') await page.addStyleTag({ content: WIDE_FONT });
        const gap = await gapUnderTheButton();
        expect(gap, font).toBeGreaterThanOrEqual(8 - 0.5);
        expect(gap, font).toBeLessThanOrEqual(8 + 0.5);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
          font,
        ).toBeLessThanOrEqual(0);
        if (viewport.width > viewport.height && viewport.width >= 1024) {
          await expectRideTargetsOnScreen(page, viewport, [
            'Pause',
            'Stop',
            'Ask the trainer for control',
            ...(state === '?erg=may-hold' ? [] : ['End workout and save']),
          ]);
        }
      }
      await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      expect(await gapUnderTheButton(), 'at twice the text size').toBeGreaterThanOrEqual(8 - 0.5);
    });
  }
}

/** `openWorkoutAtItsFullest`'s state, with the trainer of `?erg=may-hold` or `?erg=none`. */
const AND_MAY_HOLD = '&erg=may-hold';
const AND_NO_ERG = '&erg=none';

/**
 * #4726 — and mid-workout with a name on two lines, those 8 px do not cost the
 * card its *Next* line: with control lost the control sentence starts where
 * the heading beside it does (`theme.css` §"#4726"), which is 12 px of the
 * column. Without that the line ended 9 px under the fold at 1024×720 on a
 * wide font.
 *
 * ⚠️ The card's own lower edge is NOT held here, as #4715's case above holds
 * it. On a wide font at 1024×720, and at 1280×800 in the shell, it ends 6 px
 * under the fold (*Next* is 3 px above it). The 9 px between the two are the
 * card's padding and border, with nothing in them to read: every line a rider
 * reads is held.
 */
for (const viewport of TABLETS) {
  for (const font of ['the platform’s font', 'a wide font'] as const) {
    test(`#4726 — with control lost and the ERG sentence under the button, a two-line workout name leaves Next on the screen — ${viewport.name} — ${font}`, async ({
      page,
    }, testInfo) => {
      await openWorkoutAtItsFullest(page, viewport, `control-taken${AND_MAY_HOLD}`);
      if (font === 'a wide font') await page.addStyleTag({ content: WIDE_FONT });
      await nameOnTwoLines(page);
      // The apparatus: the sentence is there, under the notice and the button.
      await expect(page.locator('.oyl-ride__group--trainer .oyl-trainer__erg')).toContainText(
        'may still be holding 150 W',
      );
      await expect(page.locator(LOST_PARTS['Paused line'] ?? '')).toContainText('Paused');
      const parts = await workoutPartMargins(page, viewport, LOST_PARTS);
      const note = parts.map((each) => `${each.part} ${each.margin.toFixed(1)}`).join(', ');
      testInfo.annotations.push({ type: '#4726 margins', description: note });
      console.log(`#4726 — the ERG sentence — ${viewport.name} — ${font} — ${note}`);
      expect(parts.filter((each) => each.margin < 0)).toEqual([]);
      await expectRideTargetsOnScreen(page, viewport, [
        'Ask the trainer for control',
        'End workout and save',
      ]);
    });
  }
}

/**
 * #4726 — control lost mid-workout on a trainer that takes no power target:
 * BOTH of the Trainer group's notices stand, *Control lost* above the button
 * and *No ERG* under it, and the second is 89 px of the column. At 1024×720
 * the card's *Next* line ended 33 px under the fold with a workout name on two
 * lines, 55 px on Verdana, and 7 px on Verdana with a name on one. In that
 * state everything from the heading to the card's last line is set at its
 * closest (`theme.css` §"#4726"): spacing and line height only, so every
 * sentence is read here whole, and the buttons keep their 48 px and their 8 px.
 *
 * ⚠️ {@link NEXT_CLEARS_THE_FOLD_BY}, and not 0. Two of the block's rules are
 * worth 3 and 4 px. On a Mac's Verdana the line clears the fold by 0.9 px
 * without the first of them, and on the runner's own font (DejaVu Sans for the
 * words, the app's own figures) it is 0.1 px under it: measured with that font
 * file, in a script whose other numbers were the runner's to the tenth. With
 * the floor a run on a Mac says so too. With every rule it is 3.8 px on each.
 *
 * ⚠️ The card's own lower edge is NOT held here either, for the reason given
 * for the ERG sentence above: with a name on two lines, on a wide font and at
 * the same two sizes, it ends 5 px under the fold with *Next* above it.
 */
const NEXT_CLEARS_THE_FOLD_BY = 2;

for (const viewport of TABLETS) {
  for (const lines of ['one line', 'two lines'] as const) {
    for (const font of ['the platform’s font', 'a wide font'] as const) {
      test(`#4726 — with control lost on a trainer with no ERG, the card’s Next line is on the screen — a name on ${lines} — ${viewport.name} — ${font}`, async ({
        page,
      }, testInfo) => {
        await openWorkoutAtItsFullest(page, viewport, `control-taken${AND_NO_ERG}`);
        if (font === 'a wide font') await page.addStyleTag({ content: WIDE_FONT });
        if (lines === 'two lines') await nameOnTwoLines(page);
        // The apparatus: both notices, in their order round the button, and the pause.
        const notices = page.locator('.oyl-ride__group--trainer > .oyl-status');
        await expect(notices).toHaveCount(2);
        await expect(notices.first()).toContainText(
          'Control lost: The trainer took control back — another app may have asked for it. Ask for control again to keep using ERG.',
        );
        await expect(notices.last()).toContainText(
          'No ERG: This trainer reports that it does not accept a power target, so there is no ERG control to offer.',
        );
        await expect(page.locator(LOST_PARTS['Paused line'] ?? '')).toContainText('Paused');
        const parts = await workoutPartMargins(page, viewport, LOST_PARTS);
        const note = parts.map((each) => `${each.part} ${each.margin.toFixed(1)}`).join(', ');
        testInfo.annotations.push({ type: '#4726 margins', description: note });
        console.log(`#4726 — No ERG — a name on ${lines} — ${viewport.name} — ${font} — ${note}`);
        expect(parts.filter((each) => each.margin < 0)).toEqual([]);
        expect(parts.find((each) => each.part === 'Next line')?.margin).toBeGreaterThanOrEqual(
          NEXT_CLEARS_THE_FOLD_BY,
        );
        // The button keeps its size, and 8 px from the notice on either side.
        await expectRideTargetsOnScreen(page, viewport, [
          'Ask the trainer for control',
          'End workout and save',
        ]);
        const ask = await page
          .getByRole('button', { name: 'Ask the trainer for control', exact: true })
          .boundingBox();
        const above = await notices.first().boundingBox();
        const below = await notices.last().boundingBox();
        if (ask === null || above === null || below === null) {
          throw new Error('the button or a notice is not drawn');
        }
        expect(ask.y - (above.y + above.height)).toBeGreaterThanOrEqual(8 - 0.5);
        expect(below.y - (ask.y + ask.height)).toBeGreaterThanOrEqual(8 - 0.5);
      });
    }
  }
}

/**
 * #4685 — the accepted limit, with its size. While a notice stands above the
 * target card, the ride BAND can end under a landscape tablet's fold: with the
 * notice and the card set closer (`theme.css` §"#4685"), by up to 45 px on a
 * Mac's font and 146 on Verdana, both at 1024×720. Everything else a rider
 * reads or presses stays on the screen, the graph's lanes included; under them
 * *Eased* adds the graph's own sentence, which may run past the fold too.
 *
 * ⚠️ On BOTH fonts, and that is the point of the second: these cases passed on
 * a Mac and put the target card 29 px under the fold on the CI runner, whose
 * fallback font is wider. {@link WIDE_FONT} left every part at least as little
 * room as the runner's did, so a run on a Mac now says so too.
 *
 * {@link BAND_PAST_THE_FOLD_PIXELS} is the most it may be, on either font.
 * ⚠️ #4699 made room under it for one more line of a notice, and the case after
 * these holds that room. If either goes red, make room; do not raise the number.
 */
const BAND_PAST_THE_FOLD_PIXELS = 170;

/**
 * Verdana, or DejaVu Sans on a runner without it: near twins, and the second is
 * what the CI runner draws `system-ui` as. On every element, so the large
 * figures lose the condensed face the app ships for them and are wider here
 * than on any device: a heart-rate hold's two readings no longer share a row.
 */
const WIDE_FONT = "* { font-family: Verdana, 'DejaVu Sans', sans-serif !important; }";

for (const viewport of TABLETS) {
  for (const state of ['replan', 'eased', 'hold'] as const) {
    for (const font of ['the platform’s font', 'a wide font'] as const) {
      test(`#4685 — under a standing notice only the ride band leaves the screen — ?workout=${state} — ${viewport.name} — ${font}`, async ({
        page,
      }, testInfo) => {
        await openWorkoutAtItsFullest(page, viewport, state);
        if (font === 'a wide font') await page.addStyleTag({ content: WIDE_FONT });
        const parts = await workoutPartMargins(page, viewport, {
          ...WORKOUT_PARTS,
          Graph: '.oyl-workout-graph__lanes',
        });
        const note = parts.map((each) => `${each.part} ${each.margin.toFixed(1)}`).join(', ');
        testInfo.annotations.push({ type: '#4685 margins', description: note });
        console.log(`#4685 — ?workout=${state} — ${viewport.name} — ${font} — ${note}`);
        expect(parts.filter((each) => each.margin < 0 && each.part !== 'Ride band')).toEqual([]);
        const band = parts.find((each) => each.part === 'Ride band');
        expect(band?.margin).toBeGreaterThanOrEqual(-BAND_PAST_THE_FOLD_PIXELS);
      });
    }
  }
}

/** #4699 — the tightest of the cases above, with one more line in its notice. */
test('#4699 — a heart-rate hold’s notice can take one more line on a wide font at 1024×720', async ({
  page,
}) => {
  await openWorkoutAtItsFullest(page, SMALL_TABLET_IN_THE_SHELL, 'hold');
  await page.addStyleTag({ content: WIDE_FONT });
  const added = await page.evaluate(() => {
    const words = document.querySelector(
      '.oyl-ride__group--trainer > section > .oyl-status > :last-child',
    );
    if (words === null) throw new Error('no notice');
    const before = words.getBoundingClientRect().height;
    words.append(document.createElement('br'), 'One more line.');
    return words.getBoundingClientRect().height - before;
  });
  expect(added).toBeGreaterThan(20);
  const parts = await workoutPartMargins(page, SMALL_TABLET_IN_THE_SHELL);
  expect(parts.filter((each) => each.margin < 0 && each.part !== 'Ride band')).toEqual([]);
  const band = parts.find((each) => each.part === 'Ride band');
  expect(band?.margin).toBeGreaterThanOrEqual(-BAND_PAST_THE_FOLD_PIXELS);
});

/**
 * #4699 — the focus ring of *How the target comes back* stays in the control's
 * own 44 px: outside them it ran over the last line of the sentence above. Not
 * on a landscape tablet only: the rule is the design system's own.
 */
for (const viewport of [
  ...TABLETS,
  TABLET_UPRIGHT_IN_THE_SHELL,
  { name: 'a phone — 390×844', width: 390, height: 844 },
]) {
  test(`#4699 — the ring on How the target comes back covers no words — ${viewport.name}`, async ({
    page,
  }) => {
    await openWorkoutAtItsFullest(page, viewport, 'eased');
    const summary = page.locator('.oyl-status__more > summary');
    // A key press first, so that the ring is a keyboard's.
    await page.keyboard.press('Tab');
    await summary.focus();
    const seen = await summary.evaluate((element) => {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      const width = Number.parseFloat(style.outlineWidth);
      const offset = Number.parseFloat(style.outlineOffset);
      const sentence = element.closest('.oyl-status')?.querySelector('.oyl-status__sentence');
      if (sentence === null || sentence === undefined) throw new Error('no sentence');
      const words = document.createRange();
      words.selectNodeContents(sentence);
      return {
        ringed: element.matches(':focus-visible') && style.outlineStyle === 'solid',
        width,
        height: box.height,
        ringTop: box.top - offset - width,
        ringInside: -offset,
        beside: Number.parseFloat(style.paddingLeft),
        wordsBottom: words.getBoundingClientRect().bottom,
      };
    });
    expect(seen.ringed).toBe(true);
    expect(seen.width).toBeGreaterThanOrEqual(2);
    expect(seen.height).toBeGreaterThanOrEqual(44 - 0.5);
    expect(seen.ringTop).toBeGreaterThanOrEqual(seen.wordsBottom);
    // Nor its own marker.
    expect(seen.beside).toBeGreaterThanOrEqual(seen.ringInside);
  });
}

/**
 * #4685 — what is set closer under a notice is the notice and what is below it.
 * A notice comes and goes by itself, so a control above it that moved would
 * move under a rider's hand.
 */
test('#4685 — End workout and save stays where it is when a notice goes', async ({ page }) => {
  await openWorkoutAtItsFullest(page, SMALL_TABLET_IN_THE_SHELL, 'hold');
  await page.addStyleTag({ content: WIDE_FONT });
  const end = page.getByRole('button', { name: 'End workout and save', exact: true });
  const standing = await end.boundingBox();
  const removed = await page.evaluate(() => {
    const notices = document.querySelectorAll('.oyl-ride__group--trainer > section > .oyl-status');
    for (const notice of notices) notice.remove();
    return notices.length;
  });
  expect(removed).toBe(1);
  expect(await end.boundingBox()).toEqual(standing);
});

/**
 * #4685 — a phone upright at twice the text size: the elapsed and the moving
 * time overlapped, the second one past the edge of the screen, and the app's bar
 * was wider than the screen, with *More* off it.
 */
for (const width of [390, 360]) {
  test(`#4685 — at 200 % text the two times stand apart and the bar's six destinations are on the screen — ${String(width)}×844`, async ({
    page,
  }) => {
    await open(page, { name: `${String(width)}×844`, width, height: 844 }, '?workout=running');
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    const seen = await page.evaluate(() => {
      const inked = (element: Element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const { left, right, top, bottom } = range.getBoundingClientRect();
        return { left, right, top, bottom, text: element.textContent };
      };
      return {
        page: document.documentElement.scrollWidth,
        times: [...document.querySelectorAll('.oyl-ride__clock .oyl-reading__value')].map(inked),
        destinations: [...document.querySelectorAll('.oyl-nav-link')].map((link) => {
          const { left, right, width: across, height } = link.getBoundingClientRect();
          const label = link.querySelector('.oyl-nav-label');
          return {
            left,
            right,
            across,
            height,
            label: label === null ? undefined : inked(label),
            fontSize: label === null ? 0 : Number.parseFloat(getComputedStyle(label).fontSize),
          };
        }),
      };
    });
    expect(seen.page).toBeLessThanOrEqual(width);
    expect(seen.times).toHaveLength(2);
    const [elapsed, moving] = seen.times;
    if (elapsed === undefined || moving === undefined) throw new Error('no two times');
    expect(moving.top).toBeGreaterThanOrEqual(elapsed.bottom);
    for (const each of seen.times) expect(each.right).toBeLessThanOrEqual(width);
    expect(seen.destinations).toHaveLength(6);
    let end = 0;
    for (const each of seen.destinations) {
      if (each.label === undefined) throw new Error('a destination with no label');
      expect(each.left).toBeGreaterThanOrEqual(end - SUBPIXEL_TOLERANCE);
      expect(each.label.left).toBeGreaterThanOrEqual(each.left - SUBPIXEL_TOLERANCE);
      expect(each.label.right).toBeLessThanOrEqual(each.right + SUBPIXEL_TOLERANCE);
      expect(Math.min(each.across, each.height)).toBeGreaterThanOrEqual(44 - 0.5);
      // Larger than at the default size, which is 0.8rem: 12.8 px.
      expect(each.fontSize).toBeGreaterThan(14);
      end = each.right;
    }
    expect(end).toBeLessThanOrEqual(width + SUBPIXEL_TOLERANCE);
  });
}

/**
 * #3669 — a workout ridden to its end: the card that says so, the whole plan
 * still under the readings, and the two controls that end things, all on a
 * landscape tablet's screen; and on a phone, at twice the text size too, the
 * card's two figures one under the other with nothing past its edge.
 */
const FINISHED = '?workout=finished';
const FINISHED_PARTS = {
  card: '[data-oyl-workout-done]',
  profile: '.oyl-ride__group--graph .oyl-workout-graph__frame',
} as const;

for (const viewport of [TABLET_IN_THE_SHELL, SMALL_TABLET_IN_THE_SHELL]) {
  test(`#3669 — a workout ridden to its end: End workout, Stop, the card and the whole profile are on the screen — ${viewport.name}`, async ({
    page,
  }, testInfo) => {
    await open(page, viewport, FINISHED);
    const seen = await measure(page);
    expect(seen.scrollY).toBe(0);
    const fold = viewport.height - insetsOf(viewport).bottom;
    const margins: Record<string, number> = {};
    for (const name of ['End workout and save', 'Stop']) {
      const control = seen.controls.find((each) => each.name === name);
      if (control === undefined) throw new Error(`no ${name} on the page`);
      expect(onScreen(control, viewport), describeControl(control)).toBe(true);
      margins[name] = fold - control.box.bottom;
      expect(margins[name], name).toBeGreaterThanOrEqual(FOLD_MARGIN_PIXELS);
    }
    for (const [name, selector] of Object.entries(FINISHED_PARTS)) {
      const box = await page.locator(selector).boundingBox();
      if (box === null || box.height === 0) throw new Error(`the ${name} is not drawn`);
      margins[name] = fold - (box.y + box.height);
      expect(margins[name], name).toBeGreaterThanOrEqual(0);
    }
    const note = Object.entries(margins)
      .map(([name, margin]) => `${name} ${margin.toFixed(1)}`)
      .join(', ');
    testInfo.annotations.push({ type: '#3669 margins', description: note });
    console.log(`#3669 — ${viewport.name} — above the fold: ${note}`);

    // The plan alone, across its frame, with its rail filled from end to end.
    const lanes = page.locator('.oyl-ride__group--graph [data-oyl-lane]');
    await expect(lanes).toHaveCount(1);
    const widths = await page.evaluate(() => {
      const width = (selector: string): number =>
        document.querySelector(selector)?.getBoundingClientRect().width ?? 0;
      return {
        lane: width('[data-oyl-lane="plan"]'),
        lanes: width('.oyl-workout-graph__lanes'),
        track: width('.oyl-workout-graph__rail'),
        fill: width('.oyl-workout-graph__rail-fill'),
      };
    });
    expect(widths.lane).toBeCloseTo(widths.lanes, 0);
    expect(widths.fill).toBeGreaterThan(0);
    expect(widths.fill).toBeCloseTo(widths.track, 0);
  });
}

for (const scale of [1, 2] as const) {
  test(`#3669 — the complete card reflows at ${String(scale * 100)} % text — ${PHONE_390.name}`, async ({
    page,
  }) => {
    await open(page, PHONE_390, FINISHED);
    if (scale !== 1) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    const seen = await page.evaluate(() => {
      const card = document.querySelector<HTMLElement>('[data-oyl-workout-done]');
      if (card === null) throw new Error('no card');
      const box = card.getBoundingClientRect();
      return {
        right: box.right,
        spill: card.scrollWidth - card.clientWidth,
        // The two groups this state changes; §"#4685" holds the page.
        groups: ['trainer', 'graph'].map((name) => {
          const group = document.querySelector(`.oyl-ride__group--${name}`);
          return group === null ? Infinity : group.scrollWidth - group.clientWidth;
        }),
        figures: [...card.querySelectorAll('[data-oyl-workout-done-figure]')].map((figure) => {
          const { top, bottom, right } = figure.getBoundingClientRect();
          return { top, bottom, right };
        }),
      };
    });
    expect(seen.spill).toBeLessThanOrEqual(0);
    expect(Math.max(...seen.groups)).toBeLessThanOrEqual(0);
    expect(seen.right).toBeLessThanOrEqual(PHONE_390.width);
    expect(seen.figures).toHaveLength(2);
    for (const figure of seen.figures) expect(figure.right).toBeLessThanOrEqual(seen.right);
    const [time, blocks] = seen.figures;
    if (scale === 2) {
      expect(blocks?.top).toBeGreaterThanOrEqual(time?.bottom ?? Infinity);
    }
  });
}
