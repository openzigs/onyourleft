// SPDX-License-Identifier: AGPL-3.0-or-later

/** What `bare-trees.ts` says of a broadleaf in winter — #4860. */

import { describe, expect, it } from 'vitest';

import {
  BARE_COMMON_GLSL,
  BARE_LOOKS,
  BARE_SHADE,
  BARE_SPECIES,
  bareSpeciesOf,
  bareWearOf,
  cardsLast,
  crownDrawn,
  crownFromSides,
  crownSide,
  CROWN_SIDES,
  LEAF_FALL_GLSL,
  leavesIn,
  lightTreesOf,
  shadeOfBare,
  TWIG_CARDS,
  twigCard,
  twigLevels,
  TWIG_CARD_PIXELS,
} from './bare-trees';
import { glslFunction } from './glsl-testing';
import { SCENERY_SPECIES } from './scenery-plan';
import { natureOn, type CalendarDay } from './season';

/** A route in the middle north through the year. */
const on = (month: number, day: number): CalendarDay => ({ year: 2026, month, day });
const leavesOn = (month: number, day: number) => leavesIn(natureOn(on(month, day), 'north', 51.5));

describe('the leaves through the year', () => {
  it('is in full leaf from April to the first of November, and bare from mid December to March', () => {
    for (const [month, day] of [
      [4, 10],
      [7, 15],
      [10, 20],
      [11, 1],
    ] as const) {
      expect(leavesOn(month, day).bare, `${String(month)}-${String(day)}`).toBe(0);
    }
    for (const [month, day] of [
      [12, 15],
      [1, 15],
      [2, 20],
    ] as const) {
      expect(leavesOn(month, day).bare, `${String(month)}-${String(day)}`).toBe(1);
    }
  });

  it('thins them a little more each day of late autumn, and never at a step', () => {
    let [last, between] = [0, 0];
    for (let day = 1; day <= 45; day += 1) {
      const { bare } = leavesIn(
        natureOn(day <= 30 ? on(11, day) : on(12, day - 30), 'north', 51.5),
      );
      expect(bare).toBeGreaterThanOrEqual(last);
      expect(bare - last).toBeLessThan(0.12);
      if (bare > 0.05 && bare < 0.95) between += 1;
      last = bare;
    }
    expect(last).toBe(1);
    expect(between).toBeGreaterThan(10);
  });

  it('brings them back in spring, green', () => {
    const spring = leavesOn(3, 18);
    expect(spring.bare).toBeGreaterThan(0);
    expect(spring.bare).toBeLessThan(1);
    expect(spring.turned).toBe(0);
  });

  it('holds the last leaves of autumn at the colour they turned, as they fall', () => {
    // `season.ts`' own autumn is all but over by then.
    const nature = natureOn(on(11, 26), 'north', 51.5);
    expect(nature.autumn).toBeLessThan(0.5);
    expect(leavesIn(nature).turned).toBeGreaterThan(nature.autumn + 0.2);
  });

  it('are lit by the light stored for them up to a quarter from leaf or from bare, and by none between — #4846', () => {
    for (const [bare, trees] of [
      [0, 'leaf'],
      [0.25, 'leaf'],
      [0.26, undefined],
      [0.5, undefined],
      [0.74, undefined],
      [0.75, 'bare'],
      [1, 'bare'],
    ] as const) {
      expect(lightTreesOf(bare), String(bare)).toBe(trees);
    }
  });

  it('holds it through December in the south, where some are up until January, and never turns one green — #4886', () => {
    // Days past the first of November, to the end of the next March.
    const dayAfter = (days: number): CalendarDay => {
      const date = new Date(Date.UTC(2026, 10, 1 + days));
      return {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        day: date.getUTCDate(),
      };
    };
    for (const latitude of [26, 28, 30, 34, 40, 51.5]) {
      const autumn = natureOn(on(11, 11), 'north', latitude).autumn;
      expect(autumn).toBeGreaterThan(0.1);
      const midwinter = 80;
      let last = Number.NaN;
      for (let days = 10; days < 150; days += 1) {
        const { bare, turned } = leavesIn(natureOn(dayAfter(days), 'north', latitude));
        const named = `${String(latitude)}° on day ${String(days)}`;
        if (days <= midwinter) expect(turned, named).toBeCloseTo(autumn, 9);
        // The first new leaf is a green one.
        else if (days > midwinter + 8) expect(turned, named).toBe(0);
        // What does change, does so while next to nothing is up to be seen.
        else if (latitude >= 30) expect(bare, named).toBe(1);
        if (days > 10) expect(Math.abs(turned - last), named).toBeLessThan(0.1);
        last = turned;
      }
    }
    // Not vacuous: at 30 degrees there are leaves up at Christmas, and at 51.5 none.
    const upAtChristmas = (latitude: number): number =>
      1 - leavesIn(natureOn(on(12, 25), 'north', latitude)).bare;
    expect(upAtChristmas(30)).toBeGreaterThan(0.1);
    expect(upAtChristmas(51.5)).toBe(0);
    // And half a year on, south of the line.
    expect(leavesIn(natureOn(on(6, 25), 'south', 30)).turned).toBeGreaterThan(0.2);
    expect(leavesIn(natureOn(on(8, 15), 'south', 30)).turned).toBe(0);
  });

  it('leaves a summer route’s, and one with no season, alone', () => {
    expect(leavesIn({ autumn: 0, winter: 0 })).toEqual({ bare: 0, turned: 0 });
    expect(leavesIn({ autumn: 0.7, winter: 0 })).toEqual({ bare: 0, turned: 0.7 });
  });
});

describe('which plants shed', () => {
  it('is every broadleaf tree the world plants, and the thorn, and nothing evergreen', () => {
    for (const species of SCENERY_SPECIES) {
      for (const shape of species.shapes) {
        const sheds = species.kind === 'tree-broadleaf' || species.id === 'thorn';
        // A broadleaf grown in code is drawn by nothing a setting plants.
        if (species.kind === 'tree-broadleaf' && bareSpeciesOf(shape) === undefined) {
          expect(species.making, species.id).toBe('grown');
          continue;
        }
        expect(bareWearOf(shape) !== undefined, shape).toBe(sheds);
      }
    }
    expect(BARE_SPECIES.length).toBe(5);
    expect(bareWearOf('a shape of no species')).toBeUndefined();
  });

  it('gives a tree its own species’ twigs', () => {
    expect(bareWearOf('generated_birch_b')).toBe(BARE_LOOKS.birch);
    expect(bareSpeciesOf('generated_fir_a')).toBeUndefined();
  });
});

describe('the shader’s arithmetic', () => {
  const bareAt = glslFunction(BARE_COMMON_GLSL, 'oylBareAt');
  const falls = glslFunction(LEAF_FALL_GLSL, 'oylLeafFalls');

  it('drops a share of the leaves, by the piece, and all or none at the ends', () => {
    let fallen = 0;
    for (let at = 0; at < 2_000; at += 1) {
      const place = [at * 0.061, (at % 37) * 0.07, (at % 11) * 0.09] as const;
      const when = falls(place, 0.06) as number;
      expect(when).toBeGreaterThanOrEqual(0);
      expect(when).toBeLessThan(1);
      if (when < 0.4) fallen += 1;
    }
    expect(fallen / 2_000).toBeGreaterThan(0.35);
    expect(fallen / 2_000).toBeLessThan(0.45);
  });

  it('sheds one tree a little before the next, and has them all whole at 0 and bare at 1', () => {
    const half = new Set<number>();
    for (let at = 0; at < 200; at += 1) {
      const [x, z] = [at * 7.3, at * -11.9];
      expect(bareAt(x, z, 0)).toBe(0);
      expect(bareAt(x, z, 1)).toBeCloseTo(1, 9);
      const share = bareAt(x, z, 0.5) as number;
      expect(share).toBeGreaterThanOrEqual(0.3);
      expect(share).toBeLessThanOrEqual(0.7);
      half.add(Math.round(share * 20));
    }
    expect(half.size).toBeGreaterThan(5);
  });
});

describe('the twig card', () => {
  it('covers a small part of itself, the same at every size', () => {
    const mean = ({ texels }: { readonly texels: Uint8Array }): number =>
      texels.reduce((sum, texel) => sum + texel, 0) / texels.length / 255;
    const sizes = twigCard();
    expect(sizes.map(({ side }) => side)).toEqual([256, 128, 64, 32, 16, 8, 4, 2, 1]);
    expect(sizes[0]?.side).toBe(TWIG_CARD_PIXELS);
    const whole = mean(sizes[0] as (typeof sizes)[number]);
    expect(whole).toBeGreaterThan(0.04);
    expect(whole).toBeLessThan(0.3);
    for (const size of sizes) expect(mean(size)).toBeCloseTo(whole, 1);
    // The meshes' own: whole as it is, and denser from afar.
    const [near, , , , far] = twigLevels();
    expect(near?.texels).toEqual(sizes[0]?.texels);
    expect(mean(far as (typeof sizes)[number])).toBeGreaterThan(whole * 1.5);
  });

  it('grows from the middle of its foot', () => {
    const [whole] = twigCard();
    const foot = whole?.texels.subarray(-TWIG_CARD_PIXELS) ?? [];
    const inked = [...foot].flatMap((texel, column) => (texel > 0 ? [column] : []));
    expect(inked.length).toBeGreaterThan(0);
    for (const column of inked) expect(Math.abs(column - TWIG_CARD_PIXELS / 2)).toBeLessThan(6);
  });
});

it('thins a crown’s shade with its leaves', () => {
  expect(shadeOfBare(0)).toBe(1);
  expect(shadeOfBare(0.5)).toBeCloseTo((1 + BARE_SHADE) / 2);
  expect(shadeOfBare(1)).toBeCloseTo(BARE_SHADE);
});

describe('the cards a bare crown is drawn from', () => {
  /** A stem's triangles between the cards of a crown, each card two triangles over four vertices. */
  const CARDS = 200;
  const tree = (): Uint16Array => {
    const stem = [0, 1, 2];
    const cards = Array.from({ length: CARDS }, (_, at) => {
      const foot = 3 + at * 4;
      return [foot, foot + 1, foot + 2, foot, foot + 2, foot + 3];
    });
    return Uint16Array.from([...cards.slice(0, 90).flat(), ...stem, ...cards.slice(90).flat()]);
  };
  const triangles = (indices: Uint16Array): string[] =>
    Array.from({ length: indices.length / 3 }, (_, at) =>
      indices.subarray(at * 3, at * 3 + 3).join(),
    );

  it('puts the wood first and keeps every triangle and its winding', () => {
    const indices = tree();
    const start = cardsLast(indices, (vertex) => vertex > 2);
    expect(start).toBe(3);
    expect([...indices.subarray(0, 3)]).toEqual([0, 1, 2]);
    expect(triangles(indices).toSorted()).toEqual(triangles(tree()).toSorted());
  });

  it('leaves out whole cards, from all over the crown and not from an end of it', () => {
    const indices = tree();
    const start = cardsLast(indices, (vertex) => vertex > 2);
    const kept = indices.subarray(start, start + crownDrawn(indices.length - start, 1));
    const cards = [...kept].map((vertex) => Math.floor((vertex - 3) / 4));
    // Both triangles of each: two of a card's four corners are in both.
    for (const card of new Set(cards))
      expect(cards.filter((each) => each === card)).toHaveLength(6);
    expect(new Set(cards).size).toBe(CARDS * TWIG_CARDS);
    for (let quarter = 0; quarter < 4; quarter += 1) {
      const here = [...new Set(cards)].filter((card) => Math.floor(card / (CARDS / 4)) === quarter);
      expect(here.length / (CARDS / 4)).toBeGreaterThan(TWIG_CARDS - 0.2);
      expect(here.length / (CARDS / 4)).toBeLessThan(TWIG_CARDS + 0.2);
    }
  });

  it('draws all of them in leaf, and fewer as the leaves come down', () => {
    const count = CARDS * 6;
    expect(crownDrawn(count, 0)).toBe(count);
    expect(crownDrawn(count, 0.5)).toBe(count * (1 - (1 - TWIG_CARDS) / 2));
    expect(crownDrawn(count, 1)).toBe(count * TWIG_CARDS);
    // Never part of a triangle.
    for (const bare of [0.1, 0.37, 0.9]) expect(crownDrawn(303, bare) % 3).toBe(0);
  });
});

describe('the order a crown in leaf is drawn in — #4931', () => {
  /** A ring of leaf triangles round a trunk, and one of wood among them. */
  const RING = 40;
  const positions: number[] = [0, 0, 0, 0, 1, 0, 0.1, 0, 0];
  for (let leaf = 0; leaf < RING; leaf += 1) {
    const turn = (leaf / RING) * 2 * Math.PI;
    for (const up of [0, 1, 2]) positions.push(5 * Math.cos(turn), up, 5 * Math.sin(turn));
  }
  const indices = Uint16Array.from(
    { length: (RING + 1) * 3 },
    (_, at) => (at + 60) % (3 * RING + 3),
  );
  const isLeaf = (vertex: number): boolean => vertex > 2;
  const triangles = (of: ArrayLike<number>): string[] =>
    Array.from({ length: of.length / 3 }, (_, at) =>
      [of[at * 3], of[at * 3 + 1], of[at * 3 + 2]].join(),
    );

  it('draws the same triangles from every side, the wood after the leaves', () => {
    const sides = crownFromSides(indices, isLeaf, positions);
    expect(sides).toHaveLength(CROWN_SIDES);
    for (const side of sides) {
      expect(side).toBeInstanceOf(Uint16Array);
      expect(triangles(side).toSorted()).toEqual(triangles(indices).toSorted());
      expect([...side.slice(-3)]).toEqual([0, 1, 2]);
    }
  });

  it('puts first the leaves on the side a camera out there is on, the furthest out before the next', () => {
    const sides = crownFromSides(indices, isLeaf, positions);
    for (const [x, z] of [
      [9, 2],
      [-1, 8],
      [-7, -3],
      [2, -6],
    ] as const) {
      const order = sides[crownSide(x, z)] ?? new Uint16Array();
      // The quarter turn the camera is in, as a direction.
      const [ax, az] = Math.abs(x) > Math.abs(z) ? [Math.sign(x), 0] : [0, Math.sign(z)];
      const out = Array.from({ length: RING }, (_, at) => {
        const vertex = order[at * 3] ?? NaN;
        return (positions[vertex * 3] ?? NaN) * ax + (positions[vertex * 3 + 2] ?? NaN) * az;
      });
      expect(out[0]).toBeCloseTo(5);
      expect(out.at(-1)).toBeCloseTo(-5);
      out.forEach((each, at) => {
        expect(each).toBeLessThanOrEqual((out[at - 1] ?? Infinity) + 1e-4);
      });
    }
  });
});
