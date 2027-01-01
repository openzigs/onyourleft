// SPDX-License-Identifier: AGPL-3.0-or-later

/** **How long a *Join* goes on admitting a rider** (#5130, ADR 0128 D-16.4). */

import { describe, expect, it } from 'vitest';

import { createEventAdmissions, type EventAdmissions } from './admissions.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function book() {
  const clock = { ms: 1_000 };
  return { clock, held: createEventAdmissions(() => clock.ms) };
}

/** A ticket sent on `socket`, and looked up: whose it was. */
function arrive(
  held: EventAdmissions,
  socket: string,
  athlete: string | undefined,
  room: string,
): void {
  held.arriving(socket);
  held.connected(socket, athlete, room);
}

describe('who a *Join* still admits', () => {
  it('is the rider who joined, to that ride alone', () => {
    const { held } = book();
    held.joined('ann', 'tuesday', 'room-1');
    expect(held.holds('ann', 'tuesday')).toBe(true);
    expect(held.holds('ann', 'thursday')).toBe(false);
    expect(held.holds('bob', 'tuesday')).toBe(false);
  });

  it('admits for 10 minutes after the connection went, and not for 11', () => {
    const { clock, held } = book();
    held.joined('ann', 'tuesday', 'room-1');
    arrive(held, 's1', 'ann', 'room-1');
    clock.ms += 3 * HOUR;
    held.left('s1');
    clock.ms += 9 * MINUTE;
    expect(held.holds('ann', 'tuesday')).toBe(true);
    clock.ms += 2 * MINUTE;
    expect(held.holds('ann', 'tuesday')).toBe(false);
  });

  it('counts from the last connection to go, and from the *Join* of a rider who never connected', () => {
    const { clock, held } = book();
    held.joined('ann', 'tuesday', 'room-1');
    arrive(held, 's1', 'ann', 'room-1');
    arrive(held, 's2', 'ann', 'room-1');
    held.left('s1');
    clock.ms += HOUR;
    expect(held.holds('ann', 'tuesday')).toBe(true);
    held.joined('bob', 'tuesday', 'room-1');
    clock.ms += 11 * MINUTE;
    expect(held.holds('bob', 'tuesday')).toBe(false);
  });

  it('asks again after a day however short the time away, and a *Join* that asked nothing does not put that off', () => {
    const { clock, held } = book();
    held.joined('ann', 'tuesday', 'room-1');
    arrive(held, 's1', 'ann', 'room-1');
    clock.ms += 23 * HOUR;
    held.left('s1');
    // Back within the minute: nothing asked, and the day is counted from before.
    held.joined('ann', 'tuesday', 'room-2');
    arrive(held, 's2', 'ann', 'room-2');
    expect(held.holds('ann', 'tuesday')).toBe(true);
    clock.ms += 2 * HOUR;
    expect(held.holds('ann', 'tuesday')).toBe(false);
    // Asked again, on the connection that is still there: held for another day.
    held.joined('ann', 'tuesday', 'room-2');
    clock.ms += HOUR;
    expect(held.holds('ann', 'tuesday')).toBe(true);
  });

  it('holds one ride: joining another, and going back, asks again', () => {
    const { held } = book();
    held.joined('ann', 'tuesday', 'room-1');
    arrive(held, 's1', 'ann', 'room-1');
    held.joined('ann', 'thursday', 'room-2');
    expect(held.holds('ann', 'tuesday')).toBe(false);
    expect(held.holds('ann', 'thursday')).toBe(true);
  });

  it('is not kept alive by a connection to a room no *Join* let them in to', () => {
    const { clock, held } = book();
    held.joined('ann', 'tuesday', 'room-1');
    arrive(held, 's1', 'ann', 'a-private-room');
    clock.ms += 11 * MINUTE;
    expect(held.holds('ann', 'tuesday')).toBe(false);
  });

  it('is not kept by a socket that was gone before its ticket was looked up', () => {
    const { clock, held } = book();
    held.joined('ann', 'tuesday', 'room-1');
    held.arriving('socket');
    held.left('socket');
    held.connected('socket', 'ann', 'room-1');
    clock.ms += 11 * MINUTE;
    expect(held.holds('ann', 'tuesday')).toBe(false);
  });

  it('is not let go by a second ticket, good for nobody, on the socket they ride with', () => {
    const { clock, held } = book();
    held.joined('ann', 'tuesday', 'room-1');
    arrive(held, 'socket', 'ann', 'room-1');
    arrive(held, 'socket', undefined, 'room-1');
    clock.ms += 60 * MINUTE;
    expect(held.holds('ann', 'tuesday')).toBe(true);
  });

  it('forgets an account it no longer admits, and no other', () => {
    const { clock, held } = book();
    held.joined('ann', 'tuesday', 'room-1');
    held.joined('bob', 'tuesday', 'room-1');
    arrive(held, 's2', 'bob', 'room-1');
    clock.ms += 11 * MINUTE;
    held.sweep();
    expect(held.size).toBe(1);
    expect(held.holds('bob', 'tuesday')).toBe(true);
  });
});
