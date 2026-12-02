// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What the iOS app carries, held to a reviewed list** — #1758, the iOS
 * counterpart of `src/android/native-closure.ts` (#664).
 *
 * ADR 0025 D-5 and `DEP002` read npm manifests and cannot see a Swift package.
 * The iOS app carries the web build, which part 1 of the notices document
 * covers, and beside it the Swift packages `CapApp-SPM/Package.swift` names:
 * the remote `capacitor-swift-pm` (Capacitor's and Cordova's prebuilt
 * frameworks, pinned by `Package.resolved`), and the two plugins, built from
 * their npm packages' own Swift. `apps/mobile/ios-native-closure.json` is the
 * reviewed list of them, and `scripts/check-third-party-notices.mjs` renders it
 * into part 6.
 *
 * ## Unlike Android, the build's own answer is committed
 *
 * Android's list is held to Gradle only where Gradle has run, and skips
 * elsewhere. Here what the build resolves is in two committed files, and the
 * `ios` shard of `rules.yml` builds with `-onlyUsePackageVersionsFromResolvedFile`,
 * so it cannot resolve anything else. {@link closureProblems} compares the list
 * with both, in both directions, on every run: no skip. What a committed file
 * cannot say — which frameworks the built `.app` embeds, and whether the
 * notices file inside it carries every text — `tools/ios-ci.mjs built-app`
 * reads from the built product.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MOBILE = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** `apps/mobile/ios-native-closure.json`, the reviewed list. */
export const IOS_NATIVE_CLOSURE_PATH = join(MOBILE, 'ios-native-closure.json');

/** The pins the build resolves the remote packages to. */
export const PACKAGE_RESOLVED_PATH = join(
  MOBILE,
  'ios',
  'App',
  'App.xcodeproj',
  'project.xcworkspace',
  'xcshareddata',
  'swiftpm',
  'Package.resolved',
);

/** The package `cap update ios` writes, naming every package the app depends on. */
export const PACKAGE_SWIFT_PATH = join(MOBILE, 'ios', 'App', 'CapApp-SPM', 'Package.swift');

/** A text and where it was read, as the reviewed list records one. */
export interface ReadText {
  readonly source: string;
  readonly read: string;
  readonly text: string;
}

/** Code inside a package under a licence other than the package's own. */
export interface ContainedCode {
  readonly what: string;
  readonly licence: string;
  readonly notice?: ReadText;
}

/** A remote Swift package the app carries. */
export interface SwiftPackage {
  readonly identity: string;
  readonly location: string;
  readonly version: string;
  readonly revision: string;
  /** The frameworks it puts in the built `.app`'s `Frameworks/`. */
  readonly frameworks: readonly string[];
  readonly licence: string;
  readonly licenceFile: ReadText;
  readonly contains?: readonly ContainedCode[];
}

/** A Swift package built from an npm package's own source. */
export interface LocalSwiftPackage {
  readonly package: string;
  readonly npm: string;
  readonly why: string;
}

export interface IosNativeClosure {
  readonly reviewed: string;
  readonly packages: readonly SwiftPackage[];
  readonly local: readonly LocalSwiftPackage[];
}

/** One pin of `Package.resolved`. */
export interface ResolvedPin {
  readonly identity: string;
  readonly location: string;
  readonly version: string | undefined;
  readonly revision: string;
}

/** The dependencies `Package.swift` declares. */
export interface PackageSwiftDependencies {
  readonly remote: readonly { readonly url: string; readonly version: string }[];
  readonly local: readonly { readonly name: string; readonly path: string }[];
}

/**
 * The licences that may ship in the iOS app: permissive and OSI-approved
 * (CLAUDE.md §3). Nothing GPL-family and nothing non-OSI is in it, and a
 * licence outside it is a problem rather than a pass, so a new one is read
 * before it ships.
 */
export const ADMITTED_LICENCES: readonly string[] = [
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  'Zlib',
];

/**
 * A sentence each admitted licence's own text contains, so the licence the list
 * names is checked against the text it reproduces. A list naming MIT over an
 * Apache text, or over nothing, is a problem.
 */
export const LICENCE_MARKERS: Readonly<Record<string, string>> = {
  MIT: 'Permission is hereby granted, free of charge',
  'Apache-2.0': 'Apache License',
  'BSD-2-Clause': 'Redistribution and use in source and binary forms',
  'BSD-3-Clause': 'Redistribution and use in source and binary forms',
  ISC: 'Permission to use, copy, modify, and/or distribute this software',
  Zlib: 'This software is provided',
};

/** Every pin in a `Package.resolved` (format version 2 or 3). */
export function resolvedPins(text: string): ResolvedPin[] {
  const parsed = JSON.parse(text) as {
    pins?: {
      identity: string;
      location: string;
      state: { version?: string; revision: string };
    }[];
  };
  return (parsed.pins ?? []).map((pin) => ({
    identity: pin.identity,
    location: pin.location,
    version: pin.state.version,
    revision: pin.state.revision,
  }));
}

/**
 * The `.package(…)` lines of a `Package.swift`: remote ones by URL and the
 * version they pin, local ones by name and path.
 *
 * ⚠️ A text read, of the shape `cap update ios` writes (one `.package` per
 * line). A `.package` line this cannot read is returned as an unreadable
 * remote with an empty version, so it fails the comparison rather than
 * vanishing from it.
 */
export function packageSwiftDependencies(text: string): PackageSwiftDependencies {
  const remote: { url: string; version: string }[] = [];
  const local: { name: string; path: string }[] = [];
  for (const line of text.split('\n')) {
    if (!/^\s*\.package\(/.test(line)) continue;
    const url = /\.package\(\s*url:\s*"([^"]+)",\s*(?:exact|from):\s*"([^"]+)"/.exec(line);
    const path = /\.package\(\s*name:\s*"([^"]+)",\s*path:\s*"([^"]+)"/.exec(line);
    if (url !== null) remote.push({ url: url[1] ?? '', version: url[2] ?? '' });
    else if (path !== null) local.push({ name: path[1] ?? '', path: path[2] ?? '' });
    else remote.push({ url: line.trim(), version: '' });
  }
  return { remote, local };
}

/** The npm package a local Swift package's path ends in, or `undefined`. */
export function npmPackageOf(path: string): string | undefined {
  const match = /node_modules\/((?:@[^/]+\/)?[^/]+)\/?$/.exec(path);
  return match?.[1];
}

/** Every licence problem with one stated licence and the text that should hold it. */
function licenceProblems(what: string, licence: string, text: string | undefined): string[] {
  if (/GPL/i.test(licence)) {
    return [`${what} is ${licence}: nothing GPL-family may ship (CLAUDE.md §3)`];
  }
  if (!ADMITTED_LICENCES.includes(licence)) {
    return [`${what} is ${licence}, which is not an admitted licence: read it before it ships`];
  }
  const marker = LICENCE_MARKERS[licence];
  if (text !== undefined && marker !== undefined && !text.includes(marker)) {
    return [`${what} says ${licence}, and the text it reproduces is not ${licence}'s`];
  }
  return [];
}

/**
 * Every way the reviewed list and the build disagree. Empty when they agree.
 *
 * - A package the build resolves (`Package.resolved`) or names
 *   (`Package.swift`) that the list lacks: it ships with no notice.
 * - A package the list holds that the build no longer resolves or names: a
 *   notice for something that does not ship, and a review nobody redid.
 * - A version, revision or location that differs: the text was read at another
 *   commit.
 * - A licence outside {@link ADMITTED_LICENCES}, anything GPL-family, or a
 *   licence the reproduced text is not.
 */
export function closureProblems(
  closure: IosNativeClosure,
  pins: readonly ResolvedPin[],
  declared: PackageSwiftDependencies,
): string[] {
  const problems: string[] = [];
  const listed = new Map(closure.packages.map((pkg) => [pkg.identity, pkg]));
  const resolved = new Map(pins.map((pin) => [pin.identity, pin]));

  for (const pin of pins) {
    const pkg = listed.get(pin.identity);
    if (pkg === undefined) {
      problems.push(
        `${pin.identity} ${String(pin.version)} is in Package.resolved and not in ` +
          'ios-native-closure.json: it ships with no notice',
      );
      continue;
    }
    if (pkg.version !== pin.version || pkg.revision !== pin.revision) {
      problems.push(
        `${pin.identity} is listed at ${pkg.version} (${pkg.revision}) and resolved at ` +
          `${String(pin.version)} (${pin.revision}): its licence was read at another commit`,
      );
    }
    if (pkg.location !== pin.location) {
      problems.push(
        `${pin.identity} is listed at ${pkg.location} and resolved from ${pin.location}`,
      );
    }
  }
  for (const pkg of closure.packages) {
    if (!resolved.has(pkg.identity)) {
      problems.push(
        `${pkg.identity} is in ios-native-closure.json and not in Package.resolved: ` +
          'it no longer ships',
      );
    }
    problems.push(
      ...licenceProblems(`${pkg.identity} ${pkg.version}`, pkg.licence, pkg.licenceFile.text),
    );
    for (const part of pkg.contains ?? []) {
      problems.push(...licenceProblems(`code inside ${pkg.identity}`, part.licence, undefined));
    }
  }

  const byLocation = new Map(closure.packages.map((pkg) => [pkg.location, pkg]));
  for (const dependency of declared.remote) {
    const pkg = byLocation.get(dependency.url);
    if (pkg === undefined) {
      problems.push(
        `Package.swift depends on ${dependency.url} and ios-native-closure.json lists no ` +
          'package there',
      );
    } else if (pkg.version !== dependency.version) {
      problems.push(
        `Package.swift pins ${dependency.url} at ${dependency.version} and the list has ` +
          pkg.version,
      );
    }
  }
  for (const pkg of closure.packages) {
    if (!declared.remote.some((dependency) => dependency.url === pkg.location)) {
      problems.push(`${pkg.identity} is listed and Package.swift does not depend on it`);
    }
  }

  const locals = new Map(closure.local.map((entry) => [entry.package, entry]));
  for (const dependency of declared.local) {
    const entry = locals.get(dependency.name);
    if (entry === undefined) {
      problems.push(
        `Package.swift builds ${dependency.name} from source and ios-native-closure.json ` +
          'does not list it',
      );
    } else if (npmPackageOf(dependency.path) !== entry.npm) {
      problems.push(
        `${dependency.name} is listed as built from ${entry.npm} and Package.swift builds it ` +
          `from ${dependency.path}`,
      );
    }
  }
  for (const entry of closure.local) {
    if (!declared.local.some((dependency) => dependency.name === entry.package)) {
      problems.push(`${entry.package} is listed and Package.swift no longer builds it`);
    }
  }
  return problems;
}

/** The committed list, `Package.resolved` and `Package.swift`, as the build reads them. */
export function readCommitted(): {
  closure: IosNativeClosure;
  pins: ResolvedPin[];
  declared: PackageSwiftDependencies;
} {
  return {
    closure: JSON.parse(readFileSync(IOS_NATIVE_CLOSURE_PATH, 'utf8')) as IosNativeClosure,
    pins: resolvedPins(readFileSync(PACKAGE_RESOLVED_PATH, 'utf8')),
    declared: packageSwiftDependencies(readFileSync(PACKAGE_SWIFT_PATH, 'utf8')),
  };
}

/**
 * The licence a local package's npm manifest declares, and its own licence
 * file's text, read from where `Package.swift`'s path points. The notice for
 * it is part 1's, so this only holds the licence to the admitted list.
 */
export function localLicenceProblems(
  entry: LocalSwiftPackage,
  manifest: { readonly license?: string },
  licenceFile: string | undefined,
): string[] {
  if (licenceFile === undefined) {
    return [`${entry.npm}, built into the app as ${entry.package}, ships no LICENSE file`];
  }
  return licenceProblems(
    `${entry.npm}, built into the app as ${entry.package},`,
    manifest.license ?? '(none declared)',
    licenceFile,
  );
}
