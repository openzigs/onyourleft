// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What one rider may keep and make on an instance, as its operator sets
 * it** — #4318, ADR 0105 D-3.3 and D-3.4.
 *
 * Every one is UNSET on a self-hosted instance, and unset means no limit:
 * D-3.3, *"On a self-hosted instance every limit is unset, which means none"*.
 * The hosted instance's configuration (`deploy/vps/compose.yaml`) sets the
 * storage limit, the owner's 2 GB (D-3.3, answer 10). The ride and room counts
 * are built and left unset there too: their figures are still ADR 0105 Q5.
 *
 * | Variable | What it is |
 * |---|---|
 * | `OYL_INSTANCE_STORAGE_PER_RIDER_MB` | What one rider's synced rides and items may hold, in megabytes (a million bytes): each ride's file and signed record, and each live item's body. `2000` on the hosted instance |
 * | `OYL_INSTANCE_RIDES_PER_MONTH` | Rides one rider may sync in a UTC calendar month, counted from the rides they hold that arrived in it |
 * | `OYL_INSTANCE_ROOMS_PER_DAY` | Rooms one rider may make in any 24 hours, private and public together |
 *
 * ⚠️ **A limit refuses a new upload and nothing else** (D-3.4): it never
 * deletes a ride, never touches the device copy, and never blocks reading,
 * export or deletion. Each refusal has its own code (`errors.ts`):
 * `storage_limit_reached`, `ride_limit_reached`, `room_limit_reached`. `0` is
 * a refusal to start rather than "nothing at all": a limit nobody can sync
 * under is a slip in `.env`, and empty already says "no limit".
 */

/** What `serve.ts` hands {@link readRiderLimits}, by variable. */
export interface RawRiderLimits {
  readonly storagePerRiderMb?: string | undefined;
  readonly ridesPerMonth?: string | undefined;
  readonly roomsPerDay?: string | undefined;
}

/** The limits an instance holds each rider to. An absent one is no limit. */
export interface RiderLimits {
  /** Bytes. */
  readonly storageBytes?: number;
  readonly ridesPerMonth?: number;
  readonly roomsPerDay?: number;
}

/** The most a storage limit may be, in megabytes: a petabyte, a guard against a typo. */
export const MAXIMUM_STORAGE_MB = 1_000_000_000;

/** The most a count here may be. */
export const MAXIMUM_COUNT = 100_000;

const WHOLE = /^[1-9][0-9]{0,9}$/;

/**
 * The limits, or `undefined` when the instance limits nothing. A problem is
 * pushed onto `problems` (the instance refuses to start) and names the
 * variable and its rule, never the value.
 */
export function readRiderLimits(raw: RawRiderLimits, problems: string[]): RiderLimits | undefined {
  const whole = (name: string, value: string | undefined, most: number): number | undefined => {
    const text = value?.trim();
    if (text === undefined || text === '') return undefined;
    if (!WHOLE.test(text) || Number(text) > most) {
      problems.push(
        `${name} must be a whole number from 1 to ${String(most)}, or empty for no limit.`,
      );
      return undefined;
    }
    return Number(text);
  };
  const megabytes = whole(
    'OYL_INSTANCE_STORAGE_PER_RIDER_MB',
    raw.storagePerRiderMb,
    MAXIMUM_STORAGE_MB,
  );
  const rides = whole('OYL_INSTANCE_RIDES_PER_MONTH', raw.ridesPerMonth, MAXIMUM_COUNT);
  const rooms = whole('OYL_INSTANCE_ROOMS_PER_DAY', raw.roomsPerDay, MAXIMUM_COUNT);
  const limits: RiderLimits = {
    ...(megabytes === undefined ? {} : { storageBytes: megabytes * 1_000_000 }),
    ...(rides === undefined ? {} : { ridesPerMonth: rides }),
    ...(rooms === undefined ? {} : { roomsPerDay: rooms }),
  };
  return Object.keys(limits).length === 0 ? undefined : limits;
}

/** The start of the UTC calendar month `ms` falls in, as Unix seconds. */
export function monthStartSeconds(ms: number): number {
  const at = new Date(ms);
  return Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1) / 1000;
}
