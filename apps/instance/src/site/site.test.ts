// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The public site of the project's hosted instance (#5114): who gets a page
 * and who gets the JSON they always have, read back through the real
 * listener; the headers; that nothing on a page comes from another origin;
 * and that what the pages carry is the app's own.
 *
 * The instance under test has no store, no accounts and no keys, so every
 * page here is served by one that could read nothing.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { request as nodeRequest } from 'node:http';

import { defaultTreeAdapter, type DefaultTreeAdapterTypes, parse } from 'parse5';
import { afterEach, describe, expect, it } from 'vitest';

import type { Config } from '../config.ts';
import { startTestInstance, testConfig, type TestInstance } from '../instance-testing.ts';
import { buildSiteAssets, logoRecord, SITE_ASSET_SOURCES, siteAssetsText } from './assets.ts';
import { SITE_ASSETS } from './built.ts';
import { siteLinks } from './links.ts';
import { SUPPORT_URL } from './page.ts';
import { SITE_STYLE, SITE_STYLE_WITHOUT_TYPE } from './style.ts';
import { APP_LINKS, asksForAPage, notFoundPage, welcomePage } from './welcome.ts';

const ROOT = new URL('../../../../', import.meta.url);

/** What Chrome, Firefox and Safari send when a person opens an address. */
const BROWSER =
  'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8';
/** What the app's `fetch`, `curl`, and a caller that asks for JSON send. */
const CALLERS = [undefined, '*/*', 'application/json', 'application/json, text/plain, */*'];

const running: TestInstance[] = [];
afterEach(async () => {
  for (const each of running.splice(0)) await each.listening.close();
});

async function start(
  config: Partial<Config> = {},
  options: Parameters<typeof startTestInstance>[0] = {},
): Promise<TestInstance> {
  const instance = await startTestInstance({ ...options, config });
  running.push(instance);
  return instance;
}
const hosted = (): Promise<TestInstance> => start({ projectDocuments: true });

interface Answer {
  readonly status: number;
  readonly headers: Record<string, unknown>;
  readonly body: string;
}

/** One request with exactly these headers: `fetch` would add an `Accept` of its own. */
function send(url: string, method = 'GET', accept?: string): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const outgoing = nodeRequest(
      url,
      { method, headers: accept === undefined ? {} : { accept } },
      (incoming) => {
        let body = '';
        incoming.setEncoding('utf8');
        incoming.on('data', (chunk: string) => (body += chunk));
        incoming.on('end', () => {
          // The clock's, and so not the answer's: two answers are compared whole.
          const headers = { ...incoming.headers, date: undefined };
          resolve({ status: incoming.statusCode ?? 0, headers, body });
        });
      },
    );
    outgoing.on('error', reject);
    outgoing.end();
  });
}

/** Every element under `root`, as an HTML parser builds them. */
function elements(root: DefaultTreeAdapterTypes.ParentNode): DefaultTreeAdapterTypes.Element[] {
  return defaultTreeAdapter
    .getChildNodes(root)
    .filter((child) => defaultTreeAdapter.isElementNode(child))
    .flatMap((child) => [child, ...elements(child)]);
}
const attribute = (element: DefaultTreeAdapterTypes.Element, name: string): string | undefined =>
  element.attrs.find((each) => each.name === name)?.value;
/** A page's words, with no markup and no style. */
const words = (html: string): string =>
  html
    .replace(/<style>[^<]*<\/style>/, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ');

const SETTINGS = {
  projectDocuments: true,
  terms: null,
  legal: { privacyPolicyUrl: null as string | null },
  sourceUrl: 'https://code.example.org/s',
};

describe('GET / (#5114)', () => {
  it('is the welcome page on the hosted instance, for a browser and for any other caller', async () => {
    const { url } = await hosted();
    for (const accept of [BROWSER, ...CALLERS]) {
      const answer = await send(`${url}/`, 'GET', accept);
      expect(answer.status, accept).toBe(200);
      expect(answer.headers['content-type']).toBe('text/html; charset=utf-8');
      expect(answer.body).toMatch(/^<!doctype html>/);
      expect(words(answer.body)).toContain(
        'This address is the server the On Your Left app talks to.',
      );
    }
  });

  it('answers HEAD with the same headers and no body, and refuses every other method', async () => {
    const { url } = await hosted();
    const get = await send(`${url}/`, 'GET', BROWSER);
    const head = await send(`${url}/`, 'HEAD', BROWSER);
    expect(head.status).toBe(200);
    expect(head.body).toBe('');
    const framing = ['transfer-encoding', 'content-length', 'connection', 'keep-alive'];
    const said = ({ headers }: Answer): unknown =>
      Object.fromEntries(Object.entries(headers).filter(([name]) => !framing.includes(name)));
    expect(said(head)).toEqual(said(get));
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const answer = await send(`${url}/`, method, BROWSER);
      expect(answer.status, method).toBe(405);
      expect(answer.headers['allow']).toBe('GET, HEAD');
      expect(JSON.parse(answer.body)).toMatchObject({ error: { code: 'method_not_allowed' } });
    }
  });

  it('gives a HEAD through the fetch-style handler no body either', async () => {
    const { handler } = await hosted();
    const head = await handler(new Request('http://instance.invalid/', { method: 'HEAD' }));
    expect(head.status).toBe(200);
    expect(head.body).toBeNull();
  });

  it('is an address with no route on every other instance, for every method and caller', async () => {
    const seen: (string | null)[] = [];
    const { url } = await start({}, { observe: (route) => seen.push(route) });
    for (const method of ['GET', 'HEAD', 'POST', 'OPTIONS', 'DELETE']) {
      for (const accept of [BROWSER, ...CALLERS]) {
        const root = await send(`${url}/`, method, accept);
        expect(root, method).toEqual(await send(`${url}/no-such-address`, method, accept));
        expect(root.status).toBe(404);
        expect(root.headers['content-type']).toBe('application/json; charset=utf-8');
      }
    }
    // The log and the count name no route for it, as before.
    expect(new Set(seen)).toEqual(new Set([null]));
  });
});

describe('an address that is not there (#5114)', () => {
  it('is a page with a link home for a person’s browser on the hosted instance', async () => {
    const codes: (string | undefined)[] = [];
    const { url } = await start(
      { projectDocuments: true },
      { observe: (_route, _status, code) => codes.push(code) },
    );
    // The last is a page this instance has turned off, whose path has a route.
    for (const path of ['/nothing-here', '/admin', '/setup', '/consumer-health-data']) {
      const answer = await send(`${url}${path}?q=typed-by-a-visitor`, 'GET', BROWSER);
      expect(answer.status, path).toBe(404);
      expect(answer.headers['content-type']).toBe('text/html; charset=utf-8');
      const home = elements(parse(answer.body)).filter(
        (each) => each.tagName === 'a' && attribute(each, 'href') === '/',
      );
      expect(home.length, path).toBeGreaterThan(1);
      // It is one page, so it says neither the address nor what was typed.
      expect(answer.body).toBe(notFoundPage(testConfig({ projectDocuments: true })));
      expect(answer.body).not.toContain('typed-by-a-visitor');
    }
    // Counted as the errors they always were.
    expect(new Set(codes)).toEqual(new Set(['not_found']));
  });

  it('is the JSON it always was for the app and an API caller, byte for byte', async () => {
    const site = await hosted();
    const other = await start();
    for (const path of ['/nothing-here', '/v1/nothing', '/admin', '/setup']) {
      for (const accept of CALLERS) {
        const answer = await send(`${site.url}${path}`, 'GET', accept);
        expect(answer, path).toEqual(await send(`${other.url}${path}`, 'GET', accept));
        expect(answer.status).toBe(404);
        expect(answer.body).toBe(
          '{"error":{"code":"not_found","message":"There is nothing here that this device may see."}}',
        );
      }
      // A write is a caller's, whatever it says it accepts.
      expect(await send(`${site.url}${path}`, 'POST', BROWSER)).toEqual(
        await send(`${other.url}${path}`, 'POST', BROWSER),
      );
    }
  });

  it('is JSON where a route of the API answers `not_found`, even for a browser', async () => {
    const { url } = await hosted();
    const answer = await send(`${url}/metrics`, 'GET', BROWSER);
    expect(answer.status).toBe(404);
    expect(answer.headers['content-type']).toBe('application/json; charset=utf-8');
  });

  it('is JSON for a browser too on every other instance', async () => {
    const { url } = await start();
    const answer = await send(`${url}/nothing-here`, 'GET', BROWSER);
    expect(answer.status).toBe(404);
    expect(answer.headers['content-type']).toBe('application/json; charset=utf-8');
  });

  it.each([
    [BROWSER, true],
    ['TEXT/HTML', true],
    ['application/json;q=0.5, text/html', true],
    ['text/html;q=0, */*', false],
    ['application/json, text/html;q=0.9', false],
    ['text/htmlx', false],
    ['*/*', false],
    ['', false],
    [null, false],
  ])('reads Accept %j as a page wanted: %s', (accept, wanted) => {
    expect(asksForAPage(accept)).toBe(wanted);
  });
});

describe('every page of the site (#5114)', () => {
  const PATHS = ['/', '/nothing-here', '/privacy', '/delete-account', '/legal', '/terms'];

  it('is sent with the strictest headers, sets no cookie, and admits its one sheet by hash', async () => {
    const { url } = await hosted();
    for (const path of PATHS) {
      const { headers, body } = await send(`${url}${path}`, 'GET', BROWSER);
      const sheet = path === '/nothing-here' ? SITE_STYLE_WITHOUT_TYPE : SITE_STYLE;
      const hash = createHash('sha256').update(sheet).digest('base64');
      expect(headers, path).toMatchObject({
        'content-security-policy': `default-src 'none'; style-src 'sha256-${hash}'; font-src data:; img-src data:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`,
        'referrer-policy': 'no-referrer',
        'x-frame-options': 'DENY',
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
        'cross-origin-opener-policy': 'same-origin',
        'cross-origin-resource-policy': 'same-origin',
      });
      expect(headers['set-cookie'], path).toBeUndefined();
      expect(/<style>([^<]*)<\/style>/.exec(body)?.[1], path).toBe(sheet);
    }
  });

  it('is no heavier than it was made: the welcome page, and the missing page with no type in it', async () => {
    const { url } = await hosted();
    const welcome = (await send(`${url}/`, 'GET', BROWSER)).body;
    const missing = (await send(`${url}/nothing-here`, 'GET', BROWSER)).body;
    expect(welcome).toContain('@font-face');
    expect(missing).not.toMatch(/@font-face|url\(/);
    // The system's face is wider, so the name must wrap where text is doubled.
    expect(missing).toContain('.home .wordmark { white-space: normal; }');
    expect(Buffer.byteLength(welcome)).toBeLessThan(130_000);
    expect(Buffer.byteLength(missing)).toBeLessThan(28_000);
  });

  it('loads nothing from any origin, runs no script and has no form', async () => {
    const { url } = await hosted();
    for (const path of PATHS) {
      const { body } = await send(`${url}${path}`, 'GET', BROWSER);
      const all = elements(parse(body));
      const names = new Set(all.map((each) => each.tagName));
      for (const name of ['script', 'iframe', 'form', 'input', 'button', 'object', 'video']) {
        expect(names, path).not.toContain(name);
      }
      for (const each of all) {
        for (const { name, value } of each.attrs) {
          expect(name, path).not.toMatch(/^on|^style$|^srcset$|^ping$/);
          const loads = name === 'src' || (name === 'href' && each.tagName === 'link');
          if (loads) expect(value.slice(0, 11), path).toBe('data:image/');
        }
      }
      for (const [, address = ''] of body.matchAll(/url\(([^)]*)\)/g)) {
        expect(address.slice(0, 16), path).toBe('data:font/woff2;');
      }
      expect(body, path).not.toContain('@import');
    }
  });

  it('has the same header and footer, and links to no page this instance does not serve', async () => {
    const { url } = await hosted();
    const frameOf = (body: string): readonly (string | undefined)[] => [
      /<header[^]*<\/header>/.exec(body)?.[0],
      /<footer[^]*<\/footer>/.exec(body)?.[0],
    ];
    const frame = frameOf((await send(`${url}/`)).body);
    expect(frame).not.toContain(undefined);
    const linked = new Set<string>();
    for (const path of PATHS) {
      const { body } = await send(`${url}${path}`, 'GET', BROWSER);
      expect(frameOf(body), path).toEqual(frame);
      for (const [, href = ''] of body.matchAll(/ href="(\/[^"#]*)/g)) linked.add(href);
    }
    expect([...linked]).toEqual(expect.arrayContaining(['/', '/privacy', '/delete-account']));
    for (const href of linked) {
      // `/report` needs the store this instance has none of, and says so.
      const expected = href === '/report' ? 503 : 200;
      expect((await send(`${url}${href}`, 'GET', BROWSER)).status, href).toBe(expected);
    }
  });

  it('links to the terms and the Consumer Health Data page only once they are published', () => {
    const paths = (settings: Parameters<typeof siteLinks>[0]): string[] =>
      siteLinks(settings).map(({ href }) => href);
    expect(paths(SETTINGS)).not.toContain('/terms');
    expect(paths(SETTINGS)).not.toContain('/consumer-health-data');
    const all = paths({ ...SETTINGS, consumerHealthDataPage: true, terms: {} });
    expect(all).toEqual(expect.arrayContaining(['/terms', '/consumer-health-data']));
    // The operator's own policy stands in for the project's, as on /legal.
    const policy = 'https://policy.example.org/';
    const own = paths({ ...SETTINGS, legal: { privacyPolicyUrl: policy } });
    expect(own).toContain(policy);
    expect(own).not.toContain('/privacy');
  });

  it('is not what a self-hosted instance draws: its /legal and /terms have no site around them', async () => {
    const { url } = await start();
    for (const path of ['/legal', '/terms']) {
      const { body, headers } = await send(`${url}${path}`, 'GET', BROWSER);
      expect(body, path).not.toMatch(/<footer|href="\/"|@font-face/);
      expect(headers['content-security-policy']).toContain("form-action 'self'");
    }
  });
});

describe('what the welcome page says (#5114)', () => {
  const page = welcomePage(SETTINGS);

  const TERMS_OF_JOINING = 'Joining is by invitation, and there is nothing to pay during the test.';

  it('says joining is by invitation, with nothing to pay during the test, and that a rider signs up in the app', () => {
    expect(words(page)).toContain(TERMS_OF_JOINING);
    expect(words(page)).toContain('sign up in the app');
  });

  it('says that only the Android app can connect, and that iPhone, iPad and a browser cannot', () => {
    expect(words(page)).toContain('only the Android app can connect to this server');
    expect(words(page)).toContain(
      'iPhone and iPad The app works on iPhone and iPad without this server, and cannot connect to it yet. The same is true of the app in a browser.',
    );
  });

  it('has no price, plan, payment or sign-in, and names neither admin address', () => {
    for (const html of [page, notFoundPage(SETTINGS)]) {
      // The one sentence about paying is the one held above, whole.
      expect(words(html).replace(TERMS_OF_JOINING, '')).not.toMatch(
        /[$€£]|\bpric|\bplans?\b|\bpay|\bsubscri|\bcheckout|\bsign in\b|\blog ?in\b|\bpassword/i,
      );
      expect(html).not.toMatch(/\/admin|\/setup|\boperator\b/i);
    }
  });

  it('says that the app is free, and never that the server, group rides or races are or will stay so', () => {
    const app = [
      'On Your Left is a free, open-source cycling app.',
      'On Your Left is free, open-source software.',
    ];
    for (const sentence of app) expect(words(page)).toContain(sentence);
    for (const html of [page, notFoundPage(SETTINGS)]) {
      const rest = app.reduce((text, sentence) => text.replace(sentence, ''), words(html));
      expect(rest).not.toMatch(
        /\bfree\b|\balways\b|\bforever\b|\bcosts?\b|\bcharg|\bno fees?\b|\bwithout (?:a )?(?:fee|payment)/i,
      );
    }
  });

  it('gives only addresses this repository already gives', () => {
    const given = ['README.md', 'apps/mobile/APP_STORE.md']
      .map((file) => readFileSync(new URL(file, ROOT), 'utf8'))
      .join('\n');
    const known = [...Object.values(APP_LINKS), SUPPORT_URL];
    for (const address of known) expect(given, address).toContain(address);
    for (const [, href = ''] of page.matchAll(/ href="(https?:[^"]*)"/g)) {
      expect([...known, SETTINGS.sourceUrl]).toContain(href);
    }
    for (const address of Object.values(APP_LINKS)) expect(page).toContain(`href="${address}"`);
  });
});

describe('what the pages carry (#5114)', () => {
  it('is the app’s own files, and a logo made from the app’s: run site:generate after one changes', () => {
    const source = readFileSync(new URL(SITE_ASSET_SOURCES.logo, ROOT));
    const logoMade = logoRecord(createHash('sha256').update(source).digest('hex'));
    expect(readFileSync(new URL('./built.json', import.meta.url), 'utf8')).toBe(
      siteAssetsText(
        buildSiteAssets((path) => readFileSync(new URL(path, ROOT), 'base64'), {
          logo: SITE_ASSETS.logo,
          logoMade,
        }),
      ),
    );
  });

  it('draws the logo with every pixel of the app’s, cut out, at the shape the page gives it', () => {
    const logo = Buffer.from(SITE_ASSETS.logo, 'base64');
    // An extended WebP: `VP8X`, its flags (0x10 is alpha), then its size less one.
    expect(logo.toString('latin1', 0, 4) + logo.toString('latin1', 8, 16)).toBe('RIFFWEBPVP8X');
    expect((logo[20] ?? 0) & 0x10).toBe(0x10);
    const size = [logo.readUIntLE(24, 3) + 1, logo.readUIntLE(27, 3) + 1];
    expect(size).toEqual([512, 408]);
    expect(welcomePage(SETTINGS)).toContain('width="512" height="408"');
  });

  it('is named in ASSETS.toml, and the font in the notices this instance serves', async () => {
    const ledger = readFileSync(new URL('ASSETS.toml', ROOT), 'utf8');
    for (const source of Object.values(SITE_ASSET_SOURCES)) {
      expect(ledger).toContain(`path = "${source}"`);
    }
    const notices = readFileSync(new URL('../../third-party.txt', import.meta.url), 'utf8');
    expect(notices).toContain('Barlow 1.408 — OFL-1.1: apps/instance/src/site/built.json');
    expect(notices).toContain('Copyright 2017 The Barlow Project Authors');
    const { url } = await hosted();
    expect((await send(`${url}/`)).body).toContain('href="/licences/third-party.txt"');
  });
});
