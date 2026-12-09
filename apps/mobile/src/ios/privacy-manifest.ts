// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What the app's privacy manifest must say** (#1775):
 * `apps/mobile/ios/App/App/PrivacyInfo.xcprivacy`.
 *
 * Since 2024-05-01 App Store Connect refuses an upload whose code calls a
 * *required-reason API* — file timestamps, system boot time, disk space,
 * active keyboards, `UserDefaults` — without a declared reason, *"including
 * from third-party SDKs"*. Three things are held here, each as a pure function
 * that `privacy-manifest.test.ts` drives over the committed manifest and the
 * shipped native sources:
 *
 * 1. **Required-reason APIs.** {@link requiredReasonUses} is a text scan over
 *    Swift and Objective-C, the scan Capacitor's privacy-manifest guide points
 *    to (`required_reason_api_text_scanner.sh`), its search list widened to
 *    Apple's own list of APIs per category. Every category a scan finds must be
 *    declared with at least one of Apple's reason codes for it
 *    ({@link accessedApiFaults}); in the app's own manifest, a category no
 *    scanned source uses is a fault too, so the declaration says exactly what
 *    the code does.
 * 2. **Tracking.** `NSPrivacyTracking` is `false` and there are no tracking
 *    domains: the app has no analytics and no advertising.
 * 3. **Collected data.** `NSPrivacyCollectedDataTypes` must agree with the
 *    answers filed for the store: the App Privacy label's rows in
 *    `app-privacy.ts` (#1776), each of which names the Play Data Safety row it
 *    answers for. A type in the manifest with no collected row, a collected
 *    row whose type the manifest lacks, or a linkage or purposes the label
 *    does not give, is a fault ({@link collectedDataFaults}).
 *
 * ⚠️ **A text scan, deliberately wide** — as `swift-network.ts` is. It names
 * the API in code with its comments removed; it does not decide whether a use
 * is real. A false alarm costs a declared reason, or a reviewed line; a miss is
 * a refused upload. What it cannot see: a binary framework. Capacitor's own
 * xcframework (from `capacitor-swift-pm`) is built from the `@capacitor/ios`
 * sources of the same version, which the test scans instead and holds to that
 * version, and it carries its own manifest, which the test reads.
 *
 * ⚠️ **When to scan again**: whenever native code is added — #1763's
 * restoration and #1765's keep-alive are the next — and on every Capacitor or
 * plugin bump. The test does it on every run, over whatever
 * `CapApp-SPM/Package.swift` names, so a new plugin is scanned without an edit
 * here.
 */

import { APPLE_DATA_TYPE_KEY, APPLE_PURPOSE_KEY, type AppPrivacyRow } from './app-privacy';

import { swiftCode } from './swift-network';

// --- Required-reason APIs ------------------------------------------------------

/**
 * Apple's required-reason API categories: for each, the APIs it covers as
 * patterns over code, and the reason codes Apple accepts for it (Apple's
 * "Describing use of required reason API", read 2026-11-29).
 */
export const REQUIRED_REASON_CATEGORIES: Readonly<
  Record<
    string,
    {
      readonly reasons: readonly string[];
      readonly apis: readonly (readonly [name: string, pattern: RegExp])[];
    }
  >
> = {
  NSPrivacyAccessedAPICategoryFileTimestamp: {
    reasons: ['DDA9.1', 'C617.1', '3B52.1', '0A2A.1'],
    apis: [
      ['creationDate', /\.creationDate(?:Key)?\b/],
      ['modificationDate', /\.(?:file|content)?[mM]odificationDate(?:Key)?\b/],
      ['NSFile…Date', /\bNSFile(?:Creation|Modification)Date\b/],
      ['NSURL…DateKey', /\bNSURL(?:Creation|ContentModification)DateKey\b/],
      ['getattrlist', /\bf?getattrlist(?:bulk|at)?\s*\(/],
      ['stat', /\b[fl]?stat(?:at)?\s*\(/],
      ['struct stat times', /\bst_(?:a|m|c|birth)time/],
    ],
  },
  NSPrivacyAccessedAPICategorySystemBootTime: {
    reasons: ['35F9.1', '8FFB.1', '3D61.1'],
    apis: [
      ['systemUptime', /\bsystemUptime\b/],
      ['mach_absolute_time', /\bmach_absolute_time\s*\(/],
    ],
  },
  NSPrivacyAccessedAPICategoryDiskSpace: {
    reasons: ['85F4.1', 'E174.1', '7D9E.1', 'B728.1'],
    apis: [
      [
        'volume capacity key',
        /(?:\bNSURLV|\.v)olume(?:AvailableCapacity(?:ForImportantUsage|ForOpportunisticUsage)?|TotalCapacity)Key\b/,
      ],
      ['file system size', /\bNSFileSystem(?:Free)?Size\b|\.system(?:Free)?Size\b/],
      ['statfs', /\bf?statv?fs\s*\(/],
    ],
  },
  NSPrivacyAccessedAPICategoryActiveKeyboards: {
    reasons: ['3EC4.1', '54BD.1'],
    apis: [['activeInputModes', /\bactiveInputModes\b/]],
  },
  NSPrivacyAccessedAPICategoryUserDefaults: {
    reasons: ['CA92.1', '1C8F.1', 'C56D.1', 'AC6B.1'],
    apis: [
      ['UserDefaults', /\b(?:NS)?UserDefaults\b/],
      ['@AppStorage', /@AppStorage\b/],
    ],
  },
};

/** One required-reason API named in a source: its category, which API, and the line. */
export interface RequiredReasonUse {
  readonly category: string;
  readonly api: string;
  readonly line: number;
}

/**
 * Every required-reason API a Swift or Objective-C source names in code, in
 * line order. Comments are removed first (both languages share `//` and
 * `/* *\/`), so a sentence about `UserDefaults` is not a use of it.
 */
export function requiredReasonUses(source: string): RequiredReasonUse[] {
  const uses: RequiredReasonUse[] = [];
  swiftCode(source)
    .split('\n')
    .forEach((text, index) => {
      for (const [category, { apis }] of Object.entries(REQUIRED_REASON_CATEGORIES)) {
        for (const [api, pattern] of apis) {
          if (pattern.test(text)) uses.push({ category, api, line: index + 1 });
        }
      }
    });
  return uses;
}

// --- Swift Package Manager -----------------------------------------------------

/**
 * The local packages `CapApp-SPM/Package.swift` names, as written
 * (`.package(name: "…", path: "…")`): the plugins, each in `node_modules`.
 */
export function localPackagePaths(packageSwift: string): string[] {
  return [...swiftCode(packageSwift).matchAll(/\.package\s*\([^)]*?\bpath\s*:\s*"([^"]+)"/g)].map(
    (match) => match[1] ?? '',
  );
}

/** The exact version a remote package is pinned to, or `null` when it is not pinned exactly. */
export function exactPackageVersion(packageSwift: string, url: string): string | null {
  for (const match of swiftCode(packageSwift).matchAll(/\.package\s*\(([^)]*)\)/g)) {
    const args = match[1] ?? '';
    if (!args.includes(`"${url}"`)) continue;
    return /\bexact\s*:\s*"([^"]+)"/.exec(args)?.[1] ?? null;
  }
  return null;
}

// --- The property list ---------------------------------------------------------

/** A value in an XML property list, as far as a privacy manifest uses one. */
export type PlistValue =
  string | number | boolean | readonly PlistValue[] | { readonly [key: string]: PlistValue };

type Token =
  | { readonly kind: 'open' | 'close' | 'empty'; readonly name: string }
  | { readonly kind: 'text'; readonly text: string };

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

function tokens(xml: string): Token[] {
  const found: Token[] = [];
  const pattern = /<(\/?)([A-Za-z]+)(?:\s[^>]*?)?(\/?)>|([^<]+)/y;
  while (pattern.lastIndex < xml.length) {
    const at = pattern.lastIndex;
    // A comment, the XML declaration and the DOCTYPE are passed over where
    // they stand, not cut out of the text first: one pass, so nothing a
    // removal joins together is left to be read as markup. XML ends a comment
    // only at `-->`; one never ended throws.
    const skip = (
      [
        ['<!--', '-->'],
        ['<?', '?>'],
        ['<!DOCTYPE', '>'],
      ] as const
    ).find(([open]) => xml.startsWith(open, at));
    if (skip !== undefined) {
      const end = xml.indexOf(skip[1], at + skip[0].length);
      if (end === -1) throw new Error(`plist: ${skip[0]} at offset ${String(at)} never ends`);
      pattern.lastIndex = end + skip[1].length;
      continue;
    }
    const match = pattern.exec(xml);
    if (match === null) {
      throw new Error(`plist: unreadable markup at offset ${String(at)}`);
    }
    const [, closing, name, empty, text] = match;
    if (text !== undefined) {
      found.push({
        kind: 'text',
        text: text.replace(
          /&(amp|lt|gt|quot|apos);/g,
          (_, entity: string) => ENTITIES[entity] ?? '',
        ),
      });
    } else {
      found.push({
        kind: closing === '/' ? 'close' : empty === '/' ? 'empty' : 'open',
        name: name ?? '',
      });
    }
  }
  return found;
}

/**
 * An XML property list, read. Only what a privacy manifest holds — `dict`,
 * `array`, `key`, `string`, `integer`, `true` and `false` — and anything else
 * throws rather than being skipped, so a manifest this cannot read fails the
 * test instead of passing over nothing.
 */
export function parsePlist(xml: string): PlistValue {
  const list = tokens(xml).filter((token) => token.kind !== 'text' || token.text.trim() !== '');
  let at = 0;
  const next = (): Token => {
    const token = list[at];
    if (token === undefined) throw new Error('plist: the document ends early');
    at += 1;
    return token;
  };
  const expect = (kind: 'open' | 'close', name: string): void => {
    const token = next();
    if (token.kind !== kind || token.name !== name) {
      throw new Error(`plist: expected <${kind === 'close' ? '/' : ''}${name}>`);
    }
  };
  const textUntil = (name: string): string => {
    const token = list[at];
    let text = '';
    if (token?.kind === 'text') {
      text = token.text;
      at += 1;
    }
    expect('close', name);
    return text;
  };

  const value = (): PlistValue => {
    const token = next();
    if (token.kind === 'text') throw new Error('plist: text where a value belongs');
    if (token.kind === 'close') throw new Error(`plist: </${token.name}> where a value belongs`);
    const empty = token.kind === 'empty';
    switch (token.name) {
      case 'true':
      case 'false':
        if (!empty) expect('close', token.name);
        return token.name === 'true';
      case 'string':
        return empty ? '' : textUntil('string');
      case 'integer': {
        const text = empty ? '' : textUntil('integer').trim();
        if (!/^-?\d+$/.test(text)) throw new Error('plist: an <integer> that is not one');
        return Number(text);
      }
      case 'array': {
        const items: PlistValue[] = [];
        if (empty) return items;
        for (;;) {
          const head = list[at];
          if (head?.kind === 'close' && head.name === 'array') break;
          items.push(value());
        }
        expect('close', 'array');
        return items;
      }
      case 'dict': {
        const entries: Record<string, PlistValue> = {};
        if (empty) return entries;
        for (;;) {
          const head = next();
          if (head.kind === 'close' && head.name === 'dict') return entries;
          if (head.kind !== 'open' || head.name !== 'key') {
            throw new Error('plist: a <dict> entry that does not start with <key>');
          }
          const key = textUntil('key');
          if (Object.hasOwn(entries, key)) throw new Error(`plist: the key ${key} appears twice`);
          entries[key] = value();
        }
      }
      default:
        throw new Error(`plist: <${token.name}> is not read here`);
    }
  };

  expect('open', 'plist');
  const root = value();
  expect('close', 'plist');
  if (at !== list.length) throw new Error('plist: content after </plist>');
  return root;
}

// --- The checks ----------------------------------------------------------------

type Dict = { readonly [key: string]: PlistValue };

const isDict = (value: PlistValue | undefined): value is Dict =>
  value !== undefined && typeof value === 'object' && !Array.isArray(value);

const asArray = (value: PlistValue | undefined): readonly PlistValue[] | null =>
  Array.isArray(value) ? (value as readonly PlistValue[]) : null;

/** `NSPrivacyTracking` is `false`, and no tracking domain is listed. */
export function trackingFaults(manifest: PlistValue): string[] {
  if (!isDict(manifest)) return ['the manifest is not a dictionary'];
  const faults: string[] = [];
  if (manifest['NSPrivacyTracking'] !== false) {
    faults.push(`NSPrivacyTracking is ${JSON.stringify(manifest['NSPrivacyTracking'])}, not false`);
  }
  const domains = manifest['NSPrivacyTrackingDomains'];
  if (domains !== undefined && asArray(domains)?.length !== 0) {
    faults.push(`NSPrivacyTrackingDomains is ${JSON.stringify(domains)}, not empty`);
  }
  return faults;
}

/**
 * Every way a manifest's `NSPrivacyAccessedAPITypes` fails to declare the
 * categories a scan `found`: an unknown category, a missing or foreign reason
 * code, a category listed twice, a found category not declared — and, when
 * `exact`, a declared category nothing found.
 */
export function accessedApiFaults(
  manifest: PlistValue,
  found: ReadonlySet<string>,
  exact: boolean,
): string[] {
  if (!isDict(manifest)) return ['the manifest is not a dictionary'];
  const entries = asArray(manifest['NSPrivacyAccessedAPITypes']);
  if (entries === null) return ['NSPrivacyAccessedAPITypes is not an array'];
  const faults: string[] = [];
  const declared = new Set<string>();
  for (const entry of entries) {
    const category = isDict(entry) ? entry['NSPrivacyAccessedAPIType'] : undefined;
    const known = typeof category === 'string' ? REQUIRED_REASON_CATEGORIES[category] : undefined;
    if (!isDict(entry) || typeof category !== 'string' || known === undefined) {
      faults.push(`an accessed API entry names no known category: ${JSON.stringify(entry)}`);
      continue;
    }
    if (declared.has(category)) faults.push(`${category} is declared twice`);
    declared.add(category);
    const reasons = asArray(entry['NSPrivacyAccessedAPITypeReasons']) ?? [];
    if (reasons.length === 0) faults.push(`${category} gives no reason code`);
    for (const reason of reasons) {
      if (typeof reason !== 'string' || !known.reasons.includes(reason)) {
        faults.push(`${category} gives ${JSON.stringify(reason)}, not one of Apple's codes for it`);
      }
    }
  }
  for (const category of found) {
    if (!declared.has(category)) faults.push(`${category} is used but not declared`);
  }
  if (exact) {
    for (const category of declared) {
      if (!found.has(category))
        faults.push(`${category} is declared but no scanned source uses it`);
    }
  }
  return faults;
}

/** Apple's data types for `NSPrivacyCollectedDataType` (its "Describing data use"). */
export const APPLE_DATA_TYPES: readonly string[] = Object.values(APPLE_DATA_TYPE_KEY);

/** Apple's purposes for `NSPrivacyCollectedDataTypePurposes`. */
export const APPLE_PURPOSES: readonly string[] = Object.values(APPLE_PURPOSE_KEY);

/**
 * Every way a manifest's `NSPrivacyCollectedDataTypes` disagrees with the App
 * Privacy label's collected rows (`app-privacy.ts`): a type in one but not the
 * other, a linkage or purposes the label does not give, an unknown type or
 * purpose, a type listed twice, or a type used to track. A type is linked if
 * any row of it is, as the label shows it once.
 */
export function collectedDataFaults(
  manifest: PlistValue,
  label: readonly Pick<AppPrivacyRow, 'appleType' | 'collected' | 'linked' | 'purposes'>[],
): string[] {
  if (!isDict(manifest)) return ['the manifest is not a dictionary'];
  const faults: string[] = [];

  const expected = new Map<string, { linked: boolean; purposes: Set<string> }>();
  for (const row of label) {
    if (!row.collected) continue;
    const type = APPLE_DATA_TYPE_KEY[row.appleType];
    const answer = expected.get(type) ?? { linked: false, purposes: new Set<string>() };
    answer.linked ||= row.linked === true;
    for (const purpose of row.purposes ?? []) answer.purposes.add(APPLE_PURPOSE_KEY[purpose]);
    expected.set(type, answer);
  }

  const entries = asArray(manifest['NSPrivacyCollectedDataTypes']);
  if (entries === null) return [...faults, 'NSPrivacyCollectedDataTypes is not an array'];
  const declared = new Set<string>();
  for (const entry of entries) {
    const type = isDict(entry) ? entry['NSPrivacyCollectedDataType'] : undefined;
    if (!isDict(entry) || typeof type !== 'string' || !APPLE_DATA_TYPES.includes(type)) {
      faults.push(`a collected entry names no known data type: ${JSON.stringify(entry)}`);
      continue;
    }
    if (declared.has(type)) faults.push(`${type} is declared twice`);
    declared.add(type);
    const answer = expected.get(type);
    const linked = entry['NSPrivacyCollectedDataTypeLinked'];
    if (typeof linked !== 'boolean') {
      faults.push(`${type} does not say whether it is linked to the rider`);
    } else if (answer !== undefined && linked !== answer.linked) {
      faults.push(
        `${type} is declared linked ${String(linked)}, and the label answers ${String(answer.linked)}`,
      );
    }
    if (entry['NSPrivacyCollectedDataTypeTracking'] !== false) {
      faults.push(`${type} is not declared NSPrivacyCollectedDataTypeTracking false`);
    }
    const purposes = asArray(entry['NSPrivacyCollectedDataTypePurposes']) ?? [];
    if (purposes.length === 0) faults.push(`${type} gives no purpose`);
    for (const purpose of purposes) {
      if (typeof purpose !== 'string' || !APPLE_PURPOSES.includes(purpose)) {
        faults.push(`${type} gives ${JSON.stringify(purpose)}, not one of Apple's purposes`);
      }
    }
    if (answer !== undefined) {
      const given = [...new Set(purposes.filter((p) => typeof p === 'string'))].sort();
      const wanted = [...answer.purposes].sort();
      if (given.join() !== wanted.join()) {
        faults.push(
          `${type} gives purposes ${given.join(', ')}, and the label answers ${wanted.join(', ')}`,
        );
      }
    }
  }
  for (const type of expected.keys()) {
    if (!declared.has(type)) faults.push(`${type} is collected but not in the manifest`);
  }
  for (const type of declared) {
    if (!expected.has(type)) faults.push(`${type} is in the manifest but no collected row is it`);
  }
  return faults;
}
