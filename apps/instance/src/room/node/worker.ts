// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Socket } from 'node:net';

import { MAXIMUM_MESSAGE_BYTES } from '@onyourleft/protocol';
import { WebSocketServer } from 'ws';

import { errorName } from '../../log.ts';
import { SERVER_STOPPING } from '../close-codes.ts';
import type { Admission } from '../core/room.ts';
import { settingsFromPlan } from '../room-plan.ts';
import { withAutoPongBound } from './auto-pongs.ts';
import type { FromWorker, ToWorker, WorkerSettings } from './ipc.ts';
import { RoomHost } from './room-host.ts';

/**
 * One room worker: a process of its own, one per core (#780, spike 0013 §4.1 —
 * one event loop is one core, whatever the box has). Started by the router
 * (`router.ts`) through `worker-main.ts`, which registers the resolve hook
 * first.
 *
 * It holds sockets, not a database: the router hands it each socket already
 * accepted by the HTTP process's `node:http` server, as a handle over the IPC
 * channel, with the upgrade request copied beside it. `ws` completes the
 * WebSocket handshake HERE — so the compression it negotiates, and every byte
 * a room sends after, are this process's work and not the HTTP process's.
 * Tickets are asked of the HTTP process (the book is there), and results are
 * handed back to it (the one writer, ADR 0037 D-5).
 */

const settings = JSON.parse(process.argv[2] ?? '{}') as WorkerSettings;

function send(message: FromWorker): void {
  process.send?.(message);
}

const pending = new Map<number, (answer: Admission | null | 'unread') => void>();
const seatsPending = new Map<number, (ok: boolean) => void>();
let nextRequest = 0;

const host = new RoomHost({
  now: () => Date.now(),
  admit: (roomId, ticket, socketId) =>
    new Promise((resolve, reject) => {
      nextRequest += 1;
      pending.set(nextRequest, (answer) => {
        if (answer === 'unread') reject(new Error('the ticket could not be looked up'));
        else resolve(answer ?? undefined);
      });
      send({ type: 'admit', id: nextRequest, roomId, ticket, socketId });
    }),
  onResult: (roomId, result) => send({ type: 'result', roomId, result }),
  onFlag: (roomId, flag) => send({ type: 'flag', roomId, flag }),
  onRaceStarted: (roomId) => send({ type: 'race-started', roomId }),
  onRaceFinished: (roomId) => send({ type: 'race-finished', roomId }),
  onRoomClosed: (roomId, phase) => send({ type: 'room-closed', roomId, phase }),
  onSocketClosed: (socketId) => send({ type: 'socket-closed', socketId }),
  onProtocolClose: (roomId, reason, count) =>
    send({ type: 'protocol-close', roomId, reason, count }),
  onFailure: (error) => send({ type: 'failed', error: errorName(error) }),
  onItemEvent: (roomId, event) =>
    send({
      type: 'item-event',
      roomId,
      riderId: event.riderId,
      event: event.event,
      item: event.item,
    }),
  maxBufferedBytes: settings.maxBufferedBytes,
  pingIntervalMs: settings.pingIntervalMs,
  ...(settings.helloDeadlineMs === undefined ? {} : { helloDeadlineMs: settings.helloDeadlineMs }),
  // #3749: the instance's seat ceiling is the router's, which sees every worker.
  onSeats: (seats) => send({ type: 'seats', ...seats }),
  onSocketSeated: (socketId, roomId, athleteId) =>
    send({ type: 'socket-seated', socketId, roomId, athleteId }),
  ...(settings.seatCeiling === true
    ? {
        seatCeiling: {
          take: (roomId) =>
            new Promise<boolean>((resolve) => {
              nextRequest += 1;
              seatsPending.set(nextRequest, resolve);
              send({ type: 'seat-take', id: nextRequest, roomId });
            }),
          release: () => send({ type: 'seat-release' }),
        },
      }
    : {}),
});

/**
 * `perMessageDeflate` is `false` unless the operator set it (ruling Q16,
 * ADR 0037 D-3): `ws`'s own server default, stated rather than inherited.
 * `maxPayload` is the protocol's own bound on a message, so a client cannot
 * make this process buffer more than that for one frame.
 * `maxPendingAutoPongs` bounds the pongs a peer that pings and never reads can
 * make it queue, and terminates that peer past the bound (#3785).
 */
const wss = new WebSocketServer(
  withAutoPongBound({
    noServer: true,
    clientTracking: false,
    perMessageDeflate: settings.compression,
    maxPayload: MAXIMUM_MESSAGE_BYTES,
  }),
);

process.on('message', (message: ToWorker, handle?: Socket) => {
  switch (message.type) {
    case 'socket': {
      if (handle === undefined) return;
      const request = {
        method: message.request.method,
        url: message.request.url,
        headers: message.request.headers,
        socket: handle,
      };
      // #3749's review: a socket that closes while this worker does not hold
      // its room — a declined handshake, a rejected plan — says so, or the
      // router would count the room as running for good.
      const roomId = message.plan.roomId;
      const closed = (): FromWorker =>
        host.holds(roomId)
          ? { type: 'socket-closed', socketId: message.socketId }
          : { type: 'socket-closed', socketId: message.socketId, unheldRoom: roomId };
      let roomSettings;
      try {
        roomSettings = settingsFromPlan(message.plan);
      } catch {
        handle.destroy();
        send(closed());
        return;
      }
      wss.handleUpgrade(
        request as unknown as Parameters<typeof wss.handleUpgrade>[0],
        handle,
        Buffer.from(message.head, 'base64'),
        (ws) => {
          host.accept(
            message.plan.roomId,
            roomSettings,
            ws,
            message.socketId,
            message.started,
            message.plan.startedBy,
            message.plan.voiceInvite,
            message.probation,
          );
        },
      );
      // A handshake `ws` refused (a bad key, a wrong version) destroys the
      // socket without calling back; the router still holds its copy.
      handle.once('close', () => {
        if (handle.destroyed) send(closed());
      });
      return;
    }
    case 'admitted': {
      const resolve = pending.get(message.id);
      pending.delete(message.id);
      resolve?.(message.admission);
      return;
    }
    case 'seat-granted': {
      const resolve = seatsPending.get(message.id);
      seatsPending.delete(message.id);
      resolve?.(message.ok);
      return;
    }
    case 'start':
      send({ type: 'started', id: message.id, ok: host.start(message.roomId, message.athleteId) });
      return;
    case 'remove':
      send({ type: 'removed', id: message.id, ok: host.remove(message.roomId, message.athleteId) });
      return;
    case 'give-up':
      host.giveUp(message.roomId, message.athleteId, message.socketId);
      return;
    case 'disconnect':
      host.disconnect(message.socketId);
      return;
    case 'voice':
      host.setVoiceInvite(message.roomId, message.invite, message.withheldFrom);
      return;
    case 'seat':
      send({
        type: 'seated',
        id: message.id,
        seat: host.seatOf(message.roomId, message.riderId) ?? null,
      });
      return;
    case 'rooms':
      send({ type: 'rooms', id: message.id, rooms: host.summaries() });
      return;
    case 'end':
      send({ type: 'ended', id: message.id, ok: host.end(message.roomId) });
      return;
    case 'evict':
      host.evict(message.socketId);
      return;
    case 'metrics':
      send({
        type: 'metrics',
        id: message.id,
        metrics: host.metrics(),
        rssBytes: process.memoryUsage().rss,
      });
      return;
    case 'shutdown':
      void host.stop(SERVER_STOPPING).then(() => {
        // Disconnect only once `stopped` has been written, so it is not lost.
        process.send?.({ type: 'stopped' } satisfies FromWorker, undefined, {}, () =>
          process.disconnect?.(),
        );
      });
      return;
  }
});

// The router going away is this worker going away: an orphan would hold sockets nobody routes.
process.on('disconnect', () => process.exit(0));

send({ type: 'ready', pid: process.pid });
