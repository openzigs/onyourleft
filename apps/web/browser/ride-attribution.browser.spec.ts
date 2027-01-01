// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #1552 attribution on a mapped ride — the OpenStreetMap credit on the ride
 * screen, in a real engine, exactly when the ride's world was given map data.
 *
 * `ride.html?corridor=archive` reads the harness route's corridor through the
 * product's own port from the synthetic archive (`ride-corridor.ts`), rides
 * it, and the credit must be in the HUD's region as text, found by an
 * accessible locator, OUTSIDE every panel, in its place on the road on its
 * own opaque backing, and over nothing — no panel, no control, not the leaning
 * rider — at every overlay viewport, both with anchor positioning and
 * without. `?corridor=none` is the control: the realistic world asked for and
 * no map data, so no credit.
 *
 * ⚠️ **Where it is, since the owner's ruling on #1572** (ADR 0054 D-3.6, D-8
 * Q3): a small line in a corner of the game view, clear of the HUD —
 * `theme.css` §"THE MAP DATA'S CREDIT" says which corner, and why a phone on
 * its side has none to give and gets the bottom-centre under the rider. The first
 * version put it inside the actions panel; this file held it there.
 *
 * ⚠️ The issue names `game.html?realistic&corridor=archive`. `game.html` is
 * the renderer's probe page and mounts no `GameView`, so it has no HUD to
 * carry a credit; `ride.html` is the page that rides the real `GameView` under
 * the real shell, and is where this is measured. `ride-corridor.ts` says why
 * the page's renderer stays in the stylised world.
 */

import { expect, test, type Page } from '@playwright/test';

import { RIDER_HEIGHT_METRES } from '../src/game/bicycle';
import {
  CAMERA_BEHIND_METRES,
  CAMERA_TARGET_AHEAD_METRES,
  cameraRig,
  projectToFrame,
} from '../src/game/camera';
import { OSM_ATTRIBUTION } from '../src/map/basemap';

import {
  HUD_SURFACE,
  OVERLAY_VIEWPORTS,
  bothWays,
  describeItem,
  inside,
  named,
  openRide,
  overlap,
  riderBox,
  sharedRide,
  SUBPIXEL_TOLERANCE,
  type Viewport,
} from './ride-stage';
import { attachSharedPageOnFailure, releaseSharedPage } from './shared-load';

import type { Box, StageMeasurement } from './ride-harness';

// The page the cases below share goes when this file's cases do (`shared-load.ts`).
test.afterAll(releaseSharedPage);
// What a red shared case read, since the `page` fixture's screenshot is not it (#1076).
test.afterEach(async () => {
  await attachSharedPageOnFailure(test.info());
});

/** `tokens.ts` §`hudInkMuted`, as the engine reports it. */
const HUD_INK_MUTED = 'rgb(157, 163, 168)';

/** The credit as an assistive technology finds it: text in the HUD's region. */
const credit = (page: Page) =>
  page.getByRole('region', { name: 'Ride metrics' }).getByText(OSM_ATTRIBUTION, { exact: true });

/** `theme.css` §`--oyl-space-sm`: the gap the HUD's grid keeps between its panels. */
const PANEL_GAP = 8;

/** `HudPanel`'s class for the credit, which the harness measures as a panel. */
const CREDIT_CLASS = 'oyl-hud__attribution';

/** The column layout (`theme.css` §"COLUMN"): under 46 rem wide, 47 rem tall or more. */
function isColumn(viewport: Viewport): boolean {
  return viewport.width < 736 && viewport.height >= 752;
}

/** The SHORT corners layout (a phone on its side): 46 rem wide or more, 30 rem tall or less. */
function isShortCorners(viewport: Viewport): boolean {
  return viewport.width >= 736 && viewport.height <= 480;
}

/**
 * The rides the HUD is most crowded on, each with map data: what `ride.browser`,
 * `ride-notices`, `ride-workout` and `ride-room` measure without a credit.
 * A crowded panel is where a corner line would first meet something.
 */
const CROWDED: readonly { readonly name: string; readonly query: string }[] = [
  // #576: on a phone on its side the side camera's row is lifted into the
  // bottom-start strip, which on CI's fonts left the credit no room there.
  { name: 'sounds on and a side camera filming', query: '&side=filming&sounds=on' },
  // #647's standing notice, which takes the route panel's cell on a phone.
  { name: 'a standing notice and a workout', query: '&keepalive=failed&trainer=workout' },
  // #789: a race with *Report*'s three reasons open — the tallest actions panel.
  { name: 'a race with Report open', query: '&room=report' },
  // #1347: a race's standings, a panel of its own on a tablet.
  { name: 'a race with its standings', query: '&room=standings' },
];

/**
 * The credit, measured: on screen, on top, over no other panel and no item
 * on the stage (a reading, a control, a line), and clear of the leaning rider.
 */
function clearOfEverything(seen: StageMeasurement, viewport: Viewport, how: string): void {
  const line = seen.panels.find((each) => each.name === CREDIT_CLASS);
  if (line === undefined) throw new Error(`${how}: no credit on the stage`);
  expect(inside(line.box, viewport) && line.onTop, `${how}: ${describeItem(line)}`).toBe(true);
  expect(
    seen.panels
      .filter((each) => each !== line && each.box.height > 1 && overlap(each.box, line.box))
      .map(describeItem),
    `${how}: panels under ${describeItem(line)}`,
  ).toEqual([]);
  expect(
    seen.items
      .filter((each) => each.name !== 'the map credit' && overlap(each.box, line.box))
      .map(describeItem),
    `${how}: items under ${describeItem(line)}`,
  ).toEqual([]);
  expect(overlap(line.box, riderBox(viewport)), `${how}: over the rider`).toBe(false);
}

/** #5027: the helmets of riders up the road, where this viewport's frame has them. */
function helmetsAhead(viewport: Viewport): readonly { readonly name: string; readonly box: Box }[] {
  const aspect = viewport.width / viewport.height;
  const found: { name: string; box: Box }[] = [];
  for (const grade of [0, 0.02, 0.04]) {
    // Along +x, so the frame's right is +z (`camera.ts` §`projectToFrame`).
    const rig = cameraRig({
      x: 0,
      y: 0,
      z: 0,
      headingX: 1,
      headingZ: 0,
      eyeRoadY: -grade * CAMERA_BEHIND_METRES,
      targetRoadY: grade * CAMERA_TARGET_AHEAD_METRES,
      targetAheadMetres: CAMERA_TARGET_AHEAD_METRES,
    });
    for (const ahead of [15, 20, 30, 45, 60]) {
      for (const across of [-1.5, 0, 1.5]) {
        const top = { x: ahead, y: grade * ahead + RIDER_HEIGHT_METRES, z: across };
        const point = projectToFrame(rig, aspect, top);
        const under = projectToFrame(rig, aspect, { ...top, y: top.y - HELMET_METRES });
        if (point === undefined || under === undefined) throw new Error('a helmet off the frame');
        const height = (under.top - point.top) * viewport.height;
        const middle = point.left * viewport.width;
        found.push({
          name: `${String(ahead)} m ahead, ${String(across)} m across, ${String(grade * 100)} %`,
          box: {
            left: middle - height / 2,
            right: middle + height / 2,
            top: point.top * viewport.height,
            bottom: under.top * viewport.height,
            width: height,
            height,
          },
        });
      }
    }
  }
  return found;
}

/** A helmet, top to chin: what the credit hid of a rider. */
const HELMET_METRES = 0.25;

test.describe('#1552 attribution on a mapped ride', () => {
  for (const viewport of OVERLAY_VIEWPORTS) {
    test(`the credit is in its place, out of every panel, on its own backing and over nothing — ${viewport.name}`, async ({
      browser,
    }) => {
      const page = await sharedRide(browser, viewport, '?corridor=archive');
      await expect(credit(page)).toBeVisible();
      await expect(credit(page)).toHaveCount(1);
      const painted = await credit(page).evaluate((line) => ({
        // Not a live region: nothing about it changes.
        live: line.closest('[role="status"], [role="alert"], [aria-live]') !== null,
        // Clear of the HUD: in no panel, not even the actions panel it was in.
        inPanel: line.closest('.oyl-hud__panel') !== null,
        colour: getComputedStyle(line).color,
        // #423: over the world, so its own backing is the HUD's opaque surface.
        backing: getComputedStyle(line).backgroundColor,
        opacity: getComputedStyle(line).opacity,
      }));
      expect(painted).toEqual({
        live: false,
        inPanel: false,
        colour: HUD_INK_MUTED,
        backing: HUD_SURFACE,
        opacity: '1',
      });

      const rider = riderBox(viewport);
      for (const [how, seen] of await bothWays(page)) {
        clearOfEverything(seen, viewport, how);
        const line = named(seen.items, 'the map credit');
        const route = seen.panels.find((each) => each.name.includes('oyl-hud__route'));
        if (route === undefined) throw new Error(`${how}: no route panel`);
        const where = `${how}: ${describeItem(line)} beside ${describeItem(route)}`;
        if (isShortCorners(viewport)) {
          // A phone on its side: bottom-centre, between the bottom panels and
          // under the rider (`theme.css` says why it is not a corner there).
          const centre = (line.box.left + line.box.right) / 2;
          expect(Math.abs(centre - viewport.width / 2), where).toBeLessThanOrEqual(
            SUBPIXEL_TOLERANCE,
          );
          expect(Math.abs(line.box.bottom - route.box.bottom), where).toBeLessThanOrEqual(
            SUBPIXEL_TOLERANCE,
          );
          // …and kept from both bottom panels by at least the gap the HUD's
          // grid keeps between panels (`--oyl-space-sm`), as a panel would be.
          const actions = seen.panels.find((each) => each.name.includes('oyl-hud__actions'));
          if (actions === undefined) throw new Error(`${how}: no actions panel`);
          expect(line.box.left - route.box.right, where).toBeGreaterThanOrEqual(PANEL_GAP);
          expect(
            actions.box.left - line.box.right,
            `${where}, ${describeItem(actions)}`,
          ).toBeGreaterThanOrEqual(PANEL_GAP);
        } else {
          // The corner: the start edge, where the primary readings begin…
          const primary = seen.panels.find((each) =>
            each.name.includes('oyl-hud__fields--primary'),
          );
          if (primary === undefined) throw new Error(`${how}: no primary panel`);
          expect(Math.abs(line.box.left - primary.box.left), where).toBeLessThanOrEqual(
            SUBPIXEL_TOLERANCE,
          );
          // …hung from the route panel: above it on a tablet, under it (in
          // the sky) on a phone upright.
          const gap = isColumn(viewport)
            ? line.box.top - route.box.bottom
            : route.box.top - line.box.bottom;
          expect(gap, where).toBeGreaterThan(0);
          expect(gap, where).toBeLessThan(16 + SUBPIXEL_TOLERANCE);
        }
        // Pause and End ride are still on screen and on top…
        for (const control of ['control: Pause', 'control: End ride']) {
          const seenControl = named(seen.items, control);
          expect(
            inside(seenControl.box, viewport) && seenControl.onTop,
            `${how}: ${describeItem(seenControl)}`,
          ).toBe(true);
        }
        // …and no panel, the credit among them, is over the rider.
        expect(
          seen.panels.filter((each) => overlap(each.box, rider)).map(describeItem),
          how,
        ).toEqual([]);
      }
    });
  }

  for (const crowded of CROWDED) {
    for (const viewport of OVERLAY_VIEWPORTS) {
      test(`on a crowded ride — ${crowded.name} — the credit is still over nothing — ${viewport.name}`, async ({
        browser,
      }) => {
        const page = await sharedRide(browser, viewport, `?corridor=archive${crowded.query}`);
        await expect(credit(page)).toBeVisible();
        for (const [how, seen] of await bothWays(page)) {
          clearOfEverything(seen, viewport, how);
        }
      });
    }
  }

  /**
   * #5027: in a lap race upright the credit was across the middle of the road
   * just where the helmets ahead are. Held against helmets projected through
   * the game's own camera (`projectToFrame`): riders 15 to 60 m ahead, up to
   * 1.5 m to either side of the rider, the road between level and climbing 4 %.
   *
   * At 360×752 alone did the old one-line credit cover one of those helmets, so
   * its own edge is held too, at every upright phone: it ended 202 px across,
   * about the middle of each, and now ends 117 to 129 px across.
   */
  for (const viewport of OVERLAY_VIEWPORTS.filter(isColumn)) {
    test(`#5027 in a lap race the credit is clear of the helmets ahead — ${viewport.name}`, async ({
      browser,
    }) => {
      const page = await sharedRide(browser, viewport, '?corridor=archive&room=lap-race');
      await expect(credit(page)).toBeVisible();
      for (const [how, seen] of await bothWays(page)) {
        clearOfEverything(seen, viewport, how);
        const line = named(seen.items, 'the map credit');
        expect(line.box.right, `${how}: ${describeItem(line)}`).toBeLessThan(viewport.width * 0.4);
        const covered = helmetsAhead(viewport).filter((each) => overlap(each.box, line.box));
        expect(
          covered.map((each) => each.name),
          `${how}: helmets under ${describeItem(line)}`,
        ).toEqual([]);
      }
    });
  }

  test('the HUD keeps its own palette on a dark page, so the pair is the same AA pair', async ({
    page,
  }) => {
    const viewport = OVERLAY_VIEWPORTS[0];
    if (viewport === undefined) throw new Error('no overlay viewport');
    await page.emulateMedia({ colorScheme: 'dark' });
    await openRide(page, viewport, '?corridor=archive');
    const painted = await credit(page).evaluate((line) => ({
      dark: window.matchMedia('(prefers-color-scheme: dark)').matches,
      colour: getComputedStyle(line).color,
      backing: getComputedStyle(line).backgroundColor,
    }));
    expect(painted).toEqual({ dark: true, colour: HUD_INK_MUTED, backing: HUD_SURFACE });
  });

  test('the control — the realistic world asked for, no map data: no credit', async ({ page }) => {
    const viewport = OVERLAY_VIEWPORTS[0];
    if (viewport === undefined) throw new Error('no overlay viewport');
    await openRide(page, viewport, '?corridor=none');
    // The ride is on the stage, so "absent" is not "not rendered yet".
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
    await expect(page.getByText(OSM_ATTRIBUTION)).toHaveCount(0);
  });

  // #4408, ADR 0116: the read is still running as the ride starts, and is
  // answered on the stage — the real renderer handed a corridor mid-ride.
  test('a read answered once the ride has started: the ride goes on drawing, and the credit comes with the map', async ({
    page,
  }) => {
    const viewport = OVERLAY_VIEWPORTS[0];
    if (viewport === undefined) throw new Error('no overlay viewport');
    const thrown: string[] = [];
    page.on('pageerror', (error) => thrown.push(error.message));
    await openRide(page, viewport, '?corridor=late');
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
    await expect(page.getByText(OSM_ATTRIBUTION)).toHaveCount(0);
    await expect(page.locator('.oyl-hud__street-map')).toHaveCount(0);

    await page.evaluate(() => {
      window.__oylAnswerCorridor?.();
    });
    await expect(credit(page)).toBeVisible();
    await expect(page.locator('.oyl-hud__street-map')).toHaveCount(1);

    // The world is still drawn and still moving: two pictures of the canvas
    // alone, both after the take-up, that differ, and nothing thrown in a frame.
    const world = (): Promise<Buffer> =>
      page.locator('canvas.oyl-game__world').screenshot({
        style:
          '* { visibility: hidden !important } canvas.oyl-game__world { visibility: visible !important }',
      });
    const taken = await world();
    await expect
      .poll(async () => (await world()).equals(taken), { message: 'the world stopped' })
      .toBe(false);
    expect(thrown).toEqual([]);
  });
});
