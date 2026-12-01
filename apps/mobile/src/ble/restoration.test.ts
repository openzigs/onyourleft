// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { rideRestoration, type RideRestorationPlugin } from './restoration';

function scripted(
  relaunched: unknown = { relaunched: false },
): RideRestorationPlugin & { readonly calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    relaunched: () => {
      calls.push('relaunched');
      return Promise.resolve(relaunched as { relaunched: boolean });
    },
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

  it('names the recording it holds for, and sends no recording for a hold that names none', async () => {
    const plugin = scripted();
    const restoration = rideRestoration(plugin);
    await restoration.hold(['A'], 'ride-1');
    await restoration.hold(['A']);
    expect(plugin.calls).toEqual([
      ['hold', { ids: ['A'], sessionId: 'ride-1' }],
      ['hold', { ids: ['A'] }],
    ]);
  });

  it('answers the relaunch’s recording only on relaunched exactly true with an id', async () => {
    const plugin = scripted({ relaunched: true, sessionId: 'ride-1' });
    expect(await rideRestoration(plugin).relaunchedSession()).toBe('ride-1');
    expect(plugin.calls).toEqual(['relaunched']);
    for (const answer of [
      { relaunched: true },
      { relaunched: true, sessionId: '' },
      { relaunched: true, sessionId: 7 },
      { relaunched: false, sessionId: 'ride-1' },
      { relaunched: 'true', sessionId: 'ride-1' },
      { relaunched: false },
      {},
      null,
      undefined,
    ]) {
      expect(await rideRestoration(scripted(answer)).relaunchedSession()).toBeUndefined();
    }
  });
});
