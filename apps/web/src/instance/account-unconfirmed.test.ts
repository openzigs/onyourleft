// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Which answers are the hosted sign-up's hold (#3983): a 403 naming
 * `account_unconfirmed`, as `apps/instance` §`errors.ts` sends it, and nothing
 * else. The ports that read it are tested through the real instance
 * (`leaderboard-port.test.ts`, `pacer-port.test.ts`, `hosted-settings.test.ts`).
 */

import { describe, expect, it } from 'vitest';

import { ACCOUNT_UNCONFIRMED_CODE, isAccountUnconfirmed } from './account-unconfirmed';

describe('isAccountUnconfirmed (#3983)', () => {
  it('is the 403 that names the hold', () => {
    expect(
      isAccountUnconfirmed({
        status: 403,
        body: { error: { code: ACCOUNT_UNCONFIRMED_CODE, message: 'Confirm.' } },
      }),
    ).toBe(true);
  });

  it('is no other answer', () => {
    for (const answer of [
      undefined,
      { status: 403 },
      { status: 403, body: null },
      { status: 403, body: { error: { code: 'not_eligible' } } },
      { status: 403, body: { error: 'account_unconfirmed' } },
      { status: 400, body: { error: { code: ACCOUNT_UNCONFIRMED_CODE } } },
      { status: 200, body: { error: { code: ACCOUNT_UNCONFIRMED_CODE } } },
    ]) {
      expect(isAccountUnconfirmed(answer), JSON.stringify(answer)).toBe(false);
    }
  });
});
