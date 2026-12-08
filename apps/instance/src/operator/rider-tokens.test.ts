// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `rider-tokens revoke` (#3886): after a restore from a compromise, every
 * rider session ended and every unused invite and link code voided (#3889),
 * in one transaction with an operator log entry that carries the counts and
 * no token.
 *
 * Run as the CLI runs it (`runCommand`, which `cli.ts` only calls with its
 * arguments and environment), beside a RUNNING instance on the same file, and
 * read back through the paths a rider meets: a revoked session's bearer token
 * on a sealed route, a voided invite at registration, and a voided link code
 * at `/v1/auth/link`.
 */

import { LINK_PURPOSE } from '@onyourleft/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { sha256Hex } from '../auth/crypto.ts';
import { testDevice, type TestDevice } from '../auth/identity-testing.ts';
import {
  codeOf,
  startModerationWorld,
  type ModerationWorld,
} from '../moderation/moderation-testing.ts';
import { openDatabase } from '../store/node-sqlite.ts';
import { runCommand } from './run.ts';

let world: ModerationWorld | undefined;
afterEach(async () => {
  await world?.close();
  world = undefined;
});

/**
 * An invite-only instance whose clock starts at the real time: the command
 * reads the host's clock, as it does on the box beside the instance.
 */
async function start(): Promise<ModerationWorld> {
  world = await startModerationWorld({ registration: 'invite', startsAt: Date.now() });
  return world;
}

/** The command through `run.ts`, with what it wrote to standard output and error. */
async function runHere(w: ModerationWorld, ...args: string[]) {
  let stdout = '';
  let stderr = '';
  const out = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    stdout += String(chunk);
    return true;
  });
  const err = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    stderr += String(chunk);
    return true;
  });
  try {
    const status = await runCommand(args, { database: w.path, blobs: `${w.path}.blobs` });
    return { status, stdout, stderr };
  } finally {
    out.mockRestore();
    err.mockRestore();
  }
}

/** Every row of `table`, read on a fresh connection to the world's file. */
function rowsOf(w: ModerationWorld, table: string): Record<string, unknown>[] {
  const database = openDatabase(w.path);
  try {
    return database.prepare(`SELECT * FROM ${table}`).all();
  } finally {
    database.close();
  }
}

/** One statement on a fresh connection to the world's file: how a test sets a row up. */
function write(w: ModerationWorld, statement: string, ...values: (string | number)[]): void {
  const database = openDatabase(w.path);
  try {
    database.prepare(statement).run(...values);
  } finally {
    database.close();
  }
}

async function mintInvite(w: ModerationWorld): Promise<string> {
  const minted = await w.as(w.owner, 'POST', '/v1/moderation/invites', {
    reason: 'Tuesday group',
  });
  expect(minted.status).toBe(200);
  return (minted.body as { inviteCode: string }).inviteCode;
}

async function mintLinkCode(w: ModerationWorld, token: string): Promise<string> {
  const minted = await w.call('POST', '/v1/auth/link-codes', { token });
  expect(minted.status).toBe(200);
  return (minted.body as { linkCode: string }).linkCode;
}

/** `device` asks to join the athlete whose device minted `linkCode`. */
async function link(w: ModerationWorld, device: TestDevice, linkCode: string) {
  return w.call('POST', '/v1/auth/link', {
    body: {
      ...(await device.statement(await w.nonceFor(device), { purpose: LINK_PURPOSE })),
      linkCode,
    },
  });
}

/**
 * The world's clock set to the very second the last run voided at, as its
 * operator log entry records it (#3889): a void even one second late would
 * leave an invite spendable at this moment.
 */
function atTheCommand(w: ModerationWorld): void {
  const entries = rowsOf(w, 'operator_log').filter((row) => row.action === 'rider_tokens_revoked');
  w.clock.ms = Number(entries.at(-1)?.at) * 1000;
}

describe('operator rider-tokens revoke (#3886)', () => {
  it('ends every rider session and voids every unused invite and link code, read back through a sealed route, registration and linking', async () => {
    const w = await start();
    const spent = await mintInvite(w);
    const riderDevice = await testDevice();
    const signedUp = await w.signIn(riderDevice, { inviteCode: spent });
    expect(signedUp.status).toBe(200);
    const riderToken = signedUp.body.sessionToken as string;
    const outstanding = await mintInvite(w);
    const another = await mintInvite(w);
    // A link code the rider's session minted, as a stolen token could (#3889).
    const riderLink = await mintLinkCode(w, riderToken);
    // An invite whose life the clock says has ended is voided too, whatever
    // the clock says (#3900): the box's clock may be the one that is wrong.
    const lapsed = await mintInvite(w);
    write(
      w,
      'UPDATE invite_code SET expires_at = 1 WHERE code_sha256 = ?',
      // As the instance stores it: the code without its dashes.
      await sha256Hex(lapsed.replaceAll('-', '')),
    );
    // An invite an earlier run voided is void already: not counted again.
    const voided = await mintInvite(w);
    write(
      w,
      'UPDATE invite_code SET expires_at = 0 WHERE code_sha256 = ?',
      await sha256Hex(voided.replaceAll('-', '')),
    );
    // A session its rider already ended keeps the moment they ended it.
    write(
      w,
      'UPDATE session SET revoked_at = 5 WHERE token_sha256 = ?',
      await sha256Hex(w.deputy.token),
    );

    // The live sessions work before the command.
    const riderAccount = (token: string) => w.call('GET', '/v1/auth/account', { token });
    expect((await riderAccount(riderToken)).status).toBe(200);
    expect((await w.as(w.owner, 'GET', '/v1/auth/account')).status).toBe(200);

    const ran = await runHere(w, 'rider-tokens', 'revoke');
    expect(ran.stderr).toBe('');
    expect(ran.status).toBe(0);
    // Two sessions: the owner's and the rider's. Three invites: of the five,
    // one was spent and one was voided already.
    expect(JSON.parse(ran.stdout)).toEqual({
      command: 'rider-tokens revoke',
      sessionsRevoked: 2,
      invitesVoided: 3,
    });

    // The running instance refuses each bearer token at once, with no restart.
    atTheCommand(w);
    expect((await riderAccount(riderToken)).status).toBe(401);
    expect((await w.as(w.owner, 'GET', '/v1/auth/account')).status).toBe(401);
    const sessions = rowsOf(w, 'session');
    expect(sessions.every((row) => row.revoked_at !== null)).toBe(true);
    const deputyHash = await sha256Hex(w.deputy.token);
    expect(sessions.find((row) => row.token_sha256 === deputyHash)?.revoked_at).toBe(5);

    // A voided invite registers nobody, and the refusal spends nothing.
    for (const code of [outstanding, another, lapsed, voided]) {
      const refused = await w.signIn(await testDevice(), { inviteCode: code });
      expect(codeOf(refused.body)).toBe('code_expired');
    }
    expect(rowsOf(w, 'athlete')).toHaveLength(3);
    expect(rowsOf(w, 'invite_code').filter((row) => row.used_at !== null)).toHaveLength(1);

    // A voided link code adds no device's key to the rider (#3889).
    const linked = await link(w, await testDevice(), riderLink);
    expect(codeOf(linked.body)).toBe('code_used');
    expect(rowsOf(w, 'device_key')).toHaveLength(3);

    // Run again, nothing is left to end.
    const twice = await runHere(w, 'rider-tokens', 'revoke');
    expect(JSON.parse(twice.stdout)).toEqual({
      command: 'rider-tokens revoke',
      sessionsRevoked: 0,
      invitesVoided: 0,
    });

    // A rider is not locked out: their device key signs in again, and the new session works.
    const back = await w.signIn(riderDevice);
    expect(back.status).toBe(200);
    const backToken = back.body.sessionToken as string;
    expect((await riderAccount(backToken)).status).toBe(200);
    // And a link code minted after the command links a device as before.
    const fresh = await link(w, await testDevice(), await mintLinkCode(w, backToken));
    expect(fresh.status).toBe(200);

    // One entry a run, from the host, naming no athlete and no token: counts only.
    const entries = rowsOf(w, 'operator_log').filter(
      (row) => row.action === 'rider_tokens_revoked',
    );
    expect(entries).toEqual([
      expect.objectContaining({
        source: 'cli',
        actor_athlete_id: null,
        detail: 'sessions_revoked=2,invites_voided=3',
        outcome: 'done',
      }),
      expect.objectContaining({
        source: 'cli',
        actor_athlete_id: null,
        detail: 'sessions_revoked=0,invites_voided=0',
        outcome: 'done',
      }),
    ]);
  });

  it('voids a link code the box’s clock already counts as expired, so a corrected clock cannot revive it (#3894)', async () => {
    const w = await start();
    const riderDevice = await testDevice();
    const signedUp = await w.signIn(riderDevice, { inviteCode: await mintInvite(w) });
    const riderLink = await mintLinkCode(w, signedUp.body.sessionToken as string);
    // A new box whose clock runs fast: the command's moment is past the
    // code's expiry, while the true time, which the instance reads once the
    // clock is put right, is before it.
    const expiresAt = Math.floor(Date.now() / 1000) - 60;
    // The world's one link code.
    write(w, 'UPDATE link_code SET expires_at = ?', expiresAt);
    expect(rowsOf(w, 'link_code')).toHaveLength(1);

    const ran = await runHere(w, 'rider-tokens', 'revoke');
    expect(ran.status).toBe(0);

    // The clock put right: the code's life has not ended, and it adds no key.
    w.clock.ms = (expiresAt - 60) * 1000;
    const linked = await link(w, await testDevice(), riderLink);
    expect(codeOf(linked.body)).toBe('code_used');
    expect(rowsOf(w, 'device_key')).toHaveLength(3);
  });

  it('voids every unused invite whatever the box’s clock says, so a corrected clock cannot revive one (#3900)', async () => {
    const w = await start();
    // A new box whose clock runs fast: the command reads its moment from it.
    const live = await mintInvite(w);
    // An invite the fast clock already counts as expired, whose life has not
    // ended by the true time.
    const lapsedEarly = await mintInvite(w);
    const expiresAt = Math.floor(Date.now() / 1000) - 60;
    write(
      w,
      'UPDATE invite_code SET expires_at = ? WHERE code_sha256 = ?',
      expiresAt,
      await sha256Hex(lapsedEarly.replaceAll('-', '')),
    );

    const ran = await runHere(w, 'rider-tokens', 'revoke');
    expect(ran.status).toBe(0);
    expect(JSON.parse(ran.stdout)).toMatchObject({ invitesVoided: 2 });

    // The clock put right: before the early invite's expiry, and so an hour
    // and more before the command's moment. Neither invite registers anybody.
    w.clock.ms = (expiresAt - 3600) * 1000;
    for (const code of [live, lapsedEarly]) {
      const refused = await w.signIn(await testDevice(), { inviteCode: code });
      expect(codeOf(refused.body)).toBe('code_expired');
    }
    expect(rowsOf(w, 'invite_code').filter((row) => row.used_at !== null)).toEqual([]);

    // Run again: nothing is left to void.
    const twice = await runHere(w, 'rider-tokens', 'revoke');
    expect(JSON.parse(twice.stdout)).toMatchObject({ invitesVoided: 0 });
  });

  it.each([
    ['the invites’ update', 'invite_code'],
    ['the link codes’ update', 'link_code'],
  ])(
    'keeps nothing when %s fails: every session, invite and link code works as before (#3889)',
    async (_, table) => {
      const w = await start();
      const riderDevice = await testDevice();
      const signedUp = await w.signIn(riderDevice, { inviteCode: await mintInvite(w) });
      const riderToken = signedUp.body.sessionToken as string;
      const outstanding = await mintInvite(w);
      const riderLink = await mintLinkCode(w, riderToken);
      // The update after the sessions' fails, inside the command's transaction.
      write(
        w,
        `CREATE TRIGGER refuse_the_void BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT, 'refused by the test'); END`,
      );

      const ran = await runHere(w, 'rider-tokens', 'revoke');
      expect(ran.status).toBe(1);
      expect(ran.stdout).toBe('');
      expect(ran.stderr).toBe('the command failed (Error)\n');
      write(w, 'DROP TRIGGER refuse_the_void');

      // Nothing the command wrote was kept: the sessions' update rolled back too.
      expect((await w.call('GET', '/v1/auth/account', { token: riderToken })).status).toBe(200);
      expect((await w.as(w.owner, 'GET', '/v1/auth/account')).status).toBe(200);
      expect(rowsOf(w, 'session').filter((row) => row.revoked_at !== null)).toEqual([]);
      expect((await w.signIn(await testDevice(), { inviteCode: outstanding })).status).toBe(200);
      expect((await link(w, await testDevice(), riderLink)).status).toBe(200);
      // The attempt is logged as failed, with no counts.
      expect(
        rowsOf(w, 'operator_log').filter((row) => row.action === 'rider_tokens_revoked'),
      ).toEqual([expect.objectContaining({ source: 'cli', outcome: 'failed', detail: null })]);
    },
  );

  it('refuses anything after `revoke`, and a missing database, writing nothing', async () => {
    const w = await start();
    const extra = await runHere(w, 'rider-tokens', 'revoke', '--all');
    expect(extra.status).toBe(1);
    expect(extra.stderr).toMatch(/^usage:/);
    const bare = await runHere(w, 'rider-tokens');
    expect(bare.status).toBe(1);
    expect((await w.as(w.owner, 'GET', '/v1/auth/account')).status).toBe(200);
    expect(
      rowsOf(w, 'operator_log').filter((row) => row.action === 'rider_tokens_revoked'),
    ).toEqual([]);

    let stderr = '';
    const err = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderr += String(chunk);
      return true;
    });
    try {
      const status = await runCommand(['rider-tokens', 'revoke'], {
        database: `${w.path}.missing`,
      });
      expect(status).toBe(1);
    } finally {
      err.mockRestore();
    }
    expect(stderr).toBe('There is no database here.\n');
  });
});
