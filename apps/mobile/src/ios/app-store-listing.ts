// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The App Store listing and review notes, read and held to Apple's rules**
 * (#1780). The words are in `apps/mobile/APP_STORE.md`, one fenced block per
 * App Store Connect field, because the owner pastes them from there; this
 * module reads that file and says what is wrong with it. The test that runs
 * it, `app-store-listing.test.ts`, supplies what lives elsewhere: the source
 * code and privacy policy URLs (`apps/web/src/privacy/policy.ts`), ADR 0048
 * D-12's words (`no-medical-wording.ts`), the load-metric trademarks and
 * competitors' names (`demo/caption-words.ts`), `Info.plist`'s background
 * modes and the screens the notes send a reviewer to.
 *
 * Every limit and rule here was read on 2026-11-30 from Apple's pages, and
 * each says which:
 *
 * - App Store Connect's "Platform version information" and "App information"
 *   references for the field limits;
 * - App Review Guidelines 2.3.7 (no pricing in a name or subtitle, a name of
 *   30 characters) and 2.3.10 (no other mobile platform or marketplace in the
 *   metadata);
 * - "Guidelines for Using Apple Trademarks": a mark spelled and capitalised
 *   exactly as Apple's list has it, never plural or possessive, and never part
 *   of the product's own name.
 *
 * ⚠️ **What it cannot see**: a claim. RELEASE.md §4's checklist is words AND
 * claims (a heart-rate number called a limit, a claim to prevent anything);
 * this finds the words, and a person reads the rest.
 */

/** How Apple measures a field: Keywords and the review notes are bytes, the rest characters. */
type Measure = 'characters' | 'bytes';

/**
 * Every field `APP_STORE.md` must carry, with Apple's limit where it states
 * one. The name and subtitle are 30 characters (App information reference,
 * guideline 2.3.7), promotional text 170, the description 4000 and What's New
 * 4000 (read 2026-12-31: required for every version after the first); Keywords and
 * the review notes are 4000 and 100 **bytes** (Platform version information).
 */
export const APP_STORE_FIELDS = {
  Name: { limit: 30, measure: 'characters' },
  Subtitle: { limit: 30, measure: 'characters' },
  'Promotional Text': { limit: 170, measure: 'characters' },
  Description: { limit: 4000, measure: 'characters' },
  "What's New": { limit: 4000, measure: 'characters' },
  Keywords: { limit: 100, measure: 'bytes' },
  'Support URL': undefined,
  'Marketing URL': undefined,
  'Privacy Policy URL': undefined,
  Copyright: undefined,
  'Review Notes': { limit: 4000, measure: 'bytes' },
} as const satisfies Record<string, { limit: number; measure: Measure } | undefined>;

export type AppStoreField = keyof typeof APP_STORE_FIELDS;

const FIELDS = Object.keys(APP_STORE_FIELDS) as AppStoreField[];

/** The fields a customer reads on the product page, as opposed to the review notes. */
export const PUBLIC_FIELDS: readonly AppStoreField[] = FIELDS.filter((f) => f !== 'Review Notes');

/**
 * Each `### <Field>` heading's first fenced block, by field. A heading this
 * does not know, a field given twice and a heading with no block are all
 * faults, reported by {@link fieldFaults} rather than thrown, so that one
 * test names every problem at once.
 */
export function readListing(markdown: string): {
  readonly fields: Partial<Record<AppStoreField, string>>;
  readonly faults: readonly string[];
} {
  const fields: Partial<Record<AppStoreField, string>> = {};
  const faults: string[] = [];
  const heading = /^### (.+)$/gm;
  const matches = [...markdown.matchAll(heading)];
  matches.forEach((match, index) => {
    const name = (match[1] ?? '').trim();
    const end = matches[index + 1]?.index ?? markdown.length;
    const body = markdown.slice((match.index ?? 0) + match[0].length, end);
    if (!(FIELDS as readonly string[]).includes(name)) {
      faults.push(`"${name}" is not an App Store Connect field this file knows`);
      return;
    }
    const block = /^```text\n([\s\S]*?)\n```$/m.exec(body);
    if (block === null) {
      faults.push(`${name} has no fenced text block`);
      return;
    }
    if (fields[name as AppStoreField] !== undefined) {
      faults.push(`${name} is given twice`);
      return;
    }
    fields[name as AppStoreField] = block[1] ?? '';
  });
  return { fields, faults };
}

/** A field's length as Apple measures it. */
export function measured(text: string, measure: Measure): number {
  return measure === 'bytes' ? new TextEncoder().encode(text).length : [...text].length;
}

/**
 * Missing fields, fields over Apple's limit, and Keywords' own rules: a comma
 * list with no space beside a comma (a space is a byte the 100 pay for), each
 * keyword longer than two characters, and none repeated.
 */
export function fieldFaults(fields: Partial<Record<AppStoreField, string>>): string[] {
  const faults: string[] = [];
  for (const field of FIELDS) {
    const text = fields[field];
    if (text === undefined || text.trim() === '') {
      faults.push(`${field} is missing`);
      continue;
    }
    const rule = APP_STORE_FIELDS[field];
    if (rule !== undefined && measured(text, rule.measure) > rule.limit) {
      faults.push(
        `${field} is ${String(measured(text, rule.measure))} ${rule.measure}, over Apple's ${String(rule.limit)}`,
      );
    }
  }
  const keywords = fields.Keywords;
  if (keywords !== undefined) {
    if (/\s,|,\s/.test(keywords)) faults.push('Keywords has a space beside a comma');
    const words = keywords.split(',').map((word) => word.trim().toLowerCase());
    for (const word of words) {
      if (word.length <= 2) faults.push(`Keyword "${word}" is two characters or fewer`);
    }
    const repeated = words.filter((word, i) => words.indexOf(word) !== i);
    for (const word of new Set(repeated)) faults.push(`Keyword "${word}" is repeated`);
  }
  return faults;
}

/**
 * Apple's marks this listing could plausibly name, spelled as Apple's
 * trademark list spells them. Matched case-insensitively as whole words, so
 * `IPhone` and `iphone` are found as the wrong spelling of `iPhone`.
 */
export const APPLE_MARKS = [
  'iPhone',
  'iPad',
  'iPadOS',
  'iOS',
  'macOS',
  'Mac',
  'App Store',
  'Apple Watch',
  'Apple',
  'TestFlight',
  'HealthKit',
  'Siri',
] as const;

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Where `text` breaks Apple's naming rules: a mark spelled or capitalised
 * other than as Apple writes it (a sentence starting with *iPhone* keeps the
 * small *i*), or a mark made plural or possessive ("As adjectives, trademarks
 * may not be used in the plural or possessive form").
 */
export function appleMarkFaults(text: string): string[] {
  const faults: string[] = [];
  for (const mark of APPLE_MARKS) {
    const pattern = new RegExp(`\\b${escape(mark)}(s|['’]s)?\\b`, 'gi');
    for (const match of text.matchAll(pattern)) {
      const [found, suffix] = match;
      const word = suffix === undefined ? found : found.slice(0, found.length - suffix.length);
      // `Apple` also matches the start of `Apple Watch`, which is its own mark;
      // `Mac` matches nothing longer, being bounded.
      if (word !== mark) faults.push(`"${found}" is not spelled as Apple writes "${mark}"`);
      else if (suffix !== undefined) faults.push(`"${found}" makes "${mark}" plural or possessive`);
    }
  }
  return faults;
}

/**
 * Whether `text` names any of Apple's marks at all, in any spelling. Bounded
 * at both ends as {@link appleMarkFaults} is, so `machine` does not name *Mac*
 * while `Macs` and `iPad's` still name theirs.
 */
export function namesAppleMark(text: string): boolean {
  return APPLE_MARKS.some((mark) => new RegExp(`\\b${escape(mark)}(s|['’]s)?\\b`, 'i').test(text));
}

/**
 * Guideline 2.3.10: *"don't include names, icons, or imagery of other mobile
 * platforms or alternative app marketplaces in your app or metadata"*. The
 * Android copy and its direct download are RELEASE.md §11's paragraph for
 * Play, and must not follow the listing here.
 */
export const OTHER_PLATFORMS = [
  /\bandroid\b/i,
  /\bgoogle play\b/i,
  /\bplay store\b/i,
  /\bapks?\b/i,
  /\bf-droid\b/i,
  /\bappgallery\b/i,
  /\bgalaxy store\b/i,
  /\bdirect download\b/i,
] as const;

/** The first other platform or marketplace `text` names; `undefined` for none. */
export function otherPlatformIn(text: string): string | undefined {
  for (const pattern of OTHER_PLATFORMS) {
    const match = pattern.exec(text);
    if (match !== null) return match[0];
  }
  return undefined;
}

/**
 * Others' marketing names this project must not use: ADR 0048 D-13's list,
 * word for word (the load-metric trademarks, the list's last item, are
 * `caption-words.ts`'s and the test reads them from there).
 */
export const OTHERS_NAMES = [
  'Adaptive Training',
  'Progression Levels',
  'Workout Levels',
  'TrainNow',
  'SMART workouts',
  'MPA',
  'Maximum Power Available',
  'ActivePulse',
  'HR+',
] as const;

/** The first of {@link OTHERS_NAMES} `text` uses; `undefined` for none. */
export function othersNameIn(text: string): string | undefined {
  return OTHERS_NAMES.find((name) =>
    // `HR+` ends in a non-word character, so it is bounded by what follows it.
    new RegExp(`\\b${escape(name)}(?![\\w+])`, 'i').test(text),
  );
}

/**
 * Guideline 2.3.7: *"Metadata such as app names, subtitles, screenshots, and
 * previews should not include prices"*. Read in the name and the subtitle.
 */
export function pricingIn(text: string): string | undefined {
  return /\bfree\b|\bprices?\b|[$€£]\s?\d|\bsale\b|\bdiscount/i.exec(text)?.[0];
}

/** Every label the notes quote, in "double quotes", in order and once each. */
export function quotedLabels(notes: string): string[] {
  return [...new Set([...notes.matchAll(/"([^"\n]+)"/g)].map((match) => match[1] ?? ''))];
}

/** One background mode as the review notes describe it. */
export interface BackgroundModeEntry {
  readonly key: string;
  readonly feature?: string;
  readonly start?: string;
  readonly stop?: string;
}

/**
 * The review notes' `BACKGROUND MODES` section, read: each entry is a line
 * holding the key alone, then its `Feature:`, `Start:` and `Stop:` lines.
 * The section ends at the next heading, a line in capitals.
 */
export function backgroundModeEntries(notes: string): BackgroundModeEntry[] {
  const lines = notes.split('\n');
  const from = lines.findIndex((line) => line.startsWith('BACKGROUND MODES'));
  if (from === -1) return [];
  const entries: { key: string; feature?: string; start?: string; stop?: string }[] = [];
  for (const line of lines.slice(from + 1)) {
    if (/^[A-Z][A-Z ()-]+$/.test(line)) break;
    const field = /^(Feature|Start|Stop): (.+)$/.exec(line);
    const current = entries.at(-1);
    if (field !== null && current !== undefined) {
      const [, name, value] = field;
      if (name === 'Feature') current.feature = value;
      else if (name === 'Start') current.start = value;
      else current.stop = value;
    } else if (/^[a-z][a-z-]*$/.test(line)) {
      entries.push({ key: line });
    }
  }
  return entries;
}

/**
 * Guideline 2.5.4, as #1780 words it: each background mode is named with the
 * feature that uses it and how a reviewer starts and stops that session —
 * every mode `Info.plist` asks for, and none it does not.
 */
export function backgroundModeFaults(notes: string, infoPlistModes: readonly string[]): string[] {
  const entries = backgroundModeEntries(notes);
  const faults: string[] = [];
  for (const mode of infoPlistModes) {
    const entry = entries.find((e) => e.key === mode);
    if (entry === undefined) {
      faults.push(`the review notes do not name the background mode ${mode}`);
      continue;
    }
    if (entry.feature === undefined) faults.push(`${mode} has no Feature: line`);
    if (entry.start === undefined) faults.push(`${mode} has no Start: line`);
    if (entry.stop === undefined) faults.push(`${mode} has no Stop: line`);
  }
  for (const entry of entries) {
    if (!infoPlistModes.includes(entry.key)) {
      faults.push(`the review notes name ${entry.key}, which Info.plist does not ask for`);
    }
  }
  return faults;
}

/**
 * Whether `label` is on screen in `source`: JSX text between two tags, or a
 * string literal, whole. White space is collapsed first, as a browser does,
 * so a label Prettier wrapped onto its own line is still found.
 */
export function rendersLabel(source: string, label: string): boolean {
  const text = source.replace(/\s+/g, ' ');
  const quoted = escape(label);
  return new RegExp(`>\\s?${quoted}\\s?<|'${quoted}'|"${quoted}"|\`${quoted}\``).test(text);
}
