// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The iOS save screen's Swift answers what the web side calls — #5064.
 *
 * The `ios` shard of `rules.yml` compiles this Swift and launches the app, but
 * calls no plugin, and Capacitor answers a call to a plugin it was never given
 * with "not implemented" at runtime, not at build time. So this reads the
 * source, as `sensitive-clipboard-source.test.ts` does. That a file is saved on
 * a device is the owner's device check.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { swiftCode } from './swift-network';

const APP = join(import.meta.dirname, '../../ios/App/App');
const source = readFileSync(join(APP, 'SaveFilePlugin.swift'), 'utf8');
const plugin = source.replace(/\/\/.*/g, '');
const bridge = swiftCode(readFileSync(join(APP, 'OnYourLeftBridgeViewController.swift'), 'utf8'));
const project = readFileSync(join(APP, '../App.xcodeproj/project.pbxproj'), 'utf8');
const adapter = readFileSync(join(import.meta.dirname, '../save-file/save-file.ts'), 'utf8');

/** The name `save-file.ts` hands `registerPlugin`. */
const registeredName = /registerPlugin<SaveFilePlugin>\('(\w+)'\)/.exec(adapter)?.[1];

describe('SaveFilePlugin.swift answers the web side (#5064)', () => {
  it('declares the jsName the web side registers, and `save` alone, as a promise', () => {
    expect(registeredName).toBe('SaveFile');
    expect(plugin).toContain(`public let jsName = "${registeredName ?? ''}"`);
    expect(plugin.match(/CAPPluginMethod\(name:/g)).toHaveLength(1);
    expect(plugin).toContain('CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise)');
    expect(plugin).toMatch(/@objc func save\(_ call: CAPPluginCall\)/);
    expect(plugin.match(/call\.getString\("\w+"\)/g)).toStrictEqual([
      'call.getString("name")',
      'call.getString("data")',
    ]);
  });

  it('offers a copy on the system’s export screen, named by its last component alone', () => {
    expect(plugin).toContain('UIDocumentPickerViewController(forExporting: [file], asCopy: true)');
    expect(plugin).toContain('(name as NSString).lastPathComponent');
    expect(plugin).toContain('picker.delegate = self');
  });

  it('answers that it was saved only when the rider picked a place, whichever way they leave', () => {
    expect(plugin).toMatch(
      /didPickDocumentsAt urls: \[URL\]\s*\)\s*\{\s*finish\(saved: !urls\.isEmpty\)/,
    );
    expect(plugin).toMatch(
      /func documentPickerWasCancelled\([^)]*\)\s*\{\s*finish\(saved: false\)/,
    );
    expect(plugin).toMatch(
      /func presentationControllerDidDismiss\([^)]*\)\s*\{\s*finish\(saved: false\)/,
    );
    expect(plugin.match(/call\.resolve\([^)]*\)/g)).toStrictEqual([
      'call.resolve(["saved": saved])',
    ]);
  });

  it('removes its own copy of the ride when it is done, and when it could not write it', () => {
    const finish = plugin.slice(plugin.indexOf('func finish('));
    expect(finish).toContain('FileManager.default.removeItem(at: folder)');
    const caught = plugin.slice(plugin.indexOf('} catch {'), plugin.indexOf('waiting = (call'));
    expect(caught).toContain('FileManager.default.removeItem(at: folder)');
    expect(caught).toContain('call.reject("The file could not be written")');
  });
});

describe('the plugin is registered on the bridge the app shows, and compiled (#5064)', () => {
  it('registers an instance in capacitorDidLoad', () => {
    const didLoad = bridge.slice(bridge.indexOf('func capacitorDidLoad()'));
    expect(didLoad).toMatch(/bridge\?\.registerPluginInstance\(SaveFilePlugin\(\)\)/);
  });

  it('compiles the file into the app target', () => {
    expect(project).toMatch(/\/\* SaveFilePlugin\.swift in Sources \*\/,/);
  });
});
