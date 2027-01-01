// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **A room that starts by its own clock** (#5130, ADR 0128 D-1.5): an event's.
 * It is made with its start, holds everybody on the line until then, and no
 * rider starts, holds or delays it.
 */

import { encodeMessage, type RoomMessage } from '@onyourleft/protocol';
import { describe, expect, it } from 'vitest';

import { FLAT_COURSE, helloText, lastFrame, reportText, sentTo, testRoom } from './room-testing.ts';

import { roomSettings } from './settings.ts';

const START = 1_800_000;
const ride = (extra: Parameters<typeof testRoom>[0] = {}) =>
  testRoom({ kind: 'ride', startsAtMs: START, ...extra });

describe.each(['ride', 'race'] as const)('a scheduled %s', (kind) => {
  it('counts down from the moment it is made, and tells each rider how long is left', () => {
    const room = ride({ kind });
    expect(room.view().phase).toBe('countdown');
    const ann = room.receive(1, helloText('ticket-ann'), 100_000);
    expect(sentTo(ann, 1).find((m) => m.type === 'countdown')).toEqual({
      type: 'countdown',
      startsInMs: START - 100_000,
    });
    const bob = room.receive(2, helloText('ticket-bob'), START - 1);
    expect(sentTo(bob, 2).find((m) => m.type === 'countdown')).toEqual({
      type: 'countdown',
      startsInMs: 1,
    });
  });

  it('says an hour where more is left, as a clock set back leaves, and starts on its time', () => {
    const room = ride({ kind, startsAtMs: 3 * 3_600_000 });
    room.receive(1, helloText('ticket-ann'), 2.5 * 3_600_000);
    room.disconnect(1, 2.5 * 3_600_000);
    const back = room.receive(2, helloText('ticket-ann'), 3_600_000);
    const said = sentTo(back, 2).find((m) => m.type === 'countdown');
    expect(said).toEqual({ type: 'countdown', startsInMs: 3_600_000 });
    // What the wire will carry, which is what a longer one is not.
    expect(() => encodeMessage(said as RoomMessage)).not.toThrow();
    room.tick(3 * 3_600_000 - 1);
    expect(room.view().phase).toBe('countdown');
  });

  it('moves nobody before its time, whatever they pedal, and starts on it', () => {
    const room = ride({ kind });
    room.receive(1, helloText('ticket-ann'), START - 3_000);
    for (let at = START - 2_500; at < START; at += 500) {
      room.receive(1, reportText((at - START + 3_000) / 500, at, 400), at);
      expect(room.tick(at)).toEqual([]);
    }
    expect(room.view()).toMatchObject({ phase: 'countdown', tick: 0 });
    expect(room.view().seats[0]?.distanceMetres).toBe(0);
    const first = room.tick(START);
    expect(room.view()).toMatchObject({ phase: 'running', tick: 1 });
    // From rest: its first tick, and no more, however early they came.
    expect(lastFrame(first, 1).riders[0]?.decimetres).toBeLessThan(30);
  });

  it('is started, held and delayed by nobody', () => {
    const room = ride({ kind });
    room.receive(1, helloText('ticket-ann'), 10_000);
    // `start` is the only thing a rider can press, and it neither starts nor moves it.
    expect(room.start(10_000)).toEqual([]);
    room.tick(20_000);
    expect(room.view().phase).toBe('countdown');
    room.receive(2, helloText('ticket-bob'), START - 10);
    room.start(START - 10);
    room.tick(START);
    expect(room.view().phase).toBe('running');
  });

  it('keeps a seat dropped just before the start for 60 seconds, across it', () => {
    const room = ride({ kind });
    room.receive(1, helloText('ticket-ann'), START - 60_000);
    room.receive(2, helloText('ticket-bob'), START - 60_000);
    room.disconnect(2, START - 10_000);
    for (let at = START - 9_000; at <= START + 49_000; at += 1_000) room.tick(at);
    expect(room.view().seats[1]).toMatchObject({ athleteId: 'bob', state: 'held' });
    const back = room.receive(3, helloText('ticket-bob'), START + 49_500);
    // The same seat, in a race too, which takes nobody new once it runs.
    expect(sentTo(back, 3)[0]).toMatchObject({ type: 'welcome', riderId: 1 });
    // And no countdown: it has started.
    expect(sentTo(back, 3).some((m) => m.type === 'countdown')).toBe(false);
  });

  it('gives the seat up after those 60 seconds, and on the line lets its rider take another', () => {
    const room = ride({ kind });
    room.receive(1, helloText('ticket-ann'), 0);
    room.receive(2, helloText('ticket-bob'), 0);
    room.disconnect(2, 1_000);
    room.tick(61_000);
    expect(room.view().seats).toHaveLength(2);
    room.tick(61_001);
    expect(room.view().seats.map((seat) => seat.athleteId)).toEqual(['ann']);
    const back = room.receive(3, helloText('ticket-bob'), 70_000);
    expect(sentTo(back, 3)[0]?.type).toBe('welcome');
  });

  it('closes a minute after it empties on the line, and never while somebody is on it', () => {
    const room = ride({ kind });
    room.receive(1, helloText('ticket-ann'), 0);
    for (let at = 1_000; at <= 300_000; at += 1_000) room.tick(at);
    expect(room.view().phase).toBe('countdown');
    room.disconnect(1, 300_000);
    for (let at = 301_000; at <= 430_000; at += 1_000) room.tick(at);
    expect(room.view().phase).toBe('closed');
  });

  it('closes when no hello ever came, before its time or after', () => {
    const early = ride({ kind });
    for (let at = 0; at <= 60_000; at += 1_000) early.tick(at);
    expect(early.view().phase).toBe('closed');
    const late = ride({ kind });
    for (let at = START; at <= START + 60_000; at += 1_000) late.tick(at);
    expect(late.view().phase).toBe('closed');
  });
});

describe('a scheduled ride whose time has passed', () => {
  it('starts on its first tick, from the start line: how a restart opens it again (D-4.6)', () => {
    const room = ride();
    room.receive(1, helloText('ticket-ann'), START + 900_000);
    room.tick(START + 901_000);
    expect(room.view()).toMatchObject({ phase: 'running', tick: 1 });
    expect(room.view().seats[0]?.distanceMetres).toBeLessThan(3);
  });

  it('takes a rider who comes after the start, at the line', () => {
    const room = ride();
    room.receive(1, helloText('ticket-ann'), START - 1_000);
    room.tick(START);
    const late = room.receive(2, helloText('ticket-bob'), START + 60_000);
    expect(sentTo(late, 2).map((m) => m.type)).toEqual(['welcome']);
    expect(room.view().seats[1]?.distanceMetres).toBe(0);
  });
});

describe('every other room', () => {
  it('is as it was: a ride waits for its first rider and says no countdown, and a race’s lobby gives a seat back', () => {
    const plain = testRoom({ kind: 'ride', countdownMs: 0 });
    expect(plain.view().phase).toBe('lobby');
    const ann = plain.receive(1, helloText('ticket-ann'), 0);
    expect(sentTo(ann, 1).map((m) => m.type)).toEqual(['welcome']);
    const race = testRoom({ kind: 'race' });
    race.receive(1, helloText('ticket-ann'), 0);
    race.start(0);
    race.disconnect(1, 10);
    expect(race.view().seats).toEqual([]);
  });

  it('refuses a start that is no whole number of milliseconds', () => {
    for (const startsAtMs of [-1, 1.5, Number.NaN]) {
      expect(() =>
        roomSettings({ kind: 'ride', ridingPosition: 'hoods', course: FLAT_COURSE, startsAtMs }),
      ).toThrow('a room’s start');
    }
  });
});
