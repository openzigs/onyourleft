// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The app's version, as every sealed request's frame header carries it
 * (#3913, ADR 0109 D-7): `__OYL_APP_VERSION__`, which `vite.config.ts`
 * defines from the release version (`tools/app-version/app-version.ts` says
 * where that comes from). `undefined` in a build that does not define it — a
 * request then carries none, and is counted as an app older than the build.
 */

declare const __OYL_APP_VERSION__: string | undefined;

export const APP_VERSION: string | undefined =
  typeof __OYL_APP_VERSION__ === 'string' ? __OYL_APP_VERSION__ : undefined;
