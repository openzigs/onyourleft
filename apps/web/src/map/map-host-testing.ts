// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The four ways the map host turns an app away, for every reader's test — #5060.
 *
 * Test support: imported only by tests.
 */

/** Cloudflare's Error 1027 page, cut to what matters: a status and a body that is not a tile. */
const DAILY_LIMIT_PAGE = '<!doctype html><title>Error 1027</title>This website has been limited.';

export interface Refusal {
  readonly name: string;
  readonly answer: () => Promise<Response>;
  /** Whether one is enough to stop asking: a status that says no, and not a silence. */
  readonly atOnce: boolean;
}

const status = (code: number, body: string | null = null): (() => Promise<Response>) => {
  return () => Promise.resolve(new Response(body, { status: code }));
};

export const REFUSALS: readonly Refusal[] = [
  { name: 'a 403', answer: status(403), atOnce: true },
  { name: 'a 429', answer: status(429), atOnce: true },
  {
    name: 'the daily limit’s page (1027), where its status can be read',
    answer: status(429, DAILY_LIMIT_PAGE),
    atOnce: true,
  },
  {
    // It has no CORS header, so `fetch` rejects as it does for no host at all.
    name: 'the daily limit’s page (1027), as a browser hands it over',
    answer: () => Promise.reject(new TypeError('Failed to fetch')),
    atOnce: false,
  },
  {
    name: 'a dead host',
    answer: () => Promise.reject(new TypeError('NetworkError when attempting to fetch resource.')),
    atOnce: false,
  },
  { name: 'a host that is failing (503)', answer: status(503), atOnce: false },
];
