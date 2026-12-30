// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The look of the hosted instance's public pages** (#5114): the welcome
 * page, the project's documents, the terms, the legal page and the page for
 * an address that is not there. It is `html.ts`'s sheet — the app's colours,
 * type scale and spacing, dark unless the browser prefers light — and what
 * only a public site draws: Barlow itself, a header and footer with links, a
 * logo on the menus' landscape, and links drawn as buttons.
 *
 * - Every length is in `rem`, so a rider who doubles their text doubles the
 *   layout with it, and the columns fall into one before a line is cut.
 * - Every link that stands alone is at least 48 px high. One inside a
 *   sentence is the sentence's, as WCAG 2.2 SC 2.5.8 allows.
 * - The logo is 512 px wide, so the hero is two columns from a tablet up: in
 *   one, it was drawn at 600 px and more, which is soft on a sharp screen.
 * - Nothing moves, so there is no motion to reduce.
 * - Every colour is a token, and every pair drawn is in
 *   {@link SITE_CONTRAST_PAIRS}, held by
 *   `apps/web/src/a11y/instance-pages.a11y.test.ts`.
 */

import type { AdminContrastPair } from '../admin/style.ts';
import { ADMIN_COLOURS, type AdminColourName, type AdminScheme } from '../admin/tokens.ts';
import { STYLE } from '../html.ts';
import { SITE_ASSETS } from './built.ts';

/**
 * The illustration's colours (`apps/web` §`tokens.ts`), mirrored as
 * `admin/tokens.ts` is. No word and no control is drawn over them, so no
 * contrast pair is owed.
 */
export const SITE_COLOURS = {
  light: {
    illoSky: '#c6d9f2',
    illoHillFar: '#adcca7',
    illoHillNear: '#8fb686',
    illoRoad: '#91969c',
  },
  dark: {
    illoSky: '#102239',
    illoHillFar: '#263a22',
    illoHillNear: '#304f2a',
    illoRoad: '#53595e',
  },
} as const;

const illo = (scheme: AdminScheme): string =>
  `--illo-sky: ${SITE_COLOURS[scheme].illoSky}; --illo-hill-far: ${SITE_COLOURS[scheme].illoHillFar}; --illo-hill-near: ${SITE_COLOURS[scheme].illoHillNear}; --illo-road: ${SITE_COLOURS[scheme].illoRoad};`;

const face = (weight: number, file: string): string =>
  `@font-face { font-family: 'Barlow'; font-style: normal; font-weight: ${String(weight)}; src: url(data:font/woff2;base64,${file}) format('woff2'); }`;

const FACES = `
${face(700, SITE_ASSETS.barlow700)}
${face(800, SITE_ASSETS.barlow800)}`;

const SITE_RULES = `
:root { --site-width: 68rem; ${illo('dark')} }
@media (prefers-color-scheme: light) { :root { ${illo('light')} } }

body { display: flex; flex-direction: column; min-height: 100vh; }
main { flex: 1 0 auto; width: 100%; overflow-wrap: break-word; }
.shell-inner, .foot-inner { max-width: var(--site-width); }
.shell-inner { padding-bottom: var(--oyl-space-sm); }
.home { display: inline-flex; align-items: center; min-height: var(--admin-target); color: var(--oyl-color-ink); text-decoration: none; }
.home:hover { color: var(--oyl-color-ink); text-decoration: underline; text-decoration-thickness: 3px; text-decoration-color: var(--oyl-color-accent-text); text-underline-offset: 0.4em; }
.home .wordmark { white-space: normal; }
.links { list-style: none; display: flex; flex-wrap: wrap; gap: 0 var(--oyl-space-lg); margin: 0; padding: 0; }
.links li { margin: 0; }
.links a { display: inline-flex; align-items: center; min-width: var(--admin-target); min-height: var(--admin-target); }
.shell .links { gap: 0 var(--oyl-space-md); }
.shell .links a { color: var(--oyl-color-ink); font-weight: 600; text-decoration: none; }
.shell .links a:hover { color: var(--oyl-color-link-hover); text-decoration: underline; text-decoration-thickness: 2px; }
.foot { background: var(--oyl-color-surface); border-top: 1px solid var(--oyl-color-border); }
.foot-inner { margin: 0 auto; padding: var(--oyl-space-lg) var(--oyl-space-md); }
.foot p { color: var(--oyl-color-ink-muted); font-size: var(--oyl-font-size-sm); max-width: 68ch; margin: var(--oyl-space-sm) 0 0; }

.action { display: inline-flex; align-items: center; justify-content: center; min-height: var(--admin-target); padding: var(--oyl-space-sm) var(--oyl-space-lg); font-weight: 700; text-align: center; text-decoration: none; color: var(--oyl-color-accent-ink); background: var(--oyl-color-accent); border: 2px solid var(--oyl-color-accent-text); border-radius: var(--oyl-radius); }
.action:hover { color: var(--oyl-color-accent-ink); background: var(--oyl-color-accent-hover); border-color: var(--oyl-color-accent-hover); }
.action.quiet { color: var(--oyl-color-ink); background: var(--oyl-color-canvas); border-color: var(--oyl-color-ink); }
.action.quiet:hover { color: var(--oyl-color-ink); background: var(--oyl-color-surface-raised); }
.actions { display: flex; flex-wrap: wrap; gap: var(--oyl-space-md); margin: var(--oyl-space-lg) 0 0; }

.welcome main { max-width: none; padding: 0; }
.band { max-width: var(--site-width); margin: 0 auto; padding: var(--oyl-space-xl) var(--oyl-space-md); }
.hero { display: grid; gap: var(--oyl-space-xl); align-items: center; }
.hero h1 { max-width: 14ch; font-size: 2.44140625rem; line-height: 1.05; }
.hero .lead { max-width: 34rem; font-size: var(--oyl-font-size-lg); line-height: 1.45; }
.scene { position: relative; overflow: hidden; aspect-ratio: 5 / 4; display: flex; align-items: center; justify-content: center; border: 1px solid var(--oyl-color-border); border-radius: var(--oyl-radius-card); }
.scene svg { position: absolute; inset: 0; width: 100%; height: 100%; }
.logo { position: relative; display: block; width: 80%; height: auto; }
.oyl-illo__sky { fill: var(--illo-sky); }
.oyl-illo__hill-far { fill: var(--illo-hill-far); }
.oyl-illo__hill-near { fill: var(--illo-hill-near); }
.oyl-illo__road { fill: var(--illo-road); }
.oyl-illo__light { fill: var(--oyl-color-canvas); }
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); gap: var(--oyl-space-md); margin: var(--oyl-space-lg) 0 0; }
.cards .panel { margin: 0; }
.panel h3 { margin-top: 0; }
.alone { display: inline-flex; align-items: center; min-height: var(--admin-target); }
.strip { background: var(--oyl-color-surface); border-top: 1px solid var(--oyl-color-border); border-bottom: 1px solid var(--oyl-color-border); }
.strip .panel { background: var(--oyl-color-canvas); }
.help { padding-top: 0; }
.short { max-width: 40rem; padding-top: var(--oyl-space-xl); }

@media (min-width: 40rem) {
  .foot-inner { padding-left: var(--oyl-space-lg); padding-right: var(--oyl-space-lg); }
  .band { padding: 4rem var(--oyl-space-lg); }
  .help { padding-top: 0; }
  .welcome h2 { font-size: 1.953125rem; }
}
@media (min-width: 40rem) and (max-width: 58.99rem) {
  .cards .panel:last-child:nth-child(odd) { grid-column: 1 / -1; }
}
@media (min-width: 45rem) {
  .hero { grid-template-columns: 1fr 1fr; }
}
@media (min-width: 60rem) {
  .hero { grid-template-columns: 1.1fr 1fr; gap: 4rem; }
  .hero h1 { font-size: 3.8147rem; }
}
`;

/**
 * The sheet of every page here but one, inline on each: `page.ts` names its
 * SHA-256 in the policy.
 */
export const SITE_STYLE = `${STYLE}${FACES}${SITE_RULES}`;

/**
 * The same sheet with no type in it, for the page for an address that is not
 * there: that page goes to every scanner that says it is a browser, and the
 * type was most of it. Its headings are in the system's face, which is wider:
 * the name in the header wraps, or doubled text would be wider than a phone.
 */
export const SITE_STYLE_WITHOUT_TYPE = `${STYLE}${SITE_RULES}`;

/** What {@link SITE_RULES} draws on what, by token. */
const SITE_DRAWN: readonly (readonly [string, AdminColourName, AdminColourName, 4.5 | 3])[] = [
  ['the header’s links and the name', 'ink', 'surface', 4.5],
  ['a header link under a pointer', 'linkHover', 'surface', 4.5],
  ['the line under the name', 'accentText', 'surface', 3],
  ['the footer’s words', 'inkMuted', 'surface', 4.5],
  ['a footer link', 'link', 'surface', 4.5],
  ['a button', 'accentInk', 'accent', 4.5],
  ['a button under a pointer', 'accentInk', 'accentHover', 4.5],
  ['a quiet button', 'ink', 'canvas', 4.5],
  ['a quiet button under a pointer', 'ink', 'surfaceRaised', 4.5],
  ['words on a card in a strip', 'ink', 'canvas', 4.5],
  ['a strip’s and the footer’s edge', 'border', 'canvas', 3],
];

/** Every pair {@link SITE_RULES} draws, in both schemes. Six-digit hex, lower case. */
export const SITE_CONTRAST_PAIRS: readonly AdminContrastPair[] = (
  ['dark', 'light'] as const
).flatMap((scheme) =>
  SITE_DRAWN.map(([where, foreground, background, minimum]) => ({
    where: `${where}, ${scheme}`,
    foreground: ADMIN_COLOURS[scheme][foreground],
    background: ADMIN_COLOURS[scheme][background],
    minimum,
  })),
);
