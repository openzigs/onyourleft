// SPDX-License-Identifier: AGPL-3.0-or-later

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  closureProblems,
  type IosNativeClosure,
  localLicenceProblems,
  npmPackageOf,
  PACKAGE_SWIFT_PATH,
  packageSwiftDependencies,
  readCommitted,
  resolvedPins,
} from './native-closure';

const committed = readCommitted();

/** The committed list with one change, for the cases that must go red. */
const changed = (edit: (closure: IosNativeClosure) => IosNativeClosure): IosNativeClosure =>
  edit(structuredClone<IosNativeClosure>(committed.closure));

describe('the iOS native closure (#1758)', () => {
  it('agrees with Package.resolved and Package.swift as committed', () => {
    expect(closureProblems(committed.closure, committed.pins, committed.declared)).toEqual([]);
  });

  it('reads at least one remote pin and the two plugins, so the agreement is not vacuous', () => {
    expect(committed.pins.map((pin) => pin.identity)).toContain('capacitor-swift-pm');
    expect(committed.declared.local.map((dependency) => dependency.name).sort()).toEqual([
      'CapacitorCommunityBluetoothLe',
      'CapacitorSplashScreen',
    ]);
  });

  it('fails a package the build resolves and the list lacks', () => {
    const pins = [
      ...committed.pins,
      {
        identity: 'swift-collections',
        location: 'https://github.com/apple/swift-collections.git',
        version: '1.1.0',
        revision: 'abc',
      },
    ];
    expect(closureProblems(committed.closure, pins, committed.declared)).toEqual([
      'swift-collections 1.1.0 is in Package.resolved and not in ios-native-closure.json: ' +
        'it ships with no notice',
    ]);
  });

  it('fails a listed package that no longer ships', () => {
    const problems = closureProblems(committed.closure, [], {
      remote: [],
      local: committed.declared.local,
    });
    expect(problems).toContain(
      'capacitor-swift-pm is in ios-native-closure.json and not in Package.resolved: it no longer ships',
    );
    expect(problems).toContain(
      'capacitor-swift-pm is listed and Package.swift does not depend on it',
    );
  });

  it('fails a licence read at a commit the build no longer resolves', () => {
    const pins = committed.pins.map((pin) => ({ ...pin, version: '8.6.0', revision: 'def' }));
    expect(closureProblems(committed.closure, pins, committed.declared)).toContainEqual(
      expect.stringContaining('its licence was read at another commit'),
    );
  });

  it('fails a package resolved from a fork or mirror of the listed location', () => {
    const pins = committed.pins.map((pin) => ({
      ...pin,
      location: 'https://example.invalid/mirror/capacitor-swift-pm.git',
    }));
    expect(closureProblems(committed.closure, pins, committed.declared)).toEqual([
      'capacitor-swift-pm is listed at https://github.com/ionic-team/capacitor-swift-pm.git ' +
        'and resolved from https://example.invalid/mirror/capacitor-swift-pm.git',
    ]);
  });

  it('fails a remote Package.swift depends on that the list has no package at', () => {
    const declared = {
      ...committed.declared,
      remote: [
        ...committed.declared.remote,
        { url: 'https://example.invalid/other/package.git', version: '1.0.0' },
      ],
    };
    expect(closureProblems(committed.closure, committed.pins, declared)).toEqual([
      'Package.swift depends on https://example.invalid/other/package.git and ' +
        'ios-native-closure.json lists no package there',
    ]);
  });

  it('fails an unparseable .package line, which reads as an unlisted remote', () => {
    const declared = {
      ...committed.declared,
      remote: [
        ...committed.declared.remote,
        ...packageSwiftDependencies('.package(path: "../x")').remote,
      ],
    };
    expect(closureProblems(committed.closure, committed.pins, declared)).toContainEqual(
      expect.stringContaining('lists no package there'),
    );
  });

  it('fails a remote package Package.swift pins at another version', () => {
    const declared = {
      ...committed.declared,
      remote: committed.declared.remote.map((dependency) => ({ ...dependency, version: '8.6.0' })),
    };
    expect(closureProblems(committed.closure, committed.pins, declared)).toEqual([
      'Package.swift pins https://github.com/ionic-team/capacitor-swift-pm.git at 8.6.0 and ' +
        'the list has 8.5.3',
    ]);
  });

  it('fails a plugin built from source that the list lacks, and one it lists that is gone', () => {
    const declared = {
      ...committed.declared,
      local: [
        ...committed.declared.local.filter((d) => d.name !== 'CapacitorSplashScreen'),
        { name: 'CapacitorCamera', path: '../../node_modules/@capacitor/camera' },
      ],
    };
    expect(closureProblems(committed.closure, committed.pins, declared)).toEqual([
      'Package.swift builds CapacitorCamera from source and ios-native-closure.json does not list it',
      'CapacitorSplashScreen is listed and Package.swift no longer builds it',
    ]);
  });

  it('fails a plugin listed as built from another npm package', () => {
    const closure = changed((c) => ({
      ...c,
      local: c.local.map((entry) =>
        entry.package === 'CapacitorSplashScreen' ? { ...entry, npm: '@capacitor/camera' } : entry,
      ),
    }));
    expect(closureProblems(closure, committed.pins, committed.declared)).toEqual([
      expect.stringContaining('CapacitorSplashScreen is listed as built from @capacitor/camera'),
    ]);
  });

  it('refuses anything GPL-family, in a package or in code inside one', () => {
    const closure = changed((c) => ({
      ...c,
      packages: c.packages.map((pkg) => ({
        ...pkg,
        licence: 'LGPL-2.1-only',
        contains: [{ what: 'x', licence: 'GPL-3.0-only' }],
      })),
    }));
    expect(closureProblems(closure, committed.pins, committed.declared)).toEqual([
      'capacitor-swift-pm 8.5.3 is LGPL-2.1-only: nothing GPL-family may ship (CLAUDE.md §3)',
      'code inside capacitor-swift-pm is GPL-3.0-only: nothing GPL-family may ship (CLAUDE.md §3)',
    ]);
  });

  it('refuses a licence nobody has admitted, such as a non-OSI one', () => {
    const closure = changed((c) => ({
      ...c,
      packages: c.packages.map((pkg) => ({ ...pkg, licence: 'BUSL-1.1' })),
    }));
    expect(closureProblems(closure, committed.pins, committed.declared)).toEqual([
      'capacitor-swift-pm 8.5.3 is BUSL-1.1, which is not an admitted licence: read it before it ships',
    ]);
  });

  it('fails a licence the reproduced text is not', () => {
    const closure = changed((c) => ({
      ...c,
      packages: c.packages.map((pkg) => ({
        ...pkg,
        licenceFile: { ...pkg.licenceFile, text: 'Apache License\nVersion 2.0' },
      })),
    }));
    expect(closureProblems(closure, committed.pins, committed.declared)).toEqual([
      "capacitor-swift-pm 8.5.3 says MIT, and the text it reproduces is not MIT's",
    ]);
  });

  it("names each plugin's npm package from the path Package.swift gives", () => {
    expect(
      npmPackageOf(
        '../../../../../node_modules/.pnpm/@capacitor+splash-screen@8.0.2_@capacitor+core@8.5.3/node_modules/@capacitor/splash-screen',
      ),
    ).toBe('@capacitor/splash-screen');
    expect(npmPackageOf('../node_modules/plain-package/')).toBe('plain-package');
    expect(npmPackageOf('symlinks/x')).toBeUndefined();
  });

  it('reads a .package line it cannot parse as a dependency, so it is not dropped', () => {
    const declared = packageSwiftDependencies(
      '        .package(url: "https://example.invalid/x.git", branch: "main")\n',
    );
    expect(declared.remote).toEqual([
      { url: '.package(url: "https://example.invalid/x.git", branch: "main")', version: '' },
    ]);
  });

  it('reads the pins of a Package.resolved', () => {
    expect(
      resolvedPins(
        JSON.stringify({
          pins: [
            {
              identity: 'a',
              location: 'https://example.invalid/a.git',
              state: { revision: 'r', version: '1.0.0' },
            },
          ],
          version: 3,
        }),
      ),
    ).toEqual([
      { identity: 'a', location: 'https://example.invalid/a.git', version: '1.0.0', revision: 'r' },
    ]);
  });

  // Each plugin's own licence file, read from where Package.swift points:
  // the npm package's directory in the installed tree, not the manifest's
  // word for it alone.
  for (const dependency of committed.declared.local) {
    it(`reads ${dependency.name}'s own licence file and admits it`, () => {
      const entry = committed.closure.local.find((e) => e.package === dependency.name);
      expect(entry).toBeDefined();
      if (entry === undefined) return;
      const directory = resolve(dirname(PACKAGE_SWIFT_PATH), dependency.path);
      const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as {
        name: string;
        license?: string;
      };
      expect(manifest.name).toBe(entry.npm);
      const licence = join(directory, 'LICENSE');
      expect(
        localLicenceProblems(
          entry,
          manifest,
          existsSync(licence) ? readFileSync(licence, 'utf8') : undefined,
        ),
      ).toEqual([]);
    });
  }

  it('fails a local package with no licence file, or a GPL one', () => {
    const entry = { package: 'X', npm: 'x', why: '' };
    expect(localLicenceProblems(entry, { license: 'MIT' }, undefined)).toEqual([
      'x, built into the app as X, ships no LICENSE file',
    ]);
    expect(localLicenceProblems(entry, { license: 'GPL-3.0-only' }, 'text')).toEqual([
      'x, built into the app as X, is GPL-3.0-only: nothing GPL-family may ship (CLAUDE.md §3)',
    ]);
  });
});
