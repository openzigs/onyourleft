// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The browser gate's room instances hold ports nobody else can be handed
 * (#3762).
 *
 * The gate used to find a "free" port by listening on 0 and letting it go,
 * then bind that number later. In the meantime anything could take it: a
 * connection's own port, or the very next "free" port the gate asked for. The
 * browser gate then failed with `EADDRINUSE` on a spec that had changed
 * nothing. The rule now is that every listener the gate starts asks for 0 and
 * keeps the port it gets. This file checks that rule directly, through every
 * `listen` call, because a collision is too rare to wait for.
 */

import { Server } from 'node:net';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  startRoomGateInstance,
  startRoomGateInstanceBehindEdge,
  type RoomGateInstance,
} from './room-gate-testing.ts';

/** The port a `listen(...)` call asked for, in any of its call forms. */
function portAsked(args: readonly unknown[]): unknown {
  const [first] = args;
  if (typeof first === 'number') return first;
  if (typeof first === 'object' && first !== null && 'port' in first) return first.port;
  return first;
}

describe('the room gate binds only ports the operating system chose as it bound them — #3762', () => {
  const started: RoomGateInstance[] = [];

  afterEach(async () => {
    for (const instance of started.splice(0)) await instance.close();
    vi.restoreAllMocks();
  });

  it('asks every listener for port 0, gives each instance its own origin, and is reached there', async () => {
    const listen = vi.spyOn(Server.prototype, 'listen');

    // Side by side, as the browser gate's workers start them.
    started.push(
      ...(await Promise.all([startRoomGateInstance(), startRoomGateInstanceBehindEdge()])),
    );

    const asked = listen.mock.calls.map(portAsked);
    // An edge and an instance each, at the least.
    expect(asked.length).toBeGreaterThanOrEqual(4);
    // Any number here is a port the gate chose before binding it.
    expect(asked.filter((port) => port !== 0)).toEqual([]);

    const origins = started.map((instance) => instance.origin);
    expect(new Set(origins).size).toBe(origins.length);
    for (const origin of origins) {
      // The page's own address reaches the instance, through whatever holds the port.
      const health = await fetch(`${origin}/health`);
      expect(health.status).toBe(200);
    }
  });

  it('lets go of every port it held when it is closed', async () => {
    const instance = await startRoomGateInstanceBehindEdge();
    expect((await fetch(`${instance.origin}/health`)).status).toBe(200);
    await instance.close();
    // Refused, not accepted and dropped: nothing listens at the origin's port any more.
    await expect(fetch(`${instance.origin}/health`)).rejects.toMatchObject({
      cause: { code: 'ECONNREFUSED' },
    });
  });
});
