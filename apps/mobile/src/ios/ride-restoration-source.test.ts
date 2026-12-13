// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `IOS_TRAITS.canRestoreConnectionsInBackground` is pinned to the restoration
 * code path being there — #1763.
 *
 * The trait is a claim to every caller that a ride's links come back after
 * iOS ends the app. It is true only while each link of that path is written:
 * a central created with the constant restore identifier, `willRestoreState`
 * handled through the tested pure function, the central re-created first
 * thing in `didFinishLaunching`, the plugin the web side calls registered on
 * the bridge the scene shows, the Swift compiled and the package linked, and
 * the package's XCTest run by the `ios` CI shard. Delete any one and this goes
 * red; set the trait back to `false` as well and it is green again, because
 * a trait that claims nothing needs no path.
 *
 * It reads source, as `android/recording-service-source.test.ts` does: the
 * `ios` shard compiles the Swift, and `RideRestorationTests.swift` tests the
 * decisions in a simulator, but CoreBluetooth cannot connect there, so that a
 * relaunch re-adopts a sensor is #1763's device check.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { IOS_TRAITS } from '../ble/transport';

const IOS = join(import.meta.dirname, '../../ios/App');
const read = (...path: string[]): string => {
  const file = join(IOS, ...path);
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
};

const central = read('App', 'RideRestorationCentral.swift');
const core = read('RideRestoration', 'Sources', 'RideRestorationCore', 'RideRestoration.swift');
const tests = read(
  'RideRestoration',
  'Tests',
  'RideRestorationCoreTests',
  'RideRestorationTests.swift',
);
const appDelegate = read('App', 'AppDelegate.swift');
const bridge = read('App', 'OnYourLeftBridgeViewController.swift');
const project = read('App.xcodeproj', 'project.pbxproj');
const adapter = readFileSync(join(import.meta.dirname, '../ble/restoration.ts'), 'utf8');
const workflow = readFileSync(
  join(import.meta.dirname, '../../../../.github/workflows/rules.yml'),
  'utf8',
);

/** Each link of the restoration path, and whether it is written. */
function restorationPath(): Record<string, boolean> {
  const didFinish = appDelegate.slice(appDelegate.indexOf('didFinishLaunchingWithOptions'));
  return {
    'a constant restore identifier': /public static let restoreIdentifier = "[\w.-]+"/.test(core),
    'the central is created with it': central.includes(
      'CBCentralManagerOptionRestoreIdentifierKey: RideRestoration.restoreIdentifier',
    ),
    'willRestoreState re-adopts through the pure function':
      /func centralManager\(_ central: CBCentralManager, willRestoreState dict: \[String: Any\]\)\s*\{\s*for peripheral in RideRestoration\.peripheralsToAdopt\(from: dict, as: CBPeripheral\.self\)/.test(
        central,
      ),
    'a hold no relaunch asked for is dropped at launch, on disk too':
      /held = RideRestoration\.heldAtLaunch\(held: onDisk, launchCentrals: centrals\)\s*if held != onDisk \{[^}]*persist\(\)/.test(
        central,
      ),
    'a ride with no sensors never starts the central':
      /persist\(\)\s*[^]*?if !held\.sensors\.isEmpty \{\s*start\(\)/.test(
        central.slice(central.indexOf('func hold(')),
      ),
    'the central is re-created first thing at launch':
      /^\s*RideRestorationCentral\.shared\.startAtLaunch\(launchOptions\)$/m.test(
        didFinish.split('\n').slice(1, 6).join('\n'),
      ),
    // #3630: told to every load of the web view while the hold names its
    // recording, so a page loaded again after its content process ended in
    // the background carries the ride on too. Ended by `hold` and `release`
    // through the tested pure function, and never by being read.
    'a relaunch for the central is told to the web side while the hold names its recording':
      /relaunched = RideRestoration\.relaunch\(held: held, launchCentrals: centrals\)/.test(
        central,
      ) &&
      [central.indexOf('func hold('), central.indexOf('func release(')].every((at) =>
        /^[^}]*persist\(\)\s*relaunched = RideRestoration\.relaunch\(relaunched, after: held\)/.test(
          central.slice(at),
        ),
      ) &&
      /let relaunch = RideRestorationCentral\.shared\.currentRelaunch\(\)/.test(central) &&
      /func currentRelaunch\(\) -> Relaunch \{\s*relaunched\s*\}/.test(central),
    // The owner's device check of 2026-12-01: a held connection with nothing
    // subscribed was not relaunched; spike #3602's subscribed central was.
    'the central subscribes to each held sensor’s ride data, so iOS has events to relaunch for':
      /didConnect peripheral: CBPeripheral\)\s*\{[^}]*subscribeToRideData\(peripheral\)/.test(
        central,
      ) &&
      /peripheral\.discoverServices\(RideRestoration\.rideDataServices\)/.test(central) &&
      /for characteristic in RideRestoration\.characteristicsToSubscribe\(service\.characteristics \?\? \[\]\) \{\s*peripheral\.setNotifyValue\(true, for: characteristic\)/.test(
        central,
      ) &&
      /for peripheral in adopted\.values where peripheral\.state == \.connected \{\s*subscribeToRideData\(peripheral\)/.test(
        central,
      ),
    'the hold names its recording, which is kept on disk with it':
      central.includes('RideRestoration.session(from: call.getString("sessionId"))') &&
      /held = HeldRide\(sensors: identifiers, session: session\)\s*persist\(\)/.test(central) &&
      central.includes('RideRestoration.encodeHeld(held)'),
    'a failed connect is asked again after a back-off, never at once':
      /didFailToConnect[^]*?asyncAfter\(deadline: \.now\(\) \+ RideRestoration\.retryDelay\(afterFailures:/.test(
        central,
      ) &&
      /RideRestoration\.connectNow\(disconnected: disconnected, waiting: waiting\)/.test(central),
    'the plugin is registered on the bridge': bridge.includes(
      'bridge?.registerPluginInstance(RideRestorationPlugin())',
    ),
    'the plugin answers the name the web side registers':
      /registerPlugin<RideRestorationPlugin>\('RideRestoration'\)/.test(adapter) &&
      central.includes('public let jsName = "RideRestoration"'),
    'the central is compiled into the app': project.includes(
      '/* RideRestorationCentral.swift in Sources */,',
    ),
    'the package is linked into the app': project.includes(
      '/* RideRestorationCore in Frameworks */,',
    ),
    'the decisions have XCTests': /func test\w*TwoPeripherals\w*\(\)/.test(tests),
    'the ios shard runs them': workflow.includes(
      'node apps/mobile/tools/ios-ci.mjs swift-tests apps/mobile/ios/App/RideRestoration',
    ),
  };
}

describe('the iOS restoration trait is the restoration code path (#1763)', () => {
  it('is true exactly while every link of the path is written', () => {
    const path = restorationPath();
    // Every link is required only while the trait claims restoration, so the
    // pin reads in both directions.
    if (IOS_TRAITS.canRestoreConnectionsInBackground) {
      expect(path).toEqual(Object.fromEntries(Object.keys(path).map((link) => [link, true])));
    }
    expect(IOS_TRAITS.canRestoreConnectionsInBackground).toBe(Object.values(path).every(Boolean));
  });

  it('declares, and implements, each method the adapter calls, as a promise', () => {
    for (const method of ['hold', 'release', 'relaunched']) {
      expect(adapter).toContain(`plugin.${method}(`);
      expect(central).toContain(
        `CAPPluginMethod(name: "${method}", returnType: CAPPluginReturnPromise)`,
      );
      expect(central).toMatch(new RegExp(`@objc func ${method}\\(_ call: CAPPluginCall\\)`));
    }
    expect(adapter).toMatch(/\{ ids: \[\.\.\.ids\], sessionId: session \}/);
    expect(central).toContain('call.getArray("ids")');
    expect(central).toContain('call.getString("sessionId")');
    expect(central).toContain('answer["sessionId"] = session');
  });

  it('formats no sensor identifier into text, and logs nothing', () => {
    // CLAUDE.md §6: a message names the field and the constraint, never the
    // value. The Swift has no message at all.
    for (const source of [central, core]) {
      expect(source).not.toMatch(/\bprint\(|\bNSLog\(|\bos_log\(|Logger\(/);
      // No string interpolation of an identifier.
      expect(source).not.toMatch(/\\\([^)]*(?:identifier|uuidString)/);
      expect(source).not.toMatch(/call\.reject\(/);
    }
  });
});
