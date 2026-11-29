// SPDX-License-Identifier: Apache-2.0

/**
 * How big a frame is — #768's last criterion, recorded rather than guessed.
 *
 * Spike 0007 measured **709 bytes** for a 50-rider frame of `[id, dm, cm/s]`
 * as JSON. This format carries five slots a rider (draft and flags added for
 * #764 and ADR 0028 D-2 rule 3) and longer top-level names, so it is larger;
 * the figures below are computed from `encodeMessage` itself at a realistic
 * mid-race state and at every slot's bound.
 *
 * ## Is a compact binary encoding worth it? Not now
 *
 * At 1 Hz a 50-rider frame is 1 132 bytes to each of 50 riders: ~57 KB/s out of
 * a room, ~0.45 Mbit/s before WebSocket framing and TCP — the same order as
 * ADR 0037 D-8.3's 0.36 Mbit/s from spike 0013, which is what an operator
 * with a home upload has to budget. A binary frame (u16 id, u32 dm, u16 cm/s,
 * u8 draft, u8 flags = 10 bytes a rider) would be ~0.5 KB, about 2× smaller;
 * `permessage-deflate`, already an operator setting (ADR 0037 D-3), halved
 * outbound bytes in spike 0013 with no second format to keep in agreement.
 * A binary encoding is a second codec, a second fuzz target and a harder
 * thing to debug from a packet capture, for a saving compression already
 * offers. **Not built**; #763 did not ask for one, and #792's many-room hour
 * on the real runtime is what would say the upload binds first.
 */

import { describe, expect, it } from 'vitest';

import { decodeRoomMessage, encodeMessage, utf8ByteLength } from './codec';
import { FLAG_BOT, type Frame, type Standings } from './messages';
import {
  MAXIMUM_GAP_DECISECONDS,
  MAXIMUM_ITEM_EVENTS,
  MAXIMUM_LAPS,
  MAXIMUM_LINE_MEMBERS,
  MAXIMUM_MESSAGE_BYTES,
  MAXIMUM_RACE_OFFSET_CENTIMETRES,
  MAXIMUM_RIDERS,
  MAXIMUM_WATTS_PER_KILOGRAM_TENTHS,
} from './schema';

function midRace(count: number): Frame {
  return {
    type: 'frame',
    tick: 1_800,
    ackSequence: 3_599,
    riders: Array.from({ length: count }, (_, index) => ({
      riderId: index + 1,
      // Thirty minutes in, spread over a few hundred metres at 36–43 km/h.
      decimetres: 180_000 + index * 47,
      centimetresPerSecond: 1_000 + ((index * 37) % 200),
      draftPercent: index % 3 === 0 ? 0 : 20 + (index % 15),
      flags: index === 7 ? 1 : 0,
    })),
  };
}

function atEveryBound(count: number): Frame {
  return {
    type: 'frame',
    tick: Number.MAX_SAFE_INTEGER,
    ackSequence: Number.MAX_SAFE_INTEGER,
    riders: Array.from({ length: count }, (_, index) => ({
      riderId: 2_147_483_647 - index,
      decimetres: 1_000_000_000,
      centimetresPerSecond: 10_000,
      draftPercent: 100,
      flags: 3,
    })),
  };
}

/**
 * #1908: a lap race's frame — nine slots a rider and the tick's item events,
 * every one at its bound, the longest item key in every slot that holds one.
 * The largest legal message of version 3, and the reason
 * {@link MAXIMUM_MESSAGE_BYTES} went from 8 KiB to 16 KiB.
 */
function lapRaceAtEveryBound(count: number): Frame {
  return {
    ...atEveryBound(count),
    riders: atEveryBound(count).riders.map((rider) => ({
      ...rider,
      raceOffsetCentimetres: -MAXIMUM_RACE_OFFSET_CENTIMETRES,
      lane: 2,
      held: 'crosswind-gust',
      lapsDone: MAXIMUM_LAPS,
    })),
    itemEvents: Array.from({ length: MAXIMUM_ITEM_EVENTS }, (_, index) => ({
      riderId: 2_147_483_647 - (index % count),
      event: 'pick-up',
      item: 'crosswind-gust',
    })),
  };
}

/**
 * #3433: a ride room's frame with its group line — every rider at its bound,
 * all but the leader flagged {@link FLAG_BOT} as well, and a line of
 * {@link MAXIMUM_LINE_MEMBERS} with the longest phase and role in every slot,
 * a member aside and a leader. Added to `frame` and to a lap race's frame,
 * which never carries a line but is the decoder's worst case all the same.
 */
function withLineAtEveryBound(frame: Frame): Frame {
  const ids = frame.riders.slice(0, MAXIMUM_LINE_MEMBERS).map((rider) => rider.riderId);
  const leader = ids[0] ?? 0;
  return {
    ...frame,
    riders: frame.riders.map((rider) =>
      rider.riderId === leader ? rider : { ...rider, flags: rider.flags | FLAG_BOT },
    ),
    line: {
      phase: 'regrouping',
      order: ids.map((riderId) => ({ riderId, role: 'drifting-back' })),
      aside: ids.at(-1) ?? 0,
      speedCentimetresPerSecond: 10_000,
      leader,
    },
  };
}

describe('frame size — #768', () => {
  it('is 1 132 bytes for 50 riders mid-race', () => {
    const text = encodeMessage(midRace(50));
    expect(utf8ByteLength(text)).toBe(1_132);
  });

  it('fits the largest legal frame inside the byte limit, so a real room is never refused', () => {
    const largest = encodeMessage(atEveryBound(MAXIMUM_RIDERS));
    expect(utf8ByteLength(largest)).toBe(3_682);
    expect(utf8ByteLength(largest)).toBeLessThan(MAXIMUM_MESSAGE_BYTES);
    expect(decodeRoomMessage(largest).ok).toBe(true);
  });

  it('fits the largest legal lap-race frame inside the byte limit — #1908', () => {
    const largest = encodeMessage(lapRaceAtEveryBound(MAXIMUM_RIDERS));
    expect(utf8ByteLength(largest)).toBe(14_597);
    expect(utf8ByteLength(largest)).toBeLessThan(MAXIMUM_MESSAGE_BYTES);
    expect(decodeRoomMessage(largest).ok).toBe(true);
  });

  it('fits the largest legal frame with a group line inside the byte limit — #3433', () => {
    const ride = encodeMessage(withLineAtEveryBound(atEveryBound(MAXIMUM_RIDERS)));
    expect(utf8ByteLength(ride)).toBe(4_126);
    expect(decodeRoomMessage(ride).ok).toBe(true);
    // A line beside a lap race's slots and events is no real room's, and still fits.
    const worst = encodeMessage(withLineAtEveryBound(lapRaceAtEveryBound(MAXIMUM_RIDERS)));
    expect(utf8ByteLength(worst)).toBe(15_041);
    expect(utf8ByteLength(worst)).toBeLessThan(MAXIMUM_MESSAGE_BYTES);
    expect(decodeRoomMessage(worst).ok).toBe(true);
  });
});

/**
 * #1347: a race's standings, sent beside each frame. Four slots a rider, a
 * gap that may be negative, so it is the same order as a frame — and it is
 * sent only in a race, so a group ride's bytes are unchanged.
 */
describe('standings size — #1347', () => {
  it('fits the largest legal standings inside the byte limit', () => {
    const largest: Standings = {
      type: 'standings',
      tick: Number.MAX_SAFE_INTEGER,
      riders: Array.from({ length: MAXIMUM_RIDERS }, (_, index) => ({
        riderId: 2_147_483_647 - index,
        gapDeciseconds: -MAXIMUM_GAP_DECISECONDS,
        wattsPerKilogramTenths: MAXIMUM_WATTS_PER_KILOGRAM_TENTHS,
        flags: 7,
      })),
    };
    const text = encodeMessage(largest);
    expect(utf8ByteLength(text)).toBe(2_955);
    expect(utf8ByteLength(text)).toBeLessThan(MAXIMUM_MESSAGE_BYTES);
    expect(decodeRoomMessage(text).ok).toBe(true);
  });

  it('fits the longest name in one message, which is why a name is one message a rider', () => {
    const text = encodeMessage({
      type: 'name',
      riderId: 2_147_483_647,
      displayName: '🚲'.repeat(32),
    });
    expect(utf8ByteLength(text)).toBeLessThan(200);
    // A hundred of them in one roster would not fit.
    expect(utf8ByteLength(text) * MAXIMUM_RIDERS).toBeGreaterThan(MAXIMUM_MESSAGE_BYTES);
  });
});
