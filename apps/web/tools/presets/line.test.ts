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
import { deckOf } from '../circuits/author-circuit';
import { bridgeHeights, buildGraph, type LocalPoint, type StreetLine } from '../circuits/loop';
import { segmentArgument, serialisePreset } from './author-preset';
import { densifyOpen, drawLine, nearestStreetNode, stopsAlong, tilesRound } from './line';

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

describe('densifyOpen — #4335', () => {
  it('leaves no gap over the step and keeps the last point', () => {
    const dense = densifyOpen(
      [
        { x: 0, z: 0 },
        { x: 0, z: 100 },
      ],
      [false],
      15,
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
    const dense = densifyOpen(corners, [false, true, true, false], 30);
    const ground = dense.points.map((point) => (point.x > 60 && point.x < 180 ? 50 : 100));
    const heights = bridgeHeights(ground, dense.bridge);
    const at = (x: number): number => heights[dense.points.findIndex((p) => p.x === x)] as number;
    expect(at(60)).toBe(100);
    expect(at(120)).toBe(100);
    expect(at(180)).toBe(100);
  });

  it('keeps a lone bridge edge on the ground at both ends', () => {
    const dense = densifyOpen(
      [
        { x: 0, z: 0 },
        { x: 60, z: 0 },
        { x: 120, z: 0 },
      ],
      [false, true],
      30,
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
