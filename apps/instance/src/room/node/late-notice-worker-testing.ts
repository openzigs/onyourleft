// SPDX-License-Identifier: AGPL-3.0-or-later

import { registerHooks } from 'node:module';

import { resolveExtensionless } from '../../node-imports.ts';

/**
 * The real room worker (`worker.ts`) with its `socket-closed` notices stripped
 * of `unheldRoom` — so a router test can hold the window #897 is about, in
 * which the router's placement still names a worker that holds no such room
 * because the worker's word that it does not has not been read yet (#3749's
 * review: the real worker gives such a placement back at once). Test
 * support, never forked by the instance.
 */

const send = process.send?.bind(process);
if (send !== undefined) {
  process.send = ((message: unknown, ...rest: unknown[]) => {
    if (
      typeof message === 'object' &&
      message !== null &&
      (message as { type?: unknown }).type === 'socket-closed'
    ) {
      const kept: Record<string, unknown> = { ...message };
      delete kept['unheldRoom'];
      return (send as (...args: unknown[]) => boolean)(kept, ...rest);
    }
    return (send as (...args: unknown[]) => boolean)(message, ...rest);
  }) as typeof process.send;
}

registerHooks({ resolve: resolveExtensionless });

await import('./worker.ts');
