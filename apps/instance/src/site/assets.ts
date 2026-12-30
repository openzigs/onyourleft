// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The pictures and the typeface of the hosted instance's public pages**
 * (#5114): the project's logo, its icon, Barlow, and the menus' landscape, carried in
 * the page itself, so no page asks any origin for anything, this one included.
 *
 * ## One source each
 *
 * - `built.json` (read by `built.ts`) holds {@link SITE_ASSET_SOURCES}, files of the
 *   app (`apps/web`, each a row in `ASSETS.toml`), as base64.
 *   `tools/write-site-assets.ts` writes it:
 *
 *       pnpm --filter @onyourleft/instance run site:generate
 *
 *   The type and the icon are the files' own bytes, and `site.test.ts` builds
 *   them again. The logo is encoded again ({@link LOGO_ENCODER}), because the
 *   app's is lossless and three quarters of the welcome page. CI has no
 *   encoder, so the test compares {@link logoRecord} instead: another source,
 *   or other settings, fails until the tool is run.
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

/**
 * How the logo is made smaller: libwebp's own `cwebp`, at every pixel of the
 * source, lossy at a quality whose loss does not show at three times its size.
 * The tool refuses any other version, because another makes other bytes.
 */
export const LOGO_ENCODER = {
  version: '1.6.0',
  options: ['-q', '82', '-alpha_q', '80', '-m', '6', '-sharp_yuv', '-metadata', 'none'],
} as const;

/** What the committed logo was made from and how, given its source's SHA-256 in hex. */
export const logoRecord = (sourceSha256: string): string =>
  `cwebp ${LOGO_ENCODER.version} ${LOGO_ENCODER.options.join(' ')} of sha256:${sourceSha256}`;

/** Each asset as base64, and `logoMade`, the {@link logoRecord} of the logo here. */
export type SiteAssets = Readonly<Record<keyof typeof SITE_ASSET_SOURCES | 'logoMade', string>>;

/** Every asset, from `read` (a file's bytes as base64, by its path in the repository) and the logo as encoded. */
export function buildSiteAssets(
  read: (source: string) => string,
  { logo, logoMade }: Pick<SiteAssets, 'logo' | 'logoMade'>,
): SiteAssets {
  return {
    barlow700: read(SITE_ASSET_SOURCES.barlow700),
    barlow800: read(SITE_ASSET_SOURCES.barlow800),
    favicon: read(SITE_ASSET_SOURCES.favicon),
    logo,
    logoMade,
  };
}

/** `built.json`'s text, exactly as the tool writes it and the test compares it. */
export function siteAssetsText(assets: SiteAssets): string {
  return `${JSON.stringify(assets, null, 2)}\n`;
}
