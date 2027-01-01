// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The iOS job's checks (#1756), driven with synthetic input on any machine,
 * and the job itself read from `.github/workflows/rules.yml` as text in the
 * style of `src/android/release-pipeline.test.ts`.
 *
 * ⚠️ What this cannot say: whether the job passes. That is the job's own run on
 * `macos-latest`, which builds the app and executes every check below against
 * the built product. This file holds that each check would go red on the input
 * it exists to refuse, and that the job runs each one, where it must run.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import config from '../capacitor.config.ts';
import { IOS_KEEP_ALIVE_BACKGROUND_MODES } from '../src/recording/ride-keep-alive.ts';
import { DEFAULT_THEME_CHOICE, resolveTheme } from '../../web/src/design/theme-selection.ts';
import { paletteColours } from '../../web/src/design/tokens.ts';

import {
  CONTROL_SIZE,
  EXPECTED,
  RELEASE_ENTITLEMENTS,
  RESOLVE_ATTEMPTS,
  RESOLVE_WAIT_S,
  SOURCE_PRIVACY_MANIFEST,
  STILL_RUNNING_AFTER_S,
  SWIFT_TESTS_MINIMUM,
  XCODE_FLOOR,
  actoolProblems,
  builtAppProblems,
  builtAssetProblems,
  builtConfigProblems,
  builtNoticesProblems,
  encryptionProblems,
  withoutIconSize,
  launchedPid,
  parseXcodeVersion,
  privacyManifestProblems,
  recordedNonExemptEncryption,
  resolveArgs,
  runningPid,
  signedAppProblems,
  signingAuthority,
  simulatorFor,
  swiftTestProblems,
  withRetries,
  xcodeProblems,
} from './ios-ci.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (/** @type {string[]} */ ...parts) => readFileSync(join(ROOT, ...parts), 'utf8');

describe('the Xcode floor — the iOS counterpart of REL002', () => {
  it('passes the Xcode the job selects and a newer one', () => {
    expect(xcodeProblems('Xcode 26.6\nBuild version 17F42\n')).toEqual([]);
    expect(xcodeProblems('Xcode 26.0.1\nBuild version 17A400\n')).toEqual([]);
    expect(xcodeProblems('Xcode 27.2\nBuild version 27B52\n')).toEqual([]);
  });

  it('fails an Xcode older than the floor, naming both', () => {
    const problems = xcodeProblems('Xcode 16.4\nBuild version 16F6\n');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('Xcode 16.4');
    expect(problems[0]).toContain(`Xcode ${String(XCODE_FLOOR)}`);
    expect(xcodeProblems('Xcode 25.9\nBuild version 25Z1\n')).toHaveLength(1);
  });

  it('fails output it cannot read rather than passing it', () => {
    expect(xcodeProblems('')).toHaveLength(1);
    expect(xcodeProblems('xcode-select: error: tool `xcodebuild` requires Xcode')).toHaveLength(1);
    // A version on a line that is not the version line is not the version.
    expect(parseXcodeVersion('Build version Xcode 26.6')).toBeNull();
  });

  it('reads the major, minor and patch', () => {
    expect(parseXcodeVersion('Xcode 26.4.1\nBuild version 17E202\n')).toEqual({
      major: 26,
      minor: 4,
      patch: 1,
    });
    expect(parseXcodeVersion('Xcode 26\n')).toEqual({ major: 26, minor: 0, patch: 0 });
  });

  it('is 26, Apple’s floor since 2026-04-28', () => {
    expect(XCODE_FLOOR).toBe(26);
  });
});

/**
 * A built Info.plist as `plutil -convert json` reads it, cut down from the
 * one this tree's own simulator build produced on 2026-11-28.
 */
const BUILT = Object.freeze({
  CFBundleIdentifier: 'dev.openzigs.onyourleft',
  CFBundleExecutable: 'App',
  UIDeviceFamily: [1, 2],
  MinimumOSVersion: '17.0',
  UIBackgroundModes: ['bluetooth-central'],
  NSBluetoothAlwaysUsageDescription:
    'On Your Left connects to your smart trainer and sensors over Bluetooth.',
  NSCameraUsageDescription: 'On Your Left opens the camera only when you turn it on.',
  NSLocalNetworkUsageDescription:
    'On Your Left sends pictures to your own computer on this network only when you switch that on.',
  NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
  ITSAppUsesNonExemptEncryption: false,
  CFBundleSupportedPlatforms: ['iPhoneSimulator'],
  CFBundleIcons: {
    CFBundlePrimaryIcon: { CFBundleIconFiles: ['AppIcon60x60'], CFBundleIconName: 'AppIcon' },
  },
  'CFBundleIcons~ipad': {
    CFBundlePrimaryIcon: {
      CFBundleIconFiles: ['AppIcon60x60', 'AppIcon76x76'],
      CFBundleIconName: 'AppIcon',
    },
  },
  UILaunchStoryboardName: 'LaunchScreen',
});

/** @param {Record<string, unknown>} change */
const built = (change) => {
  /** @type {Record<string, unknown>} */
  const plist = { ...BUILT, ...change };
  for (const [key, value] of Object.entries(change)) if (value === undefined) delete plist[key];
  return plist;
};

describe('the built Info.plist', () => {
  it('passes the plist this tree builds', () => {
    expect(builtAppProblems(BUILT)).toEqual([]);
  });

  it('holds the bundle ID to capacitor.config.ts’s appId (D-12)', () => {
    expect(EXPECTED.bundleId).toBe(config.appId);
    expect(
      builtAppProblems(built({ CFBundleIdentifier: 'dev.openzigs.onyourleft.spike' })),
    ).toEqual([
      'CFBundleIdentifier is "dev.openzigs.onyourleft.spike", not "dev.openzigs.onyourleft"',
    ]);
  });

  it('fails a missing or empty Bluetooth string — the plugin crashes without it', () => {
    expect(builtAppProblems(built({ NSBluetoothAlwaysUsageDescription: undefined }))).toEqual([
      'NSBluetoothAlwaysUsageDescription is missing',
    ]);
    expect(builtAppProblems(built({ NSBluetoothAlwaysUsageDescription: '  ' }))).toHaveLength(1);
    // A build setting nobody defined reaches the rider as these characters.
    expect(
      builtAppProblems(built({ NSBluetoothAlwaysUsageDescription: '$(BLE_REASON)' })),
    ).toHaveLength(1);
  });

  it('fails a missing camera string', () => {
    expect(builtAppProblems(built({ NSCameraUsageDescription: undefined }))).toEqual([
      'NSCameraUsageDescription is missing',
    ]);
  });

  it('fails a missing local-network string — #1774, the native request to the rider’s computer', () => {
    expect(builtAppProblems(built({ NSLocalNetworkUsageDescription: undefined }))).toEqual([
      'NSLocalNetworkUsageDescription is missing',
    ]);
  });

  it('fails unless ATS allows the local network and only that — #1774', () => {
    // iOS 17's ATS refuses plain `http:` to an IP address without this key,
    // and that is the one request the rider's computer is reached by.
    expect(builtAppProblems(built({ NSAppTransportSecurity: undefined }))).toEqual([
      'NSAppTransportSecurity.NSAllowsLocalNetworking is missing, not true',
    ]);
    expect(builtAppProblems(built({ NSAppTransportSecurity: {} }))).toEqual([
      'NSAppTransportSecurity.NSAllowsLocalNetworking is missing, not true',
    ]);
    expect(
      builtAppProblems(built({ NSAppTransportSecurity: { NSAllowsLocalNetworking: 'YES' } })),
    ).toEqual(['NSAppTransportSecurity.NSAllowsLocalNetworking is "YES", not true']);
    // Arbitrary loads would let the app reach any `http:` host, which is what
    // App Review asks a justification for; present at all, even false, is refused.
    for (const value of [true, false]) {
      expect(
        builtAppProblems(
          built({
            NSAppTransportSecurity: {
              NSAllowsLocalNetworking: true,
              NSAllowsArbitraryLoads: value,
            },
          }),
        ),
        String(value),
      ).toEqual([
        'NSAppTransportSecurity.NSAllowsArbitraryLoads is set: only local networking is allowed',
      ]);
    }
  });

  it('fails NSBonjourServices — the path refuses `.local` names, so nothing browses (#1774)', () => {
    expect(builtAppProblems(built({ NSBonjourServices: ['_http._tcp'] }))).toEqual([
      'NSBonjourServices is set: the app discovers nothing on the local network',
    ]);
    expect(builtAppProblems(built({ NSBonjourServices: [] }))).toHaveLength(1);
  });

  it('fails anything but iPhone and iPad (D-3)', () => {
    for (const family of [[2], [1], [1, 2, 3], ['1', '2'], undefined]) {
      expect(
        builtAppProblems(built({ UIDeviceFamily: family })),
        JSON.stringify(family),
      ).toHaveLength(1);
    }
    expect(builtAppProblems(built({ UIDeviceFamily: [2, 1] }))).toEqual([]);
  });

  it('fails a deployment target other than D-9’s 17.0', () => {
    for (const target of ['15.0', '18.0', '26.0', 17, undefined]) {
      expect(builtAppProblems(built({ MinimumOSVersion: target })), String(target)).toHaveLength(1);
    }
  });

  it('fails a background mode no shipped feature uses, and a missing one (guideline 2.5.4)', () => {
    for (const modes of [
      ['bluetooth-central', 'location'],
      ['bluetooth-central', 'audio'],
      ['bluetooth-central', 'bluetooth-central'],
      [],
      ['location'],
      undefined,
    ]) {
      expect(
        builtAppProblems(built({ UIBackgroundModes: modes })),
        JSON.stringify(modes),
      ).toHaveLength(1);
    }
  });

  // #1765: the one shipped feature that needs a background mode is the ride
  // keep-alive, and these are its modes, so a key added to EXPECTED that no
  // feature uses is red here, as is a mechanism the build does not declare.
  it('expects exactly the background modes the ride keep-alive needs (#1765)', () => {
    expect([...EXPECTED.backgroundModes].sort()).toEqual(
      [...IOS_KEEP_ALIVE_BACKGROUND_MODES].sort(),
    );
  });

  it('names every difference at once, and refuses what is not a dictionary', () => {
    expect(
      builtAppProblems(built({ MinimumOSVersion: '15.0', UIBackgroundModes: undefined })),
    ).toHaveLength(2);
    expect(builtAppProblems(null)).toEqual(['the built Info.plist is not a dictionary']);
    expect(builtAppProblems([])).toEqual(['the built Info.plist is not a dictionary']);
  });
});

describe('the AccessorySetupKit keys in the built Info.plist — #5031, ADR 0120', () => {
  it('refuses a build that declares any one of the four, whatever it holds', () => {
    for (const [key, value] of [
      ['NSAccessorySetupKitSupports', ['Bluetooth']],
      ['NSAccessorySetupBluetoothServices', ['1826', '180D', '1818', '1816']],
      ['NSAccessorySetupBluetoothNames', ['OYL-ASK-UNUSED']],
      ['NSAccessorySetupBluetoothCompanyIdentifiers', []],
    ]) {
      expect(builtAppProblems(built({ [String(key)]: value })), String(key)).toEqual([
        `${String(key)} is declared, which takes pairing away from the app's own list (ADR 0120)`,
      ]);
    }
  });
});

describe('the built privacy manifest — #1775', () => {
  // As `plutil -convert json` reads it; the committed file's own reading is
  // privacy-manifest.test.ts's.
  const SOURCE = Object.freeze({
    NSPrivacyTracking: false,
    NSPrivacyTrackingDomains: [],
    NSPrivacyAccessedAPITypes: [],
    NSPrivacyCollectedDataTypes: [
      {
        NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeFitness',
        NSPrivacyCollectedDataTypeLinked: true,
        NSPrivacyCollectedDataTypeTracking: false,
        NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
      },
    ],
  });
  const CAPACITOR = [
    { name: 'Capacitor.framework', hasManifest: true },
    { name: 'Cordova.framework', hasManifest: true },
  ];

  it('passes the committed manifest, in any key order, beside frameworks that carry theirs', () => {
    const reordered = Object.fromEntries(Object.entries(SOURCE).reverse());
    expect(privacyManifestProblems(reordered, SOURCE, CAPACITOR)).toEqual([]);
  });

  it('fails an app built without its manifest — one left out of the target', () => {
    expect(privacyManifestProblems(null, SOURCE, CAPACITOR)).toEqual([
      'the built app has no PrivacyInfo.xcprivacy: the manifest is not in the App target’s resources',
    ]);
  });

  it('fails a built manifest that is not the committed one, and one that tracks', () => {
    expect(
      privacyManifestProblems({ ...SOURCE, NSPrivacyCollectedDataTypes: [] }, SOURCE, CAPACITOR),
    ).toEqual([
      'the built PrivacyInfo.xcprivacy is not the one committed at apps/mobile/ios/App/App',
    ]);
    expect(
      privacyManifestProblems({ ...SOURCE, NSPrivacyTracking: true }, SOURCE, CAPACITOR),
    ).toHaveLength(2);
  });

  it('fails an embedded framework with no manifest of its own', () => {
    expect(
      privacyManifestProblems(SOURCE, SOURCE, [
        ...CAPACITOR,
        { name: 'Plugin.framework', hasManifest: false },
      ]),
    ).toEqual(['Frameworks/Plugin.framework has no PrivacyInfo.xcprivacy']);
  });

  it('reads the manifest the App target copies', () => {
    expect(SOURCE_PRIVACY_MANIFEST).toBe(
      join(ROOT, 'apps', 'mobile', 'ios', 'App', 'App', 'PrivacyInfo.xcprivacy'),
    );
    // The App target's Resources phase copies it into the `.app`.
    const project = read('apps', 'mobile', 'ios', 'App', 'App.xcodeproj', 'project.pbxproj');
    const resources = /\/\* Resources \*\/ = \{\s*isa = PBXResourcesBuildPhase;[\s\S]*?\};/.exec(
      project,
    )?.[0];
    expect(resources).toContain('PrivacyInfo.xcprivacy in Resources');
  });
});

/** The release document as committed: the place the answer is recorded. */
const RELEASE = read('apps', 'mobile', 'RELEASE.md');

/** A release document whose only record is `answer`. */
const recording = (/** @type {string} */ answer) =>
  `## 12. iOS\n\nRecorded value: \`ITSAppUsesNonExemptEncryption\` = \`${answer}\`\n`;

const NO_SINGLE_RECORD =
  'apps/mobile/RELEASE.md records no single answer: the record is one line ' +
  '"Recorded value: `ITSAppUsesNonExemptEncryption` = `YES`" or "… = `NO`"';

describe('export compliance — the built value against the recorded answer (#1777)', () => {
  it('reads exactly one recorded answer from RELEASE.md, and it is NO', () => {
    expect(recordedNonExemptEncryption(RELEASE)).toBe(false);
    expect(recordedNonExemptEncryption(recording('YES'))).toBe(true);
    expect(recordedNonExemptEncryption(recording('NO'))).toBe(false);
  });

  it('passes the plist this tree builds against the document as committed', () => {
    expect(encryptionProblems(BUILT, RELEASE)).toEqual([]);
  });

  it('fails a built value that disagrees with the record, either way round', () => {
    expect(encryptionProblems(built({ ITSAppUsesNonExemptEncryption: true }), RELEASE)).toEqual([
      'ITSAppUsesNonExemptEncryption is true, but apps/mobile/RELEASE.md records NO',
    ]);
    // The document decides, not this file: a YES record fails a NO build.
    expect(encryptionProblems(BUILT, recording('YES'))).toEqual([
      'ITSAppUsesNonExemptEncryption is false, but apps/mobile/RELEASE.md records YES',
    ]);
    expect(
      encryptionProblems(built({ ITSAppUsesNonExemptEncryption: true }), recording('YES')),
    ).toEqual([]);
  });

  it('fails a missing key, and one that is not a boolean', () => {
    // Missing: App Store Connect asks the questionnaire again on every upload.
    for (const value of [undefined, 'NO', 0, 'false']) {
      const shown = value === undefined ? 'missing' : JSON.stringify(value);
      expect(
        encryptionProblems(built({ ITSAppUsesNonExemptEncryption: value }), RELEASE),
        shown,
      ).toEqual([
        `ITSAppUsesNonExemptEncryption is ${shown}, but apps/mobile/RELEASE.md records NO`,
      ]);
    }
  });

  it('fails a document that records no answer, or more than one', () => {
    const misspelt = 'Recorded value: `ITSAppUsesNonExemptEncryption` is NO\n';
    const removed = RELEASE.replace(/^Recorded value: .*$/m, '');
    expect(removed).not.toBe(RELEASE);
    // A record quoted inside a sentence is not the record.
    const quoted =
      'Were it YES, the line would read Recorded value: `ITSAppUsesNonExemptEncryption` = `YES`\n';
    const two = `${recording('NO')}\n${recording('YES')}`;
    for (const document of [misspelt, removed, quoted, two, '']) {
      expect(recordedNonExemptEncryption(document)).toBeNull();
      expect(encryptionProblems(BUILT, document)).toEqual([NO_SINGLE_RECORD]);
    }
  });

  it('refuses what is not a dictionary', () => {
    expect(encryptionProblems(null, RELEASE)).toEqual(['the built Info.plist is not a dictionary']);
    expect(encryptionProblems([], RELEASE)).toEqual(['the built Info.plist is not a dictionary']);
  });
});

describe('the icon and launch screen the built Info.plist names — #1759', () => {
  it('fails an app with no icon set compiled into it, on iPhone or on iPad', () => {
    expect(builtAppProblems(built({ CFBundleIcons: undefined }))).toEqual([
      'CFBundleIcons.CFBundlePrimaryIcon.CFBundleIconName is undefined, not "AppIcon"',
    ]);
    expect(
      builtAppProblems(
        built({ 'CFBundleIcons~ipad': { CFBundlePrimaryIcon: { CFBundleIconName: 'Other' } } }),
      ),
    ).toEqual([
      'CFBundleIcons~ipad.CFBundlePrimaryIcon.CFBundleIconName is "Other", not "AppIcon"',
    ]);
  });

  it('fails a launch screen other than the storyboard', () => {
    expect(builtAppProblems(built({ UILaunchStoryboardName: undefined }))).toEqual([
      'UILaunchStoryboardName is undefined, not "LaunchScreen"',
    ]);
  });
});

/** The canvas the page starts on, in each appearance (`night-colours.test.ts`). */
const startingCanvas = (/** @type {boolean} */ devicePrefersDark) =>
  paletteColours(resolveTheme(DEFAULT_THEME_CHOICE, devicePrefersDark)).canvas;

const CANVAS = [0.06274509803921569, 0.07058823529411765, 0.08235294117647059, 1];

/**
 * What `xcrun assetutil --info` printed for the `Assets.car` of this tree's
 * own simulator build on 2026-11-29, cut to the fields the check reads, with
 * its header and the packed-image and multi-sized entries left in.
 */
const RENDITIONS = Object.freeze([
  { AssetStorageVersion: 'IBCocoaTouchImageCatalogTool-25012', Platform: 'ios' },
  {
    Name: 'LaunchBackground',
    AssetType: 'Color',
    Idiom: 'universal',
    Scale: 1,
    Colorspace: 'srgb',
    'Color components': CANVAS,
  },
  {
    Name: 'LaunchBackground',
    AssetType: 'Color',
    Idiom: 'universal',
    Scale: 1,
    Colorspace: 'srgb',
    'Color components': CANVAS,
    Appearance: 'UIAppearanceDark',
  },
  ...[
    ['marketing', 1, 1024],
    ['phone', 2, 40],
    ['phone', 2, 58],
    ['phone', 2, 80],
    ['phone', 2, 120],
    ['phone', 2, 180],
    ['pad', 2, 40],
    ['pad', 2, 58],
    ['pad', 2, 80],
    ['pad', 2, 152],
    ['pad', 2, 167],
    ['phone', 3, 60],
    ['phone', 3, 87],
    ['phone', 3, 120],
    ['phone', 3, 180],
  ].map(([Idiom, Scale, px]) => ({
    Name: 'AppIcon',
    AssetType: 'Icon Image',
    Idiom,
    Scale,
    PixelWidth: px,
    PixelHeight: px,
    Colorspace: 'srgb',
  })),
  ...[
    [1, 288],
    [2, 576],
    [3, 864],
  ].map(([Scale, px]) => ({
    Name: 'Splash',
    AssetType: 'Image',
    Idiom: 'universal',
    Scale,
    PixelWidth: px,
    PixelHeight: px,
    Colorspace: 'srgb',
  })),
  { Name: 'AppIcon', AssetType: 'MultiSized Image', Idiom: 'phone', Scale: 1 },
  {
    Name: 'ZZZZPackedAsset-2.1.0-gamut0',
    AssetType: 'PackedImage',
    Idiom: 'pad',
    Scale: 2,
    PixelWidth: 324,
    PixelHeight: 170,
  },
]);

/** @param {(entry: Record<string, unknown>) => Record<string, unknown> | null} change */
const renditions = (change) =>
  RENDITIONS.map((entry) => change({ ...entry })).filter((entry) => entry !== null);

describe('the built Assets.car — #1759', () => {
  it('passes the catalog this tree builds', () => {
    expect(builtAssetProblems(RENDITIONS)).toEqual([]);
  });

  it('fails a missing icon size, naming it', () => {
    const without167 = renditions((entry) =>
      entry['Name'] === 'AppIcon' && entry['PixelWidth'] === 167 ? null : entry,
    );
    expect(builtAssetProblems(without167)).toEqual([
      'the icon AppIcon has no pad@2x/167 px rendition',
    ]);
    // The iPhone's home-screen icon, at 3x.
    const without180 = renditions((entry) =>
      entry['Idiom'] === 'phone' && entry['Scale'] === 3 && entry['PixelWidth'] === 180
        ? null
        : entry,
    );
    expect(builtAssetProblems(without180)).toEqual([
      'the icon AppIcon has no phone@3x/180 px rendition',
    ]);
  });

  it('fails an icon at the wrong size, and the launch mark missing a scale', () => {
    const wrong = renditions((entry) =>
      entry['PixelWidth'] === 1024 ? { ...entry, PixelWidth: 512, PixelHeight: 512 } : entry,
    );
    expect(builtAssetProblems(wrong)).toEqual([
      'the icon AppIcon has no marketing@1x/1024 px rendition',
    ]);
    const noSplash = renditions((entry) =>
      entry['Name'] === 'Splash' && entry['Scale'] === 3 ? null : entry,
    );
    expect(builtAssetProblems(noSplash)).toEqual([
      'the launch image Splash has no universal@3x/864 px rendition',
    ]);
  });

  it('fails a launch background that is light, or that has no dark appearance', () => {
    const white = renditions((entry) =>
      entry['Appearance'] === 'UIAppearanceDark'
        ? { ...entry, 'Color components': [1, 1, 1, 1] }
        : entry,
    );
    expect(builtAssetProblems(white)).toEqual([
      'the launch background LaunchBackground in the dark appearance is #ffffff, not #101215',
    ]);
    const anyOnly = renditions((entry) =>
      entry['Appearance'] === 'UIAppearanceDark' ? null : entry,
    );
    expect(builtAssetProblems(anyOnly)).toEqual([
      'the launch background LaunchBackground in the dark appearance is missing, not #101215',
    ]);
    const translucent = renditions((entry) =>
      entry['Name'] === 'LaunchBackground' && entry['Appearance'] === undefined
        ? { ...entry, 'Color components': [...CANVAS.slice(0, 3), 0.5] }
        : entry,
    );
    expect(builtAssetProblems(translucent)).toEqual([
      'the launch background LaunchBackground in the any appearance is not one opaque sRGB colour, not #101215',
    ]);
  });

  it('refuses a listing that is not a list', () => {
    expect(builtAssetProblems({})).toEqual(['the built Assets.car listing is not a list']);
  });

  it('expects the launch background the page starts on, in each appearance', () => {
    expect(EXPECTED.launchBackground.any).toBe(startingCanvas(false));
    expect(EXPECTED.launchBackground.dark).toBe(startingCanvas(true));
    expect(EXPECTED.webViewBackground).toBe(startingCanvas(false));
    expect(EXPECTED.webViewBackground).toBe(startingCanvas(true));
  });

  it('expects exactly the sizes the icon set declares', () => {
    /** @type {{ images: { idiom: string, size: string, scale: string }[] }} */
    const set = JSON.parse(
      read(
        'apps',
        'mobile',
        'ios',
        'App',
        'App',
        'Assets.xcassets',
        'AppIcon.appiconset',
        'Contents.json',
      ),
    );
    const idiom = { iphone: 'phone', ipad: 'pad', 'ios-marketing': 'marketing' };
    const declared = set.images.map((image) => {
      const scale = Number.parseInt(image.scale, 10);
      const pixels = Number.parseFloat(image.size) * scale;
      return `${idiom[/** @type {keyof typeof idiom} */ (image.idiom)]}@${String(scale)}x/${String(pixels)}`;
    });
    expect([...declared].sort()).toEqual([...EXPECTED.icons].sort());
  });
});

describe('the third-party notices in the built app — #1758', () => {
  // The committed document is what `vite build` copies into dist and
  // `cap sync ios` into App/App/public, byte for byte; CI runs the same check
  // on the copy inside the built .app.
  const document = read('apps', 'web', 'public', 'licences', 'third-party.txt');
  const closure = JSON.parse(read('apps', 'mobile', 'ios-native-closure.json'));
  const embedded = ['Capacitor.framework', 'Cordova.framework'];

  it('passes the document this tree ships, with the frameworks CI saw embedded', () => {
    expect(builtNoticesProblems(document, closure, embedded)).toEqual([]);
  });

  it('fails a framework in the app that no listed package accounts for', () => {
    expect(builtNoticesProblems(document, closure, [...embedded, 'Extra.framework'])).toEqual([
      'Frameworks/Extra.framework is in the app and no package in ' +
        'apps/mobile/ios-native-closure.json puts it there: it ships with no notice',
    ]);
  });

  it('fails a listed framework the app no longer embeds', () => {
    expect(builtNoticesProblems(document, closure, ['Capacitor.framework'])).toEqual([
      'Cordova.framework is listed in apps/mobile/ios-native-closure.json and the app does ' +
        'not embed it: it no longer ships',
    ]);
  });

  it('fails an app with no notices file in it', () => {
    expect(builtNoticesProblems(null, closure, embedded)).toEqual([
      'public/licences/third-party.txt is not in the app, so no notice ships with it',
    ]);
  });

  it("fails a document missing a package's entry, licence text or contained NOTICE", () => {
    const [pkg] = closure.packages;
    const licence = pkg.licenceFile.text.trim();
    const notice = pkg.contains[0].notice.text.trim();
    expect(
      builtNoticesProblems(
        document.replace(`Name: ${pkg.identity}\n`, 'Name: x\n'),
        closure,
        embedded,
      ),
    ).toEqual([`the app's notices have no entry for ${pkg.identity} ${pkg.version}`]);
    expect(builtNoticesProblems(document.replaceAll(licence, '(gone)'), closure, embedded)).toEqual(
      [`the app's notices do not carry ${pkg.identity}'s licence text`],
    );
    expect(builtNoticesProblems(document.replaceAll(notice, '(gone)'), closure, embedded)).toEqual([
      `the app's notices do not carry the NOTICE of the code inside ${pkg.identity}`,
    ]);
  });

  it("fails a document missing a plugin's npm package, whose notice covers its Swift", () => {
    expect(
      builtNoticesProblems(
        document.replace('\nName: @capacitor/splash-screen\n', '\nName: x\n'),
        closure,
        embedded,
      ),
    ).toEqual([
      "the app's notices have no entry for @capacitor/splash-screen, which CapacitorSplashScreen is built from",
    ]);
  });

  it('reads a document written with CRLF line ends the same', () => {
    expect(builtNoticesProblems(document.replace(/\n/g, '\r\n'), closure, embedded)).toEqual([]);
  });
});

describe('the capacitor.config.json in the built app — #1759', () => {
  it('passes the config this tree syncs, and capacitor.config.ts is it', () => {
    expect(builtConfigProblems(config)).toEqual([]);
    expect(builtConfigProblems({ ios: { backgroundColor: '#101215' } })).toEqual([]);
  });

  it('fails a WebView left at Capacitor’s system background, or set light', () => {
    for (const ios of [{ scheme: 'App' }, { backgroundColor: '#ffffff' }, undefined]) {
      expect(builtConfigProblems({ ios }), JSON.stringify(ios)).toHaveLength(1);
    }
    expect(builtConfigProblems(null)).toHaveLength(1);
  });
});

/**
 * What `actool --output-format human-readable-text` printed on 2026-11-29
 * (Xcode 27.2) for this tree's catalog with the iPad Pro's 83.5 pt entry
 * taken out of the icon set and its picture left in.
 */
const ACTOOL_MISSING = [
  '/* com.apple.actool.document.warnings */',
  '/tmp/x/Assets.xcassets:./AppIcon.appiconset/(null)[2d][AppIcon-167.png]: warning: The app icon set "AppIcon" has an unassigned child.',
  '/tmp/x/Assets.xcassets:./AppIcon.appiconset: warning: A 83.5x83.5@2x app icon is required for iPad apps targeting iOS 9.0 and later',
  '/tmp/x/Assets.xcassets:./AppIcon.appiconset/(null)[2d][AppIcon-167.png]: warning: The app icon set "AppIcon" has an unassigned child.',
  '/* com.apple.actool.compilation-results */',
  '/tmp/out/AppIcon60x60@2x.png',
  '/tmp/out/Assets.car',
  '',
].join('\n');

describe('the asset compiler’s warnings — #1759', () => {
  it('passes a compile that printed only its results', () => {
    expect(
      actoolProblems(
        '/* com.apple.actool.compilation-results */\n/tmp/out/AppIcon60x60@2x.png\n/tmp/out/Assets.car\n',
      ),
    ).toEqual([]);
  });

  it('fails a missing icon size, which actool prints as a warning and exits 0 on', () => {
    const problems = actoolProblems(ACTOOL_MISSING);
    // Each line once: actool repeats itself.
    expect(problems).toHaveLength(2);
    expect(problems.some((line) => line.includes('83.5x83.5@2x app icon is required'))).toBe(true);
  });

  it('fails an error, and not a notice', () => {
    expect(
      actoolProblems('/x/Assets.xcassets: error: The file "Contents.json" could not be read.\n'),
    ).toHaveLength(1);
    expect(
      actoolProblems(
        '/x/Assets.xcassets:./AppIcon.appiconset/[][ipad][76x76][][][1x][][][][]: notice: 76x76@1x app icons only apply to iPad apps targeting releases of iOS prior to 10.0.\n',
      ),
    ).toEqual([]);
  });

  it('takes the control’s size out of the committed icon set, and refuses a set without it', () => {
    const path = [
      'apps',
      'mobile',
      'ios',
      'App',
      'App',
      'Assets.xcassets',
      'AppIcon.appiconset',
      'Contents.json',
    ];
    const committed = read(...path);
    const before = JSON.parse(committed).images;
    const after = JSON.parse(withoutIconSize(committed)).images;
    expect(after).toHaveLength(before.length - 1);
    expect(
      after.some(
        (/** @type {Record<string, string>} */ image) =>
          image['idiom'] === CONTROL_SIZE.idiom && image['size'] === CONTROL_SIZE.size,
      ),
    ).toBe(false);
    expect(() => withoutIconSize(withoutIconSize(committed))).toThrow(/no ipad 83\.5x83\.5@2x/);
  });
});

describe('the simulator launch', () => {
  const ipad = (/** @type {string} */ name, /** @type {string} */ udid) => ({
    name,
    udid,
    isAvailable: true,
    state: 'Shutdown',
  });

  it('chooses an iPad on the newest iOS runtime', () => {
    const list = {
      devices: {
        'com.apple.CoreSimulator.SimRuntime.iOS-26-2': [ipad('iPad (A16)', 'OLD')],
        'com.apple.CoreSimulator.SimRuntime.iOS-26-10': [
          { name: 'iPhone 17', udid: 'PHONE', isAvailable: true },
          ipad('iPad Air 11-inch (M4)', 'NEWEST'),
        ],
        'com.apple.CoreSimulator.SimRuntime.iOS-26-5': [ipad('iPad mini (A17 Pro)', 'MIDDLE')],
        'com.apple.CoreSimulator.SimRuntime.watchOS-26-0': [ipad('iPad lookalike', 'WATCH')],
      },
    };
    expect(simulatorFor(list)).toEqual({
      udid: 'NEWEST',
      name: 'iPad Air 11-inch (M4)',
      runtime: 'com.apple.CoreSimulator.SimRuntime.iOS-26-10',
    });
  });

  it('falls back to an older runtime when the newest has no iPad, and finds none in an empty list', () => {
    const list = {
      devices: {
        'com.apple.CoreSimulator.SimRuntime.iOS-26-5': [{ name: 'iPhone 17', udid: 'PHONE' }],
        'com.apple.CoreSimulator.SimRuntime.iOS-26-4': [
          { ...ipad('iPad (A16)', 'GONE'), isAvailable: false },
          ipad('iPad (A16)', 'HERE'),
        ],
      },
    };
    expect(simulatorFor(list)?.udid).toBe('HERE');
    expect(simulatorFor({ devices: {} })).toBeNull();
    expect(simulatorFor(null)).toBeNull();
  });

  it('reads the process id `simctl launch` prints', () => {
    expect(launchedPid('dev.openzigs.onyourleft: 45059\n', EXPECTED.bundleId)).toBe(45059);
    expect(launchedPid('dev.openzigs.onyourleft.spike: 1\n', EXPECTED.bundleId)).toBeNull();
    expect(
      launchedPid('An error was encountered processing the command\n', EXPECTED.bundleId),
    ).toBeNull();
  });

  it('sees the app running only while launchctl lists it with a process', () => {
    const listing = [
      'PID\tStatus\tLabel',
      '45059\t0\tUIKitApplication:dev.openzigs.onyourleft[3f1a][rb-legacy]',
      '312\t0\tcom.apple.springboard',
    ].join('\n');
    expect(runningPid(listing, EXPECTED.bundleId)).toBe(45059);
    // Exited: still listed, with no process.
    expect(
      runningPid(
        '-\t11\tUIKitApplication:dev.openzigs.onyourleft[3f1a][rb-legacy]\n',
        EXPECTED.bundleId,
      ),
    ).toBeNull();
    expect(runningPid('312\t0\tcom.apple.springboard\n', EXPECTED.bundleId)).toBeNull();
    // Another app whose id starts with this one's is not this one.
    expect(
      runningPid(
        '77\t0\tUIKitApplication:dev.openzigs.onyourleft.spike[aa][rb-legacy]\n',
        EXPECTED.bundleId,
      ),
    ).toBeNull();
  });

  it('waits the thirty seconds the issue asks for', () => {
    expect(STILL_RUNNING_AFTER_S).toBeGreaterThanOrEqual(30);
  });
});

describe('the Swift unit tests in the simulator — #1763', () => {
  const PASS = [
    "Test Case '-[RideRestorationCoreTests.RideRestorationTests testA]' passed (0.001 seconds).",
    `\t Executed ${String(SWIFT_TESTS_MINIMUM)} tests, with 0 failures (0 unexpected) in 0.007 (0.009) seconds`,
    '** TEST SUCCEEDED **',
  ].join('\n');

  it('passes a run of every case written, with no failure', () => {
    expect(swiftTestProblems(PASS, 0)).toEqual([]);
  });

  it('asks for exactly as many cases as RideRestorationTests.swift writes', () => {
    const written = read(
      'apps',
      'mobile',
      'ios',
      'App',
      'RideRestoration',
      'Tests',
      'RideRestorationCoreTests',
      'RideRestorationTests.swift',
    ).match(/^\s*func test\w*\(\)/gm);
    expect(written?.length).toBe(SWIFT_TESTS_MINIMUM);
  });

  it('fails a run that tested nothing, fewer cases than written, or any failure', () => {
    expect(swiftTestProblems('** TEST SUCCEEDED **', 0)).toEqual([
      'no `Executed N tests` summary: nothing was tested',
    ]);
    expect(
      swiftTestProblems(
        PASS.replace(`Executed ${String(SWIFT_TESTS_MINIMUM)} tests`, 'Executed 0 tests'),
        0,
      ),
    ).toEqual([`0 tests executed, fewer than the ${String(SWIFT_TESTS_MINIMUM)} written`]);
    expect(
      swiftTestProblems(
        PASS.replace('with 0 failures', 'with 1 failure').replace('TEST SUCCEEDED', 'TEST FAILED'),
        65,
      ),
    ).toEqual([
      'xcodebuild test exited 65',
      'no `** TEST SUCCEEDED **` line',
      `1 of ${String(SWIFT_TESTS_MINIMUM)} tests failed`,
    ]);
  });

  it('reads the last summary, which is the whole suite’s', () => {
    const nested = `\t Executed 1 test, with 1 failure (0 unexpected)\n${PASS}`;
    expect(swiftTestProblems(nested, 0)).toEqual([]);
  });
});

describe('resolving the Swift packages — #3565', () => {
  /**
   * An attempt that fails `failures` times and then succeeds, recording each
   * call, and a sleep that records each wait and returns at once.
   *
   * @param {number} failures
   */
  const scripted = (failures) => {
    const calls = {
      attempts: 0,
      waits: /** @type {number[]} */ ([]),
      log: /** @type {string[]} */ ([]),
    };
    return {
      calls,
      attempt: () => {
        calls.attempts += 1;
        return calls.attempts > failures
          ? { ok: true, output: 'Resolved source packages' }
          : {
              ok: false,
              output: `badResponseStatusCode(618) on attempt ${String(calls.attempts)}\n`,
            };
      },
      sleep: async (/** @type {number} */ ms) => {
        calls.waits.push(ms);
      },
      log: (/** @type {string} */ line) => {
        calls.log.push(line);
      },
    };
  };

  it('asks once, and waits for nothing, when the first resolve succeeds', async () => {
    const { calls, attempt, sleep, log } = scripted(0);
    expect(await withRetries(attempt, sleep, log)).toEqual({ ok: true, attempts: 1 });
    expect(calls).toEqual({ attempts: 1, waits: [], log: [] });
  });

  it('asks again after a failed download, waiting the stated 30 s, and passes', async () => {
    const { calls, attempt, sleep, log } = scripted(2);
    expect(await withRetries(attempt, sleep, log)).toEqual({ ok: true, attempts: 3 });
    expect(calls.waits).toEqual([30_000, 30_000]);
    // Each failure is in the log with what xcodebuild printed, not swallowed.
    expect(calls.log.filter((line) => line.includes('badResponseStatusCode(618)'))).toHaveLength(2);
    expect(calls.log[0]).toMatch(/^attempt 1 of 3 failed:\n/);
  });

  it('fails after three attempts, so a pin that does not exist still fails the job', async () => {
    const { calls, attempt, sleep, log } = scripted(Infinity);
    expect(await withRetries(attempt, sleep, log)).toEqual({ ok: false, attempts: 3 });
    expect(calls.attempts).toBe(3);
    // No wait after the last failure: it would only delay the red.
    expect(calls.waits).toEqual([30_000, 30_000]);
  });

  it('is bounded: three attempts, 30 s apart, at most a minute of waiting', () => {
    expect(RESOLVE_ATTEMPTS).toBe(3);
    expect(RESOLVE_WAIT_S).toBe(30);
  });

  it('holds the resolution to the committed pins, for the scheme the build builds', () => {
    const args = resolveArgs('/repo/App.xcodeproj', '/tmp/ios-packages');
    expect(args[0]).toBe('-resolvePackageDependencies');
    expect(args).toContain('-onlyUsePackageVersionsFromResolvedFile');
    expect(args[args.indexOf('-scheme') + 1]).toBe(config.ios.scheme);
    expect(args[args.indexOf('-project') + 1]).toBe('/repo/App.xcodeproj');
    expect(args[args.indexOf('-clonedSourcePackagesDirPath') + 1]).toBe('/tmp/ios-packages');
  });
});

// --- The job, read from the workflow -----------------------------------------

const WORKFLOW = read('.github', 'workflows', 'rules.yml');

/** A workflow with its comment lines removed: what runs, not what is said of it. */
const uncommented = (/** @type {string} */ text) => text.replace(/^\s*#.*\n/gm, '');

/**
 * One job's lines, comments out, from its key at two spaces to the next.
 *
 * @param {string} workflow
 * @param {string} id
 */
function jobOf(workflow, id) {
  const code = uncommented(workflow);
  const header = new RegExp(`^ {2}${id}:\\n`, 'm').exec(code);
  if (header === null) return '';
  const rest = code.slice(header.index + header[0].length);
  const next = rest.search(/^ {2}[A-Za-z_][\w-]*:\n/m);
  return header[0] + (next === -1 ? rest : rest.slice(0, next));
}

/**
 * Every reason the iOS job is not the job #1756 asked for. Empty on the
 * workflow as committed; the cases below feed it altered copies.
 *
 * @param {string} workflow
 * @returns {string[]}
 */
function iosJobProblems(workflow) {
  const job = jobOf(workflow, 'ios');
  if (job === '') return ['rules.yml has no `ios` job'];
  const problems = [];
  const runsOn = /^ {4}runs-on: (.+)$/m.exec(job)?.[1]?.trim();
  // Exactly the standard label: every `-large` / `-xlarge` one is billed.
  if (runsOn !== 'macos-latest') problems.push(`runs-on is ${String(runsOn)}, not macos-latest`);
  const uses = [...job.matchAll(/^ +(?:- )?uses: (\S+)/gm)].map((match) => String(match[1]));
  if (uses.length === 0) problems.push('the job uses no action at all');
  for (const action of uses) {
    if (!/^[\w-]+\/[\w-]+@[0-9a-f]{40}$/.test(action))
      problems.push(`${action} is not pinned to a commit`);
  }
  if (/pull_request_target/.test(uncommented(workflow)))
    problems.push('pull_request_target is banned');
  const developerDir =
    /^ {6}DEVELOPER_DIR: \/Applications\/Xcode_(\d+)(?:\.\d+)*\.app\/Contents\/Developer$/m.exec(
      job,
    );
  if (developerDir === null) problems.push('the job selects no Xcode through DEVELOPER_DIR');
  else if (Number(developerDir[1]) < XCODE_FLOOR) {
    problems.push(`the job selects Xcode ${String(developerDir[1])}, below the floor`);
  }
  for (const command of [
    'pnpm install --frozen-lockfile',
    'node apps/mobile/tools/ios-ci.mjs xcode',
    'node apps/mobile/tools/ios-ci.mjs catalog apps/mobile/ios/App/App/Assets.xcassets',
    'node apps/mobile/tools/ios-ci.mjs boot',
    'pnpm --filter @onyourleft/mobile exec cap sync ios',
    'node apps/mobile/tools/ios-ci.mjs built-app ',
    'node apps/mobile/tools/ios-ci.mjs launch ',
    'node apps/mobile/tools/ios-ci.mjs swift-tests apps/mobile/ios/App/RideRestoration',
  ]) {
    if (!job.includes(command)) problems.push(`the job does not run \`${command.trim()}\``);
  }
  const scheme = /xcodebuild [^\n]*-scheme (\S+)/.exec(job)?.[1];
  if (scheme !== config.ios.scheme) {
    problems.push(
      `xcodebuild builds the scheme ${String(scheme)}, not capacitor.config.ts’s ${config.ios.scheme}`,
    );
  }
  if (!/CODE_SIGNING_ALLOWED=NO/.test(job)) problems.push('the build is not unsigned');
  if (/secrets\./.test(job)) problems.push('the job reads a secret');
  // Each check reads the app the build step wrote.
  const products = [...job.matchAll(/ios-ci\.mjs (?:built-app|launch) "([^"]+)"/g)].map(
    (match) => match[1],
  );
  const derived = /-derivedDataPath "([^"]+)"/.exec(job)?.[1];
  for (const product of products) {
    if (
      derived === undefined ||
      product !== `${derived}/Build/Products/Debug-iphonesimulator/App.app`
    ) {
      problems.push(`a check reads ${String(product)}, which the build step does not write`);
    }
  }
  problems.push(...packageProblems(job));
  // #3615, #4676: it runs on the filter's word and no other. An `if:` on the
  // event alone would leave the build out of a pull request that changes the
  // native project, which scripts/never-acquired.sh counts on having built.
  if (/^ {4}needs: (.+)$/m.exec(job)?.[1] !== 'changes')
    problems.push('the job does not wait for the change filter');
  const condition = /^ {4}if: (.+)$/m.exec(job)?.[1];
  if (condition !== "needs.changes.outputs.ios == 'true'")
    problems.push(`the job runs on \`${String(condition)}\`, not on the filter’s word`);
  const rules = jobOf(workflow, 'rules');
  const needs = (/^ {4}needs: \[(.*)\]$/m.exec(rules)?.[1] ?? '').split(',').map((id) => id.trim());
  if (!needs.includes('ios')) problems.push('the required `rules` job does not need `ios`');
  return problems;
}

const PACKAGE_RESOLVED =
  'apps/mobile/ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved';

/**
 * #3565: the Swift packages come from a cache keyed on the pins, or from a
 * resolve step that retries, and the build fetches none itself.
 *
 * @param {string} job
 * @returns {string[]}
 */
function packageProblems(job) {
  const problems = [];
  const cacheAt = job.search(/^ +uses: actions\/cache@/m);
  const resolveAt = job.indexOf('node apps/mobile/tools/ios-ci.mjs resolve ');
  const buildAt = job.search(/xcodebuild -project /);
  if (resolveAt === -1)
    problems.push('the job does not resolve the Swift packages before the build');
  else if (buildAt !== -1 && resolveAt > buildAt)
    problems.push('the packages resolve after the build');
  if (cacheAt === -1) problems.push('the job does not cache the Swift packages');
  else if (resolveAt !== -1 && cacheAt > resolveAt)
    problems.push('the cache is restored after the resolve');
  // One directory, three spellings of it: `${{ runner.temp }}` in the cache's
  // `with:`, `$RUNNER_TEMP` in the shell.
  const dirs = {
    cached: /^ +path: \$\{\{ runner\.temp \}\}(\S+)$/m.exec(job)?.[1],
    resolved: /ios-ci\.mjs resolve "\$RUNNER_TEMP([^"]+)"/.exec(job)?.[1],
    built: /-clonedSourcePackagesDirPath "\$RUNNER_TEMP([^"]+)"/.exec(job)?.[1],
  };
  if (new Set(Object.values(dirs)).size !== 1 || dirs.built === undefined) {
    problems.push(
      `the cache, the resolve and the build name different package directories: ${JSON.stringify(dirs)}`,
    );
  }
  const key = /^ +key: (.+)$/m.exec(job)?.[1] ?? '';
  if (!key.includes(`hashFiles('${PACKAGE_RESOLVED}'`))
    problems.push('the cache key does not hash Package.resolved');
  if (/^ +restore-keys:/m.test(job)) problems.push('the cache restores on a partial key');
  const build = buildAt === -1 ? '' : job.slice(buildAt);
  for (const flag of [
    '-onlyUsePackageVersionsFromResolvedFile',
    '-disableAutomaticPackageResolution',
  ]) {
    if (!build.includes(` ${flag} `)) problems.push(`the build does not pass ${flag}`);
  }
  return problems;
}

describe('the `ios` job of rules.yml — #1756', () => {
  it('is the job the issue asked for', () => {
    expect(iosJobProblems(WORKFLOW)).toEqual([]);
  });

  it('goes red on any runner label but macos-latest, billed ones first', () => {
    for (const label of [
      'macos-latest-xlarge',
      'macos-latest-large',
      'macos-26-xlarge',
      'macos-26',
      'ubuntu-latest',
    ]) {
      const altered = WORKFLOW.replace(/^ {4}runs-on: macos-latest$/m, `    runs-on: ${label}`);
      expect(altered, label).not.toBe(WORKFLOW);
      expect(iosJobProblems(altered), label).toEqual([`runs-on is ${label}, not macos-latest`]);
    }
  });

  it('goes red on an action pinned to a tag', () => {
    const altered = WORKFLOW.replace(
      /(^ {2}ios:\n[\s\S]*?uses: actions\/setup-node@)[0-9a-f]{40}/m,
      '$1v7',
    );
    expect(altered).not.toBe(WORKFLOW);
    expect(iosJobProblems(altered)).toEqual(['actions/setup-node@v7 is not pinned to a commit']);
  });

  it('goes red when the required check stops waiting for it', () => {
    // `ios` taken out of the list wherever it stands in it (#3879): a list
    // that merely puts it somewhere other than last is not this failure.
    const altered = WORKFLOW.replace(
      /^( {4}needs: \[)(.*)\]$/m,
      (_line, head, list) =>
        `${head}${String(list)
          .split(',')
          .map((id) => id.trim())
          .filter((id) => id !== 'ios')
          .join(', ')}]`,
    );
    expect(altered).not.toBe(WORKFLOW);
    expect(iosJobProblems(altered)).toEqual(['the required `rules` job does not need `ios`']);
  });

  it('goes red when it runs on anything but the change filter’s word — #4676', () => {
    const filtered = "    if: needs.changes.outputs.ios == 'true'\n";
    expect(WORKFLOW.split(filtered)).toHaveLength(2);
    // The condition the test shards have, which no pull request meets.
    const queueOnly = "github.event_name != 'pull_request'";
    expect(iosJobProblems(WORKFLOW.replace(filtered, `    if: ${queueOnly}\n`))).toEqual([
      `the job runs on \`${queueOnly}\`, not on the filter’s word`,
    ]);
    expect(iosJobProblems(WORKFLOW.replace(filtered, ''))).toEqual([
      'the job runs on `undefined`, not on the filter’s word',
    ]);
    const unfiltered = WORKFLOW.replace(/(^ {2}ios:\n(?: {4}.*\n)*?) {4}needs: changes\n/m, '$1');
    expect(unfiltered).not.toBe(WORKFLOW);
    expect(iosJobProblems(unfiltered)).toEqual(['the job does not wait for the change filter']);
  });

  it('is asked for by the native project and the install, not by web code — #4676', () => {
    const asks = (/** @type {string} */ path) =>
      spawnSync('bash', [join(ROOT, 'scripts', 'ios-affected.sh'), '--classify'], {
        input: `${path}\n`,
        encoding: 'utf8',
      }).stdout.trim();
    for (const path of [
      'apps/mobile/tools/ios-ci.mjs',
      PACKAGE_RESOLVED,
      'pnpm-lock.yaml',
      '.github/workflows/rules.yml',
      '.github/workflows/ios-release.yml',
    ]) {
      expect(asks(path), path).toBe('true');
    }
    for (const path of ['apps/web/src/main.tsx', 'packages/sensors/src/index.ts']) {
      expect(asks(path), path).toBe('false');
    }
  });

  it('goes red when no Xcode is selected, or one below the floor', () => {
    const unselected = WORKFLOW.replace(/^ {6}DEVELOPER_DIR: .*\n/m, '');
    expect(unselected).not.toBe(WORKFLOW);
    expect(iosJobProblems(unselected)).toEqual(['the job selects no Xcode through DEVELOPER_DIR']);
    const old = WORKFLOW.replace(/Xcode_\d+(\.\d+)*\.app/, 'Xcode_16.4.app');
    expect(iosJobProblems(old)).toEqual(['the job selects Xcode 16, below the floor']);
  });

  it('goes red when the Swift unit tests are dropped — #1763', () => {
    const dropped = WORKFLOW.replace(
      /^ +run: node apps\/mobile\/tools\/ios-ci\.mjs swift-tests .*\n/m,
      '',
    );
    expect(dropped).not.toBe(WORKFLOW);
    expect(iosJobProblems(dropped)).toEqual([
      'the job does not run `node apps/mobile/tools/ios-ci.mjs swift-tests apps/mobile/ios/App/RideRestoration`',
    ]);
  });

  it('goes red when a check is dropped or reads another path', () => {
    const dropped = WORKFLOW.replace(
      /^ +run: node apps\/mobile\/tools\/ios-ci\.mjs launch .*\n/m,
      '',
    );
    expect(dropped).not.toBe(WORKFLOW);
    expect(iosJobProblems(dropped)).toEqual([
      'the job does not run `node apps/mobile/tools/ios-ci.mjs launch`',
    ]);
    const elsewhere = WORKFLOW.replace(
      /(ios-ci\.mjs built-app ")[^"]+"/,
      '$1apps/mobile/ios/App/App.app"',
    );
    expect(iosJobProblems(elsewhere)).toEqual([
      'a check reads apps/mobile/ios/App/App.app, which the build step does not write',
    ]);
  });

  it('goes red when the Swift packages are not cached, not resolved first, or fetched by the build — #3565', () => {
    const uncached = WORKFLOW.replace(/^ +uses: actions\/cache@.*\n/m, '');
    expect(uncached).not.toBe(WORKFLOW);
    expect(iosJobProblems(uncached)).toEqual(['the job does not cache the Swift packages']);

    const unresolved = WORKFLOW.replace(
      /^ +run: node apps\/mobile\/tools\/ios-ci\.mjs resolve .*\n/m,
      '',
    );
    expect(unresolved).not.toBe(WORKFLOW);
    expect(iosJobProblems(unresolved)).toEqual([
      'the job does not resolve the Swift packages before the build',
      'the cache, the resolve and the build name different package directories: {"cached":"/ios-packages","built":"/ios-packages"}',
    ]);

    for (const flag of [
      '-disableAutomaticPackageResolution',
      '-onlyUsePackageVersionsFromResolvedFile',
    ]) {
      const fetching = WORKFLOW.replace(new RegExp(`^ +${flag} \\\\\\n`, 'm'), '');
      expect(fetching, flag).not.toBe(WORKFLOW);
      expect(iosJobProblems(fetching), flag).toEqual([`the build does not pass ${flag}`]);
    }

    const elsewhere = WORKFLOW.replace(
      /(-clonedSourcePackagesDirPath "\$RUNNER_TEMP)[^"]+"/,
      '$1/other"',
    );
    expect(elsewhere).not.toBe(WORKFLOW);
    expect(iosJobProblems(elsewhere)).toEqual([
      'the cache, the resolve and the build name different package directories: {"cached":"/ios-packages","resolved":"/ios-packages","built":"/other"}',
    ]);
  });

  it('keys the cache on the pins alone, never a partial key — #3565', () => {
    expect(read(...PACKAGE_RESOLVED.split('/'))).toMatch(/"identity" : "capacitor-swift-pm"/);
    const unkeyed = WORKFLOW.replace(`hashFiles('${PACKAGE_RESOLVED}', `, 'hashFiles(');
    expect(unkeyed).not.toBe(WORKFLOW);
    expect(iosJobProblems(unkeyed)).toEqual(['the cache key does not hash Package.resolved']);
    const partial = WORKFLOW.replace(
      /^( +)(key: ios-packages-.*)$/m,
      '$1$2\n$1restore-keys: ios-packages-',
    );
    expect(partial).not.toBe(WORKFLOW);
    expect(iosJobProblems(partial)).toEqual(['the cache restores on a partial key']);
  });

  it('builds the scheme capacitor.config.ts names', () => {
    expect(config.ios.scheme).toBe('App');
    const other = WORKFLOW.replace('-scheme App ', '-scheme Other ');
    expect(other).not.toBe(WORKFLOW);
    expect(iosJobProblems(other)).toEqual([
      'xcodebuild builds the scheme Other, not capacitor.config.ts’s App',
    ]);
  });
});

describe('the signed product, read back by the iOS release workflow — #1778', () => {
  const TEAM = 'FAKETEAM42';
  const PACKAGE_VERSION = JSON.parse(read('apps', 'mobile', 'package.json')).version;

  /** What a distribution-signed release reads as: the shape every case alters. */
  const release = () => ({
    /** @type {string | null} */
    authority: 'Apple Distribution',
    /** @type {Record<string, unknown> | null} */
    entitlements: {
      'application-identifier': `${TEAM}.${EXPECTED.bundleId}`,
      'beta-reports-active': true,
      'com.apple.developer.team-identifier': TEAM,
      'get-task-allow': false,
      'keychain-access-groups': [`${TEAM}.*`],
    },
    /** @type {Record<string, unknown>} */
    info: {
      CFBundleIdentifier: EXPECTED.bundleId,
      CFBundleShortVersionString: PACKAGE_VERSION,
      CFBundleVersion: '301',
    },
    packageVersion: PACKAGE_VERSION,
    buildNumber: '301',
  });

  it('passes a release signed for the App Store', () => {
    expect(signedAppProblems(release())).toEqual([]);
  });

  it('allows no HealthKit entitlement (D-6)', () => {
    expect(RELEASE_ENTITLEMENTS.filter((key) => /healthkit/i.test(key))).toEqual([]);
  });

  it('goes red on a HealthKit entitlement, or any other key the allow-list does not name', () => {
    for (const key of [
      'com.apple.developer.healthkit',
      'com.apple.developer.healthkit.access',
      'aps-environment',
    ]) {
      const signed = release();
      signed.entitlements = { ...signed.entitlements, [key]: true };
      expect(signedAppProblems(signed), key).toEqual([
        `the entitlement ${key} is not in the allow-list RELEASE_ENTITLEMENTS`,
      ]);
    }
  });

  it('goes red on a bundle ID other than D-12’s', () => {
    const signed = release();
    signed.info = { ...signed.info, CFBundleIdentifier: 'dev.openzigs.other' };
    expect(signedAppProblems(signed)).toEqual([
      `the bundle ID is "dev.openzigs.other", not ${EXPECTED.bundleId}`,
    ]);
  });

  it('goes red on a signature whose application-identifier names another app or team', () => {
    const other = release();
    other.entitlements = {
      ...other.entitlements,
      'application-identifier': `${TEAM}.dev.openzigs.other`,
    };
    expect(signedAppProblems(other)).toEqual([
      `the signed application-identifier "${TEAM}.dev.openzigs.other" is not <team>.${EXPECTED.bundleId}`,
    ]);
    const team = release();
    team.entitlements = {
      ...team.entitlements,
      'application-identifier': `OTHERTEAM1.${EXPECTED.bundleId}`,
    };
    expect(signedAppProblems(team)).toEqual([
      'the signed application-identifier is not under the signing team',
    ]);
  });

  it('goes red on a version other than the package’s', () => {
    const signed = release();
    signed.info = { ...signed.info, CFBundleShortVersionString: '1.0' };
    expect(signedAppProblems(signed)).toEqual([
      `the version is "1.0", not apps/mobile/package.json's ${PACKAGE_VERSION}`,
    ]);
  });

  it('goes red on a build number other than the run’s, the project’s own 1 included (#1779)', () => {
    for (const built of ['1', '302', 301, undefined]) {
      const signed = release();
      signed.info = { ...signed.info, CFBundleVersion: built };
      expect(signedAppProblems(signed), String(built)).toEqual([
        `the build number is ${JSON.stringify(built)}, not the run's 301`,
      ]);
    }
  });

  // The workflow can be started from any branch, so no pull request need have read this app.
  it('goes red on any AccessorySetupKit key, as the built app does (#5033, ADR 0120)', () => {
    for (const key of [
      'NSAccessorySetupKitSupports',
      'NSAccessorySetupBluetoothServices',
      'NSAccessorySetupBluetoothNames',
      'NSAccessorySetupBluetoothCompanyIdentifiers',
    ]) {
      const signed = release();
      signed.info = { ...signed.info, [key]: [] };
      expect(signedAppProblems(signed), key).toEqual([
        `${key} is declared, which takes pairing away from the app's own list (ADR 0120)`,
      ]);
    }
  });

  it('goes red on a debuggable, development-signed, ad hoc or unsigned app', () => {
    const debuggable = release();
    debuggable.entitlements = { ...debuggable.entitlements, 'get-task-allow': true };
    expect(signedAppProblems(debuggable)).toEqual([
      'get-task-allow is true: a debuggable development signature, not a release',
    ]);
    const development = release();
    development.authority = 'Apple Development';
    expect(signedAppProblems(development)).toEqual([
      'the app is signed by Apple Development, not Apple Distribution',
    ]);
    const unsigned = release();
    unsigned.authority = null;
    unsigned.entitlements = null;
    expect(signedAppProblems(unsigned)).toEqual([
      'the app has no signing authority: it is unsigned or ad hoc signed',
      'the signature carries no entitlements dictionary',
    ]);
  });

  it('reads the certificate kind from the leaf authority codesign prints', () => {
    const described = [
      'Executable=/tmp/Payload/App.app/App',
      'Identifier=dev.openzigs.onyourleft',
      'Authority=Apple Distribution: Example Org (FAKETEAM42)',
      'Authority=Apple Worldwide Developer Relations Certification Authority',
      'Authority=Apple Root CA',
    ].join('\n');
    expect(signingAuthority(described)).toBe('Apple Distribution');
    expect(signingAuthority('Executable=/tmp/App\nSignature=adhoc\n')).toBeNull();
    expect(signingAuthority('code object is not signed at all\n')).toBeNull();
  });
});
