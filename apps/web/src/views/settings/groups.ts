// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Settings' groups — #3642, epic #3640.
 *
 * Settings was one page of eight cards, 24 sections and 127 controls (6,357 px
 * at 1280×800 on an empty device). It is now a list of these groups beside the
 * chosen one, on the list–detail layout Activities, Routes and Workouts use
 * (`shell/ListDetail.tsx`, #670): each group is a selection of the SAME route,
 * `#/settings/selected/<id>`, so #666's "every sentence still renders on the
 * same route" holds without a new ruling.
 *
 * Every section moved into its group verbatim: no wording inside a section
 * changed, nothing was tucked, no default changed. The order here is the
 * order of the list, and each group's file renders its sections in the order
 * #3642's table names.
 *
 * ⚠️ **Each group's label is its row's name AND its `h2`** (Android's settings
 * guidance: a row's label matches the subscreen's title). The labels and the
 * lines are DRAFT wording awaiting the owner's approval.
 *
 * ⚠️ **AI analysis is a group only where an instance is offered** (#1780: the
 * iOS app offers none, and AI analysis runs only on one, ADR 0046 D-1), and
 * the last group is then named for what is left of it, *Storage*.
 */

import { CALORIE_INPUTS_LEAD } from '../../athlete/CalorieInputsPanel';
import { MASKED_WORDS_CAVEAT, MASKED_WORDS_LEAD } from '../../athlete/MaskedWordsPanel';
import { RIDER_TEXT_KEPT_VISIBLE } from '../../rider-text/disclosure';
import type { Offered } from '../../shell/offered';
import { CLEARING_STILL_REMOVES } from '../../support/PersistenceNotice';
import { WORKOUT_GOALS_HEADING, WORKOUT_GOALS_KEPT_VISIBLE } from '../../workout-goals/wording';

import { DELIVERY_ASSIST_STAYS_HERE } from './GamesAndWorldGroup';
import { ANNOUNCEMENTS_STAY_HERE } from './LookAndSoundGroup';
import {
  RIDER_BODY_IS_ONE_CHOICE,
  RIDER_BODY_SEEN_IN_A_ROOM,
  WEIGHT_WHERE_IT_GOES,
} from './YouGroup';

import type { SettingsGroupId } from './group-ids';

export { SETTINGS_GROUP_IDS, type SettingsGroupId } from './group-ids';

/** One group of Settings. */
export interface SettingsGroup {
  readonly id: SettingsGroupId;
  /** The row's name and the group's `h2`. */
  readonly label: (offered: Offered) => string;
  /** The row's one line, which describes its link. */
  readonly line: (offered: Offered) => string;
  /** Whether this platform has the group at all. */
  readonly offered: (offered: Offered) => boolean;
  /**
   * The group's sentences that are never tucked behind a section's ⓘ — #666.
   * `a11y/kept-visible.a11y.test.tsx` opens the group and fails if any of
   * them is missing or has a closed `<details>` above it. Fragments where the
   * sentence names a host.
   */
  readonly keptVisible: readonly string[];
}

const always = (): boolean => true;

/** #3642's table. ⚠️ Labels and lines are draft wording for the owner. */
export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  {
    id: 'you',
    label: () => 'You',
    line: () => 'Units, your weight, your rider, year of birth, kit and bicycle.',
    offered: always,
    keptVisible: [
      WEIGHT_WHERE_IT_GOES,
      // #2432: where the sex and year of birth are kept, and that they are never sent.
      CALORIE_INPUTS_LEAD,
      // #2839, the owner's ruling of 2026-11-20: the one rider choice is the
      // calorie estimate's sex, so where it is kept is said on the screen.
      RIDER_BODY_IS_ONE_CHOICE,
      RIDER_BODY_SEEN_IN_A_ROOM,
    ],
  },
  {
    id: 'look-and-sound',
    label: () => 'Look and sound',
    line: () => 'Light or dark, menu sounds, music, ride sounds and announcements.',
    offered: always,
    keptVisible: [ANNOUNCEMENTS_STAY_HERE],
  },
  {
    id: 'ride-screen',
    label: () => 'Ride screen',
    line: () => 'What a ride shows: layout, size of the numbers, panels and readings.',
    offered: always,
    keptVisible: [],
  },
  {
    id: 'games-and-world',
    label: () => 'Games and world',
    line: () => 'The realistic world, the draft, and help in Delivery and lap races.',
    offered: always,
    keptVisible: [DELIVERY_ASSIST_STAYS_HERE],
  },
  {
    id: 'maps',
    label: () => 'Maps',
    line: () => 'Whether this device fetches map tiles, and what that sends.',
    offered: always,
    keptVisible: [
      'opening a ride that has GPS asks',
      'sends the map area and your device’s IP address to',
      'It sends no ride data.',
      // #1539: the corridor read, from the same host, and never near a zone.
      'With the realistic world chosen, choosing or saving a route also asks',
      'never for the map near your privacy zones',
      'keeps a record of each map request',
      // #4843: what that record does say about where a drawn route goes.
      'One exception: when you draw a route that follows roads',
      'We don’t use it or share it.',
      'the app asks',
    ],
  },
  {
    id: 'ai-analysis',
    label: () => 'AI analysis',
    line: () => 'Words to mask, your goals and your documents for a write-up.',
    offered: (offered) => offered.instance,
    keptVisible: [
      MASKED_WORDS_LEAD,
      // #1040: what masking cannot promise, and that your own computer is sent
      // the text in full.
      MASKED_WORDS_CAVEAT,
      // #836, ADR 0040 D-11: what the goals and documents are kept as, where
      // they go, and that a model reads them.
      ...RIDER_TEXT_KEPT_VISIBLE,
    ],
  },
  {
    id: 'workout-goals',
    label: () => WORKOUT_GOALS_HEADING,
    line: () => 'Goals a heart-rate hold stays inside.',
    offered: always,
    // #1237: where the typed workout goals are kept, and where a sync sends them.
    keptVisible: [...WORKOUT_GOALS_KEPT_VISIBLE],
  },
  {
    id: 'server-and-storage',
    label: (offered) => (offered.instance ? 'Server and storage' : 'Storage'),
    line: (offered) =>
      offered.instance
        ? 'This device’s connection to a server, and how rides are kept.'
        : 'How this device keeps your rides.',
    offered: always,
    keptVisible: [CLEARING_STILL_REMOVES],
  },
];

/** The groups this platform has, in the list's order. */
export function settingsGroups(offered: Offered): readonly SettingsGroup[] {
  return SETTINGS_GROUPS.filter((group) => group.offered(offered));
}

/**
 * The group an address names, or `undefined` for an id that is no group here —
 * an unknown one, or AI analysis where an instance is not offered.
 */
export function settingsGroup(id: string, offered: Offered): SettingsGroup | undefined {
  return settingsGroups(offered).find((group) => group.id === id);
}
