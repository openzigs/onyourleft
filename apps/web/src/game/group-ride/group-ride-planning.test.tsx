// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **The chooser never solves the group's plan on its own thread, solves each
 * plan once, and says when one is being made** — #3614, the owner's ruling of
 * 2026-12-01.
 *
 * Every case drives the real `GameView` through the real picker, with a
 * worker standing where the platform's is that answers when the case says
 * (`plan-worker-testing.ts`), so the time a plan is being made is a state the
 * case can stand in. Solves are counted at `@onyourleft/domain`
 * §`solveGroupPlan` itself, whoever asks: the page's are all of them less the
 * worker's.
 */

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { watts } from '@onyourleft/domain';
import type { GroupRideFact } from '@onyourleft/store';

import { chooseOption, mount, queryAll, settle, typeInto, type Mounted } from '../../testing/mount';
import { speedFrom } from '../../units/format';
import { GameView, type GamePort, type RidableRoute } from '../GameView';
import { ANNOUNCEMENTS_STORAGE_KEY } from '../hud/announce-preference';
import type { GameRenderer } from '../port';
import { longRollingRoute, northRoute } from '../route-fixtures-testing';
import { NO_GAME_TRAINER, type GameTrainerPort } from '../trainer-port';

import {
  GROUP_RIDE_PLANNING_TEXT,
  GROUP_RIDE_STORAGE_KEY,
  GROUP_WALKTHROUGH_FALLBACK_SPEED,
  GROUP_WALKTHROUGH_OFFER_TEXT,
} from './choice';
import { HeldPlanWorker } from './plan-worker-testing';

/** How many times the plan was solved, on the page's thread or a held worker's. */
const solves = vi.hoisted(() => ({ count: 0 }));

vi.mock('@onyourleft/domain', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@onyourleft/domain')>();
  return {
    ...actual,
    solveGroupPlan: (...args: Parameters<typeof actual.solveGroupPlan>) => {
      solves.count += 1;
      return actual.solveGroupPlan(...args);
    },
  };
});

/** Solves on the page's own thread: all of them, less the held workers'. */
const onPage = (): number => solves.count - HeldPlanWorker.solved;

const KMH_30 = speedFrom(30, 'metric');
const KMH_31 = speedFrom(31, 'metric');

/** Two level kilometres of the rider's own, new for each case, so no case reads another's plans. */
const level = (): RidableRoute => ({
  id: 'route-level',
  name: 'Level',
  profile: northRoute(2_000, () => 0),
  attempts: 0,
});

const renderer: GameRenderer = {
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

const FRAME_MS = 250;
let pending: FrameRequestCallback[] = [];
let nowMs = 0;
let mounted: Mounted | undefined;
/** Every group fact the game handed the recording: a ride with a group in it hands one a frame. */
let facts: GroupRideFact[];

function ridePort(): GameTrainerPort {
  return {
    readTrainer: () => NO_GAME_TRAINER,
    askForControlOnRide: () => Promise.resolve(),
    workoutRescue: () => undefined,
    recordingMayStop: () => false,
    gameRideEnded: () => undefined,
    groupRideStepped: (fact) => {
      facts.push(fact);
    },
    rideMovingSeconds: () => undefined,
    rideElapsedSeconds: () => 0,
    watchRide: () => () => undefined,
  };
}

beforeEach(() => {
  solves.count = 0;
  HeldPlanWorker.reset();
  pending = [];
  nowMs = 1_000_000;
  facts = [];
  vi.stubGlobal('Worker', HeldPlanWorker);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    pending.push(callback);
    return pending.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  localStorage.setItem(
    ANNOUNCEMENTS_STORAGE_KEY,
    JSON.stringify({
      enabled: false,
      powerEverySeconds: 'never',
      distanceEvery: 'never',
      intervalLeadSeconds: 'never',
      climbLeadMetres: 'never',
    }),
  );
});

afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
  localStorage.clear();
  globalThis.location.hash = '';
  vi.unstubAllGlobals();
});

const root = (): ParentNode => mounted?.container ?? document;

async function clickThrough(element: HTMLElement | undefined): Promise<void> {
  expect(element).toBeDefined();
  await act(async () => {
    element?.click();
    await Promise.resolve();
  });
  await settle();
}

const toggle = (text: string): HTMLInputElement | undefined =>
  queryAll<HTMLInputElement>(root(), 'input[type="checkbox"]').find((input) =>
    (input.closest('label')?.textContent ?? '').includes(text),
  );

const groupSwitch = (): HTMLInputElement | undefined => toggle('Ride with a group');

const labelled = <T extends HTMLElement>(text: string): T | undefined => {
  const label = queryAll<HTMLLabelElement>(root(), 'label').find((each) =>
    (each.textContent ?? '').startsWith(text),
  );
  return label?.htmlFor === undefined || label.htmlFor === ''
    ? undefined
    : ((document.getElementById(label.htmlFor) as T | null) ?? undefined);
};

const speedBox = (): HTMLInputElement => labelled('Group average speed') as HTMLInputElement;

const rideButton = (): HTMLButtonElement | undefined =>
  queryAll<HTMLButtonElement>(root(), 'button').find((button) =>
    (button.textContent ?? '').startsWith('Ride '),
  );

const walkthroughButton = (): HTMLButtonElement | undefined =>
  queryAll<HTMLButtonElement>(root(), 'button').find(
    (button) => button.textContent === GROUP_WALKTHROUGH_OFFER_TEXT.show,
  );

/** The live region that says a plan is being made, where the group's setup is shown. */
const planningLine = (): HTMLElement | undefined =>
  queryAll(root(), '[role="status"]').find((each) => each.id === 'oyl-game-group-planning');

/** What `aria-describedby` on `element` reads out. */
const description = (element: Element | undefined): string =>
  (element?.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .filter((id) => id !== '')
    .map((id) => document.getElementById(id)?.textContent ?? `(nothing has the id ${id})`)
    .join(' ');

/** Every speed the workers were asked to solve for, oldest first, stopped workers' included. */
const askedSpeeds = (): number[] =>
  HeldPlanWorker.made.flatMap((worker) => worker.asked.map((request) => request.targetSpeed));

/** The worker's oldest waiting answer lands, and the screen renders it. */
async function answer(worker: HeldPlanWorker | undefined = HeldPlanWorker.live()): Promise<void> {
  expect(worker?.waiting).toBe(true);
  await act(async () => {
    worker?.answer();
    await Promise.resolve();
  });
  await settle();
}

/** Every answer the screen waits for lands, one at a time. */
async function answerAll(): Promise<void> {
  while (HeldPlanWorker.live()?.waiting === true) await answer();
}

async function open(route: RidableRoute, kept?: { readonly on: boolean }): Promise<void> {
  if (kept !== undefined) {
    localStorage.setItem(
      GROUP_RIDE_STORAGE_KEY,
      JSON.stringify({ on: kept.on, targetSpeed: KMH_30, bots: 5 }),
    );
  }
  const port: GamePort = {
    listRoutes: () => Promise.resolve([route]),
    loadGhost: () => Promise.resolve(undefined),
    readSensors: () => ({
      rider: { power: watts(120), live: true, paired: true },
      cadence: { value: 90, live: true, paired: true },
      heartRate: { value: 140, live: true, paired: true },
    }),
  };
  mounted = await mount(
    <GameView
      port={port}
      renderer={() => Promise.resolve(renderer)}
      trainer={ridePort()}
      now={() => nowMs}
    />,
  );
  await settle();
}

/** Run `count` quarter-second frames of the ride in progress. */
async function frames(count: number): Promise<void> {
  for (let frame = 0; frame < count; frame += 1) {
    const due = pending;
    if (due.length === 0) break;
    pending = [];
    nowMs += FRAME_MS;
    await act(async () => {
      for (const next of due) next(nowMs);
      await Promise.resolve();
    });
  }
}

describe('the group’s plan on the chooser — #3614', () => {
  it('asks nothing while the switch is off', async () => {
    await open(level());
    expect(groupSwitch()?.checked).toBe(false);
    expect(HeldPlanWorker.made).toHaveLength(0);
    expect(solves.count).toBe(0);
    expect(planningLine()).toBeUndefined();
  });

  it('switched on, has the plan made in the worker, says so in a live region, and holds Ride busy until it lands', async () => {
    await open(level());
    await clickThrough(groupSwitch());

    // Asked of the worker, and nothing solved on the page's thread.
    expect(askedSpeeds()).toStrictEqual([KMH_30]);
    expect(solves.count).toBe(0);

    // The rider is told, in a polite live region, and Ride says it is busy and why.
    expect(planningLine()?.textContent).toBe(GROUP_RIDE_PLANNING_TEXT);
    expect(rideButton()?.getAttribute('aria-busy')).toBe('true');
    expect(rideButton()?.getAttribute('aria-disabled')).toBe('true');
    expect(description(rideButton())).toBe(GROUP_RIDE_PLANNING_TEXT);
    // Reachable all the same: unavailable, never removed from the tab order.
    expect(rideButton()?.disabled).toBe(false);

    // A press while the plan is being made is ignored, and so is a second.
    await clickThrough(rideButton());
    await clickThrough(rideButton());
    await frames(4);
    expect(rideButton()).toBeDefined();
    expect(facts).toHaveLength(0);
    expect(solves.count).toBe(0);

    await answerAll();
    // The live region is still there, with nothing in it; Ride is as it was.
    expect(planningLine()?.textContent).toBe('');
    expect(rideButton()?.getAttribute('aria-busy')).toBeNull();
    expect(rideButton()?.getAttribute('aria-disabled')).toBeNull();
    expect(rideButton()?.getAttribute('aria-describedby')).toBeNull();
    expect(onPage()).toBe(0);
  });

  it('solves once for the switch, the walkthrough’s offer and the press of Ride, and rides with the group', async () => {
    await open(level());
    await clickThrough(groupSwitch());
    await answerAll();
    // One plan for the group asked for, and one for the walkthrough's own, slower group.
    expect(askedSpeeds()).toStrictEqual([KMH_30, GROUP_WALKTHROUGH_FALLBACK_SPEED]);
    expect(walkthroughButton()).toBeDefined();
    expect(solves.count).toBe(2);

    await clickThrough(rideButton());
    await frames(4);
    // The ride has its group, and the press solved nothing: not here, not in the worker.
    expect(rideButton()).toBeUndefined();
    expect(facts.length).toBeGreaterThan(0);
    expect(facts.at(-1)?.targetSpeed).toBe(KMH_30);
    expect(solves.count).toBe(2);
    expect(onPage()).toBe(0);
  });

  it('rides the walkthrough from its offer without solving its plan again', async () => {
    await open(level());
    await clickThrough(groupSwitch());
    await answerAll();
    await clickThrough(walkthroughButton());
    await frames(4);
    expect(rideButton()).toBeUndefined();
    expect(facts.at(-1)?.targetSpeed).toBe(GROUP_WALKTHROUGH_FALLBACK_SPEED);
    expect(solves.count).toBe(2);
    expect(onPage()).toBe(0);
  });

  it('asks nothing for a change of the size, the kind, the coaching or the fade: the plan reads none of them', async () => {
    await open(level());
    await clickThrough(groupSwitch());
    await answerAll();
    await chooseOption(labelled('Riders in the group') as HTMLSelectElement, '7');
    await settle();
    await chooseOption(labelled('Kind of group ride') as HTMLSelectElement, 'drop');
    await settle();
    await clickThrough(toggle('Fade the coaching'));
    await chooseOption(labelled('Coaching') as HTMLSelectElement, 'quiet');
    await settle();
    expect(planningLine()?.textContent).toBe('');
    expect(rideButton()?.getAttribute('aria-busy')).toBeNull();
    expect(askedSpeeds()).toHaveLength(2);
    expect(solves.count).toBe(2);
  });

  it('solves again, once, for a changed speed, and not for a speed it has already solved', async () => {
    await open(level());
    await clickThrough(groupSwitch());
    await answerAll();
    await typeInto(speedBox(), '31');
    await settle();
    expect(planningLine()?.textContent).toBe(GROUP_RIDE_PLANNING_TEXT);
    expect(rideButton()?.getAttribute('aria-busy')).toBe('true');
    await answerAll();
    expect(askedSpeeds()).toStrictEqual([KMH_30, GROUP_WALKTHROUGH_FALLBACK_SPEED, KMH_31]);
    expect(rideButton()?.getAttribute('aria-busy')).toBeNull();

    // Back to a speed already solved on this route: known at once.
    await typeInto(speedBox(), '30');
    await settle();
    expect(planningLine()?.textContent).toBe('');
    expect(rideButton()?.getAttribute('aria-busy')).toBeNull();
    expect(askedSpeeds()).toHaveLength(3);
    expect(solves.count).toBe(3);
    expect(onPage()).toBe(0);
  });

  it('a newer change stops the older solve, and its answer, were it to land, changes nothing', async () => {
    await open(level());
    await clickThrough(groupSwitch());
    const first = HeldPlanWorker.live();
    expect(first?.asked.map((request) => request.targetSpeed)).toStrictEqual([KMH_30]);

    await typeInto(speedBox(), '31');
    await settle();
    expect(first?.ended).toBe(true);
    const second = HeldPlanWorker.live();
    expect(second).not.toBe(first);
    expect(second?.asked.map((request) => request.targetSpeed)).toStrictEqual([KMH_31]);

    // The stopped worker's answer for 30 km/h: the screen still waits for 31.
    await answer(first);
    expect(planningLine()?.textContent).toBe(GROUP_RIDE_PLANNING_TEXT);
    expect(rideButton()?.getAttribute('aria-busy')).toBe('true');

    await answerAll();
    expect(planningLine()?.textContent).toBe('');
    await clickThrough(rideButton());
    await frames(4);
    expect(facts.at(-1)?.targetSpeed).toBe(KMH_31);
    expect(onPage()).toBe(0);
  });

  it('refuses a speed the group cannot make from the worker’s answer, as it did from its own', async () => {
    await open(level());
    await clickThrough(groupSwitch());
    await answerAll();
    await typeInto(speedBox(), '90');
    await settle();
    await answerAll();
    const alert = queryAll(root(), '[role="alert"]').find((each) =>
      (each.textContent ?? '').startsWith('The group cannot average 90 km/h on this route.'),
    );
    expect(alert).toBeDefined();
    expect(rideButton()?.getAttribute('aria-busy')).toBeNull();
    expect(rideButton()?.getAttribute('aria-disabled')).toBe('true');
    expect(onPage()).toBe(0);
  });

  it('stops the solve under way when the chooser goes', async () => {
    await open(level());
    await clickThrough(groupSwitch());
    const worker = HeldPlanWorker.live();
    expect(worker?.waiting).toBe(true);
    mounted?.unmount();
    mounted = undefined;
    expect(worker?.ended).toBe(true);
  });

  it('on a 48 km rolling route kept with the group on, opens and changes pace without one solve on the page’s thread', async () => {
    const long: RidableRoute = {
      id: 'route-long',
      name: 'Long',
      profile: longRollingRoute(48_000),
      attempts: 0,
    };
    await open(long, { on: true });
    expect(groupSwitch()?.checked).toBe(true);
    expect(planningLine()?.textContent).toBe(GROUP_RIDE_PLANNING_TEXT);
    for (const speed of ['31', '32', '33']) {
      await typeInto(speedBox(), speed);
      await settle();
      // The box holds what was typed: the page is not waiting for a plan.
      expect(speedBox().value).toBe(speed);
    }
    expect(planningLine()?.textContent).toBe(GROUP_RIDE_PLANNING_TEXT);
    // Four solves were asked for, each stopped by the next, and none was run here.
    expect(askedSpeeds()).toStrictEqual([
      KMH_30,
      KMH_31,
      speedFrom(32, 'metric'),
      speedFrom(33, 'metric'),
    ]);
    expect(HeldPlanWorker.made.filter((worker) => !worker.ended)).toHaveLength(1);
    expect(solves.count).toBe(0);
  });
});
