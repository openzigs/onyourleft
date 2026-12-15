// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4367: what the loading screen waits on for the route's map data. The
 * wiring through `GameView` is `realistic-corridor-wait.test.tsx`; this holds
 * the wait's own rules, which that file cannot reach one at a time.
 */

import { describe, expect, it } from 'vitest';

import { corridorRead, corridorReadEnded, type CorridorRead } from './realistic-start';

/** Whether `promise` has settled once the microtasks queued now have run. */
async function settled(promise: Promise<void>): Promise<boolean> {
  let done = false;
  void promise.then(() => {
    done = true;
  });
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  return done;
}

describe('corridorReadEnded — #4367', () => {
  it('settles at once with no read', async () => {
    expect(await settled(corridorReadEnded(() => undefined, 'route-a'))).toBe(true);
  });

  it('settles at once for a read of another route, which this ride does not ride', async () => {
    const read = corridorRead('route-b');
    expect(await settled(corridorReadEnded(() => read, 'route-a'))).toBe(true);
  });

  it('waits on a running read of the route, and settles once it ends', async () => {
    const read = corridorRead('route-a');
    const waiting = corridorReadEnded(() => read, 'route-a');
    expect(await settled(waiting)).toBe(false);
    read.end();
    expect(read.ended).toBe(true);
    expect(await settled(waiting)).toBe(true);
  });

  it('waits on the read that replaced an abandoned one of the same route', async () => {
    let current: CorridorRead = corridorRead('route-a');
    const waiting = corridorReadEnded(() => current, 'route-a');
    const first = current;
    current = corridorRead('route-a');
    first.end();
    expect(await settled(waiting)).toBe(false);
    current.end();
    expect(await settled(waiting)).toBe(true);
  });

  it('ends once: a second end changes nothing', async () => {
    const read = corridorRead('route-a');
    read.end();
    read.end();
    expect(read.ended).toBe(true);
    expect(await settled(read.answered)).toBe(true);
  });
});
