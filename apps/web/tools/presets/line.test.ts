// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The preset authoring script's pure half — #4335, ADR 0112 D-7.1 — on
 * synthetic street grids. No archive, no 3DEP, no coordinate of a real
 * place: the script that reads those runs by hand outside CI, and this file
 * also holds that nothing in CI names it.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parsePresetFile } from '../../src/game/presets/preset-file';
import { fixtureClimbFile } from '../../src/game/presets/fixture-testing';
import { CIRCUIT_READING, deckOf, TRUNK_WEIGHT, weightOf } from '../circuits/author-circuit';
import { bridgeHeights, buildGraph, type LocalPoint, type StreetLine } from '../circuits/loop';
import { PRESET_READING, segmentArgument, serialisePreset } from './author-preset';
import { densifyLine, drawLine, nearestStreetNode, onGround, stopsAlong, tilesRound } from './line';

/** A grid of `count` × `count` blocks of `block` metres, one street per row and column. */
function grid(count: number, block: number, bridgeRow?: number): StreetLine[] {
  const lines: StreetLine[] = [];
  for (let at = 0; at <= count; at += 1) {
    const row: LocalPoint[] = [];
    const column: LocalPoint[] = [];
    for (let step = 0; step <= count; step += 1) {
      row.push({ x: step * block, z: at * block });
      column.push({ x: at * block, z: step * block });
    }
    lines.push({ points: row, bridge: at === bridgeRow, weight: 1 });
    lines.push({ points: column, bridge: false, weight: 1 });
  }
  return lines;
}

describe('drawLine — #4335', () => {
  const graph = buildGraph(grid(4, 100));

  it('joins a start to an end along the streets, the shortest way, open at both ends', () => {
    const line = drawLine(
      graph,
      [
        { x: 0, z: 0 },
        { x: 300, z: 0 },
      ],
      false,
      50,
    );
    expect(line.lengthMetres).toBeCloseTo(300, 6);
    expect(graph.nodes[line.nodes[0] as number]).toStrictEqual({ x: 0, z: 0 });
    expect(graph.nodes[line.nodes.at(-1) as number]).toStrictEqual({ x: 300, z: 0 });
    expect(line.bridge).toHaveLength(line.nodes.length - 1);
  });

  it('goes through every stop in turn, so an author keeps a leg on the road they mean', () => {
    const direct = drawLine(
      graph,
      [
        { x: 0, z: 0 },
        { x: 400, z: 0 },
      ],
      false,
      50,
    );
    const through = drawLine(
      graph,
      [
        { x: 0, z: 0 },
        { x: 200, z: 300 },
        { x: 400, z: 0 },
      ],
      false,
      50,
    );
    expect(direct.lengthMetres).toBeCloseTo(400, 6);
    expect(through.lengthMetres).toBeCloseTo(1000, 6);
    expect(through.nodes.map((node) => graph.nodes[node])).toContainEqual({ x: 200, z: 300 });
  });

  it('closes a loop on its start without repeating it, one bridge flag per edge', () => {
    const line = drawLine(
      graph,
      [
        { x: 0, z: 0 },
        { x: 200, z: 0 },
        { x: 200, z: 200 },
      ],
      true,
      50,
    );
    expect(line.nodes[0]).not.toBe(line.nodes.at(-1));
    expect(line.bridge).toHaveLength(line.nodes.length);
    expect(line.lengthMetres).toBeCloseTo(800, 6);
  });

  it('marks the edges that are a bridge', () => {
    const bridged = buildGraph(grid(2, 100, 0));
    const line = drawLine(
      bridged,
      [
        { x: 0, z: 0 },
        { x: 200, z: 0 },
      ],
      false,
      50,
    );
    expect(line.bridge).toStrictEqual([true, true]);
  });

  it('refuses a stop with no street near it, naming the stop by number and never where it is', () => {
    expect(() =>
      drawLine(
        graph,
        [
          { x: 0, z: 0 },
          { x: 5000, z: 5000 },
        ],
        false,
        50,
      ),
    ).toThrow('stops: no street within 50 m of stop 2');
  });

  it('refuses stops no street joins', () => {
    const apart = buildGraph([
      {
        points: [
          { x: 0, z: 0 },
          { x: 100, z: 0 },
        ],
        bridge: false,
        weight: 1,
      },
      {
        points: [
          { x: 0, z: 500 },
          { x: 100, z: 500 },
        ],
        bridge: false,
        weight: 1,
      },
    ]);
    expect(() =>
      drawLine(
        apart,
        [
          { x: 0, z: 0 },
          { x: 0, z: 500 },
        ],
        false,
        50,
      ),
    ).toThrow('stops: no street joins stop 1 to stop 2');
  });

  describe('an open line’s start and end are on the ground — D-10.1', () => {
    // A road at grade from x = 0 to 100, a tunnel of two edges from 100 to
    // 400 with a node inside it at 250, and the road at grade again to 500.
    const tunnelled = buildGraph([
      {
        points: [
          { x: 0, z: 0 },
          { x: 100, z: 0 },
        ],
        bridge: false,
        weight: 1,
      },
      {
        points: [
          { x: 100, z: 0 },
          { x: 250, z: 0 },
          { x: 400, z: 0 },
        ],
        bridge: true,
        weight: 1,
      },
      {
        points: [
          { x: 400, z: 0 },
          { x: 500, z: 0 },
        ],
        bridge: false,
        weight: 1,
      },
    ]);
    const inside = nearestStreetNode(tunnelled, { x: 260, z: 0 }, 200) as number;
    const xOf = (node: number | undefined): number | undefined =>
      node === undefined ? undefined : tunnelled.nodes[node]?.x;

    it('the stop nearest a node inside the tunnel is not on the ground', () => {
      expect(xOf(inside)).toBe(250);
      expect(onGround(tunnelled, inside)).toBe(false);
    });

    it('ends at the nearest portal, not inside the tunnel', () => {
      const line = drawLine(
        tunnelled,
        [
          { x: 0, z: 0 },
          { x: 260, z: 0 },
        ],
        false,
        200,
      );
      expect(xOf(line.nodes.at(-1))).toBe(400);
      expect(line.bridge).toStrictEqual([false, true, true]);
    });

    it('starts at the nearest portal, not inside the tunnel', () => {
      const line = drawLine(
        tunnelled,
        [
          { x: 240, z: 0 },
          { x: 500, z: 0 },
        ],
        false,
        200,
      );
      expect(xOf(line.nodes[0])).toBe(100);
    });

    it('passes through the tunnel at a stop between the ends', () => {
      const through = drawLine(
        tunnelled,
        [
          { x: 0, z: 0 },
          { x: 250, z: 0 },
          { x: 500, z: 0 },
        ],
        false,
        200,
      );
      expect(through.nodes.map((node) => xOf(node))).toStrictEqual([0, 100, 250, 400, 500]);
    });

    it('refuses an end with no street on the ground near it, naming the stop and no coordinate', () => {
      const attempt = (): unknown =>
        drawLine(
          tunnelled,
          [
            { x: 0, z: 0 },
            { x: 250, z: 0 },
          ],
          false,
          100,
        );
      expect(attempt).toThrow(
        'stops: no street on the ground within 100 m of stop 2; a line may not start or end on a bridge or in a tunnel',
      );
      expect(attempt).not.toThrow(/250/);
    });
  });

  it('starts at a road’s end, which a circuit’s turning node would skip', () => {
    const dead = buildGraph([
      {
        points: [
          { x: 0, z: 0 },
          { x: 0, z: 300 },
        ],
        bridge: false,
        weight: 1,
      },
    ]);
    expect(nearestStreetNode(dead, { x: 0, z: 290 }, 50)).toBeDefined();
  });
});

describe('densifyLine — #4335', () => {
  it('leaves no gap over the step and keeps the last point', () => {
    const dense = densifyLine(
      [
        { x: 0, z: 0 },
        { x: 0, z: 100 },
      ],
      [false],
      15,
      false,
    );
    expect(dense.points.at(-1)).toStrictEqual({ x: 0, z: 100 });
    for (let at = 1; at < dense.points.length; at += 1) {
      const a = dense.points[at - 1] as LocalPoint;
      const b = dense.points[at] as LocalPoint;
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeLessThanOrEqual(15);
    }
    expect(dense.bridge).toHaveLength(dense.points.length);
  });
});

describe('a bridge or tunnel of two or more edges — #4335, D-10.1', () => {
  it('is a flat ramp between its two ends, not a dip at the interior vertex', () => {
    // A 120 m bridge of two edges over a valley: ground 100 m at both ends, 50 m below.
    const corners = [
      { x: 0, z: 0 },
      { x: 60, z: 0 },
      { x: 120, z: 0 },
      { x: 180, z: 0 },
      { x: 240, z: 0 },
    ];
    const dense = densifyLine(corners, [false, true, true, false], 30, false);
    const ground = dense.points.map((point) => (point.x > 60 && point.x < 180 ? 50 : 100));
    const heights = bridgeHeights(ground, dense.bridge);
    const at = (x: number): number => heights[dense.points.findIndex((p) => p.x === x)] as number;
    expect(at(60)).toBe(100);
    expect(at(120)).toBe(100);
    expect(at(180)).toBe(100);
  });

  it('is a flat ramp on a loop too: a tunnel of two edges under a hill', () => {
    // A loop out along z = 0 and back along z = 100; the tunnel is the two
    // edges from x = 60 to 180 on the way out, under ground 300 m high, with
    // 100 m at both portals and everywhere else.
    const corners = [
      { x: 0, z: 0 },
      { x: 60, z: 0 },
      { x: 120, z: 0 },
      { x: 180, z: 0 },
      { x: 240, z: 0 },
      { x: 240, z: 100 },
      { x: 0, z: 100 },
    ];
    const bridge = [false, true, true, false, false, false, false];
    const dense = densifyLine(corners, bridge, 30, true);
    // Closed on its first point, which is not repeated.
    expect(dense.points).toHaveLength(dense.bridge.length);
    expect(dense.points.at(-1)).not.toStrictEqual(corners[0]);
    // Every edge densified, the closing one too, and no point added after
    // it: the seven edges of 60, 60, 60, 60, 100, 240 and 100 m take 2, 2,
    // 2, 2, 4, 8 and 4 steps of 30 m or less.
    expect(dense.points).toHaveLength(24);
    expect(dense.points.at(-1)).toStrictEqual({ x: 0, z: 25 });
    for (let at = 0; at < dense.points.length; at += 1) {
      const a = dense.points[at] as LocalPoint;
      const b = dense.points[(at + 1) % dense.points.length] as LocalPoint;
      expect(
        Math.hypot(a.x - b.x, a.z - b.z),
        `the step after point ${String(at)}`,
      ).toBeGreaterThan(0);
      expect(
        Math.hypot(a.x - b.x, a.z - b.z),
        `the step after point ${String(at)}`,
      ).toBeLessThanOrEqual(30);
    }
    const ground = dense.points.map((point) =>
      point.z === 0 && point.x > 60 && point.x < 180 ? 300 : 100,
    );
    const heights = bridgeHeights(ground, dense.bridge);
    const at = (x: number): number =>
      heights[dense.points.findIndex((p) => p.z === 0 && p.x === x)] as number;
    expect(at(60)).toBe(100);
    expect(at(120)).toBe(100);
    expect(at(180)).toBe(100);
    expect(Math.max(...heights)).toBe(100);
  });

  it('is a flat ramp on a loop whose bridge runs through the start', () => {
    // The closing edge and the first edge are one bridge of two edges: the
    // start is on the deck, its two ends at x = 60 and at the last corner.
    const corners = [
      { x: 0, z: 0 },
      { x: 60, z: 0 },
      { x: 60, z: 100 },
      { x: -60, z: 100 },
      { x: -60, z: 0 },
    ];
    const dense = densifyLine(corners, [true, false, false, false, true], 30, true);
    const ground = dense.points.map((point) =>
      point.z === 0 && point.x > -60 && point.x < 60 ? 40 : 100,
    );
    const heights = bridgeHeights(ground, dense.bridge);
    expect(heights[0]).toBe(100);
    expect(Math.min(...heights)).toBe(100);
  });

  it('keeps a lone bridge edge on the ground at both ends', () => {
    const dense = densifyLine(
      [
        { x: 0, z: 0 },
        { x: 60, z: 0 },
        { x: 120, z: 0 },
      ],
      [false, true],
      30,
      false,
    );
    expect(dense.bridge).toStrictEqual([false, false, false, true, false]);
  });
});

describe('deckOf — #4335, D-10.1', () => {
  it('keeps a tunnel as a deck for a preset and leaves it out for a circuit', () => {
    expect(deckOf('tunnel', true)).toBe(true);
    expect(deckOf('tunnel', false)).toBeUndefined();
  });

  it('marks a bridge a deck and a street at grade not, whichever the mode', () => {
    expect(deckOf('bridge', false)).toBe(true);
    expect(deckOf('bridge', true)).toBe(true);
    expect(deckOf('ground', true)).toBe(false);
  });
});

describe('the roads a preset reads — #4335', () => {
  it('rides a trunk road and its link for a preset, whichever kind the tile files it under', () => {
    for (const kind of ['major_road', 'highway']) {
      expect(weightOf(kind, 'trunk', PRESET_READING.trunk)).toBe(TRUNK_WEIGHT);
      expect(weightOf(kind, 'trunk_link', PRESET_READING.trunk)).toBe(TRUNK_WEIGHT);
    }
  });

  it('dearer than a primary road, so a leg keeps to one only where a stop puts it', () => {
    expect(TRUNK_WEIGHT).toBeGreaterThan(weightOf('major_road', 'primary', true) as number);
  });

  it('leaves a trunk road out of a circuit, as before', () => {
    expect(CIRCUIT_READING).toStrictEqual({ tunnels: false, trunk: false });
    expect(weightOf('major_road', 'trunk', CIRCUIT_READING.trunk)).toBeUndefined();
    expect(weightOf('major_road', 'trunk_link', CIRCUIT_READING.trunk)).toBeUndefined();
    expect(weightOf('highway', 'trunk')).toBeUndefined();
  });

  it('still leaves out a motorway, its link, a service road and an alley for a preset', () => {
    expect(PRESET_READING).toStrictEqual({ tunnels: true, trunk: true });
    expect(weightOf('highway', 'motorway', true)).toBeUndefined();
    expect(weightOf('highway', 'motorway_link', true)).toBeUndefined();
    expect(weightOf('minor_road', 'service', true)).toBeUndefined();
    expect(weightOf('minor_road', 'alley', true)).toBeUndefined();
    expect(weightOf('major_road', 'primary_link', true)).toBeUndefined();
  });

  it('weighs every other street as a circuit does', () => {
    for (const [kind, detail] of [
      ['major_road', 'primary'],
      ['major_road', 'secondary'],
      ['minor_road', 'residential'],
    ] as const) {
      expect(weightOf(kind, detail, true)).toBe(weightOf(kind, detail));
    }
  });
});

describe('stopsAlong — #4335, --redraw', () => {
  it('takes the first point, one every so often, and the last', () => {
    const points = Array.from({ length: 11 }, (_, at) => ({ latitude: at, longitude: 0 }));
    const distances = points.map((_, at) => at * 500);
    expect(stopsAlong(points, distances, 2000).map((point) => point.latitude)).toStrictEqual([
      0, 4, 8, 10,
    ]);
  });
});

describe('tilesRound — #4335', () => {
  it('covers every stop, widened by the margin, at z15 only', () => {
    const tiles = tilesRound(
      [
        { latitude: 51.5, longitude: -0.12 },
        { latitude: 51.52, longitude: -0.1 },
      ],
      1000,
    );
    expect(tiles.length).toBeGreaterThan(4);
    expect(tiles.every((tile) => tile.z === 15)).toBe(true);
    expect(new Set(tiles.map((tile) => `${String(tile.x)}/${String(tile.y)}`)).size).toBe(
      tiles.length,
    );
  });
});

describe('the file the script writes — #4335', () => {
  it('reads back through the app’s own reader, byte for byte as the script writes it', () => {
    const file = parsePresetFile(fixtureClimbFile(), 'fixture-climb');
    const written = serialisePreset(file);
    expect(parsePresetFile(JSON.parse(written), 'fixture-climb')).toStrictEqual(file);
    expect(written.endsWith('\n  ]\n}\n')).toBe(true);
  });

  it('takes a segment as <id>:<Name>:<startMetres>:<endMetres>', () => {
    expect(segmentArgument('lower:Lower Slopes:0:12000')).toStrictEqual({
      id: 'lower',
      name: 'Lower Slopes',
      startMetres: 0,
      endMetres: 12_000,
    });
    expect(() => segmentArgument('lower:Lower Slopes')).toThrow('--segment must be');
  });
});

describe('the script is never run in CI — #4335, ADR 0112 D-7.1', () => {
  it('is named by no workflow', () => {
    const workflows = join(
      dirname(fileURLToPath(import.meta.url)),
      '../../../../.github/workflows',
    );
    for (const name of readdirSync(workflows)) {
      const text = readFileSync(join(workflows, name), 'utf8');
      expect(text, name).not.toContain('presets:author');
      expect(text, name).not.toContain('author-preset');
    }
  });
});
