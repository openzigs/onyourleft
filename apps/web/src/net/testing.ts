// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A scripted room and a hand-wound clock, for `net/` and the game's tests
 * (#782). Test support, never shipped: nothing under `src/` but a test imports
 * it.
 *
 * ⚠️ **Not the room core.** `apps/instance` may not be imported by the client
 * (ADR 0036 D-3 (a), `boundaries/dependencies`), so this plays the room's
 * half of the wire by hand: it welcomes, refuses, sends frames and closes, and
 * keeps every message the client sent, decoded by the real
 * `@onyourleft/protocol` decoder. What a REAL room does with them is
 * `browser/room.browser.spec.ts`, against a running instance.
 */

import {
  decodeClientMessage,
  encodeMessage,
  FRAME_INTERVAL_MS,
  REPORT_INTERVAL_MS,
  type ClientMessage,
  type FrameRider,
  type HeldItem,
  type ItemEvent,
  type LapRaceConfig,
  type RoomMessage,
  type StandingsRider,
} from '@onyourleft/protocol';
import { PHYSICS_VERSION } from '@onyourleft/physics';

import type { InstanceSocketEvents } from '../instance/instance-transport';
import type { ForegroundPort } from './foreground-port';
import type {
  RoomLink,
  RoomReportAnswer,
  RoomReportReason,
  RoomTimers,
  TicketAnswer,
} from './room-session';

/** Timers that fire only when the test says time has passed. */
export class ManualClock implements RoomTimers {
  #now = 0;
  /** Time the device spent suspended: on the wall clock, and on no other (#3750). */
  #slept = 0;
  #next = 1;
  readonly #pending = new Map<number, { readonly at: number; readonly run: () => void }>();

  now = (): number => this.#now;

  /** A clock that kept running while the app was suspended (#3750): `now` plus every {@link suspend}. */
  wallNow = (): number => this.#now + this.#slept;

  /**
   * The app is suspended for `ms` (#3750): no timer fires and `now` does not
   * move, as a frozen WebView's do not, while {@link wallNow} moves on by `ms`.
   */
  suspend(ms: number): void {
    this.#slept += ms;
  }

  setTimeout(run: () => void, ms: number): unknown {
    const handle = this.#next;
    this.#next += 1;
    this.#pending.set(handle, { at: this.#now + ms, run });
    return handle;
  }

  clearTimeout(handle: unknown): void {
    this.#pending.delete(handle as number);
  }

  /** Move time on by `ms`, firing every timer due on the way, in order. */
  async advance(ms: number): Promise<void> {
    const end = this.#now + ms;
    for (;;) {
      let due: [number, { readonly at: number; readonly run: () => void }] | undefined;
      for (const entry of this.#pending) {
        if (entry[1].at <= end && (due === undefined || entry[1].at < due[1].at)) due = entry;
      }
      if (due === undefined) break;
      this.#pending.delete(due[0]);
      this.#now = Math.max(this.#now, due[1].at);
      due[1].run();
      await flush();
    }
    this.#now = end;
    await flush();
  }
}

/** Lets every settled promise run its continuations. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

/** The app's state, played by hand (#3750): hidden, shown, the network back. */
export class ScriptedForeground implements ForegroundPort {
  #shown = true;
  readonly #listeners = new Set<() => void>();

  isForeground = (): boolean => this.#shown;

  onForegroundReturn(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** How many returns are being listened for. */
  get listening(): number {
    return this.#listeners.size;
  }

  /** The app goes to the background. */
  hide(): void {
    this.#shown = false;
  }

  /** The app comes back in front of the rider. */
  show(): void {
    this.#shown = true;
    for (const listener of [...this.#listeners]) listener();
  }
}

/** One socket the client opened on the scripted room. */
export interface ScriptedSocket {
  readonly events: InstanceSocketEvents;
  /** Every message the client sent on it, decoded by the room's own decoder. */
  readonly sent: ClientMessage[];
  /** The raw text, for a test that walks it. */
  readonly texts: string[];
  open: boolean;
  closedByClient: boolean;
}

/** A room played by hand. */
export class ScriptedRoom {
  readonly sockets: ScriptedSocket[] = [];
  readonly tickets: string[] = [];
  /** What a ticket request answers. */
  ticketAnswer: () => TicketAnswer = () => ({
    kind: 'ticket',
    ticket: `ticket-${String(this.tickets.length)}`,
  });
  /** The masses tickets were asked with. */
  readonly masses: number[] = [];
  /** Every in-ride report filed through this room's link (#789), in order. */
  readonly reports: {
    readonly roomId: string;
    readonly riderId: number;
    readonly reason: RoomReportReason;
  }[] = [];
  /** What a report answers. */
  reportAnswer: () => RoomReportAnswer = () => ({ kind: 'reported' });

  /** The link a session reaches this room through. */
  link(declaredMassKilograms = 72): RoomLink {
    return {
      ticket: () => {
        this.masses.push(declaredMassKilograms);
        const answer = this.ticketAnswer();
        if (answer.kind === 'ticket') this.tickets.push(answer.ticket);
        return Promise.resolve(answer);
      },
      open: (_roomId, events) => {
        const socket: ScriptedSocket = {
          events,
          sent: [],
          texts: [],
          open: false,
          closedByClient: false,
        };
        this.sockets.push(socket);
        return {
          send: (text) => {
            if (!socket.open) return;
            socket.texts.push(text);
            const decoded = decodeClientMessage(text, { physicsVersion: PHYSICS_VERSION });
            if (decoded.ok) socket.sent.push(decoded.message);
          },
          close: () => {
            if (!socket.open) return;
            socket.open = false;
            socket.closedByClient = true;
            events.onClose(1000, 'left');
          },
        };
      },
      report: (roomId, riderId, reason) => {
        this.reports.push({ roomId, riderId, reason });
        return Promise.resolve(this.reportAnswer());
      },
    };
  }

  /** The newest socket. */
  get socket(): ScriptedSocket {
    const socket = this.sockets.at(-1);
    if (socket === undefined) throw new Error('no socket was opened');
    return socket;
  }

  /** The newest socket opens. */
  accept(): void {
    this.socket.open = true;
    this.socket.events.onOpen();
  }

  send(message: RoomMessage): void {
    this.socket.events.onText(encodeMessage(message));
  }

  welcome(
    riderId: number,
    kind: 'ride' | 'race' = 'ride',
    drafting: 'on' | 'off' = 'on',
    lapRace?: LapRaceConfig,
    /** The room's Discord voice link (#875), as a room with voice says it. */
    voiceInvite?: string,
    /** The room's draft strength (#4591), as a version-7 room says it; absent, an earlier room. */
    draftStrengthPercent?: number,
  ): void {
    this.send({
      type: 'welcome',
      riderId,
      routeRef: { sha256: 'a'.repeat(64) },
      roomConfig: {
        kind,
        ridingPosition: 'hoods',
        reportIntervalMs: REPORT_INTERVAL_MS,
        frameIntervalMs: FRAME_INTERVAL_MS,
        drafting,
        ...(draftStrengthPercent === undefined ? {} : { draftStrengthPercent }),
        ...(lapRace === undefined ? {} : { lapRace }),
      },
      ...(voiceInvite === undefined ? {} : { voiceInvite }),
    });
  }

  /** A frame; a lap race's carries `ackSequence` and the tick's item events too (#1911). */
  frame(
    tick: number,
    riders: readonly FrameRider[],
    extra: { readonly ackSequence?: number; readonly itemEvents?: readonly ItemEvent[] } = {},
  ): void {
    this.send({ type: 'frame', tick, riders, ...extra });
  }

  /** A race names a rider (#1347). */
  name(riderId: number, displayName: string): void {
    this.send({ type: 'name', riderId, displayName });
  }

  /** A race's standings, in the room's order, gaps to this socket's rider (#1347). */
  standings(tick: number, riders: readonly StandingsRider[]): void {
    this.send({ type: 'standings', tick, riders });
  }

  /**
   * The newest socket dies with no close event (#3750): a phone's link gone
   * while its app was in the background. Nothing reaches either side again.
   */
  dieSilently(): void {
    this.socket.open = false;
  }

  /** The room (or the tunnel in front of it) closes the newest socket. */
  closeFromServer(code = 1006, reason = ''): void {
    const socket = this.socket;
    if (!socket.open) return;
    socket.open = false;
    socket.events.onClose(code, reason);
  }
}

/** A frame rider at `metres` and `metresPerSecond`, the room's draft on them `draftPercent`. */
export function frameRider(
  riderId: number,
  metres: number,
  metresPerSecond = 10,
  draftPercent = 0,
): FrameRider {
  return {
    riderId,
    decimetres: Math.floor(metres * 10),
    centimetresPerSecond: Math.round(metresPerSecond * 100),
    draftPercent,
    flags: 0,
  };
}

/** A lap race's frame rider (#1911): {@link frameRider} with the room's four lap slots. */
export function lapFrameRider(
  riderId: number,
  metres: number,
  slots: {
    readonly offsetMetres?: number;
    readonly lane?: number;
    readonly held?: HeldItem;
    readonly lapsDone?: number;
  } = {},
  metresPerSecond = 10,
): FrameRider {
  return {
    ...frameRider(riderId, metres, metresPerSecond),
    raceOffsetCentimetres: Math.round((slots.offsetMetres ?? 0) * 100),
    lane: slots.lane ?? 1,
    held: slots.held ?? 'none',
    lapsDone: slots.lapsDone ?? 0,
  };
}

/** A standings row: `gapSeconds` behind the recipient (negative ahead), at `wattsPerKilogram`. */
export function standingsRider(
  riderId: number,
  gapSeconds: number,
  wattsPerKilogram: number,
  flags = 0,
): StandingsRider {
  return {
    riderId,
    gapDeciseconds: Math.round(gapSeconds * 10),
    wattsPerKilogramTenths: Math.round(wattsPerKilogram * 10),
    flags,
  };
}
