// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #3700, the owner's ruling of 2026-12-09 — the group ride's setup says *You
 * can change it while you ride* only where the ride draws its pull-length
 * control. `theme.css` hides that sentence under the **same** media query
 * that hides the control on a phone (§"#3631"), so the two cannot drift
 * apart. This is the static half: the rule is in that block and nowhere else.
 * What a phone and a tablet are shown and read is
 * `browser/ride-hud-group.browser.spec.ts` §"#3700".
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const THEME = readFileSync(join(import.meta.dirname, '..', '..', 'design', 'theme.css'), 'utf8')
  // Comments name both classes in prose; only rules count here.
  .replace(/\/\*[\s\S]*?\*\//g, '');

/** The top-level at-rule or rule that holds the text at `index`, braces matched. */
function enclosingBlock(css: string, index: number): string {
  let depth = 0;
  let start = 0;
  for (let at = 0; at < css.length; at += 1) {
    if (css[at] === '{') {
      if (depth === 0) start = css.lastIndexOf('}', at) + 1;
      depth += 1;
    } else if (css[at] === '}') {
      depth -= 1;
      if (depth === 0 && at > index) return css.slice(start, at + 1);
    }
  }
  throw new Error('no block holds that index');
}

const CONTROL_HIDDEN = /\.oyl-hud__pull-length\s*\{\s*display:\s*none;?\s*\}/;
const NOTE_HIDDEN = /\.oyl-game__group-pull-ride-note\s*\{\s*display:\s*none;?\s*\}/;

describe('the pull’s second sentence and the ride’s pull-length control — #3700', () => {
  it('are hidden under one media query, and the sentence nowhere else', () => {
    const control = CONTROL_HIDDEN.exec(THEME);
    if (control === null) throw new Error('theme.css no longer hides the pull-length control');
    const block = enclosingBlock(THEME, control.index);
    expect(block.trimStart().startsWith('@media')).toBe(true);
    expect(block).toMatch(NOTE_HIDDEN);
    expect([...THEME.matchAll(new RegExp(NOTE_HIDDEN.source, 'g'))]).toHaveLength(1);
  });
});
