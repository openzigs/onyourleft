// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The session each room connection was opened with.
 *
 * A rider's ticket is minted with their session, and the connection it opens
 * lasts as long as that session does: a ticket admits nobody whose session has
 * ended, and a connection whose session ends is closed
 * (`../room/core/room.ts` §`end`). A session ends when it is signed out,
 * revoked with its device or its account's others, or deleted with the
 * account. One that only expired is left to ride on.
 *
 * It is asked of the store every {@link ROOM_SESSIONS_PERIOD_MS} rather than
 * told by whatever ended the session, so that it holds for all of them,
 * another process of the instance's included.
 *
 * A connection is known here by its socket, never by its rider: a rider's
 * tablet and phone have a session each, and one ending says nothing of the
 * other. A session is asked after from the moment the room has seated that
 * socket ({@link RoomSessions.seated}), with the ticket it was seated by, and
 * no longer than the socket lasts ({@link RoomSessions.left}).
 *
 * When the store cannot be read, nobody in a room is put out, and nobody is
 * let in: the socket is closed `1013 try-again`, which every released app takes
 * for a lost connection, so it comes back with a new ticket.
 */

import { logEvent, logUnhandled, type LogSink } from '../log.ts';
import type { Admission } from '../room/core/room.ts';
import type { SqlStore } from '../store/sql-store.ts';
import type { TicketBook } from './tickets.ts';

/** How often `RoomSessions.check` runs. Chosen: soon after, for one short read. */
export const ROOM_SESSIONS_PERIOD_MS = 2_000;

/** The connections riders have to rooms (`../room/node/router.ts`). */
export interface RoomConnections {
  /** Closes one. `false` when nothing could be told to: it is asked again. */
  disconnect(socketId: string): boolean;
}

export interface RoomSessions {
  /**
   * What `ticket` admits to `roomId`, spent; `undefined` when it does not, or
   * its session has ended. Rejects when the store cannot be read.
   */
  admit(roomId: string, ticket: string, socketId: string): Promise<Admission | undefined>;
  /** The room has seated `socketId`, by the ticket last admitted on it. */
  seated(socketId: string): void;
  /** `socketId` is gone. */
  left(socketId: string): void;
  /** Every session a connection here was let in with, run out or not: its row has to stay (#5122). */
  held(): readonly string[];
  /** Closes each connection whose session has ended. One pass at a time; it never rejects. */
  check(rooms: RoomConnections): Promise<void>;
}

export function createRoomSessions(options: {
  readonly tickets: Pick<TicketBook, 'spend'>;
  readonly store: Pick<SqlStore, 'unrevokedSessions'>;
  readonly log: LogSink | undefined;
}): RoomSessions {
  const { tickets, store, log } = options;
  /** The session of the ticket last admitted on a socket the room has not answered yet. */
  const admitted = new Map<string, string>();
  /** The session each seated socket was let in with. */
  const inRooms = new Map<string, string>();
  let failing = false;
  let passing: Promise<void> | undefined;

  /** The first failure is logged, and the first success after it: not one line a pass. */
  function failed(error: unknown): void {
    if (!failing && log !== undefined) logUnhandled(log, null, error);
    failing = true;
  }

  async function unrevoked(sessions: readonly string[]): Promise<ReadonlySet<string>> {
    const found = await store.unrevokedSessions(sessions);
    if (failing && log !== undefined) logEvent(log, 'room-sessions', { state: 'recovered' });
    failing = false;
    return found;
  }

  async function pass(rooms: RoomConnections): Promise<void> {
    if (inRooms.size === 0 && !failing) return;
    try {
      const asked = [...inRooms];
      const found = await unrevoked([...new Set(asked.map(([, session]) => session))]);
      for (const [socketId, session] of asked) {
        if (!found.has(session) && rooms.disconnect(socketId)) inRooms.delete(socketId);
      }
    } catch (error) {
      failed(error);
    }
  }

  return {
    async admit(roomId, ticket, socketId) {
      const spent = tickets.spend(roomId, ticket);
      if (spent?.sessionSha256 === undefined) return undefined;
      // Before the wait, so that a socket gone meanwhile is forgotten.
      admitted.set(socketId, spent.sessionSha256);
      try {
        if ((await unrevoked([spent.sessionSha256])).has(spent.sessionSha256)) {
          return spent.admission;
        }
      } catch (error) {
        failed(error);
        admitted.delete(socketId);
        throw error;
      }
      admitted.delete(socketId);
      return undefined;
    },
    seated(socketId) {
      const session = admitted.get(socketId);
      if (session !== undefined) inRooms.set(socketId, session);
      admitted.delete(socketId);
    },
    left(socketId) {
      admitted.delete(socketId);
      inRooms.delete(socketId);
    },
    held: () => [...new Set([...admitted.values(), ...inRooms.values()])],
    check: (rooms) =>
      (passing ??= pass(rooms).finally(() => {
        passing = undefined;
      })),
  };
}
