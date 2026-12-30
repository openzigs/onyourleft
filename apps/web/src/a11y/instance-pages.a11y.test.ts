// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **The accessibility gate for the instance's public pages** (#4006): every
 * page `apps/instance` serves through `html.ts` to anybody with a browser —
 * `/legal`, `/terms`, the notice form and the pages a mail's link opens — and,
 * since #5114, every page of the project's hosted instance drawn in
 * `site/page.ts`'s frame: the welcome page, the page for an address that is
 * not there, the project's documents, and `/legal` and `/terms` there — drawn by the instance's
 * OWN renderers, parsed into jsdom and held to {@link auditAccessibility}'s
 * rules, the rules every route of the app is held to; and the colours
 * `html.ts` adds to the admin pages' sheet held to `design/contrast.ts`'s
 * thresholds. It also holds what that site carries of the app's own to the app:
 * the landscape (`design/illustration/`) and the landscape's colours. It is a `.a11y.test.` file, so `pnpm run test:a11y` runs it.
 *
 * `apps/instance` is imported by a computed path, for
 * `admin-pages.a11y.test.ts`'s reason; the shapes it is used through are
 * written down here.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { beforeAll, describe, expect, it } from 'vitest';

import { AA_LARGE_TEXT_OR_NON_TEXT, AA_TEXT, contrastRatio } from '../design/contrast';
import { Hills, RoadRibbon, Sky } from '../design/illustration';
import { COLOUR_TOKENS, DARK_COLOUR_TOKENS } from '../design/tokens';
import { auditAccessibility, formatViolations, tabbableElements } from './audit';

interface ContrastPair {
  readonly where: string;
  readonly foreground: string;
  readonly background: string;
  readonly minimum: 4.5 | 3;
}

/** `apps/instance` §`html.ts`, as far as it is used here. */
interface Html {
  readonly STYLE: string;
  readonly PAGE_RULES: string;
  readonly PAGE_CONTRAST_PAIRS: readonly ContrastPair[];
  readonly PAGE_MAIN_ID: string;
}

interface BuiltDocument {
  readonly source: string;
  readonly title: string;
  readonly body: string;
}

/** `documents/documents.ts` and `documents/built.ts`, as far as they are used here. */
interface Documents {
  readonly PROJECT_DOCUMENTS: readonly { path: string; source: string; name: string }[];
  documentPage(
    document: BuiltDocument,
    consumerHealthDataPage: boolean,
    footer: readonly SiteLink[],
  ): string;
}
/** `site/`, as far as it is used here. */
interface SiteLink {
  readonly href: string;
  readonly text: string;
}
interface SiteSettings {
  readonly projectDocuments: boolean;
  readonly consumerHealthDataPage: boolean;
  readonly terms: object | null;
  readonly legal: { readonly privacyPolicyUrl: string | null };
  readonly sourceUrl: string;
}
interface Site {
  readonly SITE_STYLE: string;
  readonly SITE_STYLE_WITHOUT_TYPE: string;
  readonly SITE_CONTRAST_PAIRS: readonly ContrastPair[];
  readonly SITE_COLOURS: Readonly<Record<'light' | 'dark', Readonly<Record<string, string>>>>;
  readonly SITE_SCENE: string;
  siteLinks(settings: SiteSettings): readonly SiteLink[];
  welcomePage(settings: SiteSettings): string;
  notFoundPage(settings: SiteSettings): string;
}
interface Built {
  readonly BUILT_DOCUMENTS: {
    readonly documents: Readonly<Record<string, BuiltDocument>>;
    readonly hostedTerms: string;
  };
}

interface LegalSettings {
  readonly contactEmail: string | null;
  readonly contactLanguages: readonly string[];
  readonly accountablePerson: string | null;
  readonly legalRepresentative: string | null;
  readonly privacyPolicyUrl: string | null;
  readonly publicRooms: boolean;
}

/** `legal.ts`, `terms.ts`, `moderation/notices.ts` and `auth/mail-link-page.ts`, as used here. */
interface Legal {
  readonly NO_LEGAL_SETTINGS: LegalSettings;
  legalPage(context: {
    legal: LegalSettings;
    instanceName: string | null;
    sourceUrl: string;
    noticePath: string;
    termsPath?: string | null;
    projectDocuments?: readonly { path: string; name: string }[];
    footer?: readonly SiteLink[];
  }): string;
}
interface Terms {
  readTermsSettings(
    raw: { termsText?: string; termsVersion?: string },
    problems: string[],
  ): { text: string; version: string } | null;
  termsPage(
    terms: { text: string; version: string } | null,
    instanceName: string | null,
    footer?: readonly SiteLink[],
  ): string;
}
interface Notices {
  noticePage(
    page:
      | { kind: 'form'; problems?: readonly { field: string; text: string }[] }
      | { kind: 'received'; reference: number; receivedAt: number; emailGiven: boolean }
      | { kind: 'too-many' },
    instanceName: string | null,
  ): string;
}
interface MailLink {
  mailLinkPage(path: string): string;
}

const SRC = join(dirname(fileURLToPath(import.meta.url)), '../../../instance/src');

let html: Html;
let documents: Documents;
let built: Built;
let legal: Legal;
let terms: Terms;
let notices: Notices;
let mailLink: MailLink;
let site: Site;

beforeAll(async () => {
  [html, documents, built, legal, terms, notices, mailLink] = (await Promise.all([
    import(/* @vite-ignore */ join(SRC, 'html.ts')),
    import(/* @vite-ignore */ join(SRC, 'documents/documents.ts')),
    import(/* @vite-ignore */ join(SRC, 'documents/built.ts')),
    import(/* @vite-ignore */ join(SRC, 'legal.ts')),
    import(/* @vite-ignore */ join(SRC, 'terms.ts')),
    import(/* @vite-ignore */ join(SRC, 'moderation/notices.ts')),
    import(/* @vite-ignore */ join(SRC, 'auth/mail-link-page.ts')),
  ])) as [Html, Documents, Built, Legal, Terms, Notices, MailLink];
  site = Object.assign(
    {},
    ...(await Promise.all(
      ['style', 'built', 'links', 'welcome'].map(
        (module) => import(/* @vite-ignore */ join(SRC, `site/${module}.ts`)) as Promise<object>,
      ),
    )),
  ) as Site;
});

/** A name that would break the markup if it were not escaped. */
const AWKWARD_NAME = 'Ride <Club> & "friends"';
const SOURCE = 'https://code.example.org/source';

/** The hosted instance as it is, and with everything it can link to. */
const HOSTED: SiteSettings = {
  projectDocuments: true,
  consumerHealthDataPage: false,
  terms: null,
  legal: { privacyPolicyUrl: null },
  sourceUrl: SOURCE,
};
const HOSTED_ALL: SiteSettings = { ...HOSTED, consumerHealthDataPage: true, terms: {} };

const hostedTerms = (): { text: string; version: string } | null => {
  const problems: string[] = [];
  const hosted = terms.readTermsSettings(
    { termsText: built.BUILT_DOCUMENTS.hostedTerms, termsVersion: '2026-12-09' },
    problems,
  );
  expect(problems).toEqual([]);
  return hosted;
};

/** Every page in the hosted instance's frame (#5114), by a name. */
const SITE_PAGES: readonly (readonly [string, () => string])[] = [
  ['the welcome page', () => site.welcomePage(HOSTED)],
  ['the welcome page, with every document published', () => site.welcomePage(HOSTED_ALL)],
  ['an address that is not there', () => site.notFoundPage(HOSTED_ALL)],
  ...['/privacy', '/consumer-health-data', '/delete-account'].map(
    (path) =>
      [
        `the project’s document ${path}`,
        () => {
          const document = built.BUILT_DOCUMENTS.documents[path];
          if (document === undefined) throw new Error(`${path} is not built`);
          return documents.documentPage(document, true, site.siteLinks(HOSTED_ALL));
        },
      ] as const,
  ),
  [
    '/legal on the hosted instance',
    () =>
      legal.legalPage({
        legal: legal.NO_LEGAL_SETTINGS,
        instanceName: AWKWARD_NAME,
        sourceUrl: SOURCE,
        noticePath: '/report',
        termsPath: '/terms',
        projectDocuments: documents.PROJECT_DOCUMENTS,
        footer: site.siteLinks(HOSTED_ALL),
      }),
  ],
  [
    '/terms on the hosted instance',
    () => terms.termsPage(hostedTerms(), null, site.siteLinks(HOSTED_ALL)),
  ],
];

/** Every other public page, in each state it is drawn in, by a name. */
const PAGES: readonly (readonly [string, () => string])[] = [
  [
    '/legal, nothing set',
    () =>
      legal.legalPage({
        legal: legal.NO_LEGAL_SETTINGS,
        instanceName: null,
        sourceUrl: SOURCE,
        noticePath: '/report',
      }),
  ],
  [
    '/legal, the project’s documents and terms',
    () =>
      legal.legalPage({
        legal: legal.NO_LEGAL_SETTINGS,
        instanceName: AWKWARD_NAME,
        sourceUrl: SOURCE,
        noticePath: '/report',
        termsPath: '/terms',
        projectDocuments: documents.PROJECT_DOCUMENTS,
      }),
  ],
  ['/terms, none published', () => terms.termsPage(null, AWKWARD_NAME)],
  ['/terms, the hosted terms', () => terms.termsPage(hostedTerms(), null)],
  ['the notice form', () => notices.noticePage({ kind: 'form' }, AWKWARD_NAME)],
  [
    'the notice form, with problems',
    () =>
      notices.noticePage(
        {
          kind: 'form',
          problems: [
            { field: 'kind', text: 'Choose what you are reporting.' },
            { field: 'items', text: 'Paste at least one identifier.' },
          ],
        },
        null,
      ),
  ],
  [
    'the notice received',
    () =>
      notices.noticePage(
        { kind: 'received', reference: 42, receivedAt: 1_790_000_000, emailGiven: true },
        null,
      ),
  ],
  ['the notice refused, too many', () => notices.noticePage({ kind: 'too-many' }, null)],
  ['/app/recover', () => mailLink.mailLinkPage('/app/recover')],
  ['/app/confirm', () => mailLink.mailLinkPage('/app/confirm')],
];

const parse = (markup: string): Document => new DOMParser().parseFromString(markup, 'text/html');

describe.each(PAGES)('the public page: %s (#4006)', (_name, render) => {
  it('has no accessibility violation', () => {
    const violations = auditAccessibility(parse(render()));
    expect(violations, formatViolations(violations)).toEqual([]);
  });

  it('wears the instance’s look: one h1, a main the skip link reaches, the mark, the sheet inline, and nothing fetched', () => {
    const markup = render();
    const doc = parse(markup);
    expect(doc.documentElement.lang).toBe('en');
    expect(doc.querySelectorAll('h1')).toHaveLength(1);
    expect(doc.querySelectorAll(`main#${html.PAGE_MAIN_ID}`)).toHaveLength(1);
    expect(doc.querySelector('a.skip')?.getAttribute('href')).toBe(`#${html.PAGE_MAIN_ID}`);
    expect(doc.querySelector('header .wordmark')?.textContent).toBe('On Your Left');
    expect(doc.querySelectorAll('style')).toHaveLength(1);
    expect(doc.querySelector('style')?.textContent).toBe(html.STYLE);
    expect(markup).not.toMatch(/<link|<img|<iframe|\ssrc=|@import|@font-face|url\(/i);
  });
});

describe.each(SITE_PAGES)('the hosted instance’s public page: %s (#5114)', (name, render) => {
  it('has no accessibility violation', () => {
    const violations = auditAccessibility(parse(render()));
    expect(violations, formatViolations(violations)).toEqual([]);
  });

  it('is in the site’s frame, and fetches nothing', () => {
    const markup = render();
    const doc = parse(markup);
    expect(doc.documentElement.lang).toBe('en');
    expect(doc.querySelectorAll('h1')).toHaveLength(1);
    expect(doc.querySelectorAll(`main#${html.PAGE_MAIN_ID}`)).toHaveLength(1);
    // The keyboard meets the skip link first, then the way home.
    const [skip, home] = tabbableElements(doc);
    expect(skip?.getAttribute('href')).toBe(`#${html.PAGE_MAIN_ID}`);
    expect(home?.getAttribute('href')).toBe('/');
    expect(home?.textContent).toBe('On Your Left');
    expect(doc.querySelectorAll('footer nav a').length).toBeGreaterThan(4);
    expect(doc.querySelectorAll('style')).toHaveLength(1);
    expect(doc.querySelector('style')?.textContent).toBe(
      name === 'an address that is not there' ? site.SITE_STYLE_WITHOUT_TYPE : site.SITE_STYLE,
    );
    // The policy admits the one sheet by its hash, so an inline style is not drawn.
    expect(doc.querySelectorAll('[style], script, iframe, form, input, button')).toHaveLength(0);
    for (const [, address = ''] of markup.matchAll(/(?:\ssrc=["']?|url\(["']?)([^"')\s>]+)/gi)) {
      expect(address.slice(0, 5)).toBe('data:');
    }
    for (const link of doc.querySelectorAll('link')) {
      expect(link.getAttribute('href')?.slice(0, 5)).toBe('data:');
    }
    expect(markup).not.toMatch(/@import|srcset/i);
  });
});

describe('what the hosted instance’s site carries of the app’s own (#5114)', () => {
  it('draws the illustration kit’s landscape: record it with OYL_RECORD_SITE_SCENE=1', () => {
    const scene = [
      createElement(Sky, { sun: false, clouds: false }),
      createElement(Hills, { seed: 5 }),
      createElement(RoadRibbon),
    ]
      .map((part) => renderToStaticMarkup(part))
      .join('');
    const file = join(SRC, 'site/scene.json');
    const text = `${JSON.stringify({ scene }, null, 2)}\n`;
    if (process.env['OYL_RECORD_SITE_SCENE'] === '1') writeFileSync(file, text);
    expect(readFileSync(file, 'utf8')).toBe(text);
    expect(site.SITE_SCENE).toBe(scene);
  });

  it('in the app’s own colours', () => {
    for (const [scheme, tokens] of [
      ['light', COLOUR_TOKENS],
      ['dark', DARK_COLOUR_TOKENS],
    ] as const) {
      const mirrored = site.SITE_COLOURS[scheme];
      expect(Object.keys(mirrored)).toHaveLength(4);
      for (const [name, value] of Object.entries(mirrored)) {
        expect(value, `${name}, ${scheme}`).toBe(tokens[name as keyof typeof tokens]);
      }
    }
  });

  it('names every class the landscape is painted by', () => {
    const classes = new Set([...site.SITE_SCENE.matchAll(/class="([^"]+)"/g)].map(([, c]) => c));
    expect(classes.size).toBeGreaterThan(3);
    for (const name of classes) expect(site.SITE_STYLE).toContain(`.${String(name)} {`);
  });
});

describe('the colours html.ts adds meet WCAG 2.2 AA in both schemes (#4006)', () => {
  it('every declared pair clears its threshold, the hosted site’s (#5114) among them', () => {
    expect(html.PAGE_CONTRAST_PAIRS.length).toBeGreaterThan(5);
    expect(site.SITE_CONTRAST_PAIRS.length).toBeGreaterThan(5);
    for (const pair of [...html.PAGE_CONTRAST_PAIRS, ...site.SITE_CONTRAST_PAIRS]) {
      const minimum = pair.minimum === 4.5 ? AA_TEXT : AA_LARGE_TEXT_OR_NON_TEXT;
      const ratio = contrastRatio(pair.foreground, pair.background);
      expect(
        Number(ratio.toFixed(2)),
        `${pair.where}: ${pair.foreground} on ${pair.background} is ${ratio.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(minimum);
    }
  });

  it('names no colour of its own: every one is a token', () => {
    expect(html.PAGE_RULES).toContain('var(--oyl-color-');
    expect(html.PAGE_RULES).not.toMatch(/#[0-9a-f]{3,8}\b|rgb|hsl/i);
  });
});
