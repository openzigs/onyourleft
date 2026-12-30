// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The frame of the hosted instance's public pages** (#5114): one header, one
 * footer, one sheet and one set of headers for the welcome page, the
 * project's documents, the terms, the legal page and the page for an address
 * that is not there.
 *
 * Only an instance that serves the project's documents
 * (`OYL_INSTANCE_PROJECT_DOCUMENTS=on`) draws any of this. A self-hosted
 * instance's `/legal` and `/terms` stay `html.ts` §`htmlPage`, as they were:
 * this frame links to a welcome page that instance does not have.
 *
 * ⚠️ **A page here asks for nothing.** The sheet is inline, and the type, the
 * icon and the landscape are in it or in the markup, so
 * {@link siteHeaders}'s policy allows a `data:` font and picture, the one
 * sheet by its SHA-256, and nothing else: no script, no form, no origin.
 */

import { escapeHtml, htmlPage, PAGE_MAIN_ID, WORDMARK } from '../html.ts';
import { SITE_ASSETS } from './built.ts';
import { SITE_STYLE, SITE_STYLE_WITHOUT_TYPE } from './style.ts';

/** A link by its words: a path on this instance, or a whole `https:` address. */
export interface SiteLink {
  readonly href: string;
  readonly text: string;
}

/** The welcome page's path, which the name in the header links to. */
export const WELCOME_PATH = '/';

/** The id of the welcome page's section on getting the app. */
export const GET_THE_APP_ID = 'get-the-app';

/** Where a rider asks for help: the support address both stores give. */
export const SUPPORT_URL = 'https://github.com/openzigs/onyourleft/issues';

/**
 * The header's links. The account page's link goes here, last, when the
 * hosted instance has one (#3517); until then nothing on these pages says
 * there is anything to sign in to.
 */
const HEADER_LINKS: readonly SiteLink[] = [
  { href: `${WELCOME_PATH}#${GET_THE_APP_ID}`, text: 'Get the app' },
  { href: SUPPORT_URL, text: 'Support' },
];

/** `<a>` for `link`, both halves escaped. */
export const anchor = ({ href, text }: SiteLink, className?: string): string =>
  `<a${className === undefined ? '' : ` class="${className}"`} href="${escapeHtml(href)}">${escapeHtml(text)}</a>`;

const list = (links: readonly SiteLink[]): string =>
  `<ul class="links">${links.map((link) => `<li>${anchor(link)}</li>`).join('')}</ul>`;

/** What one page puts in the frame. `body` is markup the caller escaped. */
export interface SitePage {
  readonly title: string;
  readonly body: string;
  /** The footer's links: what this instance serves (`links.ts` §`siteLinks`). */
  readonly footer: readonly SiteLink[];
  /** The welcome page's own layout, whose `main` is the width of the window. */
  readonly welcome?: true;
  /** The page's sheet, which {@link siteResponse} must be given too. */
  readonly sheet?: SiteSheet;
}

/** The sheets a page here may have. */
const SHEETS = { whole: SITE_STYLE, withoutType: SITE_STYLE_WITHOUT_TYPE } as const;
export type SiteSheet = keyof typeof SHEETS;

/** A whole page: the header, `main` with `body` in it, and the footer. */
export function sitePage({ title, body, footer, welcome, sheet = 'whole' }: SitePage): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>${escapeHtml(title)}</title>
<link rel="icon" type="image/png" href="data:image/png;base64,${SITE_ASSETS.favicon}">
<style>${SHEETS[sheet]}</style>
</head>
<body${welcome === true ? ' class="welcome"' : ''}>
<a class="skip" href="#${PAGE_MAIN_ID}">Skip to the page</a>
<header class="shell">
<div class="shell-inner bar">
<a class="home" href="${WELCOME_PATH}">${WORDMARK}</a>
<nav aria-label="Site">${list(HEADER_LINKS)}</nav>
</div>
</header>
<main id="${PAGE_MAIN_ID}">
${body}
</main>
<footer class="foot">
<div class="foot-inner">
<nav aria-label="Documents and help">${list(footer)}</nav>
<p>On Your Left is free, open-source software. This page sets no cookies and loads nothing from anywhere else.</p>
</div>
</footer>
</body>
</html>
`;
}

/**
 * A page every instance has (`/legal`, `/terms`): in this frame where the
 * instance has a site, so a `footer` of its links, and `htmlPage`'s where not.
 */
export function framedPage(title: string, body: string, footer?: readonly SiteLink[]): string {
  return footer === undefined ? htmlPage(title, body) : sitePage({ title, body, footer });
}

/** A sheet's SHA-256, base64, as a `style-src` source names it. */
const hashOf = async (style: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(style));
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
};
const SHEET_HASHES: Readonly<Record<SiteSheet, Promise<string>>> = {
  whole: hashOf(SHEETS.whole),
  withoutType: hashOf(SHEETS.withoutType),
};

/**
 * The headers of every page here: `html.ts` §`PAGE_HEADERS`' and
 * `admin/headers.ts` §`ADMIN_HEADERS`', the stricter of the two for each. No
 * inline style but the page's own `sheet`, no form at all, never framed, never
 * sniffed or cached, no referrer, and apart from other origins' windows.
 */
export async function siteHeaders(
  sheet: SiteSheet = 'whole',
): Promise<Readonly<Record<string, string>>> {
  return {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': `default-src 'none'; style-src 'sha256-${await SHEET_HASHES[sheet]}'; font-src data:; img-src data:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`,
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-store',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
  };
}

/** A page as a response, with {@link siteHeaders} for the `sheet` it was drawn with. */
export async function siteResponse(
  html: string,
  status = 200,
  sheet: SiteSheet = 'whole',
): Promise<Response> {
  return new Response(html, { status, headers: await siteHeaders(sheet) });
}
