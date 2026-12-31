// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The owner's realistic page's instruments, in the pinned Chromium — #616.
 *
 * `realistic.html` is NOT a gate (`realistic-harness.ts` says so): its numbers
 * come from the tablet's GPU. What IS checkable here is that the instruments
 * #615 reads on the tablet measure what they claim to:
 *
 * 1. **The triangle counter** — counted at the WebGL draw calls
 *    (`realistic/draws.ts`) — agrees with three's own
 *    `renderer.info.render.triangles` for the same frame, within 1 %.
 * 2. **The layer switch** (`realistic/layers.ts`) placed every object in the
 *    real view's scene, and every layer it can switch holds something there.
 * 3. **The control**: the same frame with `?layers=-vegetation` counts at least
 *    100 000 fewer triangles. Without it, a counter returning a constant — or a
 *    switch that hid nothing — would pass (1) and (2) untouched.
 *
 * Both loads hold the rider still (`at=`) and the ladder still (`ladder=0`), so
 * the two frames are the same frame bar the one layer: the rung, the camera
 * and the scenery's placement do not move between them.
 *
 * And since #1623, **the route's own season**: the same held frame on a
 * July day and on an autumn or a winter one draws a different picture in the
 * same draw calls and triangles, from the same files.
 *
 * The default URL's road is read back too, by its fingerprint, on the #616
 * load (#1559): the same road every validation 0002 row was taken on. And
 * since #3282 that load's held frame is drawn at every realistic rung in turn,
 * each never costing more than the one above (`realistic-rungs.ts`).
 *
 * And since #3283, **the moving cars**: `town=streets` with `levers=-pacer`
 * puts the free ride's oncoming cars in the frame, so real WebGL draws them in
 * the parked cars' one belt with their corners rewritten in place. One load:
 * the shard's last (`nightly-split.test.ts` §"#1698"); the pacer's side, none,
 * is `realistic/town.test.ts` §"the realistic page's `pacer` lever".
 *
 * ⚠️ **The page's other describes are in two more files since #1698**: the
 * tree levers (#1283, #1294, #1523) in `realistic-trees.browser.spec.ts`, and
 * the village road (#1559), the mapped-blobs lever (#1657) and the holiday
 * decorations (#1624) in `realistic-town.browser.spec.ts`. One file was one
 * nightly job, and its loads outgrew that job's 840 s stop; each file is a
 * job of its own now (docs/agents/ci.md §4c §"Four nightly browser shards —
 * #1698"), and `realistic-ride.ts` is the load they share.
 *
 * ⚠️ **What it does not prove**: anything about the tablet's GPU clock, which
 * is what the switch is FOR — that is validation 0002's Part for #616, run by
 * the owner. And it holds only the vegetation to a number; the other six
 * layers are held to "placed, and not empty" and to `layers.test.ts`.
 */

import { expect, test, type Page } from '@playwright/test';

import { MOVING_CARS_MAX } from '../src/game/moving-cars';
import {
  REALISTIC_PARKED_CAR_TRIANGLES,
  REALISTIC_GROUND_COVER_DRAW_CALLS,
  REALISTIC_GROUND_COVER_TRIANGLES,
  REALISTIC_WOODED_DRAW_CALLS,
} from '../src/game/realistic-budget';

import { NIGHTLY } from './nightly';
import { LAYERS } from './realistic/config';
import { realisticRoute, routeDigest } from '../src/demo/synthetic-road';
import {
  FRAME_DRAW_CALLS_AT_2550,
  frameReading,
  HELD,
  REALISTIC_LOAD_BUDGET_MS,
  ride,
  SIXTEENTH_PAGE,
} from './realistic-ride';
import { holdsEveryRung } from './realistic-rungs';

/**
 * The least of the wooded hold's 1280 × 720 frame the ground cover must
 * change, in pixels — #4642: **4 000**, under a third of the 12 992 part 1
 * measured in the pinned Chromium (332 pieces, on the page's default date)
 * and under a tenth of part 2's 43 116 (326 pieces, 2026-12-24), most of
 * which is the road's worn edge. A belt that drew nothing, or drew its cards
 * under the ground, would change none.
 */
const COVER_PIXELS_AT_LEAST = 4_000;

/** How far the draw-call count and three's may differ on one frame (#616). */
const AGREEMENT = 0.01;

/**
 * The least #616's control must remove: a counter that reports a constant
 * removes none.
 *
 * ⚠️ **It was 100 000 until #1294, and a reviewer who remembers that is
 * reading the scanned firs' figure.** The vegetation on this frame was about
 * 156 700 triangles while its firs were scans of 24 000 each; with the
 * generated firs it is 92 666 (131 684 against 39 018, 2026-10-12), which is
 * the point of generating them. 60 000 is still two thirds of the layer.
 */
const VEGETATION_AT_LEAST = 60_000;

/*
 * #1623's two helpers, at the top of the file rather than inside its describe
 * (#1698): `nightly-split.test.ts` counts a describe's loads by its
 * `ride(page` and `ridden(page` calls, and `ridden`'s own `ride` inside the
 * describe would count one load too many.
 */

type Ridden = Awaited<ReturnType<typeof ride>> & {
  readonly files: readonly string[];
  readonly shot: Buffer;
};

/** Rides `query` on `date`: the run, the realistic files its load fetched, and its held frame. */
const ridden = async (page: Page, query: string, date: string): Promise<Ridden> => {
  const fetched: string[] = [];
  const listen = (request: { url: () => string }): void => {
    const file = /\/realistic\/([^/?]+)$/.exec(new URL(request.url()).pathname)?.[1];
    if (file !== undefined) fetched.push(file);
  };
  page.on('request', listen);
  const run = await ride(page, `${query}&date=${date}`);
  page.off('request', listen);
  const shot = await page.screenshot();
  await test.info().attach(`${query}&date=${date}`, { body: shot, contentType: 'image/png' });
  return { ...run, files: [...new Set(fetched)].sort(), shot };
};

/**
 * The same frame in the same calls, from the same files, as `july`; and in
 * the same triangles, or in fewer once its broadleaves are `bare` (#4860: a
 * bare crown is drawn from about a third of its cards).
 */
const costsNothing = (run: Ridden, july: Ridden, bare = false): void => {
  // Not vacuous: the page fetched the world it draws.
  expect(july.files.length).toBeGreaterThan(10);
  // #4642: but for the ground cover, whose cards ARE the season's — flowers
  // in July, fallen leaves in October, and on snow only what stands through
  // it — in its one call, and never more than its ceiling. A town under full
  // snow has none left standing, and a belt with no card makes no call: so
  // the cover's own call is set aside on both sides, and never a second one.
  const cover = (ridden: Ridden): number => ridden.page.groundCover?.triangles ?? 0;
  const coverCalls = (ridden: Ridden): number =>
    cover(ridden) > 0 ? REALISTIC_GROUND_COVER_DRAW_CALLS : 0;
  // A season is uniforms on materials already drawn, and no call of its own.
  expect(run.result.lastFrame.calls - coverCalls(run)).toBe(
    july.result.lastFrame.calls - coverCalls(july),
  );
  expect(cover(run)).toBeLessThanOrEqual(REALISTIC_GROUND_COVER_TRIANGLES);
  const [now, then] = [run, july].map((each) => each.result.lastFrame.triangles - cover(each));
  if (bare) expect(now).toBeLessThan(then as number);
  else expect(now).toBe(then);
  expect(run.result.drawCalls - coverCalls(run)).toBe(july.result.drawCalls - coverCalls(july));
  // No texture, no sky and no model is added: the same files, the same bytes held
  // (#4860: the bare trees' picture is loaded with the rest, in July too).
  expect(run.files).toEqual(july.files);
  expect(run.page.textures?.bytes).toBe(july.page.textures?.bytes);
  expect(run.result.rung).toBe(july.result.rung);
};
test.describe('the realistic page’s instruments — #616', { tag: NIGHTLY }, () => {
  test('counts triangles as three does, and switching the vegetation off removes them', async ({
    page,
  }) => {
    test.setTimeout(2 * REALISTIC_LOAD_BUDGET_MS);

    const all = await ride(page, HELD);
    const { triangles, rendererTriangles } = all.result.lastFrame;
    console.log(
      `#616 all layers on: ${String(triangles)} triangles counted at the draw calls, ` +
        `${String(rendererTriangles)} by three; ${String(all.result.drawCalls)} draw calls; ` +
        `layers ${JSON.stringify(all.page.layers)}`,
    );
    expect(all.result.layersOff).toEqual([]);
    // #1559: the default URL rides the road every Part Z and AH row was taken
    // on (`route.test.ts` pins it), with no village in this frame.
    expect(all.page.routeDigest).toBe(routeDigest(realisticRoute()));
    expect(all.page.census?.structures.church.carried).toBe(0);
    // #639's own criterion, on the page it names and the load this already
    // pays for: the wooded view at `at=2550`, counted at the draw calls, is at
    // or under the budget. The rider and the ladder are held, so the window's
    // mean is one frame's count repeated. Each tree's materials drawn apart —
    // `three-renderer.ts` §`setRealisticMaterialsMerged` — puts it at 39.
    expect(all.result.drawCalls).toBeGreaterThan(0);
    expect(all.result.drawCalls).toBeLessThanOrEqual(REALISTIC_WOODED_DRAW_CALLS);
    expect(rendererTriangles, 'three drew no frame through the switch').toBeDefined();
    expect(triangles).toBeGreaterThan(0);
    expect(all.result.trianglesPerFrame).toBeGreaterThan(0);
    expect(Math.abs(triangles - (rendererTriangles ?? 0))).toBeLessThanOrEqual(
      AGREEMENT * (rendererTriangles ?? 0),
    );

    // Every object in the real scene is owned, and every layer is in it.
    const census = all.page.layers;
    expect(census?.unplaced).toEqual([]);
    for (const layer of LAYERS) {
      expect(census?.objects[layer], `the ${layer} layer holds nothing`).toBeGreaterThan(0);
    }

    // #4417, on the same load: the field life's belt is built on every
    // realistic frame, one with no field life too — this road has no mapped
    // field — so its stats are there, all noughts (`three-renderer.ts`
    // §`fieldLifeBeltFor`). Built only on a frame that carries field life,
    // as it was before PR #4406's review, there would be none to read. Its
    // one rebuild is the first frame's, to an empty mesh: the frames after
    // it hand the belt the same nothing, and rebuild nothing.
    expect(all.page.fieldLife).toEqual({
      animals: 0,
      near: 0,
      bales: 0,
      triangles: 0,
      rebuilds: 1,
      rigged: 0,
    });

    // #4642, on the same load: the ground cover beside the road, in its one
    // call and inside its ceiling, and enough of it to be a verge.
    const cover = all.page.groundCover;
    console.log(`#4642 wooded at=2550: ${JSON.stringify(cover)}`);
    expect(cover?.pieces ?? 0).toBeGreaterThan(200);
    expect(cover?.triangles).toBe((cover?.pieces ?? 0) * 2);
    expect(cover?.triangles ?? Infinity).toBeLessThanOrEqual(REALISTIC_GROUND_COVER_TRIANGLES);
    expect(all.result.lastFrame.calls).toBe(FRAME_DRAW_CALLS_AT_2550);
    // And read back off the canvas, which is where a rider sees it: the same
    // frame drawn without the cover, with it and without it again. The cover
    // IS pixels of the picture; and taken off, the frame is the one before
    // it to the pixel — the control, and what the ladder's rung 2 leaves.
    const coverSeen = await page.evaluate(() => window.__oylRealisticCoverSeen?.());
    console.log(`#4642 wooded at=2550, the cover on the canvas: ${JSON.stringify(coverSeen)}`);
    expect(coverSeen?.seen.changed ?? 0).toBeGreaterThan(COVER_PIXELS_AT_LEAST);
    expect(coverSeen?.left.changed).toBe(0);

    // #3282, on the same load: the held frame at every realistic rung. A wood
    // has no village, so of what rungs 2 and 3 shed — litter, park dressing,
    // decorations, people, parked cars — nothing stands in it but, since
    // #4642, the ground cover, which rung 2 sheds; rung 3 draws what rung 2
    // does; the trees (rung 4) and the scenery budget (rung 5) fall. Rung 1
    // gives up sharpness and no scenery (#4933).
    // @see realistic-rungs.ts
    const rungs = await holdsEveryRung(page, 'wooded at=2550', [2, 4, 5]);
    // #4642: the ladder switches the cover off, and with it off the frame is
    // the one before it, call for call and triangle for triangle: rung 2 is
    // the rung above it less the cover's one call and exactly its triangles.
    expect((rungs[1]?.calls ?? 0) - (rungs[2]?.calls ?? 0)).toBe(REALISTIC_GROUND_COVER_DRAW_CALLS);
    expect((rungs[1]?.triangles ?? 0) - (rungs[2]?.triangles ?? 0)).toBe(cover?.triangles);

    // The control: counts alone, so on the small page (`SIXTEENTH_PAGE`, #5173).
    await page.setViewportSize(SIXTEENTH_PAGE);
    const without = await ride(page, `${HELD}&layers=-vegetation`);
    console.log(
      `#616 -vegetation: ${String(without.result.lastFrame.triangles)} triangles, ` +
        `${String(triangles - without.result.lastFrame.triangles)} fewer`,
    );
    expect(without.result.layersOff).toEqual(['vegetation']);
    // The rung does not move: a layer is switched off, not stepped down to.
    expect(without.result.rung).toBe(all.result.rung);
    expect(triangles - without.result.lastFrame.triangles).toBeGreaterThanOrEqual(
      VEGETATION_AT_LEAST,
    );
  });
});

test.describe('the route’s own season, in the realistic world — #1623', { tag: NIGHTLY }, () => {
  // ⚠️ Two loads a test, and no more: the nightly run stops at 840 s
  // (`playwright.config.ts` §`GATE_BUDGET_MS`), and this describe's first
  // version, at seven loads, ran it out on the runner. The same date loaded
  // twice drew the same frame to the pixel on a Mac (2026-10-24), which is
  // what makes each "differs" below the season rather than noise; the
  // hemisphere is held in `seasonal-nature.test.ts`.
  test('turns the broadleaves on 20 October at 51.5° N, at no cost', async ({ page }) => {
    test.setTimeout(3 * REALISTIC_LOAD_BUDGET_MS);
    // As the town's below (#5173): counts, files, bytes, and whether two frames differ.
    await page.setViewportSize(SIXTEENTH_PAGE);
    const july = await ridden(page, HELD, '2026-07-15');
    const october = await ridden(page, HELD, '2026-10-20');
    console.log(
      `#1623 at=2550, held: ${String(july.result.lastFrame.calls)} draw calls in July, ` +
        `${String(october.result.lastFrame.calls)} on 20 October; ` +
        `${String(july.files.length)} realistic files fetched each`,
    );
    costsNothing(october, july);
    // Deep in this route's autumn: its broadleaves turn.
    expect(october.shot.equals(july.shot)).toBe(false);
  });

  test('lays a winter’s snow on a nordic town’s ground and roofs, at no cost', async ({ page }) => {
    test.setTimeout(3 * REALISTIC_LOAD_BUDGET_MS);
    // #4378: a mapped town on `SIXTEENTH_PAGE`, as every other nightly case
    // that loads one is since #1937. At 1280 × 720 a frame of this town under
    // SwiftShader came near the second a frame may take before it counts as a
    // stall, so the page waited on chance to publish: loads near 110 s of the
    // 150 s wait on the CI runner, and this case 1.2 to 4.2 min. What it
    // compares is calls, triangles, files and bytes, which the canvas's shape
    // decides and its size does not, and whether the two frames differ.
    await page.setViewportSize(SIXTEENTH_PAGE);
    const town = '?town=mixed&place=nordic&ladder=0&panel=0&seconds=1&at=1100';
    // Each load timed, for its CI readings; `ridden(page` written out for
    // each, which is how `nightly-split.test.ts` counts the loads.
    let started = Date.now();
    const july = await ridden(page, town, '2026-07-15');
    const loads = [Date.now() - started];
    started = Date.now();
    const january = await ridden(page, town, '2026-01-15');
    loads.push(Date.now() - started);
    console.log(
      `#4378 nordic town at=1100: loads ${loads.map((ms) => `${String(ms)} ms`).join(' and ')}; ` +
        `frames ${frameReading(july.result)} in July · ${frameReading(january.result)} in January`,
    );
    // Not vacuous: both drawn at the small page, so their frames are the cheap ones.
    for (const load of [july, january]) {
      expect(load.result.drawingBuffer).toEqual([SIXTEENTH_PAGE.width, SIXTEENTH_PAGE.height]);
    }
    costsNothing(january, july, true);
    // The ground and the roofs are drawn under the route's own winter.
    expect(january.shot.equals(july.shot)).toBe(false);
  });
});

test.describe('the realistic page’s moving cars — #3283', { tag: NIGHTLY }, () => {
  // Counts, not pixels: the canvas's size decides none of them (`SIXTEENTH_PAGE`).
  test.use({ viewport: SIXTEENTH_PAGE });

  test('draws the free ride’s oncoming cars in the parked cars’ belt with the pacer off', async ({
    page,
  }) => {
    // Held on `neighbourhoodFixture`'s grid where an oncoming car is in reach:
    // `moving-cars.ts` places one there from 995 m to 1 255 m.
    const free = await ride(page, '?ladder=0&panel=0&seconds=1&town=streets&at=1030&levers=-pacer');
    const belt = free.page.parkedCars;
    console.log(
      `#3283 town=streets at=1030 levers=-pacer: belt ${JSON.stringify(belt)}, ` +
        `${String(free.result.lastFrame.calls)} calls`,
    );
    expect(free.result.leversOff).toEqual(['pacer']);
    // The lever reaches the belt: a moving car drawn with its wheels, inside
    // the cap and inside the parked cars' ceiling.
    expect(belt?.moving ?? 0).toBeGreaterThan(0);
    expect(belt?.moving ?? 0).toBeLessThanOrEqual(MOVING_CARS_MAX);
    expect(belt?.near ?? 0).toBeGreaterThanOrEqual(belt?.moving ?? 0);
    expect(belt?.triangles ?? 0).toBeLessThanOrEqual(REALISTIC_PARKED_CAR_TRIANGLES);
    // Frame after frame their corners were rewritten in place on a real
    // context (`addUpdateRange`), the street not rebuilt for them.
    expect(belt?.moves ?? 0).toBeGreaterThan(0);
  });
});
