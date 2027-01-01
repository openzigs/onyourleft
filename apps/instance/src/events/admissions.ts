// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Who may take a ticket into an event's room** (#5130, ADR 0128 D-3.6,
 * D-16.4), held in memory and nowhere else.
 *
 * A rider's own room admits its `room_member` rows, which say who joined and
 * when, for good. For a timetable that would be a record of when somebody
 * rides, so an event's room has none: a *Join* that is admitted is remembered
 * here, one for each account, and forgotten
 *
 * - {@link COMING_BACK_MS} after the rider's last connection to the room went,
 *   or after the *Join* where they never connected; and
 * - {@link ASKED_AT_MOST_EVERY_MS} after the *Join*, however long they ride.
 *
 * While it is held, a dropped rider comes back on a ticket and a *Join* to the
 * same ride asks nothing new. Afterwards a ticket is refused, and *Join* asks
 * `participation.ts`'s one question again. A *Join* to another ride takes the
 * account's one place here, so going back to the first asks again too.
 *
 * ⚠️ **Nothing here takes a seat from anybody.** It is read when a ticket is
 * asked for and when a *Join* is, and by nothing in a room: a rider whose
 * entry is a day old rides on (D-16.4). A restart forgets every entry, so each
 * rider's next way in is a *Join*.
 */

/** How long after leaving, or losing the connection, coming back asks nothing new (D-16.4). */
export const COMING_BACK_MS = 10 * 60_000;

/** However short the time away, an answer older than this is asked for again (D-16.4). */
export const ASKED_AT_MOST_EVERY_MS = 24 * 60 * 60_000;

export interface EventAdmissions {
  /**
   * `athleteId`'s *Join* to `eventId` was let in, to `roomId`: asked then,
   * unless {@link holds} said it need not be. Takes the place of another ride's.
   */
  joined(athleteId: string, eventId: string, roomId: string): void;
  /** Whether `athleteId` may still come in to `eventId` without being asked again. */
  holds(athleteId: string, eventId: string): boolean;
  /**
   * `socketId` has sent a ticket, and who it is for is being looked up. Said
   * before the wait, so that a socket gone meanwhile is not connected after it.
   */
  arriving(socketId: string): void;
  /**
   * `athleteId`'s ticket to `roomId` was spent on `socketId`: nothing, for a
   * room no *Join* let them in to, or for a socket gone since {@link arriving}.
   * With no athlete, the ticket was good for nobody.
   */
  connected(socketId: string, athleteId: string | undefined, roomId: string): void;
  /** `socketId` is gone. */
  left(socketId: string): void;
  /** Forgets every entry that admits nobody any more. */
  sweep(): void;
  /** How many accounts are held now: what a test of the forgetting reads. */
  readonly size: number;
}

interface Entry {
  readonly eventId: string;
  roomId: string;
  askedAtMs: number;
  /** The sockets it let in that are still open. */
  readonly sockets: Set<string>;
  /** When the last of them went, or the *Join* itself. */
  awaySinceMs: number;
}

/** @param now Unix milliseconds. */
export function createEventAdmissions(now: () => number): EventAdmissions {
  const entries = new Map<string, Entry>();
  const bySocket = new Map<string, Entry>();
  const arriving = new Set<string>();

  const good = (entry: Entry): boolean =>
    now() - entry.askedAtMs <= ASKED_AT_MOST_EVERY_MS &&
    (entry.sockets.size > 0 || now() - entry.awaySinceMs <= COMING_BACK_MS);

  return {
    joined(athleteId, eventId, roomId) {
      const at = now();
      const held = entries.get(athleteId);
      if (held?.eventId !== eventId) {
        entries.set(athleteId, {
          eventId,
          roomId,
          askedAtMs: at,
          sockets: new Set(),
          awaySinceMs: at,
        });
        return;
      }
      // The same ride: the connections it has are still its own. Its time of
      // asking moves only where it was asked again, or a day would never end.
      if (!good(held)) {
        held.askedAtMs = at;
        held.awaySinceMs = at;
      }
      held.roomId = roomId;
    },
    holds(athleteId, eventId) {
      const entry = entries.get(athleteId);
      return entry !== undefined && entry.eventId === eventId && good(entry);
    },
    arriving(socketId) {
      arriving.add(socketId);
    },
    connected(socketId, athleteId, roomId) {
      if (!arriving.delete(socketId) || athleteId === undefined) return;
      const entry = entries.get(athleteId);
      if (entry?.roomId !== roomId) return;
      entry.sockets.add(socketId);
      bySocket.set(socketId, entry);
    },
    left(socketId) {
      arriving.delete(socketId);
      const entry = bySocket.get(socketId);
      if (entry === undefined) return;
      bySocket.delete(socketId);
      entry.sockets.delete(socketId);
      entry.awaySinceMs = now();
    },
    sweep() {
      for (const [athleteId, entry] of entries) if (!good(entry)) entries.delete(athleteId);
    },
    get size() {
      return entries.size;
    },
  };
}
