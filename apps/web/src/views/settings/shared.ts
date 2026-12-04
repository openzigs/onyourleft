// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What more than one Settings group's panels share — moved out of
 * `views/SettingsView.tsx` unchanged by #3642, when Settings became a list of
 * groups (`./groups.ts`).
 */

/**
 * What a panel is currently telling the rider, or `undefined` for nothing.
 *
 * Named because it crosses a component boundary — see {@link WeightPanel} for
 * why the weight panel's message is held a level above the field that sets it.
 */
export type PanelMessage = {
  readonly tone: 'success' | 'warning' | 'danger';
  readonly text: string;
};

/** What a rider is told when the device kept the choice, and when it would not. */
export const ANNOUNCEMENTS_SAVED = 'Saved on this device.';
export const ANNOUNCEMENTS_NOT_KEPT =
  'This device would not keep that, so it lasts until the page closes. A private window or blocked site data is the usual reason.';
