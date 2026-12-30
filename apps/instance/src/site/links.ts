// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The links in the footer of the hosted instance's public pages (#5114): the
 * documents this instance serves and nothing it does not, so no page links to
 * a `not_found`.
 */

import { servedDocuments, type DocumentSettings } from '../documents/documents.ts';
import { LEGAL_PAGE_HEADING, LEGAL_PAGE_PATH, PROJECT_PRIVACY_PATH } from '../legal.ts';
import { TERMS_PAGE_HEADING, TERMS_PAGE_PATH } from '../terms.ts';
import { SUPPORT_URL, type SiteLink } from './page.ts';

/** The settings that decide what the public pages link to: `Config`, as far as they read it. */
export interface SiteSettings extends DocumentSettings {
  /** The terms this instance publishes, or `null`: linked only once they are published. */
  readonly terms: object | null;
  /** The operator's own privacy policy, which `/legal` names in place of the project's. */
  readonly legal: { readonly privacyPolicyUrl: string | null };
  /** Where the source of the running build is (AGPL-3.0 §13). */
  readonly sourceUrl: string;
}

export function siteLinks(settings: SiteSettings): readonly SiteLink[] {
  const { privacyPolicyUrl } = settings.legal;
  return [
    ...servedDocuments(settings).map(({ path, name }) => ({
      href: path === PROJECT_PRIVACY_PATH ? (privacyPolicyUrl ?? path) : path,
      text: name,
    })),
    ...(settings.terms === null ? [] : [{ href: TERMS_PAGE_PATH, text: TERMS_PAGE_HEADING }]),
    { href: LEGAL_PAGE_PATH, text: LEGAL_PAGE_HEADING },
    { href: SUPPORT_URL, text: 'Support' },
    { href: settings.sourceUrl, text: 'Source code' },
    { href: '/licences/third-party.txt', text: 'Third-party licences' },
  ];
}
