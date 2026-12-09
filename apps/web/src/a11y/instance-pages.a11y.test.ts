// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * **The accessibility gate for the instance's public pages** (#4006): every
 * page `apps/instance` serves through `html.ts` to anybody with a browser —
 * the project's documents on its hosted instance, `/legal`, `/terms`, the
 * notice form and the pages a mail's link opens — drawn by the instance's
 * OWN renderers, parsed into jsdom and held to {@link auditAccessibility}'s
 * rules, the rules every route of the app is held to; and the colours
 * `html.ts` adds to the admin pages' sheet held to `design/contrast.ts`'s
 * thresholds. It is a `.a11y.test.` file, so `pnpm run test:a11y` runs it.
 *
 * `apps/instance` is imported by a computed path, for
 * `admin-pages.a11y.test.ts`'s reason; the shapes it is used through are
 * written down here.
 */

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { beforeAll, describe, expect, it } from 'vitest';

import { AA_LARGE_TEXT_OR_NON_TEXT, AA_TEXT, contrastRatio } from '../design/contrast';
import { auditAccessibility, formatViolations } from './audit';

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
  documentPage(document: BuiltDocument): string;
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
  }): string;
}
interface Terms {
  readTermsSettings(
    raw: { termsText?: string; termsVersion?: string },
    problems: string[],
  ): { text: string; version: string } | null;
  termsPage(terms: { text: string; version: string } | null, instanceName: string | null): string;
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
});

/** A name that would break the markup if it were not escaped. */
const AWKWARD_NAME = 'Ride <Club> & "friends"';
const SOURCE = 'https://code.example.org/source';

/** Every public page, in each state it is drawn in, by a name. */
const PAGES: readonly (readonly [string, () => string])[] = [
  ...['/privacy', '/consumer-health-data', '/delete-account'].map(
    (path) =>
      [
        `the project’s document ${path}`,
        () => {
          const document = built.BUILT_DOCUMENTS.documents[path];
          if (document === undefined) throw new Error(`${path} is not built`);
          return documents.documentPage(document);
        },
      ] as const,
  ),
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
  [
    '/terms, the hosted terms',
    () => {
      const problems: string[] = [];
      const hosted = terms.readTermsSettings(
        { termsText: built.BUILT_DOCUMENTS.hostedTerms, termsVersion: '2026-12-09' },
        problems,
      );
      expect(problems).toEqual([]);
      return terms.termsPage(hosted, null);
    },
  ],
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

describe('the colours html.ts adds meet WCAG 2.2 AA in both schemes (#4006)', () => {
  it('every declared pair clears its threshold', () => {
    expect(html.PAGE_CONTRAST_PAIRS.length).toBeGreaterThan(5);
    for (const pair of html.PAGE_CONTRAST_PAIRS) {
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
