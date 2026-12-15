// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The corridor's traffic signals — #4365: packed into the store's blob and
 * read back, held to the decoder's own kinds when read, moved with a block
 * that is reframed, kept by a join, and handed to the ride.
 */

import { decodeTile } from '@onyourleft/map-features';
import { FIXTURE_FRAME, FIXTURE_TILE, signalsTile } from '@onyourleft/map-features/testing';
import { describe, expect, it } from 'vitest';

import {
  corridorFeaturesOfPacked,
  packCorridorFeatures,
  packedCorridorFeatures,
  reframeCorridorFeatures,
  unpackCorridorFeatures,
  worldCorridorOf,
  type CorridorFeatures,
} from './corridor';

const BARE: CorridorFeatures = { landUse: [], buildings: [], paths: [], streets: [], places: [] };

function decodedSignals(): CorridorFeatures['signals'] & object {
  const decoded = decodeTile(signalsTile(), FIXTURE_TILE, FIXTURE_FRAME);
  if ('reason' in decoded) throw new Error(decoded.reason);
  return decoded.signals;
}

describe('the corridor keeps the traffic signals — #4365', () => {
  it('packs each signal’s kind and point, and reads it back to the centimetre', async () => {
    const signals = decodedSignals();
    expect(signals.length).toBeGreaterThan(0);
    const back = await unpackCorridorFeatures(await packCorridorFeatures({ ...BARE, signals }));
    expect(back.signals).toHaveLength(signals.length);
    back.signals?.forEach((signal, index) => {
      const want = signals[index];
      expect(signal.kind).toBe('traffic_signals');
      expect(Math.abs(signal.x - (want?.x ?? Number.NaN))).toBeLessThanOrEqual(0.006);
      expect(Math.abs(signal.z - (want?.z ?? Number.NaN))).toBeLessThanOrEqual(0.006);
    });
  });

  it('reads back only the decoder’s kinds and finite points from a blob edited on the device', () => {
    const edited = corridorFeaturesOfPacked({
      ...packedCorridorFeatures(BARE),
      signals: [
        { kind: 'traffic_signals', x: 100, z: -250 },
        { kind: 'stop' as 'traffic_signals', x: 0, z: 0 },
        { kind: 'traffic_signals', x: Number.NaN, z: 0 },
      ],
    });
    expect(edited.signals).toStrictEqual([{ kind: 'traffic_signals', x: 1, z: -2.5 }]);
  });

  it('packs no `signals` for a corridor with none, as before them, and reads it back as none', () => {
    const none = packedCorridorFeatures({ ...BARE, signals: [] });
    expect('signals' in none).toBe(false);
    expect(corridorFeaturesOfPacked(none).signals).toStrictEqual([]);
    expect('signals' in packedCorridorFeatures(BARE)).toBe(false);
  });

  it('moves each signal with its block when the block is reframed', () => {
    const moved = reframeCorridorFeatures(
      { ...BARE, signals: [{ kind: 'traffic_signals', x: 10, z: 20 }] },
      {
        point: (x, z) => ({ x: x + 100, z: z - 50 }),
        line: (line) => line,
      },
    );
    expect(moved.signals).toStrictEqual([{ kind: 'traffic_signals', x: 110, z: -30 }]);
  });

  it('hands the ride every signal the read kept, and none where the read kept none', () => {
    const signals = decodedSignals();
    const origin = {
      latitude: FIXTURE_FRAME.latitude,
      longitude: FIXTURE_FRAME.longitude,
      elevation: 0,
    };
    expect(worldCorridorOf('r', origin, [], { ...BARE, signals }).signals).toBe(signals);
    expect(worldCorridorOf('r', origin, [], BARE).signals).toStrictEqual([]);
  });
});
