// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Blocking a rider from a race's result — #1516**, through the real handler
 * and listener. The app never holds another rider's athlete id, so it blocks
 * by the ROW the result names a rider on: `POST /v1/rooms/{roomId}/blocks`.
 *
 * Every block is read back the two ways a real consumer reads it: the
 * blocker's own `GET /v1/blocks/handles`, and the result itself, where a block
 * between two riders, either way, takes each one's name off the other's row.
 *
 * A row the result does not name to the caller — their own, an erased
 * rider's, one who blocked them — blocks nobody. And a block made by row is
 * listed, exported and undone by its handle and the name shown: `GET
 * /v1/blocks` and the export's `blockedAthleteId` carry only an id the caller
 * gave.
 */

import { afterEach, describe, expect, it } from 'vitest';

import {
  startIdentityInstance,
  testDevice,
  type IdentityInstance,
} from '../auth/identity-testing.ts';
import { ROOM_REPORT_REASONS } from '../moderation/moderation.ts';
import { madeRoom, riderIn } from './rooms-testing.ts';

let world: IdentityInstance | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
});

type Rider = Awaited<ReturnType<typeof riderIn>>;

const NAMES = ['Anna', 'Bea', 'Cat'] as const;

/** Three riders, named, who finished a race in that order; and a fourth who never rode it. */
async function finishedRace(finished = true) {
  world = await startIdentityInstance();
  const w = world;
  const riders: Rider[] = [];
  for (const name of NAMES) {
    const each = await riderIn(w, await testDevice());
    const named = await w.call('POST', '/v1/auth/display-name', {
      token: each.token,
      body: { displayName: name },
    });
    expect(named.status).toBeLessThan(300);
    riders.push(each);
  }
  const [anna, bea, cat] = riders as [Rider, Rider, Rider];
  const outsider = await riderIn(w, await testDevice());
  const room = await madeRoom(w, anna.token);
  await w.freshRead(async (store) => {
    for (const [index, each] of riders.entries()) {
      await store.putResult({
        roomId: room.roomId,
        athleteId: each.athleteId,
        finishMs: 600_000 + index * 1_000,
        flags: 0,
        place: index + 1,
        wattsPerKilogram: 4,
        flaggedDurationsSeconds: [],
      });
    }
    if (finished) await store.markRaceFinished(room.roomId, 1_790_000_100);
  });
  const block = (rider: Rider, row: unknown) =>
    w.call('POST', `/v1/rooms/${room.roomId}/blocks`, { token: rider.token, body: { row } });
  /** The names a rider's own list of blocks shows, newest first. */
  const blocks = async (rider: Rider) =>
    (
      (await w.call('GET', '/v1/blocks/handles', { token: rider.token })).body as {
        blocks: { name: string | null }[];
      }
    ).blocks.map((each) => each.name);
  /** The ids `GET /v1/blocks` lists. */
  const ids = async (rider: Rider) =>
    ((await w.call('GET', '/v1/blocks', { token: rider.token })).body as { athleteIds: string[] })
      .athleteIds;
  const names = async (rider: Rider) =>
    (
      (await w.call('GET', `/v1/rooms/${room.roomId}/results`, { token: rider.token })).body as {
        rows: { displayName: string | null }[];
      }
    ).rows.map((row) => row.displayName);
  return { w, anna, bea, cat, outsider, room, block, blocks, ids, names };
}

describe('blocking a rider from a race’s result — #1516', () => {
  it('blocks the rider on a named row: the blocker’s own block, and each name off the other’s result', async () => {
    const { anna, bea, cat, block, blocks, names } = await finishedRace();
    expect(await names(bea)).toEqual(['Anna', 'Bea', 'Cat']);

    const blocked = await block(bea, 1);
    expect(blocked.status).toBe(204);
    // The answer names nobody.
    expect(blocked.body).toBeNull();
    expect(await blocks(bea)).toEqual(['Anna']);
    // A block is the blocker's own: Anna has none, and Cat is untouched.
    expect(await blocks(anna)).toEqual([]);
    expect(await blocks(cat)).toEqual([]);
    // Either way, neither is named to the other; Cat still sees both.
    expect(await names(bea)).toEqual([null, 'Bea', 'Cat']);
    expect(await names(anna)).toEqual(['Anna', null, 'Cat']);
    expect(await names(cat)).toEqual(['Anna', 'Bea', 'Cat']);
  });

  it('blocks nobody from a row the result does not name to the caller, so it hands over no athlete id', async () => {
    const { w, bea, cat, block, blocks, names } = await finishedRace();
    // Cat blocks Bea by id: Bea now sees Cat's row as "a rider".
    expect((await w.call('POST', `/v1/blocks/${bea.athleteId}`, { token: cat.token })).status).toBe(
      204,
    );
    expect(await names(bea)).toEqual(['Anna', 'Bea', null]);
    // Bea "blocks" that row: the same answer as any block, and nothing kept.
    expect((await block(bea, 3)).status).toBe(204);
    expect(await blocks(bea)).toEqual([]);
    // Her own row blocks nobody either.
    expect((await block(bea, 2)).status).toBe(204);
    expect(await blocks(bea)).toEqual([]);
  });

  it('is not_found, and blocks nobody, for a row out of range, a stranger, or a race not yet over', async () => {
    const { bea, outsider, block, blocks } = await finishedRace();
    for (const row of [0, 4, -1, 1.5, '1']) {
      expect((await block(bea, row)).status, String(row)).not.toBe(204);
    }
    expect(await blocks(bea)).toEqual([]);
    // Not a rider in the race: the same as a race that does not exist.
    expect((await block(outsider, 1)).status).toBe(404);
    expect(await blocks(outsider)).toEqual([]);
  });

  it('is not_found while the race is still being ridden (ADR 0028 D-7.7)', async () => {
    const { bea, block, blocks } = await finishedRace(false);
    expect((await block(bea, 1)).status).toBe(404);
    expect(await blocks(bea)).toEqual([]);
  });
});

/**
 * **Seeing and undoing those blocks — #1529**: the app never holds another
 * rider's athlete id, so it reads its blocks from `GET /v1/blocks/handles`,
 * each by an opaque handle and the name the result showed it, and undoes one
 * with `DELETE /v1/blocks/handles/{handle}`. Read back through the result
 * itself, where the names come back, and the blocker's own list.
 */
describe('seeing and undoing a block made from a race’s result — #1529', () => {
  type Held = { handle: string; name: string | null; blockedAt: number };
  const handles = async (w: IdentityInstance, rider: Rider): Promise<Held[]> => {
    const answer = await w.call('GET', '/v1/blocks/handles', { token: rider.token });
    expect(answer.status).toBe(200);
    return (answer.body as { blocks: Held[] }).blocks;
  };
  const unblock = (w: IdentityInstance, rider: Rider, handle: string) =>
    w.call('DELETE', `/v1/blocks/handles/${handle}`, { token: rider.token });

  it('lists the block by the name the row showed and a handle, never an athlete id', async () => {
    const { w, anna, bea, block } = await finishedRace();
    expect((await block(bea, 1)).status).toBe(204);
    const held = await handles(w, bea);
    expect(held).toEqual([
      {
        handle: expect.stringMatching(/^[0-9a-f]{32}$/) as unknown,
        name: 'Anna',
        blockedAt: expect.any(Number) as unknown,
      },
    ]);
    // Nothing in the answer is Anna's id.
    expect(JSON.stringify(held)).not.toContain(anna.athleteId);
    expect(await handles(w, anna)).toEqual([]);
  });

  it('lists a block made by id with no name: a name is kept only from a row the caller was shown', async () => {
    const { w, bea, cat } = await finishedRace();
    expect((await w.call('POST', `/v1/blocks/${bea.athleteId}`, { token: cat.token })).status).toBe(
      204,
    );
    expect((await handles(w, cat)).map((each) => each.name)).toEqual([null]);
  });

  it('undoes the block by its handle: the names come back on the result, and the list is empty', async () => {
    const { w, bea, anna, block, blocks, names } = await finishedRace();
    await block(bea, 1);
    const [held] = await handles(w, bea);
    expect((await unblock(w, bea, held?.handle ?? '')).status).toBe(204);
    expect(await handles(w, bea)).toEqual([]);
    expect(await blocks(bea)).toEqual([]);
    expect(await names(bea)).toEqual(['Anna', 'Bea', 'Cat']);
    expect(await names(anna)).toEqual(['Anna', 'Bea', 'Cat']);
  });

  it('undoes nothing for another rider’s handle, or one that is not a handle, and answers the same', async () => {
    const { w, bea, anna, cat, block, names } = await finishedRace();
    await block(bea, 1);
    const [held] = await handles(w, bea);
    for (const [rider, handle] of [
      [anna, held?.handle ?? ''],
      [cat, held?.handle ?? ''],
      [bea, '0'.repeat(32)],
      [bea, 'not-a-handle'],
    ] as const) {
      expect((await unblock(w, rider, handle)).status).toBe(204);
    }
    expect((await handles(w, bea)).map((each) => each.name)).toEqual(['Anna']);
    expect(await names(anna)).toEqual(['Anna', null, 'Cat']);
  });
});

/**
 * **What a block made by row carries back**: its handle and the name shown.
 * Every read a rider has of their own blocks is made here through the real
 * routes, and an id is in one only if the rider gave it.
 */
describe('a block made by row, in every read the blocker has of it', () => {
  type Exported = {
    blocks: {
      handle: string;
      name: string | null;
      blockedAthleteId: string | null;
      createdAt: number;
    }[];
  };
  const exported = async (w: IdentityInstance, rider: Rider): Promise<Exported> => {
    const answer = await w.call('GET', '/v1/account/export', { token: rider.token });
    expect(answer.status).toBe(200);
    return answer.body as Exported;
  };

  it('carries no athlete id: not in the list of ids, the list of handles or the account export', async () => {
    const { w, anna, bea, block, ids } = await finishedRace();
    expect((await block(bea, 1)).status).toBe(204);
    expect(await ids(bea)).toEqual([]);
    for (const path of ['/v1/blocks', '/v1/blocks/handles', '/v1/account/export']) {
      const answer = await w.call('GET', path, { token: bea.token });
      expect(answer.status, path).toBe(200);
      expect(JSON.stringify(answer.body), path).not.toContain(anna.athleteId);
    }
    // The export says whom by the same handle and name the app lists it by.
    const [held] = (
      (await w.call('GET', '/v1/blocks/handles', { token: bea.token })).body as {
        blocks: { handle: string }[];
      }
    ).blocks;
    expect((await exported(w, bea)).blocks).toEqual([
      {
        handle: held?.handle,
        name: 'Anna',
        blockedAthleteId: null,
        createdAt: expect.any(Number) as unknown,
      },
    ]);
  });

  it('still carries none once the blocked rider erased their account and the name is gone', async () => {
    const { w, anna, bea, block, blocks, ids } = await finishedRace();
    await block(bea, 1);
    await w.freshRead((store) => store.eraseAthlete(anna.athleteId));
    expect(await blocks(bea)).toEqual([null]);
    expect(await ids(bea)).toEqual([]);
    expect(JSON.stringify(await exported(w, bea))).not.toContain(anna.athleteId);
  });

  it('carries the id of a block made by id, in both, beside one made by row', async () => {
    const { w, bea, cat, block, blocks, ids } = await finishedRace();
    await w.call('POST', `/v1/blocks/${cat.athleteId}`, { token: bea.token });
    await block(bea, 1);
    expect(await ids(bea)).toEqual([cat.athleteId]);
    expect([...(await blocks(bea))].sort()).toEqual(['Anna', null].sort());
    const held = (await exported(w, bea)).blocks;
    expect(new Map(held.map((each) => [each.name, each.blockedAthleteId]))).toEqual(
      new Map([
        ['Anna', null],
        [null, cat.athleteId],
      ]),
    );
  });

  it('lists the id once the rider gives it, keeps the one block with its handle and name, and undoes it by id', async () => {
    const { w, anna, bea, block, blocks, ids, names } = await finishedRace();
    await block(bea, 1);
    const [before] = (await exported(w, bea)).blocks;
    const byId = `/v1/blocks/${anna.athleteId}`;
    expect((await w.call('POST', byId, { token: bea.token })).status).toBe(204);
    expect(await ids(bea)).toEqual([anna.athleteId]);
    expect((await exported(w, bea)).blocks).toEqual([
      { ...before, blockedAthleteId: anna.athleteId },
    ]);
    expect((await w.call('DELETE', byId, { token: bea.token })).status).toBe(204);
    expect(await blocks(bea)).toEqual([]);
    expect(await names(bea)).toEqual(['Anna', 'Bea', 'Cat']);
  });
});

/** The same rule for a report made by SEAT (#789), beside one made by id (#83). */
describe('a report made by seat, in the reporter’s export', () => {
  it('names the room and never whom; a report made by id carries the id given', async () => {
    const seats = new Map<number, string>();
    world = await startIdentityInstance({
      probes: {
        ready: () => Promise.reject(new Error('not asked')),
        startRoom: () => Promise.resolve('not_found'),
        seatOf: (_roomId, riderId) => {
          const athleteId = seats.get(riderId);
          return Promise.resolve(athleteId === undefined ? undefined : { athleteId, tick: 42 });
        },
      },
    });
    const w = world;
    const anna = await riderIn(w, await testDevice());
    const bea = await riderIn(w, await testDevice());
    const cat = await riderIn(w, await testDevice());
    // A group ride: it names nobody to anybody.
    const room = await madeRoom(w, bea.token, { kind: 'group' });
    seats.set(2, anna.athleteId);

    const bySeat = await w.call('POST', `/v1/rooms/${room.roomId}/reports`, {
      token: bea.token,
      body: { riderId: 2, reason: 'cheating' },
    });
    expect(bySeat.status).toBe(204);
    const byId = await w.call('POST', '/v1/reports', {
      token: bea.token,
      body: { athleteId: cat.athleteId, reason: 'Abusive display name' },
    });
    expect(byId.status).toBe(204);

    const exported = await w.call('GET', '/v1/account/export', { token: bea.token });
    expect(exported.status).toBe(200);
    expect((exported.body as { reports: unknown }).reports).toEqual([
      {
        targetAthleteId: null,
        roomId: room.roomId,
        reason: ROOM_REPORT_REASONS.cheating,
        createdAt: expect.any(Number) as unknown,
      },
      {
        targetAthleteId: cat.athleteId,
        roomId: null,
        reason: 'Abusive display name',
        createdAt: expect.any(Number) as unknown,
      },
    ]);
    expect(JSON.stringify(exported.body)).not.toContain(anna.athleteId);
    // The moderators' queue still says whom, for both.
    expect(
      (await w.freshRead((store) => store.listOpenReports())).map((each) => each.targetAthleteId),
    ).toEqual([anna.athleteId, cat.athleteId]);
  });
});
