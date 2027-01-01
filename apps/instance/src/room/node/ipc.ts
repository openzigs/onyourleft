// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the HTTP process and a room worker say to each other (#780) — plain
 * data over Node's IPC channel, with a socket handle riding along on
 * `socket`.
 */

import type { ItemEvent } from '@onyourleft/protocol';

import type { Admission, RoomPhase } from '../core/room.ts';
import type { RoomPlan } from '../room-plan.ts';
import type {
  HostedRoomSummary,
  HostMetrics,
  RoomFlagRaised,
  RoomResult,
  RoomSeat,
} from './room-host.ts';

/** What a worker is started with, as its one command-line argument (JSON). */
export interface WorkerSettings {
  readonly index: number;
  /** `permessage-deflate`: off unless the operator turns it on (ruling Q16). */
  readonly compression: boolean;
  readonly maxBufferedBytes: number;
  readonly pingIntervalMs: number;
  /** How long a socket has to be seated (#3749): `room-host.ts` §`DEFAULT_HELLO_DEADLINE_MS` when absent. */
  readonly helloDeadlineMs?: number;
  /** Whether the instance has a ceiling on riders seated (#3749): each hello then asks the router. */
  readonly seatCeiling?: boolean;
}

/** The parts of the upgrade request `ws` reads, copied: the request itself cannot cross. */
export interface UpgradeRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
}

export type ToWorker =
  | {
      readonly type: 'socket';
      readonly socketId: string;
      readonly plan: RoomPlan;
      /**
       * The room is a race that has left its lobby (#897): the worker joins
       * it only if it still holds it, and otherwise refuses `room-closed`.
       */
      readonly started: boolean;
      /**
       * Taken past the instance's socket ceiling (#3749): seated only if its
       * hello rejoins a seat its athlete holds (`room-host.ts` §`accept`).
       */
      readonly probation: boolean;
      readonly request: UpgradeRequest;
      /** Bytes the HTTP parser read past the request head, base64 — almost always empty. */
      readonly head: string;
    }
  /** The answer to `admit`: `null` refuses the ticket, and `unread` says it could not be looked up. */
  | {
      readonly type: 'admitted';
      readonly id: number;
      readonly admission: Admission | null | 'unread';
    }
  /** The router's answer to `seat-take` (#3749): whether a new seat may be taken, held until `seat-release`. */
  | { readonly type: 'seat-granted'; readonly id: number; readonly ok: boolean }
  | {
      readonly type: 'start';
      readonly id: number;
      readonly roomId: string;
      /**
       * Only the room's creator, seated and connected, may start it — the
       * owner's ruling of 2026-09-30 (`room-host.ts` §`start`); any seated
       * rider in a room an operator opened, which has no creator.
       */
      readonly athleteId: string;
    }
  | { readonly type: 'metrics'; readonly id: number }
  /** Take a rider out of a room for its life (#789). */
  | {
      readonly type: 'remove';
      readonly id: number;
      readonly roomId: string;
      readonly athleteId: string;
    }
  /**
   * The athlete has taken a seat in another room (#5131): the one `socketId`
   * was seated in here is given up, and no newer one. No answer.
   */
  | {
      readonly type: 'give-up';
      readonly roomId: string;
      readonly athleteId: string;
      readonly socketId: string;
    }
  /** The session a seated socket was let in with has ended: it is closed. No answer. */
  | { readonly type: 'disconnect'; readonly socketId: string }
  /** The room's voice link changed (#876): its riders are told, but `withheldFrom`. No answer. */
  | {
      readonly type: 'voice';
      readonly roomId: string;
      readonly invite?: string;
      readonly withheldFrom?: string;
    }
  /** Who sits in a seat of a room, and the room's tick (#789): a report from the room names them. */
  | {
      readonly type: 'seat';
      readonly id: number;
      readonly roomId: string;
      readonly riderId: number;
    }
  /** What rooms this worker holds, for the owner's Operate area (#2612): ids, phases, athletes. */
  | { readonly type: 'rooms'; readonly id: number }
  /** The owner ended a room (#2612): every socket in it closed `4005 room-closed`, and the room let go. */
  | { readonly type: 'end'; readonly id: number; readonly roomId: string }
  /**
   * Let go of a socket taken on probation (#3749's review): its place is
   * needed for a rider who may be rejoining a held seat. Left alone if it is
   * seated or its hello is being answered. No answer.
   */
  | { readonly type: 'evict'; readonly socketId: string }
  | { readonly type: 'shutdown' };

export type FromWorker =
  | { readonly type: 'ready'; readonly pid: number }
  | {
      readonly type: 'admit';
      readonly id: number;
      readonly roomId: string;
      readonly ticket: string;
      readonly socketId: string;
    }
  | { readonly type: 'result'; readonly roomId: string; readonly result: RoomResult }
  | { readonly type: 'race-started'; readonly roomId: string }
  | { readonly type: 'race-finished'; readonly roomId: string }
  | { readonly type: 'room-closed'; readonly roomId: string; readonly phase: RoomPhase }
  | {
      readonly type: 'socket-closed';
      readonly socketId: string;
      /**
       * The room this socket was handed for, when it closed without this
       * worker holding that room (#3749's review): its handshake was declined
       * or its plan rejected, so no `room-closed` will follow for it.
       */
      readonly unheldRoom?: string;
    }
  /**
   * This worker's seats on the road changed (#3749): the counts, and since
   * #3793 whose the held ones are — a room id and an athlete id each — so the
   * router can tell that rider's socket from a stranger's before its hello.
   * Held in memory only, and written to no log.
   */
  | {
      readonly type: 'seats';
      readonly seated: number;
      readonly held: number;
      readonly holders: readonly (readonly [roomId: string, athleteId: string])[];
      /** And since #5131 how many each room with any has: what an event's room has left of its own. */
      readonly rooms: readonly (readonly [roomId: string, seated: number])[];
    }
  /**
   * A socket has been seated. One taken on probation (#3793) is a rider back
   * in their seat, and its probation place is free for the next one. Said with
   * whose seat it is (#5131), because the socket may be gone already and its
   * seat is then held all the same.
   */
  | {
      readonly type: 'socket-seated';
      readonly socketId: string;
      readonly roomId: string;
      readonly athleteId: string;
    }
  /** May a hello take a new seat? (#3749) Answered `seat-granted`. */
  | { readonly type: 'seat-take'; readonly id: number; readonly roomId: string }
  /** A `seat-granted` `ok` is given back: its hello has been handled, and `seats` sent first. */
  | { readonly type: 'seat-release' }
  /** The room closed a socket for a protocol reason (#1400): counts only. */
  | {
      readonly type: 'protocol-close';
      readonly roomId: string;
      readonly reason: string;
      readonly count: number;
    }
  /** Handling what one socket sent failed (#5130): the error's name alone (`log.ts` §`errorName`). */
  | { readonly type: 'failed'; readonly error: string }
  /** A lap race's item event (#1909): a rider id, what happened, an item key. */
  | {
      readonly type: 'item-event';
      readonly roomId: string;
      readonly riderId: number;
      readonly event: ItemEvent['event'];
      readonly item: ItemEvent['item'];
    }
  | {
      readonly type: 'metrics';
      readonly id: number;
      readonly metrics: HostMetrics;
      readonly rssBytes: number;
    }
  | { readonly type: 'started'; readonly id: number; readonly ok: boolean }
  | { readonly type: 'removed'; readonly id: number; readonly ok: boolean }
  | { readonly type: 'seated'; readonly id: number; readonly seat: RoomSeat | null }
  | { readonly type: 'rooms'; readonly id: number; readonly rooms: readonly HostedRoomSummary[] }
  | { readonly type: 'ended'; readonly id: number; readonly ok: boolean }
  | { readonly type: 'flag'; readonly roomId: string; readonly flag: RoomFlagRaised }
  | { readonly type: 'stopped' };
