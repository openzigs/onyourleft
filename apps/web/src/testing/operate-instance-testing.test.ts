// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Operate area's test worlds (#3943): a closed world's device stores are
 * taken back and a later world's devices sign with them, while within one
 * world every device still holds a key of its own — and a world over a
 * taken-back store is still a world its owner owns.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { createOperatePort } from '../instance/operate-port';
import { closeOperateWorlds, keylessOwner, operatedWorld } from './operate-instance-testing';

afterEach(async () => {
  await closeOperateWorlds();
});

describe('the Operate test worlds’ devices — #3943', () => {
  it('signs a later world’s devices with the keys a closed world gave back, each its own', async () => {
    const first = await operatedWorld();
    const given = [first.owner, first.deputy, first.rider].map((device) => device.publicKey);
    expect(new Set(given).size).toBe(3);
    await closeOperateWorlds();

    const later = await operatedWorld();
    const taken = [later.owner, later.deputy, later.rider].map((device) => device.publicKey);
    expect(new Set(taken).size).toBe(3);
    expect(new Set(taken)).toEqual(new Set(given));
    // The world is the later one's: its owner owns it, and its deputy does not.
    expect(await createOperatePort(later.owner.dependencies).standing()).toBe('owner');
    expect(await createOperatePort(later.deputy.dependencies).standing()).toBe('not-owner');

    // A device made while every store is in use takes none of theirs.
    const another = await keylessOwner();
    expect(taken).not.toContain(another.publicKey);
  });
});
