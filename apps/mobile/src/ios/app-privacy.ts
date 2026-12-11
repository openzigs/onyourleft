// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The App Privacy label's answers, as data** (#1776): what App Store Connect
 * is told about the data the iOS app collects, one row for every row of
 * Play's Data Safety answers (`../android/data-safety.ts`), each naming its
 * Play counterpart.
 *
 * Apple's label is not Play's form with other words. It has three groups —
 * *Data Used to Track You*, *Data Linked to You* and *Data Not Linked to You*
 * — by data type and purpose, and no "shared" column. And it counts less as
 * collected: *"'Collect' refers to transmitting data off the device in a way
 * that allows you and/or your third-party partners to access it for a period
 * longer than what is necessary to service the transmitted request in real
 * time"* (Apple, "App privacy details on the App Store", read 2026-11-29). Play
 * counts every transfer off the device. So a Play row that is collected can
 * honestly be an Apple row that is not, but never the other way round, and
 * {@link labelFaults} holds both:
 *
 * - every Play row has exactly one Apple row, and every Apple row names a
 *   Play row;
 * - each Apple row records the Play answer it was read against, so changing
 *   Play's answer makes the pairing red until the Apple row is re-read;
 * - an Apple row says "not collected" where Play says "collected" only with a
 *   written reason, and never says "collected" where Play does not.
 *
 * `privacy-manifest.ts` holds `PrivacyInfo.xcprivacy` to these rows (#1775),
 * and `docs/privacy-policy.md` §"On an iPhone or iPad" names the types they
 * collect; `app-privacy.test.ts` reads both.
 *
 * ⚠️ **Every row is the owner's answer, confirmed on 2026-11-29** on #3531,
 * as recommended: the research's mapping (iOS research of 2026-10-27, §2.5)
 * was put to the owner row by row, as #958's Data Safety answers were, and
 * {@link OwnerAnswer} records the answer with its date and where it was given.
 * Two rows were questions the research could not settle, and their `why`
 * keeps the question and the ruling: Coarse Location (an IP address Cloudflare
 * keeps for 7 days, which Apple counts by how the developer USES it) and
 * Health (whether a hosted model the rider chose is a *third-party partner*,
 * research §8 item 13). The owner ruled to declare the uncertain rows rather
 * than under-declare. Nothing is entered in App Store Connect yet (#1780).
 * ⚠️ **Except Email Address since #3754**: the recovery address of #3742
 * moved it to collected, and it waits for the owner's filing as `to confirm`.
 *
 * Rulings this rests on, both the owner's on #15, 2026-10-27: **D-6**, no
 * HealthKit in release 1, so no row reads from or writes to HealthKit; and
 * **D-10**, indoor first, so the precise-location row is what sync and rooms
 * already send, and the app reads no device location.
 */

import type { DataSafetyAnswer } from '../android/data-safety';

/**
 * Apple's data types as App Store Connect names them, and the key the privacy
 * manifest uses for each (`NSPrivacyCollectedDataType`). Apple, "App privacy
 * details on the App Store" and "Describing data use in privacy manifests",
 * read 2026-11-29. The keys are not derivable from the names: Apple writes
 * `PhotosorVideos` and `EmailsOrTextMessages`.
 */
export const APPLE_DATA_TYPE_KEY = {
  Name: 'NSPrivacyCollectedDataTypeName',
  'Email Address': 'NSPrivacyCollectedDataTypeEmailAddress',
  'Phone Number': 'NSPrivacyCollectedDataTypePhoneNumber',
  'Physical Address': 'NSPrivacyCollectedDataTypePhysicalAddress',
  'Other User Contact Info': 'NSPrivacyCollectedDataTypeOtherUserContactInfo',
  Health: 'NSPrivacyCollectedDataTypeHealth',
  Fitness: 'NSPrivacyCollectedDataTypeFitness',
  'Payment Info': 'NSPrivacyCollectedDataTypePaymentInfo',
  'Credit Info': 'NSPrivacyCollectedDataTypeCreditInfo',
  'Other Financial Info': 'NSPrivacyCollectedDataTypeOtherFinancialInfo',
  'Precise Location': 'NSPrivacyCollectedDataTypePreciseLocation',
  'Coarse Location': 'NSPrivacyCollectedDataTypeCoarseLocation',
  'Sensitive Info': 'NSPrivacyCollectedDataTypeSensitiveInfo',
  Contacts: 'NSPrivacyCollectedDataTypeContacts',
  'Emails or Text Messages': 'NSPrivacyCollectedDataTypeEmailsOrTextMessages',
  'Photos or Videos': 'NSPrivacyCollectedDataTypePhotosorVideos',
  'Audio Data': 'NSPrivacyCollectedDataTypeAudioData',
  'Gameplay Content': 'NSPrivacyCollectedDataTypeGameplayContent',
  'Customer Support': 'NSPrivacyCollectedDataTypeCustomerSupport',
  'Other User Content': 'NSPrivacyCollectedDataTypeOtherUserContent',
  'Browsing History': 'NSPrivacyCollectedDataTypeBrowsingHistory',
  'Search History': 'NSPrivacyCollectedDataTypeSearchHistory',
  'User ID': 'NSPrivacyCollectedDataTypeUserID',
  'Device ID': 'NSPrivacyCollectedDataTypeDeviceID',
  'Purchase History': 'NSPrivacyCollectedDataTypePurchaseHistory',
  'Product Interaction': 'NSPrivacyCollectedDataTypeProductInteraction',
  'Advertising Data': 'NSPrivacyCollectedDataTypeAdvertisingData',
  'Other Usage Data': 'NSPrivacyCollectedDataTypeOtherUsageData',
  'Crash Data': 'NSPrivacyCollectedDataTypeCrashData',
  'Performance Data': 'NSPrivacyCollectedDataTypePerformanceData',
  'Other Diagnostic Data': 'NSPrivacyCollectedDataTypeOtherDiagnosticData',
  'Environment Scanning': 'NSPrivacyCollectedDataTypeEnvironmentScanning',
  Hands: 'NSPrivacyCollectedDataTypeHands',
  Head: 'NSPrivacyCollectedDataTypeHead',
  'Other Data Types': 'NSPrivacyCollectedDataTypeOtherDataTypes',
} as const;

export type AppleDataType = keyof typeof APPLE_DATA_TYPE_KEY;

/** Apple's purposes, and the manifest key for each (`NSPrivacyCollectedDataTypePurposes`). */
export const APPLE_PURPOSE_KEY = {
  'Third-Party Advertising': 'NSPrivacyCollectedDataTypePurposeThirdPartyAdvertising',
  'Developer’s Advertising or Marketing': 'NSPrivacyCollectedDataTypePurposeDeveloperAdvertising',
  Analytics: 'NSPrivacyCollectedDataTypePurposeAnalytics',
  'Product Personalization': 'NSPrivacyCollectedDataTypePurposeProductPersonalization',
  'App Functionality': 'NSPrivacyCollectedDataTypePurposeAppFunctionality',
  'Other Purposes': 'NSPrivacyCollectedDataTypePurposeOther',
} as const;

export type ApplePurpose = keyof typeof APPLE_PURPOSE_KEY;

/** The Play answer an Apple row was read against: its counterpart, by name, and its answers. */
export type PlayAnswerRead = Pick<
  DataSafetyAnswer,
  'dataType' | 'collected' | 'shared' | 'optional' | 'purposes'
>;

/**
 * The owner's answer for a row. A row is filed in App Store Connect only once
 * it is `confirmed`; until then it carries the question put to the owner and
 * the answer recommended.
 */
export type OwnerAnswer =
  | {
      readonly status: 'to confirm';
      readonly question: string;
      readonly recommendation: string;
    }
  | {
      readonly status: 'confirmed';
      /** The day the owner answered, as `YYYY-MM-DD`. */
      readonly date: string;
      /** Where the answer was given: an issue, a pull request or a comment. */
      readonly where: string;
    };

/** One row of the App Privacy label. */
export interface AppPrivacyRow {
  /** Apple's data type. Two Apple rows may be one type; the label shows it once. */
  readonly appleType: AppleDataType;
  /** The Play row this answers for, as it was when this row was last read. */
  readonly play: PlayAnswerRead;
  /** Collected in Apple's sense: off the device AND kept past serving the request. */
  readonly collected: boolean;
  /** *Linked to You*. Collected rows only. */
  readonly linked?: boolean;
  /** *Used to Track You*: never — the app has no analytics and no advertising. */
  readonly tracking: false;
  /** Apple's purposes. Collected rows only. */
  readonly purposes?: readonly ApplePurpose[];
  /**
   * Why Apple's answer is "not collected" where Play's is "collected". Required
   * then, and only then.
   */
  readonly notCollectedReason?: string;
  readonly owner: OwnerAnswer;
  /** Why the answer is what it is. Read in review; never asserted. */
  readonly why: string;
}

/**
 * The owner's answer on every row: all 13 approved as recommended, the
 * uncertain rows declared collected rather than under-declared, and nothing
 * tracks (owner approval of 2026-11-29 on #3531).
 */
const OWNER_CONFIRMED: OwnerAnswer = {
  status: 'confirmed',
  date: '2026-11-29',
  where: 'https://github.com/openzigs/onyourleft/pull/3531#issuecomment-7266193110',
};

/**
 * The App Privacy label, one row per Play row, in Play's order.
 *
 * ⚠️ **Every collected row is Linked to You.** Apple: data is linked *"unless
 * specific privacy protections are put in place before collection to
 * de-identify or anonymize it"*, and *"'Personal Information' and 'Personal
 * Data', as defined under relevant privacy laws, are considered linked to the
 * user"*. What an instance keeps it keeps with the rider's account, and an IP
 * address is personal data under the GDPR, so nothing collected is Not Linked.
 */
export const APP_PRIVACY_LABEL: readonly AppPrivacyRow[] = [
  {
    appleType: 'Coarse Location',
    play: {
      dataType: 'Location — approximate location',
      collected: true,
      shared: false,
      optional: true,
      purposes: ['App functionality'],
    },
    collected: true,
    linked: true,
    tracking: false,
    purposes: ['App Functionality'],
    owner: OWNER_CONFIRMED,
    why: 'the map’s tile requests, the realistic world’s and an open-world ride’s tiles, a drawn route’s heights and roads, and every request to an instance send the device’s IP address, and Cloudflare, which serves the tile host and carries the project’s instance’s traffic, keeps it with the time and the device or browser type for up to 7 days where this project’s Cloudflare account can see it (#558, #777). The app reads no device location (D-10; Info.plist asks for no location permission). This project does not use the record and does not link it to a ride or an account, but Apple treats an IP address as personal data, hence Linked. The research could not settle this row: Apple says to declare an IP address “based on how you use” it, and one “sent on a server call and not retained” need not be disclosed. The owner ruled (A), collected, Linked to You, App Functionality, as Play answers and PrivacyInfo.xcprivacy declares, over (B), not collected: the record is retained, for 7 days, where this project can read it, which is Apple’s definition of collected whatever use is made of it',
  },
  {
    appleType: 'Precise Location',
    play: {
      dataType: 'Location — precise location',
      collected: true,
      shared: false,
      optional: true,
      purposes: ['App functionality'],
    },
    collected: true,
    linked: true,
    tracking: false,
    purposes: ['App Functionality'],
    owner: OWNER_CONFIRMED,
    why: 'D-10: what sync and rooms already send, and nothing from the device’s own location. A synced ride’s FIT file carries its positions to the instance the rider connected, which keeps it with the rider’s account (#1195); a private room’s route goes to the instance and is kept until the room is over (#784); the privacy zones go, sealed, to the rider’s instance for masking (#1251). The project’s own instance is ours, so this is kept where we can read it, past serving the request',
  },
  {
    appleType: 'Health',
    play: {
      dataType: 'Health and fitness — health info',
      collected: true,
      shared: true,
      optional: true,
      purposes: ['App functionality'],
    },
    collected: true,
    linked: true,
    tracking: false,
    purposes: ['App Functionality'],
    owner: OWNER_CONFIRMED,
    why: 'heart rate from a Bluetooth strap; D-6, so nothing is read from or written to HealthKit. A synced ride carries it to the rider’s instance, which keeps it with their account (#1195); a write-up request sends a ride’s numbers to the instance (#1102), and a re-plan’s block summaries are kept by the instance for 7 days (#1245). Play’s shared answer is the hosted service on the rider’s own key (#1251), which the label has no column for. The research could not settle the second half (§8 item 13): whether that service is a *third-party partner*, which Apple defines as *“external vendors whose code you’ve added to your app”*, when its code is in neither the app nor the instance. The label’s answer does not turn on it. The owner ruled collected, Linked to You, App Functionality, and that the App Review notes under guideline 5.1.3 (#1780) name the service as a third party the rider chooses and consents to on their own instance with their own key, not a partner of this project, and say what it is sent',
  },
  {
    appleType: 'Fitness',
    play: {
      dataType: 'Health and fitness — fitness info',
      collected: true,
      shared: true,
      optional: true,
      purposes: ['App functionality'],
    },
    collected: true,
    linked: true,
    tracking: false,
    purposes: ['App Functionality'],
    owner: OWNER_CONFIRMED,
    why: 'power, cadence, speed, distance and the declared weight: synced rides, a room’s live numbers and a race’s result, which the instance keeps with the rider’s account (#784, #785, #1195), and the numbers a write-up and a re-plan send it (#1102, #1245). Play’s shared answer is the hosted service on the rider’s own key (#1251), as on the Health row',
  },
  {
    appleType: 'Name',
    play: {
      dataType: 'Personal info — Name',
      collected: true,
      shared: false,
      optional: true,
      purposes: ['App functionality', 'Account management'],
    },
    collected: true,
    linked: true,
    tracking: false,
    purposes: ['App Functionality'],
    owner: OWNER_CONFIRMED,
    why: 'the display name a rider types when they connect to an instance, which keeps it, and each earlier name, with the rider’s account (#777, #906). Apple has no Account management purpose; its App Functionality includes *“to authenticate the user”*',
  },
  {
    appleType: 'User ID',
    play: {
      dataType: 'Personal info — User IDs',
      collected: true,
      shared: false,
      optional: true,
      purposes: ['App functionality', 'Account management'],
    },
    collected: true,
    linked: true,
    tracking: false,
    purposes: ['App Functionality'],
    owner: OWNER_CONFIRMED,
    why: 'the account an instance creates for the rider and the device’s sign-in session to it, and a linked Discord id where the instance offers voice chat (#777, #794)',
  },
  {
    // ⚠️ **Re-read by #3754, and the answer CHANGED — collected.** A reviewer
    // who remembers "the app has no email field" is reading the old file. The
    // owner's 2026-11-29 confirmation was of that old answer, so this row is
    // back to `to confirm` until the owner files it in App Store Connect.
    appleType: 'Email Address',
    play: {
      dataType: 'Personal info — Email address',
      collected: true,
      shared: false,
      optional: true,
      purposes: ['Account management'],
    },
    collected: true,
    linked: true,
    tracking: false,
    purposes: ['App Functionality'],
    owner: {
      status: 'to confirm',
      question:
        'The app now sends an email address a rider chooses to give — a recovery address (#3742) or a sign-up address an instance requires (#3509) — sealed to their instance, which keeps it with their account. Declare Email Address on the App Privacy label, and how?',
      recommendation:
        'Collected, Linked to You, for App Functionality, not used to track (#3754): the instance keeps it with the rider’s account past serving the request, which is Apple’s “collected”, and keeps it with the account, which is linked. Filing it in App Store Connect is the confirmation',
    },
    why: 'only if the rider gives one: a recovery address on the Instance screen (#3742), or the address an instance that requires one asks for at sign-up (#3509), sealed to that instance (ADR 0047), which keeps it with the rider’s account and mails a code to it. Apple has no Account management purpose; its App Functionality includes *“to authenticate the user”*, as on the Name row',
  },
  {
    appleType: 'Other User Content',
    play: {
      dataType: 'Files and docs',
      collected: true,
      shared: true,
      optional: true,
      purposes: ['App functionality'],
    },
    collected: true,
    linked: true,
    tracking: false,
    purposes: ['App Functionality'],
    owner: OWNER_CONFIRMED,
    why: 'Apple has no files type: a ride’s file and the documents a rider adds for the analysis (#836) are their content, as a note is. A sync sends them to the rider’s instance, which keeps them with the account (#1195). Shared on Play for the hosted service (#1104), which the label has no column for',
  },
  {
    appleType: 'Product Interaction',
    play: { dataType: 'App activity', collected: false, shared: false },
    collected: false,
    tracking: false,
    owner: OWNER_CONFIRMED,
    why: 'no analytics, crash reporter or telemetry is linked into the app, and none is built into the iOS shell. What the rider writes is the Other User Content row',
  },
  {
    appleType: 'Other User Content',
    play: {
      dataType: 'App activity — Other user-generated content',
      collected: true,
      shared: true,
      optional: true,
      purposes: ['App functionality'],
    },
    collected: true,
    linked: true,
    tracking: false,
    purposes: ['App Functionality'],
    owner: OWNER_CONFIRMED,
    why: 'goals, ride notes, saved workouts, workout goals, write-ups, side-camera reports and re-plan records: a sync sends them to the rider’s instance, which keeps them with the account and a searchable copy (#1195, #1100, #1237, #1315). Shared on Play for the hosted service (#1251), which the label has no column for',
  },
  {
    appleType: 'Photos or Videos',
    play: {
      dataType: 'Photos and videos',
      collected: true,
      shared: true,
      optional: true,
      purposes: ['App functionality'],
    },
    collected: true,
    linked: true,
    tracking: false,
    purposes: ['App Functionality'],
    owner: OWNER_CONFIRMED,
    why: 'pictures leave the device by four paths, each off by default: the rider’s own computer, the paired side camera, the rider’s instance and, from it, a hosted service on the rider’s own key (#387, #530, #553, #1106). Only the last is kept by anyone but the rider. Under Apple’s definition the first three are not collection, so the answer turned on the Health row’s partner question; the owner ruled collected, Linked to You, App Functionality, as Play answers and PrivacyInfo.xcprivacy declares, rather than rest the narrower answer on a reading of “partner” nobody has confirmed',
  },
  {
    appleType: 'Device ID',
    play: {
      dataType: 'Device or other IDs',
      collected: true,
      shared: false,
      optional: true,
      purposes: ['App functionality', 'Account management'],
    },
    collected: true,
    linked: true,
    tracking: false,
    purposes: ['App Functionality'],
    owner: OWNER_CONFIRMED,
    why: 'the public half of the device’s signing key, which an instance keeps as one of the rider’s devices when they connect (#61, #777). Not an advertising identifier: the app reads none',
  },
  {
    appleType: 'Audio Data',
    play: { dataType: 'Audio — Voice or sound recordings', collected: false, shared: false },
    collected: false,
    tracking: false,
    owner: OWNER_CONFIRMED,
    why: 'the app records no audio and sends none; voice chat in a room happens in Discord’s own app (#794), and Info.plist asks for no microphone',
  },
];

const answers = (row: PlayAnswerRead): string =>
  JSON.stringify({
    collected: row.collected,
    shared: row.shared,
    optional: row.optional,
    purposes: row.purposes === undefined ? undefined : [...row.purposes].sort(),
  });

/**
 * Every way the label and Play's answers disagree — empty when they agree.
 * Reasons rather than a boolean, as `sectionAnswerFaults` gives.
 */
export function labelFaults(
  play: readonly DataSafetyAnswer[],
  label: readonly AppPrivacyRow[],
): string[] {
  const faults: string[] = [];
  for (const row of play) {
    const count = label.filter((apple) => apple.play.dataType === row.dataType).length;
    if (count !== 1) {
      faults.push(`the Play row "${row.dataType}" has ${String(count)} App Privacy rows, not 1`);
    }
  }
  for (const apple of label) {
    const name = `the App Privacy row ${apple.appleType} for "${apple.play.dataType}"`;
    const counterpart = play.find((row) => row.dataType === apple.play.dataType);
    if (counterpart === undefined) {
      faults.push(`${name} names no Play row`);
      continue;
    }
    if (answers(counterpart) !== answers(apple.play)) {
      faults.push(
        `${name} was read against ${answers(apple.play)}, and Play now answers ${answers(counterpart)}: re-read it`,
      );
    }
    const reason = apple.notCollectedReason?.trim() ?? '';
    if (counterpart.collected && !apple.collected && reason === '') {
      faults.push(`${name} says not collected where Play says collected, with no written reason`);
    }
    if (apple.notCollectedReason !== undefined && (apple.collected || !counterpart.collected)) {
      faults.push(
        `${name} gives a reason for not collecting that does not apply: ${apple.collected ? 'it is collected' : 'Play does not collect it either'}`,
      );
    }
    if (apple.collected && !counterpart.collected) {
      faults.push(
        `${name} says collected where Play says not collected: Play’s “collected” is the wider, so one is wrong`,
      );
    }
    if (apple.collected) {
      if (apple.linked === undefined) faults.push(`${name} does not say whether it is linked`);
      if ((apple.purposes ?? []).length === 0) faults.push(`${name} gives no purpose`);
    } else if (apple.linked !== undefined || apple.purposes !== undefined) {
      faults.push(`${name} is not collected and answers linked or purposes anyway`);
    }
  }
  return faults;
}

/** Every owner answer that is not well formed — empty when each is. */
export function ownerAnswerFaults(label: readonly AppPrivacyRow[]): string[] {
  const faults: string[] = [];
  for (const { appleType, play, owner } of label) {
    const name = `the App Privacy row ${appleType} for "${play.dataType}"`;
    if (owner.status === 'confirmed') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(owner.date) || Number.isNaN(Date.parse(owner.date))) {
        faults.push(`${name} is confirmed on ${JSON.stringify(owner.date)}, which is no date`);
      }
      if (owner.where.trim() === '') faults.push(`${name} is confirmed with no record of where`);
    } else if (owner.question.trim() === '' || owner.recommendation.trim() === '') {
      faults.push(`${name} is to confirm with no question or no recommendation`);
    }
  }
  return faults;
}

/** What App Store Connect's label shows: each collected type once, by group. */
export interface AppStoreLabel {
  readonly linkedToYou: readonly AppleDataType[];
  readonly notLinkedToYou: readonly AppleDataType[];
}

/**
 * The label as App Store Connect shows it. A type is Linked to You if any row
 * of it is linked, since the label shows the type once.
 */
export function appStoreLabel(label: readonly AppPrivacyRow[]): AppStoreLabel {
  const linked = new Set<AppleDataType>();
  const collected = new Set<AppleDataType>();
  for (const row of label) {
    if (!row.collected) continue;
    collected.add(row.appleType);
    if (row.linked === true) linked.add(row.appleType);
  }
  return {
    linkedToYou: [...linked],
    notLinkedToYou: [...collected].filter((type) => !linked.has(type)),
  };
}
