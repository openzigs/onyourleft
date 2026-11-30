// SPDX-License-Identifier: Apache-2.0

/**
 * A group line in a room on the wire — #3433, ADR 0104 D-2.4 to D-2.7: the
 * line's state in the frame, its settings in the welcome, and a rider's and a
 * ride leader's inputs.
 *
 * The refusals are read from the synthetic fixtures beside this file
 * (`fixtures/group-line.ts`), one message with one thing changed each.
 */

import { describe, expect, it } from 'vitest';

import { decodeClientMessage, decodeRoomMessage, encodeMessage, type Decoded } from './codec';
import {
  FLAG_BOT,
  FLAG_PLAUSIBILITY,
  type Frame,
  type LineMember,
  type LineOrder,
  type ProtocolMessage,
  type Welcome,
} from './messages';
import { LINE_MEMBERS, REFUSALS, VALID, type RefusalFixture } from './fixtures/group-line';
import {
  DROP_RULES,
  LINE_PHASES,
  LINE_PRESSES,
  LINE_ROLES,
  MAXIMUM_LINE_MEMBERS,
  MINIMUM_LINE_MEMBERS,
  PACE_STEPS,
} from './schema';

const PHYSICS = { physicsVersion: 1 };

function random(seed: number): { below(limit: number): number } {
  // `decode-fuzz.test.ts`' generator: an LCG's low bits alternate, and these do not.
  let state = seed >>> 0;
  const u32 = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return (value ^ (value >>> 14)) >>> 0;
  };
  return { below: (limit) => (limit > 0 ? u32() % limit : 0) };
}

function pick<T>(values: readonly T[], rng: { below(limit: number): number }): T {
  return values[rng.below(values.length)] as T;
}

/** A frame of a ride room with a line of `size` members, humans and bots mixed, from `seed`. */
function seededLine(size: number, seed: number): Frame {
  const rng = random(seed);
  const humans = 1 + rng.below(size);
  const ids = Array.from({ length: size }, (_, i) => (i < humans ? 10 + i : 900 + i));
  // Front first in an order the seed shuffles, so a human may be anywhere in it.
  const shuffled = [...ids];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const j = rng.below(i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j] as number, shuffled[i] as number];
  }
  const order: LineMember[] = shuffled.map((riderId) => ({ riderId, role: pick(LINE_ROLES, rng) }));
  const aside = rng.below(2) === 0 ? undefined : pick(ids, rng);
  const leader = rng.below(2) === 0 ? undefined : pick(ids.slice(0, humans), rng);
  return {
    type: 'frame',
    tick: 600 + seed,
    ackSequence: 1_199 + seed,
    riders: ids.map((riderId, i) => ({
      riderId,
      decimetres: 60_000 + i * 31,
      centimetresPerSecond: 900 + rng.below(300),
      draftPercent: rng.below(40),
      flags: (i < humans ? 0 : FLAG_BOT) | (rng.below(5) === 0 ? FLAG_PLAUSIBILITY : 0),
    })),
    line: {
      phase: pick(LINE_PHASES, rng),
      order,
      ...(aside === undefined ? {} : { aside }),
      speedCentimetresPerSecond: rng.below(10_001),
      ...(leader === undefined ? {} : { leader }),
    },
  };
}

function welcome(drop: (typeof DROP_RULES)[number], leader: 'on' | 'off'): Welcome {
  return {
    type: 'welcome',
    riderId: 10,
    routeRef: { sha256: 'b'.repeat(64) },
    roomConfig: {
      kind: 'ride',
      ridingPosition: 'hoods',
      reportIntervalMs: 500,
      frameIntervalMs: 1000,
      drafting: 'on',
      groupLine: { rulesVersion: 2, drop, leader },
    },
  };
}

function decodeAs(fixture: RefusalFixture): Decoded<ProtocolMessage> {
  return fixture.side === 'client-receives'
    ? decodeRoomMessage(fixture.text)
    : decodeClientMessage(fixture.text, {
        ...PHYSICS,
        ...(fixture.lineMembers === undefined ? {} : { lineMembers: fixture.lineMembers }),
      });
}

describe('a group line round-trips — #3433', () => {
  const sizes = Array.from(
    { length: MAXIMUM_LINE_MEMBERS - MINIMUM_LINE_MEMBERS + 1 },
    (_, i) => MINIMUM_LINE_MEMBERS + i,
  );

  it.each(sizes)('returns the same frame for seeded lines of %i members', (size) => {
    for (let seed = 0; seed < 25; seed += 1) {
      const frame = seededLine(size, seed * 97 + size);
      expect(frame.line?.order).toHaveLength(size);
      expect(decodeRoomMessage(encodeMessage(frame))).toEqual({ ok: true, message: frame });
    }
  });

  it('carries every phase and every role somewhere in the seeded lines', () => {
    const frames = sizes.flatMap((size) =>
      Array.from({ length: 25 }, (_, seed) => seededLine(size, seed * 97 + size)),
    );
    const lines = frames.map((frame) => frame.line).filter((line) => line !== undefined);
    expect(new Set(lines.map((line) => line.phase))).toEqual(new Set(LINE_PHASES));
    expect(new Set(lines.flatMap((line) => line.order.map((m) => m.role)))).toEqual(
      new Set(LINE_ROLES),
    );
    // A led line and an unled one, a member aside and none.
    expect(lines.some((line) => line.leader !== undefined)).toBe(true);
    expect(lines.some((line) => line.leader === undefined)).toBe(true);
    expect(lines.some((line) => line.aside !== undefined)).toBe(true);
    expect(lines.some((line) => line.aside === undefined)).toBe(true);
  });

  it('returns the same welcome for every drop rule, led and not', () => {
    for (const drop of DROP_RULES) {
      for (const leader of ['on', 'off'] as const) {
        const message = welcome(drop, leader);
        expect(decodeRoomMessage(encodeMessage(message))).toEqual({ ok: true, message });
      }
    }
  });

  it('returns the same press, pace step and order a room receives', () => {
    const inputs: ProtocolMessage[] = [
      ...LINE_PRESSES.map((press, i) => ({
        type: 'line-press' as const,
        sequence: i,
        atMs: 1_000 + i,
        press,
      })),
      ...PACE_STEPS.map((step, i) => ({
        type: 'line-pace' as const,
        sequence: i,
        atMs: 2_000,
        step,
      })),
      { type: 'line-order', sequence: 9, atMs: 3_000, frontFirst: [12, 901, 11, 902, 903] },
    ];
    for (const message of inputs) {
      expect(
        decodeClientMessage(encodeMessage(message), { ...PHYSICS, lineMembers: LINE_MEMBERS }),
      ).toEqual({ ok: true, message });
    }
  });

  it('accepts the unaltered message each fixture alters', () => {
    expect(decodeRoomMessage(VALID.frame).ok).toBe(true);
    expect(decodeRoomMessage(VALID.welcome).ok).toBe(true);
    expect(decodeClientMessage(VALID.order, { ...PHYSICS, lineMembers: LINE_MEMBERS }).ok).toBe(
      true,
    );
    expect(decodeClientMessage(VALID.pace, PHYSICS).ok).toBe(true);
    expect(decodeClientMessage(VALID.press, PHYSICS).ok).toBe(true);
  });

  it('encodes a line order without the room’s line, which only the room knows', () => {
    const order: LineOrder = { type: 'line-order', sequence: 1, atMs: 1, frontFirst: [5, 6] };
    expect(decodeClientMessage(encodeMessage(order), { ...PHYSICS, lineMembers: [6, 5] })).toEqual({
      ok: true,
      message: order,
    });
  });
});

describe('what the decoder refuses of a group line — #3433, one fixture each', () => {
  it.each(REFUSALS.map((fixture) => [fixture.name, fixture] as const))(
    'refuses %s',
    (_, fixture) => {
      const decoded = decodeAs(fixture);
      expect(decoded.ok, fixture.text).toBe(false);
      if (decoded.ok) return;
      expect(decoded.refusal.reason).toBe(fixture.reason);
      // ADR 0004 D: the field and the constraint, never a value from the message.
      expect(decoded.refusal.detail).toContain(fixture.detail);
      expect(fixture.text).toContain(fixture.hidden);
      expect(decoded.refusal.detail).not.toContain(fixture.hidden);
    },
  );

  it('has a fixture for each refusal the acceptance criteria name', () => {
    const names = REFUSALS.map((fixture) => fixture.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'an unknown phase',
        'an unknown role',
        'a member twice',
        'more than ROTATION_LINE_MOST members',
        'a non-finite speed',
        'an aside member not in the order',
        'a leader number that is not a member',
        'an unknown drop rule',
        'an order input that names a member twice',
        'an order input that names a member not in the line',
        'a pace input of two steps',
        'a pace input that is not a step',
      ]),
    );
  });

  it('refuses a frame of a line at any member past the bound without reading the members', () => {
    // A list over its bound is refused on its length, before any member is
    // read; a list long enough to cost anything is refused on its bytes,
    // before it is parsed. Neither allocates for the members.
    const over = Array.from({ length: MAXIMUM_LINE_MEMBERS + 1 }, () => 'not a member');
    const text = VALID.frame.replace(/"order":\[.*?\]\],/, `"order":${JSON.stringify(over)},`);
    expect(decodeRoomMessage(text)).toMatchObject({ ok: false, refusal: { reason: 'too-long' } });
    const huge = VALID.frame.replace(/"order":\[/, `"order":[${'[1,"in-line"],'.repeat(20_000)}`);
    expect(decodeRoomMessage(huge)).toMatchObject({ ok: false, refusal: { reason: 'too-large' } });
  });

  it('refuses a line order from a room that did not say what its line is', () => {
    // The default fails closed: a room that passes no line accepts no order.
    expect(decodeClientMessage(VALID.order, PHYSICS)).toMatchObject({
      ok: false,
      refusal: { reason: 'bad-value' },
    });
  });
});
