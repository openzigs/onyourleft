// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The page the game half of the browser gate drives.
 *
 * It imports the **real** adapter — `game/three-renderer.ts`, the one file that
 * names `three` — and feeds it a corridor built by the **real** `terrain.ts`
 * from a route profile built by the **real** `packages/domain`. Nothing here is
 * a stand-in, for the reason `harness.ts` gives about the map: everything this
 * page exercises is exactly what `game/port.ts` records the jsdom suite cannot
 * reach.
 *
 * jsdom implements no WebGL, so a `WebGLRenderer` cannot be constructed there at
 * all. Four things therefore go unchecked without this page:
 *
 * 1. **That the renderer constructs against a real GL context**, rather than
 *    merely satisfying our own types.
 * 2. **That the geometry `terrain.ts` produces is one a real GL implementation
 *    accepts** — a vertex buffer whose length disagrees with its index buffer is
 *    a type-correct object that a driver rejects.
 * 3. **That a frame actually draws.** `render` returning without throwing is not
 *    the same claim; the harness reads back the drawing buffer and reports what
 *    was written to it.
 * 4. **That the world `world.ts` derived reaches the screen** — #241. A
 *    `WorldStyle` added to `SceneFrame` that `three-renderer.ts` never reads
 *    passes every jsdom test and changes nothing a rider sees, which is #240's
 *    named defect shape for this epic. So the read-back is taken at four points
 *    rather than one: above the horizon, beside the road, on the road, and on
 *    the road again further away.
 * 5. **That the road's markings reach the screen, and cost one draw call** —
 *    #242, and the same defect shape one layer down. A colour attribute
 *    `terrain.ts` fills and `three-renderer.ts` never uploads passes every
 *    jsdom test too. So a fifth read-back finds the centre line against the
 *    carriageway beside it, and the driver's own draw calls are counted.
 *
 * 6. **That the scenery is on the screen at all, and costs one draw call per
 *    kind** — #244. An `InstancedMesh` built with `count = 0`, never added to
 *    the scene, or left with a zero-scale matrix passes every assertion in
 *    `three-renderer.test.ts` and draws nothing. So the harness renders **the
 *    same frame twice, once with `SceneFrame.scatter` and once with it
 *    emptied**, and reports where beside the road the two frames disagree —
 *    together with the driver's own draw-call count for each, which is what
 *    turns "one call per kind" from a review note into a measurement.
 *
 * ⚠️ **It publishes measurements and asserts nothing.** Every claim is in
 * `game.browser.spec.ts`, and every claim there is now *relative* — one pixel
 * against another, or a pixel against the `WorldStyle` this page publishes.
 * This harness used to export a `drewPixels` boolean instead, computed as
 * "the centre pixel is not black". It was true of a frame that drew nothing
 * the moment #241 gave the scene a non-black sky, and the road and every
 * marker could be removed from the scene with all 19 browser tests green. A
 * read-back compared against a fixed colour decays the moment somebody changes
 * that colour, and nothing says it has.
 *
 * ⚠️ What it does **not** prove is that the scene *looks right*. There is no
 * reference image, and #19 forbids deriving one from another product. That limit
 * is stated in `game/port.ts` and in the pull request rather than papered over.
 */

import {
  altitudeMetres,
  createItemRace,
  elevationAt,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  metres,
  metresPerSecond,
  raceCourse,
  routeProfile,
  seconds,
  type Hazard,
  type RouteProfile,
  type RoutePoint,
} from '@onyourleft/domain';
import type { KitColour } from '@onyourleft/store';

import {
  CAMERA_ABOVE_METRES,
  CAMERA_BEHIND_METRES,
  CAMERA_TARGET_AHEAD_METRES,
  NEAR_PLANE_METRES,
  cameraRig,
  verticalHalfTangent,
  type RigPoint,
} from '../src/game/camera';
import { CONTACT_SHADOW_DARKNESS } from '../src/game/contact-shadow';
import {
  BICYCLE_LENGTH_METRES,
  BICYCLE_REAR_CONTACT_METRES,
  BREATH_SECONDS,
  emptyRiderJoints,
  RIDER_BICYCLE_PARTS,
  riderJoints,
  WHEELBASE_METRES,
} from '../src/game/bicycle';
import { hitLook, lapRaceInView, laneLateral } from '../src/game/lap-race/in-view';
import type { CameraPose, GameView, RiderMarker, SceneFrame } from '../src/game/port';
import { snowLyingAt } from '../src/game/snow-patches';
import { groundColourIn, SNOW_BAND_METRES, type WorldStyle } from '../src/game/world';

import {
  chaseRider,
  drawnRiderDistance,
  placedCyclists,
  placedRiders,
  sceneFrame as builtSceneFrame,
  type SceneInput,
} from '../src/game/scene';
import { drawnCamera } from '../src/game/chase-camera-testing';
import {
  behind,
  FADE_PROBE_BEHIND_METRES,
  riderFadeProbe,
  type RiderFadeReading,
} from './rider-fade-probe';
import { retainedFrame } from '../src/game/frame-testing';
import {
  EDGE_LINE_WIDTH_METRES,
  ROAD_COLOUR,
  ROAD_WIDTH_METRES,
  VIEW_AHEAD_METRES,
  corridorOrigin,
  drawnRoadFrame,
  roadCorridor,
  type CorridorOrigin,
} from '../src/game/terrain';
import { distanceToDrawnRoad, nearestOnDrawnRoad } from '../src/game/road-grid';
import {
  NO_PEOPLE,
  PEOPLE_NEAR_MAX,
  PERSON_HALF_WIDTH_METRES,
  type Person,
} from '../src/game/people';
import { CLEAR_METRES, cyclistsInReach, townAt } from '../src/game/scenery-cyclists';
import { NO_URBAN_CLASS } from '../src/game/urban-class';
import { pavementSides } from '../src/game/footways';
import type { WorldCorridor } from '../src/game/world-data/corridor';
import {
  QUALITY_LADDER,
  qualitySettings,
  REALISTIC_LADDER,
  RIDER_SHADOW_MAP_RUNG,
  type EdgeSmoothing,
  type QualitySettings,
} from '../src/game/quality';
import {
  circuitRoute,
  hairpinRoute,
  hillRoute,
  lakeValleyRoute,
  northRoute,
  plannerRoute,
  sBendRoute,
  steadyClimb,
  valleyRoute,
  windingRoute,
} from '../src/game/route-fixtures-testing';
import { GRADIENT_TINT_FULL_SCALE_PERCENT } from '../src/game/terrain';
import {
  PLOT_METRES,
  onSettlementGround,
  settlementFootprintsAt,
  siteAt,
  siteSpacing,
  STRUCTURE_FOOTPRINTS,
  structuresAt,
  villagePlots,
} from '../src/game/settlements';
import {
  KERB_HEIGHT_METRES,
  KERB_LATERAL_METRES,
  PAVEMENT_WIDTH_METRES,
  type FurnitureKind,
} from '../src/game/streets';
import { waterways } from '../src/game/waterways';
import {
  coverChunk,
  coverChunkAt,
  coverList,
  type CoverGround,
  type GroundCoverInView,
} from '../src/game/ground-cover';
import { landClassMask, NO_LAND_CLASS } from '../src/game/land-class';
import { TRIM_PAINTS } from '../src/game/building-paint';
import {
  COMMERCIAL_WINDOW_IN_BAY,
  facadePartAt,
  OVERHANG_SHADOW,
  PAIR_MIN_BAY_METRES,
  REVEAL_DEPTH_METRES,
  REVEAL_GRAZE,
  SASH,
  SASH_TOP_SHARE,
  SHOP_FRONT,
  shopFrontPartAt,
  trimPartAt,
  WINDOW_IN_BAY,
  WINDOW_SILL_METRES,
} from '../src/game/facade';
import {
  CORNICE,
  FACADE_OFFSET,
  FACADE_SHOPFRONT,
  FOOTPRINT_MAX_VERTICES,
  FOOTPRINT_VERTEX_FLOATS,
  footprintPlans,
  mappedTown,
  STOREY_METRES,
  STYLE_COMMERCIAL,
  STYLE_CORNICE,
  STYLE_EAVES,
  STYLE_OFFSET,
  STYLE_SASH,
  type FootprintPlan,
} from '../src/game/footprint-buildings';
import {
  besideRoad,
  buildingBeside,
  denseTownFixture,
  kerbsideFixture,
  landBeside,
  MIXED_TOWN_EDGE_RUNG,
  mixedTownFixture,
  rectangleBeside,
} from '../src/game/footprint-fixtures-testing';
import { mappedBuildingsOf, type MappedBuildings } from '../src/game/mapped-buildings';
import {
  HORIZON_RADIUS_METRES,
  HORIZON_SEGMENTS,
  horizonTop,
  terrainCorridor,
  VERGE_DROP_METRES,
} from '../src/game/landform';
import {
  directionalFogColour,
  ridgeLift,
  skylineCrestFloor,
  valleyHazeFactor,
  type LinearColour,
} from '../src/game/realistic-light';
import {
  agxToneMapped,
  CLEAR_DAY_LIGHT,
  GRASS_TONE_FADE_METRES,
  SNOW_GRAIN_FADE_METRES,
  tarmacColour,
  TARMAC_TONE_FADE_METRES,
  VERGE_BREAKUP_FADE_METRES,
} from '../src/game/realistic-look';
import type { ParkedCar } from '../src/game/parked-cars';
import type { MovingCar } from '../src/game/moving-car-frame';
import type { FootwayPiece } from '../src/game/footway-surfaces';
import type { Embankment } from '../src/game/overpasses';
import type { DressingPiece } from '../src/game/course-dressing';
import type { ParkPiece } from '../src/game/park-dressing';
import type { SignalPost } from '../src/game/traffic-lights';
import { srgbByteToLinear } from '../src/game/scenery-palette';
import { buildingPlan, glassPanesOf, onFace, OPENING_RECESS_METRES } from '../src/game/buildings';
import {
  bicycleTreadOf,
  lapRaceDrawnOf,
  riderFadeOf,
  riderKitOf,
  compressedRealisticLoaders,
  drawnWorldOf,
  bridgesWearStoneOf,
  loadRealisticWorld,
  realisticTextureFormat,
  realisticTextureReport,
  uploadRealisticTexturesOf,
  loadSceneryModels,
  setStylisedFolds,
  airOf,
  atmosphereOf,
  type AirReading,
  horizonColoursOf,
  horizonFromSkyOf,
  drawOrderOf,
  firDepthPrepassOf,
  nearTreeFadeOf,
  foliageOrderedOf,
  sceneMaterialsOf,
  skyBackdropProbe,
  skyDrawnLastOf,
  type SkyBackdropReading,
  type DrawnPiece,
  sceneryDrawnOf,
  slopedSceneryOf,
  realisticVegetationPlacesOf,
  realisticShouldersOf,
  realisticRidersShownOf,
  realisticSilhouetteOf,
  riderSilhouetteDarknessOf,
  riderSilhouettesOf,
  setBuildingOpenings,
  setRealisticTints,
  setRealisticMaterialsMerged,
  setTreeLevels,
  threeGameRenderer,
  waterSkyOf,
  filterWaterRipplesOf,
  groundBlobsOf,
  terrainPositionsOf,
  nearFieldOf,
  nearFieldShapes,
  showGroundBlobsOf,
  roadWearOf,
  groundBlendOf,
  realisticSurfaceKeysOf,
  realisticSurfacesOf,
  shadeBakedWhole,
  shadeWindowOf,
  storedPlanOf,
  readsStoredWith,
  realisticSurfaceUniformsOf,
  impostorsLitOf,
  foliageStillOf,
  gantriesShownOf,
  gantryCountsOf,
  loadGameWordmark,
  logoBoardsOf,
  logosShownOf,
  furnitureCountsOf,
  furnitureShownOf,
  parkedCarStatsOf,
  doorPathsDrawnOf,
  doorPathsShownOf,
  pavementsShownOf,
  pavementTrianglesOf,
  peopleBodyFragmentsOf,
  peopleDrawnOf,
  peopleShownOf,
  sceneryCyclistsDrawnOf,
  MappedBuildingBelt,
  mappedBuildingsShownOf,
  mappedBuildingStatsOf,
  setMappedBuildingsMerged,
  setMappedFacadeShown,
  programsOf,
  sideRoadMeshOf,
  sideRoadsShownOf,
  wordmarkOrientationOf,
  type WordmarkOrientation,
  type DepthPrepassMode,
  type RealisticSurfaces,
  waterFresnelOf,
  waterReflectsOf,
  remoteRiderControlOf,
  windowRevealsOf,
  windowRoomsOf,
  lotRealismOf,
  overhangShadowsOf,
  weatheringOf,
  facadeTrimsOf,
} from '../src/game/three-renderer';
import {
  facadeTrimsWithLevers,
  overhangShadowsWithLevers,
  parseConfig,
  weatheringWithLevers,
  windowRevealsWithLevers,
  windowRoomsWithLevers,
  lotRealismWithLevers,
} from './realistic/config';
import { MAXIMUM_DRAWN_SET } from '../src/net/interest';
import { nameTags } from '../src/game/name-tags';
import { bannerPlace, standPoint } from '../src/game/gantry';
import { billboardsAt } from '../src/game/billboards';
import {
  BILLBOARD_BOARD_BOTTOM_METRES,
  billboardLogoPlace,
  carriesTheLogo,
  gateLogoPlace,
  LOGO_BOARD_DEPTH_METRES,
  LOGO_BOARD_HEIGHT_METRES,
  LOGO_BOARD_WIDTH_METRES,
  type LogoPlace,
} from '../src/game/logo-board';
import gameWordmarkPngUrl from '../src/game/brand/game-wordmark.png?url';
import { FINISH_WORD } from '../src/game/gantry-wording';
import { PATCH_CELL_METRES, patchInCell, WHEEL_TRACK_OFFSETS_METRES } from '../src/game/road-wear';
import {
  GROUND_BLOB_LIFT_METRES,
  groundBlobAlpha,
  groundUnder,
  roadClipFade,
} from '../src/game/ground-blob';
import { CROWN_MIDDLE_SHARE, SHADE_PIECES } from '../src/game/shade-window';
import {
  encodeStoredBlock,
  LIGHT_BLOCK_SQUARES,
  LIGHT_FLOOR_SIDE,
  LIGHT_FLOOR_STEP_METRES,
  LIGHT_PLANE_NAMES,
  LIGHT_PLANES,
  LIGHT_SQUARE_METRES,
  StoredBlock,
  type StoredBlockEntry,
  type StoredIndex,
  type StoredPlaneName,
  type StoredSquare,
} from '../src/game/light-file';
import { PLANT_MARK } from '../src/game/light-witness';
import type { StoredShare } from '../src/game/stored-light';
import { contactOcclusion } from '../src/game/rider-light';
import { silhouetteCoverage, silhouetteThrow } from '../src/game/rider-silhouette';
import {
  clearOfTheCamera,
  mappedBuildingCut,
  nearPyramid,
  peopleClearOfTheCamera,
  sceneryReach,
  type NearPyramid,
} from '../src/game/near-field';
import { urbanClassMap } from '../src/game/urban-class';
import {
  REALISTIC_SURFACES,
  realisticUrl,
  realisticWorldNotice,
} from '../src/game/realistic-assets';
import {
  FOLIAGE_TINT,
  instanceTint,
  MASONRY_TINT,
  NO_TINT,
  type InstanceTint,
  type TintBound,
} from '../src/game/instance-tint';
import {
  HARD_SWAP_TREE_LEVELS,
  MAPPED_BUILDING_TRIANGLES,
  REALISTIC_REMOTE_RIDERS,
  REALISTIC_STRUCTURE_ITEMS,
  REALISTIC_TREE_LEVELS,
} from '../src/game/realistic-budget';
import type { TreeLevels } from '../src/game/tree-levels';
import type { NearTreeFade } from '../src/game/near-tree-fade';
import {
  COUNTED_DRAWS,
  indicesInMultiDraw,
  trianglesInDraw,
  trianglesInMultiDraw,
  watchMultiDraws,
} from './realistic/draws';
import {
  ASPHALT_MEAN,
  FRESNEL_CONTROL,
  FRESNEL_REFERENCE,
  WATER_BAND_ROWS,
} from './realistic-surfaces-fixture';
import {
  scatterSeed,
  STRUCTURE_KINDS,
  SCENERY_KINDS,
  SCATTER_VARIANT_SLOTS,
  type BuildingSetting,
  type ScatterItem,
  type SceneryKind,
} from '../src/game/scatter';
import { SCENERY_MODELS, stylisedShapeNameOf } from '../src/game/scenery-models';
import { writeStylisedTint } from '../src/game/stylised-shapes';
import { atStartLine } from '../src/game/simulation';
import {
  CAMERA_CONSTRAINTS,
  platformMediaDevices,
  videoLuminanceSampler,
  type MediaStreamLike,
} from '../src/camera/browser-camera';
import { observePair, PRESENCE_PAIR_GAP_MILLISECONDS } from '../src/camera/presence';

/**
 * A frame this page may hold while it builds others — #469.
 *
 * Since #469 the ground's and the water's arrays are LENT by the build that
 * made them and written over by the next (`landform.ts` §`TerrainMesh.lease`).
 * The ride loop draws each frame as soon as it is built; this page does not —
 * it compares a climb with a descent and lap one with lap three, and draws a
 * frame again after a sweep of a hundred others. Every frame this page HOLDS
 * is therefore a {@link retainedFrame}, a copy that owns its arrays, which is
 * the one difference from what `GameView` draws — and every frame it TIMES is
 * not, since #473: {@link lentSceneFrame}. The renderer refuses a lent
 * frame that has been written over, so a builder here that skipped the copy
 * would throw rather than draw the wrong ground.
 */
function sceneFrame(input: Parameters<typeof builtSceneFrame>[0]): SceneFrame {
  return retainedFrame(builtSceneFrame(input));
}

/**
 * `frame`'s camera aimed as the chase camera was before #1994: from behind the
 * rider at `distance` (on the centreline), straight on along the road there.
 *
 * #1994's camera looks at the road up the ROUTE, so in a bend it is turned
 * toward the bend and the rider is off the middle of the frame. A probe that
 * holds the camera still to read something ELSE in a bend — the line's offset
 * ({@link lineProbe}), which way a bend turns on the screen ({@link
 * bendProbe}) — uses this one, so its reading is of what it measures and not
 * of where #1994 points the camera.
 */
function straightOnCamera(frame: SceneFrame, distance: number): CameraPose {
  const rider = chaseRider(frame.corridor, distance, 0);
  return {
    ...frame.camera,
    x: rider.x,
    z: rider.z,
    headingX: rider.tangent.headingX,
    headingZ: rider.tangent.headingZ,
    targetAheadMetres: CAMERA_TARGET_AHEAD_METRES,
  };
}

/** How a frame is built: {@link sceneFrame}'s copy, or {@link lentSceneFrame}. */
type FrameBuild = (input: Parameters<typeof builtSceneFrame>[0]) => SceneFrame;

/**
 * A frame built exactly as `GameView` builds one — LENT, drawn at once and
 * never held — #473.
 *
 * ⚠️ **Every TIMED frame on this page is one of these, and until #473 none
 * was.** {@link sceneFrame}'s copy is about 55 KB a frame that the product
 * never makes, and every frame-time figure this page published — the shading
 * cost, the shadow-map cost, the realistic world's frame time — carried it.
 * {@link timeFrames} is the one place a frame is built and drawn in the same
 * breath, so it is the one place a lent frame is safe here, and it is also
 * what puts the product's lending path back in front of a real browser: the
 * renderer refuses a lent frame that has been written over, so a sweep here
 * that held one would throw rather than draw the wrong ground.
 */
const lentSceneFrame: FrameBuild = builtSceneFrame;

/** What {@link gradientProbe} publishes — #458. */
interface GradientMeasurement {
  /**
   * #425: two sky pixels, straight ahead 25° and 8° above the horizon — and
   * the same two with the route's haze set to its sky, which is the flat sky
   * this replaced.
   */
  readonly skyHigh: Pixel;
  readonly skyLow: Pixel;
  readonly flatSkyHigh: Pixel;
  readonly flatSkyLow: Pixel;
  /**
   * #425: how much the road varies across a patch of carriageway, with the
   * surface detail on and off — the standard deviation of luminance, in
   * levels — and how many pixels of the frame the ground's detail changes.
   */
  readonly roadSpreadDetailed: number;
  readonly roadSpreadPlain: number;
  readonly groundChangedByDetail: number;
  /**
   * #468's review, B3: pixels that differ between the same place on a loop
   * seen on lap one and on lap three, with the surface detail on — and the
   * same comparison with the patchwork's lap wrap defeated, which is the field
   * colours as #468's first head drew them.
   */
  readonly lapChanged: number;
  readonly lapChangedUnwrapped: number;
  /** Pixels the hills on the horizon cover, against the same ridge sunk below it. */
  readonly horizonPixels: number;
  /** Pixels a block BELOW the rider's road level changes, 40 m up a 10 % climb. */
  readonly climbBuried: number;
  /** The same block lifted clear of that hillside: that it is drawn at all. */
  readonly climbLifted: number;
  /** Pixels a block below the rider's road level changes, 40 m down a 10 % descent. */
  readonly descentBelow: number;
  /** The climb's buried block again, over the flat quad's geometry. */
  readonly flatClimbBuried: number;
  /** The descent's block again, over the flat quad's geometry. */
  readonly flatDescentBelow: number;
  /** Vertices and indices the landform uploads, and the indices each rung draws. */
  readonly terrainVertices: number;
  readonly terrainIndices: number;
  readonly terrainIndicesByRung: readonly number[];
}

/** What {@link waterProbe} publishes — #459. */
interface WaterMeasurement {
  /** How many streams and lakes the valley route has. */
  readonly crossings: number;
  /** A pixel on the stream beside the bridge, with the water drawn and without. */
  readonly beside: Pixel;
  readonly besideDry: Pixel;
  /** A pixel on the bridge's deck, with the water drawn and without. */
  readonly deck: Pixel;
  readonly deckDry: Pixel;
  /** The same deck pixel with the ROAD taken out: what is under the deck. */
  readonly underDeck: Pixel;
  /** Draw calls on the valley frame, and on the same frame with no water or bridge. */
  readonly drawCalls: number;
  readonly drawCallsDry: number;
  /** Milliseconds a frame of the valley, water shaded and flat. */
  readonly shadedMs: number;
  readonly flatMs: number;
  /** Frames that drew something in the timing that had fewest of them. */
  readonly timedFrames: number;
  /**
   * #501: how much the water's pixels differ from the pixel above them — the
   * mean squared difference in luminance, 0–255 — with the ripple band-limit
   * on, and off as the control; and how many pixel pairs that was over.
   * @see rippleBanding
   */
  readonly rippleBanding: number;
  readonly rippleBandingUnfiltered: number;
  readonly ripplePairs: number;
}

/** What {@link settlementProbe} publishes — #460. */
interface SettlementMeasurement {
  /** How many structures the village frame carries, and of how many kinds. */
  readonly structures: number;
  readonly kinds: number;
  /** Pixels the structures change, against the same frame without them. */
  readonly pixels: number;
  /** Draw calls with the structures, and without. */
  readonly drawCalls: number;
  readonly drawCallsBare: number;
  /** Milliseconds a frame, with the structures and without. */
  readonly withMs: number;
  readonly withoutMs: number;
  /** Frames that drew something in the timing that had fewest of them. */
  readonly timedFrames: number;
  /** #1535: the village's pavement, in the stylised world. @see pavementProbe */
  readonly pavement: PavementMeasurement;
  /**
   * #4774: on a frame of a made-up hill (`route-fixtures-testing.ts`
   * §`hillRoute` at 1 250 m, its fields' ground falling as steeply as 29 %),
   * the walls, hedges and fences the frame holds on a slope, and how many
   * the stylised view drew sheared along it — the line in `render` that hands
   * the belts the frame's slopes, which jsdom cannot reach because it has no
   * view without a GL context. The realistic world's is the nightly run's
   * (`RealisticMeasurement.slopedDrawnRealistic`).
   */
  readonly slopedOnTheHill: number;
  readonly slopedDrawn: number;
}

/** What {@link shadowMapProbe} publishes. */
type ShadowMapMeasurement = NonNullable<Window['__oylGameHarness']>['shadowMap'];

/**
 * The closest pass of scenery to the camera on a ride, as the renderer drew
 * it — #545. @see nearFieldProbe
 */
export interface NearFieldMeasurement {
  /** Route distance of the frame the probe chose, in metres. */
  readonly distance: number;
  /** How far the nearest dropped item's pivot is from the eye in plan, in metres. */
  readonly pivotMetres: number;
  /** What the renderer's cull dropped in that frame, by kind. */
  readonly cut: readonly string[];
  /** Pixels that differ between the near plane where it ships and one half as far, cull on. */
  readonly shippedPixels: number;
  /** The same with the cull off — the control. */
  readonly controlPixels: number;
  /** The shipped frame drawn twice and compared: what "differs" means with nothing changed. */
  readonly noisePixels: number;
  /** Which world the probe's view drew — the realistic one, or the measure is of the wrong world. */
  readonly world: string;
}

/** One read-back pixel, as four bytes. */
type Pixel = readonly [number, number, number, number];

/** The box the rider's own pixels fill, as fractions of the frame from the top left. */
/**
 * The rider at a hairpin's apex, as the renderer drew them — #499. @see lineProbe
 */
export interface LineMeasurement {
  /** Pixels the rider changed. Zero means there was nothing to measure. */
  readonly pixels: number;
  /** Where the rider's pixels are centred, as a fraction of the frame's width. */
  readonly centre: number;
  /**
   * How far the top third of the rider's pixels is centred from the bottom
   * third, as a fraction of the frame's width: nought for an upright rider,
   * and toward the inside of the bend for one leaning into it.
   */
  readonly topShift: number;
}

/**
 * Which way a bend turns ON THE SCREEN — #583. @see bendProbe
 */
export interface BendMeasurement {
  /** Road pixels in the frame. Zero means there was nothing to measure. */
  readonly pixels: number;
  /** The centre of the road across its NEAR quarter of rows, as a fraction of the width. */
  readonly nearCentre: number;
  /** The centre of the road across its FAR quarter of rows, as a fraction of the width. */
  readonly farCentre: number;
}

export interface RiderExtent {
  /** The canvas's width over its height. */
  readonly aspect: number;
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  /** How many pixels the rider changed. Zero means there was nothing to measure. */
  readonly pixels: number;
}

declare global {
  interface Window {
    __oylGameHarness?: {
      readonly created: boolean;
      readonly hasContext: boolean;
      readonly framesDrawn: number;
      readonly quadCount: number;
      readonly vertexCount: number;
      /** How many triangle indices the road's index list holds. */
      readonly indexCount: number;
      /** The highest vertex any of those indices names. */
      readonly highestIndex: number;
      /**
       * How many draw calls the **first** frame of the whole scene issued —
       * #242's fifth criterion, measured rather than reviewed.
       *
       * The road is meant to be **one** of them however many lanes and marks
       * it carries, so the total is the ground, the road, the two markers this
       * harness puts on the route, and — since #244 — one call per scatter
       * kind that frame has beside it. A road split into three meshes reads as
       * three more than it should.
       *
       * ⚠️ **`drawCallsWithoutScatter` is what #242's own test asserts on**,
       * because it is measured on a frame with the scenery deliberately
       * removed. This one is the unprepared frame, and `game.browser.spec.ts`
       * checks it against `4 + scatterKindCount` — a harness field no spec
       * reads is a measurement nobody is making, which is what #268's review
       * found here.
       */
      readonly drawCallsPerFrame: number;
      readonly markerKinds: readonly string[];
      /**
       * The world `world.ts` derived for the harness route.
       *
       * Published so the spec can state what it expects on the screen as a
       * claim **relative to the derived numbers** rather than against a
       * hard-coded colour. #241 is itself the change that showed why: the
       * background stopped being black, and every assertion written as
       * "this pixel is not the clear colour" quietly stopped meaning anything.
       */
      readonly world: WorldStyle;
      /** Well above the horizon: the sky, which nothing fogs. */
      readonly skyPixel: Pixel;
      /**
       * #4772: a realistic sky's first frame through the product's own
       * backdrop, against three's own background, and the same with three's
       * record of its cube kept from it. The plain load's. @see skyBackdropProbe
       */
      readonly skyBackdrop: SkyBackdropReading;
      /** Low and far to the side: ground, outside the 7 m road. */
      readonly groundPixel: Pixel;
      /** Dead centre, which the chase camera puts on the road ahead. */
      readonly roadPixel: Pixel;
      /**
       * The same road, further up the frame and so further away.
       *
       * ⚠️ **This is the only thing that can see `WorldStyle.fogDensity` and
       * `WorldStyle.horizonColour`.** Both are read by `#updateWorld` and
       * neither changes any single pixel's *identity* — they change how far a
       * surface has converged toward the horizon by the time you see it. One
       * road pixel tells you nothing; two at different depths tell you the
       * whole of it. Setting `#fog.density = 0` in the renderer left all 19
       * browser tests green before this existed.
       */
      readonly roadFarPixel: Pixel;
      /**
       * How far down the frame the near and the far road probes were taken, as
       * fractions from the top — #424. Published so the spec can hold them to
       * the order they must be in: a far probe that is not ABOVE the near one
       * is not further up the road, whatever colour it read.
       */
      readonly roadProbeRows: readonly [number, number];
      /**
       * The rider as the renderer actually drew them, read back off the drawing
       * buffer — #424's first criterion. @see riderExtent
       */
      readonly riderFrame: { readonly landscape: RiderExtent; readonly portrait: RiderExtent };
      /** #4638: each edge smoothing's frame against the unsmoothed one. @see smoothedFrames */
      readonly edgeSmoothing: readonly SmoothedFrame[];
      /**
       * #783: a remote rider's name, and where the renderer drew that rider,
       * at the same two shapes. @see nameTagProbe
       */
      readonly nameTag: {
        readonly landscape: NameTagMeasurement;
        readonly portrait: NameTagMeasurement;
      };
      /**
       * The rider at the apex of a 20 m hairpin on the line, and — the control —
       * the same rider on the centreline, upright (#499). @see lineProbe
       */
      readonly line: {
        readonly on: LineMeasurement;
        readonly onUpright: LineMeasurement;
        readonly off: LineMeasurement;
        /**
         * The rider on a STRAIGHT, on the line and — the control — on the
         * centreline, through the centreline's camera — #546. @see lineProbe
         */
        readonly straightOn: LineMeasurement;
        readonly straightOff: LineMeasurement;
      };
      /**
       * A bend that turns RIGHT on the map, and — the control — the same bend
       * mirrored east for west, which is exactly how a build before #583 drew
       * the right-hand one. @see bendProbe
       */
      readonly bend: { readonly right: BendMeasurement; readonly mirrored: BendMeasurement };
      /**
       * GPU buffers and textures three had created after the first frame, and
       * after {@link FRAMES}. Equal means nothing new was allocated per frame.
       */
      readonly resourcesAfterFirstFrame: number;
      readonly resourcesAfterAllFrames: number;
      /**
       * The same count again, after the whole sweep has been driven a **second**
       * time over exactly the same frames.
       *
       * ⚠️ **This exists because the pair above it stopped meaning what it
       * said, and #244 is what made that visible.** three creates a GPU buffer
       * the first time it *draws* an object, and the scenery belt has six
       * meshes that are drawn only when the route puts that kind of thing
       * beside the road. A kind that first appears two hundred metres in
       * allocates its five buffers two hundred metres in — once, for the life
       * of the view, bounded by six kinds. That is not a per-frame allocation
       * and #240's NFR-3 is not about it, but it does make
       * `resourcesAfterAllFrames === resourcesAfterFirstFrame` false.
       *
       * Driving the identical sweep again and finding **no further allocation
       * at all** is the statement that was actually wanted, and it is strictly
       * stronger: it covers every kind the route has, every corridor length it
       * produces and every scenery count it reaches, rather than whatever
       * happened to be on screen at frame one.
       */
      readonly resourcesAfterSecondSweep: number;
      /**
       * The brightest disagreement between the road's centre column and the
       * carriageway beside it, found in the band the road fills — #242.
       *
       * ⚠️ **A pixel on the centre line and a pixel on the road beside it, which
       * is #242's browser-gate criterion in its own words.** It is *found*
       * rather than assumed, and both halves of that are deliberate: a mark is
       * periodic, so a fixed row lands in a gap as often as on paint; and a
       * 0.15 m line is a couple of pixels wide at this distance, so a fixed
       * column is one camera tweak away from missing it. A road with no centre
       * line makes every row in the band identical across its width, so the
       * best difference is zero and the spec's assertion goes red — which is
       * the only outcome that matters here.
       */
      readonly centreLinePixel: Pixel;
      /** Its pair: the same row, a little way across the carriageway. */
      readonly roadBesidePixel: Pixel;
      /** Where in the frame the pair was found, as a fraction of its height. */
      readonly centreLineRowFraction: number;
      /**
       * {@link roadPixel} again, on a **later frame** where the route descends.
       *
       * ⚠️ **This is the only probe that can see a buffer that was written and
       * never re-uploaded**, which is this program's dominant defect shape —
       * *a write that reports success while the read cannot see it* — arriving
       * in a vertex buffer. three uploads an attribute the first time it binds
       * it and thereafter only when `needsUpdate` says to, so dropping that one
       * line leaves the GPU holding frame one forever. Every other read-back
       * here is taken from a re-render of frame one and would agree with it
       * perfectly.
       *
       * The harness route climbs for its first half and descends for its
       * second, and #242 tints the surface by signed gradient — so a rider
       * moved onto the descent is the same road, the same camera and a
       * different colour.
       */
      readonly roadOnDescentPixel: Pixel;
      /**
       * How many items and how many distinct kinds the scatter frame carried.
       *
       * Published so the spec can state #244's first criterion as a *ratio*:
       * many items, at most one draw call each kind. A frame that happened to
       * carry six items would make the draw-call claim vacuous, so the spec
       * checks this first.
       */
      readonly scatterItemCount: number;
      readonly scatterKindCount: number;
      /** Draw calls for one frame carrying {@link scatterItemCount} items. */
      readonly drawCallsWithScatter: number;
      /** Draw calls for the identical frame with `scatter` emptied. */
      readonly drawCallsWithoutScatter: number;
      /**
       * #783: the same scenery-free frame with a full room in it —
       * {@link remoteRidersInRoom} remote riders beside the rider and the
       * pacer — and the draw calls it cost, which must be the frame's own.
       */
      readonly roomDrawCalls: number;
      /** The same, with #783's control on: every remote rider a mesh of its own. */
      readonly roomDrawCallsEachOwnMesh: number;
      /** How many remote markers that frame carried — so the room was really there. */
      readonly remoteRidersInRoom: number;
      /**
       * #1903: the same scenery-free frame carrying a lap race — the rider
       * and seven bots, five of the eight hit, every pick-up point of a
       * three-lap race and ten puddles — and the draw calls it cost, held to
       * `realistic-budget.ts` §`LAP_RACE_SCENE_DRAW_CALLS`.
       */
      readonly lapRaceDrawCalls: number;
      /** How many racers that frame carried, and what the view's belt drew: the controls. */
      readonly lapRaceRacers: number;
      readonly lapRaceDrawn: Readonly<Record<'pickUps' | 'hazards' | 'hits', number>>;
      /**
       * How many pixels beside the road changed when the scenery was added.
       *
       * ⚠️ **The only thing in the repository that can say the scenery is
       * drawn.** Everything else about the belt — six meshes, the counts, the
       * matrices, the cull — is asserted in jsdom against objects that need no
       * GL context, and all of it passes for a belt that was never added to a
       * scene. #240's named defect shape for this epic, one layer further down
       * than the two above it.
       */
      readonly sceneryPixelsChanged: number;
      /** The most-changed pixel of those, with and without the scenery. */
      readonly sceneryPixelWith: Pixel;
      readonly sceneryPixelWithout: Pixel;
      /** Where it was found, as fractions of the frame's width and height. */
      readonly sceneryColumnFraction: number;
      readonly sceneryRowFraction: number;
      /**
       * How many pixels the rider's own marker occupies, lit and flat — #286.
       *
       * Found by rendering the same frame with the rider's marker and without
       * it and taking the pixels that changed, so it is the marker's silhouette
       * and nothing else: no road, no scenery, no fog gradient. Published so
       * the spec can check the two spreads below are taken over a real object
       * rather than over three stray pixels.
       */
      readonly litMarkerPixels: number;
      readonly flatMarkerPixels: number;
      /**
       * The range of brightness **across the rider's own marker** — #286's
       * first criterion, in the only place it can actually be observed.
       *
       * ⚠️ **This is the whole of what says the world has a light direction.**
       * A sphere lit from one side has a bright face and a dark one; the same
       * sphere unlit is one flat colour from edge to edge, because nothing in
       * the scene varies over 1.8 m at 8 m from the camera — the fog takes
       * 0.1 % over that depth. So a large spread is shading and a spread of
       * nothing is the unlit world #241 shipped.
       *
       * It is measured at the **target** rung and at the **floor** rung of
       * `QUALITY_LADDER`, which is what makes #245's answer checkable: the
       * floor rung is supposed to put the flat world back, and a rung that
       * changed nothing would report the same spread twice.
       */
      readonly litMarkerSpread: number;
      readonly flatMarkerSpread: number;
      /** The brightest and darkest of the lit marker's own pixels. */
      readonly litMarkerBrightest: Pixel;
      readonly litMarkerDarkest: Pixel;
      /**
       * How many of the rider's pixels change when the cranks turn — #349.
       *
       * ⚠️ **The one measurement that says the pedalling reaches the screen.**
       * A crank angle carried on the frame and read by nobody, or read once and
       * never re-read, passes every assertion in `bicycle.test.ts` and every
       * assertion in `three-renderer.test.ts` — it is #240's named defect shape
       * for this epic, and it has caught this repository five times. So the
       * same frame is drawn at two crank angles a quarter turn apart and the
       * pixels that differ are counted.
       *
       * {@link crankStillPixels} is its control, and without it this number
       * means nothing: it is the same comparison between two frames drawn at
       * the **same** angle, which must be zero. A renderer that redrew the
       * rider slightly differently every frame — or a read-back that returned
       * noise — would otherwise look exactly like a turning crankset.
       */
      readonly crankTurnPixels: number;
      readonly crankStillPixels: number;
      /** How many pixels the bicycle itself occupies — #349. @see crankTurnPixels */
      readonly riderPixels: number;
      /**
       * How many pixels differ between the same rider, in the same place, at
       * the same crank angle, arrived at two ways — #366–#368's review.
       *
       * **It must be zero**, and it is the one number here that goes non-zero
       * for a defect no other probe on this page can see. One of the two reads
       * moves the rider there without its crank angle changing; the other
       * arrives at an angle that then changes back, so no pose cache can serve
       * it. A renderer holding its leg matrices in world space and caching them
       * on the crank angle alone draws the first with its legs
       * {@link RIDER_MOVE_METRES} behind, which is every frame of every ride
       * with no cadence sensor on it.
       *
       * {@link riderMovePixels} is its control: the rider genuinely moved, so a
       * zero above is a renderer that followed rather than a probe that varied
       * nothing.
       */
      readonly riderLeftBehindPixels: number;
      readonly riderMovePixels: number;
      /**
       * The relative cost of the shading, in milliseconds a frame — #286.
       *
       * ⚠️ **Same scene, same route, same drawing-buffer size; the only
       * difference is the material.** The floor rung also halves the render
       * scale, so timing rung 0 against rung 4 would be measuring two things
       * at once — these two sweeps run at rung 0's own settings with
       * `shading` overridden, which is the *"before and after"* the owner's
       * decision on #286 asks for and is the only frame-cost claim this
       * repository can make today.
       *
       * ⚠️ **What it is not.** It is a headless Chromium on whatever hardware
       * the run happens to be on — a software rasteriser in CI. ADR 0008 D-2's
       * gate is about the **device floor** and #247 is outstanding, so nothing
       * here says a mid-range phone can afford it. That is stated in the pull
       * request and in `QualitySettings.shading` rather than papered over.
       *
       * Each is the mean over {@link shadedFrames} frames, taken twice and
       * averaged, with the GPU flushed before the clock is read.
       */
      readonly litFrameMs: number;
      readonly flatFrameMs: number;
      /** How many frames each of those two means was taken over. */
      readonly shadedFrames: number;
      /**
       * How far apart two measurements of the **same** shading came out.
       *
       * ⚠️ **Without this the pair above is uninterpretable**, and #286 exists
       * partly because this epic keeps producing performance numbers nobody
       * can act on. The lit and the flat means are each taken
       * {@link SHADING_ROUNDS} times; this is the widest range within either
       * group. A lit-minus-flat difference smaller than it is a difference
       * this measurement cannot see, which is a finding rather than a failure.
       */
      readonly frameMsNoise: number;
      /**
       * Draw calls for one frame, lit and flat.
       *
       * Shading is a *fragment* cost and must not be a draw-call cost: the
       * lit and the unlit material are mounted on the same meshes, so the two
       * numbers are equal and a swap that split a mesh would show up here.
       */
      readonly litDrawCalls: number;
      readonly flatDrawCalls: number;
      /**
       * #976: the lit materials a drawn mesh wears on the whole harness
       * frame — at the start line, so with the gate, its wordmark board,
       * scenery, riders and terrain — once at each shading, by three's own
       * type. What says `ThreeGameView`'s own `#applyShading` reaches every
       * belt: each belt's swap is tested in jsdom, and the view that calls
       * them cannot be built there. @see LIT_MATERIAL_TYPES
       */
      readonly litShadedMaterials: readonly string[];
      readonly flatShadedMaterials: readonly string[];
      /**
       * How many vertex indices the **scenery** submitted for one frame of each
       * kind, with #341's models loaded — the whole point of the change, read
       * off the driver rather than off a geometry the harness built itself.
       *
       * ⚠️ **Its partner below is what makes it evidence.** A number on its own
       * says nothing: a world of primitives submits indices too. So the same
       * frame is measured twice — once with the models and once with them
       * cleared, which is the only control available for "did the committed
       * `.glb` files actually parse in a real engine" — and the five kinds
       * ADR 0022 D-3 gives a model must draw **more** than they did, while
       * `post`, which it deliberately leaves alone, must draw exactly the same.
       */
      readonly sceneryIndicesModelled: Readonly<Record<string, number>>;
      /** The same measurement with the models cleared. @see sceneryIndicesModelled */
      readonly sceneryIndicesPlain: Readonly<Record<string, number>>;
      /** How many items of each kind that frame held, so neither is vacuous. */
      readonly sceneryInstances: Readonly<Record<string, number>>;
      /**
       * WebGL textures created across a whole sweep — #366's fourth criterion.
       *
       * ⚠️ **Since #966 ONE is the assertion — the gates' wordmark, the
       * stylised world's one allowed texture — and {@link stylisedTextures}
       * says which texture it was.** Until then zero was. The
       * buildings' colour comes out of a 512 × 512 atlas that is fetched,
       * sampled once at load and thrown away, and every step of that is
       * invisible from outside: a renderer that kept the `Texture` and bound it
       * would draw an identical frame, at an identical draw-call count, with an
       * identical vertex buffer. `gl.createTexture` is what it could not avoid.
       */
      readonly texturesCreated: number;
      /**
       * Textures three creates for itself, before anything of ours is drawn.
       *
       * ⚠️ **What makes {@link texturesCreated} more than a zero that was
       * always going to be zero.** That figure is a difference, and a counter
       * that had been patched onto the wrong prototype — or a `body` that never
       * ran — would report a difference of nothing just as loudly. This is the
       * same counter over the same run, and it is four: three allocates a 1 × 1
       * for each of the 2D, array, 3D and cube samplers its default uniforms
       * declare, whether or not this program has an image anywhere.
       */
      readonly texturesBaseline: number;
      /** #966: the one texture the stylised world uploads, and its control. @see stylisedTextureProbe */
      readonly stylisedTextures: StylisedTextureMeasurement;
      /** #966: the wordmark on the gate and a billboard, read back, stylised. @see logoProbe */
      readonly logos: LogoMeasurement;
      /**
       * A broadleaf tree's own pixels, split by which channel leads — #366.
       *
       * ⚠️ **The red-dominant count is the whole of the first criterion.** One
       * flat colour a kind was the world before #366 and the colour was
       * `0x3f6b33`, a green: every pixel of every tree was green-dominant and
       * no arrangement of lighting could make one red. `woodBark` is
       * (0.886, 0.514, 0.341), which is red-dominant, so a trunk drawn from the
       * model's own values cannot be missed and a trunk drawn from ours cannot
       * be mistaken for one.
       */
      readonly treeRedPixels: number;
      readonly treeGreenPixels: number;
      /**
       * A building's own pixels, likewise — #366's second criterion.
       *
       * The atlas gives it a green roof (66, 172, 124) and slate walls
       * (95, 100, 124), so both a green-dominant and a blue-dominant pixel
       * exist. The flat colour it had before #366 is `0xa8968a`, which is
       * red-dominant, so **neither** does.
       */
      readonly buildingGreenPixels: number;
      readonly buildingBluePixels: number;
      /**
       * Scenery draw calls at each `sceneryVariants` rung — #367.
       *
       * Measured on {@link variantFrame}, which carries an item in every
       * variant slot of every kind, so this is the belt's real width rather
       * than whatever one stretch of the harness route happened to place.
       *
       * ⚠️ **The three entries are `sceneryVariants` of 3, 2 and 1 — variant
       * counts, not rung numbers**, and this line said *"rungs 3, 2 and 1"*
       * until #485. It never was a rung index: `sceneryCallsAcrossRungs`
       * overrides that one figure on rung 0's settings and sweeps the three
       * values the ladder uses, so no rung is entered at all. Since #482 the
       * ladder is five rungs and rung 3's own count is 1, which is what made
       * the old wording read as a statement that is simply false.
       */
      readonly sceneryCallsByVariants: readonly number[];
      /**
       * What each of a kind's shapes costs in vertex indices — #367.
       *
       * ⚠️ **Two entries that are equal mean two variants drawing the same
       * geometry**, which is what a table whose second file failed to load
       * produces — and it is indistinguishable from a working belt in every
       * other measurement here, including the draw-call counts above.
       */
      readonly variantIndices: Readonly<Record<string, readonly number[]>>;
      /**
       * #3287: a building by its setting, two shrubs by their tints, and what
       * the folded shapes cost a frame — with the models alone as the control.
       */
      readonly stylisedFolds: StylisedFoldMeasurement & {
        readonly control: StylisedFoldMeasurement;
      };
      /**
       * The mean colour of each rider's own silhouette — #368.
       *
       * ⚠️ **Each drawn alone at the same place**, so the only thing that can
       * differ between the three is the tint. #93's third criterion is that a
       * rider tells them apart at a glance, and with the shape no longer doing
       * it this is the measurement that says the colour still can.
       */
      readonly riderMeanColour: Readonly<Record<string, Pixel>>;
      /** How many pixels each rider covers, drawn alone. @see riderMeanColour */
      readonly riderSilhouettePixels: Readonly<Record<string, number>>;
      /**
       * The rider's silhouette drawn where `alone` put it before #455 — at the
       * camera pose's height, 0.4 m under the tarmac 8 m up a 5 % road. The
       * CONTROL for {@link riderSilhouettePixels}: the placement fix is what
       * made the probe see the whole bicycle, and this says by how much.
       */
      readonly riderBuriedPixels: number;
      /**
       * #458 — does the ground beside the road show the gradient? A probe
       * object is drawn beside a 10 % climb and a 10 % descent, and the pixels
       * it changes are counted. @see gradientProbe
       */
      readonly gradient: GradientMeasurement;
      /**
       * #459 — the stream under the bridge, and the deck above it. @see waterProbe
       */
      readonly water: WaterMeasurement;
      /** #460 — a village and its fields, drawn and timed. @see settlementProbe */
      readonly settlement: SettlementMeasurement;
      /** #545 — the closest pass of scenery to the camera, drawn. @see nearFieldProbe */
      readonly nearField: NearFieldMeasurement;
      /** #1835 — the closest pass of a mapped wall, drawn. @see nearFieldStreetProbe */
      readonly nearFieldWall: StreetNearFieldMeasurement;
      /** #1835 — the closest pass of a person, drawn. @see nearFieldStreetProbe */
      readonly nearFieldPerson: StreetNearFieldMeasurement;
      /**
       * Pixels the bot's own cranks move over half a development — #368.
       *
       * ⚠️ **From its odometer, not from a cadence it does not have.** The two
       * frames differ only in how far up the road the bot is said to be, which
       * is the one input `bicycle.ts` §`simulatedCrankAngle` takes.
       */
      readonly botCrankPixels: number;
      /**
       * Pixels each rider's contact shadow darkens, drawn alone — #426.
       *
       * The same rider at the same place on the same frame, once with
       * `riderShadows: 'none'` and once with the `'contact'` every rung of the
       * ladder draws: the pixels that differ are the blob and nothing else.
       * ⚠️ **The ghost's is the decision, not a failure**: it casts none
       * (`contact-shadow.ts` §`CASTS_CONTACT_SHADOW`), so its entry is 0.
       */
      readonly contactShadowPixels: Readonly<Record<string, number>>;
      /**
       * The mean luminance of those pixels with the shadow and without — #426.
       * A blob that reached the buffer and made the road LIGHTER, or one that
       * only moved a colour sideways, is not a shadow.
       */
      readonly contactShadowLuminance: Readonly<Record<string, readonly [number, number]>>;
      /**
       * The control for {@link contactShadowPixels}: the same shadowless frame
       * drawn twice and compared. Anything but 0 means the difference above is
       * a renderer that is never still rather than a shadow.
       */
      readonly contactShadowNoise: number;
      /**
       * The riders' shadow MAP, measured — #426's second half, and published
       * rather than asserted. Only when the page is loaded with
       * `?shadow-map`: the spec's other cases share one load of this page
       * without it (#456), and a measurement nobody asserts on should not cost
       * that load its frames.
       */
      readonly shadowMap: {
        readonly measured: boolean;
        /** Mean ms a frame on the full rung — contact shadows. */
        readonly contactFrameMs: number;
        /** Mean ms a frame on `RIDER_SHADOW_MAP_RUNG`. */
        readonly mapFrameMs: number;
        /** Frames that drew something in the round, of either rung, that had fewest of them. */
        readonly timedFrames: number;
        /** The widest spread between two rounds of the same rung. */
        readonly noiseMs: number;
        /** Draw calls on one frame of each — the shadow pass is extra calls. */
        readonly contactDrawCalls: number;
        readonly mapDrawCalls: number;
        /** Pixels the map shadow darkens under the rider alone, against `'none'`. */
        readonly shadowPixels: number;
        /** Pixels that differ, map against `'none'`, with the rider made the ghost — #547. */
        readonly ghostShadowPixels: number;
      };
      /**
       * What a presence check costs with the renderer running — #390.
       * Measured only under `?shadow-map`, the load that already times rungs.
       * @see presenceCostProbe
       */
      readonly presenceCost: PresenceCostMeasurement;
      /**
       * The first frames of a ride on the shadow map rung, with and without
       * `prepare` — #547. Measured only under `?shadow-map`. @see rideStartProbe
       */
      readonly rideStart: RideStartMeasurement;
      /** The realistic world — ADR 0026. Measured only by `?realistic`. @see realisticProbe */
      readonly realistic: RealisticMeasurement;
      /** #617's trees. Measured only by `?realistic&trees` (#644). @see treeLevelRun */
      readonly trees: TreeLevelMeasurement;
      readonly errors: readonly string[];
    };
  }
}

/** How many frames the harness drives. #241's own criterion asks for 100. */
const FRAMES = 100;

/** A kilometre of climbing road, generated — as everything here is — from numbers. */
function harnessRoute(): ReturnType<typeof routeProfile> {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 100; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(index <= 50 ? index * 0.5 : (100 - index) * 0.5),
    });
  }
  return routeProfile(points);
}

/**
 * Where on {@link harnessRoute} the rider is for the last frame, in metres.
 *
 * The route crests at 500 m, so 800 is squarely on the descent — and far
 * enough past the crest that the profile's 100 m gradient window has settled.
 */
const ON_THE_DESCENT_METRES = 800;

const NOWHERE: Pixel = [0, 0, 0, 0];

/** What the harness reports for the rider before it has measured one. */
const NO_RIDER: RiderExtent = { aspect: 0, top: 0, bottom: 0, left: 0, right: 0, pixels: 0 };

/** Two kilometres of dead-level road. @see riderExtent */
function levelRoute(): ReturnType<typeof routeProfile> {
  const points: RoutePoint[] = [];
  for (let index = 0; index <= 200; index += 1) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + (index * 10) / 111_320),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(0),
    });
  }
  return routeProfile(points);
}

/**
 * How much of the frame the rider fills, **measured on pixels the real
 * renderer drew** — #424's first criterion.
 *
 * *"The rider's bicycle occupies a stated minimum share of frame height at
 * 16 : 9, measured in the browser gate — a number, so 'prominent' cannot drift
 * back to 'speck'."* `camera.ts` §`riderFrameBox` is that number as arithmetic,
 * and arithmetic can agree with itself over a renderer that draws the rider
 * somewhere else: a `fov` never applied, a marker scaled, a camera placed by
 * some other rule. So the same frame is rendered twice — once with the rider
 * and nothing else that moves, once with no rider at all — and the box of the
 * pixels that differ is the rider.
 *
 * On a LEVEL road, because `riderFrameBox` is stated for one: on the harness's
 * own 5 % hill the rider stands plumb on a tilted road and their feet are half
 * a point lower in the frame.
 *
 * On a canvas of its own, for {@link sceneryIndicesByKind}'s reason. ⚠️ And
 * at TWO shapes. 16 : 9 is the criterion. 10 : 16 is the control for #423's
 * lens: a renderer that never applied `verticalFieldOfViewDegrees` would draw
 * an upright frame on the 70° reference lens, where the rider fills 23 % of
 * the height rather than the 16 % the 90° stop gives — and the 16 : 9
 * measurement, where both lenses are the same lens, could not tell.
 */
function riderExtent(width: number, height: number): RiderExtent {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  // ⚠️ With the riders' shadows OFF since #426: this measures the RIDER's share
  // of the frame, and a blob on the road beside the wheels is not the rider.
  const view = threeGameRenderer.create(canvas, NO_RIDER_SHADOWS);
  view.resize(width, height);
  const profile = levelRoute();
  const start = atStartLine(profile);
  const frame = sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(1_000) } },
  });
  const riderOnly: SceneFrame = {
    ...frame,
    scatter: [],
    markers: frame.markers.filter((marker) => marker.kind === 'rider'),
  };
  const nobody: SceneFrame = { ...frame, scatter: [], markers: [] };
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  if (gl === null || riderOnly.markers.length !== 1) {
    view.destroy();
    return { ...NO_RIDER, aspect: width / height };
  }
  // Twice each, and only the second read: the first draw of a geometry uploads
  // it, and an upload can cost the frame it happens on.
  view.render(riderOnly);
  view.render(riderOnly);
  const present = readRegion(gl, 0, 0, width, height);
  view.render(nobody);
  view.render(nobody);
  const absent = readRegion(gl, 0, 0, width, height);
  view.destroy();

  let pixels = 0;
  let lowRow = height;
  let highRow = -1;
  let lowColumn = width;
  let highColumn = -1;
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      const at = (row * width + column) * 4;
      if (
        present[at] === absent[at] &&
        present[at + 1] === absent[at + 1] &&
        present[at + 2] === absent[at + 2]
      ) {
        continue;
      }
      pixels += 1;
      lowRow = Math.min(lowRow, row);
      highRow = Math.max(highRow, row);
      lowColumn = Math.min(lowColumn, column);
      highColumn = Math.max(highColumn, column);
    }
  }
  if (pixels === 0) {
    return { ...NO_RIDER, aspect: width / height };
  }
  // `readPixels` rows run from the BOTTOM, so the highest row is the top.
  return {
    aspect: width / height,
    top: 1 - (highRow + 1) / height,
    bottom: 1 - lowRow / height,
    left: lowColumn / width,
    right: (highColumn + 1) / width,
    pixels,
  };
}

/** One edge smoothing's frame against the same frame drawn straight to the canvas — #4638. */
export interface SmoothedFrame {
  readonly mode: EdgeSmoothing;
  /** The pixels read: the whole frame. */
  readonly pixels: number;
  /** How many differ from the unsmoothed frame's in red, green or blue. */
  readonly changed: number;
  /** The mean of red, green and blue over the frame: the unsmoothed frame's, then this one's. */
  readonly meanLevel: readonly [number, number];
  /** The largest difference in one channel of one pixel in the frame's top tenth, which is sky. */
  readonly skyDifference: number;
  /**
   * The largest difference between the two frames' mean levels in any one of
   * {@link SMOOTHED_BANDS} bands across the frame. A smoothing moves a level
   * along an edge and hands it to the pixel beside it, so a band keeps its
   * own; a frame toned or fogged another way does not.
   */
  readonly bandDifference: number;
}

/** How many bands {@link SmoothedFrame.bandDifference} cuts a frame into, sky to near road. */
const SMOOTHED_BANDS = 12;

/**
 * **A frame drawn through a smoothing's target is the canvas's own picture,
 * with its edges smoothed** — #4638, in a real context.
 *
 * `three-renderer.ts` §`EdgeSmoother` draws the world into a render target
 * and then one pass to the canvas, and three treats a target differently from
 * the canvas three ways (no tone mapping, a linear colour space, fog and every
 * other unlit colour converted). Its target is marked the way three marks a
 * WebXR layer's so that none of the three applies, and that mark is three's
 * INTERNAL contract: a three upgrade that stops honouring it leaves every
 * jsdom test green over a frame of another brightness. So the same frame is
 * drawn straight to the canvas and through each smoothing, and what moved is
 * counted: a smoothing changes the pixels along an edge and no others.
 *
 * With the rider and nothing else that moves, as {@link riderExtent}: the
 * rider, the road's edges and the horizon are the edges, and the sky over
 * them is the flat field no smoothing has a reason to touch.
 */
function smoothedFrames(width: number, height: number): readonly SmoothedFrame[] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const view = threeGameRenderer.create(canvas, NO_RIDER_SHADOWS);
  view.resize(width, height);
  const profile = levelRoute();
  const start = atStartLine(profile);
  const whole = sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(1_000) } },
  });
  const frame: SceneFrame = { ...whole, scatter: [] };
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  if (gl === null) {
    view.destroy();
    return [];
  }
  const measured = smoothingsAgainstPlain(view, gl, frame, NO_RIDER_SHADOWS, width, height);
  view.destroy();
  return measured;
}

/**
 * `frame` drawn on `rung` straight to the canvas and through each smoothing,
 * and what moved. The view is left on `rung` with no smoothing. The realistic
 * load calls it with its own view, because only that world is toned (AgX) and
 * fogged from #703's table, and only that world is smoothed on a rider's
 * device (`quality.ts` §`smoothedRung`).
 */
function smoothingsAgainstPlain(
  view: ReturnType<typeof threeGameRenderer.create>,
  gl: WebGLRenderingContext | WebGL2RenderingContext,
  frame: SceneFrame,
  rung: QualitySettings,
  width: number,
  height: number,
): readonly SmoothedFrame[] {
  // Twice each, and only the second read. @see riderExtent
  const drawn = (mode: EdgeSmoothing): Uint8Array => {
    view.setQuality({ ...rung, edgeSmoothing: mode });
    view.render(frame);
    view.render(frame);
    return readRegion(gl, 0, 0, width, height);
  };
  const plain = drawn('none');
  const level = (pixels: Uint8Array): number => {
    let sum = 0;
    for (let at = 0; at < pixels.length; at += 4) {
      sum += (pixels[at] as number) + (pixels[at + 1] as number) + (pixels[at + 2] as number);
    }
    return sum / ((pixels.length / 4) * 3);
  };
  const bands = (pixels: Uint8Array): number[] =>
    Array.from({ length: SMOOTHED_BANDS }, (_, band) =>
      level(
        pixels.subarray(
          Math.floor((height * band) / SMOOTHED_BANDS) * width * 4,
          Math.floor((height * (band + 1)) / SMOOTHED_BANDS) * width * 4,
        ),
      ),
    );
  const plainBands = bands(plain);
  // `readPixels` rows run from the BOTTOM, so the top tenth is the last rows.
  const skyFrom = Math.floor(height * 0.9) * width * 4;
  const measured = (['fxaa', 'msaa'] as const).map((mode): SmoothedFrame => {
    const smoothed = drawn(mode);
    let changed = 0;
    let skyDifference = 0;
    for (let at = 0; at < smoothed.length; at += 4) {
      let most = 0;
      for (let channel = 0; channel < 3; channel += 1) {
        most = Math.max(
          most,
          Math.abs((smoothed[at + channel] as number) - (plain[at + channel] as number)),
        );
      }
      if (most > 0) changed += 1;
      if (at >= skyFrom) skyDifference = Math.max(skyDifference, most);
    }
    return {
      mode,
      pixels: width * height,
      changed,
      meanLevel: [level(plain), level(smoothed)],
      skyDifference,
      bandDifference: Math.max(
        ...bands(smoothed).map((each, band) => Math.abs(each - (plainBands[band] as number))),
      ),
    };
  });
  view.setQuality(rung);
  return measured;
}

/**
 * #783: where a remote rider's name was put, and where the renderer drew that
 * rider. @see nameTagProbe
 */
export interface NameTagMeasurement {
  /** The name's anchor, the bottom middle of it, as `name-tags.ts` gave it; absent if it named nobody. */
  readonly tag: { readonly left: number; readonly top: number } | undefined;
  /** The pixels the remote rider changed, as {@link riderExtent} measures the rider's. */
  readonly drawn: RiderExtent;
}

/** What the harness reports for a name before it has measured one. */
const NO_NAME_TAG: NameTagMeasurement = { tag: undefined, drawn: NO_RIDER };

/**
 * One named remote rider 8 m up the road and 1.5 m to the side of the line,
 * drawn by the REAL renderer through the frame's own camera, and the name
 * `name-tags.ts` §`nameTags` hangs over them — #783. The name is DOM laid over
 * the world, so nothing but this can say that it lands over the rider the
 * renderer actually drew: `camera.ts` §`projectToFrame` restates the
 * renderer's camera without `three`, and a restatement can be wrong (a
 * mirrored axis, a fixed lens) and agree with itself in every jsdom test.
 *
 * Off to the side on purpose, so the spec's control — the same name mirrored
 * across the middle of the frame — has somewhere else to land. The rider
 * alone is isolated as {@link riderExtent} isolates it: the same frame with
 * and without them, and the pixels that differ.
 */
function nameTagProbe(width: number, height: number): NameTagMeasurement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const view = threeGameRenderer.create(canvas, NO_RIDER_SHADOWS);
  view.resize(width, height);
  const profile = levelRoute();
  const start = atStartLine(profile);
  const frame = sceneFrame({
    profile,
    origin: corridorOrigin(profile),
    state: { ...start, ride: { ...start.ride, distance: metres(1_000) } },
    remoteRiders: [{ riderId: 1, distanceMetres: 1_008, speedMetresPerSecond: 0, label: 'Bea Ng' }],
  });
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  const placed = frame.markers.find((marker) => marker.kind === 'remote');
  if (gl === null || placed === undefined) {
    view.destroy();
    return NO_NAME_TAG;
  }
  // 1.5 m across the road toward its normal, the rider's right.
  const remote: RiderMarker = {
    ...placed,
    x: placed.x - placed.headingZ * 1.5,
    z: placed.z + placed.headingX * 1.5,
  };
  // The rider's own marker stays in the frame `nameTags` reads — it ranks by
  // distance from them — and out of the frames drawn, so the pixels that
  // change are the remote rider's alone.
  const named: SceneFrame = {
    ...frame,
    scatter: [],
    markers: [...frame.markers.filter((marker) => marker.kind === 'rider'), remote],
  };
  const [tag] = nameTags(named, { width, height });
  const remoteOnly: SceneFrame = { ...frame, scatter: [], markers: [remote] };
  const nobody: SceneFrame = { ...frame, scatter: [], markers: [] };
  view.render(remoteOnly);
  view.render(remoteOnly);
  const present = readRegion(gl, 0, 0, width, height);
  view.render(nobody);
  view.render(nobody);
  const absent = readRegion(gl, 0, 0, width, height);
  view.destroy();
  let pixels = 0;
  let lowRow = height;
  let highRow = -1;
  let lowColumn = width;
  let highColumn = -1;
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      const at = (row * width + column) * 4;
      if (
        present[at] === absent[at] &&
        present[at + 1] === absent[at + 1] &&
        present[at + 2] === absent[at + 2]
      ) {
        continue;
      }
      pixels += 1;
      lowRow = Math.min(lowRow, row);
      highRow = Math.max(highRow, row);
      lowColumn = Math.min(lowColumn, column);
      highColumn = Math.max(highColumn, column);
    }
  }
  const drawn: RiderExtent =
    pixels === 0
      ? { ...NO_RIDER, aspect: width / height }
      : {
          aspect: width / height,
          // `readPixels` rows run from the BOTTOM, so the highest row is the top.
          top: 1 - (highRow + 1) / height,
          bottom: 1 - lowRow / height,
          left: lowColumn / width,
          right: (highColumn + 1) / width,
          pixels,
        };
  return { tag: tag === undefined ? undefined : { left: tag.left, top: tag.top }, drawn };
}

/** What the harness reports for the line before it has measured one. */
const NO_LINE: LineMeasurement = { pixels: 0, centre: 0, topShift: 0 };

/**
 * The rider at the apex of a 20 m hairpin, **read back off the drawing
 * buffer** — #499's browser criterion: measurably off-centre, and measurably
 * rolled, with the same rider on the centreline and upright as the control.
 *
 * ⚠️ **Both are drawn through the CENTRELINE's camera.** The product's camera
 * follows the rider across the road (`scene.ts` §`cameraPose`), so through its
 * own camera a rider on the line is in the middle of the frame exactly as one
 * on the centreline is — which is the point of following them, and would make
 * "off-centre" unmeasurable. Holding the camera still is what turns the line
 * into pixels.
 *
 * The rider alone is isolated as `riderExtent` isolates it — the same frame
 * with and without them, and the pixels that differ — at 9 m/s, which at this
 * bend's apex is about 20° of lean.
 *
 * ⚠️ **The roll is measured against the SAME rider at the same place, drawn
 * upright — `onUpright` — and not against the centreline rider.** Seen 2.9 m
 * off to one side the bicycle is side-on to the camera by a third of a right
 * angle, so its wheels and its forward-leaning torso already put the top of
 * the silhouette off its bottom by an amount that has nothing to do with lean.
 * The first version of this compared against the centreline and read a 20°
 * lean as a shift of 0.4 % of the frame — smaller than the geometry it was
 * confounded with.
 */
function lineProbe(
  width: number,
  height: number,
): {
  readonly on: LineMeasurement;
  readonly onUpright: LineMeasurement;
  readonly off: LineMeasurement;
  readonly straightOn: LineMeasurement;
  readonly straightOff: LineMeasurement;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const view = threeGameRenderer.create(canvas, NO_RIDER_SHADOWS);
  view.resize(width, height);
  const profile = hairpinRoute(20);
  const apex = 400 + (Math.PI * 20) / 2;
  const start = atStartLine(profile);
  const state = {
    ...start,
    ride: { speed: metresPerSecond(9), distance: metres(apex) },
  };
  const origin = corridorOrigin(profile);
  const onTheLine = sceneFrame({ profile, origin, state });
  const onTheCentre = sceneFrame({ profile, origin, state, centreline: true });
  // #1994: aimed straight on, as it was. Through the product's camera, which
  // now looks at the road round the bend, the CENTRELINE rider read 14.4 % of
  // the width off the middle on #1994's pull request — the control below
  // would be reading the camera, not the line. @see straightOnCamera
  const still = straightOnCamera(onTheCentre, apex);
  const riderOnly = (frame: SceneFrame): SceneFrame => ({
    ...frame,
    camera: still,
    scatter: [],
    markers: frame.markers.filter((marker) => marker.kind === 'rider'),
  });
  const nobody: SceneFrame = { ...onTheCentre, camera: still, scatter: [], markers: [] };
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  if (gl === null) {
    view.destroy();
    return {
      on: NO_LINE,
      onUpright: NO_LINE,
      off: NO_LINE,
      straightOn: NO_LINE,
      straightOff: NO_LINE,
    };
  }
  const drawn = (frame: SceneFrame): Uint8Array => {
    // Twice, and only the second read: `riderExtent` says why.
    view.render(frame);
    view.render(frame);
    return readRegion(gl, 0, 0, width, height);
  };
  let absent = drawn(nobody);
  const measured = (present: Uint8Array): LineMeasurement => {
    let pixels = 0;
    let columns = 0;
    const rows: { readonly row: number; readonly column: number }[] = [];
    for (let row = 0; row < height; row += 1) {
      for (let column = 0; column < width; column += 1) {
        const at = (row * width + column) * 4;
        if (
          present[at] === absent[at] &&
          present[at + 1] === absent[at + 1] &&
          present[at + 2] === absent[at + 2]
        ) {
          continue;
        }
        pixels += 1;
        columns += column;
        rows.push({ row, column });
      }
    }
    if (pixels === 0) {
      return NO_LINE;
    }
    let low = height;
    let high = -1;
    for (const each of rows) {
      low = Math.min(low, each.row);
      high = Math.max(high, each.row);
    }
    const third = (high - low + 1) / 3;
    const centreOf = (from: number, to: number): number => {
      let sum = 0;
      let count = 0;
      for (const each of rows) {
        if (each.row >= from && each.row < to) {
          sum += each.column;
          count += 1;
        }
      }
      return count === 0 ? 0 : sum / count;
    };
    // `readPixels` rows run from the BOTTOM, so the highest rows are the top.
    const top = centreOf(high + 1 - third, high + 1);
    const bottom = centreOf(low, low + third);
    return { pixels, centre: (columns / pixels + 0.5) / width, topShift: (top - bottom) / width };
  };
  const leaning = riderOnly(onTheLine);
  const on = measured(drawn(leaning));
  const onUpright = measured(
    drawn({ ...leaning, markers: leaning.markers.map((marker) => ({ ...marker, lean: 0 })) }),
  );
  const off = measured(drawn(riderOnly(onTheCentre)));

  // #546: on a straight, where #499's line put the rider on the dashed centre
  // line and the owner's ruling puts them on the right. Through the
  // centreline's camera again, so the road's middle is the frame's middle and
  // "right of it" is a side of the SCREEN — which is what `racing-line.ts`
  // §`ROAD_SIDE` claims and cannot show by itself. The control is the same
  // rider on the centreline, where #499 drew every straight.
  const straight = northRoute(1_000, () => 0);
  const straightState = {
    ...atStartLine(straight),
    ride: { speed: metresPerSecond(9), distance: metres(500) },
  };
  const straightOrigin = corridorOrigin(straight);
  const straightOnTheLine = sceneFrame({
    profile: straight,
    origin: straightOrigin,
    state: straightState,
  });
  const straightOnTheCentre = sceneFrame({
    profile: straight,
    origin: straightOrigin,
    state: straightState,
    centreline: true,
  });
  const straightStill = (frame: SceneFrame): SceneFrame => ({
    ...frame,
    camera: straightOnTheCentre.camera,
    scatter: [],
    markers: frame.markers.filter((marker) => marker.kind === 'rider'),
  });
  absent = drawn({ ...straightOnTheCentre, scatter: [], markers: [] });
  const straightOn = measured(drawn(straightStill(straightOnTheLine)));
  const straightOff = measured(drawn(straightStill(straightOnTheCentre)));
  view.destroy();
  return { on, onUpright, off, straightOn, straightOff };
}

/** What {@link bendProbe} reports when it did not run. */
const NO_BEND: BendMeasurement = { pixels: 0, nearCentre: 0, farCentre: 0 };

/**
 * Which way a bend turns on the screen — #583.
 *
 * `hairpinRoute(20)` turns toward the EAST: a right-hand bend on the map.
 * Until #583 the world put east on `+x`, which a right-handed renderer draws
 * on a northbound camera's LEFT, so this bend was drawn turning left — #546's
 * branch measured the apex rider at 22.1 % of the width, on the inside.
 *
 * ## The measure
 *
 * The rider 5 m short of the bend, through the CENTRELINE's camera (the
 * product's follows the rider across the road — {@link lineProbe} says why
 * that would move the frame). Only the road is drawn: the frame with and
 * without its index list, the pixels that differ being the road, which is
 * `loop-harness.ts` §`roadMask`'s isolation. The road's centre across its far
 * quarter of rows, against its centre across its near quarter, is which way it
 * goes: further right for a right-hand bend.
 *
 * ## The control
 *
 * The same hairpin mirrored east for west (`hairpinRoute(20, 'left')`). Drawn
 * by this build it is, point for point, what a build before #583 drew for the
 * right-hand one — the projection is the only thing #583 changed, and
 * mirroring the route is mirroring its input. `plan-agrees-with-world.test.ts`
 * pins that equivalence in the fast suite. It must read turning LEFT, or the
 * measure could not tell a mirrored world from a correct one.
 */
function bendProbe(
  width: number,
  height: number,
): { readonly right: BendMeasurement; readonly mirrored: BendMeasurement } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const view = threeGameRenderer.create(canvas, NO_RIDER_SHADOWS);
  view.resize(width, height);
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  if (gl === null) {
    view.destroy();
    return { right: NO_BEND, mirrored: NO_BEND };
  }
  const drawn = (frame: SceneFrame): Uint8Array => {
    // Twice, and only the second read: `riderExtent` says why.
    view.render(frame);
    view.render(frame);
    return readRegion(gl, 0, 0, width, height);
  };
  const measured = (profile: ReturnType<typeof hairpinRoute>): BendMeasurement => {
    const state = {
      ...atStartLine(profile),
      ride: { speed: metresPerSecond(9), distance: metres(395) },
    };
    const built = sceneFrame({
      profile,
      origin: corridorOrigin(profile),
      state,
      centreline: true,
    });
    // #1994: aimed straight on, as it was, so the far road is where the bend
    // takes it and not where the camera has turned to. @see straightOnCamera
    const frame = { ...built, camera: straightOnCamera(built, 395) };
    const road: SceneFrame = { ...frame, scatter: [], markers: [] };
    const present = drawn(road);
    const absent = drawn({ ...road, corridor: { ...road.corridor, indices: new Uint32Array(0) } });
    // `readPixels` rows run from the BOTTOM, so the first occupied rows are the near road.
    const rows: number[] = [];
    let pixels = 0;
    for (let row = 0; row < height; row += 1) {
      let low = -1;
      let high = -1;
      for (let column = 0; column < width; column += 1) {
        const at = (row * width + column) * 4;
        if (
          present[at] !== absent[at] ||
          present[at + 1] !== absent[at + 1] ||
          present[at + 2] !== absent[at + 2]
        ) {
          pixels += 1;
          if (low === -1) low = column;
          high = column;
        }
      }
      if (low !== -1) rows.push((low + high + 1) / 2 / width);
    }
    if (rows.length < 8) return NO_BEND;
    const quarter = Math.floor(rows.length / 4);
    const mean = (values: readonly number[]): number =>
      values.reduce((sum, value) => sum + value, 0) / values.length;
    return {
      pixels,
      nearCentre: mean(rows.slice(0, quarter)),
      farCentre: mean(rows.slice(rows.length - quarter)),
    };
  };
  const right = measured(hairpinRoute(20));
  const mirrored = measured(hairpinRoute(20, 'left'));
  view.destroy();
  return { right, mirrored };
}

/** What {@link nearFieldProbe} reports when it did not run. */
const NO_NEAR_FIELD: NearFieldMeasurement = {
  distance: Number.NaN,
  pivotMetres: Number.NaN,
  cut: [],
  shippedPixels: Number.NaN,
  controlPixels: Number.NaN,
  noisePixels: Number.NaN,
  world: '',
};

/**
 * How much nearer than it ships the control draws the near plane: half.
 *
 * Nearer than that and the depth buffer's precision — which goes as
 * `near / far` — starts to flicker the far road against the ground beside it,
 * and that reads here as a difference: at a tenth, about fifty pixels of a
 * frame with nothing near the eye at all. Half uncovers everything the shipped
 * plane cut between a quarter and half a metre from the eye.
 */
const CONTROL_NEAR_SHARE = 0.5;

/**
 * The closest pass of scenery to the camera on a ride, drawn — #545's second
 * criterion.
 *
 * ## The measure
 *
 * A frame is drawn with the near plane where it ships and again with it half
 * as far ({@link CONTROL_NEAR_SHARE}). The two differ ONLY where something
 * stood between the two planes — which is what the shipped plane cuts away. So
 * the count of pixels that differ is how much cut geometry the shipped frame
 * has: nought means none.
 *
 * ## Which frame
 *
 * A right-hand 300 m circuit (#583), ridden a metre at a time with the camera on the racing
 * line, in the REALISTIC world the owner saw it in, on an 8 : 1 canvas —
 * `near-field.test.ts` §`'the control frame'`'s aspect, wider than any the
 * stylesheet allows. ⚠️ **It was a 20 m hairpin at 6 : 1, the widest the
 * stylesheet allows, until #571**, which stood the scenery beside the drawn
 * road rather than the route: the conifer that reached a 6 : 1 plane inside
 * the hairpin stood 5.8 m from the drawn road's centreline, inside the 6.5 m
 * the scatter's verge keeps clear, and placed beside the ribbon nothing on any
 * fixture route reaches a 6 : 1 plane. At 8 : 1 the hairpin
 * still has a pass, but one whose uncut frame differs by 16 pixels, too few
 * for the control below to mean anything; the circuit's closest pass, a
 * signpost, differs by about 5 000. The frame is the
 * one where `near-field.ts` §`clearOfTheCamera`, asked with the renderer's own
 * loaded shapes, drops the most — the closest pass, and the only kind of frame
 * on which a green "nothing cut" could be wrong.
 *
 * ## The control
 *
 * The same frame with the cull off ({@link nearFieldOf}) must differ, and
 * plainly: that is the defect, drawn. Without it, a frame with nothing near the
 * eye, or a near plane the hook failed to move, would report "nothing cut" for
 * free. And the shipped frame drawn twice is the noise floor, so a renderer
 * that is never still cannot pass as a clean one.
 */
function nearFieldProbe(
  width: number,
  height: number,
  settings: QualitySettings,
): NearFieldMeasurement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const view = threeGameRenderer.create(canvas, settings);
  view.resize(width, height);
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  if (gl === null) {
    view.destroy();
    return NO_NEAR_FIELD;
  }
  const world = drawnWorldOf(view);
  const shapes = nearFieldShapes(world);
  // ⚠️ The RIGHT-hand circuit since #583. The closest pass this probe was
  // written round — a signpost, about 5 000 pixels — was found on the circuit
  // as a build before #583 drew it, which was a mirror of its map: drawn the
  // right way round, the left-hand `circuitRoute` brings nothing to an 8 : 1
  // plane at all (`near-field.test.ts` §RIDES, measured), and this probe's
  // control would have nothing to show. The right-hand one is that drawing.
  const profile = circuitRoute(300, () => 20, 'right');
  const origin = corridorOrigin(profile);
  const start = atStartLine(profile);
  const inputAt = (distance: number): Parameters<typeof builtSceneFrame>[0] => ({
    profile,
    origin,
    state: { ...start, ride: { speed: metresPerSecond(8), distance: metres(distance) } },
    // ⚠️ The camera BESIDE the road, a Delivery round's and a lap race's,
    // since #2422 stood an ordinary ride's eye on the drawn path behind the
    // rider. On this 300 m circuit the two eyes are centimetres apart, which
    // is enough to lose the one signpost pass this control was found on: the
    // drawn path's camera brings nothing to an 8 : 1 plane here, and the
    // control below drew 0 pixels. What this probe tests is the RENDERER's
    // cull, which is the same whichever camera stands the rig; the drawn
    // path's camera is held clear at every device aspect by
    // `near-field.test.ts` and `near-field-street.test.ts`.
    uneased: true,
  });
  let chosen:
    { distance: number; pivot: number; cut: readonly string[]; camera: CameraPose } | undefined;
  // #545: the camera `GameView` draws, its heading damped from frame to frame
  // (#1994), so the closest pass is the one a screen shows. @see drawnCamera
  const drawnAt = drawnCamera(inputAt, 8);
  for (let distance = 0; distance < profile.totalDistance; distance += 1) {
    const lent = lentSceneFrame(inputAt(distance));
    const camera = drawnAt(distance, lent.camera);
    const rig = cameraRig(camera);
    const kept = new Set(clearOfTheCamera(lent.scatter, rig, width / height, world, shapes));
    const dropped = lent.scatter.filter((item) => !kept.has(item));
    if (dropped.length === 0) continue;
    const pivot = Math.min(
      ...dropped.map((item) => Math.hypot(item.x - rig.eye.x, item.z - rig.eye.z)),
    );
    if (chosen === undefined || pivot < chosen.pivot) {
      chosen = { distance, pivot, cut: dropped.map((item) => item.kind), camera };
    }
  }
  if (chosen === undefined) {
    view.destroy();
    return NO_NEAR_FIELD;
  }
  // Only the scenery that COULD reach the plane — an item whose pivot is
  // further off in plan than its own reach (`near-field.ts` §`sceneryReach`)
  // plus the pyramid's cannot be cut. What stands further off is not neutral
  // to this measure: moving the near plane moves the depth buffer's precision
  // everywhere, and a far tree's foot against the ground changes by a few
  // pixels — eight, on the frame this probe picks, with nothing near the eye.
  const built = { ...sceneFrame(inputAt(chosen.distance)), camera: chosen.camera };
  const rig = cameraRig(built.camera);
  const pyramid = nearPyramid(rig, width / height);
  const frame: SceneFrame = {
    ...built,
    scatter: built.scatter.filter((item) => {
      const reach = sceneryReach(item.kind, world);
      const plan = Math.hypot(reach.x, Math.max(-reach.back, reach.front)) * item.scale;
      return Math.hypot(item.x - rig.eye.x, item.z - rig.eye.z) <= plan + pyramid.radius;
    }),
  };
  const drawn = (near: number, clear: boolean): Uint8Array => {
    nearFieldOf(view, near, clear);
    // Twice, and only the second read: `riderExtent` says why.
    view.render(frame);
    view.render(frame);
    return readRegion(gl, 0, 0, width, height);
  };
  const differing = (a: Uint8Array, b: Uint8Array): number =>
    compareRegions(a, b, width, height, 0, 0, width, height).changed;
  const shipped = drawn(NEAR_PLANE_METRES, true);
  const again = drawn(NEAR_PLANE_METRES, true);
  const shippedNear = drawn(NEAR_PLANE_METRES * CONTROL_NEAR_SHARE, true);
  const control = drawn(NEAR_PLANE_METRES, false);
  const controlNear = drawn(NEAR_PLANE_METRES * CONTROL_NEAR_SHARE, false);
  nearFieldOf(view, NEAR_PLANE_METRES, true);
  view.destroy();
  return {
    distance: chosen.distance,
    pivotMetres: chosen.pivot,
    cut: chosen.cut,
    shippedPixels: differing(shipped, shippedNear),
    controlPixels: differing(control, controlNear),
    noisePixels: differing(shipped, again),
    world,
  };
}

/**
 * What {@link nearFieldStreetProbe} measures — #1835: {@link
 * NearFieldMeasurement}'s pixels, and how many people the view's belt drew
 * with the cull and without it (`three-renderer.ts` §`peopleDrawnOf`).
 */
export interface StreetNearFieldMeasurement extends NearFieldMeasurement {
  readonly peopleDrawn: { readonly withCull: number; readonly without: number };
}

/** What {@link nearFieldStreetProbe} reports when it did not run. */
const NO_STREET_NEAR_FIELD: StreetNearFieldMeasurement = {
  ...NO_NEAR_FIELD,
  peopleDrawn: { withCull: Number.NaN, without: Number.NaN },
};

/** Which of the two classes #1835's browser probe draws the closest pass of. */
type StreetPass = 'mapped building' | 'person';

/** One ride the street probe may take its frame from: a route, and what the frame is handed beyond it. */
interface StreetRide {
  readonly profile: RouteProfile;
  readonly origin: CorridorOrigin;
  readonly input: Partial<Parameters<typeof builtSceneFrame>[0]>;
  /** Its mapped buildings, or none. */
  readonly plans: readonly FootprintPlan[];
  readonly buildings: MappedBuildings | undefined;
}

/** The rides on which `near-field-street.test.ts` finds each class at a 6 : 1 plane. */
function streetRides(pass: StreetPass): readonly StreetRide[] {
  if (pass === 'person') {
    // The people on the villages' pavements round the bends.
    return [
      sBendRoute(30),
      sBendRoute(30, 'left'),
      plannerRoute(),
      plannerRoute({ mirrored: true }),
    ].map((profile) => ({
      profile,
      origin: corridorOrigin(profile),
      input: {},
      plans: [],
      buildings: undefined,
    }));
  }
  // The kerbside town's walls round the planner's bends.
  const { profile, origin, corridor } = kerbsideFixture();
  const land = landClassMask(corridor);
  const urban = urbanClassMap(corridor, land, profile);
  const { plans } = footprintPlans(corridor, land, profile, origin, FOOTPRINT_MAX_VERTICES, urban);
  const buildings = mappedBuildingsOf(plans);
  return [
    {
      profile,
      origin,
      input: {
        worldCorridor: corridor,
        landClass: land,
        mappedBuildings: buildings,
        mappedTown: mappedTown(corridor, plans, urban),
      },
      plans,
      buildings,
    },
  ];
}

/**
 * A mapped wall or a person the camera passes, read off the drawing buffer —
 * #1835, the street's half of {@link nearFieldProbe}, by the same measure: the
 * frame with the near plane where it ships and half as far, the cull on and
 * off, and the shipped frame twice for the noise floor.
 *
 * ## Which frame
 *
 * Ridden a metre at a time on a 6 : 1 canvas (`camera.ts`
 * §`WORST_CASE_ASPECT`, the widest the stylesheet allows and the frame #1835
 * was found at), in the realistic world, the only one that draws mapped
 * buildings and people: for the walls, `footprint-fixtures-testing.ts`
 * §`kerbsideFixture`, mapped walls at the least clearance the press keeps round
 * the planner's bends; for the people, the villages' pavements round the
 * S-bend and the planner's route, both ways. The frame is the one on which
 * `near-field.ts` §`mappedBuildingCut` or §`peopleClearOfTheCamera` drops the
 * most of that class: the closest pass. `near-field-street.test.ts` is the
 * arithmetic over every ride; this is the one frame, drawn.
 *
 * ⚠️ **A person's closest pass shows no cut pixel.** A person is culled on a
 * box (`near-field.ts` §`personCut`), and at the nearest pass the probe finds,
 * 1.7 m from the eye in plan, the box meets the plane while the body does not:
 * the control's pixels are nought. So the person's half also reads back how
 * many people the view's belt drew with the cull and without it
 * (`three-renderer.ts` §`peopleDrawnOf`), which is what holds the view to
 * handing the belt the cull's people.
 *
 * ## What is drawn of it
 *
 * The scenery whose reach could bring it to the plane, as {@link
 * nearFieldProbe} says why, and the mapped buildings within the plane's reach
 * of the eye: moving the near plane moves the depth buffer's precision under
 * every far plinth in the town, which is not a cut.
 */
function nearFieldStreetProbe(
  width: number,
  height: number,
  settings: QualitySettings,
  pass: StreetPass,
): StreetNearFieldMeasurement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const view = threeGameRenderer.create(canvas, settings);
  view.resize(width, height);
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  if (gl === null) {
    view.destroy();
    return NO_STREET_NEAR_FIELD;
  }
  const world = drawnWorldOf(view);
  const aspect = width / height;
  const inputAt = (ride: StreetRide, distance: number): Parameters<typeof builtSceneFrame>[0] => {
    const start = atStartLine(ride.profile);
    return {
      profile: ride.profile,
      origin: ride.origin,
      state: {
        ...start,
        ridden: seconds(start.ridden + distance / 8),
        ride: { speed: metresPerSecond(8), distance: metres(distance) },
      },
      people: PEOPLE_NEAR_MAX,
      ...ride.input,
    };
  };
  /** What the renderer's cull of `pass` drops from a frame, and the nearest of it in plan. */
  const droppedFrom = (
    ride: StreetRide,
    frame: SceneFrame,
    pyramid: NearPyramid,
  ): { readonly cut: string[]; readonly pivot: number } => {
    const eye = pyramid.points[0] as RigPoint;
    const cut: string[] = [];
    let pivot = Number.POSITIVE_INFINITY;
    if (pass === 'person') {
      const kept = peopleClearOfTheCamera(frame.people, pyramid);
      const drawn = new Set([...(kept?.near ?? []), ...(kept?.far ?? [])]);
      for (const person of [...(frame.people?.near ?? []), ...(frame.people?.far ?? [])]) {
        if (drawn.has(person)) continue;
        cut.push('person');
        pivot = Math.min(pivot, Math.hypot(person.x - eye.x, person.z - eye.z));
      }
    }
    if (pass === 'mapped building' && ride.buildings !== undefined) {
      const { radii } = ride.buildings;
      ride.plans.forEach((plan, index) => {
        if (!mappedBuildingCut(plan, radii[index] as number, pyramid)) return;
        cut.push('mapped building');
        pivot = Math.min(pivot, Math.hypot(plan.centroid.x - eye.x, plan.centroid.z - eye.z));
      });
    }
    return { cut, pivot };
  };
  let chosen:
    | {
        ride: StreetRide;
        distance: number;
        pivot: number;
        cut: readonly string[];
        camera: CameraPose;
      }
    | undefined;
  for (const ride of streetRides(pass)) {
    // #545: the camera `GameView` draws, as {@link nearFieldProbe} rides it.
    const drawnAt = drawnCamera((distance) => inputAt(ride, distance), 8);
    for (let distance = 0; distance < ride.profile.totalDistance; distance += 1) {
      const lent = lentSceneFrame(inputAt(ride, distance));
      const camera = drawnAt(distance, lent.camera);
      const dropped = droppedFrom(ride, lent, nearPyramid(cameraRig(camera), aspect));
      if (dropped.cut.length === 0) continue;
      // A person's closest pass is the nearest; a wall's, the frame that drops
      // the most, since a building's middle says little of where its wall is.
      const closer =
        chosen === undefined ||
        (pass === 'person' ? dropped.pivot < chosen.pivot : dropped.cut.length > chosen.cut.length);
      if (closer) chosen = { ride, distance, ...dropped, camera };
    }
  }
  if (chosen === undefined) {
    view.destroy();
    return NO_STREET_NEAR_FIELD;
  }
  const built = { ...sceneFrame(inputAt(chosen.ride, chosen.distance)), camera: chosen.camera };
  const rig = cameraRig(built.camera);
  const pyramid = nearPyramid(rig, aspect);
  const { buildings } = chosen.ride;
  const near = chosen.ride.plans.filter(
    (plan, index) =>
      Math.hypot(plan.centroid.x - rig.eye.x, plan.centroid.z - rig.eye.z) <=
      (buildings?.radii[index] ?? 0) + 5 + pyramid.radius,
  );
  const frame: SceneFrame = {
    ...built,
    scatter: built.scatter.filter((item) => {
      const reach = sceneryReach(item.kind, world);
      const plan = Math.hypot(reach.x, Math.max(-reach.back, reach.front)) * item.scale;
      return Math.hypot(item.x - rig.eye.x, item.z - rig.eye.z) <= plan + pyramid.radius;
    }),
    ...(built.mappedBuildings === undefined
      ? {}
      : { mappedBuildings: { ...built.mappedBuildings, buildings: mappedBuildingsOf(near) } }),
  };
  const drawn = (nearMetres: number, clear: boolean): Uint8Array => {
    nearFieldOf(view, nearMetres, clear);
    // Twice, and only the second read: `riderExtent` says why.
    view.render(frame);
    view.render(frame);
    return readRegion(gl, 0, 0, width, height);
  };
  const differing = (a: Uint8Array, b: Uint8Array): number =>
    compareRegions(a, b, width, height, 0, 0, width, height).changed;
  /** The people the view's belt drew in its last frame, read back off its meshes. */
  const peopleDrawn = (): number => {
    const people = peopleDrawnOf(view);
    return (people?.near.length ?? 0) + (people?.far.length ?? 0);
  };
  const shipped = drawn(NEAR_PLANE_METRES, true);
  const drawnWithCull = peopleDrawn();
  const again = drawn(NEAR_PLANE_METRES, true);
  const shippedNear = drawn(NEAR_PLANE_METRES * CONTROL_NEAR_SHARE, true);
  const control = drawn(NEAR_PLANE_METRES, false);
  const drawnWithout = peopleDrawn();
  const controlNear = drawn(NEAR_PLANE_METRES * CONTROL_NEAR_SHARE, false);
  nearFieldOf(view, NEAR_PLANE_METRES, true);
  view.destroy();
  return {
    distance: chosen.distance,
    pivotMetres: chosen.pivot,
    cut: chosen.cut,
    shippedPixels: differing(shipped, shippedNear),
    controlPixels: differing(control, controlNear),
    noisePixels: differing(shipped, again),
    world,
    peopleDrawn: { withCull: drawnWithCull, without: drawnWithout },
  };
}

/**
 * Logs how long each phase of the run took — #644, which is what a load that
 * outgrew its budget needed and did not have. Each call closes the phase that
 * began at the previous one. `game.browser.spec.ts` prints each line as it
 * arrives, so a load its budget kills still says how far it got; it is never
 * asserted, because a timing assertion on a shared runner is a flake.
 */
let phaseStarted = performance.now();
function phaseEnds(name: string): void {
  const now = performance.now();
  console.info(`harness phase: ${name} ${((now - phaseStarted) / 1000).toFixed(1)} s`);
  phaseStarted = now;
}

/** What the harness reports for the world before a frame has produced one. */
const NO_WORLD: WorldStyle = {
  skyColour: 0,
  groundColour: 0,
  horizonColour: 0,
  fogDensity: 0,
  // Straight up and dark, which is the same reasoning the three colours above
  // use: no rider ever sees it, and a *plausible* sun here would let a spec
  // that stopped reading the real one go on passing.
  sun: { x: 0, y: 1, z: 0, ambient: 0, direct: 0 },
  // #1623: no snow, for the same reason.
  snow: { bareColour: 0, aboveSnowMetres: 0, winterLoweringMetres: 0 },
};

/** One pixel out of the drawing buffer, in readPixels coordinates (origin bottom left). */
function readPixel(
  gl: WebGL2RenderingContext | WebGLRenderingContext,
  x: number,
  y: number,
): Pixel {
  const pixels = new Uint8Array(4);
  gl.readPixels(Math.floor(x), Math.floor(y), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  return [pixels[0] ?? 0, pixels[1] ?? 0, pixels[2] ?? 0, pixels[3] ?? 0];
}

/**
 * Counts every GPU resource three creates, for the whole of `body`.
 *
 * ⚠️ This is how #241's *"no new mesh is allocated per frame"* is actually
 * checked, and it is a **stronger** claim than comparing object identities: an
 * implementation that rebuilt a mesh but reused the JavaScript wrapper would
 * satisfy an identity check and fail this one. three allocates a buffer or a
 * texture the first time it draws an object and never again while the object
 * lives, so a per-frame allocation shows up here as a count that keeps rising.
 *
 * The two creators are patched on the prototype rather than on one context,
 * because three obtains the context itself and the harness never sees it.
 */
function countingGpuResources(body: (resources: () => number) => void): void {
  const gl = WebGL2RenderingContext.prototype;
  // Unbound on purpose, and re-bound with `.call` below: a prototype patch has
  // to hold the original method separately from any instance, and every WebGL
  // context in the page shares this one.
  /* eslint-disable @typescript-eslint/unbound-method */
  const realCreateBuffer = gl.createBuffer;
  const realCreateTexture = gl.createTexture;
  /* eslint-enable @typescript-eslint/unbound-method */
  let created = 0;
  gl.createBuffer = function patchedCreateBuffer(this: WebGL2RenderingContext) {
    created += 1;
    return realCreateBuffer.call(this);
  };
  gl.createTexture = function patchedCreateTexture(this: WebGL2RenderingContext) {
    created += 1;
    return realCreateTexture.call(this);
  };
  try {
    body(() => created);
  } finally {
    gl.createBuffer = realCreateBuffer;
    gl.createTexture = realCreateTexture;
  }
}

/**
 * Counts every draw call the driver is asked for, for the whole of `body`.
 *
 * ⚠️ **#242's fifth criterion — "still one draw call for the road" — is a
 * claim about what a driver is asked to do, and this is the only place in the
 * repository that can watch.** A road split into three meshes would pass every
 * jsdom assertion about vertices and colours and quietly triple the cost of
 * the thing #240's NFR-2 says the budget is actually made of.
 *
 * Patched on the prototype for the reason above: three obtains its own context
 * and the harness never sees it. All four entry points are patched, not only
 * the indexed one, so a future mesh drawn some other way still counts.
 */
function countingDrawCalls(body: (calls: () => number) => void): void {
  const gl = WebGL2RenderingContext.prototype;
  const names = [
    'drawElements',
    'drawArrays',
    'drawElementsInstanced',
    'drawArraysInstanced',
  ] as const;
  const originals = new Map<string, (...args: never[]) => unknown>();
  let calls = 0;
  for (const name of names) {
    // Unbound on purpose, and re-bound with `.apply` below: a prototype patch
    // has to hold the original method separately from any instance, exactly as
    // `countingGpuResources` does.
    // eslint-disable-next-line @typescript-eslint/unbound-method
    const original: (...args: never[]) => unknown = gl[name];
    originals.set(name, original);
    (gl as unknown as Record<string, unknown>)[name] = function patched(
      this: WebGL2RenderingContext,
      ...args: never[]
    ): unknown {
      calls += 1;
      return original.apply(this, args);
    };
  }
  // #3287: a `BatchedMesh` is drawn by a multi-draw, which is one call.
  const stop = watchMultiDraws(() => {
    calls += 1;
  });
  try {
    body(() => calls);
  } finally {
    stop();
    for (const name of names) {
      (gl as unknown as Record<string, unknown>)[name] = originals.get(name);
    }
  }
}

/**
 * {@link countingDrawCalls}, counting only the calls that draw something — a
 * non-zero element count and, for an instanced call, a non-zero instance
 * count. three submits a mesh whose draw range is empty as a call of count
 * zero, which a plain count reads as a mesh that drew.
 */
function countingNonEmptyDrawCalls(body: (calls: () => number) => void): void {
  const gl = WebGL2RenderingContext.prototype;
  const counts: Record<string, (args: readonly number[]) => boolean> = {
    drawElements: (args) => (args[1] ?? 0) > 0,
    drawArrays: (args) => (args[2] ?? 0) > 0,
    drawElementsInstanced: (args) => (args[1] ?? 0) > 0 && (args[4] ?? 0) > 0,
    drawArraysInstanced: (args) => (args[2] ?? 0) > 0 && (args[3] ?? 0) > 0,
  };
  const originals = new Map<string, (...args: never[]) => unknown>();
  let calls = 0;
  for (const [name, drawsSomething] of Object.entries(counts)) {
    const original = (gl as unknown as Record<string, (...args: never[]) => unknown>)[name];
    if (original === undefined) continue;
    originals.set(name, original);
    (gl as unknown as Record<string, unknown>)[name] = function patched(
      this: WebGL2RenderingContext,
      ...args: never[]
    ): unknown {
      if (drawsSomething(args)) calls += 1;
      return original.apply(this, args);
    };
  }
  const stop = watchMultiDraws((name, args) => {
    if (indicesInMultiDraw(name, args) > 0) calls += 1;
  });
  try {
    body(() => calls);
  } finally {
    stop();
    for (const [name, original] of originals) {
      (gl as unknown as Record<string, unknown>)[name] = original;
    }
  }
}

/**
 * Runs `body` with a count of the **vertex indices** every draw call submitted.
 *
 * ⚠️ **Indices rather than draw calls, because #341 changes one and must not
 * change the other.** The belt draws one instanced call per kind whatever a
 * kind's shape is, so a call count is exactly the wrong instrument for asking
 * whether a model reached the driver — it is the number that has to stay
 * *unchanged*, and `drawCallsWithScatter` is where that is asserted. What a
 * model does change is how much geometry each of those calls carries.
 *
 * `count` is the element count of one instance, so an instanced call submits
 * `count × instanceCount`. The same prototype patch `countingDrawCalls` uses,
 * for the reason recorded there.
 */
function countingIndices(body: (indices: () => number) => void): void {
  const gl = WebGL2RenderingContext.prototype;
  const originals = new Map<string, (...args: never[]) => unknown>();
  let indices = 0;
  const submitted: Record<string, (args: readonly number[]) => number> = {
    // (mode, count, type, offset)
    drawElements: (args) => args[1] ?? 0,
    // (mode, count, type, offset, instanceCount)
    drawElementsInstanced: (args) => (args[1] ?? 0) * (args[4] ?? 0),
    // (mode, first, count)
    drawArrays: (args) => args[2] ?? 0,
    // (mode, first, count, instanceCount)
    drawArraysInstanced: (args) => (args[2] ?? 0) * (args[3] ?? 0),
  };
  for (const [name, count] of Object.entries(submitted)) {
    // Unbound on purpose and re-bound with `.apply` below, exactly as
    // `countingDrawCalls` does. Read through a `Record` index rather than by
    // property name, which is why no `unbound-method` exemption is needed here
    // and one is needed there.
    const original = (gl as unknown as Record<string, (...args: never[]) => unknown>)[name];
    if (original === undefined) {
      continue;
    }
    originals.set(name, original);
    (gl as unknown as Record<string, unknown>)[name] = function patched(
      this: WebGL2RenderingContext,
      ...args: never[]
    ): unknown {
      indices += count(args);
      return original.apply(this, args);
    };
  }
  const stop = watchMultiDraws((name, args) => {
    indices += indicesInMultiDraw(name, args);
  });
  try {
    body(() => indices);
  } finally {
    stop();
    for (const name of Object.keys(submitted)) {
      (gl as unknown as Record<string, unknown>)[name] = originals.get(name);
    }
  }
}

/**
 * Runs `body` with a count of the triangles every draw call submitted, as
 * `realistic/draws.ts` counts them — #617, and #616's instrument on the
 * product's own page rather than only the owner's. Patched and restored for
 * `countingIndices`' reason.
 */
function countingTriangles(body: (triangles: () => number, calls: () => number) => void): void {
  const gl = WebGL2RenderingContext.prototype as unknown as Record<string, unknown>;
  const originals = new Map<string, (...args: unknown[]) => unknown>();
  let triangles = 0;
  // #639: the draw calls too, at the same entry points — #616's counter, as
  // the owner's page counts them (`realistic-harness.ts`).
  let calls = 0;
  for (const name of COUNTED_DRAWS) {
    const original = gl[name] as ((...args: unknown[]) => unknown) | undefined;
    if (original === undefined) continue;
    originals.set(name, original);
    gl[name] = function counted(this: unknown, ...args: unknown[]): unknown {
      triangles += trianglesInDraw(name, args);
      calls += 1;
      return original.apply(this, args);
    };
  }
  const stop = watchMultiDraws((name, args) => {
    triangles += trianglesInMultiDraw(name, args);
    calls += 1;
  });
  try {
    body(
      () => triangles,
      () => calls,
    );
  } finally {
    stop();
    for (const [name, original] of originals) gl[name] = original;
  }
}

/**
 * How much geometry the scenery submits for one frame, kind by kind.
 *
 * ⚠️ **On a canvas of its own**, not the harness's: `GameView.destroy` releases
 * the context's resources, and building a second view over the wreckage of the
 * first is a way to measure something other than what is being asked about.
 *
 * Each kind is rendered alone, with the markers removed and the road left in —
 * the road draws the same indices every frame, so it cancels when the baseline
 * below is subtracted, and removing it would change the depth buffer the
 * scenery is drawn against. Each frame is drawn **twice** and only the second
 * is counted: three uploads a buffer the first time it draws a geometry, and
 * the upload is not a draw call but the shader compile that comes with it can
 * fail a frame outright.
 */
function sceneryIndicesByKind(frame: SceneFrame): Record<string, number> {
  const canvas = document.createElement('canvas');
  const counts: Record<string, number> = {};
  countingIndices((indices) => {
    const view = threeGameRenderer.create(canvas, qualitySettings(0));
    view.resize(COUNTED_SIZE.width, COUNTED_SIZE.height);
    const only = (kind: SceneryKind | null): SceneFrame => ({
      ...frame,
      markers: [],
      scatter: kind === null ? [] : frame.scatter.filter((item) => item.kind === kind),
    });
    const drawnBy = (kind: SceneryKind | null): number => {
      view.render(only(kind));
      const before = indices();
      view.render(only(kind));
      return indices() - before;
    };
    const road = drawnBy(null);
    for (const kind of SCENERY_KINDS) {
      counts[kind] = drawnBy(kind) - road;
    }
    view.destroy();
  });
  return counts;
}

/**
 * One scenery item placed in front of the camera, in the rider's own frame.
 *
 * ⚠️ **Nothing about *placement* may be read off a frame built this way**: the
 * belt is handed a `SceneFrame` and does not know who built it, which is the
 * property being used here. Where `scatter.ts` really puts things is
 * `arrangement-unchanged.test.ts`, on the real route, in jsdom.
 */
function placedAhead(
  pose: CameraPose,
  kind: SceneryKind,
  variant: number,
  along: number,
  across: number,
): ScatterItem {
  return {
    kind,
    x: pose.x + along * pose.headingX + across * pose.headingZ,
    y: pose.y,
    z: pose.z + along * pose.headingZ - across * pose.headingX,
    rotation: 0,
    scale: 1,
    variant,
  };
}

/** What one building drawn alone covers, and what leads in it. @see foldProbe */
interface SettingPixels {
  /** Pixels the building changed. */
  readonly pixels: number;
  /** Of those, the ones whose green leads — a roof of City Kit (Suburban), a plant or an awning. */
  readonly green: number;
}

/** #3287's measurement of one load of the models. @see foldProbe */
interface StylisedFoldMeasurement {
  /** The first building mesh's house, drawn alone, on a lot of each setting. */
  readonly settings: Readonly<Record<BuildingSetting, SettingPixels>>;
  /**
   * Two shrubs of one shape, each drawn alone 14 m ahead: the mean colour of
   * each one's pixels, and the share of the first's green the second's tint
   * leaves (`stylised-shapes.ts` §`writeStylisedTint`), linear.
   */
  readonly tint: {
    readonly lighter: Pixel;
    readonly darker: Pixel;
    readonly ratio: number;
  };
  /**
   * The same of two conifers — a kind whose mesh holds several shapes, so
   * they are drawn by a `BatchedMesh` and tinted through its colours. Both
   * are the mesh's own model, `tree_pineTallA`, so one shape in two tints.
   */
  readonly batchedTint: {
    readonly lighter: Pixel;
    readonly darker: Pixel;
    readonly ratio: number;
  };
  /**
   * What the frame of one item a slot a kind submits for its scenery, its
   * buildings stood on a rural, a suburban and a commercial lot in turn.
   */
  readonly triangles: number;
  readonly calls: number;
  /**
   * That frame's items of a kind with a model: the file each is drawn as,
   * and its mesh's own model, which is what it is drawn as with the models
   * alone. The spec reads each file's triangles off its bytes.
   */
  readonly drawnAs: readonly { readonly shape: string; readonly model: string }[];
}

/** What {@link foldProbe} reports when it did not run. */
const NO_STYLISED_FOLDS: StylisedFoldMeasurement = {
  settings: {
    rural: { pixels: 0, green: 0 },
    suburban: { pixels: 0, green: 0 },
    commercial: { pixels: 0, green: 0 },
  },
  tint: { lighter: [0, 0, 0, 0], darker: [0, 0, 0, 0], ratio: 1 },
  batchedTint: { lighter: [0, 0, 0, 0], darker: [0, 0, 0, 0], ratio: 1 },
  triangles: 0,
  calls: 0,
  drawnAs: [],
};

/**
 * #3287, read back off a drawing buffer: that an instance draws the ONE shape
 * its setting names, that a tint reaches the screen, and what the folded
 * shapes cost.
 *
 * - **The settings.** One building, of the first mesh, 14 m ahead, drawn
 *   alone as a rural, a suburban and a commercial lot. Three silhouettes,
 *   so three counts — and the rural house has a green roof where the
 *   commercial building is white, so a fold that did not fold, which would
 *   draw all three shapes through each other, leaves that roof's green in
 *   the commercial lot and makes all three counts one.
 * - **The tint.** A shrub is one colour and has one shape a mesh, so two
 *   drawn alone a pace apart differ by their tints and nothing else. The two
 *   places are the pair, of a few dozen, whose tints are furthest apart.
 * - **The cost.** The scenery's triangles and draw calls on `every`, the
 *   frame of one item a slot a kind — every mesh the belt owns.
 *
 * Run twice by its caller: as the product loads the models, and with the
 * models alone (`setStylisedFolds`), which is the control for all three.
 */
function foldProbe(probe: SceneFrame, every: SceneFrame): StylisedFoldMeasurement {
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 400;
  const view = threeGameRenderer.create(canvas, NO_RIDER_SHADOWS);
  view.resize(600, 400);
  const gl = canvas.getContext('webgl2');
  const whole = () =>
    gl === null ? new Uint8Array(0) : readRegion(gl, 0, 0, canvas.width, canvas.height);
  const pose = probe.camera;
  const alone = (item: ScatterItem): SceneFrame => ({ ...probe, markers: [], scatter: [item] });
  const empty: SceneFrame = { ...probe, markers: [], scatter: [] };
  view.render(empty);
  view.render(empty);
  const nothing = whole();
  /** The pixels a frame changed, and their mean colour. */
  const changed = (present: Uint8Array): { pixels: number; mean: Pixel } => {
    let pixels = 0;
    const sum = [0, 0, 0];
    for (let at = 0; at + 3 < present.length; at += 4) {
      if (
        present[at] === nothing[at] &&
        present[at + 1] === nothing[at + 1] &&
        present[at + 2] === nothing[at + 2]
      ) {
        continue;
      }
      pixels += 1;
      sum[0] = (sum[0] ?? 0) + (present[at] ?? 0);
      sum[1] = (sum[1] ?? 0) + (present[at + 1] ?? 0);
      sum[2] = (sum[2] ?? 0) + (present[at + 2] ?? 0);
    }
    const count = Math.max(1, pixels);
    return {
      pixels,
      mean: [(sum[0] ?? 0) / count, (sum[1] ?? 0) / count, (sum[2] ?? 0) / count, 255],
    };
  };

  const lot = (setting: BuildingSetting): SettingPixels => {
    view.render(
      alone({
        ...placedAhead(pose, 'building', 0, 14, 0),
        scale: 1.4,
        ...(setting === 'rural' ? {} : { lotSetting: setting }),
      }),
    );
    const drawn = whole();
    return { pixels: changed(drawn).pixels, green: channelLead(drawn, nothing).green };
  };
  const settings = {
    rural: lot('rural'),
    suburban: lot('suburban'),
    commercial: lot('commercial'),
  };

  // Two of a kind: of a few dozen places a pace apart, the lightest and the
  // darkest — for a conifer, among the places where it is its mesh's own model.
  const tintAt = new Float32Array(3);
  const greenOf = (item: ScatterItem): number => {
    writeStylisedTint(item.kind, item.x, item.z, tintAt, 0);
    return tintAt[1] ?? 1;
  };
  const tintPair = (
    kind: 'shrub' | 'tree-conifer',
  ): { lighter: Pixel; darker: Pixel; ratio: number } => {
    let lightest: ScatterItem | undefined;
    let darkest: ScatterItem | undefined;
    for (let step = 0; step < 96; step += 1) {
      const here = placedAhead(
        pose,
        kind,
        0,
        13.5 + (step % 16) / 16,
        (Math.floor(step / 16) - 3) / 6,
      );
      if (kind === 'tree-conifer' && stylisedShapeNameOf(here) !== 'tree_pineTallA') continue;
      if (lightest === undefined || greenOf(here) > greenOf(lightest)) lightest = here;
      if (darkest === undefined || greenOf(here) < greenOf(darkest)) darkest = here;
    }
    if (lightest === undefined || darkest === undefined) {
      throw new Error(`no place to stand a ${kind}`);
    }
    view.render(alone({ ...lightest, scale: 1.4 }));
    const lighter = changed(whole()).mean;
    view.render(alone({ ...darkest, scale: 1.4 }));
    const darker = changed(whole()).mean;
    return { lighter, darker, ratio: greenOf(darkest) / greenOf(lightest) };
  };
  const tint = tintPair('shrub');
  const batchedTint = tintPair('tree-conifer');

  let triangles = 0;
  let calls = 0;
  // Every mesh the belt owns, and every shape of a building's: its houses
  // stand on a rural, a suburban and a commercial lot in turn.
  const lots = [undefined, 'suburban', 'commercial'] as const;
  let houses = 0;
  const settled: SceneFrame = {
    ...every,
    scatter: every.scatter.map((item): ScatterItem => {
      if (item.kind !== 'building') return item;
      // Stepped on by one a round, so no mesh's houses are all of one setting.
      const setting = lots[(houses + Math.floor(houses / lots.length)) % lots.length];
      houses += 1;
      return setting === undefined ? item : { ...item, lotSetting: setting };
    }),
  };
  const bare: SceneFrame = { ...settled, scatter: [] };
  // Drawn once first: three compiles a program and allocates an instance
  // buffer the first time it draws a mesh. @see sceneryCallsAcrossRungs
  view.render(settled);
  view.render(bare);
  countingTriangles((submitted, drawn) => {
    view.render(bare);
    const bareTriangles = submitted();
    const bareCalls = drawn();
    view.render(settled);
    triangles = submitted() - 2 * bareTriangles;
    calls = drawn() - 2 * bareCalls;
  });
  view.destroy();
  const drawnAs = settled.scatter.flatMap((item) => {
    const shape = stylisedShapeNameOf(item);
    const own = SCENERY_MODELS[item.kind];
    if (shape === undefined || own === undefined) return [];
    const wanted = Number.isInteger(item.variant) ? item.variant : 0;
    const model = own[((wanted % own.length) + own.length) % own.length]?.name;
    return model === undefined ? [] : [{ shape, model }];
  });
  return { settings, tint, batchedTint, triangles, calls, drawnAs };
}

/**
 * Counts every WebGL texture created for the whole of `body` — #366.
 *
 * Narrower than {@link countingGpuResources} on purpose: that one counts
 * buffers too, and a buffer count that moves for an unrelated reason would make
 * *"no texture reaches the GPU"* unreadable. Patched on the prototype for the
 * reason every counter here is — three obtains its own context and the harness
 * never sees it.
 *
 * ⚠️ **Less the instance tables of a `BatchedMesh` — #3287.** A stylised mesh
 * of several shapes keeps its instances' matrices, which instance each draw
 * is and, for a tinted kind, their colours in small data textures
 * ({@link INSTANCE_TABLE_FORMATS}): numbers, as an instance buffer is, and
 * not a picture. They are told apart by the format they are stored in, which
 * no image a model or a logo brings is stored in, and `instanceTables` says
 * how many there were. What #366 claims is about pictures, and still is.
 */
function countingTextures(
  body: (textures: () => number, instanceTables: () => number) => void,
): void {
  const gl = WebGL2RenderingContext.prototype;
  /* eslint-disable @typescript-eslint/unbound-method */
  const real = gl.createTexture;
  const realStorage = gl.texStorage2D;
  /* eslint-enable @typescript-eslint/unbound-method */
  let created = 0;
  let tables = 0;
  gl.createTexture = function patchedCreateTexture(this: WebGL2RenderingContext) {
    created += 1;
    return real.call(this);
  };
  gl.texStorage2D = function countedStorage(
    this: WebGL2RenderingContext,
    ...args: Parameters<WebGL2RenderingContext['texStorage2D']>
  ) {
    if (INSTANCE_TABLE_FORMATS.has(args[2])) tables += 1;
    realStorage.apply(this, args);
  };
  try {
    body(
      () => created - tables,
      () => tables,
    );
  } finally {
    gl.createTexture = real;
    gl.texStorage2D = realStorage;
  }
}

/**
 * The formats three stores a `BatchedMesh`'s instance tables in — #3287:
 * `RGBA32F` (its matrices, and its colours) and `R32UI` (which instance each
 * draw is). @see countingTextures
 */
const INSTANCE_TABLE_FORMATS: ReadonlySet<number> = new Set([0x8814, 0x8236]);

/** Which channel leads in each pixel of a region, counted. @see treeRedPixels */
function channelLead(
  present: Uint8Array,
  absent: Uint8Array,
): { readonly red: number; readonly green: number; readonly blue: number } {
  let red = 0;
  let green = 0;
  let blue = 0;
  for (let at = 0; at + 3 < present.length; at += 4) {
    // Only where the object actually is: a pixel identical to the frame drawn
    // without it is sky, ground or road, and counting those would make every
    // count a property of the background.
    if (
      present[at] === absent[at] &&
      present[at + 1] === absent[at + 1] &&
      present[at + 2] === absent[at + 2]
    ) {
      continue;
    }
    const r = present[at] ?? 0;
    const g = present[at + 1] ?? 0;
    const b = present[at + 2] ?? 0;
    // ⚠️ **A strict lead, by a margin.** A near-grey pixel has a nominal
    // leader that is one byte of dither, and counting those would let a scene
    // drawn entirely in one flat colour satisfy two of these three at once.
    const margin = 8;
    if (r >= g + margin && r >= b + margin) {
      red += 1;
    } else if (g >= r + margin && g >= b + margin) {
      green += 1;
    } else if (b >= r + margin && b >= g + margin) {
      blue += 1;
    }
  }
  return { red, green, blue };
}

/** The mean colour of the pixels an object covers, and how many there are. */
function meanOver(
  present: Uint8Array,
  absent: Uint8Array,
): { readonly mean: Pixel; readonly pixels: number } {
  let red = 0;
  let green = 0;
  let blue = 0;
  let pixels = 0;
  for (let at = 0; at + 3 < present.length; at += 4) {
    if (
      present[at] === absent[at] &&
      present[at + 1] === absent[at + 1] &&
      present[at + 2] === absent[at + 2]
    ) {
      continue;
    }
    red += present[at] ?? 0;
    green += present[at + 1] ?? 0;
    blue += present[at + 2] ?? 0;
    pixels += 1;
  }
  if (pixels === 0) {
    return { mean: NOWHERE, pixels: 0 };
  }
  return {
    mean: [Math.round(red / pixels), Math.round(green / pixels), Math.round(blue / pixels), 255],
    pixels,
  };
}

/**
 * What each variant of each kind costs in vertex indices — #367.
 *
 * ⚠️ **Per variant, which is what {@link sceneryIndicesByKind} cannot say.**
 * That one filters the frame by *kind*, so a kind with three shapes reports the
 * sum of whatever the frame held — and a belt that had quietly collapsed every
 * variant onto one geometry would report the same total. Filtering by the pair
 * gives one number per mesh, and two numbers that are equal are two variants
 * drawing the same thing.
 */
function variantIndicesByKind(frame: SceneFrame): Record<string, readonly number[]> {
  const canvas = document.createElement('canvas');
  const counts: Record<string, readonly number[]> = {};
  countingIndices((indices) => {
    const view = threeGameRenderer.create(canvas, qualitySettings(0));
    view.resize(COUNTED_SIZE.width, COUNTED_SIZE.height);
    const only = (kind: SceneryKind | null, variant: number): SceneFrame => ({
      ...frame,
      markers: [],
      scatter:
        kind === null
          ? []
          : frame.scatter.filter((item) => item.kind === kind && item.variant === variant),
    });
    const drawnBy = (kind: SceneryKind | null, variant: number): number => {
      view.render(only(kind, variant));
      const before = indices();
      view.render(only(kind, variant));
      return indices() - before;
    };
    const road = drawnBy(null, 0);
    for (const kind of SCENERY_KINDS) {
      counts[kind] = Array.from(
        { length: SCATTER_VARIANT_SLOTS },
        (_, slot) => drawnBy(kind, slot) - road,
      );
    }
    view.destroy();
  });
  return counts;
}

/**
 * How many draw calls the scenery costs at each `sceneryVariants` rung — #367.
 *
 * ⚠️ **The difference between the frame and the same frame with no scenery**,
 * rather than the whole frame's count, so the ground, the road and the riders
 * are subtracted at every rung and what is left is the belt's own width. That
 * width is the number this issue is about: #240's NFR-2 names draw calls first,
 * and #367's own framing is that a variant is one more of them.
 */
function sceneryCallsAcrossRungs(frame: SceneFrame): readonly number[] {
  const canvas = document.createElement('canvas');
  let found: readonly number[] = [];
  countingDrawCalls((calls) => {
    const view = threeGameRenderer.create(canvas, qualitySettings(0));
    view.resize(COUNTED_SIZE.width, COUNTED_SIZE.height);
    const bare: SceneFrame = { ...frame, scatter: [] };
    found = [3, 2, 1].map((variants) => {
      view.setQuality({ ...qualitySettings(0), sceneryVariants: variants });
      // Drawn once first at each rung: three compiles a program and allocates
      // an instance buffer the first time it draws a mesh, and neither is a
      // draw call — but the rung above may have left a mesh it never touched.
      view.render(frame);
      view.render(bare);
      const beforeBare = calls();
      view.render(bare);
      const bareCalls = calls() - beforeBare;
      const beforeFull = calls();
      view.render(frame);
      return calls() - beforeFull - bareCalls;
    });
    view.destroy();
  });
  return found;
}

/**
 * #458's first criterion, read off pixels: *"the ground beside the road is
 * higher than the rider's road level on the climb and lower on the descent —
 * with a control: the flat-quad ground must fail the same assertion."*
 *
 * ## How a height is read off a picture
 *
 * By **occlusion**, which is the one thing about a height a drawing buffer
 * states outright. A block is stood 14 m to the left of the road and 40 m
 * ahead of the rider, and the pixels it changes are counted:
 *
 * - **On the climb** it stands from 1.5 m below the rider's road level to about
 *   half a metre above it, and it is hidden — so the ground there is higher
 *   than the rider's road. The
 *   same block lifted 5 m clear of that hillside is drawn, which is what says
 *   the zero is the hill and not a block that was never on screen.
 * - **On the descent** its base is 2.5 m BELOW the rider's road level and it
 *   is drawn — so the ground there is lower still.
 *
 * ## The control, and what it is
 *
 * The same two blocks over **the flat quad's geometry**: a level plane 0.25 m
 * under the rider, put through the same renderer in place of the landform.
 * On the climb the block's top stands above it and is drawn, and on the
 * descent the plane hides what the landform shows — so the pair of
 * assertions fails, which is the criterion's control. Measured: 87 px and
 * 0 px, against the landform's 0 px and 266 px. ⚠️ The quad as it
 * shipped also wrote NO depth, which could only make it hide less, so a plane
 * that does write depth is the stronger version of it rather than a weaker
 * one.
 *
 * On its own canvas, for {@link sceneryIndicesByKind}'s reason.
 */
function gradientProbe(): GradientMeasurement {
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 400;
  const view = threeGameRenderer.create(canvas, NO_RIDER_SHADOWS);
  view.resize(600, 400);
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
  const profile = hillRoute();
  const origin = corridorOrigin(profile);
  const start = atStartLine(profile);
  const riding = (distance: number): SceneFrame => {
    const frame = sceneFrame({
      profile,
      origin,
      state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
    });
    return { ...frame, markers: [], scatter: [] };
  };
  /** The flat quad's geometry: every vertex of the landform on a level plane under the rider. */
  const flattened = (frame: SceneFrame): SceneFrame => {
    const vertices = Float32Array.from(frame.terrain.mesh.vertices);
    const normals = new Float32Array(vertices.length);
    for (let at = 0; at < vertices.length; at += 3) {
      vertices[at + 1] = frame.camera.y - 0.25;
      normals[at + 1] = 1;
    }
    return {
      ...frame,
      terrain: { ...frame.terrain, mesh: { ...frame.terrain.mesh, vertices, normals } },
    };
  };
  /** A block 14 m left of the road, 40 m up it, its base `base` metres from the rider's road. */
  const block = (frame: SceneFrame, base: number): ScatterItem => ({
    ...placedAhead(frame.camera, 'building', 0, 40, -14),
    y: frame.camera.y + base,
    scale: 0.35,
  });
  const changed = (frame: SceneFrame, base: number): number => {
    if (gl === null) return 0;
    const bare = frame;
    const withBlock: SceneFrame = { ...frame, scatter: [block(frame, base)] };
    view.render(bare);
    view.render(bare);
    const absent = readRegion(gl, 0, 0, canvas.width, canvas.height);
    view.render(withBlock);
    view.render(withBlock);
    const present = readRegion(gl, 0, 0, canvas.width, canvas.height);
    return shadingAcross(present, absent).pixels;
  };
  // 100 m into the climb and 100 m into the descent: 40 m on is still on it.
  const climb = riding(400);
  const descent = riding(900);
  // The hills on the horizon, by difference: the same level frame with the
  // ridge sunk to its own foot, which is below the horizon, draws none.
  const level = riding(100);
  const sunk: SceneFrame = {
    ...level,
    terrain: {
      ...level.terrain,
      horizon: {
        ...level.terrain.horizon,
        tops: new Float32Array(level.terrain.horizon.tops.length).fill(level.terrain.horizon.foot),
      },
    },
  };
  let horizonPixels = 0;
  if (gl !== null) {
    view.render(sunk);
    view.render(sunk);
    const without = readRegion(gl, 0, 0, canvas.width, canvas.height);
    view.render(level);
    view.render(level);
    horizonPixels = shadingAcross(
      readRegion(gl, 0, 0, canvas.width, canvas.height),
      without,
    ).pixels;
  }
  // ------------------------------------------------ the sky — #425
  const skyPoint = (frame: SceneFrame, degrees: number) => {
    const { eye } = cameraRig(frame.camera);
    const far = 1_500;
    return pixelFor(frame, canvas, {
      x: eye.x + frame.camera.headingX * far,
      y: eye.y + far * Math.tan((degrees * Math.PI) / 180),
      z: eye.z + frame.camera.headingZ * far,
    });
  };
  const flatSky: SceneFrame = {
    ...level,
    world: { ...level.world, horizonColour: level.world.skyColour },
  };
  const skyAt = (frame: SceneFrame): readonly [Pixel, Pixel] => {
    if (gl === null) return [NOWHERE, NOWHERE];
    view.render(frame);
    view.render(frame);
    const high = skyPoint(frame, 25);
    const low = skyPoint(frame, 8);
    return [readPixel(gl, high.x, high.y), readPixel(gl, low.x, low.y)];
  };
  const [skyHigh, skyLow] = skyAt(level);
  const [flatSkyHigh, flatSkyLow] = skyAt(flatSky);

  // -------------------------------- the road's and ground's detail — #425
  const patchSpread = (frame: SceneFrame, ahead: number, across: number): number => {
    if (gl === null) return 0;
    view.render(frame);
    view.render(frame);
    // Clear of the centre line and the edge line — a patch of carriageway
    // alone, whose one vertex colour made it flat before #425.
    const centre = pixelFor(frame, canvas, onTheRoad(frame, ahead, across));
    const region = readRegion(gl, Math.floor(centre.x) - 7, Math.floor(centre.y) - 6, 14, 12);
    const levels: number[] = [];
    for (let at = 0; at + 3 < region.length; at += 4) {
      levels.push(luminanceOf([region[at] ?? 0, region[at + 1] ?? 0, region[at + 2] ?? 0, 255]));
    }
    const mean = levels.reduce((sum, each) => sum + each, 0) / levels.length;
    // The standard deviation, in levels: a patch of one colour reads nought.
    return Math.sqrt(levels.reduce((sum, each) => sum + (each - mean) ** 2, 0) / levels.length);
  };
  view.setQuality({ ...NO_RIDER_SHADOWS, surfaceDetail: true });
  const roadSpreadDetailed = patchSpread(level, 16, 1.8);
  const groundDetailed =
    gl === null
      ? undefined
      : (view.render(level), view.render(level), readRegion(gl, 0, 0, canvas.width, canvas.height));
  // ------------------------- the patchwork on lap three — #468 review B3
  // A level loop, so nothing but the lap can differ between the two frames.
  const circuit = circuitRoute(400, () => 20);
  const circuitOrigin = corridorOrigin(circuit);
  const circuitStart = atStartLine(circuit);
  const onCircuit = (odometer: number): SceneFrame => {
    const frame = sceneFrame({
      profile: circuit,
      origin: circuitOrigin,
      state: { ...circuitStart, ride: { ...circuitStart.ride, distance: metres(odometer) } },
    });
    return { ...frame, markers: [], scatter: [] };
  };
  /** The first head's patchwork: a field count no lap reaches wraps nothing. */
  const unwrapped = (frame: SceneFrame): SceneFrame => ({
    ...frame,
    terrain: { ...frame.terrain, mesh: { ...frame.terrain.mesh, fieldCount: 1e9 } },
  });
  const whole = (frame: SceneFrame): Uint8Array | undefined => {
    if (gl === null) return undefined;
    view.render(frame);
    view.render(frame);
    return readRegion(gl, 0, 0, canvas.width, canvas.height);
  };
  const lapsApart = (first: SceneFrame, third: SceneFrame): number => {
    const one = whole(first);
    const three = whole(third);
    return one === undefined || three === undefined ? 0 : shadingAcross(three, one).pixels;
  };
  const lapOne = onCircuit(600);
  const lapThree = onCircuit(600 + 2 * circuit.totalDistance);
  const lapChanged = lapsApart(lapOne, lapThree);
  const lapChangedUnwrapped = lapsApart(unwrapped(lapOne), unwrapped(lapThree));
  view.setQuality({ ...NO_RIDER_SHADOWS, surfaceDetail: false });
  const roadSpreadPlain = patchSpread(level, 16, 1.8);
  const groundPlain =
    gl === null
      ? undefined
      : (view.render(level), view.render(level), readRegion(gl, 0, 0, canvas.width, canvas.height));
  const groundChangedByDetail =
    groundDetailed === undefined || groundPlain === undefined
      ? 0
      : shadingAcross(groundDetailed, groundPlain).pixels;
  view.setQuality(NO_RIDER_SHADOWS);

  const measured = {
    skyHigh,
    skyLow,
    flatSkyHigh,
    flatSkyLow,
    roadSpreadDetailed,
    roadSpreadPlain,
    groundChangedByDetail,
    lapChanged,
    lapChangedUnwrapped,
    horizonPixels,
    climbBuried: changed(climb, -1.5),
    climbLifted: changed(climb, 9),
    descentBelow: changed(descent, -2.5),
    flatClimbBuried: changed(flattened(climb), -1.5),
    flatDescentBelow: changed(flattened(descent), -2.5),
    terrainVertices: climb.terrain.mesh.vertices.length / 3,
    terrainIndices: climb.terrain.mesh.indices.length,
    terrainIndicesByRung: QUALITY_LADDER.map((rung) =>
      Math.min(
        climb.terrain.mesh.indices.length,
        rung.terrainBands * climb.terrain.mesh.indicesPerBand,
      ),
    ),
  };
  view.destroy();
  return measured;
}

/** What {@link gradientProbe} reports when it did not run. */
const NO_GRADIENT: GradientMeasurement = {
  skyHigh: NOWHERE,
  skyLow: NOWHERE,
  flatSkyHigh: NOWHERE,
  flatSkyLow: NOWHERE,
  roadSpreadDetailed: 0,
  roadSpreadPlain: 0,
  groundChangedByDetail: 0,
  lapChanged: 0,
  lapChangedUnwrapped: 0,
  horizonPixels: 0,
  climbBuried: -1,
  climbLifted: 0,
  descentBelow: 0,
  flatClimbBuried: -1,
  flatDescentBelow: 0,
  terrainVertices: 0,
  terrainIndices: 0,
  terrainIndicesByRung: [],
};

/**
 * #459's fourth criterion, off pixels: *"the browser gate reads a water pixel
 * under the bridge and proves the road deck is drawn above it"*.
 *
 * The rider is 40 m short of the valley route's bridge. Two points are probed,
 * each with the water drawn and without it:
 *
 * - **beside the bridge**, on the stream 20 m out from the road: the water is
 *   drawn there, so taking it away changes the pixel;
 * - **on the deck**, over the stream's centre: the ROAD is drawn there, above
 *   the water, so taking the water away changes nothing — and taking the ROAD
 *   away shows water, which is what says the water really is under the deck
 *   rather than absent from it.
 *
 * Draw calls and the shader's cost are published, the frame timed with the
 * water shaded and flat.
 */
function waterProbe(): WaterMeasurement {
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 400;
  const profile = valleyRoute();
  const origin = corridorOrigin(profile);
  const ways = waterways(profile, scatterSeed(profile), NO_LAND_CLASS);
  const crossing = ways.crossings[0]?.distance ?? 1_000;
  const start = atStartLine(profile);
  const riding = (distance: number): SceneFrame => {
    const frame = sceneFrame({
      profile,
      origin,
      state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
    });
    return { ...frame, markers: [], scatter: [] };
  };
  const frame = riding(crossing - 40);
  const dry: SceneFrame = {
    ...frame,
    water: {
      ...frame.water,
      surface: { ...frame.water.surface, indices: new Uint32Array(0) },
      bridges: [],
    },
  };
  // The road AND the bridge's slab under it taken out: what is beneath the deck.
  const noRoad: SceneFrame = {
    ...frame,
    corridor: { ...frame.corridor, indices: new Uint32Array(0) },
    water: { ...frame.water, bridges: [] },
  };
  // The route runs due north from its origin: x is across it, z along it.
  const water = (ways.crossings[0]?.waterElevation ?? 0) - origin.elevation;
  const deckY = elevationAt(profile, crossing) - origin.elevation;
  const empty: WaterMeasurement = {
    crossings: ways.crossings.length + ways.lakes.length,
    beside: NOWHERE,
    besideDry: NOWHERE,
    deck: NOWHERE,
    deckDry: NOWHERE,
    underDeck: NOWHERE,
    drawCalls: 0,
    drawCallsDry: 0,
    shadedMs: 0,
    flatMs: 0,
    timedFrames: 0,
    rippleBanding: 0,
    rippleBandingUnfiltered: 0,
    ripplePairs: 0,
  };
  let measured = empty;
  countingDrawCalls((calls) => {
    const view = threeGameRenderer.create(canvas, NO_RIDER_SHADOWS);
    view.resize(600, 400);
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (gl === null) {
      view.destroy();
      return;
    }
    const besideAt = pixelFor(frame, canvas, { x: -20, y: water, z: crossing });
    const deckAt = pixelFor(frame, canvas, { x: 1.5, y: deckY, z: crossing });
    const read = (scene: SceneFrame): readonly [Pixel, Pixel, number] => {
      view.render(scene);
      const before = calls();
      view.render(scene);
      const drawn = calls() - before;
      return [readPixel(gl, besideAt.x, besideAt.y), readPixel(gl, deckAt.x, deckAt.y), drawn];
    };
    const [beside, deck, drawCalls] = read(frame);
    const [besideDry, deckDry, drawCallsDry] = read(dry);
    const [, underDeck] = read(noRoad);
    // #501: the banding, off the whole frame. The water is wherever drawing
    // it changed the pixel, with the band-limit on or off.
    const whole = (scene: SceneFrame): Uint8Array => {
      view.render(scene);
      view.render(scene);
      return readRegion(gl, 0, 0, canvas.width, canvas.height);
    };
    const withoutWater = whole(dry);
    const filtered = whole(frame);
    filterWaterRipplesOf(view, false);
    const unfiltered = whole(frame);
    filterWaterRipplesOf(view, true);
    const banding = rippleBanding(filtered, unfiltered, withoutWater, canvas.width);
    const framesDrawn: number[] = [];
    const timed = (settings: QualitySettings): number => {
      view.setQuality(settings);
      for (let index = 0; index < 5; index += 1) view.render(frame);
      awaitTheGpu(gl);
      const { ms, timedFrames } = publishedMean(calls, gl, (index) => {
        view.render({ ...frame, water: { ...frame.water, seconds: index / 30 } });
      });
      framesDrawn.push(timedFrames);
      return ms;
    };
    const shaded = { ...NO_RIDER_SHADOWS, water: 'shaded' as const };
    const flat = { ...NO_RIDER_SHADOWS, water: 'flat' as const };
    // Alternating, for the reason `run` alternates the shading rounds: what
    // the machine does at the start of a round is charged to both.
    const rounds = [timed(shaded), timed(flat), timed(flat), timed(shaded)];
    measured = {
      ...empty,
      beside,
      besideDry,
      deck,
      deckDry,
      underDeck,
      drawCalls,
      drawCallsDry,
      shadedMs: ((rounds[0] ?? 0) + (rounds[3] ?? 0)) / 2,
      flatMs: ((rounds[1] ?? 0) + (rounds[2] ?? 0)) / 2,
      timedFrames: Math.min(...framesDrawn),
      rippleBanding: banding.filtered,
      rippleBandingUnfiltered: banding.unfiltered,
      ripplePairs: banding.pairs,
    };
    view.destroy();
  });
  return measured;
}

/**
 * #501: the banding validation 0002 Z10 found on the stream, as a number —
 * the mean squared difference in luminance between a water pixel and the one
 * directly above it, over every such pair that is water in both frames.
 *
 * ⚠️ **Vertical neighbours, because the bands are horizontal**: a ripple finer
 * than a pixel at a grazing angle aliases into stripes across the screen, so
 * one row disagrees with the next. Water is where drawing it changed the pixel
 * in BOTH frames, so the two figures are over the same pixels.
 */
function rippleBanding(
  filtered: Uint8Array,
  unfiltered: Uint8Array,
  dry: Uint8Array,
  width: number,
): { readonly filtered: number; readonly unfiltered: number; readonly pairs: number } {
  const luma = (pixels: Uint8Array, at: number): number =>
    0.2126 * (pixels[at] ?? 0) + 0.7152 * (pixels[at + 1] ?? 0) + 0.0722 * (pixels[at + 2] ?? 0);
  const water = (at: number): boolean =>
    [filtered, unfiltered].every(
      (pixels) =>
        pixels[at] !== dry[at] || pixels[at + 1] !== dry[at + 1] || pixels[at + 2] !== dry[at + 2],
    );
  let pairs = 0;
  let on = 0;
  let off = 0;
  const row = width * 4;
  for (let at = 0; at + row < filtered.length; at += 4) {
    if (!water(at) || !water(at + row)) continue;
    pairs += 1;
    on += (luma(filtered, at) - luma(filtered, at + row)) ** 2;
    off += (luma(unfiltered, at) - luma(unfiltered, at + row)) ** 2;
  }
  return pairs === 0
    ? { filtered: 0, unfiltered: 0, pairs }
    : { filtered: on / pairs, unfiltered: off / pairs, pairs };
}

/**
 * #460: a village and its walled fields, on level farmland, 60 m short of the
 * first house. The structures are drawn — the pixels they change against the
 * same frame without them — and the frame is timed both ways, which is the
 * browser's half of "frame time with the new kinds on"; the phone's is
 * validation 0002 Part X.
 */
function settlementProbe(): SettlementMeasurement {
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 400;
  const profile = northRouteForHarness();
  const origin = corridorOrigin(profile);
  const seed = scatterSeed(profile);
  const firstHouse = structuresAt(profile, origin, seed, 0, profile.totalDistance, {
    maxItems: 100_000,
    riderMetres: 0,
  }).find((item) => item.kind === 'building');
  const start = atStartLine(profile);
  const frame = sceneFrame({
    profile,
    origin,
    state: {
      ...start,
      ride: { ...start.ride, distance: metres(Math.max(0, (firstHouse?.z ?? 500) - 60)) },
    },
  });
  const structural = new Set<string>(STRUCTURE_KINDS);
  const bare: SceneFrame = {
    ...frame,
    scatter: frame.scatter.filter((item) => !structural.has(item.kind)),
  };
  const built = frame.scatter.filter((item) => structural.has(item.kind));
  let measured: SettlementMeasurement = {
    structures: built.length,
    kinds: new Set(built.map((item) => item.kind)).size,
    pixels: 0,
    drawCalls: 0,
    drawCallsBare: 0,
    withMs: 0,
    withoutMs: 0,
    timedFrames: 0,
    pavement: NO_PAVEMENT,
    slopedOnTheHill: 0,
    slopedDrawn: 0,
  };
  countingDrawCalls((calls) => {
    const view = threeGameRenderer.create(canvas, NO_RIDER_SHADOWS);
    view.resize(600, 400);
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    if (gl === null) {
      view.destroy();
      return;
    }
    const drawn = (scene: SceneFrame): readonly [Uint8Array, number] => {
      view.render(scene);
      const before = calls();
      view.render(scene);
      return [readRegion(gl, 0, 0, canvas.width, canvas.height), calls() - before];
    };
    const [present, drawCalls] = drawn(frame);
    const [absent, drawCallsBare] = drawn(bare);
    const framesDrawn: number[] = [];
    const timed = (scene: SceneFrame): number => {
      for (let index = 0; index < 5; index += 1) view.render(scene);
      awaitTheGpu(gl);
      const { ms, timedFrames } = publishedMean(calls, gl, () => {
        view.render(scene);
      });
      framesDrawn.push(timedFrames);
      return ms;
    };
    const rounds = [timed(frame), timed(bare), timed(bare), timed(frame)];
    measured = {
      ...measured,
      pixels: shadingAcross(present, absent).pixels,
      drawCalls,
      drawCallsBare,
      withMs: ((rounds[0] ?? 0) + (rounds[3] ?? 0)) / 2,
      withoutMs: ((rounds[1] ?? 0) + (rounds[2] ?? 0)) / 2,
      timedFrames: Math.min(...framesDrawn),
    };
    view.destroy();
  });
  // #1535, on a view of its own: `pavementProbe` counts its own draw calls.
  const pavementCanvas = document.createElement('canvas');
  pavementCanvas.width = 600;
  pavementCanvas.height = 400;
  const pavementView = threeGameRenderer.create(pavementCanvas, NO_RIDER_SHADOWS);
  pavementView.resize(600, 400);
  const pavementGl = pavementCanvas.getContext('webgl2');
  if (pavementGl !== null) {
    measured = { ...measured, pavement: pavementProbe(pavementView, pavementGl, pavementCanvas) };
    // #4774, through the same view: one frame on a hill.
    const hillProfile = hillRoute();
    const onTheHill = atStartLine(hillProfile);
    const hill = sceneFrame({
      profile: hillProfile,
      origin: corridorOrigin(hillProfile),
      state: { ...onTheHill, ride: { ...onTheHill.ride, distance: metres(1_250) } },
    });
    const slopes = hill.scatterSlopes ?? [];
    const slopedOnTheHill = hill.scatter.filter((_, at) => (slopes[at] ?? 0) !== 0).length;
    pavementView.render(hill);
    measured = { ...measured, slopedOnTheHill, slopedDrawn: slopedSceneryOf(pavementView) };
  }
  pavementView.destroy();
  return measured;
}

/** What {@link pavementProbe} publishes — #1535. */
interface PavementMeasurement {
  /** Pavement triangles the view drew beside a village, and in open country — the control. */
  readonly triangles: number;
  readonly trianglesOpen: number;
  /** Draw calls on the village frame with the pavements, and with them switched off. */
  readonly drawCalls: number;
  readonly drawCallsOff: number;
  /**
   * The mean colour of a 3 × 3 square at a known point on a pavement, drawn,
   * and with the pavements switched off — when the same square must read
   * whatever is under it, or the probe was never reading the pavement.
   */
  readonly onRgb: readonly number[];
  readonly offRgb: readonly number[];
  /**
   * #1565: the village's crossroads — the side roads' triangles, the draw
   * calls with them and switched off, whether they wear the road's material,
   * and a point on one, drawn and switched off.
   */
  readonly sideRoads: {
    readonly triangles: number;
    readonly drawCalls: number;
    readonly drawCallsOff: number;
    readonly sameMaterial: boolean;
    readonly onRgb: readonly number[];
    readonly offRgb: readonly number[];
  };
  /**
   * #1564: the front paths of the village frame, read back off the drawn
   * pavement mesh and each put on the plot it stands in, from the village's
   * layout: how many plots are built, how many of those hold exactly one
   * path, how many paths stand anywhere else; how many are drawn with the
   * paths switched off (the control); and the draw calls with them off, which
   * must be the same — they are merged into the pavements' one call.
   */
  readonly doorPaths: {
    readonly built: number;
    readonly withOne: number;
    readonly elsewhere: number;
    readonly drawnOff: number;
    readonly drawCallsOff: number;
  };
  /** #1536: what stands on the pavements, on the same frames. */
  readonly furniture: {
    /** Pieces of each kind drawn beside the village, and in open country — the control. */
    readonly counts: Readonly<Record<FurnitureKind, number>>;
    readonly countsOpen: Readonly<Record<FurnitureKind, number>>;
    /** Draw calls on the village frame with the furniture, and with it switched off. */
    readonly drawCalls: number;
    readonly drawCallsOff: number;
    /** Pixels the furniture changes, against the same frame with it switched off. */
    readonly pixels: number;
  };
}

/** No piece of any kind. */
const NO_FURNITURE: Readonly<Record<FurnitureKind, number>> = {
  'lamp-post': 0,
  bollard: 0,
  bench: 0,
  bin: 0,
};

/** What {@link pavementProbe} reports when it did not run. */
const NO_PAVEMENT: PavementMeasurement = {
  triangles: 0,
  trianglesOpen: 0,
  drawCalls: 0,
  drawCallsOff: 0,
  onRgb: [],
  offRgb: [],
  sideRoads: {
    triangles: 0,
    drawCalls: 0,
    drawCallsOff: 0,
    sameMaterial: false,
    onRgb: [],
    offRgb: [],
  },
  doorPaths: { built: 0, withOne: 0, elsewhere: 0, drawnOff: 0, drawCallsOff: 0 },
  furniture: {
    counts: NO_FURNITURE,
    countsOpen: NO_FURNITURE,
    drawCalls: 0,
    drawCallsOff: 0,
    pixels: 0,
  },
};

/**
 * Where a pavement probe reads, along the road: the built plot on the road's
 * LEFT nearest the middle of that side's built plots, of the first village
 * with three of them — and since #1565 never the village's middle plot, which
 * is its crossroads, where the pavement is broken for the side road's mouth.
 */
function pavedPlotAlong(
  villages: readonly (ReturnType<typeof siteAt> | undefined)[],
  seed: number,
): { readonly along: number; readonly site: NonNullable<ReturnType<typeof siteAt>> } | undefined {
  for (const site of villages) {
    if (site === undefined) continue;
    const left = villagePlots(seed, site)
      .filter((plot) => plot.side === -1)
      .map((plot) => plot.along);
    if (left.length < 3) continue;
    const middle = (Math.min(...left) + Math.max(...left)) / 2;
    const away = left
      .filter((along) => Math.abs(along - site.centre) >= PLOT_METRES - 1)
      .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
    if (away[0] !== undefined) return { along: away[0], site };
  }
  return undefined;
}

/**
 * #1535: a village's pavement, drawn by `view` in whichever world it draws.
 * The point read is on the road's LEFT, away from the rider, in the middle of
 * the pavement and of that side's built plots — known from the village's
 * layout (`settlements.ts` §`villagePlots`), not from the mesh that is being
 * tested — 25 m up the road from the camera's centreline.
 */
function pavementProbe(
  view: ReturnType<typeof threeGameRenderer.create>,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
): PavementMeasurement {
  const profile = northRouteForHarness();
  const origin = corridorOrigin(profile);
  const seed = scatterSeed(profile);
  const { sites } = siteSpacing(profile);
  const villages = [...Array(sites).keys()]
    .map((index) => siteAt(profile, seed, index))
    .filter((site) => site?.kind === 'village');
  const paved = pavedPlotAlong(villages, seed);
  if (paved === undefined) return NO_PAVEMENT;
  const middle = paved.along;
  const start = atStartLine(profile);
  const frameAt = (distance: number): SceneFrame =>
    sceneFrame({
      profile,
      origin,
      state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
    });
  // The camera's centreline is a few metres behind the rider: 25 m ahead of
  // it is about 20 m past the rider, the middle of the side's plots.
  const village = frameAt(middle - 20);
  const road = onTheRoad(village, 25, -(KERB_LATERAL_METRES + PAVEMENT_WIDTH_METRES / 2));
  const point = { ...road, y: road.y + KERB_HEIGHT_METRES };
  const meanRgb = (): number[] => {
    const centre = pixelFor(village, canvas, point);
    const pixels = readRegion(gl, Math.round(centre.x) - 1, Math.round(centre.y) - 1, 3, 3);
    const sums = [0, 0, 0];
    for (let at = 0; at < pixels.length; at += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        sums[channel] = (sums[channel] ?? 0) + (pixels[at + channel] ?? 0);
      }
    }
    return sums.map((sum) => sum / 9);
  };
  let measured = NO_PAVEMENT;
  countingDrawCalls((calls) => {
    const drawn = (): number => {
      view.render(village);
      const before = calls();
      view.render(village);
      return calls() - before;
    };
    const drawCalls = drawn();
    const onRgb = meanRgb();
    const triangles = pavementTrianglesOf(view);
    // #1536: the furniture on the same frame, and the same frame without it.
    const counts = furnitureCountsOf(view);
    const present = readRegion(gl, 0, 0, canvas.width, canvas.height);
    furnitureShownOf(view, false);
    const furnitureDrawCallsOff = drawn();
    const absent = readRegion(gl, 0, 0, canvas.width, canvas.height);
    furnitureShownOf(view, true);
    pavementsShownOf(view, false);
    const drawCallsOff = drawn();
    const offRgb = meanRgb();
    pavementsShownOf(view, true);
    // #1564: the front paths on the same frame, each put on its plot from the
    // villages' layout — never from the streets under test.
    const doorPaths = doorPathsOnPlots(villages, seed, paved.site, drawn, view);
    // #1565: the village's crossroads, 30 m up the road, in the road's own
    // material and one call. The point read is 12 m out on its LEFT arm — on
    // the side road, from the village's centre and the road's frame; its
    // height is the side road's own, read off the mesh under test.
    const crossroads = frameAt(paved.site.centre - 30);
    const sideCalls = (): number => {
      view.render(crossroads);
      const before = calls();
      view.render(crossroads);
      return calls() - before;
    };
    const sideDrawCalls = sideCalls();
    const meshes = sideRoadMeshOf(view);
    const sideTriangles =
      meshes?.sideRoads.visible === true ? (meshes.sideRoads.geometry.index?.count ?? 0) / 3 : 0;
    const sameMaterial = meshes !== undefined && meshes.sideRoads.material === meshes.road.material;
    const at = drawnRoadFrame(profile, origin, paved.site.centre);
    let sideRgb: number[] = [];
    let sideOffRgb: number[] = [];
    let sideDrawCallsOff = Number.NaN;
    if (at !== undefined && meshes !== undefined) {
      const x = at.x - at.normalX * 12;
      const z = at.z - at.normalZ * 12;
      const positions = meshes.sideRoads.geometry.getAttribute('position');
      let y = 0;
      let nearest = Number.POSITIVE_INFINITY;
      for (let vertex = 0; vertex < (positions?.count ?? 0); vertex += 1) {
        const gap = Math.hypot(positions.getX(vertex) - x, positions.getZ(vertex) - z);
        if (gap < nearest) {
          nearest = gap;
          y = positions.getY(vertex);
        }
      }
      const meanAt = (): number[] => {
        const centre = pixelFor(crossroads, canvas, { x, y, z });
        const pixels = readRegion(gl, Math.round(centre.x) - 1, Math.round(centre.y) - 1, 3, 3);
        const sums = [0, 0, 0];
        for (let each = 0; each < pixels.length; each += 4) {
          for (let channel = 0; channel < 3; channel += 1) {
            sums[channel] = (sums[channel] ?? 0) + (pixels[each + channel] ?? 0);
          }
        }
        return sums.map((sum) => sum / 9);
      };
      sideRgb = meanAt();
      sideRoadsShownOf(view, false);
      sideDrawCallsOff = sideCalls();
      sideOffRgb = meanAt();
      sideRoadsShownOf(view, true);
    }
    // The control: open country, a frame whose whole corridor touches no
    // village — found from the sites, not from the streets.
    const open = [...Array(120).keys()]
      .map((step) => step * 50)
      .find((distance) =>
        villages.every(
          (site) =>
            site === undefined ||
            site.centre + site.half + PLOT_METRES < distance - 100 ||
            site.centre - site.half - PLOT_METRES > distance + 500,
        ),
      );
    let trianglesOpen = Number.NaN;
    let countsOpen: Readonly<Record<FurnitureKind, number>> = {
      'lamp-post': Number.NaN,
      bollard: Number.NaN,
      bench: Number.NaN,
      bin: Number.NaN,
    };
    if (open !== undefined) {
      view.render(frameAt(open));
      trianglesOpen = pavementTrianglesOf(view);
      countsOpen = furnitureCountsOf(view);
    }
    measured = {
      triangles,
      trianglesOpen,
      drawCalls,
      drawCallsOff,
      onRgb,
      offRgb,
      sideRoads: {
        triangles: sideTriangles,
        drawCalls: sideDrawCalls,
        drawCallsOff: sideDrawCallsOff,
        sameMaterial,
        onRgb: sideRgb,
        offRgb: sideOffRgb,
      },
      doorPaths,
      furniture: {
        counts,
        countsOpen,
        drawCalls,
        drawCallsOff: furnitureDrawCallsOff,
        pixels: shadingAcross(present, absent).pixels,
      },
    };
  });
  return measured;
}

/**
 * #1564: the front paths `view` drew on its last frame — read back off the
 * drawn pavement mesh (`three-renderer.ts` §`doorPathsDrawnOf`) — each put on
 * the plot it stands in from the villages' layout: a plot is
 * `settlements.ts` §`PLOT_METRES` of road, from the village's first, on the
 * side the path is. Then the same frame, `drawn` again with the paths
 * switched off: what is drawn then, and its draw calls.
 */
function doorPathsOnPlots(
  villages: readonly (ReturnType<typeof siteAt> | undefined)[],
  seed: number,
  site: NonNullable<ReturnType<typeof siteAt>>,
  drawn: () => number,
  view: ReturnType<typeof threeGameRenderer.create>,
): PavementMeasurement['doorPaths'] {
  const profile = northRouteForHarness();
  const origin = corridorOrigin(profile);
  const slot = (wrappedSite: number, plot: number, side: number): string =>
    `${String(wrappedSite)} ${String(plot)} ${String(side)}`;
  const built = new Set<string>();
  for (const village of villages) {
    if (village === undefined) continue;
    const first = village.centre - village.half;
    for (const plot of villagePlots(seed, village)) {
      built.add(
        slot(village.wrappedSite, Math.round((plot.along - first) / PLOT_METRES), plot.side),
      );
    }
  }
  const counts = new Map<string, number>();
  let elsewhere = 0;
  // The frame drawn as it is, so the mesh read is this frame's.
  drawn();
  for (const path of doorPathsDrawnOf(view)) {
    const near = nearestOnDrawnRoad(profile, origin, path.x, path.z, 40);
    const village = villages.find(
      (each) =>
        each !== undefined &&
        near !== undefined &&
        Math.abs(near.along - each.centre) <= each.half + PLOT_METRES / 2,
    );
    if (near === undefined || village === undefined) {
      elsewhere += 1;
      continue;
    }
    const plot = Math.round((near.along - (village.centre - village.half)) / PLOT_METRES);
    const key = slot(village.wrappedSite, plot, Math.sign(near.lateral));
    if (!built.has(key)) elsewhere += 1;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const mine = villagePlots(seed, site);
  const withOne = mine.filter((plot) => {
    const key = slot(
      site.wrappedSite,
      Math.round((plot.along - (site.centre - site.half)) / PLOT_METRES),
      plot.side,
    );
    return counts.get(key) === 1;
  }).length;
  doorPathsShownOf(view, false);
  const drawCallsOff = drawn();
  const drawnOff = doorPathsDrawnOf(view).length;
  doorPathsShownOf(view, true);
  drawn();
  return { built: mine.length, withOne, elsewhere, drawnOff, drawCallsOff };
}

/** What {@link mappedPavementProbe} publishes — #1551. */
interface MappedPavementMeasurement {
  /** What `pavementSides` said at the probe's stretch: `right`, or the probe proves nothing. */
  readonly sideAtProbe: string;
  /** The right-hand probe: with the mapped sidewalk, and with the pavements switched off. */
  readonly rightMapped: readonly number[];
  readonly rightOff: readonly number[];
  /**
   * The left-hand probe: with the mapped sidewalk; with no corridor at all —
   * #1535's own sides, the `-pavement-data` control; and switched off.
   */
  readonly leftMapped: readonly number[];
  readonly leftProcedural: readonly number[];
  readonly leftOff: readonly number[];
}

const NO_MAPPED_PAVEMENT: MappedPavementMeasurement = {
  sideAtProbe: '',
  rightMapped: [],
  rightOff: [],
  leftMapped: [],
  leftProcedural: [],
  leftOff: [],
};

/**
 * #1551: #1535's village, with a corridor whose one footway is a sidewalk 6 m
 * to the road's RIGHT for 300 m through it, every tile read. Two probes at
 * the pavement's middle 25 m up the road, either side of it — the left one at
 * {@link pavementProbe}'s point, where #1535 alone lays a pavement. The
 * corridor goes into `sceneFrame` as a ride's does, as `worldCorridor`.
 *
 * ⚠️ The corridor is built here rather than read from an archive
 * (`corridor.browser.spec.ts` reads #1539's archive end to end): what is
 * measured is the side the pavement is drawn on from a known sidewalk.
 * The control is the same frame with no corridor, which is what the issue's
 * `&levers=-pavement-data` asks for: #1535's own sides.
 */
function mappedPavementProbe(
  view: ReturnType<typeof threeGameRenderer.create>,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
): MappedPavementMeasurement {
  const profile = northRouteForHarness();
  const origin = corridorOrigin(profile);
  const seed = scatterSeed(profile);
  const { sites } = siteSpacing(profile);
  const paved = pavedPlotAlong(
    [...Array(sites).keys()]
      .map((index) => siteAt(profile, seed, index))
      .filter((site) => site?.kind === 'village'),
    seed,
  );
  if (paved === undefined) return NO_MAPPED_PAVEMENT;
  const middle = paved.along;
  const line: number[] = [];
  for (let along = middle - 150; along <= middle + 150; along += 10) {
    const road = drawnRoadFrame(profile, origin, along);
    if (road === undefined) continue;
    line.push(road.x + road.normalX * 6, road.z + road.normalZ * 6);
  }
  const corridor: WorldCorridor = {
    routeId: 'harness-1551',
    origin,
    covered: () => true,
    // #1546's land-class mask is not under test here: no boxes.
    coveredBoxes: [],
    landUse: [],
    buildings: [],
    paths: [{ kind: 'path', kindDetail: 'sidewalk', line: Float32Array.from(line) }],
    streets: [],
  };
  const start = atStartLine(profile);
  const frameWith = (worldCorridor: WorldCorridor | undefined): SceneFrame =>
    sceneFrame({
      profile,
      origin,
      state: { ...start, ride: { ...start.ride, distance: metres(middle - 20) } },
      ...(worldCorridor === undefined ? {} : { worldCorridor }),
    });
  const mapped = frameWith(corridor);
  const procedural = frameWith(undefined);
  const lateral = KERB_LATERAL_METRES + PAVEMENT_WIDTH_METRES / 2;
  // ONE render a state, both probes read off it: this load is within seconds
  // of its budget on the runner (`paysForTheLoad`), and a render is ~0.3 s there.
  const probes = (frame: SceneFrame): { right: number[]; left: number[] } => {
    view.render(frame);
    const meanAt = (across: number): number[] => {
      const road = onTheRoad(frame, 25, across);
      const centre = pixelFor(frame, canvas, { ...road, y: road.y + KERB_HEIGHT_METRES });
      const pixels = readRegion(gl, Math.round(centre.x) - 1, Math.round(centre.y) - 1, 3, 3);
      const sums = [0, 0, 0];
      for (let at = 0; at < pixels.length; at += 4) {
        for (let channel = 0; channel < 3; channel += 1) {
          sums[channel] = (sums[channel] ?? 0) + (pixels[at + channel] ?? 0);
        }
      }
      return sums.map((sum) => sum / 9);
    };
    return { right: meanAt(lateral), left: meanAt(-lateral) };
  };
  const withMap = probes(mapped);
  const ownSides = probes(procedural);
  pavementsShownOf(view, false);
  const off = probes(mapped);
  pavementsShownOf(view, true);
  return {
    sideAtProbe: pavementSides(corridor, profile, origin).sideAt(middle),
    rightMapped: withMap.right,
    rightOff: off.right,
    leftMapped: withMap.left,
    leftProcedural: ownSides.left,
    leftOff: off.left,
  };
}

/** What {@link peopleProbe} publishes — #1541. */
interface PeopleMeasurement {
  /**
   * How far outside the carriageway's edge the nearest drawn person's
   * shoulder stood, metres — negative is over the kerb line — at the worst
   * second the probe found, read back off what the view DREW: with the rule,
   * and with it off (the control, `peopleOnTheRoad`).
   */
  readonly clearance: number;
  readonly clearanceOff: number;
  /** The people the view drew at those two seconds: those at a nearer level at all, and those at the farthest alone. */
  readonly drawn: readonly number[];
  readonly drawnOff: readonly number[];
  /** The draw calls a frame with people near and far makes, less the same frame with the people switched off. */
  readonly drawCalls: number;
  /** The triangles that frame's people submit, and the bytes of their three tables together, read off the belt. */
  readonly triangles: number;
  readonly animationBytes: number;
  /**
   * The owner's request of 2026-11-18, read off the belt: how many different
   * bodies its model holds, and how many of them the people the view drew
   * near at the probe's second are between them — a street is not one person
   * repeated.
   */
  readonly bodies: number;
  readonly bodiesWorn: number;
  /**
   * How many pixels of a box around the nearest body in frame, and around the
   * nearest one at the farthest level alone, change when the people are switched off: what is drawn
   * is a person, at the place `people.ts` put them.
   */
  readonly bodyPixels: number;
  readonly farPixels: number;
  /**
   * The bodies' fragment shaders as the GPU was handed them
   * (`peopleBodyFragmentsOf`): how many, how many of them are FLAT_SHADED —
   * the owner's look of PR #1615, every triangle lit as a facet — and how many
   * carry the bodies' own colour splice, which says the read is of THEIR
   * program and not of something else's.
   */
  readonly bodyFragments: number;
  readonly bodyFragmentsFlat: number;
  readonly bodyFragmentsSpliced: number;
}

const NO_PEOPLE_MEASURED: PeopleMeasurement = {
  clearance: Number.NaN,
  clearanceOff: Number.NaN,
  drawn: [],
  drawnOff: [],
  drawCalls: -1,
  triangles: -1,
  animationBytes: -1,
  bodies: -1,
  bodiesWorn: -1,
  bodyPixels: -1,
  farPixels: -1,
  bodyFragments: -1,
  bodyFragmentsFlat: -1,
  bodyFragmentsSpliced: -1,
};

/**
 * #1541: people on #1535's village and #1551's mapped sidewalks, drawn. The
 * corridor maps a sidewalk 6 m to the road's right through the village, as
 * #1551's probe does, and one 3.6 m to its LEFT — off the carriageway, which
 * #1551's network keeps, but close enough that a person's shoulder walking it
 * is over the kerb line. The rider is 20 m short of the village's middle.
 *
 * - **"no pedestrian is ever inside the carriageway"**: of 40 seconds of the
 *   ride, the one where a placed person comes nearest the road is drawn, and
 *   every person the view DREW (`peopleDrawnOf`) is
 *   held clear of every stretch of the drawn road by the road's half-width
 *   and a person's half-width. The control: the same frames with the rule off
 *   (`peopleOnTheRoad`), where the kerbside sidewalk puts a shoulder over it.
 * - **one draw call**: the frame less the same frame with the people
 *   switched off, at a second with people near and far both in view.
 * - **what is drawn is a person**: the pixels around the nearest person's and
 *   the nearest far person's middle, in a frame with no scenery to hide them,
 *   change when the people are switched off.
 */
function peopleProbe(
  view: ReturnType<typeof threeGameRenderer.create>,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
): PeopleMeasurement {
  const profile = northRouteForHarness();
  const origin = corridorOrigin(profile);
  const seed = scatterSeed(profile);
  const { sites } = siteSpacing(profile);
  const paved = pavedPlotAlong(
    [...Array(sites).keys()]
      .map((index) => siteAt(profile, seed, index))
      .filter((site) => site?.kind === 'village'),
    seed,
  );
  if (paved === undefined) return NO_PEOPLE_MEASURED;
  const middle = paved.along;
  const line = (offset: number): Float32Array => {
    const points: number[] = [];
    for (let along = middle - 150; along <= middle + 150; along += 10) {
      const road = drawnRoadFrame(profile, origin, along);
      if (road === undefined) continue;
      points.push(road.x + road.normalX * offset, road.z + road.normalZ * offset);
    }
    return Float32Array.from(points);
  };
  const corridor: WorldCorridor = {
    routeId: 'harness-1541',
    origin,
    covered: () => true,
    coveredBoxes: [],
    landUse: [],
    buildings: [],
    paths: [
      { kind: 'path', kindDetail: 'sidewalk', line: line(6) },
      { kind: 'path', kindDetail: 'sidewalk', line: line(-3.6) },
    ],
    streets: [],
  };
  const start = atStartLine(profile);
  const frameAt = (second: number, onTheRoad: boolean): SceneFrame =>
    sceneFrame({
      profile,
      origin,
      state: {
        ...start,
        ride: { ...start.ride, distance: metres(middle - 20) },
        elapsed: seconds(second),
        ridden: seconds(second),
      },
      worldCorridor: corridor,
      people: PEOPLE_NEAR_MAX,
      peopleOnTheRoad: onTheRoad,
    });
  const shoulderClear = (x: number, z: number): number =>
    distanceToDrawnRoad(profile, origin, x, z, 30) -
    ROAD_WIDTH_METRES / 2 -
    PERSON_HALF_WIDTH_METRES;
  // The second whose PLACED people come nearest the road, each way.
  const worst = (onTheRoad: boolean): number => {
    let found = 0;
    let least = Number.POSITIVE_INFINITY;
    for (let second = 0; second < 240; second += 6) {
      const people = builtSceneFrame({
        profile,
        origin,
        state: {
          ...start,
          ride: { ...start.ride, distance: metres(middle - 20) },
          elapsed: seconds(second),
          ridden: seconds(second),
        },
        worldCorridor: corridor,
        people: PEOPLE_NEAR_MAX,
        peopleOnTheRoad: onTheRoad,
      }).people;
      for (const person of [...(people?.near ?? []), ...(people?.far ?? [])]) {
        const clear = shoulderClear(person.x, person.z);
        if (clear < least) {
          least = clear;
          found = second;
        }
      }
    }
    return found;
  };
  // Which of the model's bodies the people drawn near were, over every frame read.
  const worn = new Set<number>();
  // What the view DREW at a second: its people's least clearance, and how many.
  const drawnAt = (frame: SceneFrame): { clearance: number; drawn: number[] } => {
    view.render(frame);
    const drawn = peopleDrawnOf(view);
    for (const { body } of drawn?.near ?? []) worn.add(body);
    const all = [...(drawn?.near ?? []), ...(drawn?.far ?? [])];
    return {
      clearance: Math.min(...all.map((person) => shoulderClear(person.x, person.z))),
      drawn: [drawn?.near.length ?? 0, drawn?.far.length ?? 0],
    };
  };
  // #5034: as a crowd, whom nobody is left out of for being like another, so that
  // the one nearest the road is drawn: where people are is the rule's either way.
  const crowd = (frame: SceneFrame): SceneFrame => {
    const all = (people: readonly Person[] = []) =>
      people.map((person): Person => ({ ...person, on: 'spectator' }));
    return frame.people === undefined
      ? frame
      : {
          ...frame,
          people: { ...frame.people, near: all(frame.people.near), far: all(frame.people.far) },
        };
  };
  const ruled = drawnAt(crowd(frameAt(worst(false), false)));
  const control = drawnAt(crowd(frameAt(worst(true), true)));

  // A second with people near and far both in view, for the calls and the pixels.
  let busy = frameAt(0, false);
  for (let second = 0; second < 240; second += 6) {
    const frame = frameAt(second, false);
    if ((frame.people?.near.length ?? 0) > 0 && (frame.people?.far.length ?? 0) > 0) {
      busy = frame;
      break;
    }
  }
  let drawCalls = 0;
  countingNonEmptyDrawCalls((calls) => {
    view.render(busy);
    const before = calls();
    view.render(busy);
    const withPeople = calls() - before;
    peopleShownOf(view, false);
    view.render(busy);
    const afterOff = calls();
    view.render(busy);
    drawCalls = withPeople - (calls() - afterOff);
    peopleShownOf(view, true);
  });
  // The pixels, with no scenery in front of anybody.
  const bare: SceneFrame = { ...busy, scatter: [], billboards: [] };
  const box = (
    person: { readonly x: number; readonly y: number; readonly z: number; readonly height: number },
    half: number,
  ): { x: number; y: number; width: number; height: number } => {
    const middle = pixelFor(bare, canvas, { ...person, y: person.y + person.height * 0.6 });
    const size = half * 2 + 1;
    return {
      x: Math.max(0, Math.round(middle.x) - half),
      y: Math.max(0, Math.round(middle.y) - half),
      width: size,
      height: size,
    };
  };
  const inFrame = (person: { readonly x: number; readonly y: number; readonly z: number }) => {
    // In front of the camera, and inside the picture with a margin.
    const ahead =
      (person.x - bare.camera.x) * bare.camera.headingX +
      (person.z - bare.camera.z) * bare.camera.headingZ;
    if (ahead < 3) return false;
    const at = pixelFor(bare, canvas, { ...person, y: person.y + 1 });
    return at.x > 8 && at.x < canvas.width - 8 && at.y > 8 && at.y < canvas.height - 8;
  };
  const body = bare.people?.near.find(inFrame);
  const distant = bare.people?.far.find(inFrame);
  const changed = (
    where: { x: number; y: number; width: number; height: number } | undefined,
  ): number => {
    if (where === undefined) return -1;
    view.render(bare);
    const on = readRegion(gl, where.x, where.y, where.width, where.height);
    peopleShownOf(view, false);
    view.render(bare);
    const off = readRegion(gl, where.x, where.y, where.width, where.height);
    peopleShownOf(view, true);
    let count = 0;
    for (let at = 0; at < on.length; at += 4) {
      const apart = Math.max(
        Math.abs((on[at] ?? 0) - (off[at] ?? 0)),
        Math.abs((on[at + 1] ?? 0) - (off[at + 1] ?? 0)),
        Math.abs((on[at + 2] ?? 0) - (off[at + 2] ?? 0)),
      );
      if (apart > 6) count += 1;
    }
    return count;
  };
  const bodyPixels = changed(body === undefined ? undefined : box(body, 6));
  const farPixels = changed(distant === undefined ? undefined : box(distant, 3));
  view.render(busy);
  const belt = peopleDrawnOf(view);
  const fragments = peopleBodyFragmentsOf(view);
  return {
    clearance: ruled.clearance,
    clearanceOff: control.clearance,
    drawn: ruled.drawn,
    drawnOff: control.drawn,
    drawCalls,
    triangles: belt?.triangles ?? -1,
    animationBytes: belt?.animationBytes ?? -1,
    bodies: belt?.bodies ?? -1,
    bodiesWorn: worn.size,
    bodyPixels,
    farPixels,
    bodyFragments: fragments.length,
    bodyFragmentsFlat: fragments.filter((source) => source.includes('#define FLAT_SHADED')).length,
    bodyFragmentsSpliced: fragments.filter((source) => source.includes('vOylColour')).length,
  };
}

/** What {@link sceneryCyclistsProbe} publishes — #2722. */
interface SceneryCyclistsMeasurement {
  /** How many cyclists the view drew over the frames the probe rode, and the kinds their frames carried. */
  readonly drawn: number;
  readonly kinds: readonly string[];
  /** How many drawn bicycles stood on the wrong side of the drawn road: an oncoming one right of its centre, any other left. */
  readonly wrongSide: number;
  /**
   * The least distance across the road, metres, between a drawn cyclist's
   * bicycle and the drawn rider's, of those level with the rider — within a
   * bicycle's length along the road, where two bicycles nearer than a
   * handlebar across would be drawn through each other — and how many such
   * were drawn; with the clearance and without it (the control, each of the
   * same cyclists drawn in its own lane).
   */
  readonly leastLevelGap: number;
  readonly level: number;
  readonly leastLevelGapInLane: number;
  /** The most a drawn body stood off its own drawn bicycle, metres: nought when each body sits on its bicycle. */
  readonly bodyOffBicycle: number;
  /**
   * Cyclists drawn on the same frames in a lap race, a Delivery round, and
   * with the people switched off. #4363: not beside the pacer, which has them.
   */
  readonly drawnInRaceModes: number;
  readonly drawnPeopleOff: number;
  /**
   * The draw calls a frame with cyclists in view makes over the same frame
   * without them: with people on the pavements, and with nobody there; and
   * the triangles each cyclist adds.
   */
  readonly drawCalls: number;
  readonly drawCallsAlone: number;
  readonly triangles: number;
  /** How many pixels round the nearest cyclist in frame change when the frame carries none. */
  readonly pixels: number;
}

const NO_SCENERY_CYCLISTS: SceneryCyclistsMeasurement = {
  drawn: -1,
  kinds: [],
  wrongSide: -1,
  leastLevelGap: Number.NaN,
  level: -1,
  leastLevelGapInLane: Number.NaN,
  bodyOffBicycle: Number.NaN,
  drawnInRaceModes: -1,
  drawnPeopleOff: -1,
  drawCalls: -1,
  drawCallsAlone: -1,
  triangles: -1,
  pixels: -1,
};

/**
 * #2722: the scenery cyclists, read back off what the view DREW. A winding
 * road (`route-fixtures-testing.ts` §`windingRoute`) is ridden a metre at a
 * time without drawing, to find the frames where a cyclist is level with the
 * rider; each is then built by `sceneFrame`, drawn, and read back
 * (`sceneryCyclistsDrawnOf`):
 *
 * - **"never on the wrong side"**: each drawn bicycle's side of the drawn
 *   road, against its frame's kind;
 * - **"never overlapping the rider"**: the least plan distance between a
 *   drawn bicycle level with the rider and the rider's own drawn bicycle —
 *   and the control, the same frames with every cyclist moved back into its
 *   lane, which must come nearer;
 * - **one body on each bicycle**, and **none in a race, beside the pacer, or
 *   with the people off**;
 * - **the cost**: the calls and triangles a frame with cyclists adds over the
 *   same frame with none, and the pixels round the nearest one in frame.
 */
function sceneryCyclistsProbe(
  view: ReturnType<typeof threeGameRenderer.create>,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  /** The view's size, which it is put back to before a pixel is read. */
  size: { readonly width: number; readonly height: number },
): SceneryCyclistsMeasurement {
  const profile = windingRoute(12_000);
  const origin = corridorOrigin(profile);
  const seed = scatterSeed(profile);
  const town = townAt(profile, seed, NO_URBAN_CLASS);
  const start = atStartLine(profile);
  const inputAt = (along: number, extra: Partial<SceneInput> = {}): SceneInput => ({
    profile,
    origin,
    state: {
      ...start,
      ride: { speed: metresPerSecond(8), distance: metres(along) },
      ridden: seconds(along / 8),
      elapsed: seconds(along / 8),
    },
    people: PEOPLE_NEAR_MAX,
    sceneryCyclists: true,
    ...extra,
  });
  // Found without drawing: the frames where a cyclist level with the rider
  // would be drawn nearer them than the clearance if it kept its lane, and
  // for each kind the first frame with one of it a little way off in view.
  const levelAt: number[] = [];
  const ofKind = new Map<string, number>();
  for (let along = 0; along <= profile.totalDistance; along += 1) {
    if (levelAt.length >= 6 && ofKind.size === 3) break;
    const input = inputAt(along);
    const rider = drawnRiderDistance(input);
    const corridor = roadCorridor(profile, origin, rider);
    const own = placedRiders(input, corridor)[0];
    if (own === undefined) continue;
    const inReach = cyclistsInReach(profile, seed, town, rider);
    const through = inReach.some(
      (each) =>
        Math.abs(each.along - rider) < BICYCLE_LENGTH_METRES &&
        Math.abs(each.encounter.lane - own.lateral) < CLEAR_METRES - 0.2,
    );
    if (through && levelAt.length < 6 && levelAt.every((seen) => along - seen > 20)) {
      levelAt.push(along);
    }
    for (const each of inReach) {
      const off = Math.abs(each.along - rider);
      if (off > 15 && off < 40 && !ofKind.has(each.encounter.kind)) {
        ofKind.set(each.encounter.kind, along);
      }
    }
  }
  if (levelAt.length === 0 || ofKind.size === 0) return NO_SCENERY_CYCLISTS;
  const kinds = new Set<string>();
  let drawn = 0;
  let wrongSide = 0;
  let level = 0;
  let leastLevelGap = Number.POSITIVE_INFINITY;
  let leastLevelGapInLane = Number.POSITIVE_INFINITY;
  let bodyOffBicycle = 0;
  // What the view drew of a frame: each bicycle's side, each body on its
  // bicycle, and how near the rider's bicycle those level with it are.
  const read = (frame: SceneFrame, inLane: boolean): void => {
    view.render(frame);
    const back = sceneryCyclistsDrawnOf(view);
    if (back === undefined || back.rider === undefined) return;
    const rider = back.rider;
    const riderNear = nearestOnDrawnRoad(profile, origin, rider.x, rider.z, 10);
    back.bicycles.forEach((bicycle, index) => {
      const cyclist = frame.cyclists?.[index];
      if (cyclist === undefined) return;
      const near = nearestOnDrawnRoad(profile, origin, bicycle.x, bicycle.z, 10);
      if (!inLane) {
        drawn += 1;
        kinds.add(cyclist.kind);
        if (near === undefined || (cyclist.kind === 'oncoming') !== near.lateral < 0)
          wrongSide += 1;
        const body = back.bodies[index];
        bodyOffBicycle = Math.max(
          bodyOffBicycle,
          body === undefined
            ? Number.POSITIVE_INFINITY
            : Math.hypot(body.x - bicycle.x, body.y - bicycle.y, body.z - bicycle.z),
        );
      }
      if (near === undefined || riderNear === undefined) return;
      if (Math.abs(near.along - riderNear.along) >= BICYCLE_LENGTH_METRES) return;
      // Level within a bicycle's length: how far apart ACROSS the road.
      const gap = Math.abs(near.lateral - riderNear.lateral);
      if (inLane) leastLevelGapInLane = Math.min(leastLevelGapInLane, gap);
      else {
        level += 1;
        leastLevelGap = Math.min(leastLevelGap, gap);
      }
    });
  };
  const count = (frame: SceneFrame): number => {
    view.render(frame);
    return sceneryCyclistsDrawnOf(view)?.bicycles.length ?? 0;
  };
  let drawnInRaceModes = 0;
  let drawnPeopleOff = 0;
  // #4736: everything down to the pixels round the nearest cyclist is read
  // back off what the view placed and counted, never off a pixel, so it is
  // drawn at a sixteenth of them and the same shape (#644; `drawnUnread`).
  // Some fifty frames of the nightly's longest load.
  view.resize(size.width / 4, size.height / 4);
  for (const along of [...levelAt, ...ofKind.values()]) {
    const frame = builtSceneFrame(inputAt(along));
    read(frame, false);
    // The control: each of the same cyclists moved back into its own lane.
    const lanes = new Map(
      cyclistsInReach(profile, seed, town, drawnRiderDistance(inputAt(along))).map((each) => [
        each.along,
        each.encounter.lane,
      ]),
    );
    const inLane = builtSceneFrame(inputAt(along));
    read(
      {
        ...inLane,
        cyclists: (inLane.cyclists ?? []).map((cyclist) => {
          const road = drawnRoadFrame(profile, origin, cyclist.along);
          const lane = lanes.get(cyclist.along) ?? cyclist.lateral;
          return road === undefined
            ? cyclist
            : {
                ...cyclist,
                x: cyclist.x + road.normalX * (lane - cyclist.lateral),
                z: cyclist.z + road.normalZ * (lane - cyclist.lateral),
              };
        }),
      },
      true,
    );
    drawnInRaceModes += count(builtSceneFrame(inputAt(along, { raceBots: [] })));
    drawnInRaceModes += count(builtSceneFrame(inputAt(along, { steeredLateral: 0 })));
    // Built again: a frame's ground is reused by the next frame built.
    const again = builtSceneFrame(inputAt(along));
    peopleShownOf(view, false);
    drawnPeopleOff += count(again);
    peopleShownOf(view, true);
  }
  // The cost: what a frame with cyclists adds over the same frame with none,
  // counted with the non-empty calls — with somebody on the pavements, whose
  // bodies' call the cyclists share, and with nobody, where it is theirs.
  const cost = (busy: SceneFrame): { calls: number; triangles: number; each: number } => {
    const bare: SceneFrame = { ...busy, cyclists: undefined };
    const measure = (frame: SceneFrame): { calls: number; triangles: number } => {
      let measured = { calls: 0, triangles: 0 };
      view.render(frame);
      countingTriangles((triangles) => {
        countingNonEmptyDrawCalls((calls) => {
          view.render(frame);
          measured = { calls: calls(), triangles: triangles() };
        });
      });
      return measured;
    };
    const withThem = measure(busy);
    const without = measure(bare);
    const triangles = withThem.triangles - without.triangles;
    return {
      calls: withThem.calls - without.calls,
      triangles,
      each: triangles / Math.max(1, busy.cyclists?.length ?? 0),
    };
  };
  let withPeople: { calls: number; triangles: number; each: number } | undefined;
  let alone: { calls: number; triangles: number; each: number } | undefined;
  for (let along = 0; along <= profile.totalDistance && withPeople === undefined; along += 5) {
    const input = inputAt(along);
    const corridor = roadCorridor(profile, origin, drawnRiderDistance(input));
    if (placedCyclists(input, corridor, placedRiders(input, corridor)).length === 0) continue;
    const frame = builtSceneFrame(input);
    if ((frame.people?.near.length ?? 0) === 0) continue;
    withPeople = cost(frame);
    // The same frame with nobody on the pavements.
    alone = cost({ ...frame, people: NO_PEOPLE });
  }
  view.resize(size.width, size.height);
  const aheadAt = ofKind.values().next().value ?? 0;
  const rebuilt = builtSceneFrame(inputAt(aheadAt));
  // The pixels round the nearest cyclist, with no scenery in front of it.
  let pixels = -1;
  const rider = drawnRiderDistance(inputAt(aheadAt));
  const nearest = [...(rebuilt.cyclists ?? [])].sort(
    (a, b) => Math.abs(a.along - rider) - Math.abs(b.along - rider),
  )[0];
  if (nearest !== undefined) {
    const clear: SceneFrame = { ...rebuilt, scatter: [], billboards: [] };
    const middle = pixelFor(clear, canvas, { x: nearest.x, y: nearest.y + 1, z: nearest.z });
    const where = {
      x: Math.max(0, Math.round(middle.x) - 6),
      y: Math.max(0, Math.round(middle.y) - 6),
      width: 13,
      height: 13,
    };
    view.render(clear);
    const on = readRegion(gl, where.x, where.y, where.width, where.height);
    view.render({ ...clear, cyclists: undefined });
    const off = readRegion(gl, where.x, where.y, where.width, where.height);
    pixels = 0;
    for (let at = 0; at < on.length; at += 4) {
      const apart = Math.max(
        Math.abs((on[at] ?? 0) - (off[at] ?? 0)),
        Math.abs((on[at + 1] ?? 0) - (off[at + 1] ?? 0)),
        Math.abs((on[at + 2] ?? 0) - (off[at + 2] ?? 0)),
      );
      if (apart > 6) pixels += 1;
    }
  }
  return {
    drawn,
    kinds: [...kinds].sort(),
    wrongSide,
    leastLevelGap,
    level,
    leastLevelGapInLane,
    bodyOffBicycle,
    drawnInRaceModes,
    drawnPeopleOff,
    drawCalls: withPeople?.calls ?? -1,
    drawCallsAlone: alone?.calls ?? -1,
    triangles: withPeople?.each ?? alone?.each ?? -1,
    pixels,
  };
}

/** What {@link mappedTownProbe} publishes — #1549. */
interface MappedTownMeasurement {
  /** The buildings the belt drew at its last refill: the whole town, and its nearest ten. */
  readonly buildings: number;
  readonly buildingsSmall: number;
  /**
   * The draw calls the mapped buildings added to the frame, counted at the
   * WebGL entry points as #679's are: the frame less the same frame with no
   * mapped buildings in it — with the town, with ten of it, with the town
   * drawn a group a building and surface (the control), and with the
   * `-mapped-buildings` lever off (the control, which must be 0).
   */
  readonly drawCalls: number;
  readonly drawCallsSmall: number;
  readonly drawCallsUnmerged: number;
  readonly drawCallsOff: number;
  /**
   * The mean sRGB of a 3 × 3 square at the centre of a kept footprint's front
   * wall, aimed from its plan's geometry: drawn, and with the lever off.
   */
  readonly wall: readonly number[];
  readonly wallOff: readonly number[];
  /** Whether the wall's probe point is in the frame at all. */
  readonly wallInFrame: boolean;
  /**
   * The fixture wood's footprint: how many plans are kept inside the wood,
   * with the land-class mask and (the control, `-landclass`) without — and
   * the square at its centre with the buildings on and off, both ways.
   */
  readonly woodKept: number;
  readonly woodKeptNoLand: number;
  readonly wood: readonly number[];
  readonly woodOff: readonly number[];
  readonly woodNoLand: readonly number[];
  readonly woodNoLandOff: readonly number[];
  /**
   * #2429: the front wall of the near-row house nearest 1 560 m, 25 m to the
   * right, read from 1 495 m — the end of the chunk a refill at 1 400 m drew
   * — with the town drawn and with `-mapped-buildings`, and whether it is in
   * that frame. 65 m ahead of the rider and 160 m from where the refill was.
   */
  readonly aheadWall: readonly number[];
  readonly aheadWallOff: readonly number[];
  readonly aheadWallInFrame: boolean;
  /** The fastest of three refills of #1540's dense town, ms, in this browser. */
  readonly refillMs: number;
  /** The mean frame time with the town drawn, and with the lever off, ms. */
  readonly frameMs: number;
  readonly frameMsOff: number;
}

const NO_MAPPED_TOWN: MappedTownMeasurement = {
  buildings: 0,
  buildingsSmall: 0,
  drawCalls: 0,
  drawCallsSmall: 0,
  drawCallsUnmerged: 0,
  drawCallsOff: -1,
  wall: [],
  wallOff: [],
  wallInFrame: false,
  woodKept: -1,
  woodKeptNoLand: -1,
  wood: [],
  woodOff: [],
  woodNoLand: [],
  woodNoLandOff: [],
  aheadWall: [],
  aheadWallOff: [],
  aheadWallInFrame: false,
  refillMs: Number.NaN,
  frameMs: Number.NaN,
  frameMsOff: Number.NaN,
};

/**
 * #1549: a town from map data, drawn. 8 × 8 m houses every 12 m in two rows
 * either side of 3 km of level road, all residential, every tile read, and a
 * wood on the left from 1 520 m to 1 620 m with one footprint in it, at
 * 1 545 m, and none of the rows. The rider is at 1 500 m.
 *
 * - **"a mapped town is drawn"**: the kept plan nearest 1 540 m, 25 m to the
 *   right, is probed at the middle of the wall facing the road, a storey up
 *   — the point aimed from the plan's own outline and triangles — with the
 *   town drawn and with `-mapped-buildings` (the lever). The draw calls the
 *   belt adds are counted with the whole town in reach and with its nearest
 *   ten, and with the town drawn a group a building (the control).
 * - **"nothing in the wood"**: the wood's footprint is not kept, and the
 *   square at its front wall — aimed from the plan the control makes of it —
 *   reads the same with the buildings on and off, in a frame with no scenery
 *   (no tree can hide a building there, or stand in for one). The control:
 *   with the frame built with no land-class mask (`-landclass`) it IS kept,
 *   and switching the buildings on changes that square.
 *
 * ⚠️ The corridor is built here rather than read from `?corridor=archive`,
 * as #1551's and #1547's probes build theirs: what is measured is a known
 * town drawn, and #1539's archive fixture holds no town a known distance up
 * a straight road.
 */
function mappedTownProbe(
  view: ReturnType<typeof threeGameRenderer.create>,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
): MappedTownMeasurement {
  const profile = northRoute(3_000, () => 10);
  const origin = corridorOrigin(profile);
  const inWood = (along: number, lateral: number): boolean =>
    lateral < 0 && along >= 1_520 && along <= 1_620;
  const buildings = [];
  for (let along = 50; along < 2_950; along += 12) {
    for (const lateral of [25, 60, -25, -60]) {
      if (inWood(along, lateral)) continue;
      buildings.push(buildingBeside(profile, origin, [rectangleBeside(along, lateral, 8, 8)], 6));
    }
  }
  // The wood's footprint: 45 m up the road, its front wall 25 m to the left.
  const woodFootprint = buildingBeside(profile, origin, [rectangleBeside(1_545, -30, 10, 10)], 6);
  const corridor: WorldCorridor = {
    routeId: 'harness-1549',
    origin,
    covered: () => true,
    coveredBoxes: [{ minX: -1_000, maxX: 1_000, minZ: -500, maxZ: 3_500 }],
    landUse: [
      landBeside(profile, origin, 'landuse', 'residential', 10, 2_990, -100, 100),
      landBeside(profile, origin, 'landuse', 'wood', 1_520, 1_620, -100, -12),
    ],
    buildings: [...buildings, woodFootprint],
    paths: [],
    streets: [],
  };
  const land = landClassMask(corridor);
  const plans = footprintPlans(corridor, land, profile, origin).plans;
  const plansNoLand = footprintPlans(corridor, NO_LAND_CLASS, profile, origin).plans;
  const woodCentre = besideRoad(profile, origin, 1_545, -30);
  const inTheWood = (plan: FootprintPlan): boolean =>
    Math.hypot(plan.centroid.x - woodCentre[0], plan.centroid.z - woodCentre[1]) < 5;
  const wallTarget = besideRoad(profile, origin, 1_540, 25);
  const probed = [...plans].sort(
    (a, b) =>
      Math.hypot(a.centroid.x - wallTarget[0], a.centroid.z - wallTarget[1]) -
      Math.hypot(b.centroid.x - wallTarget[0], b.centroid.z - wallTarget[1]),
  )[0];
  // Planned only without the mask: the control's footprint.
  const woodPlan = plansNoLand.find(inTheWood);
  if (probed === undefined || woodPlan === undefined) return NO_MAPPED_TOWN;
  /** A plan's front wall — its outline's edge whose middle is nearest the road — a storey up. */
  const frontWallOf = (plan: FootprintPlan): { x: number; y: number; z: number } | undefined => {
    const road = drawnRoadFrame(profile, origin, 1_540);
    if (road === undefined) return undefined;
    let front = { x: plan.centroid.x, z: plan.centroid.z };
    let nearest = Number.POSITIVE_INFINITY;
    const ring = plan.footprint;
    for (let i = 0, j = ring.length / 2 - 1; i < ring.length / 2; j = i, i += 1) {
      const x = ((ring[i * 2] as number) + (ring[j * 2] as number)) / 2;
      const z = ((ring[i * 2 + 1] as number) + (ring[j * 2 + 1] as number)) / 2;
      // Across the road only: the road runs straight along z here.
      const apart = Math.abs(x - road.x);
      if (apart < nearest) {
        nearest = apart;
        front = { x, z };
      }
    }
    let foot = Number.POSITIVE_INFINITY;
    const walls = plan.triangles.wall;
    for (let at = 1; at < walls.length; at += FOOTPRINT_VERTEX_FLOATS) {
      foot = Math.min(foot, walls[at] as number);
    }
    return { x: front.x, y: foot + 1.5, z: front.z };
  };
  const wallPoint = frontWallOf(probed);
  const woodPoint = frontWallOf(woodPlan);
  if (wallPoint === undefined || woodPoint === undefined) return NO_MAPPED_TOWN;

  const town = mappedBuildingsOf(plans);
  const townNoLand = mappedBuildingsOf(plansNoLand);
  const start = atStartLine(profile);
  const frameOf = (mask: typeof land, mapped: MappedBuildings, distance = 1_500): SceneFrame =>
    sceneFrame({
      profile,
      origin,
      state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
      worldCorridor: corridor,
      landClass: mask,
      mappedBuildings: mapped,
      // #1583: and the lots' town from the same plans, as `GameView` hands it.
      mappedTown: mappedTown(corridor, mask === land ? plans : plansNoLand),
      // The realistic rung's structures, as `GameView` hands a ride's frame
      // them: the share the mapped buildings take what is left of.
      structureItems: REALISTIC_STRUCTURE_ITEMS,
    });
  const frame = frameOf(land, town);
  const rider = frame.mappedBuildings;
  if (rider === undefined) return NO_MAPPED_TOWN;
  const small = mappedBuildingsOf(
    [...plans]
      .sort(
        (a, b) =>
          Math.hypot(a.centroid.x - rider.x, a.centroid.z - rider.z) -
          Math.hypot(b.centroid.x - rider.x, b.centroid.z - rider.z),
      )
      .slice(0, 10),
  );
  const frameSmall: SceneFrame = { ...frame, mappedBuildings: { ...rider, buildings: small } };
  // The same frame with no mapped buildings in it: what the calls are counted against.
  const bare: SceneFrame = { ...frame };
  delete (bare as { mappedBuildings?: unknown }).mappedBuildings;
  const meanAt = (
    point: { readonly x: number; readonly y: number; readonly z: number },
    drawn: SceneFrame = frame,
  ) => {
    const centre = pixelFor(drawn, canvas, point);
    const pixels = readRegion(gl, Math.round(centre.x) - 1, Math.round(centre.y) - 1, 3, 3);
    const sums = [0, 0, 0];
    for (let at = 0; at < pixels.length; at += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        sums[channel] = (sums[channel] ?? 0) + (pixels[at + channel] ?? 0);
      }
    }
    return sums.map((sum) => sum / 9);
  };
  const callsAdded = (drawn: SceneFrame): number => {
    let added = 0;
    countingNonEmptyDrawCalls((calls) => {
      view.render(drawn);
      const before = calls();
      view.render(drawn);
      const withTown = calls() - before;
      view.render(bare);
      const middle = calls();
      view.render(bare);
      added = withTown - (calls() - middle);
    });
    return added;
  };

  const drawCalls = callsAdded(frame);
  const buildingsDrawn = mappedBuildingStatsOf(view)?.stats.buildings ?? 0;
  view.render(frame);
  const wall = meanAt(wallPoint);
  // The wood is read with no scenery in the frame, so a tree between the road
  // and the footprint cannot stand in for the building, nor hide one.
  const bareOf = (drawn: SceneFrame): SceneFrame => ({ ...drawn, scatter: [], markers: [] });
  view.render(bareOf(frame));
  const wood = meanAt(woodPoint);
  const drawCallsSmall = callsAdded(frameSmall);
  const buildingsSmall = mappedBuildingStatsOf(view)?.stats.buildings ?? 0;
  setMappedBuildingsMerged(false);
  // A new index refills at once — a group a building and surface — and the
  // switch is put back whatever the count does.
  const drawCallsUnmerged = ((): number => {
    try {
      return callsAdded({
        ...frame,
        mappedBuildings: { ...rider, buildings: mappedBuildingsOf(plans) },
      });
    } finally {
      setMappedBuildingsMerged(true);
    }
  })();
  // Timed: the town drawn and the lever off, each settled first.
  const timed = (drawn: SceneFrame): number => {
    view.render(drawn);
    gl.finish();
    const started = performance.now();
    for (let at = 0; at < 5; at += 1) view.render(drawn);
    gl.finish();
    return (performance.now() - started) / 5;
  };
  const frameMs = timed(frame);
  mappedBuildingsShownOf(view, false);
  const drawCallsOff = callsAdded(frame);
  const frameMsOff = timed(frame);
  view.render(frame);
  const wallOff = meanAt(wallPoint);
  view.render(bareOf(frame));
  const woodOff = meanAt(woodPoint);
  // The control: no land-class mask, so the wood's footprint is planned and drawn.
  const noLand = bareOf(frameOf(NO_LAND_CLASS, townNoLand));
  view.render(noLand);
  const woodNoLandOff = meanAt(woodPoint);
  mappedBuildingsShownOf(view, true);
  view.render(noLand);
  const woodNoLand = meanAt(woodPoint);

  // #2429: a house a chunk's ride from its refill. The town again is a new
  // belt, so the frame at 1 400 m refills it there; 1 495 m is the same
  // chunk, so it draws what that refill chose. With no scenery, so no tree
  // stands in for the house or hides it.
  view.render(bareOf(frameOf(land, town, 1_400)));
  const late = bareOf(frameOf(land, town, 1_495));
  const aheadTarget = besideRoad(profile, origin, 1_560, 25);
  const aheadPlan = [...plans].sort(
    (a, b) =>
      Math.hypot(a.centroid.x - aheadTarget[0], a.centroid.z - aheadTarget[1]) -
      Math.hypot(b.centroid.x - aheadTarget[0], b.centroid.z - aheadTarget[1]),
  )[0];
  const aheadPoint = aheadPlan === undefined ? undefined : frontWallOf(aheadPlan);
  if (aheadPoint === undefined) return NO_MAPPED_TOWN;
  view.render(late);
  const aheadWall = meanAt(aheadPoint, late);
  mappedBuildingsShownOf(view, false);
  view.render(late);
  const aheadWallOff = meanAt(aheadPoint, late);
  mappedBuildingsShownOf(view, true);

  // #1549's CPU figure: a refill of #1540's dense town, the fastest of three.
  const dense = denseTownFixture();
  const denseTown = mappedBuildingsOf(
    footprintPlans(dense.corridor, landClassMask(dense.corridor), dense.profile, dense.origin)
      .plans,
  );
  const denseRoad = drawnRoadFrame(dense.profile, dense.origin, 700);
  const belt = new MappedBuildingBelt(denseTown, new Map());
  let refillMs = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const started = performance.now();
    belt.refill(denseRoad?.x ?? 0, denseRoad?.z ?? 0, MAPPED_BUILDING_TRIANGLES);
    refillMs = Math.min(refillMs, performance.now() - started);
  }
  belt.dispose();

  return {
    buildings: buildingsDrawn,
    buildingsSmall,
    drawCalls,
    drawCallsSmall,
    drawCallsUnmerged,
    drawCallsOff,
    wall,
    wallOff,
    wallInFrame: (() => {
      const at = inTheFrame(frame, canvas.width / canvas.height, wallPoint);
      return at.across > 0 && at.across < 1 && at.down > 0 && at.down < 1;
    })(),
    woodKept: plans.filter(inTheWood).length,
    woodKeptNoLand: plansNoLand.filter(inTheWood).length,
    wood,
    woodOff,
    woodNoLand,
    woodNoLandOff,
    aheadWall,
    aheadWallOff,
    aheadWallInFrame: (() => {
      const at = inTheFrame(late, canvas.width / canvas.height, aheadPoint);
      return at.across > 0 && at.across < 1 && at.down > 0 && at.down < 1;
    })(),
    refillMs,
    frameMs,
    frameMsOff,
  };
}

/** What {@link mappedFacadeProbe} publishes — #1581. */
interface MappedFacadeMeasurement {
  /** Whether a house with an upper storey's window was found in the frame to aim at. */
  readonly aimed: boolean;
  /** The upper storey's first window's glass, and the wall beside it, with the facade drawn. */
  readonly glass: readonly number[];
  readonly wall: readonly number[];
  /** The same two places with the facade switched off — #1549's walls, the control. */
  readonly glassOff: readonly number[];
  readonly wallOff: readonly number[];
}

const NO_MAPPED_FACADE: MappedFacadeMeasurement = {
  aimed: false,
  glass: [],
  wall: [],
  glassOff: [],
  wallOff: [],
};

/**
 * #1581: a mapped house has windows. #1581's mixed town
 * (`footprint-fixtures-testing.ts` §`mixedTownFixture`), the rider at 1 200 m:
 * of the walls 30 to 70 m ahead with windows on an upper storey and facing
 * back down the road at the rider, so that they are seen square on, the
 * nearest that is well inside the frame. ⚠️ Not a wall facing the road: one
 * of those is seen edge-on from the lane, and the first version of this
 * probe, aimed at one 49° off the camera's axis, read the wall beside its
 * window. Aimed from the plan's own facade floats: the glass of the upper
 * storey's first window (a share of 0.42 across its bay, half-way up the
 * window, clear of the mullion and the transom) and the wall a share of 0.1
 * across the same bay. Read with the
 * facade drawn, and with it switched off (`setMappedFacadeShown(false)`):
 * the control, which must read glass and wall alike.
 */
function mappedFacadeProbe(
  view: ReturnType<typeof threeGameRenderer.create>,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
): MappedFacadeMeasurement {
  const town = mixedTownFixture();
  const { profile, origin, corridor } = town;
  const land = landClassMask(corridor);
  const plans = footprintPlans(corridor, land, profile, origin).plans;
  const start = atStartLine(profile);
  const frame = sceneFrame({
    profile,
    origin,
    state: { ...start, ride: { ...start.ride, distance: metres(1_200) } },
    worldCorridor: corridor,
    landClass: land,
    mappedBuildings: mappedBuildingsOf(plans),
    structureItems: REALISTIC_STRUCTURE_ITEMS,
  });
  // The walls with windows on an upper storey, ahead, facing the rider.
  const road = drawnRoadFrame(profile, origin, 1_200);
  if (road === undefined) return NO_MAPPED_FACADE;
  const stride = FOOTPRINT_VERTEX_FLOATS;
  // The facade's floats: across, up, top, skip. #1588 put the style's four
  // after them, so they are no longer the vertex's last four.
  const FACADE_ACROSS_AT = FACADE_OFFSET;
  const FACADE_TOP_AT = FACADE_ACROSS_AT + 2;
  type Aim = { readonly glass: Point3; readonly wall: Point3; readonly ahead: number };
  type Point3 = { readonly x: number; readonly y: number; readonly z: number };
  let best: Aim | undefined;
  for (const plan of plans) {
    const walls = plan.triangles.wall;
    for (let at = 0; at + 6 * stride <= walls.length; at += 6 * stride) {
      const f = (vertex: number, k: number): number => walls[at + vertex * stride + k] as number;
      const top = f(0, FACADE_TOP_AT);
      // An upper storey with a window in it: a #1581 casement's top, or a #1588 sash's.
      if (!(top >= 1 + Math.max(WINDOW_IN_BAY.top, SASH_TOP_SHARE))) continue;
      // Facing the road: its normal points back across it, toward the rider's side.
      const nx = f(0, 3);
      const nz = f(0, 5);
      const ex = plan.centroid.x - road.x;
      const ez = plan.centroid.z - road.z;
      const across = ex * road.normalX + ez * road.normalZ;
      const ahead = ex * road.normalZ - ez * road.normalX;
      if (!(Math.abs(across) < 40 && ahead > 30 && ahead < 70)) continue;
      // Facing the rider, so its windows are seen square on: back along the road.
      if (nx * road.normalZ - nz * road.normalX > -0.8) continue;
      // Its two bottom corners, at u = 0 and u = bays.
      let a: Point3 | undefined;
      let b: Point3 | undefined;
      let bays = 0;
      let floor = Number.POSITIVE_INFINITY;
      for (let vertex = 0; vertex < 6; vertex += 1) floor = Math.min(floor, f(vertex, 1));
      for (let vertex = 0; vertex < 6; vertex += 1) {
        if (f(vertex, 1) !== floor) continue;
        const point = { x: f(vertex, 0), y: floor, z: f(vertex, 2) };
        if (f(vertex, FACADE_ACROSS_AT) === 0) a = point;
        else {
          b = point;
          bays = f(vertex, FACADE_ACROSS_AT);
        }
      }
      if (a === undefined || b === undefined || bays < 1) continue;
      const along = (u: number): Point3 => {
        const t = u / bays;
        return {
          x: a.x + (b.x - a.x) * t,
          // #1588: the lower sash's middle, under a sash's meeting rail and a
          // casement's transom alike — the window's middle is the rail's height.
          y: floor + STOREY_METRES + WINDOW_SILL_METRES + SASH.height / 4,
          z: a.z + (b.z - a.z) * t,
        };
      };
      // A little proud of the wall, toward the road, so the read is the wall's own face.
      const proud = (point: Point3): Point3 => ({
        x: point.x + nx * 0.01,
        y: point.y,
        z: point.z + nz * 0.01,
      });
      // Across: inside a casement's lower pane and a sash's — one, or either of a pair.
      const aim: Aim = { glass: proud(along(0.42)), wall: proud(along(0.1)), ahead };
      const seen = (point: Point3): boolean => {
        const at3 = inTheFrame(frame, canvas.width / canvas.height, point);
        return at3.across > 0.05 && at3.across < 0.95 && at3.down > 0.05 && at3.down < 0.95;
      };
      if (!seen(aim.glass) || !seen(aim.wall)) continue;
      if (best === undefined || aim.ahead < best.ahead) best = aim;
    }
  }
  if (best === undefined) return NO_MAPPED_FACADE;
  const meanAt = (point: Point3): number[] => {
    const centre = pixelFor(frame, canvas, point);
    const pixels = readRegion(gl, Math.round(centre.x) - 1, Math.round(centre.y) - 1, 3, 3);
    const sums = [0, 0, 0];
    for (let at = 0; at < pixels.length; at += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        sums[channel] = (sums[channel] ?? 0) + (pixels[at + channel] ?? 0);
      }
    }
    return sums.map((sum) => sum / 9);
  };
  // No scenery, so a tree between the road and the house cannot stand in for it.
  const bare: SceneFrame = { ...frame, scatter: [], markers: [] };
  view.render(bare);
  view.render(bare);
  const glass = meanAt(best.glass);
  const wall = meanAt(best.wall);
  setMappedFacadeShown(false);
  try {
    view.render(bare);
    view.render(bare);
    return { aimed: true, glass, wall, glassOff: meanAt(best.glass), wallOff: meanAt(best.wall) };
  } finally {
    setMappedFacadeShown(true);
  }
}

/** What {@link windowRevealProbe} publishes — #1659. */
interface WindowRevealMeasurement {
  /** Whether a mapped casement was found in the frame, seen from the side, to aim at. */
  readonly aimed: boolean;
  /** Whether it is #1590's commercial window — #1581's casement laid out taller — rather than #1581's. */
  readonly commercial: boolean;
  /** How far the camera is from the window, and how far off square it is seen, in degrees. */
  readonly metres: number;
  readonly slantDegrees: number;
  /** The strip inside the far jamb the slant uncovers: its width predicted in metres, and on screen. */
  readonly stripMetres: number;
  readonly stripPixels: number;
  /** The strip, and the glass beside it, with the reveals built. */
  readonly jamb: readonly number[];
  readonly glass: readonly number[];
  /** The same two places with `-window-reveals`: both glass, the control. */
  readonly jambOff: readonly number[];
  readonly glassOff: readonly number[];
}

/** How far {@link windowRevealProbe}'s camera is from the window it is aimed at: **4 m**. */
const REVEAL_PROBE_METRES = 4;

const NO_WINDOW_REVEAL: WindowRevealMeasurement = {
  aimed: false,
  commercial: false,
  metres: 0,
  slantDegrees: 0,
  stripMetres: 0,
  stripPixels: 0,
  jamb: [],
  glass: [],
  jambOff: [],
  glassOff: [],
};

/**
 * #1659: a mapped casement's jamb shows its reveal, seen from the side.
 * #1581's mixed town (`?town=mixed`'s): of the casements on a wall that faces
 * the road, 8 to 40 m from the rider somewhere from 1 000 m along it, the
 * nearest, and an oblique camera aimed at it — {@link REVEAL_PROBE_METRES}
 * from the window and 45° off square to its −u side, at the pane's height —
 * so that the strip the slant uncovers inside its +u jamb,
 * `REVEAL_DEPTH_METRES` along the slant wide (`facade.ts` §`revealOf`), is
 * several pixels across. ⚠️ The rider's own camera never comes near enough:
 * from the road the strip was 2.1 px at best. ⚠️ The mixed town's walls are
 * all sash or commercial (880 window walls, none #1581's plain casement,
 * counted 2026-10-24), so a commercial window — #1581's casement laid out
 * taller, drawn by the same branch of the shader — is aimed at where no plain
 * one is, above the shop front on its ground storey, and the measurement says
 * which. The glass beside the strip is half-way from it to the mullion, in
 * the lower pane. Read with the reveals built, and with them taken out as the
 * owner's `&levers=-window-reveals` takes them (`windowRevealsOf`): the
 * control, in which both places are the same glass.
 */
function windowRevealProbe(
  view: ReturnType<typeof threeGameRenderer.create>,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
): WindowRevealMeasurement {
  const town = mixedTownFixture();
  const { profile, origin, corridor } = town;
  const land = landClassMask(corridor);
  const plans = footprintPlans(corridor, land, profile, origin).plans;
  const mappedBuildings = mappedBuildingsOf(plans);
  const stride = FOOTPRINT_VERTEX_FLOATS;
  type Point3 = { readonly x: number; readonly y: number; readonly z: number };
  interface Casement {
    readonly a: Point3;
    readonly ux: number;
    readonly uz: number;
    readonly nx: number;
    readonly nz: number;
    readonly bay: number;
    readonly k: number;
    readonly floor: number;
    readonly storey: number;
    readonly commercial: boolean;
  }
  // Every casement on a wall: its wall's bottom corner, along and out, its bay and storey's floor.
  const casements: Casement[] = [];
  for (const plan of plans) {
    const walls = plan.triangles.wall;
    for (let at = 0; at + 6 * stride <= walls.length; at += 6 * stride) {
      const f = (vertex: number, k: number): number => walls[at + vertex * stride + k] as number;
      const top = f(0, FACADE_OFFSET + 2);
      const skip = f(0, FACADE_OFFSET + 3);
      const flags = f(0, STYLE_OFFSET + 1);
      if (!(top > 0) || (flags & STYLE_SASH) !== 0) continue;
      const commercial = (flags & STYLE_COMMERCIAL) !== 0;
      const laid = commercial ? COMMERCIAL_WINDOW_IN_BAY : WINDOW_IN_BAY;
      let a: Point3 | undefined;
      let b: Point3 | undefined;
      let bays = 0;
      let floor = Number.POSITIVE_INFINITY;
      for (let vertex = 0; vertex < 6; vertex += 1) floor = Math.min(floor, f(vertex, 1));
      for (let vertex = 0; vertex < 6; vertex += 1) {
        if (f(vertex, 1) !== floor) continue;
        const point = { x: f(vertex, 0), y: floor, z: f(vertex, 2) };
        if (f(vertex, FACADE_OFFSET) === 0) a = point;
        else {
          b = point;
          bays = f(vertex, FACADE_OFFSET);
        }
      }
      if (a === undefined || b === undefined || bays < 1) continue;
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      for (let storey = 0; storey + laid.top <= top; storey += 1) {
        for (let k = 0; k < bays; k += 1) {
          if (storey === 0 && k === skip) continue;
          casements.push({
            a,
            ux: (b.x - a.x) / length,
            uz: (b.z - a.z) / length,
            nx: f(0, 3),
            nz: f(0, 5),
            bay: length / bays,
            k,
            floor: floor + storey * STOREY_METRES,
            storey,
            commercial,
          });
        }
      }
    }
  }
  // The nearest casement facing the road, from 1 000 m on; a commercial one above its shop front.
  const start = atStartLine(profile);
  let chosen: { readonly along: number; readonly casement: Casement } | undefined;
  for (let along = 1_000; along <= 2_000 && chosen === undefined; along += 50) {
    const road = drawnRoadFrame(profile, origin, along);
    if (road === undefined) continue;
    let nearest = Number.POSITIVE_INFINITY;
    for (const c of casements) {
      if (c.commercial && c.storey === 0) continue;
      const mx = c.a.x + c.ux * (c.k + 0.5) * c.bay;
      const mz = c.a.z + c.uz * (c.k + 0.5) * c.bay;
      const distance = Math.hypot(road.x - mx, road.z - mz);
      const facing = ((road.x - mx) * c.nx + (road.z - mz) * c.nz) / distance;
      if (distance < 8 || distance > 40 || facing < 0.5) continue;
      // A plain casement before a commercial one.
      const rank = distance + (c.commercial ? 1_000 : 0);
      if (rank < nearest) {
        nearest = rank;
        chosen = { along, casement: c };
      }
    }
  }
  if (chosen === undefined) return NO_WINDOW_REVEAL;
  const c = chosen.casement;
  const w = c.commercial ? COMMERCIAL_WINDOW_IN_BAY : WINDOW_IN_BAY;
  // The lower pane's middle, between its frame and the transom.
  const paneUp = ((w.bottom + w.frameUp + w.transom) / 2) * STOREY_METRES;
  // A point `m` metres along the wall from its corner and `up` above the storey's floor, a little proud.
  const on = (m: number, up: number): Point3 => ({
    x: c.a.x + c.ux * m + c.nx * 0.01,
    y: c.floor + up,
    z: c.a.z + c.uz * m + c.nz * 0.01,
  });
  const middle = on((c.k + 0.5) * c.bay, paneUp);
  // The eye: out from the wall and toward −u, 45° off square; the camera level, aimed at the window.
  const out = REVEAL_PROBE_METRES * Math.SQRT1_2;
  const eye = {
    x: middle.x + c.nx * out - c.ux * out,
    y: middle.y,
    z: middle.z + c.nz * out - c.uz * out,
  };
  const headingX = (c.ux - c.nx) * Math.SQRT1_2;
  const headingZ = (c.uz - c.nz) * Math.SQRT1_2;
  const base = sceneFrame({
    profile,
    origin,
    state: { ...start, ride: { ...start.ride, distance: metres(chosen.along) } },
    worldCorridor: corridor,
    landClass: land,
    mappedBuildings,
    structureItems: REALISTIC_STRUCTURE_ITEMS,
  });
  const frame: SceneFrame = {
    ...base,
    scatter: [],
    markers: [],
    camera: {
      ...base.camera,
      x: eye.x + headingX * CAMERA_BEHIND_METRES,
      z: eye.z + headingZ * CAMERA_BEHIND_METRES,
      headingX,
      headingZ,
      eyeRoadY: eye.y - CAMERA_ABOVE_METRES,
      targetRoadY: eye.y,
    },
  };
  // The slant the shader reads, and the strip it uncovers inside the +u jamb.
  const to = { x: eye.x - middle.x, z: eye.z - middle.z };
  const distance = Math.hypot(to.x, to.z);
  const ex = (to.x * c.ux + to.z * c.uz) / distance;
  const ez = (to.x * c.nx + to.z * c.nz) / distance;
  const strip = (REVEAL_DEPTH_METRES * Math.abs(ex)) / Math.max(ez, REVEAL_GRAZE);
  const jambAt = (c.k + w.right - w.frameAcross) * c.bay;
  const mullion = (c.k + 0.5 + w.barAcross) * c.bay;
  const stripInner = jambAt - strip;
  const p0 = pixelFor(frame, canvas, on(jambAt, paneUp));
  const p1 = pixelFor(frame, canvas, on(stripInner, paneUp));
  const aim = {
    commercial: c.commercial,
    frame,
    jamb: on(jambAt - strip / 2, paneUp),
    glass: on((stripInner + mullion) / 2, paneUp),
    metres: distance,
    slantDegrees: (Math.atan2(Math.abs(ex), ez) * 180) / Math.PI,
    stripMetres: strip,
    stripPixels: Math.hypot(p1.x - p0.x, p1.y - p0.y),
  };

  const meanAt = (point: Point3): number[] => {
    const centre = pixelFor(aim.frame, canvas, point);
    // A column of three: the strip is a few pixels wide, and as tall as the pane.
    const pixels = readRegion(gl, Math.round(centre.x), Math.round(centre.y) - 1, 1, 3);
    const sums = [0, 0, 0];
    for (let at = 0; at < pixels.length; at += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        sums[channel] = (sums[channel] ?? 0) + (pixels[at + channel] ?? 0);
      }
    }
    return sums.map((sum) => sum / 3);
  };
  const bare = aim.frame;
  view.render(bare);
  view.render(bare);
  const jamb = meanAt(aim.jamb);
  const glass = meanAt(aim.glass);
  // The owner's lever, read as the page reads it.
  windowRevealsOf(view, windowRevealsWithLevers(parseConfig('?levers=-window-reveals').leversOff));
  try {
    view.render(bare);
    view.render(bare);
    return {
      aimed: true,
      commercial: aim.commercial,
      metres: aim.metres,
      slantDegrees: aim.slantDegrees,
      stripMetres: aim.stripMetres,
      stripPixels: aim.stripPixels,
      jamb,
      glass,
      jambOff: meanAt(aim.jamb),
      glassOff: meanAt(aim.glass),
    };
  } finally {
    windowRevealsOf(view, true);
  }
}

/** What {@link windowRoomsProbe} publishes — #1662. */
interface WindowRoomsMeasurement {
  /** Whether two neighbouring sashes facing the road were found, and matched with the rooms out. */
  readonly aimed: boolean;
  /** How far the camera is from the wall, square on, metres; and how many pairs were read to find one. */
  readonly metres: number;
  readonly pairsTried: number;
  /** The two lower sashes' middles, with the rooms built: RGB, 0 to 255. */
  readonly left: readonly number[];
  readonly right: readonly number[];
  /** The same two places with `-window-rooms`: #1581's flat room, the control. */
  readonly leftOff: readonly number[];
  readonly rightOff: readonly number[];
}

/** How far {@link windowRoomsProbe}'s camera is from the wall, square on: **15 m**, the issue's. */
const ROOMS_PROBE_METRES = 15;

/** The gate's tolerance two places are held to as the same colour: **4**, #1659's control's. */
const ROOMS_PROBE_TOLERANCE = 4;

const NO_WINDOW_ROOMS: WindowRoomsMeasurement = {
  aimed: false,
  metres: 0,
  pairsTried: 0,
  left: [],
  right: [],
  leftOff: [],
  rightOff: [],
};

/**
 * #1662: two neighbouring rooms behind a mapped wall's glass differ, and
 * with `-window-rooms` they are #1581's same flat room. #1581's mixed town
 * (`?town=mixed`'s): of the single sashes on its walls' first floors that face
 * the road, 8 to 40 m from it somewhere from 1 000 m along, two in
 * neighbouring bays, and a camera {@link ROOMS_PROBE_METRES} out from the
 * wall, square on to the point between them and level with their lower
 * sashes. #1581's flat room is lit one window in five, so a pair is read
 * first with the rooms taken out as the owner's `&levers=-window-rooms`
 * takes them (`windowRoomsOf`) and kept where the two match within
 * {@link ROOMS_PROBE_TOLERANCE} — both unlit, or both lit, as on `main` —
 * then read again with the rooms built.
 */
function windowRoomsProbe(
  view: ReturnType<typeof threeGameRenderer.create>,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
): WindowRoomsMeasurement {
  const town = mixedTownFixture();
  const { profile, origin, corridor } = town;
  const land = landClassMask(corridor);
  const plans = footprintPlans(corridor, land, profile, origin).plans;
  const mappedBuildings = mappedBuildingsOf(plans);
  const stride = FOOTPRINT_VERTEX_FLOATS;
  type Point3 = { readonly x: number; readonly y: number; readonly z: number };
  interface Pair {
    readonly a: Point3;
    readonly ux: number;
    readonly uz: number;
    readonly nx: number;
    readonly nz: number;
    readonly bay: number;
    readonly k: number;
    readonly floor: number;
  }
  // Every pair of neighbouring single sashes on a first floor, by its wall's corner and its left bay.
  const pairs: Pair[] = [];
  for (const plan of plans) {
    const walls = plan.triangles.wall;
    for (let at = 0; at + 6 * stride <= walls.length; at += 6 * stride) {
      const f = (vertex: number, k: number): number => walls[at + vertex * stride + k] as number;
      const top = f(0, FACADE_OFFSET + 2);
      const flags = f(0, STYLE_OFFSET + 1);
      const bayWidth = f(0, STYLE_OFFSET + 2);
      if ((flags & STYLE_SASH) === 0 || top < 1 + SASH_TOP_SHARE) continue;
      if (!(bayWidth < PAIR_MIN_BAY_METRES)) continue;
      let a: Point3 | undefined;
      let b: Point3 | undefined;
      let bays = 0;
      let floor = Number.POSITIVE_INFINITY;
      for (let vertex = 0; vertex < 6; vertex += 1) floor = Math.min(floor, f(vertex, 1));
      for (let vertex = 0; vertex < 6; vertex += 1) {
        if (f(vertex, 1) !== floor) continue;
        const point = { x: f(vertex, 0), y: floor, z: f(vertex, 2) };
        if (f(vertex, FACADE_OFFSET) === 0) a = point;
        else {
          b = point;
          bays = f(vertex, FACADE_OFFSET);
        }
      }
      if (a === undefined || b === undefined || bays < 2) continue;
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      for (let k = 0; k + 1 < bays; k += 1) {
        pairs.push({
          a,
          ux: (b.x - a.x) / length,
          uz: (b.z - a.z) / length,
          nx: f(0, 3),
          nz: f(0, 5),
          bay: length / bays,
          k,
          floor: floor + STOREY_METRES,
        });
      }
    }
  }
  // The lower sash's middle, between the sill's frame and the meeting rail, metres above its floor.
  const paneUp = WINDOW_SILL_METRES + SASH.frame + (SASH.height / 2 - SASH.frame) / 2;
  const on = (p: Pair, m: number): Point3 => ({
    x: p.a.x + p.ux * m + p.nx * 0.01,
    y: p.floor + paneUp,
    z: p.a.z + p.uz * m + p.nz * 0.01,
  });
  const start = atStartLine(profile);
  // The pairs facing the road from 1 000 m on, nearest first.
  const facing: { readonly along: number; readonly pair: Pair; readonly distance: number }[] = [];
  for (let along = 1_000; along <= 2_000; along += 50) {
    const road = drawnRoadFrame(profile, origin, along);
    if (road === undefined) continue;
    for (const p of pairs) {
      const middle = on(p, (p.k + 1) * p.bay);
      const distance = Math.hypot(road.x - middle.x, road.z - middle.z);
      const toward = ((road.x - middle.x) * p.nx + (road.z - middle.z) * p.nz) / distance;
      if (distance < 8 || distance > 40 || toward < 0.5) continue;
      facing.push({ along, pair: p, distance });
    }
    if (facing.length >= 24) break;
  }
  facing.sort((x, y) => x.distance - y.distance);
  const frameFor = (along: number, p: Pair): SceneFrame => {
    const middle = on(p, (p.k + 1) * p.bay);
    const eye = {
      x: middle.x + p.nx * ROOMS_PROBE_METRES,
      y: middle.y,
      z: middle.z + p.nz * ROOMS_PROBE_METRES,
    };
    const base = sceneFrame({
      profile,
      origin,
      state: { ...start, ride: { ...start.ride, distance: metres(along) } },
      worldCorridor: corridor,
      landClass: land,
      mappedBuildings,
      structureItems: REALISTIC_STRUCTURE_ITEMS,
    });
    return {
      ...base,
      scatter: [],
      markers: [],
      camera: {
        ...base.camera,
        x: eye.x - p.nx * CAMERA_BEHIND_METRES,
        z: eye.z - p.nz * CAMERA_BEHIND_METRES,
        headingX: -p.nx,
        headingZ: -p.nz,
        eyeRoadY: eye.y - CAMERA_ABOVE_METRES,
        targetRoadY: eye.y,
      },
    };
  };
  const meanAt = (frame: SceneFrame, point: Point3): number[] => {
    const centre = pixelFor(frame, canvas, point);
    const pixels = readRegion(gl, Math.round(centre.x) - 1, Math.round(centre.y) - 1, 3, 3);
    const sums = [0, 0, 0];
    for (let at = 0; at < pixels.length; at += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        sums[channel] = (sums[channel] ?? 0) + (pixels[at + channel] ?? 0);
      }
    }
    return sums.map((sum) => sum / 9);
  };
  const apart = (x: readonly number[], y: readonly number[]): number =>
    Math.max(...x.map((value, channel) => Math.abs(value - (y[channel] ?? 0))));
  // The owner's lever, read as the page reads it: the rooms out, the control first.
  windowRoomsOf(view, windowRoomsWithLevers(parseConfig('?levers=-window-rooms').leversOff));
  try {
    let tried = 0;
    for (const { along, pair } of facing.slice(0, 8)) {
      tried += 1;
      const frame = frameFor(along, pair);
      view.render(frame);
      view.render(frame);
      const leftAt = on(pair, (pair.k + 0.5) * pair.bay);
      const rightAt = on(pair, (pair.k + 1.5) * pair.bay);
      const leftOff = meanAt(frame, leftAt);
      const rightOff = meanAt(frame, rightAt);
      if (apart(leftOff, rightOff) >= ROOMS_PROBE_TOLERANCE) continue;
      windowRoomsOf(view, true);
      view.render(frame);
      view.render(frame);
      return {
        aimed: true,
        metres: ROOMS_PROBE_METRES,
        pairsTried: tried,
        left: meanAt(frame, leftAt),
        right: meanAt(frame, rightAt),
        leftOff,
        rightOff,
      };
    }
    return { ...NO_WINDOW_ROOMS, pairsTried: tried };
  } finally {
    windowRoomsOf(view, true);
  }
}

/** What {@link overhangShadowProbe} publishes — #1658. */
interface OverhangShadowMeasurement {
  /** Whether a mapped wall under eaves was found facing the road, with plain wall at both heights. */
  readonly aimed: boolean;
  /** How far the camera is from the wall, and how high the wall's top is above its floor, metres. */
  readonly metres: number;
  readonly wallMetres: number;
  /** The sun's elevation, degrees, square to the wall. */
  readonly sunDegrees: number;
  /** The wall {@link OVERHANG_PROBE_BELOW} under the eaves' edge, with the shadows built. */
  readonly near: readonly number[];
  readonly far: readonly number[];
  /** The same two places with `-overhang-shadows`: #1588's band alone, which reaches neither. */
  readonly nearOff: readonly number[];
  readonly farOff: readonly number[];
}

/** How far under the eaves' edge {@link overhangShadowProbe} reads the wall: **0.3 m** and **1.5 m**. */
const OVERHANG_PROBE_BELOW = [0.3, 1.5] as const;

/** How far {@link overhangShadowProbe}'s camera is from the wall: **5 m**. */
const OVERHANG_PROBE_METRES = 5;

/** The sun {@link overhangShadowProbe} sets, square to the wall: **60°** high. */
const OVERHANG_PROBE_SUN_DEGREES = 60;

/**
 * How far either side of its bay line {@link overhangShadowProbe} needs plain
 * wall, and reads it: **0.15 m**. #1715: the read is the whole of that
 * stretch, not a column three pixels wide, because the wall's photograph
 * moves a three-pixel column's light by about ±5 from one place to the next
 * on the same plain wall (measured locally, SwiftShader, 2026-10-29: 110 to
 * 131 along one wall in the same sun), and the control compares two places.
 */
const OVERHANG_PROBE_HALF_WIDTH = 0.15;

const NO_OVERHANG_SHADOW: OverhangShadowMeasurement = {
  aimed: false,
  metres: 0,
  wallMetres: 0,
  sunDegrees: 0,
  near: [],
  far: [],
  nearOff: [],
  farOff: [],
};

/**
 * #1658: the sun's shadow under a mapped wall's eaves reaches the screen.
 * #1581's mixed town (`?town=mixed`'s): of the walls under eaves
 * (`STYLE_EAVES`) that face the road, 8 to 40 m from it somewhere from
 * 1 000 m along it, on a four-cornered house with no porch, garage or shop
 * front, the
 * nearest bay line with plain wall either side (`facade.ts` §`facadePartAt`)
 * at both heights read, and a camera {@link OVERHANG_PROBE_METRES} out from
 * it, level, between the two. The sun is turned square to that wall at
 * {@link OVERHANG_PROBE_SUN_DEGREES}, so that the shadow is
 * `EAVES_OVERHANG_METRES · tan 60°` deep below the eaves' edge (`facade.ts`
 * §`overhangShadowDepth`): the wall 0.3 m under the edge
 * (`OVERHANG_SHADOW.edge` under the wall's top) is in it, and 1.5 m under is
 * not. Read with the shadows built, and with them taken out as the owner's
 * `&levers=-overhang-shadows` takes them (`overhangShadowsOf`): the control,
 * in which #1588's 0.6 m band reaches neither place, so the two are the same
 * wall in the same sun.
 */
function overhangShadowProbe(
  view: ReturnType<typeof threeGameRenderer.create>,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
): OverhangShadowMeasurement {
  const town = mixedTownFixture();
  const { profile, origin, corridor } = town;
  const land = landClassMask(corridor);
  const plans = footprintPlans(corridor, land, profile, origin).plans;
  const mappedBuildings = mappedBuildingsOf(plans);
  const stride = FOOTPRINT_VERTEX_FLOATS;
  type Point3 = { readonly x: number; readonly y: number; readonly z: number };
  interface Line {
    /** The bay line's foot, on the wall, and the wall's outward normal. */
    readonly foot: Point3;
    readonly nx: number;
    readonly nz: number;
    /** The wall's top above its foot, metres. */
    readonly height: number;
  }
  const [nearBelow, farBelow] = OVERHANG_PROBE_BELOW;
  // Every bay line of a wall under eaves with plain wall either side of it at both heights.
  const lines: Line[] = [];
  for (const plan of plans) {
    if (plan.porch || plan.garage || plan.shop.front) continue;
    // A four-cornered house only, which keeps the 7.0 m wall this probe read
    // before #1660's split roofs put an L-shaped house's short wall first.
    // That wall was not darkened by its notch: with the shadow term out, its
    // near place keeps about 0.97 of its far place's light, as this one's does.
    // What went red there was the control's absolute floor (`> -4`) on a wall
    // that read brighter; since #1718 the spec's controls are ratios.
    if (plan.footprint.length !== 8) continue;
    const walls = plan.triangles.wall;
    for (let at = 0; at + 6 * stride <= walls.length; at += 6 * stride) {
      const f = (vertex: number, k: number): number => walls[at + vertex * stride + k] as number;
      const top = f(0, FACADE_OFFSET + 2);
      const skip = f(0, FACADE_OFFSET + 3);
      const flags = f(0, STYLE_OFFSET + 1);
      if (!(top > 0) || (flags & STYLE_EAVES) === 0) continue;
      const style = { flags, width: f(0, STYLE_OFFSET + 2), extra: f(0, STYLE_OFFSET + 3) };
      let a: Point3 | undefined;
      let b: Point3 | undefined;
      let bays = 0;
      let floor = Number.POSITIVE_INFINITY;
      for (let vertex = 0; vertex < 6; vertex += 1) floor = Math.min(floor, f(vertex, 1));
      for (let vertex = 0; vertex < 6; vertex += 1) {
        if (f(vertex, 1) !== floor) continue;
        const point = { x: f(vertex, 0), y: floor, z: f(vertex, 2) };
        if (f(vertex, FACADE_OFFSET) === 0) a = point;
        else {
          b = point;
          bays = f(vertex, FACADE_OFFSET);
        }
      }
      if (a === undefined || b === undefined || bays < 2) continue;
      const height = top * STOREY_METRES;
      if (height < OVERHANG_SHADOW.edge + farBelow + 0.5) continue;
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const bay = length / bays;
      const plain = (k: number): boolean =>
        [nearBelow, farBelow].every((below) =>
          [-OVERHANG_PROBE_HALF_WIDTH, 0, OVERHANG_PROBE_HALF_WIDTH].every((off) =>
            [-0.1, 0, 0.1].every(
              (up) =>
                facadePartAt(
                  k + off / bay,
                  (height - OVERHANG_SHADOW.edge - below + up) / STOREY_METRES,
                  top,
                  skip,
                  style,
                ) === 'wall',
            ),
          ),
        );
      for (let k = 1; k < bays; k += 1) {
        if (!plain(k)) continue;
        lines.push({
          foot: {
            x: a.x + ((b.x - a.x) / length) * k * bay,
            y: floor,
            z: a.z + ((b.z - a.z) / length) * k * bay,
          },
          nx: f(0, 3),
          nz: f(0, 5),
          height,
        });
      }
    }
  }
  // The nearest such line facing the road, from 1 000 m on.
  const start = atStartLine(profile);
  let chosen: { readonly along: number; readonly line: Line } | undefined;
  for (let along = 1_000; along <= 2_000 && chosen === undefined; along += 50) {
    const road = drawnRoadFrame(profile, origin, along);
    if (road === undefined) continue;
    let nearest = Number.POSITIVE_INFINITY;
    for (const line of lines) {
      const distance = Math.hypot(road.x - line.foot.x, road.z - line.foot.z);
      const facing =
        ((road.x - line.foot.x) * line.nx + (road.z - line.foot.z) * line.nz) / distance;
      if (distance < 8 || distance > 40 || facing < 0.7) continue;
      if (distance < nearest) {
        nearest = distance;
        chosen = { along, line };
      }
    }
  }
  if (chosen === undefined) return NO_OVERHANG_SHADOW;
  const { line } = chosen;
  // A point `below` metres under the eaves' edge, a little proud of the wall.
  const under = (below: number): Point3 => ({
    x: line.foot.x + line.nx * 0.01,
    y: line.foot.y + line.height - OVERHANG_SHADOW.edge - below,
    z: line.foot.z + line.nz * 0.01,
  });
  const nearPoint = under(nearBelow);
  const farPoint = under(farBelow);
  // The eye: out from the wall, level, between the two heights; aimed square at the wall.
  const eye = {
    x: line.foot.x + line.nx * OVERHANG_PROBE_METRES,
    y: (nearPoint.y + farPoint.y) / 2,
    z: line.foot.z + line.nz * OVERHANG_PROBE_METRES,
  };
  const headingX = -line.nx;
  const headingZ = -line.nz;
  const base = sceneFrame({
    profile,
    origin,
    state: { ...start, ride: { ...start.ride, distance: metres(chosen.along) } },
    worldCorridor: corridor,
    landClass: land,
    mappedBuildings,
    structureItems: REALISTIC_STRUCTURE_ITEMS,
  });
  // The sun square to the wall, 60° high.
  const elevation = (OVERHANG_PROBE_SUN_DEGREES * Math.PI) / 180;
  const across = Math.hypot(line.nx, line.nz);
  const frame: SceneFrame = {
    ...base,
    scatter: [],
    markers: [],
    world: {
      ...base.world,
      sun: {
        ...base.world.sun,
        x: (line.nx / across) * Math.cos(elevation),
        y: Math.sin(elevation),
        z: (line.nz / across) * Math.cos(elevation),
      },
    },
    camera: {
      ...base.camera,
      x: eye.x + headingX * CAMERA_BEHIND_METRES,
      z: eye.z + headingZ * CAMERA_BEHIND_METRES,
      headingX,
      headingZ,
      eyeRoadY: eye.y - CAMERA_ABOVE_METRES,
      targetRoadY: eye.y,
    },
  };
  // Along the wall: its normal turned a quarter.
  const alongX = -line.nz / across;
  const alongZ = line.nx / across;
  const meanAt = (point: Point3): number[] => {
    // A patch 0.2 m tall, a clapboard course or more, so that the read is the
    // wall's and not where on its course it falls; and as wide as the plain
    // wall either side of the bay line, so that it is not where on the
    // photograph it falls either (#1715).
    const top = pixelFor(frame, canvas, { ...point, y: point.y + 0.1 });
    const bottom = pixelFor(frame, canvas, { ...point, y: point.y - 0.1 });
    const side = (sign: number): number =>
      pixelFor(frame, canvas, {
        ...point,
        x: point.x + sign * alongX * OVERHANG_PROBE_HALF_WIDTH,
        z: point.z + sign * alongZ * OVERHANG_PROBE_HALF_WIDTH,
      }).x;
    const [left, right] = [side(-1), side(1)].sort((a, b) => a - b) as [number, number];
    const x = Math.round(left);
    const columns = Math.max(3, Math.round(right - left));
    const y0 = Math.round(Math.min(top.y, bottom.y));
    const rows = Math.max(1, Math.round(Math.abs(top.y - bottom.y)));
    const pixels = readRegion(gl, x, y0, columns, rows);
    const sums = [0, 0, 0];
    for (let at = 0; at < pixels.length; at += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        sums[channel] = (sums[channel] ?? 0) + (pixels[at + channel] ?? 0);
      }
    }
    return sums.map((sum) => sum / (pixels.length / 4));
  };
  // #1661: the shadow alone — the weathering's grime and tile-breaking noise
  // differ between the two heights, and are held by their own probe.
  weatheringOf(view, false);
  view.render(frame);
  view.render(frame);
  const near = meanAt(nearPoint);
  const far = meanAt(farPoint);
  // The owner's lever, read as the page reads it.
  overhangShadowsOf(
    view,
    overhangShadowsWithLevers(parseConfig('?levers=-overhang-shadows').leversOff),
  );
  try {
    view.render(frame);
    view.render(frame);
    return {
      aimed: true,
      metres: OVERHANG_PROBE_METRES,
      wallMetres: line.height,
      sunDegrees: OVERHANG_PROBE_SUN_DEGREES,
      near,
      far,
      nearOff: meanAt(nearPoint),
      farOff: meanAt(farPoint),
    };
  } finally {
    overhangShadowsOf(view, true);
    weatheringOf(view, true);
  }
}

/**
 * What {@link overhangPairProbes} publishes —
 * #1679: a sunlit face under an overhang, read in its shadow and past it,
 * with the shadows built and with `-overhang-shadows`.
 */
interface OverhangPairMeasurement {
  /** Whether a face under the overhang was found facing the road, plain at every place read. */
  readonly aimed: boolean;
  /** How far the camera is from the face, metres. */
  readonly metres: number;
  /** The sun's elevation, and how far round the face's normal it is, degrees. */
  readonly sunDegrees: number;
  readonly roundDegrees: number;
  /** How far the overhang stands proud of the face, metres: the cornice's projection, the awning's depth. */
  readonly projection: number;
  /** How far down the face its shadow reaches from the overhang's edge, metres: `projection · s.y / s.z`. */
  readonly depth: number;
  /** How wide on screen the strip read is, pixels: a shop front's stile; the wall's bay line is wide. */
  readonly pixels: number;
  /** In the shadow, with the shadows built, and with them out. */
  readonly near: readonly number[];
  readonly nearOff: readonly number[];
  /** Past it, with the shadows built, and with them out. */
  readonly far: readonly number[];
  readonly farOff: readonly number[];
  /** The cornice's only: the parapet's face between the wall's top and the cornice, both ways. */
  readonly parapet: readonly number[];
  readonly parapetOff: readonly number[];
}

const NO_OVERHANG_PAIR: OverhangPairMeasurement = {
  aimed: false,
  metres: 0,
  sunDegrees: 0,
  roundDegrees: 0,
  projection: 0,
  depth: 0,
  pixels: 0,
  near: [],
  nearOff: [],
  far: [],
  farOff: [],
  parapet: [],
  parapetOff: [],
};

/** How far {@link overhangPairProbes}' camera is from each face: **4 m**. */
const OVERHANG_PAIR_METRES = 4;

/**
 * Where {@link overhangPairProbes} reads a wall under a cornice, metres under its top — in
 * the cornice's shadow **0.12 m** and past it **1 m** — and the parapet's
 * face **0.1 m** over it, half way to the cornice; under a sun
 * {@link CORNICE_PROBE_SUN_DEGREES} high square to the wall.
 */
const CORNICE_PROBE_AT = { near: 0.12, far: 1, parapet: -0.1 } as const;

/** The sun {@link overhangPairProbes} sets for the cornice, square to the wall: **65°** high, so the shadow is 0.34 m down the wall. */
const CORNICE_PROBE_SUN_DEGREES = 65;

/**
 * Where {@link overhangPairProbes} reads a shop front's stile, metres under its
 * top — **0.95 m** and **1.75 m** — with the sun set
 * {@link AWNING_PROBE_ROUND_DEGREES} round it and so low that the awning's
 * shadow ends half way between them, **1.35 m** under.
 */
const AWNING_PROBE_AT = { near: 0.95, far: 1.75, end: 1.35 } as const;

/**
 * How far round the shop front's normal {@link overhangPairProbes} sets the
 * sun: **50°**. Square to it, a sun that low glints off the stile into a
 * level camera, more above the eye than below, and the glint is no shadow's.
 */
const AWNING_PROBE_ROUND_DEGREES = 50;

/** One mapped face's vertical strip to read, and the face's frame. */
interface OverhangLine {
  readonly foot: { readonly x: number; readonly y: number; readonly z: number };
  readonly nx: number;
  readonly nz: number;
  /** The face's top above its foot, metres. */
  readonly height: number;
  /** The overhang's depth proud of it, metres. */
  readonly projection: number;
  /** Along the face, the strip's width either side of `foot`, metres. */
  readonly half: number;
  readonly ex: number;
  readonly ez: number;
}

/** The world {@link overhangPairProbes} reads in: #1581's mixed town, planned once for both. */
interface OverhangPairWorld {
  readonly town: ReturnType<typeof mixedTownFixture>;
  readonly land: ReturnType<typeof landClassMask>;
  readonly mappedBuildings: MappedBuildings;
}

/** One read {@link overhangPairProbes} makes: its frame, the places on screen, and the strip's width. */
interface OverhangPairSetup {
  readonly frame: SceneFrame;
  readonly points: readonly { readonly x: number; readonly y: number; readonly z: number }[];
  readonly pixels: number;
}

/**
 * #1679: the frame that reads `line` at each of `below` (metres under its
 * top) in a level view {@link OVERHANG_PAIR_METRES} out, square to it, under
 * a sun `elevation` degrees high and `round` degrees round its normal along
 * it — off square, so that its glint off the face is thrown away from the
 * camera and not into it.
 */
function overhangPairSetup(
  world: OverhangPairWorld,
  canvas: HTMLCanvasElement,
  chosen: { readonly along: number; readonly line: OverhangLine },
  sunDegrees: { readonly elevation: number; readonly round: number },
  below: readonly number[],
): OverhangPairSetup {
  const { town, land, mappedBuildings } = world;
  const { profile, origin, corridor } = town;
  const { line } = chosen;
  type Point3 = { readonly x: number; readonly y: number; readonly z: number };
  const at = (under: number): Point3 => ({
    x: line.foot.x + line.nx * 0.01,
    y: line.foot.y + line.height - under,
    z: line.foot.z + line.nz * 0.01,
  });
  const points = below.map(at);
  const ys = points.map((point) => point.y);
  const eye = {
    x: line.foot.x + line.nx * OVERHANG_PAIR_METRES,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
    z: line.foot.z + line.nz * OVERHANG_PAIR_METRES,
  };
  const headingX = -line.nx;
  const headingZ = -line.nz;
  const start = atStartLine(profile);
  const base = sceneFrame({
    profile,
    origin,
    state: { ...start, ride: { ...start.ride, distance: metres(chosen.along) } },
    worldCorridor: corridor,
    landClass: land,
    mappedBuildings,
    structureItems: REALISTIC_STRUCTURE_ITEMS,
  });
  const elevation = (sunDegrees.elevation * Math.PI) / 180;
  const round = (sunDegrees.round * Math.PI) / 180;
  const across = Math.hypot(line.nx, line.nz);
  const out = Math.cos(elevation) * Math.cos(round);
  const along = Math.cos(elevation) * Math.sin(round);
  const frame: SceneFrame = {
    ...base,
    scatter: [],
    markers: [],
    world: {
      ...base.world,
      sun: {
        ...base.world.sun,
        x: (line.nx / across) * out + line.ex * along,
        y: Math.sin(elevation),
        z: (line.nz / across) * out + line.ez * along,
      },
    },
    camera: {
      ...base.camera,
      x: eye.x + headingX * CAMERA_BEHIND_METRES,
      z: eye.z + headingZ * CAMERA_BEHIND_METRES,
      headingX,
      headingZ,
      eyeRoadY: eye.y - CAMERA_ABOVE_METRES,
      targetRoadY: eye.y,
    },
  };
  // The strip's width on screen, at its middle height.
  const middle = points[0] as Point3;
  const left = pixelFor(frame, canvas, {
    ...middle,
    x: middle.x - line.ex * line.half,
    z: middle.z - line.ez * line.half,
  });
  const right = pixelFor(frame, canvas, {
    ...middle,
    x: middle.x + line.ex * line.half,
    z: middle.z + line.ez * line.half,
  });
  return { frame, points, pixels: Math.hypot(right.x - left.x, right.y - left.y) };
}

/** #1679: what the screen holds at each of `setup`'s places, as last rendered. */
function overhangPairMeans(
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  setup: OverhangPairSetup,
): number[][] {
  type Point3 = OverhangPairSetup['points'][number];
  const { frame } = setup;
  // A column 0.1 m tall and three pixels wide, about each place.
  const meanAt = (point: Point3): number[] => {
    const top = pixelFor(frame, canvas, { ...point, y: point.y + 0.05 });
    const bottom = pixelFor(frame, canvas, { ...point, y: point.y - 0.05 });
    const x = Math.round((top.x + bottom.x) / 2) - 1;
    const y0 = Math.round(Math.min(top.y, bottom.y));
    const rows = Math.max(1, Math.round(Math.abs(top.y - bottom.y)));
    const pixelsRead = readRegion(gl, x, y0, 3, rows);
    const sums = [0, 0, 0];
    for (let k = 0; k < pixelsRead.length; k += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        sums[channel] = (sums[channel] ?? 0) + (pixelsRead[k + channel] ?? 0);
      }
    }
    return sums.map((sum) => sum / (pixelsRead.length / 4));
  };
  return setup.points.map(meanAt);
}

/** The nearest of `lines` facing the road 8 to 40 m from it, from 1 000 m along it on. */
function overhangLineFacingRoad(
  town: ReturnType<typeof mixedTownFixture>,
  lines: readonly OverhangLine[],
): { readonly along: number; readonly line: OverhangLine } | undefined {
  let chosen: { readonly along: number; readonly line: OverhangLine } | undefined;
  for (let along = 1_000; along <= 2_100 && chosen === undefined; along += 50) {
    const road = drawnRoadFrame(town.profile, town.origin, along);
    if (road === undefined) continue;
    let nearest = Number.POSITIVE_INFINITY;
    for (const line of lines) {
      const distance = Math.hypot(road.x - line.foot.x, road.z - line.foot.z);
      const facing =
        ((road.x - line.foot.x) * line.nx + (road.z - line.foot.z) * line.nz) / distance;
      if (distance < 8 || distance > 40 || facing < 0.7) continue;
      if (distance < nearest) {
        nearest = distance;
        chosen = { along, line };
      }
    }
  }
  return chosen;
}

/**
 * #1679, the cornice's: of the walls under a cornice (`STYLE_CORNICE`), two
 * storeys high or more, on a four-cornered building, every bay line with
 * plain wall either side at the places {@link CORNICE_PROBE_AT} reads.
 */
function corniceLinesOf(plans: readonly FootprintPlan[]): OverhangLine[] {
  const stride = FOOTPRINT_VERTEX_FLOATS;
  const lines: OverhangLine[] = [];
  for (const plan of plans) {
    if (!plan.shop.cornice || plan.footprint.length !== 8) continue;
    const walls = plan.triangles.wall;
    for (let at = 0; at + 6 * stride <= walls.length; at += 6 * stride) {
      const f = (vertex: number, k: number): number => walls[at + vertex * stride + k] as number;
      const top = f(0, FACADE_OFFSET + 2);
      const skip = f(0, FACADE_OFFSET + 3);
      const flags = f(0, STYLE_OFFSET + 1);
      if (!(top > 0) || (flags & STYLE_CORNICE) === 0) continue;
      const style = { flags, width: f(0, STYLE_OFFSET + 2), extra: f(0, STYLE_OFFSET + 3) };
      let a: OverhangLine['foot'] | undefined;
      let b: OverhangLine['foot'] | undefined;
      let bays = 0;
      let floor = Number.POSITIVE_INFINITY;
      for (let vertex = 0; vertex < 6; vertex += 1) floor = Math.min(floor, f(vertex, 1));
      for (let vertex = 0; vertex < 6; vertex += 1) {
        if (f(vertex, 1) !== floor) continue;
        const point = { x: f(vertex, 0), y: floor, z: f(vertex, 2) };
        if (f(vertex, FACADE_OFFSET) === 0) a = point;
        else {
          b = point;
          bays = f(vertex, FACADE_OFFSET);
        }
      }
      // Two storeys or more, so that every place read is above a shop front and its sign band.
      if (a === undefined || b === undefined || bays < 2 || top < 2) continue;
      const height = top * STOREY_METRES;
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const bay = length / bays;
      const plain = (k: number): boolean =>
        [CORNICE_PROBE_AT.near, CORNICE_PROBE_AT.far].every((below) =>
          [-0.15, 0, 0.15].every((off) =>
            [-0.05, 0, 0.05].every(
              (up) =>
                facadePartAt(
                  k + off / bay,
                  (height - below + up) / STOREY_METRES,
                  top,
                  skip,
                  style,
                ) === 'wall',
            ),
          ),
        );
      for (let k = 1; k < bays; k += 1) {
        if (!plain(k)) continue;
        lines.push({
          foot: {
            x: a.x + ((b.x - a.x) / length) * k * bay,
            y: floor,
            z: a.z + ((b.z - a.z) / length) * k * bay,
          },
          nx: f(0, 3),
          nz: f(0, 5),
          height,
          projection: CORNICE.projection,
          half: 0.15,
          ex: (b.x - a.x) / length,
          ez: (b.z - a.z) / length,
        });
      }
    }
  }
  return lines;
}

/**
 * #1679, the awning's: of the shop fronts under an awning (their `skip` its
 * depth) in a white or cream trim, each one's left stile — its frame, the
 * trim's paint, top to foot (`facade.ts` §`shopFrontPartAt`).
 */
function awningLinesOf(plans: readonly FootprintPlan[]): OverhangLine[] {
  const stride = FOOTPRINT_VERTEX_FLOATS;
  const lines: OverhangLine[] = [];
  for (const plan of plans) {
    if (!plan.shop.awning) continue;
    // A white or cream trim: on a dark one the shadow's share of its light is
    // under the gate's tolerance three times over, however deep it is.
    const [r, g, b] = TRIM_PAINTS[plan.paint.trim] ?? [0, 0, 0];
    if (0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5) continue;
    const faces = plan.triangles.shopfront;
    for (let at = 0; at + 6 * stride <= faces.length; at += 6 * stride) {
      const f = (vertex: number, k: number): number => faces[at + vertex * stride + k] as number;
      if (f(0, FACADE_OFFSET + 2) !== FACADE_SHOPFRONT) continue;
      const depth = f(0, FACADE_OFFSET + 3);
      const height = f(0, STYLE_OFFSET + 3);
      if (!(depth > 0) || height < AWNING_PROBE_AT.far + 0.3) continue;
      let a: OverhangLine['foot'] | undefined;
      let b: OverhangLine['foot'] | undefined;
      for (let vertex = 0; vertex < 6; vertex += 1) {
        if (f(vertex, FACADE_OFFSET + 1) !== 0) continue;
        const point = { x: f(vertex, 0), y: f(vertex, 1), z: f(vertex, 2) };
        if (f(vertex, FACADE_OFFSET) === 0) a = point;
        else b = point;
      }
      if (a === undefined || b === undefined) continue;
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const ex = (b.x - a.x) / length;
      const ez = (b.z - a.z) / length;
      // The stile's middle: frame at either height, across the whole column read.
      const u = SHOP_FRONT.frame / 2;
      const framed = [AWNING_PROBE_AT.near, AWNING_PROBE_AT.far].every((below) =>
        [-0.02, 0, 0.02].every(
          (off) => shopFrontPartAt(u + off, height - below, length, height) === 'frame',
        ),
      );
      if (!framed) continue;
      lines.push({
        foot: { x: a.x + ex * u, y: a.y, z: a.z + ez * u },
        nx: f(0, 3),
        nz: f(0, 5),
        height,
        projection: depth,
        half: SHOP_FRONT.frame / 2,
        ex,
        ez,
      });
    }
  }
  return lines;
}

/**
 * #1679: the cornice's and the awning's shadows reach the screen. #1581's
 * mixed town, planned once for both, and a camera
 * {@link OVERHANG_PAIR_METRES} out from each face, level:
 *
 * - **the cornice's**: the nearest of {@link corniceLinesOf} facing the road.
 *   The sun square to it at {@link CORNICE_PROBE_SUN_DEGREES} throws the
 *   shadow `CORNICE.projection · tan 65°` under the cornice's edge, which is
 *   `OVERHANG_SHADOW.corniceRise` over the wall's top: the parapet's face
 *   under the cornice and the wall 0.12 m under its top are in it, and 1 m
 *   under is not.
 * - **the awning's**: the nearest of {@link awningLinesOf} facing the road.
 *   The sun is set {@link AWNING_PROBE_ROUND_DEGREES} round it so low that
 *   the shadow, `depth · s.y / s.z` under the valance's foot
 *   (`OVERHANG_SHADOW.awningEdge` under the top), ends
 *   {@link AWNING_PROBE_AT}'s `end` under the top: the stile 0.95 m under is
 *   in it and 1.75 m under is not.
 *
 * Both read with the shadows built, and then as the owner's
 * `&levers=-overhang-shadows` takes them out (`overhangShadowsOf`, once for
 * both, for it compiles every facade program again): the control, in which
 * none of the places is in a shadow. The weathering is out for both, as
 * #1658's probe has it.
 */
function overhangPairProbes(
  view: ReturnType<typeof threeGameRenderer.create>,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
): { readonly cornice: OverhangPairMeasurement; readonly awning: OverhangPairMeasurement } {
  const town = mixedTownFixture();
  const land = landClassMask(town.corridor);
  const mappedBuildings = mappedBuildingsOf(
    footprintPlans(town.corridor, land, town.profile, town.origin).plans,
  );
  const world: OverhangPairWorld = { town, land, mappedBuildings };
  const corniced = overhangLineFacingRoad(town, corniceLinesOf(mappedBuildings.plans));
  const awned = overhangLineFacingRoad(town, awningLinesOf(mappedBuildings.plans));
  // `depth · s.y / s.z` is `depth · tan e / cos r`: the elevation that ends it at `end`.
  const reach = AWNING_PROBE_AT.end - OVERHANG_SHADOW.awningEdge;
  const round = (AWNING_PROBE_ROUND_DEGREES * Math.PI) / 180;
  const awningDegrees =
    awned === undefined
      ? 0
      : (Math.atan2(reach * Math.cos(round), awned.line.projection) * 180) / Math.PI;
  const corniceSetup =
    corniced === undefined
      ? undefined
      : overhangPairSetup(
          world,
          canvas,
          corniced,
          { elevation: CORNICE_PROBE_SUN_DEGREES, round: 0 },
          [CORNICE_PROBE_AT.near, CORNICE_PROBE_AT.far, CORNICE_PROBE_AT.parapet],
        );
  const awningSetup =
    awned === undefined
      ? undefined
      : overhangPairSetup(
          world,
          canvas,
          awned,
          { elevation: awningDegrees, round: AWNING_PROBE_ROUND_DEGREES },
          [AWNING_PROBE_AT.near, AWNING_PROBE_AT.far],
        );
  const read = (setup: OverhangPairSetup | undefined): number[][] => {
    if (setup === undefined) return [];
    view.render(setup.frame);
    view.render(setup.frame);
    return overhangPairMeans(gl, canvas, setup);
  };
  weatheringOf(view, false);
  let corniceOn: number[][];
  let awningOn: number[][];
  let corniceOff: number[][];
  let awningOff: number[][];
  try {
    corniceOn = read(corniceSetup);
    awningOn = read(awningSetup);
    // The owner's lever, read as the page reads it.
    overhangShadowsOf(
      view,
      overhangShadowsWithLevers(parseConfig('?levers=-overhang-shadows').leversOff),
    );
    corniceOff = read(corniceSetup);
    awningOff = read(awningSetup);
  } finally {
    overhangShadowsOf(view, true);
    weatheringOf(view, true);
  }
  const cornice: OverhangPairMeasurement =
    corniceSetup === undefined
      ? NO_OVERHANG_PAIR
      : {
          aimed: true,
          metres: OVERHANG_PAIR_METRES,
          sunDegrees: CORNICE_PROBE_SUN_DEGREES,
          roundDegrees: 0,
          projection: CORNICE.projection,
          depth: CORNICE.projection * Math.tan((CORNICE_PROBE_SUN_DEGREES * Math.PI) / 180),
          pixels: corniceSetup.pixels,
          near: corniceOn[0] ?? [],
          far: corniceOn[1] ?? [],
          parapet: corniceOn[2] ?? [],
          nearOff: corniceOff[0] ?? [],
          farOff: corniceOff[1] ?? [],
          parapetOff: corniceOff[2] ?? [],
        };
  const awning: OverhangPairMeasurement =
    awningSetup === undefined || awned === undefined
      ? NO_OVERHANG_PAIR
      : {
          ...NO_OVERHANG_PAIR,
          aimed: true,
          metres: OVERHANG_PAIR_METRES,
          sunDegrees: awningDegrees,
          roundDegrees: AWNING_PROBE_ROUND_DEGREES,
          projection: awned.line.projection,
          depth: reach,
          pixels: awningSetup.pixels,
          near: awningOn[0] ?? [],
          far: awningOn[1] ?? [],
          nearOff: awningOff[0] ?? [],
          farOff: awningOff[1] ?? [],
        };
  return { cornice, awning };
}

/** What {@link weatheringProbe} publishes — #1661. */
interface WeatheringMeasurement {
  /** Whether a mapped render wall was found facing the road, with plain wall at both heights. */
  readonly aimed: boolean;
  /** How far the camera is from the wall, metres. */
  readonly metres: number;
  /** The wall {@link WEATHERING_PROBE_UP} above its floor, weathered. */
  readonly near: readonly number[];
  readonly far: readonly number[];
  /** The same two places with `-weathering`: main's program, and #1588's 0.4 m band alone. */
  readonly nearOff: readonly number[];
  readonly farOff: readonly number[];
}

/** How far above a wall's floor {@link weatheringProbe} reads it: **0.3 m** and **1.5 m**. */
const WEATHERING_PROBE_UP = [0.3, 1.5] as const;

/** How far {@link weatheringProbe}'s camera is from the wall: **5 m**. */
const WEATHERING_PROBE_METRES = 5;

const NO_WEATHERING: WeatheringMeasurement = {
  aimed: false,
  metres: 0,
  near: [],
  far: [],
  nearOff: [],
  farOff: [],
};

/**
 * #1661: a mapped wall's splash grime reaches the screen. #1581's mixed town
 * (`?town=mixed`'s): of the walls in the `render` photograph (not clapboard)
 * that face the road, 8 to 40 m from it somewhere from 1 000 m along it, on
 * a house with no porch, garage or shop front, the nearest bay line with
 * plain wall either side (`facade.ts` §`facadePartAt`) at both heights read,
 * and a camera {@link WEATHERING_PROBE_METRES} out from it, level, between
 * the two, the sun square to the wall at #1658's 60° so that both are lit
 * alike. The wall 0.3 m above its floor is in the grime and 1.5 m up is not.
 * Read weathered, and with the weathering taken out as the owner's
 * `&levers=-weathering` takes it (`weatheringOf`): main's program, in which
 * only #1588's 0.4 m band at the foot darkens the lower one, a little.
 */
function weatheringProbe(
  view: ReturnType<typeof threeGameRenderer.create>,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
): WeatheringMeasurement {
  const town = mixedTownFixture();
  const { profile, origin, corridor } = town;
  const land = landClassMask(corridor);
  const plans = footprintPlans(corridor, land, profile, origin).plans;
  const mappedBuildings = mappedBuildingsOf(plans);
  const stride = FOOTPRINT_VERTEX_FLOATS;
  type Point3 = { readonly x: number; readonly y: number; readonly z: number };
  interface Line {
    readonly foot: Point3;
    readonly nx: number;
    readonly nz: number;
  }
  const [nearUp, farUp] = WEATHERING_PROBE_UP;
  const lines: Line[] = [];
  for (const plan of plans) {
    if (plan.porch || plan.garage || plan.shop.front) continue;
    if (plan.surfaces.wall !== 'render' || plan.cladding.wall !== 'photograph') continue;
    const walls = plan.triangles.wall;
    for (let at = 0; at + 6 * stride <= walls.length; at += 6 * stride) {
      const f = (vertex: number, k: number): number => walls[at + vertex * stride + k] as number;
      const top = f(0, FACADE_OFFSET + 2);
      const skip = f(0, FACADE_OFFSET + 3);
      const flags = f(0, STYLE_OFFSET + 1);
      if (!(top > 0)) continue;
      // Clear of the eaves' shadow and the parapet's drip.
      if (top * STOREY_METRES < farUp + 2) continue;
      const style = { flags, width: f(0, STYLE_OFFSET + 2), extra: f(0, STYLE_OFFSET + 3) };
      let a: Point3 | undefined;
      let b: Point3 | undefined;
      let bays = 0;
      let floor = Number.POSITIVE_INFINITY;
      for (let vertex = 0; vertex < 6; vertex += 1) floor = Math.min(floor, f(vertex, 1));
      for (let vertex = 0; vertex < 6; vertex += 1) {
        if (f(vertex, 1) !== floor) continue;
        const point = { x: f(vertex, 0), y: floor, z: f(vertex, 2) };
        if (f(vertex, FACADE_OFFSET) === 0) a = point;
        else {
          b = point;
          bays = f(vertex, FACADE_OFFSET);
        }
      }
      if (a === undefined || b === undefined || bays < 2) continue;
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const bay = length / bays;
      const plain = (k: number): boolean =>
        [nearUp, farUp].every((up) =>
          [-0.15, 0, 0.15].every((off) =>
            [-0.1, 0, 0.1].every(
              (dy) =>
                facadePartAt(k + off / bay, (up + dy) / STOREY_METRES, top, skip, style) === 'wall',
            ),
          ),
        );
      for (let k = 1; k < bays; k += 1) {
        if (!plain(k)) continue;
        lines.push({
          foot: {
            x: a.x + ((b.x - a.x) / length) * k * bay,
            y: floor,
            z: a.z + ((b.z - a.z) / length) * k * bay,
          },
          nx: f(0, 3),
          nz: f(0, 5),
        });
      }
    }
  }
  const start = atStartLine(profile);
  let chosen: { readonly along: number; readonly line: Line } | undefined;
  for (let along = 1_000; along <= 2_000 && chosen === undefined; along += 50) {
    const road = drawnRoadFrame(profile, origin, along);
    if (road === undefined) continue;
    let nearest = Number.POSITIVE_INFINITY;
    for (const line of lines) {
      const distance = Math.hypot(road.x - line.foot.x, road.z - line.foot.z);
      const facing =
        ((road.x - line.foot.x) * line.nx + (road.z - line.foot.z) * line.nz) / distance;
      if (distance < 8 || distance > 40 || facing < 0.7) continue;
      if (distance < nearest) {
        nearest = distance;
        chosen = { along, line };
      }
    }
  }
  if (chosen === undefined) return NO_WEATHERING;
  const { line } = chosen;
  // A point `up` metres above the wall's floor, a little proud of it.
  const above = (up: number): Point3 => ({
    x: line.foot.x + line.nx * 0.01,
    y: line.foot.y + up,
    z: line.foot.z + line.nz * 0.01,
  });
  const nearPoint = above(nearUp);
  const farPoint = above(farUp);
  const eye = {
    x: line.foot.x + line.nx * WEATHERING_PROBE_METRES,
    y: (nearPoint.y + farPoint.y) / 2,
    z: line.foot.z + line.nz * WEATHERING_PROBE_METRES,
  };
  const headingX = -line.nx;
  const headingZ = -line.nz;
  const base = sceneFrame({
    profile,
    origin,
    state: { ...start, ride: { ...start.ride, distance: metres(chosen.along) } },
    worldCorridor: corridor,
    landClass: land,
    mappedBuildings,
    structureItems: REALISTIC_STRUCTURE_ITEMS,
  });
  // The sun square to the wall, as #1658's probe sets it, so that both heights are lit alike.
  const elevation = (OVERHANG_PROBE_SUN_DEGREES * Math.PI) / 180;
  const across = Math.hypot(line.nx, line.nz);
  const frame: SceneFrame = {
    ...base,
    scatter: [],
    markers: [],
    world: {
      ...base.world,
      sun: {
        ...base.world.sun,
        x: (line.nx / across) * Math.cos(elevation),
        y: Math.sin(elevation),
        z: (line.nz / across) * Math.cos(elevation),
      },
    },
    camera: {
      ...base.camera,
      x: eye.x + headingX * CAMERA_BEHIND_METRES,
      z: eye.z + headingZ * CAMERA_BEHIND_METRES,
      headingX,
      headingZ,
      eyeRoadY: eye.y - CAMERA_ABOVE_METRES,
      targetRoadY: eye.y,
    },
  };
  const meanAt = (point: Point3): number[] => {
    // A patch 0.16 m tall and five pixels wide: inside the grime's solid band
    // at 0.3 m, and wide enough that one streak or one brick is not the read.
    const top = pixelFor(frame, canvas, { ...point, y: point.y + 0.08 });
    const bottom = pixelFor(frame, canvas, { ...point, y: point.y - 0.08 });
    const x = Math.round((top.x + bottom.x) / 2) - 2;
    const y0 = Math.round(Math.min(top.y, bottom.y));
    const rows = Math.max(1, Math.round(Math.abs(top.y - bottom.y)));
    const pixels = readRegion(gl, x, y0, 5, rows);
    const sums = [0, 0, 0];
    for (let at = 0; at < pixels.length; at += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        sums[channel] = (sums[channel] ?? 0) + (pixels[at + channel] ?? 0);
      }
    }
    return sums.map((sum) => sum / (pixels.length / 4));
  };
  view.render(frame);
  view.render(frame);
  const near = meanAt(nearPoint);
  const far = meanAt(farPoint);
  // The owner's lever, read as the page reads it.
  weatheringOf(view, weatheringWithLevers(parseConfig('?levers=-weathering').leversOff));
  try {
    view.render(frame);
    view.render(frame);
    return {
      aimed: true,
      metres: WEATHERING_PROBE_METRES,
      near,
      far,
      nearOff: meanAt(nearPoint),
      farOff: meanAt(farPoint),
    };
  } finally {
    weatheringOf(view, true);
  }
}

/** What {@link facadeTrimProbe} publishes — #1663. */
interface FacadeTrimMeasurement {
  /** Whether a mapped brick wall's window was found facing the road, with plain wall over its lintel. */
  readonly aimed: boolean;
  /** How far the camera is from the wall, metres. */
  readonly metres: number;
  /** The wall {@link FACADE_TRIM_PROBE_ABOVE} over the window's head, trimmed: in its lintel, and over it. */
  readonly lintel: readonly number[];
  readonly over: readonly number[];
  /** The same two places with `-facade-trims`: main's program, the brick at both. */
  readonly lintelOff: readonly number[];
  readonly overOff: readonly number[];
}

/** How far over a window's head {@link facadeTrimProbe} reads the wall: **0.1 m** and **0.5 m**. */
const FACADE_TRIM_PROBE_ABOVE = [0.1, 0.5] as const;

/** How far {@link facadeTrimProbe}'s camera is from the wall: **4 m**. */
const FACADE_TRIM_PROBE_METRES = 4;

const NO_FACADE_TRIM: FacadeTrimMeasurement = {
  aimed: false,
  metres: 0,
  lintel: [],
  over: [],
  lintelOff: [],
  overOff: [],
};

/**
 * #1663: a lintel reaches the screen. #1581's mixed town (`?town=mixed`'s):
 * of the brick walls with sash windows (not clapboard) that face the road, 8
 * to 40 m from it somewhere from 1 000 m along it, on a house with no porch,
 * garage or shop front, the nearest window whose wall 0.1 m over its head is
 * its lintel and 0.5 m over is plain wall, both by the twin (`facade.ts`
 * §`trimPartAt`, §`facadePartAt`), and a camera {@link FACADE_TRIM_PROBE_METRES}
 * out from it, level, between the two, the sun square to the wall at #1658's
 * 60°. Read with the trims built, and with them taken out as the owner's
 * `&levers=-facade-trims` takes them (`facadeTrimsOf`): main's program, in
 * which both are the brick's photograph. #1658's shadow and #1661's
 * weathering are out for both, as #1658's probe takes the weathering out:
 * each has its own probe.
 */
function facadeTrimProbe(
  view: ReturnType<typeof threeGameRenderer.create>,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
): FacadeTrimMeasurement {
  const town = mixedTownFixture();
  const { profile, origin, corridor } = town;
  const land = landClassMask(corridor);
  const plans = footprintPlans(corridor, land, profile, origin).plans;
  const mappedBuildings = mappedBuildingsOf(plans);
  const stride = FOOTPRINT_VERTEX_FLOATS;
  type Point3 = { readonly x: number; readonly y: number; readonly z: number };
  interface Opening {
    /** The window's middle at its head, on the wall; the wall's outward normal and its direction. */
    readonly head: Point3;
    readonly nx: number;
    readonly nz: number;
    readonly ex: number;
    readonly ez: number;
  }
  const [lintelAbove, overAbove] = FACADE_TRIM_PROBE_ABOVE;
  const sashHead = WINDOW_SILL_METRES + SASH.height;
  const openings: Opening[] = [];
  for (const plan of plans) {
    if (plan.porch || plan.garage || plan.shop.front) continue;
    if (plan.surfaces.wall !== 'brick' || plan.cladding.wall !== 'photograph') continue;
    const walls = plan.triangles.wall;
    for (let at = 0; at + 6 * stride <= walls.length; at += 6 * stride) {
      const f = (vertex: number, k: number): number => walls[at + vertex * stride + k] as number;
      const top = f(0, FACADE_OFFSET + 2);
      const skip = f(0, FACADE_OFFSET + 3);
      const flags = f(0, STYLE_OFFSET + 1);
      if (!(top > 0) || (flags & STYLE_SASH) === 0) continue;
      const style = { flags, width: f(0, STYLE_OFFSET + 2), extra: f(0, STYLE_OFFSET + 3) };
      let a: Point3 | undefined;
      let b: Point3 | undefined;
      let bays = 0;
      let floor = Number.POSITIVE_INFINITY;
      for (let vertex = 0; vertex < 6; vertex += 1) floor = Math.min(floor, f(vertex, 1));
      for (let vertex = 0; vertex < 6; vertex += 1) {
        if (f(vertex, 1) !== floor) continue;
        const point = { x: f(vertex, 0), y: floor, z: f(vertex, 2) };
        if (f(vertex, FACADE_OFFSET) === 0) a = point;
        else {
          b = point;
          bays = f(vertex, FACADE_OFFSET);
        }
      }
      if (a === undefined || b === undefined || bays < 1) continue;
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const bay = length / bays;
      const face = { surface: 'brick' as const, bays };
      const ex = (b.x - a.x) / length;
      const ez = (b.z - a.z) / length;
      // Across the window's middle at both heights, and a little either side: the twin's part there.
      const reads = (
        k: number,
        storey: number,
        above: number,
        part: 'lintel' | undefined,
      ): boolean =>
        [-0.3, 0, 0.3].every((off) =>
          [-0.04, 0, 0.04].every((dy) => {
            const u = k + 0.5 + off / bay;
            const v = storey + (sashHead + above + dy) / STOREY_METRES;
            return (
              trimPartAt(u, v, top, skip, style, face) === part &&
              facadePartAt(u, v, top, skip, style) === 'wall'
            );
          }),
        );
      for (let storey = 0; storey + 1 <= top; storey += 1) {
        for (let k = 0; k < bays; k += 1) {
          if (!reads(k, storey, lintelAbove, 'lintel') || !reads(k, storey, overAbove, undefined)) {
            continue;
          }
          openings.push({
            head: {
              x: a.x + ex * (k + 0.5) * bay,
              y: floor + storey * STOREY_METRES + sashHead,
              z: a.z + ez * (k + 0.5) * bay,
            },
            nx: f(0, 3),
            nz: f(0, 5),
            ex,
            ez,
          });
        }
      }
    }
  }
  const start = atStartLine(profile);
  let chosen: { readonly along: number; readonly opening: Opening } | undefined;
  for (let along = 1_000; along <= 2_000 && chosen === undefined; along += 50) {
    const road = drawnRoadFrame(profile, origin, along);
    if (road === undefined) continue;
    let nearest = Number.POSITIVE_INFINITY;
    for (const opening of openings) {
      const distance = Math.hypot(road.x - opening.head.x, road.z - opening.head.z);
      const facing =
        ((road.x - opening.head.x) * opening.nx + (road.z - opening.head.z) * opening.nz) /
        distance;
      if (distance < 8 || distance > 40 || facing < 0.7) continue;
      if (distance < nearest) {
        nearest = distance;
        chosen = { along, opening };
      }
    }
  }
  if (chosen === undefined) return NO_FACADE_TRIM;
  const { opening } = chosen;
  // A point `above` metres over the window's head and `across` along the wall, a little proud of it.
  const over = (above: number, across = 0): Point3 => ({
    x: opening.head.x + opening.nx * 0.01 + opening.ex * across,
    y: opening.head.y + above,
    z: opening.head.z + opening.nz * 0.01 + opening.ez * across,
  });
  const eye = {
    x: opening.head.x + opening.nx * FACADE_TRIM_PROBE_METRES,
    y: opening.head.y + (lintelAbove + overAbove) / 2,
    z: opening.head.z + opening.nz * FACADE_TRIM_PROBE_METRES,
  };
  const headingX = -opening.nx;
  const headingZ = -opening.nz;
  const base = sceneFrame({
    profile,
    origin,
    state: { ...start, ride: { ...start.ride, distance: metres(chosen.along) } },
    worldCorridor: corridor,
    landClass: land,
    mappedBuildings,
    structureItems: REALISTIC_STRUCTURE_ITEMS,
  });
  // The sun square to the wall, as #1658's probe sets it, so that both heights are lit alike.
  const elevation = (OVERHANG_PROBE_SUN_DEGREES * Math.PI) / 180;
  const across = Math.hypot(opening.nx, opening.nz);
  const frame: SceneFrame = {
    ...base,
    scatter: [],
    markers: [],
    world: {
      ...base.world,
      sun: {
        ...base.world.sun,
        x: (opening.nx / across) * Math.cos(elevation),
        y: Math.sin(elevation),
        z: (opening.nz / across) * Math.cos(elevation),
      },
    },
    camera: {
      ...base.camera,
      x: eye.x + headingX * CAMERA_BEHIND_METRES,
      z: eye.z + headingZ * CAMERA_BEHIND_METRES,
      headingX,
      headingZ,
      eyeRoadY: eye.y - CAMERA_ABOVE_METRES,
      targetRoadY: eye.y,
    },
  };
  const meanAt = (above: number): number[] => {
    // A strip 0.6 m across the window's middle and 0.08 m tall: several bricks
    // wide, so that the read is the wall's and not one brick's or one joint's.
    const left = pixelFor(frame, canvas, over(above, -0.3));
    const right = pixelFor(frame, canvas, over(above, 0.3));
    const top = pixelFor(frame, canvas, over(above + 0.04));
    const bottom = pixelFor(frame, canvas, over(above - 0.04));
    const x = Math.round(Math.min(left.x, right.x));
    const width = Math.max(1, Math.round(Math.abs(right.x - left.x)));
    const y0 = Math.round(Math.min(top.y, bottom.y));
    const rows = Math.max(1, Math.round(Math.abs(top.y - bottom.y)));
    const pixels = readRegion(gl, x, y0, width, rows);
    const sums = [0, 0, 0];
    for (let at = 0; at < pixels.length; at += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        sums[channel] = (sums[channel] ?? 0) + (pixels[at + channel] ?? 0);
      }
    }
    return sums.map((sum) => sum / (pixels.length / 4));
  };
  // The trims alone: #1658's shadow and #1661's weathering have their own probes.
  overhangShadowsOf(view, false);
  weatheringOf(view, false);
  try {
    view.render(frame);
    view.render(frame);
    const lintel = meanAt(lintelAbove);
    const overLintel = meanAt(overAbove);
    // The owner's lever, read as the page reads it.
    facadeTrimsOf(view, facadeTrimsWithLevers(parseConfig('?levers=-facade-trims').leversOff));
    view.render(frame);
    view.render(frame);
    return {
      aimed: true,
      metres: FACADE_TRIM_PROBE_METRES,
      lintel,
      over: overLintel,
      lintelOff: meanAt(lintelAbove),
      overOff: meanAt(overAbove),
    };
  } finally {
    facadeTrimsOf(view, true);
    overhangShadowsOf(view, true);
    weatheringOf(view, true);
  }
}

/** What {@link townEdgeProbe} publishes — #1586. */
interface TownEdgeMeasurement {
  /**
   * The procedural structures and billboards in the frame: the issue's frame
   * fills the cap with them — since #3161 the cap of a rung of
   * `MIXED_TOWN_EDGE_RUNG` structures, which the view draws the frame at.
   */
  readonly structures: number;
  /** The mapped buildings the belt drew at the frame's refill. */
  readonly buildings: number;
  /**
   * The non-empty draw calls the mapped buildings added to the frame, at the
   * WebGL entry points: the frame less the same frame with none in it — and
   * with `-mapped-buildings` (the control, which must be 0).
   */
  readonly drawCalls: number;
  readonly drawCallsOff: number;
}

const NO_TOWN_EDGE: TownEdgeMeasurement = {
  structures: -1,
  buildings: 0,
  drawCalls: 0,
  drawCallsOff: -1,
};

/**
 * #1586: a town's edge with fields beyond it. #1581's mixed town
 * (`footprint-fixtures-testing.ts` §`mixedTownFixture`), the rider at 1 750 m,
 * where the hedges and fences beyond the town's end at 2 050 m and its lots
 * fill all 36 of the realistic rung's structure slots. Until #1586 the
 * procedural structures were all taken first and no mapped building was drawn
 * here; ranked together by distance, the houses round the rider are. The
 * frame is the view's own: its scatter, through `updateMapped`. The control
 * of the old rule is `mapped-building-belt.test.ts` §"#1586", in Node.
 *
 * ⚠️ **Drawn on a rung of `MIXED_TOWN_EDGE_RUNG` structures, not the realistic
 * rung's 36** — #3161. Since #3132 no procedural building stands on a mapped
 * building's plot, and the frame carries 15 structures, so at 36 the cap is
 * never full and the town would be drawn whatever the ranking did. The Node
 * twin was moved to the same rung by #3132; this is the same frame, its plans
 * without the shops' aprons as the twin's are (#2848), drawn at the same rung,
 * and the view is put back on `top` after it.
 */
function townEdgeProbe(
  view: ReturnType<typeof threeGameRenderer.create>,
  top: QualitySettings,
): TownEdgeMeasurement {
  view.setQuality({ ...top, structureItems: MIXED_TOWN_EDGE_RUNG });
  try {
    return townEdgeAtTheRung(view);
  } finally {
    view.setQuality(top);
  }
}

/** {@link townEdgeProbe}'s frame and reading, on a view already on the probe's rung. */
function townEdgeAtTheRung(view: ReturnType<typeof threeGameRenderer.create>): TownEdgeMeasurement {
  const { profile, origin, corridor } = mixedTownFixture();
  const land = landClassMask(corridor);
  const plans = footprintPlans(corridor, land, profile, origin, undefined, undefined, {
    shopAprons: false,
  }).plans;
  const start = atStartLine(profile);
  const frame = sceneFrame({
    profile,
    origin,
    state: { ...start, ride: { ...start.ride, distance: metres(1_750) } },
    worldCorridor: corridor,
    landClass: land,
    // A new index, so the view refills for this frame whatever ran before it.
    mappedBuildings: mappedBuildingsOf(plans),
    structureItems: REALISTIC_STRUCTURE_ITEMS,
  });
  if (frame.mappedBuildings === undefined) return NO_TOWN_EDGE;
  const bare: SceneFrame = { ...frame };
  delete (bare as { mappedBuildings?: unknown }).mappedBuildings;
  const callsAdded = (): number => {
    let added = 0;
    countingNonEmptyDrawCalls((calls) => {
      view.render(frame);
      const before = calls();
      view.render(frame);
      const withTown = calls() - before;
      view.render(bare);
      const middle = calls();
      view.render(bare);
      added = withTown - (calls() - middle);
    });
    return added;
  };
  const drawCalls = callsAdded();
  const buildings = mappedBuildingStatsOf(view)?.stats.buildings ?? 0;
  mappedBuildingsShownOf(view, false);
  let drawCallsOff: number;
  try {
    drawCallsOff = callsAdded();
  } finally {
    mappedBuildingsShownOf(view, true);
  }
  const structures =
    frame.scatter.filter((item) => Object.hasOwn(STRUCTURE_FOOTPRINTS, item.kind)).length +
    frame.billboards.length;
  return { structures, buildings, drawCalls, drawCallsOff };
}

/** What {@link levellingProbe} publishes — #1547. */
interface LevellingMeasurement {
  /**
   * The drawn ground's height at the four corners of the block's centre
   * footprint, each less the road's at the nearest centreline point, read off
   * the renderer's own position attribute: with the land-class mask, and —
   * the `-levelling` control — the same frame's ground built with none.
   */
  readonly levelled: readonly number[];
  readonly unlevelled: readonly number[];
}

const NO_LEVELLING: LevellingMeasurement = { levelled: [], unlevelled: [] };

/**
 * #1547: a mapped residential block 40–200 m off a 6 % climb, from 1 000 m to
 * 1 300 m along it, and the 40 m footprint at its centre — 1 150 m along,
 * 120 m out — seen from 1 050 m. The frame is built with the block's
 * land-class mask, as a ride's is (`SceneInput.landClass`), drawn, and the
 * four corners read off the position attribute the view uploaded
 * (`three-renderer.ts` §`terrainPositionsOf`) through `ground-blob.ts`
 * §`groundUnder`, which finds the triangle under a point.
 *
 * ⚠️ The corridor is built here rather than read from `?corridor=archive`,
 * as #1551's probe builds its own: #1539's archive fixture holds no block a
 * known distance from a climb, and what is measured is the ground under a
 * known block. The control is the issue's `&levers=-levelling`, taken in the
 * same run: the same frame, its ground built with `NO_LAND_CLASS`.
 */
function levellingProbe(view: ReturnType<typeof threeGameRenderer.create>): LevellingMeasurement {
  const profile = steadyClimb();
  const origin = corridorOrigin(profile);
  const at = (along: number, lateral: number): readonly [number, number] | undefined => {
    const road = drawnRoadFrame(profile, origin, along);
    return road === undefined
      ? undefined
      : [road.x + road.normalX * lateral, road.z + road.normalZ * lateral];
  };
  const corners = [at(1_000, 40), at(1_300, 40), at(1_300, 200), at(1_000, 200)];
  const footprint = [at(1_130, 100), at(1_170, 100), at(1_130, 140), at(1_170, 140)];
  if ([...corners, ...footprint].some((point) => point === undefined)) return NO_LEVELLING;
  const corridor: WorldCorridor = {
    routeId: 'harness-1547',
    origin,
    covered: () => true,
    coveredBoxes: [{ minX: -2_000, maxX: 2_000, minZ: -2_000, maxZ: 5_000 }],
    landUse: [
      {
        layer: 'landuse',
        kind: 'residential',
        rings: [Float32Array.from(corners.flatMap((point) => point ?? []))],
      },
    ],
    buildings: [],
    paths: [],
    streets: [],
  };
  const land = landClassMask(corridor);
  const start = atStartLine(profile);
  const frame = sceneFrame({
    profile,
    origin,
    state: { ...start, ride: { ...start.ride, distance: metres(1_050) } },
    worldCorridor: corridor,
    landClass: land,
    // #1583: the lots' town, as `GameView` hands it.
    mappedTown: mappedTown(corridor, footprintPlans(corridor, land, profile, origin).plans),
  });
  const read = (drawn: SceneFrame): number[] => {
    view.render(drawn);
    const mesh = { ...drawn.terrain.mesh, vertices: terrainPositionsOf(view) };
    return footprint.map((point) => {
      const [x, z] = point ?? [0, 0];
      const under = { y: Number.NaN, nx: 0, ny: 1, nz: 0 };
      if (!groundUnder(mesh, drawn.corridor.centre, x, z, under)) return Number.NaN;
      let nearest = Number.POSITIVE_INFINITY;
      let road = Number.NaN;
      for (const each of drawn.corridor.centre) {
        const apart = Math.hypot(each.x - x, each.z - z);
        if (apart < nearest) {
          nearest = apart;
          road = each.y;
        }
      }
      return under.y - road;
    });
  };
  const levelled = read(frame);
  const unlevelled = read({
    ...frame,
    terrain: {
      ...frame.terrain,
      mesh: terrainCorridor(profile, origin, frame.corridor, scatterSeed(profile), NO_LAND_CLASS),
    },
  });
  return { levelled, unlevelled };
}

/** What {@link lotsProbe} publishes — #1550. */
interface LotsMeasurement {
  /** Houses in the frame standing on mapped built-up land, with the lots and with `-lots`. */
  readonly houses: number;
  readonly housesOff: number;
  /**
   * The mean colour of a 3 × 3 square at the nearest of those houses — its
   * centre 3 m up, projected from its geometry — drawn, and with `-lots`, when
   * the same square must read the ground behind it.
   */
  readonly onRgb: readonly number[];
  readonly offRgb: readonly number[];
}

const NO_LOTS: LotsMeasurement = { houses: 0, housesOff: 0, onRgb: [], offRgb: [] };

/**
 * #1550: a mapped town with no footprints — a residential polygon 60 m either
 * side of the level road from 1 000 m to 1 400 m along, every tile there read,
 * no buildings in it — seen from 1 060 m. The frame is built with the
 * corridor and its land-class mask, as a ride's is, so `structuresAt` fills
 * the street with procedural lots; the control is the issue's `&levers=-lots`,
 * the same frame with `SceneInput.lotsOff`.
 *
 * ⚠️ The corridor is built here rather than read from `?corridor=archive`, as
 * #1547's and #1551's probes build theirs: #1539's archive fixture holds no
 * residential land within a lot's reach of the road (its block is ~70 m off
 * it), and what is measured is a lot on a known stretch.
 */
function lotsProbe(
  view: ReturnType<typeof threeGameRenderer.create>,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
): LotsMeasurement {
  const lotsTown = lotsTownForHarness();
  if (lotsTown === undefined) return NO_LOTS;
  const { profile, origin, corridor, land, town } = lotsTown;
  const start = atStartLine(profile);
  const frameWith = (lotsOff: boolean): SceneFrame =>
    sceneFrame({
      profile,
      origin,
      state: { ...start, ride: { ...start.ride, distance: metres(1_060) } },
      worldCorridor: corridor,
      landClass: land,
      lotsOff,
      // #1583: the lots' town, as `GameView` hands it.
      mappedTown: town,
    });
  const lots = frameWith(false);
  const off = frameWith(true);
  const housesOf = (frame: SceneFrame): ScatterItem[] =>
    frame.scatter.filter(
      (item) => item.kind === 'building' && land.classAt(item.x, item.z) === 'built-up',
    );
  const houses = housesOf(lots);
  // The nearest house at least 25 m ahead whose square is on the canvas.
  const pose = lots.camera;
  const probe = houses
    .map((house) => ({
      house,
      ahead: (house.x - pose.x) * pose.headingX + (house.z - pose.z) * pose.headingZ,
    }))
    .filter(({ ahead }) => ahead >= 25)
    .map(({ house }) => ({
      house,
      pixel: pixelFor(lots, canvas, { x: house.x, y: house.y + 3, z: house.z }),
    }))
    .filter(
      ({ pixel }) =>
        pixel.x >= 2 && pixel.x < canvas.width - 2 && pixel.y >= 2 && pixel.y < canvas.height - 2,
    )
    .sort(
      (a, b) =>
        Math.hypot(a.house.x - pose.x, a.house.z - pose.z) -
        Math.hypot(b.house.x - pose.x, b.house.z - pose.z),
    )[0];
  if (probe === undefined) return { ...NO_LOTS, houses: houses.length };
  const meanAt = (frame: SceneFrame): number[] => {
    view.render(frame);
    const pixels = readRegion(
      gl,
      Math.round(probe.pixel.x) - 1,
      Math.round(probe.pixel.y) - 1,
      3,
      3,
    );
    const sums = [0, 0, 0];
    for (let index = 0; index < pixels.length; index += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        sums[channel] = (sums[channel] ?? 0) + (pixels[index + channel] ?? 0);
      }
    }
    return sums.map((sum) => sum / 9);
  };
  return {
    houses: houses.length,
    housesOff: housesOf(off).length,
    onRgb: meanAt(lots),
    offRgb: meanAt(off),
  };
}

/**
 * #1550's mapped town with no footprints, which `structuresAt` fills with
 * procedural lots — a residential polygon 60 m either side of the level road
 * from 1 000 m to 1 400 m along, every tile there read, no buildings in it:
 * {@link lotsProbe}'s, and since #1665 {@link lotRealismProbe}'s.
 *
 * ⚠️ The corridor is built here rather than read from `?corridor=archive`, as
 * #1547's and #1551's probes build theirs: #1539's archive fixture holds no
 * residential land within a lot's reach of the road (its block is ~70 m off
 * it), and what is measured is a lot on a known stretch.
 */
function lotsTownForHarness():
  | {
      readonly profile: ReturnType<typeof routeProfile>;
      readonly origin: ReturnType<typeof corridorOrigin>;
      readonly corridor: WorldCorridor;
      readonly land: ReturnType<typeof landClassMask>;
      readonly town: ReturnType<typeof mappedTown>;
    }
  | undefined {
  const profile = northRouteForHarness();
  const origin = corridorOrigin(profile);
  const at = (along: number, lateral: number): readonly [number, number] | undefined => {
    const road = drawnRoadFrame(profile, origin, along);
    return road === undefined
      ? undefined
      : [road.x + road.normalX * lateral, road.z + road.normalZ * lateral];
  };
  const corners = [at(1_000, -60), at(1_400, -60), at(1_400, 60), at(1_000, 60)];
  if (corners.some((point) => point === undefined)) return undefined;
  const xs = corners.map((point) => point?.[0] ?? 0);
  const zs = corners.map((point) => point?.[1] ?? 0);
  const corridor: WorldCorridor = {
    routeId: 'harness-1550',
    origin,
    covered: () => true,
    // Only the town's own stretch is read: the procedural world decides the rest.
    coveredBoxes: [
      {
        minX: Math.min(...xs) - 100,
        maxX: Math.max(...xs) + 100,
        minZ: Math.min(...zs) - 100,
        maxZ: Math.max(...zs) + 100,
      },
    ],
    landUse: [
      {
        layer: 'landuse',
        kind: 'residential',
        rings: [Float32Array.from(corners.flatMap((point) => point ?? []))],
      },
    ],
    buildings: [],
    paths: [],
    streets: [],
  };
  const land = landClassMask(corridor);
  const town = mappedTown(corridor, footprintPlans(corridor, land, profile, origin).plans);
  return { profile, origin, corridor, land, town };
}

/** What {@link lotRealismProbe} publishes — #1665. */
interface LotRealismMeasurement {
  /** Whether a lot house was found with a plain side wall and a row of front windows to aim at. */
  readonly aimed: boolean;
  /** A lot's side wall {@link WEATHERING_PROBE_UP} above its ground: with the realism, and with `-lot-realism`. */
  readonly near: readonly number[];
  readonly far: readonly number[];
  readonly nearOff: readonly number[];
  readonly farOff: readonly number[];
  /** Two neighbouring panes of its front's upper row: with the realism, and with `-lot-realism`. */
  readonly left: readonly number[];
  readonly right: readonly number[];
  readonly leftOff: readonly number[];
  readonly rightOff: readonly number[];
  /** How many pane pairs were read to find two that match with the realism out. */
  readonly pairsTried: number;
}

const NO_LOT_REALISM: LotRealismMeasurement = {
  aimed: false,
  near: [],
  far: [],
  nearOff: [],
  farOff: [],
  left: [],
  right: [],
  leftOff: [],
  rightOff: [],
  pairsTried: 0,
};

/** How far {@link lotRealismProbe}'s camera stands from a lot's panes: **8 m**, square on. */
const LOT_PANES_PROBE_METRES = 8;

/**
 * #1665: a procedural lot's wall is weathered, and two neighbouring lot panes
 * show two rooms. #1550's lot town ({@link lotsTownForHarness}), its houses
 * drawn as lots (`building`, painted, no model), the nearest first:
 *
 * - **the wall**: the house's `+x` side wall, `buildings.ts` §`buildingPlan`'s,
 *   at a place no opening comes within 0.4 m of, read
 *   {@link WEATHERING_PROBE_UP} above the lot's ground — 0.3 m in the splash
 *   grime and 1.5 m above it — from {@link WEATHERING_PROBE_METRES} out,
 *   level, the sun square to the wall at #1658's 60°, as #1661's probe reads
 *   a mapped wall;
 * - **the panes**: two windows side by side in the front's upper row
 *   (`glassPanesOf`, one apart, so an even and an odd), each read a little
 *   off its middle, clear of any bar, from {@link LOT_PANES_PROBE_METRES} out,
 *   square on to the point between them. #1550's glass is one flat pane, so a
 *   pair is kept where the two read the same within
 *   {@link ROOMS_PROBE_TOLERANCE} with the realism out.
 *
 * Each read with the realism built and with it taken out as the owner's
 * `&levers=-lot-realism` takes it (`lotRealismOf`).
 */
function lotRealismProbe(
  view: ReturnType<typeof threeGameRenderer.create>,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
): LotRealismMeasurement {
  const lotsTown = lotsTownForHarness();
  if (lotsTown === undefined) return NO_LOT_REALISM;
  const { profile, origin, corridor, land, town } = lotsTown;
  const start = atStartLine(profile);
  type Point3 = { readonly x: number; readonly y: number; readonly z: number };
  const base = sceneFrame({
    profile,
    origin,
    state: { ...start, ride: { ...start.ride, distance: metres(1_060) } },
    worldCorridor: corridor,
    landClass: land,
    mappedTown: town,
  });
  // Only the buildings: no tree, hedge or post between a camera and its wall.
  const buildings = base.scatter.filter((item) => item.kind === 'building');
  const houses = buildings
    .filter(
      (item) =>
        item.paint !== undefined &&
        item.house === undefined &&
        land.classAt(item.x, item.z) === 'built-up',
    )
    .sort(
      (a, b) =>
        Math.hypot(a.x - base.camera.x, a.z - base.camera.z) -
        Math.hypot(b.x - base.camera.x, b.z - base.camera.z),
    );
  /** A house-local point and direction in the world, as the structure belt places its instance. */
  const toWorld = (house: ScatterItem, p: readonly [number, number, number]): Point3 => {
    const cos = Math.cos(house.rotation);
    const sin = Math.sin(house.rotation);
    const [x, y, z] = p.map((value) => value * house.scale) as [number, number, number];
    return { x: house.x + cos * x + sin * z, y: house.y + y, z: house.z - sin * x + cos * z };
  };
  const turned = (house: ScatterItem, n: readonly number[]): { x: number; z: number } => {
    const cos = Math.cos(house.rotation);
    const sin = Math.sin(house.rotation);
    const [x = 0, , z = 0] = n;
    return { x: cos * x + sin * z, z: -sin * x + cos * z };
  };
  const frameFor = (
    eye: Point3,
    headingX: number,
    headingZ: number,
    sunNormal?: { x: number; z: number },
  ): SceneFrame => {
    const elevation = (OVERHANG_PROBE_SUN_DEGREES * Math.PI) / 180;
    return {
      ...base,
      scatter: buildings,
      markers: [],
      world:
        sunNormal === undefined
          ? base.world
          : {
              ...base.world,
              sun: {
                ...base.world.sun,
                x: sunNormal.x * Math.cos(elevation),
                y: Math.sin(elevation),
                z: sunNormal.z * Math.cos(elevation),
              },
            },
      camera: {
        ...base.camera,
        x: eye.x + headingX * CAMERA_BEHIND_METRES,
        z: eye.z + headingZ * CAMERA_BEHIND_METRES,
        headingX,
        headingZ,
        eyeRoadY: eye.y - CAMERA_ABOVE_METRES,
        targetRoadY: eye.y,
      },
    };
  };
  const patchAt = (frame: SceneFrame, point: Point3, rows: number, columns: number): number[] => {
    const centre = pixelFor(frame, canvas, point);
    const pixels = readRegion(
      gl,
      Math.round(centre.x) - Math.floor(columns / 2),
      Math.round(centre.y) - Math.floor(rows / 2),
      columns,
      rows,
    );
    const sums = [0, 0, 0];
    for (let at = 0; at < pixels.length; at += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        sums[channel] = (sums[channel] ?? 0) + (pixels[at + channel] ?? 0);
      }
    }
    return sums.map((sum) => sum / (pixels.length / 4));
  };
  const apart = (x: readonly number[], y: readonly number[]): number =>
    Math.max(...x.map((value, channel) => Math.abs(value - (y[channel] ?? 0))));
  const lever = (): void =>
    lotRealismOf(view, lotRealismWithLevers(parseConfig('?levers=-lot-realism').leversOff));
  const [nearUp, farUp] = WEATHERING_PROBE_UP;
  let tried = 0;
  try {
    // The control first: the realism out, until a pair matches.
    lever();
    for (const house of houses.slice(0, 6)) {
      const plan = buildingPlan('building', house.variant);
      const side = plan.openings.find((opening) => opening.face.normal[0] > 0.99);
      if (side === undefined) continue;
      const { face, wall } = side;
      // A place on the side wall no opening comes within 0.4 m of.
      const clear = (u: number): boolean =>
        plan.openings.every((opening) => {
          if (opening.face.normal[0] < 0.99) return true;
          const us = opening.outline.map(([value]) => value);
          return u < Math.min(...us) - 0.4 || u > Math.max(...us) + 0.4;
        });
      let u: number | undefined;
      for (let at = wall.uMin + 0.5; at <= wall.uMax - 0.5; at += 0.1) {
        if (clear(at)) {
          u = at;
          break;
        }
      }
      // The front's upper row: two windows side by side, numbered one apart.
      const panes = glassPanesOf(plan);
      const row = panes
        .map((pane, index) => ({ pane, index }))
        .filter(({ pane }) => pane.face.normal[2] > 0.99)
        .map(({ pane, index }) => {
          const us = pane.outline.map(([value]) => value);
          const vs = pane.outline.map(([, value]) => value);
          return {
            index,
            face: pane.face,
            u0: Math.min(...us),
            u1: Math.max(...us),
            v0: Math.min(...vs),
            v1: Math.max(...vs),
          };
        });
      const top = Math.max(...row.map((pane) => pane.v0));
      const upper = row
        .filter((pane) => Math.abs(pane.v0 - top) < 0.01)
        .sort((a, b) => a.u0 - b.u0);
      if (u === undefined || upper.length < 2) continue;
      // The wall, 5 m out from its plain place, the sun square to it.
      const wallNormal = turned(house, face.normal);
      const onWall = (up: number): Point3 =>
        toWorld(house, [
          face.origin[0] + face.right[0] * (u ?? 0) + face.normal[0] * 0.01,
          up,
          face.origin[2] + face.right[2] * (u ?? 0) + face.normal[2] * 0.01,
        ]);
      const wallFoot = onWall(0);
      const wallFrame = frameFor(
        {
          x: wallFoot.x + wallNormal.x * WEATHERING_PROBE_METRES,
          y: house.y + ((nearUp + farUp) / 2) * house.scale,
          z: wallFoot.z + wallNormal.z * WEATHERING_PROBE_METRES,
        },
        -wallNormal.x,
        -wallNormal.z,
        wallNormal,
      );
      // The panes: a little off each middle, toward its lower outer corner, clear of a bar.
      const pairs = upper.slice(1).map((pane, at) => [upper[at], pane] as const);
      for (const [a, b] of pairs) {
        if (a === undefined) continue;
        tried += 1;
        const paneAt = (pane: typeof a): Point3 =>
          toWorld(house, [
            pane.face.origin[0] +
              pane.face.right[0] * (pane.u0 + (pane.u1 - pane.u0) * 0.3) +
              pane.face.normal[0] * 0.02,
            pane.v0 + (pane.v1 - pane.v0) * 0.3,
            pane.face.origin[2] +
              pane.face.right[2] * (pane.u0 + (pane.u1 - pane.u0) * 0.3) +
              pane.face.normal[2] * 0.02,
          ]);
        const leftAt = paneAt(a);
        const rightAt = paneAt(b);
        const frontNormal = turned(house, a.face.normal);
        const middle = {
          x: (leftAt.x + rightAt.x) / 2,
          y: leftAt.y,
          z: (leftAt.z + rightAt.z) / 2,
        };
        const paneFrame = frameFor(
          {
            x: middle.x + frontNormal.x * LOT_PANES_PROBE_METRES,
            y: middle.y,
            z: middle.z + frontNormal.z * LOT_PANES_PROBE_METRES,
          },
          -frontNormal.x,
          -frontNormal.z,
        );
        view.render(paneFrame);
        view.render(paneFrame);
        const leftOff = patchAt(paneFrame, leftAt, 3, 3);
        const rightOff = patchAt(paneFrame, rightAt, 3, 3);
        if (apart(leftOff, rightOff) >= ROOMS_PROBE_TOLERANCE) continue;
        view.render(wallFrame);
        view.render(wallFrame);
        const nearOff = patchAt(wallFrame, onWall(nearUp), 5, 5);
        const farOff = patchAt(wallFrame, onWall(farUp), 5, 5);
        lotRealismOf(view, true);
        view.render(paneFrame);
        view.render(paneFrame);
        const left = patchAt(paneFrame, leftAt, 3, 3);
        const right = patchAt(paneFrame, rightAt, 3, 3);
        view.render(wallFrame);
        view.render(wallFrame);
        return {
          aimed: true,
          near: patchAt(wallFrame, onWall(nearUp), 5, 5),
          far: patchAt(wallFrame, onWall(farUp), 5, 5),
          nearOff,
          farOff,
          left,
          right,
          leftOff,
          rightOff,
          pairsTried: tried,
        };
      }
    }
    return { ...NO_LOT_REALISM, pairsTried: tried };
  } finally {
    lotRealismOf(view, true);
  }
}

/** Six kilometres of level, low farmland — somewhere a village stands. */
function northRouteForHarness(): ReturnType<typeof routeProfile> {
  return northRoute(6_000, () => 40);
}

/** What {@link settlementProbe} reports when it did not run. */
const NO_SETTLEMENT: SettlementMeasurement = {
  structures: 0,
  kinds: 0,
  pixels: 0,
  drawCalls: 0,
  drawCallsBare: 0,
  withMs: 0,
  withoutMs: 0,
  timedFrames: 0,
  pavement: NO_PAVEMENT,
  slopedOnTheHill: 0,
  slopedDrawn: 0,
};

/** What {@link waterProbe} reports when it did not run. */
const NO_WATER: WaterMeasurement = {
  crossings: 0,
  beside: NOWHERE,
  besideDry: NOWHERE,
  deck: NOWHERE,
  deckDry: NOWHERE,
  underDeck: NOWHERE,
  drawCalls: 0,
  drawCallsDry: 0,
  shadedMs: 0,
  flatMs: 0,
  timedFrames: 0,
  rippleBanding: 0,
  rippleBandingUnfiltered: 0,
  ripplePairs: 0,
};

/** What one rider's silhouette looks like, drawn alone. @see colourProbes */
interface RiderProbe {
  readonly mean: Pixel;
  readonly pixels: number;
}

/**
 * The colour claims of #366 and #368, read back off a drawing buffer.
 *
 * ⚠️ **Its own canvas and its own view**, for the reason the model measurement
 * above has one: everything here needs several renders of frames that are not
 * the sweep's, and reusing the sweep's view would leave its counters holding
 * them.
 */
function colourProbes(probe: SceneFrame): {
  readonly texturesCreated: number;
  readonly texturesBaseline: number;
  readonly treeRed: number;
  readonly treeGreen: number;
  readonly buildingGreen: number;
  readonly buildingBlue: number;
  readonly riders: Readonly<Record<string, RiderProbe>>;
  readonly riderBuriedPixels: number;
  readonly botCrankPixels: number;
  readonly contactShadowPixels: Readonly<Record<string, number>>;
  readonly contactShadowLuminance: Readonly<Record<string, readonly [number, number]>>;
  readonly contactShadowNoise: number;
} {
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 400;
  let treeRed = 0;
  let treeGreen = 0;
  let buildingGreen = 0;
  let buildingBlue = 0;
  let botCrankPixels = 0;
  let riderBuriedPixels = 0;
  const riders: Record<string, RiderProbe> = {};
  let textures = 0;
  let baselineTextures = 0;
  let contactShadowNoise = 0;
  const contactShadowPixels: Record<string, number> = {};
  const contactShadowLuminance: Record<string, readonly [number, number]> = {};
  countingTextures((counted) => {
    // ⚠️ Shadows OFF for the colour claims (#426): a rider's mean silhouette
    // colour is the rider's, and a blob of darkened road around the wheels
    // would be averaged into it. They are turned on below, for the shadow's own.
    const view = threeGameRenderer.create(canvas, NO_RIDER_SHADOWS);
    view.resize(600, 400);
    const gl = canvas.getContext('webgl2');
    const whole = () =>
      gl === null ? new Uint8Array(0) : readRegion(gl, 0, 0, canvas.width, canvas.height);
    // ⚠️ **Baselined against a frame with nothing in it, not against zero.**
    // three allocates four textures of its own the first time it renders
    // anything at all — a 1 × 1 for each of the 2D, array, 3D and cube
    // samplers its default uniforms declare — and they exist whether or not
    // this program has an image anywhere. What #366's fourth criterion is
    // about is whether the **scenery** adds one, so the baseline is taken
    // after the first frame and what is published is the difference.
    // ⚠️ **And with no gate and no billboard in it — #966**: the gates'
    // wordmark is the one texture the stylised world may upload, and it is
    // uploaded the first time a frame draws a board, so the baseline frame
    // must not, or the count below could not see it.
    view.render({ ...probe, markers: [], scatter: [], lines: [], billboards: [] });
    const baseline = counted();
    baselineTextures = baseline;

    // ⚠️ **One kind at a time, close enough to fill a good share of the
    // frame.** The probe frame's own items are 40 m to 115 m up the road, which
    // is a few hundred pixels between them; a colour read off that would be
    // mostly fog. Each is moved to 12 m and scaled up, which changes nothing
    // about what colour it is.
    const pose = probe.camera;
    const closeUp = (kind: SceneryKind): SceneFrame => ({
      ...probe,
      markers: [],
      scatter: [{ ...placedAhead(pose, kind, 0, 14, 0), scale: 1.4 }],
    });
    const empty: SceneFrame = { ...probe, markers: [], scatter: [] };
    view.render(empty);
    const nothing = whole();
    view.render(closeUp('tree-broadleaf'));
    const tree = channelLead(whole(), nothing);
    treeRed = tree.red;
    treeGreen = tree.green;
    view.render(closeUp('building'));
    const building = channelLead(whole(), nothing);
    buildingGreen = building.green;
    buildingBlue = building.blue;

    // ------------------------------------------------ the riders — #368
    //
    // ⚠️ **Each alone, at the same place, on the same frame**, so the only
    // thing that differs between the three is the tint. Drawing them together
    // would measure whichever happened to be in front.
    //
    // ⚠️ **At the road's own height 8 m up it — #455.** This used the camera
    // pose's `y`, the road height at the RIDER, and the harness route climbs
    // at 5 %: 8 m on, the tarmac is 0.4 m higher, so every rider this probe
    // drew stood with its wheels and the lower half of its frame inside the
    // road. #448 moved the shadow probe below onto the tarmac and left the
    // colour probes measuring half-buried bicycles; this puts all of them on
    // it. `game.browser.spec.ts` §"draws each of the three in its own colour"
    // publishes the silhouette sizes, which grew when this landed.
    const onTarmac = onTheRoad(probe, 8, 0);
    const alone = (kind: 'rider' | 'bot' | 'ghost', at: number): SceneFrame => ({
      ...probe,
      scatter: [],
      markers: [
        {
          kind,
          x: pose.x + 8 * pose.headingX,
          y: onTarmac.y,
          z: pose.z + 8 * pose.headingZ,
          headingX: pose.headingX,
          headingZ: pose.headingZ,
          lean: 0,
          bodyLean: 0,
          pedalling: 0,
          rideSeconds: 0,
          crankAngle: at,
        },
      ],
    });
    for (const kind of ['rider', 'bot', 'ghost'] as const) {
      view.render(alone(kind, 0));
      const found = meanOver(whole(), nothing);
      riders[kind] = { mean: found.mean, pixels: found.pixels };
    }
    // The control for #455: the rider where `alone` used to stand it.
    const buried = alone('rider', 0);
    view.render({ ...buried, markers: buried.markers.map((each) => ({ ...each, y: pose.y })) });
    riderBuriedPixels = meanOver(whole(), nothing).pixels;
    // Half a turn of the bot's own cranks, which is what half a development of
    // road does to them. A quarter, for the reason the rider's probe gives.
    view.render(alone('bot', 0));
    const botAtTop = whole();
    view.render(alone('bot', Math.PI / 2));
    botCrankPixels = shadingAcross(whole(), botAtTop).pixels;

    // ---------------------------------------- the contact shadows — #426
    //
    // Each rider alone, at the same place, first with the shadows off and
    // then with the `'contact'` every ladder rung draws: the pixels that
    // differ are the blob. The control is the shadowless frame drawn twice.
    // ⚠️ And inside the texture count on purpose: the soft edge is a vertex
    // ALPHA, and #366's "no texture reaches the GPU" is asserted over this.
    //
    // ⚠️ **On the tarmac, as `alone` now is for every probe — #455.** Until
    // then this was the only probe that put its rider there: `alone` used the
    // camera pose's height and stood the riders 0.4 m under the road, which is
    // invisible to a colour mean and fatal to a blob depth-tested against that
    // road. The first version of this probe read 0 px for all three for
    // exactly that reason.
    const grounded = (kind: 'rider' | 'bot' | 'ghost'): SceneFrame => alone(kind, 0);
    for (const kind of ['rider', 'bot', 'ghost'] as const) {
      view.setQuality(NO_RIDER_SHADOWS);
      view.render(grounded(kind));
      const without = whole();
      view.render(grounded(kind));
      contactShadowNoise = Math.max(contactShadowNoise, shadingAcross(whole(), without).pixels);
      view.setQuality(qualitySettings(0));
      view.render(grounded(kind));
      const withShadow = whole();
      const found = luminanceAcross(withShadow, without);
      contactShadowPixels[kind] = found.pixels;
      contactShadowLuminance[kind] = [found.with, found.without];
    }
    view.destroy();
    textures = counted() - baseline;
  });
  return {
    texturesCreated: textures,
    texturesBaseline: baselineTextures,
    treeRed,
    treeGreen,
    buildingGreen,
    buildingBlue,
    riders,
    riderBuriedPixels,
    botCrankPixels,
    contactShadowPixels,
    contactShadowLuminance,
    contactShadowNoise,
  };
}

/** The full rung with the riders' shadows off — what a probe of the RIDER draws with. */
const NO_RIDER_SHADOWS: QualitySettings = { ...qualitySettings(0), riderShadows: 'none' };

/** What the harness reports for the shadow map when it did not measure it. */
const NO_SHADOW_MAP: ShadowMapMeasurement = {
  measured: false,
  contactFrameMs: 0,
  mapFrameMs: 0,
  timedFrames: 0,
  noiseMs: 0,
  contactDrawCalls: 0,
  mapDrawCalls: 0,
  shadowPixels: 0,
  ghostShadowPixels: 0,
};

/**
 * The first frames of a ride on the shadow map rung, with and without
 * `prepare` — #547. @see rideStartProbe
 */
export interface RideStartMeasurement {
  readonly measured: boolean;
  /** Whether this context offers `KHR_parallel_shader_compile`. Published, not asserted. */
  readonly parallelCompile: boolean;
  /** Programs linked inside `prepare` — the work moved out of the ride. */
  readonly linksInPrepare: number;
  /**
   * The compile or link log of every program the prepared view holds whose
   * `LINK_STATUS` is false — #4750: none. three says nothing of a program that
   * is prepared and never drawn with, so `shaderErrors` cannot see one.
   */
  readonly failedPrograms: readonly string[];
  /** #4644: that view's programs that draw a realistic rider. None in the stylised world. */
  readonly riderPrograms: readonly RiderProgram[];
  /** Milliseconds `prepare` took to settle, wall clock; the main thread is free between polls. */
  readonly prepareMs: number;
  /** Programs linked in the first {@link RIDE_START_FRAMES} frames after `prepare`. */
  readonly preparedLinks: number;
  /** The same frames' GPU-awaited milliseconds, one each. */
  readonly preparedFrameMs: readonly number[];
  /** Programs linked in the first frames of a view drawn WITHOUT `prepare` — the control. */
  readonly unpreparedLinks: number;
  readonly unpreparedFrameMs: readonly number[];
}

const NO_RIDE_START: RideStartMeasurement = {
  measured: false,
  parallelCompile: false,
  linksInPrepare: 0,
  failedPrograms: [],
  riderPrograms: [],
  prepareMs: 0,
  preparedLinks: 0,
  preparedFrameMs: [],
  unpreparedLinks: 0,
  unpreparedFrameMs: [],
};

/** The first frames of a ride {@link rideStartProbe} watches. */
const RIDE_START_FRAMES = 10;

/**
 * Counts `linkProgram` calls on every WebGL 2 context while `body` runs — one
 * per GPU program three builds. Async, unlike {@link countingDrawCalls},
 * because `prepare` is.
 */
async function countingLinks<T>(body: (links: () => number) => Promise<T>): Promise<T> {
  const gl = WebGL2RenderingContext.prototype;
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const original = gl.linkProgram;
  let links = 0;
  gl.linkProgram = function patched(this: WebGL2RenderingContext, program: WebGLProgram): void {
    links += 1;
    original.call(this, program);
  };
  try {
    return await body(() => links);
  } finally {
    gl.linkProgram = original;
  }
}

/**
 * Wraps `gl`'s own `linkProgram`, and answers with a reading of every program
 * handed to it since that is still held and did not link, by its log. Asks
 * the driver, so it waits for a link: read it once the timing is done.
 */
function watchingPrograms(gl: WebGL2RenderingContext | null): {
  readonly failed: () => string[];
  readonly riders: () => RiderProgram[];
} {
  if (gl === null) return { failed: () => ['no WebGL 2 context to read'], riders: () => [] };
  const linked = new Set<WebGLProgram>();
  const link = gl.linkProgram.bind(gl);
  gl.linkProgram = (program) => {
    linked.add(program);
    link(program);
  };
  const held = (): WebGLProgram[] => [...linked].filter((program) => gl.isProgram(program));
  const failed = (): string[] =>
    held()
      .filter((program) => gl.getProgramParameter(program, gl.LINK_STATUS) !== true)
      .map((program) =>
        [
          gl.getProgramInfoLog(program),
          ...(gl.getAttachedShaders(program) ?? []).map((shader) => gl.getShaderInfoLog(shader)),
        ]
          .filter((log) => log !== null && log !== '')
          .join('; '),
      );
  const riders = (): RiderProgram[] =>
    held().flatMap((program) => {
      const sources = (gl.getAttachedShaders(program) ?? []).map(
        (shader) => gl.getShaderSource(shader) ?? '',
      );
      const text = sources.join('\n');
      const part = riderPartOf(text);
      if (part === undefined) return [];
      const linkedNow = gl.getProgramParameter(program, gl.LINK_STATUS) === true;
      const uniforms = linkedNow
        ? (gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) as number)
        : 0;
      const textures = Array.from({ length: uniforms }, (_, at) =>
        gl.getActiveUniform(program, at),
      ).filter(
        (uniform) =>
          uniform !== null &&
          [gl.SAMPLER_2D, gl.SAMPLER_CUBE, gl.SAMPLER_2D_SHADOW, gl.SAMPLER_2D_ARRAY].includes(
            uniform.type as never,
          ),
      ).length;
      return [
        { part, linked: linkedNow, stored: text.includes('oylStoredHeld( oylAt )'), textures },
      ];
    });
  return { failed, riders };
}

/**
 * One of a realistic rider's programs, as the driver holds it — #4644: whose
 * it is, whether it linked, whether it reads a route's stored light, and how
 * many textures it reads in all.
 */
export interface RiderProgram {
  readonly part: string;
  readonly linked: boolean;
  readonly stored: boolean;
  readonly textures: number;
}

/**
 * Which part of a rider a program draws, by what its text alone has in it, or
 * `undefined` for a program that takes no rider's light.
 */
function riderPartOf(text: string): string | undefined {
  if (text.includes('uniform sampler2D oylSilhouette;')) return 'shadow';
  if (!text.includes('vOylRiderBounce')) return undefined;
  if (text.includes('attribute float oylFold;')) return 'body';
  if (text.includes('uniform sampler2D oylHeads;')) return 'people';
  if (text.includes('attribute vec3 oylKitJersey;')) return 'stylised rider';
  const [rough, bent] = [
    text.includes('#define USE_ROUGHNESSMAP'),
    text.includes('#define USE_NORMALMAP'),
  ];
  if (rough && bent) return 'metal';
  if (rough) return 'frame';
  return bent ? 'rubber' : 'helmet';
}

/**
 * **Where the start-of-ride stall went** — #547, and the browser half of its
 * second criterion.
 *
 * Part T on the Pixel Tablet: the first 12 s of a ride with the shadow map had
 * a GPU 99th percentile of 4 950 ms, most likely every program compiling
 * inside the first `render`. Two fresh views on {@link RIDER_SHADOW_MAP_RUNG},
 * each on its own canvas and so its own context, draw the ride's first
 * {@link RIDE_START_FRAMES} frames, each timed with the GPU awaited:
 *
 * - **the control** draws at once, as every first frame did before #547, and
 *   must link programs inside those frames — the stall, reproduced;
 * - **the product's order** awaits `prepare` with the ride's first frame, as
 *   `GameView` does, and must link NONE in them.
 *
 * ⚠️ **Links are the precise half and milliseconds the coarse one.** A
 * `linkProgram` issued inside a frame is a program built inside it, whatever
 * it costs here. But links are not all a first frame pays for — every buffer's
 * first upload and a driver's first-draw work are in it too, and while this
 * probe was being written a `prepare` that linked everything without the
 * ride's first frame staged left 600 of a 610 ms first frame where it was,
 * with a link count of zero (`three-renderer.ts` §`prepare`).
 * So the spec also holds the prepared first frame's excess over the frames
 * after it against the control's, by a factor of two (`ride-start.ts`; until
 * #997 it was the worst of ten prepared frames against the control's first,
 * which flaked). A software rasteriser's milliseconds are not a
 * phone's; the tablet's are validation 0002 Part T's to re-take.
 *
 * ⚠️ **Not the GPU process's program cache.** The control's first frame costs
 * hundreds of milliseconds on a page that has already drawn this scene on
 * dozens of other contexts, which is the measurement that says the cost is per
 * context — and why warming a throwaway context while the picker is shown, as
 * #547 floated, was not the fix taken.
 */
async function rideStartProbe(): Promise<RideStartMeasurement> {
  const profile = harnessRoute();
  const origin = corridorOrigin(profile);
  const start = atStartLine(profile);
  const frameAt = (distance: number) =>
    lentSceneFrame({
      profile,
      origin,
      state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
      botDistance: distance + 4,
    });
  const firstFrames = async (prepared: boolean) =>
    countingLinks(async (links) => {
      const canvas = document.createElement('canvas');
      canvas.width = 600;
      canvas.height = 400;
      const view = threeGameRenderer.create(canvas, RIDER_SHADOW_MAP_RUNG);
      view.resize(600, 400);
      const gl = canvas.getContext('webgl2');
      const parallelCompile = gl?.getExtension('KHR_parallel_shader_compile') != null;
      const watched = watchingPrograms(gl);
      const beforePrepare = links();
      const prepareStarted = performance.now();
      if (prepared) {
        // As `GameView` does: the first frame it builds is the one it prepares with.
        await view.prepare(frameAt(0));
      }
      const prepareMs = performance.now() - prepareStarted;
      const linksInPrepare = links() - beforePrepare;
      const beforeFrames = links();
      const frameMs: number[] = [];
      for (let index = 1; index <= RIDE_START_FRAMES; index += 1) {
        const started = performance.now();
        view.render(frameAt(index * SWEEP_STEP_METRES));
        awaitTheGpu(gl);
        frameMs.push(performance.now() - started);
      }
      const frameLinks = links() - beforeFrames;
      const failedPrograms = watched.failed();
      const riderPrograms = watched.riders();
      view.destroy();
      return {
        parallelCompile,
        prepareMs,
        linksInPrepare,
        failedPrograms,
        riderPrograms,
        frameLinks,
        frameMs,
      };
    });
  // The control first, so the product's view is never the first to build a
  // program this page's GPU process has not seen.
  const unprepared = await firstFrames(false);
  const prepared = await firstFrames(true);
  return {
    measured: true,
    parallelCompile: prepared.parallelCompile,
    linksInPrepare: prepared.linksInPrepare,
    failedPrograms: prepared.failedPrograms,
    riderPrograms: prepared.riderPrograms,
    prepareMs: prepared.prepareMs,
    preparedLinks: prepared.frameLinks,
    preparedFrameMs: prepared.frameMs,
    unpreparedLinks: unprepared.frameLinks,
    unpreparedFrameMs: unprepared.frameMs,
  };
}

/** @see streetArrivalProbe */
export interface StreetArrivalMeasurement {
  readonly measured: boolean;
  /** Pieces of street furniture drawn on the last frame before the street's: none. */
  readonly piecesBefore: number;
  /** Pieces drawn on the street's frame, by kind. */
  readonly pieces: Readonly<Record<string, number>>;
  /**
   * Moving cars drawn on the street's frame — #4721: the ride's first car, on
   * a ride whose frames had carried no parked cars' view.
   */
  readonly movingCars: number;
  /**
   * Side road triangles drawn on the last frame before the street's, none, and
   * on the street's frame — #4721: the village's crossroads, the side roads'
   * belt's first piece.
   */
  readonly sideRoadTrianglesBefore: number;
  readonly sideRoadTriangles: number;
  /** Programs linked inside the street's frame by a view prepared first, as `GameView` prepares it. */
  readonly preparedLinks: number;
  /** three's name for each of them, with its place in the renderer's list (`programsOf`). */
  readonly preparedPrograms: readonly string[];
  /** And by a view drawn at once: the control, whose street's frame must build some. */
  readonly unpreparedLinks: number;
  /** Programs linked while the prepared view was prepared: all of them, before the ride. */
  readonly linksInPrepare: number;
  /** Pixels of the street's frame, and how many the two views' pictures of it disagree about. */
  readonly pixels: number;
  readonly pixelsDiffering: number;
  /** How many differ from the picture's first pixel: that it is a picture. */
  readonly pixelsDrawn: number;
  /** The comparison's control: how many the same view's frame before the street's differs by. */
  readonly pixelsMovedOn: number;
  /** The prepared view's picture of the street's frame, hashed. @see BeltArrival.picture */
  readonly picture: number;
  /**
   * #4721: each belt's first piece, brought into view a frame at a time after
   * the street's, the rider standing where the street's frame left them.
   * None where {@link alreadyInView} names a belt.
   */
  readonly arrivals: readonly BeltArrival[];
  /**
   * #4779: the belts of {@link BELT_ARRIVALS} that the street's frame already
   * carries a piece of, by name. None, or the probe's piece is not that
   * belt's first and its frame says nothing: the spec reads this first, so
   * that a fixture that moved fails with the belt's name and not with an
   * empty list of arrivals.
   */
  readonly alreadyInView: readonly (typeof BELT_ARRIVALS)[number][];
  /**
   * #2663, read here since #4736: the ride's first {@link RIDE_START_FRAMES}
   * frames in the realistic world, on the same two views, before the street.
   */
  readonly firstFrames: RideStartMeasurement;
}

/** The belts whose first piece {@link streetArrivalProbe} brings into view, in the order it does — #4721. */
export const BELT_ARRIVALS = [
  'a parked car',
  'an embankment',
  'a footway',
  'course dressing',
  // #4779: the two belts the view built on the first frame that carried a piece.
  'a park piece',
  'a traffic light',
  'ground cover',
] as const;

/** One belt's first piece coming into view, on both of {@link streetArrivalProbe}'s views — #4721. */
export interface BeltArrival {
  readonly belt: (typeof BELT_ARRIVALS)[number];
  /** Programs linked inside the piece's frame by the view prepared first: none. */
  readonly preparedLinks: number;
  /** three's name for each of them, with its place in the renderer's list (`programsOf`). */
  readonly preparedPrograms: readonly string[];
  /** And by the view drawn at once, which has drawn every frame before this one too. */
  readonly unpreparedLinks: number;
  /** How many pixels the piece changed of the frame before it, on the prepared view: that it was drawn. */
  readonly pixelsChanged: number;
  /** How many pixels the two views' pictures of the piece's frame disagree about. */
  readonly pixelsDiffering: number;
  /** The prepared view's picture of the frame, hashed: the same number is the same picture. */
  readonly picture: number;
}

const NO_STREET_ARRIVAL: StreetArrivalMeasurement = {
  measured: false,
  piecesBefore: 0,
  pieces: {},
  movingCars: 0,
  sideRoadTrianglesBefore: 0,
  sideRoadTriangles: 0,
  preparedLinks: 0,
  preparedPrograms: [],
  unpreparedLinks: 0,
  linksInPrepare: 0,
  pixels: 0,
  pixelsDiffering: 0,
  pixelsDrawn: 0,
  pixelsMovedOn: 0,
  picture: 0,
  arrivals: [],
  alreadyInView: [],
  firstFrames: NO_RIDE_START,
};

/** A picture's bytes as one number (FNV-1a, 32 bits): two pictures with the same are the same. */
function pictureHash(pixels: Uint8Array): number {
  let hash = 0x811c9dc5;
  for (const byte of pixels) hash = Math.imul(hash ^ byte, 0x01000193);
  return hash >>> 0;
}

/**
 * A level slab `half` metres each way about `(x, z)` at height `y`, as two
 * triangles facing up and two facing down, so whichever side a material draws
 * is in the picture: `x, y, z` a corner.
 */
function slabAt(
  at: { readonly x: number; readonly y: number; readonly z: number },
  half: number,
): { readonly positions: Float32Array; readonly indices: Uint32Array } {
  const { x, y, z } = at;
  return {
    positions: new Float32Array([
      ...[x - half, y, z - half],
      ...[x + half, y, z - half],
      ...[x + half, y, z + half],
      ...[x - half, y, z + half],
    ]),
    indices: new Uint32Array([0, 2, 1, 0, 3, 2, 0, 1, 2, 0, 2, 3]),
  };
}

/**
 * **A street's furniture and a parked car coming into view mid-ride** —
 * #4709, the browser half of its warm-up.
 *
 * On the ride screen a program was linked inside the frame the first piece of
 * street furniture came into reach, one a surface, and inside the frame of
 * the first parked car: `prepare` had built a program for each furniture mesh
 * while it had no attribute, which is not the program a piece is drawn with,
 * and the parked cars' belt was not made until its first car. Two fresh
 * realistic views here, each on its own canvas and so its own context
 * ({@link rideStartProbe} says why), ride open country — no street in reach,
 * and since #4721 no parked cars' view and no car — and then draw ONE frame
 * beside a village with a car driving towards the rider:
 *
 * - **the control** draws at once, and must link programs inside the
 *   street's frame — the stall's cause, reproduced;
 * - **the product's order** awaits `prepare` with the open country's frame,
 *   as `GameView` does, and must link NONE in the street's.
 *
 * Links are counted at WebGL's own `linkProgram`. Milliseconds are not
 * asserted: a software rasteriser's are not the tablet's.
 *
 * ## And each belt's first piece — #4721
 *
 * #4709 left four belts unprobed that start with a mesh of no attribute, and
 * a ride whose first car is a moving one. So the street's frame now carries
 * that ride's first car — a moving one, on frames that never carried a
 * parked cars' view — beside the village's crossroads, which is the side
 * roads' belt's first piece (`sideRoadTriangles`). And {@link BELT_ARRIVALS}
 * follow it a frame each, the rider standing still, each one more thing in
 * view: the first parked car, an overpass's embankment, a mapped footway and
 * a piece of course dressing, each made up here and stood by the drawn road,
 * and since #4642 the ground cover beside the road (`ground-cover.ts`), the
 * placer's own pieces about the rider on frames that never carried any: its
 * belt is built hidden on the first realistic frame, every attribute a card
 * has already on it, so `prepare` builds the program its cards are drawn by.
 * Each frame's links are counted on both views and its picture read back:
 * the piece is in the picture (it changes pixels of the frame before), the
 * prepared view links none, and the two views draw it alike.
 *
 * What it found on `main`, the furniture and the pavements already warmed:
 * the first moving car linked one program and the first footway one; the
 * first side road, embankment and piece of dressing linked none. A side
 * road and an embankment wear the road's and the ground's material, so the
 * control links none for them either — that they are drawn is what the
 * pixels say.
 *
 * ## And the two belts the view built on their first piece — #4779
 *
 * The park dressing's and the traffic lights' belts were not in the scene
 * until a frame carried a piece of theirs, so `prepare` built no program for
 * either. Two more frames follow the first four: a headstone and a light at a
 * mapped signal, made up as the others are. What it found on `main`: each
 * linked one program inside its frame, on the prepared view as on the
 * control. Both belts are now built on the view's first realistic frame, as
 * the cars' is, and the prepared view links none. The two frames a view add
 * about half a second to a second to this probe's 15 s, measured.
 *
 * {@link StreetArrivalMeasurement.alreadyInView} names any belt the street's
 * frame already carries a piece of: the spec reads it before the arrivals,
 * so a fixture that moved says which belt, where it said only that the list
 * of arrivals was empty.
 *
 * ## And the view built a part a task draws the control's picture — #4709
 *
 * Behind a realistic ride's loading screen `GameView` now asks for its view
 * in parts (`threeGameRenderer.createInParts`: the realistic belts one a
 * task) and `prepare` writes its programs a slice a task, where both were
 * one task each and froze the screen. So the product's half here is built
 * that way, and the control is built in one go and never prepared: the
 * street's frame is read back from each, and the two pictures must agree
 * pixel for pixel. A belt built in another order would draw in another
 * order, because every belt's mesh stands at the origin and three breaks
 * that tie by the order they were made in; and a program prepared against
 * another set of lamps would be built again inside the street's frame, which
 * the link count above already holds at none. No view is built for this that
 * was not built before: the nightly's load pays nothing more for it, and
 * #4721's four frames a view, #4779's two and #4642's one are drawn by the same two.
 *
 * ## And the ride's first frames build nothing and pay no stall — #2663
 *
 * Until #4736 a probe of its own held this on `?realistic`, 23 s to 24 s of
 * that load on the slowest runner: two fresh STYLISED views, drawn, handed
 * the realistic rung and then drawn at once or prepared first, as a ride was
 * when its world arrived mid-ride (#475). No ride is since #4362: its view
 * is built holding the world and prepared with the ride's first frame, which
 * is how the two views here are made. So their first
 * {@link RIDE_START_FRAMES} frames are read here instead, each timed with
 * the GPU awaited, for nothing but those frames: the prepared view links no
 * program in them, none of its programs failed to link (#4750), and its
 * first frame keeps under half the control's excess (`ride-start.ts`).
 * ⚠️ What went with the old probe is narrower than it may read: `prepare`
 * asked of a view that has already DRAWN one world and is then handed the
 * other. No browser case asks that now. A view that draws the stylised world
 * and then takes the realistic rung, unprepared, is still drawn by one: the
 * demo's (`src/demo/stage.ts`), whose page `demo-world.browser.spec.ts` sees
 * reach the realistic world. The stylised programs' links are
 * `rideStartProbe`'s, required.
 */
async function streetArrivalProbe(): Promise<StreetArrivalMeasurement> {
  const WIDTH = 320;
  const HEIGHT = 180;
  const profile = northRouteForHarness();
  const origin = corridorOrigin(profile);
  const seed = scatterSeed(profile);
  const { sites } = siteSpacing(profile);
  const villages = [...Array(sites).keys()]
    .map((index) => siteAt(profile, seed, index))
    .filter((site) => site?.kind === 'village');
  const paved = pavedPlotAlong(villages, seed);
  if (paved === undefined) return NO_STREET_ARRIVAL;
  const start = atStartLine(profile);
  // #4721: no parked cars' view on any frame until a step hands one, so the
  // ride's first car is a moving one and the belt has no view to be built on.
  const frameAt = (distance: number): SceneFrame =>
    lentSceneFrame({
      profile,
      origin,
      state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
    });
  // Open country: the first stretch of the road with no street in view at all.
  let open = -1;
  for (let distance = 200; distance < profile.totalDistance - 200 && open < 0; distance += 50) {
    if (frameAt(distance).streets.length === 0 && frameAt(distance + 2).streets.length === 0) {
      open = distance;
    }
  }
  if (open < 0) return NO_STREET_ARRIVAL;
  const beside = paved.along - 20;
  // What comes into view, each stood by the drawn road of the street's frame
  // (`onTheRoad` answers in numbers, so the lent frame may be built again).
  const streetFrame = frameAt(beside);
  const lane = onTheRoad(streetFrame, 26, -1.8);
  const kerb = onTheRoad(streetFrame, 20, KERB_LATERAL_METRES - 1.2);
  const bank = onTheRoad(streetFrame, 16, -9);
  const path = onTheRoad(streetFrame, 9, -5);
  const flag = onTheRoad(streetFrame, 14, 4.5);
  const grave = onTheRoad(streetFrame, 11, 6.5);
  const signal = onTheRoad(streetFrame, 22, 4.2);
  // Nothing of these belts' own in the street's frame, or a step below is not
  // a first piece. #4779: by name, so that the spec can say which.
  const carried: Readonly<Record<(typeof BELT_ARRIVALS)[number], number>> = {
    'a parked car': streetFrame.parkedCars?.cars.length ?? 0,
    'an embankment': streetFrame.terrain.embankments.length,
    'a footway': streetFrame.footways.length,
    'course dressing': streetFrame.dressing?.length ?? 0,
    'a park piece': streetFrame.parkDressing?.pieces.length ?? 0,
    'a traffic light': streetFrame.signalPosts?.length ?? 0,
    'ground cover': streetFrame.groundCover?.list.pieces.length ?? 0,
  };
  const alreadyInView = BELT_ARRIVALS.filter((belt) => carried[belt] > 0);
  const clear = alreadyInView.length === 0;
  // The ride's first car: one driving towards the rider, and no parked cars' view.
  const driving: MovingCar = {
    kind: 'oncoming',
    x: lane.x,
    y: lane.y,
    z: lane.z,
    heading: Math.PI,
    pitch: 0,
    look: 0,
    travelled: 0,
    speed: 8,
    curvature: 0,
  };
  const car: ParkedCar = {
    x: kerb.x,
    y: kerb.y,
    z: kerb.z,
    heading: 0,
    pitch: 0,
    spot: 'kerb',
    level: 'near',
    look: 0,
  };
  // An overpass's bank, a slab of the ground's own over the verge.
  const bankSlab = slabAt({ ...bank, y: bank.y + 1.2 }, 3);
  const embankment: Embankment = {
    ...bankSlab,
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    colours: new Float32Array(12).fill(0.5),
    fields: new Float32Array([beside, -9, beside, -9, beside, -9, beside, -9]),
  };
  const footway: FootwayPiece = {
    kind: 'footway',
    ...slabAt({ ...path, y: path.y + 0.4 }, 1.5),
    colours: new Float32Array(12).fill(0.6),
    revision: 0,
  };
  const dressing: DressingPiece = {
    kind: 'flag',
    x: flag.x,
    y: flag.y,
    z: flag.z,
    rotation: 0,
    along: beside + 14,
    side: 1,
    height: 4.2,
    palette: 0,
    rank: 0,
  };
  // #4779: a headstone, as a cemetery's are, and a light at a mapped signal.
  const stone: ParkPiece = {
    kind: 'headstone',
    x: grave.x,
    y: grave.y,
    z: grave.z,
    lift: 0,
    yaw: 0,
    width: 1.4,
    height: 1.6,
    depth: 0.4,
    colour: 0x8a8d90,
  };
  const light: SignalPost = {
    x: signal.x,
    y: signal.y,
    z: signal.z,
    rotation: 0,
    along: beside + 22,
  };
  // #4642: the ground cover about the rider, by the placer itself and kept
  // off nothing but the road, which is all this frame needs of it.
  // By the placer's own rule for which length a distance is in (PR #4782's
  // review): right on an open-world view too, should this probe be given one.
  const riderChunk = coverChunkAt(profile, beside);
  const coverGround: CoverGround = {
    profile,
    origin,
    seed,
    land: NO_LAND_CLASS,
    road: () => Number.POSITIVE_INFINITY,
    clear: () => true,
  };
  const groundCover: GroundCoverInView = {
    list: coverList(riderChunk, (index) => coverChunk(coverGround, index)),
    riderAlong: beside,
  };
  // The street's frame, and then each belt's first piece on top of the last.
  const streetWith = (pieces: number): SceneFrame => {
    const frame = frameAt(beside);
    return {
      ...frame,
      movingCars: [driving],
      ...(pieces >= 1 ? { parkedCars: { cars: [car] } } : {}),
      ...(pieces >= 2 ? { terrain: { ...frame.terrain, embankments: [embankment] } } : {}),
      ...(pieces >= 3 ? { footways: [footway] } : {}),
      ...(pieces >= 4 ? { dressing: [dressing] } : {}),
      ...(pieces >= 5 ? { parkDressing: { pieces: [stone], ground: undefined } } : {}),
      ...(pieces >= 6 ? { signalPosts: [light] } : {}),
      ...(pieces >= 7 ? { groundCover } : {}),
    };
  };
  const arriving = async (prepared: boolean) =>
    countingLinks(async (links) => {
      const canvas = document.createElement('canvas');
      canvas.width = WIDTH;
      canvas.height = HEIGHT;
      const rung = REALISTIC_LADDER[0] as QualitySettings;
      // #4709: the product's half is built a part a task, as a ride behind its loading screen is.
      const view = prepared
        ? await threeGameRenderer.createInParts?.(canvas, rung, () => false)
        : threeGameRenderer.create(canvas, rung);
      if (view === undefined) return undefined;
      view.resize(WIDTH, HEIGHT);
      const gl = canvas.getContext('webgl2');
      const read = (): Uint8Array =>
        gl === null ? new Uint8Array(0) : readRegion(gl, 0, 0, canvas.width, canvas.height);
      const watched = watchingPrograms(gl);
      const beforePrepare = links();
      const prepareStarted = performance.now();
      if (prepared) {
        // As `GameView` does: the first frame it builds is the one it prepares with.
        await view.prepare(frameAt(open));
      }
      const prepareMs = performance.now() - prepareStarted;
      const linksInPrepare = links() - beforePrepare;
      // #2663: the ride's first frames in the realistic world, each timed
      // with the GPU awaited. The second frame's place is drawn again for
      // the rest, so the street's frame follows the same picture as before.
      const beforeFrames = links();
      const frameMs: number[] = [];
      for (let index = 1; index <= RIDE_START_FRAMES; index += 1) {
        const started = performance.now();
        view.render(frameAt(open + Math.min(index, 2)));
        awaitTheGpu(gl);
        frameMs.push(performance.now() - started);
      }
      const firstLinks = links() - beforeFrames;
      // Read back, which waits for the GPU as well.
      const openCountry = read();
      const before = Object.values(furnitureCountsOf(view)).reduce((sum, each) => sum + each, 0);
      const sideRoadTriangles = (): number => {
        const mesh = sideRoadMeshOf(view)?.sideRoads;
        return mesh?.visible === true ? (mesh.geometry.index?.count ?? 0) / 3 : 0;
      };
      const sideRoadsBefore = sideRoadTriangles();
      // Which programs a frame built: three's name for each the renderer did not hold before it.
      const built = (held: ReadonlySet<string>): string[] =>
        (programsOf(view)?.names ?? []).filter((name) => !held.has(name));
      // The street's frame: the village's furniture and its crossroads' side
      // road, and the ride's first car, driving.
      let held = new Set(programsOf(view)?.names ?? []);
      const linked = links();
      view.render(streetWith(0));
      const street = read();
      const streetLinks = links() - linked;
      const streetPrograms = built(held);
      const pieces = { ...furnitureCountsOf(view) };
      const movingCars = parkedCarStatsOf(view)?.moving ?? 0;
      const sideRoads = sideRoadTriangles();
      // #4721: and each belt's first piece, a frame each, the rider where they are.
      const steps: { links: number; programs: string[]; picture: Uint8Array }[] = [];
      for (let step = 1; step <= BELT_ARRIVALS.length; step += 1) {
        held = new Set(programsOf(view)?.names ?? []);
        const from = links();
        view.render(streetWith(step));
        // Read back before the count is taken: it waits for the GPU as well.
        const picture = read();
        steps.push({ links: links() - from, programs: built(held), picture });
      }
      const drawn = {
        world: drawnWorldOf(view),
        before,
        pieces,
        movingCars,
        sideRoadsBefore,
        sideRoads,
        streetLinks,
        streetPrograms,
        linksInPrepare,
        openCountry,
        street,
        steps,
        parallelCompile: gl?.getExtension('KHR_parallel_shader_compile') != null,
        prepareMs,
        firstLinks,
        frameMs,
        // Asks the driver, so it is read once every frame is timed.
        failedPrograms: watched.failed(),
        riderPrograms: watched.riders(),
      };
      view.destroy();
      return drawn;
    });
  // The control first, as in `rideStartProbe`.
  const unprepared = await arriving(false);
  const prepared = await arriving(true);
  if (unprepared === undefined || prepared === undefined) return NO_STREET_ARRIVAL;
  const measured =
    unprepared.world === 'realistic' &&
    prepared.world === 'realistic' &&
    prepared.street.length === WIDTH * HEIGHT * 4 &&
    unprepared.street.length === prepared.street.length;
  const first = prepared.street.slice(0, 4);
  let pixelsDrawn = 0;
  for (let at = 0; at < prepared.street.length; at += 4) {
    if (
      prepared.street[at] !== first[0] ||
      prepared.street[at + 1] !== first[1] ||
      prepared.street[at + 2] !== first[2]
    ) {
      pixelsDrawn += 1;
    }
  }
  return {
    // Both halves drew the realistic world and were read back, or neither measured it.
    measured,
    firstFrames: {
      measured,
      parallelCompile: prepared.parallelCompile,
      linksInPrepare: prepared.linksInPrepare,
      failedPrograms: prepared.failedPrograms,
      riderPrograms: prepared.riderPrograms,
      prepareMs: prepared.prepareMs,
      preparedLinks: prepared.firstLinks,
      preparedFrameMs: prepared.frameMs,
      unpreparedLinks: unprepared.firstLinks,
      unpreparedFrameMs: unprepared.frameMs,
    },
    piecesBefore: prepared.before,
    pieces: prepared.pieces,
    movingCars: prepared.movingCars,
    sideRoadTrianglesBefore: prepared.sideRoadsBefore,
    sideRoadTriangles: prepared.sideRoads,
    preparedLinks: prepared.streetLinks,
    preparedPrograms: prepared.streetPrograms,
    unpreparedLinks: unprepared.streetLinks,
    linksInPrepare: prepared.linksInPrepare,
    pixels: prepared.street.length / 4,
    pixelsDiffering: pixelsChanged(unprepared.street, prepared.street),
    pixelsDrawn,
    pixelsMovedOn: pixelsChanged(prepared.openCountry, prepared.street),
    picture: pictureHash(prepared.street),
    arrivals: clear
      ? BELT_ARRIVALS.map((belt, step) => {
          const now = prepared.steps[step]?.picture ?? new Uint8Array(0);
          const last = step === 0 ? prepared.street : prepared.steps[step - 1]?.picture;
          return {
            belt,
            preparedLinks: prepared.steps[step]?.links ?? Number.NaN,
            preparedPrograms: prepared.steps[step]?.programs ?? [],
            unpreparedLinks: unprepared.steps[step]?.links ?? Number.NaN,
            pixelsChanged: pixelsChanged(last ?? now, now),
            pixelsDiffering: pixelsChanged(unprepared.steps[step]?.picture ?? now, now),
            picture: pictureHash(now),
          };
        })
      : [],
    alreadyInView,
  };
}

/** @see presenceCostProbe */
export interface PresenceCostMeasurement {
  readonly measured: boolean;
  /** Why not, when it was not — no camera API, or the synthetic camera did not open. */
  readonly why: string;
  /** Cells in one sample: `PRESENCE_GRID_COLUMNS × PRESENCE_GRID_ROWS` when it worked. */
  readonly cells: number;
  /** What one real pair taken `PRESENCE_PAIR_GAP_MILLISECONDS` apart showed. */
  readonly observation: string;
  /** Mean ms a frame, the renderer alone. */
  readonly frameMs: number;
  /** Mean ms a frame that also took one presence sample. */
  readonly frameWithSampleMs: number;
  /** Mean ms of one sample with nothing being drawn. */
  readonly sampleAloneMs: number;
  /** The widest spread between two rounds of the same condition. */
  readonly noiseMs: number;
  /**
   * #516: what a pair drawn from a source that has STOPPED delivering frames
   * showed — a `canvas.captureStream(0)` never asked for a second frame, read
   * through the real sampler. `unreadable` is the guard working.
   */
  readonly frozenObservation: string;
  /**
   * #516's control: the same picture, the same stream, with a new frame
   * requested between the samples. `still` — the room did not change, and the
   * source said it had moved on.
   */
  readonly deliveringObservation: string;
}

const NO_PRESENCE_COST: PresenceCostMeasurement = {
  measured: false,
  why: 'not asked for',
  cells: 0,
  observation: '',
  frameMs: 0,
  frameWithSampleMs: 0,
  sampleAloneMs: 0,
  noiseMs: 0,
  frozenObservation: '',
  deliveringObservation: '',
};

/**
 * **A frozen source, through the real sampler** — #516.
 *
 * A muted track, a stalled webcam and a hidden tab all leave a `<video>`
 * drawing its last frame, and no test machine can produce one of those on
 * demand. A `canvas.captureStream(0)` can: it delivers a frame only when
 * `requestFrame()` is called, so never calling it again IS a source that has
 * stopped. The picture is a left-to-right ramp, readable by every one of
 * `presence.ts`' dark, bright and flat limits, so what decides the answer is
 * the frame marker and nothing else.
 */
async function frozenSourceProbe(): Promise<{ frozen: string; delivering: string }> {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 48;
  const context = canvas.getContext('2d');
  if (context === null) {
    return { frozen: 'no 2D context', delivering: 'no 2D context' };
  }
  const ramp = context.createLinearGradient(0, 0, canvas.width, 0);
  ramp.addColorStop(0, '#202020');
  ramp.addColorStop(1, '#e0e0e0');
  context.fillStyle = ramp;
  context.fillRect(0, 0, canvas.width, canvas.height);
  const stream = canvas.captureStream(0);
  const [track] = stream.getVideoTracks() as (MediaStreamTrack & { requestFrame?: () => void })[];
  if (track?.requestFrame === undefined) {
    return { frozen: 'no requestFrame', delivering: 'no requestFrame' };
  }
  track.requestFrame();
  const sampler = videoLuminanceSampler(stream);
  const pause = async (milliseconds: number): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, milliseconds);
    });
  try {
    const first = await sampler.sample();
    await pause(PRESENCE_PAIR_GAP_MILLISECONDS);
    const second = await sampler.sample();
    const frozen = observePair(first, second);
    // The control. A requested frame reaches the element within a frame or
    // two; polled rather than waited for once, so a slow runner is not a
    // false red. ⚠️ The SAME ramp is painted again before each request:
    // measured on the way in, `requestFrame()` over a canvas nothing has
    // drawn on since delivers no new frame at all, and the control read
    // `unreadable` for that reason rather than the guard's.
    let third = second;
    for (
      let attempt = 0;
      attempt < 40 && observePair(second, third) === 'unreadable';
      attempt += 1
    ) {
      context.fillRect(0, 0, canvas.width, canvas.height);
      track.requestFrame();
      await pause(50);
      third = await sampler.sample();
    }
    return { frozen, delivering: observePair(second, third) };
  } finally {
    sampler.release();
    track.stop();
  }
}

/**
 * **What #390's presence check costs a frame, with the renderer running** — the
 * issue's cost criterion, and ⚠️ the COMBINED cost rather than the check's own:
 * #328 records the trap of timing a camera operation in isolation on a thread
 * that is also drawing the world.
 *
 * It opens Chromium's synthetic camera (`playwright.config.ts` §`LAUNCH_ARGS`)
 * through the **real** `videoLuminanceSampler` — the same `drawImage` into a
 * 32 × 24 canvas and `getImageData` production runs — and times
 * {@link PUBLISHED_MEAN_FRAMES} frames of the real renderer with and without one
 * sample in each, alternating the order for `run`'s reason and flushing the
 * GPU before each clock is read. **One sample in every frame** is sixty times
 * the production rate (two samples every two seconds), so the difference is
 * a ceiling on what one frame in sixty pays, not a per-frame average.
 *
 * ⚠️ **What it does NOT say.** A headless Chromium on a software rasteriser is
 * not the device floor, and #323's 24 ms p50 is a Pixel Tablet figure; the
 * spec publishes both numbers side by side and asserts no wall-clock bound, for
 * the reason `game.browser.spec.ts` §"measures what the shading costs" gives.
 */
async function presenceCostProbe(frame: SceneFrame): Promise<PresenceCostMeasurement> {
  const devices = platformMediaDevices();
  if (devices === undefined) {
    return { ...NO_PRESENCE_COST, why: 'no camera API in this browser' };
  }
  let stream: MediaStreamLike;
  try {
    stream = await devices.getUserMedia(CAMERA_CONSTRAINTS);
  } catch (error: unknown) {
    return {
      ...NO_PRESENCE_COST,
      why: `the synthetic camera did not open: ${error instanceof Error ? error.name : 'unknown'}`,
    };
  }
  const sampler = videoLuminanceSampler(stream);
  const canvas = document.createElement('canvas');
  const view = threeGameRenderer.create(canvas, NO_RIDER_SHADOWS);
  try {
    // Warm: the first sample starts the <video> and waits for its first frame.
    const first = await sampler.sample();
    await new Promise((resolve) => {
      setTimeout(resolve, PRESENCE_PAIR_GAP_MILLISECONDS);
    });
    const second = await sampler.sample();
    const observation = observePair(first, second);

    view.resize(600, 400);
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    const timed = async (withSample: boolean): Promise<number> => {
      for (let index = 0; index < 5; index += 1) view.render(frame);
      awaitTheGpu(gl);
      const started = performance.now();
      for (let index = 0; index < PUBLISHED_MEAN_FRAMES; index += 1) {
        view.render(frame);
        // An `await` in both, so the difference is the sample and not the
        // microtask that carries it.
        await (withSample ? sampler.sample() : Promise.resolve());
      }
      awaitTheGpu(gl);
      return (performance.now() - started) / PUBLISHED_MEAN_FRAMES;
    };
    const plain: number[] = [];
    const sampled: number[] = [];
    for (let round = 0; round < SHADING_ROUNDS; round += 1) {
      const order = round % 2 === 0 ? [false, true] : [true, false];
      for (const withSample of order) {
        (withSample ? sampled : plain).push(await timed(withSample));
      }
    }
    const alone: number[] = [];
    const started = performance.now();
    for (let index = 0; index < PUBLISHED_MEAN_FRAMES; index += 1) {
      await sampler.sample();
    }
    alone.push((performance.now() - started) / PUBLISHED_MEAN_FRAMES);

    const mean = (values: readonly number[]) =>
      values.reduce((total, each) => total + each, 0) / values.length;
    const range = (values: readonly number[]) => Math.max(...values) - Math.min(...values);
    const frozenSource = await frozenSourceProbe();
    return {
      measured: true,
      why: '',
      cells: first.values.length,
      observation,
      frameMs: mean(plain),
      frameWithSampleMs: mean(sampled),
      sampleAloneMs: mean(alone),
      noiseMs: Math.max(range(plain), range(sampled)),
      frozenObservation: frozenSource.frozen,
      deliveringObservation: frozenSource.delivering,
    };
  } finally {
    view.destroy();
    sampler.release();
    for (const track of stream.getVideoTracks()) track.stop();
  }
}

/**
 * Where two frames differ, and the mean luminance of those pixels in each.
 * @see contactShadowLuminance
 */
function luminanceAcross(
  present: Uint8Array,
  absent: Uint8Array,
): { readonly pixels: number; readonly with: number; readonly without: number } {
  let pixels = 0;
  let withTotal = 0;
  let withoutTotal = 0;
  for (let at = 0; at + 3 < present.length; at += 4) {
    if (
      present[at] === absent[at] &&
      present[at + 1] === absent[at + 1] &&
      present[at + 2] === absent[at + 2]
    ) {
      continue;
    }
    pixels += 1;
    withTotal += luminanceOf([present[at] ?? 0, present[at + 1] ?? 0, present[at + 2] ?? 0, 255]);
    withoutTotal += luminanceOf([absent[at] ?? 0, absent[at + 1] ?? 0, absent[at + 2] ?? 0, 255]);
  }
  return pixels === 0
    ? { pixels: 0, with: 0, without: 0 }
    : { pixels, with: withTotal / pixels, without: withoutTotal / pixels };
}

/**
 * The riders' shadow MAP, measured on its own canvas — #426.
 *
 * ⚠️ **Published, never asserted against a budget**, and #426 says why: this
 * is a headless Chromium on a software rasteriser, and a GPU-less runner's
 * number says nothing about what a phone's GPU pays. The device measurement is
 * `docs/validation/0002-android-shell-and-game.md` Part T. What IS asserted is
 * that the measurement measured something: a shadow reached the buffer, and
 * the map rung drew more calls than the contact one.
 *
 * Alternating which rung goes first each round, and warming each with a
 * discarded sweep, for exactly the reasons the shading measurement gives.
 */
function shadowMapProbe(probe: SceneFrame): ShadowMapMeasurement {
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 400;
  const profile = harnessRoute();
  const origin = corridorOrigin(profile);
  const start = atStartLine(profile);
  const frameAt = (distance: number, build: FrameBuild = sceneFrame) =>
    build({
      profile,
      origin,
      state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
      botDistance: distance + 4,
    });
  let result: ShadowMapMeasurement = NO_SHADOW_MAP;
  countingDrawCalls((calls) => {
    const view = threeGameRenderer.create(canvas, qualitySettings(0));
    view.resize(600, 400);
    const gl = canvas.getContext('webgl2');
    const whole = () =>
      gl === null ? new Uint8Array(0) : readRegion(gl, 0, 0, canvas.width, canvas.height);
    const contact = qualitySettings(0);
    const riderOnly: SceneFrame = {
      ...probe,
      scatter: [],
      markers: probe.markers.filter((marker) => marker.kind === 'rider'),
    };

    const drawnWith = (settings: QualitySettings): number => {
      view.setQuality(settings);
      view.render(riderOnly);
      const before = calls();
      view.render(riderOnly);
      return calls() - before;
    };
    const contactDrawCalls = drawnWith(contact);
    const mapDrawCalls = drawnWith(RIDER_SHADOW_MAP_RUNG);
    const withMap = whole();
    view.setQuality(NO_RIDER_SHADOWS);
    view.render(riderOnly);
    const shadowPixels = luminanceAcross(withMap, whole());
    // #547: the same frame with the rider made the GHOST, which casts no
    // shadow on this rung either (`three-renderer.ts` §`RiderBelt.#castersOnly`).
    // Everything else is identical, so any pixel that differs is its shadow.
    const ghostOnly: SceneFrame = {
      ...riderOnly,
      markers: riderOnly.markers.map((marker) => ({ ...marker, kind: 'ghost' as const })),
    };
    view.setQuality(RIDER_SHADOW_MAP_RUNG);
    view.render(ghostOnly);
    const ghostWithMap = whole();
    view.setQuality(NO_RIDER_SHADOWS);
    view.render(ghostOnly);
    const ghostShadow = luminanceAcross(ghostWithMap, whole());

    for (const settings of [contact, RIDER_SHADOW_MAP_RUNG]) {
      view.setQuality(settings);
      void timeFrames(view, frameAt, gl, PUBLISHED_MEAN_FRAMES);
    }
    const contactRounds: number[] = [];
    const mapRounds: number[] = [];
    const framesDrawn: number[] = [];
    for (let round = 0; round < SHADOW_MAP_ROUNDS; round += 1) {
      const order =
        round % 2 === 0 ? [contact, RIDER_SHADOW_MAP_RUNG] : [RIDER_SHADOW_MAP_RUNG, contact];
      for (const settings of order) {
        view.setQuality(settings);
        // The frames `timeFrames` draws, each counted (#4900).
        const { ms, timedFrames } = publishedMean(calls, gl, (index) => {
          view.render(frameAt((index + 1) * SWEEP_STEP_METRES, lentSceneFrame));
        });
        (settings === contact ? contactRounds : mapRounds).push(ms);
        framesDrawn.push(timedFrames);
      }
    }
    view.destroy();
    const mean = (values: readonly number[]) =>
      values.reduce((total, each) => total + each, 0) / values.length;
    const range = (values: readonly number[]) => Math.max(...values) - Math.min(...values);
    result = {
      measured: true,
      contactFrameMs: mean(contactRounds),
      mapFrameMs: mean(mapRounds),
      timedFrames: Math.min(...framesDrawn),
      noiseMs: Math.max(range(contactRounds), range(mapRounds)),
      contactDrawCalls,
      mapDrawCalls,
      // Only pixels the map made DARKER count as its shadow.
      shadowPixels: shadowPixels.with < shadowPixels.without ? shadowPixels.pixels : 0,
      // Every pixel that differs, darker or not: the ghost changes nothing.
      ghostShadowPixels: ghostShadow.pixels,
    };
  });
  return result;
}

/** Rounds of each rung in {@link shadowMapProbe}: two, alternating, after a warm-up. */
const SHADOW_MAP_ROUNDS = 2;

/**
 * Where a point in the world lands in the frame, as fractions of its width and
 * height from the TOP LEFT — #424.
 *
 * ⚠️ **Every fixed-position probe in this file used to be a pair of fractions
 * somebody worked out against a camera 3 m up, 8 m back, on a 60° lens**, and
 * #424 moved all three. They did not go red. They went on passing while
 * pointing at other things: the "distant road" probe, 58 % up the frame, was
 * looking at the SKY — the far end of the road is 54 % up now — and *"the
 * distant road is a different colour from the near road"* is true of the sky
 * too. A probe that has silently moved off its subject is this repository's
 * usual defect arriving through a camera.
 *
 * So the probes are aimed from the geometry instead: a point on the road, so
 * many metres ahead and so many to the side, put through the camera the frame
 * actually carries. `camera.ts` is used to AIM and never to assert — what says
 * a probe landed on tarmac is still its colour, read back from the GPU.
 *
 * ⚠️ **The screen's right is `(−headingZ, headingX)` — the road's own normal —
 * and this comment said `(headingZ, −headingX)` until #546.** In a
 * right-handed renderer a camera looking along `+z` with `+y` up has `−x` on
 * its right, which is `(−headingZ, headingX)` for a heading of `(0, 1)`, and
 * the old vector was the screen's LEFT. It went unnoticed because every probe
 * was symmetric about a camera on the centreline, and a point mirrored across
 * the road is still road; #546 moved the camera 1.75 m to the right with the
 * rider, and the mirrored near-road probe landed on the grass beyond the far
 * edge. `game.browser.spec.ts` §"#546" reads the rider on the RIGHT of the
 * screen with the line's positive offset, which is the measurement this rests
 * on.
 *
 * ⚠️ **Since #583 that vector is the MAP's right as well.** Until then the
 * corridor put east on `+x`, so `−x` — the screen's right on a northbound
 * camera — was west, and the whole world was drawn as a mirror of its map.
 * #583 put east on `−x` (`terrain.ts` §`localGroundPosition`) and nothing here
 * had to change: this function is about the camera, not the compass.
 * `game.browser.spec.ts` §"#583" is what reads which way a bend turns.
 */
function inTheFrame(
  frame: SceneFrame,
  aspect: number,
  point: { readonly x: number; readonly y: number; readonly z: number },
): { readonly across: number; readonly down: number } {
  const pose = frame.camera;
  const { eye, target } = cameraRig(pose);
  const axis = { x: target.x - eye.x, y: target.y - eye.y, z: target.z - eye.z };
  const length = Math.hypot(axis.x, axis.y, axis.z);
  const forward = { x: axis.x / length, y: axis.y / length, z: axis.z / length };
  const right = { x: -pose.headingZ, z: pose.headingX };
  // up = right × forward, for a camera with no roll, in a right-handed frame.
  // ⚠️ With the mirrored right this used to be `forward × right`, which is the
  // same vector: the two sign errors cancelled, and `game.browser.spec.ts`
  // §"takes its distant probe further up the ROAD" is what caught the order
  // when only one of them was made.
  const up = {
    x: -right.z * forward.y,
    y: right.z * forward.x - right.x * forward.z,
    z: right.x * forward.y,
  };
  const to = { x: point.x - eye.x, y: point.y - eye.y, z: point.z - eye.z };
  const depth = to.x * forward.x + to.y * forward.y + to.z * forward.z;
  const t = verticalHalfTangent(aspect);
  return {
    across: (1 + (to.x * right.x + to.z * right.z) / (depth * t * aspect)) / 2,
    down: (1 - (to.x * up.x + to.y * up.y + to.z * up.z) / (depth * t)) / 2,
  };
}

/**
 * A point on the road `ahead` metres up it from the rider and `across` metres
 * to the right of its centreline, at the road's own height there.
 *
 * Read off the frame's corridor — the vertices that were drawn — rather than
 * off the route, so the probe and the tarmac cannot disagree about where the
 * road is.
 */
function onTheRoad(
  frame: SceneFrame,
  ahead: number,
  across: number,
): { readonly x: number; readonly y: number; readonly z: number } {
  const pose = frame.camera;
  // ⚠️ **From the CENTRELINE abreast of the camera, not from the camera** —
  // #546. The camera follows the rider across the road (#499), and since #546
  // the rider holds the right-hand side on a straight, so the camera stands
  // 1.75 m off the centreline where #499's line left it on it. Measured from
  // the camera, `across: 0` was 1.75 m from the painted centre line and every
  // probe stated against the road's middle missed it.
  let baseX = pose.x;
  let baseZ = pose.z;
  let closest = Number.POSITIVE_INFINITY;
  const centre = frame.corridor.centre;
  for (let index = 1; index < centre.length; index += 1) {
    const a = centre[index - 1];
    const b = centre[index];
    if (a === undefined || b === undefined) continue;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSquared = dx * dx + dz * dz;
    if (lengthSquared === 0) continue;
    const t = Math.max(0, Math.min(1, ((pose.x - a.x) * dx + (pose.z - a.z) * dz) / lengthSquared));
    const footX = a.x + t * dx;
    const footZ = a.z + t * dz;
    const apart = Math.hypot(pose.x - footX, pose.z - footZ);
    if (apart < closest) {
      closest = apart;
      baseX = footX;
      baseZ = footZ;
    }
  }
  // `across` to the screen's right, which is the road's normal (@see inTheFrame).
  const x = baseX + ahead * pose.headingX - across * pose.headingZ;
  const z = baseZ + ahead * pose.headingZ + across * pose.headingX;
  // The centreline point nearest that spot: the corridor samples the road about
  // every ten metres and this route is straight, so nearest is within 5 m and a
  // 5 % grade puts that inside a quarter of a metre of height.
  let nearest = frame.corridor.centre[0];
  let best = Number.POSITIVE_INFINITY;
  for (const each of frame.corridor.centre) {
    const apart = Math.hypot(each.x - x, each.z - z);
    if (apart < best) {
      best = apart;
      nearest = each;
    }
  }
  return { x, y: nearest?.y ?? pose.y, z };
}

/** {@link inTheFrame} as the pixel `readPixels` wants: origin BOTTOM left. */
function pixelFor(
  frame: SceneFrame,
  canvas: HTMLCanvasElement,
  point: { readonly x: number; readonly y: number; readonly z: number },
): { readonly x: number; readonly y: number } {
  const at = inTheFrame(frame, canvas.width / canvas.height, point);
  return { x: canvas.width * at.across, y: canvas.height * (1 - at.down) };
}

/**
 * Where the road's near lane is probed: 20 m up the road, 1.5 m LEFT of the
 * centre line — the lane the rider is not in.
 *
 * 20 m, because `camera.ts` §`roadAppearsOverRiderMetres` puts everything
 * nearer than 14 m directly behind the rider's back. 1.5 m, because that is
 * clear of a 0.15 m centre-line mark, of the rider — whose 0.2 m half-width
 * shadows ±0.9 m of road at this depth — and of the edge line 3.3 m out.
 * ⚠️ Left since #546: the rider holds the right-hand lane 1.75 m out now, and
 * the camera with them, so the right lane at 1.5 m is behind their back.
 */
const NEAR_ROAD_PROBE = { ahead: 20, across: -1.5 } as const;

/** A shadow's shape read off the drawing buffer — #626. @see RealisticMeasurement.riderShadow */
interface ShadowShape {
  readonly fill: number;
  readonly squareMetres: number;
  readonly agreement: number;
  /**
   * How much of the ENCODED ground pixel the shadow takes away where the twin
   * says it covers the ground wholly, clear of the tyres' contact — #872's
   * review: the rest of the shape counts a point as shaded at half the shadow's
   * own darkness, so it could not tell a shadow at the stated darkness from a
   * black one. `0` where there was no twin.
   */
  readonly darkening: number;
}

/** @see RealisticMeasurement.tyreContact */
interface TyreContact {
  readonly darkening: number;
  readonly points: number;
  readonly elsewhereLargest: number;
}

const NO_TYRE_CONTACT: TyreContact = { darkening: 0, points: 0, elsewhereLargest: 0 };

const NO_SHADOW_SHAPE: ShadowShape = { fill: 0, squareMetres: 0, agreement: 0, darkening: 0 };

/**
 * Where #626's twin says the silhouette covers the ground wholly, for the
 * darkening read — its soft edges and the texture's filtering kept out.
 */
const SHADOW_CORE_COVERAGE = 0.95;

/**
 * How high over the rider #626's shadow probe looks down from, and how far
 * apart the ground points it reads are: 6 m and 5 cm — a pixel or two a point
 * on the 640 × 360 canvas, with the whole 5 m square a shadow can reach in the
 * frame.
 */
const SHADOW_ALTITUDE_METRES = 6;
/** How long #626's probe's heading is: a thousandth of a unit. @see SHADOW_ALTITUDE_METRES */
const SHADOW_HEADING_SHARE = 0.001;
const SHADOW_GRID_METRES = 0.05;

/** #4644: `rider-light.ts` §`contactOcclusion` under a bicycle, at a point from its origin. */
function tyreContact(across: number, along: number): number {
  return contactOcclusion(
    across,
    along,
    BICYCLE_REAR_CONTACT_METRES,
    BICYCLE_REAR_CONTACT_METRES + WHEELBASE_METRES,
  );
}

/** #4644: how much of the sky a point of the road must lose to be read as at a tyre. */
const AT_A_TYRE = 0.5;

/**
 * The same lane, 150 m up the road: the only difference between the two
 * read-backs is how far each has converged on the horizon. Past the bot, which
 * `frameAt` puts 120 m ahead on its line — the right-hand lane since #546 —
 * and so clear of this ray.
 */
const FAR_ROAD_PROBE = { ahead: 150, across: -1.5 } as const;

/**
 * Where the GROUND is probed: 6 m ahead of the rider, 4.5 m left of the centre
 * line. Off the 7 m carriageway by a metre, and inside the 6.5 m at which
 * `scatter.ts` first allows anything to stand — the one strip of this world
 * that is guaranteed to be bare ground whatever the seed places.
 */
const GROUND_PROBE = { ahead: 6, across: -4.5 } as const;

/**
 * The stretch of the centre column in which a centre-line mark can be seen:
 * from just past where the road appears over the rider's helmet to just short
 * of the bot. @see findCentreLine
 */
const CENTRE_LINE_STRETCH = { fromAhead: 16, toAhead: 100 } as const;

/**
 * How far across the carriageway the second probe sits, as a fraction of width.
 *
 * One percent of 600 px is six pixels, which at this depth is about half a
 * metre of road: outside a 0.15 m centre line and a long way inside a 7 m
 * road's edge lines.
 */
const BESIDE_FRACTION = 0.01;

/** Perceived brightness of a pixel, for comparing two of them. */
function luminanceOf(pixel: Pixel): number {
  return 0.2126 * pixel[0] + 0.7152 * pixel[1] + 0.0722 * pixel[2];
}

/** What one object's own pixels look like, found by rendering it twice. */
interface MarkerShading {
  readonly pixels: number;
  readonly spread: number;
  readonly brightest: Pixel;
  readonly darkest: Pixel;
}

/**
 * The brightness range across the pixels two frames disagree about — #286.
 *
 * ⚠️ **The difference is only used to decide *which* pixels belong to the
 * object; the spread is then taken over the frame that has it.** That is what
 * makes this a shading measurement rather than a "something changed"
 * measurement: a flat object also changes every one of those pixels, and it
 * changes them all to the *same* value.
 *
 * ⚠️ The edge pixels of a silhouette are not excluded and do not need to be:
 * the renderer is built with `antialias: false`, so a pixel is either the
 * object or the background and there is no blend between them to widen the
 * range artificially.
 */
function shadingAcross(present: Uint8Array, absent: Uint8Array): MarkerShading {
  let pixels = 0;
  let brightest: Pixel = NOWHERE;
  let darkest: Pixel = NOWHERE;
  let high = Number.NEGATIVE_INFINITY;
  let low = Number.POSITIVE_INFINITY;
  for (let at = 0; at < present.length; at += 4) {
    if (
      present[at] === absent[at] &&
      present[at + 1] === absent[at + 1] &&
      present[at + 2] === absent[at + 2]
    ) {
      continue;
    }
    pixels += 1;
    const pixel: Pixel = [
      present[at] ?? 0,
      present[at + 1] ?? 0,
      present[at + 2] ?? 0,
      present[at + 3] ?? 0,
    ];
    const luminance = luminanceOf(pixel);
    if (luminance > high) {
      high = luminance;
      brightest = pixel;
    }
    if (luminance < low) {
      low = luminance;
      darkest = pixel;
    }
  }
  return {
    pixels,
    spread: pixels === 0 ? 0 : high - low,
    brightest,
    darkest,
  };
}

/**
 * The row in {@link ROAD_BAND} where the centre column differs most from the
 * carriageway beside it.
 *
 * ⚠️ **Searched rather than assumed, and the search is what makes this a gate
 * rather than a coincidence.** A centre-line mark is periodic in route
 * distance, so which rows of the frame carry paint depends on where the rider
 * is; and the mark is two or three pixels wide at this depth, so a hard-coded
 * row would be one camera adjustment from measuring asphalt and saying so
 * confidently. What the search cannot manufacture is a difference that is not
 * there: with no centre line every row in this band is one flat colour across
 * its whole width.
 */
function findCentreLine(
  gl: WebGL2RenderingContext | WebGLRenderingContext,
  width: number,
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
): { readonly centre: Pixel; readonly beside: Pixel; readonly row: number } {
  // ⚠️ **Along the centre line's own image, not down the frame's middle** —
  // #546. The camera follows the rider, who holds the right-hand lane on a
  // straight since #546, so the painted line is left of the frame's middle
  // and converges on it with distance. A straight road's centre line is a
  // straight line on the screen, so the column is interpolated between the
  // two ends of the stretch, each put through the camera by `pixelFor`.
  const offset = Math.max(2, Math.round(width * BESIDE_FRACTION));
  let best: { centre: Pixel; beside: Pixel; row: number; apart: number } = {
    centre: NOWHERE,
    beside: NOWHERE,
    row: 0,
    apart: -1,
  };
  for (let row = Math.floor(from.y); row <= Math.floor(to.y); row += 1) {
    const share = to.y === from.y ? 0 : (row - from.y) / (to.y - from.y);
    const column = Math.round(from.x + (to.x - from.x) * share);
    const onLine = readPixel(gl, column, row);
    const onRoad = readPixel(gl, column + offset, row);
    const apart = Math.abs(luminanceOf(onLine) - luminanceOf(onRoad));
    if (apart > best.apart) {
      best = { centre: onLine, beside: onRoad, row, apart };
    }
  }
  return best;
}

/**
 * Where the scenery is looked for: beside the road, spanning the horizon.
 *
 * ⚠️ **Beside the road is enforced by the *columns*, and it is the half that
 * makes this a scenery probe rather than a road probe.** The chase camera puts
 * the carriageway up the middle of the frame, so the central quarter is
 * excluded outright: a difference found there could be the road, a marker or a
 * centre-line mark moving, none of which is what #244 added.
 *
 * The rows span the horizon — from a little below it, where the ground plane
 * is, to well above it, where only sky was before. Scenery stands *on* the
 * ground and reaches *above* it, so a belt that drew reaches into rows that
 * were sky and rows that were ground, and a belt that drew nothing leaves both
 * exactly as they were.
 */
const SCENERY_REGION = {
  fromColumn: 0.0,
  toColumn: 0.375,
  fromRow: 0.4,
  toRow: 0.85,
} as const;

/**
 * three's materials that a light shades — #976: what no drawn mesh may wear at
 * the `'flat'` rung, where `QualitySettings.shading` mounts every belt's
 * unlit twin. A `ShaderMaterial` is its own author's and is not counted.
 */
const LIT_MATERIAL_TYPES: ReadonlySet<string> = new Set([
  'MeshLambertMaterial',
  'MeshPhongMaterial',
  'MeshStandardMaterial',
  'MeshPhysicalMaterial',
  'MeshToonMaterial',
]);

/** Reads a rectangle of the drawing buffer, four bytes a pixel. */
function readRegion(
  gl: WebGL2RenderingContext | WebGLRenderingContext,
  x: number,
  y: number,
  width: number,
  height: number,
): Uint8Array {
  const pixels = new Uint8Array(width * height * 4);
  gl.readPixels(x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  return pixels;
}

/** What the two frames disagree about, and where they disagree most. */
interface SceneryDifference {
  readonly changed: number;
  readonly with: Pixel;
  readonly without: Pixel;
  readonly columnFraction: number;
  readonly rowFraction: number;
}

/**
 * Compares the same region of two frames, and reports the biggest disagreement.
 *
 * ⚠️ **Searched rather than probed at a fixed point**, for the reason
 * {@link findCentreLine} gives: where a tree lands in the frame depends on
 * where the rider is and on a camera that a later sub-issue may move, and a
 * hard-coded pixel is one adjustment away from measuring empty sky and saying
 * so confidently. What a search cannot manufacture is a difference that is not
 * there — a belt that drew nothing leaves every pixel in this region identical,
 * the count is zero, and the spec goes red.
 */
function compareRegions(
  withScenery: Uint8Array,
  withoutScenery: Uint8Array,
  width: number,
  height: number,
  originColumn: number,
  originRow: number,
  frameWidth: number,
  frameHeight: number,
): SceneryDifference {
  let changed = 0;
  let best = { apart: -1, at: 0 };
  for (let index = 0; index < width * height; index += 1) {
    const at = index * 4;
    const apart =
      Math.abs((withScenery[at] ?? 0) - (withoutScenery[at] ?? 0)) +
      Math.abs((withScenery[at + 1] ?? 0) - (withoutScenery[at + 1] ?? 0)) +
      Math.abs((withScenery[at + 2] ?? 0) - (withoutScenery[at + 2] ?? 0));
    if (apart > 0) {
      changed += 1;
    }
    if (apart > best.apart) {
      best = { apart, at };
    }
  }
  const index = best.at / 4;
  const column = originColumn + (index % width);
  const row = originRow + Math.floor(index / width);
  return {
    changed,
    with: [
      withScenery[best.at] ?? 0,
      withScenery[best.at + 1] ?? 0,
      withScenery[best.at + 2] ?? 0,
      withScenery[best.at + 3] ?? 0,
    ],
    without: [
      withoutScenery[best.at] ?? 0,
      withoutScenery[best.at + 1] ?? 0,
      withoutScenery[best.at + 2] ?? 0,
      withoutScenery[best.at + 3] ?? 0,
    ],
    columnFraction: column / frameWidth,
    rowFraction: row / frameHeight,
  };
}

/** How far the rider moves between the frames of a sweep, in metres. */
const SWEEP_STEP_METRES = 3.7;

/**
 * How many frames the harness's frame-cost means were first taken over:
 * **60**, two seconds of riding at 30 fps (`QUALITY_LADDER`'s first capped
 * rung — level 2 since #482; the top two rungs draw at the display's rate).
 *
 * ⚠️ **No mean is taken over it now**: each load has a count of its own, a
 * half or a quarter of this ({@link SHADING_MEAN_FRAMES}, #2775;
 * {@link REALISTIC_TIMING_FRAMES}, #4736; {@link PUBLISHED_MEAN_FRAMES}, #4808).
 * It is still where the realistic run's fifteen frames start from.
 */
const FIRST_MEAN_FRAMES = 60;

/**
 * How many frames each mean of the `?shadow-map` load's shading timing (#286)
 * is taken over: **30**, half of {@link FIRST_MEAN_FRAMES} (#2775).
 *
 * ⚠️ **Fewer samples, not a longer wait.** Every frame of it is a
 * software-rasterised draw: on a slow runner this load's three timings took
 * 15.6 s, 13.2 s and 11.4 s at sixty (run 44156608009), and the game run's 85 s
 * (`playwright.config.ts` §`GAME_PART_MS`) ran out before the suite started.
 *
 * ⚠️ **Thirty is a floor**: the shading case holds `shadedFrames` to it, and
 * `SHADING_CEILING`, a ratio of 1.5 against 1.10 measured, is the one bound on
 * any of these means. So it stayed when the other two of the three, #426's
 * shadow map and #390's presence cost, which are published and never bounded,
 * went to {@link PUBLISHED_MEAN_FRAMES} (#4808). A mean is still a second of
 * riding at 30 fps, and each shading is still timed {@link SHADING_ROUNDS}
 * times, alternating.
 */
const SHADING_MEAN_FRAMES = 30;

/**
 * How many frames each of the `?realistic` load's two frame-cost means is
 * taken over — the realistic world's and the stylised one's beside it:
 * **15**, a quarter of {@link FIRST_MEAN_FRAMES} (#4736).
 *
 * ⚠️ **Fewer samples, as #2775 took, and of a figure nothing bounds.** Both
 * means are published and never asserted (`RealisticMeasurement`
 * §`realisticFrameMs`). At sixty frames they were the longest stretch of the
 * nightly's longest load: 60 × (380 + 39) ms, 25 s of the 254 s it read
 * against its 275 s on the slowest runner (run 51501798544). The fifteen
 * drawn are the last fifteen of the sixty that were, so each view is left on
 * the frame it was left on and nothing read after them moves.
 */
const REALISTIC_TIMING_FRAMES = 15;

/**
 * How many frames each frame-cost mean of the two default loads that is
 * published and never bounded is taken over: **15**, a quarter of
 * {@link FIRST_MEAN_FRAMES} (#4808). They are the water's (#459) and the
 * settlement's (#460) on the plain page, and the shadow map's (#426) and the
 * presence check's (#390) on `?shadow-map`.
 *
 * ⚠️ **Fewer samples, as #2775 and #4736 took, and of figures nothing
 * bounds**: their cases hold that each was measured, and print it. They were
 * four of the five longest phases of the two loads, 27 of 65 s on the slowest
 * runner. Each condition is still timed as many times as it was, alternating.
 */
const PUBLISHED_MEAN_FRAMES = 15;

/**
 * The view a probe that only COUNTS draws in — indices, draw calls — and never
 * reads a pixel of: a sixteenth of the 600 × 400 the others have, and the same
 * shape (#4808). @see drawnUnread, which says why the counts are the same
 */
const COUNTED_SIZE = { width: 150, height: 100 };

/**
 * How many times each shading is timed, so the two alternate: **4**.
 *
 * ⚠️ **Alternating matters more than the count does.** A machine that is
 * warming up, or a compositor that takes a frame, drifts *monotonically* over
 * a run — so timing all of one shading and then all of the other charges the
 * drift entirely to whichever went second. Interleaving and averaging charges
 * it to both.
 *
 * ⚠️ **More than two, so that a noise floor exists at all.** Two measurements
 * of the same shading give one spread and no sense of whether it is typical;
 * four give the range {@link frameMsNoise} reports, which is what turns
 * *"lighting costs 0.1 ms"* into a statement somebody can act on. A difference
 * smaller than the spread between two identical measurements is not a cost
 * that has been measured, and saying so is the whole point.
 *
 * ⚠️ **Even rather than odd**, because the order alternates: an odd count puts
 * one shading first one more time than the other, and whatever a machine does
 * at the start of a round is then charged unevenly.
 */
const SHADING_ROUNDS = 4;

/**
 * How far the rider is moved, across the road, to check its legs come with it:
 * **1 m** — #366–#368's review. @see riderLeftBehindPixels
 *
 * ⚠️ **Across rather than along**, so the rider stays at the same depth and
 * the same size: a move along the road changes the silhouette by perspective,
 * which would make the control non-zero for a reason that has nothing to do
 * with the legs. A metre is under half the road's own half-width, so the
 * rider is still over tarmac and entirely in frame, and it is several times a
 * leg's own width, so a leg left behind does not overlap the one that moved.
 */
const RIDER_MOVE_METRES = 1;

/**
 * Blocks until everything asked of the GPU has actually happened.
 *
 * ⚠️ **`readPixels` and not `finish()`, and the difference was measured.**
 * WebGL calls are queued, so `render` returning means the driver has been
 * *asked*, not that anything was drawn — and a timing loop that does not
 * synchronise reports how fast JavaScript can submit commands, which is
 * exactly the number a shading change does not move.
 *
 * `gl.finish()` is the call that is supposed to do this and **in this browser
 * it does not**: with `finish()` alone, timing the identical scene into a
 * 1 800 × 1 200 drawing buffer instead of a 600 × 400 one — nine times the
 * fill — came out at 0.137 ms a frame against 0.136, which is a clock that is
 * not watching the rasteriser at all. Chromium's WebGL runs over a command
 * buffer in another process and `finish` is free to return once that is
 * flushed. `readPixels` cannot: it has to hand back a pixel that exists.
 *
 * The same pair of measurements with this in place reads 3.4 ms and 6.7 ms,
 * which is a clock that responds to fill — not the ninefold a purely
 * fill-bound scene would give, because a frame here is also vertex work and
 * command submission that the buffer's size does not touch.
 *
 * One pixel, so the read itself is not what is being timed.
 */
function awaitTheGpu(gl: WebGL2RenderingContext | WebGLRenderingContext | null): void {
  if (gl === null) {
    return;
  }
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
}

/**
 * Runs `draws` with the view at a sixteenth of `size`'s pixels and the same
 * shape, and then the view is `size` again: for frames nothing reads a pixel
 * of. @see drawnUnread, which says what does not change with the size
 */
function atASixteenth<Drawn>(
  view: { resize: (width: number, height: number) => void },
  size: { readonly width: number; readonly height: number },
  draws: () => Drawn,
): Drawn {
  view.resize(size.width / 4, size.height / 4);
  const drawn = draws();
  view.resize(size.width, size.height);
  return drawn;
}

/**
 * Draws `frame` `times` over where nothing reads a pixel of it back — #4736,
 * as #644 counted its trees (`realisticTreesRun` §`COUNTED`): at a sixteenth
 * of `size`'s pixels and the same shape, and then the view is `size` again.
 *
 * What a view culls, ranks and hands over between levels depends on the
 * frame's shape and on how many frames it has drawn, not on how large they
 * were, and SwiftShader pays for every pixel: a realistic frame of this load
 * is 380 ms on the slowest runner. For frames drawn only to settle a view, or
 * to count what it drew.
 */
function drawnUnread(
  view: { render: (frame: SceneFrame) => void; resize: (width: number, height: number) => void },
  frame: SceneFrame,
  times: number,
  size: { readonly width: number; readonly height: number },
): void {
  atASixteenth(view, size, () => {
    for (let at = 0; at < times; at += 1) view.render(frame);
  });
}

/**
 * Drives `frames` frames — a required count, so that what a caller reports and
 * what it timed cannot drift apart (#2775) — and returns the mean milliseconds each.
 *
 * ⚠️ The GPU is synchronised **once, at the end**, rather than after every
 * frame: a per-frame stall would measure the round trip as well as the work,
 * and sixty frames' worth of it would swamp the difference being looked for.
 * What matters is that nothing is left queued when the clock is read.
 * @see awaitTheGpu
 */
function timeFrames(
  view: { render: (frame: SceneFrame) => void },
  frameAt: (at: number, build: FrameBuild) => SceneFrame,
  gl: WebGL2RenderingContext | WebGLRenderingContext | null,
  frames: number,
): number {
  const started = performance.now();
  for (let index = 1; index <= frames; index += 1) {
    // Built and drawn in one breath, as `GameView` does: lent, not copied (#473).
    view.render(frameAt(index * SWEEP_STEP_METRES, lentSceneFrame));
  }
  awaitTheGpu(gl);
  return (performance.now() - started) / frames;
}

/**
 * The mean milliseconds of {@link PUBLISHED_MEAN_FRAMES} frames, and how many
 * of them drew something by `calls` ({@link countingDrawCalls}) — #4823, #4900.
 *
 * ⚠️ **A case that publishes the mean holds the count.** Nothing bounds such a
 * mean, and over no frames it is a time divided by 0: infinite, above 0, and a
 * green case that timed nothing.
 */
function publishedMean(
  calls: () => number,
  gl: WebGL2RenderingContext | WebGLRenderingContext | null,
  draw: (index: number) => void,
): { readonly ms: number; readonly timedFrames: number } {
  let timedFrames = 0;
  const started = performance.now();
  for (let index = 0; index < PUBLISHED_MEAN_FRAMES; index += 1) {
    const before = calls();
    draw(index);
    if (calls() > before) timedFrames += 1;
  }
  awaitTheGpu(gl);
  return { ms: (performance.now() - started) / PUBLISHED_MEAN_FRAMES, timedFrames };
}

/** The size of the default run's own view. */
const DEFAULT_SIZE = { width: 600, height: 400 };

/**
 * Drives the rider up the route once, at {@link SWEEP_STEP_METRES} a frame.
 *
 * A function rather than a loop in place because it is run **twice** and the
 * two runs have to cover exactly the same distances — a second pass over even
 * slightly different ones would be measuring a different stretch of route
 * rather than the same one again. @see the harness's `resourcesAfterSecondSweep`.
 */
function sweep(
  view: { render: (frame: SceneFrame) => void },
  frameAt: (at: number) => SceneFrame,
): number {
  let drawn = 0;
  for (let index = 1; index <= FRAMES - 5; index += 1) {
    view.render(frameAt(index * SWEEP_STEP_METRES));
    drawn += 1;
  }
  return drawn;
}

/** The scenery budget the `?realistic` run draws one frame at — #478. @see RealisticMeasurement.sceneryDrawnBudgeted */
const REALISTIC_PROBE_BUDGET = 6;

/** One frame's opaque-pass draw order, counted — #619 lever 1. @see foliageOrderOf */
export interface FoliageOrder {
  readonly cut: number;
  readonly opaque: number;
  readonly cutBeforeOpaque: number;
}

/**
 * Counts a frame's opaque-pass draws: the transparent pass comes after every
 * opaque draw whatever the order, so it is left out. So is the backdrop since
 * #4750, the sky and the hills, which is drawn after the canopy on purpose:
 * what the canopy must follow is the opaque WORLD.
 */
function foliageOrderOf(pieces: readonly DrawnPiece[]): FoliageOrder {
  const opaquePass = pieces.filter((piece) => !piece.transparent && !piece.backdrop);
  const lastOpaque = opaquePass.map((piece) => !piece.cut).lastIndexOf(true);
  return {
    cut: opaquePass.filter((piece) => piece.cut).length,
    opaque: opaquePass.filter((piece) => !piece.cut).length,
    cutBeforeOpaque: opaquePass.slice(0, Math.max(0, lastOpaque)).filter((piece) => piece.cut)
      .length,
  };
}

/** One frame's backdrop draws, counted — #4750. @see backdropOrderOf */
export interface BackdropOrder {
  /**
   * The scene's backdrop draws: the sky drawn last and the hills, so two; or
   * the hills alone when the sky is three's own background, which is no mesh
   * of the scene's.
   */
  readonly backdrops: number;
  /** The opaque world's draws, leaves and billboards included. */
  readonly world: number;
  /** How many of those were made before the FIRST backdrop draw. */
  readonly worldBeforeBackdrop: number;
  /** The transparent pass's draws. */
  readonly transparent: number;
  /** How many of those were made before the LAST backdrop draw. */
  readonly transparentBeforeBackdrop: number;
}

/** Where a frame's backdrop draws fall among the rest. */
function backdropOrderOf(pieces: readonly DrawnPiece[]): BackdropOrder {
  const first = pieces.findIndex((piece) => piece.backdrop);
  const last = pieces.map((piece) => piece.backdrop).lastIndexOf(true);
  const world = (piece: DrawnPiece): boolean => !piece.transparent && !piece.backdrop;
  return {
    backdrops: pieces.filter((piece) => piece.backdrop).length,
    world: pieces.filter(world).length,
    worldBeforeBackdrop: pieces.slice(0, Math.max(0, first)).filter(world).length,
    transparent: pieces.filter((piece) => piece.transparent).length,
    transparentBeforeBackdrop: pieces
      .slice(0, Math.max(0, last))
      .filter((piece) => piece.transparent).length,
  };
}

/** What {@link groundBlobProbe} measures — #620. Every colour is a mean of sRGB bytes. */
export interface GroundBlobMeasurement {
  /** The ground at the tree's blob's middle, and 5 m from it, with the blobs drawn, on evened ground. */
  readonly probe: readonly number[];
  readonly reference: readonly number[];
  /** The same two points with the blobs hidden — the control. */
  readonly probeHidden: readonly number[];
  readonly referenceHidden: readonly number[];
  /**
   * The widest any channel ranges over the two strips the control is read
   * from, in bytes: that the ground WAS evened, and that nothing stands in
   * front of it — #4702.
   */
  readonly evenedRange: number;
  /**
   * The road's and the ground's program keys, off the meshes the frame draws:
   * on the ladder's top, and when the control was read — #4722. A photograph
   * at its mean reads one byte wide with the surface detail on or off, so
   * {@link evenedRange} cannot tell which it was. @see realisticSurfaceKeysOf
   */
  readonly topSurfaces: readonly string[];
  readonly evenedSurfaces: readonly string[];
  /** How far the probe is from the blob's middle as a share of its rim, and whether no tree covers it. */
  readonly probeRim: number;
  readonly probeClear: boolean;
  /** How far the reference is from the blob's middle, as a share of its rim (≥ 1 is outside it). */
  readonly referenceRim: number;
  readonly referenceClear: boolean;
  /** Metres between the two points, horizontally. */
  readonly referenceMetres: number;
  /**
   * Whether the reference passed every condition it is chosen by, and the
   * cosine between the ground's normal there and at the probe: 1 where the two
   * lie alike, 0 where there is no ground to ask — #4722.
   */
  readonly referenceFound: boolean;
  readonly referenceLie: number;
  /** A point on the verge 0.5 m off the road's edge under a blob, drawn and hidden. */
  readonly verge: readonly number[];
  readonly vergeHidden: readonly number[];
  /** How far the verge point is from its blob's middle, as a share of its rim. */
  readonly vergeRim: number;
  /** Whether no tree covers the verge point. */
  readonly edgeClear: boolean;
  /**
   * The SHIPPED shader's road clip, made observable on level ground — #686's
   * review. @see GroundBlobClipMeasurement
   */
  readonly clip: GroundBlobClipMeasurement;
  /** Draw calls for the probe frame with the blobs, and without. */
  readonly drawCalls: number;
  readonly drawCallsHidden: number;
  /** The blobs and their triangles in the probe frame, and in the wooded valley frame. */
  readonly blobs: number;
  readonly triangles: number;
  readonly woodedBlobs: number;
  readonly woodedTriangles: number;
}

/**
 * The road clip of `three-renderer.ts` §`GROUND_BLOB_VERTEX` and
 * §`GROUND_BLOB_FRAGMENT`, read back off the drawing buffer — #686's review.
 *
 * Tree A's blob is drawn with a clip plane forced through its middle, facing
 * the screen's right, so the shader should keep the right half and discard
 * the left; then — **the control** — with both planes the no-op `(0, 0, −1)`,
 * so both halves darken. Each colour is a mean of sRGB bytes at one point, the
 * blobs drawn and hidden; `expected` is `ground-blob.ts` §`groundBlobAlpha`
 * at that point.
 */
export interface GroundBlobClipMeasurement {
  /** Whether the harness could reach the blob mesh's clip attributes at all. */
  readonly measured: boolean;
  /** The point on the side the forced plane keeps, and the one it clips. */
  readonly kept: GroundBlobClipPoint;
  readonly clipped: GroundBlobClipPoint;
}

export interface GroundBlobClipPoint {
  /** Metres from the forced plane, positive on the kept side. */
  readonly metres: number;
  /** Pixels between the point and the plane's line through the blob's middle, on screen. */
  readonly pixels: number;
  /** Whether no tree covers the strip read. */
  readonly clear: boolean;
  /** How far from the middle as a share of the rim, and the blob's alpha there. */
  readonly rim: number;
  readonly expected: number;
  /** The same with the plane forced, which fades it on the kept side (#4876). */
  readonly expectedForced: number;
  /** The forced plane, the control's no-op planes, and the blobs hidden. */
  readonly forced: readonly number[];
  readonly control: readonly number[];
  readonly hidden: readonly number[];
}

/**
 * The cosine of the two normals past which the ground at the blob probe's
 * reference lies as the ground at its probe does: within 0.8° — #4702.
 */
const GROUND_BLOB_SAME_LIE = 0.9999;

/** What `ground-blob.ts` §`roadClip` writes for a plane that clips nothing. */
const NO_CLIP_PLANE: readonly [number, number, number] = [0, 0, -1];

/** How wide a fade the forced plane has, in metres (#4876): the point read inside it is partly through. */
const FORCED_CLIP_FADE_METRES = 1.4;

const NO_CLIP_POINT: GroundBlobClipPoint = {
  metres: 0,
  pixels: 0,
  clear: false,
  rim: 0,
  expected: 0,
  expectedForced: 0,
  forced: [],
  control: [],
  hidden: [],
};

const NO_GROUNDING: GroundBlobMeasurement = {
  probe: [],
  reference: [],
  probeHidden: [],
  referenceHidden: [],
  evenedRange: 255,
  topSurfaces: [],
  evenedSurfaces: [],
  probeRim: 0,
  probeClear: false,
  referenceRim: 0,
  referenceClear: false,
  referenceMetres: 0,
  referenceFound: false,
  referenceLie: 0,
  verge: [],
  vergeHidden: [],
  vergeRim: 0,
  edgeClear: false,
  clip: { measured: false, kept: NO_CLIP_POINT, clipped: NO_CLIP_POINT },
  drawCalls: 0,
  drawCallsHidden: 0,
  blobs: 0,
  triangles: 0,
  woodedBlobs: 0,
  woodedTriangles: 0,
};

/**
 * One block of ground read off the drawing buffer — #4728. Every figure is of
 * sRGB bytes, and the last three are shares of the block's mean luminance, so
 * that white ground and green are compared like for like.
 */
export interface GroundGrain {
  /** The block's mean colour. */
  readonly mean: readonly number[];
  /**
   * How far a pixel's colour is from the block's own colour at that pixel's
   * brightness, in the channel that is furthest, as a mean over the block:
   * the grain's COLOUR. Ground that is only lighter and darker reads nought.
   */
  readonly tint: number;
  /** The mean step in luminance between a pixel and the next one along its row: streaks a pixel wide. */
  readonly streaks: number;
  /** The mean step in luminance between a pixel and the one eight along its row: soft unevenness. */
  readonly unevenness: number;
}

/** What {@link nearSnowProbe} measures — #4728. */
export interface NearSnowMeasurement {
  /** Metres in front of the camera the block's middle is. */
  readonly metres: number;
  /** Whether the whole block is in the frame. */
  readonly inFrame: boolean;
  /** The block under full snow, as the product draws it. */
  readonly snow: GroundGrain;
  /** THE CONTROL: the same block of the same frame with no snow — the grass. */
  readonly grass: GroundGrain;
  /** The snow again with every photograph at its mean and the surface detail off: a flat sheet. */
  readonly evened: GroundGrain;
  /** The widest any channel ranges over the evened block, in bytes: that nothing but ground is in it. */
  readonly evenedRange: number;
}

/** What {@link partSnowProbe} measures — #4759. */
export interface PartSnowMeasurement {
  /** How white the ground beside the road is where it is read, by the plants' arithmetic, and how light it was drawn, in bytes. */
  readonly places: readonly { readonly lying: number; readonly light: number }[];
}

const NO_GRAIN: GroundGrain = { mean: [], tint: 0, streaks: 0, unevenness: 0 };

const NO_NEAR_SNOW: NearSnowMeasurement = {
  metres: 0,
  inFrame: false,
  snow: NO_GRAIN,
  grass: NO_GRAIN,
  evened: NO_GRAIN,
  evenedRange: 255,
};

/**
 * What the realistic textures were handed to the GPU as — #618. @see textureProbe
 */
export interface TextureMeasurement {
  /** The compressed-texture extensions THIS context offers, and the platform, which decide the formats. */
  readonly offered: readonly string[];
  readonly platform: string;
  /**
   * Whether `KTX2Loader.detectSupport`'s own Linux rule applies here — Linux
   * outside Android offering ASTC, ETC2, BPTC and S3TC together, where it
   * turns ASTC and ETC off because a desktop driver decodes them in software.
   * SwiftShader on the CI runner is that case, and draws BC7.
   */
  readonly desktopRule: boolean;
  /** Every texture the loaded world holds but the sky, as `realisticTextureReport` labels it. */
  readonly worn: readonly {
    readonly role: string;
    readonly format: string;
    readonly bytes: number;
    /** The base level's size, which the spec derives each block chain's bytes from. */
    readonly width: number;
    readonly height: number;
    /** How many pictures of that size it holds: a kind of tree's distant ones — #5002. */
    readonly layers: number;
    /** A structure map's surface — #1548. Absent for every other role. */
    readonly surface?: string;
  }[];
  /** The sky, which #618 leaves at half-float. */
  readonly sky: { readonly format: string; readonly bytes: number };
  /** The internal format of every upload a fresh view made of those textures, read off the GL calls. */
  readonly uploads: readonly string[];
  /** How many textures were handed to that view. */
  readonly uploaded: number;
  /**
   * The CONTROL: the road's colour map through a loader told the device offers
   * no compressed format — its label, and what it was uploaded as. It must be
   * RGBA8 and labelled a fallback, or the claim above is about labels.
   */
  readonly control: {
    readonly format: string;
    readonly compressed: boolean;
    readonly uploads: readonly string[];
  };
}

const NO_TEXTURES: TextureMeasurement = {
  offered: [],
  platform: '',
  desktopRule: false,
  worn: [],
  sky: { format: '', bytes: 0 },
  uploads: [],
  uploaded: 0,
  control: { format: '', compressed: false, uploads: [] },
};

/**
 * A GL internal format by name — the ones a realistic texture can be uploaded
 * as. WebGL 2 has no query for a texture's format once it is uploaded, so the
 * probe reads the argument the renderer passed.
 */
const GL_TEXTURE_FORMATS: ReadonlyMap<number, string> = new Map([
  [0x93b0, 'ASTC 4x4'],
  [0x93d0, 'ASTC 4x4'],
  [0x9274, 'ETC2 RGB'],
  [0x9275, 'ETC2 RGB'],
  [0x9278, 'ETC2 RGBA'],
  [0x9279, 'ETC2 RGBA'],
  [0x8d64, 'ETC1'],
  [0x8e8c, 'BC7'],
  [0x8e8d, 'BC7'],
  [0x83f0, 'BC1'],
  [0x83f1, 'BC1'],
  [0x8c4c, 'BC1'],
  [0x8c4d, 'BC1'],
  [0x83f3, 'BC3'],
  [0x8c4f, 'BC3'],
  [0x8058, 'RGBA8'],
  [0x8c43, 'RGBA8'],
]);

/** Records the internal format of every texture upload `body` makes, by name. */
function recordingUploads(body: () => void): string[] {
  const gl = WebGL2RenderingContext.prototype;
  /* eslint-disable @typescript-eslint/unbound-method */
  const storage = gl.texStorage2D;
  const compressed = gl.compressedTexImage2D;
  const image = gl.texImage2D;
  // #5002: a kind of tree's distant pictures are the layers of one texture.
  const layered = gl.texStorage3D;
  /* eslint-enable @typescript-eslint/unbound-method */
  const seen: string[] = [];
  const note = (internal: number): void => {
    seen.push(GL_TEXTURE_FORMATS.get(internal) ?? `0x${internal.toString(16)}`);
  };
  gl.texStorage2D = function (this: WebGL2RenderingContext, ...args: Parameters<typeof storage>) {
    note(args[2]);
    storage.apply(this, args);
  };
  gl.texStorage3D = function (this: WebGL2RenderingContext, ...args: Parameters<typeof layered>) {
    note(args[2]);
    layered.apply(this, args);
  };
  gl.compressedTexImage2D = function (this: WebGL2RenderingContext, ...args: unknown[]) {
    if (args[1] === 0) note(args[2] as number);
    (compressed as (...rest: unknown[]) => void).apply(this, args);
  };
  gl.texImage2D = function (this: WebGL2RenderingContext, ...args: unknown[]) {
    if (args[1] === 0) note(args[2] as number);
    (image as (...rest: unknown[]) => void).apply(this, args);
  };
  try {
    body();
  } finally {
    gl.texStorage2D = storage;
    gl.texStorage3D = layered;
    gl.compressedTexImage2D = compressed;
    gl.texImage2D = image;
  }
  return seen;
}

/**
 * The realistic textures, uploaded and read back — #618.
 *
 * On a FRESH view, so every texture is uploaded here rather than having been
 * uploaded already by a frame the probe drew: three uploads a texture once.
 * Then the control, on the same view: the road's colour map transcoded for a
 * device that offers nothing, which must go up as RGBA8 and be labelled so.
 */
async function textureProbe(canvasOf: () => HTMLCanvasElement): Promise<TextureMeasurement> {
  const canvas = canvasOf();
  const view = threeGameRenderer.create(canvas, REALISTIC_LADDER[0] as QualitySettings);
  view.resize(64, 64);
  const gl = canvas.getContext('webgl2');
  try {
    if (gl === null) return NO_TEXTURES;
    const offered = (gl.getSupportedExtensions() ?? []).filter((name) =>
      /compressed|compression/.test(name),
    );
    const platform = navigator.platform;
    const has = (name: string): boolean => offered.includes(name);
    const desktopRule =
      platform.includes('Linux') &&
      !navigator.userAgent.includes('Android') &&
      has('WEBGL_compressed_texture_astc') &&
      has('WEBGL_compressed_texture_etc') &&
      has('EXT_texture_compression_bptc') &&
      has('WEBGL_compressed_texture_s3tc');
    const report = realisticTextureReport();
    let uploaded = 0;
    const uploads = recordingUploads(() => {
      uploaded = uploadRealisticTexturesOf(view);
    });
    const none = compressedRealisticLoaders({ has: () => false, get: () => null });
    let control: TextureMeasurement['control'];
    try {
      const texture = await none.texture(realisticUrl(REALISTIC_SURFACES.road.colour));
      const label = realisticTextureFormat(texture);
      const controlUploads = recordingUploads(() => {
        uploadRealisticTexturesOf(view, [texture]);
      });
      texture.dispose();
      control = { format: label.format, compressed: label.compressed, uploads: controlUploads };
    } finally {
      none.dispose();
    }
    const sky = report.find((each) => each.role === 'sky');
    return {
      offered,
      platform,
      desktopRule,
      worn: report
        .filter((each) => each.role !== 'sky')
        .map(({ role, format, bytes, width, height, layers, surface }) => ({
          role,
          format,
          bytes,
          width,
          height,
          layers,
          ...(surface === undefined ? {} : { surface }),
        })),
      sky: { format: sky?.format ?? '', bytes: sky?.bytes ?? 0 },
      uploads,
      uploaded,
      control,
    };
  } finally {
    view.destroy();
  }
}

/**
 * The realistic front tyre's tread, read back — #624. Luma is the 8-bit
 * `luminanceOf` of each pixel of a square of the tyre; `variance` is over
 * that square.
 */
export interface TreadMeasurement {
  /** How many pixels the square is. */
  readonly pixels: number;
  /** As the product draws it. */
  readonly variance: number;
  readonly mean: number;
  /** THE CONTROL: the same frame with the rubber's normal map off. */
  readonly controlVariance: number;
  /** The same square with no bicycle in the frame — what says the square is the tyre. */
  readonly emptyMean: number;
  /** How far from the eye the square is, in metres. */
  readonly distanceMetres: number;
  /**
   * The mean sRGB of a 3 × 3 square of the right fork leg, the same bicycle
   * drawn as each of the three riders in turn — #368's tint, still on the
   * paint now that the paint has a roughness map.
   */
  readonly forks: Readonly<Record<'rider' | 'bot' | 'ghost', readonly number[]>>;
}

const NO_TREAD: TreadMeasurement = {
  pixels: 0,
  variance: 0,
  mean: 0,
  controlVariance: 0,
  emptyMean: 0,
  distanceMetres: 0,
  forks: { rider: [], bot: [], ghost: [] },
};

/**
 * Where the front tyre is read — #624: the camera brought down to 0.45 m, the
 * bicycle turned to face it, and the TREAD read a quarter turn up the wheel
 * from the contact patch, where it faces the eye, 0.8 m from it.
 *
 * ⚠️ **A quarter turn up, and not at the contact patch itself — measured.**
 * The tread is the crown all the way round; at the patch it faces the road and
 * is lit by nothing but the ground, and on 2026-09-27 a square 50° round from
 * it read luma 2 of 255 with a variance of 0.0003 with the tread and without,
 * where 90° round read 26 and told them apart four times over. And close, for
 * the mipmaps: at the chase camera 4.5 m back and 2 m up a tread period is
 * under two pixels of this probe's 640 × 360, where the ridges average toward
 * flat — which is what a rider on a phone sees too, and why the owner's look
 * is at `?at=900` and on the tablet.
 *
 * The square is 3 × 9: narrow ACROSS the tyre, where its own curve turns the
 * light fastest, and long ALONG it, over about one tread period.
 *
 * ⚠️ Moving any of these moves the light on the square, and so the absolute
 * window `game.browser.spec.ts` holds the tread to — read
 * §`TREAD_VARIANCE_OVER_CONTROL` there before changing one.
 */
const TREAD_PROBE_EYE_METRES = 0.45;
const TREAD_PROBE_DISTANCE_METRES = 0.8;
const TREAD_PROBE_ROUND_DEGREES = 90;
const TREAD_PROBE_HALF = { across: 1, along: 4 } as const;

/**
 * The front tyre's tread in the realistic world, read back — #624.
 *
 * One rider, turned to face a camera brought low, on a bare level road; a
 * square of pixels on the front tyre's tread 90° round from the road, aimed from the
 * wheel's own geometry (`bicycle.ts` §`RIDER_BICYCLE_PARTS`) through the frame's
 * own camera ({@link pixelFor}), never from fractions of the frame. Its luma
 * variance is the tread's shading.
 *
 * **The control** is the same frame with the rubber's normal map off
 * (`three-renderer.ts` §`bicycleTreadOf`): what is left is the tyre's curve and
 * the light across it, and that must fall below the floor the product is held
 * above. **The empty frame** — no bicycle at all — says the square was the
 * tyre and not the road behind it.
 */
function treadProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  base: SceneFrame,
): TreadMeasurement {
  const [rider] = base.markers.filter((marker) => marker.kind === 'rider');
  const front = RIDER_BICYCLE_PARTS.find((part) => part.solid.shape === 'ring' && part.z > 0);
  const fork = RIDER_BICYCLE_PARTS.find((part) => part.name === 'fork 1');
  if (
    rider === undefined ||
    front === undefined ||
    fork === undefined ||
    front.solid.shape !== 'ring'
  ) {
    return NO_TREAD;
  }
  const outer = front.solid.radius + front.solid.thickness;
  const pose = base.camera;
  const roadY = pose.y;
  const camera: CameraPose = {
    ...pose,
    eyeRoadY: roadY + TREAD_PROBE_EYE_METRES - CAMERA_ABOVE_METRES,
    targetRoadY: roadY + TREAD_PROBE_EYE_METRES / 2,
  };
  const { eye } = cameraRig(camera);
  // Facing the camera: the bicycle's heading is back along the camera's.
  const facing = { x: -pose.headingX, z: -pose.headingZ };
  const round = (TREAD_PROBE_ROUND_DEGREES * Math.PI) / 180;
  // The hub is placed so the probed point is TREAD_PROBE_DISTANCE_METRES from
  // the eye along the ground, and the marker behind the hub by the hub's own z.
  const hubAhead = TREAD_PROBE_DISTANCE_METRES + outer * Math.sin(round);
  const hub = { x: eye.x + pose.headingX * hubAhead, z: eye.z + pose.headingZ * hubAhead };
  const marker = {
    ...rider,
    x: hub.x - facing.x * front.z,
    y: roadY,
    z: hub.z - facing.z * front.z,
    headingX: facing.x,
    headingZ: facing.z,
    lean: 0,
    bodyLean: 0,
  };
  const point = {
    x: hub.x + facing.x * outer * Math.sin(round),
    y: roadY + front.y - outer * Math.cos(round),
    z: hub.z + facing.z * outer * Math.sin(round),
  };
  const frame: SceneFrame = { ...base, camera, markers: [marker], scatter: [] };
  const empty: SceneFrame = { ...frame, markers: [] };
  const centre = pixelFor(frame, canvas, point);
  const width = TREAD_PROBE_HALF.across * 2 + 1;
  const height = TREAD_PROBE_HALF.along * 2 + 1;
  const lumas = (scene: SceneFrame): number[] => {
    view.render(scene);
    view.render(scene);
    const pixels = readRegion(
      gl,
      Math.round(centre.x) - TREAD_PROBE_HALF.across,
      Math.round(centre.y) - TREAD_PROBE_HALF.along,
      width,
      height,
    );
    const out: number[] = [];
    for (let at = 0; at < pixels.length; at += 4) {
      out.push(luminanceOf([pixels[at] ?? 0, pixels[at + 1] ?? 0, pixels[at + 2] ?? 0, 255]));
    }
    return out;
  };
  const meanOf = (values: readonly number[]): number =>
    values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
  const varianceOf = (values: readonly number[]): number => {
    const mean = meanOf(values);
    return meanOf(values.map((value) => (value - mean) ** 2));
  };
  const product = lumas(frame);
  let control: number[];
  try {
    bicycleTreadOf(view, false);
    control = lumas(frame);
  } finally {
    bicycleTreadOf(view, true);
  }
  const emptied = lumas(empty);
  // #368: the same bicycle as each rider in turn, a square of its fork read.
  // A point in the bicycle's own frame is `x` across it and `z` along its
  // heading: across is the heading turned a quarter to the right.
  const forkPoint = {
    x: marker.x + fork.x * facing.z + fork.z * facing.x,
    y: roadY + fork.y,
    z: marker.z - fork.x * facing.x + fork.z * facing.z,
  };
  const forkAt = pixelFor(frame, canvas, forkPoint);
  const forkOf = (kind: 'rider' | 'bot' | 'ghost'): number[] => {
    const scene: SceneFrame = { ...frame, markers: [{ ...marker, kind }] };
    view.render(scene);
    view.render(scene);
    const pixels = readRegion(gl, Math.round(forkAt.x) - 1, Math.round(forkAt.y) - 1, 3, 3);
    return [0, 1, 2].map((channel) => {
      let sum = 0;
      for (let at = channel; at < pixels.length; at += 4) sum += pixels[at] ?? 0;
      return sum / 9;
    });
  };
  const forks = { rider: forkOf('rider'), bot: forkOf('bot'), ghost: forkOf('ghost') };
  return {
    pixels: product.length,
    variance: varianceOf(product),
    mean: meanOf(product),
    controlVariance: varianceOf(control),
    emptyMean: meanOf(emptied),
    distanceMetres: Math.hypot(point.x - eye.x, point.y - eye.y, point.z - eye.z),
    forks,
  };
}

/**
 * The realistic rider's back, read back — #623. Luma is the 8-bit
 * `luminanceOf` of each pixel of a square of the back; `variance` is over it.
 */
export interface KitMeasurement {
  /** How many pixels the square is. */
  readonly pixels: number;
  /** As the product draws it. */
  readonly variance: number;
  /** THE CONTROL: the same frame with the kit drawn in its own mean colour. */
  readonly controlVariance: number;
  /** The same square with no rider — what says the square is the rider's back. */
  readonly emptyMean: number;
  readonly mean: number;
  /**
   * The mean sRGB of the square, the same rider drawn as each of the three in
   * turn — #368's measure, on a textured body.
   */
  readonly backs: Readonly<Record<'rider' | 'bot' | 'ghost', readonly number[]>>;
  /**
   * #623's second half: the rider's back in a CHOSEN kit colour
   * ({@link KIT_PROBE_CHOICE}), and — the control — the same frame after the
   * view is told the house kit again. The mean sRGB of the same square, as
   * {@link backs}. A renderer that ignored the choice reads the two alike.
   */
  readonly chosen: { readonly colour: KitColour; readonly back: readonly number[] };
  readonly house: readonly number[];
  /**
   * #623's review (B1): the same square after the view was dressed in
   * {@link KIT_PROBE_CHOICE} while it held NO realistic drawing — stepped down
   * to the stylised world — and then stepped back, which builds the drawing
   * again. On a ride that is the only way the kit reaches the realistic
   * rider: `GameView` dresses the view straight after `create`, before its
   * first realistic render builds the drawing, and a step down and back
   * builds it anew. Both go through the drawing's CONSTRUCTOR, where
   * {@link chosen} dresses a drawing that already exists and cannot see it.
   */
  readonly dressedWithNoDrawing: readonly number[];
}

const NO_KIT: KitMeasurement = {
  pixels: 0,
  variance: 0,
  controlVariance: 0,
  emptyMean: 0,
  mean: 0,
  backs: { rider: [], bot: [], ghost: [] },
  chosen: { colour: 'house', back: [] },
  house: [],
  dressedWithNoDrawing: [],
};

/**
 * The non-default palette entry the rider's back is read in — #623. Magenta,
 * because its hue is the furthest of the palette's from the house teal's, so a
 * renderer that drew the house kit instead reads green over red where magenta
 * reads red over green: the two cannot be mistaken for each other.
 */
const KIT_PROBE_CHOICE: KitColour = 'magenta';

/**
 * Where the rider's back is read — #623: the camera brought to KIT_PROBE_EYE
 * metres above the road, KIT_PROBE_BEHIND behind the rider, looking down at
 * the middle of the back, where the kit's mark and the pockets' seams are. The
 * square is KIT_PROBE_HALF either side of that point, so it takes in the
 * mark's edges, the jersey round it and a seam, never one flat panel alone.
 */
const KIT_PROBE_EYE_METRES = 1.75;
const KIT_PROBE_BEHIND_METRES = 1.6;
const KIT_PROBE_HALF = 8;
/** How far the back's surface stands off the line from hips to shoulders. */
const KIT_PROBE_BACK_METRES = 0.1;

/**
 * The realistic rider's back, read back — #623.
 *
 * One rider, from behind, on a bare level road, with a camera brought close; a
 * square of pixels on the middle of its back, aimed from `bicycle.ts`
 * §`riderJoints` — the hips and the shoulders the renderer poses the body to —
 * through the frame's own camera ({@link pixelFor}). Its luma variance is the
 * kit's pattern and relief.
 *
 * **The control** is the same frame with the kit drawn in its own mean colour
 * (`three-renderer.ts` §`riderKitOf`): what is left is the body's shape, its
 * relief and the light, and that must fall below the floor the kit is held
 * above. **The empty frame** says the square was the rider.
 */
function kitSquare(base: SceneFrame, canvas: HTMLCanvasElement): KitSquare | undefined {
  const [rider] = base.markers.filter((marker) => marker.kind === 'rider');
  if (rider === undefined) return undefined;
  const pose = base.camera;
  const roadY = pose.y;
  const heading = { x: pose.headingX, z: pose.headingZ };
  const camera: CameraPose = {
    ...pose,
    eyeRoadY: roadY + KIT_PROBE_EYE_METRES - CAMERA_ABOVE_METRES,
    targetRoadY: roadY + 1,
  };
  const { eye } = cameraRig(camera);
  const joints = riderJoints(0, emptyRiderJoints(), 0);
  // The rider faces the way the camera looks, its hips KIT_PROBE_BEHIND ahead.
  const ahead = KIT_PROBE_BEHIND_METRES - joints.hips.z;
  const marker = {
    ...rider,
    x: eye.x + heading.x * ahead,
    y: roadY,
    z: eye.z + heading.z * ahead,
    headingX: heading.x,
    headingZ: heading.z,
    lean: 0,
    bodyLean: 0,
    crankAngle: 0,
  };
  // The middle of the back: between the hips and the shoulders, stood off the
  // line between them towards the sky and the tail.
  const dy = joints.shoulders.y - joints.hips.y;
  const dz = joints.shoulders.z - joints.hips.z;
  const length = Math.hypot(dy, dz);
  const local = {
    y: joints.hips.y + 0.5 * dy + (KIT_PROBE_BACK_METRES * dz) / length,
    z: joints.hips.z + 0.5 * dz - (KIT_PROBE_BACK_METRES * dy) / length,
  };
  const point = {
    x: marker.x + local.z * heading.x,
    y: roadY + local.y,
    z: marker.z + local.z * heading.z,
  };
  const frame: SceneFrame = { ...base, camera, markers: [marker], scatter: [] };
  return { frame, marker, centre: pixelFor(frame, canvas, point) };
}

/** The frame {@link kitProbe} reads the rider's back in, and where. */
interface KitSquare {
  readonly frame: SceneFrame;
  readonly marker: RiderMarker;
  readonly centre: { readonly x: number; readonly y: number };
}

/** A {@link KitSquare}'s pixels, `scene` drawn twice first. */
function readKitSquare(
  view: GameView,
  gl: WebGL2RenderingContext,
  square: KitSquare,
  scene: SceneFrame = square.frame,
): Uint8Array {
  view.render(scene);
  view.render(scene);
  const side = KIT_PROBE_HALF * 2 + 1;
  return readRegion(
    gl,
    Math.round(square.centre.x) - KIT_PROBE_HALF,
    Math.round(square.centre.y) - KIT_PROBE_HALF,
    side,
    side,
  );
}

/** The mean 8-bit sRGB of a square of pixels. */
function meanRgbOf(pixels: Uint8Array): number[] {
  return [0, 1, 2].map((channel) => {
    let sum = 0;
    for (let at = channel; at < pixels.length; at += 4) sum += pixels[at] ?? 0;
    return sum / (pixels.length / 4);
  });
}

/** @see kitSquare */
function kitProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  base: SceneFrame,
): KitMeasurement {
  const square = kitSquare(base, canvas);
  if (square === undefined) return NO_KIT;
  const { frame, marker } = square;
  const read = (scene: SceneFrame): Uint8Array => readKitSquare(view, gl, square, scene);
  const lumas = (pixels: Uint8Array): number[] => {
    const out: number[] = [];
    for (let at = 0; at < pixels.length; at += 4) {
      out.push(luminanceOf([pixels[at] ?? 0, pixels[at + 1] ?? 0, pixels[at + 2] ?? 0, 255]));
    }
    return out;
  };
  const meanOf = (values: readonly number[]): number =>
    values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
  const varianceOf = (values: readonly number[]): number => {
    const mean = meanOf(values);
    return meanOf(values.map((value) => (value - mean) ** 2));
  };
  const rgbOf = meanRgbOf;
  const product = lumas(read(frame));
  let control: number[];
  try {
    riderKitOf(view, false);
    control = lumas(read(frame));
  } finally {
    riderKitOf(view, true);
  }
  const emptied = lumas(read({ ...frame, markers: [] }));
  const backOf = (kind: 'rider' | 'bot' | 'ghost'): number[] =>
    rgbOf(read({ ...frame, markers: [{ ...marker, kind }] }));
  const backs = { rider: backOf('rider'), bot: backOf('bot'), ghost: backOf('ghost') };
  // #623: the same frame in the chosen colour, then — the control — told the
  // house kit again, through the product's own `setRiderKit`.
  let chosen: number[];
  try {
    view.setRiderKit(KIT_PROBE_CHOICE);
    chosen = rgbOf(read(frame));
  } finally {
    view.setRiderKit('house');
  }
  const house = rgbOf(read(frame));
  return {
    pixels: product.length,
    variance: varianceOf(product),
    controlVariance: varianceOf(control),
    emptyMean: meanOf(emptied),
    mean: meanOf(product),
    backs,
    chosen: { colour: KIT_PROBE_CHOICE, back: chosen },
    house,
    dressedWithNoDrawing: NO_KIT.dressedWithNoDrawing,
  };
}

/**
 * #783: what a full room of other riders adds to a realistic frame, counted
 * at the draw calls with #616's counter — the rule on, and its control off.
 */
export interface RoomTriangles {
  readonly measured: boolean;
  /** The wooded frame, alone. */
  readonly without: number;
  /** The same frame with {@link remoteRiders} remote riders in it. */
  readonly with: number;
  /** The same, with the realistic world's rule for them off: every one drawn. */
  readonly withoutTheRule: number;
  readonly remoteRiders: number;
}

const NO_ROOM_TRIANGLES: RoomTriangles = {
  measured: false,
  without: 0,
  with: 0,
  withoutTheRule: 0,
  remoteRiders: 0,
};

/**
 * #3176: a lap race's bots near the rider in the realistic world, read off the
 * scene's own meshes — how many of the meshes drawn wear a material the
 * realistic world does not light. Its ambient lamp is off there (ADR 0026
 * D-9), so a `MeshLambertMaterial` there draws every face turned from the sun
 * black.
 */
export interface LapRaceLight {
  readonly measured: boolean;
  /** The bots in the race, every one a racer. */
  readonly racers: number;
  /** The visible meshes on a Lambert material with no race in the frame. */
  readonly unlitWithout: number;
  /** The same with the race's bots in it. */
  readonly unlitWith: number;
  /**
   * The visible meshes the race added over a race of only as many bots as wear
   * the realistic body: the stylised belt's, drawing the rest — the control.
   */
  readonly stylisedMeshes: number;
}

const NO_LAP_RACE_LIGHT: LapRaceLight = {
  measured: false,
  racers: 0,
  unlitWithout: 0,
  unlitWith: 0,
  stylisedMeshes: 0,
};

/**
 * How many pixels the realistic rider's wheels change, seen from beside them —
 * #4944. Every frame is the same but for how far the wheels have turned.
 */
export interface WheelTurnReading {
  /** Turned a quarter and half a spoke's gap. */
  readonly turned: number;
  /** Not turned: the control. */
  readonly held: number;
  /** Turned the whole way round, which puts every spoke back. */
  readonly wholeTurn: number;
  /** {@link turned}, with the bars turned the same in both frames. */
  readonly steeredTurned: number;
}

/** What the `?realistic` run measures — ADR 0026. @see realisticProbe */
export interface RealisticMeasurement {
  readonly measured: boolean;
  /** #783: a room's riders in the realistic world. @see RoomTriangles */
  readonly room: RoomTriangles;
  /** #3176: a lap race's bots in the realistic world, lit. @see LapRaceLight */
  readonly lapRaceLight: LapRaceLight;
  /** #622: the air, read and predicted. @see airProbe */
  readonly air: AirMeasurement;
  /** #628: the worn road's wheel track against its lane, worn and not. @see roadWearProbe */
  readonly roadWear: RoadWearMeasurement;
  /** #627: a steep bank against level grass, blended and not. @see groundBlendProbe */
  readonly groundBlend: GroundBlendMeasurement;
  /** #1523: the road's and the ground's programs, each lever off and none. @see surfaceProgramProbe */
  readonly surfacePrograms: SurfaceProgramMeasurement;
  /** #1523: the bounded surfaces against the unbounded, read back. @see surfaceBoundsProbe */
  readonly surfaceBounds: SurfaceBoundsMeasurement;
  /** #4639: the road's hue, the tarmac's tone and the grass, read off the buffer. @see surfaceLookProbe */
  readonly surfaceLook: SurfaceLookMeasurement;
  /** #4682: the shade worked out on the device, read off the buffer. @see shadeProbe */
  readonly shade: ShadeMeasurement;
  /** #4723: each distance fade of the road and the ground, read at known distances. @see distanceFadeProbe */
  readonly distanceFades: DistanceFadeMeasurement;
  /** #1523: the wooded frame with the firs' depth pre-pass and without, read back. @see firPrepassProbe */
  readonly firPrepass: FirPrepassMeasurement;
  /** #1534: the vegetation drawn on a village's ground, cleared and not. @see settlementClearingProbe */
  readonly settlementClearing: SettlementClearingMeasurement;
  /** #679: a finish gantry's banner, read, and what the gantries cost. @see gantryProbe */
  readonly gantry: GantryMeasurement;
  /** #966: the wordmark on the gate and a billboard, read back, realistic. @see logoProbe */
  readonly logos: LogoMeasurement;
  /** #629: a lake's near and grazing water, reflecting and held. @see waterReflectionProbe */
  readonly waterReflection: WaterReflectionMeasurement;
  /** #4638: each edge smoothing's realistic frame against the unsmoothed one. @see smoothingsAgainstPlain */
  readonly edgeSmoothing: readonly SmoothedFrame[];
  /**
   * #622: visible meshes that three fogs, in the realistic frame and in the
   * same frame drawn stylised — how many breathe the realistic air, and how
   * many are fogged and do not, apart from the two both worlds share (the
   * water, #629, and the riders' contact shadows).
   */
  readonly atmosphere: {
    readonly realisticTaught: number;
    readonly realisticUntaught: number;
    readonly realisticShared: number;
    readonly stylisedTaught: number;
    readonly stylisedFogged: number;
  };
  /** #618: what the textures were handed to the GPU as, and the RGBA8 control. @see textureProbe */
  readonly textures: TextureMeasurement;
  /**
   * #4709: a street's furniture and a parked car coming into view, on a view
   * drawn at once and on one prepared first. @see streetArrivalProbe
   * ⚠️ Measured by `?realistic&town` alone since #4736, as the town is.
   */
  readonly streetArrival: StreetArrivalMeasurement;
  /**
   * #618: milliseconds from asking for the world to the first realistic frame
   * finished on this machine's GPU — the load, a view, and the frame that
   * uploads what it draws. Published, never asserted: SwiftShader is not the
   * tablet, whose figure is validation 0002's.
   */
  readonly firstFrameMs: number;
  /** Which world a realistic rung drew BEFORE anything was loaded: D-7's fallback. */
  readonly fallbackWorld: string;
  /** What a load that could not reach its files reported, and what a rider is told. */
  readonly failedLoad: { readonly loaded: boolean; readonly offline: boolean };
  readonly failedNotice: string;
  /** The real load: whether it succeeded, and how long it took on this machine. */
  readonly loaded: boolean;
  readonly loadMs: number;
  /** Which world a realistic rung drew once the world was loaded. */
  readonly drawnWorld: string;
  /** Visible meshes by material class, and how many of the physically based ones this file constructed. */
  readonly visibleStandard: number;
  readonly visibleStandardConstructed: number;
  readonly visiblePhysical: number;
  readonly visibleImpostors: number;
  readonly visibleImpostorsConstructed: number;
  /** Textures three created for the first realistic frame. */
  readonly texturesCreated: number;
  /** Draw calls for a realistic frame, and for the same frame with the road emptied. */
  readonly drawCalls: number;
  readonly drawCallsWithoutRoad: number;
  /** Mean relative luminance of the road 20 m ahead, on the steepest climb and descent, and on the level. */
  readonly climbLuminance: number;
  readonly descentLuminance: number;
  /** #628: the climb and the descent with the road's wear off — published, for the margin the wear spent. */
  readonly unwornClimbLuminance: number;
  readonly unwornDescentLuminance: number;
  readonly levelClimbLuminance: number;
  readonly levelDescentLuminance: number;
  /** Pixels that changed when the rider's cranks turned, and when the cadence went and they were held. */
  readonly crankTurnPixels: number;
  readonly crankHeldPixels: number;
  /** What the rider's wheels change on the screen, seen from beside them — #4944. @see WheelTurnReading */
  readonly wheelTurn: WheelTurnReading;
  /**
   * How far the realistic rider's shoulders moved ACROSS the bicycle between
   * two frames half a pedal stroke apart, in metres — #625: pedalling, and
   * the control with no cadence, which must not move them.
   */
  readonly shoulderRock: number;
  readonly shoulderRockControl: number;
  /** #2596: a bot held between the camera and the rider, in the realistic world. @see riderFadeProbe */
  readonly riderFade: RiderFadeReading;
  /** #2596: the draw calls of the rider alone, and with that bot faded out and whole. */
  readonly riderFadeCalls: {
    readonly alone: number;
    readonly faded: number;
    readonly whole: number;
  };
  /**
   * The realistic rider's shadow read off the drawing buffer from straight
   * above, the rider left out so it cannot hide it — #626. `fill` is how much
   * of its own bounding rectangle, along and across the bicycle, the shadow
   * covers; `agreement` how much of the shadow drawn and of
   * `rider-silhouette.ts` §`silhouetteCoverage`'s shadow is the same ground
   * (the two covered sets' intersection over their union). The control is the
   * round blob #626 replaced, drawn under the same sun.
   */
  readonly riderShadow: ShadowShape;
  readonly riderShadowControl: ShadowShape;
  /**
   * The silhouette drawn full black — `oylDarkness` 1 — through the same
   * shader and read the same way: the control for `riderShadow.darkening`,
   * which must be refused where the shipped shadow is kept (#872's review).
   */
  readonly riderShadowBlack: ShadowShape;
  /**
   * #4644: the contact at the tyres alone, the sun's shadow drawn at a darkness
   * of nought: how much of the ENCODED road it takes away where the bicycle
   * stands, over how many points, and the most any channel moved where
   * `rider-light.ts` §`contactOcclusion` is nought.
   */
  readonly tyreContact: TyreContact;
  /** How far the realistic frame differs from the stylised one across the whole picture, as a share. */
  readonly worldChangedShare: number;
  /**
   * #619 lever 1: the wooded frame's opaque-pass draws, in the order three made
   * them — `cut` draws are alpha-tested leaves and billboards, `opaque` the
   * rest, and `cutBeforeOpaque` how many cut draws came before the LAST opaque
   * one. The product's order is the first; `…Control` is the order three
   * chose unasked (`foliageOrderedOf(view, false)`), which must interleave.
   */
  readonly foliageOrder: FoliageOrder;
  readonly foliageOrderControl: FoliageOrder;
  /** #619 lever 1: pixels that differ between the two orders' frames. Zero: the order is a cost, not a picture. */
  readonly foliageOrderChangedPixels: number;
  /**
   * #4750: the wooded frame's backdrop draws among the rest, as the product
   * draws them (the sky after the world, the hills after the sky), and
   * `…Control`, the sky as three's own background (`skyDrawnLastOf(view,
   * false)`), whose hills are the frame's first draw.
   */
  readonly skyOrder: BackdropOrder;
  readonly skyOrderControl: BackdropOrder;
  /** #4750: pixels that differ between the two orders' frames. Zero: three's own sky, drawn later. */
  readonly skyOrderChangedPixels: number;
  /**
   * #619 lever 2: the share of the wooded frame that changes when a rung's
   * texture bias is taken to 0 — at the realistic floor,
   * which carries one, and at the top rung, the
   * control, which must carry none.
   */
  readonly textureBiasReducedShare: number;
  readonly textureBiasTopShare: number;
  /**
   * #478: the scenery items the realistic world drew for the same frame at the
   * top rung, and at a rung whose budget is `sceneryProbeBudget` — the line in
   * `setQuality` that hands both belts the rung's budget, which jsdom cannot
   * reach because it has no view without a GL context.
   */
  readonly sceneryProbeBudget: number;
  readonly sceneryDrawnTop: number;
  readonly sceneryDrawnBudgeted: number;
  /**
   * #4774: the walls, hedges and fences each world drew sheared along the
   * ground on a frame of a made-up hill (`route-fixtures-testing.ts`
   * §`hillRoute`, at 1 250 m, where the fields' ground falls as steeply as
   * 29 %), and how many pieces that frame holds on a slope at all — the line
   * in `render` that hands each world's belts the frame's slopes, which jsdom
   * cannot reach because it has no view without a GL context.
   */
  readonly slopedOnTheHill: number;
  readonly slopedDrawnRealistic: number;
  /** After stepping down to the stylised ladder: which world, and how many physically based meshes remain visible. */
  readonly afterStepDownWorld: string;
  /** #629: whether the water still reflected the environment map after the step down — it must not. */
  readonly waterReflectsAfterStepDown: boolean;
  readonly afterStepDownStandard: number;
  /**
   * #501's review: whether the bridges wore the photographed stone on the
   * realistic rung, and — the control — whether they still did after the step
   * down. @see bridgesWearStoneOf
   */
  readonly bridgesWearStone: boolean;
  readonly bridgesWearStoneAfterStepDown: boolean;
  /** SwiftShader milliseconds a frame — published, never asserted. */
  readonly realisticFrameMs: number;
  readonly stylisedFrameMs: number;
  /**
   * #475: the sky colour the water reflected in the last realistic frame and
   * in the last stylised one, linear RGB — the realistic sky's hue at the
   * stylised sky's brightness. @see waterSkyOf
   */
  readonly waterSkyRealistic: readonly number[];
  readonly waterSkyStylised: readonly number[];
  /**
   * #500: the mean sRGB of a small square at a house's front ground-floor
   * window, facing the camera, read back off the drawing buffer — and the
   * same square on a view built with no openings, which must read the wall
   * — and a square of that same wall beside the window, for scale.
   */
  readonly windowGlass: readonly number[];
  readonly windowControl: readonly number[];
  readonly windowWall: readonly number[];
  /** #1535: a village's pavement in ambientCG's paving. @see pavementProbe */
  readonly pavement: PavementMeasurement;
  /** #1551: the pavement on the side a sidewalk is mapped on. @see mappedPavementProbe */
  readonly mappedPavement: MappedPavementMeasurement;
  /** #1541: the people on the village's pavements and the mapped sidewalks. @see peopleProbe */
  readonly people: PeopleMeasurement;
  /** #2722: the scenery cyclists on a winding road. @see sceneryCyclistsProbe */
  readonly sceneryCyclists: SceneryCyclistsMeasurement;
  /** #1547: the drawn ground under a mapped block's centre footprint. @see levellingProbe */
  readonly levelling: LevellingMeasurement;
  /** #1549: a town from map data, drawn merged, and nothing in the wood. @see mappedTownProbe */
  readonly mappedTown: MappedTownMeasurement;
  /** #1581: a mapped house's window, with its facade and without. @see mappedFacadeProbe */
  readonly mappedFacade: MappedFacadeMeasurement;
  /** #1659: a mapped casement's jamb from the side, with its reveal and without. @see windowRevealProbe */
  readonly windowReveal: WindowRevealMeasurement;
  /** #1662: two neighbouring rooms behind mapped glass, with the rooms and without. @see windowRoomsProbe */
  readonly windowRooms: WindowRoomsMeasurement;
  /** #1658: a sunlit mapped wall under its eaves, with the overhang's shadow and without. @see overhangShadowProbe */
  readonly overhangShadow: OverhangShadowMeasurement;
  /** #1679: a sunlit mapped wall under a cornice, with the cornice's shadow and without. @see overhangPairProbes */
  readonly corniceShadow: OverhangPairMeasurement;
  /** #1679: a sunlit shop front under an awning, with the awning's shadow and without. @see overhangPairProbes */
  readonly awningShadow: OverhangPairMeasurement;
  /** #1661: a mapped render wall's foot and above it, weathered and not. @see weatheringProbe */
  readonly weathering: WeatheringMeasurement;
  /** #1663: a mapped brick wall over a window's head, in its lintel and over it, trimmed and not. @see facadeTrimProbe */
  readonly facadeTrim: FacadeTrimMeasurement;
  /** #1586: a mapped town's edge, with fields beyond filling the structure cap. @see townEdgeProbe */
  readonly townEdge: TownEdgeMeasurement;
  /** #1550: procedural lots in a mapped town with no footprints. @see lotsProbe */
  readonly lots: LotsMeasurement;
  /** #1665: a lot wall's grime and two lot panes' rooms, with the realism and without. @see lotRealismProbe */
  readonly lotRealism: LotRealismMeasurement;
  /** #621: two trees and two houses of one shape, tinted and not. @see tintProbe */
  readonly tint: TintMeasurement;
  /** #620: the ground under a tree's blob and 5 m from it, with and without the blobs. @see groundBlobProbe */
  readonly grounding: GroundBlobMeasurement;
  /** #4728: the snow beside the rider, read back, against the grass there. @see nearSnowProbe */
  readonly nearSnow: NearSnowMeasurement;
  /** #4759: half-covered ground beside the road, read back place by place. @see partSnowProbe */
  readonly partSnow: PartSnowMeasurement;
  /** #624: the front tyre's tread, read back, with and without its normal map. @see treadProbe */
  readonly tread: TreadMeasurement;
  /** #623: the rider's back, read back, with the kit and in its mean colour. @see kitProbe */
  readonly kit: KitMeasurement;
  /**
   * #544: the distant hills against the sky, read off the drawing buffer — as
   * the product draws them, and (the control) with the view's horizon put back
   * to the stylised world's pale one, which is the band the owner saw.
   * @see horizonReadings
   */
  readonly horizon: readonly HorizonReading[];
  readonly horizonControl: readonly HorizonReading[];
  /** The fog's colour and the ring's foot, linear, as drawn and in the control. @see horizonColoursOf */
  readonly horizonColours: {
    readonly fog: readonly number[];
    readonly foot: readonly number[];
  };
  readonly horizonColoursControl: {
    readonly fog: readonly number[];
    readonly foot: readonly number[];
  };
  /**
   * What the control's fog and foot must be: the last control frame's own
   * `world.horizonColour` — the stylised world's pale horizon — in linear
   * light, so the gate pins that the control really is today's band.
   */
  readonly horizonControlExpected: readonly number[];
}

/**
 * The trees' levels of detail — #617, measured by a load of their own since
 * #644 (`?realistic&trees`), because inside the `?realistic` load they were
 * more than half of it and took it past its budget. @see treeLevelRun
 */
export interface TreeLevelMeasurement {
  /** Whether the load measured anything at all. */
  readonly measured: boolean;
  /**
   * The world the product's view drew the wooded frame in — which must be the
   * realistic one, or every count below is the stylised world's, where a tree
   * has no middle level to hand over to. #644: the `?realistic` load asserts
   * its own world; a load of their own has to assert this one's.
   */
  readonly drawnWorld: string;
  /**
   * #617: the triangles one frame of the wooded view submits at the WebGL draw
   * calls (`realistic/draws.ts` §`trianglesInDraw`), as the product draws its
   * trees and — the control — with the hard swap and no middle level
   * (`realistic-budget.ts` §`HARD_SWAP_TREE_LEVELS`), on the same view.
   */
  readonly trianglesSubmitted: number;
  readonly trianglesHardSwap: number;
  /**
   * #639: the draw calls the same frame of the wooded view makes, counted at
   * the same entry points (#616's counter), as the product draws its trees.
   */
  readonly drawCallsSubmitted: number;
  /**
   * #639's control: the same frame from a world loaded with each tree's parts
   * kept one per material, as every load was before #639
   * (`three-renderer.ts` §`setRealisticMaterialsMerged`) — its draw calls and
   * triangles, and how many of the frame's pixels differ from the product's,
   * of how many compared.
   */
  readonly drawCallsUnmerged: number;
  readonly trianglesUnmerged: number;
  readonly unmergedPixelsChanged: number;
  readonly pixelsCompared: number;
  /** How many scenery items the wooded view drew, so a view with no trees is not a saving. */
  readonly woodedScenery: number;
  /** @see TreeHandOver */
  readonly handOver: TreeHandOver;
  readonly handOverControl: TreeHandOver;
  /**
   * #617's review: the pixels the hand-over's seven off-screen trees cover on
   * their own — which must be none, or the watched tree's covered area is
   * not the watched tree's.
   */
  readonly handOverOffScreenCovered: number;
  /**
   * #617's review: the triangles ONE tree 12 m ahead adds to a frame in which
   * two more stand behind the camera — as the product ranks them (the camera
   * sees only this one, so it is the full mesh), and as the ranking before
   * the review did (the two behind take the full slot and the band, so it is
   * the middle level).
   */
  readonly nearestVisibleTriangles: number;
  readonly nearestVisibleTrianglesControl: number;
  /**
   * #630: the far band lit by the world's sun, and a tree in the breeze — on
   * this load, not `?realistic`, where #870's first CI run found it the
   * heaviest of R2's probes. @see foliageProbe
   */
  readonly foliage: FoliageMeasurement;
  /** #545: a tree near the camera, faded and the controls. @see nearFadeProbe */
  readonly nearFade: NearFadeMeasurement;
}

/**
 * A tree brought toward the camera's eye, as the product draws it and as its
 * two controls do — #545, the owner's ruling of 2026-11-02. @see nearFadeProbe
 */
export interface NearFadeMeasurement {
  /** How far the tree's trunk stands from the eye in plan at each step, far to near, in metres. */
  readonly distances: readonly number[];
  /**
   * How much colour the tree moves at each step, against the frame without
   * it (`colourMoved`, summed over every pixel and channel): the product,
   * faded. ⚠️ Colour, not a count of pixels: the tree's ground blob fades with
   * it, and at 4.6 m from the eye its 7 % darkening still changes four
   * thousand pixels by a level or two — measured, a count reads that as a pop
   * the eye cannot see.
   */
  readonly colour: readonly number[];
  /** The same, the tree dropped whole at the middle of the fade — the pop the fade replaces. */
  readonly colourCut: readonly number[];
  /** The same, the tree drawn whole however near — as before the ruling. */
  readonly colourOff: readonly number[];
}

const NO_NEAR_FADE: NearFadeMeasurement = {
  distances: [],
  colour: [],
  colourCut: [],
  colourOff: [],
};

/**
 * One still tree across both its hand-overs, frame by frame — #617. The trees
 * it is ranked against walk out past it 0.1 m a frame, as a rider's 6 m/s at
 * 60 frames a second would close on it. @see treeLevelProbe
 */
export interface TreeHandOver {
  /** How far the other trees have walked out, in metres, in each frame. */
  readonly out: readonly number[];
  /** The pixels that differ from the same view with no tree at all. */
  readonly covered: readonly number[];
  /**
   * How far the picture's colour moved from the frame before, in 8-bit steps
   * summed over every channel of every pixel. @see colourMoved
   */
  readonly changed: readonly number[];
}

/**
 * One column of the distant hills, read back — #544. Relative luminances
 * (WCAG 2.2's formula) of the sky just above the ridge's crest, the ridge just
 * below it, and the lit ground beside the road, which is what a hill is made
 * of before distance hazes it.
 */
export interface HorizonReading {
  /** Which frame, and how far off the rider's heading the column looks, in degrees. */
  readonly frame: string;
  readonly offAxisDegrees: number;
  readonly sky: number;
  readonly ridge: number;
  readonly ground: number;
  /**
   * The darkest pixel between where the route's own relief puts the crest and
   * just above the crest as drawn — where, before #544, a rider standing above
   * the ridge saw the photograph's own field and treeline over the hills.
   */
  readonly darkestAboveRelief: number;
}

/**
 * The realistic road's wheel track against its lane's middle — #628. Mean
 * relative luminances, each over a 5 × 5 window at every one of
 * {@link WEAR_PROBE_AHEAD} metres up the road, on the left lane's two wheel
 * tracks (`road-wear.ts` §`WHEEL_TRACK_OFFSETS_METRES`) and at that lane's
 * middle, on a level road — with the wear on, and (the control) off.
 */
export interface RoadWearMeasurement {
  readonly measured: boolean;
  /** Route distance of the frame the probe chose: one with no patch in its span. */
  readonly distance: number;
  readonly track: number;
  readonly middle: number;
  readonly trackControl: number;
  readonly middleControl: number;
  /**
   * #879: the same two strips on the steepest climb and the steepest descent
   * the gradient probe reads — the two tints the cue is between — each with
   * the wear off, with only the wheel track's roughness and relief on
   * (`roadWearOf(view, 'surface')`: the specular term the colour clamp does
   * not reach), and with the whole wear on.
   */
  readonly slopes: readonly SlopeWearReading[];
}

/** One slope's wheel track against its lane — #879. @see RoadWearMeasurement.slopes */
export interface SlopeWearReading {
  readonly slope: 'climb' | 'descent';
  readonly off: { readonly track: number; readonly middle: number };
  readonly surface: { readonly track: number; readonly middle: number };
  readonly worn: { readonly track: number; readonly middle: number };
}

const NO_ROAD_WEAR: RoadWearMeasurement = {
  measured: false,
  distance: 0,
  track: 0,
  middle: 0,
  trackControl: 0,
  middleControl: 0,
  slopes: [],
};

/** How far up the road the wheel track is read, in metres: past the rider's back (`NEAR_ROAD_PROBE`). */
const WEAR_PROBE_AHEAD: readonly number[] = [14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26];

/**
 * A level road on a bearing of {@link WEAR_PROBE_BEARING_DEGREES} — #628.
 *
 * ⚠️ **Not due north, measured.** The asphalt is mapped in world metres, so on
 * a road running along an axis a strip a fixed distance across it samples ONE
 * column of the photograph all the way up — and two such columns differed by
 * 7.7 % with the wear off, which is no control at all. On a slant the strip
 * crosses the tile's columns as it goes, and the photograph averages out.
 */
function slantedLevelRoute(
  grade = 0,
  bearingDegrees = WEAR_PROBE_BEARING_DEGREES,
): ReturnType<typeof northRoute> {
  const bearing = (bearingDegrees * Math.PI) / 180;
  const metresPerDegree = 111_320;
  const points: RoutePoint[] = [];
  for (let along = 0; along <= 2_000; along += 10) {
    const north = along * Math.cos(bearing);
    const east = along * Math.sin(bearing);
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + north / metresPerDegree),
        degreesLongitude(-0.12 + east / (metresPerDegree * Math.cos((51.5 * Math.PI) / 180))),
      ),
      elevation: altitudeMetres(10 + Math.max(0, -grade) * 2_000 + along * grade),
    });
  }
  return routeProfile(points, { loop: false });
}

/** The bearing of {@link slantedLevelRoute}, in degrees: **37**, an axis-free angle. */
const WEAR_PROBE_BEARING_DEGREES = 37;

/** The left lane's middle, across the road — the lane the rider is not in (`NEAR_ROAD_PROBE`). */
const LEFT_LANE_MIDDLE_METRES = -1.75;

/**
 * @see RoadWearMeasurement
 *
 * ⚠️ **On a stretch with no patch**: a patch's tone is a wear term too, and
 * one lying on half of the probe would read as a wheel track's difference or
 * hide one. The frame is chosen by the patches' own rule
 * (`road-wear.ts` §`patchInCell`), not by looking.
 */
function roadWearProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  riding: (profile: ReturnType<typeof northRoute>, distance: number) => SceneFrame,
  route: ReturnType<typeof northRoute>,
  slopeRoutes: readonly {
    readonly slope: SlopeWearReading['slope'];
    readonly route: ReturnType<typeof northRoute>;
  }[],
): RoadWearMeasurement {
  // The left lane's INNER track. ⚠️ Not the outer one, measured: at 2.55 m
  // out it is 0.8 m from the edge line, and at this camera a 5 × 5 window 26 m
  // up the road reaches the paint — the lane read flat to 0.1 % from 0.7 m to
  // 2.1 m out with the wear off, and 6 % brighter at 2.5 m.
  const tracks = WHEEL_TRACK_OFFSETS_METRES.filter((offset) => offset < 0 && offset > -2);
  const clear = (distance: number): boolean => {
    const from = distance + Math.min(...WEAR_PROBE_AHEAD) - 6;
    const to = distance + Math.max(...WEAR_PROBE_AHEAD) + 6;
    for (
      let cell = Math.floor(from / PATCH_CELL_METRES) - 1;
      cell <= Math.floor(to / PATCH_CELL_METRES) + 1;
      cell += 1
    ) {
      const patch = patchInCell(cell);
      if (
        patch !== undefined &&
        patch.distance + patch.length > from &&
        patch.distance - patch.length < to
      ) {
        return false;
      }
    }
    return true;
  };
  let distance = 400;
  while (!clear(distance) && distance < 1_200) distance += 5;
  let frame: SceneFrame = { ...riding(route, distance), markers: [], scatter: [] };
  const read = (across: readonly number[]): number => {
    let total = 0;
    for (const ahead of WEAR_PROBE_AHEAD) {
      for (const each of across) {
        total += meanLuminanceAround(gl, pixelFor(frame, canvas, onTheRoad(frame, ahead, each)), 2);
      }
    }
    return total / (WEAR_PROBE_AHEAD.length * across.length);
  };
  view.render(frame);
  view.render(frame);
  const worn = { track: read(tracks), middle: read([LEFT_LANE_MIDDLE_METRES]) };
  roadWearOf(view, false);
  view.render(frame);
  view.render(frame);
  const control = { track: read(tracks), middle: read([LEFT_LANE_MIDDLE_METRES]) };
  // #879: on the climb and the descent — off, the surface terms alone, and
  // the whole wear.
  const slopes = slopeRoutes.map(({ slope, route: onSlope }): SlopeWearReading => {
    frame = { ...riding(onSlope, distance), markers: [], scatter: [] };
    const readAs = (mode: boolean | 'surface'): { track: number; middle: number } => {
      roadWearOf(view, mode);
      view.render(frame);
      view.render(frame);
      return { track: read(tracks), middle: read([LEFT_LANE_MIDDLE_METRES]) };
    };
    const off = readAs(false);
    const surface = readAs('surface');
    const worn = readAs(true);
    return { slope, off, surface, worn };
  });
  return {
    measured: true,
    distance,
    track: worn.track,
    middle: worn.middle,
    trackControl: control.track,
    middleControl: control.middle,
    slopes,
  };
}

/**
 * A lake's water near the camera and at a grazing angle further off — #629.
 * Mean relative luminances (linear) over the bottom and the top
 * {@link WATER_BAND_ROWS} rows of the lake's pixels (where drawing the water
 * changed the frame), in four renders of one frame: as the product draws it;
 * with Fresnel held at 0 — the water's own body, no sky; held at
 * {@link FRESNEL_REFERENCE} — the reference; and held at
 * {@link FRESNEL_CONTROL} — the control.
 *
 * ⚠️ **Why a reference, measured.** The first version divided each band by the
 * body alone and read the grazing water LESS reflective than the near (1.31
 * against 1.59): the far band is mostly fog, which pulls any ratio to 1. The
 * fog mixes in linear light AFTER the Fresnel mix, so `(L − L₀) = (1 − f)·F·(S
 * − B)` for a band's fog share `f`, sky `S` and body `B`, and dividing by the
 * same difference at a KNOWN F cancels the fog, the sky and the body:
 * `F = F_ref · (L − L₀) / (L_ref − L₀)`. The control is the same arithmetic on
 * a frame drawn at another constant F, which must read that constant in both
 * bands.
 */
export interface WaterReflectionMeasurement {
  readonly measured: boolean;
  /** Whether the view's water reflected the environment map. */
  readonly reflects: boolean;
  /** How many of the frame's pixels were water, and in how many rows. */
  readonly pixels: number;
  readonly rows: number;
  /** Each band: as drawn, the body (F = 0), the reference and the control. */
  readonly near: WaterBand;
  readonly far: WaterBand;
}

/** One band's four read-backs. @see WaterReflectionMeasurement */
export interface WaterBand {
  readonly drawn: number;
  readonly body: number;
  readonly reference: number;
  readonly control: number;
}

const NO_BAND: WaterBand = { drawn: 0, body: 0, reference: 0, control: 0 };

const NO_WATER_REFLECTION: WaterReflectionMeasurement = {
  measured: false,
  reflects: false,
  pixels: 0,
  rows: 0,
  near: NO_BAND,
  far: NO_BAND,
};

/** How much higher than the chase camera #629's probe looks at the lake from, in metres. */
const LAKE_PROBE_RISE_METRES = 10;

/** Where on `lakeValleyRoute` the camera stands: inside its lake's stretch, which runs from about 1 329 m to 1 668 m. */
const LAKE_PROBE_DISTANCE = 1_360;

/** @see WaterReflectionMeasurement */
function waterReflectionProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  riding: (profile: ReturnType<typeof northRoute>, distance: number) => SceneFrame,
): WaterReflectionMeasurement {
  const base = riding(lakeValleyRoute(), LAKE_PROBE_DISTANCE);
  // ⚠️ **Turned to face the lake, and raised**, measured: looking up the
  // road, the lake (16 m to 110 m off it, `waterways.ts` §`LAKE_NEAR_METRES`)
  // enters the frame only far ahead, so all 29 rows of it were grazing — a
  // Fresnel term of 0.71 in the nearest band and 0.79 in the farthest — and
  // faced square on from the chase camera's height the bank hid all but 24
  // rows. From {@link LAKE_PROBE_RISE_METRES} higher the near shore is about
  // 30° below the eye and the far shore about 6°. The side the lake lies on
  // is read off the lake's own vertices.
  const facing = (side: number): SceneFrame => ({
    ...base,
    markers: [],
    scatter: [],
    camera: {
      ...base.camera,
      headingX: side,
      headingZ: 0,
      eyeRoadY: base.camera.eyeRoadY + LAKE_PROBE_RISE_METRES,
    },
  });
  // Which side the lake is on, read off its own vertices rather than by
  // drawing both ways: `x` is west, so a lake west of the camera is `+x`.
  const surface = base.water.surface.vertices;
  let across = 0;
  for (let at = 0; at < surface.length; at += 3) across += (surface[at] ?? 0) - base.camera.x;
  const frame = facing(across >= 0 ? 1 : -1);
  const dry: SceneFrame = {
    ...frame,
    water: {
      ...frame.water,
      surface: { ...frame.water.surface, indices: new Uint32Array(0) },
      bridges: [],
    },
  };
  const whole = (scene: SceneFrame): Uint8Array => {
    view.render(scene);
    view.render(scene);
    return readRegion(gl, 0, 0, canvas.width, canvas.height);
  };
  const withoutWater = whole(dry);
  const product = whole(frame);
  const reflects = waterReflectsOf(view);
  waterFresnelOf(view, 0);
  const body = whole(frame);
  waterFresnelOf(view, FRESNEL_REFERENCE);
  const reference = whole(frame);
  waterFresnelOf(view, FRESNEL_CONTROL);
  const control = whole(frame);
  waterFresnelOf(view, undefined);
  const width = canvas.width;
  // Water is where drawing it changed the pixel. Rows are bottom-up, as
  // `readPixels` returns them: row 0 is the bottom of the frame, the nearest.
  const rowsWithWater: number[] = [];
  let pixels = 0;
  const isWater = (at: number): boolean =>
    Math.abs((product[at] ?? 0) - (withoutWater[at] ?? 0)) +
      Math.abs((product[at + 1] ?? 0) - (withoutWater[at + 1] ?? 0)) +
      Math.abs((product[at + 2] ?? 0) - (withoutWater[at + 2] ?? 0)) >
    6;
  // Only a pixel whose four neighbours are water too: a shore pixel is part
  // bank, and the bank does not answer Fresnel.
  const inside = (row: number, column: number): boolean =>
    row > 0 &&
    column > 0 &&
    row + 1 < canvas.height &&
    column + 1 < width &&
    isWater((row * width + column) * 4) &&
    isWater(((row - 1) * width + column) * 4) &&
    isWater(((row + 1) * width + column) * 4) &&
    isWater((row * width + column - 1) * 4) &&
    isWater((row * width + column + 1) * 4);
  for (let row = 0; row < canvas.height; row += 1) {
    let any = false;
    for (let column = 0; column < width; column += 1) {
      if (isWater((row * width + column) * 4)) {
        any = true;
        pixels += 1;
      }
    }
    if (any) rowsWithWater.push(row);
  }
  const rowsInside = rowsWithWater.filter((row) => {
    for (let column = 1; column + 1 < width; column += 1) if (inside(row, column)) return true;
    return false;
  });
  const band = (rows: readonly number[], pixelsOf: Uint8Array): number => {
    let total = 0;
    let count = 0;
    for (const row of rows) {
      for (let column = 0; column < width; column += 1) {
        const at = (row * width + column) * 4;
        if (!inside(row, column)) continue;
        total += relativeLuminanceOf(
          pixelsOf[at] ?? 0,
          pixelsOf[at + 1] ?? 0,
          pixelsOf[at + 2] ?? 0,
        );
        count += 1;
      }
    }
    return count === 0 ? 0 : total / count;
  };
  const nearRows = rowsInside.slice(0, WATER_BAND_ROWS);
  const farRows = rowsInside.slice(-WATER_BAND_ROWS);
  const bandOf = (rows: readonly number[]): WaterBand => ({
    drawn: band(rows, product),
    body: band(rows, body),
    reference: band(rows, reference),
    control: band(rows, control),
  });
  return {
    measured: true,
    reflects,
    pixels,
    rows: rowsWithWater.length,
    near: bandOf(nearRows),
    far: bandOf(farRows),
  };
}

/**
 * A steep bank against level grass beside it, on #458's hill — #627. Each is a
 * {@link BLEND_WINDOW}-pixel square, and what is read in it is the texture's
 * own contrast: the variance of each pixel's relative luminance over the
 * square's mean, which the light on a bank (a scale on the whole square)
 * leaves alone.
 *
 * The squares are FOUND, not aimed: the bank is where taking the rock blend
 * off changes the picture, and the level grass is ground that neither the
 * rock nor the verge changes. Several level squares are read, whose range is
 * the grass-to-grass spread the control is held to.
 */
export interface GroundBlendMeasurement {
  readonly measured: boolean;
  /** Pixels the rock blend changed, and how many candidate squares lay wholly inside them. */
  readonly rockPixels: number;
  readonly bankSquares: number;
  /**
   * The contrast of the bank, and of up to {@link SQUARES_READ} level squares,
   * as drawn. The bank's is the median of EVERY square of rock, 7 600 of them:
   * one square is a hand's breadth of a photograph, and says where the
   * photograph lies there (#4740 moved it) and not that it is rock. Eight of
   * them, as were read until #4976, still did: a clear day's new sky moved the
   * rock's edge by three pixels, eight others were picked, and their mean went
   * from 0.120 to 0.054 on a bank that looked the same.
   */
  readonly bank: number;
  readonly levels: readonly number[];
  /** The same squares with the rock blend off: the control. */
  readonly bankControl: number;
  readonly levelsControl: readonly number[];
  /**
   * #1274 — the same frame with the crag off, so the bank's rock is the
   * scree's photograph as it was before: the bank's contrast so drawn,
   * and how many of the rock's pixels the crag changed. And the control: how
   * many pixels of the WHOLE frame the crag's switch moves, by so much as a
   * bit, when the slope's rock is off — which must be none, because the crag
   * is that rock's share and nothing of its own.
   */
  readonly bankScree: number;
  readonly cragPixels: number;
  readonly cragWithoutRock: number;
}

const NO_GROUND_BLEND: GroundBlendMeasurement = {
  measured: false,
  rockPixels: 0,
  bankSquares: 0,
  bank: 0,
  levels: [],
  bankControl: 0,
  levelsControl: [],
  bankScree: 0,
  cragPixels: 0,
  cragWithoutRock: 0,
};

/** The uniforms of the road's and the ground's programs, as linked. @see realisticSurfaceUniformsOf */
export interface SurfaceUniforms {
  readonly road: readonly string[];
  readonly ground: readonly string[];
}

/**
 * #1523 — the owner's `-ground-blend` and `-road-wear` levers, read off the
 * programs the GPU linked: as the product builds them (the control), with the
 * ground's blend out, and with the road's wear out — each on the same frame.
 */
export interface SurfaceProgramMeasurement {
  readonly measured: boolean;
  readonly drawn: SurfaceUniforms;
  readonly groundBlendOff: SurfaceUniforms;
  readonly roadWearOff: SurfaceUniforms;
}

const NO_SURFACES: SurfaceUniforms = { road: [], ground: [] };

const NO_SURFACE_PROGRAMS: SurfaceProgramMeasurement = {
  measured: false,
  drawn: NO_SURFACES,
  groundBlendOff: NO_SURFACES,
  roadWearOff: NO_SURFACES,
};

/** The realistic surfaces as the product builds them: every shader, bounded. */
const SURFACES_DRAWN: RealisticSurfaces = {
  groundBlend: true,
  roadWear: true,
  bounded: true,
  tarmacHue: true,
  variation: true,
  shade: true,
};

/** @see SurfaceProgramMeasurement */
function surfaceProgramProbe(view: GameView, frame: SceneFrame): SurfaceProgramMeasurement {
  const read = (groundBlend: boolean, roadWear: boolean): SurfaceUniforms => {
    realisticSurfacesOf(view, { ...SURFACES_DRAWN, groundBlend, roadWear });
    view.render(frame);
    return realisticSurfaceUniformsOf(view) ?? NO_SURFACES;
  };
  const drawn = read(true, true);
  const groundBlendOff = read(false, true);
  const roadWearOff = read(true, false);
  // Back as the product builds them, for every probe after this one.
  read(true, true);
  return { measured: true, drawn, groundBlendOff, roadWearOff };
}

/**
 * #1523 — one frame drawn four ways, each read back whole: as the product
 * draws it (bounded), as it was drawn before the bounds (the reference), and
 * the two controls, with `-road-wear` and with `-ground-blend`.
 */
export interface SurfaceBoundsFrame {
  /** Whether the frame could be built at all. */
  readonly drawn: boolean;
  /** The largest difference in any channel of any pixel, bounded against the reference. */
  readonly largest: number;
  /** How many pixels differ from the reference in any channel at all, bounded. */
  readonly differing: number;
  /** How many pixels each control moves past {@link SURFACE_CONTROL_STEP} from the reference. */
  readonly wearOff: number;
  readonly blendOff: number;
  /** How many pixels the frame has. */
  readonly pixels: number;
}

/**
 * #1523's two frames: the slanted level road with a patch lying
 * {@link BOUNDS_PATCH_AHEAD} up it (the wear's loop, and the verge beside
 * it), and #458's steep bank (the crag and the scree).
 */
export interface SurfaceBoundsMeasurement {
  readonly measured: boolean;
  /** How far along the road frame stands, and the patch it was chosen for. */
  readonly distance: number;
  readonly patchAhead: number;
  readonly road: SurfaceBoundsFrame;
  readonly bank: SurfaceBoundsFrame;
}

/**
 * The summed channel change that counts a pixel as moved by a control: more
 * than **3**, {@link groundBlendProbe}'s own step.
 */
const SURFACE_CONTROL_STEP = 3;

/**
 * How far up the road #1523's patch lies, in metres: between these two — near
 * enough to cover rows of the frame. ⚠️ Measured: one 21 m up moved 8 pixels
 * by one step when the bounds dropped it.
 */
const BOUNDS_PATCH_AHEAD: readonly [number, number] = [8, 14];

/**
 * The least tone #1523's patch may have, as a share: **0.025** of the
 * ±0.04 a patch can be, so dropping it moves the pixels it covers.
 */
const BOUNDS_PATCH_TONE = 0.025;

const NO_BOUNDS_FRAME: SurfaceBoundsFrame = {
  drawn: false,
  largest: 0,
  differing: 0,
  wearOff: 0,
  blendOff: 0,
  pixels: 0,
};

const NO_SURFACE_BOUNDS: SurfaceBoundsMeasurement = {
  measured: false,
  distance: 0,
  patchAhead: 0,
  road: NO_BOUNDS_FRAME,
  bank: NO_BOUNDS_FRAME,
};

/** @see SurfaceBoundsMeasurement */
function surfaceBoundsProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  riding: (profile: ReturnType<typeof northRoute>, distance: number) => SceneFrame,
): SurfaceBoundsMeasurement {
  const whole = (frame: SceneFrame, surfaces: RealisticSurfaces): Uint8Array => {
    realisticSurfacesOf(view, surfaces);
    view.render(frame);
    view.render(frame);
    return readRegion(gl, 0, 0, canvas.width, canvas.height);
  };
  const product = SURFACES_DRAWN;
  const read = (frame: SceneFrame | undefined): SurfaceBoundsFrame => {
    if (frame === undefined) return NO_BOUNDS_FRAME;
    const reference = whole(frame, { ...product, bounded: false });
    const wearOff = whole(frame, { ...product, roadWear: false });
    const blendOff = whole(frame, { ...product, groundBlend: false });
    // Last, so every probe after this one draws the product's surfaces.
    const bounded = whole(frame, product);
    let largest = 0;
    let differing = 0;
    let wearMoved = 0;
    let blendMoved = 0;
    const moved = (other: Uint8Array, at: number): boolean =>
      Math.abs((other[at] ?? 0) - (reference[at] ?? 0)) +
        Math.abs((other[at + 1] ?? 0) - (reference[at + 1] ?? 0)) +
        Math.abs((other[at + 2] ?? 0) - (reference[at + 2] ?? 0)) >
      SURFACE_CONTROL_STEP;
    for (let at = 0; at < reference.length; at += 4) {
      let here = 0;
      for (let channel = 0; channel < 3; channel += 1) {
        here = Math.max(
          here,
          Math.abs((bounded[at + channel] ?? 0) - (reference[at + channel] ?? 0)),
        );
      }
      largest = Math.max(largest, here);
      if (here > 0) differing += 1;
      if (moved(wearOff, at)) wearMoved += 1;
      if (moved(blendOff, at)) blendMoved += 1;
    }
    return {
      drawn: true,
      largest,
      differing,
      wearOff: wearMoved,
      blendOff: blendMoved,
      pixels: reference.length / 4,
    };
  };
  // The road: a patch BOUNDS_PATCH_AHEAD up it, found by the patches' own rule.
  const route = slantedLevelRoute();
  let distance = 400;
  let patchAhead = 0;
  for (; distance < 1_200; distance += 1) {
    const cell = Math.floor((distance + BOUNDS_PATCH_AHEAD[1]) / PATCH_CELL_METRES);
    const patch = patchInCell(cell);
    if (patch === undefined || Math.abs(patch.tone) < BOUNDS_PATCH_TONE) continue;
    const ahead = patch.distance - distance;
    if (ahead >= BOUNDS_PATCH_AHEAD[0] && ahead <= BOUNDS_PATCH_AHEAD[1]) {
      patchAhead = ahead;
      break;
    }
  }
  const road = read({ ...riding(route, distance), markers: [], scatter: [] });
  const bank = read(steepBankFrame(riding));
  return { measured: true, distance, patchAhead, road, bank };
}

/**
 * #4639 — one level road frame drawn three ways and read back whole: as the
 * product draws it, with the photograph's hue out (`tarmacHue: false`) and
 * with the surfaces' variation out (`variation: false`). Everything else in
 * the three frames is the same, so what differs between two of them is what
 * that part DREW, which a program's key and its uniforms cannot say.
 */
export interface SurfaceLookMeasurement {
  readonly measured: boolean;
  /**
   * The carriageway's albedo with the hue over without it, a channel each: the
   * light, the exposure and the grain are the same in both and cancel.
   */
  readonly hue: LinearColour;
  /** The same ratio by `tarmacColour`, from the level tint and {@link ASPHALT_MEAN}. */
  readonly huePredicted: LinearColour;
  /** Paint: how many samples were read, and the most any channel of any moved with the hue. */
  readonly paintSamples: number;
  readonly paintLargest: number;
  /** Of the carriageway's samples, the share the variation moved in any channel. */
  readonly tarmacToned: number;
  /**
   * What the variation does to the ground's blue over its red, as a share of
   * what it was, in the worn band and past it: earth is far less blue.
   */
  readonly wornBlue: number;
  readonly grassBlue: number;
  /** The most it moved any grass sample past the worn band, as a share of its luminance. */
  readonly grassLargest: number;
}

const NO_SURFACE_LOOK: SurfaceLookMeasurement = {
  measured: false,
  hue: [0, 0, 0],
  huePredicted: [0, 0, 0],
  paintSamples: 0,
  paintLargest: 0,
  tarmacToned: 0,
  wornBlue: 0,
  grassBlue: 0,
  grassLargest: 0,
};

/** How bright a drawn sample is for {@link surfaceLookProbe} to call it paint: tarmac reads about 0.08. */
const PAINT_LUMINANCE = 0.45;

/** The scene colour that the graded AgX draws as `drawn`, by a damped fixed point in log space. */
function beforeToneMapping(drawn: LinearColour): LinearColour {
  let scene: LinearColour = [0.1, 0.1, 0.1];
  for (let step = 0; step < 80; step += 1) {
    const at = agxToneMapped(scene, 1, true);
    scene = [0, 1, 2].map(
      (channel) =>
        (scene[channel] as number) *
        Math.sqrt(Math.max(1e-6, drawn[channel] as number) / Math.max(1e-6, at[channel] as number)),
    ) as unknown as LinearColour;
  }
  return scene;
}

/** @see SurfaceLookMeasurement */
function surfaceLookProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  riding: (profile: ReturnType<typeof northRoute>, distance: number) => SceneFrame,
): SurfaceLookMeasurement {
  const frame: SceneFrame = { ...riding(slantedLevelRoute(), 400), markers: [], scatter: [] };
  const whole = (surfaces: RealisticSurfaces): Uint8Array => {
    realisticSurfacesOf(view, surfaces);
    view.render(frame);
    view.render(frame);
    return readRegion(gl, 0, 0, canvas.width, canvas.height);
  };
  // The street's pavements lie over the band the grass is worn in.
  pavementsShownOf(view, false);
  const noHue = whole({ ...SURFACES_DRAWN, tarmacHue: false });
  const noVariation = whole({ ...SURFACES_DRAWN, variation: false });
  // Last, so every probe after this one draws the product's surfaces.
  const product = whole(SURFACES_DRAWN);
  pavementsShownOf(view, true);

  const byteAt = (ahead: number, across: number): number => {
    const { x, y } = pixelFor(frame, canvas, onTheRoad(frame, ahead, across));
    return (Math.floor(y) * canvas.width + Math.floor(x)) * 4;
  };
  const range = (from: number, to: number, step: number): number[] =>
    Array.from({ length: Math.round((to - from) / step) + 1 }, (_, index) => from + index * step);
  const samples = (aheads: readonly number[], acrosses: readonly number[]): number[] =>
    aheads.flatMap((ahead) => acrosses.map((across) => byteAt(ahead, across)));
  const channels = [0, 1, 2] as const;
  const colour = (pixels: Uint8Array, at: number): LinearColour =>
    channels.map((channel) =>
      srgbByteToLinear(pixels[at + channel] ?? 0),
    ) as unknown as LinearColour;
  const mean = (pixels: Uint8Array, places: readonly number[]): LinearColour =>
    channels.map(
      (channel) => places.reduce((sum, at) => sum + colour(pixels, at)[channel], 0) / places.length,
    ) as unknown as LinearColour;
  const luma = (each: LinearColour): number =>
    0.2126 * each[0] + 0.7152 * each[1] + 0.0722 * each[2];
  const step = (a: Uint8Array, b: Uint8Array, at: number): number =>
    Math.max(
      ...channels.map((channel) => Math.abs((a[at + channel] ?? 0) - (b[at + channel] ?? 0))),
    );
  const shareMoved = (at: number): number =>
    Math.abs(luma(colour(product, at)) / luma(colour(noVariation, at)) - 1);

  // The left lane between its paint, the lane the rider is not in.
  const lane = samples(range(8, 40, 0.5), range(-2.6, -0.8, 0.2));
  const drawn = beforeToneMapping(mean(product, lane));
  const plain = beforeToneMapping(mean(noHue, lane));
  const tint = channels.map((channel) =>
    srgbByteToLinear((ROAD_COLOUR >> (16 - channel * 8)) & 0xff),
  ) as unknown as LinearColour;
  const predicted = tarmacColour(tint, ASPHALT_MEAN);
  // Both edge lines, and of what stands there only what is white: no grass is.
  const line = (ROAD_WIDTH_METRES - EDGE_LINE_WIDTH_METRES) / 2;
  const edgeLine = samples(range(8, 30, 0.25), [-line, line]).filter(
    (at) => luma(colour(noHue, at)) > PAINT_LUMINANCE,
  );

  const blueOverRed = (each: LinearColour): number => each[2] / each[0];
  const blueMoved = (places: readonly number[]): number =>
    blueOverRed(beforeToneMapping(mean(product, places))) /
    blueOverRed(beforeToneMapping(mean(noVariation, places)));
  const edge = ROAD_WIDTH_METRES / 2;
  const ground = range(8, 30, 1);
  // In the worn band, and in the grass well past it. ⚠️ Beside the EDGE: a band
  // measured from the road's centre line lies wholly under the tarmac.
  const worn = samples(ground, [-(edge + 0.6), -(edge + 1)]);
  const grass = samples(ground, [-(edge + 6), -(edge + 7)]);
  return {
    measured: true,
    hue: channels.map((channel) => drawn[channel] / plain[channel]) as unknown as LinearColour,
    huePredicted: channels.map(
      (channel) => predicted[channel] / tint[channel],
    ) as unknown as LinearColour,
    paintSamples: edgeLine.length,
    paintLargest: Math.max(...edgeLine.map((at) => step(product, noHue, at))),
    tarmacToned: lane.filter((at) => step(product, noVariation, at) > 0).length / lane.length,
    wornBlue: blueMoved(worn),
    grassBlue: blueMoved(grass),
    grassLargest: Math.max(...grass.map(shareMoved)),
  };
}

/** One strip of ground read off frames that differ in one thing — #4723. @see distanceFadeProbe */
export interface FadeStation {
  /**
   * Metres in front of the camera along its line of sight of the ground drawn
   * at the MIDDLE of the strip's row of pixels, which is where a fragment is
   * shaded: what its view depth is. Not the point the strip was asked for,
   * which far away is a row or more nearer. Where the ground is not level
   * across the strip, the nearest of its middle and its two ends.
   *
   * ⚠️ **On the grass past its fade's end it is another figure** (#4766): a
   * strip there is every pixel of one row that is on drawn ground, wherever
   * along the row (`distanceFadeProbe` §`groundPast`), and this is the NEAREST
   * ground found in any of them. So 304 m, 302 m, 300 m is one row after
   * another, and each runs on to the end of the ground that was drawn.
   */
  readonly metres: number;
  /** The most any channel of any pixel of the strip differs between the two frames, in bytes. */
  readonly most: number;
  /**
   * How many of the strip's pixels differ at all; in a control that asks for
   * more, how many differ by what it asks for ({@link GROUND_FOLLOWS_BYTES},
   * {@link ROAD_GONE_BYTES}, {@link SURFACE_GONE_BYTES}).
   */
  readonly changed: number;
  /**
   * How many pixels the strip has that no nearer strip of the same read has:
   * every pixel of the drawing buffer is counted once.
   */
  readonly pixels: number;
  /** Whether the whole strip is in the frame. */
  readonly inFrame: boolean;
}

/** One distance fade, read at strips nearer than it begins and further than it ends — #4723. */
export interface FadeMeasurement {
  /** Where the program says the fade begins and where it is complete, in metres in front of the camera. */
  readonly metres: readonly [number, number];
  readonly stations: readonly FadeStation[];
}

/** What {@link distanceFadeProbe} measures — #4723. */
export interface DistanceFadeMeasurement {
  /** The carriageway, with the surfaces' variation and without: the tarmac's tone. */
  readonly tarmac: FadeMeasurement;
  /**
   * THE CONTROL for {@link tarmac} — #4783: the same strips on black ground
   * with the road and the worn verge and without either, a pixel counted when
   * it moves by more than {@link ROAD_GONE_BYTES}. Past the fade's end only a
   * pixel the road is drawn in does: not the sky past its end, and not the
   * verge beside it, which moves by less (#4915).
   */
  readonly tarmacDrawn: readonly FadeStation[];
  /** The grass past the worn verge, with the variation and without: the grass's tone. */
  readonly grass: FadeMeasurement;
  /**
   * THE CONTROL for {@link grass} — #4766: the same strips on grey ground and
   * on black, a pixel counted when it moves by more than
   * {@link GROUND_FOLLOWS_BYTES}. Ground follows the ground's colour, pixel
   * for pixel, and the sky past the end of the ground does not.
   */
  readonly grassGround: readonly FadeStation[];
  /**
   * The worn verge on black ground, where it is all that is drawn, from where
   * the rider is against from {@link FADE_SHIFT_METRES} further up the road:
   * the verge's break-up, which is new every metre.
   */
  readonly verge: FadeMeasurement;
  /**
   * THE CONTROL for {@link verge} — #4783: the same strips in the two frames
   * of {@link tarmacDrawn}, a pixel counted when it moves by more than
   * {@link SURFACE_GONE_BYTES} and by no more than {@link ROAD_GONE_BYTES}.
   * Past the fade's end only a pixel of worn verge does: a pixel of road
   * moves too, the road being gone as well, but by more (#4915).
   */
  readonly vergeDrawn: readonly FadeStation[];
  /** The ground under full snow, with its own photograph and with another in its place: the snow's grain. */
  readonly snow: FadeMeasurement;
  /** THE CONTROL for {@link snow}: the same strips with no snow, the two photographs again. */
  readonly snowless: readonly FadeStation[];
  /**
   * #4766: metres in front of the camera of the far end of the road that was
   * drawn, which is where the ground beside it ends too. No strip is read
   * past it: there is neither road nor ground there to move.
   */
  readonly roadEnds: number;
}

const NO_FADE: FadeMeasurement = { metres: [0, 0], stations: [] };

const NO_DISTANCE_FADES: DistanceFadeMeasurement = {
  tarmac: NO_FADE,
  tarmacDrawn: [],
  grass: NO_FADE,
  grassGround: [],
  verge: NO_FADE,
  vergeDrawn: [],
  snow: NO_FADE,
  snowless: [],
  roadEnds: 0,
};

/**
 * How far up the road the second rider of {@link distanceFadeProbe} stands
 * from the first: over half a cycle of the verge's break-up (0.9 cycles a
 * metre), so its noise is new.
 */
const FADE_SHIFT_METRES = 0.6;

/**
 * How many times the page's own frame {@link distanceFadeProbe} draws on,
 * each way: **2**, so 1 280 × 720. On the page's 640 × 360 a row of pixels
 * 165 m out is 50 m of road, and the tarmac past its fade's end was four
 * pixels (#4737's review). Here it is 30, of which a fade that never begins
 * moved 10 (3 on 2026-12-26; 38 were counted until #4766, 8 of them past the end of the
 * road). ⚠️ Not 3: that read 100 and moved 34, counted the same way before
 * #4766, and the probe then took
 * 22.8 s of the page's load on CI's runner, where at the page's own frame
 * it took 2.3 s. The load's budget is not this probe's to spend.
 */
const FADE_FRAME_SCALE = 2;

/**
 * #4766: how many bytes a pixel must move between grey ground and black to
 * be counted as ground: **40**. Measured in the pinned Chromium on
 * 2026-12-24: 86 to 111 on ground from 11 m to 403 m out, and 1 on the sky
 * past the end of the ground, which takes that much of the ground's colour.
 */
const GROUND_FOLLOWS_BYTES = 40;

/**
 * #4783: how many bytes a pixel must move by, when the road and the worn
 * verge are taken off black ground, to be counted as the verge's: more than
 * **3**. Measured in the pinned Chromium on 2026-12-27, past each fade's end:
 * 26 and 27 on the road, 10 to 13 on the verge, whose wear thins towards the
 * grass, and 0 on the sky, which stands over the same black in both frames.
 * ⚠️ The road was 39 and 40 until #4976, and is drawn as it was: it is the bare
 * black that gives back more of a sky that is clear on this side too, 57 where
 * it gave 44.
 */
const SURFACE_GONE_BYTES = 3;

/**
 * #4915: and what tells the road from the verge there: a pixel that moves by
 * more than **20** bytes is the road's, and one that moves by no more is not.
 * About midway between the two ranges above. Until then both controls asked
 * for more than {@link SURFACE_GONE_BYTES} alone, and the verge's stayed green
 * with every far strip of it laid on the road, which has no break-up to read.
 */
const ROAD_GONE_BYTES = 20;

/**
 * #4783: how far up the road from the rider the snow's strips are asked for:
 * **86** metres, whose row of pixels is 94 m from the camera. It was 120, and
 * the control's swap moved the strip 112 m out by ONE byte in 7 of its 9
 * pixels: the photograph out there is a few texels of its smallest mips, near
 * its mean whichever it is (no other photograph put in its place moved that
 * strip by more than 2). Here the weakest strip moves by 3, in every pixel.
 * The grain is gone from 30 m, so nothing is lost by it.
 */
const SNOW_READ_UNTIL_METRES = 86;

/** Metres up the road from the rider, `count` of them from `from` every `step`. */
const stationsAhead = (from: number, step: number, count: number): number[] =>
  Array.from({ length: count }, (_, index) => from + index * step);

/**
 * Each distance fade of the road's and the ground's programs, read at known
 * distances — #4723.
 *
 * ⚠️ **Why this exists.** Four fades read the fragment's depth as
 * `-vViewPosition.z`. three hands the fragment its view position already
 * negated, so that is under zero for everything on screen and none of the
 * four ever began. Their tests held the program's text and each function's
 * arithmetic, and passed. This draws the frame and reads it.
 *
 * The level road with nothing standing beside it and NO FOG (the frame's
 * world is handed with a fog density of nought), so that what a term draws
 * 200 m away reaches the screen as strongly as what it draws beside the
 * camera. ⚠️ **Nothing lying across it either — #4766.** A village's side
 * road crosses this road 457 m along the route, 54 m to 60 m up it from the
 * rider, both arms, 5.5 m wide. It is no ground: the photograph is not drawn
 * on it, so with no snow three of the snow's strips (60 m, 63 m and half of
 * 67 m, 46 pixels) did not move when the photograph was swapped, and under
 * snow they could not have. The frames here are handed no side road, and
 * the spec holds that the swap moves every strip of the control.
 *
 * Each strip is part of one row of pixels about a point on the ground,
 * on a frame {@link FADE_FRAME_SCALE} times the page's each way. Its metres
 * are the depth along the camera's line of sight of the ground at the MIDDLE
 * of that row, worked out from the camera's rig: a fragment is shaded at its
 * pixel's middle, so that is what `vViewPosition.z` is for every pixel of
 * a strip of level ground (and the nearest of the strip's middle and ends
 * where the ground beside the road is not level). ⚠️ Far away that is not
 * the point asked for: a row is tens of metres of ground, and the middle of
 * the row a point rounds to is the same distance or further, never nearer.
 * So past each fade's end a point is
 * asked for every metre, each pixel is counted ONCE whatever the number of
 * points that land on it, and a strip is past the end only if its row's
 * middle is.
 *
 * ⚠️ **The far read stops where the drawn road does — #4766.** The corridor
 * ends `VIEW_AHEAD_METRES` (400 m) up the road from the rider, 403.6 m in
 * front of this camera, and the ground beside it ends there too: a hard edge
 * that fog hides in a ride, and there is no fog here. The rows past it hold
 * sky, which no fade moves. Until #4766 points were asked for up to 600 m,
 * and the two rows whose middles are 445 m and 782 m out on a level road
 * were counted as "past the end": 8 of the tarmac's 38 far pixels and 36 of
 * the grass's 60. So points are asked for up to the view's reach, and a
 * strip is kept only where ALL the ground of its row is nearer than the
 * corridor's last point ({@link DistanceFadeMeasurement.roadEnds}): a point
 * 400 m up the road rounds to the 445 m row, so stopping the points alone
 * would not do.
 *
 * ⚠️ **And the grass past its fade's end is read pixel by pixel, not by
 * strips — #4766.** Its other 24 far pixels, a strip called 311 m out, were
 * 11 of ground and 13 of sky. The ground right of the road is level, a
 * quarter of a metre under it, for 12 m, and then falls 6.5 cm a metre. Lower
 * ground in a row of pixels is further ground: at the 0.78 m under the road
 * that the strip's point stood at, the row called 311 m is 432 m out, which
 * is past the corridor's end, where `groundUnder` finds nothing and the
 * road's own height was taken in its place. `groundPast` walks the ground
 * that was drawn and keeps the pixels whose middle is on it and whose
 * nearest ground is past the fade's end: 55 of them on five rows, 300 m to
 * 403 m out. THE CONTROL is the same pixels on grey ground and on black:
 * ground follows the ground's colour, and every one of the 55 does.
 *
 * What is read past each end: the tarmac's 30 pixels (the rows 194 m, 239 m
 * and 311 m out, both lanes), the grass's 55, the verge's 38 and the snow's
 * 514.
 *
 * A fade is read as the difference between frames that differ in
 * the one thing it fades:
 *
 * - **the tarmac's tone, the grass's tone**: the surfaces' variation built
 *   in, and not ({@link realisticSurfacesOf}), on mid-grey ground, which
 *   the tone moves the most bytes of. Past a fade's end the term is skipped,
 *   so the two frames are the same there to the byte.
 * - **the verge's break-up**: on BLACK ground, evened, the worn verge's
 *   earth is the only thing the ground's program draws, and the break-up is
 *   29 % of it either way. Two riders {@link FADE_SHIFT_METRES} apart: on a
 *   level, straight road that moves every pixel's ground the same way and
 *   changes nothing else, so what differs is the break-up's noise.
 * - **the snow's grain**: the ground under full snow with its own
 *   photograph, and with its normal map put in the photograph's place. Past
 *   the fade's end the snow is drawn from the photograph's mean over itself,
 *   which is 1 whatever the photograph, so the two frames are the same.
 *   THE CONTROL is the same pair with no snow.
 *
 * ⚠️ **What says that a far strip is of the thing named, and not of the sky or
 * the grass beside it — #4783.** One frame more, drawn once: black ground with
 * no road and with the variation out, whose wear the verge is. The road's
 * strips and the verge's are read on it and on `earth`, where both are drawn
 * on that same black, so a pixel moves exactly where the road or the worn
 * verge is what is drawn in it, by how much says which of the two
 * ({@link ROAD_GONE_BYTES}, #4915), and the spec holds that every one does.
 *
 * ⚠️ **These terms are faint, and that is measured**: in the product's own
 * air and on its own green the tones move a byte or two beside the camera.
 * So the spec holds counts of changed pixels and exact equality past a
 * fade's end, never a size in bytes.
 */
function distanceFadeProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  base: SceneFrame,
  further: SceneFrame,
  top: QualitySettings,
  page: { readonly width: number; readonly height: number },
): DistanceFadeMeasurement {
  const bare = (frame: SceneFrame, groundColour: number): SceneFrame => ({
    ...frame,
    markers: [],
    scatter: [],
    // #4766: the village's side road 54 m up the road is no ground.
    sideRoads: [],
    streets: [],
    world: { ...frame.world, fogDensity: 0, groundColour },
  });
  // Sized through the view (@see realisticProbe), and put back before this returns.
  view.resize(page.width * FADE_FRAME_SCALE, page.height * FADE_FRAME_SCALE);
  const grey = bare(base, 0x808080);
  const { eye, target } = cameraRig(grey.camera);
  const sight = Math.hypot(target.x - eye.x, target.y - eye.y, target.z - eye.z);
  const forward = {
    x: (target.x - eye.x) / sight,
    y: (target.y - eye.y) / sight,
    z: (target.z - eye.z) / sight,
  };
  // The camera's up, per metre of depth, as `inTheFrame` has it: only its
  // height matters here, because the camera's right is level.
  const upY = grey.camera.headingX * forward.x + grey.camera.headingZ * forward.z;
  const halfTangent = verticalHalfTangent(canvas.width / canvas.height);
  const under = { y: 0, nx: 0, ny: 1, nz: 0 };
  // How much of a metre up the level road is a metre of depth.
  const level = Math.hypot(forward.x, forward.z);
  const depthOf = (point: { readonly x: number; readonly y: number; readonly z: number }): number =>
    (point.x - eye.x) * forward.x + (point.y - eye.y) * forward.y + (point.z - eye.z) * forward.z;
  const onGround = (ahead: number, across: number) => {
    const flat = onTheRoad(grey, ahead, across);
    return groundUnder(grey.terrain.mesh, grey.corridor.centre, flat.x, flat.z, under)
      ? { ...flat, y: under.y }
      : flat;
  };
  // #4766: where the road that was drawn stops, off the corridor's own last
  // point, and the ground beside it with it. Nothing is read past it.
  const lastPoint = grey.corridor.centre.at(-1);
  const roadEnds = lastPoint === undefined ? 0 : depthOf(lastPoint);
  /**
   * Strips about points `aheads` metres up the road and `across` metres right
   * of its centre line, `reach` metres wide either side. `seen` is the pixels
   * of the buffer an earlier strip of the same read has: a strip keeps only
   * its new ones, and a strip with none is left out.
   */
  const stations = (
    across: number,
    reach: number,
    aheads: readonly number[],
    seen = new Set<number>(),
  ) =>
    aheads.flatMap((ahead) => {
      const asked = onGround(ahead, across);
      const y = Math.round(pixelFor(grey, canvas, asked).y);
      // The ground at the row's MIDDLE, which is what is drawn in it: the ray
      // through `y + 0.5` meets ground of a height this far out.
      const rise = ((2 * (y + 0.5)) / canvas.height - 1) * halfTangent;
      const depthAt = (height: number): number => (height - eye.y) / (forward.y + rise * upY);
      // And the strip is laid out THERE, not at the point asked for: far away
      // the two are a row apart, where a metre is fewer pixels, and a strip as
      // wide as the nearer point's would spill onto the paint beside the lane.
      const there = ahead + (depthAt(asked.y) - depthOf(asked)) / level;
      const drawn = onGround(there, across);
      const centre = pixelFor(grey, canvas, drawn);
      const edge = pixelFor(grey, canvas, {
        ...onTheRoad(grey, there, across + reach),
        y: drawn.y,
      });
      // Ground is not level away from the road, and higher ground in a row is
      // nearer ground: the strip's metres are its NEAREST, of its middle and
      // its two ends, so that "past a fade's end" is true of all of it.
      const depths = [
        depthAt(drawn.y),
        depthAt(onGround(there, across - reach).y),
        depthAt(onGround(there, across + reach).y),
      ];
      const metres = Math.min(...depths);
      // #4766: and its FURTHEST is still road or ground that was drawn, at the
      // height of the point asked for too: past the corridor's end `onGround`
      // finds no ground and answers with the road's height, which is nearer.
      // A row whose middle is past that end holds sky.
      if (Math.max(depthAt(asked.y), ...depths) >= roadEnds) return [];
      // `reach` metres either side as whole pixels, the outermost one's far
      // edge within the reach; at least the one pixel.
      const half = Math.max(
        0,
        Math.min(12 * FADE_FRAME_SCALE, Math.floor(Math.abs(edge.x - centre.x) - 0.5)),
      );
      const x = Math.round(centre.x) - half;
      const width = half * 2 + 1;
      const inFrame = x >= 0 && y >= 0 && x + width <= canvas.width && y < canvas.height;
      const columns: number[] = [];
      for (let column = x; column < x + width; column += 1) {
        const pixel = y * canvas.width + column;
        if (seen.has(pixel)) continue;
        seen.add(pixel);
        columns.push(column);
      }
      return columns.length === 0 ? [] : [{ metres, y, columns, inFrame }];
    });
  // A scene is settled on the page's own frame and drawn ONCE on the large
  // one before it is read: what settles (a program built, a window baked) does
  // not depend on the frame's size, and a large frame is four of the page's to
  // draw. Four large frames a scene made this probe three times its cost.
  const whole = (scene: SceneFrame): Uint8Array => {
    view.resize(page.width, page.height);
    for (let at = 0; at < 3; at += 1) view.render(scene);
    view.resize(page.width * FADE_FRAME_SCALE, page.height * FADE_FRAME_SCALE);
    view.render(scene);
    return readRegion(gl, 0, 0, canvas.width, canvas.height);
  };
  // A pixel counts as changed when the channel of it that moves most does so
  // by more than `moreThan` bytes, and by no more than `atMost`: at all,
  // unless a control says otherwise.
  const compared = (
    places: ReturnType<typeof stations>,
    one: Uint8Array,
    other: Uint8Array,
    moreThan = 0,
    atMost = Number.POSITIVE_INFINITY,
  ): FadeStation[] =>
    places.map(({ metres, y, columns, inFrame }) => {
      let most = 0;
      let changed = 0;
      if (inFrame) {
        for (const column of columns) {
          const index = (y * canvas.width + column) * 4;
          let apart = 0;
          for (let channel = 0; channel < 3; channel += 1) {
            apart = Math.max(
              apart,
              Math.abs((one[index + channel] ?? 0) - (other[index + channel] ?? 0)),
            );
          }
          most = Math.max(most, apart);
          if (apart > moreThan && apart <= atMost) changed += 1;
        }
      }
      return { metres, most, changed, pixels: columns.length, inFrame };
    });
  // Past a fade's end, a point every metre from the end itself: a strip is
  // kept where it lands on a row no nearer point did, and the spec takes as
  // "past the end" the strips whose own metres are.
  const past = (fade: readonly [number, number], until: number): number[] =>
    stationsAhead(fade[1], 1, until - fade[1] + 1);
  // #4766: as far as the view reaches up the road, and no further.
  const upTo = VIEW_AHEAD_METRES;
  /**
   * #4766: the ground right of the road further than `beyond` metres from the
   * camera, PIXEL BY PIXEL, a strip a row. The ground there is no level
   * field: 12 m from the centre line it starts to fall, 6.5 cm a metre, and
   * lower ground in a row of pixels is further ground. A strip about one
   * point, laid out as if all of it were at that point's depth, was wrong at
   * both ends: the grass's old far strip was called 311 m out and held 11
   * pixels of ground and 13 of sky.
   *
   * So the ground itself is walked, every 0.3 m across from `from` to `to`
   * and every 2 m up the road, and each point is put in the pixel it is drawn
   * in. A pixel is kept when ground was found in its upper half, so its
   * middle, where its fragment is shaded, is on ground that was drawn; and
   * when the NEAREST ground found in it is past `beyond`, so all of it is.
   * The walk starts 100 m short of `beyond`, which is more than a row of
   * pixels holds there, so that a pixel's nearest ground is found.
   */
  const groundPast = (beyond: number, from: number, to: number, seen: Set<number>) => {
    const nearest = new Map<number, number>();
    const reached = new Set<number>();
    for (let across = from; across <= to; across += 0.3) {
      for (let ahead = beyond - 100; ahead < upTo; ahead += 2) {
        const flat = onTheRoad(grey, ahead, across);
        if (!groundUnder(grey.terrain.mesh, grey.corridor.centre, flat.x, flat.z, under)) continue;
        const point = { ...flat, y: under.y };
        const at = pixelFor(grey, canvas, point);
        const column = Math.floor(at.x);
        const row = Math.floor(at.y);
        if (column < 0 || row < 0 || column >= canvas.width || row >= canvas.height) continue;
        const pixel = row * canvas.width + column;
        nearest.set(
          pixel,
          Math.min(nearest.get(pixel) ?? Number.POSITIVE_INFINITY, depthOf(point)),
        );
        if (at.y - row >= 0.5) reached.add(pixel);
      }
    }
    const rows = new Map<number, { metres: number; columns: number[] }>();
    for (const [pixel, metres] of nearest) {
      if (metres <= beyond || !reached.has(pixel) || seen.has(pixel)) continue;
      seen.add(pixel);
      const y = Math.floor(pixel / canvas.width);
      const row = rows.get(y) ?? { metres: Number.POSITIVE_INFINITY, columns: [] };
      row.metres = Math.min(row.metres, metres);
      row.columns.push(pixel - y * canvas.width);
      rows.set(y, row);
    }
    return [...rows].map(([y, { metres, columns }]) => ({ metres, y, columns, inFrame: true }));
  };
  // The left lane, clear of the rider, of both painted lines and of the verge.
  // Past the fade's end both lanes, and each from 0.3 m off the centre line to
  // 3.1 m: a lane is only a few pixels wide out there, and that far up the
  // road it is seen over the rider's head. The grass right of the road,
  // past the worn verge, and past its fade's end every pixel of it that is
  // ground (@see groundPast). The worn verge beside the road's left edge.
  const laneSeen = new Set<number>();
  const lane = [
    ...stations(-1.7, 1, [6, 12, 20, 30, 45], laneSeen),
    ...stations(-1.7, 1.4, past(TARMAC_TONE_FADE_METRES, upTo), laneSeen),
    ...stations(1.7, 1.4, past(TARMAC_TONE_FADE_METRES, upTo), laneSeen),
  ];
  const fieldSeen = new Set<number>();
  const field = [
    ...stations(10, 2.5, [6, 12, 20, 30, 45, 60, 80], fieldSeen),
    ...groundPast(GRASS_TONE_FADE_METRES[1], 7.5, 60, fieldSeen),
  ];
  // The worn verge left of the road: 1.2 m off its edge and 0.3 m either side
  // near the camera, and past the fade's end both verges, 1.5 m off and 0.6 m
  // either side, because a verge is a few pixels wide out there.
  // ⚠️ Not nearer the road: the ground falls a quarter of a metre in the first
  // 0.7 m beside it, and from this camera, 2 m up, the road's edge hides that
  // bank on the far side: a point on it is drawn over by the edge line. And
  // not past 150 m up the road: the landform's far end is in those rows, and
  // it moves with the rider.
  const edge = ROAD_WIDTH_METRES / 2;
  const wornSeen = new Set<number>();
  const wornFar = past(VERGE_BREAKUP_FADE_METRES, 150);
  const worn = [
    ...stations(-(edge + 1.2), 0.3, [4, 6, 8, 10, 12, 14], wornSeen),
    ...stations(-(edge + 1.5), 0.6, wornFar, wornSeen),
    ...stations(edge + 1.5, 0.6, wornFar, wornSeen),
  ];
  const snowy = stations(8, 1.2, [
    2,
    4,
    6,
    12,
    20,
    ...past(SNOW_GRAIN_FADE_METRES, SNOW_READ_UNTIL_METRES),
  ]);

  realisticSurfacesOf(view, { ...SURFACES_DRAWN, variation: false });
  const plain = whole(grey);
  // #4783: nothing but black, where the road and the worn verge are drawn in
  // `earth` below: no road, and the verge's wear is the variation's, out here.
  const black = bare(base, 0x000000);
  // Drawn once: what `plain` settled is settled for it.
  view.render({ ...black, corridor: { ...black.corridor, indices: new Uint32Array(0) } });
  const nothing = readRegion(gl, 0, 0, canvas.width, canvas.height);
  realisticSurfacesOf(view, SURFACES_DRAWN);
  const varied = whole(grey);

  // 16 is past every map's smallest mip: the normal map is flat, so the light is too.
  view.setQuality({ ...top, textureLodBias: 16 });
  const earth = whole(black);
  const earthFurther = whole(bare(further, 0x000000));
  view.setQuality(top);

  // Above its own snow line: `world.ts` §`snowCoverIn` is 1 in any season.
  const snow = { ...grey.world.snow, aboveSnowMetres: SNOW_BAND_METRES, winterLoweringMetres: 0 };
  const snowed: SceneFrame = {
    ...grey,
    world: { ...grey.world, snow, groundColour: groundColourIn({ snow }, 0) },
  };
  const ownSnowed = whole(snowed);
  // Read after the surfaces are put back, which builds the ground's material again.
  const ground = (
    view as unknown as { readonly terrainMesh?: { material: { map: unknown; normalMap: unknown } } }
  ).terrainMesh?.material;
  let otherSnowed = ownSnowed;
  let otherGrass = varied;
  if (ground !== undefined) {
    const own = ground.map;
    ground.map = ground.normalMap;
    otherSnowed = whole(snowed);
    otherGrass = whole(grey);
    ground.map = own;
  }
  // Compared BEFORE the view is put back: a strip's pixels are found by the
  // width of the buffer they were read from.
  const measured: DistanceFadeMeasurement = {
    tarmac: { metres: TARMAC_TONE_FADE_METRES, stations: compared(lane, varied, plain) },
    tarmacDrawn: compared(lane, earth, nothing, ROAD_GONE_BYTES),
    grass: { metres: GRASS_TONE_FADE_METRES, stations: compared(field, varied, plain) },
    grassGround: compared(field, varied, earth, GROUND_FOLLOWS_BYTES),
    verge: { metres: VERGE_BREAKUP_FADE_METRES, stations: compared(worn, earth, earthFurther) },
    vergeDrawn: compared(worn, earth, nothing, SURFACE_GONE_BYTES, ROAD_GONE_BYTES),
    snow: { metres: SNOW_GRAIN_FADE_METRES, stations: compared(snowy, ownSnowed, otherSnowed) },
    snowless: compared(snowy, varied, otherGrass),
    roadEnds,
  };
  view.resize(page.width, page.height);
  view.render(base);
  return measured;
}

/**
 * #4682 — one tree beside a level road, and the shade worked out on the
 * device read off the drawing buffer: the same frame drawn with the shade and
 * without it (`shade: false`), under two windows baked 20 m apart, and with a
 * file's two textures in the window's place (ADR 0117 D-5.6).
 *
 * Everything else in each pair of frames is the same, so what differs is what
 * the shade DREW, which no uniform and no program key can say.
 */
export interface ShadeMeasurement {
  readonly measured: boolean;
  /** The plants the bake held as casters, and the whole bakes the window had made by the end. */
  readonly casters: number;
  readonly bakes: number;
  /**
   * The left lane under the tree's shade: how many samples were read, and
   * their luminance with the shade over without it.
   */
  readonly shadedSamples: number;
  readonly shaded: number;
  /**
   * Road and ground well clear of the tree: how many samples were read, and
   * the most any channel of any moved with the shade.
   */
  readonly openSamples: number;
  readonly openLargest: number;
  /**
   * The ground about the shade, its soft rim included, drawn under a window
   * baked 10 m behind this frame and under one baked 10 m ahead of it: how
   * many samples lie on the rim, and the most any channel of any sample moved
   * between the two windows.
   */
  readonly rimSamples: number;
  readonly rebakeLargest: number;
  /**
   * What a bake costs the frames it is spread over: the draw calls each of
   * the ten frames after the camera moved 30 m submitted beyond a frame with
   * no bake in it, counted at the WebGL calls. A bake is eight of them.
   */
  readonly bakeCalls: readonly number[];
  /** The crown the bake cast, and where the middle of its shadow falls from the tree, in metres. */
  readonly crown: { readonly radius: number; readonly height: number };
  readonly fall: { readonly ahead: number; readonly across: number };
  /**
   * #4641: a route's stored light whose sun's shade is everything left of the
   * road's centre line and nothing right of it: the left lane's luminance with
   * it over without any shade, the most any channel moved on the right, how
   * many bakes the device made while all of it was drawn, and that all was.
   */
  readonly fileShaded: number;
  readonly fileOpenLargest: number;
  readonly fileBakes: number;
  readonly storedShare: StoredShare;
  /**
   * #4644: a rider's back in stored light that shades the near half of the
   * road, over the same back with no shade; the most any channel of a rider's
   * past that half moved; and how many samples each is.
   */
  readonly riderShaded: number;
  readonly riderOpenLargest: number;
  readonly riderSamples: number;
  /**
   * #4644: a rider's back under the tree, in the shade the device baked, over
   * the same back with no shade, and how many samples that is.
   */
  readonly riderUnderTree: number;
  readonly riderUnderTreeSamples: number;
  /**
   * #4644: the road wholly in the near rider's own shadow over the same road
   * without them, with the stored shade over it and with none.
   */
  readonly shadowInShade: number;
  readonly shadowInOpen: number;
  readonly shadowSamples: number;
  /**
   * #4644: a rider's legs over a white ground, over the same legs over a black
   * one, under a sky with no sun and under a sun with no sky: how much more
   * light the ground sends up at them. And how many samples that is.
   */
  readonly bounceOfSky: number;
  readonly bounceOfSun: number;
  readonly bounceSamples: number;
}

const NO_SHADE: ShadeMeasurement = {
  measured: false,
  casters: 0,
  bakes: 0,
  shadedSamples: 0,
  shaded: 1,
  openSamples: 0,
  openLargest: 0,
  rimSamples: 0,
  rebakeLargest: 0,
  bakeCalls: [],
  crown: { radius: 0, height: 0 },
  fall: { ahead: 0, across: 0 },
  fileShaded: 1,
  fileOpenLargest: 0,
  fileBakes: 0,
  storedShare: { sky: 0, sun: 0 },
  riderShaded: 1,
  riderOpenLargest: 0,
  riderSamples: 0,
  riderUnderTree: 1,
  riderUnderTreeSamples: 0,
  shadowInShade: 0,
  shadowInOpen: 1,
  shadowSamples: 0,
  bounceOfSky: 1,
  bounceOfSun: 1,
  bounceSamples: 0,
};

/**
 * Where {@link shadeProbe}'s tree stands: 18 m up the road and 4 m left of its
 * centre line, half a metre off the tarmac, twice as big as it grows, so that
 * the middle of its shadow reaches the lane beside it. Left, because the rider
 * and the camera hold the right-hand lane (#546) and the shade is read off the
 * lane they are not in. ⚠️ Off the LANE and not off the verge: the chase
 * camera is a metre and a half up, so at 18 m a verge 10 cm off the road's
 * level is read more than a metre from where it was asked for.
 */
const SHADE_TREE = { ahead: 18, across: -4, scale: 2 } as const;

/**
 * The bearing {@link shadeProbe} rides on, in degrees: **217**, the wear
 * probe's road ridden the other way. That is 8° off the sun's own bearing
 * (`world.ts` §`SUN_AZIMUTH_DEGREES`), so a tree's shadow is thrown towards
 * the camera and lies on the ground in front of it. ⚠️ On the wear probe's
 * 37° the shadow falls behind the tree, and the camera reads the tree's own
 * crown where the shade is: measured, a sixth darker and not two thirds.
 */
const SHADE_PROBE_BEARING_DEGREES = 217;

/**
 * #4644: where {@link shadeProbe}'s two riders are, metres up the road and
 * right of its centre line, and how far up the stored light it shades them
 * with ends. The near one is close, in the camera's own lane, so that the side
 * of them away from the sun is what it sees. Each is 6 m or more from that end:
 * what stands on the ground reads a texel of 4 m, smoothed into the next, so
 * nearer it both are part shaded.
 */
const NEAR_RIDER = { ahead: 2, across: 1.75 } as const;
const FAR_RIDER = { ahead: 15, across: -1.6 } as const;
const RIDERS_SHADE_ENDS_AHEAD = 8.5;

/**
 * #4644: how far behind that near rider and how far over the road
 * {@link shadeProbe} looks down at their shadow from, metres. From the chase
 * camera the part of it that is wholly dark was 15 pixels.
 */
const SHADOW_SEEN_BEHIND_METRES = 1;
const SHADOW_SEEN_ABOVE_METRES = 2.8;

/** How much of the light in the open {@link litBlock}'s ground has lost where it is in shade: the sun's. */
const LIGHT_LOST_IN_SHADE = 0.6;

/** @see ShadeMeasurement */
function shadeProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  riding: (profile: ReturnType<typeof northRoute>, distance: number) => SceneFrame,
): ShadeMeasurement {
  const route = slantedLevelRoute(0, SHADE_PROBE_BEARING_DEGREES);
  const bare: SceneFrame = { ...riding(route, 400), markers: [], scatter: [] };
  const stand = onTheRoad(bare, SHADE_TREE.ahead, SHADE_TREE.across);
  const tree: ScatterItem = {
    kind: 'tree-broadleaf',
    x: stand.x,
    y: stand.y,
    z: stand.z,
    rotation: 0,
    scale: SHADE_TREE.scale,
    variant: 0,
  };
  const at = (distance: number): SceneFrame => ({
    ...riding(route, distance),
    markers: [],
    scatter: [tree],
  });
  const frame = at(400);
  const drawn = (): Uint8Array => {
    // More than twice: the tree's hand-over between levels has settled.
    for (let render = 0; render < 4; render += 1) view.render(frame);
    return readRegion(gl, 0, 0, canvas.width, canvas.height);
  };
  // #4644: two riders in one frame, one near and one past where the shade ends.
  const withRiders: SceneFrame = {
    ...bare,
    markers: riding(route, 400)
      .markers.filter((marker) => marker.kind === 'rider')
      .flatMap((marker) => [
        { ...marker, ...onTheRoad(bare, NEAR_RIDER.ahead, NEAR_RIDER.across) },
        {
          ...marker,
          kind: 'bot' as const,
          ...onTheRoad(bare, FAR_RIDER.ahead, FAR_RIDER.across),
        },
      ]),
  };
  const ridersDrawn = (of: SceneFrame = withRiders): Uint8Array => {
    view.render(of);
    view.render(of);
    return readRegion(gl, 0, 0, canvas.width, canvas.height);
  };
  // Their shadows with the bodies left out, which would hide them, and with
  // the bicycles turned across the road: this road runs down the sun, which
  // casts a bicycle on it edge on, and a shadow that thin is nowhere whole.
  // And from close over them: a dozen pixels are all of it the chase camera sees.
  const under = onTheRoad(bare, NEAR_RIDER.ahead, NEAR_RIDER.across);
  const seenFrom = CAMERA_BEHIND_METRES - SHADOW_SEEN_BEHIND_METRES;
  const over: CameraPose = {
    ...bare.camera,
    x: under.x + bare.camera.headingX * seenFrom,
    z: under.z + bare.camera.headingZ * seenFrom,
    eyeRoadY: under.y + SHADOW_SEEN_ABOVE_METRES - CAMERA_ABOVE_METRES,
    targetRoadY: under.y,
    targetAheadMetres: -seenFrom,
  };
  const across: SceneFrame = {
    ...withRiders,
    camera: over,
    markers: withRiders.markers.map((marker) => ({
      ...marker,
      headingX: -marker.headingZ,
      headingZ: marker.headingX,
    })),
  };
  /** The road with their shadows on it, and the same road with none. */
  const shadowsDrawn = (lit: Partial<SceneFrame> = {}): readonly [Uint8Array, Uint8Array] => {
    realisticRidersShownOf(view, false);
    const pixels = ridersDrawn({ ...across, ...lit });
    realisticRidersShownOf(view, true);
    return [pixels, ridersDrawn({ ...across, ...lit, markers: [] })];
  };
  // Over ground of one colour, lit by the sky alone or by the sun alone. The
  // light that ground gives back is all of it that shows on a rider.
  const ridersOver = (groundColour: number, lamp: 'ambient' | 'direct'): Uint8Array => {
    const { world } = withRiders;
    const other = lamp === 'ambient' ? 'direct' : 'ambient';
    return ridersDrawn({
      ...withRiders,
      world: { ...world, groundColour, sun: { ...world.sun, [other]: 0 } },
    });
  };
  /** A window with nothing baked, then one baked whole about the camera at `distance`. */
  const bakedAt = (distance: number): void => {
    realisticSurfacesOf(view, { ...SURFACES_DRAWN, shade: false });
    realisticSurfacesOf(view, SURFACES_DRAWN);
    const from = at(distance);
    for (let piece = 0; piece <= SHADE_PIECES.length; piece += 1) view.render(from);
  };
  pavementsShownOf(view, false);
  // The product's way: a piece of a bake a frame.
  shadeBakedWhole(false);
  bakedAt(390);
  const baked = shadeWindowOf(view);
  if (baked === undefined) {
    pavementsShownOf(view, true);
    shadeBakedWhole(true);
    return NO_SHADE;
  }
  const behind = drawn();
  bakedAt(410);
  const ahead = drawn();
  const caster = baked.crowns.casters[0];
  const casters = baked.crowns.count;
  const pose = frame.camera;
  const sun = frame.world.sun;
  // Where the middle of the crown's shadow falls, in the road's own terms:
  // down the sun from `CROWN_MIDDLE_SHARE` of the plant's height.
  const fall = ((caster?.height ?? 0) * CROWN_MIDDLE_SHARE) / sun.y;
  const fallAhead = -(sun.x * pose.headingX + sun.z * pose.headingZ) * fall;
  const fallAcross = (sun.x * pose.headingZ - sun.z * pose.headingX) * fall;
  const middle = { up: SHADE_TREE.ahead + fallAhead, across: SHADE_TREE.across + fallAcross };
  // #4644: a rider there, under the shade that window holds. No tree is drawn:
  // the shade is on the window until it is baked again.
  const underTree: SceneFrame = {
    ...withRiders,
    markers: withRiders.markers
      .slice(0, 1)
      .map((marker) => ({ ...marker, ...onTheRoad(bare, middle.up, middle.across) })),
  };
  const riderUnderBaked = ridersDrawn(underTree);
  // 30 m on, which is past `SHADE_REBAKE_METRES`: the bake's eight frames and two after them.
  const frameCalls: number[] = [];
  countingDrawCalls((calls) => {
    const on = at(440);
    for (let render = 0; render < SHADE_PIECES.length + 2; render += 1) {
      const before = calls();
      view.render(on);
      frameCalls.push(calls() - before);
    }
  });
  const steady = frameCalls.at(-1) ?? 0;
  const bakeCalls = frameCalls.map((calls) => calls - steady);

  // #4641: stored light whose sun's shade is all of the ground left of the
  // centre line, handed over as a file is and drawn once every square is in.
  const origin = onTheRoad(frame, 0, 0);
  // #4845: a ride is drawn it once its plants are the light's own. So this one
  // has four, behind the camera where none of them is seen, and the file's
  // squares hold them and the tree.
  const behindTheRider = [-20, -24, -28, -32].map((up): ScatterItem => ({
    ...tree,
    ...onTheRoad(bare, up, -4),
    kind: 'shrub',
    scale: 1,
  }));
  /**
   * Stored light about `planted` whose sun's shade is where `shaded` says, by
   * the road's own terms, all of it here; and a frame drawn in it.
   */
  const storedLight = (
    planted: readonly ScatterItem[],
    shaded: (up: number, across: number) => boolean,
  ): { readonly scatter: readonly ScatterItem[]; readonly storedShade: StoredIndex } => {
    const index: StoredIndex = {
      route: 'probe',
      trees: 'leaf',
      sun,
      blocks: lightBlocksAbout(pose),
    };
    const lit = { scatter: planted, storedShade: index };
    const blocks = index.blocks.map((entry) =>
      StoredBlock.of(
        encodeStoredBlock(
          entry.bx,
          entry.bz,
          litBlock(
            entry,
            origin.y,
            (x, z) => {
              const [east, north] = [x - origin.x, z - origin.z];
              // As `onTheRoad` has them.
              const up = east * pose.headingX + north * pose.headingZ;
              return shaded(up, -east * pose.headingZ + north * pose.headingX) ? 1 : 0;
            },
            planted,
          ),
        ),
      ),
    );
    view.render({ ...bare, ...lit });
    index.blocks.forEach((entry, at) => storedPlanOf(view)?.read(entry, blocks[at]));
    view.render({ ...bare, ...lit });
    return lit;
  };
  readsStoredWith(() => new Promise(() => undefined));
  shadeBakedWhole(true);
  const leftShaded = storedLight([tree, ...behindTheRider], (_, across) => across < 0);
  const plan = storedPlanOf(view);
  const lit: SceneFrame = { ...frame, ...leftShaded };
  view.render(lit);
  const bakesBefore = baked.schedule.bakes;
  for (let render = 0; render < 2; render += 1) view.render(lit);
  const fromFile = readRegion(gl, 0, 0, canvas.width, canvas.height);
  const storedShare = plan?.share ?? { sky: 0, sun: 0 };
  // On past where the device would bake again: nothing is baked while the file is drawn.
  for (let render = 0; render < 2; render += 1) {
    view.render({ ...at(430), storedShade: leftShaded.storedShade });
  }
  // #4644: and two riders in it, one shaded; the near one's shadow; and that road without it.
  const nearShaded = storedLight(behindTheRider, (up) => up < RIDERS_SHADE_ENDS_AHEAD);
  const ridersStored = ridersDrawn({ ...withRiders, ...nearShaded });
  const [shadowsStored, roadStored] = shadowsDrawn(nearShaded);
  const fileBakes = baked.schedule.bakes - bakesBefore;
  readsStoredWith();
  shadeBakedWhole(false);

  realisticSurfacesOf(view, { ...SURFACES_DRAWN, shade: false });
  const without = drawn();
  const ridersWithout = ridersDrawn();
  const [shadowsWithout, roadWithout] = shadowsDrawn();
  const noRiders = ridersDrawn(bare);
  const riderUnderNone = ridersDrawn(underTree);
  const [skyOverWhite, skyOverBlack] = [0xffffff, 0x000000].map((ground) =>
    ridersOver(ground, 'ambient'),
  ) as [Uint8Array, Uint8Array];
  const [sunOverWhite, sunOverBlack] = [0xffffff, 0x000000].map((ground) =>
    ridersOver(ground, 'direct'),
  ) as [Uint8Array, Uint8Array];
  // Last, so every probe after this one draws the product's surfaces, each
  // bake whole on its frame as this page has them.
  realisticSurfacesOf(view, SURFACES_DRAWN);
  pavementsShownOf(view, true);
  shadeBakedWhole(true);
  // And the frame the probe before this one left: no scenery. The trees hand
  // over between their levels across frames, and a probe that reads its second
  // frame must not start from this one's tree.
  view.render(bare);
  view.render(bare);
  const bakes = baked.schedule.bakes;
  if (caster === undefined || casters === 0) return { ...NO_SHADE, bakes, bakeCalls };

  const byteAt = (up: number, across: number): number => {
    const { x, y } = pixelFor(frame, canvas, onTheRoad(frame, up, across));
    return (Math.floor(y) * canvas.width + Math.floor(x)) * 4;
  };
  const range = (from: number, to: number, step: number): number[] =>
    Array.from(
      { length: Math.max(0, Math.round((to - from) / step) + 1) },
      (_, index) => from + index * step,
    );
  const channels = [0, 1, 2] as const;
  const luminance = (pixels: Uint8Array, places: readonly number[]): number =>
    places.reduce(
      (sum, place) =>
        sum +
        0.2126 * srgbByteToLinear(pixels[place] ?? 0) +
        0.7152 * srgbByteToLinear(pixels[place + 1] ?? 0) +
        0.0722 * srgbByteToLinear(pixels[place + 2] ?? 0),
      0,
    ) / Math.max(1, places.length);
  const largest = (a: Uint8Array, b: Uint8Array, places: readonly number[]): number =>
    places.reduce(
      (most, place) =>
        Math.max(
          most,
          ...channels.map((channel) =>
            Math.abs((a[place + channel] ?? 0) - (b[place + channel] ?? 0)),
          ),
        ),
      0,
    );

  const radius = caster.halfAcross;
  // What lies within `reach` of that middle, from `left` as far right as the lane's own paint.
  const places = (reach: number, left: number): number[] =>
    range(middle.up - reach, middle.up + reach, 0.25).flatMap((up) =>
      range(Math.max(middle.across - reach, left), Math.min(middle.across + reach, -0.8), 0.1)
        .filter((across) => Math.hypot(up - middle.up, across - middle.across) <= reach)
        .map((across) => byteAt(up, across)),
    );
  // The lane well inside the crown's shadow, and the lane and the verge out past its soft rim.
  const shaded = places(radius * 0.5, -3.2);
  const about = places(radius * 1.8, Number.NEGATIVE_INFINITY);
  const share = (place: number): number =>
    luminance(ahead, [place]) / Math.max(1e-6, luminance(without, [place]));
  const deepest = Math.min(...about.map(share), 1);
  const rim = about.filter((place) => {
    const taken = (1 - share(place)) / Math.max(1e-6, 1 - deepest);
    return taken > 0.2 && taken < 0.8;
  });
  // The far side of the road from the tree, past the camera's own lane and
  // past where the crown's soft shade from above ends. ⚠️ Read back off the
  // texture on 2026-12-24: 12 of 255 at 4 m, 3 at 5 m, 1 at 6 m and none from
  // 7 m. From 5 m, as this was, a sample lay in shade too faint to move a byte
  // until #4688's ground tones put one on the edge of a rounding.
  const open = range(8, 30, 1).flatMap((up) =>
    range(7.5, 11.5, 0.5).map((across) => byteAt(up, across)),
  );
  /** The pixels of a rider at `up` and `across` between two heights and as far `aside`, each once. */
  const partOf = (
    rider: { readonly ahead: number; readonly across: number },
    [low, high]: readonly [number, number],
    aside: number,
  ): number[] => {
    const places = range(low, high, 0.02).flatMap((up) =>
      range(-aside, aside, 0.02).map((beside) => {
        const foot = onTheRoad(frame, rider.ahead, rider.across + beside);
        const { x, y } = pixelFor(frame, canvas, { ...foot, y: foot.y + up });
        return (Math.floor(y) * canvas.width + Math.floor(x)) * 4;
      }),
    );
    return [...new Set(places)];
  };
  // The middle of a rider's back, from the hips to the shoulders.
  const backOf = (rider: Parameters<typeof partOf>[0]): number[] => partOf(rider, [1, 1.35], 0.14);
  const [shadedBack, openBack] = [backOf(NEAR_RIDER), backOf(FAR_RIDER)];
  const treeBack = backOf({ ahead: middle.up, across: middle.across });
  // The near rider's calves: behind them is the road, whose colour is its own,
  // so of all that is read there the ground lights only them.
  const calves = partOf(NEAR_RIDER, [0.25, 0.6], 0.2).filter(
    (place) => largest(ridersWithout, noRiders, [place]) > 8,
  );
  // The road the twin says the near rider's shadow covers wholly, clear of
  // the contact at the tyres, which shade does not take away.
  const inShadow: number[] = [];
  const silhouette = realisticSilhouetteOf(view);
  const [shadowed] = across.markers;
  if (silhouette !== undefined && shadowed !== undefined) {
    const { x, y, z, headingX, headingZ } = shadowed;
    const thrown = { x: 0, z: 0 };
    silhouetteThrow(shadowed, sun, thrown);
    for (const right of range(-2.5, 2.5, SHADOW_GRID_METRES)) {
      for (const forward of range(-2.5, 3, SHADOW_GRID_METRES)) {
        if (silhouetteCoverage(silhouette, thrown, right, forward) < SHADOW_CORE_COVERAGE) continue;
        if (tyreContact(right, forward) > 0) continue;
        const at = pixelFor(across, canvas, {
          x: x + right * headingZ + forward * headingX,
          y,
          z: z - right * headingX + forward * headingZ,
        });
        inShadow.push((Math.floor(at.y) * canvas.width + Math.floor(at.x)) * 4);
      }
    }
  }
  const lane = range(8, 30, 0.5).flatMap((up) =>
    range(-3, -1.6, 0.2).map((across) => byteAt(up, across)),
  );
  return {
    measured: true,
    casters,
    bakes,
    shadedSamples: shaded.length,
    shaded: luminance(ahead, shaded) / Math.max(1e-6, luminance(without, shaded)),
    openSamples: open.length,
    openLargest: largest(ahead, without, open),
    rimSamples: rim.length,
    rebakeLargest: largest(behind, ahead, about),
    bakeCalls,
    crown: { radius, height: caster.height },
    fall: { ahead: fallAhead, across: fallAcross },
    fileShaded: luminance(fromFile, lane) / Math.max(1e-6, luminance(without, lane)),
    fileOpenLargest: largest(fromFile, without, open),
    fileBakes,
    storedShare,
    riderShaded:
      luminance(ridersStored, shadedBack) / Math.max(1e-6, luminance(ridersWithout, shadedBack)),
    riderOpenLargest: largest(ridersStored, ridersWithout, openBack),
    riderSamples: Math.min(shadedBack.length, openBack.length),
    riderUnderTree:
      luminance(riderUnderBaked, treeBack) / Math.max(1e-6, luminance(riderUnderNone, treeBack)),
    riderUnderTreeSamples: treeBack.length,
    shadowInShade:
      luminance(shadowsStored, inShadow) / Math.max(1e-6, luminance(roadStored, inShadow)),
    shadowInOpen:
      luminance(shadowsWithout, inShadow) / Math.max(1e-6, luminance(roadWithout, inShadow)),
    shadowSamples: new Set(inShadow).size,
    bounceOfSky: luminance(skyOverWhite, calves) / Math.max(1e-6, luminance(skyOverBlack, calves)),
    bounceOfSun: luminance(sunOverWhite, calves) / Math.max(1e-6, luminance(sunOverBlack, calves)),
    bounceSamples: calves.length,
  };
}

/** The blocks a rider at `pose` is within reach of. */
function lightBlocksAbout(pose: CameraPose): StoredBlockEntry[] {
  const side = LIGHT_BLOCK_SQUARES * LIGHT_SQUARE_METRES;
  const [bx, bz] = [Math.floor(pose.x / side), Math.floor(pose.z / side)];
  return [-1, 0, 1].flatMap((x) =>
    [-1, 0, 1].map((z) => ({ bx: bx + x, bz: bz + z, bytes: 1, digest: '000000000000' })),
  );
}

/** Every square of a block on level ground `floor` metres up, in the sun but for `shade`, with `plants` standing in it. */
function litBlock(
  { bx, bz }: StoredBlockEntry,
  floor: number,
  shade: (x: number, z: number) => number,
  plants: readonly { readonly x: number; readonly z: number }[],
): StoredSquare[] {
  return Array.from({ length: LIGHT_BLOCK_SQUARES ** 2 }, (_, at) => {
    const ix = bx * LIGHT_BLOCK_SQUARES + (at % LIGHT_BLOCK_SQUARES);
    const iz = bz * LIGHT_BLOCK_SQUARES + Math.floor(at / LIGHT_BLOCK_SQUARES);
    const planes = Object.fromEntries(
      LIGHT_PLANE_NAMES.map((name) => [name, new Uint8Array(LIGHT_PLANES[name].side ** 2)]),
    ) as Record<StoredPlaneName, Uint8Array>;
    const { side, levels } = LIGHT_PLANES.sun;
    for (let i = 0; i < planes.sun.length; i += 1) {
      const x = ix * LIGHT_SQUARE_METRES + ((i % side) + 0.5) * (LIGHT_SQUARE_METRES / side);
      const z =
        iz * LIGHT_SQUARE_METRES + (Math.floor(i / side) + 0.5) * (LIGHT_SQUARE_METRES / side);
      planes.sun[i] = Math.round(shade(x, z) * levels);
    }
    // #4644: and at every height over it, for what stands on it, and what the
    // ground there has lost to send back up.
    const air = LIGHT_PLANES.air0;
    for (let i = 0; i < planes.air0.length; i += 1) {
      const x =
        ix * LIGHT_SQUARE_METRES + ((i % air.side) + 0.5) * (LIGHT_SQUARE_METRES / air.side);
      const z =
        iz * LIGHT_SQUARE_METRES +
        (Math.floor(i / air.side) + 0.5) * (LIGHT_SQUARE_METRES / air.side);
      const held = Math.round(shade(x, z) * air.levels);
      for (const plane of [planes.air0, planes.air1, planes.air2, planes.air3]) plane[i] = held;
      planes.floorLight[i] = Math.round(
        shade(x, z) * LIGHT_LOST_IN_SHADE * LIGHT_PLANES.floorLight.levels,
      );
    }
    const cells = LIGHT_PLANES.witness.side;
    for (const plant of plants) {
      const column = Math.floor((plant.x / LIGHT_SQUARE_METRES - ix) * cells);
      const row = Math.floor((plant.z / LIGHT_SQUARE_METRES - iz) * cells);
      if (column < 0 || row < 0 || column >= cells || row >= cells) continue;
      planes.witness[row * cells + column] = PLANT_MARK;
    }
    return {
      ix,
      iz,
      buildings: 0,
      planes,
      floor: new Int16Array(LIGHT_FLOOR_SIDE ** 2).fill(
        Math.round(floor / LIGHT_FLOOR_STEP_METRES),
      ),
    };
  });
}

/**
 * #1523 — the wooded frame drawn with the firs' depth pre-pass (the product),
 * without it (the reference, the firs as they were), and with the EQUAL depth
 * test and no pre-pass (the control), each read back whole, with the frame's
 * non-empty draw calls counted in the first two.
 */
export interface FirPrepassMeasurement {
  readonly measured: boolean;
  /** The largest difference in any channel of any pixel, pre-pass against reference. */
  readonly largest: number;
  /** How many pixels differ from the reference in any channel at all, with the pre-pass. */
  readonly differing: number;
  /** How many pixels the control moves past {@link SURFACE_CONTROL_STEP} from the reference. */
  readonly unprepared: number;
  /** The frame's non-empty draw calls with the pre-pass, and without it. */
  readonly calls: number;
  readonly callsWithout: number;
  /** How many pixels the frame has. */
  readonly pixels: number;
}

const NO_FIR_PREPASS: FirPrepassMeasurement = {
  measured: false,
  largest: 0,
  differing: 0,
  unprepared: 0,
  calls: 0,
  callsWithout: 0,
  pixels: 0,
};

/** Has `view` hold no window of shade: the surfaces built again, which leaves one with nothing baked — #4758. */
function shadeForgotten(view: GameView): void {
  realisticSurfacesOf(view, { ...SURFACES_DRAWN, shade: false });
  realisticSurfacesOf(view, SURFACES_DRAWN);
}

/**
 * Draws `frame` until the window of shade is baked for it — #4758: one frame
 * where this page bakes it whole, and one a piece in the firs' probe, which is
 * what holds this wait (#4915).
 */
function shadeBakedFor(
  view: GameView,
  frame: SceneFrame,
  size: { readonly width: number; readonly height: number },
): void {
  const ready = (): boolean =>
    shadeWindowOf(view)?.schedule.ready(frame.camera, frame.world.sun) ?? false;
  atASixteenth(view, size, () => {
    for (let piece = 0; piece < SHADE_PIECES.length && !ready(); piece += 1) view.render(frame);
  });
}

/**
 * Leaves `view` with nothing in it but `frame` — #4758. A probe that compares
 * reads of one frame begins with this, whatever the probe before drew.
 *
 * Two things in a picture come from the frames before it, and either makes
 * two reads of one frame differ: the window of shade, and the trees' levels.
 * ⚠️ **On this page it was the trees.** Every bake here was whole on its frame
 * (`shadeBakedWhole`; since #4915 not the firs' probe's), but a tree drawn after a frame that held OTHER trees
 * starts as its impostor and walks in over ten frames; after a frame with none
 * it starts where it belongs (`tree-levels.ts` §`TreeHandOver`). So a probe
 * that ended on a wooded frame moved the firs' check by 185 levels, and one
 * that ended on a bare frame did not. Hence the bare frame, then the bake,
 * which `frame`'s own plants are the casters of.
 */
function settledOn(
  view: GameView,
  frame: SceneFrame,
  size: { readonly width: number; readonly height: number },
): void {
  drawnUnread(view, { ...frame, scatter: [] }, 1, size);
  shadeForgotten(view);
  shadeBakedFor(view, frame, size);
}

/**
 * Leaves `view` as the worst a probe can — #4758: another scene's trees drawn
 * last, and the surfaces built again since, so that no window of shade is
 * baked. For the probe after it to be read in spite of.
 */
function leftUnsettled(
  view: GameView,
  other: SceneFrame,
  size: { readonly width: number; readonly height: number },
): void {
  drawnUnread(view, other, 1, size);
  shadeForgotten(view);
}

/** @see FirPrepassMeasurement */
function firPrepassProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  frame: SceneFrame,
  size: { readonly width: number; readonly height: number },
): FirPrepassMeasurement {
  const whole = (mode: DepthPrepassMode): Uint8Array => {
    firDepthPrepassOf(view, mode);
    view.render(frame);
    view.render(frame);
    return readRegion(gl, 0, 0, canvas.width, canvas.height);
  };
  const callsOf = (mode: DepthPrepassMode): number => {
    let calls = 0;
    firDepthPrepassOf(view, mode);
    view.render(frame);
    countingNonEmptyDrawCalls((counted) => {
      view.render(frame);
      calls = counted();
    });
    return calls;
  };
  settledOn(view, frame, size);
  const reference = whole('off');
  const callsWithout = callsOf('off');
  const control = whole('unprepared');
  // Last, so every probe after this one draws the product's firs.
  const calls = callsOf('drawn');
  const drawn = whole('drawn');
  let largest = 0;
  let differing = 0;
  let unprepared = 0;
  for (let at = 0; at < reference.length; at += 4) {
    let here = 0;
    let moved = 0;
    for (let channel = 0; channel < 3; channel += 1) {
      const was = reference[at + channel] ?? 0;
      here = Math.max(here, Math.abs((drawn[at + channel] ?? 0) - was));
      moved += Math.abs((control[at + channel] ?? 0) - was);
    }
    largest = Math.max(largest, here);
    if (here > 0) differing += 1;
    if (moved > SURFACE_CONTROL_STEP) unprepared += 1;
  }
  return {
    measured: true,
    largest,
    differing,
    unprepared,
    calls,
    callsWithout,
    pixels: reference.length / 4,
  };
}

/**
 * #1534 — the realistic vegetation a frame beside a village drew, read back out
 * of its instanced meshes and held against every piece of the village's ground
 * (`settlements.ts` §`SettlementFootprint`): with the rule, and — the control —
 * with the ground left wooded, as every frame was before #1534.
 */
export interface SettlementClearingMeasurement {
  readonly measured: boolean;
  /** How many pieces of settlement ground the frame's stretch holds. */
  readonly pieces: number;
  /** Trees, shrubs and rocks drawn, and how many of them on settlement ground. */
  readonly drawn: number;
  readonly onGround: number;
  /** The same, with the ground left wooded. */
  readonly woodedDrawn: number;
  readonly woodedOnGround: number;
  /**
   * #3319: the street trees drawn on that ground with the rule — a village's
   * pavement is planted, on its ground by design, so they are counted here and
   * not in {@link onGround}.
   */
  readonly streetOnGround: number;
}

const NO_SETTLEMENT_CLEARING: SettlementClearingMeasurement = {
  measured: false,
  pieces: 0,
  drawn: 0,
  onGround: 0,
  woodedDrawn: 0,
  woodedOnGround: 0,
  streetOnGround: 0,
};

/**
 * Where on `valleyRoute` the rider stands for {@link settlementClearingProbe}:
 * 80 m short of its second village, looking into it. Measured: that village
 * runs from about 1 900 m to 2 100 m, and with its ground left wooded the
 * frame there carries dozens of trees and shrubs on it.
 */
const SETTLEMENT_PROBE_DISTANCE = 1_820;

/** @see SettlementClearingMeasurement */
function settlementClearingProbe(
  view: GameView,
  riding: (
    profile: ReturnType<typeof northRoute>,
    distance: number,
    build?: FrameBuild,
  ) => SceneFrame,
): SettlementClearingMeasurement {
  const profile = valleyRoute();
  const origin = corridorOrigin(profile);
  const pieces = settlementFootprintsAt(
    profile,
    origin,
    scatterSeed(profile),
    0,
    profile.totalDistance,
  );
  const read = (build: FrameBuild): { drawn: number; onGround: number; streetOnGround: number } => {
    const frame = riding(profile, SETTLEMENT_PROBE_DISTANCE, build);
    // Twice, so the trees' hand-over between levels has settled.
    view.render(frame);
    view.render(frame);
    const places = realisticVegetationPlacesOf(view);
    // #3319: a drawn instance standing where one of the frame's street trees
    // does is that tree, read back off its matrix to well inside 5 cm.
    const streetTrees = frame.scatter.filter((item) => item.setting === 'street');
    const isStreetTree = (place: { readonly x: number; readonly z: number }): boolean =>
      streetTrees.some((tree) => Math.hypot(tree.x - place.x, tree.z - place.z) < 0.05);
    const onGround = places.filter((place) =>
      pieces.some((piece) => onSettlementGround(place, piece)),
    );
    return {
      drawn: places.length,
      onGround: onGround.filter((place) => !isStreetTree(place)).length,
      streetOnGround: onGround.filter(isStreetTree).length,
    };
  };
  const cleared = read(sceneFrame);
  const wooded = read((input) => sceneFrame({ ...input, settlementsWooded: true }));
  return {
    measured: true,
    pieces: pieces.length,
    drawn: cleared.drawn,
    onGround: cleared.onGround,
    woodedDrawn: wooded.drawn,
    woodedOnGround: wooded.onGround,
    streetOnGround: cleared.streetOnGround,
  };
}

/**
 * How many squares of level grass are read, each at least three squares' width
 * from the others: their range is the grass-to-grass spread.
 */
const SQUARES_READ = 8;

/** The side of a square {@link groundBlendProbe} reads, in pixels. */
const BLEND_WINDOW = 9;

/** Where on #458's hill the probe stands: on its 10 % climb. */
const BLEND_PROBE_DISTANCE = 520;

/** How far from the steep ground {@link groundBlendProbe}'s camera stands, and how far above it. */
const BLEND_PROBE_STAND_METRES = 14;
const BLEND_PROBE_RISE_METRES = 4;

/**
 * #458's hill seen from above its steepest ground near the rider — the frame
 * {@link groundBlendProbe} reads, and #1523's {@link surfaceBoundsProbe} too;
 * `undefined` where the hill has no ground past 45°.
 */
function steepBankFrame(
  riding: (profile: ReturnType<typeof northRoute>, distance: number) => SceneFrame,
): SceneFrame | undefined {
  const ridden = riding(hillRoute(), BLEND_PROBE_DISTANCE);
  // ⚠️ **Turned to face the steepest ground, and raised**, measured: from the
  // chase camera on this climb the only ground past 40° is 40 m or more off
  // the road, a strip 20 rows high at the horizon with no 9-pixel square
  // wholly inside it. So the camera is stood {@link BLEND_PROBE_STAND_METRES}
  // from the steep vertex nearest the rider, looking at it from above.
  const mesh = ridden.terrain.mesh;
  let steep = -1;
  let best = Number.POSITIVE_INFINITY;
  for (let vertex = 0; vertex < mesh.normals.length / 3; vertex += 1) {
    if ((mesh.normals[vertex * 3 + 1] ?? 1) > Math.cos((45 * Math.PI) / 180)) continue;
    const apart = Math.hypot(
      (mesh.vertices[vertex * 3] ?? 0) - ridden.camera.x,
      (mesh.vertices[vertex * 3 + 2] ?? 0) - ridden.camera.z,
    );
    if (apart < best) {
      best = apart;
      steep = vertex;
    }
  }
  if (steep < 0) return undefined;
  const at = {
    x: mesh.vertices[steep * 3] ?? 0,
    y: mesh.vertices[steep * 3 + 1] ?? 0,
    z: mesh.vertices[steep * 3 + 2] ?? 0,
  };
  const towardX = at.x - ridden.camera.x;
  const towardZ = at.z - ridden.camera.z;
  const toward = Math.hypot(towardX, towardZ) || 1;
  const headingX = towardX / toward;
  const headingZ = towardZ / toward;
  return {
    ...ridden,
    markers: [],
    scatter: [],
    camera: {
      ...ridden.camera,
      x: at.x - headingX * BLEND_PROBE_STAND_METRES,
      z: at.z - headingZ * BLEND_PROBE_STAND_METRES,
      headingX,
      headingZ,
      eyeRoadY: at.y + BLEND_PROBE_RISE_METRES,
      targetRoadY: at.y,
    },
  };
}

/** @see GroundBlendMeasurement */
function groundBlendProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  riding: (profile: ReturnType<typeof northRoute>, distance: number) => SceneFrame,
): GroundBlendMeasurement {
  const frame = steepBankFrame(riding);
  if (frame === undefined) return { ...NO_GROUND_BLEND, measured: true };
  const bare: SceneFrame = {
    ...frame,
    terrain: {
      ...frame.terrain,
      mesh: { ...frame.terrain.mesh, indices: new Uint32Array(0) },
    },
  };
  const whole = (scene: SceneFrame): Uint8Array => {
    view.render(scene);
    view.render(scene);
    return readRegion(gl, 0, 0, canvas.width, canvas.height);
  };
  const noGround = whole(bare);
  const drawn = whole(frame);
  groundBlendOf(view, 1, 0, 1);
  const rockless = whole(frame);
  groundBlendOf(view, 0, 0, 1);
  const bareGrass = whole(frame);
  // #1274: every blend on, and the crag alone off — the bank in the scree's
  // photograph, as it was drawn before.
  groundBlendOf(view, 1, 1, 1, 0);
  const cragless = whole(frame);
  // And the control: the rock off, with the crag off as well. `rockless` is
  // the same frame with the crag ON, and the two must be one picture.
  groundBlendOf(view, 1, 0, 1, 0);
  const rocklessCragless = whole(frame);
  groundBlendOf(view, 1, 1, 1);
  const width = canvas.width;
  const differs = (a: Uint8Array, b: Uint8Array, at: number): boolean =>
    Math.abs((a[at] ?? 0) - (b[at] ?? 0)) +
      Math.abs((a[at + 1] ?? 0) - (b[at + 1] ?? 0)) +
      Math.abs((a[at + 2] ?? 0) - (b[at + 2] ?? 0)) >
    3;
  let rockPixels = 0;
  let cragPixels = 0;
  let cragWithoutRock = 0;
  const rock = new Uint8Array(width * canvas.height);
  const grass = new Uint8Array(width * canvas.height);
  for (let pixel = 0; pixel < rock.length; pixel += 1) {
    const at = pixel * 4;
    const ground = differs(drawn, noGround, at);
    if (ground && differs(drawn, rockless, at)) {
      rock[pixel] = 1;
      rockPixels += 1;
      if (differs(drawn, cragless, at)) cragPixels += 1;
    }
    if (ground && !differs(drawn, rockless, at) && !differs(drawn, bareGrass, at)) grass[pixel] = 1;
    // Exactly, with no allowance: no share of the slope's rock is no crag.
    if (
      rockless[at] !== rocklessCragless[at] ||
      rockless[at + 1] !== rocklessCragless[at + 1] ||
      rockless[at + 2] !== rocklessCragless[at + 2]
    ) {
      cragWithoutRock += 1;
    }
  }
  const whollyIn = (mask: Uint8Array, x: number, y: number): boolean => {
    for (let dy = 0; dy < BLEND_WINDOW; dy += 1) {
      for (let dx = 0; dx < BLEND_WINDOW; dx += 1) {
        if (mask[(y + dy) * width + x + dx] !== 1) return false;
      }
    }
    return true;
  };
  const banks: [number, number][] = [];
  const levels: [number, number][] = [];
  for (let y = 0; y + BLEND_WINDOW < canvas.height; y += 3) {
    for (let x = 0; x + BLEND_WINDOW < width; x += 3) {
      if (whollyIn(rock, x, y)) banks.push([x, y]);
      else if (whollyIn(grass, x, y)) levels.push([x, y]);
    }
  }
  const contrast = (pixels: Uint8Array, [x, y]: readonly [number, number]): number => {
    const values: number[] = [];
    for (let dy = 0; dy < BLEND_WINDOW; dy += 1) {
      for (let dx = 0; dx < BLEND_WINDOW; dx += 1) {
        const at = ((y + dy) * width + x + dx) * 4;
        values.push(relativeLuminanceOf(pixels[at] ?? 0, pixels[at + 1] ?? 0, pixels[at + 2] ?? 0));
      }
    }
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    if (!(mean > 0)) return 0;
    return values.reduce((sum, value) => sum + (value / mean - 1) ** 2, 0) / values.length;
  };
  // The level squares are those nearest the row of the bank's nearest square,
  // the lowest in the frame, which is the first found.
  const bank = banks[0];
  if (bank === undefined || levels.length < 2) {
    return {
      ...NO_GROUND_BLEND,
      measured: true,
      rockPixels,
      bankSquares: banks.length,
      cragPixels,
      cragWithoutRock,
    };
  }
  const byRow = [...levels].sort(
    (a, b) => Math.abs(a[1] - bank[1]) - Math.abs(b[1] - bank[1]) || a[0] - b[0],
  );
  /** The first of `squares` that stand clear of each other. */
  const apart = (
    squares: readonly (readonly [number, number])[],
  ): (readonly [number, number])[] => {
    const chosen: (readonly [number, number])[] = [];
    for (const square of squares) {
      if (chosen.length >= SQUARES_READ) break;
      if (
        chosen.every(
          (other) =>
            Math.max(Math.abs(other[0] - square[0]), Math.abs(other[1] - square[1])) >=
            BLEND_WINDOW * 3,
        )
      ) {
        chosen.push(square);
      }
    }
    return chosen;
  };
  const chosen = apart(byRow);
  const bankIn = (pixels: Uint8Array): number => {
    const read = banks.map((square) => contrast(pixels, square)).sort((a, b) => a - b);
    return read[Math.floor(read.length / 2)] ?? Number.NaN;
  };
  return {
    measured: true,
    rockPixels,
    bankSquares: banks.length,
    bank: bankIn(drawn),
    levels: chosen.map((square) => contrast(drawn, square)),
    bankControl: bankIn(rockless),
    levelsControl: chosen.map((square) => contrast(rockless, square)),
    bankScree: bankIn(cragless),
    cragPixels,
    cragWithoutRock,
  };
}

/**
 * #630, in two parts.
 *
 * 1. **The far band's light.** One broadleaf tree 24 m up a view turned so
 *    the world's sun is square to its right, drawn as an impostor behind
 *    eight nearer trees that take the full and middle meshes, at
 *    {@link IMPOSTOR_TURNS} turns of the tree. The tree's pixels are split at the
 *    middle of their extent, and the mean relative luminance of each half is
 *    summed over the turns: the sun's side and the shade's side, as the ride
 *    draws it, in an even light (the control), and — #5002 — as its own full
 *    mesh, which it is when it was there before the eight.
 * 2. **The breeze.** One tree 12 m ahead at the top rung, a full mesh, with no
 *    water in the frame (whose ripples run on the same clock): the pixels
 *    that differ between the ride at two times, and — the control — between
 *    two draws at the same time.
 * 3. **The sun behind a near tree** — #4981. The same tree 14 m ahead of a view
 *    turned straight toward the sun, and of one turned straight away from it:
 *    the mean byte brightness of its crown where it stands above the middle
 *    row, clear of the ground, its blob and most of its trunk.
 */
export interface FoliageMeasurement {
  readonly measured: boolean;
  readonly sunSide: number;
  readonly shadeSide: number;
  readonly sunSideUnlit: number;
  readonly shadeSideUnlit: number;
  /** #5002: the same two sides of the same tree drawn as its own full mesh. */
  readonly sunSideMesh: number;
  readonly shadeSideMesh: number;
  readonly meshPixels: number;
  /** How many of the impostor tree's pixels were read, summed over the turns. */
  readonly impostorPixels: number;
  readonly treePixels: number;
  readonly swayChanged: number;
  readonly heldChanged: number;
  /** #4981: the crown's mean brightness, 0 to 255, with the sun behind it and with the sun on it. */
  readonly crownAgainstSun: number;
  readonly crownInSun: number;
  /** The fewer of the crown pixels the two were read off. */
  readonly crownPixels: number;
}

const NO_FOLIAGE: FoliageMeasurement = {
  measured: false,
  sunSide: 0,
  shadeSide: 0,
  sunSideUnlit: 0,
  shadeSideUnlit: 0,
  sunSideMesh: 0,
  shadeSideMesh: 0,
  meshPixels: 0,
  impostorPixels: 0,
  treePixels: 0,
  swayChanged: 0,
  heldChanged: 0,
  crownAgainstSun: 0,
  crownInSun: 0,
  crownPixels: 0,
};

/**
 * How many turns of the tree the far band is read at: **4**, a quarter turn
 * apart — four of the strip's eight views, symmetric about the tree, so the
 * script's sun is on each side as often as the other.
 */
const IMPOSTOR_TURNS = 4;

/** @see FoliageMeasurement */
function foliageProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: { readonly width: number; readonly height: number },
  riding: (profile: ReturnType<typeof northRoute>, distance: number) => SceneFrame,
): FoliageMeasurement {
  const base = riding(
    northRoute(2_000, () => 10),
    400,
  );
  const noWater = (frame: SceneFrame): SceneFrame => ({
    ...frame,
    markers: [],
    water: {
      ...frame.water,
      surface: { ...frame.water.surface, indices: new Uint32Array(0) },
      bridges: [],
    },
  });
  // 1. The far band. The view turned so the sun is on the right.
  const sun = base.world.sun;
  const flat = Math.hypot(sun.x, sun.z) || 1;
  const headingX = sun.z / flat;
  const headingZ = -sun.x / flat;
  const turned: SceneFrame = noWater({
    ...base,
    camera: { ...base.camera, headingX, headingZ },
  });
  const treeAt = (ahead: number, rotation: number): ScatterItem => ({
    kind: 'tree-broadleaf',
    x: turned.camera.x + headingX * ahead,
    y: turned.camera.y,
    z: turned.camera.z + headingZ * ahead,
    rotation,
    scale: 1,
    variant: 0,
  });
  // ⚠️ **On the product's own view, with the product's own levels**: the far
  // tree is drawn as an impostor because eight trees nearer to the rider take
  // every full and middle mesh there is (`REALISTIC_TREE_LEVELS`: 2 and 6),
  // standing at the frame's edges and in both frames compared, so the
  // difference between them is the far tree alone. #870's first CI run built
  // a view of its own for this, at 20 s: its environment map and every
  // realistic program compiled a second time.
  const nearer: ScatterItem[] = [9, 10, 11, 12, 13, 14, 15].map((ahead, index) => ({
    kind: 'tree-broadleaf',
    x: turned.camera.x + headingX * ahead - (index % 2 === 0 ? 1 : -1) * 7 * headingZ,
    y: turned.camera.y,
    z: turned.camera.z + headingZ * ahead + (index % 2 === 0 ? 1 : -1) * 7 * headingX,
    rotation: 0,
    scale: 1,
    variant: 1,
  }));
  // And one more, as far from the rider as the far tree but well to its left:
  // the eighth, which leaves the far tree no mesh to be.
  const aside = 10;
  nearer.push({
    kind: 'tree-broadleaf',
    x: turned.camera.x + headingX * Math.sqrt(24 ** 2 - aside ** 2) + aside * headingZ,
    y: turned.camera.y,
    z: turned.camera.z + headingZ * Math.sqrt(24 ** 2 - aside ** 2) - aside * headingX,
    rotation: 0,
    scale: 1,
    variant: 1,
  });
  const ranks = REALISTIC_TREE_LEVELS.near + REALISTIC_TREE_LEVELS.middle;
  if (nearer.length < ranks)
    throw new Error('#630: too few nearer trees to make the far one an impostor');
  const settled = (
    target: GameView,
    context: WebGL2RenderingContext,
    frame: SceneFrame,
    renders = 11,
  ): Uint8Array => {
    for (let at = 0; at < renders; at += 1) target.render(frame);
    return readRegion(context, 0, 0, canvas.width, canvas.height);
  };
  const width = canvas.width;
  /** The mean relative luminance of a picture's pixels either side of a column. */
  const halves = (
    picture: Uint8Array,
    tree: readonly number[],
    middle: number,
  ): { right: number; left: number } => {
    let right = 0;
    let rightCount = 0;
    let left = 0;
    let leftCount = 0;
    for (const pixel of tree) {
      const at = pixel * 4;
      const luminance = relativeLuminanceOf(
        picture[at] ?? 0,
        picture[at + 1] ?? 0,
        picture[at + 2] ?? 0,
      );
      if (pixel % width > middle) {
        right += luminance;
        rightCount += 1;
      } else {
        left += luminance;
        leftCount += 1;
      }
    }
    return {
      right: rightCount === 0 ? 0 : right / rightCount,
      left: leftCount === 0 ? 0 : left / leftCount,
    };
  };
  // Without the ground blobs (#620): a tree's blob lies on its shade side,
  // thrown from the same sun, and would read as the tree's own shading.
  showGroundBlobsOf(view, false);
  /**
   * The tree's pixels in a picture, against the same frame without it, and the
   * middle of their extent: in the middle third of the picture, where none of
   * the nearer trees is.
   */
  const treeIn = (picture: Uint8Array, bare: Uint8Array) => {
    let low = width;
    let high = -1;
    const pixels: number[] = [];
    for (let pixel = 0; pixel < picture.length / 4; pixel += 1) {
      if (Math.abs((pixel % width) - width / 2) > width / 6) continue;
      const at = pixel * 4;
      if (
        Math.abs((picture[at] ?? 0) - (bare[at] ?? 0)) +
          Math.abs((picture[at + 1] ?? 0) - (bare[at + 1] ?? 0)) +
          Math.abs((picture[at + 2] ?? 0) - (bare[at + 2] ?? 0)) >
        6
      ) {
        pixels.push(pixel);
        low = Math.min(low, pixel % width);
        high = Math.max(high, pixel % width);
      }
    }
    return { pixels, middle: (low + high) / 2 };
  };
  const lit = { sun: 0, shade: 0, pixels: 0 };
  const unlit = { sun: 0, shade: 0 };
  const mesh = { sun: 0, shade: 0, pixels: 0 };
  try {
    const empty = settled(view, gl, { ...turned, scatter: nearer });
    const farAt = (turn: number): ScatterItem => treeAt(24, (turn * 2 * Math.PI) / IMPOSTOR_TURNS);
    for (let turn = 0; turn < IMPOSTOR_TURNS; turn += 1) {
      // Settled once, when the far tree first takes its rank; a turn of the
      // same tree moves no rank. The unlit strip is one more draw of the SAME
      // frame, a uniform apart, so the tree's pixels are the same pixels.
      const frame: SceneFrame = { ...turned, scatter: [...nearer, farAt(turn)] };
      const drawn = settled(view, gl, frame, turn === 0 ? 11 : 2);
      impostorsLitOf(false);
      const plain = settled(view, gl, frame, 1);
      impostorsLitOf(true);
      const tree = treeIn(drawn, empty);
      // The sun is on the right: the right half is its side.
      const litHalves = halves(drawn, tree.pixels, tree.middle);
      const plainHalves = halves(plain, tree.pixels, tree.middle);
      lit.sun += litHalves.right / IMPOSTOR_TURNS;
      lit.shade += litHalves.left / IMPOSTOR_TURNS;
      unlit.sun += plainHalves.right / IMPOSTOR_TURNS;
      unlit.shade += plainHalves.left / IMPOSTOR_TURNS;
      lit.pixels += tree.pixels.length;
    }
    // #5002: and as its own mesh, in the same light: a tree that has the full
    // mesh keeps it when nearer ones come, so it is drawn alone first.
    settled(view, gl, { ...turned, scatter: [] }, 1);
    settled(view, gl, { ...turned, scatter: [farAt(0)] }, 1);
    for (let turn = 0; turn < IMPOSTOR_TURNS; turn += 1) {
      const frame: SceneFrame = { ...turned, scatter: [...nearer, farAt(turn)] };
      const drawn = settled(view, gl, frame, 2);
      const tree = treeIn(drawn, empty);
      const meshHalves = halves(drawn, tree.pixels, tree.middle);
      mesh.sun += meshHalves.right / IMPOSTOR_TURNS;
      mesh.shade += meshHalves.left / IMPOSTOR_TURNS;
      mesh.pixels += tree.pixels.length;
    }
  } finally {
    impostorsLitOf(true);
    showGroundBlobsOf(view, true);
  }

  // 2. The breeze, on the product's own view.
  const near = noWater(
    riding(
      northRoute(2_000, () => 10),
      400,
    ),
  );
  const oneTree: SceneFrame = {
    ...near,
    scatter: [
      {
        kind: 'tree-broadleaf',
        ...onTheRoad(near, 14, -6),
        rotation: 0.3,
        scale: 1,
        variant: 0,
      },
    ],
  };
  const at = (seconds: number): SceneFrame => ({
    ...oneTree,
    water: { ...oneTree.water, seconds },
  });
  // The tree's hand-over settles once, on the first frame that holds it; the
  // same tree at another ride time is the same rank and level.
  const empty = settled(view, gl, { ...at(10), scatter: [] }, 2);
  const first = settled(view, gl, at(10));
  const later = settled(view, gl, at(11.3), 2);
  const again = settled(view, gl, at(10), 2);

  // 3. The sun behind the same tree, and on it.
  /** The crown's mean brightness, the view turned toward the sun (1) or away from it (−1). */
  const crownToward = (toward: 1 | -1): { readonly mean: number; readonly pixels: number } => {
    const [x, z] = [(toward * sun.x) / flat, (toward * sun.z) / flat];
    const bare = noWater({
      ...base,
      camera: { ...base.camera, headingX: x, headingZ: z },
      scatter: [],
    });
    const tree: ScatterItem = {
      kind: 'tree-broadleaf',
      x: bare.camera.x + x * 14,
      y: bare.camera.y,
      z: bare.camera.z + z * 14,
      rotation: 0.3,
      scale: 1,
      variant: 0,
    };
    const without = settled(view, gl, bare, 2);
    const drawn = settled(view, gl, { ...bare, scatter: [tree] });
    let sum = 0;
    let pixels = 0;
    // `readPixels` counts its rows from the bottom: the upper half of the frame.
    for (let at = width * Math.ceil(canvas.height / 2) * 4; at < drawn.length; at += 4) {
      const [red, green, blue] = [drawn[at] ?? 0, drawn[at + 1] ?? 0, drawn[at + 2] ?? 0];
      const moved =
        Math.abs(red - (without[at] ?? 0)) +
        Math.abs(green - (without[at + 1] ?? 0)) +
        Math.abs(blue - (without[at + 2] ?? 0));
      if (moved <= 6) continue;
      sum += 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      pixels += 1;
    }
    return { mean: pixels === 0 ? 0 : sum / pixels, pixels };
  };
  const [against, inSun] = [crownToward(1), crownToward(-1)];
  return {
    measured: true,
    crownAgainstSun: against.mean,
    crownInSun: inSun.mean,
    crownPixels: Math.min(against.pixels, inSun.pixels),
    sunSide: lit.sun,
    shadeSide: lit.shade,
    sunSideUnlit: unlit.sun,
    shadeSideUnlit: unlit.shade,
    sunSideMesh: mesh.sun,
    shadeSideMesh: mesh.shade,
    meshPixels: mesh.pixels,
    impostorPixels: lit.pixels,
    treePixels: pixelsChanged(first, empty),
    swayChanged: pixelsChanged(first, later),
    heldChanged: pixelsChanged(first, again),
  };
}

/**
 * A finish gantry 30 m ahead, on a level road due north — #679. A strip of
 * the drawing buffer aimed from geometry at the middle of its banner is read
 * for its lettering: the variance of relative luminance over the strip's
 * mean, and its mean colour. Then the same frame with the gantries off (the
 * first control: the strip must read what is behind), and the draw calls and
 * triangles the gantries add there and — the second control — half-way along
 * the route, out of reach of every line.
 */
export interface GantryMeasurement {
  readonly measured: boolean;
  /** Whether the finish was in the frame's lines at all. */
  readonly inReach: boolean;
  readonly lettering: number;
  readonly letteringOff: number;
  readonly mean: readonly number[];
  readonly meanOff: readonly number[];
  /** Draw calls and triangles the gantries add, near the line and mid-route. */
  readonly callsNear: number;
  readonly trianglesNear: number;
  readonly callsMiddle: number;
  readonly trianglesMiddle: number;
  /** What the belt drew near the line: boxes and banners. */
  readonly boxes: number;
  readonly banners: number;
}

const NO_GANTRY: GantryMeasurement = {
  measured: false,
  inReach: false,
  lettering: 0,
  letteringOff: 0,
  mean: [],
  meanOff: [],
  callsNear: 0,
  trianglesNear: 0,
  callsMiddle: 0,
  trianglesMiddle: 0,
  boxes: 0,
  banners: 0,
};

/** The strip read on the banner, in pixels: wide, because the lettering runs across it. */
const BANNER_STRIP = { width: 41, height: 9 } as const;

/** @see GantryMeasurement */
function gantryProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  riding: (profile: ReturnType<typeof northRoute>, distance: number) => SceneFrame,
): GantryMeasurement {
  const route = northRoute(3_000, () => 10);
  const total = route.totalDistance as number;
  const bare = (frame: SceneFrame): SceneFrame => ({ ...frame, markers: [], scatter: [] });
  const near = bare(riding(route, total - 30));
  const middle = bare(riding(route, total / 2));
  const finish = near.lines.find((line) => line.stand.text === FINISH_WORD);
  if (finish === undefined) return { ...NO_GANTRY, measured: true };
  const place = bannerPlace('gantry');
  // A little above the banner's middle: the main word's row.
  const aim = standPoint(finish, place.across, place.up + place.height * 0.1, place.along);
  const centre = pixelFor(near, canvas, aim);
  const read = (): { contrast: number; mean: number[] } => {
    view.render(near);
    view.render(near);
    const pixels = readRegion(
      gl,
      Math.round(centre.x) - (BANNER_STRIP.width - 1) / 2,
      Math.round(centre.y) - (BANNER_STRIP.height - 1) / 2,
      BANNER_STRIP.width,
      BANNER_STRIP.height,
    );
    const values: number[] = [];
    const mean = [0, 0, 0];
    for (let at = 0; at < pixels.length; at += 4) {
      values.push(relativeLuminanceOf(pixels[at] ?? 0, pixels[at + 1] ?? 0, pixels[at + 2] ?? 0));
      for (let channel = 0; channel < 3; channel += 1) {
        mean[channel] = (mean[channel] ?? 0) + (pixels[at + channel] ?? 0) / (pixels.length / 4);
      }
    }
    const average = values.reduce((sum, value) => sum + value, 0) / values.length;
    const contrast =
      average > 0
        ? values.reduce((sum, value) => sum + (value / average - 1) ** 2, 0) / values.length
        : 0;
    return { contrast, mean };
  };
  const cost = (frame: SceneFrame): { calls: number; triangles: number } => {
    const once = (): { calls: number; triangles: number } => {
      let result = { calls: 0, triangles: 0 };
      view.render(frame);
      countingTriangles((triangles, calls) => {
        view.render(frame);
        result = { calls: calls(), triangles: triangles() };
      });
      return result;
    };
    const on = once();
    gantriesShownOf(view, false);
    const off = once();
    gantriesShownOf(view, true);
    return { calls: on.calls - off.calls, triangles: on.triangles - off.triangles };
  };
  const drawn = read();
  const counts = gantryCountsOf(view);
  gantriesShownOf(view, false);
  let off: ReturnType<typeof read>;
  try {
    off = read();
  } finally {
    gantriesShownOf(view, true);
  }
  const atTheLine = cost(near);
  const midRoute = cost(middle);
  return {
    measured: true,
    inReach: true,
    lettering: drawn.contrast,
    letteringOff: off.contrast,
    mean: drawn.mean,
    meanOff: off.mean,
    callsNear: atTheLine.calls,
    trianglesNear: atTheLine.triangles,
    callsMiddle: midRoute.calls,
    trianglesMiddle: midRoute.triangles,
    boxes: counts.boxes,
    banners: counts.banners,
  };
}

/**
 * The wordmark, read back off the drawing buffer — #966: on the start gate of
 * a loop, 15 m before its lap line, on a billboard the placement rules
 * stood beside a valley road, 15 m ahead of it, and — since #978 — on the
 * FINISH gate of a point-to-point route, 15 m before it, with the start
 * 2 985 m behind and out of reach. Each is read as a strip aimed
 * from geometry at the board's middle, counting the pixels that are the
 * wordmark's lettering ({@link letteringIn}); then the same frames with the
 * boards off — the control: the strip must read what is behind, and no
 * lettering.
 */
export interface LogoMeasurement {
  readonly measured: boolean;
  /** Boards the view drew approaching the gate, the billboard and the finish. */
  readonly gateBoards: number;
  readonly billboardBoards: number;
  /** #978: the finish gate's board — the only board in its frame. */
  readonly finishBoards: number;
  /** Lettering pixels on each strip, the boards drawn and not. */
  readonly gateLettering: number;
  readonly gateLetteringOff: number;
  readonly billboardLettering: number;
  readonly billboardLetteringOff: number;
  readonly finishLettering: number;
  readonly finishLetteringOff: number;
  /** Pixels in each strip, for the counts' denominator. */
  readonly stripPixels: number;
  /** Each strip's mean colour, bytes, the boards drawn — published, not asserted. */
  readonly gateMean: readonly number[];
  readonly billboardMean: readonly number[];
  readonly finishMean: readonly number[];
  /** Draw calls the boards add to the gate's frame. */
  readonly calls: number;
  /**
   * #976: a frame holding the start's AND the finish's boards — a 300 m
   * point-to-point route at its start, both gates in reach — the boards the
   * view drew in it and the draw calls they add: two boards, one call.
   */
  readonly bothGatesBoards: number;
  readonly bothGatesCalls: number;
  /**
   * Which way up the wordmark reads — #966's review: how well a grid read
   * over each board's face correlates with the committed picture, upright,
   * mirrored and upside down. Drawn right, the upright picture must agree
   * best. @see orientationOn
   */
  readonly gateOrientation: OrientationAgreement;
  readonly billboardOrientation: OrientationAgreement;
  /** #978: the finish gate's board, read the same way. */
  readonly finishOrientation: OrientationAgreement;
  /**
   * The control: the gate's board read again with the texture drawn mirrored,
   * then upside down (`wordmarkOrientationOf`) — each must now agree best with
   * the picture turned that way, or the reading could not tell.
   */
  readonly gateOrientationMirrored: OrientationAgreement;
  readonly gateOrientationUpsideDown: OrientationAgreement;
}

/**
 * How well a board's reading agrees with the wordmark each way up: the
 * correlation, −1 to 1, between each grid point's darkness and the picture's
 * share of lettering over that point's cell.
 */
export interface OrientationAgreement {
  readonly upright: number;
  readonly mirrored: number;
  readonly upsideDown: number;
  /** Grid points read on the board, for the shares' denominator. */
  readonly samples: number;
}

const NO_ORIENTATION: OrientationAgreement = { upright: 0, mirrored: 0, upsideDown: 0, samples: 0 };

/**
 * The committed wordmark's lettering, as a mask — #966's review: alpha over
 * half is lettering, the rest is the board. Read by the harness itself from
 * the PNG the stylised world draws (the realistic world's KTX2 is the same
 * picture, encoded), so what the reading is compared with is the artwork
 * rather than anything the renderer decided.
 */
interface WordmarkMask {
  readonly width: number;
  readonly height: number;
  readonly lettering: Uint8Array;
}

let wordmarkMask: WordmarkMask | undefined;

async function loadWordmarkMask(): Promise<WordmarkMask> {
  const image = new Image();
  image.src = gameWordmarkPngUrl;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('#966: no 2D context to read the wordmark with');
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const lettering = new Uint8Array(canvas.width * canvas.height);
  for (let at = 0; at < lettering.length; at += 1) {
    lettering[at] = (data[at * 4 + 3] ?? 0) > 127 ? 1 : 0;
  }
  return { width: canvas.width, height: canvas.height, lettering };
}

/** The grid read over a board's face: across its width, and up its height, inset from each edge. */
const ORIENTATION_GRID = { across: 64, up: 6, insetU: 0.02, insetV: 0.12 } as const;

/**
 * Reads a board's face on a grid and says how well it agrees with the
 * wordmark upright, mirrored and upside down — #966's review. Each grid point
 * `(u, v)` is put in the world on the board's front face (the box's `+z` face:
 * `u` to its `+x`, `v` up, which is how three's `BoxGeometry` lays its
 * coordinates there) and projected, and its darkness is correlated with the
 * picture's share of lettering over the point's cell. A count of dark pixels
 * reads the same share however the texture is turned; a correlation does not.
 * The picture is sampled at `(u, 1 − v)` from its top, as the PNG's `flipY`
 * and the KTX2's `bottom-left` both mean.
 */
function orientationOn(
  gl: WebGL2RenderingContext,
  frame: SceneFrame,
  canvas: HTMLCanvasElement,
  place: LogoPlace,
): OrientationAgreement {
  const mask = wordmarkMask;
  if (mask === undefined) return NO_ORIENTATION;
  const points: { u: number; v: number; x: number; y: number }[] = [];
  for (let column = 0; column < ORIENTATION_GRID.across; column += 1) {
    for (let row = 0; row < ORIENTATION_GRID.up; row += 1) {
      const u =
        ORIENTATION_GRID.insetU +
        ((1 - 2 * ORIENTATION_GRID.insetU) * (column + 0.5)) / ORIENTATION_GRID.across;
      const v =
        ORIENTATION_GRID.insetV +
        ((1 - 2 * ORIENTATION_GRID.insetV) * (row + 0.5)) / ORIENTATION_GRID.up;
      const across = (u - 0.5) * LOGO_BOARD_WIDTH_METRES;
      const out = LOGO_BOARD_DEPTH_METRES / 2;
      const at = pixelFor(frame, canvas, {
        x: place.x + place.acrossX * across + place.faceX * out,
        y: place.y + BILLBOARD_BOARD_BOTTOM_METRES + v * LOGO_BOARD_HEIGHT_METRES,
        z: place.z + place.acrossZ * across + place.faceZ * out,
      });
      points.push({ u, v, x: Math.round(at.x), y: Math.round(at.y) });
    }
  }
  const left = Math.max(0, Math.min(...points.map((each) => each.x)));
  const bottom = Math.max(0, Math.min(...points.map((each) => each.y)));
  const right = Math.min(canvas.width - 1, Math.max(...points.map((each) => each.x)));
  const top = Math.min(canvas.height - 1, Math.max(...points.map((each) => each.y)));
  if (right < left || top < bottom) return NO_ORIENTATION;
  const width = right - left + 1;
  const pixels = readRegion(gl, left, bottom, width, top - bottom + 1);
  const read: { u: number; v: number; luminance: number }[] = [];
  for (const point of points) {
    if (point.x < left || point.x > right || point.y < bottom || point.y > top) continue;
    const at = ((point.y - bottom) * width + (point.x - left)) * 4;
    read.push({
      u: point.u,
      v: point.v,
      luminance: relativeLuminanceOf(pixels[at] ?? 0, pixels[at + 1] ?? 0, pixels[at + 2] ?? 0),
    });
  }
  if (read.length === 0) return NO_ORIENTATION;
  // The picture's share of lettering over each grid point's own cell, so a
  // reading blurred by distance and mipmapping is compared with the picture
  // blurred the same way rather than with one texel.
  const cellU = (1 - 2 * ORIENTATION_GRID.insetU) / ORIENTATION_GRID.across;
  const cellV = (1 - 2 * ORIENTATION_GRID.insetV) / ORIENTATION_GRID.up;
  const coverage = (u: number, v: number): number => {
    const fromColumn = Math.max(0, Math.floor((u - cellU / 2) * mask.width));
    const toColumn = Math.min(mask.width, Math.ceil((u + cellU / 2) * mask.width));
    const fromRow = Math.max(0, Math.floor((1 - v - cellV / 2) * mask.height));
    const toRow = Math.min(mask.height, Math.ceil((1 - v + cellV / 2) * mask.height));
    let sum = 0;
    let count = 0;
    for (let row = fromRow; row < toRow; row += 1) {
      for (let column = fromColumn; column < toColumn; column += 1) {
        sum += mask.lettering[row * mask.width + column] ?? 0;
        count += 1;
      }
    }
    return count === 0 ? 0 : sum / count;
  };
  // Darkness against the face's bright end — its ninetieth percentile, which
  // is the board's white however much of a row is lettering.
  const sorted = read.map((each) => each.luminance).sort((one, other) => one - other);
  const bright = sorted[Math.floor(0.9 * (sorted.length - 1))] ?? 0;
  const darkness = read.map((each) => (bright > 0 ? 1 - each.luminance / bright : 0));
  const correlation = (picture: (u: number, v: number) => number): number => {
    const expected = read.map((each) => picture(each.u, each.v));
    const meanOf = (values: readonly number[]): number =>
      values.reduce((sum, value) => sum + value, 0) / values.length;
    const meanRead = meanOf(darkness);
    const meanExpected = meanOf(expected);
    let product = 0;
    let readSquares = 0;
    let expectedSquares = 0;
    darkness.forEach((value, at) => {
      const one = value - meanRead;
      const other = (expected[at] ?? 0) - meanExpected;
      product += one * other;
      readSquares += one * one;
      expectedSquares += other * other;
    });
    const scale = Math.sqrt(readSquares * expectedSquares);
    return scale === 0 ? 0 : product / scale;
  };
  return {
    upright: correlation((u, v) => coverage(u, v)),
    mirrored: correlation((u, v) => coverage(1 - u, v)),
    upsideDown: correlation((u, v) => coverage(u, 1 - v)),
    samples: read.length,
  };
}

/** {@link orientationOn} with the view's wordmark drawn one way, and upright again after. */
function orientedReading(
  view: GameView,
  gl: WebGL2RenderingContext,
  frame: SceneFrame,
  canvas: HTMLCanvasElement,
  place: LogoPlace,
  orientation: WordmarkOrientation,
): OrientationAgreement {
  wordmarkOrientationOf(view, orientation);
  try {
    view.render(frame);
    view.render(frame);
    return orientationOn(gl, frame, canvas, place);
  } finally {
    wordmarkOrientationOf(view, 'upright');
  }
}

const NO_LOGO: LogoMeasurement = {
  measured: false,
  gateBoards: 0,
  billboardBoards: 0,
  finishBoards: 0,
  gateLettering: 0,
  gateLetteringOff: 0,
  billboardLettering: 0,
  billboardLetteringOff: 0,
  finishLettering: 0,
  finishLetteringOff: 0,
  stripPixels: 0,
  gateMean: [],
  billboardMean: [],
  finishMean: [],
  calls: 0,
  bothGatesBoards: 0,
  bothGatesCalls: 0,
  gateOrientation: NO_ORIENTATION,
  billboardOrientation: NO_ORIENTATION,
  finishOrientation: NO_ORIENTATION,
  gateOrientationMirrored: NO_ORIENTATION,
  gateOrientationUpsideDown: NO_ORIENTATION,
};

/** The strip read on a board, in pixels: wide, because the wordmark runs across it. */
const LOGO_STRIP = { width: 31, height: 5 } as const;

/**
 * How many pixels of a strip are the wordmark's lettering: darker than half
 * the strip's median luminance. The board is white and most of the strip, so
 * its median is the board's; the lettering is navy, under either world's tone
 * mapping well under half of it (AgX takes the navy's hue but not its
 * darkness). With the boards off the strip is the sky or the ground beyond,
 * neither of which is half as dark as itself anywhere a strip this size reads.
 */
function letteringIn(pixels: Uint8Array): number {
  const values: number[] = [];
  for (let at = 0; at + 3 < pixels.length; at += 4) {
    values.push(relativeLuminanceOf(pixels[at] ?? 0, pixels[at + 1] ?? 0, pixels[at + 2] ?? 0));
  }
  const sorted = [...values].sort((one, other) => one - other);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  return values.filter((value) => value < median / 2).length;
}

/** @see LogoMeasurement */
function logoProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  riding: (profile: ReturnType<typeof northRoute>, distance: number) => SceneFrame,
): LogoMeasurement {
  const bare = (frame: SceneFrame): SceneFrame => ({ ...frame, markers: [], scatter: [] });
  const loop = circuitRoute(500);
  const gateFrame = bare(riding(loop, (loop.totalDistance as number) - 15));
  const gate = gateFrame.lines.find(carriesTheLogo);
  const valley = valleyRoute();
  const placed = billboardsAt(
    valley,
    corridorOrigin(valley),
    scatterSeed(valley),
    0,
    valley.totalDistance,
  )[0];
  if (gate === undefined || placed === undefined) return { ...NO_LOGO, measured: true };
  const boardFrame = bare(riding(valley, placed.along - 15));
  const board = boardFrame.billboards.find((each) => each.along === placed.along);
  if (board === undefined) return { ...NO_LOGO, measured: true };
  // #978: the finish gate of a point-to-point route, the start out of reach —
  // so a board here is the finish's or nothing.
  const straight = northRoute(3_000, () => 0);
  const straightTotal = straight.totalDistance as number;
  const finishFrame = bare(riding(straight, straightTotal - 15));
  const finishLine = finishFrame.lines.find(
    (line) => line.stand.kind === 'gantry' && line.stand.distance === straightTotal,
  );
  if (finishLine === undefined) return { ...NO_LOGO, measured: true };
  const finishAim = gateLogoPlace(finishLine);
  const middle = BILLBOARD_BOARD_BOTTOM_METRES + LOGO_BOARD_HEIGHT_METRES / 2;
  const gateAim = gateLogoPlace(gate);
  const gateCentre = pixelFor(gateFrame, canvas, {
    x: gateAim.x,
    y: gateAim.y + middle,
    z: gateAim.z,
  });
  const boardCentre = pixelFor(boardFrame, canvas, { x: board.x, y: board.y + middle, z: board.z });
  const finishCentre = pixelFor(finishFrame, canvas, {
    x: finishAim.x,
    y: finishAim.y + middle,
    z: finishAim.z,
  });
  const means: number[][] = [];
  const letteringOn = (frame: SceneFrame, centre: { x: number; y: number }): number => {
    view.render(frame);
    view.render(frame);
    const pixels = readRegion(
      gl,
      Math.round(centre.x) - (LOGO_STRIP.width - 1) / 2,
      Math.round(centre.y) - (LOGO_STRIP.height - 1) / 2,
      LOGO_STRIP.width,
      LOGO_STRIP.height,
    );
    const mean = [0, 0, 0];
    for (let at = 0; at + 3 < pixels.length; at += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        mean[channel] = (mean[channel] ?? 0) + (pixels[at + channel] ?? 0) / (pixels.length / 4);
      }
    }
    means.push(mean.map((each) => Math.round(each)));
    return letteringIn(pixels);
  };
  const gateLettering = letteringOn(gateFrame, gateCentre);
  const gateBoards = logoBoardsOf(view);
  const billboardLettering = letteringOn(boardFrame, boardCentre);
  const billboardBoards = logoBoardsOf(view);
  const finishLettering = letteringOn(finishFrame, finishCentre);
  const finishBoards = logoBoardsOf(view);
  // #966's review: which way up, on both boards, and the gate's two controls.
  const billboardPlace = billboardLogoPlace(board);
  const gateOrientation = orientedReading(view, gl, gateFrame, canvas, gateAim, 'upright');
  const billboardOrientation = orientedReading(
    view,
    gl,
    boardFrame,
    canvas,
    billboardPlace,
    'upright',
  );
  const finishOrientation = orientedReading(view, gl, finishFrame, canvas, finishAim, 'upright');
  const gateOrientationMirrored = orientedReading(view, gl, gateFrame, canvas, gateAim, 'mirrored');
  const gateOrientationUpsideDown = orientedReading(
    view,
    gl,
    gateFrame,
    canvas,
    gateAim,
    'upside-down',
  );
  // #976: and a frame with two gate boards in it, the start's and the finish's.
  const short = northRoute(300, () => 0);
  const bothGatesFrame = bare(riding(short, 0));
  view.render(bothGatesFrame);
  const bothGatesBoards = logoBoardsOf(view);
  let calls = 0;
  let bothGatesCalls = 0;
  countingDrawCalls((counted) => {
    const drawnOnAndOff = (frame: SceneFrame): number => {
      logosShownOf(view, true);
      const before = counted();
      view.render(frame);
      const on = counted() - before;
      logosShownOf(view, false);
      const again = counted();
      view.render(frame);
      return on - (counted() - again);
    };
    calls = drawnOnAndOff(gateFrame);
    bothGatesCalls = drawnOnAndOff(bothGatesFrame);
  });
  let gateLetteringOff: number;
  let billboardLetteringOff: number;
  let finishLetteringOff: number;
  try {
    gateLetteringOff = letteringOn(gateFrame, gateCentre);
    billboardLetteringOff = letteringOn(boardFrame, boardCentre);
    finishLetteringOff = letteringOn(finishFrame, finishCentre);
  } finally {
    logosShownOf(view, true);
  }
  return {
    measured: true,
    gateBoards,
    billboardBoards,
    finishBoards,
    gateLettering,
    gateLetteringOff,
    billboardLettering,
    billboardLetteringOff,
    finishLettering,
    finishLetteringOff,
    stripPixels: LOGO_STRIP.width * LOGO_STRIP.height,
    gateMean: means[0] ?? [],
    billboardMean: means[1] ?? [],
    finishMean: means[2] ?? [],
    calls,
    bothGatesBoards,
    bothGatesCalls,
    gateOrientation,
    billboardOrientation,
    finishOrientation,
    gateOrientationMirrored,
    gateOrientationUpsideDown,
  };
}

/** {@link logoProbe} in the stylised world, on a canvas and a view of its own. */
function stylisedLogoProbe(): LogoMeasurement {
  const canvas = document.createElement('canvas');
  canvas.width = 600;
  canvas.height = 400;
  const view = threeGameRenderer.create(canvas, NO_RIDER_SHADOWS);
  view.resize(600, 400);
  const gl = canvas.getContext('webgl2');
  try {
    if (gl === null) return NO_LOGO;
    return logoProbe(view, gl, canvas, (profile, distance) => {
      const start = atStartLine(profile);
      return sceneFrame({
        profile,
        origin: corridorOrigin(profile),
        state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
      });
    });
  } finally {
    view.destroy();
  }
}

/**
 * The stylised world's one texture — #966: what a view uploads when it first
 * draws a gate's wordmark, counted from a frame drawn without it, and
 * the size of every 2D image handed to the GPU meanwhile — with the control: a
 * second view, the boards off, the same frames, which must upload nothing.
 */
export interface StylisedTextureMeasurement {
  readonly measured: boolean;
  readonly created: number;
  /** `width×height` of every 2D texture storage allocated or image uploaded. */
  readonly uploads: readonly string[];
  readonly controlCreated: number;
}

const NO_STYLISED_TEXTURES: StylisedTextureMeasurement = {
  measured: false,
  created: 0,
  uploads: [],
  controlCreated: 0,
};

/** @see StylisedTextureMeasurement */
function stylisedTextureProbe(): StylisedTextureMeasurement {
  const loop = circuitRoute(500);
  const origin = corridorOrigin(loop);
  const start = atStartLine(loop);
  const gateFrame: SceneFrame = {
    ...sceneFrame({
      profile: loop,
      origin,
      state: {
        ...start,
        ride: { ...start.ride, distance: metres((loop.totalDistance as number) - 35) },
      },
    }),
    markers: [],
  };
  const without: SceneFrame = { ...gateFrame, lines: [], billboards: [] };
  const measure = (boardsOn: boolean): { created: number; uploads: string[] } => {
    const canvas = document.createElement('canvas');
    canvas.width = 300;
    canvas.height = 200;
    const uploads: string[] = [];
    let created = 0;
    const gl = WebGL2RenderingContext.prototype;
    /* eslint-disable @typescript-eslint/unbound-method */
    const realStorage = gl.texStorage2D;
    const realImage = gl.texImage2D;
    /* eslint-enable @typescript-eslint/unbound-method */
    let watching = false;
    gl.texStorage2D = function patchedStorage(
      this: WebGL2RenderingContext,
      ...args: Parameters<WebGL2RenderingContext['texStorage2D']>
    ) {
      // #3287: not a `BatchedMesh`'s instance tables. @see countingTextures
      if (watching && !INSTANCE_TABLE_FORMATS.has(args[2])) {
        uploads.push(`${String(args[3])}x${String(args[4])}`);
      }
      realStorage.apply(this, args);
    };
    gl.texImage2D = function patchedImage(this: WebGL2RenderingContext, ...args: unknown[]) {
      if (watching && typeof args[3] === 'number' && typeof args[4] === 'number') {
        uploads.push(`${String(args[3])}x${String(args[4])}`);
      }
      (realImage as (...each: unknown[]) => void).apply(this, args);
    };
    try {
      countingTextures((counted) => {
        const view = threeGameRenderer.create(canvas, NO_RIDER_SHADOWS);
        view.resize(300, 200);
        logosShownOf(view, boardsOn);
        // Baselined on a frame with no gate and no billboard in it: three's
        // own four default textures exist after any first frame.
        view.render(without);
        const baseline = counted();
        watching = true;
        view.render(gateFrame);
        view.render(gateFrame);
        watching = false;
        created = counted() - baseline;
        view.destroy();
      });
    } finally {
      gl.texStorage2D = realStorage;
      gl.texImage2D = realImage;
    }
    return { created, uploads };
  };
  const shown = measure(true);
  const control = measure(false);
  return {
    measured: true,
    created: shown.created,
    uploads: shown.uploads,
    controlCreated: control.created,
  };
}

/** What {@link airProbe} reports when it did not run. */
const NO_AIR: AirMeasurement = {
  measured: false,
  toward: { directional: [0, 0, 0], flattened: [0, 0, 0] },
  away: { directional: [0, 0, 0], flattened: [0, 0, 0] },
  predictedToward: [0, 0, 0],
  predictedAway: [0, 0, 0],
  fogToward: [0, 0, 0],
  fogAway: [0, 0, 0],
  fogFactor: 0,
  valleyFogFactor: 0,
  fogFactorWithoutValley: 0,
  valleyFactor: 0,
  density: 0,
  farAirEase: 0,
  valleyOn: [0, 0, 0],
  valleyOff: [0, 0, 0],
  valleyPredicted: [0, 0, 0],
  skyToward: 0,
  skyAway: 0,
};

const NO_REALISTIC: RealisticMeasurement = {
  measured: false,
  room: NO_ROOM_TRIANGLES,
  lapRaceLight: NO_LAP_RACE_LIGHT,
  air: NO_AIR,
  roadWear: NO_ROAD_WEAR,
  groundBlend: NO_GROUND_BLEND,
  surfacePrograms: NO_SURFACE_PROGRAMS,
  surfaceBounds: NO_SURFACE_BOUNDS,
  surfaceLook: NO_SURFACE_LOOK,
  shade: NO_SHADE,
  distanceFades: NO_DISTANCE_FADES,
  firPrepass: NO_FIR_PREPASS,
  settlementClearing: NO_SETTLEMENT_CLEARING,
  gantry: NO_GANTRY,
  logos: NO_LOGO,
  waterReflection: NO_WATER_REFLECTION,
  edgeSmoothing: [],
  atmosphere: {
    realisticTaught: 0,
    realisticUntaught: 0,
    realisticShared: 0,
    stylisedTaught: 0,
    stylisedFogged: 0,
  },
  textures: NO_TEXTURES,
  streetArrival: NO_STREET_ARRIVAL,
  firstFrameMs: 0,
  fallbackWorld: '',
  failedLoad: { loaded: false, offline: false },
  failedNotice: '',
  loaded: false,
  loadMs: 0,
  drawnWorld: '',
  visibleStandard: 0,
  visibleStandardConstructed: 0,
  visiblePhysical: 0,
  visibleImpostors: 0,
  visibleImpostorsConstructed: 0,
  texturesCreated: 0,
  drawCalls: 0,
  drawCallsWithoutRoad: 0,
  climbLuminance: 0,
  descentLuminance: 0,
  unwornClimbLuminance: 0,
  unwornDescentLuminance: 0,
  levelClimbLuminance: 0,
  levelDescentLuminance: 0,
  crankTurnPixels: 0,
  crankHeldPixels: 0,
  wheelTurn: { turned: 0, held: 0, wholeTurn: 0, steeredTurned: 0 },
  shoulderRock: 0,
  shoulderRockControl: 0,
  riderFade: {
    pixels: 0,
    bot: { faded: 0, whole: 0 },
    rider: { faded: 0, whole: 0 },
    aside: { faded: 0, whole: 0 },
    beside: { faded: 0, whole: 0 },
    riderDrawn: 0,
    frame: { faded: 0, whole: 0 },
  },
  riderFadeCalls: { alone: 0, faded: 0, whole: 0 },
  riderShadow: NO_SHADOW_SHAPE,
  riderShadowControl: NO_SHADOW_SHAPE,
  riderShadowBlack: NO_SHADOW_SHAPE,
  tyreContact: NO_TYRE_CONTACT,
  worldChangedShare: 0,
  foliageOrder: { cut: 0, opaque: 0, cutBeforeOpaque: 0 },
  foliageOrderControl: { cut: 0, opaque: 0, cutBeforeOpaque: 0 },
  foliageOrderChangedPixels: 0,
  skyOrder: {
    backdrops: 0,
    world: 0,
    worldBeforeBackdrop: 0,
    transparent: 0,
    transparentBeforeBackdrop: 0,
  },
  skyOrderControl: {
    backdrops: 0,
    world: 0,
    worldBeforeBackdrop: 0,
    transparent: 0,
    transparentBeforeBackdrop: 0,
  },
  skyOrderChangedPixels: 0,
  textureBiasReducedShare: 0,
  textureBiasTopShare: 0,
  sceneryProbeBudget: 0,
  sceneryDrawnTop: 0,
  sceneryDrawnBudgeted: 0,
  slopedOnTheHill: 0,
  slopedDrawnRealistic: 0,
  afterStepDownWorld: '',
  waterReflectsAfterStepDown: false,
  afterStepDownStandard: 0,
  bridgesWearStone: false,
  bridgesWearStoneAfterStepDown: false,
  realisticFrameMs: 0,
  stylisedFrameMs: 0,
  waterSkyRealistic: [],
  waterSkyStylised: [],
  windowGlass: [],
  windowControl: [],
  windowWall: [],
  pavement: NO_PAVEMENT,
  mappedPavement: NO_MAPPED_PAVEMENT,
  people: NO_PEOPLE_MEASURED,
  sceneryCyclists: NO_SCENERY_CYCLISTS,
  levelling: NO_LEVELLING,
  mappedTown: NO_MAPPED_TOWN,
  mappedFacade: NO_MAPPED_FACADE,
  windowReveal: NO_WINDOW_REVEAL,
  windowRooms: NO_WINDOW_ROOMS,
  overhangShadow: NO_OVERHANG_SHADOW,
  corniceShadow: NO_OVERHANG_PAIR,
  awningShadow: NO_OVERHANG_PAIR,
  weathering: NO_WEATHERING,
  facadeTrim: NO_FACADE_TRIM,
  townEdge: NO_TOWN_EDGE,
  lots: NO_LOTS,
  lotRealism: NO_LOT_REALISM,
  tint: {
    trees: [],
    treesControl: [],
    treePixels: [],
    treeTints: [],
    houses: [],
    housesControl: [],
    houseTints: [],
  },
  grounding: NO_GROUNDING,
  nearSnow: NO_NEAR_SNOW,
  partSnow: { places: [] },
  tread: NO_TREAD,
  kit: NO_KIT,
  horizon: [],
  horizonControl: [],
  horizonColours: { fog: [], foot: [] },
  horizonColoursControl: { fog: [], foot: [] },
  horizonControlExpected: [],
};

const NO_TREES: TreeLevelMeasurement = {
  measured: false,
  drawnWorld: '',
  trianglesSubmitted: 0,
  trianglesHardSwap: 0,
  drawCallsSubmitted: 0,
  drawCallsUnmerged: 0,
  trianglesUnmerged: 0,
  unmergedPixelsChanged: 0,
  pixelsCompared: 0,
  woodedScenery: 0,
  handOver: { out: [], covered: [], changed: [] },
  handOverControl: { out: [], covered: [], changed: [] },
  handOverOffScreenCovered: 0,
  nearestVisibleTriangles: 0,
  nearestVisibleTrianglesControl: 0,
  foliage: NO_FOLIAGE,
  nearFade: NO_NEAR_FADE,
};

/** Relative luminance of an sRGB pixel, WCAG 2.2's own formula. */
function relativeLuminanceOf(red: number, green: number, blue: number): number {
  const linear = (byte: number): number => {
    const channel = byte / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

/** The mean relative luminance of a small square of the drawing buffer around a pixel. */
function meanLuminanceAround(
  gl: WebGL2RenderingContext | WebGLRenderingContext,
  centre: { readonly x: number; readonly y: number },
  half: number,
): number {
  const side = half * 2 + 1;
  const pixels = readRegion(
    gl,
    Math.round(centre.x) - half,
    Math.round(centre.y) - half,
    side,
    side,
  );
  let total = 0;
  for (let at = 0; at < pixels.length; at += 4) {
    total += relativeLuminanceOf(pixels[at] ?? 0, pixels[at + 1] ?? 0, pixels[at + 2] ?? 0);
  }
  return total / (side * side);
}

/**
 * How far above and below a crest the sky and the ridge are read, in pixels:
 * **4 to 9** either side. Clear of the crest's own anti-aliased row and of the
 * interpolation between two ring segments, which bends the drawn crest a
 * pixel or two off the straight chord this probe projects; inside the ring
 * and above the corridor's own ground at every column {@link horizonReadings}
 * reads, measured on 2026-09-26.
 */
const CREST_CLEARANCE_PIXELS = [4, 9] as const;

/**
 * Reads the distant hills in one column of a frame just drawn — #544.
 *
 * ⚠️ **Aimed from the geometry**, like every probe here since #424 (@see
 * inTheFrame): the crest is the ring's own top at that bearing, lifted by
 * the same `realistic-light.ts` §`ridgeLift` `three-renderer.ts`
 * §`HorizonRing.update` draws with when the horizon is the photographed sky's
 * — one function, so the probe and the drawn ridge cannot disagree about where
 * the crest is.
 */
function horizonReading(
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  frame: SceneFrame,
  name: string,
  offAxisDegrees: number,
  lifted: boolean,
): HorizonReading {
  const pose = frame.camera;
  const turn = (offAxisDegrees * Math.PI) / 180;
  const dx = pose.headingX * Math.cos(turn) - pose.headingZ * Math.sin(turn);
  const dz = pose.headingX * Math.sin(turn) + pose.headingZ * Math.cos(turn);
  const bearing = (Math.atan2(dz, dx) + 2 * Math.PI) % (2 * Math.PI);
  const at = (bearing / (2 * Math.PI)) * HORIZON_SEGMENTS;
  const lower = Math.floor(at);
  const horizon = frame.terrain.horizon;
  const floor = lifted
    ? skylineCrestFloor(cameraRig(pose).eye.y, HORIZON_RADIUS_METRES)
    : Number.NEGATIVE_INFINITY;
  const lift = ridgeLift(horizon.tops, floor);
  // #4065: each crest as the ring draws it, lowered where the map's sea runs on.
  const between = (crestLift: number, crestFloor: number): number => {
    const from = horizonTop(horizon, lower, crestLift, crestFloor);
    const to = horizonTop(horizon, lower + 1, crestLift, crestFloor);
    return from + (to - from) * (at - lower);
  };
  const onTheRing = (y: number): { readonly x: number; readonly y: number } =>
    pixelFor(frame, canvas, {
      x: pose.x + dx * HORIZON_RADIUS_METRES,
      y,
      z: pose.z + dz * HORIZON_RADIUS_METRES,
    });
  const crest = onTheRing(between(lift, floor));
  const reliefCrest = onTheRing(between(0, Number.NEGATIVE_INFINITY));
  const [near, far] = CREST_CLEARANCE_PIXELS;
  const band = (rowFrom: number): number => {
    const rows = far - near + 1;
    const pixels = readRegion(gl, Math.round(crest.x), Math.round(rowFrom), 1, rows);
    let total = 0;
    for (let row = 0; row < rows; row += 1) {
      total += relativeLuminanceOf(
        pixels[row * 4] ?? 0,
        pixels[row * 4 + 1] ?? 0,
        pixels[row * 4 + 2] ?? 0,
      );
    }
    return total / rows;
  };
  const beside = onTheRoad(frame, GROUND_PROBE.ahead, GROUND_PROBE.across);
  const scanFrom = Math.round(reliefCrest.y);
  const scanRows = Math.max(1, Math.round(crest.y) + far - scanFrom + 1);
  const scanned = readRegion(gl, Math.round(crest.x), scanFrom, 1, scanRows);
  let darkestAboveRelief = Number.POSITIVE_INFINITY;
  for (let row = 0; row < scanRows; row += 1) {
    darkestAboveRelief = Math.min(
      darkestAboveRelief,
      relativeLuminanceOf(
        scanned[row * 4] ?? 0,
        scanned[row * 4 + 1] ?? 0,
        scanned[row * 4 + 2] ?? 0,
      ),
    );
  }
  return {
    darkestAboveRelief,
    frame: name,
    offAxisDegrees,
    // The drawing buffer's rows count UP, so the sky is above the crest's row.
    sky: band(crest.y + near),
    ridge: band(crest.y - far),
    ground: meanLuminanceAround(
      gl,
      pixelFor(frame, canvas, { ...beside, y: beside.y - VERGE_DROP_METRES }),
      2,
    ),
  };
}

/** An output-space colour, each channel 0 to 1: the mean of a region's bytes over 255. */
type OutputRgb = readonly [number, number, number];

/**
 * What #622's probes read back. Every colour is in the OUTPUT space — the
 * bytes over 255 — because that is where three's fog is mixed
 * (`fog_fragment` runs after the tone map and the colour-space conversion), so
 * a fog's effect on a pixel is linear THERE and can be predicted exactly.
 */
export interface AirMeasurement {
  readonly measured: boolean;
  /**
   * The probe region with the sun turned TOWARDS it and AWAY from it — the
   * same point, the same distance and height, one frame each — with the
   * direction table as the product draws it and flattened to its mean.
   */
  readonly toward: { readonly directional: OutputRgb; readonly flattened: OutputRgb };
  readonly away: { readonly directional: OutputRgb; readonly flattened: OutputRgb };
  /**
   * What the table says the directional fog adds at each probe over the
   * flattened one: `f · (F_directional − F_flattened)`, from the numbers the
   * view handed its shader (`airOf`) and the fog factor at the probe's depth.
   */
  readonly predictedToward: OutputRgb;
  readonly predictedAway: OutputRgb;
  /** The directional fog's own colour at each probe, from the table — the HDR's band, as the fog carries it. */
  readonly fogToward: OutputRgb;
  readonly fogAway: OutputRgb;
  /** The fog factor at the probe, with the valley haze. */
  readonly fogFactor: number;
  /** The same on the clear day the valley's haze is read on, and without that haze. */
  readonly valleyFogFactor: number;
  readonly fogFactorWithoutValley: number;
  /** The valley haze's factor on the fog's density at the probe. */
  readonly valleyFactor: number;
  /** The frame's fog density, and what the land's air was eased by under it (#4643). */
  readonly density: number;
  readonly farAirEase: number;
  /** On a clear day (flattened table): the probe with the valley haze, without it, and what the haze should make of that. */
  readonly valleyOn: OutputRgb;
  readonly valleyOff: OutputRgb;
  readonly valleyPredicted: OutputRgb;
  /** The drawn SKY 30° up, with the sun turned towards the camera's heading and away: luminance. */
  readonly skyToward: number;
  readonly skyAway: number;
}

/**
 * A route that drops 150 m into a wide, flat valley — #622's probe. The rims
 * set the middle of the route's elevation 75 m above the floor, a full
 * `REALISTIC_VALLEY_DEPTH_METRES` and more, so the floor hazes at the whole
 * `REALISTIC_VALLEY_HAZE`; the camera, 120 m down the descent
 * ({@link AIR_RIDER_ALONG_METRES}), stands above the middle and looks down onto
 * the floor, well clear of the horizon, where the fog has taken about 70 % of
 * the road without the haze and 85 % with it — so the road under it still
 * counts, and the control means something.
 */
function airValleyRoute(): ReturnType<typeof northRoute> {
  return northRoute(2_000, (along) => {
    if (along <= 400) return 150;
    if (along <= 700) return 150 - ((along - 400) / 300) * 150;
    if (along <= 1_300) return 0;
    if (along <= 1_600) return ((along - 1_300) / 300) * 150;
    return 150;
  });
}

/** Where the rider is for #622's probe: on the descent, above the middle of the route's elevation. */
const AIR_RIDER_ALONG_METRES = 520;

/**
 * Where on the valley's floor the air is read: the road's middle, this far
 * along the route. 240 m ahead of the rider in the haze #622 was written in,
 * and — #4639 — as much further as a clear day's haze is thinner
 * (`realistic-look.ts` §`CLEAR_DAY_LIGHT.fog`): about 353 m ahead, still on
 * the floor, which runs to 1 300 m. So the fog has taken what it had taken of
 * the road there, and the lean the probe predicts is still several bytes: at
 * 240 m in a haze of 0.62, a little thinner than today's, the fog had taken
 * 38 % and the away probe's largest predicted shift was 3.4 bytes, under the 4
 * the spec asks of it (`game.browser.spec.ts` §`AIR_SHIFT_FLOOR`).
 */
const AIR_PROBE_ALONG_METRES = AIR_RIDER_ALONG_METRES + 240 / CLEAR_DAY_LIGHT.fog;

/** The mean output-space colour of a square of the drawing buffer. */
function outputAround(
  gl: WebGL2RenderingContext,
  centre: { readonly x: number; readonly y: number },
  half: number,
): OutputRgb {
  const side = half * 2 + 1;
  const pixels = readRegion(
    gl,
    Math.round(centre.x) - half,
    Math.round(centre.y) - half,
    side,
    side,
  );
  const sum = [0, 0, 0];
  for (let at = 0; at < pixels.length; at += 4) {
    for (let channel = 0; channel < 3; channel += 1) {
      sum[channel] = (sum[channel] ?? 0) + (pixels[at + channel] ?? 0) / 255;
    }
  }
  const count = side * side;
  return [(sum[0] ?? 0) / count, (sum[1] ?? 0) / count, (sum[2] ?? 0) / count];
}

/** A table read back from `airOf`, three floats a direction, as colours. */
function tableOf(flat: readonly number[]): LinearColour[] {
  const table: LinearColour[] = [];
  for (let at = 0; at + 2 < flat.length; at += 3) {
    table.push([flat[at] ?? 0, flat[at + 1] ?? 0, flat[at + 2] ?? 0]);
  }
  return table;
}

/**
 * The realistic air, read off a real drawing buffer — #622.
 *
 * One point on a valley floor — the road's middle, {@link AIR_PROBE_ALONG_METRES}
 * along, ahead of a rider on the descent and about 90 m below the eye — read in two frames that differ ONLY in which way the sun
 * stands: turned towards the point, and turned away from it, at the same
 * elevation. The road there is lit as facing straight up
 * (`photographicRoadMaterial`), so a sun turned about the vertical lights it
 * the same, and the one thing the turn changes on that pixel is which part of
 * the sky's horizon the fog leans towards — the flattened table is the
 * control that shows it.
 *
 * ⚠️ **Under an overcast, since #4976.** A clear day's sky is as bright one way
 * as another, on purpose (`clear-sky.ts`), and leans its fog by under four
 * bytes: too little to hold a shader to. An overcast's is the photograph's,
 * clouds and all. Of the turns AWAY from the sun the one read is a quarter, not
 * a half: that has the photograph's storm behind the point, its darkest sky.
 * The valley's haze and the drawn sky are a clear day's still.
 *
 * ⚠️ **Predicted, not only compared.** three mixes its fog in the output space
 * after everything else (`fog_fragment` is the last chunk), so on any surface
 * `directional − flattened = f · (F_directional − F_flattened)` exactly, with
 * `f` the fog factor at the point's view depth. Both `F`s come from the numbers
 * the view handed its shader (`airOf`) through `realistic-light.ts`
 * §`directionalFogColour` — so the gate holds the SHADER to the arithmetic, from
 * both sides, rather than asking only that something moved. Likewise the
 * valley haze: with it off the pixel gives the surface under the fog, and with
 * it on it must be that surface under a fog `REALISTIC_VALLEY_HAZE` times as
 * dense.
 */
function airProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  riding: (profile: ReturnType<typeof northRoute>, distance: number) => SceneFrame,
): AirMeasurement {
  const base = riding(airValleyRoute(), AIR_RIDER_ALONG_METRES);
  const point = onTheRoad(base, AIR_PROBE_ALONG_METRES - AIR_RIDER_ALONG_METRES, 0);
  const { eye, target } = cameraRig(base.camera);
  const toPoint = { x: point.x - eye.x, z: point.z - eye.z };
  const azimuth = Math.atan2(toPoint.z, toPoint.x);
  const withSun = (frame: SceneFrame, bearing: number, overcast: boolean): SceneFrame => {
    const sun = frame.world.sun;
    const across = Math.hypot(sun.x, sun.z);
    return {
      ...frame,
      markers: [],
      scatter: [],
      ...(overcast ? { weather: { rain: false, dusk: false, overcast } } : {}),
      world: {
        ...frame.world,
        sun: { ...sun, x: Math.cos(bearing) * across, z: Math.sin(bearing) * across },
      },
    };
  };
  const toward = withSun(base, azimuth, true);
  const away = withSun(base, azimuth + Math.PI / 2, true);
  const at = pixelFor(base, canvas, point);
  const read = (frame: SceneFrame): OutputRgb => {
    view.render(frame);
    view.render(frame);
    return outputAround(gl, at, 1);
  };
  const reading = (
    frame: SceneFrame,
    table: 'directional' | 'flattened',
    valley = true,
  ): { rgb: OutputRgb; air: AirReading | undefined } => {
    atmosphereOf(view, { table, valley });
    const rgb = read(frame);
    return { rgb, air: airOf(view) };
  };
  const towardDirectional = reading(toward, 'directional');
  const towardFlattened = reading(toward, 'flattened');
  const awayDirectional = reading(away, 'directional');
  const awayFlattened = reading(away, 'flattened');
  const clear = withSun(base, azimuth, false);
  const valleyOn = reading(clear, 'flattened');
  const valleyOff = reading(clear, 'flattened', false);
  atmosphereOf(view, { table: 'directional', valley: true });
  const air = towardDirectional.air;
  if (air === undefined) return NO_AIR;

  // The fog factor at the point, as `ATMOSPHERE_FRAGMENT` works it out.
  const axis = { x: target.x - eye.x, y: target.y - eye.y, z: target.z - eye.z };
  const length = Math.hypot(axis.x, axis.y, axis.z);
  const depth =
    ((point.x - eye.x) * axis.x + (point.y - eye.y) * axis.y + (point.z - eye.z) * axis.z) / length;
  const valleyFactor = valleyHazeFactor(point.y, air.valleyMiddle, air.valleyHaze);
  const factor = (density: number): number => 1 - Math.exp(-density * density * depth * depth);
  const fogFactor = factor(air.density * valleyFactor);
  const clearDensity = valleyOn.air?.density ?? Number.NaN;
  const valleyFogFactor = factor(clearDensity * valleyFactor);
  const fogFactorWithoutValley = factor(clearDensity);

  const fogAt = (
    reading: AirReading | undefined,
    bearing: number,
  ): readonly [number, number, number] =>
    reading === undefined
      ? [0, 0, 0]
      : directionalFogColour(
          reading.base,
          tableOf(reading.table),
          reading.share,
          bearing,
          reading.turn,
        );
  const shift = (
    directional: AirReading | undefined,
    flattened: AirReading | undefined,
  ): OutputRgb => {
    const on = fogAt(directional, azimuth);
    const off = fogAt(flattened, azimuth);
    return [0, 1, 2].map(
      (channel) => fogFactor * ((on[channel] ?? 0) - (off[channel] ?? 0)),
    ) as unknown as OutputRgb;
  };
  // The valley: the surface under the fog, from the frame with the haze off,
  // under the denser fog.
  const flatFog = fogAt(valleyOff.air, azimuth);
  const valleyPredicted = [0, 1, 2].map((channel) => {
    const fog = flatFog[channel] ?? 0;
    const seen = valleyOff.rgb[channel] ?? 0;
    const surface = (seen - fogFactorWithoutValley * fog) / (1 - fogFactorWithoutValley);
    return surface + valleyFogFactor * (fog - surface);
  }) as unknown as OutputRgb;

  // #622's first consumer of `skyRotation` from the world's side: the sky DRAWN
  // 30° up, straight ahead, with the sun turned to the camera's heading and
  // away from it. A clear day's sky has its sun's glow there (`clear-sky.ts`),
  // so a sky turned the wrong way round reads darker towards the sun.
  const level = riding(
    northRoute(2_000, () => 10),
    400,
  );
  const heading = Math.atan2(level.camera.headingZ, level.camera.headingX);
  const levelRig = cameraRig(level.camera);
  const up30 = {
    x: levelRig.eye.x + level.camera.headingX * 100,
    y: levelRig.eye.y + 100 * Math.tan((30 * Math.PI) / 180),
    z: levelRig.eye.z + level.camera.headingZ * 100,
  };
  const skyPixel = pixelFor(level, canvas, up30);
  const skyLuminance = (frame: SceneFrame): number => {
    view.render(frame);
    view.render(frame);
    return meanLuminanceAround(gl, skyPixel, 2);
  };
  const skyToward = skyLuminance(withSun(level, heading, false));
  const skyAway = skyLuminance(withSun(level, heading + Math.PI, false));

  return {
    measured: true,
    toward: { directional: towardDirectional.rgb, flattened: towardFlattened.rgb },
    away: { directional: awayDirectional.rgb, flattened: awayFlattened.rgb },
    predictedToward: shift(towardDirectional.air, towardFlattened.air),
    predictedAway: shift(awayDirectional.air, awayFlattened.air),
    fogToward: fogAt(towardDirectional.air, azimuth),
    fogAway: fogAt(awayDirectional.air, azimuth),
    fogFactor,
    valleyFogFactor,
    fogFactorWithoutValley,
    valleyFactor,
    density: air.density,
    farAirEase: air.farAirEase,
    valleyOn: valleyOn.rgb,
    valleyOff: valleyOff.rgb,
    valleyPredicted,
    skyToward,
    skyAway,
  };
}

/** How many pixels two read-backs of the same size disagree about. */
/**
 * How far the picture's colour moved between two frames: the summed absolute
 * difference of every channel, in 8-bit steps — #617's review, for a
 * hand-over between two levels that cover the same pixels in different
 * colours, which {@link pixelsChanged} against a background cannot see.
 */
function colourMoved(a: Uint8Array, b: Uint8Array): number {
  let moved = 0;
  for (let at = 0; at < a.length; at += 4) {
    moved +=
      Math.abs((a[at] ?? 0) - (b[at] ?? 0)) +
      Math.abs((a[at + 1] ?? 0) - (b[at + 1] ?? 0)) +
      Math.abs((a[at + 2] ?? 0) - (b[at + 2] ?? 0));
  }
  return moved;
}

function pixelsChanged(a: Uint8Array, b: Uint8Array): number {
  let changed = 0;
  for (let at = 0; at < a.length; at += 4) {
    if (a[at] !== b[at] || a[at + 1] !== b[at + 1] || a[at + 2] !== b[at + 2]) changed += 1;
  }
  return changed;
}

/**
 * What {@link tintProbe} reads back — #621. Each colour is a mean sRGB triple.
 */
export interface TintMeasurement {
  /** The two trees' mean colours as the product draws them. */
  readonly trees: readonly (readonly number[])[];
  /** The same two with every tint bound at nothing — the control. */
  readonly treesControl: readonly (readonly number[])[];
  /** How many pixels each tree covered: the non-vacuity of the means. */
  readonly treePixels: readonly number[];
  /** The tints `instance-tint.ts` gives the two trees, for the log. */
  readonly treeTints: readonly InstanceTint[];
  /** The mean of a square of each house's front wall, as the product draws it. */
  readonly houses: readonly (readonly number[])[];
  readonly housesControl: readonly (readonly number[])[];
  readonly houseTints: readonly InstanceTint[];
}

/**
 * Two instances of one shape, told apart by their tints alone — #621.
 *
 * - **Two broadleaf trees** of one variant, 20 m up a level road, turned
 *   alike, drawn at the middle level (two trees level with the rider and off
 *   the frame take the first two ranks, as #617's probe places them) — ONE AT
 *   A TIME, the second under half a metre from where the first stood, so the two
 *   are seen from one angle in one light and differ only in which item they
 *   are. Side by side in one frame they read 9 % apart with no tint at all.
 * - **Two houses** of one shape, 40 m ahead either side of the road, turned
 *   alike and in ONE frame, a square of each front wall read back: two parallel
 *   walls of one photograph under one sun.
 *
 * Each pair is placed, to a sixteenth of a metre, where `instance-tint.ts`
 * gives the two the most different brightness — the tint is a function of
 * where an item stands, so this chooses the pair and never the tint.
 *
 * A tree's colour is the mean of the pixels it changes against the same frame
 * without it.
 *
 * **The control** is the same frames with every bound at nothing
 * (`three-renderer.ts` §`setRealisticTints`): the two must read back alike,
 * which is what says the difference in the product is the tint and not the
 * light, the fog or the angle each is seen from.
 */
function tintProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  base: SceneFrame,
  /** The view's size: the frames only settled on are drawn smaller — #4736. @see drawnUnread */
  size: { readonly width: number; readonly height: number },
): TintMeasurement {
  const frame: SceneFrame = { ...base, markers: [] };
  const pose = frame.camera;
  const whole = (): Uint8Array => readRegion(gl, 0, 0, canvas.width, canvas.height);
  const fromRider = (ahead: number, across: number): ScatterItem => ({
    kind: 'tree-broadleaf',
    x: pose.x + ahead * pose.headingX - across * pose.headingZ,
    y: onTheRoad(frame, ahead, 0).y,
    z: pose.z + ahead * pose.headingZ + across * pose.headingX,
    rotation: 0,
    scale: 1,
    variant: 0,
  });
  /** The pair, out of sixteen nudges each, whose tints' brightness differs most. */
  const widestPair = <T extends { readonly x: number; readonly z: number }>(
    place: (nudge: number) => readonly [T, T],
    bound: TintBound,
  ): readonly [T, T] => {
    let best: readonly [T, T] = place(0);
    let widest = -1;
    for (let a = 0; a < 16; a += 1) {
      for (let b = 0; b < 16; b += 1) {
        const [first] = place(a / 16);
        const [, second] = place(b / 16);
        const apart = Math.abs(
          instanceTint(first.x, first.z, bound).brightness -
            instanceTint(second.x, second.z, bound).brightness,
        );
        if (apart > widest) {
          widest = apart;
          best = [first, second];
        }
      }
    }
    return best;
  };
  const tintsOf = (items: readonly ScatterItem[], bound: TintBound): InstanceTint[] =>
    items.map((item) => instanceTint(item.x, item.z, bound));

  // The trees: ONE at a time, 20 m ahead, and the second under half a metre
  // from where the first stood — another item with its own tint, seen from
  // the same angle in the same light. Up to a metre apart, as they were until
  // #4640, that angle showed: untinted, the remade oak read 2.2 % apart under
  // #4639's grade, over the control's 2 %, and 1.4 % this close. Two trees side by side are seen from
  // either side and lit at different angles to the canopy, and read 9 %
  // apart UNTINTED on the pinned Chromium, which buries the tint. Two fillers
  // off the frame take ranks 0 and 1, so the tree is rank 2: the middle level.
  const fillers = [fromRider(0, -12), fromRider(0, -13)];
  const trees = widestPair(
    (nudge) => [fromRider(20, nudge / 4), fromRider(20, -nudge / 4)] as const,
    FOLIAGE_TINT,
  );
  const settle = (scene: SceneFrame): void => {
    drawnUnread(view, scene, 11, size);
    view.render(scene);
  };
  settle({ ...frame, scatter: fillers });
  const bare = whole();
  const treeReadings = trees.map((tree) => {
    const scene: SceneFrame = { ...frame, scatter: [...fillers, tree] };
    settle(scene);
    const product = whole();
    let control: Uint8Array;
    try {
      setRealisticTints(NO_TINT, NO_TINT);
      view.render(scene);
      control = whole();
    } finally {
      setRealisticTints(FOLIAGE_TINT, MASONRY_TINT);
    }
    // The tree's pixels: what it changed against the frame without it.
    const sum = { product: [0, 0, 0], control: [0, 0, 0], pixels: 0 };
    for (let at = 0; at < bare.length; at += 4) {
      const moved =
        Math.abs((control[at] ?? 0) - (bare[at] ?? 0)) +
        Math.abs((control[at + 1] ?? 0) - (bare[at + 1] ?? 0)) +
        Math.abs((control[at + 2] ?? 0) - (bare[at + 2] ?? 0));
      if (moved <= 12) continue;
      sum.pixels += 1;
      for (let channel = 0; channel < 3; channel += 1) {
        (sum.product[channel] as number) += product[at + channel] ?? 0;
        (sum.control[channel] as number) += control[at + channel] ?? 0;
      }
    }
    return sum;
  });
  const meanOf = (sum: readonly number[], pixels: number): number[] =>
    sum.map((channel) => (pixels === 0 ? 0 : channel / pixels));

  // The houses: one shape, both facing back down the road, a square of each
  // front wall half-way between its first window and the door.
  const houseAt = (across: number): ScatterItem => {
    const at = onTheRoad(frame, 40, across);
    const towards = onTheRoad(frame, 10, across);
    const rotation = Math.atan2(towards.x - at.x, towards.z - at.z);
    return { kind: 'building', ...at, rotation, scale: 1, variant: 0 };
  };
  const houses = widestPair(
    (nudge) => [houseAt(11 + nudge), houseAt(-11 - nudge)] as const,
    MASONRY_TINT,
  );
  const plan = buildingPlan('building', 0);
  const front = plan.openings.find((opening) => opening.face.normal[2] > 0.999);
  const firstWindow = plan.openings.find(
    (opening) => opening.face.normal[2] > 0.999 && opening.kind === 'window',
  );
  const us = firstWindow?.outline.map(([u]) => u) ?? [0];
  const vs = firstWindow?.outline.map(([, v]) => v) ?? [0];
  const wallOf = (house: ScatterItem): { x: number; y: number; z: number } => {
    if (front === undefined) return { x: 0, y: 0, z: 0 };
    const [x, y, z] = onFace(
      front.face,
      (Math.min(...us) + Math.max(...us)) / 4,
      (Math.min(...vs) + Math.max(...vs)) / 2,
      0,
    );
    const cos = Math.cos(house.rotation);
    const sin = Math.sin(house.rotation);
    return { x: house.x + x * cos + z * sin, y: house.y + y, z: house.z - x * sin + z * cos };
  };
  const squareOf = (house: ScatterItem): number[] => {
    const centre = pixelFor(frame, canvas, wallOf(house));
    const half = 2;
    const side = half * 2 + 1;
    const pixels = readRegion(
      gl,
      Math.round(centre.x) - half,
      Math.round(centre.y) - half,
      side,
      side,
    );
    const sum = [0, 0, 0];
    for (let at = 0; at < pixels.length; at += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        (sum[channel] as number) += pixels[at + channel] ?? 0;
      }
    }
    return sum.map((channel) => channel / (side * side));
  };
  const withHouses: SceneFrame = { ...frame, scatter: [...houses] };
  let housesControl: number[][];
  try {
    setRealisticTints(NO_TINT, NO_TINT);
    view.render(withHouses);
    view.render(withHouses);
    housesControl = houses.map(squareOf);
  } finally {
    setRealisticTints(FOLIAGE_TINT, MASONRY_TINT);
  }
  view.render(withHouses);
  const housesProduct = houses.map(squareOf);

  return {
    trees: treeReadings.map((sum) => meanOf(sum.product, sum.pixels)),
    treesControl: treeReadings.map((sum) => meanOf(sum.control, sum.pixels)),
    treePixels: treeReadings.map((sum) => sum.pixels),
    treeTints: tintsOf(trees, FOLIAGE_TINT),
    houses: housesProduct,
    housesControl,
    houseTints: tintsOf(houses, MASONRY_TINT),
  };
}

/**
 * The ground under the realistic scenery, darkened — #620.
 *
 * Two broadleaf trees on the level road, and nothing else: **A**, 7 m ahead,
 * 9 m to the left and 1.4 times the size, whose blob is probed; and **B**, 18 m
 * ahead, 6 m to the left and as large, whose shadow this route's sun throws
 * towards the road's left edge.
 *
 * - **The probe** is the ground in A's blob's core, at its whole darkness —
 *   read off the blob's own instance matrix, so the probe is where the product
 *   put it — at the point nearest the middle no tree covers; and the reference
 *   the ground 5 m from it, outside both blobs, off the road, clear of the
 *   trees, lying as the probe's ground does and seen from nearest its side.
 *   Both read with the blobs drawn, and — **the control** — hidden, where the
 *   two must agree to 3 %: what is measured with them drawn is the blob, not
 *   the ground.
 * - ⚠️ **Those four are read on EVENED ground** (#4702): the ladder's top with
 *   every photograph at its mean (`textureLodBias`) and the surface detail
 *   off, which takes the grass's tone and the device-made shade with it. On
 *   the product's ground the control passed by luck. Two terms partly
 *   cancelled: about −7 % from which texels of the grass's photograph each
 *   strip fell on, and +4 % from the grass's tone, the bank the reference
 *   stood on and the side each was seen from. #4639's light and grade
 *   stretched the sum, and the photograph itself is BC7 on CI's Linux and ASTC
 *   on a Mac, so the same frame read 0.968 there and 0.973 here. Evened, both
 *   draw the same bytes.
 * - **The road's edge**: a point on the verge 0.5 m off it, abreast of B's
 *   blob, drawn and hidden, which must darken: a blob reaches the road's edge.
 *   ⚠️ **Nothing here asserts that it stops there, and that is measured**: on
 *   this level road the verge drops 0.25 m, so a blob beside it lies BELOW
 *   the tarmac and the road's own depth hides whatever of it reaches under
 *   the carriageway — the shader's clip deleted, the road read back
 *   unchanged. Where it would show is ground above the road.
 *   `ground-blob.test.ts` holds the planes on the hairpin for every blob and
 *   every sun, and {@link groundBlobClip} holds the shipped shader's use of
 *   them, with a plane forced through a blob on this road.
 * - **The cost**: non-empty draw calls with the blobs and without.
 */
function groundBlobProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  base: SceneFrame,
  top: QualitySettings,
  /** The view's size: the frames only settled on are drawn smaller — #4736. @see drawnUnread */
  size: { readonly width: number; readonly height: number },
): Omit<GroundBlobMeasurement, 'woodedBlobs' | 'woodedTriangles'> {
  const frame: SceneFrame = { ...base, markers: [] };
  const pose = frame.camera;
  const right = { x: -pose.headingZ, z: pose.headingX };
  /** Half the width, in pixels, of the strip the probe and the reference are read over. */
  const STRIP = 10;
  const tree = (ahead: number, across: number, scale: number): ScatterItem => {
    const at = onTheRoad(frame, ahead, across);
    return {
      kind: 'tree-broadleaf',
      x: at.x,
      y: groundAt(at.x, at.z, at.y),
      z: at.z,
      rotation: 0,
      scale,
      variant: 0,
    };
  };
  function groundAt(x: number, z: number, otherwise: number): number {
    const under = { y: otherwise, nx: 0, ny: 1, nz: 0 };
    return groundUnder(frame.terrain.mesh, frame.corridor.centre, x, z, under)
      ? under.y
      : otherwise;
  }
  // ⚠️ A is NEAR, and large, on purpose. The first version stood it 25 m
  // ahead at scale 1, where ground 30 m from a 2 m eye is foreshortened to
  // under a pixel a metre on this 640 × 360 canvas: the blob's core was three
  // pixels tall and every 3 × 3 read mixed it with the ground beyond it, which
  // read back as half the darkening. 7 m ahead at 1.4 puts the core about ten
  // pixels tall.
  // ⚠️ No street, since #1535: the verge point below is bare GROUND 0.5 m off
  // the road's edge, and a village's pavement stands exactly there — so on a
  // stretch the route makes a village of, it read the pavement over the blob
  // (drawn and hidden alike) where it meant to read the ground under it.
  const scene: SceneFrame = {
    ...frame,
    scatter: [tree(7, -9, 1.4), tree(18, -6, 1.4)],
    streets: [],
  };
  // A strip 21 pixels wide and 3 tall on the ground: short, because ground is
  // foreshortened up the screen. The road-edge points are read 3 × 3: they are
  // 0.5 m either side of an edge.
  const stripAround = (
    point: { x: number; y: number; z: number },
    halfWidth: number,
  ): Uint8Array => {
    const at = pixelFor(scene, canvas, point);
    const width = halfWidth * 2 + 1;
    return readRegion(gl, Math.round(at.x) - halfWidth, Math.round(at.y) - 1, width, 3);
  };
  const meanAround = (point: { x: number; y: number; z: number }, halfWidth = STRIP): number[] => {
    const pixels = stripAround(point, halfWidth);
    const sum = [0, 0, 0];
    for (let index = 0; index < pixels.length; index += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        (sum[channel] as number) += pixels[index + channel] ?? 0;
      }
    }
    return sum.map((channel) => channel / (pixels.length / 4));
  };
  /** The widest any one channel ranges over the strip at `point`, in bytes. */
  const rangeAround = (point: { x: number; y: number; z: number }): number => {
    const pixels = stripAround(point, STRIP);
    return Math.max(
      ...[0, 1, 2].map((channel) => {
        const bytes = pixels.filter((_, index) => index % 4 === channel);
        return Math.max(...bytes) - Math.min(...bytes);
      }),
    );
  };
  const settle = (): void => {
    drawnUnread(view, scene, 3, size);
    view.render(scene);
  };
  // #4758: the window of shade is baked where nothing stands, and the camera
  // does not move from there, so it is not baked again under the trees below:
  // this reads the blobs, and that shade darkens the same ground (the verge's
  // drawn over hidden read 0.920 in it and 0.896 out of it, bounded at 0.9).
  // Before, a window some probe before had left baked near here kept it off.
  const bare: SceneFrame = { ...scene, scatter: [] };
  settledOn(view, bare, size);
  showGroundBlobsOf(view, true);
  settle();
  const drawn = groundBlobsOf(view);
  const blob = (
    slot: number,
  ): {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly rim: (x: number, z: number) => number;
    readonly at: (u: number, v: number) => { readonly x: number; readonly z: number };
  } => {
    const m = drawn.matrices.slice(slot * 16, slot * 16 + 16);
    const [ax, , az] = [m[0] ?? 0, m[1] ?? 0, m[2] ?? 0];
    const [lx, , lz] = [m[8] ?? 0, m[9] ?? 0, m[10] ?? 0];
    const x = m[12] ?? 0;
    const z = m[14] ?? 0;
    return {
      x,
      y: m[13] ?? 0,
      z,
      // Where (x, z) is in the blob's own unit coordinates, as the shader sees it.
      rim: (px: number, pz: number) => {
        const det = ax * lz - az * lx;
        const u = ((px - x) * lz - (pz - z) * lx) / det;
        const v = (ax * (pz - z) - az * (px - x)) / det;
        return Math.hypot(u, v);
      },
      at: (u: number, v: number) => ({ x: x + ax * u + lx * v, z: z + az * u + lz * v }),
    };
  };
  const a = blob(0);
  const b = blob(1);

  // Which pixels a tree covers: the frame with the blobs hidden, against the
  // same frame with no tree at all. A probe must see the GROUND — a leaf card
  // hanging over it would read the same drawn and hidden, and halve the
  // darkening measured (the first run of this probe did exactly that).
  showGroundBlobsOf(view, false);
  settle();
  const withTrees = readRegion(gl, 0, 0, canvas.width, canvas.height);
  drawnUnread(view, bare, 3, size);
  view.render(bare);
  const withoutTrees = readRegion(gl, 0, 0, canvas.width, canvas.height);
  showGroundBlobsOf(view, true);
  settle();
  const clearOfTrees = (point: { x: number; y: number; z: number }, halfWidth = STRIP): boolean => {
    const centre = pixelFor(scene, canvas, point);
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -halfWidth; dx <= halfWidth; dx += 1) {
        const px = Math.round(centre.x) + dx;
        const py = Math.round(centre.y) + dy;
        if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) return false;
        const index = (py * canvas.width + px) * 4;
        for (let channel = 0; channel < 3; channel += 1) {
          if ((withTrees[index + channel] ?? 0) !== (withoutTrees[index + channel] ?? 0))
            return false;
        }
      }
    }
    return true;
  };
  const grounded = (point: { x: number; z: number }): { x: number; y: number; z: number } => ({
    ...point,
    y: groundAt(point.x, point.z, a.y),
  });
  // The probe: the point of A's blob's CORE — where the blob is at its whole
  // darkness — nearest its middle that no tree covers.
  const core: { x: number; y: number; z: number }[] = [];
  for (const u of [0, -0.15, 0.15, -0.3, 0.3]) {
    for (const v of [0, -0.15, 0.15, -0.3, 0.3]) {
      if (Math.hypot(u, v) <= 0.3) core.push(grounded(a.at(u, v)));
    }
  }
  core.sort((p, q) => a.rim(p.x, p.z) - a.rim(q.x, q.z));
  const probePoint = core.find(clearOfTrees) ?? { x: a.x, y: a.y, z: a.z };
  // The reference: 5 m from the probe, outside both blobs, clear of the
  // trees, and off the road and its verge.
  const lateralOf = (point: { x: number; z: number }): number =>
    Math.abs((point.x - pose.x) * right.x + (point.z - pose.z) * right.z);
  // The one seen from most nearly the probe's own side: nearest its column of
  // the screen, because even flat, even ground is drawn about a byte brighter
  // every 100 pixels across this frame (#4702), and a byte here is 2 % of the
  // luminance. And on ground that lies as the probe's does, not on the bank
  // past 13 m.
  const column = pixelFor(scene, canvas, probePoint).x;
  const offColumn = (point: { x: number; y: number; z: number }): number =>
    Math.abs(pixelFor(scene, canvas, point).x - column);
  const lie = (point: { x: number; z: number }): { nx: number; ny: number; nz: number } => {
    const under = { y: 0, nx: 0, ny: 0, nz: 0 };
    return groundUnder(frame.terrain.mesh, frame.corridor.centre, point.x, point.z, under)
      ? under
      : { nx: 0, ny: 0, nz: 0 };
  };
  const probeLie = lie(probePoint);
  /** The cosine between the ground's normal at `point` and at the probe. */
  const lieAgainstTheProbe = (point: { x: number; z: number }): number => {
    const { nx, ny, nz } = lie(point);
    return nx * probeLie.nx + ny * probeLie.ny + nz * probeLie.nz;
  };
  const candidates = Array.from({ length: 72 }, (_, step) => (step / 72) * 2 * Math.PI)
    .map((angle) =>
      grounded({
        x: probePoint.x + 5 * Math.cos(angle),
        z: probePoint.z + 5 * Math.sin(angle),
      }),
    )
    .filter(
      (point) =>
        a.rim(point.x, point.z) >= 1.2 &&
        b.rim(point.x, point.z) >= 1.2 &&
        lateralOf(point) >= 6.5 &&
        lieAgainstTheProbe(point) > GROUND_BLOB_SAME_LIE &&
        clearOfTrees(point),
    )
    .sort((p, q) => offColumn(p) - offColumn(q));
  // With no candidate, a point that passed none of them: `referenceFound` says so.
  const reference = candidates[0] ?? grounded({ x: probePoint.x, z: probePoint.z + 5 });
  // The road's edge abreast of B's middle: its distance up the road from the
  // centreline point abreast of the camera.
  const aheadOfB = (b.x - pose.x) * pose.headingX + (b.z - pose.z) * pose.headingZ;
  // B stands on the LEFT, where `across` is negative (@see onTheRoad).
  const vergeAt = onTheRoad(scene, aheadOfB, -(3.5 + 0.5));
  const verge = { ...vergeAt, y: groundAt(vergeAt.x, vergeAt.z, vergeAt.y) };

  const vergeShown = meanAround(verge, 1);
  let drawCalls = 0;
  let drawCallsHidden = 0;
  // #4736: counted, never read back: drawn small. @see drawnUnread
  view.resize(size.width / 4, size.height / 4);
  countingNonEmptyDrawCalls((calls) => {
    view.render(scene);
    const before = calls();
    view.render(scene);
    drawCalls = calls() - before;
    showGroundBlobsOf(view, false);
    view.render(scene);
    const middle = calls();
    view.render(scene);
    drawCallsHidden = calls() - middle;
  });
  view.resize(size.width, size.height);
  settle();
  const vergeHidden = meanAround(verge, 1);
  showGroundBlobsOf(view, true);
  view.render(scene);
  const clip = groundBlobClip(view, gl, canvas, scene, a, right, clearOfTrees, grounded, size);

  // The probe and the reference, last, on evened ground. 16 is past every
  // map's smallest mip, so each photograph is drawn as its mean.
  const topSurfaces = realisticSurfaceKeysOf(view);
  view.setQuality({ ...top, surfaceDetail: false, textureLodBias: 16 });
  settle();
  const probe = meanAround(probePoint);
  const referenceShown = meanAround(reference);
  showGroundBlobsOf(view, false);
  settle();
  const probeHidden = meanAround(probePoint);
  const referenceHidden = meanAround(reference);
  const evenedRange = Math.max(rangeAround(probePoint), rangeAround(reference));
  const evenedSurfaces = realisticSurfaceKeysOf(view);
  showGroundBlobsOf(view, true);
  view.setQuality(top);
  view.render(scene);
  return {
    probe,
    reference: referenceShown,
    probeHidden,
    referenceHidden,
    evenedRange,
    topSurfaces,
    evenedSurfaces,
    probeRim: a.rim(probePoint.x, probePoint.z),
    probeClear: clearOfTrees(probePoint),
    referenceRim: a.rim(reference.x, reference.z),
    referenceClear: clearOfTrees(reference),
    referenceMetres: Math.hypot(reference.x - probePoint.x, reference.z - probePoint.z),
    referenceFound: candidates.length > 0,
    referenceLie: lieAgainstTheProbe(reference),
    verge: vergeShown,
    vergeHidden,
    vergeRim: b.rim(verge.x, verge.z),
    edgeClear: clearOfTrees(verge, 1),
    clip,
    drawCalls,
    drawCallsHidden,
    blobs: drawn.blobs,
    triangles: drawn.triangles,
  };
}

/**
 * The snow beside the rider, as drawn — #4728.
 *
 * The level road with nothing standing beside it, and one block of ground
 * {@link NEAR_SNOW_BLOCK} pixels about a point 3 m up the road from the rider
 * and 8 m right of its centre line: past the verge and its worn band, and
 * near enough the camera that the snow's grain is all but whole
 * (`realistic-look.ts` §`SNOW_GRAIN_FADE_METRES`: 7.6 m, about 1 % faded).
 * The block is read three times off the same frame:
 *
 * - **under full snow**, as the product draws it. The world is handed as one
 *   above its snow line, so the season is not involved;
 * - **with no snow** — THE CONTROL: the grass, whose grain is coloured and a
 *   pixel wide. It shows the block's figures see what the snow must not have;
 * - **under snow, evened**: every photograph at its mean and the surface
 *   detail off, which is the flat white sheet the snow must not become.
 *
 * ⚠️ The grain's own blur and colour are the photograph's, which is BC7 on
 * CI's Linux and ASTC on a Mac (#4702): the spec holds ratios between the
 * three reads of one machine's frame, never a byte from another's.
 */
function nearSnowProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  base: SceneFrame,
  top: QualitySettings,
  /** The view's size: the frames only settled on are drawn smaller — #4736. @see drawnUnread */
  size: { readonly width: number; readonly height: number },
): NearSnowMeasurement {
  const frame: SceneFrame = { ...base, markers: [], scatter: [], streets: [] };
  const under = { y: 0, nx: 0, ny: 1, nz: 0 };
  const beside = onTheRoad(frame, 3, 8);
  const point = groundUnder(frame.terrain.mesh, frame.corridor.centre, beside.x, beside.z, under)
    ? { ...beside, y: under.y }
    : beside;
  const { eye, target } = cameraRig(frame.camera);
  const sight = Math.hypot(target.x - eye.x, target.y - eye.y, target.z - eye.z);
  const metres =
    ((point.x - eye.x) * (target.x - eye.x) +
      (point.y - eye.y) * (target.y - eye.y) +
      (point.z - eye.z) * (target.z - eye.z)) /
    sight;
  const centre = pixelFor(frame, canvas, point);
  const left = Math.round(centre.x) - Math.floor(NEAR_SNOW_BLOCK.width / 2);
  const bottom = Math.round(centre.y) - Math.floor(NEAR_SNOW_BLOCK.height / 2);
  const inFrame =
    left >= 0 &&
    bottom >= 0 &&
    left + NEAR_SNOW_BLOCK.width <= canvas.width &&
    bottom + NEAR_SNOW_BLOCK.height <= canvas.height;
  // Above its own snow line: `world.ts` §`snowCoverIn` is 1 in any season.
  const snow = { ...frame.world.snow, aboveSnowMetres: SNOW_BAND_METRES, winterLoweringMetres: 0 };
  const snowed: SceneFrame = {
    ...frame,
    world: { ...frame.world, snow, groundColour: groundColourIn({ snow }, 0) },
  };
  const read = (scene: SceneFrame): Uint8Array => {
    drawnUnread(view, scene, 3, size);
    view.render(scene);
    return readRegion(gl, left, bottom, NEAR_SNOW_BLOCK.width, NEAR_SNOW_BLOCK.height);
  };
  const lying = groundGrain(read(snowed), NEAR_SNOW_BLOCK.width);
  const grass = groundGrain(read(frame), NEAR_SNOW_BLOCK.width);
  // 16 is past every map's smallest mip, so each photograph is drawn as its mean.
  view.setQuality({ ...top, surfaceDetail: false, textureLodBias: 16 });
  const evenedPixels = read(snowed);
  view.setQuality(top);
  view.render(frame);
  return {
    metres,
    inFrame,
    snow: lying,
    grass,
    evened: groundGrain(evenedPixels, NEAR_SNOW_BLOCK.width),
    evenedRange: Math.max(
      ...[0, 1, 2].map((channel) => {
        const bytes = evenedPixels.filter((_, index) => index % 4 === channel);
        return Math.max(...bytes) - Math.min(...bytes);
      }),
    ),
  };
}

/**
 * Part snow, as drawn — #4759: the level road under half a cover, from two
 * places on it, with nothing standing beside it: 420 m from the route's start,
 * where the ground is mostly bare (at 400 m it is nearly all white), and 1 700 m, past the last corner the noise's table has once
 * (`noise-corners.ts`), where the plants' noise and the ground's once parted. Ground beside the
 * road is read every 2 m up it and at three offsets either side, all inside
 * `snow-patches.ts` §`SNOW_LIE_METRES`, where the noise alone says what is
 * white. Each reading is handed back beside what §`snowLyingAt` says of the
 * place: what `ground-cover.ts` stands the plants by, on the CPU. So it is
 * the shader's noise against the twin's, and the ground's frame against the
 * plants', which no suite without a GPU can hold.
 */
function partSnowProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  bases: readonly SceneFrame[],
  size: { readonly width: number; readonly height: number },
): PartSnowMeasurement {
  const cover = 0.5;
  const places: { lying: number; light: number }[] = [];
  const under = { y: 0, nx: 0, ny: 1, nz: 0 };
  for (const base of bases) {
    const snow = {
      ...base.world.snow,
      aboveSnowMetres: cover * SNOW_BAND_METRES,
      winterLoweringMetres: 0,
    };
    const frame: SceneFrame = {
      ...base,
      markers: [],
      scatter: [],
      streets: [],
      groundCover: undefined,
      world: { ...base.world, snow, groundColour: groundColourIn({ snow }, 0) },
    };
    drawnUnread(view, frame, 3, size);
    view.render(frame);
    for (let ahead = 4; ahead <= 24; ahead += 2) {
      for (const across of [-11, -9, -7, 7, 9, 11]) {
        const { x, z } = onTheRoad(frame, ahead, across);
        if (!groundUnder(frame.terrain.mesh, frame.corridor.centre, x, z, under)) continue;
        const at = pixelFor(frame, canvas, { x, y: under.y, z });
        const left = Math.round(at.x) - 3;
        const bottom = Math.round(at.y) - 1;
        // The block read covers a metre or two up the road, so a place at a
        // patch's edge is read half off it: only ones alike all round are.
        const lying = snowLyingAt(x, z, cover);
        const alike = [-2, 0, 2].every((up) =>
          [-0.5, 0.5].every((aside) => {
            const near = onTheRoad(frame, ahead + up, across + aside);
            return Math.abs(snowLyingAt(near.x, near.z, cover) - lying) < 0.03;
          }),
        );
        if (!alike) continue;
        if (left < 0 || bottom < 0 || left + 7 > canvas.width || bottom + 3 > canvas.height)
          continue;
        const [r = 0, g = 0, b = 0] = groundGrain(readRegion(gl, left, bottom, 7, 3), 7).mean;
        places.push({
          lying,
          light: 0.2126 * r + 0.7152 * g + 0.0722 * b,
        });
      }
    }
  }
  return { places };
}

/** The block {@link nearSnowProbe} reads, in pixels: wide, because ground is foreshortened up the screen. */
const NEAR_SNOW_BLOCK = { width: 48, height: 8 } as const;

/** How far along a row {@link GroundGrain.unevenness} steps, in pixels. */
const UNEVENNESS_STEP = 8;

/** {@link GroundGrain} of a block of RGBA bytes `width` pixels wide. */
function groundGrain(pixels: Uint8Array, width: number): GroundGrain {
  const count = pixels.length / 4;
  const luminanceAt = (pixel: number): number =>
    0.2126 * (pixels[pixel * 4] ?? 0) +
    0.7152 * (pixels[pixel * 4 + 1] ?? 0) +
    0.0722 * (pixels[pixel * 4 + 2] ?? 0);
  const mean = [0, 1, 2].map((channel) => {
    let sum = 0;
    for (let pixel = 0; pixel < count; pixel += 1) sum += pixels[pixel * 4 + channel] ?? 0;
    return sum / count;
  });
  const meanLuminance =
    0.2126 * (mean[0] ?? 0) + 0.7152 * (mean[1] ?? 0) + 0.0722 * (mean[2] ?? 0) || 1;
  let tint = 0;
  for (let pixel = 0; pixel < count; pixel += 1) {
    const brightness = luminanceAt(pixel) / meanLuminance;
    tint += Math.max(
      ...[0, 1, 2].map((channel) =>
        Math.abs((pixels[pixel * 4 + channel] ?? 0) - brightness * (mean[channel] ?? 0)),
      ),
    );
  }
  const stepped = (step: number): number => {
    let sum = 0;
    let steps = 0;
    for (let pixel = 0; pixel < count; pixel += 1) {
      if ((pixel % width) + step >= width) continue;
      sum += Math.abs(luminanceAt(pixel + step) - luminanceAt(pixel));
      steps += 1;
    }
    return steps === 0 ? 0 : sum / steps / meanLuminance;
  };
  return {
    mean,
    tint: tint / count / meanLuminance,
    streaks: stepped(1),
    unevenness: stepped(UNEVENNESS_STEP),
  };
}

/**
 * What a blob mesh's geometry is to {@link groundBlobClip}: named by shape, so
 * this harness names no `three` (`three-seam.test.ts`).
 */
interface BlobClipAttribute {
  readonly array: Float32Array;
  clone(): BlobClipAttribute;
}
interface BlobClipGeometry {
  getAttribute(name: string): BlobClipAttribute | undefined;
  setAttribute(name: string, attribute: BlobClipAttribute): unknown;
}

/**
 * The SHIPPED ground-blob shader's road clip, observed — #686's review, which
 * found it pinned only as text: the vertex lines that carry the planes and the
 * fragment's offset to the fragment test were covered by nothing, and
 * inverting the offset, or never passing the planes on, left every gate green.
 *
 * On this level road the clip cannot be seen as the product lays it — a blob
 * beside the road lies below the tarmac, and the road's depth hides what
 * reaches under it (@see groundBlobProbe). So this forces a plane: tree A's
 * blob is drawn with the geometry's two clip ATTRIBUTES swapped for copies the
 * harness writes, slot 0's first plane `(right, 0)` — through the middle,
 * keeping the screen's right half — and its second the no-op. The belt keeps
 * writing its own attributes, which are not drawn until they are put back.
 * ⚠️ **Nothing here ships**: the swap is this harness's, done on the mesh the
 * view already hands `groundBlobsOf`, and the product has no way to force a
 * plane at all. What is drawn is the real `GROUND_BLOB_VERTEX` and
 * `GROUND_BLOB_FRAGMENT` in the real engine.
 *
 * One point each side of the plane, in A's blob where it is dark and no tree
 * covers it, far enough from the plane's line on screen that the strip read
 * does not straddle it; read with the forced plane, with the control (both
 * planes the no-op), and with the blobs hidden.
 */
function groundBlobClip(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
  scene: SceneFrame,
  a: {
    readonly x: number;
    readonly z: number;
    readonly rim: (x: number, z: number) => number;
  },
  right: { readonly x: number; readonly z: number },
  clearOfTrees: (point: { x: number; y: number; z: number }, halfWidth?: number) => boolean,
  grounded: (point: { x: number; z: number }) => { x: number; y: number; z: number },
  /** The view's size: the frames only settled on are drawn smaller — #4736. @see drawnUnread */
  size: { readonly width: number; readonly height: number },
): GroundBlobClipMeasurement {
  const none: GroundBlobClipMeasurement = {
    measured: false,
    kept: NO_CLIP_POINT,
    clipped: NO_CLIP_POINT,
  };
  const mesh = (view as unknown as { readonly groundBlobMesh?: { geometry: BlobClipGeometry } })
    .groundBlobMesh;
  const geometry = mesh?.geometry;
  const first = geometry?.getAttribute('blobClipFirst');
  const second = geometry?.getAttribute('blobClipSecond');
  if (geometry === undefined || first === undefined || second === undefined) return none;
  /** Half the width of the strip read at each point: small, so it stays one side of the line. */
  const HALF = 3;
  const heading = { x: right.z, z: -right.x };
  const pick = (
    side: 1 | -1,
  ): { x: number; y: number; z: number; metres: number; pixels: number } | undefined => {
    for (const metres of [0.6, 0.8, 1.0, 0.45, 1.2]) {
      for (const along of [0, 0.3, -0.3, 0.6, -0.6]) {
        const point = grounded({
          x: a.x + right.x * metres * side + heading.x * along,
          z: a.z + right.z * metres * side + heading.z * along,
        });
        if (a.rim(point.x, point.z) > 0.6 || !clearOfTrees(point, HALF)) continue;
        const onLine = grounded({
          x: point.x - right.x * metres * side,
          z: point.z - right.z * metres * side,
        });
        const pixels = Math.abs(
          pixelFor(scene, canvas, point).x - pixelFor(scene, canvas, onLine).x,
        );
        if (pixels < HALF + 3) continue;
        return { ...point, metres: metres * side, pixels };
      }
    }
    return undefined;
  };
  const keptAt = pick(1);
  const clippedAt = pick(-1);
  if (keptAt === undefined || clippedAt === undefined) return none;
  const mean = (point: { x: number; y: number; z: number }): number[] => {
    const at = pixelFor(scene, canvas, point);
    const width = HALF * 2 + 1;
    const pixels = readRegion(gl, Math.round(at.x) - HALF, Math.round(at.y) - 1, width, 3);
    const sum = [0, 0, 0];
    for (let index = 0; index < pixels.length; index += 4) {
      for (let channel = 0; channel < 3; channel += 1) {
        (sum[channel] as number) += pixels[index + channel] ?? 0;
      }
    }
    return sum.map((channel) => channel / (width * 3));
  };
  /** Through the blob's middle, keeping the right. */
  const forcedPlane = [
    right.x / FORCED_CLIP_FADE_METRES,
    right.z / FORCED_CLIP_FADE_METRES,
    0,
  ] as const;
  const drawWith = (plane: readonly [number, number, number]): number[][] => {
    const forcedFirst = first.clone();
    const forcedSecond = second.clone();
    forcedFirst.array.set(plane, 0);
    forcedSecond.array.set(NO_CLIP_PLANE, 0);
    geometry.setAttribute('blobClipFirst', forcedFirst);
    geometry.setAttribute('blobClipSecond', forcedSecond);
    drawnUnread(view, scene, 3, size);
    view.render(scene);
    const read = [mean(keptAt), mean(clippedAt)];
    geometry.setAttribute('blobClipFirst', first);
    geometry.setAttribute('blobClipSecond', second);
    return read;
  };
  const [keptForced, clippedForced] = drawWith(forcedPlane);
  const [keptControl, clippedControl] = drawWith(NO_CLIP_PLANE);
  showGroundBlobsOf(view, false);
  drawnUnread(view, scene, 3, size);
  view.render(scene);
  const keptHidden = mean(keptAt);
  const clippedHidden = mean(clippedAt);
  showGroundBlobsOf(view, true);
  drawnUnread(view, scene, 3, size);
  view.render(scene);
  const point = (
    at: { x: number; y: number; z: number; metres: number; pixels: number },
    forced: number[] | undefined,
    control: number[] | undefined,
    hidden: number[],
  ): GroundBlobClipPoint => {
    const rim = a.rim(at.x, at.z);
    // Where the eye sees THROUGH to this ground: the blob lies a hand above it,
    // which from a low eye is a fifth of a metre nearer, a seventh of the fade.
    const { eye } = cameraRig(scene.camera);
    const nearer = GROUND_BLOB_LIFT_METRES / (eye.y - at.y);
    const seen = { x: at.x + (eye.x - at.x) * nearer, z: at.z + (eye.z - at.z) * nearer };
    return {
      metres: at.metres,
      pixels: at.pixels,
      clear: clearOfTrees(at, HALF),
      rim,
      expected: groundBlobAlpha(rim),
      expectedForced:
        groundBlobAlpha(rim) *
        roadClipFade(
          Float32Array.of(...forcedPlane, ...NO_CLIP_PLANE),
          0,
          seen.x - a.x,
          seen.z - a.z,
        ),
      forced: forced ?? [],
      control: control ?? [],
      hidden,
    };
  };
  return {
    measured: true,
    kept: point(keptAt, keptForced, keptControl, keptHidden),
    clipped: point(clippedAt, clippedForced, clippedControl, clippedHidden),
  };
}

/**
 * The realistic world, measured in a real engine — ADR 0026, #425, #474, #369.
 *
 * What jsdom cannot see, and each is one field of {@link RealisticMeasurement}:
 *
 * - **D-7's fallback**: a realistic rung given to a view before any world is
 *   loaded draws the stylised world, and a load that cannot reach its files
 *   says so in the sentence a rider would read.
 * - **D-11 over a real scene**: every physically based material on a visible
 *   mesh is one `three-renderer.ts` constructed, and nothing is the
 *   `MeshPhysicalMaterial` a glTF's extensions would have made `GLTFLoader`
 *   build.
 * - **#242 after light and tone mapping**: the road 20 m ahead on the
 *   steepest climb and the steepest descent, read back off the drawing
 *   buffer, with the control — the same two routes level, which must read
 *   alike, so the contrast measured is the tint's and not the probe's.
 * - **One draw call for the road**, by emptying it.
 * - **#349 for the realistic rider**: the cranks turned, the picture changed;
 *   the cadence gone, the legs held.
 * - **D-3's step down** to the stylised ladder's top, whole.
 */
async function realisticProbe(): Promise<RealisticMeasurement> {
  const WIDTH = 640;
  const HEIGHT = 360;
  // ⚠️ Sized through the VIEW, never by reading the canvas back: `create`
  // applies the view's own size, one CSS pixel, to the canvas before anything
  // resizes it, so `view.resize(canvas.width, …)` asks for a 1 × 1 buffer —
  // which the first version of this probe did, and read four black pixels.
  const canvasOf = (): HTMLCanvasElement => document.createElement('canvas');
  const top = REALISTIC_LADDER[0] as QualitySettings;

  // D-7, before anything is loaded: the rung asks for realism and gets the stylised world.
  const early = threeGameRenderer.create(canvasOf(), top);
  const fallbackWorld = drawnWorldOf(early);
  early.destroy();
  const unreachable = (): Promise<never> => Promise.reject(new Error('Failed to fetch'));
  const failed = await loadRealisticWorld({
    model: unreachable,
    texture: unreachable,
    sky: unreachable,
  });
  const failedNotice = realisticWorldNotice(failed) ?? '';
  phaseEnds('realistic: fallback and failed load');

  const started = performance.now();
  // #475: through the renderer the product ships, which is how `GameView`
  // asks — so a `threeGameRenderer.loadRealisticWorld` that stopped loading
  // anything would leave every realistic assertion below reading the stylised
  // world.
  const outcome = await threeGameRenderer.loadRealisticWorld();
  const loadMs = performance.now() - started;
  phaseEnds('realistic: loadRealisticWorld');

  const steepness = GRADIENT_TINT_FULL_SCALE_PERCENT / 100 + 0.02;
  const climb = northRoute(2_000, (along) => along * steepness);
  const descent = northRoute(2_000, (along) => 2_000 * steepness - along * steepness);
  const level = northRoute(2_000, () => 10);
  const riding = (
    profile: ReturnType<typeof northRoute>,
    distance: number,
    build: FrameBuild = sceneFrame,
  ): SceneFrame => {
    const start = atStartLine(profile);
    return build({
      profile,
      origin: corridorOrigin(profile),
      state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
      crankAngle: 0.4,
    });
  };

  const canvas = canvasOf();
  const view = threeGameRenderer.create(canvas, top);
  view.resize(WIDTH, HEIGHT);
  const gl = canvas.getContext('webgl2');
  if (gl === null) {
    view.destroy();
    return {
      ...NO_REALISTIC,
      fallbackWorld,
      failedLoad: failed.loaded
        ? { loaded: true, offline: false }
        : { loaded: false, offline: failed.offline },
      failedNotice,
    };
  }
  const drawnWorld = drawnWorldOf(view);
  const bridgesWearStone = bridgesWearStoneOf(view);
  const wooded = riding(valleyRoute(), 900);

  let texturesCreated = 0;
  countingTextures((textures) => {
    view.render(wooded);
    texturesCreated = textures();
  });
  // #618: to here is the first realistic frame — the load, a view, and the
  // frame that uploads what it draws — finished on the GPU.
  gl.finish();
  const firstFrameMs = performance.now() - started;
  const materials = sceneMaterialsOf(view).filter((each) => each.visible);
  const standard = materials.filter((each) => each.type === 'MeshStandardMaterial');
  const impostors = materials.filter((each) => each.type === 'ShaderMaterial' && each.constructed);

  let drawCalls = 0;
  let drawCallsWithoutRoad = 0;
  // ⚠️ Non-empty calls only: three still issues a road's draw with a count of
  // zero when its index list is empty, so a plain count cannot tell a road
  // from no road. @see countingNonEmptyDrawCalls
  countingNonEmptyDrawCalls((calls) => {
    view.render(wooded);
    const before = calls();
    view.render(wooded);
    drawCalls = calls() - before;
    const roadless: SceneFrame = {
      ...wooded,
      corridor: { ...wooded.corridor, indices: new Uint32Array(0) },
    };
    view.render(roadless);
    const middle = calls();
    view.render(roadless);
    drawCallsWithoutRoad = calls() - middle;
  });
  phaseEnds('realistic: view, textures, draw calls');

  const textures = await textureProbe(canvasOf);
  phaseEnds('realistic: texture formats — #618');

  const roadLuminance = (frame: SceneFrame): number => {
    const bare: SceneFrame = { ...frame, markers: [], scatter: [] };
    view.render(bare);
    view.render(bare);
    return meanLuminanceAround(gl, pixelFor(bare, canvas, onTheRoad(bare, 20, 1.5)), 3);
  };
  // #544: the distant hills on a level road, and from the top of a descent —
  // where the rider stands above most of the ridge, which is where the
  // photograph's own field and treeline used to show above the hills — then
  // the same frames with the horizon put back to the stylised world's.
  const horizonFrames = [
    { name: 'level', frame: riding(level, 400), columns: [-30, 30] },
    { name: 'descent', frame: riding(descent, 300), columns: [30, 45] },
  ].map((each) => ({ ...each, frame: { ...each.frame, markers: [], scatter: [] } }));
  const readHorizon = (fromSky: boolean): HorizonReading[] => {
    horizonFromSkyOf(view, fromSky);
    return horizonFrames.flatMap(({ name, frame, columns }) => {
      view.render(frame);
      view.render(frame);
      return columns.map((off) => horizonReading(gl, canvas, frame, name, off, fromSky));
    });
  };
  const horizon = readHorizon(true);
  const horizonColours = horizonColoursOf(view);
  const horizonControl = readHorizon(false);
  const horizonColoursControl = horizonColoursOf(view);
  // The control's last frame is the descent's; its fog is that frame's world
  // horizon, as `three-renderer.ts` §`#updateWorld` sets it with no sky.
  const lastControlWorld = horizonFrames[horizonFrames.length - 1]?.frame.world;
  const horizonControlExpected =
    lastControlWorld === undefined
      ? []
      : [16, 8, 0].map((shift) =>
          srgbByteToLinear((lastControlWorld.horizonColour >> shift) & 0xff),
        );
  horizonFromSkyOf(view, true);
  phaseEnds('realistic: horizon');

  // #622: the air — towards the sun and away, the table flattened, the valley.
  const air = airProbe(view, gl, canvas, riding);
  phaseEnds('realistic: air — #622');

  // #628: the wheel track, before the climb and descent are read with the wear on.
  const roadWear = roadWearProbe(view, gl, canvas, riding, slantedLevelRoute(), [
    { slope: 'climb', route: slantedLevelRoute(steepness) },
    { slope: 'descent', route: slantedLevelRoute(-steepness) },
  ]);
  phaseEnds('realistic: road wear — #628');

  // #627: the ground, on the hill.
  const groundBlend = groundBlendProbe(view, gl, canvas, riding);
  phaseEnds('realistic: ground blend — #627');

  // #1523: the owner's cost levers, out of the programs and back.
  const surfacePrograms = surfaceProgramProbe(view, riding(level, 400));
  phaseEnds('realistic: surface programs — #1523');

  // #1523: the bounds draw the picture the unbounded surfaces drew.
  const surfaceBounds = surfaceBoundsProbe(view, gl, canvas, riding);
  phaseEnds('realistic: surface bounds — #1523');

  // #4639: the same road with the hue out and with the variation out.
  const surfaceLook = surfaceLookProbe(view, gl, canvas, riding);
  phaseEnds('realistic: surface look — #4639');

  // #4723: each distance fade of the road and the ground, at known distances.
  // Before the shade's probe, as #4723 left it. Three probes after it were
  // found to go by which was called last, and those three settle first now:
  // the firs', the smoothing's and the blobs' (#4758, `settledOn`).
  const distanceFades = distanceFadeProbe(
    view,
    gl,
    canvas,
    riding(level, 400),
    riding(level, 400 + FADE_SHIFT_METRES),
    top,
    { width: WIDTH, height: HEIGHT },
  );
  phaseEnds('realistic: distance fades — #4723');

  // #4682: one tree's shade, under two windows, and a file's.
  const shade = shadeProbe(view, gl, canvas, riding);
  phaseEnds('realistic: shade — #4682');

  // #1523: the firs' depth pre-pass draws the picture the firs drew without it.
  // #4758: read in spite of any probe called before it, so the worst one could
  // leave is left first.
  const size = { width: WIDTH, height: HEIGHT };
  leftUnsettled(view, riding(level, 400), size);
  // #4915: and with the product's bake, a piece a frame. Baked whole on its
  // frame the window is there by the first read whether `settledOn` waits for
  // it or not; so, without that wait the check below is 42 levels out.
  shadeBakedWhole(false);
  const firPrepass = firPrepassProbe(view, gl, canvas, wooded, size);
  shadeBakedWhole(true);
  phaseEnds('realistic: fir depth pre-pass — #1523');

  // #1534: no tree, shrub or rock drawn on a village's ground.
  const settlementClearing = settlementClearingProbe(view, riding);
  phaseEnds('realistic: settlement clearing — #1534');

  // #679: the finish gantry, read, and what the gantries cost.
  const gantry = gantryProbe(view, gl, canvas, riding);
  phaseEnds('realistic: gantry — #679');

  // #966: the wordmark on a loop's gate and a billboard, and since #978 on a
  // finish gate, read.
  const logos = logoProbe(view, gl, canvas, riding);
  phaseEnds('realistic: wordmark — #966');

  // #629: the water, on the lake.
  const waterReflection = waterReflectionProbe(view, gl, canvas, riding);
  phaseEnds('realistic: water reflection — #629');

  // #4638: the wooded frame through each smoothing — toned, and fogged from #703's table.
  // #4758: each is compared with the first of them, so the trees settle before it.
  leftUnsettled(view, riding(level, 400), size);
  settledOn(view, wooded, size);
  const edgeSmoothing = smoothingsAgainstPlain(view, gl, wooded, top, WIDTH, HEIGHT);
  phaseEnds('realistic: edge smoothing — #4638');

  const climbLuminance = roadLuminance(riding(climb, 400));
  const descentLuminance = roadLuminance(riding(descent, 400));
  // #628: the same two with the wear off — what the wear spent of the margin.
  roadWearOf(view, false);
  const unwornClimbLuminance = roadLuminance(riding(climb, 400));
  const unwornDescentLuminance = roadLuminance(riding(descent, 400));
  roadWearOf(view, true);
  const levelClimbLuminance = roadLuminance(riding(level, 400));
  const levelDescentLuminance = roadLuminance(riding(level, 400));

  // #349 for the realistic rider: a quarter turn changes the picture; a frame
  // that carries no angle holds the last one.
  const withCrank = (angle: number | undefined): SceneFrame => ({
    ...wooded,
    scatter: [],
    markers: wooded.markers.map((marker) =>
      marker.kind === 'rider' ? { ...marker, crankAngle: angle } : marker,
    ),
  });
  const whole = (): Uint8Array => readRegion(gl, 0, 0, canvas.width, canvas.height);
  view.render(withCrank(0.4));
  view.render(withCrank(0.4));
  const atRest = whole();
  view.render(withCrank(0.4 + Math.PI / 2));
  const turned = whole();
  view.render(withCrank(undefined));
  const held = whole();
  // #4944: the wheels, from beside the rider, where a turn of the spokes shows.
  const wheelTurn = ((): WheelTurnReading => {
    const rider = wooded.markers.find((marker) => marker.kind === 'rider');
    if (rider === undefined) return NO_REALISTIC.wheelTurn;
    const beside = (wheelAngle: number, steer: number): Uint8Array => {
      const frame: SceneFrame = {
        ...wooded,
        scatter: [],
        markers: [{ ...rider, wheelAngle, steer }],
        // The chase camera's own distance, looking across the bicycle.
        camera: {
          ...wooded.camera,
          x: rider.x,
          y: rider.y,
          z: rider.z,
          headingX: rider.headingZ,
          headingZ: -rider.headingX,
          eyeRoadY: rider.y,
          targetRoadY: rider.y,
        },
      };
      view.render(frame);
      view.render(frame);
      return whole();
    };
    const steer = 0.3;
    // A quarter turn and half the angle between two spokes, so that every spoke
    // stands where none was, and a wheel turned about anything but its own
    // axle has left its place.
    const turn = Math.PI / 2 + Math.PI / 20;
    const [straight, steered] = [beside(0, 0), beside(0, steer)];
    return {
      turned: pixelsChanged(straight, beside(turn, 0)),
      held: pixelsChanged(straight, beside(0, 0)),
      wholeTurn: pixelsChanged(straight, beside(2 * Math.PI, 0)),
      steeredTurned: pixelsChanged(steered, beside(turn, steer)),
    };
  })();
  phaseEnds('realistic: wheels — #4944');
  // #625: the shoulders read off the belt's own bones on two frames half a
  // stroke apart — pedalling, and with no cadence (the control).
  // #4644: each pair two breaths after the last, by when the stroke's motion
  // has eased in or out on the ride's clock.
  const shoulderAcross = (angle: number, pedalling: number, seconds: number): number => {
    const frame: SceneFrame = {
      ...wooded,
      scatter: [],
      markers: wooded.markers.map((marker) =>
        marker.kind === 'rider'
          ? {
              ...marker,
              crankAngle: angle,
              pedalling,
              rideSeconds: marker.rideSeconds + seconds,
            }
          : marker,
      ),
    };
    view.render(frame);
    const rider = frame.markers.find((marker) => marker.kind === 'rider');
    const at = realisticShouldersOf(view);
    if (rider === undefined || at === undefined) return Number.NaN;
    // Across the bicycle: its own +X, `(headingZ, −headingX)`.
    return at.x * rider.headingZ - at.z * rider.headingX;
  };
  const pedalled = 2 * BREATH_SECONDS;
  const shoulderRock = Math.abs(
    shoulderAcross(Math.PI / 2, 1, pedalled) - shoulderAcross(1.5 * Math.PI, 1, pedalled),
  );
  const coasted = 4 * BREATH_SECONDS;
  const shoulderRockControl = Math.abs(
    shoulderAcross(Math.PI / 2, 0, coasted) - shoulderAcross(1.5 * Math.PI, 0, coasted),
  );
  phaseEnds('realistic: road luminance and cranks');

  // #2596: a bot held between the camera and the rider, the realistic bodies'.
  const riderFade = riderFadeProbe(view, gl, canvas, riding(level, 400));
  // And what it costs: the draw calls of the rider alone, with that bot faded
  // out, and with it whole (the control) — a body faded out entirely is not
  // drawn, and the bicycles' instanced calls are the same either way.
  const riderFadeCalls = ((): { alone: number; faded: number; whole: number } => {
    const base = riding(level, 400);
    const rider = base.markers.find((marker) => marker.kind === 'rider');
    if (rider === undefined) return { alone: 0, faded: 0, whole: 0 };
    const alone: SceneFrame = { ...base, scatter: [], markers: [rider] };
    const withBot: SceneFrame = {
      ...alone,
      markers: [rider, behind(rider, FADE_PROBE_BEHIND_METRES, 0)],
    };
    let counted = { alone: 0, faded: 0, whole: 0 };
    // #4736: counted, never read back: drawn small. @see drawnUnread
    view.resize(WIDTH / 4, HEIGHT / 4);
    countingNonEmptyDrawCalls((calls) => {
      const of = (frame: SceneFrame): number => {
        view.render(frame);
        const before = calls();
        view.render(frame);
        return calls() - before;
      };
      const faded = of(withBot);
      riderFadeOf(view, 'off');
      const whole = of(withBot);
      riderFadeOf(view, 'fade');
      counted = { alone: of(alone), faded, whole };
    });
    view.resize(WIDTH, HEIGHT);
    return counted;
  })();
  phaseEnds('realistic: rider fade — #2596');

  // #626: the rider's shadow from 6 m straight above — nearly: a heading a
  // thousandth of a unit long puts `cameraRig`'s eye and target a few
  // millimetres apart over the rider, and still tells three which way the
  // picture is up, where a heading of nothing does not — with the rider left
  // out, drawn three ways: the silhouette, the round blob it replaced (the
  // control), and no contact shadow at all, which is what "shadowed" is read
  // against. A ground point is in shadow where it is at least half as dark as
  // that shadow's own whole darkness.
  const riderShadow = ((): {
    readonly shape: ShadowShape;
    readonly control: ShadowShape;
    readonly black: ShadowShape;
    readonly contact: TyreContact;
  } => {
    const base = riding(level, 400);
    const rider = base.markers.find((marker) => marker.kind === 'rider');
    const silhouette = realisticSilhouetteOf(view);
    const thrown = { x: 0, z: 0 };
    if (rider === undefined || silhouette === undefined) {
      return {
        shape: NO_SHADOW_SHAPE,
        control: NO_SHADOW_SHAPE,
        black: NO_SHADOW_SHAPE,
        contact: NO_TYRE_CONTACT,
      };
    }
    silhouetteThrow(rider, base.world.sun, thrown);
    const above: SceneFrame = {
      ...base,
      scatter: [],
      markers: [rider],
      camera: {
        x: rider.x,
        y: rider.y,
        z: rider.z,
        headingX: SHADOW_HEADING_SHARE * rider.headingX,
        headingZ: SHADOW_HEADING_SHARE * rider.headingZ,
        eyeRoadY: rider.y + SHADOW_ALTITUDE_METRES - CAMERA_ABOVE_METRES,
        targetRoadY: rider.y,
        targetAheadMetres: CAMERA_TARGET_AHEAD_METRES,
      },
    };
    // `inTheFrame`'s projection, with the right-hand vector normalised: it
    // takes the pose's heading as a unit vector, and this one is not.
    const rig = cameraRig(above.camera);
    const forwardLength = Math.hypot(
      rig.target.x - rig.eye.x,
      rig.target.y - rig.eye.y,
      rig.target.z - rig.eye.z,
    );
    const forward = {
      x: (rig.target.x - rig.eye.x) / forwardLength,
      y: (rig.target.y - rig.eye.y) / forwardLength,
      z: (rig.target.z - rig.eye.z) / forwardLength,
    };
    const right = { x: -rider.headingZ, z: rider.headingX };
    const up = {
      x: -right.z * forward.y,
      y: right.z * forward.x - right.x * forward.z,
      z: right.x * forward.y,
    };
    const aspect = canvas.width / canvas.height;
    const tangent = verticalHalfTangent(aspect);
    const overhead = (point: {
      readonly x: number;
      readonly y: number;
      readonly z: number;
    }): { readonly x: number; readonly y: number } => {
      const to = { x: point.x - rig.eye.x, y: point.y - rig.eye.y, z: point.z - rig.eye.z };
      const depth = to.x * forward.x + to.y * forward.y + to.z * forward.z;
      const across = (1 + (to.x * right.x + to.z * right.z) / (depth * tangent * aspect)) / 2;
      const down = (1 - (to.x * up.x + to.y * up.y + to.z * up.z) / (depth * tangent)) / 2;
      return { x: canvas.width * across, y: canvas.height * (1 - down) };
    };
    realisticRidersShownOf(view, false);
    const drawn = (): Uint8Array => {
      view.render(above);
      view.render(above);
      return whole();
    };
    const silhouetteDrawn = drawn();
    riderSilhouetteDarknessOf(view, 1);
    const blackDrawn = drawn();
    riderSilhouetteDarknessOf(view, 0);
    const contactDrawn = drawn();
    riderSilhouetteDarknessOf(view, undefined);
    riderSilhouettesOf(view, false);
    const blobDrawn = drawn();
    view.setQuality({ ...top, riderShadows: 'none' });
    const bare = drawn();
    view.setQuality(top);
    riderSilhouettesOf(view, true);
    realisticRidersShownOf(view, true);
    const encodedAt = (pixels: Uint8Array, x: number, y: number): number => {
      const at = (Math.round(y) * canvas.width + Math.round(x)) * 4;
      return (pixels[at] ?? 0) + (pixels[at + 1] ?? 0) + (pixels[at + 2] ?? 0);
    };
    // `darkness` is how dark a point wholly in this shadow is drawn, as an alpha:
    // a point is in the shadow where it is at least half that dark. #4644: a
    // shadow with a soft edge has no other line round it, and the twin's is at
    // half too.
    const pixelOnTheRoad = (
      across: number,
      along: number,
    ): { readonly x: number; readonly y: number } =>
      overhead({
        x: rider.x + across * rider.headingZ + along * rider.headingX,
        y: rider.y,
        z: rider.z - across * rider.headingX + along * rider.headingZ,
      });
    const shapeOf = (pixels: Uint8Array, twin: boolean, darkness: number): ShadowShape => {
      let covered = 0;
      let both = 0;
      let either = 0;
      let coreDrawn = 0;
      let coreBare = 0;
      let [acrossLow, acrossHigh, alongLow, alongHigh] = [Infinity, -Infinity, Infinity, -Infinity];
      for (let across = -2.5; across <= 2.5; across += SHADOW_GRID_METRES) {
        for (let along = -2.5; along <= 3; along += SHADOW_GRID_METRES) {
          const pixel = pixelOnTheRoad(across, along);
          if (pixel.x < 0 || pixel.y < 0 || pixel.x >= canvas.width || pixel.y >= canvas.height) {
            continue;
          }
          const without = encodedAt(bare, pixel.x, pixel.y);
          const shaded = encodedAt(pixels, pixel.x, pixel.y) < (1 - darkness / 2) * without;
          const coverage = twin ? silhouetteCoverage(silhouette, thrown, across, along) : 0;
          const predicted = coverage > 0.5;
          // #4644: clear of the contact at the tyres, which is another darkness.
          if (coverage >= SHADOW_CORE_COVERAGE && tyreContact(across, along) === 0) {
            coreDrawn += encodedAt(pixels, pixel.x, pixel.y);
            coreBare += encodedAt(bare, pixel.x, pixel.y);
          }
          if (shaded && predicted) both += 1;
          if (shaded || predicted) either += 1;
          if (!shaded) continue;
          covered += 1;
          acrossLow = Math.min(acrossLow, across);
          acrossHigh = Math.max(acrossHigh, across);
          alongLow = Math.min(alongLow, along);
          alongHigh = Math.max(alongHigh, along);
        }
      }
      const cell = SHADOW_GRID_METRES * SHADOW_GRID_METRES;
      const box =
        (acrossHigh - acrossLow + SHADOW_GRID_METRES) * (alongHigh - alongLow + SHADOW_GRID_METRES);
      return {
        fill: covered === 0 ? 0 : (covered * cell) / box,
        squareMetres: covered * cell,
        agreement: either === 0 ? 0 : both / either,
        darkening: coreBare === 0 ? 0 : 1 - coreDrawn / coreBare,
      };
    };
    const contactOf = (pixels: Uint8Array): TyreContact => {
      let [points, atTyres, atTyresBare, elsewhereLargest] = [0, 0, 0, 0];
      for (let across = -1; across <= 1; across += SHADOW_GRID_METRES / 2) {
        for (let along = -1.5; along <= 1.5; along += SHADOW_GRID_METRES / 2) {
          const { x, y } = pixelOnTheRoad(across, along);
          const taken = tyreContact(across, along);
          if (taken >= AT_A_TYRE) {
            points += 1;
            atTyres += encodedAt(pixels, x, y);
            atTyresBare += encodedAt(bare, x, y);
          }
          // Two points of the grid clear of it, so no pixel here straddles its edge.
          const reach = SHADOW_GRID_METRES;
          const clear = [-reach, 0, reach].every((aside) =>
            [-reach, 0, reach].every((on) => tyreContact(across + aside, along + on) === 0),
          );
          if (!clear) continue;
          elsewhereLargest = Math.max(
            elsewhereLargest,
            Math.abs(encodedAt(pixels, x, y) - encodedAt(bare, x, y)),
          );
        }
      }
      return {
        darkening: atTyresBare === 0 ? 0 : 1 - atTyres / atTyresBare,
        points,
        elsewhereLargest,
      };
    };
    const black = shapeOf(blackDrawn, true, 1);
    const { darkening } = shapeOf(silhouetteDrawn, true, 1);
    return {
      shape: shapeOf(silhouetteDrawn, true, darkening / Math.max(1e-6, black.darkening)),
      control: shapeOf(blobDrawn, false, CONTACT_SHADOW_DARKNESS),
      black,
      contact: contactOf(contactDrawn),
    };
  })();
  phaseEnds('realistic: rider shadow — #626');

  // #500: a house on the road 24 m ahead, turned to face the camera, and its
  // front ground-floor window read back — then the same square on a view
  // built with no openings, which must read the wall. Without the control, a
  // dark square could be a shadow, the fog or a house that was never drawn.
  const houseFrame = ((): SceneFrame => {
    const base = riding(level, 400);
    const at = onTheRoad(base, 24, 0);
    const towards = onTheRoad(base, 10, 0);
    const rotation = Math.atan2(towards.x - at.x, towards.z - at.z);
    const house: ScatterItem = { kind: 'building', ...at, rotation, scale: 1, variant: 0 };
    return { ...base, markers: [], scatter: [house] };
  })();
  const onTheHouse = (u: number, v: number, w: number): { x: number; y: number; z: number } => {
    const [house] = houseFrame.scatter;
    const face = buildingPlan('building', 0).openings.find(
      (opening) => opening.face.normal[2] > 0.999,
    )?.face;
    if (house === undefined || face === undefined) return { x: 0, y: 0, z: 0 };
    const [x, y, z] = onFace(face, u, v, w);
    const cos = Math.cos(house.rotation);
    const sin = Math.sin(house.rotation);
    return { x: house.x + x * cos + z * sin, y: house.y + y, z: house.z - x * sin + z * cos };
  };
  const frontWindow = buildingPlan('building', 0).openings.find(
    (opening) => opening.face.normal[2] > 0.999 && opening.kind === 'window',
  );
  const windowCentre = (() => {
    const us = frontWindow?.outline.map(([u]) => u) ?? [0];
    const vs = frontWindow?.outline.map(([, v]) => v) ?? [0];
    return {
      u: (Math.min(...us) + Math.max(...us)) / 2,
      v: (Math.min(...vs) + Math.max(...vs)) / 2,
    };
  })();
  const meanRgbAround = (
    context: WebGL2RenderingContext,
    point: { readonly x: number; readonly y: number; readonly z: number },
  ): number[] => {
    const centre = pixelFor(houseFrame, canvas, point);
    const half = 1;
    const side = half * 2 + 1;
    const pixels = readRegion(
      context,
      Math.round(centre.x) - half,
      Math.round(centre.y) - half,
      side,
      side,
    );
    let [red, green, blue] = [0, 0, 0];
    for (let at = 0; at < pixels.length; at += 4) {
      red += pixels[at] ?? 0;
      green += pixels[at + 1] ?? 0;
      blue += pixels[at + 2] ?? 0;
    }
    return [red, green, blue].map((channel) => channel / (side * side));
  };
  const glassPoint = onTheHouse(windowCentre.u, windowCentre.v, -OPENING_RECESS_METRES);
  // The wall beside it: half-way between the window and the door, at the same height.
  const wallPoint = onTheHouse(windowCentre.u / 2, windowCentre.v, 0);
  view.render(houseFrame);
  view.render(houseFrame);
  const windowGlass = meanRgbAround(gl, glassPoint);
  const windowWall = meanRgbAround(gl, wallPoint);
  setBuildingOpenings(false);
  const plainHouseCanvas = canvasOf();
  let plainHouse: ReturnType<typeof threeGameRenderer.create>;
  try {
    plainHouse = threeGameRenderer.create(plainHouseCanvas, top);
    plainHouse.resize(WIDTH, HEIGHT);
    plainHouse.render(houseFrame);
    plainHouse.render(houseFrame);
  } finally {
    // Only after it has drawn: whenever a view builds its belts, this one's are
    // built with none, and every view after it with them again — and in a
    // `finally`, so a throw above cannot leave every later view with none.
    setBuildingOpenings(true);
  }
  const plainHouseGl = plainHouseCanvas.getContext('webgl2');
  const windowControl = plainHouseGl === null ? [] : meanRgbAround(plainHouseGl, glassPoint);
  plainHouse.destroy();
  phaseEnds('realistic: house window');

  // #2596: the fade is off from the tint probe (#621) to the kit probe (#623),
  // and for every probe between them: the tints (#621), pavement (#1535), the
  // mapped side's pavement (#1551), people (#1541), the scenery cyclists
  // (#2722), levelling (#1547), the tread (#624) and the kit (#623). #621 and
  // #623 draw a bot and the ghost in the rider's own place under a camera
  // brought close, which is the space a rider other than the rider's own fades
  // out of, and they read each rider's colours, so they read them with the fade
  // off. Of the six between, five draw no rider but the rider's own, which
  // never fades, so it changes nothing for them; the scenery cyclists' probe
  // reads where the cyclists are drawn, which the fade would hide when one
  // passes under the camera, so it too wants the fade off. In a `finally`, so a throw cannot leave every later probe unfaded.
  // A probe added inside this window runs with the fade off: name it here.
  riderFadeOf(view, 'off');
  let tint: ReturnType<typeof tintProbe>;
  let pavement: ReturnType<typeof pavementProbe>;
  let mappedPavement: ReturnType<typeof mappedPavementProbe>;
  let people: ReturnType<typeof peopleProbe>;
  let sceneryCyclists: ReturnType<typeof sceneryCyclistsProbe>;
  let levelling: ReturnType<typeof levellingProbe>;
  let tread: ReturnType<typeof treadProbe>;
  let kit: ReturnType<typeof kitProbe>;
  try {
    // #621, on the same view and the level road.
    tint = tintProbe(view, gl, canvas, riding(level, 400), { width: WIDTH, height: HEIGHT });
    phaseEnds('realistic: seeded tints');

    // #1535, on the same view: a village's pavement, in ambientCG's paving.
    pavement = pavementProbe(view, gl, canvas);
    phaseEnds('realistic: pavement — #1535');

    // #1551, on the same view and #1535's village: the pavement on the mapped side.
    mappedPavement = mappedPavementProbe(view, gl, canvas);
    phaseEnds('realistic: pavement on the mapped side — #1551');

    // #1541, on the same view and #1535's village: people, never on the carriageway.
    people = peopleProbe(view, gl, canvas);
    phaseEnds('realistic: people — #1541');

    // #2722, on the same view: the scenery cyclists, on a winding road.
    sceneryCyclists = sceneryCyclistsProbe(view, gl, canvas, { width: WIDTH, height: HEIGHT });
    phaseEnds('realistic: scenery cyclists — #2722');

    // #1547, on the same view: the ground under a mapped town, levelled.
    levelling = levellingProbe(view);
    phaseEnds('realistic: a town on the flat — #1547');

    // #624, on the same view and the same road.
    tread = treadProbe(view, gl, canvas, riding(level, 400));
    phaseEnds('realistic: the tread — #624');

    // #623, on the same view and the same road.
    kit = kitProbe(view, gl, canvas, riding(level, 400));
  } finally {
    riderFadeOf(view, 'fade');
  }
  phaseEnds('realistic: the kit — #623');

  // #620, on the same view and the same road; then what a whole wooded frame
  // spends on its blobs.
  leftUnsettled(view, riding(valleyRoute(), 500), size);
  const groundingProbe = groundBlobProbe(view, gl, canvas, riding(level, 400), top, size);
  view.render(wooded);
  view.render(wooded);
  const woodedBlobs = groundBlobsOf(view);
  const grounding: GroundBlobMeasurement = {
    ...groundingProbe,
    woodedBlobs: woodedBlobs.blobs,
    woodedTriangles: woodedBlobs.triangles,
  };
  phaseEnds('realistic: ground blobs');

  // #4728, on the same view and the same road: the snow beside the rider.
  const nearSnow = nearSnowProbe(view, gl, canvas, riding(level, 400), top, {
    width: WIDTH,
    height: HEIGHT,
  });
  phaseEnds('realistic: near snow — #4728');

  // #4759, on the same view and the same road: half of it under snow, in patches.
  const partSnow = partSnowProbe(view, gl, canvas, [riding(level, 420), riding(level, 1_700)], {
    width: WIDTH,
    height: HEIGHT,
  });
  phaseEnds('realistic: part snow — #4759');

  // The same frame in the stylised world, on a view of its own: how much of the
  // picture the realistic world actually changed.
  const plainCanvas = canvasOf();
  const plain = threeGameRenderer.create(plainCanvas, qualitySettings(0));
  plain.resize(WIDTH, HEIGHT);
  const plainGl = plainCanvas.getContext('webgl2');
  plain.render(wooded);
  const stylisedPixels =
    plainGl === null
      ? new Uint8Array(0)
      : readRegion(plainGl, 0, 0, plainCanvas.width, plainCanvas.height);
  view.render(wooded);
  const realisticPixels = whole();
  const worldChangedShare =
    stylisedPixels.length === realisticPixels.length
      ? pixelsChanged(stylisedPixels, realisticPixels) / (canvas.width * canvas.height)
      : 0;
  // #622: which of each world's fogged meshes breathe the realistic air.
  const fogged = (list: ReturnType<typeof sceneMaterialsOf>) =>
    list.filter((each) => each.visible && each.fogged);
  const realisticFogged = fogged(sceneMaterialsOf(view));
  const stylisedFogged = fogged(sceneMaterialsOf(plain));
  const atmosphere = {
    realisticTaught: realisticFogged.filter((each) => each.atmospheric).length,
    realisticUntaught: realisticFogged.filter((each) => !each.atmospheric && !each.shared).length,
    realisticShared: realisticFogged.filter((each) => each.shared).length,
    stylisedTaught: stylisedFogged.filter((each) => each.atmospheric).length,
    stylisedFogged: stylisedFogged.length,
  };
  phaseEnds('realistic: stylised comparison');

  // #478: the same frame at the top rung and at a rung with a budget of six.
  // Only the budget differs, so the world is not rebuilt between the two.
  // #4736: both counted, never read back: drawn small. @see drawnUnread
  view.resize(WIDTH / 4, HEIGHT / 4);
  view.render(wooded);
  const sceneryDrawnTop = sceneryDrawnOf(view);
  view.setQuality({
    ...top,
    scatterItems: REALISTIC_PROBE_BUDGET,
    structureItems: 0,
  });
  view.render(wooded);
  const sceneryDrawnBudgeted = sceneryDrawnOf(view);
  view.setQuality(top);
  view.resize(WIDTH, HEIGHT);

  // #4774: a frame on a made-up hill, in each world's own view. Each frame
  // is built and drawn before the next is: its slopes are lent.
  const slopedIn = (drawn: GameView): number => {
    const hill = riding(hillRoute(), 1_250);
    drawn.render(hill);
    return slopedSceneryOf(drawn);
  };
  const slopedDrawnRealistic = slopedIn(view);
  const slopedOnTheHill = (() => {
    const hill = riding(hillRoute(), 1_250);
    const slopes = hill.scatterSlopes ?? [];
    return hill.scatter.filter((_, at) => (slopes[at] ?? 0) !== 0).length;
  })();

  // #619. ⚠️ Every comparison below reads two frames of ONE settled hand-over
  // (#617 walks a tree between levels over ten frames): the frame is rendered
  // until it has settled, and after that each change is one more render of the
  // same pose, so a difference is the lever and never a tree mid-way. Settling
  // is paid twice — once here and once after the rung change below, whose
  // budget re-ranks the trees — because this load is already the browser
  // gate's longest (#644).
  // #4736: and at a sixteenth of the pixels, which no hand-over reads. @see drawnUnread
  const settle = (frame: SceneFrame): void => {
    drawnUnread(view, frame, 11, { width: WIDTH, height: HEIGHT });
  };
  const drawnOnce = (): Uint8Array => {
    view.render(wooded);
    return whole();
  };
  // #619 lever 1: the canopy after every opaque draw — then the control, the
  // order three chose unasked, which must interleave and draw the same picture.
  // `drawOrderOf` draws the frame it reports, so its pixels are read after it.
  settle(wooded);
  const foliageOrder = foliageOrderOf(drawOrderOf(view, wooded));
  const orderedPixels = whole();
  foliageOrderedOf(view, false);
  const foliageOrderControl = foliageOrderOf(drawOrderOf(view, wooded));
  const unorderedPixels = whole();
  foliageOrderedOf(view, true);
  const foliageOrderChangedPixels = pixelsChanged(orderedPixels, unorderedPixels);
  // #4750: the sky after the world and the hills after the sky — then the
  // control, three's own background, drawn first, which must draw the same
  // picture. The switch is read by the next frame, which `drawOrderOf` draws.
  const skyOrder = backdropOrderOf(drawOrderOf(view, wooded));
  const skyLastPixels = whole();
  skyDrawnLastOf(view, false);
  const skyOrderControl = backdropOrderOf(drawOrderOf(view, wooded));
  const skyFirstPixels = whole();
  skyDrawnLastOf(view, true);
  const skyOrderChangedPixels = pixelsChanged(skyLastPixels, skyFirstPixels);
  // #619 lever 2: a rung's frame against the same rung with its bias taken to
  // 0. Only the bias differs between the two, so no budget moves between them.
  const shareChanged = (a: Uint8Array, b: Uint8Array): number =>
    a.length === 0 ? 0 : pixelsChanged(a, b) / (a.length / 4);
  // The top rung first, where the frame is already settled: the CONTROL.
  const topPixels = drawnOnce();
  view.setQuality({ ...top, textureLodBias: 0 });
  const textureBiasTopShare = shareChanged(topPixels, drawnOnce());
  // #3282: the floor, the one realistic rung with a bias.
  const reduced = REALISTIC_LADDER[REALISTIC_LADDER.length - 1] as QualitySettings;
  view.setQuality(reduced);
  settle(wooded);
  const reducedPixels = drawnOnce();
  view.setQuality({ ...reduced, textureLodBias: 0 });
  const textureBiasReducedShare = shareChanged(reducedPixels, drawnOnce());
  view.setQuality(top);

  // #4736: the last fifteen frames of the sixty this stretch was. @see REALISTIC_TIMING_FRAMES
  const timedFrom = 800 + (FIRST_MEAN_FRAMES - REALISTIC_TIMING_FRAMES) * SWEEP_STEP_METRES;
  const frameAt = (distance: number, build: FrameBuild): SceneFrame =>
    riding(valleyRoute(), timedFrom + distance, build);
  const realisticFrameMs = timeFrames(view, frameAt, gl, REALISTIC_TIMING_FRAMES);
  const stylisedFrameMs = timeFrames(plain, frameAt, plainGl, REALISTIC_TIMING_FRAMES);
  phaseEnds('realistic: budget and frame timing');
  // #475: each view's last frame was its own world's. @see waterSkyOf
  const waterSkyRealistic = waterSkyOf(view);
  const waterSkyStylised = waterSkyOf(plain);
  // #619: there is deliberately no "stylised view forced to a bias" frame
  // here. `render` writes 0 into the one shared bias uniform whenever a view
  // draws the stylised world, so a stylised view at a rung of 1 never reaches
  // a shader and such a comparison could not fail. What guards the stylised
  // world is `realistic-renderer.test.ts` §"biases nothing the stylised world
  // draws", at the material.
  plain.destroy();

  // D-3's step down: the stylised ladder's top, whole.
  view.setQuality(QUALITY_LADDER[0] as QualitySettings);
  view.render(wooded);
  const afterStepDownWorld = drawnWorldOf(view);
  const waterReflectsAfterStepDown = waterReflectsOf(view);
  const bridgesWearStoneAfterStepDown = bridgesWearStoneOf(view);
  const afterStepDownStandard = sceneMaterialsOf(view).filter(
    (each) => each.visible && each.type === 'MeshStandardMaterial',
  ).length;
  phaseEnds('realistic: step down');

  // #623's review (B1): dressed while the view holds no realistic drawing —
  // as `GameView` dresses a new view — then stepped back, which builds the
  // drawing again. @see KitMeasurement.dressedWithNoDrawing
  const kitSquareOnce = kitSquare(riding(level, 400), canvas);
  let dressedWithNoDrawing: number[] = [];
  if (kitSquareOnce !== undefined) {
    view.setRiderKit(KIT_PROBE_CHOICE);
    view.setQuality(top);
    dressedWithNoDrawing = meanRgbOf(readKitSquare(view, gl, kitSquareOnce));
  }
  phaseEnds('realistic: the kit, dressed with no drawing — #623');
  // #783: a full room in the wooded frame, rule on and off, with #616's
  // counter. The drawing is rebuilt above, so the frames settle first.
  const crowded = withRoom(wooded, MAXIMUM_DRAWN_SET);
  const roomBare = woodedFrameOf(view, gl, wooded).triangles;
  const roomWith = woodedFrameOf(view, gl, crowded).triangles;
  remoteRiderControlOf(view, 'no-realistic-rule');
  const roomWithoutTheRule = woodedFrameOf(view, gl, crowded).triangles;
  remoteRiderControlOf(view, 'none');
  const room: RoomTriangles = {
    measured: true,
    without: roomBare,
    with: roomWith,
    withoutTheRule: roomWithoutTheRule,
    remoteRiders: crowded.markers.filter((marker) => marker.kind === 'remote').length,
  };
  phaseEnds('realistic: a room of other riders — #783');
  // #3176: the demo's lap race — five bots just ahead of the rider — and its
  // control, a race of only as many bots as wear the realistic body.
  const shown = (unlit: boolean): number =>
    sceneMaterialsOf(view).filter(
      (each) => each.visible && (!unlit || each.type === 'MeshLambertMaterial'),
    ).length;
  woodedFrameOf(view, gl, wooded);
  const unlitWithout = shown(true);
  woodedFrameOf(view, gl, withRacers(wooded, REALISTIC_REMOTE_RIDERS));
  const shownRealisticOnly = shown(false);
  const raced = withRacers(wooded, LAP_RACE_LIGHT_BOTS);
  woodedFrameOf(view, gl, raced);
  const lapRaceLight: LapRaceLight = {
    measured: true,
    racers: raced.markers.filter((marker) => marker.racer === true).length,
    unlitWithout,
    unlitWith: shown(true),
    stylisedMeshes: shown(false) - shownRealisticOnly,
  };
  view.destroy();
  phaseEnds('realistic: a lap race’s bots, lit — #3176');

  // #4736: #4709's street arriving is `?realistic&town`'s, and #2663's first
  // frames are read there on its two views. @see streetArrivalProbe

  console.log(
    `realistic: loaded in ${loadMs.toFixed(0)} ms; a frame ${realisticFrameMs.toFixed(1)} ms against ` +
      `${stylisedFrameMs.toFixed(1)} ms stylised (SwiftShader); ${String(drawCalls)} draw calls; ` +
      `${String(texturesCreated)} textures; road ${climbLuminance.toFixed(4)} climbing, ` +
      `${descentLuminance.toFixed(4)} descending; a window ${windowGlass.map((c) => c.toFixed(0)).join('/')} ` +
      `against ${windowControl.map((c) => c.toFixed(0)).join('/')} with no openings and ` +
      `${windowWall.map((c) => c.toFixed(0)).join('/')} on the wall beside it`,
  );

  return {
    measured: true,
    room,
    lapRaceLight,
    roadWear,
    groundBlend,
    surfacePrograms,
    surfaceBounds,
    surfaceLook,
    shade,
    distanceFades,
    firPrepass,
    settlementClearing,
    gantry,
    logos,
    waterReflection,
    edgeSmoothing,
    waterReflectsAfterStepDown,
    textures,
    streetArrival: NO_STREET_ARRIVAL,
    firstFrameMs,
    fallbackWorld,
    failedLoad: failed.loaded
      ? { loaded: true, offline: false }
      : { loaded: false, offline: failed.offline },
    failedNotice,
    loaded: outcome.loaded,
    loadMs,
    drawnWorld,
    visibleStandard: standard.length,
    visibleStandardConstructed: standard.filter((each) => each.constructed).length,
    visiblePhysical: materials.filter((each) => each.type === 'MeshPhysicalMaterial').length,
    visibleImpostors: materials.filter((each) => each.type === 'ShaderMaterial').length,
    visibleImpostorsConstructed: impostors.length,
    texturesCreated,
    drawCalls,
    drawCallsWithoutRoad,
    climbLuminance,
    descentLuminance,
    unwornClimbLuminance,
    unwornDescentLuminance,
    levelClimbLuminance,
    levelDescentLuminance,
    crankTurnPixels: pixelsChanged(atRest, turned),
    crankHeldPixels: pixelsChanged(turned, held),
    wheelTurn,
    shoulderRock,
    shoulderRockControl,
    riderFade,
    riderFadeCalls,
    riderShadow: riderShadow.shape,
    riderShadowControl: riderShadow.control,
    riderShadowBlack: riderShadow.black,
    tyreContact: riderShadow.contact,
    worldChangedShare,
    air,
    atmosphere,
    foliageOrder,
    foliageOrderControl,
    foliageOrderChangedPixels,
    skyOrder,
    skyOrderControl,
    skyOrderChangedPixels,
    textureBiasReducedShare,
    textureBiasTopShare,
    sceneryProbeBudget: REALISTIC_PROBE_BUDGET,
    sceneryDrawnTop,
    sceneryDrawnBudgeted,
    slopedOnTheHill,
    slopedDrawnRealistic,
    afterStepDownWorld,
    afterStepDownStandard,
    bridgesWearStone,
    bridgesWearStoneAfterStepDown,
    realisticFrameMs,
    stylisedFrameMs,
    waterSkyRealistic,
    waterSkyStylised,
    windowGlass,
    windowControl,
    windowWall,
    pavement,
    mappedPavement,
    people,
    sceneryCyclists,
    levelling,
    // #1947: measured by the `?realistic&town` load, not this one. @see realisticTownRun
    ...NO_TOWN,
    tint,
    grounding,
    nearSnow,
    partSnow,
    tread,
    kit: { ...kit, dressedWithNoDrawing },
    horizon,
    horizonControl,
    horizonColours,
    horizonColoursControl,
    horizonControlExpected,
  };
}

/** One frame's draw calls and triangles, and its pixels when asked. @see woodedFrameOf */
interface WoodedFrame {
  readonly triangles: number;
  readonly calls: number;
  readonly pixels?: Uint8Array;
}

/**
 * Draws `frame` twice and counts the SECOND, for `sceneryIndicesByKind`'s
 * reason, at #616's entry points — and reads it back at `size` when asked.
 */
function woodedFrameOf(
  view: GameView,
  gl: WebGL2RenderingContext,
  frame: SceneFrame,
  size?: { readonly width: number; readonly height: number },
): WoodedFrame {
  let triangles = 0;
  let calls = 0;
  countingTriangles((counted, called) => {
    view.render(frame);
    const before = counted();
    const callsBefore = called();
    view.render(frame);
    triangles = counted() - before;
    calls = called() - callsBefore;
  });
  return {
    triangles,
    calls,
    ...(size === undefined ? {} : { pixels: readRegion(gl, 0, 0, size.width, size.height) }),
  };
}

/** How far to the side of the eye's axis {@link nearFadeProbe}'s tree stands, in metres. */
const NEAR_FADE_ACROSS_METRES = 3;

/**
 * The frame {@link nearFadeProbe} draws: a quarter of the load's pixels, at
 * its 16 : 9, for the load's budget — #644's reason. What it reads is a share
 * of one tree's pixels, which the frame's size does not change.
 */
const NEAR_FADE_SIZE = { width: 320, height: 180 } as const;

/**
 * A tree near the camera, read off the drawing buffer — #545, the owner's
 * ruling of 2026-11-02 (`near-tree-fade.ts`).
 *
 * One broadleaf, standing {@link NEAR_FADE_ACROSS_METRES} to the side of the
 * camera's axis on the bare level road, is placed a tenth of a metre nearer
 * the eye each step, from 6.6 m to 4 m — through the whole fade, which runs
 * from 6 m to 4.5 m. Each step is the frame without it and then the frame with
 * it: a tree that follows a frame with no tree is drawn at its level at once
 * (`tree-levels.ts` §`TreeHandOver`), so what is read is the fade alone and
 * never a hand-over. What is read is the colour it moves against the empty
 * frame ({@link NearFadeMeasurement.colour} says why not a count of pixels).
 *
 * **Two controls**, on the same view: the tree dropped whole at the middle of
 * the fade, in one step — the pop the fade replaces, whose largest one-step
 * change is the scale the product's is held under; and the tree drawn whole —
 * as before the ruling, which shows the tree is in the picture at the steps
 * where the product draws none of it.
 */
function nearFadeProbe(
  view: GameView,
  gl: WebGL2RenderingContext,
  level: SceneFrame,
): NearFadeMeasurement {
  const pose = level.camera;
  const { eye } = cameraRig(pose);
  const ground = onTheRoad(level, 0, 0).y;
  const across = NEAR_FADE_ACROSS_METRES;
  const distances = Array.from({ length: 27 }, (_, step) => 6.6 - step * 0.1);
  const treeAt = (distance: number): ScatterItem => {
    const ahead = Math.sqrt(distance ** 2 - across ** 2);
    return {
      kind: 'tree-broadleaf',
      x: eye.x + ahead * pose.headingX - across * pose.headingZ,
      y: ground,
      z: eye.z + ahead * pose.headingZ + across * pose.headingX,
      rotation: 0,
      scale: 1,
      variant: 0,
    };
  };
  const { width, height } = NEAR_FADE_SIZE;
  const bare: SceneFrame = { ...level, scatter: [] };
  view.render(bare);
  view.render(bare);
  const nothing = readRegion(gl, 0, 0, width, height);
  const walk = (fade: NearTreeFade): number[] => {
    nearTreeFadeOf(view, fade);
    return distances.map((distance) => {
      view.render(bare);
      view.render({ ...level, scatter: [treeAt(distance)] });
      return colourMoved(nothing, readRegion(gl, 0, 0, width, height));
    });
  };
  try {
    return {
      distances,
      colour: walk('fade'),
      colourCut: walk('cut'),
      colourOff: walk('off'),
    };
  } finally {
    nearTreeFadeOf(view, 'fade');
  }
}

/**
 * The trees' levels of detail in a real engine — #617.
 *
 * - **Triangles**: the wooded frame on a view drawing the product's levels and
 *   on one drawing the hard swap with no middle level, counted at the draw
 *   calls. Each frame is drawn twice and the second counted, for
 *   `sceneryIndicesByKind`'s reason.
 * - **The hand-over**: one broadleaf tree standing still 18.5 m ahead and 6 m
 *   off the road, and eight more level with the rider and 12 to 18 m off to
 *   the left, which walk out 0.1 m a frame — consecutive frames at 6 m/s —
 *   until all eight are further than it. The camera can see those eight
 *   (`three-renderer.ts` §`treeCanBeSeen`, which reckons with the widest
 *   frame there is), so they are ranked, and this 16 : 9 frame does not show
 *   them, which `handOverOffScreenCovered` checks. So the watched tree is
 *   ninth at first, with no mesh for it (the impostor), hands over to the
 *   middle mesh as the furthest of the eight passes it and to the full one as
 *   the second nearest does — BOTH hand-overs — while it is the only tree in
 *   the picture and the picture is otherwise still, so what changes frame to
 *   frame is its level. The control is the same counts with no hand-over at
 *   all, which swaps it in one frame at each. ⚠️ Until #617's review this probe moved the TREE
 *   and put two trees behind the camera to fill the first ranks; a tree
 *   behind the camera is not ranked now, and a tree is known frame to frame
 *   by where it stands, so a moving one would be a new tree every frame.
 * - **The nearest tree in the picture** — #617's review: two trees behind the
 *   camera and one 12 m ahead, counted at the draw calls with and without
 *   the one ahead. Its control is the ranking before the review.
 */
function treeLevelProbe(
  wooded: SceneFrame,
  level: SceneFrame,
  width: number,
  height: number,
  top: QualitySettings,
  /** #630's probe, run last on the product's own view. */
  foliage: (view: GameView, gl: WebGL2RenderingContext) => FoliageMeasurement,
): Pick<
  TreeLevelMeasurement,
  | 'drawnWorld'
  | 'trianglesSubmitted'
  | 'trianglesHardSwap'
  | 'drawCallsSubmitted'
  | 'woodedScenery'
  | 'handOver'
  | 'handOverControl'
  | 'handOverOffScreenCovered'
  | 'nearestVisibleTriangles'
  | 'nearestVisibleTrianglesControl'
  | 'foliage'
  | 'nearFade'
> & { readonly woodedPicture: Uint8Array } {
  const build = (levels: TreeLevels): { view: GameView; gl: WebGL2RenderingContext } => {
    setTreeLevels(levels);
    const canvas = document.createElement('canvas');
    let view: GameView;
    try {
      view = threeGameRenderer.create(canvas, top);
    } finally {
      // Only the view just built draws with them: every later one is the product's.
      setTreeLevels(REALISTIC_TREE_LEVELS);
    }
    const gl = canvas.getContext('webgl2');
    if (gl === null) {
      view.destroy();
      throw new Error('#617: no WebGL 2 context for the tree levels');
    }
    return { view, gl };
  };
  // #644: the product's three measurements share ONE view. A view is the
  // dearest thing here — about twelve seconds apiece on the CI runner, measured
  // phase by phase — and the counts and the hand-over read the same with it
  // shared as with a view each, which was checked number for number. Each
  // control still gets a view of its own, because `setTreeLevels` reaches only
  // a view built after it.
  let productView: { view: GameView; gl: WebGL2RenderingContext } | undefined;
  // #644: where only the draw calls are counted, the frame is drawn at a
  // sixteenth of the pixels and the same 16 : 9 — what three culls and what
  // `treeCanBeSeen` ranks depend on the frame's shape, not its size, and the
  // counts were checked to come out the same number for number. SwiftShader
  // pays per pixel; nothing here reads one back.
  const COUNTED = { width: width / 4, height: height / 4 };
  const withLevels = <T>(
    levels: TreeLevels,
    body: (view: GameView, gl: WebGL2RenderingContext) => T,
    size: { readonly width: number; readonly height: number } = { width, height },
  ): T => {
    const shared = levels === REALISTIC_TREE_LEVELS;
    if (shared) productView ??= build(levels);
    const { view, gl } = shared && productView !== undefined ? productView : build(levels);
    try {
      view.resize(size.width, size.height);
      return body(view, gl);
    } finally {
      if (!shared) view.destroy();
    }
  };
  const trianglesOf = (
    levels: TreeLevels,
    picture = false,
  ): WoodedFrame & { trees: number; world: string } =>
    withLevels(
      levels,
      (view, gl) => ({
        ...woodedFrameOf(view, gl, wooded, picture ? { width, height } : undefined),
        trees: sceneryDrawnOf(view),
        world: drawnWorldOf(view),
      }),
      // #639: the product's frame is also READ BACK, at full size, as the
      // picture #639's control must reproduce; the shared view is fresh here.
      picture ? { width, height } : COUNTED,
    );
  const product = trianglesOf(REALISTIC_TREE_LEVELS, true);
  const hardSwap = trianglesOf(HARD_SWAP_TREE_LEVELS);
  phaseEnds('trees: triangles');

  // A broadleaf: a conifer's needles are thin enough that its covered area
  // shimmers by 7 % a frame at one level, which would bury the hand-over.
  const tree = (ahead: number, across: number): ScatterItem => ({
    kind: 'tree-broadleaf',
    ...onTheRoad(level, ahead, across),
    rotation: 0,
    scale: 1,
    variant: 0,
  });
  // Placed from the RIDER rather than from the centreline, because the rank is
  // a distance from the rider, who rides 1.75 m right of it (#546).
  const pose = level.camera;
  const fromRider = (ahead: number, across: number): ScatterItem => ({
    kind: 'tree-broadleaf',
    x: pose.x + ahead * pose.headingX - across * pose.headingZ,
    y: onTheRoad(level, ahead, 0).y,
    z: pose.z + ahead * pose.headingZ + across * pose.headingX,
    rotation: 0,
    scale: 1,
    variant: 0,
  });
  // The watched tree stands still, 18.5 m ahead: a tree is known frame to
  // frame by WHERE it stands (`tree-levels.ts` §`TreeHandOver`), as every
  // tree in a ride is. What moves is the eight others, level with the rider
  // and 12 to 18 m off to the left — ranked, because the camera can see
  // them, and out of this 16 : 9 frame — walking out 0.1 m a frame until
  // all eight are further than the watched tree. The second nearest passes it
  // as the first hand-over, `handOverFrames` long, is over.
  const watched = tree(18.5, 6);
  const watchedDistance = Math.hypot(watched.x - pose.x, watched.z - pose.z);
  const asideAt = (out: number): ScatterItem[] =>
    [12.6, 14.2, 16.5, 16.9, 17.3, 17.7, 18.1, 18.5].map((distance) =>
      fromRider(0, -(distance + out)),
    );
  const steps = Array.from({ length: 91 }, (_, index) => index * 0.1);
  let offScreen = 0;
  const handOverOf = (levels: TreeLevels): TreeHandOver =>
    withLevels(levels, (view, gl) => {
      const bare: SceneFrame = { ...level, scatter: [] };
      view.render(bare);
      const nothing = readRegion(gl, 0, 0, width, height);
      for (const out of [steps[0] ?? 0, steps.at(-1) ?? 0]) {
        view.render({ ...level, scatter: asideAt(out) });
        offScreen = Math.max(
          offScreen,
          pixelsChanged(nothing, readRegion(gl, 0, 0, width, height)),
        );
      }
      let previous: Uint8Array | undefined;
      const changed: number[] = [];
      const covered = steps.map((out, at) => {
        // On a ride's clock at 30 frames a second, which paces the hand-over.
        view.render({
          ...level,
          water: { ...level.water, seconds: at / 30 },
          scatter: [...asideAt(out), watched],
        });
        const pixels = readRegion(gl, 0, 0, width, height);
        changed.push(previous === undefined ? 0 : colourMoved(previous, pixels));
        previous = pixels;
        return pixelsChanged(nothing, pixels);
      });
      return { out: steps, covered, changed };
    });
  const handOver = handOverOf(REALISTIC_TREE_LEVELS);
  phaseEnds('trees: hand-over');
  const handOverControl = handOverOf({ ...REALISTIC_TREE_LEVELS, dithered: false });
  phaseEnds('trees: hand-over control');
  if (!(watchedDistance > 18.6 && watchedDistance < 19.4)) {
    throw new Error(`#617: the watched tree is ${String(watchedDistance)} m away`);
  }

  // Two trees behind the camera, which is 4.5 m behind the rider, and one in
  // the picture. Rendered until every hand-over has settled, then counted.
  const passed = [tree(-10, 0), tree(-14, 0)];
  const nearestOf = (levels: TreeLevels): number =>
    withLevels(
      levels,
      (view) => {
        const settled = (frame: SceneFrame): number => {
          let triangles = 0;
          for (let at = 0; at < 3 * levels.handOverFrames; at += 1) view.render(frame);
          countingTriangles((counted) => {
            const before = counted();
            view.render(frame);
            triangles = counted() - before;
          });
          return triangles;
        };
        const without = settled({ ...level, scatter: passed });
        return settled({ ...level, scatter: [...passed, tree(12, 6)] }) - without;
      },
      COUNTED,
    );
  const nearestVisibleTriangles = nearestOf(REALISTIC_TREE_LEVELS);
  const nearestVisibleTrianglesControl = nearestOf({
    ...REALISTIC_TREE_LEVELS,
    rankOnly: 'in-view',
  });
  phaseEnds('trees: nearest visible');
  // #545, on the product's view at a quarter of the pixels.
  const nearFade = withLevels(
    REALISTIC_TREE_LEVELS,
    (view, gl) => nearFadeProbe(view, gl, level),
    NEAR_FADE_SIZE,
  );
  phaseEnds('trees: near-camera fade — #545');
  // #630, last, on the product's view: nothing after it reads that view.
  const foliageMeasured = withLevels(REALISTIC_TREE_LEVELS, foliage);
  phaseEnds('trees: foliage — #630');
  productView?.view.destroy();
  console.log(
    `#617: the wooded view submits ${String(product.triangles)} triangles against ` +
      `${String(hardSwap.triangles)} with the hard swap (${String(hardSwap.triangles - product.triangles)} fewer), ` +
      `${String(product.trees)} scenery items drawn, in ${String(product.calls)} draw calls`,
  );
  return {
    drawnWorld: product.world,
    trianglesSubmitted: product.triangles,
    trianglesHardSwap: hardSwap.triangles,
    drawCallsSubmitted: product.calls,
    woodedPicture: product.pixels ?? new Uint8Array(0),
    woodedScenery: product.trees,
    handOver,
    handOverControl,
    handOverOffScreenCovered: offScreen,
    nearestVisibleTriangles,
    nearestVisibleTrianglesControl,
    foliage: foliageMeasured,
    nearFade,
  };
}

/**
 * Every measurement at its "nothing was measured" value — what a run that
 * could not measure publishes, and what the `?realistic` run publishes beside
 * the one measurement it takes.
 */
/**
 * The `?realistic&trees` load — #644. #617's probes were added to the
 * `?realistic` run and made it more than twice as long, past its budget on the
 * CI runner; here they are a load of their own, with the same frames they
 * were measured on there: the wooded view at 900 m of the valley route, and
 * the level road at 400 m with no riders. The realistic world is loaded first,
 * through the renderer the product ships, exactly as `realisticProbe` does.
 */
async function treeLevelRun(): Promise<TreeLevelMeasurement> {
  const top = REALISTIC_LADDER[0] as QualitySettings;
  await threeGameRenderer.loadRealisticWorld();
  phaseEnds('trees: loadRealisticWorld');
  // #630: in still air. Every measurement of this load compares two drawings
  // of one frame pixel for pixel — two levels, two material layouts — and is
  // about WHICH level draws; the breeze moves a merged and an unmerged tree by
  // a rounding apart (3 pixels of 230 400, measured). Its own probe, last on
  // this load, lets the breeze move again (§`foliageProbe`). Module state and
  // this load's alone: the page is this load's.
  foliageStillOf(true);
  const riding = (profile: ReturnType<typeof northRoute>, distance: number): SceneFrame => {
    const start = atStartLine(profile);
    return sceneFrame({
      profile,
      origin: corridorOrigin(profile),
      state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
      crankAngle: 0.4,
    });
  };
  const wooded = riding(valleyRoute(), 900);
  const level = {
    ...riding(
      northRoute(2_000, () => 10),
      400,
    ),
    markers: [],
    // ⚠️ #1566: no village street. Since #1566 the plots either side of a
    // village's crossroads are always built and paved, and at 400 m on this
    // road that puts a pavement beside the rider where the hand-over's seven
    // trees, 12 to 18 m to the left, are walked out: with the street in the
    // frame they changed 2 pixels of the picture (measured 2026-10-26), and
    // the probe needs them to change none. A village's own ground is never
    // planted (#1534); the trees are the probe's, not the world's.
    streets: [],
  };
  const { woodedPicture, ...probed } = treeLevelProbe(wooded, level, 640, 360, top, (view, gl) => {
    // The breeze moves again for #630's own probe, and is held after it.
    foliageStillOf(false);
    try {
      return foliageProbe(view, gl, { width: 640, height: 360 }, riding);
    } finally {
      foliageStillOf(true);
    }
  });
  // #639's control: the world loaded as it was before #639, each tree's parts
  // one per material, and the same wooded frame on a fresh view at the same
  // size, drawn twice as the product's was.
  setRealisticMaterialsMerged(false);
  let unmerged: WoodedFrame;
  try {
    // `loadRealisticWorld` itself, which REPLACES the loaded world: the port's
    // is `loadRealisticWorldOnce`, which answers with the world already loaded.
    const outcome = await loadRealisticWorld();
    if (!outcome.loaded)
      throw new Error(`#639: the control's world did not load: ${outcome.detail}`);
    const canvas = document.createElement('canvas');
    const view = threeGameRenderer.create(canvas, top);
    const gl = canvas.getContext('webgl2');
    try {
      if (gl === null) throw new Error('#639: no WebGL 2 context for the control');
      view.resize(640, 360);
      unmerged = woodedFrameOf(view, gl, wooded, { width: 640, height: 360 });
    } finally {
      view.destroy();
    }
  } finally {
    setRealisticMaterialsMerged(true);
  }
  phaseEnds('trees: unmerged control');
  // ⚠️ #1293: a third load stood here until the scanned broadleaves were
  // deleted (`trees: scanned — #1283`: the world loaded again with every
  // tree a scan, and the wooded frame counted on it, 12.8 s to 14.3 s of this
  // load). There is no such set to load now, so the phase is gone with it.
  const pixels = unmerged.pixels ?? new Uint8Array(0);
  return {
    measured: true,
    ...probed,
    drawCallsUnmerged: unmerged.calls,
    trianglesUnmerged: unmerged.triangles,
    unmergedPixelsChanged:
      pixels.length === woodedPicture.length ? pixelsChanged(woodedPicture, pixels) : Number.NaN,
    pixelsCompared: woodedPicture.length / 4,
  };
}

/** #4772: a sky nothing drew, which no case passes on. @see skyBackdropProbe */
const NO_SKY_BACKDROP: SkyBackdropReading = {
  pixels: 0,
  lit: 0,
  firstFrameChanged: Number.NaN,
  drawnLast: false,
  withNoCube: { firstFrameBlack: 0, nextFrameChanged: Number.NaN, drawnLast: true },
};

function emptyHarness(errors: readonly string[]): NonNullable<Window['__oylGameHarness']> {
  return {
    created: false,
    hasContext: false,
    framesDrawn: 0,
    quadCount: 0,
    vertexCount: 0,
    indexCount: 0,
    highestIndex: 0,
    drawCallsPerFrame: 0,
    markerKinds: [],
    world: NO_WORLD,
    skyPixel: NOWHERE,
    skyBackdrop: NO_SKY_BACKDROP,
    groundPixel: NOWHERE,
    roadPixel: NOWHERE,
    roadFarPixel: NOWHERE,
    roadProbeRows: [0, 0],
    riderFrame: { landscape: NO_RIDER, portrait: NO_RIDER },
    edgeSmoothing: [],
    nameTag: { landscape: NO_NAME_TAG, portrait: NO_NAME_TAG },
    line: {
      on: NO_LINE,
      onUpright: NO_LINE,
      off: NO_LINE,
      straightOn: NO_LINE,
      straightOff: NO_LINE,
    },
    bend: { right: NO_BEND, mirrored: NO_BEND },
    resourcesAfterFirstFrame: 0,
    resourcesAfterAllFrames: 0,
    resourcesAfterSecondSweep: 0,
    centreLinePixel: NOWHERE,
    roadBesidePixel: NOWHERE,
    centreLineRowFraction: 0,
    roadOnDescentPixel: NOWHERE,
    scatterItemCount: 0,
    scatterKindCount: 0,
    drawCallsWithScatter: 0,
    drawCallsWithoutScatter: 0,
    roomDrawCalls: 0,
    roomDrawCallsEachOwnMesh: 0,
    remoteRidersInRoom: 0,
    lapRaceDrawCalls: 0,
    lapRaceRacers: 0,
    lapRaceDrawn: { pickUps: 0, hazards: 0, hits: 0 },
    sceneryPixelsChanged: 0,
    sceneryPixelWith: NOWHERE,
    sceneryPixelWithout: NOWHERE,
    sceneryColumnFraction: 0,
    sceneryRowFraction: 0,
    litMarkerPixels: 0,
    flatMarkerPixels: 0,
    litMarkerSpread: 0,
    flatMarkerSpread: 0,
    litMarkerBrightest: NOWHERE,
    litMarkerDarkest: NOWHERE,
    crankTurnPixels: 0,
    crankStillPixels: 0,
    riderPixels: 0,
    riderLeftBehindPixels: 0,
    riderMovePixels: 0,
    litFrameMs: 0,
    flatFrameMs: 0,
    shadedFrames: SHADING_MEAN_FRAMES,
    frameMsNoise: 0,
    litDrawCalls: 0,
    flatDrawCalls: 0,
    litShadedMaterials: [],
    flatShadedMaterials: [],
    sceneryIndicesModelled: {},
    sceneryIndicesPlain: {},
    sceneryInstances: {},
    texturesCreated: 0,
    texturesBaseline: 0,
    stylisedTextures: NO_STYLISED_TEXTURES,
    logos: NO_LOGO,
    treeRedPixels: 0,
    treeGreenPixels: 0,
    buildingGreenPixels: 0,
    buildingBluePixels: 0,
    sceneryCallsByVariants: [],
    variantIndices: {},
    stylisedFolds: { ...NO_STYLISED_FOLDS, control: NO_STYLISED_FOLDS },
    riderMeanColour: {},
    riderSilhouettePixels: {},
    riderBuriedPixels: 0,
    gradient: NO_GRADIENT,
    water: NO_WATER,
    settlement: NO_SETTLEMENT,
    nearField: NO_NEAR_FIELD,
    nearFieldWall: NO_STREET_NEAR_FIELD,
    nearFieldPerson: NO_STREET_NEAR_FIELD,
    botCrankPixels: 0,
    contactShadowPixels: {},
    contactShadowLuminance: {},
    contactShadowNoise: 0,
    shadowMap: NO_SHADOW_MAP,
    presenceCost: NO_PRESENCE_COST,
    rideStart: NO_RIDE_START,
    realistic: NO_REALISTIC,
    trees: NO_TREES,
    errors,
  };
}

/**
 * What the `?realistic&town` load measures of {@link RealisticMeasurement} — #1947.
 * @see realisticTownRun
 */
type TownMeasurement = Pick<
  RealisticMeasurement,
  | 'mappedTown'
  | 'mappedFacade'
  | 'windowReveal'
  | 'windowRooms'
  | 'overhangShadow'
  | 'corniceShadow'
  | 'awningShadow'
  | 'weathering'
  | 'facadeTrim'
  | 'townEdge'
  | 'lots'
  | 'lotRealism'
>;

/** {@link TownMeasurement} unmeasured — what the `?realistic` load publishes for it since #1947. */
const NO_TOWN: TownMeasurement = {
  mappedTown: NO_MAPPED_TOWN,
  mappedFacade: NO_MAPPED_FACADE,
  windowReveal: NO_WINDOW_REVEAL,
  windowRooms: NO_WINDOW_ROOMS,
  overhangShadow: NO_OVERHANG_SHADOW,
  corniceShadow: NO_OVERHANG_PAIR,
  awningShadow: NO_OVERHANG_PAIR,
  weathering: NO_WEATHERING,
  facadeTrim: NO_FACADE_TRIM,
  townEdge: NO_TOWN_EDGE,
  lots: NO_LOTS,
  lotRealism: NO_LOT_REALISM,
};

/**
 * The mapped town's probes on the one view they are handed — #1549 to #1665,
 * in the order `realisticProbe` ran them until #1947. Each restores in a
 * `finally` what it switched off, so none reads another's switches.
 */
function townProbes(
  view: GameView,
  gl: WebGL2RenderingContext,
  canvas: HTMLCanvasElement,
): TownMeasurement {
  // #1549, on the same view: a town from map data, merged, and nothing in the wood.
  const mappedTown = mappedTownProbe(view, gl, canvas);
  phaseEnds('town: a mapped town — #1549');

  // #1581, on the same view: a mapped house's windows, drawn and switched off.
  const mappedFacade = mappedFacadeProbe(view, gl, canvas);
  phaseEnds('town: a mapped house’s windows — #1581');

  // #1659, on the same view: a mapped casement's jamb from the side, with its reveal and without.
  const windowReveal = windowRevealProbe(view, gl, canvas);
  phaseEnds('town: a mapped window’s reveal — #1659');

  // #1662, on the same view: two neighbouring rooms behind a mapped wall's glass, with the rooms and without.
  const windowRooms = windowRoomsProbe(view, gl, canvas);
  phaseEnds('town: the rooms behind mapped glass — #1662');

  // #1658, on the same view: a sunlit mapped wall under its eaves, with the overhang's shadow and without.
  const overhangShadow = overhangShadowProbe(view, gl, canvas);
  phaseEnds('town: the shadow under a mapped wall’s eaves — #1658');

  // #1679, on the same view: a sunlit wall under a cornice and a shop front under an awning.
  const { cornice: corniceShadow, awning: awningShadow } = overhangPairProbes(view, gl, canvas);
  phaseEnds('town: the shadows under a cornice and an awning — #1679');

  // #1661, on the same view: a mapped render wall's foot and 1.5 m up, weathered and not.
  const weathering = weatheringProbe(view, gl, canvas);
  phaseEnds('town: a mapped wall’s weathering — #1661');

  // #1663, on the same view: a mapped brick wall over a window's head, trimmed and not.
  const facadeTrim = facadeTrimProbe(view, gl, canvas);
  phaseEnds('town: a mapped window’s lintel — #1663');

  // #1586, on the same view: a town's edge, the fields beyond it filling the structure cap.
  const townEdge = townEdgeProbe(view, REALISTIC_LADDER[0] as QualitySettings);
  phaseEnds('town: a town’s edge — #1586');

  // #1550, on the same view: procedural lots in a mapped town with no footprints.
  const lots = lotsProbe(view, gl, canvas);
  phaseEnds('town: lots in an unmapped town — #1550');

  // #1665, on the same view: a lot wall's grime and two lot panes' rooms, with the realism and without.
  const lotRealism = lotRealismProbe(view, gl, canvas);
  phaseEnds('town: the lots’ weathering and rooms — #1665');
  return {
    mappedTown,
    mappedFacade,
    windowReveal,
    windowRooms,
    overhangShadow,
    corniceShadow,
    awningShadow,
    weathering,
    facadeTrim,
    townEdge,
    lots,
    lotRealism,
  };
}

/** What the `?realistic&town` load publishes — #1947. @see realisticTownRun */
interface TownRun {
  readonly realistic: RealisticMeasurement;
  readonly nearField: NearFieldMeasurement;
  readonly nearFieldWall: StreetNearFieldMeasurement;
  readonly nearFieldPerson: StreetNearFieldMeasurement;
}

/**
 * The `?realistic&town` load — #1947, for #644's reason. The `?realistic` load
 * reached its budget on the AMD EPYC 7763 (run 41132248051, killed with
 * #1835's street still to draw), and what had grown in it was the town:
 * #1549 to #1665's probes, about 78 s on that runner, and #545 and #1835's
 * near field after the world, about 50 s. Each needs only the realistic world
 * loaded and a view of its own, so they are a load of their own, on the view
 * size and rung they were drawn on before. The realistic world is loaded
 * first, through the renderer the product ships, exactly as `realisticProbe`
 * does.
 */
async function realisticTownRun(): Promise<TownRun> {
  const top = REALISTIC_LADDER[0] as QualitySettings;
  const outcome = await threeGameRenderer.loadRealisticWorld();
  phaseEnds('town: loadRealisticWorld');
  const canvas = document.createElement('canvas');
  const view = threeGameRenderer.create(canvas, top);
  // `realisticProbe`'s 640 × 360, sized through the view for its reason.
  view.resize(640, 360);
  const gl = canvas.getContext('webgl2');
  let town = NO_TOWN;
  // #1947's review, for #644's reason: the world this load's view drew in, which
  // the spec asserts is the realistic one. The `?realistic` load asserted it for
  // these probes when they shared it; a load of their own has to assert its own,
  // or a case whose numbers the stylised world also meets passes on a fallback.
  let drawnWorld = '';
  try {
    if (gl !== null) {
      drawnWorld = drawnWorldOf(view);
      town = townProbes(view, gl, canvas);
    }
  } finally {
    view.destroy();
  }
  // #545, in the world the owner saw it in. @see nearFieldProbe
  const nearField = nearFieldProbe(1_600, 200, top);
  phaseEnds('near field');
  // #1835: and the street's, at the widest frame the stylesheet allows.
  const nearFieldWall = nearFieldStreetProbe(1_200, 200, top, 'mapped building');
  const nearFieldPerson = nearFieldStreetProbe(1_200, 200, top, 'person');
  phaseEnds('near field, the street');
  // #4709: a street's furniture and a parked car arriving, on fresh views.
  // #4736: here with the streets, and no longer in `?realistic`, as #1947
  // moved the town: that load had read 254 s of its 275 s, and this probe
  // was 24 s of it. Two views of its own, so it reads the same on either page.
  const streetArrival = await streetArrivalProbe();
  phaseEnds('town: a street arriving mid-ride — #4709');
  return {
    realistic: {
      ...NO_REALISTIC,
      ...town,
      streetArrival,
      measured: gl !== null,
      loaded: outcome.loaded,
      drawnWorld,
    },
    nearField,
    nearFieldWall,
    nearFieldPerson,
  };
}

/**
 * `frame` with `count` other real riders on the road ahead of the rider — #783:
 * the rider's own marker copied, as a room's `remote` kind, a few metres apart
 * along the road's heading, the shape `scene.ts` gives a room's drawn set.
 */
function withRoom(frame: SceneFrame, count: number): SceneFrame {
  const rider = frame.markers.find((marker) => marker.kind === 'rider');
  if (rider === undefined) return frame;
  const remote = Array.from({ length: count }, (_, index) => {
    const ahead = 4 + index * 0.9;
    const across = index % 2 === 0 ? -1.2 : 1.2;
    return {
      ...rider,
      kind: 'remote' as const,
      x: rider.x + rider.headingX * ahead - rider.headingZ * across,
      z: rider.z + rider.headingZ * ahead + rider.headingX * across,
      crankAngle: index * 0.37,
    };
  });
  return { ...frame, markers: [...frame.markers, ...remote] };
}

/** #3176: the bots the demo's lap race starts with near the rider. */
const LAP_RACE_LIGHT_BOTS = 5;

/**
 * `frame` with `count` of a lap race's bots just ahead of the rider, in place
 * of the pacer — #3176: `racer` bots, as `scene.ts` §`SceneInput.raceBots`
 * makes them, so the realistic world splits them as it splits a room's.
 */
function withRacers(frame: SceneFrame, count: number): SceneFrame {
  const rider = frame.markers.find((marker) => marker.kind === 'rider');
  if (rider === undefined) return frame;
  const bots: RiderMarker[] = Array.from({ length: count }, (_, index) => {
    const ahead = 3 + index * 2;
    const across = laneLateral(index % 3);
    return {
      ...rider,
      kind: 'bot',
      racer: true,
      x: rider.x + rider.headingX * ahead - rider.headingZ * across,
      z: rider.z + rider.headingZ * ahead + rider.headingX * across,
      crankAngle: index * 0.37,
    };
  });
  return {
    ...frame,
    markers: [...frame.markers.filter((marker) => marker.kind !== 'bot'), ...bots],
  };
}

/**
 * #1903: `frame` carrying a lap race at its worst case for #1902 — seven bots
 * ahead of the rider in place of the pacer, a lane each in turn, the rider and every other bot hit,
 * every pick-up point of a three-lap race of 40 m laps from the rider's
 * place, and ten puddles across the three lanes. The bots are `bot` markers,
 * as `scene.ts` §`SceneInput.raceBots` makes them; the race's pieces are
 * placed by the product's own `lapRaceInView`.
 */
function withLapRace(frame: SceneFrame): SceneFrame {
  const rider = frame.markers.find((marker) => marker.kind === 'rider');
  if (rider === undefined) return frame;
  const hit = hitLook([{ rateMetresPerSecond: -2, fromMs: 0, untilMs: 4_000 }], 500, false);
  const bots: RiderMarker[] = Array.from({ length: 7 }, (_, index) => {
    const ahead = 6 + index * 4;
    const across = laneLateral(index % 3);
    return {
      ...rider,
      kind: 'bot',
      x: rider.x + rider.headingX * ahead - rider.headingZ * across,
      z: rider.z + rider.headingZ * ahead + rider.headingX * across,
      ...(index % 2 === 0 ? { hit } : {}),
    };
  });
  // The race starts where the rider is: the corridor point nearest them.
  let start = frame.corridor.centre[0];
  for (const point of frame.corridor.centre) {
    if (
      start === undefined ||
      Math.hypot(point.x - rider.x, point.z - rider.z) <
        Math.hypot(start.x - rider.x, start.z - rider.z)
    ) {
      start = point;
    }
  }
  const race = createItemRace({
    course: raceCourse(40, 3),
    seed: 1,
    itemsOn: true,
    racerIds: ['rider', ...bots.map((_, index) => `bot-${String(index + 1)}`)],
    startMs: 0,
  });
  const hazards: Hazard[] = Array.from({ length: 10 }, (_, index) => ({
    position: 10 + index,
    lane: index % 3,
    ownerId: 'bot-1',
    untilMs: 30_000,
    hitIds: [],
  }));
  return {
    ...frame,
    markers: [
      // The pacer gives way to the race's seven: eight racers, as #1902's frame.
      ...frame.markers
        .filter((marker) => marker.kind !== 'bot')
        .map((marker) => (marker === rider && hit !== undefined ? { ...marker, hit } : marker)),
      ...bots,
    ],
    lapRace: lapRaceInView({
      corridor: frame.corridor,
      race: { ...race, hazards },
      startAlong: start?.along ?? 0,
    }),
  };
}

async function run(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#world');
  const errors: string[] = [];
  // ⚠️ **Before anything is created, because `GameRenderer.create` is
  // synchronous** — `port.ts` fixes that, and `main.tsx` awaits this in exactly
  // the same place and for exactly the same reason. A harness that skipped it
  // would draw the primitive world and every assertion below would pass.
  await loadSceneryModels();
  // #4682: every probe on this page moves the camera and reads a frame or two
  // later, many counting its draw calls. A bake of the shade spread over eight
  // frames would be in one of two frames compared and not the other, so here
  // each is done whole on the frame it is due; `shadeProbe` reads the
  // product's way, a piece a frame.
  shadeBakedWhole(true);
  // #966: and the wordmark, on the same seam `main.tsx` loads it on.
  await loadGameWordmark();
  // #966's review: and the picture the orientation reading is compared with.
  try {
    wordmarkMask = await loadWordmarkMask();
  } catch (error: unknown) {
    errors.push(error instanceof Error ? error.message : String(error));
  }
  phaseEnds('scenery models');
  // ADR 0026. A run of its own, so the default run fetches none of the
  // realistic set — which `game.browser.spec.ts` asserts off the requests it
  // makes — and so the realistic world's load is paid by one page load only.
  if (new URLSearchParams(location.search).has('trees')) {
    try {
      const trees = await treeLevelRun();
      window.__oylGameHarness = { ...emptyHarness(errors), trees };
    } catch (error: unknown) {
      errors.push(error instanceof Error ? error.message : String(error));
      window.__oylGameHarness = emptyHarness(errors);
    }
    return;
  }
  // #1947: the mapped town and the near field, a load of their own.
  if (new URLSearchParams(location.search).has('town')) {
    try {
      const town = await realisticTownRun();
      window.__oylGameHarness = { ...emptyHarness(errors), ...town };
    } catch (error: unknown) {
      errors.push(error instanceof Error ? error.message : String(error));
      window.__oylGameHarness = emptyHarness(errors);
    }
    return;
  }
  if (new URLSearchParams(location.search).has('realistic')) {
    try {
      const realistic = await realisticProbe();
      window.__oylGameHarness = { ...emptyHarness(errors), realistic };
    } catch (error: unknown) {
      errors.push(error instanceof Error ? error.message : String(error));
      window.__oylGameHarness = emptyHarness(errors);
    }
    return;
  }
  if (canvas === null) {
    window.__oylGameHarness = emptyHarness(['no canvas']);
    return;
  }

  /**
   * Which of the two default loads this is — #651. They ran the SAME probes,
   * every one of them, and each case reads only one load's copy: the shading's
   * cost, #426's shadow map, #390's presence check and #547's ride start are
   * read off `?shadow-map` alone, and everything else off the plain page
   * alone (`game.browser.spec.ts`, every `harness(harnessRun, …)`). So each
   * load now takes only what its own cases read. Measured on the runner, phase
   * by phase (run 36334163962): the plain page spent 12.6 s of its 34 timing
   * the shading for nobody, and `?shadow-map` about 16 s of its 55 on the
   * models, the variants, the colours, the ground, the water, the settlements
   * and the three probes after them, for nobody. The sweeps and the light
   * probe before the timing still run in both: they are what the timing is
   * taken on the far side of, and they cost about 5 s.
   */
  const SHADOW_MAP_LOAD = new URLSearchParams(location.search).has('shadow-map');

  let created = false;
  let hasContext = false;
  let framesDrawn = 0;
  let quadCount = 0;
  let vertexCount = 0;
  let indexCount = 0;
  let highestIndex = 0;
  let drawCallsPerFrame = 0;
  let markerKinds: readonly string[] = [];
  let world: WorldStyle = NO_WORLD;
  let skyPixel: Pixel = NOWHERE;
  let skyBackdrop = NO_SKY_BACKDROP;
  let groundPixel: Pixel = NOWHERE;
  let roadPixel: Pixel = NOWHERE;
  let roadFarPixel: Pixel = NOWHERE;
  let roadProbeRows: readonly [number, number] = [0, 0];
  let riderFrame = { landscape: NO_RIDER, portrait: NO_RIDER };
  let edgeSmoothing: readonly SmoothedFrame[] = [];
  let nameTag = { landscape: NO_NAME_TAG, portrait: NO_NAME_TAG };
  let line = {
    on: NO_LINE,
    onUpright: NO_LINE,
    off: NO_LINE,
    straightOn: NO_LINE,
    straightOff: NO_LINE,
  };
  let bend = { right: NO_BEND, mirrored: NO_BEND };
  let stylisedTextures = NO_STYLISED_TEXTURES;
  let logos = NO_LOGO;
  let resourcesAfterFirstFrame = 0;
  let resourcesAfterAllFrames = 0;
  let resourcesAfterSecondSweep = 0;
  let centreLinePixel: Pixel = NOWHERE;
  let roadBesidePixel: Pixel = NOWHERE;
  let centreLineRowFraction = 0;
  let roadOnDescentPixel: Pixel = NOWHERE;
  let scatterItemCount = 0;
  let scatterKindCount = 0;
  let drawCallsWithScatter = 0;
  let drawCallsWithoutScatter = 0;
  let roomDrawCalls = 0;
  let roomDrawCallsEachOwnMesh = 0;
  let remoteRidersInRoom = 0;
  let lapRaceDrawCalls = 0;
  let lapRaceRacers = 0;
  let lapRaceDrawn = { pickUps: 0, hazards: 0, hits: 0 };
  let sceneryPixelsChanged = 0;
  let sceneryPixelWith: Pixel = NOWHERE;
  let sceneryPixelWithout: Pixel = NOWHERE;
  let sceneryColumnFraction = 0;
  let sceneryRowFraction = 0;
  let litMarkerPixels = 0;
  let flatMarkerPixels = 0;
  let crankTurnPixels = 0;
  let crankStillPixels = 0;
  let riderPixels = 0;
  let riderLeftBehindPixels = 0;
  let riderMovePixels = 0;
  let litMarkerSpread = 0;
  let flatMarkerSpread = 0;
  let litMarkerBrightest: Pixel = NOWHERE;
  let litMarkerDarkest: Pixel = NOWHERE;
  let litFrameMs = 0;
  let flatFrameMs = 0;
  let frameMsNoise = 0;
  let litDrawCalls = 0;
  let flatDrawCalls = 0;
  let litShadedMaterials: readonly string[] = [];
  let flatShadedMaterials: readonly string[] = [];
  let sceneryIndicesModelled: Record<string, number> = {};
  let sceneryIndicesPlain: Record<string, number> = {};
  const sceneryInstances: Record<string, number> = {};
  let texturesCreated = 0;
  let texturesBaseline = 0;
  let treeRedPixels = 0;
  let treeGreenPixels = 0;
  let buildingGreenPixels = 0;
  let buildingBluePixels = 0;
  let sceneryCallsByVariants: readonly number[] = [];
  let variantIndices: Record<string, readonly number[]> = {};
  let stylisedFolds: StylisedFoldMeasurement & { readonly control: StylisedFoldMeasurement } = {
    ...NO_STYLISED_FOLDS,
    control: NO_STYLISED_FOLDS,
  };
  const riderMeanColour: Record<string, Pixel> = {};
  const riderSilhouettePixels: Record<string, number> = {};
  let riderBuriedPixels = 0;
  let gradient: GradientMeasurement = NO_GRADIENT;
  let water: WaterMeasurement = NO_WATER;
  let settlement: SettlementMeasurement = NO_SETTLEMENT;
  let botCrankPixels = 0;
  let contactShadowPixels: Record<string, number> = {};
  let contactShadowLuminance: Record<string, readonly [number, number]> = {};
  let contactShadowNoise = 0;
  let shadowMap: ShadowMapMeasurement = NO_SHADOW_MAP;
  let presenceCost: PresenceCostMeasurement = NO_PRESENCE_COST;
  let rideStart: RideStartMeasurement = NO_RIDE_START;
  /** The frame the model comparison is measured on. @see sceneryIndicesByKind */
  let probeFrame: SceneFrame | null = null;
  /** The frame the variant measurements are taken on. @see variantIndices */
  let variantFrame: SceneFrame | null = null;

  try {
    const profile = harnessRoute();
    const origin = corridorOrigin(profile);

    const start = atStartLine(profile);
    const frameAt = (distance: number, build: FrameBuild = sceneFrame) =>
      build({
        profile,
        origin,
        state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
        botDistance: distance + 120,
      });

    countingGpuResources((resources) => {
      countingDrawCalls((calls) => {
        const view = threeGameRenderer.create(canvas, qualitySettings(0));
        created = true;
        hasContext = view.hasContext;
        view.resize(DEFAULT_SIZE.width, DEFAULT_SIZE.height);

        const frame = frameAt(0);
        // ⚠️ **The #341 probe's scenery is built, not placed, and that is a
        // finding rather than a shortcut.** The comparison measures each kind
        // on its own, so a kind this route's frames happen not to hold draws
        // nothing under **both** conditions and reads exactly like a model that
        // failed to load. No frame of this route holds all six — the harness
        // route was searched, 25 m at a time for 1.5 km, and buildings and
        // conifers never share one. So the probe carries one item of each,
        // placed in front of the camera by the same `along`/`across` frame the
        // belt culls in, which also makes each number below the index count of
        // exactly one instance.
        //
        // ⚠️ Nothing about **placement** may be read off this: the belt is
        // handed a `SceneFrame` and does not know who built it, which is the
        // property being used here. Where `scatter.ts` really puts things is
        // `arrangement-unchanged.test.ts`, on the real route, in jsdom.
        const pose = frame.camera;
        probeFrame = {
          ...frame,
          scatter: SCENERY_KINDS.map((kind, at) => placedAhead(pose, kind, 0, 40 + at * 15, 8)),
        };
        // ⚠️ **A second probe, for #367, and it is a different shape of
        // frame.** The one above carries exactly one item of each kind, which
        // is what makes each index count the cost of a single instance — and
        // every one of those items is variant 0, so it would measure a world
        // with no variety at all however many shapes a kind had. This one
        // carries one item per **slot** per kind, so every mesh the belt owns
        // is asked for and the draw-call count below is the belt's real width.
        variantFrame = {
          ...frame,
          markers: [],
          scatter: SCENERY_KINDS.flatMap((kind, at) =>
            Array.from({ length: SCATTER_VARIANT_SLOTS }, (_, slot) =>
              placedAhead(pose, kind, slot, 40 + at * 15, 8 + slot * 4),
            ),
          ),
        };
        world = frame.world;
        quadCount = frame.corridor.quadCount;
        vertexCount = frame.corridor.vertices.length;
        indexCount = frame.corridor.indices.length;
        for (const index of frame.corridor.indices) {
          highestIndex = Math.max(highestIndex, index);
        }
        markerKinds = frame.markers.map((marker) => marker.kind);
        scatterItemCount = frame.scatter.length;
        scatterKindCount = new Set(frame.scatter.map((each) => each.kind)).size;

        // A hundred frames rather than one. The first uploads the buffers, and
        // a bug that only appears when a buffer is *reused* would be invisible
        // in a single-frame harness.
        const before = calls();
        view.render(frame);
        framesDrawn += 1;
        drawCallsPerFrame = calls() - before;
        resourcesAfterFirstFrame = resources();

        // ⚠️ **The ninety-five after it move the rider**, which the harness
        // did not do before #242. A corridor rebuilt at a new distance is a
        // new set of vertices and a new set of centre-line marks, and a road
        // whose buffer grew by one mark as the rider crossed a period would
        // allocate on the GPU forever — #240's NFR-3, and the whole reason
        // `terrain.ts` emits a zero-area quad for a mark outside the corridor
        // rather than leaving it out.
        //
        // It is a named function since #244 because the whole sweep is driven
        // **twice** — see {@link resourcesAfterSecondSweep} — and a second pass
        // over slightly different distances would be measuring a different
        // route rather than the same one again.
        // ⚠️ **Counted, not asserted on the sweep's behalf.** This read
        // `framesDrawn = FRAMES - 4` until #268's review: a literal that goes
        // on claiming a hundred after somebody changes `sweep`'s bounds, which
        // leaves `game.browser.spec.ts`'s `framesDrawn === FRAMES` green over a
        // harness that stopped doing what it says.
        //
        // ⚠️ **At a sixteenth of the pixels since #4808**, both times: what is
        // read of a sweep is how many frames it drew and what they allocated,
        // never a pixel, and the frame read back below is drawn again at the
        // full size. SwiftShader rasterised each of the 190 in full, about 3 s
        // a sweep on the slowest runner, on both loads.
        framesDrawn += atASixteenth(view, DEFAULT_SIZE, () => sweep(view, frameAt));

        // Read the drawing buffer back. `preserveDrawingBuffer` is off, so this
        // is only valid immediately after a render and before the compositor
        // takes the frame — which is why it happens here rather than in the
        // spec, and why the frame being read is re-rendered first.
        view.render(frame);
        framesDrawn += 1;
        const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
        if (gl !== null) {
          // ⚠️ **Aimed from the geometry since #424** — @see inTheFrame for
          // what the fixed fractions these replace were pointing at by the time
          // the camera had moved. The sky is the one probe that is still a
          // fraction, because it is the one with no geometry to aim at: 5 %
          // down a frame whose horizon is about half way down it.
          skyPixel = readPixel(gl, canvas.width * 0.5, canvas.height * 0.95);
          const beside = onTheRoad(frame, GROUND_PROBE.ahead, GROUND_PROBE.across);
          const ground = pixelFor(frame, canvas, {
            ...beside,
            // ⚠️ Since #458 the ground is the ROAD's height less the verge
            // drop, at the probe's own distance up the road — it used to be a
            // flat plane at the RIDER's height, and this read `camera.y`.
            y: beside.y - VERGE_DROP_METRES,
          });
          groundPixel = readPixel(gl, ground.x, ground.y);
          const near = pixelFor(
            frame,
            canvas,
            onTheRoad(frame, NEAR_ROAD_PROBE.ahead, NEAR_ROAD_PROBE.across),
          );
          roadPixel = readPixel(gl, near.x, near.y);
          // The fourth probe, and the only one that can see the fog.
          const far = pixelFor(
            frame,
            canvas,
            onTheRoad(frame, FAR_ROAD_PROBE.ahead, FAR_ROAD_PROBE.across),
          );
          roadFarPixel = readPixel(gl, far.x, far.y);
          roadProbeRows = [1 - near.y / canvas.height, 1 - far.y / canvas.height];
          const found = findCentreLine(
            gl,
            canvas.width,
            pixelFor(frame, canvas, onTheRoad(frame, CENTRE_LINE_STRETCH.fromAhead, 0)),
            pixelFor(frame, canvas, onTheRoad(frame, CENTRE_LINE_STRETCH.toAhead, 0)),
          );
          centreLinePixel = found.centre;
          roadBesidePixel = found.beside;
          centreLineRowFraction = found.row / canvas.height;
        }

        // ⚠️ **The same frame twice, once with the scenery and once with it
        // emptied** — #244. Everything else known about the belt is asserted in
        // jsdom against objects that need no GL context, and every one of those
        // assertions passes for a belt that was never added to the scene, or
        // whose instances are all scaled to zero, or whose count never leaves
        // nought. Only a frame that was drawn twice can tell the difference,
        // and only in a browser.
        //
        // The order matters and is the cheap way round: the scenery frame is
        // rendered first so that its GPU buffers were already created by the
        // ninety-odd frames above it, and the difference in `calls()` between
        // the two is the number of draw calls the scenery itself costs.
        const withoutScenery: SceneFrame = { ...frame, scatter: [] };
        const originColumn = Math.floor(canvas.width * SCENERY_REGION.fromColumn);
        const originRow = Math.floor(canvas.height * SCENERY_REGION.fromRow);
        const regionWidth = Math.floor(canvas.width * SCENERY_REGION.toColumn) - originColumn;
        const regionHeight = Math.floor(canvas.height * SCENERY_REGION.toRow) - originRow;

        const beforeWithScenery = calls();
        view.render(frame);
        framesDrawn += 1;
        drawCallsWithScatter = calls() - beforeWithScenery;
        const sceneryPresent =
          gl === null
            ? undefined
            : readRegion(gl, originColumn, originRow, regionWidth, regionHeight);

        const beforeWithoutScenery = calls();
        view.render(withoutScenery);
        framesDrawn += 1;
        drawCallsWithoutScatter = calls() - beforeWithoutScenery;
        if (gl !== null && sceneryPresent !== undefined) {
          const sceneryAbsent = readRegion(gl, originColumn, originRow, regionWidth, regionHeight);
          const found = compareRegions(
            sceneryPresent,
            sceneryAbsent,
            regionWidth,
            regionHeight,
            originColumn,
            originRow,
            canvas.width,
            canvas.height,
          );
          sceneryPixelsChanged = found.changed;
          sceneryPixelWith = found.with;
          sceneryPixelWithout = found.without;
          sceneryColumnFraction = found.columnFraction;
          sceneryRowFraction = found.rowFraction;
        }

        // The last frame, and the only one read back from a *different* place
        // on the route. @see roadOnDescentPixel
        const descending = frameAt(ON_THE_DESCENT_METRES);
        view.render(descending);
        framesDrawn += 1;
        if (gl !== null) {
          const at = pixelFor(
            descending,
            canvas,
            onTheRoad(descending, NEAR_ROAD_PROBE.ahead, NEAR_ROAD_PROBE.across),
          );
          roadOnDescentPixel = readPixel(gl, at.x, at.y);
        }
        resourcesAfterAllFrames = resources();
        phaseEnds('default: first sweep and read-backs');

        // ⚠️ **The same hundred frames again**, and the frames of this second
        // pass are deliberately not counted into {@link framesDrawn}. @see
        // {@link resourcesAfterSecondSweep} for what the pair of counts is for.
        void atASixteenth(view, DEFAULT_SIZE, () => sweep(view, frameAt));
        view.render(frame);
        view.render(withoutScenery);
        view.render(frameAt(ON_THE_DESCENT_METRES));
        resourcesAfterSecondSweep = resources();
        phaseEnds('default: second sweep');

        // #783: a whole room of other riders — the interest set at its
        // largest — in the scenery-free frame. ⚠️ After the second sweep, and
        // counted in no `framesDrawn`: the frame and resource counts above
        // are the loop's own, and the control's 105 belts are GPU buffers
        // those counts must not see. They are instances of the
        // rider's four meshes, so the frame must cost exactly what it did; the
        // control puts each in a mesh of its own, which must not. Read off the
        // plain load alone — @see SHADOW_MAP_LOAD.
        if (!SHADOW_MAP_LOAD) {
          const room = withRoom(withoutScenery, MAXIMUM_DRAWN_SET);
          remoteRidersInRoom = room.markers.filter((marker) => marker.kind === 'remote').length;
          view.render(room);
          const beforeRoom = calls();
          view.render(room);
          roomDrawCalls = calls() - beforeRoom;
          remoteRiderControlOf(view, 'each-own-mesh');
          view.render(room);
          const beforeOwn = calls();
          view.render(room);
          roomDrawCallsEachOwnMesh = calls() - beforeOwn;
          remoteRiderControlOf(view, 'none');
          view.render(withoutScenery);
          phaseEnds('default: a room of other riders');

          // #1903: and a lap race in the same scenery-free frame, drawn twice
          // and the second read, so an upload is not counted as a draw.
          const raced = withLapRace(withoutScenery);
          lapRaceRacers = raced.markers.filter(
            (marker) => marker.kind === 'rider' || marker.kind === 'bot',
          ).length;
          view.render(raced);
          const beforeRace = calls();
          view.render(raced);
          lapRaceDrawCalls = calls() - beforeRace;
          lapRaceDrawn = {
            pickUps: lapRaceDrawnOf(view, 'pickUps').length,
            hazards: lapRaceDrawnOf(view, 'hazards').length,
            hits: lapRaceDrawnOf(view, 'hits').length,
          };
          view.render(withoutScenery);
          phaseEnds('default: a lap race');
        }

        // ------------------------------------------------ the light — #286
        //
        // ⚠️ **Everything below runs at rung 0's own render scale, with only
        // `shading` overridden.** `qualitySettings(4)` is the rung that turns
        // the shading off in the product, and it *also* halves the drawing
        // buffer — so measuring against it would confound a shading cost with
        // a fill-rate cost, and a pixel read back at half the resolution is a
        // different pixel. The rung itself is asserted in jsdom
        // (`three-renderer.test.ts` §"the scenery can lose its shading"); what
        // needs a driver is what the shading *does*, and this isolates it.
        const lit = { ...qualitySettings(0), shading: 'lit' as const };
        const flat = { ...qualitySettings(0), shading: 'flat' as const };

        // One marker alone, and then nothing at all. The difference is that
        // object's silhouette, 8 m from the camera, with no road gradient, no
        // scenery and no fog in it. @see shadingAcross
        const riderOnly: SceneFrame = {
          ...frame,
          markers: frame.markers.filter((marker) => marker.kind === 'rider'),
          scatter: [],
        };
        const noMarkers: SceneFrame = { ...riderOnly, markers: [] };
        // ⚠️ **A marker POST at the rider's own position, and it is the third
        // thing this probe has been.** The spread below is the whole of what
        // says the world has a light direction, and it rests on the probe being
        // **one colour**: whatever varies across it is then the light and
        // nothing else.
        //
        // It was the rider's own sphere until #349, which made the rider a
        // bicycle in four colours — reading as a spread of 183 levels with the
        // shading switched entirely off. #349 moved it to the **bot's** cone,
        // and #368 has now made that a bicycle too: there is no solid marker
        // left in this scene at all.
        //
        // ⚠️ So the probe is a piece of **scenery**, and `post` is the one kind
        // ADR 0022 D-3 leaves procedural — a five-sided cylinder painted in one
        // colour, with faces at several orientations, which is exactly what the
        // cone was chosen for. Everything else about the probe is identical:
        // same distance, same depth, same absence of a fog gradient. It is
        // scaled up because a post is 1.1 m tall and the claim is about levels
        // across a silhouette rather than about eight pixels of one.
        const oneColourSolid: SceneFrame = {
          ...frame,
          markers: [],
          scatter: [{ ...placedAhead(pose, 'post', 0, 9, 0), scale: 4 }],
        };
        /** The same frame with the probe taken out. @see oneColourSolid */
        const withoutTheSolid: SceneFrame = { ...oneColourSolid, scatter: [] };
        const wholeFrame = () =>
          gl === null ? undefined : readRegion(gl, 0, 0, canvas.width, canvas.height);

        for (const [settings, record] of [
          [lit, 'lit'],
          [flat, 'flat'],
        ] as const) {
          view.setQuality(settings);
          const beforeCalls = calls();
          view.render(oneColourSolid);
          const drawn = calls() - beforeCalls;
          const present = wholeFrame();
          view.render(withoutTheSolid);
          const absent = wholeFrame();
          if (present !== undefined && absent !== undefined) {
            const found = shadingAcross(present, absent);
            if (record === 'lit') {
              litMarkerPixels = found.pixels;
              litMarkerSpread = found.spread;
              litMarkerBrightest = found.brightest;
              litMarkerDarkest = found.darkest;
              litDrawCalls = drawn;
            } else {
              flatMarkerPixels = found.pixels;
              flatMarkerSpread = found.spread;
              flatDrawCalls = drawn;
            }
          }
          // #976: and what every drawn mesh of the whole frame wears.
          view.render(frame);
          const shaded = sceneMaterialsOf(view)
            .filter((each) => each.visible && LIT_MATERIAL_TYPES.has(each.type))
            .map((each) => each.type);
          if (record === 'lit') litShadedMaterials = shaded;
          else flatShadedMaterials = shaded;
        }

        // ----------------------------------------- the pedalling — #349
        //
        // ⚠️ **At rung 0's own settings, and on the rider-only frame**, so the
        // only thing that can differ between the two reads is the rider. The
        // control is drawn first and compared against the identical frame
        // before it, which is what makes a non-zero difference below evidence
        // of the cranks rather than of a renderer that is never still.
        // ⚠️ With the riders' shadows off (#426): what is counted below is the
        // BICYCLE's own silhouette, and a blob under it is not the bicycle.
        view.setQuality({ ...lit, riderShadows: 'none' });
        const cranksAt = (angle: number): SceneFrame => ({
          ...riderOnly,
          markers: riderOnly.markers.map((marker) => ({ ...marker, crankAngle: angle })),
        });
        view.render(cranksAt(0));
        const atTopOfTheStroke = wholeFrame();
        view.render(noMarkers);
        const withNoRider = wholeFrame();
        if (atTopOfTheStroke !== undefined && withNoRider !== undefined) {
          // The bicycle's **own** silhouette, which is a different object from
          // the one-colour solid the shading probe above uses — so the share of
          // it the cranks move is stated against the thing that actually moved.
          riderPixels = shadingAcross(atTopOfTheStroke, withNoRider).pixels;
        }
        view.render(cranksAt(0));
        view.render(cranksAt(0));
        const theSameAgain = wholeFrame();
        // ⚠️ **A quarter turn, not a half.** Half a turn swaps the two crank
        // arms, and a crankset is very nearly symmetric under that — the
        // strongest-looking angle is the one that changes the least.
        view.render(cranksAt(Math.PI / 2));
        const aQuarterTurnOn = wholeFrame();
        if (
          atTopOfTheStroke !== undefined &&
          theSameAgain !== undefined &&
          aQuarterTurnOn !== undefined
        ) {
          crankStillPixels = shadingAcross(theSameAgain, atTopOfTheStroke).pixels;
          crankTurnPixels = shadingAcross(aQuarterTurnOn, atTopOfTheStroke).pixels;
        }

        // ------------- the legs come with the rider — #366–#368's review
        //
        // ⚠️ **The defect this measures is invisible to every probe above**,
        // and that is the point: each of them holds the rider's position fixed
        // and varies the crank angle, which is exactly the half a pose cache
        // keyed on the angle gets right. A rider who is *moving and not
        // pedalling* — every frame of every power-only ride — is what leaves
        // world-space leg matrices behind.
        //
        // The two reads below are **the same rider in the same place at the
        // same angle**, reached two ways: once by moving there without the
        // angle changing, and once by arriving at an angle that then changes
        // back, which no cache can serve. A renderer that carries its legs
        // draws the identical frame; one that does not draws a pair of legs a
        // metre to one side.
        const HELD_ANGLE = 1.1;
        /** Across the road rather than along it: same depth, most pixels. */
        const movedAcross = (across: number, angle: number): SceneFrame => ({
          ...riderOnly,
          markers: riderOnly.markers.map((marker) => ({
            ...marker,
            x: marker.x + marker.headingZ * across,
            z: marker.z - marker.headingX * across,
            crankAngle: angle,
          })),
        });
        view.render(movedAcross(0, HELD_ANGLE));
        const beforeTheMove = wholeFrame();
        view.render(movedAcross(RIDER_MOVE_METRES, HELD_ANGLE));
        const movedWithoutPedalling = wholeFrame();
        view.render(movedAcross(RIDER_MOVE_METRES, HELD_ANGLE + 0.4));
        view.render(movedAcross(RIDER_MOVE_METRES, HELD_ANGLE));
        const posedWhereItStands = wholeFrame();
        if (
          beforeTheMove !== undefined &&
          movedWithoutPedalling !== undefined &&
          posedWhereItStands !== undefined
        ) {
          // The control: the rider really did move, so the zero below is a
          // renderer that followed rather than a probe that changed nothing.
          riderMovePixels = shadingAcross(movedWithoutPedalling, beforeTheMove).pixels;
          riderLeftBehindPixels = shadingAcross(movedWithoutPedalling, posedWhereItStands).pixels;
        }

        // ⚠️ **Warmed with a whole discarded sweep at each shading, not one
        // frame.** three compiles a program the first time it draws a
        // material, and the flat one has just been drawn for the first time —
        // but a compile is not the only thing that settles: the first timed
        // sweep of a run came out about a third of a millisecond a frame above
        // every later one whichever shading it was, and that is a warm-up, not
        // a cost. Throwing one away at each shading is what makes the rounds
        // below comparable to each other.
        phaseEnds('default: light and pedalling');
        // Read off `?shadow-map` alone — @see SHADOW_MAP_LOAD
        if (SHADOW_MAP_LOAD) {
          for (const settings of [lit, flat]) {
            view.setQuality(settings);
            void timeFrames(view, frameAt, gl, SHADING_MEAN_FRAMES);
          }

          const litRounds: number[] = [];
          const flatRounds: number[] = [];
          for (let round = 0; round < SHADING_ROUNDS; round += 1) {
            // ⚠️ **Which shading goes first alternates**, and that is a defect
            // found by reading the numbers rather than a precaution. With `flat`
            // always first it came out consistently *faster* to light the scene
            // — about 0.3 ms a frame, across every run — because whatever the
            // machine does at the start of a round was charged to whichever
            // sweep opened it, every time. Averaging two orders charges it to
            // both, and the sign stopped being stable, which is the honest
            // answer for a difference this far inside the noise.
            const flatFirst = round % 2 === 0;
            for (const shading of flatFirst ? ([flat, lit] as const) : ([lit, flat] as const)) {
              view.setQuality(shading);
              const each = timeFrames(view, frameAt, gl, SHADING_MEAN_FRAMES);
              (shading === lit ? litRounds : flatRounds).push(each);
            }
          }
          const mean = (values: readonly number[]) =>
            values.reduce((total, each) => total + each, 0) / values.length;
          const range = (values: readonly number[]) => Math.max(...values) - Math.min(...values);
          litFrameMs = mean(litRounds);
          flatFrameMs = mean(flatRounds);
          // The widest disagreement between two measurements of the *same*
          // shading — see `frameMsNoise`. The larger of the two groups, because
          // the question is how much this measurement moves on its own.
          frameMsNoise = Math.max(range(litRounds), range(flatRounds));
          phaseEnds('default: shading timing');
        }

        view.destroy();
      });
    });
  } catch (error: unknown) {
    errors.push(error instanceof Error ? error.message : String(error));
  }

  // ------------------------------------------------ the models — #341
  //
  // ⚠️ **Outside the block above, and on its own canvas, because it has to
  // `await`.** The counters up there are prototype patches held for the length
  // of a synchronous body; suspending inside one would leave every other
  // script on the page counted into it. And the second half of the comparison
  // needs the models *cleared*, which is asynchronous by the same signature
  // the loading is.
  try {
    // Read off the plain page alone — @see SHADOW_MAP_LOAD
    if (probeFrame !== null && !SHADOW_MAP_LOAD) {
      const frame: SceneFrame = probeFrame;
      for (const item of frame.scatter) {
        sceneryInstances[item.kind] = (sceneryInstances[item.kind] ?? 0) + 1;
      }
      sceneryIndicesModelled = sceneryIndicesByKind(frame);
      // The control. Clearing the models is what a kind whose file could not be
      // read gets, so this measures the world as it stood before #341 — in the
      // same browser, on the same frame, through the same view.
      await loadSceneryModels(() => Promise.reject(new Error('cleared for the control')));
      sceneryIndicesPlain = sceneryIndicesByKind(frame);
      phaseEnds('default: models');
      await loadSceneryModels();
    }
  } catch (error: unknown) {
    errors.push(error instanceof Error ? error.message : String(error));
  }

  // ------------------------------------- shapes by setting — #3287
  //
  // Here for the models' reason: its control loads the models again, with
  // none of #3287's shapes folded in beside them, and that is asynchronous.
  try {
    if (probeFrame !== null && variantFrame !== null && !SHADOW_MAP_LOAD) {
      const folded = foldProbe(probeFrame, variantFrame);
      try {
        setStylisedFolds(false);
        await loadSceneryModels();
        stylisedFolds = { ...folded, control: foldProbe(probeFrame, variantFrame) };
      } finally {
        setStylisedFolds(true);
        await loadSceneryModels();
      }
      phaseEnds('default: folds');
    }
  } catch (error: unknown) {
    errors.push(error instanceof Error ? error.message : String(error));
  }

  // -------------------------------------------- the variants — #367
  //
  // Outside the synchronous block for the reason the one above it is: the
  // counters there are prototype patches held for a synchronous body, and this
  // needs its own view and its own frames.
  try {
    if (variantFrame !== null && !SHADOW_MAP_LOAD) {
      variantIndices = variantIndicesByKind(variantFrame);
      sceneryCallsByVariants = sceneryCallsAcrossRungs(variantFrame);
      phaseEnds('default: variants');
    }
  } catch (error: unknown) {
    errors.push(error instanceof Error ? error.message : String(error));
  }

  // ---------------------------- the colours and the riders — #366, #368
  try {
    // #426's shadow map: read off `?shadow-map` alone — @see SHADOW_MAP_LOAD
    if (probeFrame !== null && SHADOW_MAP_LOAD) {
      shadowMap = shadowMapProbe(probeFrame);
      phaseEnds('default: shadow map');
    }
    // Everything else in this block is read off the plain page alone.
    if (probeFrame !== null && !SHADOW_MAP_LOAD) {
      const found = colourProbes(probeFrame);
      texturesCreated = found.texturesCreated;
      texturesBaseline = found.texturesBaseline;
      treeRedPixels = found.treeRed;
      treeGreenPixels = found.treeGreen;
      buildingGreenPixels = found.buildingGreen;
      buildingBluePixels = found.buildingBlue;
      for (const [kind, each] of Object.entries(found.riders)) {
        riderMeanColour[kind] = each.mean;
        riderSilhouettePixels[kind] = each.pixels;
      }
      botCrankPixels = found.botCrankPixels;
      riderBuriedPixels = found.riderBuriedPixels;
      contactShadowPixels = found.contactShadowPixels;
      contactShadowLuminance = found.contactShadowLuminance;
      contactShadowNoise = found.contactShadowNoise;
      phaseEnds('default: colours');
    }
    if (!SHADOW_MAP_LOAD) {
      // #4772, on a canvas of its own. @see skyBackdropProbe
      skyBackdrop = skyBackdropProbe(document.createElement('canvas'));
      phaseEnds('default: the realistic sky’s first frame');
      // #458, on a canvas of its own. @see gradientProbe
      gradient = gradientProbe();
      phaseEnds('default: gradient');
      // #459. @see waterProbe
      water = waterProbe();
      phaseEnds('default: water');
      // #460. @see settlementProbe
      settlement = settlementProbe();
      phaseEnds('default: settlement');
      // #424, on canvases of their own — @see riderExtent. 16 : 9 is the
      // criterion's own frame; 10 : 16 is a tablet held upright.
      riderFrame = { landscape: riderExtent(640, 360), portrait: riderExtent(400, 640) };
      phaseEnds('default: rider extent');
      // #4638, on a canvas of its own. @see smoothedFrames
      edgeSmoothing = smoothedFrames(640, 360);
      phaseEnds('default: edge smoothing');
      // #783, on canvases of their own, at the same two shapes. @see nameTagProbe
      nameTag = { landscape: nameTagProbe(640, 360), portrait: nameTagProbe(400, 640) };
      phaseEnds('default: a name over a remote rider');
      // #499, on a canvas of its own. @see lineProbe
      line = lineProbe(640, 360);
      phaseEnds('default: line');
      // #583, on a canvas of its own. @see bendProbe
      bend = bendProbe(640, 360);
      phaseEnds('default: bend');
      // #966, on canvases of their own. @see stylisedTextureProbe, logoProbe
      stylisedTextures = stylisedTextureProbe();
      logos = stylisedLogoProbe();
      phaseEnds('default: wordmark');
    }
  } catch (error: unknown) {
    errors.push(error instanceof Error ? error.message : String(error));
  }

  // #390, on a canvas of its own and outside the block above, because it has
  // to `await` a camera. Only on the load that already times rungs.
  try {
    if (probeFrame !== null && SHADOW_MAP_LOAD) {
      presenceCost = await presenceCostProbe(probeFrame);
      phaseEnds('default: presence cost');
    }
  } catch (error: unknown) {
    errors.push(error instanceof Error ? error.message : String(error));
  }

  // #547, on canvases of its own, and awaited for the same reason: `prepare`
  // is. Only on the load that already measures the shadow map.
  try {
    if (SHADOW_MAP_LOAD) {
      rideStart = await rideStartProbe();
      phaseEnds('default: ride start');
    }
  } catch (error: unknown) {
    errors.push(error instanceof Error ? error.message : String(error));
  }

  phaseEnds('default run');
  window.__oylGameHarness = {
    created,
    hasContext,
    framesDrawn,
    quadCount,
    vertexCount,
    indexCount,
    highestIndex,
    drawCallsPerFrame,
    markerKinds,
    world,
    skyPixel,
    skyBackdrop,
    groundPixel,
    roadPixel,
    roadFarPixel,
    roadProbeRows,
    riderFrame,
    edgeSmoothing,
    nameTag,
    line,
    bend,
    resourcesAfterFirstFrame,
    resourcesAfterAllFrames,
    resourcesAfterSecondSweep,
    centreLinePixel,
    roadBesidePixel,
    centreLineRowFraction,
    roadOnDescentPixel,
    scatterItemCount,
    scatterKindCount,
    drawCallsWithScatter,
    drawCallsWithoutScatter,
    roomDrawCalls,
    roomDrawCallsEachOwnMesh,
    remoteRidersInRoom,
    lapRaceDrawCalls,
    lapRaceRacers,
    lapRaceDrawn,
    sceneryPixelsChanged,
    sceneryPixelWith,
    sceneryPixelWithout,
    sceneryColumnFraction,
    sceneryRowFraction,
    crankTurnPixels,
    crankStillPixels,
    riderPixels,
    riderLeftBehindPixels,
    riderMovePixels,
    litMarkerPixels,
    flatMarkerPixels,
    litMarkerSpread,
    flatMarkerSpread,
    litMarkerBrightest,
    litMarkerDarkest,
    litFrameMs,
    flatFrameMs,
    shadedFrames: SHADING_MEAN_FRAMES,
    frameMsNoise,
    litDrawCalls,
    flatDrawCalls,
    litShadedMaterials,
    flatShadedMaterials,
    sceneryIndicesModelled,
    sceneryIndicesPlain,
    sceneryInstances,
    texturesCreated,
    texturesBaseline,
    stylisedTextures,
    logos,
    treeRedPixels,
    treeGreenPixels,
    buildingGreenPixels,
    buildingBluePixels,
    sceneryCallsByVariants,
    variantIndices,
    stylisedFolds,
    riderMeanColour,
    riderSilhouettePixels,
    riderBuriedPixels,
    gradient,
    water,
    settlement,
    nearField: NO_NEAR_FIELD,
    nearFieldWall: NO_STREET_NEAR_FIELD,
    nearFieldPerson: NO_STREET_NEAR_FIELD,
    botCrankPixels,
    contactShadowPixels,
    contactShadowLuminance,
    contactShadowNoise,
    shadowMap,
    presenceCost,
    rideStart,
    realistic: NO_REALISTIC,
    trees: NO_TREES,
    errors,
  };
}

void run();
