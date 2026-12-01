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

import { expect, test } from '@playwright/test';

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
import {
  OVERLAY_VIEWPORTS,
  TABLET_VIEWPORTS,
  bothWays,
  measure,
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
    }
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
 * #3614, the owner's ruling of 2026-12-01: the group's plan is made in a
 * worker, the chooser says so while it is, and nothing on the page waits for
 * it but *Ride*. The harness's first route is 40 km of hills
 * (`ride-harness.tsx` §`route`), where one solve is over a second on a desk:
 * were it run on the page's thread, the page could not be read or typed into
 * while the line below says a plan is being made, and no case here could see
 * that line at all.
 *
 * ⚠️ No time is asserted. The longest task the page's own thread ran from the
 * press to the plan landing (the browser's own `longtask` entries, which are
 * tasks of over 50 ms) is attached to the run as an annotation, to be read,
 * not to gate on. ⚠️ Not the gap between two frames: under this gate's
 * software renderer `requestAnimationFrame` stalls for half a second at a
 * time with no task running at all, measured while writing this case.
 */
test('#3614 the group plan on a 40 km route is made in a worker: the chooser says so, keeps answering, and Ride waits for it', async ({
  page,
}) => {
  const workers: string[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  const viewport = TABLET_VIEWPORTS.find((each) => each.width === 1280 && each.height === 800);
  if (viewport === undefined) throw new Error('no 1280×800 viewport');
  await openRide(page, viewport, '?picker=chooser');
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
  await page.getByRole('switch', { name: 'Ride with a group' }).click();
  await expect(planning).toHaveText('Planning the group’s ride…');
  await expect(planning).toHaveAttribute('role', 'status');
  await expect(ride).toHaveAttribute('aria-busy', 'true');
  await expect(ride).toHaveAttribute('aria-disabled', 'true');

  // The controls answer while the plan is being made, and a new speed supersedes the old solve.
  const speed = page.getByLabel(/^Group average speed/);
  await speed.fill('31');
  await expect(speed).toHaveValue('31');
  const size = page.getByLabel('Riders in the group, besides you');
  await size.selectOption('7');
  await expect(size).toHaveValue('7');
  await expect(planning).toHaveText('Planning the group’s ride…');

  // The plan lands: the line empties, and Ride is itself again.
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
  console.log(`#3614: longest task on the page while the plan was made: ${read}`);
});
