// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The project's documents, served by the project's hosted instance**
 * (#4006): the privacy policy, the Consumer Health Data page and the page
 * for deleting an account, as pages in the app's look, and the hosted terms
 * at `/terms` — rather than GitHub file pages.
 *
 * ## One source
 *
 * The Markdown in `docs/` stays the source, and its history the change log.
 * `tools/write-documents.ts` renders each file named here with `markdown.ts`
 * and writes `built.json`, which the image carries (`docs/` is not in it);
 * `documents.test.ts` renders them again and fails when the committed file
 * is not what that writes, so a document changed without running the tool
 * is a red build rather than a page that quietly says the old thing:
 *
 *     pnpm --filter @onyourleft/instance run documents:generate
 *
 * ## Only where the operator says so
 *
 * These are the PROJECT's documents, about the project's own instance, so
 * an instance serves them only when its operator sets
 * `OYL_INSTANCE_PROJECT_DOCUMENTS=on` (`deploy/vps/compose.yaml` does).
 * Unset, each path answers `not_found`, and a self-hoster's instance names
 * its own documents on its own `/legal`, as it always has.
 *
 * ⚠️ **No hostname here, or in `built.json`.** REL004 (#3726, #3965) keeps the
 * real hosted hostname out of source; a page links to another of these by its
 * path, and to the rest of the repository on GitHub. The app's links and the
 * store listings move to these pages from the hostname compiled into the app
 * with the hosted card (#3510), not from a URL typed here.
 */

import { escapeHtml } from '../html.ts';
import { sitePage, type SiteLink } from '../site/page.ts';
import { renderMarkdown } from './markdown.ts';

/** The repository the documents are published from. */
export const REPOSITORY_URL = 'https://github.com/openzigs/onyourleft';

/** One document: the path it is served at, its file in the repository, and its name on `/legal`. */
export interface ProjectDocument {
  readonly path: string;
  readonly source: string;
  readonly name: string;
}

/** Every document the hosted instance serves, by its path. */
export const PROJECT_DOCUMENTS: readonly ProjectDocument[] = [
  { path: '/privacy', source: 'docs/privacy-policy.md', name: 'Privacy policy' },
  {
    path: '/consumer-health-data',
    source: 'docs/hosted/consumer-health-data.md',
    name: 'Consumer health data privacy policy',
  },
  { path: '/delete-account', source: 'docs/delete-your-account.md', name: 'Deleting your account' },
];

/** The Consumer Health Data page's path: served only once its text is approved (#3515). */
export const CONSUMER_HEALTH_DATA_PATH = '/consumer-health-data';

/** The two settings that decide which of the documents an instance serves. */
export interface DocumentSettings {
  readonly projectDocuments?: boolean;
  readonly consumerHealthDataPage?: boolean;
}

/**
 * The documents this instance serves, and `/legal` lists: none unless its
 * operator set `OYL_INSTANCE_PROJECT_DOCUMENTS=on`, and the Consumer Health
 * Data page only once `OYL_INSTANCE_CONSUMER_HEALTH_DATA_PAGE=on` too, which
 * the operator sets when the owner has approved its text (#3515; owner
 * ruling of 2026-12-09 on #4037). Off, its path answers as an off route does.
 */
export function servedDocuments(settings: DocumentSettings): readonly ProjectDocument[] {
  if (settings.projectDocuments !== true) return [];
  return PROJECT_DOCUMENTS.filter(
    (each) => each.path !== CONSUMER_HEALTH_DATA_PATH || settings.consumerHealthDataPage === true,
  );
}

/**
 * The hosted instance's terms: served at `/terms` by `terms.ts`, with the
 * date the operator gives them (`OYL_INSTANCE_TERMS_VERSION`), when no terms
 * file is named (`config.ts`). Carried as Markdown, because `terms.ts`
 * renders the terms an instance publishes, and only what follows its
 * `<!-- terms -->` line is published.
 */
export const HOSTED_TERMS_SOURCE = 'docs/hosted/terms-of-service.md';

/** A document as `built.json` holds it. */
export interface BuiltDocument {
  readonly source: string;
  readonly title: string;
  readonly body: string;
  /**
   * The body with every link to the Consumer Health Data page left as its
   * words (#4052): served while that page is off, so no page here links to a
   * `not_found`. Only where the document has such a link.
   */
  readonly bodyWithoutConsumerHealthData?: string;
}

/** The whole of `built.json`. */
export interface BuiltDocuments {
  readonly documents: Readonly<Record<string, BuiltDocument>>;
  readonly hostedTerms: string;
}

/** The URL of a file or folder in the repository, as GitHub shows it. */
export function repositoryUrl(path: string, folder = false): string {
  return `${REPOSITORY_URL}/${folder ? 'tree' : 'blob'}/main/${path}`;
}

/**
 * `relative` resolved against the folder `from` is in, or `null` outside the
 * repository. `%2e` is a dot in a segment that is only dots, as a browser
 * reads `%2e%2e`, `.%2E` or `%2e.` as `..` (#4052). A target holding a
 * backslash never reaches here ({@link documentLink}).
 */
function resolvePath(from: string, relative: string): string | null {
  const parts = from.split('/').slice(0, -1);
  for (const part of relative.split('/')) {
    const dots = part.replaceAll(/%2e/gi, '.');
    if (dots === '' || dots === '.') continue;
    if (dots === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.join('/');
}

/**
 * Where a link in `source` goes: a document served here by its path (also
 * when the link is that document's GitHub page), any other file in the
 * repository on GitHub, `https:`, `http:`, `mailto:` and `#` as written, and
 * nothing for any other scheme. A relative target holding a backslash is no
 * link either (#4047): a browser reads `\` as `/` in an `https:` address,
 * so `..\` would climb where `resolvePath`'s check does not look. Nor is one
 * a URL parser would change before it reads the path (#4226): it drops every
 * tab, LF and CR and trims C0 controls and spaces from both ends, so `.\t.`
 * or `.. ` is `..` to a browser and a name to `resolvePath`; so too a path
 * that ends in one once a final `/` or `/.` is dropped (#4271). A target that is
 * only a query, or empty, names no file and is no link either.
 */
export function documentLink(source: string, target: string): string | null {
  // A document's GitHub page, written out whole, is this instance's page too.
  const blob = `${REPOSITORY_URL}/blob/main/`;
  if (target.startsWith(blob)) {
    const [file = '', ...anchor] = target.slice(blob.length).split('#');
    const served = PROJECT_DOCUMENTS.find((each) => each.source === file);
    if (served !== undefined) return [served.path, ...anchor].join('#');
  }
  if (/^(https?:\/\/|mailto:)/i.test(target) || target.startsWith('#')) return target;
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('/')) return null;
  if (target.includes('\\')) return null;
  // A C0 control or a space at either end is trimmed (an empty target's `NaN` is neither).
  const trimmed = (code: number): boolean => code <= 0x20;
  if (
    /[\t\n\r]/.test(target) ||
    trimmed(target.charCodeAt(0)) ||
    trimmed(target.charCodeAt(target.length - 1))
  ) {
    return null;
  }
  // The path ends at a `?` as at a `#` (#4083): `../..?` is `../..` and a
  // query, as a browser reads it, and not a file named `..?` to step into.
  const end = target.search(/[?#]/);
  const file = end === -1 ? target : target.slice(0, end);
  if (file === '') return null;
  const anchor = end === -1 ? '' : target.slice(end);
  const path = resolvePath(source, file);
  // The end a URL parser trims is the written address's (#4271): with a
  // final `/` or `/.` dropped, `..\u0001/` is written `…/docs/..\u0001`,
  // which a browser reads as `…/docs/..`, one level above the folder checked.
  if (path === null || path === '' || trimmed(path.charCodeAt(path.length - 1))) return null;
  const served = PROJECT_DOCUMENTS.find((each) => each.source === path);
  if (served !== undefined) return `${served.path}${anchor}`;
  return `${repositoryUrl(path, file.endsWith('/'))}${anchor}`;
}

/**
 * Whether `url`, a link {@link documentLink} gave, has a path that ends in
 * `/consumer-health-data` or `/consumer-health-data.md`, with one `/` after
 * it or none, in any case (#4083). The path is read as a URL parser reads it,
 * then unescaped once, so the Consumer Health Data page here and its source on
 * GitHub match with a query or an anchor, a host in capitals, a `raw` or
 * `blame` view, or one escape in the path. The host is not read: another
 * site's URL whose path ends that way matches too (#4226). A doubled trailing
 * `/` or a double escape (`%252D`) does not match; neither resolves to the file.
 */
export function linksToConsumerHealthData(url: string): boolean {
  let path = url.split(/[?#]/)[0] ?? '';
  try {
    path = new URL(url, 'https://instance.invalid/').pathname;
  } catch {
    // Not a URL a parser reads: its path as written.
  }
  try {
    path = decodeURIComponent(path);
  } catch {
    // A stray `%`: matched as written.
  }
  return /\/consumer-health-data(?:\.md)?\/?$/i.test(path);
}

/**
 * The first attribute value in `html` that holds `<` or `>`, or a NUL
 * anywhere, or `null` for neither (#4047). The renderer escapes every
 * character it writes into an attribute, so either one is markup that went
 * where only a value should: a held piece put back inside an `href`, whose
 * own `"` would end the attribute. Read as an HTML parser tokenizes a tag,
 * so a value ends at its own closing quote and not at the first `>`.
 * Whitespace is HTML's — tab, LF, FF, CR and space — and not JavaScript's
 * wider `\s` (#4083): an unquoted value runs on through a no-break space.
 */
export function unsafeAttribute(html: string): string | null {
  if (html.includes('\u0000')) return 'a NUL';
  const open = /<\/?[a-z][^\t\n\f\r />]*/gi;
  const attribute =
    /[\t\n\f\r /]*[^\t\n\f\r />][^\t\n\f\r />=]*[\t\n\f\r ]*(?:=[\t\n\f\r ]*(?:"([^"]*)"?|'([^']*)'?|([^\t\n\f\r >]*)))?/y;
  for (let tag = open.exec(html); tag !== null; tag = open.exec(html)) {
    attribute.lastIndex = open.lastIndex;
    let end = open.lastIndex;
    for (let found = attribute.exec(html); found !== null; found = attribute.exec(html)) {
      const value = found[1] ?? found[2] ?? found[3] ?? '';
      if (/[<>]/.test(value)) return value;
      end = attribute.lastIndex;
    }
    open.lastIndex = end;
  }
  return null;
}

/** Every document rendered, and the hosted terms, from `read` (a file's text by its path). */
export function buildDocuments(read: (source: string) => string): BuiltDocuments {
  const documents: Record<string, BuiltDocument> = {};
  for (const { path, source } of PROJECT_DOCUMENTS) {
    const markdown = read(source);
    const rendered = renderMarkdown(markdown, (target) => documentLink(source, target));
    if (rendered.title === null) throw new Error(`${source} has no # heading to be its title.`);
    const without = renderMarkdown(markdown, (target) => {
      const url = documentLink(source, target);
      return url !== null && linksToConsumerHealthData(url) ? null : url;
    }).html;
    for (const html of [rendered.html, without]) {
      const unsafe = unsafeAttribute(html);
      if (unsafe !== null) {
        throw new Error(
          `${source} renders an attribute holding <, > or a NUL (${unsafe}): markup went where only a value should (#4047).`,
        );
      }
    }
    documents[path] = {
      source,
      title: rendered.title,
      body: rendered.html,
      ...(without === rendered.html ? {} : { bodyWithoutConsumerHealthData: without }),
    };
  }
  return { documents, hostedTerms: read(HOSTED_TERMS_SOURCE) };
}

/** `built.json`'s text, exactly as the tool writes it and the test compares it. */
export function builtDocumentsText(built: BuiltDocuments): string {
  return `${JSON.stringify(built, null, 2)}\n`;
}

/**
 * A document's page, in the site's frame (#5114): its body, and where its
 * source and history are. With the Consumer Health Data page off, the body
 * that does not link to it. `footer` is `site/links.ts` §`siteLinks`'.
 */
export function documentPage(
  document: BuiltDocument,
  consumerHealthDataPage: boolean,
  footer: readonly SiteLink[],
): string {
  const body = consumerHealthDataPage
    ? document.body
    : (document.bodyWithoutConsumerHealthData ?? document.body);
  return sitePage({
    title: document.title,
    footer,
    body: `<article class="doc">
${body}
<p class="source">This page is published from <a href="${escapeHtml(repositoryUrl(document.source))}">${escapeHtml(document.source)}</a> in the project’s public repository, where every change to it is a public commit.</p>
</article>`,
  });
}
