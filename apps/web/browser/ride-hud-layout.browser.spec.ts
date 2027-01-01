// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The ride HUD at the rider's own text size and with their panels turned off
 * — #2079, `game/hud/hud-layout-preference.ts`.
 *
 * #2079's criterion: *every text size passes the HUD layout specs at all nine
 * viewports*. `ride.browser.spec.ts` and its siblings measure the normal size;
 * this lays the same page out at *large* and *extra large*, written to the
 * device where Settings writes them (`ride-harness.tsx` §`?text=`), at every
 * overlay viewport, both ways (#1120), on a plain ride, in a room, in a
 * room's lap race, in a Delivery round and in a workout — PR #2235's review
 * found a race's standings over the leaning rider at 800×1280 in a room and
 * a lap race, which the plain ride alone did not show — and holds the
 * layout's own invariants:
 *
 * - every reading and control on the stage, uncovered, with no scrolling;
 * - every panel whole, and none laid over another;
 * - no panel over the leaning rider;
 * - a primary reading visibly larger than a secondary one;
 * - and the size the rider chose drawn where Settings says it is — on a
 *   tablet — and the normal size on a phone, which has no room for it.
 *
 * A reading a layout gives way to a mode's own (#419: a room's, a round's, a
 * race's) is clipped to a pixel, and a phone's route panel is not drawn while
 * a notice stands in its cell (#437); each mode's own spec holds which give
 * way at the normal size. Here an item or a panel laid out at no size is set
 * aside and named in the log, and power, *Pause* and *End ride* never are.
 *
 * And with every panel a rider may turn off turned off (`?hide=`), the same
 * invariants, the panels gone and the notices' cell still the HUD's.
 *
 * ⚠️ **Three files since #3544, and a reviewer who remembers one is reading
 * the old file.** This one took 384 to 615 s in its one worker, most of
 * `browser-4`'s 720 s stop on its own, and that shard reached the stop on
 * 2026-11-30 with a case not run. So it was divided by section with nothing
 * changed inside a case, as #2376 divided `ride.browser.spec.ts`: #2079 (the
 * text sizes and the hidden panels) and #2383 (the focus readout) stay here;
 * #2387 and #2417 (the totals strip), #2434 (Calories) and #2593 (the climb
 * callout and the road ahead) are `ride-hud-panels.browser.spec.ts`; and #3495
 * (a group ride) is `ride-hud-group.browser.spec.ts`. What the three read is
 * `ride-hud-faults.ts`. docs/agents/ci.md §"Browser shard 4's headroom —
 * #3544" says which shard holds which, and why.
 */

import { expect, test } from '@playwright/test';

import {
  ALWAYS_DRAWN,
  FOCUS_LABELS,
  MODES,
  PRIMARY_PIXELS,
  hasOwnMode,
  sizeFaults,
} from './ride-hud-faults';
import {
  LAPTOP_VIEWPORTS,
  OVERLAY_VIEWPORTS,
  TABLET_VIEWPORTS,
  bothWays,
  describeItem,
  layoutFaults,
  measure,
  named,
  openRide,
  roomGivesWay,
  sharedRide,
  type Viewport,
} from './ride-stage';
import type { StageItem } from './ride-harness';
import { attachSharedPageOnFailure, releaseSharedPage } from './shared-load';

test.afterAll(releaseSharedPage);

test.afterEach(async () => {
  await attachSharedPageOnFailure(test.info());
});

/** The primary value's size in px on a phone, at every text size: 2.5 rem. */
const PHONE_PRIMARY_PIXELS = 40;

/** The primary value's size in px on a tablet at the normal size: #2130's 3.815 rem. */
const TABLET_NORMAL_PRIMARY_PIXELS = 61.04;

/** A secondary value's size in px on a phone, at every text size: 1.5 rem. */
const PHONE_SECONDARY_PIXELS = 24;

/** A secondary value's size in px on a tablet: #2130's 2.45 rem. */
const TABLET_SECONDARY_PIXELS = 39.2;

/**
 * #2287: at extra large, on a landscape tablet 78 rem wide and 50 rem tall or
 * more (the owner's 1280×800), the secondary readings grow too: 2.7 rem
 * (`theme.css` §"THE HUD'S TEXT SIZE"). The 4:3 and upright tablets keep
 * 2.45 rem, and so does large.
 */
const WIDE_TABLET_EXTRA_LARGE_SECONDARY_PIXELS = 43.2;

/** Where #2287's larger secondary readings fit. */
function secondaryGrows(viewport: Viewport): boolean {
  return viewport.width >= 1248 && viewport.height >= 800;
}

/** The owner's least clearance between a race's standings and the actions panel. */
const STANDINGS_MARGIN_PIXELS = 16;

/** The landscape tablets, where the standings hang over the actions panel. */
const LANDSCAPE_TABLET = new Set(
  TABLET_VIEWPORTS.filter((each) => each.width > each.height).map((each) => each.name),
);

for (const size of ['large', 'extra-large'] as const) {
  for (const [mode, query] of MODES) {
    for (const viewport of OVERLAY_VIEWPORTS) {
      test(`#2079 the HUD at ${size} text holds its layout — ${mode} — ${viewport.name}`, async ({
        browser,
      }) => {
        const page = await sharedRide(
          browser,
          viewport,
          `${query === '' ? '?' : `${query}&`}text=${size}`,
        );
        const tablet = TABLET_VIEWPORTS.includes(viewport);
        for (const [how, seen] of await bothWays(page)) {
          const { faults, clipped } = sizeFaults(seen, viewport);
          console.log(
            `#2079 ${size} ${mode} ${viewport.name} ${how}: clipped ${clipped.join(', ')}`,
          );
          expect(faults, how).toEqual([]);
          const names = seen.items.map((each) => each.name);
          for (const name of ALWAYS_DRAWN) {
            expect(names, how).toContain(name);
            expect(clipped, how).not.toContain(name);
          }
          // The owner's ruling of 2026-11-06 (#2034): in a room at these
          // sizes the pacer, the ghost and the wind give way wherever
          // `roomGivesWay(viewport, true)` says — on every tablet and phone.
          if (query.includes('room=')) {
            for (const name of ['reading: Pacer', 'reading: Your best', 'reading: Wind']) {
              const reading = seen.items.find((each) => each.name === name);
              expect(reading, `${how}: ${name}`).toBeDefined();
              const hidden = (reading?.box.width ?? 0) * (reading?.box.height ?? 0) <= 1;
              expect(hidden, `${how}: ${name}`).toBe(roomGivesWay(viewport, true));
            }
          }
          // The owner's ruling of 2026-11-06 (#2034): a race's standings keep
          // 16 px or more above the actions panel on the landscape tablets.
          const standings = seen.panels.find((each) => each.name.includes('oyl-hud__standings'));
          const actions = seen.panels.find((each) => each.name.includes('oyl-hud__actions'));
          if (
            LANDSCAPE_TABLET.has(viewport.name) &&
            standings !== undefined &&
            actions !== undefined
          ) {
            const margin = actions.box.top - standings.box.bottom;
            console.log(
              `#2079 ${size} ${mode} ${viewport.name} ${how}: ${margin.toFixed(0)} px above the actions panel`,
            );
            expect(margin, how).toBeGreaterThanOrEqual(STANDINGS_MARGIN_PIXELS);
          }
          // Drawn at the rider's size on a tablet, and at the normal size on a
          // phone, which Settings says has no room for it.
          expect(seen.primaryValuePixels, how).toBe(
            tablet ? PRIMARY_PIXELS[size] : PHONE_PRIMARY_PIXELS,
          );
          // #2287: and the secondary readings at extra large where they fit.
          expect(seen.secondaryValuePixels, how).toBe(
            !tablet
              ? PHONE_SECONDARY_PIXELS
              : size === 'extra-large' && secondaryGrows(viewport)
                ? WIDE_TABLET_EXTRA_LARGE_SECONDARY_PIXELS
                : TABLET_SECONDARY_PIXELS,
          );
        }
      });
    }
  }
}

/**
 * #2318: and the give-way stays off a laptop's window. `roomGivesWay(viewport,
 * true)` is true at all nine overlay viewports, so the cases above read
 * "always hidden" there and would not see the large-text rule spread to a
 * window. In a 1280×720 or 1366×657 window the owner's ruling of 2026-11-06
 * (#2034) keeps the pacer's and the ghost's gaps and the wind, so at both
 * large sizes all three are drawn there. 1024×600 is left out: it gives them
 * way at the normal size too.
 *
 * ⚠️ **Read in a room's lap race with the sound row**, the one room state
 * that still keeps them in a window. Since #2286 a room race's compact
 * standings take their place there, at every text size, and in that lap race
 * the standings give way instead (`ride-room.browser.spec.ts` §"#2286").
 */
const LAPTOP_WINDOWS_THAT_KEEP_THEM = LAPTOP_VIEWPORTS.filter(
  (viewport) => !roomGivesWay(viewport, true),
);

test('#2318 the control — the room readings stay in two of the laptop windows', () => {
  expect(
    LAPTOP_WINDOWS_THAT_KEEP_THEM.map((each) => `${String(each.width)}×${String(each.height)}`),
  ).toEqual(['1280×720', '1366×657']);
});

for (const size of ['large', 'extra-large'] as const) {
  for (const viewport of LAPTOP_WINDOWS_THAT_KEEP_THEM) {
    test(`#2318 a room's lap race at ${size} text keeps Pacer, Your best and Wind — ${viewport.name}`, async ({
      browser,
    }) => {
      const page = await sharedRide(browser, viewport, `?room=lap-race&sounds=on&text=${size}`);
      for (const [how, seen] of await bothWays(page)) {
        for (const name of ['reading: Pacer', 'reading: Your best', 'reading: Wind']) {
          const reading = seen.items.find((each) => each.name === name);
          expect(reading, `${how}: ${name}`).toBeDefined();
          const area = (reading?.box.width ?? 0) * (reading?.box.height ?? 0);
          expect(area, `${how}: ${name} is drawn`).toBeGreaterThan(1);
        }
      }
    });
  }
}

test('#2079 the control — without the text size the primary value is the normal size', async ({
  browser,
}) => {
  const tablet = TABLET_VIEWPORTS[0];
  if (tablet === undefined) throw new Error('no tablet viewport');
  const page = await sharedRide(browser, tablet);
  const seen = await measure(page);
  expect(seen.primaryValuePixels).toBe(TABLET_NORMAL_PRIMARY_PIXELS);
  // Each size larger than the normal one, the reason for the setting.
  expect(PRIMARY_PIXELS.large).toBeGreaterThan(TABLET_NORMAL_PRIMARY_PIXELS);
  expect(PRIMARY_PIXELS['extra-large']).toBeGreaterThan(PRIMARY_PIXELS.large);
});

/**
 * #2079's last criterion: 48 px targets for the toggles. Each choice in
 * Settings' *Ride HUD* panel is its whole label, so the label is the target:
 * measured on a phone and a tablet, where a rider sets them.
 */
for (const viewport of [
  { width: 360, height: 800 },
  { width: 1280, height: 800 },
] as const) {
  test(`#2079 every Ride HUD choice in Settings is a 48 px target — ${String(viewport.width)}×${String(viewport.height)}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await page.goto('/reflow.html?data=populated');
    await page.waitForFunction(() => window.__oylReflow?.ready === true);
    await page.evaluate(async () => window.__oylReflow?.visit('#/settings/selected/ride-screen'));
    const choices = await page.evaluate(() =>
      [...document.querySelectorAll('.oyl-hud-layout__choice')].map((each) => {
        const box = each.getBoundingClientRect();
        return { text: (each.textContent ?? '').trim(), width: box.width, height: box.height };
      }),
    );
    // Six panels (#2263: the lap splits; #2386: the riders near you), three sizes, the two arrangements (#2383), the two route
    // panels (#2385), the totals strip (#2387), the two ways to show power
    // (#2420), the two Delivery layouts (#2514), the climb callout (#2593)
    // and the ride controls' auto-hide (#2600).
    expect(choices).toHaveLength(20);
    for (const choice of choices) {
      expect(choice.height, choice.text).toBeGreaterThanOrEqual(48);
      expect(choice.width, choice.text).toBeGreaterThanOrEqual(48);
    }
  });
}

for (const viewport of OVERLAY_VIEWPORTS) {
  test(`#2079 the HUD with every panel a rider may hide hidden — ${viewport.name}`, async ({
    browser,
  }) => {
    const page = await sharedRide(browser, viewport, '?hide=readings,route,graph,standings,laps');
    for (const [how, seen] of await bothWays(page)) {
      expect(layoutFaults(seen, viewport), how).toEqual([]);
      const names = seen.items.map((each) => each.name);
      // The route panel and the graph are gone; power and the controls are not.
      expect(names, how).not.toContain('the elevation strip');
      expect(names, how).not.toContain('the plan view');
      expect(names, how).not.toContain('the recent graph');
      expect(names, how).toContain('reading: Power (3 s)');
      expect(names, how).toContain('control: Pause');
      // The secondary tier keeps only the ride's times.
      expect(seen.secondary, how).toEqual(['Moving', 'Elapsed', 'Clock']);
    }
  });
}

/**
 * #5027: an upright phone with the readings, the route, or both turned off
 * draws no panel with nothing in it, and the gradient is whole inside a panel.
 * The graph is left on, as a rider who never touched it has it: no phone draws
 * it, so with the route off it used to hold an empty panel open. 2 px is a
 * panel that is not painted: its two transparent borders and nothing between.
 */
const PHONES: readonly Viewport[] = [
  ...OVERLAY_VIEWPORTS.filter((each) => !TABLET_VIEWPORTS.includes(each)),
  // The gradient is in the primary panel here (`theme.css` §"THE GRADIENT,
  // PRIMARY"), so with the readings off the secondary one holds nothing.
  { name: 'a tall phone upright — 412×915', width: 412, height: 915, unstagedFails: false },
];

for (const viewport of PHONES) {
  const upright = viewport.width < viewport.height;
  test(`#5027 turning panels off leaves no empty panel — ${viewport.name}`, async ({ page }) => {
    for (const hidden of ['readings', 'route', 'readings,route']) {
      await openRide(page, viewport, `?hide=${hidden}`);
      for (const [how, seen] of await bothWays(page)) {
        const at = `${hidden} off, ${how}`;
        const drawn = seen.panels.filter((each) => each.box.height > 2 && each.box.width > 2);
        expect(layoutFaults({ ...seen, panels: drawn }, viewport), at).toEqual([]);
        const held = (panel: StageItem): readonly StageItem[] =>
          seen.items.filter(
            (each) =>
              each.box.width * each.box.height > 1 &&
              each.box.left >= panel.box.left &&
              each.box.right <= panel.box.right &&
              each.box.top >= panel.box.top &&
              each.box.bottom <= panel.box.bottom,
          );
        expect(
          drawn.filter((each) => held(each).length === 0).map(describeItem),
          `${at}: panels with nothing in them`,
        ).toEqual([]);
        const gradient = named(seen.items, 'reading: Gradient');
        expect(
          drawn.filter((each) => held(each).includes(gradient)),
          `${at}: ${describeItem(gradient)} whole in one panel`,
        ).toHaveLength(1);
        // And the panel that holds it alone is the size of it, not a bar.
        const secondary = drawn.find((each) => each.name.includes('oyl-hud__fields--secondary'));
        if (upright && hidden.startsWith('readings') && secondary !== undefined) {
          expect(held(secondary), at).toEqual([gradient]);
          expect(secondary.box.width, at).toBeLessThan(viewport.width / 2);
        }
      }
    }
  });
}

/**
 * #2383 — THE FOCUS READOUT, at every overlay viewport, in every mode, both
 * ways (#1120): the same invariants as every other arrangement (everything
 * on the stage, uncovered; no panel over another or over the leaning rider;
 * a large value visibly larger than a small one), and its own:
 *
 * - the readout holds the six readings #2383 names and the ride's time
 *   (#2382), in that order, and on this harness, which records, no dash;
 * - neither tier is drawn, and the readout is centred on the stage;
 * - and a ride with a mode of its own — a room, a lap race, a Delivery round
 *   — keeps the full arrangement (`HudCore.tsx` §`isModeReading`): measured
 *   with the readout in it, a panel was over the leaning rider on an upright
 *   phone and a race's standings over the controls on the 4:3 tablet.
 */

for (const [mode, query] of MODES.filter(([, each]) => !hasOwnMode(each))) {
  for (const viewport of OVERLAY_VIEWPORTS) {
    test(`#2383 the focus readout holds its layout — ${mode} — ${viewport.name}`, async ({
      browser,
    }) => {
      const page = await sharedRide(
        browser,
        viewport,
        `${query === '' ? '?' : `${query}&`}arrangement=focus`,
      );
      const tablet = TABLET_VIEWPORTS.includes(viewport);
      for (const [how, seen] of await bothWays(page)) {
        const { faults, clipped } = sizeFaults(seen, viewport);
        console.log(`#2383 ${mode} ${viewport.name} ${how}: clipped ${clipped.join(', ')}`);
        expect(faults, how).toEqual([]);
        expect(seen.focus, how).toEqual(FOCUS_LABELS);
        for (const label of FOCUS_LABELS) {
          expect(clipped, how).not.toContain(`reading: ${label}`);
        }
        expect(
          seen.focusValues.filter((value) => value.startsWith('—')),
          how,
        ).toEqual([]);
        expect(seen.primary, how).toEqual([]);
        expect(seen.secondary, how).toEqual([]);
        for (const name of ALWAYS_DRAWN) expect(clipped, how).not.toContain(name);
        expect(seen.primaryValuePixels, how).toBe(
          tablet ? TABLET_NORMAL_PRIMARY_PIXELS : PHONE_PRIMARY_PIXELS,
        );
        const focus = seen.panels.find((each) => each.name.includes('oyl-hud__focus'));
        expect(focus, how).toBeDefined();
        if (focus !== undefined) {
          const centre = (focus.box.left + focus.box.right) / 2;
          expect(Math.abs(centre - viewport.width / 2), how).toBeLessThanOrEqual(1);
        }
      }
    });
  }
}

for (const [mode, query] of MODES.filter(([, each]) => hasOwnMode(each))) {
  test(`#2383 ${mode} keeps the full arrangement with focus chosen`, async ({ browser }) => {
    const viewport = OVERLAY_VIEWPORTS.find((each) => each.width === 360 && each.height === 800);
    if (viewport === undefined) throw new Error('no 360×800 viewport');
    const page = await sharedRide(browser, viewport, `${query}&arrangement=focus`);
    const seen = await measure(page);
    expect(sizeFaults(seen, viewport).faults).toEqual([]);
    expect(seen.focus).toEqual([]);
    expect(seen.primary).toContain('Power (3 s)');
  });
}
