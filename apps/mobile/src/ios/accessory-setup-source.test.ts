// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The accessory sheet's Swift answers what the web side calls — #3604.
 *
 * The `ios` shard of `rules.yml` compiles this Swift and launches the app, but
 * the simulator invalidates an AccessorySetupKit session (spike 0045 §2.1 S3)
 * and nothing there opens the sheet, so this reads the source, as
 * `ride-keep-alive-source.test.ts` does: the name the web side registers is the
 * name the Swift declares, each method it calls is declared, the plugin is on
 * the bridge the app shows and in the build, the foreground rule is in the
 * Swift, and each kind the web side names is one the Swift knows.
 *
 * ⚠️ The sheet is switched off since #5031 (ADR 0120): `Info.plist` declares
 * none of its keys, which is the last thing held here, and the Swift then
 * answers that there is no sheet.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  CYCLING_POWER_SERVICE,
  CYCLING_SPEED_CADENCE_SERVICE,
  FITNESS_MACHINE_SERVICE,
  HEART_RATE_SERVICE,
} from '@onyourleft/sensors/protocol';
import { describe, expect, it } from 'vitest';

import { accessoryKindsFor } from '../ble/accessory-setup';

const APP = join(import.meta.dirname, '../../ios/App/App');
const plugin = readFileSync(join(APP, 'AccessorySetupPlugin.swift'), 'utf8');
const bridge = readFileSync(join(APP, 'OnYourLeftBridgeViewController.swift'), 'utf8');
const plist = readFileSync(join(APP, 'Info.plist'), 'utf8');
const project = readFileSync(join(APP, '../App.xcodeproj/project.pbxproj'), 'utf8');
const adapter = readFileSync(join(import.meta.dirname, '../ble/accessory-setup.ts'), 'utf8');

/** The body of one `@objc func` in the Swift, up to the next. */
function method(name: string): string {
  const start = plugin.indexOf(`@objc func ${name}(`);
  const end = plugin.indexOf('@objc func ', start + 1);
  return plugin.slice(start, end === -1 ? undefined : end);
}

describe('AccessorySetupPlugin.swift answers the web side (#3604)', () => {
  it('declares the jsName the web side registers', () => {
    const registered = /registerPlugin<AccessorySetupPlugin>\('(\w+)'\)/.exec(adapter)?.[1];
    expect(registered).toBe('AccessorySetup');
    expect(plugin).toContain(`public let jsName = "${registered ?? ''}"`);
  });

  it('declares, and implements, each method the adapter calls, as a promise', () => {
    for (const name of ['activate', 'showPicker', 'accessories', 'remove']) {
      expect(adapter).toMatch(new RegExp(`plugin\\.${name}\\(`));
      expect(plugin).toContain(
        `CAPPluginMethod(name: "${name}", returnType: CAPPluginReturnPromise)`,
      );
      expect(plugin).toMatch(new RegExp(`@objc func ${name}\\(_ call: CAPPluginCall\\)`));
    }
  });

  it('refuses a sheet while the app is not active, under the code the adapter holds for', () => {
    const show = method('showPicker');
    expect(show).toMatch(
      /guard UIApplication\.shared\.applicationState == \.active else \{\s*call\.reject\([^)]*"restricted"\)/,
    );
    // And the refusal iOS itself gives, 550, under the same code.
    expect(plugin).toMatch(/case \.pickerRestricted:\s*call\.reject\([^)]*"restricted"\)/);
    expect(adapter).toContain("code === 'restricted'");
  });

  it('answers a sheet with the accessory under the keys the adapter reads', () => {
    expect(plugin).toContain('return ["id": id, "name": accessory.displayName]');
    expect(plugin).toContain('call.resolve(["accessory": accessory])');
    expect(adapter).toMatch(/reply\.accessory/);
  });

  it('activates a session only in a build that declares AccessorySetupKit, and only on 18+', () => {
    const activate = method('activate');
    expect(activate).toMatch(
      /guard #available\(iOS 18\.0, \*\), AccessorySetupPlugin\.declared else \{\s*call\.resolve\(\["available": false\]\)/,
    );
    expect(plugin).toMatch(/forInfoDictionaryKey: "NSAccessorySetupKitSupports"/);
  });
});

describe('the kinds the sheet lists are the ones the web side names (#3604)', () => {
  const swiftKinds = new Map(
    [...plugin.matchAll(/"([\w-]+)": \("([0-9A-F]{4})", "[^"]+", "[^"]+"\)/g)].map(
      (one) => [one[1] ?? '', one[2] ?? ''] as const,
    ),
  );

  it('gives every kind the web side can ask for a descriptor in the Swift', () => {
    const asked = accessoryKindsFor([
      FITNESS_MACHINE_SERVICE,
      HEART_RATE_SERVICE,
      CYCLING_POWER_SERVICE,
      CYCLING_SPEED_CADENCE_SERVICE,
    ]);
    expect([...swiftKinds.keys()].sort()).toEqual([...asked].sort());
  });

  it('gives each kind the service the web side means by it', () => {
    for (const service of [
      FITNESS_MACHINE_SERVICE,
      HEART_RATE_SERVICE,
      CYCLING_POWER_SERVICE,
      CYCLING_SPEED_CADENCE_SERVICE,
    ]) {
      const [kind] = accessoryKindsFor([service]);
      const short = swiftKinds.get(kind ?? '')?.toLowerCase();
      expect(service, kind).toBe(`0000${short ?? ''}-0000-1000-8000-00805f9b34fb`);
    }
  });
});

describe('Info.plist does not switch the sheet on (#5031, ADR 0120)', () => {
  it('declares no AccessorySetupKit key, so the app pairs from its own list', () => {
    expect([...plist.matchAll(/<key>(NSAccessorySetup\w*)<\/key>/g)].map((one) => one[1])).toEqual(
      [],
    );
  });
});

describe('the plugin is registered on the bridge the app shows, and built (#3604)', () => {
  it('registers an instance in capacitorDidLoad', () => {
    const didLoad = bridge.slice(bridge.indexOf('func capacitorDidLoad()'));
    expect(didLoad).toMatch(/bridge\?\.registerPluginInstance\(AccessorySetupPlugin\(\)\)/);
  });

  it('compiles the file into the app target', () => {
    expect(project).toMatch(/\/\* AccessorySetupPlugin\.swift in Sources \*\/,/);
  });
});
