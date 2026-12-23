// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **Round the corner at a junction, through the real game screen** — #3051.
 *
 * The owner's tablet ride of 2026-11-22 (build 1122, with #3044's junction
 * wiring) turned at junctions but read as "just flipping screens": the view
 * seemed to switch onto the new road rather than ride round a corner. This
 * file rides the real `GameView` through a left and a right junction on a
 * synthetic grid, frame by frame, and reads back **what the renderer was
 * handed** each frame: the chase camera's eye and heading, and the drawn
 * rider's place and heading. Nothing is read from the road or the route.
 *
 * What it holds, frame by frame through the turn:
 *
 * - **No jump.** The drawn rider and the camera's eye move each frame by about
 *   what was ridden, and the change in that move from one frame to the next is
 *   under {@link JUMP_METRES}: a switch onto another road is metres in one
 *   frame. The control was the one switch this ride had, a U-turn press,
 *   which the same measure read at 4.9 m for the rider and 4.0 m for the eye
 *   before #3066 drew the press round a half-turn. Since #3066 the press is
 *   held to the same bound here, and the control is a mutation: with the
 *   half-turn taken out (`road.ts` §`drawnPath` drawing the press's line at
 *   once), that case reads the jump again (#3066's merge with #3051).
 * - **A heading that changes continuously.** The camera turns no faster than
 *   `camera.ts`' cap, never back against the turn by more than
 *   {@link BACK_TURN_RADIANS}, and its turn rate changes by under
 *   {@link YAW_RATE_STEP} from one frame to the next; the drawn rider's
 *   heading is held the same way.
 * - **A corner, not a cut.** The drawn rider's heading goes from a tenth of
 *   its turn to nine tenths over at least {@link LEAST_ARC_METRES} ridden,
 *   with reduced motion as without: the camera may turn at its gentler cap,
 *   and the drawn path still rides the corner.
 * - **Drawn only.** Every grade the trainer was asked for is the road's own
 *   at the rider's odometer on the view the frame read, the turn or no turn
 *   (ADR 0060 D-3's drawn-distance rule, ADR 0088 D-5).
 *
 * The session is a double that hands over a rolling route on
 * `@onyourleft/domain/rolling-testing`'s grid, as `junction-wiring.test.tsx`'s
 * does; the game, the simulation, the road, the junction choice, its prompt,
 * the scene, the camera's damping and the trainer port are the product's.
 *
 * ## The owner's ruling of 2026-11-23: the real session, three turns
 *
 * The cases above ride a session double with no street corridor and read
 * only the rider and the camera, which turned smoothly while the tablet
 * showed the screen flipping. The cause was what they did not read: every
 * view change (a press, an extension) re-seeded the whole scenery (#3055),
 * so on the frame of the press every tree and house round the rider was
 * replaced; and no side street was drawn (#2903). The second describe below
 * rides the product's own session (`session.ts`, its reader, graph and
 * rolling route) over {@link OPEN_WORLD_GRID_STREETS}, a town of
 * crossroads, through three turns — one ride its cases share, a stretch each,
 * since #3161 (@see GridRide) — and holds on the frames the renderer was
 * handed:
 *
 * - each corner ridden round with the same bounds as above;
 * - **no frame replaces the scene**: the scenery and the ground within
 *   {@link SCENERY_NEAR_METRES} of the rider stay where they were from one
 *   frame to the next through every press and corner — on #2903's branch
 *   alone none of it survives the press;
 * - **nor the scene past the junction**: a press is made 110 m short of its
 *   junction, with everything past it in plain view, and what stands along
 *   every way out from there to {@link SCENERY_FAR_METRES} stays where it
 *   was in plan. With the scenery placed along the road alone, a press took
 *   it all off the road straight on and stood it along the street turned
 *   into: `road.ts` §`waysOut` places it along every way out before the
 *   press, and `ways-out.test.ts` holds that on its own;
 * - **nor the ground past the junction** (#3094): at every change of view
 *   the ground from {@link SCENERY_NEAR_METRES} to {@link SCENERY_FAR_METRES}
 *   stays where it was, to {@link FAR_GROUND_MOST_METRES} at any place, and
 *   what stands on it with it. A view's ground was its own road's
 *   (`landform.ts` §`terrainHeightAt`), so a press redrew the hills past the
 *   junction from the street turned into: half the ground from 60 m to 300 m
 *   moved by more than 25 cm, by up to 29 m, and the scenery standing on it
 *   by up to 18 m. An open-world view's relief is the place's now, levelled
 *   beside every street the ride holds (`street-levels.ts`), and
 *   `ground-of-place.test.ts` holds that on its own;
 * - **the junction is drawn before the rider reaches it, on every way out**,
 *   before the press and after it: the road or a side street runs out along
 *   each way the ride did not come in by.
 *
 * ## What this file does not hold
 *
 * - **A U-turn, past its press.** The press itself is held to
 *   {@link JUMP_METRES} here over 5 m either side; the half-turn's shape,
 *   heading and grade are `u-turn-press.test.tsx`'s (#3066).
 * - **A street that ends.** Where the street turned into ends within the
 *   view, the route turns round there and comes back through the junction,
 *   and the junction's way out the route will come back along is drawn as
 *   neither the road nor a side street until the road reaches it. The grid
 *   closes every street on another for that reason. That is #3091.
 * - **The ground exactly.** Two views' meshes sample the one surface at
 *   their own vertices and are flat between them, so where their triangles
 *   differ the ground drawn differs by up to {@link FAR_GROUND_MOST_METRES}
 *   (#3094's residual, all of it past 200 m on these presses).
 * - **What is not scenery items, at these three junctions.** None stands
 *   near them. Since #3095 a village's streets and crossroads, the
 *   billboards, the people and the other cyclists are placed along every way
 *   out too: the last two describes below ride the real game screen past a
 *   village, its billboards, its people and the other cyclists on a level
 *   grid (the last in the realistic world, where people and cyclists are
 *   drawn), and `ways-out-villages.test.ts` holds all five through a press.
 *
 * ⚠️ **Every frame held here is a copy** (`frame-testing.ts`
 * §`retainedFrame`). A frame's ground is lent storage that the next build
 * writes over, so two frames held by reference share one ground, and a
 * comparison of the two passes whatever was drawn.
 */

import { Blob as NodeBlob } from 'node:buffer';

import { act } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  RollingRoute,
  degreesLatitude,
  distanceBetween,
  degreesLongitude,
  geographicPosition,
  gradeAt,
  GRADE_BEFORE_ANY_WRITE_PERCENT,
  limitGradeChange,
  SIMULATION_SETPOINT_INTERVAL_SECONDS,
  watts,
  type RollingEdge,
} from '@onyourleft/domain';
import {
  gridGraph,
  placeAt,
  roughGround,
  type SyntheticGround,
} from '@onyourleft/domain/rolling-testing';
import type { SimulationParameters } from '@onyourleft/sensors/protocol';

import { mount, queryAll, settle, type Mounted } from '../../testing/mount';
import { countingSource, type CountingSource } from '../../world-data/archive-testing';
import { corridorArchiveFrom } from '../../world-data/corridor-source';
import { CAMERA_MAXIMUM_YAW_RATE, REDUCED_MOTION_MAXIMUM_YAW_RATE } from '../camera';
import { retainedFrame } from '../frame-testing';
import { GameView, type GamePort } from '../GameView';
import { standingOnGround } from '../landform';
import type { GameRenderer, SceneFrame } from '../port';
import type { ScatterItem } from '../scatter';
import { PEOPLE_FAR_METRES } from '../people';
import type { SceneInput } from '../scene';
import { REALISTIC_WORLD_STORAGE_KEY } from '../world-preference';
import { corridorOrigin, localGroundPosition, type CorridorOrigin } from '../terrain';
import { gameTrainerPortOver, type GameTrainerPort, type GradientTrainer } from '../trainer-port';
import { createOpenWorldEntry } from './entry';
import {
  fixturePosition,
  fixtureStart,
  GRID_COLUMNS,
  GRID_ROWS,
  MAIN_STREET_ROW,
  OPEN_WORLD_GRID_STREETS,
  openWorldFixtureArchive,
  START_COLUMN,
  START_ROW,
} from './fixture-testing';
import { OPEN_WORLD_ROUTE_ID, type OpenWorldSessions } from './ride';
import { OpenWorldRoad } from './road';
import { createOpenWorldSession } from './session';
import { lazyOpenWorldSessions } from './session-lazy';

const inputs: SceneInput[] = [];

vi.mock('../scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../scene')>();
  return {
    ...actual,
    sceneFrame: (input: SceneInput) => {
      inputs.push(input);
      return actual.sceneFrame(input);
    },
  };
});

/** `junction-wiring.test.tsx`'s grid: the first junction is 180 m on, at column 1, row 3. */
const COLUMNS = [0, 180, 410, 600, 870, 1_050, 1_330, 1_520, 1_790, 2_000, 2_260, 2_450];
const ROWS = [0, 230, 400, 650, 820, 1_090, 1_280, 1_510];

/** The ride distance of the junction turned at. */
const JUNCTION_METRES = COLUMNS[1] as number;

/**
 * Where the press is made: 110 m before the junction, inside its 250 m
 * prompt and short of its 100 m lock, as a rider's would be.
 */
const PRESS_AT_METRES = JUNCTION_METRES - 110;

/** Where frames are drawn at the frame rate, from and to: the turn, and some way either side. */
const WATCH_FROM_METRES = JUNCTION_METRES - 40;
const WATCH_TO_METRES = JUNCTION_METRES + 30;

/** The frame rate the bounds below are stated at. The cap and the damping are by the wall clock. */
const FPS = 30;

/**
 * The frame rate the turn is watched at: **20**, the grid ride's below
 * ({@link GRID_FPS}) — #3096: at {@link FPS} the first of these cases ran at
 * a test's 5 s on CI. A rate's change over one frame is held to its bound
 * scaled to the frame's length, as there; a jump is not scaled, and over the
 * longer frame the same smooth motion reads the larger, so that bound is the
 * stricter, while a switch onto another road is still metres.
 */
const WATCH_FPS = 20;

/** The frames before the watch: long, so the ride gets there inside a test's time. */
const APPROACH_FRAME_MS = 1000;

/**
 * The most the drawn rider's or the eye's move may change from one frame to
 * the next, metres: **0.05**. Measured on 2026-11-22 at 30 fps through either
 * turn: 1.1 mm for the rider and 3.6 mm for the eye; on 2026-11-23 at
 * {@link WATCH_FPS} (#3096), 2.4 mm and 6.5 mm. Drawn on `scene.ts`'
 * `uneased` line beside the road, which snapped round a junction before
 * #2422, the eye's is 0.11 m; a switch onto another road is metres.
 */
const JUMP_METRES = 0.05;

/**
 * The most the camera's heading may turn back against the turn in one frame,
 * radians: **0.2°**. Measured: none; on the `uneased` line, 0.49°.
 */
const BACK_TURN_RADIANS = (0.2 * Math.PI) / 180;

/**
 * The most the camera's or the drawn rider's turn rate may change from one
 * frame to the next, radians a second: **8°/s** at {@link FPS}, scaled to the
 * frame's length. Measured at 30 fps: 1.6°/s for the camera and 0.24°/s for
 * the rider; on the `uneased` line, 16.7°/s and 36.7°/s. At
 * {@link WATCH_FPS} (#3096), held to 12°/s: 2.3°/s and 0.36°/s. A heading
 * that snapped would be a whole turn's rate in one frame.
 */
const YAW_RATE_STEP = (8 * Math.PI) / 180;

/**
 * The least distance ridden while the drawn rider's heading goes from a tenth
 * of its turn to nine tenths, metres: **8**. Measured: 35 m turning left and
 * 40 m turning right (22–24 m on the `uneased` line). A corner taken on the
 * road's radius, not a cut.
 */
const LEAST_ARC_METRES = 8;

/** A tolerance on a rate measured over one frame, radians a second. */
const RATE_ROUNDING = 1e-6;

let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let frameMs = APPROACH_FRAME_MS;
/**
 * #3095: a wall clock that a frame moves on by a 60 Hz frame whatever
 * {@link frameMs} is, for a ride that keeps the realistic world's top rung:
 * on {@link nowMs} the quality ladder reads a long approach frame as a hot
 * one and drops the people and the other cyclists.
 */
let wallMs = 0;
let mounted: Mounted | undefined;
const drawn: { readonly frame: SceneFrame; readonly input: SceneInput }[] = [];

/** A ride from nothing: no frame drawn or asked for, the clocks at nought. */
function freshRide(): void {
  inputs.length = 0;
  drawn.length = 0;
  pending = [];
  nowMs = 0;
  wallMs = 0;
  frameMs = APPROACH_FRAME_MS;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
}

function endRide(): void {
  mounted?.unmount();
  mounted = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
}

/**
 * #3096: the game screen, the scene and what they load on a ride's first
 * frames, loaded and run once before the first case rather than inside its
 * 5 s: on CI that case ran a second longer than the same ride in the next
 * one. A few frames of a ride on {@link sessions}' grid, thrown away; every
 * case still mounts its own game screen and rides from the start.
 */
beforeAll(async () => {
  freshRide();
  mounted = await mount(
    <GameView
      port={port()}
      trainer={trainer([])}
      renderer={() => Promise.resolve(capturingRenderer())}
      now={() => nowMs}
    />,
  );
  for (let tries = 0; tries < 50 && rideButton()?.textContent !== 'Ride Open world'; tries++) {
    await settle();
  }
  await act(async () => {
    rideButton()?.click();
    await Promise.resolve();
  });
  await settle();
  for (let frame = 0; frame < 10; frame += 1) await pump();
  endRide();
});

afterAll(endRide);

async function pump(): Promise<void> {
  const next = pending.shift();
  if (next === undefined) return;
  nowMs += frameMs;
  wallMs += 1000 / 60;
  await act(async () => {
    next(nowMs);
    await Promise.resolve();
  });
}

/** A renderer that keeps each frame it was handed, with the scene input it was built from. */
function capturingRenderer(realistic = false): GameRenderer {
  return {
    // #3095: the realistic world, where people and the other cyclists are drawn, loads at once.
    loadRealisticWorld: () =>
      realistic
        ? Promise.resolve({ loaded: true })
        : Promise.reject(new Error('no realistic world was chosen')),
    create: () => ({
      hasContext: true,
      prepare: () => Promise.resolve(),
      render: (frame: SceneFrame) => {
        const input = inputs[inputs.length - 1];
        // #3051: a frame's ground is lent storage the next build writes over
        // (`landform.ts` §`TerrainMesh.lease`), so a frame held here is a copy.
        if (input !== undefined) drawn.push({ frame: retainedFrame(frame), input });
      },
      setQuality: () => undefined,
      setRiderKit: () => undefined,
      setSeason: () => undefined,
      resize: () => undefined,
      destroy: () => undefined,
    }),
  };
}

/** The grid, ridden east from its corner along row 3, the major road: straight on is its default. */
function gridRoute(
  ground: SyntheticGround = roughGround,
  rows: readonly number[] = ROWS,
  columns: readonly number[] = COLUMNS,
): RollingRoute {
  const { graph, edges } = gridGraph(columns, rows, ground, 3);
  return new RollingRoute(graph, edges.find((edge) => edge.id === 'h0,3') as RollingEdge);
}

function sessions(
  ground: SyntheticGround = roughGround,
  rows: readonly number[] = ROWS,
  columns: readonly number[] = COLUMNS,
): OpenWorldSessions {
  let start = fixtureStart(START_COLUMN, START_ROW) as ReturnType<typeof fixtureStart> | undefined;
  return {
    take: () => {
      const taken = start;
      start = undefined;
      return taken;
    },
    open: () => ({
      ready: Promise.resolve({
        kind: 'ready' as const,
        route: {
          id: OPEN_WORLD_ROUTE_ID,
          name: 'Open world',
          profile: gridRoute(ground, rows, columns).view(),
          attempts: 0,
        },
        road: () => new OpenWorldRoad(gridRoute(ground, rows, columns)),
      }),
      stop: () => undefined,
    }),
  };
}

/** A trainer that takes the road, and keeps every grade it was asked for with the frame it came on. */
function trainer(written: { readonly grade: number; readonly frame: number }[]): GameTrainerPort {
  const facts = { paired: true, controllable: true, canSimulate: true, hasControl: true };
  const control: GradientTrainer = {
    setSimulationParameters: (parameters: SimulationParameters) => {
      written.push({ grade: parameters.grade, frame: inputs.length });
      return Promise.resolve();
    },
    letGo: () => Promise.resolve({ kind: 'stopped' as const }),
  };
  return gameTrainerPortOver({
    getSnapshot: () => ({ trainer: facts, workout: undefined }),
    simulationControl: () => control,
    requestTrainerControl: () => Promise.resolve(),
    noteGameRideEnded: () => undefined,
    subscribe: () => () => undefined,
  });
}

function port(): GamePort {
  return {
    listRoutes: () => Promise.resolve([]),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(300), live: true, paired: true },
      cadence: { value: 90, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
    openWorld: sessions(),
  };
}

function rideButton(): HTMLButtonElement | undefined {
  return queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );
}

/** The odometer on the last frame built. */
const odometer = (): number => (inputs[inputs.length - 1]?.state.ride.distance as number) ?? 0;

/** `terrain.ts` §`localGroundPosition`'s metres per degree of latitude. */
const METRES_PER_DEGREE_LATITUDE = 111_320;

/** Local metres in `from`'s frame, in `to`'s: a view's frame is its first sample's, and moves with it. */
function reframed(
  from: CorridorOrigin,
  to: CorridorOrigin,
  point: { readonly x: number; readonly z: number },
): { readonly x: number; readonly z: number } {
  const perDegreeLongitude = METRES_PER_DEGREE_LATITUDE * Math.cos((from.latitude * Math.PI) / 180);
  return localGroundPosition(
    to,
    geographicPosition(
      degreesLatitude(from.latitude + point.z / METRES_PER_DEGREE_LATITUDE),
      degreesLongitude(from.longitude - point.x / perDegreeLongitude),
    ),
  );
}

const turnBetween = (from: number, to: number): number =>
  Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** One watched frame, in the first watched frame's local metres. */
interface Watched {
  readonly odometer: number;
  readonly eye: { readonly x: number; readonly z: number };
  readonly rider: { readonly x: number; readonly z: number };
  /** The camera's heading, radians from north. */
  readonly yaw: number;
  /** The drawn rider's. */
  readonly riderYaw: number;
}

/**
 * One ride of the real game screen to the junction, which the cases of a
 * describe below share in order — #3161: each case riding all of it ran past
 * a test's 5 s under coverage on CI.
 */
interface TurnRide {
  /** The frames watched at {@link WATCH_FPS}, from and to. */
  readonly watch: { readonly from: number; readonly to: number };
  /** The first frame of the watch in {@link drawn}, once the ride has reached it. */
  watchedFrom: number | undefined;
  /** How many of its stretches the cases have ridden. */
  ridden: number;
}

/**
 * Rides the real game screen to its press, presses `key` there, and rides on
 * to where the watch starts, from where every frame is drawn at
 * {@link WATCH_FPS}: a {@link TurnRide}'s set-up, ridden in its describe's
 * hook (#4701).
 */
async function rideToTheTurnsWatch(
  key: 'ArrowLeft' | 'ArrowRight' | 'ArrowDown',
  written: { grade: number; frame: number }[] = [],
  watch: { readonly from: number; readonly to: number } = {
    from: WATCH_FROM_METRES,
    to: WATCH_TO_METRES,
  },
): Promise<TurnRide> {
  mounted = await mount(
    <GameView
      port={port()}
      trainer={trainer(written)}
      renderer={() => Promise.resolve(capturingRenderer())}
      now={() => nowMs}
    />,
  );
  for (let tries = 0; tries < 50 && rideButton()?.textContent !== 'Ride Open world'; tries++) {
    await settle();
  }
  expect(rideButton()?.textContent).toBe('Ride Open world');
  await act(async () => {
    rideButton()?.click();
    await Promise.resolve();
  });
  await settle();
  const ride: TurnRide = { watch, watchedFrom: undefined, ridden: 0 };
  for (let frame = 0; frame < 200 && odometer() < PRESS_AT_METRES; frame += 1) {
    await pump();
    watchFrom(ride);
  }
  expect(odometer()).toBeLessThan(JUNCTION_METRES - 100);
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true }));
    await Promise.resolve();
  });
  await rideTheTurnOn(ride, watch.from);
  return ride;
}

/** Starts `ride`'s watch on the first frame at or past its `watch.from`. */
function watchFrom(ride: TurnRide): void {
  if (ride.watchedFrom !== undefined || odometer() < ride.watch.from) return;
  ride.watchedFrom = drawn.length;
  frameMs = 1000 / WATCH_FPS;
}

/** Rides `ride` on to `until`. */
async function rideTheTurnOn(ride: TurnRide, until: number): Promise<void> {
  for (let frame = 0; frame < 1_200 && odometer() < until; frame += 1) {
    await pump();
    watchFrom(ride);
  }
  expect(odometer()).toBeGreaterThanOrEqual(until);
}

/**
 * The `stretch`th of the three stretches of `ride`'s watch, from 0: on to the
 * first or second of {@link TURN_SPLITS_METRES}, or to the watch's end. A case
 * that finds the ride elsewhere says so, rather than read another stretch's
 * frames: the case before it failed.
 */
async function rideTheTurnsStretch(
  ride: TurnRide | undefined,
  stretch: 0 | 1 | 2,
): Promise<TurnRide> {
  if (ride?.ridden !== stretch) {
    throw new Error('the case before this one did not ride its stretch of the shared ride');
  }
  await rideTheTurnOn(ride, TURN_SPLITS_METRES[stretch] ?? ride.watch.to);
  ride.ridden = stretch + 1;
  return ride;
}

/** A ride of the whole of `watch`, for a case that rides it all. */
async function rideTheTurn(
  key: 'ArrowLeft' | 'ArrowRight' | 'ArrowDown',
  watch: { readonly from: number; readonly to: number },
): Promise<readonly Watched[]> {
  const ride = await rideToTheTurnsWatch(key, [], watch);
  await rideTheTurnOn(ride, watch.to);
  return turnWatched(ride);
}

/** The frames of `ride`'s watch so far, in the first watched frame's local metres. */
function turnWatched(ride: TurnRide): readonly Watched[] {
  const frames = drawn.slice(ride.watchedFrom ?? drawn.length);
  const common = corridorOrigin((frames[0] as (typeof frames)[number]).input.profile);
  return frames.map(({ frame, input }) => {
    const origin = corridorOrigin(input.profile);
    const rider = frame.markers.find((marker) => marker.kind === 'rider');
    if (rider === undefined) throw new Error('no rider drawn');
    return {
      odometer: input.state.ride.distance,
      eye: reframed(origin, common, frame.camera),
      rider: reframed(origin, common, rider),
      yaw: Math.atan2(frame.camera.headingX, frame.camera.headingZ),
      riderYaw: Math.atan2(rider.headingX, rider.headingZ),
    };
  });
}

/**
 * Where a {@link TurnRide}'s first two stretches end: **15 m short of the
 * junction and 8 m past it**, about a third of the watch each — #4701, where
 * two stretches and the ride there took 4.3 s of a test's 5 s under coverage
 * on CI.
 */
const TURN_SPLITS_METRES: readonly number[] = [JUNCTION_METRES - 15, JUNCTION_METRES + 8];

/** What the turn did, frame to frame. */
interface Turned {
  /** The most the rider's and the eye's move changed from one frame to the next. */
  readonly riderJump: number;
  readonly eyeJump: number;
  /** The camera's fastest turn, radians a second. */
  readonly yawRate: number;
  /** The most the camera turned back against the turn. */
  readonly backTurn: number;
  /** The most the camera's and the rider's turn rate changed from one frame to the next. */
  readonly yawRateStep: number;
  readonly riderYawRateStep: number;
  /** The camera's and the rider's whole turn, signed: positive is left. */
  readonly turn: number;
  readonly riderTurn: number;
  /** The distance ridden while the rider's heading went from a tenth of its turn to nine tenths. */
  readonly arc: number;
}

function turned(frames: readonly Watched[], fps: number = WATCH_FPS): Turned {
  const seconds = 1 / fps;
  const first = frames[0] as Watched;
  const last = frames[frames.length - 1] as Watched;
  const turn = turnBetween(first.yaw, last.yaw);
  const riderTurn = turnBetween(first.riderYaw, last.riderYaw);
  let riderJump = 0;
  let eyeJump = 0;
  let yawRate = 0;
  let backTurn = 0;
  let yawRateStep = 0;
  let riderYawRateStep = 0;
  let tenth: number | undefined;
  let nineTenths: number | undefined;
  for (let index = 1; index < frames.length; index += 1) {
    const before = frames[index - 1] as Watched;
    const now = frames[index] as Watched;
    const yawStep = turnBetween(before.yaw, now.yaw);
    yawRate = Math.max(yawRate, Math.abs(yawStep) / seconds);
    backTurn = Math.max(backTurn, -Math.sign(turn) * yawStep);
    const share = turnBetween(first.riderYaw, now.riderYaw) / riderTurn;
    if (tenth === undefined && share >= 0.1) tenth = now.odometer;
    if (nineTenths === undefined && share >= 0.9) nineTenths = now.odometer;
    if (index < 2) continue;
    const earlier = frames[index - 2] as Watched;
    const change = (
      a: { readonly x: number; readonly z: number },
      b: { readonly x: number; readonly z: number },
      c: { readonly x: number; readonly z: number },
    ): number => Math.hypot(c.x - 2 * b.x + a.x, c.z - 2 * b.z + a.z);
    riderJump = Math.max(riderJump, change(earlier.rider, before.rider, now.rider));
    eyeJump = Math.max(eyeJump, change(earlier.eye, before.eye, now.eye));
    yawRateStep = Math.max(
      yawRateStep,
      Math.abs(yawStep - turnBetween(earlier.yaw, before.yaw)) / seconds,
    );
    riderYawRateStep = Math.max(
      riderYawRateStep,
      Math.abs(
        turnBetween(before.riderYaw, now.riderYaw) - turnBetween(earlier.riderYaw, before.riderYaw),
      ) / seconds,
    );
  }
  return {
    riderJump,
    eyeJump,
    yawRate,
    backTurn,
    yawRateStep,
    riderYawRateStep,
    turn,
    riderTurn,
    arc: (nineTenths ?? Infinity) - (tenth ?? -Infinity),
  };
}

/** The checks every turn is held to, with the camera's cap for the rider's motion setting. */
function expectRoundTheCorner(
  ridden: Turned,
  side: 'left' | 'right',
  cap: number = CAMERA_MAXIMUM_YAW_RATE,
  fps: number = WATCH_FPS,
): void {
  const facts = JSON.stringify(ridden);
  // The whole quarter turn, the right way round, the camera and the rider both.
  const sign = side === 'left' ? 1 : -1;
  expect(sign * ridden.turn, facts).toBeGreaterThan((80 * Math.PI) / 180);
  expect(sign * ridden.turn, facts).toBeLessThan((100 * Math.PI) / 180);
  expect(sign * ridden.riderTurn, facts).toBeGreaterThan((80 * Math.PI) / 180);
  // No jump.
  expect(ridden.riderJump, facts).toBeLessThan(JUMP_METRES);
  expect(ridden.eyeJump, facts).toBeLessThan(JUMP_METRES);
  // A heading that changes continuously.
  expect(ridden.yawRate, facts).toBeLessThanOrEqual(cap + RATE_ROUNDING);
  expect(ridden.backTurn, facts).toBeLessThan(BACK_TURN_RADIANS);
  // A rate's change over one frame is its change a second over the frame's
  // time: the bound is stated at {@link FPS}, and scales with the frame's length.
  expect(ridden.yawRateStep, facts).toBeLessThan((YAW_RATE_STEP * FPS) / fps);
  expect(ridden.riderYawRateStep, facts).toBeLessThan((YAW_RATE_STEP * FPS) / fps);
  // A corner, not a cut.
  expect(ridden.arc, facts).toBeGreaterThanOrEqual(LEAST_ARC_METRES);
}

/**
 * {@link expectRoundTheCorner}'s checks that hold on any stretch of a turn,
 * not only the whole of it: no jump, and a heading that changes continuously.
 */
function expectNoJump(
  ridden: Turned,
  cap: number = CAMERA_MAXIMUM_YAW_RATE,
  fps: number = WATCH_FPS,
): void {
  const facts = JSON.stringify(ridden);
  expect(ridden.riderJump, facts).toBeLessThan(JUMP_METRES);
  expect(ridden.eyeJump, facts).toBeLessThan(JUMP_METRES);
  expect(ridden.yawRate, facts).toBeLessThanOrEqual(cap + RATE_ROUNDING);
  expect(ridden.backTurn, facts).toBeLessThan(BACK_TURN_RADIANS);
  expect(ridden.yawRateStep, facts).toBeLessThan((YAW_RATE_STEP * FPS) / fps);
  expect(ridden.riderYawRateStep, facts).toBeLessThan((YAW_RATE_STEP * FPS) / fps);
}

describe('an open-world ride turns round the corner at a junction, frame by frame — #3051', () => {
  // #3161: each turn is one ride its three cases share, in order: to each of
  // {@link TURN_SPLITS_METRES}, then round the corner, which holds the whole
  // turn's bounds over every frame of the watch.
  for (const [name, key, side, cap, reduced] of [
    ['turns left', 'ArrowLeft', 'left', CAMERA_MAXIMUM_YAW_RATE, false],
    ['turns right', 'ArrowRight', 'right', CAMERA_MAXIMUM_YAW_RATE, false],
    ['turns under reduced motion', 'ArrowLeft', 'left', REDUCED_MOTION_MAXIMUM_YAW_RATE, true],
  ] as const) {
    describe(name, () => {
      let ride: TurnRide | undefined;
      beforeAll(async () => {
        freshRide();
        if (reduced) {
          vi.stubGlobal('matchMedia', (query: string) => ({
            matches: query === '(prefers-reduced-motion: reduce)',
            addEventListener: () => undefined,
            removeEventListener: () => undefined,
          }));
        }
        ride = await rideToTheTurnsWatch(key);
      });
      afterAll(endRide);

      it(`${name}: up to 15 m short of the junction, the drawn rider and the camera with no jump`, async () => {
        expectNoJump(turned(turnWatched(await rideTheTurnsStretch(ride, 0))), cap);
      });

      it(`${name}: into the corner, the drawn rider and the camera with no jump`, async () => {
        expectNoJump(turned(turnWatched(await rideTheTurnsStretch(ride, 1))), cap);
      });

      it(
        reduced
          ? 'turns under reduced motion at the gentler cap, and the drawn path still rides the corner'
          : `${name}: the drawn rider and the camera ride round the corner, with no jump`,
        async () => {
          expectRoundTheCorner(turned(turnWatched(await rideTheTurnsStretch(ride, 2))), side, cap);
        },
      );
    });
  }

  describe('a U-turn press', () => {
    beforeEach(freshRide);
    afterEach(endRide);

    it('holds a U-turn press to the same bound: the drawn rider and the eye do not jump (#3066)', async () => {
      // This was the control for every bound above, the one switch this ride
      // had: a U-turn changed the road under the rider at once (ADR 0088
      // D-1.6) and its line was drawn at once, so on the frame of the press the
      // drawn rider's and the eye's move changed by metres (measured on
      // 2026-11-22 at 30 fps: 4.9 m and 4.0 m). #3066 draws the press round a
      // half-turn from where the rider was drawn, so this case holds the
      // measure, not the jump, as the 2026-11-22 note here asked of it. The
      // control is now a mutation: with `road.ts` §`drawnPath` drawing the
      // press's line at once, this case goes red at metres.
      const frames = await rideTheTurn('ArrowDown', {
        from: PRESS_AT_METRES - 5,
        to: PRESS_AT_METRES + 5,
      });
      const ridden = turned(frames);
      expect(ridden.riderJump).toBeLessThan(JUMP_METRES);
      expect(ridden.eyeJump).toBeLessThan(JUMP_METRES);
    });
  });

  describe('the trainer through the turn', () => {
    const written: { grade: number; frame: number }[] = [];
    let ride: TurnRide | undefined;
    let checked = 0;
    beforeAll(async () => {
      freshRide();
      ride = await rideToTheTurnsWatch('ArrowRight', written);
    });
    afterAll(endRide);

    /**
     * Holds each grade written since the last check to the road's at the
     * rider on the view drawn that frame or the one before: never a grade
     * read where the rider is DRAWN.
     */
    function expectDrawnOnly(): void {
      for (const [index, write] of written.entries()) {
        if (index < checked) continue;
        const near = [inputs[write.frame - 1], inputs[write.frame]].filter(
          (input): input is SceneInput => input !== undefined,
        );
        // Since 2026-12-15 walked from the last write by the domain's
        // `limitGradeChange`, a whole step a write, and the first from flat.
        const from = written[index - 1]?.grade ?? GRADE_BEFORE_ANY_WRITE_PERCENT;
        const off = Math.min(
          ...near.map((input) =>
            Math.abs(
              limitGradeChange(
                from,
                gradeAt(input.profile, input.state.ride.distance),
                SIMULATION_SETPOINT_INTERVAL_SECONDS,
              ) - write.grade,
            ),
          ),
        );
        expect(off, `the write on frame ${String(write.frame)}`).toBeLessThan(1e-6);
      }
      checked = written.length;
    }

    it('asks the trainer for the road’s own grade at the odometer up to the junction', async () => {
      await rideTheTurnsStretch(ride, 0);
      // The trainer was written to before the turn.
      expect(written.length).toBeGreaterThan(3);
      expectDrawnOnly();
    });

    it('asks the trainer for the road’s own grade at the odometer into the turn', async () => {
      const before = written.length;
      await rideTheTurnsStretch(ride, 1);
      expect(written.length).toBeGreaterThan(before);
      expectDrawnOnly();
    });

    it('asks the trainer for the road’s own grade at the odometer through the turn: the corner is drawn only', async () => {
      await rideTheTurnsStretch(ride, 2);
      // The ride went round: the trainer was written to before and after the turn.
      const atTurn = inputs.findIndex(
        (input) => (input.state.ride.distance as number) >= JUNCTION_METRES,
      );
      expect(atTurn).toBeGreaterThan(0);
      expect(written.filter((write) => write.frame < atTurn).length).toBeGreaterThan(3);
      expect(written.filter((write) => write.frame > atTurn).length).toBeGreaterThan(3);
      expectDrawnOnly();
    });
  });
});

// --- The owner's ruling of 2026-11-23: three turns through the real session ---

/**
 * The three junctions of {@link OPEN_WORLD_GRID_STREETS} the ride turns at, in
 * fixture pixels; the key pressed for each; and the way the ride came in, as
 * a step in pixels: left off Main street to go north, right to go east, right
 * to go south.
 */
const GRID_TURNS: readonly {
  readonly at: readonly [number, number];
  readonly key: 'ArrowLeft' | 'ArrowRight';
  readonly from: readonly [number, number];
}[] = [
  { at: [GRID_COLUMNS[1] as number, MAIN_STREET_ROW], key: 'ArrowLeft', from: [-1, 0] },
  { at: [GRID_COLUMNS[1] as number, GRID_ROWS[1] as number], key: 'ArrowRight', from: [0, 1] },
  { at: [GRID_COLUMNS[2] as number, GRID_ROWS[1] as number], key: 'ArrowRight', from: [-1, 0] },
];

/** The four ways out of a crossroads, as a step in fixture pixels. */
const WAYS_OUT: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** How far out along each way a junction must be drawn, metres: past a stub's 60 m. */
const DRAWN_OUT_METRES: readonly number[] = [15, 30, 60, 120];

/**
 * How near a point on a way out the road or a side road's centreline must
 * run for that way to count as drawn there, metres: **3**, inside the
 * narrowest street's 5.5 m.
 */
const DRAWN_WITHIN_METRES = 3;

/**
 * The frame rate the grid ride is drawn at where it is watched: **20**, the
 * lowest #3068 measured at, so each case below stays inside a test's time.
 * The cap and the damping are by the wall clock.
 */
const GRID_FPS = 20;

/** How far from the rider the scenery and the ground are compared frame to frame, metres: **60**. */
const SCENERY_NEAR_METRES = 60;

/**
 * The least share of the scenery within {@link SCENERY_NEAR_METRES} of the
 * rider that is still there, in place, on the next frame, wherever there are
 * at least {@link SCENERY_COUNTED} such items: **0.75**. Measured on
 * 2026-11-23 through the three presses and corners: never below 0.9 (an item
 * or two left behind the rider), and 1 on each press. On #2903's branch
 * without #3055's ride-keyed scenery it is **0** on the frame of every press:
 * the whole scene is replaced, which is what the owner saw as the screen
 * flipping.
 */
const SCENERY_KEPT_LEAST = 0.75;

/** The fewest items within {@link SCENERY_NEAR_METRES} a share is counted over. */
const SCENERY_COUNTED = 10;

/**
 * How far the ground at a place may be drawn higher or lower on the next
 * frame and still be the same ground, metres: **0.1**. Measured on 2026-11-23
 * through the three corners: 5 cm at most, but for a vertex or two a frame
 * where the mesh folds over itself on the inside of the corner.
 */
const GROUND_MOVED_METRES = 0.1;

/**
 * The most of the ground near the rider that may move by more than
 * {@link GROUND_MOVED_METRES} from one frame to the next, as a share of the
 * places compared: **0.02**. Measured on 2026-11-23: 0.001, 0.010 and 0.011
 * at the worst pair of each ride. The worst of all was the third press:
 * 9 of 797 places, 58 m and 59 m from the rider, drawn 1.5 m lower, the
 * nearest of the ground past the junction, which a choice redrew until
 * #3094; none since.
 */
const GROUND_MOVED_MOST = 0.02;

/**
 * The least of the ground near the rider the next frame still draws, as a
 * share: **0.95**. Measured: 0.959 at the least, the rows that fall off the
 * back of the view as the rider goes on.
 */
const GROUND_KEPT_LEAST = 0.95;

/** The ride distance of each of {@link GRID_TURNS}, from the start snapped onto Main street. */
function gridTurnDistances(): number[] {
  const out: number[] = [];
  let from = fixturePosition(START_COLUMN, MAIN_STREET_ROW);
  let ridden = 0;
  for (const turn of GRID_TURNS) {
    const here = fixturePosition(turn.at[0], turn.at[1]);
    ridden += distanceBetween(from, here) as number;
    out.push(ridden);
    from = here;
  }
  return out;
}

/** The product's open-world sessions over `source`: the session, its reader, graph and route are the real ones. */
function realSessions(source: CountingSource): OpenWorldSessions {
  const entry = createOpenWorldEntry();
  entry.hand(fixtureStart(START_COLUMN, START_ROW));
  return lazyOpenWorldSessions(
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
          yieldToIdle: () => Promise.resolve(),
        }),
      ),
  );
}

/** One frame the renderer was handed, and whether it followed the one before at {@link GRID_FPS}. */
interface GridFrame {
  readonly frame: SceneFrame;
  readonly input: SceneInput;
  readonly fine: boolean;
}

/**
 * The frames between the watched stretches of the grid ride, milliseconds
 * apart: **1000**. The simulation steps at its own rate whatever the frame's;
 * a long frame only draws less.
 */
const GRID_APPROACH_FRAME_MS = 1000;

/** One of {@link GRID_TURNS}. */
type GridTurn = (typeof GRID_TURNS)[number];

/**
 * #3161: ONE ride of the real game screen, over the real session on
 * {@link OPEN_WORLD_GRID_STREETS}, through {@link GRID_TURNS} in order, that
 * the cases of the describe below share. Each case rides it on from where the
 * case before it stopped, over one stretch of one junction — up to and through
 * the press, to {@link NEARING_METRES} short of the junction, to 10 m short of
 * it, {@link INTO_THE_CORNER_METRES} into the corner, and round the corner —
 * and holds what that stretch drew. Until #3161 each case rode from the start
 * to its own junction and watched all three stretches, and under coverage on
 * CI all three cases ran past a test's 5 s. Until #4442 there were three
 * stretches a junction, and the ride up to the junction ran past it again.
 *
 * Frames are drawn at {@link GRID_FPS} for five metres either side of each
 * press and from {@link WATCH_FROM_METRES} before each junction to
 * {@link WATCH_TO_METRES} past it, and {@link GRID_APPROACH_FRAME_MS} apart
 * everywhere else.
 */
interface GridRide {
  /** Each turn's ride distance. */
  readonly distances: readonly number[];
  /** The stretches drawn at {@link GRID_FPS}. */
  readonly stretches: readonly { readonly from: number; readonly to: number }[];
  /** The frames of the junction being ridden, after the last frame of the one before it. */
  frames: GridFrame[];
  /** The frames of the junction being ridden before its press, and so the first after it. */
  pressed: number;
  /** The pairs of frames {@link expectSceneKept} has read at this junction, and the changes of view among them. */
  pairs: number;
  viewChanges: number;
  /** How many stretches the cases have ridden: {@link GRID_STRETCHES} a junction. */
  ridden: number;
}

/** The stretches of each junction the cases ride, one a case — #4442. */
const GRID_STRETCHES = 5;

/**
 * Where the second stretch of a junction ends, metres short of it: **30**,
 * half way through the frames drawn at {@link GRID_FPS} up to 10 m short — #4442.
 */
const NEARING_METRES = 30;

/**
 * Where the fourth stretch of a junction ends, metres past it: **10**, half
 * way through the frames drawn at {@link GRID_FPS} round the corner — #4442.
 */
const INTO_THE_CORNER_METRES = 10;

/** Where `turn`'s press is made: {@link JUNCTION_METRES} − {@link PRESS_AT_METRES} short of it. */
const pressAtMetres = (junction: number): number => junction - (JUNCTION_METRES - PRESS_AT_METRES);

/** Mounts the real game screen over the real session and starts the ride {@link GridRide} is. */
async function startTheGridRide(): Promise<GridRide> {
  // jsdom's `Blob` has no `stream()`, which the fixture archive's gzip uses.
  vi.stubGlobal('Blob', NodeBlob);
  const source = countingSource(await openWorldFixtureArchive(OPEN_WORLD_GRID_STREETS));
  mounted = await mount(
    <GameView
      port={{ ...port(), openWorld: realSessions(source) }}
      renderer={() => Promise.resolve(capturingRenderer())}
      now={() => nowMs}
    />,
  );
  for (let tries = 0; tries < 400 && rideButton()?.textContent !== 'Ride Open world'; tries++) {
    await settle();
  }
  expect(rideButton()?.textContent).toBe('Ride Open world');
  await act(async () => {
    rideButton()?.click();
    await Promise.resolve();
  });
  await settle();
  const distances = gridTurnDistances();
  return {
    distances,
    stretches: distances.flatMap((at) => [
      { from: pressAtMetres(at) - 5, to: pressAtMetres(at) + 5 },
      {
        from: at - (JUNCTION_METRES - WATCH_FROM_METRES),
        to: at + (WATCH_TO_METRES - JUNCTION_METRES),
      },
    ]),
    frames: [],
    pressed: 0,
    pairs: 0,
    viewChanges: 0,
    ridden: 0,
  };
}

/**
 * Rides `ride` on until the odometer reads `to`, one frame at a time, at
 * {@link GRID_FPS} inside a watched stretch or about to enter one. The frames
 * are kept on the ride, and dropped from {@link drawn}: a ride through three
 * junctions held every frame twice would hold hundreds of grounds.
 */
async function rideTheGridOn(ride: GridRide, to: number): Promise<void> {
  for (let frame = 0; frame < 3_000 && odometer() < to; frame += 1) {
    const here = odometer();
    const fine = ride.stretches.some(({ from, to: end }) => here >= from - 10 && here <= end);
    frameMs = fine ? 1000 / GRID_FPS : GRID_APPROACH_FRAME_MS;
    await pump();
    for (const each of drawn) ride.frames.push({ ...each, fine });
    drawn.length = 0;
    inputs.splice(0, inputs.length - 1);
  }
  expect(odometer()).toBeGreaterThanOrEqual(to);
}

/**
 * The stretch the case riding `ride` next is: `turn` junctions in, the
 * `stretch`th of its three. A case that finds the ride elsewhere says so,
 * rather than read another stretch's frames: the case before it failed.
 */
function stretchOf(ride: GridRide | undefined, turn: number, stretch: number): GridRide {
  if (ride?.ridden !== turn * GRID_STRETCHES + stretch) {
    throw new Error('the case before this one did not ride its stretch of the shared ride');
  }
  return ride;
}

/** `frames` as {@link Watched}, in the ride's one frame (#2902): no view moves it. */
function watchedOn(frames: readonly GridFrame[]): Watched[] {
  const common = corridorOrigin((frames[0] as GridFrame).input.profile);
  return frames.map(({ frame, input }) => {
    expect(corridorOrigin(input.profile)).toStrictEqual(common);
    const rider = frame.markers.find((marker) => marker.kind === 'rider');
    if (rider === undefined) throw new Error('no rider drawn');
    return {
      odometer: input.state.ride.distance,
      eye: { x: frame.camera.x, z: frame.camera.z },
      rider: { x: rider.x, z: rider.z },
      yaw: Math.atan2(frame.camera.headingX, frame.camera.headingZ),
      riderYaw: Math.atan2(rider.headingX, rider.headingZ),
    };
  });
}

/**
 * How far past {@link SCENERY_NEAR_METRES} the scenery is compared across a
 * change of view, metres from the rider: **300**, where the fog has taken
 * four fifths of what stands there (`world.ts` §`fogFactor` at the view's
 * 400 m). A press is made 110 m short of its junction, so this is everything
 * that stands along every way out for 190 m past it.
 */
const SCENERY_FAR_METRES = 300;

/**
 * The most of the scenery from {@link SCENERY_NEAR_METRES} to
 * {@link SCENERY_FAR_METRES} that a change of view may add, as a share of
 * what stands there after it: **0.25**. Measured on 2026-11-23 on the three
 * presses: 0.04, 0.05 and 0.06 added, and 0.96, 0.98 and 0.96 kept. With no
 * scenery along the ways out (`open-world/road.ts` §`waysOut`) a press kept
 * 0.14, 0.04 and 0.14 of it and added 0.87, 0.95 and 0.89: every tree and
 * house past the junction left the road straight on and stood along the
 * street turned into, on the one frame.
 */
const SCENERY_ADDED_MOST = 0.25;

/**
 * How far the ground at a place from {@link SCENERY_NEAR_METRES} to
 * {@link SCENERY_FAR_METRES} may be drawn higher or lower across a change of
 * view and still count as unmoved, metres: **0.25** — #3094's own measure,
 * the verge's drop (`landform.ts` §`VERGE_DROP_METRES`), which the edge of a
 * street that stops being the road takes.
 */
const FAR_GROUND_MOVED_METRES = 0.25;

/**
 * The most of the ground from {@link SCENERY_NEAR_METRES} to
 * {@link SCENERY_FAR_METRES} that a change of view may move by more than
 * {@link FAR_GROUND_MOVED_METRES}, as a share of the places compared:
 * **0.2** — #3094. Measured on 2026-11-23 on the three presses: 0.47, 0.49
 * and 0.56 with each view's ground its own road's; 0.085, 0.106 and 0.068
 * with it the place's (`landform.ts` §`placeFields`), levelled beside every
 * street held (`street-levels.ts`). What is left is two meshes drawing one
 * surface: each samples it at its own vertices and is flat between them, and
 * past 200 m a triangle is 65 to 120 m across.
 */
const FAR_GROUND_MOVED_MOST = 0.2;

/**
 * The most the ground at any place from {@link SCENERY_NEAR_METRES} to
 * {@link SCENERY_FAR_METRES}, or an item standing there, may move on a change
 * of view, metres: **4** — #3094. Measured on 2026-11-23 on the three
 * presses: the ground 17, 27 and 29 m and the scenery 7.4, 14 and 18 m with
 * each view's ground its own road's; the ground 2.0, 2.6 and 1.5 m and the
 * scenery 0.5, 2.3 and 1.2 m with it the place's, all of it more than 200 m
 * from the rider, where the fog has taken half of what stands there.
 */
const FAR_GROUND_MOST_METRES = 4;

/** What changed in the scene round the rider between two frames drawn one after the other. */
interface SceneChange {
  /** How many scenery items stood within {@link SCENERY_NEAR_METRES} of the rider, and the share still there, in place. */
  readonly scenery: number;
  readonly sceneryKept: number;
  /**
   * How many stood from there to {@link SCENERY_FAR_METRES}, the share of
   * them still there in plan, and the share of what stands there after that
   * was not there before.
   */
  readonly far: number;
  readonly farKept: number;
  readonly farAdded: number;
  /**
   * Of the places the frame drew ground at within {@link SCENERY_NEAR_METRES}:
   * the share the next frame still draws ground at, and the share whose
   * ground the next frame draws more than {@link GROUND_MOVED_METRES} higher
   * or lower.
   */
  readonly groundKept: number;
  readonly groundMoved: number;
  /**
   * #3094, compared only where asked (`far`): of the places the frame drew
   * ground at from {@link SCENERY_NEAR_METRES} to {@link SCENERY_FAR_METRES},
   * the share whose ground the next frame draws more than
   * {@link FAR_GROUND_MOVED_METRES} higher or lower, and the most any of
   * them moved, metres.
   */
  readonly farGroundMoved: number;
  readonly farGroundMost: number;
  /**
   * #3094: the most an item from there to {@link SCENERY_FAR_METRES} that
   * is still there in plan was stood higher or lower, metres.
   */
  readonly farHeightMost: number;
}

/**
 * What changed from `before` to `after`. The scenery is compared where the
 * frames carry it. The ground is compared at every vertex `before` drew
 * within {@link SCENERY_NEAR_METRES} of the rider: the top of the ground
 * each frame's own mesh draws at that place (`landform.ts`
 * §`standingOnGround`, the highest triangle there, which is the one seen).
 * Two frames' meshes share no vertex, since each is built round its own
 * rider, and at a corner one mesh lies over itself. `ground` is how far to
 * compare it: not at all, `near` the rider, or `far` as well, out to
 * {@link SCENERY_FAR_METRES} (#3094); it walks both meshes for every vertex.
 */
function sceneChange(
  before: GridFrame,
  after: GridFrame,
  ground: 'none' | 'near' | 'far',
): SceneChange {
  const rider = before.frame.markers.find((marker) => marker.kind === 'rider');
  if (rider === undefined) throw new Error('no rider drawn');
  const from = (x: number, z: number): number => Math.hypot(x - rider.x, z - rider.z);
  const near = (x: number, z: number): boolean => from(x, z) <= SCENERY_NEAR_METRES;
  const far = (x: number, z: number): boolean =>
    from(x, z) > SCENERY_NEAR_METRES && from(x, z) <= SCENERY_FAR_METRES;
  const inPlan = (item: ScatterItem, other: ScatterItem): boolean =>
    other.kind === item.kind &&
    Math.abs(other.x - item.x) < 0.01 &&
    Math.abs(other.z - item.z) < 0.01;
  const scenery = before.frame.scatter.filter((item) => near(item.x, item.z));
  const kept = scenery.filter((item) =>
    after.frame.scatter.some((other) => inPlan(item, other) && Math.abs(other.y - item.y) < 0.01),
  ).length;
  // Past the junction an item is held to its place in plan, and how far it
  // was stood up or down there is read beside it (#3094).
  const farBefore = before.frame.scatter.filter((item) => far(item.x, item.z));
  const farAfter = after.frame.scatter.filter((item) => far(item.x, item.z));
  let farKept = 0;
  let farHeightMost = 0;
  for (const item of farBefore) {
    const other = after.frame.scatter.find((each) => inPlan(item, each));
    if (other === undefined) continue;
    farKept += 1;
    farHeightMost = Math.max(farHeightMost, Math.abs(other.y - item.y));
  }
  const farAdded = farAfter.filter(
    (item) => !before.frame.scatter.some((other) => inPlan(item, other)),
  ).length;
  let vertices = 0;
  let groundKept = 0;
  let groundMoved = 0;
  let farVertices = 0;
  let farGroundMoved = 0;
  let farGroundMost = 0;
  if (ground !== 'none') {
    const last = before.frame.terrain.mesh.vertices;
    const drawn: { x: number; y: number; z: number; far: boolean }[] = [];
    for (let at = 0; at + 2 < last.length; at += 3) {
      const x = last[at] as number;
      const z = last[at + 2] as number;
      const y = last[at + 1] as number;
      if (near(x, z)) drawn.push({ x, y, z, far: false });
      else if (ground === 'far' && far(x, z)) drawn.push({ x, y, z, far: true });
    }
    const place = (point: { x: number; z: number }): string =>
      `${String(point.x)},${String(point.z)}`;
    const tops = (mesh: SceneFrame['terrain']['mesh']): Map<string, number> =>
      new Map(standingOnGround(drawn, mesh).map((point) => [place(point), point.y]));
    const was = tops(before.frame.terrain.mesh);
    const now = tops(after.frame.terrain.mesh);
    const farPlaces = new Set(drawn.filter((point) => point.far).map(place));
    for (const [at, y] of was) {
      const next = now.get(at);
      if (farPlaces.has(at)) {
        if (next === undefined) continue;
        farVertices += 1;
        const moved = Math.abs(next - y);
        farGroundMost = Math.max(farGroundMost, moved);
        if (moved > FAR_GROUND_MOVED_METRES) farGroundMoved += 1;
        continue;
      }
      vertices += 1;
      if (next === undefined) continue;
      groundKept += 1;
      if (Math.abs(next - y) > GROUND_MOVED_METRES) groundMoved += 1;
    }
  }
  return {
    scenery: scenery.length,
    sceneryKept: scenery.length === 0 ? 1 : kept / scenery.length,
    far: farBefore.length,
    farKept: farBefore.length === 0 ? 1 : farKept / farBefore.length,
    farAdded: farAfter.length === 0 ? 0 : farAdded / farAfter.length,
    groundKept: vertices === 0 ? 1 : groundKept / vertices,
    groundMoved: vertices === 0 ? 0 : groundMoved / vertices,
    farGroundMoved: farVertices === 0 ? 0 : farGroundMoved / farVertices,
    farGroundMost,
    farHeightMost,
  };
}

/** The least distance from `(x, z)` to a polyline of `x, z` pairs, or to one of `x, z, x, z` segments. */
function toSegments(
  x: number,
  z: number,
  points: ArrayLike<number>,
  stride: 2 | 4,
  least = Number.POSITIVE_INFINITY,
): number {
  const step = stride === 2 ? 2 : 4;
  for (let at = 0; at + 3 < points.length; at += step) {
    const ax = points[at] as number;
    const az = points[at + 1] as number;
    const bx = points[at + 2] as number;
    const bz = points[at + 3] as number;
    const span = (bx - ax) ** 2 + (bz - az) ** 2;
    const t =
      span > 0 ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / span)) : 0;
    least = Math.min(least, Math.hypot(x - ax - t * (bx - ax), z - az - t * (bz - az)));
  }
  return least;
}

/**
 * The ways out of `turn`'s junction that `frame` does not draw: each as `way@metres`,
 * for every point {@link DRAWN_OUT_METRES} along a way the ride did not come
 * in by that neither the road nor any side road runs within
 * {@link DRAWN_WITHIN_METRES} of.
 */
function undrawnWaysOut(turn: GridTurn, frame: GridFrame): string[] {
  const origin = corridorOrigin(frame.input.profile);
  const [column, row] = turn.at;
  const metresPerPixel =
    (distanceBetween(fixturePosition(column, row), fixturePosition(column + 1000, row)) as number) /
    1000;
  const centre = frame.frame.corridor.centre.flatMap((point) => [point.x, point.z]);
  const missing: string[] = [];
  for (const way of WAYS_OUT) {
    if (way[0] === turn.from[0] && way[1] === turn.from[1]) continue;
    for (const metres of DRAWN_OUT_METRES) {
      const out = metres / metresPerPixel;
      const { x, z } = localGroundPosition(
        origin,
        fixturePosition(column + way[0] * out, row + way[1] * out),
      );
      let least = toSegments(x, z, centre, 2);
      for (const road of frame.frame.sideRoads) least = toSegments(x, z, road.segments, 4, least);
      if (!(least <= DRAWN_WITHIN_METRES)) missing.push(`${way.join(',')}@${String(metres)}`);
    }
  }
  return missing;
}

/**
 * Holds every pair of `frames` drawn one after the other at {@link GRID_FPS}
 * to the scene kept, and counts them on `ride`: near the rider on every pair,
 * and past the junction at each change of view.
 */
function expectSceneKept(ride: GridRide, frames: readonly GridFrame[]): void {
  for (let index = 1; index < frames.length; index += 1) {
    const before = frames[index - 1] as GridFrame;
    const after = frames[index] as GridFrame;
    if (!before.fine || !after.fine) continue;
    // The quality governor reads the frame times, and the long frames
    // between the watched stretches read as a slow device: where it moved
    // the rung, the rung's scenery budget changed what is placed, not the
    // road.
    if (
      before.input.scatterItems !== after.input.scatterItems ||
      before.input.structureItems !== after.input.structureItems
    ) {
      continue;
    }
    ride.pairs += 1;
    const viewChanged = before.input.profile !== after.input.profile;
    if (viewChanged) ride.viewChanges += 1;
    // The ground at every change of view, out to the far places then, and
    // near the rider on every tenth pair between.
    const change = sceneChange(
      before,
      after,
      viewChanged ? 'far' : ride.pairs % 10 === 0 ? 'near' : 'none',
    );
    const facts = `at ${String(after.input.state.ride.distance)} m: ${JSON.stringify(change)}`;
    if (change.scenery >= SCENERY_COUNTED) {
      expect(change.sceneryKept, facts).toBeGreaterThanOrEqual(SCENERY_KEPT_LEAST);
    }
    expect(change.groundKept, facts).toBeGreaterThanOrEqual(GROUND_KEPT_LEAST);
    expect(change.groundMoved, facts).toBeLessThanOrEqual(GROUND_MOVED_MOST);
    // #3051: and a change of view replaces nothing that stands past the
    // junction either: what stood along the way the route left still stands
    // there, and what stands along the way it took stood there before.
    if (viewChanged) {
      expect(change.far, facts).toBeGreaterThanOrEqual(SCENERY_COUNTED);
      expect(change.farKept, facts).toBeGreaterThanOrEqual(SCENERY_KEPT_LEAST);
      expect(change.farAdded, facts).toBeLessThanOrEqual(SCENERY_ADDED_MOST);
      // #3094: and the ground there stays where it was, and so what stands on it.
      expect(change.farGroundMoved, facts).toBeLessThanOrEqual(FAR_GROUND_MOVED_MOST);
      expect(change.farGroundMost, facts).toBeLessThanOrEqual(FAR_GROUND_MOST_METRES);
      expect(change.farHeightMost, facts).toBeLessThanOrEqual(FAR_GROUND_MOST_METRES);
    }
  }
  // Every frame of the ride was handed the ways out the route does not take.
  expect(frames.every(({ input }) => (input.waysOut?.length ?? 0) >= 2)).toBe(true);
}

/**
 * The press at `turn`, the first stretch of its junction: rides on to the
 * press, makes it, rides 5 m on, and holds the scene kept through it and every
 * way out drawn before it and after.
 */
async function expectThePress(ride: GridRide, turn: number): Promise<void> {
  const at = ride.distances[turn] as number;
  const { key } = GRID_TURNS[turn] as GridTurn;
  // A new junction: its pairs are read from the last frame of the one before.
  ride.frames = ride.frames.slice(-1);
  ride.pairs = 0;
  ride.viewChanges = 0;
  await rideTheGridOn(ride, pressAtMetres(at));
  // Inside the prompt, short of the lock, as a rider's press would be.
  expect(odometer()).toBeLessThan(at - 100);
  ride.pressed = ride.frames.length;
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true }));
    await Promise.resolve();
  });
  await rideTheGridOn(ride, pressAtMetres(at) + 5);
  ride.ridden += 1;
  expectSceneKept(ride, ride.frames);
  // The press changed the view on a pair the measure read.
  expect(ride.viewChanges).toBeGreaterThanOrEqual(1);
  // Every way out drawn before the rider reaches it, before the press and after.
  for (const [when, frame] of [
    ['before the press', ride.frames[ride.pressed - 1] as GridFrame],
    ['after the press', ride.frames[ride.pressed] as GridFrame],
  ] as const) {
    expect(undrawnWaysOut(GRID_TURNS[turn] as GridTurn, frame), `${key} ${when}`).toStrictEqual([]);
  }
}

/**
 * A stretch of a junction that holds the scene kept and nothing else: rides on
 * to `to`, and holds every pair from the last frame the stretch before drew —
 * #4442, the ride to {@link NEARING_METRES} short and to
 * {@link INTO_THE_CORNER_METRES} past.
 */
async function expectSceneKeptTo(ride: GridRide, to: number): Promise<void> {
  const from = ride.frames.length;
  await rideTheGridOn(ride, to);
  ride.ridden += 1;
  expectSceneKept(ride, ride.frames.slice(from - 1));
}

/**
 * Up to `turn`'s junction, the third stretch: rides on to 10 m short of it,
 * and holds the scene kept and every way out drawn there.
 */
async function expectUpToTheCorner(ride: GridRide, turn: number): Promise<void> {
  const at = ride.distances[turn] as number;
  const from = ride.frames.length;
  await rideTheGridOn(ride, at - 10);
  ride.ridden += 1;
  // From the last frame the stretch before drew, so the pair between is read.
  expectSceneKept(ride, ride.frames.slice(from - 1));
  const short = ride.frames.filter(({ input }) => (input.state.ride.distance as number) <= at - 10);
  const { key } = GRID_TURNS[turn] as GridTurn;
  expect(
    undrawnWaysOut(GRID_TURNS[turn] as GridTurn, short[short.length - 1] as GridFrame),
    `${key} 10 m short of it`,
  ).toStrictEqual([]);
}

/**
 * Round `turn`'s corner, the last stretch: rides on to
 * {@link WATCH_TO_METRES} past the junction, and holds every frame from
 * {@link WATCH_FROM_METRES} before it to the corner's bounds, and the scene
 * kept.
 */
async function expectRoundTheGridCorner(ride: GridRide, turn: number): Promise<void> {
  const at = ride.distances[turn] as number;
  const from = ride.frames.length;
  await rideTheGridOn(ride, at + (WATCH_TO_METRES - JUNCTION_METRES));
  ride.ridden += 1;
  // Round the corner with no jump: every frame of the turn at the frame
  // rate, so the measures read one frame's change.
  const round = ride.frames
    .slice(ride.pressed)
    .filter(
      ({ input }) =>
        (input.state.ride.distance as number) >= at - (JUNCTION_METRES - WATCH_FROM_METRES),
    );
  expect(round.every(({ fine }) => fine)).toBe(true);
  const side = (GRID_TURNS[turn] as GridTurn).key === 'ArrowLeft' ? 'left' : 'right';
  expectRoundTheCorner(turned(watchedOn(round), GRID_FPS), side, CAMERA_MAXIMUM_YAW_RATE, GRID_FPS);
  expectSceneKept(ride, ride.frames.slice(from - 1));
  // The junction's three stretches read this many pairs between them.
  expect(ride.pairs).toBeGreaterThan(150);
}

describe('the owner’s ruling of 2026-11-23: three turns through the real session — #3051', () => {
  // One ride from the start through the three turns, pressing each one's key
  // 110 m short of it (#3161: @see GridRide). Each turn is five cases, in
  // order: the press, with the scene kept through it and every way out drawn
  // before and after it; nearing the junction, the scene kept; up to 10 m
  // short of it, the scene kept and every way out drawn; into the corner, the
  // scene kept; and round the corner with no jump, the scene kept.
  let ride: GridRide | undefined;
  beforeAll(async () => {
    freshRide();
    ride = await startTheGridRide();
    // #4701: and rides it to where the first press's fine frames start, which
    // the first case read none of and paid for.
    await rideTheGridOn(ride, pressAtMetres(ride.distances[0] as number) - 15);
  });
  afterAll(endRide);

  /**
   * #4442: the stretch the running case is riding. A timeout ends a case in
   * the middle of its stretch, and the stretch rides on: the next case found
   * the ride short of its own stretch and failed at once, and so did every
   * case after it, which hid which stretch was slow. So the teardown waits for
   * the stretch in flight, and the next case rides on from where it ended.
   */
  let inFlight: Promise<unknown> = Promise.resolve();
  /** Rides one case's stretch, so that the teardown can wait for it (#4442). */
  const stretch = (work: () => Promise<void>): Promise<void> => {
    const running = work();
    inFlight = running.catch(() => undefined);
    return running;
  };
  afterEach(async () => {
    await inFlight;
  });

  for (const [turn, name] of [
    [0, 'turn 1, left off Main street'],
    [1, 'turn 2, right'],
    [2, 'turn 3, right again'],
  ] as const) {
    const at = (): number => ride?.distances[turn] as number;

    it(`${name}: pressed 110 m short, the scene kept through the press, every way out drawn`, () =>
      stretch(() => expectThePress(stretchOf(ride, turn, 0), turn)));

    it(`${name}: nearing the junction, the scene kept`, () =>
      stretch(() => expectSceneKeptTo(stretchOf(ride, turn, 1), at() - NEARING_METRES)));

    it(`${name}: up to the junction, the scene kept, every way out drawn 10 m short`, () =>
      stretch(() => expectUpToTheCorner(stretchOf(ride, turn, 2), turn)));

    it(`${name}: into the corner, the scene kept`, () =>
      stretch(() => expectSceneKeptTo(stretchOf(ride, turn, 3), at() + INTO_THE_CORNER_METRES)));

    it(`${name}: round the corner with no jump, the scene kept`, () =>
      stretch(() => expectRoundTheGridCorner(stretchOf(ride, turn, 4), turn)));
  }
});

// --- #3095: a village and its billboards past the junction, on the real game screen ---

/** `ways-out.test.ts`' lowland grid: the same columns, and rows on to 2 150 m. */
const LOWLAND_ROWS = [0, 230, 400, 650, 820, 1_090, 1_280, 1_510, 1_700, 1_960, 2_150];

/** Low, level ground: villages stand on it. */
const LOWLAND: SyntheticGround = () => 120;

/** How far either side of the junction the corner the route takes is drawn, metres. */
const VILLAGE_CORNER_METRES = 20;

/** A place on the frame's ground, as a frame's pieces hold it. */
type Plan = { readonly x: number; readonly z: number };

/** Every vertex of a frame's village pavements. */
function villagePavements(frame: SceneFrame): Plan[] {
  return frame.streets.flatMap((street) => {
    const out: Plan[] = [];
    for (let at = 0; at + 2 < street.pavement.positions.length; at += 3) {
      out.push({
        x: street.pavement.positions[at] as number,
        z: street.pavement.positions[at + 2] as number,
      });
    }
    return out;
  });
}

/** Every point of a frame's village crossroads' arms. */
function villageCrossroads(frame: SceneFrame): Plan[] {
  return frame.sideRoads
    .filter((road) => road.junction.source === 'village')
    .flatMap((road) => {
      const out: Plan[] = [];
      for (let at = 0; at + 1 < road.segments.length; at += 2) {
        out.push({ x: road.segments[at] as number, z: road.segments[at + 1] as number });
      }
      return out;
    });
}

/**
 * The frames the lowland ride takes most of the way to its junction on,
 * milliseconds apart: **5000** — #3161, and #4701 (3000 until then). Each frame
 * builds every village along every way out in view, and on 1 s frames the ride
 * to the seventh junction ran past a test's 5 s under coverage on CI, and on
 * 3 s ones near it. The simulation steps at its own
 * rate whatever the frame's (`simulation.ts` §`MAXIMUM_STEPS_PER_ADVANCE` is
 * 10 s), so the ride reaches the press where and when it did: only fewer
 * frames are drawn on the way.
 */
const LOWLAND_APPROACH_FRAME_MS = 5000;

/**
 * Rides the real game screen over the lowland grid to 110 m short of the
 * junction at `column` along Main street, turns left there, and returns the
 * last frame before the press and the first of the view it gave, with the
 * junction's place in the first's frame.
 */
async function rideTheLowlandTo(column: number, realistic = false, east = 0, back = 110) {
  const junctionAt = (COLUMNS[column] as number) - (COLUMNS[0] as number);
  if (realistic) localStorage.setItem(REALISTIC_WORLD_STORAGE_KEY, 'on');
  const columns = COLUMNS.map((each) => each + east);
  mounted = await mount(
    <GameView
      port={{ ...port(), openWorld: sessions(LOWLAND, LOWLAND_ROWS, columns) }}
      renderer={() => Promise.resolve(capturingRenderer(realistic))}
      now={() => nowMs}
      frameNow={realistic ? () => wallMs : undefined}
    />,
  );
  for (let tries = 0; tries < 50 && rideButton()?.textContent !== 'Ride Open world'; tries++) {
    await settle();
  }
  await act(async () => {
    rideButton()?.click();
    await Promise.resolve();
  });
  await settle();
  const pressAt = junctionAt - back;
  // #3161: the long way there on frames five times as long, which draw a
  // fifth as many of its village-lined frames, then the last 45 m on 1 s
  // frames. #4701: and the last 15 m on quarter-second frames to 3 m short,
  // where the fine frames start: only the press and the frames either side of
  // it are read, and the fine frames from 15 m were half of the case's time.
  frameMs = LOWLAND_APPROACH_FRAME_MS;
  for (let frame = 0; frame < 400 && odometer() < pressAt - 60; frame += 1) await pump();
  frameMs = 1000;
  for (let frame = 0; frame < 400 && odometer() < pressAt - 15; frame += 1) await pump();
  frameMs = 250;
  for (let frame = 0; frame < 400 && odometer() < pressAt - 3; frame += 1) await pump();
  frameMs = 1000 / 30;
  for (let frame = 0; frame < 400 && odometer() < pressAt; frame += 1) await pump();
  // Inside the prompt, short of the lock, as a rider's press would be.
  expect(odometer()).toBeLessThan(junctionAt - 100);
  const pressed = drawn.length;
  await act(async () => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', code: 'ArrowLeft', bubbles: true }),
    );
    await Promise.resolve();
  });
  for (let frame = 0; frame < 3; frame += 1) await pump();
  const before = drawn[pressed - 1];
  const after = drawn.slice(pressed).find(({ input }) => input.profile !== before?.input.profile);
  if (before === undefined || after === undefined) throw new Error('the press changed no view');
  const common = corridorOrigin(before.input.profile);
  return {
    before,
    after,
    common,
    junction: localGroundPosition(common, placeAt(junctionAt + east, LOWLAND_ROWS[3] as number)),
  };
}

/**
 * What of `read` stands past the junction's corner and within reach of the
 * rider, before the press and after it, each in the frame the press was made
 * in, to 10 cm; and the share of each the other still has.
 */
function heldThroughThePress(
  ridden: Awaited<ReturnType<typeof rideTheLowlandTo>>,
  read: (frame: SceneFrame) => readonly Plan[],
): { readonly was: number; readonly kept: number; readonly added: number } {
  const rider = ridden.before.frame.markers.find((marker) => marker.kind === 'rider');
  if (rider === undefined) throw new Error('no rider drawn');
  const past = (frame: GridFrame | (typeof drawn)[number]): string[] =>
    read(frame.frame)
      .map((place) => reframed(corridorOrigin(frame.input.profile), ridden.common, place))
      .filter(
        (place) =>
          Math.hypot(place.x - ridden.junction.x, place.z - ridden.junction.z) >
            VILLAGE_CORNER_METRES &&
          Math.hypot(place.x - rider.x, place.z - rider.z) <= SCENERY_FAR_METRES + 100,
      )
      .map((place) => `${place.x.toFixed(1)},${place.z.toFixed(1)}`);
  const was = past(ridden.before);
  const now = past(ridden.after);
  const share = (of: readonly string[], within: readonly string[]): number =>
    of.length === 0 ? 1 : of.filter((each) => within.includes(each)).length / of.length;
  return { was: was.length, kept: share(was, now), added: 1 - share(now, was) };
}

/**
 * Of what `read` finds past the junction's corner and within reach of the
 * rider before the press, how many are still there on the first frame of the
 * view it gave — each within `within` metres of where it was, in plan, in the
 * frame the press was made in: people walk, and the other cyclists ride, for
 * the frame between. And how many the second frame has there that the first
 * had nowhere within `within`.
 */
function movingThroughThePress(
  ridden: Awaited<ReturnType<typeof rideTheLowlandTo>>,
  read: (frame: SceneFrame) => readonly Plan[],
  within: number,
  reach: number = SCENERY_FAR_METRES + 100,
): { readonly was: number; readonly moved: number; readonly added: number } {
  const rider = ridden.before.frame.markers.find((marker) => marker.kind === 'rider');
  if (rider === undefined) throw new Error('no rider drawn');
  const past = (frame: GridFrame | (typeof drawn)[number]): Plan[] =>
    read(frame.frame)
      .map((place) => reframed(corridorOrigin(frame.input.profile), ridden.common, place))
      .filter(
        (place) =>
          Math.hypot(place.x - ridden.junction.x, place.z - ridden.junction.z) >
            VILLAGE_CORNER_METRES && Math.hypot(place.x - rider.x, place.z - rider.z) <= reach,
      );
  const was = past(ridden.before);
  const now = past(ridden.after);
  const missing = (of: readonly Plan[], within_: readonly Plan[]): number =>
    of.filter(
      (place) =>
        !within_.some((other) => Math.hypot(other.x - place.x, other.z - place.z) <= within),
    ).length;
  return { was: was.length, moved: missing(was, now), added: missing(now, was) };
}

/**
 * How far a person walks, or one of the other cyclists rides, from the last
 * frame before the press to the first of the view it gave, at most, metres:
 * **1** — a frame of the 30 Hz ride is 3.3 cm walked and 27 cm ridden at 8 m/s.
 * A choice that took one off the road straight on put it on another street.
 */
const MOVED_IN_A_FRAME_METRES = 1;

/**
 * How far from the rider people are compared, metres: `people.ts`
 * §`PEOPLE_FAR_METRES`, less 20 m. Who is drawn is read from the camera,
 * which stands behind the rider and turns with the frame between.
 */
const PEOPLE_COMPARED_METRES = PEOPLE_FAR_METRES - 20;

/**
 * One press over the lowland grid, ridden in the hook of the describe that
 * calls this rather than in the case that reads it — #4701: riding there is
 * all but a few milliseconds of the case, which took 3.7 s of a test's 5 s
 * under coverage on CI.
 */
function lowlandRide(
  ...to: Parameters<typeof rideTheLowlandTo>
): () => Awaited<ReturnType<typeof rideTheLowlandTo>> {
  let ridden: Awaited<ReturnType<typeof rideTheLowlandTo>> | undefined;
  beforeAll(async () => {
    freshRide();
    ridden = await rideTheLowlandTo(...to);
  });
  afterAll(endRide);
  return () => {
    if (ridden === undefined) throw new Error('the hook did not ride to the press');
    return ridden;
  };
}

describe('#3095: a village and its billboards past the junction stay through the press, on the real game screen', () => {
  describe('past the fourth junction', () => {
    const ride = lowlandRide(4);

    it('lays the village’s pavements and its crossroads past it where they were', () => {
      const ridden = ride();
      for (const [what, read] of [
        ['pavements', villagePavements],
        ['crossroads', villageCrossroads],
      ] as const) {
        const held = heldThroughThePress(ridden, read);
        expect(held.was, what).toBeGreaterThan(10);
        expect({ what, kept: held.kept, added: held.added }).toStrictEqual({
          what,
          kept: 1,
          added: 0,
        });
      }
    });
  });

  describe('past the seventh junction', () => {
    const ride = lowlandRide(6);

    it('stands the billboards past it where they were', () => {
      const held = heldThroughThePress(ride(), (frame) => frame.billboards);
      expect(held.was).toBeGreaterThanOrEqual(1);
      expect({ kept: held.kept, added: held.added }).toStrictEqual({ kept: 1, added: 0 });
    });
  });
});

describe('#3095: the people and the other cyclists past the junction stay through the press, on the real game screen in the realistic world', () => {
  // Both are drawn only on the realistic world's top rung (`scene.ts`
  // §`SceneInput.people`), which this ride loads and keeps.
  describe('the people', () => {
    const ride = lowlandRide(5, true);

    it('walks the village’s people past the sixth junction where they walked', () => {
      const ridden = ride();
      expect(ridden.before.input.people).toBeGreaterThan(0);
      const held = movingThroughThePress(
        ridden,
        (frame) => [...(frame.people?.near ?? []), ...(frame.people?.far ?? [])],
        MOVED_IN_A_FRAME_METRES,
        PEOPLE_COMPARED_METRES,
      );
      expect({ moved: held.moved, added: held.added }).toStrictEqual({ moved: 0, added: 0 });
      expect(held.was).toBeGreaterThan(10);
    });
  });

  describe('the other cyclists', () => {
    // A grid moved 14 m east, whose encounters put cyclists past the junction at the press.
    const ride = lowlandRide(6, true, 14, 104);

    it('rides the other cyclists past the seventh junction where they rode', () => {
      const ridden = ride();
      expect(ridden.before.input.sceneryCyclists).toBe(true);
      const held = movingThroughThePress(
        ridden,
        (frame) => frame.cyclists ?? [],
        MOVED_IN_A_FRAME_METRES,
      );
      expect({ moved: held.moved, added: held.added }).toStrictEqual({ moved: 0, added: 0 });
      expect(held.was).toBeGreaterThanOrEqual(2);
    });
  });
});
