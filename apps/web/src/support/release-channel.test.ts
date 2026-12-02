// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { readReleaseChannel, releaseChannelText } from './release-channel';

describe('the release channel a build was made for (#1745)', () => {
  it('reads the two channels the release workflow sets', () => {
    expect(readReleaseChannel({ VITE_OYL_RELEASE_CHANNEL: 'play' })).toBe('play');
    expect(readReleaseChannel({ VITE_OYL_RELEASE_CHANNEL: 'direct' })).toBe('direct');
    expect(readReleaseChannel({ VITE_OYL_RELEASE_CHANNEL: ' direct\n' })).toBe('direct');
  });

  it('reads the iOS app’s two, the App Store and TestFlight (#3239)', () => {
    expect(readReleaseChannel({ VITE_OYL_RELEASE_CHANNEL: 'app-store' })).toBe('app-store');
    expect(readReleaseChannel({ VITE_OYL_RELEASE_CHANNEL: 'testflight' })).toBe('testflight');
  });

  it('claims no channel for a build that set none, or set something else', () => {
    for (const value of [
      undefined,
      '',
      'Play',
      'apk',
      'github',
      'App Store',
      'TestFlight',
      'ios',
    ]) {
      expect(
        readReleaseChannel({ VITE_OYL_RELEASE_CHANNEL: value }),
        String(value),
      ).toBeUndefined();
    }
    expect(readReleaseChannel({})).toBeUndefined();
  });
});

describe('the iOS sentences where no instance is offered (#1780)', () => {
  it.each(['app-store', 'testflight', undefined] as const)(
    'name no instance for the %s channel',
    (channel) => {
      expect(releaseChannelText(channel, 'ios', false)).not.toMatch(/instance/i);
      expect(releaseChannelText(channel, 'ios', false)).toMatch(/Export your rides/);
      expect(releaseChannelText(channel, 'ios', true)).toMatch(/instance/i);
    },
  );
});
