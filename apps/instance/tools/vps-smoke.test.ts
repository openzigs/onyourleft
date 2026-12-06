// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The pure parts of `vps-smoke-run.ts` (#3729), the client `deploy/vps/smoke.sh`
 * runs: the counts it prints, the wrong room code it tries, and the fresh key
 * each challenge carries. What it does over the network is `smoke.sh`'s to
 * prove, against the real stack.
 */

import { describe, expect, it } from 'vitest';

import { normaliseRoomCode } from '../src/rooms/code.ts';
import { challengeBody, tally, WRONG_ROOM_CODE } from './vps-smoke-run.ts';

describe('vps-smoke-run', () => {
  it('counts each status, so smoke.sh can read how many were limited', () => {
    expect(tally([200, 200, 429, 0, 200])).toEqual({ '200': 3, '429': 1, '0': 1 });
    expect(tally([])).toEqual({});
  });

  it('tries a well-formed room code, so a join is counted and answered not_found, never refused as malformed', () => {
    expect(normaliseRoomCode(WRONG_ROOM_CODE)).toBeDefined();
  });

  it('asks each challenge for a new key, so the per-key limit never answers before the per-address one', () => {
    const first = challengeBody().publicKey;
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(challengeBody().publicKey).not.toBe(first);
  });
});
