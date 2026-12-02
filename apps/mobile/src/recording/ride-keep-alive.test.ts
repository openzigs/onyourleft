// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { rideKeepAlive, type RideKeepAlivePlugin } from './ride-keep-alive';

/** `RideKeepAlivePlugin.swift` as the bridge would answer, logging every call. */
function scripted(backgroundModes: unknown): RideKeepAlivePlugin & { readonly calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    start: () => {
      calls.push('start');
      return Promise.resolve({ backgroundModes } as { backgroundModes: string[] });
    },
    stop: () => {
      calls.push('stop');
      return Promise.resolve();
    },
  };
}

describe('rideKeepAlive — the iOS keep-alive, V1 (#1765)', () => {
  it('starts the plugin to keep a ride alive, and stops it to let the ride sleep', async () => {
    const plugin = scripted(['bluetooth-central']);
    const keepAlive = rideKeepAlive(plugin);
    await keepAlive.keepRideAlive();
    expect(plugin.calls).toEqual(['start']);
    await keepAlive.letRideSleep();
    expect(plugin.calls).toEqual(['start', 'stop']);
  });

  it('refuses when the built app does not declare bluetooth-central, naming the key and not the list', async () => {
    const keepAlive = rideKeepAlive(scripted(['audio']));
    await expect(keepAlive.keepRideAlive()).rejects.toThrow(
      'UIBackgroundModes must include bluetooth-central',
    );
    await expect(keepAlive.keepRideAlive()).rejects.not.toThrow('audio');
  });

  it('refuses, rather than throwing a TypeError, when the bridge answers nothing', async () => {
    const silent: RideKeepAlivePlugin = {
      ...scripted(['bluetooth-central']),
      start: async () => Promise.resolve(undefined as unknown as { backgroundModes: string[] }),
    };
    await expect(rideKeepAlive(silent).keepRideAlive()).rejects.toThrow(
      'UIBackgroundModes must include bluetooth-central',
    );
  });

  it('refuses when the reply carries no list at all', async () => {
    for (const malformed of [undefined, null, 'bluetooth-central', 7, {}]) {
      await expect(rideKeepAlive(scripted(malformed)).keepRideAlive()).rejects.toThrow(
        'UIBackgroundModes must include bluetooth-central',
      );
    }
  });

  it('passes a bridge refusal through, for the ride controller to decide about', async () => {
    const refusing: RideKeepAlivePlugin = {
      ...scripted(['bluetooth-central']),
      start: () => Promise.reject(new Error('"RideKeepAlive" plugin is not implemented on ios')),
    };
    await expect(rideKeepAlive(refusing).keepRideAlive()).rejects.toThrow('not implemented');
  });
});
