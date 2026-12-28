// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The renderer, in a real browser with a real GL context.
 *
 * The second spec in the browser gate, and it exists for the same reason as the
 * first: **jsdom implements no WebGL**, so `game/three-renderer.ts` cannot be
 * constructed in the Vitest suite at all. Everything about the game that *is*
 * arithmetic — the fixed-tick simulation, the corridor geometry, the quality
 * ladder, the marker placement, the whole HUD — is asserted in jsdom, and what
 * is left here is only what genuinely needs a context.
 *
 * ⚠️ **This is the only automated check that #91's renderer works at all.**
 * ADR 0008 D-2's spike — 30 fps sustained for 20 minutes on floor hardware in a
 * Capacitor WebView with live BLE — is not this, cannot be run in CI, and was
 * **waived rather than passed** for this branch (see the 2026-09-08 amendment on
 * ADR 0008). What this spec establishes is much narrower and is worth stating
 * exactly: the renderer constructs, the geometry is one a driver accepts, and a
 * frame reaches the drawing buffer. It says nothing about frame *rate*, nothing
 * about thermal behaviour, and nothing about how any of it behaves on a phone.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { test as base, devices, expect } from '@playwright/test';

import { HARNESS_ORIGIN } from '../playwright.config';
import { MINIMUM_RIDER_FRAME_SHARE, riderFrameBox } from '../src/game/camera';

import type {
  BendMeasurement,
  FadeMeasurement,
  FadeStation,
  LineMeasurement,
  NearFieldMeasurement,
  StreetNearFieldMeasurement,
  PresenceCostMeasurement,
  RideStartMeasurement,
  HorizonReading,
  LogoMeasurement,
  NameTagMeasurement,
  OrientationAgreement,
  RealisticMeasurement,
  StylisedTextureMeasurement,
  RiderExtent,
  TreeHandOver,
  TreeLevelMeasurement,
  WaterBand,
} from './game-harness';
import { FRESNEL_CONTROL, FRESNEL_REFERENCE, WATER_BAND_ROWS } from './realistic-surfaces-fixture';
import { MINIMUM_TINT_CONTRAST_RATIO } from '../src/game/terrain';
import { type InstanceTint, NO_TINT, tintedLinear } from '../src/game/instance-tint';
import { GROUND_BLOB_DARKNESS, GROUND_BLOB_TRIANGLES } from '../src/game/ground-blob';
import { farAirEase } from '../src/game/far-air';
import { NEAR_TREE_FADE_METRES } from '../src/game/near-tree-fade';
import { REALISTIC_VALLEY_HAZE } from '../src/game/realistic-light';
import {
  PRESENCE_CHECK_MILLISECONDS,
  PRESENCE_GRID_COLUMNS,
  PRESENCE_GRID_ROWS,
} from '../src/camera/presence';
import {
  PHOTOGRAPHIC_STRUCTURE_SURFACES,
  REALISTIC_STRUCTURE_SURFACES,
  TOWN_STRUCTURE_SURFACES,
  REALISTIC_BICYCLE_MAP_NAMES,
  REALISTIC_RIDER_MAP_NAMES,
  REALISTIC_SURFACES,
  REALISTIC_VEGETATION,
  REALISTIC_VEGETATION_KINDS,
} from '../src/game/realistic-assets';
import { plantedGrownMapFiles } from '../src/game/grown-maps-testing';
import { modelFacts } from '../src/game/realistic-bytes-testing';
import { readGlb } from '../src/game/model-bytes-testing';
import { MIXED_TOWN_EDGE_RUNG } from '../src/game/footprint-fixtures-testing';
import { CLEAR_METRES, SCENERY_CYCLISTS_MAX } from '../src/game/scenery-cyclists';
import {
  MAPPED_BUILDING_DRAW_CALLS,
  MAPPED_BUILDING_MAX,
  REALISTIC_GANTRY_TRIANGLES,
  REALISTIC_REMOTE_RIDERS,
  REALISTIC_REMOTE_TRIANGLES,
  REALISTIC_SCENERY_CYCLIST_TRIANGLES,
  REALISTIC_WOODED_DRAW_CALLS,
  STYLISED_SCENE_DRAW_CALLS,
  stylisedSceneDrawCallCeiling,
} from '../src/game/realistic-budget';
import { SHADE_PIECES } from '../src/game/shade-window';
import { MAXIMUM_DRAWN_SET } from '../src/net/interest';
import { SIDE_ROAD_FRAME_TRIANGLES } from '../src/game/cross-streets';
import { FURNITURE_SURFACES } from '../src/game/streets';
import { PERSON_ANIMATION_MAX_BYTES, PERSON_MAX_TRIANGLES } from '../src/game/people-body';
import { SURFACE_WEAR_ALLOWANCE, WORN_ROAD_CONTRAST_FLOOR } from '../src/game/road-wear';

import { NIGHTLY } from './nightly';
import { firstFrameExcess, prepareTookTheStall } from './ride-start';

/**
 * Said beside every frame time this spec publishes — #473. Since #473 the
 * harness TIMES frames built as `GameView` builds them, lent and drawn at once
 * (`game-harness.ts` §`lentSceneFrame`); every figure published before it also
 * paid for a ~55 KB copy per frame the product never makes, so a figure from
 * before #473 is not comparable with one after it.
 */
const LENT_FRAMES_NOTE = 'frames built lent, as GameView builds them (no copy since #473)';

/** One read-back pixel, as four bytes. */
type Pixel = readonly [number, number, number, number];

/** What `game-harness.ts` publishes. Mirrored rather than imported — see below. */
interface GameHarnessResult {
  readonly created: boolean;
  readonly hasContext: boolean;
  readonly framesDrawn: number;
  readonly quadCount: number;
  readonly vertexCount: number;
  readonly indexCount: number;
  readonly highestIndex: number;
  readonly drawCallsPerFrame: number;
  readonly markerKinds: readonly string[];
  readonly world: {
    readonly skyColour: number;
    readonly groundColour: number;
    readonly horizonColour: number;
    readonly fogDensity: number;
    readonly sun: {
      readonly x: number;
      readonly y: number;
      readonly z: number;
      readonly ambient: number;
      readonly direct: number;
    };
  };
  readonly skyPixel: Pixel;
  /** #4772. @see three-renderer.ts §`skyBackdropProbe` */
  readonly skyBackdrop: {
    readonly pixels: number;
    readonly lit: number;
    readonly firstFrameChanged: number;
    readonly drawnLast: boolean;
    readonly withNoCube: {
      readonly firstFrameBlack: number;
      readonly nextFrameChanged: number;
      readonly drawnLast: boolean;
    };
  };
  readonly groundPixel: Pixel;
  readonly roadPixel: Pixel;
  readonly roadFarPixel: Pixel;
  readonly roadProbeRows: readonly [number, number];
  readonly riderFrame: { readonly landscape: RiderExtent; readonly portrait: RiderExtent };
  /** #4638. @see game-harness.ts §`smoothedFrames` */
  readonly edgeSmoothing: readonly {
    readonly mode: 'none' | 'fxaa' | 'msaa';
    readonly pixels: number;
    readonly changed: number;
    readonly meanLevel: readonly [number, number];
    readonly skyDifference: number;
  }[];
  /** #783. @see game-harness.ts §`nameTagProbe` */
  readonly nameTag: {
    readonly landscape: NameTagMeasurement;
    readonly portrait: NameTagMeasurement;
  };
  readonly line: {
    readonly on: LineMeasurement;
    readonly onUpright: LineMeasurement;
    readonly off: LineMeasurement;
    readonly straightOn: LineMeasurement;
    readonly straightOff: LineMeasurement;
  };
  readonly bend: { readonly right: BendMeasurement; readonly mirrored: BendMeasurement };
  readonly nearField: NearFieldMeasurement;
  readonly nearFieldWall: StreetNearFieldMeasurement;
  readonly nearFieldPerson: StreetNearFieldMeasurement;
  readonly resourcesAfterFirstFrame: number;
  readonly resourcesAfterAllFrames: number;
  readonly resourcesAfterSecondSweep: number;
  readonly centreLinePixel: Pixel;
  readonly roadBesidePixel: Pixel;
  readonly centreLineRowFraction: number;
  readonly roadOnDescentPixel: Pixel;
  readonly scatterItemCount: number;
  readonly scatterKindCount: number;
  readonly drawCallsWithScatter: number;
  readonly drawCallsWithoutScatter: number;
  /** #783. @see game-harness.ts */
  readonly roomDrawCalls: number;
  readonly roomDrawCallsEachOwnMesh: number;
  readonly remoteRidersInRoom: number;
  /** #1903. @see game-harness.ts */
  readonly lapRaceDrawCalls: number;
  readonly lapRaceRacers: number;
  readonly lapRaceDrawn: Readonly<Record<'pickUps' | 'hazards' | 'hits', number>>;
  readonly sceneryPixelsChanged: number;
  readonly sceneryPixelWith: Pixel;
  readonly sceneryPixelWithout: Pixel;
  readonly sceneryColumnFraction: number;
  readonly sceneryRowFraction: number;
  readonly litMarkerPixels: number;
  readonly flatMarkerPixels: number;
  readonly litMarkerSpread: number;
  readonly flatMarkerSpread: number;
  readonly litMarkerBrightest: Pixel;
  readonly litMarkerDarkest: Pixel;
  /** How the rider's own pixels answer a quarter turn of the cranks — #349. */
  readonly crankTurnPixels: number;
  readonly crankStillPixels: number;
  readonly riderPixels: number;
  readonly riderLeftBehindPixels: number;
  readonly riderMovePixels: number;
  readonly litFrameMs: number;
  readonly flatFrameMs: number;
  readonly shadedFrames: number;
  readonly frameMsNoise: number;
  readonly litDrawCalls: number;
  readonly flatDrawCalls: number;
  readonly litShadedMaterials: readonly string[];
  readonly flatShadedMaterials: readonly string[];
  readonly sceneryIndicesModelled: Readonly<Record<string, number>>;
  readonly sceneryIndicesPlain: Readonly<Record<string, number>>;
  readonly sceneryInstances: Readonly<Record<string, number>>;
  readonly texturesCreated: number;
  readonly texturesBaseline: number;
  readonly stylisedTextures: StylisedTextureMeasurement;
  readonly logos: LogoMeasurement;
  readonly treeRedPixels: number;
  readonly treeGreenPixels: number;
  readonly buildingGreenPixels: number;
  readonly buildingBluePixels: number;
  readonly sceneryCallsByVariants: readonly number[];
  readonly variantIndices: Readonly<Record<string, readonly number[]>>;
  readonly stylisedFolds: StylisedFoldMeasurement & { readonly control: StylisedFoldMeasurement };
  readonly riderMeanColour: Readonly<Record<string, Pixel>>;
  readonly riderSilhouettePixels: Readonly<Record<string, number>>;
  readonly riderBuriedPixels: number;
  readonly settlement: {
    readonly structures: number;
    readonly kinds: number;
    readonly pixels: number;
    readonly drawCalls: number;
    readonly drawCallsBare: number;
    readonly withMs: number;
    readonly withoutMs: number;
    readonly timedFrames: number;
    readonly pavement: RealisticMeasurement['pavement'];
    /** #4774: the pieces a frame of a made-up hill holds on a slope, and the stylised view's drawn sheared. */
    readonly slopedOnTheHill: number;
    readonly slopedDrawn: number;
  };
  readonly water: {
    readonly crossings: number;
    readonly beside: Pixel;
    readonly besideDry: Pixel;
    readonly deck: Pixel;
    readonly deckDry: Pixel;
    readonly underDeck: Pixel;
    readonly drawCalls: number;
    readonly drawCallsDry: number;
    readonly shadedMs: number;
    readonly flatMs: number;
    readonly timedFrames: number;
    readonly rippleBanding: number;
    readonly rippleBandingUnfiltered: number;
    readonly ripplePairs: number;
  };
  readonly gradient: {
    readonly skyHigh: Pixel;
    readonly skyLow: Pixel;
    readonly flatSkyHigh: Pixel;
    readonly flatSkyLow: Pixel;
    readonly roadSpreadDetailed: number;
    readonly roadSpreadPlain: number;
    readonly groundChangedByDetail: number;
    readonly lapChanged: number;
    readonly lapChangedUnwrapped: number;
    readonly horizonPixels: number;
    readonly climbBuried: number;
    readonly climbLifted: number;
    readonly descentBelow: number;
    readonly flatClimbBuried: number;
    readonly flatDescentBelow: number;
    readonly terrainVertices: number;
    readonly terrainIndices: number;
    readonly terrainIndicesByRung: readonly number[];
  };
  readonly botCrankPixels: number;
  readonly contactShadowPixels: Readonly<Record<string, number>>;
  readonly contactShadowLuminance: Readonly<Record<string, readonly [number, number]>>;
  readonly contactShadowNoise: number;
  readonly shadowMap: {
    readonly measured: boolean;
    readonly contactFrameMs: number;
    readonly mapFrameMs: number;
    readonly timedFrames: number;
    readonly noiseMs: number;
    readonly contactDrawCalls: number;
    readonly mapDrawCalls: number;
    readonly shadowPixels: number;
    readonly ghostShadowPixels: number;
  };
  /** #390 — measured only by the `?shadow-map` load. */
  readonly presenceCost: PresenceCostMeasurement;
  /** #547 — measured only by the `?shadow-map` load. */
  readonly rideStart: RideStartMeasurement;
  /** ADR 0026 — measured only by the `?realistic` load. */
  readonly realistic: RealisticMeasurement;
  /** #617 — measured only by the `?realistic&trees` load (#644). */
  readonly trees: TreeLevelMeasurement;
  readonly errors: readonly string[];
}

/** The five kinds ADR 0022 D-3 gives a model, and the one it leaves alone. */
const MODELLED_KINDS = ['tree-broadleaf', 'tree-conifer', 'shrub', 'rock', 'building'] as const;
const PROCEDURAL_KIND = 'post';

/** How many frames the harness drives. Mirrors `FRAMES` in `game-harness.ts`. */
const FRAMES = 100;

/**
 * The most a lit frame may cost against an unlit one: **1.5×** — #286.
 *
 * ⚠️ **A ratio rather than a millisecond budget, so it survives the machine.**
 * Measured on the two this change was run on: **1.10** on the CI runner
 * (7.419 ms lit against 6.764 ms flat) and **0.99** on a developer's laptop
 * (3.333 against 3.372 — the shading is under that machine's noise floor
 * there). Both were taken with a same-shading run-to-run spread under 2 % of
 * the mean, so the bound has about four times the margin it needs against the
 * worse of the two, and roughly thirty times the noise.
 *
 * What it is for: a future change to the shading path — a second lamp, a
 * per-pixel material, a shadow map — that made the lit world half again as
 * expensive as the unlit one would be a decision somebody should take rather
 * than a line somebody adds, which is the same argument `three-seam.test.ts`
 * makes about the lamps themselves.
 *
 * ⚠️ It says nothing about the **device floor**. Both machines are desktops
 * with a software rasteriser; ADR 0008 D-2's gate is #247 and is outstanding.
 */
const SHADING_CEILING = 1.5;

/**
 * Whether a read-back pixel is the colour a scene that drew nothing leaves.
 *
 * ⚠️ **Colour only.** The renderer is built with `alpha: false`, so every pixel
 * in the drawing buffer reads alpha 255 whether anything was drawn or not —
 * including the alpha of the clear colour itself. A check that counted the
 * alpha channel would pass over a completely black frame, which is precisely
 * the frame this gate exists to catch.
 *
 * ⚠️ **And it is the weakest claim in this file, deliberately kept narrow.** A
 * read-back compared against a fixed colour stops meaning anything the moment
 * somebody changes that colour, and nothing tells them it has: #241 turned the
 * background from black into a route-derived sky and silently voided the one
 * assertion that said the road geometry reached the screen. Every other
 * assertion below is therefore *relative* — one pixel against another, or a
 * pixel against the `WorldStyle` the harness publishes — and the two tests
 * that still use this one are about the clear colour specifically.
 */
function isClearColour(pixel: Pixel): boolean {
  return pixel[0] === 0 && pixel[1] === 0 && pixel[2] === 0;
}

/** The red, green and blue of a packed `0xRRGGBB`, as three bytes. */
function channelsOf(packed: number): readonly [number, number, number] {
  return [(packed >> 16) & 255, (packed >> 8) & 255, packed & 255];
}

/** The three colour channels, by the name a failure should name. */
const CHANNELS = ['red', 'green', 'blue'] as const;

/**
 * How closely the rider the renderer DREW must agree with the rectangle
 * `camera.ts` §`riderFrameBox` says they are drawn into, as a fraction of the
 * frame: two points.
 *
 * It is not zero for three reasons, none of them slack: the read-back is
 * quantised to a row of pixels (0.3 % of a 360 px frame); the box is the
 * rider's bounding planes and the model is a helmet and two tyres, which are
 * round; and the rider's rear wheel is nearer the camera than the point they
 * are placed at, so it reaches a little lower in the frame than a box standing
 * at that point does.
 */
const RIDER_BOX_TOLERANCE = 0.02;

/**
 * What one frame of the harness route costs, with the scenery taken out: **11**.
 *
 * | | calls |
 * |---|--:|
 * | the ground beside the road, lit — a landform since #458 (was one flat quad) | 1 |
 * | the hills on the horizon (#458) | 1 |
 * | the sky's gradient (#425) | 1 |
 * | the road, however many marks and edge lines it carries (#242) | 1 |
 * | every rider's bicycle, instanced (#349, #368) | 1 |
 * | every rider's upper body, rolled against it about the hips (#546) | 1 |
 * | every rider's crankset, which turns on its own axis (#349, #368) | 1 |
 * | every rider's four leg segments, as one instanced mesh (#349, #368) | 1 |
 * | every rider's contact shadow, as one instanced transparent mesh (#426) | 1 |
 * | the start gate's legs, beam and barriers, instanced — the frame is at the start line (#966) | 1 |
 * | every wordmark board in the frame, the gate's and the billboards' (#966) | 1 |
 *
 * ⚠️ **5 → 6 with #426, deliberately, and this line is where it is published.**
 * The riders floated, and the blob under the rider and the pacer is ONE draw
 * however many of them there are — the frame here carries two and pays one
 * call, and a ghost would add none because it casts none. What was weighed
 * against it: a draw call is #240's NFR-2 budget, and this is the cheapest one
 * that grounds three objects; the alternative that draws the real shape — the
 * shadow map on `quality.ts` §`RIDER_SHADOW_MAP_RUNG` — costs a shadow pass of
 * all three rider meshes plus a catcher, and §"measures what the shading
 * costs" publishes its count and its frame time rather than bounding them.
 * ⚠️ The table said **6** above a sum of 5 between #368 and #426, because its
 * heading was never moved when #368 took a call away; it is right again now.
 *
 * ⚠️ **It was 4 before #349 and 6 between #349 and #368, and it is 5 now** —
 * which is the direction nobody expects a change that gives two more objects a
 * bicycle each to move a draw-call count in. #349 drew one bicycle in three
 * calls and left the bot a cone and the ghost an octahedron at one apiece;
 * #368 instances all three riders into the same three meshes, so the two
 * solids' calls are gone and no new ones arrive. The frame this is measured on
 * carries a rider and a bot; a ghost would add **no** call at all.
 *
 * Written out as a sum rather than as a literal so that a red run says which
 * term moved: the road splitting into three meshes and the riders growing a
 * fourth mesh are very different findings and a bare `5` cannot tell them
 * apart.
 *
 * ⚠️ **6 → 7 with #458, deliberately.** The flat quad was replaced by the
 * landform — one call for one call — and the hills on the horizon are the one
 * that is new: a ring of 48 quads, unfogged, drawn first. What it buys is that
 * the corridor's ground no longer ends in sky once it runs out, and that a
 * route has a skyline at all. §"the gradient shows beside the road" publishes
 * what the landform itself costs in vertices and indices.
 *
 * ⚠️ **7 → 8 with #425, deliberately**: the sky is a dome of vertex colours
 * where it was the scene's background colour, which costs a draw call and no
 * texture. The background is still set, underneath it.
 *
 * ⚠️ **8 → 9 with #546, deliberately — the riders' term is 4, not 3.** The
 * owner ruled on 2026-09-25 that a rider's body stays more upright than the
 * bicycle through a bend, with the combined lean still true to physics, and a
 * body merged into the bicycle's vertices can only roll with it. So the upper
 * body — arms, torso, helmet — is its own instanced mesh (`bicycle.ts`
 * §`RIDER_UPPER_BODY_PARTS`), rolled about the hips: one call for all three
 * riders, and a ghost still adds none.
 *
 * ⚠️ **9 → 11 with #966, deliberately — a reviewer who remembers 9 is reading
 * the old file.** The harness frame is drawn AT the start line, and since
 * #966 the stylised world draws the start gate there too, as the realistic
 * world has since #679: the gantry's legs, beam and barriers are one instanced
 * call (its banners are not drawn — they would be a second texture), and the
 * wordmark's board on the beam is another — the one call every board in a
 * frame shares, billboards included. Both are hidden, and cost nothing, away
 * from a line and a billboard.
 *
 * ⚠️ **Unchanged by #547, and no longer the frame a stylised ride STARTS on.**
 * It is measured at level 0, the contact rung, which is still what every ride
 * draws after its first step down and what the realistic world falls back to.
 * A stylised ride starts on `quality.ts` §`RIDER_SHADOW_MAP_RUNG` since #547,
 * and that frame is this one plus {@link SHADOW_MAP_EXTRA_DRAW_CALLS}.
 */
const SCENE_DRAW_CALLS = 1 + 1 + 1 + 1 + 4 + 1 + 1 + 1;

/**
 * What the shadow map rung draws beyond the contact rung — #426, and since
 * #547 the difference between a stylised ride's first frame and
 * {@link SCENE_DRAW_CALLS}:
 *
 * | | calls |
 * |---|--:|
 * | the contact shadows, which the map rung does not draw | −1 |
 * | the shadow catcher under the riders | +1 |
 * | the shadow pass: each of the four rider meshes into the map | +4 |
 *
 * Written as a sum for {@link SCENE_DRAW_CALLS}' reason. The riders' term is
 * that constant's riders' term: a fifth rider mesh costs a call twice.
 */
const SHADOW_MAP_EXTRA_DRAW_CALLS = -1 + 1 + 4;

/**
 * #966: the least share of a board's strip (31 × 5 pixels) that must read as
 * the wordmark's lettering (`game-harness.ts` §`letteringIn`) for the wordmark
 * to have been drawn there — **6 %**, nine pixels — and, with the boards off,
 * the most the same strip may hold: **2 %**, three (the control: what is
 * behind a board has none of it). Measured on a Mac on 2026-10-01: stylised,
 * the gate 40 % and the billboard 31 %; realistic, 26 % and 13 %; every
 * control 0.
 */
const WORDMARK_LETTERING_FLOOR = 0.06;
const WORDMARK_LETTERING_CONTROL_CEILING = 0.02;

/** The wordmark read on the gate and a billboard, against its control — either world. */
function expectWordmarkRead(logos: LogoMeasurement): void {
  // Non-vacuity: a gate's board and a billboard's were drawn.
  expect(logos.gateBoards).toBeGreaterThanOrEqual(1);
  expect(logos.billboardBoards).toBeGreaterThanOrEqual(1);
  // #978: the finish gate's board — the only board its frame can hold, the
  // start being out of reach, so 1 is the finish's and 0 is #966's start only.
  expect(logos.finishBoards).toBe(1);
  expect(logos.gateLettering / logos.stripPixels).toBeGreaterThan(WORDMARK_LETTERING_FLOOR);
  expect(logos.billboardLettering / logos.stripPixels).toBeGreaterThan(WORDMARK_LETTERING_FLOOR);
  expect(logos.finishLettering / logos.stripPixels).toBeGreaterThan(WORDMARK_LETTERING_FLOOR);
  // The control: the same strips with the boards off.
  expect(logos.gateLetteringOff / logos.stripPixels).toBeLessThanOrEqual(
    WORDMARK_LETTERING_CONTROL_CEILING,
  );
  expect(logos.billboardLetteringOff / logos.stripPixels).toBeLessThanOrEqual(
    WORDMARK_LETTERING_CONTROL_CEILING,
  );
  expect(logos.finishLetteringOff / logos.stripPixels).toBeLessThanOrEqual(
    WORDMARK_LETTERING_CONTROL_CEILING,
  );
  // One draw call for every board in a frame.
  expect(logos.calls).toBe(1);
  // #976: …measured on a frame that holds two, the start's and the finish's
  // of a 300 m point-to-point route — until then only jsdom's instance count
  // said the second board cost no call.
  expect(logos.bothGatesBoards).toBe(2);
  expect(logos.bothGatesCalls).toBe(1);
}

/**
 * #966's review: how much better a board's reading must correlate with the
 * wordmark the right way up than with it mirrored or upside down
 * (`game-harness.ts` §`orientationOn`) — **0.15**. A count of dark pixels
 * reads the same share however the texture is turned, so this is what makes
 * "drawn the right way up" a claim that can fail. Measured on a Mac on
 * 2026-10-01, upright / mirrored / upside down: stylised, the gate 0.74 /
 * 0.18 / 0.45 and the billboard 0.68 / 0.16 / 0.46; realistic, 0.73 / 0.20 /
 * 0.48 and 0.66 / 0.16 / 0.42 — the least gap 0.22. The controls, the gate's
 * texture drawn turned, read the turned picture best by 0.27 or more.
 */
const WORDMARK_ORIENTATION_MARGIN = 0.15;

const orientationText = (name: string, reading: OrientationAgreement): string =>
  `${name} upright ${reading.upright.toFixed(3)}, mirrored ${reading.mirrored.toFixed(3)}, ` +
  `upside down ${reading.upsideDown.toFixed(3)} over ${String(reading.samples)}`;

/** The wordmark reads the right way up on both boards, and the controls turned read turned. */
function expectWordmarkUpright(logos: LogoMeasurement): void {
  console.log(
    `#966 orientation: ${orientationText('gate', logos.gateOrientation)}; ` +
      `${orientationText('billboard', logos.billboardOrientation)}; ` +
      `${orientationText('finish', logos.finishOrientation)}; ` +
      `${orientationText('gate drawn mirrored', logos.gateOrientationMirrored)}; ` +
      `${orientationText('gate drawn upside down', logos.gateOrientationUpsideDown)}`,
  );
  for (const reading of [
    logos.gateOrientation,
    logos.billboardOrientation,
    logos.finishOrientation,
  ]) {
    // Non-vacuity: most of the grid was on the screen.
    expect(reading.samples).toBeGreaterThan(200);
    expect(reading.upright - reading.mirrored).toBeGreaterThanOrEqual(WORDMARK_ORIENTATION_MARGIN);
    expect(reading.upright - reading.upsideDown).toBeGreaterThanOrEqual(
      WORDMARK_ORIENTATION_MARGIN,
    );
  }
  // The controls: the texture turned, the reading agrees with the turned picture.
  const mirrored = logos.gateOrientationMirrored;
  expect(mirrored.mirrored - mirrored.upright).toBeGreaterThanOrEqual(WORDMARK_ORIENTATION_MARGIN);
  const upsideDown = logos.gateOrientationUpsideDown;
  expect(upsideDown.upsideDown - upsideDown.upright).toBeGreaterThanOrEqual(
    WORDMARK_ORIENTATION_MARGIN,
  );
}

/**
 * The most meshes the scenery belt may ever hold: **24**.
 *
 * | kind | shapes |
 * |---|--:|
 * | `tree-broadleaf`, `tree-conifer`, `shrub`, `rock` | 2 each |
 * | `building` | 3 |
 * | `post`, which ADR 0022 D-3 leaves procedural | 1 |
 * | `barn`, `church`, `shop-row`, `shed` — #460, #500, built from numbers | 2 each |
 * | `wall`, `hedge`, `fence`, `signpost` — #460, built from numbers | 1 each |
 *
 * ⚠️ **20 → 24 with #500, deliberately.** Each of the four buildings the
 * stylised world draws from numbers has two proportions now
 * (`buildings.ts` §`BUILDING_VARIANTS`), and a shape is a mesh. A mesh with no
 * instance this frame is not drawn, and the rungs below the top draw one
 * shape a kind (`QualitySettings.sceneryVariants`), so a village costs at most
 * four more calls at the top rung and none below it. What that costs on a
 * phone is the device run #500's last criterion asks for.
 *
 * ⚠️ **12 → 20 with #460, deliberately, and this is the line that says so.**
 * Four kinds of building and four of roadside structure, each one shape and
 * so one mesh and at most one draw call — a village and its walled fields for
 * eight calls however many houses and walls it has. No model was added: every
 * one of the eight is built in `three-renderer.ts` §`STRUCTURE_STYLE` from
 * numbers, so ADR 0022's one-author pack and `MAXIMUM_SCENERY_VARIANTS` are
 * untouched. What the calls cost on a phone is validation 0002 Part X, and a
 * frame of a village is timed in §"a village and its fields".
 *
 * ⚠️ **A ceiling rather than the count, and #367's sixth criterion asks for
 * exactly that**: *"a budget that says how many variants may exist at all, so
 * this cannot be grown later without meeting the same gate."* The gate is this
 * file — a thirteenth mesh is a red run here, and going green again means
 * re-measuring what the draw calls cost and publishing the number in
 * `docs/validation/0002-android-shell-and-game.md` Part M the way Part H
 * publishes the geometry cost.
 *
 * ⚠️ **It was 6 before #367**, one mesh a kind, which is what #244 spent.
 */
const SCATTER_MESH_CEILING = 4 * 2 + 3 + 1 + 4 * 2 + 4;

/** #3287's measurement of one load of the models — `game-harness.ts` §`foldProbe`. */
interface StylisedFoldMeasurement {
  readonly settings: Readonly<
    Record<'rural' | 'suburban' | 'commercial', { readonly pixels: number; readonly green: number }>
  >;
  readonly tint: {
    readonly lighter: readonly number[];
    readonly darker: readonly number[];
    readonly ratio: number;
  };
  readonly batchedTint: StylisedFoldMeasurement['tint'];
  readonly triangles: number;
  readonly calls: number;
  readonly drawnAs: readonly { readonly shape: string; readonly model: string }[];
}

/**
 * What the stone base under a village house adds to its file — #4810, #4949: five
 * faces, and the steps to its door: twelve treads, twelve risers, two faces a side
 * (`stylised-folds.test.ts` §`BASE_TRIANGLES`).
 */
const STYLISED_BASE_TRIANGLES: Readonly<Record<string, number>> = {
  'building-type-h': 66,
  'building-type-i': 66,
  'building-type-k': 66,
};

/** A committed stylised model's triangles, read off its bytes, and its base's — #3287. */
function stylisedModelTriangles(name: string): number {
  const { json } = readGlb(
    fileURLToPath(new URL(`../src/game/models/${name}.glb`, import.meta.url)),
  );
  let triangles = STYLISED_BASE_TRIANGLES[name] ?? 0;
  for (const mesh of json.meshes ?? []) {
    for (const primitive of mesh.primitives) {
      const accessor = primitive.indices ?? primitive.attributes['POSITION'];
      triangles += (accessor === undefined ? 0 : (json.accessors?.[accessor]?.count ?? 0)) / 3;
    }
  }
  return triangles;
}

/**
 * One load of the harness page, and every request it made on the way.
 *
 * The request list is collected from before `goto` rather than after, because
 * a request made during the load is one that is over by the time a
 * `page.evaluate` could look.
 */
interface HarnessRun {
  readonly result: GameHarnessResult;
  readonly requested: readonly string[];
  /**
   * Every shader three could not compile or link on the load — #501. A GLSL
   * error is not an exception: three logs it, the mesh draws nothing, and
   * every other assertion here can stay green over a bridge that vanished.
   */
  readonly shaderErrors: readonly string[];
}

/**
 * The project's own device, as the options a context takes.
 *
 * ⚠️ A worker-scoped fixture cannot use the `page` fixture, so it opens its own
 * context — and a context opened with no options is NOT the one every other
 * case in this gate runs in. Spreading the same device the project names in
 * `playwright.config.ts` is what keeps the shared load's page the same page.
 */
const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Desktop Chrome'];
const DESKTOP_CHROME = { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch };

/**
 * ⚠️ **The harness is loaded ONCE per query per worker, and every case reads
 * that one run — #456.** Until then every case in this file reloaded the page,
 * which is about nine seconds on a runner with no GPU: 43 cases were 6 to 7.3
 * minutes of the required job's wall clock and the whole of its critical path.
 *
 * It is safe for a reason that is a property of the harness rather than of
 * this file: `game-harness.ts` does ALL of its work in one `run()` and
 * publishes one object at the end of it, so the cases never drove the page —
 * each loaded it, waited for that object and asserted on a different field of
 * the serialised copy `page.evaluate` handed back, which nothing writes to.
 * What the cases share is that copy; every assertion on it is unchanged, and so
 * is every case's name, so a red run still names the claim that broke.
 *
 * ⚠️ **A red case costs a reload, and that was measured rather than assumed.**
 * Playwright replaces a worker after any failing case, and this memo lives in
 * the worker, so the case after a failure loads the page afresh: with the road
 * taken out of the scene nine cases went red and the file took 49 s rather
 * than 13. A green run pays four loads — the plain page, `?shadow-map`,
 * since ADR 0026 `?realistic`, which #607 pays for in a hook of its own
 * (§`paysForTheRealisticLoad`), and since #644 `?realistic&trees`, which the
 * same hook pays for (and since #1947 a fifth, `?realistic&town`, paid the
 * same way) — and nothing here retries a load that failed,
 * which is the flake-hiding `playwright.config.ts` refuses.
 */
const test = base.extend<object, { harnessRun: (query?: string) => Promise<HarnessRun> }>({
  harnessRun: [
    async ({ browser }, use, workerInfo) => {
      const runs = new Map<string, Promise<HarnessRun>>();
      const ledger = loadLedger(workerInfo.project.outputDir);
      const load = async (query: string): Promise<HarnessRun> => {
        ledger.begin(query);
        const context = await browser.newContext(DESKTOP_CHROME);
        try {
          const page = await context.newPage();
          const requested: string[] = [];
          page.on('request', (request) => requested.push(request.url()));
          const shaderErrors: string[] = [];
          page.on('console', (message) => {
            // #644: each phase as it ends, so a load its budget kills still
            // says in the CI log how far it got.
            if (message.text().startsWith('harness phase: ')) {
              console.log(`game.html${query} ${message.text()}`);
            }
            if (message.type() === 'error' && message.text().includes('THREE.WebGLProgram')) {
              shaderErrors.push(message.text().slice(0, 400));
            }
          });
          const loadStarted = Date.now();
          await page.goto(`${HARNESS_ORIGIN}/game.html${query}`);
          // The harness publishes at the end of `run()` and nowhere else, so
          // waiting on the property existing is waiting on the run having
          // finished — not on a timer. ⚠️ Since #341 that run is
          // **asynchronous**: it awaits the scenery models before it creates
          // anything, exactly as `main.tsx` does.
          await page.waitForFunction(() => window.__oylGameHarness !== undefined);
          const result = await page.evaluate(() => window.__oylGameHarness as GameHarnessResult);
          // #644: the phases are printed as they end (above); this is the total.
          console.log(
            `game.html${query}: loaded in ${String(Math.round((Date.now() - loadStarted) / 1000))} s`,
          );
          ledger.end(query);
          return { result, requested, shaderErrors };
        } catch (error) {
          ledger.fail(query, error);
          throw error;
        } finally {
          await context.close();
        }
      };
      await use((query = '') => {
        let run = runs.get(query);
        if (run === undefined) {
          run = load(query);
          runs.set(query, run);
        }
        return run;
      });
    },
    { scope: 'worker' },
  ],
});

/**
 * What one load of a query has come to in THIS run, across every worker — #651.
 *
 * ⚠️ **The memo above lives in a worker, and a worker does not outlive a
 * failure**, so without this a load that HUNG was paid for again by the next
 * case to ask: Playwright replaces the worker after a timeout, the new worker
 * has no memo, and it loads the page afresh under the next case's budget — and
 * so on down every case that reads that query. For `?realistic` that was
 * bounded by #607's hook to one budget a describe; for the plain page, which
 * about forty-five cases in sixteen describes read inside their own 60 s, it
 * was not bounded at all: forty-five minutes, in a job that stops at twenty.
 *
 * So each load is written down where every worker can read it — the run's
 * output directory, which Playwright empties when a run starts — and a load
 * that an EARLIER worker began and never finished is not begun again. The case
 * that asks fails at once, naming the case and describe that paid for it. What
 * is refused is a second attempt at the same hung load, which is a retry by
 * another name; a load that finished is loaded again as before, which is
 * #456's accepted cost of a red ASSERTION and is unchanged.
 *
 * A load another LIVE worker is still making is not a hang, and is not refused.
 * Today that cannot happen — only the `game` project runs this file (the
 * `chromium` project `testIgnore`s it, `playwright.config.ts` §`projects`), and
 * that project is one group in one worker — but a second worker reading a
 * query would be, and refusing it would be a false failure. ⚠️ Since #866 it CAN
 * happen: the `nightly` project runs this file's `@nightly` describes, and a
 * bare `playwright test` runs it beside `game`, both reading the plain page's
 * load. `test:browser` and `test:browser:nightly` never run the two together. Only a worker that
 * is gone — whose process no longer exists — left its load unfinished for good.
 *
 * ⚠️ **An entry is written to a temporary file and renamed over the old one**,
 * because `rename` within a directory is atomic and `writeFileSync` is not: a
 * worker killed mid-write — which is exactly when this ledger matters — would
 * otherwise leave a truncated entry, and the next hook would throw a
 * `SyntaxError` from `JSON.parse` instead of the message naming the describe.
 */
interface LoadLedger {
  begin(query: string): void;
  end(query: string): void;
  fail(query: string, error: unknown): void;
}

type LoadEntry =
  | { readonly state: 'loading'; readonly pid: number; readonly by: string }
  | { readonly state: 'loaded' }
  | { readonly state: 'failed'; readonly by: string; readonly reason: string };

function loadLedger(outputDir: string): LoadLedger {
  const directory = join(outputDir, 'game-harness-loads');
  mkdirSync(directory, { recursive: true });
  const entryPath = (query: string): string =>
    join(directory, `${encodeURIComponent(query === '' ? 'plain' : query)}.json`);
  const write = (query: string, entry: LoadEntry): void => {
    const temporary = `${entryPath(query)}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(entry));
    renameSync(temporary, entryPath(query));
  };
  const read = (query: string): LoadEntry | undefined =>
    existsSync(entryPath(query))
      ? (JSON.parse(readFileSync(entryPath(query), 'utf8')) as LoadEntry)
      : undefined;
  const asking = (): string => base.info().titlePath.slice(1).join(' › ');
  return {
    begin(query) {
      const earlier = read(query);
      const page = `game.html${query}`;
      if (earlier?.state === 'failed') {
        throw new Error(
          `${page} already failed to load in this run, for “${earlier.by}”: ${earlier.reason} ` +
            '— not loading it again (#651); that failure is the one to read.',
        );
      }
      if (earlier?.state === 'loading' && !processIsAlive(earlier.pid)) {
        throw new Error(
          `${page} was being loaded for “${earlier.by}” by a worker that did not survive it, ` +
            'so that load hung or crashed — not loading it again (#651); that failure, ' +
            'which names its describe, is the one to read.',
        );
      }
      write(query, { state: 'loading', pid: process.pid, by: asking() });
    },
    end(query) {
      write(query, { state: 'loaded' });
    },
    fail(query, error) {
      const reason = error instanceof Error ? error.message.split('\n')[0] : String(error);
      write(query, { state: 'failed', by: asking(), reason: reason ?? '' });
    },
  };
}

/** Whether a process exists — signal 0 checks without sending anything. */
function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it exists and belongs to somebody else, which is still alive.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The shared run's result, which is all but one case in this file reads. */
async function harness(
  run: (query?: string) => Promise<HarnessRun>,
  query = '',
): Promise<GameHarnessResult> {
  return (await run(query)).result;
}

/**
 * What the `?realistic` load may take — #607. Two and a half times the 60 s a
 * case gets, because that load is the slowest thing in the gate by far: about
 * 31 MiB of textures and a prefiltered sky, then #545's sweep of the hairpin.
 * On CI it took 33 s, 36 s and 48 s on green runs and over 60 s on two red
 * ones — a spread, on the same commit, that is the runner rather than the code.
 *
 * ⚠️ **#644: #617 took that load past this budget, and the answer was to move
 * the cost rather than raise the number.** Timed phase by phase on the CI
 * runner (ubuntu-latest, run 36318760634, 2026-09-27, `95b4ab8` with the
 * budget lifted so the load could finish): **182 s**, of which #617's tree
 * probes were 117.7 s — the triangle counts 25.6, the hand-over 25.5, its
 * control 25.4 and the nearest tree 41.2 — and everything else 64 s. The
 * trees are a load of their own now (`?realistic&trees`, §`TREES_QUERY`),
 * paying for it in this same hook under this same budget, and cheaper: the
 * product's three measurements share one view, and the two that only count
 * draw calls draw a sixteenth of the pixels. The harness prints every phase
 * as it ends (`game-harness.ts` §`phaseEnds`), so the next load that outgrows
 * this says which phase grew.
 *
 * ⚠️ **It is 120 s since #651, not 150, and a reviewer who remembers 150 is
 * reading the old file.** #651's issue asked for exactly this — "if the sum
 * can't fit, lower the budgets" — and §`paysForTheRealisticLoad` is the sum.
 * On the slower of the two runners CI lands on (an AMD EPYC 7763) the load
 * took 64 s, 70 s and 77 s alone (runs 36320822283, 36334163962 and
 * 36337270885 — the last with #621's seeded-tint probe added — and 77 s again
 * on 36340917231), so 120 s is 1.56 times the slowest.
 *
 * ⚠️ **It is 165 s since #682, and a reviewer who remembers 120 is reading the
 * old file.** A day later the same load took 91 s to 111 s on that runner's
 * green `main` runs (thirteen read on 2026-09-28, 36370135206 to 36405580515;
 * 111 s on 36405580515) — 93 % of 120 s, a green run 9 s from red. No one
 * phase grew: #624's tread added 1.9 s and the rest is the runner's spread
 * (texture formats 21.4 s to 24.1 s, house window 11.7 s to 13.1 s). 165 s is
 * 1.49 times the slowest, and §`paysForTheRealisticLoad` is the sum it fits in.
 *
 * ⚠️ **It is 275 s since #1574, and a reviewer who remembers 165 is reading the
 * old file.** The load grew phase by phase rather than by spread: #1523's
 * surface bounds (6.3 s to 6.8 s on the EPYC 7763), #1535's pavement (1.6 s to
 * 2.6 s), #1551 (1.2 s), #1549's mapped town (10.7 s to 10.9 s) and #1581's
 * windows (1.1 s), about 22 s in all, and no older phase moved by more than a
 * second. Read off each run's phase lines, from Playwright's "Running" line to
 * the last phase printed, on the 7763 — still the slowest model `ubuntu-latest`
 * lands on:
 *
 *     156.4 s, 154.9 s   whole, green: 39394282796 and 39570460751 (Oct 20, 21)
 *     168.1 s, 167.2 s   whole, red at 165: 39749180935 (`main`) and
 *                        39769985219 (#1573)
 *     165.8 s            #1581's 39851593370, killed with every
 *                        `realisticProbe` phase done and the #545 near field
 *                        (`game-harness.ts` §`run`, 16.4 s to 18.1 s on that
 *                        CPU) still to draw: **about 182 s whole**
 *
 * and 103 s to 127 s whole on the four other models read the same day (Intel
 * Xeon 6973P-C, Xeon Platinum 8573C, AMD EPYC 9V74 and 9V45). 275 s is 1.51
 * times 182, the margin every budget in this file keeps; the nightly's
 * worst case beside it is §`paysForTheRealisticLoad`'s.
 *
 * ⚠️ **#1947: by October 30 the load was at this budget again, and the answer
 * was #644's — move the cost, not the number.** On the 7763 it was killed at
 * 275 s three times in one run (41132248051, attempts 1 to 3), and its first
 * attempt had drawn every `realisticProbe` phase and #545's near field by
 * 266 s, with #1835's street (25.7 s of a whole 232 s on an EPYC 9V74, the
 * fourth attempt) still to draw: about 300 s whole. What grew was the mapped
 * town: #1549's town 10.7 s to 23.7 s, and #1581, #1659, #1662, #1658, #1679,
 * #1661, #1663, #1586, #1550 and #1665 after it, 78.1 s in all, then #1835's
 * street. Those and the near field are `?realistic&town` now
 * (§`TOWN_LOAD_BUDGET_MS`, `game-harness.ts` §`realisticTownRun`), and this
 * load took 169 s on the 7763 after it (41158480746), 61 % of this budget.
 *
 * ⚠️ **#4736: by December 24 the load had read 254 s on the 7763** (run
 * 51501798544, 92 % of this budget), and #4723's fades had since added about
 * 7 s there. The answer was #644's and #1947's again, and the budget did not
 * move. Three things, each stated where it is done: the two published frame
 * means are taken over fifteen frames, not sixty (`game-harness.ts`
 * §`REALISTIC_TIMING_FRAMES`); the frames a probe draws only to settle a
 * view, or to count what it placed, are drawn at a sixteenth of the pixels
 * (§`drawnUnread`: the scenery cyclists, the budget phase's settles, the
 * seeded tints, the ground blobs); and #4709's street arriving is
 * `?realistic&town`'s. On the 7763 the load then read **180 s and 184 s**
 * (runs 51525032978 and 51528033979): the budget phase 36.4 s to 10.9 s, the
 * cyclists 20.8 s to 6.6 s, the tints 7.5 s to 2.1 s, the ground blobs
 * 11.4 s to 6.7 s, and no phase left alone moved by more than a second.
 * 275 s is 1.53 and 1.49 times those, the second a second outside the
 * margin, so thirty more frames nobody reads were drawn small after them:
 * the ground blobs' clip and their counted calls, the near snow's settles,
 * the rider fade's counted calls and the budget phase's two counted frames.
 * Every figure the page reports but its timings was the same before and
 * after each of these, leaf for leaf, on the pinned Chromium. ⚠️ No run drew
 * the 7763 with those thirty frames small: about 181 s there is an estimate.
 *
 * ⚠️ **And #2663's probe went, the largest phase left** (23.2 s and 23.9 s
 * on the 7763 in the runs above; `game-harness.ts` §`streetArrivalProbe`
 * says what it drew and why no ride does that since #4362). Its case reads
 * the first frames of two views `?realistic&town` already builds, and five
 * faults that turned the old case red were each seen to turn that case or
 * #547's required one red (#4736's pull request lists them). By the
 * arithmetic that left this load near 157 s on the 7763, 1.75 times
 * under this budget, and the first nightly run to draw one after it read
 * **157 s** (51625732189, #4791). The fifteen that had by 2026-12-25 read 154 s
 * to 178 s, 171 s at most in a green run: 65 % of this budget at the slowest.
 * It is growing again; `docs/agents/ci.md` has the phase.
 */
const REALISTIC_LOAD_BUDGET_MS = 275_000;

/**
 * How far any band of a smoothed realistic frame may sit from the unsmoothed
 * one's level — #4638: **1** of 255. Measured in the pinned Chromium on a Mac:
 * 0.18 under `fxaa`, 0.07 under `msaa`.
 */
const SMOOTHED_BAND_LEVELS = 1;

/**
 * `?realistic&trees` — 79 s to 80 s alone on the last three of #651's runs, so
 * 120 s was 1.5 times. ⚠️ **160 s since #682**: on 36405580515 it took 105 s,
 * 88 % of 120. #720 added a phase to it (`trees: unmerged control`, 11.7 s to
 * 16.1 s), and that run was slower than the one before it in every phase: the
 * load had been 82 s to 83 s on that runner before #720 and 86 s on the first
 * run after (36396660625). 160 s is 1.52 times 105.
 *
 * ⚠️ **#1283 added a phase** (`trees: scanned — #1283`: the world loaded again
 * with the scanned broadleaves, and the wooded frame counted on it). As first
 * written it counted TWO views, the hard swap as well, and its own pull
 * request's nightly ran that twice: 15.5 s of an **80 s** load on an AMD EPYC
 * 9V45 (38256459141), and 25.5 s of a **128 s** load on an Intel Xeon
 * Platinum 8573C (38259197999) — 80 % of this budget, 1.25 times, where every
 * figure above keeps 1.5. So the hard-swap view was dropped (the 60 000 it
 * held is #617's and is held off the committed files by
 * `realistic-budget.test.ts`), which halves the phase: **12.8 s of a 116 s
 * load** on an AMD EPYC 9V74 (38262357819), 73 % of this budget.
 *
 * And on the EPYC 7763, the slowest, where `main` takes 111 s (38238932099,
 * 38130451210, 37764575451): **126 s, the phase 14.3 s of it** (38266140979),
 * 79 % of this budget and 1.27 times — under the 1.5 every figure above
 * keeps, and not raised here. The `?realistic` load beside it was 149 s of its
 * 165 s on that run, where `main` is 146 s to 148 s: six broadleaf shapes for
 * two cost it a second or two, and it was at 90 % of its budget before them.
 *
 * ⚠️ **Every figure of #1283's above was measured with three seeds a species,
 * six shapes.** #1289's review took one of each out again, for the draw
 * calls, so a load reads eight fewer files than those runs did; neither
 * budget was raised, and re-measuring both on the 7763 is #1293's.
 *
 * ⚠️ **#1293 took that phase out again**, with the scanned broadleaves it
 * loaded (the owner's ruling of 2026-11-26): this load is the world and the
 * unmerged control, as it was before #1283. **Not re-measured here, and the
 * budget is not lowered on arithmetic**: what the load takes without the
 * phase is for #1293's item 3 to read off nightly runs on `main`.
 */
const TREES_LOAD_BUDGET_MS = 160_000;

/**
 * The mapped town's and the near field's own load — #1947. @see TOWN_LOAD_BUDGET_MS
 */
const TOWN_QUERY = '?realistic&town';
/**
 * What `?realistic&town` may take — #1947, which made it a load of its own
 * for #644's reason (§`REALISTIC_LOAD_BUDGET_MS`). On the AMD EPYC 7763 its
 * phases were about 128 s inside the `?realistic` load (run 41132248051:
 * #1549 to #1665's town 78.1 s, #545's near field 16.9 s, and #1835's street,
 * which that load never reached, 25.7 s on an EPYC 9V74 in 41132248051's
 * fourth attempt and so about 33 s on the 7763).
 *
 * ⚠️ **Alone it took 151 s there, not 128** (run 41158480746, #1947's first
 * nightly): every later phase within a second of what it took inside
 * `?realistic`, but #1549's, the first frame this view draws, 37.4 s where it
 * was 23.7 s, because a new page compiles and uploads what `realisticProbe`'s
 * earlier phases had. 225 s is 1.49 times 151, the margin every budget in
 * this file keeps.
 *
 * ⚠️ **#4736 gave it #4709's street arriving** (`game-harness.ts`
 * §`streetArrivalProbe`: two views of its own, 23.3 s on the 7763), which
 * `?realistic` had no room left for. This load had read 108 s there (run
 * 51501798544) and read 126 s and 131 s with it (runs 51525032978 and
 * 51528033979): 225 s is 1.72 times the slower. #2663's case reads the same
 * two views' first frames since, sixteen frames more of 320 by 180 and no
 * view more.
 */
const TOWN_LOAD_BUDGET_MS = 225_000;

/**
 * #679: the least lettering contrast a banner strip must read (a variance of
 * relative luminance over the strip's mean) — **0.05** — the most — **2** —
 * and the ceiling on what a gantry and its barriers may add near a line:
 * `realistic-budget.ts` §`REALISTIC_GANTRY_TRIANGLES`, which was #679's
 * **1 000** until #1274 drew the barriers as Poly Haven's in the same two
 * calls, and is 4 400 since.
 */
const GANTRY_LETTERING_FLOOR = 0.05;
const GANTRY_LETTERING_CEILING = 2;
const GANTRY_TRIANGLE_CEILING = REALISTIC_GANTRY_TRIANGLES;

/**
 * #5002: how far either side of a distant picture may read from the same side
 * of the tree's own full mesh in the same light, as a share, averaged over four
 * turns of the tree: **0.25**. And (#630) how many of a tree's pixels must move
 * between two ride times: **20**.
 */
const PICTURE_LIGHT_BAND = 0.25;
/** The far tree's pixels over the turns, at the probe's quarter-size view: at least **250**. */
const IMPOSTOR_MINIMUM_PIXELS = 250;
const SWAY_MINIMUM_PIXELS = 20;

/**
 * #627's figures for the ground's contrast (`game-harness.ts`
 * §`GroundBlendMeasurement`, a variance of relative luminance over a
 * square's mean): the least a bank of rock must differ from level grass
 * beside it, the most it may, and how much rock must have been drawn at all.
 */
const BLEND_MARGIN = 0.01;
const BLEND_CEILING = 1;
const BLEND_MINIMUM_ROCK_PIXELS = 200;
/**
 * How many times the grass's highest contrast the bank must read — **4** — and
 * how far the control may stray outside the grass's range, as a factor —
 * **1.5**. On a Mac on 2026-12-27, the bank being the median of all its
 * squares since #4976, it read 0.058 against grass of 0.0022 to 0.0098, and
 * 0.013 with the rock off: 1.29 times the grass's highest, which is the raking
 * light on grass the level squares do not have.
 */
const BLEND_FACTOR = 4;
const BLEND_LIGHT_FACTOR = 1.5;
/**
 * How much of the bank's rock the crag must be seen to have changed — #1274:
 * **half** its pixels. The figure measured is in the test's own line; half is
 * a floor under it, because a pixel where the two photographs read within a
 * rounding of each other counts as unchanged.
 */
const CRAG_ROCK_SHARE = 0.5;

/**
 * #629: how much larger the grazing water's Fresnel term, read back, must be
 * than the near water's — **0.2** — and the most either may read: **1.05**, a
 * whole reflection and the read-back's own spread.
 */
const WATER_FRESNEL_MARGIN = 0.2;
const WATER_FRESNEL_CEILING = 1.05;

/**
 * #628: how much lighter a wheel track must read than its lane's middle, as a
 * share of relative luminance after the light and AgX — **0.01** — and the
 * most it may: **0.08**. `road-wear.ts` §`WHEEL_TRACK_LIGHTEN` asks for 0.04
 * of the diffuse colour, the wear's clamp; AgX and the track's flatter relief
 * bring that to 1.69 % read back (a Mac, 2026-09-29, #879; 2.47 % at #628's
 * first 0.05), and the same two strips read −0.09 % with the wear off — the
 * control holds that under the floor.
 */
const WHEEL_TRACK_FLOOR = 0.01;
const WHEEL_TRACK_CEILING = 0.08;

/**
 * Pays for the `?realistic` load in a `beforeAll` with its own budget — #607.
 *
 * ⚠️ **It is the fail-fast as much as the budget, and the fail-fast is the
 * half that saves the job.** Until #607 the load ran inside the first case that
 * asked for it, under that case's 60 s. When it ran long that case went red,
 * Playwright replaced the worker, the memo above went with the worker, and the
 * NEXT realistic case loaded the page again under its own 60 s — and so on down
 * every case in the describe, about a minute each, until the job hit
 * `timeout-minutes: 20` and was cancelled (run 36275996016, `main`).
 *
 * A `beforeAll` that fails does not do that: Playwright marks the rest of its
 * describe "did not run" rather than trying each. Measured on Playwright 1.63.0
 * with a load longer than the case timeout: without the hook, four cases red at
 * a timeout each; with it and a budget shorter than the load, one failure and
 * three "did not run"; with a budget longer than the load, all four green. A
 * case that fails an ASSERTION still costs one reload — in the new worker's copy
 * of this hook, under this budget rather than a case's — which is #456's
 * accepted cost, no worse.
 *
 * Every case still asks `harnessRun('?realistic')` for its result; this only
 * decides when the load is paid for and what it may take. No retry: the load
 * runs once per worker, exactly as before, and `playwright.config.ts` refuses
 * retries on purpose.
 *
 * ⚠️ **This paragraph said "loads that never finish cost at most three budgets
 * — seven and a half minutes, inside the job's twenty", and it was false
 * (#651).** It counted the budgets and not the job: the rest of the job took
 * 16m42s by then, so three hung budgets on top came to about 21.8 minutes and
 * the runner would have cancelled the job — reporting nothing — before the
 * third one said which describe it was. And it left out the plain page, whose
 * load no hook paid for: a hung one cost 60 s a case, down forty-five cases.
 *
 * ⚠️ **The figures below are #682's, and a reviewer who remembers 355 s of
 * budgets, 179 s of the rest of the gate and 42 s inside `timeout-minutes: 20`
 * is reading the old file** — by 2026-09-28 green loads sat at up to 93 % of
 * their budgets, and a green gate took 547 s of its 580 (36405580515). #682
 * raised the job's stop to 25 minutes and spent part of it here.
 *
 * What a hang costs now, and why it fits. The ledger (§`loadLedger`) makes a
 * hung load cost ONE budget per query per run, whichever describe paid it,
 * and every other describe that reads that query fails at once in its own hook
 * (§`paysForTheLoad`). The game spec is a Playwright project of its own,
 * listed LAST (`playwright.config.ts` §`projects`), so its four loads run one
 * after another in one worker once the rest of the gate is done. On the slower
 * of the two runners CI lands on (a job over 1 000 s; #651 read it as an AMD
 * EPYC 7763) the rest of the gate — from Playwright's start to the game
 * spec's first load — took up to 245 s (runs 36395959573 and 36405580515; it
 * grows as specs are added). If every one of the four loads hung:
 *
 *     60 + 70 + 165 + 160    the four budgets: plain, `?shadow-map`,
 *                            `?realistic`, `?realistic&trees`
 *   = 455 s
 *   +  30 s                  21 describes failing, each replacing the worker,
 *                            and the two servers starting (measured below)
 *   + 245 s                  the rest of the gate, first
 *   +  84 s                  `realistic.browser.spec.ts`' instruments case,
 *                            if its page hangs too: it waits its own 150 s
 *                            for a load that took at most 66 s green
 *   = 814 s                  inside the gate's own 840 (`GATE_BUDGET_MS`)
 *
 * ⚠️ **The 84 s assumes that case's FIRST load hangs.** If the first is green
 * and its control load hangs instead, the case takes about 180 s where green
 * took 66 s — 114 s — and the sum is 844 s, 4 s past 840. The linear sum
 * over-counts: that spec runs on the `chromium` project in one of the two
 * workers, and while it waits the other worker finishes the remaining specs
 * and takes this group (`playwright.config.ts` §`projects`: nothing waits for
 * `chromium` to finish), so the wait overlaps the rest of the gate and these
 * loads rather than adding to them in a line. That is reasoned, not measured;
 * if the overlap were ever under 4 s, the gate would stop itself at 840 s with
 * the last describe here interrupted — inside the job, naming what ran.
 *
 * ⚠️ **What follows is history since #1128, and a reviewer who reads the
 * required gate's margin here is reading the old file (#1280, from #1279's
 * review).** The job's stop is 30 minutes, not 25; the required gate's step
 * is bounded by `GATE_STEP_MS` and its own `timeout-minutes`, and
 * `nightly-split.test.ts` DOES re-check both margins against the measurements
 * in `docs/agents/ci.md` §4c; and no coverage step follows the gate. It is
 * kept because `GATE_BUDGET_MS` still bounds the NIGHTLY run this way. As
 * written for #682:
 *
 * and the gate cannot outlive the job: on that runner the step starts as late
 * as 592 s in (run 36395959573) and builds for 9 s before Playwright starts,
 * so 840 s ends it by 1 441 s — 59 s inside `timeout-minutes: 25`'s 1 500,
 * with only the coverage publish and upload (2–3 s) after it. ⚠️ **Nothing
 * re-checks either margin** — the 26 s between 814 and 840, or the 59 s
 * between 1 441 and 1 500. A spec added to the gate eats the first and a step
 * added before the gate eats the second, and neither says so until a hang
 * meets it. Each budget is at least 1.49 times what its load took alone there
 * (§`PLAIN_LOAD_BUDGET_MS` and §`REALISTIC_LOAD_BUDGET_MS` give the margins).
 *
 * Measured with every load made to hang and every budget cut to a tenth —
 * 36.5 s of budgets — locally, `--project game`, on #651's branch:
 * 45 s in all. Four `beforeAll` timeouts, each under the describe that paid
 * for that load; seventeen more describes failed at once by the ledger, each
 * naming the describe whose load hung; fifty cases "did not run". The 8.5 s
 * besides the budgets is the servers and the 21 worker replacements, and does
 * not shrink with the budgets; the 30 s above is it scaled by how much slower
 * that runner draws the same loads (about three and a half times). With the
 * ledger's refusal switched off, the same run took 158 s: 21 hooks each paid
 * a hung budget of their own.
 */
/*
 * ⚠️ **Since #866 the sum above is the NIGHTLY run's, not the required
 * gate's**, and a reviewer who reads it as the required job's margin is
 * reading the old arithmetic. Every describe that reads `?realistic` or
 * `?realistic&trees`, and `realistic.browser.spec.ts`, is tagged `@nightly`
 * (`nightly.ts`) and runs in `.github/workflows/nightly.yml`, one worker, not
 * in `Repository rules`. The required gate's worst case is now the plain page
 * and `?shadow-map` hanging — 60 + 70 + about 30 + the rest of the gate — well
 * inside `GATE_BUDGET_MS`; the nightly run's is 60 + 165 + 160 + that spec's
 * two 150 s waits, also inside it, which is why 840 s did not move.
 *
 * ⚠️ **Since #1574 that is 60 + 275 + 160 + 300 = 795 s**, 45 s inside 840,
 * where it was 155 s. What is left has to hold the worker replacements (#651's
 * 30 s) and the nightly cases that do not hang, so a run where every load hung
 * at once can now meet the gate's own stop with its last describe
 * interrupted — which still reports, and names what was running. A green
 * nightly is far from it: 9.5 minutes of Playwright on the 7763
 * (39570460751), about 27 s more with the load at 182 s.
 *
 * ⚠️ **Since the nightly's shards (#1698, #1701) the sum is shard 1's, and
 * since #1947 it is 275 + 225 + 160 = 660 s**: `?realistic`, `?realistic&town`
 * (§`TOWN_LOAD_BUDGET_MS`) and `?realistic&trees`, the only loads shard 1's
 * describes pay for (the plain page is required-only, and
 * `realistic.browser.spec.ts`' two waits are shard 2's). Shard 1's other
 * cases took 97 s of a green 546 s on the 7763 (41158480746), so a run where
 * all three hung is about 660 + 30 + 97 = 787 s, 53 s inside 840.
 */
function paysForTheRealisticLoad(): void {
  paysForTheLoad('?realistic', REALISTIC_LOAD_BUDGET_MS);
}

/** Pays for the `?realistic&town` load — #1947. @see paysForTheRealisticLoad */
function paysForTheTownLoad(): void {
  paysForTheLoad(TOWN_QUERY, TOWN_LOAD_BUDGET_MS);
}

/**
 * What the plain page and `?shadow-map` may take — #651.
 *
 * ⚠️ **Until #651 these two loads were paid inside the first case that asked,
 * under that case's 60 s**, which was a budget for a CASE standing in for one
 * for a LOAD. On the EPYC 7763 (run 36320822283) the plain load took 33.5 s
 * and `?shadow-map` 54.6 s — 5.4 s from its case's timeout. They are paid in
 * hooks of their own now, for #607's reason.
 *
 * ⚠️ **And each is cheaper since #651**: the two loads ran every probe, and
 * each case reads one load's copy, so each load now takes only its own cases'
 * (`game-harness.ts` §`SHADOW_MAP_LOAD`). Measured phase by phase on that
 * runner (run 36334163962), that was 12.6 s of the plain page's 34 and about
 * 16 s of `?shadow-map`'s 55. They took 22 s and 39 s after (runs
 * 36337270885 and 36340917231), so the budgets are 2.3 and 1.7 times that.
 *
 * ⚠️ **60 s and 70 s since #682, not 50 and 65.** On 2026-09-28 the slower
 * runner's green `main` runs took them to 39 s and 45 s (36405580515; thirteen
 * runs read, 36370135206 to 36405580515) — 78 % and 69 %. The plain load
 * starts while the other worker is still on the last `chromium` spec (§`projects`
 * in `playwright.config.ts`), which is some of that. 60 s and 70 s are 1.54
 * and 1.56 times the slowest.
 *
 * ⚠️ **Alone, and that is measured**: the game spec runs after everything
 * else (`playwright.config.ts` §`projects`). Run beside the rest of the gate,
 * as #651 tried, the plain load took 58 s and `?shadow-map` passed 120 s
 * (run 36326756014) — SwiftShader draws on the CPU the other worker is using.
 */
const PLAIN_LOAD_BUDGET_MS = 60_000;
/** @see PLAIN_LOAD_BUDGET_MS */
const SHADOW_MAP_LOAD_BUDGET_MS = 70_000;

/**
 * Pays for a load in a `beforeAll` under its own budget — #607, generalised by
 * #651. Every describe calls it for every load its cases read: once the load is
 * in the worker's memo every later hook reads it for nothing, and if it hung,
 * the ledger (§`loadLedger`) refuses the next worker's attempt at once — so a
 * hung load costs ONE budget, whichever describe paid it, and that describe is
 * the one its failure names.
 *
 * ⚠️ **Every describe, not the first, and that is measured (#651).** With the
 * hook in the first describe alone, a hung plain page cost its one budget and
 * then failed each of the forty-odd cases after it, in every describe, one at
 * a time — and Playwright replaces the worker after EVERY failure, which is a
 * new process and a new Chromium each. Locally, with every load hung and each
 * budget cut to a tenth, that was 47 failures and 115 s for 36.5 s of budgets.
 * A hook that the ledger refuses fails its describe once and marks the rest
 * "did not run", which replaces the worker once a describe.
 */
function paysForTheLoad(query: string, budget: number): void {
  test.beforeAll(async ({ harnessRun }) => {
    test.setTimeout(budget);
    await harnessRun(query);
  });
}

/**
 * #620's stated strength, written here a second time on purpose: the ground
 * blob's darkness at its middle, as the share of the ENCODED pixel it takes
 * away (`ground-blob.ts` §`GROUND_BLOB_DARKNESS`). A change to the constant
 * is a change to this line too, which is what makes it a decision.
 */
const GROUND_BLOB_STATED = 0.3;
/**
 * The window the darkening read back must fall in: the stated 0.3 ± 0.05.
 *
 * #621's review is why it has TWO sides: a floor alone passed a tint 1.5
 * times too strong, which looked better. Half the strength (0.15) and 1.5
 * times it (0.45) each miss this by 0.10. ⚠️ The margin is a CHOSEN
 * tolerance, not a measured pipeline effect: the probe reads a tree 7 m ahead
 * over 21 × 3 strips, where the fog gives back next to nothing and the
 * darkening read back is 0.299 against the stated 0.3. #686's review scaled
 * the shader's alpha and found ×0.75 and ×1.25 red by 0.026 and 0.023, ×1.15
 * green at 0.344 — ±0.05 is ±17 % of the strength.
 */
const GROUND_BLOB_WINDOW = [GROUND_BLOB_STATED - 0.05, GROUND_BLOB_STATED + 0.05] as const;

/**
 * How far any channel may range over the two strips the control is read from,
 * in bytes, for the ground there to count as evened — #4702. Measured on the
 * pinned Chromium on 2026-12-23: 1 evened, 16 on the product's ground.
 */
const EVENED_RANGE_MAXIMUM = 4;

/**
 * How alike the ground at the blob's reference must lie to the ground at its
 * probe: the cosine of the two normals, within 0.8° — #4722. Written here a
 * second time on purpose: the harness chooses its reference by the same bound,
 * and one loosened there, or no choice left to it, is red here.
 */
const GROUND_BLOB_SAME_LIE = 0.9999;

/**
 * What the surface detail puts into a program's key: its tone (the road's) or
 * variation (the ground's), and the shade — #4722. Each is asked for by itself
 * (#4915): as one pattern, a key that had lost one name passed on the other.
 */
const SURFACE_DETAIL_KEYS = [/\|tone|\|varied/, /\|oyl-shade/] as const;

/**
 * What the snow beside the rider may have of the grass's own grain there, and
 * must keep of it — #4728. Each is a share of the same block's figure with no
 * snow, read off the same frame, so that a machine's own texture format
 * (BC7 on CI's Linux, ASTC on a Mac) is in both halves. Set between what the
 * pinned Chromium read on 2026-12-23 for the product and for each fault:
 *
 * | figure | grass | snow | the fault, and what it read |
 * |---|---|---|---|
 * | tint | 0.0397 | 0.0024 | the grass's colour kept in the snow's grain: 0.0263 |
 * | streaks | 0.0244 | 0.0048 | the grain read with no blur: 0.0123 |
 * | unevenness | 0.0453 | 0.0136 | no grain in the snow at all: 0.0036 |
 *
 * So the ceilings stand at 0.0048 and 0.0076 and the floor at 0.0068 on that
 * machine. ⚠️ CHOSEN: nothing but these readings says where a rider would see
 * the line. The streaks' ceiling and the unevenness's floor are about half way
 * in ratio between the product and the fault. The tint's ceiling is not: it is
 * twice the product and under a fifth of the fault, which would be 0.0079 half
 * way. It was set when that fault read 0.0086, and left where it was when the
 * blur came to follow the buffer and the fault to read three times that.
 *
 * ⚠️ **The snow's figures are this page's, not a rider's.** The grain is read
 * a number of mip levels down that follows the drawing buffer's height
 * (`realistic-look.ts` §`snowGrainBlurLevels`): 3 on a buffer 800 pixels
 * tall, and 1.85 on this page's 360, where the same patch on the screen is
 * fewer pixels wide. So the streaks and the unevenness, which are counted in
 * pixels, read higher here than they did when the levels were 3 on every
 * buffer (0.0028 and 0.0088), and the two bounds were set again from the
 * readings above. They hold the three named faults and not the number of
 * levels: with `SNOW_GRAIN_BLUR_LEVELS` at 2 or at 4 this case stays green.
 */
const NEAR_SNOW_TINT_SHARE = 0.12;
const NEAR_SNOW_STREAK_SHARE = 0.31;
const NEAR_SNOW_UNEVENNESS_SHARE = 0.15;

/**
 * #621's margins, read back off the drawing buffer. The control's is the
 * issue's own: two instances of one shape drawn untinted differ by under 2 %
 * in their widest channel. The product's is set under what the pinned Chromium
 * measured on 2026-09-27 — the two trees 11.2 % apart (0.7 % untinted), the
 * two houses' walls 7.1 % (0.2 % untinted) — and twice the control's.
 */
const TINT_CONTROL_MAXIMUM = 0.02;
const TINT_PRODUCT_MINIMUM = 0.04;
/**
 * How far an instance's shift may miss what `instance-tint.ts` §`tintedLinear`
 * predicts from its own untinted reading, as a share of the shift predicted —
 * the ceiling #621's review found missing. @see shiftMissedBy
 *
 * The prediction leaves out the tone mapping, and AgX draws every shift at
 * about three quarters of its size here: on the pinned Chromium on 2026-09-27
 * the trees missed by 0.27 and 0.28 and the houses by 0.18 and 0.26, so the
 * product clears this by 0.12. A tint never applied misses by exactly 1, and
 * each of these, measured on the same build, went red here and nowhere else in
 * this case (every floor stayed green): the hue scale written in degrees where
 * the shader turns radians — the review's mutation — 0.69 at the least; the
 * brightness scale at ten times, 5.2 at the least; the decode's sign flipped,
 * 1.71; the brightness alone flipped, 1.66. The prediction is made in linear
 * light from the sRGB bytes of the untinted reading, which is not the space
 * the tint is applied in (before the light and AgX) — hence a tolerance
 * derived from the measurement rather than from the bounds.
 *
 * ⚠️ **One-sided in practice, and this gate is not what holds a tint that is
 * too STRONG** (#678). The tolerance sits around a prediction AgX draws at
 * about 0.75 of its size, so a miss is roughly `|0.75k − 1|` for a scale
 * error `k`: anything from about 0.8× to 1.87× passes, and a 1.5× brightness
 * scored better than the correct build. The shader's arithmetic is held
 * exactly, both ways, by `realistic-renderer.test.ts` §"#678", which evaluates
 * the GLSL three is handed against `tintedLinear`. This case is the
 * corroboration that a tint reaches the drawing buffer at all, and a floor on
 * how weak it may be.
 */
const TINT_SHIFT_TOLERANCE = 0.4;
/**
 * The fewest pixels a tree in #621's probe may cover and still be a tree: the
 * middle-level broadleaf 20 m ahead covered 313 and 321 on the pinned Chromium.
 */
const TINT_TREE_MINIMUM_PIXELS = 150;

/** An sRGB byte as linear light. */
function linearOfByte(byte: number): number {
  const value = byte / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** Linear light as an sRGB byte. */
function byteOfLinear(value: number): number {
  const clamped = Math.max(0, Math.min(1, value));
  return 255 * (clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055);
}

/**
 * What an instance read back untinted as `control` should read tinted by
 * `tint`, by `instance-tint.ts` §`tintedLinear` — #621's review.
 */
function tintPredicted(control: readonly number[], tint: InstanceTint): number[] {
  const [r, g, b] = control.map(linearOfByte);
  return tintedLinear([r ?? 0, g ?? 0, b ?? 0], tint).map(byteOfLinear);
}

/**
 * How far an instance's tint missed its prediction, as a share of the shift
 * predicted: `|read − predicted| / |predicted − control|` over the three
 * channels, each a vector from the instance's own untinted reading. Nought is
 * the prediction exactly; ONE is a tint never applied at all.
 */
function shiftMissedBy(
  reading: readonly number[],
  predicted: readonly number[],
  control: readonly number[],
): number {
  let miss = 0;
  let shift = 0;
  for (const channel of [0, 1, 2]) {
    const base = control[channel] ?? 0;
    const read = (reading[channel] ?? 0) - base;
    const wanted = (predicted[channel] ?? 0) - base;
    miss += (read - wanted) ** 2;
    shift += wanted ** 2;
  }
  return Math.sqrt(miss) / Math.max(1e-6, Math.sqrt(shift));
}

/**
 * The luma variance the front tyre's tread must read back between — #624, in
 * 8-bit luma squared over `game-harness.ts` §`treadProbe`'s 27 pixels.
 *
 * Measured on the pinned Chromium on 2026-09-27: **23.4** as the product draws
 * it and **4.3** with the rubber's normal map off. The variance a normal map
 * adds grows about as the square of its strength, so at half strength the
 * tread reads about 4.3 + 19.1 / 4 ≈ 9 and at twice it about 4.3 + 19.1 × 4 ≈
 * 81: the floor sits between the half and the product, the ceiling between
 * the product and the double. The mutations in #624's pull request are what
 * checked it.
 */
const TREAD_VARIANCE_FLOOR = 14;
const TREAD_VARIANCE_CEILING = 45;

/**
 * How many times the control's luma variance the product's must be — #624,
 * #715's review. The window above is the right shape for catching a tread
 * drawn at half or double strength, and the WRONG shape for anything else:
 *
 * ⚠️ **The absolute floor and ceiling are valid for this pose and this sun
 * only.** They are 8-bit luma, so they move with everything that lights the
 * square — the sun's elevation or intensity, the exposure, the tone mapping,
 * the environment map, `TREAD_PROBE_ROUND_DEGREES`. #715's reviewer moved the
 * probe round the wheel and read (product / control): 75° 33.92 / 9.27, 90°
 * 23.25 / 4.32, 105° 13.39 / 2.68 — the tread plainly there at 105° and the
 * window red. If the lighting moves and this goes red with no change to the
 * bicycle, re-measure at the new light, re-derive the window from the new
 * product and control exactly as the note above does, and restate both
 * figures here. Do NOT widen the window to make it pass: a window wide enough
 * for every light is too wide to see half a tread.
 *
 * This ratio is the half that does not move with the light, because the light
 * scales the product and its control together. Measured ratios: **3.66** at
 * 75°, **5.38** at 90°, **5.00** at 105°; a tread at half strength at 90°
 * reads about 9 / 4.3 ≈ **2.1**. Three sits under every measured pose and over
 * the half-strength tread. What it cannot see is a DOUBLED tread (a larger
 * ratio passes), which is why the ceiling stays.
 */
const TREAD_VARIANCE_OVER_CONTROL = 3;

/** #617's trees' own load — #644. @see TreeLevelMeasurement */
const TREES_QUERY = '?realistic&trees';

/** Where the committed realistic files are. */
const REALISTIC_PUBLIC = fileURLToPath(new URL('../public/realistic/', import.meta.url));

/**
 * How many images the realistic world holds, once per image — #618's review:
 * two a surface (#627 added the verge and the rock, #1274 the crag: ten), two a photographic structure surface, the bicycle's four
 * (#624), and every image in
 * a vegetation model plus the two kinds of tree's distant pictures, read off the committed files exactly as
 * `realistic-textures.test.ts` reads them.
 */
function realisticImageCount(): number {
  const models = REALISTIC_VEGETATION_KINDS.flatMap((kind) => REALISTIC_VEGETATION[kind]);
  return (
    // The road, the grass, #627's verge and rock and #1274's crag: two maps
    // each, counted off the table so a surface added to it is counted here.
    2 * Object.keys(REALISTIC_SURFACES).length +
    2 * PHOTOGRAPHIC_STRUCTURE_SURFACES.length +
    // #624: the bicycle's four drawn maps.
    REALISTIC_BICYCLE_MAP_NAMES.length +
    // #623: the rider's kit, relief and occlusion maps.
    REALISTIC_RIDER_MAP_NAMES.length +
    // #966: the wordmark; #3279: the road signs' atlas; #4642: the ground
    // cover's; #4860: the bare broadleaves', once.
    4 +
    // #3322, #4640: the grown species' leaf atlas, and the bark of a species
    // some setting plants — what a load asks for, not every file committed.
    plantedGrownMapFiles().length +
    models.reduce(
      (sum, model) => sum + modelFacts(join(REALISTIC_PUBLIC, model.file)).images.length,
      0,
    ) +
    // #5002: the trees' distant pictures, one texture a kind whatever its
    // number of trees, and #630's normals beside each.
    2 * 2
  );
}

/** Bytes a 4×4 block of each GPU format a realistic texture can be uploaded as. */
const BLOCK_BYTES: Readonly<Record<string, number>> = {
  'ASTC 4x4': 16,
  'ETC2 RGB': 8,
  'ETC2 RGBA': 16,
  BC7: 16,
};

/** The bytes a block-compressed mip chain of a size is, level by level down to 1×1. */
function blockChainBytes(width: number, height: number, blockBytes: number): number {
  let total = 0;
  for (let w = width, h = height; ; w = Math.max(1, w >> 1), h = Math.max(1, h >> 1)) {
    total += Math.ceil(w / 4) * Math.ceil(h / 4) * blockBytes;
    if (w === 1 && h === 1) return total;
  }
}

test.describe('the game renderer in a real browser', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  test('constructs against a live WebGL context', async ({ harnessRun }) => {
    const result = await harness(harnessRun);

    expect(result.errors).toEqual([]);
    expect(result.created).toBe(true);
    // The claim jsdom cannot make. If SwiftShader ever stops giving the runner a
    // context this goes red, which is the right outcome: a renderer nobody can
    // construct is not a renderer that works.
    expect(result.hasContext).toBe(true);
  });

  test('accepts the geometry terrain.ts builds', async ({ harnessRun }) => {
    const result = await harness(harnessRun);

    // A vertex buffer whose length disagrees with its index buffer is a
    // type-correct object that a driver rejects at draw time, which is why this
    // is asserted here rather than only in `terrain.test.ts`.
    //
    // ⚠️ Stated as the invariant rather than as an arithmetic identity, since
    // #242. It used to read `vertexCount === (quadCount + 1) * 6`, which was
    // true of a single-lane strip and says nothing about a road that is three
    // lanes and a run of centre-line marks — an index buffer's only contract
    // with a driver is that every index it holds names a vertex that exists.
    expect(result.quadCount).toBeGreaterThan(0);
    expect(result.indexCount).toBeGreaterThan(0);
    expect(result.indexCount % 3).toBe(0);
    expect(result.highestIndex).toBeLessThan(result.vertexCount / 3);
  });

  test('draws the road itself at the centre of the frame', async ({ harnessRun }) => {
    const result = await harness(harnessRun);

    expect(result.framesDrawn).toBe(FRAMES);

    // ⚠️ **This is the only assertion in the repository that says the corridor
    // geometry reaches the screen**, and it was vacuous twice before it was
    // this. It read `alpha !== 0` first, which `alpha: false` makes true of an
    // undrawn frame; then "the centre pixel is not black", which #241's sky
    // and ground made true whatever the geometry did. Commenting out both
    // `scene.add(this.#road)` and `scene.add(marker)` left all 19 tests green.
    //
    // So it is stated as a relative claim instead, in two halves. `ROAD_COLOUR`
    // is a desaturated blue, so the road reads blue > green > red; the ground
    // under this temperate route is vegetation and reads green-dominant, which
    // is what the centre shows when the road is removed. And the road is
    // neither of its two neighbours, which is what catches a frame showing the
    // sky at the centre because the ground went with it.
    const [roadRed, roadGreen, roadBlue] = result.roadPixel;

    expect(roadBlue).toBeGreaterThan(roadGreen);
    expect(roadGreen).toBeGreaterThan(roadRed);
    expect(result.roadPixel.slice(0, 3)).not.toEqual(result.skyPixel.slice(0, 3));
    expect(result.roadPixel.slice(0, 3)).not.toEqual(result.groundPixel.slice(0, 3));
  });

  test('survives its buffers being reused across frames', async ({ harnessRun }) => {
    // A hundred frames, because the renderer reuses and only grows its vertex
    // buffer. A single-frame harness cannot see a reuse bug at all.
    const result = await harness(harnessRun);

    expect(result.framesDrawn).toBe(FRAMES);
    expect(result.errors).toEqual([]);
  });

  test('places the rider and the bot on the road', async ({ harnessRun }) => {
    const result = await harness(harnessRun);

    expect(result.markerKinds).toContain('rider');
    expect(result.markerKinds).toContain('bot');
  });
});

test.describe('the world #241 derives from the route reaches the screen', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  /**
   * ⚠️ **This is the criterion that catches #240's named defect for this
   * epic.** A `WorldStyle` computed by `world.ts`, carried on `SceneFrame` and
   * never read by `three-renderer.ts` passes every test in the jsdom suite and
   * changes nothing a rider sees. Only a read-back can tell the two apart, and
   * only in a browser: jsdom has no WebGL at all.
   */
  test('draws a sky above the horizon, where the clear colour used to be', async ({
    harnessRun,
  }) => {
    const result = await harness(harnessRun);

    expect(isClearColour(result.skyPixel)).toBe(false);
  });

  test('draws ground beside the road, where the clear colour used to be', async ({
    harnessRun,
  }) => {
    const result = await harness(harnessRun);

    expect(isClearColour(result.groundPixel)).toBe(false);
  });

  test('draws a sky and a ground that are not the same thing', async ({ harnessRun }) => {
    // A renderer that painted one flat colour over the whole frame would pass
    // both tests above and fail this one. There has to be a horizon.
    const result = await harness(harnessRun);

    expect(result.skyPixel.slice(0, 3)).not.toEqual(result.groundPixel.slice(0, 3));
  });

  test('puts the derived colours on the screen, not an arbitrary pair', async ({ harnessRun }) => {
    // Asserted as channel ORDERING rather than as values, deliberately. Every
    // step between `world.ts` and a read-back byte — colour management, the
    // output transfer function, the fog blend — is monotone per channel, so an
    // ordering survives all of them where an exact value does not. `world.ts`
    // makes the sky blue-dominant at every latitude and altitude, and the
    // harness route is temperate and near sea level, so its ground is
    // vegetation and green-dominant.
    const result = await harness(harnessRun);
    const [skyRed, skyGreen, skyBlue] = result.skyPixel;
    const [groundRed, groundGreen, groundBlue] = result.groundPixel;

    expect(skyBlue).toBeGreaterThan(skyGreen);
    expect(skyGreen).toBeGreaterThan(skyRed);
    expect(groundGreen).toBeGreaterThan(groundRed);
    expect(groundGreen).toBeGreaterThan(groundBlue);
  });

  /**
   * ⚠️ **These two are the only things that can see `WorldStyle.fogDensity`
   * and `WorldStyle.horizonColour`**, and until they existed neither field was
   * covered by anything. `this.#fog.density = 0` in `#updateWorld` left 4 704
   * jsdom tests and all 19 browser tests green; so did
   * `this.#fog.color.setHex(0xff00ff)`. `world.test.ts` proves the *numbers*
   * are right — six tests, solved from `FOG_OCCLUSION_AT_VIEW_END` and
   * `VIEW_AHEAD_METRES` — and nothing proved either number reached the screen.
   * The depth cue is the whole reason #241 prefers fog to a longer corridor.
   *
   * One road pixel cannot show fog, because fog changes no pixel's identity.
   * Two at different depths can: the only difference between `roadPixel` and
   * `roadFarPixel` is how far each has converged toward the horizon.
   */
  test('fades the distant road, rather than drawing it at full strength', async ({
    harnessRun,
  }) => {
    const result = await harness(harnessRun);

    // ⚠️ **#424, and the reason this test and the one below mean anything
    // again.** The far probe was a fixed 58 % up the frame, worked out against
    // a camera 3 m up on a 60° lens. When #424 moved the camera the far end of
    // the road dropped to 54 % — and the probe was reading the SKY. Nothing
    // went red: *"the distant road is a different colour from the near road"*
    // is true of the sky too. Measured: with the old probe put back, the four
    // lines below go red and everything else in this block stays green.
    // `game-harness.ts` §`inTheFrame` aims both probes from the geometry now,
    // and this holds them to what that has to produce. ⚠️ Here rather than in
    // a case of its own because, when it was written, every case in this file
    // reloaded a ten-second harness on CI; since #456 they share one load.
    const [near, far] = result.roadProbeRows;
    // Further up the road is further up the frame, and neither is in the sky.
    expect(far).toBeLessThan(near);
    expect(far).toBeGreaterThan(0.4);
    expect(near).toBeLessThan(0.9);
    // The sky is unfogged and is the scene's background; the far road is a
    // fogged surface. They are different colours on every route there is.
    expect(result.roadFarPixel.slice(0, 3)).not.toEqual(result.skyPixel.slice(0, 3));
    // And it is still tarmac under the haze: the fog is 37 % at this depth, so
    // the road's own blue-over-red ordering survives it.
    expect(result.roadFarPixel[2]).toBeGreaterThan(result.roadFarPixel[0] ?? 255);

    // Non-vacuity first: with no fog to apply there is nothing here to see,
    // and this test would be asserting that two different surfaces differ.
    expect(result.world.fogDensity).toBeGreaterThan(0);
    expect(result.roadFarPixel.slice(0, 3)).not.toEqual(result.roadPixel.slice(0, 3));
  });

  test('fades it toward the horizon colour the route derived, not an arbitrary one', async ({
    harnessRun,
  }) => {
    // Direction per channel, against the horizon colour the harness publishes
    // rather than against a colour written down here — the same reason the sky
    // and ground test asserts ordering rather than values, and the reason this
    // one survives a later sub-issue changing what the world looks like.
    //
    // `mix(road, horizon, f)` moves each channel toward the horizon's own
    // value, so the sign of every channel's shift is the sign of
    // `horizon − road`. A fog colour that is not the derived one moves at
    // least one channel the wrong way: magenta drives green down where the
    // derived haze drives it up.
    const result = await harness(harnessRun);
    const horizon = channelsOf(result.world.horizonColour);

    let checked = 0;
    for (const [index, name] of CHANNELS.entries()) {
      const near = result.roadPixel[index] ?? 0;
      const far = result.roadFarPixel[index] ?? 0;
      const target = horizon[index] ?? 0;
      // One byte of rounding either way, because the read-back is quantised.
      if (target > near + 1) {
        expect(far, `${name} should rise toward the horizon`).toBeGreaterThan(near);
        checked += 1;
      } else if (target < near - 1) {
        expect(far, `${name} should fall toward the horizon`).toBeLessThan(near);
        checked += 1;
      }
    }

    // Fails closed. If a future route left the road and the horizon the same
    // colour in some channel, that channel would be skipped above and this
    // test would quietly weaken; it goes red instead and somebody picks a
    // route where the claim means something.
    expect(checked).toBe(CHANNELS.length);
  });

  /**
   * ⚠️ **What the two tests above do not catch, stated rather than left to be
   * rediscovered.** A direction is a sign, so they separate the derived horizon
   * colour from any colour on the *other* side of the road colour — black, the
   * unset colour, magenta, this route's `groundColour` — and not from one on
   * the same side. `setHex(world.skyColour)` is the one such mistake in reach,
   * and it passes: this route's sky and horizon are both lighter than the road
   * in all three channels.
   *
   * Two things were measured before that was accepted. Separating them needs
   * the *magnitude* of the shift rather than its sign — the blend factor each
   * channel implies, which agrees to 1.04 under the real code and spreads to
   * 1.64 under the `skyColour` mutation. But the shift at this probe is 8 or 9
   * bytes, so one byte of read-back rounding moves each channel's factor by up
   * to 12 %, and the two ranges then overlap: a threshold that always caught
   * the mutation would sometimes fail the real code. And probing where the fog
   * has actually converged — which would separate them outright, the cut end
   * being 95 % faded by `FOG_OCCLUSION_AT_VIEW_END` — is not available on this
   * route, whose road crests about 500 m out and is hidden beyond it.
   *
   * A flaky browser gate is worse than a stated gap, so this is the gap. It
   * closes for free if a later sub-issue gives the harness a route that does
   * not crest.
   */

  test('allocates nothing new on the GPU on a second pass over the same route', async ({
    harnessRun,
  }) => {
    // #240's NFR-3, measured with three's own allocations rather than with
    // object identity: a renderer that rebuilt the ground mesh every frame
    // would create a buffer every frame, and this count would rise by 99 on
    // each pass.
    //
    // ⚠️ **This used to read `resourcesAfterAllFrames === resourcesAfterFirstFrame`
    // and #244 is what made that false — legitimately.** three creates a GPU
    // buffer the first time it *draws* an object, and the scenery belt has a
    // mesh per kind that is drawn only where the route puts that kind of thing
    // beside the road. A kind that first appears two hundred metres in
    // allocates its buffers two hundred metres in: **once**, for the life of
    // the view, bounded by six kinds. Driving the identical sweep a second time
    // and finding nothing further allocated is the claim that was wanted all
    // along, and for the belt it is strictly stronger — it covers every kind,
    // corridor length and scenery count the route reaches rather than whatever
    // happened to be on screen at frame one.
    //
    // ⚠️ **For the rest of the scene it is marginally weaker, and #268's review
    // is right to say so.** The old form pinned the ground, the road and the
    // markers to exact equality after frame one; the pair of tests below now
    // tolerates up to thirty buffers from any source across the first pass. The
    // residual hole is narrow — anything recurring is caught by the second
    // sweep, so what fits through it is an allocation that happens once, at one
    // distance, and never again — but it is a hole the previous assertion did
    // not have.
    const result = await harness(harnessRun);

    expect(result.resourcesAfterFirstFrame).toBeGreaterThan(0);
    expect(result.resourcesAfterSecondSweep).toBe(result.resourcesAfterAllFrames);
  });

  test("finishes allocating within one pass, and within the belt's own bound", async ({
    harnessRun,
  }) => {
    // The other half of the test above, and what stops it passing vacuously
    // over a renderer that allocates on the first pass without limit. Six
    // kinds, five buffers each — position, normal, uv, index and the instance
    // matrix — is everything the belt can ever ask the driver for beyond the
    // first frame, and nothing else in the scene appears after it.
    const result = await harness(harnessRun);
    const MOST_BUFFERS_A_KIND_CAN_ADD = 5;
    const KINDS = 6;

    expect(result.resourcesAfterAllFrames).toBeGreaterThanOrEqual(result.resourcesAfterFirstFrame);
    expect(result.resourcesAfterAllFrames - result.resourcesAfterFirstFrame).toBeLessThanOrEqual(
      MOST_BUFFERS_A_KIND_CAN_ADD * KINDS,
    );
  });
});

/**
 * #458 — *"the rider cannot see the gradient"*. `game-harness.ts`
 * §`gradientProbe` reads a height off the drawing buffer by occlusion, and
 * publishes the same two measurements over the flat quad's geometry as the
 * criterion's control.
 */
test.describe('the gradient shows beside the road — #458', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  test('hides a block below the rider’s level beside a climb, and shows one beside a descent', async ({
    harnessRun,
  }, testInfo) => {
    const { gradient } = await harness(harnessRun);
    const measured = `the hills on the horizon cover ${String(gradient.horizonPixels)} px; climb: buried ${String(gradient.climbBuried)} px, lifted clear ${String(gradient.climbLifted)} px; descent: below the rider ${String(gradient.descentBelow)} px. Over the flat quad: climb ${String(gradient.flatClimbBuried)} px, descent ${String(gradient.flatDescentBelow)} px. The landform: ${String(gradient.terrainVertices)} vertices, ${String(gradient.terrainIndices)} indices; drawn per rung ${gradient.terrainIndicesByRung.join(' / ')}`;
    testInfo.annotations.push({ type: 'the gradient beside the road', description: measured });
    console.log(`the gradient beside the road — ${measured}`);

    // Non-vacuity: the block is on screen at that place — lifted clear of the
    // hillside it is drawn, so the zero below is the hill and not a block that
    // was never in the frame.
    expect(gradient.climbLifted).toBeGreaterThan(100);
    // The ground beside a 10 % climb stands ABOVE the rider's road level: a
    // block standing from 1.5 m below it to about 0.5 m above is entirely
    // inside the hillside.
    expect(gradient.climbBuried).toBe(0);
    // And beside a 10 % descent it falls BELOW it: a block whose base is 2.5 m
    // under the rider's road is standing in the air over the valley.
    expect(gradient.descentBelow).toBeGreaterThan(100);

    // ⚠️ **The control, which the criterion requires**: the flat quad's
    // geometry — a level plane 0.25 m under the rider — fails the same pair.
    // On the climb the top of the block stands above that plane and is drawn,
    // so a flat world cannot hide it…
    expect(gradient.flatClimbBuried).toBeGreaterThan(0);
    // …and on the descent the plane is ABOVE most of the block, so it hides
    // what the landform shows. (The quad as it shipped wrote no depth and would
    // have drawn this block; the climb half is the one it fails either way.)
    expect(gradient.flatDescentBelow).toBeLessThan(gradient.descentBelow);
    const passes = (buried: number, below: number) => buried === 0 && below > 100;
    expect(passes(gradient.climbBuried, gradient.descentBelow)).toBe(true);
    expect(passes(gradient.flatClimbBuried, gradient.flatDescentBelow)).toBe(false);
  });

  test('publishes what the landform costs, and takes its outer bands first down the ladder', async ({
    harnessRun,
  }) => {
    const { gradient } = await harness(harnessRun);
    // ⚠️ Folded in here (#456's rule: no new harness load, no new case where an
    // existing one will carry it). The hills on the horizon reach the screen:
    // against the same ridge sunk below the horizon, they cover some of it.
    expect(gradient.horizonPixels).toBeGreaterThan(500);
    // Published rather than bounded, like every GPU cost here — a software
    // rasteriser says nothing about a phone (validation 0002 Part V).
    expect(gradient.terrainVertices).toBeGreaterThan(0);
    const [full, ...lower] = gradient.terrainIndicesByRung;
    expect(full).toBe(gradient.terrainIndices);
    let previous = full ?? 0;
    for (const each of lower) {
      expect(each).toBeLessThanOrEqual(previous);
      previous = each;
    }
    expect(previous).toBeLessThan(full ?? 0);
  });
});

/**
 * #459 — a stream in the route's own valley, and the road carried over it on a
 * bridge. `game-harness.ts` §`waterProbe` reads the pixels.
 */
/**
 * #425's no-asset half — the sky's gradient and the road's and ground's
 * surface detail, both drawn by arithmetic. The photographic surfaces, KTX2 and
 * the HDRI wait for #431; this block is what can be claimed without them.
 */
test.describe('a sky with a gradient, and surfaces with detail — #425', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  test('grades the sky from overhead to the haze, where it used to be one colour', async ({
    harnessRun,
  }, testInfo) => {
    const { gradient } = await harness(harnessRun);
    const key = (pixel: Pixel) => pixel.slice(0, 3).join(',');
    const measured = `sky 25° up ${key(gradient.skyHigh)}, 8° up ${key(gradient.skyLow)}; with the haze set to the sky ${key(gradient.flatSkyHigh)} and ${key(gradient.flatSkyLow)}. Road patch deviation ${gradient.roadSpreadDetailed.toFixed(2)} levels with detail, ${gradient.roadSpreadPlain.toFixed(2)} without; the ground's detail changes ${String(gradient.groundChangedByDetail)} px`;
    testInfo.annotations.push({ type: 'the sky and the surfaces', description: measured });
    console.log(`the sky and the surfaces — ${measured}`);

    // Two heights of one sky are two colours…
    expect(key(gradient.skyHigh)).not.toBe(key(gradient.skyLow));
    // …the higher one bluer, as overhead is…
    expect(gradient.skyHigh[2] - gradient.skyHigh[0]).toBeGreaterThan(
      gradient.skyLow[2] - gradient.skyLow[0],
    );
    // …and the control: with the haze set to the sky, which is the flat sky
    // this replaced, the two are one colour. What made them differ is the
    // gradient and nothing else.
    expect(key(gradient.flatSkyHigh)).toBe(key(gradient.flatSkyLow));
  });

  test('gives the road and the ground a surface, and takes it away on the next rung', async ({
    harnessRun,
  }) => {
    const { gradient } = await harness(harnessRun);
    // The road was one vertex colour across a patch this size: the grain is
    // what makes it vary, and the rung that drops the detail flattens it again.
    expect(gradient.roadSpreadDetailed).toBeGreaterThan(gradient.roadSpreadPlain + 0.5);
    expect(gradient.roadSpreadPlain).toBeLessThan(0.5);
    // The ground's mottle and patchwork reach the screen.
    expect(gradient.groundChangedByDetail).toBeGreaterThan(5_000);
    // #468's review, B3: the same place on lap three is the same colour as on
    // lap one — and the control, the patchwork with its lap wrap defeated,
    // which is what the first head drew, repaints the fields.
    console.log(
      `the patchwork a lap later — ${String(gradient.lapChanged)} px changed, ${String(gradient.lapChangedUnwrapped)} px unwrapped`,
    );
    expect(gradient.lapChangedUnwrapped).toBeGreaterThan(2_000);
    expect(gradient.lapChanged).toBeLessThan(gradient.lapChangedUnwrapped / 50);
  });
});

test.describe('water under a bridge — #459', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  test('draws the stream beside the bridge, and the road’s deck above it', async ({
    harnessRun,
  }, testInfo) => {
    const { water } = await harness(harnessRun);
    const key = (pixel: Pixel) => pixel.slice(0, 3).join(',');
    const measured = `beside the bridge ${key(water.beside)} (dry ${key(water.besideDry)}); on the deck ${key(water.deck)} (dry ${key(water.deckDry)}), under it ${key(water.underDeck)}; ${String(water.drawCalls)} draw calls against ${String(water.drawCallsDry)} with no water or bridge; a frame of the valley ${water.shadedMs.toFixed(2)} ms with the water shaded, ${water.flatMs.toFixed(2)} ms flat`;
    testInfo.annotations.push({ type: 'water under a bridge', description: measured });
    console.log(`water under a bridge — ${measured}`);

    // Non-vacuity: the valley route has its stream.
    expect(water.crossings).toBeGreaterThan(0);
    // The stream is drawn beside the bridge: taking it away changes the pixel,
    // and what is there is water — blue over red, which ground is not.
    expect(key(water.beside)).not.toBe(key(water.besideDry));
    expect(water.beside[2]).toBeGreaterThan(water.beside[0]);
    // The deck is drawn ABOVE the water: taking the water away changes nothing
    // on the deck…
    expect(key(water.deck)).toBe(key(water.deckDry));
    // …and taking the ROAD away shows water there: it was under the deck all
    // along, which is what a bridge over a stream is.
    expect(key(water.underDeck)).not.toBe(key(water.deck));
    expect(water.underDeck[2]).toBeGreaterThan(water.underDeck[0]);
    // Two draw calls, whatever is in view: the water and the bridges.
    expect(water.drawCalls - water.drawCallsDry).toBe(2);
    // Published, never bounded: a software rasteriser says nothing about a
    // phone's GPU. Validation 0002 Part W is the phone. What is held is that
    // frames were timed, as the settlement's case does (#4900).
    expect(water.timedFrames).toBeGreaterThanOrEqual(15);
    expect(water.shadedMs).toBeGreaterThan(0);
    expect(water.flatMs).toBeGreaterThan(0);
  });

  test('the water’s ripples are band-limited at a grazing angle — #501', async ({
    harnessRun,
  }, testInfo) => {
    // Validation 0002 Z10: *"the stream shows fine horizontal banding"*. The
    // figures are published rather than held to a guessed threshold: the
    // claim is that the band-limit lowers them, and the CONTROL is that with it
    // off the banding reads back — without that, "lower" could be a stream
    // that was never in the frame.
    const { water } = await harness(harnessRun);
    const measured = `a water pixel against the one above it, mean squared luminance difference ${water.rippleBanding.toFixed(2)} band-limited and ${water.rippleBandingUnfiltered.toFixed(2)} without, over ${String(water.ripplePairs)} pairs`;
    testInfo.annotations.push({ type: 'ripple banding', description: measured });
    console.log(`ripple banding — ${measured}`);
    expect(water.ripplePairs).toBeGreaterThan(500);
    expect(water.rippleBandingUnfiltered).toBeGreaterThan(0);
    expect(water.rippleBanding).toBeLessThan(water.rippleBandingUnfiltered);
  });
});

/**
 * #460 — places, not houses. `game-harness.ts` §`settlementProbe` draws a
 * village and its fields and times the frame with and without them.
 */
test.describe('a village and its fields — #460', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  test('draws the structures, one call a kind, and publishes what they cost', async ({
    harnessRun,
  }, testInfo) => {
    const { settlement } = await harness(harnessRun);
    const measured = `${String(settlement.structures)} structures of ${String(settlement.kinds)} kinds cover ${String(settlement.pixels)} px; ${String(settlement.drawCalls)} draw calls against ${String(settlement.drawCallsBare)} without them; a frame ${settlement.withMs.toFixed(2)} ms with them, ${settlement.withoutMs.toFixed(2)} ms without`;
    testInfo.annotations.push({ type: 'a village and its fields', description: measured });
    console.log(`a village and its fields — ${measured}`);

    // Non-vacuity: the frame is a village, with more than one kind in it.
    expect(settlement.structures).toBeGreaterThan(10);
    expect(settlement.kinds).toBeGreaterThanOrEqual(3);
    // It reaches the drawing buffer — the named defect shape of this epic is a
    // list the renderer never draws.
    expect(settlement.pixels).toBeGreaterThan(500);
    // One call a mesh at most, however many items: never one per item. A
    // kind is one mesh, but a house is up to three (#367's variants), so the
    // bound is the kinds plus the two extra shapes a house can take.
    expect(settlement.drawCalls - settlement.drawCallsBare).toBeGreaterThan(0);
    expect(settlement.drawCalls - settlement.drawCallsBare).toBeLessThanOrEqual(
      settlement.kinds + 2,
    );
    expect(settlement.drawCalls - settlement.drawCallsBare).toBeLessThan(settlement.structures);
    // Published, never bounded — validation 0002 Part X is the phone. What is
    // held is that frames were timed: over none, a mean is a time divided by 0,
    // which is infinite and above 0 (#4823).
    expect(settlement.timedFrames).toBeGreaterThanOrEqual(15);
    expect(settlement.withMs).toBeGreaterThan(0);
    expect(settlement.withoutMs).toBeGreaterThan(0);
    // #4774: a wall, hedge or fence on a hillside is drawn sheared along its
    // ground, through the view's own `render`. #4810: EVERY piece the frame
    // holds on a slope, all of them ahead of the camera here, and not some: a
    // view that drew half of them level passed "more than five". The control:
    // the frame holds enough of them (30 when this was written).
    expect(settlement.slopedOnTheHill).toBeGreaterThan(20);
    expect(settlement.slopedDrawn).toBe(settlement.slopedOnTheHill);
  });

  test('lays a kerbed pavement through a village, in one call, and none in open country — #1535', async ({
    harnessRun,
  }, testInfo) => {
    const { settlement } = await harness(harnessRun);
    expectAPavement(settlement.pavement, testInfo, 'stylised');
  });

  test('stands lamp posts, bollards, benches and bins on it, one call a surface, and none in open country — #1536', async ({
    harnessRun,
  }, testInfo) => {
    const { settlement } = await harness(harnessRun);
    expectStreetFurniture(settlement.pavement, testInfo, 'stylised');
  });

  test('draws a village’s crossroads in the road’s own material, in one call — #1565', async ({
    harnessRun,
  }, testInfo) => {
    const { settlement } = await harness(harnessRun);
    expectSideRoads(settlement.pavement, testInfo, 'stylised');
  });
});

/**
 * #1565's browser-gate half, for either world: a village's crossroads is
 * drawn, wearing the road mesh's own material, every side road in view in ONE
 * call; and a point on its left arm reads something else with the side roads
 * switched off — the control that the probe was reading the side road.
 */
function expectSideRoads(
  pavement: RealisticMeasurement['pavement'],
  testInfo: { readonly annotations: { type: string; description?: string }[] },
  world: string,
): void {
  const { triangles, drawCalls, drawCallsOff, sameMaterial, onRgb, offRgb } = pavement.sideRoads;
  const measured = `${world}: ${String(triangles)} side-road triangles at a village's crossroads; ${String(drawCalls)} draw calls with them, ${String(drawCallsOff)} without; the point ${onRgb.map((c) => c.toFixed(0)).join('/')} drawn, ${offRgb.map((c) => c.toFixed(0)).join('/')} without`;
  testInfo.annotations.push({ type: 'a village crossroads', description: measured });
  console.log(`a village crossroads — ${measured}`);
  expect(triangles).toBeGreaterThan(100);
  expect(triangles).toBeLessThanOrEqual(SIDE_ROAD_FRAME_TRIANGLES);
  expect(sameMaterial).toBe(true);
  expect(drawCalls - drawCallsOff).toBe(1);
  expect(onRgb).toHaveLength(3);
  expect(offRgb).toHaveLength(3);
  const apart = Math.max(...[0, 1, 2].map((c) => Math.abs((onRgb[c] ?? 0) - (offRgb[c] ?? 0))));
  expect(apart).toBeGreaterThan(8);
}

/**
 * #1535's browser-gate half, for either world: a village's pavement exists at
 * a point known from the village's layout, in one draw call; the same square
 * reads something else with the pavements off (the control that the probe was
 * reading the pavement); and a frame in open country draws none of it.
 */
function expectAPavement(
  pavement: RealisticMeasurement['pavement'],
  testInfo: { readonly annotations: { type: string; description?: string }[] },
  world: string,
): void {
  const { triangles, trianglesOpen, drawCalls, drawCallsOff, onRgb, offRgb } = pavement;
  const measured = `${world}: ${String(triangles)} pavement triangles beside a village, ${String(trianglesOpen)} in open country; ${String(drawCalls)} draw calls with them, ${String(drawCallsOff)} without; the point ${onRgb.map((c) => c.toFixed(0)).join('/')} drawn, ${offRgb.map((c) => c.toFixed(0)).join('/')} without`;
  testInfo.annotations.push({ type: 'a village pavement', description: measured });
  console.log(`a village pavement — ${measured}`);
  // It exists beside the village, and none is drawn in open country.
  expect(triangles).toBeGreaterThan(100);
  expect(trianglesOpen).toBe(0);
  // Every street in view in ONE call.
  expect(drawCalls - drawCallsOff).toBe(1);
  // The known point is the pavement: switched off, the same square reads
  // something else.
  expect(onRgb).toHaveLength(3);
  expect(offRgb).toHaveLength(3);
  const apart = Math.max(...[0, 1, 2].map((c) => Math.abs((onRgb[c] ?? 0) - (offRgb[c] ?? 0))));
  expect(apart).toBeGreaterThan(8);
  expectDoorPaths(pavement, testInfo, world);
}

/**
 * #1564's browser-gate half, for either world, on #1535's village frame:
 * every built plot has exactly one front path, read back off the drawn
 * pavement mesh, and no path stands anywhere else; with the paths switched
 * off none is drawn (the control); and they cost no draw call of their own.
 */
function expectDoorPaths(
  pavement: RealisticMeasurement['pavement'],
  testInfo: { readonly annotations: { type: string; description?: string }[] },
  world: string,
): void {
  const { built, withOne, elsewhere, drawnOff, drawCallsOff } = pavement.doorPaths;
  const measured = `${world}: ${String(withOne)} of ${String(built)} built plots with exactly one path, ${String(elsewhere)} elsewhere; ${String(drawnOff)} drawn with them off; ${String(pavement.drawCalls)} draw calls with them, ${String(drawCallsOff)} without`;
  testInfo.annotations.push({ type: 'front paths', description: measured });
  console.log(`front paths — ${measured}`);
  expect(built).toBeGreaterThan(10);
  expect(withOne).toBe(built);
  expect(elsewhere).toBe(0);
  expect(drawnOff).toBe(0);
  expect(drawCallsOff).toBe(pavement.drawCalls);
}

/**
 * #1536's browser-gate half, for either world, on #1535's frames: every kind
 * of street furniture drawn beside the village, one draw call a surface
 * (#1689: the lamp post, bollard and bin share the painted one); with it
 * switched off the frame loses exactly those calls and the pixels it covered;
 * and a frame in open country draws none of it.
 */
function expectStreetFurniture(
  pavement: RealisticMeasurement['pavement'],
  testInfo: { readonly annotations: { type: string; description?: string }[] },
  world: string,
): void {
  const { counts, countsOpen, drawCalls, drawCallsOff, pixels } = pavement.furniture;
  const kinds = Object.keys(counts) as (keyof typeof counts)[];
  const measured = `${world}: ${kinds.map((kind) => `${String(counts[kind])} ${kind}`).join(', ')} beside a village, ${kinds.map((kind) => String(countsOpen[kind])).join('/')} in open country; ${String(drawCalls)} draw calls with them, ${String(drawCallsOff)} without; ${String(pixels)} px`;
  testInfo.annotations.push({ type: 'street furniture', description: measured });
  console.log(`street furniture — ${measured}`);
  expect(kinds).toHaveLength(4);
  for (const kind of kinds) {
    // Every kind beside the village, and none in open country.
    expect(counts[kind], kind).toBeGreaterThan(0);
    expect(countsOpen[kind], kind).toBe(0);
  }
  // One merged draw a surface, however many pieces and kinds — #1689.
  expect(drawCalls - drawCallsOff).toBe(FURNITURE_SURFACES.length);
  // It reaches the drawing buffer.
  expect(pixels).toBeGreaterThan(100);
}

test.describe('the road reads as a road — #242', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  /**
   * ⚠️ **The criterion that catches #240's named defect one layer down.** A
   * colour attribute `terrain.ts` fills, carries on `RoadCorridor` and
   * `three-renderer.ts` never uploads passes all 26 of `terrain.test.ts` and
   * changes nothing a rider sees. Only a read-back can tell the two apart, and
   * only in a browser.
   *
   * Asserted as **one pixel against another**, in the manner the rest of this
   * file settled on: a road with no centre line is one flat colour across its
   * width, so the two probes agree and this goes red. A fixed colour would
   * decay the first time anybody adjusted the palette, and nothing would say
   * it had.
   */
  test('draws a centre line that the carriageway beside it does not have', async ({
    harnessRun,
  }) => {
    const result = await harness(harnessRun);
    const [lineRed, , lineBlue] = result.centreLinePixel;
    const [roadRed, , roadBlue] = result.roadBesidePixel;

    expect(result.centreLinePixel.slice(0, 3)).not.toEqual(result.roadBesidePixel.slice(0, 3));
    // Channel ordering, for the reason the sky-and-ground test gives: every
    // step between a colour and a read-back byte is monotone per channel, so
    // an ordering survives them where a value does not. The paint is warm and
    // the asphalt is a desaturated blue, and a road drawn in no colour at all
    // — a colour attribute never uploaded — satisfies neither.
    expect(lineRed).toBeGreaterThan(lineBlue);
    expect(roadBlue).toBeGreaterThan(roadRed);
    // Found on the road, not at the horizon or on a marker: the band the
    // harness searches is the road's own, and this pins that it stayed there.
    expect(result.centreLineRowFraction).toBeGreaterThan(0.4);
    expect(result.centreLineRowFraction).toBeLessThan(0.6);
  });

  test('paints the centre line brighter than the surface, not merely differently', async ({
    harnessRun,
  }) => {
    // The luminance half of #242's accessibility argument, at the screen
    // rather than at the constants: a marking a rider cannot pick out in
    // sunlight is not a marking. `terrain.test.ts` asserts the contrast ratio
    // the colours have; this asserts the direction survived the pipeline.
    const result = await harness(harnessRun);
    const brightness = (pixel: Pixel): number =>
      0.2126 * (pixel[0] ?? 0) + 0.7152 * (pixel[1] ?? 0) + 0.0722 * (pixel[2] ?? 0);

    expect(brightness(result.centreLinePixel)).toBeGreaterThan(
      brightness(result.roadBesidePixel) + 20,
    );
  });

  /**
   * ⚠️ **#242's fifth criterion, measured in the driver rather than asserted
   * in a review.** The road carries a surface, two edge lines and a run of
   * centre-line marks, and all of it is meant to cost **one** draw call —
   * #240's NFR-2 is explicit that draw calls, overdraw and fill rate are the
   * budget here and triangles are not.
   *
   * Four is the whole scene: the ground plane, the road, the rider's marker
   * and the bot's. The ghost is not in play in this harness and a hidden mesh
   * issues nothing. A road split into three meshes reads as six.
   */
  test('still draws the whole road in one call', async ({ harnessRun }) => {
    const result = await harness(harnessRun);

    // ⚠️ If this goes red at some number **other** than 6, read the
    // enumeration above before reading `terrain.ts`: the literal is the whole
    // scene, not the road, so a later sub-issue that adds a mesh — or a harness
    // that starts showing the ghost — moves it for a reason that has nothing to
    // do with the road being one call. Six is the failure that means what this
    // test's name says.
    //
    // ⚠️ **Against the scenery-free frame, since #244.** `drawCallsPerFrame` is
    // measured on a frame that now carries a scatter belt too, so the calls
    // this test is about are the ground, the road and the two markers — the
    // same enumeration, measured where the scenery is not.
    //
    // ⚠️ **Six rather than four, since #349, and the two extra are the
    // rider's.** It was one sphere and is now a bicycle: a merged body, a
    // crankset that turns, and four leg segments as one instanced mesh.
    // {@link SCENE_DRAW_CALLS} enumerates it, and the point of writing the sum
    // out is that a red run says which term moved.
    expect(result.drawCallsWithoutScatter).toBe(SCENE_DRAW_CALLS);
  });

  /**
   * #783: a whole room of other real riders — the interest set at its
   * largest, K = 100 plus the hysteresis — costs the scene NO draw call: they
   * are instances of the rider's own four meshes. The control draws each in a
   * mesh of its own (`three-renderer.ts` §`remoteRiderControlOf`), which must
   * not come to the same number — without it this would pass over a frame the
   * room never reached.
   */
  test('draws a whole room of other riders at no extra draw call — #783', async ({
    harnessRun,
  }) => {
    const result = await harness(harnessRun);
    expect(result.remoteRidersInRoom).toBe(MAXIMUM_DRAWN_SET);
    expect(result.roomDrawCalls).toBe(SCENE_DRAW_CALLS);
    expect(result.roomDrawCallsEachOwnMesh).toBeGreaterThan(SCENE_DRAW_CALLS);
    expect(result.roomDrawCallsEachOwnMesh).toBeGreaterThanOrEqual(
      SCENE_DRAW_CALLS + MAXIMUM_DRAWN_SET,
    );
  });

  /**
   * #1903, ADR 0060 D-10.2: a lap race's frame has its own ceiling,
   * `realistic-budget.ts` §`LAP_RACE_SCENE_DRAW_CALLS`, and only a frame
   * carrying a race is held to it. The same scenery-free frame with the
   * rider and seven bots, five hit, every pick-up point of a three-lap race
   * and ten puddles (`game-harness.ts` §`withLapRace`) is at or under it, and
   * over the ordinary frame's {@link SCENE_DRAW_CALLS}: the belt was drawn.
   * The ordinary frame is held to exactly that, which the product's
   * `STYLISED_SCENE_DRAW_CALLS` restates. The village's 46 and Delivery's 49
   * are `realistic-town.browser.spec.ts`' and `realistic-delivery.browser.spec.ts`',
   * unchanged.
   */
  test('holds a lap race’s frame at or under its own ceiling, and the ordinary frame at the stylised budget — #1903', async ({
    harnessRun,
  }) => {
    const result = await harness(harnessRun);
    console.log(
      `#1903 lap race frame: ${String(result.lapRaceDrawCalls)} calls, ordinary ${String(result.drawCallsWithoutScatter)}; ` +
        `racers ${String(result.lapRaceRacers)}, drawn ${JSON.stringify(result.lapRaceDrawn)}`,
    );
    expect(SCENE_DRAW_CALLS).toBe(STYLISED_SCENE_DRAW_CALLS);
    expect(result.drawCallsWithoutScatter).toBe(stylisedSceneDrawCallCeiling({}));
    // The controls: eight racers, every pick-up point, ten puddles and five hits drawn.
    expect(result.lapRaceRacers).toBe(8);
    expect(result.lapRaceDrawn).toEqual({ pickUps: 9, hazards: 10, hits: 5 });
    expect(result.lapRaceDrawCalls).toBeGreaterThan(SCENE_DRAW_CALLS);
    expect(result.lapRaceDrawCalls).toBeLessThanOrEqual(
      stylisedSceneDrawCallCeiling({ lapRace: { pickUps: [], hazards: [] } }),
    );
  });
});

test.describe('the gradient cue reaches the screen, on a frame after the first — #242', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  /**
   * ⚠️ **This is the only test in the repository that can see a vertex buffer
   * that was written and never re-uploaded**, and that is this program's
   * dominant defect shape arriving in a new layer: *a write that reports
   * success while the read cannot see it*. three uploads an attribute the
   * first time it binds it and thereafter only when `needsUpdate` says to, so
   * dropping that one line in `#updateRoad` leaves the GPU holding the first
   * frame for the rest of the ride. Every other read-back in this file is
   * taken from a re-render of the first frame and would agree with it happily.
   *
   * The claim is also #242's third criterion at the screen: the tint is
   * luminance-carrying, so a descent is *brighter* than a climb — not merely a
   * different hue.
   */
  test('draws the descent brighter than the climb', async ({ harnessRun }) => {
    const result = await harness(harnessRun);
    const brightness = (pixel: Pixel): number =>
      0.2126 * (pixel[0] ?? 0) + 0.7152 * (pixel[1] ?? 0) + 0.0722 * (pixel[2] ?? 0);
    const [descentRed, descentGreen, descentBlue] = result.roadOnDescentPixel;

    // ⚠️ **The ordering check is what stops this passing for the wrong
    // reason, and it was measured rather than assumed.** A renderer that
    // never re-uploads still moves its *camera*, which comes from the frame
    // and not from a buffer — so it looks at 800 m of route while holding the
    // geometry of the first 460, and the probe lands on the ground plane. The
    // ground is green-dominant under this temperate route and a brightness
    // test alone reads that as a paler road and passes. The road is a
    // desaturated blue at every gradient `roadTint` can produce.
    expect(descentBlue).toBeGreaterThan(descentGreen);
    expect(descentGreen).toBeGreaterThan(descentRed);
    expect(brightness(result.roadOnDescentPixel)).toBeGreaterThan(
      brightness(result.roadPixel) + 10,
    );
  });
});

test.describe('the scenery reaches the screen, and costs one call a kind — #244', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  /**
   * ⚠️ **This is the criterion that catches #240's named defect for this epic
   * one layer further down than #241's and #242's.** `scatter.ts` places the
   * scenery, `SceneFrame.scatter` carries it, and `three-renderer.ts`'s belt
   * turns it into instances — and an `InstancedMesh` that was built with
   * `count = 0`, or never added to the scene, or given a zero-scale matrix,
   * satisfies every one of the nineteen assertions in `three-renderer.test.ts`
   * and draws nothing at all. Only a frame rendered twice can tell those apart,
   * and only in a browser: jsdom has no WebGL.
   */
  test('changes what is beside the road when the scenery is added', async ({ harnessRun }) => {
    const result = await harness(harnessRun);

    // Non-vacuity first, and it is not ceremony: a harness route that placed
    // no scenery would make every assertion below a claim about two identical
    // frames, and the first of them would be the one that went red.
    expect(result.scatterItemCount).toBeGreaterThan(20);
    // Not one stray pixel. A belt that drew a single instance at the wrong
    // scale would move a handful; a belt that drew changes a region.
    expect(result.sceneryPixelsChanged).toBeGreaterThan(50);
    expect(result.sceneryPixelWith.slice(0, 3)).not.toEqual(result.sceneryPixelWithout.slice(0, 3));
  });

  test('finds that change beside the road rather than on it', async ({ harnessRun }) => {
    // The carriageway runs up the middle of the frame, so a difference found
    // there could be the road, a marker or a centre-line mark. The harness
    // searches the left of the frame only, and this pins that it stayed there:
    // scenery is the thing #244 put *beside* the road.
    const result = await harness(harnessRun);

    expect(result.sceneryColumnFraction).toBeLessThan(0.375);
    // ⚠️ **Inclusive since #458**, and the reason is the region rather than
    // the scenery: the search starts 40 % up the frame, and since the scenery
    // stands on the landform the strongest change is a near item whose lower
    // half runs off the bottom of that region — measured at exactly 0.4, the
    // region's own first row. A change found there is still inside it.
    expect(result.sceneryRowFraction).toBeGreaterThanOrEqual(0.4);
    expect(result.sceneryRowFraction).toBeLessThan(0.85);
  });

  /**
   * ⚠️ **#244's first criterion, measured in the driver rather than counted in
   * jsdom.** `three-renderer.test.ts` asserts that the belt holds six meshes
   * for five hundred items, which is a claim about a `Map`. This is the claim
   * about what the GPU was actually asked to do, and it is the one that would
   * have caught a per-item `Mesh` — a mistake that is invisible until a phone
   * is in hand, because it is correct in every other respect.
   */
  test('draws many items in at most one call per kind', async ({ harnessRun }) => {
    const result = await harness(harnessRun);

    expect(result.scatterKindCount).toBeGreaterThan(0);
    expect(result.scatterKindCount).toBeLessThanOrEqual(6);
    // The ratio is the point. A per-item mesh reads here as
    // `scatterItemCount` extra calls rather than a handful.
    expect(result.scatterItemCount).toBeGreaterThan(result.scatterKindCount * 4);
    // ⚠️ **A bound rather than an identity, since #367**, and a reviewer who
    // remembers `=== scatterKindCount` is reading the old file. A kind is drawn
    // across up to three meshes now, so the calls a frame spends on the scenery
    // are between the kinds it holds and {@link SCATTER_MESH_CEILING} — which
    // is still a constant, and is still a very long way below the item count.
    // The exact width of the belt is measured at each rung further down.
    const sceneryCalls = result.drawCallsWithScatter - result.drawCallsWithoutScatter;

    expect(sceneryCalls).toBeGreaterThanOrEqual(result.scatterKindCount);
    expect(sceneryCalls).toBeLessThanOrEqual(SCATTER_MESH_CEILING);
    // ⚠️ **The same ratio on a frame that was not prepared for it.** The two
    // counts above are measured back to back late in the run, with the scenery
    // removed from the second on purpose. `drawCallsPerFrame` is the **first**
    // frame the harness ever drew, of the whole scene, with no such
    // arrangement — and #268's review found it published and asserted by
    // nothing. {@link SCENE_DRAW_CALLS} is the scenery-free scene the test
    // above this one pins.
    expect(result.drawCallsPerFrame).toBe(SCENE_DRAW_CALLS + sceneryCalls);
  });
});

/**
 * The world has a light direction, and it reaches the screen — #286.
 *
 * ⚠️ **This is the only place the change can be observed at all.** `world.ts`
 * computes a sun and two intensities; `three-renderer.ts` turns them into an
 * `AmbientLight` and a `DirectionalLight` and mounts a `MeshLambertMaterial`
 * on everything with a form. Every one of those steps is asserted in jsdom
 * against objects that need no GL context — and **all of it passes for lamps
 * that were never added to the scene**, which is #240's named defect shape for
 * this epic arriving one more time. Only a shader can say whether a face is
 * lit, and only a browser has one.
 *
 * The probe is a single-coloured solid at the rider's own position, eight
 * metres from the camera, rendered once with it and once without, so the pixels
 * that changed are its silhouette and nothing else. At that range the fog takes
 * about a tenth of a percent across the whole object, so a brightness range
 * across it is shading or it is nothing.
 *
 * ⚠️ **It WAS the rider's own marker, until #349 made the rider a bicycle.** A
 * reviewer who remembers "a 0.9 m sphere" is reading the old file. The premise
 * every number here rests on is that the probe is **one colour**; a bicycle in
 * four of them reports a spread of 183 levels with the shading switched
 * entirely off, which is a measurement that has stopped meaning anything rather
 * than a criterion that has stopped holding. `game-harness.ts`
 * §`oneColourSolid` records why the bot's cone at the rider's position is the
 * substitute and why the bot's own marker, 120 m up the road, is not.
 */
test.describe('the world is lit, and can stop being — #286', () => {
  paysForTheLoad('?shadow-map', SHADOW_MAP_LOAD_BUDGET_MS);
  // Its first cases read the plain page too. Earlier describes have loaded it,
  // so on a green run this reads the memo for nothing; second, so that a hung
  // plain page never stops `?shadow-map` being paid for and measured.
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  test('finds the probe at both shadings, so the spreads mean something', async ({
    harnessRun,
  }) => {
    const result = await harness(harnessRun);

    // Non-vacuity first. A probe that fell off the bottom of the frame would
    // make every assertion below a comparison of two empty sets, and a spread
    // of zero would then read as "the lit world is flat" — which is the wrong
    // conclusion from the right number.
    expect(result.litMarkerPixels).toBeGreaterThan(200);
    expect(result.flatMarkerPixels).toBeGreaterThan(200);
    // The same object, drawn twice: the shading changes its colours, never its
    // silhouette. A large disagreement here would mean the two runs are not
    // looking at the same thing and nothing below could be compared.
    expect(Math.abs(result.litMarkerPixels - result.flatMarkerPixels)).toBeLessThan(
      result.litMarkerPixels * 0.05,
    );
  });

  test('gives one object a lit face and a shaded one — criterion 1', async ({ harnessRun }) => {
    const result = await harness(harnessRun);

    // ⚠️ **#286's first acceptance criterion in its own words**: *a form-giving
    // difference between a lit and an unlit face, not only a hue difference*.
    // The unlit scene this replaced reports a spread of about zero here, which
    // is the whole reason the number is worth reading.
    expect(result.litMarkerSpread).toBeGreaterThan(20);
    // And the brightest and darkest pixels of the probe really are the same
    // object seen at two angles, rather than two different objects: they share
    // a hue and differ in level, which is what a diffuse light does.
    const brighter = result.litMarkerBrightest;
    const darker = result.litMarkerDarkest;
    for (const channel of [0, 1, 2] as const) {
      expect(brighter[channel]).toBeGreaterThanOrEqual(darker[channel]);
    }
  });

  test('draws it flat at the floor rung — criterion 4', async ({ harnessRun }) => {
    const result = await harness(harnessRun);

    // ⚠️ **The rung is the answer #286 gives to #245**, and this is what says
    // it is a real one rather than a field nothing reads. `QualitySettings.
    // shading` at `'flat'` puts back exactly the `MeshBasicMaterial` the
    // renderer used before #286 — one colour over the whole object.
    //
    // Not zero: the probe is drawn over a fogged road and a sky, and a couple
    // of its edge pixels can land on a boundary the depth buffer resolves in
    // the object's favour. A handful of levels is that; twenty is shading.
    expect(result.flatMarkerSpread).toBeLessThan(4);
    // Stated as a ratio too, because the pair is the claim: whatever the
    // driver's own rounding does to either number, the lit one is a different
    // kind of number from the flat one.
    expect(result.litMarkerSpread).toBeGreaterThan(result.flatMarkerSpread * 5);
  });

  test('costs no extra draw call, whichever material is on', async ({ harnessRun }) => {
    const result = await harness(harnessRun);

    // Shading is a fragment cost. The lit and the unlit material are mounted
    // on the same meshes, so the swap must not change what the driver is asked
    // to do — a rung that split a mesh, or added a pass, would show up here
    // and nowhere else.
    expect(result.litDrawCalls).toBeGreaterThan(0);
    expect(result.litDrawCalls).toBe(result.flatDrawCalls);
  });

  test('mounts every belt’s unlit twin at the floor rung, the gate and its board too — #976', async ({
    harnessRun,
  }) => {
    const result = await harness(harnessRun);

    // Each belt's own swap is tested in jsdom (`three-renderer.test.ts`);
    // what calls them all is the view's `#applyShading`, which jsdom cannot
    // build with a context. So, on the whole frame at the start line: lit,
    // drawn meshes wear lit materials (the control — the read can see one)…
    expect(result.litShadedMaterials.length).toBeGreaterThan(0);
    // …and flat, not one does. A belt left out of `#applyShading` keeps its
    // lit material here: #970's review found the gate's and the board's out.
    expect(result.flatShadedMaterials).toEqual([]);
  });

  test('carries a real sun on the frame, derived from the route', async ({ harnessRun }) => {
    const result = await harness(harnessRun);
    const { sun } = result.world;

    // The harness route is at 51.5° N, so the sun is well up but not at the
    // zenith, and the two intensities are the ones `world.ts` solved. Read off
    // the published frame rather than recomputed, so a renderer handed a
    // different world would be visible here.
    expect(Math.hypot(sun.x, sun.y, sun.z)).toBeCloseTo(1, 6);
    expect(sun.y).toBeGreaterThan(0);
    expect(sun.ambient).toBeGreaterThan(0);
    expect(sun.direct).toBeGreaterThan(0);
    // The identity the unlit ground and road rest on: a horizontal surface
    // receives exactly one unit, so it renders at its own colour.
    expect(sun.ambient + sun.direct * sun.y).toBeCloseTo(1, 9);
  });

  /**
   * ⚠️ **What the shading costs, measured — and what the number does not say.**
   *
   * #286's third criterion asks for a frame-time figure *"from the browser gate
   * at minimum"*, and the owner's decision on the issue narrows it to a
   * **relative** one: the same scene and the same route, lit and flat. That is
   * what the harness measures, at one render scale, with the GPU flushed before
   * each clock is read.
   *
   * ⚠️ **No wall-clock budget is asserted, and a ratio is.** An absolute
   * millisecond threshold on a shared runner is a flaky gate, and a flaky gate
   * gets disabled — which would leave this epic with a performance claim nobody
   * re-runs, the exact defect #244's review found and #286 quotes back. A
   * **ratio** is dimensionless and survives the change of machine outright:
   * measured at 1.10 on the CI runner and 0.99 on a developer's laptop, both
   * against a noise floor under 2 % of the mean. {@link SHADING_CEILING} is
   * where the margin between those and the bound is argued.
   *
   * ⚠️ And it is a **headless Chromium**, on a software rasteriser in CI. ADR
   * 0008 D-2's rendering gate was waived rather than passed and #247 is
   * outstanding, so nothing here says a mid-range phone in a handlebar mount
   * can afford the shading. That is why the floor rung exists.
   */
  test('measures what the shading costs, rather than asserting it', async ({
    harnessRun,
  }, testInfo) => {
    // ⚠️ `?shadow-map`: the one case that also measures #426's shadow map,
    // folded in here because this is the case that already times rungs and
    // publishes them — and so that no other case pays for its frames.
    const result = await harness(harnessRun, '?shadow-map');

    expect(result.shadedFrames).toBeGreaterThanOrEqual(30);
    expect(result.litFrameMs).toBeGreaterThan(0);
    expect(result.flatFrameMs).toBeGreaterThan(0);
    expect(Number.isFinite(result.litFrameMs)).toBe(true);
    expect(Number.isFinite(result.flatFrameMs)).toBe(true);

    // ⚠️ **The noise floor is asserted to exist, because without it the pair
    // above is a number nobody can act on** — and a performance number nobody
    // can act on is what #286 quotes #244's review about. A run that reported
    // no spread at all between two identical measurements would mean the clock
    // is not measuring what it claims to.
    expect(result.frameMsNoise).toBeGreaterThan(0);
    // The gate itself. @see SHADING_CEILING
    expect(result.litFrameMs).toBeLessThan(result.flatFrameMs * SHADING_CEILING);

    const cost = result.litFrameMs - result.flatFrameMs;
    const measured =
      `lit ${result.litFrameMs.toFixed(3)} ms, flat ${result.flatFrameMs.toFixed(3)} ms, ` +
      `difference ${cost >= 0 ? '+' : ''}${cost.toFixed(3)} ms a frame, ` +
      `against a same-shading run-to-run spread of ${result.frameMsNoise.toFixed(3)} ms; ` +
      `${String(result.shadedFrames)} frames a measurement, same scene and route, ` +
      `render scale unchanged; ${LENT_FRAMES_NOTE}`;
    testInfo.annotations.push({ type: 'frame cost of the lighting', description: measured });
    // ⚠️ **And printed, not only annotated.** An annotation reaches the JSON
    // and HTML reports and **not the log**, which is the only artefact anybody
    // reads on a green run — so a number published solely there is a number
    // nobody re-runs, which is the failure #286 quotes #244's review about.
    // The list reporter prints a test's stdout beside its own line.
    console.log(`frame cost of the lighting — ${measured}`);

    // ------------------------------------------ the shadow map — #426
    //
    // ⚠️ **Published, not bounded.** A software rasteriser on a GPU-less runner
    // says nothing about a phone; `docs/validation/0002-android-shell-and-game.md`
    // Part T is what made the rung the stylised default (#547), on the tablet.
    // What is asserted is that there WAS a measurement — a shadow reached the
    // buffer — and exactly which calls the rung adds.
    const map = result.shadowMap;
    expect(map.measured).toBe(true);
    expect(map.shadowPixels).toBeGreaterThan(0);
    // #547, and #93's rule on the map rung: the SAME frame with the rider made
    // the ghost changes no pixel. `map.shadowPixels` above is its control — the
    // rider, in the same place, on the same rung, does cast.
    expect(map.ghostShadowPixels).toBe(0);
    expect(map.mapDrawCalls).toBe(map.contactDrawCalls + SHADOW_MAP_EXTRA_DRAW_CALLS);
    // And that its frames were timed, as the settlement's case does (#4900).
    expect(map.timedFrames).toBeGreaterThanOrEqual(15);
    expect(map.contactFrameMs).toBeGreaterThan(0);
    expect(map.mapFrameMs).toBeGreaterThan(0);
    const mapCost = map.mapFrameMs - map.contactFrameMs;
    const shadowMeasured =
      `contact ${map.contactFrameMs.toFixed(3)} ms (${String(map.contactDrawCalls)} calls, rider alone), ` +
      `shadow map ${map.mapFrameMs.toFixed(3)} ms (${String(map.mapDrawCalls)} calls), ` +
      `difference ${mapCost >= 0 ? '+' : ''}${mapCost.toFixed(3)} ms a frame, against a ` +
      `same-rung spread of ${map.noiseMs.toFixed(3)} ms; ${String(map.shadowPixels)} px darkened ` +
      `by the map under the rider alone; ${LENT_FRAMES_NOTE}`;
    testInfo.annotations.push({
      type: 'frame cost of the rider shadow map',
      description: shadowMeasured,
    });
    console.log(`frame cost of the rider shadow map — ${shadowMeasured}`);
  });

  /**
   * **No start-of-ride stall with the shadow map — #547.** Part T measured a
   * GPU frame of 4 950 ms in the first seconds of a ride on the map rung on
   * the Pixel Tablet. `game-harness.ts` §`rideStartProbe` draws the first
   * frames of a ride on that rung twice: at once, as before #547 — the control,
   * which must build programs inside those frames — and after `prepare`, as
   * `GameView` does now, which must build none.
   *
   * ⚠️ **Both halves are asserted, and neither is a phone.** No program is
   * linked in the prepared frames, and the prepared FIRST frame keeps under
   * half of what the control's first frame cost over the frames after it
   * (`ride-start.ts` §`prepareTookTheStall`). ⚠️ Until #997 it held the
   * slowest of ten prepared frames under a quarter of the control's first, and
   * flaked whenever one busy-runner frame met a fast control (120 ms against
   * 362). What the tablet pays at the start of a ride is validation 0002
   * Part T's to re-take.
   */
  test('builds no GPU program in the first frames of a ride on the shadow map rung — #547', async ({
    harnessRun,
  }, testInfo) => {
    const result = await harness(harnessRun, '?shadow-map');
    const start = result.rideStart;
    expect(start.measured, result.errors.join('; ')).toBe(true);
    // The control reproduces the stall's cause: the first frames build programs.
    expect(start.unpreparedLinks).toBeGreaterThan(0);
    // And `prepare` is where they went — not somewhere nobody measured.
    expect(start.linksInPrepare).toBeGreaterThanOrEqual(start.unpreparedLinks);
    expect(start.preparedLinks).toBe(0);
    // And every one of them linked — #4750: a program prepared for something
    // hidden is never drawn with, and three reports a failed one only then.
    expect(start.failedPrograms).toEqual([]);
    expect(start.preparedFrameMs).toHaveLength(start.unpreparedFrameMs.length);
    // And the first frame's COST went, not only its links: the prepared first
    // frame keeps under half the control's first-frame excess. Measured on this
    // machine, about 9 ms against 540. `rideStartProbe` says why links alone
    // were not enough; `ride-start.ts` why this is the excess and not the max.
    const preparedExcess = firstFrameExcess(start.preparedFrameMs);
    const controlExcess = firstFrameExcess(start.unpreparedFrameMs);
    expect(
      prepareTookTheStall(start.preparedFrameMs, start.unpreparedFrameMs),
      `prepared first-frame excess ${preparedExcess.toFixed(1)} ms against the control's ${controlExcess.toFixed(1)} ms`,
    ).toBe(true);
    const list = (values: readonly number[]) => values.map((each) => each.toFixed(1)).join(' / ');
    const measured =
      `without prepare: ${String(start.unpreparedLinks)} programs linked in the first ` +
      `${String(start.unpreparedFrameMs.length)} frames, ms ${list(start.unpreparedFrameMs)}; ` +
      `with prepare (${start.prepareMs.toFixed(1)} ms, ${String(start.linksInPrepare)} programs, ` +
      `KHR_parallel_shader_compile ${start.parallelCompile ? 'offered' : 'absent'}): ` +
      `${String(start.preparedLinks)} linked in those frames, ms ${list(start.preparedFrameMs)}; ` +
      `first-frame excess ${preparedExcess.toFixed(1)} ms against the control's ${controlExcess.toFixed(1)} ms`;
    testInfo.annotations.push({
      type: 'first frames of a ride on the shadow map',
      description: measured,
    });
    console.log(`first frames of a ride on the shadow map — ${measured}`);
  });

  /**
   * **What a presence check costs, with the renderer running** — #390's cost
   * criterion, and the combined figure rather than the check's own.
   * `game-harness.ts` §`presenceCostProbe` says how it is taken and what it
   * does not say; the short of it is that a headless Chromium on a software
   * rasteriser is not the Pixel Tablet #323's 24 ms p50 was taken on.
   *
   * ⚠️ **Published, not bounded**, for the shading measurement's reason. What
   * IS asserted is that the measurement is of something: the real sampler read
   * a whole grid off a real camera, and the frames were drawn.
   */
  test('what a presence check costs a frame, published beside #323’s 24 ms', async ({
    harnessRun,
  }, testInfo) => {
    const result = await harness(harnessRun, '?shadow-map');
    const cost = result.presenceCost;
    expect(cost.measured, `the presence probe did not run: ${cost.why}`).toBe(true);
    // 32 × 24: the sampler's own canvas, read back whole.
    expect(cost.cells).toBe(PRESENCE_GRID_COLUMNS * PRESENCE_GRID_ROWS);
    expect(cost.frameMs).toBeGreaterThan(0);
    expect(cost.frameWithSampleMs).toBeGreaterThan(0);
    expect(cost.sampleAloneMs).toBeGreaterThan(0);
    expect(Number.isFinite(cost.frameWithSampleMs - cost.frameMs)).toBe(true);

    const perSample = cost.frameWithSampleMs - cost.frameMs;
    // Two samples a check, one check every PRESENCE_CHECK_MILLISECONDS.
    const perSecond = (perSample * 2 * 1000) / PRESENCE_CHECK_MILLISECONDS;
    const measured =
      `renderer alone ${cost.frameMs.toFixed(3)} ms a frame, with one presence sample in every ` +
      `frame ${cost.frameWithSampleMs.toFixed(3)} ms (difference ` +
      `${perSample >= 0 ? '+' : ''}${perSample.toFixed(3)} ms), against a same-condition spread ` +
      `of ${cost.noiseMs.toFixed(3)} ms; a sample alone ${cost.sampleAloneMs.toFixed(3)} ms; at ` +
      `the production rate that is ${perSecond.toFixed(3)} ms of main thread a second, against ` +
      `#323's 24 ms p50 frame on the device floor (not this machine); the synthetic camera's ` +
      `pair read "${cost.observation}"`;
    testInfo.annotations.push({ type: 'frame cost of a presence check', description: measured });
    console.log(`frame cost of a presence check — ${measured}`);
  });

  /**
   * **A frozen source** — #516. A `<video>` whose source has stopped
   * delivering frames goes on drawing the last one, which used to read as a
   * still room and, fifteen seconds later, as nobody on the bike. Taken
   * through the REAL `videoLuminanceSampler` in a real engine, because the
   * frame marker it reads is a platform number no jsdom suite has: a
   * `canvas.captureStream(0)` never asked for a second frame must read
   * `unreadable`, and the same stream with a frame requested between the
   * samples — the control — must read `still`. The synthetic camera, which
   * IS delivering frames, must not be refused by the same guard.
   */
  test('a frozen source reads as unreadable, and a working camera does not', async ({
    harnessRun,
  }) => {
    const result = await harness(harnessRun, '?shadow-map');
    const cost = result.presenceCost;
    expect(cost.measured, `the presence probe did not run: ${cost.why}`).toBe(true);
    expect(cost.frozenObservation).toBe('unreadable');
    expect(cost.deliveringObservation).toBe('still');
    expect(cost.observation).not.toBe('unreadable');
  });
});

/**
 * The scenery is models, and they came from the files this repository commits —
 * #341, and ADR 0022 D-3 and D-7.
 *
 * ## Why this cannot be asserted anywhere else
 *
 * Nothing in the Vitest suite can open a `.glb` with a loader: `GLTFLoader`
 * reads a file over the network and hands its result to a `BufferGeometry`, and
 * jsdom has neither a server nor a GL context. `three-renderer.test.ts` asserts
 * what `prepareSceneryGeometry` does to a scene it is *handed* — the fit, the
 * base, the merge, the fallback — and every one of those assertions is green
 * against a build whose five committed models fail to parse, because a kind
 * that cannot be read keeps its primitive **on purpose**. That graceful
 * fallback is the right behaviour for a rider mid-ride and it is exactly what
 * makes a silent failure invisible, so this is where it is caught.
 */
test.describe('the scenery is models, not solids — #341', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  test('draws more geometry for every kind ADR 0022 gives a model', async ({
    harnessRun,
  }, testInfo) => {
    const result = await harness(harnessRun);

    // ⚠️ **Non-vacuity first.** A kind with no items in the probe frame draws
    // nothing under either condition, and "0 is not greater than 0" would read
    // as a model that failed to load rather than as a frame with no buildings
    // in it. Every kind has to be present before the comparison means anything.
    for (const kind of [...MODELLED_KINDS, PROCEDURAL_KIND]) {
      expect(result.sceneryInstances[kind], `${kind} in the probe frame`).toBeGreaterThan(0);
      expect(result.sceneryIndicesPlain[kind], `${kind} as a solid`).toBeGreaterThan(0);
    }

    for (const kind of MODELLED_KINDS) {
      expect(
        result.sceneryIndicesModelled[kind],
        `${kind} draws more geometry as a model than as a solid`,
      ).toBeGreaterThan(result.sceneryIndicesPlain[kind] ?? 0);
    }

    // ⚠️ **Published rather than bounded**, the same posture #286's shading
    // measurement takes: what a model costs the GPU is the number ADR 0022
    // §"What this costs" says is unmeasured, and the honest thing to do with a
    // figure taken from a software rasteriser on a desktop is to print it. A
    // ceiling written from it would be a device-floor claim this machine
    // cannot make — that is #247, and validation 0002 Part E.
    const measured = [...MODELLED_KINDS, PROCEDURAL_KIND]
      .map(
        (kind) =>
          `${kind} ${String(result.sceneryIndicesPlain[kind])} → ` +
          `${String(result.sceneryIndicesModelled[kind])}`,
      )
      .join(', ');
    const note = `vertex indices for one instance, as a solid → as a model: ${measured}`;
    testInfo.annotations.push({ type: 'geometry cost of the scenery models', description: note });
    console.log(`geometry cost of the scenery models — ${note}`);
  });

  test('leaves `post` exactly as it was, because a post has no silhouette to buy', async ({
    harnessRun,
  }) => {
    // ADR 0022 D-3, in the one place it can be observed rather than read: a
    // marker post 1.1 m tall and 14 cm across is the same handful of pixels
    // whether it is modelled or extruded, and a model would cost a manifest
    // row, bundle bytes inside the APK and a share of #245's instance budget.
    const result = await harness(harnessRun);

    expect(result.sceneryIndicesModelled[PROCEDURAL_KIND]).toBe(
      result.sceneryIndicesPlain[PROCEDURAL_KIND],
    );
  });

  test('still costs one draw call a kind, however much geometry a model carries', async ({
    harnessRun,
  }) => {
    // ⚠️ **#341's own warning, and the thing this change is most likely to
    // break without anybody seeing it**: *"Six packs of individually-drawn
    // models would multiply draw calls by the item count and undo #245's
    // budget entirely."* The belt merges every part of a model into one
    // geometry for exactly this, and the number below is #244's, unchanged.
    const result = await harness(harnessRun);
    const sceneryCalls = result.drawCallsWithScatter - result.drawCallsWithoutScatter;

    expect(sceneryCalls).toBeGreaterThanOrEqual(result.scatterKindCount);
    expect(sceneryCalls).toBeLessThanOrEqual(SCATTER_MESH_CEILING);
  });

  test('fetches the committed models and their two atlases, and nothing else', async ({
    harnessRun,
  }) => {
    // ⚠️ **#240's NFR-5 — *"makes no network request"* — was true until #341
    // because there was no file to declare one.** A glTF may name an external
    // resource by URI, and every City Kit building names exactly one: the
    // colour atlas its pack paints every building from. `scenery-models.ts`
    // answers every resource that is not one of ours with 68 bytes of
    // transparent PNG held in the bundle, and this is the only place that
    // policy can be observed from outside the code that implements it.
    //
    // ⚠️ **The atlas is now FETCHED where it used to be refused, and this
    // assertion changed shape with it — #366.** A reviewer who remembers
    // `expect(requested.filter(url => url.includes('colormap'))).toEqual([])`
    // is reading the old file. The buildings' colour is in that image, it is
    // sampled once at load and thrown away, and *"no texture reaches the GPU"*
    // is asserted further down against `gl.createTexture` rather than against
    // this request list. What has not changed at all is the claim that
    // actually protects a rider: nothing off this origin.
    //
    // The request list is collected before the page is opened rather than
    // after, because a request made during the load is one that is over by the
    // time a `page.evaluate` could look — and since #456 it is the list from
    // the same load every other case in this file reads, which `HarnessRun`
    // records for exactly this case.
    const { requested } = await harnessRun();

    // ⚠️ **Distinct URLs, because the harness deliberately loads twice**: once
    // for the measurement and once more to restore the models after the
    // control run that clears them. What is being asserted is *which* files a
    // page reaches for, not how many times it asks.
    const models = new Set(requested.filter((url) => url.endsWith('.glb')));
    const atlases = new Set(requested.filter((url) => url.includes('colormap')));

    // Eleven since #367 — two shapes for each of the four natural kinds and
    // three buildings; {@link SCATTER_MESH_CEILING} is the same arithmetic from
    // the renderer's end. And since #3287 the fifteen files folded in beside
    // them (`scenery-models.ts` §`STYLISED_FOLD_MODELS`): six buildings, and
    // three each of broadleaf, conifer and stone. Twenty-six requests at
    // load, for the same eleven meshes.
    expect(models.size).toBe(11 + 15);
    // Two atlases since #3287, one a City Kit: the suburban kit's, shared by
    // six buildings, and the commercial kit's, shared by three. Both are
    // served from this origin.
    expect(atlases.size).toBe(2);
    for (const atlas of atlases) {
      expect(atlas.startsWith(HARNESS_ORIGIN)).toBe(true);
    }
    // And nothing at all off this origin — the stronger statement, and the one
    // that survives somebody renaming the atlas.
    expect(requested.filter((url) => !url.startsWith(HARNESS_ORIGIN))).toEqual([]);
  });

  test('uploads only the logo texture to the GPU, however the colour got there — #366, #966', async ({
    harnessRun,
  }) => {
    // ⚠️ **#366's fourth criterion, and the only way to make it.** The atlas is
    // fetched above; a renderer that kept the `Texture` and bound it would draw
    // an identical frame, at an identical draw-call count, with an identical
    // vertex buffer, and every other assertion in this file would stay green.
    // `gl.createTexture` is the one thing it could not avoid.
    const result = await harness(harnessRun);

    // ⚠️ **The instrument first.** A zero that was always going to be a zero is
    // not evidence: a counter patched onto the wrong prototype, or a probe body
    // that never ran, reports the same difference. three allocates four
    // textures of its own before it draws anything at all — one for each
    // sampler kind its default uniforms declare — so that is what a working
    // counter sees, and it is subtracted rather than asserted against.
    expect(result.texturesBaseline).toBeGreaterThan(0);
    // ⚠️ **An allowlist of ONE since #966**, and a reviewer who remembers
    // `toBe(0)` here is reading the old file: the start gate carries the
    // wordmark in the stylised world too (the owner's ruling), and the
    // wordmark is a picture. Everything else stays colour without a texture —
    // the atlas above still never reaches the GPU.
    expect(result.texturesCreated).toBe(1);
    // WHICH one: every 2D image handed to the GPU while a view first drew the
    // gate is the wordmark's 1024 × 128 (`tools/brand/game-wordmark.ts`)…
    const textures = result.stylisedTextures;
    expect(textures.measured).toBe(true);
    expect(textures.created).toBe(1);
    expect(textures.uploads.length).toBeGreaterThan(0);
    expect(new Set(textures.uploads)).toEqual(new Set(['1024x128']));
    // …and the control: the same frames with the boards off upload nothing at
    // all, so the one texture is the wordmark's and only the wordmark's.
    expect(textures.controlCreated).toBe(0);
    console.log(
      `#966: the stylised world uploads ${String(textures.created)} texture ` +
        `(${textures.uploads.join(', ')}); with the boards off, ${String(textures.controlCreated)}`,
    );
  });

  test('draws the wordmark on the start and finish gates and on a billboard, and nothing with them off — #966, #978', async ({
    harnessRun,
  }) => {
    const { logos } = await harness(harnessRun);
    expect(logos.measured).toBe(true);
    console.log(
      `#966 (stylised): the gate's board ${String(logos.gateLettering)} of ${String(logos.stripPixels)} ` +
        `lettering (off ${String(logos.gateLetteringOff)}); the billboard's ${String(logos.billboardLettering)} ` +
        `(off ${String(logos.billboardLetteringOff)}); ${String(logos.gateBoards)} board(s) at the gate, ` +
        `${String(logos.billboardBoards)} at the billboard, +${String(logos.calls)} call; ` +
        `strip means ${logos.gateMean.join('/')} and ${logos.billboardMean.join('/')}; ` +
        `#978: the finish gate's board ${String(logos.finishLettering)} (off ` +
        `${String(logos.finishLetteringOff)}), ${String(logos.finishBoards)} board(s), mean ${logos.finishMean.join('/')}`,
    );
    expectWordmarkRead(logos);
  });

  test('draws the wordmark the right way up, and a turned one reads turned — #966', async ({
    harnessRun,
  }) => {
    const { logos } = await harness(harnessRun);
    expect(logos.measured).toBe(true);
    expectWordmarkUpright(logos);
  });
});

/**
 * The rider is a bicycle, and it pedals — #349.
 *
 * ⚠️ **This is the only gate in the repository that can see the pedalling
 * reach a screen.** `bicycle.test.ts` says what the crank angle means,
 * `three-renderer.test.ts` says the renderer writes it into a matrix, and
 * `GameView.test.tsx` says a live cadence produces one — and all three are
 * satisfied by a renderer that draws none of it. That is #240's named defect
 * shape for this epic: *"geometry that is computed, asserted in jsdom, and
 * never drawn"*.
 *
 * ⚠️ **What it deliberately does not claim.** Not that the bicycle *looks*
 * right: there is no reference image, ADR 0009 forbids deriving one from
 * another product, and the measurements below are counts of pixels that
 * changed rather than a comparison with anything. And nothing about a phone —
 * #349's fourth criterion asks for a re-measurement against #246's baseline on
 * the device, and `docs/validation/0002-android-shell-and-game.md` Part K is
 * the procedure for it, with its result table empty.
 *
 * ⚠️ **And it cannot tell the crankset from the legs**, which was measured
 * rather than reasoned about: with `cranks.rotation.x` left unset — the legs
 * still following the angle — this gate stays **green**, because the legs alone
 * move more than enough pixels. What it says is that *the pedalling reaches the
 * screen*, which is the claim no other file can make; that the crankset itself
 * turns is `three-renderer.test.ts` §"turns the crankset by the angle the frame
 * carries", where it is read straight off the mesh.
 */
test.describe('the rider pedals, and it reaches the screen — #349', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  test('changes what is on the screen when the cranks turn', async ({ harnessRun }, testInfo) => {
    const result = await harness(harnessRun);

    // The control first: two draws of the identical frame differ nowhere. Read
    // before the claim, because without it every number below could be noise.
    expect(result.crankStillPixels).toBe(0);
    expect(result.crankTurnPixels).toBeGreaterThan(0);
    // And it is a rider's worth of change rather than a stray pixel or two:
    // the legs and the crankset are a real share of the silhouette the shading
    // measurement already found.
    expect(result.riderPixels).toBeGreaterThan(0);
    expect(result.crankTurnPixels).toBeGreaterThan(result.riderPixels * 0.05);
    const measured =
      `a quarter turn moves ${String(result.crankTurnPixels)} px of a ` +
      `${String(result.riderPixels)} px rider; the same angle twice moves ` +
      `${String(result.crankStillPixels)}`;
    testInfo.annotations.push({ type: 'what the pedalling moves', description: measured });
    // ⚠️ **And printed, not only annotated**, for the reason the shading
    // measurement above gives: an annotation reaches the JSON and HTML reports
    // and not the log, and the log is the only artefact anybody reads on a
    // green run.
    console.log(`what the pedalling moves — ${measured}`);
  });

  test('carries its legs with it when it moves without pedalling', async ({
    harnessRun,
  }, testInfo) => {
    // ⚠️ **The gate the test above is blind to by construction**, and the
    // reason it is here is worth stating: every other probe on this page holds
    // the rider's position fixed and varies its crank angle, which is the half
    // a pose cache keyed on the angle gets right. The leg matrices are written
    // in **world** space, so they go stale when the rider moves as readily as
    // when the cranks turn — and `advanceCrank` returns the angle unchanged
    // whenever no cadence is being reported, which is every frame of every
    // power-only ride. Caught in review of #366–#368 after the limbs moved out
    // of a `Group` carrying the world transform and into an `InstancedMesh`
    // that does not.
    const result = await harness(harnessRun);

    // The control first, for the reason the crank control is read first: the
    // rider genuinely moved, so the zero below is a renderer that followed.
    expect(result.riderMovePixels).toBeGreaterThan(0);
    expect(result.riderLeftBehindPixels).toBe(0);
    const measured =
      `moving the rider 1 m across the road without pedalling moves ` +
      `${String(result.riderMovePixels)} px, and leaves ` +
      `${String(result.riderLeftBehindPixels)} px behind`;
    testInfo.annotations.push({
      type: 'what a move without pedalling moves',
      description: measured,
    });
    console.log(`what a move without pedalling moves — ${measured}`);
  });

  test('costs four draw calls rather than the twenty its parts would', async ({ harnessRun }) => {
    const result = await harness(harnessRun);

    // #240's NFR-2. `bicycle.ts` describes about two dozen solids, and a mesh
    // apiece would cost four times what all the scenery costs for the one
    // object in the middle of the frame.
    expect(result.drawCallsWithoutScatter).toBe(SCENE_DRAW_CALLS);
    expect(result.markerKinds).toContain('rider');
  });
});

/**
 * The scenery is painted in the colours its own models carry — #366.
 *
 * ⚠️ **This is the only gate that can see the colours reach a screen.**
 * `scenery-palette.test.ts` says what colours the committed bytes hold, and it
 * says it with a reader that shares no line with the renderer — which is what
 * makes it evidence about the *files*. It is satisfied in full by a renderer
 * that parses every one of them and then draws the world in one flat colour a
 * kind, because nothing in jsdom can construct a `WebGLRenderer` at all. What
 * is asserted below is what a driver actually put on the screen.
 *
 * ⚠️ **What it deliberately does not claim.** Not that the world looks *right*:
 * there is no reference image and ADR 0009 forbids deriving one from another
 * product. The assertions are about which channel leads in a pixel, which is a
 * property a flat-coloured world provably cannot have and a correct one
 * provably must.
 */
test.describe('the scenery carries its own colours — #366', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  test('draws a broadleaf tree with a trunk that is not its canopy', async ({
    harnessRun,
  }, testInfo) => {
    // ⚠️ **The red count is the whole criterion.** One colour per kind was the
    // world before #366 and for a broadleaf tree that colour was `0x3f6b33`, a
    // green: every pixel of every tree was green-dominant and no arrangement of
    // lighting could make one lead on red. `woodBark` is (0.886, 0.514, 0.341),
    // which is red-dominant — so a trunk drawn from the model's own values
    // cannot be missed and a trunk drawn from ours cannot be mistaken for one.
    const result = await harness(harnessRun);

    expect(result.treeGreenPixels).toBeGreaterThan(0);
    expect(result.treeRedPixels).toBeGreaterThan(0);
    // A trunk rather than a stray pixel of dither at the silhouette's edge.
    expect(result.treeRedPixels).toBeGreaterThan(20);
    const measured =
      `a broadleaf tree covers ${String(result.treeRedPixels)} red-leading px ` +
      `and ${String(result.treeGreenPixels)} green-leading px`;
    testInfo.annotations.push({ type: 'the tree the pack draws', description: measured });
    console.log(`the tree the pack draws — ${measured}`);
  });

  test('draws a building in the colours its atlas carries', async ({ harnessRun }, testInfo) => {
    // #366's second criterion. The atlas gives it a green roof (66, 172, 124)
    // and slate walls (95, 100, 124), so both a green-leading and a
    // blue-leading pixel exist. The flat colour it had before #366 is
    // `0xa8968a`, which is red-leading, so **neither** does — and a building
    // drawn in that colour fails both of these at once rather than one.
    const result = await harness(harnessRun);

    expect(result.buildingGreenPixels).toBeGreaterThan(20);
    expect(result.buildingBluePixels).toBeGreaterThan(20);
    const measured =
      `a building covers ${String(result.buildingGreenPixels)} green-leading px ` +
      `and ${String(result.buildingBluePixels)} blue-leading px`;
    testInfo.annotations.push({ type: 'the building the atlas paints', description: measured });
    console.log(`the building the atlas paints — ${measured}`);
  });
});

/**
 * Each kind is drawn as several shapes, and what that costs — #367.
 *
 * ⚠️ **The measurement half of the issue, and it is the half the issue is
 * actually about.** *"Draw calls go from 5 to roughly 15–20. That is #240's
 * NFR-2… So this issue is not 'add as many variants as look nice'. It is: pick
 * a number, measure what it costs on the device floor, and put the number where
 * the ladder can see it."*
 *
 * The number is picked in `scenery-models.ts` §`MAXIMUM_SCENERY_VARIANTS`, the
 * ladder sees it in `quality.ts` §`QualitySettings.sceneryVariants`, and what
 * the belt actually submits is measured here and printed. ⚠️ **The device floor
 * is still not this**: `docs/validation/0002-android-shell-and-game.md` Part M
 * is the procedure for that, with its result table empty, exactly as Part H's
 * was left by #341.
 */
test.describe('a kind is drawn as several shapes, and it is measured — #367', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  test('draws each of a kind’s variants as a different shape', async ({ harnessRun }) => {
    // ⚠️ **Per variant, which no other measurement here can say.** A belt that
    // had quietly collapsed every variant onto one geometry would hold the
    // right number of meshes, spend the right number of draw calls and draw the
    // world #367 exists to replace. Two equal index counts are two variants
    // drawing the same thing.
    const result = await harness(harnessRun);

    for (const [kind, counts] of Object.entries(result.variantIndices)) {
      if (!(MODELLED_KINDS as readonly string[]).includes(kind)) {
        // ADR 0022 D-3 leaves `post` a cylinder, and #460's eight structures
        // are built from numbers as one shape each: every slot is the same.
        continue;
      }
      const drawn = counts.filter((count) => count > 0);

      expect(drawn.length, `${kind} slots drawn`).toBeGreaterThan(0);
      expect(new Set(drawn).size, `${kind} distinct shapes`).toBeGreaterThan(1);
    }
  });

  test('spends a bounded number of draw calls, and fewer as the ladder drops', async ({
    harnessRun,
  }, testInfo) => {
    const result = await harness(harnessRun);
    const [atThree, atTwo, atOne] = result.sceneryCallsByVariants;

    // The ceiling first, which is the budget this issue is required to state.
    expect(atThree).toBeGreaterThan(0);
    expect(atThree).toBeLessThanOrEqual(SCATTER_MESH_CEILING);
    // ⚠️ **And it is a real ceiling rather than a generous one**: the frame
    // measured carries an item in every slot of every kind, so this IS the
    // whole belt rather than whatever one stretch of road happened to hold.
    expect(atThree).toBe(SCATTER_MESH_CEILING);
    // The ladder does something, and it never goes back up.
    //
    // ⚠️ **This is evidence about the BELT and about `setQuality`'s call to it,
    // and not about `QUALITY_LADDER`'s own numbers.** The harness sets
    // `sceneryVariants` directly at each of three counts rather than reading a
    // rung, which was measured rather than assumed: changing the ladder's
    // middle rung to the ceiling leaves this test green, and deleting
    // `setQuality`'s `setVariants` call turns it red. The ladder's own table is
    // `quality.test.ts` §"gives one up on the same rung as the first scenery
    // step", and the two together are the claim.
    expect(atTwo).toBeLessThan(atThree ?? 0);
    expect(atOne).toBeLessThan(atTwo ?? 0);
    // One shape a kind is what #244 spent, which is the floor rung's cost —
    // six then, and fourteen since #460 added eight kinds of one shape each.
    expect(atOne).toBe(14);

    const measured =
      `scenery draw calls at 3, 2 and 1 shapes a kind: ` +
      `${String(atThree)}, ${String(atTwo)}, ${String(atOne)}; the rest of the scene is ` +
      `${String(SCENE_DRAW_CALLS)}`;
    testInfo.annotations.push({ type: 'what the variants cost', description: measured });
    // ⚠️ **Printed as well as annotated**, for the reason the shading
    // measurement gives: an annotation reaches the JSON and HTML reports and
    // not the log, and the log is the only artefact anybody reads on a green
    // run.
    console.log(`what the variants cost — ${measured}`);
  });
});

/**
 * A building by its setting, more trees, and a tint — #3287, read back off the
 * drawing buffer, with the models alone as the control
 * (`three-renderer.ts` §`setStylisedFolds`).
 *
 * jsdom holds everything up to the instance attribute
 * (`stylised-folds.test.ts`). What only a driver can say is that the vertex
 * rule compiled and folds: without it every instance of a mesh draws ALL its
 * shapes through each other, and every count there is unmoved.
 */
test.describe('the stylised world’s shapes by setting — #3287', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  test('draws a suburban and a commercial lot as shapes of their own, and not the Kenney building through them', async ({
    harnessRun,
  }, testInfo) => {
    const result = await harness(harnessRun);
    const { settings, control } = result.stylisedFolds;
    const measured =
      `a lot drawn alone, pixels/green-leading — rural ${String(settings.rural.pixels)}/${String(settings.rural.green)}, ` +
      `suburban ${String(settings.suburban.pixels)}/${String(settings.suburban.green)}, ` +
      `commercial ${String(settings.commercial.pixels)}/${String(settings.commercial.green)}; ` +
      `with the models alone ${String(control.settings.rural.pixels)}/${String(control.settings.rural.green)}, ` +
      `${String(control.settings.suburban.pixels)}/${String(control.settings.suburban.green)}, ` +
      `${String(control.settings.commercial.pixels)}/${String(control.settings.commercial.green)}`;
    testInfo.annotations.push({ type: 'a building by its setting', description: measured });
    console.log(`#3287 a building by its setting — ${measured}`);

    // Rural is the building the mesh always had, whose roof is green (#366).
    expect(settings.rural.green).toBeGreaterThan(200);
    // Each of the others is drawn, and is a different silhouette.
    for (const setting of ['suburban', 'commercial'] as const) {
      expect(settings[setting].pixels, setting).toBeGreaterThan(2_000);
      expect(settings[setting].pixels, setting).not.toBe(settings.rural.pixels);
    }
    expect(settings.suburban.pixels).not.toBe(settings.commercial.pixels);
    // ⚠️ **And the rural roof is not in the commercial one.** That mesh's
    // commercial building (`building-e`) is white with one small awning,
    // where the rural house is under a green roof — so green there is the
    // rural house drawn through it: a fold that did not fold. (The suburban
    // house, `building-type-l`, has a green roof of its own, and is told
    // apart by its silhouette alone.) A fold that folds nothing draws all
    // three shapes on every lot, and all three counts above are then one.
    expect(settings.commercial.green).toBeLessThan(settings.rural.green / 4);
    // The control: with the models alone, a lot of any setting is the Kenney building.
    expect(control.settings.rural).toEqual(settings.rural);
    expect(control.settings.suburban).toEqual(settings.rural);
    expect(control.settings.commercial).toEqual(settings.rural);
  });

  test('draws two shrubs of one shape in the two tints of where they stand', async ({
    harnessRun,
  }, testInfo) => {
    const result = await harness(harnessRun);
    const { lighter, darker, ratio } = result.stylisedFolds.tint;
    const colour = (pixel: readonly number[]): string =>
      pixel
        .slice(0, 3)
        .map((channel) => channel.toFixed(0))
        .join('/');
    const measured =
      `the lighter ${colour(lighter)}, the darker ${colour(darker)}; ` +
      `the tints leave ${(ratio * 100).toFixed(0)} % of the green, linear`;
    testInfo.annotations.push({ type: 'a seeded tint', description: measured });
    console.log(`#3287 a seeded tint — ${measured}`);

    // The pair was picked to be far apart: at least a tenth of the green.
    expect(ratio).toBeLessThan(0.9);
    // And it reaches the screen: the darker shrub's green is lower by about
    // what the tints say, read through the display's curve (a 2.2 power).
    const drawn = (darker[1] ?? 0) / (lighter[1] ?? 1);
    expect(drawn).toBeLessThan(0.985);
    expect(drawn).toBeGreaterThan(Math.pow(ratio, 1 / 2.2) - 0.06);
    expect(drawn).toBeLessThan(Math.pow(ratio, 1 / 2.2) + 0.06);
  });

  test('tints a conifer its mesh draws beside other shapes, through the batch’s colours', async ({
    harnessRun,
  }, testInfo) => {
    // A conifer's mesh holds three shapes, so it is a `BatchedMesh`, whose
    // instances are tinted through its colour table and not the attribute a
    // shrub's are. Both trees here are `tree_pineTallA`: one shape, two tints.
    const result = await harness(harnessRun);
    const { lighter, darker, ratio } = result.stylisedFolds.batchedTint;
    const colour = (pixel: readonly number[]): string =>
      pixel
        .slice(0, 3)
        .map((channel) => channel.toFixed(0))
        .join('/');
    const measured =
      `the lighter conifer ${colour(lighter)}, the darker ${colour(darker)}; ` +
      `the tints leave ${(ratio * 100).toFixed(0)} % of the green, linear`;
    testInfo.annotations.push({ type: 'a seeded tint on a batched kind', description: measured });
    console.log(`#3287 a seeded tint on a batched kind — ${measured}`);

    expect(lighter[1]).toBeGreaterThan(0);
    expect(ratio).toBeLessThan(0.9);
    const drawn = (darker[1] ?? 0) / (lighter[1] ?? 1);
    expect(drawn).toBeLessThan(0.985);
    expect(drawn).toBeGreaterThan(Math.pow(ratio, 1 / 2.2) - 0.06);
    expect(drawn).toBeLessThan(Math.pow(ratio, 1 / 2.2) + 0.06);
  });

  test('adds no draw call, and submits each item’s own shape and no other', async ({
    harnessRun,
  }, testInfo) => {
    const result = await harness(harnessRun);
    const { triangles, calls, control, drawnAs } = result.stylisedFolds;
    // What each item is drawn as, off the committed bytes: with the files
    // beside the models, and with the models alone.
    const own = drawnAs.reduce((sum, each) => sum + stylisedModelTriangles(each.shape), 0);
    const alone = drawnAs.reduce((sum, each) => sum + stylisedModelTriangles(each.model), 0);
    const measured =
      `the frame of one item a slot a kind: ${String(control.triangles)} triangles of scenery in ` +
      `${String(control.calls)} draw calls with the models alone, ${String(triangles)} in ` +
      `${String(calls)} with #3287's shapes beside them; its ${String(drawnAs.length)} modelled ` +
      `items are ${String(own)} triangles as the shapes they are, ${String(alone)} as the models`;
    testInfo.annotations.push({ type: 'what the shapes cost', description: measured });
    console.log(`#3287 what the shapes cost — ${measured}`);

    // Not one draw call: the belt's whole width, as it was (#367).
    expect(control.calls).toBe(SCATTER_MESH_CEILING);
    expect(calls).toBe(control.calls);
    // The frame holds every kind of shape: a file beside a model, and both
    // settings' buildings among them.
    const drawn = new Set(drawnAs.map((each) => each.shape));
    expect(drawnAs.some((each) => each.shape !== each.model)).toBe(true);
    for (const kit of [
      ['building-type-l', 'building-type-p', 'building-type-q'],
      ['building-e', 'building-g', 'building-h'],
    ]) {
      expect(kit.some((building) => drawn.has(building))).toBe(true);
    }
    // ⚠️ **Each item submits the ONE shape it is.** The difference from the
    // models alone is exactly the difference between the files, item by
    // item — where the fold this replaced submitted every shape a mesh held,
    // three houses for a house.
    expect(control.triangles).toBeGreaterThan(0);
    expect(triangles - control.triangles).toBe(own - alone);
  });
});

/**
 * The rider's back — #623: the luma variance of `game-harness.ts` §`kitProbe`'s
 * 17 × 17 square, 8-bit, as the product draws the kit and with the kit in its
 * own mean colour.
 *
 * Measured on 2026-09-28 in this Chromium: **1 226** with the kit and **6.4**
 * in its mean colour. The floor, **200**, is thirty times the control and a
 * sixth of the product; the ceiling, **5 000**, four times the product — so a
 * kit drawn in a sixth of its contrast is red, and so is one drawn as a
 * checkerboard.
 */
const KIT_VARIANCE_FLOOR = 200;
const KIT_VARIANCE_CEILING = 5_000;
/**
 * The kit's own colour on the back, bounded both ways, 8-bit sRGB means of
 * the same square: the accent is a dark teal, so green and blue lead red
 * (measured 120 and 118 against 84, the white mark and the skin of the arms
 * in the square with it), and nothing is washed out or black.
 */
const KIT_HUE_MARGIN = 20;
const KIT_BRIGHTEST = 190;
const KIT_DARKEST = 40;
/**
 * #368 on the textured body: each pair of the three backs at least this far
 * apart in their furthest channel. Measured 70 (rider and bot), 52 (rider and
 * ghost) and 33 (bot and ghost) on #742's first head, and 72, 36 and 92 since
 * the pacer and the ghost wear `PACER_KIT`; #624's fork holds 30 on the paint, and the
 * back is held to 25 because the kit's white mark and the skin in the square
 * are tinted too, which pulls the three together.
 */
const KIT_TINTS_APART = 25;

/**
 * #623's second half: the rider's back in the CHOSEN kit colour (magenta,
 * `game-harness.ts` §`KIT_PROBE_CHOICE`), 8-bit sRGB means of `kitProbe`'s
 * square, in bytes, bounded both ways. Measured on 2026-09-28 in this
 * Chromium: 167.9, 97.8, 119.9 — red over green by 70.0 and blue over green
 * by 22.1 (the white mark and the skin in the square pull both in). The same
 * frame in the house kit read 83.6, 120.3, 117.6: red UNDER green by 36.7, so
 * a renderer that ignored the choice fails the first floor by over 70 bytes.
 */
const CHOSEN_BACK_RED_OVER_GREEN = { floor: 35, ceiling: 120 } as const;
const CHOSEN_BACK_BLUE_OVER_GREEN = { floor: 10, ceiling: 60 } as const;
/** The control's own ceiling: the house teal's green over its red (36.7 measured). */
const HOUSE_BACK_GREEN_OVER_RED_CEILING = 80;

/**
 * #368's hues, which #742's review found a multiplier over the teal house kit
 * had taken away with every assertion green — the stylised silhouettes' own
 * ratios, bounded both ways. @see the case "draws each of the three in its own
 * colour"
 */
const BOT_RED_OVER_GREEN = { floor: 1.3, ceiling: 4 } as const;
const GHOST_BLUE_OVER_GREEN = { floor: 1.5, ceiling: 6 } as const;
/** The rider's own teal silhouette, in bytes of green over red. */
const RIDER_GREEN_OVER_RED = { floor: 30, ceiling: 100 } as const;
/**
 * The same two hues on the realistic rider's BACK (`kitProbe`'s square), in
 * bytes, bounded both ways. Measured in this Chromium: the bot's red over its
 * green 24.1 with #623's `PACER_KIT` and 17.6 on #742's first head, whose teal
 * jersey under the orange had green leading red (the white mark and the skin
 * in the square are tinted too, which is why the gap is narrow); the ghost's
 * blue over its green 53.5, and 7.3 on that head.
 *
 * ⚠️ **Re-measured for #4356, since #4203 (#968) put the owner's mark on the
 * jersey.** The red came mostly from the mark: two white chevrons, which the
 * orange tint turned orange. The mark is now the owner's shield in its own
 * colours, and the jersey under it is `PACER_KIT`'s blue times the orange,
 * which is near black. So the bot's back reads 6.30 red over green in this
 * Chromium on a Mac and 6.73 on the CI runner, identical on a re-run. The
 * failure the floor is there for is #742's, the bot wearing the rider's teal
 * kit under its orange (`three-renderer.ts` §`RIDER_KITS` with `bot:
 * HOUSE_KIT`). On the new kit that reads 1.86. The floor is **4**, between the
 * two. The bot untinted reads −31.0. The ceiling is unchanged. The ghost's
 * blue over its green reads 38.1 on the new kit, inside its bounds.
 */
const BACK_BOT_RED_OVER_GREEN = { floor: 4, ceiling: 45 } as const;
const BACK_GHOST_BLUE_OVER_GREEN = { floor: 30, ceiling: 90 } as const;

/**
 * The bot and the ghost are bicycles, and a rider can still tell them apart —
 * #368.
 *
 * ⚠️ **What this gate can say about #93's third criterion, and what it
 * cannot.** It can say that the three are drawn in measurably different
 * colours, at the same place, in the same frame — which is the property that
 * had to be *re-established* once the shape stopped doing the work. It cannot
 * say that a rider glancing at a handlebar-mounted phone in sunlight tells them
 * apart, which is what that criterion is actually about:
 * `docs/validation/0002-android-shell-and-game.md` Part N is the procedure, at
 * 10 m, 50 m and 200 m, and its result table is empty.
 */
test.describe('the pacer and the ghost are bicycles — #368', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  test('costs no draw call at all for the two that were solids', async ({ harnessRun }) => {
    // ⚠️ **The direction nobody expects.** #349 drew one bicycle in three calls
    // and left the bot a cone and the ghost an octahedron at one apiece; #368
    // instances all three riders into the same three meshes. So the frame was
    // five calls where it had been six, and a ghost would add none. (Six again
    // since #426's contact shadow — ONE call for however many riders cast
    // one, and the ghost casts none, so a ghost still adds nothing.)
    const result = await harness(harnessRun);

    expect(result.drawCallsWithoutScatter).toBe(SCENE_DRAW_CALLS);
    expect(result.markerKinds).toContain('rider');
    expect(result.markerKinds).toContain('bot');
  });

  test('draws each of the three in its own colour', async ({ harnessRun }, testInfo) => {
    // ⚠️ **Each drawn alone, at the same place, on the same frame**, so the
    // only thing that can differ between the three is the tint. Drawing them
    // together would measure whichever happened to be in front.
    const result = await harness(harnessRun);
    const { rider, bot, ghost } = result.riderMeanColour;

    for (const [kind, pixels] of Object.entries(result.riderSilhouettePixels)) {
      // Non-vacuity: a mean over nothing is `NOWHERE`, and three of those are
      // identical — which would satisfy nothing below and is worth saying so.
      expect(pixels, `${kind} silhouette`).toBeGreaterThan(50);
    }
    const key = (pixel: Pixel | undefined) => (pixel ?? []).slice(0, 3).join(',');
    const measured = `mean silhouette colour — rider ${key(rider)}, bot ${key(bot)}, ghost ${key(ghost)}; silhouettes ${Object.entries(
      result.riderSilhouettePixels,
    )
      .map(([kind, pixels]) => `${kind} ${String(pixels)} px`)
      .join(', ')}, rider 0.4 m under the road ${String(result.riderBuriedPixels)} px`;
    // ⚠️ **Printed before the assertions rather than after them**, so a red run
    // reports the colours it actually read. Every other measurement in this
    // file logs on the way out, and every one of them is silent on the run
    // where somebody most wants the number.
    testInfo.annotations.push({ type: 'telling the three apart', description: measured });
    console.log(`telling the three apart — ${measured}`);

    expect(new Set([key(rider), key(bot), key(ghost)]).size).toBe(3);

    // ⚠️ **#455: the probe stands the riders ON the road.** It used the camera
    // pose's height, which on this 5 % route is 0.4 m under the tarmac 8 m on,
    // so every mean below was taken over a bicycle whose wheels and lower frame
    // were inside the road. The control is that placement, drawn in the same
    // run: the rider on the tarmac shows clearly more of itself than the rider
    // buried in it — which is what says the colours are the whole bicycle's.
    expect(result.riderBuriedPixels).toBeGreaterThan(50);
    expect(result.riderSilhouettePixels['rider'] ?? 0).toBeGreaterThan(
      result.riderBuriedPixels * 1.1,
    );

    // ⚠️ **Three of them being different is not the claim; each PAIR being
    // told apart is, and the two pairs are told apart by different
    // properties.** That is a finding rather than a design, and it falls out of
    // `instanceColor` multiplying: a tint can only ever darken the kit it
    // multiplies, so no tint can wash a kit out into a pale grey. What is
    // available is hue and value, and they land on the pairs differently.
    //
    // ⚠️ **Since #623 a tint multiplies the kit its KIND wears**
    // (`three-renderer.ts` §`RIDER_KITS`): the rider wears the teal house kit,
    // the pacer and the ghost the blue `PACER_KIT` they were told apart in.
    // Orange times TEAL was near-black with green over red (#742's review: 7,9,1
    // where main drew 20,11,5) while every assertion here stayed green, because
    // the only one about the bot's hue was red over BLUE.
    //
    // **Bot against the other two: HUE.** Its orange is the only tint that
    // suppresses blue, so it is the only one of the three whose red channel
    // leads — over blue AND over green, which is what "orange" says and the
    // first of these alone did not. Stated as orderings and ratios for the
    // reason the rest of this file uses them — every step between a colour and
    // a read-back byte is monotone per channel, so an ordering survives where a
    // value does not.
    expect(bot?.[0] ?? 0).toBeGreaterThan(bot?.[2] ?? 255);
    // Red over green, bounded both ways: main drew 20 over 11, a ratio of 1.8;
    // teal under the tint read 7 over 9. At least 1.3 and at most 4, so a bot
    // gone green is red and so is one gone to a pure red.
    expect(bot?.[0] ?? 0).toBeGreaterThan((bot?.[1] ?? 255) * BOT_RED_OVER_GREEN.floor);
    expect(bot?.[0] ?? 255).toBeLessThan((bot?.[1] ?? 0) * BOT_RED_OVER_GREEN.ceiling);
    expect(rider?.[2] ?? 0).toBeGreaterThan(rider?.[0] ?? 255);
    // The rider's teal house kit (#623), bounded both ways: 12,59,56 measured,
    // green over red by 47. A kit left unwritten per instance is black under
    // the rider's white tint and read 8,22,22 — which every ordering here and
    // the value ratios below passed.
    expect((rider?.[1] ?? 0) - (rider?.[0] ?? 255)).toBeGreaterThan(RIDER_GREEN_OVER_RED.floor);
    expect((rider?.[1] ?? 255) - (rider?.[0] ?? 0)).toBeLessThan(RIDER_GREEN_OVER_RED.ceiling);
    expect(ghost?.[2] ?? 0).toBeGreaterThan(ghost?.[0] ?? 255);
    // The ghost's slate: blue well over green, bounded both ways — main drew
    // 71 over 24, a ratio of 3.0; teal under the grey read 26 over 22. At least
    // 1.5 and at most 6, so a ghost gone teal is red and so is one gone to a
    // pure blue.
    expect(ghost?.[2] ?? 0).toBeGreaterThan((ghost?.[1] ?? 255) * GHOST_BLUE_OVER_GREEN.floor);
    expect(ghost?.[2] ?? 255).toBeLessThan((ghost?.[1] ?? 0) * GHOST_BLUE_OVER_GREEN.ceiling);

    // **Rider against ghost: VALUE.** Both lead on blue over red, because the
    // rider's jersey is teal and the ghost's cool grey cannot take that away. What
    // separates them is that the ghost is a great deal darker — a shadow of
    // the attempt rather than a second rider — and the margin is stated as a
    // ratio because an absolute difference in bytes says nothing about a scene
    // whose exposure nobody has fixed.
    const luminance = (pixel: Pixel | undefined) =>
      0.2126 * (pixel?.[0] ?? 0) + 0.7152 * (pixel?.[1] ?? 0) + 0.0722 * (pixel?.[2] ?? 0);

    expect(luminance(rider)).toBeGreaterThan(luminance(ghost) * 1.8);
    expect(luminance(rider)).toBeGreaterThan(luminance(bot) * 1.8);

    // ------------------------------------------- their shadows — #426
    //
    // ⚠️ **Folded into this case rather than given one of its own**, because
    // every case here reloaded a ten-second harness until #456 (§4c) and this
    // one already draws each rider alone. The same rider at the same place, with the
    // shadows off and then with the `'contact'` every rung draws — so the
    // pixels that differ are the blob, and nothing else can be.
    const shadows = result.contactShadowPixels;
    const [riderWith, riderWithout] = result.contactShadowLuminance.rider ?? [0, 0];
    const [botWith, botWithout] = result.contactShadowLuminance.bot ?? [0, 0];
    const shadowed = `contact shadow — rider ${String(shadows.rider)} px (luminance ${riderWithout.toFixed(1)} → ${riderWith.toFixed(1)}), bot ${String(shadows.bot)} px (${botWithout.toFixed(1)} → ${botWith.toFixed(1)}), ghost ${String(shadows.ghost)} px; control ${String(result.contactShadowNoise)} px`;
    testInfo.annotations.push({ type: 'the riders’ contact shadows', description: shadowed });
    console.log(`the riders’ contact shadows — ${shadowed}`);
    // The control: the shadowless frame twice is the same frame, so a
    // difference below is the blob and not a renderer that is never still.
    expect(result.contactShadowNoise).toBe(0);
    // It reached the drawing buffer — over an unlit road that writes depth,
    // which is the whole of what the transparent, depth-tested, lifted draw
    // was for — under the rider and the pacer…
    //
    // ⚠️ A floor of 50 against a measured 110, and small on purpose: from a
    // chase camera the bicycle stands on most of its own blob, so what shows is
    // the rim either side of the wheels and the part the sun throws sideways.
    // The floor says "it reached the buffer", not how big it looks — T1 in
    // validation 0002 Part T is the person who says that.
    expect(shadows.rider ?? 0).toBeGreaterThan(50);
    expect(shadows.bot ?? 0).toBeGreaterThan(50);
    // …and it is a SHADOW: those pixels are darker with it than without.
    expect(riderWith).toBeLessThan(riderWithout * 0.9);
    expect(botWith).toBeLessThan(botWithout * 0.9);
    // ⚠️ The ghost casts none, and that is the decision #426 asked to be
    // recorded (`contact-shadow.ts` §`CASTS_CONTACT_SHADOW`) — which also makes
    // it the in-scene control: same frame, same place, no blob.
    expect(shadows.ghost).toBe(0);
  });

  test('turns the pacer’s own cranks, from its own odometer', async ({ harnessRun }) => {
    // ⚠️ **The claim no jsdom test can make**: `scene.ts` derives the angle,
    // `three-renderer.ts` writes it into an instance matrix, and all of it is
    // satisfied by a renderer that draws none of it — #240's named defect shape
    // for this epic. The two frames differ only in the bot's crank angle.
    const result = await harness(harnessRun);

    expect(result.botCrankPixels).toBeGreaterThan(0);
    // A pedalling bot's worth of change rather than a stray pixel, against its
    // own silhouette.
    expect(result.botCrankPixels).toBeGreaterThan(
      (result.riderSilhouettePixels['bot'] ?? 0) * 0.02,
    );
  });
});

/**
 * #424 — *"The rider's bicycle occupies a stated minimum share of frame height
 * at 16 : 9, measured in the browser gate — a number, so 'prominent' cannot
 * drift back to 'speck'."*
 *
 * `camera.test.ts` holds the ARITHMETIC to that number. This holds the
 * RENDERER to it: the real `threeGameRenderer`, the real `sceneFrame`, the real
 * bicycle, and the rider's extent read back off the drawing buffer by
 * differencing a frame with them against one without. `game-harness.ts`
 * §`riderExtent` says what that catches that arithmetic cannot.
 */
test.describe('the rider is prominent — #424', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  /**
   * ⚠️ One case where there were three, and it was CI's clock rather than
   * taste: every case in this file reloaded the harness until #456, which is
   * ten seconds on the runner, and the job is stopped at a fixed number of
   * minutes. The
   * three claims are still three groups of assertions, in the order that makes
   * a failure readable — nothing measured, then too small, then misplaced.
   */
  test('fills at least a quarter of a 16 : 9 frame’s height, where `camera.ts` says', async ({
    harnessRun,
  }) => {
    const { riderFrame } = await harness(harnessRun);
    const { landscape, portrait } = riderFrame;

    // Non-vacuity. A probe that found no differing pixel reports a box of no
    // size, and "agrees with the arithmetic to two points" is not a claim to
    // make about a rider nobody drew.
    expect(landscape.pixels).toBeGreaterThan(500);
    expect(portrait.pixels).toBeGreaterThan(500);
    expect(landscape.aspect).toBeCloseTo(16 / 9, 5);
    expect(portrait.aspect).toBeCloseTo(10 / 16, 5);

    // #424's criterion. 18.1 % with the camera it replaced, which this fails.
    expect(landscape.bottom - landscape.top).toBeGreaterThanOrEqual(MINIMUM_RIDER_FRAME_SHARE);

    // ⚠️ What ties the layout gate to the renderer. `ride.browser.spec.ts`
    // requires that no HUD panel is over `riderFrameBox`; that is only a claim
    // about the RIDER while the rider is actually drawn there.
    const expected = riderFrameBox(landscape.aspect);
    expect(Math.abs(landscape.top - expected.top)).toBeLessThan(RIDER_BOX_TOLERANCE);
    expect(Math.abs(landscape.bottom - expected.bottom)).toBeLessThan(RIDER_BOX_TOLERANCE);
    // Centred, and about as wide as a handlebar.
    expect((landscape.left + landscape.right) / 2).toBeCloseTo(0.5, 1);
    expect(landscape.right - landscape.left).toBeLessThan(0.1);
  });

  test('the lens opens on an upright frame — #423', async ({ harnessRun }) => {
    // ⚠️ The control for the lens policy reaching the GPU. At 16 : 9 the
    // reference lens and the policy are the same lens, so the case above passes
    // for a renderer that never applied `verticalFieldOfViewDegrees`. Upright
    // they differ: 19 % of the frame's height on the 90° stop, 27 % on a fixed
    // 70°.
    const { portrait } = (await harness(harnessRun)).riderFrame;
    const expected = riderFrameBox(portrait.aspect);
    const fixedLens = riderFrameBox(16 / 9);

    expect(
      Math.abs(portrait.bottom - portrait.top - (expected.bottom - expected.top)),
    ).toBeLessThan(RIDER_BOX_TOLERANCE);
    // And the two predictions are far enough apart for that to mean something.
    expect(fixedLens.bottom - fixedLens.top - (expected.bottom - expected.top)).toBeGreaterThan(
      3 * RIDER_BOX_TOLERANCE,
    );
  });
});

/**
 * #4638 — **a frame drawn through an edge smoothing's target is the canvas's
 * own picture with its edges smoothed.** `edge-smoothing.test.ts` holds that
 * the target carries the mark; only a real context can say that three still
 * honours it, and three's handling of that mark is not a public contract.
 * `game-harness.ts` §`smoothedFrames` draws one frame straight to the canvas
 * and through each smoothing, and counts what moved.
 *
 * ⚠️ What this cannot say: what either costs on a tablet. That is validation
 * 0002 Part AH §"#4638's rows".
 */
test.describe('an edge smoothing keeps the picture and moves only its edges — #4638', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  test('each smoothing changes some pixels and few, and leaves the sky and the frame’s brightness alone', async ({
    harnessRun,
  }) => {
    const { edgeSmoothing } = await harness(harnessRun);
    expect(edgeSmoothing.map((frame) => frame.mode)).toEqual(['fxaa', 'msaa']);
    for (const frame of edgeSmoothing) {
      expect(frame.pixels, frame.mode).toBe(640 * 360);
      // Non-vacuity: a pass that never ran changes nothing.
      expect(frame.changed, frame.mode).toBeGreaterThan(0);
      // Its edges and no more: 2.4 % of the frame under `fxaa` and 1.8 % under
      // `msaa` in the pinned Chromium on a Mac. A target three drew into as a
      // target, and not as the canvas, moves every pixel.
      expect(frame.changed / frame.pixels, frame.mode).toBeLessThan(0.1);
      // The sky has no edge in it, so it is the canvas's own bytes: 0 measured.
      expect(frame.skyDifference, frame.mode).toBeLessThanOrEqual(1);
      // And the frame is as bright as it was: 0.06 and 0.02 of 255 measured.
      expect(Math.abs(frame.meanLevel[1] - frame.meanLevel[0]), frame.mode).toBeLessThan(0.5);
    }
  });
});

/**
 * #783 — another rider's name lands over the rider the RENDERER drew.
 *
 * A name is DOM laid over the world (`name-tags.ts`), placed by `camera.ts`
 * §`projectToFrame`, which restates the renderer's camera without `three`.
 * jsdom holds the restatement to `riderFrameBox`; only a real draw can say it
 * agrees with the camera three was actually given. `game-harness.ts`
 * §`nameTagProbe` draws one named remote rider off to the side of the line,
 * reads where they landed off the drawing buffer, and reports where the name
 * was put.
 */
test.describe('another rider’s name is over the rider the renderer drew — #783', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  test('across the frame inside the rider, and just above their helmet, landscape and upright', async ({
    harnessRun,
  }) => {
    const { nameTag } = await harness(harnessRun);
    for (const { tag, drawn } of [nameTag.landscape, nameTag.portrait]) {
      // Non-vacuity: a rider was drawn, and a name was put somewhere.
      expect(drawn.pixels).toBeGreaterThan(50);
      expect(tag).toBeDefined();
      const left = tag?.left ?? Number.NaN;
      const top = tag?.top ?? Number.NaN;
      expect(left).toBeGreaterThanOrEqual(drawn.left);
      expect(left).toBeLessThanOrEqual(drawn.right);
      // Above the top of the drawn helmet — `NAME_TAG_ABOVE_METRES` is under
      // a tenth of the rider’s height — by less than a quarter of the
      // rider's own drawn height and a little.
      expect(top).toBeLessThan(drawn.top);
      expect(drawn.top - top).toBeLessThan((drawn.bottom - drawn.top) * 0.25 + 0.01);
      // ⚠️ The control: the same name mirrored across the middle of the
      // frame — what a projection with its right-hand axis the wrong way round
      // would give — is NOT over the rider, so the check above can fail.
      expect(1 - left < drawn.left || 1 - left > drawn.right).toBe(true);
    }
  });
});

/**
 * The racing line and the lean, read off the drawing buffer — #499.
 *
 * `line-on-the-road.test.ts` holds the FRAME to the line: the marker is where
 * the line says, leaning as `leanAt` says. That is arithmetic about what the
 * renderer was handed, and a renderer that ignored `RiderMarker.lean` — or
 * rolled about the wrong axis — would pass it. This reads the rider back.
 *
 * Both halves are drawn through the centreline's camera, which is held still
 * on purpose: `game-harness.ts` §`lineProbe` says why.
 */
test.describe('the rider rides a line and leans on it — #499', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  test('is off-centre and rolled at a hairpin’s apex, and centred and upright without the line', async ({
    harnessRun,
  }) => {
    const { on, onUpright, off } = (await harness(harnessRun)).line;
    console.info(
      `#499 at the apex: on the line, centred at ${(on.centre * 100).toFixed(1)} % of the width ` +
        `with its top ${(on.topShift * 100).toFixed(2)} % from its bottom ` +
        `(${(onUpright.topShift * 100).toFixed(2)} % drawn upright there); ` +
        `on the centreline ${(off.centre * 100).toFixed(1)} % and ${(off.topShift * 100).toFixed(2)} %`,
    );
    // Non-vacuity: a probe that found no rider would read "centred" and
    // "upright" for free.
    for (const each of [on, onUpright, off]) {
      expect(each.pixels).toBeGreaterThan(500);
    }

    // The control. The centreline rider is where `riderFrameBox` says — the
    // middle — and upright: its top third over its bottom third.
    expect(Math.abs(off.centre - 0.5)).toBeLessThan(0.02);
    expect(Math.abs(off.topShift)).toBeLessThan(0.005);

    // On the line: 2.9 m to the inside of the bend at the apex, which from the
    // centreline's camera 4.5 m back is a long way off the middle of the frame.
    expect(Math.abs(on.centre - 0.5)).toBeGreaterThan(0.1);

    // Rolled, measurably, against the same rider at the same place drawn
    // upright (`lineProbe` says why that and not the centreline), and with its
    // top toward the SAME side of the frame it is on — the inside of the bend.
    // A renderer that rolled the wrong way would lean the rider out of the
    // corner, and this sign is the whole of that.
    const roll = on.topShift - onUpright.topShift;
    expect(Math.abs(roll)).toBeGreaterThan(0.01);
    expect(Math.sign(roll)).toBe(Math.sign(on.centre - 0.5));
    // #583: the hairpin turns RIGHT on the map, so its inside — where the apex
    // puts the rider — is the RIGHT of the screen. Until #583 the world was a
    // mirror of its map and this read 22.1 %, on the left; the sign checks
    // above are symmetric and passed either way.
    expect(on.centre).toBeGreaterThan(0.6);
  });

  /**
   * #546: on a straight the rider keeps to the RIGHT, where #499's line put
   * them on the dashed centre line — the owner's 2026-09-25 tablet ride, in
   * both worlds. Read off the screen rather than off `racing-line.ts`, because
   * which side of the road the normal is on the SCREEN is a question of the
   * renderer's handedness that no arithmetic in jsdom answers
   * (`racing-line.ts` §`ROAD_SIDE`).
   */
  test('keeps to the right of the road on a straight, where the centreline rider is in its middle — #546', async ({
    harnessRun,
  }) => {
    const { straightOn, straightOff } = (await harness(harnessRun)).line;
    console.info(
      `#546 on a straight: on the line, centred at ${(straightOn.centre * 100).toFixed(1)} % ` +
        `of the width; on the centreline ${(straightOff.centre * 100).toFixed(1)} %`,
    );
    for (const each of [straightOn, straightOff]) {
      expect(each.pixels).toBeGreaterThan(500);
    }
    // The control: the centreline rider, through the centreline's camera, is
    // in the middle of the frame — which is where the road's centre line is.
    // It would fail the assertion below, which is the defect #546 was filed on.
    expect(Math.abs(straightOff.centre - 0.5)).toBeLessThan(0.02);
    // The rider on the line: right of the middle, by a lane's worth.
    expect(straightOn.centre - 0.5).toBeGreaterThan(0.08);
  });
});

/**
 * Which way a bend turns on the screen — #583.
 *
 * `plan-agrees-with-world.test.ts` holds the arithmetic: the drawn road put
 * through the camera's own axes turns the way the HUD's plan does. What it
 * cannot say is how THREE draws those axes — which side of a frame is a
 * camera's right is the renderer's handedness, and a world stated in one
 * handedness and drawn in the other is a mirror with every unit test green.
 * That is exactly how #583 happened, so it is read here off a drawing buffer.
 */
test.describe('a bend to the right on the map is a bend to the right on the screen — #583', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  test('draws the right-hand hairpin turning right, and its mirror — the pre-#583 drawing — turning left', async ({
    harnessRun,
  }) => {
    const { right, mirrored } = (await harness(harnessRun)).bend;
    const describeBend = (name: string, bend: typeof right): string =>
      `${name}: near road at ${(bend.nearCentre * 100).toFixed(1)} %, far road at ` +
      `${(bend.farCentre * 100).toFixed(1)} % of the width, ${String(bend.pixels)} road pixels`;
    console.info(
      `#583 ${describeBend('right-hand', right)}; ${describeBend('mirrored', mirrored)}`,
    );
    // Non-vacuity: a frame with no road "turns" nowhere.
    for (const each of [right, mirrored]) {
      expect(each.pixels).toBeGreaterThan(5_000);
    }
    // The right-hand bend: its far road is right of its near road, and right
    // of the frame's middle.
    expect(right.farCentre - right.nearCentre, describeBend('right-hand', right)).toBeGreaterThan(
      0.05,
    );
    expect(right.farCentre).toBeGreaterThan(0.5);
    // The control — the same bend drawn as every build before #583 drew it —
    // turns LEFT. Without it, the two assertions above would be equally true
    // of a measure that could not tell a mirror from a map.
    expect(
      mirrored.farCentre - mirrored.nearCentre,
      describeBend('mirrored', mirrored),
    ).toBeLessThan(-0.05);
    expect(mirrored.farCentre).toBeLessThan(0.5);
  });
});

/**
 * The camera passing scenery, read off the drawing buffer — #545.
 *
 * `near-field.test.ts` holds what the renderer is HANDED to the near plane:
 * over the fixture rides, `clearOfTheCamera` leaves nothing whose triangles
 * the plane cuts. That is arithmetic about a list and about the shapes read off
 * the files, and a renderer that drew the frame's own list instead of the
 * culled one — or built its shapes wrongly, or a camera whose near plane is not
 * `camera.ts`' — would pass it. This draws the closest pass and looks.
 *
 * The measure is `game-harness.ts` §`nearFieldProbe`'s: the same frame with the
 * near plane where it ships and half as far, whose difference is exactly what
 * the shipped plane cut away — over the scenery whose reach could bring it to
 * the plane at all, because moving the plane also moves the depth buffer's precision under a
 * far tree's foot, which is not a cut. At 8 : 1 in the realistic world —
 * 6 : 1, the widest the stylesheet allows, until #571 stood the scenery beside
 * the drawn road and nothing on the fixture reached that plane any more
 * (`game-harness.ts` §`nearFieldProbe` says why).
 */
/**
 * The DEFAULT world's halves of #501 and ADR 0026 D-7 — required, since
 * #878's review.
 *
 * ⚠️ **These two used to sit in §"the realistic world — ADR 0026"**, and #866
 * made that describe nightly, which took them out of the required job with it:
 * a GLSL break in the stylised water or the stone bridge (an invisible mesh and
 * a console line, never an exception) would have reached `main` unseen until
 * the next morning, and no other case reads the plain load's `shaderErrors`.
 * They read the plain load every describe above already pays for, so they cost
 * the required job next to nothing. Their realistic halves, and the control
 * that the realistic set's URLs are matched at all, stay in the nightly
 * describe below. `nightly-split.test.ts` refuses a nightly describe that
 * reads the plain load, so they cannot drift back.
 */
test.describe('the default world compiles its shaders and fetches none of the realistic set — #501, ADR 0026 D-7', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  test('compiles every shader it draws with — #501', async ({ harnessRun }) => {
    // The stone bridge's world-metre projection and the water's band-limit are
    // both hand-written GLSL spliced into three's own; an error in either is a
    // log line and an invisible mesh, not a thrown exception.
    expect((await harnessRun()).shaderErrors).toEqual([]);
  });

  test('fetches none of the realistic set, while it fetches its own models', async ({
    harnessRun,
  }) => {
    const { requested } = await harnessRun();
    // Non-vacuity: the list is the page's requests, not an empty one — the
    // default world's own models were fetched through it.
    expect(requested.filter((url) => url.endsWith('.glb')).length).toBeGreaterThan(0);
    expect(requested.filter((url) => url.includes('/realistic/'))).toEqual([]);
  });
});

/**
 * The realistic sky's cube, before every merge — #4772.
 *
 * The realistic sky is a mesh of the view's own, and the cube it samples is
 * read off three's internal record of its material (`three-renderer.ts`
 * §`SkyBackdrop`). A three that no longer leaves it there draws that sky
 * black. §"#4750" below would see it, in a whole realistic frame, but it is
 * nightly, and a nightly case cannot stop the merge that upgrades three.
 *
 * So the product's backdrop draws a photograph of eight colours here, on a
 * canvas of its own on the plain load every describe above already pays for,
 * with no realistic file fetched. It is held to three's own background, which
 * asks three for the same cube by three's own road.
 *
 * ⚠️ **The FIRST frame is the claim.** Since #4772 the backdrop hands the sky
 * back to three once it finds no cube, so every frame after the first is
 * right on a three that broke the contract, and proves nothing.
 */
test.describe('the realistic sky is drawn with three’s cube, or by three — #4772', () => {
  paysForTheLoad('', PLAIN_LOAD_BUDGET_MS);

  test('draws its first frame as three’s own background does, pixel for pixel', async ({
    harnessRun,
  }) => {
    const { skyBackdrop: sky } = await harness(harnessRun);
    // Non-vacuity: a frame was read, and three's own background lit all of it.
    expect(sky.pixels).toBe(16 * 8);
    expect(sky.lit).toBe(sky.pixels);
    // THE CLAIM: three's cube reached the mesh's program on the frame it was first drawn in.
    expect(sky.firstFrameChanged).toBe(0);
    // And the mesh is still what draws the sky, so #4750's saving is kept.
    expect(sky.drawnLast).toBe(true);
  });

  test('control: with no cube in three’s record it is black for one frame, and three’s own background after', async ({
    harnessRun,
  }) => {
    const { skyBackdrop: sky } = await harness(harnessRun);
    // The defect, made: the whole first frame is black, which the case above would refuse.
    expect(sky.withNoCube.firstFrameBlack).toBe(sky.pixels);
    // The fallback: the next frame is three's own background, drawn by three.
    expect(sky.withNoCube.nextFrameChanged).toBe(0);
    expect(sky.withNoCube.drawnLast).toBe(false);
  });
});

test.describe(
  'scenery the camera passes is not cut by the near plane — #545',
  { tag: NIGHTLY },
  () => {
    paysForTheTownLoad();

    test('shows no cut geometry at the closest pass, where the same frame uncut shows it', async ({
      harnessRun,
    }) => {
      // The realistic world: the world the owner saw it in. Since #1947 on the
      // `?realistic&town` load, which it shares with the mapped town's cases below.
      const result = await harness(harnessRun, TOWN_QUERY);
      expect(result.errors).toEqual([]);
      const near = result.nearField;
      console.info(
        `#545 at ${String(near.distance)} m in the ${near.world} world, the cull dropped a ` +
          `${near.cut.join(' and a ')} ${near.pivotMetres.toFixed(2)} m from the eye: ` +
          `${String(near.shippedPixels)} pixels cut with the cull, ` +
          `${String(near.controlPixels)} without it, ${String(near.noisePixels)} drawing it twice`,
      );
      // Non-vacuity: the probe drew the realistic world, and found a frame
      // where the renderer's own cull had something to drop.
      expect(near.world).toBe('realistic');
      expect(near.cut.length).toBeGreaterThan(0);
      // The noise floor is nothing: the same frame drawn twice is the same frame.
      expect(near.noisePixels).toBe(0);
      // The control — the defect, drawn: without the cull the near plane cuts
      // what the camera is passing, and the nearer plane shows it.
      expect(near.controlPixels).toBeGreaterThan(100);
      // And with it, nothing stands between the two planes.
      expect(near.shippedPixels).toBe(0);
    });

    test('shows no cut mapped wall at its closest pass at 6 : 1, where the same frame uncut shows it — #1835', async ({
      harnessRun,
    }) => {
      // `game-harness.ts` §`nearFieldStreetProbe`: the kerbside town round the
      // planner's bends at the widest frame the stylesheet allows, where
      // `near-field-street.test.ts` finds the plane meeting mapped walls.
      const result = await harness(harnessRun, TOWN_QUERY);
      expect(result.errors).toEqual([]);
      const near = result.nearFieldWall;
      console.info(
        `#1835 mapped wall at ${String(near.distance)} m in the ${near.world} world, the cull ` +
          `dropped ${String(near.cut.length)}, the nearest ${near.pivotMetres.toFixed(2)} m from ` +
          `the eye: ${String(near.shippedPixels)} pixels cut with the cull, ` +
          `${String(near.controlPixels)} without it, ${String(near.noisePixels)} drawing it twice`,
      );
      // Non-vacuity: the realistic world, and a frame with something to drop.
      expect(near.world).toBe('realistic');
      expect(near.cut.length).toBeGreaterThan(0);
      expect(near.noisePixels).toBe(0);
      // The control — the defect, drawn: uncut, the wall's sliver shows.
      expect(near.controlPixels).toBeGreaterThan(100);
      // And with the cull, nothing stands between the two planes.
      expect(near.shippedPixels).toBe(0);
    });

    test('draws no person the plane meets at their closest pass at 6 : 1, and draws them with the cull off — #1835', async ({
      harnessRun,
    }) => {
      // The same probe on the villages' pavements round the bends. ⚠️ A person
      // is culled on a box (`near-field.ts` §`personCut`), which is the safe
      // way round: at the nearest pass the box meets the plane and no pixel of
      // the body is cut, so the pixels' control has nothing to show here
      // (logged, not asserted). What is asserted is that the view's people
      // belt is handed the cull's people — read back off its meshes.
      const result = await harness(harnessRun, TOWN_QUERY);
      expect(result.errors).toEqual([]);
      const near = result.nearFieldPerson;
      console.info(
        `#1835 person at ${String(near.distance)} m in the ${near.world} world, the cull ` +
          `dropped ${String(near.cut.length)}, the nearest ${near.pivotMetres.toFixed(2)} m from ` +
          `the eye: ${String(near.peopleDrawn.withCull)} people drawn with the cull, ` +
          `${String(near.peopleDrawn.without)} without it; ${String(near.shippedPixels)} pixels ` +
          `cut with the cull, ${String(near.controlPixels)} without it, ` +
          `${String(near.noisePixels)} drawing it twice`,
      );
      expect(near.world).toBe('realistic');
      expect(near.cut.length).toBeGreaterThan(0);
      // The control: with the cull off the belt draws the person too.
      expect(near.peopleDrawn.without - near.peopleDrawn.withCull).toBe(near.cut.length);
      expect(near.noisePixels).toBe(0);
      // ⚠️ Not `shippedPixels` nought: the village's frame keeps its streets,
      // and moving the near plane moves the depth buffer's precision under
      // them. CI's runner read 2 pixels between the two planes with the cull
      // AND without it (run 40985798273), so they are not the person; locally
      // both read 0. What this frame can say in pixels is only that the cull
      // never draws more between the planes than the uncut frame does.
      expect(near.shippedPixels).toBeLessThanOrEqual(near.controlPixels);
    });
  },
);

/**
 * The realistic world, in a real engine — ADR 0026, #425, #474, #369.
 *
 * ⚠️ **One page load for all of it** (#456's memo, `?realistic`): the realistic
 * set is about 31 MiB and a prefiltered sky, and every case here reads the one
 * run `game-harness.ts` §`realisticProbe` makes. The default load is the
 * other half of D-7, and since #878's review it is asserted in the REQUIRED
 * describe above, not here: this describe is nightly (#866), and a nightly
 * describe may not read the plain load (`nightly-split.test.ts`).
 *
 * ⚠️ **Two loads since #1947, and a reviewer who remembers one is reading the
 * old file.** The mapped town's cases — #1549 to #1665, through
 * `realisticTown` below — read `?realistic&town` (§`TOWN_LOAD_BUDGET_MS`),
 * which the near field's describe above shares; every other case reads
 * `?realistic`. This describe pays for both, in that order.
 */
/**
 * #1523: how far, in steps of one channel of one pixel, the bounded road and
 * ground may draw from the unbounded: **none**. Every term the bounds skip
 * added exactly nought, and each derivative the ground keeps is the same
 * expression, so the two pictures are one — measured on 2026-10-21 (a Mac,
 * SwiftShader): 0 of 230 400 pixels differ in either frame. It was 1690
 * pixels by up to 5 steps on the bank when the ground took ONE pair over the
 * world's `xz` and scaled it per surface, a rounding change that moves which
 * mip a texel is filtered from; that version was not kept.
 */
const SURFACE_BOUNDS_TOLERANCE = 0;

/** #1523: how many pixels each cost lever must move, at the least, for the comparison to mean anything. */
const SURFACE_CONTROL_PIXELS = 1_000;

/**
 * #4639: how far each channel of the road's drawn hue may stand from
 * `tarmacColour`'s: **0.1**. Measured on 2026-12-22 (a Mac): 1.314 / 0.991 /
 * 0.587 against 1.363 / 0.989 / 0.551 predicted. A road in its slate-blue tint
 * reads 1 / 1 / 1, and one halfway there 0.18 and 0.22 out.
 */
const ROAD_HUE_TOLERANCE = 0.1;

/** #4682: the fewest samples a read of the shade is taken over. */
const SHADE_PROBE_SAMPLES = 20;

/**
 * #4682: the most of its unshaded luminance a lane under a whole shadow may
 * keep, **0.5**. A whole shadow takes 0.8 of the sun (`shade-window.ts`
 * §`SHADE_FLECK_FLOOR`) and the sun is most of a clear day's light on a level
 * road: it read 0.32 in the pinned Chromium on 2026-12-23.
 */
const SHADE_DRAWN_SHARE = 0.5;

/**
 * #4644: the most of its unshaded luminance a rider's back may keep: **0.8** in
 * a whole stored shadow and **0.55** under a tree in the device's window. It
 * kept 0.67 and 0.37 on 2026-12-24, and all of it with that light not read.
 */
const RIDER_SHADED_SHARE = 0.8;
const RIDER_UNDER_TREE_SHARE = 0.55;

/**
 * #4644: the least of its luminance the road in a whole shade keeps where a
 * rider's own shadow would fall on it, **0.95**: there is no sun left there for
 * the rider to take. It kept 1.00 on 2026-12-24 and 0.30 out of the shade, and
 * 0.36 in it with the shadow not giving way.
 */
const SHADOW_IN_SHADE_SHARE = 0.95;
const SHADOW_IN_OPEN_SHARE = 0.6;

/**
 * #4644: how much brighter a rider's calves are over a white ground than over
 * a black one, under the sky alone and under the sun alone, at the least:
 * **1.06** and **1.4**. They were 1.10 and 1.76 on 2026-12-24, the sky lighting
 * a calf itself where the sun ahead does not; with no light off the ground
 * both are 1.
 */
const BOUNCE_OF_SKY_LEAST = 1.06;
const BOUNCE_OF_SUN_LEAST = 1.4;

/**
 * #4682: how much lighter than the file's whole shadow the ground deep in a
 * tree's own may be, as a share of its unshaded luminance: **0.05**, the
 * softened texture's last few hundredths short of whole.
 */
const SHADE_WHOLE_TOLERANCE = 0.05;

/** #4682: the most draw calls a piece of a bake adds to its frame: a cast's wipe, crowns and boxes. */
const SHADE_BAKE_MOST_CALLS = 3;

/** #4682: the least it keeps, **0.1**: the sky's light still reaches under a tree. */
const SHADE_DEEPEST_SHARE = 0.1;

/**
 * #4682: the most any channel of a sample may move between two windows baked
 * 20 m apart, in bytes: **2**. The two windows' corners differ by whole
 * texels, so each reads the same texels at the same place; what is left is
 * the rounding of two different window corners in the programs' floats.
 */
const SHADE_REBAKE_TOLERANCE = 2;

/**
 * #4723: the fewest pixels to read past a fade's end before "not one of them
 * moved" says anything about the fade: **19**. DISTINCT pixels: the probe
 * counts each pixel of the drawing buffer once, however many of its points
 * land on it (#4737's review: the first version asked for a point every 5 m
 * where a row of pixels is 50 m of road, and its 19 for the tarmac were 4).
 *
 * ⚠️ **And pixels of road or ground that was DRAWN — #4766.** Until then the
 * far read ran past the end of the road: 8 of the tarmac's 38 were sky, and of
 * the grass's 60 all but 11, so the grass's check would have stayed green with
 * not one pixel of its fade read. The probe now stops at the corridor's end
 * (`game-harness.ts` §`distanceFadeProbe`), and each test holds that every
 * pixel it counts is of what it names. The fewest any of the four then reads
 * is the tarmac's 30 (the verge reads 38, the grass 55 and the snow 514): a
 * lane is a few pixels wide out there. ⚠️ #4766 took this to 15, half of that
 * 30; #4783 put it back, because all four still meet it and the lower one let
 * the tarmac lose four pixels more before anything said so.
 */
const FADE_FAR_PIXELS = 19;

/**
 * #4723: how near the camera the snow's grain is read as "still there", in
 * metres: **12**. Its fade begins at 6 m, which is nearer than the camera
 * sees any ground, so there is no strip from before it begins; at 12 m 82 %
 * of the grain is left.
 */
const SNOW_GRAIN_NEAR_METRES = 12;

/**
 * #4723: what the strips nearer than a fade begins and those further than it
 * ends say, as counts of pixels, each pixel once. Counts and not sizes: the
 * terms these fades hold move a byte or two (`game-harness.ts`
 * §`distanceFadeProbe`). A strip's metres are the depth of the ground drawn in
 * its row of pixels, so "further than it ends" is true of every pixel counted.
 */
const fadeRead = (fade: FadeMeasurement, nearerThan: number = fade.metres[0]) => {
  const sums = (stations: readonly FadeStation[]) => ({
    // A strip is pixels of one row, and no two strips of a read share a pixel.
    strips: stations.length,
    pixels: stations.reduce((sum, each) => sum + each.pixels, 0),
    changed: stations.reduce((sum, each) => sum + each.changed, 0),
    // #4766: how many strips nothing moved in, and the metres of the furthest.
    still: stations.filter((each) => each.changed === 0).length,
    // #4783: and the most bytes any pixel moved in the strip that moved least.
    weakest: Math.min(...stations.map((each) => each.most)),
    furthest: Math.max(0, ...stations.map((each) => each.metres)),
  });
  return {
    inFrame: fade.stations.length > 0 && fade.stations.every((each) => each.inFrame),
    near: sums(fade.stations.filter((each) => each.metres < nearerThan)),
    far: sums(fade.stations.filter((each) => each.metres > fade.metres[1])),
  };
};

/**
 * #4723: one fade's strips as a line of the log: metres, the most bytes moved,
 * pixels moved of pixels read; and after them the totals the test holds.
 */
const fadeLine = (
  name: string,
  stations: readonly FadeStation[],
  read?: ReturnType<typeof fadeRead>,
): string =>
  `#4723 ${name}: ` +
  stations
    .map(
      (each) =>
        `${each.metres.toFixed(0)} m ${String(each.most)} (${String(each.changed)}/${String(each.pixels)})`,
    )
    .join(', ') +
  (read === undefined
    ? ''
    : `; nearer ${String(read.near.changed)} of ${String(read.near.pixels)}, past the end ` +
      `${String(read.far.changed)} of ${String(read.far.pixels)} pixels in ${String(read.far.strips)} strips`);

/** #4639: the least share of the carriageway's samples the tarmac's tone must move: 0.30 measured, 0 undrawn. */
const TARMAC_TONED_SHARE = 0.1;

/** #4639: the least the grass's tone must move some sample past the worn band, as a share: 0.047 measured, 0 undrawn. */
const GRASS_TONED_SHARE = 0.02;

/** #4639: the least the grass's blue over red must fall in the worn band, against the grass past it: 0.10 measured, 0 unworn. */
const WORN_BLUE_FALL = 0.04;

/**
 * #1523: how far, in steps of one channel of one pixel, the wooded frame drawn
 * with the firs' depth pre-pass may differ from the same frame drawn without
 * it: **none**. Both passes are one program (`three-renderer.ts`
 * §`withDepthPrepass`), so every kept fragment lands on the depth its
 * pre-pass wrote and is lit as it was.
 */
const FIR_PREPASS_TOLERANCE = 0;

/** #1523: how many pixels the EQUAL test with no pre-pass must move, at the least. */
const FIR_PREPASS_CONTROL_PIXELS = 1_000;

/**
 * #1523: the most draw calls the pre-pass may add — one for each fir mesh at
 * the full and middle level, two shapes of each: **4**.
 */
const FIR_PREPASS_MOST_CALLS = 4;

test.describe('the realistic world — ADR 0026', { tag: NIGHTLY }, () => {
  paysForTheRealisticLoad();
  paysForTheTownLoad();

  const measuredBy =
    (query: string) =>
    async (run: (query?: string) => Promise<HarnessRun>): Promise<RealisticMeasurement> => {
      const { result } = await run(query);
      expect(result.errors).toEqual([]);
      expect(result.realistic.measured).toBe(true);
      // #1947's review, #644's precedent (`trees.drawnWorld`): every load these
      // cases read asserts that the realistic world loaded and drew, so a case
      // whose numbers the stylised world also meets cannot pass on a fallback.
      expect(result.realistic.loaded).toBe(true);
      expect(result.realistic.drawnWorld).toBe('realistic');
      return result.realistic;
    };
  const realistic = measuredBy('?realistic');
  /** #1947: the mapped town's measurements, which only `?realistic&town` takes. */
  const realisticTown = measuredBy(TOWN_QUERY);

  test('holds a full room of other riders inside the frame’s triangles, and would not without its rule — #783', async ({
    harnessRun,
  }) => {
    const { room } = await realistic(harnessRun);
    expect(room.measured).toBe(true);
    expect(room.remoteRiders).toBe(MAXIMUM_DRAWN_SET);
    const added = room.with - room.without;
    // The room is really drawn — two bodies at least — and inside its share.
    expect(added).toBeGreaterThan(10_000);
    expect(added).toBeLessThanOrEqual(REALISTIC_REMOTE_TRIANGLES);
    // The control: every remote rider drawn, the rule off, does not fit.
    expect(room.withoutTheRule - room.without).toBeGreaterThan(REALISTIC_REMOTE_TRIANGLES);
    console.log(
      `#783: a room of ${String(room.remoteRiders)} added ${String(added)} triangles to the ` +
        `realistic frame (${String(room.without)} without); every one drawn would add ` +
        `${String(room.withoutTheRule - room.without)}, against ${String(REALISTIC_REMOTE_TRIANGLES)}`,
    );
  });

  /**
   * **A smoothed REALISTIC frame keeps its tone and its haze — #4638.** The
   * required case above draws the stylised world, which three neither tones
   * nor fogs from #703's table, and which no device smooths. This is the
   * picture a rider is shown: the wooded frame at the top rung, straight to
   * the canvas and through each smoothing. Every leaf is an edge, so how many
   * pixels moved says little here; what must hold is the level of every band
   * of the frame, from the sky through the haze to the near road.
   */
  test('keeps the realistic world’s tone and haze through each edge smoothing — #4638', async ({
    harnessRun,
  }) => {
    const { edgeSmoothing } = await realistic(harnessRun);
    console.log(`#4638 realistic, smoothed against plain: ${JSON.stringify(edgeSmoothing)}`);
    expect(edgeSmoothing.map((frame) => frame.mode)).toEqual(['fxaa', 'msaa']);
    for (const frame of edgeSmoothing) {
      expect(frame.pixels, frame.mode).toBe(640 * 360);
      // Non-vacuity: a pass that never ran changes nothing.
      expect(frame.changed, frame.mode).toBeGreaterThan(0);
      expect(frame.bandDifference, frame.mode).toBeLessThan(SMOOTHED_BAND_LEVELS);
    }
  });

  test('draws none of a lap race’s five bots near the rider unlit — #3176', async ({
    harnessRun,
  }) => {
    const { lapRaceLight: light } = await realistic(harnessRun);
    console.log(
      `#3176: ${String(light.racers)} racing bots, ${String(light.stylisedMeshes)} meshes past the ` +
        `realistic bodies; meshes on a Lambert material ${String(light.unlitWith)} with the race, ` +
        `${String(light.unlitWithout)} without`,
    );
    expect(light.measured).toBe(true);
    // Not vacuous: more bots than wear the realistic body, so the stylised belt draws the rest.
    expect(light.racers).toBeGreaterThan(REALISTIC_REMOTE_RIDERS);
    expect(light.stylisedMeshes).toBeGreaterThan(0);
    // The realistic world has no ambient lamp, so a Lambert rider drew black where the sun is not.
    expect(light.unlitWith).toBe(light.unlitWithout);
  });

  /**
   * **No stall in the first frames of a realistic ride — #2663.** The
   * tablet logged one frame of 1.5–3 s around a lap race's start, whose
   * countdown was when a realistic ride's set landed. `game-harness.ts`
   * §`streetArrivalProbe` draws the first frames of two fresh realistic
   * views: at once — the control, as before #2663, which must build programs
   * inside them and pay for it in its first frame — and after `prepare`, as
   * `GameView` does, which must build none and keep under half the control's
   * first-frame excess (`ride-start.ts` §`prepareTookTheStall`, #547's rule).
   *
   * ⚠️ **Read off `?realistic&town` since #4736, on the street arrival's two
   * views, and a reviewer who remembers `worldArrivalProbe` is reading the
   * old file.** That probe drew two stylised views and then handed them the
   * realistic rung, as a ride was handed it mid-ride until #4362; it was the
   * largest phase left on `?realistic` (§`REALISTIC_LOAD_BUDGET_MS`). The
   * views here are built holding the world, as a ride's is now. Each of five
   * faults that turned the old case red turns this one, or #547's required
   * one, red: #4736's pull request lists them.
   *
   * ⚠️ That `GameView` takes the prepared order is
   * `realistic-arrival-wiring.test.tsx`'s, required; this is what the order
   * buys, on SwiftShader, which is not the tablet.
   */
  test('builds no GPU program in the first frames of a realistic ride — #2663', async ({
    harnessRun,
  }, testInfo) => {
    const arrival = (await realisticTown(harnessRun)).streetArrival.firstFrames;
    expect(arrival.measured).toBe(true);
    // The control reproduces the stall's cause: the ride's first frames build programs.
    expect(arrival.unpreparedLinks).toBeGreaterThan(0);
    // And `prepare` is where they went.
    expect(arrival.linksInPrepare).toBeGreaterThanOrEqual(arrival.unpreparedLinks);
    expect(arrival.preparedLinks).toBe(0);
    // Of the realistic view's programs, none failed to link — #4750. The
    // stylised world's are #547's, required.
    expect(arrival.failedPrograms).toEqual([]);
    expect(arrival.preparedFrameMs).toHaveLength(arrival.unpreparedFrameMs.length);
    const preparedExcess = firstFrameExcess(arrival.preparedFrameMs);
    const controlExcess = firstFrameExcess(arrival.unpreparedFrameMs);
    expect(
      prepareTookTheStall(arrival.preparedFrameMs, arrival.unpreparedFrameMs),
      `prepared first-frame excess ${preparedExcess.toFixed(1)} ms against the control's ${controlExcess.toFixed(1)} ms`,
    ).toBe(true);
    const list = (values: readonly number[]) => values.map((each) => each.toFixed(1)).join(' / ');
    const measured =
      `drawn at once: ${String(arrival.unpreparedLinks)} programs linked in the first ` +
      `${String(arrival.unpreparedFrameMs.length)} frames, longest ` +
      `${Math.max(...arrival.unpreparedFrameMs).toFixed(1)} ms, ms ${list(arrival.unpreparedFrameMs)}; ` +
      `prepared first (${arrival.prepareMs.toFixed(1)} ms, ${String(arrival.linksInPrepare)} programs, ` +
      `KHR_parallel_shader_compile ${arrival.parallelCompile ? 'offered' : 'absent'}): ` +
      `${String(arrival.preparedLinks)} linked in those frames, longest ` +
      `${Math.max(...arrival.preparedFrameMs).toFixed(1)} ms, ms ${list(arrival.preparedFrameMs)}; ` +
      `first-frame excess ${preparedExcess.toFixed(1)} ms against the control's ${controlExcess.toFixed(1)} ms`;
    testInfo.annotations.push({
      type: 'a realistic ride’s first frames',
      description: measured,
    });
    console.log(`a realistic ride’s first frames — ${measured}`);
  });

  /**
   * **No program built when a street comes into view — #4709.** On the ride
   * screen in a made-up city centre two programs were linked 39.5 s and
   * 41.2 s into the ride, one for each of the street furniture's meshes, and
   * another on the first parked car: 20 ms a frame alone and 195 to 282 ms
   * with the graphics process busy. `game-harness.ts` §`streetArrivalProbe`
   * rides two fresh realistic views through open country and then draws one
   * frame beside a village with a car on its road: at once — the control,
   * which must build programs inside that frame — and after `prepare`, which
   * must build none: the programs `prepare` built for the furniture's empty
   * meshes and the cars' are the ones their pieces are drawn with.
   *
   * #4721: that car is a MOVING one, the ride's first, and no frame before
   * it carried a parked cars' view: the cars' belt was then built on that
   * frame, and its program with it. And the village's crossroads is the side
   * roads' belt's first piece, in the same frame.
   *
   * ⚠️ **Read off `?realistic&town` since #4736**, with the case after it:
   * the probe builds two views of its own and reads the same on either page,
   * and `?realistic` had no room left for it (§`REALISTIC_LOAD_BUDGET_MS`).
   */
  test('builds no GPU program in the frame a street’s furniture, its side road and the ride’s first car, a moving one, come into view — #4709, #4721', async ({
    harnessRun,
  }, testInfo) => {
    const { streetArrival: arrival } = await realisticTown(harnessRun);
    expect(arrival.measured).toBe(true);
    // The fixture: nothing of a street before its frame, and in it furniture
    // on both surfaces' meshes and a parked car.
    expect(arrival.piecesBefore).toBe(0);
    const painted =
      (arrival.pieces['lamp-post'] ?? 0) +
      (arrival.pieces.bollard ?? 0) +
      (arrival.pieces.bin ?? 0);
    expect(painted).toBeGreaterThan(0);
    expect(arrival.pieces.bench ?? 0).toBeGreaterThan(0);
    expect(arrival.movingCars).toBe(1);
    // #4721: and the side roads' first piece, the village's crossroads.
    expect(arrival.sideRoadTrianglesBefore).toBe(0);
    expect(arrival.sideRoadTriangles).toBeGreaterThan(0);
    // The control reproduces the cause: the street's frame builds programs.
    expect(arrival.unpreparedLinks).toBeGreaterThan(0);
    // And `prepare` had built every one of them.
    expect(arrival.preparedPrograms).toEqual([]);
    expect(arrival.preparedLinks).toBe(0);
    const measured =
      `pieces ${JSON.stringify(arrival.pieces)}, ${String(arrival.sideRoadTriangles)} side road ` +
      `triangles and ${String(arrival.movingCars)} moving car in the street's frame, ` +
      `${String(arrival.piecesBefore)} pieces before it; drawn at once it linked ` +
      `${String(arrival.unpreparedLinks)} programs, prepared first ${String(arrival.preparedLinks)}; ` +
      `picture ${String(arrival.picture)}`;
    testInfo.annotations.push({ type: 'a street arriving mid-ride', description: measured });
    console.log(`a street arriving mid-ride — ${measured}`);
  });

  /**
   * **And none when a belt's first piece comes into view — #4721.** #4709
   * left four belts unprobed whose empty mesh carried no attribute. The same
   * two views, after the street's frame, draw a frame each for the first
   * parked car, an overpass's embankment, a mapped footway, a piece of
   * course dressing and, since #4642, the ground cover beside the road
   * (`game-harness.ts` §`BELT_ARRIVALS`). On `main` the first
   * footway linked a program inside its frame; the embankment and the
   * dressing linked none, and they are held here so that neither starts to.
   *
   * #4779: and two frames more, for the two belts the view built on the
   * frame of their first piece: a headstone, which is the park dressing's,
   * and a traffic light. Each linked one program inside its frame, on both
   * views. Both belts are now in the scene from the first realistic frame,
   * so `prepare` builds their programs and the ride builds none.
   *
   * Read off `?realistic&town` with the case before it — #4736.
   */
  test('builds no GPU program in the frame each belt’s first piece comes into view — #4721', async ({
    harnessRun,
  }, testInfo) => {
    const { streetArrival: arrival } = await realisticTown(harnessRun);
    expect(arrival.measured).toBe(true);
    const measured = arrival.arrivals
      .map(
        (each) =>
          `${each.belt}: prepared ${String(each.preparedLinks)}, at once ${String(each.unpreparedLinks)}, ` +
          `${String(each.pixelsChanged)} pixels changed, ${String(each.pixelsDiffering)} differ, ` +
          `picture ${String(each.picture)}`,
      )
      .join('; ');
    testInfo.annotations.push({ type: 'each belt’s first piece', description: measured });
    console.log(`each belt’s first piece — ${measured}`);
    // #4779: the fixture first, by name. A belt whose piece the street's frame
    // already carries is not brought in by the probe, and no arrival is read.
    expect(
      arrival.alreadyInView,
      'belts the street’s frame already carries a piece of, so the probe’s piece is not their first',
    ).toEqual([]);
    // Every belt the probe brings in, in its order.
    expect(arrival.arrivals.map((each) => each.belt)).toEqual([
      'a parked car',
      'an embankment',
      'a footway',
      'course dressing',
      'a park piece',
      'a traffic light',
      'ground cover',
    ]);
    for (const each of arrival.arrivals) {
      // The piece is in the picture, or its frame built nothing because it drew nothing.
      expect(each.pixelsChanged, each.belt).toBeGreaterThan(0);
      expect(each.preparedPrograms, each.belt).toEqual([]);
      expect(each.preparedLinks, each.belt).toBe(0);
      // And the view built and prepared a part a task draws it as the one built in one go does.
      expect(each.pixelsDiffering, each.belt).toBe(0);
    }
    // The count sees a belt's program: the footways' material is its own, and
    // the view drawn at once builds it inside the first footway's frame.
    // #4779: and the park dressing's and the traffic lights', each its own.
    for (const own of ['a footway', 'a park piece', 'a traffic light']) {
      const drawnAtOnce = arrival.arrivals.find((each) => each.belt === own);
      expect(drawnAtOnce?.unpreparedLinks, own).toBeGreaterThan(0);
    }
    // #4642: and the ground cover's, whose cards wear a material of their own.
    const cover = arrival.arrivals.find((each) => each.belt === 'ground cover');
    expect(cover?.unpreparedLinks).toBeGreaterThan(0);
  });

  /**
   * **A view built a part a task draws what a view built in one go draws —
   * #4709.** Behind a realistic ride's loading screen the view was built in
   * one task and its programs were written in the next with no frame
   * between: seconds of a frozen screen on a tablet. `GameView` now asks for
   * the view a part a task and `prepare` writes the programs a slice a task.
   * `game-harness.ts` §`streetArrivalProbe` builds its prepared view that
   * way and its control in one go with no `prepare`, and reads the street's
   * frame back from both.
   */
  test('draws the same picture with a view built and prepared a part a task as with one built in one go — #4709', async ({
    harnessRun,
  }, testInfo) => {
    const { streetArrival: arrival } = await realisticTown(harnessRun);
    expect(arrival.measured).toBe(true);
    // Non-vacuity: the programs were built in `prepare`, the picture is one,
    // and the same comparison sees a picture that is another.
    expect(arrival.linksInPrepare).toBeGreaterThan(20);
    expect(arrival.pixelsDrawn).toBeGreaterThan(arrival.pixels / 4);
    expect(arrival.pixelsMovedOn).toBeGreaterThan(arrival.pixels / 100);
    // The same picture, pixel for pixel, and nothing left to build in the ride.
    expect(arrival.pixelsDiffering).toBe(0);
    expect(arrival.preparedLinks).toBe(0);
    const measured =
      `built and prepared in parts: ${String(arrival.linksInPrepare)} programs linked in prepare ` +
      `and ${String(arrival.preparedLinks)} in the street's frame; ${String(arrival.pixelsDiffering)} ` +
      `of ${String(arrival.pixels)} pixels differ from the view built in one go ` +
      `(${String(arrival.pixelsDrawn)} drawn, ${String(arrival.pixelsMovedOn)} differ from the frame before)`;
    testInfo.annotations.push({ type: 'a view built in parts', description: measured });
    console.log(`a view built in parts — ${measured}`);
  });

  test('is drawn only when it is loaded, and otherwise falls back and says so — D-7', async ({
    harnessRun,
  }) => {
    const measured = await realistic(harnessRun);
    // Before anything was loaded, a realistic rung drew the stylised world…
    expect(measured.fallbackWorld).toBe('stylised');
    // …a load that could not reach its files said so in a rider's words…
    expect(measured.failedLoad.loaded).toBe(false);
    expect(measured.failedNotice).toMatch(/standard world/);
    // …and once the real files loaded, the same rung drew the realistic world.
    expect(measured.loaded).toBe(true);
    expect(measured.drawnWorld).toBe('realistic');
    // Non-vacuity: it is a different picture, not the stylised one relabelled.
    expect(measured.worldChangedShare).toBeGreaterThan(0.5);
    // #478: the rung's scenery budget reaches BOTH realistic belts — the trees
    // as well as the posts — through the view's own `setQuality`. The control:
    // the same frame at the top rung draws more than the budget, so the cut is
    // the budget and not an empty frame.
    expect(measured.sceneryProbeBudget).toBeGreaterThan(0);
    expect(measured.sceneryDrawnTop).toBeGreaterThan(measured.sceneryProbeBudget);
    expect(measured.sceneryDrawnBudgeted).toBeGreaterThan(0);
    expect(measured.sceneryDrawnBudgeted).toBeLessThanOrEqual(measured.sceneryProbeBudget);
    // #4774: a wall, hedge or fence on a hillside is drawn sheared along its
    // ground in the realistic world too, through the view's own `render`
    // (the stylised world's is the required run's: `settlement.slopedDrawn`).
    // #4810: every one of them, as there.
    expect(measured.slopedOnTheHill).toBeGreaterThan(20);
    expect(measured.slopedDrawnRealistic).toBe(measured.slopedOnTheHill);
    // #475: the water on a realistic rung reflects the realistic sky — a
    // different colour at the brightness the stylised water was tuned to.
    const luminance = (rgb: readonly number[]): number =>
      0.2126 * (rgb[0] ?? 0) + 0.7152 * (rgb[1] ?? 0) + 0.0722 * (rgb[2] ?? 0);
    expect(measured.waterSkyRealistic).toHaveLength(3);
    expect(measured.waterSkyRealistic).not.toEqual(measured.waterSkyStylised);
    expect(luminance(measured.waterSkyRealistic)).toBeCloseTo(
      luminance(measured.waterSkyStylised),
      4,
    );
  });

  test('draws a window’s glass on a house’s road-facing wall, and the wall where a house has none — #500', async ({
    harnessRun,
  }) => {
    // The house stands on the road 24 m ahead, turned to face the camera, and
    // the probe is the middle of its first front window, projected from
    // `buildings.ts`' own outline — so it follows the plan rather than a pixel
    // somebody picked. Measured on the pinned Chromium: the pane about
    // 13/23/30, the same square with no openings 114/103/90, and the wall
    // beside the window 123/110/96.
    const measured = await realistic(harnessRun);
    const { windowGlass: glass, windowControl: control, windowWall: wall } = measured;
    const luminance = (rgb: readonly number[]): number =>
      0.2126 * (rgb[0] ?? 0) + 0.7152 * (rgb[1] ?? 0) + 0.0722 * (rgb[2] ?? 0);
    expect(glass).toHaveLength(3);
    expect(control).toHaveLength(3);
    expect(wall).toHaveLength(3);
    // THE CONTROL: with no openings the same square is the wall — brick, warm,
    // within a few levels of the wall beside the window. Without it, a dark
    // square could be a shadow, the fog, or a house never drawn at all.
    for (const channel of [0, 1, 2]) {
      expect(Math.abs((control[channel] ?? 0) - (wall[channel] ?? 0))).toBeLessThan(30);
    }
    expect(control[0] ?? 0).toBeGreaterThan(control[2] ?? 0);
    // The window: dark glass giving back a little sky — cool where brick is
    // warm, and well under half the wall's brightness.
    expect(luminance(glass)).toBeLessThan(luminance(control) / 2);
    expect(glass[2] ?? 0).toBeGreaterThan(glass[0] ?? 0);
  });

  test('lays a village’s pavement in ambientCG’s paving, in one call, and none in open country — #1535', async ({
    harnessRun,
  }, testInfo) => {
    const { pavement } = await realistic(harnessRun);
    expectAPavement(pavement, testInfo, 'realistic');
  });

  test('draws a village’s crossroads in the photographic road’s material, in one call — #1565', async ({
    harnessRun,
  }, testInfo) => {
    const { pavement } = await realistic(harnessRun);
    expectSideRoads(pavement, testInfo, 'realistic');
  });

  test('#1551 pavement on the mapped side: the right reads pavement and the left verge, and #1535’s own sides differ', async ({
    harnessRun,
  }, testInfo) => {
    const { mappedPavement } = await realistic(harnessRun);
    const { sideAtProbe, rightMapped, rightOff, leftMapped, leftProcedural, leftOff } =
      mappedPavement;
    const rgb = (values: readonly number[]): string => values.map((c) => c.toFixed(0)).join('/');
    const measured = `side ${sideAtProbe}; right ${rgb(rightMapped)} drawn, ${rgb(rightOff)} without pavements; left ${rgb(leftMapped)} mapped, ${rgb(leftProcedural)} with #1535's own sides, ${rgb(leftOff)} without pavements`;
    testInfo.annotations.push({ type: 'pavement on the mapped side', description: measured });
    console.log(`pavement on the mapped side — ${measured}`);
    const apart = (a: readonly number[], b: readonly number[]): number =>
      Math.max(...[0, 1, 2].map((c) => Math.abs((a[c] ?? 0) - (b[c] ?? 0))));
    expect(sideAtProbe).toBe('right');
    for (const values of [rightMapped, rightOff, leftMapped, leftProcedural, leftOff]) {
      expect(values).toHaveLength(3);
    }
    // The mapped side reads pavement: switched off, the same square reads something else.
    expect(apart(rightMapped, rightOff)).toBeGreaterThan(8);
    // The other side reads the verge: the same as with no pavement drawn at all.
    expect(apart(leftMapped, leftOff)).toBeLessThan(3);
    // The control: #1535's own sides put a pavement on the left here.
    expect(apart(leftProcedural, leftOff)).toBeGreaterThan(8);
  });

  test('#1541 people: never inside the carriageway, and with the rule off a shoulder is; in at most two draw calls', async ({
    harnessRun,
  }, testInfo) => {
    const { people } = await realistic(harnessRun);
    const measured =
      `clearance ${people.clearance.toFixed(2)} m with the rule (${people.drawn.join(' bodies, ')} impostors), ` +
      `${people.clearanceOff.toFixed(2)} m without (${people.drawnOff.join(' bodies, ')} impostors); ` +
      `${String(people.drawCalls)} draw calls; ${String(people.triangles)} triangles a body; ` +
      `${String(people.animationBytes)} bytes of animation; pixels changed: body ${String(people.bodyPixels)}, impostor ${String(people.impostorPixels)}; ` +
      `${String(people.bodies)} bodies in the model, ${String(people.bodiesWorn)} of them worn by the people drawn near`;
    testInfo.annotations.push({ type: 'people', description: measured });
    console.log(`people — ${measured}`);
    // Somebody was drawn, so the rule had somebody to hold.
    expect((people.drawn[0] ?? 0) + (people.drawn[1] ?? 0)).toBeGreaterThan(0);
    // No drawn person's shoulder is over the kerb line of any stretch of the road.
    expect(people.clearance).toBeGreaterThanOrEqual(0);
    // The control: with the rule off, the kerbside sidewalk puts one over it.
    expect(people.clearanceOff).toBeLessThan(0);
    // The budget: one call for the bodies and one for the impostors.
    expect(people.drawCalls).toBe(2);
    expect(people.triangles).toBeGreaterThan(0);
    expect(people.triangles).toBeLessThanOrEqual(PERSON_MAX_TRIANGLES);
    expect(people.animationBytes).toBeGreaterThan(0);
    expect(people.animationBytes).toBeLessThanOrEqual(PERSON_ANIMATION_MAX_BYTES);
    // What is drawn is a person, where `people.ts` put them, near and far.
    expect(people.bodyPixels).toBeGreaterThan(10);
    expect(people.impostorPixels).toBeGreaterThan(0);
    // The owner's request of 2026-11-18: the bodies are models, more than
    // one of them, and a street's people are not one of them repeated — all
    // still inside the one call counted above.
    expect(people.bodies).toBeGreaterThanOrEqual(2);
    expect(people.bodiesWorn).toBeGreaterThanOrEqual(2);
  });

  test('#1541 people up close: a body is smooth-shaded, never compiled FLAT_SHADED', async ({
    harnessRun,
  }) => {
    const { people } = await realistic(harnessRun);
    console.log(
      `people shading — ${String(people.bodyFragments)} body fragment shaders, ` +
        `${String(people.bodyFragmentsFlat)} flat, ${String(people.bodyFragmentsSpliced)} with the colour splice`,
    );
    // Not vacuous: the bodies' own programs were read, each with their splice.
    expect(people.bodyFragments).toBeGreaterThan(0);
    expect(people.bodyFragmentsSpliced).toBe(people.bodyFragments);
    // The owner's look of PR #1615: a flat body lights every triangle as a
    // facet, whatever normals the animation texture holds.
    expect(people.bodyFragmentsFlat).toBe(0);
  });

  test('#2722 scenery cyclists: drawn on their own side, never through the rider, none in a race, a round or with the people off, in no call of their own beside people', async ({
    harnessRun,
  }, testInfo) => {
    const { sceneryCyclists: cyclists } = await realistic(harnessRun);
    const measured =
      `${String(cyclists.drawn)} drawn (${cyclists.kinds.join(', ')}), ${String(cyclists.wrongSide)} on the wrong side; ` +
      `${String(cyclists.level)} level with the rider, nearest ${cyclists.leastLevelGap.toFixed(2)} m across the road, ` +
      `${cyclists.leastLevelGapInLane.toFixed(2)} m left in their lanes; body off its bicycle ${cyclists.bodyOffBicycle.toFixed(3)} m; ` +
      `${String(cyclists.drawnInRaceModes)} in race modes, ${String(cyclists.drawnPeopleOff)} with the people off; ` +
      `${String(cyclists.drawCalls)} draw calls added beside people, ${String(cyclists.drawCallsAlone)} with nobody on the pavements; ` +
      `${String(cyclists.triangles)} triangles a cyclist; ${String(cyclists.pixels)} pixels changed`;
    testInfo.annotations.push({ type: 'scenery cyclists', description: measured });
    console.log(`scenery cyclists — ${measured}`);
    // Somebody was drawn, of every kind, and some of them level with the rider.
    expect(cyclists.drawn).toBeGreaterThan(0);
    expect(cyclists.kinds).toEqual(['faster', 'oncoming', 'slower']);
    expect(cyclists.level).toBeGreaterThan(0);
    // Each on its own side of the drawn road, and level with the rider a
    // handlebar and the air between clear of them across it.
    expect(cyclists.wrongSide).toBe(0);
    expect(cyclists.leastLevelGap).toBeGreaterThan(CLEAR_METRES - 0.1);
    // The control: left in their lanes, some of the same cyclists would be drawn nearer the rider than that.
    expect(cyclists.leastLevelGapInLane).toBeLessThan(CLEAR_METRES - 0.1);
    // One body on each bicycle, where it is drawn.
    expect(cyclists.bodyOffBicycle).toBeLessThan(0.001);
    // None in a race, a Delivery round, or with the people switched off.
    expect(cyclists.drawnInRaceModes).toBe(0);
    expect(cyclists.drawnPeopleOff).toBe(0);
    // Instances of meshes already drawn: beside people, no call of their own;
    // with nobody on the pavements, the people's bodies' one call, which the
    // frame then makes for them alone. And what is drawn is there.
    expect(cyclists.drawCalls).toBe(0);
    expect(cyclists.drawCallsAlone).toBe(1);
    expect(cyclists.triangles).toBeGreaterThan(0);
    expect(SCENERY_CYCLISTS_MAX * cyclists.triangles).toBeLessThanOrEqual(
      REALISTIC_SCENERY_CYCLIST_TRIANGLES,
    );
    expect(cyclists.pixels).toBeGreaterThan(10);
  });

  test('#1547 a town on the flat: the drawn ground under a mapped block’s centre footprint is within 1 m, and over 5 m without the levelling', async ({
    harnessRun,
  }, testInfo) => {
    const { levelling } = await realistic(harnessRun);
    const range = (values: readonly number[]): number => Math.max(...values) - Math.min(...values);
    expect(levelling.levelled).toHaveLength(4);
    expect(levelling.unlevelled).toHaveLength(4);
    for (const value of [...levelling.levelled, ...levelling.unlevelled]) {
      expect(Number.isFinite(value)).toBe(true);
    }
    const measured = `levelled ${range(levelling.levelled).toFixed(3)} m, -levelling ${range(levelling.unlevelled).toFixed(3)} m`;
    testInfo.annotations.push({ type: 'a town on the flat', description: measured });
    console.log(`a town on the flat — ${measured}`);
    expect(range(levelling.levelled)).toBeLessThanOrEqual(1);
    // The control: without the levelling the same footprint stands on a bank.
    expect(range(levelling.unlevelled)).toBeGreaterThan(5);
  });

  test('#1549 a mapped town is drawn: its front wall reads building, in at most six calls with 10 and with 36', async ({
    harnessRun,
  }, testInfo) => {
    const { mappedTown: town } = await realisticTown(harnessRun);
    const rgb = (values: readonly number[]): string => values.map((c) => c.toFixed(0)).join('/');
    const measured =
      `${String(town.buildings)} buildings in ${String(town.drawCalls)} calls, ` +
      `${String(town.buildingsSmall)} in ${String(town.drawCallsSmall)}, ` +
      `a group a building ${String(town.drawCallsUnmerged)}, lever off ${String(town.drawCallsOff)}; ` +
      `wall ${rgb(town.wall)} drawn, ${rgb(town.wallOff)} without; ` +
      `refill ${town.refillMs.toFixed(2)} ms; frame ${town.frameMs.toFixed(2)} ms drawn, ` +
      `${town.frameMsOff.toFixed(2)} ms without`;
    testInfo.annotations.push({ type: 'a mapped town', description: measured });
    console.log(`a mapped town — ${measured}`);
    const apart = (a: readonly number[], b: readonly number[]): number =>
      Math.max(...[0, 1, 2].map((c) => Math.abs((a[c] ?? 0) - (b[c] ?? 0))));
    expect(town.buildings).toBe(MAPPED_BUILDING_MAX);
    expect(town.buildingsSmall).toBe(10);
    for (const calls of [town.drawCalls, town.drawCallsSmall]) {
      expect(calls).toBeGreaterThan(0);
      expect(calls).toBeLessThanOrEqual(MAPPED_BUILDING_DRAW_CALLS);
    }
    // THE CONTROL: a draw a building and surface is far more with D-5.6's 36.
    expect(town.drawCallsUnmerged).toBeGreaterThan(MAPPED_BUILDING_DRAW_CALLS);
    // The wall: aimed from the plan's geometry, in the frame, and the building is what is there.
    expect(town.wallInFrame).toBe(true);
    expect(town.wall).toHaveLength(3);
    expect(town.wallOff).toHaveLength(3);
    expect(apart(town.wall, town.wallOff)).toBeGreaterThan(20);
    // THE CONTROL: with `-mapped-buildings` the belt adds no call at all.
    expect(town.drawCallsOff).toBe(0);
    // #1549's CPU budget for a refill of the dense town.
    expect(town.refillMs).toBeLessThanOrEqual(4);
  });

  test('#2429 a mapped house 65 m ahead is drawn at the end of the chunk its refill was 160 m behind', async ({
    harnessRun,
  }, testInfo) => {
    const { mappedTown: town } = await realisticTown(harnessRun);
    const rgb = (values: readonly number[]): string => values.map((c) => c.toFixed(0)).join('/');
    const measured = `wall ${rgb(town.aheadWall)} drawn, ${rgb(town.aheadWallOff)} without`;
    testInfo.annotations.push({ type: 'a mapped house ahead', description: measured });
    console.log(`a mapped house ahead — ${measured}`);
    const apart = (a: readonly number[], b: readonly number[]): number =>
      Math.max(...[0, 1, 2].map((c) => Math.abs((a[c] ?? 0) - (b[c] ?? 0))));
    expect(town.aheadWallInFrame).toBe(true);
    expect(town.aheadWall).toHaveLength(3);
    expect(town.aheadWallOff).toHaveLength(3);
    // The house is what is there: ranked from where the rider stood at the
    // refill, the nearest 36 stood within about 45 m of 1 400 m, and the
    // wall read the same with the buildings on and off. Measured locally
    // (a Mac, SwiftShader, 2026-11-10): 24 apart drawn, 0 apart with the
    // refill ranked from the rider — so 10, clear of both.
    expect(apart(town.aheadWall, town.aheadWallOff)).toBeGreaterThan(10);
  });

  test('#1581 a mapped house has windows: its upper window reads darker than its wall, and alike with the facade off', async ({
    harnessRun,
  }, testInfo) => {
    const { mappedFacade: facade } = await realisticTown(harnessRun);
    const rgb = (values: readonly number[]): string => values.map((c) => c.toFixed(0)).join('/');
    const measured = `glass ${rgb(facade.glass)} and wall ${rgb(facade.wall)} drawn; ${rgb(facade.glassOff)} and ${rgb(facade.wallOff)} with the facade off`;
    testInfo.annotations.push({ type: 'a mapped house’s windows', description: measured });
    console.log(`a mapped house’s windows — ${measured}`);
    const luminance = (values: readonly number[]): number =>
      0.2126 * (values[0] ?? 0) + 0.7152 * (values[1] ?? 0) + 0.0722 * (values[2] ?? 0);
    expect(facade.aimed).toBe(true);
    for (const values of [facade.glass, facade.wall, facade.glassOff, facade.wallOff]) {
      expect(values).toHaveLength(3);
    }
    // The glass is a dark room behind a pane, against a lit wall. Measured
    // locally (SwiftShader): 23 apart on, under 1 apart off.
    expect(luminance(facade.wall) - luminance(facade.glass)).toBeGreaterThan(12);
    // THE CONTROL: with the facade off the same two places are the same wall.
    expect(Math.abs(luminance(facade.wallOff) - luminance(facade.glassOff))).toBeLessThan(4);
    // And the glass is the facade's: off, that place reads the wall it was drawn over.
    expect(luminance(facade.glassOff) - luminance(facade.glass)).toBeGreaterThan(12);
  });

  test('#1659 a mapped casement seen from the side shows its reveal at the far jamb, and none with -window-reveals', async ({
    harnessRun,
  }, testInfo) => {
    const { windowReveal: reveal } = await realisticTown(harnessRun);
    const rgb = (values: readonly number[]): string => values.map((c) => c.toFixed(0)).join('/');
    const measured =
      `${reveal.commercial ? 'a commercial window' : 'a casement'} ` +
      `${reveal.metres.toFixed(1)} m away, ${reveal.slantDegrees.toFixed(0)}° off square, a ` +
      `${reveal.stripMetres.toFixed(3)} m strip ${reveal.stripPixels.toFixed(1)} px wide: jamb ` +
      `${rgb(reveal.jamb)} against glass ${rgb(reveal.glass)}; ${rgb(reveal.jambOff)} and ` +
      `${rgb(reveal.glassOff)} with -window-reveals`;
    testInfo.annotations.push({ type: 'a mapped window’s reveal', description: measured });
    console.log(`a mapped window’s reveal — ${measured}`);
    const luminance = (values: readonly number[]): number =>
      0.2126 * (values[0] ?? 0) + 0.7152 * (values[1] ?? 0) + 0.0722 * (values[2] ?? 0);
    expect(reveal.aimed).toBe(true);
    for (const values of [reveal.jamb, reveal.glass, reveal.jambOff, reveal.glassOff]) {
      expect(values).toHaveLength(3);
    }
    // Wide enough on screen that the read is the strip's and not its edge.
    expect(reveal.stripPixels).toBeGreaterThanOrEqual(3);
    // The jamb's strip is the opening's side, the wall's, against a dark room
    // behind its glass — the same gap #1581's window is held to against its
    // wall. Measured locally (SwiftShader, 2026-10-24): 57/48/33 against 3/4/6
    // on a commercial window 4 m off, 45° off square; 3/4/6 both with the lever.
    expect(Math.abs(luminance(reveal.jamb) - luminance(reveal.glass))).toBeGreaterThan(12);
    // THE CONTROL: with the term out of the program the strip is the same glass.
    expect(Math.abs(luminance(reveal.jambOff) - luminance(reveal.glassOff))).toBeLessThan(4);
  });

  test('#1662 two neighbouring mapped sashes seen head-on from 15 m show different rooms, and the same flat room with -window-rooms', async ({
    harnessRun,
  }, testInfo) => {
    const { windowRooms: rooms } = await realisticTown(harnessRun);
    const rgb = (values: readonly number[]): string => values.map((c) => c.toFixed(0)).join('/');
    const measured =
      `two sashes ${rooms.metres.toFixed(0)} m off, square on (pair ${String(rooms.pairsTried)} read): ` +
      `${rgb(rooms.left)} against ${rgb(rooms.right)}; ${rgb(rooms.leftOff)} and ` +
      `${rgb(rooms.rightOff)} with -window-rooms`;
    testInfo.annotations.push({ type: 'the rooms behind mapped glass', description: measured });
    console.log(`the rooms behind mapped glass — ${measured}`);
    const apart = (x: readonly number[], y: readonly number[]): number =>
      Math.max(...x.map((value, channel) => Math.abs(value - (y[channel] ?? 0))));
    expect(rooms.aimed).toBe(true);
    for (const values of [rooms.left, rooms.right, rooms.leftOff, rooms.rightOff]) {
      expect(values).toHaveLength(3);
    }
    // THE CONTROL: with the term out of the program the two are #1581's same
    // flat room, inside the gate's tolerance of 4 that #1659's control is held to.
    expect(apart(rooms.leftOff, rooms.rightOff)).toBeLessThan(4);
    // With the rooms, two rooms: past that tolerance.
    expect(apart(rooms.left, rooms.right)).toBeGreaterThan(4);
  });

  test('#1665 a lot’s wall is grimed 0.3 m up and not 1.5 m up, and two lot panes show two rooms, and neither with -lot-realism', async ({
    harnessRun,
  }, testInfo) => {
    const { lotRealism: lot } = await realisticTown(harnessRun);
    const rgb = (values: readonly number[]): string => values.map((c) => c.toFixed(0)).join('/');
    const measured =
      `a lot's side wall 0.3 m up ${rgb(lot.near)} against 1.5 m up ${rgb(lot.far)}; ` +
      `${rgb(lot.nearOff)} and ${rgb(lot.farOff)} with -lot-realism. Two front panes ` +
      `(pair ${String(lot.pairsTried)} read): ${rgb(lot.left)} against ${rgb(lot.right)}; ` +
      `${rgb(lot.leftOff)} and ${rgb(lot.rightOff)} with -lot-realism`;
    testInfo.annotations.push({ type: 'the lots’ weathering and rooms', description: measured });
    console.log(`the lots’ weathering and rooms — ${measured}`);
    const luminance = (values: readonly number[]): number =>
      0.2126 * (values[0] ?? 0) + 0.7152 * (values[1] ?? 0) + 0.0722 * (values[2] ?? 0);
    const apart = (x: readonly number[], y: readonly number[]): number =>
      Math.max(...x.map((value, channel) => Math.abs(value - (y[channel] ?? 0))));
    expect(lot.aimed).toBe(true);
    for (const values of [
      lot.near,
      lot.far,
      lot.nearOff,
      lot.farOff,
      lot.left,
      lot.right,
      lot.leftOff,
      lot.rightOff,
    ]) {
      expect(values).toHaveLength(3);
    }
    // The grime: the wall 0.3 m up is darker against 1.5 m up than it is with the
    // realism out (#500's grounding darkens the foot either way), by more than the
    // gate's tolerance of 4.
    const gap = luminance(lot.far) - luminance(lot.near);
    const gapOff = luminance(lot.farOff) - luminance(lot.nearOff);
    expect(gap - gapOff).toBeGreaterThan(4);
    // THE CONTROL: with the term out of the program the two panes are #1550's same flat glass.
    expect(apart(lot.leftOff, lot.rightOff)).toBeLessThan(4);
    // With the realism, two rooms: past that tolerance.
    expect(apart(lot.left, lot.right)).toBeGreaterThan(4);
  });

  test('#1658 a sunlit mapped wall is in its eaves’ shadow 0.3 m under them and not 1.5 m under, and neither with -overhang-shadows', async ({
    harnessRun,
  }, testInfo) => {
    const { overhangShadow: shadow } = await realisticTown(harnessRun);
    const rgb = (values: readonly number[]): string => values.map((c) => c.toFixed(0)).join('/');
    const measured =
      `a wall ${shadow.wallMetres.toFixed(1)} m high seen from ${shadow.metres.toFixed(0)} m, the sun ` +
      `${shadow.sunDegrees.toFixed(0)}° high and square to it: ${rgb(shadow.near)} 0.3 m under the ` +
      `eaves against ${rgb(shadow.far)} 1.5 m under; ${rgb(shadow.nearOff)} and ` +
      `${rgb(shadow.farOff)} with -overhang-shadows`;
    testInfo.annotations.push({
      type: 'the shadow under a mapped wall’s eaves',
      description: measured,
    });
    console.log(`the shadow under a mapped wall’s eaves — ${measured}`);
    const luminance = (values: readonly number[]): number =>
      0.2126 * (values[0] ?? 0) + 0.7152 * (values[1] ?? 0) + 0.0722 * (values[2] ?? 0);
    expect(shadow.aimed).toBe(true);
    for (const values of [shadow.near, shadow.far, shadow.nearOff, shadow.farOff]) {
      expect(values).toHaveLength(3);
    }
    // ⚠️ RATIOS, since #1718, not differences of luminance: a difference held
    // to an absolute floor moves with how bright the wall the probe picks is,
    // and the control's `> -4` sat at its bound on a wall whose two places
    // differ by 3 % with the term out. A ratio reads the same on a brighter wall.
    const ratio = (a: readonly number[], b: readonly number[]): number =>
      luminance(a) / luminance(b);
    // In the shadow the near place keeps under 0.92 of the far place's light —
    // the old `> 12` on a wall this bright. Measured locally (SwiftShader,
    // 2026-10-29), a wall 7 m high from 5 m, each place read across the 0.3 m
    // of plain wall the probe chose (#1715): 112/101/86 0.3 m under the eaves
    // against 131/118/102 1.5 m under, 0.86; 133/121/105 and 131/118/102 with
    // the lever, 1.02. Before #1715, read as a three-pixel column on a 5 m
    // wall, CI printed 0.82 and, with the lever, 0.97.
    expect(ratio(shadow.near, shadow.far)).toBeLessThan(0.92);
    // THE CONTROL: with the term out of the program, #1588's 0.6 m band reaches
    // neither place, so the two are the same wall within 5 %, either way — the
    // same wall a metre higher, which read 0.97 to 1.03 on every wall the probe
    // has picked. Two-sided, where the old floor bounded it from below only ...
    expect(Math.abs(ratio(shadow.nearOff, shadow.farOff) - 1)).toBeLessThan(0.05);
    // ... and it is the shadow, not the wall, that darkened the near place:
    // against the same two places with the term out, the near one keeps under
    // 0.92 of its share of the far one's light (0.84 locally) ...
    expect(ratio(shadow.near, shadow.far) / ratio(shadow.nearOff, shadow.farOff)).toBeLessThan(
      0.92,
    );
    // ... while the far place, out of the shadow, is the same with it or without.
    expect(Math.abs(ratio(shadow.far, shadow.farOff) - 1)).toBeLessThan(0.03);
  });

  test('#1679 a sunlit mapped wall and its parapet are in its cornice’s shadow and not 1 m under its top, and neither with -overhang-shadows', async ({
    harnessRun,
  }, testInfo) => {
    const { corniceShadow: shadow } = await realisticTown(harnessRun);
    const rgb = (values: readonly number[]): string => values.map((c) => c.toFixed(0)).join('/');
    const measured =
      `a wall under a cornice ${shadow.projection.toFixed(2)} m proud seen from ` +
      `${shadow.metres.toFixed(0)} m, the sun ${shadow.sunDegrees.toFixed(0)}° high and square ` +
      `to it (the shadow ${shadow.depth.toFixed(2)} m under the cornice's edge): ` +
      `${rgb(shadow.parapet)} on the parapet and ${rgb(shadow.near)} 0.12 m under the wall's top ` +
      `against ${rgb(shadow.far)} 1 m under; ${rgb(shadow.parapetOff)}, ${rgb(shadow.nearOff)} ` +
      `and ${rgb(shadow.farOff)} with -overhang-shadows`;
    testInfo.annotations.push({
      type: 'the shadow under a mapped wall’s cornice',
      description: measured,
    });
    console.log(`the shadow under a mapped wall’s cornice — ${measured}`);
    const luminance = (values: readonly number[]): number =>
      0.2126 * (values[0] ?? 0) + 0.7152 * (values[1] ?? 0) + 0.0722 * (values[2] ?? 0);
    expect(shadow.aimed).toBe(true);
    for (const values of [
      shadow.near,
      shadow.far,
      shadow.parapet,
      shadow.nearOff,
      shadow.farOff,
      shadow.parapetOff,
    ]) {
      expect(values).toHaveLength(3);
    }
    // In the shadow, as #1658's under the eaves: past the tolerance of 4, three times over.
    // Measured locally (SwiftShader, 2026-10-29), a two-storey wall from 4 m:
    // 122/105/101 on the parapet and 124/107/103 0.12 m under the top against
    // 139/121/117 1 m under; 140/123/118, 142/125/120 and 139/121/117 with the lever.
    expect(luminance(shadow.far) - luminance(shadow.near)).toBeGreaterThan(12);
    expect(luminance(shadow.far) - luminance(shadow.parapet)).toBeGreaterThan(12);
    // THE CONTROL: with the term out of the program, neither place under the
    // cornice is darker than the wall past it — the same wall in the same sun —
    // and it is the shadow that darkened the two ...
    expect(luminance(shadow.nearOff) - luminance(shadow.farOff)).toBeGreaterThan(-4);
    expect(luminance(shadow.parapetOff) - luminance(shadow.farOff)).toBeGreaterThan(-4);
    expect(luminance(shadow.nearOff) - luminance(shadow.near)).toBeGreaterThan(12);
    expect(luminance(shadow.parapetOff) - luminance(shadow.parapet)).toBeGreaterThan(12);
    // ... and not the wall past it.
    expect(Math.abs(luminance(shadow.far) - luminance(shadow.farOff))).toBeLessThan(4);
  });

  test('#1679 a sunlit shop front is in its awning’s shadow above where it ends and not below, and neither with -overhang-shadows', async ({
    harnessRun,
  }, testInfo) => {
    const { awningShadow: shadow } = await realisticTown(harnessRun);
    const rgb = (values: readonly number[]): string => values.map((c) => c.toFixed(0)).join('/');
    const measured =
      `a shop front's stile ${shadow.pixels.toFixed(1)} px wide under an awning ` +
      `${shadow.projection.toFixed(2)} m deep seen from ${shadow.metres.toFixed(0)} m, the sun ` +
      `${shadow.sunDegrees.toFixed(1)}° high and ${shadow.roundDegrees.toFixed(0)}° round it ` +
      `(the shadow ${shadow.depth.toFixed(2)} m ` +
      `under the valance's foot): ${rgb(shadow.near)} 0.95 m under the top against ` +
      `${rgb(shadow.far)} 1.75 m under; ${rgb(shadow.nearOff)} and ${rgb(shadow.farOff)} ` +
      `with -overhang-shadows`;
    testInfo.annotations.push({ type: 'the shadow under a shop’s awning', description: measured });
    console.log(`the shadow under a shop’s awning — ${measured}`);
    const luminance = (values: readonly number[]): number =>
      0.2126 * (values[0] ?? 0) + 0.7152 * (values[1] ?? 0) + 0.0722 * (values[2] ?? 0);
    expect(shadow.aimed).toBe(true);
    for (const values of [shadow.near, shadow.far, shadow.nearOff, shadow.farOff]) {
      expect(values).toHaveLength(3);
    }
    // The stile is wide enough on screen that a three-pixel column is the stile's.
    expect(shadow.pixels).toBeGreaterThanOrEqual(5);
    // Measured locally (SwiftShader, 2026-10-29), a cream stile under a 1.19 m
    // awning from 4 m: 148/147/145 0.95 m under the top against 169/168/166
    // 1.75 m under; 174/173/171 and 169/168/166 with the lever.
    expect(luminance(shadow.far) - luminance(shadow.near)).toBeGreaterThan(12);
    // THE CONTROL: with the term out of the program the stile in the shadow is
    // no darker than below it (it read 5 lighter: the same stile, 0.8 m higher) ...
    expect(luminance(shadow.nearOff) - luminance(shadow.farOff)).toBeGreaterThan(-4);
    // ... and it is the shadow, not the stile, that darkened it.
    expect(luminance(shadow.nearOff) - luminance(shadow.near)).toBeGreaterThan(12);
    expect(Math.abs(luminance(shadow.far) - luminance(shadow.farOff))).toBeLessThan(4);
  });

  test('#1661 a mapped render wall is grimed 0.3 m above its floor and not 1.5 m up, and neither with -weathering', async ({
    harnessRun,
  }, testInfo) => {
    const { weathering } = await realisticTown(harnessRun);
    const rgb = (values: readonly number[]): string => values.map((c) => c.toFixed(0)).join('/');
    const measured =
      `a render wall seen from ${weathering.metres.toFixed(0)} m: ${rgb(weathering.near)} 0.3 m ` +
      `above its floor against ${rgb(weathering.far)} 1.5 m up; ${rgb(weathering.nearOff)} and ` +
      `${rgb(weathering.farOff)} with -weathering`;
    testInfo.annotations.push({ type: 'a mapped wall’s weathering', description: measured });
    console.log(`a mapped wall’s weathering — ${measured}`);
    const luminance = (values: readonly number[]): number =>
      0.2126 * (values[0] ?? 0) + 0.7152 * (values[1] ?? 0) + 0.0722 * (values[2] ?? 0);
    expect(weathering.aimed).toBe(true);
    for (const values of [weathering.near, weathering.far, weathering.nearOff, weathering.farOff]) {
      expect(values).toHaveLength(3);
    }
    const apart = luminance(weathering.far) - luminance(weathering.near);
    const apartOff = luminance(weathering.farOff) - luminance(weathering.nearOff);
    // The grime takes at least 16 % of the light at 0.3 m on the youngest
    // building (`WEATHERING.splash`), which AgX draws at about 40 % of its
    // size; the tile-breaking noise moves either reading a level or two.
    expect(apart).toBeGreaterThan(8);
    // THE CONTROL: with the term out of the program, main's 0.4 m band at the
    // foot is all that darkens the lower place, by a few levels ...
    expect(apartOff).toBeLessThan(6);
    // ... and the grime is what more than that is, past the gate's tolerance of 4.
    expect(apart - apartOff).toBeGreaterThan(4);
  });

  test('#1663 a mapped brick wall is its lintel 0.1 m over a window’s head and brick 0.5 m over, and brick at both with -facade-trims', async ({
    harnessRun,
  }, testInfo) => {
    const { facadeTrim: trim } = await realisticTown(harnessRun);
    const rgb = (values: readonly number[]): string => values.map((c) => c.toFixed(0)).join('/');
    const measured =
      `a brick wall seen from ${trim.metres.toFixed(0)} m: ${rgb(trim.lintel)} 0.1 m over a ` +
      `window's head against ${rgb(trim.over)} 0.5 m over; ${rgb(trim.lintelOff)} and ` +
      `${rgb(trim.overOff)} with -facade-trims`;
    testInfo.annotations.push({ type: 'a mapped window’s lintel', description: measured });
    console.log(`a mapped window’s lintel — ${measured}`);
    const luminance = (values: readonly number[]): number =>
      0.2126 * (values[0] ?? 0) + 0.7152 * (values[1] ?? 0) + 0.0722 * (values[2] ?? 0);
    expect(trim.aimed).toBe(true);
    for (const values of [trim.lintel, trim.over, trim.lintelOff, trim.overOff]) {
      expect(values).toHaveLength(3);
    }
    // The stone lintel is lighter than the brick round it, past the gate's tolerance of 4.
    expect(Math.abs(luminance(trim.lintel) - luminance(trim.over))).toBeGreaterThan(12);
    // THE CONTROL: with the term out of the program both are the brick ...
    expect(Math.abs(luminance(trim.lintelOff) - luminance(trim.overOff))).toBeLessThan(4);
    // ... and it is the lintel, not the wall, that changed the lower place.
    expect(Math.abs(luminance(trim.lintel) - luminance(trim.lintelOff))).toBeGreaterThan(12);
    expect(Math.abs(luminance(trim.over) - luminance(trim.overOff))).toBeLessThan(4);
  });

  test('#1586 a town’s edge is drawn when the fields beyond it fill the structure cap', async ({
    harnessRun,
  }, testInfo) => {
    const { townEdge: edge } = await realisticTown(harnessRun);
    const measured =
      `${String(edge.structures)} structures in the frame; ${String(edge.buildings)} buildings ` +
      `in ${String(edge.drawCalls)} calls, lever off ${String(edge.drawCallsOff)}`;
    testInfo.annotations.push({ type: 'a town’s edge', description: measured });
    console.log(`a town’s edge — ${measured}`);
    // The issue's frame: the procedural structures alone fill the cap — since
    // #3161 a rung of `MIXED_TOWN_EDGE_RUNG`, which the probe draws it at. At
    // the realistic rung's 36 the frame's 15 since #3132 (32 since #2848)
    // leave room, and the town is drawn whatever the ranking does.
    expect(edge.structures).toBeGreaterThanOrEqual(MIXED_TOWN_EDGE_RUNG);
    // Ranked by distance, the houses round the rider are drawn, and submitted.
    expect(edge.buildings).toBeGreaterThan(0);
    expect(edge.drawCalls).toBeGreaterThan(0);
    // THE CONTROL: with `-mapped-buildings` the belt adds no call at all.
    expect(edge.drawCallsOff).toBe(0);
  });

  test('#1549 nothing in the wood: no plan kept there and no building pixel, where -landclass draws one', async ({
    harnessRun,
  }, testInfo) => {
    const { mappedTown: town } = await realisticTown(harnessRun);
    const rgb = (values: readonly number[]): string => values.map((c) => c.toFixed(0)).join('/');
    const measured = `kept in the wood ${String(town.woodKept)}, ${String(town.woodKeptNoLand)} with -landclass; centre ${rgb(town.wood)} on, ${rgb(town.woodOff)} off; -landclass ${rgb(town.woodNoLand)} on, ${rgb(town.woodNoLandOff)} off`;
    testInfo.annotations.push({ type: 'nothing in the wood', description: measured });
    console.log(`nothing in the wood — ${measured}`);
    const apart = (a: readonly number[], b: readonly number[]): number =>
      Math.max(...[0, 1, 2].map((c) => Math.abs((a[c] ?? 0) - (b[c] ?? 0))));
    for (const values of [town.wood, town.woodOff, town.woodNoLand, town.woodNoLandOff]) {
      expect(values).toHaveLength(3);
    }
    expect(town.woodKept).toBe(0);
    // No building pixel: switching the buildings off changes nothing there.
    expect(apart(town.wood, town.woodOff)).toBeLessThan(3);
    // THE CONTROL: without the land-class mask the footprint is kept and drawn there.
    expect(town.woodKeptNoLand).toBe(1);
    expect(apart(town.woodNoLand, town.woodNoLandOff)).toBeGreaterThan(20);
  });

  test('#1550 lots in an unmapped town: houses stand on mapped built-up land with no footprints, and none with -lots', async ({
    harnessRun,
  }, testInfo) => {
    const { lots } = await realisticTown(harnessRun);
    const rgb = (values: readonly number[]): string => values.map((c) => c.toFixed(0)).join('/');
    const measured = `${String(lots.houses)} houses on built-up land in frame, ${String(lots.housesOff)} with -lots; the nearest ${rgb(lots.onRgb)} drawn, ${rgb(lots.offRgb)} with -lots`;
    testInfo.annotations.push({ type: 'lots in an unmapped town', description: measured });
    console.log(`lots in an unmapped town — ${measured}`);
    expect(lots.houses).toBeGreaterThan(0);
    expect(lots.onRgb).toHaveLength(3);
    expect(lots.offRgb).toHaveLength(3);
    // The control: with -lots the harness lists none on that stretch…
    expect(lots.housesOff).toBe(0);
    // …and the square the house was drawn in reads something else: the ground.
    const apart = Math.max(
      ...[0, 1, 2].map((c) => Math.abs((lots.onRgb[c] ?? 0) - (lots.offRgb[c] ?? 0))),
    );
    expect(apart).toBeGreaterThan(8);
  });

  test('stands its street furniture on it, the bench in Poly Haven’s planks, one call a surface — #1536', async ({
    harnessRun,
  }, testInfo) => {
    const { pavement } = await realistic(harnessRun);
    expectStreetFurniture(pavement, testInfo, 'realistic');
  });

  test('tells two instances of one shape apart by their seeded tints, and not without them — #621', async ({
    harnessRun,
  }) => {
    // Two broadleaf trees of one variant at the middle level, drawn one after
    // the other where they are seen alike, and two houses of one shape in one
    // frame, turned alike — each pair placed where `instance-tint.ts` gives
    // them the most different brightness. @see tintProbe
    const { tint } = await realistic(harnessRun);
    /** The largest channel's difference, as a share of the pair's mean there. */
    const apart = (pair: readonly (readonly number[])[]): number => {
      const [a, b] = pair;
      let widest = 0;
      for (const channel of [0, 1, 2]) {
        const [x, y] = [a?.[channel] ?? 0, b?.[channel] ?? 0];
        widest = Math.max(widest, Math.abs(x - y) / Math.max(1, (x + y) / 2));
      }
      return widest;
    };
    console.log(
      `#621: trees ${JSON.stringify(tint.trees)} against ${JSON.stringify(tint.treesControl)} ` +
        `untinted over ${JSON.stringify(tint.treePixels)} pixels — ${(100 * apart(tint.trees)).toFixed(1)} % ` +
        `against ${(100 * apart(tint.treesControl)).toFixed(1)} %; houses ${JSON.stringify(tint.houses)} ` +
        `against ${JSON.stringify(tint.housesControl)} — ${(100 * apart(tint.houses)).toFixed(1)} % ` +
        `against ${(100 * apart(tint.housesControl)).toFixed(1)} %; tints ` +
        JSON.stringify([...tint.treeTints, ...tint.houseTints]),
    );
    // The ceiling (#621's review): each instance's shift from its OWN untinted
    // reading, predicted by `instance-tint.ts` §`tintedLinear` — the arithmetic
    // the bounds are tested on — and the shader's shift held to it.
    const missOf = (
      readings: readonly (readonly number[])[],
      controls: readonly (readonly number[])[],
      tints: readonly InstanceTint[],
    ): number[] =>
      readings.map((reading, at) => {
        const control = controls[at] ?? [];
        return shiftMissedBy(reading, tintPredicted(control, tints[at] ?? NO_TINT), control);
      });
    const treeMisses = missOf(tint.trees, tint.treesControl, tint.treeTints);
    const houseMisses = missOf(tint.houses, tint.housesControl, tint.houseTints);
    console.log(
      `#621: each shift against tintedLinear's — trees missed by ${treeMisses.map((m) => m.toFixed(2)).join(', ')}, ` +
        `houses by ${houseMisses.map((m) => m.toFixed(2)).join(', ')}`,
    );
    // Non-vacuity: both trees were drawn, and big enough for a mean to mean something.
    for (const pixels of tint.treePixels) expect(pixels).toBeGreaterThan(TINT_TREE_MINIMUM_PIXELS);
    // THE CONTROL: with every bound at nothing, the two of each pair read back
    // alike — so what separates them below is the tint, not the light, the
    // fog or the side each is seen from.
    expect(apart(tint.treesControl)).toBeLessThan(TINT_CONTROL_MAXIMUM);
    expect(apart(tint.housesControl)).toBeLessThan(TINT_CONTROL_MAXIMUM);
    // The product: the same pairs, told apart.
    expect(apart(tint.trees)).toBeGreaterThan(TINT_PRODUCT_MINIMUM);
    expect(apart(tint.houses)).toBeGreaterThan(TINT_PRODUCT_MINIMUM);
    // THE CEILING: each instance shifted as its tint predicts. A floor alone
    // passed the shader with its hue turned in radians where it meant degrees
    // — the trees 34.8 % apart and the houses mauve.
    expect(treeMisses).toHaveLength(2);
    expect(houseMisses).toHaveLength(2);
    for (const miss of [...treeMisses, ...houseMisses]) {
      expect(miss).toBeLessThan(TINT_SHIFT_TOLERANCE);
    }
  });

  test('darkens the ground under a tree by the blob’s stated strength, from both sides — #620', async ({
    harnessRun,
  }) => {
    // A tree 7 m ahead: the ground in its blob's core against the ground 5 m
    // away, drawn and hidden, both on evened ground; and a tree whose blob
    // reaches the road's edge, read on the verge beside it. @see groundBlobProbe
    const { grounding } = await realistic(harnessRun);
    const mean = (rgb: readonly number[]): number =>
      ((rgb[0] ?? 0) + (rgb[1] ?? 0) + (rgb[2] ?? 0)) / 3;
    const luminance = (rgb: readonly number[]): number =>
      0.2126 * linearOfByte(rgb[0] ?? 0) +
      0.7152 * linearOfByte(rgb[1] ?? 0) +
      0.0722 * linearOfByte(rgb[2] ?? 0);
    const scaled = (rgb: readonly number[], share: number): number[] =>
      rgb.map((channel) => channel * share);
    const ratio = luminance(grounding.probe) / luminance(grounding.reference);
    const controlRatio = luminance(grounding.probeHidden) / luminance(grounding.referenceHidden);
    // What the blob took off the encoded pixel at its own middle: the drawn
    // ground against the same ground with the blobs hidden.
    const darkening = 1 - mean(grounding.probe) / mean(grounding.probeHidden);
    // The issue's ratio, predicted through the pipeline from the unblobbed
    // ground: the blob is blended over the ENCODED pixel (three tone-maps and
    // encodes inside the ground's own shader), and luminance is WCAG's.
    const ratioAt = (strength: number): number =>
      luminance(scaled(grounding.probeHidden, 1 - strength)) / luminance(grounding.referenceHidden);
    console.log(
      `#620: probe ${JSON.stringify(grounding.probe.map(Math.round))} against ` +
        `${JSON.stringify(grounding.reference.map(Math.round))} ${grounding.referenceMetres.toFixed(1)} m ` +
        `away (rims ${grounding.probeRim.toFixed(2)}, ${grounding.referenceRim.toFixed(2)}, lie ${grounding.referenceLie.toFixed(5)}); luminance ratio ${ratio.toFixed(3)}, ` +
        `control ${controlRatio.toFixed(3)} (evened to ${String(grounding.evenedRange)} bytes); encoded darkening ${darkening.toFixed(3)} against ` +
        `${String(GROUND_BLOB_DARKNESS)} stated, window [${GROUND_BLOB_WINDOW[0].toFixed(2)}, ` +
        `${GROUND_BLOB_WINDOW[1].toFixed(2)}] → ratio [${ratioAt(GROUND_BLOB_WINDOW[1]).toFixed(3)}, ` +
        `${ratioAt(GROUND_BLOB_WINDOW[0]).toFixed(3)}]; verge ${mean(grounding.verge).toFixed(1)} ` +
        `against ${mean(grounding.vergeHidden).toFixed(1)} (rim ${grounding.vergeRim.toFixed(2)}); ` +
        `${String(grounding.drawCalls)} draw calls against ${String(grounding.drawCallsHidden)} hidden; ` +
        `${String(grounding.blobs)} blobs, ${String(grounding.triangles)} triangles; the wooded frame ` +
        `${String(grounding.woodedBlobs)} blobs, ${String(grounding.woodedTriangles)} triangles`,
    );
    // Non-vacuity: the probe is ground inside the blob's core, the reference
    // ground the blob does not reach, 5 m off, and no tree covers either.
    expect(grounding.probeClear).toBe(true);
    expect(grounding.probeRim).toBeLessThanOrEqual(0.35);
    expect(grounding.referenceClear).toBe(true);
    expect(grounding.referenceRim).toBeGreaterThanOrEqual(1);
    expect(grounding.referenceMetres).toBeCloseTo(5, 1);
    // It passed every condition it is chosen by, and is not the point taken
    // when nothing does; and the ground there lies as the probe's (#4722).
    expect.soft(grounding.referenceFound).toBe(true);
    expect.soft(grounding.referenceLie).toBeGreaterThan(GROUND_BLOB_SAME_LIE);
    // THE CONTROL: with the blobs hidden the two points read alike, so what
    // separates them below is the blob, not the ground's texture or light.
    expect(Math.abs(controlRatio - 1)).toBeLessThan(0.03);
    // And not by luck (#4702): on the product's ground each strip reads
    // whichever part of a photograph it falls on, and the two can agree or not.
    // So the ground is evened for these reads, and here is that it was.
    expect(grounding.evenedRange).toBeLessThan(EVENED_RANGE_MAXIMUM);
    // Evened in the photographs, that is: a strip reads one byte wide with the
    // surface detail left on too, and the control passes at 1.026 (#4722). So
    // the road and the ground were drawn by programs without it…
    expect(grounding.evenedSurfaces).toHaveLength(2);
    for (const key of grounding.evenedSurfaces) {
      for (const name of SURFACE_DETAIL_KEYS) expect(key).not.toMatch(name);
    }
    // …and the ladder's top is drawn by programs with it, each of them under
    // BOTH names, so the names above are the ones it goes by.
    expect(grounding.topSurfaces).toHaveLength(2);
    for (const key of grounding.topSurfaces) {
      for (const name of SURFACE_DETAIL_KEYS) expect(key).toMatch(name);
    }
    // The strength, BOTH sides: the encoded darkening at the middle within
    // the window about the stated 0.3 — neither a blob too faint to read nor
    // one darker than it says.
    expect(GROUND_BLOB_DARKNESS).toBe(GROUND_BLOB_STATED);
    expect(darkening).toBeGreaterThan(GROUND_BLOB_WINDOW[0]);
    expect(darkening).toBeLessThan(GROUND_BLOB_WINDOW[1]);
    // And the issue's own ratio, both sides of what that window predicts.
    expect(ratio).toBeGreaterThan(ratioAt(GROUND_BLOB_WINDOW[1]));
    expect(ratio).toBeLessThan(ratioAt(GROUND_BLOB_WINDOW[0]));
    // The road's edge: the verge under B's blob darkens — a blob reaches the
    // edge. That the product's planes stop it there is `ground-blob.test.ts`'
    // hairpin: here the blob lies below the tarmac and the road's depth hides
    // it (@see groundBlobProbe). That the shader obeys a plane is the clip
    // case below.
    expect(grounding.edgeClear).toBe(true);
    expect(grounding.vergeRim).toBeLessThan(0.6);
    expect(mean(grounding.verge) / mean(grounding.vergeHidden)).toBeLessThan(0.9);
    // THE SHIPPED CLIP (#686's review): tree A's blob with a plane forced
    // through its middle keeping the screen's right half. The kept point
    // darkens by the blob's own alpha there and the clipped one not at all;
    // the control — both planes the no-op — darkens both. Each read against
    // the same point with the blobs hidden. @see groundBlobClip
    const { clip } = grounding;
    const darkened = (drawn: readonly number[], hidden: readonly number[]): number =>
      1 - mean(drawn) / mean(hidden);
    const clipFigures = (name: string, at: typeof clip.kept): string =>
      `${name} ${at.metres.toFixed(2)} m (${at.pixels.toFixed(0)} px) from the plane, rim ` +
      `${at.rim.toFixed(2)}, alpha ${at.expected.toFixed(3)}, forced ${at.expectedForced.toFixed(3)}: forced ` +
      `${darkened(at.forced, at.hidden).toFixed(3)}, control ${darkened(at.control, at.hidden).toFixed(3)}`;
    console.log(
      `#620 clip: ${clipFigures('kept', clip.kept)}; ${clipFigures('clipped', clip.clipped)}`,
    );
    expect(clip.measured).toBe(true);
    expect(clip.kept.clear).toBe(true);
    expect(clip.clipped.clear).toBe(true);
    expect(clip.kept.metres).toBeGreaterThan(0);
    expect(clip.clipped.metres).toBeLessThan(0);
    // Non-vacuity: both points are where the blob is dark.
    expect(clip.kept.expected).toBeGreaterThan(0.15);
    expect(clip.clipped.expected).toBeGreaterThan(0.15);
    for (const at of [clip.kept, clip.clipped]) {
      // The control darkens both halves by the blob's alpha, from both sides.
      expect(Math.abs(darkened(at.control, at.hidden) - at.expected)).toBeLessThan(0.05);
    }
    expect(
      Math.abs(darkened(clip.kept.forced, clip.kept.hidden) - clip.kept.expectedForced),
    ).toBeLessThan(0.05);
    // #4876: and the kept point is in the plane's fade, neither whole nor gone,
    // so what the line above holds is the fade and not a cut.
    expect(clip.kept.expectedForced).toBeGreaterThan(0.06);
    expect(clip.kept.expectedForced).toBeLessThan(clip.kept.expected - 0.06);
    expect(clip.clipped.expectedForced).toBe(0);
    expect(Math.abs(darkened(clip.clipped.forced, clip.clipped.hidden))).toBeLessThan(0.02);
    // The cost: one draw call for every blob, two triangles each.
    expect(grounding.drawCalls - grounding.drawCallsHidden).toBe(1);
    expect(grounding.blobs).toBe(2);
    expect(grounding.triangles).toBe(4);
    expect(grounding.woodedBlobs).toBeGreaterThan(0);
    expect(grounding.woodedTriangles).toBe(2 * grounding.woodedBlobs);
    expect(grounding.woodedTriangles).toBeLessThanOrEqual(124);
  });

  test('draws the snow beside the rider with no colour of its own and no streaks, and not as a flat sheet — #4728', async ({
    harnessRun,
  }) => {
    // One block of ground 3 m up the road from the rider and 8 m right of its
    // centre line, read off the same frame under full snow, with no snow (the
    // grass, the control) and under snow with every photograph at its mean
    // (the flat sheet). @see nearSnowProbe
    const { nearSnow } = await realistic(harnessRun);
    const { snow, grass, evened } = nearSnow;
    const figures = (name: string, grain: typeof snow): string =>
      `${name} ${JSON.stringify(grain.mean.map(Math.round))} tint ${grain.tint.toFixed(4)}, ` +
      `streaks ${grain.streaks.toFixed(4)}, unevenness ${grain.unevenness.toFixed(4)}`;
    console.log(
      `#4728: ${nearSnow.metres.toFixed(1)} m from the camera; ${figures('snow', snow)}; ` +
        `${figures('grass', grass)}; ${figures('evened', evened)} ` +
        `(range ${String(nearSnow.evenedRange)} bytes)`,
    );
    // Non-vacuity: the block is in the frame, beside the camera, where the
    // snow's grain is all but whole (it is gone by SNOW_GRAIN_FADE_METRES[1]),
    // and nothing but ground is in it: evened, every pixel of it is the same.
    expect(nearSnow.inFrame).toBe(true);
    expect(nearSnow.metres).toBeGreaterThan(0);
    expect(nearSnow.metres).toBeLessThan(10);
    expect(nearSnow.evenedRange).toBeLessThan(EVENED_RANGE_MAXIMUM);
    // And snow was drawn: lighter in every channel than the grass at its lightest.
    expect(Math.min(...snow.mean)).toBeGreaterThan(Math.max(...grass.mean) * 1.5);
    // THE CONTROL: the grass there has a grain with a colour and a pixel-wide
    // streak to it, so each figure below sees what the snow must not have.
    expect(grass.tint).toBeGreaterThan(0.02);
    expect(grass.streaks).toBeGreaterThan(0.01);
    // No colour of its own: what is left is what the light and the normal map
    // give any ground. Read 0.0024 against the grass's 0.0397; with the grass's
    // colour kept in the snow's grain it read 0.0263.
    expect.soft(snow.tint).toBeLessThan(grass.tint * NEAR_SNOW_TINT_SHARE);
    // No streaks: 0.0048 against the grass's 0.0244; read with no blur, 0.0123.
    expect.soft(snow.streaks).toBeLessThan(grass.streaks * NEAR_SNOW_STREAK_SHARE);
    // And not a flat sheet: 0.0136 against the grass's 0.0453; with the grain
    // taken out of the snow altogether it read 0.0036, and evened it is nought.
    expect.soft(snow.unevenness).toBeGreaterThan(grass.unevenness * NEAR_SNOW_UNEVENNESS_SHARE);
    expect(evened.unevenness).toBeLessThan(snow.unevenness / 4);
  });

  test('lays half a cover of snow in patches, white and bare where the plants beside the road are told it is — #4759', async ({
    harnessRun,
  }) => {
    // Ground beside a level road, read from two places on it, against
    // `snowLyingAt` of the same places. @see partSnowProbe
    const { places } = (await realistic(harnessRun)).partSnow;
    const lights = (keep: (lying: number) => boolean): number[] =>
      places.filter(({ lying }) => keep(lying)).map(({ light }) => light);
    const white = lights((lying) => lying > 0.97);
    const bare = lights((lying) => lying < 0.03);
    console.log(
      `#4759: ${String(places.length)} places; ${String(white.length)} white, light ` +
        `${Math.min(...white).toFixed(0)} to ${Math.max(...white).toFixed(0)}; ` +
        `${String(bare.length)} bare, light ${Math.min(...bare).toFixed(0)} to ${Math.max(...bare).toFixed(0)}`,
    );
    // Non-vacuity: some of each.
    expect(white.length).toBeGreaterThan(10);
    expect(bare.length).toBeGreaterThan(10);
    // Every white place is lighter than every bare one, and by a long way.
    // One even wash reads the same in both. White read 187 to 195, bare 102 to 118.
    expect(Math.min(...white)).toBeGreaterThan(Math.max(...bare) * 1.25);
  });

  test('compiles every program that draws a rider, each reading a route’s stored light and the device’s shade alike — #4644', async ({
    harnessRun,
  }) => {
    const { riderPrograms } = (await realisticTown(harnessRun)).streetArrival.firstFrames;
    console.log(`#4644 rider programs: ${JSON.stringify(riderPrograms)}`);
    // Whose each is, the shadow's among them. One is missing here if a part of
    // a rider is no longer lit by where the rider is.
    expect([...new Set(riderPrograms.map(({ part }) => part))].sort()).toEqual([
      'body',
      'frame',
      'helmet',
      'metal',
      'people',
      'rubber',
      'shadow',
      'stylised rider',
    ]);
    // The two shades are one program's, turned by a uniform, so each is compiled with both.
    expect(riderPrograms.filter(({ linked }) => !linked)).toEqual([]);
    expect(riderPrograms.filter(({ part, stored }) => part !== 'shadow' && !stored)).toEqual([]);
    // WebGL 2 promises a program 16 textures in a fragment and 16 in a vertex.
    expect(Math.max(...riderPrograms.map(({ textures }) => textures))).toBeLessThanOrEqual(16);
  });

  test('compiles every shader it draws with — #501, the realistic half', async ({ harnessRun }) => {
    // The default world's half is required: §"the default world compiles its
    // shaders and fetches none of the realistic set".
    expect((await harnessRun('?realistic')).shaderErrors).toEqual([]);
  });

  test('fetches the realistic set when asked — the control for the default world fetching none', async ({
    harnessRun,
  }) => {
    // The default world's half is required (the describe named above); this
    // is what shows the filter it applies matches the set's URLs at all.
    const asked = await harnessRun('?realistic');
    expect(asked.requested.filter((url) => url.includes('/realistic/')).length).toBeGreaterThan(10);
  });

  test('wears only materials three-renderer.ts constructed, on every visible mesh — D-11', async ({
    harnessRun,
  }) => {
    const measured = await realistic(harnessRun);
    expect(measured.visibleStandard).toBeGreaterThan(5);
    expect(measured.visibleStandardConstructed).toBe(measured.visibleStandard);
    // What a glTF's extensions would have made GLTFLoader build, had one got through.
    expect(measured.visiblePhysical).toBe(0);
    // The far band is drawn, and it too is this file's own material.
    expect(measured.visibleImpostorsConstructed).toBeGreaterThan(0);
  });

  test('keeps the road one draw call, and its gradient readable after the light and AgX — #242, #425', async ({
    harnessRun,
  }) => {
    const measured = await realistic(harnessRun);
    expect(measured.drawCalls - measured.drawCallsWithoutRoad).toBe(1);
    const contrast = (a: number, b: number): number =>
      (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    // #622 publishes the margin: the fog and its valley haze now reach this
    // pixel too, so a change to either is read against it here.
    console.log(
      `the realistic road's gradient after the light and AgX — climb ${measured.climbLuminance.toFixed(4)}, ` +
        `descent ${measured.descentLuminance.toFixed(4)}: ` +
        `${contrast(measured.climbLuminance, measured.descentLuminance).toFixed(3)}:1 against ` +
        `${String(MINIMUM_TINT_CONTRAST_RATIO)}:1 (${contrast(measured.unwornClimbLuminance, measured.unwornDescentLuminance).toFixed(3)}:1 ` +
        `with #628's wear off); the level control ` +
        `${contrast(measured.levelClimbLuminance, measured.levelDescentLuminance).toFixed(4)}:1`,
    );
    // The criterion, read off the drawing buffer: the tint still separates the
    // steepest climb from the steepest descent over the photographic road.
    expect(measured.descentLuminance).toBeGreaterThan(measured.climbLuminance);
    expect(contrast(measured.climbLuminance, measured.descentLuminance)).toBeGreaterThanOrEqual(
      MINIMUM_TINT_CONTRAST_RATIO,
    );
    // #628: and WITH the wear on, the road keeps most of its margin — 3.5 of
    // the 3.889 it reads with the wear off, which `road-wear.ts`
    // §`MAXIMUM_WEAR_SHARE` is solved against (with the surface's allowance).
    expect(contrast(measured.climbLuminance, measured.descentLuminance)).toBeGreaterThanOrEqual(
      WORN_ROAD_CONTRAST_FLOOR,
    );
    // The control: the same probe on two level roads reads alike, so what was
    // measured above is the tint and not where the probe landed.
    expect(contrast(measured.levelClimbLuminance, measured.levelDescentLuminance)).toBeLessThan(
      1.05,
    );
    // And the photograph reached the GPU: this world samples textures.
    expect(measured.texturesCreated).toBeGreaterThan(5);
  });

  test('wears the road: a wheel track reads lighter than its lane, and not with the wear off — #628', async ({
    harnessRun,
  }) => {
    const { roadWear } = await realistic(harnessRun);
    expect(roadWear.measured).toBe(true);
    const share = (track: number, middle: number): number => track / middle - 1;
    const worn = share(roadWear.track, roadWear.middle);
    const control = share(roadWear.trackControl, roadWear.middleControl);
    console.log(
      `the worn road at ${roadWear.distance.toFixed(0)} m: the wheel track ${roadWear.track.toFixed(4)} ` +
        `against its lane ${roadWear.middle.toFixed(4)} (${(worn * 100).toFixed(2)} %); ` +
        `with the wear off ${roadWear.trackControl.toFixed(4)} against ${roadWear.middleControl.toFixed(4)} ` +
        `(${(control * 100).toFixed(2)} %)`,
    );
    // A floor AND a ceiling (#621, #678): the track is lighter by more than
    // the photograph's own spread, and by no more than the wear's clamp could
    // make it after the light.
    expect(worn).toBeGreaterThan(WHEEL_TRACK_FLOOR);
    expect(worn).toBeLessThan(WHEEL_TRACK_CEILING);
    // The control: with the wear off the same two strips read alike, so the
    // difference above is the wear and not the grain, the sheen or the angle.
    expect(Math.abs(control)).toBeLessThan(WHEEL_TRACK_FLOOR);
    // #879: what the colour clamp does not reach — the track's roughness and
    // relief, through the specular term — on the two tints the cue is between.
    // Each is read against the same strips with the wear OFF, so the
    // photograph's grain under them divides out.
    const bySlope = new Map(roadWear.slopes.map((reading) => [reading.slope, reading]));
    const moved = (slope: 'climb' | 'descent', mode: 'surface' | 'worn'): number => {
      const reading = bySlope.get(slope);
      if (reading === undefined) throw new Error(`no ${slope} read`);
      return (
        share(reading[mode].track, reading[mode].middle) -
        share(reading.off.track, reading.off.middle)
      );
    };
    for (const slope of ['climb', 'descent'] as const) {
      console.log(
        `the wheel track on the steepest ${slope}: its surface alone ` +
          `${(moved(slope, 'surface') * 100).toFixed(2)} %, the whole wear ` +
          `${(moved(slope, 'worn') * 100).toFixed(2)} %`,
      );
    }
    // The allowance the arithmetic spends, the WRONG way for the cue — a
    // lighter climb or a darker descent — and a ceiling the other way.
    expect(moved('climb', 'surface')).toBeLessThan(SURFACE_WEAR_ALLOWANCE);
    expect(moved('descent', 'surface')).toBeGreaterThan(-SURFACE_WEAR_ALLOWANCE);
    for (const slope of ['climb', 'descent'] as const) {
      expect(Math.abs(moved(slope, 'surface'))).toBeLessThan(WHEEL_TRACK_CEILING);
    }
    // Its controls, that the strips are on the wheel track and the switch took
    // effect: on the descent the whole wear reads the track lighter, and on the
    // climb the surface alone reads it darker by more than the grain's spread.
    expect(moved('descent', 'worn')).toBeGreaterThan(WHEEL_TRACK_FLOOR);
    expect(moved('climb', 'surface')).toBeLessThan(-WHEEL_TRACK_FLOOR);
  });

  test('blends the ground: a steep bank reads as rock where level grass beside it does not — #627', async ({
    harnessRun,
  }) => {
    const { groundBlend: blend } = await realistic(harnessRun);
    expect(blend.measured).toBe(true);
    const range = (values: readonly number[]): { low: number; high: number } => ({
      low: Math.min(...values),
      high: Math.max(...values),
    });
    const grass = range(blend.levels);
    const grassControl = range(blend.levelsControl);
    console.log(
      `the ground's contrast on the hill: a bank ${blend.bank.toFixed(4)} against level grass ` +
        `${grass.low.toFixed(4)} to ${grass.high.toFixed(4)}; with the rock off ` +
        `${blend.bankControl.toFixed(4)} against ${grassControl.low.toFixed(4)} to ` +
        `${grassControl.high.toFixed(4)} (${String(blend.rockPixels)} px of rock, ` +
        `${String(blend.bankSquares)} squares, ${String(blend.levels.length)} level)`,
    );
    // Non-vacuity: there was a bank, the blend drew rock on it, and there is
    // level grass enough beside it to know how grass reads.
    expect(blend.rockPixels).toBeGreaterThan(BLEND_MINIMUM_ROCK_PIXELS);
    expect(blend.bankSquares).toBeGreaterThan(0);
    expect(blend.levels.length).toBeGreaterThanOrEqual(4);
    // The bank reads unlike any of the grass beside it, by a margin — and by
    // no more than a photograph can (a ceiling).
    expect(blend.bank - grass.high).toBeGreaterThan(BLEND_MARGIN);
    expect(blend.bank).toBeGreaterThan(grass.high * BLEND_FACTOR);
    expect(blend.bank).toBeLessThan(BLEND_CEILING);
    // The control: with the rock blend off the bank is grass again, and reads
    // inside the grass-to-grass spread — widened by BLEND_LIGHT_FACTOR either
    // way, because the bank is grass under a raking light the level squares
    // are not under, and a normal map's relief shows more in one.
    expect(blend.bankControl).toBeLessThanOrEqual(grassControl.high * BLEND_LIGHT_FACTOR);
    expect(blend.bankControl).toBeGreaterThanOrEqual(grassControl.low / BLEND_LIGHT_FACTOR);
  });

  test('wears ambientCG’s rock face where the slope’s rock is, and nowhere the slope’s rock is not — #1274', async ({
    harnessRun,
  }) => {
    const { groundBlend: blend } = await realistic(harnessRun);
    expect(blend.measured).toBe(true);
    console.log(
      `#1274: the bank's contrast is ${blend.bank.toFixed(4)} in the crag's photograph and ` +
        `${blend.bankScree.toFixed(4)} in the scree's (the crag off), against ` +
        `${blend.bankControl.toFixed(4)} as grass; the crag changed ` +
        `${String(blend.cragPixels)} of the rock's ${String(blend.rockPixels)} px, and ` +
        `${String(blend.cragWithoutRock)} px of the frame with the slope's rock off`,
    );
    // Non-vacuity: there is a bank of rock in the frame to wear anything.
    expect(blend.rockPixels).toBeGreaterThan(BLEND_MINIMUM_ROCK_PIXELS);
    // The crag is what the bank is drawn in: taking it off changes most of
    // the rock's pixels — every one but those the two photographs happen to
    // agree on to within a rounding.
    expect(blend.cragPixels).toBeGreaterThan(blend.rockPixels * CRAG_ROCK_SHARE);
    // The control: with the slope's rock off there is no crag ANYWHERE. Not
    // one pixel of the frame moves with the crag's switch, to the last bit —
    // so what the crag is drawn on is the slope's rock and nothing else.
    expect(blend.cragWithoutRock).toBe(0);
    // And the switch's other position is the bank as it was before #1274 —
    // the scree's photograph, which reads unlike the grass the same bank is
    // with its rock off, by #627's own margin — rather than grass, or nothing.
    expect(blend.bankScree - blend.bankControl).toBeGreaterThan(BLEND_MARGIN);
    expect(blend.bankScree).toBeLessThan(BLEND_CEILING);
  });

  test('takes the ground’s blend and the road’s wear out of their programs with the owner’s cost levers, and nothing else — #1523', async ({
    harnessRun,
  }) => {
    const { surfacePrograms: programs } = await realistic(harnessRun);
    expect(programs.measured).toBe(true);
    const { drawn, groundBlendOff, roadWearOff } = programs;
    console.log(
      `#1523: the ground's program holds ${String(drawn.ground.length)} uniforms, ` +
        `${String(groundBlendOff.ground.length)} with its blend out; the road's ` +
        `${String(drawn.road.length)}, ${String(roadWearOff.road.length)} with its wear out`,
    );
    // The blend's six maps, its shares and the tree line; the wear's patches,
    // its switch and its colour terms — by the names the GPU linked.
    const blendUniforms = [
      'vergeMap',
      'vergeNormalMap',
      'rockMap',
      'rockNormalMap',
      'cragMap',
      'cragNormalMap',
      'treeLine',
      'groundShares',
    ];
    const wearUniforms = ['roadPatches[0]', 'roadWear', 'roadWearColour'];
    // The control, the default load: the product's programs hold both, so a
    // read that found nothing cannot pass the lines below.
    for (const name of blendUniforms) expect(drawn.ground, name).toContain(name);
    for (const name of wearUniforms) expect(drawn.road, name).toContain(name);
    // `-ground-blend`: none of the blend in the ground's program, which is
    // still the photographic ground — and the road's program untouched.
    for (const name of blendUniforms) expect(groundBlendOff.ground, name).not.toContain(name);
    expect(groundBlendOff.ground).toContain('map');
    expect(groundBlendOff.ground).toContain('normalMap');
    expect(groundBlendOff.road).toEqual(drawn.road);
    // `-road-wear`: none of the wear in the road's program, which still wears
    // its photograph — and the ground's program untouched.
    for (const name of wearUniforms) expect(roadWearOff.road, name).not.toContain(name);
    expect(roadWearOff.road).toContain('map');
    expect(roadWearOff.ground).toEqual(drawn.ground);
  });

  test('draws the road’s wear and the ground’s blend the same, bounded, as unbounded — and the cost levers still change them — #1523', async ({
    harnessRun,
  }) => {
    const { surfaceBounds: bounds } = await realistic(harnessRun);
    expect(bounds.measured).toBe(true);
    const { road, bank } = bounds;
    for (const [name, frame] of [
      ['road', road],
      ['bank', bank],
    ] as const) {
      console.log(
        `#1523 ${name}: bounded against unbounded, largest channel step ${String(frame.largest)}, ` +
          `${String(frame.differing)} of ${String(frame.pixels)} pixels differ; ` +
          `-road-wear moves ${String(frame.wearOff)}, -ground-blend ${String(frame.blendOff)}`,
      );
    }
    console.log(
      `#1523: the road frame stands at ${String(bounds.distance)} m with a patch ${bounds.patchAhead.toFixed(1)} m ahead`,
    );
    expect(road.drawn).toBe(true);
    expect(bank.drawn).toBe(true);
    expect(bounds.patchAhead).toBeGreaterThanOrEqual(8);
    // The controls first: each of #1526's levers changes the frame it is
    // about, by thousands of pixels — so a read-back that saw nothing, or a
    // lever that stopped working, cannot pass the tolerance below.
    expect(road.wearOff).toBeGreaterThan(SURFACE_CONTROL_PIXELS);
    expect(road.blendOff).toBeGreaterThan(SURFACE_CONTROL_PIXELS);
    expect(bank.blendOff).toBeGreaterThan(SURFACE_CONTROL_PIXELS);
    // The same arithmetic, term for term, with the terms that added nought
    // left out: not one pixel may move, on the road or on the bank.
    expect(road.largest).toBeLessThanOrEqual(SURFACE_BOUNDS_TOLERANCE);
    expect(bank.largest).toBeLessThanOrEqual(SURFACE_BOUNDS_TOLERANCE);
  });

  test('draws the road in its photograph’s hue, spares the paint, tones the tarmac and wears the grass at the road’s edge — #4639', async ({
    harnessRun,
  }) => {
    const { surfaceLook: look } = await realistic(harnessRun);
    console.log(`#4639 surfaces: ${JSON.stringify(look)}`);
    expect(look.measured).toBe(true);
    // The carriageway: the tint at its own luminance in the photograph's hue,
    // as `tarmacColour` has it from the photograph's own file. The light and
    // the grain cancel; what is left is the sheen, which is in both frames and
    // draws every ratio a little towards 1, and the bytes' rounding.
    for (const channel of [0, 1, 2] as const) {
      expect(
        Math.abs(look.hue[channel] - look.huePredicted[channel]),
        `the road's hue, channel ${String(channel)}`,
      ).toBeLessThan(ROAD_HUE_TOLERANCE);
    }
    // Non-vacuity: a road left in its tint is far outside that, both ways.
    expect(look.huePredicted[0]).toBeGreaterThan(1 + 2 * ROAD_HUE_TOLERANCE);
    expect(look.huePredicted[2]).toBeLessThan(1 - 2 * ROAD_HUE_TOLERANCE);
    // The paint is no tarmac: not one byte of it moves with the hue.
    expect(look.paintSamples).toBeGreaterThan(50);
    expect(look.paintLargest).toBe(0);
    // The tarmac's tone is drawn. It moves the road by 3 % at the most, a byte
    // or two, so it is counted and not sized; its bound is the unit suite's.
    expect(look.tarmacToned).toBeGreaterThan(TARMAC_TONED_SHARE);
    // The grass's tone is drawn past the worn band, and is a tone: its blue
    // over red hardly moves there.
    expect(look.grassLargest).toBeGreaterThan(GRASS_TONED_SHARE);
    expect(Math.abs(look.grassBlue - 1)).toBeLessThan(WORN_BLUE_FALL);
    // And beside the road's EDGE the grass is worn towards earth.
    expect(look.grassBlue - look.wornBlue).toBeGreaterThan(WORN_BLUE_FALL);
  });

  test('draws the snow’s grain beside the camera and none of it past 30 m, read off strips at known distances — #4723', async ({
    harnessRun,
  }) => {
    const { distanceFades: fades } = await realistic(harnessRun);
    const snow = fadeRead(fades.snow, SNOW_GRAIN_NEAR_METRES);
    const snowless = fadeRead({ metres: fades.snow.metres, stations: fades.snowless });
    console.log(
      `${fadeLine('snow', fades.snow.stations, snow)}\n` +
        fadeLine('no snow', fades.snowless, snowless),
    );
    expect(snow.inFrame).toBe(true);
    // THE CONTROLS. Another photograph is another picture: under the snow
    // beside the camera, and with no snow at every distance. So the swap
    // works, and the far strips are of ground that a photograph is drawn on:
    // EVERY one of them, #4766. A village's side road lay across three (60 m,
    // 63 m and 67 m), and the swap moved nothing in two and half of the third.
    expect(snow.near.changed).toBeGreaterThan(0);
    expect(snowless.far.changed).toBeGreaterThan(0);
    expect(snowless.far.still).toBe(0);
    // #4783: and by more than one byte, which is a rounding away from still.
    // The strip that moves least is 94 m out, by 3; one 112 m out moved by 1.
    expect(snowless.far.weakest).toBeGreaterThan(1);
    // Past the fade's end the snow is drawn from the photograph's mean over
    // itself, which is 1 whatever the photograph: not one byte moves. A fade
    // that never begins leaves the grain there, and this is red.
    expect(snow.far.pixels).toBeGreaterThanOrEqual(FADE_FAR_PIXELS);
    expect(snow.far.changed).toBe(0);
  });

  test('tones the tarmac near the camera and not at all past where its tone fades out — #4723', async ({
    harnessRun,
  }) => {
    const { distanceFades: fades } = await realistic(harnessRun);
    const tarmac = fadeRead(fades.tarmac);
    const road = fadeRead({ metres: fades.tarmac.metres, stations: fades.tarmacDrawn });
    console.log(
      `${fadeLine('tarmac', fades.tarmac.stations, tarmac)}\n` +
        fadeLine('tarmac, the road against none', fades.tarmacDrawn, road),
    );
    expect(tarmac.inFrame).toBe(true);
    // THE CONTROL: nearer than the fade begins the tone moves the carriageway.
    expect(tarmac.near.changed).toBeGreaterThan(0);
    // #4766: every strip past the fade's end is of road that was drawn. Two
    // rows past the corridor's end were read until then, 8 pixels of sky.
    expect(tarmac.far.furthest).toBeLessThan(fades.roadEnds);
    // #4783, THE CONTROL past the end: every pixel counted there is one the
    // road is drawn in. Take the road away and each of them moves, by more
    // than the worn verge beside it does (#4915).
    expect(road.far.changed).toBe(tarmac.far.pixels);
    // Past its end the tone is not run, so the road is the road without it to
    // the byte. A fade that never begins tones the road there, 3 pixels of
    // the 30 measured on 2026-12-26, each by one level, and this is red.
    expect(tarmac.far.pixels).toBeGreaterThanOrEqual(FADE_FAR_PIXELS);
    expect(tarmac.far.changed).toBe(0);
  });

  test('tones the grass near the camera and not at all past where its tone fades out — #4723', async ({
    harnessRun,
  }) => {
    const { distanceFades: fades } = await realistic(harnessRun);
    const grass = fadeRead(fades.grass);
    const ground = fadeRead({ metres: fades.grass.metres, stations: fades.grassGround });
    console.log(
      `${fadeLine('grass', fades.grass.stations, grass)}\n` +
        fadeLine('grass, grey ground against black', fades.grassGround, ground),
    );
    expect(grass.inFrame).toBe(true);
    // THE CONTROL: nearer than the fade begins the tone moves the grass.
    expect(grass.near.changed).toBeGreaterThan(0);
    // #4766, THE CONTROL past the end: every pixel counted there is ground
    // that was drawn. Each follows the ground's colour, and sky does not: of
    // the 60 read until then 49 were sky, and they met the floor below.
    expect(ground.far.changed).toBe(grass.far.pixels);
    // Past its end the tone is not run, so the grass is the grass without it
    // to the byte. A fade that never begins tones the grass there, 53 pixels
    // of the 55 measured on 2026-12-26, and this is red.
    expect(grass.far.pixels).toBeGreaterThanOrEqual(FADE_FAR_PIXELS);
    expect(grass.far.changed).toBe(0);
  });

  test('breaks the worn verge up near the camera and draws it even past where the break-up fades out — #4723', async ({
    harnessRun,
  }) => {
    const { distanceFades: fades } = await realistic(harnessRun);
    const verge = fadeRead(fades.verge);
    const worn = fadeRead({ metres: fades.verge.metres, stations: fades.vergeDrawn });
    console.log(
      `${fadeLine('verge', fades.verge.stations, verge)}\n` +
        fadeLine('verge, worn against not', fades.vergeDrawn, worn),
    );
    expect(verge.inFrame).toBe(true);
    // THE CONTROL: nearer than the fade begins, 0.6 m up the road is another
    // piece of the break-up's noise, and the verge is drawn differently.
    expect(verge.near.changed).toBeGreaterThan(0);
    // #4783, THE CONTROL past the end: every pixel counted there is of the
    // worn verge. Take the wear away and each of them moves, and by less than
    // the road does, which goes with it and has no break-up to read (#4915).
    expect(worn.far.changed).toBe(verge.far.pixels);
    // Past its end the break-up is its mean wherever the rider is: not one
    // byte moves. A fade that never begins leaves the noise there, 22 pixels
    // of the 38 measured on 2026-12-26, and this is red.
    expect(verge.far.pixels).toBeGreaterThanOrEqual(FADE_FAR_PIXELS);
    expect(verge.far.changed).toBe(0);
  });

  test('shades the road under a tree, leaves open ground as it was, draws the same shade from the next window and reads a file’s — #4682', async ({
    harnessRun,
  }) => {
    const { shade } = await realistic(harnessRun);
    console.log(`#4682 shade: ${JSON.stringify(shade)}`);
    expect(shade.measured).toBe(true);
    // The bake held the one tree of the frame, and every window asked for was baked whole.
    expect(shade.casters).toBe(1);
    expect(shade.bakes).toBeGreaterThanOrEqual(2);
    // #4641: stored light in the window's place: a whole shadow where the file
    // has one, nothing where it has none, and no bake while all of it is drawn.
    expect(shade.storedShare).toEqual({ sky: 1, sun: 1 });
    expect(shade.fileShaded).toBeLessThan(SHADE_DRAWN_SHARE);
    expect(shade.fileShaded).toBeGreaterThan(SHADE_DEEPEST_SHARE);
    expect(shade.fileOpenLargest).toBe(0);
    expect(shade.fileBakes).toBe(0);
    // #4644: and stored shade is on a rider in it, whose back the sky still
    // lights, and is not on one up the road past it.
    expect(shade.riderSamples).toBeGreaterThan(SHADE_PROBE_SAMPLES);
    expect(shade.riderShaded).toBeLessThan(RIDER_SHADED_SHARE);
    expect(shade.riderShaded).toBeGreaterThan(SHADE_DEEPEST_SHARE);
    expect(shade.riderOpenLargest).toBe(0);
    // #4644: and so is the device's own, on a rider under the tree.
    expect(shade.riderUnderTreeSamples).toBeGreaterThan(SHADE_PROBE_SAMPLES);
    expect(shade.riderUnderTree).toBeLessThan(RIDER_UNDER_TREE_SHARE);
    expect(shade.riderUnderTree).toBeGreaterThan(SHADE_DEEPEST_SHARE);
    // #4644: a rider's own shadow is on the road in the sun, and gives way to
    // the shade it is in.
    expect(shade.shadowSamples).toBeGreaterThanOrEqual(10);
    expect(shade.shadowInOpen).toBeLessThan(SHADOW_IN_OPEN_SHARE);
    expect(shade.shadowInShade).toBeGreaterThan(SHADOW_IN_SHADE_SHARE);
    // #4644: and the ground lights a rider from below, with what the sky gives
    // it and with what the sun does.
    expect(shade.bounceSamples).toBeGreaterThan(SHADE_PROBE_SAMPLES);
    expect(shade.bounceOfSky).toBeGreaterThan(BOUNCE_OF_SKY_LEAST);
    expect(shade.bounceOfSun).toBeGreaterThan(BOUNCE_OF_SUN_LEAST);
    // Under the tree the ground is as dark as under the file's whole shadow or
    // darker, the leaves overhead taking some of the sky's light too, and is no hole.
    expect(shade.shadedSamples).toBeGreaterThan(SHADE_PROBE_SAMPLES);
    expect(shade.shaded).toBeLessThan(shade.fileShaded + SHADE_WHOLE_TOLERANCE);
    expect(shade.shaded).toBeGreaterThan(SHADE_DEEPEST_SHARE);
    // Clear of it not one byte moves: the shade is where a caster is and nowhere else.
    expect(shade.openSamples).toBeGreaterThan(SHADE_PROBE_SAMPLES);
    expect(shade.openLargest).toBe(0);
    // The window moved 20 m and the shade did not: its soft rim is in the
    // samples, and no sample of it moves by more than a byte's rounding.
    expect(shade.rimSamples).toBeGreaterThan(SHADE_PROBE_SAMPLES);
    expect(shade.rebakeLargest).toBeLessThanOrEqual(SHADE_REBAKE_TOLERANCE);
    // What a bake costs: its passes on six frames of its eight, none of them
    // more than a cast's three calls, and nothing once it is shown.
    expect(shade.bakeCalls).toHaveLength(SHADE_PIECES.length + 2);
    expect(shade.bakeCalls.filter((calls) => calls !== 0)).toHaveLength(6);
    expect(Math.max(...shade.bakeCalls)).toBeLessThanOrEqual(SHADE_BAKE_MOST_CALLS);
    expect(Math.min(...shade.bakeCalls)).toBe(0);
    expect(shade.bakeCalls.slice(SHADE_PIECES.length - 1)).toEqual([0, 0, 0]);
  });

  test('draws the firs the same after their depth pre-pass as without it — and draws none with the EQUAL test alone — #1523', async ({
    harnessRun,
  }) => {
    const { firPrepass: prepass } = await realistic(harnessRun);
    expect(prepass.measured).toBe(true);
    console.log(
      `#1523 firs: pre-pass against none, largest channel step ${String(prepass.largest)}, ` +
        `${String(prepass.differing)} of ${String(prepass.pixels)} pixels differ; ` +
        `the EQUAL test with no pre-pass moves ${String(prepass.unprepared)}; ` +
        `${String(prepass.calls)} draw calls with the pre-pass, ${String(prepass.callsWithout)} without`,
    );
    // The control first: with the EQUAL test and nothing laid before it, the
    // firs are not drawn — so the full pass really is tested against the
    // pre-pass's depth, and a frame with no fir in it cannot pass below.
    expect(prepass.unprepared).toBeGreaterThan(FIR_PREPASS_CONTROL_PIXELS);
    // The pre-pass is drawn: one more call for each fir mesh in the frame.
    expect(prepass.calls).toBeGreaterThan(prepass.callsWithout);
    expect(prepass.calls - prepass.callsWithout).toBeLessThanOrEqual(FIR_PREPASS_MOST_CALLS);
    // And it is a cost, never a picture: not one pixel moves.
    expect(prepass.largest).toBeLessThanOrEqual(FIR_PREPASS_TOLERANCE);
  });

  test('draws no tree, shrub or rock on a village’s ground, where the same frame left wooded draws some — #1534', async ({
    harnessRun,
  }) => {
    const { settlementClearing: clearing } = await realistic(harnessRun);
    expect(clearing.measured).toBe(true);
    console.log(
      `#1534: ${String(clearing.pieces)} pieces of village ground; ` +
        `${String(clearing.onGround)} of ${String(clearing.drawn)} instances on them, ` +
        `${String(clearing.woodedOnGround)} of ${String(clearing.woodedDrawn)} left wooded; ` +
        `${String(clearing.streetOnGround)} street trees on it`,
    );
    // The control: the same frame with the rule off draws vegetation on the
    // village's ground, so a probe that read nothing, or a frame with no
    // village in it, cannot pass the line after it.
    expect(clearing.pieces).toBeGreaterThan(0);
    expect(clearing.woodedOnGround).toBeGreaterThan(0);
    // #3319: but a street tree, which stands beside the village's pavement by
    // design and is counted apart — and is drawn, so the parting is not vacuous.
    expect(clearing.onGround).toBe(0);
    expect(clearing.streetOnGround).toBeGreaterThan(0);
    // And the frame still has its countryside.
    expect(clearing.drawn).toBeGreaterThan(0);
  });

  test('stands a gantry at the finish, lettered from the app’s own glyphs, for two calls and only there — #679', async ({
    harnessRun,
  }) => {
    const { gantry } = await realistic(harnessRun);
    expect(gantry.measured).toBe(true);
    expect(gantry.inReach).toBe(true);
    console.log(
      `the finish gantry's banner: lettering ${gantry.lettering.toFixed(4)} (mean ` +
        `${gantry.mean.map((c) => c.toFixed(0)).join('/')}); with the gantries off ` +
        `${gantry.letteringOff.toFixed(4)} (${gantry.meanOff.map((c) => c.toFixed(0)).join('/')}). ` +
        `Near the line +${String(gantry.callsNear)} calls, +${String(gantry.trianglesNear)} triangles ` +
        `(${String(gantry.boxes)} boxes, ${String(gantry.banners)} banners); mid-route ` +
        `+${String(gantry.callsMiddle)} and +${String(gantry.trianglesMiddle)}`,
    );
    // The banner was drawn, and its lettering reads: a floor on the contrast
    // across the strip, and a ceiling.
    expect(gantry.banners).toBe(1);
    expect(gantry.lettering).toBeGreaterThan(GANTRY_LETTERING_FLOOR);
    expect(gantry.lettering).toBeLessThan(GANTRY_LETTERING_CEILING);
    // Control 1: with the gantries off, the same strip reads what is behind
    // it — the sky — which has no lettering.
    expect(gantry.letteringOff).toBeLessThan(GANTRY_LETTERING_FLOOR);
    // The cost: two draw calls near the line, inside #679's triangle ceiling.
    expect(gantry.callsNear).toBe(2);
    expect(gantry.trianglesNear).toBeGreaterThan(0);
    expect(gantry.trianglesNear).toBeLessThanOrEqual(GANTRY_TRIANGLE_CEILING);
    // Control 2: mid-route, nothing at all.
    expect(gantry.callsMiddle).toBe(0);
    expect(gantry.trianglesMiddle).toBe(0);
  });

  test('draws the wordmark on the start and finish gates and on a billboard, from its KTX2, and nothing with them off — #966, #978', async ({
    harnessRun,
  }) => {
    const { logos } = await realistic(harnessRun);
    expect(logos.measured).toBe(true);
    console.log(
      `#966 (realistic): the gate's board ${String(logos.gateLettering)} of ${String(logos.stripPixels)} ` +
        `lettering (off ${String(logos.gateLetteringOff)}); the billboard's ${String(logos.billboardLettering)} ` +
        `(off ${String(logos.billboardLetteringOff)}); ${String(logos.gateBoards)} board(s) at the gate, ` +
        `${String(logos.billboardBoards)} at the billboard, +${String(logos.calls)} call; ` +
        `strip means ${logos.gateMean.join('/')} and ${logos.billboardMean.join('/')}; ` +
        `#978: the finish gate's board ${String(logos.finishLettering)} (off ` +
        `${String(logos.finishLetteringOff)}), ${String(logos.finishBoards)} board(s), mean ${logos.finishMean.join('/')}`,
    );
    expectWordmarkRead(logos);
  });

  test('draws the wordmark from its KTX2 the right way up, and a turned one reads turned — #966', async ({
    harnessRun,
  }) => {
    const { logos } = await realistic(harnessRun);
    expect(logos.measured).toBe(true);
    expectWordmarkUpright(logos);
  });

  test('lets the water reflect the sky it is under, by Fresnel — the grazing water reflects more — #629', async ({
    harnessRun,
  }) => {
    const measured = await realistic(harnessRun);
    const water = measured.waterReflection;
    expect(water.measured).toBe(true);
    // Non-vacuity: a lake, many rows deep, and the realistic water drew it —
    // the environment map, which the stylised ladder's top must not keep.
    expect(water.reflects).toBe(true);
    expect(measured.waterReflectsAfterStepDown).toBe(false);
    // Each band's Fresnel term, read back: the drawn frame's departure from
    // the water's own body, against the reference's at a known F. The fog,
    // the sky and the body cancel (`game-harness.ts` §`WaterReflectionMeasurement`).
    const fresnel = (band: WaterBand, drawn: number): number =>
      (FRESNEL_REFERENCE * (drawn - band.body)) / (band.reference - band.body);
    const near = fresnel(water.near, water.near.drawn);
    const far = fresnel(water.far, water.far.drawn);
    const nearControl = fresnel(water.near, water.near.control);
    const farControl = fresnel(water.far, water.far.control);
    console.log(
      `the lake's Fresnel term read back: near ${near.toFixed(3)}, grazing ${far.toFixed(3)}; ` +
        `held at ${String(FRESNEL_CONTROL)}, ${nearControl.toFixed(3)} and ${farControl.toFixed(3)} ` +
        `(${String(water.rows)} rows, ${String(water.pixels)} px)`,
    );
    expect(water.rows).toBeGreaterThan(WATER_BAND_ROWS * 2);
    expect(water.pixels).toBeGreaterThan(1_000);
    // Fresnel-shaped, bounded both ways: the grazing water reflects much more
    // of the sky than the near water, the near water is still water (F0 is
    // 0.02, not 0), and neither reads past a whole reflection.
    expect(far - near).toBeGreaterThan(WATER_FRESNEL_MARGIN);
    expect(near).toBeGreaterThan(0);
    expect(far).toBeLessThan(WATER_FRESNEL_CEILING);
    // The control: Fresnel held at a constant reads that constant in both
    // bands, within 2 % — so the difference above is the Fresnel term and not
    // the fog, the angle to the sun or which part of the sky a band faces.
    expect(Math.abs(farControl - nearControl)).toBeLessThan(0.02 * FRESNEL_CONTROL);
    expect(Math.abs(nearControl - FRESNEL_CONTROL)).toBeLessThan(0.02 * FRESNEL_CONTROL);
  });

  test('hands the GPU every realistic texture compressed, and the RGBA8 control is labelled a fallback — #618', async ({
    harnessRun,
  }) => {
    const { textures, firstFrameMs, loadMs } = await realistic(harnessRun);
    // Non-vacuity, and EXACT (#618's review — a floor let up to eight maps go
    // missing): ten surface maps, twenty structure maps (#1548 added six), and every map in a
    // model plus its impostor, once per IMAGE, read off the committed files the
    // way `realistic-textures.test.ts` reads them.
    expect(textures.worn.length).toBe(realisticImageCount());
    expect(textures.uploaded).toBe(textures.worn.length);
    expect(textures.uploads).toHaveLength(textures.uploaded);
    // Which block formats THIS context gets. ⚠️ SwiftShader offers ASTC and
    // ETC — measured on 2026-09-27, against #618's own premise that it offers
    // neither — so on a Mac this reads ASTC and ETC2, the tablet's formats.
    // On the CI runner `KTX2Loader`'s own Linux rule turns them off, and it
    // reads BC7: still a GPU block format, and published so.
    const expected = textures.desktopRule ? ['BC7'] : ['ASTC 4x4', 'ETC2 RGB', 'ETC2 RGBA'];
    for (const format of textures.uploads) expect(expected, format).toContain(format);
    for (const texture of textures.worn)
      expect(expected, JSON.stringify(texture)).toContain(texture.format);
    // Nothing uploaded uncompressed — the claim.
    expect(textures.uploads).not.toContain('RGBA8');
    // ⚠️ THE CONTROL: the same file, through a loader told the device offers
    // no compressed format, goes up as RGBA8 AND says so. Without it, every
    // assertion above could be true of labels that said "compressed" whatever
    // was uploaded.
    expect(textures.control.uploads).toEqual(['RGBA8']);
    expect(textures.control.format).toBe('RGBA8 (fallback)');
    expect(textures.control.compressed).toBe(false);
    expect(expected).not.toContain(textures.control.uploads[0]);
    // The sky is #618's one exclusion: half-float, for PMREMGenerator.
    expect(textures.sky.format).toBe('half-float');
    // The GPU bytes, bounded BOTH ways (#618's review, #621's lesson — a floor
    // proves presence, not correctness): each texture is exactly its format's
    // block chain, every level down to 1×1, at 16 bytes a 4×4 block for ASTC
    // 4×4, ETC2 RGBA and BC7 and 8 for ETC2 RGB. A transcode that zeroed a
    // level, doubled one or dropped the chain is red here, on either runner.
    for (const texture of textures.worn) {
      expect(texture.width, JSON.stringify(texture)).toBeGreaterThanOrEqual(4);
      expect(texture.height, JSON.stringify(texture)).toBeGreaterThanOrEqual(4);
      expect(texture.bytes, JSON.stringify(texture)).toBe(
        blockChainBytes(texture.width, texture.height, BLOCK_BYTES[texture.format] ?? Number.NaN) *
          texture.layers,
      );
    }
    const mib = (bytes: number): string => (bytes / 2 ** 20).toFixed(1);
    const held = textures.worn.reduce((sum, texture) => sum + texture.bytes, 0);
    const counts = new Map<string, number>();
    for (const format of textures.uploads) counts.set(format, (counts.get(format) ?? 0) + 1);
    console.log(
      `#618: ${String(textures.uploaded)} realistic textures uploaded as ` +
        `${[...counts].map(([format, count]) => `${String(count)} ${format}`).join(', ')}` +
        `${textures.desktopRule ? " (KTX2Loader's Linux desktop rule)" : ''}, ${mib(held)} MiB; ` +
        `the sky ${mib(textures.sky.bytes)} MiB at half-float; the control ${textures.control.format}; ` +
        `offered ${textures.offered.join(' ')} on ${textures.platform}; ` +
        `loaded in ${loadMs.toFixed(0)} ms, first realistic frame at ${firstFrameMs.toFixed(0)} ms (SwiftShader)`,
    );
  });

  test('#1548 the new surfaces load compressed', async ({ harnessRun }) => {
    const { textures } = await realistic(harnessRun);
    // ⚠️ On `?realistic`, not `?realistic&corridor=archive` as #1548 wrote it:
    // that query is #1539's, which has not landed, and the town surfaces are
    // loaded with every other structure surface whatever the corridor is.
    const town = textures.worn.filter(
      (texture) =>
        texture.surface !== undefined &&
        (TOWN_STRUCTURE_SURFACES as readonly string[]).includes(texture.surface),
    );
    // Non-vacuity, and EXACT: a colour and a normal map for each of the three,
    // named by surface rather than counted among the structures.
    expect(town.map((texture) => texture.surface).sort()).toEqual(
      TOWN_STRUCTURE_SURFACES.flatMap((surface) => [surface, surface]).sort(),
    );
    const expected = textures.desktopRule ? ['BC7'] : ['ASTC 4x4', 'ETC2 RGB'];
    for (const texture of town) {
      expect(expected, JSON.stringify(texture)).toContain(texture.format);
      // At the 1K the owner's ruling kept — the plaster is published 2:1 —
      // and exactly its block chain.
      const maps =
        REALISTIC_STRUCTURE_SURFACES[texture.surface as (typeof TOWN_STRUCTURE_SURFACES)[number]];
      expect(texture.width, JSON.stringify(texture)).toBe(1024);
      expect(texture.height, JSON.stringify(texture)).toBe(1024 / (maps.aspect ?? 1));
      expect(texture.bytes, JSON.stringify(texture)).toBe(
        blockChainBytes(texture.width, texture.height, BLOCK_BYTES[texture.format] ?? Number.NaN) *
          texture.layers,
      );
    }
    // ⚠️ THE CONTROL, #618's: the same probe's loader told the device offers
    // no compressed format uploads RGBA8 and says so — the label above can
    // tell a compressed texture from a fallback.
    expect(textures.control.uploads).toEqual(['RGBA8']);
    expect(textures.control.compressed).toBe(false);
    expect(expected).not.toContain(textures.control.format);
  });

  test('draws the canopy after the opaque world, and the frame is the same picture — #619 lever 1', async ({
    harnessRun,
  }) => {
    const measured = await realistic(harnessRun);
    const { foliageOrder: ordered, foliageOrderControl: control } = measured;
    // Non-vacuity: the wooded frame has leaves AND an opaque world to order.
    expect(ordered.cut).toBeGreaterThan(0);
    expect(ordered.opaque).toBeGreaterThan(0);
    // Every alpha-tested leaf and billboard after the last opaque draw…
    expect(ordered.cutBeforeOpaque).toBe(0);
    // …where the CONTROL — the order three chose unasked, materials first —
    // drew some of the canopy before the ground, the road or a house. Without
    // it, "no leaf before the opaque world" could be a frame that happened to
    // put them there anyway.
    expect(control.cutBeforeOpaque).toBeGreaterThan(0);
    expect(control.cut).toBe(ordered.cut);
    // And the order is a cost, never a picture: the depth test keeps the
    // nearest fragment whichever arrives first.
    expect(measured.foliageOrderChangedPixels).toBe(0);
  });

  test('draws the sky after the world and the hills after the sky, and the frame is the same picture — #4750', async ({
    harnessRun,
  }) => {
    const measured = await realistic(harnessRun);
    const { skyOrder: last, skyOrderControl: control } = measured;
    // Non-vacuity: the wooded frame has an opaque world to draw the sky after,
    // and a transparent pass that must still follow it.
    expect(last.world).toBeGreaterThan(0);
    expect(last.transparent).toBeGreaterThan(0);
    // The sky and the hills, after every opaque draw and every leaf…
    expect(last.backdrops).toBe(2);
    expect(last.worldBeforeBackdrop).toBe(last.world);
    // …and before everything transparent, which is blended over them.
    expect(last.transparentBeforeBackdrop).toBe(0);
    // THE CONTROL: the sky as three's own background, which is no mesh of the
    // scene's, so the hills are the one backdrop draw, and the frame's first.
    expect(control.backdrops).toBe(1);
    expect(control.worldBeforeBackdrop).toBe(0);
    expect(control.world).toBe(last.world);
    expect(control.transparent).toBe(last.transparent);
    // And the order is a cost, never a picture: it is three's own program and
    // three's own cube, at the far plane. A sky that reached no cube (three's
    // internal contract, `SkyBackdrop`) would be black here, and a sky that
    // covered the hills would differ along the whole horizon.
    expect(measured.skyOrderChangedPixels).toBe(0);
    console.log(
      `#4750: the sky and the hills after ${String(last.worldBeforeBackdrop)} of ` +
        `${String(last.world)} opaque draws and before ${String(last.transparent)} transparent; ` +
        `unasked, the hills before all ${String(control.world)}; ` +
        `${String(measured.skyOrderChangedPixels)} pixels differ`,
    );
  });

  test('samples the photographs one mip coarser on the realistic floor only — #619 lever 2', async ({
    harnessRun,
  }) => {
    const measured = await realistic(harnessRun);
    // The realistic floor carries the bias, and the shaders read it: taking it away changes the picture.
    expect(measured.textureBiasReducedShare).toBeGreaterThan(0.01);
    // THE CONTROL: the top rung carries none, so taking it away changes nothing.
    expect(measured.textureBiasTopShare).toBe(0);
    // The stylised world is not checked here and cannot be: a view drawing it
    // writes 0 into the shared bias, so forcing its rung to 1 reaches no
    // shader. `realistic-renderer.test.ts` §"biases nothing the stylised world
    // draws" holds it, at the material.
    console.log(
      `#619: a mip coarser changes ${(measured.textureBiasReducedShare * 100).toFixed(1)} % of the ` +
        `realistic floor's wooded frame; foliage ${String(measured.foliageOrder.cut)} cut draws ` +
        `after ${String(measured.foliageOrder.opaque)} opaque, against ` +
        `${String(measured.foliageOrderControl.cutBeforeOpaque)} before an opaque draw unasked`,
    );
  });

  test('reads the front tyre’s tread back between a floor and a ceiling and over three times its control, and the control under the floor — #624', async ({
    harnessRun,
  }) => {
    // A square of the front tyre's tread, facing a camera brought low, as the
    // product draws it and with the rubber's normal map off. @see treadProbe
    const { tread } = await realistic(harnessRun);
    console.log(
      `#624: the front tyre's tread, ${String(tread.pixels)} pixels ${tread.distanceMetres.toFixed(2)} m ` +
        `from the eye — luma variance ${tread.variance.toFixed(2)} (mean ${tread.mean.toFixed(1)}), ` +
        `${tread.controlVariance.toFixed(2)} with the normal map off, against a floor of ` +
        `${String(TREAD_VARIANCE_FLOOR)} and a ceiling of ${String(TREAD_VARIANCE_CEILING)}, ` +
        `${(tread.variance / Math.max(1e-6, tread.controlVariance)).toFixed(2)}× the control against ` +
        `${String(TREAD_VARIANCE_OVER_CONTROL)}×; ` +
        `the same square with no bicycle ${tread.emptyMean.toFixed(1)}`,
    );
    // Non-vacuity: the square is the tyre — dark rubber where the empty frame
    // is road — and it is the square the probe says it is.
    expect(tread.pixels).toBe(27);
    expect(tread.mean).toBeLessThan(tread.emptyMean / 2);
    expect(tread.mean).toBeGreaterThan(5);
    // THE CONTROL: the tyre's own curve and the light across it, with no
    // tread, fall under the floor — so what clears it below is the tread.
    expect(tread.controlVariance).toBeLessThan(TREAD_VARIANCE_FLOOR);
    // The product, bounded BOTH ways (#621's lesson): a tread drawn at half
    // strength is under the floor, and one drawn at twice it over the ceiling.
    expect(tread.variance).toBeGreaterThan(TREAD_VARIANCE_FLOOR);
    expect(tread.variance).toBeLessThan(TREAD_VARIANCE_CEILING);
    // And relative to the control, which does not move with the light: the
    // tread must add at least twice the variance the bare curve has.
    // @see TREAD_VARIANCE_OVER_CONTROL
    expect(tread.variance).toBeGreaterThan(TREAD_VARIANCE_OVER_CONTROL * tread.controlVariance);
  });

  test('still tells the three realistic bicycles apart by their tints, on the paint that now has a roughness map — #624, #368', async ({
    harnessRun,
  }) => {
    // The same bicycle, the same place and light, drawn as each rider in turn;
    // a square of its fork leg read back. @see treadProbe
    const {
      tread: { forks },
    } = await realistic(harnessRun);
    console.log(`#624: the fork as the rider, the bot and the ghost — ${JSON.stringify(forks)}`);
    const channelsApart = (a: readonly number[], b: readonly number[]): number =>
      Math.max(...[0, 1, 2].map((channel) => Math.abs((a[channel] ?? 0) - (b[channel] ?? 0))));
    for (const colour of [forks.rider, forks.bot, forks.ghost]) expect(colour).toHaveLength(3);
    // Non-vacuity: the pale paint is there, not the road or the sky.
    expect(Math.min(...forks.rider)).toBeGreaterThan(60);
    expect(channelsApart(forks.rider, forks.bot)).toBeGreaterThan(30);
    expect(channelsApart(forks.rider, forks.ghost)).toBeGreaterThan(30);
    expect(channelsApart(forks.bot, forks.ghost)).toBeGreaterThan(30);
    // Each in its own hue: the bot's orange is red over blue, the ghost's slate
    // blue over red, and the rider's white tint leaves the paint's own grey.
    expect((forks.bot[0] ?? 0) - (forks.bot[2] ?? 0)).toBeGreaterThan(30);
    expect((forks.ghost[2] ?? 0) - (forks.ghost[0] ?? 0)).toBeGreaterThan(5);
  });

  test('reads the kit’s pattern on the rider’s back, over its floor and under its ceiling, and its mean colour under the floor — #623', async ({
    harnessRun,
  }) => {
    // A square of the middle of the rider's back, from a camera brought close
    // behind, as the product draws it and with the kit in its own mean colour.
    // @see kitProbe
    const { kit } = await realistic(harnessRun);
    console.log(
      `#623: the rider's back, ${String(kit.pixels)} pixels — luma variance ${kit.variance.toFixed(2)} ` +
        `(mean ${kit.mean.toFixed(1)}), ${kit.controlVariance.toFixed(2)} in the kit's mean colour, ` +
        `against a floor of ${String(KIT_VARIANCE_FLOOR)} and a ceiling of ${String(KIT_VARIANCE_CEILING)}; ` +
        `the same square with no rider ${kit.emptyMean.toFixed(1)}; the back as the rider, the bot ` +
        `and the ghost ${JSON.stringify(kit.backs)}`,
    );
    // Non-vacuity: the square is the rider — it reads differently from the
    // road behind it — and it is the size the probe says.
    expect(kit.pixels).toBe(289);
    expect(Math.abs(kit.mean - kit.emptyMean)).toBeGreaterThan(10);
    // THE CONTROL: the body's shape, relief and light alone, in one colour.
    expect(kit.controlVariance).toBeLessThan(KIT_VARIANCE_FLOOR);
    // The product, bounded BOTH ways.
    expect(kit.variance).toBeGreaterThan(KIT_VARIANCE_FLOOR);
    expect(kit.variance).toBeLessThan(KIT_VARIANCE_CEILING);
    // The kit's own colour, bounded both ways: the jersey is the app's accent,
    // a dark teal — green and blue over red — and never washed out to white.
    const [r, g, b] = kit.backs.rider as [number, number, number];
    expect(g - r).toBeGreaterThan(KIT_HUE_MARGIN);
    expect(b - r).toBeGreaterThan(KIT_HUE_MARGIN);
    expect(Math.max(r, g, b)).toBeLessThan(KIT_BRIGHTEST);
    expect(Math.min(r, g, b)).toBeGreaterThan(KIT_DARKEST);
    // #368 on a textured body: each pair of the three told apart.
    const apart = (x: readonly number[], y: readonly number[]): number =>
      Math.max(...[0, 1, 2].map((channel) => Math.abs((x[channel] ?? 0) - (y[channel] ?? 0))));
    expect(apart(kit.backs.rider, kit.backs.bot)).toBeGreaterThan(KIT_TINTS_APART);
    expect(apart(kit.backs.rider, kit.backs.ghost)).toBeGreaterThan(KIT_TINTS_APART);
    expect(apart(kit.backs.bot, kit.backs.ghost)).toBeGreaterThan(KIT_TINTS_APART);
    // …and each in #368's own hue, which the pairwise distances above could
    // not see go: the pacer's red over its green, the ghost's blue over its.
    const [botRed, botGreen] = kit.backs.bot as [number, number, number];
    expect(botRed - botGreen).toBeGreaterThan(BACK_BOT_RED_OVER_GREEN.floor);
    expect(botRed - botGreen).toBeLessThan(BACK_BOT_RED_OVER_GREEN.ceiling);
    const [, ghostGreen, ghostBlue] = kit.backs.ghost as [number, number, number];
    expect(ghostBlue - ghostGreen).toBeGreaterThan(BACK_GHOST_BLUE_OVER_GREEN.floor);
    expect(ghostBlue - ghostGreen).toBeLessThan(BACK_GHOST_BLUE_OVER_GREEN.ceiling);
  });

  test('dresses the rider’s back in the kit colour the rider chose, and in the house kit when told the house kit — #623', async ({
    harnessRun,
  }) => {
    // The same square as the case above, the same frame, drawn after the view
    // was told a non-default palette entry through the product's own
    // `setRiderKit` — and then, the control, told the house kit again. A
    // renderer that ignored the choice reads both as the house teal, and the
    // chosen magenta's red over its green is then negative. @see kitProbe
    const { kit } = await realistic(harnessRun);
    const [red, green, blue] = kit.chosen.back as [number, number, number];
    const [houseRed, houseGreen, houseBlue] = kit.house as [number, number, number];
    console.log(
      `#623: the rider's back in ${kit.chosen.colour} ${JSON.stringify(kit.chosen.back)}, ` +
        `and told the house kit again ${JSON.stringify(kit.house)} ` +
        `(the product's house back ${JSON.stringify(kit.backs.rider)})`,
    );
    expect(kit.chosen.colour).toBe('magenta');
    // Magenta: red over green AND blue over green, each bounded both ways.
    expect(red - green).toBeGreaterThan(CHOSEN_BACK_RED_OVER_GREEN.floor);
    expect(red - green).toBeLessThan(CHOSEN_BACK_RED_OVER_GREEN.ceiling);
    expect(blue - green).toBeGreaterThan(CHOSEN_BACK_BLUE_OVER_GREEN.floor);
    expect(blue - green).toBeLessThan(CHOSEN_BACK_BLUE_OVER_GREEN.ceiling);
    expect(red).toBeGreaterThan(blue);
    // THE CONTROL: told the house kit, the same frame reads the house teal —
    // green over red within the house kit's own band — and matches the
    // product's own house back to within a byte or two.
    expect(houseGreen - houseRed).toBeGreaterThan(KIT_HUE_MARGIN);
    expect(houseBlue - houseRed).toBeGreaterThan(KIT_HUE_MARGIN);
    expect(houseGreen - houseRed).toBeLessThan(HOUSE_BACK_GREEN_OVER_RED_CEILING);
    for (const channel of [0, 1, 2]) {
      expect(Math.abs((kit.house[channel] ?? 0) - (kit.backs.rider[channel] ?? 255))).toBeLessThan(
        3,
      );
    }
    // #623's review (B1): on a ride the realistic rider is dressed ONLY by the
    // realistic drawing's constructor — `GameView` dresses a new view before its
    // first realistic render builds the drawing, and a step down and back builds
    // it again. The view dressed magenta while stepped down, then stepped back,
    // must read magenta's two bands; the house read above is the control that
    // the same square in the house kit reads otherwise.
    // @see KitMeasurement.dressedWithNoDrawing
    const dressed = kit.dressedWithNoDrawing;
    console.log(
      `#623: dressed while the view held no realistic drawing, then drawn ${JSON.stringify(dressed)}`,
    );
    expect(dressed).toHaveLength(3);
    const [dressedRed, dressedGreen, dressedBlue] = dressed as [number, number, number];
    expect(dressedRed - dressedGreen).toBeGreaterThan(CHOSEN_BACK_RED_OVER_GREEN.floor);
    expect(dressedRed - dressedGreen).toBeLessThan(CHOSEN_BACK_RED_OVER_GREEN.ceiling);
    expect(dressedBlue - dressedGreen).toBeGreaterThan(CHOSEN_BACK_BLUE_OVER_GREEN.floor);
    expect(dressedBlue - dressedGreen).toBeLessThan(CHOSEN_BACK_BLUE_OVER_GREEN.ceiling);
    // And the two are not one colour.
    expect(Math.abs(red - houseRed)).toBeGreaterThan(KIT_TINTS_APART);
  });

  /**
   * #625: how far the realistic rider's shoulders must move across the
   * bicycle between two frames half a stroke apart, at least and at most:
   * 6 cm and 10 cm. `bicycle.ts` §`TRUNK_ROCK_RADIANS` is a 6° rock, and on
   * the hoods' 58° back it puts 8.9 cm there, on this live context and on
   * the body the jsdom half poses alike (the readings are of fixed crank
   * angles, so they do not vary from run to run).
   *
   * - **The floor, 6 cm since #2153**, and 2.5 cm until then, which a rock
   *   put back to 3° passed: that rock measures 4.5 cm on this body, so
   *   undoing the owner's 6° now goes red.
   * - **The ceiling, 10 cm since PR #2116's third pass** sat the hoods' back
   *   up from 48° to 58° (Refs #1999), and 8 cm until then: the same angle
   *   about the hips carries shoulders that are higher. A doubled rock,
   *   about 17.7 cm, still fails it.
   */
  const SHOULDER_ROCK_FLOOR_METRES = 0.06;
  const SHOULDER_ROCK_CEILING_METRES = 0.1;

  /**
   * #626: how much of its own bounding rectangle a bicycle's shadow may fill —
   * under 0.6, where the round blob, a solid ellipse, fills about π/4 (0.785).
   * ⚠️ Not the aspect #626 named: a cast shadow is long along the sun's throw
   * whatever casts it, and `realistic-textures.test.ts` prints the table.
   */
  const RIDER_SHADOW_FILL_BELOW = 0.6;
  /**
   * The silhouette's darkness where it covers the ground wholly, as the share
   * of the ENCODED pixel it takes away — since #4644 what a tree's shadow takes
   * off the same road in this frame's light (`rider-light.ts`
   * §`shadowDarkness`; 0.45 whatever the light until then), written here a
   * second time on purpose, as #620's `GROUND_BLOB_STATED` is. ± 0.05 is a
   * CHOSEN tolerance, #620's.
   * #872's review: a floor on the shape alone passed a black shadow.
   */
  const RIDER_SHADOW_STATED = 0.48;
  const RIDER_SHADOW_WINDOW = [RIDER_SHADOW_STATED - 0.05, RIDER_SHADOW_STATED + 0.05] as const;

  test('turns the realistic rider’s legs with the cranks, and holds them when the cadence goes — #369, #349', async ({
    harnessRun,
  }) => {
    const measured = await realistic(harnessRun);
    expect(measured.crankTurnPixels).toBeGreaterThan(50);
    expect(measured.crankHeldPixels).toBe(0);
  });

  test('turns the realistic rider’s wheels, and the steered one about its own axle — #4944', async ({
    harnessRun,
  }) => {
    const { wheelTurn } = await realistic(harnessRun);
    console.log(`#4944: pixels the wheels change ${JSON.stringify(wheelTurn)}`);
    expect(wheelTurn.held).toBe(0);
    expect(wheelTurn.turned).toBeGreaterThan(200);
    // The whole way round puts every spoke back, but for a 32-bit number's rounding.
    expect(wheelTurn.wholeTurn).toBeLessThan(wheelTurn.turned / 20);
    // With the bars turned the spokes move in the same two discs: a wheel
    // turned about its old axle would swing out of its own.
    expect(wheelTurn.steeredTurned).toBeGreaterThan(200);
    expect(wheelTurn.steeredTurned).toBeLessThan(wheelTurn.turned * 1.25);
  });

  test('rocks the realistic rider’s shoulders with the stroke, and not with the cadence gone — #625', async ({
    harnessRun,
  }) => {
    const measured = await realistic(harnessRun);
    console.log(
      `#625: shoulders half a stroke apart ${(measured.shoulderRock * 100).toFixed(2)} cm across ` +
        `the bicycle pedalling; control, no cadence: ${(measured.shoulderRockControl * 100).toFixed(3)} cm`,
    );
    // The stated amount: 6 cm, against the 8.9 cm `bicycle.ts`'s 6° rock puts
    // there, so a 3° rock (4.5 cm) is not a pass (the jsdom half measures
    // the same bones).
    expect(measured.shoulderRock).toBeGreaterThan(SHOULDER_ROCK_FLOOR_METRES);
    // A ceiling too, so a rock twice the cited 6° is not a pass.
    expect(measured.shoulderRock).toBeLessThan(SHOULDER_ROCK_CEILING_METRES);
    // THE CONTROL: the same two frames with no cadence reading.
    expect(measured.shoulderRockControl).toBeLessThan(1e-6);
  });

  test('fades a bot held between the camera and the rider out, body, bicycle, helmet and shadow, and draws the rider behind it as with no bot — #2596', async ({
    harnessRun,
  }) => {
    const { riderFade: seen, riderFadeCalls: calls } = await realistic(harnessRun);
    console.log(
      `#2596 realistic squares read: ${JSON.stringify(seen)}; draw calls ${JSON.stringify(calls)}`,
    );
    // What it costs: no draw call. A body faded out entirely is not drawn at
    // all, so the frame is the rider alone's; whole, the bot's body is one more.
    expect(calls.alone).toBeGreaterThan(0);
    expect(calls.faded).toBe(calls.alone);
    expect(calls.whole).toBe(calls.alone + 1);
    // The squares are what they say (the controls): the rider's is the
    // rider, and with the fade off the bot fills its own and hides the rider.
    expect(seen.riderDrawn).toBeGreaterThan(seen.pixels / 2);
    expect(seen.bot.whole).toBeGreaterThan(seen.pixels / 2);
    expect(seen.rider.whole).toBeGreaterThan(0);
    expect(seen.frame.whole).toBeGreaterThan(seen.bot.whole);
    // The product: the bot is not drawn, its shadow is not drawn, and the
    // rider is drawn exactly as with no bot.
    expect(seen.bot.faded).toBe(0);
    expect(seen.rider.faded).toBe(0);
    expect(seen.frame.faded).toBe(0);
    // Two places across: beside the rider, which the owner's ruling of
    // 2026-11-15 keeps whole (`rider-fade.ts`), so its square keeps every
    // pixel the bot drawn with the fade off does.
    expect(seen.aside.whole).toBeGreaterThan(seen.pixels / 2);
    expect(seen.aside.faded).toBe(seen.aside.whole);
    // One place across and a metre behind — the owner's tablet case: whole.
    expect(seen.beside.whole).toBeGreaterThan(seen.pixels / 2);
    expect(seen.beside.faded).toBe(seen.beside.whole);
  });

  test('grounds the realistic riders with the shape of a bicycle, cast as the shipped shader and its twin agree — #626', async ({
    harnessRun,
  }) => {
    const measured = await realistic(harnessRun);
    const describe = (shape: typeof measured.riderShadow): string =>
      `fills ${shape.fill.toFixed(2)} of its rectangle, ${shape.squareMetres.toFixed(2)} m², ` +
      `agreement with the twin ${shape.agreement.toFixed(2)}, darkening ${shape.darkening.toFixed(3)}`;
    console.log(
      `#626: the silhouette ${describe(measured.riderShadow)}; ` +
        `control, the round blob: ${describe(measured.riderShadowControl)}; ` +
        `control, drawn black: ${describe(measured.riderShadowBlack)}; ` +
        `the contact at the tyres: ${JSON.stringify(measured.tyreContact)}`,
    );
    // A bicycle's shadow — two wheels, a frame, a body and the gaps between
    // them — fills well under its own rectangle. `realistic-textures.test.ts`
    // measures 0.39 to 0.50 at every heading and both ends of the sun's band.
    expect(measured.riderShadow.fill).toBeGreaterThan(0.2);
    expect(measured.riderShadow.fill).toBeLessThan(RIDER_SHADOW_FILL_BELOW);
    // A whole rider's shadow, not a speck, and not the road.
    expect(measured.riderShadow.squareMetres).toBeGreaterThan(0.3);
    expect(measured.riderShadow.squareMetres).toBeLessThan(2);
    // What the SHIPPED shader drew is what `silhouetteCoverage` says it should:
    // #620's lesson, a twin in TypeScript is not the shader.
    expect(measured.riderShadow.agreement).toBeGreaterThan(0.75);
    // And as dark as stated, from both sides. The core the twin calls wholly
    // covered still reads about 0.92 of full black (filtering and the soft
    // reach), so the stated darkness is the shadow's darkening over the black
    // copy's — the same cover under both, divided out.
    const darkness = measured.riderShadow.darkening / measured.riderShadowBlack.darkening;
    expect(darkness).toBeGreaterThan(RIDER_SHADOW_WINDOW[0]);
    expect(darkness).toBeLessThan(RIDER_SHADOW_WINDOW[1]);
    // …over a core that really is covered, or that ratio would divide noise…
    expect(measured.riderShadowBlack.darkening).toBeGreaterThan(0.8);
    // …and a ceiling on the pixels themselves. THE DARKNESS CONTROL: the same
    // silhouette drawn full black keeps its shape and is refused by it.
    expect(measured.riderShadow.darkening).toBeLessThan(RIDER_SHADOW_WINDOW[1]);
    expect(measured.riderShadowBlack.agreement).toBeGreaterThan(0.75);
    expect(measured.riderShadowBlack.darkening).toBeGreaterThan(RIDER_SHADOW_WINDOW[1]);
    // THE CONTROL: the round blob is a solid ellipse, about π/4 of its rectangle.
    expect(measured.riderShadowControl.fill).toBeGreaterThan(RIDER_SHADOW_FILL_BELOW);
    expect(measured.riderShadowControl.squareMetres).toBeGreaterThan(0.3);
    // #4644: with the sun's shadow drawn at nought, the road where the tyres
    // stand is still darker, by 0.30 on 2026-12-24, and is no hole; and past the
    // contact's reach it is the bare road, to a step of each channel.
    expect(measured.tyreContact.points).toBeGreaterThan(50);
    expect(measured.tyreContact.darkening).toBeGreaterThan(0.15);
    expect(measured.tyreContact.darkening).toBeLessThan(0.6);
    expect(measured.tyreContact.elsewhereLargest).toBeLessThanOrEqual(3);
  });

  test('draws the distant hills between the ground and the sky, converging on the sky, with no hard edge — #544', async ({
    harnessRun,
  }) => {
    const measured = await realistic(harnessRun);
    const describe = (each: HorizonReading): string =>
      `${each.frame} ${String(each.offAxisDegrees)}°: sky ${each.sky.toFixed(4)}, ridge ` +
      `${each.ridge.toFixed(4)}, ground ${each.ground.toFixed(4)}, share ${shareOf(each).toFixed(2)}, ` +
      `crest ${crestContrast(each).toFixed(3)}:1, darkest above the relief ${each.darkestAboveRelief.toFixed(4)}`;
    console.log(
      `the distant hills — ${measured.horizon.map(describe).join('; ')} | control: ` +
        `${measured.horizonControl.map(describe).join('; ')}`,
    );
    expect(measured.horizon.length).toBe(4);
    expect(measured.horizonControl.length).toBe(4);
    for (const each of measured.horizon) {
      // A hill is darker than the sky it stands against and lighter than the
      // ground it is made of…
      expect(each.sky, describe(each)).toBeGreaterThan(each.ground);
      // …and nearer the sky: "converges on the sky's".
      expect(shareOf(each), describe(each)).toBeGreaterThan(CONVERGED_SHARE);
      expect(shareOf(each), describe(each)).toBeLessThanOrEqual(1);
      // No hard edge where the hill meets the sky.
      expect(crestContrast(each), describe(each)).toBeLessThanOrEqual(MAXIMUM_CREST_CONTRAST);
      // And above where the route's own relief would have put the crest there
      // is hill or sky, never the photograph's field and treeline — which are
      // darker than any lit ground in this world.
      expect(each.darkestAboveRelief, describe(each)).toBeGreaterThan(each.ground);
    }
    // …and none where it meets the fog: the ring's foot IS the fog's colour.
    expect(measured.horizonColours.foot).toEqual(measured.horizonColours.fog);
    // The control's fog and foot are the stylised world's own horizon — what
    // the owner saw — and not the photographed sky's.
    expect(measured.horizonControlExpected.length).toBe(3);
    expect(measured.horizonColoursControl.foot).toEqual(measured.horizonColoursControl.fog);
    measured.horizonControlExpected.forEach((channel, index) =>
      expect(measured.horizonColoursControl.fog[index]).toBeCloseTo(channel, 4),
    );
    expect(measured.horizonColoursControl.fog).not.toEqual(measured.horizonColours.fog);
    // The control is today's pale band, and it must fail where the owner saw
    // it fail: on the level, a ridge BRIGHTER than the sky behind it…
    const control = (frame: string): HorizonReading[] =>
      measured.horizonControl.filter((each) => each.frame === frame);
    for (const each of control('level')) {
      expect(shareOf(each), describe(each)).toBeGreaterThan(1);
    }
    // …and from the top of a descent, a pale ridge under the photograph's own
    // field and treeline: a hard edge.
    for (const each of control('descent')) {
      expect(crestContrast(each), describe(each)).toBeGreaterThan(MAXIMUM_CREST_CONTRAST);
      expect(each.darkestAboveRelief, describe(each)).toBeLessThan(each.ground);
    }
  });

  test('leans the fog towards the sky in the direction looked, and hazes a valley floor — #622', async ({
    harnessRun,
  }) => {
    const { air, atmosphere } = await realistic(harnessRun);
    const bytes = (rgb: readonly number[]): string =>
      rgb.map((channel) => (channel * 255).toFixed(1)).join('/');
    const shifted = (probe: { directional: readonly number[]; flattened: readonly number[] }) =>
      [0, 1, 2].map(
        (channel) => (probe.directional[channel] ?? 0) - (probe.flattened[channel] ?? 0),
      );
    console.log(
      `#622 air: fog factor ${air.fogFactor.toFixed(3)} under an overcast, ` +
        `${air.valleyFogFactor.toFixed(3)} on a clear day (${air.fogFactorWithoutValley.toFixed(3)} ` +
        `without the valley's ×${air.valleyFactor.toFixed(3)}); towards the sun ${bytes(air.toward.directional)} ` +
        `(flattened ${bytes(air.toward.flattened)}, shift ${bytes(shifted(air.toward))} against ` +
        `${bytes(air.predictedToward)} predicted, fog ${bytes(air.fogToward)}); away ` +
        `${bytes(air.away.directional)} (flattened ${bytes(air.away.flattened)}, shift ` +
        `${bytes(shifted(air.away))} against ${bytes(air.predictedAway)} predicted, fog ${bytes(air.fogAway)}); ` +
        `valley off ${bytes(air.valleyOff)}, on ${bytes(air.valleyOn)} against ` +
        `${bytes(air.valleyPredicted)} predicted; sky 30° up ${air.skyToward.toFixed(4)} towards the sun, ` +
        `${air.skyAway.toFixed(4)} away | materials: realistic ${String(atmosphere.realisticTaught)} taught, ` +
        `${String(atmosphere.realisticUntaught)} not, ${String(atmosphere.realisticShared)} shared; stylised ` +
        `${String(atmosphere.stylisedTaught)} of ${String(atmosphere.stylisedFogged)} taught`,
    );
    expect(air.measured).toBe(true);

    // ADR 0026 D-3: every mesh the realistic world fogs breathes its air but
    // the two materials both worlds share — the water (#629) and the riders'
    // contact shadows — and nothing the stylised world draws does.
    expect(atmosphere.realisticTaught).toBeGreaterThan(0);
    expect(atmosphere.realisticUntaught).toBe(0);
    expect(atmosphere.stylisedFogged).toBeGreaterThan(0);
    expect(atmosphere.stylisedTaught).toBe(0);

    // The CONTROL: with the table flattened to its mean, the probe with the
    // sun turned towards it and the one with the sun turned away agree — so
    // turning the sun changes nothing else on that pixel.
    for (let channel = 0; channel < 3; channel += 1) {
      const towards = air.toward.flattened[channel] ?? 0;
      const away = air.away.flattened[channel] ?? 0;
      expect(Math.abs(towards - away), `channel ${String(channel)}`).toBeLessThanOrEqual(
        AIR_CONTROL_AGREEMENT * Math.max(towards, away),
      );
    }

    // Each probe's directional shift is the one the table predicts at the
    // probe's depth — from BOTH sides, so a fog that leans too far fails as
    // surely as one that does not lean at all (#621's lesson).
    for (const [name, probe, predicted] of [
      ['towards the sun', air.toward, air.predictedToward],
      ['away from the sun', air.away, air.predictedAway],
    ] as const) {
      const measured = shifted(probe);
      for (let channel = 0; channel < 3; channel += 1) {
        const want = predicted[channel] ?? 0;
        expect(
          Math.abs((measured[channel] ?? 0) - want),
          `${name}, channel ${String(channel)}: ${bytes(measured)} against ${bytes(predicted)}`,
        ).toBeLessThanOrEqual(
          AIR_SHIFT_TOLERANCE.bytes / 255 + AIR_SHIFT_TOLERANCE.share * Math.abs(want),
        );
      }
    }
    // Not vacuous: the table leans the fog far enough at each probe that a
    // lean at half strength would fail the comparison above (AIR_SHIFT_FLOOR).
    for (const predicted of [air.predictedToward, air.predictedAway]) {
      expect(Math.max(...predicted.map(Math.abs))).toBeGreaterThan(AIR_SHIFT_FLOOR / 255);
    }
    // And the two probes differ in the direction the HDR's own band says: in
    // every channel where the band's two colours differ by more than a byte
    // at this fog, the drawn difference is that way round AND the size the
    // prediction says, from both sides (#621's lesson).
    //
    // ⚠️ The difference compared is each probe's SHIFT — its directional read
    // less its own flattened read — never the raw pixels (#703's review). The
    // raw pixels differ by about two bytes, which is less than the control
    // above allows the two frames' LIGHTING to differ (2 % of ~140 is 2.8), so
    // a lighting change the control accepts could flip or fake a raw sign on
    // its own: dimming the toward frame's direct light by a fifth (B11) did
    // not turn the control red. Fog mixes last and linearly, so a shift is
    // `f · (F_directional − F_flattened)` whatever lit the surface under it,
    // and the difference of two shifts carries no lighting at all.
    let compared = 0;
    for (let channel = 0; channel < 3; channel += 1) {
      const band = ((air.fogToward[channel] ?? 0) - (air.fogAway[channel] ?? 0)) * air.fogFactor;
      if (Math.abs(band) * 255 < 1) continue;
      compared += 1;
      const drawn =
        (air.toward.directional[channel] ?? 0) -
        (air.toward.flattened[channel] ?? 0) -
        ((air.away.directional[channel] ?? 0) - (air.away.flattened[channel] ?? 0));
      const want = (air.predictedToward[channel] ?? 0) - (air.predictedAway[channel] ?? 0);
      expect(Math.sign(drawn), `channel ${String(channel)}`).toBe(Math.sign(band));
      expect(
        Math.abs(drawn - want),
        `towards less away, channel ${String(channel)}: ${(drawn * 255).toFixed(2)} against ` +
          `${(want * 255).toFixed(2)} predicted`,
      ).toBeLessThanOrEqual(
        AIR_DIFFERENCE_TOLERANCE.bytes / 255 + AIR_DIFFERENCE_TOLERANCE.share * Math.abs(want),
      );
    }
    expect(compared).toBeGreaterThan(0);

    // The valley: the floor under a fog REALISTIC_VALLEY_HAZE times as dense,
    // predicted from the same pixel with the haze off, from both sides.
    expect(air.valleyFactor).toBeCloseTo(REALISTIC_VALLEY_HAZE, 6);
    // #4643: and the ground and the town are eased by this frame's own fog.
    expect(air.farAirEase).toBeCloseTo(farAirEase(air.density), 6);
    for (let channel = 0; channel < 3; channel += 1) {
      const want = air.valleyPredicted[channel] ?? 0;
      const moved = want - (air.valleyOff[channel] ?? 0);
      expect(
        Math.abs((air.valleyOn[channel] ?? 0) - want),
        `valley, channel ${String(channel)}`,
      ).toBeLessThanOrEqual(
        AIR_SHIFT_TOLERANCE.bytes / 255 + AIR_SHIFT_TOLERANCE.share * Math.abs(moved),
      );
    }
    expect(
      Math.max(
        ...[0, 1, 2].map((channel) =>
          Math.abs((air.valleyPredicted[channel] ?? 0) - (air.valleyOff[channel] ?? 0)),
        ),
      ),
    ).toBeGreaterThan(AIR_SHIFT_FLOOR / 255);

    // The sky the fog leans towards is the sky drawn: 30° up, a clear day's is
    // brighter on its sun's side, so the drawn sky turned towards the world's
    // sun must be brighter there than turned away.
    expect(air.skyToward).toBeGreaterThan(air.skyAway * SKY_SUN_SIDE_RATIO);
  });

  test('steps down to the stylised world whole, and publishes what realism costs', async ({
    harnessRun,
  }) => {
    const measured = await realistic(harnessRun);
    expect(measured.afterStepDownWorld).toBe('stylised');
    expect(measured.afterStepDownStandard).toBe(0);
    // #501's review: the bridge wore the loaded stone on the realistic rung —
    // `#applyWorld`'s one line nothing else here could see — and, the
    // control, gave it up with the rest of the realistic world.
    expect(measured.bridgesWearStone).toBe(true);
    expect(measured.bridgesWearStoneAfterStepDown).toBe(false);
    // Published, never asserted: SwiftShader on a desktop says nothing about a
    // Mali GPU. Validation 0002 Part Z is the tablet.
    console.log(
      `realistic world: loaded in ${measured.loadMs.toFixed(0)} ms; ` +
        `${measured.realisticFrameMs.toFixed(1)} ms a frame against ${measured.stylisedFrameMs.toFixed(1)} ms stylised ` +
        `(SwiftShader, not a phone); ${String(measured.drawCalls)} draw calls; scenery drawn ` +
        `${String(measured.sceneryDrawnTop)} at the top rung, ${String(measured.sceneryDrawnBudgeted)} ` +
        `at a budget of ${String(measured.sceneryProbeBudget)}; ${LENT_FRAMES_NOTE}`,
    );
  });
});

/**
 * #617's trees, in the realistic world, on a load of their own — #644.
 *
 * ⚠️ **These three cases read `?realistic&trees`, not `?realistic`**, and a
 * reviewer who remembers them in the describe above is reading the old file.
 * #617 put their probes inside the shared `?realistic` run, which took that
 * load from 33–48 s on the CI runner to past its 150 s budget and turned `main`
 * red. Moved whole: every assertion and control is unchanged. What a load of
 * their own owes that the shared one did not is the check that the realistic
 * world actually loaded ON IT — without `drawnWorld`, a page that fell back to
 * the stylised world would be measuring trees with no middle level at all.
 */
test.describe('the trees’ levels of detail in the realistic world — #617', { tag: NIGHTLY }, () => {
  paysForTheLoad(TREES_QUERY, TREES_LOAD_BUDGET_MS);

  const trees = async (
    run: (query?: string) => Promise<HarnessRun>,
  ): Promise<TreeLevelMeasurement> => {
    const { result } = await run(TREES_QUERY);
    expect(result.errors).toEqual([]);
    expect(result.trees.measured).toBe(true);
    expect(result.trees.drawnWorld).toBe('realistic');
    return result.trees;
  };

  test('lights the far band as the tree’s own mesh is lit, and moves the foliage on the ride’s clock — #630, #5002', async ({
    harnessRun,
  }) => {
    const { foliage } = await trees(harnessRun);
    expect(foliage.measured).toBe(true);
    const off = (picture: number, mesh: number): number => picture / mesh - 1;
    const sun = off(foliage.sunSide, foliage.sunSideMesh);
    const shade = off(foliage.shadeSide, foliage.shadeSideMesh);
    const sunUnlit = off(foliage.sunSideUnlit, foliage.sunSideMesh);
    const shadeUnlit = off(foliage.shadeSideUnlit, foliage.shadeSideMesh);
    const share = (each: number): string => `${(each * 100).toFixed(1)} %`;
    console.log(
      `the far band over four turns: the sun's side ${foliage.sunSide.toFixed(4)} and the shade's ` +
        `${foliage.shadeSide.toFixed(4)} (${String(foliage.impostorPixels)} px), against the mesh's ` +
        `${foliage.sunSideMesh.toFixed(4)} and ${foliage.shadeSideMesh.toFixed(4)} ` +
        `(${String(foliage.meshPixels)} px): ${share(sun)} and ${share(shade)} off; unlit ` +
        `${share(sunUnlit)} and ${share(shadeUnlit)}. The breeze: ` +
        `${String(foliage.swayChanged)} of the tree's ${String(foliage.treePixels)} px moved between ` +
        `two times, ${String(foliage.heldChanged)} between two draws at one`,
    );
    // Non-vacuity: a tree was drawn, far and near.
    expect(foliage.impostorPixels).toBeGreaterThan(IMPOSTOR_MINIMUM_PIXELS);
    expect(foliage.treePixels).toBeGreaterThan(400);
    expect(foliage.meshPixels).toBeGreaterThan(IMPOSTOR_MINIMUM_PIXELS);
    // (1) Either side of the picture is as bright as that side of the tree's
    // own mesh, which is what it hands over to; the control, the same picture
    // in an even light, is not.
    expect(Math.abs(sun)).toBeLessThan(PICTURE_LIGHT_BAND);
    expect(Math.abs(shade)).toBeLessThan(PICTURE_LIGHT_BAND);
    expect(sunUnlit).toBeGreaterThan(PICTURE_LIGHT_BAND);
    expect(shadeUnlit).toBeGreaterThan(PICTURE_LIGHT_BAND);
    // (2) The silhouette moves between two ride times, by some of its pixels
    // and not by the whole tree; and at one time, not at all.
    expect(foliage.swayChanged).toBeGreaterThan(SWAY_MINIMUM_PIXELS);
    expect(foliage.swayChanged).toBeLessThan(foliage.treePixels);
    expect(foliage.heldChanged).toBe(0);
  });

  test('keeps a near tree at least 0.6 as bright with the sun behind it as with the sun on it — #4981', async ({
    harnessRun,
  }) => {
    const { foliage } = await trees(harnessRun);
    const share = foliage.crownAgainstSun / foliage.crownInSun;
    console.log(
      `#4981: a crown ${foliage.crownAgainstSun.toFixed(1)} bright with the sun behind it and ` +
        `${foliage.crownInSun.toFixed(1)} with the sun on it (${share.toFixed(2)}; at least ` +
        `${String(foliage.crownPixels)} px)`,
    );
    // Non-vacuity: a crown was read, both ways round.
    expect(foliage.crownPixels).toBeGreaterThan(400);
    expect(share).toBeGreaterThanOrEqual(0.6);
    // And the sunlit side is the brighter still.
    expect(share).toBeLessThan(1);
  });

  test('submits fewer triangles with the trees’ middle level than with the hard swap — #617', async ({
    harnessRun,
  }) => {
    const measured = await trees(harnessRun);
    console.log(
      `#617: ${String(measured.trianglesSubmitted)} triangles a frame, ` +
        `${String(measured.trianglesHardSwap)} with the hard swap; ` +
        `${String(measured.woodedScenery)} scenery items drawn in ${String(measured.drawCallsSubmitted)} draw calls`,
    );
    // Non-vacuity: a real frame with scenery in it, counted at the draw calls.
    expect(measured.woodedScenery).toBeGreaterThan(10);
    expect(measured.trianglesSubmitted).toBeGreaterThan(50_000);
    // The control is the same view with the six nearest trees full and no
    // middle level — what a frame drew before #617.
    //
    // ⚠️ **This named 60 000 until #1283, and a reviewer who remembers that is
    // reading the scans' figure.** 60 000 is what the middle level took off
    // six scanned trees of 24 000 to 28 000 triangles; a generated broadleaf
    // is 6 692 at full detail, so on the trees a ride draws there is far less
    // to save. ⚠️ Since #1294 the conifers are generated too — a fir is 4 792
    // triangles and 878 at its middle level — and the saving on this frame is
    // 14 234 (129 952 against 115 718, 2026-10-12), where it was 18 078 with
    // the scanned firs. Still over the floor below, which did not move.
    // #617's own figure was measured here on 2026-10-12, on this very frame
    // with the scanned broadleaves loaded, as 72 017 (253 249 against
    // 181 232). ⚠️ Since #1293 those scans are deleted and nothing holds the
    // 60 000 any more: `realistic-budget.test.ts` §"falls with the trees’
    // middle level" holds each set that still ships to its own figure, off
    // the committed files.
    expect(measured.trianglesHardSwap - measured.trianglesSubmitted).toBeGreaterThanOrEqual(
      TRIANGLES_FALL_AT_LEAST,
    );
  });

  test('draws the wooded view in at most 35 calls, into the same picture — #639', async ({
    harnessRun,
  }) => {
    const measured = await trees(harnessRun);
    console.log(
      `#639: the wooded view makes ${String(measured.drawCallsSubmitted)} draw calls ` +
        `(${String(measured.trianglesSubmitted)} triangles); from a world loaded one part a ` +
        `material, as before #639, ${String(measured.drawCallsUnmerged)} ` +
        `(${String(measured.trianglesUnmerged)} triangles); ${String(measured.unmergedPixelsChanged)} ` +
        `of ${String(measured.pixelsCompared)} pixels differ`,
    );
    // Non-vacuity: a real frame with scenery in it, counted at the draw calls.
    expect(measured.woodedScenery).toBeGreaterThan(10);
    expect(measured.drawCallsSubmitted).toBeGreaterThan(0);
    expect(measured.drawCallsSubmitted).toBeLessThanOrEqual(REALISTIC_WOODED_DRAW_CALLS);
    // THE CONTROL: the same frame from a world loaded one part a material, as
    // every load was before #639, must make MORE calls — so the count above
    // is a count of merged trees, not of a frame that happened to hold few.
    // The same triangles, so the saving is calls and not geometry…
    //
    // ⚠️ **This said "over the ceiling" until #1294, and a reviewer who
    // remembers that is reading the scanned firs' figure.** A scanned fir is
    // three materials and a generated one is two, its bark and its sprigs, so
    // the unmerged frame fell from over 35 to 34 (measured 2026-10-12, against
    // 29 merged) and no longer crosses a ceiling that did not move. What the
    // control is for is unchanged: {@link MERGED_CALLS_SAVED_AT_LEAST}.
    expect(measured.drawCallsUnmerged - measured.drawCallsSubmitted).toBeGreaterThanOrEqual(
      MERGED_CALLS_SAVED_AT_LEAST,
    );
    expect(measured.trianglesUnmerged).toBe(measured.trianglesSubmitted);
    // …and the same picture: the layers are read as the materials were.
    expect(measured.pixelsCompared).toBe(640 * 360);
    expect(measured.unmergedPixelsChanged).toBeLessThanOrEqual(MERGED_PIXELS_CHANGED);
  });

  test('hands a tree over between levels with no jump in the picture — #617', async ({
    harnessRun,
  }) => {
    const measured = await trees(harnessRun);
    // Band B — impostor to middle — as the furthest of the eight trees beside
    // the road walks out past the watched one, and band A — middle to full — as
    // the second nearest does.
    // @see treeLevelProbe
    const bands = [
      { name: 'B', from: 0, to: 4.6 },
      { name: 'A', from: 4.6, to: 9.1 },
    ] as const;
    // Non-vacuity: the eight trees beside the road are not in the picture, so
    // what changes in it is the watched tree…
    expect(measured.handOverOffScreenCovered).toBe(0);
    // …which is on screen in every frame.
    expect(Math.min(...measured.handOver.covered)).toBeGreaterThan(200);
    console.log(
      `#617: colour moved a frame ${JSON.stringify(measured.handOver.changed)} dithered, ` +
        `${JSON.stringify(measured.handOverControl.changed)} with the hard swap; covered ` +
        `${JSON.stringify(measured.handOver.covered)} / ${JSON.stringify(measured.handOverControl.covered)}`,
    );
    // The product's largest one-frame change ANYWHERE in the ride, not only in
    // the windows: every frame outside a hand-over moves nothing, so this
    // costs nothing and does not rest on where the windows were drawn.
    const anywhere = largestMove(measured.handOver, -Infinity, Infinity);
    let smallestSwap = Infinity;
    for (const band of bands) {
      const product = largestMove(measured.handOver, band.from, band.to);
      const control = largestMove(measured.handOverControl, band.from, band.to);
      const walked = movesWithin(measured.handOver, band.from, band.to);
      console.log(
        `#617: band ${band.name}: the largest one-frame change in the picture is ` +
          `${String(product.moved)} dithered (at ${product.out.toFixed(1)} m), ` +
          `${String(control.moved)} with the hard swap (at ${control.out.toFixed(1)} m), ` +
          `${(100 * (product.moved / Math.max(1, control.moved))).toFixed(1)} % of it; ` +
          `${String(walked.total)} in all over ${String(walked.frames)} frames`,
      );
      // The control swaps the tree whole in one frame, at THIS band — so each
      // band is shown to be crossed, not only one…
      expect(control.moved, `band ${band.name}`).toBeGreaterThan(MINIMUM_SWAP_MOVE);
      smallestSwap = Math.min(smallestSwap, control.moved);
      // …and the product DOES hand over there — a product that never changed
      // level would move nothing and pass the bound below — spread over
      // several frames rather than one.
      expect(walked.total, `band ${band.name}`).toBeGreaterThan(0.5 * control.moved);
      expect(walked.frames, `band ${band.name}`).toBeGreaterThanOrEqual(3);
    }
    expect(anywhere.moved).toBeLessThanOrEqual(MAXIMUM_HAND_OVER_SHARE * smallestSwap);
    // And it arrives where the swap does: the same tree covering the same
    // pixels at the start and at the end — the impostor first, the full mesh last.
    expect(measured.handOver.covered[0]).toBe(measured.handOverControl.covered[0]);
    expect(measured.handOver.covered.at(-1)).toBe(measured.handOverControl.covered.at(-1));
    expect(measured.handOver.covered.at(-1)).not.toBe(measured.handOver.covered[0]);
  });

  test('draws the nearest tree IN THE PICTURE at full detail — #617’s review', async ({
    harnessRun,
  }) => {
    const measured = await trees(harnessRun);
    console.log(
      `#617: a tree 12 m ahead, with two behind the camera, adds ` +
        `${String(measured.nearestVisibleTriangles)} triangles; ` +
        `${String(measured.nearestVisibleTrianglesControl)} ranked as before the review`,
    );
    // ⚠️ Read off the committed files since #1283, where this named 20 000:
    // the probe's tree is the first broadleaf, which is a GENERATED oak now —
    // 6 692 triangles, not a scan's 28 000 — and a figure typed here would be
    // the scans'.
    const [first] = REALISTIC_VEGETATION['tree-broadleaf'];
    if (first?.middle === undefined) throw new Error('the first broadleaf has no middle level');
    const full = modelFacts(join(REALISTIC_PUBLIC, first.file)).triangles;
    const middle = modelFacts(join(REALISTIC_PUBLIC, first.middle)).triangles;
    // It is the full mesh, and its ground blob's two triangles — and nothing
    // else moves: the two behind the camera are impostors either way.
    expect(full).toBeGreaterThan(2 * middle);
    expect(measured.nearestVisibleTriangles).toBe(full + GROUND_BLOB_TRIANGLES);
    // The control: ranked with the two behind the camera it is NOT the full
    // mesh. They hold the two there are, so it is drawn as the middle one.
    expect(measured.nearestVisibleTrianglesControl).toBe(middle + GROUND_BLOB_TRIANGLES);
    expect(measured.nearestVisibleTriangles).toBeGreaterThan(
      measured.nearestVisibleTrianglesControl,
    );
  });

  test('fades a tree out as it nears the camera, with no step a pop — #545', async ({
    harnessRun,
  }) => {
    const { nearFade } = await trees(harnessRun);
    const { distances, colour, colourCut, colourOff } = nearFade;
    const largestStep = (amounts: readonly number[]): number =>
      Math.max(...amounts.slice(1).map((amount, step) => Math.abs(amount - (amounts[step] ?? 0))));
    const gone = distances
      .map((distance, step) => ({ distance, step }))
      .filter(({ distance }) => distance < NEAR_TREE_FADE_METRES.gone - 1e-6);
    const fading = colour.filter(
      (amount, step) => step > 0 && amount < (colour[step - 1] ?? 0) && amount > 0,
    ).length;
    console.log(
      `#545: a tree from ${String(distances[0]?.toFixed(1))} m to ` +
        `${String(distances.at(-1)?.toFixed(1))} m from the eye moves ${JSON.stringify(colour)} faded, ` +
        `${JSON.stringify(colourCut)} dropped whole at the middle, ${JSON.stringify(colourOff)} drawn whole; ` +
        `largest one-step change ${String(largestStep(colour))} faded, ${String(largestStep(colourCut))} dropped`,
    );
    // Non-vacuity: every step was drawn, and the tree is in the picture —
    // whole at the far end, and still there at the near end drawn whole.
    expect(distances).toHaveLength(27);
    expect(colour[0]).toBeGreaterThan(NEAR_FADE_TREE_COLOUR);
    expect(colour[0]).toBe(colourOff[0]);
    expect(Math.min(...colourOff)).toBeGreaterThan(NEAR_FADE_TREE_COLOUR);
    // Past the fade's near edge the product draws none of it, where the
    // control draws all of it.
    expect(gone.length).toBeGreaterThan(0);
    for (const { step } of gone) expect(colour[step], `step ${String(step)}`).toBe(0);
    // The control pops — the whole tree in one step — and the product's
    // largest step is a small share of that, the fade spread over many steps.
    expect(largestStep(colourCut)).toBeGreaterThan(NEAR_FADE_TREE_COLOUR);
    expect(largestStep(colour)).toBeLessThanOrEqual(
      NEAR_FADE_LARGEST_STEP_SHARE * largestStep(colourCut),
    );
    expect(fading).toBeGreaterThanOrEqual(10);
  });
});

/**
 * The least colour #545's tree moves at the frame's far end, of 320 × 180,
 * for the probe to have measured a tree at all.
 */
const NEAR_FADE_TREE_COLOUR = 50_000;

/**
 * The most #545's faded tree may change in one tenth of a metre, as a share
 * of what the control dropping it whole changes in one: a quarter. The fade
 * is 1.5 m over fifteen steps, so each step takes about a fifteenth of the
 * tree away; the tree also grows as it nears, which the share allows for.
 */
const NEAR_FADE_LARGEST_STEP_SHARE = 0.25;

/**
 * How many of the wooded frame's pixels may differ between the product's trees
 * and the same trees loaded one part a material, as before #639: **none**. The
 * layered shader reads each layer's own maps, factor and normal scale through
 * explicit gradients scaled by the rung's bias, which is the level of detail
 * `texture(s, uv, bias)` picks; SwiftShader drew the two frames identically
 * on 2026-09-28.
 */
const MERGED_PIXELS_CHANGED = 0;

/**
 * The least calls merging a tree's materials must take off the wooded view,
 * against the same frame from a world loaded one part a material — #639's
 * control, restated by #1294: **4**. Measured on 2026-10-12 with every tree
 * generated: 34 unmerged against 29, five fewer — a call for each tree mesh in
 * the frame whose bark and leaves became one material's two layers. A merge
 * that stopped merging saves none.
 */
const MERGED_CALLS_SAVED_AT_LEAST = 4;

/**
 * The least the middle level must take off the wooded view's frame, against
 * the same view drawn with the hard swap: **9 000** triangles, half the 18 078
 * measured on 2026-10-12 with the generated broadleaves a ride draws (169 482
 * against 187 560). Since #1294, with the firs generated too, the frame is
 * 115 718 against 129 952 and the saving 14 234: over this floor by 5 234,
 * and the floor was not moved to make room.
 *
 * ⚠️ **It was 60 000 until #1283** — #617's own figure, measured on the
 * scans. A generated broadleaf is 6 692 triangles at full detail where a scan
 * was 28 000, so the hard swap costs far less than it did. ⚠️ **Revisited by
 * #1293 and not moved**: the scanned broadleaves are deleted, so the 60 000
 * is held nowhere now — `realistic-budget.test.ts` §"falls with the trees’
 * middle level" holds each set that still ships to its own worst case — and
 * this floor was already the generated trees' own, measured on the frame a
 * ride draws.
 */
const TRIANGLES_FALL_AT_LEAST = 9_000;

/**
 * The most the picture may change in one frame of a hand-over, as a share of
 * how much it changes in the one frame the hard swap takes: **0.2**. #617's
 * "no single-frame jump", stated as a number, and measured against the swap
 * itself so it holds for band B too — where the middle mesh and the impostor
 * cover much the same pixels in different colours, which a covered-area count
 * cannot see (it measured 2.5 % a frame dithered AND swapped).
 *
 * Measured on 2026-09-26 in the pinned Chromium, with the rest of the picture
 * still (every frame outside a hand-over moves nothing at all): band B
 * **10.5 %** (12 642 against 120 906), band A **12.1 %** (11 601 against
 * 95 689). The dithered hand-over takes ten frames either way, and the swap
 * one. A little under twice the larger: a middle level drawn whole across band
 * B, not dithered, measured 22.7 % and fails it.
 *
 * ⚠️ Until #617's review this was 8 % of a tree's COVERED AREA, measured as
 * the tree moved; a reviewer who remembers that is reading the old file.
 *
 * ⚠️ **It is a bound from above, and a bound from above passes a product
 * that never hands over at all** — the second review measured exactly that
 * (a pace of nought: nothing moved in 91 frames, and the case was green). So
 * since then the case also holds the product to a FLOOR in each band — its
 * summed change at least half the swap's, over three frames or more — and to
 * the swap's own covered area at both ends, and this bound is taken over
 * every frame against the smaller swap (12 642 against 95 689, 13.2 %).
 */
const MAXIMUM_HAND_OVER_SHARE = 0.2;

/**
 * The least the hard swap must move the picture in one frame for the control
 * to be a swap at all: summed absolute 8-bit differences over every channel,
 * **50 000** — measured 95 689 and 120 906 on 2026-09-26, about half the
 * smaller.
 */
const MINIMUM_SWAP_MOVE = 50_000;

/**
 * How much the picture changed in all across the frames whose other trees
 * have walked out `from` to `to` metres, and in how many of them it changed
 * at all — what a hand-over that happened has and one that never did has not.
 */
function movesWithin(
  handOver: TreeHandOver,
  from: number,
  to: number,
): { readonly total: number; readonly frames: number } {
  let total = 0;
  let frames = 0;
  for (let at = 1; at < handOver.changed.length; at += 1) {
    const where = handOver.out[at] ?? Number.NaN;
    if (!(where >= from && where < to)) continue;
    const step = handOver.changed[at] ?? 0;
    total += step;
    if (step > 0) frames += 1;
  }
  return { total, frames };
}

/**
 * The largest frame-to-frame change in the picture across a hand-over, and
 * where — over the frames whose other trees have walked out `from` to `to`
 * metres.
 */
function largestMove(
  handOver: TreeHandOver,
  from: number,
  to: number,
): { readonly moved: number; readonly out: number } {
  let moved = 0;
  let out = Number.NaN;
  for (let at = 1; at < handOver.changed.length; at += 1) {
    const where = handOver.out[at] ?? Number.NaN;
    if (!(where >= from && where < to)) continue;
    const step = handOver.changed[at] ?? 0;
    if (step > moved) {
      moved = step;
      out = where;
    }
  }
  return { moved, out };
}

/**
 * How far the two #622 probes may differ with the direction table flattened —
 * the sun turned towards the point and away from it, at the same elevation:
 * **2 %** of the brighter, per channel, #622's own control figure. The road
 * there is lit as facing straight up, so the turn should change nothing.
 */
const AIR_CONTROL_AGREEMENT = 0.02;

/**
 * How far a #622 probe's drawn shift may stand from the predicted one: **1.5
 * bytes plus a tenth of the prediction**, per channel. The bytes are the
 * read-back's own quantisation: a shift is the difference of two 3 × 3 means.
 *
 * ⚠️ **A tenth, not the quarter #703 shipped with (#708), and the tenth is
 * measured rather than chosen.** The largest residual on the unmutated build is
 * **0.3 bytes** (towards the sun, channel 2: 3.8 drawn against 3.5 predicted;
 * the valley's worst is 0.2). Three local runs printed identical figures, and
 * #708's CI run (36374305671) read every shift within 0.1 byte of them with
 * the same 0.3 worst — so the fixed part alone covers the residual five times
 * over and the share is headroom, not the fit. At a quarter
 * a fog leaning at HALF strength missed by 3.64 bytes against a bound of 3.30
 * on one channel of six and passed the other five: #621's lesson from below.
 * At a tenth the same mutation misses channels 0 and 1 towards the sun and
 * channel 0 away by about 1.4, 1.0 and 0.7 bytes past their bounds (3.64
 * against 2.22 the worst), and a fog leaning TWICE as far misses by 7.4
 * against 2.22. Loosen this only with a residual measured past the fixed part.
 */
const AIR_SHIFT_TOLERANCE = { bytes: 1.5, share: 0.1 } as const;

/**
 * How far, as a share of the prediction, an effect drawn at HALF strength
 * misses it: **0.5**. The mutation {@link AIR_SHIFT_FLOOR} is sized against.
 */
const HALVED_EFFECT_MISS = 0.5;

/**
 * How far the drawn difference between the two #622 probes' shifts — towards
 * the sun less away from it — may stand from the predicted one: **0.75 bytes
 * plus a quarter of the prediction**, per channel. Tighter in bytes than
 * {@link AIR_SHIFT_TOLERANCE} because a difference of two shifts is ~1.6 bytes
 * where the band is compared at all, and a bound of 1.5 bytes around that would
 * admit the wrong sign. The CI runner read 1.5/1.8 against 1.6/1.6 predicted
 * (#703, run 36368471971), so the margin is about four times what it used.
 */
const AIR_DIFFERENCE_TOLERANCE = { bytes: 0.75, share: 0.25 } as const;

/**
 * The least a #622 prediction must move a pixel for its comparison to mean
 * anything: **4 bytes today, derived rather than typed (#711's review).**
 *
 * The comparison is `|drawn − predicted| ≤ bytes + share · |predicted|`. A
 * build whose effect is scaled by `k` draws `k · predicted`, and misses by
 * `|1 − k| · |predicted|`; that is past the bound only once
 * `|predicted| > bytes / (|1 − k| − share)`. The floor is that threshold for
 * an effect at HALF strength — `ceil(1.5 / (0.5 − 0.1)) = ceil(3.75) = 4` —
 * so a green floor says the largest prediction is big enough for a halved fog
 * lean (or a halved valley haze, which the valley check holds to the same
 * tolerance and the same floor) to fail somewhere, not merely an absent one.
 * The 3 bytes typed here before proved only the latter. Tightening or
 * loosening {@link AIR_SHIFT_TOLERANCE} moves this with it.
 */
const AIR_SHIFT_FLOOR = Math.ceil(
  AIR_SHIFT_TOLERANCE.bytes / (HALVED_EFFECT_MISS - AIR_SHIFT_TOLERANCE.share),
);

/**
 * How much brighter the drawn sky 30° up must be with the world's sun behind
 * it than with the sun turned away: **1.3 ×**. A clear day's sky was drawn at
 * 0.356 against 0.237 there, 1.5 times, on 2026-12-27 (#4976); the photograph
 * at 0.335 against 0.185. A sky turned the wrong way round would be darker
 * towards the sun.
 */
const SKY_SUN_SIDE_RATIO = 1.3;

/**
 * How far from the ground toward the sky a distant ridge must be drawn, as a
 * share of the luminance between them: **more than 0.5**, so it is nearer the
 * sky's — #544's "converges on the sky's". Measured 0.57 to 0.78 across the
 * four columns on 2026-09-26, and 1.53 to 1.63 on the level in the control
 * (brighter than the sky: the pale band).
 */
const CONVERGED_SHARE = 0.5;

/**
 * The most contrast there may be across a distant ridge's crest, as a WCAG 2.2
 * ratio of the sky 4 to 9 pixels above it and the ridge 4 to 9 below: **1.35**
 * — #544's "no hard straight edge", stated as a number. Measured 1.10 to 1.28
 * on 2026-09-26, against 4.3 to 4.8 in the control from the top of a descent,
 * where the pale ridge stood under the photograph's dark treeline. For scale,
 * WCAG asks 3:1 of a boundary that must be SEEN; 1.35 is well under it.
 */
const MAXIMUM_CREST_CONTRAST = 1.35;

/**
 * Where a ridge's luminance lies between the ground's and the sky's behind it
 * — #544: 0 is the ground's own, 1 the sky's, above 1 brighter than the sky.
 */
function shareOf(reading: HorizonReading): number {
  return (reading.ridge - reading.ground) / (reading.sky - reading.ground);
}

/** The WCAG 2.2 contrast ratio across a ridge's crest. */
function crestContrast(reading: HorizonReading): number {
  const [light, dark] = [
    Math.max(reading.sky, reading.ridge),
    Math.min(reading.sky, reading.ridge),
  ];
  return (light + 0.05) / (dark + 0.05);
}
