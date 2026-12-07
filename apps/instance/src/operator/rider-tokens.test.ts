// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `rider-tokens revoke` (#3886): after a restore from a compromise, every
 * rider session ended and every unused invite voided, in one transaction with
 * an operator log entry that carries the counts and no token.
 *
 * Run as the CLI runs it (`runCommand`, which `cli.ts` only calls with its
 * arguments and environment), beside a RUNNING instance on the same file, and
 * read back through the paths a rider meets: a revoked session's bearer token
 * on a sealed route, and a voided invite at registration.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { sha256Hex } from '../auth/crypto.ts';
import { testDevice } from '../auth/identity-testing.ts';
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

/** The world's clock moved past the host's, so the instance judges after the command ran. */
function afterTheCommand(w: ModerationWorld): void {
  w.clock.ms = Math.max(w.clock.ms, Date.now()) + 60_000;
}

describe('operator rider-tokens revoke (#3886)', () => {
  it('ends every rider session and voids every unused invite, read back through a sealed route and registration', async () => {
    const w = await start();
    const spent = await mintInvite(w);
    const riderDevice = await testDevice();
    const signedUp = await w.signIn(riderDevice, { inviteCode: spent });
    expect(signedUp.status).toBe(200);
    const riderToken = signedUp.body.sessionToken as string;
    const outstanding = await mintInvite(w);
    const another = await mintInvite(w);
    // An invite whose life already ended is void already: not counted again.
    const lapsed = await mintInvite(w);
    write(
      w,
      'UPDATE invite_code SET expires_at = 1 WHERE code_sha256 = ?',
      // As the instance stores it: the code without its dashes.
      await sha256Hex(lapsed.replaceAll('-', '')),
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
    // Two sessions: the owner's and the rider's. Two invites: one was spent, one had lapsed.
    expect(JSON.parse(ran.stdout)).toEqual({
      command: 'rider-tokens revoke',
      sessionsRevoked: 2,
      invitesVoided: 2,
    });

    // The running instance refuses each bearer token at once, with no restart.
    afterTheCommand(w);
    expect((await riderAccount(riderToken)).status).toBe(401);
    expect((await w.as(w.owner, 'GET', '/v1/auth/account')).status).toBe(401);
    const sessions = rowsOf(w, 'session');
    expect(sessions.every((row) => row.revoked_at !== null)).toBe(true);
    const deputyHash = await sha256Hex(w.deputy.token);
    expect(sessions.find((row) => row.token_sha256 === deputyHash)?.revoked_at).toBe(5);

    // A voided invite registers nobody, and the refusal spends nothing.
    for (const code of [outstanding, another]) {
      const refused = await w.signIn(await testDevice(), { inviteCode: code });
      expect(codeOf(refused.body)).toBe('code_expired');
    }
    expect(rowsOf(w, 'athlete')).toHaveLength(3);
    expect(rowsOf(w, 'invite_code').filter((row) => row.used_at !== null)).toHaveLength(1);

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
    expect((await riderAccount(back.body.sessionToken as string)).status).toBe(200);

    // One entry a run, from the host, naming no athlete and no token: counts only.
    const entries = rowsOf(w, 'operator_log').filter(
      (row) => row.action === 'rider_tokens_revoked',
    );
    expect(entries).toEqual([
      expect.objectContaining({
        source: 'cli',
        actor_athlete_id: null,
        detail: 'sessions_revoked=2,invites_voided=2',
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
