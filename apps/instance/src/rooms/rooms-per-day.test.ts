// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The operator's rooms a day on one rider** (#4318, ADR 0105 D-3.3):
 * `OYL_INSTANCE_ROOMS_PER_DAY` refuses the room past it with its own code,
 * `room_limit_reached`, writes no room and stores no route, counts private and
 * public rooms together, counts each rider alone, and lets a rider make rooms
 * again a day later. Unset, the instance makes rooms as it always did.
 */

import { afterEach, describe, expect, it } from 'vitest';

import {
  startIdentityInstance,
  testDevice,
  type IdentityInstance,
} from '../auth/identity-testing.ts';
import { sha256Hex } from '../blob/blob-store.ts';
import {
  adultIn,
  madePublicRoom,
  madeRoom,
  PUBLIC_ROOMS_ON,
  publicRoomBody,
  riderIn,
  ROOM_GPX,
  roomBody,
} from './rooms-testing.ts';

let world: IdentityInstance | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
});

const codeOf = (body: unknown): unknown => (body as { error?: { code?: unknown } }).error?.code;

/** A route of its own for each room, so a refused room's route is told apart from a kept one's. */
const gpx = (n: number): string => ROOM_GPX.replace('<ele>10.0</ele>', `<ele>${String(n)}.0</ele>`);

describe('rooms a day (#4318)', () => {
  it('refuses the room past the limit with its own code, and stores no route for it', async () => {
    world = await startIdentityInstance({ config: { riderLimits: { roomsPerDay: 2 } } });
    const rider = await riderIn(world, await testDevice());
    await madeRoom(world, rider.token, { gpx: gpx(1) });
    await madeRoom(world, rider.token, { gpx: gpx(2) });
    const refused = await world.call('POST', '/v1/rooms', {
      token: rider.token,
      body: roomBody({ gpx: gpx(3) }),
    });
    expect(refused.status).toBe(409);
    expect(codeOf(refused.body)).toBe('room_limit_reached');
    expect(world.roomRoutes.has(await sha256Hex(new TextEncoder().encode(gpx(3))))).toBe(false);
    expect(world.roomRoutes.size).toBe(2);
    // Another rider is not counted against this one.
    const other = await riderIn(world, await testDevice());
    await madeRoom(world, other.token, { gpx: gpx(4) });
  });

  it('lets the rider make a room again once the first is a day old', async () => {
    world = await startIdentityInstance({ config: { riderLimits: { roomsPerDay: 1 } } });
    const rider = await riderIn(world, await testDevice());
    await madeRoom(world, rider.token, { gpx: gpx(1) });
    world.clock.ms += 24 * 60 * 60_000 - 1000;
    const early = await world.call('POST', '/v1/rooms', {
      token: rider.token,
      body: roomBody({ gpx: gpx(2) }),
    });
    expect(codeOf(early.body)).toBe('room_limit_reached');
    world.clock.ms += 1000;
    await madeRoom(world, rider.token, { gpx: gpx(2) });
  });

  it('counts private and public rooms together', async () => {
    world = await startIdentityInstance({
      ...PUBLIC_ROOMS_ON,
      config: { ...PUBLIC_ROOMS_ON.config, riderLimits: { roomsPerDay: 2 } },
    });
    const rider = await adultIn(world);
    await madeRoom(world, rider.token, { gpx: gpx(1) });
    await madePublicRoom(world, rider.token, 30, { gpx: gpx(2) });
    const refused = await world.call('POST', '/v1/rooms', {
      token: rider.token,
      body: publicRoomBody(world, 30, { gpx: gpx(3) }),
    });
    expect(codeOf(refused.body)).toBe('room_limit_reached');
  });

  it('limits nothing when it is unset', async () => {
    world = await startIdentityInstance();
    const rider = await riderIn(world, await testDevice());
    for (const n of [1, 2, 3]) await madeRoom(world, rider.token, { gpx: gpx(n) });
  });
});
