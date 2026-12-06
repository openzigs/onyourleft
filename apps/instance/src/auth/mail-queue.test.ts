// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { createMailQueue, MAIL_QUEUE_LIMIT } from './mail-queue.ts';

describe('the identity’s mail queue (#3743)', () => {
  it('runs tasks one at a time, in order, and a task that throws stops none after it', async () => {
    const lines: string[] = [];
    const queue = createMailQueue((line) => lines.push(line));
    const ran: string[] = [];
    let running = 0;
    let most = 0;
    const task =
      (name: string, fail = false) =>
      async () => {
        running += 1;
        most = Math.max(most, running);
        await new Promise((resolve) => setImmediate(resolve));
        ran.push(name);
        running -= 1;
        if (fail) throw new TypeError('quoting anna@example.org');
      };
    expect(queue.enqueue(task('a'))).toBe(true);
    queue.enqueue(task('b', true));
    queue.enqueue(task('c'));
    await queue.settled();
    expect(ran).toEqual(['a', 'b', 'c']);
    expect(most).toBe(1);
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([
      { event: 'unhandled', route: null, error: 'TypeError' },
    ]);
    expect(lines.join('\n')).not.toContain('anna@');
  });

  it('starts a task from a timer, never in the tick that queued it nor its microtasks', async () => {
    const queue = createMailQueue(undefined);
    let started = false;
    queue.enqueue(() => {
      started = true;
      return Promise.resolve();
    });
    // Everything the queuing tick and its microtasks do (a handler returning
    // its answer) runs before the task.
    for (let n = 0; n < 20; n += 1) await Promise.resolve();
    expect(started).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await queue.settled();
    expect(started).toBe(true);
  });

  it('drops a task over its limit, and says so with no detail', async () => {
    const lines: string[] = [];
    let dropped = 0;
    const queue = createMailQueue(
      (line) => lines.push(line),
      2,
      () => (dropped += 1),
    );
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const ran: number[] = [];
    expect(queue.enqueue(() => gate.then(() => void ran.push(1)))).toBe(true);
    expect(queue.enqueue(() => Promise.resolve(void ran.push(2)))).toBe(true);
    expect(queue.enqueue(() => Promise.resolve(void ran.push(3)))).toBe(false);
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([
      { event: 'mail', state: 'refused', code: 'queue-full' },
    ]);
    // #3781: counted once for the one dropped, for `/metrics`.
    expect(dropped).toBe(1);
    release();
    await queue.settled();
    expect(ran).toEqual([1, 2]);
    // Room again once they have run.
    expect(queue.enqueue(() => Promise.resolve(void ran.push(4)))).toBe(true);
    await queue.settled();
    expect(ran).toEqual([1, 2, 4]);
    expect(MAIL_QUEUE_LIMIT).toBe(100);
  });

  it('drains for at most its bound: true once every queued task ran, false when the bound came first (#3781)', async () => {
    const queue = createMailQueue(undefined);
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let ran = false;
    queue.enqueue(() => gate.then(() => void (ran = true)));
    // A task that will not finish: the drain gives up at its bound, and the task has not run.
    expect(await queue.drain(20)).toBe(false);
    expect(ran).toBe(false);
    // One that finishes inside the bound: the drain waits for it, and no longer.
    setTimeout(release, 10);
    const started = Date.now();
    expect(await queue.drain(60_000)).toBe(true);
    expect(ran).toBe(true);
    expect(Date.now() - started).toBeLessThan(5_000);
    // An empty queue drains at once.
    expect(await queue.drain(60_000)).toBe(true);
  });
});
