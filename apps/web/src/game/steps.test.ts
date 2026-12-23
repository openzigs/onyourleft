// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4709: work behind the loading screen is put down between its steps, a
 * slice a task (`steps.ts` §`inTasks`, §`taskBreaks`), and gives the answer
 * it gave in one go.
 *
 * The clock is the test's: `performance.now` is replaced, so a slice is spent
 * when the case says and never because a runner was slow.
 *
 * ⚠️ What this cannot say: that a browser paints between two tasks. That is
 * the event loop's own rule, and the measurement on #4709's pull request is
 * what shows the frames.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { finished, inTasks, LOADING_SLICE_MS, nextTask, taskBreaks, type Steps } from './steps';

/** The test's clock, in milliseconds. */
let clock = 0;

beforeEach(() => {
  clock = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** `count` steps, each `stepMs` of the test's clock long, written down as they run. */
function* counted(count: number, stepMs: number, ran: number[]): Steps<string> {
  for (let step = 0; step < count; step += 1) {
    ran.push(step);
    clock += stepMs;
    yield undefined;
  }
  return `after ${String(count)}`;
}

/** Every microtask queued so far, and those they queue, with no task between. */
async function microtasks(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
}

describe('nextTask', () => {
  it('settles in a later task: no run of microtasks reaches it', async () => {
    let settled = false;
    const waited = nextTask().then(() => {
      settled = true;
    });
    await microtasks();
    expect(settled).toBe(false);
    await waited;
    expect(settled).toBe(true);
  });

  it('settles on a timer where there is no channel to post on', async () => {
    vi.stubGlobal('MessageChannel', undefined);
    try {
      let settled = false;
      const waited = nextTask().then(() => {
        settled = true;
      });
      await microtasks();
      expect(settled).toBe(false);
      await waited;
      expect(settled).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('inTasks', () => {
  it('gives the answer the same steps give in one go', async () => {
    const whole = finished(counted(7, 5, []));
    expect(await inTasks(counted(7, 5, []), () => false)).toBe(whole);
    expect(whole).toBe('after 7');
  });

  it('runs nothing in the task it is called in', async () => {
    const ran: number[] = [];
    const answer = inTasks(counted(3, 1, ran), () => false);
    await microtasks();
    expect(ran).toEqual([]);
    await answer;
    expect(ran).toEqual([0, 1, 2]);
  });

  it('puts the steps down once a slice is spent, and takes them up a task later', async () => {
    const ran: number[] = [];
    // Each step is half a slice: two fill one, and the third waits for a task.
    const answer = inTasks(counted(6, LOADING_SLICE_MS / 2, ran), () => false);
    const seen: number[] = [];
    while (ran.length < 6) {
      await nextTask();
      // Whatever ran did so with no task between; nothing more runs until the next.
      await microtasks();
      seen.push(ran.length);
    }
    expect(await answer).toBe('after 6');
    // Never more than a slice's two steps between two looks.
    const grown = seen.map((count, at) => count - (seen[at - 1] ?? 0));
    expect(Math.max(...grown)).toBe(2);
    expect(grown.filter((steps) => steps > 0)).toEqual([2, 2, 2]);
  });

  it('runs one step a slice when a step is longer than the slice', async () => {
    const ran: number[] = [];
    const answer = inTasks(counted(3, LOADING_SLICE_MS * 4, ran), () => false);
    const seen: number[] = [];
    while (ran.length < 3) {
      await nextTask();
      await microtasks();
      seen.push(ran.length);
    }
    await answer;
    expect([...new Set(seen)]).toEqual(expect.arrayContaining([1, 2, 3]));
  });

  it('runs no step once it is stopped, and settles with nothing', async () => {
    const ran: number[] = [];
    let stopped = false;
    const answer = inTasks(counted(50, LOADING_SLICE_MS, ran), () => stopped);
    while (ran.length === 0) await nextTask();
    const before = ran.length;
    stopped = true;
    expect(await answer).toBeUndefined();
    expect(ran.length).toBe(before);
    expect(before).toBeLessThan(50);
  });

  it('runs no step at all when it is stopped before its first task', async () => {
    const ran: number[] = [];
    expect(await inTasks(counted(3, 1, ran), () => true)).toBeUndefined();
    expect(ran).toEqual([]);
  });
});

describe('taskBreaks', () => {
  it('settles at once while the slice has time left', async () => {
    const rest = taskBreaks();
    clock += LOADING_SLICE_MS - 1;
    let rested = false;
    void rest().then(() => {
      rested = true;
    });
    await microtasks();
    expect(rested).toBe(true);
  });

  it('settles a task later once the slice is spent, and starts the next slice there', async () => {
    const rest = taskBreaks();
    clock += LOADING_SLICE_MS;
    let rested = false;
    const waited = rest().then(() => {
      rested = true;
    });
    await microtasks();
    expect(rested).toBe(false);
    await waited;
    // The next slice is whole: a little work later it settles at once again.
    clock += LOADING_SLICE_MS - 1;
    let again = false;
    void rest().then(() => {
      again = true;
    });
    await microtasks();
    expect(again).toBe(true);
    // And is spent in its turn.
    clock += 1;
    let third = false;
    const last = rest().then(() => {
      third = true;
    });
    await microtasks();
    expect(third).toBe(false);
    await last;
  });
});
