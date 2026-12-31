// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The owner's realistic page's village frame while a Delivery round runs —
 * #1815, on the owner's ruling DL6b of 2026-10-27 (epic #1803, ADR 0059 D-3).
 *
 * The frame is `realistic-town.browser.spec.ts` §"#1689"'s — the village
 * road's hold on Halloween, the top rung held — with `?delivery=20`: twenty
 * parcels, twenty house markers and twenty obstacles, every kind among them,
 * drawn by the product's own belt (`realistic/delivery.ts`). It is held to
 * `realistic-budget.ts` §`DELIVERY_VILLAGE_DRAW_CALLS`, the ceiling the page
 * reports for the frame it drew, and the controls are that the belt drew
 * every piece it was handed and the village is in frame.
 *
 * ⚠️ **The ordinary ride's half is not here.** The same frame with no round
 * is #1689's freeze at exactly `REALISTIC_VILLAGE_DRAW_CALLS`, in
 * `realistic-town.browser.spec.ts`, which #1815 does not touch; that the
 * Delivery ceiling is never what an ordinary frame is held to is
 * `realistic-budget-village.test.ts`, in the required suite.
 *
 * #2362 adds the same round on the synthetic fixture level (`town=level`):
 * the level's line and its own file's footprints, with every obstacle kind a
 * parked car among them, still in the one instanced mesh, held to the same
 * ceiling. Here and not in `realistic-town.browser.spec.ts`, which #2362's
 * issue names, because that file already holds the loads its nightly shard
 * may (`nightly-split.test.ts`).
 *
 * A file of its own because `realistic-town.browser.spec.ts` holds the 7
 * loads a nightly shard may (`nightly-split.test.ts`, #1698); this one runs
 * in `browser-5`, beside `realistic-mapped.browser.spec.ts`.
 *
 * ## #2453 — a house marker and a pick-up point, seen from 100 m
 *
 * The owner, on the tablet's realistic world, 2026-11-10: "I don't know
 * which houses I am supposed to deliver to", and in a lap race with items on,
 * "I am not seeing any items to pick up", while the HUD's item field showed
 * the rider collecting one. The pieces were in the frame and drawn; they were
 * too SMALL to see coming. On this page's village hold at the tablet's
 * 1280×800, ONE marker 100 m up the road changed 2 pixels of the frame and
 * ONE pick-up point 115, in either world (`realistic/sighting.ts`).
 *
 * Each must now change at least {@link SIGHTED_PIXELS} from 100 m: the floor
 * `lap-race.browser.spec.ts` §"#1969" holds a pick-up point to from 50 m,
 * there chosen as about four times what a thin line changed, now at the
 * issue's distance. Its controls: the same piece 50 m BEHIND the rider changes
 * nothing, so the count is the piece and not two renders differing; and the
 * frame with each is attached for the owner. The realistic world's half is
 * nightly, as every realistic load is (#866), and pays for no load of its
 * own: it is read off #1815's decorated village hold once that case has held
 * its ceilings, the page resized to the tablet's frame and the round taken
 * off the frame it draws again (`nightly-split.test.ts` holds this shard to
 * the loads it has). The stylised world's, on the same page and road, is
 * required, so the size cannot shrink back unseen.
 *
 * ## #2513 — every house of a real round, drawn with its marker
 *
 * The owner, on the tablet's realistic world, 2026-11-12: "I still don't see
 * the houses I am supposed to deliver to", the HUD reading "Next house 0 ft on
 * the right" beside an empty country road. Read off the #2362 load once its
 * ceilings hold, so it pays for no load of its own: the product's own round
 * on the fixture level (`realistic/round.ts`), its rider held
 * {@link ROUND_LEADS_METRES} before each house in turn, in route order. At
 * every one the frame must have DRAWN the house — selected by the mapped
 * buildings' refill and not hidden — and a marker on its front step, both on
 * the side of the road the HUD names, and the HUD must say the road to the house's throw point,
 * the lead less {@link THROW_WINDOW_BEFORE_METRES}, or nought inside its window. The
 * shipped levels are not drawn here: a frame of one is a Produced Work of its
 * file (ADR 0065 D-7.5), so the fixture stands in for them. The stylised
 * world draws no mapped building at all, which is what the tablet's round met
 * when its ride left realism; that half is `quality.ts` §`nextWorldQuality`'s
 * hold, held in the required suite by `delivery-waits-for-town.test.tsx`.
 */

import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test';

import { MOVING_CARS_MAX } from '../src/game/moving-cars';
import {
  DELIVERY_OBSTACLE_INSTANCES_MAX,
  DELIVERY_VILLAGE_DRAW_CALLS,
  DELIVERY_VILLAGE_FRAME_TRIANGLES,
  REALISTIC_VILLAGE_DRAW_CALLS,
} from '../src/game/realistic-budget';
import { VILLAGE_HOLD_METRES } from '../src/demo/synthetic-road';
import { THROW_WINDOW_BEFORE_METRES } from '../src/game/delivery/throw';
import {
  REALISTIC_DUSK_EXPOSURE_SHARE,
  REALISTIC_EXPOSURE,
  realisticExposureShareIn,
  realisticSkyShareIn,
} from '../src/game/realistic-light';
import {
  CLEAR_DAY_LIGHT,
  GRADE_NEUTRAL_EXPOSURE,
  realisticSharesIn,
} from '../src/game/realistic-look';
import { rideWeatherOf, type RideLook } from '../src/game/ride-sky';
import {
  DUSK_WINDOW_GLOW,
  riderShadowIn,
  shadowShareIn,
  WET_ROAD_ROUGHNESS,
  WET_ROAD_SHADE,
} from '../src/game/weather-look';
import { VIEW_AHEAD_METRES } from '../src/game/terrain';
import { fogFactor, MINIMUM_VIEW_END_OCCLUSION, thinnedFogDensity } from '../src/game/world';

import { NIGHTLY } from './nightly';
import { REALISTIC_LOAD_BUDGET_MS, ride, SIXTEENTH_PAGE } from './realistic-ride';
import { attachSharedPageOnFailure, releaseSharedPage, sharedPage } from './shared-load';

/**
 * #2453: the fewest pixels one house marker, or one pick-up point, may change
 * on a 1280×800 frame from {@link SIGHTED_FROM_METRES} up the road. Before
 * #2453 they changed 2 and 115 there; after it, about 630 and 510.
 */
const SIGHTED_PIXELS = 400;

/** #2453's distance: the issue's "reads clearly from at least 100 m". */
const SIGHTED_FROM_METRES = 100;

/** The village hold in the stylised world, with no round and no race and the panel off. */
const SIGHTED = `?world=stylised&ladder=0&panel=0&seconds=1&at=${String(VILLAGE_HOLD_METRES)}&route=village`;

/**
 * #2453: the page already loaded, at the owner's tablet's 1280×800, its last
 * frame drawn again with ONE house marker and then ONE pick-up point
 * {@link SIGHTED_FROM_METRES} up the road, and with each 50 m behind the
 * rider as the control. Each frame is attached for the owner.
 */
/**
 * #3281: the page's last frame, its round taken off, drawn as an ordinary
 * ride in each of the four looks — every look at the clear day's calls and
 * triangles but rain's one call (PR #3409), under its haze, and the
 * realistic world's dusk at its dimmer exposure; since PR #3409 rain and an
 * overcast dimmer too, the road wet in rain and the riders' silhouettes
 * lighter under cloud. Read off a load another case pays for, so it costs the shard
 * none, and on a sixteenth of the page, as it was loaded: CI draws this world in software, and
 * at 1280×800 a frame took seconds (the first run of this case, 38 frames,
 * ran out its case's time). The owner's photographs are taken off the same
 * hook at the tablet's size (`realistic.html?look=`), not in the gate.
 */
async function looksOnThePage(page: Page): Promise<Looks> {
  const looks = await page.evaluate(() => {
    const draw = window.__oylRealisticLooks;
    if (draw === undefined) throw new Error('the page published no looks');
    return draw();
  });
  const { clear } = looks;
  const silhouette = clear.weather.readback?.silhouetteShadow ?? Number.NaN;
  for (const [name, look] of Object.entries(looks)) {
    console.log(`#3281 realistic ride look ${name}: ${JSON.stringify(look)}`);
    const raining = name === 'rain';
    // PR #3409: rain's streaks are the one call it adds, and nothing else does.
    expect(look.calls, `${name}: draw calls`).toBe(clear.calls + (raining ? 1 : 0));
    if (raining) expect(look.triangles, `${name}: triangles`).toBeGreaterThan(clear.triangles);
    else expect(look.triangles, `${name}: triangles`).toBe(clear.triangles);
    expect(look.weather.rain, `${name}: falling rain`).toBe(raining);
    const weather = rideWeatherOf(name as RideLook);
    // #4639: the route's own haze under every look, but thinner on a clear
    // day. The overcast's is the route's, whole.
    const shares = realisticSharesIn(weather);
    expect(look.weather.readback?.fogDensity, `${name}: the haze`).toBeCloseTo(
      thinnedFogDensity(looks.overcast.weather.readback?.fogDensity ?? Number.NaN, shares.fog),
      9,
    );
    expect(look.weather.exposure, `${name}: exposure`).toBeCloseTo(
      REALISTIC_EXPOSURE * realisticExposureShareIn(weather) * shares.exposure,
      6,
    );
    // #4639: every look is toned by the graded AgX.
    expect(look.weather.readback?.lit?.graded, `${name}: the grade`).toBe(true);
    // Wet in rain, the dry photograph otherwise.
    expect(look.weather.readback?.realisticRoad, `${name}: the road`).toEqual(
      raining
        ? { shade: WET_ROAD_SHADE, roughness: WET_ROAD_ROUGHNESS }
        : clear.weather.readback?.realisticRoad,
    );
    // #4644: the riders' shadow takes the share of the sun a tree's takes in
    // that weather (`rider-light.ts` §`shadowDarkness`, held to it by
    // `rider-light.test.ts`), so it is there in every look and lighter than the
    // clear day's wherever that share is. At dusk it is the darkness the owner approved.
    const theirs = look.weather.readback?.silhouetteShadow ?? Number.NaN;
    expect(theirs, `${name}: the riders' shadow`).toBeGreaterThan(0);
    const approved = riderShadowIn(weather);
    if (approved !== undefined) {
      expect(theirs, `${name}: the riders' shadow`).toBeCloseTo(approved, 6);
    }
    if (shadowShareIn(weather) < 1) {
      expect(theirs, `${name}: the riders' shadow`).toBeLessThan(silhouette * 0.75);
    }
    expect(look.weather.readback?.sceneryShadow, `${name}: the scenery's shadows`).toBe(
      shadowShareIn(weather),
    );
    expect(look.weather.readback?.skyShare, `${name}: the sky`).toBeCloseTo(
      realisticSkyShareIn(weather),
      6,
    );
  }
  expect(clear.calls).toBeGreaterThan(0);
  expect(clear.weather.readback?.realisticRoad?.roughness).toBeGreaterThan(WET_ROAD_ROUGHNESS);
  expect(silhouette).toBeGreaterThan(0);
  expect(clear.weather.exposure).toBeCloseTo(REALISTIC_EXPOSURE * CLEAR_DAY_LIGHT.exposure, 6);
  expect(looks.dusk.weather.exposure).toBeCloseTo(
    REALISTIC_EXPOSURE * REALISTIC_DUSK_EXPOSURE_SHARE * GRADE_NEUTRAL_EXPOSURE,
    6,
  );
  return looks;
}

/** What the page's looks hook reads: each look's frame, and the light it is drawn in. */
type Looks = Awaited<ReturnType<NonNullable<Window['__oylRealisticLooks']>>>;

/**
 * #4639: each look read off the scene against the same frame drawn WITHOUT
 * the realistic world's look (`realisticLookOf`, the owner's `-clear-light`):
 * on a clear day the sun's lamp, the sky's fill, the leaves' two uniforms, the
 * haze and the exposure stand at `CLEAR_DAY_LIGHT`'s shares of the solved
 * frame's; at dusk, in rain and under an overcast everything is the solved
 * frame's but the exposure that undoes the grade's darkening. Read from the
 * lamp, the scene and the renderer, not from the shares the view was handed.
 */
async function lookAgainstSolved(page: Page, looks: Looks): Promise<void> {
  const solved = await page.evaluate(() => {
    const draw = window.__oylRealisticLooks;
    if (draw === undefined) throw new Error('the page published no looks');
    return draw(true);
  });
  for (const [name, look] of Object.entries(looks)) {
    const before = solved[name as RideLook];
    const shares = realisticSharesIn(rideWeatherOf(name as RideLook));
    const lit = look.weather.readback?.lit;
    const was = before.weather.readback?.lit;
    console.log(`#4639 look ${name}: ${JSON.stringify({ lit, was })}`);
    if (lit === undefined || was === undefined) throw new Error(`${name}: no light was read`);
    // The control: with the look off it is three's own AgX at the exposure it had.
    expect(was.graded, `${name}: the solved frame's tone mapping`).toBe(false);
    expect(before.weather.exposure, `${name}: the solved frame's exposure`).toBeCloseTo(
      REALISTIC_EXPOSURE * realisticExposureShareIn(rideWeatherOf(name as RideLook)),
      6,
    );
    expect(was.sun, `${name}: the solved sun`).toBeGreaterThan(0);
    expect(lit.sun / was.sun, `${name}: the sun's lamp`).toBeCloseTo(shares.sun, 6);
    expect(lit.sky / was.sky, `${name}: the sky's fill`).toBeCloseTo(shares.sky, 6);
    expect(lit.leafSun / was.leafSun, `${name}: the leaves' sun`).toBeCloseTo(shares.leafSun, 6);
    expect(lit.leafSky / was.leafSky, `${name}: the leaves' sky`).toBeCloseTo(shares.leafSky, 6);
    const haze = look.weather.readback?.fogDensity ?? Number.NaN;
    const solvedHaze = before.weather.readback?.fogDensity ?? Number.NaN;
    expect(haze / solvedHaze, `${name}: the haze`).toBeCloseTo(
      thinnedFogDensity(solvedHaze, shares.fog) / solvedHaze,
      6,
    );
    // However thin, it still hides the corridor's cut end by `world.ts`'s floor.
    expect(fogFactor(haze, VIEW_AHEAD_METRES), `${name}: the cut end`).toBeGreaterThanOrEqual(
      MINIMUM_VIEW_END_OCCLUSION - 1e-6,
    );
    // The sky drawn behind the world is as bright as it was: only its fill is less.
    expect(look.weather.readback?.skyShare, `${name}: the drawn sky`).toBeCloseTo(
      before.weather.readback?.skyShare ?? Number.NaN,
      6,
    );
  }
  // Non-vacuity: a clear day's shares are not the solved ones, and the weather's are.
  expect(realisticSharesIn(rideWeatherOf('clear'))).toBe(CLEAR_DAY_LIGHT);
  expect(CLEAR_DAY_LIGHT.sun).not.toBe(1);
  expect(looks.clear.weather.readback?.fogDensity).toBeLessThan(
    (solved.clear.weather.readback?.fogDensity ?? 0) * 0.99,
  );
  expect(realisticSharesIn(rideWeatherOf('dusk')).sun).toBe(1);
}

async function seenFromAfar(page: Page, testInfo: TestInfo, world: string): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  // Two frames, so the page has drawn at the new size before it is read.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
  for (const piece of ['marker', 'pick-up'] as const) {
    const seen = await page.evaluate(
      ([what, from]) => {
        const sight = window.__oylRealisticSighting;
        const canvas = document.querySelector('canvas');
        if (sight === undefined || canvas === null)
          throw new Error('the page published no sighting');
        return {
          buffer: [canvas.width, canvas.height],
          far: sight(what, from, true),
          // The control: behind the rider, inside the corridor's 60 m.
          behind: sight(what, -50),
        };
      },
      [piece, SIGHTED_FROM_METRES] as const,
    );
    const { photo, ...far } = seen.far;
    console.log(
      `#2453 ${world} ${piece} from ${String(SIGHTED_FROM_METRES)} m: ${JSON.stringify(far)}`,
    );
    expect(seen.buffer).toEqual([1280, 800]);
    expect(seen.behind.changed, `${piece} behind the rider`).toBe(0);
    expect(far.changed, `${piece} from ${String(SIGHTED_FROM_METRES)} m`).toBeGreaterThanOrEqual(
      SIGHTED_PIXELS,
    );
    if (photo !== undefined) {
      await testInfo.attach(`${world}-${piece}-${String(SIGHTED_FROM_METRES)}m`, {
        body: Buffer.from(photo.slice(photo.indexOf(',') + 1), 'base64'),
        contentType: 'image/png',
      });
    }
  }
}

/** The most obstacles a level's frame holds (`delivery/levels/level-frame-obstacles.test.ts`, #2576). */
const LEVEL_FRAME_OBSTACLES = 5;

/**
 * #4554, ADR 0114 D-4: a round's moving cars are instances of the obstacles'
 * one call. Drawn on the held level frame with a level's most obstacles, and
 * with the twenty the triangle ceiling was measured with: the calls are the
 * same with cars as without, the triangles inside the ceiling, and the
 * instances never past {@link DELIVERY_OBSTACLE_INSTANCES_MAX}. Read off a
 * load another case pays for.
 */
async function trafficOnThePage(page: Page): Promise<void> {
  const read = await page.evaluate(
    (counts) => {
      const traffic = window.__oylRealisticTraffic;
      if (traffic === undefined) throw new Error('the page published no traffic');
      const read = traffic(counts);
      return counts.map((obstacles, index) => ({ obstacles, ...read[index]! }));
    },
    [LEVEL_FRAME_OBSTACLES, DELIVERY_OBSTACLE_INSTANCES_MAX],
  );
  console.log(`#4554 town=level, a round's moving cars: ${JSON.stringify(read)}`);
  for (const { obstacles, without, with: cars, roster } of read) {
    const where = `${String(obstacles)} obstacles`;
    expect(without.instances, `${where}, no car`).toBe(obstacles);
    expect(cars.instances, `${where}, and cars`).toBe(
      Math.min(obstacles + MOVING_CARS_MAX, DELIVERY_OBSTACLE_INSTANCES_MAX),
    );
    expect(cars.calls, `${where}: the calls`).toBe(without.calls);
    expect(cars.calls, `${where}: the calls`).toBeLessThanOrEqual(DELIVERY_VILLAGE_DRAW_CALLS);
    // Each car submits the roster an obstacle does, and nothing else.
    expect(cars.triangles - without.triangles, `${where}: the cars' triangles`).toBe(
      (cars.instances - without.instances) * roster,
    );
    expect(cars.triangles, `${where}: the triangles`).toBeLessThanOrEqual(
      DELIVERY_VILLAGE_FRAME_TRIANGLES,
    );
  }
}

/** #1814's worst case, as its own gate counts it: twenty of each piece. */
const PIECES = 20;

/** #1689's frame, exactly as `realistic-town.browser.spec.ts` §`DECORATED` writes it, with a round. */
const DELIVERING = `?ladder=0&panel=0&seconds=1&at=${String(VILLAGE_HOLD_METRES)}&route=village&date=2026-10-31&delivery=${String(PIECES)}`;

/**
 * #2513: how far before each house the rider is held: #2453's sighting
 * distance, half way to the window, the throw window's opening
 * (`throw.ts` §`THROW_WINDOW_BEFORE_METRES`) and level with the house.
 */
const ROUND_LEADS_METRES = [100, 60, THROW_WINDOW_BEFORE_METRES, 0] as const;

/** #2513: the houses on the fixture level's round (`fixture-level.json` §`round.houses`). */
const FIXTURE_ROUND_HOUSES = 6;

/** #2513: the farthest a drawn marker may stand from its house's front step, metres. */
const MARKER_ON_STEP_METRES = 0.5;

/**
 * #2362: on the fixture level, half way along, its footprints either side
 * (ADR 0065 D-7.5). Since #2366 in rain and at dusk, a level's worst case:
 * the rain's one call on top of the round's, and the dusk's dimmer light,
 * which costs none. Since #2367 the pieces are every obstacle and marker
 * kind (`realistic/delivery.ts`), the moving hazards, mailboxes and
 * no-delivery signs among them: the hardest level's settings, evening-round's,
 * on the fixture level. One load, because this shard's loads of the page are
 * counted (`nightly-split.test.ts` §"#1698") and it has none to spare.
 */
const LEVEL_HOLD_METRES = 1000;
const ON_THE_LEVEL = `?ladder=0&panel=0&seconds=1&at=${String(LEVEL_HOLD_METRES)}&town=level&delivery=${String(PIECES)}&weather=rain-dusk`;

type Ridden = Awaited<ReturnType<typeof ride>>;

/** What each shared load published, and of the page held alone: the looks once a case has read them, and whether they were drawn without the look (#4639). */
let village: Ridden | undefined;
let level: { readonly ridden: Ridden; looks?: Looks; solved?: boolean } | undefined;

/**
 * The village hold with its round, loaded by the first case that asks and
 * read by the rest — #5173.
 *
 * ⚠️ **On a sixteenth of the page** (`realistic-ride.ts` §`SIXTEENTH_PAGE`), and
 * so is the level's: at 1280 × 720 a frame of either came near the second past
 * which the page counts a stall and not a frame, so on an EPYC 7763 the village
 * published after 14 s one night and 99 s another, of the 150 s a case has.
 */
async function villageLoad(browser: Browser, testInfo: TestInfo) {
  const page = await sharedPage(
    browser,
    'delivering in the village',
    async (page) => {
      await page.setViewportSize(SIXTEENTH_PAGE);
      village = await ride(page, DELIVERING);
    },
    testInfo,
  );
  if (village === undefined) throw new Error('the village was not loaded');
  return { page, village };
}

/** The fixture level with its round, the same way. */
async function levelLoad(browser: Browser, testInfo: TestInfo) {
  const page = await sharedPage(
    browser,
    'delivering on the level',
    async (page) => {
      await page.setViewportSize(SIXTEENTH_PAGE);
      level = { ridden: await ride(page, ON_THE_LEVEL) };
    },
    testInfo,
  );
  if (level === undefined) throw new Error('the level was not loaded');
  return { page, level };
}

/**
 * ⚠️ **Two loads, and a case for each thing read off one** — #5173. They were two
 * cases, and the level's took 132 to 156 s of its 150 s on an EPYC 7763, most of
 * it the looks drawn a second time without theirs. The limit is the one they
 * had. A case that fails takes the page with it, and the next loads its own.
 */
test.describe('the realistic page’s village frame, delivering — #1815', { tag: NIGHTLY }, () => {
  test.beforeEach(() => {
    test.setTimeout(REALISTIC_LOAD_BUDGET_MS);
  });
  test.afterEach(async () => {
    await attachSharedPageOnFailure(test.info());
  });
  test.afterAll(releaseSharedPage);

  test('draws the decorated village hold with a Delivery round’s worst case inside DELIVERY_VILLAGE_DRAW_CALLS', async ({
    browser,
  }, testInfo) => {
    const { village } = await villageLoad(browser, testInfo);
    expect(village.result.drawingBuffer).toEqual([SIXTEENTH_PAGE.width, SIXTEENTH_PAGE.height]);
    console.log(
      `#1815 route=village at=${String(VILLAGE_HOLD_METRES)}, decorated, delivering ` +
        `${JSON.stringify(village.page.delivery)}: ${String(village.result.lastFrame.calls)} ` +
        `draw calls a frame (the page's mean ${String(village.result.drawCalls)}), ` +
        `${String(village.result.lastFrame.triangles)} triangles, frame ms ` +
        `${JSON.stringify(village.result.frameMs)}, held to ${String(village.page.villageCeiling)}`,
    );
    // Not vacuous: the village is in frame, and the belt drew every piece it was handed.
    const census = village.page.census;
    if (census === undefined) throw new Error('the page published no census');
    expect(census.structures.church.inView).toBeGreaterThanOrEqual(1);
    expect(census.structures['shop-row'].inView).toBeGreaterThanOrEqual(1);
    expect(village.page.decorations?.triangles ?? 0).toBeGreaterThan(0);
    expect(village.page.delivery).toEqual({ parcels: PIECES, markers: PIECES, obstacles: PIECES });
    // The ceiling the page chose for the frame it drew is Delivery's, not the frozen one.
    expect(village.page.villageCeiling).toBe(DELIVERY_VILLAGE_DRAW_CALLS);
    expect(village.result.lastFrame.calls).toBeLessThanOrEqual(DELIVERY_VILLAGE_DRAW_CALLS);
    // #2362, round 6: and its triangles, which the belt's three calls do not bound.
    expect(village.result.lastFrame.triangles).toBeLessThanOrEqual(
      DELIVERY_VILLAGE_FRAME_TRIANGLES,
    );
    // And it is a ceiling Delivery needs: the same frame is over the frozen 42 by the belt's calls.
    expect(village.result.lastFrame.calls).toBeGreaterThan(REALISTIC_VILLAGE_DRAW_CALLS);
    // A held frame's mean is its count (#1294).
    expect(village.result.drawCalls).toBe(village.result.lastFrame.calls);
  });

  test('shows a house marker and a pick-up point from 100 m on that load, in the realistic world — #2453', async ({
    browser,
  }, testInfo) => {
    const { page } = await villageLoad(browser, testInfo);
    await seenFromAfar(page, testInfo, 'realistic');
  });

  test('draws a round on the fixture level, a parked car among the obstacles, in rain and at dusk, inside DELIVERY_VILLAGE_DRAW_CALLS — #2362, #2366', async ({
    browser,
  }, testInfo) => {
    const { ridden: level } = (await levelLoad(browser, testInfo)).level;
    expect(level.result.drawingBuffer).toEqual([SIXTEENTH_PAGE.width, SIXTEENTH_PAGE.height]);
    console.log(
      `#2362 town=level at=${String(LEVEL_HOLD_METRES)}, delivering ` +
        `${JSON.stringify(level.page.delivery)}: ${String(level.result.lastFrame.calls)} ` +
        `draw calls a frame (the page's mean ${String(level.result.drawCalls)}), ` +
        `${String(level.result.lastFrame.triangles)} triangles, held to ${String(level.page.villageCeiling)}`,
    );
    // Not vacuous: the belt drew every piece, every kind with a parked car among them.
    expect(level.page.delivery).toEqual({ parcels: PIECES, markers: PIECES, obstacles: PIECES });
    expect(level.page.villageCeiling).toBe(DELIVERY_VILLAGE_DRAW_CALLS);
    expect(level.result.lastFrame.calls).toBeLessThanOrEqual(DELIVERY_VILLAGE_DRAW_CALLS);
    expect(level.result.lastFrame.triangles).toBeLessThanOrEqual(DELIVERY_VILLAGE_FRAME_TRIANGLES);
    expect(level.result.drawCalls).toBe(level.result.lastFrame.calls);
    // #2366: the rain was drawn, in its one call, and the realistic world's exposure dimmed for dusk
    // — since PR #3409 the darker of the dusk's and the rain's.
    expect(level.page.weather?.rain).toBe(true);
    // #4639: and at the one exposure that undoes the grade's darkening of a middle grey.
    expect(level.page.weather?.exposure).toBeCloseTo(
      REALISTIC_EXPOSURE *
        realisticExposureShareIn({ rain: true, dusk: true }) *
        GRADE_NEUTRAL_EXPOSURE,
      6,
    );
    expect(level.page.weather?.exposure).toBeLessThan(
      REALISTIC_EXPOSURE * REALISTIC_DUSK_EXPOSURE_SHARE * GRADE_NEUTRAL_EXPOSURE,
    );
    // PR #2522: the plants, the hedges and the far impostors went down with the
    // ground — darker, and warm — and no streak stood by the camera.
    const back = level.page.weather?.readback;
    console.log(`PR #2522 realistic weather readback: ${JSON.stringify(back)}`);
    for (const shade of [back?.foliageShade, back?.impostorSun]) {
      expect(shade?.[0] ?? Infinity).toBeLessThan(0.6);
      expect(shade?.[0] ?? 0).toBeGreaterThan((shade?.[2] ?? Infinity) * 1.2);
    }
    expect(back?.rainClearance ?? 0).toBeGreaterThanOrEqual(2.5);
    // #2968: and the lit rooms' windows were lit, in the one uniform every mapped facade reads.
    expect(back?.windowGlow).toEqual([...DUSK_WINDOW_GLOW]);
  });

  test('draws every house of a real round on that load, with its marker, where the HUD says — #2513', async ({
    browser,
  }, testInfo) => {
    const { page } = await levelLoad(browser, testInfo);
    const { houses, sightings: sighted } = await page.evaluate((leads) => {
      const round = window.__oylRealisticRound;
      if (round === undefined) throw new Error('the page published no round');
      return round(leads);
    }, ROUND_LEADS_METRES);
    console.log(
      `#2513 town=level, ${String(houses)} houses at leads ${JSON.stringify(ROUND_LEADS_METRES)}: ` +
        JSON.stringify(
          sighted.map((each) => [each.position, each.lead, each.houseDrawn, each.hud?.side]),
        ),
    );
    // Not vacuous: every house of the fixture's round, at every lead, and houses on both sides.
    expect(houses).toBe(FIXTURE_ROUND_HOUSES);
    expect(sighted).toHaveLength(houses * ROUND_LEADS_METRES.length);
    expect(new Set(sighted.map((each) => each.position)).size).toBe(houses);
    expect(new Set(sighted.map((each) => each.hud?.side)).size).toBe(2);
    for (const each of sighted) {
      const where = `house ${String(each.position)}, ${String(each.lead)} m before it`;
      // To the throw point, 20 m before the house, and nought inside its window (#2513's fix).
      expect(each.hud?.metres, `${where}: the HUD's distance`).toBeCloseTo(
        Math.max(0, each.lead - THROW_WINDOW_BEFORE_METRES),
        6,
      );
      expect(each.plan, `${where}: its plan`).toBeGreaterThanOrEqual(0);
      expect(each.houseDrawn, `${where}: the house drawn`).toBe(true);
      expect(each.houseSide, `${where}: the house's side`).toBe(each.hud?.side);
      expect(each.markerFromStep, `${where}: a marker on its step`).toBeLessThanOrEqual(
        MARKER_ON_STEP_METRES,
      );
      expect(each.markerSide, `${where}: the marker's side`).toBe(each.hud?.side);
    }
  });

  test('draws that load’s frame as an ordinary ride in each look — #3281', async ({
    browser,
  }, testInfo) => {
    const { page, level } = await levelLoad(browser, testInfo);
    level.looks = await looksOnThePage(page);
  });

  test('draws each look against the same frame without it — #4639', async ({
    browser,
  }, testInfo) => {
    const { page, level } = await levelLoad(browser, testInfo);
    await lookAgainstSolved(page, level.looks ?? (await looksOnThePage(page)));
    level.solved = true;
  });

  test('is back in its own look after that — #4639', async ({ browser }, testInfo) => {
    const { page, level } = await levelLoad(browser, testInfo);
    // Run alone, or on a page loaded again after a failed case, nothing was
    // drawn without the look yet, and there is nothing to be back from.
    if (level.solved !== true) await page.evaluate(() => void window.__oylRealisticLooks?.(true));
    const again = await page.evaluate(() => window.__oylRealisticLooks?.());
    expect(again?.clear.weather.readback?.lit?.graded).toBe(true);
  });

  test('draws a round’s frame with no moving car and with the most one may carry — #4554', async ({
    browser,
  }, testInfo) => {
    const { page } = await levelLoad(browser, testInfo);
    await trafficOnThePage(page);
  });
});

test.describe('the realistic page’s stylised world: a house marker and a pick-up point seen from 100 m — #2453', () => {
  test(`changes at least ${String(SIGHTED_PIXELS)} pixels of a 1280×800 frame with each, and none with either behind the rider`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(REALISTIC_LOAD_BUDGET_MS);
    await ride(page, SIGHTED, 'stylised');
    await seenFromAfar(page, testInfo, 'stylised');
  });
});
