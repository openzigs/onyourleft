// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The gate under the privacy policy's first sentence**
 * ([#95](https://github.com/openzigs/onyourleft/issues/95)).
 *
 * [`docs/privacy-policy.md`](../../../../docs/privacy-policy.md) opens with
 * *"we collect nothing"*, and the Data Safety form filed on Google Play answers
 * "not collected" to every row. Both rest on one fact about the source: this
 * client contains no code that can send anything anywhere. A policy is a
 * promise; this is what makes it a property.
 *
 * ⚠️ **That opening sentence is history, and a reviewer who remembers it is
 * reading the old policy**: #387 made the Photos row collected, and #558 made
 * approximate location collected, because the map tile host's analytics keep
 * each request's IP address where this project's account can see it for up to
 * 7 days. §"the default basemap is disclosed" and
 * §"nothing claims the tile host keeps nothing" at the foot of this file are
 * what hold the policy and the form to that.
 *
 * Two suites, doing different jobs:
 *
 * - The **scan** cases fix what {@link networkCallsIn} counts, using fixtures.
 *   Without them the whole-tree case below could pass because the detector had
 *   stopped detecting — the "rule that cannot fire" shape, which this
 *   repository has shipped several times.
 * - The **whole-tree** case is the gate.
 *
 * ⚠️ **What it does NOT claim.** It scans the source this project writes, not
 * its dependencies: MapLibre requests map tiles when a map is on screen, which
 * is the one outbound request the app makes without being asked to and which
 * the policy discloses rather than omits. ⚠️ **Since #534 that request goes
 * somewhere by default** — `map/basemap.ts` §`PUBLISHED_BASEMAP_URL` — so the
 * disclosure is no longer only prose: §"the default basemap is disclosed" at
 * the foot of this file fails when that host moves and the policy and the Data
 * Safety declaration do not move with it. And a determined `globalThis['fet' + 'ch']`
 * would go unseen — this catches the change somebody makes without thinking
 * about the policy, which is the one that actually happens.
 *
 * ⚠️ **If this test ever goes red, the privacy policy is what needs changing**,
 * not the test. Phase 4's instance ([#7](https://github.com/openzigs/onyourleft/issues/7))
 * is exactly that moment.
 *
 * ## Since #387 it permits ONE call, in ONE module, and is red for any other
 *
 * [#387](https://github.com/openzigs/onyourleft/issues/387) was the first time
 * the answer to a red run was to change the policy **and** re-state the test,
 * and ADR 0029's 2026-09-23 amendment says how narrowly:
 *
 * > **No network except a local endpoint the rider configured and switched on.**
 *
 * and, of this file: *"a `fetch` outside the one module that owns the
 * configured endpoint must still fail the build, and the module that owns it
 * must still be a module somebody chose. […] A gate rewritten as 'no network
 * except where we do' is the vacuous pass this repository keeps finding."*
 *
 * So the rule is not "no network" any more and it is not "no network except
 * where we do" either. It is {@link PERMITTED_NETWORK_CALLS}: **one module,
 * one primitive, an exact count** — and every other primitive, in that module
 * or anywhere else, is a finding. {@link networkFindingsOutside} is the rule as
 * a pure function, and the "narrowed gate" cases run it over fixture trees so
 * that it is shown to go red for a `fetch` added elsewhere, for a second
 * `fetch` in the permitted module, for a different primitive there, and for
 * the permitted call vanishing — which would leave this gate describing a
 * module that no longer does what the policy says it does.
 *
 * `docs/privacy-policy.md` and `apps/mobile/src/android/data-safety.ts` changed
 * in the same pull request. The rider's computer is the RIDER's — not #7's
 * instance, which is ours and does not exist — and the policy says so by name.
 *
 * ## Since #529 it sees WebRTC, and permits one peer connection
 *
 * [ADR 0033](../../../../docs/adr/0033-side-camera-link.md) D-9 recorded that
 * this scan did not match `RTCPeerConnection`, so a peer connection anywhere
 * in the client — pointed at a public STUN server — passed the gate under the
 * policy's first sentence. #529 did D-9's three steps in order: the scan
 * learned the primitive (and its prefixed spelling, and the `globalThis.`
 * spelling every other row deliberately skips), {@link PERMITTED_NETWORK_CALLS}
 * gained exactly one entry with the same three fixtures as #387's, and the
 * configuration the scan cannot see is asserted in
 * `camera/side-link-transport.test.ts`.
 *
 * ## What a text scan cannot see (#922)
 *
 * It reads spellings, line by line, and a spelling is not a value. These
 * ways of reaching a primitive pass it, and are written down here rather
 * than chased with patterns that would each find the next one:
 *
 * - **An alias.** `const g = globalThis; g.fetch(u)`, or `const { WebSocket:
 *   W } = window; new W(u)` — the name reaches the primitive through a
 *   binding the scan does not follow. (The destructuring form names
 *   `WebSocket` and is found; renaming the binding afterwards is not.)
 * - **A computed name.** `Reflect.get(globalThis, name)`, or
 *   `globalThis['fe' + 'tch']`, with the name built at run time: there is no
 *   spelling of the primitive in the source at all.
 * - **A primitive handed in.** A module given `fetch` as a parameter calls
 *   whatever it was given; the gate holds the module that HANDS it over, and
 *   that is where the one permitted `fetch` lives.
 *
 * - **Other spellings of a literal key** (#928's second review): a
 *   parenthesised object, `(globalThis)['fetch'](u)`; a method of the
 *   primitive, `window['fetch'].call(window, u)`; a key taken into a binding,
 *   `const f = globalThis['fetch']`; a comment between the key and the
 *   call's parenthesis; and anything split across lines, which a
 *   line-by-line scan cannot see. And one false positive, from the name's
 *   leading boundary: `obj.self['WebSocket']` and `foo.window['fetch'](u)`
 *   match, though neither is the global object.
 *
 * What IS matched: the bare name; the name through `globalThis`, `window` or
 * `self` with `.` or `?.` (#782's review, #922); the same through a cast,
 * `(globalThis as any).WebSocket` (#922); a call through `?.(` (#922); and a
 * literal key, `globalThis['fetch'](u)` or `window?.["WebSocket"]` (#928's
 * review).
 * A review of any module that reaches the global object by another road is
 * the gate for the rest.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import { couldImport } from '../camera/import-walk-testing';
import { basemapOrigin, readBasemapConfig } from '../map/basemap';
import { readTerrainConfig } from '../terrain/config';
import { readRoutingGraphConfig } from '../routing/browser-graph';
import { ROUTING_SQUARES_KEPT } from '../views/settings/MapsGroup';
import { stripComments } from '../units/no-inline-units';
import { ERASE_ACCOUNT_TEXT } from '../views/erase-account-text';
import { CHANGE_NAME_TEXT } from '../views/instance-name-text';

const SOURCE_ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * The global object, reached as a name — `globalThis`, `window`, `self` — or
 * as that name cast, `(globalThis as any)`, and then a member access, `.` or
 * `?.`. #922 added the optional chain and the cast: `globalThis?.WebSocket`,
 * `window?.fetch(` and `(globalThis as any).WebSocket` all passed the gate.
 */
const GLOBAL_OBJECT = String.raw`(?:(?<![\w$])(?:globalThis|window|self)|\(\s*(?:globalThis|window|self)\s+as\s+[^()]*\))`;
const VIA_GLOBAL = String.raw`${GLOBAL_OBJECT}\s*\??\.\s*`;

/**
 * The global object's member by a LITERAL key: `globalThis['fetch']`,
 * `window?.["WebSocket"]`, `` self[`EventSource`] `` (#928's review). A
 * literal is a spelling; a key built at run time is not, and is a limit.
 */
function viaGlobalKey(name: string): string {
  return String.raw`${GLOBAL_OBJECT}\s*(?:\?\.\s*)?\[\s*(?:'${name}'|"${name}"|\`${name}\`)\s*\]`;
}

/** A call's opening parenthesis, directly or through an optional call, `?.(`. */
const CALLED = String.raw`\s*(?:\?\.\s*)?\(`;

/**
 * A primitive's row: its bare name, or the name reached through the global
 * object, by a member access or a literal key. `keyTail` follows the key's
 * `]`, where a word boundary could never match.
 */
function primitive(name: string, tail: string, keyTail = ''): RegExp {
  return new RegExp(
    String.raw`(?<![\w.$])${name}${tail}|${VIA_GLOBAL}${name}${tail}|${viaGlobalKey(name)}${keyTail}`,
    'g',
  );
}

/**
 * The primitives that can move bytes off the device.
 *
 * ⚠️ Matched with a preceding boundary, so `prefetch(`, `refetch(` and a method
 * named `fetchRides(` are not hits — a scan that fired on those would be
 * silenced within a week, which is the failure mode a noisy rule has.
 */
const NETWORK_PRIMITIVES: readonly { readonly name: string; readonly pattern: RegExp }[] = [
  // ⚠️ Each of these four is TWO spellings in one row, since #782's review
  // (B2): the bare name, with `.` in the lookbehind so `store.fetchRides(` and
  // `scope.fetch = …` stay quiet, OR the name reached through the global
  // object — `globalThis.`, `window.` or `self.`, and since #922 through `?.`
  // and a cast ({@link VIA_GLOBAL}) — which that lookbehind used to skip, so
  // `new globalThis.WebSocket(u)` anywhere in the client passed the gate. One
  // row per primitive rather than a second row, so a line naming both
  // spellings is one finding and the module-and-primitive count below is not
  // doubled. #529 closed the same hole for `RTCPeerConnection`.
  { name: 'fetch', pattern: primitive('fetch', CALLED, CALLED) },
  { name: 'XMLHttpRequest', pattern: primitive('XMLHttpRequest', String.raw`\b`) },
  { name: 'WebSocket', pattern: primitive('WebSocket', String.raw`\b`) },
  { name: 'EventSource', pattern: primitive('EventSource', String.raw`\b`) },
  { name: 'sendBeacon', pattern: /\.sendBeacon\s*\(/g },
  { name: 'navigator.sendBeacon', pattern: /(?<![\w.$])navigator\s*\.\s*sendBeacon\b/g },
  // #529, ADR 0033 D-9 step 1. ⚠️ **No `.` in the lookbehind, unlike every
  // row above**: `globalThis.RTCPeerConnection` is how a constructor this
  // client does not import is reached, and a scan that skipped it would be
  // blind to the one spelling the side-camera link actually uses. The prefixed
  // one is its own row because `webkitRTCPeerConnection` ends in the other
  // name after a word character, which the first pattern refuses to match.
  { name: 'RTCPeerConnection', pattern: /(?<![\w$])RTCPeerConnection\b/g },
  { name: 'webkitRTCPeerConnection', pattern: /(?<![\w$])webkitRTCPeerConnection\b/g },
  // #553. Capacitor's native HTTP, which sends from OUTSIDE the WebView and so
  // outside every rule the WebView applies — mixed content included. No `.` in
  // the lookbehind, for the WebRTC rows' reason: `Capacitor.Plugins.CapacitorHttp`
  // is a spelling, and so is the plugin's name as a string.
  { name: 'CapacitorHttp', pattern: /(?<![\w$])CapacitorHttp\b/g },
];

/** One place the client could transmit something. */
export interface NetworkFinding {
  readonly line: number;
  readonly primitive: string;
  readonly text: string;
}

/** Every network primitive in a source file, comments and imports aside. */
export function networkCallsIn(source: string): readonly NetworkFinding[] {
  const found: NetworkFinding[] = [];
  const lines = stripComments(source).split('\n');
  for (const [index, line] of lines.entries()) {
    for (const { name, pattern } of NETWORK_PRIMITIVES) {
      pattern.lastIndex = 0;
      if (pattern.test(line)) {
        found.push({ line: index + 1, primitive: name, text: line.trim() });
      }
    }
  }
  return found;
}

describe('the scan itself', () => {
  it('finds a bare fetch', () => {
    expect(networkCallsIn('const r = await fetch(url);')[0]?.primitive).toBe('fetch');
  });

  it('finds the older and the streaming ones', () => {
    expect(networkCallsIn('new XMLHttpRequest()')).toHaveLength(1);
    expect(networkCallsIn('const s = new WebSocket(url);')).toHaveLength(1);
    expect(networkCallsIn('new EventSource(url)')).toHaveLength(1);
    expect(networkCallsIn('navigator.sendBeacon(url, body);').length).toBeGreaterThan(0);
  });

  it('finds a primitive through an optional chain or a cast of the global object — #922', () => {
    // Each of these passed the gate before #922.
    for (const [line, primitive] of [
      ['const Socket = globalThis?.WebSocket;', 'WebSocket'],
      ['await window?.fetch(url);', 'fetch'],
      ['new (globalThis as any).WebSocket(url)', 'WebSocket'],
      ['(window as unknown as { fetch: F }).fetch(url)', 'fetch'],
      ['const r = await self?.fetch?.(url);', 'fetch'],
      ['const r = await fetch?.(url);', 'fetch'],
      ['new (globalThis as Window).EventSource(url)', 'EventSource'],
      ['new window?.XMLHttpRequest()', 'XMLHttpRequest'],
      // A literal key (#928's review).
      ["await globalThis['fetch'](url);", 'fetch'],
      ['new window["WebSocket"](url)', 'WebSocket'],
      ['const S = self?.[`EventSource`];', 'EventSource'],
      ["new (globalThis as any)[ 'XMLHttpRequest' ]()", 'XMLHttpRequest'],
    ] as const) {
      expect(
        networkCallsIn(line).map((found) => found.primitive),
        line,
      ).toEqual([primitive]);
    }
    // Still quiet: a member of something that is not the global object, and a cast of one.
    for (const line of [
      'store?.fetchRides(x)',
      'client?.fetch(url)',
      '(scope as Worker).fetchAll()',
      'const prefetch = (x) => x;',
      "cache['fetch'](url)",
      "globalThis['fetchRides'](x)",
    ]) {
      expect(networkCallsIn(line), line).toEqual([]);
    }
  });

  it('finds a WebRTC peer connection, however it is reached — #529, ADR 0033 D-9', () => {
    // The finding D-9 reported: before #529 every one of these passed the gate.
    expect(networkCallsIn('const peer = new RTCPeerConnection({ iceServers: [] });')).toEqual([
      expect.objectContaining({ primitive: 'RTCPeerConnection' }),
    ]);
    expect(networkCallsIn('const Peer = globalThis.RTCPeerConnection;')[0]?.primitive).toBe(
      'RTCPeerConnection',
    );
    expect(networkCallsIn('const Peer = window.RTCPeerConnection;')[0]?.primitive).toBe(
      'RTCPeerConnection',
    );
    expect(networkCallsIn('new webkitRTCPeerConnection(config)')).toEqual([
      expect.objectContaining({ primitive: 'webkitRTCPeerConnection' }),
    ]);
  });

  it('finds Capacitor’s native HTTP, however it is reached — #553', () => {
    expect(networkCallsIn("import { CapacitorHttp } from '@capacitor/core';")).toHaveLength(1);
    expect(networkCallsIn('await Capacitor.Plugins.CapacitorHttp.request(o);')).toHaveLength(1);
    expect(networkCallsIn("registerPlugin('CapacitorHttp')")).toHaveLength(1);
    expect(networkCallsIn('const MyCapacitorHttpish = 1;')).toEqual([]);
  });

  it('finds the four reached through the global object, one finding a line — #782 review (B2)', () => {
    // Before #782's review every one of these passed the gate: the lookbehind
    // that keeps `store.fetchRides(` quiet skipped `globalThis.` too.
    for (const [source, primitive] of [
      ['const s = new globalThis.WebSocket(u);', 'WebSocket'],
      ['const s = new window.WebSocket(u);', 'WebSocket'],
      ['const s = new self . WebSocket(u);', 'WebSocket'],
      ['void globalThis.fetch(url);', 'fetch'],
      ['void window.fetch(url, init);', 'fetch'],
      ['void self.fetch(url);', 'fetch'],
      ['const e = new globalThis.EventSource(url);', 'EventSource'],
      ['const e = new window.EventSource(url);', 'EventSource'],
      ['const x = new globalThis.XMLHttpRequest();', 'XMLHttpRequest'],
      ['const x = new window.XMLHttpRequest();', 'XMLHttpRequest'],
    ] as const) {
      expect(networkCallsIn(source), source).toEqual([expect.objectContaining({ primitive })]);
    }
    // Both spellings on one line are one finding, not two.
    expect(networkCallsIn('const S = globalThis.WebSocket ?? WebSocket;')).toHaveLength(1);
    // And a member of something else is still not one.
    expect(networkCallsIn('const rides = await myself.fetchRides();')).toEqual([]);
    expect(networkCallsIn('scope.fetch = narrowed;')).toEqual([]);
    expect(networkCallsIn('const w = mywindow.WebSocket;')).toEqual([]);
  });

  it('does not fire on a name that merely contains one', () => {
    expect(networkCallsIn('const sideRTCPeerConnectionish = 1;')).toEqual([]);
    expect(networkCallsIn('interface MyRTCPeerConnectionLike {}')).toEqual([]);
  });

  it('is not fooled by a comment that talks about one', () => {
    // This file, and `data-safety.ts`, both name these primitives in prose.
    expect(networkCallsIn('// we never call fetch( here\nconst x = 1;')).toEqual([]);
    expect(networkCallsIn('/* fetch( and WebSocket are forbidden */\nconst x = 1;')).toEqual([]);
  });

  it('does not fire on a name that merely ends in one', () => {
    expect(networkCallsIn('const rides = await store.fetchRides();')).toEqual([]);
    expect(networkCallsIn('prefetch(thing);')).toEqual([]);
  });
});

/** Every non-test source file in the client. */
function scannable(): readonly string[] {
  const found: string[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(path);
        continue;
      }
      if (!/\.tsx?$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) {
        continue;
      }
      // A `.d.ts` declares somebody else's API rather than calling it.
      if (entry.name.endsWith('.d.ts')) {
        continue;
      }
      found.push(path);
    }
  };
  walk(SOURCE_ROOT);
  return found;
}

/**
 * The ONE place this client may call a network primitive, and how many times.
 *
 * ⚠️ **A path and a count, not a directory and not a pattern.** A directory
 * would let a second file beside the transport send; a pattern would let a
 * rename widen it. Moving the transport is an edit here in the same commit,
 * which is the point: the module that sends is a module somebody chose.
 */
export const PERMITTED_NETWORK_CALLS: readonly {
  readonly module: string;
  readonly primitive: string;
  readonly count: number;
}[] = [
  // The picture to the rider's own computer (#387). From #802 to #1103 the
  // ride analysis's text steps were handed this same call; #1103 removed them
  // (ADR 0046 D-1), and this entry is for pictures only.
  { module: join('camera', 'analysis-transport.ts'), primitive: 'fetch', count: 1 },
  // #529, ADR 0033 D-9 step 2: the side-camera link, and exactly one naming of
  // the constructor. What it is pointed at — no ICE server of any kind — is
  // not something this scan can see; `camera/side-link-transport.test.ts` is
  // where that is asserted (D-9 step 3).
  { module: join('camera', 'side-link-transport.ts'), primitive: 'RTCPeerConnection', count: 1 },
  // #530. ⚠️ **Not a call — a fence, pinned here so it cannot vanish.** The
  // pose worker's `XMLHttpRequest` is NARROWED to this app's own origin by
  // `camera/pose-fence.ts`, which has to name it to reach its prototype; the
  // worker's `fetch` is narrowed the same way, through a member spelling this
  // scan does not match. §"the pose worker's network fence" below says why a
  // dependency needs fencing at all. An exact count, so deleting the fence
  // is a red run here as well as in `browser/pose.browser.spec.ts`.
  { module: join('camera', 'pose-fence.ts'), primitive: 'XMLHttpRequest', count: 1 },
  // ⚠️ No entry for `camera/hosted-transport.ts` since #1103: the hosted model
  // on a key kept on the device (#518) is gone, with its `fetch` (ADR 0046
  // D-1). A hosted model is reached by the rider's INSTANCE now, through the
  // one instance module below. §"the device's own write-up paths stay gone"
  // goes red for a `fetch` put back there or anywhere in `ride-analysis/`.
  // #777, ADR 0036 D-3 (a): the ONE module permitted for instance traffic —
  // signing in, reading the session, the instance's name and source, the
  // device list, and signing out. A room's socket (#782) is opened through
  // this module, and that is a change to this entry, never a second module.
  // What leaves is argued in the module's header and walked for a coordinate
  // by `privacy/boundaries.test.ts`; `docs/privacy-policy.md` names it.
  { module: join('instance', 'instance-transport.ts'), primitive: 'fetch', count: 1 },
  // #782: a room's socket, opened THROUGH that same module (its
  // §`instanceRoomSocket`) — a second primitive in the one instance module,
  // never a second module. ADR 0036 D-3 (a) admits one module for instance
  // traffic, and this list now pins exactly one `fetch` AND exactly one
  // `WebSocket` to it: a WebSocket anywhere else in the client, a second one
  // here, or this one gone, is a red run (the fixtures below, "#782").
  { module: join('instance', 'instance-transport.ts'), primitive: 'WebSocket', count: 1 },
  // #1539, ADR 0054 D-2.5: a route's corridor, read once from the configured
  // basemap archive — byte ranges of the one file the ride map already reads,
  // on the same host. Its OWN `fetch`, never `pmtiles`' `FetchSource`, because
  // a request made inside a dependency is one this scan cannot see. Not
  // instance traffic: ADR 0036 D-3 (a)'s one instance module is untouched.
  // `privacy/boundaries.test.ts` declares it departing, and
  // `docs/privacy-policy.md` and `apps/mobile/src/android/data-safety.ts` say
  // what it sends.
  { module: join('world-data', 'corridor-source.ts'), primitive: 'fetch', count: 1 },
  // #2013, ADR 0087 D-2.3: a drawn route's heights, read from the configured
  // terrain archive — byte ranges of one file on the basemap's own host, at
  // zoom 12. Its OWN `fetch`, never `pmtiles`' `FetchSource`, for the corridor
  // read's reason: a request made inside a dependency is one this scan cannot
  // see. Not instance traffic: a rider with no instance reads heights, and
  // ADR 0036 D-3 (a)'s one instance module is untouched.
  // `privacy/boundaries.test.ts` declares it departing, and
  // `docs/privacy-policy.md` and `apps/mobile/src/android/data-safety.ts` say
  // what it sends. §"the terrain archive is disclosed" at the foot of this
  // file holds its default to the host those two name.
  { module: join('terrain', 'terrain-source.ts'), primitive: 'fetch', count: 1 },
];

/** One source file, by its path relative to `apps/web/src`. */
export interface ScannedFile {
  readonly path: string;
  readonly source: string;
}

/**
 * Every network call the policy does not permit, as readable lines — empty
 * when the tree is exactly what {@link PERMITTED_NETWORK_CALLS} says.
 *
 * Three kinds of finding, and each is a different way for the policy to be
 * false:
 *
 * 1. **a primitive anywhere else** — a second way off the device;
 * 2. **a different primitive, or more of the permitted one, in the permitted
 *    module** — a second way off the device that happens to share a file;
 * 3. **fewer of the permitted one than stated** — the policy describes a
 *    request the code no longer makes, and this gate describes a module that
 *    is not there. ⚠️ Not a leak, and still red: a count that could fall to
 *    nought silently is how this list would outlive the thing it pins.
 */
export function networkFindingsOutside(
  files: readonly ScannedFile[],
  permitted: typeof PERMITTED_NETWORK_CALLS,
): readonly string[] {
  const findings: string[] = [];
  const counted = new Map<string, number>();
  for (const file of files) {
    for (const finding of networkCallsIn(file.source)) {
      const rule = permitted.find(
        (each) => each.module === file.path && each.primitive === finding.primitive,
      );
      if (rule === undefined) {
        findings.push(
          `${file.path}:${String(finding.line)} ${finding.primitive} — ${finding.text}`,
        );
        continue;
      }
      // ⚠️ Keyed by the module AND the primitive since #782, when one module
      // was first permitted two: keyed by the module alone, its one `fetch`
      // and its one `WebSocket` summed to two and each rule read "2 where the
      // policy describes 1".
      const key = `${file.path}\u0000${finding.primitive}`;
      counted.set(key, (counted.get(key) ?? 0) + 1);
    }
  }
  for (const rule of permitted) {
    const seen = counted.get(`${rule.module}\u0000${rule.primitive}`) ?? 0;
    if (seen !== rule.count) {
      findings.push(
        `${rule.module} — ${String(seen)} ${rule.primitive} call(s) where the policy describes ${String(rule.count)}`,
      );
    }
  }
  return findings;
}

describe('the narrowed gate itself — #387', () => {
  const TRANSPORT = join('camera', 'analysis-transport.ts');
  const transport: ScannedFile = {
    path: TRANSPORT,
    source: 'const send = options.send ?? (async (url, init) => fetch(url, init));',
  };
  const LINK = join('camera', 'side-link-transport.ts');
  const link: ScannedFile = {
    path: LINK,
    source: 'const Peer = globalThis.RTCPeerConnection;',
  };
  const FENCE = join('camera', 'pose-fence.ts');
  const fence: ScannedFile = {
    path: FENCE,
    source: 'const scope = globalThis as unknown as { readonly XMLHttpRequest?: unknown };',
  };
  const INSTANCE = join('instance', 'instance-transport.ts');
  const instance: ScannedFile = {
    path: INSTANCE,
    source:
      'const sender: InstanceSend = send ?? (async (url, init) => fetch(url, init));\n' +
      'const platformSocket = (url, events) => { const socket = new WebSocket(url); return socket; };',
  };
  // #1539, ADR 0054 D-2.5: the corridor read's range requests, made by the
  // module's own `fetch` so this scan sees them.
  const CORRIDOR = join('world-data', 'corridor-source.ts');
  const corridor: ScannedFile = {
    path: CORRIDOR,
    source: 'response = await fetch(url, { headers, credentials: "omit" });',
  };
  // #2013, ADR 0087 D-2.3: the heights read's range requests, made the same way.
  const TERRAIN = join('terrain', 'terrain-source.ts');
  const terrain: ScannedFile = {
    path: TERRAIN,
    source: 'response = await fetch(url, { headers, credentials: "omit" });',
  };
  const quiet: ScannedFile = { path: join('views', 'CameraView.tsx'), source: 'const x = 1;' };

  it('is clean over a tree that is exactly what the policy describes', () => {
    expect(
      networkFindingsOutside(
        [terrain, corridor, instance, transport, link, quiet, fence],
        PERMITTED_NETWORK_CALLS,
      ),
    ).toEqual([]);
  });

  it('goes red for a fetch added anywhere else under apps/web/src', () => {
    // The fixture #387 asks for by name: the narrowed gate must still fire on
    // the change somebody makes without thinking about the policy.
    const elsewhere: ScannedFile = {
      path: join('views', 'CameraView.tsx'),
      source: "const r = await fetch('https://example.invalid/upload', { method: 'POST' });",
    };
    const findings = networkFindingsOutside(
      [terrain, corridor, instance, transport, link, elsewhere, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(join('views', 'CameraView.tsx'));
  });

  it('goes red for a fetch in a file BESIDE the transport', () => {
    // A directory rule would have passed this; a path rule does not.
    const sibling: ScannedFile = {
      path: join('camera', 'analysis-helpers.ts'),
      source: 'void fetch(url);',
    };
    expect(
      networkFindingsOutside(
        [terrain, corridor, instance, transport, link, sibling, fence],
        PERMITTED_NETWORK_CALLS,
      ),
    ).toHaveLength(1);
  });

  it('goes red for a second fetch inside the permitted module', () => {
    const twice: ScannedFile = {
      path: TRANSPORT,
      source: `${transport.source}\nvoid fetch('https://example.invalid/telemetry');`,
    };
    expect(
      networkFindingsOutside(
        [terrain, corridor, instance, twice, link, fence],
        PERMITTED_NETWORK_CALLS,
      ),
    ).toHaveLength(1);
  });

  it('goes red for a different primitive inside the permitted module', () => {
    const socket: ScannedFile = {
      path: TRANSPORT,
      source: `${transport.source}\nconst s = new WebSocket(url);`,
    };
    const findings = networkFindingsOutside(
      [terrain, corridor, instance, socket, link, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain('WebSocket');
  });

  it('goes red when the permitted call is gone, so the list cannot outlive it', () => {
    const emptied: ScannedFile = { path: TRANSPORT, source: 'const send = options.send;' };
    const findings = networkFindingsOutside(
      [terrain, corridor, instance, emptied, link, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain('0 fetch');
  });

  // ADR 0033 D-9 step 2: the three fixtures above, each with a WebRTC
  // counterpart.
  it('goes red for a second peer connection inside the side-link module', () => {
    const twice: ScannedFile = {
      path: LINK,
      source: `${link.source}\nconst another = new RTCPeerConnection(config);`,
    };
    const findings = networkFindingsOutside(
      [terrain, corridor, instance, transport, twice, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain('2 RTCPeerConnection');
  });

  it('goes red for a different primitive inside the side-link module', () => {
    const fetched: ScannedFile = {
      path: LINK,
      source: `${link.source}\nvoid fetch('https://stun.example.invalid');`,
    };
    const findings = networkFindingsOutside(
      [terrain, corridor, instance, transport, fetched, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain('fetch');
  });

  it('goes red for a peer connection anywhere else, the prefixed one included', () => {
    const elsewhere: ScannedFile = {
      path: join('camera', 'side-link.ts'),
      source: 'const peer = new webkitRTCPeerConnection({});',
    };
    const findings = networkFindingsOutside(
      [terrain, corridor, instance, transport, link, elsewhere, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain('webkitRTCPeerConnection');
  });

  // #530: the pose worker's fence, pinned like a call so that deleting it is
  // a red run.
  it('goes red when the pose worker’s fence is gone', () => {
    const findings = networkFindingsOutside(
      [terrain, corridor, instance, transport, link],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain('0 XMLHttpRequest');
  });

  it('goes red for an XMLHttpRequest anywhere but the fence', () => {
    const elsewhere: ScannedFile = {
      path: join('camera', 'pose-worker.ts'),
      source: 'const request = new XMLHttpRequest();',
    };
    const findings = networkFindingsOutside(
      [terrain, corridor, instance, transport, link, fence, elsewhere],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(join('camera', 'pose-worker.ts'));
  });

  // #1103: the device's own write-up paths stay gone. A `fetch` put back in a
  // hosted transport on the device, or anywhere in `ride-analysis/`, is not
  // on the list, so it is a finding — the two places #518 and #802 sent from.
  it.each([
    [join('camera', 'hosted-transport.ts')],
    [join('ride-analysis', 'own-computer-step.ts')],
    [join('ride-analysis', 'instance-analysis.ts')],
  ])('goes red for a fetch put back in %s (#1103)', (path) => {
    const back: ScannedFile = {
      path,
      source: 'const send = options.send ?? (async (url, init) => fetch(url, init));',
    };
    const findings = networkFindingsOutside(
      [terrain, corridor, instance, transport, link, fence, back],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(path);
  });

  it('permits exactly the modules #1103 leaves, and no hosted transport on the device', () => {
    expect([...new Set(PERMITTED_NETWORK_CALLS.map(({ module }) => module))].sort()).toStrictEqual(
      [
        join('camera', 'analysis-transport.ts'),
        join('camera', 'pose-fence.ts'),
        join('camera', 'side-link-transport.ts'),
        join('instance', 'instance-transport.ts'),
        join('terrain', 'terrain-source.ts'),
        join('world-data', 'corridor-source.ts'),
      ].sort(),
    );
  });

  it('goes red when the side link’s peer connection is gone', () => {
    const emptied: ScannedFile = { path: LINK, source: 'const Peer = undefined;' };
    const findings = networkFindingsOutside(
      [terrain, corridor, instance, transport, emptied, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain('0 RTCPeerConnection');
  });

  // #777, ADR 0036 D-3 (a): the instance transport's three, as #387's — the
  // ONE module permitted for instance traffic.
  it('goes red for a second fetch inside the instance transport', () => {
    const twice: ScannedFile = {
      path: INSTANCE,
      source: `${instance.source}\nvoid fetch('https://example.invalid/telemetry');`,
    };
    const findings = networkFindingsOutside(
      [terrain, corridor, twice, transport, link, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain('2 fetch');
  });

  it('goes red for a different primitive inside the instance transport', () => {
    const source: ScannedFile = {
      path: INSTANCE,
      source: `${instance.source}\nconst s = new EventSource('https://ride.example/v1/events');`,
    };
    const findings = networkFindingsOutside(
      [terrain, corridor, source, transport, link, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain('EventSource');
  });

  // #782: the room's socket, pinned like the fetch beside it — ONE module for
  // instance traffic (ADR 0036 D-3 (a)), and in it exactly one WebSocket.
  it('goes red for a second WebSocket inside the instance transport — #782', () => {
    const twice: ScannedFile = {
      path: INSTANCE,
      source: `${instance.source}\nconst s = new WebSocket('wss://ride.example/elsewhere');`,
    };
    const findings = networkFindingsOutside(
      [terrain, corridor, twice, transport, link, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toEqual([expect.stringContaining('2 WebSocket')]);
  });

  it('goes red for a WebSocket anywhere else, the room code included — #782', () => {
    for (const path of [
      join('net', 'room-port.ts'),
      join('net', 'room-session.ts'),
      join('instance', 'instance-port.ts'),
      join('game', 'GameView.tsx'),
    ]) {
      const elsewhere: ScannedFile = { path, source: 'const socket = new WebSocket(url);' };
      const findings = networkFindingsOutside(
        [terrain, corridor, instance, elsewhere, transport, link, fence],
        PERMITTED_NETWORK_CALLS,
      );
      expect(findings, path).toEqual([expect.stringContaining(path)]);
    }
  });

  it('goes red for a WebSocket reached through the global object in the room code — #782 review (B2)', () => {
    for (const source of [
      'const socket = new globalThis.WebSocket(url);',
      'const socket = new window.WebSocket(url);',
      'void globalThis.fetch(url);',
    ]) {
      const path = join('net', 'room-port.ts');
      const elsewhere: ScannedFile = { path, source };
      const findings = networkFindingsOutside(
        [terrain, corridor, instance, elsewhere, transport, link, fence],
        PERMITTED_NETWORK_CALLS,
      );
      expect(findings, source).toEqual([expect.stringContaining(path)]);
    }
  });

  it('goes red when the instance transport’s WebSocket is gone — #782', () => {
    const emptied: ScannedFile = {
      path: INSTANCE,
      source: 'const sender: InstanceSend = send ?? (async (url, init) => fetch(url, init));',
    };
    const findings = networkFindingsOutside(
      [terrain, corridor, emptied, transport, link, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toEqual([expect.stringContaining('0 WebSocket')]);
  });

  it('goes red when the instance transport’s fetch is gone', () => {
    const emptied: ScannedFile = {
      path: INSTANCE,
      source: 'const sender = send;\nconst socket = new WebSocket(url);',
    };
    const findings = networkFindingsOutside(
      [terrain, corridor, emptied, transport, link, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(INSTANCE);
    expect(findings[0]).toContain('0 fetch');
  });

  it('goes red for a fetch beside the instance transport, in the same directory', () => {
    const sibling: ScannedFile = {
      path: join('instance', 'instance-port.ts'),
      source: "void fetch('https://ride.example/v1/auth/session');",
    };
    const findings = networkFindingsOutside(
      [terrain, corridor, instance, sibling, transport, link, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(join('instance', 'instance-port.ts'));
  });
  // #1539: the corridor read's three, as #387's.
  it('goes red for a second fetch inside the corridor read', () => {
    const twice: ScannedFile = {
      path: CORRIDOR,
      source: `${corridor.source}\nvoid fetch('https://example.invalid/telemetry');`,
    };
    const findings = networkFindingsOutside(
      [terrain, twice, instance, transport, link, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain('2 fetch');
  });

  it('goes red for a different primitive inside the corridor read', () => {
    const socket: ScannedFile = {
      path: CORRIDOR,
      source: `${corridor.source}\nconst s = new WebSocket(url);`,
    };
    const findings = networkFindingsOutside(
      [terrain, socket, instance, transport, link, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain('WebSocket');
  });

  it('goes red when the corridor read’s fetch is gone', () => {
    const emptied: ScannedFile = { path: CORRIDOR, source: 'const source = new FetchSource(url);' };
    const findings = networkFindingsOutside(
      [terrain, emptied, instance, transport, link, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(CORRIDOR);
    expect(findings[0]).toContain('0 fetch');
  });

  it('goes red for a fetch beside the corridor read, and under game/', () => {
    for (const path of [
      join('world-data', 'corridor-port.ts'),
      join('game', 'world-data', 'corridor.ts'),
    ]) {
      const beside: ScannedFile = { path, source: 'void fetch(url);' };
      const findings = networkFindingsOutside(
        [terrain, corridor, beside, instance, transport, link, fence],
        PERMITTED_NETWORK_CALLS,
      );
      expect(findings, path).toHaveLength(1);
      expect(findings[0]).toContain(path);
    }
  });
  // #2013: the heights read's three, as the corridor read's.
  it('goes red for a second fetch inside the heights read', () => {
    const twice: ScannedFile = {
      path: TERRAIN,
      source: `${terrain.source}\nvoid fetch('https://example.invalid/telemetry');`,
    };
    const findings = networkFindingsOutside(
      [twice, corridor, instance, transport, link, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(TERRAIN);
    expect(findings[0]).toContain('2 fetch');
  });

  it('goes red for a different primitive inside the heights read', () => {
    const socket: ScannedFile = {
      path: TERRAIN,
      source: `${terrain.source}\nconst s = new WebSocket(url);`,
    };
    const findings = networkFindingsOutside(
      [socket, corridor, instance, transport, link, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain('WebSocket');
  });

  it('goes red when the heights read’s fetch is gone', () => {
    const emptied: ScannedFile = { path: TERRAIN, source: 'const source = new FetchSource(url);' };
    const findings = networkFindingsOutside(
      [emptied, corridor, instance, transport, link, fence],
      PERMITTED_NETWORK_CALLS,
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(TERRAIN);
    expect(findings[0]).toContain('0 fetch');
  });

  it('goes red for a fetch beside the heights read', () => {
    for (const path of [join('terrain', 'route-heights.ts'), join('terrain', 'decode.ts')]) {
      const beside: ScannedFile = { path, source: 'void fetch(url);' };
      const findings = networkFindingsOutside(
        [terrain, corridor, beside, instance, transport, link, fence],
        PERMITTED_NETWORK_CALLS,
      );
      expect(findings, path).toHaveLength(1);
      expect(findings[0]).toContain(path);
    }
  });
});

/**
 * **Pictures reach an instance only through the one instance module — #1106.**
 *
 * The side camera's pictures may now go to the rider's instance. They were
 * given NO permit of their own: `camera/instance-pose.ts` builds the body and
 * is handed a sealed channel, and the bytes leave through
 * `instance/instance-transport.ts`'s one `fetch` — the entry that was already
 * here. So the list above is unchanged by #1106, and this pins that it stays
 * so: the two modules #1106 added name no network primitive, no entry was
 * added for them, and a primitive in either is a red run.
 * `camera/no-picture-reachable.test.ts` §"a picture reaches an instance by one
 * path" is the other half: which module may put a picture in that request.
 */
describe('a side-camera picture goes to an instance through the one instance module — #1106', () => {
  const PICTURE_PATH = join('camera', 'instance-pose.ts');
  const SERVICE_READER = join('instance', 'hosted-service.ts');
  const INSTANCE = join('instance', 'instance-transport.ts');
  const read = (path: string): ScannedFile => ({
    path,
    source: readFileSync(join(SOURCE_ROOT, path), 'utf8'),
  });

  it('gave the picture path no permit: the list is the seven entries it is (#1539 added the corridor read, #2013 the heights read, #1103 took the device’s hosted transport away), one module for instance traffic', () => {
    expect(PERMITTED_NETWORK_CALLS).toHaveLength(7);
    const modules = PERMITTED_NETWORK_CALLS.map((entry) => entry.module);
    expect(modules).not.toContain(PICTURE_PATH);
    expect(modules).not.toContain(SERVICE_READER);
    // Everything for an instance is still pinned to the one module.
    expect(modules.filter((module) => module.startsWith('instance'))).toStrictEqual([
      INSTANCE,
      INSTANCE,
    ]);
  });

  it('names no network primitive in the module that builds a picture’s request, or the one that reads the service’s name', () => {
    for (const path of [PICTURE_PATH, SERVICE_READER]) {
      const file = read(path);
      expect(file.source.length, path).toBeGreaterThan(500);
      expect(networkCallsIn(file.source), path).toStrictEqual([]);
    }
  });

  it('goes red for a fetch in the picture path, however the rest of the tree stands', () => {
    const files = scannable().map((file) => read(relative(SOURCE_ROOT, file)));
    const sending = files.map((file) =>
      file.path === PICTURE_PATH
        ? {
            ...file,
            source: `${file.source}\nexport const send = (url: string) => fetch(url, { method: 'POST' });\n`,
          }
        : file,
    );
    // The control: the real tree is clean, so the finding below is the planted one.
    expect(networkFindingsOutside(files, PERMITTED_NETWORK_CALLS)).toStrictEqual([]);
    const found = networkFindingsOutside(sending, PERMITTED_NETWORK_CALLS);
    expect(found).toHaveLength(1);
    expect(JSON.stringify(found)).toContain('instance-pose.ts');
  });
});

describe('the client', () => {
  it('has source to scan', () => {
    // The population, asserted. A walk that returned nothing would make the
    // case below pass over an empty list and report the strongest possible
    // privacy claim on no evidence at all.
    expect(scannable().length).toBeGreaterThan(100);
  });

  it('makes no network call but the one the policy describes', () => {
    const files = scannable().map((file) => ({
      path: relative(SOURCE_ROOT, file),
      source: readFileSync(file, 'utf8'),
    }));
    expect(
      networkFindingsOutside(files, PERMITTED_NETWORK_CALLS),
      'docs/privacy-policy.md says this client sends nothing except one picture to a computer ' +
        'the rider configured and switched on, a start and a stop to a side-camera phone the rider ' +
        'paired by scanning, a sign-in to an instance the rider chose (#777), a room’s ' +
        'power reports to that instance (#782), and the side camera’s pictures, sealed, to ' +
        'that instance when the rider switched that on (#1106), and a route’s map tiles from the ' +
        'basemap archive for the realistic world (#1539); that is now ' +
        'false, and the policy and the Data Safety form are what ' +
        'must change',
    ).toEqual([]);
  });
});

/**
 * **The Android shell's own source — #553.**
 *
 * The owner's 2026-09-26 ruling on #553 sends the picture to the rider's
 * computer through Capacitor's native HTTP inside the shell, because the
 * WebView blocks plain `http:` as mixed content (validation 0002 Part AF).
 * That call cannot live in `apps/web` — a browser must download no line of
 * Capacitor — so it lives in `apps/mobile`, which the scan above never read.
 * This reads it, with the same rule: **one module, one primitive, an exact
 * count**, and every other primitive anywhere in `apps/mobile/src` a finding.
 *
 * What limits WHERE that call may go is not here: the web transport refuses
 * anything but a private address written as numbers before the native call
 * exists (`camera/analysis-transport.test.ts` §"inside the Android shell").
 */
const MOBILE_SOURCE_ROOT = fileURLToPath(new URL('../../../mobile/src', import.meta.url));

/** The ONE place the shell's own source may make a network request, and how many times it names it. */
export const PERMITTED_MOBILE_NETWORK_CALLS: typeof PERMITTED_NETWORK_CALLS = [
  // Two namings: the import, and the default the adapter is built over. A
  // third — a second request, or a second module's reach for it — is red.
  { module: join('http', 'analysis-http.ts'), primitive: 'CapacitorHttp', count: 2 },
];

describe('the Android shell’s own source — #553', () => {
  const ADAPTER: ScannedFile = {
    path: join('http', 'analysis-http.ts'),
    source:
      "import { CapacitorHttp } from '@capacitor/core';\nexport const make = (http = CapacitorHttp) => http;",
  };

  it('is clean over a tree that is exactly what the policy describes', () => {
    expect(networkFindingsOutside([ADAPTER], PERMITTED_MOBILE_NETWORK_CALLS)).toEqual([]);
  });

  it('goes red for native HTTP anywhere else in the shell', () => {
    const elsewhere: ScannedFile = {
      path: join('ble', 'transport.ts'),
      source: 'void CapacitorHttp.request({ url });',
    };
    const findings = networkFindingsOutside([ADAPTER, elsewhere], PERMITTED_MOBILE_NETWORK_CALLS);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(join('ble', 'transport.ts'));
  });

  it('goes red for a fetch in the shell, and for a second native request in the adapter', () => {
    const fetched: ScannedFile = { path: join('thermal', 'thermal.ts'), source: 'void fetch(u);' };
    expect(networkFindingsOutside([ADAPTER, fetched], PERMITTED_MOBILE_NETWORK_CALLS)).toHaveLength(
      1,
    );
    const twice: ScannedFile = {
      path: ADAPTER.path,
      source: `${ADAPTER.source}\nvoid CapacitorHttp.get({ url });`,
    };
    expect(networkFindingsOutside([twice], PERMITTED_MOBILE_NETWORK_CALLS)).toHaveLength(1);
  });

  it('goes red when the adapter is gone, so the policy cannot outlive it', () => {
    expect(networkFindingsOutside([], PERMITTED_MOBILE_NETWORK_CALLS)[0]).toContain(
      '0 CapacitorHttp',
    );
  });

  it('makes no network request but the one the policy describes', () => {
    const files: ScannedFile[] = [];
    const walk = (directory: string): void => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
          walk(path);
        } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
          files.push({
            path: relative(MOBILE_SOURCE_ROOT, path),
            source: readFileSync(path, 'utf8'),
          });
        }
      }
    };
    walk(MOBILE_SOURCE_ROOT);
    // The population, asserted, for the reason `the client` gives.
    expect(files.length).toBeGreaterThan(10);
    expect(
      networkFindingsOutside(files, PERMITTED_MOBILE_NETWORK_CALLS),
      'docs/privacy-policy.md says the shell sends one picture, or a ride’s numbers (#802), to ' +
        'the rider’s own computer through native HTTP and nothing else; that is now false, and the policy and the Data Safety form ' +
        'are what must change',
    ).toEqual([]);
  });
});

/**
 * ⚠️ **Since #406 this client contains exactly one thing that can reach a
 * network, and this is where it is written down.**
 *
 * `NETWORK_PRIMITIVES` above does not fire on a member call: its lookbehind
 * excludes a preceding `.`, so `store.fetchRides()` is not a hit and neither is
 * the service worker's `scope.fetch(event.request)`. That exclusion was right
 * when nothing in the client called `fetch` on anything; it is no longer the
 * whole story, and leaving it at that would have added a network call to this
 * program under a gate written to notice exactly that.
 *
 * So the worker's call is pinned rather than excused. What keeps the policy
 * true is **not** that the call is absent — it is that it can only ever reach
 * the origin the app itself was served from:
 *
 * - `worker-core.ts` §`decideFetch` returns `untouched` for every origin but
 *   the worker's own scope, and `untouched` means `respondWith` is never
 *   called, so the request is the page's and the worker never sees it;
 * - the only requests the worker *does* answer are the app's own precached
 *   assets and its own shell, and the fallback re-issues a request the page
 *   had already made;
 * - nothing about a ride, an athlete or a coordinate is in any of them.
 *
 * `worker-core.test.ts` §"does not touch a request to any other origin" is the
 * assertion; this is the accounting.
 */
describe('the service worker’s one network call', () => {
  /** A `fetch(` reached through an object, which the scan above deliberately skips. */
  const MEMBER_FETCH = /(?<=[\w$])\s*\.\s*fetch\s*\(/g;

  function memberFetchesIn(source: string): number {
    const stripped = stripComments(source);
    MEMBER_FETCH.lastIndex = 0;
    return [...stripped.matchAll(MEMBER_FETCH)].length;
  }

  it('is the only one in the whole client, and it is in the worker', () => {
    const elsewhere: string[] = [];
    let inTheWorker = 0;
    for (const file of scannable()) {
      const count = memberFetchesIn(readFileSync(file, 'utf8'));
      if (count === 0) {
        continue;
      }
      if (relative(SOURCE_ROOT, file) === join('offline', 'worker-core.ts')) {
        inTheWorker += count;
        continue;
      }
      elsewhere.push(`${relative(SOURCE_ROOT, file)} — ${String(count)}`);
    }
    expect(
      elsewhere,
      'a second place in this client can now reach a network; docs/privacy-policy.md and the Data Safety form are what must be re-read',
    ).toEqual([]);
    // Exactly one: the cache-miss fallback. A second inside the worker is as
    // much of a change to think about as one outside it, and the number going
    // to nought would mean the fallback was deleted and this whole block is
    // describing something that is not there.
    expect(inTheWorker).toBe(1);
  });
});

/**
 * **A dependency that would report home, and the fence that stops it** (#530).
 *
 * The scan above reads the source this project writes, so it cannot see a
 * request a DEPENDENCY makes — which is how `@mediapipe/tasks-vision` 1.0.1,
 * the side camera's pose model runtime, came to hold a usage logger that posts
 * to `https://odml.pa.googleapis.com/v1/log` every sixty seconds, in the
 * worker that analyses a rider's pictures, with nothing here noticing.
 * `camera/pose-runtime.ts` §`fenceWorkerNetwork` refuses every request off
 * the worker's own origin, and `browser/pose.browser.spec.ts` is the gate
 * that watches the real worker make its requests — measured both ways: with
 * the fence it reaches only this origin; with the fence's import deleted it
 * posts to that host, and the spec goes red naming it.
 *
 * What this block holds is the half a real engine is not needed for: that the
 * fence is the FIRST thing the worker evaluates. Module imports are evaluated
 * in order, before a module's own statements, so a fence imported after
 * MediaPipe — or called from the worker's body — would run after the library
 * had already been set up with the original `fetch`.
 */
describe('the pose worker’s network fence — #530', () => {
  const WORKER = join(SOURCE_ROOT, 'camera', 'pose-worker.ts');

  /** Every module specifier `source` imports, in order. */
  function importsOf(source: string): readonly string[] {
    const file = ts.createSourceFile('worker.ts', source, ts.ScriptTarget.Latest, true);
    return file.statements
      .filter(ts.isImportDeclaration)
      .map((statement) => (statement.moduleSpecifier as ts.StringLiteral).text);
  }

  /** Whether `source` imports MediaPipe, parsed only where its text could. */
  function importsMediaPipe(source: string): boolean {
    return (
      couldImport(source, ['@mediapipe/']) &&
      importsOf(source).some((each) => each.startsWith('@mediapipe/'))
    );
  }

  it.each([
    ['plainly', "import { x } from '@mediapipe/tasks-vision';", true],
    ['with an escape in its name', "import '@media\\x70ipe/tasks-vision';", true],
    ['only in a comment', "// import '@mediapipe/tasks-vision';", false],
    ['nowhere', "import './pose-fence';", false],
  ])('reads a file that names MediaPipe %s (#4701)', (_how, source, expected) => {
    expect(importsMediaPipe(source)).toBe(expected);
  });

  it('imports the fence before anything else, and before MediaPipe above all', () => {
    const imports = importsOf(readFileSync(WORKER, 'utf8'));
    expect(imports[0]).toBe('./pose-fence');
    const mediapipe = imports.findIndex((specifier) => specifier.startsWith('@mediapipe/'));
    expect(mediapipe).toBeGreaterThan(0);
  });

  it('would see a fence imported after MediaPipe — the rule is not vacuous', () => {
    expect(importsOf("import '@mediapipe/tasks-vision';\nimport './pose-fence';\n")[0]).not.toBe(
      './pose-fence',
    );
  });

  // ⚠️ **15 s, a ceiling rather than a budget — #682.** Vitest's default 5 s was nobody's choice
  // for this case: under coverage on CI it took 2.5 s to 4.8 s over thirteen green `main` runs on
  // 2026-09-28 (36370135206 to 36405580515), the slowest on 36395959573 (the slower of the two
  // runners, a job over 1 000 s) — 96 % of that default. 15 s is about three times the slowest, so
  // a slow-down is red. It is not a hang guard: this case is synchronous and Vitest cannot
  // interrupt one, so a genuine hang is caught only by the job’s own stop (docs/agents/ci.md §4c).
  //
  // Since #4701 only a file that could name MediaPipe is parsed, not all of
  // them: it had passed 15 s on the nightly run as the client grew.
  it('is the only place in the client MediaPipe is imported', () => {
    const importers = scannable()
      .filter((file) => importsMediaPipe(readFileSync(file, 'utf8')))
      .map((file) => relative(SOURCE_ROOT, file));
    // Anywhere else, the library would run in a scope with no fence.
    expect(importers).toEqual([join('camera', 'pose-worker.ts')]);
  }, 15_000);
});

/**
 * **The one host the shipped app contacts without being asked to** (#534).
 *
 * Until #534 no build configured a basemap, so the policy could say "no tile
 * host is configured in this build" and be true. Now every build that is not
 * told otherwise draws `map/basemap.ts` §`PUBLISHED_BASEMAP_URL`, and a rider
 * who opens a ride with a GPS track asks that host for tiles covering roughly
 * where they rode. MapLibre makes the request, so the scan above cannot see
 * it; this is what ties the disclosure to the constant instead.
 *
 * ⚠️ **It reads the host out of the code, never a copy of it.** A test that
 * wrote `tiles.openzigs.com` here would go on passing after the default moved
 * to a host the policy has never named, which is the failure it exists for.
 *
 * ⚠️ **The declaration is PARSED, not searched** (#535's review). A search of
 * the whole file was satisfied by the comment above the Location row naming
 * the host, even with the `why` string — the part that corresponds to what is
 * filed on Play — no longer naming it. So `data-safety.ts` is parsed with the
 * TypeScript compiler's own parser and the host is looked for in the Location
 * row's `why` string alone; a comment is not in the tree that is read. The
 * policy is still read as a whole file, because prose is the only place a
 * policy can name a host.
 *
 * ⚠️ **What it cannot check** is that the words around the host are true. It
 * says the policy and the declaration NAME the host; whether the declaration's
 * answer is right is a filing decision, argued in `data-safety.ts`'s Location
 * row and made by a person.
 */
describe('the default basemap is disclosed — #534', () => {
  const REPOSITORY_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
  const unset = readBasemapConfig({});

  it('exists, so there is a host to disclose', () => {
    // Without this the two cases below would pass over `undefined` the day the
    // default was removed, and say nothing about a build that contacts nobody.
    expect(unset).toBeDefined();
  });

  const host = unset === undefined ? '' : new URL(basemapOrigin(unset)).host;

  it('is named in docs/privacy-policy.md', () => {
    expect(host).not.toBe('');
    expect(
      readFileSync(join(REPOSITORY_ROOT, 'docs', 'privacy-policy.md'), 'utf8'),
      `the shipped app requests map tiles from ${host} by default, and the privacy policy does not say so`,
    ).toContain(host);
  });

  it('is named in the Location row’s `why` in apps/mobile/src/android/data-safety.ts', () => {
    expect(host).not.toBe('');
    const path = join(REPOSITORY_ROOT, 'apps', 'mobile', 'src', 'android', 'data-safety.ts');
    const why = locationWhy(readFileSync(path, 'utf8'));
    // Found at all, or a renamed field would make this pass over nothing.
    expect(why, 'no Location row with a string `why` was found in data-safety.ts').toBeDefined();
    expect(
      why,
      `the shipped app requests map tiles from ${host} by default, and the Location answer does not say so`,
    ).toContain(host);
  });

  /**
   * #558: the host's own analytics keep each request's IP address, time and
   * device type — not which part of the map, #559 — where this project's
   * account can see them for up to 7 days. Both filed statements have to SAY
   * so — the policy
   * a rider reads and the `why` filed on Play — and this goes red if either
   * stops naming the retention. It checks the words are there, not that the
   * period is still right; `apps/mobile/RELEASE.md` §8 is where a person
   * re-checks that against the Cloudflare plan.
   */
  it('has its 7-day retention stated in the policy and in the Location `why` — #558', () => {
    const policy = readFileSync(join(REPOSITORY_ROOT, 'docs', 'privacy-policy.md'), 'utf8');
    // Both places #558 names, each on its own: the short version a rider reads
    // first, and the map tile bullet under "What leaves the device". A search
    // of the whole file is satisfied by either alone.
    for (const heading of ['The short version', 'What leaves the device']) {
      const section = normalised(policySection(policy, heading));
      expect(section, `the policy has no "${heading}" section`).not.toBe('');
      expect(
        section,
        `the policy's "${heading}" does not say how long the tile host keeps a request`,
      ).toContain('for up to 7 days');
      expect(section).toContain('ip address');
      // #559: the tile is picked by a Range header the kept record does not
      // include, so each place that states the record says what it is NOT.
      expect(
        section,
        `the policy's "${heading}" does not say the kept record leaves out which part of the map`,
      ).toContain('not which part of the map');
    }
    const why = locationWhy(
      readFileSync(
        join(REPOSITORY_ROOT, 'apps', 'mobile', 'src', 'android', 'data-safety.ts'),
        'utf8',
      ),
    );
    expect(
      why,
      'the Location answer does not say how long the tile host keeps a request',
    ).toContain('up to 7 days');
    expect(why).toContain('IP address');
    expect(why).toContain('not which part of the map');
  });

  /**
   * #1539, ADR 0054 D-6.5: the corridor read is a second kind of tile request
   * to the same host — made by this app's code, for a route rather than for a
   * map on screen — and the policy and the Play answer say so in the same
   * pull request as the read. Each place, on its own.
   */
  it('says a route read for the realistic world requests its tiles from the same host, once — #1539', () => {
    const policy = readFileSync(join(REPOSITORY_ROOT, 'docs', 'privacy-policy.md'), 'utf8');
    const leaving = normalised(policySection(policy, 'What leaves the device'));
    expect(leaving, 'the policy does not describe the realistic world’s tile read').toContain(
      "unless you choose the standard world in settings — the realistic world is the game's default — when you choose a route for a game ride, or save a route, your device requests the map tiles along that route",
    );
    expect(leaving).toContain('from the same file on the same host, once for that route');
    expect(leaving).toContain('it never requests a tile near one of your privacy zones');
    expect(normalised(policySection(policy, 'The short version'))).toContain(
      'it also asks once for the map along a route you choose or save',
    );
    const why = locationWhy(
      readFileSync(
        join(REPOSITORY_ROOT, 'apps', 'mobile', 'src', 'android', 'data-safety.ts'),
        'utf8',
      ),
    );
    expect(why).toContain(
      'With the realistic world chosen, choosing or saving a route also requests that route’s tiles from the same host, once for that route, as byte ranges of the same file',
    );
  });

  it('is not satisfied by a comment — the parse sees the `why` string and nothing else', () => {
    // The review's finding, as a fixture: the host in a comment above the row,
    // and a `why` that does not name it. A whole-file search passes this.
    const fixture = [
      'export const DATA_SAFETY_DECLARATION = [',
      '  {',
      `    // tiles come from ${host}`,
      "    dataType: 'Location — approximate location',",
      '    collected: false,',
      "    why: 'nothing leaves the device',",
      '  },',
      '];',
    ].join('\n');
    expect(fixture).toContain(host);
    expect(locationWhy(fixture)).toBe('nothing leaves the device');
  });
});

const APPROXIMATE_LOCATION = 'Location — approximate location';

/**
 * The `why` string of the declaration's approximate-location row — the one
 * the tile request is filed under since #558 — read from the parsed source,
 * or `undefined` when there is no such row or its `why` is not a plain string.
 */
function locationWhy(source: string): string | undefined {
  const file = ts.createSourceFile('data-safety.ts', source, ts.ScriptTarget.Latest, true);
  let found: string | undefined;
  const text = (node: ts.Node | undefined): string | undefined =>
    node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      ? node.text
      : undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      const property = (name: string): ts.Expression | undefined => {
        for (const member of node.properties) {
          if (
            ts.isPropertyAssignment(member) &&
            ts.isIdentifier(member.name) &&
            member.name.text === name
          ) {
            return member.initializer;
          }
        }
        return undefined;
      };
      if (text(property('dataType')) === APPROXIMATE_LOCATION) {
        found = text(property('why'));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/**
 * **The retired promise about the tile host** (#558).
 *
 * #535 shipped a promise in the privacy policy and in Settings that nobody
 * kept a record of a map tile request, and filed the Location row as not
 * collected on the strength of it. It was false: Cloudflare's standard HTTP
 * analytics, on every zone and not switchable off, keep each request's IP
 * address, time and user agent for up to 7 days. The owner chose on 2026-09-26
 * to disclose that, and every such claim was removed.
 *
 * ⚠️ **#559 retired a second, opposite overclaim**: #558's first wording said
 * the kept record held *which map tiles were asked for*. It does not — the
 * basemap is one PMTiles file, the tile is chosen by a `Range` header the
 * analytics have no field for, and every app request had the same path when
 * measured on 2026-09-26 — so those phrases are on the list too.
 *
 * This scans what a rider or a reviewer reads — every Markdown file directly
 * under `docs/`, the repository and mobile READMEs, the release procedure,
 * and every non-test source file under both apps, comments
 * included, because `data-safety.ts`'s comment is where the filing is argued —
 * for the phrases that made the claim. Test files are skipped because they
 * name a phrase in order to assert its absence, which this file does.
 *
 * ⚠️ **What it cannot catch is a NEW wording of the same false claim.** It is
 * a list of phrases that were actually shipped, not a reading of meaning.
 */
const RETIRED_TILE_HOST_CLAIMS: readonly string[] = [
  'no record of the request',
  'nor have one kept for us',
  'keeps nothing this project reads',
  'host keeps nothing',
  'processed ephemerally',
  'which map tiles were asked for',
  'path of each tile asked for',
  'the tile path',
];

/**
 * Lower-cased, emphasis and code marks dropped, a JSX whitespace expression
 * (`{' '}`, `{" "}`) read as the space it renders, every run of whitespace one
 * space. Without the JSX step a phrase split across a line in a component —
 * `the{' '}` then `request` — escaped the scan (#559's review).
 */
function normalised(text: string): string {
  return text
    .replace(/\{\s*(['"`])\s+\1\s*\}/g, ' ')
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/** Every retired tile-host claim in a text, in list order. */
function retiredTileHostClaimsIn(text: string): readonly string[] {
  const flat = normalised(text);
  return RETIRED_TILE_HOST_CLAIMS.filter((phrase) => flat.includes(phrase));
}

describe('nothing claims the tile host keeps nothing — #558', () => {
  const REPOSITORY_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

  const sources = (root: string): readonly string[] => {
    const found: string[] = [];
    const walk = (directory: string): void => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
          walk(path);
        } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
          found.push(path);
        }
      }
    };
    walk(root);
    return found;
  };

  const docs = join(REPOSITORY_ROOT, 'docs');
  const scanned = [
    // Every document directly under docs/ — the policy, the architecture and
    // anything written beside them (#559's review appended a retired phrase
    // to docs/architecture.md and every suite stayed green).
    ...readdirSync(docs, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => join(docs, entry.name)),
    join(REPOSITORY_ROOT, 'README.md'),
    join(REPOSITORY_ROOT, 'apps', 'mobile', 'README.md'),
    join(REPOSITORY_ROOT, 'apps', 'mobile', 'RELEASE.md'),
    ...sources(join(REPOSITORY_ROOT, 'apps', 'web', 'src')),
    ...sources(join(REPOSITORY_ROOT, 'apps', 'mobile', 'src')),
  ];

  it('scans the docs, the READMEs, the release procedure and both apps’ sources', () => {
    // A walk that found nothing would make the next case pass over nothing.
    const paths = scanned.map((path) => relative(REPOSITORY_ROOT, path));
    expect(paths).toContain(join('docs', 'privacy-policy.md'));
    expect(paths).toContain(join('docs', 'architecture.md'));
    expect(paths).toContain('README.md');
    expect(paths).toContain(join('apps', 'mobile', 'README.md'));
    expect(paths).toContain(join('apps', 'web', 'src', 'views', 'SettingsView.tsx'));
    expect(paths).toContain(join('apps', 'mobile', 'src', 'android', 'data-safety.ts'));
    expect(paths).not.toContain(join('apps', 'web', 'src', 'privacy', 'no-network.test.ts'));
  });

  it('finds none of the retired phrases', () => {
    const findings = scanned.flatMap((path) =>
      retiredTileHostClaimsIn(readFileSync(path, 'utf8')).map(
        (phrase) => `${relative(REPOSITORY_ROOT, path)}: “${phrase}”`,
      ),
    );
    expect(findings).toStrictEqual([]);
  });

  it('keeps the README’s Privacy section from claiming nothing leaves the device (#3192)', () => {
    // The README overclaimed the other way once: "Nothing is collected" and "except to an
    // instance" read as the only exception, while the app's own code fetches map data from the
    // tile host and Cloudflare keeps the request for 7 days. The section must say so.
    const readme = readFileSync(join(REPOSITORY_ROOT, 'README.md'), 'utf8');
    const section = policySection(readme, 'Privacy').replace(/\s+/g, ' ');
    expect(section).not.toContain('Nothing is collected');
    expect(section).toContain('tiles.openzigs.com');
    expect(section).toContain('Cloudflare');
    expect(section).toContain('7 days');
  });

  it('would find one wrapped across lines and emphasised — the rule is not vacuous', () => {
    // The shape #535 shipped in the policy: Markdown, hard-wrapped mid-phrase.
    expect(
      retiredTileHostClaimsIn('It sends no ride data, and we keep *no record of the\n  request*.'),
    ).toStrictEqual(['no record of the request']);
    // And the shape it shipped in Settings, as JSX text.
    expect(retiredTileHostClaimsIn("', and we keep no record of the request'")).toStrictEqual([
      'no record of the request',
    ]);
    // A phrase split across two lines of JSX by a `{' '}` — the shape Prettier
    // produces when a sentence wraps inside a component (#559's review).
    expect(
      retiredTileHostClaimsIn("data, and we keep no record of the{' '}\n            request."),
    ).toStrictEqual(['no record of the request']);
    expect(
      retiredTileHostClaimsIn('keeps a record — including which map tiles were{" "}\nasked for'),
    ).toStrictEqual(['which map tiles were asked for']);
    expect(retiredTileHostClaimsIn('Cloudflare keeps a record for up to 7 days.')).toStrictEqual(
      [],
    );
  });
});

/** The text under a `## heading` of a Markdown document, up to the next `## `, or ''. */
function policySection(markdown: string, heading: string): string {
  const marker = `\n## ${heading}\n`;
  const start = markdown.indexOf(marker);
  if (start === -1) {
    return '';
  }
  const body = markdown.slice(start + marker.length);
  const end = body.indexOf('\n## ');
  return end === -1 ? body : body.slice(0, end);
}

/**
 * **What an instance receives, class by class — #778.**
 *
 * `instance/instance-transport.ts` is in {@link PERMITTED_NETWORK_CALLS}
 * because a rider may connect to an instance, and #778 made that entry
 * conditional on the policy saying, per data class, what leaves the device,
 * to whom, when — only after the rider connects — and how to delete it (#35).
 * This pins those sentences, in the section the policy gives the instance,
 * so a rewrite that dropped a class, the operator, the network path or the
 * 18+ rule is a red build rather than a quieter policy.
 *
 * ⚠️ It checks that the words are there, not that they are true — whether a
 * class is sent is `instance-port.ts`'s and its tests', and the wording is a
 * DRAFT awaiting the owner's approval (#880).
 */
/**
 * Deleting instructions the policy may not give, because nothing in this build
 * carries them out (#892's review): no in-app screen removes a device or
 * changes the name. If one is built, its phrase comes off this list in the
 * same change that ships it — as erasing the account's did with #906, whose
 * press on the Instance screen (`views/EraseAccount.tsx`) calls
 * `DELETE /v1/account`, and which `InstanceView.test.tsx` holds is built.
 *
 * ⚠️ A denylist is a TRIPWIRE, not a proof (#892's second review): a synonym —
 * "delete your account on the instance" — is on no list and passes it. What
 * proves the section names no unbuilt path is the positive rule beside it,
 * {@link deletionRouteFaults}: every "How to delete it" cell names
 * *Disconnect*, the operator, or Discord (a separate service the rider acts on
 * themselves), or is a dash for a class this version does not send.
 */
const UNBUILT_DELETION_PATHS: readonly string[] = [
  'remove the device from your account on the instance',
  'change it on the instance',
];

/**
 * The one "How to delete it" cell that may rest on Discord alone: the voice
 * row's, where the rider leaves the channel on Discord themselves. Exact, not
 * a mention (#903 item 6): before it, any cell that named Discord passed, so
 * "unlink your Discord account" — a route no instance has — passed too.
 */
const DISCORD_DELETION_ROUTE = normalised(
  "leave the voice channel; what Discord keeps is Discord's, under its own privacy policy",
);

/**
 * Every "How to delete it" cell of the instance section's table that names no
 * route this build has: *Disconnect*, the instance's operator, the voice row's
 * {@link DISCORD_DELETION_ROUTE}, or a dash (#892's second review). Answers the
 * offending cells, normalised.
 *
 * Since #1251 the build has two more, both on the Instance screen: the press
 * that removes a hosted model key the rider stored, by its label
 * (`ride-analysis/hosted-consent.ts` §`HOSTED_REMOVE_BUTTON`), and unticking
 * the hosted consent. `HostedServicePanel.test.tsx` is what holds that they
 * are built. #906's press that erases the account is named beside the
 * operator in each cell, never in place of it, so it needs no exemption here.
 */
function deletionRouteFaults(section: string): readonly string[] {
  const rows = section
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .map((line) => line.split('|').slice(1, -1));
  const heading = rows.findIndex((cells) =>
    normalised(cells.at(-1) ?? '').includes('how to delete'),
  );
  if (heading === -1) return ['no "how to delete it" column'];
  const cells = rows.slice(heading + 2).map((cells) => normalised(cells.at(-1) ?? '').trim());
  if (cells.length === 0) return ['no rows under "how to delete it"'];
  return cells.filter(
    (cell) =>
      cell !== '—' &&
      !cell.includes('disconnect') &&
      !cell.includes('operator') &&
      cell !== DISCORD_DELETION_ROUTE &&
      !cell.includes('remove my key from my instance') &&
      !cell.includes('when you untick it'),
  );
}

describe('the instance is disclosed, class by class — #778', () => {
  const REPOSITORY_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
  const policy = readFileSync(join(REPOSITORY_ROOT, 'docs', 'privacy-policy.md'), 'utf8');
  const section = normalised(policySection(policy, 'An instance you connect to'));

  it('has a section for the instance, while the transport is permitted', () => {
    // The pairing this block exists for: the permitted module and the words.
    expect(
      PERMITTED_NETWORK_CALLS.some(
        (rule) => rule.module === join('instance', 'instance-transport.ts'),
      ),
    ).toBe(true);
    expect(section, 'the policy has no "An instance you connect to" section').not.toBe('');
  });

  it('says nothing leaves until the rider connects, and to whom it goes', () => {
    expect(section).toContain(
      // ADR 0105 D-5.1 (#3515): a named choice may stand in for typing; nothing is still sent before Connect.
      'nothing is sent to any instance until you choose it — by typing its address, or, where the app offers it, by picking it from a list that names it — and press connect',
    );
    expect(section).toContain('only after you connect');
    expect(section).toContain('an instance you run yourself is yours');
    expect(section).toContain('the project’s own instance is ours'.replace('’', "'"));
  });

  it('names Cloudflare as the project instance’s network path, and its operator and where it runs', () => {
    expect(section).toContain('cloudflare tunnel');
    expect(section).toContain('cloudflare decrypts and carries the traffic');
    expect(section).toContain("maintainer's computer, at their home");
    expect(section).toContain('the maintainer is its operator');
  });

  it('gives each data class what leaves, to whom, when and how to delete it', () => {
    for (const phrase of [
      // What this version sends.
      "this device's public key",
      'the name other riders see',
      'your internet address',
      // #1195's sync, named before a version offered it (#778's second pass), and the control.
      'what you sync: your rides, and what goes with them',
      'which needs its card: sync now on the instance screen',
      'power, cadence, the weight you declare, and your display name',
      // #784: a room's route — refused in a privacy zone, deleted when the room is over.
      'the route of a room you make',
      'a route that starts, ends or passes inside one of your privacy zones is refused before anything is sent',
      'the route is deleted from the instance when the room is over',
      // The owner's wording of 2026-09-30: no hard bound the ten-minute sweep could break.
      'deleted by the instance when the room is over — within about a day of being made',
      // #784's review (B2): every way a room is over, the unridden one's bound included.
      'when nobody is riding in it a day after it was made, whether or not anybody ever joined it',
      'when a race in it was interrupted because the instance restarted',
      'or when you erase your account on that instance',
      // #785's review (N2): no result while the race runs.
      "nobody can see a race's result until every rider is across the line or out of the race",
      'the instance keeps only a fingerprint of a room',
      // Ruling Q2.
      "visible to that race's participants only, until your account on the instance is erased",
      // #785: the publication rule (ADR 0028's 2026-09-22 amendment), and ruling Q2's erasure.
      'beside another rider it shows power-to-weight and never watts',
      "every rider in the race sees every rider's result, flags included",
      'show you as "a rider", with no name and nothing of yours',
      // #778's comment of 2026-09-29: Discord, what it receives, what others see.
      'it happens on discord',
      'discord receives your voice',
      'see your discord username and picture',
      // #903 item 1: no route links or unlinks Discord, so the row says so.
      'linking your discord account to your account on the instance is not in this version, so the instance keeps no discord id of yours',
      // How to delete: #35.
      'how to delete it',
      'disconnect makes this device forget the instance',
    ]) {
      expect(section, phrase).toContain(phrase);
    }
  });

  it('says what a sync sends, sealed, untrimmed, and how it is deleted — before Sync ships (#1195)', () => {
    // #1195 is blocked by #778: the policy names every class a sync sends
    // (`instance/sync.ts` §"The rules, thing by thing") before the first
    // build that sends one. The `normalised` text is lower-cased.
    for (const phrase of [
      'only if you sync with the instance, which needs its card',
      'its positions and heart rate included, not trimmed by your privacy zones',
      "signed with this device's key",
      "each ride's write-up and side-camera report",
      'with no position, date or name in it',
      'your notes on your rides, your goals and the documents you added for the analysis',
      'your answer to may be raced for each ride',
      'all of it is sealed for that instance alone',
      'shows none of it to another rider',
      'delete a ride, note, goal, document or saved workout on this device, or clear your workout goals, and then sync: the instance deletes it too',
      // #1100: saved workouts are synced both ways (`instance/sync.ts` rule 9).
      "your saved workouts, each one's name, description and blocks",
      'what another of your devices synced there, your saved workouts included',
      // #1237: the typed workout goals, one item, synced both ways (rule 10).
      // The owner's wording of 2026-10-10.
      'your workout goals, the numbers you chose on the workout goals screen',
      // ADR 0047 D-7 and D-11: what is sealed, and what Cloudflare still sees.
      'everything you sync is sealed',
      'what cloudflare still sees, even then',
      // ADR 0036 D-3: the device stays canonical.
      'syncing copies them to the instance; it never moves them',
    ]) {
      expect(section, phrase).toContain(phrase);
    }
    // #1215's review: what a sync sends is a FIT file re-encoded from the
    // stored streams plus a signed record whose claims carry the ride's name
    // and date (`instance/sync.ts` §`pushRide`, §`claimsOf`), and a deletion
    // leaves a fingerprint of the file with when it was received.
    for (const phrase of [
      'a file this device writes from the ride',
      "a signed record that carries the ride's name, when it started and its time zone",
      'its elapsed and moving time, its distance and its average power',
      'a fingerprint of the file and when the instance received it',
    ]) {
      expect(section, phrase).toContain(phrase);
    }
    // The owner's ruling of 2026-10-09 on #1215: an imported GPX or TCX ride
    // is sent as a FIT file as well, matching Data Safety and `sync.ts`.
    expect(section).toContain(
      'a ride imported from a gpx or tcx file is sent as a fit file too, not as the original',
    );
    expect(section).not.toContain('sent as that kind of file too');
    expect(section).not.toContain('as the file it was recorded or imported as');
    expect(section).not.toContain('nothing of it in the mark');
    // The old "not sent" row is gone, and the Location section no longer
    // says a ride's positions are never transmitted, flat.
    expect(section).not.toContain('not sent by this version of the app');
    const location = normalised(policySection(policy, 'Location'));
    expect(location).toContain(
      "a ride's positions leave the device only if you sync your rides with an instance you",
    );
    expect(location).not.toContain("a ride's positions are never transmitted");
  });

  it('says when the name is sent and when it is kept, and that earlier names are kept — #892 review', () => {
    // `sign-in.ts` sends a typed name on EVERY Connect; the instance keeps it
    // only when it registers the key (`instance-port.test.ts` measures both).
    // The row used to say it was SENT only to an instance that had not seen
    // the device.
    expect(section).toContain('each time you press connect with a name typed');
    // #2878: the owner's claim sends it with the sign-in that follows, never with the claim.
    expect(section).toContain(
      'or sign in as the owner with one typed after claiming your own server',
    );
    expect(section).toContain('keeps it with your account only the first time it sees this device');
    expect(section).not.toContain('when it has not seen this device before');
    // #906 item 2: the rename the Instance screen offers sends it too.
    expect(section).toContain(normalised(`each time you press *${CHANGE_NAME_TEXT.change}*`));
    // Migration 0004's `display_name_change`.
    expect(section).toContain('also keeps each earlier name, and when it changed');
    expect(section).toContain('for moderation');
  });

  it('says what the project’s own instance and Cloudflare keep of an internet address — #892 review', () => {
    // `apps/instance/src/log.ts` writes no address; the rate limiter holds one
    // in memory for a window of at most an hour, and forgets it when that
    // window ends with no further request — `apps/instance/src/auth/
    // rate-limit.test.ts` and `sign-in.test.ts` §"what the rate limits hold"
    // drive the clock past the window and read the address gone.
    expect(section).toContain('does not write your address to its log or its database');
    expect(section).toContain('in memory only, for at most an hour');
    // The tile section's wording, for the same Cloudflare account.
    expect(section).toContain('our cloudflare account can see for up to 7 days');
    expect(section).not.toContain("the instance's operator decides how long it is kept");
  });

  it('offers only ways of deleting that this build has — #892 review', () => {
    // A policy telling a rider to remove a device or change the name "on the
    // instance" names paths that do not exist — the app does both, on its
    // Instance screen (#1208, #906 item 2) — so each such instruction is
    // refused, here and across the policy. Erasing the account IS built since
    // #906, by the press the policy names.
    const whole = normalised(policy);
    for (const claim of UNBUILT_DELETION_PATHS) {
      expect(whole, claim).not.toContain(claim);
    }
    // What IS true: erasing the account from the app (#906), and asking the
    // operator — for the project's own instances, which erase only from the
    // app (#3982), through the policy's contact route — for what the app cannot do.
    expect(section).not.toContain('disconnecting is all this version of the app can do');
    expect(section).toContain('you can erase your account on an instance from the app');
    expect(section).toContain(normalised(`press *${ERASE_ACCOUNT_TEXT.erase}*`));
    expect(section).toContain('nothing on this device is deleted');
    expect(section).toContain("ask the instance's operator");
    expect(section).toContain("the project's own instances erase an account only from the app");
    expect(section).toContain('never email a recovery code');
    expect(section).toContain('as described under contact below');
    // #886/#887: a request about a rider's own data goes to the project's privacy
    // address, never a public issue; the issue tracker is for what is not personal.
    const contact = normalised(policySection(policy, 'Contact'));
    expect(contact).toContain('privacy@openzigs.com');
    expect(contact).toContain('do not put a request about your own data in a public issue');
    expect(contact).toContain('for anything that is not personal, open an issue');
    expect(section).toContain('ask privately by email');
  });

  it('names only Disconnect, the operator, Discord or a built press in every "how to delete it" cell — #892 second review', () => {
    expect(deletionRouteFaults(policySection(policy, 'An instance you connect to'))).toEqual([]);
    // The prose paragraph under the table says what this build does since
    // #906 items 1 and 2 — revoke another device (#1208), change the name by
    // the press the screen draws — and leaves the operator what it cannot.
    expect(section).not.toContain('this version of the app cannot remove a device');
    expect(section).not.toContain('cannot change or remove it');
    expect(section).toContain('you can also revoke another of your devices');
    expect(section).toContain(normalised(`with *${CHANGE_NAME_TEXT.change}*`));
    expect(section).toContain('the app cannot remove the device you are using from your account');
    expect(section).toContain("ask the instance's operator to do them");
  });

  it('would find a synonym the denylist misses — the positive rule is not vacuous', () => {
    const table =
      '| Data | What | When | How to delete it |\n| --- | --- | --- | --- |\n' +
      '| A key | sent | always | delete your account on the instance |\n' +
      '| A name | sent | always | *Disconnect* |\n';
    expect(deletionRouteFaults(table)).toEqual(['delete your account on the instance']);
    expect(deletionRouteFaults('no table here')).toEqual(['no "how to delete it" column']);
  });

  it("passes Discord only as the voice row's own route, not any cell that names it — #903 item 6", () => {
    const table =
      '| Data | What | When | How to delete it |\n| --- | --- | --- | --- |\n' +
      "| Voice | never | when you join | leave the voice channel; what Discord keeps is Discord's, under its own privacy policy |\n" +
      '| A Discord id | kept | when you link | unlink your Discord account |\n';
    expect(deletionRouteFaults(table)).toEqual(['unlink your discord account']);
    // And the policy offers no unlinking, which no route carries out.
    expect(section).not.toContain('unlink your discord account');
    expect(section).not.toContain('or link your discord account');
    // Nor does what the project holds about a rider list a Discord id (#903 item 1).
    expect(normalised(policy)).not.toContain('discord id you linked');
  });

  it('would find an unbuilt deletion path — the rule is not vacuous', () => {
    for (const claim of UNBUILT_DELETION_PATHS) {
      expect(normalised(`You can ${claim} whenever you like.`)).toContain(claim);
    }
  });

  it('says public rooms are for adults, self-declared, and names the assessments that come first', () => {
    expect(section).toContain('for people aged 18 or over only');
    expect(section).toContain('confirm your age yourself');
    expect(section).toContain('online safety act');
    expect(section).toContain('digital services act');
    expect(section).toContain('/issues/886');
    expect(section).toContain('/issues/887');
  });

  it('refuses http and says so in the policy too', () => {
    expect(section).toContain('it refuses a plain http:// address, before sending anything');
  });

  it('would find a class missing — the rule is not vacuous', () => {
    expect(
      normalised(
        policySection('\n## An instance you connect to\nNothing.\n', 'An instance you connect to'),
      ),
    ).not.toContain('your internet address');
  });
});

/**
 * **Re-plans during a ride, disclosed — #1245** (ADR 0048 D-10 and D-11; the
 * #558 shape: each place a rider reads is checked on its own, because a search
 * of the whole file is satisfied by any one of them).
 *
 * A re-plan sends per-block summaries to the rider's instance DURING a ride,
 * through the one instance module this gate admits, so no permit changes. What
 * changes is what that module carries, and the policy has to say, in each of
 * the four places a rider would look: **what** is sent, **when**, **to whom**,
 * and that it is **off unless switched on for the ride**. The section's exact
 * sentences are pinned against the screen's own constant by
 * `workout/replan-disclosure.test.ts`; this holds the four places together.
 *
 * ⚠️ It checks that the words are there, not that they are true of the build.
 */
const REPLAN_SECTION = 'Block summaries sent to your instance during a ride';
const REPLAN_DISCLOSED_IN: Readonly<Record<string, readonly string[]>> = {
  'The short version': [
    // What, and what never.
    'a summary of each block you have ridden so far',
    'never a second-by-second recording',
    'your workout goals, the heart rates you chose included',
    // When.
    'as each block begins, and never more often than every 3 minutes',
    // To whom, and how; and to nobody else.
    'sealed so that only your instance can open it',
    "a model on your instance's own machine",
    'it is not sent on to a hosted service: this app never asks one for a re-plan',
    // When, and that it is off.
    'it is off at the start of every ride, and nothing is sent until you switch it on for that ride',
    // The hold, because riders will ask.
    'a heart-rate hold on its own sends nothing anywhere',
    // The sentence that used to say only a sync sends a heart rate.
    'if you switch on re-plans during a ride, a summary of each block you ride is sent, heart rate included, with the heart rates you chose for the workout and in your workout goals',
    `described under ${REPLAN_SECTION.toLowerCase()} below`,
  ],
  'What leaves the device': [
    'a summary of each block you ride, sent to your instance during the ride',
    'if you switch on re-plan during the ride for that ride',
    'sealed on this device for that instance alone',
    "a heart-rate hold's range in beats per minute included",
    'the heart rates you chose included and the time you want in your range left out',
    'never a second-by-second recording or a position, and never sent on to a hosted service',
  ],
  'An instance you connect to': [
    '| block summaries, for a re-plan during the ride | only if you switch on re-plan during the ride for a ride',
    'your mean and highest heart rate',
    'your mean power as a share of your threshold power',
    'your mean cadence',
    "with the blocks of the workout as it stands, a heart-rate hold's range in beats per minute included, and your workout goals, the heart rates you chose included and the time you want to spend in your range left out",
    'this app never asks a hosted service for a re-plan',
    'never a second-by-second recording, a position, a date or a name',
    'your instance keeps each request and its answer for 7 days',
    // #2841: the warm-up as a workout starts, the owner's ruling of 2026-11-19.
    'during a ride, as a block begins, and never more often than every 3 minutes, while the switch is on, and once as the workout starts, naming no ride',
    'switch it off and nothing more is sent',
  ],
  [REPLAN_SECTION]: [
    'a heart-rate hold on its own sends nothing anywhere: it runs on this device',
    'off unless you switch them on for that ride',
    'it is off at the start of every ride',
    'what is sent: one request each time, and this is the whole of it',
    'for a heart-rate hold the lowest and highest heart rate of the range you chose, in beats per minute',
    'the heart rate you chose not to go above',
    'and not the time you want to spend in your range, which this app leaves out',
    'no effort check-in is sent',
    'when: during the ride, and only while the switch is on for that ride: as a block begins, and never less than 3 minutes after the last time',
    // #2841: the warm-up, the owner's ruling of 2026-11-19.
    'once as the workout starts, it also sends a request that names no ride and carries only which model to use',
    'to whom: the instance you connected',
    'it is never sent in plain text',
    'what your instance keeps: each request',
    'what this device keeps: each change it accepted or refused',
    // #1315: synced with its ride, sealed, and deleted there with it.
    'when you sync, it goes with the ride to your instance, sealed for that instance alone',
    'delete the ride here and sync, and the instance deletes it too',
    // No hosted source: #1244 asks only the instance's own model.
    "no hosted service: this app asks only for the model on your instance's own machine",
    'it never asks a hosted service for a re-plan, and a key you stored on your instance is not used for one',
  ],
};

/** Each phrase a place does not carry, as `heading: phrase`; an absent section is one fault. */
function replanDisclosureFaults(policy: string): readonly string[] {
  return Object.entries(REPLAN_DISCLOSED_IN).flatMap(([heading, phrases]) => {
    const section = normalised(policySection(policy, heading));
    if (section === '') return [`${heading}: no such section`];
    return phrases
      .filter((phrase) => !section.includes(phrase))
      .map((phrase) => `${heading}: ${phrase}`);
  });
}

describe('re-plans during a ride are disclosed, in each place a rider reads — #1245', () => {
  const REPOSITORY_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
  const policy = readFileSync(join(REPOSITORY_ROOT, 'docs', 'privacy-policy.md'), 'utf8');

  it('goes through the one module admitted for instance traffic, so no permit moved', () => {
    const instanceTransport = join('instance', 'instance-transport.ts');
    expect(
      PERMITTED_NETWORK_CALLS.map((rule) => rule.module).filter(
        (module) => module.startsWith('instance') || module.startsWith('workout'),
      ),
    ).toStrictEqual([instanceTransport, instanceTransport]);
  });

  it('says what is sent, when, to whom, and that it is off unless switched on per ride', () => {
    expect(replanDisclosureFaults(policy)).toStrictEqual([]);
  });

  it('would find the section gone — the rule is not vacuous', () => {
    const start = policy.indexOf(`\n## ${REPLAN_SECTION}\n`);
    expect(start).toBeGreaterThan(0);
    const end = policy.indexOf('\n## ', start + 1);
    const without = policy.slice(0, start) + policy.slice(end);
    expect(replanDisclosureFaults(without)).toContain(`${REPLAN_SECTION}: no such section`);
  });

  it.each(Object.keys(REPLAN_DISCLOSED_IN))(
    'would find "%s" silent about it, though the other places still say so',
    (heading) => {
      // Each place on its own: take every line about a block summary, a
      // re-plan, the hold or the switch out of ONE section, and only that
      // section is red.
      const marker = `\n## ${heading}\n`;
      const start = policy.indexOf(marker) + marker.length;
      const next = policy.indexOf('\n## ', start);
      const end = next === -1 ? policy.length : next;
      const silenced = policy
        .slice(start, end)
        .split('\n')
        .filter((line) => !/block|re-plan|heart-rate hold|switch|request/i.test(line))
        .join('\n');
      const faults = replanDisclosureFaults(policy.slice(0, start) + silenced + policy.slice(end));
      expect(faults.length).toBeGreaterThan(0);
      expect(faults.every((fault) => fault.startsWith(`${heading}: `))).toBe(true);
    },
  );
});

/**
 * **The terrain archive is disclosed — #2013.**
 *
 * A drawn route's heights are a second kind of request to the tile host, made
 * by this app's own code (`terrain/terrain-source.ts`), for a second file. The
 * policy and the Play answer say so in the same pull request as the read, as
 * #1539's did (ADR 0054 D-6.5), and each is checked on its own.
 *
 * ⚠️ **The default must be on the host those two name.** The basemap's
 * disclosure is tied to its host by §"the default basemap is disclosed"; the
 * terrain's default is a constant of its own, and a constant moved to another
 * host would send every rider's height reads somewhere neither document
 * names, with every case above still green.
 */
describe('the terrain archive is disclosed — #2013', () => {
  const REPOSITORY_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
  const basemap = readBasemapConfig({});
  const terrain = readTerrainConfig({});

  it('has a default, on the one host the basemap’s default is on', () => {
    expect(terrain).toBeDefined();
    expect(basemap).toBeDefined();
    expect(new URL(terrain!.archiveUrl).origin).toBe(basemapOrigin(basemap!));
  });

  it('is described in the policy: what is asked for, how coarse it is, and how to turn it off', () => {
    const policy = readFileSync(join(REPOSITORY_ROOT, 'docs', 'privacy-policy.md'), 'utf8');
    const leaving = normalised(policySection(policy, 'What leaves the device'));
    expect(leaving, 'the policy does not describe a drawn route’s height read').toContain(
      'your device requests the heights of the ground along the line from tiles.openzigs.com',
    );
    expect(leaving).toContain('a second static file there, a terrain archive');
    expect(leaving).toContain('about 7.5 to 9 km across');
    expect(leaving).toContain(
      'it reads near your privacy zones the same way as anywhere else, so the requests do not show where a zone is',
    );
    expect(leaving).toContain('with map tiles off the app requests no heights');
    expect(normalised(policySection(policy, 'The short version'))).toContain(
      'requests the heights of the ground along the line from the same host',
    );
  });

  it('is named in the Location row’s `why`', () => {
    const why = locationWhy(
      readFileSync(
        join(REPOSITORY_ROOT, 'apps', 'mobile', 'src', 'android', 'data-safety.ts'),
        'utf8',
      ),
    );
    expect(why).toContain(
      'Drawing or redrawing a route requests the heights of the ground along the line from the same host, as byte ranges of a second file there, the terrain archive',
    );
    expect(why).toContain('near the rider’s privacy zones too (#2013)');
  });

  it('says an open-world ride reads the ground’s heights as it goes, in the policy and the Play answer — #2899', () => {
    const policy = readFileSync(join(REPOSITORY_ROOT, 'docs', 'privacy-policy.md'), 'utf8');
    const leaving = normalised(policySection(policy, 'What leaves the device'));
    expect(leaving).toContain(
      'it reads the heights of the ground the same way, so the road has its real climbs: from the terrain archive on the same host, it requests the one to four squares, each about 7.5 to 9 km across, that hold those blocks',
    );
    const why = locationWhy(
      readFileSync(
        join(REPOSITORY_ROOT, 'apps', 'mobile', 'src', 'android', 'data-safety.ts'),
        'utf8',
      ),
    );
    expect(why).toContain(
      'An open-world ride reads the heights of the ground the same way, from the terrain archive on the same host, in squares about 7.5 to 9 km across (#2899)',
    );
  });

  it('is read by a module that holds no URL of its own, built in main.tsx from the configuration', () => {
    const read = (path: string): string =>
      stripComments(readFileSync(join(SOURCE_ROOT, path), 'utf8'));
    const reader = read(join('terrain', 'terrain-source.ts'));
    expect(reader).not.toMatch(/['"`]https?:/);
    expect(reader).toMatch(/terrainRangeSource\(config\.archiveUrl, hosts\)/);
    const lazy = read(join('terrain', 'heights.ts'));
    expect(lazy).toMatch(/source\.terrainArchive\(options\.config\)/);
    const main = read('main.tsx');
    const builder = main.slice(
      main.indexOf('function buildRouteHeights('),
      main.indexOf('function buildEffortPort('),
    );
    expect(builder).toMatch(/const config = browserTerrainConfig\(\);/);
    expect(builder).toMatch(/mapTilesOn: \(\) => readMapTilesChoice\(deviceStorage\(\)\)/);
  });
});

/**
 * **The in-browser routing graph is disclosed — #2734.**
 *
 * With no instance routing a leg, the route planner's engine runs on the
 * device and its worker fetches the routing graph's tiles from the tile host.
 * Those requests are made inside a dependency (`valhalla-browser`), which the
 * scan above cannot see, so what holds them is: the default is on the host the
 * policy and the Play answer name (below), and `browser/routing.browser.spec.ts`
 * watches the real worker ask no host but the graph's.
 */
describe('the in-browser routing graph is disclosed — #2734', () => {
  const REPOSITORY_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
  const basemap = readBasemapConfig({});
  const graph = readRoutingGraphConfig({});

  it('has a default, on the one host the basemap’s default is on', () => {
    expect(graph).toBeDefined();
    expect(basemap).toBeDefined();
    expect(new URL(graph!.manifestUrl).origin).toBe(basemapOrigin(basemap!));
  });

  it('is described in the policy: what is asked for, how coarse it is, and how to turn it off', () => {
    const policy = readFileSync(join(REPOSITORY_ROOT, 'docs', 'privacy-policy.md'), 'utf8');
    const leaving = normalised(policySection(policy, 'What leaves the device'));
    expect(leaving, 'the policy does not describe the routing graph read').toContain(
      'requests the squares of a routing map the leg crosses from tiles.openzigs.com',
    );
    expect(leaving).toContain('about 28 by 22 km');
    expect(leaving).toContain('the name of each file says which square it is');
    expect(leaving).toContain('your waypoints and the line stay on your device');
    expect(leaving).toContain('with map tiles off the app requests no routing map');
    expect(normalised(policySection(policy, 'The short version'))).toContain(
      'the squares of a routing map the line crosses',
    );
  });

  /**
   * #4843: three short places in the policy say the kept record leaves out
   * which part of the map, and a routing graph file's name is the exception.
   * Each is found by its own paragraph, so one copy cannot stand for another,
   * and held to the words the *Ride map* panel shows.
   */
  it('has its squares given as the exception wherever the policy says the record leaves out the place — #4843', () => {
    const policy = readFileSync(join(REPOSITORY_ROOT, 'docs', 'privacy-policy.md'), 'utf8');
    const paragraphs = policy.split(/\n\s*\n/).map(normalised);
    const exception = normalised(ROUTING_SQUARES_KEPT);
    for (const [place, opening, before] of [
      [
        'the short version',
        'there is no account unless you connect the app to an instance',
        'as part of the standard traffic analytics it keeps for every site it serves. ',
      ],
      [
        'the paragraph on open-world rides',
        'the other exception is a map',
        'our cloudflare account can see for up to 7 days. ',
      ],
      [
        'the paragraph on privacy zones',
        'a ride can carry positions',
        'our cloudflare account can see it for up to 7 days. ',
      ],
    ] as const) {
      const found = paragraphs.filter((each) => each.startsWith(opening));
      expect(found, `the policy no longer has one paragraph for ${place}`).toHaveLength(1);
      expect(found[0], place).toContain('not which part of the map');
      expect(found[0], place).toContain(`${before}${exception}`);
    }
  });

  it('reaches Settings from the configuration the planner routes on — #4843', () => {
    const read = (path: string): string =>
      stripComments(readFileSync(join(SOURCE_ROOT, path), 'utf8'));
    expect(read('main.tsx')).toMatch(/routingGraph=\{browserRoutingGraphConfig\(\)\}/);
  });

  it('is named in the Location row’s `why`, file names and all', () => {
    const why = locationWhy(
      readFileSync(
        join(REPOSITORY_ROOT, 'apps', 'mobile', 'src', 'android', 'data-safety.ts'),
        'utf8',
      ),
    );
    expect(why).toContain(
      'following roads on a drawn route requests the squares of a routing map the route crosses from the same host',
    );
    expect(why).toContain('whose names say which square');
    expect(why).toContain(
      'except for the routing map, whose file names say which square of it was read',
    );
  });

  it('is started by a module that holds no URL of its own, built in main.tsx from the configuration', () => {
    const read = (path: string): string =>
      stripComments(readFileSync(join(SOURCE_ROOT, path), 'utf8'));
    expect(read(join('routing', 'valhalla-browser-provider.ts'))).not.toMatch(/['"`]https?:/);
    const main = read('main.tsx');
    const builder = main.slice(
      main.indexOf('function buildRouting('),
      main.indexOf('function buildUpdateWatcher('),
    );
    expect(builder).toMatch(/const graph = browserRoutingGraphConfig\(\);/);
    expect(builder).toMatch(/readMapTilesChoice\(deviceStorage\(\)\)/);
  });
});

/**
 * **The check before a release tag knows what the app requests — #4830.**
 *
 * `apps/mobile/RELEASE.md` §8 has a person compare the paths Cloudflare kept
 * for the tile host with the paths the app asks for. It named one path after
 * the app had come to ask for more, so a correct release failed it. The table
 * it compares with is held here to the defaults a build with nothing
 * configured uses, and to every other URL on that host in the client's source.
 *
 * ⚠️ **What it cannot see**: a URL put together from pieces, and what
 * Cloudflare really kept. The second is why a person runs the query. The
 * routing graph's own files are such URLs, made inside `valhalla-browser`: the
 * rows for them are literals here, and `browser/routing.browser.spec.ts` holds
 * them to what the real engine asks for.
 */
describe('the check before a release tag knows the paths the app requests — #4830', () => {
  const REPOSITORY_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
  const release = readFileSync(join(REPOSITORY_ROOT, 'apps', 'mobile', 'RELEASE.md'), 'utf8');
  const start = release.indexOf('\n### Before every release tag');
  const check = start === -1 ? '' : release.slice(start, release.indexOf('\n### ', start + 1));
  /** The first cell of each row of the section's table whose first cell is a path. */
  const listed = [...check.matchAll(/^\| `(\/[^`]+)`/gm)].map((match) => match[1]!);

  const archive = new URL(readBasemapConfig({})!.archiveUrl);
  const terrain = new URL(readTerrainConfig({})!.archiveUrl);
  const manifest = new URL(readRoutingGraphConfig({})!.manifestUrl);
  const graph = new URL('.', manifest).pathname;

  it('lists exactly the files the defaults name, and the routing graph’s own', () => {
    expect(listed).toStrictEqual([
      archive.pathname,
      terrain.pathname,
      manifest.pathname,
      `${graph}config.json`,
      // `valhalla-browser` asks for `tiles/<level>/…/<id>.gph` beside the manifest.
      `${graph}tiles/2/…/<id>.gph`,
      `${graph}tiles/1/…/<id>.gph`,
      `${graph}tiles/0/…/<id>.gph`,
    ]);
  });

  it('lists every other URL on that host in the client’s source', () => {
    const named = scannable().flatMap((path) =>
      [...stripComments(readFileSync(path, 'utf8')).matchAll(/https:\/\/[^\s'"`]+/g)]
        .map((match) => match[0])
        .filter((url) => url.startsWith(`${archive.origin}/`))
        .map((url) => url.slice(archive.origin.length)),
    );
    // The three defaults at least, or the scan read nothing.
    expect(new Set(named).size).toBeGreaterThanOrEqual(3);
    expect(named.filter((path) => !listed.includes(path))).toStrictEqual([]);
  });

  it('gives a routing file’s square one size, everywhere it is given', () => {
    // Every mention, not one: two that disagree are what this is for (#4843).
    const sizes = (text: string): string[] =>
      normalised(text).match(/about [\d.]+ by [\d.]+ km/g) ?? [];
    const size = 'about 28 by 22 km';
    // The table's row and step 4.
    expect(sizes(check)).toStrictEqual([size, size]);
    // The three short places and the full section.
    expect(
      sizes(readFileSync(join(REPOSITORY_ROOT, 'docs', 'privacy-policy.md'), 'utf8')),
    ).toStrictEqual([size, size, size, size]);
    expect(
      sizes(
        locationWhy(
          readFileSync(
            join(REPOSITORY_ROOT, 'apps', 'mobile', 'src', 'android', 'data-safety.ts'),
            'utf8',
          ),
        ) ?? '',
      ),
    ).toStrictEqual([size]);
  });
});
