// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Reports, the moderators' actions and the audit log (#83), through the real
 * listener and a real SQLite file. Every claim about what is stored is read
 * back through a SECOND store on the same file.
 */

import { ROOM_REPORTER } from '@onyourleft/domain';
import { afterEach, describe, expect, it } from 'vitest';

import { appliedMigrations, migrateDownOne, migrateToLatest } from '../store/migrate.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import { openKysely } from '../store/open-sql-store.ts';
import {
  createModeration,
  DEFAULT_MODERATION_LIMITS,
  flagReason,
  MAXIMUM_BLOCKS,
} from './moderation.ts';
import {
  codeOf,
  startModerationWorld,
  startSoleModeratorWorld,
  TEST_STATEMENT,
  type ModerationWorld,
  type SoleModeratorWorld,
} from './moderation-testing.ts';
import { wholeModerationLog } from '../store/testing/index.ts';

let world: SoleModeratorWorld | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
});

async function start(): Promise<ModerationWorld> {
  const started = await startModerationWorld();
  world = started;
  return started;
}

const seconds = (w: SoleModeratorWorld): number => Math.floor(w.clock.ms / 1000);

describe('blocking (#83)', () => {
  it('lists the caller’s own blocks, and an unblock gives the other rider back', async () => {
    const w = await start();
    const anna = await w.rider('Anna');
    const bea = await w.rider('Bea');
    expect((await w.as(anna, 'POST', `/v1/blocks/${bea.athleteId}`)).status).toBe(204);
    expect((await w.as(anna, 'POST', `/v1/blocks/${bea.athleteId}`)).status).toBe(204);
    expect((await w.as(anna, 'GET', '/v1/blocks')).body).toEqual({ athleteIds: [bea.athleteId] });
    expect((await w.as(bea, 'GET', '/v1/blocks')).body).toEqual({ athleteIds: [] });
    expect((await w.as(bea, 'GET', `/v1/athletes/${anna.athleteId}`)).status).toBe(404);

    // Bea cannot lift Anna's block: only the blocker's own row is deleted.
    expect((await w.as(bea, 'DELETE', `/v1/blocks/${anna.athleteId}`)).status).toBe(204);
    expect((await w.as(bea, 'GET', `/v1/athletes/${anna.athleteId}`)).status).toBe(404);

    expect((await w.as(anna, 'DELETE', `/v1/blocks/${bea.athleteId}`)).status).toBe(204);
    expect((await w.as(bea, 'GET', `/v1/athletes/${anna.athleteId}`)).body).toEqual({
      athleteId: anna.athleteId,
      displayName: 'Anna',
    });
    expect(await w.freshRead((store) => store.listBlocks(anna.athleteId))).toEqual([]);
  });

  it('keeps another rider’s block of an erased athlete, as a block of nobody is kept (#899)', async () => {
    const w = await start();
    const anna = await w.rider();
    const bea = await w.rider();
    await w.as(anna, 'POST', `/v1/blocks/${bea.athleteId}`);
    await w.freshRead((store) => store.eraseAthlete(bea.athleteId));
    expect(await w.freshRead((store) => store.getAthlete(bea.athleteId))).toBeUndefined();
    expect((await w.as(anna, 'GET', '/v1/blocks')).body).toEqual({ athleteIds: [bea.athleteId] });
  });

  it('is stored on the instance, read back through a fresh connection', async () => {
    const w = await start();
    const anna = await w.rider();
    const bea = await w.rider();
    await w.as(anna, 'POST', `/v1/blocks/${bea.athleteId}`);
    expect(
      await w.freshRead(
        async (store) => (await store.sight(bea.athleteId, anna.athleteId))?.blocked,
      ),
    ).toBe(true);
  });
});

describe('blocks of anybody, bounded (#891)', () => {
  it('stores a block of an id nobody holds, and lists it back', async () => {
    const w = await start();
    const anna = await w.rider();
    const nobody = 'e'.repeat(32);
    expect((await w.as(anna, 'POST', `/v1/blocks/${nobody}`)).status).toBe(204);
    expect(await w.freshRead((store) => store.listBlocks(anna.athleteId))).toEqual([
      expect.objectContaining({ blockedAthleteId: nobody }),
    ]);
  });

  it(`holds an account to ${String(MAXIMUM_BLOCKS)} blocks, counting only its own`, async () => {
    const w = await start();
    const anna = await w.rider();
    const bea = await w.rider();
    const ids = Array.from({ length: MAXIMUM_BLOCKS }, (_, each) =>
      each.toString(16).padStart(32, '0'),
    );
    await w.freshRead(async (store) => {
      for (const id of ids) await store.putBlock(anna.athleteId, id, 1);
    });
    const over = await w.as(anna, 'POST', `/v1/blocks/${'e'.repeat(32)}`);
    expect(over.status).toBe(400);
    expect(codeOf(over.body)).toBe('validation_failed');
    // Blocking one already held is not a new row, and is answered as before.
    expect((await w.as(anna, 'POST', `/v1/blocks/${ids[0]!}`)).status).toBe(204);
    expect(await w.freshRead((store) => store.listBlocks(anna.athleteId))).toHaveLength(
      MAXIMUM_BLOCKS,
    );
    // Another rider's allowance is their own.
    expect((await w.as(bea, 'POST', `/v1/blocks/${'e'.repeat(32)}`)).status).toBe(204);
  });

  it('takes the id of a block made by row at the limit, and counts that block once', async () => {
    const w = await start();
    const anna = await w.rider();
    const bea = await w.rider('Bea');
    await w.freshRead(async (store) => {
      for (let each = 1; each < MAXIMUM_BLOCKS; each += 1) {
        await store.putBlock(anna.athleteId, each.toString(16).padStart(32, '0'), 1);
      }
      await store.putBlock(anna.athleteId, bea.athleteId, 2, 'Bea');
    });
    const ids = async () =>
      ((await w.as(anna, 'GET', '/v1/blocks')).body as { athleteIds: string[] }).athleteIds;
    const handles = async () =>
      ((await w.as(anna, 'GET', '/v1/blocks/handles')).body as { blocks: unknown[] }).blocks;
    const before = await handles();
    expect(before).toHaveLength(MAXIMUM_BLOCKS);
    expect(await ids()).not.toContain(bea.athleteId);

    expect((await w.as(anna, 'POST', `/v1/blocks/${bea.athleteId}`)).status).toBe(204);
    expect(await ids()).toContain(bea.athleteId);
    // The same blocks, each with its handle, name and time: none added, none replaced.
    expect(await handles()).toEqual(before);
    // The limit is where it was: a new one is refused, and fits once one is undone.
    const another = `/v1/blocks/${'e'.repeat(32)}`;
    expect((await w.as(anna, 'POST', another)).status).toBe(400);
    expect((await w.as(anna, 'DELETE', `/v1/blocks/${bea.athleteId}`)).status).toBe(204);
    expect((await w.as(anna, 'POST', another)).status).toBe(204);
    expect(await handles()).toHaveLength(MAXIMUM_BLOCKS);
  });
});

describe('blocks held since before migration 0070', () => {
  it('still hold, are listed and exported by handle alone, and are undone by handle or by id', async () => {
    const w = await start();
    const anna = await w.rider();
    const bea = await w.rider('Bea');
    const cat = await w.rider('Cat');
    // The world's own file, back to the schema before 0070, given two blocks
    // as it held them, one with a name and one without, and migrated again.
    const db = openKysely(w.path) as unknown as Parameters<typeof migrateDownOne>[0];
    try {
      while ((await appliedMigrations(db)).includes('0070-block-by-id')) await migrateDownOne(db);
      const database = openDatabase(w.path);
      try {
        const insert = database.prepare(
          'INSERT INTO block (athlete_id, blocked_athlete_id, created_at, shown_name) VALUES (?, ?, ?, ?)',
        );
        insert.run(anna.athleteId, bea.athleteId, 20, 'Bea');
        insert.run(anna.athleteId, cat.athleteId, 10, null);
      } finally {
        database.close();
      }
      await migrateToLatest(db);
    } finally {
      await db.destroy();
    }
    const handles = async () =>
      (
        (await w.as(anna, 'GET', '/v1/blocks/handles')).body as {
          blocks: { handle: string; name: string | null; blockedAt: number }[];
        }
      ).blocks;
    const sees = async (other: { athleteId: string }) =>
      (await w.as(anna, 'GET', `/v1/athletes/${other.athleteId}`)).status;

    expect((await w.as(anna, 'GET', '/v1/blocks')).body).toEqual({ athleteIds: [] });
    const held = await handles();
    expect(held.map(({ name, blockedAt }) => [name, blockedAt])).toEqual([
      ['Bea', 20],
      [null, 10],
    ]);
    const exported = await w.as(anna, 'GET', '/v1/account/export');
    expect(exported.status).toBe(200);
    expect((exported.body as { blocks: unknown }).blocks).toEqual(
      held.map(({ handle, name, blockedAt }) => ({
        handle,
        name,
        blockedAthleteId: null,
        createdAt: blockedAt,
      })),
    );
    expect([await sees(bea), await sees(cat)]).toEqual([404, 404]);

    const byHandle = `/v1/blocks/handles/${held[0]?.handle ?? ''}`;
    expect((await w.as(anna, 'DELETE', byHandle)).status).toBe(204);
    expect(await handles()).toEqual([held[1]]);
    expect([await sees(bea), await sees(cat)]).toEqual([200, 404]);
    expect((await w.as(anna, 'DELETE', `/v1/blocks/${cat.athleteId}`)).status).toBe(204);
    expect(await handles()).toEqual([]);
    expect(await sees(cat)).toBe(200);
  });
});

describe('reports (#83)', () => {
  it('capture the reporter, the target, the reason and the time', async () => {
    const w = await start();
    const anna = await w.rider();
    const bea = await w.rider();
    const answer = await w.as(anna, 'POST', '/v1/reports', {
      athleteId: bea.athleteId,
      reason: '  Abusive display name  ',
    });
    expect(answer.status).toBe(204);
    const [report, ...rest] = await w.freshRead((store) => store.listReports(anna.athleteId));
    expect(rest).toEqual([]);
    expect(report).toMatchObject({
      athleteId: anna.athleteId,
      targetAthleteId: bea.athleteId,
      reason: 'Abusive display name',
      createdAt: seconds(w),
      closedAt: null,
    });
  });

  it(`are rate-limited per reporter: ${String(DEFAULT_MODERATION_LIMITS.reportsPerWindow)} an hour`, async () => {
    const w = await start();
    const anna = await w.rider();
    const bea = await w.rider();
    const cat = await w.rider();
    const report = (from: typeof anna) =>
      w.as(from, 'POST', '/v1/reports', { athleteId: bea.athleteId, reason: 'Spam' });
    for (let each = 0; each < DEFAULT_MODERATION_LIMITS.reportsPerWindow; each += 1) {
      expect((await report(anna)).status, `report ${String(each + 1)}`).toBe(204);
    }
    const over = await report(anna);
    expect(over.status).toBe(429);
    expect(codeOf(over.body)).toBe('rate_limited');
    expect((await w.freshRead((store) => store.listReports(anna.athleteId))).length).toBe(
      DEFAULT_MODERATION_LIMITS.reportsPerWindow,
    );
    // Another reporter has an allowance of their own.
    expect((await report(cat)).status).toBe(204);
    // And the window moves on.
    w.clock.ms += DEFAULT_MODERATION_LIMITS.reportWindowSeconds * 1000;
    expect((await report(anna)).status).toBe(204);
  });

  it('stores a report about nobody closed, so it spends the allowance and never reaches the queue (#891)', async () => {
    const w = await start();
    const anna = await w.rider();
    const nobody = 'e'.repeat(32);
    expect(
      (await w.as(anna, 'POST', '/v1/reports', { athleteId: nobody, reason: 'Spam' })).status,
    ).toBe(204);
    expect(await w.freshRead((store) => store.listReports(anna.athleteId))).toEqual([
      expect.objectContaining({
        targetAthleteId: nobody,
        closedAt: seconds(w),
        closedByAthleteId: null,
        outcome: 'no_such_athlete',
      }),
    ]);
    expect(await w.freshRead((store) => store.listOpenReports())).toEqual([]);
  });

  it('refuses a report with no reason, naming the field and not echoing the value', async () => {
    const w = await start();
    const anna = await w.rider();
    const answer = await w.as(anna, 'POST', '/v1/reports', { athleteId: 'someone', reason: '  ' });
    expect(answer.status).toBe(400);
    expect(JSON.stringify(answer.body)).toContain('"field":"reason"');
  });

  it('reach the moderators’ queue — the owner’s and the deputy’s — and nobody else’s', async () => {
    const w = await start();
    const anna = await w.rider();
    const bea = await w.rider();
    await w.as(anna, 'POST', '/v1/reports', { athleteId: bea.athleteId, reason: 'Spam' });
    for (const moderator of [w.owner, w.deputy]) {
      const queue = await w.as(moderator, 'GET', '/v1/moderation/reports');
      expect(queue.status).toBe(200);
      expect(queue.body).toEqual({
        soleModerator: false,
        reports: [
          {
            reportId: expect.any(Number) as number,
            reporterAthleteId: anna.athleteId,
            targetAthleteId: bea.athleteId,
            reason: 'Spam',
            createdAt: seconds(w),
            roomId: null,
            roomTick: null,
            flag: null,
          },
        ],
      });
    }
    expect((await w.as(anna, 'GET', '/v1/moderation/reports')).status).toBe(404);
  });
});

/**
 * **v0.11.0's row check for the queue of reports**: every condition of that
 * tag's `apps/web/src/instance/moderation-port.ts` (§`reportFrom`, §`roomOf`,
 * §`flagOf` and what they call), its small helpers gathered here. v0.9.0 and
 * v0.10.0 have the same. It is a
 * fixture of a release: never change it to follow the app. One `undefined` row
 * left that release's whole Moderation screen with nothing to show.
 */
function reportFromV0110(value: unknown): Record<string, unknown> | undefined {
  const record = (each: unknown): Record<string, unknown> | undefined =>
    typeof each === 'object' && each !== null && !Array.isArray(each)
      ? (each as Record<string, unknown>)
      : undefined;
  const whole = (each: unknown, least: number): each is number =>
    typeof each === 'number' && Number.isSafeInteger(each) && each >= least;
  const isId = (each: unknown): each is string =>
    typeof each === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(each);
  const roomOf = ({ roomId, roomTick }: Record<string, unknown>) => {
    if (roomId === undefined || roomId === null) {
      return roomTick === undefined || roomTick === null ? null : undefined;
    }
    return isId(roomId) && whole(roomTick, 0) ? { roomId, tick: roomTick } : undefined;
  };
  const flagOf = (each: unknown) => {
    if (each === undefined || each === null) return null;
    const flag = record(each);
    const ceiling = flag?.ceilingWattsPerKilogram;
    return whole(flag?.durationSeconds, 1) &&
      typeof ceiling === 'number' &&
      Number.isFinite(ceiling) &&
      ceiling > 0
      ? { durationSeconds: flag.durationSeconds, ceilingWattsPerKilogram: ceiling }
      : undefined;
  };
  const row = record(value);
  if (
    row === undefined ||
    !whole(row.reportId, 1) ||
    !(row.reporterAthleteId === null || isId(row.reporterAthleteId)) ||
    !isId(row.targetAthleteId) ||
    typeof row.reason !== 'string' ||
    [...row.reason.trim()].length > 1000 ||
    !whole(row.createdAt, 0)
  ) {
    return undefined;
  }
  const room = roomOf(row);
  const flag = flagOf(row.flag);
  if (room === undefined || flag === undefined) return undefined;
  if (row.reporterAthleteId === null && (flag === null || room === null)) return undefined;
  return {
    reporterAthleteId: row.reporterAthleteId,
    targetAthleteId: row.targetAthleteId,
    reason: row.reason.trim(),
    ...(room === null ? {} : { room }),
    ...(flag === null ? {} : { flag }),
  };
}

describe('the queues as the released apps read them (#5309)', () => {
  it('answers a room’s report about an erased account in a shape v0.11.0 accepts, beside the rest of the queues', async () => {
    const w = await startModerationWorld({ registration: 'approval' });
    world = w;
    const joined = async (name: string) => {
      const rider = await w.rider(name);
      const path = `/v1/moderation/registrations/${rider.athleteId}/approve`;
      expect((await w.as(w.owner, 'POST', path, { reason: 'Known' })).status).toBe(200);
      return rider;
    };
    const anna = await joined('Anna');
    const bea = await joined('Bea');
    const waiting = await w.rider('Waiting');
    await w.as(anna, 'POST', '/v1/reports', { athleteId: bea.athleteId, reason: 'Spam' });
    const flag = { durationSeconds: 5, ceilingWattsPerKilogram: 18 };
    const gone = await joined('Gone');
    await w.freshRead(async (store) => {
      for (const { athleteId } of [bea, gone]) {
        await store.putReport({
          athleteId: null,
          targetAthleteId: athleteId,
          reason: flagReason(flag),
          createdAt: seconds(w),
          roomId: 'room-1',
          roomTick: 12,
          flag,
        });
      }
      await store.eraseAthlete(gone.athleteId);
      await store.putNotice({
        receivedAt: seconds(w),
        kind: 'illegal_content',
        explanation: 'Seen',
        items: [],
        location: 'Seen',
        notifierName: null,
        notifierEmail: null,
        bonaFide: false,
      });
    });
    const hidden = await w.as(
      w.owner,
      'POST',
      `/v1/moderation/athletes/${bea.athleteId}/hide-display-name`,
      { reason: 'Seen', statement: TEST_STATEMENT },
    );
    expect(hidden.status).toBe(200);
    const [statement] = await w.freshRead((store) => store.listStatements(bea.athleteId));
    const appeal = `/v1/statements/${String(statement?.logId)}/appeal`;
    expect((await w.as(bea, 'POST', appeal, { grounds: 'It is my name' })).status).toBe(200);

    const queue = async (name: string): Promise<unknown[]> => {
      const answer = await w.as(w.owner, 'GET', `/v1/moderation/${name}`);
      expect(answer.status, name).toBe(200);
      return (answer.body as Record<string, unknown[]>)[name] ?? [];
    };
    const room = { roomId: 'room-1', tick: 12 };
    expect((await queue('reports')).map(reportFromV0110)).toEqual([
      { reporterAthleteId: anna.athleteId, targetAthleteId: bea.athleteId, reason: 'Spam' },
      {
        reporterAthleteId: null,
        targetAthleteId: bea.athleteId,
        reason: flagReason(flag),
        room,
        flag,
      },
      {
        reporterAthleteId: 'a-room',
        targetAthleteId: gone.athleteId,
        reason: 'In a room: a plausibility flag',
        room,
      },
    ]);
    expect(await queue('registrations')).toEqual([
      expect.objectContaining({ athleteId: waiting.athleteId }),
    ]);
    expect(await queue('notices')).toHaveLength(1);
    expect(await queue('appeals')).toHaveLength(1);
  });

  it('names as the room no account there can be', async () => {
    const w = await start();
    for (const { athleteId } of [w.owner, w.deputy, await w.rider()]) {
      expect(athleteId).toMatch(/^[0-9a-f]{32}$/);
    }
    expect(ROOM_REPORTER).not.toMatch(/^[0-9a-f]{32}$/);
  });
});

describe('moderator actions, each written to the append-only log (#83)', () => {
  async function reported(w: ModerationWorld) {
    const anna = await w.rider('Anna');
    const bea = await w.rider('Bea');
    await w.as(anna, 'POST', '/v1/reports', { athleteId: bea.athleteId, reason: 'Abuse' });
    const [report] = await w.freshRead((store) => store.listOpenReports());
    return { anna, bea, reportId: report!.id };
  }

  it('hide content: the name is hidden from others, and the entry is logged', async () => {
    const w = await start();
    const { anna, bea, reportId } = await reported(w);
    const hidden = await w.as(
      w.deputy,
      'POST',
      `/v1/moderation/athletes/${bea.athleteId}/hide-display-name`,
      {
        reason: 'Slur in the name',
        statement: TEST_STATEMENT,
        reportId,
      },
    );
    expect(hidden.status).toBe(200);
    expect(await w.freshRead((store) => wholeModerationLog(store))).toEqual([
      {
        id: (hidden.body as { logId: number }).logId,
        action: 'hide_display_name',
        actorAthleteId: w.deputy.athleteId,
        targetAthleteId: bea.athleteId,
        reportId,
        reason: 'Slur in the name',
        at: seconds(w),
        roomId: null,
      },
    ]);
    expect((await w.as(anna, 'GET', `/v1/athletes/${bea.athleteId}`)).body).toEqual({
      athleteId: bea.athleteId,
      displayName: 'Rider',
    });
    // The athlete still sees their own name; a new one is new content.
    expect((await w.as(bea, 'GET', '/v1/auth/session')).body).toEqual({
      athleteId: bea.athleteId,
      displayName: 'Bea',
    });
    // The SAME name again is not new content, and stays hidden (#891's review).
    expect(
      (await w.as(bea, 'POST', '/v1/auth/display-name', { displayName: 'Bea' })).status,
    ).toBeLessThan(300);
    expect((await w.as(anna, 'GET', `/v1/athletes/${bea.athleteId}`)).body).toEqual({
      athleteId: bea.athleteId,
      displayName: 'Rider',
    });
    await w.as(bea, 'POST', '/v1/auth/display-name', { displayName: 'Bee' });
    expect((await w.as(anna, 'GET', `/v1/athletes/${bea.athleteId}`)).body).toEqual({
      athleteId: bea.athleteId,
      displayName: 'Bee',
    });
    // The report the action decided has left the queue.
    expect((await w.as(w.owner, 'GET', '/v1/moderation/reports')).body).toEqual({
      soleModerator: false,
      reports: [],
    });
  });

  it('suspend an account: hidden from others, every session ended, nothing it owns deleted', async () => {
    const w = await start();
    const { anna, bea } = await reported(w);
    await w.as(bea, 'POST', `/v1/blocks/${anna.athleteId}`);
    await w.as(bea, 'POST', '/v1/reports', { athleteId: anna.athleteId, reason: 'Spam' });
    await w.as(bea, 'POST', '/v1/auth/display-name', { displayName: 'Bee' });
    await w.as(bea, 'POST', '/v1/auth/link-codes');
    await w.freshRead((store) =>
      store.putActivityRecord({
        athleteId: bea.athleteId,
        contentSha256: 'c'.repeat(64),
        signedRecord: new Uint8Array([1, 2, 3]),
        receivedAt: seconds(w),
      }),
    );
    const rowsBefore = athleteRows(w.path, bea.athleteId);
    for (const table of [
      'activity_record',
      'block',
      'device_key',
      'display_name_change',
      'link_code',
      'recovery_code',
      'report',
      'session',
    ]) {
      expect(rowsBefore[table], `${table} seeded`).toBeGreaterThan(0);
    }

    const suspended = await w.as(
      w.owner,
      'POST',
      `/v1/moderation/athletes/${bea.athleteId}/suspend`,
      {
        reason: 'Repeated abuse',
        statement: TEST_STATEMENT,
      },
    );
    expect(suspended.status).toBe(200);
    const [entry] = await w.freshRead((store) => wholeModerationLog(store));
    expect(entry).toMatchObject({
      action: 'suspend',
      actorAthleteId: w.owner.athleteId,
      targetAthleteId: bea.athleteId,
      reason: 'Repeated abuse',
      at: seconds(w),
    });

    const cat = await w.rider();
    expect((await w.as(cat, 'GET', `/v1/athletes/${bea.athleteId}`)).status).toBe(404);
    expect((await w.as(bea, 'GET', '/v1/auth/session')).status).toBe(401);
    const again = await w.signIn(bea.device);
    expect(again.status).toBe(403);
    expect(codeOf(again.body)).toBe('account_suspended');

    // Suspension is not a way to destroy somebody's data (#83): every row the
    // athlete owns, in every athlete-scoped table the schema has, is still there.
    const rowsAfter = athleteRows(w.path, bea.athleteId);
    expect(rowsAfter).toEqual(rowsBefore);

    const lifted = await w.as(
      w.owner,
      'POST',
      `/v1/moderation/athletes/${bea.athleteId}/unsuspend`,
      {
        reason: 'Appeal upheld',
      },
    );
    expect(lifted.status).toBe(200);
    expect((await w.signIn(bea.device)).status).toBe(200);
    expect((await w.as(cat, 'GET', `/v1/athletes/${bea.athleteId}`)).status).toBe(200);
    expect(
      (await w.freshRead((store) => wholeModerationLog(store))).map((each) => each.action),
    ).toEqual(['suspend', 'unsuspend']);
  });

  it('refuses a suspended athlete’s session on every request, not only by ending it', async () => {
    const w = await start();
    const bea = await w.rider();
    // Suspended beneath the moderation path, so the session is NOT revoked:
    // what refuses it is the per-request check in `authenticate`.
    const database = openDatabase(w.path);
    try {
      database.prepare('UPDATE athlete SET suspended_at = 1 WHERE id = ?').run(bea.athleteId);
    } finally {
      database.close();
    }
    expect((await w.as(bea, 'GET', '/v1/auth/session')).status).toBe(401);
  });

  it('dismiss a report: it leaves the queue, and the entry is logged', async () => {
    const w = await start();
    const { reportId } = await reported(w);
    const dismissed = await w.as(
      w.owner,
      'POST',
      `/v1/moderation/reports/${String(reportId)}/dismiss`,
      {
        reason: 'Not against the rules',
      },
    );
    expect(dismissed.status).toBe(200);
    expect(await w.freshRead((store) => wholeModerationLog(store))).toEqual([
      expect.objectContaining({
        action: 'dismiss_report',
        actorAthleteId: w.owner.athleteId,
        targetAthleteId: null,
        reportId,
        reason: 'Not against the rules',
        at: seconds(w),
      }) as unknown,
    ]);
    expect(await w.freshRead((store) => store.listOpenReports())).toEqual([]);
    const twice = await w.as(
      w.owner,
      'POST',
      `/v1/moderation/reports/${String(reportId)}/dismiss`,
      {
        reason: 'Again',
      },
    );
    expect(twice.status).toBe(409);
    expect(await w.freshRead((store) => wholeModerationLog(store))).toHaveLength(1);
  });

  it('refuses a moderator acting on a moderator, changes nothing, and logs the attempt (#891)', async () => {
    const w = await start();
    for (const [actor, target] of [
      [w.deputy, w.owner],
      [w.owner, w.deputy],
      [w.owner, w.owner],
    ] as const) {
      const answer = await w.as(
        actor,
        'POST',
        `/v1/moderation/athletes/${target.athleteId}/suspend`,
        {
          reason: 'Because',
          statement: TEST_STATEMENT,
        },
      );
      expect(answer.status).toBe(409);
      expect(codeOf(answer.body)).toBe('moderation_not_applicable');
    }
    const nobody = await w.as(
      w.owner,
      'POST',
      `/v1/moderation/athletes/${'f'.repeat(32)}/suspend`,
      {
        reason: 'Because',
        statement: TEST_STATEMENT,
      },
    );
    expect(nobody.status).toBe(404);
    const noReason = await w.as(
      w.owner,
      'POST',
      `/v1/moderation/athletes/${w.deputy.athleteId}/suspend`,
      {},
    );
    expect(noReason.status).toBe(400);
    // Each refused attempt is logged as refused; the 404 and the 400 are not.
    expect(await w.freshRead((store) => wholeModerationLog(store))).toEqual(
      [
        [w.deputy, w.owner],
        [w.owner, w.deputy],
        [w.owner, w.owner],
      ].map(([actor, target]): unknown =>
        expect.objectContaining({
          action: 'refused_suspend',
          actorAthleteId: actor!.athleteId,
          targetAthleteId: target!.athleteId,
          reason: 'Because',
        }),
      ),
    );
    for (const moderator of [w.owner, w.deputy]) {
      expect(
        (await w.freshRead((store) => store.getAthlete(moderator.athleteId)))?.suspendedAt,
      ).toBeNull();
    }
  });

  it('refuses a moderator dismissing a report about themselves, logs it, and lets the other moderator decide (#891)', async () => {
    const w = await start();
    const anna = await w.rider('Anna');
    await w.as(anna, 'POST', '/v1/reports', { athleteId: w.deputy.athleteId, reason: 'Rude' });
    const [report] = await w.freshRead((store) => store.listOpenReports());
    const path = `/v1/moderation/reports/${String(report!.id)}/dismiss`;

    const own = await w.as(w.deputy, 'POST', path, { reason: 'Nothing in it' });
    expect(own.status).toBe(409);
    expect(codeOf(own.body)).toBe('moderation_not_applicable');
    expect(await w.freshRead((store) => store.listOpenReports())).toHaveLength(1);
    expect(await w.freshRead((store) => wholeModerationLog(store))).toEqual([
      expect.objectContaining({
        action: 'refused_dismiss_report',
        actorAthleteId: w.deputy.athleteId,
        targetAthleteId: w.deputy.athleteId,
        reportId: report!.id,
        reason: 'Nothing in it',
      }),
    ]);

    expect((await w.as(w.owner, 'POST', path, { reason: 'Not against the rules' })).status).toBe(
      200,
    );
    expect(await w.freshRead((store) => store.listOpenReports())).toEqual([]);
  });

  it('dismisses by reading the one report it decides, not the whole open queue (#899)', async () => {
    const w = await start();
    const { reportId } = await reported(w);
    const asked: string[] = [];
    const outcome = await w.freshRead(async (store) => {
      const counted = new Proxy(store, {
        get(target, property, receiver) {
          if (property === 'listOpenReports' || property === 'getReport') {
            asked.push(property);
          }
          return Reflect.get(target, property, receiver) as unknown;
        },
      });
      const moderation = createModeration({
        store: counted,
        now: () => w.clock.ms,
        moderators: { owner: w.owner.device.publicKey },
      });
      return moderation.dismiss(w.owner.athleteId, String(reportId), 'Not against the rules');
    });
    expect(outcome.ok).toBe(true);
    expect(asked).toEqual(['getReport']);
    expect(await w.freshRead((store) => store.listOpenReports())).toEqual([]);
  });

  it('removes nobody who moderates from a room — as host or as moderator — and logs each attempt with the room (#789)', async () => {
    const w = await start();
    const anna = await w.rider('Anna');
    const outcomes = await w.freshRead(async (store) => {
      const moderation = createModeration({
        store,
        now: () => w.clock.ms,
        moderators: { owner: w.owner.device.publicKey, deputy: w.deputy.device.publicKey },
      });
      return [
        await moderation.removeFromRoom(anna.athleteId, 'host', 'room-1', w.owner.athleteId, {
          reason: 'Rude',
        }),
        await moderation.removeFromRoom(
          w.owner.athleteId,
          'moderator',
          'room-1',
          w.deputy.athleteId,
          // #1384: a moderator's removal carries its statement of reasons.
          { reason: 'Rude', statement: TEST_STATEMENT },
        ),
      ];
    });
    expect(outcomes).toEqual([
      { ok: false, code: 'moderation_not_applicable' },
      { ok: false, code: 'moderation_not_applicable' },
    ]);
    expect(await w.freshRead((store) => store.isRemovedFromRoom('room-1', w.owner.athleteId))).toBe(
      false,
    );
    expect(
      (await w.freshRead((store) => wholeModerationLog(store))).map((entry) => [
        entry.action,
        entry.roomId,
      ]),
    ).toEqual([
      ['refused_host_remove_from_room', 'room-1'],
      ['refused_remove_from_room', 'room-1'],
    ]);
  });

  it('refuses every moderator action to an ordinary rider, and logs nothing', async () => {
    const w = await start();
    const { anna, bea, reportId } = await reported(w);
    for (const path of [
      `/v1/moderation/athletes/${bea.athleteId}/suspend`,
      `/v1/moderation/athletes/${bea.athleteId}/hide-display-name`,
      `/v1/moderation/reports/${String(reportId)}/dismiss`,
    ]) {
      expect((await w.as(anna, 'POST', path, { reason: 'Because' })).status, path).toBe(404);
    }
    expect(await w.freshRead((store) => wholeModerationLog(store))).toEqual([]);
    expect((await w.freshRead((store) => store.getAthlete(bea.athleteId)))?.suspendedAt).toBeNull();
  });
});

describe('one moderator (#905): the owner alone is named, as on the project’s instance', () => {
  async function startSole(): Promise<SoleModeratorWorld> {
    world = await startSoleModeratorWorld();
    return world;
  }

  it('says so in the queue, so the screen can offer the owner a report about themselves', async () => {
    const w = await startSole();
    const anna = await w.rider('Anna');
    await w.as(anna, 'POST', '/v1/reports', { athleteId: w.owner.athleteId, reason: 'Rude' });
    const queue = await w.as(w.owner, 'GET', '/v1/moderation/reports');
    expect(queue.status).toBe(200);
    expect(queue.body).toEqual({
      soleModerator: true,
      reports: [expect.objectContaining({ targetAthleteId: w.owner.athleteId, reason: 'Rude' })],
    });
  });

  it('lets the only moderator dismiss a report about themselves, logged as their own with the declaration', async () => {
    const w = await startSole();
    const anna = await w.rider('Anna');
    await w.as(anna, 'POST', '/v1/reports', { athleteId: w.owner.athleteId, reason: 'Rude' });
    const [report] = await w.freshRead((store) => store.listOpenReports());
    const declaration = 'This report is about me. I decided it myself: nothing in it.';

    const dismissed = await w.as(
      w.owner,
      'POST',
      `/v1/moderation/reports/${String(report!.id)}/dismiss`,
      { reason: declaration },
    );
    expect(dismissed.status).toBe(200);
    expect(await w.freshRead((store) => store.listOpenReports())).toEqual([]);
    expect(await w.freshRead((store) => store.listReports(anna.athleteId))).toEqual([
      expect.objectContaining({
        id: report!.id,
        closedAt: seconds(w),
        closedByAthleteId: w.owner.athleteId,
        outcome: 'dismiss_own_report',
      }),
    ]);
    expect(await w.freshRead((store) => wholeModerationLog(store))).toEqual([
      expect.objectContaining({
        action: 'dismiss_own_report',
        actorAthleteId: w.owner.athleteId,
        targetAthleteId: w.owner.athleteId,
        reportId: report!.id,
        reason: declaration,
      }),
    ]);
  });

  it('logs an ordinary report’s dismissal as an ordinary one', async () => {
    const w = await startSole();
    const anna = await w.rider('Anna');
    const bea = await w.rider('Bea');
    await w.as(anna, 'POST', '/v1/reports', { athleteId: bea.athleteId, reason: 'Spam' });
    const [report] = await w.freshRead((store) => store.listOpenReports());
    const path = `/v1/moderation/reports/${String(report!.id)}/dismiss`;
    expect((await w.as(w.owner, 'POST', path, { reason: 'Not spam' })).status).toBe(200);
    expect(await w.freshRead((store) => wholeModerationLog(store))).toEqual([
      expect.objectContaining({ action: 'dismiss_report', targetAthleteId: null }),
    ]);
  });

  it('still refuses the only moderator suspending or hiding themselves, and logs the attempt', async () => {
    const w = await startSole();
    for (const action of ['suspend', 'hide-display-name']) {
      const answer = await w.as(
        w.owner,
        'POST',
        `/v1/moderation/athletes/${w.owner.athleteId}/${action}`,
        { reason: 'Testing', statement: TEST_STATEMENT },
      );
      expect(answer.status, action).toBe(409);
    }
    expect(
      (await w.freshRead((store) => wholeModerationLog(store))).map((entry) => entry.action),
    ).toEqual(['refused_suspend', 'refused_hide_display_name']);
    expect(
      (await w.freshRead((store) => store.getAthlete(w.owner.athleteId)))?.suspendedAt,
    ).toBeNull();
  });

  it('refuses every moderator route to anybody but the owner', async () => {
    const w = await startSole();
    const anna = await w.rider('Anna');
    const bea = await w.rider('Bea');
    await w.as(anna, 'POST', '/v1/reports', { athleteId: w.owner.athleteId, reason: 'Rude' });
    const [report] = await w.freshRead((store) => store.listOpenReports());
    expect((await w.as(bea, 'GET', '/v1/moderation/reports')).status).toBe(404);
    expect(
      (
        await w.as(bea, 'POST', `/v1/moderation/reports/${String(report!.id)}/dismiss`, {
          reason: 'Because',
        })
      ).status,
    ).toBe(404);
    expect(await w.freshRead((store) => store.listOpenReports())).toHaveLength(1);
  });
});

describe('the suspended accounts and the log, a page at a time (#961)', () => {
  interface SuspendedPage {
    items: { athleteId: string; displayName: string; suspendedAt: number }[];
    next: string | null;
  }
  interface LogPage {
    items: { logId: number; action: string; targetAthleteId: string | null }[];
    next: string | null;
  }

  async function suspend(w: ModerationWorld, athleteId: string): Promise<void> {
    w.clock.ms += 1000;
    const done = await w.as(w.owner, 'POST', `/v1/moderation/athletes/${athleteId}/suspend`, {
      reason: 'Cheating',
      statement: TEST_STATEMENT,
    });
    expect(done.status).toBe(200);
  }

  it('lists every suspended account, most recently suspended first, and no other', async () => {
    const w = await start();
    const anna = await w.rider('Anna');
    const bea = await w.rider('Bea');
    const cara = await w.rider('Cara');
    await suspend(w, anna.athleteId);
    await suspend(w, cara.athleteId);
    const listed = await w.as(w.deputy, 'GET', '/v1/moderation/suspended');
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual({
      items: [
        { athleteId: cara.athleteId, displayName: 'Cara', suspendedAt: seconds(w) },
        { athleteId: anna.athleteId, displayName: 'Anna', suspendedAt: seconds(w) - 1 },
      ],
      next: null,
    });
    // A lifted suspension leaves the list.
    await w.as(w.owner, 'POST', `/v1/moderation/athletes/${cara.athleteId}/unsuspend`, {
      reason: 'Appeal upheld',
    });
    const after = (await w.as(w.owner, 'GET', '/v1/moderation/suspended')).body as SuspendedPage;
    expect(after.items.map((each) => each.athleteId)).toEqual([anna.athleteId]);
    expect(after.items.map((each) => each.athleteId)).not.toContain(bea.athleteId);
  });

  it('pages the suspended accounts: every one exactly once, ties on the second broken by id', async () => {
    const w = await start();
    const riders = [];
    for (let index = 0; index < 5; index += 1) riders.push(await w.rider(`Rider ${String(index)}`));
    // Two suspended in the same second, so the cursor's id half is what separates them.
    await suspend(w, riders[0]!.athleteId);
    await suspend(w, riders[1]!.athleteId);
    await w.as(w.owner, 'POST', `/v1/moderation/athletes/${riders[2]!.athleteId}/suspend`, {
      reason: 'Cheating',
      statement: TEST_STATEMENT,
    });
    await suspend(w, riders[3]!.athleteId);
    await suspend(w, riders[4]!.athleteId);

    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: string = cursor === null ? '?limit=2' : `?limit=2&cursor=${cursor}`;
      const page = await w.as(w.owner, 'GET', `/v1/moderation/suspended${query}`);
      expect(page.status).toBe(200);
      const body = page.body as SuspendedPage;
      expect(body.items.length).toBeLessThanOrEqual(2);
      seen.push(...body.items.map((each) => each.athleteId));
      cursor = body.next;
      pages += 1;
    } while (cursor !== null);
    expect(pages).toBe(3);
    expect([...seen].sort()).toEqual(riders.map((each) => each.athleteId).sort());
    expect(new Set(seen).size).toBe(5);
    // The order is suspendedAt, then id, both descending.
    const all = (await w.as(w.owner, 'GET', '/v1/moderation/suspended')).body as SuspendedPage;
    expect(all.items.map((each) => each.athleteId)).toEqual(seen);
    // A page that ends exactly at the end says there is no next one.
    const exact = (await w.as(w.owner, 'GET', '/v1/moderation/suspended?limit=5'))
      .body as SuspendedPage;
    expect(exact.items).toHaveLength(5);
    expect(exact.next).toBeNull();
  });

  it('pages the log newest first, and a cursor reaches further back without repeating', async () => {
    const w = await start();
    const anna = await w.rider('Anna');
    const bea = await w.rider('Bea');
    await suspend(w, anna.athleteId);
    await suspend(w, bea.athleteId);
    await w.as(w.owner, 'POST', `/v1/moderation/athletes/${anna.athleteId}/unsuspend`, {
      reason: 'Appeal upheld',
    });
    const first = await w.as(w.owner, 'GET', '/v1/moderation/log?limit=2');
    expect(first.status).toBe(200);
    const one = first.body as LogPage;
    expect(one.items.map((each) => [each.action, each.targetAthleteId])).toEqual([
      ['unsuspend', anna.athleteId],
      ['suspend', bea.athleteId],
    ]);
    expect(one.next).not.toBeNull();
    const two = (await w.as(w.owner, 'GET', `/v1/moderation/log?limit=2&cursor=${one.next!}`))
      .body as LogPage;
    expect(two.items.map((each) => [each.action, each.targetAthleteId])).toEqual([
      ['suspend', anna.athleteId],
    ]);
    expect(two.next).toBeNull();
    // An action logged while the moderator pages does not move what comes after the cursor.
    await suspend(w, anna.athleteId);
    const again = (await w.as(w.owner, 'GET', `/v1/moderation/log?limit=2&cursor=${one.next!}`))
      .body as LogPage;
    expect(again).toEqual(two);
    // The whole log, as the store keeps it, is the pages put together, reversed.
    const stored = await w.freshRead((store) => wholeModerationLog(store));
    const whole = (await w.as(w.owner, 'GET', '/v1/moderation/log')).body as LogPage;
    expect(whole.items.map((each) => each.logId)).toEqual(stored.map((each) => each.id).reverse());
  });

  it('refuses a bad limit or a cursor it did not write, by name and never by value', async () => {
    const w = await start();
    for (const path of ['/v1/moderation/log', '/v1/moderation/suspended']) {
      for (const query of [
        '?limit=0',
        '?limit=201',
        '?limit=two',
        '?cursor=nonsense!',
        // A cursor shaped as the OTHER list writes one; for the log, its id is a
        // well-formed log id, so only the key refuses it.
        path.endsWith('log')
          ? `?cursor=${encodeURIComponent(btoa(JSON.stringify(['1', '2'])).replace(/=+$/, ''))}`
          : `?cursor=${encodeURIComponent(btoa(JSON.stringify(['log', '1'])).replace(/=+$/, ''))}`,
        // A position past MAX_SAFE_INTEGER, which the regex alone admits and
        // Number() would round to another (#1166). Only a forged cursor carries one.
        path.endsWith('log')
          ? `?cursor=${encodeURIComponent(btoa(JSON.stringify(['log', '9007199254740993'])).replace(/=+$/, ''))}`
          : `?cursor=${encodeURIComponent(btoa(JSON.stringify(['9007199254740993', 'a'])).replace(/=+$/, ''))}`,
      ]) {
        const answer = await w.as(w.owner, 'GET', `${path}${query}`);
        expect(answer.status, `${path}${query}`).toBe(400);
        expect(codeOf(answer.body), `${path}${query}`).toBe('validation_failed');
        expect(JSON.stringify(answer.body)).not.toContain('nonsense');
      }
    }
  });

  it('answers an ordinary rider — suspended accounts or not, cursor or not — as though there were no such route', async () => {
    const w = await start();
    const anna = await w.rider('Anna');
    const bea = await w.rider('Bea');
    const nobody = await w.as(anna, 'GET', '/v1/moderation/suspended');
    await suspend(w, bea.athleteId);
    for (const path of [
      '/v1/moderation/suspended',
      '/v1/moderation/suspended?limit=0',
      '/v1/moderation/log',
      '/v1/moderation/log?cursor=nonsense!',
    ]) {
      const answer = await w.as(anna, 'GET', path);
      expect(answer.status, path).toBe(404);
      expect(answer.body, path).toEqual(nobody.body);
      expect(JSON.stringify(answer.body)).not.toContain(bea.athleteId);
    }
  });
});

/** How many rows `athleteId` owns in every table with a foreign key to `athlete`, from the file. */
function athleteRows(path: string, athleteId: string): Record<string, number> {
  const database = openDatabase(path);
  try {
    const tables = (
      database
        .prepare(
          `SELECT DISTINCT m.name AS name FROM sqlite_schema AS m, pragma_foreign_key_list(m.name) AS f
           WHERE m.type = 'table' AND f."table" = 'athlete' ORDER BY m.name`,
        )
        .all() as { name: string }[]
    ).map((row) => row.name);
    return Object.fromEntries(
      tables.map((table) => [
        table,
        (
          database
            .prepare(`SELECT count(*) AS n FROM "${table}" WHERE athlete_id = ?`)
            .get(athleteId) as {
            n: number;
          }
        ).n,
      ]),
    );
  } finally {
    database.close();
  }
}
