// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `ios/App/App/Info.plist`'s usage descriptions, held to what the app's code
 * reaches (`usage-descriptions.ts`) — App Review's rejection of 2026-12-08.
 *
 * The scan reads the native sources `privacy-manifest.test.ts` reads (the app's
 * Swift, each plugin `Package.swift` names, and `@capacitor/ios`'s two
 * frameworks) and the web client the WebView runs, `apps/web/src` and the
 * `packages/*` it depends on. They are read as text, not imported.
 *
 * ⚠️ The built `.app`'s copy of the strings is `tools/ios-ci.mjs built-app`'s
 * to read; this holds the source file Xcode copies.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { localPackagePaths, parsePlist } from './privacy-manifest';
import {
  KNOWN_USAGE_KEYS,
  PROTECTED_RESOURCES,
  usageDescriptionFaults,
  usedResources,
  type SourceKind,
} from './usage-descriptions';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const IOS = join(ROOT, 'apps', 'mobile', 'ios');
const SPM = join(IOS, 'App', 'CapApp-SPM');
const INFO_PLIST = join(IOS, 'App', 'App', 'Info.plist');
const CAPACITOR_IOS = join(ROOT, 'apps', 'mobile', 'node_modules', '@capacitor', 'ios');
const WEB_SRC = join(ROOT, 'apps', 'web', 'src');

/** The trees `privacy-manifest.test.ts` skips: generated, tests, dependencies. */
const SKIPPED = new Set([
  'public',
  'capacitor-cordova-ios-plugins',
  'build',
  'DerivedData',
  'Pods',
  'Tests',
  'node_modules',
]);

function walk(directory: string, wanted: RegExp): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (SKIPPED.has(entry.name)) return [];
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return walk(path, wanted);
    return wanted.test(entry.name) ? [path] : [];
  });
}

const NATIVE = /\.(?:swift|m|mm|h)$/;
const WEB = /^(?!.*\.test\.tsx?$)(?!.*testing\.tsx?$).*\.tsx?$/;

const plugins = localPackagePaths(readFileSync(join(SPM, 'Package.swift'), 'utf8')).map((path) =>
  resolve(SPM, path),
);
const NATIVE_FILES = [
  IOS,
  ...plugins,
  join(CAPACITOR_IOS, 'Capacitor', 'Capacitor'),
  join(CAPACITOR_IOS, 'CapacitorCordova', 'CapacitorCordova'),
].flatMap((directory) => walk(directory, NATIVE));
/**
 * The `packages/*` sources the client bundles: each `@onyourleft/<name>` in
 * `apps/web`'s `dependencies` that is a package of this repository.
 */
const PACKAGE_SRCS = Object.keys(
  (
    JSON.parse(readFileSync(join(ROOT, 'apps', 'web', 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    }
  ).dependencies,
)
  .flatMap((name) => /^@onyourleft\/(.+)$/.exec(name)?.[1] ?? [])
  .map((name) => join(ROOT, 'packages', name, 'src'))
  .filter((directory) => existsSync(directory));
const WEB_FILES = [WEB_SRC, ...PACKAGE_SRCS].flatMap((directory) => walk(directory, WEB));

/** `resource → the first place found`, over `files` of one kind. */
function scan(files: readonly string[], kind: SourceKind): Map<string, string> {
  const found = new Map<string, string>();
  for (const file of files) {
    for (const use of usedResources(readFileSync(file, 'utf8'), kind)) {
      if (!found.has(use.resource)) {
        found.set(use.resource, `${relative(ROOT, file)}:${String(use.line)}`);
      }
    }
  }
  return found;
}

/** Each `…UsageDescription` key in `plist` that {@link KNOWN_USAGE_KEYS} does not hold. */
function unknownUsageKeys(plist: Readonly<Record<string, unknown>>): string[] {
  return Object.keys(plist).filter(
    (key) => /UsageDescription$/.test(key) && !KNOWN_USAGE_KEYS.includes(key),
  );
}

const info = parsePlist(readFileSync(INFO_PLIST, 'utf8')) as Record<string, unknown>;

describe('Info.plist usage descriptions — what the app reaches', () => {
  it('scans the sources it is meant to', () => {
    // A walk that found nothing would pass every case below.
    const files = NATIVE_FILES.map((file) => relative(ROOT, file));
    expect(files).toContain('apps/mobile/ios/App/App/RideRestorationCentral.swift');
    expect(files.some((file) => file.endsWith('BluetoothLe/DeviceManager.swift'))).toBe(true);
    expect(files.some((file) => file.endsWith('Capacitor/CAPBridgeViewController.swift'))).toBe(
      true,
    );
    const web = WEB_FILES.map((file) => relative(ROOT, file));
    expect(web).toContain('apps/web/src/camera/browser-camera.ts');
    // The packages the client bundles run in the WebView too.
    expect(web.some((file) => file.startsWith('packages/sensors/src/'))).toBe(true);
    expect(web.some((file) => file.startsWith('packages/store/src/'))).toBe(true);
  });

  it('finds what the app uses on 2026-12-08: Bluetooth natively, the camera through WebKit', () => {
    // A change that reaches a new resource turns this red, and the entry it
    // needs here is the reviewed record of it, with its key in Info.plist.
    expect([...scan(NATIVE_FILES, 'native').keys()].sort()).toEqual(['bluetooth']);
    expect([...scan(WEB_FILES, 'web').keys()].sort()).toEqual(['camera']);
  });

  it('declares a usage description for each, and for nothing else', () => {
    const used = new Set([
      ...scan(NATIVE_FILES, 'native').keys(),
      ...scan(WEB_FILES, 'web').keys(),
    ]);
    expect(usageDescriptionFaults(info, used)).toEqual([]);
    // A key this table does not know would escape the "nothing else" half.
    expect(unknownUsageKeys(info)).toEqual([]);
  });

  it('counts every usage key as one to know, NS-prefixed or not', () => {
    expect(
      unknownUsageKeys({
        NSCameraUsageDescription: 'a',
        NFCReaderUsageDescription: 'b',
        NSFaceIDUsageDescription: 'c',
        CFBundleName: 'd',
      }),
    ).toEqual(['NFCReaderUsageDescription', 'NSFaceIDUsageDescription']);
  });
});

describe('usedResources', () => {
  it('finds a native use, and not one in a comment', () => {
    expect(usedResources('let m = CBCentralManager(delegate: d, queue: nil)', 'native')).toEqual([
      { resource: 'bluetooth', line: 1 },
    ]);
    expect(usedResources('// CBCentralManager(delegate: d, queue: nil)', 'native')).toEqual([]);
    expect(usedResources('\nAVCaptureDevice.requestAccess(for: .video)', 'native')).toEqual([
      { resource: 'camera', line: 2 },
    ]);
    expect(usedResources('let s = CLLocationManager()', 'native')).toEqual([
      { resource: 'location', line: 1 },
    ]);
  });

  it('finds the microphone in a getUserMedia call whose audio is not false', () => {
    const call = (audio: string): string =>
      `await navigator.mediaDevices.getUserMedia({ video: true, audio: ${audio} });`;
    expect(usedResources(call('false'), 'web').map((use) => use.resource)).toEqual(['camera']);
    expect(usedResources(call('true'), 'web').map((use) => use.resource)).toEqual([
      'camera',
      'microphone',
    ]);
    // `audio:` in a file that captures nothing is somebody's game sound.
    expect(usedResources('const options = { audio: true };', 'web')).toEqual([]);
  });

  it('finds location and speech in the client', () => {
    expect(usedResources('navigator.geolocation.watchPosition(f)', 'web')[0]?.resource).toBe(
      'location',
    );
    expect(usedResources('new webkitSpeechRecognition()', 'web')[0]?.resource).toBe('speech');
  });
});

describe('usageDescriptionFaults', () => {
  const strings = { NSCameraUsageDescription: 'Used for a reason.' };

  it('refuses a used resource with no key, or an empty one', () => {
    expect(usageDescriptionFaults({}, new Set(['camera']))).toEqual([
      'camera is used and NSCameraUsageDescription is missing',
    ]);
    expect(usageDescriptionFaults({ NSCameraUsageDescription: ' ' }, new Set(['camera']))).toEqual([
      'camera is used and NSCameraUsageDescription is empty',
    ]);
  });

  it('refuses a key for a resource nothing uses', () => {
    expect(usageDescriptionFaults(strings, new Set())).toEqual([
      'NSCameraUsageDescription is declared and nothing in the app uses camera',
    ]);
  });

  it('passes a key for each resource used', () => {
    expect(usageDescriptionFaults(strings, new Set(['camera']))).toEqual([]);
  });

  it('knows every key of every resource', () => {
    expect(KNOWN_USAGE_KEYS).toContain('NSMicrophoneUsageDescription');
    expect(KNOWN_USAGE_KEYS.length).toBe(
      Object.values(PROTECTED_RESOURCES).reduce((sum, { keys }) => sum + keys.length, 0),
    );
  });
});
