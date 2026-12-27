// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The land on the horizon — #4643. The picture is read back as the shader
 * reads it, the map's shares off a mask that answers by where it is asked, and
 * the colours against the ground they are a share of.
 */

import { describe, expect, it } from 'vitest';

import { leavesIn, type Leaves } from './bare-trees';
import { farAirShare } from './far-air';
import {
  HILLS_FOOT_DEGREES,
  HILLS_LAND_LATTICE_METRES,
  HILLS_MIST_GLSL,
  HILLS_PICTURE_HEIGHT,
  HILLS_PICTURE_WIDTH,
  HILLS_RIDGES,
  HILLS_TOP_DEGREES,
  HILLS_UNMAPPED,
  hillColours,
  hillsFragmentGlsl,
  hillsHaze,
  hillsLand,
  hillsPicture,
  hillsPictureBytes,
  NEAR_RIDGE_METRES,
  ridgeCrest,
  type HillColour,
} from './far-hills';
import { HORIZON_SEGMENTS, TERRAIN_COLUMN_OFFSETS } from './landform';
import { NO_LAND_CLASS, type LandClass, type LandClassMask } from './land-class';
import { REALISTIC_HORIZON_HAZE_SHARE, REALISTIC_SKYLINE_DEGREES } from './realistic-light';
import { REALISTIC_FAR_HILLS_BYTES } from './realistic-budget';
import { pixelAcross } from './realistic-look';
import { northRoute } from './route-fixtures-testing';
import { natureOn } from './season';
import { snowLine, snowPatch } from './snow-patches';
import { weathersRidden } from './testing/weathers';
import { grassInSeason, worldStyle } from './world';

const RED = 0;
const GREEN = 1;
const BLUE = 2;
const ALPHA = 3;

const picture = hillsPicture();

function texel(column: number, row: number, channel: number): number {
  return picture.data[(row * picture.width + column) * 4 + channel] as number;
}

const rowAt = (degrees: number): number =>
  Math.floor(
    ((degrees + HILLS_FOOT_DEGREES) / (HILLS_TOP_DEGREES + HILLS_FOOT_DEGREES)) *
      HILLS_PICTURE_HEIGHT,
  );

/** A mask that answers by where it is asked, and counts the asking. */
function landOf(classAt: (x: number, z: number) => LandClass): LandClassMask & { asked: number } {
  const mask = {
    ...NO_LAND_CLASS,
    bytes: 1,
    asked: 0,
    covered: () => true,
    classAt(x: number, z: number) {
      mask.asked += 1;
      return classAt(x, z);
    },
  };
  return mask;
}

const mean = (values: Iterable<number>): number => {
  let sum = 0;
  let count = 0;
  for (const value of values) {
    sum += value;
    count += 1;
  }
  return sum / count;
};

describe('the far hills’ picture — #4643', () => {
  it('is the size it says, and fits its own ceiling', () => {
    expect(picture.data.length).toBe(HILLS_PICTURE_WIDTH * HILLS_PICTURE_HEIGHT * 4);
    expect(hillsPictureBytes()).toBeLessThanOrEqual(REALISTIC_FAR_HILLS_BYTES);
    // Painted once: every view of a ride is handed the same one.
    expect(hillsPicture()).toBe(picture);
  });

  it('meets itself where it wraps, on every row and in every channel', () => {
    // Between its last column and its first there is no more of a step than
    // there is between any two others: a seam would stand on the horizon as a
    // straight upright line.
    for (const channel of [RED, GREEN, BLUE, ALPHA]) {
      const step = (from: number, to: number): number =>
        mean(
          Array.from({ length: HILLS_PICTURE_HEIGHT }, (_, row) =>
            Math.abs(texel(from, row, channel) - texel(to, row, channel)),
          ),
        );
      const within = Array.from({ length: HILLS_PICTURE_WIDTH - 1 }, (_, at) => step(at, at + 1));
      expect(step(HILLS_PICTURE_WIDTH - 1, 0), String(channel)).toBeLessThanOrEqual(
        Math.max(...within),
      );
    }
  });

  it('turns a third of wood on the map into a third of wood on the hills', () => {
    // The shader draws a wood where green is over one less the share. So for
    // any share, that share of the picture must be over it.
    for (const share of [0.1, 0.34, 0.7]) {
      let over = 0;
      for (let at = GREEN; at < picture.data.length; at += 4) {
        if ((picture.data[at] as number) / 255 > 1 - share) over += 1;
      }
      expect(over / (picture.data.length / 4), String(share)).toBeCloseTo(share, 1);
    }
  });

  it('stands ridge behind ridge: the nearer the lower, the clearer, and none cut off by the sky', () => {
    const heights = HILLS_RIDGES.map((_, ridge) =>
      Array.from({ length: 512 }, (_unused, at) => ridgeCrest(ridge, at / 512)),
    );
    // Everything but the far ridge ends under the lowest crest the realistic
    // ring ever has, so its own outline is seen against the ridge behind it.
    for (const ridge of heights.slice(1)) {
      expect(Math.max(...ridge)).toBeLessThanOrEqual(REALISTIC_SKYLINE_DEGREES);
      expect(Math.min(...ridge)).toBeGreaterThan(0);
    }
    // Each is hazier than the one before it: read up a column, the picture
    // goes further off and never comes back but by the mist at a ridge's foot.
    const hazeAt = (degrees: number): number =>
      mean(Array.from({ length: HILLS_PICTURE_WIDTH }, (_, at) => texel(at, rowAt(degrees), BLUE)));
    const climbing = [0.3, 1.2, 2.2, 3.2, 4.8, 6.5].map(hazeAt);
    expect(climbing).toEqual([...climbing].sort((a, b) => a - b));
    expect(climbing[0]).toBeLessThan(0.2 * 255);
    // The far ridge's top is as hazy as the ring always was (#544).
    expect(hazeAt(7)).toBe(255);
  });

  it('has fields that differ from each other, and slopes that lie both ways', () => {
    const tones = Array.from({ length: 256 }, (_, at) => texel(at * 8, rowAt(1), RED));
    expect(Math.min(...tones)).toBeLessThan(64);
    expect(Math.max(...tones)).toBeGreaterThan(192);
    const lies = Array.from({ length: 256 }, (_, at) => texel(at * 8, rowAt(5.5), ALPHA));
    expect(Math.min(...lies)).toBeLessThan(110);
    expect(Math.max(...lies)).toBeGreaterThan(146);
  });
});

describe('what the map says of the hills each way — #4643', () => {
  it('is the unmapped country all round on a ride with no map data', () => {
    const { woods, fields } = hillsLand(NO_LAND_CLASS, 0, 0, HORIZON_SEGMENTS);
    expect(woods.length).toBe(HORIZON_SEGMENTS);
    for (const wood of woods) expect(wood).toBeCloseTo(HILLS_UNMAPPED.woods, 6);
    for (const field of fields) expect(field).toBeCloseTo(HILLS_UNMAPPED.fields, 6);
  });

  it('puts the woods the way the woods are, and the fields the way the fields are', () => {
    // Wood to the east (+x), farmland to the west.
    const land = landOf((x) => (x > 0 ? 'wood' : 'farmland'));
    const { woods, fields } = hillsLand(land, 0, 0, HORIZON_SEGMENTS);
    const east = 0;
    const west = HORIZON_SEGMENTS / 2;
    expect(woods[east]).toBeGreaterThan(0.8);
    expect(woods[west]).toBeLessThan(0.2);
    expect(fields[west]).toBeGreaterThan(0.8);
    expect(fields[east]).toBeLessThan(0.2);
  });

  it('counts water for nothing, rather than for bare ground', () => {
    const { woods } = hillsLand(
      landOf(() => 'water'),
      0,
      0,
      HORIZON_SEGMENTS,
    );
    for (const wood of woods) expect(wood).toBeCloseTo(HILLS_UNMAPPED.woods, 6);
  });

  it('keeps the country the map was kept out of as it was, for a map taken up mid-ride (#4408)', () => {
    // Wood everywhere, and nothing covered within half a kilometre of the rider.
    const land = {
      ...landOf((x) => (x > 500 ? 'wood' : 'unknown')),
      covered: (x: number) => x > 500,
    };
    const at = (x: number): number => hillsLand(land, x, 0, HORIZON_SEGMENTS).woods[0] as number;
    expect(at(0)).toBeCloseTo(HILLS_UNMAPPED.woods, 6);
    expect(at(390)).toBeCloseTo(HILLS_UNMAPPED.woods, 6);
    // It comes in as they ride out of it, over a lattice's length.
    expect(at(500)).toBeGreaterThan(at(410));
    expect(at(700)).toBeGreaterThan(0.8);
  });

  it('never steps as the rider moves: a metre changes a line by a two-hundredth at the most', () => {
    // A map as sharp as one can be: strips of wood and field 40 m wide.
    const land = landOf((x) => (Math.floor(x / 40) % 2 === 0 ? 'wood' : 'farmland'));
    let before = hillsLand(land, -300, 17, HORIZON_SEGMENTS);
    for (let x = -299; x <= 300; x += 1) {
      const now = hillsLand(land, x, 17, HORIZON_SEGMENTS);
      now.woods.forEach((wood, segment) => {
        expect(Math.abs(wood - (before.woods[segment] as number))).toBeLessThanOrEqual(
          1 / HILLS_LAND_LATTICE_METRES + 1e-6,
        );
      });
      before = now;
    }
  });

  it('reads the map only when the rider crosses into another square of the lattice', () => {
    const land = landOf(() => 'wood');
    hillsLand(land, 10, 10, HORIZON_SEGMENTS);
    const first = land.asked;
    expect(first).toBeGreaterThan(0);
    for (let x = 11; x < 190; x += 1) hillsLand(land, x, 10, HORIZON_SEGMENTS);
    expect(land.asked).toBe(first);
    hillsLand(land, 210, 10, HORIZON_SEGMENTS);
    // Two new places of four.
    expect(land.asked).toBe(first * 1.5);
  });
});

describe('the far hills’ colours — #4643', () => {
  const green: HillColour = [0.12, 0.2, 0.06];
  const snow: HillColour = [0.8, 0.82, 0.86];
  const inLeaf: Leaves = { bare: 0, turned: 0 };
  const luma = (colour: HillColour): number =>
    0.2126 * colour[0] + 0.7152 * colour[1] + 0.0722 * colour[2];

  it('are the ground’s own, a ripe field over it and a green one and a wood under it', () => {
    const { ground, pale, deep, wood } = hillColours(green, green, 0, inLeaf, 0);
    expect(ground).toEqual(green);
    expect(luma(pale)).toBeGreaterThan(luma(ground));
    expect(luma(deep)).toBeLessThan(luma(ground));
    expect(luma(wood)).toBeLessThan(luma(deep));
  });

  it('go down with the light: half the ground is half of every colour', () => {
    const half = (colour: HillColour): HillColour => [colour[0] / 2, colour[1] / 2, colour[2] / 2];
    const leaves = { bare: 0.3, turned: 0.4 };
    const day = hillColours(green, green, 0.4, leaves, 0);
    const dusk = hillColours(half(green), half(green), 0.4, leaves, 0);
    for (const key of ['ground', 'pale', 'deep', 'wood', 'rock'] as const) {
      half(day[key]).forEach((channel, at) => expect(dusk[key][at]).toBeCloseTo(channel, 9));
    }
  });

  it('turn the woods from green to brown as the leaves do', () => {
    const summer = hillColours(green, green, 0, inLeaf, 0).wood;
    // By the leaves alone: the calendar's autumn is the fields' (#4837).
    expect(hillColours(green, green, 1, inLeaf, 0).wood).toEqual(summer);
    const autumn = hillColours(green, green, 0, { bare: 0, turned: 1 }, 0).wood;
    expect(summer[0]).toBeLessThan(summer[1]);
    expect(autumn[0]).toBeGreaterThan(autumn[1] * 0.75);
    expect(autumn[0] / autumn[1]).toBeGreaterThan(summer[0] / summer[1]);
  });

  it('has no hill in leaf behind bare trees, nor in summer’s behind turned ones, on any day at any latitude — #4837', () => {
    /** `colour`, sRGB in one number, as three linear channels. */
    const linear = (colour: number): HillColour => {
      const channel = (shift: number): number => {
        const value = ((colour >> shift) & 0xff) / 255;
        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
      };
      return [channel(16), channel(8), channel(0)];
    };
    /** How far green leads the red of it: over 1 in leaf. */
    const greenOf = (colour: HillColour): number => colour[1] / colour[0];
    let [bareDays, heldDays] = [0, 0];
    for (const latitude of [0, 24, 27, 30, 33, 36, 40, 51.5, 61, 70]) {
      const { groundColour } = worldStyle(northRoute(3_000, () => 10, { latitude }));
      const july = linear(groundColour);
      const summer = greenOf(hillColours(july, july, 0, inLeaf, 0).wood) / greenOf(july);
      for (const hemisphere of ['north', 'south'] as const) {
        for (let month = 1; month <= 12; month += 1) {
          for (let day = 1; day <= 28; day += 3) {
            const nature = natureOn({ year: 2026, month, day }, hemisphere, latitude);
            // The trees beside the road, as the renderer is told of them.
            const leaves = leavesIn(nature);
            const grass = linear(grassInSeason(groundColour, nature.autumn, leaves.bare));
            const { wood } = hillColours(grass, grass, nature.autumn, leaves, 0);
            const said = `${hemisphere} ${String(latitude)} on ${String(month)}-${String(day)}`;
            if (leaves.bare === 1) {
              bareDays += 1;
              // Bark and twigs: no green in it, and darker than the grass before it.
              expect(greenOf(wood), said).toBeLessThan(1.03);
              expect(luma(wood), said).toBeLessThan(0.6 * luma(grass));
            } else if (leaves.turned > 0.1 || leaves.bare > 0.1) {
              if (nature.autumn < 0.05 && leaves.turned > 0.1) heldDays += 1;
              expect(greenOf(wood) / greenOf(grass), said).toBeLessThan(0.97 * summer);
            } else if (leaves.turned === 0 && leaves.bare === 0) {
              expect(greenOf(wood) / greenOf(grass), said).toBeCloseTo(summer, 9);
            }
          }
        }
      }
    }
    // Not vacuous: winters, and the days when leaves are up and brown with autumn over.
    expect(bareDays).toBeGreaterThan(300);
    expect(heldDays).toBeGreaterThan(10);
  });

  it('are the snow’s white under snow, with the woods still dark on it', () => {
    const { ground, pale, deep, wood } = hillColours(green, snow, 0, { bare: 1, turned: 0 }, 1);
    expect(ground).toEqual(snow);
    pale.forEach((channel, at) => expect(channel).toBeCloseTo(snow[at] as number, 9));
    expect(luma(deep)).toBeGreaterThan(0.8 * luma(snow));
    expect(luma(wood)).toBeLessThan(0.55 * luma(snow));
  });
});

describe('how the far hills are drawn — #4643', () => {
  it('reads the picture twice at the most, and cuts out nothing under the crest (#544)', () => {
    const glsl = hillsFragmentGlsl(1_600);
    expect(glsl.match(/texture2D/g)).toHaveLength(2);
    // The one place the alpha is written takes trees that are never under
    // nought from a height that is at or under nought at the crest and below
    // it, plus one: so it is 1 there, whatever the picture holds.
    expect(glsl.match(/diffuseColor\.a =/g)).toHaveLength(1);
    expect(glsl).toMatch(/clamp\( \( oylTrees - oylOver \) \/ max\( .*\) \+ 1\.0, 0\.0, 1\.0 \)/);
  });
});

describe('the haze over the far hills — #4643', () => {
  it('is at their foot what the last of the ground has, so no strip lies between the two', () => {
    const last = TERRAIN_COLUMN_OFFSETS.at(-1) as number;
    for (const { name, density } of weathersRidden()) {
      for (const valley of [1, 1.25]) {
        const { near } = hillsHaze(density, valley, REALISTIC_HORIZON_HAZE_SHARE);
        expect(near, name).toBeCloseTo(farAirShare(density, last, valley), 12);
      }
    }
  });

  it('climbs from the nearest ridge to the far one in every weather, and never hides the nearest', () => {
    for (const { name, density } of weathersRidden()) {
      const { near, far } = hillsHaze(density, 1, REALISTIC_HORIZON_HAZE_SHARE);
      expect(far, name).toBeGreaterThan(near + 0.02);
      expect(far, name).toBeGreaterThanOrEqual(REALISTIC_HORIZON_HAZE_SHARE);
      expect(far, name).toBeLessThan(1);
    }
  });

  it('is laid on at one place more, on the screen’s own scale as the ground’s fog is, and never over open water', () => {
    const glsl = hillsFragmentGlsl(1_600);
    expect(glsl).toContain(
      'oylHillMist = oylHillHaze.x * ( 1.0 - oylPicture.b ) * ( 1.0 - vOylHillLand.z );',
    );
    expect(HILLS_MIST_GLSL).toContain('oylHillMist );');
  });

  it('is thicker up the nearest ridge than at its foot, so no wood on it is as dark as the ground (#544)', () => {
    const near = HILLS_RIDGES.length - 1;
    let read = 0;
    for (let column = 0; column < HILLS_PICTURE_WIDTH; column += 16) {
      const top = ridgeCrest(near, (column + 0.5) / HILLS_PICTURE_WIDTH);
      if (top < 0.6) continue;
      read += 1;
      const foot = texel(column, rowAt(-0.5), BLUE);
      expect(foot).toBeGreaterThanOrEqual(40);
      expect(texel(column, rowAt(top - 0.2), BLUE)).toBeGreaterThan(foot + 5);
    }
    expect(read).toBeGreaterThan(50);
  });

  it('has land in the picture under the eye’s level, where a brow lets the rider see it', () => {
    const { data, width, height } = hillsPicture();
    const rows = Math.floor(
      (HILLS_FOOT_DEGREES / (HILLS_TOP_DEGREES + HILLS_FOOT_DEGREES)) * height,
    );
    const tones = new Set<number>();
    for (let at = 0; at < rows * width * 4; at += 4) tones.add(data[at] as number);
    expect(rows).toBeGreaterThan(10);
    expect(tones.size).toBeGreaterThan(50);
    // And all of it the nearest ridge's: a little over nought at the foot of it.
    let deepest = 0;
    for (let at = 2; at < rows * width * 4; at += 4)
      deepest = Math.max(deepest, data[at] as number);
    expect(deepest).toBeLessThan(0.17 * 255);
  });
});

describe('part snow on the far hills — #4643, #4759', () => {
  it('is the even cover the patches on the ground have run into where the hills begin', () => {
    // Level ground at the hills' foot, seen by a rider on a tablet: whether a
    // place there would be a white patch or a bare one, it is drawn the same.
    const tablet = { widthCssPixels: 1_280, heightCssPixels: 800, devicePixelRatio: 2 };
    const pixel = (away: number): number => (pixelAcross(tablet, 1) * away) / 0.01;
    for (const cover of [0.25, 0.5, 0.75]) {
      const drawn = (away: number, score: number): number =>
        snowPatch(score, snowLine(cover), pixel(away), cover);
      for (const score of [0.1, 0.9]) {
        expect(drawn(NEAR_RIDGE_METRES, score), String(cover)).toBeCloseTo(cover, 2);
      }
      // Nearer to, one is white and the other bare.
      expect(drawn(60, 0.1) - drawn(60, 0.9)).toBeGreaterThan(0.9);

      // And that even mix is what the hills' own ground is.
      const green: HillColour = [0.1, 0.14, 0.05];
      const white: HillColour = [0.8, 0.84, 0.9];
      const even = green.map((each, at) => each + ((white[at] as number) - each) * cover);
      expect(
        hillColours(green, even as unknown as HillColour, 0, { bare: 1, turned: 0 }, cover).ground,
      ).toEqual(even);
    }
  });
});
