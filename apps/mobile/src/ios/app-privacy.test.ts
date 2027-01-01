// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The App Privacy label's answers (`app-privacy.ts`, #1776), held to:
 *
 * - Play's Data Safety answers (`../android/data-safety.ts`): one Apple row
 *   for every Play row, each read against its Play row's current answer;
 * - the owner's answer for each row, recorded with its date;
 * - what `docs/privacy-policy.md` tells an iPhone or iPad rider the label
 *   says, and what the committed `Info.plist` asks for.
 *
 * `privacy-manifest.test.ts` holds `PrivacyInfo.xcprivacy` to the same rows.
 */

import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { DATA_SAFETY_DECLARATION, type DataSafetyAnswer } from '../android/data-safety';

import {
  APPLE_DATA_TYPE_KEY,
  APPLE_PURPOSE_KEY,
  APP_PRIVACY_LABEL,
  appStoreLabel,
  labelFaults,
  ownerAnswerFaults,
  type AppPrivacyRow,
  type AppleDataType,
} from './app-privacy';
import { parsePlist, type PlistValue } from './privacy-manifest';

const playRow = (dataType: string): DataSafetyAnswer => {
  const found = DATA_SAFETY_DECLARATION.find((row) => row.dataType === dataType);
  if (found === undefined) throw new Error(`no Play row ${dataType}`);
  return found;
};

const appleRowFor = (dataType: string): AppPrivacyRow => {
  const found = APP_PRIVACY_LABEL.find((row) => row.play.dataType === dataType);
  if (found === undefined) throw new Error(`no App Privacy row for ${dataType}`);
  return found;
};

const replacing = (dataType: string, change: Partial<AppPrivacyRow>): AppPrivacyRow[] =>
  APP_PRIVACY_LABEL.map((row) => (row.play.dataType === dataType ? { ...row, ...change } : row));

/** The Email Address row, filed in App Store Connect after the other rows (#3754). */
const EMAIL_FILED = {
  status: 'confirmed',
  date: '2026-12-31',
  where: 'https://github.com/openzigs/onyourleft/issues/3754#issuecomment-8267153813',
};

describe('the App Privacy label and Play’s Data Safety rows', () => {
  it('pair one to one, each Apple row read against its Play row as Play answers it now', () => {
    expect(labelFaults(DATA_SAFETY_DECLARATION, APP_PRIVACY_LABEL)).toEqual([]);
    expect(APP_PRIVACY_LABEL.map((row) => row.play.dataType)).toEqual(
      DATA_SAFETY_DECLARATION.map((row) => row.dataType),
    );
  });

  it('go red when a Play row has no Apple row', () => {
    const fewer = APP_PRIVACY_LABEL.filter((row) => row.play.dataType !== 'Photos and videos');
    expect(labelFaults(DATA_SAFETY_DECLARATION, fewer)).toEqual([
      'the Play row "Photos and videos" has 0 App Privacy rows, not 1',
    ]);
    const doubled = [...APP_PRIVACY_LABEL, appleRowFor('Photos and videos')];
    expect(labelFaults(DATA_SAFETY_DECLARATION, doubled)).toEqual([
      'the Play row "Photos and videos" has 2 App Privacy rows, not 1',
    ]);
  });

  it('go red when an Apple row has no Play row', () => {
    const fewer = DATA_SAFETY_DECLARATION.filter((row) => row.dataType !== 'Device or other IDs');
    expect(labelFaults(fewer, APP_PRIVACY_LABEL)).toEqual([
      'the App Privacy row Device ID for "Device or other IDs" names no Play row',
    ]);
  });

  it('go red when Play re-answers a row, until the Apple row is re-read', () => {
    for (const change of [
      { shared: true },
      { collected: false },
      { optional: false },
      { purposes: ['App functionality'] },
    ] satisfies Partial<DataSafetyAnswer>[]) {
      const play = DATA_SAFETY_DECLARATION.map((row) =>
        row.dataType === 'Personal info — Name' ? { ...row, ...change } : row,
      );
      const faults = labelFaults(play, APP_PRIVACY_LABEL);
      expect(faults, JSON.stringify(change)).toContainEqual(
        expect.stringMatching(
          /^the App Privacy row Name for "Personal info — Name" was read against .*: re-read it$/,
        ),
      );
    }
    // Re-reading the Apple row is what clears it.
    const play = DATA_SAFETY_DECLARATION.map((row) =>
      row.dataType === 'Personal info — Name' ? { ...row, shared: true } : row,
    );
    const reread = replacing('Personal info — Name', {
      play: { ...appleRowFor('Personal info — Name').play, shared: true },
    });
    expect(labelFaults(play, reread)).toEqual([]);
  });

  it('refuse "not collected" where Play says collected, unless the row says why', () => {
    const unexplained = replacing('Photos and videos', {
      collected: false,
      linked: undefined,
      purposes: undefined,
    });
    expect(labelFaults(DATA_SAFETY_DECLARATION, unexplained)).toEqual([
      'the App Privacy row Photos or Videos for "Photos and videos" says not collected where Play says collected, with no written reason',
    ]);
    const blank = replacing('Photos and videos', {
      collected: false,
      linked: undefined,
      purposes: undefined,
      notCollectedReason: '  ',
    });
    expect(labelFaults(DATA_SAFETY_DECLARATION, blank)).toHaveLength(1);
    const explained = replacing('Photos and videos', {
      collected: false,
      linked: undefined,
      purposes: undefined,
      notCollectedReason: 'no path keeps a picture where this project or a partner can read it',
    });
    expect(labelFaults(DATA_SAFETY_DECLARATION, explained)).toEqual([]);
  });

  it('refuse a reason that does not apply, and "collected" where Play says not', () => {
    expect(
      labelFaults(
        DATA_SAFETY_DECLARATION,
        replacing('Photos and videos', { notCollectedReason: 'stale' }),
      ),
    ).toEqual([
      'the App Privacy row Photos or Videos for "Photos and videos" gives a reason for not collecting that does not apply: it is collected',
    ]);
    expect(
      labelFaults(
        DATA_SAFETY_DECLARATION,
        replacing('App activity', { notCollectedReason: 'stale' }),
      ),
    ).toEqual([
      'the App Privacy row Product Interaction for "App activity" gives a reason for not collecting that does not apply: Play does not collect it either',
    ]);
    expect(
      labelFaults(
        DATA_SAFETY_DECLARATION,
        replacing('App activity', {
          collected: true,
          linked: true,
          purposes: ['App Functionality'],
        }),
      ),
    ).toEqual([
      'the App Privacy row Product Interaction for "App activity" says collected where Play says not collected: Play’s “collected” is the wider, so one is wrong',
    ]);
  });

  it('answer the recovery email as Email Address, Linked to You, App Functionality, no tracking — #3754', () => {
    const email = appleRowFor('Personal info — Email address');
    expect(email).toMatchObject({
      appleType: 'Email Address',
      collected: true,
      linked: true,
      tracking: false,
      purposes: ['App Functionality'],
    });
    expect(email.play).toEqual({
      dataType: 'Personal info — Email address',
      collected: true,
      shared: false,
      optional: true,
      purposes: ['Account management'],
    });
    expect(email.why).toContain('#3742');
    expect(email.why).not.toContain('no email field');
    // Filed in App Store Connect as this row gives it, and read there that day.
    expect(email.owner).toEqual(EMAIL_FILED);
    expect(appStoreLabel(APP_PRIVACY_LABEL).linkedToYou).toContain('Email Address');
  });

  it('refuse a collected row with no linkage or purpose, and a not-collected one that answers them', () => {
    expect(
      labelFaults(DATA_SAFETY_DECLARATION, replacing('Device or other IDs', { linked: undefined })),
    ).toEqual([
      'the App Privacy row Device ID for "Device or other IDs" does not say whether it is linked',
    ]);
    expect(
      labelFaults(DATA_SAFETY_DECLARATION, replacing('Device or other IDs', { purposes: [] })),
    ).toEqual(['the App Privacy row Device ID for "Device or other IDs" gives no purpose']);
    expect(
      labelFaults(DATA_SAFETY_DECLARATION, replacing('App activity', { linked: false })),
    ).toEqual([
      'the App Privacy row Product Interaction for "App activity" is not collected and answers linked or purposes anyway',
    ]);
  });

  it('never say "not collected" where Play says collected, as filed', () => {
    // No row needs a reason today; the rule is above. If one ever does, it is
    // listed here so a reviewer reads its reason.
    const differing = APP_PRIVACY_LABEL.filter(
      (row) => playRow(row.play.dataType).collected && !row.collected,
    );
    expect(differing.map((row) => row.play.dataType)).toEqual([]);
  });
});

describe('the owner’s answers', () => {
  it('are recorded on every row, well formed', () => {
    expect(ownerAnswerFaults(APP_PRIVACY_LABEL)).toEqual([]);
  });

  it('refuse a confirmation with no date or no record, and a question with no recommendation', () => {
    const [first] = APP_PRIVACY_LABEL;
    if (first === undefined) throw new Error('no rows');
    const name = `the App Privacy row ${first.appleType} for "${first.play.dataType}"`;
    expect(
      ownerAnswerFaults([
        { ...first, owner: { status: 'confirmed', date: '2026-11-29', where: '#1776' } },
      ]),
    ).toEqual([]);
    expect(
      ownerAnswerFaults([
        { ...first, owner: { status: 'confirmed', date: 'last week', where: '#1776' } },
      ]),
    ).toEqual([`${name} is confirmed on "last week", which is no date`]);
    expect(
      ownerAnswerFaults([
        { ...first, owner: { status: 'confirmed', date: '2026-13-45', where: '#1776' } },
      ]),
    ).toHaveLength(1);
    expect(
      ownerAnswerFaults([
        { ...first, owner: { status: 'confirmed', date: '2026-11-29', where: '' } },
      ]),
    ).toEqual([`${name} is confirmed with no record of where`]);
    expect(
      ownerAnswerFaults([
        { ...first, owner: { status: 'to confirm', question: 'Is it?', recommendation: '' } },
      ]),
    ).toEqual([`${name} is to confirm with no question or no recommendation`]);
  });

  it('are confirmed on every row, on 2026-11-29 on #3531 but for the email address, and the two the research could not settle say how', () => {
    // A row the owner has not answered is listed here, so a PR that adds or
    // re-opens one changes this list where a reviewer sees it.
    const pending = APP_PRIVACY_LABEL.filter((row) => row.owner.status !== 'confirmed');
    expect(pending.map((row) => row.play.dataType)).toEqual([]);
    for (const { appleType, owner } of APP_PRIVACY_LABEL) {
      // #3754 changed the Email Address row's answer after that day, so it was filed on its own.
      expect(owner, appleType).toEqual(
        appleType === 'Email Address'
          ? EMAIL_FILED
          : {
              status: 'confirmed',
              date: '2026-11-29',
              where: 'https://github.com/openzigs/onyourleft/pull/3531#issuecomment-7266193110',
            },
      );
    }
    for (const dataType of [
      'Location — approximate location',
      'Health and fitness — health info',
    ]) {
      const { why } = appleRowFor(dataType);
      expect(why).toContain('The research could not settle');
      expect(why).toContain('The owner ruled');
    }
  });
});

describe('the label as App Store Connect shows it', () => {
  it('has every collected type Linked to You, none Not Linked, none used to track', () => {
    expect(appStoreLabel(APP_PRIVACY_LABEL)).toEqual({
      linkedToYou: [
        'Coarse Location',
        'Precise Location',
        'Health',
        'Fitness',
        'Name',
        'User ID',
        // #3754: the recovery address of #3742.
        'Email Address',
        'Other User Content',
        'Photos or Videos',
        'Device ID',
      ],
      notLinkedToYou: [],
    });
    expect(APP_PRIVACY_LABEL.every((row) => !row.tracking)).toBe(true);
  });

  it('shows a type Linked if any row of it is, and Not Linked otherwise', () => {
    const one = replacing('Files and docs', { linked: false });
    expect(appStoreLabel(one).linkedToYou).toContain('Other User Content');
    const both = replacing('Files and docs', { linked: false }).map((row) =>
      row.play.dataType === 'App activity — Other user-generated content'
        ? { ...row, linked: false }
        : row,
    );
    expect(appStoreLabel(both).notLinkedToYou).toEqual(['Other User Content']);
    expect(appStoreLabel(both).linkedToYou).not.toContain('Other User Content');
  });

  it('knows every Apple type and purpose by one manifest key each', () => {
    const types = Object.values(APPLE_DATA_TYPE_KEY);
    expect(new Set(types).size).toBe(types.length);
    expect(types).toHaveLength(35);
    const purposes = Object.values(APPLE_PURPOSE_KEY);
    expect(new Set(purposes).size).toBe(purposes.length);
    expect(purposes).toHaveLength(6);
  });
});

// --- What the rider is told, and what the app asks for --------------------------

const ROOT = new URL('../../../../', import.meta.url);

const POLICY = readFileSync(new URL('docs/privacy-policy.md', ROOT), 'utf8').replace(/\s+/g, ' ');

const policySection = (heading: string): string => {
  const start = POLICY.indexOf(`## ${heading} `);
  expect(start, heading).toBeGreaterThanOrEqual(0);
  const end = POLICY.indexOf(' ## ', start + 3);
  return POLICY.slice(start, end === -1 ? undefined : end);
};

const names = (text: string, type: AppleDataType): boolean =>
  new RegExp(`\\b${type}\\b`).test(text);

describe('the privacy policy, on an iPhone or iPad', () => {
  const section = policySection('On an iPhone or iPad');

  it('names every type the label shows as Linked to You, and no other Apple type', () => {
    const { linkedToYou, notLinkedToYou } = appStoreLabel(APP_PRIVACY_LABEL);
    expect(section).toContain('**Data Linked to You**');
    // Compare the types the list sentence names, not every mention in the section: a sentence that
    // explains one type would otherwise keep it "named" after it is dropped from the list.
    const listed = /\*\*Data Linked to You\*\* and for \*\*App Functionality\*\*: ([^.]*)\./.exec(
      section,
    );
    expect(listed, 'the Data Linked to You list sentence').not.toBeNull();
    const listedTypes = (listed?.[1] ?? '').split(/,\s*(?:and\s+)?|\s+and\s+/).filter(Boolean);
    expect(new Set(listedTypes)).toEqual(new Set(linkedToYou));
    for (const type of Object.keys(APPLE_DATA_TYPE_KEY) as AppleDataType[]) {
      expect(names(section, type), type).toBe(linkedToYou.includes(type));
    }
    // Nothing is Not Linked, so the policy does not say anything is.
    expect(notLinkedToYou).toEqual([]);
    expect(section).not.toContain('Not Linked');
  });

  it('says nothing is used to track the rider, and that the label cannot show sharing', () => {
    expect(section).toContain('**No data is used to track you.**');
    expect(section).toContain("Apple's label has no place for data shared with someone else");
  });

  it('does not take sealing or the remembered sensors away from iOS', () => {
    // The owner ruled (2026-11-26, ADR 0047 amendment) that sealing is offered in both native apps.
    expect(POLICY).toContain('The app seals only in the Android and iOS apps, or in a copy');
    expect(POLICY).not.toContain('seals only in the Android app,');
    expect(POLICY).toContain(
      '| In the Android and iOS apps, the sensors, trainer and steering controller you paired',
    );
    // The iOS section lists the sentences that are Android only, and does not call every one so.
    expect(section).not.toContain(
      'Where a sentence above says *in the Android app*, it is about the Android app only',
    );
    expect(section).toContain('Only these are about Android alone');
  });

  it('is the policy the header says covers the iOS app', () => {
    expect(POLICY).toContain('the iOS app for iPhone and iPad');
  });
});

describe('RELEASE.md §13, which records what App Store Connect lists', () => {
  it('names every type the label shows, and how many there are', () => {
    const release = readFileSync(new URL('apps/mobile/RELEASE.md', ROOT), 'utf8').replace(
      /\s+/g,
      ' ',
    );
    const listed = /App Store Connect, read on 2026-12-31, lists (\d+) types: ([^.]*)\./.exec(
      release,
    );
    expect(listed, 'the sentence that lists them').not.toBeNull();
    const types = (listed?.[2] ?? '').split(/, | and /);
    const { linkedToYou } = appStoreLabel(APP_PRIVACY_LABEL);
    expect(types).toHaveLength(linkedToYou.length);
    expect(new Set(types)).toEqual(new Set(linkedToYou));
    expect(Number(listed?.[1])).toBe(linkedToYou.length);
  });
});

describe('Info.plist, against the rows and the policy', () => {
  const info = parsePlist(
    readFileSync(new URL('apps/mobile/ios/App/App/Info.plist', ROOT), 'utf8'),
  ) as Record<string, PlistValue>;

  it('asks only for Bluetooth, the camera and the local network: no location, no microphone', () => {
    // The Coarse and Precise Location rows say the app reads no device location
    // (D-10), the Audio Data row that it records nothing, and the policy that
    // it asks for Bluetooth, the camera and the local network alone. A new
    // usage description means re-reading all three.
    //
    // The local network (#1774) was re-read against all three: it is the
    // permission the picture to the rider's own computer needs, which the
    // Photos or Videos row already declares, and it reads no location and
    // records nothing. The policy's iPhone and iPad section names it.
    expect(Object.keys(info).filter((key) => key.endsWith('UsageDescription'))).toEqual([
      'NSBluetoothAlwaysUsageDescription',
      'NSCameraUsageDescription',
      'NSLocalNetworkUsageDescription',
    ]);
    expect(policySection('On an iPhone or iPad')).toContain(
      'and, the first time it sends a picture to your own computer, the local network',
    );
  });
});
