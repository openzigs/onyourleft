// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the tests of upcoming group rides share (#5129). Test support, never
 * shipped: nothing under `src/` but a test imports it.
 */

import { testDevice, type IdentityInstance } from '../auth/identity-testing.ts';
import { NO_LEGAL_SETTINGS } from '../legal.ts';
import type { PlannedEvent } from '../store/sql-store.ts';

/** The options of a world whose operator turned events on, and nothing else. */
export const EVENTS_ON = { config: { legal: { ...NO_LEGAL_SETTINGS, events: true } } } as const;

/** Unix seconds: the world's clock as it starts (`identity-testing.ts`). */
export const WORLD_STARTS = 1_790_000_000;

/** A course's figures, in the shape of one line of `apps/web/event-courses.json`. */
export const COURSE = {
  course: 'circuit:fixture',
  routeSha256: 'c5'.repeat(32),
  loop: true,
  lengthMetres: 4_000.125,
  climbMetres: 20,
  grades: [
    [0, 0],
    [1_000, 2],
    [2_000, -1],
  ],
} as const;

/** An event an hour from the world's start, for an hour. */
export function eventFixture(overrides: Partial<PlannedEvent> = {}): PlannedEvent {
  return {
    id: 'e1'.repeat(16),
    name: 'Tuesday steady',
    kind: 'ride',
    state: 'planned',
    startsAt: WORLD_STARTS + 3_600,
    endsAt: WORLD_STARTS + 7_200,
    laps: null,
    minutes: 60,
    ...COURSE,
    seats: 30,
    drafting: true,
    createdAt: WORLD_STARTS - 60,
    ...overrides,
  };
}

/** A successful call of each event route, for `openapi.test.ts`. */
export const EVENT_HAPPY_CALLS: Readonly<
  Record<string, (world: IdentityInstance) => Promise<Response>>
> = {
  listEvents: async (world) => {
    await put(world, 'a1'.repeat(16));
    return world.request('GET', '/v1/events', { token: await tokenIn(world) });
  },
  getEvent: async (world) => {
    await put(world, 'a2'.repeat(16));
    return world.request('GET', `/v1/events/${'a2'.repeat(16)}`, { token: await tokenIn(world) });
  },
};

async function put(world: IdentityInstance, id: string): Promise<void> {
  const now = Math.floor(world.clock.ms / 1000);
  await world.freshRead((store) =>
    store.putEvent(eventFixture({ id, startsAt: now + 600, endsAt: now + 4_200 })),
  );
}

async function tokenIn(world: IdentityInstance): Promise<string> {
  return (await world.signIn(await testDevice())).body.sessionToken as string;
}
