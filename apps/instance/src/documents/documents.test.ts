// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The project's documents on its hosted instance (#4006): what `built.json`
 * holds is what `docs/` says today, the renderer escapes and links as
 * `markdown.ts` says, and the pages are served — read back through the real
 * listener — only where the operator turned them on.
 */

import { readFileSync } from 'node:fs';

import {
  defaultTreeAdapter,
  type DefaultTreeAdapterTypes,
  parse,
  parseFragment,
  serializeOuter,
} from 'parse5';
import { afterEach, describe, expect, it } from 'vitest';

import { readConfig } from '../config.ts';
import { escapeHtml } from '../html.ts';
import { siteHeaders } from '../site/page.ts';
import { startTestInstance, TEST_COMMIT, type TestInstance } from '../instance-testing.ts';
import { BUILT_DOCUMENTS } from './built.ts';
import {
  buildDocuments,
  builtDocumentsText,
  CONSUMER_HEALTH_DATA_PATH,
  documentLink,
  documentPage,
  HOSTED_TERMS_SOURCE,
  linksToConsumerHealthData,
  PROJECT_DOCUMENTS,
  REPOSITORY_URL,
  unsafeAttribute,
} from './documents.ts';
import { renderMarkdown, slugOf } from './markdown.ts';

const ROOT = new URL('../../../../', import.meta.url);
const read = (source: string): string => readFileSync(new URL(source, ROOT), 'utf8');
const render = (markdown: string): string =>
  renderMarkdown(markdown, (target) => documentLink('docs/privacy-policy.md', target)).html;

/**
 * Each `<a>` under `root` as an HTML parser builds it (parse5, the parser
 * jsdom uses): its attributes' names, in order.
 */
function anchorsIn(root: DefaultTreeAdapterTypes.ParentNode): string[][] {
  const found: string[][] = [];
  for (const child of defaultTreeAdapter.getChildNodes(root)) {
    if (!defaultTreeAdapter.isElementNode(child)) continue;
    if (child.tagName === 'a') found.push(child.attrs.map((each) => each.name));
    found.push(...anchorsIn(child));
  }
  return found;
}

/** The page's `<article>`: the document, and the line naming its source. */
function articleOf(
  root: DefaultTreeAdapterTypes.ParentNode,
): DefaultTreeAdapterTypes.Element | null {
  for (const child of defaultTreeAdapter.getChildNodes(root)) {
    if (!defaultTreeAdapter.isElementNode(child)) continue;
    if (child.tagName === 'article') return child;
    const inner = articleOf(child);
    if (inner !== null) return inner;
  }
  return null;
}

/**
 * Markdown written to put markup into a link's `href` (#4047): an autolink or
 * a code span as a link's target, a code span inside an autolink, a quote in
 * a target, links inside a link's words, and a backslash in a relative target.
 */
const HOSTILE = [
  '[outer](<https://example.org/a"style="color:red>)',
  '[outer](<https://example.org/?/style=color:red>)',
  '[outer](<https://example.org/a" onmouseover="alert(1)>)',
  '[code](`https://example.org/b`)',
  '[code](`a" style="x`)',
  '<https://example.org/`c`>',
  '<https://example.org/`a" style="x`>',
  '[words <https://example.org/in-words>](https://example.org/target)',
  '[`code` words](https://example.org/target)',
  '[a](https://example.org/x"y) [b](#x"y) [c](mailto:a"b@example.org)',
  '[nested [inner](https://example.org/i)](https://example.org/o)',
  '[up](..\\..\\x.md) [down](hosted\\consumer-health-data.md)',
];

let instance: TestInstance | undefined;
afterEach(async () => {
  await instance?.listening.close();
  instance = undefined;
});

describe('built.json (#4006)', () => {
  it('gives every link in every page an href and nothing else, read by an HTML parser (#4047)', () => {
    let anchors = 0;
    for (const document of Object.values(buildDocuments(read).documents)) {
      for (const page of [documentPage(document, true, []), documentPage(document, false, [])]) {
        const article = articleOf(parse(page));
        expect(article, document.source).not.toBeNull();
        for (const names of anchorsIn(article ?? parse(''))) {
          expect(names, document.source).toEqual(['href']);
          anchors += 1;
        }
      }
    }
    // The policy alone links to dozens of places.
    expect(anchors).toBeGreaterThan(50);
  });

  it('is exactly what the tool writes from docs/ today: run documents:generate after changing a document', () => {
    expect(readFileSync(new URL('./built.json', import.meta.url), 'utf8')).toBe(
      builtDocumentsText(buildDocuments(read)),
    );
  });

  it('says in both erase statements, not only in the retention paragraph, that a fingerprint of the address outlives an erase (#3987)', () => {
    const flat = (s: string): string => s.replace(/\*\*/g, '').replace(/\s+/g, ' ');
    const policy = flat(read('docs/privacy-policy.md'));
    const erasing = policy.slice(policy.indexOf('Erasing your account from the app'));
    expect(erasing.slice(0, erasing.indexOf('Nothing on this device is deleted'))).toContain(
      'fingerprint of an email address',
    );
    const kept = flat(read('docs/delete-your-account.md'));
    expect(kept.slice(kept.indexOf('Kept:'))).toContain('a fingerprint of your email address');
  });

  it('holds every document the table names, titled by its own first heading, and the hosted terms', () => {
    for (const { path, source } of PROJECT_DOCUMENTS) {
      const built = BUILT_DOCUMENTS.documents[path];
      expect(built?.source).toBe(source);
      expect(built?.body.startsWith(`<h1 id="${slugOf(built.title)}">`)).toBe(true);
    }
    expect(Object.keys(BUILT_DOCUMENTS.documents)).toHaveLength(PROJECT_DOCUMENTS.length);
    expect(BUILT_DOCUMENTS.hostedTerms).toBe(read(HOSTED_TERMS_SOURCE));
  });

  it('leaves no Markdown unread in any document: no **, no ](, no <https:, no table row, no quotation mark', () => {
    // Read on the markup itself: the renderer writes no `*`, `](`, `|` or `&gt;`
    // of its own at the start of a line, so any there is Markdown it left.
    // Rendered afresh, so a renderer change is caught here and not only as drift.
    for (const { body, source } of Object.values(buildDocuments(read).documents)) {
      expect(body, source).not.toMatch(/\*|\]\(|&lt;https?:|^\||^&gt;/m);
    }
  });

  it('lands every link between the documents on an anchor the target page has', () => {
    const ids = (path: string): Set<string> =>
      new Set(
        [...(BUILT_DOCUMENTS.documents[path]?.body ?? '').matchAll(/ id="([^"]+)"/g)].map(
          (match) => match[1] ?? '',
        ),
      );
    let checked = 0;
    for (const [path, { body }] of Object.entries(BUILT_DOCUMENTS.documents)) {
      for (const [, target = '', anchor] of body.matchAll(/href="(\/[a-z-]*)?#([^"]+)"/g)) {
        expect(
          ids(target === '' ? path : target).has(anchor ?? ''),
          `${path} → ${target}#${anchor ?? ''}`,
        ).toBe(true);
        checked += 1;
      }
    }
    // The deletion page's link to the policy's section on deleting, at least.
    expect(checked).toBeGreaterThan(0);
  });
});

describe('the renderer (#4006)', () => {
  it('escapes every character of the source: markup in a document is text on the page', () => {
    const html = render('A <script>alert("x")</script> & <b>bold</b>\n\n# Title <img src=x>');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp;');
  });

  it('links https:, mailto: and anchors, and leaves only the words for any other scheme', () => {
    const html = render(
      '[a](https://example.org/x?y=1&z=2) [b](mailto:a@example.org) [c](#here) [d](javascript:alert%281%29) [e](data:text/html,x) <https://example.org/auto>',
    );
    expect(html).toContain(' d e ');
    expect(html).toContain('<a href="https://example.org/x?y=1&amp;z=2">a</a>');
    expect(html).toContain('<a href="mailto:a@example.org">b</a>');
    expect(html).toContain('<a href="#here">c</a>');
    expect(html).toContain('<a href="https://example.org/auto">https://example.org/auto</a>');
    expect(html).not.toMatch(/javascript:|data:/);
  });

  it('never puts a held autolink or code span back inside a link’s href: the words stay unlinked (#4047)', () => {
    // CommonMark's angle-bracket form of a link's target, holding a `"`: had
    // the held autolink gone back inside the outer href, its quote would end
    // the attribute and `style` would be an attribute of the outer link.
    const html = render(
      '[outer](<https://example.org/a"style="color:red>) and [code](`https://example.org/b`) and <https://example.org/`c`>',
    );
    for (const [anchor] of html.matchAll(/<a\b[^>]*>/g)) {
      expect(anchor).toMatch(/^<a href="[^"<>]*">$/);
    }
    expect(html).not.toMatch(/"style=/);
    expect(html).toContain('[outer](<a href="https://example.org/a&quot;style=&quot;color:red">');
    expect(html).toContain('[code](<code>https://example.org/b</code>)');
    expect(html).not.toMatch(/href="[^"]*<code>/);
  });

  it('writes every hostile link as an <a> with an href and nothing else, read by an HTML parser (#4047)', () => {
    for (const markdown of HOSTILE) {
      const html = render(markdown);
      expect(unsafeAttribute(html), markdown).toBeNull();
      const anchors = anchorsIn(parseFragment(html));
      // Every `<a` written is an element the parser sees: none is text.
      expect(anchors, markdown).toHaveLength(html.split('<a ').length - 1);
      for (const names of anchors) expect(names, markdown).toEqual(['href']);
    }
  });

  it('shows an address written out as the page here it now goes to', () => {
    expect(
      render(`The page at <${REPOSITORY_URL}/blob/main/docs/delete-your-account.md> says.`),
    ).toBe('<p>The page at <a href="/delete-account">/delete-account</a> says.</p>');
  });

  it('gives each heading GitHub’s anchor, unique on the page', () => {
    const html = render(
      '# On Your Left — privacy policy\n\n## The project’s instance\n\n## The project’s instance',
    );
    expect(html).toContain('<h1 id="on-your-left--privacy-policy">');
    expect(html).toContain('<h2 id="the-projects-instance">');
    expect(html).toContain('<h2 id="the-projects-instance-1">');
  });

  it('reads bold with emphasis and code inside it, and a link inside bold', () => {
    const html = render(
      '**only if you switch on *Race a ghost*** before, **`tiles` here** and **see [it](#x)**.',
    );
    expect(html).toBe(
      '<p><strong>only if you switch on <em>Race a ghost</em></strong> before, <strong><code>tiles</code> here</strong> and <strong>see <a href="#x">it</a></strong>.</p>',
    );
  });

  it('reads tight and loose lists, a list inside an item, and a numbered list that starts later', () => {
    expect(render('- one\n  carried on\n- two\n  - inner\n  - more')).toBe(
      '<ul>\n<li>one carried on</li>\n<li>two\n<ul>\n<li>inner</li>\n<li>more</li>\n</ul></li>\n</ul>',
    );
    expect(render('- one\n\n  second paragraph\n- two')).toBe(
      '<ul>\n<li><p>one</p>\n<p>second paragraph</p></li>\n<li>two</li>\n</ul>',
    );
    expect(render('3. three\n4. four')).toBe(
      '<ol start="3">\n<li>three</li>\n<li>four</li>\n</ol>',
    );
  });

  it('draws a table in a named region that scrolls, a quotation, a rule, and drops a comment line', () => {
    const html = render(
      '## What it keeps\n\n| What | Where |\n| --- | --- |\n| **Rides** | here |\n\n> Quoted\n>\n> again\n\n---\n\n<!-- terms -->\nAfter',
    );
    expect(html).toContain(
      '<div class="scroll" role="region" aria-labelledby="what-it-keeps" tabindex="0">',
    );
    expect(html).toContain('<th scope="col">What</th><th scope="col">Where</th>');
    expect(html).toContain('<tr><td><strong>Rides</strong></td><td>here</td></tr>');
    expect(html).toContain('<blockquote>\n<p>Quoted</p>\n<p>again</p>\n</blockquote>');
    expect(html).toContain('<hr>');
    expect(html).not.toContain('terms');
    expect(html.endsWith('<p>After</p>')).toBe(true);
  });
});

describe('a link in a document (#4006)', () => {
  it('goes to a document served here by its path, keeping the anchor', () => {
    expect(
      documentLink('docs/delete-your-account.md', 'privacy-policy.md#deleting-your-data'),
    ).toBe('/privacy#deleting-your-data');
    expect(documentLink('docs/hosted/consumer-health-data.md', '../privacy-policy.md')).toBe(
      '/privacy',
    );
    expect(documentLink('docs/privacy-policy.md', 'hosted/consumer-health-data.md')).toBe(
      '/consumer-health-data',
    );
    // The policy names the deletion page by its GitHub address: here, it is this page.
    expect(
      documentLink(
        'docs/privacy-policy.md',
        `${REPOSITORY_URL}/blob/main/docs/delete-your-account.md`,
      ),
    ).toBe('/delete-account');
    expect(
      documentLink(
        'docs/x.md',
        `${REPOSITORY_URL}/blob/main/docs/privacy-policy.md#the-short-version`,
      ),
    ).toBe('/privacy#the-short-version');
  });

  it('goes to any other file or folder on GitHub, and nowhere outside the repository', () => {
    expect(documentLink('docs/privacy-policy.md', 'leaderboard-integrity.md')).toBe(
      `${REPOSITORY_URL}/blob/main/docs/leaderboard-integrity.md`,
    );
    expect(documentLink('docs/hosted/terms-of-service.md', '../moderation/')).toBe(
      `${REPOSITORY_URL}/tree/main/docs/moderation`,
    );
    expect(documentLink('docs/privacy-policy.md', '../../../etc/passwd')).toBeNull();
    expect(documentLink('docs/privacy-policy.md', '/etc/passwd')).toBeNull();
    expect(documentLink('docs/privacy-policy.md', 'vbscript:x')).toBeNull();
  });

  it('gives no link for a relative target holding a backslash, which a browser reads as / (#4047)', () => {
    for (const target of [
      '..\\..\\..\\etc\\passwd',
      '..\\..\\x.md',
      'hosted\\consumer-health-data.md',
      'leaderboard-integrity.md\\',
      'x.md#a\\b',
    ]) {
      expect(documentLink('docs/privacy-policy.md', target), target).toBeNull();
    }
    // The same files, by `/`, are links as before.
    expect(documentLink('docs/privacy-policy.md', 'hosted/consumer-health-data.md')).toBe(
      '/consumer-health-data',
    );
    // On the page, the words are text and no link.
    expect(render('[up](..\\..\\x.md)')).toBe('<p>up</p>');
  });

  it('gives no link for a relative target a URL parser would strip of whitespace, so it cannot climb (#4226, #4271)', () => {
    // A URL parser drops every tab, LF and CR, and trims C0 controls and
    // spaces from both ends, so each of these is `..` or `../..` to a browser
    // while `resolvePath` would read a name. The end it trims is the end of
    // the address written (#4271): `resolvePath` drops a final `/` or `/.`,
    // so `..\u0001/` would be written `…/tree/main/docs/..\u0001`, which a
    // browser reads as `…/tree/main/`, one level above the folder checked.
    for (const target of [
      '..\u0001/',
      '..\u0001/.',
      '..\u001f/',
      '../..\u0008/.',
      'hosted/..\u000e/',
      '.. /',
      '.\t./x.md',
      '.\n./x.md',
      '.\r./x.md',
      '../.\t./x.md',
      '.. ',
      '../.. ',
      ' ..',
      '..\u0000',
      '\u001f../..',
      'x.md#a\tb',
    ]) {
      expect(documentLink('docs/privacy-policy.md', target), JSON.stringify(target)).toBeNull();
    }
    // A space inside a name is no climb: a browser keeps it, escaped.
    expect(documentLink('docs/privacy-policy.md', 'a b.md')).toBe(
      `${REPOSITORY_URL}/blob/main/docs/a b.md`,
    );
    // Nor is a folder whose name merely ends a level below (#4271).
    expect(documentLink('docs/hosted/terms-of-service.md', '../moderation/.')).toBe(
      `${REPOSITORY_URL}/blob/main/docs/moderation`,
    );
    // On the page, the renderer's link pattern admits U+0001, and the words stay text.
    expect(render('[up](..\u0001/)')).toBe('<p>up</p>');
    expect(render('[up](..\u0001/.)')).toBe('<p>up</p>');
  });

  it('gives no link for a target with no path, only a query (#4226)', () => {
    for (const target of ['?x', '?', '?a#b', '']) {
      expect(documentLink('docs/privacy-policy.md', target), JSON.stringify(target)).toBeNull();
    }
    // A query after a path is kept, as before.
    expect(documentLink('docs/privacy-policy.md', 'hosted/..?x')).toBe(
      `${REPOSITORY_URL}/blob/main/docs?x`,
    );
  });

  it('reads %2e as a dot in a segment, as a browser does, so an encoded .. cannot climb out of the repository (#4052)', () => {
    const climb = Array.from({ length: 6 }, () => '%2e%2e').join('/');
    expect(documentLink('docs/privacy-policy.md', `${climb}/x`)).toBeNull();
    for (const dots of ['%2e%2e', '.%2E', '%2e.', '%2E%2e']) {
      expect(documentLink('docs/privacy-policy.md', `${dots}/${dots}/x.md`), dots).toBeNull();
      // One level up is still inside the repository, and lands where `..` does.
      expect(documentLink('docs/hosted/consumer-health-data.md', `${dots}/privacy-policy.md`)).toBe(
        '/privacy',
      );
    }
    expect(documentLink('docs/privacy-policy.md', 'hosted/%2E/consumer-health-data.md')).toBe(
      '/consumer-health-data',
    );
    // Any other escape is part of the name, as before.
    expect(documentLink('docs/privacy-policy.md', '%2e%2ex.md')).toBe(
      `${REPOSITORY_URL}/blob/main/docs/%2e%2ex.md`,
    );
  });

  it('ends a relative target’s path at a ?, as a browser does, so `..?` cannot climb (#4083)', () => {
    // Read back by the standard URL parser, as a browser reads the href:
    // every link stays on a file or folder of the repository's main branch.
    const main = new URL(`${REPOSITORY_URL}/`).pathname;
    for (const target of [
      '..?',
      '../..?',
      '../../..?',
      '..?#x',
      '%2e%2e?',
      '../%2E.?a=1',
      'hosted/../..?',
      'hosted/..?',
      '..?/x.md',
    ]) {
      const url = documentLink('docs/privacy-policy.md', target);
      if (url === null) continue;
      const { pathname } = new URL(url);
      expect(pathname, target).toMatch(new RegExp(`^${main}(blob|tree)/main/[^/]`));
    }
    // A climb past the repository's root is no link at all.
    for (const target of ['..?', '../..?', '%2e%2e?', '..?#x']) {
      expect(documentLink('docs/privacy-policy.md', target), target).toBeNull();
    }
    // A query on a file is kept, after the path, as an anchor is.
    expect(documentLink('docs/privacy-policy.md', 'leaderboard-integrity.md?plain=1')).toBe(
      `${REPOSITORY_URL}/blob/main/docs/leaderboard-integrity.md?plain=1`,
    );
    expect(documentLink('docs/privacy-policy.md', 'hosted/..?x')).toBe(
      `${REPOSITORY_URL}/blob/main/docs?x`,
    );
    expect(documentLink('docs/delete-your-account.md', 'privacy-policy.md?a#b')).toBe(
      '/privacy?a#b',
    );
  });
});

describe('a page while the Consumer Health Data page is off (#4052, #4083)', () => {
  /** Every document as `docs/` has it, with the privacy policy's text in place of `policy`. */
  const withPolicy =
    (policy: string) =>
    (source: string): string =>
      source === 'docs/privacy-policy.md' ? policy : read(source);
  const draft = 'docs/hosted/consumer-health-data.md';

  it('leaves every link to that page, in any form, as its words', () => {
    const built = buildDocuments(
      withPolicy(
        [
          '# Fixture',
          '',
          `[anchor](hosted/consumer-health-data.md#what-it-keeps) [query](hosted/consumer-health-data.md?a=1) [plain](${REPOSITORY_URL}/blob/main/${draft}?plain=1) [capitals](https://GitHub.com/openzigs/onyourleft/blob/main/${draft}) [raw](https://raw.githubusercontent.com/openzigs/onyourleft/main/${draft}) [escaped](hosted/consumer%2Dhealth%2Ddata.md) [page](${REPOSITORY_URL}/blob/main/${draft}#x)`,
          '',
          '[kept](leaderboard-integrity.md) [here](#consumer-health-data)',
        ].join('\n'),
      ),
    );
    const policy = built.documents['/privacy'];
    if (policy === undefined) throw new Error('no /privacy');
    // On, each is a link, as before.
    expect(policy.body.match(/<a /g)).toHaveLength(9);
    // Off, through the page a rider is served: only their words.
    const off = articleOf(parse(documentPage(policy, false, [])));
    const html = off === null ? '' : serializeOuter(off);
    expect(html).toContain(
      '<p>anchor query plain capitals raw escaped page</p>\n<p><a href="https://github.com/openzigs/onyourleft/blob/main/docs/leaderboard-integrity.md">kept</a> <a href="#consumer-health-data">here</a></p>',
    );
  });

  it('is read for any spelling of that page or its source, and no other address', () => {
    for (const url of [
      CONSUMER_HEALTH_DATA_PATH,
      `${CONSUMER_HEALTH_DATA_PATH}?a#b`,
      `${CONSUMER_HEALTH_DATA_PATH}/`,
      `https://GITHUB.COM/openzigs/onyourleft/blame/main/${draft.toUpperCase()}?plain=1`,
      // A dot segment a browser drops.
      `${REPOSITORY_URL}/blob/main/${draft}/.`,
      'https://exa mple.org/consumer-health-data?x',
      '/x%/consumer-health-data',
      // Any site's path with that ending, as its doc comment says (#4226).
      'https://other.example/notes/consumer-health-data',
    ]) {
      expect(linksToConsumerHealthData(url), url).toBe(true);
    }
    for (const url of [
      '/privacy',
      '#consumer-health-data',
      '/consumer-health-data-x',
      '/consumer-health-data%',
      `${REPOSITORY_URL}/blob/main/docs/privacy-policy.md#consumer-health-data`,
      'mailto:consumer-health-data@example.org',
      // Neither resolves to the file, and the doc comment says they stay links (#4226).
      `${CONSUMER_HEALTH_DATA_PATH}//`,
      '/consumer%252Dhealth%252Ddata',
    ]) {
      expect(linksToConsumerHealthData(url), url).toBe(false);
    }
  });

  it('holds no link to that page or its source in any served page, in any form (#4083)', () => {
    // Read without the rule above, so a link it misses is still a red test,
    // and rendered afresh, so a change to the rule is caught here and not
    // only as drift.
    let pages = 0;
    for (const document of Object.values(buildDocuments(read).documents)) {
      if (document.source === draft) continue;
      const page = documentPage(document, false, []);
      for (const [, href = ''] of page.matchAll(/href="([^"#][^"]*)"/g)) {
        expect(decodeURIComponent(href).toLowerCase(), document.source).not.toContain(
          'consumer-health-data',
        );
      }
      pages += 1;
    }
    expect(pages).toBe(PROJECT_DOCUMENTS.length - 1);
  });
});

describe('an attribute that holds markup (#4047)', () => {
  it('is found wherever a tag has it, read as a parser reads a tag', () => {
    // What the renderer wrote before #4047: a held autolink back inside an href.
    expect(
      unsafeAttribute(
        '<p><a href="https://example.org/<a href="https://example.org/a">x</a>">words</a></p>',
      ),
    ).toBe('https://example.org/<a href=');
    expect(unsafeAttribute('<a href="/x<code>y</code>">w</a>')).toBe('/x<code>y</code>');
    expect(unsafeAttribute("<td title='a>b'>")).toBe('a>b');
    expect(unsafeAttribute('<h2 id="x" class=a<b>')).toBe('a<b');
    expect(
      unsafeAttribute('<div class="scroll" role="region" aria-labelledby="x>" tabindex="0">'),
    ).toBe('x>');
    expect(unsafeAttribute('<p>text</p><a href="/ok">a\u0000</a>')).toBe('a NUL');
  });

  it('finds nothing in markup whose attributes hold none, nor in escaped text', () => {
    expect(
      unsafeAttribute(
        '<h1 id="t">T &lt;b&gt; &quot;</h1>\n<ol start="3">\n<li><a href="/privacy#x">a &gt; b</a></li>\n</ol><hr>',
      ),
    ).toBeNull();
    expect(unsafeAttribute('')).toBeNull();
    let variants = 0;
    for (const document of Object.values(BUILT_DOCUMENTS.documents)) {
      expect(unsafeAttribute(document.body), document.source).toBeNull();
      // The body served while the Consumer Health Data page is off, too (#4083).
      if (document.bodyWithoutConsumerHealthData === undefined) continue;
      expect(unsafeAttribute(document.bodyWithoutConsumerHealthData), document.source).toBeNull();
      variants += 1;
    }
    expect(variants).toBeGreaterThan(0);
  });

  /** Each attribute value parse5 reads in `html`'s first element, and the parse errors it reports. */
  function parsed(html: string): { values: string[]; errors: string[] } {
    const errors: string[] = [];
    const fragment = parseFragment(html, { onParseError: (error) => errors.push(error.code) });
    const [first] = defaultTreeAdapter.getChildNodes(fragment);
    const values =
      first !== undefined && defaultTreeAdapter.isElementNode(first)
        ? first.attrs.map((each) => each.value)
        : [];
    return { values, errors };
  }

  it('reads a tag as parse5 does: HTML whitespace, `/` between attributes, any case, space round =, an unclosed quote (#4083)', () => {
    // Each a value parse5 reads holding < or >, so each must be found.
    for (const [html, value] of [
      // A no-break space is not HTML whitespace: an unquoted value runs on through it.
      ['<a title=a\u00a0<b>', 'a\u00a0<b'],
      ['<a/title="x>y">', 'x>y'],
      ['<A TITLE="x>y">', 'x>y'],
      ['<a title ="x>y">', 'x>y'],
      ['<a title= "x>y">', 'x>y'],
    ] as const) {
      expect(parsed(html).values, html).toContain(value);
      expect(unsafeAttribute(html), html).toBe(value);
    }
    // A value whose closing quote never comes: parse5 flags the tag as cut
    // off, and the value as far as it goes still holds the >.
    expect(parsed('<a title="x>y').errors).toContain('eof-in-tag');
    expect(unsafeAttribute('<a title="x>y')).toBe('x>y');
  });

  it('finds nothing where parse5 reads no such value: a tag name runs on through a no-break space, and a `<` inside a name starts no tag (#4083)', () => {
    for (const html of [
      // The tag's name is `a`, a no-break space and `title="x`: there are no attributes at all.
      '<a\u00a0title="x>y">',
      // After the tag, reading resumes where its attributes end, not inside one.
      `<a z<b="x c='" d="y">t > u'</a>`,
    ]) {
      expect(
        parsed(html).values.filter((value) => /[<>]/.test(value)),
        html,
      ).toEqual([]);
      expect(unsafeAttribute(html), html).toBeNull();
    }
  });
});

describe('the pages, through the real listener (#4006)', () => {
  it('serves each document in the instance’s look, with the page policy, when the operator turned them on', async () => {
    instance = await startTestInstance({
      config: { projectDocuments: true, consumerHealthDataPage: true },
    });
    for (const { path, source } of PROJECT_DOCUMENTS) {
      const response = await fetch(`${instance.url}${path}`);
      expect(response.status, path).toBe(200);
      for (const [name, value] of Object.entries(await siteHeaders())) {
        expect(response.headers.get(name)).toBe(value);
      }
      const html = await response.text();
      expect(html).toContain(BUILT_DOCUMENTS.documents[path]?.body);
      expect(html).toContain('<span class="wordmark">');
      expect(html).toContain(`<a href="${REPOSITORY_URL}/blob/main/${source}">${source}</a>`);
      // Nothing fetched (`site/site.test.ts` reads every page's loads): no script,
      // image, frame or sheet, and the page's icon and type are in it.
      expect(html).not.toMatch(/<script|<img|<iframe|@import|rel="stylesheet"/i);
    }
  });

  it('answers not_found for each on an instance whose operator did not', async () => {
    instance = await startTestInstance();
    for (const { path } of PROJECT_DOCUMENTS) {
      const response = await fetch(`${instance.url}${path}`);
      expect(response.status, path).toBe(404);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe('not_found');
    }
  });

  it('does not serve or list the Consumer Health Data page until its operator turns it on (#3515, owner ruling 2026-12-09)', async () => {
    instance = await startTestInstance({ config: { projectDocuments: true } });
    const off = await fetch(`${instance.url}${CONSUMER_HEALTH_DATA_PATH}`);
    expect(off.status).toBe(404);
    expect(((await off.json()) as { error: { code: string } }).error.code).toBe('not_found');
    const listed = await (await fetch(`${instance.url}/legal`)).text();
    expect(listed).not.toContain(`href="${CONSUMER_HEALTH_DATA_PATH}"`);
    // The other two are still served and listed.
    expect((await fetch(`${instance.url}/privacy`)).status).toBe(200);
    // A document with no link to it has no variant, and is served whole (#4083).
    const deletion = BUILT_DOCUMENTS.documents['/delete-account'];
    expect(deletion?.bodyWithoutConsumerHealthData).toBeUndefined();
    expect(deletion?.body.length).toBeGreaterThan(100);
    expect(await (await fetch(`${instance.url}/delete-account`)).text()).toContain(
      deletion?.body ?? '(no /delete-account)',
    );
    expect(listed).toContain('<a href="/delete-account">Deleting your account</a>');
    await instance.listening.close();

    instance = await startTestInstance({
      config: { projectDocuments: true, consumerHealthDataPage: true },
    });
    expect((await fetch(`${instance.url}${CONSUMER_HEALTH_DATA_PATH}`)).status).toBe(200);
    expect(await (await fetch(`${instance.url}/legal`)).text()).toContain(
      `<a href="${CONSUMER_HEALTH_DATA_PATH}">Consumer health data privacy policy</a>`,
    );
  });

  it('links /privacy to no page that answers not_found while the Consumer Health Data page is off, and to it once on (#4052)', async () => {
    const pageLinks = (html: string): string[] =>
      [...html.matchAll(/href="(\/[^"#]*)(?:#[^"]*)?"/g)].map((match) => match[1] ?? '');
    instance = await startTestInstance({ config: { projectDocuments: true } });
    const off = await (await fetch(`${instance.url}/privacy`)).text();
    expect(off).not.toContain(`href="${CONSUMER_HEALTH_DATA_PATH}`);
    // The links' words are still there, as text.
    expect(off).toContain('Consumer Health Data');
    for (const path of new Set(pageLinks(off))) {
      expect((await fetch(`${instance.url}${path}`)).status, path).toBe(200);
    }
    await instance.listening.close();

    instance = await startTestInstance({
      config: { projectDocuments: true, consumerHealthDataPage: true },
    });
    const on = await (await fetch(`${instance.url}/privacy`)).text();
    // The policy's four links to it (#4052) and the footer's one (#5114), and
    // every other link as it was.
    const toPage = pageLinks(on).filter((path) => path === CONSUMER_HEALTH_DATA_PATH);
    expect(toPage).toHaveLength(5);
    expect(pageLinks(off)).toEqual(
      pageLinks(on).filter((path) => path !== CONSUMER_HEALTH_DATA_PATH),
    );
    for (const path of new Set(pageLinks(on))) {
      expect((await fetch(`${instance.url}${path}`)).status, path).toBe(200);
    }
  });

  it('serves the hosted terms it carries at /terms, from the operator’s date', async () => {
    const dated = readConfig({
      commit: TEST_COMMIT,
      projectDocuments: 'on',
      termsVersion: '2026-12-09',
    });
    if (!dated.ok) throw new Error(dated.problems.join(' '));
    instance = await startTestInstance({
      config: { projectDocuments: true, terms: dated.config.terms },
    });
    const response = await fetch(`${instance.url}/terms`);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('<strong>In force since 2026-12-09.</strong>');
    // The terms it carries, as published: each `##` section below the
    // `<!-- terms -->` line is a heading on the page.
    const published = BUILT_DOCUMENTS.hostedTerms.split(/^<!-- terms -->$/m)[1] ?? '';
    const sections = [...published.matchAll(/^## (.+)$/gm)].map((match) => match[1] ?? '');
    expect(sections.length).toBeGreaterThan(0);
    for (const section of sections) expect(html).toContain(`<h2>${escapeHtml(section)}</h2>`);
    expect(html).not.toContain('This instance has published no terms of service.');
  });

  it('lists them on /legal when on, with the operator’s own privacy policy in place of the project’s', async () => {
    instance = await startTestInstance({
      config: { projectDocuments: true, consumerHealthDataPage: true },
    });
    const listed = await (await fetch(`${instance.url}/legal`)).text();
    expect(listed).toContain('<li><a href="/privacy">Privacy policy</a></li>');
    expect(listed).toContain(
      '<a href="/consumer-health-data">Consumer health data privacy policy</a>',
    );
    expect(listed).toContain('<a href="/delete-account">Deleting your account</a>');
    expect(listed).not.toContain('published no privacy policy');
    await instance.listening.close();

    const own = readConfig({ commit: TEST_COMMIT, privacyPolicyUrl: 'https://club.example/p' });
    if (!own.ok) throw new Error(own.problems.join(' '));
    instance = await startTestInstance({
      config: { projectDocuments: true, consumerHealthDataPage: true, legal: own.config.legal },
    });
    const theirs = await (await fetch(`${instance.url}/legal`)).text();
    expect(theirs).toContain('<a href="https://club.example/p">Privacy policy</a>');
    expect(theirs).not.toContain('href="/privacy"');
    expect(theirs).toContain('href="/delete-account"');
    await instance.listening.close();

    instance = await startTestInstance();
    const none = await (await fetch(`${instance.url}/legal`)).text();
    expect(none).not.toMatch(/href="\/(privacy|consumer-health-data|delete-account)"/);
    expect(none).toContain('published no privacy policy');
  });
});

describe('OYL_INSTANCE_PROJECT_DOCUMENTS (#4006)', () => {
  it('is on or off, off when unset, and anything else is a refusal to start naming it', () => {
    const on = readConfig({ commit: TEST_COMMIT, projectDocuments: ' On ' });
    expect(on.ok && on.config.projectDocuments).toBe(true);
    const unset = readConfig({ commit: TEST_COMMIT });
    expect(unset.ok && unset.config.projectDocuments).toBe(false);
    const wrong = readConfig({ commit: TEST_COMMIT, projectDocuments: 'yes' });
    expect(wrong.ok).toBe(false);
    expect(wrong.ok ? [] : wrong.problems).toContain(
      'OYL_INSTANCE_PROJECT_DOCUMENTS must be on or off.',
    );
  });

  it('reads OYL_INSTANCE_CONSUMER_HEALTH_DATA_PAGE as on or off, off when unset, and on only with the documents on (#3515)', () => {
    const unset = readConfig({ commit: TEST_COMMIT, projectDocuments: 'on' });
    expect(unset.ok && unset.config.consumerHealthDataPage).toBe(false);
    const on = readConfig({
      commit: TEST_COMMIT,
      projectDocuments: 'on',
      consumerHealthDataPage: ' ON ',
    });
    expect(on.ok && on.config.consumerHealthDataPage).toBe(true);
    const alone = readConfig({ commit: TEST_COMMIT, consumerHealthDataPage: 'on' });
    expect(alone.ok ? [] : alone.problems).toContain(
      'OYL_INSTANCE_CONSUMER_HEALTH_DATA_PAGE=on needs OYL_INSTANCE_PROJECT_DOCUMENTS=on.',
    );
    const wrong = readConfig({
      commit: TEST_COMMIT,
      projectDocuments: 'on',
      consumerHealthDataPage: 'yes',
    });
    expect(wrong.ok ? [] : wrong.problems).toContain(
      'OYL_INSTANCE_CONSUMER_HEALTH_DATA_PAGE must be on or off.',
    );
  });

  it('publishes the hosted terms it carries from the date the operator gives, and none with no date', () => {
    const dated = readConfig({
      commit: TEST_COMMIT,
      projectDocuments: 'on',
      termsVersion: '2026-12-09',
    });
    if (!dated.ok) throw new Error(dated.problems.join(' '));
    expect(dated.config.terms?.version).toBe('2026-12-09');
    expect(dated.config.terms?.text).toMatch(/^# Terms of service\n/);
    expect(dated.config.terms?.text).not.toContain('no lawyer has checked it');

    const undated = readConfig({ commit: TEST_COMMIT, projectDocuments: 'on' });
    expect(undated.ok && undated.config.terms).toBeNull();

    const off = readConfig({ commit: TEST_COMMIT, termsVersion: '2026-12-09' });
    expect(off.ok).toBe(false);
  });

  it('leaves a named terms file in charge, and an unreadable one still a refusal', () => {
    const named = readConfig({
      commit: TEST_COMMIT,
      projectDocuments: 'on',
      termsText: '# Our own terms\n\nBe kind.',
      termsVersion: '2026-12-09',
    });
    expect(named.ok && named.config.terms?.text).toBe('# Our own terms\n\nBe kind.');
    const unreadable = readConfig({
      commit: TEST_COMMIT,
      projectDocuments: 'on',
      termsFileUnreadable: true,
      termsVersion: '2026-12-09',
    });
    expect(unreadable.ok).toBe(false);
  });
});
