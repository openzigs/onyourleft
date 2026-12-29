// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What each rung of the realistic ladder submits, on a page already loaded —
 * #3282.
 *
 * The ladder has six realistic rungs (#4933), each shedding one named thing
 * (`quality.ts` §`REALISTIC_LADDER`). `quality-rungs.test.ts` holds which
 * fields each rung changes and that the view reads them; this holds what that
 * does to a frame the real view draws: the page's held frame is drawn at each
 * rung in turn (`realistic-harness.ts` §`__oylRealisticRungs`), and its draw
 * calls and triangles, counted at the WebGL entry points, may never rise from
 * one rung to the next and must fall where the frame holds what the rung
 * sheds. Rung 1 sheds sharpness alone, so its frame is the top rung's, call
 * for call and triangle for triangle.
 *
 * ⚠️ **No load of its own, and so no case of its own.** A case of its own
 * would be a load of the page, and a load needs more than the 60 s a case is
 * given — and a per-case timeout is ruled out (#1688). So it rides on two
 * loads the nightly shards already make: #616's wooded hold
 * (`realistic.browser.spec.ts`) and #1689's decorated village hold
 * (`realistic-town.browser.spec.ts`). The walk draws at a 320 × 180 canvas,
 * the page's own 16:9 shape, so its frames are the cheap ones: calls and
 * triangles are the shape's to decide, not the size's (`realistic-ride.ts`
 * §`SIXTEENTH_PAGE`).
 *
 * ⚠️ **What it does not prove**: anything about the tablet's frame time, which
 * is what the rungs are FOR — validation 0002 Part AL, taken by the owner on
 * a moving ride, with the owner's screenshots of each rung.
 */

import { expect, type Page } from '@playwright/test';

import type { RungCost } from './realistic-harness';

/**
 * How many times each rung's frame is drawn before it is counted. The rungs
 * above 4 shed no tree's mesh, so what they draw is settled in a hand-over of
 * `REALISTIC_TREE_LEVELS.handOverFrames` (40): the walk drew all six 130 times
 * and took the village's case to within seconds of its 150 s (#5034). Rungs 4
 * and 5 are drawn enough for rung 4 to have shed its full meshes in a ride that
 * stands still (`tree-levels.ts`): twelve frames until the clock is seen to
 * stand, a second (30) for a middle mesh to come free, then two hand-overs, one
 * tree's and the next's. The mapped buildings' refill a reach change asks for
 * has run long before.
 */
const FRAMES_A_RUNG: readonly number[] = [50, 50, 50, 50, 130, 130];

/**
 * How many rungs the realistic ladder has — `quality.ts` §`REALISTIC_LADDER`,
 * written down rather than imported: `quality.ts` reaches the scenery models'
 * PNG, which a spec's loader cannot read. `quality-rungs.test.ts` holds the
 * ladder to the same six.
 */
const REALISTIC_RUNGS = 6;

/**
 * The loaded page's held frame drawn at every realistic rung, and held to
 * what a rung may do: drawn in the realistic world at every rung, in the
 * ladder's order, never more calls (but one, on the last) or triangles than the rung above, and
 * fewer triangles at every rung named in `falls`.
 */
export async function holdsEveryRung(
  page: Page,
  scene: string,
  falls: readonly number[],
): Promise<readonly RungCost[]> {
  const costs = await page.evaluate(
    (frames) => window.__oylRealisticRungs?.(frames) ?? [],
    FRAMES_A_RUNG,
  );
  console.log(
    `#3282 ${scene}: ` +
      costs
        .map(
          (cost, at) => `${String(at)} ${String(cost.calls)} calls ${String(cost.triangles)} tris`,
        )
        .join(' · '),
  );
  // Every rung, top first, each its own: the page walked the product's ladder.
  expect(costs).toHaveLength(REALISTIC_RUNGS);
  expect(costs[0]?.rung).toBe('realistic');
  expect(costs.at(-1)?.rung).toBe('realistic, reduced resolution and scenery');
  expect(new Set(costs.map((cost) => cost.rung)).size).toBe(REALISTIC_RUNGS);
  for (const cost of costs) expect(cost.world, cost.rung).toBe('realistic');
  // Non-vacuity: the top rung drew a world.
  expect(costs[0]?.triangles ?? 0).toBeGreaterThan(0);
  for (let at = 1; at < costs.length; at += 1) {
    const above = costs[at - 1] as RungCost;
    const below = costs[at] as RungCost;
    // ⚠️ One call more on the last rung alone, which draws fewer trees: a mesh
    // that a tree it leaves out had goes to the next nearest, and where that
    // tree is of a shape nothing else drew it is a call of its own (#5002: a
    // broadleaf 18 m off at the wooded place, 27 calls and then 28).
    const reshaped = at === costs.length - 1 ? 1 : 0;
    expect(below.calls, `${scene} rung ${String(at)}'s calls`).toBeLessThanOrEqual(
      above.calls + reshaped,
    );
    expect(below.triangles, `${scene} rung ${String(at)}'s triangles`).toBeLessThanOrEqual(
      above.triangles,
    );
    if (falls.includes(at)) {
      expect(below.triangles, `${scene} rung ${String(at)} sheds nothing it draws`).toBeLessThan(
        above.triangles,
      );
    }
  }
  // #4933: the first step down takes no scenery at all.
  expect(costs[1]?.calls, `${scene}: the softer rung's calls`).toBe(costs[0]?.calls);
  expect(costs[1]?.triangles, `${scene}: the softer rung's triangles`).toBe(costs[0]?.triangles);
  surfacesFollowTheRungs(scene, costs);
  // The walk put the page's own rung back, and the meshes wear its surfaces again.
  const back = await page.evaluate(() => window.__oylRealisticSurfaces?.() ?? []);
  expect(back, `${scene}: the surfaces after the walk`).toEqual(costs[0]?.surfaces);
  return costs;
}

/**
 * #4639: what the road and the ground are drawn with at each rung, read off
 * the scene's meshes. The road is in its photograph's hue on every rung; the
 * tarmac's tone and the grass's variation are drawn on every rung that has the
 * surface detail, and since #4682 the shade worked out on the device is read
 * on them; all three are built out of both programs on the last, which gives
 * the detail up (`quality.ts` §`REALISTIC_LADDER`, whose last rung alone has
 * `surfaceDetail: false`; `quality-rungs.test.ts` holds that).
 *
 * ⚠️ The shade itself is BAKED on the top two rungs alone (`QualitySettings.deviceShade`):
 * rungs 2 to 4 keep its code, so that crossing that rung compiles nothing,
 * and show no window.
 */
function surfacesFollowTheRungs(scene: string, costs: readonly RungCost[]): void {
  console.log(`#4639 ${scene}: ${JSON.stringify(costs.map((cost) => cost.surfaces))}`);
  for (const [at, cost] of costs.entries()) {
    const road = cost.surfaces.filter((key) => key.startsWith('oyl-photographic-road'));
    const ground = cost.surfaces.filter((key) => key.startsWith('oyl-photographic-ground'));
    // One road program and one ground program on the meshes, never an old one beside a new.
    expect(road, `${scene} rung ${String(at)}'s road`).toHaveLength(1);
    expect(ground, `${scene} rung ${String(at)}'s ground`).toHaveLength(1);
    expect(road[0], `${scene} rung ${String(at)}'s road hue`).toContain('|tarmac-hue');
    const detailed = at < costs.length - 1;
    expect(road[0]?.includes('|tone'), `${scene} rung ${String(at)}'s tarmac tone`).toBe(detailed);
    expect(ground[0]?.includes('|varied'), `${scene} rung ${String(at)}'s grass`).toBe(detailed);
    // #4682: and both read the shade worked out on the device on those rungs,
    // and hold none of its code on the last (ADR 0117 D-5.5).
    expect(road[0]?.includes('|oyl-shade'), `${scene} rung ${String(at)}'s road shade`).toBe(
      detailed,
    );
    expect(ground[0]?.includes('|oyl-shade'), `${scene} rung ${String(at)}'s ground shade`).toBe(
      detailed,
    );
    // And a window of it is baked and shown on the top rung and on the one
    // that only softens (#4933), and on no other.
    expect(cost.shadeShown, `${scene} rung ${String(at)}'s window of shade`).toBe(at <= 1);
  }
}
