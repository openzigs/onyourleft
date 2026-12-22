#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The three checks the `ios` job of `.github/workflows/rules.yml` makes of the
 * iOS app it builds (#1756). Each reads the thing a release would ship, not a
 * source file that is supposed to become it:
 *
 *   node apps/mobile/tools/ios-ci.mjs xcode
 *       the Xcode `xcodebuild` actually runs is at least Apple's upload floor —
 *       the iOS counterpart of `REL002`
 *   node apps/mobile/tools/ios-ci.mjs catalog <Assets.xcassets>
 *       the asset catalog compiled by Apple's own asset compiler, `actool`,
 *       with a warning or an error from it a failure (#1759): `actool` says a
 *       required icon size is missing only as a warning and exits 0, and
 *       `xcodebuild` builds on through one. Then the same compile of a copy
 *       with one required size taken out, which must fail, so a compiler that
 *       stopped saying so turns this red rather than quietly green
 *   node apps/mobile/tools/ios-ci.mjs built-app <App.app>
 *       the BUILT `.app`'s Info.plist, read through `plutil`: the bundle ID, the
 *       device families, the deployment target, the usage strings, exactly
 *       the background modes the shipped features use, the export-compliance
 *       value `RELEASE.md` records (#1777), and the icon and launch screen it
 *       names; its compiled `Assets.car`, read through `assetutil`:
 *       every icon size for iPhone and iPad, the launch mark, and the launch
 *       background in each appearance (#1759); the `capacitor.config.json`
 *       Capacitor reads at start, for the WebView's background; and its privacy
 *       manifest (#1775): present, the committed one, and one in every
 *       embedded framework; and the third-party notices file inside it (#1758):
 *       every framework it embeds accounted for by the reviewed iOS closure
 *       and every listed one embedded, and every listed package's licence and
 *       notice text in it
 *   node apps/mobile/tools/ios-ci.mjs boot
 *       starts the simulator's boot early in the job, so it overlaps the build
 *   node apps/mobile/tools/ios-ci.mjs resolve <packages-dir>
 *       the app's Swift packages resolved into the directory the job caches,
 *       held to the committed `Package.resolved`, asked for up to
 *       {@link RESOLVE_ATTEMPTS} times {@link RESOLVE_WAIT_S} s apart, so a
 *       GitHub release download that blips does not fail the job (#3565)
 *   node apps/mobile/tools/ios-ci.mjs launch <App.app>
 *       the app installed in a booted iPad simulator, launched, and the same
 *       process still running {@link STILL_RUNNING_AFTER_S} seconds later — a
 *       crash at start-up from a missing key or plugin ends it sooner
 *   node apps/mobile/tools/ios-ci.mjs signed-ipa <App.ipa> <build-number>
 *       `.github/workflows/ios-release.yml`'s read-back (#1778): the app inside
 *       the SIGNED `.ipa`, its signature verified and Apple Distribution, its
 *       entitlements read with `codesign` and every one in the committed
 *       allow-list {@link RELEASE_ENTITLEMENTS}, not debuggable, its bundle ID
 *       and version the release's, and its build number the one the workflow
 *       derived for the run (#1779)
 *
 * ⚠️ macOS only, like the job: `plutil` and `xcrun simctl` are Apple's. The
 * decisions — what a version string, a plist, a device list or a `launchctl`
 * listing means — are pure functions exported below, and
 * `ios-ci.test.mjs` drives them with synthetic input on any machine.
 *
 * ⚠️ Under `tools/` rather than `scripts/`, as `webview-probe.mjs` is: it needs
 * Xcode, so it can never be a bare-clone repository check.
 */

import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The repository root, from this file's place in it. */
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/**
 * Apple's upload floor: since 2026-04-28 an app uploaded to App Store Connect
 * must be built with Xcode 26 or later, on an iOS 26 SDK.
 */
export const XCODE_FLOOR = 26;

/** How long the launched app must stay up, in seconds (#1756's criterion). */
export const STILL_RUNNING_AFTER_S = 30;

/**
 * What the built Info.plist must say.
 *
 * - `bundleId`: D-12, and the `appId` of `capacitor.config.ts` (the test holds
 *   the two to one string).
 * - `deviceFamily`: D-3, a universal app — 1 is iPhone, 2 is iPad.
 * - `minimumOS`: D-9, ruled 17 on 2026-11-26 (#1765).
 * - `backgroundModes`: D-7 follows spike S1 (#1753). With D-9 at 17 the iOS 26
 *   workout session (V3) is out, and D-10 rules out the location session
 *   (V2); S1's V1 passed and was ruled on 2026-11-30, and it needs
 *   `bluetooth-central` and nothing else. A key no shipped feature uses is an
 *   App Review rejection (guideline 2.5.4), so the list is EXACT, and
 *   `ios-ci.test.mjs` holds it to the ride keep-alive's own list (#1765,
 *   `src/recording/ride-keep-alive.ts`).
 * - `usageDescriptions`: the plugin's documentation says the app crashes on
 *   first Bluetooth use without the Bluetooth string, and the camera (#383)
 *   needs its own. The local-network string is #1774's: iOS shows it the
 *   first time the app's native request reaches the rider's own computer.
 * - `localNetworking`: #1774. ATS refuses plain `http:` to an IP address
 *   unless `NSAppTransportSecurity.NSAllowsLocalNetworking` is true, and that
 *   is the one request the rider's computer is reached by
 *   (`apps/mobile/src/http/analysis-http.ts`). `NSAllowsArbitraryLoads` is
 *   refused, present at all: it would open every `http:` host, not the local
 *   network. `NSBonjourServices` is refused too: the path refuses `.local`
 *   names (`apps/web/src/camera/analysis-endpoint.ts`), so nothing browses.
 * - `iconName`, `icons`: #1759 with D-3, the brand icon (the Android
 *   launcher's, `apps/web/tools/brand/brand.json`) at every size iOS 17 draws
 *   for iPhone and for iPad — the home screen, Spotlight, Settings and
 *   notifications — and the 1024 px App Store icon, as `assetutil` names each
 *   rendition: an idiom, a scale and a width in pixels. No iPad size at 1x:
 *   every iPad that runs iOS 17 has a 2x screen, `actool` calls 76 pt at 1x a
 *   size only iOS 9 and earlier used, and at 20 px the mark's resampling
 *   reaches the icon's edge, which `brand/provenance.test.ts` refuses.
 * - `launchStoryboard`, `launchBackground`, `splash`: #1759. The launch
 *   screen's background is the colour set `LaunchBackground`, one colour per
 *   system appearance, each the canvas the page STARTS on in that appearance
 *   (`theme-selection.ts` `DEFAULT_THEME_CHOICE`; `ios-ci.test.mjs` holds these
 *   to it), and the mark on it is the image set `Splash` at 1x, 2x and 3x.
 * - `webViewBackground`: #1759, `capacitor.config.ts` `ios.backgroundColor`,
 *   as `cap sync` writes it into the app.
 * - `accessorySetup`: #3604, ADR 0111, Apple's accessory sheet on iOS 18+.
 *   `NSAccessorySetupKitSupports` is exactly `Bluetooth`, and the services are
 *   exactly the four the sheet lists (`src/ble/accessory-setup.ts`). The name
 *   and company-identifier lists must not be EMPTY: an empty one crashed the
 *   app at launch in spike 0045 (§2.1 S1, S2), which no simulator launch here
 *   would show, because the simulator invalidates the session.
 *
 * `ITSAppUsesNonExemptEncryption` is not here: its expected value is the
 * answer `RELEASE.md` records (#1777), read by {@link encryptionProblems}.
 */
export const EXPECTED = Object.freeze({
  bundleId: 'dev.openzigs.onyourleft',
  deviceFamily: Object.freeze([1, 2]),
  minimumOS: '17.0',
  backgroundModes: Object.freeze(['bluetooth-central']),
  usageDescriptions: Object.freeze([
    'NSBluetoothAlwaysUsageDescription',
    'NSCameraUsageDescription',
    'NSLocalNetworkUsageDescription',
  ]),
  localNetworking: true,
  iconName: 'AppIcon',
  icons: Object.freeze([
    // iPhone: notification 20 pt, Settings 29 pt, Spotlight 40 pt, home 60 pt.
    'phone@2x/40',
    'phone@3x/60',
    'phone@2x/58',
    'phone@3x/87',
    'phone@2x/80',
    'phone@3x/120',
    'phone@2x/120',
    'phone@3x/180',
    // iPad: the same three small sizes, home 76 pt, iPad Pro home 83.5 pt.
    'pad@2x/40',
    'pad@2x/58',
    'pad@2x/80',
    'pad@2x/152',
    'pad@2x/167',
    // The App Store's.
    'marketing@1x/1024',
  ]),
  launchStoryboard: 'LaunchScreen',
  launchBackground: Object.freeze({ any: '#101215', dark: '#101215' }),
  splash: Object.freeze(['universal@1x/288', 'universal@2x/576', 'universal@3x/864']),
  webViewBackground: '#101215',
  accessorySetup: Object.freeze({
    supports: Object.freeze(['Bluetooth']),
    services: Object.freeze(['1816', '1818', '180D', '1826']),
  }),
});

/**
 * The size of the asset catalog's icon set that the `catalog` check takes out
 * of a copy, to see the compiler refuse it: the iPad Pro's home-screen icon,
 * a size `actool` requires of an app for iPad.
 */
export const CONTROL_SIZE = Object.freeze({ idiom: 'ipad', size: '83.5x83.5', scale: '2x' });

/**
 * The version `xcodebuild -version` prints on its first line, `Xcode 26.6`, or
 * `null` when there is none to read.
 *
 * @param {string} text
 * @returns {{ major: number, minor: number, patch: number } | null}
 */
export function parseXcodeVersion(text) {
  const match = /^Xcode (\d+)(?:\.(\d+))?(?:\.(\d+))?[ \t]*$/m.exec(text);
  if (match === null) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2] ?? 0),
    patch: Number(match[3] ?? 0),
  };
}

/**
 * Every reason the selected Xcode cannot build this app for upload: none when
 * it is at least the floor. Unreadable output is a failure, not a pass.
 *
 * @param {string} text what `xcodebuild -version` printed
 * @param {number} [floor]
 * @returns {string[]}
 */
export function xcodeProblems(text, floor = XCODE_FLOOR) {
  const version = parseXcodeVersion(text);
  if (version === null) {
    return [
      `no Xcode version in what \`xcodebuild -version\` printed: ${JSON.stringify(text.trim())}`,
    ];
  }
  if (version.major < floor) {
    const shown = `${String(version.major)}.${String(version.minor)}`;
    return [
      `Xcode ${shown} is older than Apple's upload floor, Xcode ${String(floor)} (since 2026-04-28)`,
    ];
  }
  return [];
}

/** @param {readonly unknown[]} values */
const sortedText = (values) => JSON.stringify([...values].map(String).sort());

/**
 * Every way a built Info.plist, as JSON, differs from {@link EXPECTED}.
 *
 * @param {unknown} info the plist, as `plutil -convert json` reads it
 * @param {typeof EXPECTED} [expected]
 * @returns {string[]}
 */
export function builtAppProblems(info, expected = EXPECTED) {
  if (info === null || typeof info !== 'object' || Array.isArray(info)) {
    return ['the built Info.plist is not a dictionary'];
  }
  /** @type {Record<string, unknown>} */
  const plist = /** @type {Record<string, unknown>} */ (info);
  const problems = [];

  if (plist['CFBundleIdentifier'] !== expected.bundleId) {
    problems.push(
      `CFBundleIdentifier is ${JSON.stringify(plist['CFBundleIdentifier'])}, not ${JSON.stringify(expected.bundleId)}`,
    );
  }

  const family = plist['UIDeviceFamily'];
  if (
    !Array.isArray(family) ||
    !family.every((value) => typeof value === 'number') ||
    sortedText(family) !== sortedText(expected.deviceFamily)
  ) {
    problems.push(
      `UIDeviceFamily is ${JSON.stringify(family)}, not ${JSON.stringify(expected.deviceFamily)} (iPhone and iPad)`,
    );
  }

  if (plist['MinimumOSVersion'] !== expected.minimumOS) {
    problems.push(
      `MinimumOSVersion is ${JSON.stringify(plist['MinimumOSVersion'])}, not ${JSON.stringify(expected.minimumOS)}`,
    );
  }

  for (const key of expected.usageDescriptions) {
    const value = plist[key];
    // An unexpanded `$(VARIABLE)` is a build setting nobody defined: the
    // system would show the rider those characters.
    if (typeof value !== 'string' || value.trim() === '' || value.includes('$(')) {
      problems.push(`${key} is ${value === undefined ? 'missing' : JSON.stringify(value)}`);
    }
  }

  const ats = plist['NSAppTransportSecurity'];
  /** @type {Record<string, unknown>} */
  const transport =
    ats !== null && typeof ats === 'object' && !Array.isArray(ats)
      ? /** @type {Record<string, unknown>} */ (ats)
      : {};
  const local = transport['NSAllowsLocalNetworking'];
  if (local !== expected.localNetworking) {
    problems.push(
      `NSAppTransportSecurity.NSAllowsLocalNetworking is ${local === undefined ? 'missing' : JSON.stringify(local)}, not ${JSON.stringify(expected.localNetworking)}`,
    );
  }
  if ('NSAllowsArbitraryLoads' in transport) {
    problems.push(
      'NSAppTransportSecurity.NSAllowsArbitraryLoads is set: only local networking is allowed',
    );
  }
  if ('NSBonjourServices' in plist) {
    problems.push('NSBonjourServices is set: the app discovers nothing on the local network');
  }

  const modes = plist['UIBackgroundModes'];
  if (
    !Array.isArray(modes) ||
    new Set(modes).size !== modes.length ||
    sortedText(modes) !== sortedText(expected.backgroundModes)
  ) {
    problems.push(
      `UIBackgroundModes is ${JSON.stringify(modes)}, not exactly ${JSON.stringify(expected.backgroundModes)}`,
    );
  }

  // `actool` writes these from the icon set it compiled; with no icon set
  // they are absent, and the home screen shows a blank tile.
  for (const key of ['CFBundleIcons', 'CFBundleIcons~ipad']) {
    const icons = plist[key];
    const primary =
      icons !== null && typeof icons === 'object' && 'CFBundlePrimaryIcon' in icons
        ? /** @type {{ CFBundlePrimaryIcon: unknown }} */ (icons).CFBundlePrimaryIcon
        : undefined;
    const name =
      primary !== null && typeof primary === 'object' && 'CFBundleIconName' in primary
        ? /** @type {{ CFBundleIconName: unknown }} */ (primary).CFBundleIconName
        : undefined;
    if (name !== expected.iconName) {
      problems.push(
        `${key}.CFBundlePrimaryIcon.CFBundleIconName is ${JSON.stringify(name)}, not ${JSON.stringify(expected.iconName)}`,
      );
    }
  }

  if (plist['UILaunchStoryboardName'] !== expected.launchStoryboard) {
    problems.push(
      `UILaunchStoryboardName is ${JSON.stringify(plist['UILaunchStoryboardName'])}, not ${JSON.stringify(expected.launchStoryboard)}`,
    );
  }

  /** @param {unknown} value */
  const strings = (value) =>
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((one) => typeof one === 'string' && one.trim() !== '');
  /** @type {readonly [string, readonly string[] | null][]} */
  const accessorySetup = [
    ['NSAccessorySetupKitSupports', expected.accessorySetup.supports],
    ['NSAccessorySetupBluetoothServices', expected.accessorySetup.services],
    ['NSAccessorySetupBluetoothNames', null],
    ['NSAccessorySetupBluetoothCompanyIdentifiers', null],
  ];
  for (const [key, exactly] of accessorySetup) {
    const value = plist[key];
    if (!strings(value)) {
      problems.push(
        `${key} is ${value === undefined ? 'missing' : JSON.stringify(value)}, and an empty one crashes the app at launch`,
      );
    } else if (
      exactly !== null &&
      sortedText(/** @type {unknown[]} */ (value)) !== sortedText(exactly)
    ) {
      problems.push(`${key} is ${JSON.stringify(value)}, not exactly ${JSON.stringify(exactly)}`);
    }
  }

  return problems;
}

/** Where the export-compliance answer is recorded (#1777), from the root. */
export const RELEASE_DOC = 'apps/mobile/RELEASE.md';

/**
 * The record: a line of its own, so that a sentence quoting it is not it.
 * Apple's documentation writes the value `NO` or `YES`; `plutil` reads either
 * as the boolean.
 */
const RECORD = /^Recorded value: `ITSAppUsesNonExemptEncryption` = `(YES|NO)`[ \t]*$/gm;

/**
 * The `ITSAppUsesNonExemptEncryption` value `RELEASE.md` records as the answer
 * to App Store Connect's questionnaire: `true` for YES, `false` for NO, and
 * `null` unless there is exactly one record, since two would leave the build
 * to choose between them.
 *
 * @param {string} text the release document
 * @returns {boolean | null}
 */
export function recordedNonExemptEncryption(text) {
  const records = [...text.matchAll(RECORD)];
  if (records.length !== 1) return null;
  return records[0]?.[1] === 'YES';
}

/**
 * Every way the built Info.plist's `ITSAppUsesNonExemptEncryption` differs
 * from the answer `RELEASE.md` records (#1777). The document is the source:
 * a changed answer there fails the build until `Info.plist` follows it, and
 * a changed `Info.plist` fails until the document records why.
 *
 * @param {unknown} info the plist, as `plutil -convert json` reads it
 * @param {string} releaseText the release document
 * @returns {string[]}
 */
export function encryptionProblems(info, releaseText) {
  if (info === null || typeof info !== 'object' || Array.isArray(info)) {
    return ['the built Info.plist is not a dictionary'];
  }
  const recorded = recordedNonExemptEncryption(releaseText);
  if (recorded === null) {
    return [
      `${RELEASE_DOC} records no single answer: the record is one line ` +
        '"Recorded value: `ITSAppUsesNonExemptEncryption` = `YES`" or "… = `NO`"',
    ];
  }
  const value = /** @type {Record<string, unknown>} */ (info)['ITSAppUsesNonExemptEncryption'];
  if (value === recorded) return [];
  const shown = value === undefined ? 'missing' : JSON.stringify(value);
  return [
    `ITSAppUsesNonExemptEncryption is ${shown}, but ${RELEASE_DOC} records ${recorded ? 'YES' : 'NO'}`,
  ];
}

/**
 * The privacy manifest Xcode copies into the app (#1775). What it must say is
 * `src/ios/privacy-manifest.ts`'s, and `privacy-manifest.test.ts` holds it there.
 */
export const SOURCE_PRIVACY_MANIFEST = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'ios',
  'App',
  'App',
  'PrivacyInfo.xcprivacy',
);

/** @param {unknown} value @returns {string} JSON with every object's keys sorted */
const canonical = (value) =>
  JSON.stringify(value, (_, inner) =>
    inner !== null && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1)))
      : inner,
  );

/**
 * Every way the BUILT app's privacy manifests fall short (#1775). A manifest
 * left out of the App target's resources is a manifest that was never
 * uploaded, and Apple reads an SDK's use from the SDK's own manifest, so each
 * embedded framework needs one too.
 *
 * @param {unknown} built the built app's PrivacyInfo.xcprivacy as JSON, or `null` when it has none
 * @param {unknown} source the committed one, as JSON
 * @param {readonly { name: string, hasManifest: boolean }[]} frameworks the app's `Frameworks/*.framework`
 * @returns {string[]}
 */
export function privacyManifestProblems(built, source, frameworks) {
  const problems = [];
  if (built === null) {
    problems.push(
      'the built app has no PrivacyInfo.xcprivacy: the manifest is not in the App target’s resources',
    );
  } else {
    if (canonical(built) !== canonical(source)) {
      problems.push(
        'the built PrivacyInfo.xcprivacy is not the one committed at apps/mobile/ios/App/App',
      );
    }
    const tracking =
      built !== null && typeof built === 'object' && 'NSPrivacyTracking' in built
        ? built.NSPrivacyTracking
        : undefined;
    if (tracking !== false) {
      problems.push(
        `the built manifest's NSPrivacyTracking is ${JSON.stringify(tracking)}, not false`,
      );
    }
  }
  for (const { name, hasManifest } of frameworks) {
    if (!hasManifest) problems.push(`Frameworks/${name} has no PrivacyInfo.xcprivacy`);
  }
  return problems;
}

/**
 * Every warning and error in what `actool --output-format
 * human-readable-text` printed. `actool` exits 0 on a warning, and a missing
 * required icon size is only a warning, so its output is the verdict.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function actoolProblems(text) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /: (?:warning|error): /.test(line))
    .filter((line, at, lines) => lines.indexOf(line) === at);
}

/**
 * The colour in an `assetutil` rendition as `#rrggbb`, or `null` when it is
 * not one opaque sRGB colour.
 *
 * @param {Record<string, unknown>} rendition
 * @returns {string | null}
 */
function renditionHex(rendition) {
  const components = rendition['Color components'];
  if (
    rendition['Colorspace'] !== 'srgb' ||
    !Array.isArray(components) ||
    components.length !== 4 ||
    !components.every((value) => typeof value === 'number') ||
    components[3] !== 1
  ) {
    return null;
  }
  return `#${components
    .slice(0, 3)
    .map((value) =>
      Math.round(value * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/**
 * Every way the built app's compiled asset catalog, as `assetutil --info`
 * prints it, differs from {@link EXPECTED}: an icon size missing, the launch
 * mark missing a scale, or the launch background not the page's canvas in
 * either appearance (or not set per appearance at all).
 *
 * @param {unknown} info what `xcrun assetutil --info Assets.car` printed, parsed
 * @param {typeof EXPECTED} [expected]
 * @returns {string[]}
 */
export function builtAssetProblems(info, expected = EXPECTED) {
  if (!Array.isArray(info)) return ['the built Assets.car listing is not a list'];
  /** @type {Record<string, unknown>[]} */
  const renditions = info.filter(
    (entry) => entry !== null && typeof entry === 'object' && !Array.isArray(entry),
  );
  /** @param {string} name @param {string} type */
  const sizes = (name, type) =>
    new Set(
      renditions
        .filter((entry) => entry['Name'] === name && entry['AssetType'] === type)
        .filter((entry) => entry['PixelWidth'] === entry['PixelHeight'])
        .map(
          (entry) =>
            `${String(entry['Idiom'])}@${String(entry['Scale'])}x/${String(entry['PixelWidth'])}`,
        ),
    );
  const problems = [];

  const icons = sizes(expected.iconName, 'Icon Image');
  for (const icon of expected.icons) {
    if (!icons.has(icon))
      problems.push(`the icon ${expected.iconName} has no ${icon} px rendition`);
  }

  const splash = sizes('Splash', 'Image');
  for (const scale of expected.splash) {
    if (!splash.has(scale)) problems.push(`the launch image Splash has no ${scale} px rendition`);
  }

  const colours = renditions.filter(
    (entry) => entry['Name'] === 'LaunchBackground' && entry['AssetType'] === 'Color',
  );
  for (const [appearance, wanted] of Object.entries(expected.launchBackground)) {
    const found = colours.filter((entry) =>
      appearance === 'dark'
        ? entry['Appearance'] === 'UIAppearanceDark'
        : entry['Appearance'] === undefined,
    );
    const hex = found.length === 1 && found[0] !== undefined ? renditionHex(found[0]) : null;
    if (hex !== wanted) {
      problems.push(
        `the launch background LaunchBackground in the ${appearance} appearance is ` +
          `${found.length === 0 ? 'missing' : (hex ?? 'not one opaque sRGB colour')}, not ${wanted}`,
      );
    }
  }

  return problems;
}

/**
 * Every way the `capacitor.config.json` in the built app, the file Capacitor
 * reads at start, differs from {@link EXPECTED}.
 *
 * @param {unknown} config
 * @param {typeof EXPECTED} [expected]
 * @returns {string[]}
 */
export function builtConfigProblems(config, expected = EXPECTED) {
  const ios =
    config !== null && typeof config === 'object' && 'ios' in config
      ? /** @type {{ ios: unknown }} */ (config).ios
      : undefined;
  const colour =
    ios !== null && typeof ios === 'object' && 'backgroundColor' in ios
      ? /** @type {{ backgroundColor: unknown }} */ (ios).backgroundColor
      : undefined;
  return typeof colour === 'string' && colour.toLowerCase() === expected.webViewBackground
    ? []
    : [
        `ios.backgroundColor is ${JSON.stringify(colour)}, not ${JSON.stringify(expected.webViewBackground)}: ` +
          'the WebView is white behind a page that starts dark',
      ];
}

/** The reviewed iOS native closure (#1758), relative to the repository root. */
export const IOS_NATIVE_CLOSURE = 'apps/mobile/ios-native-closure.json';

/**
 * Where the notices file sits inside the built `.app`: `cap sync ios` copies
 * the web build into `App/App/public`, and the document is
 * `apps/web/public/licences/third-party.txt` in it.
 */
export const BUILT_NOTICES = join('public', 'licences', 'third-party.txt');

/** A text as the notices generator writes it: no BOM, LF, no trailing space. */
const noticeText = (/** @type {string} */ text) =>
  text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\s+$/, '');

/**
 * Every way the built `.app` and the reviewed iOS closure (#1758) disagree:
 * a framework in `Frameworks/` that no listed package accounts for, a listed
 * framework the app does not embed, and a listed package or plugin whose
 * notice is not in the notices file the app carries. Read from the BUILT
 * bundle's file, so a document that never reached the app fails here however
 * right the committed one is.
 *
 * @param {string | null} notices the built bundle's notices file, or null when it is absent
 * @param {{ packages: { identity: string, version: string, frameworks: string[], licenceFile: { text: string }, contains?: { notice?: { text: string } }[] }[], local: { package: string, npm: string }[] }} closure
 * @param {readonly string[]} frameworks the names in the built app's `Frameworks/`
 * @returns {string[]}
 */
export function builtNoticesProblems(notices, closure, frameworks) {
  const problems = [];
  const listed = new Set(closure.packages.flatMap((pkg) => pkg.frameworks));
  for (const name of frameworks) {
    if (!listed.has(name)) {
      problems.push(
        `Frameworks/${name} is in the app and no package in ${IOS_NATIVE_CLOSURE} puts it there: ` +
          'it ships with no notice',
      );
    }
  }
  for (const name of listed) {
    if (!frameworks.includes(name)) {
      problems.push(
        `${name} is listed in ${IOS_NATIVE_CLOSURE} and the app does not embed it: it no longer ships`,
      );
    }
  }
  if (notices === null) {
    problems.push(`${BUILT_NOTICES} is not in the app, so no notice ships with it`);
    return problems;
  }
  const text = noticeText(notices);
  for (const pkg of closure.packages) {
    if (!text.includes(`\nName: ${pkg.identity}\nVersion: ${pkg.version}\n`)) {
      problems.push(`the app's notices have no entry for ${pkg.identity} ${pkg.version}`);
    }
    if (!text.includes(noticeText(pkg.licenceFile.text))) {
      problems.push(`the app's notices do not carry ${pkg.identity}'s licence text`);
    }
    for (const part of pkg.contains ?? []) {
      if (part.notice !== undefined && !text.includes(noticeText(part.notice.text))) {
        problems.push(
          `the app's notices do not carry the NOTICE of the code inside ${pkg.identity}`,
        );
      }
    }
  }
  for (const local of closure.local) {
    if (!text.includes(`\nName: ${local.npm}\n`)) {
      problems.push(
        `the app's notices have no entry for ${local.npm}, which ${local.package} is built from`,
      );
    }
  }
  return problems;
}

/**
 * An icon set's `Contents.json` with one size taken out: the `catalog`
 * check's control. Throws when the set has no such size, so a control that
 * removed nothing cannot pass for one that worked.
 *
 * @param {string} text the icon set's `Contents.json`
 * @param {{ idiom: string, size: string, scale: string }} [size]
 * @returns {string}
 */
export function withoutIconSize(text, size = CONTROL_SIZE) {
  const contents = JSON.parse(text);
  const images = Array.isArray(contents?.images) ? contents.images : [];
  const kept = images.filter(
    (/** @type {Record<string, unknown>} */ image) =>
      !(
        image['idiom'] === size.idiom &&
        image['size'] === size.size &&
        image['scale'] === size.scale
      ),
  );
  if (kept.length === images.length) {
    throw new Error(`the icon set has no ${size.idiom} ${size.size}@${size.scale} to take out`);
  }
  return JSON.stringify({ ...contents, images: kept }, null, 2);
}

/**
 * A runtime's version, read from its identifier
 * (`com.apple.CoreSimulator.SimRuntime.iOS-26-5` is `[26, 5]`), or `null` for
 * any runtime that is not iOS.
 *
 * @param {string} runtime
 * @returns {number[] | null}
 */
function iosRuntimeVersion(runtime) {
  const match = /\.SimRuntime\.iOS-(\d+(?:-\d+)*)$/.exec(runtime);
  return match === null ? null : String(match[1]).split('-').map(Number);
}

/** @param {readonly number[]} a @param {readonly number[]} b */
function compareVersions(a, b) {
  for (let at = 0; at < Math.max(a.length, b.length); at += 1) {
    const difference = (a[at] ?? 0) - (b[at] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/**
 * The simulator to launch in: an available iPad on the newest iOS runtime,
 * because the app is iPad-first (#1780). `null` when there is none.
 *
 * @param {unknown} list what `xcrun simctl list devices available --json` printed, parsed
 * @returns {{ udid: string, name: string, runtime: string } | null}
 */
export function simulatorFor(list) {
  const devices =
    list !== null && typeof list === 'object' && 'devices' in list
      ? /** @type {{ devices: unknown }} */ (list).devices
      : undefined;
  if (devices === null || typeof devices !== 'object' || devices === undefined) return null;
  const runtimes = Object.keys(devices)
    .map((runtime) => ({ runtime, version: iosRuntimeVersion(runtime) }))
    .filter((entry) => entry.version !== null)
    .sort((a, b) => compareVersions(b.version ?? [], a.version ?? []));
  for (const { runtime } of runtimes) {
    const onRuntime = /** @type {Record<string, unknown>} */ (devices)[runtime];
    if (!Array.isArray(onRuntime)) continue;
    for (const device of onRuntime) {
      if (
        device !== null &&
        typeof device === 'object' &&
        typeof device.udid === 'string' &&
        typeof device.name === 'string' &&
        device.name.startsWith('iPad') &&
        device.isAvailable !== false
      ) {
        return { udid: device.udid, name: device.name, runtime };
      }
    }
  }
  return null;
}

/**
 * The process id `xcrun simctl launch` printed (`dev.openzigs.onyourleft: 4242`),
 * or `null`.
 *
 * @param {string} text
 * @param {string} bundleId
 * @returns {number | null}
 */
export function launchedPid(text, bundleId) {
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith(`${bundleId}:`)) continue;
    const pid = /^\d+$/.exec(trimmed.slice(bundleId.length + 1).trim())?.[0];
    if (pid !== undefined) return Number(pid);
  }
  return null;
}

/**
 * The process id the simulator's `launchctl list` shows for the app, or `null`
 * when it shows none: the app is not loaded, or is loaded with no process (a
 * `-` in the first column, which is how an app that has exited is listed).
 *
 * @param {string} text `PID\tStatus\tLabel` lines
 * @param {string} bundleId
 * @returns {number | null}
 */
export function runningPid(text, bundleId) {
  for (const line of text.split('\n')) {
    const [pid = '', , label = ''] = line.trim().split(/\s+/);
    if (!label.startsWith(`UIKitApplication:${bundleId}[`)) continue;
    if (/^\d+$/.test(pid)) return Number(pid);
  }
  return null;
}

// --- The signed product (#1778) ------------------------------------------------

/**
 * The committed allow-list: every entitlement the App Store-signed app may
 * carry. The export takes them from the distribution profile Xcode makes for
 * the App ID, so a capability switched on for the App ID in Apple's portal
 * reaches the signed app with no change in this repository; this list is
 * where that becomes a red run instead.
 *
 * - `application-identifier`, `com.apple.developer.team-identifier`: every
 *   signed iOS app's, the team and the bundle ID.
 * - `get-task-allow`: present on every iOS signature and `false` on a
 *   distribution one; {@link signedAppProblems} refuses `true`, a debuggable
 *   development signature.
 * - `beta-reports-active`: the App Store distribution profile's TestFlight
 *   flag.
 * - `keychain-access-groups`: the team's default group, which the profile
 *   grants every app.
 *
 * ⚠️ **No HealthKit entitlement** (`com.apple.developer.healthkit` and its
 * `.access` and `.background-delivery` companions): the owner's ruling D-6 on
 * #15 is that release 1 does not ask for HealthKit. Adding a key here is a
 * decision to review, never a fix for a red run.
 */
export const RELEASE_ENTITLEMENTS = Object.freeze([
  'application-identifier',
  'beta-reports-active',
  'com.apple.developer.team-identifier',
  'get-task-allow',
  'keychain-access-groups',
]);

/**
 * The signing certificate kinds an App Store build may carry: the current
 * name and the one Apple used before Xcode 11.
 */
const DISTRIBUTION_AUTHORITIES = Object.freeze(['Apple Distribution', 'iPhone Distribution']);

/**
 * The kind of certificate that signed an app — `Apple Distribution` — from
 * what `codesign -dvv` prints: the leaf is its first `Authority=` line, and
 * the kind is that line up to the colon before the team's name. `null` when
 * there is no authority at all, which is an ad hoc or a missing signature.
 *
 * @param {string} text what `codesign -dvv` printed (it prints to stderr)
 * @returns {string | null}
 */
export function signingAuthority(text) {
  const leaf = /^Authority=(.+)$/m.exec(text)?.[1]?.trim();
  if (leaf === undefined || leaf === '') return null;
  const colon = leaf.indexOf(':');
  return colon === -1 ? leaf : leaf.slice(0, colon);
}

/**
 * Every way the app inside the signed `.ipa` is not the one a release may
 * ship. Each input is read from the SIGNED app, never from the project.
 *
 * @param {{
 *   authority: string | null,
 *   entitlements: unknown,
 *   info: unknown,
 *   packageVersion: string,
 *   buildNumber: string,
 * }} signed `authority` from {@link signingAuthority}; `entitlements` and
 *   `info` as `plutil -convert json` reads the signature's entitlements and
 *   the app's Info.plist; `packageVersion` from apps/mobile/package.json;
 *   `buildNumber` the one the release workflow derived for its run (#1779)
 * @param {readonly string[]} [allowed]
 * @param {string} [bundleId]
 * @returns {string[]}
 */
export function signedAppProblems(
  signed,
  allowed = RELEASE_ENTITLEMENTS,
  bundleId = EXPECTED.bundleId,
) {
  const problems = [];
  if (signed.authority === null) {
    problems.push('the app has no signing authority: it is unsigned or ad hoc signed');
  } else if (!DISTRIBUTION_AUTHORITIES.includes(signed.authority)) {
    problems.push(`the app is signed by ${signed.authority}, not Apple Distribution`);
  }

  const info = signed.info;
  if (info === null || typeof info !== 'object' || Array.isArray(info)) {
    problems.push('the signed app’s Info.plist is not a dictionary');
  } else {
    const plist = /** @type {Record<string, unknown>} */ (info);
    if (plist['CFBundleIdentifier'] !== bundleId) {
      problems.push(
        `the bundle ID is ${JSON.stringify(plist['CFBundleIdentifier'])}, not ${bundleId}`,
      );
    }
    if (plist['CFBundleShortVersionString'] !== signed.packageVersion) {
      problems.push(
        `the version is ${JSON.stringify(plist['CFBundleShortVersionString'])}, ` +
          `not apps/mobile/package.json's ${signed.packageVersion}`,
      );
    }
    // App Store Connect refuses a build number it already has for the
    // version, and it reads this one, not the workflow's (#1779).
    if (plist['CFBundleVersion'] !== signed.buildNumber) {
      problems.push(
        `the build number is ${JSON.stringify(plist['CFBundleVersion'])}, ` +
          `not the run's ${signed.buildNumber}`,
      );
    }
  }

  const entitlements = signed.entitlements;
  if (entitlements === null || typeof entitlements !== 'object' || Array.isArray(entitlements)) {
    problems.push('the signature carries no entitlements dictionary');
    return problems;
  }
  const granted = /** @type {Record<string, unknown>} */ (entitlements);
  for (const key of Object.keys(granted).sort()) {
    if (!allowed.includes(key)) {
      problems.push(`the entitlement ${key} is not in the allow-list RELEASE_ENTITLEMENTS`);
    }
  }
  if (granted['get-task-allow'] === true) {
    problems.push('get-task-allow is true: a debuggable development signature, not a release');
  }
  const applicationId = granted['application-identifier'];
  const team = granted['com.apple.developer.team-identifier'];
  if (typeof applicationId !== 'string' || !applicationId.endsWith(`.${bundleId}`)) {
    problems.push(
      `the signed application-identifier ${JSON.stringify(applicationId)} is not <team>.${bundleId}`,
    );
  } else if (typeof team === 'string' && applicationId !== `${team}.${bundleId}`) {
    problems.push('the signed application-identifier is not under the signing team');
  }
  return problems;
}

/**
 * How many times the `resolve` step asks `xcodebuild` for the Swift packages
 * before it fails, and how long it waits between asks (#3565). A failure the
 * next ask cannot fix — a pin to a revision that does not exist — fails all
 * three, so it costs about a minute more than it did and still fails.
 */
export const RESOLVE_ATTEMPTS = 3;
export const RESOLVE_WAIT_S = 30;

/**
 * `xcodebuild`'s arguments for resolving the app's Swift packages into
 * `packages`, held to the committed `Package.resolved`: a resolution that
 * wanted any other version fails rather than fetching it.
 *
 * @param {string} project the `.xcodeproj`
 * @param {string} packages the directory the job caches and builds from
 * @returns {string[]}
 */
export function resolveArgs(project, packages) {
  return [
    '-resolvePackageDependencies',
    '-project',
    project,
    '-scheme',
    'App',
    '-clonedSourcePackagesDirPath',
    packages,
    '-onlyUsePackageVersionsFromResolvedFile',
  ];
}

/**
 * `attempt` until it succeeds or `attempts` of it have failed, waiting
 * `waitS` seconds after each failure but the last. Every failure's output is
 * logged, so the run names what each attempt saw.
 *
 * @param {() => { ok: boolean, output: string }} attempt
 * @param {(ms: number) => Promise<unknown>} sleep
 * @param {(line: string) => void} log
 * @param {number} [attempts]
 * @param {number} [waitS]
 * @returns {Promise<{ ok: boolean, attempts: number }>}
 */
export async function withRetries(
  attempt,
  sleep,
  log,
  attempts = RESOLVE_ATTEMPTS,
  waitS = RESOLVE_WAIT_S,
) {
  for (let n = 1; ; n += 1) {
    const result = attempt();
    if (result.ok) return { ok: true, attempts: n };
    log(`attempt ${String(n)} of ${String(attempts)} failed:\n${result.output.trim()}`);
    if (n >= attempts) return { ok: false, attempts: n };
    log(`waiting ${String(waitS)} s before attempt ${String(n + 1)}`);
    await sleep(waitS * 1000);
  }
}

// --- What runs on the runner -------------------------------------------------

/**
 * A command, its output returned; a non-zero exit stops the check, naming it.
 *
 * @param {string} command
 * @param {readonly string[]} args
 * @returns {string}
 */
function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error !== undefined) {
    throw new Error(`${command} ${args.join(' ')}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} exited ${String(result.status)}\n${result.stdout}${result.stderr}`,
    );
  }
  return result.stdout;
}

/** @param {string[]} problems @param {string} what */
function verdict(problems, what) {
  if (problems.length === 0) {
    console.log(`ios-ci: ${what}: ok`);
    return 0;
  }
  for (const problem of problems) console.error(`ios-ci: ${what}: ${problem}`);
  return 1;
}

function checkXcode() {
  const text = run('xcodebuild', ['-version']);
  console.log(text.trim());
  // `xcode-select -p` prints the developer directory in effect, the job's
  // DEVELOPER_DIR included, so the log names which Xcode was measured.
  console.log(`developer directory: ${run('xcode-select', ['-p']).trim()}`);
  return verdict(xcodeProblems(text), 'the selected Xcode');
}

/**
 * What `actool` prints for a catalog, compiled as `xcodebuild` compiles the
 * app's: for iPhone and iPad, at the deployment target, with the icon set the
 * project names. Into a directory of its own, which is removed.
 *
 * @param {string} catalog
 * @returns {string}
 */
function compileCatalog(catalog) {
  const out = mkdtempSync(join(tmpdir(), 'ios-ci-actool-'));
  try {
    return run('xcrun', [
      'actool',
      catalog,
      '--compile',
      out,
      '--platform',
      'iphoneos',
      '--minimum-deployment-target',
      EXPECTED.minimumOS,
      '--app-icon',
      EXPECTED.iconName,
      '--target-device',
      'iphone',
      '--target-device',
      'ipad',
      '--output-partial-info-plist',
      join(out, 'partial.plist'),
      '--warnings',
      '--errors',
      '--notices',
      '--output-format',
      'human-readable-text',
    ]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/** @param {string} catalog */
function checkCatalog(catalog) {
  const text = compileCatalog(catalog);
  console.log(text.trim());
  const problems = actoolProblems(text);
  // The control: the same compile of a copy missing one required size must
  // fail, or the check above could not see a missing icon either.
  const copy = mkdtempSync(join(tmpdir(), 'ios-ci-control-'));
  try {
    const altered = join(copy, 'Assets.xcassets');
    cpSync(catalog, altered, { recursive: true });
    const contents = join(altered, `${EXPECTED.iconName}.appiconset`, 'Contents.json');
    const missing = `${CONTROL_SIZE.size}@${CONTROL_SIZE.scale}`;
    let without = null;
    try {
      without = withoutIconSize(readFileSync(contents, 'utf8'));
    } catch (error) {
      // The catalog itself lacks the size: the compile above has said so.
      problems.push(`no control: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (without !== null) {
      writeFileSync(contents, without);
      const control = actoolProblems(compileCatalog(altered));
      console.log(`control, ${missing} taken out:\n${control.join('\n')}`);
      if (!control.some((line) => line.includes(missing))) {
        problems.push(
          `actool said nothing of a missing ${missing} ${CONTROL_SIZE.idiom} icon, so this check cannot see one`,
        );
      }
    }
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
  return verdict(problems, catalog);
}

/** @param {string} app */
function checkBuiltApp(app) {
  const info = JSON.parse(run('plutil', ['-convert', 'json', '-o', '-', join(app, 'Info.plist')]));
  for (const key of [
    'CFBundleIdentifier',
    'UIDeviceFamily',
    'MinimumOSVersion',
    'UIBackgroundModes',
    'ITSAppUsesNonExemptEncryption',
    ...EXPECTED.usageDescriptions,
    'NSAppTransportSecurity',
    'NSBonjourServices',
    'CFBundleIcons',
    'CFBundleIcons~ipad',
    'UILaunchStoryboardName',
  ]) {
    console.log(`${key} = ${JSON.stringify(info[key])}`);
  }
  const assets = JSON.parse(run('xcrun', ['assetutil', '--info', join(app, 'Assets.car')]));
  for (const entry of Array.isArray(assets) ? assets : []) {
    if (entry?.Name === undefined || String(entry.Name).startsWith('ZZZZPacked')) continue;
    const size = entry.PixelWidth === undefined ? '' : ` ${String(entry.PixelWidth)} px`;
    const colour =
      entry['Color components'] === undefined
        ? ''
        : ` ${JSON.stringify(entry['Color components'])}`;
    console.log(
      `Assets.car: ${String(entry.Name)} ${String(entry.AssetType)} ${String(entry.Idiom)}` +
        ` @${String(entry.Scale)}x${size}${colour}${entry.Appearance === undefined ? '' : ` ${String(entry.Appearance)}`}`,
    );
  }
  const config = JSON.parse(readFileSync(join(app, 'capacitor.config.json'), 'utf8'));
  console.log(`capacitor.config.json ios = ${JSON.stringify(config?.ios)}`);
  const release = readFileSync(join(ROOT, RELEASE_DOC), 'utf8');
  const plistVerdict = verdict(
    [
      ...builtAppProblems(info),
      ...encryptionProblems(info, release),
      ...builtAssetProblems(assets),
      ...builtConfigProblems(config),
    ],
    app,
  );

  /** @param {string} path */
  const plistJson = (path) => JSON.parse(run('plutil', ['-convert', 'json', '-o', '-', path]));
  const builtManifest = join(app, 'PrivacyInfo.xcprivacy');
  const frameworksDir = join(app, 'Frameworks');
  const frameworks = existsSync(frameworksDir)
    ? readdirSync(frameworksDir)
        .filter((name) => name.endsWith('.framework'))
        .map((name) => ({
          name,
          hasManifest: existsSync(join(frameworksDir, name, 'PrivacyInfo.xcprivacy')),
        }))
    : [];
  for (const { name, hasManifest } of frameworks) {
    console.log(`Frameworks/${name}: ${hasManifest ? 'has' : 'has NO'} PrivacyInfo.xcprivacy`);
  }
  const manifestVerdict = verdict(
    privacyManifestProblems(
      existsSync(builtManifest) ? plistJson(builtManifest) : null,
      plistJson(SOURCE_PRIVACY_MANIFEST),
      frameworks,
    ),
    `${app}/PrivacyInfo.xcprivacy`,
  );

  // #1758: the third-party notices the app carries, read from the built
  // bundle, held to the reviewed iOS closure and to the frameworks embedded.
  const builtNotices = join(app, BUILT_NOTICES);
  const noticesVerdict = verdict(
    builtNoticesProblems(
      existsSync(builtNotices) ? readFileSync(builtNotices, 'utf8') : null,
      JSON.parse(readFileSync(join(ROOT, IOS_NATIVE_CLOSURE), 'utf8')),
      frameworks.map(({ name }) => name),
    ),
    `${app}/${BUILT_NOTICES}`,
  );
  return Math.max(plistVerdict, manifestVerdict, noticesVerdict);
}

/** @param {string} app */
/** A line of the log with the seconds since this process started. */
const phase = (/** @type {string} */ what) =>
  console.log(`[${(performance.now() / 1000).toFixed(1)} s] ${what}`);

/**
 * The simulator to use, booted: the same choice every time on one machine, so
 * that the `boot` step early in the job and the `launch` step after the build
 * reach the same device.
 *
 * @returns {{ udid: string, name: string, runtime: string } | null}
 */
function bootSimulator() {
  const simulator = simulatorFor(
    JSON.parse(run('xcrun', ['simctl', 'list', 'devices', 'available', '--json'])),
  );
  if (simulator === null) return null;
  phase(`simulator: ${simulator.name} (${simulator.runtime}) ${simulator.udid}`);
  // Booted already when the `boot` step ran, or on a developer's Mac; `boot`
  // reports that as an error, and it is not one here.
  const boot = spawnSync('xcrun', ['simctl', 'boot', simulator.udid], { encoding: 'utf8' });
  if (boot.status !== 0 && !String(boot.stderr).includes('current state: Booted')) {
    throw new Error(`xcrun simctl boot ${simulator.udid}: ${String(boot.stderr)}`);
  }
  phase('boot requested');
  return simulator;
}

/**
 * The job's `boot` step, after the install and before the build: a runner's
 * simulator takes minutes to finish its first boot (about eight on run
 * 46165807873), and started here it finishes while the app is built.
 */
function checkBoot() {
  const simulator = bootSimulator();
  return verdict(
    simulator === null ? ['no available iPad simulator on any iOS runtime'] : [],
    'boot',
  );
}

/**
 * The job's `resolve` step (#3565): the Swift packages resolved into
 * `packages` before the build, which then builds from them and fetches
 * nothing. On a cache hit they are already there and nothing is downloaded;
 * on a miss `xcodebuild` downloads the Capacitor frameworks from a GitHub
 * release, and a refused download there (HTTP 618 from the release-asset
 * host, runs 46537768589 and 46539513464) is asked for again rather than
 * failing the job.
 *
 * @param {string} packages
 */
async function checkResolve(packages) {
  const project = join(ROOT, 'apps', 'mobile', 'ios', 'App', 'App.xcodeproj');
  const result = await withRetries(
    () => {
      phase('resolving the Swift packages');
      const resolved = spawnSync('xcodebuild', resolveArgs(project, packages), {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      });
      const output = `${String(resolved.stdout)}${String(resolved.stderr)}`;
      if (resolved.error === undefined && resolved.status === 0) console.log(output.trim());
      return {
        ok: resolved.error === undefined && resolved.status === 0,
        output: `exit ${String(resolved.status)}${resolved.error === undefined ? '' : ` ${resolved.error.message}`}\n${output}`,
      };
    },
    wait,
    (line) => console.error(`ios-ci: resolve: ${line}`),
  );
  phase(`resolve: ${String(result.attempts)} attempt(s)`);
  return verdict(
    result.ok ? [] : [`the Swift packages did not resolve in ${String(result.attempts)} attempts`],
    'resolve',
  );
}

/** @param {string} app */
async function checkLaunch(app) {
  const simulator = bootSimulator();
  if (simulator === null)
    return verdict(['no available iPad simulator on any iOS runtime'], 'launch');
  run('xcrun', ['simctl', 'bootstatus', simulator.udid, '-b']);
  phase('booted');
  run('xcrun', ['simctl', 'install', simulator.udid, app]);
  phase('installed');
  const launched = run('xcrun', ['simctl', 'launch', simulator.udid, EXPECTED.bundleId]);
  phase(launched.trim());
  const pid = launchedPid(launched, EXPECTED.bundleId);
  if (pid === null) return verdict(['`simctl launch` printed no process id'], 'launch');
  await wait(STILL_RUNNING_AFTER_S * 1000);
  phase(`waited ${String(STILL_RUNNING_AFTER_S)} s`);
  const now = runningPid(
    run('xcrun', ['simctl', 'spawn', simulator.udid, 'launchctl', 'list']),
    EXPECTED.bundleId,
  );
  const problems =
    now === pid
      ? []
      : [
          `process ${String(pid)} is not running ${String(STILL_RUNNING_AFTER_S)} s after launch ` +
            `(launchctl shows ${now === null ? 'no process' : `process ${String(now)}`}): ` +
            'a crash at start-up, most often a missing Info.plist key or plugin',
        ];
  if (problems.length > 0) {
    const log = spawnSync(
      'xcrun',
      [
        'simctl',
        'spawn',
        simulator.udid,
        'log',
        'show',
        '--last',
        '2m',
        '--style',
        'compact',
        '--predicate',
        'process == "App"',
      ],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    );
    console.error(String(log.stdout).split('\n').slice(-60).join('\n'));
  }
  return verdict(problems, `launch, ${String(STILL_RUNNING_AFTER_S)} s`);
}

/**
 * The fewest XCTest cases the `swift-tests` step accepts — #1763. A run that
 * found no test, or fewer than were written, is a red step, not a green one:
 * `xcodebuild test` on a package with a misnamed test target executes nothing
 * and can still say it succeeded.
 */
export const SWIFT_TESTS_MINIMUM = 22;

/**
 * Every reason `xcodebuild test`'s output is not a pass — #1763: its exit, the
 * `** TEST SUCCEEDED **` line, and the last `Executed N tests, with F failures`
 * summary, which must name at least `minimum` tests and no failure.
 *
 * @param {string} output
 * @param {number | null} status
 * @param {number} [minimum]
 * @returns {string[]}
 */
export function swiftTestProblems(output, status, minimum = SWIFT_TESTS_MINIMUM) {
  const problems = [];
  if (status !== 0) problems.push(`xcodebuild test exited ${String(status)}`);
  if (!/^\*\* TEST SUCCEEDED \*\*$/m.test(output)) problems.push('no `** TEST SUCCEEDED **` line');
  const summaries = [...output.matchAll(/Executed (\d+) tests?, with (\d+) failures?/g)];
  const last = summaries.at(-1);
  if (last === undefined) {
    problems.push('no `Executed N tests` summary: nothing was tested');
    return problems;
  }
  const executed = Number(last[1]);
  const failures = Number(last[2]);
  if (failures !== 0) problems.push(`${String(failures)} of ${String(executed)} tests failed`);
  if (executed < minimum) {
    problems.push(`${String(executed)} tests executed, fewer than the ${String(minimum)} written`);
  }
  return problems;
}

/**
 * The job's `swift-tests` step (#1763): a Swift package's XCTest suite, run on
 * the iPad simulator the `boot` step started. The package is ours and has no
 * dependency, so nothing is fetched.
 *
 * @param {string} packageDir
 */
function checkSwiftTests(packageDir) {
  const simulator = bootSimulator();
  if (simulator === null)
    return verdict(['no available iPad simulator on any iOS runtime'], 'swift-tests');
  run('xcrun', ['simctl', 'bootstatus', simulator.udid, '-b']);
  phase('booted');
  const derived = mkdtempSync(join(tmpdir(), 'ios-ci-swift-tests-'));
  const result = spawnSync(
    'xcodebuild',
    [
      'test',
      '-scheme',
      basename(packageDir),
      '-destination',
      `platform=iOS Simulator,id=${simulator.udid}`,
      '-derivedDataPath',
      derived,
    ],
    { cwd: join(ROOT, packageDir), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const output = `${String(result.stdout)}${String(result.stderr)}`;
  const summary = output
    .split('\n')
    .filter((line) =>
      /Test Case .* (?:passed|failed)|Executed \d+ tests?|error:|TEST (?:SUCCEEDED|FAILED)/.test(
        line,
      ),
    );
  console.log(summary.join('\n'));
  phase('tested');
  return verdict(swiftTestProblems(output, result.status), `swift-tests ${packageDir}`);
}

/**
 * The release workflow's read-back (#1778): unpack the `.ipa` the export
 * wrote and read the app inside it, as the device that installs it will.
 *
 * @param {string} ipa
 * @param {string} buildNumber the build number the workflow derived
 */
function checkSignedIpa(ipa, buildNumber) {
  const out = mkdtempSync(join(tmpdir(), 'ios-ci-ipa-'));
  try {
    run('ditto', ['-x', '-k', ipa, out]);
    const payload = join(out, 'Payload');
    const apps = existsSync(payload)
      ? readdirSync(payload).filter((name) => name.endsWith('.app'))
      : [];
    if (apps.length !== 1) {
      return verdict([`the .ipa holds ${String(apps.length)} apps under Payload/, not one`], ipa);
    }
    const app = join(payload, String(apps[0]));

    const problems = [];
    const verify = spawnSync('codesign', ['--verify', '--deep', '--strict', app], {
      encoding: 'utf8',
    });
    if (verify.status !== 0) {
      problems.push(`codesign --verify refuses the signature: ${String(verify.stderr).trim()}`);
    }
    // `codesign -d` prints its description to stderr and exits 0.
    const described = spawnSync('codesign', ['-dvv', app], { encoding: 'utf8' });
    const authority = signingAuthority(`${described.stdout}${described.stderr}`);
    console.log(`signing authority: ${String(authority)}`);

    // An unsigned app makes `codesign -d` exit non-zero: that is no
    // entitlements, which the verdict names, rather than a stack trace.
    const entitlementsFile = join(out, 'entitlements.plist');
    const shown = spawnSync('codesign', ['-d', '--entitlements', '-', '--xml', app], {
      encoding: 'utf8',
    });
    writeFileSync(entitlementsFile, shown.status === 0 ? shown.stdout : '');
    /** @param {string} path */
    const plistJson = (path) => JSON.parse(run('plutil', ['-convert', 'json', '-o', '-', path]));
    const entitlements =
      readFileSync(entitlementsFile, 'utf8').trim() === '' ? null : plistJson(entitlementsFile);
    console.log(
      `entitlements: ${JSON.stringify(entitlements === null ? null : Object.keys(entitlements).sort())}`,
    );
    const info = plistJson(join(app, 'Info.plist'));
    for (const key of ['CFBundleIdentifier', 'CFBundleShortVersionString', 'CFBundleVersion']) {
      console.log(`${key} = ${JSON.stringify(info[key])}`);
    }
    const { version } = JSON.parse(
      readFileSync(join(ROOT, 'apps', 'mobile', 'package.json'), 'utf8'),
    );
    problems.push(
      ...signedAppProblems({
        authority,
        entitlements,
        info,
        packageVersion: String(version),
        buildNumber,
      }),
    );
    return verdict(problems, ipa);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

async function main() {
  const [command, app, buildNumber] = process.argv.slice(2);
  if (command === 'xcode') return checkXcode();
  if (command === 'signed-ipa' && app !== undefined && buildNumber !== undefined) {
    return checkSignedIpa(app, buildNumber);
  }
  if (command === 'boot') return checkBoot();
  if (command === 'resolve' && app !== undefined) return checkResolve(app);
  if (command === 'catalog' && app !== undefined) return checkCatalog(app);
  if (command === 'swift-tests' && app !== undefined) return checkSwiftTests(app);
  if ((command === 'built-app' || command === 'launch') && app !== undefined) {
    return command === 'built-app' ? checkBuiltApp(app) : checkLaunch(app);
  }
  console.error(
    'usage: node apps/mobile/tools/ios-ci.mjs xcode | catalog <Assets.xcassets> | boot | resolve <packages-dir> | built-app <App.app> | launch <App.app> | swift-tests <package-dir> | signed-ipa <App.ipa> <build-number>',
  );
  return 2;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
