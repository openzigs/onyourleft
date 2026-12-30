// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A static host that answers as Cloudflare Pages does — #5059, ADR 0123 D-3.
 *
 * `vite preview` sends none of the headers the public copy will have, and
 * answers a missing path with the document. This serves the built output the
 * way Pages documents it: the `_headers` file is applied and never served,
 * `/index.html` is a redirect to `/`, a missing path is `404.html` with a 404,
 * and a range is answered whole. {@link WebAppServer.serve} replaces the whole
 * site at once, which is what a publication does.
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';

import { headersFor, parseHeaders } from '../tools/web-app/pages-headers';

const TYPES: Record<string, string> = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

export interface WebAppServer {
  readonly origin: string;
  /** Replace the site with the build in `directory`. */
  serve(directory: string): void;
  /** Every path asked for since the site was last replaced. */
  asked(): readonly string[];
  /** Every path answered with a 404 since the site was last replaced. */
  missing(): readonly string[];
  close(): Promise<void>;
}

export async function webAppServer(first: string): Promise<WebAppServer> {
  let directory = first;
  let missed: string[] = [];
  let asked: string[] = [];
  const answer = (response: ServerResponse, status: number, file: string, path: string): void => {
    const rules = parseHeaders(readFileSync(join(directory, '_headers'), 'utf8'));
    response.writeHead(status, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      // What Pages sends where `_headers` says nothing.
      'cache-control': 'public, max-age=0, must-revalidate',
      ...headersFor(rules, path),
    });
    response.end(readFileSync(file));
  };
  const server = createServer((request, response) => {
    const path = decodeURIComponent(new URL(request.url ?? '/', 'http://host').pathname);
    asked.push(path);
    if (path.endsWith('.html')) {
      response.writeHead(308, { location: path.replace(/(?:\/index)?\.html$/, '') || '/' }).end();
      return;
    }
    const file = join(directory, normalize(path === '/' ? '/index.html' : path));
    if (path !== '/_headers' && existsSync(file) && statSync(file).isFile()) {
      answer(response, 200, file, path);
      return;
    }
    missed.push(path);
    answer(response, 404, join(directory, '404.html'), path);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
    serve(next) {
      directory = next;
      missed = [];
      asked = [];
    },
    asked: () => asked,
    missing: () => missed,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}
