// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * What the ride HUD's focus arrangement shows — #2383.
 *
 * One compact readout instead of the two tiers: the three numbers a rider
 * steers the effort by, large, and four smaller under them. **Picked out of
 * `fields.ts` §`hudReadings` by key, never worked out again**: each is the
 * same `HudReading` the full HUD draws — the same figure, the same formatting
 * in the rider's units, the same dash for a sensor that dropped and the same
 * *Sensor lost* — so the two arrangements cannot disagree about a number.
 *
 * ⚠️ **The order is fixed**, as #94 asks of the full HUD: a rider finds a
 * number by where it is. Power, cadence and heart rate keep the order they
 * have in the full HUD's primary tier, so a rider who switches finds each
 * where they last saw it.
 *
 * The small row ends with the ride's time — #2382's field, the recorder's
 * *Elapsed* where a recording runs and the ride's own clock, *Ride*,
 * otherwise — so the focus HUD shows how long the rider has been riding from
 * the first second. Everything else the full HUD shows is a choice of that
 * arrangement, not this one.
 *
 * ## A group ride's row — #3495
 *
 * The owner's ruling of 2026-11-29: **a group ride keeps the rider's chosen
 * arrangement.** Its role strip (#3305) is two fields, *In line* and *Group*,
 * and the ride is ridden in the draft, so a group ride's readout has a third
 * row: those two and the draft field, in that order, picked by key as the
 * other rows are. A ride with no group has no third row, and a group ride's
 * row holds the draft only where the ride hands one in. The draft gives way
 * away from a tablet as it does in the full HUD (`theme.css` §"A SOLO RIDE'S
 * DRAFT, ON A TABLET ONLY").
 */

import { ELAPSED_TIME_KEY, SOLO_DRAFT_KEY, type HudReading } from './fields';
import { GROUP_RIDE_LINE_KEY, GROUP_RIDE_SPEED_KEY, isGroupRideReading } from './group-ride-hud';

/** The large row, in the full HUD's primary order. */
export const FOCUS_MAIN_KEYS = ['power', 'cadence', 'heartRate'] as const;

/**
 * The small row: the speed, the average power, the distance (#2383's three)
 * and the ride's time (#2382).
 */
export const FOCUS_MORE_KEYS = ['speed', 'averagePower', 'distance', ELAPSED_TIME_KEY] as const;

/** A group ride's row (#3495): the role strip's two fields and the draft. */
export const FOCUS_GROUP_KEYS = [
  GROUP_RIDE_LINE_KEY,
  GROUP_RIDE_SPEED_KEY,
  SOLO_DRAFT_KEY,
] as const;

/** Whether the focus readout draws a reading of this key on some ride. */
export function inFocusReadout(key: string): boolean {
  return (
    (FOCUS_MORE_KEYS as readonly string[]).includes(key) ||
    (FOCUS_GROUP_KEYS as readonly string[]).includes(key)
  );
}

/** The focus readout's rows: a group ride's third is empty on every other ride. */
export interface FocusReadings {
  readonly main: readonly HudReading[];
  readonly more: readonly HudReading[];
  readonly group: readonly HudReading[];
}

/**
 * The rows, out of the readings the HUD would otherwise draw. A key the
 * ride left out (the demo leaves out its totals and its elapsed time) is left
 * out here too, rather than drawn as a dash for a figure it can never have.
 * The group row only on a group ride: a solo ride's draft stays out of it.
 */
export function focusReadings(readings: readonly HudReading[]): FocusReadings {
  const pick = (keys: readonly string[]): HudReading[] =>
    keys.flatMap((key) => readings.filter((reading) => reading.key === key));
  return {
    main: pick(FOCUS_MAIN_KEYS),
    more: pick(FOCUS_MORE_KEYS),
    group: readings.some(isGroupRideReading) ? pick(FOCUS_GROUP_KEYS) : [],
  };
}
