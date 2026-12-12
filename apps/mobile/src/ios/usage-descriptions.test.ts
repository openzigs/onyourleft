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
  typeScriptCode,
  usedResources,
  WEB_WORDS,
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
 * Each workspace package's directory, by its `name`: the globs
 * `pnpm-workspace.yaml` lists under `packages:`, each a `<dir>/*`.
 */
function workspacePackages(): Map<string, string> {
  const yaml = readFileSync(join(ROOT, 'pnpm-workspace.yaml'), 'utf8');
  const list = /^packages:\n((?:\s+-\s+.+\n)+)/m.exec(yaml)?.[1] ?? '';
  const globs = [...list.matchAll(/-\s+'?([^'\n]+?)\/\*'?\s*$/gm)].map((match) => match[1] ?? '');
  if (globs.length === 0) throw new Error('pnpm-workspace.yaml lists no packages/* glob');
  const packages = new Map<string, string>();
  for (const glob of globs) {
    for (const entry of readdirSync(join(ROOT, glob), { withFileTypes: true })) {
      const manifest = join(ROOT, glob, entry.name, 'package.json');
      if (!entry.isDirectory() || !existsSync(manifest)) continue;
      const { name } = JSON.parse(readFileSync(manifest, 'utf8')) as { name: string };
      packages.set(name, join(ROOT, glob, entry.name));
    }
  }
  return packages;
}

/**
 * The workspace sources the client bundles: the `src` of each `@onyourleft/*`
 * in `apps/web`'s `dependencies`, found where the workspace puts it. One that
 * resolves to nothing throws: a filter that dropped it would hide a use.
 */
const WORKSPACE = workspacePackages();
const PACKAGE_SRCS = Object.keys(
  (
    JSON.parse(readFileSync(join(ROOT, 'apps', 'web', 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    }
  ).dependencies,
)
  .filter((name) => name.startsWith('@onyourleft/'))
  .map((name) => {
    const directory = WORKSPACE.get(name);
    const src = directory === undefined ? undefined : join(directory, 'src');
    if (src === undefined || !existsSync(src)) {
      throw new Error(`${name}, a dependency of apps/web, resolves to no workspace src`);
    }
    return src;
  });
/**
 * `apps/mobile/src/ios` is this check and its siblings: Node-side tests of the
 * Xcode project that no `exports` entry of `@onyourleft/mobile` reaches, and
 * whose pattern tables would read as uses.
 */
const NODE_ONLY = join(ROOT, 'apps', 'mobile', 'src', 'ios');
const WEB_FILES = [WEB_SRC, ...PACKAGE_SRCS]
  .flatMap((directory) => walk(directory, WEB))
  .filter((file) => dirname(file) !== NODE_ONLY);

/** `resource → the first place found`, over `files` of one kind. */
function scan(files: readonly string[], kind: SourceKind): Map<string, string> {
  const found = new Map<string, string>();
  for (const file of files) {
    for (const use of usedResources(readFileSync(file, 'utf8'), kind, file)) {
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

/**
 * The whole-tree scans, run once as the file loads and read by every case
 * below: two cases each scanning ~2,600 files ran past Vitest's 5 s per-case
 * limit on a loaded CI runner (#3995).
 */
const NATIVE_USED = scan(NATIVE_FILES, 'native');
const WEB_USED = scan(WEB_FILES, 'web');

/**
 * The resources the app reaches where the text scan cannot see, each with the
 * file and the code that reaches it. The local network: the side camera's
 * picture goes to the rider's own computer at a LAN address through
 * `CapacitorHttp`, a `URLSession` request iOS asks about (#1774), and nothing
 * in the code names the address's kind.
 */
const UNSCANNED: Readonly<Record<string, { file: string; use: RegExp }>> = {
  localNetwork: { file: 'apps/mobile/src/http/analysis-http.ts', use: /\bhttp\.request\(/ },
};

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
    // `@onyourleft/mobile` is an app, not a package: found where the workspace puts it.
    expect(web).toContain('apps/mobile/src/camera/camera.ts');
  });

  it('resolves every workspace dependency of the client to its real directory', () => {
    expect(WORKSPACE.get('@onyourleft/mobile')).toBe(join(ROOT, 'apps', 'mobile'));
    expect(WORKSPACE.get('@onyourleft/sensors')).toBe(join(ROOT, 'packages', 'sensors'));
    expect(PACKAGE_SRCS).toContain(join(ROOT, 'apps', 'mobile', 'src'));
  });

  it('sees the code of a real file a Swift comment stripper blanked', () => {
    // `application/*+xml` in a JSDoc at :191 hid the rest of this file from
    // the Swift lexer, `safeFileStem` near its end included.
    const path = join(WEB_SRC, 'transfer', 'export-activity.ts');
    const source = readFileSync(path, 'utf8');
    expect(source).toContain('application/*+xml');
    expect(typeScriptCode(source, path)).toContain('export function safeFileStem(');
  });

  it('finds what the app uses on 2026-12-08: Bluetooth natively, the camera through WebKit', () => {
    // A change that reaches a new resource turns this red, and the entry it
    // needs here is the reviewed record of it, with its key in Info.plist.
    expect([...NATIVE_USED.keys()].sort()).toEqual(['bluetooth']);
    expect([...WEB_USED.keys()].sort()).toEqual(['camera']);
  });

  it('still reaches each resource the scan cannot see, where it says', () => {
    // An entry whose use has gone would keep a usage description alive.
    for (const { file, use } of Object.values(UNSCANNED)) {
      const path = join(ROOT, file);
      expect(typeScriptCode(readFileSync(path, 'utf8'), path), file).toMatch(use);
    }
  });

  it('declares a usage description for each, and for nothing else', () => {
    const used = new Set([...NATIVE_USED.keys(), ...WEB_USED.keys(), ...Object.keys(UNSCANNED)]);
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

  // Each probe hid a later use from the Swift comment stripper (#3989).
  it.each([
    ["export const ACCEPT = 'image/*';"],
    ['/** Reads any image/* file. */'],
    ['/** Saves as application/*+xml. */'],
    ['const re = /a\\/*/;'],
    ['const t = `a/* ${1}`;'],
  ])('finds a use after %s', (before) => {
    const source = `${before}\nexport function where(): void {\n  navigator.geolocation.watchPosition(() => undefined);\n}\n/** A later comment. */\n`;
    expect(usedResources(source, 'web')).toEqual([{ resource: 'location', line: 3 }]);
  });

  it('names a skip word in every alternative of every web pattern', () => {
    // A web source naming no word is not parsed: an alternative without one
    // would let the scan skip a file that reaches it.
    for (const { web } of Object.values(PROTECTED_RESOURCES)) {
      for (const alternative of web?.source.split('|') ?? []) {
        expect(
          WEB_WORDS.some((word) => alternative.includes(word)),
          alternative,
        ).toBe(true);
      }
    }
  });

  it('keeps each line where it was, and reads no use in a comment', () => {
    const source =
      '/* navigator.geolocation\n * .watchPosition */\n// getUserMedia(\nconst s = "// not a comment";\nnavigator.geolocation.getCurrentPosition(f);\n';
    expect(usedResources(source, 'web')).toEqual([{ resource: 'location', line: 5 }]);
    expect(typeScriptCode(source).split('\n')[3]).toBe('const s = "// not a comment";');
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
