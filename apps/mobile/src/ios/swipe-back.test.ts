// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The iOS web view has no edge swipe-back gesture, and stays without one — #3238.
 *
 * Android's back is a press `MainActivity` hands the page, and the page
 * decides it (`apps/web/src/shell/android-back.ts`); its rule 1 is that while
 * a ride is on the press is consumed, so it never ends, pauses or leaves the
 * ride. WebKit's own back gesture is not a press the page is asked about: it
 * is `WKWebView.allowsBackForwardNavigationGestures`, a history traversal the
 * web view starts by itself. It is off unless something turns it on, and
 * nothing does — not this app's Swift, not the two plugins compiled into it,
 * and not the Capacitor sources the shipped framework is built from. So the
 * iOS app's only ways off a screen are the ones on it
 * (`apps/web/src/shell/ios-no-back.test.tsx` walks every route for them).
 *
 * ⚠️ **Turning the gesture on is a red test here, deliberately.** A swipe
 * mid-ride is a history traversal under the ride, and `ride-leave.ts` takes
 * one only on the trainer game's stage: on the Ride screen, mid-recording, it
 * would move the rider off the screen. A pull request that wants the gesture
 * brings a test that it obeys `android-back.ts` rule 1 on every screen, and an
 * entry in {@link ALLOWED} beside it.
 *
 * What it cannot see: a binary framework other than Capacitor's, and a device.
 * That every screen can be left on the owner's iPad is a check there.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { exactPackageVersion, localPackagePaths } from './privacy-manifest';
import { swiftCode } from './swift-network';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const IOS = join(ROOT, 'apps', 'mobile', 'ios');
const SPM = join(IOS, 'App', 'CapApp-SPM');
const CAPACITOR_IOS = join(ROOT, 'apps', 'mobile', 'node_modules', '@capacitor', 'ios');
const CAPACITOR_SWIFT_PM = 'https://github.com/ionic-team/capacitor-swift-pm.git';

/** The property, and Objective-C's setter for it (`setAllowsBackForward…:`). */
const GESTURE = /[Aa]llowsBackForwardNavigationGestures\b/;

/** Trees that are not shipped native code — `privacy-manifest.test.ts`'s list. */
const SKIPPED = new Set([
  'public',
  'capacitor-cordova-ios-plugins',
  'build',
  'DerivedData',
  'Pods',
  'Tests',
  'node_modules',
]);

const NATIVE = /\.(?:swift|m|mm|h)$/;

function nativeFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (SKIPPED.has(entry.name)) return [];
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return nativeFiles(path);
    return NATIVE.test(entry.name) ? [path] : [];
  });
}

/**
 * `line: code` for each line of `source` that names the gesture in code.
 * Comments are blanked first (`swiftCode`, whose rules are C's for `//` and
 * `/* *\/`, so Objective-C reads the same), so a sentence about it is not a use.
 */
function gestureUses(source: string): string[] {
  return swiftCode(source)
    .split('\n')
    .flatMap((line, index) => (GESTURE.test(line) ? [`${String(index + 1)}: ${line.trim()}`] : []));
}

/** `path:line: code` for each use under `directory`. */
function scan(directory: string): string[] {
  return nativeFiles(directory).flatMap((file) =>
    gestureUses(readFileSync(file, 'utf8')).map((use) => `${relative(ROOT, file)}:${use}`),
  );
}

const packageSwift = readFileSync(join(SPM, 'Package.swift'), 'utf8');
const plugins = localPackagePaths(packageSwift).map((path) => resolve(SPM, path));
const CAPACITOR = ['Capacitor/Capacitor', 'CapacitorCordova/CapacitorCordova'].map((target) =>
  join(CAPACITOR_IOS, ...target.split('/')),
);

/** Each reviewed use of the gesture. EMPTY: nothing turns it on. */
const ALLOWED: readonly string[] = [];

describe('#3238 — the iOS web view has no swipe-back gesture', () => {
  it('reads a use in code, and not one in a comment', () => {
    expect(gestureUses('webView?.allowsBackForwardNavigationGestures = true\n')).toEqual([
      '1: webView?.allowsBackForwardNavigationGestures = true',
    ]);
    expect(gestureUses('[web setAllowsBackForwardNavigationGestures:YES];')).toHaveLength(1);
    expect(gestureUses('web.allowsBackForwardNavigationGestures = YES;')).toHaveLength(1);
    expect(
      gestureUses('// allowsBackForwardNavigationGestures stays off\n/* nor here */\n'),
    ).toEqual([]);
  });

  it('scans the sources that build the web view', () => {
    // A walk that found nothing would pass the case below.
    const files = [IOS, ...plugins, ...CAPACITOR]
      .flatMap(nativeFiles)
      .map((file) => relative(ROOT, file));
    expect(files).toContain('apps/mobile/ios/App/App/SceneDelegate.swift');
    expect(plugins).toHaveLength(2);
    // Where Capacitor makes the web view: the one place the property would be set.
    const bridge = files.find((file) => file.endsWith('Capacitor/CAPBridgeViewController.swift'));
    expect(bridge).toBeDefined();
    expect(readFileSync(join(ROOT, bridge ?? ''), 'utf8')).toMatch(/\bWKWebView\s*\(/);
  });

  it('scans the Capacitor sources the shipped framework is built from', () => {
    // capacitor-swift-pm ships Capacitor as a binary built from @capacitor/ios
    // at the same version (`privacy-manifest.test.ts` holds this too).
    const installed = JSON.parse(readFileSync(join(CAPACITOR_IOS, 'package.json'), 'utf8')) as {
      version: string;
    };
    expect(exactPackageVersion(packageSwift, CAPACITOR_SWIFT_PM)).toBe(installed.version);
  });

  it('turns the gesture on nowhere: not the app, its plugins or Capacitor', () => {
    expect([IOS, ...plugins, ...CAPACITOR].flatMap(scan)).toEqual(ALLOWED);
  });
});
