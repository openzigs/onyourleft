// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The project's documents, from Markdown to a page body** (#4006): the
 * renderer `tools/write-documents.ts` runs at build time over the files
 * `documents.ts` names, and that `documents.test.ts` runs again to hold the
 * committed result to them.
 *
 * It reads the part of Markdown those documents are written in, and nothing
 * more: `#` to `######` headings (each given GitHub's anchor, so a link to
 * `privacy-policy.md#deleting-your-data` still lands), paragraphs, `-` and
 * `1.` lists with lists inside them, `>` quotations, pipe tables, `---`
 * rules, `**bold**`, `*emphasis*`, `` `code` ``, `[links](…)` and
 * `<https://…>`. An HTML comment on a line of its own is dropped. Anything
 * else is text.
 *
 * ⚠️ **Every character of the source is escaped by `html.ts` §`escapeHtml`**
 * before it reaches the page, and a link is written only for `https:`,
 * `http:`, `mailto:`, a `#` anchor or a path inside the repository, which the
 * caller's resolver turns into a URL: any other scheme (`javascript:`,
 * `data:`) leaves the link's words and no link. The documents are the
 * project's own, but a renderer that trusted its input would be one careless
 * paste from serving markup nobody reviewed.
 */

import { escapeHtml } from '../html.ts';

/** Turns a link's target into the URL a page carries, or `null` for no link. */
export type LinkResolver = (target: string) => string | null;

/** A rendered document: its first heading's words, and its body's markup. */
export interface RenderedMarkdown {
  readonly title: string | null;
  readonly html: string;
}

const HEADING = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}>/;
const COMMENT = /^ {0,3}<!--.*-->\s*$/;
const ITEM = /^( {0,3})([-*+]|\d{1,9}\.)(\s+|$)(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

/** A held piece of finished markup, in text still to be worked on. */
const HOLD = '\u0000';
// eslint-disable-next-line no-control-regex -- a NUL cannot be in the source text, which is the point
const HELD = /\u0000(\d+)\u0000/g;

/** The heading's words as an anchor, as GitHub writes one. */
export function slugOf(words: string): string {
  return words
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

/** Markdown's inline marks taken off, for a heading's anchor and the page's title. */
function plainWords(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^()\s]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*+/g, '')
    .trim();
}

/** `**bold**` and `*emphasis*`, in text that is already escaped. */
function emphasis(escaped: string): string {
  return escaped
    .replace(/\*\*((?:[^*]|\*[^*]+\*)+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*([^*\s](?:[^*]*?[^*\s])?)\*(?![*\w])/g, '$1<em>$2</em>');
}

class Renderer {
  private readonly ids = new Map<string, number>();
  private lastHeading: string | null = null;
  private readonly resolve: LinkResolver;
  title: string | null = null;

  constructor(resolve: LinkResolver) {
    this.resolve = resolve;
  }

  /** One line or paragraph of text, with its links, code and emphasis. */
  inline(raw: string): string {
    const held: string[] = [];
    const hold = (markup: string): string => `${HOLD}${String(held.push(markup) - 1)}${HOLD}`;
    const link = (target: string, words: string): string => {
      const url = this.resolve(target);
      return url === null ? words : `<a href="${escapeHtml(url)}">${words}</a>`;
    };
    let text = raw.replaceAll(HOLD, '');
    text = text.replace(/`([^`]+)`/g, (_, code: string) =>
      hold(`<code>${escapeHtml(code)}</code>`),
    );
    // An address written out shows where it goes: a page here, by its path.
    // ⚠️ Neither an address nor a link's target may hold a held piece (#4047):
    // it would be put back inside `href="…"`, where an autolink's own `"`
    // ends the attribute. Such a target is no link, and its words stay text.
    // eslint-disable-next-line no-control-regex -- HOLD is a NUL, refused here on purpose
    text = text.replace(/<((?:https?:\/\/|mailto:)[^\s<>\u0000]+)>/g, (_, url: string) => {
      const here = this.resolve(url);
      return hold(link(url, escapeHtml(here?.startsWith('/') === true ? here : url)));
    });
    // eslint-disable-next-line no-control-regex -- as above
    text = text.replace(/\[([^\]]+)\]\(([^()\s\u0000]+)\)/g, (_, words: string, target: string) =>
      hold(link(target, emphasis(escapeHtml(words)))),
    );
    let html = emphasis(escapeHtml(text));
    // A held piece may hold another (a link's words may carry code).
    while (html.includes(HOLD)) {
      html = html.replace(HELD, (_, index: string) => held[Number(index)] ?? '');
    }
    return html;
  }

  /** A heading, with an anchor unique on the page. */
  private heading(level: number, raw: string): string {
    const words = plainWords(raw);
    const base = slugOf(words);
    const seen = this.ids.get(base) ?? 0;
    this.ids.set(base, seen + 1);
    const id = seen === 0 ? base : `${base}-${String(seen)}`;
    this.lastHeading = id;
    if (level === 1 && this.title === null) this.title = words;
    return `<h${String(level)} id="${escapeHtml(id)}">${this.inline(raw)}</h${String(level)}>`;
  }

  /** A pipe table, inside a region that scrolls sideways on a narrow screen. */
  private table(rows: readonly string[]): string {
    const cells = (row: string): string[] =>
      row
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((cell) => cell.trim());
    const [head = '', , ...body] = rows;
    const header = cells(head)
      .map((cell) => `<th scope="col">${this.inline(cell)}</th>`)
      .join('');
    const lines = body
      .map(
        (row) =>
          `<tr>${cells(row)
            .map((cell) => `<td>${this.inline(cell)}</td>`)
            .join('')}</tr>`,
      )
      .join('\n');
    const name =
      this.lastHeading === null
        ? 'aria-label="Table"'
        : `aria-labelledby="${escapeHtml(this.lastHeading)}"`;
    return `<div class="scroll" role="region" ${name} tabindex="0">
<table>
<thead><tr>${header}</tr></thead>
<tbody>
${lines}
</tbody>
</table>
</div>`;
  }

  /** Whether `line` starts a block that ends a paragraph before it. */
  private interrupts(line: string, next: string | undefined): boolean {
    if (HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || COMMENT.test(line)) {
      return true;
    }
    if (line.trimStart().startsWith('|') && next !== undefined && TABLE_RULE.test(next)) {
      return true;
    }
    // As CommonMark: a bullet, or a numbered list that starts at 1.
    const item = ITEM.exec(line);
    return item !== null && (item[4] ?? '') !== '' && /^([-*+]|1\.)$/.test(item[2] ?? '');
  }

  /** A list and the lists inside its items. */
  private list(lines: readonly string[], start: number): { html: string; next: number } {
    const first = ITEM.exec(lines[start] ?? '');
    const ordered = first !== null && /\d/.test(first[2] ?? '');
    const kind = ordered ? 'ol' : 'ul';
    const items: string[] = [];
    let i = start;
    while (i < lines.length) {
      const item = ITEM.exec(lines[i] ?? '');
      if (item === null || /\d/.test(item[2] ?? '') !== ordered) break;
      const indent = (item[1] ?? '').length + (item[2] ?? '').length + 1;
      const body = [item[4] ?? ''];
      let loose = false;
      i += 1;
      while (i < lines.length) {
        const line = lines[i] ?? '';
        if (line.trim() === '') {
          const after = lines.slice(i + 1).find((each) => each.trim() !== '');
          if (after === undefined || !/^\s{2,}\S/.test(after)) break;
          loose = true;
          body.push('');
          i += 1;
        } else if (/^\s+\S/.test(line)) {
          const leading = /^\s*/.exec(line)?.[0].length ?? 0;
          body.push(line.slice(Math.min(leading, indent)));
          i += 1;
        } else if (!ITEM.test(line) && !this.interrupts(line, lines[i + 1])) {
          // A lazy line: the item's paragraph, carried on without its indent.
          body.push(line);
          i += 1;
        } else {
          break;
        }
      }
      items.push(`<li>${this.blocks(body, !loose)}</li>`);
      if (i < lines.length && (lines[i] ?? '').trim() === '') {
        const after = lines.slice(i).find((each) => each.trim() !== '');
        const same = after === undefined ? null : ITEM.exec(after);
        if (same === null || /\d/.test(same[2] ?? '') !== ordered) break;
        while ((lines[i] ?? '').trim() === '') i += 1;
      }
    }
    const number = first === null ? 1 : Number.parseInt(first[2] ?? '1', 10);
    const begins = ordered && number !== 1 ? ` start="${String(number)}"` : '';
    return { html: `<${kind}${begins}>\n${items.join('\n')}\n</${kind}>`, next: i };
  }

  /** Lines as blocks. In a tight list item a paragraph is its text alone. */
  blocks(lines: readonly string[], tight = false): string {
    const out: string[] = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i] ?? '';
      if (line.trim() === '' || COMMENT.test(line)) {
        i += 1;
        continue;
      }
      const heading = HEADING.exec(line);
      if (heading !== null) {
        out.push(this.heading((heading[1] ?? '#').length, heading[2] ?? ''));
        i += 1;
        continue;
      }
      if (RULE.test(line)) {
        out.push('<hr>');
        i += 1;
        continue;
      }
      if (QUOTE.test(line)) {
        const quoted: string[] = [];
        while (i < lines.length && QUOTE.test(lines[i] ?? '')) {
          quoted.push((lines[i] ?? '').replace(/^ {0,3}> ?/, ''));
          i += 1;
        }
        out.push(`<blockquote>\n${this.blocks(quoted)}\n</blockquote>`);
        continue;
      }
      if (line.trimStart().startsWith('|') && TABLE_RULE.test(lines[i + 1] ?? '')) {
        const rows: string[] = [];
        while (i < lines.length && (lines[i] ?? '').trimStart().startsWith('|')) {
          rows.push(lines[i] ?? '');
          i += 1;
        }
        out.push(this.table(rows));
        continue;
      }
      if (ITEM.test(line) && (ITEM.exec(line)?.[4] ?? '') !== '') {
        const list = this.list(lines, i);
        out.push(list.html);
        i = list.next;
        continue;
      }
      const paragraph = [line.trim()];
      i += 1;
      while (i < lines.length) {
        const next = lines[i] ?? '';
        if (next.trim() === '' || this.interrupts(next, lines[i + 1])) break;
        paragraph.push(next.trim());
        i += 1;
      }
      const text = this.inline(paragraph.join(' '));
      out.push(tight ? text : `<p>${text}</p>`);
    }
    return out.join('\n');
  }
}

/** A Markdown document as a page body, every link through `resolve`. */
export function renderMarkdown(markdown: string, resolve: LinkResolver): RenderedMarkdown {
  const renderer = new Renderer(resolve);
  const html = renderer.blocks(markdown.split(/\r?\n/));
  return { title: renderer.title, html };
}
