// SPDX-License-Identifier: Apache-2.0

/**
 * The encoder and the bounded decoder.
 *
 * ## What the decoder refuses, and in what order
 *
 * Each refusal has its own {@link RefusalReason}, so a room can count them
 * apart and a test can hold each check to its own red case:
 *
 * | Order | Reason | When |
 * |---|---|---|
 * | 1 | `too-large` | over {@link MAXIMUM_MESSAGE_BYTES} of UTF-8 — **before parsing** |
 * | 2 | `too-deep` | nested past {@link MAXIMUM_NESTING_DEPTH} — **before parsing**, by a scan that never recurses |
 * | 3 | `not-json` | `JSON.parse` refuses it |
 * | 4 | `not-an-object` | valid JSON that is not an object |
 * | 5 | `unknown-type` | no `type`, or one this direction does not receive |
 * | 6 | `protocol-mismatch` | a hello from a version not in {@link ACCEPTED_PROTOCOL_VERSIONS} — read before any other field, because a newer build's hello may carry fields this one does not know |
 * | 7 | `physics-mismatch` | a hello from another physics version (ADR 0028 D-2 rule 5) |
 * | 8 | `outcome-from-client` | a client message carrying a key in {@link CLIENT_OUTCOME_FIELDS} — a hit, an offset, a position: the room's to decide, never a client's to claim (#1908, ADR 0060 D-5.4) |
 * | 9 | `unknown-key` | a key the format does not have, at any depth (ADR 0017 D-4's choice) |
 * | 10 | `missing-key` | a required key absent |
 * | 11 | `too-long` | an array over its stated bound |
 * | 12 | `bad-value` | a value of the wrong type, out of range, not matching its pattern, or repeated where it must be distinct |
 * | 13 | `bad-value` | a relation between fields the schema cannot state ({@link readRelations}, #3433): a group line in a race, a frame rider flagged finished, a line member who is not a rider of the frame, an aside member or a leader not in the line, a leader who is a bot, a line order that is not the room's line |
 *
 * ⚠️ **The decoder never throws.** Malformed input from a stranger is the
 * normal case for a room, and a throw is a code path the caller has to
 * remember; a {@link Decoded} cannot be ignored by accident.
 * `decode-fuzz.test.ts` holds it to that.
 *
 * ⚠️ **A refusal's detail names a path and a rule, never a value.** It is
 * built from the schema's own words and the key's name (truncated), so a log
 * line of refusals cannot become a place a stranger's payload is kept.
 */

import type {
  ClientMessage,
  Frame,
  LineOrder,
  ProtocolMessage,
  RoomMessage,
  Welcome,
} from './messages';
import { ACCEPTED_PROTOCOL_VERSIONS, FLAG_BOT, FLAG_FINISHED, PROTOCOL_VERSION } from './messages';
import {
  CLIENT_MESSAGE_TYPES,
  CLIENT_OUTCOME_FIELDS,
  MAXIMUM_MESSAGE_BYTES,
  MAXIMUM_NESTING_DEPTH,
  MESSAGE_FIELDS,
  MINIMUM_LINE_MEMBERS,
  ROOM_MESSAGE_TYPES,
  type Field,
  type Shape,
} from './schema';

/** Why a message was refused. */
export type RefusalReason =
  | 'too-large'
  | 'too-deep'
  | 'not-json'
  | 'not-an-object'
  | 'unknown-type'
  | 'protocol-mismatch'
  | 'physics-mismatch'
  | 'outcome-from-client'
  | 'unknown-key'
  | 'missing-key'
  | 'too-long'
  | 'bad-value';

/** Every reason, for a caller that counts them and a test that walks them. */
export const REFUSAL_REASONS: readonly RefusalReason[] = [
  'too-large',
  'too-deep',
  'not-json',
  'not-an-object',
  'unknown-type',
  'protocol-mismatch',
  'physics-mismatch',
  'outcome-from-client',
  'unknown-key',
  'missing-key',
  'too-long',
  'bad-value',
];

export interface Refusal {
  readonly reason: RefusalReason;
  /** A path and a rule, for a log. Never a value from the message. */
  readonly detail: string;
}

export type Decoded<M> =
  { readonly ok: true; readonly message: M } | { readonly ok: false; readonly refusal: Refusal };

/** What a room expects of a client, beyond this package's own version. */
export interface DecodeExpectations {
  /** The room's `@onyourleft/physics` `PHYSICS_VERSION`. */
  readonly physicsVersion: number;
  /**
   * The room rider numbers of the group line the room is riding, for a
   * {@link LineOrder} (#3433, ADR 0104 D-3.7): an order must name each of
   * them once and nobody else. **Absent where the room has no line**, and a
   * `line-order` is then refused: a room that forgot to say what its line is
   * accepts no order, rather than any.
   */
  readonly lineMembers?: readonly number[];
}

/** Thrown by {@link encodeMessage} for a message this format cannot carry. Only ever our own code's mistake. */
export class ProtocolEncodeError extends Error {
  override readonly name = 'ProtocolEncodeError';
  readonly refusal: Refusal;
  constructor(refusal: Refusal) {
    super(`this message cannot be encoded: ${refusal.reason} — ${refusal.detail}`);
    this.refusal = refusal;
  }
}

/**
 * Internal: unwinds the walk to the one place a refusal becomes a result.
 *
 * ⚠️ A field assigned in the constructor, never a parameter property: a room
 * (`apps/instance`) runs this file under Node's type stripping, which erases
 * types and transforms nothing, so `constructor(readonly refusal)` is a syntax
 * error there (`erasableSyntaxOnly`, #779).
 */
class Refused extends Error {
  readonly refusal: Refusal;
  constructor(refusal: Refusal) {
    super(refusal.reason);
    this.refusal = refusal;
  }
}

function refuse(reason: RefusalReason, detail: string): never {
  throw new Refused({ reason, detail });
}

/**
 * UTF-8 length of `text`, counting no further than `stopAfter + 1`.
 *
 * By hand, because `TextEncoder` is not ECMAScript and this package's
 * `lib: ["ES2024"]` cannot name it. A lone surrogate counts three bytes, which
 * is what an encoder writes for its replacement character.
 */
export function utf8ByteLength(text: string, stopAfter = Number.POSITIVE_INFINITY): number {
  let bytes = 0;
  for (let index = 0; index < text.length && bytes <= stopAfter; index += 1) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) {
      bytes += 1;
    } else if (unit < 0x800) {
      bytes += 2;
    } else if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/** The deepest bracket nesting outside strings. A scan, not a parse: it never recurses. */
function nestingDepth(text: string, stopAfter: number): number {
  let depth = 0;
  let deepest = 0;
  let inString = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (inString) {
      if (character === '\\') {
        index += 1;
      } else if (character === '"') {
        inString = false;
      }
    } else if (character === '"') {
      inString = true;
    } else if (character === '{' || character === '[') {
      depth += 1;
      if (depth > deepest) {
        deepest = depth;
        if (deepest > stopAfter) {
          return deepest;
        }
      }
    } else if (character === '}' || character === ']') {
      depth -= 1;
    }
  }
  return deepest;
}

/** A key's name, short and quoted, for a detail line. */
function named(key: string): string {
  return JSON.stringify(key.length > 40 ? `${key.slice(0, 40)}…` : key);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readFields(
  record: Record<string, unknown>,
  fields: Readonly<Record<string, Field>>,
  path: string,
  ignore: readonly string[] = [],
): Record<string, unknown> {
  for (const key of Object.keys(record)) {
    if (!Object.hasOwn(fields, key) && !ignore.includes(key)) {
      refuse('unknown-key', `${path} carries ${named(key)}, which is not part of this format`);
    }
  }
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(fields)) {
    const value = record[key];
    if (value === undefined) {
      if (field.optional !== true) {
        refuse('missing-key', `${path} is missing ${named(key)}`);
      }
      continue;
    }
    out[key] = readValue(value, field.shape, `${path}.${key}`);
  }
  return out;
}

function readValue(value: unknown, shape: Shape, path: string): unknown {
  switch (shape.kind) {
    case 'integer':
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return refuse('bad-value', `${path} must be a finite number`);
      }
      if (shape.kind === 'integer' && !Number.isInteger(value)) {
        return refuse('bad-value', `${path} must be a whole number`);
      }
      if (value < shape.minimum || value > shape.maximum) {
        return refuse(
          'bad-value',
          `${path} must be between ${String(shape.minimum)} and ${String(shape.maximum)}`,
        );
      }
      // `-0` is refused nowhere and re-encodes as `0`; normalise it here so a
      // decoded message is the one its own encoding decodes to.
      return value === 0 ? 0 : value;
    }
    case 'string': {
      if (typeof value !== 'string') {
        return refuse('bad-value', `${path} must be a string`);
      }
      if (value.length > shape.maximumLength || !shape.pattern.test(value)) {
        return refuse('bad-value', `${path} is not in the expected form`);
      }
      return value;
    }
    case 'enum': {
      if (typeof value !== 'string' || !shape.values.includes(value)) {
        return refuse('bad-value', `${path} must be one of ${shape.values.join(', ')}`);
      }
      return value;
    }
    case 'object': {
      if (!isRecord(value)) {
        return refuse('bad-value', `${path} must be an object`);
      }
      return readFields(value, shape.fields, path);
    }
    case 'array': {
      const items = readList(value, shape.maximumLength, path).map((item, index) =>
        readValue(item, shape.items, `${path}[${String(index)}]`),
      );
      if (shape.distinct === true && new Set(items).size !== items.length) {
        return refuse('bad-value', `${path} must not repeat an item`);
      }
      return items;
    }
    case 'tuple': {
      const tail = shape.tail ?? [];
      const whole = shape.slots.length + tail.length;
      if (
        !Array.isArray(value) ||
        (value.length !== shape.slots.length && (tail.length === 0 || value.length !== whole))
      ) {
        return refuse(
          'bad-value',
          tail.length === 0
            ? `${path} must be ${String(shape.slots.length)} values`
            : `${path} must be ${String(shape.slots.length)} or ${String(whole)} values`,
        );
      }
      const slots = value.length === shape.slots.length ? shape.slots : [...shape.slots, ...tail];
      const out: Record<string, unknown> = {};
      slots.forEach((slot, index) => {
        out[slot.name] = readValue(value[index], slot.shape, `${path}[${String(index)}]`);
      });
      return out;
    }
    case 'rows': {
      const rows = readList(value, shape.maximumLength, path).map(
        (row, index) =>
          readValue(row, shape.row, `${path}[${String(index)}]`) as Record<string, unknown>,
      );
      const first = shape.row.slots[0]?.name ?? '';
      if (new Set(rows.map((row) => row[first])).size !== rows.length) {
        return refuse('bad-value', `${path} must not repeat a ${first}`);
      }
      return rows;
    }
  }
}

function readList(value: unknown, maximumLength: number, path: string): readonly unknown[] {
  if (!Array.isArray(value)) {
    return refuse('bad-value', `${path} must be a list`);
  }
  if (value.length > maximumLength) {
    return refuse('too-long', `${path} holds more than ${String(maximumLength)}`);
  }
  return value;
}

/**
 * The relations between fields that a {@link Shape} cannot state — #3433.
 * Run on a message the schema has already accepted, so every value here is
 * of its declared shape.
 *
 * @param againstLine whether a `line-order` is held to
 *   {@link DecodeExpectations.lineMembers}. Only a room knows its line; the
 *   encoder, which checks what the format can carry, does not.
 */
function readRelations(
  message: ProtocolMessage,
  expectations: DecodeExpectations | undefined,
  againstLine: boolean,
): void {
  switch (message.type) {
    case 'welcome':
      return readWelcomeRelations(message);
    case 'frame':
      return readFrameRelations(message);
    case 'line-order':
      if (againstLine) readOrderRelations(message, expectations);
      return;
    default:
      return;
  }
}

/** ADR 0104 D-1.3: a group line is in a room of kind `ride` and nowhere else. */
function readWelcomeRelations(welcome: Welcome): void {
  if (welcome.roomConfig.groupLine !== undefined && welcome.roomConfig.kind !== 'ride') {
    refuse('bad-value', 'welcome.roomConfig.groupLine is only in a room of kind ride');
  }
}

function readFrameRelations(frame: Frame): void {
  const flags = new Map<number, number>();
  frame.riders.forEach((rider, index) => {
    // FLAG_FINISHED is a standings flag; widening the slot for FLAG_BOT must not admit it.
    if ((rider.flags & FLAG_FINISHED) !== 0) {
      refuse('bad-value', `frame.riders[${String(index)}][4] must not carry the finished flag`);
    }
    flags.set(rider.riderId, rider.flags);
  });
  const { line } = frame;
  if (line === undefined) return;
  if (line.order.length < MINIMUM_LINE_MEMBERS) {
    refuse('bad-value', `frame.line.order holds fewer than ${String(MINIMUM_LINE_MEMBERS)}`);
  }
  line.order.forEach((member, index) => {
    if (!flags.has(member.riderId)) {
      refuse('bad-value', `frame.line.order[${String(index)}][0] must be a rider of this frame`);
    }
  });
  const members = new Set(line.order.map((member) => member.riderId));
  if (line.aside !== undefined && !members.has(line.aside)) {
    refuse('bad-value', 'frame.line.aside must be a member of the line’s order');
  }
  if (line.leader !== undefined) {
    if (!members.has(line.leader)) {
      refuse('bad-value', 'frame.line.leader must be a member of the line’s order');
    }
    // ADR 0104 D-3.6: the leader is always a person in the room, never a bot.
    if (((flags.get(line.leader) ?? 0) & FLAG_BOT) !== 0) {
      refuse('bad-value', 'frame.line.leader must be a human, never a bot');
    }
  }
}

/** ADR 0104 D-3.7: the order of the line the room is riding — each member once, nobody else. */
function readOrderRelations(order: LineOrder, expectations: DecodeExpectations | undefined): void {
  const line = expectations?.lineMembers;
  if (line === undefined) {
    return refuse('bad-value', 'line-order arrived where there is no line to order');
  }
  order.frontFirst.forEach((riderId, index) => {
    if (!line.includes(riderId)) {
      refuse('bad-value', `line-order.frontFirst[${String(index)}] must be a member of the line`);
    }
  });
  if (order.frontFirst.length !== new Set(line).size) {
    refuse('bad-value', 'line-order.frontFirst must name every member of the line');
  }
}

function decodeWith<M extends ProtocolMessage>(
  text: string,
  accepted: readonly M['type'][],
  expectations: DecodeExpectations | undefined,
  againstLine = true,
): Decoded<M> {
  try {
    if (typeof text !== 'string') {
      refuse('not-json', 'a message must be text');
    }
    if (utf8ByteLength(text, MAXIMUM_MESSAGE_BYTES) > MAXIMUM_MESSAGE_BYTES) {
      refuse('too-large', `a message is at most ${String(MAXIMUM_MESSAGE_BYTES)} bytes`);
    }
    if (nestingDepth(text, MAXIMUM_NESTING_DEPTH) > MAXIMUM_NESTING_DEPTH) {
      refuse('too-deep', `a message nests at most ${String(MAXIMUM_NESTING_DEPTH)} deep`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      refuse('not-json', 'a message must be JSON');
    }
    if (!isRecord(parsed)) {
      refuse('not-an-object', 'a message must be a JSON object');
    }
    const type = parsed['type'];
    if (typeof type !== 'string' || !(accepted as readonly string[]).includes(type)) {
      refuse('unknown-type', 'the message type is not one this side receives');
    }
    const messageType = type as M['type'];
    if (messageType === 'hello') {
      readHandshake(parsed, expectations);
    }
    if ((CLIENT_MESSAGE_TYPES as readonly string[]).includes(messageType)) {
      for (const key of Object.keys(parsed)) {
        if (CLIENT_OUTCOME_FIELDS.includes(key)) {
          refuse(
            'outcome-from-client',
            `${messageType} carries ${named(key)}, an outcome the room decides`,
          );
        }
      }
    }
    const fields = readFields(parsed, MESSAGE_FIELDS[messageType], messageType, ['type']);
    const message = { type: messageType, ...fields } as M;
    readRelations(message, expectations, againstLine);
    return { ok: true, message };
  } catch (error) {
    if (error instanceof Refused) {
      return { ok: false, refusal: error.refusal };
    }
    throw error;
  }
}

/**
 * The version handshake, read before any other field of a hello: a newer
 * client's hello may carry fields this build has never heard of, and the
 * honest answer to it is "a different version", not "an unknown key".
 */
function readHandshake(
  hello: Record<string, unknown>,
  expectations: DecodeExpectations | undefined,
): void {
  const protocol = hello['protocol'];
  if (typeof protocol !== 'number' || !ACCEPTED_PROTOCOL_VERSIONS.includes(protocol)) {
    refuse('protocol-mismatch', `this room speaks protocol ${String(PROTOCOL_VERSION)}`);
  }
  if (expectations === undefined || hello['physicsVersion'] !== expectations.physicsVersion) {
    refuse('physics-mismatch', 'this room re-simulates with a different physics version');
  }
}

/**
 * Decode what a **room** receives: a `hello`, a `report`, in a lap race an
 * `item-use` or a `lane` (#1908), and in a group line a `line-press`, a
 * `line-pace` or a `line-order` (#3433); nothing else.
 *
 * @param expectations the room's own physics version, which a hello must
 *   share, and its group line's members, which a `line-order` must name.
 */
export function decodeClientMessage(
  text: string,
  expectations: DecodeExpectations,
): Decoded<ClientMessage> {
  return decodeWith<ClientMessage>(text, CLIENT_MESSAGE_TYPES, expectations);
}

/** Decode what a **client** receives: a `welcome`, `refuse`, `frame`, `countdown`, `name`, `standings` or `finish`. */
export function decodeRoomMessage(text: string): Decoded<RoomMessage> {
  return decodeWith<RoomMessage>(text, ROOM_MESSAGE_TYPES, undefined);
}

function toWire(value: unknown, shape: Shape): unknown {
  switch (shape.kind) {
    case 'object':
      return fieldsToWire(value as Record<string, unknown>, shape.fields);
    case 'array':
      return (value as readonly unknown[]).map((item) => toWire(item, shape.items));
    case 'tuple': {
      const record = value as Record<string, unknown>;
      const tail = shape.tail ?? [];
      // The tail goes on the wire if any of it is set; a part-set tail then
      // writes a `null` the decoder refuses, so encodeMessage throws on it.
      const slots = tail.some((slot) => record[slot.name] !== undefined)
        ? [...shape.slots, ...tail]
        : shape.slots;
      return slots.map((slot) => toWire(record[slot.name], slot.shape));
    }
    case 'rows':
      return (value as readonly unknown[]).map((row) => toWire(row, shape.row));
    default:
      return value;
  }
}

function fieldsToWire(
  record: Record<string, unknown>,
  fields: Readonly<Record<string, Field>>,
): Record<string, unknown> {
  // Driven by the table rather than by a spread of the message, so a property a
  // caller hung on the object is not written into a frame the other side then
  // refuses as an unknown key.
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(fields)) {
    const value = record[key];
    if (value !== undefined) {
      out[key] = toWire(value, field.shape);
    }
  }
  return out;
}

/**
 * Encode a message as the JSON text a WebSocket frame carries.
 *
 * ⚠️ **What it writes is decoded before it is returned**, with the decoder the
 * other side runs, and a message that would be refused throws
 * {@link ProtocolEncodeError} instead. So `decode(encode(m)) ≡ m` holds for
 * everything `encode` returns, and a `NaN`, a negative power or a rider list
 * over the bound is our own bug caught here rather than a refusal at a room.
 * The one check it cannot make is a `line-order` against the room's line,
 * which only the room knows ({@link DecodeExpectations.lineMembers}).
 */
export function encodeMessage(message: ProtocolMessage): string {
  const fields = MESSAGE_FIELDS[message.type] as Readonly<Record<string, Field>>;
  const text = JSON.stringify({
    type: message.type,
    ...fieldsToWire(message as unknown as Record<string, unknown>, fields),
  });
  const decoded = (CLIENT_MESSAGE_TYPES as readonly string[]).includes(message.type)
    ? decodeWith<ClientMessage>(
        text,
        CLIENT_MESSAGE_TYPES,
        message.type === 'hello' ? { physicsVersion: message.physicsVersion } : undefined,
        // A line order is held to the room's line where the room decodes it.
        false,
      )
    : decodeWith<RoomMessage>(text, ROOM_MESSAGE_TYPES, undefined);
  if (!decoded.ok) {
    throw new ProtocolEncodeError(decoded.refusal);
  }
  return text;
}
