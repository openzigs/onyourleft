// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `buildDocuments` refuses a body whose attribute holds markup (#4047), so a
 * renderer that writes one is a red build and not a page. The renderer no
 * longer writes one, so here it is wrapped to do what it did before #4047:
 * put a held autolink back inside an `href`.
 */

import { readFileSync } from 'node:fs';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildDocuments } from './documents.ts';

const broken = vi.hoisted(() => ({ call: 0, at: -1, markup: '' }));

vi.mock('./markdown.ts', async (original) => {
  const actual = await original<typeof import('./markdown.ts')>();
  return {
    ...actual,
    renderMarkdown: (...args: Parameters<typeof actual.renderMarkdown>) => {
      const rendered = actual.renderMarkdown(...args);
      broken.call += 1;
      return broken.call === broken.at
        ? { ...rendered, html: `${rendered.html}${broken.markup}` }
        : rendered;
    },
  };
});

const ROOT = new URL('../../../../', import.meta.url);
const read = (source: string): string => readFileSync(new URL(source, ROOT), 'utf8');

beforeEach(() => {
  broken.call = 0;
  broken.at = -1;
  broken.markup = '';
});

describe('buildDocuments (#4047)', () => {
  it('builds every document while the renderer writes no markup into an attribute', () => {
    expect(Object.keys(buildDocuments(read).documents).length).toBeGreaterThan(0);
  });

  it('refuses a body with a held autolink put back inside an href, naming the document', () => {
    broken.at = 1;
    broken.markup =
      '<p><a href="https://example.org/<a href="https://example.org/a">x</a>">w</a></p>';
    expect(() => buildDocuments(read)).toThrow(
      'docs/privacy-policy.md renders an attribute holding <, > or a NUL (https://example.org/<a href=)',
    );
  });

  it('refuses it in the body served while the Consumer Health Data page is off, too', () => {
    // Each document is rendered twice: as served, then without that page's links.
    broken.at = 2;
    broken.markup = '<a href="/x<code>y</code>">w</a>';
    expect(() => buildDocuments(read)).toThrow('docs/privacy-policy.md renders an attribute');
  });

  it('refuses a body that holds a NUL anywhere', () => {
    broken.at = 3;
    broken.markup = '<p>\u00000\u0000</p>';
    expect(() => buildDocuments(read)).toThrow(
      'docs/hosted/consumer-health-data.md renders an attribute holding <, > or a NUL (a NUL)',
    );
  });
});
