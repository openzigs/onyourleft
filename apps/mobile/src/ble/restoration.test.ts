// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { rideRestoration, type RideRestorationPlugin } from './restoration';

function scripted(): RideRestorationPlugin & { readonly calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    hold: (options) => {
      calls.push(['hold', options]);
      return Promise.resolve();
    },
    release: () => {
      calls.push('release');
      return Promise.resolve();
    },
  };
}

describe('rideRestoration (#1763)', () => {
  it('holds the sensors it is given, under `ids`, and releases them', async () => {
    const plugin = scripted();
    const restoration = rideRestoration(plugin);
    await restoration.hold(['A', 'B']);
    expect(plugin.calls).toEqual([['hold', { ids: ['A', 'B'] }]]);
    await restoration.release();
    expect(plugin.calls).toEqual([['hold', { ids: ['A', 'B'] }], 'release']);
  });

  it('hands the bridge a copy, never the caller’s own list', async () => {
    const plugin = scripted();
    const ids = ['A'];
    await rideRestoration(plugin).hold(ids);
    const sent = (plugin.calls[0] as [string, { ids: string[] }])[1].ids;
    expect(sent).toEqual(ids);
    expect(sent).not.toBe(ids);
  });

  it('passes a refusal through', async () => {
    const refusing: RideRestorationPlugin = {
      ...scripted(),
      hold: () =>
        Promise.reject(new Error('"RideRestoration" plugin is not implemented on android')),
    };
    await expect(rideRestoration(refusing).hold(['A'])).rejects.toThrow('not implemented');
  });
});
