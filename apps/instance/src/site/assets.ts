// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The pictures and the typeface of the hosted instance's public pages**
 * (#5114): the project's logo, its icon, Barlow, and the menus' landscape, carried in
 * the page itself, so no page asks any origin for anything, this one included.
 *
 * ## One source each
 *
 * - `built.json` (read by `built.ts`) holds the bytes of {@link SITE_ASSET_SOURCES}, files of the
 *   app (`apps/web`, each a row in `ASSETS.toml`), as base64.
 *   `tools/write-site-assets.ts` writes it, and `site.test.ts` builds it again
 *   and fails when the committed file is not what that writes:
 *
 *       pnpm --filter @onyourleft/instance run site:generate
 *
 * - `scene.json` holds the illustration kit's sky, hills and road
 *   (`apps/web/src/design/illustration/`) as the markup React draws.
 *   `apps/web/src/a11y/instance-pages.a11y.test.ts` draws them again and
 *   compares, because this package may not import that one.
 *
 * Barlow is under the SIL Open Font License 1.1, whose notice is in
 * `third-party.txt` (`third-party-notices.json` §`committedFonts`).
 */

/** Each asset, and the file of the repository it is a copy of. */
export const SITE_ASSET_SOURCES = {
  barlow700: 'apps/web/src/design/fonts/barlow-latin-700.woff2',
  barlow800: 'apps/web/src/design/fonts/barlow-latin-800.woff2',
  favicon: 'apps/web/public/favicon.png',
  logo: 'apps/web/src/brand/logo-dark.webp',
} as const;

export type SiteAssets = Readonly<Record<keyof typeof SITE_ASSET_SOURCES, string>>;

/** Every asset, from `read` (a file's bytes as base64, by its path in the repository). */
export function buildSiteAssets(read: (source: string) => string): SiteAssets {
  return Object.fromEntries(
    Object.entries(SITE_ASSET_SOURCES).map(([name, source]) => [name, read(source)]),
  ) as SiteAssets;
}

/** `built.json`'s text, exactly as the tool writes it and the test compares it. */
export function siteAssetsText(assets: SiteAssets): string {
  return `${JSON.stringify(assets, null, 2)}\n`;
}
