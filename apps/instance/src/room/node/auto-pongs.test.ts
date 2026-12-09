// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The bound on a socket's unsent automatic pongs (#3785): stated on every
 * `WebSocketServer` the instance builds, never inherited from `ws`'s default.
 * That the bound cuts a flooding peer off, through a real room worker, is
 * `router.test.ts`' "a peer that pings and never reads".
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';

import { MAXIMUM_PENDING_AUTO_PONGS, withAutoPongBound } from './auto-pongs.ts';

const SOURCE = fileURLToPath(new URL('../../', import.meta.url));

/** Every `new WebSocketServer(` under `root` whose options do not come from {@link withAutoPongBound}. */
function unboundedServers(files: readonly string[], read: (path: string) => string, root: string) {
  const found: string[] = [];
  for (const file of files) {
    const text = read(file);
    for (const match of text.matchAll(/new WebSocketServer\(\s*([^\s(]*)/g)) {
      if (match[1] !== 'withAutoPongBound') found.push(relative(root, file));
    }
  }
  return found;
}

/** The instance's own source: test files and test support (`*-testing.ts`) are not servers it runs. */
function productionSources(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.ts'))
    .filter((path) => !path.endsWith('.test.ts') && !path.endsWith('-testing.ts'))
    .map((path) => join(root, path));
}

describe('the pending auto-pong bound — #3785', () => {
  it('is a positive whole number: 0 would switch the defence off', () => {
    expect(Number.isInteger(MAXIMUM_PENDING_AUTO_PONGS)).toBe(true);
    expect(MAXIMUM_PENDING_AUTO_PONGS).toBeGreaterThan(0);
  });

  it('is stated in the options themselves, beside the ones it was given', () => {
    const options = withAutoPongBound({ noServer: true, maxPayload: 1024 });
    expect(Object.hasOwn(options, 'maxPendingAutoPongs')).toBe(true);
    expect(options).toEqual({
      noServer: true,
      maxPayload: 1024,
      maxPendingAutoPongs: MAXIMUM_PENDING_AUTO_PONGS,
    });
  });

  it('is the value a ws server built from those options holds', () => {
    const wss = new WebSocketServer(withAutoPongBound({ noServer: true }));
    try {
      expect((wss.options as { maxPendingAutoPongs?: unknown }).maxPendingAutoPongs).toBe(
        MAXIMUM_PENDING_AUTO_PONGS,
      );
    } finally {
      wss.close();
    }
  });

  it('is on every WebSocketServer the instance builds — the worker’s and the router’s refuser', () => {
    const files = productionSources(SOURCE);
    const servers = files.filter((file) =>
      readFileSync(file, 'utf8').includes('new WebSocketServer('),
    );
    // The enumeration found the two servers there are, so an empty list below
    // is not an empty scan.
    expect(servers.map((file) => relative(SOURCE, file)).sort()).toEqual([
      join('room', 'node', 'router.ts'),
      join('room', 'node', 'worker.ts'),
    ]);
    expect(unboundedServers(files, (path) => readFileSync(path, 'utf8'), SOURCE)).toEqual([]);
  });

  it('finds a server built without the bound — the control', () => {
    const tree: Record<string, string> = {
      '/src/a.ts': 'const wss = new WebSocketServer({ noServer: true });',
      '/src/b.ts': 'const wss = new WebSocketServer(withAutoPongBound({ noServer: true }));',
      '/src/c.ts': 'const wss = new WebSocketServer(\n  options,\n);',
      '/src/d.ts': 'const wss = new WebSocketServer(\n  withAutoPongBound({}),\n);',
    };
    expect(unboundedServers(Object.keys(tree), (path) => tree[path] ?? '', '/src')).toEqual([
      'a.ts',
      'c.ts',
    ]);
  });
});
