// SPDX-License-Identifier: Apache-2.0

/**
 * #3424: the rules' version is a count that only goes up. A branch that
 * raised it to a number main had already passed (it set 3 when main held 8)
 * would keep rides ridden under #3424's re-solved plans beside rides ridden
 * without them. Raise this number with `GROUP_RIDE_CODE_VERSION`; the history
 * in `version.ts` names what each version changed.
 */

import { describe, expect, it } from 'vitest';

import { GROUP_RIDE_CODE_VERSION } from './version';

describe('the group ride rules version — #3424', () => {
  it('is 9: #3424 follows #3501’s 8, and is the newest rule change', () => {
    expect(GROUP_RIDE_CODE_VERSION).toBe(9);
  });
});
