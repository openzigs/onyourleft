// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #5059: the files that keep their names, read from the directory a browser
 * copy put them in — through the functions the game and the camera call.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

import { poseAssetUrl } from '../camera/pose-runtime';
import { realisticUrl } from '../game/realistic-assets';
import { REALISTIC_TRANSCODER_DIRECTORY } from '../game/transcoder-files';

import { poseDirectory, realisticDirectory } from './versioned-files';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('where a fixed-name file is served from — #5059', () => {
  it('is where it has always been, in a build that moved nothing', () => {
    expect(realisticUrl('sky.hdr')).toBe('/realistic/sky.hdr');
    expect(realisticDirectory(REALISTIC_TRANSCODER_DIRECTORY)).toBe('realistic/basis/');
    expect(poseDirectory()).toBe('pose/');
    expect(poseAssetUrl('a.task', '/', 'https://app.example')).toBe(
      'https://app.example/pose/a.task',
    );
  });

  it('is the directory the build named, in a browser copy', () => {
    vi.stubEnv('VITE_OYL_REALISTIC_DIRECTORY', 'realistic/0123456789ab/');
    vi.stubEnv('VITE_OYL_POSE_DIRECTORY', 'pose/ba9876543210/');
    expect(realisticUrl('sky.hdr')).toBe('/realistic/0123456789ab/sky.hdr');
    expect(realisticDirectory(REALISTIC_TRANSCODER_DIRECTORY)).toBe(
      'realistic/0123456789ab/basis/',
    );
    expect(poseAssetUrl('a.task', '/', 'https://app.example')).toBe(
      'https://app.example/pose/ba9876543210/a.task',
    );
  });
});
