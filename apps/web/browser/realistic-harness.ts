// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The owner's realistic page — [ADR 0026](../../../docs/adr/0026-realistic-game-world.md)
 * D-12: *"the realistic world is reachable only from a harness page under
 * `apps/web/browser/` … and from no control in the shipped app, until layers
 * 1–3 have landed."* This is that page.
 *
 * ## What it is, and what it is not
 *
 * It rides the **product's own renderer** — `three-renderer.ts`, the same
 * `threeGameRenderer` `main.tsx` hands `GameView` — along `src/demo/synthetic-road.ts`
 * at 9 m/s, with the cranks turning at the pacer's gear, and lets the product's
 * own two-ladder policy (`quality.ts` §`nextWorldQuality`) move the rung from
 * the frame times, as `GameView` does with `nextQuality`. So what the owner
 * sees on the tablet is what a rider who chose it in Settings sees (#475): the same
 * code, the same assets, the same step down to the stylised world when the
 * device runs hot — and the same "falls back and says so" when the world
 * cannot load (D-7), shown on the page.
 *
 * It is **not** a gate: nothing asserts on what it measures, because the
 * numbers that matter come from the tablet's GPU. `game.browser.spec.ts`
 * §"the realistic world" is the gate, on its own page. ⚠️ Since #616
 * `realistic.browser.spec.ts` loads THIS page — to hold its instruments to
 * account (the triangle counter against three's own, and the layer switch
 * against a control), never to hold the world to a number. It is **not** the
 * product: the product's build never sees this directory, and the tablet
 * reaches it only through a debug APK staged with
 * `tools/realistic/stage-into-apk.ts` — validation 0002 Part Z has the steps.
 *
 * ## What it publishes
 *
 * `window.__oylRealistic` — the configuration, the load's outcome and the
 * notice, which world is drawn and at which rung, and after `?seconds=` of
 * riding the frame-time percentiles, the draw calls and — since #616 — the
 * triangles submitted per frame; with `?soak=20`, one sample a minute for
 * twenty minutes. Since #616, `?layers=-vegetation` (or any of
 * `realistic/config.ts` §`LAYERS`) turns a layer off without moving the rung,
 * so a layer's share of the tablet's GPU clock is the difference between two
 * runs; `realistic/layers.ts` says what each layer is, in both worlds. Since
 * #619, `?levers=-foliage-order` or `-texture-bias` switches one of that
 * issue's kept levers off, so its saving is a before/after pair at one rung —
 * and since #622 `-air` puts the fog back as it was, for a by-eye pair only;
 * `realistic/config.ts` §`LEVERS` says which rung each one needs.
 * Each is also one console line, `OYL-REALISTIC {json}` and
 * `OYL-REALISTIC-SOAK {json}`, which `adb logcat` shows under the `chromium` tag — so the numbers come off the device with no
 * debugger attached, as #457's did.
 */

import { FramePacer } from '../src/game/frame-pacer';
import {
  DISPLAY_RATE,
  INITIAL_QUALITY,
  nextWorldQuality,
  REALISTIC_LADDER,
  worldRung,
  type QualityLevel,
  type WorldQualityState,
} from '../src/game/quality';
import { realisticWorldNotice, type RealisticWorldOutcome } from '../src/game/realistic-assets';
import { mappedTown } from '../src/game/footprint-buildings';
import {
  // #1794's street of mapped churches, which `town=churches` rides.
  churchStreetFixture,
  // #1795's street of mapped town halls and schools, which `town=civic` rides.
  civicStreetFixture,
  // #1637's city centre, whose street and terraced blocks `town=city-street` rides;
  // `town=city` is #1636's, from `testing/urban-fixtures.ts`.
  cityStreetscapeFixture,
  countrysideFixture,
  datedStreetFixture,
  houseStreetFixture,
  commercialStreetFixture,
  mappedPaintStreetFixture,
  mappedRoofStreetFixture,
  mixedTownFixture,
  richmondStreetFixture,
  terraceStreetFixture,
  // #1791's street of every mapped building type, which `town=typed` rides.
  typedStreetFixture,
  // #2023's street of untagged garages and sheds, which `town=untagged` rides.
  untaggedStreetFixture,
  // #1274's industrial estate, school and pitches, which `town=grounds` rides.
  fencedGroundsFixture,
  parksFixture,
  neighbourhoodFixture,
  railFixture,
  fieldsFixture,
  sceneryFixture,
  pastureFixture,
  tracksFixture,
  yardsFixture,
  // #2972's suburb of sidewalks, a cycleway and a zebra, and its park's paths and steps.
  footwaysFixture,
  waterFixture,
  // #2975's street of shops, cafés and fuel stations the map's POIs mark, which `town=pois` rides.
  poiStreetFixture,
  settingsFixture,
} from '../src/game/footprint-fixtures-testing';
import { HOLIDAY_DECORATIONS, VILLAGE_TREE } from '../src/game/decorations';
import { mappedBuildingsOf } from '../src/game/mapped-buildings';
import { cityCentreFixture, skylineFixture } from '../src/game/testing/urban-fixtures';
import { stylisedSceneDrawCallCeiling, villageDrawCallCeiling } from '../src/game/realistic-budget';
import type { GameView, SceneFrame } from '../src/game/port';
import { RIDE_LOOKS, rideWeatherOf, type RideLook } from '../src/game/ride-sky';
import { corridorOrigin } from '../src/game/terrain';
import { deviceToday } from '../src/game/season';
import { routeHemisphere, routeLatitudeMagnitude } from '../src/game/world';
import {
  drawnWorldOf,
  atmosphereOf,
  decorationBeltOf,
  decorationKindTriangles,
  decorationKindsOf,
  DELIVERY_REALISTIC_OBSTACLE_TRIANGLES,
  deliveryDrawnOf,
  deliveryWeatherOf,
  facadeTrimsOf,
  facadeWreathOf,
  firDepthPrepassOf,
  nearTreeFadeOf,
  foliageOrderedOf,
  skyDrawnLastOf,
  groundBlendOf,
  lapRaceDrawnOf,
  loadRealisticWorld,
  mappedBuildingsDrawnOf,
  mappedBuildingStatsOf,
  loadSceneryModels,
  mappedBlobsShownOf,
  overhangShadowsOf,
  realisticLookOf,
  realisticSurfaceKeysOf,
  realisticSurfacesOf,
  realisticTextureReport,
  shadeBakedWhole,
  shadeWindowOf,
  setRealisticRoadside,
  setRealisticLitter,
  setRealisticChainLink,
  setRealisticTrees,
  threeGameRenderer,
  fieldLifeStatsOf,
  groundCoverStatsOf,
  skylineTrianglesOf,
  parkedCarStatsOf,
  villageHouseStatsOf,
  villageModelsShownOf,
  weatheringOf,
  windowRevealsOf,
  windowRoomsOf,
  lotRealismOf,
  type MappedBuildingStats,
  type FieldLifeStats,
  type GroundCoverStats,
  type ParkedCarStats,
  type VillageHouseStats,
} from '../src/game/three-renderer';
import {
  configQuery,
  decorationsWithConfig,
  facadeWreathWithLevers,
  parseConfig,
  percentiles,
  rungWithLevers,
  rungWithPixels,
  seasonWithLevers,
  firPrepassWithLevers,
  nearTreeFadeWithLevers,
  nearbyStreetsWithLevers,
  lookWithLevers,
  surfacesWithLevers,
  roadsideWithLevers,
  litterWithLevers,
  chainLinkWithLevers,
  townWithChainLink,
  treesWithLevers,
  windowRevealsWithLevers,
  overhangShadowsWithLevers,
  weatheringWithLevers,
  windowRoomsWithLevers,
  lotRealismWithLevers,
  facadeTrimsWithLevers,
  countrysideWithLevers,
  type Layer,
  type Lever,
  type Percentiles,
} from './realistic/config';
import { deliveryAhead, trafficAhead } from './realistic/delivery';
import { drawCounter } from './realistic/draws';
import { RACE_HIT, lapRaceAhead, raceBotsAhead } from './realistic/lap-race';
import {
  planOfTarget,
  rideHeldAt,
  roundSamples,
  sideOfRoad,
  type RoundSighting,
} from './realistic/round';
import { changedPixels, oneMarkerAhead, onePickUpAhead, type Sighting } from './realistic/sighting';
import { rideFrame, RIDE_METRES_PER_SECOND } from './realistic/frame';
import { installLayerSwitch, type LayerCensus } from './realistic/layers';
import { describe, guarded, MAXIMUM_FRAME_GAP_MS, MeasurementClock } from './realistic/loop';
import { readoutLine, takeOverReporting } from './realistic/reporting';
import {
  placeLatitude,
  realisticRoute,
  routeDigest,
  villageRoute,
} from '../src/demo/synthetic-road';
import { outAndBackRoute, reversalRoute } from '../src/game/route-fixtures-testing';
import { climbBendRoute } from '../src/game/road-signs-fixtures-testing';
import { fixtureLevelTown, plannedTown } from './realistic/town';
import fixtureLevel from '../src/game/delivery/levels/fixtures/fixture-level.json';
import { frameCensus, type FrameCensus } from './realistic/village';
import { urbanRunsOf, type UrbanRun } from './urban-runs';
import { deliveryInView } from '../src/game/delivery/in-view';
import { nextHouse, startDeliveryRide } from '../src/game/delivery/ride-round';

/** #1627: one village-square tree's triangles, as the belt counts them. */
const VILLAGE_TREE_KIND = HOLIDAY_DECORATIONS['winter-lights']?.find(
  (kind) => kind.item === VILLAGE_TREE,
);
const VILLAGE_TREE_TRIANGLES =
  VILLAGE_TREE_KIND === undefined ? 0 : decorationKindTriangles(VILLAGE_TREE_KIND);
/** #1972: the rung's scenery budgets with nothing in them, for `race=worst`'s frame. */
const SCENERY_FREE = { scatterItems: 0, structureItems: 0, people: 0 } as const;
/** How long the scene runs before anything is sampled: shader compiles, first uploads. */
const WARM_UP_SECONDS = 3;
/** Where a long ride starts, wraps back to, and how much road it rides before it does. */
const START_METRES = 2_550;
const LOOP_FROM_METRES = 300;
const LOOP_METRES = 3_500;
/** #1581's `town=mixed`: from 100 m short of the town to its far end, and round again. */
const TOWN_FROM_METRES = 900;
const TOWN_METRES = 1_200;

/** The canvas a gate's rung walk draws at — #3282: the page's 16:9 at 320 × 180. */
const RUNG_WALK_SIZE = { width: 320, height: 180 } as const;

/** What one rung's held frame submitted — #3282. @see Window.__oylRealisticRungs */
export interface RungCost {
  /** The rung's own label. */
  readonly rung: string;
  /** Which world the view drew it in: `'stylised'` means the world never loaded. */
  readonly world: string;
  /** Draw calls, counted at the WebGL entry points. */
  readonly calls: number;
  /** Triangles, counted there too. */
  readonly triangles: number;
  /**
   * #4639: the photographic road's and ground's program keys as the scene's
   * meshes hold them at this rung. @see realisticSurfaceKeysOf
   */
  readonly surfaces: readonly string[];
  /**
   * #4682: whether the view shows a window of shade baked on the device at
   * this rung, after the rung's frames. @see QualitySettings.deviceShade
   */
  readonly shadeShown: boolean;
  /** The rung's last frame as a PNG data URL, when asked for. */
  readonly photo?: string;
}

/** One window's numbers. */
export interface RealisticSample {
  readonly world: string;
  readonly rung: string;
  /**
   * The rung's frame cap — #476: `'display'` for the display's own rate, which
   * is both realistic rungs and the stylised top; 30, 24 or 20 below that.
   */
  readonly frameCap: 'display' | number;
  /** The time between DRAWN frames — at a capped rung, at least the cap's interval. */
  readonly frameMs: Percentiles;
  /**
   * Draw calls per drawn frame over the window, a MEAN, rounded: the window
   * is the frames drawn after the warm-up, the ones the clock samples.
   *
   * ⚠️ **Until #1294 it also counted the warm-up's frames, the page's very
   * first render among them, and so read higher the fewer frames there were.**
   * Read frame by frame on 2026-10-12 in the pinned Chromium, held at
   * `at=2550`: the first render made 60 calls and every later frame 31, in
   * the warm-up and after it. The first published figure was therefore
   * `(60 + 31·n) / (n + 1)` for `n` later frames, 32 to 35 for one unchanged
   * frame depending on how busy the machine was, which is what #1289 saw
   * move. The counts are now reset when the warm-up ends, so a held frame's
   * mean is its own count and equals {@link lastFrame}'s `calls`. A soak's
   * later windows never held the first render. What the first render's other
   * 29 calls are was not looked for (#1293).
   */
  readonly drawCalls: number;
  /**
   * Triangles submitted per drawn frame over the window, counted at the WebGL
   * draw calls — #616. @see realistic/draws.ts
   */
  readonly trianglesPerFrame: number;
  /**
   * The window's LAST frame, counted two ways: at the draw calls, and by
   * three's own `renderer.info.render.triangles` for the same `render` — the
   * browser gate holds them within 1 % of each other (#616). `undefined` for
   * three's when no frame has been drawn through the switch yet.
   */
  readonly lastFrame: {
    readonly triangles: number;
    readonly rendererTriangles: number | undefined;
    /** Its draw calls, counted at the WebGL draw calls — #1294. @see drawCalls */
    readonly calls: number;
  };
  /** The layers switched off for this run — #616. Empty for an ordinary ride. */
  readonly layersOff: readonly Layer[];
  /** #619's levers switched off for this run. Empty for an ordinary ride. */
  readonly leversOff: readonly Lever[];
  /**
   * #4682: how many whole windows of shade the device has baked since the
   * page loaded. `0` with the `-shade` lever, on the last rung and in the
   * stylised world. A ride's cost of it is this run against one with the lever.
   */
  readonly shadeBakes: number;
  /**
   * #4682: what the last of those bakes cast, as stand-ins: a crown for each
   * plant (80 triangles) and a box for each building (12), drawn once from the
   * sun and once from above. Both 0 where nothing was baked.
   */
  readonly shadeCast: { readonly crowns: number; readonly boxes: number };
  readonly drawingBuffer: readonly [number, number];
  readonly devicePixelRatio: number;
  readonly stalls: number;
  readonly userAgent: string;
}

/**
 * What `realistic.html`'s first, classic script records before this module
 * runs — #478. @see realistic.html
 */
export interface EarlyRecord {
  /** `typeof window.Capacitor` before any script of ours ran: `'object'` when the shell's bridge was injected. */
  readonly capacitorAtStart: string;
  /** `typeof window.androidBridge`: the interface the bridge talks through, which the WebView provides. */
  readonly androidBridgeAtStart: string;
  /** Whether the page stood in for a missing bridge's `triggerEvent`. */
  readonly standIn: boolean;
  /** Every lifecycle event the shell sent to the stand-in. */
  readonly events: readonly { readonly event: string; readonly target: string }[];
  /** Errors caught before this module took over reporting. */
  readonly errors: string[];
  report: ((message: string) => void) | undefined;
}

/** What Part AH's #618 row records of the textures a load chose. @see realisticTextureReport */
interface TextureSummary {
  /** How many textures a material wears, once per image, by the format each was handed to the GPU as. */
  readonly formats: Readonly<Record<string, number>>;
  /** Their GPU bytes, every mip level. */
  readonly bytes: number;
  /** The sky's format, which #618 leaves at half-float. */
  readonly sky: string;
}

/** The loaded world's textures, summarised for the tablet's row. */
function textureSummary(): TextureSummary {
  const formats: Record<string, number> = {};
  let bytes = 0;
  let sky = '';
  for (const texture of realisticTextureReport()) {
    if (texture.role === 'sky') {
      sky = texture.format;
      continue;
    }
    formats[texture.format] = (formats[texture.format] ?? 0) + 1;
    bytes += texture.bytes;
  }
  return { formats, bytes, sky };
}

/** What one frame of a round cost, with or without its moving cars. @see Window.__oylRealisticTraffic */
interface TrafficCost {
  readonly calls: number;
  readonly triangles: number;
  readonly instances: number;
  readonly photo?: string;
}

declare global {
  interface Window {
    __oylRealisticEarly?: EarlyRecord;
    /**
     * #4642: what the ground cover changes on the page's last frame, drawn
     * again without it, with it, and without it once more: the pixels the
     * cover is (`seen`), and the pixels that differ between the two frames
     * WITHOUT it (`left`), which is none unless taking the cover off a frame
     * leaves something of it behind. Absent until the first frame.
     */
    __oylRealisticCoverSeen?: () => { readonly seen: Sighting; readonly left: Sighting };
    /**
     * #4643: what the town in the distance changes on the page's last frame,
     * drawn on this rung with the town shed, drawn and shed again: its own
     * triangles, the calls and triangles the whole frame has more of for it,
     * and the pixels as `__oylRealisticCoverSeen` reads them. Absent until the
     * first frame.
     */
    __oylRealisticSkylineSeen?: () => {
      readonly triangles: number;
      readonly callsAdded: number;
      readonly trianglesAdded: number;
      readonly seen: Sighting;
      readonly left: Sighting;
    };
    /**
     * #2453: what ONE Delivery house marker or ONE lap-race pick-up point
     * `aheadMetres` up the road changes on the page's last frame, drawn again
     * without it and with it. Absent until the first frame. @see realistic/sighting.ts
     */
    __oylRealisticSighting?: (
      piece: 'marker' | 'pick-up',
      aheadMetres: number,
      photograph?: boolean,
    ) => Sighting & { readonly photo?: string };
    /**
     * #2513: a real Delivery round on the page's town, its rider held
     * `leads` metres before each of its houses in turn, and what the frame
     * drew there: the house, its marker and the HUD's side and distance.
     * Only on `town=level`, the fixture level, with its own round's houses.
     * @see realistic/round.ts
     */
    /**
     * #3281: the page's last frame, its round and race taken off, drawn
     * again as an ordinary ride in each look the setup offers: its calls and
     * triangles and what it was drawn with. Absent until the first frame.
     * #4639: `solved` draws each without the realistic world's look, ADR 0026
     * D-9's solved light under three's own AgX, and puts the page's own back.
     */
    __oylRealisticLooks?: (solved?: boolean) => Readonly<
      Record<
        RideLook,
        {
          readonly calls: number;
          readonly triangles: number;
          readonly weather: ReturnType<typeof deliveryWeatherOf>;
        }
      >
    >;
    /**
     * #3282: the page's held frame drawn at every rung of the realistic
     * ladder in turn, top first, each `frames` times so the trees' hand-over
     * and the mapped buildings' refill have settled, and what its last draw
     * submitted, counted at the WebGL entry points — with `photograph`, and a
     * PNG of each at the page's size, for the owner's look at every rung from
     * one load. Without it the walk draws at a 320 × 180 canvas, the page's
     * own 16:9 shape, which decides the calls and triangles as the size does
     * not, so a gate's walk is cheap. The page's own rung and size are put
     * back after. Only on a plain held load: `?at=`, no
     * lever, layer, race or round, whose frames this does not rebuild.
     * @see RungCost
     */
    __oylRealisticRungs?: (
      frames: number | readonly number[],
      photograph?: boolean,
    ) => readonly RungCost[];
    /** #4639: the surfaces' program keys as the scene holds them now. @see realisticSurfaceKeysOf */
    __oylRealisticSurfaces?: () => readonly string[];
    /**
     * #4554: the held frame of `town=level` with a round of each of
     * `obstacles` of each piece, drawn with no moving car and with the most a
     * frame may carry: what each submitted, counted at the WebGL entry points, and how
     * many instances the obstacles' one call drew. With `photograph`, a PNG of
     * each, for the owner's before and after. @see realistic/delivery.ts §`trafficAhead`
     */
    __oylRealisticTraffic?: (
      obstacles: readonly number[],
      photograph?: boolean,
    ) => readonly {
      readonly without: TrafficCost;
      readonly with: TrafficCost;
      /** What one instance of the call submits (`three-renderer.ts` §`DELIVERY_REALISTIC_OBSTACLE_TRIANGLES`). */
      readonly roster: number;
    }[];
    __oylRealisticRound?: (leads: readonly number[]) => {
      /** The houses on the round: the fixture level's own `round.houses`. */
      readonly houses: number;
      readonly sightings: readonly RoundSighting[];
    };
    __oylRealistic?: {
      readonly ready: boolean;
      /**
       * #618: milliseconds from the page opening to its first drawn realistic
       * frame — `performance.now()` then — for validation 0002 Part AH's #618
       * rows, whose ceiling is +500 ms. Absent until that frame.
       */
      readonly firstFrameMs?: number;
      /**
       * #618's review: the formats the load CHOSE, not only the ones the
       * WebView offers — `KTX2Loader`'s own rules can turn an offered format
       * off, as its Linux rule does. Every texture a material wears, by
       * format, and their GPU bytes; the sky is apart. Absent until the first
       * frame. @see realisticTextureReport
       */
      readonly textures?: TextureSummary;
      readonly errors: readonly string[];
      /** What the first script saw of Capacitor's bridge, and what the shell sent it. @see EarlyRecord */
      readonly bridge: Omit<EarlyRecord, 'errors' | 'report'> | undefined;
      readonly query: string;
      readonly outcome: RealisticWorldOutcome | undefined;
      readonly notice: string | undefined;
      readonly result: RealisticSample | undefined;
      readonly soak: readonly (RealisticSample & { readonly minute: number })[];
      /** What the layer switch found in the scene, by layer — #616. @see LayerCensus */
      readonly layers: LayerCensus | undefined;
      /**
       * #1559: `route.ts` §`routeDigest` of the road ridden, so a gate can see
       * the default URL ride the road every Part Z and Part AH row was taken
       * on, and `route=village` another. Absent until the road is built.
       */
      readonly routeDigest?: string;
      /**
       * #1559: what the frame drawn last before the result was published holds
       * of a village — its structures, streets and furniture, carried and in
       * the camera's view. Absent with the result. @see frameCensus
       */
      readonly census?: FrameCensus;
      /**
       * #1624: the decoration belt of the world drawn, read off its mesh when
       * the result was published — its triangles (nought where it is not
       * drawn) and how many times its geometry was built. Absent with the result.
       */
      readonly decorations?: {
        readonly triangles: number;
        readonly rebuilds: number;
        /** #1627: the village-square trees the belt draws. */
        readonly trees: number;
        /** #2389: the pieces of course dressing the belt draws, in the same call. */
        readonly dressing: number;
        /**
         * #1627: one tree's triangles, from the product's own count, so the
         * spec can hold the lights to their share beside the trees.
         */
        readonly treeTriangles: number;
      };
      /**
       * #1566: the village models drawn on the last frame before the result
       * was published — houses, triangles and the structure items they took.
       * Absent with the result, or before a realistic frame.
       */
      readonly villageHouses?: VillageHouseStats;
      /**
       * #3278: the parked cars the view's belt drew on the last frame before
       * the result was published — how many, how many with their wheels, and
       * their triangles (`three-renderer.ts` §`parkedCarStatsOf`). Absent
       * before a realistic frame; since #4721 all noughts on one with no car.
       */
      readonly parkedCars?: ParkedCarStats;
      /**
       * #3286: the cows, sheep and bales the view's belt drew on the last
       * frame before the result was published (`three-renderer.ts`
       * §`fieldLifeStatsOf`). Absent until a realistic frame; all noughts
       * until one carries a piece on a rung that draws field life.
       */
      readonly fieldLife?: FieldLifeStats;
      /**
       * #4642: the ground cover the view's belt drew on the last frame before
       * the result was published (`three-renderer.ts` §`groundCoverStatsOf`).
       * Absent until a realistic frame; all noughts on a rung that draws none
       * and with `levers=-ground-cover`.
       */
      readonly groundCover?: GroundCoverStats;
      /**
       * #1815: what the view's Delivery belt drew on the last frame before the
       * result was published, read back off its instances
       * (`three-renderer.ts` §`deliveryDrawnOf`). Absent unless `?delivery=`
       * asked for a round. @see realistic/delivery.ts
       */
      readonly delivery?: Readonly<Record<'parcels' | 'markers' | 'obstacles', number>>;
      /**
       * #1815: the village ceiling that same frame is held to,
       * `realistic-budget.ts` §`villageDrawCallCeiling` of the frame the page
       * drew — the Delivery one while it carries a round, since #1971 the
       * lap race's while it carries a race in the realistic world, the
       * frozen 42 otherwise. Absent with the result, and on a stylised race.
       */
      readonly villageCeiling?: number;
      /**
       * #2366: a level's weather as the view drew the last frame — the rain
       * drawn or not, and the exposure (dimmer at dusk). Absent on a round
       * with no `?weather=`; since #3281 on every load with no round too, for
       * an ordinary ride's `?look=` and its clear control
       * (`three-renderer.ts` §`deliveryWeatherOf`).
       */
      readonly weather?: ReturnType<typeof deliveryWeatherOf>;
      /**
       * #1972: what a lap race was on the last frame before the result was
       * published — the racers the frame carried and what the view's belt
       * drew of each piece, read back off its instances
       * (`three-renderer.ts` §`lapRaceDrawnOf`). Absent unless `?race=` asked
       * for a race. @see realistic/lap-race.ts
       */
      readonly race?: LapRaceDrawn;
      /**
       * #1972: the scene ceiling that same frame is held to,
       * `realistic-budget.ts` §`stylisedSceneDrawCallCeiling` of the frame the
       * page drew — the lap race's 14 while it carries a race. Absent unless
       * `?race=` asked for one in the stylised world, because the stylised
       * world's own 11 is the scenery-free frame's and this page's ordinary
       * frames carry scenery; a realistic race's is `villageCeiling` (#1971).
       */
      readonly raceCeiling?: number;
      /**
       * #1638: the town's runs of each urban class (#1633's counters,
       * `urban-runs.ts`), read off the urban map its plans were handed — all
       * `unknown` with `levers=-urban-class`. Absent without a `town`.
       */
      readonly urbanRuns?: readonly UrbanRun[];
      /**
       * #1638: what the mapped buildings' belt drew at its last refill before
       * the result was published (`three-renderer.ts`
       * §`mappedBuildingStatsOf`): how many, near and far, their triangles and
       * calls — so a row at a `cityfar` candidate shows the candidate took.
       * Absent with the result, or before a frame carried any.
       */
      readonly mapped?: MappedBuildingStats;
    };
  }
}

/** What a lap race drew — #1972. @see Window.__oylRealistic */
export interface LapRaceDrawn {
  /** The racers the frame carried: the rider and the bots. */
  readonly racers: number;
  /** What the view's belt drew of the pick-up points, puddles and hit effects. */
  readonly pickUps: number;
  readonly hazards: number;
  readonly hits: number;
}

/** The race the view drew on its last frame, read back off the belt's own instances. */
function raceDrawnOf(view: GameView, frame: SceneFrame): LapRaceDrawn {
  return {
    racers: frame.markers.filter((marker) => marker.kind === 'rider' || marker.kind === 'bot')
      .length,
    pickUps: lapRaceDrawnOf(view, 'pickUps').length,
    hazards: lapRaceDrawnOf(view, 'hazards').length,
    hits: lapRaceDrawnOf(view, 'hits').length,
  };
}

const errors: string[] = [];
const early = window.__oylRealisticEarly;
let published: NonNullable<Window['__oylRealistic']> = {
  ready: false,
  errors,
  bridge:
    early === undefined
      ? undefined
      : {
          capacitorAtStart: early.capacitorAtStart,
          androidBridgeAtStart: early.androidBridgeAtStart,
          standIn: early.standIn,
          // The same array the stand-in appends to, so it is live.
          events: early.events,
        },
  query: location.search,
  outcome: undefined,
  notice: undefined,
  result: undefined,
  soak: [],
  layers: undefined,
};
window.__oylRealistic = published;
const publish = (patch: Partial<NonNullable<Window['__oylRealistic']>>): void => {
  published = { ...published, ...patch };
  window.__oylRealistic = published;
};

/** The controls: which world, which rung, the ladder, and a line of numbers. */
function panel(config: ReturnType<typeof parseConfig>): { box: HTMLElement; line: HTMLElement } {
  const box = document.createElement('div');
  box.style.cssText =
    'position:fixed;top:0;left:0;max-width:100%;background:rgba(0,0,0,.72);color:#fff;font:15px/1.4 system-ui,sans-serif;padding:8px 10px;z-index:1';
  const button = (label: string, next: Partial<ReturnType<typeof parseConfig>>): HTMLElement => {
    const element = document.createElement('button');
    element.textContent = label;
    element.style.cssText = 'min-height:44px;margin:0 8px 6px 0;font:inherit';
    element.addEventListener('click', () => {
      location.search = configQuery({ ...config, ...next });
    });
    return element;
  };
  const line = document.createElement('pre');
  line.style.cssText = 'margin:4px 0 0;white-space:pre-wrap;font:13px/1.3 ui-monospace,monospace';
  box.append(
    button(config.world === 'realistic' ? 'Show the stylised world' : 'Show the realistic world', {
      world: config.world === 'realistic' ? 'stylised' : 'realistic',
      rung: 0,
    }),
    button(config.ladder ? 'Hold this rung' : 'Let the ladder move', { ladder: !config.ladder }),
    button(config.rung === 0 ? 'Start one rung down' : 'Start at the top rung', {
      rung: config.rung === 0 ? 1 : 0,
    }),
    line,
  );
  return { box, line };
}

async function run(): Promise<void> {
  const config = parseConfig(location.search);
  // #478's draw calls and #616's triangles, counted at the WebGL entry points.
  const counter = drawCounter(WebGL2RenderingContext.prototype);
  // #616: installed before the view exists, so it sees every belt join the scene.
  const layerSwitch = installLayerSwitch(config.layersOff);
  await loadSceneryModels();
  let outcome: RealisticWorldOutcome | undefined;
  if (config.world === 'realistic') {
    // #1283: the generated broadleaves, or the scans with that lever off —
    // chosen before the load, because it decides which files are fetched.
    setRealisticTrees(treesWithLevers(config.leversOff));
    // #1274: the roadside models, or the shapes before them, likewise.
    setRealisticRoadside(roadsideWithLevers(config.leversOff));
    // #1274: a village's litter and the chain-link fence, or neither, likewise.
    setRealisticLitter(litterWithLevers(config.leversOff));
    setRealisticChainLink(chainLinkWithLevers(config.leversOff));
    outcome = await loadRealisticWorld();
  }
  const notice = outcome === undefined ? undefined : realisticWorldNotice(outcome);
  publish({ outcome, notice });

  // #702: turned towards the sun or away from it only when the URL asks. #1581:
  // or the mixed town's straight road, with its corridor, land and buildings
  // built once, as `GameView` builds a ride's at the press.
  // #1585: or the Richmond street, its narrow lots drawn as house models.
  // #1623: each at `place`, for the route's own season.
  const latitude = placeLatitude(config.place);
  const mixed =
    config.town === 'mixed'
      ? mixedTownFixture(latitude)
      : config.town === 'richmond'
        ? richmondStreetFixture(latitude)
        : config.town === 'countryside'
          ? countrysideFixture(latitude)
          : config.town === 'terrace'
            ? terraceStreetFixture(latitude)
            : config.town === 'city'
              ? cityCentreFixture(latitude)
              : config.town === 'city-street'
                ? cityStreetscapeFixture(latitude)
                : config.town === 'houses'
                  ? houseStreetFixture(latitude)
                  : config.town === 'commercial'
                    ? commercialStreetFixture(latitude)
                    : config.town === 'typed'
                      ? typedStreetFixture(latitude)
                      : config.town === 'roofs'
                        ? mappedRoofStreetFixture(latitude)
                        : config.town === 'untagged'
                          ? untaggedStreetFixture(latitude)
                          : config.town === 'painted'
                            ? mappedPaintStreetFixture(latitude)
                            : config.town === 'dated'
                              ? datedStreetFixture(latitude)
                              : config.town === 'churches'
                                ? churchStreetFixture(latitude)
                                : config.town === 'civic'
                                  ? civicStreetFixture(latitude)
                                  : config.town === 'grounds'
                                    ? fencedGroundsFixture(latitude)
                                    : // #2362: the fixture level, its corridor its own file's.
                                      config.town === 'level'
                                      ? fixtureLevelTown()
                                      : // #2685: a golf course and cemeteries.
                                        config.town === 'parks'
                                        ? parksFixture(latitude)
                                        : // #2660: level crossings.
                                          config.town === 'rail'
                                          ? railFixture(latitude)
                                          : // #2696: houses touching yards.
                                            config.town === 'yards'
                                            ? yardsFixture(latitude)
                                            : // #2972: the mapped footways drawn.
                                              config.town === 'footways'
                                              ? footwaysFixture(latitude)
                                              : // #2973: a grid of streets off the route.
                                                config.town === 'streets'
                                                ? neighbourhoodFixture(latitude)
                                                : // #2974: water beside the road, and pools.
                                                  config.town === 'water'
                                                  ? waterFixture(latitude)
                                                  : // #2695: unpaved ways.
                                                    config.town === 'tracks'
                                                    ? tracksFixture(latitude)
                                                    : // #2975: the map's shops, cafés and fuel stations.
                                                      config.town === 'pois'
                                                      ? poiStreetFixture(latitude)
                                                      : // #2688: pitches and a playground.
                                                        config.town === 'fields'
                                                        ? fieldsFixture(latitude)
                                                        : // #3287: lots in three settings.
                                                          config.town === 'settings'
                                                          ? settingsFixture(latitude)
                                                          : // #3252: every scenery setting, and the fences.
                                                            config.town === 'scenery'
                                                            ? sceneryFixture(latitude)
                                                            : // #3286: pasture and arable fields.
                                                              config.town === 'pasture'
                                                              ? pastureFixture(latitude)
                                                              : // #4643: a city from a long way off.
                                                                config.town === 'skyline'
                                                                ? skylineFixture(latitude)
                                                                : undefined;
  // #1559: or the level road through two villages, for validation 0002 AE2.
  const profile =
    mixed?.profile ??
    (config.route === 'village'
      ? villageRoute(config.facing, config.place)
      : // #1996: the turning point the owner's course showed, for its frames.
        config.route === 'out-and-back'
        ? outAndBackRoute()
        : // #3279: a climb, its top and a tight bend, for the road signs' frames.
          config.route === 'signs'
          ? climbBendRoute()
          : // #4703: a turnaround at one point, as sharp as the URL says.
            config.route === 'reversal'
            ? // No `turn`: the fixture's own default, written there and nowhere else.
              reversalRoute(
                config.turn === undefined ? undefined : Math.abs(config.turn),
                (config.turn ?? 0) < 0 ? 'left' : 'right',
              )
            : realisticRoute(config.facing, config.place));
  const origin = mixed?.origin ?? corridorOrigin(profile);
  publish({ routeDigest: routeDigest(profile) });
  const town = ((): Parameters<typeof rideFrame>[0]['town'] => {
    if (mixed === undefined) return undefined;
    // #1634's urban class and #1660's split roofs, as the press builds them, unless a lever is off.
    const { land, plans, urban } = plannedTown(mixed, config.leversOff);
    // #1638: the town's urban runs, as the corridor page publishes a ride's.
    publish({ urbanRuns: urbanRunsOf(urban, mixed.profile.totalDistance) });
    return {
      corridor: mixed.corridor,
      land,
      // #1638: and a candidate city cap, where the URL names one.
      buildings: mappedBuildingsOf(plans, config.cityFar),
      // #1274: and its chain-link fence, unless that lever is off.
      lots: townWithChainLink(mappedTown(mixed.corridor, plans, urban), config.leversOff),
    };
  })();
  const loopFrom = town === undefined ? LOOP_FROM_METRES : TOWN_FROM_METRES;
  const loopLength = town === undefined ? LOOP_METRES : TOWN_METRES;
  const startAt = town === undefined ? START_METRES : TOWN_FROM_METRES;
  document.body.style.cssText = 'margin:0;background:#000;overflow:hidden';
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'display:block;width:100vw;height:100vh';
  document.body.append(canvas);
  const controls = config.panel ? panel(config) : undefined;
  if (controls !== undefined) document.body.append(controls.box);

  let state: WorldQualityState = {
    realistic: config.world === 'realistic',
    quality: { ...INITIAL_QUALITY, level: config.rung },
  };
  // #619: the rung the view draws with, a lever that works through the rung
  // taken back out; the label, cap and scenery the page reports are the rung's.
  // #4638: and with the URL's render-scale ceiling and edge smoothing.
  const drawnRung = (at: WorldQualityState) =>
    rungWithPixels(rungWithLevers(worldRung(at), config.leversOff), config);
  const view = threeGameRenderer.create(canvas, drawnRung(state));
  // #1622: the URL's `date`, or this device's day, told once as a ride's start
  // tells it — in either world; `-decorations` drops the holiday.
  view.setSeason(
    seasonWithLevers(
      config,
      { hemisphere: routeHemisphere(profile), absLatitude: routeLatitudeMagnitude(profile) },
      deviceToday,
    ),
  );
  // #619 lever 1's control. The view builds its realistic belts when a rung
  // first asks for them, so it is applied again after every rung change.
  const foliageOrdered = !config.leversOff.includes('foliage-order');
  foliageOrderedOf(view, foliageOrdered);
  // #4750's control: the sky as three's own background, drawn first. A flag
  // of the view's, read every frame, so a rung change does not undo it.
  skyDrawnLastOf(view, !config.leversOff.includes('sky-last'));
  // #1523's before/after pair for the firs' depth pre-pass, on one build. The
  // fir meshes are the realistic belts', so it too is applied again after a
  // rung change.
  const firPrepass = firPrepassWithLevers(config.leversOff);
  firDepthPrepassOf(view, firPrepass);
  // #545's before/after pair for the trees' fade near the camera, on one
  // build. The vegetation is the realistic belts', so it is applied again
  // after a rung change too.
  const nearTreeFade = nearTreeFadeWithLevers(config.leversOff);
  nearTreeFadeOf(view, nearTreeFade);
  // #1523's cost pairs: the ground without #627's blend, the road without
  // #628's wear — the code out of the program, not a uniform at zero. A
  // setting of the view's, so it survives a rung change; and set BEFORE the
  // crag below, because a ground rebuilt with its blend starts at every share.
  realisticSurfacesOf(view, surfacesWithLevers(config.leversOff));
  // #4639's by-eye and cost pair: the world in its look, or as ADR 0026 D-9
  // solved it under three's own AgX. A setting of the view's, as the surfaces' is.
  realisticLookOf(view, lookWithLevers(config.leversOff));
  // #1659's cost pair: the mapped windows without their reveals, the term out
  // of the facade's program. A setting of the module's, read at every compile.
  windowRevealsOf(view, windowRevealsWithLevers(config.leversOff));
  // #1658's cost pair: the mapped walls without the sun's shadow under their
  // eaves, the term out of the facade's program, as the reveals' is.
  overhangShadowsOf(view, overhangShadowsWithLevers(config.leversOff));
  // #1661's cost pair: the mapped facades without their weathering, the term
  // out of both of the facade's programs, as the shadows' is.
  weatheringOf(view, weatheringWithLevers(config.leversOff));
  // #1663's cost pair: the mapped facades without their lintels, quoins and
  // string courses, the term out of the facade's program, as the weathering's is.
  facadeTrimsOf(view, facadeTrimsWithLevers(config.leversOff));
  // #1662's cost pair: the mapped panes without the rooms behind them and
  // their Fresnel, the term out of the facade's program, as the weathering's is.
  windowRoomsOf(view, windowRoomsWithLevers(config.leversOff));
  // #1665's cost pair: the procedural lots without their weathering and the
  // rooms behind their glass, the terms out of the lots' programs.
  lotRealismOf(view, lotRealismWithLevers(config.leversOff));
  // #1274's by-eye pair: a steep bank in ambientCG's rock face, or — the crag
  // off — in the scree's photograph, as it was. The ground's material is built
  // with the realistic belts, so this too is applied again after a rung change.
  const crag = config.leversOff.includes('crag') ? 0 : 1;
  groundBlendOf(view, 1, 1, 1, crag);
  // #622's by-eye pair: the air as the product breathes it, or as it was
  // before #622. A setting of the view's, so it survives a rung change.
  const airOn = !config.leversOff.includes('air');
  atmosphereOf(view, { table: airOn ? 'directional' : 'flattened', valley: airOn });
  // #1657's cost and by-eye pair: the mapped buildings grounded, or as they
  // were before it. A setting of the view's, so it survives a rung change.
  mappedBlobsShownOf(view, !config.leversOff.includes('mapped-blobs'));
  // #1566's by-eye and cost pair: the villages' houses as #1585's models, or
  // as their procedural buildings. A setting of the view's, as the blobs' is.
  villageModelsShownOf(view, !config.leversOff.includes('village-models'));
  // #1624: the product's decorations, or with `decorations=probe` the probe.
  decorationKindsOf(view, decorationsWithConfig(config));
  // #1626's cost pair: the mapped doors' winter wreath, or never. A setting
  // of the module's, applied to the season told above.
  facadeWreathOf(view, facadeWreathWithLevers(config.leversOff));
  const resize = (): void => view.resize(canvas.clientWidth, canvas.clientHeight);
  resize();
  addEventListener('resize', resize);
  const gl = canvas.getContext('webgl2');

  const clock = new MeasurementClock(WARM_UP_SECONDS);
  let measured = false;
  let windowFrom = 0;
  let minute = 0;
  let callsInWindow = 0;
  let trianglesInWindow = 0;
  let framesInWindow = 0;
  let lastFrameTriangles = 0;
  let lastFrameCalls = 0;
  let lastFrameRendererTriangles: number | undefined;
  /** #4682: whether the page has yet to draw a frame. */
  let firstFrame = true;
  let shownAt = 0;
  /** The frame handed to `view.render` last — #1559's census reads it. */
  let drawn: SceneFrame | undefined;
  const soak: (RealisticSample & { minute: number })[] = [];

  const sample = (frames: readonly number[], stalls: number): RealisticSample => ({
    world: drawnWorldOf(view),
    rung: worldRung(state).label,
    frameCap: worldRung(state).frameCap === DISPLAY_RATE ? 'display' : worldRung(state).frameCap,
    frameMs: percentiles(frames),
    drawCalls: framesInWindow === 0 ? 0 : Math.round(callsInWindow / framesInWindow),
    trianglesPerFrame: framesInWindow === 0 ? 0 : Math.round(trianglesInWindow / framesInWindow),
    lastFrame: {
      triangles: lastFrameTriangles,
      rendererTriangles: lastFrameRendererTriangles,
      calls: lastFrameCalls,
    },
    layersOff: config.layersOff,
    leversOff: config.leversOff,
    shadeBakes: shadeWindowOf(view)?.schedule.bakes ?? 0,
    shadeCast: {
      crowns: shadeWindowOf(view)?.crowns.count ?? 0,
      boxes: shadeWindowOf(view)?.boxes ?? 0,
    },
    drawingBuffer: [gl?.drawingBufferWidth ?? 0, gl?.drawingBufferHeight ?? 0],
    devicePixelRatio,
    stalls,
    userAgent: navigator.userAgent,
  });

  // #476: the rung's frame cap, applied as `GameView` applies it, and the
  // ladder fed what `GameView` feeds it. @see FramePacer
  const pacer = new FramePacer();
  let warmedUp = false;
  const step = (now: number): void => {
    const paced = pacer.frame(now, worldRung(state).frameCap);
    // The product's own two-ladder policy, fed the product's own signal: the
    // gap after a DRAWN frame, never a skipped one's. Not during the warm-up,
    // and not across a stall, as this page always did.
    if (
      config.ladder &&
      warmedUp &&
      paced.frameMs !== undefined &&
      paced.frameMs <= MAXIMUM_FRAME_GAP_MS
    ) {
      const next = nextWorldQuality(state, { frameMs: paced.frameMs });
      if (next.realistic !== state.realistic || next.quality.level !== state.quality.level) {
        view.setQuality(drawnRung(next));
        foliageOrderedOf(view, foliageOrdered);
        firDepthPrepassOf(view, firPrepass);
        nearTreeFadeOf(view, nearTreeFade);
        groundBlendOf(view, 1, 1, 1, crag);
      }
      state = next;
    }
    if (!paced.draw) return;
    // Only drawn frames reach the clock, so what it publishes is the time
    // between frames a rider SEES — at a capped rung, at least the cap.
    const { elapsedSeconds: elapsed } = clock.frame(now);
    const warmBefore = warmedUp;
    warmedUp = elapsed > WARM_UP_SECONDS;
    // #1294: the counts start where the clock's samples do. The warm-up's
    // frames are not the window's, and the page's very first render makes
    // about twice a frame's calls. @see RealisticSample.drawCalls
    if (warmedUp && !warmBefore) {
      callsInWindow = 0;
      trianglesInWindow = 0;
      framesInWindow = 0;
    }
    const distance =
      config.at ??
      loopFrom + ((startAt - loopFrom + elapsed * RIDE_METRES_PER_SECOND) % loopLength);
    // The rung the ladder is on decides how much scenery the frame carries, as
    // it does in `GameView` — #478. @see rideFrame
    drawn = rideFrame({
      profile,
      origin,
      distance,
      // #4388: a held frame's clock is nought, or the moment `clock` names.
      elapsed: config.at === undefined ? elapsed : (config.clock ?? 0),
      // #1972: a stylised race is held to the SCENERY-FREE frame's ceiling, so
      // it carries none; #1971: a realistic one is held on the village's frame.
      rung:
        config.race === undefined || config.world === 'realistic' ? worldRung(state) : SCENERY_FREE,
      // #1534's pair: the villages' ground left wooded.
      settlementsWooded: config.leversOff.includes('settlement-clearing'),
      // #1541's pair: the people off.
      peopleOff: config.leversOff.includes('people'),
      // #1542's three, each off on its own.
      countrysideOff: countrysideWithLevers(config.leversOff),
      // #2685's pair: the golf courses and cemeteries as their planting alone.
      parkDressingOff: config.leversOff.includes('park-dressing'),
      // #3278's pair: no parked car — and none in a Delivery round, whatever the lever.
      parkedCarsOff: config.leversOff.includes('parked-cars') || config.delivery !== undefined,
      // #3286's pair: no cow, sheep or bale in the mapped fields.
      fieldLifeOff: config.leversOff.includes('field-life'),
      // #4642: the ground cover on a realistic rung that draws it, as
      // `GameView` passes it — and its pair, none.
      groundCover:
        !config.leversOff.includes('ground-cover') &&
        worldRung(state).world === 'realistic' &&
        worldRung(state).scenery.groundCover,
      // #2389's pair: no course dressing along the road.
      dressingOff: config.leversOff.includes('dressing'),
      // #3283's pair: no pacer, and the free ride's moving cars in its place.
      pacerOff: config.leversOff.includes('pacer'),
      // #2973's pair: the mapped streets off the route undrawn.
      nearbyStreetsOff: !nearbyStreetsWithLevers(config.leversOff),
      // #2972's pair: the mapped footways and zebras undrawn.
      footwaysOff: config.leversOff.includes('footways'),
      // #4631's pair: every tree where its placer stood it, on a footway if that is where.
      walkedGroundOff: config.leversOff.includes('walked-ground'),
      // #1972: a lap race's bots in the pacer's place, on the scenery-free
      // frame `LAP_RACE_SCENE_DRAW_CALLS` is the ceiling of.
      ...(config.race === undefined
        ? {}
        : { race: { bots: raceBotsAhead(distance), riderHit: RACE_HIT } }),
      ...(town === undefined ? {} : { town }),
    });
    // #1815: a Delivery round's worst case on the road ahead, or no round at all.
    if (config.delivery !== undefined) {
      const ahead = deliveryAhead(drawn, distance, config.delivery);
      // #2366: in a level's rain or at its dusk, as the page asks.
      const weather =
        config.weather === undefined
          ? undefined
          : { rain: config.weather !== 'dusk', dusk: config.weather !== 'rain' };
      drawn = { ...drawn, delivery: weather === undefined ? ahead : { ...ahead, weather } };
    }
    // #3281: an ordinary ride's light and weather, as the rider chose it.
    if (config.look !== undefined) {
      drawn = {
        ...drawn,
        weather: {
          rain: config.look === 'rain' || config.look === 'rain-dusk',
          dusk: config.look === 'dusk' || config.look === 'rain-dusk',
          ...(config.look === 'overcast' ? { overcast: true } : {}),
        },
      };
    }
    // #1972: a lap race's pieces on the road ahead, or no race at all.
    if (config.race !== undefined) drawn = lapRaceAhead(drawn, distance);
    // #4682: a ride's first window of shade is baked whole while the ride
    // loads (`three-renderer.ts` §`ThreeGameView.prepare`). This page draws
    // with no such step, so its first frame bakes it whole instead, and every
    // bake after that is the product's: a piece a frame. ⚠️ Without this the
    // first bake's passes fall in the window a held frame is measured over,
    // whose first frame alone outlasts the warm-up in the pinned Chromium:
    // measured, the village hold's mean read 46 calls against its frame's 45.
    shadeBakedWhole(firstFrame);
    view.render(drawn);
    shadeBakedWhole(false);
    firstFrame = false;
    lastFrameCalls = counter.takeCalls();
    callsInWindow += lastFrameCalls;
    lastFrameTriangles = counter.takeTriangles();
    trianglesInWindow += lastFrameTriangles;
    // three resets its own count at the start of every `render`, so after the
    // view's one `render` it holds exactly this frame's.
    lastFrameRendererTriangles = layerSwitch.renderer()?.info.render.triangles;
    framesInWindow += 1;
    if (!published.ready) {
      const textures = textureSummary();
      publish({ ready: true, firstFrameMs: performance.now(), textures });
      console.log(`OYL-REALISTIC-FIRST-FRAME ${performance.now().toFixed(0)}`);
      console.log(`OYL-REALISTIC-TEXTURES ${JSON.stringify(textures)}`);
    }
    if (!measured && clock.windowFull(config.seconds)) {
      measured = true;
      windowFrom = elapsed;
      const taken = clock.take();
      const result = sample(taken.samples, taken.stalls);
      callsInWindow = 0;
      trianglesInWindow = 0;
      framesInWindow = 0;
      const layers = layerSwitch.census();
      const census =
        drawn === undefined
          ? undefined
          : frameCensus(drawn, canvas.clientWidth / Math.max(1, canvas.clientHeight));
      const belt = decorationBeltOf(view);
      const decorations =
        belt === undefined
          ? undefined
          : {
              triangles: belt.triangles,
              rebuilds: belt.rebuilds,
              trees: belt.itemsDrawn(VILLAGE_TREE),
              dressing: belt.dressingDrawn,
              treeTriangles: VILLAGE_TREE_TRIANGLES,
            };
      const villageHouses = villageHouseStatsOf(view);
      const parkedCars = parkedCarStatsOf(view);
      const fieldLife = fieldLifeStatsOf(view);
      const groundCover = groundCoverStatsOf(view);
      const mapped = mappedBuildingStatsOf(view)?.stats;
      const delivery =
        config.delivery === undefined
          ? undefined
          : {
              parcels: deliveryDrawnOf(view, 'parcels').length,
              markers: deliveryDrawnOf(view, 'markers').length,
              obstacles: deliveryDrawnOf(view, 'obstacles').length,
            };
      const race =
        config.race === undefined || drawn === undefined ? undefined : raceDrawnOf(view, drawn);
      publish({
        result,
        layers,
        census,
        decorations,
        ...(villageHouses === undefined ? {} : { villageHouses }),
        ...(parkedCars === undefined ? {} : { parkedCars }),
        ...(fieldLife === undefined ? {} : { fieldLife }),
        ...(groundCover === undefined ? {} : { groundCover }),
        ...(mapped === undefined ? {} : { mapped }),
        ...(delivery === undefined ? {} : { delivery }),
        // #3281: and an ordinary ride's look, read back the same way — always,
        // so a clear load is the control a look's load is compared with.
        ...(config.weather === undefined &&
        config.look === undefined &&
        config.delivery !== undefined
          ? {}
          : { weather: deliveryWeatherOf(view) }),
        // A stylised race is the scenery-free frame's; the village's ceiling is
        // no part of it. #1971: a realistic race's frame is the village's.
        ...(drawn === undefined || (config.race !== undefined && config.world !== 'realistic')
          ? {}
          : { villageCeiling: villageDrawCallCeiling(drawn) }),
        ...(race === undefined || drawn === undefined
          ? {}
          : config.world === 'realistic'
            ? { race }
            : { race, raceCeiling: stylisedSceneDrawCallCeiling(drawn) }),
      });
      // #1559: for `adb logcat`, as the result is — AE2's row says what was in frame.
      if (census !== undefined) console.log(`OYL-REALISTIC-CENSUS ${JSON.stringify(census)}`);
      // #1638: for `adb logcat` too — AE5's rows say how many mapped buildings were drawn.
      if (mapped !== undefined) console.log(`OYL-REALISTIC-MAPPED ${JSON.stringify(mapped)}`);
      // #1972: a race run says so on this line too, and what its belt drew, so the
      // reading taken off `adb logcat` alone cannot be of a frame with no race in it.
      console.log(
        `OYL-REALISTIC ${JSON.stringify(race === undefined ? result : { ...result, race })}`,
      );
      // #616: a share read with something the switch could not place still on
      // is a share of an unknown thing, so a run that switched a layer off says so.
      if (config.layersOff.length > 0 && layers.unplaced.length > 0) {
        fail(
          `realistic: the layer switch could not place ${layers.unplaced.join(', ')}; ` +
            'a layer it leaves on is not a layer switched off',
        );
      }
    } else if (
      measured &&
      config.soakMinutes > 0 &&
      minute < config.soakMinutes &&
      elapsed >= windowFrom + (minute + 1) * 60
    ) {
      minute += 1;
      const taken = clock.take();
      const each = { ...sample(taken.samples, taken.stalls), minute };
      callsInWindow = 0;
      trianglesInWindow = 0;
      framesInWindow = 0;
      soak.push(each);
      publish({ soak: [...soak] });
      console.log(`OYL-REALISTIC-SOAK ${JSON.stringify(each)}`);
    } else if (measured && config.soakMinutes === 0) {
      clock.take();
    }
    if (controls !== undefined && now - shownAt > 1_000) {
      shownAt = now;
      // The clock's own rolling window, never the measurement window: that one
      // is emptied every frame once measured, which is the `NaN` the tablet
      // showed. @see readoutLine
      controls.line.textContent = readoutLine({
        world: drawnWorldOf(view),
        rung: worldRung(state).label,
        frameCap:
          worldRung(state).frameCap === DISPLAY_RATE ? 'display' : worldRung(state).frameCap,
        phase: measured ? 'measured' : elapsed < WARM_UP_SECONDS ? 'warming up' : 'sampling',
        clock,
        buffer: [gl?.drawingBufferWidth ?? 0, gl?.drawingBufferHeight ?? 0],
        notice,
        ...(config.race === undefined || drawn === undefined
          ? {}
          : { race: raceDrawnOf(view, drawn) }),
      });
    }
  };
  // #3282: the held frame at every realistic rung in turn, each drawn
  // `frames` times, and what the last draw of each submitted. The levers that
  // live on the realistic belts are applied again after each rung, as the
  // loop applies them after the ladder moves.
  window.__oylRealisticSurfaces = () => realisticSurfaceKeysOf(view);
  window.__oylRealisticRungs = (frames, photograph = false) => {
    const along = config.at;
    if (along === undefined) throw new Error('the rungs are measured on the held frame of ?at=');
    if (
      config.leversOff.length > 0 ||
      config.layersOff.length > 0 ||
      config.race !== undefined ||
      config.delivery !== undefined
    ) {
      throw new Error('the rungs are measured on a plain load: no lever, layer, race or round');
    }
    const applyRung = (at: WorldQualityState): void => {
      view.setQuality(drawnRung(at));
      foliageOrderedOf(view, foliageOrdered);
      firDepthPrepassOf(view, firPrepass);
      nearTreeFadeOf(view, nearTreeFade);
      groundBlendOf(view, 1, 1, 1, crag);
    };
    // Small unless the owner wants pictures. @see Window.__oylRealisticRungs
    if (!photograph) view.resize(RUNG_WALK_SIZE.width, RUNG_WALK_SIZE.height);
    const costs = REALISTIC_LADDER.map((rung, level): RungCost => {
      applyRung({ realistic: true, quality: { level: level as QualityLevel, pressure: 0 } });
      let calls = 0;
      let triangles = 0;
      const times = typeof frames === 'number' ? frames : (frames[level] ?? 0);
      for (let frame = 0; frame < times; frame += 1) {
        // The loop's frame at this rung's budget, as `GameView` builds it.
        view.render(
          rideFrame({
            profile,
            origin,
            distance: along,
            elapsed: 0,
            rung,
            // #4642: the ground cover on the rung that draws it, as the loop passes it.
            groundCover: rung.world === 'realistic' && rung.scenery.groundCover,
            ...(town === undefined ? {} : { town }),
          }),
        );
        calls = counter.takeCalls();
        triangles = counter.takeTriangles();
      }
      const cost = {
        rung: rung.label,
        world: drawnWorldOf(view),
        calls,
        triangles,
        surfaces: realisticSurfaceKeysOf(view),
        shadeShown: shadeWindowOf(view)?.schedule.shown !== undefined,
      };
      // Before the next rung draws over it.
      return photograph ? { ...cost, photo: canvas.toDataURL('image/png') } : cost;
    });
    applyRung(state);
    resize();
    return costs;
  };
  // #2453: the last frame drawn again, without one piece and with it, read
  // back between the two renders of this one call, so no other frame comes
  // between them. The frame's own round or race is taken off both.
  window.__oylRealisticSighting = (piece, aheadMetres, photograph = false) => {
    if (drawn === undefined || gl === null) throw new Error('no frame has been drawn yet');
    const bare: SceneFrame = { ...drawn, delivery: undefined, lapRace: undefined };
    const riderAlong = config.at ?? Number.NaN;
    if (!Number.isFinite(riderAlong)) throw new Error('a sighting needs the held frame of ?at=');
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    const read = (): Uint8Array => {
      const pixels = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };
    view.render(bare);
    const without = read();
    view.render(
      piece === 'marker'
        ? { ...bare, delivery: oneMarkerAhead(bare, riderAlong, aheadMetres) }
        : { ...bare, lapRace: onePickUpAhead(bare, riderAlong, aheadMetres) },
    );
    const seen = changedPixels(without, read(), width, height);
    // The frame with the piece, as a PNG, before the next frame draws over it.
    return photograph ? { ...seen, photo: canvas.toDataURL('image/png') } : seen;
  };
  // #4643: the last frame at this rung less the town in the distance, with it,
  // and less it again, read back between the renders of this one call.
  window.__oylRealisticSkylineSeen = () => {
    if (drawn === undefined || gl === null) throw new Error('no frame has been drawn yet');
    const frame = drawn;
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    const rung = drawnRung(state);
    const at = (skyline: boolean) => {
      view.setQuality({ ...rung, scenery: { ...rung.scenery, skyline } });
      // Twice: the structures' share follows the town's by a frame.
      view.render(frame);
      counter.takeCalls();
      counter.takeTriangles();
      view.render(frame);
      const pixels = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      const triangles = counter.takeTriangles();
      return { pixels, calls: counter.takeCalls(), triangles, town: skylineTrianglesOf(view) ?? 0 };
    };
    const without = at(false);
    const seen = at(true);
    const again = at(false);
    view.setQuality(drawnRung(state));
    return {
      triangles: seen.town,
      callsAdded: seen.calls - without.calls,
      trianglesAdded: seen.triangles - without.triangles,
      seen: changedPixels(without.pixels, seen.pixels, width, height),
      left: changedPixels(without.pixels, again.pixels, width, height),
    };
  };
  // #4642: the last frame without its ground cover, with it, and without it
  // again, read back between the renders of this one call.
  window.__oylRealisticCoverSeen = () => {
    if (drawn === undefined || gl === null) throw new Error('no frame has been drawn yet');
    const width = gl.drawingBufferWidth;
    const height = gl.drawingBufferHeight;
    const read = (): Uint8Array => {
      const pixels = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };
    const bare: SceneFrame = { ...drawn, groundCover: undefined };
    view.render(bare);
    const without = read();
    view.render(drawn);
    const seen = changedPixels(without, read(), width, height);
    view.render(bare);
    return { seen, left: changedPixels(without, read(), width, height) };
  };
  /**
   * #3281: frames drawn before the looks are read — over the two hand-overs,
   * `handOverFrames` (40) each and `tree-levels.ts` §`STANDING_FRAMES`, that
   * may bring a tree to its level.
   */
  const LOOKS_SETTLE_FRAMES = 100;
  // #3281: the last frame as an ordinary ride, in each look. Each is drawn
  // twice and the second counted: a look's first frame grades its sky.
  window.__oylRealisticLooks = (solved = false) => {
    if (drawn === undefined) throw new Error('no frame has been drawn yet');
    if (solved) realisticLookOf(view, false);
    const bare: SceneFrame = { ...drawn, delivery: undefined, lapRace: undefined };
    // Settled first: a tree moves between its levels a step a frame
    // (`tree-levels.ts` §`TreeHandOver`), so a frame drawn after others at
    // another place is not yet the one this place settles to.
    for (let settle = 0; settle < LOOKS_SETTLE_FRAMES; settle += 1) view.render(bare);
    const read = (look: RideLook) => {
      const frame: SceneFrame = { ...bare, weather: rideWeatherOf(look) };
      // #4682: a look that moves the sun is a window of shade to bake again
      // (`shade-window.ts` §`shadeBakeDue`), a piece a frame in a ride. Baked
      // whole on this uncounted frame, so the counted one is the look's own:
      // without it an overcast's counted frame held the cast's three calls.
      shadeBakedWhole(true);
      view.render(frame);
      shadeBakedWhole(false);
      counter.takeCalls();
      counter.takeTriangles();
      view.render(frame);
      const calls = counter.takeCalls();
      const triangles = counter.takeTriangles();
      return {
        calls,
        triangles,
        weather: deliveryWeatherOf(view),
      };
    };
    const looks = Object.fromEntries(RIDE_LOOKS.map((look) => [look, read(look)])) as Record<
      RideLook,
      ReturnType<typeof read>
    >;
    if (solved) realisticLookOf(view, lookWithLevers(config.leversOff));
    return looks;
  };
  // #2513: a real round on the page's town — the product's own pick, markers
  // and HUD words — its rider held before each house in turn, in route order,
  // each chunk drawn first at its start, as a ride's refill would be.
  // Every frame here is drawn and read between two of the loop's.
  if (town !== undefined && config.town === 'level') {
    const buildings = town.buildings;
    const houses = fixtureLevel.round.houses;
    window.__oylRealisticTraffic = (obstacles, photograph = false) => {
      const along = config.at;
      if (along === undefined) throw new Error('the traffic is measured on the held frame of ?at=');
      const frameWith = (
        pieces: number,
        roundTraffic: ReturnType<typeof trafficAhead>,
      ): SceneFrame => {
        const bare = rideFrame({
          profile,
          origin,
          distance: along,
          elapsed: 0,
          rung: worldRung(state),
          parkedCarsOff: true,
          roundTraffic,
          town,
        });
        return { ...bare, delivery: deliveryAhead(bare, along, pieces) };
      };
      // Settled once, as the looks are, the place being one: the trees' hand-over is a step a frame.
      const settled = frameWith(0, []);
      for (let settle = 0; settle < LOOKS_SETTLE_FRAMES; settle += 1) view.render(settled);
      const cost = (pieces: number, traffic: ReturnType<typeof trafficAhead>): TrafficCost => {
        const frame = frameWith(pieces, traffic);
        // Drawn twice, the second counted: the first rebuilds what the change of round asks for.
        view.render(frame);
        counter.takeCalls();
        counter.takeTriangles();
        view.render(frame);
        const drawn = {
          calls: counter.takeCalls(),
          triangles: counter.takeTriangles(),
          instances: deliveryDrawnOf(view, 'obstacles').length,
        };
        return photograph ? { ...drawn, photo: canvas.toDataURL('image/png') } : drawn;
      };
      return obstacles.map((pieces) => ({
        without: cost(pieces, []),
        with: cost(pieces, trafficAhead(along)),
        roster: DELIVERY_REALISTIC_OBSTACLE_TRIANGLES,
      }));
    };
    window.__oylRealisticRound = (leads) => {
      // The round's seed, fixed: `ride-round.ts` draws one at the press from
      // `crypto.getRandomValues`, and some seeds pick the fixture's houses on
      // one side only, which failed "houses on both sides" about one run in
      // three. Restored at once, so nothing else on the page draws from it.
      const draw = crypto.getRandomValues.bind(crypto);
      crypto.getRandomValues = <T extends ArrayBufferView | null>(array: T): T => {
        if (array instanceof Uint32Array) array[0] = ROUND_SEED;
        return array;
      };
      const ride = (() => {
        try {
          return startDeliveryRide({
            buildings,
            profile,
            origin,
            riderDistance: 0,
            lineOffset: 0,
            storage: undefined,
            level: {
              houses,
              hazardsPerKilometre: { static: 0, moving: 0 },
              lengthMetres: 1,
              id: 'fixture-level',
            },
          });
        } finally {
          crypto.getRandomValues = draw;
        }
      })();
      if (ride === undefined) throw new Error('the town gave the round no houses');
      const drawAt = (along: number, held: typeof ride): SceneFrame => {
        const frame = rideFrame({
          profile,
          origin,
          distance: along,
          elapsed: 0,
          rung: worldRung(state),
          town,
        });
        const withRound: SceneFrame = {
          ...frame,
          lapRace: undefined,
          delivery: deliveryInView({
            corridor: frame.corridor,
            targets: held.targets,
            round: held.round,
            throws: held.throws,
            obstacles: held.obstacles,
            obstacleState: held.obstacleState,
          }),
        };
        view.render(withRound);
        return withRound;
      };
      // The chunk's start is drawn once, on entering it, as a ride draws it: the
      // samples go in route order, so a second sample in the same chunk is
      // already selected for. Half the renders of drawing it before every sample,
      // which kept this one evaluate busy long enough on CI's SwiftShader to
      // starve the next case's context set-up (#2513's nightly shard 5).
      let chunkDrawn: number | undefined;
      const sightings = roundSamples(ride.targets, leads).map((sample): RoundSighting => {
        const target = ride.targets[sample.position];
        if (target === undefined) throw new Error('a sample names no house of the round');
        const held = rideHeldAt(ride, sample.position, sample.along);
        if (sample.chunkStart !== chunkDrawn) {
          drawAt(sample.chunkStart, held);
          chunkDrawn = sample.chunkStart;
        }
        drawAt(sample.along, held);
        const plan = planOfTarget(buildings, target);
        const centre = plan === -1 ? undefined : buildings.plans[plan]?.centroid;
        let nearest: { readonly x: number; readonly z: number } | undefined;
        let least = Number.POSITIVE_INFINITY;
        for (const marker of deliveryDrawnOf(view, 'markers')) {
          const away = Math.hypot(marker.x - target.x, marker.z - target.z);
          if (away < least) {
            least = away;
            nearest = marker;
          }
        }
        return {
          ...sample,
          hud: nextHouse(held),
          plan,
          houseDrawn: plan !== -1 && mappedBuildingsDrawnOf(view).includes(plan),
          houseSide:
            centre === undefined ? undefined : sideOfRoad(profile, origin, centre.x, centre.z),
          markerFromStep: nearest === undefined ? undefined : least,
          markerSide:
            nearest === undefined ? undefined : sideOfRoad(profile, origin, nearest.x, nearest.z),
        };
      });
      return { houses: ride.targets.length, sightings };
    };
  }
  const safeStep = guarded(step, fail);
  const tick = (now: number): void => {
    if (safeStep(now)) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** #2513: the seed `__oylRealisticRound`'s round is picked with: one that picks the fixture's houses either side. */
const ROUND_SEED = 1;

/** Puts an error where the procedure reads it, and on the screen. Never throws. */
function fail(message: string): void {
  errors.push(message);
  publish({ errors: [...errors] });
  console.log(`OYL-REALISTIC-ERROR ${message}`);
  const shown = document.createElement('p');
  shown.textContent = errors.join('\n');
  shown.style.cssText =
    'position:fixed;bottom:0;left:0;margin:0;z-index:2;color:#fff;background:#700;padding:12px;font:16px system-ui';
  document.body.append(shown);
}

// #478. `realistic.html`'s first script has been catching errors since before
// this module existed; from here on it hands them to `fail`, and what it caught
// meanwhile is reported now. Without that script — a page built from an old
// `realistic.html` — this module listens for itself, as it always did.
// @see takeOverReporting
takeOverReporting(early, fail, (type, listener) => addEventListener(type, listener), describe);
// One line for `adb logcat`, whatever else happens: whether the shell's bridge
// reached this page. It does (#480) — the tablet's `triggerEvent` error is the
// app's launch, not this page. @see apps/mobile/src/android/lifecycle-events.test.ts
console.log(
  `OYL-REALISTIC-LOAD ${JSON.stringify({ bridge: published.bridge ?? 'no early script' })}`,
);

run().catch((error: unknown) => {
  fail(describe(error));
});
