// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The web build's `appVersion` (#3913, ADR 0109 D-7): named, from the release
 * version, defined for the build, and — what a built app sends — passing the
 * instance's grammar.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isAppVersion } from '@onyourleft/domain';
import { describe, expect, it } from 'vitest';

import { APP_VERSION } from '../../src/instance/app-version';
import { APP_VERSION_GRAMMAR, appVersionDefine, releaseVersion } from './app-version';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

describe('the app version every sealed request carries — #3913, ADR 0109 D-7', () => {
  it('is the release version, which the release workflow holds equal to versionName and the tag', () => {
    const gradle = readFileSync(join(ROOT, 'apps/mobile/android/app/build.gradle'), 'utf8');
    const versionName = /versionName "([^"]+)"/.exec(gradle)?.[1];
    expect(releaseVersion(ROOT)).toBe(versionName);
  });

  it('passes the instance’s grammar, which the build’s own check restates exactly', () => {
    expect(isAppVersion(releaseVersion(ROOT))).toBe(true);
    for (const value of ['0.0.0', '1.2.3', '9999.0.1', '01.2.3', '1.2', '10000.0.0', '1.2.3.4']) {
      expect(APP_VERSION_GRAMMAR.test(value)).toBe(isAppVersion(value));
    }
  });

  it('is what the built app sends: the same define in vite.config.ts and in the tests', () => {
    expect(APP_VERSION).toBe(releaseVersion(ROOT));
    expect(isAppVersion(APP_VERSION)).toBe(true);
    expect(JSON.parse(appVersionDefine(ROOT).__OYL_APP_VERSION__ ?? 'null')).toBe(APP_VERSION);
    const config = readFileSync(join(ROOT, 'apps/web/vite.config.ts'), 'utf8');
    expect(config).toMatch(/define:\s*\{[^}]*\.\.\.appVersionDefine\(/);
  });
});
