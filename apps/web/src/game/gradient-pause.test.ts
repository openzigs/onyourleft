// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What a trainer is told while the rider's own *Pause* holds the ride, and
 * after *Resume*** — #5056, ADR 0126. Each case asserts every command, in
 * order, and when it was made: `gradient.ts` §`easeForPause` and the first
 * samples after it, against a control point that keeps what it is told.
 *
 * What makes it real is `pause-eases-trainer-wiring.test.tsx`: the HUD's
 * *Pause* over the production ride controller and the simulated machine.
 */

import { describe, expect, it } from 'vitest';

import { gradePercent, seconds } from '@onyourleft/domain';
import { SensorError } from '@onyourleft/sensors';

import { createGradientSession } from './gradient';
import { northRoute } from './route-fixtures-testing';
import type { GradientTrainer } from './trainer-port';

/** Five kilometres at a steady `percent`. */
const steady = (percent: number) => northRoute(5_000, (along) => 500 + (along * percent) / 100);

/** Where the rider stands, clear of both ends of the road. */
const HERE = 2_000;

/** Let the writer's promise chain run out. */
const drain = async (): Promise<void> => {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
};

interface Rig {
  /** Every command since {@link Rig.forget}, in order: a grade to 0.1 %, or `let go`. */
  readonly told: (string | number)[];
  /** The clock second of each of {@link told}. */
  readonly toldAt: number[];
  readonly session: ReturnType<typeof createGradientSession>;
  /** Sampled four times a second for `count` seconds, standing at {@link HERE}. */
  readonly ride: (count: number, bounded?: boolean) => Promise<void>;
  /** Paused, offered four times a second for `count` seconds. */
  readonly pause: (count: number) => Promise<void>;
  /** Refuse every write from here on, or none. */
  readonly refuse: (error: Error | undefined) => void;
  /** Leave every write from here on unanswered; the answer returned settles the last. */
  readonly hang: () => (error?: Error) => void;
  /** Put the ride's own clock back, as a ride held on a race's line has it after a pause. */
  readonly clockBack: (by: number) => void;
  readonly forget: () => void;
}

function rig(percent: number, walkFrom?: number): Rig {
  const told: (string | number)[] = [];
  const toldAt: number[] = [];
  let at = 0;
  let refusal: Error | undefined;
  let hanging: { settle: (error?: Error) => void } | undefined;
  const control: GradientTrainer = {
    setSimulationParameters: (parameters) => {
      told.push(Math.round(parameters.grade * 10) / 10);
      toldAt.push(at);
      const held = hanging;
      if (held !== undefined) {
        return new Promise<void>((resolve, reject) => {
          held.settle = (error) => {
            hanging = undefined;
            if (error === undefined) resolve();
            else reject(error);
          };
        });
      }
      return refusal === undefined ? Promise.resolve() : Promise.reject(refusal);
    },
    letGo: () => {
      told.push('let go');
      toldAt.push(at);
      return Promise.resolve({ kind: 'stopped' as const });
    },
  };
  const session = createGradientSession({
    profile: steady(percent),
    control,
    ...(walkFrom === undefined ? {} : { walkFrom: gradePercent(walkFrom) }),
  });
  const run = async (count: number, offer: () => void): Promise<void> => {
    for (let quarter = 0; quarter < count * 4; quarter += 1) {
      at += 0.25;
      offer();
      await drain();
    }
  };
  return {
    told,
    toldAt,
    session,
    ride: (count, bounded = false) =>
      run(count, () => {
        session.sample(seconds(at), HERE, bounded);
      }),
    pause: (count) =>
      run(count, () => {
        session.easeForPause(seconds(at));
      }),
    refuse: (error) => {
      refusal = error;
    },
    hang: () => {
      const held: { settle: (error?: Error) => void } = { settle: () => undefined };
      hanging = held;
      return (error) => {
        held.settle(error);
      };
    },
    clockBack: (by) => {
      at -= by;
    },
    forget: () => {
      told.length = 0;
      toldAt.length = 0;
    },
  };
}

/** A ride of `percent` with the trainer on the road's own grade, and nothing kept yet. */
async function onTheRoad(percent: number, walkFrom?: number): Promise<Rig> {
  const on = rig(percent, walkFrom);
  await on.ride(40);
  expect(on.told.at(-1)).toBe(Math.max(-25, Math.min(25, percent)));
  on.forget();
  return on;
}

/** Every two commands at least one write interval apart. */
function expectOneASecond(toldAt: readonly number[]): void {
  for (let index = 1; index < toldAt.length; index += 1) {
    expect((toldAt[index] ?? 0) - (toldAt[index - 1] ?? 0)).toBeGreaterThanOrEqual(1);
  }
}

describe('a pause on a climb eases the trainer to a flat road — #5056', () => {
  it('walks 5 % down to 0 % at 2 % a second, then writes nothing more however long it lasts', async () => {
    const on = await onTheRoad(5);
    await on.pause(120);
    expect(on.told).toStrictEqual([3, 1, 0]);
    expectOneASecond(on.toldAt);
  });

  it('walks the road’s grade back at 2 % a second on Resume, never in one step', async () => {
    const on = await onTheRoad(5);
    await on.pause(60);
    on.forget();
    await on.ride(30);
    expect(on.told).toStrictEqual([2, 4, 5]);
    expectOneASecond(on.toldAt);
  });

  it('walks the steepest grade the app sends, 25 %, down and back, a step a write', async () => {
    // A road steeper than the ceiling: 25 % is what is in force.
    const on = await onTheRoad(30);
    await on.pause(20);
    expect(on.told).toStrictEqual([23, 21, 19, 17, 15, 13, 11, 9, 7, 5, 3, 1, 0]);
    on.forget();
    await on.ride(20);
    expect(on.told).toStrictEqual([2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 25]);
  });

  it('walks back up from wherever the ease had got to when Resume is pressed during it', async () => {
    const on = await onTheRoad(20);
    await on.pause(3);
    expect(on.told).toStrictEqual([18, 16, 14]);
    await on.ride(10);
    expect(on.told).toStrictEqual([18, 16, 14, 16, 18, 20]);
    expectOneASecond(on.toldAt);
  });

  it('keeps a write interval between the ease and the road after a pause of a quarter-second', async () => {
    const on = await onTheRoad(10);
    await on.pause(0.25);
    await on.ride(10);
    expect(on.told).toStrictEqual([8, 10]);
    expectOneASecond(on.toldAt);
  });

  it('keeps the interval through Pause, Resume and Pause again', async () => {
    const on = await onTheRoad(10);
    for (let press = 0; press < 8; press += 1) {
      await on.pause(0.25);
      await on.ride(0.25);
    }
    // Four seconds of presses: four writes, each a step from the last.
    expect(on.told).toStrictEqual([8, 6, 4, 2]);
    expectOneASecond(on.toldAt);
  });

  it('resumes at 1 % a second on a road whose ride started at it (ADR 0087 D-6.4)', async () => {
    const on = await onTheRoad(5, 0);
    await on.pause(10);
    expect(on.told).toStrictEqual([3, 1, 0]);
    on.forget();
    await on.ride(20);
    // The last is the driver taking over from the walk, as after any walk at this rate.
    expect(on.told).toStrictEqual([1, 2, 3, 4, 5, 5]);
  });

  it('goes on at a room’s correction’s own 1 % a second when one was still owed at the press', async () => {
    const on = rig(5);
    await on.ride(2, true);
    expect(on.told).toStrictEqual([2, 3]);
    on.forget();
    await on.pause(5);
    await on.ride(10);
    expect(on.told).toStrictEqual([1, 0, 1, 2, 3, 4, 5, 5]);
  });

  it('brings the road back at once when the ride’s clock did not count the pause', async () => {
    // A room's race held on its line: `GameView`'s seconds come back as they were at the press.
    const on = await onTheRoad(5);
    await on.pause(60);
    on.forget();
    on.clockBack(60);
    await on.ride(5);
    expect(on.told).toStrictEqual([2, 4, 5]);
    // …and eases again on the next pause, on a clock that went back again.
    on.forget();
    on.clockBack(4);
    await on.pause(5);
    expect(on.told).toStrictEqual([3, 1, 0]);
  });
});

describe('a pause never makes the trainer harder — #5056', () => {
  it.each([
    ['a flat road', 0],
    ['a descent', -6],
    ['the steepest descent', -30],
  ])('writes nothing on %s, nor on Resume', async (_road, percent) => {
    const on = await onTheRoad(percent);
    await on.pause(30);
    await on.ride(10);
    expect(on.told).toStrictEqual([]);
  });

  it('writes nothing before the ride has sent a grade: what the trainer holds is not known', async () => {
    const on = rig(5);
    await on.pause(10);
    expect(on.told).toStrictEqual([]);
    await on.ride(5);
    expect(on.told).toStrictEqual([2, 4, 5]);
  });
});

describe('a pause keeps every rule of a ride’s writes — #5056', () => {
  it('releases the trainer once when the ride ends during the pause, and writes nothing after', async () => {
    const on = await onTheRoad(20);
    await on.pause(2);
    on.session.stop();
    await on.pause(10);
    await on.ride(10);
    expect(on.told).toStrictEqual([18, 16, 'let go']);
    // Nor does it say it asked for a grade nothing was sent.
    expect(on.session.state().asked).toBe(16);
  });

  it('offers nothing while a write is unanswered, and goes on from the grade it answered', async () => {
    const on = await onTheRoad(10);
    const answer = on.hang();
    await on.pause(4);
    expect(on.told).toStrictEqual([8]);
    answer();
    await drain();
    await on.pause(3);
    expect(on.told).toStrictEqual([8, 6, 4, 2]);
  });

  it('says so when a write is refused, and makes it again from the grade last confirmed', async () => {
    const on = await onTheRoad(10);
    await on.pause(1);
    on.refuse(new SensorError('control-rejected', 'operation-failed'));
    await on.pause(2);
    expect(on.session.state().fault).toBeDefined();
    on.refuse(undefined);
    await on.pause(5);
    expect(on.told).toStrictEqual([8, 6, 6, 6, 4, 2, 0]);
    expect(on.session.state().fault).toBeUndefined();
  });

  it('sends no stale grade once the link has dropped: every write is one step from the last confirmed', async () => {
    const on = await onTheRoad(10);
    await on.pause(3);
    expect(on.told).toStrictEqual([8, 6, 4]);
    on.forget();
    on.refuse(new SensorError('not-connected', 'the link dropped'));
    await on.pause(3);
    expect(on.told).toStrictEqual([2, 2, 2]);
    // Resume with the link still down: up from the 4 % confirmed, never the road's 10 %.
    on.forget();
    await on.ride(3);
    // The step first; then, as a ride does after any refusal, what the time since allows.
    expect(on.told[0]).toBe(6);
    expect(Math.max(...(on.told as number[]))).toBe(6);
    expect(on.session.state().fault).toBeDefined();
    // And back up a step at a time once writes land again.
    on.forget();
    on.refuse(undefined);
    await on.ride(5);
    expect(on.told).toStrictEqual([4.5, 6.5, 8.5, 10]);
  });

  it('walks on from the grade confirmed when the write after Resume is refused', async () => {
    const on = await onTheRoad(6);
    await on.pause(10);
    on.forget();
    on.refuse(new SensorError('control-not-held', 'control was taken'));
    await on.ride(1);
    on.refuse(undefined);
    await on.ride(6);
    // The step refused, then from the flat road confirmed again: what the quarter-second
    // since allows, as a ride does after any refusal, and once it lands a step a second.
    expect(on.told).toStrictEqual([2, 0.5, 0.5, 0.5, 0.5, 2.5, 4.5, 6]);
  });
});
