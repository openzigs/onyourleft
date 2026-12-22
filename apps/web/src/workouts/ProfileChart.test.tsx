// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * The workout profile as markup — #3666: hidden from assistive technology
 * with its labels in HTML, painted only through the classes `theme.css`
 * declares, and followed by the key to every zone it paints.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { expandWorkout, seconds, thresholdShare, type WorkoutBlock } from '@onyourleft/domain';

import { colourLiteralIn } from '../design/illustration/rules-testing';
import { BLOCK_CHART_PAINTS } from './BlockChart';
import { PROFILE_CHART_PAINTS, ProfileChart } from './ProfileChart';

const steady = (length: number, share: number): WorkoutBlock => ({
  kind: 'steady',
  seconds: seconds(length),
  target: thresholdShare(share),
});

function rendered(blocks: readonly WorkoutBlock[]): HTMLElement {
  const holder = document.createElement('div');
  holder.innerHTML = renderToStaticMarkup(
    <ProfileChart
      segments={blocks.length === 0 ? [] : expandWorkout({ name: 'test', blocks }).segments}
    />,
  );
  return holder;
}

describe('the workout profile — #3666', () => {
  const holder = rendered([steady(600, 0.6), steady(1200, 0.9), steady(60, 1.6)]);
  const chart = holder.querySelector('[data-oyl-profile-chart]');

  it('is aria-hidden, and its numbers are HTML rather than SVG text', () => {
    expect(chart?.getAttribute('aria-hidden')).toBe('true');
    expect(holder.querySelector('svg text, svg title, svg desc, svg foreignObject')).toBeNull();
    const labels = [...holder.querySelectorAll('.oyl-profile-chart__label')].map(
      (label) => label.textContent,
    );
    expect(labels).toEqual(['50%', '100%', '150%', 'min', '0', '5', '10', '15', '20', '25', '30']);
  });

  it('names every zone it paints, by number and name (SC 1.4.1)', () => {
    const key = holder.querySelector('[data-oyl-zone-key="power"]');
    expect(key?.getAttribute('aria-label')).toBe('Power zones');
    expect([...(key?.querySelectorAll('li') ?? [])].map((zone) => zone.textContent)).toEqual([
      '2 Endurance',
      '3 Tempo',
      '7 Sprint',
    ]);
  });

  it('paints through classes only: no colour literal on any element', () => {
    const known = new Set(
      [...BLOCK_CHART_PAINTS, ...PROFILE_CHART_PAINTS].map(({ className }) => className),
    );
    for (const element of chart?.querySelectorAll('*') ?? []) {
      for (const { name, value } of element.attributes) {
        expect(colourLiteralIn(value), `<${element.tagName} ${name}>`).toBeUndefined();
      }
      if (element.tagName.toLowerCase() === 'path') {
        expect(known.has(element.getAttribute('class') ?? '')).toBe(true);
      }
    }
  });

  it('draws the frame of a workout with no blocks: rules, scale and axis', () => {
    const empty = rendered([]);
    expect(empty.querySelector('.oyl-block-chart__rule')).not.toBeNull();
    expect(empty.querySelectorAll('[class*="__band-"]')).toHaveLength(0);
    expect(empty.querySelector('[data-oyl-zone-key]')).toBeNull();
  });
});

describe('the paint table and theme.css say the same thing', () => {
  const css = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'design', 'theme.css'),
    'utf8',
  ).replaceAll(/\/\*[\s\S]*?\*\//g, '');
  const kebab = (camel: string): string =>
    camel.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
  const bodies = (className: string): readonly string[] =>
    [...css.matchAll(new RegExp(`(?:^|[{};])\\s*\\.${className}\\s*\\{([^{}]*)\\}`, 'g'))].map(
      ([, body]) => body ?? '',
    );

  for (const { className, token, property } of PROFILE_CHART_PAINTS) {
    it(`.${className} sets ${property} to the ${token} token, in one rule`, () => {
      const found = bodies(className);
      expect(found).toHaveLength(1);
      const colours = (found[0] ?? '')
        .split(';')
        .map((declaration) => declaration.trim().replaceAll(/\s+/g, ' '))
        .filter((declaration) => /^(fill|stroke|color|background):/.test(declaration));
      expect(colours.sort()).toEqual(
        (property === 'stroke'
          ? ['fill: none', `stroke: var(--oyl-color-${kebab(token)})`]
          : [`color: var(--oyl-color-${kebab(token)})`]
        ).sort(),
      );
    });
  }

  it('names no colour in any other .oyl-profile-chart rule', () => {
    const painted = new Set(PROFILE_CHART_PAINTS.map(({ className }) => className));
    const rules = [...css.matchAll(/([^{}]*\.oyl-profile-chart[^{}]*)\{([^{}]*)\}/g)];
    expect(rules.length).toBeGreaterThan(PROFILE_CHART_PAINTS.length);
    for (const [, selector = '', body = ''] of rules) {
      const own = selector.trim();
      if (painted.has(own.replace(/^\./, ''))) continue;
      expect(body, own).not.toMatch(/(^|;)\s*(fill|stroke|color|background)\s*:/);
    }
  });
});
