// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The owner's realistic page's tree levers, in the pinned Chromium — #1283,
 * #1294 and #1523; in a file of their own since #1698.
 *
 * `?levers=-generated-conifers` loads the scanned firs INSTEAD of the
 * generated ones (#1294) — read off the files the page fetches, so a lever
 * that changed a label and loaded the same trees is seen — with each frame's
 * triangles and draw calls printed, which are the figures validation 0002's
 * #1294 rows start from. And #1523's `?levers=-fir-prepass` takes the firs'
 * depth pre-passes out of the same held frame, and nothing else.
 *
 * ⚠️ **Until #1293 there was a third load here**, `?levers=-generated-trees`,
 * every tree's scan (#1283). The scanned broadleaves were deleted on the
 * owner's ruling of 2026-11-26, the lever with them, and the page refuses the
 * name (`realistic/config.test.ts`).
 *
 * ⚠️ **Until #1698 this describe was in `realistic.browser.spec.ts`**, which
 * one nightly job ran alone until its loads outgrew the job's 840 s stop. This
 * file is a nightly job of its own (docs/agents/ci.md §4c §"Four nightly
 * browser shards — #1698"); `realistic-ride.ts` is the load it shares with the
 * page's other two spec files.
 */

import { expect, test } from '@playwright/test';

import {
  REALISTIC_BROADLEAVES,
  REALISTIC_CONIFERS,
  type RealisticModel,
} from '../src/game/realistic-assets';
import {
  COURSE_DRESSING_TRIANGLES,
  REALISTIC_WOODED_DRAW_CALLS,
} from '../src/game/realistic-budget';

import { NIGHTLY } from './nightly';
import {
  FRAME_DRAW_CALLS_AT_2550,
  HELD,
  REALISTIC_LOAD_BUDGET_MS,
  ride,
  SIXTEENTH_PAGE,
} from './realistic-ride';

/**
 * The most draw calls the owner's page may REPORT held at `at=2550` with the
 * trees a ride draws: **35**, at `REALISTIC_WOODED_DRAW_CALLS` (34, one under
 * it, until #2389's course dressing stood a station in view: its arch,
 * banners and flags are the decoration belt's one call, drawn on this frame
 * with no holiday where nothing drew that belt before).
 *
 * ⚠️ **#1294's criterion names 33** — "at or under 33 at `at=2550`", the
 * figure #1289 left it at — and a reviewer who remembers 33 is reading the
 * page before #1523. #1523 draws each fir mesh after a depth-only pre-pass,
 * which is three calls on this frame ({@link FRAME_DRAW_CALLS_AT_2550}); with
 * `levers=-fir-prepass` the frame makes the 31 it made before. It is the
 * page's own `drawCalls`, a mean over its window, and is asserted, as is the
 * frame's own count below.
 *
 * ⚠️ **32 since #4640**, three under `REALISTIC_WOODED_DRAW_CALLS`: a
 * species has one distant picture, so this frame's far band is three
 * instanced meshes and not six (`realistic-ride.ts`
 * §`FRAME_DRAW_CALLS_AT_2550`). Held at what was measured, as before.
 *
 * ⚠️ **33 since #4642**, two under the ceiling: the ground cover's one call.
 */
const PAGE_DRAW_CALLS_AT_2550 = 33;

/**
 * #1523: the same held frame with `levers=-fir-prepass`: **32**, the figure
 * #1294 measured (31) and #2389's course dressing's one call — so the three
 * calls above are the pre-passes and nothing else. **29 since #4640**, the
 * far band's three fewer (measured 2026-12-22 in the pinned Chromium: 32
 * calls and 153 966 triangles with the pre-pass, 29 and 140 162 without).
 * **30 since #4642**, the ground cover's one call on both sides of the pair.
 */
const FRAME_DRAW_CALLS_WITHOUT_PREPASS = 30;

test.describe('the realistic page’s tree levers — #1283, #1294', { tag: NIGHTLY }, () => {
  // Files and counts, which the canvas's size decides none of (#5173).
  test.use({ viewport: SIXTEENTH_PAGE });

  test('loads the generated trees, or with the fir’s lever off the scanned firs, and never both', async ({
    page,
  }) => {
    test.setTimeout(2 * REALISTIC_LOAD_BUDGET_MS);

    const fetched: string[] = [];
    page.on('request', (request) => {
      const file = /\/realistic\/([^/?]+)$/.exec(new URL(request.url()).pathname)?.[1];
      if (file !== undefined) fetched.push(file);
    });
    const filesOf = (models: readonly RealisticModel[]): readonly string[] =>
      models.flatMap((model) =>
        [model.file, model.middle, model.impostor, model.impostorNormals].filter(
          (file): file is string => file !== undefined,
        ),
      );
    // #1293: the broadleaves have one making, and no load may ask for a file
    // of the scans that were deleted — by the names they had.
    const broadleaves = filesOf(REALISTIC_BROADLEAVES.generated);
    const deleted = (file: string): boolean => /^(island_tree_02|tree_small_02)/.test(file);
    const firsOf = (set: 'generated' | 'scanned'): readonly string[] =>
      filesOf(REALISTIC_CONIFERS[set]);

    const generated = await ride(page, HELD);
    const withGenerated = [...fetched];
    // The product's trees: every generated file, and not one of the scans'.
    for (const file of broadleaves) expect(withGenerated, file).toContain(file);
    expect(withGenerated.filter(deleted)).toEqual([]);
    for (const file of firsOf('generated')) expect(withGenerated, file).toContain(file);
    for (const file of firsOf('scanned')) expect(withGenerated, file).not.toContain(file);
    expect(generated.result.leversOff).toEqual([]);

    // #1294's lever: the scanned firs, beside the generated broadleaves.
    fetched.length = 0;
    const scannedFirs = await ride(page, `${HELD}&levers=-generated-conifers`);
    const withScannedFirs = [...fetched];
    for (const file of firsOf('scanned')) expect(withScannedFirs, file).toContain(file);
    for (const file of firsOf('generated')) expect(withScannedFirs, file).not.toContain(file);
    for (const file of broadleaves) expect(withScannedFirs, file).toContain(file);
    expect(withScannedFirs.filter(deleted)).toEqual([]);
    expect(scannedFirs.result.leversOff).toEqual(['generated-conifers']);
    // The lever chooses trees and nothing else: the rung does not move.
    expect(scannedFirs.result.rung).toBe(generated.result.rung);

    const calls = (run: typeof generated): string =>
      `${String(run.result.lastFrame.calls)} draw calls a frame (the page's mean ${String(run.result.drawCalls)})`;
    console.log(
      `#1294 at=2550, held: ${String(generated.result.lastFrame.triangles)} triangles in ` +
        `${calls(generated)} with every tree generated; ` +
        `${String(scannedFirs.result.lastFrame.triangles)} in ${calls(scannedFirs)} ` +
        `with the scanned firs. Textures held: ` +
        `${String(generated.page.textures?.bytes)} bytes and ${String(scannedFirs.page.textures?.bytes)}`,
    );
    // Different trees are different frames — and the generated firs' is the
    // lighter, here where most of the trees in view are conifers.
    expect(generated.result.lastFrame.triangles).toBeLessThan(
      scannedFirs.result.lastFrame.triangles,
    );
    // Both inside #639's ceiling, which did not move; and less texture memory
    // held with the generated firs. ⚠️ With THREE seeds a species, as #1283 was first
    // written, the page's mean was 35 of 35 on a Mac and 34 on the CI runner —
    // which is why there are two (#1289's review).
    //
    // #1294: the generated firs are two shapes where the scanned firs were
    // two, so the FRAME makes the calls it made: {@link FRAME_DRAW_CALLS_AT_2550},
    // and at or under the scanned firs' own frame, call for call.
    expect(generated.result.lastFrame.calls).toBeGreaterThan(0);
    expect(generated.result.lastFrame.calls).toBeLessThanOrEqual(FRAME_DRAW_CALLS_AT_2550);
    expect(generated.result.lastFrame.calls).toBeLessThanOrEqual(
      scannedFirs.result.lastFrame.calls,
    );
    // The issue's own criterion, on the figure it names: the page's mean. The
    // rider and the ladder are held, so every frame of the window is this
    // frame, and a mean that is not the frame's count has counted something
    // that is not the window: the warm-up, and the first render in it.
    expect(generated.result.drawCalls).toBeLessThanOrEqual(PAGE_DRAW_CALLS_AT_2550);
    for (const run of [generated, scannedFirs]) {
      expect(run.result.drawCalls).toBe(run.result.lastFrame.calls);
    }
    expect(scannedFirs.result.lastFrame.calls).toBeLessThanOrEqual(REALISTIC_WOODED_DRAW_CALLS);
    // #2389: AT the ceiling since the course dressing's call, which is the
    // ceiling's own reading — the most calls the frame may make — now that
    // #1294 made the page's mean the frame's count (asserted above).
    expect(PAGE_DRAW_CALLS_AT_2550).toBeLessThanOrEqual(REALISTIC_WOODED_DRAW_CALLS);
    expect(generated.page.textures?.bytes ?? Infinity).toBeLessThan(
      scannedFirs.page.textures?.bytes ?? 0,
    );
  });

  test('draws a depth pre-pass for each fir mesh, and with #1523’s lever off the frame #1294 drew', async ({
    page,
  }) => {
    test.setTimeout(2 * REALISTIC_LOAD_BUDGET_MS);
    const drawn = await ride(page, HELD);
    const off = await ride(page, `${HELD}&levers=-fir-prepass`);
    console.log(
      `#1523 at=2550, held: ${String(drawn.result.lastFrame.calls)} draw calls and ` +
        `${String(drawn.result.lastFrame.triangles)} triangles with the firs' pre-pass; ` +
        `${String(off.result.lastFrame.calls)} and ${String(off.result.lastFrame.triangles)} without`,
    );
    expect(drawn.result.drawingBuffer).toEqual([SIXTEENTH_PAGE.width, SIXTEENTH_PAGE.height]);
    expect(drawn.result.leversOff).toEqual([]);
    expect(off.result.leversOff).toEqual(['fir-prepass']);
    // The lever takes the pre-passes out and nothing else: the frame #1294 drew.
    expect(off.result.lastFrame.calls).toBe(FRAME_DRAW_CALLS_WITHOUT_PREPASS);
    expect(drawn.result.lastFrame.calls).toBe(FRAME_DRAW_CALLS_AT_2550);
    // #2389: a station of course dressing is in view on both, the decoration
    // belt's one call, so the difference is still the pre-passes alone. Its
    // own pair (`levers=-dressing`, 34 calls and 153 906 triangles against 35
    // and 154 240, the belt's 334 exactly) was measured 2026-12-17 in the
    // pinned Chromium; this shard has no load to spare for it (#1698).
    expect(drawn.page.decorations?.dressing ?? 0).toBeGreaterThan(0);
    expect(off.page.decorations?.dressing).toBe(drawn.page.decorations?.dressing);
    expect(drawn.page.decorations?.triangles ?? 0).toBeLessThanOrEqual(COURSE_DRESSING_TRIANGLES);
    // At most one call for each fir mesh — two shapes at two levels — and the
    // triangles of the firs drawn twice.
    expect(drawn.result.lastFrame.calls - off.result.lastFrame.calls).toBeGreaterThan(0);
    expect(drawn.result.lastFrame.calls - off.result.lastFrame.calls).toBeLessThanOrEqual(
      2 * REALISTIC_CONIFERS.generated.length,
    );
    expect(drawn.result.lastFrame.triangles).toBeGreaterThan(off.result.lastFrame.triangles);
    // The lever chooses the pre-pass and nothing else: the rung does not move.
    expect(off.result.rung).toBe(drawn.result.rung);
  });
});
