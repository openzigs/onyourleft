// SPDX-License-Identifier: AGPL-3.0-or-later

/** A seat given up for one in another room (#5131, ADR 0128 D-1.8), in the room core. */

import { describe, expect, it } from 'vitest';

import { closeFrames, REPLACED } from '../close-codes.ts';
import { closed, helloText, sentTo, testRoom } from './room-testing.ts';

describe('giving up a seat for one elsewhere', () => {
  it('closes the socket as replaced, frees the seat, and bars nobody', () => {
    const room = testRoom({ kind: 'ride', countdownMs: 0, capacity: 2 });
    room.receive(1, helloText('ticket-ann'), 0);
    room.receive(2, helloText('ticket-bob'), 0);
    const out = room.giveUp('ann', 1_000);
    expect(closeFrames(out).get(1)).toEqual(REPLACED);
    // No refusal is said: the app would read one as the room's answer to it.
    expect(sentTo(out, 1)).toEqual([]);
    expect(closed(out)).toEqual([1]);
    expect(room.view().seats.map((seat) => seat.athleteId)).toEqual(['bob']);
    // The seat is free, and she may have it again.
    expect(sentTo(room.receive(3, helloText('ticket-ann'), 2_000), 3)[0]?.type).toBe('welcome');
  });

  it('gives up a seat held for a dropped rider, and does nothing for one with no seat', () => {
    const room = testRoom({ kind: 'ride', countdownMs: 0 });
    room.receive(1, helloText('ticket-ann'), 0);
    room.disconnect(1, 1_000);
    expect(room.view().seats.map((seat) => seat.state)).toEqual(['held']);
    expect(room.giveUp('ann', 2_000)).toEqual([]);
    expect(room.giveUp('ann', 2_000)).toEqual([]);
    expect(room.view().seats).toEqual([]);
  });

  it('is a did-not-finish in a race under way', () => {
    const room = testRoom({ countdownMs: 0 });
    room.receive(1, helloText('ticket-ann'), 0);
    room.receive(2, helloText('ticket-bob'), 0);
    room.start(0);
    room.tick(1_000);
    room.giveUp('ann', 1_500);
    expect(room.view().seats.map((seat) => seat.state)).toEqual(['dnf', 'connected']);
  });
});
