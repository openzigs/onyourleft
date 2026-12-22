// SPDX-License-Identifier: AGPL-3.0-or-later
// @vitest-environment jsdom

/**
 * A ride's workout-blocks chart as markup — #3670: hidden from assistive
 * technology, painted only through the classes `theme.css` declares, its
 * outlines cased in `surface`, and every zone it paints named.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { colourLiteralIn } from '../design/illustration/rules-testing';
import { BLOCK_CHART_PAINTS } from '../workouts/BlockChart';
import { FIXTURE_WORKOUT_THRESHOLD, SEVEN_BLOCKS } from './workout-blocks-fixture';
import WorkoutBlocksChart, { WORKOUT_BLOCKS_CHART_PAINTS } from './WorkoutBlocksChart';

function rendered(): HTMLElement {
  const holder = document.createElement('div');
  holder.innerHTML = renderToStaticMarkup(
    <WorkoutBlocksChart blocks={SEVEN_BLOCKS} threshold={FIXTURE_WORKOUT_THRESHOLD} />,
  );
  return holder;
}

describe('the workout-blocks chart — #3670', () => {
  const holder = rendered();
  const chart = holder.querySelector('[data-oyl-workout-blocks-chart]');

  it('is aria-hidden, and its numbers are HTML rather than SVG text', () => {
    expect(chart?.getAttribute('aria-hidden')).toBe('true');
    expect(holder.querySelector('svg text, svg title, svg desc, svg foreignObject')).toBeNull();
    expect(
      [...holder.querySelectorAll('.oyl-blocks-chart__number')].map((each) => each.textContent),
    ).toEqual(['1', '2', '3', '4', '5', '6', '7']);
  });

  it('draws every outline over a wider casing of surface, painted first', () => {
    const paths = [...holder.querySelectorAll('svg path')].map((path) =>
      path.getAttribute('class'),
    );
    const casing = paths.indexOf('oyl-blocks-chart__casing');
    expect(casing).toBeGreaterThan(-1);
    for (const outline of [
      'oyl-blocks-chart__plan',
      'oyl-blocks-chart__skipped',
      'oyl-blocks-chart__hold',
      'oyl-blocks-chart__chevron',
    ]) {
      expect(paths.indexOf(outline), outline).toBeGreaterThan(casing);
    }
    // And after every bar, so it lies over them.
    const lastBar = Math.max(
      ...paths.map((name, index) => (name?.startsWith('oyl-block-chart__band-') ? index : -1)),
    );
    expect(casing).toBeGreaterThan(lastBar);
    expect(
      WORKOUT_BLOCKS_CHART_PAINTS.find(({ className }) => className === 'oyl-blocks-chart__casing')
        ?.token,
    ).toBe('surface');
  });

  it('names every zone it paints, and says what each drawn shape means', () => {
    expect(
      [...(holder.querySelectorAll('[data-oyl-zone-key] li') ?? [])].map(
        (zone) => zone.textContent,
      ),
    ).toEqual(['2 Endurance', '3 Tempo', '4 Threshold']);
    expect(chart?.textContent).toContain(
      'Hatched: cut short. Dashed outline: skipped. Chevron: the trainer was eased when your cadence fell. Dotted top: a heart-rate hold, drawn at its starting target.',
    );
  });

  it('paints through classes only: no colour literal, and every path class is declared', () => {
    const known = new Set(
      [...BLOCK_CHART_PAINTS, ...WORKOUT_BLOCKS_CHART_PAINTS].map(({ className }) => className),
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

  for (const { className, token, property } of WORKOUT_BLOCKS_CHART_PAINTS) {
    it(`.${className} sets ${property} to the ${token} token, in one rule`, () => {
      const found = bodies(className);
      expect(found).toHaveLength(1);
      const colours = (found[0] ?? '')
        .split(';')
        .map((declaration) => declaration.trim().replaceAll(/\s+/g, ' '))
        .filter((declaration) => /^(fill|stroke|color):/.test(declaration));
      expect(colours.sort()).toEqual(
        (property === 'stroke'
          ? ['fill: none', `stroke: var(--oyl-color-${kebab(token)})`]
          : [`color: var(--oyl-color-${kebab(token)})`]
        ).sort(),
      );
    });
  }

  it('names every .oyl-blocks-chart__ class that sets a stroke in the table', () => {
    const stroked = new Set(
      [...css.matchAll(/\.(oyl-blocks-chart__[a-z-]+)\s*\{[^{}]*\bstroke:/g)].map(
        ([, name]) => name,
      ),
    );
    expect(stroked).toEqual(
      new Set(
        WORKOUT_BLOCKS_CHART_PAINTS.filter(({ property }) => property === 'stroke').map(
          ({ className }) => className,
        ),
      ),
    );
  });
});
