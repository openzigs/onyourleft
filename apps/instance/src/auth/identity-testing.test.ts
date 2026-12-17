// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The test world's database (#3943): a world's file starts as the one
 * migrated copy of its process, and a world that asks to migrate its own file
 * does. Read through the file's bytes, where Kysely's migration ledger keeps
 * the wall-clock stamp of each migration it applied.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  migratedDatabase,
  startIdentityInstance,
  testDevice,
  type IdentityInstance,
} from './identity-testing.ts';

const worlds: IdentityInstance[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const world of worlds.splice(0)) await world.close();
});

/** A moment no copy was migrated at: the stamp a world migrated here carries. */
const WORLD_START = '2026-12-01T10:21:50.015Z';

/** Every migration ledger stamp in a database's bytes. */
function stamps(bytes: string): Set<string> {
  return new Set(bytes.match(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g) ?? []);
}

async function worldAtWorldStart(
  options: Parameters<typeof startIdentityInstance>[0] = {},
): Promise<IdentityInstance> {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(WORLD_START) });
  const world = await startIdentityInstance(options).finally(() => vi.useRealTimers());
  worlds.push(world);
  return world;
}

describe('a world’s database — #3943', () => {
  it('starts as the migrated copy, whose ledger was stamped before the world began', async () => {
    const copied = stamps(Buffer.from(await migratedDatabase()).toString('latin1'));
    // The control: the copy carries its own migrations' stamps, none of them the world's.
    expect(copied.size).toBeGreaterThan(0);
    expect(copied.has(WORLD_START)).toBe(false);

    const world = await worldAtWorldStart();
    const held = stamps(await world.databaseBytes());
    expect(held.has(WORLD_START)).toBe(false);
    for (const stamp of copied) expect(held.has(stamp)).toBe(true);
  });

  it('migrates its own empty file at its start when asked to', async () => {
    const world = await worldAtWorldStart({ migrateHere: true });
    expect(stamps(await world.databaseBytes()).has(WORLD_START)).toBe(true);
  });

  it('answers on a copied file as on one it migrated: a rider signs in to each, and reads it back', async () => {
    for (const world of [
      await worldAtWorldStart(),
      await worldAtWorldStart({ migrateHere: true }),
    ]) {
      const session = await world.signIn(await testDevice());
      expect(session.status).toBe(200);
      const devices = await world.call('GET', '/v1/auth/devices', {
        token: session.body.sessionToken as string,
      });
      expect(devices.status).toBe(200);
    }
  });

  it('is the same store unsynced (#4485): migrated here when asked, and what it writes a fresh read sees', async () => {
    const world = await worldAtWorldStart({ unsynced: true, migrateHere: true });
    expect(stamps(await world.databaseBytes()).has(WORLD_START)).toBe(true);
    const session = await world.signIn(await testDevice());
    expect(session.status).toBe(200);
    const athleteId = session.body.athleteId as string;
    expect(await world.freshRead((store) => store.getAthlete(athleteId))).toMatchObject({
      id: athleteId,
    });
  });
});
