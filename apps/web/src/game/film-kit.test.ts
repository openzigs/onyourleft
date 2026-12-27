// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #4971: which part of a helmet its band is painted on, and that the film's
 * kit is the darker green it is meant to be. That it is the woman rider's own
 * helmet, and in no build but the film's, is `realistic-textures.test.ts`'s,
 * off the committed model.
 */

import { describe, expect, it } from 'vitest';

import { KIT_PALETTE } from './bicycle';
import { FILM_KIT, helmetBand } from './film-kit';

type Corner = readonly [x: number, y: number, z: number];
const WHITE: Corner = [0.86, 0.86, 0.86];
const DARK: Corner = [0.02, 0.02, 0.02];
const ROUND = 8;

/** A corner of a dome, `ring` rings down from its crown. */
const on = (ring: number, segment: number): Corner => {
  const [down, around] = [(ring * Math.PI) / 6, (2 * Math.PI * segment) / ROUND];
  return [Math.sin(down) * Math.cos(around), Math.cos(down), Math.sin(down) * Math.sin(around)];
};

/** Facets as the rider's model has them: four vertices of each one's own, in two triangles. */
function model(facets: readonly { readonly corners: readonly Corner[]; colour: Corner }[]) {
  return {
    positions: facets.flatMap(({ corners }) => corners.flat()),
    colours: facets.flatMap(({ corners, colour }) => corners.flatMap(() => colour)),
    index: facets.flatMap((_, at) => [0, 1, 2, 0, 2, 3].map((each) => at * 4 + each)),
  };
}

/** Three rings of eight, with a strap hanging off the rim. */
const DOME = model([
  ...[0, 1, 2].flatMap((ring) =>
    Array.from({ length: ROUND }, (_, segment) => ({
      corners: [
        on(ring, segment),
        on(ring + 1, segment),
        on(ring + 1, segment + 1),
        on(ring, segment + 1),
      ],
      colour: WHITE,
    })),
  ),
  { corners: [on(3, 0), [1, -1, 0], [1.1, -1, 0], [1.1, 0, 0]], colour: DARK },
]);

const linear = (channel: number): number => ((channel / 255 + 0.055) / 1.055) ** 2.4;
const light = (hex: number): number =>
  0.2126 * linear((hex >> 16) & 255) +
  0.7152 * linear((hex >> 8) & 255) +
  0.0722 * linear(hex & 255);

describe('the band round the film rider’s helmet — #4971', () => {
  it('is the whole of the lowest ring of the shell, and nothing above it or hanging from it', () => {
    const band = helmetBand(DOME.positions, DOME.colours, DOME.index);
    const lowest = Array.from({ length: ROUND * 4 }, (_, at) => 2 * ROUND * 4 + at);
    expect([...band].sort((a, b) => a - b)).toEqual(lowest);
  });
});

describe('the film rider’s colours — #4971', () => {
  it('are green, every one, and the jersey darker than any the app offers in green', () => {
    for (const hex of Object.values(FILM_KIT)) {
      const [red, green, blue] = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255] as const;
      expect(green).toBeGreaterThan(1.5 * Math.max(red, blue));
    }
    expect(light(FILM_KIT.jersey)).toBeLessThan(0.5 * light(KIT_PALETTE.green.kit.jersey));
  });
});
