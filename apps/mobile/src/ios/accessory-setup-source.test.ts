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
 * Swift, and each kind the web side names is one the Swift and `Info.plist`
 * both know. That the sheet pairs a sensor is the owner's check on an iPad.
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

/** The strings of a `<key>` followed by an `<array>` in the source Info.plist. */
function plistArray(key: string): string[] | undefined {
  const match = new RegExp(`<key>${key}</key>\\s*<array>([\\s\\S]*?)</array>`).exec(plist);
  return match?.[1] === undefined
    ? undefined
    : [...match[1].matchAll(/<string>([^<]*)<\/string>/g)].map((one) => one[1] ?? '');
}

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

describe('the kinds the sheet lists are the ones Info.plist declares (#3604)', () => {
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

  it('declares each Swift descriptor’s service in NSAccessorySetupBluetoothServices', () => {
    // A descriptor naming a service the plist does not declare crashes the app.
    expect([...(plistArray('NSAccessorySetupBluetoothServices') ?? [])].sort()).toEqual(
      [...swiftKinds.values()].sort(),
    );
    expect(plistArray('NSAccessorySetupKitSupports')).toEqual(['Bluetooth']);
  });

  it('carries a non-empty name and company-identifier list, whose absence crashes the app', () => {
    for (const key of [
      'NSAccessorySetupBluetoothNames',
      'NSAccessorySetupBluetoothCompanyIdentifiers',
    ]) {
      const values = plistArray(key) ?? [];
      expect(values.length, key).toBeGreaterThan(0);
      expect(
        values.every((value) => value.trim() !== ''),
        key,
      ).toBe(true);
    }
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
