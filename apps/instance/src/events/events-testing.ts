// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the tests of upcoming group rides share (#5129). Test support, never
 * shipped: nothing under `src/` but a test imports it.
 */

import { testDevice, type IdentityInstance } from '../auth/identity-testing.ts';
import { NO_LEGAL_SETTINGS } from '../legal.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import type { PlannedEvent } from '../store/sql-store.ts';

/** The options of a world whose operator turned events on, and nothing else. */
export const EVENTS_ON = {
  config: { legal: { ...NO_LEGAL_SETTINGS, events: true }, eventJoins: true },
} as const;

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

/** Every row of every table, on a connection the instance never used. */
export function everyRow(path: string): string {
  const database = openDatabase(path);
  try {
    const tables = (
      database
        .prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
        .all() as { name: string }[]
    ).map((row) => row.name);
    if (!tables.includes('sealed_replay')) throw new Error('that is not the instance’s database');
    return JSON.stringify(
      tables.map((table) => [table, database.prepare(`SELECT * FROM "${table}"`).all()]),
      (_, value: unknown) =>
        value instanceof Uint8Array ? Buffer.from(value).toString('hex') : value,
    );
  } finally {
    database.close();
  }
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
  joinEvent: async (world) => {
    await put(world, 'a3'.repeat(16));
    return world.request('POST', `/v1/events/${'a3'.repeat(16)}/join`, {
      token: await tokenIn(world, { confirmsAdult: true }),
    });
  },
};

async function put(world: IdentityInstance, id: string): Promise<void> {
  const now = Math.floor(world.clock.ms / 1000);
  await world.freshRead((store) =>
    store.putEvent(eventFixture({ id, startsAt: now + 600, endsAt: now + 4_200 })),
  );
}

async function tokenIn(
  world: IdentityInstance,
  extra: Record<string, unknown> = {},
): Promise<string> {
  return (await world.signIn(await testDevice(), extra)).body.sessionToken as string;
}
