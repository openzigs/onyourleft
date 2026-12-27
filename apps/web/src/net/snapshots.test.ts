// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { CARRY_LIMIT_FRAMES, SnapshotBuffer } from './snapshots';
import { frameRider } from './testing';

const INTERVAL = 1_000;
const LATENCY = 80;

/** Frames 1 … `last`, rider 7 riding 10 m/s from 0, each arriving `LATENCY` after its tick. */
function steady(last: number): SnapshotBuffer {
  const buffer = new SnapshotBuffer(INTERVAL);
  for (let tick = 1; tick <= last; tick += 1) {
    buffer.push(
      { type: 'frame', tick, riders: [frameRider(7, tick * 10)] },
      tick * INTERVAL + LATENCY,
    );
  }
  return buffer;
}

const drawnAt = (buffer: SnapshotBuffer, localMs: number, riderId = 7): number =>
  buffer.at(localMs).find((rider) => rider.riderId === riderId)?.distanceMetres ?? Number.NaN;

describe('where the room has its riders between two frames — #782, #4957', () => {
  it('puts each where the frame did at its instant, and carries them on at their own speed', () => {
    const buffer = new SnapshotBuffer(INTERVAL);
    buffer.push(
      { type: 'frame', tick: 3, riders: [frameRider(7, 30, 10), frameRider(8, 32, 9)] },
      3 * INTERVAL + LATENCY,
    );
    const frame3 = 3 * INTERVAL + LATENCY;
    for (const after of [0, 100, 500, 999]) {
      expect(drawnAt(buffer, frame3 + after, 7)).toBeCloseTo(30 + after / 100, 9);
      expect(drawnAt(buffer, frame3 + after, 8)).toBeCloseTo(32 + (after * 9) / 1000, 9);
    }
    // And back, for a caller asking where this frame would have had them before it came.
    expect(drawnAt(buffer, frame3 - 16)).toBeCloseTo(30 - 0.16, 9);
  });

  it('moves a rider at a steady speed through the next frame without a step', () => {
    const buffer = steady(3);
    const frame4 = 4 * INTERVAL + LATENCY;
    const before = drawnAt(buffer, frame4);
    buffer.push({ type: 'frame', tick: 4, riders: [frameRider(7, 40)] }, frame4);
    expect(drawnAt(buffer, frame4)).toBeCloseTo(before, 9);
  });

  it('carries nobody further than the limit past the newest frame', () => {
    const buffer = steady(3);
    const limit = INTERVAL * CARRY_LIMIT_FRAMES;
    expect(buffer.carryLimitMs).toBe(limit);
    const frame3 = 3 * INTERVAL + LATENCY;
    const furthest = 30 + limit / 100;
    expect(drawnAt(buffer, frame3 + limit - 100)).toBeCloseTo(furthest - 1, 9);
    for (const after of [limit, limit + 1, limit + 60_000]) {
      expect(drawnAt(buffer, frame3 + after)).toBeCloseTo(furthest, 9);
    }
    expect(buffer.riddenTo(7, frame3 + limit)).toBeCloseTo(furthest, 9);
    expect(buffer.riddenTo(7, frame3 + limit + 1)).toBeUndefined();
  });

  it('carries a rider across a race’s line nowhere, and the others on — #4957', () => {
    const buffer = new SnapshotBuffer(INTERVAL);
    const frame1 = INTERVAL + LATENCY;
    buffer.push(
      { type: 'frame', tick: 1, riders: [frameRider(7, 100), frameRider(8, 90)] },
      frame1,
    );
    buffer.stand(new Set([7]));
    expect(drawnAt(buffer, frame1 + 500, 7)).toBe(100);
    expect(drawnAt(buffer, frame1 + 500, 8)).toBeCloseTo(95, 9);
    expect(buffer.riddenTo(7, frame1 + 500)).toBeUndefined();
    expect(buffer.riddenTo(8, frame1 + 500)).toBeCloseTo(95, 9);
  });

  it('does not let a late frame drag the whole picture later', () => {
    const buffer = steady(3);
    // Frame 4 arrives 900 ms late; the offset stays the least-delayed frame's.
    buffer.push({ type: 'frame', tick: 4, riders: [frameRider(7, 40)] }, 4 * INTERVAL + 900);
    expect(buffer.roomTimeAt(10_000)).toBe(10_000 - LATENCY);
    // So its riders are carried that much further, to where they are now.
    expect(drawnAt(buffer, 4 * INTERVAL + 900)).toBeCloseTo(40 + (900 - LATENCY) / 100, 9);
  });

  it('ignores a duplicate or an older frame', () => {
    const buffer = steady(3);
    buffer.push({ type: 'frame', tick: 2, riders: [frameRider(7, 999)] }, 3_500);
    expect(drawnAt(buffer, 3 * INTERVAL + LATENCY)).toBe(30);
  });

  it('has only the riders of the newest frame', () => {
    const buffer = steady(2);
    const frame3 = 3 * INTERVAL + LATENCY;
    buffer.push({ type: 'frame', tick: 3, riders: [frameRider(9, 5)] }, frame3);
    expect(buffer.at(frame3).map((rider) => rider.riderId)).toEqual([9]);
    expect(buffer.riddenTo(7, frame3)).toBeUndefined();
  });

  it('has nobody before the first frame', () => {
    const buffer = new SnapshotBuffer(INTERVAL);
    expect(buffer.at(5_000)).toEqual([]);
    expect(buffer.riddenTo(7, 5_000)).toBeUndefined();
  });
});
