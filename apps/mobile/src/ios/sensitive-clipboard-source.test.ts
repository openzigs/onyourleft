// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The iOS sensitive clipboard's Swift answers what the web side calls, local
 * only and expiring — #3788.
 *
 * The `ios` shard of `rules.yml` compiles this Swift and launches the app, but
 * calls no plugin, and Capacitor answers a call to a plugin it was never given
 * with "not implemented" at runtime, not at build time. So this reads the
 * source, as `ride-keep-alive-source.test.ts` does. That Universal Clipboard
 * stays off on a device is the owner's device check.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const APP = join(import.meta.dirname, '../../ios/App/App');
const plugin = readFileSync(join(APP, 'SensitiveClipboardPlugin.swift'), 'utf8');
const bridge = readFileSync(join(APP, 'OnYourLeftBridgeViewController.swift'), 'utf8');
const project = readFileSync(join(APP, '../App.xcodeproj/project.pbxproj'), 'utf8');
const adapter = readFileSync(
  join(import.meta.dirname, '../sensitive-clipboard/sensitive-clipboard.ts'),
  'utf8',
);

/** The name `sensitive-clipboard.ts` hands `registerPlugin`. */
const registeredName = /registerPlugin<SensitiveClipboardPlugin>\('(\w+)'\)/.exec(adapter)?.[1];

describe('SensitiveClipboardPlugin.swift answers the web side (#3788)', () => {
  it('declares the jsName the web side registers', () => {
    expect(registeredName).toBe('SensitiveClipboard');
    expect(plugin).toContain(`public let jsName = "${registeredName ?? ''}"`);
  });

  it('declares, and implements, `copy` and no other method, as a promise', () => {
    expect(adapter).toContain('plugin.copy({ text })');
    expect(plugin.match(/CAPPluginMethod\(name:/g)).toHaveLength(1);
    expect(plugin).toContain('CAPPluginMethod(name: "copy", returnType: CAPPluginReturnPromise)');
    expect(plugin).toMatch(/@objc func copy\(_ call: CAPPluginCall\)/);
  });

  it('sets the pasteboard local only and expiring', () => {
    const copy = plugin.slice(plugin.indexOf('@objc func copy('));
    expect(copy).toMatch(/UIPasteboard\.general\.setItems\(/);
    expect(copy).toMatch(/\.localOnly: true/);
    expect(copy).toMatch(/\.expirationDate: Date\(\)\.addingTimeInterval\(Self\.lifetime\)/);
    // 120 s: RECOVERY_CODES_TEXT.copiedExpiring says "two minutes" (apps/web), so a change here is a wording change.
    expect(plugin).toMatch(/static let lifetime: TimeInterval = 120\b/);
  });

  it('reads the text and nothing else, never reads the pasteboard, and answers nothing', () => {
    expect(plugin.match(/call\.get\w*\(/g)).toStrictEqual(['call.getString(']);
    expect(plugin).toContain('call.getString("text")');
    // The one use of the pasteboard is the write.
    expect(plugin.match(/UIPasteboard\.general\.\w+/g)).toStrictEqual([
      'UIPasteboard.general.setItems',
    ]);
    expect(plugin.match(/call\.resolve\([^)]/g)).toBeNull();
    expect(plugin).toContain('call.resolve()');
  });
});

describe('the plugin is registered on the bridge the app shows, and compiled (#3788)', () => {
  it('registers an instance in capacitorDidLoad', () => {
    const didLoad = bridge.slice(bridge.indexOf('func capacitorDidLoad()'));
    expect(didLoad).toMatch(/bridge\?\.registerPluginInstance\(SensitiveClipboardPlugin\(\)\)/);
  });

  it('compiles the file into the app target', () => {
    expect(project).toMatch(/\/\* SensitiveClipboardPlugin\.swift in Sources \*\/,/);
  });
});
