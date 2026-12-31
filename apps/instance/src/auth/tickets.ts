// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Room tickets (#772): what a WebSocket hello carries instead of a session.
 *
 * A session token is a bearer credential for every route an athlete may call
 * for thirty days. A WebSocket's first message is logged by proxies,
 * replayed by reconnect logic and kept by browser devtools, so it never
 * carries one. It carries a **ticket**: minted over HTTPS against a live
 * session, good for ONE room, ONE hello and {@link TICKET_LIFETIME_MS}.
 *
 * ## In memory, and why that is enough
 *
 * A ticket lives thirty seconds and names one room, and a room is one object
 * in one process — the Node box (#780) or one Durable Object (#781). The book
 * that minted it is the book the room asks, so a table in memory is the whole
 * store, and a restart forgets every ticket, which only means a rider asks
 * for another. Nothing here is written to disk, and so nothing here can leak
 * from a copy of the database.
 *
 * ## The room's admission
 *
 * {@link TicketBook.admitterFor} returns the room core's `Admit` for one room
 * (`room/core/room.ts`): synchronous, as the core requires, and SPENDING — the
 * ticket is deleted as it is admitted, so a second hello with it is refused
 * whether the first was accepted or not. A ticket for another room, an expired
 * ticket and anything that is not a ticket (a session token included) are all
 * `undefined`, which the room answers `ticket-refused` without saying which.
 *
 * ## The rejoin token — #3793
 *
 * A ticket is minted with a second random text beside it, the **rejoin
 * token**, which the client puts on its socket's upgrade
 * (`…/socket?rejoin=<token>`). {@link TicketBook.holderOf} reads whose ticket
 * it stands for WITHOUT spending anything, so the Node router can tell a
 * rider coming back to a held seat from a stranger before any hello
 * (`room/node/router.ts`). It admits nobody — the hello still needs the
 * ticket, which a URL never carries — and it dies with its ticket: spent,
 * expired or swept. What a copy of it buys is said in the router's header.
 *
 * ## What one athlete can make it hold — #3815
 *
 * At most {@link UNSPENT_TICKETS_PER_ATHLETE} unspent tickets an athlete: a
 * mint past it drops that athlete's OLDEST, so a signed-in rider in a loop
 * holds a few entries, never a minute's worth, and a rider whose app asks
 * again before it used the last ticket still rides on the newest. The route
 * in front is limited per athlete as well (`identity.ts`,
 * `IdentityLimits.ticketsPerAthlete`).
 *
 * The sweep that runs on every mint walks the tickets in the order they were
 * minted and stops at the first one still good: every ticket lives the same
 * {@link TICKET_LIFETIME_MS}, so the ones minted before it expired first,
 * and a mint costs the tickets it drops rather than the whole table. If the
 * clock is set back, a ticket minted after it can expire before one minted
 * earlier; it is then dropped as soon as those before it are, and refused at
 * admission and by `holderOf` until then, as every expired ticket is.
 *
 * ## Mounted by both adapters (#780, #781)
 *
 * The book names no platform: the ticket's random text comes from the
 * `token` its maker is handed (`crypto.ts`'s `randomToken(32)` on the box),
 * so the Durable Object adapter compiles and loads it under `workerd` with no
 * `types` at all. On the box the HTTP process holds the one book and a room
 * worker asks it once per hello (`room/node/`); a Durable Object holds its
 * own and mints through `POST …/tickets` from the Worker in front
 * (`room/durable-object/room-object.ts`).
 */

import type { Admission, Admit } from '../room/core/room.ts';

/** How long a ticket is good for: #772's "≤ 30 s". */
export const TICKET_LIFETIME_MS = 30_000;

/**
 * The most unspent tickets one athlete holds at once (#3815). Chosen: a rider
 * joins one room at a time and spends a ticket within a second of minting it;
 * four leaves room for a retry or two in flight.
 */
export const UNSPENT_TICKETS_PER_ATHLETE = 4;

interface Held extends Admission {
  readonly roomId: string;
  readonly sessionSha256: string | undefined;
  readonly expiresAtMs: number;
  readonly rejoinToken: string;
}

export interface MintedTicket {
  readonly ticket: string;
  /** Unix milliseconds. */
  readonly expiresAtMs: number;
  /** For the socket's upgrade (#3793): names this ticket's athlete to the router, and admits nobody. */
  readonly rejoinToken: string;
}

export interface SpentTicket {
  readonly admission: Admission;
  readonly sessionSha256: string | undefined;
}

export interface TicketBook {
  /** `sessionSha256` is the session it was asked for with, where there is one: never given to the room. */
  mint(roomId: string, admission: Admission, sessionSha256?: string): MintedTicket;
  admitterFor(roomId: string): Admit;
  /** What {@link admitterFor} does, with the session the ticket was minted with. */
  spend(roomId: string, ticket: string): SpentTicket | undefined;
  /**
   * The athlete whose unspent, unexpired ticket for `roomId` was minted with
   * `rejoinToken` (#3793), or `undefined`. Spends nothing.
   */
  holderOf(roomId: string, rejoinToken: string): string | undefined;
  /** How many tickets are held now, expired ones not yet swept included: what #3815's bounds are read back through. */
  readonly size: number;
}

/**
 * @param token a new unguessable ticket's text each call — at least 256 bits
 * of randomness (`randomToken(32)`).
 */
export function createTicketBook(now: () => number, token: () => string): TicketBook {
  const held = new Map<string, Held>();
  /** Each held ticket again, by its rejoin token: what {@link TicketBook.holderOf} reads, dropped with its ticket. */
  const byRejoinToken = new Map<string, Held>();
  /** Each athlete's held tickets, oldest first (#3815): what bounds them, dropped with each ticket. */
  const byAthlete = new Map<string, string[]>();

  function drop(ticket: string, entry: Held): void {
    held.delete(ticket);
    byRejoinToken.delete(entry.rejoinToken);
    const theirs = byAthlete.get(entry.athleteId);
    if (theirs === undefined) return;
    const remaining = theirs.filter((each) => each !== ticket);
    if (remaining.length === 0) byAthlete.delete(entry.athleteId);
    else byAthlete.set(entry.athleteId, remaining);
  }

  /** In minting order, up to the first ticket still good (the header says why that is enough). */
  function sweep(at: number): void {
    for (const [ticket, entry] of held) {
      if (entry.expiresAtMs > at) return;
      drop(ticket, entry);
    }
  }

  function spend(roomId: string, ticket: string): SpentTicket | undefined {
    const entry = held.get(ticket);
    if (entry === undefined) return undefined;
    drop(ticket, entry);
    if (entry.roomId !== roomId || entry.expiresAtMs <= now()) return undefined;
    return {
      admission: {
        athleteId: entry.athleteId,
        declaredMassKilograms: entry.declaredMassKilograms,
        displayName: entry.displayName,
        ...(entry.blocks === undefined ? {} : { blocks: entry.blocks }),
      },
      sessionSha256: entry.sessionSha256,
    };
  }

  return {
    mint(roomId, admission, sessionSha256) {
      const at = now();
      sweep(at);
      // Room for this one: the athlete's oldest go first.
      const theirs = byAthlete.get(admission.athleteId) ?? [];
      for (const oldest of theirs.slice(
        0,
        Math.max(0, theirs.length + 1 - UNSPENT_TICKETS_PER_ATHLETE),
      )) {
        drop(oldest, held.get(oldest) as Held);
      }
      const ticket = token();
      const rejoinToken = token();
      const expiresAtMs = at + TICKET_LIFETIME_MS;
      const entry: Held = { ...admission, roomId, sessionSha256, expiresAtMs, rejoinToken };
      held.set(ticket, entry);
      byRejoinToken.set(rejoinToken, entry);
      byAthlete.set(admission.athleteId, [...(byAthlete.get(admission.athleteId) ?? []), ticket]);
      return { ticket, expiresAtMs, rejoinToken };
    },
    admitterFor(roomId) {
      return (ticket) => spend(roomId, ticket)?.admission;
    },
    spend,
    holderOf(roomId, rejoinToken) {
      const entry = byRejoinToken.get(rejoinToken);
      if (entry === undefined || entry.roomId !== roomId || entry.expiresAtMs <= now()) {
        return undefined;
      }
      return entry.athleteId;
    },
    get size() {
      return held.size;
    },
  };
}
