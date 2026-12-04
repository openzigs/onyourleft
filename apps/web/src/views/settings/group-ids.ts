// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Settings' group ids — #3642. Their own module, importing nothing, so that
 * `shell/routes.ts` can name a group's address (`hrefForSettingsGroup`)
 * without its import graph reaching the groups' panels: the trainer game's
 * chooser links to a group and must reach no map and no renderer
 * (`game/stage-chooser-imports.test.ts`). `./groups.ts` is the table.
 */

/** The groups' ids, in the list's order. Each is its address's last segment. */
export const SETTINGS_GROUP_IDS = [
  'you',
  'look-and-sound',
  'ride-screen',
  'games-and-world',
  'maps',
  'ai-analysis',
  'workout-goals',
  'server-and-storage',
] as const;

export type SettingsGroupId = (typeof SETTINGS_GROUP_IDS)[number];
