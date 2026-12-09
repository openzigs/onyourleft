// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The instance's own pages** (#907): a page a person reads in a browser,
 * with or without an account and with or without the app.
 *
 * Every other answer the instance gives is JSON for the app. A notice of
 * illegal content must be possible for *"any individual or entity"* (DSA
 * Art. 16(1)), who may never have installed the app, so the notice page is
 * HTML: a plain form that works with no script at all, which is also what
 * makes it work with a keyboard and a screen reader (ICU D2.4).
 *
 * ⚠️ **Everything put into a page goes through {@link escapeHtml}**, the
 * instance's name included: a page echoes back what a notifier typed when it
 * has to ask them to correct it, and an operator's name is configuration, not
 * markup. And every page is sent with {@link PAGE_HEADERS}: a policy that
 * runs no script, loads nothing from anywhere, posts a form only to this
 * instance and may not be framed.
 *
 * Since #4006 every page here wears On Your Left's own look — the admin
 * pages' tokens and type, the mark in a header, dark and light — and still
 * loads nothing: no font, script, image or stylesheet from anywhere.
 */

import { ADMIN_STYLE, type AdminContrastPair } from './admin/style.ts';
import { ADMIN_COLOURS, type AdminColourName } from './admin/tokens.ts';

/** Text, made safe to put between tags or inside a double-quoted attribute. */
export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * The headers of every page: no script, no third party, a form posted only
 * here, never framed, and no referrer sent when a link is followed.
 */
export const PAGE_HEADERS: Readonly<Record<string, string>> = {
  'content-type': 'text/html; charset=utf-8',
  'content-security-policy':
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'referrer-policy': 'no-referrer',
};

/**
 * The On Your Left mark (#2771): the arrow and the name, drawn here rather
 * than served as the app's image, so a header needs no request of its own.
 * The arrow is decoration; the name is the text. The admin pages' header
 * draws the same one.
 */
export const WORDMARK =
  '<span class="wordmark"><svg class="mark" viewBox="0 0 28 16" aria-hidden="true" focusable="false"><path d="M0 6h17V0l11 8-11 8v-6H0z"/></svg>On Your Left</span>';

/**
 * What only these pages draw, beyond the admin pages' sheet (#4006): the
 * notice form's fields and its summary of problems, and a document's
 * quotations, rules, tables and the line naming its source. Every colour is
 * a token, and every pair drawn here is in {@link PAGE_CONTRAST_PAIRS}.
 */
export const PAGE_RULES = `
.shell-inner { max-width: 52rem; padding-bottom: var(--oyl-space-sm); }
main { max-width: 52rem; }
input[type=email], textarea { font: inherit; width: 100%; min-height: var(--admin-target); padding: var(--oyl-space-sm); color: var(--oyl-color-ink); background: var(--oyl-color-canvas); border: 2px solid var(--oyl-color-border); border-radius: var(--oyl-radius); }
input[type=text] { max-width: 100%; }
textarea { min-height: 6rem; }
.choice { display: flex; flex-wrap: wrap; align-items: center; gap: var(--oyl-space-sm); min-height: var(--admin-target); margin-top: var(--oyl-space-xs); }
.choice label { display: inline; flex: 1 1 0; min-width: 0; font-weight: 400; margin: 0; }
.choice .problem { flex-basis: 100%; }
.summary { border: 3px solid var(--oyl-color-danger-action); border-radius: var(--oyl-radius); padding: var(--oyl-space-sm) var(--oyl-space-md); margin: var(--oyl-space-md) 0; }
blockquote { margin: var(--oyl-space-md) 0; padding: var(--oyl-space-xs) var(--oyl-space-md); border-left: 4px solid var(--oyl-color-accent-text); border-radius: 0 var(--oyl-radius) var(--oyl-radius) 0; background: var(--oyl-color-surface); }
hr { border: 0; border-top: 1px solid var(--oyl-color-border); margin: var(--oyl-space-xl) 0; }
.doc h2 { margin-top: var(--oyl-space-xl); }
.doc h3 { margin-top: var(--oyl-space-lg); }
.doc li > ul, .doc li > ol { margin: var(--oyl-space-xs) 0; }
.doc table { min-width: 34rem; }
.doc .scroll { border: 1px solid var(--oyl-color-border); }
.source { color: var(--oyl-color-ink-muted); border-top: 1px solid var(--oyl-color-border); padding-top: var(--oyl-space-sm); margin-top: var(--oyl-space-xl); }
`;

/**
 * The page's look (#4006): On Your Left's own, as the admin pages draw it
 * (`admin/style.ts`: the app's colour tokens, type scale and spacing, dark
 * unless the browser prefers light), then {@link PAGE_RULES}. Nothing is
 * fetched: the type is the system's and the mark is drawn inline. Inline on
 * these pages, which {@link PAGE_HEADERS} allows; the admin pages serve
 * their sheet as `/admin/admin.css`, because their policy allows no inline
 * style.
 */
export const STYLE = `${ADMIN_STYLE}${PAGE_RULES}`;

/** What {@link PAGE_RULES} draws on what, by token. */
const PAGE_DRAWN: readonly (readonly [string, AdminColourName, AdminColourName, 4.5 | 3])[] = [
  ['a field on a page', 'ink', 'canvas', 4.5],
  ['a field’s border on a page', 'border', 'canvas', 3],
  ['the summary of problems’ border', 'dangerAction', 'canvas', 3],
  ['a quotation', 'ink', 'surface', 4.5],
  ['a link in a quotation', 'link', 'surface', 4.5],
  ['code in a quotation', 'ink', 'surfaceRaised', 4.5],
  ['a quotation’s edge', 'accentText', 'surface', 3],
  ['a rule, and a table’s frame', 'border', 'canvas', 3],
  ['the line naming the source', 'inkMuted', 'canvas', 4.5],
];

/** Every pair {@link PAGE_RULES} draws, in both schemes. Six-digit hex, lower case. */
export const PAGE_CONTRAST_PAIRS: readonly AdminContrastPair[] = (
  ['dark', 'light'] as const
).flatMap((scheme) =>
  PAGE_DRAWN.map(([where, foreground, background, minimum]) => ({
    where: `${where}, ${scheme}`,
    foreground: ADMIN_COLOURS[scheme][foreground],
    background: ADMIN_COLOURS[scheme][background],
    minimum,
  })),
);

/**
 * The id of a page's `main`, which its skip link goes to. ⚠️ It holds an
 * underscore on purpose (#4047): the mail-link pages (`auth/mail-link-page.ts`)
 * show the address's fragment as the rider's code when it looks like one
 * (`[a-z0-9-]`, 4 to 64), and `#main` did, so a rider who used the skip link
 * was shown `main` as their code.
 */
export const PAGE_MAIN_ID = 'page_main';

/**
 * A whole page: `title` is text and is escaped here; `body` is markup the
 * caller escaped. The header carries the mark, and a skip link leads past it.
 */
export function htmlPage(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<a class="skip" href="#${PAGE_MAIN_ID}">Skip to the page</a>
<header class="shell">
<div class="shell-inner">
<p class="brand">${WORDMARK}</p>
</div>
</header>
<main id="${PAGE_MAIN_ID}">
${body}
</main>
</body>
</html>
`;
}

/** A page as a response, with {@link PAGE_HEADERS}. */
export function pageResponse(html: string, status = 200): Response {
  return new Response(html, { status, headers: PAGE_HEADERS });
}
