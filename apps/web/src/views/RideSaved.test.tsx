// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * *Ride it* on a saved workout, from the Workouts screen to the Ride screen —
 * #3667 and #4588: `RideBuiltIn.test.tsx`'s journey for a workout of the
 * rider's own.
 *
 * The store holds TWO athletes' workouts, because an address is any link: one
 * that names another athlete's workout must be answered as one that is not
 * saved here, and never with their workout. What the press does to a trainer,
 * on the wire, is `ride/workout-one-press.test.tsx` §"#3667".
 */

import { seconds, thresholdShare, unixSeconds, watts } from '@onyourleft/domain';
import { workoutId, type AthleteId, type WorkoutRecord } from '@onyourleft/store';
import { ATHLETE_A, ATHLETE_B } from '@onyourleft/store/testing';
import { afterEach, describe, expect, it } from 'vitest';

import { accessibleName, auditAccessibility, formatViolations } from '../a11y/audit';
import { PRIMARY_BUTTON_SELECTOR } from '../a11y/button-hierarchy';
import { stubAnalysis } from '../analysis/testing';
import type { RideSnapshot } from '../ride/controller';
import { idleSnapshot, ridingSnapshot, stubRideController } from '../ride/testing';
import { FROM_WORKOUTS, START } from '../ride/WorkoutPanel';
import { matchHash } from '../shell/routes';
import { activateWithKeyboard, mount, queryAll, settle, type Mounted } from '../testing/mount';
import { hrefForRidingSaved, NOT_SAVED_HERE } from '../workouts/saved-ride';
import { WORKOUT_LIST_LIMIT } from '../workouts/store-port';
import { workoutStub, type WorkoutStub } from '../workouts/testing';
import { RideView } from './RideView';
import { WorkoutsView } from './WorkoutsView';

let mounted: Mounted | undefined;
afterEach(() => {
  mounted?.unmount();
  mounted = undefined;
});

function saved(id: string, name: string, owner: AthleteId, createdAt: number): WorkoutRecord {
  return {
    id: workoutId(id),
    createdBy: owner,
    name,
    workout: {
      name,
      blocks: [
        { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.5) },
        { kind: 'steady', seconds: seconds(300), target: thresholdShare(0.9) },
      ],
    },
    createdAt: unixSeconds(createdAt),
    updatedAt: unixSeconds(createdAt),
  };
}

// Newest first, so the one sent here is the LAST of the rider's own list.
const OLDEST = saved('workout-a1', 'Two blocks', ATHLETE_A, 1);
const MIDDLE = saved('workout-a2', 'Openers', ATHLETE_A, 2);
const NEWEST = saved('workout-a3', 'Long one', ATHLETE_A, 3);
const THEIRS = saved('workout-b1', 'Theirs only', ATHLETE_B, 4);
const ALL = [OLDEST, MIDDLE, NEWEST, THEIRS];

/** Idle, with a trainer this app can control that has granted nothing. */
function readyScreen(): RideSnapshot {
  const riding = ridingSnapshot();
  return {
    ...idleSnapshot(),
    sensors: riding.sensors,
    trainer: { ...riding.trainer, hasControl: false, target: { kind: 'none' } },
  };
}

async function rideScreen(
  href: string,
  options: {
    readonly snapshot?: RideSnapshot;
    readonly threshold?: false;
    readonly workouts?: WorkoutStub;
  } = {},
) {
  const match = matchHash(href);
  expect(match.route.id).toBe('ride');
  const stub = stubRideController(options.snapshot ?? readyScreen());
  mounted?.unmount();
  mounted = await mount(
    <main tabIndex={-1}>
      <h1>Ride</h1>
      <RideView
        controller={stub.controller}
        workouts={options.workouts ?? workoutStub(ATHLETE_A, ALL)}
        analysis={stubAnalysis(ATHLETE_A, [], {
          id: ATHLETE_A,
          displayName: 'A',
          createdAt: unixSeconds(1),
          ...(options.threshold === false ? {} : { thresholdPower: watts(250) }),
        })}
        query={match.query}
      />
    </main>,
  );
  for (let turn = 0; turn < 5; turn += 1) await settle();
  return stub;
}

const panel = (): HTMLElement => {
  const found = document.querySelector<HTMLElement>('.oyl-ride__group--trainer');
  if (found === null) throw new Error('no trainer group');
  return found;
};
const card = (): Element | null => document.querySelector('[data-oyl-ready-to-ride]');
const rows = (): string[] => queryAll(panel(), 'li').map((row) => row.textContent ?? '');
const times = (part: string): number => (panel().textContent ?? '').split(part).length - 1;

describe('Ride it on a saved workout — #3667, #4588', () => {
  it('goes from its detail to the Ride screen with it first, marked, and once; Start rides it', async () => {
    mounted = await mount(
      <WorkoutsView port={workoutStub(ATHLETE_A, ALL)} selected={OLDEST.id} now={() => 1} />,
    );
    await settle();
    const link = queryAll<HTMLAnchorElement>(document, '.oyl-selected a, .oyl-selected button')[0];
    expect(link?.tagName).toBe('A');
    expect(accessibleName(link as Element)).toBe('Ride it: Two blocks');
    const href = link?.getAttribute('href') ?? '';
    expect(href).toBe(hrefForRidingSaved(OLDEST.id));

    const stub = await rideScreen(href);
    expect(card()?.textContent).toContain(`${FROM_WORKOUTS}Two blocks — 10 min,`);
    expect(times('Two blocks — ')).toBe(1);
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toContain('Long one');
    expect(rows()[1]).toContain('Openers');
    expect(document.body.textContent).not.toContain(NOT_SAVED_HERE);
    // The one primary, as for a built-in (D4, #3836).
    const primaries = queryAll<HTMLButtonElement>(document, PRIMARY_BUTTON_SELECTOR);
    expect(primaries.map((each) => accessibleName(each))).toEqual([START]);
    expect(formatViolations(auditAccessibility(document))).toBe('');

    // Arriving asked for nothing.
    expect(stub.calls.requestControl).toBe(0);
    expect(stub.calls.start).toBe(0);
    expect(stub.calls.startWorkout).toEqual([]);
    await activateWithKeyboard(primaries[0] as HTMLButtonElement);
    await settle();
    expect(stub.calls.startWorkout).toEqual(['Two blocks']);
  });

  it('with a ride already recording, it is the first row, marked, with its own Ride', async () => {
    const stub = await rideScreen(hrefForRidingSaved(OLDEST.id), { snapshot: ridingSnapshot() });
    expect(card()).toBeNull();
    expect(rows()).toHaveLength(3);
    expect(rows()[0]).toContain(`${FROM_WORKOUTS}Two blocks — 10 min,`);
    expect(times(FROM_WORKOUTS)).toBe(1);
    expect(stub.calls.startWorkout).toEqual([]);
  });

  it.each([
    ['another athlete’s', THEIRS.id],
    ['a deleted one’s', workoutId('workout-gone')],
  ])('%s id shows the normal list and the warning, and nothing else', async (_, id) => {
    await rideScreen(hrefForRidingSaved(id));
    expect(times(NOT_SAVED_HERE)).toBe(1);
    expect(document.body.textContent).not.toContain('Theirs only');
    expect(card()).toBeNull();
    expect(rows()).toHaveLength(3);
    expect(rows()[0]).toContain('Long one');
    expect(times(FROM_WORKOUTS)).toBe(0);
    // Not live: it is there on arrival, not an answer to a press.
    const warning = queryAll(panel(), '*').filter((each) => each.textContent === NOT_SAVED_HERE);
    expect(warning.some((each) => each.closest('[role="status"], [aria-live]') !== null)).toBe(
      false,
    );
  });

  it('a workout past the first hundred saved is not found, and says the same', async () => {
    const many = Array.from({ length: WORKOUT_LIST_LIMIT }, (_, index) =>
      saved(`workout-n${String(index)}`, `Newer ${String(index)}`, ATHLETE_A, 10 + index),
    );
    const base = workoutStub(ATHLETE_A, [...many, OLDEST]);
    // The stub ignores the limit; the real store does not.
    const limited: WorkoutStub = {
      ...base,
      store: {
        ...base.store,
        listWorkouts: async (owner, limit) =>
          (await base.store.listWorkouts(owner, limit)).slice(0, limit),
      },
    };
    await rideScreen(hrefForRidingSaved(OLDEST.id), { workouts: limited });
    expect(times(NOT_SAVED_HERE)).toBe(1);
    expect(rows()).toHaveLength(WORKOUT_LIST_LIMIT);
  });

  it('a list that could not be read is not “not saved on this device”', async () => {
    const base = workoutStub(ATHLETE_A, ALL);
    const failing: WorkoutStub = {
      ...base,
      store: { ...base.store, listWorkouts: () => Promise.reject(new Error('unavailable')) },
    };
    await rideScreen(hrefForRidingSaved(OLDEST.id), { workouts: failing });
    expect(document.body.textContent).toContain('Your saved workouts could not be read');
    expect(document.body.textContent).not.toContain(NOT_SAVED_HERE);
  });

  it('with no trainer that can be controlled, names it and says to pair one, as a built-in does', async () => {
    const stub = await rideScreen(hrefForRidingSaved(OLDEST.id), { snapshot: idleSnapshot() });
    expect(document.querySelector('[data-oyl-offered-workout]')?.textContent).toContain(
      `${FROM_WORKOUTS}Two blocks — 10 min,`,
    );
    expect(panel().textContent).toContain('Pair a trainer that can be controlled to ride it.');
    expect(stub.calls.startWorkout).toEqual([]);

    await rideScreen(hrefForRidingSaved(THEIRS.id), { snapshot: idleSnapshot() });
    expect(times(NOT_SAVED_HERE)).toBe(1);
    expect(panel().textContent).not.toContain('Pair a trainer that can be controlled');
  });

  it('with no threshold, names it and offers no way to start it', async () => {
    await rideScreen(hrefForRidingSaved(OLDEST.id), { threshold: false });
    expect(times(`${FROM_WORKOUTS}Two blocks — 10 min,`)).toBe(1);
    expect(panel().textContent).toContain('Set your threshold power on the Analysis screen');
    expect(card()).toBeNull();
    expect(
      queryAll(panel(), 'button').filter((each) => (each.textContent ?? '').startsWith('Ride')),
    ).toEqual([]);
  });
});
