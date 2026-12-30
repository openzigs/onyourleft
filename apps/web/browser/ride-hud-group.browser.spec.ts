// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A group ride on the ride HUD at every overlay viewport, both ways (#1120) —
 * #3495, the third of the HUD layout specs. #3544 divided
 * `ride-hud-layout.browser.spec.ts` by section with nothing changed inside a
 * case, and this section, whose cases each start a group ride of seven bots
 * drawn on the CPU, is a file of its own so that no one file is most of a
 * browser shard's stop in one worker (docs/agents/ci.md §"Browser shard 4's
 * headroom — #3544"). `ride-hud-layout.browser.spec.ts`'s header has the
 * invariants every section holds, and what the three read is
 * `ride-hud-faults.ts`.
 */

import { expect, test, type Page } from '@playwright/test';

import {
  ALWAYS_DRAWN,
  FOCUS_LABELS,
  STRIP_DRAWN,
  STRIP_LABELS,
  STRIP_UPRIGHT,
  sizeFaults,
  stripCellFaults,
  stripPlaceFaults,
} from './ride-hud-faults';
import { applyInsets, NO_INSETS, PIXEL_TABLET_LANDSCAPE_INSETS, resolvedInsets } from './insets';
import type { StageMeasurement } from './ride-harness';
import {
  OVERLAY_VIEWPORTS,
  SUBPIXEL_TOLERANCE,
  TABLET_VIEWPORTS,
  bothWays,
  describeItem,
  measure,
  named,
  openRide,
  sharedRide,
  type Viewport,
} from './ride-stage';
import { attachSharedPageOnFailure, releaseSharedPage } from './shared-load';

test.afterAll(releaseSharedPage);

test.afterEach(async () => {
  await attachSharedPageOnFailure(test.info());
});

/**
 * #3495 — AN AI GROUP RIDE KEEPS THE RIDER'S ARRANGEMENT, the owner's ruling
 * of 2026-11-29, on a real group ride started from the picker
 * (`ride-harness.tsx` §`?group=ride`: seven bots and the rider, the ghost and
 * the wind, the cue line at Learn). With focus and the totals strip chosen —
 * the set-up the owner rides with — at every overlay viewport, both ways
 * (#1120), at the default text size and, on a tablet, at large (a phone draws
 * the default at every size):
 *
 * - the readout holds #2383's seven readings, then the group's row — *In
 *   line*, *Group* and the draft — in that order, and on this harness, which
 *   records with a live power reading, no dash; neither tier is drawn;
 * - *In line* and *Group* drawn whole, never clipped; the draft drawn on a
 *   tablet and given way elsewhere, as in the full HUD (`theme.css` §"A SOLO
 *   RIDE'S DRAFT, ON A TABLET ONLY");
 * - the totals strip where #2387 draws it and in its place, on the landscape
 *   tablets, and given way everywhere else — upright too on a group ride
 *   (`theme.css` §"THE TOTALS STRIP ON A TABLET HELD UPRIGHT");
 * - #2383's invariants whole (everything on the stage, uncovered; no panel
 *   over another or over the leaning rider; a large value visibly larger
 *   than a small one), with *Pull off left* and *Sit in* drawn and never
 *   clipped — on a phone too since #3496 (below), where until then only no
 *   fault the full arrangement did not have was held;
 *
 * And with nothing chosen, the full arrangement as it was: the strip's two
 * fields in the tiers, no readout and no strip.
 */
const GROUP_FOCUS_LABELS = [...FOCUS_LABELS, 'In line', 'Group', 'Draft'];

/** The group's two readings, drawn whole at every viewport. */
const GROUP_READINGS_DRAWN = ['reading: In line', 'reading: Group'];

/** The group's two controls, drawn whole at every viewport (#3496). */
const GROUP_CONTROLS_DRAWN = ['control: Pull off left', 'control: Sit in'];

/**
 * #3631: the pull length's two buttons, as the stage names them by what they
 * draw. Drawn whole on a tablet, under *Sit in*; **not drawn on a phone**,
 * where a third row does not fit (`theme.css` §"#3631").
 */
const PULL_LENGTH_DRAWN = ['control: −', 'control: +'];

/**
 * #3424: the group's target, *Slower* and *Faster*, a fourth row. Drawn whole
 * on a tablet on its side; **not drawn on a phone**, as the pull length is
 * not, **nor on a tablet upright**, where it stood the actions panel over the
 * leaning rider (`theme.css` §"#3424").
 */
const GROUP_TARGET_DRAWN = ['control: Slower', 'control: Faster'];

/** A group ride's layout faults, its two controls' whole and unclipped, as failure lines. */
function groupFaults(seen: Parameters<typeof sizeFaults>[0], viewport: Viewport): string[] {
  const { faults, clipped } = sizeFaults(seen, viewport);
  const names = seen.items.map((each) => each.name);
  return [
    ...faults,
    ...GROUP_CONTROLS_DRAWN.filter((name) => !names.includes(name)).map(
      (name) => `absent: ${name}`,
    ),
    ...GROUP_CONTROLS_DRAWN.filter((name) => clipped.includes(name)).map(
      (name) => `clipped: ${name}`,
    ),
  ];
}

for (const viewport of OVERLAY_VIEWPORTS) {
  const tablet = TABLET_VIEWPORTS.includes(viewport);
  for (const size of tablet ? (['normal', 'large'] as const) : (['normal'] as const)) {
    test(`#3495 a group ride keeps the focus readout and the totals strip — ${size} text — ${viewport.name}`, async ({
      browser,
    }) => {
      const text = size === 'normal' ? '' : `&text=${size}`;
      const page = await sharedRide(
        browser,
        viewport,
        `?group=ride&arrangement=focus&totals=strip${text}`,
      );
      for (const [how, seen] of await bothWays(page)) {
        const { faults, clipped } = sizeFaults(seen, viewport);
        console.log(
          `#3495 ${size} ${viewport.name} ${how}: faults ${faults.join('; ')}; given way ${seen.givenWay.join(', ')}; clipped ${clipped.join(', ')}`,
        );
        // #3496: the full invariants on a phone too, the two controls whole.
        expect(groupFaults(seen, viewport), how).toEqual([]);
        expect(seen.focus, how).toEqual(GROUP_FOCUS_LABELS);
        expect(
          seen.focusValues.filter((value) => value.startsWith('—')),
          how,
        ).toEqual([]);
        expect(seen.primary, how).toEqual([]);
        expect(seen.secondary, how).toEqual([]);
        const names = seen.items.map((each) => each.name);
        for (const name of [...ALWAYS_DRAWN, ...GROUP_READINGS_DRAWN, ...GROUP_CONTROLS_DRAWN]) {
          expect(names, how).toContain(name);
        }
        for (const name of [...GROUP_READINGS_DRAWN, ...GROUP_CONTROLS_DRAWN]) {
          expect(clipped, how).not.toContain(name);
          expect(
            faults.filter((fault) => fault.startsWith(`lost: ${name} [`)),
            how,
          ).toEqual([]);
        }
        if (tablet) {
          expect(names, how).toContain('reading: Draft');
          expect(clipped, how).not.toContain('reading: Draft');
        } else {
          expect(seen.givenWay, how).toContain('reading: Draft');
        }
        if (STRIP_DRAWN.has(viewport.name) && !STRIP_UPRIGHT.has(viewport.name)) {
          expect(seen.totals, how).toEqual(STRIP_LABELS);
          expect(seen.givenWay, how).not.toContain('the totals strip');
          expect(stripPlaceFaults(seen, viewport), how).toEqual([]);
          expect(await stripCellFaults(page), how).toEqual([]);
        } else {
          expect(seen.givenWay, how).toContain('the totals strip');
        }
      }
    });
  }
}

/**
 * #3495 (review): on a tablet held upright a group ride never draws the
 * totals strip, with the readout's panel collapsed to its tab (the focus arrangement has
 * no other): the rule keys on the
 * group ride itself, not on a group field, which leaves the DOM with the
 * panel holding it.
 */
for (const viewport of OVERLAY_VIEWPORTS.filter((each) => STRIP_UPRIGHT.has(each.name))) {
  for (const collapsed of ['primary']) {
    test(`#3495 a group ride with the ${collapsed} panel collapsed still gives the totals strip way — ${viewport.name}`, async ({
      browser,
    }) => {
      const page = await sharedRide(
        browser,
        viewport,
        `?group=ride&arrangement=focus&totals=strip&collapsed=${collapsed}`,
      );
      for (const [how, seen] of await bothWays(page)) {
        expect(seen.givenWay, how).toContain('the totals strip');
      }
    });
  }
}

/**
 * #3496 — AN AI GROUP RIDE'S ACTIONS PANEL FITS A PHONE, in the full
 * arrangement (nothing chosen in Settings), at every overlay viewport, both
 * ways (#1120): #2383's invariants whole, and *Pull off left* and *Sit in*
 * drawn whole and never clipped. Until #3496 the panel, with the two stacked
 * under *Pause* and *End ride*, ran 50 px below an 844×390 stage and 66 px
 * below 736×360, lost *Pull off left* there, and stood over the leaning rider
 * on every phone upright. On a phone the two share a row and the trainer
 * line gives way (`theme.css` §"#3496"); on a tablet nothing changed, and
 * the trainer line is still drawn there.
 */
for (const viewport of OVERLAY_VIEWPORTS) {
  const tablet = TABLET_VIEWPORTS.includes(viewport);
  test(`#3496 a group ride's actions panel fits, Pull off left and Sit in whole — full arrangement — ${viewport.name}`, async ({
    browser,
  }) => {
    const page = await sharedRide(browser, viewport, '?group=ride');
    for (const [how, seen] of await bothWays(page)) {
      const faults = groupFaults(seen, viewport);
      console.log(`#3496 ${viewport.name} ${how}: faults ${faults.join('; ')}`);
      expect(faults, how).toEqual([]);
      // The trainer line gives way on a phone, clipped and still read; on a tablet it is drawn.
      expect(sizeFaults(seen, viewport).clipped.includes('the trainer line'), how).toBe(!tablet);
      // #3631: the pull length's two buttons, whole on a tablet and not drawn on a phone.
      const names = seen.items.map((each) => each.name);
      const clipped = sizeFaults(seen, viewport).clipped;
      for (const name of PULL_LENGTH_DRAWN) {
        expect(names.includes(name), `${how}: ${name}`).toBe(tablet);
        expect(clipped, `${how}: ${name}`).not.toContain(name);
      }
      for (const name of GROUP_TARGET_DRAWN) {
        expect(names.includes(name) && !clipped.includes(name), `${how}: ${name}`).toBe(
          tablet && viewport.width > viewport.height,
        );
      }
    }
    // Not rendered on a phone, so nothing there takes focus that cannot be seen (SC 2.4.7).
    const steps = page.locator('.oyl-hud__pull-length button');
    await expect(steps).toHaveCount(2);
    for (const step of await steps.all()) expect(await step.isVisible()).toBe(tablet);
    // #3424: the target's two buttons, on a tablet on its side only, and whole there.
    const sideways = tablet && viewport.width > viewport.height;
    const targets = page.locator('.oyl-hud__group-target button');
    await expect(targets).toHaveCount(2);
    for (const step of await targets.all()) expect(await step.isVisible()).toBe(sideways);
  });
}

/**
 * #3496 (review): with the auto-hide's controls hidden (its default off the
 * front), #2600 cuts the actions panel to the trainer line, so on a phone the
 * line stays drawn: hiding it would leave an empty strip of panel border.
 */
for (const viewport of OVERLAY_VIEWPORTS.filter((each) => !TABLET_VIEWPORTS.includes(each))) {
  test(`#3496 a group ride with the controls hidden still shows the trainer line — ${viewport.name}`, async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await openRide(page, viewport, '?group=ride&controls=hide');
    // A rider on the front holds the controls drawn (`HudCore.tsx` §`controlsHeld`).
    // Since #3498 the harness's rider, at a steady 342 W, rides past the line, takes
    // the front by the road and holds it for a whole pull, so they sit in: a rider
    // sitting in is never given the front.
    await page.getByRole('button', { name: 'Sit in' }).click();
    // A cue still shows the controls now and then, so this waits for the moment they
    // are hidden and reads the line in that same turn: its height (1 px when clipped)
    // and its clip.
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const hud = document.querySelector('.oyl-hud');
            const line = document.querySelector('.oyl-hud__actions > .oyl-hud__trainer');
            if (hud?.getAttribute('data-oyl-controls') !== 'hidden' || line === null) return null;
            return {
              drawn: line.getBoundingClientRect().height > 8,
              clip: getComputedStyle(line).clipPath,
            };
          }),
        { timeout: 15_000 },
      )
      .toEqual({ drawn: true, clip: 'none' });
    await context.close();
  });
}

test('#3495 a group ride with nothing chosen keeps the full arrangement as it was', async ({
  browser,
}) => {
  const viewport = OVERLAY_VIEWPORTS.find((each) => each.width === 1024 && each.height === 768);
  if (viewport === undefined) throw new Error('no 1024×768 viewport');
  const page = await sharedRide(browser, viewport, '?group=ride');
  const seen = await measure(page);
  expect(sizeFaults(seen, viewport).faults).toEqual([]);
  expect(seen.focus).toEqual([]);
  expect(seen.totals).toEqual([]);
  expect(seen.primary).toContain('Power (3 s)');
  expect(seen.secondary).toEqual(expect.arrayContaining(['In line', 'Group']));
});

/**
 * #3631: the pull length on a real group ride at the owner's 1280×800, under
 * *Sit in*, photographed for them. The layout is §"#3496"'s to hold.
 */
test('#3631 the pull length under Sit in on a group ride at 1280×800 — photographed for the owner', async ({
  browser,
}, testInfo) => {
  const viewport = OVERLAY_VIEWPORTS.find((each) => each.width === 1280 && each.height === 800);
  if (viewport === undefined) throw new Error('no 1280×800 viewport');
  const page = await sharedRide(browser, viewport, '?group=ride');
  const group = page.locator('.oyl-hud__pull-length');
  await expect(group).toBeVisible();
  await expect(group.locator('.oyl-hud__pull-length-now')).toHaveText(/Pull length\s*30 s/);
  // Written to the test's output too, so a local run leaves the file.
  const path = testInfo.outputPath('3631-group-ride-1280x800.png');
  await page.screenshot({ path });
  await testInfo.attach('3631-group-ride-1280x800', { path, contentType: 'image/png' });
});

/**
 * #3614, the owner's ruling of 2026-12-01: the group's plan is made in a
 * worker, the chooser says so while it is, and nothing on the page waits for
 * it but *Ride*.
 *
 * ## Why these cases ask for a 4 km route, and hold the worker's answer
 *
 * A plan costs what its route is long (`plan-solve.ts`): for the harness's
 * 40 km of hills one solve is about two seconds of one core on a desk. These
 * cases first waited for that solve, with nothing held, and on the merge
 * queue's runner, where three browsers drawing on the CPU share two cores, it
 * had not landed after fifteen seconds (run 46886737605: two cases red, the
 * rest at 12–17 s). So nothing here waits on how fast a solve is, either way:
 *
 * - **the route is short** (`ride-harness.tsx` §`?plan=short`, the first 4 km
 *   of the same road), so the real worker's real solve is a tenth of that
 *   everywhere, and each case prints how long it took where it ran;
 * - **the answer is held** ({@link holdGroupPlans}) between the worker and the
 *   page until the case has read the screen, so the plan is in the making for
 *   exactly as long as the case needs: the words come (they wait half a
 *   second, the owner's ruling), they are measured, and then the answer is let
 *   through ({@link landGroupPlans}) and the line must empty. ⚠️ It was a race
 *   before: a new speed was typed every tenth of a second to keep a solve
 *   under way, and the screen was read inside the last one.
 *
 * What is held is the reply alone. The worker is the built one, made by the
 * page's own `new Worker(…)` from the page's own URL, it is posted the page's
 * own request and it solves it; were it not to answer, there would be nothing
 * to let through and the line would never empty.
 *
 * ⚠️ So the length of a solve on a long route is NOT measured here, and no
 * case here says a long route's plan is quick. `plan-solve.test.ts` holds what
 * a 48 km route asks of the speed model.
 *
 * ⚠️ No time is asserted. The longest task the page's own thread ran from the
 * press to the plan landing (the browser's own `longtask` entries, which are
 * tasks of over 50 ms) is attached to the run as an annotation, to be read,
 * not to gate on. ⚠️ Not the gap between two frames: under this gate's
 * software renderer `requestAnimationFrame` stalls for half a second at a
 * time with no task running at all, measured while writing this case.
 */
const PLANNING_TEXT = 'Planning the group’s ride…';

/** The chooser, not ridden, with the 4 km route first — `ride-harness.tsx` §`?plan=short`. */
const CHOOSER_SHORT_PLAN = '?picker=chooser&plan=short';

/** What {@link holdGroupPlans} leaves on the page. */
interface HeldGroupPlans {
  /** Let every answer through, the ones held and the ones to come. */
  oylLandGroupPlans: () => void;
  /** From the last plan worker being made to its answer arriving, or `undefined` before one has. */
  oylGroupPlanSolveMs: number | undefined;
}

/**
 * Hold every answer the group plan's worker gives until {@link landGroupPlans}
 * — #3614. Called **before** the page is opened. `Worker` is the page's own,
 * with one thing added for the worker named `oyl-group-plan`
 * (`plan-solve.ts` §`realGroupPlanWorker`): the handler the page sets as
 * `onmessage` is called when this case lets the answer through and not when
 * it arrives. Every other worker, and everything else about this one, is
 * untouched.
 */
async function holdGroupPlans(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const kept = window as unknown as HeldGroupPlans;
    const held: (() => void)[] = [];
    let holding = true;
    kept.oylGroupPlanSolveMs = undefined;
    kept.oylLandGroupPlans = () => {
      holding = false;
      for (const land of held.splice(0)) land();
    };
    const Real = window.Worker;
    window.Worker = class extends Real {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (options?.name !== 'oyl-group-plan') return;
        const made = performance.now();
        let handler: ((event: MessageEvent) => void) | null = null;
        Object.defineProperty(this, 'onmessage', {
          get: () => handler,
          set: (next: ((event: MessageEvent) => void) | null) => {
            handler = next;
          },
        });
        this.addEventListener('message', (event) => {
          kept.oylGroupPlanSolveMs = performance.now() - made;
          const land = (): void => handler?.(event);
          if (holding) held.push(land);
          else land();
        });
      }
    };
  });
}

/** Let the plan's answers through — @see holdGroupPlans. Answers how long the last solve took, for the log. */
async function landGroupPlans(page: Page): Promise<string> {
  const took = await page.evaluate(() => {
    const kept = window as unknown as HeldGroupPlans;
    kept.oylLandGroupPlans();
    return kept.oylGroupPlanSolveMs;
  });
  return took === undefined
    ? 'the solve had not answered when it was let through'
    : `the worker answered ${took.toFixed(0)} ms after it was made`;
}

test('#3614 the group plan is made in a worker: the chooser says so, keeps answering, and Ride waits for it', async ({
  page,
}) => {
  const workers: string[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  const viewport = TABLET_VIEWPORTS.find((each) => each.width === 1280 && each.height === 800);
  if (viewport === undefined) throw new Error('no 1280×800 viewport');
  await holdGroupPlans(page);
  await openRide(page, viewport, CHOOSER_SHORT_PLAN);
  const planning = page.locator('#oyl-game-group-planning');
  const ride = page.getByRole('button', { name: /^Ride / });
  // From the press on: what the page did while it loaded is not this case's.
  await page.evaluate(() => {
    const kept = window as unknown as { oylLongestTaskMs: number };
    kept.oylLongestTaskMs = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        kept.oylLongestTaskMs = Math.max(kept.oylLongestTaskMs, entry.duration);
      }
    }).observe({ entryTypes: ['longtask'] });
  });
  // There before the switch is on, and empty: what is put into it later is announced.
  await expect(planning).toHaveAttribute('role', 'status');
  await expect(planning).toHaveText('');
  await page.getByRole('switch', { name: 'Ride with a group' }).click();
  await expect(ride).toHaveAttribute('aria-busy', 'true');
  await expect(ride).toHaveAttribute('aria-disabled', 'true');
  // The answer is held, so the plan is in the making and the words come.
  await expect(planning).toHaveText(PLANNING_TEXT);

  // The controls answer while the plan is being made, and a new speed supersedes the old solve.
  const speed = page.getByLabel(/^Group average speed/);
  await speed.fill('31');
  await expect(speed).toHaveValue('31');
  const size = page.getByLabel('Riders in the group, besides you');
  await size.selectOption('7');
  await expect(size).toHaveValue('7');
  await expect(planning).toHaveText(PLANNING_TEXT);

  // The plan lands: the line empties, and Ride is itself again.
  const solve = await landGroupPlans(page);
  await expect(planning).toHaveText('');
  await expect(ride).not.toHaveAttribute('aria-busy', 'true');
  await expect(ride).not.toHaveAttribute('aria-disabled', 'true');

  expect(workers.filter((url) => url.includes('plan-worker')).length).toBeGreaterThan(0);
  expect(problems).toEqual([]);
  const longest = await page.evaluate(
    () => (window as unknown as { oylLongestTaskMs: number }).oylLongestTaskMs,
  );
  const read = longest === 0 ? 'none over 50 ms' : `${longest.toFixed(0)} ms`;
  test.info().annotations.push({ type: 'longest task while the plan was made', description: read });
  console.log(`#3614: longest task on the page while the plan was made: ${read}; ${solve}`);
});

/**
 * #3614 THE LINE BESIDE RIDE — the owner's rulings of 2026-12-01 on PR #3624:
 * *Planning the group's ride…* is said next to *Ride*, not in the group's
 * setup. Measured on the chooser at a phone both ways up and the owner's
 * tablet, at the default text size and at twice it, while the plan is in the
 * making (its answer held, {@link holdGroupPlans}):
 *
 * - **beside *Ride***: the next thing after *Ride*'s own box, and under it by
 *   no more than a line of its own;
 * - **inside the screen**: the line within the viewport's width, its words not
 *   cut, and the page no wider for them;
 * - ***Ride* is not moved**: where it is on the page with the words shown is
 *   where it was before the switch was pressed;
 * - **nothing under it moves as the words come and go**: with the switch on
 *   the line holds a line's height with or without them (`theme.css`
 *   §`.oyl-chooser__planning`), so the heading under it is in one place with
 *   the words and after the plan lands. Where the words need two lines — the
 *   phone upright at twice the size — it holds one, and that case prints how
 *   far the heading moved rather than holding it to nothing.
 *
 * ⚠️ "Twice the size" is `html { font-size: 200% }`: it doubles every rem, and
 * so the words, *Ride* and the spacing, which is the part of a reader's larger
 * text this layout answers to. It is not a browser's zoom, and media queries
 * do not move with it. ⚠️ The half-second wait is not timed here
 * (`group-ride-planning.test.tsx` does that on a clock of its own): the plan
 * is in the making until this case lets its answer through, so the words stand
 * for as long as they are being measured.
 */
const PLANNING_LINE_VIEWPORTS: readonly Viewport[] = [
  { name: 'a phone upright — 390×844', width: 390, height: 844, unstagedFails: false },
  { name: 'a phone in landscape — 844×390', width: 844, height: 390, unstagedFails: false },
  {
    name: 'a landscape tablet — 1280×800, the owner’s',
    width: 1280,
    height: 800,
    unstagedFails: false,
  },
];

for (const viewport of PLANNING_LINE_VIEWPORTS) {
  for (const scale of [1, 2] as const) {
    test(`#3614 the line beside Ride is under it, inside the screen, and moves nothing — ${scale === 1 ? 'default' : 'twice the'} text — ${viewport.name}`, async ({
      page,
    }) => {
      await holdGroupPlans(page);
      await openRide(page, viewport, CHOOSER_SHORT_PLAN);
      if (scale !== 1) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      const planning = page.locator('#oyl-game-group-planning');
      const read = () =>
        page.evaluate(() => {
          const line = document.getElementById('oyl-game-group-planning');
          const go = document.querySelector('.oyl-chooser__go');
          const ride = go?.querySelector('button');
          const heading = document.querySelector('.oyl-chooser > h2');
          if (line === null || go === null || ride == null || heading === null) {
            throw new Error('the chooser has no Ride, no line beside it, or no heading under them');
          }
          const lineBox = line.getBoundingClientRect();
          const rideBox = ride.getBoundingClientRect();
          return {
            text: line.textContent,
            besideRide: go.nextElementSibling === line,
            lineTop: lineBox.top + window.scrollY,
            lineBottom: lineBox.bottom + window.scrollY,
            lineLeft: lineBox.left,
            lineRight: lineBox.right,
            lineCut: line.scrollWidth - line.clientWidth,
            oneLine: Number.parseFloat(getComputedStyle(line).lineHeight),
            rideTop: rideBox.top + window.scrollY,
            rideBottom: rideBox.bottom + window.scrollY,
            rideLeft: rideBox.left,
            rideRight: rideBox.right,
            headingTop: heading.getBoundingClientRect().top + window.scrollY,
            pageWidth: document.documentElement.scrollWidth,
          };
        });

      const before = await read();
      expect(before.text).toBe('');
      expect(before.besideRide).toBe(true);
      // Nothing of it with the switch off: it takes no room on a chooser with no group.
      expect(before.lineBottom - before.lineTop).toBe(0);

      await page.getByRole('switch', { name: 'Ride with a group' }).click();
      // The answer is held, so the words come and stand while they are measured.
      await expect(planning).toHaveText(PLANNING_TEXT);
      const said = await read();
      expect(said.text).toBe(PLANNING_TEXT);

      const solve = await landGroupPlans(page);
      await expect(planning).toHaveText('');
      const landed = await read();
      const lines = Math.round((said.lineBottom - said.lineTop) / said.oneLine);
      console.log(
        `#3614 ${scale === 1 ? 'default' : 'twice'} ${viewport.name}: Ride ${said.rideTop.toFixed(1)}–${said.rideBottom.toFixed(1)} px, the line ${said.lineTop.toFixed(1)}–${said.lineBottom.toFixed(1)} px (${String(lines)} line(s)), x ${said.lineLeft.toFixed(1)}–${said.lineRight.toFixed(1)} of ${String(viewport.width)}; the heading moved ${(said.headingTop - landed.headingTop).toFixed(1)} px with the words; the page is ${String(before.pageWidth)} px wide before the switch and ${String(said.pageWidth)} with the words; ${solve}`,
      );

      // Beside Ride: next after it, and under it by no more than a line.
      expect(said.besideRide).toBe(true);
      expect(said.lineTop).toBeGreaterThanOrEqual(said.rideBottom - 0.5);
      expect(said.lineTop - said.rideBottom).toBeLessThanOrEqual(said.oneLine);
      // Inside the screen, whole.
      expect(said.lineLeft).toBeGreaterThanOrEqual(-0.5);
      expect(said.lineRight).toBeLessThanOrEqual(viewport.width + 0.5);
      expect(said.lineCut).toBeLessThanOrEqual(0);
      // The words widen nothing: the page is as wide with them as without, and that is the
      // screen, at either size (#3628 made the group's setup fit a phone at twice the size).
      expect(said.pageWidth).toBe(landed.pageWidth);
      expect(said.pageWidth).toBeLessThanOrEqual(viewport.width);
      // Ride is where it was, and as wide: not pushed down, aside or off the screen.
      expect(said.rideTop).toBeCloseTo(before.rideTop, 0);
      expect(said.rideBottom).toBeCloseTo(before.rideBottom, 0);
      expect(said.rideLeft).toBeCloseTo(before.rideLeft, 0);
      expect(said.rideRight).toBeCloseTo(before.rideRight, 0);
      // The words going leaves the line's height held, and one line of words moves nothing.
      expect(landed.lineBottom - landed.lineTop).toBeGreaterThanOrEqual(said.oneLine - 0.5);
      if (lines === 1) expect(said.headingTop).toBeCloseTo(landed.headingTop, 0);
      else expect(said.headingTop - landed.headingTop).toBeLessThanOrEqual(said.oneLine + 0.5);
    });
  }
}

/**
 * #3628 — THE GROUP RIDE'S SETUP REFLOWS ON A PHONE, both ways up, at the
 * default text size and at twice it (`html { font-size: 200% }`, as #3614
 * doubles it above). With the group switched on, its whole setup laid out:
 *
 * - **nothing scrolls sideways**: the page's `scrollWidth` is its
 *   `clientWidth`. When #3628 was filed it was 448 px in 390 at twice the
 *   size, the speed's stepper the cause;
 * - **every control is on the screen, whole**: the switch, the speed's box and
 *   its two steps, the four selects and every button inside the screen's
 *   width, read in the page's own coordinates (its box plus the page's
 *   sideways scroll), so a control that is reached only by scrolling the
 *   page sideways is outside it;
 * - **and reachable**: scrolled to, the topmost thing at its centre is the
 *   control itself, or the label that holds it, so nothing covers it;
 * - **a 48 px target each way**: a switch's row, a step, the speed's box, a
 *   select, a button;
 * - **the speed's number shows whole**: its text, in the box's own font, no
 *   wider than the box's content. ⚠️ This is what was still wrong once #3642
 *   had made a stepper's box give up width (`theme.css` §`.oyl-stepper >
 *   input`): the page stopped scrolling, but at twice the size the box was 70
 *   px between two 88 px steps and cut its own number by 8.5 px.
 *
 * Each control's box is printed, so a near miss is visible rather than green.
 */
const GROUP_SETUP_PHONES = PLANNING_LINE_VIEWPORTS.filter((each) => each.width < 1280);

for (const viewport of GROUP_SETUP_PHONES) {
  for (const scale of [1, 2] as const) {
    test(`#3628 the group’s setup scrolls nothing sideways and every control in it is on the screen and reachable — ${scale === 1 ? 'default' : 'twice the'} text — ${viewport.name}`, async ({
      page,
    }) => {
      await openRide(page, viewport, CHOOSER_SHORT_PLAN);
      if (scale !== 1) await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
      await page.getByRole('switch', { name: 'Ride with a group' }).click();
      await expect(page.getByLabel(/^Group average speed/)).toBeVisible();
      // The walkthrough's two buttons come once the plan under them is solved: wait for them,
      // so the buttons the group's setup holds are measured (#3628's review).
      await expect(page.getByRole('button', { name: /^Show me how it works/ })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Skip' })).toBeVisible();
      // #5057: the group's switch is above Ride, and the rest is in Your ride.
      const controls = page.locator(
        ':is(.oyl-chooser__company, .oyl-game__group-ride) :is(input, select, button):not([type="hidden"])',
      );
      const count = await controls.count();
      const seen: string[] = [];
      const faults: string[] = [];
      for (let index = 0; index < count; index += 1) {
        const control = controls.nth(index);
        await control.scrollIntoViewIfNeeded();
        const read = await control.evaluate((element) => {
          const box = element.getBoundingClientRect();
          const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          const name =
            element.getAttribute('aria-label') ??
            (element as HTMLInputElement).labels?.[0]?.textContent ??
            element.textContent ??
            element.tagName;
          // A switch's target is its whole row: the label that holds it.
          const row = element.closest('label');
          const target =
            element instanceof HTMLInputElement && element.type === 'checkbox' && row !== null
              ? row.getBoundingClientRect()
              : box;
          // A box's number shows whole: its text no wider than the box's content box.
          let valueCut: number | undefined;
          if (element instanceof HTMLInputElement && element.type === 'number') {
            const style = getComputedStyle(element);
            const context = document.createElement('canvas').getContext('2d');
            if (context !== null) {
              context.font = style.font;
              const content =
                element.clientWidth -
                Number.parseFloat(style.paddingLeft) -
                Number.parseFloat(style.paddingRight);
              valueCut = context.measureText(element.value).width - content;
            }
          }
          return {
            name: name.trim(),
            valueCut,
            targetWidth: target.width,
            targetHeight: target.height,
            left: box.left + window.scrollX,
            right: box.right + window.scrollX,
            width: box.width,
            height: box.height,
            hit:
              hit !== null &&
              (hit === element ||
                element.contains(hit) ||
                (hit instanceof HTMLLabelElement && hit.contains(element))),
            viewport: document.documentElement.clientWidth,
          };
        });
        const cut =
          read.valueCut === undefined ? '' : `, its number cut ${read.valueCut.toFixed(1)}`;
        seen.push(
          `${read.name} ${read.width.toFixed(1)}×${read.height.toFixed(1)} at x ${read.left.toFixed(1)}–${read.right.toFixed(1)}, its target ${read.targetWidth.toFixed(1)}×${read.targetHeight.toFixed(1)}${cut}`,
        );
        if (read.width <= 0 || read.height <= 0) faults.push(`${read.name}: not laid out`);
        if (read.left < -0.5 || read.right > read.viewport + 0.5) {
          faults.push(
            `${read.name}: x ${read.left.toFixed(1)}–${read.right.toFixed(1)} outside 0–${String(read.viewport)}`,
          );
        }
        if (!read.hit) faults.push(`${read.name}: something covers its centre`);
        if (read.targetWidth < 47.5 || read.targetHeight < 47.5) {
          faults.push(
            `${read.name}: a ${read.targetWidth.toFixed(1)}×${read.targetHeight.toFixed(1)} target`,
          );
        }
        if (read.valueCut !== undefined && read.valueCut > 0) {
          faults.push(`${read.name}: its number cut by ${read.valueCut.toFixed(1)} px`);
        }
      }
      const widths = await page.evaluate(() => ({
        width: document.documentElement.scrollWidth,
        viewport: document.documentElement.clientWidth,
      }));
      console.log(
        `#3628 ${scale === 1 ? 'default' : 'twice'} ${viewport.name}: the page ${String(widths.width)} px wide in ${String(widths.viewport)}; ${seen.join('; ')}`,
      );
      // The switch, the speed's box and its two steps, the four selects, the walkthrough's two
      // buttons and the fade's switch: eleven (the suggested speed's button needs a solo pace
      // the harness's port does not hold, so it is not here).
      expect(count).toBeGreaterThanOrEqual(11);
      expect(faults).toEqual([]);
      expect(widths.width, 'the page scrolls sideways').toBeLessThanOrEqual(widths.viewport);
    });
  }
}

/**
 * #3700 — THE RIDER'S PULL IN THE GROUP RIDE'S SETUP, on every viewport the
 * chooser's group setup is measured at ({@link PLANNING_LINE_VIEWPORTS}): the
 * phone rider's way to choose a length, since the ride's own control is not
 * drawn on a phone (PR 3696). With the group switched on:
 *
 * - **a 48 px target**: the select is at least 48 px each way;
 * - **inside the screen**: its box within the viewport's width;
 * - **reached by the keyboard**: Tab from the size select lands on it;
 * - **chosen by touch**: nothing covers it where a finger lands, a tap
 *   reaches it, and a choice is taken.
 */
const PULL_HINT_FIRST = 'How long each of your turns on the front lasts.';
/** What the setup says of the rider's pull at each viewport (#3700, the owner's ruling of 2026-12-09). */
const PULL_HINT_SAID: Readonly<Record<string, string>> = {
  '390x844': PULL_HINT_FIRST,
  '844x390': PULL_HINT_FIRST,
  '1280x800': `${PULL_HINT_FIRST} You can change it while you ride.`,
};

for (const viewport of PLANNING_LINE_VIEWPORTS) {
  test(`#3700 the rider’s pull in the setup is a 48 px target, inside the screen, reached by keyboard and by touch — ${viewport.name}`, async ({
    browser,
  }, testInfo) => {
    const context = await browser.newContext({ hasTouch: true });
    const page = await context.newPage();
    try {
      await openRide(page, viewport, CHOOSER_SHORT_PLAN);
      await page.getByRole('switch', { name: 'Ride with a group' }).click();
      const pull = page.getByLabel('Your pull on the front');
      await expect(pull).toHaveValue('30');
      // The owner's ruling of 2026-12-09: *You can change it while you ride* only where the
      // ride draws its pull-length control, on a tablet or desktop; on a phone (theme.css
      // §"#3631") the first sentence alone, read and heard.
      const said = PULL_HINT_SAID[`${String(viewport.width)}x${String(viewport.height)}`];
      if (said === undefined) throw new Error(`no pull description named for ${viewport.name}`);
      await expect(page.locator('#oyl-game-group-pull-hint')).toHaveJSProperty('innerText', said);
      await expect(pull).toHaveAccessibleDescription(said);
      const box = await pull.boundingBox();
      if (box === null) throw new Error('the pull select is not laid out');
      console.log(
        `#3700 ${viewport.name}: the pull select ${box.width.toFixed(1)}×${box.height.toFixed(1)} px at x ${box.x.toFixed(1)}–${(box.x + box.width).toFixed(1)}`,
      );
      expect(box.height).toBeGreaterThanOrEqual(48);
      expect(box.width).toBeGreaterThanOrEqual(48);
      expect(box.x).toBeGreaterThanOrEqual(-0.5);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 0.5);

      await page.getByLabel('Riders in the group, besides you').focus();
      await page.keyboard.press('Tab');
      await expect(pull).toBeFocused();

      // Photographed for the owner's wording ruling: the group's setup, as the rider sees it.
      const shot = await page
        .locator('.oyl-game__group-ride')
        .screenshot({ path: testInfo.outputPath('group-setup-pull.png') });
      await testInfo.attach(
        `group-setup-pull-${String(viewport.width)}x${String(viewport.height)}`,
        {
          body: shot,
          contentType: 'image/png',
        },
      );

      // A touch lands on it: the topmost element at its centre is the select itself.
      await pull.scrollIntoViewIfNeeded();
      const hit = await pull.evaluate((select) => {
        const at = select.getBoundingClientRect();
        return document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2) === select;
      });
      expect(hit, 'something covers the pull select').toBe(true);
      await pull.tap();
      await pull.selectOption('60');
      await expect(pull).toHaveValue('60');
    } finally {
      await context.close();
    }
  });
}

/**
 * #3594 — ANDROID'S SYSTEM BARS SHOWN MID-RIDE. On the owner's tablet during
 * a group ride, the bottom of the HUD — the totals strip, the route panel's
 * map and recent graph, the actions panel's sound row — ran off the screen
 * while Android's status and navigation bars were shown, and fitted again
 * once they were hidden. The bars take their room from the HUD in one of two
 * ways, and this case rides through both, on ONE page, after the ride has
 * started full screen:
 *
 * 1. **drawn over the WebView**, reported as the safe-area insets the owner's
 *    tablet reads (`insets.ts` §`PIXEL_TABLET_LANDSCAPE_INSETS`): every panel
 *    whole between the two;
 * 2. **taken off the WebView**, the viewport shrunk by the same 68 px to
 *    1280×732: every panel whole inside it;
 * 3. and hidden again: the full screen's layout back.
 *
 * With the set-up the owner rode — the totals strip and the sounds — in the
 * full arrangement and in focus, both ways (#1120). Every control stays
 * drawn throughout: *Pull off left*, *Sit in*, the pull length, *Slower* and
 * *Faster*, the sounds and the strip. Where the room is short of the owner's
 * full screen *Sit in* stands beside *Pull off left* (`theme.css` §"#3594");
 * full screen it is under it, as the owner saw it in #3371. Without that
 * rule, step 2 ran the actions panel and the route panel 28 px below the
 * stage in the full arrangement, measured in the pinned Chromium.
 */
const OWNER_TABLET = OVERLAY_VIEWPORTS.find((each) => each.width === 1280 && each.height === 800);

/** What a group ride with the strip and the sounds draws, and must keep drawing as the room shrinks. */
const BARS_SHOWN_DRAWN = [
  ...ALWAYS_DRAWN,
  ...GROUP_READINGS_DRAWN,
  ...GROUP_CONTROLS_DRAWN,
  ...PULL_LENGTH_DRAWN,
  ...GROUP_TARGET_DRAWN,
  'sound: Mute sounds',
  ...STRIP_LABELS.map((label) => `totals: ${label}`),
];

/** Whether *Sit in* is on *Pull off left*'s row, to its right, or under it. */
function sitInPlace(seen: StageMeasurement): 'beside' | 'under' | 'elsewhere' {
  const pullOff = named(seen.items, 'control: Pull off left').box;
  const sitIn = named(seen.items, 'control: Sit in').box;
  if (Math.abs(sitIn.top - pullOff.top) <= SUBPIXEL_TOLERANCE && sitIn.left >= pullOff.right) {
    return 'beside';
  }
  return sitIn.top >= pullOff.bottom ? 'under' : 'elsewhere';
}

/** The ride's faults at this viewport, and every control it must draw, drawn whole. */
function barsShownFaults(seen: StageMeasurement, viewport: Viewport): string[] {
  const { clipped } = sizeFaults(seen, viewport);
  const names = seen.items.map((each) => each.name);
  return [
    ...groupFaults(seen, viewport),
    ...BARS_SHOWN_DRAWN.filter((name) => !names.includes(name) || clipped.includes(name)).map(
      (name) => `not drawn whole: ${name}`,
    ),
  ];
}

for (const [arrangement, query] of [
  ['the full arrangement', '?group=ride&totals=strip&sounds=on'],
  ['focus', '?group=ride&arrangement=focus&totals=strip&sounds=on'],
] as const) {
  test(`#3594 a group ride keeps every panel on the screen as Android's bars are shown mid-ride — ${arrangement}`, async ({
    page,
  }, testInfo) => {
    if (OWNER_TABLET === undefined) throw new Error('no 1280×800 viewport');
    const shrunk: Viewport = {
      ...OWNER_TABLET,
      name: 'the owner’s tablet with the bars taken off the WebView — 1280×732',
      height:
        OWNER_TABLET.height -
        PIXEL_TABLET_LANDSCAPE_INSETS.top -
        PIXEL_TABLET_LANDSCAPE_INSETS.bottom,
    };
    await openRide(page, OWNER_TABLET, query);

    // Full screen, as the ride started: whole, and the pair stacked as the owner saw it.
    for (const [how, seen] of await bothWays(page)) {
      expect(barsShownFaults(seen, OWNER_TABLET), `full screen, ${how}`).toEqual([]);
      expect(sitInPlace(seen), `full screen, ${how}`).toBe('under');
    }

    // 1. The bars drawn over the WebView: the insets arrive mid-ride.
    await applyInsets(page, PIXEL_TABLET_LANDSCAPE_INSETS);
    expect(await resolvedInsets(page)).toEqual(PIXEL_TABLET_LANDSCAPE_INSETS);
    const clear = {
      top: PIXEL_TABLET_LANDSCAPE_INSETS.top,
      bottom: OWNER_TABLET.height - PIXEL_TABLET_LANDSCAPE_INSETS.bottom,
    };
    for (const [how, seen] of await bothWays(page)) {
      const faults = barsShownFaults(seen, OWNER_TABLET);
      console.log(`#3594 ${arrangement}, insets, ${how}: faults ${faults.join('; ')}`);
      expect(faults, `insets, ${how}`).toEqual([]);
      const underABar = seen.panels.filter(
        (panel) =>
          panel.box.width * panel.box.height > 1 &&
          (panel.box.top < clear.top - SUBPIXEL_TOLERANCE ||
            panel.box.bottom > clear.bottom + SUBPIXEL_TOLERANCE),
      );
      expect(underABar.map(describeItem), `insets, ${how}`).toEqual([]);
      expect(sitInPlace(seen), `insets, ${how}`).toBe('beside');
      expect(seen.totals, `insets, ${how}`).toEqual(STRIP_LABELS);
    }

    // 2. The bars taken off the WebView: the insets gone, the viewport shrunk by them.
    await applyInsets(page, NO_INSETS);
    expect(await resolvedInsets(page)).toEqual(NO_INSETS);
    await page.setViewportSize({ width: shrunk.width, height: shrunk.height });
    for (const [how, seen] of await bothWays(page)) {
      const faults = barsShownFaults(seen, shrunk);
      console.log(`#3594 ${arrangement}, ${shrunk.name}, ${how}: faults ${faults.join('; ')}`);
      expect(faults, `${shrunk.name}, ${how}`).toEqual([]);
      expect(sitInPlace(seen), `${shrunk.name}, ${how}`).toBe('beside');
      expect(seen.totals, `${shrunk.name}, ${how}`).toEqual(STRIP_LABELS);
    }
    // Written to the test's output too, so a local run leaves the file for the owner.
    const path = testInfo.outputPath(`3594-1280x732-${arrangement.replaceAll(' ', '-')}.png`);
    await page.screenshot({ path });
    await testInfo.attach(`3594-1280x732-${arrangement}`, { path, contentType: 'image/png' });

    // 3. The bars hidden again: the full screen's layout back.
    await page.setViewportSize({ width: OWNER_TABLET.width, height: OWNER_TABLET.height });
    for (const [how, seen] of await bothWays(page)) {
      expect(barsShownFaults(seen, OWNER_TABLET), `full screen again, ${how}`).toEqual([]);
      expect(sitInPlace(seen), `full screen again, ${how}`).toBe('under');
    }
  });
}
