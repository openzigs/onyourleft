// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * #1780: the App Store listing and review notes in `apps/mobile/APP_STORE.md`,
 * read as the owner pastes them, and held to RELEASE.md §4's wording list,
 * Apple's limits and naming rules, ADR 0025 D-7's source link, `Info.plist`'s
 * background modes, and the screens the notes send a reviewer to.
 *
 * The imports from `apps/web` cross from one app into another, which the
 * boundary rule permits (`night-colours.test.ts` says why): each is a list or
 * a constant the listing must agree with, read from where it is decided.
 */

import { readdirSync, readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { refusedWords } from '../../../web/src/demo/caption-words';
import { bannedWordIn } from '../../../web/src/privacy/no-medical-wording';
import { PRIVACY_POLICY_URL, SOURCE_CODE_URL } from '../../../web/src/privacy/policy';
import { offeredOn, routeOffered } from '../../../web/src/shell/offered';
import { ERASE_ACCOUNT_TEXT } from '../../../web/src/views/erase-account-text';
import {
  APP_STORE_FIELDS,
  appleMarkFaults,
  backgroundModeEntries,
  backgroundModeFaults,
  fieldFaults,
  measured,
  namesAppleMark,
  otherPlatformIn,
  othersNameIn,
  pricingIn,
  PUBLIC_FIELDS,
  quotedLabels,
  readListing,
  rendersLabel,
  type AppStoreField,
} from './app-store-listing';
import { parsePlist, type PlistValue } from './privacy-manifest';

const ROOT = new URL('../../../../', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, ROOT), 'utf8');

const LISTING = readListing(read('apps/mobile/APP_STORE.md'));
const field = (name: AppStoreField): string => LISTING.fields[name] ?? '';
const NOTES = field('Review Notes');
const everyField: readonly AppStoreField[] = [...PUBLIC_FIELDS, 'Review Notes'];

// --- The pure rules, on input made to break them -------------------------------

describe('the rules, against text written to break them', () => {
  it('finds a mark spelled wrong, made plural or made possessive', () => {
    expect(appleMarkFaults('IPhone and iphone')).toHaveLength(2);
    expect(appleMarkFaults('two iPhones')).toEqual([
      '"iPhones" makes "iPhone" plural or possessive',
    ]);
    expect(appleMarkFaults("the iPad's screen")).toHaveLength(1);
    expect(appleMarkFaults('the iPad’s screen')).toHaveLength(1);
    expect(appleMarkFaults('the app store')).toHaveLength(1);
    expect(appleMarkFaults('IOS 17')).toHaveLength(1);
  });

  it('passes the marks written as Apple writes them', () => {
    expect(
      appleMarkFaults('Runs on iPhone and iPad, iPadOS and iOS, from the App Store; Apple Watch.'),
    ).toEqual([]);
    expect(namesAppleMark('On Your Left')).toBe(false);
    expect(namesAppleMark('Left for iphone')).toBe(true);
  });

  it('finds a mark only as a whole word, plural or possessive included', () => {
    expect(namesAppleMark('a machine-made world')).toBe(false);
    expect(namesAppleMark('ride the macadam')).toBe(false);
    expect(namesAppleMark('on Macs')).toBe(true);
    expect(namesAppleMark("the iPad's screen")).toBe(true);
    expect(namesAppleMark('the iPad’s screen')).toBe(true);
  });

  it('finds another mobile platform or marketplace', () => {
    expect(otherPlatformIn('Also on Android')).toBe('Android');
    expect(otherPlatformIn('the Google Play copy')).toBe('Google Play');
    expect(otherPlatformIn('download the APK')).toBe('APK');
    expect(otherPlatformIn('a 3D world drawn from the map')).toBeUndefined();
  });

  it("finds ADR 0048 D-13's names, and not a word that merely contains one", () => {
    expect(othersNameIn('try HR+ mode')).toBe('HR+');
    expect(othersNameIn('Adaptive training for you')).toBe('Adaptive Training');
    expect(othersNameIn('heart rate (HR) and power')).toBeUndefined();
    expect(othersNameIn('impact')).toBeUndefined();
  });

  it('finds a price in a name or subtitle', () => {
    expect(pricingIn('Free indoor cycling')).toBe('Free');
    expect(pricingIn('Only $4 a month')).toBe('$4');
    expect(pricingIn('Open-source indoor cycling')).toBeUndefined();
  });

  it('measures Keywords and the notes in bytes, the rest in characters', () => {
    expect(measured('é', 'bytes')).toBe(2);
    expect(measured('é', 'characters')).toBe(1);
    expect(APP_STORE_FIELDS.Keywords.measure).toBe('bytes');
    expect(APP_STORE_FIELDS['Review Notes'].measure).toBe('bytes');
  });

  it('finds a missing field, an over-long one and a broken keyword list', () => {
    const faults = fieldFaults({
      Name: 'x'.repeat(31),
      "What's New": 'x'.repeat(4001),
      Keywords: 'bike, ride,ok,bike',
    });
    expect(faults).toContain("Name is 31 characters, over Apple's 30");
    expect(faults).toContain("What's New is 4001 characters, over Apple's 4000");
    expect(faults).toContain('Subtitle is missing');
    expect(faults).toContain('Keywords has a space beside a comma');
    expect(faults).toContain('Keyword "ok" is two characters or fewer');
    expect(faults).toContain('Keyword "bike" is repeated');
  });

  it('reads each field once, and says what it cannot read', () => {
    const { fields, faults } = readListing(
      '### Name\n\n```text\nA\n```\n\n### Name\n\n```text\nB\n```\n\n### Tagline\n\n```text\nC\n```\n\n### Subtitle\n\nno block\n',
    );
    expect(fields.Name).toBe('A');
    expect(faults).toEqual([
      'Name is given twice',
      '"Tagline" is not an App Store Connect field this file knows',
      'Subtitle has no fenced text block',
    ]);
  });

  it('reads the background modes section, and finds a mode missing, extra or half-described', () => {
    const notes = [
      'BACKGROUND MODES (UIBackgroundModes)',
      'bluetooth-central',
      'Feature: recording.',
      'Start: press it.',
      'audio',
      'Feature: music.',
      'NEXT HEADING',
      'location',
    ].join('\n');
    expect(backgroundModeEntries(notes).map((entry) => entry.key)).toEqual([
      'bluetooth-central',
      'audio',
    ]);
    expect(backgroundModeFaults(notes, ['bluetooth-central', 'location'])).toEqual([
      'bluetooth-central has no Stop: line',
      'the review notes do not name the background mode location',
      'the review notes name audio, which Info.plist does not ask for',
    ]);
  });

  it('finds a label as JSX text or a whole string literal, and not as part of one', () => {
    expect(
      rendersLabel('<h3>\n  Preview without a trainer\n</h3>', 'Preview without a trainer'),
    ).toBe(true);
    expect(rendersLabel("title: 'Free ride',", 'Free ride')).toBe(true);
    expect(rendersLabel("title: 'Free ride today',", 'Free ride')).toBe(false);
    expect(quotedLabels('"A" > "B", then "A"')).toEqual(['A', 'B']);
  });
});

// --- The listing itself -----------------------------------------------------------

describe('APP_STORE.md, the listing', () => {
  it('has every field, once, within Apple’s limits', () => {
    expect(LISTING.faults).toEqual([]);
    expect(fieldFaults(LISTING.fields)).toEqual([]);
  });

  it('links the source code in the description (ADR 0025 D-7)', () => {
    expect(field('Description')).toContain(SOURCE_CODE_URL);
  });

  it('says how many built-in roads there are, as many as there are route files (#5024)', () => {
    const files = readdirSync(new URL('apps/web/src/game/presets/data/', ROOT)).filter((name) =>
      name.endsWith('.json'),
    );
    const words = 'Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve'.split(' ');
    const said = /^- (\S+) famous US roads built in,/m.exec(field('Description'))?.[1];
    // A count past the list has no word here, and must not read as agreement.
    expect(said).toBe(words[files.length] ?? `a word for ${String(files.length)}`);
  });

  it('gives the privacy policy URL the app itself links to', () => {
    expect(field('Privacy Policy URL')).toBe(PRIVACY_POLICY_URL);
  });

  it('names the copyright holder the COPYRIGHT file names', () => {
    const line = /^Copyright \(C\) (.+)$/m.exec(read('COPYRIGHT'))?.[1];
    expect(field('Copyright')).toBe(line);
  });

  it('keeps Apple’s marks out of the name, the subtitle and the keywords, and prices out of the first two', () => {
    for (const name of ['Name', 'Subtitle', 'Keywords'] as const) {
      expect(namesAppleMark(field(name)), name).toBe(false);
    }
    expect(pricingIn(field('Name'))).toBeUndefined();
    expect(pricingIn(field('Subtitle'))).toBeUndefined();
  });

  it.each(everyField)('%s says none of the words RELEASE.md §4 and §6 refuse', (name) => {
    const text = field(name);
    expect(bannedWordIn(text), 'ADR 0048 D-12').toBeUndefined();
    expect(refusedWords(text), 'a load-metric trademark or a competitor').toBeUndefined();
    expect(othersNameIn(text), 'ADR 0048 D-13').toBeUndefined();
  });

  it.each(everyField)(
    '%s names no other mobile platform, and spells Apple’s marks right',
    (name) => {
      const text = field(name);
      expect(otherPlatformIn(text), 'guideline 2.3.10').toBeUndefined();
      expect(appleMarkFaults(text)).toEqual([]);
    },
  );
});

// --- The review notes ----------------------------------------------------------------

/**
 * Every label the notes quote, and the file that puts it on screen. Exactly
 * the quoted ones: a new quoted label needs a row here, and a row the notes
 * stopped quoting is removed, so the table cannot vouch for a label nobody
 * sends the reviewer to.
 */
const LABEL_SOURCES: Readonly<Record<string, string>> = {
  More: 'apps/web/src/shell/routes.ts',
  Routes: 'apps/web/src/shell/routes.ts',
  'Draw a route on this device': 'apps/web/src/views/RoutesView.tsx',
  'Add a waypoint': 'apps/web/src/views/RouteBuilderView.tsx',
  'Save to your routes': 'apps/web/src/views/RouteBuilderView.tsx',
  Ride: 'apps/web/src/shell/routes.ts',
  'Ride a route': 'apps/web/src/home/ride-choices.tsx',
  'Choose a route': 'apps/web/src/home/ride-choices.tsx',
  'Preview without a trainer': 'apps/web/src/game/StageChooser.tsx',
  Devices: 'apps/web/src/shell/routes.ts',
  'Start recording': 'apps/web/src/views/RideView.tsx',
  Stop: 'apps/web/src/views/RideView.tsx',
  'Save ride': 'apps/web/src/ride/EndRideQuestion.tsx',
  'Discard ride': 'apps/web/src/ride/EndRideQuestion.tsx',
  // The trainer game HUD's button, which the notes send the reviewer to; not
  // EndRideQuestion's, which also says it.
  'End ride': 'apps/web/src/game/hud/HudPanel.tsx',
};

describe('APP_STORE.md, the review notes', () => {
  const info = parsePlist(read('apps/mobile/ios/App/App/Info.plist')) as Record<string, PlistValue>;
  const modes = info.UIBackgroundModes as readonly string[];

  it('names every background mode Info.plist asks for, with its feature, start and stop', () => {
    expect(modes.length).toBeGreaterThan(0);
    expect(backgroundModeFaults(NOTES, modes)).toEqual([]);
  });

  it('quotes only controls that are on the screens it names', () => {
    expect(quotedLabels(NOTES).sort()).toEqual(Object.keys(LABEL_SOURCES).sort());
    for (const [label, file] of Object.entries(LABEL_SOURCES)) {
      expect(rendersLabel(read(file), label), `${label} in ${file}`).toBe(true);
    }
  });

  it('sends the reviewer to a path with no hardware', () => {
    expect(quotedLabels(NOTES)).toContain('Preview without a trainer');
  });

  // #1780: account deletion (5.1.1(v), #906) is in the notes exactly when the
  // iOS app offers an instance, the only place an account is made. Read from
  // the decision the shell itself hides the Instance screen by.
  const instanceOnIos = routeOffered('instance', offeredOn('ios'));

  it('sends the reviewer to account deletion (5.1.1(v)) exactly when iOS offers an instance', () => {
    expect(quotedLabels(NOTES).includes(ERASE_ACCOUNT_TEXT.erase)).toBe(instanceOnIos);
    if (!instanceOnIos) {
      expect(NOTES).toMatch(/creates no account/);
    }
  });

  it.each(everyField)('%s names no feature the iOS app hides', (name) => {
    const text = field(name);
    if (!offeredOn('ios').instance) expect(text).not.toMatch(/\binstance/i);
    if (!offeredOn('ios').sideCamera) expect(text).not.toMatch(/\bcamera/i);
  });

  it('says trainer control runs only in the foreground (D-15)', () => {
    expect(NOTES).toMatch(/^TRAINER CONTROL RUNS ONLY IN THE FOREGROUND$/m);
  });
});

describe('RELEASE.md, where the listing is cited from', () => {
  const RELEASE = read('apps/mobile/RELEASE.md');
  const numbers = [...RELEASE.matchAll(/^## (\d+)\. /gm)].map((m) => Number(m[1]));
  const submission = /^## (\d+)\. iOS: the App Store submission/m.exec(RELEASE);

  it('numbers its sections once each, in order', () => {
    expect(numbers).toEqual(numbers.map((_, i) => i + 1));
  });

  it('keeps §14 for building, signing and uploading in CI, which other files cite', () => {
    expect(RELEASE).toMatch(/^## 14\. iOS: building, signing and uploading in CI/m);
  });

  it('puts the App Store submission after it, and APP_STORE.md and the intro follow that number', () => {
    expect(submission?.[1]).toBe('15');
    expect(read('apps/mobile/APP_STORE.md')).toContain(
      `[\`RELEASE.md\`](RELEASE.md) §${submission?.[1]} is`,
    );
    expect(RELEASE).toMatch(new RegExp(`§12 to §${numbers.at(-1)} are iOS[^]*?#1778[^]*?#1780`));
  });
});
