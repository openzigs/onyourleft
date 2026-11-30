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
import { OVERLAY_VIEWPORTS, TABLET_VIEWPORTS, bothWays, measure, sharedRide } from './ride-stage';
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
 * - on a tablet, #2383's invariants whole (everything on the stage,
 *   uncovered; no panel over another or over the leaning rider; a large value
 *   visibly larger than a small one), with *Pull off left* and *Sit in* drawn
 *   and never clipped;
 * - ⚠️ on a phone, no fault the FULL arrangement does not have on the same
 *   group ride, and the readout itself never over the rider. A group ride's
 *   actions panel, with *Pull off left* and *Sit in* under *Pause*, is too
 *   tall for a phone in either arrangement — on its side it runs below the
 *   stage, upright it is over the leaning rider — which is not this
 *   arrangement's and is filed on its own, #3496.
 *
 * And with nothing chosen, the full arrangement as it was: the strip's two
 * fields in the tiers, no readout and no strip.
 */
const GROUP_FOCUS_LABELS = [...FOCUS_LABELS, 'In line', 'Group', 'Draft'];

/** The group's two readings, drawn whole at every viewport. */
const GROUP_READINGS_DRAWN = ['reading: In line', 'reading: Group'];

/** The group's two controls, drawn whole on a tablet. */
const GROUP_CONTROLS_DRAWN = ['control: Pull off left', 'control: Sit in'];

/**
 * A fault without its boxes and without saying whether a lost item is off the
 * stage or covered, so the same fault in two arrangements compares equal.
 */
function faultKind(fault: string): string {
  return fault.replace(/ \[[^\]]*\]/g, '').replace(/ COVERED$/, '');
}

for (const viewport of OVERLAY_VIEWPORTS) {
  const tablet = TABLET_VIEWPORTS.includes(viewport);
  for (const size of tablet ? (['normal', 'large'] as const) : (['normal'] as const)) {
    test(`#3495 a group ride keeps the focus readout and the totals strip — ${size} text — ${viewport.name}`, async ({
      browser,
    }) => {
      const text = size === 'normal' ? '' : `&text=${size}`;
      // A phone's control: the same group ride in the full arrangement,
      // measured first, as a worker holds one shared page at a time.
      const full = tablet
        ? undefined
        : new Set(
            sizeFaults(
              await measure(await sharedRide(browser, viewport, '?group=ride')),
              viewport,
            ).faults.map(faultKind),
          );
      const page = await sharedRide(
        browser,
        viewport,
        `?group=ride&arrangement=focus&totals=strip${text}`,
      );
      for (const [how, seen] of await bothWays(page)) {
        const { faults, clipped } = sizeFaults(seen, viewport);
        console.log(
          `#3495 ${size} ${viewport.name} ${how}: full ${[...(full ?? [])].join('; ')}; faults ${faults.join('; ')}; given way ${seen.givenWay.join(', ')}; clipped ${clipped.join(', ')}`,
        );
        if (full === undefined) {
          expect(faults, how).toEqual([]);
        } else {
          expect(
            faults.filter((fault) => !full.has(faultKind(fault))),
            `${how}: faults the full arrangement does not have`,
          ).toEqual([]);
          expect(
            faults.filter((fault) => fault.includes('oyl-hud__focus')),
            how,
          ).toEqual([]);
        }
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
        for (const name of [...GROUP_READINGS_DRAWN, ...(tablet ? GROUP_CONTROLS_DRAWN : [])]) {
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
