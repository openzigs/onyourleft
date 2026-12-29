// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The iOS save screen's Swift answers what the web side calls — #5068.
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

describe('SaveFilePlugin.swift answers the web side (#5068)', () => {
  it('declares the jsName the web side registers, and the four methods, as promises', () => {
    expect(registeredName).toBe('SaveFile');
    expect(plugin).toContain(`public let jsName = "${registeredName ?? ''}"`);
    const declared = [
      ...plugin.matchAll(/CAPPluginMethod\(name: "(\w+)", returnType: CAPPluginReturnPromise\)/g),
    ].map((each) => each[1]);
    expect(declared).toStrictEqual(['begin', 'append', 'finish', 'discard']);
    for (const method of declared) {
      expect(plugin).toContain(`@objc func ${method ?? ''}(_ call: CAPPluginCall)`);
    }
    expect(plugin.match(/CAPPluginMethod\(name:/g)).toHaveLength(4);
    expect([...new Set(plugin.match(/call\.getString\("\w+"\)/g))]).toStrictEqual([
      'call.getString("name")',
      'call.getString("id")',
      'call.getString("data")',
    ]);
  });

  it('offers a copy on the system’s export screen, named by its last component alone', () => {
    expect(plugin).toContain(
      'UIDocumentPickerViewController(forExporting: [part.file], asCopy: true)',
    );
    expect(plugin).toContain('(name as NSString).lastPathComponent');
    expect(plugin).toContain('picker.delegate = self');
  });

  it('writes each part as it comes, and holds no whole file — #5068', () => {
    expect(plugin).toContain('try part.out.write(contentsOf: data)');
    expect(plugin).not.toMatch(/Data\(contentsOf:/);
  });

  it('answers that it was saved only when the system made the whole copy, whichever way they leave', () => {
    expect(plugin).toMatch(
      /didPickDocumentsAt urls: \[URL\]\s*\)\s*\{\s*finish\(copy: urls\.first\)/,
    );
    expect(plugin).toMatch(/func documentPickerWasCancelled\([^)]*\)\s*\{\s*finish\(copy: nil\)/);
    expect(plugin).toMatch(
      /func presentationControllerDidDismiss\([^)]*\)\s*\{\s*finish\(copy: nil\)/,
    );
    const finish = plugin.slice(plugin.indexOf('func finish(copy:'));
    // A rider who left is answered first, then a copy cut short, and only then a save.
    const left = finish.indexOf('call.resolve(["saved": false])');
    const short = finish.indexOf('written != expected');
    const saved = finish.indexOf('call.resolve(["saved": true])');
    expect(left).toBeGreaterThan(finish.indexOf('guard let copy else'));
    expect(short).toBeGreaterThan(left);
    expect(saved).toBeGreaterThan(short);
    expect(finish.slice(short, saved)).toMatch(
      /\{\s*call\.reject\("The file could not be written"\)\s*return\s*\}/,
    );
    expect(plugin.match(/"saved": true/g)).toHaveLength(1);
  });

  it('removes its own copy when it is done, when it could not write it, and from a last run', () => {
    const finish = plugin.slice(plugin.indexOf('func finish(copy:'));
    expect(finish.slice(0, finish.indexOf('guard let copy else'))).toContain(
      'removeItem(at: file.deletingLastPathComponent())',
    );
    const discard = plugin.slice(plugin.indexOf('func discard('), plugin.indexOf('func finish(_'));
    expect(discard).toContain('FileManager.default.removeItem(at: part.folder)');
    const load = plugin.slice(plugin.indexOf('func load()'), plugin.indexOf('func begin('));
    expect(load).toContain('FileManager.default.removeItem(at: Self.folder)');
    const caught = plugin.slice(plugin.indexOf('} catch {'), plugin.indexOf('call.resolve(["id"'));
    expect(caught).toContain('FileManager.default.removeItem(at: folder)');
    expect(caught).toContain('call.reject("The file could not be written")');
  });
});

describe('the plugin is registered on the bridge the app shows, and compiled (#5068)', () => {
  it('registers an instance in capacitorDidLoad', () => {
    const didLoad = bridge.slice(bridge.indexOf('func capacitorDidLoad()'));
    expect(didLoad).toMatch(/bridge\?\.registerPluginInstance\(SaveFilePlugin\(\)\)/);
  });

  it('compiles the file into the app target', () => {
    expect(project).toMatch(/\/\* SaveFilePlugin\.swift in Sources \*\/,/);
  });
});
