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

/**
 * The instance's SEALED refusal of an app older than its operator's minimum
 * (#3510, ADR 0105 D-2.5): set after a compromised rotation of its identity
 * key, to the first build carrying the new card. Sealed, so an edge cannot
 * write it, and the app may tell the rider to update.
 */
export const APP_UPDATE_REQUIRED = 'app_update_required';

/** What the rider is told when the instance refuses this version of the app. Draft (#880). */
export const APP_UPDATE_TEXT =
  'This instance no longer accepts this version of the app, so nothing was sent. Update the app, ' +
  'then try again.';

/** Whether an answer from an instance is {@link APP_UPDATE_REQUIRED}. */
export function isAppUpdateRequired(body: unknown): boolean {
  return (body as { error?: { code?: unknown } } | null)?.error?.code === APP_UPDATE_REQUIRED;
}
