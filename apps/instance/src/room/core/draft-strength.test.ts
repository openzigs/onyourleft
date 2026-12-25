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
        ridingConditions(kilograms(70), 'hoods', k[index]),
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
          ridingConditions(kilograms(70), 'hoods', k[index]),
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

  it('admits so many changes in a window and no more, then takes them again', () => {
    const room = roomOf('ride');
    const count = DRAFT_STRENGTH_CHANGES_PER_WINDOW;
    const { out, draftPercents } = rideBeside(room, 20, (t) => {
      if (t === 10) {
        // The window's count and one more, at one instant half a second into
        // the tick: the last of the count is ridden, and the one past it is
        // not — not on the tick that ends inside the window.
        const at = t * SECOND + 500;
        for (let index = 0; index < count; index += 1) {
          room.receive(2, strengthText(700 + index, at, index === count - 1 ? 0 : 90), at);
        }
        room.receive(2, strengthText(700 + count, at, 60), at);
      }
      // #4716: and once the window has passed, the one that waited is.
      return [100, t < 10 ? 100 : t === 10 ? 0 : 60];
    });
    expect(draftPercentOf(out, 1, 1)).toBe(draftPercents[1]);
    expect(draftPercentOf(out, 1, 1)).toBeGreaterThan(0);

    // A window later the rider is heard again, at once.
    const at = 21 * SECOND;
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

/**
 * #4716, the last review of #4712. A link that stalls hands the room its
 * backlog at one instant. The room admitted the window's count and DROPPED
 * the rest, so it kept the eighth figure while the session that said them
 * took a frame's `ackSequence` past the last as the room holding the last —
 * and the next welcome, at the eighth, read as a setting from somewhere else.
 * The room now keeps the newest one past the count and takes it when the
 * window has passed. The count itself stays.
 */
describe('a burst of strengths past the window’s count — #4716', () => {
  const COUNT = DRAFT_STRENGTH_CHANGES_PER_WINDOW;

  /** Bea's welcome on a new connection, as a rejoin is told the seat's strength. */
  function rejoined(room: Room, connection: number, nowMs: number): Welcome | undefined {
    return sentTo(room.receive(connection, helloText('ticket-bea'), nowMs), connection).find(
      (message): message is Welcome => message.type === 'welcome',
    );
  }

  /** Ann a second ahead, then both at 250 W to the tick at `seconds`: Bea is on her wheel. */
  function onTheWheel(room: Room, seconds: number): void {
    second(room, 0, { 1: 250, 2: 0 });
    for (let t = 1; t < seconds; t += 1) second(room, t, { 1: 250, 2: 250 });
  }

  /**
   * From Bea, at one instant: the window's count, ending at `last`, then
   * `past` in order — the first sequence is `from`.
   */
  function burst(
    room: Room,
    from: number,
    nowMs: number,
    last: number,
    past: readonly number[],
    count = COUNT,
  ): void {
    for (let index = 0; index < count; index += 1) {
      room.receive(2, strengthText(from + index, nowMs, index === count - 1 ? last : 90), nowMs);
    }
    past.forEach((percent, index) => {
      room.receive(2, strengthText(from + count + index, nowMs, percent), nowMs);
    });
  }

  /** A tick at `nowMs`, each of `connections` having reported 250 W just before it. */
  function tickAt(
    room: Room,
    sequence: number,
    nowMs: number,
    connections: readonly number[],
  ): Outbound[] {
    for (const connection of connections) {
      room.receive(connection, reportText(sequence, nowMs - 1, 250), nowMs - 1);
    }
    return room.tick(nowMs);
  }

  it('holds the newest of the burst once the window has passed, with nothing more said', () => {
    const room = roomOf('ride');
    const { out, draftPercents } = rideBeside(room, 20, (t) => {
      // Five past the count: only the last of them is ever ridden.
      if (t === 10) burst(room, 700, t * SECOND + 500, 0, [10, 20, 30, 40, 60]);
      return [100, t < 10 ? 100 : t === 10 ? 0 : 60];
    });
    // Read off Ann's frame, and tick for tick off the model (`rideBeside`).
    expect(draftPercentOf(out, 1, 1)).toBe(draftPercents[1]);
    expect(draftPercentOf(out, 1, 1)).toBeGreaterThan(0);
  });

  it('welcomes a rejoin at the newest of the burst, after the window and inside it', () => {
    // After: the tick that ends the window took it.
    const after = roomOf('ride');
    onTheWheel(after, 10);
    burst(after, 700, 10 * SECOND + 500, 0, [10, 60]);
    for (let t = 10; t < 13; t += 1) second(after, t, { 1: 250, 2: 250 });
    after.disconnect(2, 13 * SECOND);
    expect(rejoined(after, 3, 13 * SECOND)?.roomConfig.draftStrengthPercent).toBe(60);

    // Inside: no tick has come, and the welcome must not say the figure the
    // rider has already moved on from.
    const inside = roomOf('ride');
    onTheWheel(inside, 10);
    const at = 10 * SECOND + 100;
    burst(inside, 700, at, 0, [10, 60]);
    inside.disconnect(2, at + 100);
    expect(rejoined(inside, 3, at + 200)?.roomConfig.draftStrengthPercent).toBe(60);
    // And the seat rides there, with nothing said on the new connection.
    const out = second(inside, 10, { 1: 250, 3: 250 });
    expect(draftPercentOf(out, 1, 1)).toBeGreaterThan(0);
    // At 0 %, behind a count that ended at 50 %: no draft is taken at all.
    const none = roomOf('ride');
    onTheWheel(none, 10);
    burst(none, 700, at, 50, [10, 0]);
    none.disconnect(2, at + 100);
    expect(rejoined(none, 3, at + 200)?.roomConfig.draftStrengthPercent).toBe(0);
    expect(draftPercentOf(second(none, 10, { 1: 250, 3: 250 }), 1, 1)).toBe(0);
  });

  it('keeps the count: the strength that waited is the first change of the window it is taken in', () => {
    const room = roomOf('ride');
    onTheWheel(room, 10);
    // The count ends at 0 %; 100 % waits.
    burst(room, 700, 10 * SECOND + 100, 0, [100]);
    // 900 ms into the window: still the count's last.
    expect(draftPercentOf(tickAt(room, 11, 11 * SECOND, [1, 2]), 1, 1)).toBe(0);
    // The window has passed: 100 % is taken, and a new window begins with it.
    expect(draftPercentOf(tickAt(room, 12, 12 * SECOND, [1, 2]), 1, 1)).toBeGreaterThan(0);
    // So that window has room for one fewer than the count: the count's last
    // message, at 100 %, waits behind the 0 % before it.
    burst(room, 800, 12 * SECOND + 100, 0, [100], COUNT - 1);
    expect(draftPercentOf(tickAt(room, 13, 12 * SECOND + 600, [1, 2]), 1, 1)).toBe(0);
    expect(draftPercentOf(tickAt(room, 14, 13 * SECOND, [1, 2]), 1, 1)).toBeGreaterThan(0);
  });

  it('does not put an older strength back: a change admitted after the window outranks the one that waited', () => {
    const room = roomOf('ride');
    onTheWheel(room, 10);
    burst(room, 700, 10 * SECOND + 100, 50, [100]);
    // The tick at 11 s is inside the window, so 100 % still waits …
    second(room, 10, { 1: 250, 2: 250 });
    // … and the rider's next change arrives after it, before any tick.
    room.receive(2, strengthText(900, 11 * SECOND + 200, 0), 11 * SECOND + 200);
    for (let t = 11; t < 16; t += 1) {
      expect(draftPercentOf(second(room, t, { 1: 250, 2: 250 }), 1, 1), String(t)).toBe(0);
    }
  });

  it('takes a waiting strength only past the newest sequence it has seen', () => {
    const room = roomOf('ride');
    onTheWheel(room, 10);
    const at = 10 * SECOND + 100;
    // Sequences 700 to 707 are the count; 708 waits, at 0 %.
    burst(room, 700, at, 50, [0]);
    // A replay of the one that waits with another value, and of an older one.
    room.receive(2, strengthText(700 + COUNT, at, 100), at);
    room.receive(2, strengthText(700 + COUNT - 3, at, 100), at);
    second(room, 10, { 1: 250, 2: 250 });
    for (let t = 11; t < 14; t += 1) {
      expect(draftPercentOf(second(room, t, { 1: 250, 2: 250 }), 1, 1), String(t)).toBe(0);
    }
  });

  // #4764, the review of #4762. A rejoin takes the strength that waited at
  // once (`room.ts` §`attach`), which is the one change past the count the
  // room allows. The window and its count are the SEAT's, so they carry over:
  // were they the connection's, every reconnect would be a count of its own.
  describe('a rejoin inside the window keeps the window’s count — #4764', () => {
    const at = 10 * SECOND + 100;

    it('lets the new connection change nothing more in a window the old one spent', () => {
      const room = roomOf('ride');
      onTheWheel(room, 10);
      // The count ends at 0 %, 100 % waits, and the rejoin takes it.
      burst(room, 700, at, 0, [100]);
      room.disconnect(2, at + 100);
      expect(rejoined(room, 3, at + 200)?.roomConfig.draftStrengthPercent).toBe(100);
      // One more on the new connection, 300 ms into the same window: it waits.
      room.receive(3, strengthText(1, at + 300, 0), at + 300);
      // 900 ms into the window, the seat is ridden at the figure the rejoin took …
      expect(draftPercentOf(tickAt(room, 11, 11 * SECOND, [1, 3]), 1, 1)).toBeGreaterThan(0);
      // … and the one that waited is taken when the window has passed.
      expect(draftPercentOf(tickAt(room, 12, 12 * SECOND, [1, 3]), 1, 1)).toBe(0);
    });

    it('lets it make the one change the old connection had left, and no more', () => {
      const room = roomOf('ride');
      onTheWheel(room, 10);
      // One short of the count, ending at 0 %: nothing waits at the rejoin.
      burst(room, 700, at, 0, [], COUNT - 1);
      room.disconnect(2, at + 100);
      expect(rejoined(room, 3, at + 200)?.roomConfig.draftStrengthPercent).toBe(0);
      // The count's last, at 100 %, is taken; the 0 % after it waits behind it.
      room.receive(3, strengthText(1, at + 300, 100), at + 300);
      room.receive(3, strengthText(2, at + 300, 0), at + 300);
      expect(draftPercentOf(tickAt(room, 11, 11 * SECOND, [1, 3]), 1, 1)).toBeGreaterThan(0);
      expect(draftPercentOf(tickAt(room, 12, 12 * SECOND, [1, 3]), 1, 1)).toBe(0);
    });

    // #4785: and its START. Were the window begun again at the rejoin, the
    // rider's newest strength would be held back by up to a second more at
    // every reconnect. Rejoined 800 ms in; the window ends 200 ms later.
    it('takes the new connection’s waiting strength when the old one’s window has passed, not a window from the rejoin', () => {
      const room = roomOf('ride');
      onTheWheel(room, 10);
      burst(room, 700, at, 100, []);
      room.disconnect(2, at + 700);
      expect(rejoined(room, 3, at + 800)?.roomConfig.draftStrengthPercent).toBe(100);
      room.receive(3, strengthText(1, at + 850, 0), at + 850);
      // The count is spent, so it waits for the last millisecond of the window …
      const inside = at + DRAFT_STRENGTH_WINDOW_MS - 1;
      expect(draftPercentOf(tickAt(room, 11, inside, [1, 3]), 1, 1)).toBeGreaterThan(0);
      // … and for no longer.
      expect(draftPercentOf(tickAt(room, 12, inside + 1, [1, 3]), 1, 1)).toBe(0);
    });

    it('takes a change said after that window at once, with none waiting', () => {
      const room = roomOf('ride');
      onTheWheel(room, 10);
      burst(room, 700, at, 100, []);
      room.disconnect(2, at + 700);
      rejoined(room, 3, at + 800);
      const passed = at + DRAFT_STRENGTH_WINDOW_MS;
      room.receive(3, strengthText(1, passed, 0), passed);
      expect(draftPercentOf(tickAt(room, 11, passed + 100, [1, 3]), 1, 1)).toBe(0);
    });
  });

  // #4785: `apps/web` §`net/room-session.ts` takes a strength to be the room's
  // once a frame acknowledges a report said after it. So no strength may be
  // acknowledged and not taken for the seat being held: a held seat has no
  // connection, and what still arrives on the one that dropped, the strength
  // and the report after it alike, is no rider's.
  it('takes neither a strength nor a report for a seat it holds: the dropped connection is closed', () => {
    const room = roomOf('ride');
    onTheWheel(room, 10);
    const at = 10 * SECOND + 100;
    room.disconnect(2, at);
    expect(room.view().seats[1]?.state).toBe('held');
    const closed = [{ kind: 'close', connection: 2 }];
    expect(room.receive(2, strengthText(700, at + 100, 0), at + 100)).toEqual(closed);
    expect(room.receive(2, reportText(701, at + 100, 250), at + 100)).toEqual(closed);
    // Nothing was taken, and nothing said on the old link is acknowledged on the new.
    expect(rejoined(room, 3, at + 200)?.roomConfig.draftStrengthPercent).toBe(100);
    expect(lastFrame(room.tick(11 * SECOND), 3)).not.toHaveProperty('ackSequence');
  });

  // #4764, the review of #4762. The session that said the strength is gone
  // and will not say it again, so the tick asks a held seat as it asks a
  // connected one — else it coasts at the count's last figure, not the
  // rider's newest, until it comes back. Read off Ann's frame, which carries
  // a held rider too.
  describe('a seat held for a rejoin takes its waiting strength at a tick — #4764', () => {
    const at = 10 * SECOND + 100;

    it('up: from the count’s last, 0 %, to the 100 % that waited', () => {
      const room = roomOf('ride');
      onTheWheel(room, 10);
      burst(room, 700, at, 0, [100]);
      room.disconnect(2, at + 100);
      // 900 ms into the window: still the count's last, on a seat nobody is on.
      expect(draftPercentOf(tickAt(room, 11, 11 * SECOND, [1]), 1, 1)).toBe(0);
      // The window has passed, and no rejoin has come: the tick took it.
      expect(draftPercentOf(tickAt(room, 12, 12 * SECOND, [1]), 1, 1)).toBeGreaterThan(0);
      expect(room.view().seats[1]?.state).toBe('held');
    });

    it('down: from the count’s last, 100 %, to the 0 % that waited', () => {
      const room = roomOf('ride');
      onTheWheel(room, 10);
      burst(room, 700, at, 100, [0]);
      room.disconnect(2, at + 100);
      expect(draftPercentOf(tickAt(room, 11, 11 * SECOND, [1]), 1, 1)).toBeGreaterThan(0);
      expect(draftPercentOf(tickAt(room, 12, 12 * SECOND, [1]), 1, 1)).toBe(0);
      expect(room.view().seats[1]?.state).toBe('held');
    });
  });

  it('takes none in a race, waiting or not: the strength is the room’s', () => {
    const room = roomOf('race', 40);
    burst(room, 700, 100, 0, [0, 0]);
    const { out, draftPercents } = rideBeside(room, 10, () => [40, 40]);
    expect(draftPercentOf(out, 1, 1)).toBe(draftPercents[1]);
    room.disconnect(2, 11 * SECOND);
    expect(rejoined(room, 3, 11 * SECOND)?.roomConfig.draftStrengthPercent).toBe(40);
  });

  // An OLDER APP with a NEWER INSTANCE. An app from before #4716 says a
  // strength and then a report on one sequence (`apps/web`
  // §`net/room-session.ts`), two a second, and after a frame whose
  // `ackSequence` is past a strength it takes the room to hold the newest of
  // them. Twelve of each, held up for six seconds and delivered at once.
  it('ends on the figure an app from before this change takes it to hold, after a stalled link’s backlog', () => {
    const room = roomOf('ride');
    onTheWheel(room, 10);
    // Nothing from Bea for six seconds: the room rides on, and coasts her.
    for (let t = 10; t < 16; t += 1) second(room, t, { 1: 250 });
    const now = 16 * SECOND + 100;
    const pairs = 12;
    for (let index = 0; index < pairs; index += 1) {
      const said = now - (pairs - 1 - index) * 500;
      // 5 % apart, as a slider dragged down steps: 95 %, 90 % … 40 %.
      room.receive(2, strengthText(1_001 + 2 * index, said, 95 - 5 * index), now);
      room.receive(2, reportText(1_002 + 2 * index, said, 250), now);
    }
    const newest = 95 - 5 * (pairs - 1);
    // The room's own frame to that app: past every strength it said.
    room.receive(1, reportText(17, now, 250), now);
    const frame = lastFrame(room.tick(17 * SECOND), 2);
    expect(frame.ackSequence).toBe(1_002 + 2 * (pairs - 1));
    // So the app holds `newest`. The room must come to hold it too …
    for (let t = 17; t < 20; t += 1) second(room, t, { 1: 250 });
    room.disconnect(2, 20 * SECOND);
    // … or this welcome reads, to that app, as a setting from somewhere else.
    expect(rejoined(room, 3, 20 * SECOND)?.roomConfig.draftStrengthPercent).toBe(newest);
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
