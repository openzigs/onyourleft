// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * **What this device holds, and what a saved copy holds of it** — #5068.
 *
 * *Erase this device* may rest on a copy only when everything that is about to
 * go is in it. A count, a clock or a flag set when something is written cannot
 * say that: a ride can be imported, recorded or restored while the copy is
 * being made. So both sides are lists of marks, one for each ride, route,
 * workout and kept picture. `export-everything.ts` makes its list from the rows
 * it wrote, and {@link heldInCopy} is asked when the rider presses Erase. What it
 * read is compared once more by the erase itself, in the one transaction that
 * removes it ({@link stillHolds}), so a ride written in between stops the erase.
 *
 * A mark is of what the row says and not of its id alone, so an edit since the
 * copy is something that the copy does not hold.
 */

import type { AthleteHoldings, WriteCondition } from '@onyourleft/store';

import { pictureMark, rideMark, rowMark } from './export-everything';
import type { AccountStore, DraftStore, TransferPort } from './store-port';

/**
 * The members of the port that an erase forgets and {@link holdsAnything} asks.
 * ⚠️ Picked by `forget()` and not by `held()`, so that one which cannot say
 * whether it holds anything is a type error below, and not left out unseen.
 */
type Beside = Exclude<
  {
    [K in keyof TransferPort]-?: Exclude<TransferPort[K], undefined> extends { forget(): void }
      ? K
      : never;
  }[keyof TransferPort],
  // Asked by its own name: it counts what is waiting.
  'heldSnapshots'
>;

/**
 * Whether there is anything on this device for *Erase everything* to remove —
 * #5194. ⚠️ Anything: a new install holds a half-drawn route, or a paired
 * sensor, before it holds a ride. One member of the port left out below is a
 * type error.
 */
export async function holdsAnything(
  port: Pick<TransferPort, Beside | 'athleteId' | 'heldSnapshots'> & {
    readonly store: Pick<AccountStore, 'holdsAnything'>;
  },
): Promise<boolean> {
  const beside: Readonly<Record<Beside, DraftStore | undefined>> = {
    drafts: port.drafts,
    theme: port.theme,
    retiredHostedKey: port.retiredHostedKey,
    instance: port.instance,
    instanceAnalysis: port.instanceAnalysis,
    trainerTargets: port.trainerTargets,
    rememberedSensors: port.rememberedSensors,
    changedWorkouts: port.changedWorkouts,
    restorationHold: port.restorationHold,
  };
  return (
    Object.values(beside).some((each) => each?.held() === true) ||
    (port.heldSnapshots?.snapshotsWaiting() ?? 0) > 0 ||
    (await port.store.holdsAnything(port.athleteId))
  );
}

/** The recordings not yet saved as rides, which no export carries. */
function unsaved(recordings: AthleteHoldings['recordings']): readonly string[] {
  return [...recordingsToSave(recordings), ...recordings.unreadable].map(
    (recording) => `recording ${String(recording.id)}`,
  );
}

/**
 * Those of them that the Ride screen can save, so the rider can put it right —
 * #5189. One that cannot be read can only be discarded there.
 */
export function recordingsToSave({
  sessions,
}: AthleteHoldings['recordings']): AthleteHoldings['recordings']['sessions'] {
  return sessions.filter((recording) => recording.savedAs === undefined);
}

/**
 * A mark for everything held: what an export could have carried, and what none
 * does. ⚠️ A row that cannot be read is among the second, so it is never erased
 * unless the rider ticks the box.
 */
export async function marksOf(held: AthleteHoldings): Promise<readonly string[]> {
  return [
    ...held.rides.map(rideMark),
    ...(await Promise.all([...held.routes, ...held.workouts].map(rowMark))),
    ...held.pictures.map(pictureMark),
    ...unsaved(held.recordings),
    ...held.unlisted.map((row) => `unlisted ${row}`),
  ];
}

/**
 * What this device holds now, if `carried` is all of it.
 *
 * ⚠️ A side-camera snapshot still in memory is in no copy, and no transaction
 * can see it. It is asked for last, with nothing awaited after it, and the
 * erase forgets the snapshots before it waits for anything.
 */
export async function heldInCopy(
  port: {
    readonly store: Pick<AccountStore, 'readHoldings'>;
  } & Pick<TransferPort, 'athleteId' | 'heldSnapshots'>,
  carried: ReadonlySet<string>,
): Promise<AthleteHoldings | undefined> {
  const held = await port.store.readHoldings(port.athleteId);
  return (await isInCopy(held, port, carried)) ? held : undefined;
}

/** {@link heldInCopy} of what has been read already. */
export async function isInCopy(
  held: AthleteHoldings,
  { heldSnapshots }: Pick<TransferPort, 'heldSnapshots'>,
  carried: ReadonlySet<string>,
): Promise<boolean> {
  const whole = (await marksOf(held)).every((mark) => carried.has(mark));
  return whole && (heldSnapshots?.snapshotsWaiting() ?? 0) === 0;
}

/**
 * Whether the device still holds what was `checked`, for the erase to ask inside
 * its own transaction. ⚠️ So with no digest, which a transaction does not wait
 * for: the rows themselves are compared.
 */
export function stillHolds(checked: AthleteHoldings): WriteCondition<AthleteHoldings> {
  const textOf = (held: AthleteHoldings): string =>
    JSON.stringify([
      held.rides.map(rideMark),
      held.routes,
      held.workouts,
      held.pictures,
      unsaved(held.recordings),
      held.unlisted,
    ]);
  return { onlyIf: (now) => now !== undefined && textOf(now) === textOf(checked) };
}
