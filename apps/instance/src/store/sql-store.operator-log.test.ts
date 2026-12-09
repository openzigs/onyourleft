// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The operator log's store half (#2602): ONE store function runs an action's
 * change and appends its entry in one transaction, the log is append-only in
 * the SCHEMA, and erasing an account keeps it. Every read is on a fresh
 * connection (`testing/index.ts`), never the one that wrote.
 */

import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openDatabase } from './node-sqlite.ts';
import { openSqlStore } from './open-sql-store.ts';
import {
  OPERATOR_ACTIONS,
  OPERATOR_COUNT_LIMITS,
  OPERATOR_DETAILS,
  OperatorEntryError,
  SCRUB_CHECKPOINT_FAILED,
  type OperatorEntry,
  type SqlStore,
} from './sql-store.ts';
import {
  ATHLETE_A,
  ATHLETE_B,
  athleteFixture,
  createStoreHarness,
  deviceKeyFixture,
  registrationFixture,
  type StoreHarness,
} from './testing/index.ts';

let harness: StoreHarness | undefined;
afterEach(async () => {
  await harness?.destroy();
  harness = undefined;
});

async function withAthletes(): Promise<StoreHarness> {
  harness = await createStoreHarness();
  await harness.write(async (store) => {
    await store.registerAthlete(registrationFixture(ATHLETE_A));
    await store.registerAthlete(registrationFixture(ATHLETE_B));
  });
  return harness;
}

const FROM_THE_APP: OperatorEntry = {
  actor: { source: 'app', athleteId: ATHLETE_A },
  action: 'room_open',
  at: 1_790_003_000,
};

const ROOM = {
  id: 'operator-room',
  kind: 'group',
  visibility: 'private',
  routeSha256: 'ab'.repeat(32),
  physicsVersion: 1,
} as const;

const wholeLog = (store: SqlStore) => store.listOperatorLogPage(undefined, 200);

/** The real SQLite store, made to refuse every insert into the log. */
function refuseEveryLogInsert(h: StoreHarness): void {
  const database = openDatabase(h.path);
  try {
    database.exec(`create trigger operator_log_refuses_test before insert on operator_log
      begin select raise(abort, 'the log refused this entry'); end`);
  } finally {
    database.close();
  }
}

describe('the operator store function (#2602)', () => {
  it('applies the change and appends its entry together, both read back on a fresh connection', async () => {
    const h = await withAthletes();
    const done = await h.write((store) =>
      store.recordOperatorAction(FROM_THE_APP, async (inside) => {
        await inside.putRoom(ROOM);
        return { outcome: 'done', detail: 'ride', value: 'opened' };
      }),
    );
    expect(done.value).toBe('opened');
    expect(await h.read((store) => store.getRoom(ROOM.id))).toMatchObject({ id: ROOM.id });
    expect(await h.read(wholeLog)).toEqual([
      {
        id: done.logId,
        at: 1_790_003_000,
        source: 'app',
        actorAthleteId: ATHLETE_A,
        action: 'room_open',
        detail: 'ride',
        outcome: 'done',
      },
    ]);
  });

  it('writes a CLI entry with no actor: the CLI has no athlete, and borrows none', async () => {
    const h = await withAthletes();
    await h.write((store) =>
      store.recordOperatorAction(
        { actor: { source: 'cli' }, action: 'model_key_clear', at: 1_790_003_001 },
        () => ({ outcome: 'done', value: undefined }),
      ),
    );
    expect(await h.read(wholeLog)).toMatchObject([
      { source: 'cli', actorAthleteId: null, action: 'model_key_clear', detail: null },
    ]);
  });

  it('keeps nothing of a change that throws, logs the attempt as failed, and throws on', async () => {
    const h = await withAthletes();
    await expect(
      h.write((store) =>
        store.recordOperatorAction(FROM_THE_APP, async (inside) => {
          await inside.putRoom(ROOM);
          throw new Error('the change broke after its first write');
        }),
      ),
    ).rejects.toThrow('the change broke');
    expect(await h.read((store) => store.getRoom(ROOM.id))).toBeUndefined();
    expect(await h.read(wholeLog)).toMatchObject([
      { action: 'room_open', outcome: 'failed', detail: null, actorAthleteId: ATHLETE_A },
    ]);
  });

  it('keeps nothing of the change when the log entry cannot be written', async () => {
    const h = await withAthletes();
    refuseEveryLogInsert(h);
    await expect(
      h.write((store) =>
        store.recordOperatorAction(FROM_THE_APP, async (inside) => {
          await inside.putRoom(ROOM);
          return { outcome: 'done', value: undefined };
        }),
      ),
    ).rejects.toThrow(/the log refused this entry/);
    // A fresh read: the paired change is not there, and neither is an entry.
    expect(await h.read((store) => store.getRoom(ROOM.id))).toBeUndefined();
    expect(await h.read(wholeLog)).toEqual([]);
  });

  it('throws the change’s own error, never the failed entry’s, when the log refuses both', async () => {
    const h = await withAthletes();
    refuseEveryLogInsert(h);
    const boom = new Error('the change’s own error');
    await expect(
      h.write((store) =>
        store.recordOperatorAction(FROM_THE_APP, async (inside) => {
          await inside.putRoom(ROOM);
          throw boom;
        }),
      ),
    ).rejects.toBe(boom);
    expect(await h.read((store) => store.getRoom(ROOM.id))).toBeUndefined();
    expect(await h.read(wholeLog)).toEqual([]);
  });

  it('refuses a detail that is free text, a decimal or a signed number, keeping nothing of the change', async () => {
    const h = await withAthletes();
    for (const detail of ['Rotated by hand', 'latitude=51.5', 'offset=-3', 'a'.repeat(40)]) {
      await expect(
        h.write((store) =>
          store.recordOperatorAction(FROM_THE_APP, async (inside) => {
            await inside.putRoom(ROOM);
            return { outcome: 'done', detail, value: undefined };
          }),
        ),
        detail,
      ).rejects.toThrow(OperatorEntryError);
      expect(await h.read((store) => store.getRoom(ROOM.id)), detail).toBeUndefined();
    }
    // Each attempt is in the log as failed, and no entry carries the detail refused.
    const log = await h.read(wholeLog);
    expect(log.map((entry) => [entry.outcome, entry.detail])).toEqual(
      Array.from({ length: 4 }, () => ['failed', null]),
    );
  });

  it('refuses, for every action, the reviewer’s probes: a split hex key, a coordinate, a password', async () => {
    const h = await withAthletes();
    const probes = [
      'e3b0c44298fc1c149afbf4c8996fb924,e27ae41e4649b934ca495991b7852b85',
      'lat=51507400,lon=127800',
      'password_hunter2',
    ];
    for (const action of OPERATOR_ACTIONS) {
      for (const detail of probes) {
        await expect(
          h.write((store) =>
            store.recordOperatorAction({ actor: { source: 'cli' }, action, at: 1 }, () => ({
              outcome: 'done',
              detail,
              value: undefined,
            })),
          ),
          `${action}: ${detail}`,
        ).rejects.toThrow(OperatorEntryError);
      }
    }
    const log = await h.read(wholeLog);
    expect(log).toHaveLength(OPERATOR_ACTIONS.length * probes.length);
    expect(log.every((entry) => entry.outcome === 'failed' && entry.detail === null)).toBe(true);
  });

  it('takes a detail only from its own action’s words and counts, each part once', async () => {
    const h = await withAthletes();
    const attempt = (action: OperatorEntry['action'], detail: string) =>
      h.write((store) =>
        store.recordOperatorAction({ actor: { source: 'cli' }, action, at: 1 }, () => ({
          outcome: 'done',
          detail,
          value: undefined,
        })),
      );
    // Each action's own vocabulary is taken.
    await attempt('migrate', 'applied=2');
    await attempt('backup', 'blobs=3,removed=1');
    await attempt('restore', 'blobs=0,keys_rotated');
    await attempt('model_key_clear', 'none_held');
    // Another action's word or count is not; nor a word given a number, a
    // count given none, a part repeated, or a count past nine digits.
    for (const [action, detail] of [
      ['migrate', 'cleared'],
      ['backup', 'applied=2'],
      ['model_key_clear', 'cleared=1'],
      ['migrate', 'applied'],
      ['backup', 'blobs=1,blobs=2'],
      ['migrate', 'applied=1234567890'],
      ['migrate', 'applied=1=2'],
      ['migrate', ''],
    ] as const) {
      await expect(attempt(action, detail), `${action}: ${detail}`).rejects.toThrow(
        OperatorEntryError,
      );
    }
    expect(
      (await h.read(wholeLog))
        .filter((entry) => entry.outcome === 'done')
        .map((entry) => [entry.action, entry.detail]),
    ).toEqual([
      ['model_key_clear', 'none_held'],
      ['restore', 'blobs=0,keys_rotated'],
      ['backup', 'blobs=3,removed=1'],
      ['migrate', 'applied=2'],
    ]);
  });

  it('holds each count to its key’s limit, and refuses words that contradict each other (#2618)', async () => {
    const h = await withAthletes();
    const fits = async (action: OperatorEntry['action'], detail: string): Promise<boolean> => {
      try {
        await h.write((store) =>
          store.recordOperatorAction({ actor: { source: 'cli' }, action, at: 1 }, () => ({
            outcome: 'done',
            detail,
            value: undefined,
          })),
        );
        return true;
      } catch (error) {
        expect(error).toBeInstanceOf(OperatorEntryError);
        return false;
      }
    };
    // Every count key, at its limit and one past it, under an action that writes it.
    for (const [key, limit] of Object.entries(OPERATOR_COUNT_LIMITS)) {
      const action = OPERATOR_ACTIONS.find((each) =>
        (OPERATOR_DETAILS[each].counts as readonly string[]).includes(key),
      );
      if (action === undefined) throw new Error(`no action writes the count ${key}`);
      expect(await fits(action, `${key}=${String(limit)}`), `${key} at its limit`).toBe(true);
      expect(await fits(action, `${key}=${String(limit + 1)}`), `${key} past it`).toBe(false);
    }
    // The review's probe: nine digits each, under keys `backup` writes.
    expect(await fits('backup', 'blobs=51507400,removed=127800')).toBe(false);
    // Words that cannot both be true.
    for (const [action, detail] of [
      ['restore', 'blobs=1,keys_rotated,keys_not_rotated'],
      ['room_open', 'ride,race'],
      ['room_ended', 'abuse,stuck,race,riders=2'],
      ['room_ended', 'abuse,group,race,riders=2'],
      ['analysis_settings_set', 'unchanged,local_url'],
      ['admin_refused', 'code,csrf,refused=1'],
      ['registration_mode_set', 'open,closed'],
    ] as const) {
      expect(await fits(action, detail), `${action}: ${detail}`).toBe(false);
    }
    // What the writers do write together still fits.
    for (const [action, detail] of [
      ['restore', 'blobs=1,keys_not_rotated'],
      ['room_ended', 'abuse,lap_race,riders=12'],
      ['analysis_settings_set', 'local_url,local_model'],
      ['backup', 'blobs=1,removed=0,offbox_failed,requested'],
    ] as const) {
      expect(await fits(action, detail), `${action}: ${detail}`).toBe(true);
    }
  });

  it('refuses an action that is not on the closed list, before anything runs', async () => {
    const h = await withAthletes();
    let ran = false;
    await expect(
      h.write((store) =>
        store.recordOperatorAction(
          { ...FROM_THE_APP, action: 'drop_everything' as OperatorEntry['action'] },
          () => {
            ran = true;
            return { outcome: 'done', value: undefined };
          },
        ),
      ),
    ).rejects.toThrow(OperatorEntryError);
    expect(ran).toBe(false);
    expect(await h.read(wholeLog)).toEqual([]);
  });

  it('rolls back what a store call inside the change rolled back itself, and keeps the rest', async () => {
    const h = await withAthletes();
    const invite = 'e'.repeat(64);
    await h.write((store) =>
      store.mintInviteCode(
        { codeSha256: invite, athleteId: ATHLETE_A, expiresAt: 1_800_000_000 },
        { reason: 'For the test', at: 1_790_002_900 },
      ),
    );
    // A registration that spends the invitation, then finds its key is
    // already B's and throws: inside its own transaction, the spend goes too.
    await h.write((store) =>
      store.recordOperatorAction(FROM_THE_APP, async (inside) => {
        await inside.putRoom(ROOM);
        await expect(
          inside.registerAthlete({
            ...registrationFixture('athlete-d'),
            athlete: athleteFixture('athlete-d'),
            key: { ...deviceKeyFixture(ATHLETE_B), athleteId: 'athlete-d' },
            inviteCodeSha256: invite,
          }),
        ).rejects.toThrow(/another athlete/);
        return { outcome: 'done', value: undefined };
      }),
    );
    expect(await h.read((store) => store.getRoom(ROOM.id))).toMatchObject({ id: ROOM.id });
    expect(await h.read((store) => store.listInviteCodes(ATHLETE_A))).toMatchObject([
      { codeSha256: invite, usedAt: null },
    ]);
    expect(await h.read((store) => store.getAthlete('athlete-d'))).toBeUndefined();
  });

  it('hands the change a store it cannot close: the transaction ends it', async () => {
    const h = await withAthletes();
    await expect(
      h.write((store) =>
        store.recordOperatorAction(FROM_THE_APP, async (inside) => {
          await inside.close();
          return { outcome: 'done', value: undefined };
        }),
      ),
    ).rejects.toThrow(/closed by its transaction/);
    // And the store it was handed by is still open: the failed entry is there.
    expect(await h.read(wholeLog)).toMatchObject([{ outcome: 'failed' }]);
  });

  it('pages newest first, below the id it is given', async () => {
    const h = await withAthletes();
    await h.write(async (store) => {
      for (let at = 1; at <= 5; at += 1) {
        await store.recordOperatorAction({ ...FROM_THE_APP, at }, () => ({
          outcome: at % 2 === 0 ? 'refused' : 'done',
          value: undefined,
        }));
      }
    });
    expect(
      (await h.read((store) => store.listOperatorLogPage(undefined, 2))).map((e) => e.at),
    ).toEqual([5, 4]);
    const third = (await h.read(wholeLog))[2];
    expect(third?.at).toBe(3);
    expect(
      (await h.read((store) => store.listOperatorLogPage(third?.id, 10))).map((e) => [
        e.at,
        e.outcome,
      ]),
    ).toEqual([
      [2, 'refused'],
      [1, 'done'],
    ]);
  });
});

describe('the operator log is append-only in the schema (#2602)', () => {
  it('refuses UPDATE and DELETE against the real SQLite store', async () => {
    const h = await withAthletes();
    await h.write((store) =>
      store.recordOperatorAction(FROM_THE_APP, () => ({ outcome: 'done', value: undefined })),
    );
    const database = openDatabase(h.path);
    try {
      expect(() => database.exec("UPDATE operator_log SET outcome = 'refused'")).toThrow(
        /append-only/,
      );
      expect(() => database.exec('DELETE FROM operator_log')).toThrow(/append-only/);
    } finally {
      database.close();
    }
    expect(await h.read(wholeLog)).toMatchObject([{ outcome: 'done' }]);
  });

  it('refuses, in the schema, an app entry with no actor and a CLI entry with one', async () => {
    const h = await withAthletes();
    const database = openDatabase(h.path);
    try {
      expect(() =>
        database.exec(
          "INSERT INTO operator_log (at, source, actor_athlete_id, action, outcome) VALUES (1, 'app', NULL, 'migrate', 'done')",
        ),
      ).toThrow(/CHECK/);
      expect(() =>
        database.exec(
          "INSERT INTO operator_log (at, source, actor_athlete_id, action, outcome) VALUES (1, 'cli', 'athlete-a', 'migrate', 'done')",
        ),
      ).toThrow(/CHECK/);
      expect(() =>
        database.exec(
          "INSERT INTO operator_log (at, source, actor_athlete_id, action, outcome) VALUES (1, 'cli', NULL, 'migrate', 'maybe')",
        ),
      ).toThrow(/CHECK/);
    } finally {
      database.close();
    }
  });

  it('refuses, in the schema, a detail with an embedded NUL, which `glob` and `length` stop at (#2618, migration 0051)', async () => {
    const h = await withAthletes();
    const database = openDatabase(h.path);
    try {
      expect(() =>
        database
          .prepare(
            "INSERT INTO operator_log (at, source, actor_athlete_id, action, detail, outcome) VALUES (1, 'cli', NULL, 'migrate', ?, 'done')",
          )
          .run('applied=1\u0000Any Text At All'),
      ).toThrow(/CHECK/);
    } finally {
      database.close();
    }
    expect(await h.read(wholeLog)).toEqual([]);
  });

  it('refuses, in the schema, a detail with a space, a capital, a sign or a point, or past 200 characters', async () => {
    const h = await withAthletes();
    const database = openDatabase(h.path);
    const insert = (detail: string) =>
      database
        .prepare(
          "INSERT INTO operator_log (at, source, actor_athlete_id, action, detail, outcome) VALUES (1, 'cli', NULL, 'migrate', ?, 'done')",
        )
        .run(detail);
    try {
      for (const detail of ['Rotated by hand', 'lat=-51.5', 'a b', '', 'a'.repeat(201)]) {
        expect(() => insert(detail), JSON.stringify(detail)).toThrow(/CHECK/);
      }
      insert('applied=2,' + 'a'.repeat(190));
    } finally {
      database.close();
    }
    expect((await h.read(wholeLog)).map((entry) => entry.detail?.length)).toEqual([200]);
  });

  it('keeps every entry when the actor’s account is erased, as the moderation log does', async () => {
    const h = await withAthletes();
    await h.write((store) =>
      store.recordOperatorAction(FROM_THE_APP, () => ({ outcome: 'done', value: undefined })),
    );
    await h.write((store) => store.eraseAthlete(ATHLETE_A));
    expect(await h.read((store) => store.getAthlete(ATHLETE_A))).toBeUndefined();
    expect(await h.read(wholeLog)).toMatchObject([
      { actorAthleteId: ATHLETE_A, action: 'room_open', outcome: 'done' },
    ]);
  });
});

describe('a scrub inside an operator action (#2602, #1097)', () => {
  it('still leaves no byte of a cleared hosted key on disk once the action commits', async () => {
    harness = await createStoreHarness();
    await harness.write((store) => store.registerAthlete(registrationFixture(ATHLETE_A)));
    const marker = 'OPERATOR-SCRUB-MARKER-2602';
    const store = await openSqlStore(harness.path);
    try {
      await store.putHostedModelKey(ATHLETE_A, {
        url: 'https://models.example/v1',
        model: 'a-model',
        iv: new Uint8Array(12).fill(9),
        ciphertext: new TextEncoder().encode(marker),
        setAt: 1_790_000_000,
      });
      const onDisk = async (): Promise<string> => {
        let bytes = '';
        for (const suffix of ['', '-wal']) {
          const file = `${harness?.path ?? ''}${suffix}`;
          if (existsSync(file)) bytes += (await readFile(file)).toString('latin1');
        }
        return bytes;
      };
      expect(await onDisk()).toContain(marker);
      const cleared = await store.recordOperatorAction(
        { actor: { source: 'cli' }, action: 'model_key_clear', at: 1_790_003_002 },
        async (inside) => ({ outcome: 'done', value: await inside.clearHostedModelKey(1) }),
      );
      expect(cleared.value).toBe(true);
      // Read while this connection is open: closing it would checkpoint anyway.
      expect(await onDisk()).not.toContain(marker);
    } finally {
      await store.close();
    }
    expect(await harness.read((read) => read.getHostedModelKey())).toBeUndefined();
  });

  it('keeps the action’s outcome when the checkpoint after its scrub throws, and says so naming nothing', async () => {
    harness = await createStoreHarness();
    await harness.write((store) => store.registerAthlete(registrationFixture(ATHLETE_A)));
    // Broken only around the actions: a put outside one checkpoints itself.
    let breakCheckpoint = false;
    const store = await openSqlStore(harness.path, {
      onQuery: (statement) => {
        if (breakCheckpoint && /wal_checkpoint/i.test(statement)) {
          throw new Error('the checkpoint broke');
        }
      },
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const key = {
      url: 'https://models.example/v1',
      model: 'a-model',
      iv: new Uint8Array(12).fill(9),
      ciphertext: new TextEncoder().encode('a hosted key'),
      setAt: 1_790_000_000,
    };
    const boom = new Error('the change’s own error');
    try {
      // A committed action stays committed and `done`.
      await store.putHostedModelKey(ATHLETE_A, key);
      breakCheckpoint = true;
      const cleared = await store.recordOperatorAction(
        { actor: { source: 'cli' }, action: 'model_key_clear', at: 1_790_003_003 },
        async (inside) => ({ outcome: 'done', value: await inside.clearHostedModelKey(1) }),
      );
      expect(cleared.value).toBe(true);
      // A failed one keeps its own error.
      breakCheckpoint = false;
      await store.putHostedModelKey(ATHLETE_A, key);
      breakCheckpoint = true;
      await expect(
        store.recordOperatorAction(
          { actor: { source: 'cli' }, action: 'model_key_clear', at: 1_790_003_004 },
          async (inside) => {
            await inside.clearHostedModelKey(1);
            throw boom;
          },
        ),
      ).rejects.toBe(boom);
      expect(errors.mock.calls).toEqual([[SCRUB_CHECKPOINT_FAILED], [SCRUB_CHECKPOINT_FAILED]]);
    } finally {
      errors.mockRestore();
      breakCheckpoint = false;
      await store.close();
    }
    expect(SCRUB_CHECKPOINT_FAILED).not.toMatch(/[0-9]/);
    expect((await harness.read(wholeLog)).map((entry) => [entry.at, entry.outcome])).toEqual([
      [1_790_003_004, 'failed'],
      [1_790_003_003, 'done'],
    ]);
    // The failed clear was rolled back: the key put back before it is still held.
    expect(await harness.read((read) => read.getHostedModelKey())).toBeDefined();
  });
});
