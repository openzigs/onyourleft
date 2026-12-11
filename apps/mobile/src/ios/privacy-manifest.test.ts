// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The app's privacy manifest, `apps/mobile/ios/App/App/PrivacyInfo.xcprivacy`
 * (#1775), read from the file Xcode copies into the app, and held to:
 *
 * - a required-reason API scan of every native source the app ships — the
 *   Swift under `apps/mobile/ios/`, every plugin `CapApp-SPM/Package.swift`
 *   names, and `@capacitor/ios` at the version the Swift package pins;
 * - `NSPrivacyTracking` false;
 * - the collected rows of the App Privacy label (`app-privacy.ts`, #1776), which
 *   `app-privacy.test.ts` ties to the Data Safety answers.
 *
 * ⚠️ What this cannot say: that the BUILT app carries the manifest. The `ios`
 * job of `rules.yml` reads it from the built `.app` (`tools/ios-ci.mjs
 * built-app`) and holds it to this file.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { APP_PRIVACY_LABEL, type AppPrivacyRow } from './app-privacy';
import {
  REQUIRED_REASON_CATEGORIES,
  accessedApiFaults,
  collectedDataFaults,
  exactPackageVersion,
  localPackagePaths,
  parsePlist,
  requiredReasonUses,
  trackingFaults,
  type PlistValue,
} from './privacy-manifest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const IOS = join(ROOT, 'apps', 'mobile', 'ios');
const SPM = join(IOS, 'App', 'CapApp-SPM');
const MANIFEST = join(IOS, 'App', 'App', 'PrivacyInfo.xcprivacy');
const CAPACITOR_IOS = join(ROOT, 'apps', 'mobile', 'node_modules', '@capacitor', 'ios');
const CAPACITOR_SWIFT_PM = 'https://github.com/ionic-team/capacitor-swift-pm.git';

/**
 * Trees that are not shipped native code: what `cap sync ios` and Xcode write
 * (the same trees `swift-network.test.ts` skips), a package's own tests, and a
 * package's own `node_modules`.
 */
const SKIPPED = new Set([
  'public',
  'capacitor-cordova-ios-plugins',
  'build',
  'DerivedData',
  'Pods',
  'Tests',
  'node_modules',
]);

const NATIVE = /\.(?:swift|m|mm|h|c|cc|cpp)$/;

function nativeFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (SKIPPED.has(entry.name)) return [];
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return nativeFiles(path);
    return NATIVE.test(entry.name) ? [path] : [];
  });
}

/** `file:line: category (api)` for each required-reason API in a tree's sources. */
function scan(directory: string): string[] {
  return nativeFiles(directory).flatMap((file) =>
    requiredReasonUses(readFileSync(file, 'utf8')).map(
      (use) => `${relative(ROOT, file)}:${String(use.line)}: ${use.category} (${use.api})`,
    ),
  );
}

const categoriesOf = (findings: readonly string[]): Set<string> =>
  new Set(findings.map((finding) => /: (\S+) \(/.exec(finding)?.[1] ?? finding));

const packageSwift = readFileSync(join(SPM, 'Package.swift'), 'utf8');
const plugins = localPackagePaths(packageSwift).map((path) => resolve(SPM, path));
const manifest = parsePlist(readFileSync(MANIFEST, 'utf8'));

/** The app's own code and the plugins compiled into its executable. */
const APP_SCAN = [IOS, ...plugins].flatMap(scan);

/**
 * What the scan found on 2026-11-29: nothing. A change that adds a use makes
 * this red, and the entry it needs here is the reviewed record of it, with
 * the category and reason declared in the manifest beside it.
 */
const RECORDED_APP_FINDINGS: readonly string[] = [];

describe('the privacy manifest — required-reason APIs', () => {
  it('scans the native sources it is meant to', () => {
    // A walk that found nothing would pass every case below.
    const files = [IOS, ...plugins].flatMap(nativeFiles).map((file) => relative(ROOT, file));
    expect(files).toContain('apps/mobile/ios/App/App/AppDelegate.swift');
    expect(plugins.map((path) => path.split('/node_modules/').at(-1))).toEqual([
      '@capacitor-community/bluetooth-le',
      '@capacitor/splash-screen',
    ]);
    for (const plugin of plugins) {
      expect(nativeFiles(plugin).length, plugin).toBeGreaterThan(0);
    }
    expect(files.some((file) => file.endsWith('BluetoothLe/Plugin.swift'))).toBe(true);
    expect(files.some((file) => file.endsWith('SplashScreenPlugin/SplashScreen.swift'))).toBe(true);
  });

  it('declares exactly the categories the app and its plugins use, each with a reason', () => {
    expect(APP_SCAN).toEqual(RECORDED_APP_FINDINGS);
    expect(accessedApiFaults(manifest, categoriesOf(APP_SCAN), true)).toEqual([]);
  });

  it('scans the Capacitor sources the shipped framework is built from', () => {
    // capacitor-swift-pm ships Capacitor as a binary built from @capacitor/ios
    // at the same version: scanning other sources would scan another build.
    const installed = JSON.parse(readFileSync(join(CAPACITOR_IOS, 'package.json'), 'utf8')) as {
      version: string;
    };
    expect(exactPackageVersion(packageSwift, CAPACITOR_SWIFT_PM)).toBe(installed.version);
  });

  it('finds each Capacitor framework’s use declared in that framework’s own manifest', () => {
    // Apple: an SDK's use is reported in the SDK's manifest; the app's cannot
    // stand in for it.
    for (const target of ['Capacitor/Capacitor', 'CapacitorCordova/CapacitorCordova']) {
      const directory = join(CAPACITOR_IOS, ...target.split('/'));
      expect(nativeFiles(directory).length, target).toBeGreaterThan(10);
      const own = join(directory, 'PrivacyInfo.xcprivacy');
      expect(existsSync(own), own).toBe(true);
      const findings = scan(directory);
      expect(findings, target).toEqual([]);
      expect(
        accessedApiFaults(parsePlist(readFileSync(own, 'utf8')), categoriesOf(findings), false),
      ).toEqual([]);
    }
  });
});

describe('the privacy manifest — tracking and collected data', () => {
  it('declares no tracking and no tracking domain', () => {
    expect(trackingFaults(manifest)).toEqual([]);
    expect((manifest as Record<string, PlistValue>)['NSPrivacyTracking']).toBe(false);
  });

  it('declares exactly the types, linkage and purposes of the App Privacy rows that are collected', () => {
    expect(collectedDataFaults(manifest, APP_PRIVACY_LABEL)).toEqual([]);
  });

  it('goes red when a collected row and the manifest part', () => {
    // A row that becomes collected: the manifest lacks its type.
    const more = APP_PRIVACY_LABEL.map((row) =>
      row.appleType === 'Product Interaction'
        ? { ...row, collected: true, linked: true, purposes: ['App Functionality' as const] }
        : row,
    );
    expect(collectedDataFaults(manifest, more)).toEqual([
      'NSPrivacyCollectedDataTypeProductInteraction is collected but not in the manifest',
    ]);
    // A row that stops being collected leaves a type the manifest still declares.
    const fewer = APP_PRIVACY_LABEL.map((row) =>
      row.appleType === 'Photos or Videos' ? { ...row, collected: false } : row,
    );
    expect(collectedDataFaults(manifest, fewer)).toEqual([
      'NSPrivacyCollectedDataTypePhotosorVideos is in the manifest but no collected row is it',
    ]);
    // A row the label answers Not Linked, which the manifest declares linked.
    const unlinked = APP_PRIVACY_LABEL.map((row) =>
      row.appleType === 'Coarse Location' ? { ...row, linked: false } : row,
    );
    expect(collectedDataFaults(manifest, unlinked)).toEqual([
      'NSPrivacyCollectedDataTypeCoarseLocation is declared linked true, and the label answers false',
    ]);
  });
});

// --- The functions, on synthetic input ------------------------------------------

describe('the scan', () => {
  it('finds each category, on its line', () => {
    const source = [
      'let a = try FileManager.default.attributesOfItem(atPath: p)[.modificationDate]',
      'let up = ProcessInfo.processInfo.systemUptime',
      'let free = try url.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])',
      'let modes = UITextInputMode.activeInputModes',
      'UserDefaults.standard.set(true, forKey: "seen")',
      'NSUserDefaults *d = [NSUserDefaults standardUserDefaults];',
      'struct stat s; stat(path, &s); s.st_mtime;',
      'uint64_t t = mach_absolute_time();',
      'statfs("/", &fs);',
      '@AppStorage("k") var k = 0',
    ].join('\n');
    expect(
      requiredReasonUses(source).map((use) => `${String(use.line)} ${use.category} ${use.api}`),
    ).toEqual([
      '1 NSPrivacyAccessedAPICategoryFileTimestamp modificationDate',
      '2 NSPrivacyAccessedAPICategorySystemBootTime systemUptime',
      '3 NSPrivacyAccessedAPICategoryDiskSpace volume capacity key',
      '4 NSPrivacyAccessedAPICategoryActiveKeyboards activeInputModes',
      '5 NSPrivacyAccessedAPICategoryUserDefaults UserDefaults',
      '6 NSPrivacyAccessedAPICategoryUserDefaults UserDefaults',
      '7 NSPrivacyAccessedAPICategoryFileTimestamp stat',
      '7 NSPrivacyAccessedAPICategoryFileTimestamp struct stat times',
      '8 NSPrivacyAccessedAPICategorySystemBootTime mach_absolute_time',
      '9 NSPrivacyAccessedAPICategoryDiskSpace statfs',
      '10 NSPrivacyAccessedAPICategoryUserDefaults @AppStorage',
    ]);
  });

  it('ignores a comment and what only looks like a use', () => {
    for (const clean of [
      '// UserDefaults are not used here',
      '/* systemUptime */ let x = 1',
      'let total = try fileUrl.resourceValues(forKeys: [.fileSizeKey]).fileSize',
      'static func make() {}',
      'let status = 0',
      'let state = Statistics()',
    ]) {
      expect(requiredReasonUses(clean), clean).toEqual([]);
    }
  });

  it('reads the plugin paths and the pinned version from Package.swift', () => {
    const swift = [
      '// .package(name: "Old", path: "../commented-out")',
      '.package(url: "https://example.invalid/x.git", exact: "1.2.3"),',
      '.package(name: "A", path: "../a"),',
      '.package(name: "B", path: "../b")',
    ].join('\n');
    expect(localPackagePaths(swift)).toEqual(['../a', '../b']);
    expect(exactPackageVersion(swift, 'https://example.invalid/x.git')).toBe('1.2.3');
    expect(exactPackageVersion(swift, 'https://example.invalid/y.git')).toBeNull();
  });
});

const plist = (body: string) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "x">\n<!-- a comment -->\n<plist version="1.0">${body}</plist>`;

describe('the property list reader', () => {
  it('reads what a manifest holds', () => {
    expect(
      parsePlist(
        plist(
          '<dict><key>a</key><true/><key>b</key><false/><key>c</key><array><string>x &amp; y</string><string/></array><key>d</key><integer>-4</integer><key>e</key><dict/><key>f</key><array/></dict>',
        ),
      ),
    ).toEqual({ a: true, b: false, c: ['x & y', ''], d: -4, e: {}, f: [] });
    // A comment between entries is passed over, as the one before <plist> is.
    expect(parsePlist(plist('<dict><!-- <key>x</key> --><key>a</key><true/></dict>'))).toEqual({
      a: true,
    });
  });

  it('throws on what it cannot read, rather than passing over it', () => {
    for (const bad of [
      plist('<dict><key>a</key><date>2026-01-01T00:00:00Z</date></dict>'),
      plist('<dict><key>a</key><true/><key>a</key><false/></dict>'),
      plist('<dict><string>no key</string></dict>'),
      plist('<dict><key>a</key><true/>'),
      plist('<array><string>x</string></array><array/>'),
      plist('<integer>four</integer>'),
      '<dict/>',
      plist('<dict><key>a</key>loose text</dict>'),
      plist('<dict/><!-- a comment never closed'),
    ]) {
      expect(() => parsePlist(bad), bad).toThrow(/^plist: /);
    }
  });
});

const declaring = (...entries: unknown[]): PlistValue =>
  ({ NSPrivacyAccessedAPITypes: entries }) as unknown as PlistValue;

describe('the accessed-API check', () => {
  const USER_DEFAULTS = 'NSPrivacyAccessedAPICategoryUserDefaults';
  const found = new Set([USER_DEFAULTS]);

  it('passes a found category declared with one of its reasons', () => {
    expect(
      accessedApiFaults(
        declaring({
          NSPrivacyAccessedAPIType: USER_DEFAULTS,
          NSPrivacyAccessedAPITypeReasons: ['CA92.1'],
        }),
        found,
        true,
      ),
    ).toEqual([]);
  });

  it('fails a found category not declared', () => {
    expect(accessedApiFaults(declaring(), found, false)).toEqual([
      `${USER_DEFAULTS} is used but not declared`,
    ]);
  });

  it('fails a missing reason, another category’s reason, and a doubled category', () => {
    expect(
      accessedApiFaults(
        declaring(
          { NSPrivacyAccessedAPIType: USER_DEFAULTS, NSPrivacyAccessedAPITypeReasons: [] },
          { NSPrivacyAccessedAPIType: USER_DEFAULTS, NSPrivacyAccessedAPITypeReasons: ['35F9.1'] },
        ),
        found,
        false,
      ),
    ).toEqual([
      `${USER_DEFAULTS} gives no reason code`,
      `${USER_DEFAULTS} is declared twice`,
      `${USER_DEFAULTS} gives "35F9.1", not one of Apple's codes for it`,
    ]);
  });

  it('fails an unknown category, and, when exact, a declared one nothing uses', () => {
    expect(
      accessedApiFaults(declaring({ NSPrivacyAccessedAPIType: 'Keychain' }), new Set(), false),
    ).toHaveLength(1);
    const unused = declaring({
      NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace',
      NSPrivacyAccessedAPITypeReasons: ['E174.1'],
    });
    expect(accessedApiFaults(unused, new Set(), false)).toEqual([]);
    expect(accessedApiFaults(unused, new Set(), true)).toEqual([
      'NSPrivacyAccessedAPICategoryDiskSpace is declared but no scanned source uses it',
    ]);
  });

  it('knows every reason code by its own category only', () => {
    const all = Object.values(REQUIRED_REASON_CATEGORIES).flatMap(({ reasons }) => reasons);
    expect(new Set(all).size).toBe(all.length);
    expect(Object.keys(REQUIRED_REASON_CATEGORIES)).toHaveLength(5);
  });
});

describe('the tracking check', () => {
  it('fails tracking on, a missing answer, and a tracking domain', () => {
    expect(trackingFaults({ NSPrivacyTracking: false, NSPrivacyTrackingDomains: [] })).toEqual([]);
    expect(trackingFaults({ NSPrivacyTracking: true })).toHaveLength(1);
    expect(trackingFaults({})).toHaveLength(1);
    expect(
      trackingFaults({ NSPrivacyTracking: false, NSPrivacyTrackingDomains: ['t.example.invalid'] }),
    ).toHaveLength(1);
  });
});

describe('the collected-data check', () => {
  const FITNESS = 'NSPrivacyCollectedDataTypeFitness';
  const APP_FUNCTIONALITY = 'NSPrivacyCollectedDataTypePurposeAppFunctionality';
  type Row = Pick<AppPrivacyRow, 'appleType' | 'collected' | 'linked' | 'purposes'>;
  const row = (change: Partial<Row> = {}): Row => ({
    appleType: 'Fitness',
    collected: true,
    linked: true,
    purposes: ['App Functionality'],
    ...change,
  });
  const rows = [row()];
  const entry = (change: Record<string, unknown> = {}) => ({
    NSPrivacyCollectedDataType: FITNESS,
    NSPrivacyCollectedDataTypeLinked: true,
    NSPrivacyCollectedDataTypeTracking: false,
    NSPrivacyCollectedDataTypePurposes: [APP_FUNCTIONALITY],
    ...change,
  });
  const collecting = (...entries: unknown[]): PlistValue =>
    ({ NSPrivacyCollectedDataTypes: entries }) as unknown as PlistValue;

  it('passes a collected row and its type', () => {
    expect(collectedDataFaults(collecting(entry()), rows)).toEqual([]);
  });

  it('fails a type in one but not the other', () => {
    expect(collectedDataFaults(collecting(), rows)).toEqual([
      `${FITNESS} is collected but not in the manifest`,
    ]);
    expect(collectedDataFaults(collecting(entry()), [row({ collected: false })])).toEqual([
      `${FITNESS} is in the manifest but no collected row is it`,
    ]);
  });

  it('fails a linkage the label does not give, and takes a type as linked if any row of it is', () => {
    expect(collectedDataFaults(collecting(entry()), [row({ linked: false })])).toEqual([
      `${FITNESS} is declared linked true, and the label answers false`,
    ]);
    expect(
      collectedDataFaults(collecting(entry({ NSPrivacyCollectedDataTypeLinked: false })), rows),
    ).toEqual([`${FITNESS} is declared linked false, and the label answers true`]);
    expect(collectedDataFaults(collecting(entry()), [row({ linked: false }), row()])).toEqual([]);
  });

  it('fails purposes the label does not give, and takes the purposes of every row of a type', () => {
    expect(collectedDataFaults(collecting(entry()), [row({ purposes: ['Analytics'] })])).toEqual([
      `${FITNESS} gives purposes ${APP_FUNCTIONALITY}, and the label answers NSPrivacyCollectedDataTypePurposeAnalytics`,
    ]);
    expect(
      collectedDataFaults(collecting(entry()), [row(), row({ purposes: ['Analytics'] })]),
    ).toHaveLength(1);
  });

  it('fails tracking, no purpose, a foreign purpose, and no linkage', () => {
    expect(
      collectedDataFaults(collecting(entry({ NSPrivacyCollectedDataTypeTracking: true })), rows),
    ).toEqual([`${FITNESS} is not declared NSPrivacyCollectedDataTypeTracking false`]);
    expect(
      collectedDataFaults(collecting(entry({ NSPrivacyCollectedDataTypePurposes: [] })), rows),
    ).toEqual([
      `${FITNESS} gives no purpose`,
      `${FITNESS} gives purposes , and the label answers ${APP_FUNCTIONALITY}`,
    ]);
    expect(
      collectedDataFaults(
        collecting(
          entry({ NSPrivacyCollectedDataTypePurposes: [APP_FUNCTIONALITY, 'Account management'] }),
        ),
        rows,
      ),
    ).toEqual([
      `${FITNESS} gives "Account management", not one of Apple's purposes`,
      `${FITNESS} gives purposes Account management, ${APP_FUNCTIONALITY}, and the label answers ${APP_FUNCTIONALITY}`,
    ]);
    expect(
      collectedDataFaults(collecting(entry({ NSPrivacyCollectedDataTypeLinked: undefined })), rows),
    ).toEqual([`${FITNESS} does not say whether it is linked to the rider`]);
  });

  it('fails an unknown type and a doubled one', () => {
    expect(
      collectedDataFaults(
        collecting(entry(), entry(), entry({ NSPrivacyCollectedDataType: 'Fitness' })),
        rows,
      ),
    ).toEqual([
      `${FITNESS} is declared twice`,
      expect.stringContaining('names no known data type'),
    ]);
  });
});
