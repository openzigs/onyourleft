// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The iOS keep-alive's Swift answers what the web side calls — #1765.
 *
 * The `ios` shard of `rules.yml` compiles this Swift and launches the app, but
 * nothing there calls the plugin, and Capacitor answers a call to a plugin it
 * was never given with "not implemented" at runtime, not at build time. So
 * this reads the source, the way `android/recording-service-source.test.ts`
 * reads the Java: the name the web side registers is the name the Swift
 * declares, each method it calls is declared, the plugin is registered on the
 * bridge the app actually shows, and the build compiles both files. That the
 * call answers on a device is #1767's 2-hour run.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const APP = join(import.meta.dirname, '../../ios/App/App');
const plugin = readFileSync(join(APP, 'RideKeepAlivePlugin.swift'), 'utf8');
const bridge = readFileSync(join(APP, 'OnYourLeftBridgeViewController.swift'), 'utf8');
const scene = readFileSync(join(APP, 'SceneDelegate.swift'), 'utf8');
const project = readFileSync(join(APP, '../App.xcodeproj/project.pbxproj'), 'utf8');
const adapter = readFileSync(join(import.meta.dirname, '../recording/ride-keep-alive.ts'), 'utf8');

/** The name `ride-keep-alive.ts` hands `registerPlugin`. */
const registeredName = /registerPlugin<RideKeepAlivePlugin>\('(\w+)'\)/.exec(adapter)?.[1];

describe('RideKeepAlivePlugin.swift answers the web side (#1765)', () => {
  it('declares the jsName the web side registers', () => {
    expect(registeredName).toBe('RideKeepAlive');
    expect(plugin).toContain(`public let jsName = "${registeredName ?? ''}"`);
  });

  it('declares, and implements, each method the adapter calls, as a promise', () => {
    for (const method of ['start', 'stop']) {
      expect(adapter).toContain(`plugin.${method}()`);
      expect(plugin).toContain(
        `CAPPluginMethod(name: "${method}", returnType: CAPPluginReturnPromise)`,
      );
      expect(plugin).toMatch(new RegExp(`@objc func ${method}\\(_ call: CAPPluginCall\\)`));
    }
  });

  it('answers start with the build’s own UIBackgroundModes, under the key the adapter reads', () => {
    const start = plugin.slice(plugin.indexOf('@objc func start('));
    expect(start).toMatch(/Bundle\.main\.object\(forInfoDictionaryKey: "UIBackgroundModes"\)/);
    expect(start).toMatch(/call\.resolve\(\["backgroundModes": modes\]\)/);
    expect(adapter).toMatch(/reply\?\.backgroundModes/);
  });
});

describe('the plugin is registered on the bridge the app shows (#1765)', () => {
  it('registers an instance in capacitorDidLoad', () => {
    expect(bridge).toMatch(/class OnYourLeftBridgeViewController: CAPBridgeViewController/);
    const didLoad = bridge.slice(bridge.indexOf('func capacitorDidLoad()'));
    expect(didLoad).toMatch(/bridge\?\.registerPluginInstance\(RideKeepAlivePlugin\(\)\)/);
  });

  it('is the scene’s root view controller, not Capacitor’s own', () => {
    expect(scene).toContain('window?.rootViewController = OnYourLeftBridgeViewController()');
    expect(scene).not.toContain('CAPBridgeViewController()');
  });

  it('compiles both files into the app target', () => {
    for (const file of ['RideKeepAlivePlugin.swift', 'OnYourLeftBridgeViewController.swift']) {
      expect(project).toMatch(new RegExp(`/\\* ${file} in Sources \\*/,`));
    }
  });
});
