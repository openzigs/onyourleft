// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The cars', the park dressing's and the traffic lights' belts are in a
 * view's scene on the frame `ThreeGameView.prepare` is handed, whatever that
 * frame carries — #4779. `prepare` builds a program for what is in the scene
 * when it runs, so a belt the view first builds on the frame that carries its
 * first piece has its program built inside that frame of the ride.
 *
 * The three `…BeltFor` functions have their own suites, which hold what each
 * answers. This file holds what the VIEW does with them: a condition put in
 * front of the call in `#updateParkedCars`, `#updateParkDressing` or
 * `#updateSignalPosts` is not seen by those.
 *
 * And what else a view hands its materials on every frame: the far air's ease
 * (#4643), the light a rider takes off the ground and which of the two
 * pictures their shadow is cast from (both #4877), and the far hills' colours
 * (#4886).
 *
 * And that it keeps each of the other riders in the body they are drawn in,
 * both of its riders' belts told the one answer (#5003).
 *
 * And that the bicycle is in the paint its rider chose from a view's first
 * frame, whichever ride of a visit loaded the world (#5046).
 *
 * And that in the browser copy the files a ride asks its host for do not say
 * which rider it draws (#5059).
 *
 * And that a frame's own lamps and benches reach the blobs under its scenery
 * (#4876).
 *
 * And what the realistic world's drawing owes to being built a part a task
 * (#4736, here since #4791): the order its belts are made in, and that a part
 * that throws leaves no view behind.
 *
 * And that what a broadleaf's winter costs a load is paid by the load, a mesh
 * at a time, and not by a ride's first winter frame (#4886); and what a season
 * that changes while a view draws costs it, which a ride's never does (#4942).
 *
 * ⚠️ **In the REQUIRED run, and so not on the whole loaded world.**
 * `realistic-textures.test.ts` §"#4779" asks the same of the committed world,
 * nightly. Here the rider and the cars are the committed files, through the
 * product's own `GLTFLoader`, because a view cannot be built without the one
 * and the belt under test is built from the other. Every other file is a
 * stand-in of the shape the load reads, answered from memory.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { metres } from '@onyourleft/domain';

import { leavesIn } from './bare-trees';
import { AERO_BIKE_PAINT, AERO_FRONT_HUB_Z, AERO_REAR_HUB_Z, movedBikePoint } from './aero-bike';
import { RIDER_STAND_IN_PARTS_BY_BODY, WHEEL_RADIUS } from './bicycle';
import { losableCanvas, programCountingCanvas } from './blind-webgl-testing';
import { cameraRig } from './camera';
import { CAPTURE_SHOT_KEY, type CaptureFilmTarget, type FilmShot } from './capture-film';
import { CAPTURE_MODE } from './capture-scene';
import { farAirEase } from './far-air';
import { hillColours } from './far-hills';
import {
  FILM_PLANTS,
  FILM_SUN_MARK,
  filmSunToward,
  GOLDEN_AIR_SHARE,
  GOLDEN_BUSHES,
} from './film-light';
import { retainedFrame } from './frame-testing';
import { QUALITY_LADDER, REALISTIC_LADDER } from './quality';
import { albedoBytes, channelsApart, TOLD_APART, type Bytes } from './kit-palette-testing';
import {
  AERO_BIKE_SCHEMES,
  REALISTIC_DELIVERY_CAR,
  REALISTIC_BICYCLE,
  REALISTIC_RIDER,
  REALISTIC_RIDER_FEMALE,
  REALISTIC_VEGETATION,
  realisticBicycleMaps,
  realisticUrl,
  type AeroBikeScheme,
} from './realistic-assets';
import { SIMPLE_WORLD_OFFERED_AFTER_MS } from './realistic-start';
import type { RiderMarker, SceneFrame } from './port';
import { northRoute } from './route-fixtures-testing';
import { SCATTER_MAX_ITEMS } from './scatter';
import { sceneFrame } from './scene';
import { turnsInAutumnShape } from './scenery-plan';
import { atStartLine } from './simulation';
import { corridorOrigin, drawnRoadFrame } from './terrain';
import {
  aeroBikeShapesOf,
  airOf,
  compressedRealisticLoaders,
  drawnWorldOf,
  groundBlobsOf,
  FilmSun,
  furnitureCountsOf,
  GROWN_HOST_MATERIALS,
  HorizonRing,
  loadRealisticWorld,
  loadRealisticWorldPainted,
  parkDressingMeshOf,
  parkedCarStatsOf,
  realisticDrawingOfLoadedWorld,
  realisticRidersOfLoadedWorld,
  realisticSilhouetteOf,
  RealisticRiderBelt,
  RealisticVegetationBelt,
  realisticVegetationOfLoadedWorld,
  REPAINT_LIMIT_MS,
  RiderBelt,
  RiderSilhouetteBelt,
  riderSilhouettesOf,
  ScatterBelt,
  sceneryDrawnOf,
  SideRoadBelt,
  signalPostMeshOf,
  takesRiderShade,
  threeGameRenderer,
  type RealisticLoaders,
} from './three-renderer';
import { REALISTIC_FOG_DIRECTION_SHARE } from './realistic-light';
import { riderFaded } from './rider-fade';
import { DAY_RIM, DUSK_RIM } from './rider-silhouette';
import { SHADE_PIECES } from './shade-window';
import { NO_SEASON, seasonOn, type Season } from './season';
import { TreeHandOver } from './tree-levels';
import { groundColourIn, groundNowIn, grassInSeason } from './world';

/** How many crowns were put in order, and the most of them between two places the load may be put down. */
const crowns = vi.hoisted(() => ({ ordered: 0, inAStep: 0, mostInAStep: 0, fromSides: 0 }));

vi.mock('./bare-trees', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./bare-trees')>();
  return {
    ...actual,
    cardsLast: (...asked: Parameters<typeof actual.cardsLast>) => {
      crowns.ordered += 1;
      crowns.inAStep += 1;
      crowns.mostInAStep = Math.max(crowns.mostInAStep, crowns.inAStep);
      return actual.cardsLast(...asked);
    },
    crownFromSides: (...asked: Parameters<typeof actual.crownFromSides>) => {
      crowns.fromSides += 1;
      return actual.crownFromSides(...asked);
    },
  };
});

vi.mock('./steps', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./steps')>();
  return {
    ...actual,
    taskBreaks: (...asked: Parameters<typeof actual.taskBreaks>) => {
      const rest = actual.taskBreaks(...asked);
      return () => {
        crowns.inAStep = 0;
        return rest();
      };
    },
  };
});

const PUBLIC = fileURLToPath(new URL('../../public', import.meta.url));
const ORIGIN = 'http://oyl.test';
/** The two models read from the committed files. */
const COMMITTED = [REALISTIC_RIDER, REALISTIC_BICYCLE, REALISTIC_DELIVERY_CAR].map((file) =>
  realisticUrl(file),
);

const IDENTITY = { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] };

/** A texture as three binds one: no picture, and a transform that moves nothing. */
function texture(): unknown {
  return {
    matrix: { elements: [1, 0, 0, 0, 1, 0, 0, 0, 1], identity: () => undefined },
    clone: texture,
    channel: 0,
    image: { width: 64, height: 64 },
    colorSpace: '',
    addEventListener: () => undefined,
    dispose: () => undefined,
  };
}

/** A sky of one radiance with a sun in it, as `realistic-second-ride.test.tsx` makes it. */
function sky(): unknown {
  const data = new Float32Array(16 * 8 * 4).fill(1);
  data[(1 * 16 + 5) * 4] = 50;
  return {
    image: { width: 16, height: 8, data },
    type: 'float',
    colorSpace: 'srgb-linear',
    addEventListener: () => undefined,
    dispose: () => undefined,
  };
}

/** `geometry` with normals, a map's coordinates and an index, as every committed model has: any will do. */
function indexed(geometry: Rock['geometry']): Rock['geometry'] {
  geometry.computeVertexNormals();
  geometry.setAttribute('uv', geometry.getAttribute('position').clone());
  const { count } = geometry.getAttribute('position');
  geometry.setIndex(Array.from({ length: count }, (_, at) => at));
  return geometry;
}
type Rock = NonNullable<ReturnType<ScatterBelt['meshesOf']>[number]>;

/** A loaded scene of one mesh, a rock the renderer built: this file may not import three (`three-seam.test.ts`). */
function model(url = ''): unknown {
  const rock = new ScatterBelt(new Map()).meshesOf('rock')[0];
  if (rock === undefined) throw new Error('no rock primitive');
  const userData = {
    oyl_scan_height: 8,
    oyl_scan_width: 4,
    oyl_impostor_scale: 8,
    oyl_impostor_frames: 8,
  };
  const meshOf = (name: string, normalMap: unknown): unknown => ({
    isMesh: true,
    name: 'a stand-in',
    geometry: indexed(rock.geometry.clone()),
    material: {
      name,
      transparent: name === GROWN_HOST_MATERIALS.leaves,
      alphaTest: 0,
      alphaHash: false,
      map: texture(),
      normalMap,
      dispose: () => undefined,
    },
    matrixWorld: IDENTITY,
    userData: {},
  });
  // A tree is bark and leaves, which is what the bushes grown in code are dressed from.
  const meshes = url.includes('generated_')
    ? Object.values(GROWN_HOST_MATERIALS).map((name) => meshOf(name, texture()))
    : [meshOf('a stand-in', null)];
  return {
    userData,
    updateWorldMatrix: () => undefined,
    updateMatrixWorld: () => undefined,
    traverse: (visit: (node: unknown) => void) => {
      visit({ isMesh: false, userData });
      for (const mesh of meshes) visit(mesh);
    },
  };
}

/** The product's loader for the two committed models, and memory for the rest. */
function loaders(): RealisticLoaders {
  vi.stubGlobal('fetch', (input: Request) =>
    Promise.resolve(
      new Response(new Uint8Array(readFileSync(PUBLIC + input.url.slice(ORIGIN.length)))),
    ),
  );
  // What three's `FileLoader` reports a download with, which Node lacks.
  vi.stubGlobal('ProgressEvent', Event);
  const committed = compressedRealisticLoaders({ has: () => false, get: () => null });
  return {
    model: (url) =>
      COMMITTED.includes(url)
        ? committed.model(`${ORIGIN}${url}`)
        : Promise.resolve(model(url) as never),
    texture: () => Promise.resolve(texture() as never),
    sky: () => Promise.resolve(sky() as never),
    dispose: committed.dispose,
  };
}

/** Node's own, for a model read from bytes the page holds; every file is answered by a stand-in. */
const fetchOfNode = globalThis.fetch;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a view holds the first-piece belts before the ride — #4779', () => {
  /** A frame that carries nothing of the three belts', and the same with the first piece of each. */
  function firstOfEach(): {
    readonly bare: ReturnType<typeof retainedFrame>;
    readonly arrival: ReturnType<typeof retainedFrame>;
  } {
    // Open farmland with no corridor: nothing of the three belts' on any frame.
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

    // The first of each, made up and stood beside the road ahead.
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
    return { bare, arrival };
  }

  it('has the cars’, the park dressing’s and the traffic lights’ belts in the scene once prepared with none in view, and builds no program on the frame that carries the first of each', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');

    const { bare, arrival } = firstOfEach();
    const { canvas, programs } = programCountingCanvas();
    const view = threeGameRenderer.create(canvas, top);
    try {
      expect(drawnWorldOf(view)).toBe('realistic');
      // The product's order: prepared with the ride's first frame.
      await view.prepare(bare);
      expect(programs()).toBeGreaterThan(20);
      // Each belt is there, and hidden: `undefined` is a belt not built yet.
      expect(parkedCarStatsOf(view)).toMatchObject({ cars: 0, moving: 0 });
      expect(parkDressingMeshOf(view)?.visible).toBe(false);
      expect(signalPostMeshOf(view)?.visible).toBe(false);

      view.render(bare);
      const before = programs();
      view.render(arrival);
      // Non-vacuity: every one of the three drew its piece in that frame.
      expect(parkedCarStatsOf(view)).toMatchObject({ cars: 1, moving: 1 });
      expect(parkDressingMeshOf(view)).toMatchObject({ visible: true, count: 1 });
      expect(signalPostMeshOf(view)).toMatchObject({ visible: true, count: 1 });
      expect(programs() - before).toBe(0);
    } finally {
      view.destroy();
    }
  });

  it('hands the trees the ride’s clock, which paces their change of level — #5002', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const { bare } = firstOfEach();
    const paced = vi.spyOn(TreeHandOver.prototype, 'begin');
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    try {
      view.render({ ...bare, water: { ...bare.water, seconds: 7.25 } });
      expect(paced.mock.lastCall).toEqual(['full', 7.25]);
    } finally {
      view.destroy();
      paced.mockRestore();
    }
  });

  it('builds none of the three in the simple world, whatever a frame carries, and all of them once it draws the realistic one — #4791', async () => {
    // Asked for there too, each would be a hidden mesh and a program more to
    // build before every ride in the simple world, which draws none of them.
    // The `…BeltFor` suites hold what each answers for either world; this
    // holds the world the view asks them for.
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const simple = QUALITY_LADDER[0];
    const top = REALISTIC_LADDER[0];
    if (simple === undefined || top === undefined) throw new Error('no rung');
    const { bare, arrival } = firstOfEach();
    const view = threeGameRenderer.create(programCountingCanvas().canvas, simple);
    const built = (): readonly boolean[] =>
      [parkedCarStatsOf(view), parkDressingMeshOf(view), signalPostMeshOf(view)].map(
        (belt) => belt !== undefined,
      );
    try {
      await view.prepare(bare);
      view.render(bare);
      view.render(arrival);
      expect(drawnWorldOf(view)).toBe('stylised');
      expect(built()).toEqual([false, false, false]);
      // The control: the same view and frame, in the world that has them.
      view.setQuality(top);
      view.render(arrival);
      expect(drawnWorldOf(view)).toBe('realistic');
      expect(built()).toEqual([true, true, true]);
    } finally {
      view.destroy();
    }
  });
});

describe('the realistic world is built a part a task — #4736', () => {
  it('makes the drawing’s belts in the one order they are drawn in — #4736', async () => {
    // Three numbers every object as it is made, and where nothing else
    // decides between two it draws the lower number first. These belts'
    // meshes all stand at the origin, so the order they are made in is an
    // order they are drawn in, and `create` and `createInParts` run one
    // body: they agree with each other whatever that order is. This is the
    // order written down. A belt is asked for its objects as a view asks, by
    // adding it to a scene, which here only writes them down (one file
    // imports three: `three-seam.test.ts`); the two belts that add nothing
    // are not listed. So the places of `shade` and `silhouette` among the
    // others are NOT held here, and need not be: neither has an object of
    // its own to be drawn before or after another belt's.
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    const drawing = realisticDrawingOfLoadedWorld();
    if (drawing === undefined) throw new Error('no realistic world is loaded');
    const MADE_IN_ORDER = [
      'footways',
      'vegetation',
      'structures',
      'primitives',
      'riders',
      'shadows',
      'grounding',
      'gantries',
      'logos',
      'signs',
      'pavements',
      'furniture',
      'people',
      'decorations',
      'villageHouses',
    ] as const;
    interface Made {
      readonly id: number;
      readonly children: readonly Made[];
    }
    const lowestOf = (made: readonly Made[]): number =>
      made.reduce(
        (lowest, each) => Math.min(lowest, each.id, lowestOf(each.children)),
        Number.POSITIVE_INFINITY,
      );
    try {
      const firstMade = MADE_IN_ORDER.map((belt) => {
        const added: Made[] = [];
        const scene = {
          add: (...objects: Made[]) => {
            added.push(...objects);
          },
        };
        const addTo = drawing[belt].addTo.bind(drawing[belt]) as unknown as (
          to: typeof scene,
        ) => void;
        addTo(scene);
        return { belt, lowest: lowestOf(added) };
      });
      // Every belt listed made an object as it was built, or it pins nothing.
      for (const each of firstMade) expect(each.lowest, each.belt).toBeLessThan(Infinity);
      const sorted = [...firstMade].sort((a, b) => a.lowest - b.lowest);
      expect(sorted.map((each) => each.belt)).toEqual([...MADE_IN_ORDER]);
    } finally {
      drawing.dispose();
    }
  });

  it('leaves no view behind when a part throws: its context is kept for the next one, and given up once the ride has gone', async () => {
    // `realistic-textures.test.ts` §"#4736" asks this of the committed world
    // with belts already built, and is nightly. Here the part that throws is
    // the first, straight after the view and its context were made.
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    for (const { gone, contextsLost } of [
      { gone: false, contextsLost: 0 },
      { gone: true, contextsLost: 1 },
    ]) {
      const { canvas, lost, programs } = losableCanvas();
      const letGo = vi.spyOn(canvas, 'removeEventListener');
      let asks = 0;
      await expect(
        threeGameRenderer.createInParts?.(canvas, top, () => {
          asks += 1;
          if (asks === 2) throw new Error('a part could not be built');
          return asks > 2 && gone;
        }),
      ).rejects.toThrow('a part could not be built');
      // Before the context, before the first part, and whether the ride has gone.
      expect(asks).toBe(3);
      // three was disposed of on this canvas, and left it no program in use.
      expect(letGo).toHaveBeenCalled();
      expect(lost()).toBe(contextsLost);
      if (!gone) expect(programs.at(-1)).toBeNull();
    }
  });
});

describe('a view writes the far air’s ease on every frame — #4643', () => {
  it('as the frame’s own fog has it, thin or thick', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const route = northRoute(3_000, () => 10);
    const state = atStartLine(route);
    const frame = retainedFrame(
      sceneFrame({ profile: route, origin: corridorOrigin(route), state }),
    );
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    try {
      const eased = [1, 3, 1].map((times) => {
        view.render({
          ...frame,
          world: { ...frame.world, fogDensity: frame.world.fogDensity * times },
        });
        const air = airOf(view);
        if (air === undefined) throw new Error('no air');
        expect(air.farAirEase).toBe(farAirEase(air.density));
        return air.farAirEase;
      });
      // Not vacuous: the thicker fog's is another number, and the first comes back.
      expect(eased[1]).toBeLessThan(eased[0] as number);
      expect(eased[2]).toBe(eased[0]);
    } finally {
      view.destroy();
    }
  });
});

describe('a view keeps the other riders in the bodies they are drawn in — #5003', () => {
  /** Another rider, `ahead` of the rider at the origin of a road running north. */
  const at = (kind: RiderMarker['kind'], ahead: number, rideSeconds: number): RiderMarker => ({
    kind,
    x: 0,
    y: 0,
    z: ahead,
    headingX: 0,
    headingZ: 1,
    lean: 0.1,
    bodyLean: 0.05,
    pedalling: 1,
    crankAngle: ahead,
    rideSeconds,
  });

  it('through a ride’s frames: a rider passed is dissolved out and the next in, both belts told the same, and the one on the wheel behind never given a place', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const route = northRoute(3_000, () => 0);
    const bare = retainedFrame(
      sceneFrame({
        profile: route,
        origin: corridorOrigin(route),
        state: atStartLine(route),
        riderDistance: 500,
      }),
    );
    const own = bare.markers.find((marker) => marker.kind === 'rider');
    if (own === undefined) throw new Error('no rider');
    const names = (markers: readonly RiderMarker[]): readonly RiderMarker['who'][] =>
      markers.filter((marker) => marker.kind === 'remote').map((marker) => marker.who);
    const drawn: {
      readonly realistic: readonly RiderMarker['who'][];
      readonly plain: readonly RiderMarker['who'][];
      readonly dissolving: RiderMarker['who'];
      readonly standIn: number;
    }[] = [];
    let realistic: Parameters<RealisticRiderBelt['place']> | undefined;
    vi.spyOn(RealisticRiderBelt.prototype, 'place').mockImplementation((...told) => {
      realistic = told;
    });
    vi.spyOn(RiderBelt.prototype, 'place').mockImplementation((markers, fade, dissolving) => {
      if (realistic === undefined) return;
      // The one frame's own answers, to both belts.
      expect(dissolving).toBe(realistic[3]);
      expect(fade).toBe(realistic[1]);
      expect(fade).toBeDefined();
      drawn.push({
        realistic: names(realistic[0]),
        plain: names(markers),
        dissolving: dissolving?.marker?.who,
        standIn: dissolving?.standIn ?? 0,
      });
    });
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    try {
      drawn.length = 0;
      const FRAMES = 10;
      for (let frame = 0; frame <= 7 * FRAMES; frame += 1) {
        const rideSeconds = frame / FRAMES;
        // Rider 2 rides away up the road; 9 is on the wheel behind all along.
        const places = { 9: -2.2, 1: 4, 2: frame === 0 ? 7 : 25, 3: 10 };
        view.render({
          ...bare,
          markers: [
            { ...own, rideSeconds },
            ...Object.entries(places).map(([who, ahead]) => {
              const marker = at('remote', ahead, rideSeconds);
              return {
                ...marker,
                who: Number(who),
                x: own.x + own.headingX * ahead,
                y: own.y,
                z: own.z + own.headingZ * ahead,
              };
            }),
          ],
        });
      }
    } finally {
      view.destroy();
      vi.restoreAllMocks();
    }
    expect(drawn).toHaveLength(71);
    expect(drawn[0]).toMatchObject({ realistic: [1, 2], dissolving: undefined });
    expect(drawn.at(-1)).toMatchObject({ realistic: [1, 3], dissolving: undefined });
    // Out and then in, each over several frames.
    const dissolved = drawn.map((frame) => frame.dissolving);
    expect(dissolved.filter((who) => who === 2).length).toBeGreaterThan(3);
    expect(dissolved.filter((who) => who === 3).length).toBeGreaterThan(3);
    expect(dissolved.lastIndexOf(2)).toBeLessThan(dissolved.indexOf(3));
    for (const frame of drawn) {
      expect(frame.realistic).not.toContain(9);
      expect(frame.realistic.length).toBeLessThanOrEqual(2);
      // Everybody is drawn, the one dissolving in both belts and nobody else in two.
      expect([...frame.plain, ...frame.realistic].sort()).toEqual(
        [1, 2, 3, 9, ...(frame.dissolving === undefined ? [] : [Number(frame.dissolving)])].sort(),
      );
    }
  });

  it('gives no place to a nearer rider its own camera does not show, behind the eye or past either side of the frame, though none is faded', async () => {
    // The case above has its unseen rider faded, so the fade alone keeps them
    // out. Here only the camera and the width of its frame can.
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const route = northRoute(3_000, () => 0);
    const bare = retainedFrame(
      sceneFrame({
        profile: route,
        origin: corridorOrigin(route),
        state: atStartLine(route),
        riderDistance: 500,
      }),
    );
    const own = bare.markers.find((marker) => marker.kind === 'rider');
    if (own === undefined) throw new Error('no rider');
    // How far ahead of the eye somebody `ahead` metres up the road is.
    const { eye } = cameraRig(bare.camera);
    const depth = (ahead: number): number =>
      (own.x - eye.x) * own.headingX + (own.z - eye.z) * own.headingZ + ahead;
    const [BEHIND, RIGHT, LEFT] = [9, 8, 7];
    // Metres ahead of the rider, and to the side of them.
    const places: readonly (readonly [who: number, ahead: number, aside: number])[] = [
      [1, 14, 0],
      [2, 18, 0],
      [BEHIND, -8, 2],
      [RIGHT, -3.5, 2],
      [LEFT, 0, -6],
    ];
    expect(depth(-8)).toBeLessThan(0);
    expect(depth(-3.5)).toBeGreaterThan(0);
    const drawn: (readonly RiderMarker['who'][])[] = [];
    let all: readonly RiderMarker[] = [];
    vi.spyOn(RealisticRiderBelt.prototype, 'place').mockImplementation((markers, fade) => {
      const others = markers.filter((marker) => marker.kind === 'remote');
      if (others.length === 0) return;
      drawn.push(others.map((marker) => marker.who));
      // Not vacuous: there is a fade, and it leaves all five alone.
      expect(fade).toBeDefined();
      expect(all).toHaveLength(places.length);
      for (const other of all) expect(riderFaded(other, fade)).toBe(0);
    });
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    try {
      // Longer than anybody must be better placed for to take a place.
      for (let frame = 0; frame <= 70; frame += 1) {
        const rideSeconds = frame / 10;
        all = places.map(([who, ahead, aside]) => ({
          ...at('remote', ahead, rideSeconds),
          who,
          x: own.x + own.headingX * ahead + own.headingZ * aside,
          y: own.y,
          z: own.z + own.headingZ * ahead - own.headingX * aside,
        }));
        view.render({ ...bare, markers: [{ ...own, rideSeconds }, ...all] });
      }
    } finally {
      view.destroy();
      vi.restoreAllMocks();
    }
    expect(drawn).toHaveLength(71);
    for (const realistic of drawn) expect(realistic).toEqual([1, 2]);
  });

  it('draws a bicycle’s two calls for each level somebody is seen at: two alone, four with anybody else, two when they are faded out — #5037', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    const riders = realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no realistic world is loaded');
    // The eye behind the rider, looking along the road at them.
    const line = { eyeX: 0, eyeZ: -8, riderX: 0, riderZ: 0, alongX: 0, alongZ: 1 };
    const [rider, ahead, between] = [at('rider', 0, 1), at('bot', 6, 1), at('bot', -3, 1)];
    expect(riderFaded(ahead, line)).toBe(0);
    expect(riderFaded(between, line)).toBe(1);
    const seen = (markers: readonly RiderMarker[]): readonly string[] => {
      riders.place(markers, line);
      return ['near', 'mid'].flatMap((level) => {
        const slot = markers.findIndex((_, each) => riders.bicycleIn(each).level === level);
        if (slot < 0) return [];
        const { paint, parts } = riders.bicycleIn(slot);
        return [paint, parts].filter((mesh) => mesh.visible).map(() => level);
      });
    };
    try {
      expect(seen([rider])).toEqual(['near', 'near']);
      expect(seen([rider, ahead])).toEqual(['near', 'near', 'mid', 'mid']);
      expect(seen([rider, between])).toEqual(['near', 'near']);
      // One of them seen is enough for the level, whichever is placed last.
      expect(seen([rider, ahead, between])).toEqual(['near', 'near', 'mid', 'mid']);
      expect(seen([rider, between, ahead])).toEqual(['near', 'near', 'mid', 'mid']);
    } finally {
      riders.dispose();
    }
  });

  it('hangs a haze in each blurred wheel, at its hub, turned with the bars and gone with the rider — #5037', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    const riders = realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no realistic world is loaded');
    const line = { eyeX: 0, eyeZ: -8, riderX: 0, riderZ: 0, alongX: 0, alongZ: 1 };
    type Haze = Parameters<Parameters<RealisticRiderBelt['eachHaze']>[0]>;
    const given = (): readonly { at: Haze[0]; share: number }[] => {
      const found: { at: Haze[0]; share: number }[] = [];
      riders.eachHaze((wheel, share) => found.push({ at: wheel.clone(), share }));
      return found;
    };
    // Twenty frames at 9 m/s and 60 frames a second, on a lean, in a bend.
    const frame = (step: number, kinds: readonly RiderMarker[]): void => {
      riders.place(
        kinds.map((each) => ({
          ...each,
          headingX: 0.6,
          headingZ: 0.8,
          steer: 0.2,
          wheelAngle: (step * 9) / 60 / WHEEL_RADIUS,
        })),
        line,
      );
    };
    const both = [at('rider', 0, 1), { ...at('bot', 6, 1), x: 3 }];
    try {
      frame(0, both);
      expect(given()).toEqual([]);
      for (let step = 1; step <= 20; step += 1) frame(step, both);
      const hazes = given();
      expect(hazes.map(({ share }) => share)).toEqual([1, 1, 1, 1]);
      for (const slot of [0, 1]) {
        const { parts, at: instance } = riders.bicycleIn(slot);
        const world = parts.matrix.clone();
        parts.getMatrixAt(instance, world);
        const steer = parts.geometry.getAttribute('oylRiderInstance').getX(instance);
        // Not vacuous: the bars are turned.
        expect(Math.abs(steer)).toBeGreaterThan(0.01);
        for (const [index, wheel, hub] of [
          [0, 'wheelR', AERO_REAR_HUB_Z],
          [1, 'wheelF', AERO_FRONT_HUB_Z],
        ] as const) {
          const haze = hazes[2 * slot + index]?.at ?? parts.matrix.clone();
          // Points of the haze's own plane land where the wheel's own do.
          for (const [y, z] of [
            [0, 0],
            [0.25, 0],
            [0, 0.25],
          ] as const) {
            const moved = movedBikePoint(
              wheel,
              { x: 0, y: WHEEL_RADIUS + y, z: hub + z },
              { steer, wheel: 0, crank: 0, pedals: [0, 0] },
            );
            const expected = parts.position
              .clone()
              .set(moved.x, moved.y, moved.z)
              .applyMatrix4(world);
            const got = parts.position.clone().set(0, y, z).applyMatrix4(haze);
            expect(got.distanceTo(expected), `${wheel} of ${String(slot)}`).toBeLessThan(1e-5);
          }
        }
      }
      // One who is faded out between the eye and the rider takes their hazes with them.
      const between = [at('rider', 0, 1), at('bot', -3, 1)];
      frame(21, between);
      expect(riderFaded(between[1] as RiderMarker, line)).toBe(1);
      expect(given()).toHaveLength(2);
      riders.setShown(false);
      expect(given()).toEqual([]);
    } finally {
      riders.dispose();
    }
  });

  it('hands a view’s frames those hazes, with its silhouettes and without them — #5037', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const route = northRoute(3_000, () => 0);
    const bare = retainedFrame(
      sceneFrame({
        profile: route,
        origin: corridorOrigin(route),
        state: atStartLine(route),
        riderDistance: 500,
      }),
    );
    const placed = vi.spyOn(RiderSilhouetteBelt.prototype, 'place');
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    const render = (step: number): void => {
      view.render({
        ...bare,
        markers: bare.markers.map((marker) => ({ ...marker, wheelAngle: 0.44 * step })),
      });
    };
    try {
      render(0);
      const belt = placed.mock.contexts[0] as RiderSilhouetteBelt;
      expect(belt.mesh.count).toBe(1);
      for (let step = 1; step <= 20; step += 1) render(step);
      const told = belt.mesh.geometry.getAttribute('oylThrow');
      expect(belt.mesh.count).toBe(3);
      expect([0, 1, 2].map((slot) => told.getW(slot))).toEqual([1, 1, 0]);
      riderSilhouettesOf(view, false);
      render(21);
      expect(belt.mesh.count).toBe(2);
      expect(belt.mesh.visible).toBe(true);
    } finally {
      view.destroy();
      vi.restoreAllMocks();
    }
  });

  it('leaves none of those hazes behind in the simple world — #5037', async () => {
    // The mesh stays on the scene when the realistic drawing is disposed of, and
    // nothing places it again: hazes left in it would hang there for the ride.
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const simple = QUALITY_LADDER[0];
    const top = REALISTIC_LADDER[0];
    if (simple === undefined || top === undefined) throw new Error('no rung');
    const route = northRoute(3_000, () => 0);
    const bare = retainedFrame(
      sceneFrame({
        profile: route,
        origin: corridorOrigin(route),
        state: atStartLine(route),
        riderDistance: 500,
      }),
    );
    const placed = vi.spyOn(RiderSilhouetteBelt.prototype, 'place');
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    const render = (step: number): void => {
      view.render({
        ...bare,
        markers: bare.markers.map((marker) => ({ ...marker, wheelAngle: 0.44 * step })),
      });
    };
    try {
      for (let step = 0; step <= 20; step += 1) render(step);
      const { mesh } = placed.mock.contexts[0] as RiderSilhouetteBelt;
      const drawn = (): boolean => mesh.parent !== null && mesh.visible && mesh.count > 0;
      expect(drawn()).toBe(true);
      view.setQuality(simple);
      render(21);
      expect(drawnWorldOf(view)).toBe('stylised');
      expect(drawn()).toBe(false);
    } finally {
      view.destroy();
      vi.restoreAllMocks();
    }
  });

  it('draws the realistic body in the share the stand-in leaves, where the stand-in is and as large, and eases no posture from one rider into the next', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    const riders = realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no realistic world is loaded');
    const plain = new RiderBelt();
    plain.setWorld('realistic');
    const remote = { ...at('remote', 6, 100), who: 3 };
    const dissolving = { marker: remote, standIn: 0.25 };
    const fadeOf = (mesh: { geometry: { getAttribute(name: string): unknown } }, slot: number) =>
      (mesh.geometry.getAttribute('oylRiderInstance') as { getY(at: number): number }).getY(slot);
    const placeOf = (mesh: { instanceMatrix: { array: ArrayLike<number> } }, slot: number) =>
      Array.from(mesh.instanceMatrix.array).slice(slot * 16, slot * 16 + 16);
    try {
      riders.place([at('rider', 0, 100), remote], undefined, [], dissolving);
      plain.place([remote], undefined, dissolving);
      const [own, other] = [riders.bicycleIn(0), riders.bicycleIn(1)];
      // The rider's own bicycle near, everybody else's a cheaper one: #5037.
      expect([own.level, other.level]).toEqual(['near', 'mid']);
      for (const which of ['paint', 'parts'] as const) {
        expect(fadeOf(own[which], own.at)).toBe(0);
        expect(fadeOf(other[which], other.at)).toBe(0.25);
      }
      expect(fadeOf(riders.helmets, 1)).toBe(0.25);
      expect(fadeOf(plain.meshes.bodies, 0)).toBe(-0.25);
      // One bicycle's place and lean, twice: the wheels do not move as the body changes.
      const [detailed, standIn] = [placeOf(other.paint, other.at), placeOf(plain.meshes.bodies, 0)];
      detailed.forEach((value, index) => {
        expect(value, String(index)).toBeCloseTo(standIn[index] ?? Number.NaN, 6);
      });

      // And one body's size, by the realistic one's own skeleton: the head and
      // the shoulders do not drop, nor the elbows come in, as it changes.
      riders.place([at('rider', 0, 100), { ...at('remote', 0, 100), lean: 0, bodyLean: 0 }]);
      const body = riders.bodiesOf('male')[1];
      if (body === undefined) throw new Error('no second rider');
      body.updateWorldMatrix(true, true);
      const boneAt = (name: string): { x: number; y: number; z: number } => {
        const bone = body.skeleton.bones.find((each) => each.name === name);
        if (bone === undefined) throw new Error(`no bone ${name}`);
        const { x, y, z } = bone.getWorldPosition(body.position.clone());
        return { x: Math.abs(x), y, z };
      };
      const parts = RIDER_STAND_IN_PARTS_BY_BODY.male;
      const endsOf = (name: string): readonly { x: number; y: number; z: number }[] => {
        const part = parts.find((each) => each.name === name);
        if (part?.solid.shape !== 'tube') throw new Error(`no tube ${name}`);
        const { length } = part.solid;
        return [-length / 2, length / 2].map((along) => ({
          x: Math.abs(part.x - along * Math.cos(part.pitch) * Math.sin(part.roll)),
          y: part.y + along * Math.cos(part.pitch) * Math.cos(part.roll),
          z: part.z + along * Math.sin(part.pitch),
        }));
      };
      const helmet = parts.find((each) => each.name === 'helmet');
      const off = (one: { x: number; y: number; z: number } | undefined, bone: string): number => {
        const other = boneAt(bone);
        if (one === undefined) return Number.NaN;
        return Math.hypot(one.x - other.x, one.y - other.y, one.z - other.z);
      };
      // Within the few centimetres a stroke and a breath move them by.
      expect(off(endsOf('upper arm 1')[0], 'upperarm01L')).toBeLessThan(0.05);
      expect(off(endsOf('upper arm 1')[1], 'lowerarm01L')).toBeLessThan(0.05);
      expect(off(helmet, 'head')).toBeLessThan(0.1);

      // Somebody standing on a climb takes the slot of somebody who sat in it:
      // posed as they are, at once, and not risen into it from the other's seat.
      const riding = { power: 380, cadence: 58, grade: 9, speed: 4 };
      const climbing = (who: number, rideSeconds: number): RiderMarker => ({
        ...at('remote', 6, rideSeconds),
        who,
        riding,
      });
      const headOf = (): readonly number[] => placeOf(riders.helmets, 1);
      riders.place([at('rider', 0, 200), climbing(4, 200)]);
      const alone = headOf();
      riders.place([at('rider', 0, 200.1), { ...at('remote', 6, 200.1), who: 5 }]);
      const seated = headOf();
      riders.place([at('rider', 0, 200.1), climbing(4, 200.1)]);
      const taken = headOf();
      const apart = (one: readonly number[], other: readonly number[]): number =>
        Math.hypot(...[12, 13, 14].map((each) => (one[each] ?? 0) - (other[each] ?? 0)));
      expect(apart(alone, seated)).toBeGreaterThan(0.05);
      expect(apart(taken, alone)).toBeLessThan(apart(alone, seated) / 5);
    } finally {
      riders.dispose();
      plain.dispose();
    }
  });
});

describe('a view grounds a route’s own lamps and benches — #4876', () => {
  it('draws one blob more for a bench beside the rider, at the bench, and none once it is gone', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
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
    expect(bare.setOut ?? []).toEqual([]);
    const ahead = drawnRoadFrame(route, origin, 1_008);
    if (ahead === undefined) throw new Error('no road');
    const bench = {
      kind: 'bench',
      x: ahead.x + ahead.normalX * 6,
      y: 10,
      z: ahead.z + ahead.normalZ * 6,
      rotation: 0,
    } as const;
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    try {
      view.render(bare);
      const before = groundBlobsOf(view);
      view.render({ ...bare, setOut: [bench] });
      const seated = groundBlobsOf(view);
      expect(seated.blobs).toBe(before.blobs + 1);
      // The last of them, after every other caster's, and near the bench: a
      // blob leans away from the sun by less than the bench is high and deep.
      const [x, , z] = seated.matrices.slice(before.blobs * 16 + 12);
      expect(Math.hypot((x as number) - bench.x, (z as number) - bench.z)).toBeLessThan(1.5);
      view.render(bare);
      expect(groundBlobsOf(view).blobs).toBe(before.blobs);
    } finally {
      view.destroy();
    }
  });
});

describe('a view lights a rider with the ground it draws — #4877', () => {
  /** What the ground gives back at a rider, read through a rider's own program as three binds it. */
  function lightOffTheGround(): readonly (readonly number[])[] {
    const riders = realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no world');
    let taught: { onBeforeCompile(shader: unknown, renderer: unknown): void } | undefined;
    riders.group.traverse((node) => {
      const { material } = node as { material?: Parameters<typeof takesRiderShade>[0] };
      if (material !== undefined && takesRiderShade(material)) taught ??= material as never;
    });
    if (taught === undefined) throw new Error('no part of a rider takes the ground’s light');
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
        'color_fragment',
        'roughnessmap_fragment',
        'lights_physical_fragment',
        'lights_fragment_maps',
        'lights_fragment_end',
        'fog_fragment',
      ]),
      uniforms: {} as Record<string, { value: { toArray(): number[] } } | undefined>,
    };
    taught.onBeforeCompile(shader, undefined);
    return ['oylBounceSun', 'oylBounceSky'].map((name) => {
      const uniform = shader.uniforms[name];
      if (uniform === undefined) throw new Error(`no ${name}`);
      return uniform.value.toArray();
    });
  }

  it('in the snow’s colour where the winter has whitened it, and in the bare ground’s where it has not', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const route = northRoute(3_000, () => 10, { latitude: 61 });
    const frame = retainedFrame(
      sceneFrame({ profile: route, origin: corridorOrigin(route), state: atStartLine(route) }),
    );
    const snowed = groundColourIn(frame.world, 1);
    // Not vacuous: a full winter here whitens this ground.
    expect(snowed).not.toBe(frame.world.groundColour);
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    const lit = (winter: number, groundColour: number): readonly (readonly number[])[] => {
      view.setSeason({ holiday: undefined, nature: { autumn: 0, winter } });
      view.render({ ...frame, world: { ...frame.world, groundColour } });
      return lightOffTheGround();
    };
    try {
      const bare = lit(0, frame.world.groundColour);
      const winter = lit(1, frame.world.groundColour);
      // The sun's light off it and the sky's, each what a ground of the snow's own colour gives.
      expect(winter).toEqual(lit(0, snowed));
      for (const light of [0, 1]) {
        for (const channel of [0, 1, 2]) {
          expect(winter[light]?.[channel]).toBeGreaterThan(bare[light]?.[channel] as number);
        }
      }
      // And the thaw gives it back.
      expect(lit(0, frame.world.groundColour)).toEqual(bare);
    } finally {
      view.destroy();
    }
  });

  it('in the grass’s colour on an October and a January day, as the ground is drawn — #4837', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const route = northRoute(3_000, () => 10, { latitude: 51.5 });
    const frame = retainedFrame(
      sceneFrame({ profile: route, origin: corridorOrigin(route), state: atStartLine(route) }),
    );
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    const lit = (season: Season, groundColour: number): readonly (readonly number[])[] => {
      view.setSeason(season);
      view.render({ ...frame, world: { ...frame.world, groundColour } });
      return lightOffTheGround();
    };
    const { groundColour } = frame.world;
    try {
      const july = lit(NO_SEASON, groundColour);
      for (const [month, day] of [
        [10, 20],
        [1, 15],
      ] as const) {
        const { nature } = seasonOn({ year: 2026, month, day }, 'north', 51.5, false);
        const { drawn } = groundNowIn(
          frame.world,
          nature.autumn,
          nature.winter,
          leavesIn(nature).bare,
        );
        const today = lit({ holiday: undefined, nature }, groundColour);
        expect(today).not.toEqual(july);
        // A July on ground of that day's colour gives the same light.
        expect(today).toEqual(lit(NO_SEASON, drawn));
      }
    } finally {
      view.destroy();
    }
  });

  it('in the bare ground’s on a July day above the tree line, and the snow’s in January — #5026', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const route = northRoute(3_000, (along) => 3_250 + along / 20, { latitude: 39.66 });
    const frame = retainedFrame(
      sceneFrame({ profile: route, origin: corridorOrigin(route), state: atStartLine(route) }),
    );
    const road = [...frame.corridor.vertices];
    const heights = [...route.elevations];
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    const lit = (season: Season, groundColour: number): readonly (readonly number[])[] => {
      view.setSeason(season);
      view.render({ ...frame, world: { ...frame.world, groundColour } });
      return lightOffTheGround();
    };
    const { groundColour, snow } = frame.world;
    const on = (month: number): Season =>
      seasonOn({ year: 2026, month, day: 15 }, 'north', 39.66, false);
    try {
      // With no season told, it is the snow the stylised world draws all year.
      expect(groundColour).not.toBe(snow.bareColour);
      expect(lit(on(7), groundColour)).toEqual(lit(NO_SEASON, snow.bareColour));
      expect(lit(on(1), groundColour)).toEqual(lit(NO_SEASON, groundColour));
      // The snow is a colour: the road a trainer's grade is read from is where it was.
      expect([...frame.corridor.vertices]).toStrictEqual(road);
      expect([...route.elevations]).toStrictEqual(heights);
    } finally {
      view.destroy();
    }
  });
});

describe('a view lets the sun through the leaves on a clear day alone — #4981', () => {
  it('into the uniform a crown’s own program reads, and none at dusk, in rain or under an overcast', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const route = northRoute(3_000, () => 10);
    const frame = retainedFrame(
      sceneFrame({ profile: route, origin: corridorOrigin(route), state: atStartLine(route) }),
    );
    const vegetation = realisticDrawingOfLoadedWorld()?.vegetation;
    const crowns = (['tree-broadleaf', 'tree-conifer'] as const).flatMap((kind) => {
      const levels = vegetation?.levelsOf(kind);
      return [...(levels?.full ?? []), ...(levels?.middle ?? [])].flat();
    });
    expect(crowns.length).toBeGreaterThan(10);
    const uniforms = crowns.map((mesh) => {
      const chunks = (names: readonly string[]): string =>
        names.map((name) => `#include <${name}>`).join('\n');
      const shader = {
        vertexShader: chunks([
          ...['common', 'fog_pars_vertex', 'uv_vertex', 'color_vertex', 'defaultnormal_vertex'],
          ...['begin_vertex', 'project_vertex', 'fog_vertex'],
        ]),
        fragmentShader: chunks([
          ...['common', 'map_pars_fragment', 'normalmap_pars_fragment', 'fog_pars_fragment'],
          ...['clipping_planes_fragment', 'map_fragment', 'color_fragment', 'alphatest_fragment'],
          ...['normal_fragment_maps', 'lights_fragment_end', 'opaque_fragment', 'fog_fragment'],
        ]),
        uniforms: {} as Record<string, { value: unknown } | undefined>,
      };
      const material = [mesh?.material].flat()[0] as unknown as {
        onBeforeCompile(shader: unknown, renderer: unknown): void;
      };
      material.onBeforeCompile(shader, undefined);
      // Its leaves' layer alone, and before the shade of its place is taken off the light (#4641).
      const { fragmentShader } = shader;
      const added = fragmentShader.indexOf(
        'reflectedLight.directDiffuse += directionalLights[ 0 ]',
      );
      expect(
        fragmentShader.slice(fragmentShader.indexOf('#include <lights_fragment_end>'), added),
      ).toContain('if ( oylLayerCut[ oylLayerOf() ] > 0.5 ) {');
      expect(added).toBeLessThan(
        fragmentShader.indexOf('reflectedLight.directDiffuse *= vOylPlace.x;'),
      );
      return shader.uniforms['oylLeafThrough'];
    });
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    const through = (weather: typeof frame.weather): readonly unknown[] => {
      view.render(weather === undefined ? frame : { ...frame, weather });
      return [...new Set(uniforms.map((uniform) => uniform?.value))];
    };
    try {
      expect(through(undefined)).toEqual([1]);
      expect(through({ rain: false, dusk: true })).toEqual([0]);
      expect(through(undefined)).toEqual([1]);
      expect(through({ rain: true, dusk: false })).toEqual([0]);
      expect(through({ rain: false, dusk: false, overcast: true })).toEqual([0]);
    } finally {
      view.destroy();
    }
  });
});

describe('a view casts dusk’s firm shadow at dusk and no other time — #4877', () => {
  it('under an open sky at dusk, and the day’s by day, in cloud and in rain', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const route = northRoute(3_000, () => 10);
    const frame = retainedFrame(
      sceneFrame({ profile: route, origin: corridorOrigin(route), state: atStartLine(route) }),
    );
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    const cast = (weather: NonNullable<typeof frame.weather> | undefined): unknown => {
      view.render({ ...frame, weather });
      return realisticSilhouetteOf(view)?.rim;
    };
    try {
      expect(cast(undefined)).toBe(DAY_RIM);
      expect(cast({ rain: false, dusk: true })).toBe(DUSK_RIM);
      expect(cast({ rain: true, dusk: true })).toBe(DAY_RIM);
      expect(cast({ rain: false, dusk: true })).toBe(DUSK_RIM);
      expect(cast({ rain: false, dusk: false, overcast: true })).toBe(DAY_RIM);
      expect(cast({ rain: false, dusk: false })).toBe(DAY_RIM);
    } finally {
      view.destroy();
    }
  });
});

describe('a broadleaf is ready for winter before the ride — #4886', () => {
  it('has every crown put in order by the load, one a step, and none by the first winter frame', async () => {
    Object.assign(crowns, { ordered: 0, inAStep: 0, mostInAStep: 0, fromSides: 0 });
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    const belt = realisticVegetationOfLoadedWorld();
    if (belt === undefined) throw new Error('no world');
    const { full, middle } = belt.levelsOf('tree-broadleaf');
    const trees = [...full, ...middle].flatMap((meshes) => meshes ?? []);
    expect(trees.length).toBeGreaterThan(20);
    // Every one of them, and the thorn.
    const byTheLoad = crowns.ordered;
    expect(byTheLoad).toBeGreaterThan(trees.length);
    // #4931: and from each of its sides for summer, in the same step.
    expect(crowns.fromSides).toBe(byTheLoad);
    // Each behind a place of its own where the load may be put down.
    expect(crowns.mostInAStep).toBe(1);

    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const route = northRoute(3_000, () => 10, { latitude: 51.5 });
    const frame = sceneFrame({
      profile: route,
      origin: corridorOrigin(route),
      state: atStartLine(route),
    });
    const inFull = (): readonly boolean[] =>
      trees.map(({ geometry }) => geometry.drawRange.count >= (geometry.getIndex()?.count ?? 0));
    // No view has drawn one yet, so each still has the index it came with, whole.
    expect(new Set(inFull())).toEqual(new Set([true]));
    /** Each tree's triangles in the order they are drawn, a triangle to a word. */
    const drawnInOrder = (): readonly (readonly string[])[] =>
      trees.map(({ geometry }) => {
        const corners = [...(geometry.getIndex()?.array ?? [])];
        return corners.flatMap((_, at) =>
          at % 3 === 0 ? [corners.slice(at, at + 3).join(' ')] : [],
        );
      });
    const inSummer = drawnInOrder();
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    try {
      view.render(frame);
      view.setSeason({ holiday: undefined, nature: { autumn: 0, winter: 1 } });
      view.render(frame);
      expect(crowns.ordered).toBe(byTheLoad);
      expect(crowns.fromSides).toBe(byTheLoad);
      // Not vacuous: that frame thinned the very crowns.
      expect(inFull()).not.toContain(true);
      // And by the load's order, or what it left out was one end of each: the
      // same triangles, otherwise arranged.
      drawnInOrder().forEach((triangles, at) => {
        expect(triangles).not.toEqual(inSummer[at]);
        expect([...triangles].sort()).toEqual([...(inSummer[at] ?? [])].sort());
      });
    } finally {
      view.destroy();
    }
  });
});

describe('a season that changes while a view draws — #4942', () => {
  /** A view of a wood of broadleaves, and what it builds. */
  async function inAWood() {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const route = northRoute(3_000, () => 10, { latitude: 51.5 });
    const plain = retainedFrame(
      sceneFrame({ profile: route, origin: corridorOrigin(route), state: atStartLine(route) }),
    );
    const { x, z, headingZ } = plain.camera;
    const wood: typeof plain = {
      ...plain,
      scatter: Array.from({ length: 40 }, (_, at) => ({
        kind: 'tree-broadleaf',
        x: x + (at % 2 === 0 ? 6 : -6),
        y: 10,
        z: z + (12 + at * 3) * Math.sign(headingZ),
        rotation: at,
        scale: 1,
        variant: at,
      })),
    };
    const { canvas, programs, sources } = programCountingCanvas();
    const view = threeGameRenderer.create(canvas, top);
    const turnTo = (winter: number): void =>
      view.setSeason({ holiday: undefined, nature: { autumn: 0, winter } });
    /** How many programs the next frame builds, and whether each is a broadleaf's with leaves down, or falling. */
    const built = () => {
      const [before, written] = [programs(), sources().length];
      view.render(wood);
      const texts = sources().slice(written);
      const naming = (define: string): number =>
        texts.filter((text) => new RegExp(`#define ${define}\\s`).test(text)).length / 2;
      return {
        programs: programs() - before,
        down: naming('OYL_LEAVES_DOWN'),
        falling: naming('OYL_LEAVES_FALLING'),
      };
    };
    return { view, wood, turnTo, built };
  }

  it('builds one program as the first leaves come down and one as the last do, and none after that', async () => {
    const { view, wood, turnTo, built } = await inAWood();
    try {
      await view.prepare(wood);
      const none = { programs: 0, down: 0, falling: 0 };
      const on = (winter: number) => {
        turnTo(winter);
        return built();
      };
      expect(on(0)).toEqual(none);
      expect(on(0.1)).toEqual({ programs: 1, down: 1, falling: 1 });
      expect(on(0.3)).toEqual(none);
      expect(on(0.5)).toEqual({ programs: 1, down: 1, falling: 0 });
      // The showcase's second time round.
      for (const winter of [0, 0.1, 0.5, 0]) expect(on(winter), String(winter)).toEqual(none);
    } finally {
      view.destroy();
    }
  });

  it('is not a ride’s: told its season before it is prepared, it builds none as it rides', async () => {
    for (const winter of [0.1, 0.5]) {
      const { view, wood, turnTo, built } = await inAWood();
      try {
        turnTo(winter);
        await view.prepare(wood);
        expect(built(), String(winter)).toEqual({ programs: 0, down: 0, falling: 0 });
      } finally {
        view.destroy();
      }
    }
  });
});

describe('a view colours the far hills from the ground it draws — #4886, #4837', () => {
  it('in July’s green, in autumn’s and in winter’s, the fields and woods over there as the grass here', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const route = northRoute(3_000, () => 10, { latitude: 51.5 });
    const frame = retainedFrame(
      sceneFrame({ profile: route, origin: corridorOrigin(route), state: atStartLine(route) }),
    );
    const told = vi.spyOn(HorizonRing.prototype, 'update');
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    const on = (month: number, day: number): Season =>
      seasonOn({ year: 2026, month, day }, 'north', 51.5, false);
    /** The hills as the view colours them on a day, and the ground it hazes them from. */
    const hillsOn = (season: Season) => {
      view.setSeason(season);
      view.render(frame);
      const call = told.mock.calls.at(-1);
      const colours = call?.[8]?.colours;
      if (colours === undefined) throw new Error('the hills are not land');
      return { colours, ground: call?.[7] };
    };
    try {
      const summer = hillsOn(NO_SEASON);
      const { groundColour } = frame.world;
      expect(summer.ground).toBe(groundColour);
      for (const [season, grass] of [
        [on(10, 20), grassInSeason(groundColour, on(10, 20).nature.autumn, 0)],
        [on(1, 15), grassInSeason(groundColour, 0, 1)],
      ] as const) {
        const { colours, ground } = hillsOn(season);
        expect(ground).toBe(grass);
        expect(grass).not.toBe(groundColour);
        // A green field over there is the share of this grass that it was of July's.
        for (const channel of [0, 1, 2] as const) {
          expect(colours.deep[channel] / colours.ground[channel]).toBeCloseTo(
            summer.colours.deep[channel] / summer.colours.ground[channel],
            9,
          );
        }
      }
    } finally {
      view.destroy();
      told.mockRestore();
    }
  });

  it('with the leaves the trees here have, in the south’s December too, and under the snow that lies here — #4837', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const told = vi.spyOn(HorizonRing.prototype, 'update');
    const linear = (colour: number): [number, number, number] => {
      const channel = (shift: number): number => {
        const value = ((colour >> shift) & 0xff) / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      };
      return [channel(16), channel(8), channel(0)];
    };
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    try {
      for (const [latitude, month, day] of [
        // Autumn is over here and its last leaves are up, and brown.
        [30, 12, 25],
        [51.5, 12, 27],
        // And here half the ground or more is white.
        [61, 12, 27],
      ] as const) {
        const route = northRoute(3_000, () => 10, { latitude });
        const frame = retainedFrame(
          sceneFrame({ profile: route, origin: corridorOrigin(route), state: atStartLine(route) }),
        );
        const { nature } = seasonOn({ year: 2026, month, day }, 'north', latitude, false);
        const leaves = leavesIn(nature);
        const now = groundNowIn(frame.world, nature.autumn, nature.winter, leaves.bare);
        view.setSeason({ holiday: undefined, nature });
        view.render(frame);
        const colours = told.mock.calls.at(-1)?.[8]?.colours;
        if (colours === undefined) throw new Error('the hills are not land');
        const [grass, drawn] = [linear(now.grass), linear(now.drawn)];
        const asHere = hillColours(grass, drawn, nature.autumn, leaves, now.snowCover);
        for (const land of ['ground', 'pale', 'deep', 'wood', 'rock'] as const) {
          for (const channel of [0, 1, 2] as const) {
            expect(colours[land][channel], `${land} at ${String(latitude)}`).toBeCloseTo(
              asHere[land][channel],
              6,
            );
          }
        }
        if (latitude === 30) {
          expect(nature.autumn).toBe(0);
          expect(leaves.turned).toBeGreaterThan(0.1);
          expect(leaves.bare).toBeLessThan(1);
        } else expect(leaves).toEqual({ bare: 1, turned: expect.any(Number) as number });
        if (latitude === 61) {
          expect(now.snowCover).toBeGreaterThan(0.5);
          // The hills are as white as the ground before them, and their woods lighter for it.
          expect(colours.ground[1]).toBeGreaterThan(3 * grass[1]);
          expect(colours.wood[1]).toBeGreaterThan(
            2 * hillColours(grass, grass, nature.autumn, leaves, now.snowCover).wood[1],
          );
        }
      }
    } finally {
      view.destroy();
      told.mockRestore();
    }
  });
});

describe('a film shot’s own world, in the capture build and no other — #4962', () => {
  const page = globalThis as CaptureFilmTarget;
  const SHOT: FilmShot = {
    from: 0,
    seconds: 1,
    keys: [],
    ease: 'linear',
    millimetres: 35,
    golden: { elevationDegrees: 15, bearingDegrees: 270 },
  };
  /** A page the capture tool has asked for a shot, in a build of `mode`. */
  const asked = (mode: string): void => {
    vi.stubEnv('MODE', mode);
    page[CAPTURE_SHOT_KEY] = SHOT;
  };

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    delete page[CAPTURE_SHOT_KEY];
  });

  it('draws every tree at its finest and lets the sun through its leaves', async () => {
    const built = async () => {
      // Loaded again: what a plant is taught, it keeps.
      await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
      const vegetation = realisticDrawingOfLoadedWorld()?.vegetation;
      const levels = vegetation?.levelsOf('tree-broadleaf');
      const crown = levels?.full[0] ?? [];
      return {
        full: (crown[0]?.instanceMatrix.array.length ?? 0) / 16,
        shrubs: (vegetation?.levelsOf('shrub').full[0]?.[0]?.instanceMatrix.array.length ?? 0) / 16,
        lit: crown.some((mesh) =>
          [mesh.material]
            .flat()
            .some((each) => each.customProgramCacheKey().includes(FILM_SUN_MARK)),
        ),
        // #4981: and by one rule of the two, never both.
        through: crown.some((mesh) =>
          [mesh.material]
            .flat()
            .some((each) => each.customProgramCacheKey().includes('oyl-leaf-through')),
        ),
      };
    };
    const ridden = await built();
    asked('production');
    expect(await built()).toEqual(ridden);
    asked(CAPTURE_MODE);
    const filmed = await built();
    expect(filmed.full).toBe(FILM_PLANTS);
    // Enough for every tree a shot sees at once, near and far.
    expect(filmed.full).toBeGreaterThanOrEqual(200);
    expect(ridden.full).toBeLessThan(50);
    expect(filmed.shrubs).toBeGreaterThan(ridden.shrubs);
    expect([ridden.lit, filmed.lit]).toEqual([false, true]);
    expect([ridden.through, filmed.through]).toEqual([true, false]);
  });

  it('takes the bushes that keep their leaves down in golden light alone, and once — #4971', async () => {
    /** Each bush's own colour, as the drawn world has it. */
    const bushes = async (): Promise<Readonly<Record<string, readonly number[]>>> => {
      await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
      const shapes = realisticDrawingOfLoadedWorld()?.vegetation.levelsOf('shrub').full ?? [];
      const colours: Record<string, readonly number[]> = {};
      shapes.forEach((meshes, shape) => {
        const { color } = [meshes[0]?.material].flat()[0] as unknown as {
          readonly color: { readonly r: number; readonly g: number; readonly b: number };
        };
        colours[REALISTIC_VEGETATION.shrub[shape]?.name ?? ''] = [color.r, color.g, color.b];
      });
      return colours;
    };
    const ridden = await bushes();
    asked('production');
    expect(await bushes()).toEqual(ridden);
    asked(CAPTURE_MODE);
    page[CAPTURE_SHOT_KEY] = { ...SHOT, golden: undefined };
    expect(await bushes()).toEqual(ridden);
    asked(CAPTURE_MODE);
    const golden = await bushes();
    const kept = Object.keys(ridden).filter((name) => !turnsInAutumnShape(name));
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(Object.keys(ridden).length);
    for (const [name, was] of Object.entries(ridden)) {
      const share = kept.includes(name) ? GOLDEN_BUSHES : [1, 1, 1];
      golden[name]?.forEach((is, at) => {
        expect(is, name).toBeCloseTo((was[at] as number) * (share[at] as number), 9);
      });
    }
    // A second view of the same world does not take them down again.
    const { color } = [
      realisticDrawingOfLoadedWorld()?.vegetation.levelsOf('shrub').full[0]?.[0]?.material,
    ].flat()[0] as unknown as { readonly color: { readonly r: number } };
    expect(color.r).toBeCloseTo(Object.values(golden)[0]?.[0] ?? Number.NaN, 9);
  });

  it('draws no far side road in golden light, and every one on a ride — #4971', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const update = vi.spyOn(SideRoadBelt.prototype, 'update').mockImplementation(() => undefined);
    const route = northRoute(3_000, () => 10);
    const plain = retainedFrame(
      sceneFrame({
        profile: route,
        origin: corridorOrigin(route),
        state: atStartLine(route),
      }),
    );
    const { eye } = cameraRig(plain.camera);
    const roadAt = (away: number) =>
      ({ segments: Float32Array.of(eye.x + away, eye.z, eye.x + away, eye.z + 10) }) as never;
    const sideRoads = [roadAt(20), roadAt(300)];
    const film = {
      lens: { fieldOfViewDegrees: 40, focusMetres: 5, apertureMetres: 0, light: 1 },
      rider: plain.camera,
      exposure: { first: 0, draws: 4, of: 64 },
    };
    vi.spyOn(FilmSun.prototype, 'cast').mockImplementation(() => undefined);
    /** The roads a view in a page of `mode` was last given. */
    const given = (mode: string, golden: FilmShot['golden'] = SHOT.golden) => {
      asked(mode);
      page[CAPTURE_SHOT_KEY] = { ...SHOT, golden };
      const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
      view.resize(64, 36);
      try {
        view.render({ ...plain, sideRoads, film });
        return update.mock.lastCall?.[0];
      } finally {
        view.destroy();
      }
    };
    expect(given('production')).toEqual(sideRoads);
    vi.stubEnv('MODE', CAPTURE_MODE);
    expect(given(CAPTURE_MODE)).toEqual([sideRoads[0]]);
  });

  it('leaves the far hills out of the scene when told to', () => {
    const ring = new HorizonRing();
    const added: { readonly visible: boolean }[] = [];
    ring.addTo({ add: (mesh: { readonly visible: boolean }) => added.push(mesh) } as never);
    expect(added.map(({ visible }) => visible)).toEqual([true]);
    ring.leaveOut();
    expect(added.map(({ visible }) => visible)).toEqual([false]);
    ring.dispose();
  });

  it('casts the shot’s own sun over a film frame, with what stands behind the camera in it, and over no other', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const cast = vi.spyOn(FilmSun.prototype, 'cast').mockImplementation(() => undefined);
    const route = northRoute(3_000, () => 10);
    const start = atStartLine(route);
    const plain = retainedFrame(
      sceneFrame({
        profile: route,
        origin: corridorOrigin(route),
        state: { ...start, ride: { ...start.ride, distance: metres(1_000) } },
      }),
    );
    const { camera } = plain;
    const behind = {
      kind: 'tree-broadleaf' as const,
      x: camera.x - 100 * camera.headingX,
      y: camera.eyeRoadY,
      z: camera.z - 100 * camera.headingZ,
      rotation: 0,
      scale: 1,
      variant: 0,
    };
    const lens = { fieldOfViewDegrees: 40, focusMetres: 5, apertureMetres: 0, light: 1 };
    const leftOut = vi.spyOn(HorizonRing.prototype, 'leaveOut');
    /** What the last view hazed with, and whether it drew the hills. */
    let last: { readonly share?: number | undefined; readonly hills?: boolean | undefined } = {};
    /** How many of the tree a hundred metres behind the camera are drawn. */
    const drawn = (mode: string, filmed: boolean): number => {
      asked(mode);
      const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
      view.resize(64, 36);
      try {
        const [without, withIt] = [[], [behind]].map((scatter, moment) => {
          const film = filmed
            ? { lens, rider: camera, exposure: { first: 4 * moment, draws: 4, of: 64 } }
            : undefined;
          view.render({ ...plain, film, scatter });
          return sceneryDrawnOf(view);
        }) as [number, number];
        last = { share: airOf(view)?.share, hills: leftOut.mock.calls.length === 0 };
        return withIt - without;
      } finally {
        view.destroy();
      }
    };
    expect(drawn('production', true)).toBe(0);
    expect(last).toEqual({ share: REALISTIC_FOG_DIRECTION_SHARE, hills: true });
    expect(drawn(CAPTURE_MODE, false)).toBe(0);
    expect(cast).not.toHaveBeenCalled();

    expect(drawn(CAPTURE_MODE, true)).toBe(1);
    expect(cast).toHaveBeenCalledTimes(2);
    const [, , , given] = cast.mock.calls[1] as Parameters<FilmSun['cast']>;
    const { toward, middle, moment } = given;
    expect(toward).toMatchObject(filmSunToward({ elevationDegrees: 15, bearingDegrees: 270 }));
    expect(middle).toEqual(cameraRig(camera).target);
    // The frame's second moment, by its own four draws.
    expect(moment).toBe(1);
    // Its air is the sky's own colour each way, and no bare hill stands up into that sky.
    expect(last).toEqual({ share: GOLDEN_AIR_SHARE, hills: false });
  });

  it('draws a tree and a lamp a film frame kept, however far the camera has left them, and lets one in by how far it is from the rider — #4974, #4983', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    vi.spyOn(FilmSun.prototype, 'cast').mockImplementation(() => undefined);
    const route = northRoute(3_000, () => 10);
    const start = atStartLine(route);
    const plain = retainedFrame(
      sceneFrame({
        profile: route,
        origin: corridorOrigin(route),
        state: { ...start, ride: { ...start.ride, distance: metres(1_000) } },
      }),
    );
    const { camera } = plain;
    // In front of the camera, so that a ride's frame too would draw them if they were near enough.
    const away = {
      x: camera.x + 200 * camera.headingX,
      y: camera.eyeRoadY,
      z: camera.z + 200 * camera.headingZ,
      rotation: 0,
    };
    const tree = { ...away, kind: 'tree-broadleaf' as const, scale: 1, variant: 0 };
    const lamp = { ...away, kind: 'lamp-post' as const };
    const lens = { fieldOfViewDegrees: 40, focusMetres: 5, apertureMetres: 0, light: 1 };
    const film = { lens, rider: camera, exposure: { first: 0, draws: 1, of: 1 } };
    /**
     * How many trees and lamps a frame draws of a tree carried `carried` metres
     * and one lamp, with the rider `riderAhead` metres on from the camera.
     */
    const drawn = (mode: string, carried: number | undefined, riderAhead = 0) => {
      const rider = {
        x: camera.x + riderAhead * camera.headingX,
        z: camera.z + riderAhead * camera.headingZ,
      };
      asked(mode);
      const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
      view.resize(64, 36);
      try {
        const count = (scatter: SceneFrame['scatter'], setOut: SceneFrame['setOut']) => {
          view.render({
            ...plain,
            film: mode === CAPTURE_MODE ? { ...film, rider } : undefined,
            streets: [],
            scatter,
            setOut,
          });
          return [sceneryDrawnOf(view), furnitureCountsOf(view)['lamp-post']] as const;
        };
        const [none] = count([], []);
        const [trees, lamps] = count([{ ...tree, carried }], [lamp]);
        return { trees: trees - none, lamps };
      } finally {
        view.destroy();
      }
    };
    expect(drawn('production', 300)).toEqual({ trees: 1, lamps: 0 });
    expect(drawn('production', 100)).toEqual({ trees: 0, lamps: 0 });
    // Behind the rider a film frame's trees are carried to no distance at all.
    expect(drawn(CAPTURE_MODE, undefined)).toEqual({ trees: 1, lamps: 1 });
    // Ahead of them one comes in as on a ride: 200 m from the camera each time.
    expect(drawn(CAPTURE_MODE, 100)).toEqual({ trees: 0, lamps: 1 });
    expect(drawn(CAPTURE_MODE, 100, 150)).toEqual({ trees: 1, lamps: 1 });
    expect(drawn(CAPTURE_MODE, 300, -150)).toEqual({ trees: 0, lamps: 1 });
  });

  it('draws and shades every plant of a film frame, and of the same frame on a ride no more than its rung allows — #4974', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    vi.spyOn(FilmSun.prototype, 'cast').mockImplementation(() => undefined);
    const cast = vi.spyOn(RealisticVegetationBelt.prototype, 'castShade');
    const route = northRoute(3_000, () => 10);
    const start = atStartLine(route);
    const plain = retainedFrame(
      sceneFrame({
        profile: route,
        origin: corridorOrigin(route),
        state: { ...start, ride: { ...start.ride, distance: metres(1_000) } },
      }),
    );
    const { camera } = plain;
    /** All of them where a ride's camera sees them too, so that nothing but the budget tells them apart. */
    const ahead = (kind: 'tree-broadleaf' | 'tree-conifer' | 'shrub' | 'post', count: number) =>
      Array.from({ length: count }, (_, at) => {
        const [along, across] = [40 + 0.25 * at, (at % 9) - 4];
        return {
          kind,
          x: camera.x + along * camera.headingX + across * camera.headingZ,
          y: camera.eyeRoadY,
          z: camera.z + along * camera.headingZ - across * camera.headingX,
          rotation: 0,
          scale: 1,
          variant: 0,
        };
      });
    // Of two kinds, or a ride's trees would stop at one kind's meshes and not at the budget.
    const trees = [...ahead('tree-broadleaf', 190), ...ahead('tree-conifer', 190)];
    const plants = [...trees, ...ahead('shrub', 240)];
    // Last in the list, as the generated scenery is after the planting.
    const scatter = [...plants, ...ahead('post', 5)];
    const lens = { fieldOfViewDegrees: 40, focusMetres: 5, apertureMetres: 0, light: 1 };
    const film = { lens, rider: camera, exposure: { first: 0, draws: 1, of: 1 } };
    const drawn = (mode: string) => {
      asked(mode);
      const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
      view.resize(64, 36);
      cast.mockClear();
      try {
        const count = (given: SceneFrame['scatter']) => {
          view.render({
            ...plain,
            film: mode === CAPTURE_MODE ? film : undefined,
            streets: [],
            scatter: given,
          });
          return sceneryDrawnOf(view);
        };
        // The window of shade is gathered on a view's first frame.
        const items = count(scatter);
        const shaded = cast.mock.lastCall?.[2].count;
        return { items, shaded, road: count([]) };
      } finally {
        view.destroy();
      }
    };
    const budget = top.scatterItems + top.structureItems;
    expect(plants.length).toBeGreaterThan(2 * budget);
    expect(plants.length).toBeLessThan(FILM_PLANTS);
    const { road, ...filmed } = drawn(CAPTURE_MODE);
    // The road's own marker posts, drawn after everything else that is counted.
    expect(road).toBeGreaterThan(0);
    expect(filmed).toEqual({ items: scatter.length + road, shaded: plants.length });
    expect(drawn('production')).toEqual({ items: budget, shaded: SCATTER_MAX_ITEMS, road });
  });

  it('lights a film frame by the golden sky, with sharper textures, and none of the ride’s soft shade under the real one', async () => {
    await expect(loadRealisticWorld(loaders())).resolves.toEqual({ loaded: true });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const route = northRoute(3_000, () => 10);
    const start = atStartLine(route);
    const plain = retainedFrame(
      sceneFrame({
        profile: route,
        origin: corridorOrigin(route),
        state: { ...start, ride: { ...start.ride, distance: metres(1_000) } },
      }),
    );
    asked(CAPTURE_MODE);
    const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
    view.resize(64, 36);
    /** What the frame is drawn with: read off the scene, and through the ground's program as three binds it. */
    const drawnWith = () => {
      const { terrainMesh } = view as unknown as { readonly terrainMesh: Staged };
      const silhouettes = terrainMesh.parent.children.find(
        ({ material }) => material?.uniforms?.['oylSilhouette'] !== undefined,
      );
      const chunks = (names: readonly string[]): string =>
        names.map((name) => `#include <${name}>`).join('\n');
      const shader = {
        uniforms: {} as Record<string, { readonly value: unknown } | undefined>,
        vertexShader: chunks([
          ...['common', 'fog_pars_vertex', 'begin_vertex', 'uv_vertex', 'fog_vertex'],
        ]),
        fragmentShader: chunks([
          ...['common', 'normalmap_pars_fragment', 'fog_pars_fragment', 'map_fragment'],
          ...['color_fragment', 'alphamap_fragment', 'normal_fragment_maps'],
          ...['lights_fragment_end', 'fog_fragment'],
        ]),
        defines: {},
      };
      terrainMesh.material.onBeforeCompile(shader, undefined);
      return {
        sky: terrainMesh.parent.environment,
        bias: shader.uniforms['oylTextureLodBias']?.value,
        shade: shader.uniforms['oylShadeShare']?.value,
        silhouettes: silhouettes?.visible,
      };
    };
    // Read as the sun is cast, just before the frame is drawn.
    let filmed: ReturnType<typeof drawnWith> | undefined;
    vi.spyOn(FilmSun.prototype, 'cast').mockImplementation(() => {
      filmed = drawnWith();
    });
    try {
      // The ride's own frames first, until its window of shade is whole.
      vi.stubEnv('MODE', 'production');
      for (let frame = 0; frame < SHADE_PIECES.length; frame += 1) view.render(plain);
      const ridden = drawnWith();
      expect(ridden).toMatchObject({ bias: 0, silhouettes: true });
      expect(ridden.shade).toBeGreaterThan(0);
      expect(ridden.sky).toBeTruthy();

      vi.stubEnv('MODE', CAPTURE_MODE);
      const lens = { fieldOfViewDegrees: 40, focusMetres: 5, apertureMetres: 0, light: 1 };
      view.render({
        ...plain,
        film: { lens, rider: plain.camera, exposure: { first: 0, draws: 1, of: 1 } },
      });
      expect(filmed).toMatchObject({ bias: -2, shade: 0, silhouettes: false });
      expect(filmed?.sky).toBeTruthy();
      // Not the photograph's noon.
      expect(filmed?.sky).not.toBe(ridden.sky);
    } finally {
      view.destroy();
    }
  });
});

/** What a view's ground mesh and the scene it stands in say of a frame. */
interface Staged {
  readonly material: { onBeforeCompile(shader: unknown, renderer: unknown): void };
  readonly parent: {
    readonly environment: unknown;
    readonly children: readonly {
      readonly visible: boolean;
      readonly material?: { readonly uniforms?: Readonly<Record<string, unknown>> };
    }[];
  };
}

describe('the bicycle wears the paint chosen for it from a view’s first frame — #5046', () => {
  /** The files behind the bicycle's maps, as {@link kept} loads them. */
  interface Kept {
    readonly url: string;
    released: number;
  }

  interface KeptLoaders extends RealisticLoaders {
    readonly bicycle: Kept[];
    /** How many times what the loaders hold — the product's transcoder workers — was let go of. */
    disposed: number;
  }

  /** {@link loaders}, keeping every map of the bicycle's and whether it was let go of. */
  function kept(fail?: string): KeptLoaders {
    const bicycle: Kept[] = [];
    const own: KeptLoaders = {
      ...loaders(),
      bicycle,
      disposed: 0,
      dispose: () => {
        own.disposed += 1;
      },
      texture: async (url) => {
        // A task later, as a file is: so that two asks are in flight together.
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (fail !== undefined && url.includes(fail)) throw new Error(`${url}: Failed to fetch`);
        const map: Kept = { url, released: 0 };
        if (url.includes('aero_bike')) bicycle.push(map);
        return Object.assign(texture() as object, {
          file: map,
          dispose: () => {
            map.released += 1;
          },
        }) as never;
      },
    };
    return own;
  }

  /** A world of this test's own, its bicycle in green and white, and what loaded it. */
  async function world(): Promise<ReturnType<typeof kept>> {
    await loadRealisticWorldPainted(undefined, undefined, kept());
    const own = kept();
    await expect(loadRealisticWorld(own)).resolves.toEqual({ loaded: true });
    return own;
  }

  interface Drawn {
    readonly paint: string;
    readonly surface: string;
    readonly coated: boolean;
    /** Linear, by the rider: the frame's own colour as its shader and its instance make it. */
    readonly frames: Readonly<Record<'rider' | 'bot' | 'ghost', readonly number[]>>;
  }

  /** What a view built now draws the rider, the pacer and the ghost on, before any later frame. */
  function drawnNow(scheme: AeroBikeScheme): Drawn {
    const riders = realisticRidersOfLoadedWorld();
    if (riders === undefined) throw new Error('no realistic world is loaded');
    try {
      const kinds = ['rider', 'bot', 'ghost'] as const;
      riders.place(kinds.map(marker));
      const { paint } = riders.bicycleIn(0);
      const material = paint.material as unknown as Record<'map' | 'roughnessMap', unknown> & {
        type: string;
        onBeforeCompile: (shader: unknown, renderer: unknown) => void;
      };
      const file = (map: unknown): string =>
        (map as { file: Kept }).file.url.split('aero_bike_paint_')[1] ?? '';
      const base = AERO_BIKE_PAINT[scheme].base;
      const frames = kinds.map((_, slot) => {
        const bicycle = riders.bicycleIn(slot);
        const tint = Array.from(bicycle.paint.instanceColor?.array ?? []).slice(
          bicycle.at * 3,
          bicycle.at * 3 + 3,
        );
        // The shader's own rule: an untinted instance is its map, a tinted one its tint.
        return Math.min(...tint) < 0.999 ? tint : base;
      });
      return {
        paint: file(material.map),
        surface: file(material.roughnessMap),
        coated: material.type === 'MeshPhysicalMaterial',
        frames: { rider: frames[0] ?? [], bot: frames[1] ?? [], ghost: frames[2] ?? [] },
      };
    } finally {
      riders.dispose();
    }
  }

  /** One of them on the road, six metres from the next. */
  function marker(kind: RiderMarker['kind'], index: number): RiderMarker {
    return {
      kind,
      x: 0,
      y: 0,
      z: index * 6,
      headingX: 0,
      headingZ: 1,
      lean: 0,
      bodyLean: 0,
      pedalling: 0,
      crankAngle: 0,
      rideSeconds: 1,
    };
  }

  const FILES: Readonly<Record<AeroBikeScheme, Omit<Drawn, 'frames'>>> = {
    'green-white': { paint: 'a_color_1024.ktx2', surface: 'a_orm_1024.ktx2', coated: true },
    'black-green': { paint: 'b_color_1024.ktx2', surface: 'b_orm_1024.ktx2', coated: false },
    'white-green': { paint: 'c_color_1024.ktx2', surface: 'a_orm_1024.ktx2', coated: true },
  };

  it('in every paint, one after another, holding the maps of the one it wears and no more', async () => {
    const own = await world();
    expect(drawnNow('green-white')).toMatchObject(FILES['green-white']);
    for (const scheme of ['white-green', 'black-green', 'white-green', 'green-white'] as const) {
      await expect(loadRealisticWorldPainted(scheme, undefined, own)).resolves.toEqual({
        loaded: true,
      });
      expect(drawnNow(scheme), scheme).toMatchObject(FILES[scheme]);
      const held = own.bicycle.filter((map) => map.released === 0).map((map) => map.url);
      expect(held.sort(), scheme).toEqual(
        Object.values(realisticBicycleMaps(scheme)).map(realisticUrl).sort(),
      );
      expect(Math.max(...own.bicycle.map((map) => map.released))).toBeLessThanOrEqual(1);
    }
  });

  it('and green and white for a stored value that names no paint', async () => {
    const own = await world();
    await loadRealisticWorldPainted('black-green', undefined, own);
    await loadRealisticWorldPainted('pink' as never, undefined, own);
    expect(drawnNow('green-white')).toMatchObject(FILES['green-white']);
  });

  it('tells the rider from the pacer and the ghost by the frame’s colour in each', async () => {
    const own = await world();
    for (const scheme of AERO_BIKE_SCHEMES) {
      await loadRealisticWorldPainted(scheme, undefined, own);
      const { rider, bot, ghost } = drawnNow(scheme).frames;
      const [r, b, g] = [rider, bot, ghost].map((colour) => albedoBytes(colour, [1, 1, 1])) as [
        Bytes,
        Bytes,
        Bytes,
      ];
      const apart = [channelsApart(r, b), channelsApart(r, g), channelsApart(b, g)];
      console.log(`#5046 ${scheme}: rider–pacer, rider–ghost, pacer–ghost ${apart.join(', ')}`);
      // Twice #368's own floor for two riders' colours.
      for (const each of apart) expect(each, scheme).toBeGreaterThan(2 * TOLD_APART.BYTES_APART);
    }
  });

  it('on the stand-ins of a view built after it, whose colours are in their shape', async () => {
    const own = await world();
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const given = vi.spyOn(RiderBelt.prototype, 'setWorld');
    try {
      for (const scheme of ['black-green', 'white-green'] as const) {
        await loadRealisticWorldPainted(scheme, undefined, own);
        given.mockClear();
        const view = threeGameRenderer.create(programCountingCanvas().canvas, top);
        const far = given.mock.calls.at(-1)?.[1];
        view.destroy();
        // The file's own far bicycle, read afresh in this paint.
        const file = await own.model(realisticUrl(REALISTIC_BICYCLE));
        const afresh = aeroBikeShapesOf(file, scheme).far;
        expect(far?.base, scheme).toEqual(AERO_BIKE_PAINT[scheme].base);
        for (const which of ['bicycle', 'cranks'] as const)
          expect(far?.[which].getAttribute('color').array, scheme).toEqual(
            afresh[which].getAttribute('color').array,
          );
      }
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('keeps the paint it has when the new one cannot be fetched, and the next ride asks again', async () => {
    const own = await world();
    // One of the two maps arrives and the other does not: neither is worn, and the one is let go of.
    const lost = kept('b_orm');
    await expect(loadRealisticWorldPainted('black-green', undefined, lost)).resolves.toEqual({
      loaded: true,
    });
    expect(lost.bicycle).toEqual([
      { url: realisticUrl('aero_bike_paint_b_color_1024.ktx2'), released: 1 },
    ]);
    expect(lost.disposed).toBe(1);
    expect(drawnNow('green-white')).toMatchObject(FILES['green-white']);
    expect(own.bicycle.every((map) => map.released === 0)).toBe(true);
    await loadRealisticWorldPainted('black-green', undefined, own);
    expect(drawnNow('black-green')).toMatchObject(FILES['black-green']);
  });

  it('is the last paint asked for, when a ride is left for another before its paint arrives', async () => {
    const own = await world();
    await Promise.all([
      loadRealisticWorldPainted('black-green', undefined, own),
      loadRealisticWorldPainted('white-green', undefined, own),
    ]);
    expect(drawnNow('white-green')).toMatchObject(FILES['white-green']);
    expect(own.bicycle.filter((map) => map.released === 0)).toHaveLength(6);
  });

  it('holds one set of maps when two rides ask for the same paint at once', async () => {
    const own = await world();
    await Promise.all([
      loadRealisticWorldPainted('black-green', undefined, own),
      loadRealisticWorldPainted('black-green', undefined, own),
    ]);
    // Non-vacuity: both asked, so each of the two maps came twice.
    expect(own.bicycle.filter(({ url }) => url.includes('paint_b_'))).toHaveLength(4);
    expect(drawnNow('black-green')).toMatchObject(FILES['black-green']);
    const held = own.bicycle.filter((map) => map.released === 0).map((map) => map.url);
    expect(held.sort()).toEqual(
      Object.values(realisticBicycleMaps('black-green')).map(realisticUrl).sort(),
    );
  });

  it('lets go of the loaders of each repaint, and of the far shapes in the old paint', async () => {
    const own = await world();
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const top = REALISTIC_LADDER[0];
    if (top === undefined) throw new Error('no realistic rung');
    const given = vi.spyOn(RiderBelt.prototype, 'setWorld');
    try {
      threeGameRenderer.create(programCountingCanvas().canvas, top).destroy();
      const far = given.mock.calls.at(-1)?.[1];
      if (far === undefined) throw new Error('the view was given no far bicycle');
      const bicycle = vi.spyOn(far.bicycle, 'dispose');
      const cranks = vi.spyOn(far.cranks, 'dispose');
      const before = own.disposed;
      await loadRealisticWorldPainted('white-green', undefined, own);
      expect(own.disposed - before).toBe(1);
      expect(bicycle).toHaveBeenCalledTimes(1);
      expect(cranks).toHaveBeenCalledTimes(1);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('stops waiting for a paint before the loading screen offers the simple world', () => {
    expect(REPAINT_LIMIT_MS).toBeLessThan(SIMPLE_WORLD_OFFERED_AFTER_MS);
  });

  it('rides in the paint it has when the new one stalls, and never swaps a late one in', async () => {
    const own = await world();
    const stalled = kept();
    let arrive = (): void => undefined;
    const arrived = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const slow: RealisticLoaders = {
      ...stalled,
      texture: async (url) => {
        await arrived;
        return stalled.texture(url);
      },
    };
    vi.useFakeTimers();
    try {
      let answered = false;
      const ride = loadRealisticWorldPainted('black-green', undefined, slow).then((outcome) => {
        answered = true;
        return outcome;
      });
      await vi.advanceTimersByTimeAsync(REPAINT_LIMIT_MS - 1);
      expect(answered).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(answered).toBe(true);
      await expect(ride).resolves.toEqual({ loaded: true });
      expect(stalled.disposed).toBe(0);
      arrive();
      await vi.advanceTimersByTimeAsync(1);
    } finally {
      vi.useRealTimers();
    }
    // Both came, both were let go of, and the bicycle under the ride's view is untouched.
    expect(stalled.bicycle.map((map) => map.released)).toEqual([1, 1]);
    expect(stalled.disposed).toBe(1);
    expect(drawnNow('green-white')).toMatchObject(FILES['green-white']);
    expect(own.bicycle.every((map) => map.released === 0)).toBe(true);
  });
});

describe('which rider body a ride draws, and what the host is asked for — #5059', () => {
  const HER_FILE = `/realistic/${REALISTIC_RIDER_FEMALE}`;
  const refusal = (): Promise<never> => Promise.reject(new TypeError('Failed to fetch'));

  /**
   * One visit: a renderer of its own, so that nothing an earlier case held is
   * here, under the release channel's build. `answer` is how the host answers
   * for her file, and `asked` every request the host sees after the world.
   */
  async function visit(channel: string) {
    vi.resetModules();
    const renderer = await import('./three-renderer');
    const files = loaders();
    vi.stubEnv('VITE_OYL_RELEASE_CHANNEL', channel);
    // The host the product's own loaders ask; `files` know theirs by path.
    vi.stubEnv('BASE_URL', `${ORIGIN}/`);
    const served = globalThis.fetch as unknown as (input: Request) => Promise<Response>;
    const host = {
      asked: [] as string[],
      /** How often a model was read from bytes this page already held. */
      parsed: 0,
      answer: served,
    };
    const real = fetchOfNode;
    vi.stubGlobal('fetch', (input: Request) => {
      if (input.url.startsWith('blob:')) {
        host.parsed += 1;
        return real(input);
      }
      if (!input.url.endsWith(HER_FILE)) return served(input);
      host.asked.push(input.url.slice(ORIGIN.length));
      return host.answer(input);
    });
    const world: RealisticLoaders = {
      ...files,
      model: (url) => files.model(url.slice(ORIGIN.length)),
    };
    /** Lets what has been answered run to its end. */
    const settled = async (): Promise<void> => {
      for (let turn = 0; turn < 20; turn += 1) await new Promise((next) => setTimeout(next));
    };
    /** A ride, from the ask for its world to its first frames, and what it drew the rider in. */
    const ride = async (body: 'female' | 'male' | undefined) => {
      await expect(
        renderer.loadRealisticWorldPainted(undefined, undefined, world),
      ).resolves.toEqual({ loaded: true });
      const atStart = [...host.asked];
      const riders = renderer.realisticRidersOfLoadedWorld();
      if (riders === undefined) throw new Error('no realistic world is loaded');
      const marker: RiderMarker = {
        kind: 'rider',
        x: 0,
        y: 0,
        z: 0,
        headingX: 0,
        headingZ: 1,
        lean: 0,
        bodyLean: 0,
        pedalling: 0,
        crankAngle: 0,
        rideSeconds: 1,
        ...(body === undefined ? {} : { body }),
      };
      riders.place([marker]);
      return { atStart, riders, again: () => riders.place([marker]) };
    };
    return { host, served, ride, settled };
  }

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('in the browser copy asks for both bodies at every rider’s start, and draws from what it holds', async () => {
    for (const body of ['female', 'male', undefined] as const) {
      const { host, ride, settled } = await visit('web');
      const first = await ride(body);
      // Asked before a frame says who is drawn.
      expect(first.atStart, body).toEqual([HER_FILE]);
      if (body === 'female') {
        await vi.waitFor(() => {
          expect(first.riders.hasBody('female')).toBe(true);
        });
      } else {
        await settled();
        expect(first.riders.hasBody('female'), body).toBe(false);
      }
      first.riders.dispose();
      // Held as bytes: a model is made of them only for a ride that draws her.
      expect(host.parsed, body).toBe(body === 'female' ? 1 : 0);

      const second = await ride(body);
      await settled();
      second.riders.dispose();
      expect(host.asked, body).toEqual([HER_FILE]);
    }
  });

  it('lets go of the address it reads her from, whether or not the model can be made', async () => {
    const made = vi.spyOn(URL, 'createObjectURL');
    const released = vi.spyOn(URL, 'revokeObjectURL');
    try {
      for (const readable of [true, false]) {
        made.mockClear();
        released.mockClear();
        const { host, ride, settled } = await visit('web');
        if (!readable) host.answer = () => Promise.resolve(new Response('not a model'));
        const { riders } = await ride('female');
        await vi.waitFor(() => {
          expect(host.parsed).toBeGreaterThan(0);
        });
        await settled();
        expect(riders.hasBody('female')).toBe(readable);
        riders.dispose();
        const addresses = made.mock.results.map((result) => result.value as string);
        expect(addresses.length).toBeGreaterThan(0);
        expect(released.mock.calls.map(([address]) => address)).toEqual(
          expect.arrayContaining(addresses),
        );
      }
    } finally {
      made.mockRestore();
      released.mockRestore();
    }
  });

  it('draws her in a later ride of a visit that did not, and asks the host for nothing', async () => {
    const { host, ride } = await visit('web');
    (await ride('male')).riders.dispose();
    const later = await ride('female');
    await vi.waitFor(() => {
      expect(later.riders.hasBody('female')).toBe(true);
    });
    later.riders.dispose();
    expect(host.asked).toEqual([HER_FILE]);
  });

  it('in the browser copy starts the ride without waiting for the second body', async () => {
    const { host, served, ride, settled } = await visit('web');
    let arrive = (): void => undefined;
    const arrived = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    host.answer = async (input) => {
      await arrived;
      return served(input);
    };
    // `ride` answers only once the world's load has.
    const { riders, again } = await ride('female');
    await settled();
    expect(riders.hasBody('female')).toBe(false);
    arrive();
    await vi.waitFor(() => {
      expect(riders.hasBody('female')).toBe(true);
    });
    again();
    riders.dispose();
    expect(host.asked).toEqual([HER_FILE]);
  });

  it('in the browser copy rides on when the second body is refused, and asks again at the next start, whoever is drawn', async () => {
    for (const body of ['female', 'male'] as const) {
      const { host, served, ride, settled } = await visit('web');
      host.answer = refusal;
      const first = await ride(body);
      await settled();
      first.again();
      await settled();
      // Drawn in the default body, and no frame asks for the other.
      expect(first.riders.hasBody('female'), body).toBe(false);
      expect(host.asked, body).toEqual([HER_FILE]);
      first.riders.dispose();

      host.answer = served;
      const second = await ride(body);
      expect(second.atStart, body).toEqual([HER_FILE, HER_FILE]);
      if (body === 'female') {
        await vi.waitFor(() => {
          expect(second.riders.hasBody('female')).toBe(true);
        });
      }
      await settled();
      second.riders.dispose();
      expect(host.asked, body).toEqual([HER_FILE, HER_FILE]);
    }
  });

  it('in every other build asks for her file when a ride draws her, and never otherwise', async () => {
    for (const channel of ['', 'play', 'app-store']) {
      const { host, ride, settled } = await visit(channel);
      const his = await ride('male');
      await settled();
      his.riders.dispose();
      expect(host.asked, channel).toEqual([]);

      const hers = await ride('female');
      expect(hers.atStart, channel).toEqual([]);
      await vi.waitFor(() => {
        expect(hers.riders.hasBody('female')).toBe(true);
      });
      hers.riders.dispose();
      expect(host.asked, channel).toEqual([HER_FILE]);
    }
  });
});
