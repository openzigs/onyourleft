// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Who is told that a rider breached a power ceiling — #5316, ADR 0028's
 * 2027-01-01 entry. A race tells every rider in it, in its frames and its
 * standings; a group ride tells no rider, in any message.
 *
 * One script drives the room core and both adapters, as `conformance.test.ts`
 * does, and every claim is read from what each rider's socket was SENT,
 * decoded as a client decodes it. That the room still files its report in both
 * kinds of room is `node/room-host.test.ts`'s.
 */

import { describe, expect, it } from 'vitest';

import {
  decodeRoomMessage,
  FLAG_COASTING,
  FLAG_PLAUSIBILITY,
  type RoomKind,
  type RoomMessage,
} from '@onyourleft/protocol';

import {
  CLOSED_BY_ROOM,
  coreRoom,
  type RoomUnderTest,
  type Transcript,
} from './conformance-testing.ts';
import { admitByTable, FLAT_COURSE, helloText, reportText } from './core/room-testing.ts';
import { roomSettings, type RoomSettings } from './core/settings.ts';
import { fakeDurableRoom } from './durable-object/fake-runtime-testing.ts';
import { nodeRoom } from './node/node-room-testing.ts';

const settingsOf = (kind: RoomKind): RoomSettings =>
  roomSettings({ kind, ridingPosition: 'hoods', course: FLAT_COURSE, countdownMs: 0 });

/** Tiny declares 40 kg, so 800 W is 20 W/kg: over the 5 s ceiling of 18. */
const admit = admitByTable({ tiny: 40 });

const TINY = 0;
const ANN = 1;

/** The tick Tiny reports nothing for, the one they are away for, and the last. */
const SILENT_TICK = 8;
const AWAY_TICK = 10;
const LAST_TICK = 13;

/**
 * Tiny rides at 800 W from the first second and Ann at 200 W. Tiny is silent
 * for one tick, then drops and comes back on a new socket, so what a rider is
 * sent as they rejoin is in the transcript too.
 */
async function ride(room: RoomUnderTest): Promise<Transcript> {
  await room.connect('tiny');
  await room.send('tiny', helloText('ticket-tiny'), 0);
  await room.connect('ann');
  await room.send('ann', helloText('ticket-ann'), 0);
  await room.start(0);
  let tiny = 'tiny';
  for (let tick = 1; tick <= LAST_TICK; tick += 1) {
    const atMs = tick * 1_000;
    await room.send('ann', reportText(tick, atMs - 500, 200), atMs - 500);
    if (tick === AWAY_TICK) await room.hangUp('tiny', atMs - 400);
    if (tick === AWAY_TICK + 1) {
      tiny = 'tiny-again';
      await room.connect(tiny);
      await room.send(tiny, helloText('ticket-tiny'), atMs - 600);
    }
    if (tick !== SILENT_TICK && tick !== AWAY_TICK) {
      await room.send(tiny, reportText(tick, atMs - 500, 800), atMs - 500);
    }
    await room.tick(atMs);
  }
  return room.transcript();
}

function received(transcript: Transcript, label: string): RoomMessage[] {
  return (transcript[label] ?? []).flatMap((text) => {
    if (text === CLOSED_BY_ROOM) return [];
    const decoded = decodeRoomMessage(text);
    if (!decoded.ok) throw new Error(`a client refuses this: ${decoded.refusal.reason}`);
    return [decoded.message];
  });
}

/** `tick: flags` of one rider, in every message of `type` the socket was sent. */
function flagsSent(
  transcript: Transcript,
  label: string,
  type: 'frame' | 'standings',
  riderId: number,
): Record<number, number | undefined> {
  return Object.fromEntries(
    received(transcript, label).flatMap((message) =>
      message.type === type
        ? [[message.tick, message.riders.find((each) => each.riderId === riderId)?.flags]]
        : [],
    ),
  );
}

/** What Tiny's flags are on each tick of `from` to `to`, with the mark from the fifth second or never. */
function tinyFlags(from: number, to: number, marked: boolean): Record<number, number> {
  const flags: Record<number, number> = {};
  for (let tick = from; tick <= to; tick += 1) {
    const coasting = tick === SILENT_TICK || tick === AWAY_TICK ? FLAG_COASTING : 0;
    flags[tick] = coasting | (marked && tick >= 5 ? FLAG_PLAUSIBILITY : 0);
  }
  return flags;
}

/** Each socket, and the ticks it was there for. */
const SOCKETS = [
  ['ann', 1, LAST_TICK],
  ['tiny', 1, AWAY_TICK - 1],
  ['tiny-again', AWAY_TICK + 1, LAST_TICK],
] as const;

const ROOMS: readonly (readonly [string, (kind: RoomKind) => RoomUnderTest])[] = [
  ['the room core', (kind) => coreRoom(settingsOf(kind), admit)],
  ['the Node adapter', (kind) => nodeRoom(settingsOf(kind), admit)],
  ['the Durable Object adapter', (kind) => fakeDurableRoom(settingsOf(kind), admit)],
];

async function transcriptOf(room: RoomUnderTest): Promise<Transcript> {
  try {
    return await ride(room);
  } finally {
    await room.dispose();
  }
}

describe.each(ROOMS)('the mark of a breached power ceiling, as %s sends it — #5316', (_, make) => {
  it('is in no frame of a group ride, whoever receives it, and coasting still is', async () => {
    const transcript = await transcriptOf(make('ride'));
    for (const [label, from, to] of SOCKETS) {
      expect(flagsSent(transcript, label, 'frame', TINY), label).toEqual(
        tinyFlags(from, to, false),
      );
      expect(Object.values(flagsSent(transcript, label, 'frame', ANN)), label).toEqual(
        Array.from({ length: to - from + 1 }, () => 0),
      );
      // Nothing else a group ride sends could carry it: these are all it sent.
      expect(new Set(received(transcript, label).map((message) => message.type)), label).toEqual(
        new Set(['welcome', 'frame']),
      );
    }
  });

  it('is in every frame and standings of a race from the breach on, to both riders', async () => {
    const transcript = await transcriptOf(make('race'));
    for (const [label, from, to] of SOCKETS) {
      for (const type of ['frame', 'standings'] as const) {
        expect(flagsSent(transcript, label, type, TINY), `${label} ${type}`).toEqual(
          tinyFlags(from, to, true),
        );
      }
    }
  });
});
