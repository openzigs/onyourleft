// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **Every protected resource the iOS app can reach has its usage description,
 * and no usage description is declared for one it cannot** — App Review's
 * rejection of 2026-12-08 (guidelines 2.1(a) and 5.1.1(ii)).
 *
 * iOS ends an app the moment it touches a protected resource — the camera, the
 * microphone, location, Bluetooth, the photo library and the rest — without
 * the matching `NS…UsageDescription` in `Info.plist` (a `TCC` abort). App
 * Review hit exactly that: a file input offered *Take Photo or Video*, filming
 * asked for the microphone, and the app had no microphone string. A key the
 * app does not need is the other half: guideline 5.1.1 asks an app to request
 * only what it uses, and each string is a promise to the rider.
 *
 * {@link usedResources} is a text scan, deliberately wide, as `swift-network.ts`
 * and `privacy-manifest.ts` are: it names an API in code with the comments
 * removed, by Swift's rules for Swift and TypeScript's own parser for the web
 * client ({@link typeScriptCode}), and does not decide whether a use is
 * reachable. It reads two kinds of source:
 *
 * - **native**: Swift and Objective-C — the app's own, each plugin
 *   `CapApp-SPM/Package.swift` names, and `@capacitor/ios`;
 * - **web**: `apps/web/src` and the `src` of each `packages/*` it depends on,
 *   which the WebView runs. WebKit asks iOS on the page's behalf, so
 *   `getUserMedia` with video needs the camera string just as
 *   `AVCaptureDevice` would.
 *
 * {@link usageDescriptionFaults} then holds `Info.plist` to exactly the keys
 * the scan found.
 *
 * ⚠️ **What it cannot see.** A file input's picker is WebKit's, not this
 * client's code: whether one offers the camera is `apps/web/src/support/
 * file-accept.test.ts`'s check, which refuses any that would. A request made
 * through a binary framework, or a local-network connection opened by
 * `fetch` to a LAN address (the iOS app offers no instance, `offered.ts`), is
 * outside a text scan too. The microphone is found only from constraints in
 * the same file as the `getUserMedia` call: `audio: true` built in another
 * module and passed in is not seen.
 */

import ts from 'typescript';

import { swiftCode } from './swift-network';

/** Which side of the bridge a source is on. */
export type SourceKind = 'native' | 'web';

/** One protected resource: its Info.plist keys and the code that reaches it. */
export interface ProtectedResource {
  /** The keys iOS requires once the resource is used. */
  readonly keys: readonly string[];
  /** Swift or Objective-C that reaches it. */
  readonly native: RegExp;
  /** Client code, run in the WebView, that makes WebKit reach it. */
  readonly web?: RegExp;
}

/**
 * The resources iOS guards with a usage description, as Apple's
 * *Protected resources* list names them, each with the APIs that reach it.
 *
 * Any `getUserMedia` call counts as the camera (wide: the client's only call
 * asks for video), and it reaches the microphone when its constraints ask for
 * audio: an `audio:` not followed by `false`, in a file that calls it.
 */
export const PROTECTED_RESOURCES: Readonly<Record<string, ProtectedResource>> = {
  bluetooth: {
    keys: ['NSBluetoothAlwaysUsageDescription'],
    // No web pattern: WebKit has no Web Bluetooth, so the client reaches
    // Bluetooth on iOS only through the native plugin (`web-bluetooth.md`).
    native: /\bCB(?:Central|Peripheral)Manager\s*\(/,
  },
  camera: {
    keys: ['NSCameraUsageDescription'],
    native: /\bAVCaptureDevice\b|\bUIImagePickerController\b|\bAVCaptureSession\b/,
    web: /\bgetUserMedia\s*\(/,
  },
  microphone: {
    keys: ['NSMicrophoneUsageDescription'],
    native:
      /\brequestRecordPermission\b|\bAVAudioRecorder\b|\bAVAudioApplication\b|\.record\b\s*[,)]/,
    web: /\baudio\s*:(?!\s*false\b)|\bgetDisplayMedia\b|\bMediaRecorder\b/,
  },
  location: {
    keys: ['NSLocationWhenInUseUsageDescription'],
    native: /\bCLLocationManager\s*\(|\bCLBackgroundActivitySession\b/,
    web: /\bnavigator\.geolocation\b|\bgetCurrentPosition\b|\bwatchPosition\b/,
  },
  photoLibrary: {
    keys: ['NSPhotoLibraryUsageDescription'],
    native: /\bPHPhotoLibrary\b|\bPHAsset\.fetch/,
  },
  photoLibraryAdd: {
    keys: ['NSPhotoLibraryAddUsageDescription'],
    native: /\bUIImageWriteToSavedPhotosAlbum\b|\bPHAssetCreationRequest\b/,
  },
  localNetwork: {
    keys: ['NSLocalNetworkUsageDescription'],
    native: /\bNWBrowser\b|\bNetServiceBrowser\b|\bNWListener\b/,
  },
  motion: {
    keys: ['NSMotionUsageDescription'],
    native: /\bCMMotionActivityManager\b|\bCMPedometer\b|\bCMAltimeter\b/,
  },
  health: {
    keys: ['NSHealthShareUsageDescription', 'NSHealthUpdateUsageDescription'],
    native: /\bHKHealthStore\b/,
  },
  contacts: {
    keys: ['NSContactsUsageDescription'],
    native: /\bCNContactStore\b/,
  },
  calendars: {
    keys: ['NSCalendarsFullAccessUsageDescription'],
    native: /\bEKEventStore\b/,
  },
  speech: {
    keys: ['NSSpeechRecognitionUsageDescription'],
    native: /\bSFSpeechRecognizer\b/,
    web: /\b(?:webkit)?SpeechRecognition\b/,
  },
  tracking: {
    keys: ['NSUserTrackingUsageDescription'],
    native: /\bATTrackingManager\b/,
  },
};

/** Every usage-description key {@link PROTECTED_RESOURCES} knows. */
export const KNOWN_USAGE_KEYS: readonly string[] = Object.values(PROTECTED_RESOURCES).flatMap(
  (resource) => resource.keys,
);

/**
 * A word every match of every {@link ProtectedResource.web} pattern contains.
 *
 * {@link typeScriptCode} only turns characters other than line breaks into
 * spaces, so a word in its output is in the source at the same place: a web
 * source that names none of these cannot match a pattern, and
 * {@link usedResources} skips parsing it. Most of the client names none, which
 * keeps the whole-tree scan of the WebView's ~2,600 files short (#3995).
 */
export const WEB_WORDS: readonly string[] = [
  'getUserMedia',
  'audio',
  'getDisplayMedia',
  'MediaRecorder',
  'geolocation',
  'getCurrentPosition',
  'watchPosition',
  'SpeechRecognition',
];

/** One use the scan found. */
export interface ResourceUse {
  readonly resource: string;
  readonly line: number;
}

/**
 * `source`, TypeScript or TSX, with every comment blanked and each line break
 * kept, so a line number still points at the source.
 *
 * The literals are read from TypeScript's own syntax tree, not by a lexer of
 * another language: the Swift one ({@link swiftCode}) nests block comments and
 * knows no `'…'` string, so a `'image/*'` or a JSDoc naming
 * `application/*+xml` would blank the code after it up to a later `*\/`
 * (#3989). Outside a string, template, regular expression or JSX text, a `//`
 * or a `/*` can only open a comment.
 */
export function typeScriptCode(source: string, fileName = 'source.tsx'): string {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, false);
  const literals = new Map<number, number>();
  const visit = (node: ts.Node): void => {
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateLiteralToken(node) ||
      ts.isRegularExpressionLiteral(node) ||
      ts.isJsxText(node)
    ) {
      literals.set(node.getStart(file), node.end);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  let out = '';
  let at = 0;
  const blank = (end: number): void => {
    out += source.slice(at, end).replace(/[^\r\n]/g, ' ');
    at = end;
  };
  while (at < source.length) {
    const literalEnd = literals.get(at);
    if (literalEnd !== undefined && literalEnd > at) {
      out += source.slice(at, literalEnd);
      at = literalEnd;
    } else if (source.startsWith('//', at)) {
      const end = source.indexOf('\n', at);
      blank(end === -1 ? source.length : end);
    } else if (source.startsWith('/*', at)) {
      const end = source.indexOf('*/', at + 2);
      blank(end === -1 ? source.length : end + 2);
    } else {
      out += source[at] ?? '';
      at += 1;
    }
  }
  return out;
}

/**
 * Each protected resource `source` reaches, by line, with comments removed:
 * Swift's for a native source, TypeScript's for a web one (`fileName` says
 * whether it is TSX). A web file reaches the camera or the microphone only if
 * it calls `getUserMedia` (or records), so the `audio:` and `video:` reads are
 * confined to such a file. A web source naming none of {@link WEB_WORDS} is
 * not parsed.
 */
export function usedResources(
  source: string,
  kind: SourceKind,
  fileName = 'source.tsx',
): ResourceUse[] {
  if (kind === 'web' && !WEB_WORDS.some((word) => source.includes(word))) return [];
  const code = kind === 'native' ? swiftCode(source) : typeScriptCode(source, fileName);
  const capturesMedia = kind === 'web' && /\bgetUserMedia\s*\(|\bgetDisplayMedia\b/.test(code);
  const uses: ResourceUse[] = [];
  code.split('\n').forEach((text, index) => {
    for (const [resource, { native, web }] of Object.entries(PROTECTED_RESOURCES)) {
      const pattern = kind === 'native' ? native : web;
      if (pattern === undefined) continue;
      if (kind === 'web' && resource === 'microphone' && !capturesMedia) continue;
      if (pattern.test(text)) uses.push({ resource, line: index + 1 });
    }
  });
  return uses;
}

/**
 * Every way `info` (the source Info.plist, parsed) differs from what `used`
 * needs: a used resource with a key missing or empty, and a known key declared
 * for a resource nothing uses.
 */
export function usageDescriptionFaults(
  info: Readonly<Record<string, unknown>>,
  used: ReadonlySet<string>,
): string[] {
  const faults: string[] = [];
  for (const [resource, { keys }] of Object.entries(PROTECTED_RESOURCES)) {
    for (const key of keys) {
      const value = info[key];
      const declared = typeof value === 'string' && value.trim() !== '';
      if (used.has(resource) && !declared) {
        faults.push(
          `${resource} is used and ${key} is ${value === undefined ? 'missing' : 'empty'}`,
        );
      }
      if (!used.has(resource) && value !== undefined) {
        faults.push(`${key} is declared and nothing in the app uses ${resource}`);
      }
    }
  }
  return faults;
}
