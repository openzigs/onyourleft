// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **The riders near you, on a free ride** — #2386: the riders just ahead of
 * the rider and just behind, each with the time gap, the distance and their
 * W/kg, and the rider's own line between them. A race has its standings
 * (`RaceStandings.tsx`, #1347) and a group ride its role strip, so this is
 * drawn only on a ride with neither (`GameView.tsx` decides; `HudPanel.tsx`
 * prefers a race's standings where both are handed in).
 *
 * ## Who is listed, and what is said of them
 *
 * Only what this device already has, and nothing it would have to ask for
 * (CLAUDE.md §1, ADR 0036 D-3):
 *
 * - **The pacer** ({@link pacerEntrant}), the bot this device rides: its own
 *   odometer and the power its last step rode, as W/kg at the bot's own mass
 *   (`BOT_MASS_KILOGRAMS`, never the rider's). With no instance this is the
 *   whole list, or there is none.
 *
 * ⚠️ **Not a room's riders, yet.** A room that is not a race is a group ride,
 * and [ADR 0051](../../../../../docs/adr/0051-live-race-standings.md) D-3 gives
 * a group ride **no list** (ADR 0028 D-7.2: ordering a ride together makes one
 * rider its leader); its room sends no names and no power. Listing a room's
 * riders here is that decision's to change, and it waits on the owner (#2386's
 * pull request). Until then a ride in a room keeps #783's count and one chosen
 * gap, and nothing the instance sends reaches this panel
 * (`room-wiring.test.tsx` §"#2386").
 *
 * Nothing here is stored: the view is built from the frame it is drawn on.
 *
 * ## The gap
 *
 * The time gap is `pacerGap`'s, at the rider's own speed — the same arithmetic
 * as the HUD's pacer gap, so the two never disagree — written as a race's
 * standings write it (`room-ride.ts` §`gapText`): "−8 s" for a rider ahead,
 * "+12 s" for one behind, and a dash at a standstill, where no time gap
 * exists. The distance is unsigned: the line's place above or below the
 * rider's own says which way it is.
 *
 * ⚠️ Draft wording awaiting the owner's approval, like every new sentence on
 * the ride screen.
 */

import { BOT_MASS_KILOGRAMS, pacerGap, type GapInput, type Metres } from '@onyourleft/domain';
import type { UnitSystem } from '@onyourleft/store';

import { formatDistance, formatSmallDistance, measurementText } from '../../units/format';
import { gapText } from '../room-ride';
import { NO_READING } from './fields';

/** What the panel says. ⚠️ Draft wording for the owner. */
export const NEARBY_TEXT = {
  /** The panel's accessible name. */
  name: 'Riders near you',
  you: 'You',
  pacer: 'Pacer',
  /** The control that brings the panel back in place of a loop's lap splits. */
  show: 'Show riders',
  /** #2600: the word on the panel's tab when it is tucked away. */
  tab: 'Riders',
  /** The sentence above the lines, which a screen reader meets first. */
  summary: (ahead: number, behind: number): string =>
    `${String(ahead)} ahead of you, ${String(behind)} behind.`,
} as const;

/**
 * The most riders listed on each side of the rider's own line: the two just
 * ahead and the two just behind. Chosen: the panel answers "who is around me",
 * and a race's standings are the list of everyone.
 */
export const NEARBY_EACH_SIDE = 2;

/** Under this, a distance is written in metres or feet; from it, in km or miles. */
const SMALL_DISTANCE_METRES = 1000;

/** Another rider, as this device already knows them. */
export interface NearbyEntrant {
  /** A stable key for the list, never shown. */
  readonly key: string;
  readonly who: string;
  /** Their odometer, on the same road and in the same frame as the rider's. */
  readonly distanceMetres: number;
  /** Their live W/kg where this device has it; absent is a dash. */
  readonly wattsPerKilogram?: number | undefined;
}

/** The rider, as the frame being drawn has them. */
export interface NearbySelf {
  readonly distanceMetres: number;
  readonly speedMetresPerSecond: number;
  /** Absent with no weight set or no live power: a dash, never a default. */
  readonly wattsPerKilogram?: number | undefined;
}

/** One line of the panel, in words. */
export interface NearbyLine {
  readonly key: string;
  readonly who: string;
  /** "−8 s" ahead, "+12 s" behind, a dash at a standstill, `''` on the rider's own. */
  readonly gap: string;
  /** How far away, unsigned; `''` on the rider's own. */
  readonly distance: string;
  /** "3.1 W/kg" or a dash. */
  readonly figure: string;
  readonly you: boolean;
}

/** The panel: furthest ahead first, the rider's own line between. */
export interface NearbyRidersView {
  readonly lines: readonly NearbyLine[];
  /** How many of {@link lines} are ahead of the rider, and how many behind. */
  readonly ahead: number;
  readonly behind: number;
}

/** A W/kg as the panel writes it, or a dash. */
function figure(value: number | undefined): string {
  return value === undefined || !Number.isFinite(value) ? NO_READING : `${value.toFixed(1)} W/kg`;
}

/** A distance between two riders, unsigned: metres or feet near, km or miles further. */
export function nearbyDistanceText(metres: number, units: UnitSystem): string {
  const apart = Math.abs(metres);
  return measurementText(
    apart < SMALL_DISTANCE_METRES
      ? formatSmallDistance(apart, units)
      : formatDistance(apart as Metres, units),
  );
}

/**
 * The panel, or `undefined` — no panel — with nobody else on the road. The
 * riders level with the rider count as behind, so a rider who has just been
 * caught moves below their line.
 */
export function nearbyRiders(
  self: NearbySelf,
  others: readonly NearbyEntrant[],
  units: UnitSystem,
): NearbyRidersView | undefined {
  if (others.length === 0) return undefined;
  const gapOf = (entrant: NearbyEntrant) =>
    pacerGap({
      botDistance: entrant.distanceMetres as GapInput['botDistance'],
      riderDistance: self.distanceMetres as GapInput['riderDistance'],
      referenceSpeed: self.speedMetresPerSecond as GapInput['referenceSpeed'],
    });
  const measured = others
    .filter((entrant) => Number.isFinite(entrant.distanceMetres))
    .map((entrant) => ({ entrant, gap: gapOf(entrant) }));
  const ahead = measured
    .filter((one) => one.gap.metres > 0)
    .sort((a, b) => a.gap.metres - b.gap.metres)
    .slice(0, NEARBY_EACH_SIDE)
    .reverse();
  const behind = measured
    .filter((one) => one.gap.metres <= 0)
    .sort((a, b) => b.gap.metres - a.gap.metres)
    .slice(0, NEARBY_EACH_SIDE);
  if (ahead.length + behind.length === 0) return undefined;
  const line = (one: (typeof measured)[number]): NearbyLine => ({
    key: one.entrant.key,
    who: one.entrant.who,
    // Standings' sign: a rider ahead is "−", one behind "+".
    gap: one.gap.seconds === undefined ? NO_READING : gapText(-one.gap.seconds),
    distance: nearbyDistanceText(one.gap.metres, units),
    figure: figure(one.entrant.wattsPerKilogram),
    you: false,
  });
  const own: NearbyLine = {
    key: 'you',
    who: NEARBY_TEXT.you,
    gap: '',
    distance: '',
    figure: figure(self.wattsPerKilogram),
    you: true,
  };
  return {
    lines: [...ahead.map(line), own, ...behind.map(line)],
    ahead: ahead.length,
    behind: behind.length,
  };
}

/**
 * The pacer as the panel lists it, from the bot's own tick: its odometer, and
 * the power it rode at the bot's own mass. `undefined` with no pacer chosen.
 */
export function pacerEntrant(
  bot: { readonly state: { readonly distance: number }; readonly power: number } | undefined,
): NearbyEntrant | undefined {
  if (bot === undefined) return undefined;
  return {
    key: 'pacer',
    who: NEARBY_TEXT.pacer,
    distanceMetres: bot.state.distance,
    wattsPerKilogram: bot.power / BOT_MASS_KILOGRAMS,
  };
}
