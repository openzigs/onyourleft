// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Which wordings of the health-data consent this instance knows** (#3515,
 * ADR 0105 D-4.5 and its 2026-12-04 amendment, point 3).
 *
 * The app shows the rider the consent's words at sign-up, so the words are
 * the app's (`apps/web/src/privacy/health-data-consent.ts`) and the
 * instance cannot see them. What it can hold is **which** wording the rider
 * agreed to: the app sends the version it showed beside the consent, the
 * instance refuses a version not listed here, and stores the one it was given
 * beside the time (`athlete.health_data_consent_version`, migration 0059).
 * Each version's words are published in `docs/hosted/consumer-health-data.md`.
 *
 * ⚠️ **Add a version; never remove one.** A version a rider agreed to is the
 * evidence of what they agreed to, for as long as their account is kept. A
 * new wording is a new date here and in the app, in the same pull request,
 * and the old one stays listed so that an older app that still shows it can
 * still sign a rider up.
 */
export const HEALTH_DATA_CONSENT_VERSIONS: readonly string[] = ['2026-12-08'];

/** The newest wording: what the operator's own drill sends (`operator/drill-client.ts`). */
export const CURRENT_HEALTH_DATA_CONSENT_VERSION = HEALTH_DATA_CONSENT_VERSIONS.at(-1) as string;

/** Whether `version` is a wording this instance knows. */
export function isKnownHealthDataConsentVersion(version: unknown): version is string {
  return typeof version === 'string' && HEALTH_DATA_CONSENT_VERSIONS.includes(version);
}

/**
 * Whether a consent to `version` supersedes the stored one (#3982): a consent
 * with no version (given before migration 0059 kept one) is superseded by any,
 * and a versioned one only by a version listed after it. So an older app that
 * still shows an older wording cannot put a rider back on it, and agreeing
 * again to the same words changes nothing. A stored version this instance does
 * not list (one a later release recorded, before a rollback) is never
 * superseded: nothing here can say which of the two is newer, so the answer
 * the rider gave is kept.
 */
export function supersedesHealthDataConsent(
  version: string,
  stored: string | null,
  versions: readonly string[] = HEALTH_DATA_CONSENT_VERSIONS,
): boolean {
  if (stored === null) return true;
  const storedAt = versions.indexOf(stored);
  if (storedAt === -1) return false;
  return storedAt < versions.indexOf(version);
}
