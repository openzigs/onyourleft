// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Where the app's version comes from, for every build** (#3913, ADR 0109
 * D-7): `apps/mobile/package.json`'s `version`, which the release workflow
 * (`.github/workflows/release.yml`) holds equal to Android's `versionName`
 * and to the release tag — the one number a release states. `apps/web`'s own
 * `package.json` says `0.0.0` and is never released, so it is not the source.
 *
 * `vite.config.ts` and `vitest.config.ts` both define `__OYL_APP_VERSION__`
 * from {@link appVersionDefine}, so the web build, the native shells' build
 * of it, and the tests send the same value. A version that fails the
 * instance's grammar (`@onyourleft/domain` §`isAppVersion`) fails the build
 * here rather than being counted as *other* on every instance.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * `@onyourleft/domain` §`isAppVersion`'s grammar, restated: Vite loads this
 * file to read its own config, and Node cannot load the domain package's
 * extensionless imports there. `app-version.test.ts` holds the two equal.
 */
export const APP_VERSION_GRAMMAR =
  /^(?:0|[1-9][0-9]{0,3})\.(?:0|[1-9][0-9]{0,3})\.(?:0|[1-9][0-9]{0,3})$/;

/** The release version, read from `apps/mobile/package.json` under `repositoryRoot`. */
export function releaseVersion(repositoryRoot: string): string {
  const manifest = JSON.parse(
    readFileSync(join(repositoryRoot, 'apps/mobile/package.json'), 'utf8'),
  ) as { version?: unknown };
  const version = manifest.version;
  if (typeof version !== 'string' || !APP_VERSION_GRAMMAR.test(version)) {
    throw new Error(
      'apps/mobile/package.json’s version is not three dot-separated numbers of at most four digits, which every sealed request’s appVersion must be (ADR 0109 D-7).',
    );
  }
  return version;
}

/** Vite's `define` for the version: `__OYL_APP_VERSION__`, a JSON string literal. */
export function appVersionDefine(repositoryRoot: string): Record<string, string> {
  return { __OYL_APP_VERSION__: JSON.stringify(releaseVersion(repositoryRoot)) };
}
