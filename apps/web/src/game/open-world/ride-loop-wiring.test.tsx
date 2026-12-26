// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * #2982 through the real game screen: an open-world ride ridden **past its
 * first view**, on hilly synthetic streets, with a trainer that takes the
 * road's grade, and the path it is drawn along eased across each new view
 * (#2989). Everything is read back from what a consumer was handed —
 * the profile and distances `sceneFrame` was given each frame, and the grades
 * the trainer was asked for — never from the road itself.
 *
 * The session is a double that hands over a rolling route on
 * `@onyourleft/domain/rolling-testing`'s grid, because the map archive's
 * fixture is flat until #2899 reads heights, and a flat road would write one
 * grade for the whole ride. The game, the simulation, the road follower, the
 * gradient session and the trainer port are the product's.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  RollingRoute,
  altitudeMetres,
  buildGhostTrack,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  routeProfile,
  distanceBetween,
  gradeAt,
  GRADE_BEFORE_ANY_WRITE_PERCENT,
  limitGradeChange,
  SIMULATION_SETPOINT_INTERVAL_SECONDS,
  metres,
  positionAt,
  watts,
  type GeographicPosition,
  type GhostTrack,
  type RollingEdge,
  type RoutePoint,
} from '@onyourleft/domain';
import { gridGraph, roughGround } from '@onyourleft/domain/rolling-testing';
import type { SimulationParameters } from '@onyourleft/sensors/protocol';

import { mount, queryAll, settle, type Mounted } from '../../testing/mount';
import { drawnLine } from '../drawn-line';
import { GameView, type GamePort, type RidableRoute } from '../GameView';
import type { GameRenderer } from '../port';
import type { SceneInput } from '../scene';
import { DELIVERY_CHOICE_TEXT, LAP_RACE_CHOICE_TEXT, OPEN_WORLD_ALONE_TEXT } from '../StageChooser';
import { writeRealisticWorldChoice } from '../world-preference';
import { ANNOUNCEMENTS_STORAGE_KEY, DEFAULT_ANNOUNCEMENTS } from '../hud/announce-preference';
import { NO_READING } from '../hud/fields';
import { slopeAhead, slopeSentence, slopesOf } from '../hud/climb-ahead';
import { gameTrainerPortOver, type GameTrainerPort, type GradientTrainer } from '../trainer-port';
import { fixtureStart, START_COLUMN, START_ROW } from './fixture-testing';
import { HEIGHTS_UNAVAILABLE_NOTICE } from './heights-text';
import { OPEN_WORLD_ROUTE_ID, type OpenWorldSessions } from './ride';
import { OpenWorldRoad } from './road';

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

/**
 * Eight seconds a frame: the ride is long, and the simulation's fixed step is
 * not the frame. #3096: at two, the first case ran at a test's 5 s on CI.
 * #1688: at four, it timed out in the nightly coverage run, where its 116
 * frames took 2.7 s; at eight it is 60 frames and 1.5 s. Eight is under the
 * 10 s the simulation takes in one frame (`MAXIMUM_STEPS_PER_ADVANCE`). The
 * step the rider may move in a frame is bounded by the frame's length, and at
 * 200 m is still well short of the distance between two views' origins: a
 * distance read on the wrong view moved the rider 730 m in a frame.
 */
const FRAME_MS = 8_000;

let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;

beforeEach(() => {
  inputs.length = 0;
  pending = [];
  nowMs = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function pump(frameMs = FRAME_MS): Promise<void> {
  const next = pending.shift();
  if (next === undefined) return;
  nowMs += frameMs;
  await act(async () => {
    next(nowMs);
    await Promise.resolve();
  });
}

function capturingRenderer(): GameRenderer {
  return {
    loadRealisticWorld: () => Promise.reject(new Error('no realistic world was chosen')),
    create: () => ({
      hasContext: true,
      prepare: () => Promise.resolve(),
      render: () => undefined,
      setQuality: () => undefined,
      setRiderKit: () => undefined,
      setSeason: () => undefined,
      resize: () => undefined,
      destroy: () => undefined,
    }),
  };
}

/** A grid of hilly streets, spaced unevenly, ridden east from its corner along row 3. */
function hillyRoute(): RollingRoute {
  const { graph, edges } = gridGraph(
    [0, 180, 410, 600, 870, 1_050, 1_330, 1_520, 1_790, 2_000, 2_260, 2_450],
    [0, 230, 400, 650, 820, 1_090, 1_280, 1_510],
    roughGround,
    3,
  );
  return new RollingRoute(graph, edges.find((edge) => edge.id === 'h0,3') as RollingEdge);
}

/**
 * The game port's open-world sessions: one start, ready at once on {@link hillyRoute}.
 * `attempts` is the card's: one with an attempt offers the rider's own ghost.
 */
function sessions(
  attempts = 0,
  road: () => OpenWorldRoad = () => new OpenWorldRoad(hillyRoute()),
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
          profile: road().view.profile,
          attempts,
        },
        road,
      }),
      stop: () => undefined,
    }),
  };
}

/** A trainer that takes the road, and keeps every grade it was asked for with the frame it came on. */
function trainer(
  written: { readonly grade: number; readonly frame: number }[],
  courseLines: unknown[] = [],
): GameTrainerPort {
  const facts = { paired: true, controllable: true, canSimulate: true, hasControl: true };
  const control: GradientTrainer = {
    setSimulationParameters: (parameters: SimulationParameters) => {
      written.push({ grade: parameters.grade, frame: inputs.length });
      return Promise.resolve();
    },
    letGo: () => Promise.resolve({ kind: 'stopped' as const }),
  };
  const port = gameTrainerPortOver({
    getSnapshot: () => ({ trainer: facts, workout: undefined }),
    simulationControl: () => control,
    requestTrainerControl: () => Promise.resolve(),
    noteGameRideEnded: () => undefined,
    subscribe: () => () => undefined,
  });
  // A recording under the ride, as the Ride screen's is: every course-line
  // event the game hands it is kept here.
  return {
    ...port,
    courseLine: (event) => {
      courseLines.push(event);
      return [];
    },
  };
}

function port(attempts = 0, road?: () => OpenWorldRoad): GamePort {
  return {
    listRoutes: () => Promise.resolve([]),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(300), live: true, paired: true },
      cadence: { value: 90, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
    openWorld: sessions(attempts, road),
  };
}

function rideButton(): HTMLButtonElement | undefined {
  return queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button').find((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );
}

/** Where the scene put the rider's odometer, as a place. */
function placeOf(input: SceneInput): GeographicPosition {
  return positionAt(input.profile, input.state.ride.distance);
}

describe('an open-world ride past its first view — #2982', () => {
  it('rides on through new views of the road with a moving origin, the rider never jumping, and the trainer on the road’s grade', async () => {
    const written: { grade: number; frame: number }[] = [];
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
    const firstView = () => inputs[0]?.profile;
    for (let frames = 0; frames < 400; frames += 1) {
      const last = inputs[inputs.length - 1];
      // Past the first view's 2 km, and past a second advance of the road.
      if (last !== undefined && last.profile !== firstView() && views() >= 3 && moved() > 1_500)
        break;
      await pump();
    }

    function views(): number {
      return new Set(inputs.map((input) => input.profile)).size;
    }
    function moved(): number {
      const last = inputs[inputs.length - 1];
      const first = firstView();
      if (last === undefined || first === undefined) return 0;
      // How far the view's distance zero is from the first view's: the origin.
      return distanceBetween(
        last.profile.positions[0] as GeographicPosition,
        first.positions[0] as GeographicPosition,
      );
    }

    expect(views()).toBeGreaterThanOrEqual(3);
    expect(moved()).toBeGreaterThan(1_500);
    // Frame to frame, the rider moved by the distance ridden, at most 90 km/h
    // down these hills — never by the kilometres between two views' origins,
    // which is what a distance read on the wrong view would be.
    let travelled = 0;
    for (let index = 1; index < inputs.length; index += 1) {
      const before = inputs[index - 1] as SceneInput;
      const after = inputs[index] as SceneInput;
      const step = distanceBetween(placeOf(before), placeOf(after));
      expect(step, `frame ${index}`).toBeLessThan(25 * (FRAME_MS / 1000));
      travelled += step;
    }
    expect(travelled).toBeGreaterThan(2_500);
    // The drawn rider is on the same view, within a step of the odometer.
    for (const input of inputs) {
      expect(
        distanceBetween(
          placeOf(input),
          positionAt(input.profile, metres(input.riderDistance ?? 0)),
        ),
      ).toBeLessThan(15);
    }
    // #4944: and it was told how far the ride had gone where each view starts,
    // so the distance the wheels turn by runs on across every new view.
    const ridden = inputs.map((input) => (input.profileStartsAt ?? 0) + (input.riderDistance ?? 0));
    for (let index = 1; index < ridden.length; index += 1) {
      const step = (ridden[index] ?? Number.NaN) - (ridden[index - 1] ?? Number.NaN);
      expect(step, `ridden on frame ${index}`).toBeGreaterThanOrEqual(0);
      expect(step, `ridden on frame ${index}`).toBeLessThan(25 * (FRAME_MS / 1000));
    }
    expect(inputs[inputs.length - 1]?.profileStartsAt).toBeGreaterThan(1_500);
    // #2989: the scene was handed the road's drawn path on every frame, on
    // that frame's own view; and on each new view's first frame a path eased
    // in from the one drawn before, not the new view's own line, so the
    // change moves neither the drawn rider nor the camera.
    for (const input of inputs) {
      expect(input.drawnPath?.profile).toBe(input.profile);
    }
    let changes = 0;
    for (let index = 1; index < inputs.length; index += 1) {
      const input = inputs[index] as SceneInput;
      if (input.profile === (inputs[index - 1] as SceneInput).profile) continue;
      changes += 1;
      expect(input.drawnPath, `frame ${index}`).not.toBe(drawnLine(input.profile));
    }
    expect(changes).toBeGreaterThanOrEqual(2);
    // The simulation's grade is the view's at the rider: the hill the physics
    // rode is the hill drawn.
    for (const input of inputs) {
      expect(
        Math.abs(
          (input.state.grade as number) -
            (gradeAt(input.profile, input.state.ride.distance) as number),
        ),
      ).toBeLessThan(1e-6);
    }
    // The HUD reads the same view at the same distance: part of the way along
    // it, never the end of it, which is where the ride distance on a view a
    // kilometre and more behind would put it. Read off the marker, which is
    // drawn at that place: the words state no share of a view (#3056).
    const marker = queryAll(mounted.container, '[data-testid="oyl-hud-position"]')[0];
    const along = Number(marker?.getAttribute('data-position'));
    expect(along).toBeGreaterThan(0.1);
    expect(along).toBeLessThan(0.9);
    expect(
      queryAll(mounted.container, '.oyl-hud__profile-svg')[0]?.getAttribute('aria-label'),
    ).toBe('Road profile, open road');
    // And each grade the trainer was asked for is the road's at the rider on
    // the view drawn that frame or the one before: the same road, read at the
    // same distance, past the first view as before it.
    const pastFirst = written.filter((write) => inputs[write.frame - 1]?.profile !== firstView());
    expect(pastFirst.length).toBeGreaterThan(5);
    // Since 2026-12-15 walked from the last write by the domain's
    // `limitGradeChange`, a whole step a write, and the first from flat.
    for (const [index, write] of written.entries()) {
      const near = [inputs[write.frame - 1], inputs[write.frame]].filter(
        (input): input is SceneInput => input !== undefined,
      );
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
      expect(off, `the write on frame ${write.frame}`).toBeLessThan(1e-6);
    }
  });
});

describe('an open-world ride hands the recording the streets ridden — #3059', () => {
  it('tells the recording under the ride where the rider is on every frame, where the scene drew them', async () => {
    // What the recording was told, with how many frames the scene had drawn by then.
    const told: { readonly position: GeographicPosition; readonly frame: number }[] = [];
    const base = trainer([]);
    const recording = gameTrainerPortOver({
      getSnapshot: () => ({
        trainer: { paired: true, controllable: true, canSimulate: true, hasControl: true },
        workout: undefined,
      }),
      simulationControl: () => undefined,
      requestTrainerControl: () => Promise.resolve(),
      noteGameRideEnded: () => undefined,
      subscribe: () => () => undefined,
      notePosition: (position) => {
        told.push({ position, frame: inputs.length });
      },
    });
    mounted = await mount(
      <GameView
        port={port()}
        trainer={{
          ...base,
          rodeAt: (position) => {
            recording.rodeAt?.(position);
          },
        }}
        renderer={() => Promise.resolve(capturingRenderer())}
        now={() => nowMs}
      />,
    );
    await untilTheCard();
    await clickThrough(rideButton());
    // Four seconds a frame, as before #1688: it counts frames, not metres, so
    // longer frames would ride it twice as far, through more views, for nothing.
    for (let frames = 0; frames < 60; frames += 1) await pump(4_000);

    expect(told.length).toBeGreaterThan(40);
    // Each is where the scene drew the rider on the frame it was told on: the
    // street ridden, not the start, nor a point ahead on the view.
    let compared = 0;
    for (const { position, frame } of told) {
      const drawn = inputs[frame];
      if (drawn === undefined) continue;
      compared += 1;
      expect(distanceBetween(position, placeOf(drawn)), `frame ${frame}`).toBeLessThan(0.5);
    }
    expect(compared).toBeGreaterThan(40);
    const first = told[0]?.position as GeographicPosition;
    const last = told.at(-1)?.position as GeographicPosition;
    expect(distanceBetween(first, last)).toBeGreaterThan(500);
  });
});

/** A previous attempt, ahead of the rider: drawn as a ghost wherever one is loaded. */
const OWN_GHOST: GhostTrack = buildGhostTrack({
  elapsedSeconds: [0, 60],
  distanceMetres: [0, 1_200],
});

const toggle = (text: string): HTMLInputElement | undefined =>
  queryAll<HTMLInputElement>(mounted?.container ?? document, 'input[type="checkbox"]').find(
    (input) => (input.closest('label')?.textContent ?? '').includes(text),
  );

async function clickThrough(element: HTMLElement | undefined): Promise<void> {
  expect(element).toBeDefined();
  await act(async () => {
    element?.click();
    await Promise.resolve();
  });
  await settle();
}

async function untilTheCard(): Promise<void> {
  for (let tries = 0; tries < 50 && rideButton()?.textContent !== 'Ride Open world'; tries++) {
    await settle();
  }
  expect(rideButton()?.textContent).toBe('Ride Open world');
}

/** A saved route beside the open-world card: one with an attempt, so its ghost is offered. */
const SAVED = {
  id: 'saved-road',
  name: 'Saved road',
  profile: hillyRoute().view(),
  attempts: 1,
};

/** The radio of the route card whose label names `name`. */
function cardRadio(name: string): HTMLInputElement | undefined {
  return (
    queryAll<HTMLElement>(mounted?.container ?? document, '.oyl-chooser__card')
      .find((card) => (card.querySelector('label')?.textContent ?? '').includes(name))
      ?.querySelector<HTMLInputElement>('input[type="radio"]') ?? undefined
  );
}

/** The id the Ride button is described by while the pacer's box refuses (`StageChooser` §`PACER_PROBLEM_ID`). */
const PACER_PROBLEM = 'oyl-game-pacer-problem';

/** A saved route that closes on itself, 400 m round: a lap race is offered on it (#1907). */
function squareLoop(): RidableRoute {
  const corners = [
    [0, 0],
    [100, 0],
    [100, 100],
    [0, 100],
  ] as const;
  const points: RoutePoint[] = [];
  for (let side = 0; side < 4; side += 1) {
    const [fromNorth, fromEast] = corners[side] as readonly [number, number];
    const [toNorth, toEast] = corners[(side + 1) % 4] as readonly [number, number];
    for (let step = 0; step < 10; step += 1) {
      const north = fromNorth + ((toNorth - fromNorth) * step) / 10;
      const east = fromEast + ((toEast - fromEast) * step) / 10;
      points.push({
        position: geographicPosition(
          degreesLatitude(51.5 + north / 111_320),
          degreesLongitude(-0.12 + east / 69_000),
        ),
        elevation: altitudeMetres(30),
      });
    }
  }
  points.push(points[0] as RoutePoint);
  return {
    id: 'saved-loop',
    name: 'Saved loop',
    profile: routeProfile(points, { loop: true }),
    attempts: 0,
  };
}

/** #2990: the open-world card offers no ghost, pacer, round, race or preview, and says why. */
function expectRiddenAloneOffered(): void {
  const text = mounted?.container.textContent ?? '';
  expect(text).toContain(OPEN_WORLD_ALONE_TEXT);
  for (const label of ['pacer', 'Race your own', 'Race another rider', 'Deliver', 'lap race']) {
    expect(toggle(label), label).toBeUndefined();
  }
  const buttons = queryAll<HTMLButtonElement>(mounted?.container ?? document, 'button');
  expect(buttons.filter((button) => /preview/i.test(button.textContent ?? ''))).toEqual([]);
}

/** The HUD field under `label`, as a rider reads it. */
function fieldSaying(label: string): string {
  const row = queryAll(mounted?.container ?? document, '.oyl-hud__field').find(
    (element) => element.querySelector('.oyl-hud__label')?.textContent === label,
  );
  return row?.querySelector('.oyl-hud__value')?.textContent ?? '';
}

const spoken = (): string =>
  mounted?.container.querySelector('[data-oyl-announcer="hud"]')?.textContent ?? '';

describe('an open-world ride is ridden alone — #2982', () => {
  it('rides past its first view with a pacer, a ghost and a Delivery round asked for, and has none of them, no course line, no "to go" and the new view’s climbs', async () => {
    localStorage.setItem(
      ANNOUNCEMENTS_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_ANNOUNCEMENTS, enabled: true, distanceEvery: 0.5 }),
    );
    const loadGhost = vi.fn(() => Promise.resolve<GhostTrack | undefined>(OWN_GHOST));
    const courseLines: unknown[] = [];
    mounted = await mount(
      <GameView
        port={{ ...port(1), loadGhost, listRoutes: () => Promise.resolve([SAVED]) }}
        trainer={trainer([], courseLines)}
        renderer={() => Promise.resolve(capturingRenderer())}
        now={() => nowMs}
        delivery
      />,
    );
    await untilTheCard();
    // #2990: the card offers none of them, says why, and offers no preview.
    expectRiddenAloneOffered();
    // Everything the picker offers a saved route that a solo ride would ride,
    // switched on there and carried to the open-world card.
    await clickThrough(cardRadio(SAVED.name));
    await clickThrough(toggle('pacer'));
    const intensity = queryAll<HTMLInputElement>(mounted.container, 'input[type="number"]')[0];
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    await act(async () => {
      setter?.set?.call(intensity, '3');
      intensity?.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });
    await clickThrough(toggle('Race your own'));
    await clickThrough(cardRadio('Open world'));
    expect(rideButton()?.textContent).toBe('Ride Open world');
    expectRiddenAloneOffered();
    await clickThrough(rideButton());

    const firstView = () => inputs[0]?.profile;
    const heard: string[] = [];
    let slopesPastFirst = 0;
    for (let frames = 0; frames < 400; frames += 1) {
      // Past a second advance of the road, with new views' slopes said.
      if (new Set(inputs.map((input) => input.profile)).size >= 3 && slopesPastFirst >= 3) break;
      const before = spoken();
      await pump();
      const said = spoken();
      const at = inputs[inputs.length - 1];
      if (said === before || said === '' || at === undefined) continue;
      heard.push(said);
      if (/^(Climb|Descent) /.test(said)) {
        // The climb said is the one ahead on the view drawn this frame, from
        // that view's own slopes: a climb read off the first view's would be
        // one the rider is not approaching.
        const ahead = slopeAhead(
          slopesOf(at.profile),
          at.profile,
          at.state.ride.distance,
          DEFAULT_ANNOUNCEMENTS.climbLeadMetres as number,
        );
        expect(ahead, `"${said}"`).toBeDefined();
        if (ahead !== undefined) expect(said).toBe(slopeSentence(ahead, 'metric'));
        if (at.profile !== firstView()) slopesPastFirst += 1;
      }
    }

    // Ridden on past the first view: a pacer the road moved under would have
    // stopped the loop at the first new one.
    expect(new Set(inputs.map((input) => input.profile)).size).toBeGreaterThanOrEqual(3);
    // And the climbs and descents of each new view are said on it, as the
    // first view's were: slopes kept from the first view go quiet there.
    expect(slopesPastFirst).toBeGreaterThanOrEqual(3);
    // No pacer, no ghost of the rider's own: nothing drawn beside the rider.
    expect(inputs.every((input) => input.botDistance === undefined)).toBe(true);
    expect(inputs.every((input) => input.ghost === undefined)).toBe(true);
    expect(loadGhost).not.toHaveBeenCalled();
    // No course: the recording under the ride is handed no line, no lap and no progress.
    expect(courseLines).toEqual([]);
    // No distance to go, which a view's end is not, and no Delivery round.
    expect(heard.filter((sentence) => sentence.includes('to go'))).toEqual([]);
    expect(heard.filter((sentence) => /deliver|house|round/i.test(sentence))).toEqual([]);
    // #2990: and the HUD shows none either: a dash where the distance to go
    // would be (the totals strip's is `totals-strip.test.ts`').
    expect(fieldSaying('To go')).toBe(`${NO_READING} km`);
  });

  it('offers a lap race, a Delivery round and a refusing pacer on a saved loop, and on the open-world card none of them, its Ride refused by nothing — #2990', async () => {
    // The realistic world, which a Delivery round is offered with (#1818).
    writeRealisticWorldChoice(localStorage, true);
    const loop = squareLoop();
    mounted = await mount(
      <GameView
        port={{ ...port(), listRoutes: () => Promise.resolve([loop]) }}
        trainer={trainer([])}
        renderer={() => Promise.resolve(capturingRenderer())}
        now={() => nowMs}
        delivery
      />,
    );
    await untilTheCard();
    await clickThrough(cardRadio(loop.name));
    expect(rideButton()?.textContent).toBe(`Ride ${loop.name}`);
    // On the saved loop, each control the open-world card must not offer is offered.
    expect(toggle(LAP_RACE_CHOICE_TEXT.label), 'the lap race on the loop').toBeDefined();
    expect(toggle(DELIVERY_CHOICE_TEXT.label), 'the Delivery round on the loop').toBeDefined();
    // A pacer with no pace refuses the loop's ride, and says why.
    await clickThrough(toggle('pacer'));
    const intensity = queryAll<HTMLInputElement>(mounted.container, 'input[type="number"]')[0];
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    await act(async () => {
      setter?.set?.call(intensity, '');
      intensity?.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });
    expect(rideButton()?.getAttribute('aria-disabled')).toBe('true');
    expect(rideButton()?.getAttribute('aria-describedby') ?? '').toContain(PACER_PROBLEM);

    await clickThrough(cardRadio('Open world'));
    expect(rideButton()?.textContent).toBe('Ride Open world');
    expect(toggle(LAP_RACE_CHOICE_TEXT.label), 'the lap race on the open world').toBeUndefined();
    // Nor the lap race's line saying why a route that is no loop has none: the
    // card's own sentence says why nothing is offered.
    expect(
      queryAll(mounted.container, '.oyl-game__lap-race'),
      'any lap-race control on the open world',
    ).toEqual([]);
    expect(mounted.container.textContent ?? '').not.toContain(LAP_RACE_CHOICE_TEXT.notALoop);
    expect(mounted.container.textContent ?? '').toContain(OPEN_WORLD_ALONE_TEXT);
    expect(
      toggle(DELIVERY_CHOICE_TEXT.label),
      'the Delivery round on the open world',
    ).toBeUndefined();
    // The pacer box the rider left empty cannot refuse a ride that has no pacer.
    expect(rideButton()?.getAttribute('aria-disabled')).not.toBe('true');
    expect(rideButton()?.getAttribute('aria-describedby') ?? '').not.toContain(PACER_PROBLEM);
  });

  it('races no other rider’s ghost: the press asks for none and rides alone', async () => {
    const loadRiderGhost = vi.fn(() =>
      Promise.resolve({ kind: 'ghost' as const, rider: 'Bea', track: OWN_GHOST }),
    );
    mounted = await mount(
      <GameView
        port={{
          ...port(),
          riderGhostOffered: () => true,
          loadRiderGhost,
          listRoutes: () => Promise.resolve([SAVED]),
        }}
        renderer={() => Promise.resolve(capturingRenderer())}
        now={() => nowMs}
      />,
    );
    await untilTheCard();
    expect(toggle('Race another rider')).toBeUndefined();
    // Asked for on a saved route, and carried to the open-world card.
    await clickThrough(cardRadio(SAVED.name));
    await clickThrough(toggle('Race another rider'));
    await clickThrough(cardRadio('Open world'));
    expect(toggle('Race another rider')).toBeUndefined();
    await clickThrough(rideButton());
    for (let frames = 0; frames < 20; frames += 1) await pump();

    expect(loadRiderGhost).not.toHaveBeenCalled();
    expect(inputs.length).toBeGreaterThan(10);
    expect(inputs.every((input) => input.ghost === undefined)).toBe(true);
  });

  it('is no ride in a room: a room’s road is the room’s', async () => {
    mounted = await mount(
      <GameView
        port={port()}
        roomId="room-1"
        renderer={() => Promise.resolve(capturingRenderer())}
        now={() => nowMs}
      />,
    );
    await untilTheCard();
    await clickThrough(rideButton());
    for (let frames = 0; frames < 20; frames += 1) await pump();

    expect(inputs).toEqual([]);
    expect(rideButton()?.textContent).toBe('Ride Open world');
  });
});

describe('an open-world ride marks the recording under it — #3088, the owner’s ruling of 2026-11-25', () => {
  /** A trainer port over a source that counts each mark the game hands its recording. */
  function marking(marks: { count: number }): GameTrainerPort {
    const facts = { paired: true, controllable: true, canSimulate: true, hasControl: true };
    return gameTrainerPortOver({
      getSnapshot: () => ({ trainer: facts, workout: undefined }),
      simulationControl: () => ({
        setSimulationParameters: () => Promise.resolve(),
        letGo: () => Promise.resolve({ kind: 'stopped' as const }),
      }),
      requestTrainerControl: () => Promise.resolve(),
      noteGameRideEnded: () => undefined,
      noteOpenWorld: () => {
        marks.count += 1;
      },
      subscribe: () => () => undefined,
    });
  }

  it('on every frame ridden, through the product’s own trainer port', async () => {
    const marks = { count: 0 };
    mounted = await mount(
      <GameView
        port={port()}
        trainer={marking(marks)}
        renderer={() => Promise.resolve(capturingRenderer())}
        now={() => nowMs}
      />,
    );
    await untilTheCard();
    expect(marks.count).toBe(0);
    await clickThrough(rideButton());
    for (let frames = 0; frames < 20; frames += 1) await pump();

    expect(inputs.length).toBeGreaterThan(10);
    expect(marks.count).toBeGreaterThanOrEqual(inputs.length);
  });

  it('and never on a saved route’s ride', async () => {
    const marks = { count: 0 };
    const loop = squareLoop();
    mounted = await mount(
      <GameView
        port={{ ...port(), listRoutes: () => Promise.resolve([loop]) }}
        trainer={marking(marks)}
        renderer={() => Promise.resolve(capturingRenderer())}
        now={() => nowMs}
      />,
    );
    await untilTheCard();
    await clickThrough(cardRadio(loop.name));
    expect(rideButton()?.textContent).toBe(`Ride ${loop.name}`);
    await clickThrough(rideButton());
    for (let frames = 0; frames < 20; frames += 1) await pump();

    expect(inputs.length).toBeGreaterThan(10);
    expect(marks.count).toBe(0);
  });
});

describe('an open-world road with real heights — #2899', () => {
  /** How far east of the grid's corner a place is, in metres. */
  const eastOf = (place: GeographicPosition): number =>
    (place.longitude + 105) * 111_194.9 * Math.cos((40 * Math.PI) / 180);

  /**
   * The grid, its heights read from a source that knows a steady 6 % climb for
   * the first 600 m east and nothing past it: a height tile that is not held.
   * It ends 1,050 m east (#3167): out to 2,450 m and back, the ride home took
   * 105 of the case's 137 frames, and the case ran 5.0 s in the nightly's
   * coverage half on CI. The ride to flat is the same 32 frames on either
   * grid, and the ride home is 38.
   */
  function roadIntoTheUnknown(): OpenWorldRoad {
    const { graph, edges } = gridGraph(
      [0, 180, 410, 600, 870, 1_050],
      [0, 230, 400, 650, 820, 1_090, 1_280, 1_510],
      roughGround,
      3,
    );
    return new OpenWorldRoad(
      new RollingRoute(graph, edges.find((edge) => edge.id === 'h0,3') as RollingEdge, {
        heights: (place) => (eastOf(place) < 600 ? 1_600 + eastOf(place) * 0.06 : undefined),
      }),
      { realHeights: true },
    );
  }

  it('eases the trainer to flat a step at a time where the heights run out, says so, and credits the terrain', async () => {
    const written: { grade: number; frame: number }[] = [];
    mounted = await mount(
      <GameView
        port={port(0, roadIntoTheUnknown)}
        trainer={trainer(written)}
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
    const text = (): string => mounted?.container.textContent ?? '';
    // ADR 0087 D-8: the corner credits the terrain for the whole ride.
    await pump();
    expect(text()).toContain('Terrain © Mapterhorn');
    // On the climb the heights are known, and nothing is said.
    expect(text()).not.toContain(HEIGHTS_UNAVAILABLE_NOTICE.text);

    // Ride until the trainer has been eased all the way to flat.
    for (let frames = 0; frames < 400; frames += 1) {
      await pump();
      // Flat to within the driver's 0.1 % deadband, which writes nothing smaller.
      const last = written.at(-1)?.grade ?? Number.NaN;
      if (Math.abs(last) < 0.1 && text().includes(HEIGHTS_UNAVAILABLE_NOTICE.text)) break;
    }
    expect(text()).toContain(HEIGHTS_UNAVAILABLE_NOTICE.text);
    const grades = written.map((write) => write.grade);
    // It climbed the 6 %, and ended on 0 %.
    expect(Math.max(...grades)).toBeGreaterThan(5.5);
    expect(Math.abs(grades.at(-1) ?? Number.NaN)).toBeLessThan(0.1);
    // ADR 0087 D-6.4: the start of the ride is walked too. The road's grade
    // under the start is some 3 %, and the first write is one step from 0 %.
    expect(Math.abs(grades[0] ?? Number.NaN)).toBeLessThanOrEqual(1.0001);
    // The grid ends 1,050 m east, where the route turns round: riding back
    // onto ground whose heights are known, the notice goes.
    for (
      let frames = 0;
      frames < 400 && text().includes(HEIGHTS_UNAVAILABLE_NOTICE.text);
      frames += 1
    ) {
      await pump();
    }
    expect(text()).not.toContain(HEIGHTS_UNAVAILABLE_NOTICE.text);
    // ADR 0087 D-7: from the climb to flat by the bounded path — a write a
    // second, a percent a write — never the road's own drop in one write,
    // which is 6 % here.
    for (let index = 1; index < grades.length; index += 1) {
      expect(
        Math.abs((grades[index] as number) - (grades[index - 1] as number)),
        `write ${String(index)}`,
      ).toBeLessThanOrEqual(1.0001);
    }
  });

  it('says nothing of heights, and credits no terrain, on a road with none', async () => {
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
    for (let frames = 0; frames < 10; frames += 1) await pump();
    const text = mounted.container.textContent ?? '';
    expect(text).not.toContain('Mapterhorn');
    expect(text).not.toContain(HEIGHTS_UNAVAILABLE_NOTICE.text);
  });
});
