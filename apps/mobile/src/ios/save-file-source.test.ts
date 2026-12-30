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

/** One method of the class, from its name to its own closing brace. */
function method(name: string): string {
  const from = plugin.indexOf(name);
  expect(from).toBeGreaterThan(0);
  const rest = plugin.slice(from);
  return rest.slice(0, rest.indexOf('\n    }\n'));
}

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

  it('does nothing slow on Capacitor’s queue, where a trainer’s stop would wait behind it', () => {
    // The whole body of each method: whatever stood beside the hand-over would run there.
    const bodies = [
      ...plugin.matchAll(/@objc func \w+\(_ call: CAPPluginCall\) \{\n([\s\S]*?)\n {4}\}\n/g),
    ].map((each) => (each[1] ?? '').trim());
    expect(bodies).toStrictEqual([
      'files.async { self.start(call) }',
      'files.async { self.add(call) }',
      'files.async { self.forget(call) }',
      'files.async { self.close(call) }',
    ]);
    // A serial queue of its own.
    expect(plugin).toMatch(/private let files = DispatchQueue\(label: "[\w.-]+"\)/);
    // Nor on the main one, which draws the ride.
    expect(method('func load(')).toContain('files.async { try? FileManager');
    expect(method('func remove(')).toMatch(/files\.asyncAfter\([^{]*\{\s*try\? FileManager/);
    expect(method('func picked(').split('files.async {')[0]).not.toMatch(/FileManager|size\(of/);
    expect(method('func offer(')).not.toMatch(/FileManager/);
  });

  it('offers the file on the system’s export screen, to be moved from there, named by its last component alone', () => {
    expect(plugin).toContain(
      'UIDocumentPickerViewController(forExporting: [part.file], asCopy: false)',
    );
    expect(plugin).toContain('(name as NSString).lastPathComponent');
    expect(plugin).toContain('picker.delegate = self');
  });

  it('writes each part as it comes, and holds no whole file — #5068', () => {
    expect(plugin).toContain('try part.out.write(contentsOf: data)');
    expect(plugin).not.toMatch(/Data\(contentsOf:/);
  });

  it('answers that it was saved only when the system made the whole copy', () => {
    expect(method('didPickDocumentsAt urls')).toContain('picked(urls.first, on: controller)');
    const picked = method('func picked(');
    // A pick that names no copy is a failure, not a rider who left; then a copy cut short.
    const none = picked.indexOf('guard let place else');
    const short = picked.indexOf('written != asked.size');
    const saved = picked.lastIndexOf('call.resolve(["saved": true])');
    expect(none).toBeGreaterThan(0);
    expect(short).toBeGreaterThan(none);
    expect(saved).toBeGreaterThan(short);
    for (const end of [picked.slice(none, short), picked.slice(short, saved)])
      expect(end).toMatch(
        /\{\s*asked\.call\.reject\("The file could not be written"\)\s*return\s*\}/,
      );
    // One whose size the system does not say was taken, and is not called saved.
    expect(picked).toMatch(
      /guard let written = Self\.size\(of: place\) else \{\s*asked\.call\.resolve\(Self\.unchecked\)\s*return\s*\}\s*if written != asked\.size \{/,
    );
    expect(plugin).toContain('private static let unchecked = ["saved": true, "unchecked": true]');
    expect(plugin.match(/"saved": true\]/g)).toHaveLength(1);
    expect(picked).not.toContain('"saved": false');
  });

  it('offers no copy that lacks a part: not one it could not add, close, or count in full — #5068', () => {
    const close = method('func close(');
    const failed = String.raw`try\? FileManager\.default\.removeItem\(at: part\.folder\)\s*call\.reject\("The file could not be written"\)\s*return\s*\}`;
    expect(close).toMatch(
      new RegExp(String.raw`try part\.out\.close\(\)\s*\} catch \{\s*${failed}`),
    );
    expect(close).toMatch(
      new RegExp(
        String.raw`guard let size = call\.getInt\("size"\), Self\.size\(of: part\.file\) == size else \{\s*${failed}`,
      ),
    );
    expect(close.indexOf('== size')).toBeLessThan(close.indexOf('self.offer('));
    expect(method('func add(')).toMatch(
      /try part\.out\.write\(contentsOf: data\)\s*\} catch \{\s*call\.reject\("The file could not be written"\)\s*return\s*\}\s*call\.resolve\(\)/,
    );
  });

  it('lets a pick win over the screen having gone, and keeps the file the system may be reading — #5068', () => {
    expect(method('func documentPickerWasCancelled(')).toContain('gone(controller)');
    expect(method('func presentationControllerDidDismiss(')).toContain(
      'gone(presentationController.presentedViewController)',
    );
    const gone = method('func gone(');
    const later = gone.indexOf('DispatchQueue.main.asyncAfter(deadline: .now() + Self.grace) {');
    expect(later).toBeGreaterThan(0);
    // Nothing is answered or removed before the wait, and nothing after a pick.
    expect(gone.slice(0, later)).not.toMatch(/resolve|remove|waiting = nil/);
    const then = gone.slice(later);
    expect(then).toMatch(
      /guard self\.waiting === asked else \{ return \}\s*self\.waiting = nil\s*self\.files\.async \{/,
    );
    expect(then).toContain('self.remove(asked.part, after: Self.kept)');
    // The system may take a file and say that the rider cancelled. Where it is
    // now nobody can ask, so it is not called saved.
    expect(then).toMatch(
      /let taken = !FileManager\.default\.fileExists\(atPath: asked\.part\.file\.path\)[\s\S]*resolve\(taken \? Self\.unchecked : \["saved": false\]\)/,
    );
    // With no wait, a pick told after the screen has gone is a rider who left.
    const grace = Number(/static let grace: TimeInterval = ([\d.]+)\n/.exec(plugin)?.[1]);
    expect(grace).toBeGreaterThanOrEqual(2);
    expect(grace).toBeLessThanOrEqual(5);
    // And a screen that answers late is not taken for the next one.
    for (const each of [gone, method('func picked(')])
      expect(each).toContain('guard let asked = waiting, asked.picker === screen else { return }');
  });

  it('gives up on a screen that never appeared, so that the next save is not kept waiting — #5068', () => {
    const offer = method('func offer(');
    expect(offer).toContain('screen.present(picker, animated: true) { asked.shown = true }');
    expect(offer.slice(offer.indexOf('screen.present('))).toMatch(
      /asyncAfter\([^{]*\{\s*guard self\.waiting === asked, !asked\.shown, picker\.presentingViewController == nil\s*else \{ return \}\s*self\.waiting = nil\s*self\.remove\(part\)\s*call\.reject\(/,
    );
  });

  it('removes its own copy when it is done, when it could not write it, and from a last run', () => {
    const picked = method('func picked(');
    expect(picked.slice(0, picked.indexOf('guard let place else'))).toContain(
      'removeItem(at: asked.part.folder)',
    );
    expect(method('func forget(')).toContain('FileManager.default.removeItem(at: part.folder)');
    expect(method('func load(')).toContain('FileManager.default.removeItem(at: Self.folder)');
    const start = method('func start(');
    const caught = start.slice(start.indexOf('} catch {'));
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
