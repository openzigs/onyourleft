// SPDX-License-Identifier: Apache-2.0

/**
 * The traffic signals the decoder keeps — #4365, ADR 0054's entry of
 * 2026-12-14: a `pois` point whose `kind` is `traffic_signals`, as that kind
 * and its point, and nothing else of it; only a point in the tile itself; and
 * no more than `limits.maxSignalsPerTile` a tile, without refusing it.
 */

import { describe, expect, it } from 'vitest';

import { decodeTile } from './decode';
import { DEFAULT_DECODE_LIMITS, MAX_POIS_PER_TILE, MAX_SIGNALS_PER_TILE } from './limits';
import {
  FIXTURE_EXTENT,
  FIXTURE_FRAME,
  FIXTURE_TILE,
  POISON,
  poisTile,
  poisTileOf,
  SIGNAL_FIXTURE_POINTS,
  SIGNAL_SENTINEL,
  signalsTile,
  signalsTileOf,
  streetsTile,
} from './testing';
import type { DecodedTile, DecodeLimits } from './index';

function decoded(bytes: Uint8Array, limits: DecodeLimits = DEFAULT_DECODE_LIMITS): DecodedTile {
  const result = decodeTile(bytes, FIXTURE_TILE, FIXTURE_FRAME, limits);
  if ('reason' in result) throw new Error(`refused: ${result.reason}`);
  return result;
}

/**
 * The game's projection for a tile pixel, written out independently of
 * `projection.ts`, as `decode.test.ts`' own is: Web Mercator to degrees, then
 * x WEST and z north.
 */
function expectedMetres(px: number, py: number): { x: number; z: number } {
  const n = 2 ** 15;
  const longitude = ((FIXTURE_TILE.x + px / FIXTURE_EXTENT) / n) * 360 - 180;
  const latitude =
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * (FIXTURE_TILE.y + py / FIXTURE_EXTENT)) / n))) * 180) /
    Math.PI;
  const k = 111_320 * Math.cos((FIXTURE_FRAME.latitude * Math.PI) / 180);
  return {
    x: (FIXTURE_FRAME.longitude - longitude) * k,
    z: (latitude - FIXTURE_FRAME.latitude) * 111_320,
  };
}

describe('decodeTile keeps the traffic signals, as a kind and a point — #4365', () => {
  it('keeps every signal point the tile holds itself, where the map has it, and nothing else of the layer', () => {
    const tile = decoded(signalsTile());
    const kept = SIGNAL_FIXTURE_POINTS.filter((point) => point.kept !== undefined);
    // Not vacuous: three of the nine are kept, six are not.
    expect(kept).toHaveLength(3);
    expect(tile.signals).toHaveLength(kept.length);
    kept.forEach((point, index) => {
      const [px, py] = point.kept as readonly [number, number];
      const want = expectedMetres(px, py);
      const got = tile.signals[index];
      expect(got?.kind, point.name).toBe('traffic_signals');
      expect(Math.abs((got?.x ?? Number.NaN) - want.x), point.name).toBeLessThan(0.01);
      expect(Math.abs((got?.z ?? Number.NaN) - want.z), point.name).toBeLessThan(0.01);
    });
  });

  it('drops a signal in the buffer: the neighbouring tile holds it as its own', () => {
    const tile = decoded(signalsTile());
    const east = expectedMetres(FIXTURE_EXTENT + 40, 1500);
    const north = expectedMetres(2000, -30);
    for (const outside of [east, north]) {
      expect(
        tile.signals.some(
          (signal) => Math.abs(signal.x - outside.x) < 1 && Math.abs(signal.z - outside.z) < 1,
        ),
      ).toBe(false);
    }
  });

  it('carries no name, kind_detail, wikidata or id: only a kind and a point', () => {
    const tile = decoded(signalsTile());
    const text = JSON.stringify(tile);
    expect(text).not.toContain(SIGNAL_SENTINEL);
    expect(text).not.toContain(POISON.name);
    expect(text).not.toContain(String(POISON.id));
    for (const signal of tile.signals)
      expect(Object.keys(signal).sort()).toStrictEqual(['kind', 'x', 'z']);
  });

  it('keeps none from a tile with no signal, or no pois layer', () => {
    expect(decoded(poisTile()).signals).toStrictEqual([]);
    expect(decoded(streetsTile()).signals).toStrictEqual([]);
  });

  it(`keeps ${String(MAX_SIGNALS_PER_TILE)} a tile, refuses nothing, and still reads the POIs after them`, () => {
    const over = decoded(signalsTileOf(MAX_SIGNALS_PER_TILE + 5));
    expect(over.signals).toHaveLength(MAX_SIGNALS_PER_TILE);
    // The bakery after the signals is still read, and its footprint is a shop.
    expect(over.buildings.map((building) => building.poi)).toStrictEqual(['shop']);
    // Control: under a bound five higher, every signal is kept.
    const lifted = decoded(signalsTileOf(MAX_SIGNALS_PER_TILE + 5), {
      ...DEFAULT_DECODE_LIMITS,
      maxSignalsPerTile: MAX_SIGNALS_PER_TILE + 5,
    });
    expect(lifted.signals).toHaveLength(MAX_SIGNALS_PER_TILE + 5);
  });

  it('stops reading POI classes at their own bound, with no signal in the layer — #2975 unchanged', () => {
    // Every POI past the bound is a fuel station, which would outrank the bakeries.
    expect(decoded(poisTileOf(MAX_POIS_PER_TILE + 5)).buildings.map((b) => b.poi)).toStrictEqual([
      'shop',
    ]);
  });
});
