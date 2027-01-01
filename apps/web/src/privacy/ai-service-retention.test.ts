// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **"Zero data retention" is never written without its exception, and the
 * service is named** — #4002, ADR 0105 (amendment of 2026-12-08).
 *
 * The model service screens every request and may keep one it flags, whatever
 * it is asked. So each page that says it is called with zero data retention
 * says that too, and so do the two sentences a rider agrees to at the ride's
 * own switches. The source names no vendor (ADR 0031 D-4): this reads that
 * the pages name one and the same, and not which.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { AI_BOTS_TEXT } from '../game/StageChooser';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const read = (path: string): string => readFileSync(`${ROOT}${path}`, 'utf8');
const asProse = (markdown: string): string =>
  markdown.replaceAll('*', '').replaceAll(/\s+/g, ' ').trim();

const PAGES = ['docs/privacy-policy.md', 'docs/hosted/consumer-health-data.md'] as const;

/** The one table row of `page` about the AI model service. */
function serviceRow(page: string): string {
  const rows = read(page)
    .split('\n')
    .map(asProse)
    .filter((line) => line.startsWith('| The AI model service'));
  expect(rows, page).toHaveLength(1);
  return rows[0] ?? '';
}

describe('what the AI model service may keep (#4002)', () => {
  it.each(PAGES)('%s says the exception beside zero data retention', (page) => {
    const row = serviceRow(page);
    expect(row).toContain('alled with zero data retention: the service, and the company it picks');
    expect(row).toContain(
      'The exception is a request that automatic safety checks flag, or that the law says must be kept: that may be kept, and people may read it.',
    );
  });

  it('is the same exception in the record of processing agreements', () => {
    expect(serviceRow('docs/hosted/processing-agreements.md')).toContain(
      'with zero data retention except for a request its safety checks flag or the law requires it to keep',
    );
  });

  it('names one service, the same on every page', () => {
    const names = [...PAGES, 'docs/hosted/processing-agreements.md'].map(
      (page) => /^\| The AI model service: ([A-Z]\w+)/.exec(serviceRow(page))?.[1],
    );
    expect(names[0]).toBeDefined();
    expect(new Set(names).size).toBe(1);
  });

  it('does not promise that a deletion reaches a request the service kept', () => {
    const page = asProse(read('docs/hosted/consumer-health-data.md'));
    expect(page).toContain(
      'and any AI request the AI model service kept because its safety checks flagged it or the law requires it.',
    );
    expect(page).toContain("is its decision, or the law's, and can be longer.");
  });

  it('is in the sentence a rider agrees to for the AI bots; the pacer’s is read from the screen in ai-pacer-chooser.a11y.test.tsx', () => {
    expect(AI_BOTS_TEXT.hostedConsent('home.example', 'models.example')).toContain(
      'is asked to keep none of it, but may keep a request its safety checks flag.',
    );
  });
});
