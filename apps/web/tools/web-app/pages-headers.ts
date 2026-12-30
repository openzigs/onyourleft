// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What the browser copy's host sends with every file** — #5059, ADR 0123 D-3.
 *
 * Cloudflare Pages reads a `_headers` file out of what is uploaded to it. This
 * writes that file, and reads one back the way Pages does, so the browser gate
 * serves the built output under the headers it will really have
 * (`browser/web-app-server.ts`).
 *
 * Each directive's reason is in ADR 0123 D-3. The two a reader asks about first:
 *
 * - ⚠️ **`connect-src` names schemes and not hosts.** A rider types their own
 *   instance's address and their own side camera computer's, so no list written
 *   here could hold them. What the app may contact without being asked is held
 *   by `src/privacy/no-network.test.ts`, in the code and not in a header.
 * - ⚠️ **No `'unsafe-eval'`**, which the owner admitted for the demo page only
 *   (#1683). `transcoder-without-eval.ts` is what makes that possible.
 */

/**
 * A file whose name changes with its bytes. A browser could keep one for ever,
 * and is told a day: ⚠️ a rule matches a path and not an answer, so a file that
 * is missing may be sent this with its 404 (Cloudflare does not document it).
 * For a year, a page would go on finding the file gone after it was put back.
 * Past the day an unchanged file is a 304, which costs nothing.
 */
const A_DAY = 'public, max-age=86400';

/**
 * The document and the worker: asked about every time, and never rewritten on
 * the way. `no-transform` is what stops Cloudflare writing a script of its own
 * into the page, which the policy would then block.
 */
const ASK_EVERY_TIME = 'no-cache, no-transform';

/** The longest line Pages reads, and the most rules (its documented limits). */
export const LINE_LIMIT = 2_000;
export const RULE_LIMIT = 100;

/** The app's Content-Security-Policy, with the hash of each inline script the page carries. */
export function contentSecurityPolicy(scriptHashes: readonly string[]): string {
  return [
    "default-src 'self'",
    ['script-src', "'self'", "'wasm-unsafe-eval'", ...scriptHashes].join(' '),
    // The component library writes a `<style>` while a dialog holds the page still.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "media-src 'self' blob:",
    "font-src 'self'",
    // The map's host, and a rider's own computer on their network, which looks at the
    // camera's pictures. No socket: only a room has one, and this copy offers no instance.
    "connect-src 'self' https: http: blob: data:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ');
}

/**
 * What the app never asks a browser for, refused so that nothing on the page
 * can. Bluetooth, the camera, the screen lock and controllers are not named:
 * each is the page's own by default, which is what the app needs.
 */
const PERMISSIONS = ['geolocation', 'microphone', 'payment', 'usb', 'serial', 'hid', 'midi']
  .map((feature) => `${feature}=()`)
  .join(', ');

export interface HeadersOptions {
  /** `scriptHash` of each inline script in the document. */
  readonly scriptHashes: readonly string[];
  /** What is named by its contents: a directory, ending in `/`, or one file. */
  readonly byContents: readonly string[];
}

/** The `_headers` file. */
export function headersFile({ scriptHashes, byContents }: HeadersOptions): string {
  const rules: [path: string, headers: Record<string, string>][] = [
    [
      '/*',
      {
        'Content-Security-Policy': contentSecurityPolicy(scriptHashes),
        'Permissions-Policy': PERMISSIONS,
        'Referrer-Policy': 'no-referrer',
        'Strict-Transport-Security': 'max-age=31536000',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
      },
    ],
    // Pages answers `/index.html` with a redirect to `/`, so this is the document.
    ['/', { 'Cache-Control': ASK_EVERY_TIME }],
    ['/sw.js', { 'Cache-Control': ASK_EVERY_TIME }],
    ...byContents.map((name): [string, Record<string, string>] => [
      name.endsWith('/') ? `/${name}*` : `/${name}`,
      { 'Cache-Control': A_DAY },
    ]),
  ];
  const lines = rules.flatMap(([path, headers]) => [
    path,
    ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`),
  ]);
  const long = lines.find((line) => line.length > LINE_LIMIT);
  if (long !== undefined || rules.length > RULE_LIMIT) {
    throw new Error(
      `oyl-web-app: _headers has ${String(rules.length)} rules and a line of ` +
        `${String(Math.max(...lines.map((line) => line.length)))} characters; Pages reads ` +
        `${String(RULE_LIMIT)} rules and ${String(LINE_LIMIT)} characters, and drops what is over`,
    );
  }
  return `${lines.join('\n')}\n`;
}

/** One rule of a `_headers` file: a path, with at most one `*`, and its headers. */
export interface HeaderRule {
  readonly path: string;
  readonly headers: readonly (readonly [name: string, value: string])[];
}

/** `text` read as Pages reads it. */
export function parseHeaders(text: string): HeaderRule[] {
  const rules: { path: string; headers: [string, string][] }[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      rules.push({ path: line.trim(), headers: [] });
      continue;
    }
    const colon = line.indexOf(':');
    const rule = rules.at(-1);
    if (colon === -1 || rule === undefined) throw new Error(`_headers: cannot read "${line}"`);
    rule.headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
  }
  return rules;
}

/** The headers `path` is answered with: every rule that matches, a name set twice joined by a comma. */
export function headersFor(rules: readonly HeaderRule[], path: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const rule of rules) {
    const [before = '', after] = rule.path.split('*');
    const matches =
      after === undefined
        ? path === before
        : path.length >= before.length + after.length &&
          path.startsWith(before) &&
          path.endsWith(after);
    if (!matches) continue;
    for (const [name, value] of rule.headers) {
      const key = name.toLowerCase();
      found[key] = found[key] === undefined ? value : `${found[key]}, ${value}`;
    }
  }
  return found;
}
