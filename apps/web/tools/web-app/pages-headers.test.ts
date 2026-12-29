// SPDX-License-Identifier: AGPL-3.0-or-later

/** #5059, ADR 0123 D-3: the headers the browser copy's host is told to send. */

import { describe, expect, it } from 'vitest';

import { contentSecurityPolicy, headersFile, headersFor, parseHeaders } from './pages-headers';

const FILE = headersFile({
  scriptHashes: ["'sha256-theme'"],
  byContents: ['assets/', 'realistic/0123456789ab/', 'routing/worker-12345678.js'],
});
const headers = (path: string): Record<string, string> => headersFor(parseHeaders(FILE), path);

const directive = (policy: string, name: string): string | undefined =>
  policy
    .split('; ')
    .find((each) => each.startsWith(`${name} `))
    ?.slice(name.length + 1);

describe('the browser copy’s headers — #5059', () => {
  it('runs this origin’s scripts and the page’s own inline one, and no code from text', () => {
    const policy = headers('/')['content-security-policy'] ?? '';
    expect(directive(policy, 'script-src')).toBe("'self' 'wasm-unsafe-eval' 'sha256-theme'");
    expect(policy).not.toContain("'unsafe-eval'");
    expect(directive(policy, 'object-src')).toBe("'none'");
    expect(directive(policy, 'base-uri')).toBe("'none'");
    expect(directive(policy, 'frame-ancestors')).toBe("'none'");
  });

  it('lets a rider reach their own computer on a private address, and opens no room’s socket', () => {
    const allowed = directive(contentSecurityPolicy([]), 'connect-src')?.split(' ');
    expect(allowed).toEqual(expect.arrayContaining(["'self'", 'https:', 'http:']));
    expect(allowed).not.toContain('wss:');
    expect(allowed).not.toContain('ws:');
  });

  it('sends the policy with every file, the worker and a script among them', () => {
    for (const path of ['/', '/sw.js', '/assets/a-12345678.js', '/anything/else.txt']) {
      expect(headers(path)['content-security-policy'], path).toBe(
        contentSecurityPolicy(["'sha256-theme'"]),
      );
      expect(headers(path)['x-content-type-options'], path).toBe('nosniff');
    }
  });

  it('keeps a day only what is named by its contents, and says one thing about each', () => {
    const cache = (path: string): string | undefined => headers(path)['cache-control'];
    expect(cache('/assets/a-12345678.js')).toBe('public, max-age=86400');
    expect(cache('/realistic/0123456789ab/sky.hdr')).toBe('public, max-age=86400');
    expect(cache('/routing/worker-12345678.js')).toBe('public, max-age=86400');
    expect(cache('/routing/worker-12345678.js.txt')).toBeUndefined();
    expect(cache('/routing/third-party.txt')).toBeUndefined();
    // The document and the worker are how a new version is found at all.
    expect(cache('/')).toBe('no-cache, no-transform');
    expect(cache('/sw.js')).toBe('no-cache, no-transform');
    expect(cache('/manifest.webmanifest')).toBeUndefined();
    expect(cache('/realistic/other.hdr')).toBeUndefined();
  });

  it('lets a file that was missing be found within a day of being put back', () => {
    // The rule is by path, so the 404 of a file that is not there may carry it.
    const cache = headers('/assets/gone-12345678.js')['cache-control'] ?? '';
    expect(Number(/max-age=(\d+)/.exec(cache)?.[1])).toBeLessThanOrEqual(86_400);
    expect(cache).not.toContain('immutable');
  });

  it('refuses Bluetooth and the camera to nobody, and what the app never uses to everybody', () => {
    const permissions = headers('/')['permissions-policy'] ?? '';
    expect(permissions).toContain('geolocation=()');
    expect(permissions).toContain('microphone=()');
    expect(permissions).not.toMatch(/bluetooth|camera|wake-lock|gamepad/);
  });

  it('refuses a line or a file longer than Pages reads', () => {
    const byContents = ['assets/'];
    expect(() => headersFile({ scriptHashes: ['x'.repeat(2_000)], byContents })).toThrow(/2000/);
    expect(() =>
      headersFile({ scriptHashes: [], byContents: Array.from({ length: 100 }, () => 'a/') }),
    ).toThrow(/103 rules/);
  });
});

describe('_headers, read as Pages reads it', () => {
  it('joins a header two rules set, matches a * greedily, and skips a comment', () => {
    const rules = parseHeaders(
      '# a comment\n/*\n  X-One: a\n/deep/*.js\n  X-One: b\n  X-Two: c:d\n/exact\n  X-One: e\n',
    );
    expect(headersFor(rules, '/deep/er/x.js')).toEqual({ 'x-one': 'a, b', 'x-two': 'c:d' });
    expect(headersFor(rules, '/exact')).toEqual({ 'x-one': 'a, e' });
    expect(headersFor(rules, '/exact/no')).toEqual({ 'x-one': 'a' });
    expect(() => parseHeaders('/*\n  nothing\n')).toThrow(/cannot read/);
  });
});
