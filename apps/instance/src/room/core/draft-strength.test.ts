// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A draft strength in a room — #4591, the owner's ruling of 2026-12-20 (ADR
 * 0038's amendment of that date): a race rides every rider at the room's, a
 * group ride rides each at their own, and a `draft-strength` message is
 * untrusted input. Read back from what the room SENDS — a second rider's
 * frame — and from `view()`, and held to an independent re-simulation through
 * `@onyourleft/physics` itself, as `drafting.test.ts` is.
 */

import { describe, expect, it } from 'vitest';

import { gradePercent, kilograms, seconds, watts } from '@onyourleft/domain';
import {
  advance,
  draftAtStrength,
  fieldDraftFactors,
  ridingConditions,
  START_OF_RIDE,
  type RideState,
} from '@onyourleft/physics';
import type { Welcome } from '@onyourleft/protocol';

import type { Outbound, Room } from './room.ts';
import {
  DRAFT_STRENGTH_CHANGES_PER_WINDOW,
  DRAFT_STRENGTH_WINDOW_MS,
  roomSettings,
  RoomSettingsError,
} from './settings.ts';
import {
  FLAT_COURSE,
  helloText,
  lastFrame,
  reportText,
  sentTo,
  strengthText,
  testRoom,
} from './room-testing.ts';

const SECOND = 1000;
const LONG = { ...FLAT_COURSE, lengthMetres: 100_000 };
const STEP = { grade: gradePercent(0), duration: seconds(1) } as const;

/** One second: each connection reports its power half a second in; the room ticks at the second. */
function second(room: Room, t: number, powers: Readonly<Record<number, number>>): Outbound[] {
  const now = t * SECOND;
  for (const [connection, power] of Object.entries(powers)) {
    room.receive(Number(connection), reportText(t + 1, now + 500, power), now + 500);
  }
  return room.tick(now + SECOND);
}

function distances(room: Room): number[] {
  return room.view().seats.map((seat) => seat.distanceMetres);
}

/** Ann on connection 1 (rider 0), Bea on 2 (rider 1), started. */
function roomOf(kind: 'race' | 'ride', draftStrengthPercent?: number): Room {
  const room = testRoom({
    kind,
    course: LONG,
    countdownMs: 0,
    ...(draftStrengthPercent === undefined ? {} : { draftStrengthPercent }),
  });
  room.receive(1, helloText('ticket-ann'), 0);
  room.receive(2, helloText('ticket-bea'), 0);
  room.start(0);
  return room;
}

/** The model's own tick of a field: the draft model's `k`, then each rider's strength. */
function modelTick(
  field: readonly RideState[],
  powers: readonly number[],
  strengths: readonly number[],
): { readonly field: RideState[]; readonly draftPercents: number[] } {
  const k = fieldDraftFactors(field.map((ride) => ride.distance)).map((each, index) =>
    draftAtStrength(each, (strengths[index] as number) / 100),
  );
  return {
    field: field.map((ride, index) =>
      advance(
        ride,
        { ...STEP, power: watts(powers[index] as number) },
        ridingConditions(kilograms(70), 'hoods', k[index] as number),
      ),
    ),
    draftPercents: k.map((each) => Math.round((1 - each) * 100)),
  };
}

function draftPercentOf(out: readonly Outbound[], connection: number, riderId: number): number {
  const rider = lastFrame(out, connection).riders.find((each) => each.riderId === riderId);
  if (rider === undefined) throw new Error('no such rider in the frame');
  return rider.draftPercent;
}

/**
 * Ann off a second before Bea, so Bea sits about a metre behind, then both at
 * 250 W for `ticks` seconds — the room beside the model, tick for tick.
 * `during` runs before each tick, and names the strengths the model rides.
 */
function rideBeside(
  room: Room,
  ticks: number,
  during: (t: number) => readonly [number, number],
): { readonly out: Outbound[]; readonly draftPercents: number[] } {
  let model = modelTick([START_OF_RIDE, START_OF_RIDE], [250, 0], during(0));
  let out = second(room, 0, { 1: 250, 2: 0 });
  for (let t = 1; t <= ticks; t += 1) {
    model = modelTick(model.field, [250, 250], during(t));
    out = second(room, t, { 1: 250, 2: 250 });
    expect(distances(room), `tick ${String(t)}`).toEqual(
      model.field.map((ride) => ride.distance as number),
    );
  }
  return { out, draftPercents: model.draftPercents };
}

describe('a room’s draft strength is a setting — #4591', () => {
  const base = { kind: 'race', ridingPosition: 'hoods', course: LONG } as const;

  it('is full unless whoever made the room said otherwise', () => {
    expect(roomSettings(base).draftStrengthPercent).toBe(100);
    expect(roomSettings({ ...base, draftStrengthPercent: 0 }).draftStrengthPercent).toBe(0);
    expect(roomSettings({ ...base, draftStrengthPercent: 50 }).draftStrengthPercent).toBe(50);
  });

  it('refuses a room whose strength is not a whole percent from 0 to 100', () => {
    for (const bad of [-1, 101, 50.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => roomSettings({ ...base, draftStrengthPercent: bad }), String(bad)).toThrow(
        RoomSettingsError,
      );
    }
  });
});

describe('a race is ridden at the room’s strength — #4591', () => {
  it.each([0, 50, 100])(
    'rides both riders at k taken at %i %%, and the frame says the share after it',
    (percent) => {
      const room = roomOf('race', percent);
      const { out, draftPercents } = rideBeside(room, 30, () => [percent, percent]);
      expect([0, 1].map((riderId) => draftPercentOf(out, 1, riderId))).toEqual(draftPercents);
      // Bea, a metre back: about a third of her drag at full strength, half
      // that at 50 %, and none at 0 %.
      const bea = draftPercentOf(out, 1, 1);
      if (percent === 0) expect(bea).toBe(0);
      if (percent === 50) {
        expect(bea).toBeGreaterThan(12);
        expect(bea).toBeLessThan(20);
      }
      if (percent === 100) expect(bea).toBeGreaterThan(25);
    },
  );

  it('at 100 % is the room it was before strengths: the draft model’s own k, bit for bit', () => {
    const room = roomOf('race');
    let field: RideState[] = [START_OF_RIDE, START_OF_RIDE];
    const powers = [[250, 0], ...Array.from({ length: 30 }, () => [250, 250])];
    powers.forEach((power, t) => {
      const k = fieldDraftFactors(field.map((ride) => ride.distance));
      field = field.map((ride, index) =>
        advance(
          ride,
          { ...STEP, power: watts(power[index] as number) },
          ridingConditions(kilograms(70), 'hoods', k[index] as number),
        ),
      );
      second(room, t, { 1: power[0] as number, 2: power[1] as number });
      expect(distances(room)).toEqual(field.map((ride) => ride.distance as number));
    });
  });

  it('refuses a rider’s change while the race runs: the strength is fixed', () => {
    const room = roomOf('race', 50);
    const { out, draftPercents } = rideBeside(room, 20, (t) => {
      // Bea asks for none, and Ann for all of it, mid-race.
      if (t === 10) {
        room.receive(2, strengthText(1000, t * SECOND, 0), t * SECOND);
        room.receive(1, strengthText(1000, t * SECOND, 100), t * SECOND);
      }
      return [50, 50];
    });
    expect([0, 1].map((riderId) => draftPercentOf(out, 2, riderId))).toEqual(draftPercents);
    expect(draftPercentOf(out, 2, 1)).toBeGreaterThan(12);
  });

  it('refuses one before the start too, so nothing is changed and then held to', () => {
    const room = testRoom({ kind: 'race', course: LONG, countdownMs: 0, draftStrengthPercent: 50 });
    room.receive(1, helloText('ticket-ann'), 0);
    room.receive(2, helloText('ticket-bea'), 0);
    // In the lobby.
    expect(room.receive(2, strengthText(1, 0, 0), 0)).toEqual([]);
    room.start(0);
    const { out, draftPercents } = rideBeside(room, 10, () => [50, 50]);
    expect(draftPercentOf(out, 1, 1)).toBe(draftPercents[1]);
    expect(draftPercentOf(out, 1, 1)).toBeGreaterThan(12);
  });
});

describe('a group ride rides each rider at their own strength — #4591', () => {
  it('takes a change mid-ride, and a second rider is sent the first’s corrected place', () => {
    const room = roomOf('ride');
    const { out, draftPercents } = rideBeside(room, 40, (t) => {
      if (t === 20) room.receive(2, strengthText(500, t * SECOND, 0), t * SECOND);
      return [100, t >= 20 ? 0 : 100];
    });
    // Ann's connection: Bea, on Ann's wheel, now takes no draft, and is where
    // the model puts a rider who stopped drafting at second 20.
    const frame = lastFrame(out, 1);
    const bea = frame.riders.find((rider) => rider.riderId === 1);
    expect(bea?.draftPercent).toBe(0);
    expect(bea?.decimetres).toBe(Math.floor((distances(room)[1] as number) * 10));
    // Ann is where the model puts her at her own, full, strength.
    expect(draftPercentOf(out, 1, 0)).toBe(draftPercents[0]);
  });

  it('rides the rider further back than the same ride at full strength', () => {
    const full = roomOf('ride');
    const none = roomOf('ride');
    none.receive(2, strengthText(1, 0, 0), 0);
    for (let t = 0; t <= 60; t += 1) {
      second(full, t, { 1: 250, 2: t === 0 ? 0 : 250 });
      second(none, t, { 1: 250, 2: t === 0 ? 0 : 250 });
    }
    expect(distances(none)[1]).toBeLessThan(distances(full)[1] as number);
  });

  it('changes only the rider whose connection it arrived on', () => {
    const room = roomOf('ride');
    // Ann, in front, turns hers off: Bea behind keeps every bit of her draft.
    const { out, draftPercents } = rideBeside(room, 20, (t) => {
      if (t === 5) room.receive(1, strengthText(500, t * SECOND, 0), t * SECOND);
      return [t >= 5 ? 0 : 100, 100];
    });
    expect(draftPercentOf(out, 2, 0)).toBe(0);
    expect(draftPercentOf(out, 2, 1)).toBe(draftPercents[1]);
    expect(draftPercentOf(out, 2, 1)).toBeGreaterThan(25);
  });

  it('refuses a message naming another rider, and a value out of range, changing nothing', () => {
    const room = roomOf('ride');
    const { out, draftPercents } = rideBeside(room, 20, (t) => {
      if (t === 5) {
        const at = t * SECOND;
        for (const text of [
          `{"type":"draft-strength","sequence":600,"atMs":${String(at)},"percent":0,"riderId":1}`,
          `{"type":"draft-strength","sequence":601,"atMs":${String(at)},"percent":-1}`,
          `{"type":"draft-strength","sequence":602,"atMs":${String(at)},"percent":101}`,
          `{"type":"draft-strength","sequence":603,"atMs":${String(at)},"percent":0.5}`,
          `{"type":"draft-strength","sequence":604,"atMs":${String(at)},"percent":1e999}`,
          `{"type":"draft-strength","sequence":605,"atMs":${String(at)},"percent":null}`,
        ]) {
          // From Ann, about Bea; and from Bea herself, malformed.
          expect(room.receive(1, text, at)).toEqual([]);
          expect(room.receive(2, text, at)).toEqual([]);
        }
      }
      return [100, 100];
    });
    expect(draftPercentOf(out, 1, 1)).toBe(draftPercents[1]);
    expect(draftPercentOf(out, 1, 1)).toBeGreaterThan(25);
  });

  it('drops a flood: so many changes in a window and no more, then takes them again', () => {
    const room = roomOf('ride');
    const flood = DRAFT_STRENGTH_CHANGES_PER_WINDOW;
    let strength = 100;
    const { out, draftPercents } = rideBeside(room, 20, (t) => {
      const at = t * SECOND;
      if (t === 10) {
        // One over the window's count, all inside it: the last is dropped.
        for (let index = 0; index <= flood; index += 1) {
          room.receive(2, strengthText(700 + index, at, 10 + index), at + index);
        }
        strength = 10 + flood - 1;
      }
      if (t === 15) {
        // Still inside the window of the flood's first: dropped as well.
        room.receive(2, strengthText(800, at, 0), 10 * SECOND + DRAFT_STRENGTH_WINDOW_MS - 1);
      }
      return [100, strength];
    });
    expect(draftPercentOf(out, 1, 1)).toBe(draftPercents[1]);
    expect(draftPercentOf(out, 1, 1)).toBeGreaterThan(0);

    // A window later the rider is heard again.
    const at = 10 * SECOND + DRAFT_STRENGTH_WINDOW_MS;
    room.receive(2, strengthText(801, at, 0), at);
    const after = second(room, 21, { 1: 250, 2: 250 });
    expect(draftPercentOf(after, 1, 1)).toBe(0);
  });

  it('takes one only past the last sequence it admitted', () => {
    const room = roomOf('ride');
    const { out } = rideBeside(room, 12, (t) => {
      if (t === 5) room.receive(2, strengthText(900, t * SECOND, 0), t * SECOND);
      // A replay of an older one, and of the same one with another value.
      if (t === 8) {
        room.receive(2, strengthText(899, t * SECOND, 100), t * SECOND);
        room.receive(2, strengthText(900, t * SECOND, 100), t * SECOND);
      }
      return [100, t >= 5 ? 0 : 100];
    });
    expect(draftPercentOf(out, 1, 1)).toBe(0);
  });

  it('keeps a rider’s strength across a rejoin, and takes the new connection’s first sequence', () => {
    const room = roomOf('ride');
    room.receive(2, strengthText(900, 0, 0), 0);
    second(room, 0, { 1: 250, 2: 0 });
    second(room, 1, { 1: 250, 2: 250 });
    room.disconnect(2, 2 * SECOND);
    room.receive(3, helloText('ticket-bea'), 2 * SECOND);
    let out = second(room, 2, { 1: 250, 3: 250 });
    expect(draftPercentOf(out, 1, 1)).toBe(0);
    room.receive(3, strengthText(1, 3 * SECOND, 100), 3 * SECOND);
    out = second(room, 3, { 1: 250, 3: 250 });
    expect(draftPercentOf(out, 1, 1)).toBeGreaterThan(25);
  });

  // The review of #4601: a session that never held the strength — an app
  // started again, a page loaded again, a second device — has only the
  // welcome to learn it from, and says nothing itself.
  it('welcomes a new connection on a seat that kept a strength at that strength, and rides it there', () => {
    const room = roomOf('ride');
    room.receive(2, strengthText(900, 0, 0), 0);
    second(room, 0, { 1: 250, 2: 0 });
    second(room, 1, { 1: 250, 2: 250 });
    room.disconnect(2, 2 * SECOND);
    const welcome = sentTo(room.receive(3, helloText('ticket-bea'), 2 * SECOND), 3).find(
      (message): message is Welcome => message.type === 'welcome',
    );
    expect(welcome?.roomConfig.draftStrengthPercent).toBe(0);
    // And the frames agree with it, with nothing said on the new connection.
    for (let t = 2; t < 10; t += 1) {
      expect(draftPercentOf(second(room, t, { 1: 250, 3: 250 }), 1, 1), String(t)).toBe(0);
    }
    // Ann, who never moved hers, is welcomed at the room's on her own rejoin.
    room.disconnect(1, 10 * SECOND);
    const anns = sentTo(room.receive(4, helloText('ticket-ann'), 10 * SECOND), 4).find(
      (message): message is Welcome => message.type === 'welcome',
    );
    expect(anns?.roomConfig.draftStrengthPercent).toBe(100);
  });

  it('welcomes a second connection that takes the seat from the first at the seat’s strength', () => {
    const room = roomOf('ride');
    room.receive(2, strengthText(1, 0, 35), 0);
    second(room, 0, { 1: 250, 2: 250 });
    // No disconnect: the same rider's ticket on another socket.
    const welcome = sentTo(room.receive(3, helloText('ticket-bea'), SECOND), 3).find(
      (message): message is Welcome => message.type === 'welcome',
    );
    expect(welcome?.roomConfig.draftStrengthPercent).toBe(35);
  });
});

describe('who is told the strength — #4591, protocol version 7', () => {
  function welcomed(protocol: number | undefined, percent: number): Welcome {
    const room = testRoom({ kind: 'race', course: LONG, draftStrengthPercent: percent });
    const out = room.receive(
      1,
      helloText('ticket-ann', protocol === undefined ? {} : { protocol }),
      0,
    );
    const welcome = sentTo(out, 1).find(
      (message): message is Welcome => message.type === 'welcome',
    );
    if (welcome === undefined) throw new Error('no welcome');
    return welcome;
  }

  it('says the room’s strength in the welcome, before the start', () => {
    expect(welcomed(undefined, 50).roomConfig.draftStrengthPercent).toBe(50);
    expect(welcomed(7, 0).roomConfig.draftStrengthPercent).toBe(0);
  });

  it('sends a version-5 or version-6 client no key it would refuse', () => {
    for (const protocol of [5, 6]) {
      expect('draftStrengthPercent' in welcomed(protocol, 50).roomConfig, String(protocol)).toBe(
        false,
      );
    }
  });
});
