// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A room worker whose sockets have each closed before their hello is read: it
 * says so, and then asks for the ticket. Once it is answered it ends that room
 * race as `finished`, so a router test can read that it was. Test support,
 * never forked by the instance.
 */

import type { FromWorker, ToWorker } from './ipc.ts';

const send = (message: FromWorker): void => {
  process.send?.(message);
};

process.on('message', (message: ToWorker) => {
  if (message.type === 'socket') {
    const { socketId } = message;
    send({ type: 'socket-closed', socketId });
    send({ type: 'admit', id: 1, roomId: message.plan.roomId, ticket: 'ticket-ann', socketId });
  } else if (message.type === 'admitted') {
    send({ type: 'race-finished', roomId: message.admission === null ? 'refused' : 'admitted' });
  }
});
process.on('disconnect', () => process.exit(0));

send({ type: 'ready', pid: process.pid });
