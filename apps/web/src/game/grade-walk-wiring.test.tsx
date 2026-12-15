// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * What a trainer's control point receives when a route's heights step — the
 * grade sent is walked and capped, 2026-12-15.
 *
 * A route's grade is a least-squares slope over 100 m (`route/profile.ts`), so
 * a real road changes the grade sent gradually. A step in a file's heights
 * does not: a plateau wider than the despike median turns each edge into a
 * grade that jumps by many percent from one 10 m sample to the next. Every
 * grade written to a trainer is therefore walked, at most
 * `MAX_SIMULATED_GRADE_CHANGE_PERCENT_PER_SECOND` from the last write, and held
 * to `MAX_SIMULATED_GRADE_PERCENT`; the first write of a ride walks from flat.
 *
 * This rides the real `GameView` over such a route and reads each grade off
 * the bytes a fake Fitness Machine Control Point was written, through the real
 * protocol client — the path a real trainer is driven by — so a write that
 * skipped the walk anywhere between the driver and the wire is red here. The
 * machine here answers at once; one that answers late, hangs or fails is
 * `gradient.test.ts` §"a slow or failing control point", which holds each
 * write to one step from the grade the machine last confirmed.
 * What the rider sees is the route's own grade: only the trainer write is
 * walked, which the last case holds.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  altitudeMetres,
  degreesLatitude,
  degreesLongitude,
  geographicPosition,
  gradeAt,
  MAX_SIMULATED_GRADE_CHANGE_PERCENT_PER_SECOND,
  MAX_SIMULATED_GRADE_PERCENT,
  routeProfile,
  watts,
  type RoutePoint,
} from '@onyourleft/domain';
import { createTrainerControl, type FitnessMachineChannel } from '@onyourleft/sensors/protocol';

import { GameView, type GamePort, type RidableRoute } from './GameView';
import type { GameRenderer, SceneFrame } from './port';
import { gameTrainerPortOver, type GameTrainerPort } from './trainer-port';
import { mount, queryAll, settle, type Mounted } from '../testing/mount';

/**
 * The ride distance `GameView` last offered the gradient session: the real
 * session, every call passed through.
 */
const offeredAt = vi.hoisted(() => ({ distance: 0 }));
vi.mock('./gradient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./gradient')>();
  return {
    ...actual,
    createGradientSession: (options: Parameters<typeof actual.createGradientSession>[0]) => {
      const session = actual.createGradientSession(options);
      return {
        ...session,
        sample: (...args: Parameters<typeof session.sample>) => {
          offeredAt.distance = args[1];
          session.sample(...args);
        },
      };
    },
  };
});

const METRES_PER_DEGREE_LATITUDE = 111_320;

/**
 * North for 2 km, flat but for a plateau 15 m up between 100 m and 250 m: a
 * square wave in the heights, whose edges each turn into a grade that leaps by
 * several percent from one 10 m sample to the next.
 */
function squareWave(): RidableRoute {
  const points: RoutePoint[] = [];
  for (let north = 0; north <= 2_000; north += 10) {
    points.push({
      position: geographicPosition(
        degreesLatitude(51.5 + north / METRES_PER_DEGREE_LATITUDE),
        degreesLongitude(-0.12),
      ),
      elevation: altitudeMetres(north >= 100 && north < 250 ? 115 : 100),
    });
  }
  return {
    id: 'route-square-wave',
    name: 'Test square wave',
    profile: routeProfile(points, { loop: false }),
    attempts: 0,
  };
}

function pedallingPort(route: RidableRoute): GamePort {
  return {
    listRoutes: () => Promise.resolve([route]),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(300), live: true, paired: true },
      cadence: { value: 88, live: true, paired: true },
      heartRate: { value: 142, live: true, paired: true },
    }),
  };
}

function capturingRenderer(frames: SceneFrame[]): GameRenderer {
  return {
    loadRealisticWorld: () => Promise.reject(new Error('no realistic world was chosen')),
    create: () => ({
      hasContext: true,
      prepare: () => Promise.resolve(),
      render: (frame: SceneFrame) => {
        frames.push(frame);
      },
      setQuality: () => undefined,
      setRiderKit: () => undefined,
      setSeason: () => undefined,
      resize: () => undefined,
      destroy: () => undefined,
    }),
  };
}

/** One Set Indoor Bike Simulation Parameters the machine received. */
interface Received {
  /** Percent, decoded from the bytes: `sint16` at 0.01 %, after the wind speed. */
  readonly grade: number;
  /** The test's clock, in seconds, when the bytes were written. */
  readonly at: number;
  /** The rider's distance on the frame it was offered. */
  readonly distance: number;
}

/**
 * The real protocol client over a channel that grants every request and
 * records each simulation write's bytes, as `main.tsx` hands the game one.
 */
async function fakeMachine(received: Received[], clock: () => number): Promise<GameTrainerPort> {
  const listeners: ((value: DataView) => void)[] = [];
  const channel: FitnessMachineChannel = {
    enableControlPointIndications: () => Promise.resolve(),
    onControlPointIndication: (listener) => {
      listeners.push(listener);
      return () => undefined;
    },
    onStatus: () => () => undefined,
    writeControlPoint: (value) => {
      const op = value[0] as number;
      if (op === 0x11) {
        const bytes = new DataView(value.buffer, value.byteOffset, value.byteLength);
        received.push({
          grade: bytes.getInt16(3, true) / 100,
          at: clock(),
          distance: offeredAt.distance,
        });
      }
      queueMicrotask(() => {
        for (const listener of listeners) {
          listener(new DataView(Uint8Array.of(0x80, op, 0x01).buffer));
        }
      });
      return Promise.resolve();
    },
  };
  const client = createTrainerControl(channel, {
    powerRange: { minimum: watts(0), maximum: watts(2_000), increment: watts(1) },
  });
  await client.requestControl();
  return gameTrainerPortOver({
    getSnapshot: () => ({
      trainer: { paired: true, controllable: true, canSimulate: true, hasControl: true },
      workout: undefined,
    }),
    simulationControl: () => client,
    requestTrainerControl: async () => Promise.resolve(),
    noteGameRideEnded: () => undefined,
    subscribe: () => () => undefined,
  });
}

let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;

beforeEach(() => {
  offeredAt.distance = 0;
  pending = [];
  nowMs = 1_000_000;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  vi.unstubAllGlobals();
});

/** Half a second a frame: two samples to each of the driver's one-second writes. */
const FRAME_MS = 500;

/** What the HUD's Gradient field reads, as a number. */
function shownGrade(): number {
  const rows = queryAll(mounted?.container ?? document, '.oyl-hud__field');
  const row = rows.find((each) => each.querySelector('dt')?.textContent === 'Gradient');
  return Number.parseFloat(row?.querySelector('dd')?.textContent ?? '');
}

/**
 * Ride the square wave to `until` metres and return what the machine received,
 * telling `onFrame` after each frame.
 */
async function rideTo(
  until: number,
  onFrame: (received: readonly Received[]) => void = () => undefined,
): Promise<{
  readonly received: Received[];
  readonly route: RidableRoute;
}> {
  const route = squareWave();
  const received: Received[] = [];
  const frames: SceneFrame[] = [];
  const trainer = await fakeMachine(received, () => nowMs / 1000);
  mounted = await mount(
    <GameView
      port={pedallingPort(route)}
      trainer={trainer}
      renderer={() => Promise.resolve(capturingRenderer(frames))}
      now={() => nowMs}
    />,
  );
  await settle();
  const ride = queryAll<HTMLButtonElement>(mounted.container, 'button').find((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );
  await act(async () => {
    ride?.click();
    await Promise.resolve();
  });
  await settle();
  for (let frame = 0; frame < 4_000; frame += 1) {
    const next = pending.shift();
    if (next === undefined) break;
    nowMs += FRAME_MS;
    await act(async () => {
      next(nowMs);
      for (let tick = 0; tick < 6; tick += 1) await Promise.resolve();
    });
    onFrame(received);
    if (offeredAt.distance > until) break;
  }
  await settle();
  return { received, route };
}

describe('a step in a route’s heights reaches the trainer walked and capped — 2026-12-15', () => {
  it('moves the grade the machine receives at most one step a second, and never past the ceiling', async () => {
    const { received, route } = await rideTo(400);

    // Non-vacuity: the ROAD leaps, by more than three steps between two
    // neighbouring 10 m samples, and the ride crossed both edges.
    let leap = 0;
    for (let distance = 0; distance < 350; distance += 10) {
      leap = Math.max(
        leap,
        Math.abs(gradeAt(route.profile, distance + 10) - gradeAt(route.profile, distance)),
      );
    }
    expect(leap).toBeGreaterThan(3 * MAX_SIMULATED_GRADE_CHANGE_PERCENT_PER_SECOND);
    expect(received.some((write) => write.distance > 300)).toBe(true);
    expect(received.length).toBeGreaterThan(10);

    // The first write walks from flat.
    expect(Math.abs(received[0]?.grade ?? Number.NaN)).toBeLessThanOrEqual(
      MAX_SIMULATED_GRADE_CHANGE_PERCENT_PER_SECOND + 0.01,
    );
    let steepest = 0;
    for (let index = 0; index < received.length; index += 1) {
      const write = received[index] as Received;
      const where = `${write.grade.toFixed(2)} % at ${write.distance.toFixed(0)} m`;
      expect(Math.abs(write.grade), where).toBeLessThanOrEqual(MAX_SIMULATED_GRADE_PERCENT);
      steepest = Math.max(steepest, Math.abs(write.grade));
      if (index === 0) continue;
      const before = received[index - 1] as Received;
      // At most one step per write interval the clock allowed, and at most
      // one step however long the trainer held the grade before it.
      const allowed =
        MAX_SIMULATED_GRADE_CHANGE_PERCENT_PER_SECOND * Math.min(1, write.at - before.at);
      expect(Math.abs(write.grade - before.grade), where).toBeLessThanOrEqual(allowed + 0.01);
    }
    // It did climb toward the plateau's edge: a walk, not a cap at one step.
    expect(steepest).toBeGreaterThan(3 * MAX_SIMULATED_GRADE_CHANGE_PERCENT_PER_SECOND);
  });

  it('shows the rider the route’s own grade, unwalked, while the trainer is walked', async () => {
    // Each frame: the grade on the HUD, and the last the machine received.
    const seen: { readonly shown: number; readonly sent: number; readonly distance: number }[] = [];
    const { route } = await rideTo(200, (received) => {
      seen.push({
        shown: shownGrade(),
        sent: received[received.length - 1]?.grade ?? 0,
        distance: offeredAt.distance,
      });
    });
    // On the plateau's rising edge the HUD shows the road's grade while the
    // trainer is still being walked up to it.
    const onEdge = seen.find(
      (frame) => frame.shown - frame.sent > 2 * MAX_SIMULATED_GRADE_CHANGE_PERCENT_PER_SECOND,
    );
    expect(onEdge, 'a frame showing the edge').toBeDefined();
    const frame = onEdge as (typeof seen)[number];
    // The road's own grade where the rider is, to the HUD's one decimal and a
    // frame's riding.
    expect(Math.abs(frame.shown - gradeAt(route.profile, frame.distance))).toBeLessThan(1);
    // And the leap is a real one, not a rounding.
    expect(frame.shown).toBeGreaterThan(3 * MAX_SIMULATED_GRADE_CHANGE_PERCENT_PER_SECOND);
  });
});
