// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The page the open-world half of the browser gate drives — #3107.
 *
 * It mounts the **real** `GameView`, with the **real** renderer
 * (`three-renderer.ts` §`threeGameRenderer`) and the product's own open-world
 * session, area reader, decoder, street graph and rolling route, over a
 * fixture archive of streets written in `fixture-testing.ts` (no map data, no
 * place): a dense town three blocks long whose street names begin a kilometre
 * from the start. The rider is given 300 W, and the ride is driven a frame at
 * a time from the spec, on a clock the page keeps, so a kilometre and a half
 * of road — a change of the road's view, a change of block, a junction every
 * 100 m, the first named street — is ridden in a few seconds.
 *
 * ## What it counts
 *
 * **Every `linkProgram` the page issues**, on any WebGL context, from the
 * moment the script runs. A link inside a frame of the ride is a program built
 * inside it — on the owner's tablet, 0.9 s to 1.2 s each (#3107). The spec
 * holds the count from the ride's first drawn frame to its end at nought.
 *
 * ## What it does not prove
 *
 * - **A realistic world of map data.** `?world=realistic` rides the same town
 *   in the realistic world, loaded before the game is mounted as a second
 *   realistic ride of a visit finds it, with houses along the street that
 *   begin 700 m on (`fixture-testing.ts` §`OPEN_WORLD_NEW_AREA_HOUSES`), so
 *   the first set of mapped buildings with a house in it arrives mid-ride.
 *   What it counts there is the programs of what the fixture carries: its
 *   houses are plain footprints, and it has no land use, footway or village.
 * - **A tablet's milliseconds.** SwiftShader offers no
 *   `KHR_parallel_shader_compile`, and what a link costs here is not what it
 *   costs a phone. A link counted is a link, whatever it costs.
 * - **Map data.** The fixture carries streets, their names and, in the
 *   realistic world, plain houses: no land use. What that adds mid-ride is
 *   not ridden here.
 */

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { watts } from '@onyourleft/domain';

import { GameView, type GamePort } from '../src/game/GameView';
import { createOpenWorldEntry } from '../src/game/open-world/entry';
import {
  fixtureStart,
  OPEN_WORLD_NEW_AREA_HOUSES,
  OPEN_WORLD_NEW_AREA_STREETS,
  openWorldFixtureArchive,
  START_COLUMN,
  START_ROW,
} from '../src/game/open-world/fixture-testing';
import type { OpenWorldSessions } from '../src/game/open-world/ride';
import type { OpenWorldRoad } from '../src/game/open-world/road';
import { createOpenWorldSession } from '../src/game/open-world/session';
import { lazyOpenWorldSessions } from '../src/game/open-world/session-lazy';
import type { GameRenderer, GameView as RenderedView, SceneFrame } from '../src/game/port';
import {
  drawnWorldOf,
  loadGameWordmark,
  loadRealisticWorld,
  loadSceneryModels,
  mappedBuildingsDrawnOf,
  programsOf,
  shadeWindowOf,
  threeGameRenderer,
} from '../src/game/three-renderer';
import { REALISTIC_WORLD_STORAGE_KEY } from '../src/game/world-preference';
import { countingSource } from '../src/world-data/archive-testing';
import { corridorArchiveFrom } from '../src/world-data/corridor-source';

import '../src/design/theme.css';
import '../src/design/tailwind.css';

/** What one stretch of the ride did, as the spec reads it. */
export interface OpenWorldRideReport {
  /** Frames drawn in the stretch. */
  readonly frames: number;
  /** How far the rider is from the start, metres, at its end. */
  readonly ridden: number;
  /** Programs linked inside the stretch's frames. */
  readonly links: number;
  /** Each frame of the stretch that linked a program: how far on, and how many. */
  readonly linkedAt: readonly (readonly [number, number])[];
  /** The renderer's programs that were not there when the stretch began. */
  readonly newPrograms: readonly string[];
  /** How many times the road's view and the streets held changed in the stretch. */
  readonly viewChanges: number;
  readonly corridorChanges: number;
  /** Street-name letters the last frame carried. */
  readonly nameLetters: number;
  /** The most mapped buildings any frame of the stretch drew: none in the stylised world. */
  readonly buildings: number;
  /** The world the last frame was drawn in. */
  readonly world: string;
  /**
   * #4682: the whole windows of shade the ride's own view has baked on the
   * device since it began, by the stretch's end, and the buildings the last
   * of them cast: both 0 in the stylised world, which draws no shade.
   */
  readonly shadeBakes: number;
  readonly shadeBoxes: number;
}

/** What a ride whose view's build failed drew, as the spec reads it — #4736. */
export interface FailedBuildReport {
  /** Frames the ride's view drew. */
  readonly frames: number;
  /** The world the last of them was drawn in. */
  readonly world: string;
  /** Whether the view that drew them holds a WebGL context. */
  readonly context: boolean;
  /** How many colours the stage's canvas showed straight after the last frame. */
  readonly colours: number;
  /** Views made by `create`, and each `destroy` the page saw, with what it was told. */
  readonly created: number;
  readonly destroyed: readonly string[];
  /** #4791: how many times the page waited for a frame, 10 ms and a turn of the ride's loop each. */
  readonly waits: number;
  /** #4791: the ride's clock at the end, milliseconds: the notice stands for the first 15 s of it. */
  readonly rideMs: number;
  /**
   * #4791: how old the page was, milliseconds, when it was ready, when the
   * ride was pressed, when its first frame was drawn (`undefined`: none was)
   * and when this was written: which part of a slow case was slow.
   */
  readonly pageMs: {
    readonly ready: number;
    readonly pressed: number;
    readonly drawn: number | undefined;
    readonly reported: number;
  };
}

export interface OpenWorldHarness {
  readonly ready: boolean;
  readonly errors: readonly string[];
  /**
   * Presses *Ride Open world* and draws the ride's first frame — in the
   * realistic world, where the page asked for it, which the game prepares the
   * view for again once it is handed it. Resolves to the links so far.
   */
  start(): Promise<number>;
  /** Rides on to `metres` from the start, a frame every `frameMs` of ride time. */
  ride(metres: number, frameMs: number): Promise<OpenWorldRideReport>;
  /** Whether the view's renderer reads each program's info log as it links. */
  shaderErrorsChecked(): boolean | undefined;
  /**
   * #4736: presses *Ride Open world* on a page asked to fail the build of
   * the ride's view (`?build=`), and draws the first frames of whatever view
   * the ride was given in its place.
   */
  startAfterAFailedBuild(): Promise<FailedBuildReport>;
}

declare global {
  interface Window {
    __oylOpenWorld?: OpenWorldHarness;
  }
}

const errors: string[] = [];

// --- Every link, on every context --------------------------------------------

let links = 0;
for (const context of [
  typeof WebGL2RenderingContext === 'undefined' ? undefined : WebGL2RenderingContext,
  typeof WebGLRenderingContext === 'undefined' ? undefined : WebGLRenderingContext,
]) {
  if (context === undefined) continue;
  const prototype = context.prototype as {
    linkProgram: (this: unknown, program: WebGLProgram) => void;
  };
  const original = prototype.linkProgram;
  prototype.linkProgram = function counted(this: unknown, program: WebGLProgram): void {
    links += 1;
    original.call(this, program);
  };
}

// --- The page's own clock and frames -----------------------------------------

let nowMs = 0;
/**
 * The clock the quality ladder reads frame times on: a 60 Hz frame a frame,
 * however much ride time the frame is. On the ride's clock a frame a second
 * long reads as a device that cannot keep up, the ladder steps down a rung,
 * and a rung's programs are built on the frame it is stepped to — which is
 * the ladder's own cost, once a ride (`three-renderer.ts` §`prepare`), and
 * not a new area's.
 */
let wallMs = 0;
const pending: FrameRequestCallback[] = [];
window.requestAnimationFrame = (callback: FrameRequestCallback): number => {
  pending.push(callback);
  return pending.length;
};
window.cancelAnimationFrame = (): void => undefined;

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** Draws the next frame the game asked for, `frameMs` on. `false` when it has asked for none. */
function pump(frameMs: number): boolean {
  const next = pending.shift();
  if (next === undefined) return false;
  nowMs += frameMs;
  wallMs += 1000 / 60;
  next(nowMs);
  return true;
}

// --- The view and the road, kept as the game is handed them -------------------

let view: RenderedView | undefined;
let lastFrame: SceneFrame | undefined;
let framesDrawn = 0;
let road: OpenWorldRoad | undefined;

/**
 * How many colours a canvas shows now, sampled without smoothing — #4736.
 * Asked in the task that drew it, while its drawing buffer still holds the
 * frame. A canvas whose context is lost shows one.
 */
function coloursOf(canvas: HTMLCanvasElement): number {
  const copy = document.createElement('canvas');
  copy.width = 64;
  copy.height = 40;
  const pen = copy.getContext('2d');
  if (pen === null) return 0;
  pen.imageSmoothingEnabled = false;
  pen.drawImage(canvas, 0, 0, copy.width, copy.height);
  const pixels = pen.getImageData(0, 0, copy.width, copy.height).data;
  const seen = new Set<number>();
  for (let at = 0; at < pixels.length; at += 4) {
    seen.add(((pixels[at] ?? 0) << 16) | ((pixels[at + 1] ?? 0) << 8) | (pixels[at + 2] ?? 0));
  }
  return seen.size;
}

/** #4736: the colours the stage showed straight after its last frame, and what the page saw destroyed. */
let coloursDrawn = 0;
/** #4791: how old the page was when a view first drew a frame. */
let firstDrawnAt: number | undefined;
let createdInOneGo = 0;
const destroyed: string[] = [];

/** Keeps the view the game is handed, and its frames as it draws them. */
function kept(made: RenderedView, canvas?: HTMLCanvasElement): RenderedView {
  view = made;
  return new Proxy(made, {
    get(target, property) {
      if (property === 'render') {
        return (frame: SceneFrame): void => {
          lastFrame = frame;
          framesDrawn += 1;
          target.render(frame);
          firstDrawnAt ??= performance.now();
          if (failing !== null && canvas !== undefined) coloursDrawn = coloursOf(canvas);
        };
      }
      if (property === 'destroy') {
        return (...how: Parameters<RenderedView['destroy']>): void => {
          destroyed.push(how[0] ?? 'lost');
          target.destroy(...how);
        };
      }
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function'
        ? (value as (...inner: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

/**
 * `?build=`: how the build of the held ride's view is made to fail — #4736.
 * `parts`: the build in parts throws before its first realistic part, with
 * the context made and the belts both worlds share built, and rejects.
 * `dress`: the view is built whole and cannot be dressed. `null`: nothing
 * fails.
 */
const failing = new URLSearchParams(location.search).get('build');
/**
 * The ask of `stopped` that throws: the second, straight after the context.
 *
 * ⚠️ **It was the fifth until #4791**, with the sky prefiltered and two
 * realistic belts made. The prefilter is the dearest thing this page asks of
 * a software rasteriser (1.1 s to 1.6 s of a 3.4 s to 5.0 s case on a Mac,
 * spent by the next view waiting for it), and the case it made was the
 * slower of the two, 27.7 s to 31.3 s of its 60 s on an AMD EPYC 7763. A
 * view let go with that work behind it, on the context the next one draws
 * on, is what `dress` holds, with every belt built too; and that a part
 * which throws further on leaves nothing behind is
 * `realistic-textures.test.ts` §"#4736"'s.
 */
const FAILS_AT_ASK = 2;
/**
 * How old the page may be before {@link OpenWorldHarness.startAfterAFailedBuild}
 * stops waiting and reports what there is — #4791: **45 s**, 1.4 times the
 * slowest whole case read in the merge queue (31.3 s on an AMD EPYC 7763), and
 * 15 s inside the limit Playwright stops a case at. It waited for a number of
 * waits before, each longer than the 10 ms it counted, so a ride that drew
 * nothing was stopped by that limit and said only that.
 */
const REPORTS_BY_MS = 45_000;

const renderer: GameRenderer = {
  ...threeGameRenderer,
  create: (canvas, settings) => {
    createdInOneGo += 1;
    return kept(threeGameRenderer.create(canvas, settings), canvas);
  },
  // #4709: a ride held on its loading screen asks for its view a part a
  // task, which is how the realistic ride here gets its view.
  createInParts: async (canvas, settings, stopped, wanted) => {
    let asks = 0;
    const made = await threeGameRenderer.createInParts?.(
      canvas,
      settings,
      () => {
        asks += 1;
        if (failing === 'parts' && asks === FAILS_AT_ASK) {
          throw new Error('a part could not be built');
        }
        return stopped();
      },
      wanted,
    );
    if (made === undefined) return undefined;
    const whole = kept(made, canvas);
    if (failing !== 'dress') return whole;
    return new Proxy(whole, {
      get(target, property) {
        if (property === 'setRiderKit') {
          return (): void => {
            throw new Error('the view could not be dressed');
          };
        }
        return Reflect.get(target, property, target) as unknown;
      },
    });
  },
};

/** How far the rider is from where the ride began, metres: the ride is drawn in one frame, from its start. */
function ridden(): number {
  const rider = lastFrame?.markers.find((marker) => marker.kind === 'rider');
  return rider === undefined ? 0 : Math.hypot(rider.x, rider.z);
}

/** Whether the page was asked for the realistic world: `?world=realistic`. */
const realistic = new URLSearchParams(location.search).get('world') === 'realistic';

async function main(): Promise<void> {
  await Promise.all([loadSceneryModels(), loadGameWordmark()]);
  if (realistic) {
    // The rider's choice, as Settings writes it, and the world already here,
    // as a visit's second realistic ride finds it: the game is handed it
    // with the view, and prepares the view for it before the ride is drawn.
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
    const outcome = await loadRealisticWorld();
    if (!outcome.loaded) throw new Error(`the realistic world did not load: ${outcome.detail}`);
  } else {
    // #3523: nothing stored is the realistic world, so the standard one is stored.
    localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'off');
  }
  const source = countingSource(
    await openWorldFixtureArchive(
      OPEN_WORLD_NEW_AREA_STREETS,
      2,
      realistic ? OPEN_WORLD_NEW_AREA_HOUSES : [],
    ),
  );
  const entry = createOpenWorldEntry();
  entry.hand(fixtureStart(START_COLUMN, START_ROW));
  const real = lazyOpenWorldSessions(
    {
      entry,
      basemap: () => ({ archiveUrl: 'https://tiles.example.invalid/a.pmtiles', attribution: '' }),
      mapTilesOn: () => true,
    },
    () =>
      Promise.resolve((start) =>
        createOpenWorldSession({
          start,
          archive: corridorArchiveFrom(source),
          mapTilesOn: () => true,
          // No wait before a crossing's blocks are asked for: the ride here is seconds long.
          random: () => 0,
        }),
      ),
  );
  // The product's sessions, with the ride's road kept as it is handed over.
  const sessions: OpenWorldSessions = {
    ...real,
    take: () => real.take(),
    open: (start) => {
      const session = real.open(start);
      return {
        ...session,
        ready: session.ready.then((ready) =>
          ready.kind !== 'ready'
            ? ready
            : {
                ...ready,
                road: () => {
                  road = ready.road();
                  return road;
                },
              },
        ),
        stop: () => {
          session.stop();
        },
      };
    },
  };
  const port: GamePort = {
    listRoutes: () => Promise.resolve([]),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(300), live: true, paired: true },
      cadence: { value: 90, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
    openWorld: sessions,
  };
  const host = document.getElementById('root');
  if (host === null) throw new Error('no #root on the page');
  createRoot(host).render(
    <StrictMode>
      <GameView
        port={port}
        renderer={() => Promise.resolve(renderer)}
        now={() => nowMs}
        frameNow={() => wallMs}
      />
    </StrictMode>,
  );

  const readyAt = performance.now();
  const rideButton = (): HTMLButtonElement | undefined =>
    [...document.querySelectorAll('button')].find(
      (button) => (button.textContent ?? '') === 'Ride Open world',
    );

  window.__oylOpenWorld = {
    ready: true,
    errors,
    start: async () => {
      for (let waited = 0; rideButton() === undefined && waited < 20_000; waited += 20) {
        await sleep(20);
      }
      const button = rideButton();
      if (button === undefined) throw new Error('the open-world ride was never offered');
      button.click();
      // The game prepares its first frame off the screen, and draws when that settles.
      for (let waited = 0; framesDrawn === 0 && waited < 30_000; waited += 10) {
        pump(1000 / 60);
        await sleep(10);
      }
      if (framesDrawn === 0) throw new Error('the ride drew no frame');
      if (realistic) {
        // And on until a frame is drawn in the realistic world: the game
        // draws none while the view is prepared for it.
        let drawnIn = -1;
        for (let waited = 0; waited < 60_000; waited += 10) {
          const world = view === undefined ? undefined : drawnWorldOf(view);
          if (world === 'realistic' && drawnIn < 0) drawnIn = framesDrawn;
          if (drawnIn >= 0 && framesDrawn > drawnIn + 1) break;
          pump(1000 / 60);
          await sleep(10);
        }
        if (drawnIn < 0) throw new Error('the ride never drew the realistic world');
      }
      return links;
    },
    ride: async (metres, frameMs) => {
      const linksBefore = links;
      const framesBefore = framesDrawn;
      const programsBefore = new Set(view === undefined ? [] : (programsOf(view)?.names ?? []));
      const linkedAt: [number, number][] = [];
      let viewChanges = 0;
      let corridorChanges = 0;
      let profile = road?.view.profile;
      let corridor = road?.streets();
      let buildings = 0;
      for (let idle = 0; ridden() < metres && idle < 2_000;) {
        const before = links;
        if (pump(frameMs)) idle = 0;
        else idle += 1;
        if (links !== before) linkedAt.push([Math.round(ridden()), links - before]);
        if (view !== undefined)
          buildings = Math.max(buildings, mappedBuildingsDrawnOf(view).length);
        if (road !== undefined && road.view.profile !== profile) {
          viewChanges += 1;
          profile = road.view.profile;
        }
        if (road !== undefined && road.streets() !== corridor) {
          corridorChanges += 1;
          corridor = road.streets();
        }
        // The session reads blocks and its workers answer between frames.
        await sleep(0);
      }
      return {
        frames: framesDrawn - framesBefore,
        ridden: ridden(),
        links: links - linksBefore,
        linkedAt,
        newPrograms: (view === undefined ? [] : (programsOf(view)?.names ?? [])).filter(
          (name) => !programsBefore.has(name),
        ),
        viewChanges,
        corridorChanges,
        nameLetters: lastFrame?.streetNames?.cells.length ?? 0,
        buildings,
        world: view === undefined ? 'none' : drawnWorldOf(view),
        shadeBakes: (view === undefined ? undefined : shadeWindowOf(view))?.schedule.bakes ?? 0,
        shadeBoxes: (view === undefined ? undefined : shadeWindowOf(view))?.boxes ?? 0,
      };
    },
    shaderErrorsChecked: () => (view === undefined ? undefined : programsOf(view)?.checked),
    startAfterAFailedBuild: async () => {
      while (rideButton() === undefined && performance.now() < REPORTS_BY_MS) await sleep(20);
      const button = rideButton();
      if (button === undefined) throw new Error('the open-world ride was never offered');
      const pressedAt = performance.now();
      button.click();
      // The build fails behind the loading screen; the ride is given another
      // view, which is prepared off the screen and then drawn. A millisecond
      // of ride a frame: the notice stands for 15 s of ride, and at a frame's
      // own length a machine slow to prepare the view rode past it before the
      // first frame was drawn (an AMD EPYC 7763, 2026-12-24).
      let waits = 0;
      while (framesDrawn < 3 && performance.now() < REPORTS_BY_MS) {
        pump(1);
        await sleep(10);
        waits += 1;
      }
      return {
        frames: framesDrawn,
        world: view === undefined ? 'none' : drawnWorldOf(view),
        context: view?.hasContext === true,
        colours: coloursDrawn,
        created: createdInOneGo,
        destroyed: [...destroyed],
        waits,
        rideMs: Math.round(nowMs),
        pageMs: {
          ready: Math.round(readyAt),
          pressed: Math.round(pressedAt),
          drawn: firstDrawnAt === undefined ? undefined : Math.round(firstDrawnAt),
          reported: Math.round(performance.now()),
        },
      };
    },
  };
}

window.__oylOpenWorld = {
  ready: false,
  errors,
  start: () => Promise.reject(new Error('the page is not ready')),
  ride: () => Promise.reject(new Error('the page is not ready')),
  shaderErrorsChecked: () => undefined,
  startAfterAFailedBuild: () => Promise.reject(new Error('the page is not ready')),
};
main().catch((error: unknown) => {
  errors.push(String(error));
});
