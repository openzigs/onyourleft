// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The realistic world's textures stay compressed on the GPU — #618, ADR 0026
 * D-8's 2026-09-27 amendment.
 *
 * Until #618 every realistic texture was a JPEG or PNG that three decoded to
 * RGBA8 on upload: 136 MiB by `realistic-budget.ts`' own estimate, 310 MiB
 * under the tablet's `GL mtrack` (validation 0002 Part Z8), where Godot held
 * the same files ETC2-compressed in 81.0 MiB (spike 0015 §4). Now every one is
 * KTX2, and this drives the WHOLE load — `loadRealisticWorld` through
 * `compressedRealisticLoaders`, the real `KTX2Loader` and `GLTFLoader`, the
 * real transcoder `.wasm`, every committed file — and reads back what each
 * texture a material wears was handed to the GPU as.
 *
 * ## ⚠️ The control is the same load on a device that offers nothing
 *
 * A device that reports neither `WEBGL_compressed_texture_astc` nor
 * `WEBGL_compressed_texture_etc` (nor anything else) gets the loader's
 * uncompressed target, RGBA8, and {@link everyTextureCompressed} must be
 * FALSE for it. Without that, "every texture is compressed" could be true of a
 * report that labelled everything compressed.
 *
 * What this cannot see is a real GPU's upload: `game.browser.spec.ts`
 * §"the realistic world" reads that back off a live context.
 *
 * ⚠️ **No `three` is imported here**, for `three-seam.test.ts`: the formats
 * are read through `three-renderer.ts` §`realisticTextureReport`.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { metres, metresPerSecond, seconds as secondsOf } from '@onyourleft/domain';
import { KIT_COLOURS } from '@onyourleft/store';

import { TRANSCODER_FILES, transcoderSource } from '../../tools/basis/transcoder-plugin';

import {
  CRANK_AXIS_Y,
  CRANK_AXIS_Z,
  emptyRiderJoints,
  handPosition,
  MAXIMUM_STEER_RADIANS,
  riderJoints,
  steeredPoint,
  KIT_PALETTE,
  PACER_KIT,
  RIDER_HALF_WIDTH_METRES,
  BREATH_SECONDS,
  WHEEL_RADIUS,
  type RiderKit,
} from './bicycle';
import { AERO_PEDAL_ACROSS_METRES, AERO_REAR_HUB_Z, AERO_STEERING_AXIS } from './aero-bike';
import { AS_MODELLED, bikeGap, bikeTriangles, committedBicycle } from './aero-bike-testing';
import { FILM_KIT } from './film-kit';
import { FILM_GAZE_RADIANS, FILM_MOUTH_CORNER } from './film-pose';
import { CAPTURE_SHOT_KEY, type CaptureFilmTarget } from './capture-film';
import { CAPTURE_MODE } from './capture-scene';
import { leavesIn, TWIG_CARDS } from './bare-trees';
import { SILHOUETTE_SOFTEN_PER_METRE } from './rider-silhouette';
import {
  blindCanvas,
  blindWebGl2,
  losableCanvas,
  programCountingCanvas,
} from './blind-webgl-testing';
import { WOOD_SWAY_SHARE } from './foliage-light';
import { LOAD_MARK_PREFIX } from './load-marks';
import {
  decorationsFor,
  HOLIDAY_DECORATIONS,
  onRealisticLampPosts,
  REALISTIC_POST_FROM,
  REALISTIC_POST_TO,
  VILLAGE_TREE,
} from './decorations';
import { footprintPlans, minimumAreaRectangle } from './footprint-buildings';
import { KIT_ATLAS_PIXELS, KIT_PIECES, kitCardOf, kitPaletteOf } from './facade-kit';
import { committedKitPieces } from './facade-kit-testing';
import {
  footwaysFixture,
  mixedTownFixture,
  terraceStreetFixture,
} from './footprint-fixtures-testing';
import { footwayTriangles } from './footway-surfaces';
import { GROUND_BLOB_LIFT_METRES } from './ground-blob';
import { landClassMask } from './land-class';
import { mappedBuildingsOf } from './mapped-buildings';
import type { ScatterItem } from './scatter';
import { CAMERA_BEHIND_METRES, CAMERA_TARGET_AHEAD_METRES } from './camera';
import type { StoredIndex } from './light-file';
import type { GameView, RiderMarker, RidingInputs, SceneFrame } from './port';
import { readGlb } from './model-bytes-testing';
import {
  CRASH_FALL_SECONDS,
  CRASH_LIFT_AT_SECONDS,
  CRASH_LIFTED_SECONDS,
  CRASH_RISE_AT_SECONDS,
  CRASH_SEATED_SECONDS,
  CRASH_SECONDS,
  CRASH_THROWN_SECONDS,
  crashBodyShare,
  crashShare,
} from './delivery/crash-look';
import { CRASH_STOP_SECONDS } from './delivery/ride-round';
import { riderCrashPose } from '../../tools/realistic/rider-crash';
import { QUALITY_LADDER, qualitySettings, REALISTIC_LADDER } from './quality';
import { SNOW_GRAIN_BLUR_LEVELS } from './realistic-look';
import {
  NO_PEOPLE,
  PEOPLE_BODIES,
  PEOPLE_FAR_MAX,
  PEOPLE_NEAR_MAX,
  dressedFor,
  hatOn,
  personHeight,
  personLook,
  whoMay,
  type PeopleInView,
  type Person,
} from './people';
import {
  PERSON_ANIMATION_MAX_BYTES,
  unpackVertex,
  type PeopleLevel,
  type PersonGroup,
} from './people-body';
import { CHUNK_PLACES, chunksOf } from './people-chunks';
import { LEVEL_REACH, presentAt } from './people-levels';
import { northRoute, plannerCornerRoute } from './route-fixtures-testing';
import type { SceneryCyclist } from './scenery-cyclists';
import { BEND_START_METRES, climbBendRoute } from './road-signs-fixtures-testing';
import { retainedFrame } from './frame-testing';
import { declaredTwice } from './glsl-testing';
import { lampWithTurnedFoot } from './lamp-foot';
import { scatterSeed } from './scatter';
import { SHADE_PIECES } from './shade-window';
import { DUSK_SUN_ELEVATION_DEGREES } from './weather-look';
import { siteAt, siteSpacing, STRUCTURE_FOOTPRINTS, type Site } from './settlements';
import { streetsAt } from './streets';
import { corridorOrigin, drawnRoadFrame, type CorridorPoint } from './terrain';
import { sceneFrame } from './scene';
import { REALISTIC_HORIZON_HAZE_SHARE } from './realistic-light';
import { seasonOn, type Season } from './season';
import { snowEven, snowLine } from './snow-patches';
import { atStartLine } from './simulation';
import { LOADING_SLICE_MS, nextTask } from './steps';
import {
  grassInSeason,
  groundColourIn,
  roofSnowIn,
  routeHemisphere,
  routeLatitudeMagnitude,
  type SunStyle,
  snowCoverIn,
  vergeSlushIn,
} from './world';
import { FOLIAGE_TINT, packedInstanceTint } from './instance-tint';
import {
  COVER_ATLAS_COLUMNS,
  COVER_ATLAS_ROWS,
  COVER_TILE_PIXELS,
  coverCards,
  writeCover,
} from './ground-cover';
import {
  MAPPED_BUILDING_MAX,
  REALISTIC_GROUND_COVER_BYTES,
  REALISTIC_REMOTE_RIDERS,
  MAPPED_BUILDING_TRIANGLES,
  REALISTIC_STRUCTURE_ITEMS,
  REALISTIC_PEOPLE_TRIANGLES,
  REALISTIC_TEXTURE_PIXELS,
  REALISTIC_TREE_LEVELS,
} from './realistic-budget';
import { skylineFixture } from './testing/urban-fixtures';
import { treeSlots } from './tree-levels';
import { RIDER_SKIN_TONES } from './rider-body';
import {
  albedoBytes,
  toldApartFaults,
  toldApartFigures,
  type Bytes,
  type ThreeJerseys,
} from './kit-palette-testing';
import {
  PHOTOGRAPHIC_STRUCTURE_SURFACES,
  REALISTIC_BICYCLE_MAP_NAMES,
  REALISTIC_RIDER,
  REALISTIC_RIDER_BODIES,
  REALISTIC_RIDER_FEMALE,
  REALISTIC_RIDER_CRASH_CLIP,
  REALISTIC_RIDER_KIT_MEAN,
  REALISTIC_RIDER_MAP_NAMES,
  REALISTIC_CYCLIST,
  REALISTIC_RIDER_MAPS,
  REALISTIC_ROADSIDE_MODELS,
  REALISTIC_CHAIN_LINK,
  REALISTIC_BROADLEAVES,
  REALISTIC_CONIFERS,
  REALISTIC_SURFACES,
  REALISTIC_TREE_SETS,
  REALISTIC_TREES_DEFAULT,
  REALISTIC_VEGETATION,
  REALISTIC_VEGETATION_KINDS,
  realisticVegetation,
  grownMapFiles,
  REALISTIC_GROWN_BARK,
  REALISTIC_GROWN_LEAVES,
  type RealisticTrees,
  type RealisticWorldOutcome,
} from './realistic-assets';
import { GROWN_BARK_PIXELS, GROWN_WEAR, leafCellTransform } from './grown-maps';
import { PLANTED_GROWN_SPECIES as GROWN_SPECIES, plantedGrownMapFiles } from './grown-maps-testing';
import { growTree } from './grown-trees';
import { SCENERY_SETTINGS, shapeNameFor } from './scenery-plan';
import {
  accessorValues,
  chainLinkFacts,
  modelFacts,
  roadsideFacts,
} from './realistic-bytes-testing';

/* ============================================================================
 * Running three's `KTX2Loader` under Vitest, for real
 *
 * The loader transcodes in a Web Worker it builds from a `Blob` of source: its
 * own worker function with Binomial's `basis_transcoder.js` pasted in, handed
 * the `.wasm` bytes in its first message. Node has no global `Worker`, so this
 * supplies one that runs that same source IN THIS THREAD — the real
 * transcoder, the real `.wasm`, the real choice of target format — with the
 * messages a worker would send delivered asynchronously, as a worker's are.
 * Nothing is mocked but the thread, `fetch` for the committed files, and the
 * two globals Node lacks (`self`, `ProgressEvent`).
 *
 * ⚠️ **In this test file rather than a `-testing.ts` module**, because it has
 * to name `fetch`, `Request` and `Response`, and `no-network.test.ts` and
 * `analysis-boundary.test.ts` rightly count those in any module but a test.
 *
 * ⚠️ **The worker's source is run with Node's globals masked** (`process`,
 * `require`, `module`, `__filename`), so the Emscripten wrapper takes its
 * worker branch, as it does in a browser, rather than its Node one.
 * ========================================================================== */

type Listener = (event: { readonly data: unknown }) => void;

/** A `Worker` that runs its script in this thread. */
class InProcessWorker {
  readonly #fromWorker = new Set<Listener>();
  readonly #toWorker = new Set<Listener>();
  readonly #ready: Promise<void>;
  #terminated = false;

  constructor(url: string | URL) {
    this.#ready = fetch(String(url))
      .then((response) => response.text())
      .then((source) => {
        const scope = {
          location: { href: 'http://oyl.test/worker.js' },
          addEventListener: (type: string, listener: Listener) => {
            if (type === 'message') this.#toWorker.add(listener);
          },
          postMessage: (data: unknown) => {
            setTimeout(() => {
              if (this.#terminated) return;
              for (const listener of this.#fromWorker) listener({ data });
            }, 0);
          },
        };
        // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the worker's own source, as a Worker would run it
        const run = new Function(
          'self',
          'importScripts',
          'process',
          'require',
          'module',
          'exports',
          '__filename',
          '__dirname',
          source,
        ) as (...args: unknown[]) => void;
        run(scope, () => undefined);
      });
  }

  addEventListener(type: string, listener: Listener): void {
    if (type === 'message') this.#fromWorker.add(listener);
  }

  postMessage(data: unknown): void {
    void this.#ready.then(() => {
      for (const listener of this.#toWorker) listener({ data });
    });
  }

  terminate(): void {
    this.#terminated = true;
  }
}

/**
 * Installs {@link InProcessWorker} as the global `Worker`, and returns the undo
 * — with `self` as the global too, where it is absent, because `GLTFLoader`
 * reads `self.URL` on the main thread to make a GLB's embedded map a `blob:`.
 */
function inProcessWorkers(): () => void {
  const global = globalThis as { Worker?: unknown; self?: unknown };
  const previous = global.Worker;
  const hadSelf = 'self' in globalThis;
  global.Worker = InProcessWorker;
  if (!hadSelf) global.self = globalThis;
  return () => {
    global.Worker = previous;
    if (!hadSelf) delete global.self;
  };
}

/** The `ProgressEvent` three's `FileLoader` reports a streamed download with, which Node lacks. */
class NodeProgressEvent extends Event {
  readonly lengthComputable: boolean;
  readonly loaded: number;
  readonly total: number;
  constructor(
    type: string,
    init: { lengthComputable?: boolean; loaded?: number; total?: number } = {},
  ) {
    super(type);
    this.lengthComputable = init.lengthComputable ?? false;
    this.loaded = init.loaded ?? 0;
    this.total = init.total ?? 0;
  }
}

/**
 * A `fetch` that answers `origin`-prefixed URLs from `read` and passes every
 * other — the `blob:` URLs three makes for a GLB's embedded maps and for the
 * worker's source — to Node's own. Returns the undo.
 */
function servedFrom(origin: string, read: (path: string) => Uint8Array): () => void {
  const hadProgress = 'ProgressEvent' in globalThis;
  if (!hadProgress) (globalThis as { ProgressEvent?: unknown }).ProgressEvent = NodeProgressEvent;
  const real = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith(origin)) return real(input, init);
    const bytes = read(url.slice(origin.length));
    return new Response(new Uint8Array(bytes), { status: 200 });
  };
  return () => {
    globalThis.fetch = real;
    if (!hadProgress) delete (globalThis as { ProgressEvent?: unknown }).ProgressEvent;
  };
}

const ORIGIN = 'http://oyl.test';
const PUBLIC = fileURLToPath(new URL('../../public/', import.meta.url));

/** One fingertip a rider file names — #2839, `process_rider.py` §`grip`. */
interface NamedFingertip {
  readonly side: 'L' | 'R';
  readonly finger: number;
  readonly vertex: number;
}

/** The fingertips a committed rider file names in its body mesh's `extras`, as the file holds them. */
function namedFingertips(file: string): readonly NamedFingertip[] {
  const json = readGlb(join(PUBLIC, 'realistic', file)).json as unknown as {
    readonly meshes: readonly { readonly extras?: { readonly fingertips?: unknown } }[];
    readonly nodes: readonly { readonly name?: string; readonly mesh?: number }[];
  };
  const mesh = json.meshes[json.nodes.find((node) => node.name === 'rider')?.mesh ?? -1];
  return (mesh?.extras?.fingertips ?? []) as readonly NamedFingertip[];
}
const WEB = fileURLToPath(new URL('../../', import.meta.url));

/** What a device offers, as `KTX2Loader.detectSupport` asks. */
function device(offered: readonly string[]): {
  has(name: string): boolean;
  get(name: string): unknown;
} {
  return {
    has: (name) => offered.includes(name),
    get: (name) =>
      name === 'WEBGL_compressed_texture_astc' && offered.includes(name)
        ? { getSupportedProfiles: () => ['ldr'] }
        : null,
  };
}

/** The owner's tablet, as far as a KTX2 texture is concerned. */
const TABLET = ['WEBGL_compressed_texture_astc', 'WEBGL_compressed_texture_etc'];
/** A desktop that offers only the BC formats — SwiftShader on Linux, after `KTX2Loader`'s own Linux rule. */
const DESKTOP = ['EXT_texture_compression_bptc', 'WEBGL_compressed_texture_s3tc'];

type Renderer = typeof import('./three-renderer');

/**
 * A fresh renderer module — the world is module state — and the whole world
 * loaded on `offered`, with the product's trees or — #1283 — the set named.
 */
/** Every texture the last {@link loadedOn} asked its loaders for, by address. */
let texturesAsked: string[] = [];

async function loadedOn(offered: readonly string[], trees?: RealisticTrees): Promise<Renderer> {
  vi.resetModules();
  texturesAsked = [];
  const renderer = await import('./three-renderer');
  if (trees !== undefined) renderer.setRealisticTrees(trees);
  const inner = renderer.compressedRealisticLoaders(device(offered), `${ORIGIN}/basis/`);
  const at = (url: string): string => `${ORIGIN}${url}`;
  const outcome = await renderer.loadRealisticWorld({
    model: (url) => inner.model(at(url)),
    texture: (url) => {
      texturesAsked.push(url);
      return inner.texture(at(url));
    },
    sky: (url) => inner.sky(at(url)),
    people: (url) => Promise.resolve(Uint8Array.from(readFileSync(join(PUBLIC, url))).buffer),
    dispose: inner.dispose,
  });
  expect(outcome).toEqual({ loaded: true });
  return renderer;
}

/** @see loadedForAView */
let viewWorld: Promise<Renderer> | undefined;

/**
 * The world on the tablet for a case that builds a VIEW on it and changes
 * nothing of the world itself, loaded by the first such case that asks and
 * shared by the ones after it — as #2839's `models()` shares its two files.
 * A world load is this file's dear step; a view is not (#1688).
 */
function loadedForAView(): Promise<Renderer> {
  viewWorld ??= loadedOn(TABLET);
  return viewWorld;
}

/** The claim #618 makes: every texture a realistic material wears is a GPU block format. */
function everyTextureCompressed(report: ReturnType<Renderer['realisticTextureReport']>): boolean {
  const worn = report.filter((texture) => texture.role !== 'sky');
  return worn.length > 0 && worn.every((texture) => texture.compressed);
}

/** The bytes a block-compressed chain of a size is, level by level, at `blockBytes` a 4×4 block. */
function chainBytes(width: number, height: number, blockBytes: number): number {
  let total = 0;
  for (let w = width, h = height; ; w = Math.max(1, w >> 1), h = Math.max(1, h >> 1)) {
    total += Math.ceil(w / 4) * Math.ceil(h / 4) * blockBytes;
    if (w === 1 && h === 1) return total;
  }
}

/** The bytes an uncompressed RGBA8 chain of a size is. */
function rgbaChainBytes(width: number, height: number): number {
  let total = 0;
  for (let w = width, h = height; ; w = Math.max(1, w >> 1), h = Math.max(1, h >> 1)) {
    total += w * h * 4;
    if (w === 1 && h === 1) return total;
  }
}

/** The in-process workers and the served files a world loads from. Returns the undos. */
function served(): (() => void)[] {
  return [
    inProcessWorkers(),
    servedFrom(ORIGIN, (path) => {
      const transcoder = TRANSCODER_FILES.find((each) => path === `/basis/${each}`);
      const file =
        transcoder === undefined ? join(PUBLIC, path) : transcoderSource(WEB, transcoder);
      return new Uint8Array(readFileSync(file));
    }),
  ];
}

let undo: (() => void)[] = [];

beforeEach(() => {
  undo = served();
});

afterEach(() => {
  for (const each of undo.reverse()) each();
});

describe('the realistic textures stay compressed on the GPU — #618', () => {
  it('hands every texture a material wears to the tablet as ASTC or ETC2, never RGBA8', async () => {
    const renderer = await loadedOn(TABLET);
    const report = renderer.realisticTextureReport();
    const worn = report.filter((texture) => texture.role !== 'sky');
    // Non-vacuity: the whole set — two maps a surface (#627's verge and rock
    // and #1274's crag among them: ten), twenty structure maps (#1548 added six),
    // one scheme of the bicycle's six (#5037), four impostors and every map inside a tree,
    // shrub and rock — ONCE PER IMAGE, read off the committed files: a fir's
    // live and dead branches are two textures over one image, which three
    // uploads once.
    const images =
      2 * Object.keys(REALISTIC_SURFACES).length +
      2 * PHOTOGRAPHIC_STRUCTURE_SURFACES.length +
      REALISTIC_BICYCLE_MAP_NAMES.length +
      REALISTIC_RIDER_MAP_NAMES.length +
      // #966: the wordmark; #3279: the road signs' atlas; #4642: the ground cover's;
      // #4860: the bare broadleaves', ONCE, whatever number of trees wear it.
      4 +
      // #3322: the grown species' leaf atlas, ONCE: every species reads the
      // one atlas through a texture of its own over one image. #4640: and no
      // bark, since no setting plants a tree grown in code.
      plantedGrownMapFiles().length +
      REALISTIC_VEGETATION_KINDS.flatMap((kind) => REALISTIC_VEGETATION[kind]).reduce(
        (sum, model) => sum + modelFacts(join(PUBLIC, 'realistic', model.file)).images.length,
        0,
      ) +
      // #5002: the trees' distant pictures, one texture a kind whatever its
      // number of trees, and #630's normals beside it.
      2 * 2;
    expect(worn.length).toBeGreaterThanOrEqual(40);
    expect(worn.length).toBe(images);
    expect(new Set(worn.map((texture) => texture.role))).toEqual(
      new Set([
        'road',
        'ground',
        'structure',
        'model',
        'impostor',
        'impostor-normals',
        'bare-trees',
        'bicycle',
        'rider',
        'wordmark',
        'signs',
        'cover',
      ]),
    );
    expect(everyTextureCompressed(report)).toBe(true);
    // #1274: the road's two maps are the road's, and every other surface's —
    // the grass, the verge, the rock and the crag — are the ground's, a colour
    // map (ETC2) and a normal map (ASTC) each.
    expect(worn.filter((each) => each.role === 'road')).toHaveLength(2);
    const ground = worn.filter((each) => each.role === 'ground').map((each) => each.format);
    const blended = Object.keys(REALISTIC_SURFACES).length - 1;
    expect(blended).toBe(4);
    expect(ground.sort()).toEqual([
      ...Array.from({ length: blended }, () => 'ASTC 4x4'),
      ...Array.from({ length: blended }, () => 'ETC2 RGB'),
    ]);
    // #966: the wordmark is a cut-out over its board, ETC2 with its alpha.
    expect(worn.filter((each) => each.role === 'wordmark').map((each) => each.format)).toEqual([
      'ETC2 RGBA',
    ]);
    // #3279: and so is the road signs' atlas, its plates and numerals cut out, 512 px.
    expect(
      worn
        .filter((each) => each.role === 'signs')
        .map((each) => [each.format, each.width, each.height]),
    ).toEqual([['ETC2 RGBA', 512, 512]]);
    // #4642: and the ground cover's photographed plants, thirteen tiles on
    // 1024 by 512 px, inside its own ceiling once its mip levels are counted.
    const cover = worn.filter((each) => each.role === 'cover');
    expect(cover.map((each) => [each.format, each.width, each.height])).toEqual([
      [
        'ETC2 RGBA',
        COVER_TILE_PIXELS[0] * COVER_ATLAS_COLUMNS,
        COVER_TILE_PIXELS[1] * COVER_ATLAS_ROWS,
      ],
    ]);
    expect(cover[0]?.bytes ?? Infinity).toBeLessThanOrEqual(REALISTIC_GROUND_COVER_BYTES);
    // #3322: the grown species' leaf atlas is a cut-out too, held once, and
    // its normal map is data. No other model's map is that shape.
    const sized = (width: number, height: number): string[] =>
      worn
        .filter((each) => each.role === 'model' && each.width === width && each.height === height)
        .map((each) => each.format);
    expect(sized(1024, 512)).toEqual(['ETC2 RGBA']);
    expect(sized(512, 256)).toEqual(['ASTC 4x4']);
    for (const texture of worn) {
      expect(['ASTC 4x4', 'ETC2 RGB', 'ETC2 RGBA'], JSON.stringify(texture)).toContain(
        texture.format,
      );
    }
    // Which format each is: an impostor is a cut-out, ETC2 with its alpha; the
    // road's and ground's normal maps are UASTC, so ASTC; their colour, ETC2.
    for (const texture of worn.filter((each) => each.role === 'impostor')) {
      expect(texture.format).toBe('ETC2 RGBA');
    }
    // #5037: the bicycle's two colour maps are ETC2; its normals, and its
    // shade, roughness and metal, are data a shader reads raw, so ASTC.
    const bicycle = worn.filter((each) => each.role === 'bicycle');
    expect(bicycle.map((each) => each.format).sort()).toEqual([
      ...Array.from({ length: 4 }, () => 'ASTC 4x4'),
      ...Array.from({ length: 2 }, () => 'ETC2 RGB'),
    ]);
    for (const texture of bicycle) {
      expect(texture.width, JSON.stringify(texture)).toBeLessThanOrEqual(1024);
    }
    // #623: the rider's kit is colour, so ETC2; its relief and its
    // occlusion/roughness/mask are data a shader reads raw, so ASTC.
    const rider = worn.filter((each) => each.role === 'rider');
    expect(rider.map((each) => each.format).sort()).toEqual(['ASTC 4x4', 'ASTC 4x4', 'ETC2 RGB']);
    const counts = new Map<string, number>();
    for (const texture of worn) counts.set(texture.format, (counts.get(texture.format) ?? 0) + 1);
    expect(counts.get('ASTC 4x4')).toBeGreaterThan(10);
    expect(counts.get('ETC2 RGB')).toBeGreaterThan(10);
    // The bytes are the block formats' own: a byte a texel for ASTC 4×4 and
    // ETC2 RGBA, half that for ETC2 RGB — every level of the chain, which the
    // pipeline made because three cannot make one for a compressed texture.
    for (const texture of worn) {
      const blockBytes = texture.format === 'ETC2 RGB' ? 8 : 16;
      expect(texture.bytes, JSON.stringify(texture)).toBe(
        chainBytes(texture.width, texture.height, blockBytes) * texture.layers,
      );
    }
    // The sky is out of #618's scope: half-float, for PMREMGenerator.
    expect(report.filter((texture) => texture.role === 'sky')).toEqual([
      expect.objectContaining({ format: 'half-float', compressed: false }),
    ]);
    const total = worn.reduce((sum, texture) => sum + texture.bytes, 0);
    console.log(
      `#618: ${String(worn.length)} realistic textures, ${(total / 2 ** 20).toFixed(1)} MiB on the tablet's formats — ` +
        [...counts].map(([format, count]) => `${String(count)} ${format}`).join(', '),
    );
  }, 120_000);

  it('CONTROL: on a device that offers no compressed format, falls back to RGBA8 and says so', async () => {
    const renderer = await loadedOn([]);
    const report = renderer.realisticTextureReport();
    const worn = report.filter((texture) => texture.role !== 'sky');
    expect(worn.length).toBeGreaterThanOrEqual(40);
    // The claim above must be FALSE here, or it is a claim about labels.
    expect(everyTextureCompressed(report)).toBe(false);
    for (const texture of worn) {
      expect(texture.format).toBe('RGBA8 (fallback)');
      expect(texture.compressed).toBe(false);
      expect(texture.bytes, JSON.stringify(texture)).toBe(
        rgbaChainBytes(texture.width, texture.height) * texture.layers,
      );
    }
  }, 120_000);

  it('releases the transcoder’s workers once a load has settled, loaded or not', async () => {
    vi.resetModules();
    const renderer = await import('./three-renderer');
    const released = vi.fn();
    const failing = (): Promise<never> => Promise.reject(new Error('Failed to fetch'));
    await renderer.loadRealisticWorld({
      model: failing,
      texture: failing,
      sky: failing,
      dispose: released,
    });
    expect(released).toHaveBeenCalledTimes(1);
    const inner = renderer.compressedRealisticLoaders(device(TABLET), `${ORIGIN}/basis/`);
    const dispose = vi.fn(inner.dispose);
    const at = (url: string): string => `${ORIGIN}${url}`;
    await expect(
      renderer.loadRealisticWorld({
        model: (url) => inner.model(at(url)),
        texture: (url) => inner.texture(at(url)),
        sky: (url) => inner.sky(at(url)),
        dispose,
      }),
    ).resolves.toEqual({ loaded: true });
    expect(dispose).toHaveBeenCalledTimes(1);
  }, 120_000);

  it('loads the world with no banners when the glyph range cannot be read — #879', async () => {
    vi.resetModules();
    const renderer = await import('./three-renderer');
    const inner = renderer.compressedRealisticLoaders(device(TABLET), `${ORIGIN}/basis/`);
    const at = (url: string): string => `${ORIGIN}${url}`;
    const glyphs = vi.fn((): Promise<Uint8Array> => Promise.reject(new Error('Failed to fetch')));
    await expect(
      renderer.loadRealisticWorld({
        model: (url) => inner.model(at(url)),
        texture: (url) => inner.texture(at(url)),
        sky: (url) => inner.sky(at(url)),
        glyphs,
        dispose: inner.dispose,
      }),
    ).resolves.toEqual({ loaded: true });
    expect(glyphs).toHaveBeenCalledTimes(1);
    expect(renderer.realisticWorldLoaded()).toBe(true);
  }, 120_000);

  it('on a desktop that offers only the BC formats, is compressed but neither ASTC nor ETC2', async () => {
    // What the browser gate sees on CI: SwiftShader on Linux offers ASTC and
    // ETC as well, and `KTX2Loader.detectSupport` turns both off there, on
    // Linux outside Android, because a desktop driver decodes them in software.
    const renderer = await loadedOn(DESKTOP);
    const report = renderer.realisticTextureReport();
    expect(everyTextureCompressed(report)).toBe(true);
    for (const texture of report.filter((each) => each.role !== 'sky')) {
      expect(texture.format).toBe('BC7');
    }
  }, 120_000);
});

/* ============================================================================
 * The female rider — #2839
 * ========================================================================== */

/**
 * Both committed rider models, through the real model loader, in a belt built
 * as a view builds it — with stand-in textures, because nothing here draws a
 * pixel: what is held is WHICH meshes a frame draws, in which body, and that
 * each body is posed from its own rest pose. The maps themselves are the
 * dressed rider's cases below.
 */
/**
 * Whether a slot's body in one pool of a realistic belt is drawn — #2839: it
 * and everything above it, up to the belt, visible.
 */
function shown(
  riders: InstanceType<Renderer['RealisticRiderBelt']>,
  body: 'female' | 'male',
  slot: number,
): boolean {
  let node: { visible: boolean; parent: unknown } | null | undefined = riders.bodiesOf(body)[slot];
  if (node === undefined) return false;
  while (node !== null && node !== undefined && (node as unknown) !== riders.group) {
    if (!node.visible) return false;
    node = node.parent as typeof node;
  }
  return node !== null && node !== undefined;
}

describe('the realistic world draws the rider each athlete chose — #2839', () => {
  type Belt = InstanceType<Renderer['RealisticRiderBelt']>;
  type Scene = Parameters<Belt['addBody']>[1];
  interface Loaded {
    readonly renderer: Renderer;
    readonly male: Scene;
    readonly female: Scene;
  }
  let loading: Promise<Loaded> | undefined;

  /**
   * The renderer and the two models, loaded by the first case that asks —
   * inside a case, because this file serves the committed files to `fetch`
   * from a `beforeEach`.
   */
  function models(): Promise<Loaded> {
    loading ??= (async () => {
      vi.resetModules();
      const renderer = await import('./three-renderer');
      const inner = renderer.compressedRealisticLoaders(device(TABLET), `${ORIGIN}/basis/`);
      try {
        return {
          renderer,
          male: await inner.model(`${ORIGIN}/realistic/${REALISTIC_RIDER_BODIES.male}`),
          female: await inner.model(`${ORIGIN}/realistic/${REALISTIC_RIDER_BODIES.female}`),
        };
      } finally {
        inner.dispose?.();
      }
    })();
    return loading;
  }

  /**
   * A belt of the default body, as a view builds one. The maps are stand-ins
   * and each its own object — only `three-renderer.ts` may import three
   * (`three-seam.test.ts`), and nothing here reads a texel.
   */
  async function belt(): Promise<{
    readonly riders: Belt;
    readonly female: Scene;
    readonly male: Scene;
  }> {
    const { renderer, male, female } = await models();
    const maps = (names: readonly string[]): Record<string, unknown> =>
      Object.fromEntries(names.map((name) => [name, { isTexture: true, name }]));
    const riders = new renderer.RealisticRiderBelt(
      male,
      await committedBicycle(renderer),
      maps(REALISTIC_RIDER_MAP_NAMES) as never,
      // A world of its own, with no other body asked for yet.
      { otherBodies: new Map() },
    );
    return { riders, female, male };
  }

  const marker = (kind: string, z: number, body?: string): never =>
    ({
      kind,
      x: 0,
      y: 0,
      z,
      headingX: 0,
      headingZ: 1,
      lean: 0,
      bodyLean: 0,
      pedalling: 0,
      rideSeconds: 0,
      crankAngle: 0,
      ...(body === undefined ? {} : { body }),
    }) as never;

  /** Every mesh under the belt that a frame would submit: visible all the way up, and holding an instance. */
  function drawn(riders: Belt): string[] {
    const names: string[] = [];
    const walk = (node: {
      visible: boolean;
      name: string;
      children: readonly unknown[];
      isMesh?: boolean;
      isInstancedMesh?: boolean;
      count?: number;
    }): void => {
      if (!node.visible) return;
      if (node.isMesh === true && (node.isInstancedMesh !== true || (node.count ?? 0) > 0)) {
        names.push(node.name);
      }
      for (const child of node.children) walk(child as never);
    };
    walk(riders.group);
    return names;
  }

  /** Whether one instance of a mesh is drawn at any size. */
  const instanceDrawn = (
    mesh: { readonly instanceMatrix: { readonly array: ArrayLike<number> } } | undefined,
    slot: number,
  ): boolean => {
    const m = mesh?.instanceMatrix.array ?? [];
    return Math.hypot(m[slot * 16] ?? 0, m[slot * 16 + 1] ?? 0, m[slot * 16 + 2] ?? 0) > 0;
  };

  it('draws a female rider in the default body until her model has loaded, and never nothing', async () => {
    const { riders } = await belt();
    expect(riders.hasBody('male')).toBe(true);
    expect(riders.hasBody('female')).toBe(false);
    expect(riders.helmetsOf('female')).toBeUndefined();

    riders.place([marker('rider', 0, 'female')]);

    expect(shown(riders, 'male', 0)).toBe(true);
    expect(instanceDrawn(riders.helmetsOf('male'), 0)).toBe(true);
    riders.dispose();
  });

  it('draws her in her own body and her own helmet once it has, and everybody else in theirs', async () => {
    const { riders, female } = await belt();
    riders.addBody('female', female);
    riders.place([marker('rider', 0, 'female'), marker('bot', 10), marker('ghost', 20, 'female')]);

    expect(shown(riders, 'female', 0)).toBe(true);
    expect(shown(riders, 'male', 0)).toBe(false);
    expect(shown(riders, 'male', 1)).toBe(true);
    expect(shown(riders, 'female', 1)).toBe(false);
    expect(shown(riders, 'female', 2)).toBe(true);
    expect(shown(riders, 'male', 2)).toBe(false);
    // A helmet a slot, in the pool of the body that slot wears and no other.
    expect(instanceDrawn(riders.helmetsOf('female'), 0)).toBe(true);
    expect(instanceDrawn(riders.helmetsOf('male'), 0)).toBe(false);
    expect(instanceDrawn(riders.helmetsOf('male'), 1)).toBe(true);
    expect(instanceDrawn(riders.helmetsOf('female'), 1)).toBe(false);
    expect(instanceDrawn(riders.helmetsOf('female'), 2)).toBe(true);
    expect(instanceDrawn(riders.helmetsOf('male'), 2)).toBe(false);
    riders.dispose();
  });

  it('has her look up the road and smile in a film shot, and in no other build — #4962', async () => {
    const target = globalThis as CaptureFilmTarget;
    /** Which way her face is turned, and where the vertices of it are, as a page in `mode` draws her. */
    const drawnIn = async (mode: string) => {
      vi.stubEnv('MODE', mode);
      target[CAPTURE_SHOT_KEY] = {
        from: 0,
        seconds: 1,
        keys: [],
        ease: 'linear',
        millimetres: 85,
      };
      try {
        const { riders, female } = await belt();
        riders.addBody('female', female);
        riders.place([marker('rider', 0, 'female')]);
        const body = riders.bodiesOf('female')[0];
        const head = body?.skeleton.bones.find((bone) => bone.name === 'head');
        if (body === undefined || head === undefined) throw new Error('she has no head');
        head.updateWorldMatrix(true, false);
        const [, , , , , , , , , y, z] = head.matrixWorld.elements as unknown as number[];
        const face = Array.from(body.geometry.getAttribute('position').array);
        riders.dispose();
        return { up: Math.atan2(y as number, z as number), face };
      } finally {
        vi.unstubAllEnvs();
        delete target[CAPTURE_SHOT_KEY];
      }
    };
    const ridden = await drawnIn('production');
    const filmed = await drawnIn(CAPTURE_MODE);
    expect(filmed.up - ridden.up).toBeCloseTo(-FILM_GAZE_RADIANS, 2);

    const moved = ridden.face.flatMap((_, at) => {
      if (at % 3 !== 0) return [];
      const [was, is] = [ridden.face, filmed.face].map((from) => from.slice(at, at + 3)) as [
        number[],
        number[],
      ];
      const by = is.map((each, axis) => each - (was[axis] as number)) as [number, number, number];
      return Math.hypot(...by) > 0.003 ? [{ was, by }] : [];
    });
    // Both corners of the mouth, up and out: it is the model's own that `film-pose.ts` knows.
    const [side, height] = FILM_MOUTH_CORNER;
    for (const way of [1, -1]) {
      const corner = moved.filter(
        ({ was: [x = 0, y = 0] }) => Math.hypot(x - way * side, y - height) < 0.002,
      );
      expect(corner.length).toBeGreaterThan(0);
      for (const { by } of corner) {
        expect(by[1]).toBeGreaterThan(0.004);
        expect(by[0] * way).toBeGreaterThan(0.002);
      }
    }
    // And nothing but her face.
    for (const { was } of moved) expect(was[1]).toBeGreaterThan(height - 0.03);

    // A second belt of the same model does not make it a wider one.
    expect((await drawnIn(CAPTURE_MODE)).face).toEqual(filmed.face);
  });

  it('has her in the film’s own colours in a film shot, and in no other build — #4971', async () => {
    const target = globalThis as CaptureFilmTarget;
    type Triple = readonly [number, number, number];
    const triple = (from: ArrayLike<number>, at: number): Triple => [
      from[at * 3] as number,
      from[at * 3 + 1] as number,
      from[at * 3 + 2] as number,
    ];
    /** What she and one other are drawn in, by a page in `mode`, with a shot asked for or none. */
    const drawnIn = async (mode: string, filmed = true) => {
      vi.stubEnv('MODE', mode);
      if (filmed) {
        target[CAPTURE_SHOT_KEY] = {
          from: 0,
          seconds: 1,
          keys: [],
          ease: 'linear',
          millimetres: 85,
        };
      }
      try {
        const { riders, female } = await belt();
        riders.addBody('female', female);
        riders.place([marker('rider', 0, 'female'), marker('bot', 10)]);
        // #5037: what its paint is repainted in, which is the drawn colour.
        const bicycles = [0, 1].map((slot) => {
          const { paint, at } = riders.bicycleIn(slot);
          return triple(paint.instanceColor?.array ?? [], at);
        });
        const jerseys = [riders.kitColoursOf('female')[0], riders.kitColoursOf('male')[1]].map(
          (kit) => kit?.getHex(),
        );
        // The colours have an alpha in the file: read by the vertex, not by three.
        const helmet = (body: 'female' | 'male', name: 'position' | 'color'): number[] => {
          const from = riders.helmetsOf(body)?.geometry.getAttribute(name);
          if (from === undefined) throw new Error(`no helmet for ${body}`);
          return Array.from({ length: from.count }, (_, at) => [
            from.getX(at),
            from.getY(at),
            from.getZ(at),
          ]).flat();
        };
        const [places, colours] = [helmet('female', 'position'), helmet('female', 'color')];
        const others = helmet('male', 'color');
        riders.dispose();
        return { bicycles, jerseys, places, colours, others };
      } finally {
        vi.unstubAllEnvs();
        delete target[CAPTURE_SHOT_KEY];
      }
    };
    /** The packed sRGB of a linear colour. */
    const packed = (linear: Triple): number =>
      linear
        .map((channel) =>
          Math.round(
            255 * (channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055),
          ),
        )
        .reduce((all, each) => all * 256 + each, 0);

    const ridden = await drawnIn('production');
    expect(await drawnIn(CAPTURE_MODE, false)).toEqual(ridden);
    const film = await drawnIn(CAPTURE_MODE);
    expect([film.jerseys[0], packed(film.bicycles[0] as Triple)]).toEqual([
      FILM_KIT.jersey,
      FILM_KIT.bicycle,
    ]);
    // Hers alone, and not everybody's.
    expect([film.jerseys[1], film.bicycles[1]]).toEqual([ridden.jerseys[1], ridden.bicycles[1]]);
    // #4977: the band too, which is on the geometry a body's helmets share.
    expect(film.others).toEqual(ridden.others);

    const painted = Array.from({ length: film.colours.length / 3 }, (_, at) => at).filter(
      (at) => triple(film.colours, at).join() !== triple(ridden.colours, at).join(),
    );
    // Four corners to each of the twenty-two facets round the rim of her own helmet.
    expect(painted).toHaveLength(88);
    for (const at of painted) {
      expect(packed(triple(film.colours, at))).toBe(FILM_KIT.helmetBand);
      // What it was is the shell's white.
      expect(Math.min(...triple(ridden.colours, at))).toBeGreaterThan(0.8);
    }
    const heights = (which: (at: number) => boolean): number[] =>
      Array.from({ length: film.places.length / 3 }, (_, at) => at)
        .filter((at) => which(at) && Math.min(...triple(ridden.colours, at)) > 0.8)
        .map((at) => film.places[at * 3 + 1] as number);
    const [band, rest] = [
      heights((at) => painted.includes(at)),
      heights((at) => !painted.includes(at)),
    ];
    expect(Math.min(...band)).toBeLessThan(Math.min(...rest));
    expect(Math.max(...band)).toBeLessThan(Math.max(...rest) - 0.05);
  });

  it('teaches every part of a rider, in either body, the light of where they are — #4644', async () => {
    const { takesRiderShade } = (await models()).renderer;
    const { riders, female } = await belt();
    riders.addBody('female', female);
    const untaught: string[] = [];
    let parts = 0;
    const walk = (node: { children: readonly unknown[]; name: string; material?: unknown }) => {
      if (node.material !== undefined) {
        parts += 1;
        if (!takesRiderShade(node.material as Parameters<typeof takesRiderShade>[0])) {
          untaught.push(node.name);
        }
      }
      for (const child of node.children) walk(child as never);
    };
    walk(riders.group);
    // The frame, the rubber, the metal, the cranks, two helmets, and every body.
    expect(parts).toBeGreaterThanOrEqual(8);
    expect(untaught).toEqual([]);

    // And the body's own program calls each of what cloth and skin do.
    const body = riders.bodiesOf('female')[0]?.material as unknown as {
      onBeforeCompile(shader: unknown, renderer: unknown): void;
    };
    const chunks = (names: readonly string[]): string =>
      names.map((name) => `#include <${name}>`).join('\n');
    const shader = {
      vertexShader: chunks([
        'common',
        'fog_pars_vertex',
        'beginnormal_vertex',
        'begin_vertex',
        'project_vertex',
        'fog_vertex',
      ]),
      fragmentShader: chunks([
        'common',
        'fog_pars_fragment',
        'clipping_planes_fragment',
        'map_fragment',
        'roughnessmap_fragment',
        'lights_physical_fragment',
        'lights_fragment_maps',
        'lights_fragment_end',
        'fog_fragment',
      ]),
      uniforms: {} as Record<string, unknown>,
    };
    body.onBeforeCompile(shader, undefined);
    expect(shader.vertexShader).toContain('attribute float oylFold;');
    expect(shader.vertexShader).toMatch(
      /objectNormal = .*vec3\( 0\.0, 1\.0, 0\.0 \) \* oylFold \*/,
    );
    // The folds that program reads are on both bodies' own vertices.
    for (const shape of ['male', 'female'] as const) {
      const { attributes } = (
        riders.bodiesOf(shape)[0] as unknown as {
          geometry: { attributes: Record<string, { array: ArrayLike<number>; count: number }> };
        }
      ).geometry;
      const folds = attributes['oylFold'];
      expect(folds?.count, shape).toBe(attributes['position']?.count);
      const deep = Array.from(folds?.array ?? []).filter((fold) => Math.abs(fold) > 0.1).length;
      // Some of a body's vertices, and nowhere near them all.
      expect(deep / (folds?.count ?? 0), shape).toBeGreaterThan(0.03);
      expect(deep / (folds?.count ?? 0), shape).toBeLessThan(0.5);
    }
    const { fragmentShader } = shader;
    expect(fragmentShader).toContain('roughnessFactor = oylClothRoughness( roughnessFactor,');
    expect(fragmentShader).toContain('diffuseColor.rgb += oylClothNap(');
    // The skin's bleed before the shade, so that the shade is on it too.
    const bleed = fragmentShader.indexOf('oylSkinShare * oylSkinBleed(');
    expect(bleed).toBeGreaterThan(0);
    expect(bleed).toBeLessThan(fragmentShader.indexOf('directDiffuse *= vOylRiderLight.w'));
    for (const uniform of ['oylShadeSun', 'oylShadeAbove', 'oylBounceSun', 'oylBounceSky']) {
      expect(shader.uniforms[uniform], uniform).toBeDefined();
    }
    riders.dispose();
  });

  it('turns each bicycle’s wheels by its own marker’s angle, a scenery cyclist’s too, and uploads nothing while they stand — #4944', async () => {
    const { riders } = await belt();
    const at = (kind: string, z: number, wheelAngle?: number): never =>
      ({
        ...(marker(kind, z) as object),
        ...(wheelAngle === undefined ? {} : { wheelAngle }),
      }) as never;
    const cyclist = (wheelAngle: number): never =>
      ({
        ...(marker('bot', 9) as object),
        wheelAngle,
        look: { frame: 0x1a1a1a, helmet: 0x111111 },
      }) as never;
    const told = (slot: number) => {
      const { parts, at: instance } = riders.bicycleIn(slot);
      const channel = parts.geometry.getAttribute('oylRiderInstance');
      return { wheel: channel.getZ(instance), channel };
    };
    const drawnMeshes = (): number => drawn(riders).length;
    const wheels = [0.5, 1.25, 2, 3.75, 5.5];
    const field = (): void => {
      riders.place(
        [at('rider', 0, 0.5), at('bot', 3, 1.25), at('ghost', -3, 2), at('remote', 6, 3.75)],
        undefined,
        [cyclist(5.5)],
      );
    };
    field();
    const meshes = drawnMeshes();
    expect(wheels.map((_, slot) => told(slot).wheel)).toEqual(wheels);
    // The rider's own near, everybody else a cheaper one: two buffers, no more.
    const buffers = [told(0).channel, told(1).channel] as unknown as { version: number }[];
    expect(wheels.map((_, slot) => riders.bicycleIn(slot).level)).toEqual([
      'near',
      ...Array.from({ length: 4 }, () => 'mid'),
    ]);
    const uploaded = buffers.map((each) => each.version);
    field();
    expect(buffers.map((each) => each.version)).toEqual(uploaded);
    // A marker that says nothing draws them as built; so does a slot it takes over.
    riders.place([at('rider', 0), at('bot', 3), at('ghost', -3), at('remote', 6)], undefined, [
      cyclist(0),
    ]);
    expect(wheels.map((_, slot) => told(slot).wheel)).toEqual([0, 0, 0, 0, 0]);
    for (const [index, each] of buffers.entries()) {
      expect(each.version).toBeGreaterThan(uploaded[index] ?? Number.NaN);
    }
    // No mesh more or fewer, turned or not: no draw call of their own.
    expect(drawnMeshes()).toBe(meshes);
    riders.dispose();
  });

  it('turns no hip, knee or shoulder with a jump, round a whole stroke and as the stroke starts and stops, in either body — #4644', async () => {
    const { riders, female } = await belt();
    riders.addBody('female', female);
    const joints = ['upperleg01L', 'lowerleg01L', 'upperarm01L', 'lowerarm01L', 'spine05'];
    for (const body of ['male', 'female'] as const) {
      const posed = (crankAngle: number, pedalling: number, rideSeconds: number): number[][] => {
        const at = marker('rider', 0, body) as object;
        riders.place([{ ...at, crankAngle, pedalling, rideSeconds } as never]);
        const bones = riders.bodiesOf(body)[0]?.skeleton.bones ?? [];
        return joints.map((name) => {
          const bone = bones.find((each) => each.name === name);
          if (bone === undefined) throw new Error(`no bone ${name}`);
          return [...bone.matrixWorld.elements];
        });
      };
      const turned = (a: readonly number[], b: readonly number[]): number =>
        Math.max(
          ...[0, 4, 8].map((column) => {
            const u = a.slice(column, column + 3);
            const v = b.slice(column, column + 3);
            const dot = u.reduce((sum, each, i) => sum + each * (v[i] ?? 0), 0);
            const cosine = dot / (Math.hypot(...u) * Math.hypot(...v));
            return (Math.acos(Math.min(1, cosine)) * 180) / Math.PI;
          }),
        );
      const most = (frames: readonly number[][][]): number =>
        Math.max(
          ...frames
            .slice(1)
            .flatMap((frame, at) =>
              frame.map((bone, index) => turned(frames[at]?.[index] ?? [], bone)),
            ),
        );
      const DEGREE = Math.PI / 180;
      // Three degrees of crank a frame, a slow turn, so that a jump is one
      // joint's own and not the legs' speed.
      const round = Array.from({ length: 121 }, (_, at) =>
        posed(at * 3 * DEGREE, 1, 100 + at / 30),
      );
      // Cranks held at the bottom of a downstroke while the cadence comes and goes.
      const held = Array.from({ length: 60 }, (_, at) =>
        posed(90 * DEGREE, at >= 10 && at < 40 ? 1 : 0, 200 + at / 60),
      );
      const [turning, changing] = [most(round), most(held)];
      console.log(
        `#4644 ${body}: most a joint turns, ${turning.toFixed(2)}° in 3° of crank, ` +
          `${changing.toFixed(2)}° a frame as the stroke starts and stops`,
      );
      expect(turning).toBeLessThan(2);
      expect(turning).toBeGreaterThan(1);
      expect(changing).toBeLessThan(1);
      expect(changing).toBeGreaterThan(0.05);
    }
    riders.dispose();
  });

  it('costs a field of one body the draw calls it cost before, and a mixed field one more', async () => {
    const { riders, female } = await belt();
    const field = (bodies: readonly (string | undefined)[]): number => {
      riders.place(
        bodies.map((body, index) => marker(index === 0 ? 'rider' : 'bot', index * 10, body)),
      );
      return drawn(riders).length;
    };
    const before = field([undefined, undefined, undefined]);
    riders.addBody('female', female);

    // Her model loaded and nobody drawn in it: exactly what it was.
    expect(field([undefined, 'male', undefined])).toBe(before);
    // Everybody in it: the other body's helmets are not drawn, so the same again.
    expect(field(['female', 'female', 'female'])).toBe(before);
    // Both on the road: her helmets are the one extra call, whatever the field's size.
    expect(field(['female', 'male', 'male'])).toBe(before + 1);
    expect(field(['female', 'female', 'male'])).toBe(before + 1);
    // And back to none of her: back to what it was.
    expect(field(['male', 'male', 'male'])).toBe(before);
    riders.dispose();
  });

  it('wears the rider’s own three maps, and a helmet built round her own head', async () => {
    const { riders, female } = await belt();
    riders.addBody('female', female);
    const his = riders.bodiesOf('male')[0]?.material as unknown as Record<string, unknown>;
    const hers = riders.bodiesOf('female')[0]?.material as unknown as Record<string, unknown>;

    for (const map of ['map', 'normalMap', 'aoMap', 'roughnessMap']) {
      expect(hers[map], map).toBeTruthy();
      expect(hers[map], map).toBe(his[map]);
    }
    expect(riders.bodiesOf('female')[0]?.geometry).not.toBe(riders.bodiesOf('male')[0]?.geometry);
    expect(riders.helmetsOf('female')?.geometry).not.toBe(riders.helmetsOf('male')?.geometry);
    expect(riders.helmetsOf('female')?.material).toBe(riders.helmetsOf('male')?.material);
    riders.dispose();
  });

  it('holds her body, helmet and glasses inside the rider’s 8 998 triangles', async () => {
    const { riders, female } = await belt();
    riders.addBody('female', female);
    const trianglesOf = (
      geometry:
        | { index: { count: number } | null; getAttribute: (name: 'position') => { count: number } }
        | undefined,
    ): number =>
      geometry === undefined
        ? Number.NaN
        : (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;
    const total =
      trianglesOf(riders.bodiesOf('female')[0]?.geometry) +
      trianglesOf(riders.helmetsOf('female')?.geometry);

    expect(total).toBeGreaterThan(8_000);
    expect(total).toBeLessThanOrEqual(8_998);
    riders.dispose();
  });

  it('seats her on the same bicycle from her OWN rest pose: her feet and hands are where his are', async () => {
    const { riders, female } = await belt();
    // A vector of the renderer's own three, without importing three here.
    type Point = Belt['group']['position'];
    const point = (): Point => riders.group.position.clone();
    // The two bodies in two slots at the same place, the cranks level.
    const at = (body: 'female' | 'male', slot: number, bone: string): Point => {
      const skinned = riders.bodiesOf(body)[slot];
      // three's loader drops the dot from a node's name: `foot.L` is `footL`.
      const found = skinned?.skeleton.bones.find(
        (each) => each.name.replaceAll('.', '') === bone.replaceAll('.', ''),
      );
      if (found === undefined) throw new Error(`no bone ${bone}`);
      riders.group.updateMatrixWorld(true);
      return found.getWorldPosition(point());
    };
    // Where his ankles are while his is the only body: the modeller's pass of
    // 2026-11-18 puts the BALL of each foot on the pedal, measured off the
    // body's own rest pose, so an ankle is where its own foot's ball puts it.
    const ankles = (body: 'female' | 'male', slot: number): Point[] =>
      ['foot.L', 'foot.R'].map((bone) => at(body, slot, bone));
    riders.place([marker('bot', 0, 'male'), marker('bot', 0, 'male')]);
    const hisAlone = ankles('male', 1);
    riders.addBody('female', female);
    riders.place([marker('rider', 0, 'female'), marker('bot', 0, 'male')]);

    // Her body's feet are hers and his are still his: with one measurement
    // for both bodies his ankles move 6 mm when her body is added. Half a
    // millimetre is the bound; they do not move at all.
    for (const [index, ankle] of ankles('male', 1).entries()) {
      expect(ankle.distanceTo(hisAlone[index] as Point), `his ankle ${index}`).toBeLessThan(0.0005);
    }

    // She is a smaller body at rest (1.59 m to his 1.67 m): posed with HIS
    // scale her feet would hang short of the pedals by centimetres.
    for (const bone of ['foot.L', 'foot.R']) {
      expect(at('female', 0, bone).distanceTo(at('male', 1, bone)), bone).toBeLessThan(0.02);
    }
    for (const bone of ['wrist.L', 'wrist.R']) {
      expect(at('female', 0, bone).distanceTo(at('male', 1, bone)), bone).toBeLessThan(0.05);
    }
    // Her hips are on the saddle, where his are — which her OWN scale puts
    // them: moved by his, they sit centimetres off it.
    const hips = (body: 'female' | 'male', slot: number): Point =>
      at(body, slot, 'upperleg01.L')
        .add(at(body, slot, 'upperleg01.R'))
        .multiplyScalar(0.5);
    expect(hips('female', 0).distanceTo(hips('male', 1))).toBeLessThan(0.005);
    // And she is not simply him: her shoulders are narrower.
    const span = (body: 'female' | 'male', slot: number): number =>
      at(body, slot, 'upperarm01.L').distanceTo(at(body, slot, 'upperarm01.R'));
    expect(span('female', 0)).toBeLessThan(span('male', 1) - 0.01);
    riders.dispose();
  });

  /**
   * The owner's ruling of 2026-11-18 ("Yes"): the fingers grip the brake
   * hoods instead of splaying open, for both bodies. `process_rider.py` closes
   * them in each file's rest pose (§`grip`) and names, in the body mesh's
   * `extras`, the vertex at each of MakeHuman's fingertip joints. This reads
   * those names from the file, poses each body on the hoods through the
   * product's own belt — cranks level, skinned by three — and measures each
   * fingertip off the road bike's drawn bars, hoods and levers (#5037).
   *
   * A hand is 8 cm across and a hood 2.5 cm, so the index and little fingers
   * close round it either side and their tips cannot all be on it. What is
   * held: the middle and ring fingertips on the hood (within
   * {@link ON_THE_HOOD}), the four fingers' mean within
   * {@link FINGERS_MEAN_REACH}, and none further than
   * {@link FINGERS_FURTHEST}. The same pipeline with the fingers left open put
   * her left middle fingertip 4.4 cm off, the ring 5.0 cm and the four's mean
   * 4.6 cm, from the box a hood was then; closed, on the drawn hood, the middle
   * is 0.5 cm (his 1.2 cm) and the ring 0.4 cm (his 0.3 cm). The thumb is
   * not held: closed or open it lies 5 to 7 cm off, inside the bar's bend.
   *
   * Review 5975483536: the tips were once named off their fingers, the
   * "middle" and "ring" one ring-finger point 3 mm apart. So each hand's five
   * named tips are held at least {@link TIPS_APART} from each other —
   * `rider_kit.py` §`TIPS_APART`, which `process_rider.py` holds them to too,
   * beside each one's distance from its finger's own end. Correctly named,
   * neighbouring tips are 2.1 to 2.5 cm apart in the closed hand.
   */
  const TIPS_APART = 0.01;
  // 12 mm since #5037: the drawn hood is slimmer than the box this measured before.
  const ON_THE_HOOD = 0.012;
  const FINGERS_MEAN_REACH = 0.025;
  const FINGERS_FURTHEST = 0.05;
  it('closes each hand’s fingertips round its brake hood, for both bodies — the owner’s ruling of 2026-11-18', async () => {
    const { riders, female } = await belt();
    riders.addBody('female', female);
    riders.place([marker('rider', 0, 'female'), marker('bot', 0, 'male')]);
    riders.group.updateMatrixWorld(true);
    // A world point in the first rider's bicycle's frame: through the frame
    // mesh's own instance matrix, a turn and a move. Both riders are at the
    // same place, so slot 0's bicycle is slot 1's too.
    const frame = riders.group.children[0];
    if (frame === undefined || !('instanceMatrix' in frame)) throw new Error('no frame');
    const m = (frame as { instanceMatrix: { array: ArrayLike<number> } }).instanceMatrix.array;
    const inBicycle = (p: { x: number; y: number; z: number }): readonly number[] => {
      const d = [p.x - (m[12] ?? 0), p.y - (m[13] ?? 0), p.z - (m[14] ?? 0)];
      return [0, 1, 2].map(
        (column) =>
          (m[column * 4] ?? 0) * (d[0] ?? 0) +
          (m[column * 4 + 1] ?? 0) * (d[1] ?? 0) +
          (m[column * 4 + 2] ?? 0) * (d[2] ?? 0),
      );
    };
    // How far a point is from the drawn bars, hoods and levers — #5037.
    const { shapes } = await committedBicycle((await models()).renderer);
    const bars = bikeGap(
      bikeTriangles(shapes, { steer: 0, wheel: 0, crank: 0, pedals: [0, 0] }).filter(
        ({ part, corners }) => part === 'steer' && corners.every(([, y]) => y > 0.8),
      ),
      0.06,
    )();
    const offBars = (point: readonly number[]): number =>
      bars(point as [number, number, number]).metres;
    const lines: string[] = [];
    for (const [body, slot] of [
      ['female', 0],
      ['male', 1],
    ] as const) {
      const named = namedFingertips(REALISTIC_RIDER_BODIES[body]);
      // Non-vacuity: five a hand, both hands, each a vertex of the body.
      expect(named.length, `${body}'s fingertips`).toBe(10);
      const skinned = riders.bodiesOf(body)[slot];
      if (skinned === undefined) throw new Error(`no ${body} body in slot ${String(slot)}`);
      const vertex = riders.group.position.clone();
      for (const side of ['L', 'R'] as const) {
        const off = new Map<number, number>();
        const points: (readonly number[])[] = [];
        for (const tip of named) {
          if (tip.side !== side) continue;
          skinned.getVertexPosition(tip.vertex, vertex).applyMatrix4(skinned.matrixWorld);
          points.push(inBicycle(vertex));
          off.set(tip.finger, offBars(inBicycle(vertex)));
        }
        // The five named tips are five fingers' tips, not one finger's twice.
        let nearest = Number.POSITIVE_INFINITY;
        for (const [i, a] of points.entries()) {
          for (const b of points.slice(i + 1)) {
            nearest = Math.min(
              nearest,
              Math.hypot(...a.map((value, axis) => value - (b[axis] ?? 0))),
            );
          }
        }
        expect(nearest, `${body} ${side} nearest two named tips`).toBeGreaterThan(TIPS_APART);
        const fingers = [2, 3, 4, 5].map((finger) => off.get(finger) ?? Number.NaN);
        const label = `${body} ${side}`;
        lines.push(`${label} ${fingers.map((each) => (each * 100).toFixed(1)).join('/')}`);
        expect(off.get(3), `${label} middle`).toBeLessThan(ON_THE_HOOD);
        expect(off.get(4), `${label} ring`).toBeLessThan(ON_THE_HOOD);
        const mean = fingers.reduce((sum, each) => sum + each, 0) / fingers.length;
        expect(mean, `${label} mean`).toBeLessThan(FINGERS_MEAN_REACH);
        expect(Math.max(...fingers), `${label} furthest`).toBeLessThan(FINGERS_FURTHEST);
      }
    }
    console.log(
      `#2839 grip, the index, middle, ring and little fingertips' cm off each hood: ${lines.join(', ')}`,
    );
    riders.dispose();
  });

  it('adds a body once: a second model for a body that has one is ignored', async () => {
    const { riders, female, male } = await belt();
    riders.addBody('female', female);
    const pool = riders.bodiesOf('female');
    riders.addBody('female', male);

    expect(riders.bodiesOf('female')).toEqual(pool);
    riders.dispose();
  });

  describe('a frame that draws her asks for her model, through the product’s own loaders', () => {
    /**
     * The product's own path and none of this file's stand-ins for it:
     * `RealisticRiderBelt.place` — the call a view's `#stage` makes on every
     * frame — → `riderBodyOfWorld` with the PRODUCT's loaders → three's
     * `fetch` of the committed file → `addBody`. PR #2845's review: with the
     * ask returning on its first line every case above stayed green, because
     * they call `riderBodyOfWorld` and `addBody` themselves.
     *
     * A belt is a ride — a view builds one and disposes it — and `world` is
     * what outlives it. No world is loaded: the belt asks for nothing else of
     * one, and a world load is this file's dear step (#1688).
     */
    it('asks once a ride, draws her in the default body until it lands and in her own after, asks again on the next ride after a failed load, and hands nothing to a ride that has ended', async () => {
      const { renderer, male } = await models();
      // The product's URL for a realistic file is under the build's base,
      // which is this file's served origin from here on.
      vi.stubEnv('BASE_URL', `${ORIGIN}/`);
      undo.push(() => vi.unstubAllEnvs());
      // What the device is asked for her model, and how it answers.
      let answer: 'refused' | 'held' | 'served' = 'refused';
      let asks = 0;
      let release: () => void = () => undefined;
      const servedFetch = globalThis.fetch;
      globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url !== `${ORIGIN}/realistic/${REALISTIC_RIDER_FEMALE}`) {
          return servedFetch(input, init);
        }
        asks += 1;
        if (answer === 'refused') throw new TypeError('offline');
        if (answer === 'held') {
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
        return servedFetch(input, init);
      };
      undo.push(() => {
        globalThis.fetch = servedFetch;
        // A case that fails while an answer is held must not leave three's
        // own loader waiting on it under the cases after this one.
        release();
      });

      const world = { otherBodies: new Map<string, unknown>() };
      const maps = (names: readonly string[]): Record<string, unknown> =>
        Object.fromEntries(names.map((name) => [name, { isTexture: true, name }]));
      const bicycle = await committedBicycle(renderer);
      const ride = (): Belt =>
        new renderer.RealisticRiderBelt(
          male,
          bicycle,
          maps(REALISTIC_RIDER_MAP_NAMES) as never,
          world as never,
        );
      /** Lets a load that has been answered run to its end: a refusal is promises only. */
      const settled = async (): Promise<void> => {
        for (let turn = 0; turn < 5; turn += 1) {
          await new Promise((resolve) => setTimeout(resolve));
        }
      };
      const her = [marker('rider', 0, 'female')];

      // The first ride, offline. Nothing that is not a female rider DRAWN asks:
      // a field of the default body, a marker that is no rider, a rider past
      // the last slot, and a belt that is not shown.
      const first = ride();
      try {
        first.place([marker('rider', 0), marker('bot', 10, 'male'), marker('ghost', 20)]);
        first.place([marker('rider', 0), marker('no such rider', 10, 'female')]);
        first.place([
          // The rider, the pacer, the ghost and #783's nearest remote riders: every slot.
          ...Array.from({ length: 3 + REALISTIC_REMOTE_RIDERS }, (_, at) => marker('bot', at * 10)),
          marker('bot', 1_000, 'female'),
        ]);
        first.setShown(false);
        first.place(her);
        first.setShown(true);
        await settled();
        expect(asks).toBe(0);
        // Her first frame asks, and no later frame of this ride asks again.
        first.place(her);
        await settled();
        expect(asks).toBe(1);
        first.place(her);
        first.place(her);
        await settled();
        expect(asks).toBe(1);
        // A rider in the default body, and never no rider.
        expect(first.hasBody('female')).toBe(false);
        expect(shown(first, 'male', 0)).toBe(true);
      } finally {
        first.dispose();
      }

      // The second ride asks again: the fallback is per ride, not per visit.
      // It ends while her model is still on its way.
      answer = 'held';
      const second = ride();
      try {
        second.place(her);
        await settled();
        expect(asks).toBe(2);
        // In the world it was built on, where the next ride will find it.
        expect(world.otherBodies.has('female')).toBe(true);
      } finally {
        second.dispose();
      }

      // The third ride joins the load the second started, and is drawn the
      // default body until it lands.
      const third = ride();
      try {
        third.place(her);
        await settled();
        expect(asks).toBe(2);
        expect(third.hasBody('female')).toBe(false);
        expect(shown(third, 'male', 0)).toBe(true);

        answer = 'served';
        release();
        await vi.waitFor(() => {
          expect(third.hasBody('female')).toBe(true);
        });
        // The ride that ended asked first, so it was answered first — with nothing.
        expect(second.hasBody('female')).toBe(false);
        // And from her next frame she is drawn in her own body and helmet.
        third.place(her);
        expect(asks).toBe(2);
        expect(shown(third, 'female', 0)).toBe(true);
        expect(shown(third, 'male', 0)).toBe(false);
        expect(instanceDrawn(third.helmetsOf('female'), 0)).toBe(true);
        expect(instanceDrawn(third.helmetsOf('male'), 0)).toBe(false);
      } finally {
        third.dispose();
      }

      // And every later ride of the visit is handed the model the world holds.
      const fourth = ride();
      try {
        fourth.place(her);
        await vi.waitFor(() => {
          expect(fourth.hasBody('female')).toBe(true);
        });
        expect(asks).toBe(2);
      } finally {
        fourth.dispose();
      }
    });
  });
});

describe('another rider body is fetched when a ride first draws it, and once — #2839', () => {
  it('asks for the body’s own file, joins every later ask, and releases the loaders', async () => {
    vi.resetModules();
    const renderer = await import('./three-renderer');
    const asked: string[] = [];
    let disposed = 0;
    const scene = { name: 'the model' };
    const loaders = {
      model: (url: string) => {
        asked.push(url);
        return Promise.resolve(scene as never);
      },
      texture: () => Promise.reject(new Error('no texture is asked for')),
      sky: () => Promise.reject(new Error('no sky is asked for')),
      dispose: () => {
        disposed += 1;
      },
    };
    const world = { otherBodies: new Map() };

    const first = renderer.riderBodyOfWorld(world, 'female', loaders);
    const second = renderer.riderBodyOfWorld(world, 'female', loaders);

    expect(second).toBe(first);
    expect(await first).toBe(scene);
    expect(asked).toHaveLength(1);
    expect(asked[0]?.endsWith(`/${REALISTIC_RIDER_FEMALE}`)).toBe(true);
    expect(disposed).toBe(1);
  });

  it('forgets a load that failed, so the next ask in the same world asks the device again', async () => {
    vi.resetModules();
    const renderer = await import('./three-renderer');
    let asks = 0;
    const loaders = {
      model: () => {
        asks += 1;
        return Promise.reject(new Error('offline'));
      },
      texture: () => Promise.reject(new Error('unused')),
      sky: () => Promise.reject(new Error('unused')),
    };
    const world = { otherBodies: new Map() };

    const failed = renderer.riderBodyOfWorld(world, 'female', loaders);
    // Joined while it is in flight, failed or not: one ask.
    expect(renderer.riderBodyOfWorld(world, 'female', loaders)).toBe(failed);
    await expect(failed).rejects.toThrow('offline');
    expect(asks).toBe(1);
    expect(world.otherBodies.size).toBe(0);

    // PR #2845's review: kept, the failure drew her as the default rider on
    // every later ride of the visit. The next ask is a new load.
    await expect(renderer.riderBodyOfWorld(world, 'female', loaders)).rejects.toThrow('offline');
    expect(asks).toBe(2);
  });

  it('answers a loader that throws with a failed load, since the ask is made while a frame is placed', async () => {
    vi.resetModules();
    const renderer = await import('./three-renderer');
    const loaders = {
      model: () => {
        throw new Error('no loader could be built');
      },
      texture: () => Promise.reject(new Error('unused')),
      sky: () => Promise.reject(new Error('unused')),
    };
    const world = { otherBodies: new Map() };

    let load: Promise<unknown> | undefined;
    expect(() => {
      load = renderer.riderBodyOfWorld(world, 'female', loaders);
    }).not.toThrow();
    await expect(load).rejects.toThrow('no loader could be built');
    expect(world.otherBodies.size).toBe(0);
  });
});

/* ============================================================================
 * The dressed rider — #623
 * ========================================================================== */

/** A committed rider map decoded to RGBA8, top row first, through the real loader. */
async function decodedRiderMap(
  renderer: Renderer,
  map: keyof typeof REALISTIC_RIDER_MAPS,
): Promise<{ readonly size: number; readonly texels: Uint8Array }> {
  const inner = renderer.compressedRealisticLoaders(device([]), `${ORIGIN}/basis/`);
  try {
    const texture = await inner.texture(`${ORIGIN}/realistic/${REALISTIC_RIDER_MAPS[map]}`);
    const level = (texture as unknown as { mipmaps: { data: Uint8Array; width: number }[] })
      .mipmaps[0];
    if (level === undefined) throw new Error(`${map} has no level 0`);
    return { size: level.width, texels: level.data };
  } finally {
    inner.dispose?.();
  }
}

/**
 * How far the normals in a 7 × 7 window turn from their own mean, in degrees
 * — the relief a crease draws, with the body's own curvature (which the mean
 * absorbs) left out.
 */
function reliefAround(
  map: { readonly size: number; readonly texels: Uint8Array },
  column: number,
  row: number,
): number {
  const normals: [number, number, number][] = [];
  for (let dy = -3; dy <= 3; dy += 1) {
    for (let dx = -3; dx <= 3; dx += 1) {
      const at = ((row + dy) * map.size + column + dx) * 4;
      const n: [number, number, number] = [0, 1, 2].map(
        (channel) => ((map.texels[at + channel] ?? 0) / 255) * 2 - 1,
      ) as [number, number, number];
      const length = Math.hypot(...n);
      normals.push([n[0] / length, n[1] / length, n[2] / length]);
    }
  }
  const mean = [0, 1, 2].map((c) => normals.reduce((sum, n) => sum + n[c]!, 0));
  const meanLength = Math.hypot(...mean);
  const degrees = normals.map((n) => {
    const cosine = (n[0] * mean[0]! + n[1] * mean[1]! + n[2] * mean[2]!) / meanLength;
    return (Math.acos(Math.min(1, Math.max(-1, cosine))) * 180) / Math.PI;
  });
  return degrees.reduce((sum, value) => sum + value, 0) / degrees.length;
}

/**
 * Where the crease and the flat panel are in the committed normal map, as
 * `process_rider.py` reports them (`creaseTexel`, `flatTexel`): the back of
 * the left knee, and the outside of the left thigh half-way down the shorts.
 * Column, then row from the TOP. They move only when the mesh's texture
 * coordinates do, and the run prints them.
 */
const CREASE_TEXEL = [608, 722] as const;
const FLAT_TEXEL = [545, 616] as const;
/**
 * The least the folds must turn the normals at the crease, in degrees — and
 * the most anything may at the flat panel. Measured on 2026-09-28: the crease
 * at about 7.0° and the flat panel under 0.5°.
 */
const CREASE_RELIEF_FLOOR_DEGREES = 3;

describe('the dressed rider — #623', () => {
  it('draws folds at a crease of the riding pose, and none on a flat panel — the baked normal map', async () => {
    const renderer = await loadedOn([]);
    const normal = await decodedRiderMap(renderer, 'normal');
    expect(normal.size).toBe(1024);
    const crease = reliefAround(normal, CREASE_TEXEL[0], CREASE_TEXEL[1]);
    const flat = reliefAround(normal, FLAT_TEXEL[0], FLAT_TEXEL[1]);
    // THE CONTROL: a flat normal map, every texel facing straight out, under
    // the same measure.
    const flatMap = {
      size: 1024,
      texels: new Uint8Array(1024 * 1024 * 4).map((_, at) => [128, 128, 255, 255][at % 4]!),
    };
    const control = reliefAround(flatMap, CREASE_TEXEL[0], CREASE_TEXEL[1]);
    console.log(
      `#623: relief at the back of the knee ${crease.toFixed(2)}°, on the thigh ${flat.toFixed(2)}°, ` +
        `a flat map ${control.toFixed(2)}°, against a floor of ${String(CREASE_RELIEF_FLOOR_DEGREES)}°`,
    );
    expect(crease).toBeGreaterThan(CREASE_RELIEF_FLOOR_DEGREES);
    expect(flat).toBeLessThan(CREASE_RELIEF_FLOOR_DEGREES);
    expect(control).toBeLessThan(CREASE_RELIEF_FLOOR_DEGREES);
  }, 120_000);

  it('states the kit’s own mean colour, which the browser gate’s control draws, as the maps carry it', async () => {
    const renderer = await loadedOn([]);
    const colour = await decodedRiderMap(renderer, 'colour');
    const orm = await decodedRiderMap(renderer, 'orm');
    const linear = (byte: number): number => {
      const c = byte / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const unmasked = [0, 0, 0];
    let shade = 0;
    const texels = colour.size * colour.size;
    for (let at = 0; at < texels; at += 1) {
      for (const channel of [0, 1, 2]) {
        unmasked[channel]! += linear(colour.texels[at * 4 + channel] ?? 0);
      }
      // The main colour's share is data, linear, never sRGB.
      shade += (orm.texels[at * 4 + 2] ?? 0) / 255;
    }
    // ETC1S and UASTC are lossy, so within a hundredth.
    unmasked.forEach((sum, channel) =>
      expect(sum / texels).toBeCloseTo(REALISTIC_RIDER_KIT_MEAN.unmasked[channel]!, 2),
    );
    expect(shade / texels).toBeCloseTo(REALISTIC_RIDER_KIT_MEAN.shade, 2);
    // Non-vacuity: the kit is a real share of the map, and so is what is not.
    expect(REALISTIC_RIDER_KIT_MEAN.shade).toBeGreaterThan(0.05);
  }, 120_000);

  it('dresses three riders in constructed materials, the kit on each body and the helmet one instanced mesh — D-11', async () => {
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const bodies = riders.bodies;
    // #783: the rider, the pacer, the ghost, and a room's nearest remote riders.
    expect(bodies).toHaveLength(3 + REALISTIC_REMOTE_RIDERS);
    let meshes = 0;
    riders.group.traverse((node) => {
      const mesh = node as unknown as { isMesh?: boolean; material?: unknown; name: string };
      if (mesh.isMesh !== true) return;
      meshes += 1;
      expect(renderer.isConstructedMaterial(mesh.material as never), mesh.name).toBe(true);
      // #5037: the bicycle's gloss paint alone has a clear coat over it.
      const paint = [riders.group.children[0], riders.group.children[2]] as unknown[];
      expect((mesh.material as { type: string }).type, mesh.name).toBe(
        paint.includes(node) ? 'MeshPhysicalMaterial' : 'MeshStandardMaterial',
      );
      // The file's own helmet is not drawn a second time beside the instanced one.
      expect(mesh.name === 'helmet' && node !== (riders.helmets as unknown), mesh.name).toBe(false);
    });
    // Three bodies, a paint and a parts mesh for each of the bicycle's two levels, and the
    // helmets: eight meshes, as before —
    // and #783's two remote bodies, each hidden (so not drawn) on a frame with no room.
    expect(meshes).toBe(8 + REALISTIC_REMOTE_RIDERS);
    for (const body of bodies) {
      const material = body.material as unknown as Record<string, unknown>;
      expect(material['map']).toBeTruthy();
      expect(material['normalMap']).toBeTruthy();
      // One map that is both the occlusion and the roughness, in three's own order.
      expect(material['aoMap']).toBe(material['roughnessMap']);
      expect(material['roughness']).toBe(1);
      expect(material['vertexColors']).toBe(false);
    }
    // Each body has its own kit colour (#623 keeping #368), the rider's the
    // teal house kit until a frame says otherwise.
    expect(new Set(riders.kitColours).size).toBe(riders.bodies.length);
    for (const kit of riders.kitColours) expect(kit.getHexString()).toBe('0b5c55');
    // The helmet and glasses are coloured per vertex, and tinted per instance.
    const helmet = riders.helmets;
    expect(helmet.geometry.getAttribute('color')).toBeDefined();
    expect((helmet.material as unknown as { vertexColors: boolean }).vertexColors).toBe(true);
    // #3214: but for the face — the lenses and the eyes — which the shader
    // draws as the file paints it, untinted (`oylKit` 4), where the shell and
    // the straps, every grey, keep the tint (0).
    const colour = helmet.geometry.getAttribute('color');
    const role = helmet.geometry.getAttribute('oylKit');
    expect(role.count).toBe(colour.count);
    const hueOf = (at: number): number => {
      const channels = [colour.getX(at), colour.getY(at), colour.getZ(at)];
      return Math.max(...channels) - Math.min(...channels);
    };
    const roles = { bare: 0, tinted: 0, shell: 0 };
    for (let at = 0; at < role.count; at += 1) {
      const bare = role.getX(at) === 4;
      expect([0, 4]).toContain(role.getX(at));
      if (bare) roles.bare += 1;
      else roles.tinted += 1;
      // A grey is tinted and a hue is not: the lens leads with its blue by 0.04.
      expect(bare, String(at)).toBe(hueOf(at) > 0.015);
      // The pale shell, the helmet itself, is never bare.
      if (colour.getX(at) > 0.6 && hueOf(at) < 0.01) {
        roles.shell += 1;
        expect(bare).toBe(false);
      }
    }
    console.log(`#3214: the helmet mesh is ${JSON.stringify(roles)} vertices`);
    // #4644: the shell's facets are drawn as one curve: where the file has two
    // or more normals at one point of it, most now have the one.
    const place = helmet.geometry.getAttribute('position');
    const facing = helmet.geometry.getAttribute('normal');
    const points = new Map<string, Set<string>>();
    const at3 = (from: typeof place, index: number, digits: number): string =>
      [from.getX(index), from.getY(index), from.getZ(index)]
        .map((each) => each.toFixed(digits))
        .join();
    let shared = 0;
    for (let index = 0; index < place.count; index += 1) {
      const key = at3(place, index, 4);
      const normals = points.get(key) ?? new Set<string>();
      if (normals.size > 0) shared += 1;
      normals.add(at3(facing, index, 2));
      points.set(key, normals);
    }
    const creased = [...points.values()].filter((each) => each.size > 2).length;
    expect(shared).toBeGreaterThan(100);
    expect(creased / points.size).toBeLessThan(0.2);
    expect(roles.bare).toBeGreaterThan(20);
    expect(roles.shell).toBeGreaterThan(100);
    // And its material reads the mark, which a helmet that lost it would not.
    const material = helmet.material as unknown as {
      customProgramCacheKey(): string;
      onBeforeCompile(shader: unknown, renderer: unknown): void;
    };
    expect(material.customProgramCacheKey()).toContain('oyl-bare');
    // ⚠️ The file's colour is a vec4, so three declares `color` a vec4 and a
    // splice that hands it on as it is does not compile — the helmet is then
    // not drawn at all, which #3214's first capture showed and the browser
    // gate's "compiles every shader" did not. Hand on its rgb.
    expect(colour.itemSize).toBe(4);
    const shader = {
      vertexShader: [
        '#include <common>',
        '#include <fog_pars_vertex>',
        'void main() {',
        '#include <begin_vertex>',
        '#include <color_vertex>',
        '#include <project_vertex>',
        '#include <fog_vertex>',
        '}',
      ].join('\n'),
      fragmentShader: [
        '#include <common>',
        '#include <fog_pars_fragment>',
        'void main() {',
        '#include <clipping_planes_fragment>',
        '#include <lights_fragment_end>',
        '#include <opaque_fragment>',
        '#include <fog_fragment>',
        '}',
      ].join('\n'),
      uniforms: {},
      defines: {},
    };
    material.onBeforeCompile(shader, undefined);
    expect(shader.vertexShader).toContain(
      'vColor.rgb = oylRiderColour(oylKit, color.rgb, vec3(0.0), vec3(0.0), instanceColor.rgb);',
    );
    expect(shader.vertexShader.split('vec3 oylRiderColour(')).toHaveLength(2);
    // #3214: each body's skin is its own marker's tone, as a share of the
    // maps' — 1 for the first tone, which the maps are drawn in.
    const at = { x: 0, y: 0, z: 0, headingX: 0, headingZ: 1, lean: 0, bodyLean: 0, crankAngle: 0 };
    riders.place([
      { ...at, kind: 'rider' },
      { ...at, kind: 'bot', skin: 4 },
      { ...at, kind: 'ghost', skin: 2 },
    ] as never);
    const [own, bot, ghost] = riders.skinShares;
    for (const channel of [own?.r, own?.g, own?.b]) expect(channel).toBeCloseTo(1, 9);
    const shareOf = (hex: number): number[] => {
      const linear = (byte: number): number => {
        const c = byte / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      const first = RIDER_SKIN_TONES[0] as number;
      return [16, 8, 0].map(
        (shift) => linear((hex >> shift) & 0xff) / linear((first >> shift) & 0xff),
      );
    };
    for (const [drawn, tone] of [
      [bot, 4],
      [ghost, 2],
    ] as const) {
      const wanted = shareOf(RIDER_SKIN_TONES[tone] as number);
      [drawn?.r, drawn?.g, drawn?.b].forEach((channel, at) =>
        expect(channel).toBeCloseTo(wanted[at] ?? Number.NaN, 5),
      );
      // Darker than the maps' own skin in every channel, never brighter.
      for (const each of wanted) expect(each).toBeLessThan(1);
    }
  }, 120_000);

  it('holds the body, the helmet and the glasses together inside the rider’s 9 000 triangles', async () => {
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const trianglesOf = (geometry: {
      index: { count: number } | null;
      getAttribute: (name: 'position') => { count: number };
    }): number => (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;
    const body = trianglesOf(riders.bodies[0]!.geometry);
    const helmet = trianglesOf(riders.helmets.geometry);
    console.log(`#623: the rider is ${String(body)} body and ${String(helmet)} helmet and glasses`);
    // A modelled helmet with vents and straps, and two lenses: more than a cap.
    expect(helmet).toBeGreaterThan(200);
    expect(body + helmet).toBeLessThanOrEqual(9_000);
    // The frame's worst case counted 8 998 a rider before #623: no rise.
    expect(body + helmet).toBeLessThanOrEqual(8_998);
  }, 120_000);

  it('still tells the three riders apart by their tints on the jersey, #368’s measure — and not with the tints taken away', async () => {
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const at = { x: 0, y: 0, z: 0, headingX: 0, headingZ: 1, lean: 0, bodyLean: 0, crankAngle: 0 };
    riders.place([
      { ...at, kind: 'rider' },
      { ...at, kind: 'bot' },
      { ...at, kind: 'ghost' },
    ] as never);
    // The jersey's albedo on each: its tint times the kit ITS KIND wears, as
    // the shader multiplies them, in sRGB bytes.
    // (`getHex` answers in sRGB; the product is taken in linear, as the
    // shader takes it.)
    type Colour = (typeof riders.kitColours)[number];
    const colourOf = (body: (typeof riders.bodies)[number]): Colour =>
      (body.material as unknown as { color: Colour }).color;
    const jersey = riders.bodies.map((body, slot) => {
      const hex = colourOf(body)
        .clone()
        .multiply(riders.kitColours[slot] as Colour)
        .getHex();
      return [(hex >> 16) & 0xff, (hex >> 8) & 0xff, hex & 0xff];
    });
    const apart = (a: readonly number[], b: readonly number[]): number =>
      Math.max(...[0, 1, 2].map((c) => Math.abs((a[c] ?? 0) - (b[c] ?? 0))));
    console.log(`#623: the jersey as the rider, the bot and the ghost — ${JSON.stringify(jersey)}`);
    const [rider, bot, ghost] = jersey as [number[], number[], number[]];
    // #368's hues, which a multiplier over the teal lost (#742's review: the
    // bot's jersey was [6,17,1]): the pacer's RED leads its green, and the
    // ghost's BLUE leads its green.
    expect(bot[0]! - bot[1]!).toBeGreaterThan(5);
    expect(ghost[2]! - ghost[1]!).toBeGreaterThan(8);
    expect(apart(rider, bot)).toBeGreaterThan(30);
    expect(apart(rider, ghost)).toBeGreaterThan(30);
    expect(apart(bot, ghost)).toBeGreaterThan(30);
    // THE CONTROL: three riders of one kind, the same tint, are one colour.
    riders.place([
      { ...at, kind: 'rider' },
      { ...at, kind: 'rider' },
      { ...at, kind: 'rider' },
    ] as never);
    const same = riders.bodies.map((body) => colourOf(body).getHex());
    expect(new Set(same).size).toBe(1);
  }, 120_000);

  it('#623 — every palette entry: the rider in it told from the pacer and the ghost, each in its own hue, and a jersey in the bot’s tint not', async () => {
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const at = { x: 0, y: 0, z: 0, headingX: 0, headingZ: 1, lean: 0, bodyLean: 0, crankAngle: 0 };
    type Colour = (typeof riders.kitColours)[number];
    // The jersey as the body's shader multiplies it: the tint (the material's
    // colour) times the kit uniform, both linear. @see riderBodyMaterial
    const jerseys = (kit: RiderKit): ThreeJerseys => {
      riders.setRiderKit(kit);
      riders.place([
        { ...at, kind: 'rider' },
        { ...at, kind: 'bot' },
        { ...at, kind: 'ghost' },
      ] as never);
      const [rider, bot, ghost] = riders.bodies.map((body, slot) => {
        const tint = (body.material as unknown as { color: Colour }).color;
        const uniform = riders.kitColours[slot] as Colour;
        return albedoBytes([uniform.r, uniform.g, uniform.b], [tint.r, tint.g, tint.b]);
      }) as [Bytes, Bytes, Bytes];
      return { rider, bot, ghost, chosen: kit.jersey };
    };
    for (const key of KIT_COLOURS) {
      const drawn = jerseys(KIT_PALETTE[key].kit);
      console.log(`#623 realistic, ${key}: ${toldApartFigures(drawn)}`);
      expect(toldApartFaults(drawn), key).toEqual([]);
      // The uniform IS the entry: the pacer's and the ghost's stay PACER_KIT.
      expect(riders.kitColours[0]?.getHex()).toBe(KIT_PALETTE[key].kit.jersey);
      expect(riders.kitColours[1]?.getHex()).toBe(PACER_KIT.jersey);
      expect(riders.kitColours[2]?.getHex()).toBe(PACER_KIT.jersey);
    }
    // THE CONTROL: a jersey in the bot's own tint.
    const control = jerseys({ jersey: 0xc2410c, limb: 0x8a2e08 });
    console.log(`#623 realistic, the control: ${toldApartFigures(control)}`);
    expect(toldApartFaults(control).some((fault) => fault.includes('of hue from the bot'))).toBe(
      true,
    );
  }, 120_000);
});

/**
 * The realistic rider moves like a rider — #625, on the real MakeHuman body
 * posed by the real belt. Read in world space off each bone's `matrixWorld`,
 * because this file names no `three` type (`three-seam.test.ts`).
 */
describe('the realistic rider moves like a rider — #625', () => {
  type Riders = NonNullable<ReturnType<Renderer['realisticRidersOfLoadedWorld']>>;
  interface Posed {
    readonly name: string;
    readonly world: readonly number[];
    readonly local: readonly number[];
  }
  const HALF_PI = Math.PI / 2;

  /** Every bone of the rider's body, posed by one frame, copied out. */
  function posed(
    riders: Riders,
    crankAngle: number,
    pedalling: number,
    rideSeconds: number,
  ): ReadonlyMap<string, Posed> {
    riders.place([
      {
        kind: 'rider',
        x: 0,
        y: 0,
        z: 0,
        headingX: 0,
        headingZ: 1,
        lean: 0,
        bodyLean: 0,
        pedalling,
        rideSeconds,
        crankAngle,
      },
    ]);
    const body = riders.bodies[0];
    if (body === undefined) throw new Error('no body');
    const bones = new Map<string, Posed>();
    for (const bone of body.skeleton.bones) {
      bones.set(bone.name, {
        name: bone.name,
        world: [...bone.matrixWorld.elements],
        local: bone.quaternion.toArray(),
      });
    }
    return bones;
  }

  const bone = (pose: ReadonlyMap<string, Posed>, name: string): Posed => {
    const found = pose.get(name);
    if (found === undefined) throw new Error(`no bone ${name}`);
    return found;
  };
  const at = (pose: ReadonlyMap<string, Posed>, name: string): readonly number[] =>
    bone(pose, name).world.slice(12, 15);
  const distance = (a: readonly number[], b: readonly number[]): number =>
    Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0), (a[2] ?? 0) - (b[2] ?? 0));
  /** The largest angle, in degrees, between a bone's world axes in two poses. */
  const turned = (a: Posed, b: Posed): number =>
    Math.max(
      ...[0, 4, 8].map((column) => {
        const u = a.world.slice(column, column + 3);
        const v = b.world.slice(column, column + 3);
        const dot = u.reduce((sum, each, i) => sum + each * (v[i] ?? 0), 0);
        const cosine = dot / (Math.hypot(...u) * Math.hypot(...v));
        return (Math.acos(Math.min(1, Math.max(-1, cosine))) * 180) / Math.PI;
      }),
    );
  const shoulders = (pose: ReadonlyMap<string, Posed>): number =>
    ((at(pose, 'upperarm01L')[0] ?? 0) + (at(pose, 'upperarm01R')[0] ?? 0)) / 2;

  it('rocks the shoulders from side to side half a stroke apart, and not at all with no cadence', async () => {
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    // The bicycle faces +Z, so across it is world X.
    const rocked =
      shoulders(posed(riders, HALF_PI, 1, 0)) - shoulders(posed(riders, 3 * HALF_PI, 1, 0));
    // #4644: a second later, by when the stroke's motion has eased out.
    const still =
      shoulders(posed(riders, HALF_PI, 0, 1)) - shoulders(posed(riders, 3 * HALF_PI, 0, 1));
    console.log(
      `#625: the shoulders half a stroke apart — ${(Math.abs(rocked) * 100).toFixed(2)} cm ` +
        `pedalling, ${(Math.abs(still) * 100).toFixed(3)} cm with no cadence`,
    );
    // #2153: 6 cm, between the 8.9 cm `bicycle.ts`'s 6° rock puts there on
    // the hoods' 58° back and the 4.5 cm a rock put back to 3° would, so that
    // undoing the owner's 6° goes red. 2.5 cm until then, which a 3° rock
    // passed. `game.browser.spec.ts` holds the same floor on a live context.
    expect(Math.abs(rocked)).toBeGreaterThan(0.06);
    // Toward the downstroke: +X's pedal is going down at a quarter turn.
    expect(rocked).toBeGreaterThan(0);
    expect(Math.abs(still)).toBeLessThan(1e-9);
  }, 120_000);

  it('holds the pelvis, the back, the head and the ankles exactly as before with no cadence', async () => {
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    // At a breath's zero, so nothing but the stroke could move them.
    const a = posed(riders, HALF_PI, 0, 0);
    const b = posed(riders, 3 * HALF_PI, 0, 0);
    for (const name of ['root', 'pelvisL', 'pelvisR', 'spine05', 'neck01', 'head']) {
      expect(turned(bone(a, name), bone(b, name)), name).toBeLessThan(1e-4);
    }
    // No ankling: each foot lies as it does at every crank angle — on the
    // bicycle, not against its shin, since the modeller's pass of 2026-11-18
    // (the shin slopes one way at the front of the stroke and another at the
    // back; the foot on the pedal does not follow it).
    for (const name of ['footL', 'footR']) {
      expect(turned(bone(a, name), bone(b, name)), name).toBeLessThan(1e-4);
    }
    // …where pedalling turns every one of them.
    // #4644: a breath later, by when the stroke's motion has eased in.
    const c = posed(riders, HALF_PI, 1, BREATH_SECONDS);
    const d = posed(riders, 3 * HALF_PI, 1, BREATH_SECONDS);
    for (const name of ['pelvisL', 'pelvisR', 'spine05']) {
      expect(turned(bone(c, name), bone(d, name)), name).toBeGreaterThan(2);
    }
    // The pelvis's two halves turn about their own heads, which is one rigid
    // roll only because the two heads are one point: the body's middle.
    expect(distance(at(c, 'pelvisL'), at(c, 'pelvisR'))).toBeLessThan(0.01);
    for (const name of ['footL', 'footR']) {
      expect(turned(bone(c, name), bone(d, name)), name).toBeGreaterThan(2);
    }
  }, 120_000);

  it('keeps the hands on the bar, the feet on the pedals and the head level while the body rocks and breathes', async () => {
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    let furthestHand = 0;
    let furthestFoot = 0;
    let headTurn = 0;
    let backTurn = 0;
    // The two peaks of the rock, at the two peaks of a breath.
    for (const crank of [HALF_PI, 3 * HALF_PI]) {
      for (const breath of [0.5, 1.5]) {
        const still = posed(riders, crank, 0, 0);
        const moving = posed(riders, crank, 1, breath);
        // ⚠️ The drawn hand, not the wrist bone, since the owner's ruling of
        // 2026-11-04: the wrist is behind the hand on the forearm's line, so it
        // moves with the elbow while the hand stays on the grip.
        const stillHands = (['wristL', 'wristR'] as const).map((name) => {
          posed(riders, crank, 0, 0);
          return handOf(riders, name);
        });
        posed(riders, crank, 1, breath);
        for (const [index, name] of (['wristL', 'wristR'] as const).entries()) {
          furthestHand = Math.max(
            furthestHand,
            distance(stillHands[index] ?? [], handOf(riders, name)),
          );
        }
        // ⚠️ The ball of the drawn foot, not the ankle bone, since the
        // modeller's pass of 2026-11-18: the ball is on the pedal, so the
        // ankle above it moves with the ankling while the ball stays.
        posed(riders, crank, 0, 0);
        const stillFeet = riders.footBalls;
        posed(riders, crank, 1, breath);
        for (const [index, ball] of riders.footBalls.entries()) {
          furthestFoot = Math.max(furthestFoot, distance(stillFeet[index] ?? [], ball));
        }
        headTurn = Math.max(headTurn, turned(bone(still, 'head'), bone(moving, 'head')));
        backTurn = Math.max(backTurn, turned(bone(still, 'spine05'), bone(moving, 'spine05')));
      }
    }
    console.log(
      `#625: hands ${(furthestHand * 1000).toFixed(2)} mm, feet ${(furthestFoot * 1000).toFixed(2)} mm ` +
        `off where they were; the head turned ${headTurn.toFixed(3)}° while the back turned ${backTurn.toFixed(2)}°`,
    );
    expect(furthestHand).toBeLessThan(0.002);
    expect(furthestFoot).toBeLessThan(0.002);
    // The bound: the head within half a degree of level while the back moves
    // by the rock and the breath together.
    expect(headTurn).toBeLessThan(0.5);
    expect(backTurn).toBeGreaterThan(2);
  }, 120_000);

  describe('the feet on the pedals — the modeller’s pass of 2026-11-18', () => {
    /**
     * The world loaded once, in a hook, as the crash clip's cases below have it
     * (owner ruling #1688: no per-case timeout — a slow case is made cheaper).
     * The load is nearly all of what a case of this file costs; what is left
     * to the case is thirty-two poses of one rider.
     */
    let renderer: Renderer;
    beforeAll(async () => {
      const undoing = served();
      try {
        renderer = await loadedOn(TABLET);
      } finally {
        for (const each of undoing.reverse()) each();
      }
    });

    it('puts the ball of each foot on its pedal all round the stroke, the shoe on top of it — the modeller’s pass of 2026-11-18', () => {
      const riders = renderer.realisticRidersOfLoadedWorld();
      if (riders === undefined) throw new Error('no world');
      const joints = emptyRiderJoints();
      let furthest = 0;
      let lowestAnkle = Number.POSITIVE_INFINITY;
      let leastAhead = Number.POSITIVE_INFINITY;
      for (let step = 0; step < 16; step += 1) {
        const crank = (step * Math.PI) / 8;
        // Still, and pedalling hard with the ankles working (#625).
        for (const pedalling of [0, 1]) {
          const pose = posed(riders, crank, pedalling, 0);
          riderJoints(crank, joints, 0);
          for (const [index, ball] of riders.footBalls.entries()) {
            const pedal = joints.foot[index as 0 | 1];
            // The pedal in the bicycle's frame, the ball in the world's: the
            // rider is at the origin facing +Z, and a still bicycle is upright.
            if (pedalling === 0) {
              const across = index === 0 ? AERO_PEDAL_ACROSS_METRES : -AERO_PEDAL_ACROSS_METRES;
              furthest = Math.max(furthest, distance(ball, [across, pedal.y, pedal.z]));
            }
            const ankle = at(pose, index === 0 ? 'footL' : 'footR');
            lowestAnkle = Math.min(lowestAnkle, (ankle[1] ?? 0) - ball[1]);
            leastAhead = Math.min(leastAhead, ball[2] - (ankle[2] ?? 0));
          }
        }
      }
      console.log(
        `modeller's pass: the ball of the foot at most ${(furthest * 1000).toFixed(2)} mm off its pedal; ` +
          `the ankle at least ${(lowestAnkle * 100).toFixed(1)} cm over the ball and ` +
          `${(leastAhead * 100).toFixed(1)} cm behind it`,
      );
      // On the pedal: the second solve leaves it within a few millimetres.
      expect(furthest).toBeLessThan(0.004);
      // And the shoe is ON the pedal, never hung under it: the ankle is over
      // the ball and behind it at every crank angle.
      expect(lowestAnkle).toBeGreaterThan(0.03);
      expect(leastAhead).toBeGreaterThan(0.03);
    });
  });

  it('is posed from the ride’s clock, never the wall’s — the same ride time at two wall times is the same body', async () => {
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    vi.useFakeTimers({ toFake: ['Date', 'performance'] });
    try {
      vi.setSystemTime(new Date('2026-09-29T10:00:00Z'));
      const first = posed(riders, 1.1, 1, 12.5);
      vi.setSystemTime(new Date('2026-09-29T10:00:07.321Z'));
      vi.advanceTimersByTime(7_321);
      const second = posed(riders, 1.1, 1, 12.5);
      for (const [name, each] of first) {
        expect(bone(second, name).world, name).toEqual(each.world);
      }
      // Non-vacuity: the RIDE's clock is read — half a breath on, the back moves.
      const later = posed(riders, 1.1, 1, 12.5 + 1);
      expect(turned(bone(first, 'spine05'), bone(later, 'spine05'))).toBeGreaterThan(0.5);
    } finally {
      vi.useRealTimers();
    }
  }, 120_000);

  /**
   * #1999: the body posed after three seconds of riding with `riding` — past
   * the dwell and the transition, so it is in the position those inputs ask
   * for — at a crank angle, on a ride clock that only ever goes forward here.
   */
  let rideClock = 1_000;
  function ridden(
    riders: Riders,
    riding: RidingInputs | undefined,
    crankAngle: number,
    pedalling = 1,
  ): ReadonlyMap<string, Posed> {
    const marker = {
      kind: 'rider' as const,
      x: 0,
      y: 0,
      z: 0,
      headingX: 0,
      headingZ: 1,
      lean: 0,
      bodyLean: 0,
      pedalling,
      crankAngle,
      riding,
    };
    for (let frame = 0; frame < 90; frame += 1) {
      rideClock += 1 / 30;
      riders.place([{ ...marker, rideSeconds: rideClock }]);
    }
    // At a whole breath, so the breath moves nothing between two poses.
    rideClock = Math.ceil(rideClock / 2) * 2;
    riders.place([{ ...marker, rideSeconds: rideClock }]);
    const body = riders.bodies[0];
    if (body === undefined) throw new Error('no body');
    const bones = new Map<string, Posed>();
    for (const each of body.skeleton.bones) {
      bones.set(each.name, {
        name: each.name,
        world: [...each.matrixWorld.elements],
        local: each.quaternion.toArray(),
      });
    }
    return bones;
  }
  const ORDINARY: RidingInputs = { cadence: 85, power: 200, grade: 0, speed: 9 };
  const CLIMBING: RidingInputs = { cadence: 60, power: 380, grade: 9, speed: 4 };
  const FAST: RidingInputs = { cadence: 95, power: 250, grade: 0, speed: 14 };
  const EASY: RidingInputs = { cadence: 80, power: 60, grade: 0, speed: 7 };
  const hips = (pose: ReadonlyMap<string, Posed>): readonly number[] => {
    const left = at(pose, 'upperleg01L');
    const right = at(pose, 'upperleg01R');
    return [0, 1, 2].map((axis) => ((left[axis] ?? 0) + (right[axis] ?? 0)) / 2);
  };
  const wristY = (pose: ReadonlyMap<string, Posed>): number =>
    ((at(pose, 'wristL')[1] ?? 0) + (at(pose, 'wristR')[1] ?? 0)) / 2;

  it('#1999 — stands out of the saddle on a climb, hips forward, feet still on the pedals all round the stroke', async () => {
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    let furthestFoot = 0;
    let forward = Number.POSITIVE_INFINITY;
    for (const crank of [0, HALF_PI, Math.PI, 3 * HALF_PI]) {
      const seated = ridden(riders, ORDINARY, crank, 0);
      // The ball of each foot, which is what is on the pedal — the modeller's
      // pass of 2026-11-18; the ankle above it is wherever the leg puts it.
      const seatedFeet = riders.footBalls;
      const standing = ridden(riders, CLIMBING, crank, 0);
      // The bicycle faces +Z: forward of the saddle is +Z.
      forward = Math.min(forward, (hips(standing)[2] ?? 0) - (hips(seated)[2] ?? 0));
      for (const [index, ball] of riders.footBalls.entries()) {
        furthestFoot = Math.max(furthestFoot, distance(seatedFeet[index] ?? [], ball));
      }
    }
    console.log(
      `#1999: standing, the hips ${(forward * 100).toFixed(1)} cm forward; the feet ` +
        `${(furthestFoot * 1000).toFixed(2)} mm off where they are seated`,
    );
    expect(forward).toBeGreaterThan(0.1);
    // The feet are on the same pedals: the legs reach them from the new hips.
    expect(furthestFoot).toBeLessThan(0.005);
  }, 120_000);

  it('#1999 — puts the hands in the drops when fast and on the tops when easy', async () => {
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const hoods = wristY(ridden(riders, ORDINARY, 0, 0));
    const drops = wristY(ridden(riders, FAST, 0, 0));
    const tops = wristY(ridden(riders, EASY, 0, 0));
    console.log(
      `#1999: the wrists ${((hoods - drops) * 100).toFixed(1)} cm lower in the drops and ` +
        `${((tops - hoods) * 100).toFixed(1)} cm higher on the tops than on the hoods`,
    );
    expect(hoods - drops).toBeGreaterThan(0.08);
    expect(tops - hoods).toBeGreaterThan(0.005);
    // Absent inputs are the hoods, as before #1999.
    expect(wristY(ridden(riders, undefined, 0, 0))).toBeCloseTo(hoods, 9);
  }, 120_000);

  it('#1999 — rocks the shoulders further and nods the head at a hard effort, seated on the hoods both times', async () => {
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    // Both on the flat below the drops' speed and above the tops' power: the
    // hoods. ⚠️ The hard effort's cadence is under the aero tuck's (since the
    // owner's ruling of 2026-11-04, a hard effort spun faster is the tuck).
    const easy: RidingInputs = { cadence: 70, power: 140, grade: 0, speed: 8 };
    const hard: RidingInputs = { cadence: 88, power: 375, grade: 0, speed: 11 };
    const rockOf = (riding: RidingInputs): number =>
      shoulders(ridden(riders, riding, HALF_PI)) - shoulders(ridden(riders, riding, 3 * HALF_PI));
    const easyRock = rockOf(easy);
    const hardRock = rockOf(hard);
    // The head: level at an easy effort whatever the rock (#625), nodding at a hard one.
    const nod = turned(
      bone(ridden(riders, hard, HALF_PI), 'head'),
      bone(ridden(riders, easy, HALF_PI), 'head'),
    );
    const between = turned(
      bone(ridden(riders, hard, 0), 'head'),
      bone(ridden(riders, easy, 0), 'head'),
    );
    expect(hardRock).toBeGreaterThan(1.5 * easyRock);
    expect(easyRock).toBeGreaterThan(0);
    expect(nod).toBeGreaterThan(1);
    expect(between).toBeLessThan(0.1);
    // Refs #2148: "seated on the hoods both times" is read off the drawn body,
    // not assumed — the hand on the hood and the hips on the saddle — so a
    // threshold retune that moves either fixture into another position (the
    // hard one into the tuck, as 2026-11-04's did) goes red here.
    const seatedHips = hips(ridden(riders, ORDINARY, 0, 0));
    for (const riding of [easy, hard]) {
      const pose = ridden(riders, riding, 0, 0);
      const hand = inBicycle(riders, handOf(riders, 'wristL'));
      expect(Math.abs((hand[1] ?? 0) - handPosition('hoods').y)).toBeLessThan(0.005);
      expect(Math.abs((hand[2] ?? 0) - handPosition('hoods').z)).toBeLessThan(0.005);
      expect(Math.abs((hips(pose)[2] ?? 0) - (seatedHips[2] ?? 0))).toBeLessThan(0.005);
    }
  }, 120_000);

  it('#1999 — rocks the bicycle side to side under a standing rider, not a seated one, and not with no cadence', async () => {
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const rock = (riding: RidingInputs, pedalling: number): number =>
      turned(
        bone(ridden(riders, riding, HALF_PI, pedalling), 'root'),
        bone(ridden(riders, riding, 3 * HALF_PI, pedalling), 'root'),
      );
    const standing = rock(CLIMBING, 1);
    const seated = rock(ORDINARY, 1);
    const still = rock(CLIMBING, 0);
    console.log(
      `#1999: the bicycle half a stroke apart — ${standing.toFixed(2)}° standing, ` +
        `${seated.toFixed(4)}° seated, ${still.toFixed(4)}° standing with no cadence`,
    );
    expect(standing).toBeGreaterThan(8);
    expect(seated).toBeLessThan(1e-3);
    expect(still).toBeLessThan(1e-3);
    const a = ridden(riders, CLIMBING, HALF_PI);
    const b = ridden(riders, CLIMBING, 3 * HALF_PI);
    // The rider stays over the bicycle as it swings: the head moves across
    // less than half as far as the hips the bicycle carries.
    const head = Math.abs((at(a, 'head')[0] ?? 0) - (at(b, 'head')[0] ?? 0));
    const carried = Math.abs((hips(a)[0] ?? 0) - (hips(b)[0] ?? 0));
    expect(carried).toBeGreaterThan(0.1);
    expect(head).toBeLessThan(0.5 * carried);
  }, 120_000);

  /**
   * #1999, the owner's ruling of 2026-11-03: the back's angle above the
   * horizontal, in degrees, from the hips' middle to the shoulders' middle —
   * what the chase camera sees of the back from behind and above.
   */
  const backAngle = (pose: ReadonlyMap<string, Posed>): number => {
    const from = hips(pose);
    const to = [0, 1, 2].map(
      (axis) => ((at(pose, 'upperarm01L')[axis] ?? 0) + (at(pose, 'upperarm01R')[axis] ?? 0)) / 2,
    );
    // The bicycle faces +Z: along it is Z, up is Y.
    return (
      (Math.atan2((to[1] ?? 0) - (from[1] ?? 0), (to[2] ?? 0) - (from[2] ?? 0)) * 180) / Math.PI
    );
  };
  /**
   * The drawn helmet's middle, in world space: its geometry's bounding-sphere
   * centre through this rider's own instance matrix and the mesh's — the head
   * as the chase camera sees it, so a head turned down is a head lower.
   */
  const helmetY = (riders: Riders): number => {
    const helmets = riders.helmets;
    helmets.geometry.computeBoundingSphere();
    const centre = helmets.geometry.boundingSphere?.center;
    if (centre === undefined) throw new Error('no helmet');
    const m = helmets.instanceMatrix.array;
    const local = [0, 1, 2].map(
      (row) =>
        (m[row] ?? 0) * centre.x +
        (m[4 + row] ?? 0) * centre.y +
        (m[8 + row] ?? 0) * centre.z +
        (m[12 + row] ?? 0),
    );
    helmets.updateMatrixWorld(true);
    const w = helmets.matrixWorld.elements;
    return (
      (w[1] ?? 0) * (local[0] ?? 0) +
      (w[5] ?? 0) * (local[1] ?? 0) +
      (w[9] ?? 0) * (local[2] ?? 0) +
      (w[13] ?? 0)
    );
  };

  it('#1999 — reads from behind: a flatter back and a lower head in the drops, an upright torso on the tops', async () => {
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const measured = (
      riding: RidingInputs,
    ): { back: number; head: number; down: number; crown: number } => {
      const pose = ridden(riders, riding, 0, 0);
      const back = backAngle(pose);
      // How far the head is turned down from the back: the back's angle less
      // the head's own up axis's angle above the horizontal. That up axis is
      // where the crown points, which the helmet covers.
      const up = bone(pose, 'head').world.slice(4, 7);
      const crown = (Math.atan2(up[1] ?? 0, up[2] ?? 0) * 180) / Math.PI;
      return { back, head: helmetY(riders), down: back - crown, crown };
    };
    const tops = measured(EASY);
    const hoods = measured(ORDINARY);
    const drops = measured(FAST);
    const aero = measured(AERO);
    const standing = measured(CLIMBING);
    const line = (
      name: string,
      each: { back: number; head: number; down: number; crown: number },
    ): string =>
      `${name} back ${each.back.toFixed(1)}°, helmet ${each.head.toFixed(3)} m, ` +
      `head ${each.down.toFixed(1)}° down from the back, crown ${each.crown.toFixed(1)}° up`;
    console.log(
      `#1999: ${line('tops', tops)}; ${line('hoods', hoods)}; ${line('drops', drops)}; ` +
        `${line('aero', aero)}; ${line('standing', standing)}`,
    );
    // The minimums the positions are held apart by. ⚠️ Chosen to read from
    // the chase camera, on the owner's ruling; the first figures (back 32°,
    // 44° and 53°) did not.
    expect(hoods.back - drops.back).toBeGreaterThan(18);
    // ⚠️ 10° until PR #2116's third pass raised the hoods' back so the arm
    // reaches the hood; the tops read by their hands beside the stem.
    // #2153 (F5), decided: the bound KEEPS 5°, and the gap is not widened.
    // The tops draw 62.0° against the hoods' 56.2°, 0.8° over the bound, and
    // the owner approved PR #2116's frames at those backs (64° and 58°) on
    // 2026-11-04. What tells the tops from the hoods is the hands beside the
    // stem, which "puts each drawn hand on its grip" holds at 0.06 to 0.12 m
    // across. The 0.8° is a tripwire on purpose: any further lift of the
    // hoods' back, or a lowering of the tops', goes red here and comes back
    // to the owner with frames rather than closing the gap unseen.
    expect(tops.back - hoods.back).toBeGreaterThan(5);
    expect(drops.back).toBeLessThan(25);
    expect(hoods.head - drops.head).toBeGreaterThan(0.2);
    // ⚠️ 8 cm until PR #2116's third pass raised the hoods' back (and with it
    // the hoods' head) so the arm reaches the hood.
    expect(tops.head - hoods.head).toBeGreaterThan(0.04);
    // And the head itself: further up on the tops than on the hoods.
    expect(hoods.down - tops.down).toBeGreaterThan(5);
    // ⚠️ PR #2116's second pass, the owner's ruling of 2026-11-04 ("Fix again
    // first"): in the drops and the tuck the chase camera saw skin over the
    // helmet's rim. The head was turned DOWN from a back near level, its crown
    // pointing up the road and the back of the skull at the camera. Now it is
    // lifted to look up the road, so in every position the crown — which the
    // helmet covers — points at least 40° above the horizontal, back toward
    // the camera behind and above.
    for (const [name, each] of [
      ['tops', tops],
      ['hoods', hoods],
      ['drops', drops],
      ['aero', aero],
      ['standing', standing],
    ] as const) {
      expect(each.crown, name).toBeGreaterThan(40);
    }
    // Half of the lift is the neck's, so the skull's skin is not folded at
    // one joint: tucked, the neck itself is turned from where the hoods
    // leave it (at rest), by half of the tuck's 40°.
    const neck = (riding: RidingInputs): readonly number[] =>
      bone(ridden(riders, riding, 0, 0), 'neck01').local;
    const [a, b] = [neck(ORDINARY), neck(AERO)];
    const dot = Math.abs([0, 1, 2, 3].reduce((sum, k) => sum + (a[k] ?? 0) * (b[k] ?? 0), 0));
    const neckTurn = (2 * Math.acos(Math.min(1, dot)) * 180) / Math.PI;
    expect(neckTurn).toBeGreaterThan(15);
    expect(neckTurn).toBeLessThan(25);
  }, 120_000);

  it('#1999 — reads from behind: the shoulders rock and the elbows swing across', async () => {
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const across = (pose: ReadonlyMap<string, Posed>, name: string): number =>
      at(pose, name)[0] ?? 0;
    const down = ridden(riders, ORDINARY, HALF_PI);
    const up = ridden(riders, ORDINARY, 3 * HALF_PI);
    const rock = shoulders(down) - shoulders(up);
    const elbow = across(down, 'lowerarm01L') - across(up, 'lowerarm01L');
    console.log(
      `#1999: on the hoods, half a stroke apart, the shoulders ${(rock * 100).toFixed(1)} cm ` +
        `and the +X elbow ${(elbow * 100).toFixed(1)} cm across`,
    );
    expect(rock).toBeGreaterThan(0.06);
    // Out (+X) on +X's own downstroke.
    expect(elbow).toBeGreaterThan(0.05);
  }, 120_000);

  /** #1999's fifth position: hard and spinning fast on the flat, below the drops' speed. */
  const AERO: RidingInputs = { cadence: 100, power: 330, grade: 0, speed: 9 };

  /**
   * The middle of one drawn hand — every vertex of the body whose heaviest
   * weight is on that wrist, skinned by three as the GPU skins them — in the
   * bicycle's frame (this rider is placed at the origin facing `+Z`). The
   * hand as the chase camera sees it, not a bone.
   */
  const handOf = (
    riders: Riders,
    wrist: 'wristL' | 'wristR',
    which: 'male' | 'female' = 'male',
  ): readonly number[] => {
    const body = riders.bodiesOf(which)[0];
    if (body === undefined) throw new Error('no body');
    const wristAt = body.skeleton.bones.findIndex((each) => each.name === wrist);
    const carried = body.geometry.getAttribute('skinIndex');
    const weights = body.geometry.getAttribute('skinWeight');
    // A three vector without importing three here (`three-seam.test.ts`).
    const vertex = body.position.clone();
    body.updateMatrixWorld(true);
    const sum = [0, 0, 0];
    let count = 0;
    for (let at = 0; at < carried.count; at += 1) {
      let most = 0;
      let heaviest = -1;
      for (let slot = 0; slot < 4; slot += 1) {
        if (weights.getComponent(at, slot) > most) {
          most = weights.getComponent(at, slot);
          heaviest = carried.getComponent(at, slot);
        }
      }
      if (heaviest !== wristAt) continue;
      body.getVertexPosition(at, vertex).applyMatrix4(body.matrixWorld);
      sum[0] = (sum[0] ?? 0) + vertex.x;
      sum[1] = (sum[1] ?? 0) + vertex.y;
      sum[2] = (sum[2] ?? 0) + vertex.z;
      count += 1;
    }
    expect(count).toBeGreaterThan(100);
    return sum.map((each) => each / count);
  };

  /**
   * A world point in the first rider's bicycle's own frame — through the
   * frame mesh's own instance matrix, a turn and a move, so its inverse is
   * the turn's transpose. A standing rider's bicycle rocks under them.
   */
  const inBicycle = (riders: Riders, point: readonly number[]): readonly number[] => {
    const frame = riders.group.children[0];
    if (frame === undefined || !('instanceMatrix' in frame)) throw new Error('no frame');
    const m = (frame as { instanceMatrix: { array: ArrayLike<number> } }).instanceMatrix.array;
    const d = [0, 1, 2].map((row) => (point[row] ?? 0) - (m[12 + row] ?? 0));
    return [0, 1, 2].map(
      (column) =>
        (m[column * 4] ?? 0) * (d[0] ?? 0) +
        (m[column * 4 + 1] ?? 0) * (d[1] ?? 0) +
        (m[column * 4 + 2] ?? 0) * (d[2] ?? 0),
    );
  };

  it('#1999 — puts each drawn hand on its grip in every position, across the bar as well as along it, all round the stroke', async () => {
    // The owner's ruling of 2026-11-04, "Fix hands on bars first": the frames
    // showed the hands on the hips. The WRIST was on the grip — 4 cm inside
    // the bend — and the hand hung 12 cm past it, inward and low, at the hips.
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const bend = RIDER_HALF_WIDTH_METRES;
    const grips: readonly [string, RidingInputs, { y: number; z: number }, number | undefined][] = [
      // The tops: beside the stem (PR #2116's third pass).
      ['tops', EASY, handPosition('upright'), undefined],
      ['hoods', ORDINARY, handPosition('hoods'), bend],
      ['drops', FAST, handPosition('drops'), bend],
      ['aero', AERO, handPosition('drops'), bend],
      ['standing', CLIMBING, handPosition('hoods'), bend],
    ];
    const off = { x: 0, y: 0, z: 0 };
    let wristBehind = Number.POSITIVE_INFINITY;
    for (const [name, riding, grip, across] of grips) {
      for (const crank of [0, HALF_PI, Math.PI, 3 * HALF_PI]) {
        const pose = ridden(riders, riding, crank);
        for (const [wrist, side] of [
          ['wristL', 1],
          ['wristR', -1],
        ] as const) {
          // In the bicycle's own frame, which a standing rider's rocks.
          const hand = inBicycle(riders, handOf(riders, wrist));
          const x = side * (hand[0] ?? 0);
          if (across === undefined) {
            expect(x, name).toBeGreaterThan(0.06);
            expect(x, name).toBeLessThan(0.12);
          } else {
            off.x = Math.max(off.x, Math.abs(x - across));
          }
          off.y = Math.max(off.y, Math.abs((hand[1] ?? 0) - grip.y));
          off.z = Math.max(off.z, Math.abs((hand[2] ?? 0) - grip.z));
          // The wrist is behind the hand it carries, never on the bar's far side.
          const held = inBicycle(riders, at(pose, wrist));
          wristBehind = Math.min(wristBehind, (hand[2] ?? 0) - (held[2] ?? 0));
        }
      }
    }
    console.log(
      `#1999: each drawn hand's middle at most ${(off.x * 1000).toFixed(1)} mm across, ` +
        `${(off.y * 1000).toFixed(1)} mm up and ${(off.z * 1000).toFixed(1)} mm along off its grip; ` +
        `the wrist at least ${(wristBehind * 100).toFixed(1)} cm behind it`,
    );
    expect(off.x).toBeLessThan(0.01);
    expect(off.y).toBeLessThan(0.01);
    expect(off.z).toBeLessThan(0.01);
    expect(wristBehind).toBeGreaterThan(0.03);
  }, 120_000);

  it('#1999 — bends each elbow down and back rather than out to the side, so no position draws hands on the hips', async () => {
    // The owner's ruling of 2026-11-04. The realistic body's arms are long for
    // this bicycle, so they bend in every position; an elbow turned 45° out
    // (every position's until then) drew the arms akimbo from behind.
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    // How far the elbow is out beyond the wider of its shoulder and its hand,
    // at rest — the most each position allows. ⚠️ Chosen: the drops' elbows
    // are allowed out, as a rider's in the drops are.
    // ⚠️ PR #2116's second pass: the drops' elbows were allowed 16 cm out
    // and drew at 14.2 cm, the "chicken wings" the owner's ruling of
    // 2026-11-04 saw; now 5 cm, as the tuck's.
    const allowed: readonly [string, RidingInputs, number][] = [
      ['tops', EASY, 0.1],
      ['hoods', ORDINARY, 0.1],
      ['standing', CLIMBING, 0.1],
      ['aero', AERO, 0.05],
      ['drops', FAST, 0.05],
    ];
    const lines: string[] = [];
    for (const [name, riding, most] of allowed) {
      const pose = ridden(riders, riding, 0, 0);
      const elbow = inBicycle(riders, at(pose, 'lowerarm01L'));
      const shoulder = inBicycle(riders, at(pose, 'upperarm01L'));
      const hand = inBicycle(riders, handOf(riders, 'wristL'));
      const out = (elbow[0] ?? 0) - Math.max(shoulder[0] ?? 0, hand[0] ?? 0);
      lines.push(`${name} ${(out * 100).toFixed(1)} cm`);
      expect(out, name).toBeLessThan(most);
      if (name === 'aero') {
        // "Forearms in", and level: the tuck's forearm under 25° from level.
        const wrist = inBicycle(riders, at(pose, 'wristL'));
        const down = Math.atan2(
          (elbow[1] ?? 0) - (wrist[1] ?? 0),
          (wrist[2] ?? 0) - (elbow[2] ?? 0),
        );
        expect((down * 180) / Math.PI).toBeLessThan(25);
      }
    }
    console.log(`#1999: each elbow out beyond its shoulder and its hand — ${lines.join(', ')}`);
    // Refs #2148: and BACK. Each elbow bends off its shoulder–hand line in the
    // direction its position turns it: out from straight down by `elbowOut`,
    // and the more `elbowBack` turns it toward the saddle the less of that is
    // out. Measured as how far out of the bicycle's own plane the bend is.
    const bendOut = (riding: RidingInputs): number => {
      const pose = ridden(riders, riding, 0, 0);
      const shoulder = inBicycle(riders, at(pose, 'upperarm01L'));
      const elbow = inBicycle(riders, at(pose, 'lowerarm01L'));
      const hand = inBicycle(riders, handOf(riders, 'wristL'));
      const line = [0, 1, 2].map((axis) => (hand[axis] ?? 0) - (shoulder[axis] ?? 0));
      const span = Math.hypot(...line);
      const unit = line.map((each) => each / span);
      const toElbow = [0, 1, 2].map((axis) => (elbow[axis] ?? 0) - (shoulder[axis] ?? 0));
      const along = toElbow.reduce((sum, each, axis) => sum + each * (unit[axis] ?? 0), 0);
      const bend = toElbow.map((each, axis) => each - along * (unit[axis] ?? 0));
      return (Math.asin((bend[0] ?? 0) / Math.hypot(...bend)) * 180) / Math.PI;
    };
    const hoodsOut = bendOut(ORDINARY);
    const aeroOut = bendOut(AERO);
    const dropsOut = bendOut(FAST);
    const topsOut = bendOut(EASY);
    console.log(
      `Refs #2148: each elbow's bend out of the bicycle's plane — hoods ${hoodsOut.toFixed(1)}°, ` +
        `aero ${aeroOut.toFixed(1)}°, drops ${dropsOut.toFixed(1)}°, tops ${topsOut.toFixed(1)}°`,
    );
    // The hoods: 40° out, turned 10° back (PR #2116's third pass: the arm is
    // nearly straight, and its slight bend is out, so the near arm reaches
    // round the hip from the three-quarter camera).
    expect(hoodsOut).toBeGreaterThan(30);
    expect(hoodsOut).toBeLessThan(45);
    // The tuck: 5° out, turned 60° back, so its forearms come in under it.
    expect(aeroOut).toBeLessThan(9);
    // The drops: 12° out, turned 35° back — review 5773686294: held only by
    // the stance table until the third pass. Further back, the bend comes in.
    expect(dropsOut).toBeGreaterThan(3);
    expect(dropsOut).toBeLessThan(15);
    // The tops: the elbows bent out round hands beside the stem.
    expect(topsOut).toBeGreaterThan(40);
  }, 120_000);

  it('#1999 — tucks into the aero position: a flatter back and a lower head than the hoods and the drops, and the forearms in', async () => {
    // The owner's ruling of 2026-11-04, "Yes, add aero".
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const measured = (riding: RidingInputs): { back: number; head: number; elbows: number } => {
      const pose = ridden(riders, riding, 0, 0);
      const elbows = Math.abs(
        (at(pose, 'lowerarm01L')[0] ?? 0) - (at(pose, 'lowerarm01R')[0] ?? 0),
      );
      return { back: backAngle(pose), head: helmetY(riders), elbows };
    };
    const hoods = measured(ORDINARY);
    const drops = measured(FAST);
    const aero = measured(AERO);
    console.log(
      `#1999: aero back ${aero.back.toFixed(1)}°, helmet ${aero.head.toFixed(3)} m, elbows ` +
        `${(aero.elbows * 100).toFixed(1)} cm apart; drops ${drops.back.toFixed(1)}°, ` +
        `${drops.head.toFixed(3)} m, ${(drops.elbows * 100).toFixed(1)} cm; hoods ` +
        `${hoods.back.toFixed(1)}°, ${hoods.head.toFixed(3)} m, ${(hoods.elbows * 100).toFixed(1)} cm`,
    );
    // The stated minimums. ⚠️ Chosen to read from the chase camera.
    expect(hoods.back - aero.back).toBeGreaterThan(28);
    expect(drops.back - aero.back).toBeGreaterThan(6);
    expect(hoods.head - aero.head).toBeGreaterThan(0.3);
    expect(drops.head - aero.head).toBeGreaterThan(0.08);
    // "Forearms in": the elbows closer together than in the drops. ⚠️ By 5 cm
    // since PR #2116's second pass brought the drops' own elbows in (they
    // were 68 cm apart, flared), and inside 45 cm.
    expect(drops.elbows - aero.elbows).toBeGreaterThan(0.05);
    expect(aero.elbows).toBeLessThan(0.45);
    // Review 5773686294: the drops' elbows drawn in, 50 cm apart — the
    // "chicken wings" of 2026-11-04 were 68 cm.
    expect(drops.elbows).toBeLessThan(0.55);
  }, 120_000);
  /**
   * The drawn hand's furthest fingertip from its wrist, in the bicycle's frame.
   * #2839: the fingers are closed round the bar, so the hand's furthest vertex
   * from its wrist is now a knuckle, not a fingertip; the file names each
   * fingertip's vertex (`process_rider.py` §`grip`, the body mesh's `extras`),
   * and of the index, middle, ring and little fingers' tips this is the one
   * furthest from the wrist — what the furthest vertex was while the hand was
   * open.
   */
  const fingertips = namedFingertips(REALISTIC_RIDER_BODIES.male);
  const fingertipOf = (
    riders: Riders,
    pose: ReadonlyMap<string, Posed>,
    wrist: 'wristL' | 'wristR',
  ): readonly number[] => {
    const body = riders.bodies[0];
    if (body === undefined) throw new Error('no body');
    const from = at(pose, wrist);
    const side = wrist === 'wristL' ? 'L' : 'R';
    const named = fingertips.filter((tip) => tip.side === side && tip.finger > 1);
    if (named.length !== 4)
      throw new Error(`the rider names ${String(named.length)} ${side} fingertips`);
    const vertex = body.position.clone();
    body.updateMatrixWorld(true);
    let far = 0;
    let tip: readonly number[] = from;
    for (const each of named) {
      body.getVertexPosition(each.vertex, vertex).applyMatrix4(body.matrixWorld);
      const away = Math.hypot(
        vertex.x - (from[0] ?? 0),
        vertex.y - (from[1] ?? 0),
        vertex.z - (from[2] ?? 0),
      );
      if (away > far) {
        far = away;
        tip = [vertex.x, vertex.y, vertex.z];
      }
    }
    return inBicycle(riders, tip);
  };

  it('PR #2116 — lays the hand forward round the drop, its fingers neither hanging under it nor out past it, and over the bar on the tops', async () => {
    // The owner's ruling of 2026-11-04, "Fix again first": tucked, the hand
    // floated ahead of and above the bar's end. The second pass bent it down
    // from the forearm, and the third pass's frames ("Third pass on the
    // arms") saw the fingers dangle past the bar's end: the folded forearm
    // already sloped down, and the fingertips hung 6 to 7 cm under the drop.
    // Since the third pass the hand lies on its own line in the BICYCLE's
    // frame (`RiderStance.handDown`).
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const lines: string[] = [];
    const tipOf = (
      name: string,
      riding: RidingInputs,
      grip: { y: number; z: number },
    ): { below: number; ahead: number } => {
      const pose = ridden(riders, riding, 0, 0);
      let below = Number.NEGATIVE_INFINITY;
      let ahead = Number.NEGATIVE_INFINITY;
      for (const wrist of ['wristL', 'wristR'] as const) {
        const tip = fingertipOf(riders, pose, wrist);
        below = Math.max(below, grip.y - (tip[1] ?? 0));
        ahead = Math.max(ahead, (tip[2] ?? 0) - grip.z);
      }
      lines.push(
        `${name} ${(below * 100).toFixed(1)} cm below, ${(ahead * 100).toFixed(1)} cm ahead`,
      );
      return { below, ahead };
    };
    const drops = tipOf('drops', FAST, handPosition('drops'));
    const aero = tipOf('aero', AERO, handPosition('drops'));
    const tops = tipOf('tops', EASY, handPosition('upright'));
    console.log(`PR #2116: each position's furthest fingertip off its grip — ${lines.join('; ')}`);
    // The drops and the tuck: the fingers forward round the bend, under the
    // tube's middle but by less than 5 cm, and not out past the
    // bend's front by more than a finger's length.
    for (const [name, tip] of [
      ['drops', drops],
      ['aero', aero],
    ] as const) {
      expect(tip.below, name).toBeGreaterThan(0);
      expect(tip.below, name).toBeLessThan(0.05);
      expect(tip.ahead, name).toBeLessThan(0.1);
    }
    // The tops: the fingers down over the bar. #2839, the owner's ruling of
    // 2026-11-18: closed round it now, so the tips are UNDER it — further
    // below its top (the grip) than the tube is thick, 2 × `bicycle.ts`
    // §`BAR_TUBE_RADIUS`'s 12 mm — but curled in under it, not hanging: the
    // closed hand's furthest named tip is 2.9 cm below, and the same pipeline
    // with the fingers left open hangs it past 5 cm.
    expect(tops.below).toBeGreaterThan(0.024);
    expect(tops.below).toBeLessThan(0.05);
  }, 120_000);

  it('PR #2116 — holds every grip below the hips, as a road bicycle’s bar is, so a hand is not drawn on the hip', async () => {
    // The owner's ruling of 2026-11-04, "Fix again first": from the
    // three-quarter camera the near hand read as on the hip. The bar was at
    // the hips' own height (`bicycle.ts` §`HEAD_TUBE_TOP_Y`).
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const lines: string[] = [];
    for (const [name, riding] of [
      ['tops', EASY],
      ['hoods', ORDINARY],
      ['drops', FAST],
      ['aero', AERO],
      ['standing', CLIMBING],
    ] as const) {
      const pose = ridden(riders, riding, 0, 0);
      const hand = inBicycle(riders, handOf(riders, 'wristL'));
      const under = (inBicycle(riders, hips(pose))[1] ?? 0) - (hand[1] ?? 0);
      lines.push(`${name} ${(under * 100).toFixed(1)} cm`);
      expect(under, name).toBeGreaterThan(0.04);
    }
    console.log(`PR #2116: each hand below the hips — ${lines.join(', ')}`);
  }, 120_000);

  it('PR #2116 — keeps a standing rider’s elbow in over its shoulder as the bicycle rocks — #2148', async () => {
    // The owner's ruling of 2026-11-04: during the standing rock the elbow
    // kicked out, 15 cm past its shoulder, on its own downstroke.
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    let most = 0;
    for (const crank of [0, HALF_PI, Math.PI, 3 * HALF_PI]) {
      const pose = ridden(riders, CLIMBING, crank);
      for (const [elbow, shoulder, side] of [
        ['lowerarm01L', 'upperarm01L', 1],
        ['lowerarm01R', 'upperarm01R', -1],
      ] as const) {
        const out =
          side *
          ((inBicycle(riders, at(pose, elbow))[0] ?? 0) -
            (inBicycle(riders, at(pose, shoulder))[0] ?? 0));
        most = Math.max(most, out);
      }
    }
    console.log(
      `PR #2116: standing, each elbow at most ${(most * 100).toFixed(1)} cm past its shoulder`,
    );
    expect(most).toBeLessThan(0.09);
  }, 120_000);

  it('PR #2116 — never swings an elbow in under the chest on its upstroke', async () => {
    // The tuck's elbows are 5° out; an upstroke's swing in is more than that,
    // and unclamped it turned the bend past straight down, inward.
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    let most = 0;
    for (const crank of [0, HALF_PI, Math.PI, 3 * HALF_PI]) {
      const pose = ridden(riders, AERO, crank);
      for (const [elbow, shoulder, wrist, side] of [
        ['lowerarm01L', 'upperarm01L', 'wristL', 1],
        ['lowerarm01R', 'upperarm01R', 'wristR', -1],
      ] as const) {
        const x = (name: string): number => side * (inBicycle(riders, at(pose, name))[0] ?? 0);
        const hand = side * (inBicycle(riders, handOf(riders, wrist))[0] ?? 0);
        most = Math.max(most, Math.min(x(shoulder), hand) - x(elbow));
      }
    }
    console.log(
      `PR #2116: tucked, each elbow at most ${(most * 100).toFixed(1)} cm inside its arm`,
    );
    expect(most).toBeLessThan(0.01);
  }, 120_000);

  /** How far `elbow` is out past `shoulder`, on its own side, in the bicycle's frame. */
  const outPast = (riders: Riders, pose: ReadonlyMap<string, Posed>, side: 'L' | 'R'): number =>
    (side === 'L' ? 1 : -1) *
    ((inBicycle(riders, at(pose, `lowerarm01${side}`))[0] ?? 0) -
      (inBicycle(riders, at(pose, `upperarm01${side}`))[0] ?? 0));

  it('PR #2116 — draws the two arms alike in the drops and on the hoods all round the stroke, the left elbow no further out than the right’s', async () => {
    // The owner's frames of 2026-11-04 ("Third pass on the arms"): from
    // behind in the drops the LEFT elbow flared out while the right stayed
    // in. Not the model: at rest both arms are mirror images. The elbow's
    // swing was 12° to 18° ADDED to every position's own turn out, so the
    // drops' 12° went to 30° on `+X`'s (the left's) downstroke while the
    // right was clamped at straight down, and every one of the owner's frames
    // caught the cranks near a quarter turn. Now the swing is a share of the
    // position's own turn (`ELBOW_SWING_SHARE`).
    //
    // #2153 (F7): every 30° of the stroke, not only the two quarter turns
    // this test once took, so "all round the stroke" is what it reads. The
    // two sides differ most at the quarter turns, which are among the twelve.
    //
    // #2153 (F6): the drops' allowance is 8.5 cm, not 10. In the drops the
    // two elbows still differ by 7.6 cm at a quarter turn, and that is the
    // stroke's swing and nothing else: with `ELBOW_SWING_SHARE` at nought
    // the difference is 0.4 cm. The swing shows in a frame from behind at a
    // quarter turn (the owner's frames of 2026-11-05, #2153), one elbow out
    // and the other in, so the allowance now sits just over what is drawn
    // and a larger swing goes red. The hoods' 1.0 cm keeps its 7 cm.
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const lines: string[] = [];
    for (const [name, riding, most] of [
      ['drops', FAST, 0.085],
      ['hoods', ORDINARY, 0.07],
    ] as const) {
      let apart = 0;
      let apartAt = 0;
      let furthest = Number.NEGATIVE_INFINITY;
      for (let step = 0; step < 12; step += 1) {
        const crank = (step * Math.PI) / 6;
        const pose = ridden(riders, riding, crank);
        const left = outPast(riders, pose, 'L');
        const right = outPast(riders, pose, 'R');
        if (Math.abs(left - right) > apart) {
          apart = Math.abs(left - right);
          apartAt = step * 30;
        }
        furthest = Math.max(furthest, left, right);
      }
      lines.push(
        `${name} ${(apart * 100).toFixed(1)} cm between the two (at ${String(apartAt)}°), ` +
          `the further ${(furthest * 100).toFixed(1)} cm out`,
      );
      // Half a stroke on, the other side is the one out: what differs between
      // them is the stroke, and the rest is mirrored.
      expect(apart, name).toBeLessThan(most);
      expect(furthest, name).toBeLessThan(0.1);
    }
    console.log(
      `PR #2116: every 30° of the stroke, each elbow out past its shoulder — ${lines.join('; ')}`,
    );
  }, 120_000);

  it('PR #2116 — reaches the hoods with a nearly straight arm, seated and standing, so the near hand is not drawn on the hip', async () => {
    // The owner's frames of 2026-11-04: from the three-quarter camera the near
    // arm read as a hand on the hip. Its elbow was folded to 109° on the hoods
    // and to 98° standing: the upper arm hung straight down and the forearm
    // ran level to a hood behind the hip.
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const lines: string[] = [];
    for (const [name, riding, least] of [
      ['hoods', ORDINARY, 140],
      ['standing', CLIMBING, 120],
    ] as const) {
      const pose = ridden(riders, riding, 0, 0);
      const shoulder = inBicycle(riders, at(pose, 'upperarm01L'));
      const elbow = inBicycle(riders, at(pose, 'lowerarm01L'));
      const hand = inBicycle(riders, handOf(riders, 'wristL'));
      const up = [0, 1, 2].map((axis) => (shoulder[axis] ?? 0) - (elbow[axis] ?? 0));
      const down = [0, 1, 2].map((axis) => (hand[axis] ?? 0) - (elbow[axis] ?? 0));
      const dot = up.reduce((sum, each, axis) => sum + each * (down[axis] ?? 0), 0);
      const angle = (Math.acos(dot / (Math.hypot(...up) * Math.hypot(...down))) * 180) / Math.PI;
      lines.push(`${name} ${angle.toFixed(0)}°`);
      expect(angle, name).toBeGreaterThan(least);
    }
    console.log(`PR #2116: the elbow's angle, shoulder to hand — ${lines.join(', ')}`);
  }, 120_000);

  /**
   * #2493: the body's own fall and get-up in a Delivery crash — the file's
   * crash clip, played by `RealisticRiderBelt` on top of #2475's roll. Every
   * frame here is made by `sceneFrame` from the round's `riderCrash`, as
   * `GameView` makes it, and drawn by the belt; the clip itself is read
   * straight off `rider.glb`'s bytes, so "the drawn bone is the clip's" is two
   * readers agreeing, not the belt's output written down.
   */
  describe('the crash clip — #2493', () => {
    /**
     * One world for every case here, loaded once (owner ruling #1688: no
     * per-case timeout — a slow case is made cheaper). Each case places its
     * own markers before it reads a pose, so none sees another's.
     */
    let renderer: Renderer;
    beforeAll(async () => {
      const undoing = served();
      try {
        renderer = await loadedOn(TABLET);
      } finally {
        for (const each of undoing.reverse()) each();
      }
    });
    const route = northRoute(2_000, () => 0);
    /** The rider's marker `sceneFrame` makes `seconds` into a crash to `side`, the clip on or not. */
    const crashMarker = (seconds: number, side: 1 | -1, clip = true): RiderMarker => {
      const share = crashShare(seconds, false);
      const frame = sceneFrame({
        profile: route,
        origin: corridorOrigin(route),
        state: {
          ...atStartLine(route),
          ride: { speed: metresPerSecond(8), distance: metres(800) },
          ridden: secondsOf(100),
        },
        crankAngle: 0,
        pedalling: true,
        ...(share === undefined
          ? {}
          : { riderCrash: { share, side, ...(clip ? { seconds } : {}) } }),
      });
      const rider = frame.markers.find((marker) => marker.kind === 'rider');
      if (rider === undefined) throw new Error('no rider');
      return rider;
    };
    /** The body drawn from one marker: every bone, and each hand's and foot's place on the bicycle. */
    const drawn = (
      riders: Riders,
      marker: RiderMarker,
    ): {
      readonly pose: ReadonlyMap<string, Posed>;
      readonly ends: readonly (readonly number[])[];
    } => {
      riders.place([marker]);
      // #3022: in the body the marker names, whose pool draws it.
      const which = marker.body === 'female' ? 'female' : 'male';
      const body = riders.bodiesOf(which)[0];
      if (body === undefined) throw new Error('no body');
      const pose = new Map<string, Posed>();
      for (const each of body.skeleton.bones) {
        pose.set(each.name, {
          name: each.name,
          world: [...each.matrixWorld.elements],
          local: each.quaternion.toArray(),
        });
      }
      const ends = [
        inBicycle(riders, handOf(riders, 'wristL', which)),
        inBicycle(riders, handOf(riders, 'wristR', which)),
        inBicycle(riders, at(pose, 'footL')),
        inBicycle(riders, at(pose, 'footR')),
      ];
      return { pose, ends };
    };
    /** How far each hand and foot is from where another drawing has it, in metres. */
    const apart = (
      a: readonly (readonly number[])[],
      b: readonly (readonly number[])[],
    ): readonly number[] => a.map((end, index) => distance(end, b[index] ?? []));

    /** The clip as the file holds it: its times, and each bone's rotation and the root's place at each. */
    const clip = (() => {
      const file = readGlb(
        fileURLToPath(new URL(`../../public/realistic/${REALISTIC_RIDER}`, import.meta.url)),
      );
      interface Doc {
        readonly accessors: readonly {
          readonly bufferView: number;
          readonly byteOffset?: number;
          readonly count: number;
          readonly type: string;
        }[];
        readonly bufferViews: readonly { readonly byteOffset?: number }[];
        readonly nodes: readonly { readonly name?: string }[];
        readonly animations?: readonly {
          readonly name: string;
          readonly channels: readonly {
            readonly sampler: number;
            readonly target: { readonly node: number; readonly path: string };
          }[];
          readonly samplers: readonly { readonly input: number; readonly output: number }[];
        }[];
      }
      const json = file.json as unknown as Doc;
      const floats = (index: number): number[] => {
        const accessor = json.accessors[index];
        if (accessor === undefined) throw new Error(`no accessor ${String(index)}`);
        const width = { SCALAR: 1, VEC3: 3, VEC4: 4 }[accessor.type] ?? 0;
        const base =
          (json.bufferViews[accessor.bufferView]?.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
        const view = new DataView(
          file.binary.buffer,
          file.binary.byteOffset,
          file.binary.byteLength,
        );
        return Array.from({ length: accessor.count * width }, (_, at) =>
          view.getFloat32(base + at * 4, true),
        );
      };
      const animation = json.animations?.find((each) => each.name === REALISTIC_RIDER_CRASH_CLIP);
      if (animation === undefined) throw new Error('rider.glb holds no crash clip');
      const turns = new Map<string, number[]>();
      let rootAt: number[] = [];
      let times: number[] = [];
      for (const channel of animation.channels) {
        const sampler = animation.samplers[channel.sampler];
        if (sampler === undefined) throw new Error('no sampler');
        times = floats(sampler.input);
        // three drops the dot from a node's name: `upperarm01.L` is `upperarm01L`.
        const name = (json.nodes[channel.target.node]?.name ?? '').replace('.', '');
        if (channel.target.path === 'rotation') turns.set(name, floats(sampler.output));
        else rootAt = floats(sampler.output);
      }
      return { times, turns, rootAt };
    })();
    /** The clip's moment at exactly `seconds`, one of its own times. */
    const moment = (seconds: number): number => {
      const index = clip.times.findIndex((time) => Math.abs(time - seconds) < 1e-6);
      if (index === -1) throw new Error(`the clip has no moment at ${String(seconds)} s`);
      return index;
    };
    /** Whether two rotations are the same turn, either sign. */
    const sameTurn = (a: readonly number[], b: readonly number[]): number =>
      1 - Math.abs(a.reduce((sum, each, index) => sum + each * (b[index] ?? 0), 0));

    it('is timed on #2475’s fall and rise and #3022’s lift, seat and end, and moves every bone and the root', () => {
      expect(clip.times[0]).toBe(0);
      for (const at of [
        CRASH_FALL_SECONDS,
        CRASH_RISE_AT_SECONDS,
        CRASH_LIFT_AT_SECONDS,
        CRASH_LIFTED_SECONDS,
        CRASH_SEATED_SECONDS,
      ]) {
        expect(clip.times).toEqual(expect.arrayContaining([expect.closeTo(at, 6)]));
      }
      // #3022: made on the drawn crash and played on it, to its end.
      expect(clip.times.at(-1)).toBeCloseTo(CRASH_SECONDS, 6);
      // And `rider_crash.py`'s thrown moment is where `crash-look.ts` says it is.
      expect(clip.times[1]).toBeCloseTo(CRASH_THROWN_SECONDS, 6);
      // What the pipeline makes the clip on is what the file is on, so a
      // re-run reproduces the committed clip.
      const made = riderCrashPose();
      expect(made.fall).toBeCloseTo(clip.times[2] ?? Number.NaN, 6);
      expect(made.riseAt).toBeCloseTo(clip.times[3] ?? Number.NaN, 6);
      expect(made.end).toBeCloseTo(clip.times.at(-1) ?? Number.NaN, 6);
      expect(clip.times).toEqual(expect.arrayContaining([expect.closeTo(made.seated, 6)]));
      expect(clip.turns.size).toBe(24);
      expect(clip.rootAt).toHaveLength(clip.times.length * 3);
    });

    it('draws the clip’s own pose when the rider is down: every bone the file’s, read back', () => {
      const riders = renderer.realisticRidersOfLoadedWorld();
      if (riders === undefined) throw new Error('no world');
      // Thrown, part of the way down; landed, as the fall ends; still down as
      // the rise starts; and #3022's lift starting and ended, and back on the
      // saddle: the body is wholly the clip's at each (`crash-look.ts`
      // §`crashBodyShare`).
      for (const seconds of [
        CRASH_THROWN_SECONDS,
        CRASH_FALL_SECONDS,
        CRASH_RISE_AT_SECONDS,
        CRASH_LIFT_AT_SECONDS,
        CRASH_LIFTED_SECONDS,
        CRASH_SEATED_SECONDS,
      ]) {
        const { pose } = drawn(riders, crashMarker(seconds, 1));
        const key = moment(seconds);
        let worst = 0;
        for (const [name, turns] of clip.turns) {
          worst = Math.max(
            worst,
            sameTurn(bone(pose, name).local, turns.slice(key * 4, key * 4 + 4)),
          );
        }
        expect(worst, `${String(seconds)} s`).toBeLessThan(1e-6);
      }
    });

    it('blends from the ride to the clip by the body’s own share as it falls and rises: every bone part of the way', () => {
      const riders = renderer.realisticRidersOfLoadedWorld();
      if (riders === undefined) throw new Error('no world');
      /** Spherical interpolation, the short way: three's `slerp`, written out. */
      const slerp = (a: readonly number[], b: readonly number[], t: number): number[] => {
        let cosine = a.reduce((sum, each, index) => sum + each * (b[index] ?? 0), 0);
        const to = cosine < 0 ? b.map((each) => -each) : [...b];
        cosine = Math.abs(cosine);
        if (cosine > 1 - 1e-9) return a.map((each, index) => each + ((to[index] ?? 0) - each) * t);
        const angle = Math.acos(cosine);
        const [p, q] = [Math.sin((1 - t) * angle), Math.sin(t * angle)];
        return a.map((each, index) => (each * p + (to[index] ?? 0) * q) / Math.sin(angle));
      };
      // Before it is thrown, and settling from the saddle onto the ride: the
      // body's own share, at the crash's own time.
      for (const drawnSeconds of [0.12, (CRASH_SEATED_SECONDS + CRASH_SECONDS) / 2]) {
        const share = crashBodyShare(drawnSeconds) ?? Number.NaN;
        expect(share, String(drawnSeconds)).toBeGreaterThan(0.3);
        expect(share, String(drawnSeconds)).toBeLessThan(0.7);
        // The pose the belt blends FROM is the one it draws with no clip on
        // the same marker — #3022: whose cranks are held parked while the
        // rider gets back on, which the roll alone no longer says.
        const played = crashMarker(drawnSeconds, 1);
        const { crash: playing, ...unplayed } = played;
        expect(playing?.seconds).toBe(drawnSeconds);
        const rolled = drawn(riders, unplayed).pose;
        const { pose } = drawn(riders, played);
        const seconds = drawnSeconds;
        const key = clip.times.findIndex((_, index) => seconds < (clip.times[index + 1] ?? 0));
        const along =
          (seconds - (clip.times[key] ?? 0)) /
          ((clip.times[key + 1] ?? 0) - (clip.times[key] ?? 0));
        let worst = 0;
        for (const [name, turns] of clip.turns) {
          const there = slerp(
            turns.slice(key * 4, key * 4 + 4),
            turns.slice(key * 4 + 4, key * 4 + 8),
            along,
          );
          const wanted = slerp(bone(rolled, name).local, there, share);
          worst = Math.max(worst, sameTurn(bone(pose, name).local, wanted));
        }
        // Under a third of a degree: the belt samples in single precision.
        expect(worst, String(seconds)).toBeLessThan(1e-5);
      }
    });

    it('throws the hands off the bars and the feet off the pedals as it falls and lies, and plants one to get up — never with the roll alone', () => {
      const riders = renderer.realisticRidersOfLoadedWorld();
      if (riders === undefined) throw new Error('no world');
      const lines: string[] = [];
      const off = new Map<string, readonly number[]>();
      for (const [name, seconds] of [
        ['fall', 0.3],
        ['down', 0.8],
        // #3022: standing beside the bicycle it has lifted, before the leg goes over.
        ['lifted', CRASH_LIFTED_SECONDS],
      ] as const) {
        const rolled = drawn(riders, crashMarker(seconds, 1, false)).ends;
        const played = apart(drawn(riders, crashMarker(seconds, 1)).ends, rolled);
        off.set(name, played);
        lines.push(`${name} ${played.map((each) => (each * 100).toFixed(0)).join('/')} cm`);
      }
      console.log(`#2493: hands L/R, feet L/R off the rolled rider's — ${lines.join(', ')}`);
      // Down: every hand and foot far off the bars and the pedals.
      for (const each of off.get('down') ?? []) expect(each).toBeGreaterThan(0.2);
      // Falling, part of the way by the share: both hands and both feet off.
      for (const each of off.get('fall') ?? []) expect(each).toBeGreaterThan(0.05);
      // #3022, the bicycle lifted: stood on the road beside it, both feet off
      // the pedals, one hand on the saddle and nowhere near its grip.
      const [onSaddle, , footL, footR] = off.get('lifted') ?? [];
      expect(onSaddle).toBeGreaterThan(0.3);
      expect(footL).toBeGreaterThan(0.15);
      expect(footR).toBeGreaterThan(0.15);
    });

    it('falls to the left as the mirror image of the right, and is the ride once the crash is over', () => {
      const riders = renderer.realisticRidersOfLoadedWorld();
      if (riders === undefined) throw new Error('no world');
      // The body before any crash has touched it: what "the ride's" is read against.
      const before = drawn(riders, crashMarker(-1, 1)).ends;
      const right = drawn(riders, crashMarker(0.8, 1)).ends;
      const left = drawn(riders, crashMarker(0.8, -1)).ends;
      // The left hand to the left is the right hand to the right, `x` negated.
      for (const [index, mirror] of [1, 0, 3, 2].entries()) {
        const a = left[index] ?? [];
        const b = right[mirror] ?? [];
        expect(distance([-(a[0] ?? 0), a[1] ?? 0, a[2] ?? 0], b)).toBeLessThan(0.01);
      }
      // Over: no crash on the marker, and the body the ride's.
      const over = crashMarker(CRASH_SECONDS, 1);
      expect(over.crash).toBeUndefined();
      const riding = drawn(riders, over).ends;
      for (const each of apart(riding, before)) expect(each).toBeLessThan(1e-9);
    });

    /**
     * #2505: the second pass, from the screenshot review of #2501. Landed and
     * down — 0.45 s to 1.2 s — the body is drawn as `RealisticRiderBelt` draws
     * it, every vertex skinned by three as the GPU skins it, and read back in
     * the bicycle's own frame against the road bike's own triangles (#5037),
     * its cranks where the belt turned them and each wheel a disc.
     */
    describe('keeps the body clear of the bicycle, out of the road, and lets it settle — #2505', () => {
      /** The least gap the body keeps from every part of the bicycle. */
      const LEAST_GAP_METRES = 0.03;
      /** How far from the bicycle a gap is measured: past this it is only clear. */
      const REACH_METRES = 0.06;
      /** How far a body lying on the road may press into it: flesh, not a limb through it. */
      const DEEPEST_METRES = 0.045;
      /** Landed to down, every twentieth of a second: a blend that swings through between three instants is seen. */
      const LYING_SECONDS = Array.from(
        { length: Math.round((CRASH_RISE_AT_SECONDS - CRASH_FALL_SECONDS) / 0.05) + 1 },
        (_, i) => CRASH_FALL_SECONDS + i * 0.05,
      ).filter((t) => t <= CRASH_RISE_AT_SECONDS + 1e-9);
      /** The arm on the road's side when falling to the right: three drops the dot. */
      const LOW_ARM = ['upperarm01R', 'lowerarm01R', 'wristR'];

      type Point = readonly [number, number, number];
      const minus = (p: Point, q: Point): Point => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
      const dot = (p: Point, q: Point): number => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
      const length = (p: Point): number => Math.sqrt(dot(p, p));

      let gapWhen: ReturnType<typeof bikeGap>;
      beforeAll(async () => {
        const { shapes } = await committedBicycle(renderer);
        gapWhen = bikeGap(bikeTriangles(shapes, AS_MODELLED), REACH_METRES, true);
      });
      /**
       * How far a point is from the first rider's bicycle as it is drawn, up
       * to {@link REACH_METRES}: its bars, cranks and pedals where the belt
       * turned them, and each wheel a disc, the same however far it has rolled.
       */
      const bicycleGap = (riders: Riders): ReturnType<typeof gapWhen> => {
        const { parts, at: instance } = riders.bicycleIn(0);
        const told = parts.geometry.getAttribute('oylRiderInstance');
        const stroke = parts.geometry.getAttribute('oylBicycleStroke');
        return gapWhen({
          steer: told.getX(instance),
          wheel: 0,
          crank: told.getW(instance),
          pedals: [stroke.getX(instance), stroke.getY(instance)],
        });
      };
      /** The drawn body's vertices in the world, each one's heaviest bone, and its triangles. */
      const bodyNow = (
        riders: Riders,
        which: 'male' | 'female' = 'male',
      ): { points: Point[]; heaviest: string[]; triangles: ArrayLike<number> } => {
        const body = riders.bodiesOf(which)[0];
        if (body === undefined) throw new Error('no body');
        body.updateMatrixWorld(true);
        const carried = body.geometry.getAttribute('skinIndex');
        const weights = body.geometry.getAttribute('skinWeight');
        const index = body.geometry.index;
        if (index === null) throw new Error('the body has no triangles');
        const vertex = body.position.clone();
        const points: Point[] = [];
        const heaviest: string[] = [];
        for (let each = 0; each < carried.count; each += 1) {
          body.getVertexPosition(each, vertex).applyMatrix4(body.matrixWorld);
          points.push([vertex.x, vertex.y, vertex.z]);
          let most = 0;
          let bone = -1;
          for (let slot = 0; slot < 4; slot += 1) {
            if (weights.getComponent(each, slot) > most) {
              most = weights.getComponent(each, slot);
              bone = carried.getComponent(each, slot);
            }
          }
          heaviest.push(body.skeleton.bones[bone]?.name ?? '');
        }
        return { points, heaviest, triangles: index.array };
      };
      /** The road's height under the first rider: its bicycle's own origin. */
      const roadOf = (riders: Riders): number => {
        const frame = riders.group.children[0];
        if (frame === undefined || !('instanceMatrix' in frame)) throw new Error('no frame');
        return (
          (frame as { instanceMatrix: { array: ArrayLike<number> } }).instanceMatrix.array[13] ?? 0
        );
      };
      /** Whether a line straight up from `from` meets a triangle of the body not wholly of `own` bones. */
      const coveredFromAbove = (
        from: Point,
        body: ReturnType<typeof bodyNow>,
        own: readonly string[],
      ): boolean => {
        for (let first = 0; first < body.triangles.length; first += 3) {
          const corners = [0, 1, 2].map((k) => body.triangles[first + k] as number);
          if (corners.every((corner) => own.includes(body.heaviest[corner] ?? ''))) continue;
          const [a, b, c] = corners.map((corner) => body.points[corner] as Point) as [
            Point,
            Point,
            Point,
          ];
          // Möller–Trumbore, the line going up `+Y`.
          const e1 = minus(b, a);
          const e2 = minus(c, a);
          const p: Point = [e2[2], 0, -e2[0]];
          const determinant = dot(e1, p);
          if (Math.abs(determinant) < 1e-12) continue;
          const s = minus(from, a);
          const u = dot(s, p) / determinant;
          if (u < 0 || u > 1) continue;
          const q: Point = [
            s[1] * e1[2] - s[2] * e1[1],
            s[2] * e1[0] - s[0] * e1[2],
            s[0] * e1[1] - s[1] * e1[0],
          ];
          const v = q[1] / determinant;
          if (v < 0 || u + v > 1) continue;
          if (dot(e2, q) / determinant > 1e-4) return true;
        }
        return false;
      };

      it('keeps every vertex of the body landed and down at least 3 cm from every part of the bicycle, either side', () => {
        const riders = renderer.realisticRidersOfLoadedWorld();
        if (riders === undefined) throw new Error('no world');
        const lines: string[] = [];
        for (const side of [1, -1] as const) {
          for (const seconds of LYING_SECONDS) {
            drawn(riders, crashMarker(seconds, side));
            const gap = bicycleGap(riders);
            // Non-vacuity: the cranks' axle and a hub are in it.
            expect(gap([0, CRANK_AXIS_Y, CRANK_AXIS_Z]).metres).toBeLessThan(LEAST_GAP_METRES);
            expect(gap([0, WHEEL_RADIUS, AERO_REAR_HUB_Z]).metres).toBeLessThan(0);
            const { points, heaviest } = bodyNow(riders);
            let worst = Infinity;
            let where = '';
            points.forEach((point, vertex) => {
              const inFrame = inBicycle(riders, point) as Point;
              const each = gap(inFrame);
              if (each.metres < worst) {
                worst = each.metres;
                where = `${heaviest[vertex] ?? ''} against the ${each.part}`;
              }
            });
            lines.push(
              `${String(side)} ${String(seconds)} s ${(worst * 100).toFixed(1)} cm (${where})`,
            );
            expect(
              worst,
              `side ${String(side)}, ${String(seconds)} s: ${where}`,
            ).toBeGreaterThanOrEqual(LEAST_GAP_METRES);
          }
        }
        console.log(`#2505: the body's least gap from the bicycle — ${lines.join('; ')}`);
      });

      it('keeps every limb out of the road: nothing more than 4 cm into it', () => {
        const riders = renderer.realisticRidersOfLoadedWorld();
        if (riders === undefined) throw new Error('no world');
        for (const seconds of LYING_SECONDS) {
          drawn(riders, crashMarker(seconds, 1));
          const road = roadOf(riders);
          const { points, heaviest } = bodyNow(riders);
          const deepest = points.reduce(
            (low, point, vertex) => (point[1] < low.y ? { y: point[1], vertex } : low),
            { y: Infinity, vertex: -1 },
          );
          expect(
            road - deepest.y,
            `${String(seconds)} s: ${heaviest[deepest.vertex] ?? ''}`,
          ).toBeLessThan(DEEPEST_METRES);
        }
      });

      it('shows the low arm from above, its elbow and the upper arm by the shoulder, not under the torso', () => {
        const riders = renderer.realisticRidersOfLoadedWorld();
        if (riders === undefined) throw new Error('no world');
        for (const seconds of LYING_SECONDS) {
          const { pose } = drawn(riders, crashMarker(seconds, 1));
          const body = bodyNow(riders);
          const shoulder = at(pose, 'upperarm01R') as Point;
          const elbow = at(pose, 'lowerarm01R') as Point;
          const byShoulder: Point = [0, 1, 2].map(
            (axis) =>
              (shoulder[axis] as number) +
              0.35 * ((elbow[axis] as number) - (shoulder[axis] as number)),
          ) as unknown as Point;
          // Above the road, where the eye can be.
          expect(elbow[1] - roadOf(riders), `${String(seconds)} s`).toBeGreaterThan(0.05);
          expect(coveredFromAbove(elbow, body, LOW_ARM), `${String(seconds)} s: the elbow`).toBe(
            false,
          );
          expect(
            coveredFromAbove(byShoulder, body, LOW_ARM),
            `${String(seconds)} s: by the shoulder`,
          ).toBe(false);
        }
        // Non-vacuity: the same measure finds the torso over its own spine.
        const { pose } = drawn(riders, crashMarker(CRASH_RISE_AT_SECONDS, 1));
        expect(coveredFromAbove(at(pose, 'spine02') as Point, bodyNow(riders), [])).toBe(true);
      });

      it('settles between landing and lying down: four joints move 10 cm or more, one 20 cm', () => {
        const riders = renderer.realisticRidersOfLoadedWorld();
        if (riders === undefined) throw new Error('no world');
        const landed = drawn(riders, crashMarker(CRASH_FALL_SECONDS, 1)).pose;
        const down = drawn(riders, crashMarker(CRASH_RISE_AT_SECONDS, 1)).pose;
        const moved = [...landed.keys()].map((name) => ({
          name,
          by: distance(at(landed, name), at(down, name)),
        }));
        moved.sort((p, q) => q.by - p.by);
        console.log(
          `#2505: landed to down — ${moved
            .slice(0, 6)
            .map((each) => `${each.name} ${(each.by * 100).toFixed(0)} cm`)
            .join(', ')}`,
        );
        expect(moved.filter((each) => each.by >= 0.1).length).toBeGreaterThanOrEqual(4);
        expect(moved[0]?.by ?? 0).toBeGreaterThanOrEqual(0.2);
      });

      it('lays the top leg on its side as it lands, partly bent: its knee is not pointed at the sky', () => {
        const riders = renderer.realisticRidersOfLoadedWorld();
        if (riders === undefined) throw new Error('no world');
        /** The angle between two directions, in degrees. */
        const degrees = (a: readonly number[], b: readonly number[]): number =>
          (Math.acos(
            Math.min(
              1,
              Math.max(-1, dot(a as Point, b as Point) / (length(a as Point) * length(b as Point))),
            ),
          ) *
            180) /
          Math.PI;
        const lines: string[] = [];
        const measured: { side: number; fromUp: number; bent: number }[] = [];
        for (const side of [1, -1] as const) {
          const { pose } = drawn(riders, crashMarker(CRASH_FALL_SECONDS, side));
          // The top leg: the one whose knee is the higher off the road.
          const legs = (['L', 'R'] as const).map((each) => ({
            hip: at(pose, `upperleg01${each}`) as Point,
            knee: at(pose, `lowerleg01${each}`) as Point,
            foot: at(pose, `foot${each}`) as Point,
          }));
          const [top, low] = [...legs].sort((p, q) => q.knee[1] - p.knee[1]) as [
            (typeof legs)[number],
            (typeof legs)[number],
          ];
          expect(top.knee[1]).toBeGreaterThan(low.knee[1]);
          const thigh = minus(top.knee, top.hip);
          // The thigh's angle from straight up, and how far the knee is bent
          // (0° a straight leg).
          const fromUp = degrees(thigh, [0, 1, 0]);
          const bent = degrees(thigh, minus(top.foot, top.knee));
          lines.push(
            `${String(side)}: the thigh ${fromUp.toFixed(0)}° from up, the knee bent ${bent.toFixed(0)}°`,
          );
          measured.push({ side, fromUp, bent });
        }
        console.log(`#2505: the landed top leg — ${lines.join('; ')}`);
        for (const { side, fromUp, bent } of measured) {
          // Lying on its side, the thigh lies nearer the road than the sky:
          // more than 50° from straight up.
          expect(fromUp, `side ${String(side)}`).toBeGreaterThan(50);
          // And the knee partly bent, not folded double nor locked straight.
          expect(bent, `side ${String(side)}`).toBeGreaterThan(20);
          expect(bent, `side ${String(side)}`).toBeLessThan(110);
        }
      });

      /**
       * #3022 (ADR 0094 D-10.3): getting back on — up off the road, the
       * bicycle lifted, a leg swung over the saddle and the feet back on the
       * pedals — read back the same way, on BOTH bodies (#2839): the female
       * rider's file is loaded beside the male's and drawn by her own pool, so
       * each is read through her or his own clip.
       */
      describe('gets back on over the whole stop, clear of the bicycle and out of the road, both bodies — #3022', () => {
        const BODIES = ['male', 'female'] as const;
        /**
         * Every hundredth of a second from the rise to the end of the crash.
         * It was every twentieth until the review of PR #4566: between two
         * samples 0.05 s apart the low hand went 7 cm into the road, a forearm
         * came within 2 cm of the bar and a thigh within 2.5 cm of the saddle,
         * and every case here passed.
         */
        const STEP_SECONDS = 0.01;
        const GETTING_ON = Array.from(
          { length: Math.round((CRASH_SECONDS - CRASH_RISE_AT_SECONDS) / STEP_SECONDS) - 1 },
          (_, i) => Math.round((CRASH_RISE_AT_SECONDS + (i + 1) * STEP_SECONDS) * 1e6) / 1e6,
        );
        /** The vertices that grip the bars: a hand holding a bar touches it. */
        const HANDS = ['wristL', 'wristR'];
        const ARMS = ['lowerarm01L', 'lowerarm01R', 'upperarm01L', 'upperarm01R'];
        /** How near a hand's skin is to the bicycle while it holds it: **2 cm**. */
        const HOLDING_METRES = 0.02;
        /** Until the rider is over the saddle the body keeps clear of the bicycle; from there it sits on it. */
        const OVER_SECONDS =
          CRASH_LIFTED_SECONDS + 0.64 * (CRASH_SEATED_SECONDS - CRASH_LIFTED_SECONDS);

        /** One belt for every case here, with both bodies in it. */
        let riders: Riders;
        beforeAll(async () => {
          const undoing = served();
          try {
            const belt = renderer.realisticRidersOfLoadedWorld();
            if (belt === undefined) throw new Error('no world');
            riders = belt;
            const inner = renderer.compressedRealisticLoaders(device(TABLET), `${ORIGIN}/basis/`);
            try {
              riders.addBody(
                'female',
                await inner.model(`${ORIGIN}/realistic/${REALISTIC_RIDER_BODIES.female}`),
              );
            } finally {
              inner.dispose?.();
            }
          } finally {
            for (const each of undoing.reverse()) each();
          }
        });

        /** The times of the crash clip in one rider's file, read straight off its bytes. */
        const clipTimesOf = (file: string): number[] => {
          const glb = readGlb(
            fileURLToPath(new URL(`../../public/realistic/${file}`, import.meta.url)),
          );
          const json = glb.json as unknown as {
            readonly accessors: readonly {
              readonly bufferView: number;
              readonly byteOffset?: number;
              readonly count: number;
            }[];
            readonly bufferViews: readonly { readonly byteOffset?: number }[];
            readonly animations?: readonly {
              readonly name: string;
              readonly samplers: readonly { readonly input: number }[];
            }[];
          };
          const animation = json.animations?.find(
            (each) => each.name === REALISTIC_RIDER_CRASH_CLIP,
          );
          const accessor = json.accessors[animation?.samplers[0]?.input ?? -1];
          if (accessor === undefined) throw new Error(`${file} holds no crash clip`);
          const base =
            (json.bufferViews[accessor.bufferView]?.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
          const view = new DataView(
            glb.binary.buffer,
            glb.binary.byteOffset,
            glb.binary.byteLength,
          );
          return Array.from({ length: accessor.count }, (_, i) =>
            view.getFloat32(base + i * 4, true),
          );
        };

        /** The rider's marker `seconds` into a crash to `side`, in `body`. */
        const markerOf = (seconds: number, side: 1 | -1, body: 'male' | 'female'): RiderMarker => ({
          ...crashMarker(seconds, side),
          body,
        });

        /** The least gap of `body`'s vertices, those of the hands apart or not, from the bicycle; negative inside it. */
        const leastGap = (
          riders: Riders,
          body: 'male' | 'female',
          hands: 'with' | 'without' | 'arms' | 'wristL' | 'wristR',
        ): { worst: number; where: string } => {
          const gap = bicycleGap(riders);
          const { points, heaviest } = bodyNow(riders, body);
          let worst = Infinity;
          let where = '';
          points.forEach((point, vertex) => {
            if (hands === 'without' && HANDS.includes(heaviest[vertex] ?? '')) return;
            if (hands === 'arms' && !ARMS.includes(heaviest[vertex] ?? '')) return;
            if ((hands === 'wristL' || hands === 'wristR') && heaviest[vertex] !== hands) return;
            const inFrame = inBicycle(riders, point) as Point;
            const each = gap(inFrame);
            if (each.metres < worst) {
              worst = each.metres;
              where = `${heaviest[vertex] ?? ''} against the ${each.part}`;
            }
          });
          return { worst, where };
        };

        /** Every vertex of `body` at `seconds`, both sides: the least gap from the bicycle and how deep into the road. */
        const measured = (
          seconds: number,
          side: 1 | -1,
          body: 'male' | 'female',
          hands: 'with' | 'without',
        ): { gap: number; where: string; road: number } => {
          drawn(riders, markerOf(seconds, side, body));
          const { worst, where } = leastGap(riders, body, hands);
          const road = roadOf(riders);
          const { points } = bodyNow(riders, body);
          const lowest = points.reduce((low, point) => Math.min(low, point[1]), Infinity);
          return { gap: worst, where, road: road - lowest };
        };

        it('is made on the whole stop in both riders’ files: the clip ends as the stop does', () => {
          expect(CRASH_STOP_SECONDS).toBe(CRASH_SECONDS);
          for (const body of BODIES) {
            const times = clipTimesOf(REALISTIC_RIDER_BODIES[body]);
            expect(times[0], body).toBe(0);
            expect(times.at(-1), body).toBeCloseTo(CRASH_STOP_SECONDS, 6);
            // A moment at each of the get-back-on's own times, and seven through the lift.
            for (const at of [CRASH_LIFT_AT_SECONDS, CRASH_LIFTED_SECONDS, CRASH_SEATED_SECONDS]) {
              expect(times, `${body} ${String(at)}`).toEqual(
                expect.arrayContaining([expect.closeTo(at, 6)]),
              );
            }
            // (A millisecond inside: the file's times are 32-bit.)
            const lift = times.filter(
              (t) => t > CRASH_LIFT_AT_SECONDS + 1e-3 && t < CRASH_LIFTED_SECONDS - 1e-3,
            );
            expect(lift, body).toHaveLength(7);
          }
        });

        it('plays the body all through the stop on both riders: moving from the rise until it is back on', () => {
          const lines: string[] = [];
          for (const body of BODIES) {
            const steps: number[] = [];
            let before = drawn(riders, markerOf(CRASH_RISE_AT_SECONDS, 1, body)).pose;
            for (let t = CRASH_RISE_AT_SECONDS + 0.2; t < CRASH_SEATED_SECONDS + 1e-9; t += 0.2) {
              // Wholly the clip's all the way, so what moves is the clip.
              expect(crashBodyShare(t), String(t)).toBe(1);
              const now = drawn(riders, markerOf(t, 1, body)).pose;
              steps.push(
                Math.max(
                  ...[...now.keys()].map((name) => distance(at(now, name), at(before, name))),
                ),
              );
              before = now;
            }
            lines.push(`${body} ${steps.map((each) => (each * 100).toFixed(0)).join('/')} cm`);
            // Every fifth of a second some joint moves 8 cm or more: never a held pose.
            for (const each of steps) expect(each, body).toBeGreaterThan(0.08);
          }
          console.log(`#3022: the most a joint moves each 0.2 s — ${lines.join('; ')}`);
        });

        // One case a body, so that neither is a slow one (owner ruling #1688:
        // no per-case timeout). A fall to the right at every hundredth; its
        // mirror image, the same clip read through the other side's bones, at
        // every twentieth.
        it.each(BODIES)(
          'keeps every vertex but the hands 3 cm clear of the bicycle until the leg is over the saddle, either side — the %s rider',
          (body) => {
            const lines: string[] = [];
            for (const side of [1, -1] as const) {
              let least = { gap: Infinity, where: '', at: 0 };
              const sampled = GETTING_ON.filter(
                (t, index) => t <= OVER_SECONDS + 1e-9 && (side === 1 || index % 5 === 4),
              );
              expect(sampled.length).toBeGreaterThan(side === 1 ? 130 : 26);
              for (const seconds of sampled) {
                const { gap: worst, where } = measured(seconds, side, body, 'without');
                if (worst < least.gap) least = { gap: worst, where, at: seconds };
                expect(
                  worst,
                  `${body} ${String(side)} ${String(seconds)} s: ${where}`,
                ).toBeGreaterThanOrEqual(LEAST_GAP_METRES);
              }
              lines.push(
                `${String(side)} ${(least.gap * 100).toFixed(1)} cm at ${least.at.toFixed(2)} s (${least.where})`,
              );
            }
            console.log(`#3022: the least gap getting back on, ${body} — ${lines.join('; ')}`);
          },
        );

        it('sits no deeper into the bicycle than the riding pose does, from the leg over to the end', () => {
          for (const body of BODIES) {
            // The riding pose's own deepest: a rider sits on a saddle.
            drawn(riders, markerOf(-1, 1, body));
            const riding = leastGap(riders, body, 'with').worst;
            expect(riding, body).toBeLessThan(0);
            for (const seconds of GETTING_ON.filter((t) => t > OVER_SECONDS)) {
              const { gap: worst, where } = measured(seconds, 1, body, 'with');
              expect(worst, `${body} ${String(seconds)} s: ${where}`).toBeGreaterThanOrEqual(
                riding - 0.01,
              );
            }
          }
        });

        it('keeps every limb out of the road all the way back on, both riders', () => {
          const lines: string[] = [];
          for (const body of BODIES) {
            let deepest = { road: -Infinity, at: 0 };
            for (const seconds of GETTING_ON) {
              // The lowest vertex alone: this case measures no gap.
              drawn(riders, markerOf(seconds, 1, body));
              const { points } = bodyNow(riders, body);
              const lowest = points.reduce((low, point) => Math.min(low, point[1]), Infinity);
              const road = roadOf(riders) - lowest;
              if (road > deepest.road) deepest = { road, at: seconds };
              expect(road, `${body} ${String(seconds)} s`).toBeLessThan(DEEPEST_METRES);
            }
            lines.push(
              `${body} ${(deepest.road * 100).toFixed(1)} cm at ${deepest.at.toFixed(2)} s`,
            );
          }
          console.log(`#3022: the deepest into the road getting back on — ${lines.join('; ')}`);
        });

        it('lifts the bicycle by the hands: they stay where they hold it while it turns up under them', () => {
          const lines: string[] = [];
          for (const body of BODIES) {
            const lifting = GETTING_ON.filter(
              (t) => t >= CRASH_LIFT_AT_SECONDS - 1e-9 && t <= CRASH_LIFTED_SECONDS + 1e-9,
            );
            const held = lifting.map((seconds) => {
              drawn(riders, markerOf(seconds, 1, body));
              return [
                inBicycle(riders, handOf(riders, 'wristL', body)),
                inBicycle(riders, handOf(riders, 'wristR', body)),
              ];
            });
            // Held from a tenth of a second in — the hand on the bar is still
            // closing on it at the first frame — to the bicycle on its wheels.
            const holding = held.filter(
              (_, index) => (lifting[index] ?? 0) >= CRASH_LIFT_AT_SECONDS + 0.1 - 1e-9,
            );
            const last = holding.at(-1) ?? [];
            const drift = Math.max(
              ...holding.flatMap((each) =>
                each.map((hand, index) => distance(hand, last[index] ?? [])),
              ),
            );
            const reach = Math.max(
              ...(held[0] ?? []).map((hand, index) => distance(hand, last[index] ?? [])),
            );
            // Non-vacuity: the bicycle turned from on its side to upright meanwhile.
            expect(crashShare(CRASH_LIFT_AT_SECONDS, false)).toBe(1);
            expect(crashShare(CRASH_LIFTED_SECONDS, false)).toBe(0);
            expect(holding.length).toBeGreaterThan(30);
            // Within 3 cm of their hold on saddle and bar all the way up —
            // without the clip's own hands they move 20 cm and more — and
            // within 8 cm of it as the lift starts.
            expect(drift, body).toBeLessThan(0.03);
            expect(reach, body).toBeLessThan(0.08);
            lines.push(
              `${body} ${(drift * 100).toFixed(1)} cm held, ${(reach * 100).toFixed(1)} cm reaching`,
            );
          }
          console.log(`#3022: the hands through the lift — ${lines.join('; ')}`);
        });

        it('keeps a hand on the bicycle from the lift until the rider is seated, the low hand never lifted off the bar — PR #4566', () => {
          const lines: string[] = [];
          for (const body of BODIES) {
            let loosest = { gap: -Infinity, at: 0 };
            let lifted = { gap: -Infinity, at: 0 };
            let letGo = 0;
            for (const seconds of GETTING_ON.filter(
              (t) => t >= CRASH_LIFT_AT_SECONDS + 0.1 - 1e-9 && t <= CRASH_SEATED_SECONDS + 1e-9,
            )) {
              drawn(riders, markerOf(seconds, 1, body));
              // A fall to the right: the saddle hand is the left, the bar hand the right.
              const saddle = leastGap(riders, body, 'wristL').worst;
              const bar = leastGap(riders, body, 'wristR').worst;
              const nearer = Math.min(saddle, bar);
              if (nearer > loosest.gap) loosest = { gap: nearer, at: seconds };
              if (bar > lifted.gap) lifted = { gap: bar, at: seconds };
              letGo = Math.max(letGo, saddle);
            }
            lines.push(
              `${body} the nearer hand at most ${(loosest.gap * 100).toFixed(1)} cm off it (${loosest.at.toFixed(2)} s), the bar hand at most ${(lifted.gap * 100).toFixed(1)} cm (${lifted.at.toFixed(2)} s)`,
            );
            // One hand or the other is on the bicycle at every sample…
            expect(loosest.gap, `${body} ${String(loosest.at)} s`).toBeLessThan(HOLDING_METRES);
            // …and the bar hand slides along the bar to its hood: it was lifted
            // 20 cm off the bar and set down again until the review of PR #4566.
            expect(lifted.gap, `${body} ${String(lifted.at)} s`).toBeLessThan(HOLDING_METRES);
            // Non-vacuity: the other hand does let go, on its way from the saddle to the bar.
            expect(letGo, body).toBeGreaterThan(0.05);
          }
          console.log(`#3022: a hand on the bicycle — ${lines.join('; ')}`);
        });

        it('moves no joint of either body, getting up and back on, faster than one and a half times its fastest fifth of a second — PR #4566', () => {
          const lines: string[] = [];
          for (const body of BODIES) {
            /** The fastest any of `names` moves between two samples from `from` to `to`, in metres a second. */
            const fastest = (
              from: number,
              to: number,
              names?: readonly string[],
            ): { speed: number; name: string; at: number } => {
              let peak = { speed: 0, name: '', at: from };
              let before = drawn(riders, markerOf(from, 1, body)).pose;
              const steps = Math.round((to - from) / STEP_SECONDS);
              for (let step = 1; step <= steps; step += 1) {
                const seconds = from + step * STEP_SECONDS;
                // Wholly the clip's, so what moves is the clip.
                expect(crashBodyShare(Math.min(seconds, CRASH_SEATED_SECONDS))).toBe(1);
                const now = drawn(riders, markerOf(seconds, 1, body)).pose;
                for (const name of names ?? now.keys()) {
                  const speed = distance(at(now, name), at(before, name)) / STEP_SECONDS;
                  if (speed > peak.speed) peak = { speed, name, at: seconds };
                }
                before = now;
              }
              return peak;
            };
            // Getting up and lifting the bicycle: the furthest any joint is
            // moved in a fifth of a second, as a speed — what the case above
            // prints, and what the eye follows.
            let earlier = 0;
            let before = drawn(riders, markerOf(CRASH_RISE_AT_SECONDS, 1, body)).pose;
            for (let t = CRASH_RISE_AT_SECONDS + 0.2; t < CRASH_LIFTED_SECONDS + 1e-9; t += 0.2) {
              const now = drawn(riders, markerOf(t, 1, body)).pose;
              for (const name of now.keys()) {
                earlier = Math.max(earlier, distance(at(now, name), at(before, name)) / 0.2);
              }
              before = now;
            }
            // Every joint, from the moment the rider starts to get up until
            // they are seated: the fastest any goes between two hundredths, the
            // harder measure of the two. A knee went 20 cm in one of them while
            // the rider sat up, an elbow 10 cm while they stooped, and the
            // swung leg's knee 10 cm, until the second review of PR #4566.
            const whole = fastest(CRASH_RISE_AT_SECONDS, CRASH_SEATED_SECONDS);
            // And the far leg's foot — the left, in a fall to the right — off
            // the road, over the saddle and down onto its pedal.
            const swing = fastest(CRASH_LIFTED_SECONDS, CRASH_SEATED_SECONDS, ['footL']);
            lines.push(
              `${body} ${whole.speed.toFixed(1)} m/s at the fastest (${whole.name}, ${whole.at.toFixed(2)} s), the far foot ${swing.speed.toFixed(1)} m/s over the saddle, ${earlier.toFixed(1)} m/s a fifth of a second`,
            );
            expect(earlier, body).toBeGreaterThan(1);
            expect(swing.speed, body).toBeGreaterThan(1);
            expect(swing.speed, body).toBeLessThanOrEqual(1.5 * earlier);
            expect(
              whole.speed,
              `${body} ${whole.name} ${whole.at.toFixed(2)} s`,
            ).toBeLessThanOrEqual(1.5 * earlier);
          }
          console.log(`#3022: the fastest a joint goes — ${lines.join('; ')}`);
        });
      });
    });

    describe('refuses a crash clip it could not sample', () => {
      const bones = ['root', 'pelvis', 'upperarm01.L'].map((name) => ({ name }));
      const times = [0, 1];
      /** A track by the file's own names, the clip's two moments unless said otherwise. */
      const track = (name: string, width: number, at = times) => ({
        name,
        times: at,
        values: Array.from({ length: at.length * width }, () => 0),
      });
      const whole = [track('root.position', 3), track('pelvis.quaternion', 4)];
      const readOf = async (
        tracks: typeof whole,
        clips = [{ name: REALISTIC_RIDER_CRASH_CLIP, tracks }],
      ) => {
        const { crashClipOf } = await import('./three-renderer');
        return () => crashClipOf(clips, bones);
      };

      it('reads a whole clip', async () => {
        const clip = (await readOf(whole))();
        expect(clip.root).toBe(0);
        expect(clip.turns[1]).toHaveLength(8);
      });
      it('wants the clip by its name', async () => {
        expect(await readOf(whole, [{ name: 'idle', tracks: whole }])).toThrow(
          'holds no crash clip',
        );
      });
      it('refuses a track that names no bone', async () => {
        expect(await readOf([...whole, track('tail.quaternion', 4)])).toThrow('which is no bone');
      });
      it('refuses a track timed apart from the rest', async () => {
        expect(await readOf([...whole, track('upperarm01.L.quaternion', 4, [0, 2])])).toThrow(
          'timed apart',
        );
      });
      it('refuses a property the clip may not move', async () => {
        expect(await readOf([...whole, track('pelvis.position', 3)])).toThrow('which it may not');
        expect(await readOf([...whole, track('pelvis.scale', 3)])).toThrow('which it may not');
      });
      it('refuses a clip with no root track, or none at all', async () => {
        expect(await readOf([track('pelvis.quaternion', 4)])).toThrow(
          'missing its times or its root',
        );
        expect(await readOf([])).toThrow('missing its times or its root');
      });
    });
  });

  it('#2494 — keeps each drawn hand on its grip as the bars turn, both ways, with the bicycle’s front turned the same', async () => {
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const bend = RIDER_HALF_WIDTH_METRES;
    const hoods = handPosition('hoods');
    // #5037: about the road bike's own steering axis, as its bars turn.
    type Turning = Parameters<typeof steeredPoint>[0];
    const turned = (point: Turning, steer: number): Turning =>
      steeredPoint(point, steer, { x: 0, y: 0, z: 0 }, AERO_STEERING_AXIS);
    /** The hands, in the bicycle's frame, with the bars turned by `steer`. */
    const handsAt = (steer: number): readonly (readonly number[])[] => {
      const marker = {
        kind: 'rider' as const,
        x: 0,
        y: 0,
        z: 0,
        headingX: 0,
        headingZ: 1,
        lean: 0,
        bodyLean: 0,
        pedalling: 0,
        crankAngle: 0,
        riding: ORDINARY,
        steer,
      };
      for (let frame = 0; frame < 90; frame += 1) {
        rideClock += 1 / 30;
        riders.place([{ ...marker, rideSeconds: rideClock }]);
      }
      return [
        inBicycle(riders, handOf(riders, 'wristL')),
        inBicycle(riders, handOf(riders, 'wristR')),
      ];
    };
    /**
     * Which way each hand lies, wrist to the middle of the drawn hand, as a
     * yaw in the bicycle's frame (zero straight ahead) — the hand's own line,
     * which the grip's position does not tell.
     */
    const lineYawsAt = (steer: number): readonly number[] => {
      const hands = handsAt(steer);
      const body = riders.bodies[0];
      if (body === undefined) throw new Error('no body');
      return (['wristL', 'wristR'] as const).map((name, index) => {
        const bone = body.skeleton.bones.find((each) => each.name === name);
        if (bone === undefined) throw new Error(`no bone ${name}`);
        const wrist = inBicycle(riders, bone.getWorldPosition(body.position.clone()).toArray());
        const hand = hands[index] ?? [];
        return Math.atan2((hand[0] ?? 0) - (wrist[0] ?? 0), (hand[2] ?? 0) - (wrist[2] ?? 0));
      });
    };
    const straight = handsAt(0);
    let worst = 0;
    let moved = 0;
    for (const steer of [MAXIMUM_STEER_RADIANS, -MAXIMUM_STEER_RADIANS / 2]) {
      const hands = handsAt(steer);
      for (const [index, side] of [1, -1].entries()) {
        const grip = turned({ x: side * bend, y: hoods.y, z: hoods.z }, steer);
        const hand = hands[index] ?? [];
        worst = Math.max(worst, distance(hand, [grip.x, grip.y, grip.z]));
        moved = Math.max(moved, distance(hand, straight[index] ?? []));
      }
      // The paint and the parts are told the same steer, for the shader.
      const bicycle = riders.bicycleIn(0);
      for (const mesh of [bicycle.paint, bicycle.parts]) {
        expect(mesh.geometry.getAttribute('oylRiderInstance').getX(bicycle.at)).toBeCloseTo(
          steer,
          6,
        );
      }
    }
    // The hand's own line turns with the bars, by what the shader gives the
    // bar: the line from the grip to the point `handDown` ahead and below it.
    // A hand tip left unturned, or the old unturned line, keeps it at the
    // straight line's yaw and fails here.
    const lines = lineYawsAt(0);
    const down = (20 * Math.PI) / 180;
    for (const steer of [MAXIMUM_STEER_RADIANS, -MAXIMUM_STEER_RADIANS / 2]) {
      const turnedLines = lineYawsAt(steer);
      for (const [index, side] of [1, -1].entries()) {
        const held = { x: side * bend, y: hoods.y, z: hoods.z };
        const grip = turned(held, steer);
        const tip = turned(
          { x: held.x, y: held.y - Math.sin(down), z: held.z + Math.cos(down) },
          steer,
        );
        const expected = Math.atan2(tip.x - grip.x, tip.z - grip.z);
        const measured = (turnedLines[index] ?? 0) - (lines[index] ?? 0);
        console.log(`#2494: hand line yaw ${measured.toFixed(3)} against ${expected.toFixed(3)}`);
        expect(Math.abs(expected)).toBeGreaterThan(Math.abs(steer) / 2);
        expect(Math.abs(measured - expected)).toBeLessThan(Math.abs(expected) / 2);
      }
    }
    console.log(
      `#2494: each hand's middle at most ${(worst * 1000).toFixed(1)} mm off its turned grip; ` +
        `the hands moved up to ${(moved * 100).toFixed(1)} cm with the bars`,
    );
    expect(moved).toBeGreaterThan(0.04);
    expect(worst).toBeLessThan(0.01);
  });
});

/**
 * The realistic riders' bike-shaped shadow — #626, from the real rider's own
 * silhouette. The shape is measured by how much of its own bounding rectangle
 * (along and across the bicycle) the covered region fills: a solid ellipse
 * fills π/4 of it, whatever its throw, and a bicycle's shadow — two wheels, a
 * frame triangle, a body, and the gaps between them — much less.
 *
 * ⚠️ **Not by its aspect, which #626's criterion named, and the table this
 * prints is why**: a cast shadow is long ALONG THE SUN'S THROW whatever casts
 * it, so the silhouette's and the round blob's aspects agree to within a few
 * tenths at every heading (1.1 : 1 against 1.0 : 1 with the sun abeam, 4.8 : 1
 * against 4.6 : 1 with it behind). An aspect gate would pass or fail with the
 * heading, never with the shape.
 */
describe('the realistic riders’ bike-shaped shadow — #626', () => {
  const HEADINGS = [0, 45, 90, 135, 180, 225, 270, 315];
  const ELEVATIONS = [55, 70];
  const STEP = 0.02;

  /** `world.ts`'s sun at an elevation: from its one azimuth, 225°. */
  function sunAt(elevationDegrees: number): { x: number; y: number; z: number } {
    const up = (elevationDegrees * Math.PI) / 180;
    const azimuth = (225 * Math.PI) / 180;
    return {
      x: -Math.cos(up) * Math.sin(azimuth),
      y: Math.sin(up),
      z: Math.cos(up) * Math.cos(azimuth),
    };
  }

  function riderFacing(degrees: number, kind: 'rider' | 'ghost' = 'rider') {
    const heading = (degrees * Math.PI) / 180;
    return {
      kind,
      x: 0,
      y: 0,
      z: 0,
      headingX: -Math.sin(heading),
      headingZ: Math.cos(heading),
      lean: 0,
      bodyLean: 0,
      pedalling: 0,
      rideSeconds: 0,
    } as const;
  }

  /** How much of its own bounding rectangle a covered set fills, and its aspect along the bicycle. */
  function shapeOf(
    covered: (across: number, along: number) => boolean,
    area: { acrossMin: number; acrossMax: number; alongMin: number; alongMax: number },
  ): { fill: number; aspect: number; squareMetres: number } {
    let count = 0;
    let [acrossLow, acrossHigh, alongLow, alongHigh] = [Infinity, -Infinity, Infinity, -Infinity];
    for (let a = area.acrossMin; a <= area.acrossMax; a += STEP) {
      for (let c = area.alongMin; c <= area.alongMax; c += STEP) {
        if (!covered(a, c)) continue;
        count += 1;
        acrossLow = Math.min(acrossLow, a);
        acrossHigh = Math.max(acrossHigh, a);
        alongLow = Math.min(alongLow, c);
        alongHigh = Math.max(alongHigh, c);
      }
    }
    const squareMetres = count * STEP * STEP;
    const box = (acrossHigh - acrossLow + STEP) * (alongHigh - alongLow + STEP);
    return {
      fill: count === 0 ? Number.NaN : squareMetres / box,
      aspect: silhouettes.coveredAspect(covered, area, STEP),
      squareMetres,
    };
  }

  let silhouettes: typeof import('./rider-silhouette');
  let shadows: typeof import('./contact-shadow');

  it('is made from the rider and the bicycle that are drawn: their length, their height and their width', async () => {
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const { BICYCLE_LENGTH_METRES, RIDER_HEIGHT_METRES } = await import('./bicycle');
    const silhouette = riders.silhouettes().day;
    const { zMin, zMax, height, reach } = silhouette.bounds;
    console.log(`#626: the side view spans ${JSON.stringify(silhouette.bounds)}`);
    // #4644: with the room round it that the shadow's softness spreads into.
    const top = height / (1 + SILHOUETTE_SOFTEN_PER_METRE);
    const length = zMax - zMin - 2 * top * SILHOUETTE_SOFTEN_PER_METRE;
    // Tyre to tyre, within a tyre's width of the bicycle's own length.
    expect(length).toBeGreaterThan(BICYCLE_LENGTH_METRES - 0.05);
    expect(length).toBeLessThan(BICYCLE_LENGTH_METRES + 0.1);
    // Up to the helmet, and across to the bars.
    expect(top).toBeGreaterThan(RIDER_HEIGHT_METRES - 0.15);
    // ⚠️ +0.2 until PR #2116's third pass sat the hoods' back up from 48° to
    // 58° (so the arm reaches the hood), which lifts the realistic helmet's
    // top to 1.74 m: still a seated rider's height.
    expect(top).toBeLessThan(RIDER_HEIGHT_METRES + 0.25);
    expect(reach).toBeGreaterThan(0.15);
    expect(reach).toBeLessThan(0.4);
    // The picture is a real share of itself: not empty, not solid.
    let covered = 0;
    for (let at = 0; at < silhouette.texels.length; at += 2)
      if (silhouette.texels[at]) covered += 1;
    const share = covered / (silhouette.texels.length / 2);
    expect(share).toBeGreaterThan(0.1);
    expect(share).toBeLessThan(0.6);
  }, 120_000);

  it('casts the shape of a bicycle at every heading, under both ends of the sun’s band — and the round blob does not', async () => {
    silhouettes = await import('./rider-silhouette');
    shadows = await import('./contact-shadow');
    const renderer = await loadedOn(TABLET);
    const riders = renderer.realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const silhouette = riders.silhouettes().day;
    const rows: string[] = [];
    for (const elevation of ELEVATIONS) {
      for (const heading of HEADINGS) {
        const sun = sunAt(elevation);
        const marker = riderFacing(heading);
        const thrown = { x: 0, z: 0 };
        expect(silhouettes.silhouetteThrow(marker, sun, thrown)).toBe(true);
        const area = silhouettes.silhouetteFootprint(silhouette, thrown, {
          acrossMin: 0,
          acrossMax: 0,
          alongMin: 0,
          alongMax: 0,
        });
        const cast = shapeOf(
          (a, c) => silhouettes.silhouetteCoverage(silhouette, thrown, a, c) > 0.5,
          area,
        );
        // THE CONTROL: the blob this replaces, under the same sun, covered
        // where it is at least half its middle's darkness, in its own frame.
        const blob = { x: 0, y: 0, z: 0, yaw: 0, halfAlong: 0, halfAcross: 0 };
        expect(shadows.placeContactShadow(marker, sun, blob)).toBe(true);
        const round = shapeOf(
          (a, c) => (a / blob.halfAcross) ** 2 + (c / blob.halfAlong) ** 2 <= 0.66 ** 2,
          {
            acrossMin: -blob.halfAcross,
            acrossMax: blob.halfAcross,
            alongMin: -blob.halfAlong,
            alongMax: blob.halfAlong,
          },
        );
        rows.push(
          `${String(elevation)}° sun, heading ${String(heading)}°: silhouette fills ` +
            `${cast.fill.toFixed(2)} (aspect ${cast.aspect.toFixed(2)}, ${cast.squareMetres.toFixed(2)} m²); ` +
            `blob ${round.fill.toFixed(2)} (aspect ${round.aspect.toFixed(2)})`,
        );
        expect(cast.fill).toBeLessThan(0.6);
        // Not a speck: a whole rider's shadow.
        expect(cast.squareMetres).toBeGreaterThan(0.3);
        expect(round.fill).toBeGreaterThan(0.7);
      }
    }
    console.log(`#626:\n${rows.join('\n')}`);
  }, 120_000);

  it('reads as few heights as it does and still draws what two hundred of them would — #4644', async () => {
    silhouettes = await import('./rider-silhouette');
    const riders = (await loadedOn(TABLET)).realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const { day, dusk } = riders.silhouettes();
    // And at dusk, where a point is cast on from a few centimetres of height,
    // from #4877's firm picture.
    for (const elevation of [DUSK_SUN_ELEVATION_DEGREES, 20, 35, ...ELEVATIONS]) {
      const silhouette = elevation === DUSK_SUN_ELEVATION_DEGREES ? dusk : day;
      let missed = 0;
      let points = 0;
      for (const heading of [0, 45, 90, 225]) {
        const thrown = { x: 0, z: 0 };
        silhouettes.silhouetteThrow(riderFacing(heading), sunAt(elevation), thrown);
        const area = silhouettes.silhouetteFootprint(silhouette, thrown, {
          acrossMin: 0,
          acrossMax: 0,
          alongMin: 0,
          alongMax: 0,
        });
        for (let across = area.acrossMin; across < area.acrossMax; across += 0.06) {
          for (let along = area.alongMin; along < area.alongMax; along += 0.06) {
            const whole = silhouettes.silhouetteCoverage(silhouette, thrown, across, along, 200);
            if (whole < 0.02) continue;
            points += 1;
            missed += whole - silhouettes.silhouetteCoverage(silhouette, thrown, across, along);
          }
        }
      }
      expect(points).toBeGreaterThan(500);
      expect(missed / points, `${String(elevation)} degrees`).toBeLessThan(0.04);
    }
  });

  it('keeps at dusk the solid shadow the owner approved, to a tenth — #4877', async () => {
    silhouettes = await import('./rider-silhouette');
    const riders = (await loadedOn(TABLET)).realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    const { day, dusk } = riders.silhouettes();
    const solid = (silhouette: typeof day, heading: number): number => {
      const thrown = { x: 0, z: 0 };
      silhouettes.silhouetteThrow(riderFacing(heading), sunAt(DUSK_SUN_ELEVATION_DEGREES), thrown);
      const area = silhouettes.silhouetteFootprint(silhouette, thrown, {
        acrossMin: 0,
        acrossMax: 0,
        alongMin: 0,
        alongMax: 0,
      });
      const step = 0.03;
      let points = 0;
      for (let across = area.acrossMin; across <= area.acrossMax; across += step) {
        for (let along = area.alongMin; along <= area.alongMax; along += step) {
          if (silhouettes.silhouetteCoverage(silhouette, thrown, across, along) > 0.9) points += 1;
        }
      }
      return points * step * step;
    };
    // #5026: and a wheel's shadow is no hoop: behind the rear hub, past the
    // frame, where its spokes alone stand, it covers what they do.
    // And so ahead of the front one, past the shoe.
    const { AERO_FRONT_HUB_Z, AERO_REAR_HUB_Z, wheelHaze } = await import('./aero-bike');
    for (const each of [day, dusk]) {
      for (const [hub, off] of [
        [AERO_REAR_HUB_Z, -0.15],
        [AERO_FRONT_HUB_Z, 0.2],
      ] as const) {
        const cast = silhouettes.silhouetteCoverage(each, { x: 1, z: 0 }, 0.34, hub + off, 200);
        expect(cast, String(hub)).toBeGreaterThan(0.6 * wheelHaze(Math.abs(off)));
        expect(cast, String(hub)).toBeLessThan(0.5);
      }
    }
    // The road more than 0.9 covered in the shadow approved on 2026-11-28,
    // measured the same way on `main` at d392e176f, by the rider's heading.
    // ⚠️ At 45° the sun is in line with the bicycle and that build drew 2.10 m²:
    // it spread 32 reads over the rider's whole height and missed about half of
    // its own shape. What it meant is here instead, its shape read 800 times.
    const APPROVED = [
      [0, 6.22],
      [45, 3.86],
      [90, 6.19],
      [135, 5.59],
      [180, 6.29],
    ] as const;
    const rows = APPROVED.map(([heading, approved]) => ({
      heading,
      share: solid(dusk, heading) / approved,
    }));
    console.log(`#4877: of the approved solid shadow, by heading: ${JSON.stringify(rows)}`);
    for (const { heading, share } of rows) {
      expect(share, `heading ${String(heading)}°`).toBeGreaterThan(0.9);
      expect(share, `heading ${String(heading)}°`).toBeLessThan(1.1);
    }
    // THE CONTROL, and the defect: the day's rim under the same sun keeps a third of it.
    expect(solid(day, 90) / 6.19).toBeLessThan(0.5);
  });

  it('casts none for the ghost, and none under a sun on the horizon', async () => {
    silhouettes = await import('./rider-silhouette');
    const thrown = { x: 7, z: 7 };
    expect(silhouettes.silhouetteThrow(riderFacing(0, 'ghost'), sunAt(60), thrown)).toBe(false);
    expect(silhouettes.silhouetteThrow(riderFacing(0), { x: 1, y: 0, z: 0 }, thrown)).toBe(false);
    expect(thrown).toEqual({ x: 7, z: 7 });
  });
});

describe('the generated trees, loaded and drawn through the product’s own path — #1283', () => {
  /** What this reads of an instanced mesh, without naming three (`three-seam.test.ts`). */
  interface DrawnMesh {
    readonly count: number;
    readonly instanceMatrix: { readonly array: ArrayLike<number> };
    readonly instanceColor: { readonly array: ArrayLike<number> } | null;
    readonly geometry: {
      readonly index: { readonly count: number } | null;
      getAttribute(name: string): { readonly array: ArrayLike<number>; readonly count: number };
      hasAttribute(name: string): boolean;
    };
    readonly material: {
      readonly name: string;
      readonly alphaTest: number;
      readonly vertexColors: boolean;
      readonly defines?: Readonly<Record<string, unknown>>;
      readonly uniforms?: Readonly<Record<string, { readonly value: unknown }>>;
      /** A strip's own shader, where the material is one this file wrote whole. */
      readonly fragmentShader?: string;
      onBeforeCompile(shader: unknown, renderer: unknown): void;
    };
  }

  /** A lit material's shaders after its `onBeforeCompile`, over every include this file's splices need. */
  function compiled(material: DrawnMesh['material']): {
    readonly vertex: string;
    readonly fragment: string;
    readonly uniforms: Record<string, { value: unknown }>;
  } {
    const shader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: [
        '#include <common>',
        '#include <uv_vertex>',
        '#include <color_vertex>',
        '#include <begin_vertex>',
        '#include <project_vertex>',
        '#include <fog_pars_vertex>',
        '#include <fog_vertex>',
      ].join('\n'),
      fragmentShader: [
        '#include <common>',
        '#include <map_pars_fragment>',
        '#include <normalmap_pars_fragment>',
        '#include <fog_pars_fragment>',
        '#include <clipping_planes_fragment>',
        '#include <map_fragment>',
        '#include <color_fragment>',
        '#include <alphamap_fragment>',
        '#include <alphatest_fragment>',
        '#include <roughnessmap_fragment>',
        '#include <normal_fragment_begin>',
        '#include <normal_fragment_maps>',
        '#include <lights_physical_fragment>',
        '#include <lights_fragment_end>',
        '#include <opaque_fragment>',
        '#include <fog_fragment>',
      ].join('\n'),
    };
    material.onBeforeCompile(shader, undefined);
    return {
      vertex: shader.vertexShader,
      fragment: shader.fragmentShader,
      uniforms: shader.uniforms,
    };
  }

  const POSE = {
    x: 0,
    y: 0,
    z: 0,
    headingX: 0,
    headingZ: 1,
    eyeRoadY: 0,
    targetRoadY: 0,
    targetAheadMetres: CAMERA_TARGET_AHEAD_METRES,
  };
  // Far first; with two full trees and four middle within reach of a mesh, the
  // six nearest are meshes and every one beyond is its impostor.
  const DISTANCES = [95, 85, 75, 65, 55, 45, 35, 25, 18, 10];
  const X = 12;

  /**
   * The generated trees of each kind — #1294: what #1283 holds of a generated
   * broadleaf is held of a generated fir, read back the same way.
   */
  const GENERATED = [
    ['tree-broadleaf', REALISTIC_BROADLEAVES.generated],
    ['tree-conifer', REALISTIC_CONIFERS.generated],
  ] as const;
  type TreeKind = (typeof GENERATED)[number][0];

  /** Ten trees of a kind down a verge, each variant in turn, nearest last. */
  const trees = (variants: number, kind: TreeKind) =>
    DISTANCES.map((z, at) => ({
      kind,
      x: X,
      y: 0,
      z,
      rotation: 0,
      scale: 1,
      variant: at % variants,
    }));

  /** The z of every instance a mesh draws. */
  const drawnAt = (mesh: DrawnMesh | undefined): number[] =>
    mesh === undefined
      ? []
      : Array.from({ length: mesh.count }, (_, slot) =>
          Math.round(mesh.instanceMatrix.array[slot * 16 + 14] ?? Number.NaN),
        );

  it('loads the generated trees for a ride, and the scanned firs only when told to', async () => {
    expect(REALISTIC_TREES_DEFAULT).toBe('generated');
    for (const set of [undefined, ...REALISTIC_TREE_SETS]) {
      const renderer = await loadedOn(TABLET, set);
      const expected = realisticVegetation(set ?? REALISTIC_TREES_DEFAULT);
      const belt = renderer.realisticVegetationOfLoadedWorld();
      if (belt === undefined) throw new Error('no world is loaded');
      // One shape a model the set names, in its variant order — read off the
      // belt a view would build, so a set that loaded the other's files is seen.
      // #3252: and, after them, each species grown in code whose host the set
      // loaded — none where that tree is a scan.
      const loadedNames = new Set(
        REALISTIC_VEGETATION_KINDS.flatMap((kind) => expected[kind].map((model) => model.name)),
      );
      // #3322: the grown species' maps are fetched only where a species of
      // this set's trees wears them — the atlas always, a bark only with the
      // tree it is for. A spruce is hosted by a generated fir.
      const asked = grownMapFiles().filter((file) =>
        texturesAsked.some((url) => url.endsWith(`/${file}`)),
      );
      const worn = GROWN_SPECIES.filter((species) => loadedNames.has(species.host)).flatMap(
        (species) => {
          const bark = GROWN_WEAR[species.id]?.bark;
          return bark === undefined ? [] : Object.values(REALISTIC_GROWN_BARK[bark]);
        },
      );
      expect([...asked].sort(), String(set)).toEqual(
        [...Object.values(REALISTIC_GROWN_LEAVES), ...worn].sort(),
      );
      // #4640: no setting plants a tree grown in code, so no bark is asked
      // for with either set — the spruce's was, with the generated firs.
      expect(plantedGrownMapFiles()).toEqual(Object.values(REALISTIC_GROWN_LEAVES));
      expect(asked.includes(REALISTIC_GROWN_BARK.spruce.colour), String(set)).toBe(false);
      const barks = new Set<object>();
      for (const kind of REALISTIC_VEGETATION_KINDS) {
        const grown = GROWN_SPECIES.filter(
          (species) => species.kind === kind && loadedNames.has(species.host),
        );
        const full = belt.levelsOf(kind).full as unknown as readonly (readonly DrawnMesh[])[];
        expect(full, `${String(set)} ${kind}`).toHaveLength(expected[kind].length + grown.length);
        // Each grown species through the product's own load: one draw a
        // level, and exactly the triangles its numbers make.
        grown.forEach((species, at) => {
          const meshes = full[expected[kind].length + at] ?? [];
          expect(meshes, species.id).toHaveLength(1);
          expect((meshes[0]?.geometry.index?.count ?? 0) / 3, species.id).toBe(
            growTree(species).full.triangles,
          );
          // #3322, read back off what the GPU is handed: every leaf card's
          // coordinates lie in the species' own cell of the atlas and reach
          // its four edges, and the wood's layer reads the species' bark.
          const wear = GROWN_WEAR[species.id];
          if (wear === undefined) throw new Error(`${species.id}: wears nothing`);
          const { offset, repeat } = leafCellTransform(wear.leaf);
          const drawn = meshes[0] as unknown as {
            readonly geometry: {
              readonly getAttribute: (name: string) => { readonly array: ArrayLike<number> };
            };
            readonly material: {
              readonly map: {
                readonly source: object;
                readonly wrapS: number;
                readonly image: { readonly width: number };
              };
            };
          };
          const uv = drawn.geometry.getAttribute('uv').array;
          const layer = drawn.geometry.getAttribute('oylLayer').array;
          const bounds = [Infinity, Infinity, -Infinity, -Infinity];
          for (let vertex = 0; vertex < layer.length; vertex += 1) {
            if (layer[vertex] !== 1) continue;
            const [u, v] = [uv[vertex * 2] as number, uv[vertex * 2 + 1] as number];
            bounds[0] = Math.min(bounds[0] as number, u);
            bounds[1] = Math.min(bounds[1] as number, v);
            bounds[2] = Math.max(bounds[2] as number, u);
            bounds[3] = Math.max(bounds[3] as number, v);
          }
          [offset[0], offset[1], offset[0] + repeat[0], offset[1] + repeat[1]].forEach(
            (edge, which) => {
              expect(bounds[which], `${species.id} edge ${String(which)}`).toBeCloseTo(edge, 6);
            },
          );
          const hostKind = REALISTIC_VEGETATION_KINDS.find((each) =>
            expected[each].some((model) => model.name === species.host),
          );
          if (hostKind === undefined) throw new Error(`${species.id}: no host`);
          const hostFull = belt.levelsOf(hostKind).full as unknown as readonly (readonly {
            readonly material: { readonly map: { readonly source: object } };
          }[])[];
          const hostBark =
            hostFull[expected[hostKind].findIndex((model) => model.name === species.host)]?.[0]
              ?.material.map.source;
          expect(hostBark, species.id).toBeDefined();
          if (wear.bark === undefined) {
            // A bush keeps its host's bark: the same image, uploaded once.
            expect(drawn.material.map.source, species.id).toBe(hostBark);
          } else {
            expect(drawn.material.map.source, species.id).not.toBe(hostBark);
            expect(drawn.material.map.image.width, species.id).toBe(GROWN_BARK_PIXELS);
            // …and it repeats round the stem: 1000 is three's RepeatWrapping.
            expect(drawn.material.map.wrapS, species.id).toBe(1000);
            barks.add(drawn.material.map.source);
          }
        });
      }
      if (set === undefined || set === 'generated') {
        // #3322: four grown trees, four barks — until #4640, which plants
        // none of them: fifteen committed broadleaves and six conifers.
        expect(barks.size).toBe(0);
        expect(belt.levelsOf('tree-broadleaf').full).toHaveLength(15);
        expect(belt.levelsOf('tree-conifer').full).toHaveLength(6);
        // #4669: six scanned shrubs and the two grown, and six rocks.
        expect(belt.levelsOf('shrub').full).toHaveLength(8);
        expect(belt.levelsOf('rock').full).toHaveLength(6);
      }
      // And the triangles drawn are the committed files', variant by variant
      // — the broadleaves', and since #1294 the conifers', which differ
      // between the sets too.
      for (const kind of ['tree-broadleaf', 'tree-conifer'] as const) {
        const full = belt.levelsOf(kind).full as unknown as readonly (readonly DrawnMesh[])[];
        expected[kind].forEach((model, variant) => {
          const drawn = (full[variant] ?? []).reduce(
            (sum, mesh) => sum + (mesh.geometry.index?.count ?? 0) / 3,
            0,
          );
          expect(drawn, `${String(set)} ${model.name}`).toBe(
            modelFacts(join(PUBLIC, 'realistic', model.file)).triangles,
          );
        });
      }
      // Only the one set's textures are held: the other's are never fetched.
      // #5002: every tree's strip is a layer, and the strips of one size one texture:
      // the broadleaves' and the conifers', of either making.
      const models = renderer.realisticTextureReport().filter((each) => each.role === 'impostor');
      const trees = [...expected['tree-broadleaf'], ...expected['tree-conifer']];
      expect(models.reduce((sum, each) => sum + each.layers, 0)).toBe(trees.length);
      expect(models).toHaveLength(2);
    }
  }, 120_000);

  it.each(GENERATED)(
    'draws each generated %s at three levels, one draw call a level, and hands one over to the next',
    async (kind, generated) => {
      const renderer = await loadedOn(TABLET, 'generated');
      const belt = renderer.realisticVegetationOfLoadedWorld();
      if (belt === undefined) throw new Error('no world is loaded');
      const levels = belt.levelsOf(kind) as unknown as {
        readonly full: readonly (readonly DrawnMesh[])[];
        readonly middle: readonly (readonly DrawnMesh[] | undefined)[];
        readonly impostor: readonly (DrawnMesh | undefined)[];
      };
      const variants = generated.length;
      // #3252: the committed trees first, then the species grown in code.
      const grown = GROWN_SPECIES.filter((species) => species.kind === kind);
      expect(levels.full).toHaveLength(variants + grown.length);
      grown.forEach((species, at) => {
        const full = levels.full[variants + at] ?? [];
        const middle = levels.middle[variants + at] ?? [];
        // One call a level, the middle level in the full level's material,
        // and NO impostor mesh of its own: its far band is its host's.
        expect(full, species.id).toHaveLength(1);
        expect(middle, species.id).toHaveLength(1);
        expect(middle[0]?.material, species.id).toBe(full[0]?.material);
        expect(levels.impostor[variants + at], species.id).toBeUndefined();
        expect(renderer.materialLayers(full[0]?.material as never), species.id).toBe(2);
        expect((middle[0]?.geometry.index?.count ?? 0) / 3, species.id).toBe(
          growTree(species).middle?.triangles,
        );
      });
      generated.forEach((model, variant) => {
        const full = levels.full[variant] ?? [];
        const middle = levels.middle[variant] ?? [];
        // #639: bark and leaves are one material's two layers, so one call a level.
        expect(full, model.name).toHaveLength(1);
        expect(middle, model.name).toHaveLength(1);
        const [near] = full;
        const [mid] = middle;
        if (near === undefined || mid === undefined) throw new Error(`${model.name}: no mesh`);
        // #617: the middle level wears the full level's own material, maps and all.
        expect(mid.material).toBe(near.material);
        expect(renderer.materialLayers(near.material as never), model.name).toBe(2);
        // A leaf card is cut, and the baked occlusion is drawn.
        expect(near.material.alphaTest, model.name).toBeGreaterThan(0);
        expect(near.material.vertexColors, model.name).toBe(true);
        expect(near.geometry.hasAttribute('color'), model.name).toBe(true);
        expect(mid.geometry.hasAttribute('color'), model.name).toBe(true);
        // The middle level is a real level: under half the full one's triangles.
        expect((mid.geometry.index?.count ?? 0) * 2, model.name).toBeLessThan(
          near.geometry.index?.count ?? 0,
        );
      });

      // #4709: uploaded before a ride, both of its layers' pictures: three sees
      // the first layer's on the material, and the second's are the merge's own.
      const uploaded = new Set<unknown>();
      await renderer.texturesInTasks(
        { initTexture: (texture) => uploaded.add(texture) },
        { traverse: (visit: (each: unknown) => void) => visit(levels.full[0]?.[0]) } as never,
        () => false,
      );
      expect(uploaded.size).toBe(2 * 2);

      // #5002: one far mesh for the kind, whatever number of trees it has.
      expect(new Set(levels.impostor.filter((mesh) => mesh !== undefined)).size).toBe(1);

      const here = trees(variants, kind);
      belt.update(here, POSE);
      const at = (meshes: readonly (DrawnMesh | undefined)[]): number[] =>
        [...new Set(meshes)].flatMap(drawnAt).sort((a, b) => a - b);
      expect(at(levels.full.flat())).toEqual([10, 18]);
      expect(at(levels.middle.flatMap((meshes) => meshes ?? []))).toEqual([25, 35, 45, 55]);
      expect(at(levels.impostor)).toEqual([65, 75, 85, 95]);
      expect(treeSlots(REALISTIC_TREE_LEVELS)).toMatchObject({ full: 2, middle: 6 });
      // Each in the mesh of ITS shape: the tree at 10 m is the tenth, and
      // with no setting it is the wild's shape for its variant (#4640: which
      // is no longer the variant itself, there being more shapes than the
      // wild draws).
      const shape = shapeNameFor(kind, undefined, DISTANCES.indexOf(10) % variants);
      const nearest = generated.findIndex((model) => model.name === shape);
      expect(nearest).toBeGreaterThanOrEqual(0);
      expect(drawnAt(levels.full[nearest]?.[0])).toContain(10);
      // #5002: and far off each is drawn from its OWN layer of the kind's pictures.
      const far = levels.impostor.find((mesh) => mesh !== undefined);
      if (far === undefined) throw new Error('no far mesh');
      const layers = far.geometry.getAttribute(renderer.IMPOSTOR_LAYER);
      drawnAt(far).forEach((z, slot) => {
        const name = shapeNameFor(kind, undefined, DISTANCES.indexOf(z) % variants);
        expect(layers.array[slot], `${name} at ${String(z)} m`).toBe(
          generated.findIndex((each) => each.name === name),
        );
      });

      // Then the nearest gone and the rider nearer: two trees hand over, each
      // drawn at the level it leaves and the one it goes to.
      belt.update(
        here.filter(({ z }) => z !== 10),
        { ...POSE, z: 8 },
        1 / 30,
      );
      expect(at(levels.full.flat())).toEqual([18, 25]);
      expect(at(levels.middle.flatMap((meshes) => meshes ?? []))).toEqual([25, 35, 45, 55, 65]);
      expect(at(levels.impostor)).toEqual([65, 75, 85, 95]);
    },
    120_000,
  );

  it.each(GENERATED)(
    'teaches a generated %s the breeze, its seeded tint and the world’s sun, and grounds it under its trunk',
    async (kind, generated) => {
      const renderer = await loadedOn(TABLET, 'generated');
      const belt = renderer.realisticVegetationOfLoadedWorld();
      if (belt === undefined) throw new Error('no world is loaded');
      const levels = belt.levelsOf(kind) as unknown as {
        readonly full: readonly (readonly DrawnMesh[])[];
        readonly middle: readonly (readonly DrawnMesh[] | undefined)[];
        readonly impostor: readonly (DrawnMesh | undefined)[];
      };
      const variants = generated.length;
      // Non-vacuity for #1294: the conifers read here are the generated firs.
      expect(generated.every((model) => model.name.startsWith('generated_'))).toBe(true);
      belt.update(trees(variants, kind), POSE);

      generated.forEach((model, variant) => {
        const near = levels.full[variant]?.[0];
        const strip = levels.impostor[variant];
        if (near === undefined || strip === undefined) throw new Error(`${model.name}: no mesh`);

        // #630, the breeze: the meshes sway, the leaves by all of it and the
        // wood by its small share — bark is layer 0, as the file orders them.
        const mesh = compiled(near.material);
        expect(mesh.vertex, model.name).toContain('oylSwayWave(oylSwayPhase(');
        expect(mesh.uniforms['oylSwayLayer']?.value, model.name).toEqual([WOOD_SWAY_SHARE, 1]);
        expect(mesh.uniforms['oylWindTime'], model.name).toBeDefined();
        // #621, the seeded tint: read by the meshes' material and by the strip's.
        expect(renderer.readsInstanceTint(near.material as never), model.name).toBe(true);
        expect(mesh.fragment, model.name).toContain('oylTinted');
        // #1294: read AND applied — the function's own definition contains its
        // name, so the line above stayed green with the tint never multiplied
        // in (found by deleting that multiplication). The colour is tinted, from
        // the varying the vertex stage fills from the instance's own colour.
        expect(mesh.fragment, model.name).toContain(
          'diffuseColor.rgb = oylTinted(diffuseColor.rgb, vOylTint);',
        );
        expect(mesh.vertex, model.name).toContain('vOylTint = oylTintOf(instanceColor.z);');
        // And the far band's strip tints its own texel the same way.
        expect(strip.material.fragmentShader, model.name).toContain(
          'oylTinted(texel.rgb, vOylTint)',
        );
        // #617: and it keeps its half of the hand-over's dither, from the same
        // instance colour — a tree taught the tint alone would swap levels whole.
        expect(mesh.vertex, model.name).toContain('vOylKeep = instanceColor.xy;');
        // #630, the far band's light: the strip has its normals, and is relit by them.
        expect(strip.material.defines, model.name).toHaveProperty('OYL_LIT_IMPOSTOR');
        expect(strip.material.uniforms?.['stripNormals']?.value, model.name).toBeTruthy();
        expect(strip.material.uniforms?.['strip']?.value, model.name).toBeTruthy();
        expect(Number(strip.material.defines?.['FRAMES']), model.name).toBe(8);
        // #5002: its layer's quad is as tall as its OWN strip's frame.
        const facts = modelFacts(join(PUBLIC, 'realistic', model.file));
        const quads = strip.material.uniforms?.['oylTreeQuads']?.value as readonly {
          readonly y: number;
          readonly w: number;
        }[];
        expect(quads, model.name).toHaveLength(variants);
        expect(quads[variant]?.y, model.name).toBeCloseTo(
          Number(facts.extras['oyl_impostor_scale']),
          4,
        );
        expect(quads[variant]?.w, model.name).toBeCloseTo(
          Number(facts.extras['oyl_scan_height']),
          4,
        );

        // #620: the trunk stands on the model's own origin, which is where the
        // belt lays the blob — the lowest ring of the wood is centred on it.
        const positions = near.geometry.getAttribute('position');
        const layer = near.geometry.getAttribute('oylLayer');
        const height = Number(facts.extras['oyl_scan_height']);
        let [sumX, sumZ, foot] = [0, 0, 0];
        for (let vertex = 0; vertex < positions.count; vertex += 1) {
          if ((layer.array[vertex] ?? 1) !== 0) continue;
          if ((positions.array[vertex * 3 + 1] ?? Infinity) > height * 0.002) continue;
          sumX += positions.array[vertex * 3] ?? Number.NaN;
          sumZ += positions.array[vertex * 3 + 2] ?? Number.NaN;
          foot += 1;
        }
        expect(foot, model.name).toBeGreaterThanOrEqual(6);
        expect(Math.abs(sumX / foot), model.name).toBeLessThan(height * 0.01);
        expect(Math.abs(sumZ / foot), model.name).toBeLessThan(height * 0.01);
      });

      // #621: every instance, at every level, carries the tint of where it stands.
      const everyMesh = [
        ...levels.full.flat(),
        ...levels.middle.flatMap((meshes) => meshes ?? []),
        ...new Set(levels.impostor.filter((mesh): mesh is DrawnMesh => mesh !== undefined)),
      ];
      let written = 0;
      for (const mesh of everyMesh) {
        for (let slot = 0; slot < mesh.count; slot += 1) {
          const z = mesh.instanceMatrix.array[slot * 16 + 14] ?? Number.NaN;
          expect(mesh.instanceColor?.array[slot * 3 + 2], String(z)).toBe(
            Math.fround(packedInstanceTint(X, Math.round(z), FOLIAGE_TINT)),
          );
          written += 1;
        }
      }
      expect(written).toBe(DISTANCES.length);

      // #620: a ground blob under each tree drawn as a mesh, where it stands.
      const blobs = belt.grounded.casters.slice(0, belt.grounded.count);
      expect(blobs.map((blob) => blob.z).sort((a, b) => a - b)).toEqual([10, 18, 25, 35, 45, 55]);
      for (const blob of blobs) {
        expect(blob.x).toBe(X);
        expect(blob.round).toBe(true);
        expect(blob.halfAcross).toBeGreaterThan(0.5);
        // No wider than the tree itself is drawn: a broadleaf 4.4 m at most,
        // across, and a fir 7 m tall and about 4.1 m across.
        expect(blob.halfAcross).toBeLessThan(2.5);
        expect(blob.height).toBeGreaterThan(2);
      }

      // #4640, for #4682's shade: every committed tree lists itself in the
      // frame as the wild's do. Stood near, in a setting that plants it, it
      // is drawn in its OWN mesh and is the frame's one ground caster, where
      // it stands and as wide and tall as a tree.
      for (const [variant, model] of generated.entries()) {
        const planted = SCENERY_SETTINGS.flatMap((setting) =>
          [0, 1, 2, 3, 4, 5].map((slot) => ({ setting, slot })),
        ).find(({ setting, slot }) => shapeNameFor(kind, setting, slot) === model.name);
        if (planted === undefined) throw new Error(`${model.name}: no setting plants it`);
        belt.update(
          [
            {
              kind,
              x: X,
              y: 0,
              z: 10,
              rotation: 0,
              scale: 1,
              variant: planted.slot,
              setting: planted.setting,
            },
          ],
          POSE,
        );
        expect(drawnAt(levels.full[variant]?.[0]), model.name).toEqual([10]);
        const listed = belt.grounded.casters.slice(0, belt.grounded.count);
        expect(listed, model.name).toHaveLength(1);
        expect(listed[0]?.x, model.name).toBe(X);
        expect(listed[0]?.z, model.name).toBe(10);
        expect(listed[0]?.round, model.name).toBe(true);
        expect(listed[0]?.halfAcross ?? 0, model.name).toBeGreaterThan(0.5);
        expect(listed[0]?.height ?? 0, model.name).toBeGreaterThan(2);
      }
    },
    120_000,
  );

  /** What this reads of a fir mesh and its depth pre-pass — #1523. */
  interface PrepassedMesh extends DrawnMesh {
    readonly parent: unknown;
    readonly renderOrder: number;
    readonly visible: boolean;
    readonly children: readonly unknown[];
    readonly material: DrawnMesh['material'] & {
      depthFunc: number;
      readonly colorWrite: boolean;
      depthWrite: boolean;
      customProgramCacheKey(): string;
    };
    onBeforeRender(...args: unknown[]): void;
    onAfterRender(...args: unknown[]): void;
  }

  /** three's `LessEqualDepth` and `EqualDepth`, which this file may not import. */
  const LESS_EQUAL_DEPTH = 3;
  const EQUAL_DEPTH = 4;

  it('draws each fir mesh after a depth pre-pass of its own program, and no broadleaf — #1523', async () => {
    const renderer = await loadedOn(TABLET, 'generated');
    const belt = renderer.realisticVegetationOfLoadedWorld();
    if (belt === undefined) throw new Error('no world is loaded');
    const levelsOf = (kind: TreeKind) =>
      belt.levelsOf(kind) as unknown as {
        readonly full: readonly (readonly PrepassedMesh[])[];
        readonly middle: readonly (readonly PrepassedMesh[] | undefined)[];
      };
    const meshesOf = (kind: TreeKind): PrepassedMesh[] => {
      const levels = levelsOf(kind);
      return [...levels.full.flat(), ...levels.middle.flatMap((meshes) => meshes ?? [])];
    };
    const firs = meshesOf('tree-conifer');
    const prepasses = belt.depthPrepasses as unknown as readonly {
      readonly full: PrepassedMesh;
      readonly prepass: PrepassedMesh;
    }[];
    // One pre-pass for every conifer mesh at the full and the middle level —
    // six shapes since #4640, the pine among them, two levels — and none for
    // a broadleaf. (#3252: and a conifer grown in code, where one is planted.)
    const grownConifers = GROWN_SPECIES.filter((species) => species.kind === 'tree-conifer');
    expect(firs).toHaveLength(2 * (REALISTIC_CONIFERS.generated.length + grownConifers.length));
    expect(prepasses).toHaveLength(firs.length);
    prepasses.forEach((each, at) => expect(each.full).toBe(firs[at]));
    for (const broadleaf of meshesOf('tree-broadleaf')) expect(broadleaf.children).toEqual([]);

    for (const { full, prepass } of prepasses) {
      // Drawn with the mesh: its child, its instances, its geometry, and
      // ahead of it in three's order.
      expect(prepass.parent).toBe(full);
      expect(prepass.instanceMatrix).toBe(full.instanceMatrix);
      expect(prepass.instanceColor).toBe(full.instanceColor);
      expect(prepass.geometry).toBe(full.geometry);
      expect(prepass.renderOrder).toBeLessThan(full.renderOrder);
      expect(prepass.visible).toBe(true);
      // Writing depth and no colour, from the mesh's own program.
      expect(prepass.material).not.toBe(full.material);
      expect(prepass.material.colorWrite).toBe(false);
      expect(full.material.colorWrite).toBe(true);
      expect(prepass.material.customProgramCacheKey()).toBe(full.material.customProgramCacheKey());
      const own = compiled(full.material);
      const twin = compiled(prepass.material);
      expect(twin.fragment).toBe(own.fragment);
      expect(twin.vertex).toBe(own.vertex);
      // The one difference is the uniform: the pre-pass stops after the cut.
      // It cuts by three's own alpha test, before the tint, and returns.
      expect(own.fragment).toContain(
        [
          '#include <color_fragment>',
          'if ( oylDepthOnly ) {',
          '#include <alphatest_fragment>',
          '  gl_FragColor = vec4( 0.0 );',
          '  return;',
          '}',
          'diffuseColor.rgb = oylTinted(diffuseColor.rgb, vOylTint);',
        ].join('\n'),
      );
      expect(own.uniforms['oylDepthOnly']?.value).toBe(false);
      expect(twin.uniforms['oylDepthOnly']?.value).toBe(true);
    }

    // The pre-pass draws what its mesh draws, read at the moment it is drawn.
    belt.update(trees(REALISTIC_CONIFERS.generated.length, 'tree-conifer'), POSE);
    const drawn = prepasses.filter(({ full }) => full.count > 0);
    expect(drawn.length).toBeGreaterThan(1);
    for (const { full, prepass } of drawn) {
      prepass.onBeforeRender();
      expect(prepass.count).toBe(full.count);
    }

    // The mesh is drawn with the EQUAL test, and its material put back after.
    const each = drawn[0];
    if (each === undefined) throw new Error('no fir drawn');
    const material = each.full.material;
    const drawWith = (): number => {
      each.full.onBeforeRender();
      const during = material.depthFunc;
      const writing = material.depthWrite;
      each.full.onAfterRender();
      expect(material.depthFunc).toBe(LESS_EQUAL_DEPTH);
      expect(material.depthWrite).toBe(true);
      return during === EQUAL_DEPTH ? (writing ? -1 : EQUAL_DEPTH) : during;
    };
    expect(material.depthFunc).toBe(LESS_EQUAL_DEPTH);
    expect(material.depthWrite).toBe(true);
    // EQUAL and no depth write while drawn (-1 would mean it still wrote).
    expect(drawWith()).toBe(EQUAL_DEPTH);
    // Off: no pre-pass drawn and the mesh's own test, as before #1523.
    belt.setDepthPrepass('off');
    expect(prepasses.every(({ prepass }) => !prepass.visible)).toBe(true);
    expect(drawWith()).toBe(LESS_EQUAL_DEPTH);
    // The gate's control: the EQUAL test with no pre-pass drawn.
    belt.setDepthPrepass('unprepared');
    expect(prepasses.every(({ prepass }) => !prepass.visible)).toBe(true);
    expect(drawWith()).toBe(EQUAL_DEPTH);
    belt.setDepthPrepass('drawn');
    expect(prepasses.every(({ prepass }) => prepass.visible)).toBe(true);

    // And #619's order off keeps each pre-pass just ahead of its mesh.
    belt.setFoliageOrdered(false);
    for (const { full, prepass } of prepasses) {
      expect(full.renderOrder).toBe(0);
      expect(prepass.renderOrder).toBeLessThan(0);
    }
  }, 120_000);
});

describe('the mapped buildings’ blobs, through the drawing a view builds — #1657', () => {
  /** A sun straight overhead: no throw, so a blob's middle is its caster's. */
  const OVERHEAD: SunStyle = { x: 0, y: 1, z: 0, ambient: 0.4, direct: 0.6 };

  it('grounds the drawn mapped buildings in `groundScenery`, after the procedural blobs, and none with the lever off', async () => {
    // `RealisticDrawing.groundScenery` itself, not a copy of its steps
    // (`mapped-blobs.test.ts` runs the belts): the drawing a view builds from
    // the loaded world, handed #1581's mixed town as a ride's frame is, in the
    // order `ThreeGameView.render` calls it. Read back off the blob belt's own
    // mesh, which is what the GPU is handed.
    const renderer = await loadedOn(TABLET);
    const drawing = renderer.realisticDrawingOfLoadedWorld();
    if (drawing === undefined) throw new Error('no realistic world is loaded');
    try {
      const rung = REALISTIC_LADDER[0];
      if (rung === undefined) throw new Error('no realistic rung');
      drawing.setBudget(rung.scatterItems + rung.structureItems, rung.structureItems);
      const mixed = mixedTownFixture();
      const land = landClassMask(mixed.corridor);
      const buildings = mappedBuildingsOf(
        footprintPlans(mixed.corridor, land, mixed.profile, mixed.origin).plans,
      );
      const start = atStartLine(mixed.profile);
      const frame = sceneFrame({
        profile: mixed.profile,
        origin: mixed.origin,
        state: { ...start, ride: { ...start.ride, distance: metres(1_300) } },
        worldCorridor: mixed.corridor,
        landClass: land,
        mappedBuildings: buildings,
        structureItems: REALISTIC_STRUCTURE_ITEMS,
      });
      const draw = (setOut?: SceneFrame['setOut']): { count: number; matrices: number[] } => {
        drawing.updateMapped(frame.mappedBuildings, frame.scatter, frame.billboards.length);
        drawing.updateScenery(frame.scatter, frame.camera, 0);
        drawing.groundScenery(
          frame.scatter,
          frame.camera,
          frame.corridor,
          frame.terrain.mesh,
          OVERHEAD,
          setOut,
        );
        const mesh = drawing.grounding.mesh;
        return { count: mesh.count, matrices: Array.from(mesh.instanceMatrix.array) };
      };

      const grounded = draw();
      const mapped = drawing.mapped;
      if (mapped === undefined) throw new Error('the frame carried no mapped buildings');
      // Non-vacuity: the town is drawn, and some procedural scenery is grounded too.
      expect(mapped.stats.buildings).toBeGreaterThan(0);
      drawing.mappedBlobsShown(false);
      const off = draw();
      expect(off.count).toBeGreaterThan(0);
      // #4876: a route's own bench beside the rider has one more, after them all.
      const here = frame.corridor.centre.find(({ along }) => along > 1_305) as CorridorPoint;
      const bench = { kind: 'bench', x: here.x + 6, y: here.y, z: here.z, rotation: 0 } as const;
      const seated = draw([bench]);
      expect(seated.count).toBe(off.count + 1);
      expect(seated.matrices.slice(0, off.count * 16)).toEqual(
        off.matrices.slice(0, off.count * 16),
      );

      // One blob a drawn mapped building on the ground the frame built, after
      // the procedural ones. That ground starts at the corridor's first row,
      // behind the rider: a blob whose middle is behind it has nothing to lie
      // on (`GroundBlobBelt.update`'s rule, #620's), and none is drawn.
      const [first, second] = frame.corridor.centre;
      if (first === undefined || second === undefined) throw new Error('the frame has no road');
      const middles: { x: number; z: number }[] = [];
      for (let place = 0; ; place += 1) {
        const drawn = mapped.drawnAt(place);
        if (drawn === undefined) break;
        const rectangle = minimumAreaRectangle(buildings.plans[drawn.plan]!.footprint);
        const ahead =
          (rectangle.cx - first.x) * (second.x - first.x) +
          (rectangle.cz - first.z) * (second.z - first.z);
        if (ahead > 0) middles.push({ x: rectangle.cx, z: rectangle.cz });
      }
      expect(middles.length).toBeGreaterThan(mapped.stats.buildings / 2);
      expect(grounded.count - off.count).toBe(middles.length);
      // The procedural blobs keep their slots: the first `off.count` are the same.
      expect(grounded.matrices.slice(0, off.count * 16)).toEqual(
        off.matrices.slice(0, off.count * 16),
      );
      // And each added blob is its building's, at its footprint's rectangle.
      middles.forEach((middle, place) => {
        const m = (at: number): number => grounded.matrices[(off.count + place) * 16 + at]!;
        // The middle is lifted along the ground's normal (column 1).
        const x = m(12) - m(4) * GROUND_BLOB_LIFT_METRES;
        const z = m(14) - m(6) * GROUND_BLOB_LIFT_METRES;
        expect(Math.hypot(x - middle.x, z - middle.z)).toBeLessThan(0.01);
      });

      // Shown again, the same frame grounds them again.
      drawing.mappedBlobsShown(true);
      expect(draw().count).toBe(grounded.count);
    } finally {
      drawing.dispose();
    }
  }, 120_000);
});

describe('every set of mapped buildings is drawn in the one set of materials, by the one belt — #3107, #3119', () => {
  // An open-world ride plans the buildings round the rider again as it goes:
  // each plan is another `MappedBuildings`. Until #3119 the drawing built
  // another belt for each, its buffers allocated and uploaded whole inside
  // the frame the plan arrived on. Three sets are drawn once, here, through
  // the drawing a view builds, and the cases read what each was drawn by and
  // in: the second by the first's belt, and the third, whose cap the belt
  // cannot hold, by another. Two belts allocated, as before #3119: a belt's
  // buffers and the world's load are more than a case's time on a slow runner.
  let drawn:
    | {
        /** Whether the second set was drawn by the belt the first was, and the third. */
        readonly sameBelt: readonly boolean[];
        /** Whether each set was what the belt drew from after the frame that carried it. */
        readonly drewTheSetCarried: readonly boolean[];
        /** The plans the first two sets drew, as plan objects. */
        readonly plansDrawn: readonly (readonly unknown[])[];
        /** How many buildings each set drew. */
        readonly buildings: readonly number[];
        /** How many of the attributes the second set was drawn in, and of their arrays, the first was not. */
        readonly newAttributes: number;
        readonly newArrays: number;
        readonly attributes: number;
        /** For each attribute after the second set's refill: what it will upload, and what it holds, in floats. */
        readonly uploads: readonly { readonly count: number; readonly length: number }[];
        /** How many materials the first belt and the last drew in. */
        readonly materials: readonly number[];
        /** How many of the later sets' materials the first did not draw in. */
        readonly newMaterials: number;
        readonly disposed: () => number;
        readonly dispose: () => void;
      }
    | undefined;

  beforeAll(async () => {
    // The world's files, served as every case's `beforeEach` serves them: a
    // `beforeAll` runs before it.
    const whileServed = served();
    let renderer: Awaited<ReturnType<typeof loadedOn>>;
    try {
      renderer = await loadedOn(TABLET);
    } finally {
      for (const each of whileServed.reverse()) each();
    }
    const drawing = renderer.realisticDrawingOfLoadedWorld();
    if (drawing === undefined) throw new Error('no realistic world is loaded');
    const mixed = mixedTownFixture();
    const land = landClassMask(mixed.corridor);
    const { plans } = footprintPlans(mixed.corridor, land, mixed.profile, mixed.origin);
    const start = atStartLine(mixed.profile);
    const frame = sceneFrame({
      profile: mixed.profile,
      origin: mixed.origin,
      state: { ...start, ride: { ...start.ride, distance: metres(1_300) } },
      worldCorridor: mixed.corridor,
      landClass: land,
      mappedBuildings: mappedBuildingsOf(plans),
      structureItems: REALISTIC_STRUCTURE_ITEMS,
    });
    const carried = frame.mappedBuildings;
    if (carried === undefined) throw new Error('the frame carried no buildings');
    type Belt = NonNullable<typeof drawing.mapped>;
    /** What this reads off a belt's attribute: `three-seam.test.ts` keeps `three` to the renderer. */
    interface Attribute {
      readonly array: ArrayLike<number>;
      readonly updateRanges: readonly { readonly start: number; readonly count: number }[];
    }
    const beltOf = (): Belt => {
      const belt = drawing.mapped;
      if (belt === undefined) throw new Error('the drawing built no belt');
      return belt;
    };
    const materialsOf = (): Set<unknown> => {
      const belt = beltOf();
      const surfaces = belt.mesh.material;
      return new Set([
        ...(Array.isArray(surfaces) ? surfaces : [surfaces]),
        belt.modelMesh.material,
      ]);
    };
    const attributesOf = (): Attribute[] => {
      const belt = beltOf();
      return [
        ...Object.values(belt.mesh.geometry.attributes),
        ...Object.values(belt.modelMesh.geometry.attributes),
      ] as Attribute[];
    };
    // Read back as a consumer reads what is drawn: its places, through the set the belt holds.
    const plansOf = (): unknown[] => {
      const belt = beltOf();
      return belt.drawnPlans().map((index) => belt.buildings.plans[index]);
    };
    const carry = (buildings: ReturnType<typeof mappedBuildingsOf>): void => {
      drawing.updateMapped({ ...carried, buildings }, frame.scatter, frame.billboards.length);
    };
    const sets = [
      mappedBuildingsOf(plans),
      // The next plan: the same buildings in another order, so each is at
      // another place in the set, and a refill that read places in the set
      // before would draw others.
      mappedBuildingsOf([...plans].reverse()),
      // And a set indexed with a larger cap than the belt was built to hold
      // (#1638's city centre): drawn by another belt.
      mappedBuildingsOf(plans, MAPPED_BUILDING_MAX + 4),
    ] as const;
    carry(sets[0]);
    const first = beltOf();
    const before = materialsOf();
    const attributesBefore = attributesOf();
    const arraysBefore = new Set(attributesBefore.map((attribute) => attribute.array));
    const plansDrawn = [plansOf()];
    const buildings = [first.stats.buildings];
    const drewTheSetCarried = [first.buildings === sets[0]];
    let disposed = 0;
    for (const material of before) {
      (
        material as { addEventListener(type: 'dispose', listener: () => void): void }
      ).addEventListener('dispose', () => {
        disposed += 1;
      });
    }
    carry(sets[1]);
    const second = beltOf();
    const attributesAfter = attributesOf();
    plansDrawn.push(plansOf());
    buildings.push(second.stats.buildings);
    drewTheSetCarried.push(second.buildings === sets[1]);
    const uploads = attributesAfter.map((attribute) => ({
      count: attribute.updateRanges.reduce((sum, range) => sum + range.count, 0),
      length: attribute.array.length,
    }));
    const materialsSecond = materialsOf();
    carry(sets[2]);
    const third = beltOf();
    buildings.push(third.stats.buildings);
    drewTheSetCarried.push(third.buildings === sets[2]);
    // The same material objects, compared as such: a material holds its textures.
    const materialsThird = materialsOf();
    const after = new Set([...materialsSecond, ...materialsThird]);
    drawn = {
      sameBelt: [second === first, third === first],
      drewTheSetCarried,
      plansDrawn,
      buildings,
      newAttributes: attributesAfter.filter((attribute) => !attributesBefore.includes(attribute))
        .length,
      newArrays: attributesAfter.filter((attribute) => !arraysBefore.has(attribute.array)).length,
      attributes: attributesAfter.length,
      uploads,
      materials: [before.size, materialsThird.size],
      newMaterials: [...after].filter((material) => !before.has(material)).length,
      disposed: () => disposed,
      dispose: () => {
        drawing.dispose();
      },
    };
  });

  afterAll(() => {
    drawn?.dispose();
  });

  it('draws another set by the belt it has, in its buffers, uploading only what the refill wrote — #3119', () => {
    if (drawn === undefined) throw new Error('nothing was drawn');
    // One belt for the first two sets, each refill drawing from the set the
    // frame carried.
    expect(drawn.sameBelt[0]).toBe(true);
    expect(drawn.drewTheSetCarried).toStrictEqual([true, true, true]);
    // No buffer allocated: every attribute, and every array, is the first set's.
    expect(drawn.attributes).toBe(13);
    expect(drawn.newAttributes).toBe(0);
    expect(drawn.newArrays).toBe(0);
    // And what is uploaded is the range the refill wrote, not the buffer, as
    // three uploads an attribute it has not seen whole.
    expect(drawn.uploads.some(({ count }) => count > 0)).toBe(true);
    for (const { count, length } of drawn.uploads) expect(count).toBeLessThan(length / 2);
    // The same buildings drawn, read back through the new set's places.
    const [firstPlans = [], secondPlans = []] = drawn.plansDrawn;
    expect(firstPlans.length).toBeGreaterThan(0);
    expect(secondPlans.every((plan) => plan !== undefined)).toBe(true);
    expect(new Set(secondPlans)).toStrictEqual(new Set(firstPlans));
  });

  it('draws a set it cannot hold by another belt, and every set in the same materials, none of them disposed of', () => {
    if (drawn === undefined) throw new Error('nothing was drawn');
    expect(drawn.sameBelt[1]).toBe(false);
    for (const count of drawn.buildings) expect(count).toBeGreaterThan(0);
    expect(drawn.materials[0]).toBeGreaterThan(1);
    // Every set in the first's materials and no other, none of them disposed
    // of: three keeps their programs, and a new set of buildings links none.
    expect(drawn.materials[1]).toBe(drawn.materials[0]);
    expect(drawn.newMaterials).toBe(0);
    expect(drawn.disposed()).toBe(0);
  });
});

describe('the village models and the procedural belts, through the drawing a view builds — #1566', () => {
  it('holds the procedural structures to what the models leave of the structure term', async () => {
    const renderer = await loadedOn(TABLET);
    const drawing = renderer.realisticDrawingOfLoadedWorld();
    if (drawing === undefined) throw new Error('no realistic world is loaded');
    try {
      const profile = northRoute(20_000, () => 50);
      const seed = scatterSeed(profile);
      let village: Site | undefined;
      for (let index = 0; village === undefined && index < siteSpacing(profile).sites; index += 1) {
        const site = siteAt(profile, seed, index);
        if (site?.kind === 'village') village = site;
      }
      if (village === undefined) throw new Error('the route has no village');
      const start = atStartLine(profile);
      const frame = sceneFrame({
        profile,
        origin: corridorOrigin(profile),
        state: {
          ...start,
          ride: { ...start.ride, distance: metres(village.centre - village.half - 40) },
        },
        structureItems: REALISTIC_STRUCTURE_ITEMS,
      });
      // The control: with no model drawn, the belts draw every structure.
      drawing.setBudget(10_000, 6);
      drawing.updateScenery(frame.scatter, frame.camera, 0);
      expect(drawing.villageHouses.stats.houses).toBe(0);
      const every = drawing.structures.drawnItems;
      // The smallest term in which a model fits beside what no model stands
      // for. It is read off the frame, not written down: it moves with every
      // structure's price, and #1617's rounded hedge (274 triangles where the
      // box was 12) took it from 8 to 12 on this frame.
      let tightest = 0;
      for (
        let structureItems = 1;
        structureItems <= REALISTIC_STRUCTURE_ITEMS;
        structureItems += 1
      ) {
        drawing.setBudget(10_000, structureItems);
        drawing.updateScenery(frame.scatter, frame.camera, 0);
        if (drawing.villageHouses.stats.houses > 0) {
          tightest = structureItems;
          break;
        }
      }
      expect(tightest).toBeGreaterThan(0);
      expect(tightest + 7).toBeLessThanOrEqual(REALISTIC_STRUCTURE_ITEMS);
      // Terms the models take most of: the belts are held to what is left,
      // read back off the structure belts' own drawn count.
      for (const structureItems of [tightest, tightest + 3, tightest + 7]) {
        drawing.setBudget(10_000, structureItems);
        drawing.updateScenery(frame.scatter, frame.camera, 0);
        const modelled = drawing.villageHouses.stats;
        expect(modelled.houses).toBeGreaterThan(0);
        expect(Number.isFinite(modelled.procedural)).toBe(true);
        expect(modelled.procedural).toBeLessThan(every);
        expect(drawing.structures.drawnItems).toBe(modelled.procedural);
      }
    } finally {
      drawing.dispose();
    }
  }, 120_000);
});

/**
 * What a three view holds that this reads: the ground mesh, the mapped
 * buildings' belt and its house models' mesh, and the horizon ridge's colours.
 */
interface StagedView {
  readonly terrainMesh: { readonly material: unknown };
  readonly mappedBuildings:
    | {
        materialOf(surface: 'roof-tiles'): unknown;
        readonly modelMesh: { readonly material: unknown };
      }
    | undefined;
  readonly horizonColours: {
    readonly ridge: readonly [number, number, number];
    readonly ridgeFoot: readonly [number, number, number];
  };
}

describe('the route’s winter, staged by a view on the loaded world — #1623', () => {
  it('snows the realistic ground and roofs from the frame, and leaves the stylised world season-free', async () => {
    // `ThreeGameView.render` itself, on the loaded world: what `#stage` hands
    // the terrain, read back off the ground mesh's own material, and what it
    // writes for the roofs, read back through a mapped roof's own program as
    // three binds it. A 61° N town on 20 January lies under a full winter.
    const renderer = await loadedForAView();
    const town = mixedTownFixture(61);
    const land = landClassMask(town.corridor);
    const start = atStartLine(town.profile);
    const buildings = mappedBuildingsOf(
      footprintPlans(town.corridor, land, town.profile, town.origin).plans,
    );
    // A fresh frame for each draw, since a frame's ground is lent and the next
    // build reuses it, and built by the SAME module graph as the renderer
    // `loadedOn` imported fresh, whose terrain checks that lease.
    const scene = await import('./scene');
    const framed = (along = 1_300, groundCover = false): ReturnType<typeof sceneFrame> =>
      scene.sceneFrame({
        profile: town.profile,
        origin: town.origin,
        state: { ...start, ride: { ...start.ride, distance: metres(along) } },
        worldCorridor: town.corridor,
        landClass: land,
        mappedBuildings: buildings,
        structureItems: REALISTIC_STRUCTURE_ITEMS,
        groundCover,
      });
    const frame = framed();
    const on = (month: number, day: number): Season =>
      seasonOn(
        { year: 2026, month, day },
        routeHemisphere(town.profile),
        routeLatitudeMagnitude(town.profile),
        true,
      );
    const winter = on(1, 20);
    const summer = on(7, 15);
    // Non-vacuity: a full winter here, which whitens the ground and the roofs.
    expect(winter.nature.winter).toBe(1);
    expect(summer.nature.winter).toBe(0);
    const snowedGround = groundColourIn(frame.world, 1);
    expect(snowedGround).not.toBe(frame.world.groundColour);
    expect(roofSnowIn(frame.world, 1)).toBeGreaterThan(0.5);

    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    // `WebGLRenderer`'s animation loop, which a view never starts, is stopped
    // on `self` when it is disposed: Node has no frame clock to stop.
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    undo.push(() => vi.unstubAllGlobals());
    const realistic = renderer.threeGameRenderer.create(blindCanvas(), top);
    const stylised = renderer.threeGameRenderer.create(blindCanvas(), qualitySettings(0));
    try {
      expect(renderer.drawnWorldOf(realistic)).toBe('realistic');
      expect(renderer.drawnWorldOf(stylised)).toBe('stylised');
      const groundOf = (view: GameView): number =>
        (
          (view as unknown as StagedView).terrainMesh.material as { color: { getHex(): number } }
        ).color.getHex();
      // #1686: a mapped roof's, or the house models' beside it.
      const roofSnow = (of: 'mapped' | 'model' = 'mapped'): unknown => {
        const mapped = (realistic as unknown as StagedView).mappedBuildings;
        const roof = (
          of === 'mapped' ? mapped?.materialOf('roof-tiles') : mapped?.modelMesh.material
        ) as { onBeforeCompile(shader: unknown, renderer: unknown): void } | undefined;
        if (roof === undefined) throw new Error('the frame drew no mapped roof');
        const shader = {
          uniforms: {} as Record<string, { value: unknown } | undefined>,
          // The chunks the facade's splices anchor on, as three's own program holds them.
          vertexShader:
            '#include <common>\n#include <begin_vertex>\n#include <color_vertex>\n#include <fog_pars_vertex>\n#include <fog_vertex>',
          fragmentShader:
            '#include <common>\n#include <clipping_planes_fragment>\n#include <map_fragment>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <metalnessmap_fragment>\n#include <normal_fragment_begin>\n#include <normal_fragment_maps>\n#include <fog_pars_fragment>\n#include <fog_fragment>',
        };
        roof.onBeforeCompile(shader, undefined);
        return shader.uniforms['oylRoofSnow']?.value;
      };
      // #1692: the verge's slush, read back through the ground's own program;
      // #4710: and the ground's snow cover, through the same.
      const groundUniform = (view: GameView, name: string): unknown => {
        const ground = (view as unknown as StagedView).terrainMesh.material as {
          onBeforeCompile(shader: unknown, renderer: unknown): void;
        };
        const shader = {
          uniforms: {} as Record<string, { value: unknown } | undefined>,
          vertexShader:
            '#include <common>\n#include <fog_pars_vertex>\nvoid main() {\n#include <begin_vertex>\n#include <uv_vertex>\n#include <fog_vertex>\n}',
          fragmentShader:
            '#include <common>\n#include <normalmap_pars_fragment>\n#include <fog_pars_fragment>\nvoid main() {\n#include <map_fragment>\n#include <color_fragment>\n#include <alphamap_fragment>\n#include <normal_fragment_maps>\n#include <lights_fragment_end>\n#include <fog_fragment>\n}',
          defines: {},
        };
        ground.onBeforeCompile(shader, undefined);
        return shader.uniforms[name]?.value;
      };
      const vergeSlush = (view: GameView): unknown => groundUniform(view, 'oylVergeSlush');
      const groundSnow = (view: GameView): unknown => groundUniform(view, 'oylGroundSnow');

      /**
       * #1686: the ground the horizon ridge was hazed from, sRGB channels out of
       * 255, recovered from the ridge and the foot it leans toward by the share
       * the drawn world hazes it by.
       */
      const ridgeGroundOf = (view: GameView, share: number): readonly number[] => {
        const { ridge, ridgeFoot } = (view as unknown as StagedView).horizonColours;
        return ridge.map((channel, at) => {
          const linear = (channel - (ridgeFoot[at] as number) * share) / (1 - share);
          return 255 * (linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055);
        });
      };
      const channelsOf = (hex: number): readonly number[] => [
        (hex >> 16) & 0xff,
        (hex >> 8) & 0xff,
        hex & 0xff,
      ];
      const hazedFrom = (view: GameView, share: number, hex: number): void => {
        const recovered = ridgeGroundOf(view, share);
        channelsOf(hex).forEach((channel, at) => expect(recovered[at]).toBeCloseTo(channel, 2));
      };

      realistic.setSeason(winter);
      realistic.render(framed());
      expect(groundOf(realistic)).toBe(snowedGround);
      expect(roofSnow()).toBe(roofSnowIn(frame.world, 1));
      // #1686: the house models' roofs read the same snow, by the same uniform.
      expect(roofSnow('model')).toBe(roofSnowIn(frame.world, 1));
      // #1686: and the far ridge is hazed from the very ground the near mesh is drawn in.
      hazedFrom(realistic, REALISTIC_HORIZON_HAZE_SHARE, snowedGround);
      expect(vergeSlushIn(frame.world, 1)).toBeGreaterThan(0.5);
      expect(vergeSlush(realistic)).toBe(vergeSlushIn(frame.world, 1));
      // #5241: and how much of the ground is stone, which snow and season have no part in.
      const stony = (bareColour: number): unknown => {
        const of = framed();
        const { snow } = of.world;
        realistic.render({ ...of, world: { ...of.world, snow: { ...snow, bareColour } } });
        return groundUniform(realistic, 'oylStonyGround');
      };
      expect(stony(0x7a7468)).toBe(1);
      expect(stony(0x3f6b2e)).toBe(0);
      expect(stony(0x6f6f58)).toBeCloseTo(1, 9);
      expect(stony(0x6c7058)).toBeGreaterThan(0.3);
      expect(stony(0x6c7058)).toBeLessThan(0.8);
      realistic.render(framed());
      // #4710: and the ground's photograph is told the same snow the colour was mixed by.
      expect(snowCoverIn(frame.world, 1)).toBeGreaterThan(0.5);
      expect(groundSnow(realistic)).toBe(snowCoverIn(frame.world, 1));

      // #4759: part of it lies in patches, laid by the ground's program: it is
      // handed the line for this day's cover and the ground's bare colour, and
      // is built with them; a day of all of it, or of none, is not.
      const patchy = (): boolean =>
        Object.hasOwn(
          ((realistic as unknown as StagedView).terrainMesh.material as { defines?: object })
            .defines ?? {},
          'SNOW_PATCHES',
        );
      expect(snowCoverIn(frame.world, 1)).toBe(1);
      expect(patchy()).toBe(false);
      // #4837: what stands on the ground, a hedge, is told so too.
      expect(groundUniform(realistic, 'oylSnowOver')).toBe(0);
      const thaw = [on(2, 20), on(2, 25), on(3, 1), on(3, 5), on(3, 10)].find((season) => {
        const cover = snowCoverIn(frame.world, season.nature.winter);
        return cover > 0.2 && cover < 0.8;
      });
      if (thaw === undefined) throw new Error('no day of part snow on this route');
      const part = snowCoverIn(frame.world, thaw.nature.winter);
      realistic.setSeason(thaw);
      realistic.render(framed());
      expect(patchy()).toBe(true);
      expect(groundUniform(realistic, 'oylSnowLine')).toBe(snowLine(part));
      expect(groundUniform(realistic, 'oylSnowEven')).toBe(snowEven(part));
      expect(groundUniform(realistic, 'oylSnowOver')).toBe(1 / part);
      expect(groundUniform(realistic, 'oylSnowPixel')).toBeGreaterThan(0);
      // #4886: the grass between them is as dull as the trees over it are bare.
      expect((groundUniform(realistic, 'oylBareGround') as { getHex(): number }).getHex()).toBe(
        grassInSeason(frame.world.snow.bareColour, 0, leavesIn(thaw.nature).bare),
      );
      // And so do the plants beside the road, read back off the cards drawn:
      // each under the snow that lies where it stands, in the bare ground's
      // colour. Told the even cover, or the ground's mixed colour, they are
      // other cards and other tints.
      type Linear = { readonly r: number; readonly g: number; readonly b: number };
      const plantsOf = ({ r, g, b }: Linear, inPatches: boolean) => {
        if (planted.groundCover === undefined) throw new Error('the frame carries no plants');
        const cards = coverCards();
        writeCover(planted.groundCover.list, thaw.nature, part, [r, g, b], cards, inPatches);
        const count = cards.pieces.length;
        return { count, tints: [...cards.tint.subarray(0, count * 3)] };
      };
      // Where the town's edge has the most growing.
      const planted = framed(700, true);
      const told = vi.spyOn(renderer.GroundCoverBelt.prototype, 'update');
      undo.push(() => told.mockRestore());
      realistic.render(planted);
      const belt = told.mock.contexts.at(-1) as InstanceType<typeof renderer.GroundCoverBelt>;
      const drawn = {
        count: belt.mesh.count,
        tints: [...(belt.mesh.instanceColor?.array ?? [])].slice(0, belt.mesh.count * 3),
      };
      const bareColour = groundUniform(realistic, 'oylBareGround') as Linear;
      const mixed = ((realistic as unknown as StagedView).terrainMesh.material as { color: Linear })
        .color;
      expect(drawn.count).toBeGreaterThan(100);
      expect(drawn).toEqual(plantsOf(bareColour, true));
      expect(plantsOf(bareColour, false).count).not.toBe(drawn.count);
      expect(plantsOf(mixed, true).tints).not.toEqual(drawn.tints);
      realistic.setSeason(winter);
      realistic.render(framed());
      expect(patchy()).toBe(false);
      expect(groundUniform(realistic, 'oylSnowOver')).toBe(0);

      // #4865: in autumn the ground turns, and the plants beside the road are
      // told the ground they stand on; and it is the season's, over with it.
      const autumn = on(10, 20);
      expect(autumn.nature.autumn).toBeGreaterThan(0.5);
      expect(snowCoverIn(frame.world, autumn.nature.winter)).toBe(0);
      realistic.setSeason(autumn);
      realistic.render(framed(700, true));
      const turned = grassInSeason(frame.world.groundColour, autumn.nature.autumn, 0);
      expect(turned).not.toBe(frame.world.groundColour);
      expect(groundOf(realistic)).toBe(turned);
      expect(told.mock.calls.at(-1)?.[4]).toBe(turned);
      // Under all the snow there is no grass to turn, whatever is left of the autumn.
      realistic.setSeason({ ...winter, nature: { autumn: 1, winter: 1 } });
      realistic.render(framed());
      expect(groundOf(realistic)).toBe(snowedGround);
      // And under part of it, the bare places' has.
      realistic.setSeason({ ...thaw, nature: { ...thaw.nature, autumn: 1 } });
      realistic.render(framed());
      expect((groundUniform(realistic, 'oylBareGround') as { getHex(): number }).getHex()).toBe(
        grassInSeason(frame.world.snow.bareColour, 1, leavesIn(thaw.nature).bare),
      );
      stylised.setSeason(autumn);
      stylised.render(framed());
      expect(groundOf(stylised)).toBe(frame.world.groundColour);
      realistic.setSeason(winter);
      realistic.render(framed());

      // The stylised world draws no season on the same snowy day: its own
      // ground, and the roofs' uniform, which both worlds share, back to 0.
      stylised.setSeason(winter);
      stylised.render(framed());
      expect(groundOf(stylised)).toBe(frame.world.groundColour);
      expect(roofSnow()).toBe(0);
      expect(roofSnow('model')).toBe(0);
      hazedFrom(stylised, renderer.HORIZON_HAZE_SHARE, frame.world.groundColour);
      expect(vergeSlush(realistic)).toBe(0);

      // #4723, from #4724's review: a day when the winter and the snow cover
      // DIFFER. On 20 January both are 1 here, so a ground told the winter in
      // the snow cover's place read the same. On 1 March the winter is 0.43
      // deep and the snow covers 0.35 of this town's ground.
      const thawing = on(3, 1);
      const thawingCover = snowCoverIn(frame.world, thawing.nature.winter);
      expect(thawingCover).toBeGreaterThan(0.2);
      expect(thawingCover).toBeLessThan(thawing.nature.winter - 0.05);
      realistic.setSeason(thawing);
      realistic.render(framed());
      expect(groundSnow(realistic)).toBe(thawingCover);

      // And the realistic world's summer is today's ground, with bare roofs.
      realistic.setSeason(summer);
      realistic.render(framed());
      expect(groundOf(realistic)).toBe(frame.world.groundColour);
      expect(roofSnow()).toBe(0);
      expect(roofSnow('model')).toBe(0);
      hazedFrom(realistic, REALISTIC_HORIZON_HAZE_SHARE, frame.world.groundColour);
      expect(vergeSlush(realistic)).toBe(0);
      expect(groundSnow(realistic)).toBe(0);

      // #4728: and how far down the near snow's grain is read, which the view
      // writes for its own drawing buffer and rung, through the same program.
      // The pictured frame first: 800 pixels tall, a rung with no bias.
      const grainLevels = (): unknown => groundUniform(realistic, 'oylSnowGrainLevels');
      realistic.resize(1280, 800);
      realistic.render(framed());
      expect(grainLevels()).toBe(SNOW_GRAIN_BLUR_LEVELS);
      // A display with a pixel ratio of 2: a buffer twice as tall, one level more.
      vi.stubGlobal('devicePixelRatio', 2);
      realistic.resize(1280, 800);
      realistic.render(framed());
      expect(grainLevels()).toBeCloseTo(SNOW_GRAIN_BLUR_LEVELS + 1, 12);
      // A rung at half the pixels with a bias of its own: back to the pictured
      // buffer, and the rung's level taken off what the program adds to it.
      realistic.setQuality({ ...top, renderScale: 0.5, textureLodBias: 1 });
      realistic.render(framed());
      expect(grainLevels()).toBeCloseTo(SNOW_GRAIN_BLUR_LEVELS - 1, 12);
      // An upright frame, whose lens is opened to a right angle: fewer levels.
      realistic.setQuality(top);
      realistic.resize(800, 1280);
      realistic.render(framed());
      expect(grainLevels()).toBeCloseTo(
        SNOW_GRAIN_BLUR_LEVELS + Math.log2((2 * 1280 * Math.tan((35 * Math.PI) / 180)) / 800),
        12,
      );
    } finally {
      stylised.destroy();
      realistic.destroy();
    }
  }, 120_000);
});

describe('the shade worked out on the device, baked by a view from the frames it draws — #4682', () => {
  it('bakes a window a piece a frame, hands the ground its textures, gives it up on the second rung down and its code up with the surface detail', async () => {
    // `ThreeGameView.render` itself, on the loaded world, as §"#1623" above
    // has it: nothing here calls `ShadeWindow.step` or `apply`. The world is
    // the one that case loaded (`loadedForAView`), so this pays for a view
    // and its frames. What the GPU then draws is `game.browser.spec.ts` §"#4682".
    const renderer = await loadedForAView();
    const town = mixedTownFixture(61);
    const land = landClassMask(town.corridor);
    const start = atStartLine(town.profile);
    const buildings = mappedBuildingsOf(
      footprintPlans(town.corridor, land, town.profile, town.origin).plans,
    );
    const scene = await import('./scene');
    const framed = (): ReturnType<typeof sceneFrame> =>
      scene.sceneFrame({
        profile: town.profile,
        origin: town.origin,
        state: { ...start, ride: { ...start.ride, distance: metres(1_300) } },
        worldCorridor: town.corridor,
        landClass: land,
        mappedBuildings: buildings,
        structureItems: REALISTIC_STRUCTURE_ITEMS,
      });
    const top = REALISTIC_LADDER[0];
    const last = REALISTIC_LADDER.at(-1);
    if (top === undefined || last === undefined) throw new Error('no realistic rung');
    // Non-vacuity: the last rung is the one without the surface detail.
    expect(top.surfaceDetail).toBe(true);
    expect(last.surfaceDetail).toBe(false);
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    undo.push(() => vi.unstubAllGlobals());
    const realistic = renderer.threeGameRenderer.create(blindCanvas(), top);
    const stylised = renderer.threeGameRenderer.create(blindCanvas(), qualitySettings(0));
    try {
      // The stylised world draws no shade and holds no window.
      expect(renderer.shadeWindowOf(stylised)).toBeUndefined();
      const shade = renderer.shadeWindowOf(realistic);
      if (shade === undefined) throw new Error('the realistic view holds no window of shade');
      /** The ground's own program, as three would compile it: its key and what it reads. */
      const ground = (): {
        key: string;
        uniforms: Record<string, { value: unknown } | undefined>;
      } => {
        const material = (realistic as unknown as StagedView).terrainMesh.material as {
          onBeforeCompile(shader: unknown, renderer: unknown): void;
          customProgramCacheKey(): string;
        };
        const shader = {
          uniforms: {} as Record<string, { value: unknown } | undefined>,
          vertexShader:
            '#include <common>\n#include <fog_pars_vertex>\nvoid main() {\n#include <begin_vertex>\n#include <uv_vertex>\n#include <fog_vertex>\n}',
          fragmentShader:
            '#include <common>\n#include <normalmap_pars_fragment>\n#include <fog_pars_fragment>\nvoid main() {\n#include <map_fragment>\n#include <color_fragment>\n#include <alphamap_fragment>\n#include <normal_fragment_maps>\n#include <lights_fragment_end>\n#include <fog_fragment>\n}',
          defines: {},
        };
        material.onBeforeCompile(shader, undefined);
        return { key: material.customProgramCacheKey(), uniforms: shader.uniforms };
      };

      // A piece a frame, and nothing shown until the eighth has made it whole.
      expect(shade.on).toBe(true);
      for (let frame = 1; frame < SHADE_PIECES.length; frame += 1) {
        realistic.render(framed());
        expect(shade.pieces, String(frame)).toBe(frame);
        expect(shade.schedule.shown, String(frame)).toBeUndefined();
        expect(ground().uniforms['oylShadeShare']?.value, String(frame)).toBe(0);
      }
      realistic.render(framed());
      expect(shade.pieces).toBe(SHADE_PIECES.length);
      expect(shade.schedule.bakes).toBe(1);
      const camera = framed().camera;
      expect(shade.schedule.shown?.centre).toEqual({ x: camera.x, y: camera.y, z: camera.z });
      // The town's own trees were cast, from the frame's own list.
      expect(shade.crowns.count).toBeGreaterThan(0);
      // And the ground's program is built with the shade and reads this window's sun texture.
      const shaded = ground();
      expect(shaded.key).toContain('|oyl-shade');
      expect(shade.sunTarget).toBeDefined();
      expect(shaded.uniforms['oylShadeSun']?.value).toBe(shade.sunTarget?.texture);
      expect(shaded.uniforms['oylShadeAbove']?.value).toBe(shade.aboveTarget?.texture);
      expect(shaded.uniforms['oylShadeShare']?.value).toBeGreaterThan(0);
      // A rider who has not moved bakes nothing more.
      realistic.render(framed());
      realistic.render(framed());
      expect(shade.pieces).toBe(SHADE_PIECES.length);
      /** The road's and the ground's program keys, as the scene's meshes hold them. */
      const keys = (): readonly string[] => renderer.realisticSurfaceKeysOf(realistic);
      expect(keys()).toHaveLength(2);
      for (const key of keys()) expect(key).toContain('|oyl-shade');

      // The owner's page's `-shade` lever, which changes nothing else: both
      // programs are built again without the shade, and the window is let go.
      const drawn = {
        groundBlend: true,
        roadWear: true,
        bounded: true,
        tarmacHue: true,
        variation: true,
      };
      renderer.realisticSurfacesOf(realistic, { ...drawn, shade: false });
      expect(shade.on).toBe(false);
      expect(shade.sunTarget).toBeUndefined();
      // A frame, as the keys are read off the meshes it dresses; it bakes nothing.
      realistic.render(framed());
      expect(shade.pieces).toBe(SHADE_PIECES.length);
      expect(keys()).toHaveLength(2);
      for (const key of keys()) {
        expect(key).not.toContain('oyl-shade');
        // Non-vacuity: still this rung's programs, the variation in them.
        expect(key).toMatch(/\|tone|\|varied/);
      }
      renderer.realisticSurfacesOf(realistic, { ...drawn, shade: true });
      expect(shade.on).toBe(true);
      // A window let go is baked again from its first piece.
      for (let frame = 0; frame < SHADE_PIECES.length; frame += 1) realistic.render(framed());
      expect(shade.pieces).toBe(2 * SHADE_PIECES.length);
      expect(shade.schedule.bakes).toBe(2);
      expect(keys()).toHaveLength(2);
      for (const key of keys()) expect(key).toContain('|oyl-shade');

      // The first rung down softens the picture and takes no light (#4933):
      // the window shown stays shown, and nothing is baked again for it.
      const softer = REALISTIC_LADDER[1];
      const second = REALISTIC_LADDER[2];
      if (softer === undefined || second === undefined) throw new Error('too few realistic rungs');
      expect(softer.renderScale).toBeLessThan(top.renderScale);
      const shown = shade.schedule.shown;
      expect(shown).toBeDefined();
      realistic.setQuality(softer);
      realistic.render(framed());
      expect(shade.on).toBe(true);
      expect(shade.schedule.shown).toBe(shown);
      expect(shade.pieces).toBe(2 * SHADE_PIECES.length);

      // The NEXT gives the shade up, before any of the world it
      // shades (`QualitySettings.deviceShade`), and builds nothing to do it:
      // no target and no bake, and the ground's own material still, the
      // shade's code in it reading one texel that says "no shade".
      // Non-vacuity: the rung the shade goes on is not the one the detail goes on.
      expect(top.deviceShade).toBe(true);
      expect(second.deviceShade).toBe(false);
      expect(second.surfaceDetail).toBe(true);
      const worn = (): unknown => (realistic as unknown as StagedView).terrainMesh.material;
      const before = worn();
      realistic.setQuality(second);
      expect(shade.on).toBe(false);
      expect(shade.sunTarget).toBeUndefined();
      expect(shade.aboveTarget).toBeUndefined();
      realistic.render(framed());
      realistic.render(framed());
      expect(shade.pieces).toBe(2 * SHADE_PIECES.length);
      expect(shade.schedule.shown).toBeUndefined();
      expect(worn()).toBe(before);
      expect(keys()).toHaveLength(2);
      for (const key of keys()) expect(key).toContain('|oyl-shade');
      const unshaded = ground();
      expect(unshaded.uniforms['oylShadeShare']?.value).toBe(0);
      const texel = unshaded.uniforms['oylShadeSun']?.value as {
        image: { width: number; height: number };
      };
      expect([texel.image.width, texel.image.height]).toEqual([1, 1]);
      expect(unshaded.uniforms['oylShadeAbove']?.value).toBe(texel);
      // And the top rung bakes it again from the first piece, the material still the same one.
      realistic.setQuality(top);
      expect(shade.on).toBe(true);
      for (let frame = 0; frame < SHADE_PIECES.length; frame += 1) realistic.render(framed());
      expect(shade.pieces).toBe(3 * SHADE_PIECES.length);
      expect(shade.schedule.bakes).toBe(3);
      expect(worn()).toBe(before);
      expect(ground().uniforms['oylShadeSun']?.value).toBe(shade.sunTarget?.texture);

      // The ladder's last rung gives the shade's code up with the surface
      // detail: no target, no bake, and a ground program with none of it.
      realistic.setQuality(last);
      expect(shade.on).toBe(false);
      expect(shade.sunTarget).toBeUndefined();
      realistic.render(framed());
      expect(shade.pieces).toBe(3 * SHADE_PIECES.length);
      expect(keys()).toHaveLength(2);
      for (const key of keys()) expect(key).not.toContain('oyl-shade');
      expect(ground().uniforms['oylShadeSun']).toBeUndefined();
      // And the top rung bakes again, from the first piece.
      realistic.setQuality(top);
      expect(shade.on).toBe(true);
      realistic.render(framed());
      expect(shade.pieces).toBe(3 * SHADE_PIECES.length + 1);
      for (const key of keys()) expect(key).toContain('|oyl-shade');
      expect(ground().uniforms['oylShadeShare']?.value).toBe(0);
    } finally {
      stylised.destroy();
      realistic.destroy();
    }
  });

  it('casts every building of the frame it bakes from: mapped, a village’s models, and its procedural structures', async () => {
    // The lists a VIEW hands its window (`RealisticDrawing.shadeScenery`).
    // This file is nightly: `shadeBoxLists`, which puts them together, is held
    // in the merge gate by `mapped-blobs.test.ts` §"#4682".
    const renderer = await loadedForAView();
    const town = mixedTownFixture(61);
    const land = landClassMask(town.corridor);
    const start = atStartLine(town.profile);
    const buildings = mappedBuildingsOf(
      footprintPlans(town.corridor, land, town.profile, town.origin).plans,
    );
    const scene = await import('./scene');
    const framed = (along: number, mapped: boolean): ReturnType<typeof sceneFrame> =>
      scene.sceneFrame({
        profile: town.profile,
        origin: town.origin,
        state: { ...start, ride: { ...start.ride, distance: metres(along) } },
        ...(mapped
          ? { worldCorridor: town.corridor, landClass: land, mappedBuildings: buildings }
          : {}),
        structureItems: REALISTIC_STRUCTURE_ITEMS,
      });
    const structuresIn = (frame: ReturnType<typeof sceneFrame>): number =>
      frame.scatter.filter((item) => Object.hasOwn(STRUCTURE_FOOTPRINTS, item.kind)).length;
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    undo.push(() => vi.unstubAllGlobals());
    const view = renderer.threeGameRenderer.create(blindCanvas(), top);
    try {
      const shade = renderer.shadeWindowOf(view);
      if (shade === undefined) throw new Error('the realistic view holds no window of shade');
      /** The boxes a new window's first piece, the one that gathers, takes from `frame`. */
      const gathered = (frame: ReturnType<typeof sceneFrame>): number => {
        shade.setOn(false);
        shade.setOn(true);
        const before = shade.pieces;
        view.render(frame);
        expect(shade.pieces).toBe(before + 1);
        return shade.boxes;
      };

      // On map data: every building the belt drew, and the structures beside them.
      const mapped = framed(1_300, true);
      const boxes = gathered(mapped);
      const drawn = renderer.mappedBuildingStatsOf(view)?.stats.buildings ?? 0;
      // Non-vacuity: both lists hold some, so neither can stand for the other.
      expect(drawn).toBeGreaterThan(0);
      expect(structuresIn(mapped)).toBeGreaterThan(0);
      expect(boxes).toBe(drawn + structuresIn(mapped));

      // Off it, in a village: every structure, a house model or its kind, and
      // none of the buildings the map drew before.
      const village = framed(2_300, false);
      expect(gathered(village)).toBe(structuresIn(village));
      // Non-vacuity: some are models, and some are not.
      const houses = renderer.villageHouseStatsOf(view)?.houses ?? 0;
      expect(houses).toBeGreaterThan(0);
      expect(houses).toBeLessThan(structuresIn(village));
    } finally {
      view.destroy();
    }
  });
});

describe('the committed broadleaves with their leaves down, on the loaded world — #4860', () => {
  /** What is read of a tree's mesh, without naming three (`three-seam.test.ts`). */
  interface TreeMesh {
    readonly geometry: {
      readonly index: {
        readonly array: ArrayLike<number>;
        readonly count: number;
        readonly version: number;
      };
      readonly drawRange: { readonly start: number; readonly count: number };
      getAttribute(name: 'oylLayer' | 'position'): {
        getX(at: number): number;
        getY(at: number): number;
        getZ(at: number): number;
      };
    };
    readonly count: number;
    readonly instanceMatrix: { readonly array: ArrayLike<number> };
    readonly material: {
      onBeforeCompile(shader: Program, renderer: undefined): void;
    } & Partial<Program>;
  }
  interface Program {
    readonly uniforms: Record<string, { value: unknown }>;
    vertexShader: string;
    fragmentShader: string;
  }
  /** Every place of three's own program these materials are spliced at. */
  const PROGRAM = {
    vertexShader: ['common', 'uv_vertex', 'color_vertex', 'begin_vertex', 'project_vertex'],
    fragmentShader: [
      ...['common', 'map_pars_fragment', 'normalmap_pars_fragment', 'clipping_planes_fragment'],
      ...['map_fragment', 'color_fragment', 'alphamap_fragment', 'alphatest_fragment'],
      ...['roughnessmap_fragment', 'normal_fragment_begin', 'normal_fragment_maps'],
      ...['lights_physical_fragment', 'lights_fragment_end', 'opaque_fragment'],
    ],
  };
  const included = (chunks: readonly string[], fog: readonly string[]): string =>
    [...chunks, ...fog].map((chunk) => `#include <${chunk}>`).join('\n');
  /** The program three is handed for a mesh, and what it binds. */
  const programOf = (mesh: TreeMesh | undefined): Program => {
    if (mesh === undefined) throw new Error('no such mesh');
    // A `ShaderMaterial` brings its own text and uniforms; three writes the others'.
    const own = mesh.material;
    const shader: Program = {
      uniforms: own.uniforms ?? {},
      vertexShader:
        own.vertexShader ?? included(PROGRAM.vertexShader, ['fog_pars_vertex', 'fog_vertex']),
      fragmentShader:
        own.fragmentShader ??
        included(PROGRAM.fragmentShader, ['fog_pars_fragment', 'fog_fragment']),
    };
    own.onBeforeCompile(shader, undefined);
    return shader;
  };
  const levelsOf = async (kind: 'tree-broadleaf' | 'tree-conifer') => {
    const renderer = await loadedForAView();
    const belt = renderer.realisticVegetationOfLoadedWorld();
    if (belt === undefined) throw new Error('no world is loaded');
    const { full, middle, impostor } = belt.levelsOf(kind) as unknown as {
      readonly full: readonly (readonly TreeMesh[])[];
      readonly middle: readonly (readonly TreeMesh[] | undefined)[];
      readonly impostor: readonly (TreeMesh | undefined)[];
    };
    return { renderer, belt, meshes: [...full, ...middle].flatMap((each) => each ?? []), impostor };
  };

  it('draws all of a tree’s wood and a third of its cards, and all of it in leaf', async () => {
    const { belt, meshes } = await levelsOf('tree-broadleaf');
    // Five species of three, at two levels.
    expect(meshes).toHaveLength(30);
    const drawn = ({ geometry }: TreeMesh) => {
      const { index, drawRange } = geometry;
      const layer = geometry.getAttribute('oylLayer');
      const last = Math.min(index.count, drawRange.start + drawRange.count);
      const seen = { wood: 0, leaves: 0 };
      const all = { wood: 0, leaves: 0 };
      for (let at = 0; at < index.count; at += 3) {
        // `GENERATED_MATERIALS`: the bark is the first layer.
        const part = layer.getX(index.array[at] as number) === 0 ? 'wood' : 'leaves';
        all[part] += 1;
        if (at < last) seen[part] += 1;
      }
      return { wood: seen.wood / all.wood, leaves: seen.leaves / all.leaves, count: all.leaves };
    };
    belt.setBare(1);
    for (const mesh of meshes) {
      const { wood, leaves, count } = drawn(mesh);
      expect(count).toBeGreaterThan(100);
      expect(wood).toBe(1);
      expect(leaves).toBeCloseTo(TWIG_CARDS, 2);
    }
    belt.setBare(0);
    for (const mesh of meshes) expect(drawn(mesh)).toMatchObject({ wood: 1, leaves: 1 });
  });

  it('draws a tree in leaf from the side the camera is on, by the nearest of the trees a mesh draws, and by its winter order with any leaf down — #4931', async () => {
    const { belt, meshes } = await levelsOf('tree-broadleaf');
    const tree = (z: number, rotation: number): ScatterItem => ({
      kind: 'tree-broadleaf',
      x: 1,
      y: 0,
      z,
      rotation,
      scale: 1,
      variant: 0,
    });
    /** How far toward the camera from its trunk the first and the last leaves drawn of a mesh's nearest tree are. */
    const toward = (mesh: TreeMesh): readonly [number, number] => {
      const { index } = mesh.geometry;
      const layer = mesh.geometry.getAttribute('oylLayer');
      const position = mesh.geometry.getAttribute('position');
      const { array } = mesh.instanceMatrix;
      const eye = { x: 0, z: -CAMERA_BEHIND_METRES };
      const nearest = Array.from({ length: mesh.count }, (_, each) => each * 16).toSorted(
        (a, b) => (array[a + 14] ?? NaN) - (array[b + 14] ?? NaN),
      )[0] as number;
      const of = (element: number): number => array[nearest + element] ?? NaN;
      const [dx, dz] = [eye.x - of(12), eye.z - of(14)];
      const leaves = Array.from({ length: index.count }, (_, slot) => index.array[slot] ?? NaN)
        .filter((vertex) => layer.getX(vertex) !== 0)
        .map((vertex) => {
          const [x, y, z] = [position.getX(vertex), position.getY(vertex), position.getZ(vertex)];
          const wx = of(0) * x + of(4) * y + of(8) * z;
          const wz = of(2) * x + of(6) * y + of(10) * z;
          return (wx * dx + wz * dz) / Math.hypot(dx, dz);
        });
      const mean = (some: readonly number[]): number =>
        some.reduce((sum, each) => sum + each, 0) / some.length;
      const tenth = Math.floor(leaves.length / 10);
      return [mean(leaves.slice(0, tenth)), mean(leaves.slice(-tenth))];
    };
    const POSE = {
      ...{ x: 0, y: 0, z: 0, headingX: 0, headingZ: 1, eyeRoadY: 0, targetRoadY: 0 },
      targetAheadMetres: CAMERA_TARGET_AHEAD_METRES,
    };
    /** The order a mesh is drawn in, as one word. */
    const orderOf = ({ geometry: { index } }: TreeMesh): string => Array.from(index.array).join();
    const orders = new Set<string>();
    const held = new Map<TreeMesh, { readonly order: string; readonly version: number }>();
    for (let turn = 0; turn < 8; turn += 1) {
      belt.setBare(0);
      // The further one turned the other way about, and drawn first or last.
      const trees = [tree(30, turn * 0.785 + Math.PI), tree(12, turn * 0.785)];
      belt.update(turn % 2 === 0 ? trees : trees.toReversed(), POSE);
      const seen = meshes.filter(({ count }) => count > 0);
      expect(seen.length).toBeGreaterThan(0);
      for (const mesh of seen) {
        const [first, last] = toward(mesh);
        expect(first, `turned ${String(turn)}`).toBeGreaterThan(0.5);
        expect(last, `turned ${String(turn)}`).toBeLessThan(-0.5);
        // An index three is not told of a change to is drawn as it was.
        const { version } = mesh.geometry.index;
        const before = held.get(mesh);
        if (before !== undefined)
          expect(version > before.version).toBe(before.order !== orderOf(mesh));
        held.set(mesh, { order: orderOf(mesh), version });
        orders.add(orderOf(mesh));
      }
    }
    // Four sides of each mesh that was drawn, and no fifth.
    expect(orders.size % 4).toBe(0);
    expect(orders.size).toBeGreaterThanOrEqual(4);
    belt.setBare(0.5);
    belt.update([tree(12, 0)], POSE);
    for (const mesh of meshes) expect(orders.has(orderOf(mesh))).toBe(false);
  });

  it('reads a tree’s leaves ahead of the branch between its layers, and names no gradients for them — #4931', async () => {
    const { meshes } = await levelsOf('tree-broadleaf');
    const { fragmentShader } = programOf(meshes[0]);
    for (const [name, leaves] of [
      ['oylLayerTexel', 'oylLayerMap1'],
      ['oylLayerNormalTexel', 'oylLayerNormalMap1'],
    ] as const) {
      const body = fragmentShader.split(`vec4 ${name}(vec2 uv) {`)[1]?.split('\n}\n')[0] ?? '';
      const read = body.indexOf(`vec4 oylOfCard = texture2D(${leaves}, uv);`);
      expect(read, name).toBeGreaterThan(0);
      // The first `if` of all is the one that hands a leaf its own.
      expect(body.indexOf('if ('), name).toBeGreaterThan(read);
      expect(body.slice(body.indexOf('if (')), name).toMatch(
        /^if \(oylAt == 1\) return oylOfCard;\n#endif/,
      );
      expect(body, name).toMatch(/#ifndef OYL_LEAVES_DOWN\s+vec4 oylOfCard/);
    }
  });

  it('frees the bare trees’ picture and the twigs with the rest of the world', async () => {
    const { renderer, impostor, meshes } = await levelsOf('tree-broadleaf');
    const textureOf = (mesh: TreeMesh | undefined, uniform: string) =>
      programOf(mesh).uniforms[uniform]?.value as {
        addEventListener(type: 'dispose', listener: () => void): void;
      };
    const freed = new Set<string>();
    textureOf(
      impostor.find((mesh) => mesh !== undefined),
      'oylBareTrees',
    ).addEventListener('dispose', () => freed.add('picture'));
    textureOf(meshes[0], 'oylTwigs').addEventListener('dispose', () => freed.add('twigs'));
    renderer.evictRealisticWorldFromGpu();
    expect([...freed].sort()).toEqual(['picture', 'twigs']);
  });
});

describe('a built-in route’s stored light, drawn by a view in place of the device’s — #4641', () => {
  it('turns to it once its files are in, bakes no window while it is drawn, turns back where the planting or a building is another, and gives it up with the shade', async () => {
    // As §"#4682" above: the view itself, on the world those cases loaded.
    const renderer = await loadedForAView();
    const town = mixedTownFixture(61);
    const land = landClassMask(town.corridor);
    const start = atStartLine(town.profile);
    const scene = await import('./scene');
    const { standingPlan, storedFile, storedSquare } = await import('./stored-light-testing');
    const { PLANT_MARK, standingMark } = await import('./light-witness');
    const { LIGHT_BLOCK_SQUARES: across, LIGHT_SQUARE_METRES: side } = await import('./light-file');
    const framed = (stored: StoredIndex | undefined): ReturnType<typeof sceneFrame> =>
      scene.sceneFrame({
        profile: town.profile,
        origin: town.origin,
        state: { ...start, ride: { ...start.ride, distance: metres(1_300) } },
        worldCorridor: town.corridor,
        landClass: land,
        structureItems: REALISTIC_STRUCTURE_ITEMS,
        storedShade: stored,
      });
    const plain = framed(undefined);
    const { x, z } = plain.camera;
    const blocks = [-1, 0, 1].flatMap((dz) =>
      [-1, 0, 1].map((dx) => ({
        bx: Math.floor(x / (across * side)) + dx,
        bz: Math.floor(z / (across * side)) + dz,
        bytes: 1,
        digest: '0123456789ab',
      })),
    );
    const index: StoredIndex = {
      route: 'somewhere',
      trees: 'leaf',
      sun: plain.world.sun,
      blocks,
    };
    const houses = plain.scatter.flatMap((item) => {
      const mark = standingMark(item);
      return mark === undefined ? [] : [{ x: item.x, z: item.z, mark }];
    });
    /** Every square of a block, with `plants` and this frame's houses in its witness, of a place with no mapped building. */
    const file = (bx: number, bz: number, plants: readonly { x: number; z: number }[]) =>
      storedFile(
        bx,
        bz,
        Array.from({ length: across ** 2 }, (_, at) => {
          const [ix, iz] = [bx * across + (at % across), bz * across + Math.floor(at / across)];
          const square = storedSquare(ix, iz, { sun: 15 });
          for (const each of [
            ...plants.map((plant) => ({ ...plant, mark: PLANT_MARK })),
            ...houses,
          ]) {
            const [column, row] = [each.x / side - ix, each.z / side - iz];
            if (column < 0 || row < 0 || column >= 1 || row >= 1) continue;
            square.planes.witness[Math.floor(row * 32) * 32 + Math.floor(column * 32)] = each.mark;
          }
          return square;
        }),
      );
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    undo.push(() => vi.unstubAllGlobals());
    undo.push(() => renderer.readsStoredWith());
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    /** A view that has drawn the ride until every file it asked for is in and drawn, or will not be. */
    const ridden = async (plants: readonly { x: number; z: number }[]) => {
      const came: Promise<unknown>[] = [];
      renderer.readsStoredWith((_, { bx, bz }) => {
        const bytes = Promise.resolve(file(bx, bz, plants));
        came.push(bytes);
        return bytes;
      });
      const view = renderer.threeGameRenderer.create(blindCanvas(), top);
      renderer.shadeBakedWhole(true);
      undo.push(() => renderer.shadeBakedWhole(false));
      const frame = framed(index);
      view.render(frame);
      expect(came.length).toBeGreaterThan(0);
      // The first frame, with no file here: the device's.
      expect(renderer.storedPlanOf(view)?.share).toEqual({ sky: 0, sun: 0 });
      expect(renderer.shadeWindowOf(view)?.schedule.bakes).toBe(1);
      await Promise.all(came);
      const plan = renderer.storedPlanOf(view);
      for (let turn = 0; turn < 500 && plan?.covers(frame.camera) !== true; turn += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1));
        view.render(frame);
      }
      expect(plan?.covers(frame.camera)).toBe(true);
      view.render(frame);
      return { view, frame };
    };

    // The plants the light was worked out for are the ones this frame draws.
    // A stone casts no shade worth storing (`castShade`), and is in no witness.
    const grown = new Set<string>(REALISTIC_VEGETATION_KINDS.filter((kind) => kind !== 'rock'));
    const trees = plain.scatter.filter((item) => grown.has(item.kind));
    expect(trees.length).toBeGreaterThan(10);
    const own = await ridden(trees);
    try {
      const plan = renderer.storedPlanOf(own.view);
      expect(plan?.share).toEqual({ sky: 1, sun: 1 });
      const shade = renderer.shadeWindowOf(own.view);
      const pieces = shade?.pieces;
      // Far enough that the device's window would be baked again: it is not.
      const on = { ...own.frame, camera: { ...own.frame.camera, x: x + 25 } };
      own.view.render(on);
      expect(shade?.pieces).toBe(pieces);
      // A building in the ride's plan that the light knows nothing of: the
      // device's, and the stored again without it. None is drawn: it is the
      // plan that is compared.
      renderer.mappedBuildingsShownOf(own.view, false);
      const buildings = mappedBuildingsOf([standingPlan(x + 60, z)]);
      own.view.render({ ...own.frame, mappedBuildings: { buildings, chunk: 0, x, z } });
      expect(plan?.covers(own.frame.camera)).toBe(false);
      expect(plan?.share.sky).toBeLessThan(1);
      own.view.render(own.frame);
      expect(plan?.covers(own.frame.camera)).toBe(true);
      // Off the stored light's route the same view draws the device's, at once.
      own.view.render({ ...own.frame, storedShade: undefined });
      expect(renderer.storedPlanOf(own.view)).toBeUndefined();
      // #4860: nor in winter, whose bare trees it was not worked out for: the
      // device draws their own thinner shade. In summer again, it is asked for again.
      own.view.render(own.frame);
      expect(renderer.storedPlanOf(own.view)).toBeDefined();
      own.view.setSeason({ holiday: undefined, nature: { autumn: 0, winter: 1 } });
      own.view.render(own.frame);
      expect(renderer.storedPlanOf(own.view)).toBeUndefined();
      // #4846: the set worked out for bare trees is drawn then, and in no
      // other season, nor while the leaves are coming or going.
      const bareSet = { ...own.frame, storedShade: { ...index, trees: 'bare' as const } };
      own.view.render(bareSet);
      expect(renderer.storedPlanOf(own.view)?.index.trees).toBe('bare');
      for (const winter of [0.15, 0]) {
        own.view.setSeason({ holiday: undefined, nature: { autumn: 0, winter } });
        own.view.render(bareSet);
        expect(renderer.storedPlanOf(own.view), String(winter)).toBeUndefined();
      }
      own.view.setSeason({ holiday: undefined, nature: { autumn: 0, winter: 1 } });
      // Far enough on for the next window to be baked.
      own.view.render({ ...own.frame, camera: { ...own.frame.camera, x: x + 50 } });
      const crowns = renderer.shadeWindowOf(own.view)?.crowns;
      expect(crowns?.casters.slice(0, crowns.count).some(({ strength }) => strength < 1)).toBe(
        true,
      );
      own.view.setSeason({ holiday: undefined, nature: { autumn: 0, winter: 0 } });
      // The rung without the shade reads neither.
      own.view.render(own.frame);
      own.view.setQuality({ ...top, deviceShade: false });
      own.view.render(own.frame);
      expect(renderer.storedPlanOf(own.view)).toBeUndefined();
    } finally {
      own.view.destroy();
    }

    // And another planting: every tree five metres off.
    const other = await ridden(trees.map((each) => ({ x: each.x + 5, z: each.z + 5 })));
    try {
      expect(renderer.storedPlanOf(other.view)?.share).toEqual({ sky: 0, sun: 0 });
    } finally {
      other.view.destroy();
    }
  });
});

describe('a ride’s own frame draws the rider the athlete chose — #2839, PR #2845’s review', () => {
  it('fetches her model from the frame `ThreeGameView.render` first draws her on, draws her in it from the next, and hands it to the next ride unasked', async () => {
    // The view's own `#stage` and the PRODUCT's loaders, on the loaded world:
    // nothing here calls `place`, `riderBodyOfWorld` or `addBody`. What a
    // ride then does about a failed load, a second ride and a ride that has
    // ended is held on the belt, in §"a frame that draws her asks for her
    // model", where it costs no world.
    const renderer = await loadedForAView();
    // The product's URL for a realistic file is under the build's base,
    // which is this file's served origin from here on.
    vi.stubEnv('BASE_URL', `${ORIGIN}/`);
    undo.push(() => vi.unstubAllEnvs());
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    undo.push(() => vi.unstubAllGlobals());
    // How many times the device is asked for her model.
    let asks = 0;
    const servedFetch = globalThis.fetch;
    globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url === `${ORIGIN}/realistic/${REALISTIC_RIDER_FEMALE}`) asks += 1;
      return servedFetch(input, init);
    };
    undo.push(() => {
      globalThis.fetch = servedFetch;
    });
    const profile = northRoute(2_000, () => 0);
    const start = atStartLine(profile);
    // Built by the SAME module graph as the renderer, whose terrain checks the frame's lease.
    const scene = await import('./scene');
    const framed = (riderBody?: 'female'): ReturnType<typeof sceneFrame> =>
      scene.sceneFrame({
        profile,
        origin: corridorOrigin(profile),
        state: start,
        ...(riderBody === undefined ? {} : { riderBody }),
      });
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const ride = (): {
      readonly view: GameView;
      readonly riders: InstanceType<Renderer['RealisticRiderBelt']>;
    } => {
      const view = renderer.threeGameRenderer.create(blindCanvas(), top);
      const riders = (
        view as unknown as {
          readonly realisticRiders: InstanceType<Renderer['RealisticRiderBelt']> | undefined;
        }
      ).realisticRiders;
      if (riders === undefined) throw new Error('the view built no realistic riders');
      return { view, riders };
    };

    const first = ride();
    try {
      expect(renderer.drawnWorldOf(first.view)).toBe('realistic');
      // The rider this view has always drawn: the default body, and no other asked for.
      first.view.render(framed());
      expect(shown(first.riders, 'male', 0)).toBe(true);
      expect(first.riders.hasBody('female')).toBe(false);
      expect(asks).toBe(0);

      // Her first frame: still a rider, in the default body, and her model on its way.
      first.view.render(framed('female'));
      expect(shown(first.riders, 'male', 0)).toBe(true);
      await vi.waitFor(() => {
        expect(first.riders.hasBody('female')).toBe(true);
      });

      // And from her next frame, her own.
      first.view.render(framed('female'));
      expect(shown(first.riders, 'female', 0)).toBe(true);
      expect(shown(first.riders, 'male', 0)).toBe(false);
      expect(asks).toBe(1);
    } finally {
      first.view.destroy();
    }

    // The next ride of the visit is a new view on the same world, which
    // hands it the model it already holds: the device is not asked again.
    const second = ride();
    try {
      second.view.render(framed('female'));
      await vi.waitFor(() => {
        expect(second.riders.hasBody('female')).toBe(true);
      });
      second.view.render(framed('female'));
      expect(shown(second.riders, 'female', 0)).toBe(true);
      expect(asks).toBe(1);
    } finally {
      second.view.destroy();
    }
  });
});

describe('the rider in Settings is the rider a ride draws — #5170', () => {
  /** What a texture is, by its bytes, and how it is read. */
  function wornBy(map: unknown): unknown {
    const texture = map as
      | {
          readonly colorSpace: string;
          readonly minFilter: number;
          readonly wrapS: number;
          readonly anisotropy: number;
          readonly mipmaps?: readonly { readonly data?: ArrayBufferView }[];
        }
      | null
      | undefined;
    if (texture === null || texture === undefined) return undefined;
    const data = texture.mipmaps?.[0]?.data;
    return [
      texture.colorSpace,
      texture.minFilter,
      texture.wrapS,
      texture.anisotropy,
      data === undefined
        ? undefined
        : createHash('sha256')
            .update(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
            .digest('hex'),
    ];
  }

  /** Every mesh a belt draws: its shape, its material, its maps, its instances and its bones. */
  function drawn(
    belt: InstanceType<Renderer['RealisticRiderBelt']>,
    body: 'female' | 'male',
  ): unknown[] {
    // The kit is a uniform of the body that is drawn, not on its mesh.
    const said: unknown[] = [belt.kitColoursOf(body)[0]?.toArray()];
    belt.group.updateWorldMatrix(true, true);
    belt.group.traverseVisible((node) => {
      const mesh = node as unknown as {
        readonly isMesh?: boolean;
        readonly name: string;
        readonly count?: number;
        readonly matrixWorld: { readonly elements: readonly number[] };
        readonly geometry: { readonly attributes: Record<string, { readonly count: number }> };
        readonly material: unknown;
        readonly instanceMatrix?: { readonly array: ArrayLike<number> };
        readonly instanceColor?: { readonly array: ArrayLike<number> } | null;
        readonly skeleton?: {
          readonly bones: readonly { readonly matrixWorld: { readonly elements: number[] } }[];
        };
      };
      if (mesh.isMesh !== true) return;
      const count = mesh.count ?? 1;
      const materials = [mesh.material].flat() as Record<string, unknown>[];
      said.push({
        name: mesh.name,
        vertices: mesh.geometry.attributes['position']?.count,
        place: [...mesh.matrixWorld.elements],
        instances: Array.from(mesh.instanceMatrix?.array ?? []).slice(0, count * 16),
        colours: Array.from(mesh.instanceColor?.array ?? []).slice(0, count * 3),
        bones: mesh.skeleton?.bones.map((bone) => [...bone.matrixWorld.elements]),
        materials: materials.map((material) => ({
          type: material['type'],
          colour: (material['color'] as { getHex?: () => number } | undefined)?.getHex?.(),
          roughness: material['roughness'],
          metalness: material['metalness'],
          side: material['side'],
          maps: ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap'].map((map) =>
            wornBy(material[map]),
          ),
        })),
      });
    });
    return said;
  }

  it('is in the same body, kit, paint and pose, over the same files, and asks for no others', async () => {
    const renderer = await loadedOn(TABLET);
    const { previewMarker, PREVIEW_FIRST_TURN } = await import('./rider-preview');
    const { riderKitFor } = await import('./bicycle');
    const { bicycleSchemeFor, realisticBicycleMaps, REALISTIC_RIDER_MAPS } =
      await import('./realistic-assets');
    const asked: string[] = [];
    const over = (): import('./three-renderer').RealisticLoaders => {
      const inner = renderer.compressedRealisticLoaders(device(TABLET), `${ORIGIN}/basis/`);
      const noting =
        <T>(load: (url: string) => Promise<T>) =>
        (url: string): Promise<T> => {
          asked.push(url.slice(url.lastIndexOf('/') + 1));
          return load(url);
        };
      return {
        model: noting(inner.model),
        texture: noting(inner.texture),
        sky: noting(inner.sky),
        dispose: inner.dispose,
      };
    };
    vi.stubEnv('BASE_URL', `${ORIGIN}/`);
    undo.push(() => vi.unstubAllEnvs());
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    undo.push(() => vi.unstubAllGlobals());
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const stage = new renderer.RiderPreviewScene(new renderer.RiderPreviewModels(over()));
    const seen = new Set<string>();
    for (const choice of [
      { body: undefined, kit: undefined, paint: undefined },
      { body: 'female', kit: 'purple', paint: 'black-green' },
      { body: 'male', kit: 'green', paint: 'white-green' },
    ] as const) {
      asked.length = 0;
      await expect(stage.show(choice)).resolves.toBe('realistic');
      const files = Object.values(realisticBicycleMaps(bicycleSchemeFor(choice.paint)));
      // Nothing but the rider's own files, and each no more than once.
      for (const file of asked) {
        expect([
          ...Object.values(REALISTIC_RIDER_MAPS),
          ...files,
          'rider.glb',
          REALISTIC_RIDER_FEMALE,
          'aero_bike.glb',
        ]).toContain(file);
      }
      expect(new Set(asked).size).toBe(asked.length);

      // A ride's own view, over the world a ride loads in that paint.
      await renderer.loadRealisticWorldPainted(choice.paint, undefined, over());
      const view = renderer.threeGameRenderer.create(blindCanvas(), top);
      try {
        const riders = (
          view as unknown as { readonly realisticRiders: typeof stage.belt | undefined }
        ).realisticRiders as InstanceType<Renderer['RealisticRiderBelt']>;
        const marker = previewMarker(PREVIEW_FIRST_TURN, choice);
        riders.setRiderKit(riderKitFor(choice.kit));
        riders.place([marker]);
        await vi.waitFor(() => {
          expect(riders.hasBody(choice.body ?? 'male')).toBe(true);
        });
        riders.place([marker]);
        const body = choice.body ?? 'male';
        const ridden = drawn(riders, body);
        // Non-vacuity: a body, a helmet and a bicycle, and not the choice before.
        expect(ridden.length).toBeGreaterThan(2);
        const said = JSON.stringify(ridden);
        expect(seen.has(said)).toBe(false);
        seen.add(said);
        expect(
          drawn(stage.belt as InstanceType<Renderer['RealisticRiderBelt']>, body),
          JSON.stringify(choice),
        ).toEqual(ridden);
      } finally {
        view.destroy();
      }
    }
    // A choice made again asks for nothing.
    asked.length = 0;
    await stage.show({ body: 'female', kit: 'green', paint: undefined });
    expect(asked).toEqual([]);
    stage.dispose();
  });

  it('frees its own copies on leaving, and never a texture a ride’s load has joined it in', async () => {
    vi.resetModules();
    const renderer = await import('./three-renderer');
    const { realisticUrl, REALISTIC_RIDER_MAPS } = await import('./realistic-assets');
    vi.stubEnv('BASE_URL', `${ORIGIN}/`);
    undo.push(() => vi.unstubAllEnvs());
    const loaders = (): import('./three-renderer').RealisticLoaders =>
      renderer.compressedRealisticLoaders(device(TABLET), `${ORIGIN}/basis/`);
    const mine = loaders();
    const handed: { dispose(): void; addEventListener(type: 'dispose', on: () => void): void }[] =
      [];
    const stage = new renderer.RiderPreviewScene(
      new renderer.RiderPreviewModels({
        ...mine,
        texture: async (url) => {
          const texture = await mine.texture(url);
          handed.push(texture);
          return texture;
        },
      }),
    );
    // Both ask at once, as a ride started while the picture still loads would.
    const showing = stage.show({ body: undefined, kit: undefined, paint: undefined });
    const ride = loaders();
    const [world, ridden] = await Promise.all([
      showing,
      ride.texture(realisticUrl(REALISTIC_RIDER_MAPS.colour)),
    ]);
    expect(world).toBe('realistic');
    // Non-vacuity: three did hand both the one texture.
    expect(handed).toContain(ridden);
    let freed = 0;
    ridden.addEventListener('dispose', () => {
      freed += 1;
    });
    const drawnWith: unknown[] = [];
    let copies = 0;
    stage.belt.group.traverse((node) => {
      const { material } = node as unknown as { readonly material?: unknown };
      for (const each of [material].flat() as ({ readonly map?: unknown } | undefined)[]) {
        const map = each?.map as (typeof handed)[number] | null | undefined;
        if (!map || drawnWith.includes(map)) continue;
        drawnWith.push(map);
        map.addEventListener('dispose', () => {
          copies += 1;
        });
      }
    });
    expect(drawnWith.length).toBeGreaterThan(1);
    expect(drawnWith).not.toContain(ridden);
    stage.dispose();
    await vi.waitFor(() => {
      expect(copies).toBeGreaterThanOrEqual(drawnWith.length);
    });
    expect(freed).toBe(0);
    ride.dispose?.();
  });

  it('is drawn in the open, whatever shade and light the last ride left behind, and puts those back', async () => {
    vi.resetModules();
    const renderer = await import('./three-renderer');
    vi.stubEnv('BASE_URL', `${ORIGIN}/`);
    undo.push(() => vi.unstubAllEnvs());
    const frames: (() => void)[] = [];
    vi.stubGlobal('requestAnimationFrame', (frame: () => void) => frames.push(frame));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    undo.push(() => vi.unstubAllGlobals());
    const loaders = (): import('./three-renderer').RealisticLoaders =>
      renderer.compressedRealisticLoaders(device(TABLET), `${ORIGIN}/basis/`);
    const choice = { body: undefined, kit: undefined, paint: undefined };

    // What a ride writes is module state: found through a rider's own material, as three hands it on.
    const stage = new renderer.RiderPreviewScene(new renderer.RiderPreviewModels(loaders()));
    await stage.show(choice);
    const include = (names: readonly string[]): string =>
      names.map((name) => `#include <${name}>`).join('\n');
    const uniforms: Record<string, { value: unknown }> = {};
    for (const material of (stage.belt as InstanceType<Renderer['RealisticRiderBelt']>).materials) {
      const shader = {
        uniforms: {},
        vertexShader: include([
          ...['common', 'fog_pars_vertex', 'beginnormal_vertex', 'uv_vertex', 'color_vertex'],
          ...['defaultnormal_vertex', 'begin_vertex', 'project_vertex', 'fog_vertex'],
        ]),
        fragmentShader: include([
          ...['common', 'fog_pars_fragment', 'clipping_planes_fragment', 'map_fragment'],
          ...['color_fragment', 'alphatest_fragment', 'roughnessmap_fragment'],
          ...['metalnessmap_fragment', 'normal_fragment_maps', 'emissivemap_fragment'],
          ...['lights_physical_fragment', 'lights_fragment_maps', 'lights_fragment_end'],
          ...['aomap_fragment'],
          ...['opaque_fragment', 'fog_fragment'],
        ]),
      };
      material.onBeforeCompile(shader as never, undefined as never);
      Object.assign(uniforms, shader.uniforms);
    }
    const left = { oylShadeShare: 0.7, oylShadeSun: {}, oylShadeAbove: {} };
    const before = new Map(Object.keys(left).map((name) => [name, uniforms[name]?.value]));
    for (const [name, value] of Object.entries(left)) {
      const uniform = uniforms[name];
      if (uniform === undefined) throw new Error(`the rider’s materials read no ${name}`);
      uniform.value = value;
    }
    const bounce = uniforms['oylBounceSun']?.value;
    expect(bounce).toBeDefined();

    const during: unknown[][] = [];
    const blind = blindWebGl2() as Record<string, (...args: unknown[]) => unknown>;
    const context = new Proxy(blind, {
      get(target, property): unknown {
        if (typeof property === 'string' && property.startsWith('draw')) {
          return () =>
            void during.push([
              ...Object.keys(left).map((name) => uniforms[name]?.value === before.get(name)),
              uniforms['oylBounceSun']?.value !== bounce,
            ]);
        }
        return Reflect.get(target, property, target);
      },
    });
    const canvas = { ...blindCanvas(), getContext: () => context } as unknown as HTMLCanvasElement;
    const picture = renderer.createRiderPreview(canvas, 'realistic', loaders());
    picture?.resize(300, 200, 1);
    await expect(picture?.show(choice)).resolves.toBe('realistic');
    // The room's own light is drawn while it is made; the picture is what is drawn in the frame.
    during.length = 0;
    for (const frame of frames) frame();
    expect(during.length).toBeGreaterThan(0);
    for (const each of during) expect(each).toEqual([true, true, true, true]);
    for (const [name, value] of Object.entries(left)) expect(uniforms[name]?.value).toBe(value);
    expect(uniforms['oylBounceSun']?.value).toBe(bounce);
    picture?.destroy();
    stage.dispose();
  });
});

describe('the village-square tree, in the realistic world: no depth pre-pass — #1627', () => {
  /** three's `LessEqualDepth`, which this file may not import. */
  const LESS_EQUAL_DEPTH = 3;

  it('draws the decoration belt with its own depth test, outside the firs’ pre-pass set, whatever `-fir-prepass` says', async () => {
    // The drawing a view builds from the loaded world, generated firs and
    // all, so the pre-pass the tree must stay out of exists here. The
    // stylised world builds none, and its `-fir-prepass` lever does nothing.
    const renderer = await loadedOn(TABLET, 'generated');
    const drawing = renderer.realisticDrawingOfLoadedWorld();
    if (drawing === undefined) throw new Error('no realistic world is loaded');
    try {
      const firs = drawing.vegetation.depthPrepasses;
      // Non-vacuity: this world draws firs after a pre-pass.
      expect(firs.length).toBeGreaterThan(0);
      const corner = plannerCornerRoute(150);
      const streets = streetsAt(corner, corridorOrigin(corner), 2, 0, corner.totalDistance);
      const anchor = streets[0]?.anchors[0];
      if (anchor === undefined) throw new Error('the fixture has no village');
      const belt = drawing.decorations;
      belt.update(streets, { x: anchor.x, z: anchor.z }, 'winter-lights', HOLIDAY_DECORATIONS);
      // Non-vacuity: the belt holds a tree.
      expect(belt.itemsDrawn(VILLAGE_TREE)).toBeGreaterThanOrEqual(1);
      const mesh = belt.mesh;
      const material = mesh.material as unknown as {
        depthFunc: number;
        depthWrite: boolean;
        readonly colorWrite: boolean;
        customProgramCacheKey(): string;
      };
      // Not one of the firs' meshes, nor wearing a material they or their
      // pre-passes wear.
      // Booleans, since a failing identity check would print a three mesh.
      expect(firs.some(({ full, prepass }) => full === mesh || prepass === mesh)).toBe(false);
      expect(
        firs.some(
          ({ full, prepass }) =>
            full.material === mesh.material || prepass.material === mesh.material,
        ),
      ).toBe(false);
      // No pre-pass child, no pre-pass program, and it writes its colour.
      expect(mesh.children.length).toBe(0);
      expect(material.customProgramCacheKey()).not.toContain('oyl-depth-prepass');
      expect(material.colorWrite).toBe(true);
      // Drawn with its own test, with the pre-pass on, off and the gate's
      // control alike: nothing the lever moves reaches the belt.
      for (const mode of ['drawn', 'off', 'unprepared'] as const) {
        drawing.vegetation.setDepthPrepass(mode);
        (mesh.onBeforeRender as () => void)();
        expect(material.depthFunc, mode).toBe(LESS_EQUAL_DEPTH);
        expect(material.depthWrite, mode).toBe(true);
        (mesh.onAfterRender as () => void)();
        expect(mesh.children.length, mode).toBe(0);
      }
    } finally {
      drawing.dispose();
    }
  }, 120_000);
});

describe('the downtown kit, loaded by the product’s own loader — #3334', () => {
  /**
   * The world, loaded once for the case below: the load is nearly all of its
   * cost, and a per-case timeout is banned (#1688). Served as every case's
   * `beforeEach` serves the files: a `beforeAll` runs before it.
   */
  let renderer: Renderer;
  beforeAll(async () => {
    const whileServed = served();
    try {
      renderer = await loadedOn(TABLET);
    } finally {
      for (const each of whileServed.reverse()) each();
    }
  });

  /** A ride through #4643's city as the drawing a view builds draws it, a frame at each of `alongs`. */
  function riddenThroughTheCity(
    alongs: readonly number[],
    rung: (typeof REALISTIC_LADDER)[number],
    each: (
      drawing: NonNullable<ReturnType<typeof renderer.realisticDrawingOfLoadedWorld>>,
      along: number,
    ) => void,
    billboards = 0,
  ): void {
    const drawing = renderer.realisticDrawingOfLoadedWorld();
    if (drawing === undefined) throw new Error('no realistic world is loaded');
    try {
      drawing.setRung(rung);
      drawing.setBudget(rung.scatterItems + rung.structureItems, rung.structureItems);
      const city = skylineFixture();
      const land = landClassMask(city.corridor);
      const mappedBuildings = mappedBuildingsOf(
        footprintPlans(city.corridor, land, city.profile, city.origin).plans,
      );
      const start = atStartLine(city.profile);
      for (const along of alongs) {
        const frame = sceneFrame({
          profile: city.profile,
          origin: city.origin,
          state: { ...start, ride: { ...start.ride, distance: metres(along) } },
          worldCorridor: city.corridor,
          landClass: land,
          mappedBuildings,
          structureItems: rung.structureItems,
        });
        drawing.updateMapped(
          frame.mappedBuildings,
          frame.scatter,
          billboards,
          undefined,
          frame.camera,
        );
        drawing.updateScenery(frame.scatter, frame.camera, 0);
        each(drawing, along);
      }
    } finally {
      drawing.dispose();
    }
  }

  it('draws the town in the distance in what the frame leaves of the structures’ own term, and takes nothing from it — #4643', () => {
    const [top] = REALISTIC_LADDER;
    if (top === undefined) throw new Error('no realistic rung');
    const alongs = Array.from({ length: 90 }, (_, at) => 300 + at * 20);
    const without: number[] = [];
    riddenThroughTheCity(
      alongs,
      { ...top, scenery: { ...top.scenery, skyline: false } },
      ({ skyline, structures }) => {
        expect(skyline?.triangles).toBe(0);
        without.push(structures.triangles);
      },
    );
    let most = 0;
    let fenced = 0;
    let frame = 0;
    riddenThroughTheCity(alongs, top, ({ skyline, mapped, villageHouses, structures }, along) => {
      const distant = skyline?.triangles ?? 0;
      most = Math.max(most, distant);
      expect(distant, String(along)).toBeGreaterThan(0);
      // Every wall, fence and hedge there was without it.
      expect(structures.triangles, String(along)).toBe(without[frame]);
      fenced = Math.max(fenced, structures.drawnItems);
      frame += 1;
      // The buildings near to, the walls and fences, and the town far off, in
      // the one term the frame's ceiling has for them (#3494).
      expect(
        (mapped?.stats.triangles ?? 0) +
          villageHouses.stats.triangles +
          structures.triangles +
          distant,
        String(along),
      ).toBeLessThanOrEqual(MAPPED_BUILDING_TRIANGLES);
    });
    expect(most).toBeGreaterThan(2_000);
    // And where the frame leaves it less, less of the town: seventeen
    // billboards are priced into the term before it.
    const billboards = 17;
    riddenThroughTheCity(
      [300, 600, 900],
      top,
      ({ skyline, mapped, structures }, along) => {
        const distant = skyline?.triangles ?? 0;
        expect(distant, String(along)).toBeGreaterThan(0);
        expect(
          (mapped?.stats.triangles ?? 0) + structures.triangles + distant,
          String(along),
        ).toBeLessThanOrEqual(
          (MAPPED_BUILDING_TRIANGLES * (REALISTIC_STRUCTURE_ITEMS - billboards)) /
            REALISTIC_STRUCTURE_ITEMS,
        );
      },
      billboards,
    );
    // Not vacuous: a road between fields, with nearly all the structures a frame may have.
    expect(fenced).toBeGreaterThan(30);
  });

  it('draws a town’s wrapped footprints from the committed GLB and atlas, in the drawing a view builds', () => {
    // The whole road a rider's frame takes: the committed GLB through
    // `GLTFLoader` and the atlas through `KTX2Loader`, into the loaded world;
    // a street planned as a ride plans it; and `RealisticDrawing.updateMapped`
    // itself, read back off the belt's own mesh, which is what the GPU is handed.
    const drawing = renderer.realisticDrawingOfLoadedWorld();
    if (drawing === undefined) throw new Error('no realistic world is loaded');
    try {
      const rung = REALISTIC_LADDER[0];
      if (rung === undefined) throw new Error('no realistic rung');
      drawing.setBudget(rung.scatterItems + rung.structureItems, rung.structureItems);
      const street = terraceStreetFixture();
      const land = landClassMask(street.corridor);
      const { plans } = footprintPlans(
        street.corridor,
        land,
        street.profile,
        street.origin,
        undefined,
        { classAt: () => 'town' },
      );
      const start = atStartLine(street.profile);
      const frame = sceneFrame({
        profile: street.profile,
        origin: street.origin,
        state: { ...start, ride: { ...start.ride, distance: metres(1_150) } },
        worldCorridor: street.corridor,
        landClass: land,
        mappedBuildings: mappedBuildingsOf(plans),
        structureItems: REALISTIC_STRUCTURE_ITEMS,
      });
      drawing.updateMapped(frame.mappedBuildings, frame.scatter, frame.billboards.length);
      const mapped = drawing.mapped;
      if (mapped === undefined) throw new Error('the frame carried no mapped buildings');
      // The wraps are drawn: in their own call, in the kit's own picture.
      expect(mapped.stats.kitted).toBeGreaterThan(0);
      expect(mapped.kitMesh.visible).toBe(true);
      const range = mapped.kitMesh.geometry.drawRange;
      expect(range.count).toBe(mapped.stats.kitTriangles * 3);
      const picture = (
        mapped.kitMesh.material as unknown as {
          readonly map: { readonly image: { readonly width: number; readonly height: number } };
        }
      ).map;
      expect(picture.image.width).toBe(KIT_ATLAS_PIXELS);
      expect(picture.image.height).toBe(KIT_ATLAS_PIXELS);
      expect(picture).not.toBe((mapped.modelMesh.material as unknown as { map: unknown }).map);
      // The first wrapped building drawn: every vertex the belt wrote for it is where
      // `writeKitWrap` puts the loader's reading of the pieces, and that reading is the
      // file's, triangle for triangle, as the bytes read without the loader say.
      const committed = committedKitPieces();
      const position = mapped.kitMesh.geometry.getAttribute('position');
      const colour = mapped.kitMesh.geometry.getAttribute('color');
      let checked = 0;
      for (let place = 0; ; place += 1) {
        const drawn = mapped.drawnAt(place);
        if (drawn === undefined) break;
        const plan = plans[drawn.plan];
        const wrap = plan?.kit;
        if (drawn.modelAt < 0 || plan === undefined || wrap === undefined) continue;
        const vertices = wrap.triangles * 3;
        const colours = new Set<string>();
        const into = {
          position: new Float32Array(vertices * 3),
          normal: new Float32Array(vertices * 3),
          uv: new Float32Array(vertices * 2),
          colour: new Float32Array(vertices * 3),
          tint: new Float32Array(vertices),
        };
        const end = renderer.writeKitWrap(
          {
            pieces: committed,
            cards: KIT_PIECES.map((_, index) => kitCardOf(index)),
            atlas: picture as never,
          },
          wrap,
          kitPaletteOf(wrap.style.skin, plan.paint),
          0,
          into,
          0,
        );
        expect(end).toBe(vertices);
        for (let vertex = 0; vertex < vertices; vertex += 1) {
          const at = drawn.modelAt + vertex;
          expect(position.getX(at)).toBeCloseTo(into.position[vertex * 3] as number, 3);
          expect(position.getY(at)).toBeCloseTo(into.position[vertex * 3 + 1] as number, 3);
          expect(position.getZ(at)).toBeCloseTo(into.position[vertex * 3 + 2] as number, 3);
          // And its colour: the loader read each vertex's class out of the GLB's second
          // texture coordinates, and the belt wore the building's own colour for it.
          expect(colour.getX(at)).toBeCloseTo(into.colour[vertex * 3] as number, 5);
          expect(colour.getY(at)).toBeCloseTo(into.colour[vertex * 3 + 1] as number, 5);
          expect(colour.getZ(at)).toBeCloseTo(into.colour[vertex * 3 + 2] as number, 5);
          colours.add(
            `${String(colour.getX(at))},${String(colour.getY(at))},${String(colour.getZ(at))}`,
          );
        }
        // More than one colour a building: its wall, its trim and the glass as it is.
        expect(colours.size).toBeGreaterThanOrEqual(2);
        checked += 1;
      }
      expect(checked).toBe(mapped.stats.kitted);
    } finally {
      drawing.dispose();
    }
  });
  it('frees the kit’s atlas, as the house models’, when another world replaces the loaded one', async () => {
    // ⚠️ Last in this describe: it replaces the world the cases above share.
    const drawing = renderer.realisticDrawingOfLoadedWorld();
    if (drawing === undefined) throw new Error('no realistic world is loaded');
    let atlas: { dispose: () => void } | undefined;
    try {
      const rung = REALISTIC_LADDER[0];
      if (rung === undefined) throw new Error('no realistic rung');
      drawing.setBudget(rung.scatterItems + rung.structureItems, rung.structureItems);
      const street = terraceStreetFixture();
      const land = landClassMask(street.corridor);
      const { plans } = footprintPlans(
        street.corridor,
        land,
        street.profile,
        street.origin,
        undefined,
        { classAt: () => 'town' },
      );
      const start = atStartLine(street.profile);
      const frame = sceneFrame({
        profile: street.profile,
        origin: street.origin,
        state: { ...start, ride: { ...start.ride, distance: metres(1_150) } },
        worldCorridor: street.corridor,
        landClass: land,
        mappedBuildings: mappedBuildingsOf(plans),
        structureItems: REALISTIC_STRUCTURE_ITEMS,
      });
      drawing.updateMapped(frame.mappedBuildings, frame.scatter, frame.billboards.length);
      const mapped = drawing.mapped;
      if (mapped === undefined) throw new Error('the frame carried no mapped buildings');
      atlas = (mapped.kitMesh.material as unknown as { readonly map: { dispose: () => void } }).map;
    } finally {
      drawing.dispose();
    }
    const freed = vi.spyOn(atlas, 'dispose');
    const inner = renderer.compressedRealisticLoaders(device(TABLET), `${ORIGIN}/basis/`);
    const at = (url: string): string => `${ORIGIN}${url}`;
    const outcome = await renderer.loadRealisticWorld({
      model: (url) => inner.model(at(url)),
      texture: (url) => inner.texture(at(url)),
      sky: (url) => inner.sky(at(url)),
      dispose: inner.dispose,
    });
    expect(outcome).toEqual({ loaded: true });
    expect(freed).toHaveBeenCalledTimes(1);
  });
});

describe('the roadside models, loaded by the product’s own loader — #1274', () => {
  it('stands the committed lamp and barrier, as their bytes say, in the drawing a view builds', async () => {
    const renderer = await loadedOn(TABLET);
    const drawing = renderer.realisticDrawingOfLoadedWorld();
    if (drawing === undefined) throw new Error('no realistic world is loaded');
    try {
      const shipped = fileURLToPath(new URL('../../public/realistic/', import.meta.url));
      // #4876: on its turned foot, as the belt draws it.
      const lamp = lampWithTurnedFoot(roadsideFacts(join(shipped, REALISTIC_ROADSIDE_MODELS.lamp)));
      const barrier = roadsideFacts(join(shipped, REALISTIC_ROADSIDE_MODELS.barrier));
      // The loaded world carries both, so the lights wind the lamp's shaft.
      expect(drawing.lampModelled).toBe(true);
      // The lamp post the street draws: `GLTFLoader`'s reading of the file,
      // vertex for vertex the same as the bytes read without it.
      const shape = drawing.furniture.shapeOf('lamp-post');
      const position = shape.getAttribute('position');
      const colour = shape.getAttribute('color');
      expect(position.count).toBe(lamp.triangles * 3);
      for (let at = 0; at < position.count; at += 1) {
        expect(position.getY(at), String(at)).toBeCloseTo(lamp.position[at * 3 + 1] as number, 5);
        expect(colour.getX(at), String(at)).toBeCloseTo(lamp.colour[at * 3] as number, 3);
      }
      // The gantries' one instanced shape: the unit box and the barrier.
      const boxes = drawing.gantries.meshes.boxes.geometry;
      expect(boxes.getAttribute('position').count).toBe(36 + barrier.triangles * 3);
      expect(boxes.getAttribute(renderer.GANTRY_PART_ATTRIBUTE)).toBeDefined();
      // The winter lights the drawing hangs on a lamp post wind Poly Haven's
      // shaft, under its ladder bar — not the stylised post's 4.6 m.
      const corner = plannerCornerRoute(150);
      const streets = streetsAt(corner, corridorOrigin(corner), 2, 0, corner.totalDistance);
      // #4668: and the two scanned looks, read by the same loader and handed
      // to the same belt — the street seat and the metal can, as their bytes say.
      for (const [look, model] of [
        ['street-seat', 'bench'],
        ['metal-can', 'can'],
      ] as const) {
        const facts = roadsideFacts(join(shipped, REALISTIC_ROADSIDE_MODELS[model]));
        const worn = drawing.furniture.lookShapeOf(look);
        if (worn === undefined) throw new Error(`${look}: the drawing has no shape for it`);
        expect(worn.getAttribute('position').count, look).toBe(facts.triangles * 3);
        expect(worn.getAttribute('position').getY(0), look).toBeCloseTo(
          facts.position[1] as number,
          5,
        );
      }
      // ...drawn on the top rung, and as the four kinds on the rung without the litter.
      const seated = streets
        .flatMap((street) => street.furniture)
        .find((item) => item.look === 'street-seat');
      if (seated === undefined) throw new Error('the fixture seats no street seat');
      const [top, , noLitter] = REALISTIC_LADDER;
      if (top === undefined || noLitter === undefined) throw new Error('no realistic rungs');
      expect([top.scenery.litter, noLitter.scenery.litter]).toEqual([true, false]);
      drawing.setRung(top);
      drawing.furniture.update(streets, seated);
      expect(drawing.furniture.lookDrawnOf('street-seat')).toBeGreaterThan(0);
      drawing.setRung(noLitter);
      drawing.furniture.update(streets, seated);
      expect(drawing.furniture.lookDrawnOf('street-seat')).toBe(0);
      expect(drawing.furniture.drawnOf('bench')).toBeGreaterThan(0);
      drawing.setRung(top);
      const lit = decorationsFor(
        streets,
        'winter-lights',
        onRealisticLampPosts(HOLIDAY_DECORATIONS),
      ).find((item) => item.item === 'post-lights');
      if (lit === undefined) throw new Error('the fixture lights no lamp post');
      const heightsAt = (kinds: typeof HOLIDAY_DECORATIONS): number[] => {
        drawing.updateDecorations(
          streets,
          { x: lit.anchor.x, z: lit.anchor.z },
          'winter-lights',
          kinds,
        );
        const position = drawing.decorations.mesh.geometry.getAttribute('position');
        const heights: number[] = [];
        for (let vertex = 0; vertex < position.count; vertex += 1) {
          const dx = position.getX(vertex) - lit.anchor.x;
          const dz = position.getZ(vertex) - lit.anchor.z;
          if (Math.hypot(dx, dz) < 0.3) heights.push(position.getY(vertex) - lit.anchor.y);
        }
        return heights;
      };
      const heights = heightsAt(HOLIDAY_DECORATIONS);
      // Non-vacuity: the lamp post's bulbs are in the belt.
      expect(heights.length).toBeGreaterThan(0);
      expect(Math.max(...heights)).toBeLessThan(REALISTIC_POST_TO + 0.1);
      expect(Math.min(...heights)).toBeGreaterThan(REALISTIC_POST_FROM - 0.1);
    } finally {
      drawing.dispose();
    }
  }, 120_000);

  it('CONTROL: with the owner’s lever off, fetches neither and draws the shapes before them', async () => {
    vi.resetModules();
    const renderer = await import('./three-renderer');
    renderer.setRealisticRoadside(false);
    const inner = renderer.compressedRealisticLoaders(device(TABLET), `${ORIGIN}/basis/`);
    const asked: string[] = [];
    const at = (url: string): string => {
      asked.push(url);
      return `${ORIGIN}${url}`;
    };
    const outcome = await renderer.loadRealisticWorld({
      model: (url) => inner.model(at(url)),
      texture: (url) => inner.texture(at(url)),
      sky: (url) => inner.sky(at(url)),
      dispose: inner.dispose,
    });
    expect(outcome).toEqual({ loaded: true });
    // The lamp and the barrier: the litter has a lever of its own (below).
    for (const file of [REALISTIC_ROADSIDE_MODELS.lamp, REALISTIC_ROADSIDE_MODELS.barrier]) {
      expect(
        asked.some((url) => url.endsWith(file)),
        file,
      ).toBe(false);
    }
    // Non-vacuity: the load asked for models, the house models among them.
    expect(asked.some((url) => url.endsWith('.glb'))).toBe(true);
    const drawing = renderer.realisticDrawingOfLoadedWorld();
    if (drawing === undefined) throw new Error('no realistic world is loaded');
    try {
      expect(drawing.lampModelled).toBe(false);
      // And the lights wind the post the stylised world stands, to 4.6 m.
      const corner = plannerCornerRoute(150);
      const streets = streetsAt(corner, corridorOrigin(corner), 2, 0, corner.totalDistance);
      const lit = decorationsFor(streets, 'winter-lights', HOLIDAY_DECORATIONS).find(
        (item) => item.item === 'post-lights',
      );
      if (lit === undefined) throw new Error('the fixture lights no lamp post');
      drawing.updateDecorations(
        streets,
        { x: lit.anchor.x, z: lit.anchor.z },
        'winter-lights',
        HOLIDAY_DECORATIONS,
      );
      const position = drawing.decorations.mesh.geometry.getAttribute('position');
      let top = Number.NEGATIVE_INFINITY;
      for (let vertex = 0; vertex < position.count; vertex += 1) {
        const dx = position.getX(vertex) - lit.anchor.x;
        const dz = position.getZ(vertex) - lit.anchor.z;
        if (Math.hypot(dx, dz) < 0.3) top = Math.max(top, position.getY(vertex) - lit.anchor.y);
      }
      expect(top).toBeGreaterThan(4);
      expect(drawing.furniture.shapeOf('lamp-post').getAttribute('position').count).toBe(88 * 3);
      expect(
        drawing.gantries.meshes.boxes.geometry.getAttribute(renderer.GANTRY_PART_ATTRIBUTE),
      ).toBeUndefined();
    } finally {
      drawing.dispose();
    }
  }, 120_000);
});

describe('the litter and the chain-link, loaded by the product’s own loader — #1274, the ruling of 2026-11-05', () => {
  it('lays the committed litter and folds the committed chain-link into the fence, as their bytes say', async () => {
    const renderer = await loadedOn(TABLET);
    const drawing = renderer.realisticDrawingOfLoadedWorld();
    if (drawing === undefined) throw new Error('no realistic world is loaded');
    try {
      const shipped = fileURLToPath(new URL('../../public/realistic/', import.meta.url));
      const bag = roadsideFacts(join(shipped, REALISTIC_ROADSIDE_MODELS.bag));
      const tyre = roadsideFacts(join(shipped, REALISTIC_ROADSIDE_MODELS.tyre));
      const piece = chainLinkFacts(join(shipped, REALISTIC_CHAIN_LINK.model));
      // The litter the street lays: `GLTFLoader`'s reading of each file.
      for (const [kind, facts] of [
        ['bag', bag],
        ['tyre', tyre],
      ] as const) {
        const shape = drawing.furniture.litterShapeOf(kind);
        if (shape === undefined) throw new Error(`${kind}: no litter shape`);
        expect(shape.getAttribute('position').count, kind).toBe(facts.triangles * 3);
        const colour = shape.getAttribute('color');
        for (let at = 0; at < colour.count; at += 1) {
          expect(colour.getX(at), `${kind} ${String(at)}`).toBeCloseTo(
            facts.colour[at * 3] as number,
            3,
          );
        }
      }
      // The field fence's ONE mesh, folded with the committed piece and taught it:
      // the first of two since #3252, whose timber fence and noise barrier
      // are the fence's second variant, in one mesh between them.
      const meshes = drawing.structures.beltOf('planks')?.meshesOf('fence') ?? [];
      expect(meshes).toHaveLength(2);
      const mesh = meshes[0] as (typeof meshes)[number];
      const parts = Array.from(
        mesh.geometry.getAttribute(renderer.CHAIN_LINK_PART_ATTRIBUTE).array as Float32Array,
      );
      expect(parts.filter((part) => part === 1)).toHaveLength(piece.frame.triangles * 3);
      expect(parts.filter((part) => part === 2)).toHaveLength(piece.wire.triangles * 3);
      expect(renderer.drawsChainLink(mesh.material as never)).toBe(true);
      // The wire's coordinates, as the file holds them.
      const uv = mesh.geometry.getAttribute('uv');
      const firstWire = parts.indexOf(2);
      expect(uv.getX(firstWire)).toBeCloseTo(piece.wire.uv[0] as number, 5);
      expect(uv.getY(firstWire)).toBeCloseTo(piece.wire.uv[1] as number, 5);
    } finally {
      drawing.dispose();
    }
  }, 120_000);

  it('CONTROL: with the owner’s levers off, fetches none of them, and lays and folds none', async () => {
    vi.resetModules();
    const renderer = await import('./three-renderer');
    renderer.setRealisticLitter(false);
    renderer.setRealisticChainLink(false);
    const inner = renderer.compressedRealisticLoaders(device(TABLET), `${ORIGIN}/basis/`);
    const asked: string[] = [];
    const at = (url: string): string => {
      asked.push(url);
      return `${ORIGIN}${url}`;
    };
    const outcome = await renderer.loadRealisticWorld({
      model: (url) => inner.model(at(url)),
      texture: (url) => inner.texture(at(url)),
      sky: (url) => inner.sky(at(url)),
      dispose: inner.dispose,
    });
    expect(outcome).toEqual({ loaded: true });
    for (const file of [
      REALISTIC_ROADSIDE_MODELS.bag,
      REALISTIC_ROADSIDE_MODELS.tyre,
      REALISTIC_CHAIN_LINK.model,
      REALISTIC_CHAIN_LINK.wire,
    ]) {
      expect(
        asked.some((url) => url.endsWith(file)),
        file,
      ).toBe(false);
    }
    // Non-vacuity: the lamp, under its own lever, still is.
    expect(asked.some((url) => url.endsWith(REALISTIC_ROADSIDE_MODELS.lamp))).toBe(true);
    const drawing = renderer.realisticDrawingOfLoadedWorld();
    if (drawing === undefined) throw new Error('no realistic world is loaded');
    try {
      expect(drawing.furniture.litterShapeOf('bag')).toBeUndefined();
      const mesh = drawing.structures.beltOf('planks')?.meshesOf('fence')[0];
      expect(mesh?.geometry.getAttribute(renderer.CHAIN_LINK_PART_ATTRIBUTE)).toBeUndefined();
    } finally {
      drawing.dispose();
    }
  }, 120_000);
});

/* ============================================================================
 * The scenery cyclist's atlas — the owner's pictures of PR #2844
 *
 * The first body of the people's one atlas until #5034, whose people wear the
 * library's own photographs; the cyclist kept it (`realistic-assets.ts`
 * §`REALISTIC_CYCLIST`), and what was held of it is held of it still.
 * ========================================================================== */

/** Where one region of the cyclist reads the atlas: each triangle's middle, every corner, and the bone that moves it. */
function cyclistReads(region: string): {
  readonly centroids: { readonly u: number; readonly v: number; readonly bone: string }[];
  readonly corners: { readonly u: number; readonly v: number }[];
} {
  const file = readGlb(join(PUBLIC, 'realistic', REALISTIC_CYCLIST.model));
  const json = file.json as unknown as {
    readonly nodes: readonly { readonly name?: string }[];
    readonly skins: readonly { readonly joints: readonly number[] }[];
    readonly meshes: readonly {
      readonly primitives: readonly {
        readonly attributes: Readonly<Record<string, number>>;
        readonly indices: number;
        readonly material: number;
      }[];
    }[];
    readonly materials: readonly { readonly name: string }[];
  };
  const bones = (json.skins[0]?.joints ?? []).map((at) => json.nodes[at]?.name ?? '');
  const centroids: { u: number; v: number; bone: string }[] = [];
  const corners: { u: number; v: number }[] = [];
  json.meshes
    .flatMap(({ primitives }) => primitives)
    .filter(({ material }) => json.materials[material]?.name === region)
    .forEach(({ attributes, indices }) => {
      const read = (accessor: number | undefined) =>
        accessorValues(file.json, file.binary, accessor as number).values;
      const uv = read(attributes['TEXCOORD_0']);
      const joints = read(attributes['JOINTS_0']);
      const index = read(indices);
      for (let at = 0; at + 2 < index.length; at += 3) {
        const three = [index[at], index[at + 1], index[at + 2]] as number[];
        for (const corner of three) {
          corners.push({ u: uv[corner * 2] ?? 0, v: uv[corner * 2 + 1] ?? 0 });
        }
        centroids.push({
          u: three.reduce((sum, corner) => sum + (uv[corner * 2] ?? 0), 0) / 3,
          v: three.reduce((sum, corner) => sum + (uv[corner * 2 + 1] ?? 0), 0) / 3,
          // The first joint a vertex names is the one that moves it most.
          bone: bones[joints[(three[0] ?? 0) * 4] ?? 0] ?? '',
        });
      }
    });
  return { centroids, corners };
}

describe('the scenery cyclist’s atlas — the owner’s pictures of PR #2844', () => {
  /** The atlas decoded through the real loader, read as the shader reads it: a share of a colour. */
  async function atlasShares(): Promise<
    (at: { readonly u: number; readonly v: number }) => readonly [number, number, number]
  > {
    const renderer = await loadedOn([]);
    const inner = renderer.compressedRealisticLoaders(device([]), `${ORIGIN}/basis/`);
    try {
      const texture = await inner.texture(`${ORIGIN}/realistic/${REALISTIC_CYCLIST.atlas}`);
      const level = (
        texture as unknown as { mipmaps: { data: Uint8Array; width: number; height: number }[] }
      ).mipmaps[0];
      if (level === undefined) throw new Error('the cyclist’s atlas has no level 0');
      const linear = (byte: number): number => {
        const c = byte / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      // The atlas is encoded top row first, and glTF's v runs down the picture.
      return ({ u, v }) => {
        const x = Math.min(level.width - 1, Math.floor(u * level.width));
        const y = Math.min(level.height - 1, Math.floor(v * level.height));
        const at = (y * level.width + x) * 4;
        // The shader's own arithmetic: a texel holds HALF the share.
        return [
          2 * linear(level.data[at] ?? 0),
          2 * linear(level.data[at + 1] ?? 0),
          2 * linear(level.data[at + 2] ?? 0),
        ];
      };
    } finally {
      inner.dispose?.();
    }
  }

  /**
   * Decoded once for the three cases below: the real KTX2Loader's transcode is
   * the slow part, and a per-case timeout is banned (#1688).
   */
  let shareAt: Awaited<ReturnType<typeof atlasShares>>;
  beforeAll(async () => {
    const undoing = served();
    try {
      shareAt = await atlasShares();
    } finally {
      for (const each of undoing.reverse()) each();
    }
  });

  /** The atlas's two sides, in texels: a row of four tiles (`realistic-budget.ts` §`REALISTIC_TEXTURE_PIXELS`). */
  const ATLAS = {
    width: REALISTIC_TEXTURE_PIXELS.cyclist,
    height: REALISTIC_TEXTURE_PIXELS.cyclist / 4,
  };

  const quantile = (values: readonly number[], share: number): number => {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? Number.NaN;
  };
  const light = (share: readonly [number, number, number]): number =>
    0.2126 * share[0] + 0.7152 * share[1] + 0.0722 * share[2];

  it('draws plain skin as the cyclist’s own colour, on the face and the limbs alike, with no shine painted on', () => {
    const { centroids } = cyclistReads('skin');
    const of = (keep: RegExp) => centroids.filter(({ bone }) => keep.test(bone)).map(shareAt);
    const face = of(/^head$/);
    const limbs = of(/arm|wrist|leg/);
    expect(face.length).toBeGreaterThan(100);
    expect(limbs.length).toBeGreaterThan(30);
    const at = (shares: typeof face, channel: number, share: number): number =>
      quantile(
        shares.map((each) => each[channel] as number),
        share,
      );
    const said = [0, 1, 2].map((channel) => ({
      faceBright: at(face, channel, 0.9),
      limbsTypical: at(limbs, channel, 0.5),
      limbsBright: at(limbs, channel, 0.9),
    }));
    console.log(`PR #2844: the cyclist's skin shares ${JSON.stringify(said)}`);
    for (const channel of said) {
      // Plain skin is the cyclist's colour: the limbs' typical triangle is
      // not lighter than it (a mean's divisor left it a fifth over).
      expect(channel.limbsTypical).toBeLessThan(1.1);
      expect(channel.limbsTypical).toBeGreaterThan(0.85);
      // And the photograph's shine is all but gone: the brightest tenth of
      // either tile is within a fifth of the person's colour.
      expect(channel.faceBright).toBeLessThan(1.2);
      expect(channel.limbsBright).toBeLessThan(1.2);
    }
    // No cool cast: plain skin's green is not lifted clear of its red — which
    // dividing by the MEAN does (the mean is dragged down by what is dark and
    // red), and the median does not.
    expect((said[1]?.limbsTypical ?? 9) - (said[0]?.limbsTypical ?? 0)).toBeLessThan(0.05);
  });

  it('keeps the shorts’ light and shade and none of their photograph’s dye', () => {
    const { centroids, corners } = cyclistReads('bottoms');
    // Every corner as well as every middle: a seam's corners are where a
    // photograph's outline is.
    const shares = [...centroids, ...corners].map(shareAt);
    const dye = Math.max(...shares.map((share) => Math.max(...share) - Math.min(...share)));
    const lights = shares.map(light);
    console.log(
      `PR #2844: the cyclist's shorts, dye ${dye.toFixed(3)}, light ${Math.min(...lights).toFixed(2)} to ${Math.max(...lights).toFixed(2)}`,
    );
    expect(shares.length).toBeGreaterThan(300);
    // Grey, to what ETC1S keeps of a grey: the cyclist's colour is the only dye.
    expect(dye).toBeLessThan(0.25);
    // Light and shade, and neither the black line round a piece nor a fade's white.
    expect(Math.min(...lights)).toBeGreaterThan(0.45);
    expect(quantile(lights, 0.9)).toBeLessThan(1.75);
    // Nor is that line within two texels of a corner, where a filtered
    // read and the first mip levels reach: the cloth is spread over it.
    const reach = [-2, -1, 0, 1, 2];
    const beside = corners.flatMap((corner) =>
      reach.flatMap((dx) =>
        reach.map((dy) =>
          light(shareAt({ u: corner.u + dx / ATLAS.width, v: corner.v + dy / ATLAS.height })),
        ),
      ),
    );
    expect(Math.min(...beside)).toBeGreaterThan(0.3);
  });

  it('wears no painted shadow on a jersey’s chest', () => {
    const lights = cyclistReads('top').centroids.map(shareAt).map(light);
    expect(lights.length).toBeGreaterThan(200);
    // A stripe may be dark; a twentieth of a garment may not.
    expect(lights.filter((each) => each < 0.25).length / lights.length).toBeLessThan(0.05);
  });
});

describe('the footways, drawn by a view on the loaded world — #2972', () => {
  /** The world loaded once, in a hook, for #1688's reason (see the feet on the pedals). */
  let renderer: Renderer;
  beforeAll(async () => {
    const undoing = served();
    try {
      renderer = await loadedOn(TABLET);
    } finally {
      for (const each of undoing.reverse()) each();
    }
  });

  it('draws the frame’s footways and zebra in the realistic world, in one mesh, and none in the stylised', async () => {
    const town = footwaysFixture();
    const land = landClassMask(town.corridor);
    const start = atStartLine(town.profile);
    // Built by the same module graph as the renderer `loadedOn` imported fresh.
    const scene = await import('./scene');
    const framed = (): ReturnType<typeof sceneFrame> =>
      scene.sceneFrame({
        profile: town.profile,
        origin: town.origin,
        state: { ...start, ride: { ...start.ride, distance: metres(1_250) } },
        worldCorridor: town.corridor,
        landClass: land,
      });
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    undo.push(() => vi.unstubAllGlobals());
    const realistic = renderer.threeGameRenderer.create(blindCanvas(), top);
    const stylised = renderer.threeGameRenderer.create(blindCanvas(), qualitySettings(0));
    try {
      const frame = framed();
      const triangles = footwayTriangles(frame.footways);
      expect(triangles).toBeGreaterThan(100);
      realistic.render(framed());
      const mesh = renderer.footwayMeshOf(realistic);
      expect(mesh?.visible).toBe(true);
      expect((mesh?.geometry.index?.count ?? 0) / 3).toBe(triangles);
      stylised.render(framed());
      expect(renderer.footwayMeshOf(stylised)?.visible ?? false).toBe(false);
    } finally {
      stylised.destroy();
      realistic.destroy();
    }
  });
});

describe('the road signs, drawn by a view on the loaded world — #3279', () => {
  /** The world loaded once, in a hook, for #1688's reason (see the feet on the pedals). */
  let renderer: Renderer;
  beforeAll(async () => {
    const undoing = served();
    try {
      renderer = await loadedOn(TABLET);
    } finally {
      for (const each of undoing.reverse()) each();
    }
  });

  it('draws the frame’s signs in the realistic world, one instance a sign in one mesh, and none in the stylised', async () => {
    const route = climbBendRoute();
    const origin = corridorOrigin(route);
    const start = atStartLine(route);
    // Built by the same module graph as the renderer `loadedOn` imported fresh.
    const scene = await import('./scene');
    const framed = (distance: number): ReturnType<typeof sceneFrame> =>
      scene.sceneFrame({
        profile: route,
        origin,
        state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
      });
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    undo.push(() => vi.unstubAllGlobals());
    const realistic = renderer.threeGameRenderer.create(blindCanvas(), top);
    const stylised = renderer.threeGameRenderer.create(blindCanvas(), qualitySettings(0));
    try {
      // Before the bend, with the summit board and the chevrons in reach. Held,
      // because a second frame is built before the stylised view draws it.
      const frame = retainedFrame(framed(BEND_START_METRES - 250));
      const signs = frame.signs ?? [];
      expect(signs.length).toBeGreaterThanOrEqual(3);
      realistic.render(frame);
      const mesh = renderer.roadSignMeshOf(realistic);
      expect(mesh?.visible).toBe(true);
      expect(mesh?.count).toBe(signs.length);
      // Each instance stands where its sign does.
      signs.forEach((sign, index) => {
        const m = mesh?.instanceMatrix.array.slice(index * 16, index * 16 + 16) ?? [];
        expect([m[12], m[13], m[14]]).toEqual([
          Math.fround(sign.x),
          Math.fround(sign.y),
          Math.fround(sign.z),
        ]);
      });
      // A frame on the level road short of the climb carries none, and hides the mesh.
      realistic.render(framed(100));
      expect(renderer.roadSignMeshOf(realistic)?.visible).toBe(false);
      stylised.render(frame);
      expect(renderer.roadSignMeshOf(stylised)?.visible ?? false).toBe(false);
    } finally {
      stylised.destroy();
      realistic.destroy();
    }
  });
});

describe('the traffic lights, drawn by a view on the loaded world — #4365', () => {
  /** The world loaded once, in a hook, for #1688's reason (see the feet on the pedals). */
  let renderer: Renderer;
  beforeAll(async () => {
    const undoing = served();
    try {
      renderer = await loadedOn(TABLET);
    } finally {
      for (const each of undoing.reverse()) each();
    }
  });

  it('draws the frame’s lights in the realistic world on a rung with the scenery, and none on a rung without it or in the stylised', async () => {
    const route = northRoute(3_000, () => 10);
    const origin = corridorOrigin(route);
    const start = atStartLine(route);
    const at = drawnRoadFrame(route, origin, 1_000);
    if (at === undefined) throw new Error('no road');
    const worldCorridor = {
      routeId: 'traffic-lights-view',
      origin,
      covered: () => true,
      coveredBoxes: [{ minX: -3_000, maxX: 3_000, minZ: -3_000, maxZ: 3_500 }],
      landUse: [],
      buildings: [],
      paths: [],
      streets: [],
      signals: [{ kind: 'traffic_signals' as const, x: at.x, z: at.z }],
    };
    // Built by the same module graph as the renderer `loadedOn` imported fresh.
    const scene = await import('./scene');
    const framed = (distance: number): ReturnType<typeof sceneFrame> =>
      scene.sceneFrame({
        profile: route,
        origin,
        state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
        worldCorridor,
      });
    const top = REALISTIC_LADDER[0];
    const shed = REALISTIC_LADDER[3];
    if (top === undefined || shed === undefined) throw new Error('no realistic rung');
    expect(top.scenery.signalPosts).toBe(true);
    expect(shed.scenery.signalPosts).toBe(false);
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    undo.push(() => vi.unstubAllGlobals());
    const realistic = renderer.threeGameRenderer.create(blindCanvas(), top);
    const stylised = renderer.threeGameRenderer.create(blindCanvas(), qualitySettings(0));
    try {
      const frame = retainedFrame(framed(930));
      const lights = frame.signalPosts ?? [];
      expect(lights).toHaveLength(1);
      realistic.render(frame);
      const mesh = renderer.signalPostMeshOf(realistic);
      expect(mesh?.visible).toBe(true);
      expect(mesh?.count).toBe(1);
      const m = mesh?.instanceMatrix.array ?? [];
      const light = lights[0];
      expect([m[12], m[13], m[14]]).toEqual([
        Math.fround(light?.x ?? Number.NaN),
        Math.fround(light?.y ?? Number.NaN),
        Math.fround(light?.z ?? Number.NaN),
      ]);
      // Far up the road, none in reach: the mesh is hidden.
      realistic.render(framed(2_800));
      expect(renderer.signalPostMeshOf(realistic)?.visible).toBe(false);
      // The rung that sheds the optional scenery sheds the lights too.
      realistic.setQuality(shed);
      realistic.render(frame);
      expect(renderer.signalPostMeshOf(realistic)?.visible).toBe(false);
      stylised.render(frame);
      expect(renderer.signalPostMeshOf(stylised)?.visible ?? false).toBe(false);
    } finally {
      stylised.destroy();
      realistic.destroy();
    }
  });

  it('draws the frame’s course dressing on a rung with the decorations, and none on a rung that sheds them — #2389', async () => {
    const route = northRoute(8_000, () => 0);
    const origin = corridorOrigin(route);
    const start = atStartLine(route);
    // Built by the same module graph as the renderer `loadedOn` imported fresh.
    const scene = await import('./scene');
    const framed = (distance: number): ReturnType<typeof sceneFrame> =>
      scene.sceneFrame({
        profile: route,
        origin,
        state: { ...start, ride: { ...start.ride, distance: metres(distance) } },
      });
    const top = REALISTIC_LADDER[0];
    const shed = REALISTIC_LADDER[3];
    if (top === undefined || shed === undefined) throw new Error('no realistic rung');
    expect(top.scenery.decorations).toBe(true);
    expect(shed.scenery.decorations).toBe(false);
    // The rung sheds the decorations and not the structures, so the frame still carries the pieces.
    expect(shed.structureItems).toBeGreaterThan(0);
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    undo.push(() => vi.unstubAllGlobals());
    const realistic = renderer.threeGameRenderer.create(blindCanvas(), top);
    try {
      // The first frame along the road with a station in it.
      let frame: ReturnType<typeof sceneFrame> | undefined;
      for (let distance = 0; distance < 4_000 && frame === undefined; distance += 100) {
        const each = framed(distance);
        if ((each.dressing?.length ?? 0) > 0) frame = retainedFrame(each);
      }
      if (frame === undefined) throw new Error('the fixture has no dressing');
      const pieces = frame.dressing?.length ?? 0;
      realistic.render(frame);
      expect(renderer.decorationBeltOf(realistic)?.dressingDrawn).toBe(pieces);
      // The rung that sheds the decorations sheds the dressing with them.
      realistic.setQuality(shed);
      realistic.render(frame);
      expect(renderer.decorationBeltOf(realistic)?.dressingDrawn).toBe(0);
      realistic.setQuality(top);
      realistic.render(frame);
      expect(renderer.decorationBeltOf(realistic)?.dressingDrawn).toBe(pieces);
    } finally {
      realistic.destroy();
    }
  });
});

describe('a belt’s first piece builds no program in its frame, on a view prepared with none in view — #4779', () => {
  it('holds the cars’, the park dressing’s and the traffic lights’ belts from a first frame that carries none of theirs, and draws each one’s first piece with a program `prepare` built', async () => {
    // `ThreeGameView.prepare` and `render` themselves, on contexts that count
    // the programs three asks them for. `prepare` builds a program for what
    // is in the scene when it runs, so each of these belts has to be there on
    // a frame that carries nothing of its own: built on the frame of its
    // first piece, its program was built inside that frame of the ride.
    const renderer = await loadedForAView();
    const top = REALISTIC_LADDER[0];
    const shed = REALISTIC_LADDER[3];
    if (top === undefined || shed === undefined) throw new Error('no realistic rung');
    expect(top.scenery).toMatchObject({ parkDressing: true, parkedCars: true, signalPosts: true });
    expect(shed.scenery).toMatchObject({
      parkDressing: false,
      parkedCars: false,
      signalPosts: false,
    });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    undo.push(() => vi.unstubAllGlobals());
    // Open farmland with no corridor: no parked cars' view, no moving car, no
    // golf course or cemetery and no mapped signal on any frame of it.
    const route = northRoute(3_000, () => 10);
    const origin = corridorOrigin(route);
    const start = atStartLine(route);
    const bare = retainedFrame(
      sceneFrame({
        profile: route,
        origin,
        state: { ...start, ride: { ...start.ride, distance: metres(1_000) } },
      }),
    );
    expect(bare.parkedCars).toBeUndefined();
    expect(bare.movingCars ?? []).toEqual([]);
    expect(bare.parkDressing?.pieces ?? []).toEqual([]);
    expect(bare.signalPosts ?? []).toEqual([]);
    // Each belt's first piece, made up and stood beside the road ahead.
    const ahead = drawnRoadFrame(route, origin, 1_020);
    if (ahead === undefined) throw new Error('no road');
    const beside = (across: number): { x: number; y: number; z: number } => ({
      x: ahead.x + ahead.normalX * across,
      y: 10,
      z: ahead.z + ahead.normalZ * across,
    });
    const arrival: typeof bare = {
      ...bare,
      movingCars: [
        {
          kind: 'oncoming',
          ...beside(-2),
          heading: Math.PI,
          pitch: 0,
          look: 0,
          travelled: 0,
          speed: 8,
          curvature: 0,
        },
      ],
      parkDressing: {
        pieces: [
          {
            kind: 'headstone',
            ...beside(6),
            lift: 0,
            yaw: 0,
            width: 0.6,
            height: 0.9,
            depth: 0.2,
            colour: 0x8a8d90,
          },
        ],
        ground: undefined,
      },
      signalPosts: [{ ...beside(4.5), rotation: 0, along: 1_020 }],
    };
    const first = programCountingCanvas();
    const view = renderer.threeGameRenderer.create(first.canvas, top);
    const second = programCountingCanvas();
    const control = renderer.threeGameRenderer.create(second.canvas, top);
    try {
      // The product's order: prepared with the ride's first frame.
      await view.prepare(bare);
      expect(first.programs()).toBeGreaterThan(20);
      // In the scene and hidden, each from a frame that carried none of its own.
      expect(renderer.parkedCarStatsOf(view)).toMatchObject({ cars: 0, moving: 0 });
      expect(renderer.parkDressingMeshOf(view)?.visible).toBe(false);
      expect(renderer.signalPostMeshOf(view)?.visible).toBe(false);
      view.render(bare);
      const before = first.programs();
      view.render(arrival);
      // Non-vacuity: every one of the three drew its piece in that frame.
      expect(renderer.parkedCarStatsOf(view)).toMatchObject({ cars: 1, moving: 1 });
      expect(renderer.parkDressingMeshOf(view)).toMatchObject({ visible: true, count: 1 });
      expect(renderer.signalPostMeshOf(view)).toMatchObject({ visible: true, count: 1 });
      // And three was asked for no program inside it.
      expect(first.programs() - before).toBe(0);
      // A rung that sheds the optional scenery hands each belt none, whatever
      // the frame carries: hidden, and the park's written to once and no more.
      view.setQuality(shed);
      view.render(arrival);
      const park = renderer.parkDressingMeshOf(view);
      expect(park).toMatchObject({ visible: false, count: 0 });
      expect(renderer.signalPostMeshOf(view)?.visible).toBe(false);
      expect(renderer.parkedCarStatsOf(view)).toMatchObject({ cars: 0, moving: 0 });
      const written = park?.instanceMatrix.version;
      view.render(arrival);
      view.render(arrival);
      expect(park?.instanceMatrix.version).toBe(written);

      // The control: a view drawn at once, never prepared, builds each belt's
      // program inside the frame of its first piece. So the count sees them.
      // Its first frames build the scene's own, the window of shade's a piece
      // a frame among them (#4682): drawn until a frame builds none.
      const builtBy: number[] = [];
      for (let frame = 0; frame < 12 && builtBy.at(-1) !== 0; frame += 1) {
        const had = second.programs();
        control.render(bare);
        builtBy.push(second.programs() - had);
      }
      expect(builtBy[0]).toBeGreaterThan(20);
      expect(builtBy.at(-1)).toBe(0);
      const drawnAtOnce = second.programs();
      control.render(arrival);
      expect(second.programs() - drawnAtOnce).toBe(3);
    } finally {
      control.destroy();
      view.destroy();
    }
  });
});

describe('what a rider’s programs declare — #4644, #4641', () => {
  it('declares each name once in every program that draws a rider, and shades none of them twice', async () => {
    // The text three hands the driver, its own chunks in it. There is no
    // compiler here: `game.browser.spec.ts` §"#4644" links them.
    const renderer = await loadedForAView();
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    undo.push(() => vi.unstubAllGlobals());
    const route = northRoute(3_000, () => 10);
    const { canvas, sources } = programCountingCanvas();
    const view = renderer.threeGameRenderer.create(canvas, top);
    try {
      await view.prepare(
        retainedFrame(
          sceneFrame({
            profile: route,
            origin: corridorOrigin(route),
            state: atStartLine(route),
          }),
        ),
      );
      const riders = sources().filter((text) => text.includes('vOylRiderLight'));
      const vertices = riders.filter((text) => text.includes('vOylRiderLight = vec4('));
      // The body, the bicycle's two, the helmet, the people and the stylised rider.
      expect(new Set(vertices).size).toBeGreaterThanOrEqual(6);
      expect(riders.length).toBe(2 * vertices.length);
      for (const text of riders) {
        expect(declaredTwice(text)).toEqual([]);
        // `lightAsPlaced` is everything else's that stands on the ground.
        expect(text).not.toContain('vOylPlace');
      }
      // The control: the road's shade and a tree's in one text are caught.
      const [tree] = sources().filter((text) => text.includes('vOylPlace = oylStoredAt('));
      expect(tree).toBeDefined();
      expect(declaredTwice(`${tree ?? ''}\n${vertices[0] ?? ''}`)).toEqual(
        expect.arrayContaining(['oylShadeShare', 'oylShadeLit', 'oylStoredHeld']),
      );
    } finally {
      view.destroy();
    }
  });
});

describe('the people the belt draws, read back off what the shader is handed — #5034', () => {
  const EYE = { x: 0, z: 0, headingX: 0, headingZ: 1 };
  const SUMMER = { autumn: 0, winter: 0 };
  const WINTER = { autumn: 1, winter: 1 };
  /** Somebody `metres` in front of the EYE, which stands behind the camera's place. */
  const ahead = (metres: number, extra: Partial<Person> = {}): Person => {
    const hash = 97 * 2_654_435_761 + metres * 104_729;
    return {
      id: hash,
      x: 0,
      y: 0,
      z: metres - CAMERA_BEHIND_METRES,
      yaw: 0,
      gait: 'walk',
      phase: 0.2,
      pace: 1.4,
      clock: 8,
      height: 1.7,
      look: personLook(hash),
      distance: Math.abs(metres - CAMERA_BEHIND_METRES),
      on: 'pavement',
      ...extra,
    };
  };
  const seen = (near: readonly Person[], far: readonly Person[] = []): PeopleInView => ({
    ...NO_PEOPLE,
    near,
    far,
  });

  /** A belt on the loaded world's model, let go of after the case. */
  async function belt(): Promise<
    NonNullable<ReturnType<Renderer['realisticDrawingOfLoadedWorld']>>
  > {
    const drawing = (await loadedForAView()).realisticDrawingOfLoadedWorld();
    if (drawing === undefined) throw new Error('no realistic world is loaded');
    undo.push(() => drawing.dispose());
    return drawing;
  }

  it('reads the people through the real loader: twelve bodies, tables under their ceiling, one draw’s material', async () => {
    const { people } = await belt();
    expect(people.model?.bodies.map(({ name }) => name)).toEqual(
      PEOPLE_BODIES.map(({ name }) => name),
    );
    expect(people.animationBytes).toBeGreaterThan(500_000);
    expect(people.animationBytes).toBeLessThanOrEqual(PERSON_ANIMATION_MAX_BYTES);
    expect(people.materials.length).toBe(1);
    // The first corner's vertex is one of the first body's own, whole.
    const { model } = people;
    if (model === undefined) throw new Error('no model');
    const first = unpackVertex(model.vertices, (model.corners[0] ?? 0) * 4);
    expect(Math.hypot(...first.normal)).toBeCloseTo(1, 9);
    expect(first.weights.reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(1, 9);
    expect(Math.max(...first.bones)).toBeLessThan(24);
    // Every body's groups are ranges of the one corner table, end to end.
    const ranges = model.bodies.flatMap(({ groups }) =>
      Object.values(groups).flatMap((level) => Object.values(level)),
    );
    let end = 0;
    for (const { first: start, triangles } of ranges) {
      expect(start).toBe(end);
      end = start + chunksOf(triangles);
    }
    // And the scenery cyclist's one after them, which ends the table.
    expect(model.cyclist.range.first).toBe(end);
    expect((end + chunksOf(model.cyclist.range.triangles)) * CHUNK_PLACES).toBeLessThanOrEqual(
      model.corners.length,
    );
    expect(model.cyclist.range.triangles).toBeGreaterThan(1_500);
  });

  it('draws each person where they stand, at the level their distance asks for, and whole across a change', async () => {
    const { people } = await belt();
    const at = [5, LEVEL_REACH.near - 1, 32, LEVEL_REACH.middle - 1, 100];
    people.update(
      seen(
        at.filter((metres) => metres < 60).map((metres) => ahead(metres)),
        [ahead(100)],
      ),
      [],
      EYE,
      SUMMER,
    );
    const drawn = people.readBack();
    expect(drawn.length).toBe(at.length);
    drawn.forEach((person, index) => {
      expect(
        Math.hypot(person.x, person.z - ((at[index] ?? 0) - CAMERA_BEHIND_METRES)),
      ).toBeLessThan(0.08);
      expect(person.height).toBeCloseTo(1.7, 4);
    });
    const levels = drawn.map(({ worn }) => [...new Set(worn.map((part) => part.split('-')[0]))]);
    expect(levels).toEqual([['near'], ['near', 'middle'], ['middle'], ['middle', 'far'], ['far']]);
    for (const { shares } of drawn) {
      expect(shares.near[0]).toBe(0);
      expect(shares.middle).toEqual([shares.near[1], shares.far[0]]);
      expect(shares.far[1]).toBe(1);
    }
    // Each one's own triangles and no more: a chunk that is not full says so.
    drawn.forEach(({ body, worn, triangles }) => {
      const parts = people.model?.bodies[body]?.groups;
      const own = worn.map((part) => {
        const [level, group] = part.split('-') as [PeopleLevel, PersonGroup];
        return parts?.[level][group].triangles ?? Number.NaN;
      });
      expect(triangles).toBe(own.reduce((sum, count) => sum + count, 0));
    });
    expect(people.chunks * 32).toBeLessThanOrEqual(REALISTIC_PEOPLE_TRIANGLES);
  });

  it('draws somebody less and less up to where the first is left out, and nobody past it', async () => {
    const { people } = await belt();
    const drawnTo = (metres: number, farBand: boolean): number | undefined => {
      people.setFarBand(farBand);
      const view = seen([ahead(metres)]);
      people.update({ ...view, edge: 40, nearEdge: 30 }, [], EYE, SUMMER);
      return people.readBack()[0]?.shares.far[1];
    };
    expect(drawnTo(20 + CAMERA_BEHIND_METRES, true)).toBe(1);
    expect(drawnTo(35 + CAMERA_BEHIND_METRES, true)).toBeCloseTo(presentAt(35, 40), 9);
    expect(drawnTo(40 + CAMERA_BEHIND_METRES, true)).toBeUndefined();
    // The rung with no far band draws the near ones alone, to where THEY stop.
    expect(drawnTo(26 + CAMERA_BEHIND_METRES, false)).toBeCloseTo(presentAt(26, 30), 9);
    // Non-vacuity: by degrees, both of them.
    for (const present of [presentAt(35, 40), presentAt(26, 30)]) {
      expect(present).toBeGreaterThan(0.1);
      expect(present).toBeLessThan(0.9);
    }
    expect(drawnTo(30 + CAMERA_BEHIND_METRES, false)).toBeUndefined();
  });

  it('draws whoever there is nobody left to be not at all, and then by degrees, as tall as who they are — #5034', async () => {
    const { people } = await belt();
    const bodies = whoMay(ahead(40).look, SUMMER).length;
    const row = Array.from({ length: bodies + 1 }, (_, at) => ({
      ...ahead(40 + at * 0.5),
      look: personLook(at + 1, at / 20),
    }));
    people.update(seen(row), [], EYE, SUMMER);
    const drawn = people.readBack();
    expect(drawn.length).toBe(bodies);
    drawn.forEach(({ body, height }, at) => {
      const { id, look, height: own } = row[at] as Person;
      const build = PEOPLE_BODIES[body]?.build;
      expect(height).toBeCloseTo(
        build === look.build ? own : personHeight(id, { build: build ?? 'f' }),
        4,
      );
    });
    // Non-vacuity: somebody is of the other build than they are by themselves.
    expect(drawn.some(({ body }, at) => PEOPLE_BODIES[body]?.build !== row[at]?.look.build)).toBe(
      true,
    );
    // The rest gone by, and the rider six metres on.
    const last = row.at(-1) as Person;
    const nearer = (by: number): number | undefined => {
      people.update(
        seen([{ ...last, z: last.z - by, distance: last.distance - by }]),
        [],
        EYE,
        SUMMER,
      );
      const [person] = people.readBack();
      return person && Math.max(...Object.values(person.shares).map((share) => share[1]));
    };
    expect(nearer(1)).toBeUndefined();
    nearer(5);
    const share = nearer(8) ?? 0;
    expect(share).toBeGreaterThan(0.1);
    expect(share).toBeLessThan(0.9);
    nearer(12);
    expect(nearer(15)).toBe(1);
  });

  it('has the season’s own people on the street, some in hats in winter and none in summer, in one call either way', async () => {
    const { people } = await belt();
    const street = seen(
      [5, 6, 14, 20, 30].map((metres) => ahead(metres)),
      [ahead(90)],
    );
    const drawnIn = (nature: { autumn: number; winter: number }) => {
      people.update(street, [], EYE, nature);
      const drawn = people.readBack();
      expect(drawn.length).toBe(6);
      drawn.forEach((person, at) => {
        const { look } = [...street.near, ...street.far][at] as Person;
        // One of those they may be that day, whoever of them the others leave.
        const { body } = person;
        expect(whoMay(look, nature)).toContain(body);
        const hat = hatOn(body, look, nature);
        // What is always worn, and, of somebody a hat was made for, it or what it hides.
        const groups = new Set(person.worn.map((part) => part.replace(/^[a-z]+-/, '')));
        const head = PEOPLE_BODIES[body]?.hat === true ? [hat ? 'hat' : 'bare'] : [];
        expect([...groups]).toEqual(['always', ...head]);
      });
      // #5034: and no two of them the same, all within thirty metres of one another but the last.
      expect(new Set(drawn.slice(0, 5).map(({ body }) => body)).size).toBe(5);
      return drawn;
    };
    const bodies = (nature: { autumn: number; winter: number }) =>
      drawnIn(nature).map(({ body }) => PEOPLE_BODIES[body]);
    expect(bodies(SUMMER).every((body) => body?.wears.includes('light'))).toBe(true);
    expect(bodies(WINTER).every((body) => body?.wears.includes('cool'))).toBe(true);
    // Non-vacuity: somebody on this street has a hat on.
    expect(drawnIn(WINTER).some(({ worn }) => worn.includes('near-hat'))).toBe(true);
  });

  it('never submits more than the frame’s people may cost, with everybody it may be handed at arm’s length', async () => {
    const { people } = await belt();
    const crowd = Array.from({ length: PEOPLE_NEAR_MAX + PEOPLE_FAR_MAX }, (_, at) =>
      // Behind a barrier, where nobody is left out for being like another.
      ahead(5 + at * 0.05, { x: (at % 7) * 0.1, on: 'spectator' }),
    );
    people.update(
      seen(crowd.slice(0, PEOPLE_NEAR_MAX), crowd.slice(PEOPLE_NEAR_MAX)),
      [],
      EYE,
      WINTER,
    );
    expect(people.readBack().length).toBe(crowd.length);
    console.log(`#5034: a crowd at arm's length submits ${String(people.chunks * 32)} triangles`);
    expect(people.chunks * 32).toBeGreaterThan(20_000);
    expect(people.chunks * 32).toBeLessThanOrEqual(REALISTIC_PEOPLE_TRIANGLES);
    // Each vertex of a chunk once, off the index the draw goes by, where a corner each is 96.
    console.log(`#5034: and runs the vertex shader ${String(people.vertexRuns)} times`);
    expect(people.vertexRuns).toBe(people.chunks * CHUNK_PLACES);
    expect(people.vertexRuns).toBeLessThanOrEqual(1.75 * REALISTIC_PEOPLE_TRIANGLES);
  });

  it('raises the hands of those who greet the rider, by degrees, and nobody’s under reduced motion — #5035', async () => {
    const { people } = await belt();
    const hands = (gait: Person['gait'], clock: number): readonly number[] => {
      const each = { gait, clock, pace: 0, on: 'spectator' } as const;
      people.update(seen([ahead(12, each), ahead(18, each)]), [], EYE, SUMMER);
      return people.readBack().map(({ hand }) => hand);
    };
    const [down] = hands('stand', 10) as [number];
    expect(down).toBeLessThan(1);
    let last = down;
    for (let clock = 10.05; clock < 11.2; clock += 0.05) {
      const [now] = hands('cheer', clock) as [number];
      expect(Math.abs(now - last)).toBeLessThan(0.2);
      last = now;
    }
    expect(Math.min(...hands('cheer', 11.2))).toBeGreaterThan(1.6);
    const steady = vi.fn(() => ({ matches: true }) as MediaQueryList);
    vi.stubGlobal('matchMedia', steady);
    undo.push(() => vi.unstubAllGlobals());
    expect(Math.max(...hands('cheer', 11.3))).toBeLessThan(1);
  });

  it('turns the head of somebody who greets toward the rider, whichever side they come by on — #5035', async () => {
    const { people } = await belt();
    // They face back down the road at who comes, so a head left alone faces -z.
    const greeter = { gait: 'cheer', yaw: Math.PI, pace: 0, on: 'spectator' } as const;
    [-6, 6].forEach((x, at) => {
      // Two looks far enough apart on the ride's clock that each is settled at once.
      const person = ahead(12, { ...greeter, clock: 10 + at * 10 });
      people.update(seen([person]), [], { ...EYE, x }, SUMMER);
      const [drawn] = people.readBack();
      const toRider = Math.atan2(x - person.x, EYE.z - person.z);
      const off = (drawn?.facing ?? Number.NaN) - toRider;
      // To a few degrees, which are the idle's own; the rider is 39° round from straight ahead.
      expect(
        Math.abs(Math.atan2(Math.sin(off), Math.cos(off))),
        `rider at ${String(x)}`,
      ).toBeLessThan(0.2);
    });
  });

  it('draws nobody behind the eye, and nobody at all switched off', async () => {
    const { people } = await belt();
    people.update(seen([ahead(6), ahead(-4)]), [], EYE, SUMMER);
    expect(people.readBack().length).toBe(1);
    people.switchOn(false);
    people.update(seen([ahead(6)]), [], EYE, SUMMER);
    expect([people.chunks, people.readBack().length]).toEqual([0, 0]);
    people.switchOn(true);
    people.update(seen([ahead(6)]), [], EYE, SUMMER);
    expect(people.readBack().length).toBe(1);
  });

  it('draws the far band until the rung sheds it, and again once it does not — #3282', async () => {
    const { people } = await belt();
    const view = seen([ahead(20)], [ahead(80), ahead(120)]);
    people.update(view, [], EYE, SUMMER);
    // Non-vacuity: the far band is drawn on the top rung.
    expect(people.readBack().length).toBe(3);
    people.setFarBand(false);
    people.update(view, [], EYE, SUMMER);
    expect(people.readBack().length).toBe(1);
    people.setFarBand(true);
    people.update(view, [], EYE, SUMMER);
    expect(people.readBack().length).toBe(3);
  });

  it('is dressed for the season the view was given, in the frame after it is given it', async () => {
    const renderer = await loadedForAView();
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    undo.push(() => vi.unstubAllGlobals());
    const route = northRoute(3_000, () => 10);
    const { canvas } = programCountingCanvas();
    const view = renderer.threeGameRenderer.create(canvas, top);
    try {
      const scene = sceneFrame({
        profile: route,
        origin: corridorOrigin(route),
        state: atStartLine(route),
      });
      const { x, z, headingX, headingZ } = scene.camera;
      const walker = ahead(0, { x: x + 9 * headingX, z: z + 9 * headingZ });
      const frame = retainedFrame({ ...scene, people: seen([walker]) });
      const wornIn = (winter: number): readonly unknown[] | undefined => {
        view.setSeason({ holiday: undefined, nature: { autumn: 0, winter } });
        view.render(frame);
        const person = renderer.peopleDrawnOf(view)?.near[0];
        return person && [person.body, ...person.worn];
      };
      const summer = dressedFor(walker.look, SUMMER);
      const winter = dressedFor(walker.look, { autumn: 0, winter: 1 });
      expect(winter.hat).toBe(true);
      expect(wornIn(0)).toEqual([summer.body, 'near-always']);
      expect(wornIn(1)).toEqual([winter.body, 'near-always', 'near-hat']);
      expect(wornIn(0)).toEqual([summer.body, 'near-always']);
    } finally {
      view.destroy();
    }
  });

  it('seats a scenery cyclist on their bicycle in a body of their own, whole, whatever the day — #2722', async () => {
    const { people } = await belt();
    const cyclist: SceneryCyclist = {
      kind: 'faster',
      x: 2,
      y: 1,
      z: 7,
      headingX: 0.6,
      headingZ: 0.8,
      lean: 0.05,
      crankAngle: 1.9,
      wheelAngle: 0,
      lateral: 2,
      along: 7,
      look: {
        jersey: 0xaa2222,
        shorts: 0x111111,
        skin: 0xd9a27e,
        shoes: 0xffffff,
        hair: 0x222222,
        frame: 0,
        helmet: 0,
      },
    };
    people.update(undefined, [cyclist], EYE, SUMMER);
    const own = people.model?.cyclist.range.triangles;
    for (const nature of [SUMMER, WINTER]) {
      people.update(undefined, [cyclist], EYE, nature);
      const [drawn] = people.readBack();
      // None of the twelve, and all of theirs.
      expect(drawn?.body).toBe(-1);
      expect(drawn?.triangles).toBe(own);
      expect(drawn?.shares.near).toEqual([0, 1]);
      for (const axis of ['x', 'y', 'z'] as const) {
        expect(drawn?.cyclist?.[axis]).toBeCloseTo(cyclist[axis], 3);
      }
    }
  });
});

describe('the realistic world is made ready a part a task — #4709', () => {
  /** The stand-ins a view needs for the frame clock Node has not got. */
  function withoutAFrameClock(): void {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    undo.push(() => vi.unstubAllGlobals());
  }

  it('builds the drawing a belt at a time, and the view built in parts holds the scene `create` builds', async () => {
    const renderer = await loadedForAView();
    // The drawing's own steps: six places a view built in parts is put down
    // between two belts, and one within the people's reading.
    const steps = renderer.realisticDrawingStepsOfLoadedWorld();
    if (steps === undefined) throw new Error('no realistic world is loaded');
    let breaks = 0;
    let next = steps.next();
    while (next.done !== true) {
      breaks += 1;
      next = steps.next();
    }
    // Non-vacuity: the people were read.
    expect(next.value.people.model?.bodies.length).toBe(PEOPLE_BODIES.length);
    next.value.dispose();
    expect(breaks).toBe(6 + 1);

    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    withoutAFrameClock();
    const whole = renderer.threeGameRenderer.create(blindCanvas(), top);
    const parts = await renderer.threeGameRenderer.createInParts?.(blindCanvas(), top, () => false);
    if (parts === undefined) throw new Error('the renderer built no view in parts');
    try {
      expect(renderer.drawnWorldOf(whole)).toBe('realistic');
      expect(renderer.drawnWorldOf(parts)).toBe('realistic');
      // Every mesh of the scene and what it wears, in the scene's own order.
      const built = renderer.sceneMaterialsOf(parts);
      expect(built.length).toBeGreaterThan(40);
      expect(built).toEqual(renderer.sceneMaterialsOf(whole));
    } finally {
      whole.destroy();
      parts.destroy();
    }
  });

  it('reads the same people and the same cyclist in two views built at once as in one pass', async () => {
    // What the world loaded is shared by every view, and the cyclist is
    // seated by posing a rider: two drawings are built here a step each in
    // turn, as two views built a part a task run, and a third in one go.
    const renderer = await loadedForAView();
    const inOneGo = renderer.realisticDrawingOfLoadedWorld();
    const first = renderer.realisticDrawingStepsOfLoadedWorld();
    const second = renderer.realisticDrawingStepsOfLoadedWorld();
    if (inOneGo === undefined || first === undefined || second === undefined) {
      throw new Error('no realistic world is loaded');
    }
    const rest = renderer.cyclistPoseOfLoadedWorld();
    expect(rest?.length).toBeGreaterThan(100);
    let one = first.next();
    let other = second.next();
    while (one.done !== true || other.done !== true) {
      if (one.done !== true) one = first.next();
      if (other.done !== true) other = second.next();
      expect(renderer.cyclistPoseOfLoadedWorld()).toEqual(rest);
    }
    try {
      const whole = inOneGo.people.model;
      if (whole === undefined) throw new Error('the drawing read no people');
      for (const { value } of [one, other]) {
        const read = value.people.model;
        for (const [table, all] of [
          [read?.vertices, whole.vertices],
          [read?.corners, whole.corners],
          [read?.cyclist.ride, whole.cyclist.ride],
        ] as const) {
          // Non-vacuity: the reading wrote something.
          expect(all.some((each) => each !== 0)).toBe(true);
          expect(table).toEqual(all);
        }
        expect(read?.bodies).toEqual(whole.bodies);
      }
    } finally {
      inOneGo.dispose();
      one.value.dispose();
      other.value.dispose();
    }
  });

  it('asks the canvas for no context when it is stopped before its first part', async () => {
    const renderer = await loadedForAView();
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    withoutAFrameClock();
    const canvas = blindCanvas();
    const asked = vi.spyOn(canvas, 'getContext');
    await expect(
      renderer.threeGameRenderer.createInParts?.(canvas, top, () => true),
    ).resolves.toBeUndefined();
    expect(asked).not.toHaveBeenCalled();
  });

  it('builds no further once it is stopped, hands no view over and lets go of what it built', async () => {
    const renderer = await loadedForAView();
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    withoutAFrameClock();
    const canvas = blindCanvas();
    const asked = vi.spyOn(canvas, 'getContext');
    // three lets go of the canvas's context-loss listeners when it is disposed.
    const letGo = vi.spyOn(canvas, 'removeEventListener');
    // Not stopped as the context is made, and stopped from then on.
    let asks = 0;
    const view = await renderer.threeGameRenderer.createInParts?.(canvas, top, () => {
      asks += 1;
      return asks > 1;
    });
    expect(view).toBeUndefined();
    expect(asked).toHaveBeenCalled();
    expect(letGo).toHaveBeenCalled();
  });

  it('builds the view’s own steps a task each, and none after the one it is stopped at', async () => {
    // The product's `createInParts`, not the drawing's generator beside it:
    // `stopped` is asked before every slice, so its asks count the tasks the
    // view was really built over. The clock is the test's, a slice gone at
    // every read, so that every step is a task of its own on any runner.
    const renderer = await loadedForAView();
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    withoutAFrameClock();
    let clock = 0;
    const now = vi.spyOn(performance, 'now').mockImplementation(() => {
      clock += LOADING_SLICE_MS;
      return clock;
    });
    undo.push(() => now.mockRestore());
    let asks = 0;
    const whole = await renderer.threeGameRenderer.createInParts?.(blindCanvas(), top, () => {
      asks += 1;
      return false;
    });
    if (whole === undefined) throw new Error('the renderer built no view in parts');
    try {
      expect(renderer.drawnWorldOf(whole)).toBe('realistic');
      // Before the context; before each of the eight slices the seven breaks
      // between two belts make (one after the sky's prefilter, six in the
      // drawing), and one more for the break within the people's reading; and
      // before the view is handed over.
      expect(asks).toBe(1 + 8 + 1 + 1);
    } finally {
      whole.destroy();
    }

    // Stopped from the third ask: the sky's slice has run and no belt is built.
    asks = 0;
    const left = await renderer.threeGameRenderer.createInParts?.(blindCanvas(), top, () => {
      asks += 1;
      return asks >= 3;
    });
    expect(left).toBeUndefined();
    // The third ask ends the slices, and the fourth is the one that lets go.
    expect(asks).toBe(4);
  });

  /** The test's clock, a slice gone at every read, so that every step is a task of its own; `failsAt` is the read that throws. */
  function sliceAStep(failsAt = Number.POSITIVE_INFINITY): void {
    let clock = 0;
    let reads = 0;
    const now = vi.spyOn(performance, 'now').mockImplementation(() => {
      reads += 1;
      if (reads === failsAt) throw new Error('a part could not be built');
      clock += LOADING_SLICE_MS;
      return clock;
    });
    undo.push(() => now.mockRestore());
  }

  it('destroys what it built when a part throws, and rejects — #4736', async () => {
    // `GameView` builds a view in one go on the same canvas once this
    // rejects, so nothing may be left on it. The clock fails at its sixth
    // read: the sky is prefiltered and two belts are built. The throw is the
    // clock's, between two parts, so the steps are left where they stood; a
    // belt that throws inside a step also runs `#applyWorld`'s `finally`,
    // which the case below holds through the steps being put down.
    const renderer = await loadedForAView();
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    withoutAFrameClock();
    sliceAStep(6);
    const { canvas, lost, programs } = losableCanvas();
    // three lets go of the canvas's context-loss listeners when it is disposed.
    const letGo = vi.spyOn(canvas, 'removeEventListener');
    let asks = 0;
    await expect(
      renderer.threeGameRenderer.createInParts?.(canvas, top, () => {
        asks += 1;
        return false;
      }),
    ).rejects.toThrow('a part could not be built');
    // Before the context, before each of the three slices it got to, and
    // once more to learn whether the ride has gone.
    expect(asks).toBe(5);
    expect(letGo).toHaveBeenCalled();
    // The canvas's context is NOT given up: the view `GameView` builds on
    // this canvas next would have none, and the ride a blank stage. It is
    // handed on as a new context is, with no program in use.
    expect(lost()).toBe(0);
    expect(programs.at(-1)).toBeNull();
  });

  it('gives the context up with what it built when the ride has gone as a part throws — #4736', async () => {
    // Nothing will be built on this canvas: a context kept on it would be
    // one of the handful a browser allows, held by nothing.
    const renderer = await loadedForAView();
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    withoutAFrameClock();
    sliceAStep(6);
    const { canvas, lost } = losableCanvas();
    let asks = 0;
    await expect(
      renderer.threeGameRenderer.createInParts?.(canvas, top, () => {
        asks += 1;
        return asks > 4;
      }),
    ).rejects.toThrow('a part could not be built');
    expect(lost()).toBe(1);
  });

  it('rejects with the part’s own failure when the ask that follows it throws too — #4736', async () => {
    const renderer = await loadedForAView();
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    withoutAFrameClock();
    sliceAStep(6);
    const { canvas, lost } = losableCanvas();
    let asks = 0;
    await expect(
      renderer.threeGameRenderer.createInParts?.(canvas, top, () => {
        asks += 1;
        if (asks > 4) throw new Error('the ride could not be asked');
        return false;
      }),
    ).rejects.toThrow('a part could not be built');
    expect(lost()).toBe(0);
  });

  it('builds no belt more once the rung asks for the simple world, and hands over the view `create` builds on it — #4736', async () => {
    // *Start in the simple world*, pressed while the view was built. The
    // context counts the textures three deletes, and every texture's own
    // `dispose` is counted, so that what the part-built realistic world had
    // put on the GPU is seen to leave it.
    const renderer = await loadedForAView();
    const worn = renderer.realisticTextureReport().length;
    expect(worn).toBeGreaterThan(20);
    // three's own `Texture.prototype`, reached through a texture and not
    // imported: one file imports three (`three-seam.test.ts`).
    const some = renderer.realisticDrawingOfLoadedWorld();
    if (some === undefined) throw new Error('no realistic world is loaded');
    let textures = Object.getPrototypeOf(some.environment) as { dispose(): void };
    while (!Object.hasOwn(textures, 'dispose')) {
      textures = Object.getPrototypeOf(textures) as { dispose(): void };
    }
    some.dispose();
    const disposed = vi.spyOn(textures, 'dispose');
    undo.push(() => disposed.mockRestore());
    const top = REALISTIC_LADDER[0];
    const simple = QUALITY_LADDER[0];
    if (top === undefined || simple === undefined) throw new Error('no rung');
    withoutAFrameClock();
    sliceAStep();
    const context = blindWebGl2() as Record<string, (...args: unknown[]) => unknown>;
    let texturesLetGo = 0;
    const counting = new Proxy(context, {
      get(target, property, receiver): unknown {
        const answer: unknown = Reflect.get(target, property, receiver);
        if (property !== 'deleteTexture' || typeof answer !== 'function') return answer;
        return (...args: unknown[]): unknown => {
          texturesLetGo += 1;
          return (answer as (...given: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    const canvas = { ...blindCanvas(), getContext: () => counting } as unknown as HTMLCanvasElement;
    let asks = 0;
    let rungAsks = 0;
    const view = await renderer.threeGameRenderer.createInParts?.(
      canvas,
      top,
      () => {
        asks += 1;
        return false;
      },
      () => {
        rungAsks += 1;
        // The realistic rung while the sky is prefiltered and the first belt
        // built, and the simple world's from the third part on.
        return rungAsks >= 3 ? simple : top;
      },
    );
    if (view === undefined) throw new Error('the renderer handed no view over');
    const disposedByThen = disposed.mock.calls.length;
    const whole = renderer.threeGameRenderer.create(blindCanvas(), simple);
    try {
      // Before the context, before the two parts built, before the third,
      // which was not begun, and before the hand-over: not the eight parts
      // and a bake a whole view takes (the case above this one's pair).
      expect(asks).toBe(5);
      expect(rungAsks).toBe(3);
      // The view `create` builds on the simple world's rung, mesh for mesh.
      expect(renderer.drawnWorldOf(view)).toBe('stylised');
      expect(renderer.sceneMaterialsOf(view)).toEqual(renderer.sceneMaterialsOf(whole));
      // Deleted on the GPU: the prefilter's own working target, as ever,
      // and the sky's prefilter, which no drawing came to own.
      expect(texturesLetGo).toBe(2);
      // And the loaded world's textures were let go, the sky the prefilter
      // read among them: this view holds none of the realistic world.
      expect(disposedByThen).toBeGreaterThanOrEqual(worn);
    } finally {
      view.destroy();
      whole.destroy();
    }
  });

  /** What one `prepare` asked of its context, on the test's clock. @see preparedTown */
  interface PreparedTown {
    /** How many programs were written in the task `prepare` was called in. */
    readonly inTheCallingTask: number;
    /** How many programs `after` wrote: what the ride did once it was prepared. */
    readonly writtenAfter: number;
    /** How many textures were given their storage in each task of `prepare`, and how many by `after`. */
    readonly storedIn: readonly number[];
    readonly storedAfter: number;
    /** The clock at each program written from `prepare`'s call to its end, and at each draw. */
    readonly programsAt: readonly number[];
    readonly drawnAt: readonly number[];
    /** The clock at each program's first use: three reading its uniforms back. */
    readonly usedAt: readonly number[];
    /** How many programs were written, and how many first used, in each task after the calling one. */
    readonly writtenIn: readonly number[];
    readonly usedIn: readonly number[];
    /** The clock when the driver first answered that every program had linked, where it is asked. */
    readonly linkedAt: number | undefined;
    /** The load's measures, in the order they began. */
    readonly timed: readonly PerformanceEntry[];
  }

  /**
   * `ThreeGameView.prepare` itself, with a made-up town's frame, on a
   * context that writes down each program three asks it for, each first use
   * of one, and each draw. The clock is the test's, a slice gone at every
   * read, so that every handful of work is a task of its own on any runner.
   *
   * `linksOffThread` is a driver with `KHR_parallel_shader_compile`: it
   * answers that the programs have not linked for its first asks.
   */
  async function preparedTown(
    linksOffThread: boolean,
    after?: (view: GameView, frame: SceneFrame) => void,
  ): Promise<PreparedTown> {
    const renderer = await loadedForAView();
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    withoutAFrameClock();
    const context = blindWebGl2() as Record<string, unknown>;
    const COMPLETION_STATUS_KHR = 0x91b1;
    let clock = 0;
    const programsAt: number[] = [];
    const drawnAt: number[] = [];
    const usedAt: number[] = [];
    let stored = 0;
    let completionAsks = 0;
    let linkedAt: number | undefined;
    const counting = new Proxy(context, {
      get(target, property, receiver): unknown {
        const answer: unknown = Reflect.get(target, property, receiver);
        if (typeof answer !== 'function' || typeof property !== 'string') return answer;
        const call = answer as (...given: unknown[]) => unknown;
        if (property === 'getExtension' && linksOffThread) {
          return (name: unknown): unknown =>
            name === 'KHR_parallel_shader_compile' ? { COMPLETION_STATUS_KHR } : call(name);
        }
        if (property === 'getProgramParameter') {
          return (...args: unknown[]): unknown => {
            if (args[1] === COMPLETION_STATUS_KHR) {
              // Not linked for the first asks: the links are waited for.
              completionAsks += 1;
              if (completionAsks <= 3) return false;
              linkedAt ??= clock;
              return true;
            }
            // three reads a program's uniforms back at its first use, once.
            if (args[1] === context.ACTIVE_UNIFORMS) {
              clock += 1;
              usedAt.push(clock);
            }
            return call(...args);
          };
        }
        if (property.startsWith('texStorage')) {
          return (...args: unknown[]): unknown => {
            stored += 1;
            return call(...args);
          };
        }
        if (property !== 'createProgram' && !property.startsWith('draw')) return answer;
        return (...args: unknown[]): unknown => {
          // A tick of its own, so a call is told from the read before it.
          clock += 1;
          (property === 'createProgram' ? programsAt : drawnAt).push(clock);
          return call(...args);
        };
      },
    });
    const canvas = { ...blindCanvas(), getContext: () => counting } as unknown as HTMLCanvasElement;
    const view = renderer.threeGameRenderer.create(canvas, top);
    const now = vi.spyOn(performance, 'now').mockImplementation(() => {
      clock += LOADING_SLICE_MS;
      return clock;
    });
    undo.push(() => now.mockRestore());
    try {
      const town = mixedTownFixture();
      const start = atStartLine(town.profile);
      const frame = retainedFrame(
        sceneFrame({
          profile: town.profile,
          origin: town.origin,
          state: { ...start, ride: { ...start.ride, distance: metres(1_300) } },
          structureItems: REALISTIC_STRUCTURE_ITEMS,
        }),
      );
      const before = programsAt.length;
      const usedBefore = usedAt.length;
      let settled = false;
      performance.clearMeasures();
      const prepared = view.prepare(frame).then(() => {
        settled = true;
      });
      for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
      const inTheCallingTask = programsAt.length - before;
      const writtenIn: number[] = [];
      const usedIn: number[] = [];
      const storedIn: number[] = [];
      while (!settled) {
        const had = programsAt.length;
        const storedBefore = stored;
        const used = usedAt.length;
        await nextTask();
        for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
        if (programsAt.length > had) writtenIn.push(programsAt.length - had);
        if (usedAt.length > used) usedIn.push(usedAt.length - used);
        if (stored > storedBefore) storedIn.push(stored - storedBefore);
      }
      await prepared;
      const timed = performance
        .getEntriesByType('measure')
        .filter((each) => each.name.startsWith(LOAD_MARK_PREFIX))
        .sort((a, b) => a.startTime - b.startTime);
      const whenPrepared = programsAt.length;
      const storedThen = stored;
      after?.(view, frame);
      return {
        inTheCallingTask,
        writtenAfter: programsAt.length - whenPrepared,
        storedIn,
        storedAfter: stored - storedThen,
        programsAt: programsAt.slice(before, whenPrepared),
        drawnAt,
        usedAt: usedAt.slice(usedBefore),
        writtenIn,
        usedIn,
        linkedAt,
        timed,
      };
    } finally {
      view.destroy();
      performance.clearMeasures();
    }
  }

  /** Whether the clock's `at` falls inside `part`. */
  const within = (part: PerformanceEntry, at: number): boolean =>
    at >= part.startTime && at <= part.startTime + part.duration;

  /** `timed`'s part named `name`. */
  function partOf(timed: readonly PerformanceEntry[], name: string): PerformanceEntry {
    const part = timed.find((each) => each.name === `${LOAD_MARK_PREFIX}${name}`);
    if (part === undefined) throw new Error(`no part named ${name}`);
    return part;
  }

  it('writes none of the scene’s programs in the task `prepare` is called in, and all of them over the tasks after', async () => {
    // The scene's programs were all written in the task `prepare` was called
    // in: the last of the three long tasks behind the loading screen.
    const { inTheCallingTask, programsAt, drawnAt, writtenIn, timed } = await preparedTown(false);
    // Staged, and the scene's programs not begun: the thread is handed back
    // first. #4761: and none of the window of shade's three, whose first
    // piece is baked as the frame is staged (#4682): the view wrote them as
    // it was built, for the target a bake draws into.
    expect(inTheCallingTask).toBe(0);
    // Non-vacuity: three did write programs, and over many tasks.
    expect(programsAt.length).toBeGreaterThan(20);
    expect(writtenIn.length).toBeGreaterThan(5);
    // Each step of it timed where a browser's tools read it, in the order
    // they ran (`load-marks.ts`): which one a tablet's load ends on is the
    // tablet's to say.
    expect(timed.map((each) => each.name.slice(LOAD_MARK_PREFIX.length))).toEqual([
      'staging',
      'programs',
      'links',
      'first-use',
      'textures',
      'first-draw',
      'gpu',
    ]);
    // Each ends before the next begins: a part's length is all that is read
    // of it, so one that ran on into the next would be read as its work.
    timed.reduce((earlier, later) => {
      expect(
        earlier.startTime + earlier.duration,
        `${earlier.name} ends before ${later.name} begins`,
      ).toBeLessThanOrEqual(later.startTime);
      return later;
    });
    const written = partOf(timed, 'programs');
    const firstDraw = partOf(timed, 'first-draw');
    // The scene's programs fall inside the part named for them. Two at most
    // are three's to write only as it draws, one of them to turn the sky
    // into a cube map: inside the draw.
    const outside = programsAt.filter((at) => !within(written, at));
    expect(outside.length).toBeLessThanOrEqual(2);
    expect(outside.filter((at) => !within(firstDraw, at))).toEqual([]);
    // And the warm-up's draws fall inside theirs: every draw after the
    // programs were written.
    const warmUp = drawnAt.filter((at) => at > written.startTime + written.duration);
    expect(warmUp.length).toBeGreaterThan(10);
    expect(warmUp.filter((at) => !within(firstDraw, at))).toEqual([]);
  });

  it('finishes each program as it is written where the driver links on the main thread, a program a task, and leaves the draw none — #4761', async () => {
    // The warm-up draw did every program's first use in its one task, which
    // is where a driver with no parallel compile was waited on for every
    // link: 1.9 s of a tablet's load with nothing drawn.
    const { programsAt, usedAt, usedIn, timed } = await preparedTown(false);
    const staging = partOf(timed, 'staging');
    const written = partOf(timed, 'programs');
    const firstDraw = partOf(timed, 'first-draw');
    // The shade's are used as the first window is baked, in the staging.
    const scene = usedAt.filter((at) => !within(staging, at));
    // Non-vacuity: the scene's programs were first used, and over many tasks.
    expect(scene.length).toBeGreaterThan(20);
    expect(usedIn.length).toBeGreaterThan(20);
    // One a task, on a clock where every read spends a slice: the page
    // waits for one program's link and hands the thread back. But for one
    // task with a second: three turns the sky into a cube map as it writes
    // the first program that reflects it, and draws that with a program of
    // its own there and then.
    expect(Math.max(...usedIn)).toBeLessThanOrEqual(2);
    expect(usedIn.filter((count) => count > 1).length).toBeLessThanOrEqual(1);
    // Inside the part the programs are written in, and nowhere else but for
    // what three writes only as it draws: the draw finishes nothing it need not.
    const inTheDraw = programsAt.filter((at) => within(firstDraw, at)).length;
    expect(inTheDraw).toBeLessThanOrEqual(2);
    const late = scene.filter((at) => !within(written, at));
    expect(late.filter((at) => !within(firstDraw, at))).toEqual([]);
    expect(late.length).toBe(inTheDraw);
    // And every program written there was finished there.
    expect(scene.length - late.length).toBe(programsAt.filter((at) => within(written, at)).length);
  });

  it('finishes the programs only once they have linked where the driver links off the main thread, and leaves the draw none — #4761', async () => {
    const { programsAt, usedAt, linkedAt, timed } = await preparedTown(true);
    const staging = partOf(timed, 'staging');
    const written = partOf(timed, 'programs');
    const used = partOf(timed, 'first-use');
    const firstDraw = partOf(timed, 'first-draw');
    // Non-vacuity: this driver was asked whether the programs had linked, and said not yet.
    if (linkedAt === undefined) throw new Error('the links were never asked for');
    const scene = usedAt.filter((at) => !within(staging, at));
    // None while they were written, which would wait for a link on the main
    // thread that the driver is doing off it; all of them after the links.
    // But for one: three turns the sky into a cube map as it writes the
    // first program that reflects it, and draws that with a program of its
    // own there and then.
    const early = scene.filter((at) => at < linkedAt);
    expect(early.length).toBeLessThanOrEqual(1);
    expect(early.filter((at) => !within(written, at))).toEqual([]);
    const inTheDraw = programsAt.filter((at) => within(firstDraw, at)).length;
    expect(inTheDraw).toBeLessThanOrEqual(2);
    const late = scene.filter((at) => at >= linkedAt && !within(used, at));
    expect(late.filter((at) => !within(firstDraw, at))).toEqual([]);
    expect(late.length).toBe(inTheDraw);
    // Non-vacuity: the part named for it is where the scene's were finished.
    expect(scene.filter((at) => within(used, at)).length).toBeGreaterThan(20);
  });

  it('uploads no texture on a frame of the ride, whatever comes into view first — #4709', async () => {
    // three uploads a texture on the first frame that shows it. In a made-up
    // dense town the distant trees' pictures came into view 7.8 s after the
    // start: 17 MB in one frame, and four more kinds of tree after it.
    const town = mixedTownFixture();
    const start = atStartLine(town.profile);
    const drawnKinds = new Set<string>();
    const { storedIn, storedAfter } = await preparedTown(false, (view) => {
      for (const at of [50, 400, 800, 1_200, 1_600, 2_000, 2_400]) {
        const frame = retainedFrame(
          sceneFrame({
            profile: town.profile,
            origin: town.origin,
            state: { ...start, ride: { ...start.ride, distance: metres(at) } },
            structureItems: REALISTIC_STRUCTURE_ITEMS,
          }),
        );
        for (const item of frame.scatter) drawnKinds.add(item.kind);
        view.render(frame);
      }
    });
    // Non-vacuity: the ride went past trees, and the warm-up did upload, over several tasks.
    expect(drawnKinds.size).toBeGreaterThan(1);
    expect(storedIn.reduce((sum, count) => sum + count, 0)).toBeGreaterThan(40);
    expect(storedIn.length).toBeGreaterThan(20);
    expect(storedAfter).toBe(0);
  });

  it('writes no program in the frame the ride’s first water comes into view — #4761', async () => {
    // The tablet run of 2026-12-24 (#4709) saw the rippled water's program
    // linked in the middle of a mapped town ride. The water's mesh had no
    // attribute until its first water, and three keys a program on whether a
    // mesh has positions: the warm-up built one that no water was drawn with.
    let hadWater = true;
    const { writtenAfter } = await preparedTown(false, (view, frame) => {
      hadWater = frame.water.surface.indices.length > 0;
      const pond = {
        vertices: new Float32Array([0, 0, 0, 4, 0, 0, 4, 0, 4, 0, 0, 4]),
        shore: new Float32Array([0, 0, 1, 1]),
        indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
      };
      view.render({ ...frame, water: { ...frame.water, surface: pond } });
    });
    // Non-vacuity: the frame the view was prepared with had no water in it.
    expect(hadWater).toBe(false);
    expect(writtenAfter).toBe(0);
  });

  it('writes no program in the frame the ride’s first gantry comes into view — #4761', async () => {
    // And an untextured, instanced, coloured one: the gantry's boxes, whose
    // instance colours were made at the first gantry in view, and three keys
    // a program on whether a mesh has them.
    let hadLines = true;
    let lines = 0;
    const { writtenAfter } = await preparedTown(false, (view, frame) => {
      hadLines = frame.lines.length > 0;
      // The same town's start line, whose gantry is put into the frame the
      // view was prepared with: nothing else of it changes.
      const town = mixedTownFixture();
      const atStart = retainedFrame(
        sceneFrame({
          profile: town.profile,
          origin: town.origin,
          state: atStartLine(town.profile),
          structureItems: REALISTIC_STRUCTURE_ITEMS,
        }),
      );
      lines = atStart.lines.reduce((sum, line) => sum + line.boxes.length, 0);
      view.render({ ...frame, lines: atStart.lines });
    });
    // Non-vacuity: no gantry in the frame it was prepared with, and one, with its boxes, after.
    expect(hadLines).toBe(false);
    expect(lines).toBeGreaterThan(0);
    expect(writtenAfter).toBe(0);
  });

  /**
   * A fresh renderer whose every place to put the load's work down IS one: a
   * task break each time, counted, where the product takes one only once a
   * slice is spent. So what is held is where the breaks are, on any runner.
   */
  async function breakingRenderer(onBreak: (renderer: Renderer, breaks: number) => void): Promise<{
    readonly renderer: Renderer;
    readonly breaks: () => number;
  }> {
    vi.resetModules();
    let breaks = 0;
    const loading: { renderer?: Renderer } = {};
    vi.doMock('./steps', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./steps')>();
      return {
        ...actual,
        taskBreaks: () => async () => {
          breaks += 1;
          if (loading.renderer !== undefined) onBreak(loading.renderer, breaks);
          await actual.nextTask();
        },
      };
    });
    undo.push(() => {
      vi.doUnmock('./steps');
      vi.resetModules();
    });
    loading.renderer = await import('./three-renderer');
    return { renderer: loading.renderer, breaks: () => breaks };
  }

  /** The whole world, asked of `renderer` through the product's loaders, as {@link loadedOn} asks. */
  function loadOf(renderer: Renderer, signal?: AbortSignal): Promise<RealisticWorldOutcome> {
    const inner = renderer.compressedRealisticLoaders(device(TABLET), `${ORIGIN}/basis/`);
    const at = (url: string): string => `${ORIGIN}${url}`;
    return renderer.loadRealisticWorld(
      {
        model: (url) => inner.model(at(url)),
        texture: (url) => inner.texture(at(url)),
        sky: (url) => inner.sky(at(url)),
        dispose: inner.dispose,
      },
      signal,
    );
  }

  it('loads the same world when its own work is put down at every break', async () => {
    const whole = (await loadedForAView()).realisticTextureReport();
    const { renderer, breaks } = await breakingRenderer(() => undefined);
    await expect(loadOf(renderer)).resolves.toEqual({ loaded: true });
    // Every tree, shrub and rock, the sky, the models, and the shapes warmed after the swap.
    expect(breaks()).toBeGreaterThan(40);
    expect(renderer.realisticWorldLoaded()).toBe(true);
    expect(renderer.realisticTextureReport()).toEqual(whole);
  });

  it('stops at the break a load is aborted at, before the swap: nothing more is prepared and no world is kept', async () => {
    const leave = new AbortController();
    let abortedAt = -1;
    const { renderer, breaks } = await breakingRenderer((_, count) => {
      // The third break: among the trees, with most of the work still to do.
      if (count === 3) {
        abortedAt = count;
        leave.abort();
      }
    });
    await expect(loadOf(renderer, leave.signal)).resolves.toMatchObject({
      loaded: false,
      offline: false,
    });
    expect(abortedAt).toBe(3);
    expect(breaks()).toBe(3);
    expect(renderer.realisticWorldLoaded()).toBe(false);
  });

  it('warms no further shape once a load is aborted after the swap, and keeps the world', async () => {
    const leave = new AbortController();
    let abortedAt = -1;
    const { renderer, breaks } = await breakingRenderer((loading, count) => {
      // The first break with the world swapped in: the shapes are being warmed.
      if (abortedAt < 0 && loading.realisticWorldLoaded()) {
        abortedAt = count;
        leave.abort();
      }
    });
    await expect(loadOf(renderer, leave.signal)).resolves.toEqual({ loaded: true });
    expect(abortedAt).toBeGreaterThan(40);
    expect(breaks()).toBe(abortedAt);
    expect(renderer.realisticWorldLoaded()).toBe(true);
  });
});
