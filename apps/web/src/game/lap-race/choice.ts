// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What lap race a rider chooses — #1907 (epic #1894, ADR 0060): its laps, its
 * field, its bots' tier and whether it has items. The stage chooser offers it
 * (`StageChooser.tsx` §`LapRaceControl`), `GameView` holds it per ride, and
 * `ride-race.ts` §`startLapRaceRide` starts the race from it at the press.
 *
 * ⚠️ **Its own module, importing nothing of the race**, because the chooser
 * imports it: `stage-chooser-imports.test.ts` holds the chooser to no
 * renderer, no map and no network, and the race's modules reach the physics
 * and the scene's types.
 */

import type { BotTier } from '@onyourleft/domain';

/** What race to run. */
export interface LapRaceChoice {
  /** How many laps of the loop. A whole number, 1 to {@link LAP_RACE_MOST_LAPS}. */
  readonly laps: number;
  /** How many bots, 1 to {@link LAP_RACE_MOST_BOTS}. */
  readonly bots: number;
  /** The bots' tier, before the assisted setting's gentler bots. */
  readonly tier: BotTier;
  /** Whether the race has items, before the assisted setting's items off. */
  readonly itemsOn: boolean;
  /**
   * Whether the rider chose AI bots (#2710, ADR 0071 D-1): their moves picked
   * by the rider's instance's own model. Ridden only with the rider's consent
   * recorded there; absent or `false`, the seeded race.
   */
  readonly aiBots?: boolean | undefined;
}

/** The most bots a field holds: seven, the field #1903's draw-call ceiling was measured with. */
export const LAP_RACE_MOST_BOTS = 7;

/** The most laps the chooser offers: ten. A choice, not a measurement; the model takes any whole number. */
export const LAP_RACE_MOST_LAPS = 10;

/** The chooser's race before the rider changes anything: #733's tablet step, three laps against seven bots, with items. */
export const DEFAULT_LAP_RACE_CHOICE: LapRaceChoice = Object.freeze({
  laps: 3,
  bots: LAP_RACE_MOST_BOTS,
  tier: 'brisk',
  itemsOn: true,
});

/**
 * What the ride says of a race's AI bots (#2710): that they are racing, or —
 * when the instance refused the race's start — that they are not available
 * now (ADR 0071 D-6.3). ⚠️ Draft wording for the owner's approval with the
 * screenshots.
 *
 * Here and not in `ride-race.ts` since #2868, because the chooser now says
 * {@link AI_BOTS_RACE_TEXT.racing} before the race (`StageChooser.tsx`
 * §`AiBotsControl`), and this is the race's one module the chooser may
 * import. The standings carry only {@link AI_BOTS_RACE_TEXT.unavailable}, or
 * on the project's hosted instance {@link AI_BOTS_RACE_TEXT.minutesUsed}
 * (`ride-race.ts` §`lapRaceStandingsNote`).
 */
export const AI_BOTS_RACE_TEXT = {
  racing: 'AI bots: your instance’s model picks their moves.',
  unavailable: 'AI bots are not available right now. The bots race on their own.',
  /** #4004: the rider's monthly minutes on the project's hosted instance are used. */
  minutesUsed: 'AI bots: your AI minutes for this month are used. The bots race on their own.',
} as const;
