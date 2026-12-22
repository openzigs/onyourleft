// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';

import { NO_BUILDING_FIELDS, type BuildingFeature } from '@onyourleft/map-features';

import type { WorldCorridor } from './corridor';
import { corridorOutside } from './corridor-outside';

/** Kept out: 100 to 200 each way. */
const SQUARE = { minX: 100, maxX: 200, minZ: 100, maxZ: 200 };

function house(x: number, z: number): BuildingFeature {
  return {
    kind: 'building',
    heightMetres: 6,
    minHeightMetres: null,
    ...NO_BUILDING_FIELDS,
    rings: [Float32Array.of(x, z, x + 10, z, x + 10, z + 10, x, z + 10)],
  };
}

function corridor(more: Partial<WorldCorridor> = {}): WorldCorridor {
  return {
    routeId: 'outside',
    origin: { latitude: 0, longitude: 0, elevation: 0 },
    covered: (x) => x < 300,
    coveredBoxes: [{ minX: 0, maxX: 300, minZ: 0, maxZ: 300 }],
    landUse: [],
    buildings: [],
    paths: [],
    streets: [],
    ...more,
  };
}

const street = (...line: number[]) =>
  ({
    kind: 'minor_road',
    kindDetail: 'residential',
    grade: 'ground',
    line: Float32Array.from(line),
    name: 'Placeholder Road',
  }) as const;

const linesOf = (features: readonly { readonly line: Float32Array }[]): number[][] =>
  features.map((feature) => Array.from(feature.line));

/** Whether `(x, z)` is in a ring whose last point joins its first. */
function within(ring: Float32Array, x: number, z: number): boolean {
  let odd = false;
  for (let at = 0, before = ring.length - 2; at < ring.length; before = at, at += 2) {
    const [ax, az] = [ring[at] as number, ring[at + 1] as number];
    const [bx, bz] = [ring[before] as number, ring[before + 1] as number];
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) odd = !odd;
  }
  return odd;
}

describe('a corridor with a square left out of it — #4408, ADR 0116 D-2', () => {
  it('covers nothing in the square and what the map covered everywhere else', () => {
    const out = corridorOutside(corridor(), SQUARE);
    expect(out.keptOut).toEqual(SQUARE);
    expect(out.covered(150, 150)).toBe(false);
    for (const [x, z] of [
      [99, 150],
      [201, 150],
      [150, 99],
      [150, 201],
    ] as const) {
      expect(out.covered(x, z)).toBe(true);
    }
    // And never more than was read.
    expect(out.covered(301, 150)).toBe(false);
  });

  it('cuts a covered box into boxes that are the box less the square, and never overlap', () => {
    const { coveredBoxes } = corridorOutside(corridor(), SQUARE);
    for (let x = 5; x < 300; x += 10) {
      for (let z = 5; z < 300; z += 10) {
        const holding = coveredBoxes.filter(
          (box) => x > box.minX && x < box.maxX && z > box.minZ && z < box.maxZ,
        );
        const kept = x > 100 && x < 200 && z > 100 && z < 200;
        expect(holding.length, `${String(x)}, ${String(z)}`).toBe(kept ? 0 : 1);
      }
    }
  });

  it('cuts a line at the square’s sides, keeping its own direction and fields', () => {
    const { streets } = corridorOutside(corridor({ streets: [street(50, 150, 250, 150)] }), SQUARE);
    expect(linesOf(streets)).toEqual([
      [50, 150, 100, 150],
      [200, 150, 250, 150],
    ]);
    for (const piece of streets) {
      expect(piece.name).toBe('Placeholder Road');
      expect(piece.kindDetail).toBe('residential');
    }
  });

  it('drops a line inside it, ends one that starts or stops inside, and keeps a corner outside', () => {
    const { streets } = corridorOutside(
      corridor({
        streets: [
          street(120, 120, 180, 180),
          street(150, 150, 150, 250),
          street(150, 50, 150, 150),
          // Its box reaches the square and the line itself passes the corner by.
          street(90, 150, 90, 90, 150, 90),
          // In and out again, by two of its segments.
          street(50, 110, 150, 110, 150, 50),
        ],
      }),
      SQUARE,
    );
    expect(linesOf(streets)).toEqual([
      [150, 200, 150, 250],
      [150, 50, 150, 100],
      [90, 150, 90, 90, 150, 90],
      [50, 110, 100, 110],
      [150, 100, 150, 50],
    ]);
  });

  it('cuts footways, water lines and railways as it cuts streets', () => {
    const line = Float32Array.of(50, 150, 250, 150);
    const out = corridorOutside(
      corridor({
        paths: [{ kind: 'path', kindDetail: 'footway', line }],
        waterLines: [{ kind: 'river', line }],
        rails: [{ kindDetail: 'rail', grade: 'ground', line }],
      }),
      SQUARE,
    );
    const cut = [
      [50, 150, 100, 150],
      [200, 150, 250, 150],
    ];
    expect(linesOf(out.paths)).toEqual(cut);
    expect(linesOf(out.waterLines ?? [])).toEqual(cut);
    expect(linesOf(out.rails ?? [])).toEqual(cut);
  });

  it('cuts land into the parts outside, and its holes with it', () => {
    const { landUse } = corridorOutside(
      corridor({
        landUse: [
          {
            layer: 'landuse',
            kind: 'park',
            rings: [
              Float32Array.of(20, 20, 280, 20, 280, 280, 20, 280),
              // A hole across the square's left side.
              Float32Array.of(60, 130, 140, 130, 140, 170, 60, 170),
            ],
          },
        ],
      }),
      SQUARE,
    );
    for (let x = 5; x < 300; x += 10) {
      for (let z = 5; z < 300; z += 10) {
        const covering = landUse.filter(({ rings }) => {
          const [outer, ...holes] = rings;
          return (
            outer !== undefined && within(outer, x, z) && !holes.some((hole) => within(hole, x, z))
          );
        });
        const park = x > 20 && x < 280 && z > 20 && z < 280;
        const kept = x > 100 && x < 200 && z > 100 && z < 200;
        const hole = x > 60 && x < 140 && z > 130 && z < 170;
        expect(covering.length, `${String(x)}, ${String(z)}`).toBe(park && !kept && !hole ? 1 : 0);
      }
    }
    expect(landUse.every(({ kind }) => kind === 'park')).toBe(true);
  });

  it('drops a building any of which is in the square, and a point in it, and keeps the rest', () => {
    const beside = house(205, 150);
    const signal = (x: number) => ({ kind: 'traffic_signals', x, z: 150 }) as const;
    const crossing = (x: number) => ({ x, z: 150, lights: true, gates: false });
    const place = { kind: 'locality', kindDetail: 'city', populationRank: 9, x: 150, z: 150 };
    const out = corridorOutside(
      corridor({
        buildings: [house(150, 150), house(95, 150), beside],
        signals: [signal(150), signal(250)],
        railCrossings: [crossing(150), crossing(250)],
        places: [place] as unknown as NonNullable<WorldCorridor['places']>,
      }),
      SQUARE,
    );
    expect(out.buildings).toEqual([beside]);
    expect(out.signals).toEqual([signal(250)]);
    expect(out.railCrossings).toEqual([crossing(250)]);
    // A place says how big a settlement is for kilometres round: it stands for nothing here.
    expect(out.places).toEqual([place]);
  });

  it('leaves what it does not reach the same objects, and adds no list the corridor had not', () => {
    const far = street(250, 0, 250, 300);
    const whole = corridor({ streets: [far], buildings: [house(20, 20)] });
    const out = corridorOutside(whole, SQUARE);
    expect(out.streets[0]).toBe(far);
    expect(out.buildings[0]).toBe(whole.buildings[0]);
    expect('waterLines' in out || 'rails' in out || 'signals' in out).toBe(false);
  });
});
