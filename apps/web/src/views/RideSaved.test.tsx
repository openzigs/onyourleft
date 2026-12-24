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
import {
  CHOSEN_NOT_READ,
  hrefForRidingSaved,
  NOT_AMONG_SAVED,
  SAVED_NOT_READ,
} from '../workouts/saved-ride';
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

/** How often the whole screen says `sentence`: once, wherever it is drawn. */
const said = (sentence: string): number =>
  (document.body.textContent ?? '').split(sentence).length - 1;
/** Whether the Live group says it, before its first control. */
const saidFirst = (sentence: string): boolean => {
  const live = document.querySelector('.oyl-ride__group--live');
  const notice = queryAll(live ?? document, '.oyl-status').find((each) =>
    (each.textContent ?? '').includes(sentence),
  );
  const control = live?.querySelector('button, a, summary');
  return (
    notice !== undefined &&
    control != null &&
    (notice.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
  );
};
const unreadable = (): WorkoutStub => {
  const base = workoutStub(ATHLETE_A, ALL);
  return {
    ...base,
    store: { ...base.store, listWorkouts: () => Promise.reject(new Error('unavailable')) },
  };
};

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
    expect(document.body.textContent).not.toContain(NOT_AMONG_SAVED);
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
    expect(said(NOT_AMONG_SAVED)).toBe(1);
    // #4663: before everything else the screen asks of the rider.
    expect(saidFirst(NOT_AMONG_SAVED)).toBe(true);
    expect(document.body.textContent).not.toContain('Theirs only');
    expect(card()).toBeNull();
    expect(rows()).toHaveLength(3);
    expect(rows()[0]).toContain('Long one');
    expect(times(FROM_WORKOUTS)).toBe(0);
    // Not live: it is there on arrival, not an answer to a press.
    const warning = queryAll(document, '.oyl-status').filter((each) =>
      (each.textContent ?? '').includes(NOT_AMONG_SAVED),
    );
    expect(warning).toHaveLength(1);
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
    expect(said(NOT_AMONG_SAVED)).toBe(1);
    expect(rows()).toHaveLength(WORKOUT_LIST_LIMIT);
  });

  it('a list that could not be read is not “not found”, and is said once, by the chooser', async () => {
    await rideScreen(hrefForRidingSaved(OLDEST.id), { workouts: unreadable() });
    expect(times(SAVED_NOT_READ)).toBe(1);
    expect(said(SAVED_NOT_READ)).toBe(1);
    expect(said(CHOSEN_NOT_READ)).toBe(0);
    expect(document.body.textContent).not.toContain(NOT_AMONG_SAVED);
  });

  it.each([
    ['idle', readyScreen(), true],
    ['mid-ride', ridingSnapshot(), true],
    ['with no threshold', readyScreen(), false],
  ])(
    'where only the Ride screen’s own read fails, it says so and the chooser does not, %s — #4699',
    async (_, snapshot, threshold) => {
      const base = workoutStub(ATHLETE_A, ALL);
      let reads = 0;
      const screenUnreadable: WorkoutStub = {
        ...base,
        store: {
          ...base.store,
          // The chooser, drawn inside the screen, reads first.
          listWorkouts: (...args) =>
            (reads += 1) === 2
              ? Promise.reject(new Error('unavailable'))
              : base.store.listWorkouts(...args),
        },
      };
      await rideScreen(hrefForRidingSaved(OLDEST.id), {
        workouts: screenUnreadable,
        snapshot,
        ...(threshold ? {} : { threshold: false }),
      });
      expect(reads).toBe(2);
      // The apparatus: the chooser's own read did not fail.
      if (threshold) expect(rows()).toHaveLength(3);
      expect(said(CHOSEN_NOT_READ)).toBe(1);
      // The words the owner approved.
      expect(document.body.textContent).toContain(
        'The workout you chose could not be read. Go back to Workouts and press Ride it once more.',
      );
      expect(said(SAVED_NOT_READ)).toBe(0);
      expect(document.body.textContent).not.toContain(NOT_AMONG_SAVED);
    },
  );

  it.each([
    ['idle', idleSnapshot()],
    ['mid-ride', { ...ridingSnapshot(), trainer: idleSnapshot().trainer }],
  ])(
    'a list that could not be read is said with no trainer to control too, %s — #4663',
    async (phase, snapshot) => {
      expect(snapshot.trainer.controllable).toBe(false);
      await rideScreen(hrefForRidingSaved(OLDEST.id), { workouts: unreadable(), snapshot });
      expect(said(SAVED_NOT_READ)).toBe(1);
      expect(saidFirst(SAVED_NOT_READ)).toBe(phase === 'idle');
      expect(document.body.textContent).not.toContain(NOT_AMONG_SAVED);
    },
  );

  it('mid-ride, the warning is in the trainer group and never above Pause and Stop — #4663', async () => {
    await rideScreen(hrefForRidingSaved(THEIRS.id), { snapshot: ridingSnapshot() });
    expect(times(NOT_AMONG_SAVED)).toBe(1);
    expect(said(NOT_AMONG_SAVED)).toBe(1);
  });

  it.each([
    ['answer', false],
    ['failure', true],
  ])('an earlier address’s %s that comes late changes nothing — #4663', async (_, fails) => {
    const base = workoutStub(ATHLETE_A, ALL);
    // Each address's read of the list, answered by hand. The chooser's own read
    // is the same call, so each address is told apart by its count.
    const waiting: {
      readonly answer: (list: WorkoutRecord[]) => void;
      readonly fail: () => void;
    }[] = [];
    const port: WorkoutStub = {
      ...base,
      store: {
        ...base.store,
        listWorkouts: () =>
          new Promise((resolve, reject) => {
            waiting.push({
              answer: resolve,
              fail: () => {
                reject(new Error('unavailable'));
              },
            });
          }),
      },
    };
    const stub = stubRideController(readyScreen());
    const analysis = stubAnalysis(ATHLETE_A, [], {
      id: ATHLETE_A,
      displayName: 'A',
      createdAt: unixSeconds(1),
      thresholdPower: watts(250),
    });
    const at = (record: WorkoutRecord) => (
      <RideView
        controller={stub.controller}
        workouts={port}
        analysis={analysis}
        query={matchHash(hrefForRidingSaved(record.id)).query}
      />
    );
    mounted = await mount(at(OLDEST));
    await settle();
    const forOldest = [...waiting];
    await mounted.rerender(at(MIDDLE));
    await settle();
    const forMiddle = waiting.slice(forOldest.length);
    expect(forOldest.length).toBeGreaterThan(0);
    expect(forMiddle).toHaveLength(1);

    forMiddle[0]?.answer([OLDEST, MIDDLE]);
    await settle();
    expect(card()?.textContent).toContain(`${FROM_WORKOUTS}Openers`);
    for (const read of forOldest) {
      if (fails) read.fail();
      else read.answer([OLDEST, MIDDLE]);
    }
    await settle();
    expect(card()?.textContent).toContain(`${FROM_WORKOUTS}Openers`);
  });

  it('with no trainer that can be controlled, names it and says to pair one, as a built-in does', async () => {
    const stub = await rideScreen(hrefForRidingSaved(OLDEST.id), { snapshot: idleSnapshot() });
    expect(document.querySelector('[data-oyl-offered-workout]')?.textContent).toContain(
      `${FROM_WORKOUTS}Two blocks — 10 min,`,
    );
    expect(panel().textContent).toContain('Pair a trainer that can be controlled to ride it.');
    expect(stub.calls.startWorkout).toEqual([]);

    await rideScreen(hrefForRidingSaved(THEIRS.id), { snapshot: idleSnapshot() });
    expect(said(NOT_AMONG_SAVED)).toBe(1);
    expect(saidFirst(NOT_AMONG_SAVED)).toBe(true);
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
