// SPDX-License-Identifier: Apache-2.0

/**
 * A seeded fuzz over the decoder — #768, on `packages/fit/tools/fuzz/`'s
 * precedent.
 *
 * ## What it asserts
 *
 * For every input: the decoder **returns** — it never throws — and what it
 * returns is either a refusal with a reason in `REFUSAL_REASONS`, or a message
 * that re-encodes to text the same decoder accepts as the same message. So an
 * accepted input is a real message, not merely a non-throw — and, since #1908,
 * one inside every bound the schema states (`withinBounds`), from text no
 * longer than `MAXIMUM_MESSAGE_BYTES`.
 *
 * ## What it feeds
 *
 * Mutations of every valid message — a character replaced, inserted, deleted,
 * a span duplicated, the text truncated, a number swapped for an extreme, a
 * bracket run spliced in, an outcome key added (#1908) — plus random printable and random unicode strings.
 * Seeded, so a failure names its seed and case and reproduces.
 *
 * Budget: {@link CASES} cases, well under the five seconds #768 allows. The
 * case carries its own timeout for the reason `packages/fit`'s fuzz does:
 * under `test:coverage`, beside every other file on a two-core runner, the
 * same work takes several times as long as it does alone, and 25 000 cases
 * passed Vitest's 5 s default alone (1.1 s) and failed it there. The timeout is
 * a stop on a wedged loop, not the budget; the budget is the case count.
 */

import { describe, expect, it } from 'vitest';

import {
  decodeClientMessage,
  decodeRoomMessage,
  encodeMessage,
  REFUSAL_REASONS,
  utf8ByteLength,
  type Decoded,
} from './codec';
import { PROTOCOL_VERSION, type ProtocolMessage } from './messages';
import {
  CLIENT_MESSAGE_TYPES,
  MAXIMUM_ITEM_EVENTS,
  MAXIMUM_MESSAGE_BYTES,
  MESSAGE_FIELDS,
  type Field,
  type Shape,
} from './schema';

const SEED = 0x0768_2026;
const CASES = 10_000;
// A room riding a line of 1, 2 and 900, so a mutated line order can be accepted (#3433).
const PHYSICS = { physicsVersion: 1, lineMembers: [1, 2, 900] };

function random(seed: number): { below(limit: number): number } {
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

const SEEDS: readonly string[] = (
  [
    { type: 'hello', protocol: PROTOCOL_VERSION, physicsVersion: 1, ticket: 'abc.DEF-123' },
    { type: 'report', sequence: 7, atMs: 1_727_600_000_000, powerWatts: 250.5, cadenceRpm: 88 },
    { type: 'item-use', sequence: 8, atMs: 1_727_600_000_100 },
    { type: 'lane', sequence: 9, atMs: 1_727_600_000_200, lane: 2 },
    // #3433: a group line's inputs, its settings and its state.
    { type: 'line-press', sequence: 10, atMs: 1_727_600_000_300, press: 'sit-out' },
    { type: 'line-pace', sequence: 11, atMs: 1_727_600_000_400, step: 'up' },
    { type: 'line-order', sequence: 12, atMs: 1_727_600_000_500, frontFirst: [900, 2, 1] },
    {
      type: 'welcome',
      riderId: 2,
      routeRef: { sha256: '0123456789abcdef'.repeat(4) },
      roomConfig: {
        kind: 'ride',
        ridingPosition: 'hoods',
        reportIntervalMs: 500,
        frameIntervalMs: 1000,
        drafting: 'on',
        groupLine: { rulesVersion: 2, drop: 'drop', leader: 'on' },
      },
    },
    {
      type: 'frame',
      tick: 13,
      riders: [
        { riderId: 1, decimetres: 1300, centimetresPerSecond: 950, draftPercent: 30, flags: 0 },
        { riderId: 2, decimetres: 1290, centimetresPerSecond: 960, draftPercent: 25, flags: 0 },
        { riderId: 900, decimetres: 1310, centimetresPerSecond: 955, draftPercent: 0, flags: 8 },
      ],
      line: {
        phase: 'latching',
        order: [
          { riderId: 1, role: 'on-front' },
          { riderId: 900, role: 'second-wheel' },
          { riderId: 2, role: 'latching' },
        ],
        aside: 2,
        speedCentimetresPerSecond: 955,
        leader: 1,
      },
    },
    {
      type: 'welcome',
      riderId: 5,
      routeRef: { sha256: 'fedcba9876543210'.repeat(4) },
      roomConfig: {
        kind: 'race',
        ridingPosition: 'hoods',
        reportIntervalMs: 500,
        frameIntervalMs: 1000,
        drafting: 'on',
        lapRace: { laps: 3, items: 'on' },
      },
    },
    {
      type: 'frame',
      tick: 40,
      ackSequence: 79,
      riders: [
        {
          riderId: 1,
          decimetres: 4_100,
          centimetresPerSecond: 980,
          draftPercent: 0,
          flags: 0,
          raceOffsetCentimetres: -350,
          lane: 0,
          held: 'tow',
          lapsDone: 1,
        },
        {
          riderId: 2,
          decimetres: 4_090,
          centimetresPerSecond: 990,
          draftPercent: 18,
          flags: 1,
          raceOffsetCentimetres: 1_000,
          lane: 2,
          held: 'none',
          lapsDone: 1,
        },
      ],
      itemEvents: [
        { riderId: 1, event: 'pick-up', item: 'tow' },
        { riderId: 2, event: 'hit', item: 'crosswind-gust' },
      ],
    },
    // A lap race's frame with its event list at the bound, so a mutation that
    // adds one reaches `too-long`.
    {
      type: 'frame',
      tick: 41,
      riders: [],
      itemEvents: Array.from({ length: MAXIMUM_ITEM_EVENTS }, () => ({
        riderId: 1,
        event: 'use' as const,
        item: 'tow' as const,
      })),
    },
    {
      type: 'welcome',
      riderId: 2,
      routeRef: { sha256: '0123456789abcdef'.repeat(4) },
      roomConfig: {
        kind: 'ride',
        ridingPosition: 'drops',
        reportIntervalMs: 500,
        frameIntervalMs: 1000,
        drafting: 'off',
      },
    },
    { type: 'refuse', reason: 'room-full' },
    {
      type: 'frame',
      tick: 12,
      ackSequence: 23,
      riders: [
        { riderId: 1, decimetres: 1200, centimetresPerSecond: 950, draftPercent: 0, flags: 0 },
        { riderId: 2, decimetres: 1190, centimetresPerSecond: 960, draftPercent: 25, flags: 2 },
      ],
    },
    { type: 'countdown', startsInMs: 9_000 },
    { type: 'name', riderId: 2, displayName: 'Bea' },
    {
      type: 'standings',
      tick: 12,
      riders: [
        { riderId: 1, gapDeciseconds: -12, wattsPerKilogramTenths: 38, flags: 0 },
        { riderId: 2, gapDeciseconds: 0, wattsPerKilogramTenths: 40, flags: 2 },
      ],
    },
    { type: 'finish', order: [2, 1] },
  ] satisfies ProtocolMessage[]
)
  .map((message) => encodeMessage(message))
  // And JSON that is not a message at all, so the not-an-object path is fed
  // directly rather than only by the odd mutation that happens to reach it.
  .concat(['[{"type":"report"}]', '"hello"', '1e3', 'null']);

const EXTREMES = [
  '1e309',
  '-1',
  '0.5',
  'NaN',
  '9007199254740993',
  '"x"',
  'null',
  'true',
  '[]',
  '{}',
  '-0',
];

function mutate(text: string, rng: { below(limit: number): number }): string {
  const at = rng.below(text.length + 1);
  switch (rng.below(10)) {
    case 0:
      return text.slice(0, at) + String.fromCharCode(32 + rng.below(95)) + text.slice(at + 1);
    case 1:
      return text.slice(0, at) + String.fromCharCode(rng.below(0x10000)) + text.slice(at);
    case 2:
      return text.slice(0, at) + text.slice(at + 1 + rng.below(8));
    case 3: {
      const end = Math.min(text.length, at + rng.below(40));
      return text.slice(0, end) + text.slice(at, end) + text.slice(end);
    }
    case 4:
      return text.slice(0, at);
    case 5:
      return text.replace(/-?\d+(\.\d+)?/, EXTREMES[rng.below(EXTREMES.length)] ?? '0');
    case 6:
      return text.slice(0, at) + '['.repeat(1 + rng.below(6)) + text.slice(at);
    case 7:
      // Up to past the byte limit, so `too-large` is reached.
      return (
        text.slice(0, at) + 'x'.repeat(rng.below(MAXIMUM_MESSAGE_BYTES + 1_000)) + text.slice(at)
      );
    case 8: {
      // An outcome a client must never send, added beside its type (#1908).
      const keys = ['hit', 'raceOffset', 'position', 'held'];
      return text.replace(/^\{/, `{"${keys[rng.below(keys.length)] ?? ''}":1,`);
    }
    default:
      return text.replace(
        /"[a-zA-Z]+":/,
        `"${['lat', '__proto__', 'type', 'constructor', ''][rng.below(5)] ?? ''}":`,
      );
  }
}

function randomText(rng: { below(limit: number): number }): string {
  const length = rng.below(200);
  let out = '';
  const unicode = rng.below(2) === 0;
  for (let index = 0; index < length; index += 1) {
    out += String.fromCharCode(unicode ? rng.below(0x10000) : 32 + rng.below(95));
  }
  return out;
}

/**
 * Whether a decoded value is inside every bound its shape states: no list
 * past its length, no string past its length, no number out of its range and
 * no enum value it does not name (#1908). Walked independently of the decoder,
 * so a check the decoder dropped is a red run here rather than an accepted
 * message holding more than the format allows.
 */
function withinBounds(value: unknown, shape: Shape): boolean {
  switch (shape.kind) {
    case 'integer':
    case 'number':
      return (
        typeof value === 'number' &&
        value >= shape.minimum &&
        value <= shape.maximum &&
        (shape.kind === 'number' || Number.isInteger(value))
      );
    case 'string':
      return typeof value === 'string' && value.length <= shape.maximumLength;
    case 'enum':
      return typeof value === 'string' && shape.values.includes(value);
    case 'object':
      return fieldsWithinBounds(value as Record<string, unknown>, shape.fields);
    case 'array':
      return (
        Array.isArray(value) &&
        value.length <= shape.maximumLength &&
        value.every((item) => withinBounds(item, shape.items))
      );
    case 'rows':
      return (
        Array.isArray(value) &&
        value.length <= shape.maximumLength &&
        value.every((row) => withinBounds(row, shape.row))
      );
    case 'tuple': {
      const record = value as Record<string, unknown>;
      const tail = shape.tail ?? [];
      const set = tail.filter((slot) => record[slot.name] !== undefined).length;
      return (
        (set === 0 || set === tail.length) &&
        [...shape.slots, ...tail].every(
          (slot) =>
            (record[slot.name] === undefined && tail.includes(slot)) ||
            withinBounds(record[slot.name], slot.shape),
        )
      );
    }
  }
}

function fieldsWithinBounds(
  record: Record<string, unknown>,
  fields: Readonly<Record<string, Field>>,
): boolean {
  return (
    Object.keys(record).every((key) => key === 'type' || Object.hasOwn(fields, key)) &&
    Object.entries(fields).every(([key, field]) =>
      record[key] === undefined ? field.optional === true : withinBounds(record[key], field.shape),
    )
  );
}

function holds(decoded: Decoded<ProtocolMessage>, text: string): void {
  if (!decoded.ok) {
    if (!REFUSAL_REASONS.includes(decoded.refusal.reason)) {
      throw new Error(`unknown refusal ${decoded.refusal.reason} for ${JSON.stringify(text)}`);
    }
    return;
  }
  // Nothing past the byte limit was accepted, and what was is inside every bound.
  expect(utf8ByteLength(text)).toBeLessThanOrEqual(MAXIMUM_MESSAGE_BYTES);
  const fields = MESSAGE_FIELDS[decoded.message.type] as Readonly<Record<string, Field>>;
  if (!fieldsWithinBounds(decoded.message as unknown as Record<string, unknown>, fields)) {
    throw new Error(`accepted past a bound: ${JSON.stringify(text)}`);
  }
  const again = encodeMessage(decoded.message);
  const round = (CLIENT_MESSAGE_TYPES as readonly string[]).includes(decoded.message.type)
    ? decodeClientMessage(again, PHYSICS)
    : decodeRoomMessage(again);
  expect(round).toEqual(decoded);
}

describe('the decoder under a seeded fuzz — #768', () => {
  it(`returns a refusal or a real message for ${String(CASES)} inputs, and never throws`, () => {
    const rng = random(SEED);
    const reasons = new Set<string>();
    let accepted = 0;
    for (let index = 0; index < CASES; index += 1) {
      let text = rng.below(10) === 0 ? randomText(rng) : (SEEDS[rng.below(SEEDS.length)] ?? '');
      for (let round = rng.below(3); round >= 0; round -= 1) {
        text = mutate(text, rng);
      }
      let client: Decoded<ProtocolMessage>;
      let room: Decoded<ProtocolMessage>;
      try {
        client = decodeClientMessage(text, PHYSICS);
        room = decodeRoomMessage(text);
      } catch (error) {
        throw new Error(
          `seed ${String(SEED)} case ${String(index)} threw on ${JSON.stringify(text)}: ${String(error)}`,
          { cause: error },
        );
      }
      holds(client, text);
      holds(room, text);
      for (const decoded of [client, room]) {
        if (decoded.ok) {
          accepted += 1;
        } else {
          reasons.add(decoded.refusal.reason);
        }
      }
    }
    // Non-vacuity: the corpus reaches acceptance AND most of the refusals, so
    // a decoder that refused everything, or accepted everything, is a red run.
    expect(accepted).toBeGreaterThan(CASES / 100);
    expect([...reasons]).toEqual(
      expect.arrayContaining([
        'too-large',
        'too-deep',
        'not-json',
        'not-an-object',
        'unknown-type',
        'outcome-from-client',
        'unknown-key',
        'too-long',
        'bad-value',
      ]),
    );
  }, 30_000);
});
