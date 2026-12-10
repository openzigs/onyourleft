// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A room worker that completes the handshake on every socket it is handed
 * and sends back, as its one message, the request headers it was given — so
 * a router test can read what crossed to a worker (#3749: only what the
 * handshake needs, and never the client's address). Test support, never
 * forked by the instance.
 */

import type { Socket } from 'node:net';

import { WebSocketServer } from 'ws';

import type { ToWorker } from './ipc.ts';

const wss = new WebSocketServer({ noServer: true, clientTracking: false });

process.on('message', (message: ToWorker, handle?: Socket) => {
  if (message.type !== 'socket' || handle === undefined) return;
  const request = { ...message.request, socket: handle };
  wss.handleUpgrade(
    request as unknown as Parameters<typeof wss.handleUpgrade>[0],
    handle,
    Buffer.from(message.head, 'base64'),
    (ws) => {
      ws.send(JSON.stringify(message.request.headers));
    },
  );
});
process.on('disconnect', () => process.exit(0));
process.send?.({ type: 'ready', pid: process.pid });
