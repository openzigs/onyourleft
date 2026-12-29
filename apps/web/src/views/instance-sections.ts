// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The Instance screen's sections, once connected — #3650, epic #3640.
 *
 * Connected, the Instance screen (`#/settings/instance`) was one column of up
 * to nine panels. It is now a list of these sections beside the chosen one,
 * on the list–detail layout Settings (#3642) and Files (#3648) use
 * (`shell/ListDetail.tsx`): each section is a selection of the SAME route,
 * `#/settings/instance/selected/<id>`, so #666's "every sentence still
 * renders on the same route" holds without a new ruling. Before connecting
 * the screen is one flow, as it was, and none of this is used.
 *
 * Its own module, importing nothing, so that `shell/routes.ts` can name a
 * section's address (`hrefForInstanceSection`) without its import graph
 * reaching the panels — `transfer/file-jobs.ts`' reason.
 *
 * ⚠️ **The labels and the lines are DRAFT wording awaiting the owner's
 * approval**, and a line may not claim more than its panel says. The
 * Connection row's line is not here: it is the sentence #2756 approved,
 * `views/MoreView.tsx` §`instanceLine`, built from what the instance says.
 */

/** The sections' ids, in the list's order. Each is its address's last segment. */
export const INSTANCE_SECTION_IDS = [
  'connection',
  'name',
  'devices',
  'card',
  'sync',
  'hosted-model',
  'blocked',
  'account',
] as const;

export type InstanceSectionId = (typeof INSTANCE_SECTION_IDS)[number];

/** One section of the connected Instance screen. */
export interface InstanceSection {
  readonly id: InstanceSectionId;
  /**
   * The row's name. The section is headed by its panel's own heading, not by
   * this (owner ruling 2026-12-10), save while its panel draws none.
   */
  readonly label: string;
  /**
   * The row's one line, which describes its link — `undefined` for the
   * Connection row, whose line is the connection itself.
   */
  readonly line: string | undefined;
}

/** #3650's table. ⚠️ Labels and lines are draft wording for the owner. */
export const INSTANCE_SECTIONS: readonly InstanceSection[] = [
  { id: 'connection', label: 'Connection', line: undefined },
  { id: 'name', label: 'Your name', line: 'The name other riders see.' },
  { id: 'devices', label: 'Your devices', line: 'Devices signed in to your account.' },
  { id: 'card', label: 'The server’s card', line: 'Needed for sync and sealed write-ups.' },
  { id: 'sync', label: 'Sync', line: 'Copy rides between your devices.' },
  {
    id: 'hosted-model',
    label: 'A hosted model service',
    line: 'Optional: write-ups by a service on your own key.',
  },
  { id: 'blocked', label: 'Blocked riders', line: 'Riders you have blocked.' },
  {
    id: 'account',
    label: 'Your data and account',
    line: 'What this server holds about you, and deleting it.',
  },
];

/**
 * The same rows in a copy that cannot sync (#5059): the Sync row says so, and
 * its section says why; the card's says what a card is, in the words its own
 * section opens with. Handed in, since this module imports nothing.
 */
export function sectionsWithoutSync(
  cannotSync: string,
  whatACardIs: string,
): readonly InstanceSection[] {
  const lines: Partial<Record<InstanceSectionId, string>> = { sync: cannotSync, card: whatACardIs };
  return INSTANCE_SECTIONS.map((section) => ({
    ...section,
    line: lines[section.id] ?? section.line,
  }));
}

/**
 * The Your devices row's line while there are account changes not yet read
 * (#1208's notices): a security notice, said in the row so that it is read
 * with the row, and not by colour alone.
 */
export const UNREAD_ACCOUNT_CHANGES_LINE = 'Changes to your account to read.';

/** The list pane's heading, and so its region's name. */
export const INSTANCE_SECTIONS_LABEL = 'Instance sections';

/** The one-pane back link, and the "not found" section's way back. */
export const ALL_INSTANCE_SECTIONS_TEXT = 'All sections';

/** What an address naming no listed section is headed. */
export const NO_INSTANCE_SECTION_HEADING = 'Section not found';

/** What an address naming no listed section says. */
export const NO_INSTANCE_SECTION_TEXT = 'There is no section at this address.';
